#!/usr/bin/env bash
set -euo pipefail
# Explicit invocation only; supply RECIPE_DATABASE_URL securely in environment.
# Output directory must be outside checkout. Includes Auth and Storage metadata.
if [ "$#" -ne 1 ] || [ -z "${RECIPE_DATABASE_URL:-}" ]; then
  echo "Usage: RECIPE_DATABASE_URL=... bash tools/db_backup.sh /private/backup-directory" >&2
  exit 2
fi
case "$(realpath -m "$1")" in
  "$(pwd)"/*) echo "Backup destination must be outside public repository" >&2; exit 2 ;;
esac
mkdir -m 700 -- "$1"
pg_dump --dbname="$RECIPE_DATABASE_URL" --format=custom --no-owner \
  --schema=public --schema=private --schema=auth --schema=storage \
  --file="$1/database.dump"
pg_restore --list "$1/database.dump" > "$1/database.toc"
(cd "$1" && sha256sum database.dump > database.sha256)
echo "Database archive written. Back up Storage bytes separately and test a local restore." >&2
