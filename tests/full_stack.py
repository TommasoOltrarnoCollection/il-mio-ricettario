#!/usr/bin/env python3
"""Disposable local Supabase Auth/REST/Storage and author permission test.

No remote project URL or keys are accepted from the repository. Run in CI after
`supabase start`; the local CLI injects API_URL, DB_URL, ANON_KEY and SERVICE_ROLE_KEY.
"""
import base64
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
        print(sql("select pid||':'||state||':'||wait_event_type||':'||left(query,100) from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid()"), flush=True)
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
            "yield_unit": "porzioni", "it": {"title": "Prova locale", "sections": []},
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
    result = subprocess.check_output(["node", "tools/author_submit.mjs", payload_file, "draft"],
                                     env=child_env, text=True)
    saved = json.loads(result)
    require(saved["status"] == "draft" and saved["revision"] == 1 and saved["verified"],
            "author CLI readback mismatch")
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
    bad_yield = dict(document, slug="unscalable", base_yield=None)
    status, _ = save(bad_yield, author_token)
    require(status >= 400, "scaling without base yield was accepted")
    status, response = save(document, author_token, publish=True)
    require(status >= 400, "author could publish")
    status, _ = http("/rest/v1/recipes", token=author_token, method="POST", body=document)
    require(status >= 400, "direct table write was permitted")
    path = author + "/proof.png"
    status, response = http("/storage/v1/object/recipe-photos/" + path,
                            token=author_token, method="POST", body=PNG, content_type="image/png")
    require(status in (200, 201), f"photo upload failed: {status} {response!r}")
    print("Author photo uploaded", flush=True)
    status, _ = http("/storage/v1/object/authenticated/recipe-photos/" + path, key=ANON)
    require(status >= 400, "anonymous draft photo disclosure")
    document["id"] = rid
    document["photos"] = [{"object_path": path, "provenance": "real", "alt_it": "Prova", "alt_en": "Test"}]
    print("Publishing with separate test identity", flush=True)
    status, public_before = http("/rest/v1/recipes?select=id", token=publisher_token)
    require(status == 200 and len(public_before) == 1, "publisher REST preflight failed")
    status, response = save(document, publisher_token, publish=True, revision=1)
    require(status == 200 and response[0]["saved_revision"] == 2, f"publisher failed: {status} {response!r}")
    status, recipes = http("/rest/v1/recipes?select=id,revision,status")
    require(status == 200 and len(recipes) == 1 and recipes[0]["status"] == "published", "public readback failed")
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
    require(status == 200, f"publisher source import failed: {status} {response!r}")
    altered = dict(imported, id=response[0]["saved_id"], original_markdown="altered source")
    altered["source_sha256"] = hashlib.sha256(altered["original_markdown"].encode()).hexdigest()
    status, _ = save(altered, publisher_token, revision=1)
    require(status == 403, f"original source was mutable: HTTP {status}")
    require(sql("select count(*) from private.recipe_versions") == "3", "revision log mismatch")
    with open(os.environ["LOCAL_TEST_STATE"], "w", encoding="utf-8") as out:
        json.dump({"recipe_id": rid, "author_id": author, "publisher_id": publisher,
                   "second_author_id": second_author,
                   "photo_path": path, "sha256": hashlib.sha256(PNG).hexdigest()}, out)
    print("PASS: local Auth identity, least privilege, draft, publish, Storage visibility, versions")


def restored():
    with open(os.environ["LOCAL_TEST_STATE"], encoding="utf-8") as source:
        state = json.load(source)
    token = login(EMAIL)
    status, response = http("/rest/v1/recipes?select=id,revision,status", token=token)
    require(status == 200 and len(response) == 1 and response[0]["id"] == state["recipe_id"], "recipe restore mismatch")
    require(sql("select count(*) from private.recipe_authors") == "3", "author ACL rows not restored")
    require(sql("select count(*) from private.recipe_versions") == "3", "version history not restored")
    require(sql("select count(*) from private.recipe_sources") == "1", "immutable source not restored")
    require(sql("select count(*) from pg_policies where schemaname='public' and tablename='recipes'") == "1", "RLS policy missing")
    status, blob = http("/storage/v1/object/authenticated/recipe-photos/" + state["photo_path"], key=ANON)
    require(status == 200 and hashlib.sha256(blob).hexdigest() == state["sha256"], "photo byte restore mismatch")
    status, _ = http("/rest/v1/recipes", token=token, method="POST", body=recipe())
    require(status >= 400, "restored ACL allowed direct write")
    print("PASS: restored Auth login, UUIDs, roles, versions, RLS, photo bytes and access")


if __name__ == "__main__":
    {"create": create, "restored": restored}[sys.argv[1]]()
