"""Generate SQL for rehearsing an Antonino logical backup on disposable PostgreSQL."""

import json
import sys


APP_TABLES = (
    "private.recipe_authors",
    "public.recipes",
    "public.recipe_texts",
    "public.recipe_ingredients",
    "public.recipe_links",
    "public.recipe_photos",
    "private.recipe_sources",
    "private.recipe_versions",
    "private.recipe_requests",
    "private.mcp_grants",
    "public.recipe_mcp_favorites",
)


def main():
    if len(sys.argv) != 2 or sys.argv[1] != "--disposable-test":
        raise SystemExit("Use --disposable-test with the schema from the backup and the isolated SQL test bootstrap.")
    snapshot = json.load(sys.stdin)
    if snapshot.get("project") != "cmcsbartuhsbruzqccfx":
        raise SystemExit("Unexpected backup project.")
    tables = snapshot["tables"]
    if any(not isinstance(tables.get(name), list) for name in (*APP_TABLES, "auth.users", "storage.objects")):
        raise SystemExit("Incomplete backup.")
    if tables["storage.objects"]:
        raise SystemExit("Restore Storage bytes with the full backup tools before replaying a snapshot with photos.")

    raw = json.dumps(tables, ensure_ascii=False, separators=(",", ":")).encode("utf-8").hex()
    print("BEGIN;")
    print("SET LOCAL TIME ZONE 'UTC';")
    print("CREATE TEMP TABLE antonino_snapshot (tables jsonb) ON COMMIT DROP;")
    print(f"INSERT INTO antonino_snapshot VALUES (convert_from(decode('{raw}','hex'), 'UTF8')::jsonb);")
    print("""
INSERT INTO auth.users(id)
SELECT (item->>'id')::uuid FROM antonino_snapshot,
     jsonb_array_elements(tables->'auth.users') AS item;
""")
    for table in APP_TABLES:
        print(f"INSERT INTO {table} SELECT record.* FROM antonino_snapshot, "
              f"jsonb_populate_recordset(NULL::{table},tables->'{table}') AS record;")
        print(f"""
DO $$ BEGIN
    IF EXISTS (SELECT to_jsonb(row) FROM {table} row
               EXCEPT ALL SELECT jsonb_array_elements(tables->'{table}') FROM antonino_snapshot)
        OR EXISTS (SELECT jsonb_array_elements(tables->'{table}') FROM antonino_snapshot
                   EXCEPT ALL SELECT to_jsonb(row) FROM {table} row) THEN
        RAISE EXCEPTION 'Mismatch in {table}';
    END IF;
END $$;
""")
    print("COMMIT;")


if __name__ == "__main__":
    try:
        main()
    except BrokenPipeError:
        raise SystemExit(1) from None
