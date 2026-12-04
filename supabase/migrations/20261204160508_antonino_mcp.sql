-- The unified endpoint accepts separately revocable static OAuth clients for
-- Claude and ChatGPT. Existing connectors still have a single grant each.
alter table private.mcp_grants
  drop constraint mcp_grants_pkey,
  drop constraint mcp_grants_client_id_key,
  drop constraint mcp_grants_connector_check,
  add primary key (client_id),
  add constraint mcp_grants_connector_check
    check (connector in ('ricettario-mcp', 'bring-connect', 'antonino'));
create unique index mcp_grants_legacy_connector_idx on private.mcp_grants(connector)
  where connector <> 'antonino';
create index mcp_grants_user_idx on private.mcp_grants(user_id);

create or replace function private.is_author(p_publish boolean default false) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from private.recipe_authors a
    where a.user_id = (select auth.uid()) and a.enabled
      and (not p_publish or a.can_publish)
      and ((select auth.jwt()->>'client_id') is null
        or (select private.mcp_connector()) in ('ricettario-mcp', 'antonino'))
  )
$$;

alter policy mcp_favorites_access on public.recipe_mcp_favorites
  using ((select auth.uid()) = user_id and (select private.mcp_connector()) in ('ricettario-mcp', 'antonino'))
  with check ((select auth.uid()) = user_id and (select private.mcp_connector()) in ('ricettario-mcp', 'antonino')
    and exists (select 1 from public.recipes r where r.id = recipe_id));

create or replace function private.mcp_edit_recipe(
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
  if (private.mcp_connector() in ('ricettario-mcp', 'antonino')) is not true or not private.is_author(false) then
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
