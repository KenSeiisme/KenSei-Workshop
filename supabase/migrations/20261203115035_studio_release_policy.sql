begin;
create table studio_private.release_policy (
 id boolean primary key default true check(id),
 latest_version text not null check(latest_version ~ '^\d+\.\d+\.\d+$'),
 minimum_version text check(minimum_version ~ '^\d+\.\d+\.\d+$'),
 effective_at timestamptz,
 published_sha256 text check(published_sha256 ~ '^[a-f0-9]{64}$'),
 updated_at timestamptz not null default clock_timestamp()
);
alter table studio_private.release_policy enable row level security;
revoke all on studio_private.release_policy from public,anon,authenticated;
insert into studio_private.release_policy(id,latest_version) values(true,'0.12.0');

alter function studio_private.rpc(text,uuid,jsonb) rename to rpc_v013;
revoke all on function studio_private.rpc_v013(text,uuid,jsonb) from public,anon,authenticated;
create function studio_private.rpc(op text,actor uuid,p jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare policy studio_private.release_policy; required boolean; v text; proto integer;
begin
 if op in ('release.policy','release.activate') then
  -- 这些操作仅限服务角色发布流程，浏览器动作不会转发到这里。
  if actor is not null then raise exception 'forbidden';end if;
  if op='release.activate' then
   if coalesce(p->>'latestVersion','') !~ '^\d+\.\d+\.\d+$' or coalesce(p->>'minimumVersion','') !~ '^\d+\.\d+\.\d+$'
    or coalesce(p->>'sha256','') !~ '^[a-f0-9]{64}$' or p->>'verified' is distinct from 'true'
    or p->>'downloadUrl' is distinct from 'https://kensei-workshop.vercel.app/downloads/kensei-studio/windows/x64/KenSei-Studio-Setup.exe'
    then raise exception 'invalid_request';end if;
   select * into policy from studio_private.release_policy where id for update;
   if string_to_array(p->>'latestVersion','.')::int[] < string_to_array(policy.latest_version,'.')::int[]
    or string_to_array(p->>'minimumVersion','.')::int[] > string_to_array(p->>'latestVersion','.')::int[]
    or (policy.minimum_version is not null and string_to_array(p->>'minimumVersion','.')::int[] < string_to_array(policy.minimum_version,'.')::int[])
    then raise exception 'invalid_request';end if;
   update studio_private.release_policy set latest_version=p->>'latestVersion',minimum_version=p->>'minimumVersion',
    effective_at=clock_timestamp(),published_sha256=p->>'sha256',updated_at=clock_timestamp() where id;
   insert into studio_private.audit(actor,action,detail) values(null,'release.activate',p-'verified');
  end if;
  select * into policy from studio_private.release_policy where id;
  return jsonb_build_object('latestVersion',policy.latest_version,'minimumVersion',policy.minimum_version,'effectiveAt',policy.effective_at);
 end if;
 if op='lease.issue' then
  select * into policy from studio_private.release_policy where id;
  if policy.effective_at<=clock_timestamp() and policy.minimum_version is not null then
   v=p->>'clientVersion';proto=coalesce((p->>'protocolVersion')::int,0);
   required=v is null or v !~ '^\d+\.\d+\.\d+$' or proto<>2;
   if not required then required=string_to_array(v,'.')::int[] < string_to_array(policy.minimum_version,'.')::int[];end if;
   if required then return jsonb_build_object('error','client_update_required','requiredVersion',policy.latest_version);end if;
  end if;
 end if;
 return studio_private.rpc_v013(op,actor,p);
end $$;
revoke all on function studio_private.rpc(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function studio_private.rpc(text,uuid,jsonb) to service_role;
create or replace function public.studio_license_rpc(operation text,actor_id uuid,body jsonb) returns jsonb
language sql security invoker set search_path=pg_catalog as $$select studio_private.rpc(operation,actor_id,body)$$;
revoke all on function public.studio_license_rpc(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.studio_license_rpc(text,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
