/* ==================== RICERCA SQUADRE (GEO + SKILL MATCHING) ==================== */
/* "Ricerca Squadre" della Pianificazione settimanale (dal v18.332.0 modal #rs-modal aperto
   dalla toolbar della Griglia, prima era un tab): dato uno o più cantieri nuovi
   da coprire, propone le squadre della settimana ordinate per VICINANZA REALE, cioè la
   distanza stradale dal punto in cui la squadra sta già lavorando questa settimana (non
   dalla residenza: a metà settimana conta da dove si sposta, non da dove abita).
   - Geocodifica via Nominatim, riusando la rubrica condivisa _geoCache (weekly-mappa.js)
   - Distanze in UNA sola chiamata OSRM /table (sources=squadre, destinations=tappe),
     con fallback su haversine se OSRM non risponde
   - Disponibilità giorno per giorno: libero / occupato / ferie / doppia week, MA solo
     per i giorni residui della settimana (da oggi in poi, vedi _rsStartDay/startDay):
     dove una squadra si trovava nei giorni già passati non è rilevante per una richiesta
     immediata, quindi non entra né nei cantieri mostrati né nel calcolo delle distanze
   - Se una squadra ha più cantieri nei giorni residui, il "giorno consigliato" (vedi
     _rsGiornoConsigliato) sceglie automaticamente quello più vicino a una tappa e dice
     da quale cantiere converrebbe partire
   - Le tappe possono avere una "data priorità" (facoltativa): scadenza entro cui il
     cantiere va coperto, mostrata come avviso se il giorno consigliato la supera
   - NO persistenza: stato locale in RAM (sessione), come Pianifica spostamenti */

let _ricercaSquadre = {
  anno: null,
  week: null,
  tappe: [],
  risultati: []
};
let _ricercaSquadreMap = null;
let _rsMapLayers = [];
let _rsSelSkills = new Set();
let _rsSelStrumenti = new Set();   // chiavi Jira, non label
let _rsSoloCompatibili = false;
let _rsBound = false;
let _rsSel = null;          // sq.key della squadra scelta con un clic sulla tabella
let _rsRotte = {};          // 'lat,lng>lat,lng' → [[lat,lng]] percorso OSRM | null (non trovato)
let _rsMapGen = 0;

const RS_MAPPA_SQUADRE = 5; // squadre disegnate sulla mappa (le prime della classifica)

/* Coordinate di un cantiere dalla rubrica condivisa, scartando la riga sentinella
   «[non trovato]» (riletta da Supabase come 0,0: finiva nel Golfo di Guinea). */
function _rsGeo(nome) {
  const g = _geoCache[_rsNorm(nome)];
  if (!g || g.lat == null || g.lng == null || g.label === '[non trovato]' || (!g.lat && !g.lng)) return null;
  return g;
}

/* Stati di disponibilità di una squadra in un giorno, con colore e label del chip */
const RS_STATI = {
  libero:   { bg: '#dcfce7', fg: '#15803d', t: 'Libero' },
  occupato: { bg: '#e0e7ff', fg: '#4338ca', t: 'Su cantiere' },
  ferie:    { bg: '#fef3c7', fg: '#b45309', t: 'Ferie / non disponibile' },
  dw:       { bg: '#f3e8ff', fg: '#7e22ce', t: 'Doppia week (fuori sede)' }
};

/* ---------- utility ---------- */
function _rsStatus(msg, isError) {
  const el = document.getElementById('rs-status');
  if (!el) return;
  el.textContent = msg || '';
  el.className = 'text-xs mt-2 ' + (isError ? 'text-rose-600 font-medium' : 'text-slate-500');
}

/* Stessa normalizzazione usata da geocodifica(): le chiavi di _geoCache devono coincidere */
function _rsNorm(s) {
  return (s || '').toLowerCase().trim().replace(/\s+/g, ' ');
}

function _rsKm(metri) {
  if (metri == null || isNaN(metri)) return '—';
  const km = metri / 1000;
  if (km < 10) return km.toFixed(1).replace('.', ',') + ' km';
  return Math.round(km) + ' km';
}

function _rsOpPool(nome) {
  return (state.operatori || []).find(o => (o.nome_esteso || o.nome_breve) === nome) || null;
}

/* ---------- data priorità (scadenza facoltativa di una tappa) ----------
   Le date sono confrontate come stringhe ISO 'YYYY-MM-DD': l'ordine lessicografico
   coincide con l'ordine cronologico, niente bisogno di oggetti Date per confrontarle. */
function _rsOggiISO() {
  return new Date().toISOString().slice(0, 10);
}

/* Data (ISO) del giorno `giorno` (0=Lun) della settimana attualmente calcolata */
function _rsGiornoISO(giorno) {
  const mon = isoWeekToMonday(_ricercaSquadre.anno, _ricercaSquadre.week);
  const d = new Date(mon);
  d.setUTCDate(mon.getUTCDate() + giorno);
  return d.toISOString().slice(0, 10);
}

function _rsFormatDataIt(iso) {
  const [y, m, d] = iso.split('-');
  return d + '/' + m + '/' + y;
}

function _rsTappaByNome(nome) {
  return (_ricercaSquadre.tappe || []).find(t => t.nome === nome) || null;
}

/* Primo giorno della settimana (0=Lun) da cui proporre un invio: se la settimana
   mostrata è quella in corso, non ha senso consigliare un giorno già passato (es. lunedì
   se oggi è mercoledì), quindi si parte da oggi. Per una settimana diversa da quella
   attuale (passata o futura) non c'è alcun vincolo: si parte da lunedì (0). */
function _rsStartDay() {
  const oggi = new Date();
  const iso = isoWeekYear(oggi);
  if (iso.year !== pwAnno || iso.week !== pwWeek) return 0;
  return (oggi.getDay() + 6) % 7; // Lun=0 … Dom=6
}

/* ---------- raccolta dati della settimana ---------- */
/* Una voce per squadra della settimana, con i cantieri giorno per giorno, le skill
   dei suoi operatori e gli strumenti Jira assegnati.
   `startDay` (0=Lun) esclude i giorni già passati dai cantieri raccolti: non serve
   sapere dove stava la squadra prima di oggi, solo da dove può muoversi da qui in
   avanti. Il sabato (indice 5) resta comunque tracciato per _rsNumGiorni. */
function _rsBuildSquadre(startDay) {
  startDay = startDay || 0;
  const out = [];
  pwGetWeekData().forEach(bc => {
    (bc.squadre || []).forEach((sq, si) => {
      const ops = (sq.operatori || []).filter(o => o.nome && o.nome.trim());
      if (!ops.length) return;
      const nomi = ops.map(o => o.nome.trim());

      const cantieriByDay = {};
      const cantieriSet = new Set();
      for (let d = 0; d < 6; d++) {
        const giorno = new Set();
        ops.forEach(op => {
          pwCellCantieri((op.giorni || {})[d]).forEach(c => {
            if (d >= startDay) { giorno.add(c); cantieriSet.add(c); }
          });
        });
        cantieriByDay[d] = Array.from(giorno);
      }

      const skills = new Set();
      nomi.forEach(n => {
        const p = _rsOpPool(n);
        if (p) (p.skills || []).forEach(s => skills.add(s));
      });

      out.push({
        key: (bc.commessa || '?') + '§' + si,
        commessa: bc.commessa || '—',
        nome: sq.nome || 'Squadra',
        operatori: nomi,
        cantieriByDay,
        cantieri: Array.from(cantieriSet),
        strumenti: pwSqStrumentiJira(sq).filter(Boolean),
        skills
      });
    });
  });
  return out;
}

/* True se la squadra è coinvolta in un blocco doppia week che tocca questa settimana
   (iniziato ora, oppure la settimana scorsa e quindi ancora in corso). */
function _rsInDoppiaWeek(sq) {
  const prev = pwWeekAdd(pwAnno, pwWeek, -1);
  return sq.operatori.some(n =>
    pwIsDwStart(pwAnno, pwWeek, n) || pwIsDwStart(prev.anno, prev.week, n));
}

/* Giorni da considerare per una squadra: il sabato è un giorno lavorativo solo in
   doppia week (trasferta lunga), sia effettiva sia solo come disponibilità data. Per
   le altre squadre mostrarlo come "libero" sarebbe fuorviante — non ci si va comunque. Resta però visibile se in Griglia c'è davvero
   del lavoro programmato di sabato, per non nascondere dati reali. */
function _rsNumGiorni(sq) {
  if ((sq.cantieriByDay[5] || []).length) return 6;
  return _rsInDoppiaWeek(sq) ? 6 : 5;
}

/* Stato giorno per giorno. La doppia week copre la settimana di inizio (fuori tutta
   la settimana) e la successiva (rientro giovedì): vedi pwSetDwStart/pwIsDwStart.
   Conta però solo quella EFFETTIVA (pwIsDwEffettiva: flag + già impiegato in Griglia in
   quella settimana): chi ha dato solo la disponibilità resta libero, sabato compreso. */
function _rsDisponibilita(sq) {
  const prev = pwWeekAdd(pwAnno, pwWeek, -1);
  const ferieWk = (pwFerie[pwAnno] && pwFerie[pwAnno][pwWeek]) || {};
  const stati = [];
  const nGiorni = _rsNumGiorni(sq);
  for (let d = 0; d < nGiorni; d++) {
    let away = false;
    let inFerie = 0;
    sq.operatori.forEach(n => {
      if (pwIsDwEffettiva(pwAnno, pwWeek, n)) away = true;
      else if (pwIsDwEffettiva(prev.anno, prev.week, n) && d <= 2) away = true;
      const wk = ferieWk[n];
      if (wk && pwFerieTipo(wk[d])) inFerie++;
    });
    if (away) stati.push('dw');
    else if (inFerie >= sq.operatori.length) stati.push('ferie');
    else if ((sq.cantieriByDay[d] || []).length) stati.push('occupato');
    else stati.push('libero');
  }
  return stati;
}

/* Giorno in cui conviene mandare la squadra, dedotto dalla programmazione della
   Griglia: si individua il giorno lavorato in cui la squadra è più vicina in assoluto
   ai comuni del giro (min su tutti i cantieri della settimana, non solo quelli
   adiacenti a un giorno libero), poi fra i giorni liberi utili (da `startDay` in poi,
   per non consigliare un giorno già passato) si sceglie quello cronologicamente più
   vicino a quel giorno di riferimento — prima o dopo, a parità vince il più presto.
   `distByLuogo` mappa un nome cantiere normalizzato sulla sua distanza minima da una
   tappa. Se la squadra non ha nessun cantiere in settimana non c'è alcun riferimento
   geografico da cui dedurre un giorno migliore di un altro: si propone semplicemente
   il primo giorno libero utile. */
function _rsGiornoConsigliato(sq, stati, distByLuogo, startDay) {
  const nGiorni = stati.length;
  const liberi = [];
  for (let d = Math.max(0, startDay || 0); d < nGiorni; d++) if (stati[d] === 'libero') liberi.push(d);
  if (!liberi.length) return null;

  /* Distanza minima dalla tappa per ciascun giorno lavorato: in un giorno la squadra
     può stare su più cantieri, tiene quello da cui partirebbe davvero lo spostamento. */
  const giornoDist = {};
  for (let d = 0; d < nGiorni; d++) {
    let min = null, tappa = null, luogo = null;
    (sq.cantieriByDay[d] || []).forEach(c => {
      const e = distByLuogo[_rsNorm(c)];
      if (e && (min == null || e.dist < min)) { min = e.dist; tappa = e.tappa; luogo = c; }
    });
    if (min != null) giornoDist[d] = { dist: min, tappa, luogo };
  }

  const giorniRif = Object.keys(giornoDist).map(Number);
  let best;
  if (!giorniRif.length) {
    best = { giorno: liberi[0], dist: null, tappa: null, rifGiorno: null, rifCantiere: null };
  } else {
    const refGiorno = giorniRif.reduce((b, d) => giornoDist[d].dist < giornoDist[b].dist ? d : b, giorniRif[0]);
    const info = giornoDist[refGiorno];
    let scelto = liberi[0], gap = Math.abs(liberi[0] - refGiorno);
    liberi.forEach(d => {
      const g = Math.abs(d - refGiorno);
      if (g < gap) { gap = g; scelto = d; }
    });
    best = { giorno: scelto, dist: info.dist, tappa: info.tappa, rifGiorno: refGiorno, rifCantiere: info.luogo };
  }

  let run = 0;
  for (let d = best.giorno; d < nGiorni && stati[d] === 'libero'; d++) run++;
  best.consecutivi = run;
  return best;
}

/* ---------- skill / strumenti disponibili nella settimana ---------- */
function _rsGetSkillsWeek() {
  const skills = new Set();
  _rsBuildSquadre().forEach(sq => sq.skills.forEach(s => skills.add(s)));
  return Array.from(skills).sort();
}

function _rsGetStrumentiWeek() {
  const keys = new Set();
  _rsBuildSquadre().forEach(sq => sq.strumenti.forEach(k => keys.add(k)));
  return Array.from(keys)
    .map(key => ({ key, label: pwStrLabel(key) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/* ---------- dropdown selettori ----------
   La lista viene costruita SOLO all'apertura e mai ricostruita mentre è aperta: la
   selezione vive nei Set _rsSelSkills/_rsSelStrumenti e il toggle di una checkbox
   aggiorna il Set e la sola label del bottone. Ricostruire l'HTML dentro l'onchange
   (come faceva la versione precedente) rimescolava il DOM sotto il cursore. */
function _rsCloseDropdowns(except) {
  ['rs-skills-dropdown', 'rs-strumenti-dropdown'].forEach(id => {
    if (id === except) return;
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });
}

function rsToggleSkillsDropdown() {
  const dd = document.getElementById('rs-skills-dropdown');
  if (!dd) return;
  const opening = dd.classList.contains('hidden');
  _rsCloseDropdowns('rs-skills-dropdown');
  if (!opening) { dd.classList.add('hidden'); return; }
  rsRenderSkillsDropdown();
  dd.classList.remove('hidden');
  const s = document.getElementById('rs-skills-search');
  if (s) { s.value = ''; rsFilterSkills(''); s.focus(); }
}

function rsToggleStrumentiDropdown() {
  const dd = document.getElementById('rs-strumenti-dropdown');
  if (!dd) return;
  const opening = dd.classList.contains('hidden');
  _rsCloseDropdowns('rs-strumenti-dropdown');
  if (!opening) { dd.classList.add('hidden'); return; }
  rsRenderStrumentiDropdown();
  dd.classList.remove('hidden');
  const s = document.getElementById('rs-strumenti-search');
  if (s) { s.value = ''; rsFilterStrumenti(''); s.focus(); }
}

/* Nasconde/mostra le righe non corrispondenti. Va rimesso esplicitamente 'flex'
   (non ''): svuotare la proprietà cancellerebbe il display:flex inline della riga,
   che tornerebbe 'inline' impilando le voci in orizzontale invece che una per riga. */
function _rsFilterList(containerId, val) {
  const container = document.getElementById(containerId);
  if (!container) return;
  const q = (val || '').toLowerCase();
  container.querySelectorAll('label[data-val]').forEach(item => {
    item.style.display = item.getAttribute('data-val').toLowerCase().includes(q) ? 'flex' : 'none';
  });
}

function rsFilterSkills(val) { _rsFilterList('rs-skills-list', val); }
function rsFilterStrumenti(val) { _rsFilterList('rs-strumenti-list', val); }

function _rsOptionRowHtml(value, label, checked, helpKey) {
  const vAttr = esc(value);
  const mark = checked ? ' checked' : '';
  return '<label data-val="' + vAttr + '"' + (helpKey ? ' data-help-key="' + helpKey + '"' : '') + ' title="' + esc(label) + '" ' +
    'style="display:flex;align-items:center;gap:7px;width:100%;padding:6px 9px;cursor:pointer;' +
    'font-size:12px;color:#334155;border-bottom:1px solid #f1f5f9;box-sizing:border-box;">' +
    '<input type="checkbox" data-val="' + vAttr + '"' + mark + ' style="flex:none;margin:0;">' +
    '<span style="flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' +
    esc(label) + '</span></label>';
}

function rsRenderSkillsDropdown() {
  const container = document.getElementById('rs-skills-list');
  if (!container) return;
  const disponibili = _rsGetSkillsWeek();
  if (!disponibili.length) {
    container.innerHTML = '<div style="padding:8px;font-size:11px;color:#94a3b8;">Nessuna skill fra gli operatori di questa settimana.</div>';
    return;
  }
  container.innerHTML = disponibili
    .map(s => _rsOptionRowHtml(s, s, _rsSelSkills.has(s), 'rs-opzione-skill'))
    .join('');
  container.querySelectorAll('input[type=checkbox]').forEach(cb => {
    cb.onchange = () => {
      const v = cb.dataset.val;
      if (cb.checked) _rsSelSkills.add(v); else _rsSelSkills.delete(v);
      _rsUpdateSkillsLabel();
    };
  });
}

function rsRenderStrumentiDropdown() {
  const container = document.getElementById('rs-strumenti-list');
  if (!container) return;
  const disponibili = _rsGetStrumentiWeek();
  if (!disponibili.length) {
    container.innerHTML = '<div style="padding:8px;font-size:11px;color:#94a3b8;">Nessuno strumento assegnato alle squadre di questa settimana.</div>';
    return;
  }
  container.innerHTML = disponibili
    .map(s => _rsOptionRowHtml(s.key, s.label, _rsSelStrumenti.has(s.key), 'rs-opzione-strumento'))
    .join('');
  container.querySelectorAll('input[type=checkbox]').forEach(cb => {
    cb.onchange = () => {
      const v = cb.dataset.val;
      if (cb.checked) _rsSelStrumenti.add(v); else _rsSelStrumenti.delete(v);
      _rsUpdateStrumentiLabel();
    };
  });
}

function _rsUpdateSkillsLabel() {
  const label = document.getElementById('rs-skills-label');
  if (!label) return;
  const n = _rsSelSkills.size;
  label.textContent = n ? n + (n === 1 ? ' skill selezionata' : ' skill selezionate') : 'Seleziona skills…';
  label.style.color = n ? '#0f172a' : '#64748b';
}

function _rsUpdateStrumentiLabel() {
  const label = document.getElementById('rs-strumenti-label');
  if (!label) return;
  const n = _rsSelStrumenti.size;
  label.textContent = n ? n + (n === 1 ? ' strumento selezionato' : ' strumenti selezionati') : 'Seleziona strumenti…';
  label.style.color = n ? '#0f172a' : '#64748b';
}

/* ---------- tappe ---------- */
async function rsAddTappa() {
  const nomeEl = document.getElementById('rs-tappa-nome');
  if (!nomeEl) return;
  const nome = nomeEl.value.trim();
  if (!nome) {
    showAlertModal('Inserisci il nome di un comune/cantiere oppure coordinate "lat, lng".');
    return;
  }
  /* "lat, lng" (o "lat lng"/"lat;lng") va trattato come coordinate dirette,
     senza passare da Nominatim: stessa logica di pwMapParseCoords (Mappa Squadre) */
  const coords = pwMapParseCoords(nome);
  let geo;
  if (coords) {
    geo = coords;
  } else {
    _rsStatus('Localizzo "' + nome + '"…');
    geo = await geocodifica(nome);
    _rsStatus('');
    if (!geo) {
      showAlertModal('Località "' + nome + '" non trovata. Prova con un nome diverso (es. "Comune (PROV)") oppure con coordinate "lat, lng".');
      return;
    }
  }
  const prioritaEl = document.getElementById('rs-tappa-priorita');
  const dataPriorita = (prioritaEl && prioritaEl.value) ? prioritaEl.value : null;
  _ricercaSquadre.tappe.push({
    nome,
    lat: geo.lat,
    lng: geo.lng,
    skills: Array.from(_rsSelSkills),
    strumenti: Array.from(_rsSelStrumenti),
    dataPriorita
  });
  nomeEl.value = '';
  if (prioritaEl) prioritaEl.value = '';
  _rsSelSkills.clear();
  _rsSelStrumenti.clear();
  _rsUpdateSkillsLabel();
  _rsUpdateStrumentiLabel();
  _rsCloseDropdowns(null);
  rsRenderTappe();
  rsRenderMappa();   // la tappa compare subito in mappa, prima ancora del calcolo
}

function rsRemoveTappa(idx) {
  _ricercaSquadre.tappe.splice(idx, 1);
  rsRenderTappe();
  rsRenderMappa();
}

function rsPulisci() {
  _ricercaSquadre.tappe = [];
  _ricercaSquadre.risultati = [];
  _rsSelSkills.clear();
  _rsSelStrumenti.clear();
  _rsUpdateSkillsLabel();
  _rsUpdateStrumentiLabel();
  const prioritaEl = document.getElementById('rs-tappa-priorita');
  if (prioritaEl) prioritaEl.value = '';
  rsRenderTappe();
  rsRenderRisultati();
  rsRenderMappa();
  _rsStatus('');
}

function rsRenderTappe() {
  const container = document.getElementById('rs-tappe-list');
  if (!container) return;
  if (!_ricercaSquadre.tappe.length) {
    container.innerHTML = '<div class="text-xs text-slate-400 italic">Nessuna tappa aggiunta.</div>';
    _rsSyncAltezze();
    return;
  }
  const oggi = _rsOggiISO();
  container.innerHTML = _ricercaSquadre.tappe.map((t, i) => {
    const skillsLine = t.skills.length
      ? '<div style="color:#475569;margin-top:2px;">🎓 ' + esc(t.skills.join(', ')) + '</div>' : '';
    const strLine = t.strumenti.length
      ? '<div style="color:var(--accent);margin-top:2px;">🔧 ' + esc(t.strumenti.map(k => pwStrLabel(k)).join(', ')) + '</div>' : '';
    const priorLine = t.dataPriorita
      ? '<div style="margin-top:2px;font-weight:700;color:' + (t.dataPriorita < oggi ? '#e11d48' : '#b45309') + ';">⏰ Entro il ' +
        esc(_rsFormatDataIt(t.dataPriorita)) + (t.dataPriorita < oggi ? ' (scaduta)' : '') + '</div>' : '';
    return '<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:6px 8px;margin-bottom:6px;font-size:11px;">' +
      '<div style="display:flex;justify-content:space-between;gap:6px;">' +
        '<span style="font-weight:600;color:#0f172a;">📍 ' + esc(t.nome) + '</span>' +
        '<button type="button" data-rm="' + i + '" data-help-key="rs-rimuovi-tappa" style="color:#f43f5e;font-weight:700;background:none;border:none;cursor:pointer;line-height:1;">×</button>' +
      '</div>' + skillsLine + strLine + priorLine + '</div>';
  }).join('');
  container.querySelectorAll('button[data-rm]').forEach(b => {
    b.onclick = () => rsRemoveTappa(parseInt(b.dataset.rm, 10));
  });
  /* Aggiungere o togliere tappe cambia l'altezza del pannello: riallinea i risultati */
  _rsSyncAltezze();
}

/* ---------- distanze ---------- */
/* Geocodifica i nomi non ancora in rubrica, rispettando il rate limit di Nominatim
   solo quando serve davvero una chiamata di rete (i nomi già in cache non aspettano). */
async function _rsGeocodeMancanti(nomi) {
  const daFare = nomi.filter(n => !(_rsNorm(n) in _geoCache));
  for (let i = 0; i < daFare.length; i++) {
    _rsStatus('Localizzo cantieri… (' + (i + 1) + '/' + daFare.length + ') ' + daFare[i]);
    await geocodifica(daFare[i]);
    await new Promise(r => setTimeout(r, 300));
  }
}

/* Matrice distanze origini × tappe: { dist: [][] metri, dur: [][] secondi | null,
   strada: [][] bool }. Una sola chiamata OSRM /table con sources/destinations; se
   fallisce (o è troppo grande) ripiega su haversine, che è sempre meglio di un "—":
   l'ordine per vicinanza resta sostanzialmente lo stesso. `strada` = false dove il
   valore è in linea d'aria, così la tabella e la mappa lo dicono (v18.332.0). */
async function _rsMatriceDistanze(origini, tappe) {
  const n = origini.length, m = tappe.length;
  const aria = (o, t) => haversineKm(o.lat, o.lng, t.lat, t.lng) * 1000;
  const haversineMatrix = () => ({
    dist: origini.map(o => tappe.map(t => aria(o, t))),
    dur: origini.map(() => tappe.map(() => null)),
    strada: origini.map(() => tappe.map(() => false))
  });
  if (!n || !m) return { dist: [], dur: [], strada: [] };
  if (n + m > 90) return haversineMatrix();
  try {
    const punti = origini.concat(tappe);
    const url = 'https://router.project-osrm.org/table/v1/driving/' +
      punti.map(p => p.lng.toFixed(6) + ',' + p.lat.toFixed(6)).join(';') +
      '?annotations=distance,duration' +
      '&sources=' + origini.map((_, i) => i).join(';') +
      '&destinations=' + tappe.map((_, j) => n + j).join(';');
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (!data || data.code !== 'Ok' || !Array.isArray(data.distances)) throw new Error('risposta non valida');
    const durs = Array.isArray(data.durations) ? data.durations : [];
    return {
      dist: data.distances.map((row, i) => row.map((v, j) => (v == null ? aria(origini[i], tappe[j]) : v))),
      dur: data.distances.map((row, i) => row.map((v, j) => {
        const s = durs[i] ? durs[i][j] : null;
        return (v == null || s == null || isNaN(s)) ? null : s;
      })),
      strada: data.distances.map(row => row.map(v => v != null))
    };
  } catch (e) {
    console.warn('OSRM non disponibile, uso distanze in linea d\'aria:', e);
    return haversineMatrix();
  }
}

/* Durata "38 min" / "1h 05m" (stesso formato di Pianifica spostamenti). */
function _rsDur(sec) {
  if (sec == null || isNaN(sec)) return '';
  const m = Math.round(sec / 60);
  if (m < 60) return m + ' min';
  return Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm';
}

/* ---------- calcolo ---------- */
async function rsCalcola() {
  if (!_ricercaSquadre.tappe.length) {
    showAlertModal('Aggiungi almeno una tappa da coprire.');
    return;
  }
  const btn = document.getElementById('rs-calcola-btn');
  if (btn) btn.disabled = true;

  try {
    _ricercaSquadre.anno = pwAnno;
    _ricercaSquadre.week = pwWeek;
    const startDay = _rsStartDay();
    const squadre = _rsBuildSquadre(startDay);
    if (!squadre.length) {
      _ricercaSquadre.risultati = [];
      _rsStatus('Nessuna squadra pianificata in questa settimana.', true);
      rsRenderRisultati();
      rsRenderMappa();
      return;
    }

    /* Localizza i cantieri già pianificati: sono le origini degli spostamenti */
    const tuttiCantieri = Array.from(new Set(squadre.flatMap(s => s.cantieri)));
    await _rsGeocodeMancanti(tuttiCantieri);

    /* Un punto di origine per ogni cantiere della squadra. Una squadra senza nessun
       cantiere in settimana non ha un punto di partenza reale: non si ripiega più
       sulla residenza degli operatori, perché una settimana "tutta libera" quasi
       sempre significa che la squadra semplicemente non risulta pianificata (dati
       mancanti), non che sia davvero disponibile — usare la residenza le avrebbe
       dato una priorità ingiustificata solo perché abitano vicino alla tappa. */
    const origini = [];
    squadre.forEach((sq, si) => {
      sq.cantieri.forEach(c => {
        const g = _rsGeo(c);
        if (g) origini.push({ si, label: c, lat: g.lat, lng: g.lng });
      });
    });

    _rsStatus('Calcolo distanze stradali…');
    const mat = await _rsMatriceDistanze(origini, _ricercaSquadre.tappe);
    const matrice = mat.dist;

    /* Distanza minima di ogni luogo già programmato da una delle tappe: serve a
       valutare da quale giorno della Griglia conviene far partire lo spostamento. */
    const distByLuogo = {};
    origini.forEach((o, oi) => {
      const k = _rsNorm(o.label);
      (matrice[oi] || []).forEach((dist, ti) => {
        if (dist == null || isNaN(dist)) return;
        if (!distByLuogo[k] || dist < distByLuogo[k].dist) {
          distByLuogo[k] = { dist, tappa: _ricercaSquadre.tappe[ti].nome };
        }
      });
    });

    /* Requisiti: unione di quanto richiesto su tutte le tappe */
    const skillsRichieste = Array.from(new Set(_ricercaSquadre.tappe.flatMap(t => t.skills)));
    const strumentiRichiesti = Array.from(new Set(_ricercaSquadre.tappe.flatMap(t => t.strumenti)));

    const risultati = squadre.map((sq, si) => {
      /* Origine migliore = il punto della squadra più vicino a una delle tappe */
      let best = null;
      origini.forEach((o, oi) => {
        if (o.si !== si) return;
        (matrice[oi] || []).forEach((dist, ti) => {
          if (dist == null || isNaN(dist)) return;
          if (!best || dist < best.dist) {
            best = {
              dist, origine: o.label, tappa: _ricercaSquadre.tappe[ti].nome,
              durata: mat.dur[oi] ? mat.dur[oi][ti] : null,
              strada: !!(mat.strada[oi] && mat.strada[oi][ti]),
              da: { lat: o.lat, lng: o.lng }
            };
          }
        });
      });

      const skillsCoperte = skillsRichieste.filter(s => sq.skills.has(s));
      const strCoperti = strumentiRichiesti.filter(k => sq.strumenti.includes(k));
      const stati = _rsDisponibilita(sq);

      return {
        sq,
        stati,
        consiglio: _rsGiornoConsigliato(sq, stati, distByLuogo, startDay),
        dist: best ? best.dist : null,
        durata: best ? best.durata : null,
        stradale: best ? best.strada : false,
        da: best ? best.da : null,           // coordinate del cantiere di partenza
        origine: best ? best.origine : null,
        tappaVicina: best ? best.tappa : null,
        skills: {
          richieste: skillsRichieste.length,
          coperte: skillsCoperte.length,
          mancanti: skillsRichieste.filter(s => !sq.skills.has(s))
        },
        strumenti: {
          richiesti: strumentiRichiesti.length,
          coperti: strCoperti.length,
          mancanti: strumentiRichiesti.filter(k => !sq.strumenti.includes(k))
        }
      };
    });

    /* Ordinamento: la vicinanza è il criterio, punto. Skill e strumenti restano
       visibili come badge (ed eventualmente filtrano), senza bonus opachi che
       ribaltavano l'ordine rendendolo incomprensibile. */
    risultati.sort((a, b) => {
      if (a.dist == null && b.dist == null) return 0;
      if (a.dist == null) return 1;
      if (b.dist == null) return -1;
      return a.dist - b.dist;
    });

    _ricercaSquadre.risultati = risultati;
    _rsSel = null;
    _rsStatus(risultati.length + ' squadre valutate.');
    rsRenderRisultati();
    rsRenderMappa();
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* ---------- render risultati ---------- */
/* Mostra solo i giorni residui della settimana (da `startDay` in poi): i giorni già
   passati non servono, la richiesta è "immediata". */
function _rsChipsHtml(stati, consigliato, startDay) {
  return '<div style="display:flex;gap:2px;">' + stati.map((s, d) => {
    if (d < startDay) return '';
    const c = RS_STATI[s];
    const isCons = consigliato != null && d === consigliato;
    const ring = isCons ? ';outline:2px solid var(--accent);outline-offset:1px' : '';
    const tip = PW_MAP_DAY_SHORT[d] + ': ' + c.t + (isCons ? ' — consigliato' : '');
    return '<span title="' + esc(tip) + '" style="background:' + c.bg + ';color:' + c.fg +
      ';font-size:9px;font-weight:700;padding:2px 4px;border-radius:3px;line-height:1.2' + ring + ';">' +
      PW_MAP_DAY_SHORT[d] + '</span>';
  }).join('') + '</div>';
}

/* "Mer–Ven · dopo Prato (Mar) · 18 km" — il quando, con il perché.
   Se la tappa più vicina (r.tappaVicina) ha una data priorità (scadenza facoltativa),
   segnala se il giorno consigliato la rispetta o la supera. */
function _rsConsiglioHtml(r) {
  const c = r.consiglio;
  const tappa = _rsTappaByNome(r.tappaVicina);
  const scadenza = tappa && tappa.dataPriorita ? tappa.dataPriorita : null;

  if (!c) {
    let html = '<span style="color:#94a3b8;font-size:11px;font-style:italic;">nessun giorno libero</span>';
    if (scadenza) {
      html += '<div style="font-size:10px;color:#e11d48;font-weight:700;">⚠️ scadenza ' +
        esc(_rsFormatDataIt(scadenza)) + ' non rispettabile</div>';
    }
    return html;
  }
  const fine = c.giorno + c.consecutivi - 1;
  const label = c.consecutivi > 1
    ? PW_MAP_DAY_SHORT[c.giorno] + '–' + PW_MAP_DAY_SHORT[fine]
    : PW_MAP_DAY_SHORT[c.giorno];

  let motivo;
  if (c.rifCantiere != null) {
    const prep = c.rifGiorno <= c.giorno ? 'dopo ' : 'prima di ';
    motivo = prep + esc(c.rifCantiere) + ' (' + PW_MAP_DAY_SHORT[c.rifGiorno] + ')' +
      (c.dist != null ? ' · ' + _rsKm(c.dist) : '');
  } else {
    motivo = 'settimana libera';
  }

  let scadenzaHtml = '';
  if (scadenza) {
    const inRitardo = _rsGiornoISO(c.giorno) > scadenza;
    scadenzaHtml = '<div style="font-size:10px;font-weight:700;color:' + (inRitardo ? '#e11d48' : 'var(--accent)') + ';">' +
      (inRitardo ? '⚠️ oltre la scadenza (' : '⏰ entro la scadenza (') + esc(_rsFormatDataIt(scadenza)) + ')</div>';
  }

  return '<div style="font-weight:700;color:#0f172a;font-size:12px;">📅 ' + label + '</div>' +
    '<div style="font-size:10px;color:#64748b;">' + motivo + '</div>' +
    (c.consecutivi > 1 ? '<div style="font-size:10px;color:#15803d;font-weight:600;">' +
      c.consecutivi + ' gg consecutivi</div>' : '') + scadenzaHtml;
}

function _rsBadgeHtml(coperti, richiesti, mancanti, icona, cosa) {
  if (!richiesti) return '<span title="Nessun ' + esc(cosa) + ' richiesto" style="color:#cbd5e1;font-size:11px;">' + icona + '—</span>';
  const pct = Math.round(100 * coperti / richiesti);
  const bg = pct === 100 ? '#10b981' : (pct > 0 ? '#f59e0b' : '#ef4444');
  const tip = mancanti.length
    ? 'Mancano: ' + mancanti.join(', ')
    : 'Copre tutti i ' + cosa + ' richiesti';
  return '<span title="' + esc(tip) + '" style="background:' + bg + ';color:white;padding:2px 5px;border-radius:3px;font-size:10px;font-weight:700;white-space:nowrap;">' +
    icona + ' ' + coperti + '/' + richiesti + '</span>';
}

/* Cantieri della squadra con i giorni in cui ci sta: "Prato (Lun·Mar)" */
function _rsSitiHtml(sq) {
  const byCantiere = {};
  const nGiorni = _rsNumGiorni(sq);
  for (let d = 0; d < nGiorni; d++) {
    (sq.cantieriByDay[d] || []).forEach(c => {
      if (!byCantiere[c]) byCantiere[c] = [];
      byCantiere[c].push(PW_MAP_DAY_SHORT[d]);
    });
  }
  const nomi = Object.keys(byCantiere);
  if (!nomi.length) return '<span style="color:#94a3b8;font-style:italic;font-size:11px;">nessun cantiere</span>';
  return nomi.map(c =>
    '<div style="font-size:11px;color:#0f172a;">📍 ' + esc(c) +
    ' <span style="color:#94a3b8;">(' + esc(byCantiere[c].join('·')) + ')</span></div>'
  ).join('');
}

function rsRenderRisultati() {
  _rsRenderRisultatiBody();
  _rsSyncAltezze();
}

function _rsRenderRisultatiBody() {
  const container = document.getElementById('rs-risultati');
  if (!container) return;
  // Il segnaposto iniziale in head.html ha classi «italic text-center…» che restavano
  // sul contenitore e rendevano la classifica tutta in corsivo e centrata: ogni ramo
  // qui sotto porta già il suo stile.
  container.className = '';

  let risultati = _ricercaSquadre.risultati || [];
  if (!risultati.length) {
    container.innerHTML = '<div class="text-xs text-slate-400 italic text-center py-8">Aggiungi almeno una tappa e clicca "Calcola ranking".</div>';
    return;
  }
  if (_rsSoloCompatibili) {
    risultati = risultati.filter(r =>
      r.skills.coperte === r.skills.richieste && r.strumenti.coperti === r.strumenti.richiesti);
  }
  if (!risultati.length) {
    container.innerHTML = '<div class="text-xs text-amber-600 italic text-center py-8">Nessuna squadra copre tutti i requisiti. Togli il filtro per vedere le più vicine.</div>';
    return;
  }

  const startDay = _rsStartDay();
  const righe = risultati.map((r, i) => {
    const distHtml = r.dist == null
      ? '<span style="color:#cbd5e1;">—</span>'
      : '<div class="rs-dist">' + (r.stradale ? '' : '≈ ') + _rsKm(r.dist) + '</div>' +
        (r.stradale
          ? (r.durata != null ? '<div class="rs-dur">🚗 ' + _rsDur(r.durata) + '</div>' : '')
          : '<div class="rs-aria" title="Servizio di routing non raggiungibile: distanza in linea d\'aria">in linea d\'aria</div>') +
        '<div style="font-size:10px;color:#64748b;">da ' + esc(r.origine || '') + '</div>' +
        (_ricercaSquadre.tappe.length > 1 ? '<div style="font-size:10px;color:#94a3b8;">→ ' + esc(r.tappaVicina || '') + '</div>' : '');

    // Stesso numero e colore del segnaposto sulla mappa (prime RS_MAPPA_SQUADRE).
    const sulla = i < RS_MAPPA_SQUADRE || r.sq.key === _rsSel;
    const rank = r.dist != null && sulla
      ? '<span class="rs-rank" style="background:' + _rsColore(i) + ';">' + (i + 1) + '</span>'
      : '<span style="color:#94a3b8;font-size:11px;font-weight:600;">' + (i + 1) + '</span>';
    const sel = r.sq.key === _rsSel;

    return '<tr class="rs-riga' + (sel ? ' rs-riga-sel' : '') + '" data-rs-key="' + esc(r.sq.key) + '" title="Clic: mostra il percorso di questa squadra sulla mappa" style="border-bottom:1px solid #e2e8f0;' + (i % 2 ? '' : 'background:#f8fafc;') + '">' +
      '<td style="padding:8px 6px;text-align:center;vertical-align:top;">' + rank + '</td>' +
      '<td style="padding:8px 6px;vertical-align:top;">' +
        '<div style="font-weight:700;color:#0f172a;font-size:12px;">' + esc(r.sq.nome) + '</div>' +
        '<div style="font-size:10px;color:#94a3b8;">' + esc(r.sq.commessa) + '</div>' +
        // Operatori sotto il nome (prima colonna a sé): la classifica ora sta a metà
        // larghezza, affiancata alla mappa.
        '<div style="font-size:11px;color:#334155;margin-top:2px;">👷 ' + esc(r.sq.operatori.join(' · ')) + '</div>' +
      '</td>' +
      '<td style="padding:8px 6px;vertical-align:top;">' + _rsSitiHtml(r.sq) + '</td>' +
      '<td style="padding:8px 6px;vertical-align:top;text-align:right;">' + distHtml + '</td>' +
      '<td style="padding:8px 6px;vertical-align:top;">' + _rsConsiglioHtml(r) + '</td>' +
      '<td style="padding:8px 6px;vertical-align:top;">' +
        _rsChipsHtml(r.stati, r.consiglio ? r.consiglio.giorno : null, startDay) + '</td>' +
      '<td style="padding:8px 6px;vertical-align:top;text-align:center;white-space:nowrap;">' +
        _rsBadgeHtml(r.skills.coperte, r.skills.richieste, r.skills.mancanti, '🎓', 'skill') + ' ' +
        _rsBadgeHtml(r.strumenti.coperti, r.strumenti.richiesti,
          r.strumenti.mancanti.map(k => pwStrLabel(k)), '🔧', 'strumenti') + '</td>' +
    '</tr>';
  }).join('');

  const th = 'padding:8px 6px;text-align:left;font-weight:700;color:#475569;font-size:10px;text-transform:uppercase;letter-spacing:.03em;';
  const legenda = Object.keys(RS_STATI).map(k =>
    '<span style="display:inline-flex;align-items:center;gap:4px;margin-right:10px;">' +
    '<span style="width:9px;height:9px;border-radius:2px;background:' + RS_STATI[k].bg + ';border:1px solid ' + RS_STATI[k].fg + ';"></span>' +
    RS_STATI[k].t + '</span>').join('') +
    '<span style="display:inline-flex;align-items:center;gap:4px;">' +
    '<span style="width:9px;height:9px;border-radius:2px;background:#dcfce7;outline:2px solid var(--accent);outline-offset:1px;margin:2px;"></span>' +
    'Giorno consigliato</span>';

  container.innerHTML =
    '<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;">' +
      '<thead><tr style="background:#f1f5f9;border-bottom:2px solid #cbd5e1;">' +
        '<th style="' + th + 'text-align:center;">#</th>' +
        '<th style="' + th + '">Squadra</th>' +
        '<th style="' + th + '">Dove sono questa settimana</th>' +
        '<th style="' + th + 'text-align:right;">Distanza</th>' +
        '<th style="' + th + '">Quando andare</th>' +
        '<th style="' + th + '">Giorni residui</th>' +
        '<th style="' + th + 'text-align:center;">Requisiti</th>' +
      '</tr></thead><tbody>' + righe + '</tbody></table></div>' +
    '<div style="font-size:10px;color:#64748b;margin-top:8px;">' + legenda + '</div>';
}

/* Dal v18.332.0 le colonne del modal (ricerca | classifica | mappa) hanno ciascuna il
   proprio scorrimento in CSS (.rs-layout): non serve più pareggiare a mano l'altezza
   della classifica col pannello di ricerca. Resta solo il riallineamento della mappa
   quando cambia la finestra (Leaflet deve rimisurare il contenitore). */
function _rsSyncAltezze() {
  if (_ricercaSquadreMap) _ricercaSquadreMap.invalidateSize();
}

/* ---------- mappa (rifatta nel v18.332.0) ----------
   Leggibile a colpo d'occhio:
   - cantieri da coprire = segnaposto rossi con il nome sempre visibile;
   - per ogni squadra UN solo punto, il cantiere da cui partirebbe (r.origine), con lo
     stesso numero e colore della classifica; gli altri suoi cantieri non si disegnano
     (prima erano tutti pallini simili e non si capiva cosa fosse cosa);
   - le prime RS_MAPPA_SQUADRE squadre (più quella scelta con un clic sulla tabella)
     collegate alla loro tappa dal PERCORSO STRADALE OSRM, con «km · 🚗 tempo» accanto
     al numero sul punto di partenza. Finché il percorso non arriva (o se OSRM non
     risponde) la linea è tratteggiata, in linea d'aria.
   I percorsi sono in _rsRotte (memoria della sessione): ridisegnare non rifà chiamate. */
function _rsColore(i) {
  return MAP_COLORS[i % MAP_COLORS.length];
}

function _rsRisultatiVisibili() {
  let r = _ricercaSquadre.risultati || [];
  if (_rsSoloCompatibili) {
    r = r.filter(x => x.skills.coperte === x.skills.richieste && x.strumenti.coperti === x.strumenti.richiesti);
  }
  return r;
}

function _rsChiaveRotta(a, b) {
  return a.lat.toFixed(5) + ',' + a.lng.toFixed(5) + '>' + b.lat.toFixed(5) + ',' + b.lng.toFixed(5);
}

/* Squadre da disegnare: [{ r, i (posizione in classifica), t (tappa) }] */
function _rsSquadreInMappa() {
  const vis = _rsRisultatiVisibili();
  const out = [];
  vis.forEach((r, i) => {
    if (!r.da || r.dist == null) return;
    if (i >= RS_MAPPA_SQUADRE && r.sq.key !== _rsSel) return;
    const t = _rsTappaByNome(r.tappaVicina);
    if (t) out.push({ r, i, t });
  });
  return out;
}

function rsRenderMappa(opts) {
  const container = document.getElementById('rs-mappa-container');
  if (!container) return;
  if (!document.getElementById('rs-mappa')) {
    container.innerHTML = '<div id="rs-mappa" style="height:100%;width:100%;border-radius:6px;"></div>';
  }
  const gen = ++_rsMapGen;
  const inquadra = !opts || opts.inquadra !== false;

  setTimeout(() => {
    if (gen !== _rsMapGen) return;
    if (!_ricercaSquadreMap) {
      _ricercaSquadreMap = L.map('rs-mappa', { preferCanvas: true }).setView([42.5, 12.5], 6);
      const _rsMapStreet = mapStreetLayer().addTo(_ricercaSquadreMap);
      mapAddSatelliteToggle(_ricercaSquadreMap, _rsMapStreet);
      // Clic su un punto vuoto della mappa con una squadra scelta: torna a tutte.
      // (Il clic sui segnaposto non arriva qui: Leaflet non lo propaga alla mappa.)
      _ricercaSquadreMap.on('click', () => { if (_rsSel) _rsScegliSquadra(_rsSel); });
    }
    _ricercaSquadreMap.invalidateSize();
    _rsDisegna(inquadra);
    _rsCaricaRotte(gen);
  }, 80);
}

function _rsDisegna(inquadra) {
  const map = _ricercaSquadreMap;
  if (!map) return;
  _rsMapLayers.forEach(l => map.removeLayer(l));
  _rsMapLayers = [];
  const add = l => { l.addTo(map); _rsMapLayers.push(l); return l; };
  const bounds = [];
  const squadre = _rsSquadreInMappa();
  const sel = squadre.find(x => x.r.sq.key === _rsSel) || null;

  /* Percorsi (sotto ai segnaposto). Squadre della stessa valle fanno l'ultimo tratto
     sulla stessa strada, e vince graficamente l'ultima disegnata:
     - senza selezione si disegna dalla più lontana alla più vicina, così sui tratti in
       comune resta sopra la n° 1;
     - con una squadra scelta le altre diventano sottili e grigie, e la sua tratta,
       spessa e colorata, si disegna per ultima, sopra a tutte. */
  const ordinati = squadre.slice().sort((a, b) => {
    if (sel) { const d = (a === sel) - (b === sel); if (d) return d; }
    return b.i - a.i;
  });
  ordinati.forEach(({ r, i, t }) => {
    const colore = _rsColore(i);
    const scelta = !!sel && sel.r === r;
    const attenuata = !!sel && !scelta;
    const geo = _rsRotte[_rsChiaveRotta(r.da, t)];
    if (geo) {
      if (attenuata) {
        add(L.polyline(geo, { color: '#94a3b8', weight: 2.5, opacity: 0.6, interactive: false }));
      } else {
        add(L.polyline(geo, { color: '#ffffff', weight: scelta ? 12 : 9, opacity: 0.95, interactive: false }));
        add(L.polyline(geo, { color: colore, weight: scelta ? 7 : 5, opacity: 1, interactive: false }));
      }
    } else {
      add(L.polyline([[r.da.lat, r.da.lng], [t.lat, t.lng]], {
        color: attenuata ? '#94a3b8' : colore, weight: scelta ? 3 : 2,
        opacity: attenuata ? 0.5 : 0.85, dashArray: '5,7', interactive: false
      }));
    }
    const coords = geo || [[r.da.lat, r.da.lng], [t.lat, t.lng]];
    if (!sel || scelta) coords.forEach(c => bounds.push(c));
  });

  /* Punto di partenza di ciascuna squadra: numero della classifica con accanto km e
     tempo. L'etichetta sta sul punto di partenza e non a metà percorso: le squadre
     della stessa valle fanno l'ultimo tratto sulla stessa strada e le etichette a metà
     si sovrapponevano; i punti di partenza invece sono distinti. */
  squadre.forEach(({ r, i }) => {
    const colore = _rsColore(i);
    const giorni = _rsSitiHtmlTesto(r.sq, r.origine);
    const enfasi = !sel || sel.r === r;
    const testo = (r.stradale ? '' : '≈ ') + _rsKm(r.dist) +
      (r.stradale ? (r.durata != null ? ' · 🚗 ' + _rsDur(r.durata) : '') : ' in linea d\'aria');
    add(L.marker([r.da.lat, r.da.lng], {
      icon: L.divIcon({
        className: 'rs-sq-wrap',
        html: '<div class="rs-sq-pin" style="background:' + (enfasi ? colore : '#94a3b8') + ';' + (enfasi ? '' : 'opacity:.75;') + '">' + (i + 1) + '</div>' +
          (enfasi ? '<div class="rs-sq-lbl" style="border-color:' + colore + ';">' + esc(testo) + '</div>' : ''),
        iconSize: [26, 26], iconAnchor: [13, 13]
      }),
      zIndexOffset: enfasi ? 900 : 800
    })
      /* Il clic sul numero sceglie la squadra (come la riga della classifica: prima
         apriva solo un fumetto e la tratta restava sotto le altre); i dettagli sono nel
         suggerimento al passaggio del mouse. */
      .on('click', () => _rsScegliSquadra(r.sq.key, { scorri: true }))
      .bindTooltip('<div style="font-family:system-ui;font-size:12px;min-width:170px;">' +
        '<b>' + (i + 1) + '. 👥 ' + esc(r.sq.nome) + '</b>' +
        '<div style="color:#475569;font-size:11px;">📋 ' + esc(r.sq.commessa) + '</div>' +
        '<div style="color:var(--accent);font-weight:600;margin:3px 0;">📍 parte da ' + esc(r.origine || '') + (giorni ? ' (' + esc(giorni) + ')' : '') + '</div>' +
        '<div style="color:#64748b;font-size:11px;">👷 ' + esc(r.sq.operatori.join(', ')) + '</div>' +
        '<div style="color:#4f46e5;font-weight:700;font-size:12px;margin-top:4px;">' +
          (r.stradale ? '' : '≈ ') + _rsKm(r.dist) + (r.durata != null ? ' · 🚗 ' + _rsDur(r.durata) : '') +
          ' → ' + esc(r.tappaVicina || '') + '</div>' +
        '<div style="color:#94a3b8;font-size:10px;margin-top:4px;">' +
          (r.sq.key === _rsSel ? 'Clic: torna a tutte le squadre' : 'Clic: evidenzia questa squadra') + '</div></div>',
        { direction: 'top', offset: [0, -14] }));
    if (!sel || sel.r === r) bounds.push([r.da.lat, r.da.lng]);
  });

  /* Cantieri da coprire, sopra tutto, col nome sempre visibile. */
  _ricercaSquadre.tappe.forEach(t => {
    add(L.marker([t.lat, t.lng], {
      icon: L.divIcon({
        className: 'rs-tappa-wrap',
        html: '<div class="rs-tappa-pin"><span></span></div>',
        iconSize: [32, 40], iconAnchor: [16, 38]
      }),
      zIndexOffset: 1000
    }).bindTooltip(esc(t.nome), { permanent: true, direction: 'top', offset: [0, -36], className: 'rs-tappa-tip' }));
    if (!sel || sel.t === t) bounds.push([t.lat, t.lng]);
  });

  if (!inquadra) return;
  if (bounds.length === 1) map.setView(bounds[0], 11);
  else if (bounds.length > 1) map.fitBounds(bounds, { padding: [50, 50] });
}

/* Giorni in cui la squadra è sul cantiere di partenza: "Lun·Mar" */
function _rsSitiHtmlTesto(sq, cantiere) {
  const out = [];
  for (let d = 0; d < 6; d++) {
    if ((sq.cantieriByDay[d] || []).includes(cantiere)) out.push(PW_MAP_DAY_SHORT[d]);
  }
  return out.join('·');
}

/* Scarica i percorsi mancanti uno alla volta e ridisegna dopo ognuno (senza
   reinquadrare, per non far saltare la mappa). */
async function _rsCaricaRotte(gen) {
  const mancanti = _rsSquadreInMappa().filter(({ r, t }) => !(_rsChiaveRotta(r.da, t) in _rsRotte));
  for (const { r, t } of mancanti) {
    if (gen !== _rsMapGen) return;
    const k = _rsChiaveRotta(r.da, t);
    if (k in _rsRotte) continue;
    try {
      _rsRotte[k] = await _pwSpostOsrmRoute([r.da, t]);
    } catch (_) {
      _rsRotte[k] = null;
    }
    if (gen !== _rsMapGen) return;
    _rsDisegna(false);
  }
}

/* Clic su una riga della classifica o sul numero di una squadra in mappa: mostra
   quella squadra (di nuovo = torna a tutte). Dalla mappa (`scorri`) la classifica
   scorre fino alla sua riga. */
function _rsScegliSquadra(key, opts) {
  _rsSel = _rsSel === key ? null : key;
  _rsRenderRisultatiBody();
  rsRenderMappa();
  if (opts && opts.scorri && _rsSel) {
    const tr = Array.from(document.querySelectorAll('#rs-risultati tr[data-rs-key]'))
      .find(x => x.getAttribute('data-rs-key') === _rsSel);
    /* Scorre SOLO la colonna della classifica, e solo se la riga non si vede già:
       scrollIntoView scorreva anche la finestra e la mappa spariva dalla vista. */
    const sc = tr && tr.closest('.rs-col-tab');
    if (sc && sc.scrollHeight > sc.clientHeight) {
      const r = tr.getBoundingClientRect(), c = sc.getBoundingClientRect();
      if (r.top < c.top || r.bottom > c.bottom) {
        sc.scrollTo({ top: sc.scrollTop + (r.top - c.top) - sc.clientHeight / 3, behavior: 'smooth' });
      }
    }
  }
}

/* ---------- modal (dal v18.332.0 non è più un tab) ----------
   Si apre da «🔍 Ricerca squadre» nella toolbar della Griglia e lavora sulla settimana
   mostrata lì (pwAnno/pwWeek), che resta ferma finché il modal è aperto. */
function _rsEsc(ev) {
  if (ev.key !== 'Escape') return;
  // Avviso/conferma aperto sopra: si chiude per conto suo.
  if (document.querySelector('#modal-root .modal-backdrop')) return;
  // Una tendina skill/strumenti aperta: Esc chiude prima quella (listener di rsInit).
  if (document.querySelector('#rs-skills-dropdown:not(.hidden), #rs-strumenti-dropdown:not(.hidden)')) return;
  rsChiudi();
}

function rsApri() {
  const m = document.getElementById('rs-modal');
  if (!m) return;
  const sub = document.getElementById('rs-modal-sub');
  if (sub) {
    const lun = isoWeekToMonday(pwAnno, pwWeek);
    const sab = new Date(lun); sab.setUTCDate(lun.getUTCDate() + 5);
    sub.textContent = 'Week ' + pwWeek + ' · ' + formatDate(lun) + ' — ' + formatDate(sab) + ' ' + pwAnno +
      ' · squadre ordinate per distanza su strada dal cantiere in cui sono. Non modifica la Griglia.';
  }
  m.style.display = 'flex';
  // In cattura: deve vedere la tendina ancora aperta prima che la chiuda il listener di rsInit.
  document.addEventListener('keydown', _rsEsc, true);
  rsInit();
}

function rsChiudi() {
  const m = document.getElementById('rs-modal');
  if (m) m.style.display = 'none';
  document.removeEventListener('keydown', _rsEsc, true);
  _rsCloseDropdowns(null);
}

function rsInit() {
  /* Cambiando settimana i risultati non valgono più: la settimana è il contesto
     (confronto prima di aggiornare anno/week, altrimenti non scatta mai). */
  if (_ricercaSquadre.risultati.length &&
      (_ricercaSquadre.anno !== pwAnno || _ricercaSquadre.week !== pwWeek)) {
    _ricercaSquadre.risultati = [];
  }
  _ricercaSquadre.anno = pwAnno;
  _ricercaSquadre.week = pwWeek;

  _rsUpdateSkillsLabel();
  _rsUpdateStrumentiLabel();
  rsRenderTappe();
  rsRenderRisultati();
  rsRenderMappa();
  /* Il pannello è appena diventato visibile: le misure sono attendibili solo dopo
     che il browser ha completato il layout. */
  setTimeout(_rsSyncAltezze, 80);

  if (!_rsBound) {
    _rsBound = true;
    window.addEventListener('resize', _rsSyncAltezze);
    document.addEventListener('mousedown', e => {
      const inSkills = e.target.closest && (e.target.closest('#rs-skills-dropdown') || e.target.closest('#rs-tappa-skills-btn'));
      const inStr = e.target.closest && (e.target.closest('#rs-strumenti-dropdown') || e.target.closest('#rs-tappa-strumenti-btn'));
      if (!inSkills) {
        const d = document.getElementById('rs-skills-dropdown');
        if (d) d.classList.add('hidden');
      }
      if (!inStr) {
        const d = document.getElementById('rs-strumenti-dropdown');
        if (d) d.classList.add('hidden');
      }
    }, true);
    document.addEventListener('keydown', e => { if (e.key === 'Escape') _rsCloseDropdowns(null); });

    const nomeEl = document.getElementById('rs-tappa-nome');
    if (nomeEl) nomeEl.addEventListener('keydown', e => { if (e.key === 'Enter') rsAddTappa(); });

    const filtro = document.getElementById('rs-solo-compatibili');
    if (filtro) filtro.addEventListener('change', () => {
      _rsSoloCompatibili = filtro.checked;
      rsRenderRisultati();
      rsRenderMappa();   // la numerazione della classifica cambia: anche quella in mappa
    });

    /* Clic su una riga della classifica → percorso di quella squadra in mappa */
    const tab = document.getElementById('rs-risultati');
    if (tab) tab.addEventListener('click', e => {
      const tr = e.target.closest && e.target.closest('tr[data-rs-key]');
      if (tr) _rsScegliSquadra(tr.getAttribute('data-rs-key'));
    });
  }
}
