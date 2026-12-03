-- Aree aziendali (v18.369.0) — PARTE 1 di 2: non cambia ancora nessun permesso.
--
-- 1) Copia ruolo e pagine guest da user_metadata (modificabile dall'utente stesso con
--    auth.updateUser) ad app_metadata (solo service_role). La parte 2
--    (20261204_ruoli_app_metadata.sql) sposta poi RLS e funzioni su app_metadata: va applicata
--    DOPO questa e dopo che i token in circolo sono stati rinnovati (≥ 1 ora, o tutti hanno
--    ricaricato la pagina con il client v18.369.0, che rinnova da solo il token se manca il ruolo).
-- 2) Tabella app_aree: un'area aziendale = elenco delle voci visibili (stesse chiavi di
--    sbCanSeePage / SB_FN_FUNZIONI in src/js/sb-funzioni.js) + pagina iniziale. Gli utenti
--    stanno in app_metadata.aree (array di id), scritto solo dalla Edge Function admin-users.
--    È solo interfaccia: chi vede cosa non è un permesso sui dati (scelta dell'utente).

update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
  || jsonb_build_object(
       'role', coalesce(raw_user_meta_data ->> 'role', 'operatore'),
       'guest_pages', coalesce(raw_user_meta_data -> 'guest_pages', '[]'::jsonb))
where raw_app_meta_data ->> 'role' is null;

create table if not exists public.app_aree (
  id text primary key check (id ~ '^[a-z0-9_-]{1,40}$'),
  nome text not null,
  icona text not null default '🏢',
  descrizione text not null default '',
  tutte boolean not null default false,          -- vede tutto, anche le voci aggiunte in futuro
  voci text[] not null default '{}',             -- chiavi visibili (se tutte = false)
  home text not null default '',                 -- pagina iniziale: 'dashboard', 'weekly:griglia', 'mappa', …
  ordine int not null default 0,
  aggiornato_da text default (auth.jwt() ->> 'email'),
  aggiornato_il timestamptz not null default now()
);
comment on table public.app_aree is 'Aree aziendali: voci di menu/strumenti visibili e pagina iniziale. Membri in auth.users.app_metadata.aree. Tutti leggono, solo admin scrive.';
alter table public.app_aree enable row level security;
create policy app_aree_select on public.app_aree for select to authenticated using (true);
create policy app_aree_insert on public.app_aree for insert to authenticated
  with check (((auth.jwt() -> 'app_metadata') ->> 'role') = 'admin');
create policy app_aree_update on public.app_aree for update to authenticated
  using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'admin')
  with check (((auth.jwt() -> 'app_metadata') ->> 'role') = 'admin');
create policy app_aree_delete on public.app_aree for delete to authenticated
  using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'admin');
alter publication supabase_realtime add table public.app_aree;

-- Aree iniziali scelte dall'utente il 2026-12-03 (voci proposte, si cambiano dall'app).
insert into public.app_aree (id, nome, icona, descrizione, tutte, voci, home, ordine) values
  ('rilievi', 'Rilievi', '📐', 'Reparto rilievi: tutta l''app.', true, '{}', 'weekly:griglia', 10),
  ('logistica', 'Logistica', '🏨', 'Alloggi delle squadre in trasferta.', false,
    array['logistica', 'mappa', 'weekly:griglia', 'weekly:ferie', 'griglia:meteo-settimana', 'griglia:note-variazioni'],
    'logistica', 20),
  ('direzione-lavori', 'Direzione Lavori', '🏗️', 'Commesse, conformità, pianificazione e mappa.', false,
    array['dashboard', 'dashboard:kpi', 'dashboard:gantt', 'dashboard:gap', 'dashboard:attestati', 'dashboard:limitazioni', 'dashboard:dpi',
          'mappa', 'weekly:griglia', 'weekly:ferie', 'griglia:meteo-settimana', 'griglia:note-variazioni', 'weekly:meteo-storico',
          'diario', 'generale:assistente-ai'],
    'dashboard', 30),
  ('hr', 'Amministrazione / HR', '👥', 'Ferie, operatori, fornitori e conformità.', false,
    array['dashboard', 'dashboard:kpi', 'dashboard:fornitori', 'dashboard:attestati', 'dashboard:limitazioni', 'dashboard:dpi',
          'weekly:ferie', 'ferie:import', 'weekly:doppia'],
    'weekly:ferie', 40)
on conflict (id) do nothing;
