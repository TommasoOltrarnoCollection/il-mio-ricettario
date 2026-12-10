-- Ripristino della migrazione 20261210120000_recipe_lab (laboratorio privato).
-- Si ferma senza toccare nulla se il laboratorio contiene già dati:
-- in quel caso serve prima un backup verificato e una decisione di Tommaso.
-- Le ricette create nel laboratorio restano bozze in public.recipes.
begin;
do $$
begin
  if exists (select 1 from private.recipe_lab) or exists (select 1 from private.recipe_lab_trials)
     or exists (select 1 from private.recipe_lab_notes) or exists (select 1 from private.recipe_lab_photos)
     or exists (select 1 from storage.objects where bucket_id = 'recipe-lab-photos') then
    raise exception 'Il laboratorio contiene dati: ripristino annullato';
  end if;
end $$;
drop trigger recipe_lab_before_update on public.recipes;
drop trigger recipe_lab_after_update on public.recipes;
alter policy recipe_read on public.recipes
  using (status = 'published' or (select private.is_author(true)) or
    ((select private.is_author(false)) and created_by = (select auth.uid())));
drop policy recipe_lab_photo_read on storage.objects;
drop policy recipe_lab_photo_upload on storage.objects;
delete from storage.buckets where id = 'recipe-lab-photos';
drop function public.lab_create(jsonb, uuid), public.lab_adopt(uuid), public.lab_list(boolean),
  public.lab_set_state(uuid, text, text), public.lab_record_trial(uuid, jsonb, uuid),
  public.lab_add_note(uuid, text, uuid, uuid), public.lab_add_trial_photo(uuid, text, text, uuid),
  public.lab_history(uuid), public.lab_confirm(uuid, integer, text), public.lab_prepare(uuid, integer),
  public.lab_restore_revision(uuid, integer, integer, uuid), public.lab_photo_folder();
drop function private.lab_create(jsonb, uuid), private.lab_adopt(uuid), private.lab_list(boolean),
  private.lab_set_state(uuid, text, text), private.lab_record_trial(uuid, jsonb, uuid),
  private.lab_add_note(uuid, text, uuid, uuid), private.lab_add_trial_photo(uuid, text, text, uuid),
  private.lab_history(uuid), private.lab_confirm(uuid, integer, text), private.lab_prepare(uuid, integer),
  private.lab_restore_revision(uuid, integer, integer, uuid), private.lab_photo_folder(),
  private.lab_move(uuid, text, text, jsonb), private.lab_row(uuid), private.lab_require_owner(),
  private.recipe_lab_guard(), private.is_lab_recipe(uuid), private.is_lab_owner();
drop table private.recipe_lab_events, private.recipe_lab_photos, private.recipe_lab_notes,
  private.recipe_lab_trials, private.recipe_lab, private.recipe_lab_owners;
-- Con la CLI Supabase registrare poi il ripristino: supabase migration repair --status reverted 20261210120000
commit;
