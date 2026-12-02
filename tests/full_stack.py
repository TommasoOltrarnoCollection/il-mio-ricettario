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
    status, _ = save(document, publisher_token, publish=True, revision=1)
    require(status == 403, f"publisher edited another author's draft: HTTP {status}")
    status, public_before = http("/rest/v1/recipes?select=id", token=publisher_token)
    require(status == 200 and public_before == [], "publisher saw another author's draft")
    # The disposable owner explicitly grants this author publication for this test.
    sql(f"update private.recipe_authors set can_publish=true where user_id='{author}'")
    print("Publishing with promoted test author", flush=True)
    incomplete = dict(document, it=dict(document["it"], sections=[]))
    status, _ = save(incomplete, author_token, publish=True, revision=1)
    require(status == 400, f"missing Italian method should prevent publication: HTTP {status}")
    incomplete = dict(document, ingredients=[dict(document["ingredients"][0], text_en=" \t ")])
    status, _ = save(incomplete, author_token, publish=True, revision=1)
    require(status == 400, f"blank English ingredient should prevent publication: HTTP {status}")
    with ThreadPoolExecutor(max_workers=2) as workers:
        attempts = [workers.submit(save, document, author_token, True, 1) for _ in range(2)]
        results = sorted((future.result() for future in attempts), key=lambda result: result[0])
    require([status for status, _ in results] == [200, 409] and results[0][1][0]["saved_revision"] == 2,
            f"concurrent publication failed: {results!r}")
    status, recipes = http("/rest/v1/recipes?select=id,revision,status")
    require(status == 200 and len(recipes) == 1 and recipes[0]["status"] == "published", "public readback failed")
    status, _ = http("/rest/v1/recipes?select=created_by,updated_by", key=ANON)
    require(status in (401, 403), "anonymous client could read editorial identities")
    status, blob = http("/storage/v1/object/authenticated/recipe-photos/" + path, key=ANON)
    require(status == 200 and blob == PNG, f"public photo readback failed: {status}")
    status, response = save(document, author_token, publish=True, revision=1)
    require(status == 409, f"stale update should return HTTP 409, got {status}")
    status, _ = save(document, author_token, publish=False, revision=2)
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
    edited = dict(document, it=dict(document["it"], title="Prova locale aggiornata"))
    stage_id = str(uuid.uuid4())
    status, _ = http("/rest/v1/rpc/stage_recipe_edit", token=second_token, method="POST",
                     body={"p_id": rid, "p_document": edited, "p_expected_revision": 2, "p_request_id": stage_id})
    require(status == 403, "unprivileged author staged a published edit")
    status, _ = http("/rest/v1/rpc/stage_recipe_edit", token=author_token, method="POST",
                     body={"p_id": rid, "p_document": edited, "p_expected_revision": 2, "p_request_id": stage_id})
    require(status == 200, f"staging failed: {status}")
    status, staged = http("/rest/v1/rpc/staged_recipe_edit", token=author_token, method="POST", body={"p_id": rid})
    require(status == 200 and staged["document"]["it"]["title"] == "Prova locale aggiornata", "staged readback failed")
    status, live = http("/rest/v1/recipe_texts?select=title&recipe_id=eq." + rid + "&locale=eq.it")
    require(status == 200 and live[0]["title"] == "Prova locale", "staged edit changed live publication")
    publish_id = str(uuid.uuid4())
    args = {"p_id": rid, "p_stage_request_id": stage_id, "p_publish_request_id": publish_id}
    status, published = http("/rest/v1/rpc/publish_staged_edit", token=author_token, method="POST", body=args)
    require(status == 200 and published[0]["saved_revision"] == 3, f"staged publication failed: {status} {published!r}")
    status, retry = http("/rest/v1/rpc/publish_staged_edit", token=author_token, method="POST", body=args)
    require(status == 200 and retry == published, "publication retry was not idempotent")
    status, live = http("/rest/v1/recipe_texts?select=title&recipe_id=eq." + rid + "&locale=eq.it")
    require(status == 200 and live[0]["title"] == "Prova locale aggiornata", "published edit not visible")
    restore_args = {"p_id": rid, "p_target_revision": 2, "p_expected_revision": 3,
                    "p_request_id": str(uuid.uuid4())}
    status, restored_revision = http("/rest/v1/rpc/restore_recipe", token=author_token, method="POST", body=restore_args)
    require(status == 200 and restored_revision[0]["saved_revision"] == 4, f"restore failed: {status} {restored_revision!r}")
    status, live = http("/rest/v1/recipe_texts?select=title&recipe_id=eq." + rid + "&locale=eq.it")
    require(status == 200 and live[0]["title"] == "Prova locale", "restored revision not visible")
    require(sql("select count(*) from private.recipe_versions") == "5", "revision log mismatch")
    with open(os.environ["LOCAL_TEST_STATE"], "w", encoding="utf-8") as out:
        json.dump({"recipe_id": rid, "author_id": author, "publisher_id": publisher,
                   "second_author_id": second_author,
                   "photo_path": path, "sha256": hashlib.sha256(PNG).hexdigest()}, out)
    print("PASS: local Auth identity, least privilege, draft, publish, Storage visibility, versions")


def restored():
    with open(os.environ["LOCAL_TEST_STATE"], encoding="utf-8") as source:
        state = json.load(source)
    token = login(EMAIL)
    status, folder = http("/rest/v1/rpc/photo_upload_folder", token=token, method="POST", body={})
    require(status == 200 and folder == state["photo_path"].split("/")[0], "private photo folder not restored")
    status, response = http("/rest/v1/recipes?select=id,revision,status", token=token)
    require(status == 200 and len(response) == 1 and response[0]["id"] == state["recipe_id"], "recipe restore mismatch")
    require(sql("select count(*) from private.recipe_authors") == "3", "author ACL rows not restored")
    require(sql("select count(*) from private.recipe_versions") == "5", "version history not restored")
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
    print("PASS: restored Auth login, UUIDs, roles, versions, RLS, photo bytes and access")


if __name__ == "__main__":
    {"create": create, "restored": restored}[sys.argv[1]]()
