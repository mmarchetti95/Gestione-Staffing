/* ===================== FUNZIONI NASCOSTE (admin) ===================== */
// L'admin può nascondere pagine e pulsanti ai non-admin dal pannello "🧩 Funzioni".
// Stato condiviso nella tabella Supabase app_funzioni_nascoste (riga presente =
// funzione nascosta; RLS: tutti leggono, solo admin inserisce/cancella), con canale
// Realtime proprio. È un nascondimento di interfaccia, non un controllo di sicurezza:
// i permessi veri restano quelli dei ruoli/RLS.
// Le pagine usano le stesse chiavi di sbCanSeePage()/PW_TAB_KEYS, che le esclude
// anche dalla navigazione; i pulsanti sono nascosti con un foglio di stile generato
// (#sb-fn-style), così vale anche per gli elementi ricreati dai render.
const SB_FN_TABLE = 'app_funzioni_nascoste';

const SB_FN_FUNZIONI = [
  { gruppo: 'Schermate', chiave: 'dashboard', label: '📊 Dashboard', sel: '#nav-dashboard' },
  { gruppo: 'Schermate', chiave: 'mappa', label: '🗺 Mappa (vista live)', sel: '#nav-mappa' },
  // Chiave del vecchio tab (righe già salvate restano valide): dal v18.331.0 è il modal
  // aperto da «Distanze in auto» della Mappa.
  // Chiave della vecchia «Mappa squadre» (righe già salvate restano valide): dal v18.334.0
  // nasconde la vista «Domicilio operatori» della Mappa (mlDomPuo la usa).
  { gruppo: 'Schermate', chiave: 'weekly:mappa', label: '🏠 Mappa: vista «Domicilio operatori» (già solo admin/responsabili)', sel: '#ml-fonte-dom' },
  { gruppo: 'Schermate', chiave: 'weekly:spostamenti', label: '🧭 Pianifica spostamenti (dalla Mappa, «Distanze in auto»)', sel: '[data-help-key="ml-per-apri"], #pw-spost-modal' },
  { gruppo: 'Schermate', chiave: 'programmazione', label: '📋 Programmazione (board tipo Monday)', sel: '#nav-programmazione' },
  { gruppo: 'Schermate', chiave: 'logistica', label: '🏨 Logistica (alloggi delle squadre)', sel: '#nav-logistica' },
  { gruppo: 'Schermate', chiave: 'diario', label: '📜 Diario operatore / cantiere (già solo admin/responsabili)', sel: '#dio-btn, #dio-modal, .dio-apri' },
  { gruppo: 'Pianificazione settimanale', chiave: 'weekly:griglia', label: '📋 Griglia settimanale', sel: '#pw-tab-griglia' },
  { gruppo: 'Pianificazione settimanale', chiave: 'weekly:ferie', label: '🏖 Ferie / Permessi', sel: '#pw-tab-ferie' },
  { gruppo: 'Pianificazione settimanale', chiave: 'weekly:autoplan', label: '🤖 Auto-pianifica', sel: '#pw-tab-autoplan' },
  { gruppo: 'Pianificazione settimanale', chiave: 'weekly:controllo', label: '📊 Controllo produzione', sel: '#pw-tab-controllo' },
  { gruppo: 'Pianificazione settimanale', chiave: 'weekly:avanzamento', label: '📍 Avanzamento comuni', sel: '#pw-tab-avanzamento' },
  { gruppo: 'Pianificazione settimanale', chiave: 'weekly:prestazioni', label: '⚡ Prestazioni operatori (anche il chip ⚡ in Griglia)', sel: '#pw-tab-prestazioni, .prf-griglia' },
  { gruppo: 'Pianificazione settimanale', chiave: 'weekly:doppia', label: '🔁 Doppia Week', sel: '#pw-tab-doppia' },
  { gruppo: 'Griglia', chiave: 'griglia:strumenti', label: '🔧 Aggiorna strumenti Jira', sel: '#pw-strumenti-refresh, #pw-strumenti-status' },
  { gruppo: 'Griglia', chiave: 'griglia:meteo-settimana', label: '⛈️ Meteo settimana', sel: '#pw-weather-week-btn' },
  { gruppo: 'Griglia', chiave: 'griglia:note-variazioni', label: '📝 Note/Variazioni', sel: '#pw-nv-btn' },
  // Chiave del vecchio tab (righe già salvate restano valide): dal v18.332.0 è un modal.
  { gruppo: 'Griglia', chiave: 'weekly:ricerca-squadre', label: '🔍 Ricerca squadre', sel: '#pw-rs-btn, #rs-modal' },
  { gruppo: 'Griglia', chiave: 'griglia:controllo-sottotask', label: '🎫 Controllo sottotask', sel: '#pw-jchk-btn' },
  { gruppo: 'Griglia', chiave: 'griglia:sottotask-jira', label: '🎫 Crea sottotask Jira (per commessa)', sel: '[data-help-key="pw-sottotask-jira"]' },
  { gruppo: 'Griglia', chiave: 'griglia:strutture-jira', label: '🏗️ Crea strutture comuni Jira (per commessa)', sel: '[data-help-key="pw-strutture-jira"]' },
  { gruppo: 'Griglia', chiave: 'griglia:chiusura-settimana', label: '🏁 Chiusura settimana', sel: '#pw-chs-btn, #cp-chs-btn, #chs-modal, #chs-torna-btn' },
  { gruppo: 'Griglia', chiave: 'griglia:genera-mail', label: '📧 Genera mail', sel: '#pw-gen-mail' },
  { gruppo: 'Ferie', chiave: 'ferie:import', label: '📥 Importa Excel ferie', sel: '#pw-ferie-import-btn' },
  { gruppo: 'Controllo produzione', chiave: 'controllo:anomalie', label: '🔍 Controllo anomalie', sel: '#cpa-toggle, #cpa-modal, #cpa-torna-btn' },
  { gruppo: 'Controllo produzione', chiave: 'controllo:timeline', label: '🕘 Timeline worklog', sel: '#cptl-toggle, #cptl-modal' },
  { gruppo: 'Controllo produzione', chiave: 'controllo:timeline-modifica', label: '✎ Timeline: correggi/aggiungi/elimina worklog Jira', sel: '.cptl-add, .cptl-appunti, #cptl-wl-modal, #cptl-cp-modal' },
  { gruppo: 'Controllo produzione', chiave: 'controllo:copia-worklog', label: '⧉ Copia worklog Jira da un operatore a un compagno di squadra', sel: '.cp-cw-btn, #cpcw-modal' },
  { gruppo: 'Controllo produzione', chiave: 'controllo:stato-giornata', label: '✎ Stato: sistema stato e ore di un sottotask su Jira', sel: '.cp-gs-btn, #cpgs-modal' },
  // Chiave del vecchio tab (righe già salvate restano valide): dal v18.339.0 è un modal.
  { gruppo: 'Controllo produzione', chiave: 'weekly:meteo-storico', label: '🌦️ Storico meteo (anche dalla Mappa e da Ctrl+K)', sel: '#ms-btn, #ms-modal, #ms-dett-tab, [data-ml-storico]' },
  { gruppo: 'Controllo produzione', chiave: 'controllo:fornitori-worklog', label: '🏢 Worklog fornitori', sel: '#cpfw-toggle, #cpfw-modal' },
  { gruppo: 'Controllo produzione', chiave: 'controllo:sync-jira', label: '🔄 Sincronizza da Jira', sel: '#cp-sync-jira' },
  { gruppo: 'Controllo produzione', chiave: 'controllo:board-import', label: '📡 Importa da board QField (per squadra) e 🔄 Aggiorna board', sel: '.cp-brd-btn, .cp-brd-agg-btn, #cpbrd-modal' },
  { gruppo: 'Controllo produzione', chiave: 'controllo:mysond', label: '📥 Carica MySond', sel: '#cp-mysond-btn' },
  { gruppo: 'Auto-pianifica', chiave: 'autoplan:assistente', label: '✦ Assistente pianificazione', sel: '.apc-toggle, #apc-panel' },
  { gruppo: 'Auto-pianifica', chiave: 'autoplan:imprevisti', label: '⚡ Imprevisti', sel: '.ap-imprevisti-box' },
  { gruppo: 'Dashboard', chiave: 'dashboard:kpi', label: 'KPI', sel: '#section-kpi' },
  { gruppo: 'Dashboard', chiave: 'dashboard:gantt', label: 'Vista mensile commesse', sel: '#section-gantt' },
  { gruppo: 'Dashboard', chiave: 'dashboard:fornitori', label: '🏢 Fornitori', sel: '#section-fornitori, #op-tab-fornitori' },
  { gruppo: 'Dashboard', chiave: 'dashboard:attestati', label: 'Attestati', sel: '#section-attestati, #db-conf-seg [data-conf="attestati"]' },
  { gruppo: 'Dashboard', chiave: 'dashboard:limitazioni', label: 'Limitazioni', sel: '#section-limitazioni, #db-conf-seg [data-conf="limitazioni"]' },
  { gruppo: 'Dashboard', chiave: 'dashboard:dpi', label: 'DPI', sel: '#section-dpi, #db-conf-seg [data-conf="dpi"]' },
  { gruppo: 'Dashboard', chiave: 'dashboard:gap', label: 'Gap risorse & raccomandazioni', sel: '#section-gap' },
  { gruppo: 'Generale', chiave: 'generale:assistente-ai', label: '🤖 Assistente AI (pulsante flottante)', sel: '#ai-assistant-btn, #ai-assistant-panel' },
];

// vista: '' = tutte, 'nascoste' = solo quelle nascoste (Amministrazione → Funzioni visibili)
const _sbFn = { nascoste: {}, channel: null, anteprima: false, vista: '' };

function sbFnNascosta(chiave) {
  return !!_sbFn.nascoste[chiave];
}

// True se le funzioni nascoste vanno davvero tolte all'utente corrente: sempre per i
// non-admin, per l'admin solo in modalità "anteprima come non-admin".
function sbFnApplicaNascoste() {
  return !sbIsAdmin() || _sbFn.anteprima || (typeof sbAreeInAnteprima === 'function' && sbAreeInAnteprima());
}

// Usata da sbCanSeePage(): una pagina nascosta sparisce dalla navigazione.
function sbFnPaginaVisibile(chiave) {
  return !(sbFnApplicaNascoste() && sbFnNascosta(chiave));
}

async function sbFnLoad() {
  if (!_sbClient) return;
  try {
    const { data, error } = await _sbClient.from(SB_FN_TABLE).select('chiave, nascosta_da, nascosta_il');
    if (error) throw error;
    const m = {};
    (data || []).forEach(r => { m[r.chiave] = { da: r.nascosta_da, il: r.nascosta_il }; });
    _sbFn.nascoste = m;
  } catch (e) {
    // Tabella assente o errore di rete: nessuna funzione nascosta (l'app resta usabile).
    console.warn('Funzioni nascoste: caricamento fallito', e);
  }
}

function sbFnApply() {
  let st = document.getElementById('sb-fn-style');
  if (!st) {
    st = document.createElement('style');
    st.id = 'sb-fn-style';
    document.head.appendChild(st);
  }
  const sel = SB_FN_FUNZIONI.filter(f => sbFnNascosta(f.chiave)).map(f => f.sel).join(', ');
  // Voci fuori dalle aree aziendali dell'utente (sb-aree.js): sempre tolte, anche all'admin in
  // anteprima di un'area (per l'admin senza anteprima sbAreaVisibile è sempre vero).
  const selArea = typeof sbAreaVisibile === 'function'
    ? SB_FN_FUNZIONI.filter(f => !sbFnNascosta(f.chiave) && !sbAreaVisibile(f.chiave)).map(f => f.sel).join(', ')
    : '';
  let css = '';
  if (sel && sbFnApplicaNascoste()) css += sel + ' { display: none !important; } ';
  else if (sel) css += sel + ' { outline: 2px dashed #f59e0b !important; outline-offset: 2px; } ';
  if (selArea) css += selArea + ' { display: none !important; }';
  st.textContent = css;
  // Contatore accanto a «Funzioni visibili» nel menu dell'Amministrazione
  const nNasc = SB_FN_FUNZIONI.filter(f => sbFnNascosta(f.chiave)).length;
  if (typeof admNavN === 'function') admNavN('funzioni', nNasc || '');
  const nav = document.getElementById('nav-admin');
  if (nav) nav.classList.toggle('adm-nav-anteprima', !!_sbFn.anteprima);
  if (typeof sbApplyPageVisibility === 'function') sbApplyPageVisibility();
}

function sbFnSubscribe() {
  if (_sbFn.channel || !_sbClient) return;
  try {
    _sbFn.channel = _sbClient.channel('app-funzioni-nascoste')
      .on('postgres_changes', { event: '*', schema: 'public', table: SB_FN_TABLE }, async () => {
        await sbFnLoad();
        sbFnApply();
        if (typeof admSezioneAperta === 'function' && admSezioneAperta('funzioni')) sbFnRender();
      })
      .subscribe();
  } catch (e) { console.warn('Realtime funzioni nascoste:', e); }
}

function sbFnUnsubscribe() {
  if (!_sbFn.channel) return;
  try { _sbClient.removeChannel(_sbFn.channel); } catch (e) {}
  _sbFn.channel = null;
  _sbFn.nascoste = {};
  _sbFn.anteprima = false;
  sbFnApply();
}

// Dalla v18.362.0 il pannello è la sezione «Funzioni visibili» della schermata Amministrazione.
function sbFnShow() {
  if (!sbIsAdmin()) return;
  admVai('funzioni');
}

function sbFnRender() {
  const box = document.getElementById('sb-fn-list');
  if (!box) return;
  const ant = document.getElementById('sb-fn-anteprima');
  if (ant) ant.checked = _sbFn.anteprima;
  const fmt = ts => { try { return new Date(ts).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' }); } catch (e) { return ''; } };
  const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const q = norm((document.getElementById('sb-fn-cerca') || {}).value || '').trim();
  const nNasc = SB_FN_FUNZIONI.filter(f => sbFnNascosta(f.chiave)).length;
  const rie = document.getElementById('sb-fn-riepilogo');
  if (rie) rie.textContent = nNasc ? nNasc + (nNasc === 1 ? ' nascosta' : ' nascoste') + ' su ' + SB_FN_FUNZIONI.length : 'tutte visibili (' + SB_FN_FUNZIONI.length + ')';
  const voci = SB_FN_FUNZIONI.filter(f =>
    (!_sbFn.vista || sbFnNascosta(f.chiave)) && (!q || norm(f.label + ' ' + f.gruppo).includes(q)));
  let html = '';
  let gruppo = null;
  if (!voci.length) html = '<div style="padding:24px 0;text-align:center;color:#94a3b8;font-size:13px;">' + (_sbFn.vista ? 'Nessuna funzione nascosta.' : 'Nessuna funzione corrisponde alla ricerca.') + '</div>';
  voci.forEach(f => {
    if (f.gruppo !== gruppo) {
      if (gruppo !== null) html += '</div>';
      gruppo = f.gruppo;
      html += '<div style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:.04em;margin:14px 0 6px;">' + esc(gruppo) + '</div><div>';
    }
    const n = _sbFn.nascoste[f.chiave];
    html += '<label style="display:flex;align-items:center;gap:10px;padding:6px 8px;border-radius:6px;cursor:pointer;' + (n ? 'background:#fffbeb;' : '') + '">' +
      '<input type="checkbox" data-chiave="' + esc(f.chiave) + '" onchange="sbFnToggle(this)"' + (n ? '' : ' checked') + ' style="width:16px;height:16px;">' +
      '<span style="font-size:13px;color:#0f172a;flex:1;">' + esc(f.label) + '</span>' +
      (n ? '<span style="font-size:11px;color:#b45309;">nascosta' + (n.da ? ' da ' + esc(n.da) : '') + (n.il ? ' · ' + esc(fmt(n.il)) : '') + '</span>'
         : '<span style="font-size:11px;color:#94a3b8;">visibile a tutti</span>') +
      '</label>';
  });
  if (gruppo !== null) html += '</div>';
  box.innerHTML = html;
}

async function sbFnToggle(input) {
  if (!sbIsAdmin()) return;
  const chiave = input.dataset.chiave;
  const nascondi = !input.checked;
  const f = SB_FN_FUNZIONI.find(x => x.chiave === chiave);
  input.disabled = true;
  try {
    const q = nascondi
      ? _sbClient.from(SB_FN_TABLE).upsert({ chiave }, { onConflict: 'chiave', ignoreDuplicates: true })
      : _sbClient.from(SB_FN_TABLE).delete().eq('chiave', chiave);
    const { error } = await q;
    if (error) throw error;
    if (nascondi) _sbFn.nascoste[chiave] = { da: _sbUser?.email, il: new Date().toISOString() };
    else delete _sbFn.nascoste[chiave];
    sbLogActivity(nascondi ? 'Funzione nascosta' : 'Funzione resa visibile', { funzione: f ? f.label : chiave });
  } catch (e) {
    input.checked = !nascondi;
    showAlertModal('Impossibile salvare: ' + (e.message || e));
  }
  input.disabled = false;
  sbFnApply();
  sbFnRender();
}

function sbFnSetAnteprima(on) {
  if (!sbIsAdmin()) return;
  _sbFn.anteprima = !!on;
  sbFnApply();
}
