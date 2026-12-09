#!/usr/bin/env bash
set -euo pipefail
if [ "$#" -ne 2 ] || [ ! -s "$2" ] || [ -z "${RECIPE_DATABASE_URL:-}" ] ||
   [ -z "${RECIPE_SUPABASE_URL:-}" ] || [ -z "${RECIPE_SERVICE_ROLE_KEY:-}" ]; then
  echo 'Usage: backup_bundle.sh /private/backup.gpg /private/passphrase-file (set RECIPE_* variables)' >&2
  exit 2
fi
tools_dir="$(cd "$(dirname "$0")" && pwd)"
destination="$(python3 "$tools_dir/private_paths.py" "$1")"
passphrase="$(python3 "$tools_dir/private_paths.py" "$2")"
test ! -e "$destination"
python3 -c 'from pathlib import Path; import stat,sys; p=Path(sys.argv[1]); sys.exit(0 if p.is_file() and stat.S_IMODE(p.stat().st_mode)==0o600 else "passphrase file requires mode 0600")' "$passphrase"
umask 077
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
partial="$(mktemp "${destination}.partial.XXXXXXXX")"
trap 'rm -rf -- "$work"; rm -f -- "$partial"' EXIT
bash "$tools_dir/db_backup.sh" "$work/db"
python3 "$tools_dir/storage_archive.py" backup "$work/objects"
python3 "$tools_dir/storage_archive.py" verify "$work/objects"
# During the write freeze the SQL metadata and the independent Storage API must
# agree for both photo buckets, including on a project that predates either bucket.
psql --dbname="$RECIPE_DATABASE_URL" -X -A -t -v ON_ERROR_STOP=1 -c \
  "select json_object_agg(b.id, json_build_object('exists',exists(select from storage.buckets where id=b.id),
    'objects',coalesce((select json_agg(name order by name) from storage.objects where bucket_id=b.id),'[]')))
     from unnest(array['recipe-photos','recipe-lab-photos']) as b(id)" \
  > "$work/storage-inventory.json"
python3 - "$work" "$tools_dir" <<'PY'
import json, sys
from pathlib import Path
root = Path(sys.argv[1])
sys.path.insert(0, sys.argv[2])
from storage_archive import bucket_sections
inventory = json.loads((root / "storage-inventory.json").read_text())
sections = bucket_sections(json.loads((root / "objects/manifest.json").read_text()))
if sorted(inventory) != sorted(sections) or any(
        inventory[bucket]["exists"] != section["exists"] or
        sorted(inventory[bucket]["objects"]) != sorted(row["name"] for row in section["objects"])
        for bucket, section in sections.items()):
    sys.exit("database and Storage object inventories differ")
PY
(cd "$work/db" && shasum -a 256 -c database.sha256)
COPYFILE_DISABLE=1 tar -C "$work" -cf - db objects | gpg --batch --yes --pinentry-mode loopback \
  --passphrase-file "$passphrase" --symmetric --cipher-algo AES256 --output "$partial"
gpg --batch --yes --pinentry-mode loopback --passphrase-file "$passphrase" \
  --decrypt "$partial" 2>/dev/null | tar -tf - >/dev/null
# Atomic no-clobber publication in the output filesystem, including concurrent backups.
ln -- "$partial" "$destination"
echo 'Encrypted bundle verified; keep its passphrase separately.' >&2
