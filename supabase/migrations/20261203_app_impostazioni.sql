-- Impostazioni dell'app condivise da tutti, scelte dall'admin (v18.360.0).
-- Prima chiave: 'tema' = { "tema": "" | "eagle" }, pulsante «🎨 Stile» (src/js/sb-tema.js).
-- Tutti leggono, solo admin scrive. Realtime: il cambio arriva subito a chi ha l'app aperta.
create table if not exists public.app_impostazioni (
  chiave text primary key,
  valore jsonb not null default '{}'::jsonb,
  aggiornato_da text default (auth.jwt() ->> 'email'),
  aggiornato_il timestamptz not null default now()
);
comment on table public.app_impostazioni is 'Impostazioni condivise dell''app scelte dall''admin (es. chiave tema = stile grafico). Tutti leggono, solo admin scrive.';
alter table public.app_impostazioni enable row level security;
create policy app_imp_select on public.app_impostazioni for select to authenticated using (true);
create policy app_imp_insert on public.app_impostazioni for insert to authenticated
  with check (((auth.jwt() -> 'user_metadata') ->> 'role') = 'admin');
create policy app_imp_update on public.app_impostazioni for update to authenticated
  using (((auth.jwt() -> 'user_metadata') ->> 'role') = 'admin')
  with check (((auth.jwt() -> 'user_metadata') ->> 'role') = 'admin');
create policy app_imp_delete on public.app_impostazioni for delete to authenticated
  using (((auth.jwt() -> 'user_metadata') ->> 'role') = 'admin');
alter publication supabase_realtime add table public.app_impostazioni;
