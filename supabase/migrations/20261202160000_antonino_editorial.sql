-- F4 candidate. Apply only after approval and an isolated restore/rehearsal.
-- Keep drafts private even when a publisher can edit published recipes.
drop policy recipe_read on public.recipes;
create policy recipe_read on public.recipes for select to anon, authenticated
  using (status = 'published' or
    (created_by = (select auth.uid()) and (select private.is_author(false))));

-- A thumbnail has no independent publication flag: it is readable only while its
-- exact full-size counterpart is attached to a published recipe.
create policy recipe_photo_storage_published_thumbnail on storage.objects for select to anon, authenticated
  using (bucket_id = 'recipe-photos' and name like '%-thumb.webp' and
    exists (select 1 from public.recipe_photos p join public.recipes r on r.id = p.recipe_id
      where p.object_path = left(name, length(name) - length('-thumb.webp')) || '-full.webp'
        and r.status = 'published'));

create function private.require_photo_pair() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
begin
  if new.object_path like '%-full.webp' and not exists (
    select 1 from storage.objects where bucket_id='recipe-photos' and
      name=left(new.object_path,length(new.object_path)-length('-full.webp')) || '-thumb.webp')
  then raise exception 'responsive thumbnail must be uploaded first' using errcode='22023'; end if;
  return new;
end $$;
revoke all on function private.require_photo_pair() from public, anon, authenticated;
create trigger require_photo_pair before insert on public.recipe_photos
for each row execute function private.require_photo_pair();

create function private.editorial_document(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp
as $$
declare v_recipe public.recipes%rowtype; v_snapshot jsonb;
begin
  if not private.is_author(false) then raise exception 'editor permission required' using errcode='42501'; end if;
  select * into v_recipe from public.recipes where id=p_id;
  if not found or (v_recipe.status <> 'published' and v_recipe.created_by is distinct from auth.uid())
    then raise exception 'recipe not available' using errcode='42501'; end if;
  select snapshot into v_snapshot from private.recipe_versions
    where recipe_id=p_id and revision=v_recipe.revision;
  return jsonb_build_object('id',p_id,'revision',v_recipe.revision,
    'status',v_recipe.status,'document',v_snapshot);
end $$;
revoke all on function private.editorial_document(uuid) from public, anon, authenticated;
grant execute on function private.editorial_document(uuid) to authenticated;
create function public.editorial_document(p_id uuid) returns jsonb
language sql stable security invoker set search_path = ''
as $$ select private.editorial_document(p_id) $$;
revoke all on function public.editorial_document(uuid) from public, anon, authenticated;
grant execute on function public.editorial_document(uuid) to authenticated;

create function private.editorial_history(p_id uuid)
returns table(revision integer, recorded_at timestamptz, current_revision integer, status text)
language plpgsql stable security definer set search_path = pg_catalog, pg_temp
as $$
declare v_recipe public.recipes%rowtype;
begin
  if not private.is_author(false) then raise exception 'editor permission required' using errcode='42501'; end if;
  select * into v_recipe from public.recipes r where r.id=p_id;
  if not found or (v_recipe.status <> 'published' and v_recipe.created_by is distinct from auth.uid())
    then raise exception 'recipe not available' using errcode='42501'; end if;
  return query select v.revision,v.recorded_at,v_recipe.revision,
    coalesce((select q.status from private.recipe_requests q
      where q.recipe_id=p_id and q.revision=v.revision and q.status is not null limit 1),'unknown')
    from private.recipe_versions v where v.recipe_id=p_id order by v.revision desc;
end $$;
revoke all on function private.editorial_history(uuid) from public, anon, authenticated;
grant execute on function private.editorial_history(uuid) to authenticated;
create function public.editorial_history(p_id uuid)
returns table(revision integer, recorded_at timestamptz, current_revision integer, status text)
language sql stable security invoker set search_path = ''
as $$ select * from private.editorial_history(p_id) $$;
revoke all on function public.editorial_history(uuid) from public, anon, authenticated;
grant execute on function public.editorial_history(uuid) to authenticated;

create table private.recipe_restores (
  actor_id uuid not null, request_id uuid not null,
  recipe_id uuid not null, target_revision integer not null,
  expected_revision integer not null, result_revision integer,
  primary key(actor_id,request_id)
);
alter table private.recipe_restores enable row level security;
revoke all on private.recipe_restores from public, anon, authenticated;

create function private.restore_recipe(p_id uuid, p_target_revision integer,
  p_expected_revision integer, p_request_id uuid)
returns table(saved_id uuid, saved_revision integer, saved_status text, saved_source_sha256 text)
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare v_recipe public.recipes%rowtype; v_snapshot jsonb; v_status text;
  v_prior private.recipe_restores%rowtype; v_result record;
begin
  if not private.is_author(false) then raise exception 'editor permission required' using errcode='42501'; end if;
  if p_request_id is null then raise exception 'idempotency key required' using errcode='22023'; end if;
  insert into private.recipe_restores(actor_id,request_id,recipe_id,target_revision,expected_revision)
    values(auth.uid(),p_request_id,p_id,p_target_revision,p_expected_revision) on conflict do nothing;
  select * into v_prior from private.recipe_restores where actor_id=auth.uid() and request_id=p_request_id for update;
  if (v_prior.recipe_id,v_prior.target_revision,v_prior.expected_revision) is distinct from
     (p_id,p_target_revision,p_expected_revision) then
    raise exception 'idempotency key reused with different restoration' using errcode='22023'; end if;
  if v_prior.result_revision is not null then
    return query select q.recipe_id,q.revision,q.status,q.source_sha256
      from private.recipe_requests q where q.actor_id=auth.uid() and q.request_id=p_request_id;
    return;
  end if;
  select * into v_recipe from public.recipes where id=p_id for update;
  if not found or (v_recipe.status <> 'published' and v_recipe.created_by is distinct from auth.uid())
    then raise exception 'recipe not available' using errcode='42501'; end if;
  if v_recipe.revision is distinct from p_expected_revision then
    raise exception 'revision conflict' using errcode='PT409'; end if;
  if v_recipe.status = 'published' and not private.is_author(true) then
    raise exception 'publisher required' using errcode='42501'; end if;
  select v.snapshot into v_snapshot from private.recipe_versions v
    where v.recipe_id=p_id and v.revision=p_target_revision;
  if v_snapshot is null then raise exception 'revision not found' using errcode='22023'; end if;
  select q.status into v_status from private.recipe_requests q
    where q.recipe_id=p_id and q.revision=p_target_revision and q.status is not null limit 1;
  if v_recipe.status = 'published' and v_status is distinct from 'published' then
    raise exception 'cannot restore unpublished revision over a publication' using errcode='22023'; end if;
  select * into v_result from private.save_recipe(v_snapshot || jsonb_build_object('id',p_id),
    p_expected_revision,v_recipe.status='published',p_request_id);
  update private.recipe_restores set result_revision=v_result.saved_revision
    where actor_id=auth.uid() and request_id=p_request_id;
  return query select v_result.saved_id,v_result.saved_revision,v_result.saved_status,v_result.saved_source_sha256;
end $$;
revoke all on function private.restore_recipe(uuid,integer,integer,uuid) from public, anon, authenticated;
grant execute on function private.restore_recipe(uuid,integer,integer,uuid) to authenticated;
create function public.restore_recipe(p_id uuid, p_target_revision integer,
  p_expected_revision integer, p_request_id uuid)
returns table(saved_id uuid, saved_revision integer, saved_status text, saved_source_sha256 text)
language sql security invoker set search_path = ''
as $$ select * from private.restore_recipe(p_id,p_target_revision,p_expected_revision,p_request_id) $$;
revoke all on function public.restore_recipe(uuid,integer,integer,uuid) from public, anon, authenticated;
grant execute on function public.restore_recipe(uuid,integer,integer,uuid) to authenticated;

-- The exposed wrapper closes an older publisher bypass for somebody else's
-- draft. The private implementation cannot be called by client roles directly.
revoke execute on function private.save_recipe(jsonb,integer,boolean,uuid) from authenticated;
create or replace function public.save_recipe(p_document jsonb, p_expected_revision integer default null,
  p_publish boolean default false, p_request_id uuid default null)
returns table(saved_id uuid, saved_revision integer, saved_status text, saved_source_sha256 text)
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare v_recipe public.recipes%rowtype;
begin
  if not private.is_author(false) then raise exception 'editor permission required' using errcode='42501'; end if;
  if p_document ? 'id' then
    select * into v_recipe from public.recipes where id=(p_document->>'id')::uuid;
    if found and v_recipe.status = 'draft' and v_recipe.created_by is distinct from auth.uid() then
      raise exception 'draft belongs to another author' using errcode='42501'; end if;
  end if;
  return query select * from private.save_recipe(p_document,p_expected_revision,p_publish,p_request_id);
end $$;
revoke all on function public.save_recipe(jsonb,integer,boolean,uuid) from public, anon, authenticated;
grant execute on function public.save_recipe(jsonb,integer,boolean,uuid) to authenticated;

create table private.recipe_edit_drafts (
  recipe_id uuid not null references public.recipes(id) on delete cascade,
  actor_id uuid not null,
  base_revision integer not null,
  document jsonb not null,
  request_id uuid not null,
  digest text not null,
  updated_at timestamptz not null default now(),
  primary key(recipe_id,actor_id), unique(actor_id,request_id)
);
alter table private.recipe_edit_drafts enable row level security;
revoke all on private.recipe_edit_drafts from public, anon, authenticated;

create function private.stage_recipe_edit(p_id uuid,p_document jsonb,p_expected_revision integer,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare v_recipe public.recipes%rowtype; v_digest text; v_prior private.recipe_edit_drafts%rowtype;
begin
  if not private.is_author(true) then raise exception 'publisher required' using errcode='42501'; end if;
  if p_request_id is null or jsonb_typeof(p_document) is distinct from 'object' or
     p_document->>'id' is distinct from p_id::text then
    raise exception 'invalid staged edit' using errcode='22023'; end if;
  select * into v_recipe from public.recipes where id=p_id;
  if not found or v_recipe.status <> 'published' then raise exception 'published recipe required' using errcode='22023'; end if;
  if v_recipe.revision <> p_expected_revision then raise exception 'revision conflict' using errcode='PT409'; end if;
  v_digest := encode(extensions.digest(convert_to(p_document::text,'UTF8'),'sha256'),'hex');
  select * into v_prior from private.recipe_edit_drafts where actor_id=auth.uid() and request_id=p_request_id;
  if found and (v_prior.recipe_id is distinct from p_id or v_prior.digest is distinct from v_digest or
    v_prior.base_revision is distinct from p_expected_revision) then
    raise exception 'idempotency key reused with different edit' using errcode='22023'; end if;
  insert into private.recipe_edit_drafts(recipe_id,actor_id,base_revision,document,request_id,digest)
    values(p_id,auth.uid(),p_expected_revision,p_document,p_request_id,v_digest)
    on conflict(recipe_id,actor_id) do update set base_revision=excluded.base_revision,
      document=excluded.document,request_id=excluded.request_id,digest=excluded.digest,updated_at=now();
  return jsonb_build_object('id',p_id,'base_revision',p_expected_revision,
    'request_id',p_request_id,'digest',v_digest,'status','staged');
end $$;
revoke all on function private.stage_recipe_edit(uuid,jsonb,integer,uuid) from public, anon, authenticated;
create function public.stage_recipe_edit(p_id uuid,p_document jsonb,p_expected_revision integer,p_request_id uuid)
returns jsonb language sql security definer set search_path = ''
as $$ select private.stage_recipe_edit(p_id,p_document,p_expected_revision,p_request_id) $$;
revoke all on function public.stage_recipe_edit(uuid,jsonb,integer,uuid) from public, anon, authenticated;
grant execute on function public.stage_recipe_edit(uuid,jsonb,integer,uuid) to authenticated;

create function private.staged_recipe_edit(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp
as $$
declare v_draft private.recipe_edit_drafts%rowtype;
begin
  if not private.is_author(false) then raise exception 'editor permission required' using errcode='42501'; end if;
  select * into v_draft from private.recipe_edit_drafts where recipe_id=p_id and actor_id=auth.uid();
  if not found then return null; end if;
  return jsonb_build_object('id',p_id,'base_revision',v_draft.base_revision,
    'request_id',v_draft.request_id,'digest',v_draft.digest,'document',v_draft.document);
end $$;
revoke all on function private.staged_recipe_edit(uuid) from public, anon, authenticated;
create function public.staged_recipe_edit(p_id uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$ select private.staged_recipe_edit(p_id) $$;
revoke all on function public.staged_recipe_edit(uuid) from public, anon, authenticated;
grant execute on function public.staged_recipe_edit(uuid) to authenticated;

create function private.publish_staged_edit(p_id uuid,p_stage_request_id uuid,p_publish_request_id uuid)
returns table(saved_id uuid, saved_revision integer, saved_status text, saved_source_sha256 text)
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare v_draft private.recipe_edit_drafts%rowtype; v_result record;
begin
  if not private.is_author(true) then raise exception 'publisher required' using errcode='42501'; end if;
  if exists(select 1 from private.recipe_requests q where q.actor_id=auth.uid()
      and q.request_id=p_publish_request_id and q.recipe_id=p_id and q.status='published') then
    return query select q.recipe_id,q.revision,q.status,q.source_sha256
      from private.recipe_requests q where q.actor_id=auth.uid() and q.request_id=p_publish_request_id;
    return;
  end if;
  select * into v_draft from private.recipe_edit_drafts
    where recipe_id=p_id and actor_id=auth.uid() and request_id=p_stage_request_id for update;
  if not found then raise exception 'staged edit not found' using errcode='22023'; end if;
  select * into v_result from private.save_recipe(v_draft.document,v_draft.base_revision,true,p_publish_request_id);
  delete from private.recipe_edit_drafts where recipe_id=p_id and actor_id=auth.uid();
  return query select v_result.saved_id,v_result.saved_revision,v_result.saved_status,v_result.saved_source_sha256;
end $$;
revoke all on function private.publish_staged_edit(uuid,uuid,uuid) from public, anon, authenticated;
create function public.publish_staged_edit(p_id uuid,p_stage_request_id uuid,p_publish_request_id uuid)
returns table(saved_id uuid, saved_revision integer, saved_status text, saved_source_sha256 text)
language sql security definer set search_path = ''
as $$ select * from private.publish_staged_edit(p_id,p_stage_request_id,p_publish_request_id) $$;
revoke all on function public.publish_staged_edit(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.publish_staged_edit(uuid,uuid,uuid) to authenticated;
