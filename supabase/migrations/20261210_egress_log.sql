-- Registro egress di tutti gli utenti (v18.392.0).
--
-- Prima il contatore (v18.388.0) stava solo nel localStorage di ogni browser. Ora ogni browser
-- accumula i byte di risposta delle chiamate a Supabase e li invia ogni minuto con
-- egress_registra(): un bucket per ora + utente + voce (tabella / funzione SQL / Edge Function)
-- + schermata dell'app + funzione JS che ha eseguito la chiamata. L'admin legge i riepiloghi con
-- egress_riepilogo() / egress_dettaglio() (Amministrazione → Manutenzione → Egress).
--
-- Non è il conteggio ufficiale di Supabase (niente Realtime, niente servizi esterni, solo i
-- browser che hanno la versione ≥ 18.392.0): serve a capire cosa ottimizzare.
-- Le righe oltre 45 giorni si cancellano da sole (egress_registra, ogni tanto).

create table if not exists public.egress_log (
  ora        timestamptz not null,               -- inizio dell'ora (bucket)
  utente     text        not null,               -- email, presa dal token (non dal client)
  chiave     text        not null,               -- 'tabella:x' | 'rpc:x' | 'funzione:x' | 'auth' | 'storage' | 'altro:host'
  schermo    text        not null default '',    -- 'Pianificazione › griglia', 'Dashboard › panoramica', …
  origine    text        not null default '',    -- funzioni JS che hanno fatto la chiamata, 'a ‹ b ‹ c'
  byte       bigint      not null default 0,
  chiamate   int         not null default 0,
  ultima     timestamptz not null default now(), -- ultima chiamata del bucket
  primary key (ora, utente, chiave, schermo, origine)
);
create index if not exists egress_log_chiave_ora on public.egress_log (chiave, ora desc);
comment on table public.egress_log is 'Egress per ora/utente/voce/schermata/funzione, scritto da egress_registra(), letto solo dagli admin.';

alter table public.egress_log enable row level security;
drop policy if exists egress_log_select on public.egress_log;
create policy egress_log_select on public.egress_log for select to authenticated
  using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'admin');
-- Nessuna policy di insert/update/delete: si scrive solo con egress_registra (security definer).

create or replace function public.egress_registra(p_righe jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_utente text := lower(coalesce(auth.jwt() ->> 'email', ''));
  r jsonb;
  v_ora timestamptz;
  v_ult timestamptz;
begin
  if v_utente = '' or p_righe is null or jsonb_typeof(p_righe) <> 'array' then
    return;
  end if;

  for r in select value from jsonb_array_elements(p_righe) limit 500 loop
    begin
      v_ora := date_trunc('hour', to_timestamp((r ->> 'h')::numeric / 1000.0));
      if v_ora < now() - interval '3 days' or v_ora > now() + interval '2 hours' then
        v_ora := date_trunc('hour', now());
      end if;
      v_ult := coalesce(to_timestamp(nullif(r ->> 'u', '')::numeric / 1000.0), now());
      if v_ult > now() then v_ult := now(); end if;

      insert into public.egress_log as e (ora, utente, chiave, schermo, origine, byte, chiamate, ultima)
      values (
        v_ora, v_utente,
        left(coalesce(nullif(r ->> 'k', ''), '?'), 80),
        left(coalesce(r ->> 's', ''), 60),
        left(coalesce(r ->> 'o', ''), 200),
        greatest(0, coalesce((r ->> 'b')::bigint, 0)),
        greatest(0, coalesce((r ->> 'n')::int, 0)),
        v_ult
      )
      on conflict (ora, utente, chiave, schermo, origine) do update
        set byte = e.byte + excluded.byte,
            chiamate = e.chiamate + excluded.chiamate,
            ultima = greatest(e.ultima, excluded.ultima);
    exception when others then
      null;   -- una riga malformata non deve far perdere le altre
    end;
  end loop;

  if random() < 0.02 then
    delete from public.egress_log where ora < now() - interval '45 days';
  end if;
end;
$$;

-- Riepilogo: security invoker, quindi la RLS (solo admin) decide cosa si vede.
-- p_giorni = quanti giorni (oggi compreso, ora di Roma); p_utente = filtro facoltativo.
create or replace function public.egress_riepilogo(p_giorni int default 7, p_utente text default null)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with par as (
    select (((now() at time zone 'Europe/Rome')::date - (greatest(1, least(coalesce(p_giorni, 7), 90)) - 1))::timestamp
            at time zone 'Europe/Rome') as da
  ),
  tutti as (
    select e.* from public.egress_log e, par where e.ora >= par.da
  ),
  f as (
    select * from tutti where coalesce(p_utente, '') = '' or utente = p_utente
  )
  select jsonb_build_object(
    'chiavi', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.b desc)
      from (select chiave as k, sum(byte)::bigint as b, sum(chiamate)::int as n,
                   count(distinct utente)::int as utenti, max(ultima) as ultima
            from f group by chiave) x), '[]'::jsonb),
    -- tutti gli utenti, anche con il filtro attivo: serve a riempire la tendina e la tabella «Per utente»
    'utenti', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.b desc)
      from (select utente as u, sum(byte)::bigint as b, sum(chiamate)::int as n, max(ultima) as ultima
            from tutti group by utente) x), '[]'::jsonb),
    'giorni', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.g)
      from (select ((ora at time zone 'Europe/Rome')::date)::text as g, sum(byte)::bigint as b, sum(chiamate)::int as n
            from f group by 1) x), '[]'::jsonb)
  );
$$;

-- Dettaglio di una voce: chi la usa, cosa la esegue, quando (ultime 80 fasce orarie).
create or replace function public.egress_dettaglio(p_giorni int default 7, p_chiave text default '', p_utente text default null)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with par as (
    select (((now() at time zone 'Europe/Rome')::date - (greatest(1, least(coalesce(p_giorni, 7), 90)) - 1))::timestamp
            at time zone 'Europe/Rome') as da
  ),
  f as (
    select e.* from public.egress_log e, par
    where e.ora >= par.da and e.chiave = p_chiave
      and (coalesce(p_utente, '') = '' or e.utente = p_utente)
  )
  select jsonb_build_object(
    'utenti', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.b desc)
      from (select utente as u, sum(byte)::bigint as b, sum(chiamate)::int as n, max(ultima) as ultima
            from f group by utente) x), '[]'::jsonb),
    'attivita', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.b desc)
      from (select schermo as s, origine as o, sum(byte)::bigint as b, sum(chiamate)::int as n,
                   array_agg(distinct utente) as utenti, max(ultima) as ultima
            from f group by schermo, origine order by sum(byte) desc limit 60) x), '[]'::jsonb),
    'cronologia', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.ora desc, x.ultima desc)
      from (select ora, utente as u, schermo as s, origine as o, byte as b, chiamate as n, ultima
            from f order by ora desc, ultima desc limit 80) x), '[]'::jsonb)
  );
$$;

revoke all on function public.egress_registra(jsonb) from public, anon;
revoke all on function public.egress_riepilogo(int, text) from public, anon;
revoke all on function public.egress_dettaglio(int, text, text) from public, anon;
grant execute on function public.egress_registra(jsonb) to authenticated;
grant execute on function public.egress_riepilogo(int, text) to authenticated;
grant execute on function public.egress_dettaglio(int, text, text) to authenticated;
