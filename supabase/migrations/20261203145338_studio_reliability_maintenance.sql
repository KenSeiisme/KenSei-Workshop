begin;
-- Temporary authentication records only. Licenses, installations and audit are retained.
create function studio_private.cleanup_ephemeral(batch_limit integer default 500) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare cap integer; paired integer; challenged integer; rated integer;
begin
 cap=least(1000,greatest(1,coalesce(batch_limit,500)));
 with expired as (select id from studio_private.pairings where expires_at<now()-interval '1 day' order by expires_at limit cap for update skip locked)
 delete from studio_private.pairings p using expired e where p.id=e.id;
 get diagnostics paired=row_count;
 with expired as (select id from studio_private.challenges where expires_at<now() order by expires_at limit cap for update skip locked)
 delete from studio_private.challenges c using expired e where c.id=e.id;
 get diagnostics challenged=row_count;
 with expired as (select key from studio_private.rates where window_at<now()-interval '1 day' order by window_at limit cap for update skip locked)
 delete from studio_private.rates r using expired e where r.key=e.key;
 get diagnostics rated=row_count;
 return jsonb_build_object('pairings',paired,'challenges',challenged,'rates',rated);
end $$;
revoke all on function studio_private.cleanup_ephemeral(integer) from public,anon,authenticated;
grant execute on function studio_private.cleanup_ephemeral(integer) to service_role;
-- Keep the current authorization implementation; remove only its three exact maintenance statements.
do $$ declare original text; modified text; statement text; begin
 original=pg_get_functiondef('studio_private.rpc_v012(text,uuid,jsonb)'::regprocedure);
 modified=original;
 foreach statement in array array[
  'delete from studio_private.pairings where expires_at<now()-interval ''1 day'';',
  'delete from studio_private.challenges where expires_at<now();',
  'delete from studio_private.rates where window_at<now()-interval ''1 day'';'
 ] loop
  if position(statement in modified)=0 then raise exception 'Studio maintenance source does not match expected migration';end if;
  modified=replace(modified,statement,'');
 end loop;
 execute modified;
end $$;
-- pg_cron is optional for isolated PostgreSQL fixtures. Hosted production already has it.
do $$ begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.schedule('studio-license-ephemeral','*/10 * * * *','select studio_private.cleanup_ephemeral(500)');
 end if;
end $$;
commit;
