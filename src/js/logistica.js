/* ==================== LOGISTICA: ALLOGGI DELLE SQUADRE ====================
   Schermata «🏨 Logistica» (#screen-logistica, prefisso lg*, dal v18.338.0). Serve a chi
   organizza la logistica per assegnare gli alloggi alle squadre in trasferta.
   - I GIORNI vengono dalla Griglia (pwData), in sola lettura: nessuna copia, se un
     pianificatore sposta una squadra la Logistica lo vede al prossimo render (sbPull chiama
     lgOnDataChanged). Settimana propria (_lg.anno/_lg.week), indipendente da pwAnno/pwWeek
     come la Mappa: navigare qui non sposta la Griglia.
   - Le NOTTI stanno fra un giorno e l'altro: notte n = sera del giorno n (0 = lunedì), cioè
     la notte fra il giorno n e il giorno n+1; -1 = domenica sera (partenza anticipata),
     4 = venerdì sera (lavoro il sabato). Di default si vedono solo Lun→Ven (0..3).
   - Dati nelle tabelle Supabase lg_struttura (anagrafica) e lg_pernotto (una riga per
     PERSONA e notte, unica su notte+operatore), migrazione 20261202_logistica.sql, NON in
     pwData. Assegnare «a tutta la squadra» scrive una riga per membro: le squadre si
     ricompongono ogni settimana, la persona resta.
   - «Serve un alloggio» (cella ⚠ manca) = la persona lavora sia il giorno n sia il giorno
     n+1 e non abita vicino al cantiere del giorno dopo (LG_KM_CASA): così chi rientra il
     giovedì pomeriggio (venerdì vuoto in Griglia) non risulta scoperto la notte Gio→Ven.
   - Avvisi su un pernotto: il giorno dopo non è pianificato / è in ferie, oppure la struttura
     è lontana dal cantiere del giorno dopo (LG_KM_LONTANO). Distanze in linea d'aria sulla
     rubrica condivisa _geoCache (meteoGeoFor/mlGeo, mai _geoCache diretto).
   - Scrivono admin, responsabile e i guest con la pagina «logistica» (lgPuoScrivere, stessa
     regola della RLS lg_puo_scrivere()). Non coperta da Indietro/Avanti (come Note/Variazioni).
   Modali (assegna, strutture, rooming list) in logistica-modali.js. */

const LG_T_STRUTTURA = 'lg_struttura';
const LG_T_PERNOTTO = 'lg_pernotto';
const LG_GIORNI = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'];
const LG_NOTTI_BASE = [0, 1, 2, 3];
const LG_NOTTI_EXTRA = [-1, 4];
const LG_NOTTI_TUTTE = [-1, 0, 1, 2, 3, 4];
const LG_KM_CASA = 50;      // abita entro tanti km dal cantiere del giorno dopo: non serve alloggio
const LG_KM_LONTANO = 60;   // struttura oltre tanti km dal cantiere del giorno dopo: avviso
const LG_STATI = {
  da_prenotare: { label: 'Da prenotare', icona: '⏳' },
  richiesta: { label: 'Richiesta inviata', icona: '✉️' },
  confermata: { label: 'Confermata', icona: '✅' },
};
const LG_TIPI = { hotel: '🏨 Hotel', bnb: '🛏 B&B', appartamento: '🏠 Appartamento', altro: '📍 Altro' };
/* Colore di ogni squadra (v18.370.0): fascia a sinistra di tutte le righe del blocco e tinta
   dell'intestazione, per vedere subito dove finisce una squadra e comincia l'altra. Scelto
   per posizione della squadra nella commessa (stessa squadra = stesso colore in tutta la
   settimana); tavolozza categoriale fissa, non segue il tema. */
const LG_SQ_COLORI = ['#2563eb', '#d97706', '#7c3aed', '#059669', '#db2777', '#0891b2', '#65a30d', '#dc2626', '#4f46e5', '#a16207'];

const _lg = {
  anno: null, week: null,
  strutture: null,     // null = non ancora lette
  pernotti: {},        // 'anno|week' -> righe lg_pernotto delle notti -1..4
  inflight: {},
  errore: '',
  filtri: { commessa: '', cerca: '', soloProblemi: false },
  notteExtra: (function () { try { return localStorage.getItem('lg_notti_extra') === '1'; } catch (_) { return false; } })(),
  channel: null,
  ricaricaTimer: null,
  geoInCorso: false,
  geoFalliti: new Set(),
  modello: null,       // ultimo modello disegnato: gli indici data-lg-* puntano qui
  legato: false,
  chiuse: new Set(),   // squadre richiuse (solo intestazione), chiave commessa|squadra; solo in memoria
  visibili: [],        // chiavi delle squadre disegnate nell'ultimo render (per «Comprimi tutte»)
};

function _lgChiaveSquadra(s) { return s.commessa + '|' + s.nome; }

/* Stessa regola della RLS (lg_puo_scrivere): admin/responsabile, oppure guest con la pagina
   «logistica» fra quelle visibili. */
function lgPuoScrivere() {
  if (typeof sbCanWrite === 'function' && sbCanWrite()) return true;
  return typeof sbRole === 'function' && sbRole() === 'guest' && sbGuestPages().includes('logistica');
}

function _lgKey(anno, week) { return anno + '|' + week; }
function _lgNorm(s) { return String(s || '').toLowerCase().trim().replace(/\s+/g, ' '); }
function _lgDataNotte(n, anno, week) {
  const d = isoWeekToMonday(anno == null ? _lg.anno : anno, week == null ? _lg.week : week);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function _lgDdMm(iso) { return iso.slice(8, 10) + '/' + iso.slice(5, 7); }
function _lgLabelNotte(n) { return (n < 0 ? 'Dom' : LG_GIORNI[n]) + '→' + (LG_GIORNI[n + 1] || 'Dom'); }
function _lgLabelNotteLunga(n) {
  return _lgLabelNotte(n) + ' · ' + _lgDdMm(_lgDataNotte(n)) + '→' + _lgDdMm(_lgDataNotte(n + 1));
}
function _lgIndiceNotte(iso) {
  const n = Math.round((Date.parse(iso + 'T00:00:00Z') - isoWeekToMonday(_lg.anno, _lg.week).getTime()) / 86400000);
  return n >= -1 && n <= 4 ? n : null;
}
function _lgSettimanaOggi() {
  const w = isoWeekYear(new Date());
  _lg.anno = w.year; _lg.week = w.week;
}
function lgStruttura(id) {
  return (_lg.strutture || []).find(s => s.id === id) || null;
}
function _lgRigheSettimana() { return _lg.pernotti[_lgKey(_lg.anno, _lg.week)] || null; }

/* ----- Lettura ----- */

async function lgCaricaStrutture(forza) {
  if (_lg.strutture && !forza) return _lg.strutture;
  if (!_sbClient || !_sbUser) return [];
  const { data, error } = await _sbClient.from(LG_T_STRUTTURA).select('*').order('nome');
  if (error) throw error;
  _lg.strutture = data || [];
  return _lg.strutture;
}

async function lgCaricaSettimana(anno, week, forza) {
  const k = _lgKey(anno, week);
  if (!forza && _lg.pernotti[k]) return _lg.pernotti[k];
  if (_lg.inflight[k]) return _lg.inflight[k];
  if (!_sbClient || !_sbUser) return [];
  _lg.inflight[k] = (async () => {
    try {
      const { data, error } = await _sbClient.from(LG_T_PERNOTTO).select('*')
        .gte('notte', _lgDataNotte(-1, anno, week)).lte('notte', _lgDataNotte(4, anno, week))
        .order('notte');
      if (error) throw error;
      _lg.pernotti[k] = data || [];
      return _lg.pernotti[k];
    } finally {
      delete _lg.inflight[k];
    }
  })();
  return _lg.inflight[k];
}

/* ----- Modello della settimana dalla Griglia ----- */

/* Assenza per tutta la giornata (stessa regola di pwFerieTipoGiornata, ma sulla settimana
   della Logistica e non su pwAnno/pwWeek). */
function _lgFerie(nome, g) {
  const fw = pwFerie[_lg.anno] && pwFerie[_lg.anno][_lg.week];
  const tipo = fw && fw[nome] ? pwFerieTipo(fw[nome][g]) : null;
  if (tipo !== 'ferie') return tipo;
  const dw = pwFerieDettagli[_lg.anno] && pwFerieDettagli[_lg.anno][_lg.week];
  const dett = dw && dw[nome] && dw[nome][g];
  const ore = Array.isArray(dett) ? dett.reduce((s, d) => s + (Number(d.ore) || 0), 0) : 0;
  return (ore > 0 && ore < PW_FERIE_ORE_GIORNATA) ? null : tipo;
}

/* { comm: [{ commessa, squadre: [{ nome, commessa, membri: [{ nome, giorni: [voci×6] }] }] }],
     persone: { nome: { giorni: [voci×6] (unione di tutte le squadre), ferie: [×6] } } } */
function lgModello() {
  const sett = pwData[_lg.anno] && pwData[_lg.anno][_lg.week];
  const blocchi = Array.isArray(sett) ? sett : [];
  const persone = {};
  const comm = [];
  blocchi.forEach(bc => {
    if (!bc) return;
    const b = { commessa: bc.commessa || '(senza commessa)', squadre: [] };
    (bc.squadre || []).forEach((sq, si) => {
      const s = { nome: (sq && sq.nome) || ('Squadra ' + (si + 1)), commessa: b.commessa, membri: [] };
      ((sq && sq.operatori) || []).forEach(op => {
        const nome = String((op && op.nome) || '').trim();
        if (!nome) return;
        const giorni = [];
        for (let g = 0; g < 6; g++) giorni.push(pwCellVoci((op.giorni || {})[g]));
        s.membri.push({ nome, giorni });
        const p = persone[nome] || (persone[nome] = { nome, giorni: [[], [], [], [], [], []], ferie: [], squadre: [] });
        giorni.forEach((v, g) => v.forEach(x => p.giorni[g].push(x)));
        p.squadre.push(b.commessa + ' · ' + s.nome);
      });
      if (s.membri.length) b.squadre.push(s);
    });
    if (b.squadre.length) comm.push(b);
  });
  Object.values(persone).forEach(p => { for (let g = 0; g < 6; g++) p.ferie[g] = _lgFerie(p.nome, g); });
  return { comm, persone };
}

function _lgLavora(p, g) {
  return !!p && g >= 0 && g <= 5 && p.giorni[g].length > 0 && !p.ferie[g];
}

function _lgIndicePernotti(righe) {
  const idx = {};
  (righe || []).forEach(r => { idx[r.operatore + '|' + r.notte] = r; });
  return idx;
}

/* ----- Distanze ----- */

function _lgGeoCantiere(nome) {
  return typeof meteoGeoFor === 'function' ? meteoGeoFor(nome) : null;
}
function _lgKmMin(lat, lng, voci) {
  let min = null;
  (voci || []).forEach(v => {
    const g = _lgGeoCantiere(v.cantiere);
    if (!g) return;
    const km = haversineKm(lat, lng, g.lat, g.lng);
    if (min === null || km < min) min = km;
  });
  return min;
}
function _lgOperatore(nome) {
  return (state.operatori || []).find(o => (o.nome_esteso || o.nome_breve || o.nome) === nome) || null;
}
/* Comune di residenza (stessa chiave della vista «Domicilio operatori» della Mappa). Usato
   solo per decidere se serve un alloggio: il comune non viene mai mostrato qui. */
function _lgChiaveCasa(op) {
  if (!op || typeof _mlDomNomeComune !== 'function') return '';
  const n = _mlDomNomeComune(op);
  return n ? _lgNorm(n) : '';
}
function _lgKmCasa(nome, voci) {
  const k = _lgChiaveCasa(_lgOperatore(nome));
  const g = k && typeof mlGeo === 'function' ? mlGeo(k) : null;
  return g ? _lgKmMin(g.lat, g.lng, voci) : null;
}

/* Cantieri di riferimento per la notte n: quelli del giorno dopo, altrimenti del giorno stesso. */
function _lgRiferimento(p, n) {
  if (_lgLavora(p, n + 1)) return p.giorni[n + 1];
  if (_lgLavora(p, n)) return p.giorni[n];
  return [];
}

/* Analisi di una persona in una notte: { pern, serve, vicinoCasa, avvisi[] }. */
function lgAnalisi(p, n, idx) {
  const pern = p ? idx[p.nome + '|' + _lgDataNotte(n)] || null : null;
  const out = { pern, serve: false, vicinoCasa: false, avvisi: [] };
  if (!p) return out;
  const dopo = n + 1;
  if (!pern) {
    if (n >= 0 && _lgLavora(p, n) && _lgLavora(p, dopo)) {
      const km = _lgKmCasa(p.nome, p.giorni[dopo]);
      if (km !== null && km <= LG_KM_CASA) out.vicinoCasa = true;
      else out.serve = true;
    }
    return out;
  }
  if (!_lgLavora(p, dopo)) {
    if (dopo <= 5 && p.ferie[dopo]) out.avvisi.push(LG_GIORNI[dopo] + ': ' + (p.ferie[dopo] === 'ferie' ? 'in ferie' : 'non disponibile'));
    else out.avvisi.push((LG_GIORNI[dopo] || 'Domenica') + ' non lavora in Griglia: forse rientra prima');
  }
  const s = lgStruttura(pern.struttura_id);
  const rif = _lgRiferimento(p, n);
  if (s && s.lat != null && s.lng != null && rif.length) {
    const km = _lgKmMin(s.lat, s.lng, rif);
    if (km !== null && km > LG_KM_LONTANO) {
      out.avvisi.push('Struttura a ' + Math.round(km) + ' km dal cantiere (' + rif.map(v => v.cantiere).join(', ') + ')');
    }
  }
  return out;
}

function _lgProblema(an) {
  return an.serve || an.avvisi.length > 0 || (an.pern && an.pern.stato !== 'confermata');
}

function lgNottiVisibili(righe) {
  const s = new Set(LG_NOTTI_BASE);
  if (_lg.notteExtra) LG_NOTTI_EXTRA.forEach(n => s.add(n));
  (righe || []).forEach(r => { const n = _lgIndiceNotte(r.notte); if (n !== null) s.add(n); });
  return [...s].sort((a, b) => a - b);
}

/* ----- Geocodifica in background di cantieri e comuni di residenza mancanti ----- */

function _lgGeoSfondo(mod) {
  if (_lg.geoInCorso || typeof geocodifica !== 'function') return;
  if (typeof _mlGeoCacheReady !== 'undefined' && !_mlGeoCacheReady) {
    if (typeof mlGeoAttendiRubrica === 'function') mlGeoAttendiRubrica().then(() => lgRender()).catch(() => {});
    return;
  }
  const da = new Map();   // chiave -> { nome, commesse: Set }
  mod.comm.forEach(b => b.squadre.forEach(s => s.membri.forEach(m => {
    m.giorni.forEach(voci => voci.forEach(v => {
      const k = _lgNorm(v.cantiere);
      if (!k || k in _geoCache || _lg.geoFalliti.has(k)) return;
      const e = da.get(k) || { nome: v.cantiere, commesse: new Set() };
      e.commesse.add(b.commessa);
      da.set(k, e);
    }));
    const op = _lgOperatore(m.nome);
    const kc = _lgChiaveCasa(op);
    if (kc && !(kc in _geoCache) && !_lg.geoFalliti.has(kc) && !da.has(kc)) da.set(kc, { nome: _mlDomNomeComune(op), commesse: new Set() });
  })));
  if (!da.size) return;
  _lg.geoInCorso = true;
  (async () => {
    let i = 0;
    for (const [k, e] of da) {
      try {
        const r = await geocodifica(e.nome, [...e.commesse]);
        if (!r && !(k in _geoCache)) _lg.geoFalliti.add(k);
      } catch (_) { _lg.geoFalliti.add(k); }
      if (++i % 10 === 0) lgRender();
    }
  })().finally(() => { _lg.geoInCorso = false; lgRender(); });
}

/* ----- Ingresso, navigazione, realtime ----- */

function lgEnter() {
  if (_lg.anno == null) _lgSettimanaOggi();
  lgSubscribe();
  lgRender();
  lgRicarica(false);
}

function lgSchermoAperto() {
  const el = document.getElementById('screen-logistica');
  return !!el && !el.classList.contains('hidden');
}

async function lgRicarica(forza) {
  _lg.errore = '';
  try {
    // Parco auto (logistica-mezzi.js) in parallelo: lgMzRicarica non lancia mai, un suo
    // errore non deve far sparire gli alloggi.
    await Promise.all([lgCaricaStrutture(forza), lgCaricaSettimana(_lg.anno, _lg.week, forza),
      typeof lgMzRicarica === 'function' ? lgMzRicarica(forza) : null]);
  } catch (e) {
    _lg.errore = (e && e.message) || String(e);
  }
  lgRender();
  if (typeof lgModaliOnDataChanged === 'function') lgModaliOnDataChanged();
}

function lgCambiaSettimana(delta) {
  let a = _lg.anno, w = _lg.week + delta;
  if (w < 1) { a--; w = weeksInYear(a); }
  else if (w > weeksInYear(a)) { a++; w = 1; }
  _lg.anno = a; _lg.week = w;
  lgRender();
  lgRicarica(false);
}

/* Chiamata da sbPull quando cambia pwData (pianificazione) o il core (operatori). */
function lgOnDataChanged() {
  if (lgSchermoAperto()) lgRender();
}

function lgSubscribe() {
  if (_lg.channel || !_sbClient || !_sbUser) return;
  const suCambio = (tabella) => {
    if (tabella === 'lg_mezzo' || tabella === 'lg_mezzo_settimana') { if (typeof lgMzInvalida === 'function') lgMzInvalida(tabella); }
    else {
      if (tabella === LG_T_STRUTTURA) _lg.strutture = null;
      _lg.pernotti = {};
    }
    clearTimeout(_lg.ricaricaTimer);
    _lg.ricaricaTimer = setTimeout(() => { if (lgSchermoAperto()) lgRicarica(false); }, 400);
  };
  try {
    _lg.channel = _sbClient.channel('logistica')
      .on('postgres_changes', { event: '*', schema: 'public', table: LG_T_PERNOTTO }, () => suCambio(LG_T_PERNOTTO))
      .on('postgres_changes', { event: '*', schema: 'public', table: LG_T_STRUTTURA }, () => suCambio(LG_T_STRUTTURA))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lg_mezzo' }, () => suCambio('lg_mezzo'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lg_mezzo_settimana' }, () => suCambio('lg_mezzo_settimana'))
      .subscribe();
  } catch (e) { console.warn('Realtime logistica:', e); }
}

function lgUnsubscribe() {
  if (_lg.channel) {
    try { _sbClient.removeChannel(_lg.channel); } catch (_) {}
    _lg.channel = null;
  }
  _lg.strutture = null;
  _lg.pernotti = {};
  if (typeof lgMzReset === 'function') lgMzReset();
}

/* ----- Render ----- */

function _lgScheletro(root) {
  root.innerHTML =
    '<div class="lg-toolbar">' +
      '<div class="lg-tb-gruppo">' +
        '<button class="prg-btn" data-lg="prev" title="Settimana precedente">‹</button>' +
        '<div id="lg-settimana" class="lg-settimana"></div>' +
        '<button class="prg-btn" data-lg="next" title="Settimana successiva">›</button>' +
        '<button class="prg-btn" data-lg="oggi" data-help-key="lg-oggi">Oggi</button>' +
      '</div>' +
      '<div class="lg-tb-gruppo">' +
        '<select id="lg-f-commessa" class="lg-input" data-lg-f="commessa" title="Filtra per commessa"></select>' +
        '<input id="lg-f-cerca" class="lg-input" data-lg-f="cerca" type="search" placeholder="Cerca persona, squadra, cantiere…" style="width:220px;">' +
        '<label class="lg-check" data-help-key="lg-solo-problemi"><input type="checkbox" data-lg-f="soloProblemi"> Solo da sistemare</label>' +
        '<label class="lg-check" data-help-key="lg-notti-extra"><input type="checkbox" data-lg-f="extra"> Anche domenica e venerdì sera</label>' +
        '<button class="prg-btn" id="lg-comprimi" data-lg="comprimi" data-help-key="lg-comprimi">⊟ Comprimi squadre</button>' +
      '</div>' +
      '<div class="lg-tb-gruppo" style="margin-left:auto;">' +
        '<button class="prg-btn" data-lg="strutture" data-help-key="lg-strutture">🏨 Strutture</button>' +
        '<button class="prg-btn lg-mz-ui" data-lg="parco" data-help-key="lg-parco">🚗 Parco auto</button>' +
        '<button class="prg-btn" data-lg="rooming" data-help-key="lg-rooming">📋 Rooming list</button>' +
        '<button class="prg-btn" data-lg="ricarica" title="Rileggi alloggi e strutture" data-help-key="lg-ricarica">↻</button>' +
      '</div>' +
    '</div>' +
    '<div id="lg-riepilogo" class="lg-riepilogo"></div>' +
    '<div id="lg-corpo"></div>';
  root.querySelector('[data-lg-f="extra"]').checked = _lg.notteExtra;
  root.querySelector('[data-lg-f="soloProblemi"]').checked = _lg.filtri.soloProblemi;
}

function _lgBind(root) {
  if (_lg.legato) return;
  _lg.legato = true;
  root.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-lg]');
    if (b) {
      const a = b.getAttribute('data-lg');
      if (a === 'prev') lgCambiaSettimana(-1);
      else if (a === 'next') lgCambiaSettimana(1);
      else if (a === 'oggi') { _lgSettimanaOggi(); lgRender(); lgRicarica(false); }
      else if (a === 'ricarica') lgRicarica(true);
      else if (a === 'strutture') lgApriStrutture();
      else if (a === 'rooming') lgApriRooming();
      else if (a === 'parco') lgApriParco();
      else if (a === 'comprimi') {
        const tutteChiuse = _lg.visibili.length && _lg.visibili.every(k => _lg.chiuse.has(k));
        if (tutteChiuse) _lg.visibili.forEach(k => _lg.chiuse.delete(k));
        else _lg.visibili.forEach(k => _lg.chiuse.add(k));
        _lgRenderCorpo();
      }
      return;
    }
    const tg = ev.target.closest('[data-lg-toggle]');
    if (tg) {
      const k = decodeURIComponent(tg.getAttribute('data-lg-toggle'));
      if (_lg.chiuse.has(k)) _lg.chiuse.delete(k); else _lg.chiuse.add(k);
      _lgRenderCorpo();
      return;
    }
    const mz = ev.target.closest('[data-lg-mz]');
    if (mz) { const [ci, si, id] = mz.getAttribute('data-lg-mz').split('|').map(Number); lgMzApri(ci, si, id || null); return; }
    const mzt = ev.target.closest('[data-lg-mz-togli]');
    if (mzt) { lgMzTogliRiga(Number(mzt.getAttribute('data-lg-mz-togli'))); return; }
    const c = ev.target.closest('[data-lg-cella]');
    if (c) { const [ci, si, mi, n] = c.getAttribute('data-lg-cella').split('|').map(Number); lgApriCella(ci, si, mi, n); return; }
    const sn = ev.target.closest('[data-lg-sqn]');
    if (sn) { const [ci, si, n] = sn.getAttribute('data-lg-sqn').split('|').map(Number); lgApriSquadra(ci, si, [n]); return; }
    const sq = ev.target.closest('[data-lg-sq]');
    if (sq) { const [ci, si] = sq.getAttribute('data-lg-sq').split('|').map(Number); lgApriSquadra(ci, si, null); return; }
    const o = ev.target.closest('[data-lg-orfano]');
    if (o) lgApriOrfano(Number(o.getAttribute('data-lg-orfano')));
  });
  root.addEventListener('input', (ev) => {
    const f = ev.target.getAttribute && ev.target.getAttribute('data-lg-f');
    if (f === 'cerca') { _lg.filtri.cerca = ev.target.value; _lgRenderCorpo(); }
  });
  root.addEventListener('change', (ev) => {
    const f = ev.target.getAttribute && ev.target.getAttribute('data-lg-f');
    if (f === 'commessa') _lg.filtri.commessa = ev.target.value;
    else if (f === 'soloProblemi') _lg.filtri.soloProblemi = ev.target.checked;
    else if (f === 'extra') {
      _lg.notteExtra = ev.target.checked;
      try { localStorage.setItem('lg_notti_extra', _lg.notteExtra ? '1' : '0'); } catch (_) {}
    } else return;
    _lgRenderCorpo();
  });
}

function lgRender() {
  const root = document.getElementById('lg-root');
  if (!root) return;
  if (!root.querySelector('#lg-corpo')) _lgScheletro(root);
  _lgBind(root);
  if (_lg.anno == null) _lgSettimanaOggi();
  const lun = isoWeekToMonday(_lg.anno, _lg.week);
  const sab = new Date(lun); sab.setUTCDate(lun.getUTCDate() + 5);
  const fmt = d => d.toISOString().slice(0, 10).split('-').reverse().join('/');
  const oggi = isoWeekYear(new Date());
  const corrente = oggi.year === _lg.anno && oggi.week === _lg.week;
  document.getElementById('lg-settimana').innerHTML =
    '<b>Settimana ' + _lg.week + '</b> · ' + fmt(lun).slice(0, 5) + ' – ' + fmt(sab) +
    (corrente ? ' <span class="lg-tag">questa settimana</span>' : '');
  _lgRenderCorpo();
}

function _lgRenderCorpo() {
  const corpo = document.getElementById('lg-corpo');
  if (!corpo) return;
  const righe = _lgRigheSettimana();
  const mod = lgModello();
  _lg.modello = mod;

  // Tendina commesse (mantiene la scelta se la commessa c'è ancora)
  const sel = document.getElementById('lg-f-commessa');
  if (sel) {
    const nomi = mod.comm.map(b => b.commessa);
    if (_lg.filtri.commessa && nomi.indexOf(_lg.filtri.commessa) < 0) nomi.push(_lg.filtri.commessa);
    sel.innerHTML = '<option value="">Tutte le commesse</option>' +
      nomi.map(n => '<option value="' + esc(n) + '"' + (n === _lg.filtri.commessa ? ' selected' : '') + '>' + esc(n) + '</option>').join('');
  }

  if (_lg.errore) {
    corpo.innerHTML = '<div class="lg-vuoto lg-errore">Errore nel caricamento degli alloggi: ' + esc(_lg.errore) +
      '<br><span style="font-size:12px;">Se la schermata è nuova, le tabelle Supabase lg_struttura / lg_pernotto potrebbero non esistere ancora.</span></div>';
    document.getElementById('lg-riepilogo').innerHTML = '';
    return;
  }
  if (!righe || !_lg.strutture) {
    corpo.innerHTML = '<div class="lg-vuoto">⏳ Caricamento alloggi…</div>';
    document.getElementById('lg-riepilogo').innerHTML = '';
    return;
  }

  const idx = _lgIndicePernotti(righe);
  const notti = lgNottiVisibili(righe);
  const mostraSab = notti.indexOf(4) >= 0 || Object.values(mod.persone).some(p => p.giorni[5].length);
  // Colonne: [notte -1] Lun [0] Mar [1] Mer [2] Gio [3] Ven [4] Sab
  const colonne = [];
  if (notti.indexOf(-1) >= 0) colonne.push({ notte: -1 });
  for (let g = 0; g <= (mostraSab ? 5 : 4); g++) {
    colonne.push({ giorno: g });
    if (g < 5 && notti.indexOf(g) >= 0 && (g < 4 || mostraSab)) colonne.push({ notte: g });
  }

  _lgRenderRiepilogo(mod, idx, notti, righe);
  _lgGeoSfondo(mod);

  const cerca = _lgNorm(_lg.filtri.cerca);
  const puo = lgPuoScrivere();
  let html = '';
  let nSquadre = 0;
  const visibili = [];
  mod.comm.forEach((b, ci) => {
    if (_lg.filtri.commessa && b.commessa !== _lg.filtri.commessa) return;
    let blocco = '';
    let nSqComm = 0, nPersComm = 0;
    b.squadre.forEach((s, si) => {
      if (cerca) {
        const testo = _lgNorm(s.nome + ' ' + s.membri.map(m => m.nome + ' ' + m.giorni.map(v => v.map(x => x.cantiere).join(' ')).join(' ')).join(' '));
        if (testo.indexOf(cerca) < 0) return;
      }
      const analisi = s.membri.map(m => {
        const p = mod.persone[m.nome];
        const o = {};
        notti.forEach(n => { o[n] = lgAnalisi(p, n, idx); });
        return o;
      });
      // Mezzo della squadra (parco auto): «in trasferta» = almeno una notte con alloggio che
      // serve o già assegnato; null quando la parte mezzi è spenta o non ancora letta.
      const trasferta = analisi.some(o => notti.some(n => o[n].serve || o[n].pern));
      const mzAn = typeof lgMzAnalisiSquadra === 'function' ? lgMzAnalisiSquadra(s, trasferta) : null;
      const mzProblema = !!mzAn && (mzAn.senza || mzAn.avvisi.length > 0);
      if (_lg.filtri.soloProblemi && !mzProblema && !analisi.some(o => notti.some(n => _lgProblema(o[n])))) return;
      nSquadre++; nSqComm++; nPersComm += s.membri.length;
      // Una squadra = un <tbody> con il suo colore: fascia a sinistra su tutte le righe,
      // intestazione tinta, stacco dalle squadre vicine (CSS .lg-sqb). Richiusa = solo
      // l'intestazione, che riassume comunque le notti; una ricerca la riapre.
      const chiave = _lgChiaveSquadra(s);
      visibili.push(chiave);
      const chiusa = !cerca && _lg.chiuse.has(chiave);
      const colore = LG_SQ_COLORI[si % LG_SQ_COLORI.length];
      let righeSq = _lgRigaSquadra(s, ci, si, colonne, analisi, puo, chiusa, mzAn);
      if (!chiusa) s.membri.forEach((m, mi) => { righeSq += _lgRigaMembro(mod, m, ci, si, mi, colonne, analisi[mi], puo); });
      blocco += '<tbody class="lg-sqb' + (chiusa ? ' lg-sqb-chiusa' : '') + '" style="--sq:' + colore + '">' + righeSq + '</tbody>';
    });
    if (blocco) {
      html += '<tbody class="lg-comm-b"><tr class="lg-comm"><td colspan="' + (colonne.length + 1) + '">' + esc(b.commessa) +
        ' <span class="lg-comm-n">' + nSqComm + (nSqComm === 1 ? ' squadra' : ' squadre') + ' · ' +
        nPersComm + (nPersComm === 1 ? ' persona' : ' persone') + '</span></td></tr></tbody>' + blocco;
    }
  });
  _lg.visibili = visibili;
  const btnC = document.getElementById('lg-comprimi');
  if (btnC) {
    const tutte = visibili.length > 0 && visibili.every(k => _lg.chiuse.has(k));
    btnC.textContent = tutte ? '⊞ Espandi squadre' : '⊟ Comprimi squadre';
    btnC.disabled = !visibili.length || !!cerca;
  }
  // Parco auto non installato sul database (migrazione 20261203_parco_auto.sql mancante):
  // il pulsante sparisce invece di aprire una finestra che dice solo che manca.
  const btnP = document.querySelector('#lg-root [data-lg="parco"]');
  if (btnP) btnP.style.display = (typeof _lgMz !== 'undefined' && _lgMz.mancante) ? 'none' : '';

  let testata = '<tr><th class="lg-col-nome">Squadra / persona</th>';
  colonne.forEach(c => {
    if (c.notte != null) testata += '<th class="lg-th-notte" title="Notte ' + esc(_lgLabelNotteLunga(c.notte)) + '">🌙<br><span>' + esc(_lgLabelNotte(c.notte)) + '</span></th>';
    else testata += '<th class="lg-th-giorno">' + LG_GIORNI[c.giorno] + '<br><span>' + _lgDdMm(_lgDataNotte(c.giorno)) + '</span></th>';
  });
  testata += '</tr>';

  let out = '';
  if (!mod.comm.length) {
    out = '<div class="lg-vuoto">Nessuna squadra pianificata in Griglia per questa settimana.</div>';
  } else if (!nSquadre) {
    out = '<div class="lg-vuoto">Nessuna squadra corrisponde ai filtri.</div>';
  } else {
    out = '<div class="lg-wrap"><table class="lg-table"><thead>' + testata + '</thead>' + html + '</table></div>';
  }
  out += _lgOrfaniHtml(mod, righe);
  if (typeof lgMzOrfaniHtml === 'function') out += lgMzOrfaniHtml(mod);
  if (!puo) out = '<div class="lg-ro">👁 Sola lettura: gli alloggi li modifica chi gestisce la logistica.</div>' + out;
  corpo.innerHTML = out;
}

function _lgVociHtml(voci, ferie) {
  if (ferie) return '<span class="lg-ferie">' + (ferie === 'ferie' ? '🏖 Ferie' : '⛔ Non disp.') + '</span>';
  if (!voci.length) return '<span class="lg-nulla">—</span>';
  const visti = new Set();
  return voci.filter(v => { const k = _lgNorm(v.cantiere); if (visti.has(k)) return false; visti.add(k); return true; })
    .map(v => '<div class="lg-cant" title="' + esc(v.cantiere + (v.attivita ? ' · ' + v.attivita : '')) + '">' + esc(v.cantiere) + '</div>').join('');
}

function _lgRigaSquadra(s, ci, si, colonne, analisi, puo, chiusa, mzAn) {
  const nomi = s.membri.map(m => m.nome).join('\n');
  let h = '<tr class="lg-sq"><td class="lg-col-nome">' +
    '<div class="lg-sq-testa">' +
      '<button class="lg-sq-tg" data-lg-toggle="' + encodeURIComponent(_lgChiaveSquadra(s)) + '" data-help-key="lg-sq-toggle" title="' +
        (chiusa ? 'Mostra le persone' : 'Nascondi le persone') + '">' + (chiusa ? '▸' : '▾') + '</button>' +
      '<div class="lg-sq-nome" title="' + esc(s.nome) + '">' + esc(s.nome) + '</div>' +
    '</div>' +
    '<div class="lg-sq-meta">' +
      '<span class="lg-sq-n" title="' + esc(nomi) + '">👥 ' + s.membri.length + (s.membri.length === 1 ? ' persona' : ' persone') + '</span>' +
      (puo ? '<button class="lg-sq-btn" data-lg-sq="' + ci + '|' + si + '" data-help-key="lg-assegna-settimana">🏨 Assegna settimana</button>' : '') +
    '</div>' +
    (chiusa ? '<div class="lg-sq-chi" title="' + esc(nomi) + '">' + esc(s.membri.map(m => m.nome).join(', ')) + '</div>' : '') +
    (mzAn && typeof lgMzSquadraHtml === 'function' ? lgMzSquadraHtml(ci, si, mzAn, puo) : '') +
    '</td>';
  colonne.forEach(c => {
    if (c.notte == null) {
      const voci = [];
      s.membri.forEach(m => m.giorni[c.giorno].forEach(v => voci.push(v)));
      h += '<td class="lg-giorno">' + _lgVociHtml(voci, null) + '</td>';
      return;
    }
    const n = c.notte;
    const an = analisi.map(o => o[n]);
    const conAll = an.filter(a => a.pern);
    const mancano = an.filter(a => a.serve).length;
    const avvisi = an.filter(a => a.avvisi.length).length;
    const strutture = [...new Set(conAll.map(a => a.pern.struttura_id))];
    let testo = '';
    if (conAll.length) {
      const s0 = strutture.length === 1 ? lgStruttura(strutture[0]) : null;
      testo = '<div class="lg-sqn-str">' + esc(s0 ? s0.nome : strutture.length + ' strutture') + '</div>' +
        '<div class="lg-sqn-n">🛏 ' + conAll.length + '/' + s.membri.length + '</div>';
    }
    if (mancano) testo += '<div class="lg-sqn-manca">⚠ ' + mancano + ' senza alloggio</div>';
    if (avvisi) testo += '<div class="lg-sqn-avv">⚠ ' + avvisi + ' da verificare</div>';
    const cls = 'lg-notte lg-sqn' + (mancano ? ' lg-sqn-ko' : '') + (puo ? ' lg-click' : '');
    h += '<td class="' + cls + '"' + (puo ? ' data-lg-sqn="' + ci + '|' + si + '|' + n + '" title="Assegna un alloggio alla squadra per la notte ' + esc(_lgLabelNotteLunga(n)) + '"' : '') + '>' +
      (testo || (puo ? '<span class="lg-piu">＋</span>' : '')) + '</td>';
  });
  return h + '</tr>';
}

function _lgRigaMembro(mod, m, ci, si, mi, colonne, analisi, puo) {
  const p = mod.persone[m.nome];
  // In più squadre nella settimana: dice in quale altra, non solo quante
  let altre = '';
  if (p && p.squadre.length > 1) {
    const qui = mod.comm[ci].commessa + ' · ' + mod.comm[ci].squadre[si].nome;
    const resto = p.squadre.filter(x => x !== qui);
    const una = resto.length === 1
      ? (resto[0].indexOf(mod.comm[ci].commessa + ' · ') === 0 ? resto[0].slice(mod.comm[ci].commessa.length + 3) : resto[0])
      : resto.length + ' altre squadre';
    altre = '<div class="lg-op-altre" title="Questa settimana è anche in:\n' + esc(resto.join('\n')) + '">↔ anche in ' + esc(una) + '</div>';
  }
  let h = '<tr class="lg-op"><td class="lg-col-nome lg-op-nome"><div class="lg-op-n">' + esc(m.nome) + '</div>' + altre + '</td>';
  colonne.forEach(c => {
    if (c.notte == null) {
      h += '<td class="lg-giorno">' + _lgVociHtml(m.giorni[c.giorno], p ? p.ferie[c.giorno] : null) + '</td>';
      return;
    }
    const an = analisi[c.notte];
    const click = puo || an.pern;
    const attr = click ? ' data-lg-cella="' + ci + '|' + si + '|' + mi + '|' + c.notte + '"' : '';
    if (an.pern) {
      h += '<td class="lg-notte lg-click"' + attr + '>' + lgChipHtml(an) + '</td>';
    } else if (an.serve) {
      h += '<td class="lg-notte lg-manca' + (puo ? ' lg-click' : '') + '"' + attr + ' title="Lavora sia ' + LG_GIORNI[c.notte] + ' sia ' + LG_GIORNI[c.notte + 1] + ': serve un alloggio">⚠ manca</td>';
    } else if (an.vicinoCasa) {
      h += '<td class="lg-notte lg-casa' + (puo ? ' lg-click' : '') + '"' + attr + ' title="Abita entro ' + LG_KM_CASA + ' km dal cantiere del giorno dopo: di norma rientra a casa">🏠</td>';
    } else {
      h += '<td class="lg-notte' + (puo ? ' lg-click' : '') + '"' + attr + '>' + (puo ? '<span class="lg-piu">＋</span>' : '') + '</td>';
    }
  });
  return h + '</tr>';
}

function lgChipHtml(an) {
  const r = an.pern;
  const s = lgStruttura(r.struttura_id);
  const st = LG_STATI[r.stato] || LG_STATI.confermata;
  const tit = [
    s ? s.nome : 'Struttura #' + r.struttura_id,
    s ? [s.indirizzo, s.comune].filter(Boolean).join(', ') : '',
    s && s.telefono ? '☎ ' + s.telefono : '',
    'Stato: ' + st.label,
    r.codice_prenotazione ? 'Codice: ' + r.codice_prenotazione : '',
    r.note ? 'Note: ' + r.note : '',
  ].concat(an.avvisi.map(a => '⚠ ' + a)).filter(Boolean).join('\n');
  return '<div class="lg-pn lg-st-' + esc(r.stato) + (an.avvisi.length ? ' lg-avv' : '') + '" title="' + esc(tit) + '">' +
    '<span class="lg-pn-nome">' + (an.avvisi.length ? '⚠ ' : '') + st.icona + ' ' + esc(s ? s.nome : '?') + '</span>' +
    (s && s.comune ? '<span class="lg-pn-com">' + esc(s.comune) + '</span>' : '') +
    '</div>';
}

function _lgRenderRiepilogo(mod, idx, notti, righe) {
  const el = document.getElementById('lg-riepilogo');
  if (!el) return;
  let assegnate = 0, confermate = 0, attesa = 0, mancano = 0, avvisi = 0;
  Object.values(mod.persone).forEach(p => notti.forEach(n => {
    const an = lgAnalisi(p, n, idx);
    if (an.pern) {
      assegnate++;
      if (an.pern.stato === 'confermata') confermate++; else attesa++;
      if (an.avvisi.length) avvisi++;
    } else if (an.serve) mancano++;
  }));
  const orfani = (righe || []).filter(r => !mod.persone[r.operatore]).length;
  const pill = (cls, testo, tit) => '<span class="lg-pill ' + cls + '" title="' + esc(tit) + '">' + testo + '</span>';
  el.innerHTML =
    pill('', '🛏 ' + assegnate + ' notti assegnate', 'Pernotti delle persone in Griglia nelle notti mostrate') +
    pill('lg-pill-ok', '✅ ' + confermate + ' confermate', 'Prenotazioni confermate') +
    (attesa ? pill('lg-pill-wait', '⏳ ' + attesa + ' da prenotare / in attesa', 'Stato «Da prenotare» o «Richiesta inviata»') : '') +
    (mancano ? pill('lg-pill-ko', '⚠ ' + mancano + ' notti senza alloggio', 'Persone che lavorano il giorno prima e il giorno dopo, lontano da casa, senza alloggio') : '') +
    (avvisi ? pill('lg-pill-ko', '⚠ ' + avvisi + ' da verificare', 'Pernotti che non tornano con la Griglia (giorno dopo non pianificato, ferie, struttura lontana dal cantiere)') : '') +
    (orfani ? pill('lg-pill-ko', '👤 ' + orfani + ' di persone non in Griglia', 'Pernotti di persone che questa settimana non sono in Griglia: vedi in fondo') : '') +
    (typeof lgMzRiepilogoHtml === 'function' ? lgMzRiepilogoHtml(mod, idx, notti) : '');
}

function _lgOrfaniHtml(mod, righe) {
  const orf = (righe || []).filter(r => !mod.persone[r.operatore]);
  if (!orf.length) return '';
  const puo = lgPuoScrivere();
  return '<div class="lg-orfani"><div class="lg-orfani-tit">👤 Alloggi di persone che questa settimana non sono in Griglia (' + orf.length + ')</div>' +
    '<table class="lg-orfani-tab"><thead><tr><th>Persona</th><th>Notte</th><th>Struttura</th><th>Stato</th><th>Era in</th></tr></thead><tbody>' +
    orf.map(r => {
      const s = lgStruttura(r.struttura_id);
      const n = _lgIndiceNotte(r.notte);
      const st = LG_STATI[r.stato] || LG_STATI.confermata;
      return '<tr class="' + (puo ? 'lg-click' : '') + '"' + (puo ? ' data-lg-orfano="' + r.id + '"' : '') + '>' +
        '<td>' + esc(r.operatore) + '</td>' +
        '<td>' + esc(n != null ? _lgLabelNotteLunga(n) : _lgDdMm(r.notte)) + '</td>' +
        '<td>' + esc(s ? s.nome : '?') + '</td>' +
        '<td>' + st.icona + ' ' + esc(st.label) + '</td>' +
        '<td>' + esc([r.commessa, r.squadra].filter(Boolean).join(' · ')) + '</td></tr>';
    }).join('') + '</tbody></table></div>';
}

/* Testi della guida (tasto destro), come per i bottoni della Pianificazione. */
Object.assign(HELP_TEXTS, {
  'lg-nav': 'Logistica: per ogni squadra della settimana mostra dove lavora giorno per giorno (letto dalla Griglia, in sola lettura) e fra un giorno e l\'altro la notte, dove si assegna l\'alloggio. Gli alloggi sono condivisi con tutti (tabelle Supabase della Logistica), la Griglia non viene mai modificata da qui.',
  'lg-oggi': 'Torna alla settimana in corso. La settimana della Logistica è indipendente da quella aperta in Griglia.',
  'lg-solo-problemi': 'Mostra solo le squadre con qualcosa da sistemare: notti senza alloggio, prenotazioni non ancora confermate, alloggi che non tornano con la Griglia, squadre in trasferta senza mezzo o con avvisi sul mezzo. Vale solo per questo schermo.',
  'lg-notti-extra': 'Aggiunge le colonne della domenica sera (chi parte il giorno prima) e del venerdì sera (chi lavora il sabato). Le notti con un alloggio già assegnato si vedono comunque. Preferenza salvata solo in questo browser.',
  'lg-strutture': 'Anagrafica delle strutture (hotel, B&B, appartamenti) con indirizzo, telefono, email, referente e note. Condivisa con tutti. Una struttura già usata non si elimina: si disattiva.',
  'lg-rooming': 'Elenco per struttura di chi dorme dove nelle notti della settimana, da copiare o mandare per email alla struttura. Non scrive nulla.',
  'lg-ricarica': 'Rilegge da Supabase alloggi e strutture (di norma si aggiornano da soli quando un collega modifica).',
  'lg-comprimi': 'Richiude tutte le squadre mostrate lasciando solo la riga di intestazione, che riassume comunque le notti (alloggio, quanti senza alloggio, avvisi). Ripremi per riaprirle. Vale solo per questa pagina finché non la ricarichi; con una ricerca attiva le persone si vedono sempre.',
  'lg-sq-toggle': 'Mostra o nasconde le persone della squadra. La riga della squadra riassume comunque le notti. Vale solo per questa pagina finché non la ricarichi.',
  'lg-assegna-settimana': 'Assegna lo stesso alloggio a più persone della squadra per più notti in un colpo solo: propone le persone e le notti in cui serve (chi lavora il giorno prima e il giorno dopo). Scrive un pernotto per persona e notte; un alloggio già presente per quella persona e quella notte viene sostituito.',
});
