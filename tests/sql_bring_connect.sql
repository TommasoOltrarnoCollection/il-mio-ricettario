begin;
insert into bring_connect.principals (name, scopes) values ('test', array['read']);
insert into bring_connect.credentials (digest, kind, principal, expires_at)
  values (repeat('1',64), 'link', 'test', clock_timestamp() + interval '1 minute');
do $$
begin
  assert not has_function_privilege('anon', 'public.bring_connect_store(text,jsonb)', 'execute');
  assert not has_function_privilege('authenticated', 'public.bring_connect_store(text,jsonb)', 'execute');
end
$$;
set local role service_role;
do $$
declare
  c constant text := '10000000-0000-0000-0000-000000000001';
  l constant text := '10000000-0000-0000-0000-000000000002';
  a constant text := '10000000-0000-0000-0000-000000000003';
  b constant text := '10000000-0000-0000-0000-000000000004';
  r constant text := 'http://127.0.0.1:8080/callback';
  oauth_client jsonb;
  approval jsonb;
  exchange jsonb;
  rotate jsonb;
begin
  assert public.bring_connect_store('lease', jsonb_build_object('list',l,'owner',a)) = 'true';
  assert public.bring_connect_store('lease', jsonb_build_object('list',l,'owner',b)) = 'false';
  assert public.bring_connect_store('release', jsonb_build_object('list',l,'owner',b)) = 'false';
  assert public.bring_connect_store('release', jsonb_build_object('list',l,'owner',a)) = 'true';

  oauth_client := jsonb_build_object('client',c,'method','none');
  assert public.bring_connect_store('register',
    oauth_client || jsonb_build_object('name','Smoke','redirects',jsonb_build_array(r))) = 'true';
  approval := oauth_client || jsonb_build_object('link',repeat('1',64),'code',repeat('2',64),'challenge','PKCE','redirect',r);
  assert public.bring_connect_store('issue', approval) = 'true';
  assert public.bring_connect_store('issue', approval) is null;

  exchange := oauth_client || jsonb_build_object('source',repeat('2',64),'access',repeat('3',64),'refresh',repeat('4',64),'challenge','PKCE','redirect',r);
  assert (public.bring_connect_store('exchange',exchange || '{"challenge":"wrong"}')->>'error') = 'invalid_grant';
  assert public.bring_connect_store('exchange',exchange) = 'true';
  assert (public.bring_connect_store('exchange',exchange)->>'error') = 'invalid_grant';
  assert public.bring_connect_store('auth',jsonb_build_object('digest',repeat('3',64),'kind','api')) is null;
  assert (public.bring_connect_store('auth',jsonb_build_object('digest',repeat('3',64),'kind','access'))->'scopes') = '["read"]';

  rotate := oauth_client || jsonb_build_object('source',repeat('4',64),'access',repeat('5',64),'refresh',repeat('6',64));
  assert public.bring_connect_store('refresh',rotate) = 'true';
  assert (public.bring_connect_store('refresh',rotate)->>'error') = 'invalid_grant';
  assert public.bring_connect_store('auth',jsonb_build_object('digest',repeat('5',64),'kind','access')) is null;
end
$$;
rollback;
