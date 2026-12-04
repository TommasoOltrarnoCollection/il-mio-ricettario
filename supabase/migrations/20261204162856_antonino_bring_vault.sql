create function public.antonino_bring_credential()
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select decrypted_secret
  from vault.decrypted_secrets
  where name = 'antonino_bring_token'
  limit 1;
$$;

revoke all on function public.antonino_bring_credential() from public, anon, authenticated;
grant execute on function public.antonino_bring_credential() to service_role;
