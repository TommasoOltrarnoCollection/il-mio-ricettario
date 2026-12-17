\set ON_ERROR_STOP on
begin;
insert into private.mcp_grants(connector, client_id, user_id) values
  ('ricettario-mcp', '12345678-1000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111'),
  ('bring-connect', '12345678-1000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111');
set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
set local request.jwt.claims = '{"client_id":"12345678-1000-4000-8000-000000000001"}';
set local role authenticated;
select saved_id as imported_id from public.save_recipe(
  jsonb_build_object('slug','mcp-imported',
    'category','primi','it','{"title":"Titolo importato"}'::jsonb,
    'ingredients','[{"ordinal":0,"text_it":"Sale"}]'::jsonb,
    'source_key','private/mcp-fixture.md','original_markdown','fixture',
    'source_sha256','f16d05ec6b29248d2c61adb1e9263f78e4f7bace1b955014a2d17872cfe4064d'),
  null,false,'12345678-1000-4000-8000-000000000003') \gset
select * from public.mcp_edit_recipe(:'imported_id',1,'{"en":{"title":"English draft"}}',false,
  '12345678-1000-4000-8000-000000000004');
select * from public.mcp_edit_recipe(:'imported_id',2,'{"category":"contorni"}',false,
  '12345678-1000-4000-8000-000000000005');
-- A retry of an older request preserves its revision and the newer version.
do $$
declare recipe uuid := (select id from public.recipes where slug = 'mcp-imported'); saved integer;
begin
  select saved_revision into saved from public.mcp_edit_recipe(recipe,1,'{"en":{"title":"English draft"}}',false,
    '12345678-1000-4000-8000-000000000004');
  if saved <> 2 or (select revision from public.recipes where id=recipe) <> 3 then
    raise exception 'Wrong retry revision';
  end if;
  if public.mcp_connector() is distinct from 'ricettario-mcp' or public.photo_upload_folder() is null then
    raise exception 'Recipe authorization missing';
  end if;
  begin
    perform public.mcp_edit_recipe(recipe,1,'{"category":"contorni"}',false,gen_random_uuid());
    raise exception 'Stale update accepted';
  exception when sqlstate 'PT409' then null;
  end;
  -- The same author reusing a request ID with different content is refused, on the
  -- same recipe and on another one (private.recipe_requests is keyed by author).
  begin
    perform public.mcp_edit_recipe(recipe,1,'{"category":"primi"}',false,'12345678-1000-4000-8000-000000000004');
    raise exception 'Reused request id accepted on the same recipe';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'idempotency key reused with different content' then raise; end if;
  end;
  begin
    perform public.mcp_edit_recipe(
      (select saved_id from public.save_recipe(jsonb_build_object('slug','mcp-second','category','primi',
        'it','{"title":"Seconda ricetta"}'::jsonb,
        'ingredients','[{"ordinal":0,"text_it":"Sale"}]'::jsonb), null, false, gen_random_uuid())),
      1,'{"en":{"title":"English draft"}}',false,'12345678-1000-4000-8000-000000000004');
    raise exception 'Reused request id accepted on another recipe';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'idempotency key reused with different content' then raise; end if;
  end;
  begin
    perform public.mcp_edit_recipe(recipe,3,'{"source_key":"changed"}',false,gen_random_uuid());
    raise exception 'Private source could be replaced';
  exception when invalid_parameter_value then null;
  end;
end $$;
insert into public.recipe_mcp_favorites(recipe_id) values (:'imported_id')
on conflict (user_id, recipe_id) do nothing;
reset role;
do $$
begin
  if (select original_markdown from private.recipe_sources where source_key='private/mcp-fixture.md') is distinct from 'fixture' then
    raise exception 'Imported source lost';
  end if;
end $$;
set local request.jwt.claims = '{"client_id":"12345678-1000-4000-8000-000000000002"}';
set local role authenticated;
do $$
begin
  if public.mcp_connector() is distinct from 'bring-connect' or public.photo_upload_folder() is not null
     or exists(select id from public.recipes where slug='mcp-imported')
     or exists(select recipe_id from public.recipe_mcp_favorites)
     or has_function_privilege('authenticated','public.bring_list_lease(uuid,uuid,boolean)','execute') then
    raise exception 'Bring inherited recipe or lease permissions';
  end if;
  begin
    perform public.save_recipe('{}',null,false,gen_random_uuid());
    raise exception 'Bring started a recipe write';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set local request.jwt.claim.sub = '22222222-2222-4222-8222-222222222222';
set local request.jwt.claims = '{"client_id":"12345678-1000-4000-8000-000000000001"}';
set local role authenticated;
do $$ begin
  if public.mcp_connector() is not null then raise exception 'Grant used by another user'; end if;
end $$;
reset role;
set local role service_role;
do $$
declare list uuid := gen_random_uuid(); first uuid := gen_random_uuid(); second uuid := gen_random_uuid();
begin
  if not public.bring_list_lease(list, first, true)
     or public.bring_list_lease(list, second, true)
     or public.bring_list_lease(list, second, false)
     or not public.bring_list_lease(list, first, false)
     or not public.bring_list_lease(list, second, true) then
    raise exception 'Bring lease failed';
  end if;
end $$;
rollback;

begin;
insert into private.mcp_grants(connector, client_id, user_id) values
  ('antonino', '12345678-1000-4000-8000-000000000011', '11111111-1111-4111-8111-111111111111'),
  ('antonino', '12345678-1000-4000-8000-000000000012', '11111111-1111-4111-8111-111111111111');
set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
set local request.jwt.claims = '{"client_id":"12345678-1000-4000-8000-000000000011"}';
set local role authenticated;
select saved_id as antonino_id from public.save_recipe(
  '{"slug":"mcp-antonino","category":"primi","base_yield":2,"yield_unit":"porzioni",
    "it":{"title":"Pasta","sections":[{"heading":"Preparazione","level":2,"raw":"Cuoci e servi."}]},
    "en":{"title":"Pasta","markdown":"## Preparation\nCook the pasta and serve hot.","translation_state":"reviewed"},
    "ingredients":[{"ordinal":0,"text_it":"Pasta","text_en":"Pasta","quantity":180,"unit":"g","scalable":true}]}'::jsonb,
  null, false, '12345678-1000-4000-8000-000000000013') \gset
insert into public.recipe_mcp_favorites(recipe_id) values (:'antonino_id');
select * from public.mcp_edit_recipe(:'antonino_id',1,'{}',true,'12345678-1000-4000-8000-000000000014');
do $$ begin
  if public.mcp_connector() is distinct from 'antonino' or public.photo_upload_folder() is null
     or not exists(select 1 from public.recipes where slug='mcp-antonino' and revision=2 and status='published') then
    raise exception 'Antonino could not publish';
  end if;
end $$;
reset role;
delete from private.mcp_grants where client_id='12345678-1000-4000-8000-000000000011';
set local role authenticated;
do $$ begin
  if public.mcp_connector() is not null or public.photo_upload_folder() is not null
     or exists (select 1 from public.recipe_mcp_favorites) then raise exception 'Revoked client kept access'; end if;
end $$;
set local request.jwt.claims = '{"client_id":"12345678-1000-4000-8000-000000000012"}';
do $$ begin
  if public.mcp_connector() is distinct from 'antonino' or not exists (select 1 from public.recipe_mcp_favorites) then
    raise exception 'Revocation affected a different client';
  end if;
end $$;
rollback;
