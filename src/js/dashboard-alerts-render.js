/* ===================== ALERT SOVRA-ALLOCAZIONE E CARENZE ===================== */
// I gruppi di «Da sistemare» partono chiusi: quelli aperti dall'utente restano aperti
// fra un renderAll() e l'altro grazie a _alertAperti (in fondo a renderAlerts).

function renderAlerts() {
  const mc = meseCorrente();
  const errori = [];

  // Operatori sovra-allocati (mesi futuri)
  getOperatoriAttivi().forEach(op => {
    const mesiKO = [];
    for (let i = mc; i < 12; i++) {
      const gl = stfGiorniLavorativi(i);
      const gg = op.alloc_mensile[i] || 0;
      if (gg > gl) mesiKO.push(MESI[i] + ' (+' + (gg - gl) + 'gg)');
    }
    if (mesiKO.length) errori.push({ tipo: 'sovra', testo: '<b>' + op.nome_esteso + '</b>: sovra-allocato in ' + mesiKO.join(', ') });
  });

  // Commesse con FTE insufficienti (mesi futuri)
  Object.keys(state.commesse_attive_meta).forEach(k => {
    const m = state.commesse_attive_meta[k];
    if (!m || m.risorse_necessarie == null) return;
    const risDich = m.risorse_necessarie;
    const righe = stfRighe().filter(r => r.commessa === k);
    if (!righe.length) return;
    const mesiKO = [];
    for (let i = mc; i < 12; i++) {
      const gl = stfGiorniLavorativi(i);
      const ggTot = righe.reduce((s, r) => s + (Number(r.mesi[i]) || 0), 0);
      if (ggTot === 0) continue;
      const fte = ggTot / gl;
      if (fte < risDich - 0.05) mesiKO.push(MESI[i] + ' (' + fte.toFixed(1) + '/' + risDich + ' FTE)');
    }
    if (mesiKO.length) errori.push({ tipo: 'carenza', testo: '<b>' + k + '</b>: carenza FTE in ' + mesiKO.join(', ') });
  });

  // Operatori staffati nei mesi dopo la fine del rapporto (contratto a termine o ex
  // collega con data): già usciti = «Ex colleghi ancora impiegati», in uscita più avanti
  // = «Staffati dopo la fine del contratto» (v18.382.0; prima solo i contratti già scaduti).
  const oggiStr = new Date().toISOString().slice(0, 10);
  (state.operatori || []).forEach(op => {
    const nome = op.nome_esteso;
    const usc = opUscitaStaffing(nome);
    if (!usc) return;
    const oltre = opStaffatoOltreUscita(nome);
    if (!oltre.length) return;
    const mesiKO = oltre.map(o => MESI[o.i] + ' (' + ggFmt(o.gg) + 'gg)').join(', ');
    if (usc.data < oggiStr) errori.push({ tipo: 'exImpiegato', testo: '<b>' + esc(nome) + '</b> (rapporto terminato il ' + fmtDate(usc.data) + '): ancora impiegato in ' + mesiKO });
    else errori.push({ tipo: 'oltreContratto', testo: '<b>' + esc(nome) + '</b> (' + esc(usc.breve) + '): staffato in ' + mesiKO });
  });

  // Attestati scaduti o in scadenza entro il preavviso (solo operatori del pool).
  // L'elenco viene troncato: con 40+ operatori un giro di rinnovi puo' produrre decine di
  // righe che sommergerebbero gli altri alert — il dettaglio completo sta nella sezione
  // "Attestati & scadenze".
  const scadenzeAtt = attScadenzeOperatori();
  const MAX_ALERT_ATT = 12;
  scadenzeAtt.slice(0, MAX_ALERT_ATT).forEach(sc => {
    const quando = sc.stato === 'scaduto'
      ? 'scaduto il ' + fmtDate(sc.scad) + ' (' + Math.abs(sc.giorni) + ' giorni fa)'
      : 'scade il ' + fmtDate(sc.scad) + ' (tra ' + sc.giorni + ' giorni)';
    errori.push({ tipo: 'attestato', testo: '<b>' + esc(sc.op.nome_esteso || '') + '</b>: ' + esc(sc.nome) + ' ' + quando });
  });
  if (scadenzeAtt.length > MAX_ALERT_ATT) {
    errori.push({ tipo: 'attestato', testo: '<i>… e altri ' + (scadenzeAtt.length - MAX_ALERT_ATT) + ' attestati: vedi la sezione "Attestati &amp; scadenze"</i>' });
  }

  // Commesse attive senza referente tecnico (prima era solo un'etichetta sulla card)
  const senzaReferente = getNomiCommesseAttive().filter(n => !((state.commesse_attive_meta || {})[n] || {}).email_referente);
  senzaReferente.forEach(n => errori.push({ tipo: 'referente', testo: '<b>' + esc(n) + '</b>' }));

  const el = document.getElementById('alert-box');
  if (!el) return;

  // «Da sistemare» (v18.336.0): un gruppo per tipo di problema, con il numero, il
  // dettaglio apribile e il tab dove si risolve. Gli stessi controlli di prima.
  const nAttScaduti = scadenzeAtt.filter(s => s.stato === 'scaduto').length;
  const GRUPPI = [
    { tipo: 'sovra', titolo: 'Operatori sovra-allocati', sub: 'più giorni dei lavorativi in un mese futuro', liv: 'r', vai: ['operatori'], dove: 'Operatori' },
    { tipo: 'carenza', titolo: 'Commesse con carenza di FTE', sub: 'meno FTE di quelli dichiarati', liv: 'r', vai: ['commesse', 'carenza'], dove: 'Commesse' },
    { tipo: 'exImpiegato', titolo: 'Ex colleghi ancora impiegati', sub: 'rapporto terminato, giorni ancora allocati', liv: 'r', vai: ['operatori', 'ex'], dove: 'Operatori' },
    { tipo: 'oltreContratto', titolo: 'Staffati dopo la fine del contratto', sub: 'giorni allocati nei mesi dopo la scadenza del contratto a termine', liv: 'r', vai: ['commesse'], dove: 'Commesse' },
    { tipo: 'attestato', titolo: 'Attestati scaduti o in scadenza', sub: nAttScaduti + ' scaduti, ' + (scadenzeAtt.length - nAttScaduti) + ' in scadenza', liv: nAttScaduti ? 'r' : 'a', vai: ['conformita', 'attestati'], dove: 'Conformità', n: scadenzeAtt.length },
    { tipo: 'referente', titolo: 'Commesse senza referente tecnico', sub: 'da impostare nella scheda della commessa', liv: 'a', vai: ['commesse', 'avvisi'], dove: 'Commesse' },
  ];
  const COLORI = { r: '#ef4444', a: '#f59e0b' };
  let righe = '';
  GRUPPI.forEach(g => {
    const voci = errori.filter(e => e.tipo === g.tipo);
    if (!voci.length) return;
    const n = g.n || voci.length;
    const vaiArgs = g.vai.map(x => '&quot;' + x + '&quot;').join(', ');
    righe += '<details class="db-todo" data-grp="' + g.tipo + '"' + (_alertAperti.has(g.tipo) ? ' open' : '') + ' ontoggle="_alertToggle(this)">' +
      '<summary class="db-todo-row">' +
        '<span class="db-todo-dot" style="background:' + COLORI[g.liv] + ';"></span>' +
        '<span style="min-width:0;"><span style="font-weight:600;font-size:13px;color:#0f172a;">' + g.titolo + '</span>' +
          '<span class="db-sub" style="display:block;">' + esc(g.sub) + '</span></span>' +
        '<span class="db-pill ' + (g.liv === 'r' ? 't-carenza' : 't-surplus') + '">' + n + '</span>' +
        '<button type="button" class="db-kpi-vai no-present" onclick="event.preventDefault(); event.stopPropagation(); dbVai(' + vaiArgs + ')">' + g.dove + ' →</button>' +
      '</summary>' +
      '<div class="db-todo-body">' + voci.map(e => '<div>• ' + e.testo + '</div>').join('') + '</div>' +
    '</details>';
  });
  const nTot = GRUPPI.reduce((s, g) => { const v = errori.filter(e => e.tipo === g.tipo).length; return s + (v ? (g.n || v) : 0); }, 0);
  el.innerHTML = '<section class="db-panel">' +
    '<div class="db-panel-head" style="border-bottom:1px solid var(--border);">' +
      '<h2 class="font-semibold text-slate-900" style="margin:0;font-size:15px;">Da sistemare</h2>' +
      (nTot ? '<span class="db-pill t-carenza">' + nTot + '</span>' : '') +
      '<span class="text-xs text-slate-500" style="margin-left:auto;">clic su una riga per il dettaglio</span>' +
    '</div>' +
    (righe || '<div class="db-vuoto">✓ Nessun problema rilevato.</div>') +
  '</section>';
}

// Gruppi di «Da sistemare» aperti: sopravvivono ai renderAll() (che rigenerano il riquadro)
const _alertAperti = new Set();
function _alertToggle(det) {
  const g = det && det.dataset.grp;
  if (!g) return;
  if (det.open) _alertAperti.add(g); else _alertAperti.delete(g);
}

/* ===================== RENDER ALL ===================== */
function renderAll() {
  renderKPI();
  renderAlerts();
  renderDbCarico();
  renderGantt();
  renderSkillFilters();
  renderAttestatiFilters();
  renderDpiCatalogo();
  renderOperatori();
  renderAttestati();
  renderLimitazioni();
  renderDpi();
  renderCommesse();
  renderFornitori();
  renderGap();
}

/* ===================== EVENT BINDING ===================== */
document.addEventListener('DOMContentLoaded', async () => {
  // Sotto-tab della Dashboard subito, prima del caricamento: altrimenti per qualche
  // istante nessun pannello è visibile (il CSS nasconde quelli senza .on).
  dbTabInit();
  await loadState();
  renderRiconciliazione();
  renderAll();

  // Inizializza Supabase sync
  await sbInitAndCheck();

  document.getElementById('op-search').addEventListener('input', e => {
    state.filters.search = e.target.value;
    renderOperatori();
  });
  document.getElementById('op-filter-regione').addEventListener('change', e => {
    state.filters.regione = e.target.value;
    state.filters.provincia = '';
    renderOperatori();
  });
  document.getElementById('op-filter-provincia').addEventListener('change', e => {
    state.filters.provincia = e.target.value;
    renderOperatori();
  });
  document.getElementById('op-filter-seniorita').addEventListener('change', e => {
    state.filters.seniorita = e.target.value;
    renderOperatori();
  });
  document.getElementById('op-filter-wo').addEventListener('change', e => {
    state.filters.wo_tipo = e.target.value;
    renderOperatori();
  });
  document.getElementById('op-filter-aggiunta').addEventListener('change', e => {
    state.filters.aggiunta = e.target.value;
    renderOperatori();
  });
  document.getElementById('commesse-search').addEventListener('input', e => {
    state.searchCommesse = e.target.value;
    renderCommesse();
  });
  document.getElementById('fornitori-search').addEventListener('input', e => {
    state.searchFornitori = e.target.value;
    renderFornitori();
  });
  document.getElementById('btn-add-fornitore').onclick = () => addFornitore();
  document.getElementById('btn-expand-all-fornitori').onclick = () => document.querySelectorAll('.fornitore-card').forEach(d => d.open = true);
  document.getElementById('btn-collapse-all-fornitori').onclick = () => document.querySelectorAll('.fornitore-card').forEach(d => d.open = false);
  // Gantt controls
  const gPipeline = document.getElementById('gantt-pipeline');
  const gHistoric = document.getElementById('gantt-historic');
  const gSort = document.getElementById('gantt-sort');
  if (gPipeline) gPipeline.addEventListener('change', e => { _ganttCfg.pipeline = e.target.checked; renderGantt(); });
  if (gHistoric) gHistoric.addEventListener('change', e => { _ganttCfg.historic = e.target.checked; renderGantt(); });
  if (gSort) gSort.addEventListener('change', e => { _ganttCfg.sort = e.target.value; renderGantt(); });

  // Tab Commesse (Attive / In partenza / Chiuse): prima un handler generico su ogni
  // .tab-btn della pagina, che toccava anche quelli della Pianificazione.
  document.querySelectorAll('#commesse-panel .cm-tab').forEach(b => { b.onclick = () => cmImpostaTab(b.dataset.tab); });
  document.getElementById('btn-add-commessa').onclick = () => openCommessaModal(null);
  document.getElementById('btn-add-op').onclick = () => openOperatoreModal(null);
  document.getElementById('btn-export-op').onclick = () => exportOperatoriXlsx();
  document.getElementById('op-tab-pool').onclick = () => switchOpTab('pool');
  document.getElementById('op-tab-email').onclick = () => switchOpTab('email');
  document.getElementById('op-tab-fornitori').onclick = () => switchOpTab('fornitori');
  opBindToolbar();
  // Anno selector
  const annoSel = document.getElementById('anno-selector');
  if (annoSel) {
    // Genera opzioni dinamicamente: anno corrente -1 fino a +3
    const annoBase = new Date().getFullYear();
    annoSel.innerHTML = '';
    for (let a = annoBase - 1; a <= annoBase + 3; a++) {
      const opt = document.createElement('option');
      opt.value = a;
      opt.textContent = a;
      opt.style.background = '#1a1a1a';
      opt.style.color = '#f9fafb';
      annoSel.appendChild(opt);
    }
    annoSel.value = String(ANNO);
    // Se l'anno salvato non è più nelle opzioni, usa l'anno corrente
    if (!annoSel.value) { ANNO = annoBase; annoSel.value = String(annoBase); }
    annoSel.addEventListener('change', async () => {
      await dbUndoFlush();
      ANNO = parseInt(annoSel.value);
      localStorage.setItem('dashboard_anno', ANNO);
      if (_sbPrimoPullFatto && stfPreparaAnno(ANNO)) stfFerieAllinea();
      ricalcolaAllocOperatori();
      await dbUndoRebase();
      renderAll();
    });
  }
  // btn-export-xlsx e btn-print (Esporta PDF via stampa browser) rimossi in v18.37.0
  // btn-presentation (Modalità presentazione) e i pulsanti Indietro/Avanti della
  // Dashboard rimossi in v18.337.1: la cronologia Dashboard resta su Ctrl+Z / Ctrl+Y.

  // ===== NAVIGAZIONE SCHERMATA =====
  const mainEl   = document.querySelector('main');
  const weeklyEl = document.getElementById('screen-weekly');

  // switchScreen è definita globalmente più avanti
  document.getElementById('nav-dashboard').onclick = () => switchScreen('dashboard');
  document.getElementById('nav-weekly').onclick = () => switchScreen('weekly');
  const _navMappa = document.getElementById('nav-mappa');
  if (_navMappa) _navMappa.onclick = () => switchScreen('mappa');
  const _navPrg = document.getElementById('nav-programmazione');
  if (_navPrg) _navPrg.onclick = () => switchScreen('programmazione');
  const _navLg = document.getElementById('nav-logistica');
  if (_navLg) _navLg.onclick = () => switchScreen('logistica');
  // Amministrazione: ripristinata come ultima schermata solo dopo il login (admDopoLogin),
  // perché qui il ruolo non è ancora noto.
  const _navAdm = document.getElementById('nav-admin');
  if (_navAdm) _navAdm.onclick = () => switchScreen('admin');
  if (typeof prgBind === 'function') prgBind();
  // Toolbar/filtri dello screen Mappa: agganciati una volta sola qui, non ad ogni
  // ingresso nello screen, così non si accumulano handler duplicati.
  if (typeof mlBindToolbar === 'function') mlBindToolbar();

  // Tab griglia / ferie / mappa
  document.getElementById('pw-tab-griglia').onclick = () => pwSwitchTab('griglia');
  document.getElementById('pw-tab-ferie').onclick   = () => pwSwitchTab('ferie');
  document.getElementById('pw-tab-autoplan').onclick = () => pwSwitchTab('autoplan');
  const _spostCalc  = document.getElementById('pw-spost-calcola');
  const _spostClear = document.getElementById('pw-spost-clear');
  if (_spostCalc)  _spostCalc.onclick  = () => pwSpostCalcola();
  if (_spostClear) _spostClear.onclick = () => pwSpostClear();
  document.getElementById('pw-tab-controllo').onclick = () => pwSwitchTab('controllo');
  document.getElementById('pw-tab-doppia').onclick = () => pwSwitchTab('doppia');
  document.getElementById('pw-tab-avanzamento').onclick = () => pwSwitchTab('avanzamento');
  document.getElementById('pw-tab-prestazioni').onclick = () => pwSwitchTab('prestazioni');

  // Carica rubrica geocoding
  _geoCacheLoad();
  // Carica cache meteo cantieri e avvia il refresh periodico (Griglia settimanale)
  _meteoCacheLoad();
  _pcCacheLoad();
  pwStartMeteoTimer();
  // Storico meteo: recupero in background di tutti i giorni passati pianificati (dal primo
  // inserimento), dopo che login e primo pull Supabase hanno avuto il tempo di completarsi.
  setTimeout(() => msStartBackfill(), 20000);

  // Ripristina l'ultima schermata (Dashboard / Pianificazione Settimanale) visualizzata,
  // fatto qui e non nel secondo DOMContentLoaded (init pianificazione) perché richiede
  // che state/Supabase siano già pronti (loadState + sbInitAndCheck sopra).
  try {
    const _last = localStorage.getItem('last_screen');
    if (_last === 'weekly' || _last === 'mappa' || _last === 'programmazione' || _last === 'logistica') switchScreen(_last);
  } catch (_) {}
});

