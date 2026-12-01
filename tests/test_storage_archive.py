import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from tools import storage_archive as archive


class StorageArchiveTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name) / "objects"
        self.origin = "http://127.0.0.1:58421"
        self.addCleanup(patch.stopall)
        patch.dict(os.environ, {"RECIPE_SUPABASE_URL": self.origin}).start()
        self.request = patch.object(archive, "request").start()
        self.paths = {"a/photo": b"first", "a/photo/other.webp": b"second", "manifest.json": b"third"}
        self.present = dict(self.paths)
        self.uploads = []

        def storage(url, body=None, content_type=None):
            path = url.removeprefix(self.origin + "/storage/v1/")
            if path == "bucket":
                return json.dumps([{"id": archive.BUCKET}]).encode()
            if path.startswith("object/list/"):
                prefix = json.loads(body)["prefix"]
                children = {}
                for name, blob in self.present.items():
                    if not name.startswith(prefix):
                        continue
                    child, slash, _ = name.removeprefix(prefix).partition("/")
                    # Storage allows an object and a folder at the same prefix.
                    if slash:
                        children[child, "folder"] = {"name": child, "id": None}
                    else:
                        children[child, "file"] = {"name": child, "id": name,
                            "metadata": {"mimetype": "image/webp", "size": len(blob)}}
                return json.dumps(list(children.values())).encode()
            if path.startswith("object/authenticated/recipe-photos/"):
                return self.present[path.removeprefix("object/authenticated/recipe-photos/")]
            name = path.removeprefix("object/recipe-photos/")
            self.assertNotIn(name, self.present)
            self.present[name] = body
            self.uploads.append((name, content_type))
            return b"{}"

        self.request.side_effect = storage

    def test_roundtrip_preserves_mime_paths_and_retries(self):
        archive.backup(self.directory)
        verified = archive.verify(self.directory)
        self.present.clear()
        archive.restore(verified)
        self.assertEqual(self.present, self.paths)
        self.assertEqual(sorted(self.uploads), sorted((name, "image/webp") for name in self.paths))
        archive.restore(verified)
        self.assertEqual(len(self.uploads), len(self.paths))
        self.present["a/photo"] = b"changed"
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            archive.restore(verified)
        self.assertEqual(self.present["a/photo"], b"changed")

    def test_corruption_detected_even_under_optimized_python(self):
        archive.backup(self.directory)
        path = self.directory / "blobs" / hashlib.sha256(b"first").hexdigest()
        path.write_bytes(b"other")
        script = Path(archive.__file__)
        result = subprocess.run([sys.executable, "-O", str(script), "verify", str(self.directory)],
                                capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b"SHA-256", result.stderr)

    def test_pre_migration_empty_archive(self):
        self.request.side_effect = None
        self.request.return_value = b"[]"
        archive.backup(self.directory)
        self.assertEqual(archive.verify(self.directory), [])
        self.assertFalse(json.loads((self.directory / "manifest.json").read_text())["bucket_exists"])
        self.assertEqual(self.request.call_count, 1)

    def test_legacy_manifest_still_restores(self):
        self.directory.mkdir()
        (self.directory / "photo.webp").write_bytes(b"first")
        record = {"name": "photo.webp", "size": 5, "sha256": hashlib.sha256(b"first").hexdigest()}
        (self.directory / "manifest.json").write_text(json.dumps({"bucket": archive.BUCKET, "objects": [record]}))
        archive.restore(archive.verify(self.directory))
        self.assertIn(("photo.webp", "image/webp"), self.uploads)

    def test_restore_origin_checked_even_for_empty_archive(self):
        with patch.dict(os.environ, {"RECIPE_SUPABASE_URL": "https://example.invalid"}):
            with self.assertRaisesRegex(ValueError, "loopback"):
                archive.restore([])
        self.request.assert_not_called()
