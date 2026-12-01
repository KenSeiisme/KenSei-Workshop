begin;
alter table workshop_private.game_sessions add column handling jsonb;

create function workshop_private.block_drop_handling_valid(config jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
declare key text; value numeric;
begin
  if jsonb_typeof(config) is distinct from 'object' then return false; end if;
  foreach key in array array['das','arr','dcd','sdf'] loop
    if jsonb_typeof(config->key) is distinct from 'number' then return false; end if;
    value:=(config->>key)::numeric;
    if value<>trunc(value) or
       value not between (case when key='sdf' then 1 else 0 end) and
                         (case key when 'das' then 18 when 'sdf' then 40 else 6 end)
    then return false; end if;
  end loop;
  return true;
end $$;
revoke all on function workshop_private.block_drop_handling_valid(jsonb) from public,anon,authenticated;

create or replace function workshop_private.game_mode(game text,difficulty text) returns boolean language sql immutable set search_path='' as $$
 select coalesce(case
 when game='2048' then difficulty='classic'
 when game='minesweeper' then difficulty in ('beginner','intermediate','expert')
 when game='snake' then difficulty in ('slow','normal','fast')
 when game in ('memory-match','sudoku','nonogram') then difficulty in ('easy','normal','hard')
 when game in ('block-puzzle','brick-breaker') then difficulty='classic'
 when game='block-drop' then difficulty in ('classic','sprint','score','practice','custom')
 when game in ('connect-four','reversi') then difficulty in ('ai-easy','ai-normal','ai-hard','local')
 else false end,false)
$$;
create or replace function workshop_private.games_admin_before_hub(action text,owner uuid,body jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare s workshop_private.game_sessions; elapsed bigint; r jsonb; qualifies boolean;
begin
 if owner is null or not exists(select 1 from auth.users where id=owner) then raise exception 'Invalid account';end if;
 perform pg_advisory_xact_lock(hashtextextended(owner::text,19));
 if action='start' then
  if not workshop_private.ranked_game(body->>'game') or not workshop_private.game_mode(body->>'game',body->>'difficulty') or (body->>'seed')::bigint not between 1 and 4294967295 then raise exception 'Invalid game';end if;
  if (select count(*) from workshop_private.game_sessions where user_id=owner and started_at>clock_timestamp()-interval '1 minute')>=12 then raise exception 'Too many starts. Wait a minute and try again';end if;
  update workshop_private.game_sessions set status='abandoned' where user_id=owner and status='active';
  insert into workshop_private.game_sessions(user_id,game,difficulty,seed,version,handling)
  values(owner,body->>'game',body->>'difficulty',(body->>'seed')::bigint,
    workshop_private.game_rule_version(body->>'game'),
    case when body->>'game'='block-drop' and body->>'rules_version'='2' then body->'handling' end) returning * into s;
  return jsonb_build_object('id',s.id,'game',s.game,'difficulty',s.difficulty,'version',s.version,'seed',s.seed,'started_at',s.started_at,'expires_at',s.expires_at);
 end if;
 select * into s from workshop_private.game_sessions where id=(body->>'session_id')::uuid and user_id=owner for update;
 if not found then raise exception 'Game session not found';end if;
 if action='abandon' then
  update workshop_private.game_sessions set status='abandoned' where id=s.id and status='active';return jsonb_build_object('abandoned',true);
 end if;
 if action not in ('read','finish') then raise exception 'Unknown game operation';end if;
 if s.status='completed' then return to_jsonb(s);end if;
 if s.status<>'active' or s.expires_at<clock_timestamp() then raise exception 'This Public session expired or was interrupted';end if;
 if action='read' then
  if s.verification_attempts>=12 then raise exception 'Too many verification attempts';end if;
  update workshop_private.game_sessions set verification_attempts=verification_attempts+1 where id=s.id;
  return to_jsonb(s);
 end if;
 elapsed:=greatest(1,floor(extract(epoch from(clock_timestamp()-s.started_at))*1000)::bigint);
 if jsonb_typeof(body->'metrics') is distinct from 'object' or (body->'metrics'->>'score')::bigint not between 0 and 2147483647 or (body->'metrics'->>'moves')::integer not between 0 and 20000 or (body->'metrics'->>'max_tile')::bigint not between 0 and 2147483647 or jsonb_typeof(body->'metrics'->'won') is distinct from 'boolean' then raise exception 'Invalid verified result';end if;
 if s.game='block-drop' and s.version=2 then
   if jsonb_typeof(body->'metrics'->'elapsed_ms') is distinct from 'number' or
      (body->'metrics'->>'elapsed_ms')::numeric not between 1 and elapsed+250 then
      raise exception 'Invalid verified elapsed time';
   end if;
   elapsed:=(body->'metrics'->>'elapsed_ms')::bigint;
 end if;
 qualifies:=(s.game not in ('minesweeper','memory-match','sudoku','nonogram') and not(s.game='block-drop' and s.difficulty='sprint')) or (body->'metrics'->>'won')::boolean;
 if s.game='block-drop' and (coalesce(jsonb_typeof(body->'metrics'->'lines'),'')<>'number' or (body->'metrics'->>'lines')::numeric not between 0 and 80000 or trunc((body->'metrics'->>'lines')::numeric)<>(body->'metrics'->>'lines')::numeric) then raise exception 'Invalid verified line count';end if;
 r:=body->'metrics'||jsonb_build_object('elapsed_ms',elapsed,'qualified',qualifies,'game',s.game,'difficulty',s.difficulty,'version',s.version);
 if qualifies then
  insert into workshop_private.game_results(session_id,user_id,game,difficulty,version,score,max_tile,moves,elapsed_ms,summary) values(s.id,owner,s.game,s.difficulty,s.version,(r->>'score')::bigint,(r->>'max_tile')::bigint,(r->>'moves')::integer,elapsed,jsonb_build_object('won',(r->>'won')::boolean)||case when s.game='block-drop' then jsonb_build_object('lines',(r->>'lines')::integer) else '{}'::jsonb end);
  r:=r||jsonb_build_object('new_achievements',workshop_private.grant_game_achievements(owner));
 else r:=r||jsonb_build_object('reason','Only completed wins qualify for this game. Your private result is saved.');end if;
 update workshop_private.game_sessions set status='completed',result=r where id=s.id returning * into s;
 return to_jsonb(s);
end $$;
create or replace function workshop_private.games_admin(action text,owner uuid,body jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare run workshop_private.game_sessions;
begin
  perform pg_advisory_xact_lock_shared(9020261109);
  if action='start' and body->>'game'='block-drop' then
    if coalesce(body->>'rules_version','1')<>workshop_private.game_rule_version('block-drop')::text
     or body->>'difficulty' not in ('classic','sprint','score')
     or (coalesce(body->>'rules_version','1')='1' and body->>'difficulty'='score')
    then
      return jsonb_build_object('code','RULES_UPDATE_REQUIRED','error','Game rules changed. Reload this page before starting Public.');
    end if;
    if body->>'rules_version'='2' and not workshop_private.block_drop_handling_valid(body->'handling') then
      raise exception 'Invalid Block Drop handling.';
    end if;
  elsif action='start' and body->>'game' in ('snake','brick-breaker') then
    if coalesce(body->>'rules_version',workshop_private.game_rule_version(body->>'game')::text)
      <> workshop_private.game_rule_version(body->>'game')::text
      or (body->>'game'='snake' and workshop_private.game_rule_version('snake')=2
          and body->>'difficulty' is distinct from 'normal') then
      return jsonb_build_object('code','RULES_UPDATE_REQUIRED','error','Game rules changed. Reload this page before starting Public.');
    end if;
  elsif action in ('read','finish') then
    select * into run from workshop_private.game_sessions
      where id=(body->>'session_id')::uuid and user_id=owner;
    if ((run.game='snake' and workshop_private.game_rule_version(run.game)=2 and run.version<2)
        or (run.game='brick-breaker' and workshop_private.game_rule_version(run.game)>=3
          and run.version<workshop_private.game_rule_version(run.game))) then
      return jsonb_build_object('code','RULES_UPDATE_REQUIRED','error','Game rules changed. Reload this page before starting Public.');
    end if;
  end if;
  return workshop_private.games_admin_before_hub(action,owner,body);
end $$;

create or replace function workshop_private.validate_game_save(kind text,payload jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare saved_version text := payload->'state'->>'version';
begin
  if payload->>'game'='block-drop' and saved_version='2' then
    if not workshop_private.block_drop_handling_valid(payload->'state'->'handling') or
       jsonb_typeof(payload->'state'->'board') is distinct from 'array' or
       jsonb_array_length(payload->'state'->'board')<>240 then
      raise exception 'Invalid Block Drop save.';
    end if;
    return workshop_private.validate_game_save_before_hub(kind,jsonb_set(payload,'{state,version}','1'))
      || jsonb_build_object('state',payload->'state');
  end if;
  if (payload->>'game'='snake' and saved_version='2') or
     (payload->>'game'='brick-breaker' and saved_version in ('3','4')) then
    return workshop_private.validate_game_save_before_hub(kind,jsonb_set(payload,'{state,version}','1'))
      || jsonb_build_object('state',payload->'state');
  end if;
  return workshop_private.validate_game_save_before_hub(kind,payload);
end $$;

create or replace function workshop_private.game_board_version(game_slug text,difficulty_slug text,rules_version integer) returns jsonb language plpgsql security definer stable set search_path='' as $$
declare output jsonb;
begin
 if game_slug='block-drop' and (difficulty_slug not in ('classic','sprint','score')
    or (difficulty_slug='score' and rules_version<>2)) then raise exception 'Invalid game or difficulty';end if;
 if game_slug='brick-breaker' and workshop_private.game_rule_version(game_slug)>=4
   and rules_version is distinct from workshop_private.game_rule_version(game_slug) then
   raise exception 'Invalid game or difficulty';
 end if;
 if rules_version is null or rules_version not in (1,workshop_private.game_rule_version(game_slug)) or not workshop_private.ranked_game(game_slug) or not workshop_private.game_mode(game_slug,difficulty_slug) then raise exception 'Invalid game or difficulty';end if;
 with candidates as (
  select r.*,case when r.game='block-drop' then case when r.difficulty in ('classic','score') then -r.score else r.elapsed_ms end else workshop_private.game_order_1(r.game,r.score,r.moves,r.elapsed_ms) end as k1,
  case when r.game='block-drop' and r.difficulty in ('classic','score') then -coalesce((r.summary->>'lines')::bigint,0) else workshop_private.game_order_2(r.game,r.max_tile,r.elapsed_ms) end as k2
  from workshop_private.game_results r where r.game=game_slug and r.difficulty=difficulty_slug and r.version=rules_version
 ), best as (select distinct on(user_id) * from candidates order by user_id,k1,k2,achieved_at,session_id),
 ranked as (select *,row_number() over(order by k1,k2,achieved_at,user_id) as rank from best),
 safe as (select r.rank,p.public_id,p.nickname,workshop_private.profile_json(p)-'bio' as profile,r.score,r.max_tile,r.moves,r.elapsed_ms,r.achieved_at,r.difficulty,r.summary,coalesce((r.summary->>'lines')::integer,0) as lines,r.user_id=auth.uid() as is_me from ranked r join public.typing_profiles p on p.user_id=r.user_id)
 select jsonb_build_object('version',rules_version,'top',coalesce((select jsonb_agg(to_jsonb(s)-'is_me' order by rank) from safe s where rank<=50),'[]'::jsonb),'me',(select to_jsonb(s)-'is_me' from safe s where is_me)) into output;
 return output;
end $$;

-- Deployment calls this after the compatible Edge and v2 frontend are ready.
-- Existing v1 sessions, scores and receipts remain valid.
create function workshop_private.activate_block_drop_v2() returns void
language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(9020261109);
  insert into workshop_private.arcade_active_version(game,version) values('block-drop',2)
  on conflict(game) do update set version=excluded.version;
end $$;
revoke all on function workshop_private.activate_block_drop_v2() from public,anon,authenticated;
commit;
