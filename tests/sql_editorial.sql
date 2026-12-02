-- Disposable Postgres or local Supabase test; the setup and all test rows roll back.
begin;
insert into auth.users(id) values ('61234567-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
insert into private.recipe_authors(user_id,can_publish,editorial_only) values ('61234567-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true,true);
insert into private.editorial_members(user_id,oauth_client_id) values
  ('61234567-aaaa-4aaa-8aaa-aaaaaaaaaaaa','61234567-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
insert into auth.users(id) values ('61234567-eeee-4eee-8eee-eeeeeeeeeeee');
insert into private.recipe_authors(user_id,can_publish,editorial_only) values ('61234567-eeee-4eee-8eee-eeeeeeeeeeee',true,true);
insert into private.editorial_members(user_id,oauth_client_id) values
  ('61234567-eeee-4eee-8eee-eeeeeeeeeeee','61234567-ffff-4fff-8fff-ffffffffffff');
insert into public.recipes(slug,category,status) values ('editorial-private-seed','primi','draft');

set local role anon;
do $$
begin
  if has_function_privilege('anon','public.editorial(text,jsonb)','execute')
    or has_function_privilege('anon','public.editorial_revoke_client()','execute')
  then raise exception 'anonymous RPC grant'; end if;
end $$;
reset role;

set local request.jwt.claim.sub='61234567-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
set local request.jwt.claims='{"sub":"61234567-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}';
set local role authenticated;
do $$
begin
  if public.editorial_consent() is distinct from '61234567-bbbb-4bbb-8bbb-bbbbbbbbbbbb'::uuid then
    raise exception 'first party OAuth consent unavailable';
  end if;
  if public.photo_upload_folder() is not null then raise exception 'first-party upload bypass'; end if;
  begin
    perform public.editorial('access','{}');
    raise exception 'first-party editorial bypass';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.save_recipe('{}',null,true,gen_random_uuid());
    raise exception 'legacy publisher bypass';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

set local request.jwt.claims='{"sub":"61234567-aaaa-4aaa-8aaa-aaaaaaaaaaaa","client_id":"61234567-cccc-4ccc-8ccc-cccccccccccc"}';
set local role authenticated;
do $$
begin
  begin
    perform public.editorial('search','{}');
    raise exception 'wrong OAuth client accepted';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

set local request.jwt.claims='{"sub":"61234567-aaaa-4aaa-8aaa-aaaaaaaaaaaa","client_id":"61234567-bbbb-4bbb-8bbb-bbbbbbbbbbbb"}';
set local role authenticated;
do $$
declare folder text := public.photo_upload_folder()::text || '/editorial-' || repeat('a',64);
declare draft jsonb; doc jsonb; request jsonb; result jsonb;
begin
  if folder is null or public.editorial_consent() is not null or
     has_function_privilege('authenticated','private.save_recipe_core(jsonb,integer,boolean,uuid)','execute')
     or exists(select id from public.recipes where slug='editorial-private-seed')
  then raise exception 'editorial privilege boundary failed'; end if;
  insert into storage.objects(bucket_id,name) values
    ('recipe-photos',folder || '/original.png'),('recipe-photos',folder || '/full.webp'),('recipe-photos',folder || '/thumb.webp');
  doc := jsonb_build_object('slug','collaudo-antonino-f4','category','primi','base_yield',2,'yield_unit','porzioni',
    'it',jsonb_build_object('title','Collàudo digitale','sections',jsonb_build_array(
      jsonb_build_object('heading','Preparazione','level',2,'raw',E'## Preparazione\nCuocere a 185 °C per 12 minuti.'))),
    'en',jsonb_build_object('title','Editorial rehearsal','markdown',E'## Method\nBake at 185 °C for 12 minutes.',
      'translation_state','reviewed','sections',jsonb_build_array()),
    'ingredients',jsonb_build_array(jsonb_build_object('ordinal',0,'text_it','Farina','text_en','Flour','quantity',100,'unit','g','scalable',true)),
    'photos',jsonb_build_array(
      jsonb_build_object('object_path',folder || '/full.webp','provenance','generated','alt_it','Piatto','alt_en','Dish'),
      jsonb_build_object('object_path',folder || '/thumb.webp','provenance','generated','alt_it','Piatto','alt_en','Dish')));
  draft := public.editorial('stage',jsonb_build_object('proposal_id',gen_random_uuid(),'document',doc - 'photos'));
  request := jsonb_build_object('proposal_id',draft->>'proposal_id');
  if draft->>'status' <> 'draft' or draft->>'approval' is not null or
     (public.editorial('proposal',request)->>'approval') is not null
  then raise exception 'text-only draft received a publication approval'; end if;
  perform public.editorial('discard',request);
  request := jsonb_build_object('proposal_id','61234567-dddd-4ddd-8ddd-dddddddddddd','document',doc);
  draft := public.editorial('stage',request);
  if draft is distinct from public.editorial('stage',request) or draft->>'status' <> 'draft' or draft->>'approval' is null or
     jsonb_array_length(public.editorial('pending','{}')) <> 1 then raise exception 'draft or idempotency failed'; end if;
  if exists(select id from public.recipes where slug='collaudo-antonino-f4') then raise exception 'draft in catalogue'; end if;
  begin
    perform public.editorial('stage',jsonb_set(request,'{document,base_yield}','3'));
    raise exception 'modified retry accepted';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    perform public.editorial('publish',jsonb_build_object('proposal_id',draft->>'proposal_id','approval',gen_random_uuid()));
    raise exception 'publication without approval accepted';
  exception when insufficient_privilege then null;
  end;
  perform set_config('ricettario.test_request',request::text,true);
  perform set_config('ricettario.test_approval',jsonb_build_object('proposal_id',draft->>'proposal_id','approval',draft->>'approval')::text,true);
end $$;
reset role;

set local request.jwt.claim.sub='';
set local request.jwt.claims='{}';
set local role anon;
do $$
begin
  if exists(select name from storage.objects where name like '%/editorial-%') or
     exists(select id from public.recipes where slug='collaudo-antonino-f4')
  then raise exception 'anonymous draft or photograph leak'; end if;
end $$;
reset role;

set local request.jwt.claim.sub='61234567-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
set local request.jwt.claims='{"sub":"61234567-aaaa-4aaa-8aaa-aaaaaaaaaaaa","client_id":"61234567-bbbb-4bbb-8bbb-bbbbbbbbbbbb"}';
set local role authenticated;
do $$
declare request jsonb := current_setting('ricettario.test_request')::jsonb;
declare approval jsonb := current_setting('ricettario.test_approval')::jsonb;
declare doc jsonb := request->'document';
declare first_saved jsonb; edit jsonb; stale jsonb; recipe uuid; response jsonb;
declare replacement text := public.photo_upload_folder()::text || '/editorial-' || repeat('b',64);
begin
  first_saved := public.editorial('publish',approval);
  recipe := (first_saved->>'recipe_id')::uuid;
  if first_saved->>'status' <> 'published' or first_saved->>'revision' <> '1' or
     first_saved is distinct from public.editorial('publish',approval) or
     jsonb_array_length(public.editorial('search','{"query":"collaudo digitale"}')) <> 1
  then raise exception 'first publication or retry failed'; end if;
  begin
    perform public.editorial('stage',jsonb_build_object('proposal_id',gen_random_uuid(),'document',
      jsonb_set(jsonb_set(doc,'{slug}','"duplicato-f4"'),'{it,title}','"Collaudo digitale!"')));
    raise exception 'normalized duplicate accepted';
  exception when sqlstate 'PT409' then null;
  end;
  insert into storage.objects(bucket_id,name) values
    ('recipe-photos',replacement || '/original.png'),('recipe-photos',replacement || '/full.webp'),('recipe-photos',replacement || '/thumb.webp');
  edit := public.editorial('stage',jsonb_build_object('proposal_id',gen_random_uuid(),'recipe_id',recipe,'expected_revision',1,
    'document',jsonb_set(
      jsonb_set(jsonb_set(doc,'{ingredients,0,quantity}','120'),'{photos,0,object_path}',to_jsonb(replacement || '/full.webp')),
      '{photos,1,object_path}',to_jsonb(replacement || '/thumb.webp'))));
  stale := public.editorial('stage',jsonb_build_object('proposal_id',gen_random_uuid(),'recipe_id',recipe,'expected_revision',1,
    'document',jsonb_set(doc,'{ingredients,0,quantity}','140')));
  if (select quantity from public.recipe_ingredients where recipe_id=recipe) <> 100 then raise exception 'draft replaced live recipe'; end if;
  response := public.editorial('publish',jsonb_build_object('proposal_id',edit->>'proposal_id','approval',edit->>'approval'));
  if response->>'revision' <> '2' then raise exception 'edit revision failed'; end if;
  begin
    perform public.editorial('publish',jsonb_build_object('proposal_id',stale->>'proposal_id','approval',stale->>'approval'));
    raise exception 'stale approval accepted';
  exception when sqlstate 'PT409' then null;
  end;
  perform set_config('ricettario.test_recipe',recipe::text,true);
end $$;
reset role;

-- A second enrolled author restores the first author's now-unlinked photos.
set local request.jwt.claim.sub='61234567-eeee-4eee-8eee-eeeeeeeeeeee';
set local request.jwt.claims='{"sub":"61234567-eeee-4eee-8eee-eeeeeeeeeeee","client_id":"61234567-ffff-4fff-8fff-ffffffffffff"}';
set local role authenticated;
do $$
declare recipe uuid := current_setting('ricettario.test_recipe')::uuid;
declare folder text := current_setting('ricettario.test_request')::jsonb#>>'{document,photos,0,object_path}';
declare restored jsonb; abandoned jsonb; restore_request jsonb;
begin
  folder := regexp_replace(folder, '/full\.webp$', '');
  if exists(select name from storage.objects where bucket_id='recipe-photos' and name like folder || '/%')
  then raise exception 'history is visible without a proposal'; end if;
  restore_request := jsonb_build_object('proposal_id',gen_random_uuid(),'recipe_id',recipe,'expected_revision',2,'revision',1);
  abandoned := public.editorial('restore',restore_request);
  perform public.editorial('discard',jsonb_build_object('proposal_id',abandoned->>'proposal_id'));
  if exists(select name from storage.objects where bucket_id='recipe-photos' and name like folder || '/%')
  then raise exception 'discarded proposal still grants access'; end if;
  restored := public.editorial('restore',jsonb_set(restore_request,'{proposal_id}',to_jsonb(gen_random_uuid())));
  if (select quantity from public.recipe_ingredients where recipe_id=recipe) <> 120
    or (select count(*) from storage.objects where bucket_id='recipe-photos' and name like folder || '/%') <> 2
    or exists(select name from storage.objects where bucket_id='recipe-photos' and name = folder || '/original.png')
  then raise exception 'historical preview eligibility or privacy failed'; end if;
  begin
    insert into storage.objects(bucket_id,name) values ('recipe-photos',folder || '/unexpected.webp');
    raise exception 'proposal allowed writes to another author storage';
  exception when insufficient_privilege then null;
  end;
  perform set_config('ricettario.test_history',folder,true);
  perform set_config('ricettario.test_restore',jsonb_build_object('proposal_id',restored->>'proposal_id','approval',restored->>'approval')::text,true);
end $$;
reset role;

set local request.jwt.claims='{"sub":"61234567-eeee-4eee-8eee-eeeeeeeeeeee","client_id":"61234567-cccc-4ccc-8ccc-cccccccccccc"}';
set local role authenticated;
do $$
begin
  if exists(select name from storage.objects where bucket_id='recipe-photos' and name like current_setting('ricettario.test_history') || '/%')
  then raise exception 'wrong OAuth client can read historical preview'; end if;
end $$;
reset role;

set local request.jwt.claim.sub='';
set local request.jwt.claims='{}';
set local role anon;
do $$
begin
  if exists(select name from storage.objects where bucket_id='recipe-photos' and name like current_setting('ricettario.test_history') || '/%')
  then raise exception 'anonymous historical preview'; end if;
  begin
    insert into storage.objects(bucket_id,name) values ('recipe-photos',current_setting('ricettario.test_history') || '/unexpected.webp');
    raise exception 'anonymous Storage write';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

set local request.jwt.claim.sub='61234567-eeee-4eee-8eee-eeeeeeeeeeee';
set local request.jwt.claims='{"sub":"61234567-eeee-4eee-8eee-eeeeeeeeeeee","client_id":"61234567-ffff-4fff-8fff-ffffffffffff"}';
set local role authenticated;
do $$
declare recipe uuid := current_setting('ricettario.test_recipe')::uuid;
declare response jsonb;
begin
  response := public.editorial('publish',current_setting('ricettario.test_restore')::jsonb);
  if response->>'revision' <> '3' or response->>'restored_from' <> '1' or
      jsonb_array_length(public.editorial('revisions',jsonb_build_object('recipe_id',recipe))) <> 3 or
      (public.editorial('get',jsonb_build_object('recipe_id',recipe))#>>'{document,ingredients,0,quantity}') <> '100'
  then raise exception 'restore history failed'; end if;
end $$;
reset role;

set local request.jwt.claim.sub='';
set local request.jwt.claims='{}';
set local role anon;
do $$
begin
  if (select count(*) from storage.objects where name like '%/editorial-%') <> 2 or
     exists(select name from storage.objects where name like '%/editorial-%/original.%') or
     exists(select provenance from public.recipe_photos where object_path like '%/editorial-%' and provenance is not null)
  then raise exception 'public derivatives or private originals/provenance failed'; end if;
end $$;
reset role;

update private.editorial_members set enabled=false where user_id='61234567-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
set local request.jwt.claim.sub='61234567-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
set local request.jwt.claims='{"sub":"61234567-aaaa-4aaa-8aaa-aaaaaaaaaaaa","client_id":"61234567-bbbb-4bbb-8bbb-bbbbbbbbbbbb"}';
set local role authenticated;
do $$
begin
  if public.photo_upload_folder() is not null then raise exception 'revoked upload remains active'; end if;
  if public.editorial_revoke_client() is not null then raise exception 'OAuth token received a revocation ID'; end if;
  begin
    perform public.editorial('pending','{}');
    raise exception 'revoked editorial access remains active';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

set local request.jwt.claims='{"sub":"61234567-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}';
set local role authenticated;
do $$
begin
  if public.editorial_consent() is not null
    or public.editorial_revoke_client() is distinct from '61234567-bbbb-4bbb-8bbb-bbbbbbbbbbbb'::uuid
  then raise exception 'disabled editor must be able to revoke but not consent'; end if;
end $$;
reset role;

set local request.jwt.claim.sub='61234567-eeee-4eee-8eee-eeeeeeeeeeee';
set local request.jwt.claims='{"sub":"61234567-eeee-4eee-8eee-eeeeeeeeeeee"}';
set local role authenticated;
do $$
begin
  if public.editorial_revoke_client() is distinct from '61234567-ffff-4fff-8fff-ffffffffffff'::uuid
  then raise exception 'editor may only look up their own grant'; end if;
end $$;
reset role;
-- Carry the imported apple quantity forward through unrelated edits and restores.
insert into public.recipes(id,slug,category,status,revision,base_yield,yield_unit) values
  ('61234567-aaaa-4999-8999-aaaaaaaaaaaa','torta-di-mele-cremosa-al-burro-e-vaniglia-con-crumble-croccante-alle-noci',
   'dessert','published',2,8,'porzioni');
insert into private.recipe_versions(recipe_id,revision,snapshot)
values ('61234567-aaaa-4999-8999-aaaaaaaaaaaa',2,
  '{
    "slug":"torta-di-mele-cremosa-al-burro-e-vaniglia-con-crumble-croccante-alle-noci",
    "category":"dessert","base_yield":8,"yield_unit":"porzioni",
    "it":{"title":"Torta con mele","sections":[{"heading":"Preparazione","level":2,"raw":"## Preparazione\nMescola le mele e cuoci in forno."}]},
    "en":{"title":"Apple cake","sections":[],"translation_state":"reviewed","markdown":"## Method\nMix the apples and bake until soft."},
    "ingredients":[{"ordinal":0,"text_it":"Mele Golden o Renette – 900 g (peso intero)",
      "text_en":"Golden Delicious or Reinette apples – 900 g (whole weight)","quantity":null,"unit":null,"scalable":false}]
  }'::jsonb);
insert into private.recipe_versions(recipe_id,revision,snapshot)
select recipe_id,1,jsonb_set(snapshot - 'base_yield','{ingredients,0,text_en}','"Golden apples - 900 g (whole weight)"')
from private.recipe_versions where recipe_id='61234567-aaaa-4999-8999-aaaaaaaaaaaa' and revision=2;
set local request.jwt.claims='{"sub":"61234567-eeee-4eee-8eee-eeeeeeeeeeee","client_id":"61234567-ffff-4fff-8fff-ffffffffffff"}';
set local role authenticated;
do $$
declare recipe uuid := '61234567-aaaa-4999-8999-aaaaaaaaaaaa';
declare document jsonb; proposal jsonb; proposal_id uuid;
begin
  document := public.editorial('get',jsonb_build_object('recipe_id',recipe))->'document';
  if document#>'{ingredients,0,quantity}' is distinct from '900'::jsonb
    or document#>'{ingredients,0,scalable}' is distinct from 'true'::jsonb
  then raise exception 'missing normalized legacy apple measurement in current editor document'; end if;

  proposal_id := gen_random_uuid();
  proposal := public.editorial('stage',jsonb_build_object('proposal_id',proposal_id,'recipe_id',recipe,
    'expected_revision',2,'document',document || '{"difficulty":2}'::jsonb));
  perform public.editorial('publish',jsonb_build_object('proposal_id',proposal_id,'approval',proposal->>'approval'));
  if not exists(select 1 from public.recipe_ingredients where recipe_id=recipe and ordinal=0 and quantity=900 and scalable)
  then raise exception 'edited recipe lost the scaled weight'; end if;

  proposal_id := gen_random_uuid();
  document := jsonb_set(document,'{ingredients,0,quantity}','800');
  begin
    perform public.editorial('stage',jsonb_build_object('proposal_id',proposal_id,'recipe_id',recipe,
      'expected_revision',3,'document',document));
    raise exception 'conflicting apple weight reached approval';
  exception when sqlstate '22023' then null;
  end;

  document := jsonb_set(document,'{ingredients,0,quantity}','900');
  begin
    perform public.editorial('stage',jsonb_build_object('proposal_id',proposal_id,'recipe_id',recipe,
      'expected_revision',3,'document',jsonb_set(document,'{ingredients,0,unit}','"kg"')));
    raise exception 'conflicting apple unit reached approval';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform public.editorial('stage',jsonb_build_object('proposal_id',proposal_id,'recipe_id',recipe,
      'expected_revision',3,'document',jsonb_set(document,'{ingredients,0,text_en}',
        '"Golden Delicious or Reinette apples – 800 g (whole weight)."')));
    raise exception 'weight conflict in only one language reached approval';
  exception when sqlstate '22023' then null;
  end;

  document := jsonb_set(document,'{ingredients,0,quantity}','800');
  document := jsonb_set(jsonb_set(document,'{ingredients,0,text_it}','"Mele Golden o Renette – 800 g (peso intero)"'),
    '{ingredients,0,text_en}','"Golden Delicious or Reinette apples – 800 g (whole weight)"');
  proposal := public.editorial('stage',jsonb_build_object('proposal_id',proposal_id,'recipe_id',recipe,
    'expected_revision',3,'document',document));
  perform public.editorial('publish',jsonb_build_object('proposal_id',proposal_id,'approval',proposal->>'approval'));
  if not exists(select 1 from public.recipe_ingredients where recipe_id=recipe and ordinal=0 and quantity=800 and scalable)
  then raise exception 'consistent new weight not saved'; end if;

  proposal_id := gen_random_uuid();
  document := jsonb_set(document,'{ingredients,0,scalable}','false');
  proposal := public.editorial('stage',jsonb_build_object('proposal_id',proposal_id,'recipe_id',recipe,
    'expected_revision',4,'document',document));
  perform public.editorial('publish',jsonb_build_object('proposal_id',proposal_id,'approval',proposal->>'approval'));
  if not exists(select 1 from public.recipe_ingredients where recipe_id=recipe and ordinal=0 and quantity=800 and not scalable)
  then raise exception 'explicit editorial lock lost'; end if;

  proposal_id := gen_random_uuid();
  proposal := public.editorial('restore',jsonb_build_object('proposal_id',proposal_id,'recipe_id',recipe,
    'expected_revision',5,'revision',2));
  if proposal#>'{document,ingredients,0,quantity}' is distinct from '900'::jsonb
    or proposal#>'{document,ingredients,0,scalable}' is distinct from 'true'::jsonb
  then raise exception 'historical restoration lost the legacy scaled weight'; end if;
  perform public.editorial('publish',jsonb_build_object('proposal_id',proposal_id,'approval',proposal->>'approval'));
  if not exists(select 1 from public.recipe_ingredients where recipe_id=recipe and ordinal=0 and quantity=900 and scalable)
  then raise exception 'approved restore lost the scaled weight'; end if;

  proposal_id := gen_random_uuid();
  proposal := public.editorial('restore',jsonb_build_object('proposal_id',proposal_id,'recipe_id',recipe,
    'expected_revision',6,'revision',1));
  perform public.editorial('publish',jsonb_build_object('proposal_id',proposal_id,'approval',proposal->>'approval'));
  if not exists(select 1 from public.recipe_ingredients where recipe_id=recipe and ordinal=0 and quantity=900 and not scalable)
  then raise exception 'a known weight without a source yield must remain fixed'; end if;
end $$;
reset role;
do $$
begin
  if (select snapshot#>'{ingredients,0,quantity}' from private.recipe_versions
      where recipe_id='61234567-aaaa-4999-8999-aaaaaaaaaaaa' and revision=2) is distinct from 'null'::jsonb
  then raise exception 'legacy revision was modified'; end if;
end $$;
rollback;
