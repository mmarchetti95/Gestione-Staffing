-- Rinomina di una commessa attiva (v18.387.0).
--
-- Il nome della commessa è la chiave di collegamento fra lo staffing/la Griglia (dentro
-- staffing_state, aggiornati dal client) e queste tabelle: controllo_produzione, pw_jira_subtask,
-- jira_struttura_comune, cp_campo_produzione, prg_board, lg_pernotto, lg_mezzo_settimana.
-- Il client le aggiorna tutte con UNA chiamata, in un'unica transazione: o cambiano tutte o nessuna.
--
-- SECURITY DEFINER perché jira_struttura_comune non ha policy di scrittura per il client (la
-- scrivono solo le Edge Function con service_role). Il permesso è controllato qui dentro: solo
-- admin/responsabile, dal ruolo in app_metadata (non da user_metadata, che ogni utente può
-- riscriversi da solo).
--
-- Rifiuta il rinomino se il nuovo nome è già usato in una di queste tabelle: sarebbe una fusione
-- di due commesse, non la correzione di un refuso.
--
-- Annullare: drop function public.rinomina_commessa(text, text);

create or replace function public.rinomina_commessa(p_vecchio text, p_nuovo text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ruolo text := auth.jwt() -> 'app_metadata' ->> 'role';
  v_nuovo text := btrim(coalesce(p_nuovo, ''));
  v_esito jsonb := '{}'::jsonb;
  v_n integer;
begin
  if v_ruolo is distinct from 'admin' and v_ruolo is distinct from 'responsabile' then
    raise exception 'Permesso negato: solo admin e responsabile possono rinominare una commessa' using errcode = '42501';
  end if;
  if coalesce(p_vecchio, '') = '' or v_nuovo = '' then
    raise exception 'Nome commessa mancante';
  end if;
  if p_vecchio = v_nuovo then
    raise exception 'Il nuovo nome è uguale a quello attuale';
  end if;

  if exists (select 1 from controllo_produzione where commessa = v_nuovo)
     or exists (select 1 from pw_jira_subtask where commessa = v_nuovo)
     or exists (select 1 from jira_struttura_comune where commessa = v_nuovo)
     or exists (select 1 from cp_campo_produzione where commessa = v_nuovo)
     or exists (select 1 from prg_board where commessa = v_nuovo)
     or exists (select 1 from lg_pernotto where commessa = v_nuovo)
     or exists (select 1 from lg_mezzo_settimana where commessa = v_nuovo) then
    raise exception 'Esiste già una commessa chiamata "%"', v_nuovo using errcode = '23505';
  end if;

  update controllo_produzione set commessa = v_nuovo where commessa = p_vecchio;
  get diagnostics v_n = row_count; v_esito := v_esito || jsonb_build_object('controllo_produzione', v_n);

  update pw_jira_subtask set commessa = v_nuovo where commessa = p_vecchio;
  get diagnostics v_n = row_count; v_esito := v_esito || jsonb_build_object('pw_jira_subtask', v_n);

  update jira_struttura_comune set commessa = v_nuovo where commessa = p_vecchio;
  get diagnostics v_n = row_count; v_esito := v_esito || jsonb_build_object('jira_struttura_comune', v_n);

  update cp_campo_produzione set commessa = v_nuovo where commessa = p_vecchio;
  get diagnostics v_n = row_count; v_esito := v_esito || jsonb_build_object('cp_campo_produzione', v_n);

  update prg_board set commessa = v_nuovo where commessa = p_vecchio;
  get diagnostics v_n = row_count; v_esito := v_esito || jsonb_build_object('prg_board', v_n);

  update lg_pernotto set commessa = v_nuovo where commessa = p_vecchio;
  get diagnostics v_n = row_count; v_esito := v_esito || jsonb_build_object('lg_pernotto', v_n);

  update lg_mezzo_settimana set commessa = v_nuovo where commessa = p_vecchio;
  get diagnostics v_n = row_count; v_esito := v_esito || jsonb_build_object('lg_mezzo_settimana', v_n);

  return v_esito;
end;
$$;

revoke execute on function public.rinomina_commessa(text, text) from public, anon;
grant execute on function public.rinomina_commessa(text, text) to authenticated;
