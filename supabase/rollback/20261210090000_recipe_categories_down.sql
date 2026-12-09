-- Rollback of 20261210090000_recipe_categories. Run manually, in one transaction,
-- only after a verified backup. It refuses to run if a recipe is in a category
-- that did not exist before the migration: move those recipes first (with
-- category_request 'move_recipes' or 'revert'), then retry.
-- Nothing is deleted: categories, aliases, operations and audit are kept as
-- archived tables in the private schema.
begin;
do $$
declare v_missing text;
begin
  select string_agg(r.slug || ' → ' || r.category, ', ') into v_missing
  from public.recipes r
  where r.category_id not in (
    select (substr(h,1,8)||'-'||substr(h,9,4)||'-4'||substr(h,14,3)||'-8'||substr(h,18,3)||'-'||substr(h,21,12))::uuid
    from unnest(array['antipasti','zuppe-minestre','primi','secondi','contorni','pane-schiacciata','marinature','dessert']) s,
    lateral (select md5('recipe-category:' || s) h) x);
  if v_missing is not null then
    raise exception 'Rollback refused: recipes in new categories: %', v_missing;
  end if;
end $$;

drop trigger recipes_category_sync on public.recipes;
-- Restore the historical slug of each original category (renames included).
update public.recipes r set category = s.slug
from unnest(array['antipasti','zuppe-minestre','primi','secondi','contorni','pane-schiacciata','marinature','dessert']) s(slug),
  lateral (select md5('recipe-category:' || s.slug) h) x
where r.category_id = (substr(h,1,8)||'-'||substr(h,9,4)||'-4'||substr(h,14,3)||'-8'||substr(h,18,3)||'-'||substr(h,21,12))::uuid
  and r.category <> s.slug;
drop index public.recipes_category_id_idx;
alter table public.recipes drop column category_id;
alter table public.recipes add constraint recipes_category_check check (category in
  ('antipasti','zuppe-minestre','primi','secondi','contorni','pane-schiacciata','marinature','dessert'));

drop policy recipe_category_cover_read on storage.objects;
drop function public.category_request(text, jsonb, uuid), public.category_confirm(uuid, text),
  public.category_cancel(uuid), public.category_tree(), public.category_history(integer);
drop trigger recipe_categories_guard on public.recipe_categories;
drop trigger recipe_categories_slug_sync on public.recipe_categories;
drop policy category_read on public.recipe_categories;
drop policy category_alias_read on public.recipe_category_aliases;
revoke all on public.recipe_categories, public.recipe_category_aliases from anon, authenticated;
alter table public.recipe_category_aliases set schema private;
alter table private.recipe_category_aliases rename to archived_recipe_category_aliases_20261210;
alter table public.recipe_categories set schema private;
alter table private.recipe_categories rename to archived_recipe_categories_20261210;
alter table private.category_operations rename to archived_category_operations_20261210;
alter table private.category_audit rename to archived_category_audit_20261210;
drop function private.category_request(text, jsonb, uuid), private.category_confirm(uuid, text),
  private.category_cancel(uuid), private.category_tree(), private.category_history(integer),
  private.category_dry_run(text, jsonb, uuid, uuid), private.category_execute(text, jsonb, uuid, uuid),
  private.category_summary(jsonb), private.category_stable(jsonb),
  private.category_log(uuid, uuid, uuid, text, jsonb, jsonb), private.category_move_recipe(uuid, uuid, uuid),
  private.recipes_category_sync(), private.recipe_categories_slug_sync(), private.recipe_categories_guard(),
  private.category_row(uuid), private.category_path(uuid), private.category_height(uuid),
  private.category_subtree(uuid), private.category_depth(uuid), private.category_resolve(text),
  private.can_manage_categories(), private.category_is_public(uuid), private.category_max_depth();
alter table private.recipe_authors drop column can_manage_categories;
commit;
