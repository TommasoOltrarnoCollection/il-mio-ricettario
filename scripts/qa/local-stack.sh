#!/usr/bin/env bash
# Run from the repository root. Only the temporary project's containers are used.
set -euo pipefail
umask 077
node tools/prepare_antonino_wasm.mjs
npx --yes --package deno@2.9.6 deno test --no-lock --node-modules-dir=manual --allow-read --allow-env tests/antonino_edge_test.ts tests/bring_edge_gateway_test.ts
work=$(mktemp -d)
project="brace-f3-$(basename "$work" | tr -cd '[:alnum:]' | tr '[:upper:]' '[:lower:]')"
cleanup() {
  supabase stop --workdir "$work" --no-backup >/dev/null 2>&1 || true
  rm -rf -- "$work"
}
trap cleanup EXIT
mkdir -p "$work/supabase"
cp -R supabase/migrations "$work/supabase/"
cat > "$work/supabase/config.toml" <<CONFIG
project_id = "$project"
[api]
port = 58421
[db]
port = 58422
shadow_port = 58420
major_version = 17
[studio]
enabled = false
[analytics]
enabled = false
[edge_runtime]
enabled = false
CONFIG
# Some CLI versions print local credentials during startup.
if ! supabase start --workdir "$work" -x realtime,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor >"$work/start.log" 2>&1; then
  echo 'Could not start disposable Supabase on local ports 58420–58422.' >&2
  exit 1
fi
supabase gen types --lang=typescript --schema public --workdir "$work" >"$work/database.ts"
node scripts/qa/check-schema.mjs "$work"
supabase status --workdir "$work" -o env >"$work/stack.env"
(
  . "$work/stack.env"
  [[ "$API_URL" == "http://127.0.0.1:58421" && "$DB_URL" == *@127.0.0.1:58422/* ]]
  export API_URL DB_URL ANON_KEY SERVICE_ROLE_KEY LOCAL_TEST_STATE="$work/fixture.json"
  psql -X -v ON_ERROR_STOP=1 "$DB_URL" -f tests/sql_editorial.sql
  python3 tests/full_stack.py create
)
# The frontend receives only anonymous credentials.
(
  . "$work/stack.env"
  export BRACE_LOCAL_API="$API_URL"
  BRACE_LOCAL_PUBLIC_KEY="${PUBLISHABLE_KEY:?}" node scripts/qa/published-offline.mjs
  BRACE_LOCAL_PUBLIC_KEY="$ANON_KEY" node scripts/qa/published-offline.mjs
)
