begin;
create schema studio_private;
revoke all on schema studio_private from public, anon, authenticated;
create table studio_private.admins(user_id uuid primary key references auth.users(id),created_at timestamptz not null default now());
create table studio_private.accounts(
 user_id uuid primary key references auth.users(id),email text not null,
 status text not null default 'pending' check(status in ('pending','active','suspended','revoked')),
 max_devices integer not null default 2 check(max_devices between 1 and 10),revision integer not null default 1,transfer_reset_at timestamptz not null default 'epoch',
 created_at timestamptz not null default now(),updated_at timestamptz not null default now());
create table studio_private.devices(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references studio_private.accounts(user_id),
 installation text not null,public_key text not null,key_digest text not null,name text not null,
 state text not null default 'pending' check(state in ('pending','active','revoked')),session_hash text,
 created_at timestamptz not null default now(),last_verified timestamptz,revoked_at timestamptz,
 unique(user_id,installation),unique(user_id,key_digest));
create index on studio_private.devices(user_id,state);
create table studio_private.pairings(
 id uuid primary key default gen_random_uuid(),code text not null,installation text not null,public_key text not null,key_digest text not null,
 name text not null,claim_hash text not null,state text not null default 'pending' check(state in ('pending','approved','claimed','cancelled')),
 user_id uuid references studio_private.accounts(user_id),device_id uuid references studio_private.devices(id),
 created_at timestamptz not null default now(),expires_at timestamptz not null default now()+interval '10 minutes');
create index on studio_private.pairings(expires_at);
create table studio_private.challenges(id uuid primary key default gen_random_uuid(),device_id uuid not null references studio_private.devices(id),session_hash text not null,expires_at timestamptz not null default now()+interval '2 minutes');
create index on studio_private.challenges(expires_at);
create table studio_private.audit(id bigint generated always as identity primary key,actor uuid,target uuid,action text not null,device_id uuid,detail jsonb not null default '{}',created_at timestamptz not null default now());
create index on studio_private.audit(target,created_at desc);
create table studio_private.rates(key text primary key,window_at timestamptz not null default now(),count integer not null default 1);
create table studio_private.signing_keys(kid text primary key,public_key text not null,vault_id uuid not null,created_at timestamptz not null default now());
alter table studio_private.admins enable row level security;
alter table studio_private.accounts enable row level security;
alter table studio_private.devices enable row level security;
alter table studio_private.pairings enable row level security;
alter table studio_private.challenges enable row level security;
alter table studio_private.audit enable row level security;
alter table studio_private.rates enable row level security;
alter table studio_private.signing_keys enable row level security;
revoke all on all tables in schema studio_private from public,anon,authenticated;

-- Called only by the trusted Edge Function, after identity/proof verification.
create function studio_private.rpc(op text,actor uuid,p jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
<<body>>
declare a studio_private.accounts;d studio_private.devices;q studio_private.pairings;
 c studio_private.challenges;target uuid;counted integer;answer jsonb;secret_id uuid;
 begin
 if p is null or jsonb_typeof(p)<>'object' or octet_length(p::text)>16000 then raise exception 'invalid_request';end if;
 if op='rate' then
   insert into studio_private.rates(key) values(left(p->>'key',150)) on conflict(key) do update
    set count=case when studio_private.rates.window_at<now()-interval '1 minute' then 1 else studio_private.rates.count+1 end,
    window_at=case when studio_private.rates.window_at<now()-interval '1 minute' then now() else studio_private.rates.window_at end returning count into counted;
   return jsonb_build_object('allowed',counted<=least(120,greatest(1,(p->>'limit')::integer)));
 end if;
 if op='key.read' then
   select jsonb_build_object('kid',k.kid,'publicKey',k.public_key,'privateKey',v.decrypted_secret) into answer
     from studio_private.signing_keys k join vault.decrypted_secrets v on v.id=k.vault_id order by k.created_at desc limit 1;
   return coalesce(answer,'{}'::jsonb);
 end if;
 if op='key.create' then
   perform pg_advisory_xact_lock(482917120);
   if exists(select 1 from studio_private.signing_keys) then return studio_private.rpc('key.read',null,'{}');end if;
   select vault.create_secret(p->>'privateKey','kensei_studio_license_signer','Ed25519 server-only signing key') into secret_id;
   insert into studio_private.signing_keys(kid,public_key,vault_id) values(p->>'kid',p->>'publicKey',secret_id);
   return studio_private.rpc('key.read',null,'{}');
 end if;
 if op='pair.start' then
   delete from studio_private.pairings where expires_at<now()-interval '1 day';
   delete from studio_private.challenges where expires_at<now();
   delete from studio_private.rates where window_at<now()-interval '1 day';
   if (select count(*) from studio_private.pairings where key_digest=p->>'keyDigest' and expires_at>now() and state='pending')>=3 then return jsonb_build_object('error','rate_limited');end if;
   insert into studio_private.pairings(code,installation,public_key,key_digest,name,claim_hash)
    values(p->>'code',p->>'installation',p->>'publicKey',p->>'keyDigest',p->>'name',p->>'claimHash') returning * into q;
   return jsonb_build_object('id',q.id,'code',q.code,'expiresAt',floor(extract(epoch from q.expires_at)*1000));
 end if;
 if op like 'pair.%' then
   select * into q from studio_private.pairings where id=(p->>'id')::uuid for update;
   if not found or q.expires_at<=now() or q.state='cancelled' then return jsonb_build_object('error','pair_expired');end if;
   if op='pair.inspect' then return jsonb_build_object('code',q.code,'name',q.name,'state',q.state,'expiresAt',floor(extract(epoch from q.expires_at)*1000));end if;
   if op='pair.approve' then
     if actor is null then raise exception 'unauthorized';end if;
     if q.state<>'pending' or q.code<>p->>'code' then return jsonb_build_object('error','pair_used');end if;
     insert into studio_private.accounts(user_id,email) values(actor,left(p->>'email',254)) on conflict(user_id) do update set email=excluded.email;
     update studio_private.pairings set user_id=actor,state='approved' where id=q.id;
     return jsonb_build_object('approved',true);
   end if;
   if q.claim_hash<>p->>'claimHash' then raise exception 'unauthorized';end if;
   if op='pair.cancel' then update studio_private.pairings set state='cancelled' where id=q.id;return jsonb_build_object('cancelled',true);end if;
   if op='pair.claim' then
     if q.state='pending' then return jsonb_build_object('status','pairing');end if;
     perform pg_advisory_xact_lock(hashtextextended(q.user_id::text,0));
     if q.state='approved' then
       insert into studio_private.devices(user_id,installation,public_key,key_digest,name,session_hash)
        values(q.user_id,q.installation,q.public_key,q.key_digest,q.name,q.claim_hash)
        on conflict(user_id,installation) do update set public_key=excluded.public_key,key_digest=excluded.key_digest,name=excluded.name,session_hash=excluded.session_hash,
          state=case when studio_private.devices.state='active' then 'active' else 'pending' end,revoked_at=null
        where studio_private.devices.key_digest=excluded.key_digest or studio_private.devices.state='revoked' returning * into d;
       if not found then return jsonb_build_object('error','installation_mismatch');end if;
       update studio_private.pairings set state='claimed',device_id=d.id where id=q.id;
     else select * into d from studio_private.devices where id=q.device_id;
     end if;
     if d.session_hash is distinct from q.claim_hash then return jsonb_build_object('error','pair_used');end if;
     return jsonb_build_object('status','claimed','deviceId',d.id,'account',(select jsonb_build_object('id',user_id,'email',email) from studio_private.accounts where user_id=q.user_id));
   end if;
   raise exception 'invalid_request';
 end if;
 if op like 'device.%' or op='lease.issue' then
   select * into d from studio_private.devices where id=(p->>'deviceId')::uuid;
   if not found or d.session_hash is null or d.session_hash<>p->>'sessionHash' then return jsonb_build_object('error','signed_out');end if;
   if d.state='revoked' then return jsonb_build_object('error','device_revoked');end if;
   if op='device.info' then return jsonb_build_object('publicKey',d.public_key,'keyDigest',d.key_digest,'userId',d.user_id);end if;
   if op='device.challenge' then
     insert into studio_private.challenges(device_id,session_hash) values(d.id,d.session_hash) returning * into c;
     return jsonb_build_object('nonce',c.id);
   end if;
   if op='device.signout' then
     update studio_private.devices set session_hash=null where id=d.id;
     return jsonb_build_object('signedOut',true);
   end if;
   if op='lease.issue' then
     perform pg_advisory_xact_lock(hashtextextended(d.user_id::text,0));
     select * into d from studio_private.devices where id=d.id for update;
     select * into a from studio_private.accounts where user_id=d.user_id for update;
     delete from studio_private.challenges where id=(p->>'nonce')::uuid and device_id=d.id and session_hash=d.session_hash and expires_at>now() returning * into c;
     if not found then return jsonb_build_object('error','challenge_expired');end if;
     if d.session_hash is distinct from p->>'sessionHash' or d.state='revoked' then return jsonb_build_object('error','device_revoked');end if;
     if a.status<>'active' then return jsonb_build_object('status',a.status,'account',jsonb_build_object('id',a.user_id,'email',a.email));end if;
     if d.state<>'active' then
       if (select count(*) from studio_private.devices where user_id=a.user_id and state='active')>=a.max_devices then return jsonb_build_object('status','device_limit','account',jsonb_build_object('id',a.user_id,'email',a.email));end if;
       update studio_private.devices set state='active' where id=d.id;
     end if;
     update studio_private.devices set last_verified=now() where id=d.id;
     return jsonb_build_object('status','active','payload',jsonb_build_object('v',1,'product','kensei-studio','account',jsonb_build_object('id',a.user_id,'email',a.email),
      'deviceId',d.id,'keyDigest',d.key_digest,'issuedAt',floor(extract(epoch from now())*1000),'expiresAt',floor(extract(epoch from (now()+interval '2 days'))*1000),'revision',a.revision,'maxDevices',a.max_devices));
   end if;
   raise exception 'invalid_request';
 end if;
 if actor is null then raise exception 'unauthorized';end if;
 if op='account' then
   insert into studio_private.accounts(user_id,email) values(actor,left(p->>'email',254)) on conflict(user_id) do update set email=excluded.email;
   select * into a from studio_private.accounts where user_id=actor;
   return jsonb_build_object('account',to_jsonb(a),'admin',exists(select 1 from studio_private.admins where user_id=actor),'devices',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'state',state,'createdAt',created_at,'lastVerified',last_verified) order by created_at desc) from studio_private.devices where user_id=actor),'[]'::jsonb),
    'transfersUsed',(select count(*) from studio_private.audit l where l.actor=rpc.actor and action='self.unbind' and created_at>greatest(now()-interval '30 days',a.transfer_reset_at)));
 end if;
 if op='self.unbind' then
   perform pg_advisory_xact_lock(hashtextextended(actor::text,0));
   select * into d from studio_private.devices where id=(p->>'deviceId')::uuid and user_id=actor for update;
   if not found then raise exception 'not_found';end if;
   if d.state='revoked' then return jsonb_build_object('unbound',true);end if;
   if (select count(*) from studio_private.audit l where l.actor=rpc.actor and l.action='self.unbind' and created_at>greatest(now()-interval '30 days',(select transfer_reset_at from studio_private.accounts where user_id=rpc.actor)))>=2 then return jsonb_build_object('error','transfer_limit');end if;
   update studio_private.devices set state='revoked',session_hash=null,revoked_at=now() where id=d.id;
   insert into studio_private.audit(actor,target,action,device_id) values(actor,actor,'self.unbind',d.id);
   return jsonb_build_object('unbound',true);
 end if;
 if not exists(select 1 from studio_private.admins x where x.user_id=actor) then raise exception 'forbidden';end if;
 if op='admin.list' then
   return jsonb_build_object('users',coalesce((select jsonb_agg(x) from (select u.id,u.email,coalesce(lic.status,'pending') status,coalesce(lic.max_devices,2) max_devices,
    (select count(*) from studio_private.devices dev where dev.user_id=u.id and dev.state='active') active_devices
    from auth.users u left join studio_private.accounts lic on lic.user_id=u.id where exists(select 1 from auth.identities i where i.user_id=u.id and i.provider='google') and (coalesce(p->>'search','')='' or position(lower(p->>'search') in lower(u.email))>0) order by u.email limit 50) x),'[]'::jsonb));
 end if;
 target=(p->>'userId')::uuid;
 if not exists(select 1 from auth.identities i where i.user_id=target and i.provider='google') then raise exception 'not_found';end if;
 perform pg_advisory_xact_lock(hashtextextended(target::text,0));
 if op='admin.detail' then
   return jsonb_build_object('devices',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'state',state,'lastVerified',last_verified)) from studio_private.devices where user_id=target),'[]'::jsonb),
    'audit',coalesce((select jsonb_agg(x) from (select action,created_at,device_id,detail from studio_private.audit where studio_private.audit.target=body.target order by created_at desc limit 50)x),'[]'::jsonb));
 end if;
 if op='admin.update' then
   if p->>'status' not in ('active','suspended','revoked') or (p->>'maxDevices')::integer not between 1 and 10 then raise exception 'invalid_request';end if;
   insert into studio_private.accounts(user_id,email,status,max_devices) select u.id,u.email,p->>'status',(p->>'maxDevices')::integer from auth.users u where u.id=target
   on conflict(user_id) do update set status=excluded.status,max_devices=excluded.max_devices,revision=studio_private.accounts.revision+1,updated_at=now();
   -- Reducing a limit requires explicit per-device unbinding, never silently evicts a computer.
   if (select count(*) from studio_private.devices where user_id=target and state='active')>(p->>'maxDevices')::integer then raise exception 'unbind_first';end if;
 elsif op='admin.unbind' then
   update studio_private.devices set state='revoked',session_hash=null,revoked_at=now() where id=(p->>'deviceId')::uuid and user_id=target;
   if not found then raise exception 'not_found';end if;
 elsif op='admin.reset' then
   update studio_private.accounts set transfer_reset_at=clock_timestamp(),updated_at=now() where user_id=body.target;
 else raise exception 'invalid_request';end if;
 insert into studio_private.audit(actor,target,action,device_id,detail) values(actor,target,op,nullif(p->>'deviceId','')::uuid,p-'email');
 return jsonb_build_object('updated',true);
end $$;
revoke all on function studio_private.rpc(text,uuid,jsonb) from public,anon,authenticated;
grant usage on schema studio_private to service_role;
grant execute on function studio_private.rpc(text,uuid,jsonb) to service_role;
create function public.studio_license_rpc(operation text,actor_id uuid,body jsonb) returns jsonb language sql security invoker set search_path=pg_catalog as $$select studio_private.rpc(operation,actor_id,body)$$;
revoke all on function public.studio_license_rpc(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.studio_license_rpc(text,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
