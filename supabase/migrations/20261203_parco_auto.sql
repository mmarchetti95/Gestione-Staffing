-- v18.370.0 — Logistica: parco auto.
-- Client: src/js/logistica-mezzi.js (prefisso lgMz*), dentro la schermata «🏨 Logistica».
-- Stessa scelta degli alloggi: tabelle dedicate, non staffing_state (chi gestisce i mezzi
-- scrive in contemporanea ai pianificatori, e servono i permessi della logistica).
--   lg_mezzo            anagrafica dei mezzi (targa, posti, noleggio, scadenze, km, stato)
--   lg_mezzo_settimana  assegnazione di un mezzo a una squadra per una settimana ISO
--                       (una riga per mezzo e settimana: un mezzo sta con una sola squadra
--                       alla volta; una squadra può averne più d'uno). commessa/squadra sono
--                       il nome della squadra in Griglia quella settimana; se il
--                       pianificatore la rinomina, l'assegnazione resta e la Logistica la
--                       mostra fra le «non più in Griglia» da riassegnare.
-- Lettura: tutti gli autenticati. Scrittura: lg_puo_scrivere() (admin, responsabile, guest
-- con la pagina «logistica»), definita in 20261202_logistica.sql.

create table if not exists public.lg_mezzo (
  id                  bigint generated always as identity primary key,
  targa               text not null unique check (char_length(targa) between 2 and 15),
  marca_modello       text check (char_length(marca_modello) <= 200),
  tipo                text not null default 'auto' check (tipo in ('auto', 'furgone', 'fuoristrada', 'altro')),
  posti               integer check (posti between 1 and 30),
  alimentazione       text,
  proprieta           text not null default 'noleggio' check (proprieta in ('proprieta', 'noleggio', 'leasing')),
  fornitore           text,
  contratto_fine      date,
  km_contratto        integer check (km_contratto >= 0),
  carta_carburante    text,
  telepass            text,
  dotazioni           text check (char_length(dotazioni) <= 2000),
  sede                text,
  stato               text not null default 'disponibile' check (stato in ('disponibile', 'officina', 'fuori_servizio')),
  scad_assicurazione  date,
  scad_bollo          date,
  scad_revisione      date,
  tagliando_data      date,
  tagliando_km        integer check (tagliando_km >= 0),
  km_attuali          integer check (km_attuali >= 0),
  km_letti_il         date,
  gomme_invernali     boolean,            -- null = non indicato (nessun avviso)
  note                text check (char_length(note) <= 5000),
  attivo              boolean not null default true,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  updated_by          text default (auth.jwt() ->> 'email')
);
comment on table public.lg_mezzo is 'Logistica: anagrafica del parco auto (mezzi delle squadre).';

create table if not exists public.lg_mezzo_settimana (
  id          bigint generated always as identity primary key,
  anno        integer not null check (anno between 2000 and 2100),
  week        integer not null check (week between 1 and 53),
  mezzo_id    bigint not null references public.lg_mezzo(id) on delete restrict,
  commessa    text not null check (char_length(commessa) between 1 and 200),
  squadra     text not null check (char_length(squadra) between 1 and 200),
  autisti     text[] not null default '{}',
  km_inizio   integer check (km_inizio >= 0),
  km_fine     integer check (km_fine >= 0),
  note        text check (char_length(note) <= 2000),
  created_at  timestamptz not null default now(),
  created_by  text default (auth.jwt() ->> 'email'),
  updated_at  timestamptz not null default now(),
  updated_by  text default (auth.jwt() ->> 'email'),
  unique (anno, week, mezzo_id)
);
create index if not exists lg_mezzo_settimana_sett_idx on public.lg_mezzo_settimana (anno, week);
create index if not exists lg_mezzo_settimana_mezzo_idx on public.lg_mezzo_settimana (mezzo_id);
comment on table public.lg_mezzo_settimana is 'Logistica: mezzo assegnato a una squadra per una settimana ISO (una riga per mezzo e settimana).';

drop trigger if exists lg_mezzo_touch on public.lg_mezzo;
create trigger lg_mezzo_touch before update on public.lg_mezzo for each row execute function public.lg_touch();
drop trigger if exists lg_mezzo_settimana_touch on public.lg_mezzo_settimana;
create trigger lg_mezzo_settimana_touch before update on public.lg_mezzo_settimana for each row execute function public.lg_touch();

alter table public.lg_mezzo           enable row level security;
alter table public.lg_mezzo_settimana enable row level security;

create policy lg_mezzo_select on public.lg_mezzo for select to authenticated using (true);
create policy lg_mezzo_insert on public.lg_mezzo for insert to authenticated with check (public.lg_puo_scrivere());
create policy lg_mezzo_update on public.lg_mezzo for update to authenticated using (public.lg_puo_scrivere());
create policy lg_mezzo_delete on public.lg_mezzo for delete to authenticated using (public.lg_puo_scrivere());

create policy lg_mezzo_settimana_select on public.lg_mezzo_settimana for select to authenticated using (true);
create policy lg_mezzo_settimana_insert on public.lg_mezzo_settimana for insert to authenticated with check (public.lg_puo_scrivere());
create policy lg_mezzo_settimana_update on public.lg_mezzo_settimana for update to authenticated using (public.lg_puo_scrivere());
create policy lg_mezzo_settimana_delete on public.lg_mezzo_settimana for delete to authenticated using (public.lg_puo_scrivere());

alter publication supabase_realtime add table public.lg_mezzo;
alter publication supabase_realtime add table public.lg_mezzo_settimana;
