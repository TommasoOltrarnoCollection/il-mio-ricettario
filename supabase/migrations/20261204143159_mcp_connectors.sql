-- Static, public OAuth clients are distinct for the two MCP resources.
create table private.mcp_grants (
  connector text primary key check (connector in ('ricettario-mcp', 'bring-connect')),
  client_id uuid not null unique,
  user_id uuid not null references auth.users(id) on delete cascade
);
alter table private.mcp_grants enable row level security;
revoke all on private.mcp_grants from public, anon, authenticated;

create function private.mcp_connector() returns text
language sql stable security definer set search_path = ''
as $$
  select connector from private.mcp_grants
  where user_id = (select auth.uid())
    and client_id::text = (select auth.jwt()->>'client_id')
$$;
revoke all on function private.mcp_connector() from public, anon, authenticated;
grant execute on function private.mcp_connector() to authenticated;

create function public.mcp_connector() returns text
language sql stable security invoker set search_path = ''
as $$ select private.mcp_connector() $$;
revoke all on function public.mcp_connector() from public, anon, authenticated;
grant execute on function public.mcp_connector() to authenticated;

-- The consent page only offers clients provisioned for the signed-in user.
create function private.mcp_consent_clients() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_object_agg(client_id, connector), '{}'::jsonb)
  from private.mcp_grants
  where user_id = (select auth.uid()) and (select auth.jwt()->>'client_id') is null
$$;
revoke all on function private.mcp_consent_clients() from public, anon, authenticated;
grant execute on function private.mcp_consent_clients() to authenticated;

create function public.mcp_consent_clients() returns jsonb
language sql stable security invoker set search_path = ''
as $$ select private.mcp_consent_clients() $$;
revoke all on function public.mcp_consent_clients() from public, anon, authenticated;
grant execute on function public.mcp_consent_clients() to authenticated;

-- Existing author sessions keep their permissions. OAuth sessions can only
-- inherit them through the grant for Ricettario, including via the Data API.
create or replace function private.is_author(p_publish boolean default false) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from private.recipe_authors a
    where a.user_id = (select auth.uid()) and a.enabled
      and (not p_publish or a.can_publish)
      and ((select auth.jwt()->>'client_id') is null
        or (select private.mcp_connector()) = 'ricettario-mcp')
  )
$$;

create or replace function private.photo_upload_folder() returns uuid
language sql stable security definer set search_path = ''
as $$
  select photo_folder from private.recipe_authors
  where user_id = (select auth.uid()) and (select private.is_author(false))
$$;

create table public.recipe_mcp_favorites (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  recipe_id uuid not null references public.recipes(id) on delete cascade,
  primary key (user_id, recipe_id)
);
alter table public.recipe_mcp_favorites enable row level security;
revoke all on public.recipe_mcp_favorites from public, anon, authenticated;
grant select, delete on public.recipe_mcp_favorites to authenticated;
grant insert(recipe_id) on public.recipe_mcp_favorites to authenticated;
create policy mcp_favorites_access on public.recipe_mcp_favorites for all to authenticated
  using ((select auth.uid()) = user_id and (select private.mcp_connector()) = 'ricettario-mcp')
  with check ((select auth.uid()) = user_id and (select private.mcp_connector()) = 'ricettario-mcp'
    and exists (select 1 from public.recipes r where r.id = recipe_id));
create index recipe_mcp_favorites_recipe_idx on public.recipe_mcp_favorites(recipe_id);

-- Keep originals and private snapshot fields on the database side.
-- The caller supplies only the named editorial fields to replace.
create function private.mcp_edit_recipe(
  p_id uuid, p_expected_revision integer, p_patch jsonb, p_publish boolean,
  p_request_id uuid
) returns table(saved_id uuid, saved_revision integer, saved_status text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_recipe public.recipes%rowtype;
  v_document jsonb;
  v_publish boolean;
begin
  if private.mcp_connector() is distinct from 'ricettario-mcp' or not private.is_author(false) then
    raise exception 'Ricettario author permission required' using errcode = '42501';
  end if;
  if jsonb_typeof(p_patch) is distinct from 'object' or p_publish is null
     or p_expected_revision is null or p_expected_revision < 1 or p_request_id is null then
    raise exception 'invalid editorial request' using errcode = '22023';
  end if;
  if (p_patch - array['category','base_yield','yield_unit','difficulty','metadata',
     'it','en','ingredients','links','photos']) <> '{}'::jsonb then
    raise exception 'unsupported editorial field' using errcode = '22023';
  end if;
  if (p_patch ? 'it' and jsonb_typeof(p_patch->'it') <> 'object')
     or (p_patch ? 'en' and jsonb_typeof(p_patch->'en') <> 'object')
     or (p_patch ? 'metadata' and jsonb_typeof(p_patch->'metadata') <> 'object') then
    raise exception 'invalid editorial field' using errcode = '22023';
  end if;

  select * into v_recipe from public.recipes where id = p_id;
  if not found or (v_recipe.created_by is distinct from auth.uid() and not private.is_author(true)) then
    raise exception 'recipe not available' using errcode = '42501';
  end if;

  -- Reconstruct the same write on retry, even after a later revision was saved.
  select status = 'published' into v_publish from private.recipe_requests
  where actor_id = auth.uid() and request_id = p_request_id and recipe_id = p_id;
  if not found then
    v_publish := p_publish or v_recipe.status = 'published';
    if v_recipe.revision <> p_expected_revision then
      raise exception 'revision conflict' using errcode = 'PT409';
    end if;
  else
    v_publish := p_publish or v_publish;
  end if;
  select snapshot into v_document from private.recipe_versions
  where recipe_id = p_id and revision = p_expected_revision;
  if not found then
    raise exception 'recipe revision snapshot unavailable' using errcode = 'PT409';
  end if;
  -- Merge localized text and metadata keys so a one-field edit preserves
  -- sections, source notes and the other language.
  v_document := v_document || (p_patch - array['it','en','metadata']);
  if p_patch ? 'it' then
    v_document := jsonb_set(v_document, '{it}', coalesce(nullif(v_document->'it', 'null'), '{}') || (p_patch->'it'));
  end if;
  if p_patch ? 'en' then
    v_document := jsonb_set(v_document, '{en}', coalesce(nullif(v_document->'en', 'null'), '{}') || (p_patch->'en'));
  end if;
  if p_patch ? 'metadata' then
    v_document := jsonb_set(v_document, '{metadata}', coalesce(nullif(v_document->'metadata', 'null'), '{}') || (p_patch->'metadata'));
  end if;
  if (p_patch ?| array['it','ingredients'] or (p_patch->'en') ?| array['title','description','markdown','sections'])
     and (p_patch->'en'->>'translation_state') is distinct from 'reviewed'
     and jsonb_typeof(v_document->'en') = 'object'
     and v_document->'en'->>'translation_state' = 'reviewed' then
    v_document := jsonb_set(v_document, '{en,translation_state}', '"pending"');
  end if;

  return query
    select s.saved_id, s.saved_revision, s.saved_status
    from private.save_recipe(v_document || jsonb_build_object('id',p_id),
      p_expected_revision, v_publish, p_request_id) s;
end;
$$;
revoke all on function private.mcp_edit_recipe(uuid, integer, jsonb, boolean, uuid) from public, anon, authenticated;
grant execute on function private.mcp_edit_recipe(uuid, integer, jsonb, boolean, uuid) to authenticated;
create function public.mcp_edit_recipe(
  p_id uuid, p_expected_revision integer, p_patch jsonb, p_publish boolean,
  p_request_id uuid
) returns table(saved_id uuid, saved_revision integer, saved_status text)
language sql security invoker set search_path = ''
as $$ select * from private.mcp_edit_recipe(p_id,p_expected_revision,p_patch,p_publish,p_request_id) $$;
revoke all on function public.mcp_edit_recipe(uuid, integer, jsonb, boolean, uuid) from public, anon, authenticated;
grant execute on function public.mcp_edit_recipe(uuid, integer, jsonb, boolean, uuid) to authenticated;

-- A short lease serializes Bring mutations from both clients across workers.
create table private.bring_list_leases (
  list_id uuid primary key,
  token uuid not null,
  expires_at timestamptz not null
);
alter table private.bring_list_leases enable row level security;
revoke all on private.bring_list_leases from public, anon, authenticated;
grant usage on schema private to service_role;
grant select, insert, update, delete on private.bring_list_leases to service_role;

create function public.bring_list_lease(p_list_id uuid, p_token uuid, p_acquire boolean)
returns boolean language plpgsql security invoker set search_path = ''
as $$
begin
  if p_acquire then
    insert into private.bring_list_leases as lease (list_id, token, expires_at)
    values (p_list_id, p_token, clock_timestamp() + interval '45 seconds')
    on conflict (list_id) do update set token = excluded.token, expires_at = excluded.expires_at
    where lease.expires_at <= clock_timestamp();
    return found;
  end if;
  delete from private.bring_list_leases where list_id = p_list_id and token = p_token;
  return found;
end;
$$;
revoke all on function public.bring_list_lease(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.bring_list_lease(uuid, uuid, boolean) to service_role;
