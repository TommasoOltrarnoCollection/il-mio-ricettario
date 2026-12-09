#!/usr/bin/env bash
# Replay an already decrypted, verified recipe bundle into a fresh local stack
# at the backed-up schema revision. Never creates roles or changes schema.
set -euo pipefail
umask 077
if [[ $# != 1 || -z ${RECIPE_DATABASE_URL:-} || -z ${RECIPE_SUPABASE_URL:-} ||
      -z ${RECIPE_SERVICE_ROLE_KEY:-} ]]; then
  echo 'Usage: restore_local.sh /private/opened-bundle (set local RECIPE_* variables)' >&2
  exit 2
fi
tools_dir="$(cd "$(dirname "$0")" && pwd)"
bundle="$(python3 "$tools_dir/private_paths.py" "$1")"
# Explicit URL components win over ambient libpq routing configuration.
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS
python3 - "$tools_dir" <<'PY'
import os, sys
from urllib.parse import urlsplit
sys.path.insert(0,sys.argv[1])
from storage_archive import storage_root
storage_root("restore")
url = urlsplit(os.environ["RECIPE_DATABASE_URL"])
if (url.scheme not in ("postgres","postgresql") or url.hostname not in ("127.0.0.1","localhost","::1")
        or url.query or url.fragment or not url.port or not url.path.strip("/")):
    sys.exit("restore requires a loopback PostgreSQL URL with an explicit port and database")
PY
(cd "$bundle/db" && shasum -a 256 -c database.sha256)
python3 "$tools_dir/storage_archive.py" verify "$bundle/objects"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
dump="$bundle/db/database.dump"
pg_restore --list "$dump" > "$work/archive.toc"
sql=(psql -X -qAt -v ON_ERROR_STOP=1 --dbname="$RECIPE_DATABASE_URL")
major="$("${sql[@]}" -c "select current_setting('server_version_num')::integer / 10000")"
python3 - "$work" "$bundle" "$major" "$tools_dir" <<'PY'
import json, re, sys
from pathlib import Path
work, bundle = map(Path, sys.argv[1:3])
sys.path.insert(0, sys.argv[4])
from storage_archive import BUCKETS, bucket_sections
toc = (work / "archive.toc").read_text()
major = re.search(r"Dumped from database version:\s*(\d+)", toc)
if not major or major[1] != sys.argv[3]:
    sys.exit("use the PostgreSQL major version of the archive")
order = ["auth.users", "auth.identities", "public.recipes", "private.recipe_authors",
         "public.recipe_texts", "public.recipe_ingredients", "public.recipe_links",
         "public.recipe_photos", "private.recipe_sources", "private.recipe_versions",
         "private.recipe_requests"]
with_mcp = [*order, "private.mcp_grants", "public.recipe_mcp_favorites"]
# Categories (F2) replay before recipes, which reference them by ID.
category_tables = ["public.recipe_categories", "public.recipe_category_aliases"]
with_categories = [*order[:2], *category_tables, *with_mcp[2:],
                   "private.category_operations", "private.category_audit"]
# F3 private lab, in foreign-key order.
with_lab = [*with_categories, "private.recipe_lab_owners", "private.recipe_lab", "private.recipe_lab_trials",
            "private.recipe_lab_notes", "private.recipe_lab_photos", "private.recipe_lab_events"]
rows = {}
for line in toc.splitlines():
    fields = line.split()
    if len(fields) < 8 or fields[3:5] != ["TABLE","DATA"]:
        continue
    schema, table = fields[5:7]
    name = f"{schema}.{table}"
    if name in with_lab:
        rows[name] = line
    elif schema in {"public","private"}:
        sys.exit("archive contains application tables outside this recovery plan")
present = [name for name in with_lab if name in rows]
if present not in (with_lab, with_categories, with_mcp, order, order[:2]):
    sys.exit("expected complete recipe schema or pre-migration archive, and managed Auth identity tables")
manifest = json.loads((bundle / "objects" / "manifest.json").read_text())
sections = bucket_sections(manifest, default_exists=bool(manifest.get("objects")) or "public.recipes" in rows)
(work / "data.toc").write_text("\n".join(rows[name] for name in present)+"\n")
# A fresh migration seeds the historical categories: they are replaced by the
# archived rows, never merged with them.
seeded = "public.recipe_categories" in present
checks = " or ".join(f"exists(select from {name})" for name in [*present, "storage.objects"]
                     if name != "public.recipe_categories")
bucket_checks = " or ".join(
    f"exists(select from storage.buckets where id='{bucket}') <> {'true' if sections[bucket]['exists'] else 'false'}"
    for bucket in BUCKETS)
known = ", ".join(f"'{bucket}'" for bucket in BUCKETS)
(work / "guard.sql").write_text(
    "lock table " + ", ".join([*present, "storage.buckets", "storage.objects"]) +
    " in share row exclusive mode;\n"
    f"do $$ begin if {checks} then raise exception 'destination must be empty'; end if; "
    f"if {bucket_checks} or "
    f"exists(select from storage.buckets where id not in ({known})) "
    "then raise exception 'destination bucket configuration differs'; end if; end $$;\n"
    + ("alter table public.recipe_categories disable trigger recipe_categories_guard;\n"
       "delete from public.recipe_categories;\n" if seeded else ""))
(work / "finish.sql").write_text(
    "alter table public.recipe_categories enable trigger recipe_categories_guard;\n"
    if seeded else "select 1;\n")
PY

# Use the same pg_restore to serialize both schemas. Object order can change
# after a policy is reinstated, so compare normalized TOC definition blocks.
pg_dump --dbname="$RECIPE_DATABASE_URL" --schema-only --format=custom \
  --schema=public --schema=private --no-owner --file="$work/target.dump"
for side in backup target; do
  archive="$dump"
  if [[ "$side" == target ]]; then archive="$work/target.dump"; fi
  pg_restore --schema-only --no-owner --schema=public --schema=private \
    --file="$work/$side.sql" "$archive"
done
python3 - "$work" <<'PY'
import re, sys
from pathlib import Path
work = Path(sys.argv[1])
def definitions(name):
    sql = (work / name).read_text()
    sql = re.sub(r"^\\(?:un)?restrict .*?$", "", sql, flags=re.M)
    blocks = re.split(r"^--\n-- Name: .*?\n--\n", sql, flags=re.M)
    return sorted(re.sub(r"^--.*?$", "", b, flags=re.M).strip() for b in blocks[1:])
if definitions("backup.sql") != definitions("target.sql"):
    sys.exit("local public/private schema differs from backup; prepare the matching revision")
PY

# Materialize the allowlisted statements privately before starting the transaction.
pg_restore --data-only --no-owner --exit-on-error --use-list="$work/data.toc" \
  --file="$work/data.sql" "$dump"
if ! "${sql[@]}" --single-transaction --file="$work/guard.sql" --file="$work/data.sql" --file="$work/finish.sql" \
      >"$work/replay.log" 2>&1; then
  echo 'Local database replay failed. Check destination emptiness, bucket and schema compatibility.' >&2
  exit 1
fi
echo 'Local database transaction committed. Verifying and restoring photo bytes.' >&2
if ! python3 "$tools_dir/storage_archive.py" restore "$bundle/objects"; then
  echo 'Keep this local stack. Resume only storage_archive.py restore on the same objects directory.' >&2
  exit 1
fi
# Check that the local Storage service wrote into this very database.
"${sql[@]}" -c "select coalesce(json_agg(json_build_array(bucket_id,name)),'[]') from storage.objects where bucket_id in ('recipe-photos','recipe-lab-photos')" > "$work/paths.json"
python3 - "$work/paths.json" "$bundle/objects/manifest.json" "$tools_dir" <<'PYTHON'
import json, sys
from pathlib import Path
paths, manifest = (json.loads(Path(arg).read_text()) for arg in sys.argv[1:3])
sys.path.insert(0, sys.argv[3])
from storage_archive import bucket_sections
expected = [[bucket, entry["name"]] for bucket, section in bucket_sections(manifest).items()
            for entry in section["objects"]]
if sorted(paths) != sorted(expected):
    sys.exit("restored database and Storage inventories differ; check both loopback endpoints")
PYTHON
echo 'Local recipe and identity replay complete.' >&2
