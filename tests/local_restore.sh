#!/usr/bin/env bash
set -euo pipefail
umask 077

# CI only: destroys the disposable local stack. Never accept a linked project.
private_dir="$(mktemp -d)"
trap 'rm -rf -- "$private_dir"' EXIT
export LOCAL_TEST_STATE="$private_dir/state.json"
eval "$(supabase status -o env)"
[[ "$API_URL" == "http://127.0.0.1:"* && "$DB_URL" == *@127.0.0.1:*/* ]] || exit 2
export API_URL DB_URL ANON_KEY SERVICE_ROLE_KEY
export RECIPE_DATABASE_URL="$DB_URL" RECIPE_SUPABASE_URL="$API_URL" RECIPE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY"
policy_fingerprint() {
  psql -X -A -t -v ON_ERROR_STOP=1 "$DB_URL" -c \
    "select md5(string_agg(item, E'\\n' order by item)) from (
       select 'policy:'||schemaname||'.'||tablename||':'||policyname||':'||roles::text||':'||cmd||':'||coalesce(qual,'')||':'||coalesce(with_check,'') as item
         from pg_policies where (schemaname='public' and (tablename like 'recipe%' or tablename like 'editorial%')) or (schemaname='storage' and policyname like 'recipe_photo_storage_%')
       union all
       select 'rls:'||n.nspname||'.'||c.relname||':'||c.relrowsecurity::text
         from pg_class c join pg_namespace n on n.oid=c.relnamespace
         where n.nspname in ('public','private') and c.relkind='r' and (c.relname like 'recipe%' or c.relname like 'editorial%')
       union all
       select 'grant:'||table_schema||'.'||table_name||':'||grantee||':'||privilege_type
         from information_schema.table_privileges
         where table_schema in ('public','private') and (table_name like 'recipe%' or table_name like 'editorial%') and grantee in ('anon','authenticated','PUBLIC')
       union all
       select 'column:'||table_schema||'.'||table_name||'.'||column_name||':'||grantee||':'||privilege_type
         from information_schema.column_privileges
         where table_schema in ('public','private') and (table_name like 'recipe%' or table_name like 'editorial%') and grantee in ('anon','authenticated','PUBLIC')
       union all
       select 'schema:private:'||rolname||':'||has_schema_privilege(oid,'private','usage')||':'||has_schema_privilege(oid,'private','create')
         from pg_roles where rolname in ('anon','authenticated')
       union all
       select 'routine:'||n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||'):'||
              pg_get_userbyid(p.proowner)||':'||p.prosecdef||':'||coalesce(p.proconfig::text,'')||':'||
              r.rolname||':'||has_function_privilege(r.oid,p.oid,'execute')
         from pg_proc p join pg_namespace n on n.oid=p.pronamespace cross join pg_roles r
         where n.nspname in ('public','private') and r.rolname in ('anon','authenticated')
     ) candidate_acl"
}

# Stable IDs, original bytes, all child rows, audit snapshots and retry receipts
# must survive a fresh database. Authentication may renew sessions on login.
data_fingerprint() {
  psql -X -A -t -v ON_ERROR_STOP=1 "$DB_URL" <<'SQL' | shasum -a 256
select format('select %L, count(*), coalesce(md5(string_agg(to_jsonb(t)::text, chr(10) order by to_jsonb(t)::text)), %L) from %I.%I t',
              schemaname || '.' || tablename, '', schemaname, tablename)
  from pg_tables where schemaname in ('public','private') and (tablename like 'recipe%' or tablename like 'editorial%')
  order by schemaname, tablename
\gexec
select id from auth.users order by id;
select id,user_id from auth.identities order by id;
SQL
}

python3 tests/full_stack.py create
data_before="$(data_fingerprint)"
acl_before="$(policy_fingerprint)"
openssl rand -base64 48 > "$private_dir/passphrase"
chmod 600 "$private_dir/passphrase"
bash tools/backup_bundle.sh "$private_dir/backup.gpg" "$private_dir/passphrase"
bash tools/open_backup_bundle.sh "$private_dir/backup.gpg" "$private_dir/passphrase" "$private_dir/recovered"
test -s "$private_dir/backup.gpg"
private_dir_archive="$private_dir/recovered"

# Prove that the archive, rather than just a fresh migration, can reinstate an
# actual policy definition. All other candidate policies are compared below.
pg_restore --list "$private_dir_archive/db/database.dump" | \
  awk '$4=="POLICY" && $5=="public" && $6=="recipes" && $7=="recipe_read"' \
  > "$private_dir_archive/db/restore-policy.toc"
test -s "$private_dir_archive/db/restore-policy.toc"
supabase stop --no-backup
if ! CI= supabase start >"$private_dir/start.log" 2>&1; then
  echo 'Could not restart disposable Supabase for the restore rehearsal.' >&2
  exit 1
fi
eval "$(supabase status -o env)"
[[ "$API_URL" == "http://127.0.0.1:"* && "$DB_URL" == *@127.0.0.1:*/* ]] || exit 2
export API_URL DB_URL ANON_KEY SERVICE_ROLE_KEY
export RECIPE_SUPABASE_URL="$API_URL" RECIPE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY"
psql -X -v ON_ERROR_STOP=1 "$DB_URL" -c 'drop policy recipe_read on public.recipes'
pg_restore --no-owner --exit-on-error --use-list="$private_dir_archive/db/restore-policy.toc" \
  --dbname="$DB_URL" "$private_dir_archive/db/database.dump"
export RECIPE_DATABASE_URL="$DB_URL"
bash tools/restore_local.sh "$private_dir_archive"
test "$(policy_fingerprint)" = "$acl_before"
test "$(data_fingerprint)" = "$data_before"
python3 tests/full_stack.py restored
