-- Candidate only. Apply to a disposable local Supabase instance before production.
create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.recipe_authors (
  user_id uuid primary key references auth.users(id) on delete cascade,
  photo_folder uuid not null unique default gen_random_uuid(),
  can_publish boolean not null default false,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
create function private.is_author(p_publish boolean default false) returns boolean
language sql stable security definer set search_path = pg_catalog, private, auth
as $$
  select exists(select 1 from private.recipe_authors a
    where a.user_id = (select auth.uid()) and a.enabled
      and (not p_publish or a.can_publish))
$$;
revoke all on function private.is_author(boolean) from public, anon, authenticated;
grant usage on schema private to anon, authenticated;
grant execute on function private.is_author(boolean) to anon, authenticated;

-- Use an opaque upload folder so publishing a photo never publishes an Auth user ID.
create function private.photo_upload_folder() returns uuid
language sql stable security definer set search_path = ''
as $$
  select photo_folder from private.recipe_authors where user_id = (select auth.uid()) and enabled
$$;
revoke all on function private.photo_upload_folder() from public, anon, authenticated;
grant execute on function private.photo_upload_folder() to authenticated;
create function public.photo_upload_folder() returns uuid
language sql stable security invoker set search_path = ''
as $$ select private.photo_upload_folder() $$;
revoke all on function public.photo_upload_folder() from public, anon, authenticated;
grant execute on function public.photo_upload_folder() to authenticated;

create table public.recipes (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  category text not null check (category in
    ('antipasti','zuppe-minestre','primi','secondi','contorni','pane-schiacciata','marinature','dessert')),
  status text not null default 'draft' check (status in ('draft','published')),
  source_sha256 text check (source_sha256 ~ '^[a-f0-9]{64}$'),
  base_yield numeric(12,3) check (base_yield > 0 and base_yield <> 'NaN'::numeric),
  yield_unit text,
  difficulty smallint check (difficulty between 1 and 5),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  revision integer not null default 1 check (revision > 0),
  created_by uuid references auth.users(id),
  updated_by uuid references auth.users(id),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.recipe_texts (
  recipe_id uuid not null references public.recipes(id) on delete cascade,
  locale text not null check (locale in ('it','en')),
  title text not null check (length(trim(title)) between 2 and 250),
  description text not null default '',
  translated_markdown text, -- complete EN rendering; publication requires review
  translation_state text not null default 'pending'
    check (translation_state in ('original','pending','reviewed')),
  sections jsonb not null default '[]'::jsonb check (jsonb_typeof(sections) = 'array'),
  primary key (recipe_id, locale)
);
create unique index recipe_text_unique_title on public.recipe_texts(locale, lower(btrim(title)));
create table public.recipe_ingredients (
  recipe_id uuid not null references public.recipes(id) on delete cascade,
  ordinal integer not null check (ordinal >= 0),
  group_it text not null default '',
  group_en text not null default '',
  text_it text not null check (length(trim(text_it)) > 0),
  text_en text not null default '',
  quantity numeric(14,4) check (quantity >= 0 and quantity <> 'NaN'::numeric),
  unit text, -- original unit; nonnumeric lines remain unscaled
  scalable boolean not null default false,
  primary key (recipe_id, ordinal),
  check (not scalable or (quantity is not null and nullif(btrim(unit),'') is not null))
);
create table public.recipe_links (
  recipe_id uuid not null references public.recipes(id) on delete cascade,
  ordinal integer not null check (ordinal >= 0),
  target_recipe_id uuid references public.recipes(id),
  target_title_it text not null, -- unresolved source link preserved verbatim
  primary key (recipe_id, ordinal)
);
create table public.recipe_photos (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references public.recipes(id) on delete cascade,
  object_path text not null unique,
  provenance text not null check (provenance in ('real','generated')),
  alt_it text not null default '',
  alt_en text not null default '',
  ordinal integer not null check (ordinal >= 0),
  unique (recipe_id, ordinal),
  check (object_path ~ '^[a-z0-9_-]+(/[a-z0-9_-]+)+\.(jpg|jpeg|png|webp|avif)$')
);
create table private.recipe_sources (
  recipe_id uuid primary key references public.recipes(id) on delete cascade,
  source_key text not null unique,
  original_markdown text not null,
  source_sha256 text not null,
  imported_at timestamptz not null default now()
);
create table private.recipe_versions (
  recipe_id uuid not null references public.recipes(id) on delete cascade,
  revision integer not null,
  snapshot jsonb not null,
  actor_id uuid,
  recorded_at timestamptz not null default now(),
  primary key (recipe_id, revision)
);
create table private.recipe_requests (
  actor_id uuid not null,
  request_id uuid not null,
  payload_sha256 text not null,
  source_sha256 text,
  recipe_id uuid,
  revision integer,
  status text,
  primary key (actor_id, request_id)
);

alter table public.recipes enable row level security;
alter table public.recipe_texts enable row level security;
alter table public.recipe_ingredients enable row level security;
alter table public.recipe_links enable row level security;
alter table public.recipe_photos enable row level security;
alter table private.recipe_authors enable row level security;
alter table private.recipe_sources enable row level security;
alter table private.recipe_versions enable row level security;
alter table private.recipe_requests enable row level security;

revoke all on public.recipes, public.recipe_texts, public.recipe_ingredients,
  public.recipe_links, public.recipe_photos from public, anon, authenticated;
revoke all on private.recipe_authors, private.recipe_sources,
  private.recipe_versions, private.recipe_requests from public, anon, authenticated;
grant select(id,slug,category,status,base_yield,yield_unit,difficulty,metadata,revision,
             created_at,updated_at,published_at) on public.recipes to anon, authenticated;
grant select on public.recipe_texts, public.recipe_ingredients,
  public.recipe_links, public.recipe_photos to anon, authenticated;
create policy recipe_read on public.recipes for select to anon, authenticated
  using (status = 'published' or (select private.is_author(true)) or
    ((select private.is_author(false)) and created_by = (select auth.uid())));
create policy text_read on public.recipe_texts for select to anon, authenticated
  using (exists(select 1 from public.recipes r where r.id = recipe_id));
create policy ingredient_read on public.recipe_ingredients for select to anon, authenticated
  using (exists(select 1 from public.recipes r where r.id = recipe_id));
create policy link_read on public.recipe_links for select to anon, authenticated
  using (exists(select 1 from public.recipes r where r.id = recipe_id) and
    (target_recipe_id is null or exists(select 1 from public.recipes target where target.id = target_recipe_id)));
create policy photo_read on public.recipe_photos for select to anon, authenticated
  using (exists(select 1 from public.recipes r where r.id = recipe_id));

-- Match Brace's structured sections, or its Markdown fallback for English.
create function private.has_cooking_method(p_text jsonb, p_fallback text) returns boolean
language plpgsql immutable set search_path = pg_catalog
as $$
declare
  source text; line text; heading text[]; method_depth integer;
begin
  if jsonb_typeof(p_text->'sections') = 'array' and jsonb_array_length(p_text->'sections') > 0 then
    select string_agg(repeat('#', (section->>'level')::integer) || ' ' || (section->>'heading') || E'\n' ||
             regexp_replace(section->>'raw', E'^#{1,6}[^\n]*(\n|$)', ''), E'\n' order by ordinal)
      into source from jsonb_array_elements(p_text->'sections') with ordinality as item(section,ordinal)
      where section->>'level' ~ '^[1-6]$';
  else
    source := p_fallback;
  end if;
  for line in select regexp_split_to_table(source, E'\r?\n') loop
    heading := regexp_match(line, '^([#]{1,6})[[:blank:]]+(.+)$');
    if heading is not null then
      if length(heading[1]) <= method_depth then method_depth := null; end if;
      if method_depth is not null and heading[2] ~ '[^[:space:]]' then return true; end if;
      if btrim(translate(heading[2], '*_', '')) ~* '^(preparazion[ei]|procediment[oi]|metodo|passaggi|istruzioni|preparation|method|directions|instructions|steps)\M' then
        method_depth := length(heading[1]);
      end if;
    elsif method_depth is not null and line ~ '[^[:space:]]' then
      return true;
    end if;
  end loop;
  return false;
end;
$$;
revoke all on function private.has_cooking_method(jsonb,text) from public, anon, authenticated;

-- Return only public-safe IDs from API. Writing is exclusively through a single transaction RPC.
create function private.save_recipe(p_document jsonb, p_expected_revision integer default null,
                                   p_publish boolean default false,
                                   p_request_id uuid default null)
returns table(saved_id uuid, saved_revision integer, saved_status text, saved_source_sha256 text)
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare
  v_id uuid; v_old public.recipes%rowtype; v_revision integer;
  v_actor uuid := auth.uid(); v_source text; v_request private.recipe_requests%rowtype;
  v_payload_sha text; v_metadata jsonb;
  v_ingredient jsonb; v_link jsonb; v_photo jsonb; v_photo_position integer;
  v_it jsonb; v_en jsonb; v_category text;
begin
  if p_publish is null then raise exception 'draft or publication must be specified' using errcode='22023'; end if;
  if not private.is_author(p_publish) then raise exception 'author permission required' using errcode='42501'; end if;
  if jsonb_typeof(p_document) is distinct from 'object' then raise exception 'invalid document'; end if;
  if p_request_id is null then raise exception 'idempotency key required'; end if;
  v_payload_sha := encode(extensions.digest(
    convert_to(p_document::text || coalesce(p_expected_revision::text,'new') || p_publish::text,'UTF8'),
    'sha256'),'hex');
  insert into private.recipe_requests(actor_id,request_id,payload_sha256)
  values(v_actor,p_request_id,v_payload_sha) on conflict do nothing;
  select * into v_request from private.recipe_requests
    where actor_id=v_actor and request_id=p_request_id for update;
  if v_request.payload_sha256 <> v_payload_sha then
    raise exception 'idempotency key reused with different content'; end if;
  if v_request.recipe_id is not null then
    return query select v_request.recipe_id,v_request.revision,v_request.status,v_request.source_sha256;
    return;
  end if;
  v_it := p_document->'it'; v_en := p_document->'en';
  if jsonb_typeof(v_it) is distinct from 'object' or
     length(trim(coalesce(v_it->>'title',''))) < 2 then raise exception 'Italian title required'; end if;
  if p_publish and
     (jsonb_typeof(v_en) is distinct from 'object' or
      length(trim(coalesce(v_en->>'title',''))) < 2 or
      length(trim(coalesce(v_en->>'markdown',''))) < 30 or
      v_en->>'translation_state' is distinct from 'reviewed')
    then raise exception 'reviewed English translation required'; end if;
  if p_publish and (not private.has_cooking_method(v_it,null) or
                    not private.has_cooking_method(v_en,v_en->>'markdown')) then
    raise exception 'Italian and English cooking instructions required' using errcode='22023';
  end if;
  if jsonb_typeof(p_document->'ingredients') is distinct from 'array' or
     jsonb_array_length(p_document->'ingredients') = 0 then raise exception 'ingredients required'; end if;
  if jsonb_typeof(p_document->'links') is distinct from 'array' and p_document ? 'links'
    then raise exception 'links must be array'; end if;
  if jsonb_typeof(p_document->'photos') is distinct from 'array' and p_document ? 'photos'
    then raise exception 'photos must be array'; end if;
  if p_document ? 'id' then
    v_id := (p_document->>'id')::uuid;
    select * into v_old from public.recipes where id = v_id for update;
    if not found then raise exception 'recipe not found'; end if;
    if v_old.created_by is distinct from v_actor and not private.is_author(true) then
      raise exception 'recipe belongs to another author' using errcode='42501'; end if;
    if p_expected_revision is distinct from v_old.revision then
      -- A stale client edit is an HTTP conflict, not a serialization failure.
      -- SQLSTATE 40001 would make PostgREST retry the request indefinitely.
      raise exception 'revision conflict' using errcode='PT409'; end if;
    if v_old.status = 'published' and not private.is_author(true) then
      raise exception 'publisher required to edit published recipe' using errcode='42501'; end if;
    if v_old.status = 'published' and not p_publish then
      raise exception 'published recipe cannot be saved as a draft'; end if;
    v_revision := v_old.revision + 1;
  else
    if p_expected_revision is not null then raise exception 'new recipe must not have revision'; end if;
    v_id := gen_random_uuid(); v_revision := 1;
  end if;
  v_source := nullif(trim(p_document->>'source_key'),'');
  if v_source is null and (p_document->>'source_sha256' is not null or p_document->>'original_markdown' is not null) then
    raise exception 'source key required for an imported original' using errcode='22023';
  end if;
  v_category := p_document->>'category';
  -- Other editorial fields belong only to the private version snapshot.
  select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) into v_metadata
    from jsonb_each(coalesce(p_document->'metadata','{}'::jsonb))
    where key in ('info_raw','nutrition_raw','portions_raw') and jsonb_typeof(value)='string';
  if exists(select 1 from private.recipe_sources s where s.recipe_id=v_id and
       (not private.is_author(true) or v_source is distinct from s.source_key or
        p_document->>'source_sha256' is distinct from s.source_sha256 or
        p_document->>'original_markdown' is distinct from s.original_markdown))
    then raise exception 'imported source identity and content are immutable' using errcode='42501'; end if;
  if v_source is not null and exists (
      select 1 from private.recipe_sources where source_key = v_source and recipe_id <> v_id)
    then raise exception 'duplicate source key' using errcode='23505'; end if;
  if v_source is not null and not private.is_author(true) then
    raise exception 'only publisher may import originals' using errcode='42501'; end if;
  insert into public.recipes(id,slug,category,status,source_sha256,
        base_yield,yield_unit,difficulty,metadata,revision,created_by,updated_by,published_at)
  values(v_id,p_document->>'slug',v_category,case when p_publish then 'published' else 'draft' end,
        p_document->>'source_sha256',(p_document->>'base_yield')::numeric,
        p_document->>'yield_unit',(p_document->>'difficulty')::smallint,
        v_metadata,v_revision,v_actor,v_actor,
        case when p_publish then now() else null end)
  on conflict(id) do update set slug=excluded.slug,category=excluded.category,status=excluded.status,
        source_sha256=excluded.source_sha256,
        base_yield=excluded.base_yield,yield_unit=excluded.yield_unit,
        difficulty=excluded.difficulty,metadata=excluded.metadata,revision=excluded.revision,
        updated_by=v_actor,updated_at=now(),
        published_at=case when p_publish then coalesce(public.recipes.published_at,now()) else null end;
  delete from public.recipe_texts where recipe_id=v_id;
  insert into public.recipe_texts(recipe_id,locale,title,description,
       translated_markdown,translation_state,sections)
  values (v_id,'it',v_it->>'title',coalesce(v_it->>'description',''),
     null,'original',coalesce(v_it->'sections','[]'::jsonb));
  if v_en is not null and jsonb_typeof(v_en)='object' and length(trim(coalesce(v_en->>'title',''))) >= 2 then
    insert into public.recipe_texts(recipe_id,locale,title,description,translated_markdown,
       translation_state,sections)
    values(v_id,'en',v_en->>'title',coalesce(v_en->>'description',''),
       v_en->>'markdown',coalesce(v_en->>'translation_state','pending'),
       coalesce(v_en->'sections','[]'::jsonb));
  end if;
  delete from public.recipe_ingredients where recipe_id=v_id;
  for v_ingredient in select value from jsonb_array_elements(p_document->'ingredients') loop
    insert into public.recipe_ingredients(recipe_id,ordinal,group_it,group_en,text_it,text_en,
      quantity,unit,scalable)
    values(v_id,(v_ingredient->>'ordinal')::integer,
      coalesce(v_ingredient->>'group_it',''),coalesce(v_ingredient->>'group_en',''),
      v_ingredient->>'text_it',coalesce(v_ingredient->>'text_en',''),
      (v_ingredient->>'quantity')::numeric,v_ingredient->>'unit',
      coalesce((v_ingredient->>'scalable')::boolean,false));
  end loop;
  if p_publish and exists(select 1 from public.recipe_ingredients where recipe_id=v_id
      and (text_en !~ '[^[:space:]]' or (group_it ~ '[^[:space:]]' and group_en !~ '[^[:space:]]')))
    then raise exception 'ingredient translations missing' using errcode='22023'; end if;
  if (select base_yield from public.recipes where id=v_id) is null and
     exists(select 1 from public.recipe_ingredients where recipe_id=v_id and scalable)
    then raise exception 'base yield required for scaling'; end if;
  delete from public.recipe_links where recipe_id=v_id;
  for v_link in select value from jsonb_array_elements(coalesce(p_document->'links','[]'::jsonb)) loop
    if p_publish and v_source is not null and v_link->>'target_recipe_id' is null then
      raise exception 'resolve imported recipe links before publication' using errcode='22023';
    end if;
    insert into public.recipe_links(recipe_id,ordinal,target_recipe_id,target_title_it)
    values(v_id,(v_link->>'ordinal')::integer,
      (v_link->>'target_recipe_id')::uuid,v_link->>'target_title_it');
  end loop;
  delete from public.recipe_photos where recipe_id=v_id;
  for v_photo, v_photo_position in
    select value, ordinality - 1 from jsonb_array_elements(coalesce(p_document->'photos','[]'::jsonb)) with ordinality
  loop
    if split_part(v_photo->>'object_path','/',1) is distinct from private.photo_upload_folder()::text
       and not private.is_author(true) then
      raise exception 'photo belongs to another author' using errcode='42501'; end if;
    if not exists(select 1 from storage.objects o
      where o.bucket_id='recipe-photos' and o.name=v_photo->>'object_path')
      then raise exception 'photo was not uploaded'; end if;
    insert into public.recipe_photos(recipe_id,object_path,provenance,alt_it,alt_en,ordinal)
    values(v_id,v_photo->>'object_path',v_photo->>'provenance',
      coalesce(v_photo->>'alt_it',''),coalesce(v_photo->>'alt_en',''),
      coalesce((v_photo->>'ordinal')::integer,v_photo_position));
  end loop;
  if p_publish and exists(select 1 from public.recipe_photos where recipe_id=v_id and
       (alt_it !~ '[^[:space:]]' or alt_en !~ '[^[:space:]]'))
    then raise exception 'bilingual photo alt text required'; end if;
  if v_source is not null then
    if nullif(p_document->>'original_markdown','') is null then
      raise exception 'original markdown required'; end if;
    if encode(extensions.digest(convert_to(p_document->>'original_markdown','UTF8'),'sha256'),'hex')
       is distinct from p_document->>'source_sha256' then
      raise exception 'source checksum mismatch'; end if;
    insert into private.recipe_sources(recipe_id,source_key,original_markdown,source_sha256)
    values(v_id,v_source,p_document->>'original_markdown',p_document->>'source_sha256')
    on conflict(recipe_id) do nothing;
  end if;
  insert into private.recipe_versions(recipe_id,revision,snapshot,actor_id)
    values(v_id,v_revision,p_document,v_actor);
  update private.recipe_requests set recipe_id=v_id,revision=v_revision,
    source_sha256=(select s.source_sha256 from private.recipe_sources s where s.recipe_id=v_id),
    status=case when p_publish then 'published' else 'draft' end
    where actor_id=v_actor and request_id=p_request_id;
  return query select r.recipe_id,r.revision,r.status,r.source_sha256 from private.recipe_requests r
    where r.actor_id=v_actor and r.request_id=p_request_id;
end;
$$;
revoke all on function private.save_recipe(jsonb,integer,boolean,uuid) from public, anon, authenticated;
grant execute on function private.save_recipe(jsonb,integer,boolean,uuid) to authenticated;
create function public.save_recipe(p_document jsonb, p_expected_revision integer default null,
                                   p_publish boolean default false, p_request_id uuid default null)
returns table(saved_id uuid, saved_revision integer, saved_status text, saved_source_sha256 text)
language sql security invoker set search_path = ''
as $$ select * from private.save_recipe(p_document,p_expected_revision,p_publish,p_request_id) $$;
revoke all on function public.save_recipe(jsonb,integer,boolean,uuid) from public, anon, authenticated;
grant execute on function public.save_recipe(jsonb,integer,boolean,uuid) to authenticated;

-- Storage objects remain private until an attached recipe is published.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('recipe-photos','recipe-photos',false,10485760,
  array['image/jpeg','image/png','image/webp','image/avif'])
on conflict(id) do nothing;
do $$
begin
  if not exists (select 1 from storage.buckets where id='recipe-photos' and not public
      and file_size_limit=10485760 and allowed_mime_types @> array['image/jpeg','image/png','image/webp','image/avif']
      and allowed_mime_types <@ array['image/jpeg','image/png','image/webp','image/avif']) then
    raise exception 'Existing recipe photo bucket differs from the reviewed private configuration';
  end if;
end $$;
create policy recipe_photo_storage_read on storage.objects for select to anon, authenticated
  using (bucket_id='recipe-photos' and
    exists (select 1 from public.recipe_photos p where p.object_path=name));
create policy recipe_photo_storage_own_read on storage.objects for select to authenticated
  using (bucket_id='recipe-photos' and split_part(name,'/',1) = (select private.photo_upload_folder())::text);
create policy recipe_photo_storage_upload on storage.objects for insert to authenticated
  with check (bucket_id='recipe-photos' and split_part(name,'/',1) = (select private.photo_upload_folder())::text
    and name ~ '^[a-z0-9_-]+(/[a-z0-9_-]+)+\.(jpg|jpeg|png|webp|avif)$');
-- No storage UPDATE/DELETE policy: replacements use new object names and versioned DB edits.
