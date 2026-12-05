-- Minimal stand-ins for Supabase-managed schemas in an isolated PostgreSQL 17 CI service.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema extensions;
create schema auth;
create schema storage;
create schema vault;
create table vault.decrypted_secrets (name text, decrypted_secret text);
grant usage on schema vault to service_role;
grant select on vault.decrypted_secrets to service_role;
-- Hosted installations may grant functions directly through default ACLs.
alter default privileges in schema public grant execute on functions to anon, authenticated;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable
as $$select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid$$;
create function auth.jwt() returns jsonb language sql stable set search_path = ''
as $$select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)$$;
create table storage.buckets(
  id text primary key, name text not null, public boolean not null,
  file_size_limit bigint, allowed_mime_types text[]
);
create table storage.objects(
  id uuid default gen_random_uuid(), bucket_id text references storage.buckets(id),
  name text not null
);
grant usage on schema public, auth, storage to anon, authenticated;
grant select on auth.users to anon, authenticated;
alter table storage.objects enable row level security;
grant select, insert on storage.objects to anon, authenticated;
insert into auth.users(id) values
  ('11111111-1111-4111-8111-111111111111'),
  ('22222222-2222-4222-8222-222222222222');
