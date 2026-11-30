#!/usr/bin/env bash
set -euo pipefail
if [ "$#" -ne 3 ] || [ ! -f "$1" ] || [ ! -f "$2" ]; then
  echo 'Usage: open_backup_bundle.sh /private/backup.gpg /private/passphrase-file /private/empty-directory' >&2
  exit 2
fi
tools_dir="$(cd "$(dirname "$0")" && pwd)"
destination="$(python3 "$tools_dir/private_paths.py" "$3")"
test ! -e "$destination"
umask 077
mkdir -m 700 -- "$destination"
trap 'rm -rf -- "$destination"' ERR
# Authenticate the entire encrypted stream before trusting archive entries.
gpg --batch --yes --pinentry-mode loopback --passphrase-file "$2" \
  --output "$destination/bundle.tar" --decrypt "$1" 2>/dev/null
python3 - "$destination" <<'PYTHON'
import sys, tarfile
from pathlib import Path
root = Path(sys.argv[1])
with tarfile.open(root / "bundle.tar", "r:") as archive:
    for member in archive.getmembers():
        parts = member.name.split("/")
        if (parts[0] not in ("db", "objects") or any(p in (".", "..", "") for p in parts)
                or not (member.isdir() or member.isfile())):
            sys.exit("invalid backup archive entry")
    archive.extractall(root)
(root / "bundle.tar").unlink()
PYTHON
(cd "$destination/db" && shasum -a 256 -c database.sha256)
python3 "$tools_dir/storage_archive.py" verify "$destination/objects"
trap - ERR
echo 'Decrypted private bundle and verified hashes.' >&2
