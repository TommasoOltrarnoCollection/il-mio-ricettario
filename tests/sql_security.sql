\set ON_ERROR_STOP on
-- Save one draft with complete English content as a permitted author.
insert into private.recipe_authors(user_id,can_publish)
values ('11111111-1111-4111-8111-111111111111',true);
do $$
begin
  if has_function_privilege('anon','public.save_recipe(jsonb,integer,boolean,uuid)','execute')
     or has_function_privilege('anon','public.photo_upload_folder()','execute')
     or has_column_privilege('anon','public.recipes','source_sha256','select')
     or has_column_privilege('authenticated','public.recipes','source_sha256','select')
     or has_column_privilege('authenticated','public.recipes','created_by','select')
     or has_column_privilege('anon','public.recipes','updated_by','select')
     or has_table_privilege('authenticated','private.recipe_authors','select')
     or has_table_privilege('anon','public.recipes','insert') then
    raise exception 'Unexpected client permission'; end if;
end $$;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
set role authenticated;
select saved_id as draft_id, saved_revision as rev from public.save_recipe(
  '{"slug":"sample-recipe","category":"primi","base_yield":2,"yield_unit":"porzioni",
    "it":{"title":"Ricetta campione","sections":[]},
    "en":{"title":"Sample recipe","markdown":"## Method\nCook the sample ingredients gently.","translation_state":"reviewed","sections":[]},
    "ingredients":[{"ordinal":0,"text_it":"Sale – 2 g","text_en":"Salt — 2 g","quantity":2,"unit":"g","scalable":true}],
    "links":[],"photos":[]}'::jsonb, null, false,
  '33333333-3333-4333-8333-333333333333') \gset
-- Retrying the same request is idempotent and cannot increment revision.
do $$
declare r record;
begin
 select * into r from public.save_recipe(
  '{"slug":"sample-recipe","category":"primi","base_yield":2,"yield_unit":"porzioni",
    "it":{"title":"Ricetta campione","sections":[]},
    "en":{"title":"Sample recipe","markdown":"## Method\nCook the sample ingredients gently.","translation_state":"reviewed","sections":[]},
    "ingredients":[{"ordinal":0,"text_it":"Sale – 2 g","text_en":"Salt — 2 g","quantity":2,"unit":"g","scalable":true}],
    "links":[],"photos":[]}'::jsonb, null, false,
  '33333333-3333-4333-8333-333333333333');
 if r.saved_revision <> 1 then raise exception 'idempotency failed'; end if;
end $$;
reset role;
set request.jwt.claim.sub='';
set role anon;
do $$
begin
 if exists(select 1 from public.recipes where slug='sample-recipe') then
   raise exception 'draft leaked to anonymous'; end if;
end $$;
reset role;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
set role authenticated;
do $$
begin
 perform * from public.save_recipe(
  jsonb_build_object('id', (select id from public.recipes where slug='sample-recipe'),
   'slug', 'sample-recipe', 'category', 'primi',
   'it',jsonb_build_object('title','Ricetta campione'),
   'ingredients',jsonb_build_array(jsonb_build_object('ordinal',0,'text_it','Sale'))),
  0,false,'77777777-7777-4777-8777-777777777777');
 raise exception 'stale revision was accepted';
exception when sqlstate 'PT409' then null;
end $$;
reset role;
set request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
set role authenticated;
do $$
begin
 perform * from public.save_recipe(
  '{"slug":"unauthorized","category":"primi","it":{"title":"Non consentito"},
    "ingredients":[{"ordinal":0,"text_it":"Sale"}]}'::jsonb,
   null,false,'44444444-4444-4444-8444-444444444444');
 raise exception 'unauthorized write succeeded';
exception when insufficient_privilege then null;
end $$;
reset role;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
set role authenticated;
select saved_id as published_id from public.save_recipe(
  jsonb_build_object(
    'id', :'draft_id', 'slug', 'sample-recipe', 'category', 'primi',
    'base_yield',2,'yield_unit','porzioni',
    'it',jsonb_build_object('title','Ricetta campione','sections',jsonb_build_array(
      jsonb_build_object('heading','Preparazione','level',2,'raw',E'## Preparazione\nCuocere dolcemente.'))),
    'en',jsonb_build_object('title','Sample recipe','markdown',E'## Method\nCook the sample ingredients gently.',
       'translation_state','reviewed','sections',jsonb_build_array()),
    'ingredients',jsonb_build_array(jsonb_build_object(
       'ordinal',0,'text_it','Sale – 2 g','text_en','Salt — 2 g','quantity',2,'unit','g','scalable',true)),
    'links',jsonb_build_array(),'photos',jsonb_build_array()),
  1,true,'55555555-5555-4555-8555-555555555555') \gset
reset role;
set request.jwt.claim.sub='';
set role anon;
do $$
begin
 if (select count(id) from public.recipes where slug='sample-recipe') <> 1 or
    (select count(*) from public.recipe_texts where locale='en') <> 1 or
    (select count(*) from public.recipe_ingredients) <> 1 then
   raise exception 'published recipe not visible'; end if;
end $$;
reset role;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
set role authenticated;
insert into storage.objects(bucket_id,name)
values ('recipe-photos',public.photo_upload_folder()::text || '/photo.webp');
reset role;
set request.jwt.claim.sub='';
set role anon;
do $$
begin
 if exists(select 1 from storage.objects where name like '%photo.webp') then
   raise exception 'unattached image leaked to anonymous'; end if;
end $$;
reset role;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
set role authenticated;
select saved_id as photo_recipe_id from public.save_recipe(
  jsonb_build_object(
    'id', :'published_id', 'slug', 'sample-recipe', 'category', 'primi',
    'base_yield',2,'yield_unit','porzioni',
    'it',jsonb_build_object('title','Ricetta campione','sections',jsonb_build_array(
      jsonb_build_object('heading','Preparazione','level',2,'raw',E'## Preparazione\nCuocere dolcemente.'))),
    'en',jsonb_build_object('title','Sample recipe','markdown',E'## Method\nCook the sample ingredients gently.',
       'translation_state','reviewed','sections',jsonb_build_array()),
    'ingredients',jsonb_build_array(jsonb_build_object(
       'ordinal',0,'text_it','Sale – 2 g','text_en','Salt — 2 g','quantity',2,'unit','g','scalable',true)),
    'links',jsonb_build_array(),
    'photos',jsonb_build_array(jsonb_build_object(
       'object_path',public.photo_upload_folder()::text || '/photo.webp',
       'provenance','real','alt_it','Foto campione','alt_en','Sample photo'))),
  2,true,'66666666-6666-4666-8666-666666666666') \gset
reset role;
set request.jwt.claim.sub='';
set role anon;
do $$
begin
 if (select count(*) from storage.objects where name like '%photo.webp') <> 1 then
   raise exception 'published image not visible to anonymous'; end if;
end $$;
reset role;

-- A published source may refer to another recipe during staged import.
-- Return the stored unresolved title, and resolve linked rows when the target is visible.
begin;
insert into public.recipes(id,slug,category,status) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','linked-draft','primi','draft');
insert into public.recipe_links(recipe_id,ordinal,target_recipe_id,target_title_it) values
  (:'published_id',0,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Riferimento in bozza'),
  (:'published_id',1,null,'Riferimento non risolto');
set local role anon;
do $$
begin
  if (select count(*) from public.recipe_links) <> 1
     or exists(select 1 from public.recipe_links where target_recipe_id is not null) then
    raise exception 'Link visibility disagrees with recipe visibility';
  end if;
end $$;
rollback;
