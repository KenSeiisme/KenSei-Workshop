begin;

-- The canonical engine still runs at 60 Hz. Exchange one second of input per
-- confirmed window so network round trips cannot throttle simulation speed.
do $$
declare original text; updated text;
begin
  original := pg_get_functiondef('public.block_versus_admin(text,uuid,jsonb)'::regprocedure);
  updated := replace(original, 'coalesce((r.state->>''tick'')::int,0)+15', 'coalesce((r.state->>''tick'')::int,0)+60');
  if original = updated then
    raise exception 'Block Drop input-window definition changed';
  end if;
  execute updated;
end $$;

notify pgrst, 'reload schema';
commit;
