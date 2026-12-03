begin;

create table studio_private.access_requests (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references studio_private.accounts(user_id),
 status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
 note text not null default '' check (char_length(note)<=500),
 reply text not null default '' check (char_length(reply)<=500),
 version integer not null default 1 check (version>0),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 decided_at timestamptz, decided_by uuid references auth.users(id)
);
create unique index access_requests_one_pending on studio_private.access_requests(user_id) where status='pending';
create index access_requests_user_history on studio_private.access_requests(user_id,created_at desc,id);
create index access_requests_review_queue on studio_private.access_requests(status,created_at,id);
create index access_requests_decided_by on studio_private.access_requests(decided_by) where decided_by is not null;
alter table studio_private.access_requests enable row level security;
revoke all on studio_private.access_requests from public,anon,authenticated;

create function studio_private.request_json(r studio_private.access_requests) returns jsonb
language sql stable security invoker set search_path=pg_catalog as $$
 select jsonb_build_object('id',r.id,'status',r.status,'note',r.note,'reply',r.reply,'version',r.version,
 'createdAt',r.created_at,'updatedAt',r.updated_at,'decidedAt',r.decided_at)
$$;
create function studio_private.request_summary(uid uuid) returns jsonb
language sql stable security invoker set search_path=pg_catalog as $$
 select studio_private.request_json(r) from studio_private.access_requests r where r.user_id=uid order by r.created_at desc,r.id desc limit 1
$$;
revoke all on function studio_private.request_json(studio_private.access_requests) from public,anon,authenticated,service_role;
revoke all on function studio_private.request_summary(uuid) from public,anon,authenticated,service_role;

-- Preserve the tested 0.12 protocol. New operations share its account locks and ACL.
create function studio_private.rpc_v012(op text,actor uuid,p jsonb) returns jsonb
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
    'transfersUsed',(select count(*) from studio_private.audit l where l.actor=rpc_v012.actor and action='self.unbind' and created_at>greatest(now()-interval '30 days',a.transfer_reset_at)));
 end if;
 if op='self.unbind' then
   perform pg_advisory_xact_lock(hashtextextended(actor::text,0));
   select * into d from studio_private.devices where id=(p->>'deviceId')::uuid and user_id=actor for update;
   if not found then raise exception 'not_found';end if;
   if d.state='revoked' then return jsonb_build_object('unbound',true);end if;
   if (select count(*) from studio_private.audit l where l.actor=rpc_v012.actor and l.action='self.unbind' and created_at>greatest(now()-interval '30 days',(select transfer_reset_at from studio_private.accounts where user_id=rpc_v012.actor)))>=2 then return jsonb_build_object('error','transfer_limit');end if;
   update studio_private.devices set state='revoked',session_hash=null,revoked_at=now() where id=d.id;
   insert into studio_private.audit(actor,target,action,device_id) values(actor,actor,'self.unbind',d.id);
   return jsonb_build_object('unbound',true);
 end if;
 if not exists(select 1 from studio_private.admins x where x.user_id=actor) then raise exception 'forbidden';end if;
 if op='admin.list' then
   return jsonb_build_object('users',coalesce((select jsonb_agg(x) from (select u.id,u.email,coalesce(lic.status,'revoked') status,coalesce(lic.max_devices,2) max_devices,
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
revoke all on function studio_private.rpc_v012(text,uuid,jsonb) from public,anon,authenticated,service_role;

create or replace function studio_private.rpc(op text,actor uuid,p jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare result jsonb; req studio_private.access_requests; a studio_private.accounts; dev studio_private.devices;
 target_uid uuid; old_access jsonb; desired text; seats integer; affected integer; page_offset integer;
 page_filter text; needle text; rows jsonb; total bigint;
begin
 if p is null or jsonb_typeof(p)<>'object' or octet_length(p::text)>16000 then raise exception 'invalid_request';end if;

 if op='account' then
  result=studio_private.rpc_v012(op,actor,p);
  return result||jsonb_build_object('request',studio_private.request_summary(actor),
   'requests',coalesce((select jsonb_agg(studio_private.request_json(r) order by r.created_at desc,r.id desc) from
    (select * from studio_private.access_requests x where x.user_id=actor order by x.created_at desc,x.id desc limit 10) r),'[]'::jsonb),
   'pendingRequestCount',case when exists(select 1 from studio_private.admins m where m.user_id=actor) then (select count(*) from studio_private.access_requests r where r.status='pending') else null end);
 end if;

 if op='lease.issue' then
  result=studio_private.rpc_v012(op,actor,p);
  if result?'error' then return result;end if;
  select * into dev from studio_private.devices d where d.id=(p->>'deviceId')::uuid and d.session_hash=p->>'sessionHash';
  if not found then return jsonb_build_object('error','signed_out');end if;
  select * into a from studio_private.accounts x where x.user_id=dev.user_id;
  return result||jsonb_build_object('summary',jsonb_build_object(
   'device',jsonb_build_object('id',dev.id,'name',dev.name,'state',dev.state),
   'activeDevices',(select count(*) from studio_private.devices d where d.user_id=a.user_id and d.state='active'),
   'maxDevices',a.max_devices,'request',studio_private.request_summary(a.user_id),
   'lastVerifiedAt',case when dev.last_verified is not null then floor(extract(epoch from dev.last_verified)*1000) end));
 end if;

 if op in ('request.save','request.cancel','self.rename') then
  if actor is null then raise exception 'unauthorized';end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,0));
  if op='self.rename' then
   if char_length(trim(p->>'name')) not between 1 and 60 then raise exception 'invalid_request';end if;
   select * into dev from studio_private.devices d where d.id=(p->>'deviceId')::uuid and d.user_id=actor for update;
   if not found then raise exception 'not_found';end if;
   update studio_private.devices d set name=trim(p->>'name') where d.id=dev.id;
   insert into studio_private.audit(actor,target,action,device_id,detail) values(actor,actor,'self.rename',dev.id,jsonb_build_object('before',dev.name,'after',trim(p->>'name')));
   return jsonb_build_object('updated',true);
  end if;
  insert into studio_private.accounts(user_id,email) values(actor,left(p->>'email',254)) on conflict(user_id) do update set email=excluded.email;
  select * into a from studio_private.accounts x where x.user_id=actor;
  if op='request.save' then
   if a.status='active' then raise exception 'already_authorized';end if;
   if char_length(coalesce(p->>'note',''))>500 then raise exception 'invalid_request';end if;
   select * into req from studio_private.access_requests r where r.user_id=actor and r.status='pending' for update;
   if found then
    if p->>'id' is null and req.note=coalesce(p->>'note','') then return jsonb_build_object('request',studio_private.request_json(req));end if;
    if req.id is distinct from nullif(p->>'id','')::uuid or req.version is distinct from (p->>'version')::integer then raise exception 'conflict';end if;
    update studio_private.access_requests r set note=coalesce(p->>'note',''),version=r.version+1,updated_at=clock_timestamp() where r.id=req.id returning * into req;
   else
    if p->>'id' is not null then raise exception 'conflict';end if;
    insert into studio_private.access_requests(user_id,note) values(actor,coalesce(p->>'note','')) returning * into req;
   end if;
   insert into studio_private.audit(actor,target,action,detail) values(actor,actor,'request.save',jsonb_build_object('requestId',req.id,'version',req.version));
  else
   update studio_private.access_requests r set status='cancelled',version=r.version+1,updated_at=clock_timestamp()
    where r.id=(p->>'id')::uuid and r.user_id=actor and r.status='pending' and r.version=(p->>'version')::integer returning * into req;
   if not found then raise exception 'conflict';end if;
   insert into studio_private.audit(actor,target,action,detail) values(actor,actor,'request.cancel',jsonb_build_object('requestId',req.id,'version',req.version));
  end if;
  return jsonb_build_object('request',studio_private.request_json(req));
 end if;

 if op in ('admin.requests','admin.review','admin.update') or (op='admin.list' and p->>'paged'='true') then
  if actor is null then raise exception 'unauthorized';end if;
  if not exists(select 1 from studio_private.admins m where m.user_id=actor) then raise exception 'forbidden';end if;
  if op='admin.requests' or op='admin.list' then
   page_offset=coalesce((p->>'offset')::integer,0);needle=lower(coalesce(p->>'search',''));page_filter=coalesce(p->>'filter','');
   if page_offset<0 or page_offset>100000 then raise exception 'invalid_request';end if;
   if op='admin.requests' then
    if page_filter not in ('','pending','approved','rejected','cancelled') then raise exception 'invalid_request';end if;
    select count(*) into total from studio_private.access_requests r join studio_private.accounts x on x.user_id=r.user_id
     where (page_filter='' or r.status=page_filter) and (needle='' or position(needle in lower(x.email))>0);
    select coalesce(jsonb_agg(row_data order by created_at,id),'[]'::jsonb) into rows from (
     select r.created_at,r.id,studio_private.request_json(r)||jsonb_build_object('userId',r.user_id,'email',x.email,'accountStatus',x.status,'maxDevices',x.max_devices,
     'activeDevices',(select count(*) from studio_private.devices d where d.user_id=x.user_id and d.state='active')) row_data
     from studio_private.access_requests r join studio_private.accounts x on x.user_id=r.user_id
     where (page_filter='' or r.status=page_filter) and (needle='' or position(needle in lower(x.email))>0)
     order by r.created_at,r.id limit 25 offset page_offset) page;
    return jsonb_build_object('requests',rows,'total',total,'offset',page_offset,'limit',25,
     'pendingCount',(select count(*) from studio_private.access_requests r where r.status='pending'));
   end if;
   if page_filter not in ('','pending','active','suspended','revoked') then raise exception 'invalid_request';end if;
   select count(*) into total from auth.users u left join studio_private.accounts x on x.user_id=u.id
    where exists(select 1 from auth.identities i where i.user_id=u.id and i.provider='google')
    and (page_filter='' or coalesce(x.status,'revoked')=page_filter) and (needle='' or position(needle in lower(u.email))>0);
   select coalesce(jsonb_agg(row_data order by email,id),'[]'::jsonb) into rows from (
    select u.email,u.id,jsonb_build_object('id',u.id,'email',u.email,'status',coalesce(x.status,'revoked'),'max_devices',coalesce(x.max_devices,2),
     'active_devices',(select count(*) from studio_private.devices d where d.user_id=u.id and d.state='active')) row_data
    from auth.users u left join studio_private.accounts x on x.user_id=u.id
    where exists(select 1 from auth.identities i where i.user_id=u.id and i.provider='google')
    and (page_filter='' or coalesce(x.status,'revoked')=page_filter) and (needle='' or position(needle in lower(u.email))>0)
    order by u.email,u.id limit 25 offset page_offset) page;
   return jsonb_build_object('users',rows,'total',total,'offset',page_offset,'limit',25);
  end if;

  if op='admin.review' then
   select r.user_id into target_uid from studio_private.access_requests r where r.id=(p->>'id')::uuid;
   if not found then raise exception 'not_found';end if;
  else target_uid=(p->>'userId')::uuid;end if;
  perform pg_advisory_xact_lock(hashtextextended(target_uid::text,0));
  if not exists(select 1 from auth.identities i where i.user_id=target_uid and i.provider='google') then raise exception 'not_found';end if;
  if op='admin.review' then
   select * into req from studio_private.access_requests r where r.id=(p->>'id')::uuid for update;
   if req.status<>'pending' or req.version is distinct from (p->>'version')::integer then raise exception 'conflict';end if;
   if p->>'decision' not in ('approved','rejected') or char_length(coalesce(p->>'reply',''))>500 then raise exception 'invalid_request';end if;
   if p->>'decision'='rejected' then
    update studio_private.access_requests r set status='rejected',reply=coalesce(p->>'reply',''),version=r.version+1,updated_at=clock_timestamp(),decided_at=clock_timestamp(),decided_by=actor where r.id=req.id returning * into req;
    insert into studio_private.audit(actor,target,action,detail) values(actor,target_uid,'request.rejected',jsonb_build_object('requestId',req.id,'version',req.version,'reply',req.reply));
    return jsonb_build_object('updated',true,'request',studio_private.request_json(req));
   end if;
   desired='active';
  else desired=p->>'status';end if;
  seats=(p->>'maxDevices')::integer;
  if desired not in ('active','suspended','revoked') or seats not between 1 and 10 or seats is null then raise exception 'invalid_request';end if;
  if (select count(*) from studio_private.devices d where d.user_id=target_uid and d.state='active')>seats then raise exception 'unbind_first';end if;
  select jsonb_build_object('status',x.status,'maxDevices',x.max_devices) into old_access from studio_private.accounts x where x.user_id=target_uid for update;
  old_access=coalesce(old_access,jsonb_build_object('status','revoked','maxDevices',2));
  insert into studio_private.accounts(user_id,email,status,max_devices) select u.id,u.email,desired,seats from auth.users u where u.id=target_uid
   on conflict(user_id) do update set status=excluded.status,max_devices=excluded.max_devices,revision=studio_private.accounts.revision+1,updated_at=clock_timestamp();
  if desired='active' then
   update studio_private.access_requests r set status='approved',reply=coalesce(p->>'reply',''),version=r.version+1,updated_at=clock_timestamp(),decided_at=clock_timestamp(),decided_by=actor
    where r.user_id=target_uid and r.status='pending' returning * into req;
  end if;
  insert into studio_private.audit(actor,target,action,detail) values(actor,target_uid,'admin.update',jsonb_build_object('before',old_access,'after',jsonb_build_object('status',desired,'maxDevices',seats),'status',desired,'maxDevices',seats,'requestId',req.id));
  return jsonb_build_object('updated',true,'request',studio_private.request_summary(target_uid));
 end if;

 return studio_private.rpc_v012(op,actor,p);
end $$;
revoke all on function studio_private.rpc(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function studio_private.rpc(text,uuid,jsonb) to service_role;
create or replace function public.studio_license_rpc(operation text,actor_id uuid,body jsonb) returns jsonb
language sql security invoker set search_path=pg_catalog as $$select studio_private.rpc(operation,actor_id,body)$$;
revoke all on function public.studio_license_rpc(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.studio_license_rpc(text,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
