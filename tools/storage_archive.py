#!/usr/bin/env python3
"""Archive and verify recipe-photos privately. Restore only to a disposable local stack."""
import hashlib
import json
import mimetypes
import os
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

if __package__:
    from .private_paths import private_path
else:
    from private_paths import private_path

BUCKET = "recipe-photos"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError("unexpected Storage redirect")


def storage_root(mode):
    url = urllib.parse.urlsplit(os.environ["RECIPE_SUPABASE_URL"])
    local = url.hostname in ("127.0.0.1", "localhost", "::1")
    if (not url.hostname or url.username or url.password or url.query or url.fragment or
            url.path not in ("", "/") or
            not (url.scheme == "https" or (local and url.scheme == "http"))):
        raise ValueError("Storage URL must be a trusted HTTPS origin or local loopback")
    if mode == "restore" and not local:
        raise ValueError("restore requires a disposable loopback Storage origin")
    return url.scheme + "://" + url.netloc


def request(url: str, body=None, content_type="application/json") -> bytes:
    key = os.environ["RECIPE_SERVICE_ROLE_KEY"]
    headers = {"apikey": key, "authorization": "Bearer " + key}
    if body is not None:
        headers["content-type"] = content_type
    req = urllib.request.Request(url, headers=headers, data=body,
                                 method="POST" if body is not None else "GET")
    with urllib.request.build_opener(NoRedirect).open(req, timeout=60) as response:
        return response.read()


def list_objects(root: str, prefix=""):
    offset = 0
    while True:
        payload = json.dumps({"prefix": prefix, "limit": 100, "offset": offset,
                              "sortBy": {"column": "name", "order": "asc"}}).encode()
        page = json.loads(request(root + "/storage/v1/object/list/" + BUCKET, payload))
        for item in page:
            name = item["name"]
            if not name or "/" in name or name in (".", ".."):
                raise ValueError("invalid Storage listing")
            path = prefix + name
            if item.get("id") is None:
                yield from list_objects(root, path + "/")
            else:
                yield path, item.get("metadata") or {}
        if len(page) < 100:
            break
        offset += len(page)


def object_url(root, name, authenticated=True):
    endpoint = "object/authenticated/" if authenticated else "object/"
    return root + "/storage/v1/" + endpoint + BUCKET + "/" + urllib.parse.quote(name, safe="/")


def safe_path(base: Path, name: str) -> Path:
    if not name or any(part in ("", ".", "..") for part in name.split("/")):
        raise ValueError("invalid archive path")
    path = (base / name).resolve()
    if not path.is_relative_to(base.resolve()):
        raise ValueError("object outside archive")
    return path


def backup(destination):
    root = storage_root("backup")
    # On a new project the pre-migration backup predates the photo bucket.
    buckets = json.loads(request(root + "/storage/v1/bucket"))
    exists = any(bucket["id"] == BUCKET for bucket in buckets)
    destination.mkdir(parents=True, mode=0o700, exist_ok=False)
    blobs = destination / "blobs"
    blobs.mkdir()
    records = []
    for name, metadata in list_objects(root) if exists else ():
        blob = request(object_url(root, name))
        digest = hashlib.sha256(blob).hexdigest()
        if metadata.get("size") is not None and int(metadata["size"]) != len(blob):
            raise ValueError("Storage listing size differs from downloaded bytes")
        (blobs / digest).write_bytes(blob)
        records.append({"name": name, "size": len(blob), "sha256": digest,
                        "content_type": metadata.get("mimetype") or mimetypes.guess_type(name)[0]
                                        or "application/octet-stream"})
    manifest = {"version": 2, "bucket": BUCKET, "bucket_exists": exists, "objects": records}
    (destination / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")


def verify_blob(blob, entry):
    if len(blob) != entry["size"] or hashlib.sha256(blob).hexdigest() != entry["sha256"]:
        raise ValueError("Storage object failed size or SHA-256 verification")


def verify(destination):
    manifest = json.loads((destination / "manifest.json").read_text(encoding="utf-8"))
    version = manifest.get("version", 1)
    if manifest["bucket"] != BUCKET or version not in (1, 2):
        raise ValueError("unexpected Storage archive format")
    names = set()
    objects = []
    for entry in manifest["objects"]:
        name, digest = entry["name"], entry["sha256"]
        if (not name or any(part in ("", ".", "..") for part in name.split("/"))
                or name in names or not re.fullmatch(r"[a-f0-9]{64}", digest)):
            raise ValueError("invalid or duplicate Storage object in manifest")
        names.add(name)
        path = safe_path(destination, "blobs/" + digest if version == 2 else name)
        verify_blob(path.read_bytes(), entry)
        objects.append((entry, path))
    return objects


def restore(objects):
    root = storage_root("restore")
    existing = dict(list_objects(root)) if objects else {}
    for entry, path in objects:
        name = entry["name"]
        mime = entry.get("content_type") or mimetypes.guess_type(name)[0] or "application/octet-stream"
        if name not in existing:
            request(object_url(root, name, authenticated=False), path.read_bytes(), mime)
        elif entry.get("content_type") and existing[name].get("mimetype") != mime:
            raise ValueError("existing local object has a different content type")
        # Repeated or interrupted restores may already have identical objects.
        verify_blob(request(object_url(root, name)), entry)


def main() -> None:
    if len(sys.argv) != 3 or sys.argv[1] not in ("backup", "verify", "restore"):
        raise SystemExit("Usage: storage_archive.py backup|verify|restore /private/archive")
    os.umask(0o077)
    mode, destination = sys.argv[1], private_path(sys.argv[2])
    if mode == "backup":
        backup(destination)
    else:
        objects = verify(destination)
        if mode == "restore":
            restore(objects)
        print(f"Verified {len(objects)} objects")


if __name__ == "__main__":
    main()
