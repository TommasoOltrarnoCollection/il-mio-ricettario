-- F2 · Categorie dinamiche e gerarchiche del ricettario.
-- Candidate only: apply to a disposable database first, then to production
-- only with the owner's explicit approval, after a verified backup.
--
-- * Categories live in public.recipe_categories with a stable UUID, IT/EN
--   names, slug, descriptions, icon, cover, order, parent and visibility.
-- * public.recipes keeps its text column `category` (the canonical slug) for
--   compatibility with existing clients and revision snapshots; the new
--   category_id is derived from it by trigger, so save_recipe is unchanged.
-- * Every structural change goes through one audited RPC. Changes that touch
--   the public structure, several recipes or a merge are only prepared: they
--   return a preview and must be confirmed. Each applied change can be
--   restored, and categories are never deleted (only archived when empty).
-- * Managing categories needs a dedicated flag, can_manage_categories, on an
--   enabled author. Nobody receives it by this migration.

-- ---------------------------------------------------------------- tables
alter table private.recipe_authors
  add column can_manage_categories boolean not null default false;

create table public.recipe_categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique
    check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 80),
  parent_id uuid references public.recipe_categories(id) on delete restrict,
  name_it text not null check (length(btrim(name_it)) between 2 and 80),
  name_en text not null check (length(btrim(name_en)) between 2 and 80),
  description_it text not null default '' check (length(description_it) <= 2000),
  description_en text not null default '' check (length(description_en) <= 2000),
  icon text check (icon is null or icon ~ '^[a-z0-9-]{1,40}$'),
  cover_photo_path text check (cover_photo_path is null or
    cover_photo_path ~ '^[a-z0-9_-]+(/[a-z0-9_-]+)+\.(jpg|jpeg|png|webp|avif)$'),
  cover_alt_it text not null default '' check (length(cover_alt_it) <= 500),
  cover_alt_en text not null default '' check (length(cover_alt_en) <= 500),
  sort_order integer not null default 0 check (sort_order between -100000 and 100000),
  visible boolean not null default false,
  merged_into uuid references public.recipe_categories(id) on delete restrict,
  archived_at timestamptz,
  revision integer not null default 1 check (revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (parent_id is distinct from id),
  check (merged_into is distinct from id),
  check (merged_into is null or (not visible and archived_at is not null))
);
-- No duplicate names among active siblings, in either language.
create unique index recipe_categories_sibling_it on public.recipe_categories
  (coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(btrim(name_it)))
  where archived_at is null;
create unique index recipe_categories_sibling_en on public.recipe_categories
  (coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(btrim(name_en)))
  where archived_at is null;
create index recipe_categories_parent_idx on public.recipe_categories(parent_id);

-- Former slugs keep old links working after a rename or a merge.
create table public.recipe_category_aliases (
  slug text primary key check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  category_id uuid not null references public.recipe_categories(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table private.category_operations (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  request_id uuid not null,
  kind text not null check (kind in ('create','update','reorder','move','visibility',
    'move_recipes','merge','archive','revert')),
  params jsonb not null,
  params_sha256 text not null,
  status text not null check (status in ('prepared','applied','cancelled','expired','reverted')),
  requires_confirmation boolean not null,
  preview jsonb,
  preview_sha256 text,
  undo jsonb,
  reverted_by uuid references private.category_operations(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  applied_at timestamptz,
  unique (actor_id, request_id)
);
create table private.category_audit (
  id bigint generated always as identity primary key,
  operation_id uuid references private.category_operations(id),
  actor_id uuid,
  category_id uuid,
  action text not null,
  before jsonb,
  after jsonb,
  recorded_at timestamptz not null default now()
);

alter table public.recipe_categories enable row level security;
alter table public.recipe_category_aliases enable row level security;
alter table private.category_operations enable row level security;
alter table private.category_audit enable row level security;
revoke all on public.recipe_categories, public.recipe_category_aliases
  from public, anon, authenticated;
revoke all on private.category_operations, private.category_audit
  from public, anon, authenticated;

-- ---------------------------------------------------------------- helpers
create function private.category_max_depth() returns integer
language sql immutable set search_path = '' as $$ select 3 $$;

-- Ancestors and the category itself must be visible, active and not merged.
create function private.category_is_public(p_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  with recursive chain(id, parent_id, ok, depth) as (
    select c.id, c.parent_id, c.visible and c.archived_at is null and c.merged_into is null, 1
      from public.recipe_categories c where c.id = p_id
    union all
    select p.id, p.parent_id, p.visible and p.archived_at is null and p.merged_into is null, chain.depth + 1
      from public.recipe_categories p join chain on p.id = chain.parent_id
      where chain.depth < 20
  )
  select coalesce(bool_and(ok), false) from chain
$$;

create function private.can_manage_categories() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from private.recipe_authors a
    where a.user_id = (select auth.uid()) and a.enabled and a.can_manage_categories
      and ((select auth.jwt()->>'client_id') is null
        or (select private.mcp_connector()) in ('ricettario-mcp', 'antonino'))
  )
$$;

-- Accepts an ID, a current slug or a former slug; follows merges.
create function private.category_resolve(p_key text) returns uuid
language plpgsql stable security definer set search_path = ''
as $$
declare v_id uuid; v_row public.recipe_categories%rowtype; v_hops integer := 0;
begin
  if p_key is null or btrim(p_key) = '' then return null; end if;
  if p_key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_id := p_key::uuid;
  else
    select id into v_id from public.recipe_categories where slug = p_key;
    if v_id is null then
      select category_id into v_id from public.recipe_category_aliases where slug = p_key;
    end if;
  end if;
  loop
    select * into v_row from public.recipe_categories where id = v_id;
    if not found then return null; end if;
    exit when v_row.merged_into is null;
    v_id := v_row.merged_into; v_hops := v_hops + 1;
    if v_hops > 20 then return null; end if;
  end loop;
  if v_row.archived_at is not null then return null; end if;
  return v_id;
end;
$$;

create function private.category_depth(p_id uuid) returns integer
language sql stable security definer set search_path = ''
as $$
  with recursive chain(id, parent_id, depth) as (
    select id, parent_id, 1 from public.recipe_categories where id = p_id
    union all
    select p.id, p.parent_id, chain.depth + 1 from public.recipe_categories p
      join chain on p.id = chain.parent_id where chain.depth < 50
  )
  select coalesce(max(depth), 0) from chain
$$;

create function private.category_subtree(p_id uuid) returns setof uuid
language sql stable security definer set search_path = ''
as $$
  with recursive tree(id, depth) as (
    select p_id, 0
    union all
    select c.id, tree.depth + 1 from public.recipe_categories c
      join tree on c.parent_id = tree.id where tree.depth < 50
  )
  select id from tree
$$;

create function private.category_height(p_id uuid) returns integer
language sql stable security definer set search_path = ''
as $$
  with recursive tree(id, depth) as (
    select p_id, 1
    union all
    select c.id, tree.depth + 1 from public.recipe_categories c
      join tree on c.parent_id = tree.id where tree.depth < 50
  )
  select max(depth) from tree
$$;

create function private.category_path(p_id uuid) returns text
language sql stable security definer set search_path = ''
as $$
  with recursive chain(id, parent_id, name, depth) as (
    select id, parent_id, name_it, 1 from public.recipe_categories where id = p_id
    union all
    select p.id, p.parent_id, p.name_it, chain.depth + 1 from public.recipe_categories p
      join chain on p.id = chain.parent_id where chain.depth < 50
  )
  select string_agg(name, ' › ' order by depth desc) from chain
$$;

create function private.category_row(p_id uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select to_jsonb(c) - 'created_at' - 'updated_at' from public.recipe_categories c where c.id = p_id
$$;

revoke all on function private.category_max_depth(), private.category_is_public(uuid),
  private.can_manage_categories(), private.category_resolve(text), private.category_depth(uuid),
  private.category_subtree(uuid), private.category_height(uuid), private.category_path(uuid),
  private.category_row(uuid) from public, anon, authenticated;
grant execute on function private.category_is_public(uuid) to anon, authenticated;
grant execute on function private.can_manage_categories() to authenticated;

-- ---------------------------------------------------------------- integrity
create function private.recipe_categories_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v_parent public.recipe_categories%rowtype;
begin
  if new.parent_id is not null then
    select * into v_parent from public.recipe_categories where id = new.parent_id;
    if not found or v_parent.archived_at is not null or v_parent.merged_into is not null then
      raise exception 'parent category is not active' using errcode = '22023';
    end if;
    if tg_op = 'UPDATE' and new.parent_id in (select private.category_subtree(new.id)) then
      raise exception 'circular category reference' using errcode = '22023';
    end if;
    if private.category_depth(new.parent_id) +
       (case when tg_op = 'UPDATE' then private.category_height(new.id) else 1 end)
       > private.category_max_depth() then
      raise exception 'category hierarchy too deep' using errcode = '22023';
    end if;
  end if;
  if tg_op = 'UPDATE' and new.slug is distinct from old.slug then
    if exists (select 1 from public.recipe_category_aliases a
               where a.slug = new.slug and a.category_id <> new.id) then
      raise exception 'slug already used by another category' using errcode = '23505';
    end if;
    delete from public.recipe_category_aliases where slug = new.slug;
    insert into public.recipe_category_aliases(slug, category_id) values (old.slug, new.id)
      on conflict (slug) do update set category_id = excluded.category_id;
  end if;
  if tg_op = 'INSERT' and exists (select 1 from public.recipe_category_aliases where slug = new.slug) then
    raise exception 'slug already used by another category' using errcode = '23505';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger recipe_categories_guard before insert or update on public.recipe_categories
  for each row execute function private.recipe_categories_guard();

-- Keep the denormalized slug of recipes in step with a renamed category.
create function private.recipe_categories_slug_sync() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.recipes set category = new.slug where category_id = new.id and category <> new.slug;
  return null;
end;
$$;
create trigger recipe_categories_slug_sync after update of slug on public.recipe_categories
  for each row when (new.slug is distinct from old.slug)
  execute function private.recipe_categories_slug_sync();

-- Recipes: the slug written by save_recipe (or an old snapshot) resolves to
-- the stable ID; unknown or archived categories are refused.
create function private.recipes_category_sync() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v_id uuid; v_slug text;
begin
  if tg_op = 'UPDATE' and new.category_id is distinct from old.category_id
     and new.category is not distinct from old.category then
    v_id := private.category_resolve(new.category_id::text);
  else
    v_id := private.category_resolve(new.category);
  end if;
  if v_id is null then
    raise exception 'unknown or archived category: %', new.category using errcode = '23503';
  end if;
  select slug into v_slug from public.recipe_categories where id = v_id;
  new.category_id := v_id;
  new.category := v_slug;
  return new;
end;
$$;

revoke all on function private.recipe_categories_guard(), private.recipe_categories_slug_sync(),
  private.recipes_category_sync() from public, anon, authenticated;

-- ---------------------------------------------------------------- migration of existing data
-- Deterministic IDs: the same category has the same ID in every environment.
insert into public.recipe_categories(id, slug, name_it, name_en, sort_order, visible)
select (substr(h,1,8)||'-'||substr(h,9,4)||'-4'||substr(h,14,3)||'-8'||substr(h,18,3)||'-'||substr(h,21,12))::uuid,
       slug, name_it, name_en, sort_order, true
from (values
  ('antipasti','Antipasti','Starters',10),
  ('zuppe-minestre','Zuppe e minestre','Soups',20),
  ('primi','Primi','Pasta & first courses',30),
  ('secondi','Secondi','Main courses',40),
  ('contorni','Contorni','Sides',50),
  ('pane-schiacciata','Pane e schiacciata','Bread & focaccia',60),
  ('marinature','Marinature','Marinades',70),
  ('dessert','Dessert','Desserts',80)
) as seed(slug, name_it, name_en, sort_order),
lateral (select md5('recipe-category:' || seed.slug) as h) hash;

alter table public.recipes drop constraint if exists recipes_category_check;
alter table public.recipes add column category_id uuid references public.recipe_categories(id) on delete restrict;
update public.recipes r set category_id = c.id from public.recipe_categories c where c.slug = r.category;
do $$
begin
  if exists (select 1 from public.recipes where category_id is null) then
    raise exception 'recipes with an unmapped category: migration aborted';
  end if;
end $$;
alter table public.recipes alter column category_id set not null;
create index recipes_category_id_idx on public.recipes(category_id);
create trigger recipes_category_sync before insert or update of category, category_id on public.recipes
  for each row execute function private.recipes_category_sync();

-- ---------------------------------------------------------------- public read
grant select(id, slug, parent_id, name_it, name_en, description_it, description_en, icon,
  cover_photo_path, cover_alt_it, cover_alt_en, sort_order, visible, revision)
  on public.recipe_categories to anon, authenticated;
grant select on public.recipe_category_aliases to anon, authenticated;
grant select(category_id) on public.recipes to anon, authenticated;
create policy category_read on public.recipe_categories for select to anon, authenticated
  using ((select private.category_is_public(id)) or (select private.is_author(false)));
create policy category_alias_read on public.recipe_category_aliases for select to anon, authenticated
  using ((select private.category_is_public(category_id)) or (select private.is_author(false)));
-- A cover is readable only while its category is public.
create policy recipe_category_cover_read on storage.objects for select to anon, authenticated
  using (bucket_id = 'recipe-photos' and exists (
    select 1 from public.recipe_categories c
    where c.cover_photo_path = name and (select private.category_is_public(c.id))));

-- ---------------------------------------------------------------- operations
-- Moves one recipe through save_recipe, creating a new revision whose private
-- snapshot records the new category. Publication state is unchanged.
create function private.category_move_recipe(p_recipe uuid, p_target uuid, p_operation uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_recipe public.recipes%rowtype; v_snapshot jsonb; v_slug text; v_saved record;
begin
  select * into v_recipe from public.recipes where id = p_recipe for update;
  if not found then raise exception 'recipe not found' using errcode = '22023'; end if;
  if v_recipe.category_id = p_target then return null; end if;
  select slug into v_slug from public.recipe_categories where id = p_target;
  select snapshot into v_snapshot from private.recipe_versions
    where recipe_id = p_recipe and revision = v_recipe.revision;
  if not found then raise exception 'recipe revision snapshot unavailable' using errcode = 'PT409'; end if;
  select * into v_saved from private.save_recipe(
    v_snapshot || jsonb_build_object('id', p_recipe, 'category', v_slug),
    v_recipe.revision, v_recipe.status = 'published',
    md5(p_operation::text || ':' || p_recipe::text || ':' || v_recipe.revision)::uuid);
  return jsonb_build_object('recipe_id', p_recipe, 'slug', v_recipe.slug,
    'title_it', (select title from public.recipe_texts where recipe_id = p_recipe and locale = 'it'),
    'status', v_recipe.status,
    'from', v_recipe.category_id, 'from_path', private.category_path(v_recipe.category_id),
    'to', p_target, 'to_path', private.category_path(p_target),
    'revision_from', v_recipe.revision, 'revision_to', v_saved.saved_revision);
end;
$$;

-- Records a category change for audit and restore.
create function private.category_log(p_operation uuid, p_actor uuid, p_id uuid, p_action text,
  p_before jsonb, p_after jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  insert into private.category_audit(operation_id, actor_id, category_id, action, before, after)
    values (p_operation, p_actor, p_id, p_action, p_before - '_public', p_after);
  return jsonb_build_object('category_id', p_id, 'action', p_action,
    'path', private.category_path(p_id), 'before', p_before - '_public', 'after', p_after,
    'public_before', coalesce((p_before->>'_public')::boolean, false),
    'public_after', private.category_is_public(p_id));
end;
$$;

-- Applies one operation and returns {changes, undo, public, recipes}.
create function private.category_execute(p_kind text, p_params jsonb, p_operation uuid, p_actor uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_changes jsonb := '[]'; v_undo_categories jsonb := '[]'; v_undo_recipes jsonb := '[]';
  v_id uuid; v_target uuid; v_parent uuid; v_row public.recipe_categories%rowtype;
  v_before jsonb; v_item jsonb; v_key text; v_position integer; v_moved jsonb;
  v_recipe uuid; v_public boolean := false; v_recipe_count integer := 0; v_published integer := 0;
  v_fields text[] := array['name_it','name_en','description_it','description_en','icon',
    'cover_photo_path','cover_alt_it','cover_alt_en','slug','sort_order'];
  v_original private.category_operations%rowtype;
begin
  if p_kind = 'create' then
    v_parent := case when p_params ? 'parent' and jsonb_typeof(p_params->'parent') = 'string'
      then private.category_resolve(p_params->>'parent') end;
    if p_params ? 'parent' and jsonb_typeof(p_params->'parent') = 'string' and v_parent is null then
      raise exception 'parent category not found' using errcode = '22023'; end if;
    insert into public.recipe_categories(slug, parent_id, name_it, name_en, description_it, description_en,
        icon, sort_order, visible)
      values (p_params->>'slug', v_parent, btrim(p_params->>'name_it'), btrim(p_params->>'name_en'),
        coalesce(p_params->>'description_it',''), coalesce(p_params->>'description_en',''),
        nullif(p_params->>'icon',''),
        coalesce((p_params->>'sort_order')::integer,
          (select coalesce(max(sort_order),0) + 10 from public.recipe_categories
            where parent_id is not distinct from v_parent and archived_at is null)),
        coalesce((p_params->>'visible')::boolean, false))
      returning id into v_id;
    v_changes := v_changes || private.category_log(p_operation, p_actor, v_id, 'create', null, private.category_row(v_id));
    v_undo_categories := v_undo_categories || jsonb_build_object('id', v_id, 'created', true);

  elsif p_kind in ('update','visibility','move','archive') then
    v_id := private.category_resolve(p_params->>'category');
    if v_id is null then raise exception 'category not found' using errcode = '22023'; end if;
    select * into v_row from public.recipe_categories where id = v_id for update;
    if p_params ? 'revision' and (p_params->>'revision')::integer <> v_row.revision then
      raise exception 'category revision conflict' using errcode = 'PT409'; end if;
    v_before := private.category_row(v_id) || jsonb_build_object('_public', private.category_is_public(v_id));
    if p_kind = 'update' then
      if (p_params->'fields') is null or jsonb_typeof(p_params->'fields') <> 'object'
         or (p_params->'fields') - v_fields <> '{}'::jsonb or (p_params->'fields') = '{}'::jsonb then
        raise exception 'unsupported category field' using errcode = '22023'; end if;
      if (p_params->'fields') ? 'cover_photo_path' and p_params->'fields'->>'cover_photo_path' is not null
         and not exists (select 1 from storage.objects o where o.bucket_id = 'recipe-photos'
           and o.name = p_params->'fields'->>'cover_photo_path') then
        raise exception 'cover photo was not uploaded' using errcode = '22023'; end if;
      update public.recipe_categories c set
        name_it = coalesce(btrim(p_params->'fields'->>'name_it'), c.name_it),
        name_en = coalesce(btrim(p_params->'fields'->>'name_en'), c.name_en),
        description_it = coalesce(p_params->'fields'->>'description_it', c.description_it),
        description_en = coalesce(p_params->'fields'->>'description_en', c.description_en),
        icon = case when (p_params->'fields') ? 'icon' then nullif(p_params->'fields'->>'icon','') else c.icon end,
        cover_photo_path = case when (p_params->'fields') ? 'cover_photo_path'
          then nullif(p_params->'fields'->>'cover_photo_path','') else c.cover_photo_path end,
        cover_alt_it = coalesce(p_params->'fields'->>'cover_alt_it', c.cover_alt_it),
        cover_alt_en = coalesce(p_params->'fields'->>'cover_alt_en', c.cover_alt_en),
        slug = coalesce(p_params->'fields'->>'slug', c.slug),
        sort_order = coalesce((p_params->'fields'->>'sort_order')::integer, c.sort_order),
        revision = c.revision + 1
      where c.id = v_id;
    elsif p_kind = 'visibility' then
      if jsonb_typeof(p_params->'visible') <> 'boolean' then
        raise exception 'visible must be true or false' using errcode = '22023'; end if;
      update public.recipe_categories set visible = (p_params->>'visible')::boolean, revision = revision + 1
        where id = v_id;
    elsif p_kind = 'move' then
      v_parent := case when jsonb_typeof(p_params->'parent') = 'string'
        then private.category_resolve(p_params->>'parent') end;
      if jsonb_typeof(p_params->'parent') = 'string' and v_parent is null then
        raise exception 'parent category not found' using errcode = '22023'; end if;
      update public.recipe_categories set parent_id = v_parent, revision = revision + 1,
        sort_order = coalesce((p_params->>'sort_order')::integer,
          (select coalesce(max(sort_order),0) + 10 from public.recipe_categories
            where parent_id is not distinct from v_parent and archived_at is null))
        where id = v_id;
    else -- archive: never for categories with recipes or active children
      if exists (select 1 from public.recipes where category_id = v_id) then
        raise exception 'category contains recipes: move or merge them first' using errcode = '22023'; end if;
      if exists (select 1 from public.recipe_categories where parent_id = v_id and archived_at is null) then
        raise exception 'category contains subcategories' using errcode = '22023'; end if;
      update public.recipe_categories set archived_at = now(), visible = false, revision = revision + 1
        where id = v_id;
    end if;
    v_changes := v_changes || private.category_log(p_operation, p_actor, v_id, p_kind, v_before, private.category_row(v_id));
    v_undo_categories := v_undo_categories || jsonb_build_object('id', v_id, 'before', v_before - '_public',
      'revision_after', (select revision from public.recipe_categories where id = v_id));
    if (v_before->>'_public')::boolean then v_public := true; end if;

  elsif p_kind = 'reorder' then
    if jsonb_typeof(p_params->'order') <> 'array' or jsonb_array_length(p_params->'order') = 0 then
      raise exception 'order must list the categories' using errcode = '22023'; end if;
    v_position := 0;
    for v_key in select value #>> '{}' from jsonb_array_elements(p_params->'order') loop
      v_id := private.category_resolve(v_key);
      if v_id is null then raise exception 'category not found: %', v_key using errcode = '22023'; end if;
      if v_parent is null and v_position = 0 then
        v_parent := (select parent_id from public.recipe_categories where id = v_id);
      elsif (select parent_id from public.recipe_categories where id = v_id) is distinct from v_parent then
        raise exception 'reorder only siblings of the same parent' using errcode = '22023';
      end if;
      v_position := v_position + 1;
      select * into v_row from public.recipe_categories where id = v_id for update;
      if v_row.sort_order <> v_position * 10 then
        v_before := private.category_row(v_id) || jsonb_build_object('_public', private.category_is_public(v_id));
        update public.recipe_categories set sort_order = v_position * 10, revision = revision + 1 where id = v_id;
        v_changes := v_changes || private.category_log(p_operation, p_actor, v_id, 'reorder', v_before, private.category_row(v_id));
        v_undo_categories := v_undo_categories || jsonb_build_object('id', v_id, 'before', v_before - '_public',
          'revision_after', v_row.revision + 1);
        if (v_before->>'_public')::boolean then v_public := true; end if;
      end if;
    end loop;

  elsif p_kind = 'move_recipes' then
    v_target := private.category_resolve(p_params->>'target');
    if v_target is null then raise exception 'target category not found' using errcode = '22023'; end if;
    for v_recipe in
      select distinct r.id from public.recipes r
      where r.id in (select (value #>> '{}')::uuid from jsonb_array_elements(coalesce(p_params->'recipes','[]')))
         or (p_params ? 'from' and r.category_id = private.category_resolve(p_params->>'from'))
      order by r.id
    loop
      v_moved := private.category_move_recipe(v_recipe, v_target, p_operation);
      if v_moved is not null then
        v_changes := v_changes || jsonb_build_object('recipe', v_moved);
        v_undo_recipes := v_undo_recipes || v_moved;
        v_recipe_count := v_recipe_count + 1;
        if v_moved->>'status' = 'published' then v_published := v_published + 1; end if;
      end if;
    end loop;
    if v_recipe_count = 0 then raise exception 'no recipe to move' using errcode = '22023'; end if;

  elsif p_kind = 'merge' then
    v_id := private.category_resolve(p_params->>'source');
    v_target := private.category_resolve(p_params->>'target');
    if v_id is null or v_target is null or v_id = v_target then
      raise exception 'merge needs two distinct active categories' using errcode = '22023'; end if;
    if v_target in (select private.category_subtree(v_id)) then
      raise exception 'cannot merge a category into its own subcategory' using errcode = '22023'; end if;
    -- Recipes first, through new revisions.
    for v_recipe in select id from public.recipes where category_id = v_id order by id loop
      v_moved := private.category_move_recipe(v_recipe, v_target, p_operation);
      v_changes := v_changes || jsonb_build_object('recipe', v_moved);
      v_undo_recipes := v_undo_recipes || v_moved;
      v_recipe_count := v_recipe_count + 1;
      if v_moved->>'status' = 'published' then v_published := v_published + 1; end if;
    end loop;
    -- Subcategories move under the target (duplicate names are refused).
    for v_item in select private.category_row(id) from public.recipe_categories
        where parent_id = v_id and archived_at is null order by sort_order, id loop
      v_before := v_item || jsonb_build_object('_public', private.category_is_public((v_item->>'id')::uuid));
      update public.recipe_categories set parent_id = v_target, revision = revision + 1
        where id = (v_item->>'id')::uuid;
      v_changes := v_changes || private.category_log(p_operation, p_actor, (v_item->>'id')::uuid, 'reparent',
        v_before, private.category_row((v_item->>'id')::uuid));
      v_undo_categories := v_undo_categories || jsonb_build_object('id', v_item->>'id', 'before', v_item,
        'revision_after', (v_item->>'revision')::integer + 1);
      if (v_before->>'_public')::boolean then v_public := true; end if;
    end loop;
    v_before := private.category_row(v_id) || jsonb_build_object('_public', private.category_is_public(v_id));
    update public.recipe_categories set merged_into = v_target, visible = false, archived_at = now(),
      revision = revision + 1 where id = v_id;
    v_changes := v_changes || private.category_log(p_operation, p_actor, v_id, 'merge', v_before,
      private.category_row(v_id));
    v_undo_categories := v_undo_categories || jsonb_build_object('id', v_id, 'before', v_before - '_public',
      'revision_after', (v_before->>'revision')::integer + 1);
    v_public := true; -- a merge always changes the editorial structure

  elsif p_kind = 'revert' then
    select * into v_original from private.category_operations
      where id = (p_params->>'operation')::uuid and actor_id = p_actor for update;
    if not found or v_original.status <> 'applied' or v_original.kind = 'revert' then
      raise exception 'only an applied operation can be restored' using errcode = '22023'; end if;
    -- Recipes back to their previous category, only if untouched since.
    for v_item in select value from jsonb_array_elements(coalesce(v_original.undo->'recipes','[]')) loop
      if (select revision from public.recipes where id = (v_item->>'recipe_id')::uuid)
         is distinct from (v_item->>'revision_to')::integer then
        raise exception 'recipe % changed after the operation: restore refused', v_item->>'slug'
          using errcode = 'PT409'; end if;
    end loop;
    -- Categories in reverse order, only if untouched since.
    for v_item in select value from jsonb_array_elements(coalesce(v_original.undo->'categories','[]'))
        with ordinality as u(value, n) order by n desc loop
      v_id := (v_item->>'id')::uuid;
      select * into v_row from public.recipe_categories where id = v_id for update;
      v_before := private.category_row(v_id) || jsonb_build_object('_public', private.category_is_public(v_id));
      if coalesce((v_item->>'created')::boolean, false) then
        if exists (select 1 from public.recipes where category_id = v_id)
           or exists (select 1 from public.recipe_categories where parent_id = v_id and archived_at is null) then
          raise exception 'created category % is now in use: restore refused', v_row.slug using errcode = 'PT409'; end if;
        update public.recipe_categories set archived_at = now(), visible = false, revision = revision + 1 where id = v_id;
      else
        if v_row.revision <> (v_item->>'revision_after')::integer then
          raise exception 'category % changed after the operation: restore refused', v_row.slug using errcode = 'PT409'; end if;
        update public.recipe_categories c set
          slug = b.slug, parent_id = b.parent_id, name_it = b.name_it, name_en = b.name_en,
          description_it = b.description_it, description_en = b.description_en, icon = b.icon,
          cover_photo_path = b.cover_photo_path, cover_alt_it = b.cover_alt_it, cover_alt_en = b.cover_alt_en,
          sort_order = b.sort_order, visible = b.visible, merged_into = b.merged_into,
          archived_at = b.archived_at, revision = c.revision + 1
        from jsonb_populate_record(null::public.recipe_categories, v_item->'before') b
        where c.id = v_id;
      end if;
      v_changes := v_changes || private.category_log(p_operation, p_actor, v_id, 'restore', v_before,
        private.category_row(v_id));
      v_undo_categories := v_undo_categories || jsonb_build_object('id', v_id, 'before', v_before - '_public',
        'revision_after', v_row.revision + 1);
      v_public := true;
    end loop;
    for v_item in select value from jsonb_array_elements(coalesce(v_original.undo->'recipes','[]')) loop
      v_moved := private.category_move_recipe((v_item->>'recipe_id')::uuid, (v_item->>'from')::uuid, p_operation);
      if v_moved is not null then
        v_changes := v_changes || jsonb_build_object('recipe', v_moved);
        v_undo_recipes := v_undo_recipes || v_moved;
        v_recipe_count := v_recipe_count + 1;
      end if;
    end loop;
    update private.category_operations set status = 'reverted', reverted_by = p_operation where id = v_original.id;
  else
    raise exception 'unsupported category operation' using errcode = '22023';
  end if;

  if exists (select 1 from jsonb_array_elements(v_changes) c
             where coalesce((c->>'public_before')::boolean, false) or coalesce((c->>'public_after')::boolean, false)) then
    v_public := true;
  end if;
  return jsonb_build_object('changes', v_changes, 'public', v_public,
    'recipes', v_recipe_count, 'published_recipes', v_published,
    'undo', jsonb_build_object('categories', v_undo_categories, 'recipes', v_undo_recipes));
end;
$$;

-- Dry run: the operation is executed and then rolled back, so the preview is
-- exactly what confirmation will apply.
create function private.category_dry_run(p_kind text, p_params jsonb, p_operation uuid, p_actor uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_result jsonb;
begin
  begin
    v_result := private.category_execute(p_kind, p_params, p_operation, p_actor);
    raise exception using errcode = 'P0D01', message = v_result::text;
  exception when sqlstate 'P0D01' then
    v_result := sqlerrm::jsonb;
  end;
  return v_result;
end;
$$;

create function private.category_stable(p_row jsonb) returns jsonb
language sql immutable set search_path = ''
as $$
  select case when p_row is null or jsonb_typeof(p_row) = 'null' then null
    else (p_row - 'id' - 'revision' - 'archived_at')
      || jsonb_build_object('archived', p_row->>'archived_at' is not null) end
$$;
revoke all on function private.category_stable(jsonb) from public, anon, authenticated;

create function private.category_summary(p_result jsonb) returns jsonb
language sql immutable set search_path = ''
as $$
  -- Audit timestamps and IDs of new rows differ between runs: compare the stable part.
  select jsonb_build_object(
    'categories', coalesce((select jsonb_agg(jsonb_build_object('action', c->>'action', 'path', c->>'path',
        'before', private.category_stable(c->'before'), 'after', private.category_stable(c->'after'),
        'public_before', c->'public_before', 'public_after', c->'public_after'))
      from jsonb_array_elements(p_result->'changes') c where c ? 'action'), '[]'),
    'recipes', coalesce((select jsonb_agg(c->'recipe')
      from jsonb_array_elements(p_result->'changes') c where c ? 'recipe'), '[]'),
    'public', p_result->'public', 'recipe_count', p_result->'recipes',
    'published_recipes', p_result->'published_recipes')
$$;

create function private.category_request(p_kind text, p_params jsonb, p_request_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid(); v_op private.category_operations%rowtype; v_sha text;
  v_result jsonb; v_summary jsonb; v_confirm boolean;
begin
  if not private.can_manage_categories() then
    raise exception 'category management permission required' using errcode = '42501'; end if;
  if p_request_id is null or jsonb_typeof(p_params) is distinct from 'object' then
    raise exception 'invalid category request' using errcode = '22023'; end if;
  v_sha := encode(extensions.digest(convert_to(p_kind || p_params::text, 'UTF8'), 'sha256'), 'hex');
  select * into v_op from private.category_operations where actor_id = v_actor and request_id = p_request_id;
  if found then
    if v_op.params_sha256 <> v_sha then
      raise exception 'idempotency key reused with different content' using errcode = '22023'; end if;
    return jsonb_build_object('operation_id', v_op.id, 'status', v_op.status,
      'requires_confirmation', v_op.requires_confirmation, 'preview', v_op.preview,
      'preview_sha256', v_op.preview_sha256, 'expires_at', v_op.expires_at);
  end if;
  update private.category_operations set status = 'expired'
    where actor_id = v_actor and status = 'prepared' and expires_at < now();
  insert into private.category_operations(actor_id, request_id, kind, params, params_sha256, status,
      requires_confirmation)
    values (v_actor, p_request_id, p_kind, p_params, v_sha, 'prepared', true)
    returning * into v_op;
  v_result := private.category_dry_run(p_kind, p_params, v_op.id, v_actor);
  v_summary := private.category_summary(v_result);
  -- Public structure, more than one recipe, published recipes, merges and
  -- restores always need an explicit confirmation.
  v_confirm := (v_result->>'public')::boolean or (v_result->>'recipes')::integer > 1
    or (v_result->>'published_recipes')::integer > 0 or p_kind in ('merge','revert','visibility');
  v_sha := encode(extensions.digest(convert_to(v_summary::text, 'UTF8'), 'sha256'), 'hex');
  if not v_confirm then
    v_result := private.category_execute(p_kind, p_params, v_op.id, v_actor);
    update private.category_operations set status = 'applied', requires_confirmation = false,
      preview = v_summary, preview_sha256 = v_sha, undo = v_result->'undo', applied_at = now()
      where id = v_op.id;
    return jsonb_build_object('operation_id', v_op.id, 'status', 'applied',
      'requires_confirmation', false, 'preview', v_summary);
  end if;
  update private.category_operations set preview = v_summary, preview_sha256 = v_sha,
    expires_at = now() + interval '30 minutes' where id = v_op.id;
  return jsonb_build_object('operation_id', v_op.id, 'status', 'prepared',
    'requires_confirmation', true, 'preview', v_summary, 'preview_sha256', v_sha,
    'expires_at', now() + interval '30 minutes');
end;
$$;

create function private.category_confirm(p_operation uuid, p_preview_sha256 text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_op private.category_operations%rowtype; v_result jsonb; v_summary jsonb;
begin
  if not private.can_manage_categories() then
    raise exception 'category management permission required' using errcode = '42501'; end if;
  select * into v_op from private.category_operations
    where id = p_operation and actor_id = auth.uid() for update;
  if not found then raise exception 'operation not found' using errcode = '22023'; end if;
  if v_op.status = 'applied' then
    return jsonb_build_object('operation_id', v_op.id, 'status', 'applied', 'preview', v_op.preview);
  end if;
  if v_op.status <> 'prepared' then
    raise exception 'operation is %', v_op.status using errcode = '22023'; end if;
  if v_op.expires_at < now() then
    update private.category_operations set status = 'expired' where id = v_op.id;
    return jsonb_build_object('operation_id', v_op.id, 'status', 'expired');
  end if;
  if p_preview_sha256 is distinct from v_op.preview_sha256 then
    raise exception 'confirmation does not match the preview' using errcode = '22023'; end if;
  v_result := private.category_execute(v_op.kind, v_op.params, v_op.id, v_op.actor_id);
  v_summary := private.category_summary(v_result);
  if encode(extensions.digest(convert_to(v_summary::text, 'UTF8'), 'sha256'), 'hex') <> v_op.preview_sha256 then
    raise exception 'the structure changed after the preview: prepare it again' using errcode = 'PT409';
  end if;
  update private.category_operations set status = 'applied', undo = v_result->'undo', applied_at = now()
    where id = v_op.id;
  return jsonb_build_object('operation_id', v_op.id, 'status', 'applied', 'preview', v_summary);
end;
$$;

create function private.category_cancel(p_operation uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.can_manage_categories() then
    raise exception 'category management permission required' using errcode = '42501'; end if;
  update private.category_operations set status = 'cancelled'
    where id = p_operation and actor_id = auth.uid() and status = 'prepared';
  if not found then raise exception 'no prepared operation to cancel' using errcode = '22023'; end if;
  return jsonb_build_object('operation_id', p_operation, 'status', 'cancelled');
end;
$$;

-- Complete structure for authors and managers, hidden and archived included.
create function private.category_tree() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not (private.is_author(false) or private.can_manage_categories()) then
    raise exception 'author permission required' using errcode = '42501'; end if;
  return jsonb_build_object(
    'max_depth', private.category_max_depth(),
    'can_manage', private.can_manage_categories(),
    'categories', coalesce((select jsonb_agg(to_jsonb(c) - 'created_at' || jsonb_build_object(
        'path', private.category_path(c.id), 'depth', private.category_depth(c.id),
        'public', private.category_is_public(c.id),
        'published_recipes', (select count(*) from public.recipes r where r.category_id = c.id and r.status = 'published'),
        'draft_recipes', (select count(*) from public.recipes r where r.category_id = c.id and r.status = 'draft'),
        'aliases', coalesce((select jsonb_agg(a.slug order by a.slug) from public.recipe_category_aliases a
          where a.category_id = c.id), '[]'))
      order by private.category_depth(c.id), c.sort_order, c.name_it)
      from public.recipe_categories c), '[]'));
end;
$$;

create function private.category_history(p_limit integer) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.can_manage_categories() then
    raise exception 'category management permission required' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('operation_id', o.id, 'kind', o.kind,
      'status', o.status, 'params', o.params, 'preview', o.preview, 'created_at', o.created_at,
      'applied_at', o.applied_at, 'reverted_by', o.reverted_by) order by o.created_at desc)
    from (select * from private.category_operations where actor_id = auth.uid()
          order by created_at desc limit least(greatest(coalesce(p_limit, 20), 1), 100)) o), '[]');
end;
$$;

revoke all on function private.category_move_recipe(uuid, uuid, uuid),
  private.category_log(uuid, uuid, uuid, text, jsonb, jsonb),
  private.category_execute(text, jsonb, uuid, uuid), private.category_dry_run(text, jsonb, uuid, uuid),
  private.category_summary(jsonb), private.category_request(text, jsonb, uuid),
  private.category_confirm(uuid, text), private.category_cancel(uuid), private.category_tree(),
  private.category_history(integer) from public, anon, authenticated;
grant execute on function private.category_request(text, jsonb, uuid), private.category_confirm(uuid, text),
  private.category_cancel(uuid), private.category_tree(), private.category_history(integer) to authenticated;

-- Data API entry points (invoker wrappers, as for save_recipe).
create function public.category_request(p_kind text, p_params jsonb, p_request_id uuid) returns jsonb
language sql security invoker set search_path = ''
as $$ select private.category_request(p_kind, p_params, p_request_id) $$;
create function public.category_confirm(p_operation uuid, p_preview_sha256 text) returns jsonb
language sql security invoker set search_path = ''
as $$ select private.category_confirm(p_operation, p_preview_sha256) $$;
create function public.category_cancel(p_operation uuid) returns jsonb
language sql security invoker set search_path = ''
as $$ select private.category_cancel(p_operation) $$;
create function public.category_tree() returns jsonb
language sql stable security invoker set search_path = ''
as $$ select private.category_tree() $$;
create function public.category_history(p_limit integer default 20) returns jsonb
language sql stable security invoker set search_path = ''
as $$ select private.category_history(p_limit) $$;
revoke all on function public.category_request(text, jsonb, uuid), public.category_confirm(uuid, text),
  public.category_cancel(uuid), public.category_tree(), public.category_history(integer)
  from public, anon, authenticated;
grant execute on function public.category_request(text, jsonb, uuid), public.category_confirm(uuid, text),
  public.category_cancel(uuid), public.category_tree(), public.category_history(integer) to authenticated;
