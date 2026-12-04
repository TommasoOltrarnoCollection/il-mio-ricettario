#!/usr/bin/env bash
set -euo pipefail
if [ "$#" -ne 1 ] || [ -z "${RECIPE_DATABASE_URL:-}" ]; then
  echo 'Usage: db_backup.sh /private/backup-directory (set RECIPE_DATABASE_URL)' >&2
  exit 2
fi
umask 077
tools_dir="$(cd "$(dirname "$0")" && pwd)"
destination="$(python3 "$tools_dir/private_paths.py" "$1")"
mkdir -m 700 -- "$destination"
pg_dump --dbname="$RECIPE_DATABASE_URL" --format=custom --no-owner \
  --schema=public --schema=private --schema=auth --schema=storage --schema=supabase_migrations \
  --exclude-table-data=private.bring_list_leases --file="$destination/database.dump"
pg_restore --list "$destination/database.dump" > "$destination/database.toc"
(cd "$destination" && shasum -a 256 database.dump > database.sha256)
echo "Database archive written. Back up Storage bytes separately and test a local restore." >&2
