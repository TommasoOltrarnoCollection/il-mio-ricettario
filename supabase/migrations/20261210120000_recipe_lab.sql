-- F3 · Laboratorio privato «Ricette da provare».
--
-- Le ricette sperimentali restano righe di public.recipes in stato 'draft':
-- testi, ingredienti, revisioni (private.recipe_versions) e idempotenza
-- (private.recipe_requests) sono quelli già esistenti. Questa migrazione
-- aggiunge solo lo stato editoriale del laboratorio, il diario delle prove,
-- le note e le foto private, e due vincoli:
--   1. una ricetta del laboratorio è visibile solo al titolare del laboratorio;
--   2. una ricetta del laboratorio si pubblica solo dallo stato
--      'pronta_pubblicazione' e sulla revisione preparata.
-- Non dipende dall'elenco delle categorie (F2) né dalle foto pubbliche.

create table private.recipe_lab_owners (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
alter table private.recipe_lab_owners enable row level security;
revoke all on private.recipe_lab_owners from public, anon, authenticated;

-- Titolare del laboratorio: autore con diritto di pubblicazione (che già
-- limita i client MCP ai connettori del Ricettario) e iscritto tra i titolari.
create function private.is_lab_owner() returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_author(true) and exists (
    select 1 from private.recipe_lab_owners o
    where o.user_id = (select auth.uid()) and o.enabled)
$$;
revoke all on function private.is_lab_owner() from public, anon, authenticated;
grant execute on function private.is_lab_owner() to anon, authenticated;

create table private.recipe_lab (
  recipe_id uuid primary key references public.recipes(id) on delete restrict,
  state text not null default 'da_provare' check (state in (
    'da_provare','in_sperimentazione','da_revisionare','da_riprovare',
    'confermata','pronta_pubblicazione','pubblicata','archiviata')),
  state_before_archive text,
  confirmed_revision integer check (confirmed_revision > 0),
  ready_revision integer check (ready_revision > 0),
  published_revision integer check (published_revision > 0),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  published_at timestamptz,
  check ((state = 'archiviata') = (archived_at is not null)),
  check (state <> 'pronta_pubblicazione' or ready_revision is not null),
  check (state <> 'pubblicata' or published_revision is not null)
);
create index recipe_lab_state_idx on private.recipe_lab(state);

create table private.recipe_lab_trials (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references private.recipe_lab(recipe_id) on delete restrict,
  recipe_revision integer not null check (recipe_revision > 0),
  trial_number integer not null check (trial_number > 0),
  tried_on date not null,
  rating smallint check (rating between 1 and 5),
  outcome text not null default '' check (length(outcome) <= 10000),
  ingredient_changes text not null default '' check (length(ingredient_changes) <= 10000),
  quantities_used text not null default '' check (length(quantities_used) <= 10000),
  actual_times text not null default '' check (length(actual_times) <= 4000),
  actual_temperatures text not null default '' check (length(actual_temperatures) <= 4000),
  problems text not null default '' check (length(problems) <= 10000),
  next_changes text not null default '' check (length(next_changes) <= 10000),
  created_by uuid not null references auth.users(id),
  request_id uuid not null,
  created_at timestamptz not null default now(),
  unique (recipe_id, trial_number),
  unique (created_by, request_id),
  foreign key (recipe_id, recipe_revision) references private.recipe_versions(recipe_id, revision)
);

create table private.recipe_lab_notes (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references private.recipe_lab(recipe_id) on delete restrict,
  recipe_revision integer not null check (recipe_revision > 0),
  trial_id uuid references private.recipe_lab_trials(id) on delete restrict,
  body text not null check (length(btrim(body)) between 1 and 10000),
  created_by uuid not null references auth.users(id),
  request_id uuid not null,
  created_at timestamptz not null default now(),
  unique (created_by, request_id)
);

create table private.recipe_lab_photos (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references private.recipe_lab(recipe_id) on delete restrict,
  trial_id uuid not null references private.recipe_lab_trials(id) on delete restrict,
  object_path text not null unique
    check (object_path ~ '^[0-9a-f-]{36}/lab/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}-[0-9a-f]{20}\.(jpg|png|webp|avif)$'),
  caption text not null default '' check (length(caption) <= 500),
  created_by uuid not null references auth.users(id),
  request_id uuid not null,
  created_at timestamptz not null default now(),
  unique (created_by, request_id)
);

-- Registro di ogni passaggio di stato e di ogni nuova revisione.
-- uuid rather than identity: a data-only restore does not carry sequence state.
create table private.recipe_lab_events (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references private.recipe_lab(recipe_id) on delete restrict,
  recipe_revision integer not null,
  event text not null check (event in ('creata','revisione','stato','prova','nota','foto','ripristino')),
  from_state text,
  to_state text,
  detail jsonb not null default '{}'::jsonb,
  actor_id uuid,
  -- clock_timestamp keeps several events of one transaction in order.
  recorded_at timestamptz not null default clock_timestamp()
);
create index recipe_lab_events_recipe_idx on private.recipe_lab_events(recipe_id, recorded_at);

alter table private.recipe_lab enable row level security;
alter table private.recipe_lab_trials enable row level security;
alter table private.recipe_lab_notes enable row level security;
alter table private.recipe_lab_photos enable row level security;
alter table private.recipe_lab_events enable row level security;
revoke all on private.recipe_lab, private.recipe_lab_trials, private.recipe_lab_notes,
  private.recipe_lab_photos, private.recipe_lab_events from public, anon, authenticated;

create function private.is_lab_recipe(p_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from private.recipe_lab l where l.recipe_id = p_id) $$;
revoke all on function private.is_lab_recipe(uuid) from public, anon, authenticated;
grant execute on function private.is_lab_recipe(uuid) to anon, authenticated;

-- Le bozze del laboratorio non sono visibili agli altri autori.
alter policy recipe_read on public.recipes
  using (status = 'published' or (
    ((select private.is_author(true)) or
      ((select private.is_author(false)) and created_by = (select auth.uid())))
    and (not private.is_lab_recipe(id) or (select private.is_lab_owner()))));

-- Pubblicazione solo dalla revisione preparata; dopo la pubblicazione la
-- ricetta esce dall'elenco attivo. Ogni nuova revisione viene registrata.
create function private.recipe_lab_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v_lab private.recipe_lab%rowtype;
begin
  select * into v_lab from private.recipe_lab where recipe_id = new.id for update;
  if not found then return new; end if;
  if tg_when = 'BEFORE' then
    if new.status = 'published' and old.status <> 'published' and
       (v_lab.state <> 'pronta_pubblicazione' or v_lab.ready_revision is distinct from old.revision) then
      raise exception 'lab recipe must be prepared for publication on its current revision'
        using errcode = '42501';
    end if;
    if new.status = 'draft' and v_lab.state in ('pubblicata') then
      raise exception 'published lab recipe cannot return to draft' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.revision <> old.revision then
    insert into private.recipe_lab_events(recipe_id, recipe_revision, event, from_state, to_state, detail, actor_id)
    values (new.id, new.revision, 'revisione', v_lab.state, v_lab.state,
      jsonb_build_object('previous_revision', old.revision, 'status', new.status), auth.uid());
  end if;
  if new.status = 'published' and old.status <> 'published' then
    update private.recipe_lab set state = 'pubblicata', published_revision = new.revision,
      published_at = now(), updated_at = now()
    where recipe_id = new.id;
    insert into private.recipe_lab_events(recipe_id, recipe_revision, event, from_state, to_state, actor_id)
    values (new.id, new.revision, 'stato', v_lab.state, 'pubblicata', auth.uid());
  elsif v_lab.state = 'pronta_pubblicazione' and new.revision <> old.revision then
    -- Una modifica dopo la preparazione richiede una nuova verifica.
    update private.recipe_lab set state = 'confermata', ready_revision = null, updated_at = now()
    where recipe_id = new.id;
    insert into private.recipe_lab_events(recipe_id, recipe_revision, event, from_state, to_state, detail, actor_id)
    values (new.id, new.revision, 'stato', 'pronta_pubblicazione', 'confermata',
      '{"motivo":"modifica dopo la preparazione"}', auth.uid());
  end if;
  return new;
end;
$$;
revoke all on function private.recipe_lab_guard() from public, anon, authenticated;
create trigger recipe_lab_before_update before update on public.recipes
  for each row execute function private.recipe_lab_guard();
create trigger recipe_lab_after_update after update on public.recipes
  for each row execute function private.recipe_lab_guard();

create function private.lab_require_owner() returns uuid
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_lab_owner() then
    raise exception 'lab owner permission required' using errcode = '42501';
  end if;
  return auth.uid();
end;
$$;
revoke all on function private.lab_require_owner() from public, anon, authenticated;

create function private.lab_row(p_id uuid) returns private.recipe_lab
language plpgsql security definer set search_path = ''
as $$
declare v_lab private.recipe_lab%rowtype;
begin
  perform private.lab_require_owner();
  select * into v_lab from private.recipe_lab where recipe_id = p_id for update;
  if not found then raise exception 'lab recipe not found' using errcode = 'P0002'; end if;
  return v_lab;
end;
$$;
revoke all on function private.lab_row(uuid) from public, anon, authenticated;

create function private.lab_move(p_id uuid, p_from text, p_to text, p_detail jsonb default '{}'::jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update private.recipe_lab set state = p_to, updated_at = now(),
    state_before_archive = case when p_to = 'archiviata' then p_from else state_before_archive end,
    archived_at = case when p_to = 'archiviata' then now() else null end,
    confirmed_revision = case when p_to in ('da_riprovare','in_sperimentazione','da_revisionare')
      then null else confirmed_revision end,
    ready_revision = case when p_to = 'pronta_pubblicazione' then ready_revision else null end
  where recipe_id = p_id;
  insert into private.recipe_lab_events(recipe_id, recipe_revision, event, from_state, to_state, detail, actor_id)
  values (p_id, (select revision from public.recipes where id = p_id), 'stato', p_from, p_to,
    coalesce(p_detail, '{}'::jsonb), auth.uid());
end;
$$;
revoke all on function private.lab_move(uuid,text,text,jsonb) from public, anon, authenticated;

-- Crea la ricetta sperimentale con lo stesso salvataggio delle bozze.
create function private.lab_create(p_document jsonb, p_request_id uuid)
returns table(recipe_id uuid, revision integer, state text)
language plpgsql security definer set search_path = ''
as $$
declare v_actor uuid := private.lab_require_owner(); v_saved record;
begin
  if p_document ? 'id' then
    raise exception 'new lab recipe must not have an id' using errcode = '22023'; end if;
  select * into v_saved from private.save_recipe(p_document, null, false, p_request_id);
  if v_saved.saved_status <> 'draft' then
    raise exception 'lab recipe must start as a draft' using errcode = '22023'; end if;
  insert into private.recipe_lab(recipe_id, created_by) values (v_saved.saved_id, v_actor)
  on conflict on constraint recipe_lab_pkey do nothing;
  if found then
    insert into private.recipe_lab_events(recipe_id, recipe_revision, event, to_state, actor_id)
    values (v_saved.saved_id, v_saved.saved_revision, 'creata', 'da_provare', v_actor);
  end if;
  return query select l.recipe_id, r.revision, l.state
    from private.recipe_lab l join public.recipes r on r.id = l.recipe_id
    where l.recipe_id = v_saved.saved_id;
end;
$$;

-- Porta in laboratorio una bozza esistente (non pubblicata), senza copiarla.
create function private.lab_adopt(p_id uuid)
returns table(recipe_id uuid, revision integer, state text)
language plpgsql security definer set search_path = ''
as $$
declare v_actor uuid := private.lab_require_owner(); v_recipe public.recipes%rowtype;
begin
  select * into v_recipe from public.recipes where id = p_id;
  if not found then raise exception 'recipe not found' using errcode = 'P0002'; end if;
  if v_recipe.status <> 'draft' then
    raise exception 'only drafts can enter the lab' using errcode = '22023'; end if;
  insert into private.recipe_lab(recipe_id, created_by) values (p_id, v_actor)
  on conflict on constraint recipe_lab_pkey do nothing;
  if found then
    insert into private.recipe_lab_events(recipe_id, recipe_revision, event, to_state, detail, actor_id)
    values (p_id, v_recipe.revision, 'creata', 'da_provare', '{"origine":"bozza esistente"}', v_actor);
  end if;
  return query select l.recipe_id, v_recipe.revision, l.state from private.recipe_lab l where l.recipe_id = p_id;
end;
$$;

create function private.lab_list(p_include_closed boolean default false)
returns table(recipe_id uuid, slug text, title text, category text, state text, revision integer,
  trials integer, last_tried_on date, last_rating smallint, best_rating smallint,
  has_photo boolean, updated_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.lab_require_owner();
  return query
    select l.recipe_id, r.slug, t.title, r.category, l.state, r.revision,
      (select count(*)::integer from private.recipe_lab_trials x where x.recipe_id = l.recipe_id),
      (select max(x.tried_on) from private.recipe_lab_trials x where x.recipe_id = l.recipe_id),
      (select x.rating from private.recipe_lab_trials x where x.recipe_id = l.recipe_id
         order by x.trial_number desc limit 1),
      (select max(x.rating) from private.recipe_lab_trials x where x.recipe_id = l.recipe_id),
      exists (select 1 from public.recipe_photos p where p.recipe_id = l.recipe_id),
      greatest(l.updated_at, r.updated_at)
    from private.recipe_lab l
    join public.recipes r on r.id = l.recipe_id
    left join public.recipe_texts t on t.recipe_id = l.recipe_id and t.locale = 'it'
    where p_include_closed or l.state not in ('pubblicata','archiviata')
    order by greatest(l.updated_at, r.updated_at) desc;
end;
$$;

-- Passaggi manuali tra gli stati di lavoro. Conferma, preparazione e
-- pubblicazione hanno funzioni dedicate con i loro controlli.
create function private.lab_set_state(p_id uuid, p_state text, p_reason text default null)
returns table(recipe_id uuid, state text)
language plpgsql security definer set search_path = ''
as $$
declare v_lab private.recipe_lab := private.lab_row(p_id); v_target text := p_state;
begin
  if p_state = 'ripristina' then
    if v_lab.state <> 'archiviata' then
      raise exception 'only archived lab recipes can be restored' using errcode = '22023'; end if;
    v_target := coalesce(nullif(v_lab.state_before_archive, 'pronta_pubblicazione'), 'da_provare');
    if v_target = 'confermata' then v_target := 'da_revisionare'; end if;
  elsif v_lab.state = 'pubblicata' then
    raise exception 'published lab recipe is closed' using errcode = '22023';
  elsif v_lab.state = 'archiviata' then
    raise exception 'restore the archived recipe first' using errcode = '22023';
  elsif p_state not in ('in_sperimentazione','da_revisionare','da_riprovare','archiviata') then
    raise exception 'state not allowed here' using errcode = '22023';
  elsif p_state = v_lab.state then
    return query select p_id, v_lab.state; return;
  end if;
  perform private.lab_move(p_id, v_lab.state, v_target,
    case when nullif(btrim(p_reason), '') is null then '{}'::jsonb
      else jsonb_build_object('motivo', left(p_reason, 2000)) end);
  return query select p_id, v_target;
end;
$$;

create function private.lab_record_trial(p_id uuid, p_trial jsonb, p_request_id uuid)
returns table(trial_id uuid, trial_number integer, recipe_revision integer, state text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := private.lab_require_owner();
  v_lab private.recipe_lab; v_existing private.recipe_lab_trials%rowtype;
  v_revision integer; v_number integer; v_id uuid; v_target text;
begin
  if p_request_id is null or jsonb_typeof(p_trial) is distinct from 'object' then
    raise exception 'invalid trial' using errcode = '22023'; end if;
  select * into v_existing from private.recipe_lab_trials t
    where t.created_by = v_actor and t.request_id = p_request_id;
  if found then
    if v_existing.recipe_id <> p_id then
      raise exception 'idempotency key reused' using errcode = '22023'; end if;
    return query select v_existing.id, v_existing.trial_number, v_existing.recipe_revision,
      (select l.state from private.recipe_lab l where l.recipe_id = p_id);
    return;
  end if;
  v_lab := private.lab_row(p_id);
  if v_lab.state in ('pubblicata','archiviata') then
    raise exception 'lab recipe is closed' using errcode = '22023'; end if;
  if (p_trial - array['tried_on','rating','outcome','ingredient_changes','quantities_used',
      'actual_times','actual_temperatures','problems','next_changes','recipe_revision']) <> '{}'::jsonb then
    raise exception 'unsupported trial field' using errcode = '22023'; end if;
  select r.revision into v_revision from public.recipes r where r.id = p_id;
  -- Una prova si riferisce di norma all'ultima revisione; si può indicare
  -- una revisione precedente esistente.
  v_revision := coalesce((p_trial->>'recipe_revision')::integer, v_revision);
  select coalesce(max(t.trial_number), 0) + 1 into v_number
    from private.recipe_lab_trials t where t.recipe_id = p_id;
  insert into private.recipe_lab_trials(recipe_id, recipe_revision, trial_number, tried_on, rating,
    outcome, ingredient_changes, quantities_used, actual_times, actual_temperatures, problems,
    next_changes, created_by, request_id)
  values (p_id, v_revision, v_number,
    coalesce((p_trial->>'tried_on')::date, (now() at time zone 'Europe/Rome')::date),
    (p_trial->>'rating')::smallint,
    coalesce(p_trial->>'outcome',''), coalesce(p_trial->>'ingredient_changes',''),
    coalesce(p_trial->>'quantities_used',''), coalesce(p_trial->>'actual_times',''),
    coalesce(p_trial->>'actual_temperatures',''), coalesce(p_trial->>'problems',''),
    coalesce(p_trial->>'next_changes',''), v_actor, p_request_id)
  returning id into v_id;
  insert into private.recipe_lab_events(recipe_id, recipe_revision, event, detail, actor_id)
  values (p_id, v_revision, 'prova', jsonb_build_object('trial_id', v_id, 'trial_number', v_number,
    'rating', p_trial->'rating'), v_actor);
  v_target := v_lab.state;
  if v_lab.state in ('da_provare','da_riprovare','da_revisionare') then
    v_target := 'in_sperimentazione';
    perform private.lab_move(p_id, v_lab.state, v_target, jsonb_build_object('trial_number', v_number));
  end if;
  return query select v_id, v_number, v_revision, v_target;
end;
$$;

create function private.lab_add_note(p_id uuid, p_body text, p_trial_id uuid, p_request_id uuid)
returns table(note_id uuid, recipe_revision integer)
language plpgsql security definer set search_path = ''
as $$
declare v_actor uuid := private.lab_require_owner(); v_note private.recipe_lab_notes%rowtype;
  v_lab private.recipe_lab; v_revision integer;
begin
  if p_request_id is null then raise exception 'idempotency key required' using errcode = '22023'; end if;
  select * into v_note from private.recipe_lab_notes n where n.created_by = v_actor and n.request_id = p_request_id;
  if found then
    if v_note.recipe_id <> p_id then raise exception 'idempotency key reused' using errcode = '22023'; end if;
    return query select v_note.id, v_note.recipe_revision; return;
  end if;
  v_lab := private.lab_row(p_id);
  if p_trial_id is not null and not exists (select 1 from private.recipe_lab_trials t
      where t.id = p_trial_id and t.recipe_id = p_id) then
    raise exception 'trial not found for recipe' using errcode = 'P0002'; end if;
  select r.revision into v_revision from public.recipes r where r.id = p_id;
  insert into private.recipe_lab_notes(recipe_id, recipe_revision, trial_id, body, created_by, request_id)
  values (p_id, v_revision, p_trial_id, p_body, v_actor, p_request_id) returning * into v_note;
  insert into private.recipe_lab_events(recipe_id, recipe_revision, event, detail, actor_id)
  values (p_id, v_revision, 'nota', jsonb_build_object('note_id', v_note.id, 'trial_id', p_trial_id), v_actor);
  return query select v_note.id, v_revision;
end;
$$;

create function private.lab_photo_folder() returns uuid
language sql stable security definer set search_path = ''
as $$
  select a.photo_folder from private.recipe_authors a
  where a.user_id = (select auth.uid()) and (select private.is_lab_owner())
$$;
revoke all on function private.lab_photo_folder() from public, anon, authenticated;
grant execute on function private.lab_photo_folder() to authenticated;

create function private.lab_add_trial_photo(p_trial_id uuid, p_object_path text, p_caption text, p_request_id uuid)
returns table(photo_id uuid, object_path text)
language plpgsql security definer set search_path = ''
as $$
declare v_actor uuid := private.lab_require_owner(); v_trial private.recipe_lab_trials%rowtype;
  v_photo private.recipe_lab_photos%rowtype; v_lab private.recipe_lab;
begin
  select * into v_photo from private.recipe_lab_photos p where p.created_by = v_actor and p.request_id = p_request_id;
  if found then return query select v_photo.id, v_photo.object_path; return; end if;
  select * into v_trial from private.recipe_lab_trials t where t.id = p_trial_id;
  if not found then raise exception 'trial not found' using errcode = 'P0002'; end if;
  v_lab := private.lab_row(v_trial.recipe_id);
  if split_part(p_object_path, '/', 1) is distinct from private.lab_photo_folder()::text
     or split_part(p_object_path, '/', 3) is distinct from v_trial.recipe_id::text
     or split_part(p_object_path, '/', 4) is distinct from v_trial.id::text then
    raise exception 'photo path does not match the trial' using errcode = '42501'; end if;
  if not exists (select 1 from storage.objects o
      where o.bucket_id = 'recipe-lab-photos' and o.name = p_object_path) then
    raise exception 'photo was not uploaded' using errcode = 'P0002'; end if;
  insert into private.recipe_lab_photos(recipe_id, trial_id, object_path, caption, created_by, request_id)
  values (v_trial.recipe_id, v_trial.id, p_object_path, coalesce(p_caption, ''), v_actor, p_request_id)
  returning * into v_photo;
  insert into private.recipe_lab_events(recipe_id, recipe_revision, event, detail, actor_id)
  values (v_trial.recipe_id, v_trial.recipe_revision, 'foto',
    jsonb_build_object('photo_id', v_photo.id, 'trial_id', v_trial.id), v_actor);
  return query select v_photo.id, v_photo.object_path;
end;
$$;

create function private.lab_history(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_lab private.recipe_lab%rowtype;
begin
  perform private.lab_require_owner();
  select * into v_lab from private.recipe_lab where recipe_id = p_id;
  if not found then raise exception 'lab recipe not found' using errcode = 'P0002'; end if;
  return jsonb_build_object(
    'laboratorio', to_jsonb(v_lab) - 'created_by',
    'revisione_attuale', (select revision from public.recipes where id = p_id),
    'prove', coalesce((select jsonb_agg(to_jsonb(t) - array['created_by','request_id'] order by t.trial_number)
      from private.recipe_lab_trials t where t.recipe_id = p_id), '[]'::jsonb),
    'note', coalesce((select jsonb_agg(to_jsonb(n) - array['created_by','request_id'] order by n.created_at)
      from private.recipe_lab_notes n where n.recipe_id = p_id), '[]'::jsonb),
    'foto_prove', coalesce((select jsonb_agg(to_jsonb(f) - array['created_by','request_id'] order by f.created_at)
      from private.recipe_lab_photos f where f.recipe_id = p_id), '[]'::jsonb),
    'eventi', coalesce((select jsonb_agg(to_jsonb(e) - 'actor_id' order by e.recorded_at, e.id)
      from private.recipe_lab_events e where e.recipe_id = p_id), '[]'::jsonb),
    'revisioni', coalesce((select jsonb_agg(jsonb_build_object('revision', v.revision, 'recorded_at', v.recorded_at)
      order by v.revision) from private.recipe_versions v where v.recipe_id = p_id), '[]'::jsonb));
end;
$$;

-- Conferma: fissa l'ultima revisione sperimentata come base della versione definitiva.
create function private.lab_confirm(p_id uuid, p_expected_revision integer, p_note text default null)
returns table(recipe_id uuid, confirmed_revision integer, state text)
language plpgsql security definer set search_path = ''
as $$
declare v_lab private.recipe_lab := private.lab_row(p_id); v_revision integer;
begin
  if v_lab.state not in ('in_sperimentazione','da_revisionare','confermata') then
    raise exception 'recipe cannot be confirmed from this state' using errcode = '22023'; end if;
  if not exists (select 1 from private.recipe_lab_trials t where t.recipe_id = p_id) then
    raise exception 'record at least one trial before confirming' using errcode = '22023'; end if;
  select r.revision into v_revision from public.recipes r where r.id = p_id;
  if v_revision is distinct from p_expected_revision then
    raise exception 'revision conflict' using errcode = 'PT409'; end if;
  if v_lab.state <> 'confermata' then
    perform private.lab_move(p_id, v_lab.state, 'confermata',
      jsonb_build_object('revisione_confermata', v_revision, 'nota', left(coalesce(p_note, ''), 2000)));
  end if;
  update private.recipe_lab set confirmed_revision = v_revision where private.recipe_lab.recipe_id = p_id;
  return query select p_id, v_revision, 'confermata'::text;
end;
$$;

-- Controlli editoriali prima della pubblicazione. Se tutto è in ordine,
-- la revisione corrente diventa la sola pubblicabile.
create function private.lab_prepare(p_id uuid, p_expected_revision integer)
returns table(recipe_id uuid, revision integer, state text, ready boolean, problems text[])
language plpgsql security definer set search_path = ''
as $$
declare
  v_lab private.recipe_lab := private.lab_row(p_id);
  v_recipe public.recipes%rowtype; v_it public.recipe_texts%rowtype; v_en public.recipe_texts%rowtype;
  v_problems text[] := '{}';
begin
  if v_lab.state not in ('confermata','pronta_pubblicazione') then
    raise exception 'confirm the recipe before preparing it' using errcode = '22023'; end if;
  select * into v_recipe from public.recipes r where r.id = p_id;
  if v_recipe.revision is distinct from p_expected_revision then
    raise exception 'revision conflict' using errcode = 'PT409'; end if;
  select * into v_it from public.recipe_texts t where t.recipe_id = p_id and t.locale = 'it';
  select * into v_en from public.recipe_texts t where t.recipe_id = p_id and t.locale = 'en';
  if v_en.recipe_id is null then v_problems := array_append(v_problems, 'traduzione inglese mancante'::text); end if;
  if v_en.recipe_id is not null and v_en.translation_state <> 'reviewed' then
    v_problems := array_append(v_problems, 'traduzione inglese non revisionata'::text); end if;
  if v_en.recipe_id is not null and length(btrim(coalesce(v_en.translated_markdown, ''))) < 30 then
    v_problems := array_append(v_problems, 'testo inglese completo mancante'::text); end if;
  if not private.has_cooking_method(jsonb_build_object('sections', v_it.sections), null) then
    v_problems := array_append(v_problems, 'procedimento italiano mancante'::text); end if;
  if v_en.recipe_id is not null and not private.has_cooking_method(
      jsonb_build_object('sections', v_en.sections), v_en.translated_markdown) then
    v_problems := array_append(v_problems, 'procedimento inglese mancante'::text); end if;
  if exists (select 1 from public.recipe_ingredients i where i.recipe_id = p_id
      and (i.text_en !~ '[^[:space:]]' or (i.group_it ~ '[^[:space:]]' and i.group_en !~ '[^[:space:]]'))) then
    v_problems := array_append(v_problems, 'ingredienti senza traduzione inglese'::text); end if;
  if v_recipe.base_yield is null then v_problems := array_append(v_problems, 'porzioni o resa mancanti'::text); end if;
  if nullif(btrim(v_recipe.metadata->>'nutrition_raw'), '') is null then
    v_problems := array_append(v_problems, 'valori nutrizionali mancanti'::text); end if;
  if not exists (select 1 from public.recipe_photos p where p.recipe_id = p_id) then
    v_problems := array_append(v_problems, 'fotografia approvata mancante'::text); end if;
  if exists (select 1 from public.recipe_photos p where p.recipe_id = p_id
      and (p.alt_it !~ '[^[:space:]]' or p.alt_en !~ '[^[:space:]]')) then
    v_problems := array_append(v_problems, 'testi alternativi della foto mancanti'::text); end if;
  if exists (select 1 from public.recipe_links k where k.recipe_id = p_id and k.target_recipe_id is not null
      and not exists (select 1 from public.recipes x where x.id = k.target_recipe_id and x.status = 'published')) then
    v_problems := array_append(v_problems, 'collegamenti a ricette non pubblicate'::text); end if;
  if cardinality(v_problems) = 0 then
    if v_lab.state <> 'pronta_pubblicazione' then
      update private.recipe_lab set ready_revision = v_recipe.revision where private.recipe_lab.recipe_id = p_id;
      perform private.lab_move(p_id, v_lab.state, 'pronta_pubblicazione',
        jsonb_build_object('revisione_pronta', v_recipe.revision));
    end if;
    update private.recipe_lab set ready_revision = v_recipe.revision where private.recipe_lab.recipe_id = p_id;
    return query select p_id, v_recipe.revision, 'pronta_pubblicazione'::text, true, v_problems;
  else
    return query select p_id, v_recipe.revision, v_lab.state, false, v_problems;
  end if;
end;
$$;

-- Ripristino: salva come nuova revisione il contenuto di una revisione precedente.
create function private.lab_restore_revision(p_id uuid, p_revision integer, p_expected_revision integer, p_request_id uuid)
returns table(recipe_id uuid, revision integer)
language plpgsql security definer set search_path = ''
as $$
declare v_lab private.recipe_lab := private.lab_row(p_id); v_snapshot jsonb; v_saved record;
begin
  if v_lab.state in ('pubblicata','archiviata') then
    raise exception 'lab recipe is closed' using errcode = '22023'; end if;
  select v.snapshot into v_snapshot from private.recipe_versions v
    where v.recipe_id = p_id and v.revision = p_revision;
  if not found then raise exception 'revision not found' using errcode = 'P0002'; end if;
  select * into v_saved from private.save_recipe(v_snapshot || jsonb_build_object('id', p_id),
    p_expected_revision, false, p_request_id);
  insert into private.recipe_lab_events(recipe_id, recipe_revision, event, detail, actor_id)
  values (p_id, v_saved.saved_revision, 'ripristino', jsonb_build_object('da_revisione', p_revision), auth.uid());
  return query select p_id, v_saved.saved_revision;
end;
$$;

-- Funzioni esposte all'API: wrapper senza privilegi, come per save_recipe.
do $do$
declare f record;
begin
  for f in select * from (values
    ('lab_create', 'p_document jsonb, p_request_id uuid', 'p_document, p_request_id',
      'table(recipe_id uuid, revision integer, state text)'),
    ('lab_adopt', 'p_id uuid', 'p_id', 'table(recipe_id uuid, revision integer, state text)'),
    ('lab_list', 'p_include_closed boolean default false', 'p_include_closed',
      'table(recipe_id uuid, slug text, title text, category text, state text, revision integer, trials integer, last_tried_on date, last_rating smallint, best_rating smallint, has_photo boolean, updated_at timestamptz)'),
    ('lab_set_state', 'p_id uuid, p_state text, p_reason text default null', 'p_id, p_state, p_reason',
      'table(recipe_id uuid, state text)'),
    ('lab_record_trial', 'p_id uuid, p_trial jsonb, p_request_id uuid', 'p_id, p_trial, p_request_id',
      'table(trial_id uuid, trial_number integer, recipe_revision integer, state text)'),
    ('lab_add_note', 'p_id uuid, p_body text, p_trial_id uuid, p_request_id uuid', 'p_id, p_body, p_trial_id, p_request_id',
      'table(note_id uuid, recipe_revision integer)'),
    ('lab_add_trial_photo', 'p_trial_id uuid, p_object_path text, p_caption text, p_request_id uuid',
      'p_trial_id, p_object_path, p_caption, p_request_id', 'table(photo_id uuid, object_path text)'),
    ('lab_history', 'p_id uuid', 'p_id', 'jsonb'),
    ('lab_confirm', 'p_id uuid, p_expected_revision integer, p_note text default null',
      'p_id, p_expected_revision, p_note', 'table(recipe_id uuid, confirmed_revision integer, state text)'),
    ('lab_prepare', 'p_id uuid, p_expected_revision integer', 'p_id, p_expected_revision',
      'table(recipe_id uuid, revision integer, state text, ready boolean, problems text[])'),
    ('lab_restore_revision', 'p_id uuid, p_revision integer, p_expected_revision integer, p_request_id uuid',
      'p_id, p_revision, p_expected_revision, p_request_id', 'table(recipe_id uuid, revision integer)'),
    ('lab_photo_folder', '', '', 'uuid')
  ) as v(name, args, call, returns) loop
    execute format('revoke all on function private.%I from public, anon, authenticated', f.name);
    execute format('grant execute on function private.%I to authenticated', f.name);
    execute format($f$create function public.%1$I(%2$s) returns %4$s
      language sql security invoker set search_path = ''
      as $body$ select %5$s private.%1$I(%3$s) $body$$f$,
      f.name, f.args, f.call, f.returns,
      case when f.returns like 'table%' then '* from' else '' end);
    execute format('revoke all on function public.%I from public, anon, authenticated', f.name);
    execute format('grant execute on function public.%I to authenticated', f.name);
  end loop;
end $do$;

-- Foto delle prove: bucket privato separato, mai collegabile alla scheda pubblica.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('recipe-lab-photos', 'recipe-lab-photos', false, 10485760,
  array['image/jpeg','image/png','image/webp','image/avif'])
on conflict (id) do nothing;
do $$
begin
  if not exists (select 1 from storage.buckets where id = 'recipe-lab-photos' and not public) then
    raise exception 'Existing lab photo bucket is not private';
  end if;
end $$;
create policy recipe_lab_photo_read on storage.objects for select to authenticated
  using (bucket_id = 'recipe-lab-photos'
    and split_part(name, '/', 1) = (select private.lab_photo_folder())::text);
create policy recipe_lab_photo_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'recipe-lab-photos'
    and split_part(name, '/', 1) = (select private.lab_photo_folder())::text
    and split_part(name, '/', 2) = 'lab'
    and name ~ '^[0-9a-f-]{36}/lab/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}-[0-9a-f]{20}\.(jpg|png|webp|avif)$');
