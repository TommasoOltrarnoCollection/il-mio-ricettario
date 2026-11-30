#!/usr/bin/env bash
set -euo pipefail

# CI only: destroys the disposable local stack. Never accept a linked project.
private_dir="$(mktemp -d)"
trap 'rm -rf -- "$private_dir"' EXIT
export LOCAL_TEST_STATE="$private_dir/state.json"
eval "$(supabase status -o env)"
export API_URL DB_URL ANON_KEY SERVICE_ROLE_KEY
export RECIPE_DATABASE_URL="$DB_URL" RECIPE_SUPABASE_URL="$API_URL" RECIPE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY"
policy_fingerprint() {
  psql -X -A -t -v ON_ERROR_STOP=1 "$DB_URL" -c \
    "select md5(string_agg(item, E'\\n' order by item)) from (
       select 'policy:'||schemaname||'.'||tablename||':'||policyname||':'||roles::text||':'||cmd||':'||coalesce(qual,'')||':'||coalesce(with_check,'') as item
         from pg_policies where (schemaname='public' and tablename like 'recipe%') or (schemaname='storage' and policyname like 'recipe_photo_storage_%')
       union all
       select 'rls:'||n.nspname||'.'||c.relname||':'||c.relrowsecurity::text
         from pg_class c join pg_namespace n on n.oid=c.relnamespace
         where n.nspname in ('public','private') and c.relkind='r' and c.relname like 'recipe%'
       union all
       select 'grant:'||table_schema||'.'||table_name||':'||grantee||':'||privilege_type
         from information_schema.table_privileges
         where table_schema in ('public','private') and table_name like 'recipe%' and grantee in ('anon','authenticated')
     ) candidate_acl"
}

python tests/full_stack.py create
acl_before="$(policy_fingerprint)"
openssl rand -base64 48 > "$private_dir/passphrase"
chmod 600 "$private_dir/passphrase"
bash tools/backup_bundle.sh "$private_dir/backup.gpg" "$private_dir/passphrase"
bash tools/open_backup_bundle.sh "$private_dir/backup.gpg" "$private_dir/passphrase" "$private_dir/recovered"
test -s "$private_dir/backup.gpg"
private_dir_archive="$private_dir/recovered"

# Select user data from the complete custom archive. Managed schemas and RLS
# definitions are recreated by local Supabase plus the candidate migration.
pg_restore --list "$private_dir_archive/db/database.dump" | python -c '
import sys
rows = []
order = {("auth", "users"): 0, ("auth", "identities"): 1,
         ("public", "recipes"): 2, ("private", "recipe_authors"): 3}
for line in sys.stdin:
    fields = line.split()
    if len(fields) < 8 or fields[3:5] != ["TABLE", "DATA"]:
        continue
    schema, table = fields[5:7]
    if schema in ("public", "private") or (schema == "auth" and table in ("users", "identities")):
        rows.append((order.get((schema, table), 4), line))
for _, line in sorted(rows, key=lambda item: item[0]):
    print(line, end="")
' > "$private_dir_archive/db/restore-data.toc"
test -s "$private_dir_archive/db/restore-data.toc"
# Prove that the archive, rather than just a fresh migration, can reinstate an
# actual policy definition. All other candidate policies are compared below.
pg_restore --list "$private_dir_archive/db/database.dump" | \
  awk '$4=="POLICY" && $5=="public" && $6=="recipes" && $7=="recipe_read"' \
  > "$private_dir_archive/db/restore-policy.toc"
test -s "$private_dir_archive/db/restore-policy.toc"
supabase stop --no-backup
CI= supabase start
eval "$(supabase status -o env)"
export API_URL DB_URL ANON_KEY SERVICE_ROLE_KEY
export RECIPE_SUPABASE_URL="$API_URL" RECIPE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY"
psql -X -v ON_ERROR_STOP=1 "$DB_URL" -c 'drop policy recipe_read on public.recipes'
pg_restore --no-owner --exit-on-error --use-list="$private_dir_archive/db/restore-policy.toc" \
  --dbname="$DB_URL" "$private_dir_archive/db/database.dump"
pg_restore --data-only --no-owner --exit-on-error \
  --use-list="$private_dir_archive/db/restore-data.toc" --dbname="$DB_URL" "$private_dir_archive/db/database.dump"
python tools/storage_archive.py restore "$private_dir_archive/objects"
test "$(policy_fingerprint)" = "$acl_before"
python tests/full_stack.py restored
