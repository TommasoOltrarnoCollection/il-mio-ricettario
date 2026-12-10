#!/usr/bin/env python3
"""Archive and verify the recipe photo buckets privately. Restore only to a disposable local stack."""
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

# Public recipe photos and the private recipe-lab trial photos (F3).
BUCKETS = ("recipe-photos", "recipe-lab-photos")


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


def list_objects(root: str, bucket: str, prefix=""):
    offset = 0
    while True:
        payload = json.dumps({"prefix": prefix, "limit": 100, "offset": offset,
                              "sortBy": {"column": "name", "order": "asc"}}).encode()
        page = json.loads(request(root + "/storage/v1/object/list/" + bucket, payload))
        for item in page:
            name = item["name"]
            if not name or "/" in name or name in (".", ".."):
                raise ValueError("invalid Storage listing")
            path = prefix + name
            if item.get("id") is None:
                yield from list_objects(root, bucket, path + "/")
            else:
                yield path, item.get("metadata") or {}
        if len(page) < 100:
            break
        offset += len(page)


def object_url(root, bucket, name, authenticated=True):
    endpoint = "object/authenticated/" if authenticated else "object/"
    return root + "/storage/v1/" + endpoint + bucket + "/" + urllib.parse.quote(name, safe="/")


def safe_path(base: Path, name: str) -> Path:
    if not name or any(part in ("", ".", "..") for part in name.split("/")):
        raise ValueError("invalid archive path")
    path = (base / name).resolve()
    if not path.is_relative_to(base.resolve()):
        raise ValueError("object outside archive")
    return path


def backup(destination):
    root = storage_root("backup")
    # A pre-migration backup can predate either bucket.
    existing = {bucket["id"] for bucket in json.loads(request(root + "/storage/v1/bucket"))}
    destination.mkdir(parents=True, mode=0o700, exist_ok=False)
    blobs = destination / "blobs"
    blobs.mkdir()
    sections = []
    for bucket in BUCKETS:
        records = []
        for name, metadata in list_objects(root, bucket) if bucket in existing else ():
            blob = request(object_url(root, bucket, name))
            digest = hashlib.sha256(blob).hexdigest()
            if metadata.get("size") is not None and int(metadata["size"]) != len(blob):
                raise ValueError("Storage listing size differs from downloaded bytes")
            (blobs / digest).write_bytes(blob)
            records.append({"name": name, "size": len(blob), "sha256": digest,
                            "content_type": metadata.get("mimetype") or mimetypes.guess_type(name)[0]
                                            or "application/octet-stream"})
        sections.append({"id": bucket, "exists": bucket in existing, "objects": records})
    manifest = {"version": 3, "buckets": sections}
    (destination / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")


def bucket_sections(manifest, default_exists=None):
    """Return {bucket: {"exists": bool|None, "objects": [...]}} for every known bucket.

    Versions 1 and 2 only archived recipe-photos; the lab bucket did not exist then.
    Version 1 has no existence flag: callers pass default_exists for it.
    """
    version = manifest.get("version", 1)
    if version in (1, 2):
        if manifest.get("bucket") != BUCKETS[0]:
            raise ValueError("unexpected Storage archive format")
        main = {"exists": manifest.get("bucket_exists", default_exists), "objects": manifest["objects"]}
        return {BUCKETS[0]: main, BUCKETS[1]: {"exists": False, "objects": []}}
    if version != 3 or [section.get("id") for section in manifest.get("buckets", [])] != list(BUCKETS):
        raise ValueError("unexpected Storage archive format")
    sections = {}
    for section in manifest["buckets"]:
        if not isinstance(section.get("exists"), bool) or (section["objects"] and not section["exists"]):
            raise ValueError("unexpected Storage archive format")
        sections[section["id"]] = {"exists": section["exists"], "objects": section["objects"]}
    return sections


def verify_blob(blob, entry):
    if len(blob) != entry["size"] or hashlib.sha256(blob).hexdigest() != entry["sha256"]:
        raise ValueError("Storage object failed size or SHA-256 verification")


def verify(destination):
    manifest = json.loads((destination / "manifest.json").read_text(encoding="utf-8"))
    version = manifest.get("version", 1)
    objects = []
    for bucket, section in bucket_sections(manifest).items():
        names = set()
        for entry in section["objects"]:
            name, digest = entry["name"], entry["sha256"]
            if (not name or any(part in ("", ".", "..") for part in name.split("/"))
                    or name in names or not re.fullmatch(r"[a-f0-9]{64}", digest)):
                raise ValueError("invalid or duplicate Storage object in manifest")
            names.add(name)
            path = safe_path(destination, "blobs/" + digest if version >= 2 else name)
            verify_blob(path.read_bytes(), entry)
            objects.append((bucket, entry, path))
    return objects


def restore(objects):
    root = storage_root("restore")
    existing = {bucket: dict(list_objects(root, bucket))
                for bucket in {bucket for bucket, _, _ in objects}}
    for bucket, entry, path in objects:
        name = entry["name"]
        mime = entry.get("content_type") or mimetypes.guess_type(name)[0] or "application/octet-stream"
        if name not in existing[bucket]:
            request(object_url(root, bucket, name, authenticated=False), path.read_bytes(), mime)
        elif entry.get("content_type") and existing[bucket][name].get("mimetype") != mime:
            raise ValueError("existing local object has a different content type")
        # Repeated or interrupted restores may already have identical objects.
        verify_blob(request(object_url(root, bucket, name)), entry)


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
