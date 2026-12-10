\set ON_ERROR_STOP on
-- F3 laboratorio «Ricette da provare»: ciclo completo con dati sintetici.
-- Utente 1111: titolare del laboratorio (autore con pubblicazione).
-- Utente 2222: altro autore con pubblicazione, NON titolare del laboratorio.
begin;
insert into private.recipe_authors(user_id, can_publish) values
  ('11111111-1111-4111-8111-111111111111', true),
  ('22222222-2222-4222-8222-222222222222', true)
on conflict (user_id) do update set can_publish = true, enabled = true;
insert into private.recipe_lab_owners(user_id) values ('11111111-1111-4111-8111-111111111111');
insert into private.mcp_grants(connector, client_id, user_id) values
  ('antonino', '12345678-1000-4000-8000-0000000000a1', '11111111-1111-4111-8111-111111111111'),
  ('bring-connect', '12345678-1000-4000-8000-0000000000a2', '11111111-1111-4111-8111-111111111111'),
  ('antonino', '12345678-1000-4000-8000-0000000000a3', '22222222-2222-4222-8222-222222222222');

-- Nessun privilegio diretto sulle tabelle del laboratorio né funzioni per anon.
do $$
begin
  if has_table_privilege('anon', 'private.recipe_lab', 'select')
     or has_table_privilege('authenticated', 'private.recipe_lab_trials', 'select')
     or has_table_privilege('authenticated', 'private.recipe_lab_notes', 'select')
     or has_table_privilege('authenticated', 'private.recipe_lab_photos', 'select')
     or has_table_privilege('authenticated', 'private.recipe_lab_owners', 'select')
     or has_function_privilege('anon', 'public.lab_list(boolean)', 'execute')
     or has_function_privilege('anon', 'public.lab_create(jsonb,uuid)', 'execute')
     or has_function_privilege('anon', 'public.lab_history(uuid)', 'execute') then
    raise exception 'Unexpected lab privilege';
  end if;
  if (select public from storage.buckets where id = 'recipe-lab-photos') then
    raise exception 'Lab bucket is public';
  end if;
end $$;

-- Antonino (titolare) crea la ricetta sperimentale: niente foto né inglese.
set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
set local request.jwt.claims = '{"client_id":"12345678-1000-4000-8000-0000000000a1"}';
set local role authenticated;
select recipe_id as lab_id from public.lab_create(
  '{"slug":"torta-prova-sintetica","category":"dessert","base_yield":8,"yield_unit":"porzioni",
    "metadata":{"info_raw":"| Preparazione | 20 min |\n| Cottura | 40 min |\n| Tempo totale | 1 h |"},
    "it":{"title":"Torta di prova sintetica","description":"Prova","sections":[
      {"heading":"Preparazione","level":2,"raw":"## Preparazione\nMescola e cuoci a 170 °C per 40 minuti."},
      {"heading":"Consigli","level":2,"raw":"## Consigli\nLascia raffreddare."}]},
    "ingredients":[{"ordinal":0,"text_it":"Farina – 200 g","quantity":200,"unit":"g","scalable":true},
                   {"ordinal":1,"text_it":"Zucchero – 100 g","quantity":100,"unit":"g","scalable":true}]}'::jsonb,
  'aaaaaaaa-0000-4000-8000-000000000001') \gset
do $$
declare r record; again record;
begin
  select * into r from public.lab_list();
  if r.state <> 'da_provare' or r.revision <> 1 or r.trials <> 0 or r.title <> 'Torta di prova sintetica' then
    raise exception 'Wrong initial lab state %', row_to_json(r); end if;
  -- Ritentare la stessa creazione non crea doppioni.
  select * into again from public.lab_create(
    '{"slug":"torta-prova-sintetica","category":"dessert","base_yield":8,"yield_unit":"porzioni",
      "metadata":{"info_raw":"| Preparazione | 20 min |\n| Cottura | 40 min |\n| Tempo totale | 1 h |"},
      "it":{"title":"Torta di prova sintetica","description":"Prova","sections":[
        {"heading":"Preparazione","level":2,"raw":"## Preparazione\nMescola e cuoci a 170 °C per 40 minuti."},
        {"heading":"Consigli","level":2,"raw":"## Consigli\nLascia raffreddare."}]},
      "ingredients":[{"ordinal":0,"text_it":"Farina – 200 g","quantity":200,"unit":"g","scalable":true},
                     {"ordinal":1,"text_it":"Zucchero – 100 g","quantity":100,"unit":"g","scalable":true}]}'::jsonb,
    'aaaaaaaa-0000-4000-8000-000000000001');
  if again.recipe_id <> r.recipe_id or (select count(*) from public.lab_list(true)) <> 1 then
    raise exception 'Retry duplicated the lab recipe'; end if;
  if (select status from public.recipes where id = r.recipe_id) <> 'draft' then
    raise exception 'Lab recipe is not a draft'; end if;
end $$;
reset role;

-- Accessi negati: anon, altro autore (anche via Antonino), titolare via Bring.
set local request.jwt.claim.sub = '';
set local request.jwt.claims = '';
set local role anon;
do $$ begin
  if exists (select 1 from public.recipes where slug = 'torta-prova-sintetica')
     or exists (select 1 from public.recipe_texts where title = 'Torta di prova sintetica') then
    raise exception 'Anonymous user sees the lab draft'; end if;
end $$;
reset role;
set local request.jwt.claim.sub = '22222222-2222-4222-8222-222222222222';
set local request.jwt.claims = '{"client_id":"12345678-1000-4000-8000-0000000000a3"}';
set local role authenticated;
do $$ begin
  if exists (select 1 from public.recipes where slug = 'torta-prova-sintetica')
     or exists (select 1 from public.recipe_ingredients where text_it = 'Farina – 200 g') then
    raise exception 'Another publisher sees the lab draft'; end if;
  begin
    perform public.lab_list();
    raise exception 'Another publisher listed the lab';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.lab_history((select recipe_id from private.recipe_lab limit 1));
    raise exception 'Unreachable';
  exception when insufficient_privilege then null;  -- private schema itself is not granted
  end;
end $$;
reset role;
set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
set local request.jwt.claims = '{"client_id":"12345678-1000-4000-8000-0000000000a2"}';
set local role authenticated;
do $$ begin
  if exists (select 1 from public.recipes where slug = 'torta-prova-sintetica') then
    raise exception 'Bring client sees the lab draft'; end if;
  begin
    perform public.lab_list();
    raise exception 'Bring client listed the lab';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- Prima prova, ritentata due volte con lo stesso requestId.
set local request.jwt.claims = '{"client_id":"12345678-1000-4000-8000-0000000000a1"}';
set local role authenticated;
select trial_id as trial1 from public.lab_record_trial(:'lab_id',
  '{"tried_on":"2026-12-08","rating":3,"outcome":"Un po'' secca","quantities_used":"Farina 210 g",
    "actual_times":"45 min","actual_temperatures":"170 °C ventilato","problems":"Bordi scuri",
    "next_changes":"Ridurre a 160 °C"}', 'aaaaaaaa-0000-4000-8000-000000000002') \gset
do $$
declare r record; id uuid := (select recipe_id from public.lab_list());
begin
  select * into r from public.lab_record_trial(id, '{"rating":3}', 'aaaaaaaa-0000-4000-8000-000000000002');
  if r.trial_number <> 1 or r.recipe_revision <> 1 then raise exception 'Trial retry not idempotent'; end if;
  if (select state from public.lab_list()) <> 'in_sperimentazione' then
    raise exception 'First trial did not start experimentation'; end if;
  begin
    perform public.lab_record_trial(id, '{"rating":7}', gen_random_uuid());
    raise exception 'Rating outside 1-5 accepted';
  exception when check_violation then null;
  end;
  begin
    perform public.lab_record_trial(id, '{"public":true}', gen_random_uuid());
    raise exception 'Unknown trial field accepted';
  exception when invalid_parameter_value then null;
  end;
end $$;

-- Modifica sperimentale con lo strumento esistente: nuova revisione registrata.
select * from public.mcp_edit_recipe(:'lab_id', 1,
  '{"it":{"sections":[{"heading":"Preparazione","level":2,"raw":"## Preparazione\nMescola e cuoci a 160 °C per 45 minuti."}]}}',
  false, 'aaaaaaaa-0000-4000-8000-000000000003');
select * from public.lab_set_state(:'lab_id', 'da_riprovare', 'Temperatura da ridurre');
select trial_id as trial2 from public.lab_record_trial(:'lab_id',
  '{"tried_on":"2026-12-09","rating":5,"outcome":"Perfetta"}', 'aaaaaaaa-0000-4000-8000-000000000004') \gset
select * from public.lab_add_note(:'lab_id', 'Usare stampo da 24 cm', :'trial2', 'aaaaaaaa-0000-4000-8000-000000000005');
reset role;

-- Foto della prova: caricata nel bucket privato, nel percorso della prova.
select photo_folder as folder from private.recipe_authors where user_id = '11111111-1111-4111-8111-111111111111' \gset
set local role authenticated;
insert into storage.objects(bucket_id, name) values ('recipe-lab-photos',
  :'folder' || '/lab/' || :'lab_id' || '/' || :'trial2' || '/aaaaaaaa-0000-4000-8000-000000000006-0123456789abcdef0123.webp');
do $$ begin
  begin
    insert into storage.objects(bucket_id, name) values ('recipe-lab-photos', 'altro/lab/x.webp');
    raise exception 'Upload outside the owner folder accepted';
  exception when insufficient_privilege then null;
  end;
end $$;
select * from public.lab_add_trial_photo(:'trial2',
  :'folder' || '/lab/' || :'lab_id' || '/' || :'trial2' || '/aaaaaaaa-0000-4000-8000-000000000006-0123456789abcdef0123.webp',
  'Risultato reale', 'aaaaaaaa-0000-4000-8000-000000000006');
do $$
declare h jsonb := public.lab_history((select recipe_id from public.lab_list()));
begin
  if jsonb_array_length(h->'prove') <> 2 or (h->'prove'->1->>'recipe_revision')::int <> 2
     or (h->'prove'->0->>'recipe_revision')::int <> 1
     or jsonb_array_length(h->'note') <> 1 or jsonb_array_length(h->'foto_prove') <> 1
     or jsonb_array_length(h->'revisioni') <> 2
     or not exists (select 1 from jsonb_array_elements(h->'eventi') e
                    where e->>'event' = 'revisione' and (e->>'recipe_revision')::int = 2) then
    raise exception 'Incomplete history %', h; end if;
  if h::text like '%created_by%' or h::text like '%actor_id%' then
    raise exception 'History exposes account identifiers'; end if;
end $$;
reset role;

-- La foto di una prova non è leggibile da altri autori.
set local request.jwt.claim.sub = '22222222-2222-4222-8222-222222222222';
set local request.jwt.claims = '{"client_id":"12345678-1000-4000-8000-0000000000a3"}';
set local role authenticated;
do $$ begin
  if exists (select 1 from storage.objects where bucket_id = 'recipe-lab-photos') then
    raise exception 'Another author reads lab photos'; end if;
end $$;
reset role;

-- Pubblicazione prematura bloccata, anche con lo strumento pubblica_ricetta esistente.
set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
set local request.jwt.claims = '{"client_id":"12345678-1000-4000-8000-0000000000a1"}';
set local role authenticated;
do $$
declare id uuid := (select recipe_id from public.lab_list());
begin
  begin
    perform public.mcp_edit_recipe(id, 2, '{}', true, gen_random_uuid());
    raise exception 'Unprepared lab recipe published';
  exception when insufficient_privilege or invalid_parameter_value or raise_exception then
    if sqlerrm = 'Unprepared lab recipe published' then raise; end if;
  end;
  begin
    perform public.lab_confirm(id, 1);
    raise exception 'Stale confirmation accepted';
  exception when sqlstate 'PT409' then null;
  end;
end $$;
select * from public.lab_confirm(:'lab_id', 2, 'Riuscita alla seconda prova');
do $$
declare r record; id uuid := (select recipe_id from public.lab_list());
begin
  select * into r from public.lab_prepare(id, 2);
  if r.ready or r.state <> 'confermata' or not ('traduzione inglese mancante' = any(r.problems))
     or not ('fotografia approvata mancante' = any(r.problems))
     or not ('valori nutrizionali mancanti' = any(r.problems)) then
    raise exception 'Preparation checks missing: %', row_to_json(r); end if;
end $$;
reset role;

-- Antonino completa la scheda definitiva (traduzione, nutrizione, foto approvata).
insert into storage.objects(bucket_id, name) values ('recipe-photos', :'folder' || '/mcp/' || :'lab_id' || '/finale.webp');
set local role authenticated;
select * from public.mcp_edit_recipe(:'lab_id', 2, jsonb_build_object(
  'metadata', jsonb_build_object('nutrition_raw', '| Energia | 350 kcal (stima) |'),
  'en', '{"title":"Synthetic test cake","translation_state":"reviewed",
          "markdown":"## Method\nMix and bake at 160 °C for 45 minutes.",
          "sections":[{"heading":"Method","level":2,"raw":"## Method\nMix and bake at 160 °C for 45 minutes."}]}'::jsonb,
  'ingredients', '[{"ordinal":0,"text_it":"Farina – 200 g","text_en":"Flour – 200 g","quantity":200,"unit":"g","scalable":true},
                   {"ordinal":1,"text_it":"Zucchero – 100 g","text_en":"Sugar – 100 g","quantity":100,"unit":"g","scalable":true}]'::jsonb,
  'photos', jsonb_build_array(jsonb_build_object('object_path', :'folder' || '/mcp/' || :'lab_id' || '/finale.webp',
    'provenance','generated','alt_it','Torta','alt_en','Cake'))), false, 'aaaaaaaa-0000-4000-8000-000000000007');
do $$
declare r record; id uuid := (select recipe_id from public.lab_list());
begin
  if (select state from public.lab_list()) <> 'confermata' then raise exception 'Edit changed confirmed state'; end if;
  select * into r from public.lab_prepare(id, 3);
  if not r.ready or r.state <> 'pronta_pubblicazione' then raise exception 'Not ready: %', row_to_json(r); end if;
end $$;
-- Una modifica dopo la preparazione richiede di ripreparare.
select * from public.mcp_edit_recipe(:'lab_id', 3, '{"difficulty":2}', false, 'aaaaaaaa-0000-4000-8000-000000000008');
do $$
declare id uuid := (select recipe_id from public.lab_list());
begin
  if (select state from public.lab_list()) <> 'confermata' then raise exception 'Edit kept ready state'; end if;
  begin
    perform public.mcp_edit_recipe(id, 4, '{}', true, gen_random_uuid());
    raise exception 'Published after a post-preparation edit';
  exception when insufficient_privilege then null;
  end;
  perform public.lab_prepare(id, 4);
end $$;
-- Pubblicazione con lo strumento esistente, stesso identificativo.
select * from public.mcp_edit_recipe(:'lab_id', 4, '{}', true, 'aaaaaaaa-0000-4000-8000-000000000009');
do $$
declare h jsonb;
begin
  if exists (select 1 from public.lab_list()) then raise exception 'Published recipe still in active list'; end if;
  if (select state from public.lab_list(true)) <> 'pubblicata' then raise exception 'Lab state not published'; end if;
  h := public.lab_history((select recipe_id from public.lab_list(true)));
  if (h->'laboratorio'->>'published_revision')::int <> 5 or jsonb_array_length(h->'prove') <> 2 then
    raise exception 'History lost after publication'; end if;
  if (select count(*) from public.recipes where slug = 'torta-prova-sintetica') <> 1 then
    raise exception 'Duplicate recipe after publication'; end if;
  begin
    perform public.lab_record_trial((select recipe_id from public.lab_list(true)), '{}', gen_random_uuid());
    raise exception 'Trial accepted on a published recipe';
  exception when invalid_parameter_value then null;
  end;
end $$;
reset role;

-- Il pubblico vede la ricetta pubblicata, non le annotazioni né le foto delle prove.
set local request.jwt.claim.sub = '';
set local request.jwt.claims = '';
set local role anon;
do $$ begin
  if (select status from public.recipes where slug = 'torta-prova-sintetica') <> 'published' then
    raise exception 'Published recipe not public'; end if;
  if exists (select 1 from storage.objects where bucket_id = 'recipe-lab-photos') then
    raise exception 'Anonymous user reads lab photos'; end if;
end $$;
reset role;

-- Archiviazione, ripristino e controllo dei duplicati.
set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
set local request.jwt.claims = '{"client_id":"12345678-1000-4000-8000-0000000000a1"}';
set local role authenticated;
select recipe_id as lab2 from public.lab_create(
  '{"slug":"zuppa-prova-sintetica","category":"zuppe-minestre","it":{"title":"Zuppa di prova sintetica"},
    "ingredients":[{"ordinal":0,"text_it":"Acqua"}]}', 'aaaaaaaa-0000-4000-8000-000000000010') \gset
select * from public.mcp_edit_recipe(:'lab2', 1, '{"it":{"description":"Variante"}}', false, 'aaaaaaaa-0000-4000-8000-000000000011');
select * from public.lab_restore_revision(:'lab2', 1, 2, 'aaaaaaaa-0000-4000-8000-000000000012');
select * from public.lab_set_state(:'lab2', 'archiviata', 'Non convince');
do $$
declare id uuid := (select recipe_id from public.lab_list(true) where slug = 'zuppa-prova-sintetica');
begin
  if (select description from public.recipe_texts where recipe_id = id and locale = 'it') <> '' then
    raise exception 'Revision restore failed'; end if;
  if exists (select 1 from public.lab_list() where recipe_id = id) then
    raise exception 'Archived recipe in active list'; end if;
  begin
    perform public.lab_record_trial(id, '{}', gen_random_uuid());
    raise exception 'Trial on archived recipe';
  exception when invalid_parameter_value then null;
  end;
  perform public.lab_set_state(id, 'ripristina');
  if (select state from public.lab_list() where recipe_id = id) <> 'da_provare' then
    raise exception 'Restore did not return to the previous state'; end if;
  begin
    perform public.lab_create('{"slug":"zuppa-doppia","category":"zuppe-minestre",
      "it":{"title":"Zuppa di prova sintetica"},"ingredients":[{"ordinal":0,"text_it":"Acqua"}]}', gen_random_uuid());
    raise exception 'Duplicate title accepted';
  exception when unique_violation then null;
  end;
end $$;
reset role;
rollback;
