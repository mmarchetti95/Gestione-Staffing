-- Ruoli in app_metadata (v18.369.0) — PARTE 2 di 2.
--
-- Fino a qui RLS e funzioni leggevano il ruolo da auth.jwt() -> 'user_metadata', che ogni utente
-- può riscriversi da solo (supabase.auth.updateUser({ data: { role: 'admin' } }) dalla console del
-- browser): un operatore poteva diventare admin. Qui ogni policy e ogni funzione di public che
-- cita 'user_metadata' viene riscritta con 'app_metadata' (scritto solo dalla service_role, cioè
-- dalla Edge Function admin-users). Riguarda anche app_metadata.guest_pages (lg_puo_scrivere).
--
-- PRIMA di applicarla: parte 1 (20261204_aree_aziendali.sql) applicata, Edge Function aggiornate,
-- client v18.369.0 pubblicato, e almeno un'ora di attesa (token vecchi senza app_metadata.role
-- verrebbero trattati come senza ruolo = sola lettura fino al rinnovo).
--
-- Annullare: stesso blocco con le due stringhe scambiate ('app_metadata' -> 'user_metadata'),
-- escludendo le policy di app_aree (nate già su app_metadata).

do $$
declare
  r record;
  cmd text;
begin
  for r in
    select schemaname, tablename, policyname, qual, with_check
    from pg_policies
    where coalesce(qual, '') like '%''user_metadata''%' or coalesce(with_check, '') like '%''user_metadata''%'
  loop
    cmd := format('alter policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);
    if r.qual is not null then
      cmd := cmd || ' using (' || replace(r.qual, '''user_metadata''', '''app_metadata''') || ')';
    end if;
    if r.with_check is not null then
      cmd := cmd || ' with check (' || replace(r.with_check, '''user_metadata''', '''app_metadata''') || ')';
    end if;
    execute cmd;
  end loop;

  -- CREATE OR REPLACE conserva grant e proprietario.
  for r in
    select p.oid
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f'
      and pg_get_functiondef(p.oid) like '%''user_metadata''%'
  loop
    execute replace(pg_get_functiondef(r.oid), '''user_metadata''', '''app_metadata''');
  end loop;
end $$;

-- Controllo: deve restituire zero righe.
-- select policyname from pg_policies where coalesce(qual,'')||coalesce(with_check,'') like '%user_metadata%';
