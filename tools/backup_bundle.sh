#!/usr/bin/env bash
set -euo pipefail
# Encrypt the database and Storage bytes as one authenticated OpenPGP bundle.
# Passphrase file must be created outside the checkout with mode 0600.
if [ "$#" -ne 2 ] || [ ! -f "$2" ] || [ ! -s "$2" ] ||
   [ -z "${RECIPE_DATABASE_URL:-}" ] || [ -z "${RECIPE_SUPABASE_URL:-}" ] ||
   [ -z "${RECIPE_SERVICE_ROLE_KEY:-}" ]; then
  echo 'Usage: backup_bundle.sh /private/backup.gpg /private/passphrase-file (set RECIPE_* variables)' >&2
  exit 2
fi
destination="$(realpath -m "$1")"
passphrase="$(realpath "$2")"
case "$destination:$passphrase" in
  "$(pwd)"/*|*:"$(pwd)"/*) echo 'Private paths must be outside the checkout' >&2; exit 2 ;;
esac
test ! -e "$destination"
test "$(stat -c %a "$passphrase")" = 600
umask 077
work="$(mktemp -d)"
partial="${destination}.partial.$$"
trap 'rm -rf -- "$work"; rm -f -- "$partial"' EXIT
bash tools/db_backup.sh "$work/db"
python tools/storage_archive.py backup "$work/objects"
python tools/storage_archive.py verify "$work/objects"
(cd "$work/db" && sha256sum -c database.sha256)
tar -C "$work" -cf - db objects | gpg --batch --yes --pinentry-mode loopback \
  --passphrase-file "$passphrase" --symmetric --cipher-algo AES256 --output "$partial"
gpg --batch --yes --pinentry-mode loopback --passphrase-file "$passphrase" \
  --decrypt "$partial" 2>/dev/null | tar -tf - >/dev/null
mv -- "$partial" "$destination"
echo 'Encrypted bundle verified; keep its passphrase separately.' >&2
