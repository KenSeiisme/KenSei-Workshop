begin;
create or replace function public.block_versus_admin(action text,owner uuid,body jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb; target_version integer; target_status text; requested integer := coalesce((body->>'rules_version')::integer,2);
begin
 perform pg_advisory_xact_lock_shared(9020261109);
 if action='create' then
   if requested not in (2,3) or requested<workshop_private.game_rule_version('block-drop') then
     return jsonb_build_object('code','RULES_UPDATE_REQUIRED','error','Game rules changed. Reload this page before starting Public.');
   end if;
 else
   select r.rules_version,r.status into target_version,target_status from workshop_private.block_versus_rooms r
   where (action='join' and r.code=upper(body->>'code'))
      or (action<>'join' and r.id=(body->>'id')::uuid);
   if target_version>requested or (target_version=2 and workshop_private.game_rule_version('block-drop')>=3 and action in ('ready','rematch') and target_status in ('waiting','finished')) then
     return jsonb_build_object('code','RULES_UPDATE_REQUIRED','error','Game rules changed. Reload this page before starting Public.');
   end if;
 end if;
 result:=public.block_versus_admin_before_v3(action,owner,body);
 if action='create' and result ? 'id' then
   update workshop_private.block_versus_rooms set rules_version=requested where id=(result->>'id')::uuid;
   result:=workshop_private.block_versus_snapshot((result->>'id')::uuid,owner,(body->>'client')::uuid);
 end if;
 return result;
end $$;
create or replace function workshop_private.activate_block_drop_v3() returns jsonb
language plpgsql security definer set search_path='' as $$
declare removed integer; closed integer;
begin
 perform pg_advisory_xact_lock(9020261109);
 insert into workshop_private.arcade_active_version(game,version) values('block-drop',3)
 on conflict(game) do update set version=excluded.version;
 update workshop_private.block_versus_rooms set status='closed',revision=revision+1,expires_at=clock_timestamp()
 where rules_version=2 and status in ('waiting','finished');
 delete from workshop_private.game_results where game='block-drop' and version in (1,2);
 get diagnostics removed=row_count;
 update workshop_private.game_sessions set status='abandoned',result=null
 where game='block-drop' and version in (1,2);
 get diagnostics closed=row_count;
 return jsonb_build_object('version',3,'removed_results',removed,'retired_sessions',closed);
end $$;
notify pgrst,'reload schema';
commit;
