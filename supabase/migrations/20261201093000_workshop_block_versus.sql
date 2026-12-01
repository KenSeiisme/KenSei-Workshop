begin;

create table workshop_private.block_versus_rooms (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  channel_key uuid not null default gen_random_uuid(),
  host_id uuid not null references auth.users on delete cascade,
  status text not null default 'waiting' check(status in ('waiting','playing','paused','between','finished','interrupted','closed')),
  round integer not null default 1,
  seed bigint not null default 1 check(seed between 1 and 4294967295),
  revision bigint not null default 0,
  start_at timestamptz,
  state jsonb,
  wins smallint[] not null default array[0,0]::smallint[],
  winner integer check(winner in (0,1)),
  released boolean not null default false,
  paused_at timestamptz,
  expires_at timestamptz not null default (clock_timestamp()+interval '15 minutes'),
  updated_at timestamptz not null default clock_timestamp()
);
create table workshop_private.block_versus_members (
  room_id uuid not null references workshop_private.block_versus_rooms on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  side integer not null check(side in (0,1)),
  client uuid not null,
  ready boolean not null default false,
  handling jsonb,
  sequence integer not null default 0,
  batch jsonb,
  seen_at timestamptz not null default clock_timestamp(),
  primary key(room_id,user_id),
  unique(room_id,side)
);
create index block_versus_members_user on workshop_private.block_versus_members(user_id,room_id);
alter table workshop_private.block_versus_rooms enable row level security;
alter table workshop_private.block_versus_members enable row level security;
revoke all on workshop_private.block_versus_rooms,workshop_private.block_versus_members from public,anon,authenticated;

create function workshop_private.block_live_count() returns integer
language sql stable security definer set search_path='' as $$
 select count(*)::integer from workshop_private.block_versus_rooms r
 where r.status in ('waiting','playing','paused','between','finished')
   and r.expires_at>statement_timestamp()
   and (r.status<>'paused' or r.paused_at>statement_timestamp()-interval '30 seconds')
$$;
create table workshop_private.block_versus_join_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_start timestamptz not null,
  attempts integer not null check (attempts between 1 and 11)
);
alter table workshop_private.block_versus_join_limits enable row level security;
revoke all on workshop_private.block_versus_join_limits from public,anon,authenticated;

create or replace function workshop_private.board_capacity() returns integer
language sql stable security definer set search_path='' as $$
 select workshop_private.board_live_count()+workshop_private.pong_live_count()+workshop_private.block_live_count()
 +(select count(distinct room_id)::integer from workshop_private.shared_whiteboard_members where lease_until>clock_timestamp())
$$;

-- Whiteboard also uses the common live-room lock before acquiring a new lease.
do $$
declare fn text; updated text;
begin
 fn:=pg_get_functiondef('workshop_private.whiteboard_room(text,jsonb)'::regprocedure);
 updated:=replace(fn,'workshop_private.pong_live_count()', 'workshop_private.pong_live_count()+workshop_private.block_live_count()');
 if fn=updated then raise exception 'Whiteboard capacity definition changed';end if;
 execute updated;
end $$;

create function workshop_private.block_versus_notify() returns trigger
language plpgsql set search_path='' as $$
begin
 if new.revision is distinct from old.revision and to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null then
   execute 'select realtime.send($1,$2,$3,true)'
     using jsonb_build_object('revision',new.revision),'version','block-versus:'||new.id||':'||new.channel_key;
 end if;
 return new;
end $$;
create trigger block_versus_revision after update on workshop_private.block_versus_rooms
for each row execute function workshop_private.block_versus_notify();

create function workshop_private.block_versus_channel(topic text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from workshop_private.block_versus_members m
  join workshop_private.block_versus_rooms r on r.id=m.room_id
  where m.user_id=(select auth.uid()) and r.status not in ('interrupted','closed')
    and r.expires_at>statement_timestamp() and topic='block-versus:'||r.id||':'||r.channel_key)
$$;
revoke all on function workshop_private.block_versus_channel(text) from public,anon,authenticated;
grant execute on function workshop_private.block_versus_channel(text) to authenticated;
create policy block_versus_member_receive on realtime.messages for select to authenticated
using(extension='broadcast' and workshop_private.block_versus_channel(realtime.topic()));

create function workshop_private.block_versus_snapshot(room uuid,owner uuid,controller uuid) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object(
  'id',r.id,'code',r.code,'status',r.status,'round',r.round,'revision',r.revision,'channel_key',r.channel_key,
  'start_at',r.start_at,'state',r.state,'seed',r.seed,'wins',r.wins,'winner',r.winner,'released',r.released,
  'recover_until',r.paused_at+interval '30 seconds','server_now',statement_timestamp(),
  'controller',m.client=controller,'origin',case m.side when 0 then 'invite' else 'join' end,'side',m.side,
  'sequence',m.sequence,'queued',m.batch is not null,
  'handling',(select jsonb_agg(o.handling order by o.side) from workshop_private.block_versus_members o where o.room_id=r.id),
  'batches',case when m.client=controller then (select jsonb_agg(o.batch order by o.side) from workshop_private.block_versus_members o where o.room_id=r.id) end,
  'members',(select jsonb_agg(jsonb_build_object('side',o.side,'ready',o.ready,'nickname',p.nickname,'public_id',p.public_id) order by o.side)
    from workshop_private.block_versus_members o join public.typing_profiles p on p.user_id=o.user_id where o.room_id=r.id))
 from workshop_private.block_versus_rooms r join workshop_private.block_versus_members m on m.room_id=r.id
 where r.id=room and m.user_id=owner
$$;

create function workshop_private.block_versus_sweep() returns void
language plpgsql set search_path='' as $$
declare candidate record; first_seen timestamptz; survivor integer;
begin
 update workshop_private.block_versus_rooms set status='closed',revision=revision+1,updated_at=clock_timestamp()
 where status in ('waiting','between','finished') and expires_at<=clock_timestamp();
 for candidate in select * from workshop_private.block_versus_rooms where status in ('playing','paused') for update loop
   select min(seen_at) into first_seen
      from workshop_private.block_versus_members where room_id=candidate.id;
   if candidate.status='playing' and candidate.start_at is not null and
      first_seen<clock_timestamp()-interval '5 seconds' then
     update workshop_private.block_versus_rooms set status='paused',paused_at=first_seen+interval '5 seconds',
       released=true,revision=revision+1,updated_at=clock_timestamp() where id=candidate.id;
     update workshop_private.block_versus_members set ready=false,batch=null where room_id=candidate.id;
   elsif candidate.status='paused' and candidate.paused_at<=clock_timestamp()-interval '30 seconds' then
     select case when count(*)=1 then min(side) end into survivor from workshop_private.block_versus_members
        where room_id=candidate.id and seen_at>clock_timestamp()-interval '5 seconds';
     update workshop_private.block_versus_rooms
       set status=case when survivor is null then 'interrupted' else 'finished' end,
         winner=survivor,paused_at=null,expires_at=clock_timestamp()+interval '2 minutes',
         revision=revision+1,updated_at=clock_timestamp() where id=candidate.id;
   elsif candidate.expires_at<=clock_timestamp() then
     update workshop_private.block_versus_rooms set status='interrupted',revision=revision+1,updated_at=clock_timestamp()
         where id=candidate.id;
   end if;
 end loop;
 delete from workshop_private.block_versus_rooms where status in ('closed','interrupted','finished') and updated_at<clock_timestamp()-interval '1 day';
end $$;
create or replace function workshop_private.sweep_live_games() returns void
language plpgsql set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('workshop-live-rooms',0));
 perform workshop_private.board_sweep();
 perform workshop_private.pong_sweep();
 perform workshop_private.block_versus_sweep();
end $$;

create function public.block_versus_admin(action text,owner uuid,body jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 r workshop_private.block_versus_rooms; member workshop_private.block_versus_members;
 client_id uuid:=(body->>'client')::uuid; target uuid:=(body->>'id')::uuid;
 invitation text; next_state jsonb; winning integer; scores smallint[];
 next_sequence integer; requested_round integer; now_at timestamptz:=clock_timestamp();
begin
 if owner is null or client_id is null or not exists(select 1 from public.typing_profiles where user_id=owner) then
   return jsonb_build_object('error','Your profile is not ready. Retry sign-in.');
 end if;
 if action not in ('create','join','read','ready','accept','takeover','leave','rematch','pause') or octet_length(body::text)>120000 then
   return jsonb_build_object('error','Invalid room request');
 end if;
 perform pg_advisory_xact_lock(hashtextextended('workshop-live-rooms',0));
 perform workshop_private.block_versus_sweep();
 if action='create' then
   if (select count(*) from workshop_private.block_versus_rooms where host_id=owner and updated_at>now_at-interval '1 minute')>=3 then
     return jsonb_build_object('error','Too many room attempts. Wait a minute and try again.');
   end if;
   if exists(select 1 from workshop_private.block_versus_rooms b join workshop_private.block_versus_members o on o.room_id=b.id
     where o.user_id=owner and b.status in ('waiting','playing','paused','between','finished')) then
     return jsonb_build_object('error','Leave your current room before joining another.');
   end if;
   if workshop_private.board_capacity()>=2 then
     return jsonb_build_object('error','Online capacity is busy. Close a live room or retry later.');
   end if;
   loop
     invitation:=upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
     begin
       insert into workshop_private.block_versus_rooms(code,host_id) values(invitation,owner) returning * into r;
       exit;
     exception when unique_violation then null;
     end;
   end loop;
   insert into workshop_private.block_versus_members(room_id,user_id,side,client) values(r.id,owner,0,client_id);
   return workshop_private.block_versus_snapshot(r.id,owner,client_id);
 end if;
 if action='join' then
   delete from workshop_private.block_versus_join_limits where window_start<now_at-interval '1 minute';
   insert into workshop_private.block_versus_join_limits(user_id,window_start,attempts)
     values(owner,now_at,1) on conflict(user_id) do update
     set attempts=least(11,block_versus_join_limits.attempts+1);
   if (select attempts from workshop_private.block_versus_join_limits where user_id=owner)>10 then
     return jsonb_build_object('error','Too many room attempts. Wait a minute and try again.');
   end if;
   invitation:=upper(btrim(body->>'code'));
   if invitation is null or invitation !~ '^[0-9A-F]{8}$' then return jsonb_build_object('error','Enter the eight-character room code.'); end if;
   select * into r from workshop_private.block_versus_rooms where code=invitation;
   if r.status is distinct from 'waiting' or r.expires_at<=now_at then return jsonb_build_object('error','This room has closed.'); end if;
   if exists(select 1 from workshop_private.block_versus_members where room_id=r.id and user_id=owner) then
     return workshop_private.block_versus_snapshot(r.id,owner,client_id);
   end if;
   if exists(select 1 from workshop_private.block_versus_members where room_id=r.id and side=1) then
     return jsonb_build_object('error','This room is already full.');
   end if;
   if exists(select 1 from workshop_private.block_versus_rooms b join workshop_private.block_versus_members o on o.room_id=b.id
     where o.user_id=owner and b.status in ('waiting','playing','paused','between','finished')) then
     return jsonb_build_object('error','Leave your current room before joining another.');
   end if;
   insert into workshop_private.block_versus_members(room_id,user_id,side,client) values(r.id,owner,1,client_id);
   update workshop_private.block_versus_rooms set revision=revision+1,updated_at=now_at where id=r.id;
   return workshop_private.block_versus_snapshot(r.id,owner,client_id);
 end if;
 if action='read' and target is null then
   select b.id into target from workshop_private.block_versus_rooms b join workshop_private.block_versus_members o on o.room_id=b.id
   where o.user_id=owner and b.status in ('waiting','playing','paused','between','finished') order by b.updated_at desc limit 1;
   if target is null then return '{}'::jsonb; end if;
 end if;
 select * into r from workshop_private.block_versus_rooms where id=target;
 select * into member from workshop_private.block_versus_members m where m.room_id=target and m.user_id=owner;
 if member.user_id is null then return jsonb_build_object('error','This room is private or unavailable.'); end if;
 if action='takeover' and r.status in ('waiting','playing','paused','between','finished') then
   update workshop_private.block_versus_members set client=client_id,seen_at=now_at where room_id=r.id and user_id=owner;
   if r.status='playing' then
     update workshop_private.block_versus_members set ready=false,batch=null where room_id=r.id;
     update workshop_private.block_versus_rooms set status='paused',paused_at=now_at,released=true,revision=revision+1,updated_at=now_at where id=r.id;
   else
     update workshop_private.block_versus_rooms set revision=revision+1,updated_at=now_at where id=r.id;
   end if;
   return workshop_private.block_versus_snapshot(r.id,owner,client_id);
 end if;
 if member.client<>client_id and action<>'read' then return jsonb_build_object('error','This room is controlled from another tab.'); end if;
 if member.client=client_id then
   update workshop_private.block_versus_members set seen_at=now_at where room_id=r.id and user_id=owner;
 end if;
 if r.status in ('interrupted','closed') or action='read' then return workshop_private.block_versus_snapshot(r.id,owner,client_id); end if;
 requested_round:=(body->>'round')::integer;
 if action<>'leave' and r.round is distinct from requested_round then
   return workshop_private.block_versus_snapshot(r.id,owner,client_id);
 end if;
 if action='leave' then
   update workshop_private.block_versus_rooms set status=case when r.status in ('playing','paused','between') then 'finished' else 'closed' end,
     winner=case when r.status in ('playing','paused','between') then 1-member.side else winner end,
     revision=revision+1,updated_at=now_at,expires_at=now_at+interval '2 minutes'
     where id=r.id;
 elsif action='pause' and r.status='playing' then
   update workshop_private.block_versus_members set ready=false,batch=null where room_id=r.id;
   update workshop_private.block_versus_rooms set status='paused',paused_at=now_at,released=true,revision=revision+1,updated_at=now_at where id=r.id;
 elsif (action='ready' and r.status in ('waiting','paused','between')) or (action='rematch' and r.status='finished') then
   if action='ready' and not workshop_private.block_drop_handling_valid(body->'handling') then return jsonb_build_object('error','Invalid Block Drop handling.'); end if;
   update workshop_private.block_versus_members set ready=true,
     handling=case when r.status in ('paused','finished') then handling else body->'handling' end
     where room_id=r.id and user_id=owner;
   if (select count(*) from workshop_private.block_versus_members where room_id=r.id and ready and seen_at>now_at-interval '5 seconds')=2 then
     update workshop_private.block_versus_rooms set status='playing',
       round=case when r.status in ('between','finished') then r.round+1 else r.round end,
       seed=case when r.status='paused' then r.seed else (('x'||substr(replace(gen_random_uuid()::text,'-',''),1,8))::bit(32)::bigint % 4294967295)+1 end,
       wins=case when r.status='finished' then array[0,0]::smallint[] else r.wins end,
       winner=null,paused_at=null,released=(r.status='paused'),
       state=case when r.status='paused' then r.state end,
       start_at=now_at+interval '3 seconds'-coalesce((case when r.status='paused' then (r.state->>'tick')::int end),0)*interval '1 second'/60,
       expires_at=now_at+interval '10 minutes',revision=revision+1,updated_at=now_at where id=r.id;
     update workshop_private.block_versus_members set ready=false,batch=null,
       sequence=case when r.status='paused' then sequence else 0 end where room_id=r.id;
   else
     update workshop_private.block_versus_rooms set revision=revision+1,updated_at=now_at where id=r.id;
   end if;
 elsif action='accept' and r.status='playing' then
   next_sequence:=(body->>'sequence')::int;
   if next_sequence<=member.sequence then return workshop_private.block_versus_snapshot(r.id,owner,client_id); end if;
   if (body->>'revision')::bigint is distinct from r.revision or member.batch is not null then
     return jsonb_build_object('conflict',true);
   end if;
   if next_sequence<>member.sequence+1 or (body->>'through')::int<>least(18000,coalesce((r.state->>'tick')::int,0)+15) then
     return jsonb_build_object('error','Invalid input batch.');
   end if;
   update workshop_private.block_versus_members set sequence=next_sequence,batch=body->'events' where room_id=r.id and user_id=owner;
   next_state:=body->'next';
   if jsonb_typeof(next_state)='object' then
     winning:=case when next_state->>'winner' in ('0','1') then (next_state->>'winner')::int else null end;
     scores:=r.wins;
     if winning is not null then scores[winning+1]:=scores[winning+1]+1; end if;
     update workshop_private.block_versus_rooms set state=next_state,wins=scores,released=false,
       status=case when 2=any(scores) then 'finished' when next_state->>'winner' is not null then 'between' else 'playing' end,
       winner=case when 2=any(scores) then winning end,
       expires_at=case when next_state->>'winner' is not null then now_at+interval '2 minutes' else r.expires_at end,
       revision=revision+1,updated_at=now_at where id=r.id;
     update workshop_private.block_versus_members set batch=null where room_id=r.id;
   else
     update workshop_private.block_versus_rooms set revision=revision+1,updated_at=now_at where id=r.id;
   end if;
 end if;
 return workshop_private.block_versus_snapshot(r.id,owner,client_id);
end $$;

revoke all on function workshop_private.block_live_count(),workshop_private.block_versus_snapshot(uuid,uuid,uuid),
  workshop_private.block_versus_notify(),workshop_private.block_versus_sweep(),public.block_versus_admin(text,uuid,jsonb)
  from public,anon,authenticated;
grant execute on function public.block_versus_admin(text,uuid,jsonb) to service_role;

alter table workshop_private.friend_game_invites drop constraint friend_game_invites_game_check;
alter table workshop_private.friend_game_invites add constraint friend_game_invites_game_check
  check(game in ('go','chess','xiangqi','pong','block-drop'));

alter function workshop_private.friend_room(text,uuid,uuid) rename to friend_room_before_block;
create function workshop_private.friend_room(game_key text,target_room uuid,host uuid) returns jsonb
language plpgsql stable set search_path='' as $$
declare r workshop_private.block_versus_rooms; members integer;
begin
 if game_key<>'block-drop' then return workshop_private.friend_room_before_block(game_key,target_room,host); end if;
 select * into r from workshop_private.block_versus_rooms where id=target_room and host_id=host;
 if r.id is null or r.status not in ('waiting','playing','paused','between') then return jsonb_build_object('status','closed'); end if;
 if r.expires_at<=statement_timestamp() then return jsonb_build_object('status','expired'); end if;
 select count(*) into members from workshop_private.block_versus_members where room_id=r.id;
 if members>=2 then return jsonb_build_object('status','full'); end if;
 if members<>1 or r.status<>'waiting' then return jsonb_build_object('status','closed'); end if;
 return jsonb_build_object('status','available','game',game_key,'code',r.code);
end $$;

create or replace function workshop_private.my_live_games() returns jsonb
language sql stable security definer set search_path='' as $$
 with live as (
  select jsonb_build_object('id',b.id,'game',b.game,'status',b.status,
    'rule',b.config->>'rule','size',b.config->'size','clock',b.config->'clock',
    'deadline',case b.status when 'waiting' then b.expires_at when 'ready' then b.ready_deadline end) as value,b.updated_at
  from workshop_private.board_members m join workshop_private.board_matches b on b.id=m.match_id
  where m.user_id=(select auth.uid()) and (
    (b.status='waiting' and b.expires_at>statement_timestamp()) or (b.status='ready' and b.ready_deadline>statement_timestamp())
    or b.status in ('playing','scoring','disputed'))
  union all
  select jsonb_build_object('id',p.id,'game','pong','status',p.status,
    'score',jsonb_build_array(p.score_host,p.score_guest),
    'deadline',case when p.status='paused' then least(p.expires_at,p.paused_at+interval '60 seconds') end),p.updated_at
  from workshop_private.pong_room_members m join workshop_private.pong_rooms p on p.id=m.room_id
  where m.user_id=(select auth.uid()) and p.protocol_version=2 and p.status in ('waiting','playing','paused')
   and workshop_private.pong_deadline(p,(select min(o.last_seen) from workshop_private.pong_room_members o where o.room_id=p.id))>statement_timestamp()
  union all
  select jsonb_build_object('id',r.id,'game','block-drop','status',case when r.status='between' then 'ready' else r.status end,
   'score',r.wins,'deadline',case when r.status='paused' then r.paused_at+interval '30 seconds' else r.expires_at end),r.updated_at
  from workshop_private.block_versus_members m join workshop_private.block_versus_rooms r on r.id=m.room_id
  where m.user_id=(select auth.uid()) and r.status in ('waiting','playing','paused','between')
    and r.expires_at>statement_timestamp()
 )
 select jsonb_build_object('server_now',floor(extract(epoch from statement_timestamp())*1000),
  'matches',coalesce((select jsonb_agg(value order by updated_at desc) from live),'[]'::jsonb))
$$;

revoke all on function workshop_private.friend_room(text,uuid,uuid) from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
