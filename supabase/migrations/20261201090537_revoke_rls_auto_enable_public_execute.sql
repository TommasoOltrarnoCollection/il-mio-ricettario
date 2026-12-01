-- Hosted project security maintenance, recorded at this remote migration version.
-- Local stacks without the optional ensure_rls event trigger require no change.
do $migration$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    execute 'revoke execute on function public.rls_auto_enable() from public, anon, authenticated';
    if has_function_privilege('anon','public.rls_auto_enable()','EXECUTE')
       or has_function_privilege('authenticated','public.rls_auto_enable()','EXECUTE') then
      raise exception 'rls_auto_enable remains callable by an API role';
    end if;
    if not exists (select 1 from pg_event_trigger
                   where evtname='ensure_rls' and evtenabled='O'
                     and evtfoid='public.rls_auto_enable()'::regprocedure) then
      raise exception 'ensure_rls event trigger is not active';
    end if;
    create table public._f7_rls_probe_20261201 (id integer primary key);
    if not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
                   where n.nspname='public' and c.relname='_f7_rls_probe_20261201'
                     and c.relrowsecurity) then
      raise exception 'ensure_rls did not enable RLS on the probe';
    end if;
    drop table public._f7_rls_probe_20261201;
  end if;
end
$migration$;
