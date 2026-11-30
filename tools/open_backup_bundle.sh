#!/usr/bin/env bash
set -euo pipefail
if [ "$#" -ne 3 ] || [ ! -f "$1" ] || [ ! -f "$2" ]; then
  echo 'Usage: open_backup_bundle.sh /private/backup.gpg /private/passphrase-file /private/empty-directory' >&2
  exit 2
fi
destination="$(realpath -m "$3")"
case "$destination" in "$(pwd)"/*) echo 'Private destination required' >&2; exit 2 ;; esac
test ! -e "$destination"
umask 077
mkdir -m 700 -- "$destination"
trap 'rm -rf -- "$destination"' ERR
gpg --batch --yes --pinentry-mode loopback --passphrase-file "$2" \
  --decrypt "$1" 2>/dev/null | tar -xf - -C "$destination"
(cd "$destination/db" && sha256sum -c database.sha256)
python tools/storage_archive.py verify "$destination/objects"
trap - ERR
echo 'Decrypted private bundle and verified hashes.' >&2
