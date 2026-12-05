create schema bring_connect;
revoke all on schema bring_connect from public, anon, authenticated;
grant usage on schema bring_connect to service_role;

create table bring_connect.principals (
  name text primary key,
  lists uuid[] not null default array[]::uuid[],
  default_list uuid,
  scopes text[] not null,
  constraint valid_default check (default_list is null or default_list = any(lists)),
  constraint valid_scopes check (scopes <@ array['read','add','edit','remove','setup'])
);

create table bring_connect.oauth_clients (
  id uuid primary key,
  name text not null,
  redirects text[] not null,
  method text not null check (method in ('none','client_secret_basic','client_secret_post')),
  secret_digest text,
  created_at timestamptz not null default clock_timestamp()
);

create table bring_connect.credentials (
  digest text primary key check (digest ~ '^[0-9a-f]{64}$'),
  kind text not null check (kind in ('api','link','code','access','refresh')),
  principal text not null references bring_connect.principals on delete cascade,
  client_id uuid references bring_connect.oauth_clients on delete cascade,
  redirect_uri text,
  challenge text,
  family uuid,
  used_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  check ((kind in ('api','link')) = (client_id is null))
);
create index bring_connect_credentials_expires on bring_connect.credentials (expires_at);
create index bring_connect_credentials_principal on bring_connect.credentials (principal);
create index bring_connect_credentials_client on bring_connect.credentials (client_id);
create index bring_connect_credentials_family on bring_connect.credentials (family);

create table bring_connect.leases (
  list_id uuid primary key,
  holder uuid not null,
  expires_at timestamptz not null
);

alter table bring_connect.principals enable row level security;
alter table bring_connect.oauth_clients enable row level security;
alter table bring_connect.credentials enable row level security;
alter table bring_connect.leases enable row level security;
revoke all on all tables in schema bring_connect from public, anon, authenticated;
grant select on bring_connect.principals to service_role;
grant select, insert, delete on bring_connect.oauth_clients, bring_connect.credentials to service_role;
grant update (used_at) on bring_connect.credentials to service_role;
grant select, insert, update, delete on bring_connect.leases to service_role;

create function public.bring_connect_store(p_operation text, p jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  credential bring_connect.credentials%rowtype;
  client bring_connect.oauth_clients%rowtype;
  principal_name text;
  family_id uuid;
  answer jsonb;
begin
  case p_operation
    when 'provider' then
      select jsonb_build_object(
        'email', max(decrypted_secret) filter (where name = 'bring_connect_email'),
        'password', max(decrypted_secret) filter (where name = 'bring_connect_password')
      ) into answer
      from vault.decrypted_secrets
      where name in ('bring_connect_email', 'bring_connect_password');
      return answer;

    when 'auth' then
      select jsonb_build_object('lists', a.lists, 'defaultList', a.default_list, 'scopes', a.scopes)
        into answer
      from bring_connect.credentials c
      join bring_connect.principals a on a.name = c.principal
      where c.digest = p->>'digest' and c.kind = p->>'kind'
        and c.kind in ('api', 'access') and c.expires_at > clock_timestamp();
      return answer;

    when 'lease' then
      insert into bring_connect.leases as l (list_id, holder, expires_at)
        values ((p->>'list')::uuid, (p->>'owner')::uuid, clock_timestamp() + interval '120 seconds')
        on conflict (list_id) do update set holder = excluded.holder, expires_at = excluded.expires_at
        where l.expires_at <= clock_timestamp();
      return to_jsonb(found);

    when 'release' then
      delete from bring_connect.leases
        where list_id = (p->>'list')::uuid and holder = (p->>'owner')::uuid;
      return to_jsonb(found);

    when 'register' then
      perform pg_catalog.pg_advisory_xact_lock(1940504708, 217455332);
      if (select count(*) from bring_connect.oauth_clients
        where created_at > clock_timestamp() - interval '1 day') >= 200 then
        return null;
      end if;
      delete from bring_connect.credentials where expires_at <= clock_timestamp();
      delete from bring_connect.oauth_clients r
        where r.created_at < clock_timestamp() - interval '180 days'
          and not exists (select 1 from bring_connect.credentials c where c.client_id = r.id);
      if (select count(*) from bring_connect.oauth_clients) >= 5000 then return null; end if;
      insert into bring_connect.oauth_clients (id, name, redirects, method, secret_digest)
      values ((p->>'client')::uuid, p->>'name',
        array(select jsonb_array_elements_text(p->'redirects')), p->>'method', p->>'secret');
      return 'true'::jsonb;

    when 'client' then
      select to_jsonb(a) - 'secret_digest' into answer
        from bring_connect.oauth_clients a where a.id = (p->>'client')::uuid;
      return answer;

    when 'issue' then
      if not exists (
        select 1 from bring_connect.oauth_clients
        where id = (p->>'client')::uuid and p->>'redirect' = any(redirects)
      ) then return null; end if;
      delete from bring_connect.credentials c
        using bring_connect.principals a
        where c.digest = p->>'link' and c.kind = 'link' and c.expires_at > clock_timestamp()
          and a.name = c.principal and not ('setup' = any(a.scopes))
        returning c.principal into principal_name;
      if principal_name is null then return null; end if;
      insert into bring_connect.credentials
        (digest, kind, principal, client_id, redirect_uri, challenge, expires_at)
        values (p->>'code', 'code', principal_name, (p->>'client')::uuid,
          p->>'redirect', p->>'challenge', clock_timestamp() + interval '3 minutes');
      return 'true'::jsonb;

    when 'exchange', 'refresh', 'revoke' then
      select * into client from bring_connect.oauth_clients where id = (p->>'client')::uuid;
      if not found or client.method is distinct from p->>'method'
        or client.secret_digest is distinct from p->>'secret' then
        return jsonb_build_object('error', 'invalid_client');
      end if;
      if p_operation = 'revoke' then
        select c.family into family_id from bring_connect.credentials c
          where c.digest = p->>'source' and c.client_id = client.id
            and c.kind in ('access', 'refresh');
        if family_id is not null then
          perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(family_id::text, 17429));
          delete from bring_connect.credentials where family = family_id;
        end if;
        return 'true'::jsonb;
      end if;
      if p_operation = 'exchange' then
        delete from bring_connect.credentials c
          where c.digest = p->>'source' and c.kind = 'code' and c.client_id = client.id
            and c.expires_at > clock_timestamp() and c.redirect_uri = p->>'redirect'
            and c.challenge = p->>'challenge'
          returning * into credential;
        family_id := gen_random_uuid();
      else
        select c.family into family_id from bring_connect.credentials c
          where c.digest = p->>'source' and c.client_id = client.id and c.kind = 'refresh';
        if family_id is null then return jsonb_build_object('error', 'invalid_grant'); end if;
        perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(family_id::text, 17429));
        select * into credential from bring_connect.credentials c
          where c.digest = p->>'source' and c.client_id = client.id and c.kind = 'refresh'
            and c.expires_at > clock_timestamp();
        if credential.used_at is not null then
          delete from bring_connect.credentials where family = family_id;
          return jsonb_build_object('error', 'invalid_grant');
        end if;
        update bring_connect.credentials set used_at = clock_timestamp()
          where digest = credential.digest;
      end if;
      if credential.principal is null then return jsonb_build_object('error', 'invalid_grant'); end if;
      insert into bring_connect.credentials (digest, kind, principal, client_id, family, expires_at)
        values
          (p->>'access', 'access', credential.principal, client.id, family_id,
            clock_timestamp() + interval '1 hour'),
          (p->>'refresh', 'refresh', credential.principal, client.id, family_id,
            clock_timestamp() + interval '30 days');
      return 'true'::jsonb;

    else
      return null;
  end case;
end;
$$;

revoke all on function public.bring_connect_store(text, jsonb) from public, anon, authenticated;
grant execute on function public.bring_connect_store(text, jsonb) to service_role;
