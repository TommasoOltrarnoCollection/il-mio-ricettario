-- Candidate. This migration provisions no users or privileges for a real account.
alter table private.recipe_authors add column editorial_only boolean not null default false;

create table private.editorial_members (
  user_id uuid primary key references private.recipe_authors(user_id) on delete cascade,
  oauth_client_id uuid not null,
  enabled boolean not null default true
);
create table private.editorial_proposals (
  id uuid primary key,
  actor_id uuid not null,
  recipe_id uuid references public.recipes(id),
  base_revision integer,
  restored_from integer,
  document jsonb not null,
  approval_secret uuid not null default gen_random_uuid(),
  published_revision integer,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  discarded_at timestamptz
);
alter table private.editorial_members enable row level security;
alter table private.editorial_proposals enable row level security;
revoke all on private.editorial_members, private.editorial_proposals from public, anon, authenticated;

create function private.is_editorial_member() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists(select 1 from private.recipe_authors where user_id=auth.uid() and editorial_only) $$;
revoke all on function private.is_editorial_member() from public, anon, authenticated;
grant execute on function private.is_editorial_member() to authenticated, anon;

create function private.editorial_access() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from private.editorial_members e join private.recipe_authors a using(user_id)
    where e.user_id = auth.uid() and e.enabled and a.enabled and a.can_publish and a.editorial_only
      and e.oauth_client_id::text = auth.jwt()->>'client_id'
  )
$$;
revoke all on function private.editorial_access() from public, anon, authenticated;
grant execute on function private.editorial_access() to authenticated;

create function private.editorial_consent() returns uuid
language sql stable security definer set search_path = ''
as $$
  select e.oauth_client_id from private.editorial_members e join private.recipe_authors a using(user_id)
  where e.user_id=auth.uid() and e.enabled and a.enabled and a.can_publish and a.editorial_only
    and auth.jwt()->>'client_id' is null
$$;
revoke all on function private.editorial_consent() from public, anon, authenticated;
grant execute on function private.editorial_consent() to authenticated;
create function public.editorial_consent() returns uuid
language sql stable security invoker set search_path = ''
as $$ select private.editorial_consent() $$;
revoke all on function public.editorial_consent() from public, anon, authenticated;
grant execute on function public.editorial_consent() to authenticated;

-- A disabled editor may still remove their own grant from a first-party session.
create function private.editorial_revoke_client() returns uuid
language sql stable security definer set search_path = ''
as $$
  select e.oauth_client_id from private.editorial_members e
  where e.user_id=auth.uid() and auth.jwt()->>'client_id' is null
$$;
revoke all on function private.editorial_revoke_client() from public, anon, authenticated;
grant execute on function private.editorial_revoke_client() to authenticated;
create function public.editorial_revoke_client() returns uuid
language sql stable security invoker set search_path = ''
as $$ select private.editorial_revoke_client() $$;
revoke all on function public.editorial_revoke_client() from public, anon, authenticated;
grant execute on function public.editorial_revoke_client() to authenticated;

-- Keep the existing operator API compatible. Sandbox the integration identity even if
-- presented with a first-party session or a token minted for a different OAuth client.
alter function private.save_recipe(jsonb,integer,boolean,uuid) rename to save_recipe_core;
revoke all on function private.save_recipe_core(jsonb,integer,boolean,uuid) from public, anon, authenticated;
create function private.save_recipe(p_document jsonb, p_expected_revision integer,
  p_publish boolean, p_request_id uuid)
returns table(saved_id uuid, saved_revision integer, saved_status text, saved_source_sha256 text)
language plpgsql security definer set search_path = ''
as $$
begin
  if private.is_editorial_member() or auth.jwt()->>'client_id' is not null then
    raise exception 'use the editorial workflow' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ricettario-editorial',0));
  return query select * from private.save_recipe_core(p_document,p_expected_revision,p_publish,p_request_id);
end
$$;
revoke all on function private.save_recipe(jsonb,integer,boolean,uuid) from public, anon, authenticated;
grant execute on function private.save_recipe(jsonb,integer,boolean,uuid) to authenticated;
create or replace function public.save_recipe(p_document jsonb, p_expected_revision integer default null,
  p_publish boolean default false, p_request_id uuid default null)
returns table(saved_id uuid, saved_revision integer, saved_status text, saved_source_sha256 text)
language sql security invoker set search_path = ''
as $$ select * from private.save_recipe(p_document,p_expected_revision,p_publish,p_request_id) $$;

alter policy recipe_read on public.recipes using (
  status = 'published' or
  (not (select private.is_editorial_member()) and (select auth.jwt()->>'client_id') is null and
    ((select private.is_author(true)) or ((select private.is_author(false)) and created_by = (select auth.uid()))))
);
-- Restrict an OAuth token to the one enrolled client, including direct Storage requests.
create or replace function private.photo_upload_folder() returns uuid
language sql stable security definer set search_path = ''
as $$
  select photo_folder from private.recipe_authors where user_id = auth.uid() and enabled
    and case when private.is_editorial_member() then private.editorial_access()
             else auth.jwt()->>'client_id' is null end
$$;
-- A historical photo can be previewed while it is part of the caller's current
-- private proposal. The proposal is validated before insertion and grants no write access.
create function private.editorial_proposal_photo(p_path text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.editorial_access()
    and p_path !~ '/editorial-[0-9a-f]{64}/original\.'
    and exists (
      select 1 from private.editorial_proposals p join public.recipes r on r.id = p.recipe_id
      where p.actor_id = auth.uid() and p.published_revision is null and p.discarded_at is null
        and p.base_revision = r.revision and (r.status = 'published' or r.created_by = auth.uid())
        and (p.document->'photos') @> jsonb_build_array(jsonb_build_object('object_path', p_path))
    )
$$;
revoke all on function private.editorial_proposal_photo(text) from public, anon, authenticated;
grant execute on function private.editorial_proposal_photo(text) to authenticated;
create policy recipe_photo_storage_proposal_read on storage.objects for select to authenticated
  using (bucket_id = 'recipe-photos' and private.editorial_proposal_photo(name));

-- Old installed PWAs still select this column. New editorial provenance lives in
-- the private proposal and version snapshot, with a null public projection.
alter table public.recipe_photos alter column provenance drop not null;

create function private.editorial_title(p_title text) returns text
language sql immutable set search_path = ''
as $$
  select trim(regexp_replace(
    translate(lower(normalize(coalesce(p_title,''))), 'àáâäèéêëìíîïòóôöùúûüç', 'aaaaeeeeiiiioooouuuuc'),
    '[^[:alnum:]]+', ' ', 'g'))
$$;
revoke all on function private.editorial_title(text) from public, anon, authenticated;

create function private.editorial_recipe(p_id uuid) returns public.recipes
language plpgsql stable security definer set search_path = ''
as $$
declare v_recipe public.recipes;
begin
  select * into v_recipe from public.recipes
    where id=p_id and (status='published' or created_by=auth.uid());
  if not found then raise exception 'ricetta non disponibile' using errcode='PT404'; end if;
  return v_recipe;
end
$$;
revoke all on function private.editorial_recipe(uuid) from public, anon, authenticated;

create function private.editorial_duplicate(p_document jsonb, p_recipe uuid) returns void
language plpgsql stable set search_path = ''
as $$
begin
  if exists (
    select 1 from public.recipes r left join public.recipe_texts t on t.recipe_id=r.id
    where r.id is distinct from p_recipe and (
      r.slug=p_document->>'slug' or
      (t.locale='it' and private.editorial_title(t.title)=private.editorial_title(p_document#>>'{it,title}')) or
      (t.locale='en' and private.editorial_title(t.title)=private.editorial_title(p_document#>>'{en,title}')))
  ) then raise exception 'possibile duplicato: cerca la ricetta esistente' using errcode='PT409'; end if;
end
$$;
revoke all on function private.editorial_duplicate(jsonb,uuid) from public, anon, authenticated;

create function private.editorial_apple_weight(p_text text, p_lang text) returns numeric
language sql immutable set search_path = ''
as $$
  select replace((regexp_match(btrim(p_text),case p_lang
    when 'it' then '^Mele(?: Golden o Renette)?[[:space:]]+[–—-][[:space:]]+([0-9]+(?:[.,][0-9]+)?)[[:space:]]+g[[:space:]]+\(peso intero\)\.?$'
    when 'en' then '^(?:Golden Delicious or Reinette apples|Golden apples|Apples(?:,? Golden or Renette)?)[[:space:]]+[–—-][[:space:]]+([0-9]+(?:[.,][0-9]+)?)[[:space:]]+g[[:space:]]+\(whole weight\)\.?$'
    end,'i'))[1],',','.')::numeric
$$;
revoke all on function private.editorial_apple_weight(text,text) from public, anon, authenticated;

create function private.editorial_document(p_document jsonb, p_recipe uuid) returns jsonb
language plpgsql stable set search_path = ''
as $$
declare v_photo jsonb; v_path text; v_prefix text; v_reused boolean;
begin
  if jsonb_typeof(p_document) is distinct from 'object' or pg_column_size(p_document) > 400000 or
    length(coalesce(p_document->>'slug','')) not between 2 and 180 or p_document->>'slug' !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or
    jsonb_typeof(p_document->'it') is distinct from 'object' or
    length(trim(coalesce(p_document#>>'{it,title}',''))) not between 2 and 250 or
    jsonb_typeof(p_document->'ingredients') is distinct from 'array' or
    jsonb_array_length(p_document->'ingredients') not between 1 and 250 or
    jsonb_typeof(coalesce(p_document->'photos','[]')) is distinct from 'array' or
    jsonb_array_length(coalesce(p_document->'photos','[]')) > 16 or
    jsonb_typeof(coalesce(p_document->'links','[]')) is distinct from 'array'
  then raise exception 'documento editoriale non valido' using errcode='22023'; end if;
  if p_document->>'slug'='torta-di-mele-cremosa-al-burro-e-vaniglia-con-crumble-croccante-alle-noci'
     and exists (
       select from jsonb_array_elements(p_document->'ingredients') as lines(ingredient)
       cross join lateral (select (ingredient->>'quantity')::numeric as stored,
         private.editorial_apple_weight(ingredient->>'text_it','it') as weight_it,
         private.editorial_apple_weight(ingredient->>'text_en','en') as weight_en) as weight
       where weight.stored <> weight.weight_it or weight.stored <> weight.weight_en
         or weight.weight_it <> weight.weight_en
         or (weight.stored is not null and (weight.weight_it is not null or weight.weight_en is not null)
           and lower(btrim(coalesce(ingredient->>'unit',''))) <> 'g')
     )
  then raise exception 'allinea il peso delle mele e l’unità in grammi con i testi italiano e inglese' using errcode='22023'; end if;
  for v_photo in select value from jsonb_array_elements(coalesce(p_document->'photos','[]')) loop
    v_path := v_photo->>'object_path';
    -- Revisions may retain photos already attached to this recipe, including legacy ones.
    select exists(select 1 from private.recipe_versions v
      cross join lateral jsonb_array_elements(coalesce(v.snapshot->'photos','[]')) as f(photo)
      where v.recipe_id=p_recipe and f.photo->>'object_path'=v_path
    ) into v_reused;
    if not v_reused then
      v_prefix := regexp_replace(v_path, '/(full|thumb)\.webp$', '');
      if coalesce(v_path,'') !~ '^[0-9a-f-]{36}/editorial-[0-9a-f]{64}/(full|thumb)\.webp$' or
        split_part(v_path,'/',1) is distinct from private.photo_upload_folder()::text or
        not exists(select 1 from jsonb_array_elements(p_document->'photos') as f(photo)
          where f.photo->>'object_path'=v_prefix || case when v_path like '%/full.webp' then '/thumb.webp' else '/full.webp' end) or
        (select count(*) from storage.objects where bucket_id='recipe-photos' and
          name in (v_prefix || '/original.png', v_prefix || '/original.jpg', v_prefix || '/original.webp')) <> 1
      then raise exception 'carica originale privato e due derivati prima di salvare' using errcode='22023'; end if;
    end if;
    if not exists(select 1 from storage.objects where bucket_id='recipe-photos' and name=v_path) then
      raise exception 'derivato fotografico mancante' using errcode='22023';
    end if;
  end loop;
  return p_document - 'id' - 'source_key' - 'source_sha256' - 'original_markdown';
end
$$;
revoke all on function private.editorial_document(jsonb,uuid) from public, anon, authenticated;

-- Present the original imported measurement as structured data when opening or restoring its legacy revision.
-- The recorded document stays intact, and new proposals can explicitly choose a fixed amount.
create function private.editorial_legacy_measures(p_document jsonb, p_revision integer) returns jsonb
language sql immutable set search_path = ''
as $$
  select case when p_revision in (1,2)
    and p_document->>'slug'='torta-di-mele-cremosa-al-burro-e-vaniglia-con-crumble-croccante-alle-noci'
    and jsonb_typeof(p_document->'ingredients')='array'
  then jsonb_set(p_document,'{ingredients}',coalesce((
    select jsonb_agg(case when private.editorial_apple_weight(ingredient->>'text_it','it')=900
      and private.editorial_apple_weight(ingredient->>'text_en','en')=900 and ingredient->>'quantity' is null
      then ingredient || jsonb_build_object('quantity',900,'unit','g','scalable',
        case when p_document->>'base_yield' ~ '^[0-9]+(\.[0-9]+)?$'
          then (p_document->>'base_yield')::numeric > 0 else false end)
      else ingredient end order by position)
    from jsonb_array_elements(p_document->'ingredients') with ordinality as items(ingredient,position)
  ),'[]'::jsonb))
  else p_document end
$$;
revoke all on function private.editorial_legacy_measures(jsonb,integer) from public, anon, authenticated;

create function private.editorial(p_action text, p_input jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_id uuid;
  v_recipe_id uuid;
  v_base integer;
  v_restore integer;
  v_proposal private.editorial_proposals%rowtype;
  v_recipe public.recipes%rowtype;
  v_document jsonb;
  v_source private.recipe_sources%rowtype;
  v_saved record;
  v_query text;
  v_results jsonb;
begin
  if not private.editorial_access() then raise exception 'accesso editoriale richiesto' using errcode='42501'; end if;
  if jsonb_typeof(p_input) is distinct from 'object' or pg_column_size(p_input) > 440000 then
    raise exception 'richiesta editoriale non valida' using errcode='22023';
  end if;
  v_id := (p_input->>'proposal_id')::uuid;
  v_recipe_id := (p_input->>'recipe_id')::uuid;
  if p_action='access' then return 'true'::jsonb; end if;
  if p_action='search' then
    v_query := left(private.editorial_title(p_input->>'query'),120);
    select coalesce(jsonb_agg(to_jsonb(matched)),'[]') into v_results from (
      select r.id,r.slug,r.category,r.revision,r.status,
        (select t.title from public.recipe_texts t where t.recipe_id=r.id and t.locale='it') as title_it,
        (select t.title from public.recipe_texts t where t.recipe_id=r.id and t.locale='en') as title_en
      from public.recipes r
      where (r.status='published' or r.created_by=v_actor) and
        (v_query='' or private.editorial_title(r.slug) like '%'||v_query||'%' or
          exists(select 1 from public.recipe_texts t where t.recipe_id=r.id and private.editorial_title(t.title) like '%'||v_query||'%') or
          exists(select 1 from public.recipe_ingredients i where i.recipe_id=r.id and
            (private.editorial_title(i.text_it) like '%'||v_query||'%' or private.editorial_title(i.text_en) like '%'||v_query||'%')))
      order by r.updated_at desc, r.id limit 25) matched;
    return v_results;
  end if;

  if p_action in ('get','revisions','restore','stage') and v_recipe_id is not null then
    v_recipe := private.editorial_recipe(v_recipe_id);
  end if;
  if p_action='get' then
    if v_recipe.id is null then raise exception 'recipe_id richiesto' using errcode='22023'; end if;
    select snapshot into strict v_document from private.recipe_versions where recipe_id=v_recipe.id and revision=v_recipe.revision;
    return jsonb_build_object('recipe_id',v_recipe.id,'revision',v_recipe.revision,'status',v_recipe.status,
      'document',private.editorial_legacy_measures(v_document,v_recipe.revision) - 'source_key' - 'source_sha256' - 'original_markdown');
  end if;
  if p_action='revisions' then
    if v_recipe.id is null then raise exception 'recipe_id richiesto' using errcode='22023'; end if;
    select coalesce(jsonb_agg(to_jsonb(v) order by v.revision desc),'[]') into v_results from (
      select revision,recorded_at,snapshot#>>'{it,title}' as title_it,snapshot#>>'{en,title}' as title_en
      from private.recipe_versions where recipe_id=v_recipe_id and revision < coalesce((p_input->>'before')::int,2147483647)
      order by revision desc limit 25) v;
    return v_results;
  end if;
  if p_action='pending' then
    select coalesce(jsonb_agg(to_jsonb(v) order by v.created_at desc),'[]') into v_results from (
      select id as proposal_id,recipe_id,base_revision,created_at,document#>>'{it,title}' as title_it
      from private.editorial_proposals where actor_id=v_actor and published_revision is null and discarded_at is null
      order by created_at desc,id limit 25) v;
    return v_results;
  end if;
  if v_id is null then raise exception 'proposal_id richiesto' using errcode='22023'; end if;

  if p_action in ('stage','restore','publish') then
    perform pg_advisory_xact_lock(hashtextextended('ricettario-editorial',0));
  end if;
  if p_action in ('stage','restore') then
    v_base := (p_input->>'expected_revision')::int;
    if p_action='restore' then
      v_restore := (p_input->>'revision')::int;
      select snapshot into v_document from private.recipe_versions where recipe_id=v_recipe_id and revision=v_restore;
      if not found then raise exception 'revisione non disponibile' using errcode='PT404'; end if;
      v_document := private.editorial_legacy_measures(v_document,v_restore);
    else
      v_document := p_input->'document';
    end if;
    v_document := private.editorial_document(v_document,v_recipe_id);
    select * into v_proposal from private.editorial_proposals where id=v_id and actor_id=v_actor for update;
    if found then
      if v_proposal.base_revision is distinct from v_base or v_proposal.document is distinct from v_document or
        v_proposal.restored_from is distinct from v_restore or (v_proposal.published_revision is null and
          v_proposal.recipe_id is distinct from v_recipe_id)
      then raise exception 'proposal_id già associato a un’altra bozza' using errcode='PT409'; end if;
    else
      if v_base is distinct from v_recipe.revision then raise exception 'revisione cambiata' using errcode='PT409'; end if;
      if v_recipe.slug is not null and v_document->>'slug' <> v_recipe.slug then
        raise exception 'il collegamento pubblico della ricetta è stabile' using errcode='22023';
      end if;
      perform private.editorial_duplicate(v_document,v_recipe_id);
      insert into private.editorial_proposals(id,actor_id,recipe_id,base_revision,restored_from,document)
      values(v_id,v_actor,v_recipe_id,v_base,v_restore,v_document)
      returning * into v_proposal;
    end if;
  else
    select * into v_proposal from private.editorial_proposals where id=v_id and actor_id=v_actor for update;
    if not found then raise exception 'bozza non disponibile' using errcode='PT404'; end if;
  end if;

  if p_action='publish' then
    if (p_input->>'approval')::uuid is distinct from v_proposal.approval_secret then
      raise exception 'approvazione della bozza richiesta' using errcode='42501';
    end if;
    if v_proposal.discarded_at is not null then raise exception 'bozza ritirata' using errcode='PT409'; end if;
    if v_proposal.published_revision is null then
      if v_proposal.recipe_id is not null then
        v_recipe := private.editorial_recipe(v_proposal.recipe_id);
        if v_recipe.revision <> v_proposal.base_revision then raise exception 'revisione cambiata' using errcode='PT409'; end if;
      end if;
      v_document := v_proposal.document;
      if v_proposal.recipe_id is null and jsonb_array_length(coalesce(v_document->'photos','[]')) = 0 then
        raise exception 'fotografia richiesta per una nuova ricetta' using errcode='22023';
      end if;
      perform private.editorial_duplicate(v_document,v_proposal.recipe_id);
      if v_proposal.recipe_id is not null then
        v_document := v_document || jsonb_build_object('id',v_proposal.recipe_id);
        select * into v_source from private.recipe_sources where recipe_id=v_proposal.recipe_id;
        if found then v_document := v_document || jsonb_build_object('source_key',v_source.source_key,
          'source_sha256',v_source.source_sha256,'original_markdown',v_source.original_markdown); end if;
      end if;
      select * into strict v_saved from private.save_recipe_core(v_document,v_proposal.base_revision,true,v_id);
      update public.recipe_photos set provenance=null where recipe_id=v_saved.saved_id
        and object_path ~ '^[0-9a-f-]{36}/editorial-[0-9a-f]{64}/(full|thumb)\.webp$';
      update private.editorial_proposals set recipe_id=v_saved.saved_id, published_revision=v_saved.saved_revision,
        published_at=now() where id=v_id returning * into v_proposal;
    end if;
  elsif p_action='discard' then
    if v_proposal.published_revision is not null then raise exception 'bozza già pubblicata' using errcode='PT409'; end if;
    update private.editorial_proposals set discarded_at=coalesce(discarded_at,now()) where id=v_id returning * into v_proposal;
  elsif p_action not in ('stage','restore','proposal') then
    raise exception 'azione editoriale sconosciuta' using errcode='22023';
  end if;
  return jsonb_build_object('proposal_id',v_id,'recipe_id',v_proposal.recipe_id,'base_revision',v_proposal.base_revision,
    'revision',v_proposal.published_revision,'restored_from',v_proposal.restored_from,'document',v_proposal.document,
    'status',case when v_proposal.discarded_at is not null then 'discarded'
      when v_proposal.published_revision is not null then 'published' else 'draft' end,
    'approval',case when p_action in ('stage','restore','proposal') and v_proposal.discarded_at is null
      and v_proposal.published_revision is null
      and (v_proposal.recipe_id is not null or jsonb_array_length(coalesce(v_proposal.document->'photos','[]')) > 0)
      then v_proposal.approval_secret end);
end
$$;
revoke all on function private.editorial(text,jsonb) from public, anon, authenticated;
grant execute on function private.editorial(text,jsonb) to authenticated;
create function public.editorial(p_action text,p_input jsonb) returns jsonb
language sql security invoker set search_path = ''
as $$ select private.editorial(p_action,p_input) $$;
revoke all on function public.editorial(text,jsonb) from public, anon, authenticated;
grant execute on function public.editorial(text,jsonb) to authenticated;
