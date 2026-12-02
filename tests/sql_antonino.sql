\set ON_ERROR_STOP on
-- Executed after sql_security in disposable PostgreSQL only.
insert into auth.users(id) values ('33333333-3333-4333-8333-333333333333');
insert into private.recipe_authors(user_id,can_publish)
values ('33333333-3333-4333-8333-333333333333',true);
set request.jwt.claim.sub='33333333-3333-4333-8333-333333333333';
set role authenticated;
do $$
declare v_id uuid;
begin
  if exists(select 1 from public.recipes where slug='sample-recipe' and status='draft') then
    raise exception 'other author draft leaked'; end if;
  select id into v_id from public.recipes where slug='sample-recipe';
  if v_id is null or public.editorial_document(v_id)->>'status' <> 'published' then
    raise exception 'editor could not read published recipe'; end if;
  if (select count(*) from public.editorial_history(v_id)) <> 3 then
    raise exception 'revision history incomplete'; end if;
  if has_table_privilege('authenticated','private.recipe_restores','select') or
     has_function_privilege('anon','public.restore_recipe(uuid,integer,integer,uuid)','execute') then
    raise exception 'restoration permissions too broad'; end if;
end $$;
reset role;
-- Existing publisher can restore a prior published revision, preserving the original ID.
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
set role authenticated;
do $$
declare v_id uuid; r record;
begin
  select id into v_id from public.recipes where slug='sample-recipe';
  select * into r from public.restore_recipe(v_id,2,3,'99999999-9999-4999-8999-999999999999');
  if r.saved_id <> v_id or r.saved_revision <> 4 or r.saved_status <> 'published' then
    raise exception 'restore failed'; end if;
  select * into r from public.restore_recipe(v_id,2,3,'99999999-9999-4999-8999-999999999999');
  if r.saved_revision <> 4 then raise exception 'restore retry not idempotent'; end if;
  begin
    perform * from public.restore_recipe(v_id,2,3,'99999999-9999-4999-8999-999999999998');
    raise exception 'stale restore accepted';
  exception when sqlstate 'PT409' then null;
  end;
end $$;
reset role;
set request.jwt.claim.sub='';
set role anon;
do $$
begin
 if (select count(*) from public.recipes where slug='sample-recipe') <> 1 then
   raise exception 'restored publication invisible'; end if;
end $$;
reset role;
