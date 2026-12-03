-- Amministrazione, fase 2 (v18.362.0): backup manuale e stato dei job automatici, solo admin.
--
-- 1) run_nightly_backup() era SECURITY DEFINER ed eseguibile da anon/authenticated: chiunque
--    avesse la chiave pubblica (è in index.html) poteva salvare snapshot completi a ripetizione.
--    Lo chiama solo pg_cron (job nightly_staffing_backup, utente postgres): si toglie a tutti gli
--    altri. Per il backup a mano c'è admin_esegui_backup(), che controlla il ruolo.
-- 2) admin_cron_stato(): ultimo giro e fallimenti delle ultime 24 h di ogni job pg_cron, per la
--    Panoramica (cron.job_run_details non è leggibile dal client).

revoke execute on function public.run_nightly_backup() from public, anon, authenticated;

create or replace function public.admin_esegui_backup()
returns bigint
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  nuovo bigint;
begin
  if ((auth.jwt() -> 'user_metadata') ->> 'role') is distinct from 'admin' then
    raise exception 'Solo un amministratore può fare un backup';
  end if;
  perform public.run_nightly_backup();
  select max(id) into nuovo from public.data_backups;
  insert into public.activity_log (user_email, action, details)
  values (auth.jwt() ->> 'email', 'Backup manuale', jsonb_build_object('backup_id', nuovo));
  return nuovo;
end;
$$;
revoke execute on function public.admin_esegui_backup() from public, anon;
grant execute on function public.admin_esegui_backup() to authenticated;

create or replace function public.admin_cron_stato()
returns table (jobname text, schedule text, attivo boolean, ultimo_avvio timestamptz,
               ultimo_stato text, ultimo_messaggio text, falliti_24h integer, giri_24h integer)
language plpgsql
security definer
set search_path to 'public', 'cron'
as $$
begin
  if ((auth.jwt() -> 'user_metadata') ->> 'role') is distinct from 'admin' then
    raise exception 'Solo un amministratore può leggere lo stato dei job';
  end if;
  return query
  select j.jobname::text, j.schedule::text, j.active,
         u.start_time, u.status::text, left(u.return_message, 300),
         coalesce(s.falliti, 0)::integer, coalesce(s.giri, 0)::integer
  from cron.job j
  left join lateral (
    select d.start_time, d.status, d.return_message from cron.job_run_details d
    where d.jobid = j.jobid order by d.start_time desc limit 1) u on true
  left join lateral (
    select count(*) filter (where d.status = 'failed') as falliti, count(*) as giri
    from cron.job_run_details d
    where d.jobid = j.jobid and d.start_time > now() - interval '24 hours') s on true
  order by j.jobname;
end;
$$;
revoke execute on function public.admin_cron_stato() from public, anon;
grant execute on function public.admin_cron_stato() to authenticated;
