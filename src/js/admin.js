/* ===================== AMMINISTRAZIONE (solo admin) ===================== */
/* Dalla v18.362.0 gli strumenti admin non sono più sette pulsanti nella barra utente, ognuno
   con la sua finestra, ma una schermata (#screen-admin, switchScreen('admin')) con il menu
   laterale delle altre: Panoramica, Utenti e accessi (admin-utenti.js), Registro attività
   (admin-registro.js), Funzioni visibili (sb-funzioni.js), Backup e ripristino, Assistente AI
   (ai-assistant.js, stessi id dei campi), Manutenzione dati.
   Qui: stato comune (_adm), navigazione fra le sezioni (admVai), un solo gestore di clic e di
   input per tutta la schermata (le sezioni registrano le loro azioni in ADM_AZIONI, legate dagli
   attributi data-adm-az / data-adm-in), cache condivise (utenti, sessioni), Panoramica e Backup.
   I permessi veri restano lato server: RLS admin su activity_log/active_sessions/data_backups,
   ruolo ricontrollato da admin-users e da restore_backup. */

const ADM_SEZIONI = ['panoramica', 'utenti', 'aree', 'registro', 'funzioni', 'aspetto', 'backup', 'ai', 'manutenzione'];
const ADM_AZIONI = {};
const ADM_ONLINE_S = 90;            // una sessione è «collegata» se ha dato segnale da meno di 90 s
const ADM_BACKUP_VECCHIO_H = 26;    // backup notturno: oltre 26 h dall'ultimo = qualcosa non va
const ADM_CRON_FERMO_MIN = 40;      // cron worklog fornitori: gira ogni 15 min nella sua fascia
const ADM_JOB_NOMI = { nightly_staffing_backup: 'Backup notturno', fornitori_worklog: 'Worklog fornitori' };

const _adm = {
  sez: (function () {
    try { const s = localStorage.getItem('adm_sez'); return ADM_SEZIONI.includes(s) ? s : 'panoramica'; }
    catch (_) { return 'panoramica'; }
  })(),
  aiSub: 'config',
  legato: false,
  utenti: null, utentiTs: 0, utentiP: null,
  sessioni: null, sessioniTs: 0,
  pano: null, panoTs: 0, panoCarica: false,
  backups: null, bkSel: null, bkCarica: false,
};

function admPuo() { return typeof sbIsAdmin === 'function' && sbIsAdmin(); }
function admAperta() {
  const el = document.getElementById('screen-admin');
  return !!el && !el.classList.contains('hidden');
}
function admSezioneAperta(sez) { return admAperta() && _adm.sez === sez; }

/* Da switchScreen('admin'). */
function admEnter() {
  _admBind();
  admMostraSezione(_adm.sez, false);
}

/* L'unico modo di mandare l'utente a una sezione (anche da fuori: aiConfigOpen, sbFnShow,
   Ctrl+K, le schede della Panoramica). */
function admVai(sez, sub) {
  if (!admPuo()) return;
  if (sez === 'ai' && sub) _adm.aiSub = sub;
  if (ADM_SEZIONI.includes(sez)) _adm.sez = sez;
  if (!admAperta()) switchScreen('admin');
  else admMostraSezione(_adm.sez, true);
}

function admMostraSezione(sez, anima) {
  const cambio = anima && document.querySelector('#screen-admin .adm-pane.on')?.dataset.admSez !== sez;
  _adm.sez = sez;
  try { localStorage.setItem('adm_sez', sez); } catch (_) {}
  document.querySelectorAll('#adm-nav .sn-item').forEach(b => b.classList.toggle('on', b.dataset.admSez === sez));
  document.querySelectorAll('#screen-admin .adm-pane').forEach(p => {
    const on = p.dataset.admSez === sez;
    p.classList.toggle('on', on);
    if (on && cambio && typeof snAnimaEntrata === 'function') snAnimaEntrata(p);
  });
  if (sez === 'panoramica') { admPanoRender(); if (Date.now() - _adm.panoTs > 60000) admPanoCarica(); }
  else if (sez === 'utenti') admUtApri();
  else if (sez === 'aree') admAreeApri();
  else if (sez === 'registro') admRegApri();
  else if (sez === 'funzioni') { sbFnRender(); sbFnLoad().then(() => { sbFnApply(); sbFnRender(); }); }
  else if (sez === 'backup') { admBkRender(); admBkCarica(false); }
  else if (sez === 'ai') admAiSub(_adm.aiSub);
  else if (sez === 'aspetto') { sbTemaRender(); sbTemaLoad(); }
  else if (sez === 'manutenzione') admManApri();
  if (typeof fitRichiedi === 'function') fitRichiedi();
}

/* Chiamata a una Edge Function con il messaggio d'errore vero (il corpo della risposta), come
   sbCallAdminUsers. Una funzione non ancora installata su Supabase → errore con .mancante. */
async function admInvoca(nome, body) {
  const { data, error } = await _sbClient.functions.invoke(nome, { body: body || {} });
  if (error) {
    let msg = error.message || 'Errore chiamata funzione';
    let stato = 0;
    try { stato = error.context.status; const b = await error.context.json(); if (b && b.error) msg = b.error; } catch (_) {}
    const e = new Error(msg);
    if (stato === 404 || /not found/i.test(msg)) e.mancante = true;
    throw e;
  }
  if (data && data.error) throw new Error(data.error);
  return data;
}

/* Funzione SQL non ancora creata (migrazione non applicata): PostgREST risponde PGRST202. */
function admRpcMancante(error) {
  return !!error && (error.code === 'PGRST202' || /could not find the function/i.test(error.message || ''));
}

function _admBind() {
  if (_adm.legato) return;
  const root = document.getElementById('screen-admin');
  if (!root) return;
  _adm.legato = true;
  root.addEventListener('click', ev => {
    const nav = ev.target.closest('#adm-nav .sn-item[data-adm-sez]');
    if (nav) { admMostraSezione(nav.dataset.admSez, true); return; }
    const ai = ev.target.closest('[data-adm-ai]');
    if (ai) { admAiSub(ai.dataset.admAi); return; }
    const fv = ev.target.closest('[data-sb-fn-vista]');
    if (fv) {
      _sbFn.vista = fv.dataset.sbFnVista || '';
      root.querySelectorAll('[data-sb-fn-vista]').forEach(b => b.classList.toggle('on', b === fv));
      sbFnRender();
      return;
    }
    const az = ev.target.closest('[data-adm-az]');
    if (az && !az.disabled) {
      const fn = ADM_AZIONI[az.dataset.admAz];
      if (fn) { ev.preventDefault(); fn(az, ev); }
    }
  });
  // 'input' arriva anche da checkbox, select e date: un solo ascolto, niente doppi caricamenti.
  root.addEventListener('input', ev => {
    const el = ev.target.closest('[data-adm-in]');
    if (!el) return;
    const fn = ADM_AZIONI[el.dataset.admIn];
    if (fn) fn(el, ev);
  });
}

ADM_AZIONI['pano-ricarica'] = () => admPanoCarica(true);
ADM_AZIONI['bk-ricarica'] = () => admBkCarica(true);
/* Backup manuale: RPC admin_esegui_backup (ruolo admin controllato nel database), stesso
   contenuto del notturno; prima di un'importazione o di una modifica massiccia. */
ADM_AZIONI['bk-adesso'] = async (btn) => {
  btn.disabled = true;
  const testo = btn.textContent;
  btn.textContent = 'Backup in corso…';
  try {
    const { data, error } = await _sbClient.rpc('admin_esegui_backup');
    if (admRpcMancante(error)) throw new Error('Il backup manuale non è ancora installato su Supabase (migrazione 20261203_admin_backup_cron.sql).');
    if (error) throw error;
    _adm.bkSel = null;
    await admBkCarica(true);
    _adm.panoTs = 0;   // la Panoramica rilegge l'ultimo backup alla prossima apertura
    if (typeof undoToast === 'function') undoToast('Backup salvato' + (data ? ' (n. ' + data + ')' : '') + '.');
  } catch (e) {
    showAlertModal('Backup non riuscito: ' + ((e && e.message) || e));
  }
  btn.disabled = false;
  btn.textContent = testo;
};
ADM_AZIONI['vai'] = el => admVai(el.dataset.sez);

/* Contatore accanto a una voce del menu (warn = rosso). */
function admNavN(sez, testo, warn) {
  const el = document.querySelector('#adm-nav [data-adm-n="' + sez + '"]');
  if (!el) return;
  el.textContent = testo ? String(testo) : '';
  el.classList.toggle('warn', !!warn && !!testo);
}

/* ---------- Formati ---------- */
const ADM_RUOLI = {
  admin: { nome: 'Admin', desc: 'Tutto, compresa questa schermata (utenti, backup, impostazioni).' },
  responsabile: { nome: 'Responsabile', desc: 'Pianifica e modifica i dati; niente amministrazione.' },
  operatore: { nome: 'Operatore', desc: 'Vede tutto in sola lettura.' },
  guest: { nome: 'Guest', desc: 'Sola lettura, solo sulle pagine scelte.' },
};

function admRuoloBadge(ruolo) {
  const r = ADM_RUOLI[ruolo] ? ruolo : 'responsabile';
  return '<span class="adm-ruolo adm-ruolo-' + r + '">' + esc(ADM_RUOLI[r].nome) + '</span>';
}

function admNomeUtente(email) {
  return String(email || '').split('@')[0];
}

function _admData(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }

/* «oggi 10:41», «ieri 10:41», «lun 30/11 10:41», con l'anno solo se diverso dal corrente. */
function admQuando(iso, soloGiorno) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d)) return '—';
  const ora = d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  const gg = Math.round((_admData(new Date()) - _admData(d)) / 86400000);
  let g;
  if (gg === 0) g = 'oggi';
  else if (gg === 1) g = 'ieri';
  else {
    const opz = { weekday: 'short', day: '2-digit', month: '2-digit' };
    if (d.getFullYear() !== new Date().getFullYear()) opz.year = 'numeric';
    g = d.toLocaleDateString('it-IT', opz);
  }
  return soloGiorno ? g : g + ' ' + ora;
}

/* «adesso», «12 min fa», «3 h fa», «5 gg fa», «mai». */
function admFa(iso) {
  if (!iso) return 'mai';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (isNaN(s)) return '—';
  if (s < 60) return 'adesso';
  if (s < 3600) return Math.floor(s / 60) + ' min fa';
  if (s < 86400) return Math.floor(s / 3600) + ' h fa';
  const g = Math.floor(s / 86400);
  return g === 1 ? 'ieri' : g + ' gg fa';
}

function admNum(n) { return Number(n || 0).toLocaleString('it-IT'); }

/* ---------- Cache condivise ---------- */
async function admUtenti(forza) {
  if (!forza && _adm.utenti && Date.now() - _adm.utentiTs < 60000) return _adm.utenti;
  if (_adm.utentiP) return _adm.utentiP;
  _adm.utentiP = (async () => {
    try {
      const data = await sbCallAdminUsers('list');
      _adm.utenti = data.users || [];
      _adm.utentiTs = Date.now();
      return _adm.utenti;
    } finally { _adm.utentiP = null; }
  })();
  return _adm.utentiP;
}

/* Sessioni (tabella active_sessions, heartbeat ogni 45 s da sbStartHeartbeat). Le sessioni
   senza segnale da oltre 5 minuti si cancellano, come faceva il vecchio pannello. */
async function admSessioni(forza) {
  if (!forza && _adm.sessioni && Date.now() - _adm.sessioniTs < 20000) return _adm.sessioni;
  try {
    const soglia = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    await _sbClient.from('active_sessions').delete().lt('last_seen', soglia);
  } catch (e) { console.warn('admSessioni pulizia:', e); }
  const { data, error } = await _sbClient.from('active_sessions').select('*').order('last_seen', { ascending: false });
  if (error) throw error;
  _adm.sessioni = data || [];
  _adm.sessioniTs = Date.now();
  return _adm.sessioni;
}

function admOnline(sess) {
  return !!sess && (Date.now() - new Date(sess.last_seen).getTime()) / 1000 < ADM_ONLINE_S;
}

function admSessioniDi(email) {
  const e = String(email || '').toLowerCase();
  return (_adm.sessioni || []).filter(s => String(s.user_email || '').toLowerCase() === e);
}

/* Operatore del Pool (o dipendente di un fornitore) con quella email. */
function admOperatoreDiEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e || typeof state === 'undefined') return null;
  const op = (state.operatori || []).find(o => String(o.email || '').trim().toLowerCase() === e);
  if (op) return { nome: op.nome_esteso || op.nome_breve || op.nome, ex: !!op.ex };
  for (const f of (state.fornitori || [])) {
    const d = (f.dipendenti || []).find(x => String(x.email || '').trim().toLowerCase() === e);
    if (d) return { nome: d.nome_esteso, fornitore: f.nome };
  }
  return null;
}

/* ===================== PANORAMICA ===================== */
/* Legge tutto in parallelo; ogni fonte che fallisce diventa un avviso, le altre si vedono
   lo stesso. Dopo il login degli admin gira una volta in background (admDopoLogin) per
   accendere il pallino su «⚙️ Amministrazione» se c'è qualcosa da sistemare. */
async function admPanoCarica(forza) {
  if (!admPuo() || !_sbClient) return;
  if (_adm.panoCarica) return;
  _adm.panoCarica = true;
  if (admSezioneAperta('panoramica')) admPanoRender(true);
  const p = { errori: [] };
  const prova = async (nome, fn) => { try { return await fn(); } catch (e) { p.errori.push(nome + ': ' + ((e && e.message) || e)); return null; } };
  const da24 = new Date(Date.now() - 86400000).toISOString();
  const [utenti, sessioni, bk, att, cron, salute, ai, jobs] = await Promise.all([
    prova('utenti', () => admUtenti(forza)),
    prova('sessioni', () => admSessioni(true)),
    prova('backup', async () => {
      const { data, error } = await _sbClient.from('data_backups_list').select('*').order('created_at', { ascending: false }).limit(2);
      if (error) throw error;
      return data || [];
    }),
    prova('registro', async () => {
      const { data, error } = await _sbClient.from('activity_log').select('user_email, action, created_at')
        .gte('created_at', da24).order('created_at', { ascending: false }).limit(5000);
      if (error) throw error;
      return data || [];
    }),
    prova('worklog fornitori', async () => {
      const { data, error } = await _sbClient.from('fornitori_worklog_stato')
        .select('ultimo_avvio, ultimo_da, lock_fino, avvisi:ultimo_esito->avvisi').limit(1);
      if (error) throw error;
      return (data || [])[0] || null;
    }),
    // Collegamenti Jira/Tempo (Edge Function admin-salute): se non è installata lo si dice,
    // senza farne un errore di lettura.
    prova('collegamenti', async () => {
      try { return await admInvoca('admin-salute', {}); }
      catch (e) { if (e.mancante) return { mancante: true }; throw e; }
    }),
    prova('assistente AI', () => admInvoca('ai-assistant-config', { action: 'get' })),
    // Job pg_cron (funzione SQL admin_cron_stato, migrazione 20261203_admin_backup_cron.sql).
    prova('job automatici', async () => {
      const { data, error } = await _sbClient.rpc('admin_cron_stato');
      if (admRpcMancante(error)) return { mancante: true };
      if (error) throw error;
      return { jobs: data || [] };
    }),
  ]);
  Object.assign(p, { utenti, sessioni, bk, att, cron, salute, ai, jobs });
  _adm.pano = p;
  _adm.panoTs = Date.now();
  _adm.panoCarica = false;
  admPanoAvvisi();
  if (admSezioneAperta('panoramica')) admPanoRender();
}

/* Il cron gira ogni 15 min dalle 5 alle 20 UTC, lunedì–sabato (pg_cron «fornitori_worklog»):
   fuori da quella fascia un ultimo avvio vecchio è normale. */
function _admCronAtteso(d) {
  const ora = d.getUTCHours(), g = d.getUTCDay();
  return g >= 1 && g <= 6 && ora >= 5 && ora <= 20 && d.getUTCMinutes() + (ora - 5) * 60 >= ADM_CRON_FERMO_MIN;
}

function admPanoAvvisi() {
  const p = _adm.pano;
  const out = [];
  if (!p) return out;
  p.errori.forEach(e => out.push({ liv: 'ko', t: 'Lettura non riuscita', s: e }));
  if (p.bk) {
    const ult = p.bk[0];
    if (!ult) out.push({ liv: 'ko', t: 'Nessun backup disponibile', s: 'Il backup notturno non ha mai salvato uno snapshot.', sez: 'backup' });
    else {
      const h = (Date.now() - new Date(ult.created_at).getTime()) / 3600000;
      if (h > ADM_BACKUP_VECCHIO_H) out.push({ liv: 'ko', t: 'Backup notturno fermo', s: 'L\'ultimo snapshot è di ' + admFa(ult.created_at) + ' (' + admQuando(ult.created_at) + ').', sez: 'backup' });
    }
  }
  if (p.cron && p.cron.ultimo_avvio && _admCronAtteso(new Date())) {
    const min = (Date.now() - new Date(p.cron.ultimo_avvio).getTime()) / 60000;
    if (min > ADM_CRON_FERMO_MIN) out.push({ liv: 'warn', t: 'Worklog fornitori: il controllo automatico non gira', s: 'Ultimo avvio ' + admFa(p.cron.ultimo_avvio) + '; dovrebbe partire ogni 15 minuti.' });
  }
  if (p.cron && Array.isArray(p.cron.avvisi) && p.cron.avvisi.length) {
    out.push({ liv: 'warn', t: 'Worklog fornitori: ' + p.cron.avvisi.length + (p.cron.avvisi.length === 1 ? ' avviso' : ' avvisi') + ' nell\'ultimo giro', s: 'Si leggono da Controllo Produzione → «🏢 Worklog fornitori».' });
  }
  // Collegamenti esterni (admin-salute)
  const s = p.salute;
  if (s && s.mancante) out.push({ liv: 'info', t: 'Controllo dei collegamenti da installare', s: 'La Edge Function admin-salute non è ancora pubblicata su Supabase: Jira e Tempo non vengono verificati.' });
  else if (s) {
    if (s.jira && !s.jira.ok) out.push({ liv: 'ko', t: 'Jira non risponde', s: (s.jira.errore || 'errore') + '. Sincronizza, sottotask, worklog e strutture non funzionano finché non si sistema il token del servizio.' });
    if (s.tempo && s.tempo.configurato && !s.tempo.ok) out.push({ liv: 'ko', t: 'Tempo: token non valido', s: (s.tempo.errore || 'errore') + '. Correzioni di worklog ed eliminazioni passano da Jira e restano su Tempo.' });
    if (s.tempo && !s.tempo.configurato) out.push({ liv: 'info', t: 'Tempo non configurato', s: 'I worklog scritti dall\'app hanno come autore l\'account di servizio e le eliminazioni restano su Tempo.' });
  }
  if (p.ai && p.ai.enabled && !p.ai.has_api_key) out.push({ liv: 'warn', t: 'Assistente AI attivo ma senza chiave', s: 'Il provider scelto (' + (p.ai.provider || '?') + ') non ha una API key: gli utenti vedono un errore.', sez: 'ai' });
  // Job pg_cron
  const j = p.jobs;
  if (j && j.mancante) out.push({ liv: 'info', t: 'Stato dei job automatici da installare', s: 'Manca la funzione admin_cron_stato (migrazione 20261203_admin_backup_cron.sql).' });
  else if (j && j.jobs) j.jobs.forEach(x => {
    const nome = ADM_JOB_NOMI[x.jobname] || x.jobname;
    if (!x.attivo) out.push({ liv: 'warn', t: nome + ': job disattivato', s: 'Il job pg_cron «' + x.jobname + '» non parte più.' });
    else if (x.falliti_24h > 0) out.push({ liv: 'ko', t: nome + ': ' + x.falliti_24h + (x.falliti_24h === 1 ? ' giro fallito' : ' giri falliti') + ' nelle ultime 24 ore', s: x.ultimo_messaggio || '' });
  });
  if (p.utenti) {
    const attivi = p.utenti.filter(u => !u.disattivato);
    const guestVuoti = attivi.filter(u => u.role === 'guest' && !(u.guest_pages || []).length);
    if (guestVuoti.length) out.push({ liv: 'warn', t: guestVuoti.length + ' guest senza pagine', s: 'Non vedono nulla: ' + guestVuoti.map(u => u.email).join(', '), sez: 'utenti' });
    const mai = attivi.filter(u => !u.last_sign_in_at && Date.now() - new Date(u.created_at).getTime() > 7 * 86400000);
    if (mai.length) out.push({ liv: 'info', t: mai.length === 1 ? '1 utente mai entrato' : mai.length + ' utenti mai entrati', s: (mai.length === 1 ? 'Creato' : 'Creati') + ' da più di una settimana: ' + mai.map(u => u.email).join(', '), sez: 'utenti' });
    const admins = attivi.filter(u => u.role === 'admin');
    if (admins.length === 1) out.push({ liv: 'info', t: 'Un solo admin', s: 'Se ' + admins[0].email + ' perde l\'accesso nessuno può più gestire utenti e backup dall\'app.', sez: 'utenti' });
  }
  p.avvisi = out;
  const n = out.filter(a => a.liv !== 'info').length;
  admNavN('panoramica', n || '', true);
  const nav = document.getElementById('nav-admin');
  if (nav) nav.classList.toggle('adm-nav-avviso', n > 0);
  return out;
}

function admPanoRender(soloAttesa) {
  const root = document.getElementById('adm-pano');
  if (!root) return;
  const ora = document.getElementById('adm-pano-ora');
  const p = _adm.pano;
  if (!p) {
    root.innerHTML = '<div class="db-card adm-vuoto">' + (soloAttesa || _adm.panoCarica ? 'Caricamento…' : '—') + '</div>';
    return;
  }
  if (ora) ora.textContent = _adm.panoCarica ? 'aggiornamento…' : 'aggiornata ' + admFa(new Date(_adm.panoTs).toISOString());
  const card = (opz) =>
    '<' + (opz.sez ? 'button type="button" data-adm-az="vai" data-sez="' + opz.sez + '"' : 'div') + ' class="adm-card">' +
      '<div class="adm-card-lbl">' + (opz.dot ? '<span class="adm-dot ' + opz.dot + '"></span>' : '') + esc(opz.lbl) + '</div>' +
      '<div class="adm-card-val">' + opz.val + '</div>' +
      '<div class="adm-card-sub">' + (opz.sub || '') + '</div>' +
    '</' + (opz.sez ? 'button' : 'div') + '>';

  const out = [];
  // Collegati ora
  if (p.sessioni) {
    const perEmail = {};
    p.sessioni.filter(admOnline).forEach(s => { perEmail[s.user_email] = true; });
    const chi = Object.keys(perEmail).sort();
    out.push(card({ lbl: 'Collegati ora', dot: chi.length ? 'ok' : '', sez: 'utenti', val: chi.length,
      sub: chi.length ? esc(chi.slice(0, 4).map(admNomeUtente).join(', ')) + (chi.length > 4 ? ' e altri ' + (chi.length - 4) : '') : 'nessuno in questo momento' }));
  }
  // Utenti
  if (p.utenti) {
    const per = {};
    p.utenti.forEach(u => { per[u.role] = (per[u.role] || 0) + 1; });
    const parti = Object.keys(ADM_RUOLI).filter(r => per[r]).map(r => per[r] + ' ' + ADM_RUOLI[r].nome.toLowerCase());
    const nOff = p.utenti.filter(u => u.disattivato).length;
    if (nOff) parti.push(nOff + (nOff === 1 ? ' disattivato' : ' disattivati'));
    out.push(card({ lbl: 'Utenti', sez: 'utenti', val: p.utenti.length, sub: esc(parti.join(' · ')) }));
  }
  // Attività ultime 24 h
  if (p.att) {
    const utenti = new Set(p.att.map(r => r.user_email));
    const perAz = {};
    p.att.forEach(r => { if (r.action !== 'Login') perAz[r.action] = (perAz[r.action] || 0) + 1; });
    const top = Object.entries(perAz).sort((a, b) => b[1] - a[1]).slice(0, 2);
    out.push(card({ lbl: 'Attività ultime 24 ore', sez: 'registro', val: admNum(p.att.length) + (p.att.length >= 5000 ? '+' : ''),
      sub: 'da ' + (utenti.size === 1 ? '1 utente' : utenti.size + ' utenti') + (top.length ? ' · ' + top.map(t => esc(t[0]) + ' (' + t[1] + ')').join(', ') : '') }));
  }
  // Ultimo backup
  if (p.bk) {
    const u = p.bk[0];
    const vecchio = !u || (Date.now() - new Date(u.created_at).getTime()) / 3600000 > ADM_BACKUP_VECCHIO_H;
    out.push(card({ lbl: 'Ultimo backup', dot: vecchio ? 'ko' : 'ok', sez: 'backup', val: u ? esc(admQuando(u.created_at)) : 'nessuno',
      sub: u ? admNum(u.righe_staffing) + ' righe di stato · ' + admNum(u.righe_cp) + ' righe di produzione' : '' }));
  }
  // Cron worklog fornitori
  if (p.cron) {
    const min = p.cron.ultimo_avvio ? (Date.now() - new Date(p.cron.ultimo_avvio).getTime()) / 60000 : Infinity;
    const fermo = _admCronAtteso(new Date()) && min > ADM_CRON_FERMO_MIN;
    const nAvv = Array.isArray(p.cron.avvisi) ? p.cron.avvisi.length : 0;
    out.push(card({ lbl: 'Worklog fornitori (automatico)', dot: fermo ? 'warn' : (nAvv ? 'warn' : 'ok'), val: esc(admFa(p.cron.ultimo_avvio)),
      sub: 'ultimo giro ' + (p.cron.ultimo_da === 'cron' ? 'automatico' : 'avviato da ' + esc(p.cron.ultimo_da || '?')) + (nAvv ? ' · ' + nAvv + ' avvisi' : ' · nessun avviso') + '<br>ogni 15 minuti, lunedì–sabato in orario di lavoro' }));
  }
  // Collegamenti esterni
  const sal = p.salute;
  if (sal && !sal.mancante) {
    const jr = sal.jira || {};
    out.push(card({ lbl: 'Jira', dot: jr.ok ? 'ok' : 'ko', val: jr.ok ? 'Collegato' : 'Non risponde',
      sub: jr.ok ? 'account di servizio: ' + esc(jr.account || '?') + ' · ' + jr.ms + ' ms' : esc(jr.errore || '') }));
    const tp = sal.tempo || {};
    out.push(card({ lbl: 'Tempo', dot: !tp.configurato ? '' : (tp.ok ? 'ok' : 'ko'), val: !tp.configurato ? 'Non configurato' : (tp.ok ? 'Collegato' : 'Token non valido'),
      sub: !tp.configurato ? 'i worklog si scrivono direttamente su Jira' : (tp.ok ? 'token ' + (tp.origine === 'vault' ? 'nel Vault' : 'nei secret delle funzioni') + ' · ' + tp.ms + ' ms' : esc(tp.errore || '')) }));
  }
  if (p.ai) {
    const nomeProv = { gemini: 'Google Gemini', groq: 'Groq', openrouter: 'OpenRouter', anthropic: 'Anthropic Claude' }[p.ai.provider] || p.ai.provider || '?';
    out.push(card({ lbl: 'Assistente AI', sez: 'ai', dot: !p.ai.enabled ? '' : (p.ai.has_api_key ? 'ok' : 'warn'), val: p.ai.enabled ? esc(nomeProv) : 'Spento',
      sub: esc(String(p.ai.model || '').split(',')[0].trim()) + (p.ai.enabled ? (p.ai.has_api_key ? ' · chiave presente' : ' · <b>manca la chiave</b>') : '') }));
  }
  // Job automatici (pg_cron)
  if (p.jobs && p.jobs.jobs && p.jobs.jobs.length) {
    const ko = p.jobs.jobs.some(x => !x.attivo || x.falliti_24h > 0);
    out.push(card({ lbl: 'Job automatici', dot: ko ? 'ko' : 'ok', val: ko ? 'Con errori' : 'Regolari',
      sub: p.jobs.jobs.map(x => esc(ADM_JOB_NOMI[x.jobname] || x.jobname) + ': ' + (x.ultimo_avvio ? esc(admFa(x.ultimo_avvio)) + (x.ultimo_stato === 'failed' ? ' (fallito)' : '') : 'mai') +
        (x.giri_24h ? ' · ' + x.giri_24h + (x.giri_24h === 1 ? ' giro' : ' giri') + ' in 24 h' : '')).join('<br>') }));
  }
  // Sincronizzazione di questo browser
  const sporchi = typeof _sbDirty === 'object' ? Object.keys(_sbDirty).filter(k => _sbDirty[k]) : [];
  const stTxt = (document.getElementById('sb-status-text') || {}).textContent || '';
  out.push(card({ lbl: 'Sincronizzazione (questo browser)', dot: sporchi.length ? 'warn' : 'ok', val: sporchi.length ? 'Da inviare' : 'Allineata',
    sub: esc(stTxt.replace(/^Sync:\s*/, '')) + (sporchi.length ? ' · in attesa: ' + esc(sporchi.join(', ')) : '') }));

  const avv = p.avvisi || admPanoAvvisi();
  const icona = { ko: '<span class="adm-dot ko"></span>', warn: '<span class="adm-dot warn"></span>', info: '<span class="adm-dot"></span>' };
  const ordine = { ko: 0, warn: 1, info: 2 };
  const avvHtml = avv.length
    ? avv.slice().sort((a, b) => ordine[a.liv] - ordine[b.liv]).map(a =>
        '<div class="adm-avv">' + icona[a.liv] +
          '<div class="adm-avv-t"><b>' + esc(a.t) + '</b><small>' + esc(a.s || '') + '</small></div>' +
          (a.sez ? '<button type="button" class="adm-btn adm-btn-sm" data-adm-az="vai" data-sez="' + a.sez + '">Apri →</button>' : '') +
        '</div>').join('')
    : '<div class="adm-tutto-ok"><span class="adm-dot ok"></span> Niente da sistemare.</div>';

  root.innerHTML =
    '<div class="db-panel adm-avvisi"><div class="adm-bar" style="padding-bottom:4px;"><div class="adm-sez-tit">Da sistemare</div></div>' + avvHtml + '</div>' +
    '<div class="adm-grid">' + out.join('') + '</div>';
}

/* Dopo il login (sbOnLoggedIn): solo per gli admin, Panoramica in background e ripristino
   della schermata se era l'ultima aperta. */
function admDopoLogin() {
  const nav = document.getElementById('nav-admin');
  if (nav) nav.style.display = admPuo() ? '' : 'none';
  if (!admPuo()) return;
  try { if (localStorage.getItem('last_screen') === 'admin') switchScreen('admin'); } catch (_) {}
  setTimeout(() => admPanoCarica(false), 4000);
}

/* ===================== BACKUP E RIPRISTINO ===================== */
/* Snapshot notturni (tabella data_backups, run_nightly_backup() da pg_cron alle 02:00 UTC,
   conservati 30 giorni); qui l'elenco dalla vista data_backups_list e il ripristino con la RPC
   restore_backup, che ricontrolla il ruolo admin lato server. Il ripristino chiede di scrivere
   RIPRISTINA: sostituisce i dati di tutti. */
async function admBkCarica(forza) {
  if (_adm.bkCarica || (!forza && _adm.backups)) return;
  _adm.bkCarica = true;
  _adm.bkErr = '';
  admBkRender();
  try {
    const { data, error } = await _sbClient.from('data_backups_list').select('*').order('created_at', { ascending: false }).limit(30);
    if (error) throw error;
    _adm.backups = data || [];
    if (_adm.bkSel && !_adm.backups.some(b => b.id === _adm.bkSel)) _adm.bkSel = null;
  } catch (e) {
    _adm.bkErr = (e && e.message) || String(e);
  }
  _adm.bkCarica = false;
  admBkRender();
}

function admBkRender() {
  const root = document.getElementById('adm-bk');
  if (!root) return;
  const n = document.getElementById('adm-bk-n');
  const lista = _adm.backups;
  if (n) n.textContent = lista ? lista.length + ' snapshot disponibili' : '';
  if (!lista) {
    root.innerHTML = '<div class="db-card adm-vuoto">' + (_adm.bkErr ? '<span style="color:var(--danger);">Errore: ' + esc(_adm.bkErr) + '</span>' : 'Caricamento…') + '</div>';
    return;
  }
  const righe = lista.map((b, i) => {
    const prec = lista[i + 1];
    const delta = prec ? b.righe_cp - prec.righe_cp : null;
    return '<tr class="adm-cl' + (b.id === _adm.bkSel ? ' adm-sel' : '') + '" data-adm-az="bk-sel" data-id="' + b.id + '">' +
      '<td><b>' + esc(admQuando(b.created_at)) + '</b></td>' +
      '<td class="adm-muto">' + esc(admFa(b.created_at)) + '</td>' +
      '<td class="adm-n">' + admNum(b.righe_staffing) + '</td>' +
      '<td class="adm-n">' + admNum(b.righe_cp) + '</td>' +
      '<td class="adm-n adm-muto">' + (delta == null ? '—' : (delta > 0 ? '+' : '') + admNum(delta)) + '</td>' +
    '</tr>';
  }).join('');
  const sel = lista.find(b => b.id === _adm.bkSel);
  const ripr = sel
    ? '<div class="adm-sez-tit">Ripristina lo snapshot di ' + esc(admQuando(sel.created_at)) + '</div>' +
      '<div class="adm-msg adm-msg-warn" style="margin-top:10px;">Il ripristino <b>sostituisce per tutti</b> Griglia, Ferie, Doppia week, Pipeline, Operatori e Staffing con quelli dello snapshot. Le modifiche fatte dopo vanno perse; chi è collegato deve ricaricare la pagina.</div>' +
      '<label class="adm-check" style="margin:4px 0 12px;"><input type="checkbox" id="adm-bk-cp" checked> Anche Controllo Produzione (ore e km giornalieri, ' + admNum(sel.righe_cp) + ' righe)</label>' +
      '<label class="adm-lbl" for="adm-bk-conf">Per confermare scrivi <b>RIPRISTINA</b></label>' +
      '<input id="adm-bk-conf" class="adm-input" style="width:100%;" autocomplete="off" data-adm-in="bk-conf" placeholder="RIPRISTINA">' +
      '<div class="adm-form-az"><button type="button" class="adm-btn" data-adm-az="bk-annulla">Annulla</button>' +
      '<button type="button" id="adm-bk-go" class="adm-btn adm-btn-dan-pieno" data-adm-az="bk-ripristina" disabled>Ripristina</button></div>' +
      '<div id="adm-bk-msg"></div>'
    : '<div class="adm-sez-tit">Ripristino</div><div class="adm-nota" style="margin-top:6px;">Scegli uno snapshot nell\'elenco per ripristinarlo. Serve dopo una cancellazione o un\'importazione sbagliata.</div>';
  root.innerHTML =
    '<div class="adm-bk-grid">' +
      '<div class="db-panel">' +
        '<div class="adm-bar"><div class="adm-nota" style="margin:0;">Snapshot automatici ogni notte alle 3 (ora italiana), conservati 30 giorni; «＋ Backup adesso» ne salva uno in più, per esempio prima di un\'importazione. «Δ produzione» = righe di Controllo Produzione in più rispetto allo snapshot precedente.</div></div>' +
        '<div class="adm-scroll"><table class="adm-tab"><thead><tr><th>Snapshot</th><th>Età</th><th class="adm-n">Righe di stato</th><th class="adm-n">Righe produzione</th><th class="adm-n">Δ produzione</th></tr></thead>' +
        '<tbody>' + (righe || '<tr><td colspan="5" class="adm-vuoto">Nessuno snapshot disponibile.</td></tr>') + '</tbody></table></div>' +
      '</div>' +
      '<div class="db-card adm-bk-ripr">' + ripr + '</div>' +
    '</div>';
}

ADM_AZIONI['bk-sel'] = el => { _adm.bkSel = Number(el.dataset.id); admBkRender(); };
ADM_AZIONI['bk-annulla'] = () => { _adm.bkSel = null; admBkRender(); };
ADM_AZIONI['bk-conf'] = el => {
  const go = document.getElementById('adm-bk-go');
  if (go) go.disabled = el.value.trim().toUpperCase() !== 'RIPRISTINA';
};
ADM_AZIONI['bk-ripristina'] = async (btn) => {
  const sel = (_adm.backups || []).find(b => b.id === _adm.bkSel);
  const conf = document.getElementById('adm-bk-conf');
  if (!sel || !conf || conf.value.trim().toUpperCase() !== 'RIPRISTINA') return;
  const includeCp = !!document.getElementById('adm-bk-cp')?.checked;
  const msg = document.getElementById('adm-bk-msg');
  btn.disabled = true;
  btn.textContent = 'Ripristino in corso…';
  try {
    const { error } = await _sbClient.rpc('restore_backup', { p_backup_id: Number(sel.id), p_include_cp: includeCp });
    if (error) throw error;   // la riga nel registro attività la scrive restore_backup
    if (msg) msg.innerHTML = '<div class="adm-msg adm-msg-ok" style="margin-top:12px;">✓ Backup ripristinato. La pagina si ricarica fra poco; chi è collegato deve ricaricarla anche lui.</div>';
    setTimeout(() => location.reload(), 2500);
  } catch (e) {
    if (msg) msg.innerHTML = '<div class="adm-msg adm-msg-ko" style="margin-top:12px;">Errore durante il ripristino: ' + esc((e && e.message) || String(e)) + '</div>';
    btn.disabled = false;
    btn.textContent = 'Ripristina';
  }
};

/* ===================== ASSISTENTE AI ===================== */
function admAiSub(sub) {
  _adm.aiSub = sub === 'storico' ? 'storico' : 'config';
  document.querySelectorAll('#screen-admin [data-adm-ai]').forEach(b => b.classList.toggle('on', b.dataset.admAi === _adm.aiSub));
  document.querySelectorAll('#screen-admin [data-adm-ai-sub]').forEach(p => { p.style.display = p.dataset.admAiSub === _adm.aiSub ? '' : 'none'; });
  if (_adm.aiSub === 'config') aiConfigPrepara();
  else aiHistoryLoad();
}
