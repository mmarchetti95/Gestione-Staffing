/* ===================== ACTIVITY LOG ===================== */
/* ===================== RUOLI & PERMESSI ===================== */
// Gerarchia: admin (tutto) / responsabile (RW, no funzioni admin-only) /
// operatore (sola lettura su tutto) / guest (sola lettura, solo sulle pagine
// in guest_pages). Il blocco in scrittura per operatore/guest è
// applicato anche via RLS su staffing_state (non è solo un vincolo client-side).
// Dalla v18.369.0 ruolo, pagine guest e aree aziendali stanno in app_metadata, che solo la
// service_role (Edge Function admin-users) può scrivere: user_metadata l'utente se lo può
// riscrivere da solo con auth.updateUser. user_metadata resta solo come ripiego per gli
// account non ancora migrati (nessuna RLS lo legge più dopo 20261204_ruoli_app_metadata.sql).
function _sbMetaRuolo() {
  const am = _sbUser && _sbUser.app_metadata;
  if (am && am.role) return am;
  return (_sbUser && _sbUser.user_metadata) || {};
}
function sbRole() {
  return _sbMetaRuolo().role || 'responsabile';
}
function sbIsAdmin() {
  return sbRole() === 'admin';
}
function sbCanWrite() {
  return sbRole() === 'admin' || sbRole() === 'responsabile';
}
function sbGuestPages() {
  const gp = _sbMetaRuolo().guest_pages;
  return Array.isArray(gp) ? gp : [];
}
function sbCanSeePage(pageKey) {
  // Pagine nascoste dall'admin nel pannello "🧩 Funzioni" (src/js/sb-funzioni.js)
  if (typeof sbFnPaginaVisibile === 'function' && !sbFnPaginaVisibile(pageKey)) return false;
  // Rendimento degli operatori: solo chi pianifica (admin/responsabile).
  if (SB_PAGINE_RESPONSABILI.includes(pageKey) && !sbCanWrite()) return false;
  // Aree aziendali (src/js/sb-aree.js, v18.369.0): restringono sempre, sopra al ruolo.
  if (typeof sbAreaVisibile === 'function' && !sbAreaVisibile(pageKey)) return false;
  return sbRole() !== 'guest' || sbGuestPages().includes(pageKey);
}
// Guard da chiamare in cima alle azioni di modifica: blocca l'azione se il ruolo
// corrente è di sola lettura. Il messaggio viene mostrato una sola volta per sessione
// (non ad ogni chiamata): alcuni chokepoint sono agganciati a listener 'input' che
// scattano ad ogni tasto premuto, e un modale ad ogni carattere sarebbe inutilizzabile.
let _sbGuardWriteWarned = false;
function sbGuardWrite() {
  if (sbCanWrite()) return true;
  if (!_sbGuardWriteWarned) {
    _sbGuardWriteWarned = true;
    showAlertModal('Il tuo ruolo è di sola lettura: le modifiche non vengono salvate.');
  }
  return false;
}

// Chiavi pagina della Pianificazione Settimanale, stesso ordine/id dei tab in src/head.html
// («spostamenti» tolto dal v18.331.0, «ricerca-squadre» dal v18.332.0 e «mappa» dal
// v18.334.0: sono modal, aperti dalla Mappa e dalla toolbar della Griglia; le loro chiavi
// restano solo in «🧩 Funzioni». «meteo-storico» dal v18.339.0: modal #ms-modal, ma la sua
// chiave resta assegnabile ai guest, vedi sbAllPageKeys.)
const PW_TAB_KEYS = ['griglia', 'ferie', 'autoplan', 'controllo', 'avanzamento', 'prestazioni', 'doppia'];
// Pagine riservate ad admin/responsabile (mai visibili a operatore/guest, nemmeno se assegnate).
// 'weekly:mappa' = vista «🏠 Domicilio operatori» della Mappa (v18.334.0): comuni di
// residenza, dato personale (scelta dell'utente: solo admin/responsabile).
const SB_PAGINE_RESPONSABILI = ['weekly:prestazioni', 'weekly:mappa', 'diario'];

// Mostra/nasconde nav Dashboard/Pianificazione e le singole tab in base alle pagine
// visibili per il ruolo corrente (rilevante solo per il ruolo 'guest'); se lo schermo/tab
// attualmente aperto non è più visibile, sposta su uno consentito.
function sbApplyPageVisibility() {
  const navDash = document.getElementById('nav-dashboard');
  const navWk = document.getElementById('nav-weekly');
  const navMl = document.getElementById('nav-mappa');
  const navPrg = document.getElementById('nav-programmazione');
  const navLg = document.getElementById('nav-logistica');
  const canDash = sbCanSeePage('dashboard');
  const anyWeekly = PW_TAB_KEYS.some(k => sbCanSeePage('weekly:' + k));
  const canMappa = sbCanSeePage('mappa');
  const canPrg = sbCanSeePage('programmazione');
  const canLg = sbCanSeePage('logistica');
  if (navDash) navDash.style.display = canDash ? '' : 'none';
  if (navWk) navWk.style.display = anyWeekly ? '' : 'none';
  if (navMl) navMl.style.display = canMappa ? '' : 'none';
  if (navPrg) navPrg.style.display = canPrg ? '' : 'none';
  if (navLg) navLg.style.display = canLg ? '' : 'none';
  PW_TAB_KEYS.forEach(k => {
    const el = document.getElementById('pw-tab-' + k);
    if (el) el.style.display = sbCanSeePage('weekly:' + k) ? '' : 'none';
  });
  // Storico meteo (modal dal v18.339.0): pulsante nel Controllo Produzione e finestra
  const canMs = sbCanSeePage('weekly:meteo-storico');
  const msBtn = document.getElementById('ms-btn');
  if (msBtn) msBtn.style.display = canMs ? '' : 'none';
  if (!canMs && typeof msAperto === 'function' && msAperto()) msChiudi();
  // Diario operatore/cantiere (v18.363.0): solo admin/responsabili (SB_PAGINE_RESPONSABILI)
  const canDio = sbCanSeePage('diario');
  const dioBtn = document.getElementById('dio-btn');
  if (dioBtn) dioBtn.style.display = canDio ? '' : 'none';
  if (!canDio && typeof dioAperto === 'function' && dioAperto()) dioChiudi();
  const weeklyEl = document.getElementById('screen-weekly');
  const mappaEl = document.getElementById('screen-mappa');
  const prgScr = document.getElementById('screen-programmazione');
  const onWeekly = weeklyEl && !weeklyEl.classList.contains('hidden');
  const onMappa = mappaEl && !mappaEl.classList.contains('hidden');
  const onPrg = prgScr && !prgScr.classList.contains('hidden');
  const lgScr = document.getElementById('screen-logistica');
  const onLg = lgScr && !lgScr.classList.contains('hidden');
  const navAdm = document.getElementById('nav-admin');
  if (navAdm) navAdm.style.display = sbIsAdmin() ? '' : 'none';
  const admScr = document.getElementById('screen-admin');
  const onAdm = admScr && !admScr.classList.contains('hidden');
  // Se lo screen aperto non è più visibile per il ruolo corrente, si ripiega sul
  // primo consentito nell'ordine Dashboard -> Pianificazione -> Mappa -> Programmazione.
  const ripiega = () => {
    if (canDash) switchScreen('dashboard');
    else if (anyWeekly) switchScreen('weekly');
    else if (canMappa) switchScreen('mappa');
    else if (canPrg) switchScreen('programmazione');
    else if (canLg) switchScreen('logistica');
  };
  if ((onMappa && !canMappa) || (onWeekly && !anyWeekly) || (onPrg && !canPrg) || (onLg && !canLg) || (onAdm && !sbIsAdmin())) ripiega();
  else if (!onWeekly && !onMappa && !onPrg && !onLg && !onAdm && !canDash) ripiega();
  if (onWeekly && typeof _pwActiveTab !== 'undefined' && !sbCanSeePage('weekly:' + _pwActiveTab)) {
    const allowed = PW_TAB_KEYS.find(k => sbCanSeePage('weekly:' + k));
    if (allowed) pwSwitchTab(allowed);
  }
}

// Banner "sola lettura" in header + badge ruolo accanto al nome utente
function sbApplyReadOnlyBanner() {
  const banner = document.getElementById('readonly-banner');
  if (banner) {
    banner.style.display = sbCanWrite() ? 'none' : '';
    // Guest della logistica: sola lettura ovunque tranne gli alloggi (lgPuoScrivere).
    banner.textContent = (!sbCanWrite() && typeof lgPuoScrivere === 'function' && lgPuoScrivere())
      ? '👁 Sola lettura sulla pianificazione — puoi modificare solo gli alloggi della Logistica.'
      : '👁 Sei in sola lettura — le modifiche non vengono salvate.';
  }
  document.body.classList.toggle('pw-readonly', !sbCanWrite());
  const badge = document.getElementById('sb-role-badge');
  if (badge) {
    const labels = { admin: 'Admin', responsabile: 'Responsabile', operatore: 'Operatore · sola lettura', guest: 'Guest · sola lettura' };
    const aree = typeof sbAreeEtichetta === 'function' ? sbAreeEtichetta() : '';
    badge.textContent = (labels[sbRole()] || '') + (aree ? ' · ' + aree : '');
  }
}

async function sbLogActivity(action, details = {}) {
  if (!_sbClient || !_sbUser) return;
  try {
    await _sbClient.from('activity_log').insert({
      user_email: _sbUser.email,
      action,
      details
    });
  } catch(e) {
    console.warn('Log error:', e);
  }
}

// Lettura del registro: Amministrazione → Registro attività (src/js/admin-registro.js).

/* ===================== SESSIONI ATTIVE (admin) ===================== */
let _sbSessionId = null;
let _sbHeartbeatTimer = null;

function sbGenerateSessionId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'sess_' + Date.now() + '_' + Math.random().toString(36).slice(2);
}

async function sbStartHeartbeat() {
  if (!_sbUser || !_sbClient) return;
  // Riusa lo stesso session_id se già presente in sessionStorage (stessa tab,
  // anche dopo un refresh) — solo l'apertura di una tab/dispositivo realmente
  // nuovo genera un session_id diverso, e quindi una riga distinta in tabella.
  try {
    _sbSessionId = sessionStorage.getItem('dashboard_session_id');
    if (!_sbSessionId) {
      _sbSessionId = sbGenerateSessionId();
      sessionStorage.setItem('dashboard_session_id', _sbSessionId);
    }
  } catch(e) {
    _sbSessionId = sbGenerateSessionId();
  }

  // Pulizia: rimuove sessioni "morte" (nessun heartbeat da 5+ minuti) — evita
  // che vecchie tab/refresh senza logout esplicito si accumulino per sempre.
  try {
    const sogliaStale = new Date(Date.now() - 5*60*1000).toISOString();
    await _sbClient.from('active_sessions').delete().lt('last_seen', sogliaStale);
  } catch(e) { console.warn('sbStartHeartbeat cleanup error:', e); }

  try {
    await _sbClient.from('active_sessions').upsert({
      session_id: _sbSessionId,
      user_email: _sbUser.email,
      login_at: new Date().toISOString(),
      last_seen: new Date().toISOString(),
    });
  } catch(e) { console.warn('sbStartHeartbeat insert error:', e); }

  clearInterval(_sbHeartbeatTimer);
  _sbHeartbeatTimer = setInterval(async () => {
    if (!_sbUser || !_sbSessionId) return;
    try {
      await _sbClient.from('active_sessions')
        .update({ last_seen: new Date().toISOString() })
        .eq('session_id', _sbSessionId);
    } catch(e) { console.warn('sbHeartbeat update error:', e); }
  }, 45000);
}

async function sbStopHeartbeat() {
  clearInterval(_sbHeartbeatTimer);
  _sbHeartbeatTimer = null;
  if (_sbSessionId && _sbClient) {
    try { await _sbClient.from('active_sessions').delete().eq('session_id', _sbSessionId); }
    catch(e) { console.warn('sbStopHeartbeat delete error:', e); }
  }
  _sbSessionId = null;
  try { sessionStorage.removeItem('dashboard_session_id'); } catch(e) {}
}

// Elenco delle sessioni: Amministrazione → Utenti e accessi (src/js/admin-utenti.js).

// Backup e ripristino: Amministrazione → Backup e ripristino (src/js/admin.js).

/* ===================== GESTIONE UTENTI (admin) ===================== */
// Crea/elenca/modifica ruolo/elimina utenti Supabase Auth. Passa sempre dalla
// Edge Function 'admin-users' (service_role key, mai esposta al client): il
// client anon non ha e non deve avere accesso all'Admin API di Supabase Auth.
async function sbCallAdminUsers(action, extra) {
  const { data, error } = await _sbClient.functions.invoke('admin-users', {
    body: { action, ...extra }
  });
  if (error) {
    // Il body dell'errore (messaggio custom della function, es. 403/400) arriva
    // in error.context; senza questo fallback si vedrebbe solo "FunctionsHttpError".
    let msg = error.message || 'Errore chiamata funzione';
    try { const body = await error.context.json(); if (body?.error) msg = body.error; } catch(e) {}
    throw new Error(msg);
  }
  if (data && data.error) throw new Error(data.error);
  return data;
}

// Etichette e chiavi delle pagine assegnabili ad hoc a un utente Guest (stesse
// chiavi usate da sbCanSeePage()/PW_TAB_KEYS per il gating lato client).
const SB_PAGE_LABELS = {
  'dashboard': 'Dashboard',
  'weekly:griglia': 'Griglia',
  'weekly:ferie': 'Ferie',
  'weekly:mappa': 'Mappa',
  'weekly:spostamenti': 'Spostamenti',
  'weekly:ricerca-squadre': 'Ricerca Squadre',
  'weekly:autoplan': 'Auto-pianifica',
  'weekly:controllo': 'Controllo Produzione',
  'weekly:avanzamento': 'Avanzamento comuni',
  'weekly:prestazioni': 'Prestazioni operatori',
  'weekly:meteo-storico': 'Storico meteo',
  'weekly:doppia': 'Doppia Week',
  'mappa': 'Mappa (vista d\'insieme)',
  'programmazione': 'Programmazione',
  'logistica': 'Logistica (alloggi; un guest con questa pagina può modificare gli alloggi)',
};
function sbAllPageKeys() {
  return ['dashboard', ...PW_TAB_KEYS.map(k => 'weekly:' + k).filter(k => !SB_PAGINE_RESPONSABILI.includes(k)), 'weekly:meteo-storico', 'mappa', 'programmazione', 'logistica'];
}
// Interfaccia di utenti, ruoli e pagine guest: Amministrazione → Utenti e accessi
// (src/js/admin-utenti.js).

const SB_URL = 'https://ypbuleyropgoqalwioqb.supabase.co';
const SB_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlwYnVsZXlyb3Bnb3FhbHdpb3FiIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODIzNjYyNTAsImV4cCI6MjA5Nzk0MjI1MH0.FMcI8lvGcuEQEJJLPFBt4BloyTzLPOQ4UZGBGd5G7WM';

let _sbClient = null;
let _sbUser   = null;
let _sbSyncing = false;
let _sbRealtimeChannel = null;
let _sbAutoPushTimer = null;
let _sbPwPushTimer = null; // timer dedicato per pwData/pwFerie
// _sbLastRemoteUpdatedAt rimosso: sostituito da _sbRemoteTs per dominio // timestamp dell'ultimo payload scaricato, per rilevare conflitti

const SB_TABLE = 'staffing_state';
const SB_ROW_ID = 1;
const SB_ROW_CORE = 1;
const SB_ROW_PLANNING = 2;
const SB_ROW_FERIE = 3;
const SB_ROW_DW = 4;
const _sbRemoteTs = { 1: null, 2: null, 3: null, 4: null };
const _sbDirty = { core: false, planning: false, ferie: false, dw: false };

function sbInit() {
  try {
    // egFetch (egress-contatore.js) = fetch che conta i byte di risposta per tabella/funzione
    _sbClient = egStrumenta(supabase.createClient(SB_URL, SB_ANON_KEY, { global: { fetch: egFetch } }));
  } catch(e) {
    console.error('Supabase init error:', e);
  }
}

function sbUpdateUI(stato, msg, extra) {
  const dot  = document.getElementById('sb-status-dot');
  const text = document.getElementById('sb-status-text');
  const last = document.getElementById('sb-last-sync');
  const banner = document.getElementById('sb-banner');
  if (!dot) return;
  const colors = { ok:'#22c55e', error:'#ef4444', idle:'#94a3b8', syncing:'#3b82f6', conflict:'#f59e0b' };
  dot.style.background = colors[stato] || colors.idle;
  text.textContent = msg || '';
  if (extra && last) { last.textContent = extra; last.classList.remove('hidden'); }
  else if (last) last.classList.add('hidden');
  if (banner) banner.style.display = 'flex';
}

async function sbLogin() {
  const email = document.getElementById('sb-email').value.trim();
  const pwd   = document.getElementById('sb-password').value;
  const errEl = document.getElementById('sb-login-error');
  const btn   = document.getElementById('sb-login-btn');

  if (!email || !pwd) { errEl.textContent = 'Inserisci email e password.'; errEl.style.display='block'; return; }
  btn.textContent = 'Accesso in corso…'; btn.disabled = true;
  errEl.style.display = 'none';

  try {
    const { data, error } = await _sbClient.auth.signInWithPassword({ email, password: pwd });
    if (error) throw error;
    _sbUser = data.user;
    await sbOnLoggedIn();
  } catch(e) {
    errEl.textContent = e.message || 'Errore di accesso.';
    errEl.style.display = 'block';
    btn.textContent = 'Accedi'; btn.disabled = false;
  }
}

async function sbOnLoggedIn() {
  document.getElementById('sb-login-screen').style.display = 'none';
  const emailEl = document.getElementById('sb-user-email');
  if (emailEl) emailEl.textContent = _sbUser.email;
  // Rilegge utente da Supabase per avere user_metadata aggiornati
  try {
    const { data: { user } } = await _sbClient.auth.getUser();
    if (user) _sbUser = user;
  } catch(e) { console.warn('getUser error:', e); }
  // Il token usato dalle RLS deve contenere il ruolo in app_metadata (v18.369.0).
  await sbRuoloTokenAllinea();
  // Barra utente: stato sync, «Sincronizza» e strumenti admin (.sb-solo-admin) solo agli
  // admin; gli altri vedono nome al centro + Cambia password / Esci (CSS su .sb-banner-admin).
  const banner = document.getElementById('sb-banner');
  if (banner) banner.classList.toggle('sb-banner-admin', sbIsAdmin());
  if (typeof aiApplyWidgetVisibility === 'function') aiApplyWidgetVisibility();
  await Promise.all([sbFnLoad(), sbAreeLoad()]);
  sbFnApply(); // chiama anche sbApplyPageVisibility()
  sbFnSubscribe();
  sbAreeSubscribe();
  // Stile dell'app scelto dall'admin (tabella app_impostazioni), non blocca il login.
  sbTemaLoad();
  sbTemaSubscribe();
  sbApplyReadOnlyBanner();
  sbUpdateUI('syncing', 'Sync: caricamento dati…');
  // Sottotask Jira giornalieri (tabella pw_jira_subtask) prima del primo render della Griglia.
  await pwJsubLoad();
  await sbPull();
  sbLogActivity('Login', { email: _sbUser.email });
  sbStartHeartbeat();
  sbSubscribeRealtime();
  pwNvSubscribe();
  pwNvUpdateButton();
  pwJsubSubscribe();
  // Anomalie ignorate del Controllo anomalie (tabella condivisa), non blocca il login.
  cpaIgnLoad();
  cpaIgnSubscribe();
  // Programmazione: se all'avvio è stata ripristinata quella schermata, ora c'è l'utente.
  if (typeof prgDopoLogin === 'function') prgDopoLogin();
  // Amministrazione (solo admin): voce di menu, avvisi in background, ultima schermata.
  if (typeof admDopoLogin === 'function') admDopoLogin();
  // Aree aziendali: pagina iniziale dell'area, una volta per scheda del browser.
  sbAreeDopoLogin();
}

// Il JWT con cui girano le RLS porta app_metadata com'era quando è stato emesso. Se il ruolo
// (o le pagine guest) letti ora dal server sono diversi — migrazione appena fatta, ruolo cambiato
// dall'admin — si chiede subito un token nuovo invece di aspettare il rinnovo orario.
async function sbRuoloTokenAllinea() {
  try {
    const am = (_sbUser && _sbUser.app_metadata) || {};
    if (!am.role) return;
    const { data } = await _sbClient.auth.getSession();
    const tok = data && data.session && data.session.access_token;
    if (!tok) return;
    const b64 = tok.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(decodeURIComponent(escape(atob(b64))));
    const tam = claims.app_metadata || {};
    if (tam.role === am.role && JSON.stringify(tam.guest_pages || []) === JSON.stringify(am.guest_pages || [])) return;
    await _sbClient.auth.refreshSession();
  } catch (e) { console.warn('Rinnovo token ruolo:', e); }
}

function sbSubscribeRealtime() {
  if (_sbRealtimeChannel) return; // già sottoscritto
  try {
    _sbRealtimeChannel = _sbClient
      .channel('staffing-sync')
      .on('postgres_changes',
        { event: 'UPDATE', schema: 'public', table: SB_TABLE },
        (payload) => {
          // Ignora i propri salvataggi (stesso utente)
          const changedRow = payload.new;
          if (changedRow && changedRow.payload && changedRow.payload._savedBy === _sbUser?.email) return;
          // Il payload può mancare nell'evento (righe grandi): il nostro push ha già registrato
          // quel timestamp in _sbRemoteTs, quindi non c'è niente da rileggere.
          if (changedRow && changedRow.updated_at && _sbRemoteTs[changedRow.id] === changedRow.updated_at) return;
          console.log('Realtime: aggiornamento da altro utente, pull…');
          sbPullDaRealtime();
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') console.log('Realtime: connesso');
        if (status === 'CHANNEL_ERROR') console.warn('Realtime: errore canale');
      });
  } catch(e) { console.warn('Realtime subscribe error:', e); }
}

async function sbLogout() {
  if (_sbRealtimeChannel) {
    try { _sbClient.removeChannel(_sbRealtimeChannel); } catch(e) {}
    _sbRealtimeChannel = null;
  }
  pwNvUnsubscribe();
  if (typeof prgUnsubscribe === 'function') prgUnsubscribe();
  if (typeof lgUnsubscribe === 'function') lgUnsubscribe();
  pwJsubUnsubscribe();
  cpaIgnUnsubscribe();
  sbFnUnsubscribe();
  sbAreeUnsubscribe();
  sbTemaUnsubscribe();
  await sbStopHeartbeat();
  await _sbClient.auth.signOut();
  if (typeof admAperta === 'function' && admAperta()) switchScreen('dashboard');
  const navAdm = document.getElementById('nav-admin');
  if (navAdm) navAdm.style.display = 'none';
  _sbUser = null;
  document.getElementById('sb-login-screen').style.display = 'flex';
  const banner = document.getElementById('sb-banner');
  banner.style.display = 'none';
  banner.classList.remove('sb-banner-admin');
}

function sbShowChangePwd() {
  const modal = document.getElementById('sb-pwd-modal');
  document.getElementById('sb-pwd-new').value = '';
  document.getElementById('sb-pwd-confirm').value = '';
  document.getElementById('sb-pwd-error').style.display = 'none';
  document.getElementById('sb-pwd-success').style.display = 'none';
  document.getElementById('sb-pwd-btn').textContent = 'Salva';
  document.getElementById('sb-pwd-btn').disabled = false;
  modal.style.display = 'flex';
}

function sbClosePwdModal() {
  document.getElementById('sb-pwd-modal').style.display = 'none';
}

async function sbChangePwd() {
  const newPwd     = document.getElementById('sb-pwd-new').value;
  const confirmPwd = document.getElementById('sb-pwd-confirm').value;
  const errEl      = document.getElementById('sb-pwd-error');
  const okEl       = document.getElementById('sb-pwd-success');
  const btn        = document.getElementById('sb-pwd-btn');

  errEl.style.display = 'none';
  okEl.style.display  = 'none';

  if (newPwd.length < 6) {
    errEl.textContent = 'La password deve essere di almeno 6 caratteri.';
    errEl.style.display = 'block'; return;
  }
  if (newPwd !== confirmPwd) {
    errEl.textContent = 'Le password non coincidono.';
    errEl.style.display = 'block'; return;
  }

  btn.textContent = 'Salvataggio…'; btn.disabled = true;
  try {
    const { error } = await _sbClient.auth.updateUser({ password: newPwd });
    if (error) throw error;
    okEl.textContent = 'Password aggiornata con successo!';
    okEl.style.display = 'block';
    setTimeout(() => sbClosePwdModal(), 1800);
  } catch(e) {
    errEl.textContent = e.message || 'Errore durante il cambio password.';
    errEl.style.display = 'block';
    btn.textContent = 'Salva'; btn.disabled = false;
  }
}

// Un salvataggio di un collega può toccare più righe in pochi ms (es. Griglia + Ferie):
// gli eventi Realtime vengono raccolti in un solo pull invece di uno per riga.
let _sbPullTimer = null;
// Un evento arrivato mentre un pull è già in corso non va perso: si rifà il pull alla fine.
let _sbPullAncora = false;
let _sbPrimoPullFatto = false;
// Scheda in background (minimizzata, altra scheda): non si scarica nulla finché non torna in
// primo piano. Un browser lasciato aperto scaricava ogni salvataggio dei colleghi (payload
// intero del dominio) senza che nessuno guardasse; ora un solo pull al ritorno.
let _sbPullSospeso = false;
function sbPullDaRealtime() {
  if (document.visibilityState === 'hidden') { _sbPullSospeso = true; return; }
  clearTimeout(_sbPullTimer);
  _sbPullTimer = setTimeout(() => sbPull(), 400);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && _sbPullSospeso) {
    _sbPullSospeso = false;
    sbPullDaRealtime();
  }
});

async function sbPull() {
  if (_sbSyncing) { _sbPullAncora = true; return; }
  _sbSyncing = true;
  sbUpdateUI('syncing', 'Sync: caricamento…');
  try {
    // Due passi (v18.389.0): prima solo id + updated_at (pochi byte), poi il payload — che pesa
    // ~800 kB in tutto — solo delle righe cambiate dall'ultimo sync. Prima ogni pull scaricava
    // sempre tutte e 4 le righe anche quando non era cambiato nulla (13 MB in 16 pull misurati).
    const idDomini = [SB_ROW_CORE, SB_ROW_PLANNING, SB_ROW_FERIE, SB_ROW_DW];
    const { data: leggeri, error: errLeggeri } = await _sbClient
      .from(SB_TABLE)
      .select('id, updated_at')
      .in('id', idDomini);
    if (errLeggeri) throw errLeggeri;

    const rows = {};
    (leggeri || []).forEach(r => { rows[r.id] = r; });
    // Da scaricare: primo pull (nessun timestamp noto), timestamp diverso o mancante.
    const daScaricare = idDomini.filter(id => rows[id] && (!_sbRemoteTs[id] || !rows[id].updated_at || rows[id].updated_at !== _sbRemoteTs[id]));
    if (daScaricare.length) {
      const { data: pieni, error: errPieni } = await _sbClient
        .from(SB_TABLE)
        .select('id, payload, updated_at')
        .in('id', daScaricare);
      if (errPieni) throw errPieni;
      // Si usa l'updated_at della lettura completa: se la riga è cambiata fra i due passi, il
      // timestamp salvato resta quello del payload realmente applicato.
      (pieni || []).forEach(r => { rows[r.id] = r; });
    }

    // Migrazione: se row 1 contiene ancora pw_data/pw_ferie (formato pre-v18.15)
    let needsMigration = false;
    if (rows[SB_ROW_CORE] && rows[SB_ROW_CORE].payload) {
      const p = rows[SB_ROW_CORE].payload;
      if (p.pw_data && !rows[SB_ROW_PLANNING]) {
        rows[SB_ROW_PLANNING] = { payload: { pw_data: p.pw_data }, updated_at: rows[SB_ROW_CORE].updated_at };
        delete p.pw_data;
        needsMigration = true;
      }
      if (p.pw_ferie && !rows[SB_ROW_FERIE]) {
        rows[SB_ROW_FERIE] = { payload: { pw_ferie: p.pw_ferie }, updated_at: rows[SB_ROW_CORE].updated_at };
        delete p.pw_ferie;
        needsMigration = true;
      }
    }

    // Indietro/Avanti (undo-history.js): la modifica locale ancora in attesa diventa un passo
    // prima che i dati remoti la sostituiscano; dopo, la base si riallinea senza creare passi
    // (Dashboard: dbUndoRebase() alla fine di loadState; Pianificazione: qui sotto).
    await dbUndoFlush();
    await pwUndoFlush();

    // Si applica (e si ridisegna) solo il dominio cambiato sul server dall'ultimo sync:
    // prima ogni salvataggio di un collega ridisegnava Dashboard e tab aperto per intero,
    // anche se aveva toccato solo un'altra parte (es. le Ferie mentre si guarda la Griglia).
    // Primo pull (_sbRemoteTs null) e migrazione: tutto.
    const cambiato = id => !!(rows[id] && (needsMigration || !_sbRemoteTs[id] || !rows[id].updated_at || rows[id].updated_at !== _sbRemoteTs[id]));
    const cambioCore = cambiato(SB_ROW_CORE);
    const cambioPw = cambiato(SB_ROW_PLANNING) || cambiato(SB_ROW_FERIE) || cambiato(SB_ROW_DW);

    // Applica core
    if (cambioCore && rows[SB_ROW_CORE].payload) {
      const snap = rows[SB_ROW_CORE].payload;
      const keys = ['commesse_pipeline','operatori','assegnazioni','commesse_attive_extra',
                    'staffing_modificato','commesse_chiuse','commesse_attive_meta','commesse_escluse',
                    'attestati_registro','dpi_disponibili','dpi_catalogo','limitazioni_registro','limitazioni_catalogo',
                    'fornitori','wo_tipi'];
      keys.forEach(k => { if (snap[k] !== undefined) sbSetLocal(k, snap[k]); });
      await loadState();
      renderAll();
    }

    // Applica planning (anche in locale: pwLoad() rilegge pw_data dal local storage ad ogni
    // refresh/apertura della Pianificazione Settimanale — senza questo sbSetLocal, quella
    // rilettura sovrascriverebbe silenziosamente i dati appena scaricati con l'ultima copia
    // locale obsoleta, "perdendo" le modifiche di un altro utente dopo un refresh).
    if (cambiato(SB_ROW_PLANNING) && rows[SB_ROW_PLANNING].payload && rows[SB_ROW_PLANNING].payload.pw_data) {
      pwData = rows[SB_ROW_PLANNING].payload.pw_data;
      sbSetLocal('pw_data', pwData);
    }
    // Applica ferie (stesso motivo: pwFerieLoad() rilegge pw_ferie dal local storage)
    if (cambiato(SB_ROW_FERIE) && rows[SB_ROW_FERIE].payload && rows[SB_ROW_FERIE].payload.pw_ferie) {
      pwFerie = rows[SB_ROW_FERIE].payload.pw_ferie;
      sbSetLocal('pw_ferie', pwFerie);
    }
    if (cambiato(SB_ROW_FERIE) && rows[SB_ROW_FERIE].payload && rows[SB_ROW_FERIE].payload.pw_ferie_dettagli) {
      pwFerieDettagli = rows[SB_ROW_FERIE].payload.pw_ferie_dettagli;
      sbSetLocal('pw_ferie_dettagli', pwFerieDettagli);
    }
    // Applica doppia week (stesso motivo di planning/ferie: senza sbSetLocal, un reload
    // prima che sbPull() finisca mostrerebbe doppia-week vuota invece dell'ultima copia nota)
    if (cambiato(SB_ROW_DW) && rows[SB_ROW_DW].payload && rows[SB_ROW_DW].payload.pw_doppia_week) {
      pwDoppiaWeek = rows[SB_ROW_DW].payload.pw_doppia_week;
      sbSetLocal('pw_doppia_week', pwDoppiaWeek);
    }
    // Festivi di default sulle ferie appena scaricate (weekly-festivi.js), prima del rebase.
    if (typeof pwFestiviApplica === 'function') pwFestiviApplica();
    await pwUndoRebase();
    // Ferie → ORE NON LAVORATE (staffing-ferie.js): in memoria, salvato solo da chi ha
    // salvato le ferie (pwFerieSave), così due colleghi non spingono lo stesso ricalcolo.
    const annoPreparato = (cambioCore || !_sbPrimoPullFatto) && stfPreparaAnno(ANNO);
    const ferieAllineate = (cambioPw || cambioCore || !_sbPrimoPullFatto) && stfFerieAllinea();
    if (annoPreparato || ferieAllineate) {
      ricalcolaAllocOperatori();
      await dbUndoRebase();
      renderAll();
    }

    // Aggiorna timestamp per dominio
    [SB_ROW_CORE, SB_ROW_PLANNING, SB_ROW_FERIE, SB_ROW_DW].forEach(id => {
      if (rows[id] && rows[id].updated_at) _sbRemoteTs[id] = rows[id].updated_at;
    });

    // Ridisegno "morbido" del tab aperto (scroll e campo in scrittura preservati, nessun
    // «Caricamento…» intermedio): vedi pwRidisegnaDopoSync in weekly-nav.js.
    // Il primo pull dopo il login attiva il tab come prima (selettori, header, classi).
    const weeklyEl = document.getElementById('screen-weekly');
    if (!_sbPrimoPullFatto) {
      if (weeklyEl && !weeklyEl.classList.contains('hidden')) {
        pwSwitchTab(typeof _pwActiveTab !== 'undefined' ? _pwActiveTab : 'griglia');
      }
    } else if (cambioPw || cambioCore) {
      pwRidisegnaDopoSync();
    }
    _sbPrimoPullFatto = true;
    // Lo screen Mappa legge pwData: va ridisegnato anche lui dopo un pull, altrimenti
    // resterebbe fermo alla pianificazione precedente finché non si cambia giorno.
    if ((cambioPw || cambioCore) && typeof mlOnDataChanged === 'function') mlOnDataChanged();
    // La Logistica legge i giorni delle squadre da pwData (e gli operatori dal core).
    if ((cambioPw || cambioCore) && typeof lgOnDataChanged === 'function') lgOnDataChanged();
    // Il modal Genera mail, se aperto, riporta nel nuovo pwData le note scritte nel frattempo.
    if (cambioPw && typeof pwMailOnDataChanged === 'function') pwMailOnDataChanged();

    const ora = new Date().toLocaleTimeString('it-IT', { hour:'2-digit', minute:'2-digit' });
    sbUpdateUI('ok', 'Sync: aggiornato ✓', 'Ultimo sync: ' + ora);

    // Migrazione automatica (solo se il ruolo può scrivere: un ruolo di sola lettura
    // non deve marcare dirty né innescare un push automatico)
    if (needsMigration && sbCanWrite()) {
      _sbDirty.core = true; _sbDirty.planning = true; _sbDirty.ferie = true;
      setTimeout(() => sbPush(), 1500);
    }
  } catch(e) {
    console.error('sbPull error:', e);
    sbUpdateUI('error', 'Sync: errore — ' + e.message);
  }
  _sbSyncing = false;
  if (_sbPullAncora) { _sbPullAncora = false; sbPull(); }
}

async function sbSync() { await sbPull(); }

async function sbPush() {
  if (!_sbUser) return false;
  // Backstop: un ruolo di sola lettura non deve mai arrivare a scrivere su Supabase,
  // nemmeno tramite un push automatico (debounce/heartbeat) innescato da un percorso
  // che non passa dai guard nei singoli chokepoint (es. migrazioni automatiche).
  // Silenzioso (nessun modale): l'utente non ha compiuto un'azione diretta qui.
  if (!sbCanWrite()) { _sbDirty.core = _sbDirty.planning = _sbDirty.ferie = _sbDirty.dw = false; return false; }
  try {
    const domains = [];
    if (_sbDirty.core) {
      const keys = ['commesse_pipeline','operatori','assegnazioni','commesse_attive_extra',
                    'staffing_modificato','commesse_chiuse','commesse_attive_meta','commesse_escluse',
                    'attestati_registro','dpi_disponibili','dpi_catalogo','limitazioni_registro','limitazioni_catalogo',
                    'fornitori','wo_tipi'];
      const snap = { _savedAt: new Date().toISOString(), _version: '18', _savedBy: _sbUser.email };
      for (const k of keys) { try { snap[k] = await sget(k); } catch{} }
      domains.push({ id: SB_ROW_CORE, payload: snap, key: 'core' });
    }
    if (_sbDirty.planning) {
      domains.push({ id: SB_ROW_PLANNING, payload: { pw_data: pwData, _savedBy: _sbUser.email }, key: 'planning' });
    }
    if (_sbDirty.ferie) {
      domains.push({ id: SB_ROW_FERIE, payload: { pw_ferie: pwFerie, pw_ferie_dettagli: pwFerieDettagli, _savedBy: _sbUser.email }, key: 'ferie' });
    }
    if (_sbDirty.dw) {
      domains.push({ id: SB_ROW_DW, payload: { pw_doppia_week: pwDoppiaWeek, _savedBy: _sbUser.email }, key: 'dw' });
    }
    if (domains.length === 0) return true;

    // Controllo conflitti per dominio. NON usciamo alla prima collisione: un conflitto
    // su un dominio non deve far perdere le modifiche locali di altri domini dirty nello
    // stesso batch (es. planning+ferie salvati insieme per via del debounce condiviso).
    const conflicting = [];
    const clean = [];
    for (const d of domains) {
      const { data: remote, error: checkErr } = await _sbClient
        .from(SB_TABLE).select('updated_at').eq('id', d.id).single();
      if (checkErr && checkErr.code !== 'PGRST116') throw checkErr;
      if (remote && remote.updated_at && _sbRemoteTs[d.id] && remote.updated_at !== _sbRemoteTs[d.id]) {
        conflicting.push(d);
      } else {
        clean.push(d);
      }
    }

    // Scrittura dei domini senza conflitto SUBITO, prima di un eventuale sbPull(): così le
    // modifiche locali arrivano sul server prima che sbPull() sovrascriva lo stato in memoria.
    for (const d of clean) {
      const ts = new Date().toISOString();
      const { data: pushed, error } = await _sbClient
        .from(SB_TABLE)
        .upsert({ id: d.id, payload: d.payload, updated_at: ts })
        .select('updated_at')
        .single();
      if (error) throw error;
      _sbRemoteTs[d.id] = (pushed && pushed.updated_at) ? pushed.updated_at : ts;
      _sbDirty[d.key] = false;
      // Log attività per Griglia/Ferie/Doppia Week: questi domini non passano da saveState()
      // (che logga solo le azioni "core"), quindi finora un cambio qui non lasciava traccia
      // nel Log Attività admin — vedi anche pwAnno/pwWeek, la settimana attualmente aperta.
      if (d.key === 'planning') sbLogActivity('Modifica Griglia', { anno: pwAnno, week: pwWeek });
      else if (d.key === 'ferie') sbLogActivity('Modifica Ferie', { anno: pwAnno, week: pwWeek });
      else if (d.key === 'dw') sbLogActivity('Modifica Doppia Week', { anno: pwAnno, week: pwWeek });
    }

    if (conflicting.length > 0) {
      const nomi = conflicting.map(d => d.key).join(', ');
      conflicting.forEach(d => console.warn('sbPush: conflitto su dominio ' + d.key));
      sbUpdateUI('conflict', 'Sync: conflitto su ' + nomi + ' — ricarico…');
      await sbPull();
      sbUpdateUI('conflict', '⚠ Dati ricaricati: un altro utente ha modificato ' + nomi + '. Riprova.');
      return false;
    }

    const ora = new Date().toLocaleTimeString('it-IT', { hour:'2-digit', minute:'2-digit' });
    sbUpdateUI('ok', 'Sync: salvato ✓', 'Ultimo salvataggio: ' + ora);
    return true;
  } catch(e) {
    console.error('sbPush error:', e);
    sbUpdateUI('error', 'Sync: errore salvataggio — ' + e.message);
    return false;
  }
}

function sbScheduleAutoPush() {
  if (!_sbUser) return;
  clearTimeout(_sbAutoPushTimer);
  _sbAutoPushTimer = setTimeout(() => sbPush(), 3000);
}

function sbSetLocal(k, v) {
  try { sessionStorage.setItem(k, JSON.stringify(v)); } catch{}
  if (typeof window.storage !== 'undefined') {
    try { window.storage.set(k, JSON.stringify(v)); } catch{}
  }
}

/* ===================== CONTROLLO NUOVA VERSIONE ===================== */
// Le schede già aperte quando viene pubblicata una nuova versione continuano
// a eseguire il JS vecchio finché non ricaricano: questo poll periodico
// confronta la versione nell'header con quella del file pubblicato e avvisa
// l'utente con un banner, invece di lasciare che scopra di essere disallineato
// solo quando qualcosa si comporta in modo strano.
let _versionCheckTimer = null;
const VERSION_CHECK_INTERVAL_MS = 5 * 60 * 1000;

async function checkForNewVersion() {
  try {
    const current = document.getElementById('app-version')?.textContent.trim();
    if (!current) return;
    const res = await fetch(location.pathname + '?_v=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) return;
    const html = await res.text();
    const m = html.match(/id="app-version"[^>]*>\s*([^<]+?)\s*</);
    const remote = m && m[1];
    if (remote && remote !== current) showVersionBanner(remote);
  } catch(e) { console.warn('checkForNewVersion error:', e); }
}

function showVersionBanner(remoteVersion) {
  const el = document.getElementById('version-banner');
  if (!el || el.dataset.shown === '1') return;
  el.dataset.shown = '1';
  const txt = document.getElementById('version-banner-text');
  if (txt) txt.textContent = '🔄 È disponibile una nuova versione (' + remoteVersion + ') — aggiorna quando vuoi.';
  el.style.display = 'flex';
}

function reloadForNewVersion() { location.reload(); }

function startVersionCheck() {
  if (_versionCheckTimer) return;
  checkForNewVersion();
  _versionCheckTimer = setInterval(checkForNewVersion, VERSION_CHECK_INTERVAL_MS);
}

async function sbInitAndCheck() {
  startVersionCheck();
  // Mostra sempre il login screen come primo step
  document.getElementById('sb-login-screen').style.display = 'flex';

  // Se le credenziali non sono ancora configurate, mostra avviso
  if (SB_URL === 'INSERISCI_SUPABASE_URL' || SB_ANON_KEY === 'INSERISCI_SUPABASE_ANON_KEY') {
    const errEl = document.getElementById('sb-login-error');
    if (errEl) {
      errEl.textContent = '⚠️ Credenziali Supabase non configurate. Inserisci SB_URL e SB_ANON_KEY nel file HTML.';
      errEl.style.display = 'block';
    }
    const btn = document.getElementById('sb-login-btn');
    if (btn) btn.disabled = true;
    return;
  }

  sbInit();
  if (!_sbClient) return;

  // Controlla se esiste già una sessione attiva
  try {
    const { data: { session } } = await _sbClient.auth.getSession();
    if (session && session.user) {
      _sbUser = session.user;
      await sbOnLoggedIn();
    }
  } catch(e) {
    console.warn('Supabase session check failed:', e);
  }
}

