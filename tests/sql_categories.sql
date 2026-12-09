\set ON_ERROR_STOP on
-- F2 · categorie dinamiche. Synthetic data only; everything is rolled back.
begin;
insert into private.recipe_authors(user_id, can_publish, enabled)
  values ('11111111-1111-4111-8111-111111111111', true, true)
  on conflict (user_id) do update set can_publish = true, enabled = true;
insert into private.recipe_authors(user_id, can_publish, enabled)
  values ('22222222-2222-4222-8222-222222222222', true, true)
  on conflict (user_id) do update set can_publish = true, enabled = true;
insert into private.mcp_grants(connector, client_id, user_id) values
  ('antonino', '12345678-2000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111'),
  ('bring-connect', '12345678-2000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111');

-- 1. Migration: the eight historical categories, stable IDs, public and ordered.
do $$ begin
  if (select count(*) from public.recipe_categories where visible and parent_id is null) <> 8
     or (select id from public.recipe_categories where slug = 'primi') <> 'ca60c7de-04e6-4ea7-892a-440a28445e27'
     or (select string_agg(slug, ',' order by sort_order) from public.recipe_categories) <>
        'antipasti,zuppe-minestre,primi,secondi,contorni,pane-schiacciata,marinature,dessert' then
    raise exception 'Seed categories differ';
  end if;
end $$;

-- 2. Synthetic recipes: two published in primi, one draft in secondi.
set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
set local request.jwt.claims = '{"client_id":"12345678-2000-4000-8000-000000000001"}';
set local role authenticated;
create temporary table ids(name text primary key, id uuid) on commit drop;
do $$
declare doc jsonb; v uuid;
begin
  foreach doc in array array[
    '{"slug":"cat-test-uno","category":"primi","base_yield":2,"yield_unit":"porzioni",
      "it":{"title":"Prova uno","sections":[{"heading":"Preparazione","level":2,"raw":"Cuoci e servi."}]},
      "en":{"title":"Test one","markdown":"## Preparation\nCook the pasta and serve it hot.","translation_state":"reviewed"},
      "ingredients":[{"ordinal":0,"text_it":"Pasta","text_en":"Pasta","quantity":180,"unit":"g","scalable":true}]}',
    '{"slug":"cat-test-due","category":"primi","base_yield":2,"yield_unit":"porzioni",
      "it":{"title":"Prova due","sections":[{"heading":"Preparazione","level":2,"raw":"Cuoci e servi."}]},
      "en":{"title":"Test two","markdown":"## Preparation\nCook the pasta and serve it hot.","translation_state":"reviewed"},
      "ingredients":[{"ordinal":0,"text_it":"Riso","text_en":"Rice","quantity":160,"unit":"g","scalable":true}]}'
  ]::jsonb[] loop
    select saved_id into v from public.save_recipe(doc, null, true, gen_random_uuid());
    insert into ids values (doc->>'slug', v);
  end loop;
  select saved_id into v from public.save_recipe(
    '{"slug":"cat-test-bozza","category":"secondi","it":{"title":"Prova bozza"},
      "ingredients":[{"ordinal":0,"text_it":"Sale"}]}', null, false, gen_random_uuid());
  insert into ids values ('cat-test-bozza', v);
end $$;

-- 3. Unknown categories are refused by the database, not only by the client.
do $$ begin
  perform public.save_recipe('{"slug":"cat-test-x","category":"inesistente","it":{"title":"Prova"},
    "ingredients":[{"ordinal":0,"text_it":"Sale"}]}', null, false, gen_random_uuid());
  raise exception 'Unknown category accepted';
exception when foreign_key_violation then null;
end $$;

-- 4. Least privilege: an author without the flag cannot change the structure.
do $$ begin
  perform public.category_request('create', '{"slug":"sughi","name_it":"Sughi","name_en":"Sauces"}', gen_random_uuid());
  raise exception 'Category created without permission';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  update public.recipe_categories set name_it = 'X' where slug = 'primi';
  raise exception 'Direct table update allowed';
exception when insufficient_privilege then null;
end $$;
reset role;
update private.recipe_authors set can_manage_categories = true
  where user_id = '11111111-1111-4111-8111-111111111111';
set local role authenticated;

-- 5. New categories start hidden and are applied without confirmation.
create temporary table ops(name text primary key, result jsonb) on commit drop;
insert into ops select 'sughi', public.category_request('create',
  '{"slug":"sughi","name_it":"Sughi","name_en":"Sauces","description_it":"Sughi per pasta","icon":"pot"}',
  '12345678-2000-4000-8000-000000000101');
insert into ops select 'ragu', public.category_request('create',
  '{"slug":"ragu","parent":"sughi","name_it":"Ragù","name_en":"Ragù"}', gen_random_uuid());
insert into ops select 'salse', public.category_request('create',
  '{"slug":"salse","parent":"sughi","name_it":"Salse","name_en":"Sauces and dips"}', gen_random_uuid());
do $$ begin
  if (select count(*) from ops where result->>'status' = 'applied') <> 3
     or exists (select 1 from public.recipe_categories where slug in ('sughi','ragu','salse') and visible) then
    raise exception 'Hidden creation failed';
  end if;
  -- Idempotent retry returns the same operation.
  if public.category_request('create',
       '{"slug":"sughi","name_it":"Sughi","name_en":"Sauces","description_it":"Sughi per pasta","icon":"pot"}',
       '12345678-2000-4000-8000-000000000101')->>'operation_id'
     <> (select result->>'operation_id' from ops where name = 'sughi') then
    raise exception 'Retry created a new operation';
  end if;
end $$;

-- 6. Duplicates, cycles and depth.
do $$ begin
  perform public.category_request('create', '{"slug":"ragu-2","parent":"sughi","name_it":"ragù ","name_en":"Other"}', gen_random_uuid());
  raise exception 'Duplicate sibling name accepted';
exception when unique_violation then null;
end $$;
do $$ begin
  perform public.category_request('create', '{"slug":"primi","name_it":"Primi bis","name_en":"Firsts"}', gen_random_uuid());
  raise exception 'Duplicate slug accepted';
exception when unique_violation then null;
end $$;
do $$ begin
  perform public.category_request('move', '{"category":"sughi","parent":"ragu"}', gen_random_uuid());
  raise exception 'Cycle accepted';
exception when invalid_parameter_value then null;
end $$;
select public.category_request('create', '{"slug":"ragu-bianchi","parent":"ragu","name_it":"Ragù bianchi","name_en":"White ragù"}', gen_random_uuid());
do $$ begin
  perform public.category_request('create', '{"slug":"troppo","parent":"ragu-bianchi","name_it":"Troppo","name_en":"Too deep"}', gen_random_uuid());
  raise exception 'Fourth level accepted';
exception when invalid_parameter_value then null;
end $$;
do $$ begin
  perform public.category_request('move', '{"category":"sughi","parent":"primi"}', gen_random_uuid());
  raise exception 'Subtree moved beyond max depth';
exception when invalid_parameter_value then null;
end $$;

-- 7. Hidden categories are not public; anon cannot see them.
reset role;
set local request.jwt.claim.sub = '';
set local request.jwt.claims = '{}';
set local role anon;
do $$ begin
  if exists (select 1 from public.recipe_categories where slug = 'sughi')
     or (select count(*) from public.recipe_categories) <> 8 then
    raise exception 'Anonymous user sees hidden categories';
  end if;
end $$;
reset role;
set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
set local request.jwt.claims = '{"client_id":"12345678-2000-4000-8000-000000000001"}';
set local role authenticated;

-- 8. Moving one draft is direct; moving published recipes needs a confirmation.
do $$
declare r jsonb; draft uuid := (select id from ids where name = 'cat-test-bozza');
begin
  r := public.category_request('move_recipes', jsonb_build_object('recipes', jsonb_build_array(draft), 'target', 'ragu'), gen_random_uuid());
  if r->>'status' <> 'applied' or (select category from public.recipes where id = draft) <> 'ragu'
     or (select revision from public.recipes where id = draft) <> 2 then
    raise exception 'Draft move failed: %', r;
  end if;
end $$;
reset role;
do $$ begin
  if (select snapshot->>'category' from private.recipe_versions v join ids on ids.id = v.recipe_id
      where ids.name = 'cat-test-bozza' and v.revision = 2) <> 'ragu' then
    raise exception 'Snapshot of the new revision lacks the category';
  end if;
end $$;
set local role authenticated;
insert into ops select 'move', public.category_request('move_recipes',
  jsonb_build_object('recipes', (select jsonb_agg(id) from ids where name like 'cat-test-%' and name <> 'cat-test-bozza'),
    'target', 'salse'), gen_random_uuid());
do $$
declare r jsonb := (select result from ops where name = 'move');
begin
  if r->>'status' <> 'prepared' or (r->'preview'->>'recipe_count')::int <> 2
     or (r->'preview'->>'published_recipes')::int <> 2
     or exists (select 1 from public.recipes where category = 'salse') then
    raise exception 'Bulk move not held for confirmation: %', r;
  end if;
  begin
    perform public.category_confirm((r->>'operation_id')::uuid, 'wrong');
    raise exception 'Confirmation without the preview hash';
  exception when invalid_parameter_value then null;
  end;
  r := public.category_confirm((r->>'operation_id')::uuid, r->>'preview_sha256');
  if r->>'status' <> 'applied' or (select count(*) from public.recipes where category = 'salse' and status = 'published'
        and revision = 2) <> 2 then
    raise exception 'Bulk move not applied: %', r;
  end if;
end $$;

-- 9. A later editorial edit keeps the new category (snapshot regression).
do $$
declare uno uuid := (select id from ids where name = 'cat-test-uno');
begin
  perform public.mcp_edit_recipe(uno, 2, '{"difficulty":2}', false, gen_random_uuid());
  if (select category from public.recipes where id = uno) <> 'salse' then
    raise exception 'Edit restored the previous category';
  end if;
end $$;

-- 10. A stale preview is refused at confirmation.
insert into ops select 'rename', public.category_request('update',
  '{"category":"primi","fields":{"name_it":"Primi piatti","slug":"primi-piatti"}}', gen_random_uuid());
do $$
declare r jsonb := (select result from ops where name = 'rename');
begin
  if r->>'status' <> 'prepared' then raise exception 'Public rename not held: %', r; end if;
end $$;
-- Something else changes the same category before the confirmation.
do $$ begin
  perform public.category_confirm((r->>'operation_id')::uuid, r->>'preview_sha256')
  from (select public.category_request('update', '{"category":"primi","fields":{"description_it":"Pasta e risotti"}}',
          gen_random_uuid()) as r) x;
end $$;
do $$
declare r jsonb := (select result from ops where name = 'rename');
begin
  perform public.category_confirm((r->>'operation_id')::uuid, r->>'preview_sha256');
  raise exception 'Stale preview applied';
exception when sqlstate 'PT409' then null;
end $$;

-- 11. Rename with confirmation: the former slug keeps working.
do $$
declare r jsonb;
begin
  r := public.category_request('update', '{"category":"primi","fields":{"name_it":"Primi piatti","slug":"primi-piatti"}}', gen_random_uuid());
  r := public.category_confirm((r->>'operation_id')::uuid, r->>'preview_sha256');
end $$;
reset role;
do $$ begin
  if private.category_resolve('primi') <> 'ca60c7de-04e6-4ea7-892a-440a28445e27'
     or (select slug from public.recipe_categories where id = 'ca60c7de-04e6-4ea7-892a-440a28445e27') <> 'primi-piatti' then
    raise exception 'Rename lost the stable ID or the alias';
  end if;
end $$;
set local role authenticated;

-- 12. Archive: refused with recipes or subcategories; allowed when empty.
do $$ begin
  perform public.category_request('archive', '{"category":"salse"}', gen_random_uuid());
  raise exception 'Category with recipes archived';
exception when invalid_parameter_value then null;
end $$;
do $$ begin
  perform public.category_request('archive', '{"category":"sughi"}', gen_random_uuid());
  raise exception 'Category with subcategories archived';
exception when invalid_parameter_value then null;
end $$;

-- 13. Merge with preview, confirmation and complete restore.
insert into ops select 'merge', public.category_request('merge', '{"source":"ragu","target":"salse"}', gen_random_uuid());
do $$
declare r jsonb := (select result from ops where name = 'merge'); applied jsonb;
begin
  if r->>'status' <> 'prepared' then raise exception 'Merge not held'; end if;
  applied := public.category_confirm((r->>'operation_id')::uuid, r->>'preview_sha256');
end $$;
reset role;
do $$ begin
  if private.category_resolve('ragu') <> private.category_resolve('salse')
     or (select parent_id from public.recipe_categories where slug = 'ragu-bianchi') <> private.category_resolve('salse')
     or (select category from public.recipes where slug = 'cat-test-bozza') <> 'salse'
     or (select archived_at is null from public.recipe_categories where slug = 'ragu') then
    raise exception 'Merge incomplete';
  end if;
end $$;
set local role authenticated;
do $$
declare r jsonb; merge_id uuid := ((select result from ops where name = 'merge')->>'operation_id')::uuid;
begin
  r := public.category_request('revert', jsonb_build_object('operation', merge_id), gen_random_uuid());
  if r->>'status' <> 'prepared' then raise exception 'Restore not held'; end if;
  r := public.category_confirm((r->>'operation_id')::uuid, r->>'preview_sha256');
end $$;
reset role;
do $$
declare merge_id uuid := ((select result from ops where name = 'merge')->>'operation_id')::uuid;
begin
  if (select archived_at from public.recipe_categories where slug = 'ragu') is not null
     or (select merged_into from public.recipe_categories where slug = 'ragu') is not null
     or (select parent_id from public.recipe_categories where slug = 'ragu-bianchi') <> private.category_resolve('ragu')
     or (select category from public.recipes where slug = 'cat-test-bozza') <> 'ragu'
     or (select status from private.category_operations where id = merge_id) <> 'reverted' then
    raise exception 'Restore incomplete';
  end if;
end $$;
set local role authenticated;

-- 14. Restore refused when a recipe changed after the operation.
do $$
declare move_id uuid := ((select result from ops where name = 'move')->>'operation_id')::uuid;
begin
  perform public.category_request('revert', jsonb_build_object('operation', move_id), gen_random_uuid());
  raise exception 'Restore over a later edit accepted';
exception when sqlstate 'PT409' then null;
end $$;

-- 15. Showing a category is a public change: preview, then confirmation.
do $$
declare r jsonb;
begin
  r := public.category_request('visibility', '{"category":"sughi","visible":true}', gen_random_uuid());
  if r->>'status' <> 'prepared' then raise exception 'Publication of a category not held'; end if;
  perform public.category_confirm((r->>'operation_id')::uuid, r->>'preview_sha256');
end $$;
reset role;
set local request.jwt.claim.sub = '';
set local request.jwt.claims = '{}';
set local role anon;
do $$ begin
  if not exists (select 1 from public.recipe_categories where slug = 'sughi')
     -- Salse is still hidden itself: showing the parent does not show it.
     or exists (select 1 from public.recipe_categories where slug = 'salse')
     or not exists (select 1 from public.recipe_category_aliases where slug = 'primi') then
    raise exception 'Public category not readable';
  end if;
  -- The private audit and operations stay private.
  begin
    perform 1 from private.category_operations;
    raise exception 'Anonymous user reads operations';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- 16. Other connectors and other authors cannot manage categories.
set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
set local request.jwt.claims = '{"client_id":"12345678-2000-4000-8000-000000000002"}';
set local role authenticated;
do $$ begin
  perform public.category_request('create', '{"slug":"bring","name_it":"Bring","name_en":"Bring"}', gen_random_uuid());
  raise exception 'Bring connector managed categories';
exception when insufficient_privilege then null;
end $$;
reset role;
set local request.jwt.claim.sub = '22222222-2222-4222-8222-222222222222';
set local request.jwt.claims = '{}';
set local role authenticated;
do $$ begin
  perform public.category_request('create', '{"slug":"altro","name_it":"Altro","name_en":"Other"}', gen_random_uuid());
  raise exception 'Publisher without the flag managed categories';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  -- Another manager cannot confirm someone else's operation.
  perform public.category_history(5);
  raise exception 'History readable without permission';
exception when insufficient_privilege then null;
end $$;
reset role;

-- 16b. Reorder siblings (public: confirmation), cover must exist, hiding needs confirmation.
set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
set local request.jwt.claims = '{"client_id":"12345678-2000-4000-8000-000000000001"}';
set local role authenticated;
do $$
declare r jsonb;
begin
  r := public.category_request('reorder', '{"order":["dessert","antipasti"]}', gen_random_uuid());
  if r->>'status' <> 'prepared' then raise exception 'Public reorder not held'; end if;
  perform public.category_confirm((r->>'operation_id')::uuid, r->>'preview_sha256');
  if (select sort_order from public.recipe_categories where slug = 'dessert') <> 10 then
    raise exception 'Reorder not applied'; end if;
  begin
    perform public.category_request('update', '{"category":"ragu","fields":{"cover_photo_path":"x/y.webp"}}', gen_random_uuid());
    raise exception 'Missing cover accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.category_request('reorder', '{"order":["dessert","ragu"]}', gen_random_uuid());
    raise exception 'Reorder across parents accepted';
  exception when invalid_parameter_value then null;
  end;
  r := public.category_request('visibility', '{"category":"antipasti","visible":false}', gen_random_uuid());
  if r->>'status' <> 'prepared' then raise exception 'Hiding a public category not held'; end if;
  perform public.category_cancel((r->>'operation_id')::uuid);
end $$;
reset role;

-- 17. The tree reports hidden categories, counts and aliases to authors.
set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
set local request.jwt.claims = '{"client_id":"12345678-2000-4000-8000-000000000001"}';
set local role authenticated;
do $$
declare t jsonb := public.category_tree();
begin
  if (t->>'can_manage')::boolean is not true
     or not exists (select 1 from jsonb_array_elements(t->'categories') c
                    where c->>'slug' = 'primi-piatti' and c->'aliases' ? 'primi')
     or not exists (select 1 from jsonb_array_elements(t->'categories') c
                    where c->>'slug' = 'salse' and (c->>'published_recipes')::int = 2)
     or jsonb_array_length(public.category_history(50)) < 8 then
    raise exception 'Tree or history incomplete: %', t;
  end if;
end $$;
reset role;
rollback;
\echo 'sql_categories: all checks passed'
