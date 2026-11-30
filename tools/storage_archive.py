#!/usr/bin/env python3
"""Backup/verify recipe-photos bytes outside git. Requires project owner key in env.

Usage: RECIPE_SUPABASE_URL=... RECIPE_SERVICE_ROLE_KEY=... python tools/storage_archive.py backup /private/directory
       python tools/storage_archive.py verify /private/directory
Never commit the output or credentials.
"""
import hashlib
import json
import os
import sys
import urllib.parse
import urllib.request
from pathlib import Path

BUCKET = "recipe-photos"


def request(url: str, body=None, content_type="application/json") -> bytes:
    key = os.environ["RECIPE_SERVICE_ROLE_KEY"]
    headers = {"apikey": key, "authorization": "Bearer " + key}
    if body is not None:
        headers["content-type"] = content_type
    req = urllib.request.Request(url, headers=headers, data=body,
                                 method="POST" if body is not None else "GET")
    with urllib.request.urlopen(req, timeout=60) as response:
        return response.read()


def list_objects(root: str, prefix="") -> list[str]:
    objects, offset = [], 0
    while True:
        payload = json.dumps({"prefix": prefix, "limit": 100, "offset": offset}).encode()
        url = root + "/storage/v1/object/list/" + BUCKET
        page = json.loads(request(url, payload))
        if not page:
            break
        for item in page:
            path = prefix + item["name"]
            if item.get("id") is None:
                objects.extend(list_objects(root, path + "/"))
            else:
                objects.append(path)
        offset += len(page)
        if len(page) < 100:
            break
    return objects


def safe_path(base: Path, name: str) -> Path:
    parts = Path(name).parts
    if not parts or any(part in (".", "..") for part in parts) or Path(name).is_absolute():
        raise ValueError("unsafe object name")
    path = base.joinpath(*parts).resolve()
    if not path.is_relative_to(base.resolve()):
        raise ValueError("object outside archive")
    return path


def main() -> None:
    if len(sys.argv) != 3 or sys.argv[1] not in ("backup", "verify", "restore"):
        raise SystemExit("Usage: storage_archive.py backup|verify|restore /private/archive")
    mode, destination = sys.argv[1], Path(sys.argv[2])
    if destination.resolve().is_relative_to(Path.cwd().resolve()):
        raise SystemExit("archive must be outside the public checkout")
    if mode == "backup":
        root = os.environ["RECIPE_SUPABASE_URL"].rstrip("/")
        destination.mkdir(parents=True, exist_ok=False)
        records = []
        for name in list_objects(root):
            target = safe_path(destination, name)
            target.parent.mkdir(parents=True, exist_ok=True)
            url = root + "/storage/v1/object/authenticated/" + BUCKET + "/" + urllib.parse.quote(name)
            blob = request(url)
            target.write_bytes(blob)
            records.append({"name": name, "size": len(blob),
                            "sha256": hashlib.sha256(blob).hexdigest()})
        (destination / "manifest.json").write_text(
            json.dumps({"bucket": BUCKET, "objects": records}, indent=2), encoding="utf-8")
    else:
        manifest = json.loads((destination / "manifest.json").read_text(encoding="utf-8"))
        assert manifest["bucket"] == BUCKET
        for entry in manifest["objects"]:
            blob = safe_path(destination, entry["name"]).read_bytes()
            assert len(blob) == entry["size"]
            assert hashlib.sha256(blob).hexdigest() == entry["sha256"]
            if mode == "restore":
                import mimetypes
                root = os.environ["RECIPE_SUPABASE_URL"].rstrip("/")
                path = urllib.parse.quote(entry["name"], safe="/")
                url = root + "/storage/v1/object/" + BUCKET + "/" + path
                request(url, blob, mimetypes.guess_type(entry["name"])[0] or "application/octet-stream")
                restored = request(root + "/storage/v1/object/authenticated/" + BUCKET + "/" + path)
                assert hashlib.sha256(restored).hexdigest() == entry["sha256"]
        print(f"Verified {len(manifest['objects'])} objects")


if __name__ == "__main__":
    main()
