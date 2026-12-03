/* ==================== HELPER MAPPE (layer base + toggle stradale/satellite) ==================== */

/* Layer stradale condiviso da TUTTE le mappe dell'app (Mappa squadre, Residenze,
   Pianifica spostamenti, Ricerca squadre, screen Mappa).
   NON usa più 'https://{s}.tile.openstreetmap.org/...': i sottodomini a/b/c sono
   deprecati e il server OSM risponde servendo, al posto della cartografia, tile
   con scritto "Access blocked — App is not following the tile usage policy" —
   a video un mosaico di riquadri gialli/neri (fix v18.174.0). La vista satellite
   non era toccata perché passa da Esri, da cui il sintomo "satellite sì, stradale no".
   Poi CARTO Voyager, finché (nov 2026, fix v18.279.0) ha iniziato a servire tile
   con scritto "API KEY REQUIRED" (HTTP 200, ~2KB): stesso sintomo, mappa stradale
   vuota. Ora Esri World Street Map, dallo stesso server del satellite e dell'ibrida,
   gratuito e senza API key. Se torna a rompersi, scaricare una tile e GUARDARLA:
   questi servizi rispondono 200 anche quando bloccano. Modificare qui vale per
   tutte le mappe. */
function mapStreetLayer() {
  return L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Tiles © Esri — Source: Esri, HERE, Garmin, USGS, © OpenStreetMap contributors',
    maxZoom: 19
  });
}

/* Vista base preferita, ricordata per browser. Il default è SATELLITE: la vista
   stradale ha dato problemi di resa ripetuti (vedi mapStreetLayer) e il satellite
   Esri si è sempre comportato bene, quindi è lui a dover essere il punto di
   partenza. Chi preferisce la stradale la sceglie dal controllo in alto a destra
   e la scelta resta memorizzata per tutte le mappe dell'app. */
const MAP_BASE_KEY = 'map_base_layer';
const MAP_BASE_NOMI = { stradale: 'Stradale', satellite: 'Satellite', ibrida: 'Ibrida' };
function mapPreferredBase() {
  try {
    const v = localStorage.getItem(MAP_BASE_KEY);
    return MAP_BASE_NOMI[v] ? v : 'satellite';
  } catch (_) { return 'satellite'; }
}

// Aggiunge un controllo Leaflet in alto a destra per scegliere la vista base:
// stradale, satellite (Esri World Imagery) o ibrida (satellite + strade e nomi di
// città/luoghi dai layer di riferimento Esri, gli stessi del basemap «Imagery
// Hybrid» di ArcGIS). Tutti gratuiti, nessuna API key.
// Il chiamante ha già fatto streetLayer.addTo(map): se la preferenza è un'altra
// vista lo si sostituisce qui, così tutte le mappe partono dalla stessa vista.
function mapAddSatelliteToggle(map, streetLayer) {
  const esri = s => 'https://server.arcgisonline.com/ArcGIS/rest/services/' + s + '/MapServer/tile/{z}/{y}/{x}';
  const satTile = () => L.tileLayer(esri('World_Imagery'), {
    attribution: 'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics',
    maxZoom: 19
  });
  const satLayer = satTile();
  // Le etichette stanno in un pane sopra le tile ma sotto marker e popup.
  if (!map.getPane('mapEtichette')) {
    const pane = map.createPane('mapEtichette');
    pane.style.zIndex = 250;
    pane.style.pointerEvents = 'none';
  }
  const ibridaLayer = L.layerGroup([
    satTile(),
    L.tileLayer(esri('Reference/World_Transportation'), { pane: 'mapEtichette', maxZoom: 19 }),
    L.tileLayer(esri('Reference/World_Boundaries_and_Places'), {
      pane: 'mapEtichette', maxZoom: 19,
      attribution: 'Etichette © Esri, HERE, Garmin, © OpenStreetMap contributors'
    })
  ]);
  const basi = { stradale: streetLayer, satellite: satLayer, ibrida: ibridaLayer };
  const pref = mapPreferredBase();
  if (pref !== 'stradale') {
    if (map.hasLayer(streetLayer)) map.removeLayer(streetLayer);
    basi[pref].addTo(map);
  }
  const ctrl = {};
  Object.keys(basi).forEach(k => { ctrl[MAP_BASE_NOMI[k]] = basi[k]; });
  L.control.layers(ctrl, null, { position: 'topright' }).addTo(map);
  map.on('baselayerchange', ev => {
    const k = Object.keys(MAP_BASE_NOMI).find(x => MAP_BASE_NOMI[x] === ev.name) || 'stradale';
    try { localStorage.setItem(MAP_BASE_KEY, k); } catch (_) {}
  });
}

/* ==================== NAVIGAZIONE SCHERMATA ==================== */
function switchScreen(screen) {
  if (screen === 'dashboard' && !sbCanSeePage('dashboard')) return;
  if (screen === 'weekly' && !PW_TAB_KEYS.some(k => sbCanSeePage('weekly:' + k))) return;
  if (screen === 'mappa' && !sbCanSeePage('mappa')) return;
  if (screen === 'programmazione' && !sbCanSeePage('programmazione')) return;
  if (screen === 'logistica' && !sbCanSeePage('logistica')) return;
  if (screen === 'admin' && !sbIsAdmin()) return;
  const _cpTorna = document.getElementById('cp-torna-btn');
  if (_cpTorna) _cpTorna.remove();
  const mainEl   = document.querySelector('main');
  const weeklyEl = document.getElementById('screen-weekly');
  const mappaEl  = document.getElementById('screen-mappa');
  const prgScr   = document.getElementById('screen-programmazione');
  const lgScr    = document.getElementById('screen-logistica');
  const admScr   = document.getElementById('screen-admin');
  const navDash  = document.getElementById('nav-dashboard');
  const navWk    = document.getElementById('nav-weekly');
  const navMl    = document.getElementById('nav-mappa');
  const navPrg   = document.getElementById('nav-programmazione');
  const navLg    = document.getElementById('nav-logistica');
  const navAdm   = document.getElementById('nav-admin');
  try { localStorage.setItem('last_screen', screen); } catch (_) {}

  // Schermata visibile prima del cambio: la nuova entra in dissolvenza solo se è un'altra (v18.357.0).
  const _schermi = [mainEl, weeklyEl, mappaEl, prgScr, lgScr, admScr].filter(Boolean);
  const _primaVisibile = _schermi.find(el => !el.classList.contains('hidden'));
  // Stato "spento" comune, poi si riaccende solo lo screen richiesto: con tre
  // schermate il vecchio if/else a due rami lasciava scoperte le combinazioni.
  mainEl.classList.add('hidden');
  weeklyEl.classList.add('hidden');
  if (mappaEl) mappaEl.classList.add('hidden');
  if (prgScr) prgScr.classList.add('hidden');
  if (lgScr) lgScr.classList.add('hidden');
  if (admScr) admScr.classList.add('hidden');
  [navDash, navWk, navMl, navPrg, navLg, navAdm].forEach(n => n && n.classList.remove('active'));
  // Pannello elemento e popover della Programmazione sono fuori dallo screen (position:fixed)
  if (screen !== 'programmazione' && typeof prgChiudiDrawer === 'function') { prgChiudiDrawer(); prgPopChiudi(); }
  // Il timer di refresh Jira della Mappa gira solo mentre la Mappa è aperta
  // (vedi mlStartAutoRefresh): uscendo da qualsiasi altra parte va fermato.
  if (typeof mlStopAutoRefresh === 'function') mlStopAutoRefresh();

  if (screen === 'weekly') {
    weeklyEl.classList.remove('hidden');
    if (navWk) navWk.classList.add('active');
    pwLoad().then(() => pwSwitchTab(typeof _pwActiveTab !== 'undefined' ? _pwActiveTab : 'griglia'));
  } else if (screen === 'mappa') {
    if (mappaEl) mappaEl.classList.remove('hidden');
    if (navMl) navMl.classList.add('active');
    // La Mappa legge pwData: senza pwLoad() la prima apertura diretta (ripristino
    // di last_screen) troverebbe la pianificazione vuota.
    pwLoad().then(() => mlEnter());
  } else if (screen === 'programmazione') {
    if (prgScr) prgScr.classList.remove('hidden');
    if (navPrg) navPrg.classList.add('active');
    prgEnter();
  } else if (screen === 'logistica') {
    if (lgScr) lgScr.classList.remove('hidden');
    if (navLg) navLg.classList.add('active');
    // Legge pwData (giorni delle squadre): come per la Mappa, prima pwLoad().
    pwLoad().then(() => lgEnter());
  } else if (screen === 'admin') {
    // Amministrazione (admin.js, solo admin): utenti, registro, backup, impostazioni.
    if (admScr) admScr.classList.remove('hidden');
    if (navAdm) navAdm.classList.add('active');
    admEnter();
  } else {
    mainEl.classList.remove('hidden');
    if (navDash) navDash.classList.add('active');
  }
  const _oraVisibile = _schermi.find(el => !el.classList.contains('hidden'));
  if (_primaVisibile && _oraVisibile && _oraVisibile !== _primaVisibile) snAnimaEntrata(_oraVisibile, 'sn-entra-schermo');
}

/* ==================== TAB GRIGLIA / FERIE / MAPPA ==================== */
let _pwActiveTab = (function(){
  try {
    const t = localStorage.getItem('pw_last_tab') || 'griglia';
    return t === 'meteo-storico' ? 'controllo' : t;   // non più un tab dal v18.339.0 (modal #ms-modal)
  } catch(_) { return 'griglia'; }
})();
// Ricorda la posizione di scroll di ciascun tab (Griglia/Ferie/Mappa = scroll pagina,
// Controllo Produzione = scroll interno alla tabella) finché non si fa il refresh.
let _pwScrollY = { griglia: 0, ferie: 0, autoplan: 0, controllo: 0, doppia: 0, avanzamento: 0, prestazioni: 0 };
let _cpTableScrollTop = 0;

// Sottocategorie che non usano la settimana del menu laterale (v18.343.0): Avanzamento comuni e
// Prestazioni hanno un periodo proprio, Doppia Week un prospetto mensile con le sue frecce.
const PW_TAB_SENZA_WEEK = ['avanzamento', 'prestazioni', 'doppia'];

function pwSwitchTab(tab) {
  // «Pianifica spostamenti» (v18.331.0, modal aperto dalla Mappa), «Ricerca Squadre»
  // (v18.332.0, modal dalla toolbar della Griglia) e «Mappa squadre» (tolta nel v18.334.0:
  // domicili nella vista «Domicilio operatori» della Mappa) non sono più tab: un
  // pw_last_tab rimasto salvato riporta alla Griglia. Nemmeno «Storico meteo» (v18.339.0,
  // modal #ms-modal aperto dal Controllo Produzione): riporta al Controllo Produzione.
  if (tab === 'spostamenti' || tab === 'ricerca-squadre' || tab === 'mappa') tab = 'griglia';
  if (tab === 'meteo-storico') tab = 'controllo';
  if (!sbCanSeePage('weekly:' + tab)) {
    const allowed = PW_TAB_KEYS.find(k => sbCanSeePage('weekly:' + k));
    if (allowed && allowed !== tab) { pwSwitchTab(allowed); }
    return;
  }
  // Il "Torna al Controllo Produzione" (cpApriInGriglia) vale solo finché si resta in Griglia
  if (tab !== 'griglia') { const _cpTorna = document.getElementById('cp-torna-btn'); if (_cpTorna) _cpTorna.remove(); }
  // Salva la posizione di scroll del tab che si stava lasciando, per ripristinarla al ritorno
  const _leavingTab = _pwActiveTab;
  _pwScrollY[_leavingTab] = window.scrollY;
  if (_leavingTab === 'controllo') {
    const _cpc = document.getElementById('cp-table-container');
    if (_cpc) _cpTableScrollTop = _cpc.scrollTop;
  }
  _pwActiveTab = tab;
  // Memorizza ultima tab e settimana per ripristinarle al refresh
  try {
    localStorage.setItem('pw_last_tab', tab);
    localStorage.setItem('pw_last_anno', String(pwAnno));
    localStorage.setItem('pw_last_week', String(pwWeek));
  } catch (_) {}
  const headerDates = document.getElementById('pw-header-dates');
  if (headerDates) {
    const _mon = isoWeekToMonday(pwAnno, pwWeek);
    const _sat = new Date(_mon); _sat.setUTCDate(_mon.getUTCDate() + 5);
    headerDates.textContent = `${formatDate(_mon)} — ${formatDate(_sat)} ${pwAnno}`;   // il numero della week è nel selettore
  }
  const _annoSel = document.getElementById('pw-anno');
  if (_annoSel) _annoSel.value = String(pwAnno);
  // Il <select> settimane va ripopolato qui (non solo dentro pwRender/Griglia): se il tab
  // ripristinato all'apertura non è la Griglia, altrimenti resta vuoto finché non ci si passa.
  pwPopulateWeekSelect();
  // Il banner statistiche è comune a tutti i tab: va ricalcolato sulla settimana
  // corrente indipendentemente dal tab visualizzato, non solo quando si è in Griglia.
  pwRenderStats();
  const tg = document.getElementById('pw-tab-griglia');
  const tf = document.getElementById('pw-tab-ferie');
  const tap = document.getElementById('pw-tab-autoplan');
  const tc = document.getElementById('pw-tab-controllo');
  const td = document.getElementById('pw-tab-doppia');
  const tav = document.getElementById('pw-tab-avanzamento');
  const tpr = document.getElementById('pw-tab-prestazioni');
  const vg = document.getElementById('pw-view-griglia');
  const vf = document.getElementById('pw-view-ferie');
  const vap = document.getElementById('pw-view-autoplan');
  const vc = document.getElementById('pw-view-controllo');
  const vd = document.getElementById('pw-view-doppia');
  const vav = document.getElementById('pw-view-avanzamento');
  const vpr = document.getElementById('pw-view-prestazioni');

  [tg, tf, tap, tc, td, tav, tpr].forEach(t => t && t.classList.remove('active'));
  [vg, vf, vap, vc, vd, vav, vpr].forEach(v => v && v.classList.add('hidden'));
  // Menu laterale (v18.343.0): le card della settimana solo in Griglia; la settimana del menu
  // nascosta dove non conta (sottocategorie con periodo o mese propri).
  const _statsBanner = document.getElementById('pw-stats-banner');
  if (_statsBanner) _statsBanner.style.display = tab === 'griglia' ? '' : 'none';
  if (tab !== 'griglia') { const _pop = document.getElementById('pw-stat-popover'); if (_pop) _pop.remove(); }
  const _periodo = document.getElementById('pw-periodo');
  if (_periodo) _periodo.style.display = PW_TAB_SENZA_WEEK.includes(tab) ? 'none' : '';

  if (tab === 'autoplan') {
    // Lista e bozza sono per settimana: apInit() le ricarica se è cambiata la week.
    tap.classList.add('active');
    vap.classList.remove('hidden');
    apInit();
    window.scrollTo(0, _pwScrollY.autoplan || 0);
  } else if (tab === 'ferie') {
    tf.classList.add('active');
    vf.classList.remove('hidden');
    pwFerieRender();
    window.scrollTo(0, _pwScrollY.ferie || 0);
  } else if (tab === 'controllo') {
    tc.classList.add('active');
    vc.classList.remove('hidden');
    // Nota: NON azzerare _collapseSets('cp') qui — commesse/squadre collassate devono restare
    // come l'utente le ha lasciate finché non fa il refresh della pagina.
    pwControlloLoad().then(() => {
      const _cpc = document.getElementById('cp-table-container');
      if (_cpc) _cpc.scrollTop = _cpTableScrollTop;
      window.scrollTo(0, _pwScrollY.controllo || 0);
    });
  } else if (tab === 'doppia') {
    td.classList.add('active');
    vd.classList.remove('hidden');
    pwDoppiaWeekRender();
    window.scrollTo(0, _pwScrollY.doppia || 0);
  } else if (tab === 'avanzamento') {
    // Commessa/comune propri, indipendenti dalla settimana della Griglia.
    tav.classList.add('active');
    vav.classList.remove('hidden');
    avRender();
    window.scrollTo(0, _pwScrollY.avanzamento || 0);
  } else if (tab === 'prestazioni') {
    // Rendimento operatori (prestazioni.js): periodo e commessa propri, solo admin/responsabile.
    tpr.classList.add('active');
    vpr.classList.remove('hidden');
    prfRender();
    window.scrollTo(0, _pwScrollY.prestazioni || 0);
  } else {
    tg.classList.add('active');
    vg.classList.remove('hidden');
    // Nota: NON azzerare _collapseSets('pw') qui — commesse/squadre collassate devono restare
    // come l'utente le ha lasciate finché non fa il refresh della pagina.
    pwRender();
    window.scrollTo(0, _pwScrollY.griglia || 0);
  }
  // Solo su un cambio vero di sottosezione: pwSwitchTab è richiamata anche per cambio
  // settimana, Indietro/Avanti e permessi, e lì la vista non deve «rientrare» (v18.357.0).
  if (_leavingTab !== tab) snAnimaEntrata(document.querySelector('#screen-weekly [id^="pw-view-"]:not(.hidden)'));
}

// Ridisegno del tab aperto dopo un sync arrivato da un collega (sbPull). Prima si
// richiamava pwSwitchTab, che in Controllo Produzione svuotava la tabella («Caricamento
// dati…») e rileggeva tutto, e ovunque ricreava i campi mentre ci si stava scrivendo:
// ogni salvataggio di un altro utente dava uno "sfarfallio" a tutti gli altri.
let _pwSyncRimandato = false;
function pwRidisegnaDopoSync() {
  const weeklyEl = document.getElementById('screen-weekly');
  if (!weeklyEl || weeklyEl.classList.contains('hidden')) return;
  // Campo in scrittura nella Pianificazione: il ridisegno lo ricreerebbe perdendo testo e
  // cursore. Si rimanda a quando il campo perde il focus (il suo onchange, che scatta
  // prima del blur, ha già salvato il valore); passando a un altro campo si rimanda ancora.
  const att = document.activeElement;
  if (att && weeklyEl.contains(att) && att.matches('input, textarea, select, [contenteditable="true"]')) {
    if (!_pwSyncRimandato) {
      _pwSyncRimandato = true;
      att.addEventListener('blur', () => {
        setTimeout(() => { _pwSyncRimandato = false; pwRidisegnaDopoSync(); }, 0);
      }, { once: true });
    }
    return;
  }
  const tab = _pwActiveTab;
  const y = window.scrollY;
  if (tab === 'griglia') {
    pwRender();
  } else if (tab === 'controllo') {
    pwRenderStats();
    pwControlloLoad({ silenzioso: true });
  } else if (tab === 'ferie') {
    pwRenderStats();
    pwFerieRender();
  } else if (tab === 'doppia') {
    pwRenderStats();
    pwDoppiaWeekRender();
  } else {
    pwSwitchTab(tab);
    return;
  }
  window.scrollTo(0, y);
}

