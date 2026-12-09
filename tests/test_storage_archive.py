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
        self.lab_paths = {"f/lab/r/t/trial.webp": b"lab-result", "f/lab/r/t/same.webp": b"first"}
        self.present = {"recipe-photos": dict(self.paths), "recipe-lab-photos": dict(self.lab_paths)}
        self.uploads = []

        def storage(url, body=None, content_type=None):
            path = url.removeprefix(self.origin + "/storage/v1/")
            if path == "bucket":
                return json.dumps([{"id": bucket} for bucket in self.present]).encode()
            if path.startswith("object/list/"):
                bucket = path.removeprefix("object/list/")
                prefix = json.loads(body)["prefix"]
                children = {}
                for name, blob in self.present[bucket].items():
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
            if path.startswith("object/authenticated/"):
                bucket, _, name = path.removeprefix("object/authenticated/").partition("/")
                return self.present[bucket][name]
            bucket, _, name = path.removeprefix("object/").partition("/")
            self.assertNotIn(name, self.present[bucket])
            self.present[bucket][name] = body
            self.uploads.append((bucket, name, content_type))
            return b"{}"

        self.request.side_effect = storage

    def test_roundtrip_preserves_mime_paths_and_retries(self):
        archive.backup(self.directory)
        verified = archive.verify(self.directory)
        for bucket in self.present.values():
            bucket.clear()
        archive.restore(verified)
        self.assertEqual(self.present, {"recipe-photos": self.paths, "recipe-lab-photos": self.lab_paths})
        expected = [("recipe-photos", name, "image/webp") for name in self.paths]
        expected += [("recipe-lab-photos", name, "image/webp") for name in self.lab_paths]
        self.assertEqual(sorted(self.uploads), sorted(expected))
        archive.restore(verified)
        self.assertEqual(len(self.uploads), len(expected))
        self.present["recipe-lab-photos"]["f/lab/r/t/trial.webp"] = b"changed"
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            archive.restore(verified)
        self.assertEqual(self.present["recipe-lab-photos"]["f/lab/r/t/trial.webp"], b"changed")

    def test_lab_objects_stay_in_lab_bucket(self):
        archive.backup(self.directory)
        manifest = json.loads((self.directory / "manifest.json").read_text())
        self.assertEqual(manifest["version"], 3)
        sections = archive.bucket_sections(manifest)
        self.assertEqual(sorted(e["name"] for e in sections["recipe-lab-photos"]["objects"]),
                         sorted(self.lab_paths))
        self.assertEqual(sorted(e["name"] for e in sections["recipe-photos"]["objects"]), sorted(self.paths))
        # Identical bytes in two buckets are stored once and verified for both.
        self.assertEqual(len(list((self.directory / "blobs").iterdir())), 4)
        manifest["buckets"].reverse()
        with self.assertRaisesRegex(ValueError, "format"):
            archive.bucket_sections(manifest)

    def test_backup_before_lab_migration(self):
        del self.present["recipe-lab-photos"]
        archive.backup(self.directory)
        sections = archive.bucket_sections(json.loads((self.directory / "manifest.json").read_text()))
        self.assertEqual(sections["recipe-lab-photos"], {"exists": False, "objects": []})
        self.assertEqual(len(archive.verify(self.directory)), len(self.paths))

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
        manifest = json.loads((self.directory / "manifest.json").read_text())
        self.assertEqual([section["exists"] for section in manifest["buckets"]], [False, False])
        self.assertEqual(self.request.call_count, 1)

    def test_legacy_manifest_still_restores(self):
        self.directory.mkdir()
        (self.directory / "photo.webp").write_bytes(b"first")
        record = {"name": "photo.webp", "size": 5, "sha256": hashlib.sha256(b"first").hexdigest()}
        (self.directory / "manifest.json").write_text(json.dumps({"bucket": archive.BUCKETS[0], "objects": [record]}))
        self.present["recipe-photos"].clear()
        archive.restore(archive.verify(self.directory))
        self.assertIn(("recipe-photos", "photo.webp", "image/webp"), self.uploads)

    def test_version_two_manifest_still_restores(self):
        archive.backup(self.directory)
        manifest = json.loads((self.directory / "manifest.json").read_text())
        main = archive.bucket_sections(manifest)["recipe-photos"]
        (self.directory / "manifest.json").write_text(json.dumps(
            {"version": 2, "bucket": "recipe-photos", "bucket_exists": True, "objects": main["objects"]}))
        verified = archive.verify(self.directory)
        self.assertEqual({bucket for bucket, _, _ in verified}, {"recipe-photos"})
        self.present["recipe-photos"].clear()
        archive.restore(verified)
        self.assertEqual(self.present["recipe-photos"], self.paths)

    def test_restore_origin_checked_even_for_empty_archive(self):
        with patch.dict(os.environ, {"RECIPE_SUPABASE_URL": "https://example.invalid"}):
            with self.assertRaisesRegex(ValueError, "loopback"):
                archive.restore([])
        self.request.assert_not_called()
