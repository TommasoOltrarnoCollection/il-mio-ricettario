#!/usr/bin/env python3
"""Disposable local Supabase Auth/REST/Storage and author permission test.

No remote project URL or keys are accepted from the repository. Run in CI after
`supabase start`; the local CLI injects API_URL, DB_URL, ANON_KEY and SERVICE_ROLE_KEY.
"""
import base64
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid

ROOT = os.environ["API_URL"].rstrip("/")
ANON = os.environ["ANON_KEY"]
SERVICE = os.environ["SERVICE_ROLE_KEY"]
DB = os.environ["DB_URL"]
def require_local_endpoint(url, schemes):
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme not in schemes or parsed.hostname not in ("127.0.0.1", "localhost", "::1") or parsed.query or parsed.fragment:
        raise ValueError("This test requires a disposable loopback stack")


require_local_endpoint(ROOT, ("http",))
require_local_endpoint(DB, ("postgres", "postgresql"))
EMAIL = "antonino-local-test@example.invalid"
PUBLISHER_EMAIL = "publisher-local-test@example.invalid"
SECOND_AUTHOR_EMAIL = "second-author-local-test@example.invalid"
PASSWORD = "Local-test-only-87!Recover"
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aC1sAAAAASUVORK5CYII=")


def http(path, *, key=ANON, token=None, method="GET", body=None, content_type="application/json"):
    headers = {"apikey": key, "authorization": "Bearer " + (token or key)}
    if body is not None:
        headers["content-type"] = content_type
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode()
    req = urllib.request.Request(ROOT + path, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=15) as res:
            raw = res.read()
            return res.status, json.loads(raw) if raw and "json" in res.headers.get("content-type", "") else raw
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read()
    except TimeoutError:
        print("Local API timeout at", path, flush=True)
        print(sql("select state,wait_event_type,count(*) from pg_stat_activity where datname=current_database() group by state,wait_event_type"), flush=True)
        raise


def sql(query):
    return subprocess.check_output(["psql", "-X", "-A", "-t", "-v", "ON_ERROR_STOP=1", DB, "-c", query], text=True).strip()


def require(condition, reason):
    if not condition:
        raise AssertionError(reason)


def login(email):
    status, response = http("/auth/v1/token?grant_type=password", method="POST",
                            body={"email": email, "password": PASSWORD})
    require(status == 200, f"Auth login failed: {status} {response!r}")
    return response["access_token"]


def create_user(email):
    status, response = http("/auth/v1/admin/users", key=SERVICE, method="POST",
                            body={"email": email, "password": PASSWORD, "email_confirm": True})
    require(status in (200, 201), f"Auth create failed: {status} {response!r}")
    return str(uuid.UUID(response["id"]))


def recipe():
    return {"slug": "local-antonino-test", "category": "contorni", "base_yield": 2,
            "yield_unit": "porzioni", "it": {"title": "Prova locale", "sections": [
                {"level": 2, "heading": "Preparazione", "raw": "## Preparazione\nAffettare e servire il pomodoro."}]},
            "en": {"title": "Local test", "markdown": "## Ingredients\nOne tomato.\n## Preparation\nSlice and serve the tomato.",
                   "translation_state": "reviewed", "sections": []},
            "ingredients": [{"ordinal": 0, "text_it": "Pomodoro – 1 pz", "text_en": "Tomato – 1 piece",
                             "quantity": 1, "unit": "pz", "scalable": True}],
            "links": [], "photos": []}


def save(document, token, publish=False, revision=None):
    status, response = http("/rest/v1/rpc/save_recipe", token=token, method="POST",
                            body={"p_document": document, "p_publish": publish,
                                  "p_expected_revision": revision, "p_request_id": str(uuid.uuid4())})
    return status, response


def create():
    print("Creating disposable Auth identities", flush=True)
    author = create_user(EMAIL)
    publisher = create_user(PUBLISHER_EMAIL)
    second_author = create_user(SECOND_AUTHOR_EMAIL)
    sql(f"insert into private.recipe_authors(user_id,can_publish) values ('{author}',false),('{publisher}',true),('{second_author}',false)")
    author_token, publisher_token, second_token = login(EMAIL), login(PUBLISHER_EMAIL), login(SECOND_AUTHOR_EMAIL)
    document = recipe()
    payload_file = os.path.join(os.path.dirname(os.environ["LOCAL_TEST_STATE"]), "recipe.json")
    with open(payload_file, "w", encoding="utf-8") as out:
        json.dump(document, out)
    child_env = {**os.environ, "RECIPE_SUPABASE_URL": ROOT,
                 "RECIPE_SUPABASE_PUBLISHABLE_KEY": ANON,
                 "RECIPE_AUTHOR_ACCESS_TOKEN": author_token}
    def submit_draft():
        receipt = subprocess.check_output(["node", "tools/author_submit.mjs", payload_file, "draft"],
                                          env=child_env, text=True)
        return json.loads(receipt)

    with ThreadPoolExecutor(max_workers=2) as workers:
        first, retry = workers.submit(submit_draft), workers.submit(submit_draft)
        saved = first.result()
        require(retry.result() == saved, "concurrent CLI retry did not return its original receipt")
    require(saved["status"] == "draft" and saved["revision"] == 1 and saved["verified"],
            "author CLI readback mismatch")
    require(submit_draft() == saved, "CLI retry after creation did not return its original receipt")
    rid = saved["id"]
    print("Author CLI draft verified", flush=True)
    require(http("/rest/v1/recipes?select=id", key=ANON)[1] == [], "anonymous draft disclosure")
    require(http("/rest/v1/recipes?select=id", token=second_token)[1] == [], "another author saw private draft")
    another_document = dict(document, id=rid)
    status, _ = save(another_document, second_token, revision=1)
    require(status == 403, f"another author edited draft: HTTP {status}")
    duplicate = dict(document, slug="same-title-other-slug")
    status, _ = save(duplicate, author_token)
    require(status == 409, f"duplicate title was accepted: HTTP {status}")
    bad_yield = dict(document, slug="unscalable", base_yield=None,
                     it=dict(document["it"], title="Resa mancante"), en=None)
    status, _ = save(bad_yield, author_token)
    require(status >= 400, "scaling without base yield was accepted")
    status, response = save(document, author_token, publish=True)
    require(status >= 400, "author could publish")
    status, _ = http("/rest/v1/recipes", token=author_token, method="POST", body=document)
    require(status >= 400, "direct table write was permitted")
    status, folder = http("/rest/v1/rpc/photo_upload_folder", token=author_token, method="POST", body={})
    require(status == 200 and str(uuid.UUID(folder)) != author, "missing opaque author folder")
    path = folder + "/proof.png"
    status, response = http("/storage/v1/object/recipe-photos/" + path,
                            token=author_token, method="POST", body=PNG, content_type="image/png")
    require(status in (200, 201), f"photo upload failed: {status} {response!r}")
    print("Author photo uploaded", flush=True)
    status, _ = http("/storage/v1/object/authenticated/recipe-photos/" + path, key=ANON)
    require(status >= 400, "anonymous draft photo disclosure")
    document["id"] = rid
    document["photos"] = [{"object_path": path, "provenance": "real", "alt_it": "Prova", "alt_en": "Test"}]
    print("Publishing with separate test identity", flush=True)
    incomplete = dict(document, it=dict(document["it"], sections=[]))
    status, _ = save(incomplete, publisher_token, publish=True, revision=1)
    require(status == 400, f"missing Italian method should prevent publication: HTTP {status}")
    incomplete = dict(document, ingredients=[dict(document["ingredients"][0], text_en=" \t ")])
    status, _ = save(incomplete, publisher_token, publish=True, revision=1)
    require(status == 400, f"blank English ingredient should prevent publication: HTTP {status}")
    status, public_before = http("/rest/v1/recipes?select=id", token=publisher_token)
    require(status == 200 and len(public_before) == 1, "publisher REST preflight failed")
    with ThreadPoolExecutor(max_workers=2) as workers:
        attempts = [workers.submit(save, document, publisher_token, True, 1) for _ in range(2)]
        results = sorted((future.result() for future in attempts), key=lambda result: result[0])
    require([status for status, _ in results] == [200, 409] and results[0][1][0]["saved_revision"] == 2,
            f"concurrent publication failed: {results!r}")
    status, recipes = http("/rest/v1/recipes?select=id,revision,status")
    require(status == 200 and len(recipes) == 1 and recipes[0]["status"] == "published", "public readback failed")
    status, _ = http("/rest/v1/recipes?select=created_by,updated_by", key=ANON)
    require(status in (401, 403), "anonymous client could read editorial identities")
    status, blob = http("/storage/v1/object/authenticated/recipe-photos/" + path, key=ANON)
    require(status == 200 and blob == PNG, f"public photo readback failed: {status}")
    status, response = save(document, publisher_token, publish=True, revision=1)
    require(status == 409, f"stale update should return HTTP 409, got {status}")
    status, _ = save(document, publisher_token, publish=False, revision=2)
    require(status >= 400, "published recipe was silently unpublished")
    imported = recipe()
    imported["slug"] = "local-imported-source"
    imported["it"]["title"] = "Fonte locale"
    imported["en"]["title"] = "Local source"
    imported["source_key"] = "local-test-source"
    imported["original_markdown"] = "## INGREDIENTI\nPomodoro – 1 pz\n"
    imported["source_sha256"] = hashlib.sha256(imported["original_markdown"].encode()).hexdigest()
    status, response = save(imported, publisher_token)
    require(status == 200 and response[0]["saved_source_sha256"] == imported["source_sha256"],
            f"publisher source import failed: {status} {response!r}")
    imported_id = response[0]["saved_id"]
    unresolved = dict(imported, id=imported_id, links=[{"ordinal": 0, "target_title_it": "Sorgente"}])
    status, _ = save(unresolved, publisher_token, publish=True, revision=1)
    require(status == 400, f"unresolved imported recipe link should prevent publication: HTTP {status}")
    altered = dict(imported, id=imported_id, original_markdown="altered source")
    altered["source_sha256"] = hashlib.sha256(altered["original_markdown"].encode()).hexdigest()
    status, _ = save(altered, publisher_token, revision=1)
    require(status == 403, f"original source was mutable: HTTP {status}")
    require(sql("select count(*) from private.recipe_versions") == "3", "revision log mismatch")
    lab = create_lab(publisher, publisher_token, second_token)
    with open(os.environ["LOCAL_TEST_STATE"], "w", encoding="utf-8") as out:
        json.dump({"recipe_id": rid, "author_id": author, "publisher_id": publisher,
                   "second_author_id": second_author,
                   "photo_path": path, "sha256": hashlib.sha256(PNG).hexdigest(), "lab": lab}, out)
    print("PASS: local Auth identity, least privilege, draft, publish, Storage visibility, versions, lab")


def rpc(name, token, body):
    return http("/rest/v1/rpc/" + name, token=token, method="POST", body=body)


def create_lab(owner, owner_token, other_token):
    """F3: a private lab recipe with a trial, a note and a trial photo must survive backup and restore."""
    sql(f"insert into private.recipe_lab_owners(user_id) values ('{owner}')")
    # A lab draft needs neither photo nor English translation.
    document = {"slug": "local-lab-test", "category": "contorni", "base_yield": 2, "yield_unit": "porzioni",
                "it": {"title": "Prova laboratorio", "sections": [
                    {"level": 2, "heading": "Preparazione", "raw": "## Preparazione\nCuocere a 180 °C per 10 minuti."}]},
                "ingredients": [{"ordinal": 0, "text_it": "Zucchina – 1 pz", "quantity": 1, "unit": "pz",
                                 "scalable": True}]}
    status, created = rpc("lab_create", owner_token, {"p_document": document, "p_request_id": str(uuid.uuid4())})
    require(status == 200, f"lab create failed: {status} {created!r}")
    lab_id = created[0]["recipe_id"]
    status, trial = rpc("lab_record_trial", owner_token, {"p_id": lab_id, "p_request_id": str(uuid.uuid4()),
        "p_trial": {"tried_on": "2026-12-09", "rating": 4, "outcome": "Buona", "problems": "Poco sale"}})
    require(status == 200, f"lab trial failed: {status} {trial!r}")
    trial_id = trial[0]["trial_id"]
    status, note = rpc("lab_add_note", owner_token, {"p_id": lab_id, "p_body": "Aumentare il sale",
                                                     "p_trial_id": trial_id, "p_request_id": str(uuid.uuid4())})
    require(status == 200, f"lab note failed: {status} {note!r}")
    status, folder = rpc("lab_photo_folder", owner_token, {})
    require(status == 200, f"lab folder failed: {status} {folder!r}")
    request_id = str(uuid.uuid4())
    path = f"{folder}/lab/{lab_id}/{trial_id}/{request_id}-{hashlib.sha256(PNG).hexdigest()[:20]}.png"
    status, response = http("/storage/v1/object/recipe-lab-photos/" + path, token=owner_token,
                            method="POST", body=PNG, content_type="image/png")
    require(status in (200, 201), f"lab photo upload failed: {status} {response!r}")
    status, photo = rpc("lab_add_trial_photo", owner_token, {"p_trial_id": trial_id, "p_object_path": path,
                                                             "p_caption": "Risultato", "p_request_id": request_id})
    require(status == 200, f"lab photo registration failed: {status} {photo!r}")
    check_lab_privacy(lab_id, path, other_token)
    return {"id": lab_id, "trial_id": trial_id, "photo_path": path}


def check_lab_privacy(lab_id, path, other_token):
    for session in (None, other_token):
        status, rows = http(f"/rest/v1/recipes?select=id&id=eq.{lab_id}", token=session)
        require(status == 200 and rows == [], "lab recipe visible to a non-owner")
        status, _ = http("/storage/v1/object/authenticated/recipe-lab-photos/" + path, token=session)
        require(status >= 400, "lab photo visible to a non-owner")
    status, _ = rpc("lab_list", other_token, {"p_include_closed": True})
    require(status >= 400, f"non-owner listed the lab: HTTP {status}")


def restored():
    with open(os.environ["LOCAL_TEST_STATE"], encoding="utf-8") as source:
        state = json.load(source)
    token = login(EMAIL)
    status, folder = http("/rest/v1/rpc/photo_upload_folder", token=token, method="POST", body={})
    require(status == 200 and folder == state["photo_path"].split("/")[0], "private photo folder not restored")
    status, response = http("/rest/v1/recipes?select=id,revision,status", token=token)
    require(status == 200 and len(response) == 1 and response[0]["id"] == state["recipe_id"], "recipe restore mismatch")
    require(sql("select count(*) from private.recipe_authors") == "3", "author ACL rows not restored")
    require(sql("select count(*) from private.recipe_versions") == "4", "version history not restored")
    require(sql("select count(*) from private.recipe_sources") == "1", "immutable source not restored")
    require(sql("select count(*) from pg_policies where schemaname='public' and tablename='recipes'") == "1", "RLS policy missing")
    status, rows = http("/rest/v1/recipes?select=id")
    require(status == 200 and rows == [{"id": state["recipe_id"]}], "restored anonymous draft isolation failed")
    for field in ("source_sha256", "created_by", "updated_by"):
        for session in (None, token):
            status, _ = http("/rest/v1/recipes?select=" + field, token=session)
            require(status in (401, 403), f"restored client read private {field}: HTTP {status}")
    status, _ = http("/rest/v1/rpc/photo_upload_folder", method="POST", body={})
    require(status in (401, 403), f"restored anonymous session could call author RPC: HTTP {status}")
    status, blob = http("/storage/v1/object/authenticated/recipe-photos/" + state["photo_path"], key=ANON)
    require(status == 200 and hashlib.sha256(blob).hexdigest() == state["sha256"], "photo byte restore mismatch")
    status, _ = http("/rest/v1/recipes", token=token, method="POST", body=recipe())
    require(status >= 400, "restored ACL allowed direct write")
    lab = state["lab"]
    owner_token = login(PUBLISHER_EMAIL)
    status, history = rpc("lab_history", owner_token, {"p_id": lab["id"]})
    require(status == 200 and [t["id"] for t in history["prove"]] == [lab["trial_id"]]
            and len(history["note"]) == 1 and len(history["foto_prove"]) == 1, "lab history not restored")
    status, blob = http("/storage/v1/object/authenticated/recipe-lab-photos/" + lab["photo_path"], token=owner_token)
    require(status == 200 and blob == PNG, f"lab photo byte restore mismatch: {status}")
    check_lab_privacy(lab["id"], lab["photo_path"], login(SECOND_AUTHOR_EMAIL))
    print("PASS: restored Auth login, UUIDs, roles, versions, RLS, photo bytes, lab and access")


if __name__ == "__main__":
    {"create": create, "restored": restored}[sys.argv[1]]()
