-- v18.338.0 — Logistica: alloggi delle squadre in trasferta.
-- Client: src/js/logistica*.js (prefisso lg*), schermata «🏨 Logistica».
-- Tabelle dedicate e non staffing_state: chi gestisce gli alloggi scrive spesso e in
-- contemporanea ai pianificatori; dentro pwData un conflitto di sync farebbe perdere
-- prenotazioni, e servono permessi di scrittura diversi da quelli della Griglia.
--   lg_struttura  anagrafica alberghi/B&B/appartamenti (riferimenti e posizione)
--   lg_pernotto   una riga per PERSONA e NOTTE (notte = data della sera: la notte fra
--                 `notte` e il giorno dopo). L'assegnazione «a tutta la squadra» scrive una
--                 riga per ciascun membro: le squadre si ricompongono ogni settimana.
-- Lettura: tutti gli autenticati. Scrittura: admin, responsabile e i guest con la pagina
-- «logistica» fra le pagine visibili (la persona della logistica di solito è guest: vede
-- la Griglia in sola lettura e scrive solo qui).

create table if not exists public.lg_struttura (
  id          bigint generated always as identity primary key,
  nome        text not null check (char_length(nome) between 1 and 200),
  tipo        text not null default 'hotel' check (tipo in ('hotel', 'bnb', 'appartamento', 'altro')),
  indirizzo   text,
  comune      text,
  provincia   text,
  lat         double precision,
  lng         double precision,
  telefono    text,
  email       text,
  referente   text,
  sito        text,
  note        text check (char_length(note) <= 5000),
  attiva      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  text default (auth.jwt() ->> 'email')
);
comment on table public.lg_struttura is 'Logistica: anagrafica strutture (alberghi, B&B, appartamenti) per le squadre in trasferta.';

create table if not exists public.lg_pernotto (
  id                  bigint generated always as identity primary key,
  notte               date not null,
  operatore           text not null check (char_length(operatore) between 1 and 200),
  struttura_id        bigint not null references public.lg_struttura(id) on delete restrict,
  stato               text not null default 'confermata' check (stato in ('da_prenotare', 'richiesta', 'confermata')),
  codice_prenotazione text,
  note                text check (char_length(note) <= 2000),
  commessa            text,
  squadra             text,
  created_at          timestamptz not null default now(),
  created_by          text default (auth.jwt() ->> 'email'),
  updated_at          timestamptz not null default now(),
  updated_by          text default (auth.jwt() ->> 'email'),
  unique (notte, operatore)
);
create index if not exists lg_pernotto_notte_idx on public.lg_pernotto (notte);
create index if not exists lg_pernotto_struttura_idx on public.lg_pernotto (struttura_id);
comment on table public.lg_pernotto is 'Logistica: un pernotto per persona e notte (notte = data della sera).';

create or replace function public.lg_touch() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.jwt() ->> 'email', new.updated_by);
  return new;
end $$;

drop trigger if exists lg_struttura_touch on public.lg_struttura;
create trigger lg_struttura_touch before update on public.lg_struttura for each row execute function public.lg_touch();
drop trigger if exists lg_pernotto_touch on public.lg_pernotto;
create trigger lg_pernotto_touch before update on public.lg_pernotto for each row execute function public.lg_touch();

-- Chi può scrivere: stessa regola del client (lgPuoScrivere in src/js/logistica.js).
create or replace function public.lg_puo_scrivere() returns boolean
language sql stable security invoker set search_path = public as $$
  select coalesce(
    ((auth.jwt() -> 'user_metadata') ->> 'role') = any (array['admin', 'responsabile'])
    or (((auth.jwt() -> 'user_metadata') ->> 'role') = 'guest'
        and coalesce((auth.jwt() -> 'user_metadata' -> 'guest_pages') ? 'logistica', false)),
    false)
$$;

alter table public.lg_struttura enable row level security;
alter table public.lg_pernotto  enable row level security;

create policy lg_struttura_select on public.lg_struttura for select to authenticated using (true);
create policy lg_struttura_insert on public.lg_struttura for insert to authenticated with check (public.lg_puo_scrivere());
create policy lg_struttura_update on public.lg_struttura for update to authenticated using (public.lg_puo_scrivere());
create policy lg_struttura_delete on public.lg_struttura for delete to authenticated using (public.lg_puo_scrivere());

create policy lg_pernotto_select on public.lg_pernotto for select to authenticated using (true);
create policy lg_pernotto_insert on public.lg_pernotto for insert to authenticated with check (public.lg_puo_scrivere());
create policy lg_pernotto_update on public.lg_pernotto for update to authenticated using (public.lg_puo_scrivere());
create policy lg_pernotto_delete on public.lg_pernotto for delete to authenticated using (public.lg_puo_scrivere());

-- Realtime: la settimana aperta si aggiorna quando un collega modifica.
alter publication supabase_realtime add table public.lg_struttura;
alter publication supabase_realtime add table public.lg_pernotto;

revoke execute on function public.lg_touch() from public, anon;
revoke execute on function public.lg_puo_scrivere() from public, anon;
grant execute on function public.lg_puo_scrivere() to authenticated;
