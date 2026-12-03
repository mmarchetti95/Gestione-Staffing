
/* ==================== MAPPA (screen "Mappa") ====================
   Vista d'insieme "chi sta lavorando e dove", terzo screen top-level accanto a
   Dashboard e Pianificazione Settimanale. Prefisso funzioni/variabili: ml*.

   È una vista di SOLA LETTURA costruita sui domini di sync già esistenti — non
   introduce un quinto dominio in staffing_state:
     - pwData[anno][week]         chi/dove/quando (dominio "planning")
     - state.commesse_attive_meta metadati commessa (dominio "core")
     - _geoCache                  coordinate cantieri, condivisa con Mappa squadre
                                  (comprese le correzioni manuali fatte lì)
     - _meteoCache / _pcCache     meteo Open-Meteo e criticità Protezione Civile
     - controllo_produzione       ore/km reali (query dedicata, vedi mlLoadProduzione)
     - pwJiraSubtaskMappa         sottotask Jira creati -> stato del Task padre (tabella
                                  pw_jira_subtask, giornalieri, + bc.jiraSubtask, settimanali;
                                  il Realtime della tabella chiama mlOnDataChanged)

   Conseguenza voluta: quando un altro utente modifica la Griglia, il Realtime su
   staffing_state aggiorna pwData e la mappa si ridisegna da sola (vedi
   mlOnDataChanged), senza polling. Il polling serve solo a Jira, che non ha push.

   Settimana/giorno mostrati sono indipendenti da quelli della Griglia: _mlAnno e
   _mlWeek sono variabili proprie e NON toccano pwAnno/pwWeek, così navigare nella
   Mappa non sposta la settimana di lavoro di chi poi torna in Pianificazione
   Settimanale. */

const ML_DAY_SHORT = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'];
const ML_WEEK = -1;                       // "tutta la settimana" (nessun giorno selezionato)
const ML_ALL  = -2;                       // "tutto lo storico" (tutte le settimane in pwData)
const ML_RANGE = -3;                      // "intervallo date" (dal/al scelti con i selettori, modalità Intervallo)
const ML_REFRESH_MS = 120000;             // polling Jira: 2 min (vedi mlStartAutoRefresh)

/* La Edge Function jira-task-status accetta al massimo 500 sottotask per chiamata.
   In vista storico le chiavi possono essere molte di più, quindi si spezza in
   blocchi; il tetto sul numero di blocchi evita che una commessa enorme faccia
   partire decine di chiamate a Jira in sequenza. Oltre il tetto la vista resta
   utilizzabile, con alcuni cantieri senza stato e un avviso in toolbar. */
const ML_JIRA_CHUNK = 400;
const ML_JIRA_MAX_CHUNKS = 12;

/* Nuovi cantieri geocodificati per render. Nominatim va interrogato in sequenza e
   con pausa (rate limit), quindi in vista storico — dove i cantieri mai visti
   possono essere centinaia — un ciclo completo bloccherebbe la schermata per
   minuti. Se ne fa un blocco per volta e si riprende da soli poco dopo. */
const ML_GEO_MAX_PER_RENDER = 25;

/* Regione di un cantiere non ancora geocodificato (vedi mlRegioneCantiere): non
   compare come chip, fa mostrare "in caricamento" nella colonna Regione. */
const ML_REGIONE_PENDING = '__pending__';
let _mlGeoCacheReady = false;       // rubrica geo_cache caricata da Supabase
const _mlGeoFailed = new Set();     // ricerche fallite per errore di rete in questa sessione

/* Cache persistenti (localStorage, per browser). Sono solo acceleratori: se
   mancano o sono scadute la Mappa funziona identica, solo più lenta al primo giro.
   Il TTL lungo sugli stati Jira è sostenibile perché la vista giorno/settimana li
   rilegge comunque ad ogni refresh, e "🔄 Aggiorna" forza la rilettura ovunque. */
const ML_JIRA_CACHE_KEY = 'ml_jira_task_cache_v1';
const ML_JIRA_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const ML_JIRA_CACHE_MAX_TASKS = 4000;
const ML_CP_CACHE_KEY = 'ml_cp_storico_v1';
const ML_CP_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

/* Il colore dello stato viene dalla CATEGORIA Jira (new/indeterminate/done), non
   dal nome dello stato: i workflow cambiano da progetto a progetto ("To Do" /
   "Da fare" / "Backlog" sono tutti categoria "new"), la categoria no. */
const ML_STATUS_COLORS = { new: '#64748b', indeterminate: '#f59e0b', done: '#10b981' };
const ML_STATUS_LABELS = { new: 'Da fare', indeterminate: 'In corso', done: 'Completato' };
const ML_STATUS_NOTA = 'Stato non disponibile: nessun sottotask Jira creato per questo cantiere.';

/* Voci del filtro "Stato", nell'ordine in cui interessano a chi guarda la mappa:
   prima quello che si sta facendo, poi quello che resta da fare. La chiave 'nd'
   non esiste in Jira: è il segnaposto locale per "nessun sottotask, stato ignoto",
   e va tenuta filtrabile perché è proprio l'elenco che si vuole bonificare. */
const ML_STATI_FILTRO = [
  { v: 'indeterminate', l: 'In corso' },
  { v: 'new',           l: 'Da fare' },
  { v: 'done',          l: 'Completato' },
  { v: 'nd',            l: 'Stato n/d' },
];

/* Elenco delle 20 regioni italiane, derivato da PROVINCE_ITALIA (config.js, carica
   PRIMA di questo file — vedi JS_FILES in scripts/build.py) invece di duplicarlo. */
const ML_REGIONI = (typeof PROVINCE_ITALIA !== 'undefined') ? [...new Set(PROVINCE_ITALIA.map(p => p.regione))] : [];

let _mlMap = null;
let _mlLayer = null;                      // LayerGroup dei marker, svuotato ad ogni render
let _mlInited = false;
let _mlAnno = null;
let _mlWeek = null;
let _mlDay = 0;

/* Modalità di navigazione temporale: 'week' (settimana + giorno/settimana/storico,
   come sempre) o 'range' (intervallo libero dal/al, _mlDay === ML_RANGE). In
   modalità range si ricorda l'ultimo scope della modalità week, per ritrovarlo
   tornando indietro. L'intervallo è stato locale del browser (localStorage). */
let _mlMode = 'week';
let _mlDayWeekMode = 0;
let _mlRangeFrom = null;                  // 'YYYY-MM-DD'
let _mlRangeTo = null;
const ML_RANGE_KEY = 'ml_range_v1';

let _mlFiltroCommesse = new Set();        // vuoto = nessun filtro (tutte)
let _mlFiltroOperatori = new Set();       // nomi degli operatori selezionati
let _mlFiltroStati = new Set();           // 'new' | 'indeterminate' | 'done' | 'nd'
let _mlFiltroRegioni = new Set();         // regione del cantiere (da geocoding), 'n/d' se ignota
let _mlFiltroCantieri = new Set();        // nomi esatti dei cantieri selezionati
let _mlSearchCommesse = '';               // ricerca DENTRO l'elenco chip, non sui dati
let _mlSearchOperatori = '';
let _mlSearchRegioni = '';
let _mlSearchCantieri = '';
let _mlFiltroTipi = new Set();            // solo fonte Programmazione: tipo attività (mappa-programmazione.js)
let _mlSearchTipi = '';

let _mlSideTab = 'cantieri';              // elenco nel drawer, aperto dai contatori: 'cantieri' | 'commesse'
// Fonte dei pin: 'jira' = cantieri in Griglia colorati dal Task Jira (giorno/settimana),
// 'prg' = elementi delle board della Programmazione colorati dal loro stato (mappa-programmazione.js).
let _mlFonte = 'jira';

let _mlCp = {};                           // "commessa|||squadra|||operatore|||giorno" -> riga controllo_produzione (vista giorno/settimana)
let _mlCpCantiere = {};                   // "commessa|||squadra|||cantiere" -> { ore, km } cumulati (vista storico)
let _mlCpAllLoaded = false;               // la tabella completa è già stata scaricata in questa sessione

/* Cache degli stati Jira. Sono CUMULATIVE e non vengono mai azzerate: ogni fetch
   ci scrive dentro con Object.assign. Serve perché le chiavi dei sottotask
   arrivano un pezzo per volta (la settimana mostrata, poi una commessa aperta nel
   drawer, poi un'altra): azzerandole ad ogni render, un cantiere già risolto
   sarebbe tornato "Stato n/d" appena uscito dalla settimana visibile. */
let _mlTaskBySubtask = {};                // chiave sottotask -> chiave Task padre
let _mlTasks = {};                        // chiave Task -> { key, summary, status, statusCategory, url, ... }
let _mlGroups = [];                       // gruppi cantiere dell'ultimo render (indice = data-idx del marker)
let _mlItems = [];                        // voci filtrate dell'ultimo render, usate dai pannelli dei riquadri KPI
let _mlSelCantiere = null;                // cantiere aperto nel drawer, per ridisegnarlo dopo un refresh
let _mlTimer = null;
let _mlAuto = true;
let _mlJiraInCorso = null;                // promessa della lettura stati Task in corso (una alla volta)
/* Generazione del render (v18.321.0): ogni mlRender la incrementa e un render più vecchio,
   alla prima attesa, vede di non essere più l'ultimo e si ferma senza disegnare. Prima un
   render chiesto mentre un altro era in corso (Jira, meteo, localizzazioni) veniva scartato e
   nessuno lo rilanciava: il cambio «Griglia e Jira» ↔ «Programmazione» restava senza effetto
   finché non finiva il precedente, e la schermata sembrava bloccata. */
let _mlGen = 0;

/* ----- Settimana/giorno ----- */

/* Giorno ISO (0=Lun … 5=Sab) e settimana di "oggi". La domenica non esiste nella
   griglia Lun-Sab: si passa al lunedì successivo, che è il giorno lavorativo più
   vicino e quello che di domenica interessa davvero guardare. */
function mlTodayRef() {
  const now = new Date();
  let ref = now;
  let day = now.getDay() - 1;             // 0=Lun … 5=Sab, -1 se domenica
  if (day < 0) {
    ref = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    day = 0;
  }
  const iso = isoWeekYear(ref);
  return { anno: iso.year, week: iso.week, day };
}

function mlGoToday() {
  const t = mlTodayRef();
  _mlAnno = t.anno;
  _mlWeek = t.week;
  _mlDay = t.day;
}

/* Dati pianificazione della settimana mostrata dalla Mappa. Volutamente NON
   pwGetWeekData(), che legge pwAnno/pwWeek (la settimana della Griglia). */
function mlWeekData() {
  if (!pwData[_mlAnno]) return [];
  return pwData[_mlAnno][_mlWeek] || [];
}

function mlDates() {
  const monday = isoWeekToMonday(_mlAnno, _mlWeek);
  const days = [];
  for (let i = 0; i < 6; i++) {
    const d = new Date(monday);
    d.setUTCDate(monday.getUTCDate() + i);
    days.push(d);
  }
  return days;
}

/* Data del giorno selezionato, o null per gli scope aggregati (settimana/storico),
   dove una data singola non esiste. Il confronto è < 0 e non === ML_WEEK: con
   ML_ALL = -2 un controllo sul solo ML_WEEK farebbe mlDates()[-2] === undefined. */
function mlDateISO(dayIdx) {
  if (dayIdx < 0) return null;
  return mlDates()[dayIdx].toISOString().slice(0, 10);
}

/* Etichetta leggibile di una settimana, usata per la colonna "Settimane". */
function mlWeekLabel(anno, week) {
  return anno + '/W' + (Number(week) < 10 ? '0' + Number(week) : week);
}

/* ----- Intervallo date (modalità "range") ----- */

function mlIsoToLocalDate(iso) {
  const p = String(iso).split('-').map(Number);
  return new Date(p[0], p[1] - 1, p[2]);
}

function mlIsoFmt(iso) {
  return iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);
}

/* Estremi dell'intervallo, sempre validi e ordinati. Senza una scelta salvata
   si parte dalla settimana mostrata (Lun-Sab), così passare a "Intervallo" non
   cambia di colpo cosa si vede. */
function mlRangeBounds() {
  const ok = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  let from = _mlRangeFrom, to = _mlRangeTo;
  if (!ok(from) || !ok(to)) {
    const days = mlDates();
    from = ok(from) ? from : days[0].toISOString().slice(0, 10);
    to = ok(to) ? to : days[5].toISOString().slice(0, 10);
  }
  if (from > to) { const t = from; from = to; to = t; }
  return { from, to };
}

function mlRangeDays() {
  const r = mlRangeBounds();
  return Math.round((mlIsoToLocalDate(r.to) - mlIsoToLocalDate(r.from)) / 86400000) + 1;
}

/* Coppie (anno ISO, week) toccate dall'intervallo. */
function mlRangeWeeks() {
  const r = mlRangeBounds();
  const a = isoWeekYear(mlIsoToLocalDate(r.from));
  const b = isoWeekYear(mlIsoToLocalDate(r.to));
  const out = [];
  for (let y = a.year; y <= b.year; y++) {
    const w0 = y === a.year ? a.week : 1;
    const w1 = y === b.year ? b.week : weeksInYear(y);
    for (let w = w0; w <= w1; w++) out.push({ anno: y, week: w });
  }
  return out;
}

/* Indici giorno (0=Lun … 5=Sab) di una settimana che cadono nell'intervallo. */
function mlRangeDaysOfWeek(anno, week) {
  const r = mlRangeBounds();
  const monday = isoWeekToMonday(Number(anno), Number(week));
  const out = [];
  for (let d = 0; d < 6; d++) {
    const dt = new Date(monday);
    dt.setUTCDate(monday.getUTCDate() + d);
    const iso = dt.toISOString().slice(0, 10);
    if (iso >= r.from && iso <= r.to) out.push(d);
  }
  return out;
}

function mlRangeLoad() {
  try {
    const c = JSON.parse(localStorage.getItem(ML_RANGE_KEY) || 'null');
    if (c) { _mlRangeFrom = c.from || null; _mlRangeTo = c.to || null; if (c.mode === 'range') _mlMode = 'range'; }
  } catch (_) { /* preferenza illeggibile: si riparte dalla settimana */ }
}

function mlRangeSave() {
  try { localStorage.setItem(ML_RANGE_KEY, JSON.stringify({ mode: _mlMode, from: _mlRangeFrom, to: _mlRangeTo })); } catch (_) {}
}

function mlSetMode(mode) {
  if (mode === _mlMode) return;
  if (mode === 'range') {
    _mlDayWeekMode = _mlDay;
    const r = mlRangeBounds();         // fissa gli estremi (default = settimana mostrata)
    _mlRangeFrom = r.from; _mlRangeTo = r.to;
    _mlMode = 'range';
    _mlDay = ML_RANGE;
  } else {
    _mlMode = 'week';
    _mlDay = _mlDayWeekMode === ML_RANGE ? ML_WEEK : _mlDayWeekMode;
  }
  mlRangeSave();
  mlRender({});
}

function mlSetRange(from, to) {
  _mlRangeFrom = from || null;
  _mlRangeTo = to || null;
  const r = mlRangeBounds();
  _mlRangeFrom = r.from; _mlRangeTo = r.to;
  mlRangeSave();
  mlRender({});
}

/* ----- Costruzione dati ----- */

/* Voci pianificate del giorno (o dell'intera settimana con ML_WEEK), una per
   combinazione commessa/squadra/cantiere. Forma simile a pwMapBuildSquadItems()
   della Mappa squadre, ma con in più cIdx, i giorni coperti e le chiavi dei
   sottotask Jira degli operatori su quel cantiere — da cui si risale al Task. */
/* Le settimane su cui lavora lo scope richiesto: una sola (quella mostrata) per
   giorno/settimana, tutte quelle presenti in pwData per ML_ALL, quelle toccate
   dall'intervallo per ML_RANGE (con in `giorni` i soli giorni che vi ricadono). */
function mlScopeWeeks(scope) {
  if (scope === ML_RANGE) {
    const out = [];
    mlRangeWeeks().forEach(({ anno, week }) => {
      const blocchi = (pwData[anno] || {})[week];
      if (!Array.isArray(blocchi) || !blocchi.length) return;
      const giorni = mlRangeDaysOfWeek(anno, week);
      if (giorni.length) out.push({ blocchi, label: mlWeekLabel(anno, week), anno, week, giorni });
    });
    return out;
  }
  if (scope !== ML_ALL) {
    return [{ blocchi: mlWeekData(), label: mlWeekLabel(_mlAnno, _mlWeek), anno: _mlAnno, week: _mlWeek }];
  }
  const out = [];
  Object.keys(pwData).sort().forEach(anno => {
    if (!/^\d{4}$/.test(anno)) return;    // pwData ospita anche chiavi non-anno (es. noteGenerali)
    const perWeek = pwData[anno] || {};
    Object.keys(perWeek).sort((a, b) => Number(a) - Number(b)).forEach(week => {
      const blocchi = perWeek[week];
      if (Array.isArray(blocchi) && blocchi.length) {
        out.push({ blocchi, label: mlWeekLabel(anno, week), anno, week });
      }
    });
  });
  return out;
}

/* Memoizzazione degli item costruiti. mlBuildItems(ML_ALL) scorre TUTTE le
   settimane di pwData ed è invocata ad ogni render — cambio filtro, cambio giorno,
   refresh automatico, ripresa della geocodifica a blocchi — quindi senza cache la
   vista storico ricalcola l'intero storico più volte al secondo mentre si naviga.
   pwData cambia solo per pull Realtime o rientrando nello screen: basta invalidare lì.
   Gli item, una volta costruiti, non vengono mai mutati dai render (stato e filtri
   sono ricalcolati a parte), quindi condividerli fra render è sicuro. */
let _mlItemsCache = { scope: null, rev: -1, items: null };

/* Chiave di cache dello scope: per ML_RANGE conta anche l'intervallo, altrimenti
   cambiando le date si rivedrebbero gli item del vecchio intervallo. */
function mlScopeKey(scope) {
  if (scope !== ML_RANGE) return String(scope);
  const r = mlRangeBounds();
  return 'r:' + r.from + ':' + r.to;
}
let _mlDataRev = 0;

function mlInvalidateItems() {
  _mlDataRev++;
}

function mlBuildItemsCached(scope) {
  const c = _mlItemsCache;
  const sk = mlScopeKey(scope);
  if (c.items && c.scope === sk && c.rev === _mlDataRev) return c.items;
  const items = mlBuildItems(scope);
  _mlItemsCache = { scope: sk, rev: _mlDataRev, items };
  return items;
}

function mlBuildItems(scope) {
  const items = [];
  const byKey = {};
  // Negli scope aggregati si scorrono tutti i giorni; nello scope giorno solo quello.
  const giorniDaScorrere = scope < 0 ? [0, 1, 2, 3, 4, 5] : [scope];

  mlScopeWeeks(scope).forEach(blk => {
    const giorniBlk = blk.giorni || giorniDaScorrere;
    const monday = scope === ML_RANGE ? isoWeekToMonday(Number(blk.anno), Number(blk.week)) : null;
    blk.blocchi.forEach((bc, cIdx) => {
      if (!bc.commessa) return;
      const color = _mapColor(bc.commessa);
      const jiraMap = pwJiraSubtaskMappa(bc, Number(blk.anno), Number(blk.week));

      (bc.squadre || []).forEach((sq, sIdx) => {
        const squadra = sq.nome || 'Squadra';
        // Indice nell'array ORIGINALE (non filtrato): serve per ritrovare la cella in Griglia.
        const ops = (sq.operatori || []).map((o, oIdx) => ({ o, oIdx })).filter(x => x.o.nome && x.o.nome.trim());
        const strumenti = (typeof pwSqStrumentiJira === 'function') ? pwSqStrumentiJira(sq).filter(k => k) : [];

        giorniBlk.forEach(d => {
          ops.forEach(({ o: op, oIdx }) => {
            const g = (op.giorni || {})[d] || {};
            // Ogni cantiere ha la sua attività (pwCellVoci, v18.182.0).
            pwCellVoci(g).forEach(({ cantiere, attivita }) => {
              // Chiave sul NOME della commessa, non sull'indice del blocco: in vista
              // storico lo stesso indice appartiene a commesse diverse in settimane diverse.
              const key = bc.commessa + '|||' + squadra + '|||' + cantiere;
              if (!byKey[key]) {
                byKey[key] = {
                  commessa: bc.commessa, squadra, cantiere, color, strumenti,
                  operatori: [], attivita: new Set(), giorni: new Set(),
                  weeks: new Set(), subtaskKeys: new Set(), dates: new Set(),
                };
                items.push(byKey[key]);
              }
              const it = byKey[key];
              // Cella della Griglia a cui porta "Apri in Griglia": la prima (giorno più
              // basso) della settimana più recente in cui compare la voce.
              if (!it.loc || it.loc.label !== blk.label) {
                it.loc = { anno: blk.anno, week: blk.week, label: blk.label, cIdx, sIdx, oIdx, day: d };
              }
              if (!it.operatori.includes(op.nome)) it.operatori.push(op.nome);
              if (attivita) it.attivita.add(attivita);
              it.giorni.add(d);
              it.weeks.add(blk.label);
              if (monday) {
                const dt = new Date(monday);
                dt.setUTCDate(monday.getUTCDate() + d);
                it.dates.add(dt.toISOString().slice(0, 10));
              }
              // Tutti i sottotask del cantiere per l'operatore, uno per attività.
              pwJiraSubtaskEntriesFor(jiraMap, cantiere, op.nome).forEach(sub => {
                if (sub && sub.key) it.subtaskKeys.add(sub.key);
              });
            });
          });
        });
      });
    });
  });

  items.forEach(it => {
    it.attivita = [...it.attivita].join(', ');
    it.giorni = [...it.giorni].sort((a, b) => a - b);
    it.weeks = [...it.weeks].sort();
    it.subtaskKeys = [...it.subtaskKeys];
    it.dates = [...it.dates].sort();
  });
  return items;
}

/* Regione di un CANTIERE (non della commessa: i metadati commessa quasi non
   sono mai compilati, vedi changelog v18.177.0/v18.177.1 — tentativo precedente
   e insufficiente). Si usa lo stesso identico dato già scaricato per posizionare
   il pin sulla mappa: _geoCache, letto tramite mlGeo() per scartare le righe
   sentinella "non trovato" (vedi commento sopra mlGeo). Il campo `label` è il
   display_name restituito da Nominatim — una stringa tipo "Comune, Provincia,
   Regione, CAP, Italia" — in cui basta cercare il nome di una delle 20 regioni
   italiane. Un cantiere non ancora geocodificato (o non trovato) resta 'n/d',
   la stessa condizione già mostrata dal riquadro KPI "Non localizzati". */
function mlRegioneCantiere(cantiere) {
  const key = (cantiere || '').toLowerCase().trim().replace(/\s+/g, ' ');
  // Non ancora cercato: la regione non è "ignota", è in arrivo. Va distinto da
  // 'n/d', altrimenti all'apertura tutti i cantieri finirebbero sotto 'n/d'
  // finché la geocodifica non ha finito.
  if (mlGeoPending(key)) return ML_REGIONE_PENDING;
  const g = mlGeo(key);
  if (!g || !g.label) return 'n/d';
  return ML_REGIONI.find(r => g.label.indexOf(r) !== -1) || 'n/d';
}

/* Filtri combinati: AND fra le dimensioni, OR all'interno di ciascuna.
   Una voce sopravvive al filtro operatore se ALMENO UNO dei suoi operatori è
   selezionato, e resta intera: la domanda a cui risponde è "dove lavora X", e
   nascondere i colleghi che sono con lui sullo stesso cantiere la falserebbe.
   Lo stato NON si filtra qui: è una proprietà del cantiere (gruppo), non della
   singola coppia commessa/squadra — vedi mlApplyFiltroStato. */
function mlApplyFilters(items) {
  return items.filter(it => {
    if (_mlFiltroCommesse.size && !_mlFiltroCommesse.has(it.commessa)) return false;
    if (_mlFiltroOperatori.size && !it.operatori.some(o => _mlFiltroOperatori.has(o))) return false;
    if (_mlFiltroRegioni.size && !_mlFiltroRegioni.has(mlRegioneCantiere(it.cantiere))) return false;
    if (_mlFiltroCantieri.size && !_mlFiltroCantieri.has(it.cantiere)) return false;
    return true;
  });
}

/* Filtro sullo stato del cantiere. Va applicato ai gruppi e solo DOPO
   mlRefreshTaskStatus: prima di quella chiamata g.stato riflette ancora i Task del
   render precedente, e filtrare lì farebbe sparire cantieri il cui stato era
   semplicemente non ancora scaricato. */
function mlApplyFiltroStato(groups) {
  if (!_mlFiltroStati.size) return groups;
  return groups.filter(g => _mlFiltroStati.has(g.stato || 'nd'));
}

/* Un marker per cantiere: più squadre/commesse sullo stesso cantiere finiscono
   nello stesso pin, perché è il cantiere il luogo fisico, non la squadra. */
function mlGroupByCantiere(items) {
  const byName = {};
  const groups = [];
  items.forEach(it => {
    const key = it.cantiere.toLowerCase().trim().replace(/\s+/g, ' ');
    if (!byName[key]) {
      byName[key] = { key, cantiere: it.cantiere, items: [], operatori: new Set(), commesse: new Set(), squadre: new Set() };
      groups.push(byName[key]);
    }
    const g = byName[key];
    g.items.push(it);
    it.operatori.forEach(o => g.operatori.add(o));
    g.commesse.add(it.commessa);
    g.squadre.add(it.squadra);
  });
  groups.forEach(g => {
    g.nOperatori = g.operatori.size;
    g.color = g.items[0].color;
    g.stato = mlStatoGruppo(g);
  });
  return groups;
}

/* Stato complessivo di un cantiere: il meno avanzato fra i Task dei suoi item.
   Se nessun item ha un sottotask (quindi nessun Task risolvibile) lo stato resta
   null -> pin grigio "stato non disponibile", mai un'ipotesi inventata. */
function mlStatoGruppo(g) {
  const cats = [];
  g.items.forEach(it => {
    mlTasksOf(it).forEach(t => { if (t.statusCategory) cats.push(t.statusCategory); });
  });
  if (!cats.length) return null;
  if (cats.includes('indeterminate')) return 'indeterminate';
  if (cats.includes('new')) return 'new';
  return 'done';
}

/* Task Jira (deduplicati) collegati a una voce, risalendo dai suoi sottotask. */
function mlTasksOf(it) {
  const out = [];
  const seen = new Set();
  (it.subtaskKeys || []).forEach(sk => {
    const tk = _mlTaskBySubtask[sk];
    if (!tk || seen.has(tk)) return;
    seen.add(tk);
    if (_mlTasks[tk]) out.push(_mlTasks[tk]);
  });
  return out;
}

/* Coordinate utilizzabili per una chiave della rubrica luoghi, o null.
   Serve un filtro e non la lettura diretta di _geoCache perché
   _geoCacheSaveSingle(key, null) salva su Supabase una riga SENTINELLA
   lat 0 / lng 0 / label "[non trovato]": in memoria il valore è null, ma dopo un
   refresh _geoCacheLoad() la rilegge come oggetto valido. Senza questo controllo
   un cantiere non geocodificabile verrebbe disegnato al largo dell'Africa (0,0) e
   sparirebbe dal conteggio "Non localizzati" invece di essere segnalato. */
/* Cantiere la cui geocodifica non è ancora avvenuta: rubrica non ancora caricata
   da Supabase, oppure nome mai cercato. Un nome la cui ricerca è fallita per
   errore di rete (geocodifica() in quel caso non scrive nulla in _geoCache) non
   conta come in attesa, o la colonna Regione resterebbe "in caricamento" per sempre. */
function mlGeoPending(key) {
  if (!_mlGeoCacheReady) return true;
  return !(key in _geoCache) && !_mlGeoFailed.has(key);
}

function mlGeo(key) {
  const g = _geoCache[key];
  if (!g) return null;
  if (g.label === '[non trovato]') return null;
  if (!g.lat && !g.lng) return null;
  return g;
}

/* ----- Cache persistenti (localStorage) ----- */

function mlJiraCacheLoad() {
  try {
    const raw = localStorage.getItem(ML_JIRA_CACHE_KEY);
    if (!raw) return;
    const c = JSON.parse(raw);
    if (!c || !c.savedAt || (Date.now() - c.savedAt) > ML_JIRA_CACHE_TTL_MS) return;
    if (c.bySubtask) Object.assign(_mlTaskBySubtask, c.bySubtask);
    if (c.tasks) Object.assign(_mlTasks, c.tasks);
  } catch (_) { /* cache illeggibile: si riparte da Jira */ }
}

let _mlJiraCacheTimer = null;
function mlJiraCacheSave() {
  clearTimeout(_mlJiraCacheTimer);
  _mlJiraCacheTimer = setTimeout(() => {
    try {
      const keys = Object.keys(_mlTasks);
      let tasks = _mlTasks;
      if (keys.length > ML_JIRA_CACHE_MAX_TASKS) {
        tasks = {};
        keys.slice(-ML_JIRA_CACHE_MAX_TASKS).forEach(k => { tasks[k] = _mlTasks[k]; });
      }
      localStorage.setItem(ML_JIRA_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), bySubtask: _mlTaskBySubtask, tasks }));
    } catch (_) { /* quota piena: è un acceleratore, non un dato da preservare */ }
  }, 800);
}

/* ----- Caricamento dati esterni ----- */

/* Ore/km reali della settimana mostrata. Query dedicata e non riuso di _cpData,
   che è legato alla settimana del Controllo Produzione (pwAnno/pwWeek) e verrebbe
   sovrascritto navigando qui. */
let _mlCpDi = '';                         // "anno|week" di _mlCp

async function mlLoadProduzione() {
  if (!_sbClient || !_sbUser) return;
  if (_mlDay === ML_ALL) { await mlLoadProduzioneStorico(); return; }
  if (_mlDay === ML_RANGE) { await mlLoadProduzioneRange(); return; }
  // Settimana fissata all'inizio e risultato scritto solo se è ancora quella mostrata: con
  // due render sovrapposti (v18.321.0) la risposta di una settimana lasciata arriverebbe dopo.
  const anno = _mlAnno, week = _mlWeek;
  // Un'altra settimana in memoria: si svuota subito, i suoi numeri non valgono per questa.
  if (_mlCpDi !== anno + '|' + week) { _mlCp = {}; _mlCpDi = ''; }
  const cp = {};
  try {
    const { data, error } = await _sbClient
      .from('controllo_produzione')
      .select('commessa,squadra,operatore,giorno,cantiere,ore_jira,ore_report,km_cad,verificato')
      .eq('anno', anno)
      .eq('week', week);
    if (error) throw error;
    (data || []).forEach(r => {
      cp[r.commessa + '|||' + r.squadra + '|||' + r.operatore + '|||' + r.giorno] = r;
    });
  } catch (e) {
    console.error('mlLoadProduzione error:', e);
  }
  if (anno === _mlAnno && week === _mlWeek) { _mlCp = cp; _mlCpDi = anno + '|' + week; }
}

/* Vista storico: ore/km cumulati per commessa+squadra+cantiere su TUTTE le
   settimane. Va paginato a mano — PostgREST tronca a 1000 righe per risposta e
   controllo_produzione ha una riga per operatore/giorno, quindi le supera presto.
   Scaricato una volta per sessione (_mlCpAllLoaded): è un dato storico, che cambia
   solo per la settimana in corso, già coperta dalla vista settimana. */
async function mlLoadProduzioneStorico() {
  if (_mlCpAllLoaded) return;
  // Cache su localStorage: senza, ogni refresh della pagina rifà fino a 30 query
  // paginate prima di poter disegnare la vista storico.
  try {
    const raw = localStorage.getItem(ML_CP_CACHE_KEY);
    if (raw) {
      const c = JSON.parse(raw);
      if (c && c.savedAt && (Date.now() - c.savedAt) < ML_CP_CACHE_TTL_MS && c.agg) {
        _mlCpCantiere = c.agg;
        _mlCpAllLoaded = true;
        return;
      }
    }
  } catch (_) { /* cache illeggibile: si scarica da Supabase */ }

  const PAGE = 1000;
  const MAX_PAGES = 30;
  const agg = {};
  try {
    for (let p = 0; p < MAX_PAGES; p++) {
      const { data, error } = await _sbClient
        .from('controllo_produzione')
        .select('commessa,squadra,cantiere,ore_jira,km_cad')
        .range(p * PAGE, p * PAGE + PAGE - 1);
      if (error) throw error;
      const rows = data || [];
      rows.forEach(r => {
        if (!r.cantiere) return;
        const k = r.commessa + '|||' + r.squadra + '|||' + r.cantiere;
        if (!agg[k]) agg[k] = { ore: 0, km: 0 };
        if (r.ore_jira != null) agg[k].ore += Number(r.ore_jira) || 0;
        if (r.km_cad != null) agg[k].km += Number(r.km_cad) || 0;
      });
      if (rows.length < PAGE) break;
    }
    _mlCpCantiere = agg;
    _mlCpAllLoaded = true;
    try { localStorage.setItem(ML_CP_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), agg })); } catch (_) {}
  } catch (e) {
    console.error('mlLoadProduzioneStorico error:', e);
  }
}

/* Vista intervallo: ore/km per commessa+squadra+cantiere dei soli giorni
   dell'intervallo. Si scaricano le settimane toccate (anno per anno, week fra gli
   estremi) e si scartano lato client i giorni fuori dall'intervallo. Paginato come
   lo storico, per lo stesso tetto di 1000 righe di PostgREST. */
let _mlCpRange = {};
let _mlCpRangeKey = null;

async function mlLoadProduzioneRange() {
  const key = mlScopeKey(ML_RANGE);
  const perAnno = {};
  mlRangeWeeks().forEach(({ anno, week }) => {
    if (!perAnno[anno]) perAnno[anno] = { w0: week, w1: week };
    perAnno[anno].w0 = Math.min(perAnno[anno].w0, week);
    perAnno[anno].w1 = Math.max(perAnno[anno].w1, week);
  });
  const PAGE = 1000;
  const MAX_PAGES = 30;
  const agg = {};
  const giorniOk = {};                  // "anno|week" -> Set di giorni nell'intervallo
  try {
    for (const anno of Object.keys(perAnno)) {
      const { w0, w1 } = perAnno[anno];
      for (let p = 0; p < MAX_PAGES; p++) {
        const { data, error } = await _sbClient
          .from('controllo_produzione')
          .select('commessa,squadra,cantiere,anno,week,giorno,ore_jira,km_cad')
          .eq('anno', Number(anno))
          .gte('week', w0)
          .lte('week', w1)
          .range(p * PAGE, p * PAGE + PAGE - 1);
        if (error) throw error;
        const rows = data || [];
        rows.forEach(r => {
          if (!r.cantiere) return;
          const wk = r.anno + '|' + r.week;
          if (!giorniOk[wk]) giorniOk[wk] = new Set(mlRangeDaysOfWeek(r.anno, r.week));
          if (!giorniOk[wk].has(Number(r.giorno))) return;
          const k = r.commessa + '|||' + r.squadra + '|||' + r.cantiere;
          if (!agg[k]) agg[k] = { ore: 0, km: 0 };
          if (r.ore_jira != null) agg[k].ore += Number(r.ore_jira) || 0;
          if (r.km_cad != null) agg[k].km += Number(r.km_cad) || 0;
        });
        if (rows.length < PAGE) break;
      }
    }
    _mlCpRange = agg;
    _mlCpRangeKey = key;
  } catch (e) {
    console.error('mlLoadProduzioneRange error:', e);
  }
}

/* Stato dei Task Jira dei cantieri visibili. Parte dalle chiavi dei sottotask
   (pwJiraSubtaskMappa) e lascia alla Edge Function il salto sottotask->Task
   (campo "parent"): è l'unico legame certo cantiere->Task, vedi il commento in
   supabase/functions/jira-task-status/index.ts. */
async function mlRefreshTaskStatus(items, force) {
  if (!_sbClient || !_sbUser) return;
  // Una lettura di un render precedente ancora in corso: si aspetta che finisca (le sue
  // risposte finiscono nelle cache) e poi si chiede quel che serve a questo render.
  while (_mlJiraInCorso) { try { await _mlJiraInCorso; } catch (_) {} }
  const keys = [...new Set(items.flatMap(it => it.subtaskKeys || []))];
  if (!keys.length) { mlSetJiraStatus('Nessun sottotask Jira nei cantieri visibili.'); return; }

  // Vista storico: si riempiono solo i buchi. Rileggere ad ogni giro le migliaia di
  // sottotask di tutto lo storico significherebbe decine di chiamate a Jira per un
  // dato che, per le settimane passate, non cambia più. Nella vista giorno/settimana
  // l'insieme è piccolo e conviene rileggerlo sempre, per cogliere i cambi di stato.
  // Un intervallo lungo si comporta come lo storico; uno breve come la settimana.
  const soloBuchi = _mlDay === ML_ALL || (_mlDay === ML_RANGE && mlRangeDays() > 14);
  const daChiedere = (soloBuchi && !force) ? keys.filter(k => !(k in _mlTaskBySubtask)) : keys;
  if (!daChiedere.length) { mlSetJiraStatus('Stato Jira già aggiornato per lo storico.'); return; }

  mlSetJiraStatus('⏳ Aggiornamento stato Jira…');
  _mlJiraInCorso = mlFetchTaskStatus(daChiedere);
  try {
    const completo = await _mlJiraInCorso;
    const ora = new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    mlSetJiraStatus(completo
      ? 'Jira aggiornato alle ' + ora
      : '⚠ Troppi sottotask: stato parziale (' + ora + ')');
  } catch (e) {
    console.error('mlRefreshTaskStatus error:', e);
    mlSetJiraStatus('⚠ Jira non raggiungibile');
  } finally {
    _mlJiraInCorso = null;
  }
}

/* Riempie SOLO i buchi: chiavi di cui non si conosce ancora il Task padre. Usata
   quando si apre una commessa nel drawer, che porta con sé i sottotask di tutte le
   sue settimane — comprese quelle mai visitate, che altrimenti resterebbero
   "Stato n/d" pur avendo un Task Jira con uno stato ben definito. */
async function mlEnsureTaskStatus(keys) {
  if (!_sbClient || !_sbUser) return true;
  const mancanti = [...new Set(keys)].filter(k => k && !(k in _mlTaskBySubtask));
  if (!mancanti.length) return true;
  try {
    return await mlFetchTaskStatus(mancanti);
  } catch (e) {
    console.error('mlEnsureTaskStatus error:', e);
    return false;
  }
}

/* Scarica gli stati a blocchi da ML_JIRA_CHUNK chiavi e li FONDE nelle cache
   (mai sostituirle: vedi il commento su _mlTaskBySubtask).
   Ritorna false se ha dovuto troncare per il tetto sul numero di blocchi. */
async function mlFetchTaskStatus(keys) {
  const chunks = [];
  for (let i = 0; i < keys.length; i += ML_JIRA_CHUNK) chunks.push(keys.slice(i, i + ML_JIRA_CHUNK));
  let completo = true;
  if (chunks.length > ML_JIRA_MAX_CHUNKS) { chunks.length = ML_JIRA_MAX_CHUNKS; completo = false; }

  for (const c of chunks) {
    const { data, error } = await _sbClient.functions.invoke('jira-task-status', { body: { subtaskKeys: c } });
    if (error) throw new Error(await _cpEdgeErr(error, 'jira-task-status'));
    if (data && data.error) throw new Error(data.error);
    Object.assign(_mlTaskBySubtask, (data && data.bySubtask) || {});
    Object.assign(_mlTasks, (data && data.tasks) || {});
  }
  mlJiraCacheSave();
  return completo;
}

function mlSetJiraStatus(txt) {
  const el = document.getElementById('ml-jira-status');
  if (el) el.textContent = txt;
}

/* Meteo dei cantieri della settimana mostrata. Stessa logica di pwRefreshMeteoWeek()
   ma sulla settimana della Mappa: geocodifica e cache meteo sono le stesse strutture
   condivise, quindi il lavoro fatto da una vista vale anche per l'altra. */
async function mlRefreshMeteo(groups) {
  // In vista storico il meteo non ha significato (cantieri di settimane diverse,
  // molte già passate e fuori dall'orizzonte di previsione): si salta del tutto.
  // Stesso discorso per l'intervallo: nessuna data singola a cui riferire il meteo.
  if (_mlDay === ML_ALL || _mlDay === ML_RANGE) return;
  const days = mlDates();
  const startISO = days[0].toISOString().slice(0, 10);
  const endISO = days[5].toISOString().slice(0, 10);

  // Giorno passato selezionato: meteo osservato (meteo-storico.js). Si attende solo la
  // lettura da Supabase; l'eventuale recupero dall'archivio gira in coda e, se aggiunge
  // qualcosa, ridisegna — così un giorno mai recuperato non blocca il disegno dei pin.
  const dayISO = mlDateISO(_mlDay);
  if (dayISO && dayISO < meteoTodayISO()) {
    await msLoadRange(dayISO, dayISO, { hourly: true });
    const anno = _mlAnno, week = _mlWeek, day = _mlDay;
    const pairs = groups.map(g => ({ cantiere: g.cantiere, dateISO: dayISO }));
    msRun(() => msEnsurePast(pairs)).then(changed => {
      if (changed && mlIsActive() && _mlAnno === anno && _mlWeek === week && _mlDay === day) {
        mlRender({ reloadJira: false, reloadProduzione: false, keepView: true });
      }
    });
    return;
  }

  const todayISO = new Date().toISOString().slice(0, 10);
  const maxDate = new Date(); maxDate.setUTCDate(maxDate.getUTCDate() + METEO_MAX_FORECAST_DAYS);
  const maxISO = maxDate.toISOString().slice(0, 10);
  if (endISO < todayISO || startISO > maxISO) return;   // settimana fuori dall'orizzonte di previsione

  const fetchStartISO = startISO < todayISO ? todayISO : startISO;
  const fetchEndISO = endISO > maxISO ? maxISO : endISO;

  const now = Date.now();
  const seenPos = new Set();
  const coda = [];
  for (const g of groups) {
    const geo = mlGeo(g.key);
    if (!geo) continue;
    const posKey = geo.lat.toFixed(2) + ',' + geo.lng.toFixed(2);
    if (seenPos.has(posKey)) continue;
    seenPos.add(posKey);
    const cached = _meteoCache[posKey + '|' + fetchStartISO];
    const isFresh = cached && Array.isArray(cached.hourly) && cached.hourly.length && (now - cached.fetchedAt) < METEO_TTL_MS;
    if (isFresh) continue;
    coda.push(geo);
  }
  // Qualche richiesta in parallelo (v18.321.0): una alla volta, con decine di cantieri
  // da aggiornare, il meteo da solo teneva ferma la Mappa per molti secondi.
  const lavora = async () => {
    while (coda.length) {
      const geo = coda.shift();
      await pwFetchMeteoRange(geo.lat, geo.lng, fetchStartISO, fetchEndISO);
    }
  };
  await Promise.all([lavora(), lavora(), lavora(), lavora(), pcRefreshBollettino()]);
}

/* ----- Render ----- */

function mlInit() {
  if (_mlInited) return;
  _mlInited = true;
  _mlMap = L.map('ml-map', { preferCanvas: true }).setView([42.5, 12.5], 6);
  const street = mapStreetLayer().addTo(_mlMap);
  mapAddSatelliteToggle(_mlMap, street);
  _mlLayer = L.layerGroup().addTo(_mlMap);
  // Ctrl/Cmd+clic su un punto libero della mappa = tappa della catena distanze (mappa-percorso.js)
  mlPerAggancia(_mlMap);
  // Pane del radar: sopra le tile (200) e le etichette dell'Ibrida (250), sotto i pin (600).
  _mlMap.createPane('mlRadar').style.zIndex = 350;
  _mlMap.getPane('mlRadar').style.pointerEvents = 'none';
  let radarOn = false;
  try { radarOn = localStorage.getItem('ml_radar_on') === '1'; } catch (e) {}
  if (radarOn) mlRadarToggle(true);
  mlAltezzaAggancia();   // mappa a finestra + Leaflet rimisurato a ogni cambio (mappa-cerca.js)
  setTimeout(() => _mlMap.invalidateSize(), 200);
}

/* ----- Meteo live (Windy) -----
   Embed ufficiale di Windy (embed.windy.com) centrato sulla zona inquadrata.
   Nessuna chiave API; a Windy arrivano solo centro e zoom della vista.
   «Cantieri sopra il meteo» (default, v18.292.0): l'iframe sta SOTTO la mappa
   Leaflet, resa trasparente e senza tile, così i pin restano visibili e cliccabili.
   L'embed non comunica la sua vista, quindi è la mappa a guidare: a parità di
   centro e zoom intero l'embed coincide pixel per pixel con Leaflet (verificato su
   Milano/Torino a zoom 7). Ogni caricamento di Windy riparte da zero (schermata
   di attesa, animazione, ora), quindi va evitato (v18.293.0): l'iframe carica
   un'area più grande della vista (ML_WINDY_MARGINE per lato) e durante pan/zoom
   viene solo traslato/scalato con un transform; si ricarica a mappa ferma e solo
   se cambiano zoom, livello o dimensioni o se il bordo caricato entra in vista
   (_mlWindyServeRicarica). Il nuovo embed entra trasparente sopra il vecchio e
   compare in dissolvenza quando è disegnato. Con i margini logo, timeline e
   legenda di Windy restano fuori vista: si vede l'ora attuale (l'embed non
   accetta un'ora di partenza: `calendar` è ignorato sia da embed.html sia da
   embed2.html, verificato). La legenda la ridisegniamo noi (ML_WINDY_LEGENDE,
   #ml-windy-leg, v18.306.0).
   Zoom limitato a 3..11 (quelli dell'embed) finché Windy è aperto.
   Spento: Windy sopra la mappa, a misura e interattivo (timeline, clic per la
   previsione), senza cantieri. Livello e preferenza in localStorage per browser. */
const ML_WINDY_LIVELLI = [
  { v: 'rain', l: '🌧 Pioggia' },
  { v: 'wind', l: '💨 Vento' },
  { v: 'temp', l: '🌡 Temperatura' },
  { v: 'clouds', l: '☁️ Nuvole' },
  { v: 'snowAccu', l: '❄️ Neve' },
  { v: 'thunder', l: '⚡ Temporali' },
];
// Legende dei livelli, copiate dall'embed (#legend-mobile, letto il 20/11/2026 con
// rain mm, wind km/h, temp °C): prima etichetta = unità, una cella uguale per
// etichetta, sfondo = il gradiente di Windy. Mostrate solo con i cantieri sopra,
// dove quella di Windy resta fuori vista. Se Windy cambia scala vanno riallineate.
const ML_WINDY_LEGENDE = {
  rain: { e: 'mm,1.5,2,3,7,10,20,30', c: '#3b7ca2,#3b7ca2,#3b7ca2,#3b7ca2,#3b7ea2,#3b80a2,#3a85a2,#3a89a2,#3a99a2,#32a66f,#4aa439,#81a23b,#a2a23b,#a23c3b,#ab366b,#a43a9a,#a43a9a' },
  wind: { e: 'km/h,0,10,20,35,55,70,100', c: '#6271b8,#6271b8,#6271b8,#6271b8,#3d6ea3,#4a94aa,#4a9294,#4d8e7c,#4ca44c,#67a436,#a28740,#a26d5c,#8d3f5c,#974b91,#5f64a0,#5b88a1,#5b88a1' },
  temp: { e: '°C,-20,-10,0,10,20,30,40', c: '#9589d3,#9589d3,#9589d3,#9589d3,#96d1d8,#81ccc5,#67b4ba,#5f8fc5,#508c3e,#79921c,#aba10e,#dfb106,#f39606,#ec5f15,#be4112,#8a2b0a,#8a2b0a' },
  clouds: { e: 'mm,1.5,2,3,7,10,20,30', c: '#417daa,#417daa,#417daa,#417daa,#3e94ab,#3ea9ac,#3eacac,#3eacac,#3eacac,#37a689,#44913d,#799c3c,#aaab3e,#aa403e,#b43972,#af3ca1,#af3ca1' },
  snowAccu: { e: 'cm,2,5,10,50,1m,3m', c: '#465397,#465397,#465397,#465397,#4361a0,#4071a4,#3e8ba6,#41a3a7,#5f9a38,#a8a941,#ab863e,#ac5f3e,#ae3e56,#b13c74,#b13c74' },
  thunder: { e: 'l/km²,0,.025,.1,1,10,20', c: '#898989,#898989,#898989,#898989,#898989,#89b529,#add100,#d6da00,#eb9d00,#f26000,#9b0a21,#c72d93,#de65ff,#de65ff,#de65ff' },
};
const ML_WINDY_ZOOM_MIN = 3;
const ML_WINDY_ZOOM_MAX = 11;
// Margine caricato oltre la parte visibile, per lato: un quarto di vista (iframe
// ≈ 2,25 volte l'area visibile; con metà vista, v18.293.0, era ≈ 4 volte e
// l'animazione di Windy pesava troppo), almeno quanto basta a spingere fuori vista
// logo e timeline di Windy, al massimo ML_WINDY_MARGINE_MAX.
const ML_WINDY_MARGINE = 0.25;
const ML_WINDY_MARGINE_MIN = 100;
const ML_WINDY_MARGINE_MAX = 500;
// In alto (logo, selettore, +/−) e in basso (timeline, legenda) Windy disegna i
// suoi comandi su ~90 px: in verticale si aggiungono al margine e non contano
// come zona coperta, così non spuntano dentro la vista durante uno spostamento.
const ML_WINDY_COMANDI = 100;
const ML_WINDY_BORDO = 16;          // px di margine che devono restare oltre il bordo visibile
// Attesa a mappa ferma prima di ricaricare: più spostamenti o clic di zoom di
// seguito fanno una sola ricarica, alla fine.
const ML_WINDY_RICARICA_MS = 1000;
const ML_WINDY_SCAMBIO_MS = 1500;   // dopo il load, tempo per disegnare il livello meteo
const ML_WINDY_SCAMBIO_MAX_MS = 7000; // scambio comunque, anche senza load
const ML_WINDY_DISSOLVENZA_MS = 400;
const _mlWindy = { aperto: false, cantieri: true, zoomPrima: null, timer: null, eventi: false, gen: 0 };

function _mlWindyLivello() {
  let v = '';
  try { v = localStorage.getItem('ml_windy_livello') || ''; } catch (e) {}
  return ML_WINDY_LIVELLI.some(x => x.v === v) ? v : 'rain';
}

function _mlWindyCantieriPref() {
  try { return localStorage.getItem('ml_windy_cantieri') !== '0'; } catch (e) { return true; }
}

function _mlWindyUrl(livello, c, z) {
  const p = {
    type: 'map', location: 'coordinates', metricRain: 'mm', metricTemp: '°C', metricWind: 'km/h',
    zoom: z, overlay: livello, product: 'ecmwf', level: 'surface',
    lat: c.lat.toFixed(4), lon: c.lng.toFixed(4),
  };
  return 'https://embed.windy.com/embed.html?' +
    Object.keys(p).map(k => k + '=' + encodeURIComponent(p[k])).join('&');
}

function _mlWindyZoom() {
  return Math.max(ML_WINDY_ZOOM_MIN, Math.min(ML_WINDY_ZOOM_MAX, Math.round(_mlMap.getZoom())));
}

// Dimensioni del riquadro visibile e margini da caricare oltre (nessuno con
// Windy interattivo: lì devono vedersi i suoi comandi).
function _mlWindyGeometria(box) {
  const w = box.clientWidth, h = box.clientHeight;
  if (!_mlWindy.cantieri) return { w, h, mx: 0, my: 0 };
  const m = d => Math.max(ML_WINDY_MARGINE_MIN, Math.min(ML_WINDY_MARGINE_MAX, Math.round(d * ML_WINDY_MARGINE)));
  return { w, h, mx: m(w), my: m(h) + ML_WINDY_COMANDI };
}

// Iframe davanti (quello che si vede): l'ultimo con la classe ml-windy-vis.
function _mlWindyVisibile(box) {
  const vis = box.querySelectorAll('iframe.ml-windy-vis');
  return vis.length ? vis[vis.length - 1] : null;
}

// Porta ogni iframe a coincidere con la vista della mappa (o con quella di arrivo
// di un'animazione di zoom: centro/zoom passati da 'zoomanim'). Il centro
// dell'iframe è il centro del riquadro (margini uguali sui due lati).
function _mlWindyAllinea(centro, zoom, anima) {
  const box = document.getElementById('ml-windy');
  if (!box || !_mlWindy.aperto || !_mlMap) return;
  const c0 = centro || _mlMap.getCenter();
  const z0 = zoom != null ? zoom : _mlMap.getZoom();
  const meta = _mlMap.getSize().divideBy(2);
  const cf = L.point(box.clientWidth / 2, box.clientHeight / 2);
  const tr = 'opacity ' + ML_WINDY_DISSOLVENZA_MS + 'ms ease';
  box.querySelectorAll('iframe').forEach(f => {
    const v = f._mlVista;
    if (!v) return;
    if (!_mlWindy.cantieri) { f.style.transition = tr; f.style.transform = ''; return; }
    const p = _mlMap.project(v.c, z0).subtract(_mlMap.project(c0, z0)).add(meta);
    const s = Math.pow(2, z0 - v.z);
    f.style.transition = tr + (anima ? ', transform .25s cubic-bezier(0,0,0.25,1)' : '');
    f.style.transform = 'translate(' + (p.x - cf.x).toFixed(1) + 'px,' + (p.y - cf.y).toFixed(1) + 'px) scale(' + s + ')';
  });
}

// Serve un nuovo embed? Solo se cambiano livello, dimensioni o zoom, o se lo
// spostamento ha portato il bordo della parte caricata dentro la vista. I pan
// entro il margine restano un semplice transform: Windy non si ricarica.
function _mlWindyServeRicarica(box, vis, liv) {
  if (!vis || !vis._mlVista || vis._mlLiv !== liv) return true;
  const g = _mlWindyGeometria(box);
  const vg = vis._mlGeo;
  if (vg.w !== g.w || vg.h !== g.h || vg.mx !== g.mx || vg.my !== g.my) return true;
  if (_mlMap.getZoom() !== vis._mlVista.z) return true;
  if (!_mlWindy.cantieri) return false;
  const p = _mlMap.latLngToContainerPoint(vis._mlVista.c);
  return Math.abs(p.x - g.w / 2) > g.mx - ML_WINDY_BORDO ||
    Math.abs(p.y - g.h / 2) > g.my - ML_WINDY_COMANDI - ML_WINDY_BORDO;
}

function _mlWindyCarica(forza) {
  const box = document.getElementById('ml-windy');
  if (!box || !_mlWindy.aperto || !_mlMap) return;
  const liv = _mlWindyLivello();
  const vis = _mlWindyVisibile(box);
  if (!forza && !_mlWindyServeRicarica(box, vis, liv)) return;
  // Caricamenti ancora in corso: già superati da questo.
  box.querySelectorAll('iframe:not(.ml-windy-vis)').forEach(f => f.remove());
  const g = _mlWindyGeometria(box);
  const v = { c: _mlMap.containerPointToLatLng(L.point(g.w / 2, g.h / 2)), z: _mlWindyZoom() };
  const gen = ++_mlWindy.gen;
  const fr = document.createElement('iframe');
  fr.className = 'ml-windy-frame';
  fr.title = 'Mappa meteo Windy';
  fr.referrerPolicy = 'no-referrer';
  fr.style.left = (-g.mx) + 'px';
  fr.style.top = (-g.my) + 'px';
  fr.style.width = (g.w + 2 * g.mx) + 'px';
  fr.style.height = (g.h + 2 * g.my) + 'px';
  fr._mlVista = v;
  fr._mlGeo = g;
  fr._mlLiv = liv;
  fr._mlGen = gen;
  // Il nuovo entra davanti ma trasparente; a disegno avvenuto compare in
  // dissolvenza e il vecchio, rimasto visibile fino ad allora, viene tolto.
  const mostra = () => {
    if (!fr.isConnected || gen !== _mlWindy.gen || fr.classList.contains('ml-windy-vis')) return;
    box.querySelectorAll('iframe.ml-windy-vis').forEach(f => f.classList.remove('ml-windy-vis'));
    fr.classList.add('ml-windy-vis');
    fr.style.opacity = '1';
    setTimeout(() => {
      box.querySelectorAll('iframe').forEach(f => {
        if (f !== fr && !f.classList.contains('ml-windy-vis') && f._mlGen < gen) f.remove();
      });
    }, ML_WINDY_DISSOLVENZA_MS + 50);
  };
  if (vis) {
    fr.style.opacity = '0';
    fr.onload = () => setTimeout(mostra, ML_WINDY_SCAMBIO_MS);
    setTimeout(mostra, ML_WINDY_SCAMBIO_MAX_MS);
  } else {
    fr.classList.add('ml-windy-vis');   // niente da tenere a schermo: subito visibile
  }
  fr.src = _mlWindyUrl(liv, v.c, v.z);
  box.appendChild(fr);
  _mlWindyAllinea();
}

function _mlWindyProgramma() {
  if (!_mlWindy.aperto) return;
  clearTimeout(_mlWindy.timer);
  _mlWindy.timer = setTimeout(() => _mlWindyCarica(), ML_WINDY_RICARICA_MS);
}

function _mlWindyAgganciaEventi() {
  if (_mlWindy.eventi || !_mlMap) return;
  _mlWindy.eventi = true;
  _mlMap.on('move', () => { if (_mlWindy.aperto && _mlWindy.cantieri) _mlWindyAllinea(); });
  _mlMap.on('zoomanim', e => { if (_mlWindy.aperto && _mlWindy.cantieri) _mlWindyAllinea(e.center, e.zoom, true); });
  _mlMap.on('moveend resize', _mlWindyProgramma);
}

function _mlWindyRenderLivelli() {
  const el = document.getElementById('ml-windy-layers');
  if (!el) return;
  const cur = _mlWindyLivello();
  el.innerHTML = ML_WINDY_LIVELLI.map(x =>
    '<button class="' + (x.v === cur ? 'active' : '') + '" data-v="' + esc(x.v) + '">' + esc(x.l) + '</button>').join('');
  el.querySelectorAll('button').forEach(b => {
    b.onclick = () => {
      try { localStorage.setItem('ml_windy_livello', b.dataset.v); } catch (e) {}
      _mlWindyRenderLivelli();
      _mlWindyRenderLegenda();
      _mlWindyCarica(true);
    };
  });
}

// Legenda del livello scelto, solo con i cantieri sopra il meteo (senza spunta
// Windy è a misura e mostra la sua).
function _mlWindyRenderLegenda() {
  const el = document.getElementById('ml-windy-leg');
  if (!el) return;
  const leg = ML_WINDY_LEGENDE[_mlWindyLivello()];
  const vis = _mlWindy.aperto && _mlWindy.cantieri && !!leg;
  el.classList.toggle('hidden', !vis);
  if (!vis) return;
  el.style.background = 'linear-gradient(to right, ' + leg.c.split(',').join(', ') + ')';
  el.innerHTML = leg.e.split(',').map(t => '<span>' + esc(t) + '</span>').join('');
}

function _mlWindyApplicaModo() {
  const wrap = document.getElementById('ml-windy') && document.getElementById('ml-windy').parentElement;
  if (wrap) wrap.classList.toggle('ml-windy-libero', _mlWindy.aperto && !_mlWindy.cantieri);
  const cb = document.getElementById('ml-windy-pin');
  if (cb) cb.checked = _mlWindy.cantieri;
  _mlWindyRenderLegenda();
}

function mlWindyCantieri(on) {
  _mlWindy.cantieri = !!on;
  try { localStorage.setItem('ml_windy_cantieri', on ? '1' : '0'); } catch (e) {}
  _mlWindyApplicaModo();
  // Cambiano i margini (nessuno con Windy interattivo) e, da spento, l'utente può
  // aver mosso Windy: si riparte con un embed nuovo sulla vista della mappa.
  const box = document.getElementById('ml-windy');
  if (box) box.innerHTML = '';
  _mlWindyCarica(true);
}

/* ----- Radar pioggia (RainViewer) -----
   Livello trasparente sopra la mappa dei cantieri: mosaico dei radar meteo con la
   pioggia OSSERVATA nelle ultime ~2 ore a passi di 10 minuti (nessuna previsione:
   l'API pubblica gratuita non dà più il nowcast). Nessuna chiave API. Le tile
   esistono solo fino allo zoom 7 (oltre, RainViewer risponde con un'immagine
   «Zoom Level Not Supported»): maxNativeZoom 7 fa ingrandire a Leaflet le tile del 7.
   Elenco dei fotogrammi riletto ogni 10 minuti, solo con lo screen aperto e la
   scheda visibile. Acceso/spento resta in localStorage per questo browser. */
const ML_RADAR_API = 'https://api.rainviewer.com/public/weather-maps.json';
const ML_RADAR_OPACITA = 0.65;
const _mlRadar = { on: false, host: '', frames: [], idx: -1, layers: {}, play: null, refresh: null, letto: 0 };

function _mlRadarLayer(f) {
  if (!_mlRadar.layers[f.path]) {
    _mlRadar.layers[f.path] = L.tileLayer(_mlRadar.host + f.path + '/256/{z}/{x}/{y}/2/1_1.png', {
      pane: 'mlRadar', opacity: 0, maxNativeZoom: 7, maxZoom: 19, tileSize: 256,
      attribution: 'Radar &copy; <a href="https://www.rainviewer.com/" target="_blank">RainViewer</a>',
    }).addTo(_mlMap);
  }
  return _mlRadar.layers[f.path];
}

function _mlRadarMostra(i) {
  const fr = _mlRadar.frames;
  if (!fr.length) return;
  i = ((i % fr.length) + fr.length) % fr.length;
  const prima = fr[_mlRadar.idx];
  _mlRadarLayer(fr[i]).setOpacity(ML_RADAR_OPACITA);
  if (prima && prima.path !== fr[i].path && _mlRadar.layers[prima.path]) _mlRadar.layers[prima.path].setOpacity(0);
  _mlRadar.idx = i;
  if (_mlRadar.play) _mlRadarLayer(fr[(i + 1) % fr.length]); // precarica il prossimo
  const el = document.getElementById('ml-radar-ora');
  if (el) {
    const d = new Date(fr[i].time * 1000);
    const hh = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    el.textContent = (i === fr.length - 1 ? 'Ultimo · ' : 'Radar · ') + hh;
    el.title = d.toLocaleString('it-IT');
  }
}

async function _mlRadarCarica() {
  try {
    const r = await fetch(ML_RADAR_API, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    const frames = (j && j.radar && Array.isArray(j.radar.past)) ? j.radar.past : [];
    if (!frames.length || !j.host) throw new Error('nessun fotogramma');
    if (!_mlRadar.on) return;
    // Fotogramma mostrato prima della rilettura: se era l'ultimo si passa al nuovo ultimo.
    const cur = _mlRadar.frames[_mlRadar.idx];
    const eraUltimo = !cur || _mlRadar.idx === _mlRadar.frames.length - 1;
    // Toglie i layer dei fotogrammi usciti dalla finestra delle 2 ore.
    const vivi = new Set(frames.map(f => f.path));
    Object.keys(_mlRadar.layers).forEach(p => {
      if (!vivi.has(p)) { _mlMap.removeLayer(_mlRadar.layers[p]); delete _mlRadar.layers[p]; }
    });
    _mlRadar.host = j.host;
    _mlRadar.frames = frames;
    _mlRadar.letto = Date.now();
    const k = cur ? frames.findIndex(f => f.path === cur.path) : -1;
    _mlRadar.idx = k;
    _mlRadarMostra(eraUltimo || k < 0 ? frames.length - 1 : k);
  } catch (e) {
    const el = document.getElementById('ml-radar-ora');
    if (el) { el.textContent = 'Radar n/d'; el.title = 'RainViewer non risponde: ' + (e && e.message ? e.message : e); }
  }
}

function mlRadarToggle(forza) {
  if (!_mlMap) return;
  _mlRadar.on = typeof forza === 'boolean' ? forza : !_mlRadar.on;
  try { localStorage.setItem('ml_radar_on', _mlRadar.on ? '1' : '0'); } catch (e) {}
  const btn = document.getElementById('ml-radar-btn');
  if (btn) btn.classList.toggle('active', _mlRadar.on);
  const bar = document.getElementById('ml-radar-bar');
  if (bar) bar.classList.toggle('hidden', !_mlRadar.on);
  if (_mlRadar.on) {
    _mlRadarCarica();
    if (!_mlRadar.refresh) {
      _mlRadar.refresh = setInterval(() => {
        const scr = document.getElementById('screen-mappa');
        if (document.hidden || !scr || scr.classList.contains('hidden')) return;
        _mlRadarCarica();
      }, 10 * 60 * 1000);
    }
  } else {
    mlRadarPlay(false);
    if (_mlRadar.refresh) { clearInterval(_mlRadar.refresh); _mlRadar.refresh = null; }
    Object.keys(_mlRadar.layers).forEach(p => _mlMap.removeLayer(_mlRadar.layers[p]));
    _mlRadar.layers = {};
    _mlRadar.frames = [];
    _mlRadar.idx = -1;
  }
}

function mlRadarPlay(forza) {
  const vuole = typeof forza === 'boolean' ? forza : !_mlRadar.play;
  if (_mlRadar.play) { clearInterval(_mlRadar.play); _mlRadar.play = null; }
  if (vuole && _mlRadar.on && _mlRadar.frames.length) {
    _mlRadar.play = setInterval(() => {
      const scr = document.getElementById('screen-mappa');
      if (document.hidden || !scr || scr.classList.contains('hidden')) { mlRadarPlay(false); return; }
      _mlRadarMostra(_mlRadar.idx + 1);
    }, 700);
  }
  const b = document.getElementById('ml-radar-play');
  if (b) { b.textContent = _mlRadar.play ? '⏸' : '▶'; b.title = _mlRadar.play ? 'Ferma' : 'Anima le ultime 2 ore'; }
}

function mlRadarPasso(d) {
  mlRadarPlay(false);
  _mlRadarMostra(_mlRadar.idx + d);
}

function mlWindyToggle(forza) {
  const box = document.getElementById('ml-windy');
  const bar = document.getElementById('ml-windy-bar');
  if (!box || !bar || !_mlMap) return;
  const aperto = typeof forza === 'boolean' ? forza : !_mlWindy.aperto;
  if (aperto === _mlWindy.aperto) return;
  _mlWindy.aperto = aperto;
  _mlWindyAgganciaEventi();
  clearTimeout(_mlWindy.timer);
  if (aperto) {
    _mlWindy.cantieri = _mlWindyCantieriPref();
    _mlWindy.zoomPrima = { min: _mlMap.options.minZoom, max: _mlMap.options.maxZoom };
    _mlMap.setMinZoom(ML_WINDY_ZOOM_MIN);
    _mlMap.setMaxZoom(ML_WINDY_ZOOM_MAX);
  } else {
    box.innerHTML = '';
    _mlWindy.gen++;
    if (_mlWindy.zoomPrima) {
      _mlMap.setMinZoom(_mlWindy.zoomPrima.min);
      _mlMap.setMaxZoom(_mlWindy.zoomPrima.max);
      _mlWindy.zoomPrima = null;
    }
  }
  box.parentElement.classList.toggle('ml-windy-on', aperto);
  box.classList.toggle('hidden', !aperto);
  bar.classList.toggle('hidden', !aperto);
  _mlWindyApplicaModo();
  const btn = document.getElementById('ml-windy-btn');
  if (btn) btn.style.display = aperto ? 'none' : '';
  if (aperto) {
    _mlWindyRenderLivelli();
    _mlWindyCarica(true);
  }
}

/* Render della Mappa (v18.321.0, progressivo). Si disegna SUBITO con quel che si sa già
   (rubrica luoghi, stati Task in cache, meteo in cache), poi in sottofondo: localizzazione
   dei cantieri nuovi (a blocchi, ridisegnando dopo ognuno), produzione, stato dei Task da
   Jira e meteo in parallelo; a ogni passo concluso si ridisegna. L'avviso sulla mappa
   (mlAttesa) dice cosa si sta leggendo. Un render più recente ferma questo (vedi _mlGen). */
async function mlRender(opts) {
  if (!_mlMap) return;
  const o = opts || {};
  const gen = ++_mlGen;
  mlRenderToolbar();
  if (_mlFonte === 'prg') { await mlPrgRender(o, gen); return; }
  if (_mlFonte === 'dom') { await mlDomRender(o, gen); return; }   // mappa-domicili.js
  const vivo = () => gen === _mlGen && _mlFonte === 'jira' && mlIsActive();
  mlRenderDays();

  // All'apertura dell'app la rubrica luoghi si sta ancora scaricando da Supabase: senza
  // attenderla ogni cantiere risulterebbe non localizzato e verrebbe ricercato di nuovo.
  if (!_mlGeoCacheReady) {
    if (_mlLayer) _mlLayer.clearLayers();
    mlAttesa(gen, 'carico la rubrica dei luoghi…');
    await mlGeoAttendiRubrica();
    if (!vivo()) return;
  }
  mlDisegnaJira(o.keepView === true);

  const passi = {};
  const avviso = () => {
    if (!vivo()) return;
    const t = Object.keys(passi).map(k => passi[k]).filter(Boolean);
    mlAttesa(gen, t.length ? t.join(' · ') + '…' : null);
  };
  const passo = (k, testo, promessa) => {
    passi[k] = testo;
    avviso();
    return Promise.resolve(promessa)
      .catch(e => console.error('mlRender ' + k + ':', e))
      .then(() => { passi[k] = ''; avviso(); });
  };
  try {
    // Produzione e Jira non dipendono dalle posizioni: partono subito, in parallelo.
    const prod = o.reloadProduzione !== false ? passo('prod', 'leggo la produzione', mlLoadProduzione()) : null;
    const jira = o.reloadJira !== false
      ? passo('jira', 'leggo lo stato dei Task da Jira',
        mlRefreshTaskStatus(mlApplyFilters(mlBuildItemsCached(_mlDay)), o.forceJira === true))
      : null;

    // Localizzazione: TUTTI i cantieri dello scope, non solo i filtrati (con un filtro Regione
    // un cantiere mai localizzato resterebbe fuori per sempre). A blocchi, ridisegnando dopo
    // ognuno: le regioni e i pin dipendono da questa geocodifica.
    for (;;) {
      const gruppi = mlGroupByCantiere(mlBuildItemsCached(_mlDay)).filter(g => mlGeoPending(g.key));
      if (!gruppi.length) break;
      passi.geo = 'localizzo ' + gruppi.length + (gruppi.length === 1 ? ' cantiere' : ' cantieri');
      avviso();
      await mlGeocodificaGruppi(gruppi, vivo);
      if (!vivo()) return;
      mlDisegnaJira(true);
    }
    passi.geo = '';

    const meteo = passo('meteo', 'leggo il meteo', mlRefreshMeteo(_mlGroups));
    if (jira) {
      await jira;
      if (!vivo()) return;
      mlDisegnaJira(true);
    }
    await Promise.all([prod, meteo]);
    if (!vivo()) return;
    mlDisegnaJira(true);
  } finally {
    if (gen === _mlGen) mlAttesa(gen, null);
  }
}

/* Disegno della vista «Griglia e Jira» senza nessuna attesa di rete: voci, filtri, stato
   dei gruppi dalle cache, pin, elenco, riepilogo e drawer aperto. */
function mlDisegnaJira(keepView) {
  // mlRenderFiltri() va PRIMA di filtrare: è lì che i filtri rimasti su voci non più
  // presenti (tipico dopo un cambio settimana) vengono scartati. Voci costruite una volta
  // sola: in vista storico la scansione tocca tutte le settimane di pwData.
  const tutti = mlBuildItemsCached(_mlDay);
  mlRenderFiltri(tutti);
  let items = mlApplyFilters(tutti);
  let groups = mlGroupByCantiere(items);
  groups.forEach(g => { g.stato = mlStatoGruppo(g); });
  // Il filtro Stato riallinea anche gli item (elenco commesse, riepilogo, pannelli KPI),
  // altrimenti i conteggi contraddirebbero la mappa.
  if (_mlFiltroStati.size) {
    groups = mlApplyFiltroStato(groups);
    items = groups.reduce((acc, g) => acc.concat(g.items), []);
  }
  _mlGroups = groups;
  _mlItems = items;
  mlDrawMarkers(groups, keepView);
  mlRenderLista(groups, items);
  mlRenderRiepilogo(groups, items);
  // Drawer aperto su un cantiere ancora visibile: ridisegnato aggiornato. Con una commessa
  // aperta _mlSelCantiere è null, così la vista commessa non viene sostituita.
  if (_mlSelCantiere) {
    const still = groups.findIndex(g => g.key === _mlSelCantiere);
    if (still >= 0) mlOpenDettaglio(still, true); else mlCloseDrawer();
  }
}

/* Avviso sulla mappa di cosa si sta leggendo: una pillola in alto che non blocca i clic
   (prima un velo bianco su tutta la mappa con scritto sempre «Localizzazione cantieri»).
   Solo il render più recente lo scrive. */
function mlAttesa(gen, testo) {
  if (gen !== _mlGen) return;
  const el = document.getElementById('ml-loading');
  if (!el) return;
  el.textContent = testo ? '⏳ ' + testo : '';
  el.style.display = testo ? 'flex' : 'none';
}

async function mlGeoAttendiRubrica() {
  if (_mlGeoCacheReady) return;
  if (!_geoCacheLoading) _geoCacheLoad();
  await _geoCacheLoading;
  _mlGeoCacheReady = true;
}

/* Geocodifica sequenziale dei luoghi non ancora in rubrica (rate-limit Nominatim), a
   blocchi di ML_GEO_MAX_PER_RENDER: ritorna quanti ne restano, che il chiamante riprende
   con un render di coda. Gruppi = { key, cantiere } (Griglia o Programmazione). */
async function mlGeocodificaGruppi(gruppi, vivo) {
  let fatti = 0;
  let resto = 0;
  for (const g of gruppi) {
    if (!mlGeoPending(g.key)) continue;
    if (fatti >= ML_GEO_MAX_PER_RENDER || (vivo && !vivo())) { resto++; continue; }
    await geocodifica(g.cantiere, [...(g.commesse || [])]);
    if (!(g.key in _geoCache)) _mlGeoFailed.add(g.key);
    await new Promise(r => setTimeout(r, 300));
    fatti++;
  }
  return resto;
}

function mlRenderToolbar() {
  const annoSel = document.getElementById('ml-anno');
  if (annoSel) annoSel.value = String(_mlAnno);
  const weekSel = document.getElementById('ml-week');
  if (weekSel) {
    const nw = weeksInYear(_mlAnno);
    weekSel.innerHTML = '';
    for (let w = 1; w <= nw; w++) {
      const opt = document.createElement('option');
      opt.value = w;
      opt.textContent = w < 10 ? '0' + w : String(w);
      if (w === _mlWeek) opt.selected = true;
      weekSel.appendChild(opt);
    }
  }
  const days = mlDates();
  const range = _mlMode === 'range';
  const r = mlRangeBounds();
  const prg = _mlFonte === 'prg';
  const dom = _mlFonte === 'dom';   // Domicilio operatori (mappa-domicili.js)
  const senzaDate = prg || dom;
  // Periodo senza date (resta solo la riga descrittiva, che nel menu ridotto è nascosta):
  // la classe fa sparire la scheda vuota col menu ridotto.
  const perBox = document.getElementById('ml-periodo');
  if (perBox) perBox.classList.toggle('ml-senza-date', senzaDate);
  // «Cerca cantiere»: viste Griglia e Jira e Programmazione (mappa-cerca.js).
  const cercaBox = document.getElementById('ml-cerca-box');
  if (cercaBox) cercaBox.style.display = dom ? 'none' : '';
  const fJ = document.getElementById('ml-fonte-jira');
  const fP = document.getElementById('ml-fonte-prg');
  const fD = document.getElementById('ml-fonte-dom');
  if (fJ) fJ.classList.toggle('active', !prg && !dom);
  if (fP) fP.classList.toggle('active', prg);
  if (fD) fD.classList.toggle('active', dom);
  if (fP) fP.style.display = mlPrgPuo() ? '' : 'none';
  if (fD) fD.style.display = mlDomPuo() ? '' : 'none';
  const fBox = document.getElementById('ml-fonte');
  if (fBox) fBox.style.display = mlPrgPuo() || mlDomPuo() ? '' : 'none';
  // Programmazione e Domicili: niente date (non sono legati a un giorno), niente Jira.
  ['ml-mode-box', 'ml-jira-status', 'ml-auto-box'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = senzaDate ? 'none' : '';
  });
  const colOp = document.getElementById('ml-col-operatori');
  if (colOp) colOp.style.display = prg ? 'none' : '';
  const colTipi = document.getElementById('ml-col-tipi');
  if (colTipi) colTipi.style.display = prg ? '' : 'none';
  // Domicili: solo Operatore e Regione.
  ['ml-col-commesse', 'ml-col-cantieri', 'ml-col-stati'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = dom ? 'none' : '';
  });
  // Programmazione e Domicili non hanno date: del blocco periodo nel menu laterale resta
  // solo la riga descrittiva (#ml-header-dates).
  const perLbl = document.querySelector('#ml-periodo .sn-periodo-lbl');
  if (perLbl) perLbl.style.display = senzaDate ? 'none' : '';
  // «Validazione SINFI»: solo Programmazione, e lì la mostra mlPrgRenderChipsValid.
  const colValid = document.getElementById('ml-col-valid');
  if (colValid && !prg) colValid.style.display = 'none';
  const hint = document.getElementById('ml-filtro-hint');
  if (hint) hint.textContent = (dom
    ? 'Un pin per comune di residenza, col numero di operatori; «≈» e bordo tratteggiato = posizione approssimata (centro della provincia o della regione).'
    : prg
    ? 'Il colore del pin è lo stato dell\'elemento nella Programmazione (legenda «Stato»); più elementi nello stesso comune = pin a spicchi.'
    : 'Il colore del pin indica solo lo stato del cantiere (legenda «Stato»).') +
    ' Ctrl+clic su più pin o su un punto qualsiasi della mappa: distanze e tempi in auto.';
  const lbl = document.getElementById('ml-header-dates');
  if (lbl) {
    lbl.textContent = dom
      ? '🏠 Domicilio operatori'
      : prg
      ? '📋 Programmazione · tutti gli elementi delle board, pianificati e non'
      : range
      ? '📆 ' + mlIsoFmt(r.from) + ' — ' + mlIsoFmt(r.to) + ' · ' + mlRangeDays() + ' giorni · ' + mlScopeWeeks(ML_RANGE).length + ' settimane pianificate'
      : _mlDay === ML_ALL
      ? '🗂 Tutto lo storico · ' + mlScopeWeeks(ML_ALL).length + ' settimane pianificate'
      : formatDate(days[0]) + ' — ' + formatDate(days[5]) + ' ' + _mlAnno;   // il numero della week è nel selettore
  }
  const auto = document.getElementById('ml-auto');
  if (auto) auto.checked = _mlAuto;

  // Selettore modalità: in "Intervallo" la navigazione per settimana e la barra
  // dei giorni spariscono, al loro posto i due selettori data.
  const mw = document.getElementById('ml-mode-week');
  const mr = document.getElementById('ml-mode-range');
  if (mw) mw.classList.toggle('active', !range);
  if (mr) mr.classList.toggle('active', range);
  const wn = document.getElementById('ml-week-nav');
  const rn = document.getElementById('ml-range-nav');
  if (wn) wn.style.display = range || senzaDate ? 'none' : 'flex';
  if (rn) rn.style.display = range && !senzaDate ? 'flex' : 'none';
  const dd = document.getElementById('ml-days');
  if (dd) dd.style.display = range || senzaDate ? 'none' : '';
  const rf = document.getElementById('ml-range-from');
  const rt = document.getElementById('ml-range-to');
  if (rf && document.activeElement !== rf) rf.value = r.from;
  if (rt && document.activeElement !== rt) rt.value = r.to;

  // In vista storico i selettori di settimana non governano più nulla: si
  // disabilitano, invece di lasciarli attivi e apparentemente senza effetto.
  const storico = _mlDay === ML_ALL;
  ['ml-prev', 'ml-next', 'ml-today', 'ml-anno', 'ml-week'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.disabled = storico;
    el.style.opacity = storico ? '.45' : '';
    el.style.pointerEvents = storico ? 'none' : '';
  });
}

function mlRenderDays() {
  const el = document.getElementById('ml-days');
  if (!el) return;
  const days = mlDates();
  const todayStr = new Date().toISOString().slice(0, 10);
  let html = days.map((d, i) => {
    const ds = d.toISOString().slice(0, 10);
    const cls = ['ml-day-btn'];
    if (i === _mlDay) cls.push('active');
    if (ds === todayStr) cls.push('is-today');
    // Due parti: col menu laterale ridotto resta solo il giorno (v18.344.0)
    return '<button class="' + cls.join(' ') + '" data-di="' + i + '" title="' + ML_DAY_SHORT[i] + ' ' + formatDate(d) + '">'
      + '<span class="ml-day-g">' + ML_DAY_SHORT[i] + '</span><span class="ml-day-d">' + formatDate(d) + '</span></button>';
  }).join('');
  html += '<button class="ml-day-btn ml-week-btn' + (_mlDay === ML_WEEK ? ' active' : '') + '" data-di="' + ML_WEEK + '" title="Tutta la settimana">'
    + '<span class="sn-seg-ico">📅</span><span class="sn-lbl">Tutta la settimana</span></button>';
  html += '<button class="ml-day-btn ml-all-btn' + (_mlDay === ML_ALL ? ' active' : '') + '" data-di="' + ML_ALL + '" title="Tutto lo storico">'
    + '<span class="sn-seg-ico">🗂</span><span class="sn-lbl">Tutto lo storico</span></button>';
  el.innerHTML = html;
  el.querySelectorAll('.ml-day-btn').forEach(b => {
    b.onclick = () => {
      const nuovo = parseInt(b.dataset.di, 10);
      const cambiaScope = (nuovo === ML_ALL) !== (_mlDay === ML_ALL);
      _mlDay = nuovo;
      // Entrando o uscendo dallo storico cambiano sia l'insieme dei cantieri sia
      // la fonte della produzione, quindi vanno ricaricati; fra giorni della stessa
      // settimana no, sarebbero query identiche.
      mlRender({ reloadJira: cambiaScope, reloadProduzione: cambiaScope, keepView: !cambiaScope });
    };
  });
}

/* Chip filtro: le opzioni derivano SEMPRE dalla settimana/giorno correnti senza
   applicare i filtri, altrimenti selezionare una commessa farebbe sparire le
   altre dall'elenco e non si potrebbe più deselezionare. */
function mlRenderFiltri(tutti) {
  // Domicili: colonne proprie (Operatore, Regione dell'operatore), mappa-domicili.js.
  if (_mlFonte === 'dom') { mlDomRenderFiltri(tutti); mlRenderFiltriAttivi(); return; }
  // Senza elementi passati (ricerca di colonna) si ricostruiscono dalla fonte mostrata:
  // in vista Programmazione le chip della Griglia sarebbero di un'altra mappa.
  const all = tutti || (_mlFonte === 'prg' ? mlPrgBuildItems() : mlBuildItemsCached(_mlDay));
  const commesse = [...new Set(all.map(i => i.commessa))].sort((a, b) => a.localeCompare(b));
  const operatori = [...new Set(all.reduce((acc, i) => acc.concat(i.operatori), []))]
    .sort((a, b) => a.localeCompare(b));
  const cantieri = [...new Set(all.map(i => i.cantiere))].sort((a, b) => a.localeCompare(b));
  // Regione dedotta dal cantiere (geocoding), non dalla commessa — vedi mlRegioneCantiere.
  // 'n/d' sempre in fondo: è un ripiego, non una regione vera, e mischiata in
  // ordine alfabetico (tra "Molise" e "Piemonte") sembrerebbe una svista.
  const regioniCantieri = cantieri.map(c => mlRegioneCantiere(c));
  const regioniInCaricamento = regioniCantieri.includes(ML_REGIONE_PENDING);
  const regioni = [...new Set(regioniCantieri.filter(r => r !== ML_REGIONE_PENDING))]
    .sort((a, b) => (a === 'n/d') - (b === 'n/d') || a.localeCompare(b));

  // Un filtro su una voce non più presente (cambio settimana) va scartato, altrimenti
  // resterebbe attivo e invisibile, filtrando via tutto senza spiegazione.
  [..._mlFiltroCommesse].forEach(c => { if (!commesse.includes(c)) _mlFiltroCommesse.delete(c); });
  [..._mlFiltroOperatori].forEach(o => { if (!operatori.includes(o)) _mlFiltroOperatori.delete(o); });
  // Mentre la geocodifica è in corso una regione selezionata può non comparire
  // ancora solo perché i suoi cantieri non sono stati localizzati: non la si scarta.
  if (!regioniInCaricamento) {
    [..._mlFiltroRegioni].forEach(r => { if (!regioni.includes(r)) _mlFiltroRegioni.delete(r); });
  }
  [..._mlFiltroCantieri].forEach(c => { if (!cantieri.includes(c)) _mlFiltroCantieri.delete(c); });

  mlRenderChips('ml-filtro-commesse', commesse, _mlFiltroCommesse, _mlSearchCommesse, 'nessuna commessa pianificata', false);
  mlRenderChips('ml-filtro-operatori', operatori, _mlFiltroOperatori, _mlSearchOperatori, 'nessun operatore pianificato', false);
  mlRenderChips('ml-filtro-regioni', regioni, _mlFiltroRegioni, _mlSearchRegioni,
    regioniInCaricamento ? '⏳ in caricamento…' : 'nessuna regione nota', false);
  // Chip già disponibili ma altri cantieri ancora da localizzare: lo si dice in coda,
  // così l'elenco parziale non sembra definitivo.
  if (regioniInCaricamento && regioni.length) {
    const elReg = document.getElementById('ml-filtro-regioni');
    if (elReg) elReg.insertAdjacentHTML('beforeend', '<span class="ml-empty">⏳ in caricamento…</span>');
  }
  mlRenderChips('ml-filtro-cantieri', cantieri, _mlFiltroCantieri, _mlSearchCantieri, 'nessun cantiere pianificato', false);
  if (_mlFonte === 'prg') {
    mlPrgRenderChipsStato();
    mlPrgRenderChipsTipi(all);
    mlPrgRenderChipsValid(all);   // dopo i tipi: dipende da quali restano selezionati
  } else mlRenderChipsStato();

  mlSetFiltroCount('ml-n-commesse', _mlFiltroCommesse.size);
  mlSetFiltroCount('ml-n-operatori', _mlFiltroOperatori.size);
  mlSetFiltroCount('ml-n-regioni', _mlFiltroRegioni.size);
  mlSetFiltroCount('ml-n-cantieri', _mlFiltroCantieri.size);
  mlSetFiltroCount('ml-n-stati', _mlFiltroStati.size);

  const nAttivi = _mlFiltroCommesse.size + _mlFiltroOperatori.size + _mlFiltroRegioni.size +
    _mlFiltroCantieri.size + _mlFiltroStati.size + (_mlFonte === 'prg' ? _mlFiltroTipi.size + _mlFiltroValid.size : 0);
  const btnClear = document.getElementById('ml-filtro-clear');
  if (btnClear) btnClear.style.display = nAttivi ? '' : 'none';
  mlRenderFiltriAttivi();
}

/* Filtri attivi sotto la riga dei contatori (v18.344.0): il pannello dei filtri è chiuso di
   default, quindi ogni selezione compare qui come chip con la ✕ per toglierla, più «Azzera».
   L'etichetta è quella della chip nel pannello (per gli stati della Programmazione e per la
   Validazione SINFI il valore è una chiave, non un testo leggibile). */
const ML_FILTRI_ATTIVI = [
  { set: () => _mlFiltroCommesse, box: 'ml-filtro-commesse', l: 'Commessa' },
  { set: () => _mlFiltroOperatori, box: 'ml-filtro-operatori', l: 'Operatore' },
  { set: () => _mlFiltroTipi, box: 'ml-filtro-tipi', l: 'Tipo', prg: true },
  { set: () => _mlFiltroValid, box: 'ml-filtro-valid', l: 'Validazione', prg: true },
  { set: () => _mlFiltroRegioni, box: 'ml-filtro-regioni', l: 'Regione' },
  { set: () => _mlFiltroCantieri, box: 'ml-filtro-cantieri', l: 'Cantiere' },
  { set: () => _mlFiltroStati, box: 'ml-filtro-stati', l: 'Stato' },
];

function mlRenderFiltriAttivi() {
  const el = document.getElementById('ml-filtri-attivi');
  if (!el) return;
  const chip = [];
  ML_FILTRI_ATTIVI.forEach((f, fi) => {
    if (f.prg && _mlFonte !== 'prg') return;
    const box = document.getElementById(f.box);
    [...f.set()].forEach(v => {
      let testo = String(v);
      if (box) box.querySelectorAll('.ml-chip').forEach(c => { if (c.dataset.v === String(v)) testo = c.textContent.trim(); });
      chip.push('<button class="ml-fa-chip" data-fi="' + fi + '" data-v="' + esc(String(v)) + '" title="Togli questo filtro">'
        + '<i>' + esc(f.l) + '</i>' + esc(testo) + '<b>✕</b></button>');
    });
  });
  const n = chip.length;
  const badge = document.getElementById('ml-filtri-n');
  if (badge) { badge.textContent = n ? String(n) : ''; badge.style.display = n ? '' : 'none'; }
  el.style.display = n ? '' : 'none';
  el.innerHTML = n ? chip.join('') + '<button class="ml-fa-via" data-ml-fa-via="1">Azzera filtri</button>' : '';
  el.querySelectorAll('.ml-fa-chip').forEach(b => {
    b.onclick = () => {
      const set = ML_FILTRI_ATTIVI[parseInt(b.dataset.fi, 10)].set();
      [...set].forEach(v => { if (String(v) === b.dataset.v) set.delete(v); });
      mlRender({ reloadJira: false, reloadProduzione: false, keepView: true });
    };
  });
  const via = el.querySelector('[data-ml-fa-via]');
  if (via) via.onclick = () => mlClearFiltri();
}

/* «▽ Filtri»: apre/chiude il pannello dei filtri; la scelta resta in questo browser. */
function mlFiltriApri(aperto) {
  const pan = document.getElementById('ml-filtri-panel');
  const btn = document.getElementById('ml-filtri-btn');
  if (!pan) return;
  if (aperto === undefined) aperto = pan.style.display === 'none';
  pan.style.display = aperto ? '' : 'none';
  if (btn) btn.setAttribute('aria-expanded', aperto ? 'true' : 'false');
  try { localStorage.setItem('ml_filtri_aperti', aperto ? '1' : '0'); } catch (_) {}
  // La mappa cambia altezza (non la pagina): Leaflet deve rimisurarsi. Lo fa anche il
  // ResizeObserver di mlAltezzaAggancia; questo resta per i browser senza.
  if (_mlMap) setTimeout(() => _mlMap.invalidateSize(), 30);
}

/* Una colonna di chip. `ricerca` è il testo della casella di quella colonna e
   nasconde le voci che non corrispondono, ma MAI quelle già selezionate: sparendo
   dall'elenco diventerebbero un filtro attivo e invisibile, impossibile da togliere
   senza svuotare il campo di ricerca. */
function mlRenderChips(elId, valori, sel, ricerca, vuoto, colorate) {
  const el = document.getElementById(elId);
  if (!el) return;
  if (!valori.length) { el.innerHTML = '<span class="ml-empty">' + esc(vuoto) + '</span>'; return; }
  const q = (ricerca || '').toLowerCase().trim();
  const visibili = q ? valori.filter(v => sel.has(v) || v.toLowerCase().indexOf(q) !== -1) : valori;
  if (!visibili.length) { el.innerHTML = '<span class="ml-empty">nessun risultato</span>'; return; }
  el.innerHTML = visibili.map(v => {
    const style = colorate ? ' style="--chip:' + esc(_mapColor(v)) + '"' : '';
    return '<button class="ml-chip' + (sel.has(v) ? ' active' : '') + '"' + style +
      ' data-v="' + esc(v) + '" title="' + esc(v) + '">' + esc(v) + '</button>';
  }).join('');
  el.querySelectorAll('.ml-chip').forEach(b => {
    b.onclick = () => { mlToggleSet(sel, b.dataset.v); mlRender({ reloadJira: false, reloadProduzione: false, keepView: true }); };
  });
}

/* Colonna "Stato": voci fisse, non derivate dai dati — devono restare selezionabili
   anche quando nessun cantiere è in quello stato, altrimenti non si potrebbe mai
   chiedere "mostrami solo i completati" partendo da una settimana senza completati. */
function mlRenderChipsStato() {
  const el = document.getElementById('ml-filtro-stati');
  if (!el) return;
  el.innerHTML = ML_STATI_FILTRO.map(s => {
    const col = ML_STATUS_COLORS[s.v] || '#cbd5e1';
    const tit = s.v === 'nd' ? ML_STATUS_NOTA : 'Cantieri nello stato "' + s.l + '"';
    return '<button class="ml-chip' + (_mlFiltroStati.has(s.v) ? ' active' : '') +
      '" style="--chip:' + col + '" data-v="' + s.v + '" title="' + esc(tit) + '">' + esc(s.l) + '</button>';
  }).join('');
  el.querySelectorAll('.ml-chip').forEach(b => {
    b.onclick = () => { mlToggleSet(_mlFiltroStati, b.dataset.v); mlRender({ reloadJira: false, reloadProduzione: false, keepView: true }); };
  });
}

/* Pastiglia col numero di selezioni attive accanto al titolo della colonna. */
function mlSetFiltroCount(id, n) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = n ? String(n) : '';
  el.style.display = n ? '' : 'none';
}

function mlToggleSet(set, v) {
  if (set.has(v)) set.delete(v); else set.add(v);
}

function mlClearFiltri() {
  _mlFiltroCommesse.clear();
  _mlFiltroOperatori.clear();
  _mlFiltroStati.clear();
  _mlFiltroRegioni.clear();
  _mlFiltroCantieri.clear();
  _mlFiltroTipi.clear();
  _mlFiltroValid.clear();
  _mlSearchTipi = '';
  _mlSearchCommesse = '';
  _mlSearchOperatori = '';
  _mlSearchRegioni = '';
  _mlSearchCantieri = '';
  ['ml-search-commesse', 'ml-search-operatori', 'ml-search-regioni', 'ml-search-cantieri', 'ml-search-tipi'].forEach(id => {
    const inp = document.getElementById(id);
    if (inp) inp.value = '';
  });
  mlRender({ reloadJira: false, reloadProduzione: false, keepView: true });
}

/* Pin: cerchio colorato SOLO dallo stato del Task (stessa legenda della colonna
   «Stato»: in corso / da fare / completato / n/d), bordo bianco neutro, icona meteo
   in alto a destra e numero di operatori al centro. Il colore della commessa non
   compare più sul pin: due codici colore insieme rendevano la mappa illeggibile. */
function mlMarkerHtml(g, dateISO) {
  if (g.prg) return mlPrgMarkerHtml(g);
  if (g.dom) return mlDomMarkerHtml(g);
  const stato = g.stato;
  const fill = stato ? ML_STATUS_COLORS[stato] : '#cbd5e1';
  const info = dateISO ? pwMeteoInfoFor(g.cantiere, dateISO) : null;
  const pcCol = dateISO ? pcColorePeggiore(pcInfoFor(g.cantiere, dateISO)) : null;
  const meteoEl = info ? '<span class="ml-pin-meteo">' + pwMeteoIconFor(info.code) + '</span>' : '';
  const allerta = pcCol ? '<span class="ml-pin-alert ml-pc-' + esc(pcCol) + '">▲</span>' : '';
  return '<div class="ml-pin' + (stato ? '' : ' ml-pin-nd') + '" style="background:' + esc(fill) + '">' +
    '<span class="ml-pin-n">' + g.nOperatori + '</span>' + meteoEl + allerta + '</div>';
}

function mlDrawMarkers(groups, keepView) {
  _mlLayer.clearLayers();
  const dateISO = mlDateISO(_mlDay);
  const bounds = [];

  groups.forEach((g, idx) => {
    // g.geo: posizione già risolta dalla vista (Domicili: ripiego su provincia/regione).
    const geo = g.geo || mlGeo(g.key);
    if (!geo) return;
    const icon = L.divIcon({
      className: 'ml-pin-wrap',
      html: mlMarkerHtml(g, dateISO),
      iconSize: [38, 38],
      iconAnchor: [19, 19],
    });
    const m = L.marker([geo.lat, geo.lng], { icon, title: g.cantiere + ' — Ctrl+clic: distanze in auto' });
    // Ctrl/Cmd+clic = aggiunge/toglie il comune dalla catena delle distanze (mappa-percorso.js)
    m.on('click', e => { if (mlPerClic(e.originalEvent, g)) return; mlOpenDettaglio(idx); });
    m.addTo(_mlLayer);
    bounds.push([geo.lat, geo.lng]);
  });

  if (!keepView && bounds.length) {
    _mlMap.fitBounds(bounds, { padding: [50, 50], maxZoom: 11 });
  }
}

/* Riepilogo in testa: quante persone, quanti cantieri, quante commesse, e quanti
   cantieri non si sono potuti posizionare (geocoding fallito) o restano senza
   stato Jira — due numeri che spiegano da soli i pin grigi e i cantieri assenti. */
function mlRenderRiepilogo(groups, items) {
  const el = document.getElementById('ml-riepilogo');
  if (!el) return;
  const operatori = new Set();
  items.forEach(it => it.operatori.forEach(o => operatori.add(o)));
  const commesse = new Set(items.map(i => i.commessa));
  const senzaGeo = groups.filter(g => !mlGeo(g.key)).length;
  const senzaStato = groups.filter(g => !g.stato).length;

  const box = (v, l, kind, titolo) =>
    '<button class="ml-kpi" data-ml-kpi="' + kind + '" title="' + esc(titolo) + '">' +
      '<span class="ml-kpi-v">' + v + '</span><span class="ml-kpi-l">' + esc(l) + '</span></button>';

  let html =
    box(operatori.size, 'Operatori', 'operatori', 'Elenco degli operatori pianificati e dove sono') +
    box(groups.length, 'Cantieri', 'cantieri', "Mostra l'elenco dei cantieri") +
    box(commesse.size, 'Commesse', 'commesse', "Mostra l'elenco delle commesse");
  if (senzaGeo) html += box(senzaGeo, 'Non localizzati', 'nogeo', 'Cantieri assenti dalla mappa: clicca per correggerne la posizione');
  if (senzaStato) html += box(senzaStato, 'Senza stato Jira', 'nostato', 'Cantieri senza stato: clicca per vedere quali e perché');
  el.innerHTML = html;
  el.querySelectorAll('[data-ml-kpi]').forEach(b => { b.onclick = () => mlOpenKpi(b.dataset.mlKpi); });
}

/* ----- Pannelli aperti dai riquadri di riepilogo -----
   I riquadri non sono solo numeri: sono la via più diretta per arrivare ai
   cantieri problematici — "Non localizzati" in particolare apre direttamente il
   pannello di correzione della posizione, senza passare da Mappa squadre (che è
   legata a una singola settimana, mentre qui i cantieri possono venire da
   settimane diverse, soprattutto in vista storico). */
function mlOpenKpi(kind) {
  const d = document.getElementById('ml-drawer');
  const body = document.getElementById('ml-drawer-body');
  const title = document.getElementById('ml-drawer-title');
  if (!d || !body) return;
  _mlSelCantiere = null;                  // così un refresh non sostituisce questo pannello
  d.classList.remove('hidden');

  // Elenco dei cantieri (comuni, domicili) o delle commesse: dal v18.344.0 sta qui, non più
  // in una colonna accanto alla mappa. #ml-lista vive nel drawer finché resta aperto su
  // questo elenco, e ogni ridisegno della vista lo aggiorna (mlRenderLista & co.).
  if (kind === 'cantieri' || kind === 'commesse') {
    _mlSideTab = kind;
    if (title) title.textContent = kind === 'commesse' ? 'Commesse'
      : _mlFonte === 'dom' ? 'Domicili' : _mlFonte === 'prg' ? 'Comuni' : 'Cantieri';
    body.innerHTML = '<div id="ml-lista" class="ml-lista-drawer"></div>';
    if (_mlFonte === 'prg') mlPrgRenderLista(_mlGroups, _mlItems);
    else if (_mlFonte === 'dom') mlDomRenderLista(_mlGroups, _mlItems);
    else mlRenderLista(_mlGroups, _mlItems);
    body.scrollTop = 0;
    return;
  }

  if (kind === 'operatori') {
    if (title) title.textContent = 'Operatori pianificati';
    body.innerHTML = mlKpiOperatoriHtml();
  } else if (kind === 'nogeo') {
    if (title) title.textContent = 'Cantieri non localizzati';
    body.innerHTML = mlKpiNoGeoHtml();
    mlBindGeoFix(body);
  } else if (kind === 'nostato') {
    if (title) title.textContent = 'Cantieri senza stato Jira';
    body.innerHTML = mlKpiNoStatoHtml();
    mlBindGriglia(body);
  } else if (kind === 'domapprox' || kind === 'domsenza') {
    if (title) title.textContent = kind === 'domsenza' ? 'Operatori senza domicilio' : 'Domicilio approssimato';
    body.innerHTML = mlDomKpiHtml(kind);
  }
  body.scrollTop = 0;
}

function mlKpiOperatoriHtml() {
  const byOp = {};
  _mlItems.forEach(it => {
    it.operatori.forEach(nome => {
      if (!byOp[nome]) byOp[nome] = { nome, cantieri: new Set(), commesse: new Set(), squadre: new Set() };
      byOp[nome].cantieri.add(it.cantiere);
      byOp[nome].commesse.add(it.commessa);
      byOp[nome].squadre.add(it.squadra);
    });
  });
  const lista = Object.values(byOp).sort((a, b) => a.nome.localeCompare(b.nome));
  if (!lista.length) return '<div class="ml-note">Nessun operatore pianificato con i filtri attivi.</div>';
  return lista.map(o =>
    '<div class="ml-sec">' +
      '<div class="ml-sec-t">👷 ' + esc(o.nome) + '</div>' +
      '<div class="ml-kv"><span>Squadra</span><b>' + esc([...o.squadre].join(', ')) + '</b></div>' +
      '<div class="ml-kv"><span>Commessa</span><b>' + esc([...o.commesse].join(', ')) + '</b></div>' +
      '<div class="ml-kv"><span>Cantieri</span><b>' + esc([...o.cantieri].sort().join(', ')) + '</b></div>' +
    '</div>').join('');
}

function mlKpiNoGeoHtml() {
  const mancanti = _mlGroups.filter(g => !mlGeo(g.key));
  if (!mancanti.length) return '<div class="ml-note">Tutti i cantieri visibili sono localizzati.</div>';

  let html = '<div class="ml-note" style="margin-bottom:9px;">Questi cantieri non compaiono sulla mappa: il nome non è stato riconosciuto dal servizio di geocodifica. ' +
    'Scrivi il nome del comune corretto oppure le coordinate nella forma <b>45.123, 7.456</b> e premi Applica. ' +
    'La correzione entra nella rubrica luoghi condivisa, quindi vale per tutte le settimane e per tutti gli utenti.</div>';

  html += mancanti.map(g =>
    '<div class="ml-sec">' +
      '<div class="ml-sec-t">📍 ' + esc(g.cantiere) + '</div>' +
      '<div class="ml-kv"><span>Commessa</span><b>' + esc([...g.commesse].join(', ')) + '</b></div>' +
      '<div class="ml-fix">' +
        '<input type="text" class="ml-fix-input pw-write-action" data-cantiere="' + esc(g.cantiere) + '" placeholder="Comune oppure lat, lng">' +
        '<button class="ml-fix-btn pw-write-action" data-cantiere="' + esc(g.cantiere) + '">Applica</button>' +
      '</div>' +
    '</div>').join('');
  return html;
}

/* Riga «📍 Posizione» in fondo al dettaglio di un cantiere/comune (v18.334.0): mostra dove
   l'ha messo la rubrica e permette di correggerlo anche quando è localizzato ma nel posto
   sbagliato. Prima lo si faceva dalla matita ✏️ di «Mappa squadre», tolta; il pannello
   «Non localizzati» copre solo i cantieri non trovati. Stesso campo e stessa conferma. */
function mlGeoFixDettaglioHtml(g) {
  const geo = mlGeo(g.key);
  const dove = geo
    ? (geo.label || '') + ' (' + geo.lat.toFixed(4) + ', ' + geo.lng.toFixed(4) + ')'
    : 'non localizzato';
  return '<div class="ml-sec">' +
    '<div class="ml-sec-t">📍 Posizione sulla mappa</div>' +
    '<div class="ml-kv"><span>Rubrica luoghi</span><b>' + esc(dove) + '</b></div>' +
    '<div class="ml-note" style="margin:4px 0 6px;">Se il pin è nel posto sbagliato scrivi il comune giusto (anche «Comune (PR)») oppure le coordinate <b>45.123, 7.456</b>. Vale per tutte le settimane e per tutti gli utenti.</div>' +
    '<div class="ml-fix">' +
      '<input type="text" class="ml-fix-input pw-write-action" data-cantiere="' + esc(g.cantiere) + '" data-ritorno="dettaglio" placeholder="Comune oppure lat, lng">' +
      '<button class="ml-fix-btn pw-write-action" data-cantiere="' + esc(g.cantiere) + '" data-help-key="ml-geo-fix-dettaglio">Correggi</button>' +
    '</div>' +
  '</div>';
}

function mlBindGeoFix(root) {
  root.querySelectorAll('.ml-fix-btn').forEach(b => {
    b.onclick = () => {
      const inp = b.parentElement.querySelector('.ml-fix-input');
      if (inp) mlGeoFixSubmit(b.dataset.cantiere, inp);
    };
  });
  root.querySelectorAll('.ml-fix-input').forEach(inp => {
    inp.onkeydown = ev => {
      if (ev.key === 'Enter') { ev.preventDefault(); mlGeoFixSubmit(inp.dataset.cantiere, inp); }
    };
  });
}

/* Applica una correzione di posizione alla rubrica luoghi condivisa. Stessa
   semantica di pwMapGeoEditSubmit in Mappa squadre (coordinate diritte o nome da
   geocodificare, conferma esplicita perché la modifica è condivisa), riscritta qui
   perché quella è legata al markup e al re-render della Mappa squadre. */
async function mlGeoFixSubmit(cantiere, inp) {
  if (!sbGuardWrite()) return;
  const query = (inp.value || '').trim();
  if (!cantiere || !query) return;
  const key = cantiere.toLowerCase().trim().replace(/\s+/g, ' ');

  let result = pwMapParseCoords(query);
  if (result) {
    result = { lat: result.lat, lng: result.lng, label: 'Coordinate manuali (' + result.lat + ', ' + result.lng + ')' };
  } else {
    inp.disabled = true;
    const precedente = inp.value;
    inp.value = 'Ricerca…';
    try {
      result = await geoCercaComune(query, geoNominatimCerca, geoContestoCantiere(cantiere));
      inp.disabled = false;
      inp.value = precedente;
      if (!result) {
        inp.style.borderColor = '#ef4444';
        inp.placeholder = 'Non trovato, riprova…';
        return;
      }
      inp.style.borderColor = '';
    } catch (e) {
      inp.disabled = false;
      inp.value = precedente;
      inp.placeholder = 'Errore rete';
      return;
    }
  }

  const msg = 'Impostare la posizione di "' + cantiere + '" su:\n' + result.label +
              '\n(' + result.lat.toFixed(5) + ', ' + result.lng.toFixed(5) + ')?\n\n' +
              'La correzione vale per tutte le settimane e per tutti gli utenti.';
  if (!await showConfirmAsync(msg, 'Correggi posizione')) return;

  _geoCache[key] = result;
  await _geoCacheSaveSingle(key, result);
  await mlRender({ reloadJira: false, reloadProduzione: false, keepView: true });
  if (inp.dataset.ritorno === 'dettaglio') {
    // Dal dettaglio del cantiere: lo si riapre e si centra la mappa sul punto nuovo.
    const idx = _mlGroups.findIndex(x => x.key === key);
    if (idx >= 0) mlFocusGruppo(idx);
    return;
  }
  mlOpenKpi('nogeo');                      // riapre il pannello aggiornato (il cantiere corretto sparisce dall'elenco)
}

function mlKpiNoStatoHtml() {
  const senza = _mlGroups.filter(g => !g.stato);
  if (!senza.length) return '<div class="ml-note">Tutti i cantieri visibili hanno uno stato Jira.</div>';

  // Due cause diverse, e due rimedi diversi: vale la pena distinguerle invece di
  // presentare un unico elenco indistinto.
  const conSub = [];
  const senzaSub = [];
  senza.forEach(g => {
    const n = g.items.reduce((acc, it) => acc + (it.subtaskKeys || []).length, 0);
    (n ? conSub : senzaSub).push(g);
  });

  // Pulsante "Apri in Griglia" per ogni squadra del cantiere: per quelli senza
  // sottotask la Griglia è proprio il posto dove crearlo. Indici su _mlGroups
  // (non su `senza`) perché l'handler li risolve da lì, vedi mlBindGriglia.
  const puoGriglia = typeof sbCanSeePage !== 'function' || sbCanSeePage('weekly:griglia');
  const bottoni = g => {
    if (!puoGriglia) return '';
    const gi = _mlGroups.indexOf(g);
    return '<span class="ml-griglia-btns">' + g.items.map((it, ii) => it.loc
      ? '<button class="ml-link ml-griglia-link" data-ml-griglia-g="' + gi + '" data-ml-griglia="' + ii + '"' +
        ' title="Apri la Griglia settimanale su questa cella (' + esc(it.loc.label) + ')">📅 ' +
        (g.items.length > 1 ? esc(it.squadra) : 'Apri in Griglia') + '</button>'
      : '').join('') + '</span>';
  };
  const elenco = arr => '<div class="ml-cant-list">' + arr.map(g =>
    '<div class="ml-cant"><div class="ml-cant-h"><b>' + esc(g.cantiere) + '</b>' + bottoni(g) + '</div>' +
    '<div class="ml-cant-m">' + esc([...g.commesse].join(', ')) + '</div></div>').join('') + '</div>';

  let html = '';
  if (senzaSub.length) {
    html += '<div class="ml-sec">' +
      '<div class="ml-sec-t">Nessun sottotask Jira (' + senzaSub.length + ')</div>' +
      '<div class="ml-note" style="margin-bottom:7px;">Lo stato di un cantiere viene letto dal Task Jira, che si raggiunge solo passando dal sottotask. ' +
      'Per questi cantieri non ne è mai stato creato uno: si fa dalla Griglia in Pianificazione settimanale, pulsante "🎫 Sottotask Jira" della commessa.</div>' +
      elenco(senzaSub) + '</div>';
  }
  if (conSub.length) {
    html += '<div class="ml-sec">' +
      '<div class="ml-sec-t">Sottotask presente, stato non letto (' + conSub.length + ')</div>' +
      '<div class="ml-note" style="margin-bottom:7px;">Il sottotask esiste ma Jira non ha restituito il Task padre: il ticket può essere stato spostato o cancellato, ' +
      'oppure non è visibile all\'utenza Jira usata dall\'integrazione. Prova con "🔄 Aggiorna".</div>' +
      elenco(conSub) + '</div>';
  }
  return html;
}

/* Elenco laterale sinistro, allineato ai marker: cliccando una riga la mappa
   centra il cantiere e apre il drawer, come cliccando il pin. */
function mlRenderLista(groups, items) {
  const el = document.getElementById('ml-lista');
  if (!el) return;
  if (_mlSideTab === 'commesse') { mlRenderCommesseList(items); return; }
  if (!groups.length) {
    el.innerHTML = '<div class="ml-empty" style="padding:14px;">Nessun cantiere pianificato con i filtri attivi.</div>';
    return;
  }
  el.innerHTML = groups.map((g, idx) => {
    const geo = mlGeo(g.key);
    const stato = g.stato;
    const col = stato ? ML_STATUS_COLORS[stato] : '#cbd5e1';
    const lbl = stato ? ML_STATUS_LABELS[stato] : 'Stato non disponibile';
    const warn = geo ? '' : '<span class="ml-warn" title="Cantiere non localizzato da Nominatim">📍?</span>';
    return '<button class="ml-row" data-idx="' + idx + '">' +
      '<span class="ml-row-main">' +
        '<span class="ml-row-t">' + esc(g.cantiere) + ' ' + warn + '</span>' +
        '<span class="ml-row-s">' + esc([...g.commesse].join(', ')) + '</span>' +
      '</span>' +
      '<span class="ml-row-n" title="Operatori">' + g.nOperatori + '</span>' +
      '<span class="ml-row-st" style="background:' + esc(col) + '" title="' + esc(lbl) + '"></span>' +
    '</button>';
  }).join('');
  el.querySelectorAll('.ml-row').forEach(b => {
    b.onclick = ev => {
      const i = parseInt(b.dataset.idx, 10);
      if (mlPerClic(ev, _mlGroups[i])) return;
      mlFocusGruppo(i);
    };
  });
}

/* Elenco "Commesse" (drawer aperto dal contatore Commesse, dal v18.344.0; prima colonna laterale): accesso diretto all'andamento di una
   commessa senza dover prima trovare e cliccare un suo cantiere sulla mappa.
   Ogni riga porta il conteggio dei cantieri e una barra con la ripartizione per
   stato; il click apre la stessa vista commessa del drawer. */
function mlRenderCommesseList(items) {
  const el = document.getElementById('ml-lista');
  if (!el) return;

  const byComm = {};
  const ordine = [];
  items.forEach(it => {
    if (!byComm[it.commessa]) {
      byComm[it.commessa] = { nome: it.commessa, color: it.color, cantieri: {}, operatori: new Set() };
      ordine.push(byComm[it.commessa]);
    }
    const c = byComm[it.commessa];
    const ck = it.cantiere.toLowerCase().trim().replace(/\s+/g, ' ');
    if (!c.cantieri[ck]) c.cantieri[ck] = [];
    c.cantieri[ck].push(it);
    it.operatori.forEach(o => c.operatori.add(o));
  });

  if (!ordine.length) {
    el.innerHTML = '<div class="ml-empty" style="padding:14px;">Nessuna commessa con i filtri attivi.</div>';
    return;
  }
  ordine.sort((a, b) => a.nome.localeCompare(b.nome));

  const seg = (n, col) => n ? '<span class="ml-bar-seg" style="flex:' + n + ';background:' + col + '"></span>' : '';

  el.innerHTML = ordine.map(c => {
    const chiavi = Object.keys(c.cantieri);
    const cnt = { done: 0, indeterminate: 0, new: 0, nd: 0 };
    chiavi.forEach(ck => { cnt[mlStatoGruppo({ items: c.cantieri[ck] }) || 'nd']++; });
    const titolo = chiavi.length + ' cantieri · ' + cnt.done + ' completati · ' + cnt.indeterminate + ' in corso · ' +
                   cnt.new + ' da fare · ' + cnt.nd + ' senza stato';
    return '<button class="ml-row ml-row-comm" data-comm="' + esc(c.nome) + '" title="' + esc(titolo) + '">' +
      '<span class="ml-row-main">' +
        '<span class="ml-row-t">' + esc(c.nome) + '</span>' +
        '<span class="ml-row-s">' + chiavi.length + ' cantieri · ' + c.operatori.size + ' operatori</span>' +
        '<span class="ml-bar">' +
          seg(cnt.done, ML_STATUS_COLORS.done) + seg(cnt.indeterminate, ML_STATUS_COLORS.indeterminate) +
          seg(cnt.new, ML_STATUS_COLORS.new) + seg(cnt.nd, '#cbd5e1') +
        '</span>' +
      '</span>' +
    '</button>';
  }).join('');

  el.querySelectorAll('.ml-row-comm').forEach(b => {
    b.onclick = () => mlOpenCommessa(b.dataset.comm);
  });
}

function mlFocusGruppo(idx) {
  const g = _mlGroups[idx];
  if (!g) return;
  const geo = g.geo || mlGeo(g.key);
  if (geo) _mlMap.setView([geo.lat, geo.lng], Math.max(_mlMap.getZoom(), 11), { animate: true });
  mlOpenDettaglio(idx);
}

/* ----- Drawer dettaglio cantiere ----- */

function mlCloseDrawer() {
  _mlSelCantiere = null;
  const d = document.getElementById('ml-drawer');
  if (d) d.classList.add('hidden');
}

function mlOpenDettaglio(idx, silent) {
  const g = _mlGroups[idx];
  if (!g) return;
  // Ridisegno automatico (refresh, Realtime) mentre si scrive una correzione di posizione:
  // si salta, altrimenti il testo nel campo andrebbe perso.
  const att = document.activeElement;
  if (silent && att && att.classList && att.classList.contains('ml-fix-input') && att.closest('#ml-drawer-body')) return;
  _mlSelCantiere = g.key;
  const d = document.getElementById('ml-drawer');
  const body = document.getElementById('ml-drawer-body');
  const title = document.getElementById('ml-drawer-title');
  if (!d || !body) return;
  d.classList.remove('hidden');
  if (title) title.textContent = g.cantiere;
  if (g.prg) {
    body.innerHTML = mlPrgDettaglioHtml(g) + mlGeoFixDettaglioHtml(g);
    mlPrgBind(body, g);
    mlBindGeoFix(body);
    if (!silent) body.scrollTop = 0;
    return;
  }
  if (g.dom) {
    body.innerHTML = mlDomDettaglioHtml(g);
    if (!silent) body.scrollTop = 0;
    return;
  }
  body.innerHTML = mlDettaglioHtml(g) + mlGeoFixDettaglioHtml(g);
  mlBindGeoFix(body);
  // Handler agganciati via addEventListener e non con onclick="..." inline: i nomi
  // di commessa contengono apostrofi (vedi convenzione jsAttr/esc in CLAUDE.md) e
  // qui il valore viaggia in un data-attribute, mai dentro codice JS interpolato.
  // Per questo l'escape è esc() e NON jsAttr(): jsAttr trasforma "D'Ivrea" in
  // "D\'Ivrea" — corretto dentro una stringa JS, ma qui il browser restituirebbe
  // la barra rovescia in dataset e il confronto col nome originale fallirebbe.
  body.querySelectorAll('[data-ml-commessa]').forEach(b => {
    b.onclick = () => mlOpenCommessa(b.dataset.mlCommessa);
  });
  body.querySelectorAll('[data-ml-griglia]').forEach(b => {
    b.onclick = () => { const it = g.items[parseInt(b.dataset.mlGriglia, 10)]; if (it) mlGoToGriglia(it.loc); };
  });
  body.querySelectorAll('[data-ml-storico]').forEach(b => {
    b.onclick = () => msOpenStoricoCantiere(g.cantiere);
  });
  body.querySelectorAll('[data-ml-diario]').forEach(b => {
    b.onclick = () => dioApriCantiere(g.cantiere, _mlDay >= 0 && _mlDay <= 5 ? _dioIso(_mlAnno, _mlWeek, _mlDay) : null);
  });
  if (!silent) body.scrollTop = 0;
  mlEnsureStrumenti(g.items.reduce((acc, it) => acc.concat(it.strumenti || []), []));
}

/* Pulsanti "Apri in Griglia" dei pannelli KPI: gruppo e voce arrivano come indici
   su _mlGroups / g.items, mai come nomi, così nessun apostrofo passa per un handler. */
function mlBindGriglia(root) {
  root.querySelectorAll('[data-ml-griglia-g]').forEach(b => {
    b.onclick = () => {
      const g = _mlGroups[parseInt(b.dataset.mlGrigliaG, 10)];
      const it = g && g.items[parseInt(b.dataset.mlGriglia, 10)];
      if (it) mlGoToGriglia(it.loc);
    };
  });
}

/* Porta alla Griglia settimanale sulla cella (commessa/squadra/operatore/giorno)
   della voce. È una scelta esplicita dell'utente, quindi qui — e solo qui — la
   settimana della Griglia viene spostata su quella della Mappa. switchScreen()
   ricarica pwData e ridisegna in asincrono: si attende che la cella compaia e poi
   si riusa pwGoToSearchCell (espande commessa/squadra collassate, scrolla, evidenzia). */
function mlGoToGriglia(loc) {
  if (!loc) return;
  pwAnno = Number(loc.anno);
  pwWeek = Number(loc.week);
  _pwActiveTab = 'griglia';
  switchScreen('weekly');
  const sel = '#pw-view-griglia .pw-day-cell[data-cidx="' + loc.cIdx + '"][data-sidx="' + loc.sIdx +
    '"][data-oidx="' + loc.oIdx + '"][data-day="' + loc.day + '"]';
  let tentativi = 0;
  const attendi = () => {
    const vg = document.getElementById('pw-view-griglia');
    const pronta = vg && !vg.classList.contains('hidden') && pwAnno === Number(loc.anno) && pwWeek === Number(loc.week);
    if (pronta && document.querySelector(sel)) { pwGoToSearchCell(loc.cIdx, loc.sIdx, loc.oIdx, loc.day); return; }
    if (++tentativi < 40) setTimeout(attendi, 100);
  };
  setTimeout(attendi, 100);
}

/* Nomi degli strumenti (GAR-190 -> "GAR-190 · Mavic 3"): vengono dalla cache
   pw_strumenti_cache, che si riempie solo premendo "aggiorna strumenti" in Griglia.
   Se nel browser manca qualche chiave la si scarica in silenzio una volta per
   sessione e si ridisegna il pannello; se fallisce restano le sole chiavi. */
let _mlStrumentiFetched = false;
async function mlEnsureStrumenti(keys) {
  if (_mlStrumentiFetched || typeof _sbClient === 'undefined' || !_sbClient || !_sbUser) return;
  const manca = keys.some(k => k && k.indexOf('forn:') !== 0 && !pwStrumenti.some(s => s.key === k));
  if (!manca) return;
  _mlStrumentiFetched = true;
  try {
    const { data, error } = await _sbClient.functions.invoke('jira-list-strumenti', { body: {} });
    if (error || !data || data.error || !Array.isArray(data.strumenti)) return;
    pwStrumenti = data.strumenti;
    try { localStorage.setItem('pw_strumenti_cache', JSON.stringify(pwStrumenti)); } catch (_) {}
    if (_mlSelCantiere && mlIsActive()) {
      const i = _mlGroups.findIndex(x => x.key === _mlSelCantiere);
      if (i >= 0) mlOpenDettaglio(i, true);
    }
  } catch (_) {}
}

function mlDettaglioHtml(g) {
  const dateISO = mlDateISO(_mlDay);
  let html = '<div class="ml-sec"><div class="ml-sec-t">Meteo</div>' + mlMeteoHtml(g, dateISO) + '</div>';

  const puoGriglia = typeof sbCanSeePage !== 'function' || sbCanSeePage('weekly:griglia');
  g.items.forEach((it, i) => {
    html += '<div class="ml-sec">';
    html += '<div class="ml-sec-t">' + esc(it.squadra) +
      (puoGriglia && it.loc ? '<button class="ml-link ml-griglia-link" data-ml-griglia="' + i + '" title="Apri la Griglia settimanale su questa cella (' + esc(it.loc.label) + ')">📅 Apri in Griglia</button>' : '') +
      '</div>';
    html += '<div class="ml-kv"><span>Commessa</span><b><button class="ml-link" data-ml-commessa="' + esc(it.commessa) + '">' + esc(it.commessa) + '</button></b></div>';
    if (it.attivita) html += '<div class="ml-kv"><span>Attività</span><b>' + esc(it.attivita) + '</b></div>';
    html += '<div class="ml-kv"><span>Operatori</span><b>' + esc(it.operatori.join(', ')) + '</b></div>';
    if (_mlDay === ML_RANGE && it.dates.length) {
      const MAXD = 15;
      const shown = it.dates.slice(0, MAXD).map(d => d.slice(8, 10) + '/' + d.slice(5, 7)).join(' · ');
      html += '<div class="ml-kv"><span>Giorni</span><b>' + esc(shown) +
        (it.dates.length > MAXD ? ' <i style="color:#94a3b8;font-weight:400;">(+' + (it.dates.length - MAXD) + ')</i>' : '') + '</b></div>';
    } else if (_mlDay === ML_ALL && it.weeks.length) {
      html += '<div class="ml-kv"><span>Settimane</span><b>' + esc(it.weeks.join(', ')) + '</b></div>';
    } else if (_mlDay === ML_WEEK && it.giorni.length) {
      html += '<div class="ml-kv"><span>Giorni</span><b>' + it.giorni.map(d => ML_DAY_SHORT[d]).join(' · ') + '</b></div>';
    }
    if (it.strumenti && it.strumenti.length) {
      html += '<div class="ml-kv"><span>Strumenti</span><b>' + it.strumenti.map(k => esc(pwStrLabel(k))).join('<br>') + '</b></div>';
    }
    html += mlProduzioneHtml(it);
    html += mlTaskHtml(mlTasksOf(it));
    html += '</div>';
  });

  return html;
}

function mlMeteoHtml(g, dateISO) {
  const puoStorico = typeof sbCanSeePage !== 'function' || sbCanSeePage('weekly:meteo-storico');
  let linkStorico = puoStorico
    ? '<button class="ml-link" data-ml-storico="1" title="Meteo osservato di questo cantiere in tutti i giorni in cui è stato pianificato">🌦️ Storico meteo del cantiere</button>'
    : '';
  // Diario del cantiere (v18.363.0): chi c'era, giorno per giorno — solo admin/responsabili
  if (typeof dioPuo === 'function' && dioPuo()) {
    linkStorico += ' <button class="ml-link dio-apri" data-ml-diario="1" title="Chi c\'era su questo cantiere, giorno per giorno, con le ore Jira">📜 Chi c\'è stato</button>';
  }
  if (!dateISO) return '<div class="ml-note">Seleziona un giorno per vedere la previsione.</div>' + linkStorico;
  const info = pwMeteoInfoFor(g.cantiere, dateISO);
  if (!info) return '<div class="ml-note">' + esc(pwMeteoMissingReason(g.cantiere, dateISO)) + '</div>' + linkStorico;

  let html = '<div class="ml-meteo-head">' +
    '<span class="ml-meteo-ico">' + pwMeteoIconFor(info.code) + '</span>' +
    '<span class="ml-meteo-t">' + (info.tmin != null ? Math.round(info.tmin) + '° / ' : '') +
      (info.tmax != null ? Math.round(info.tmax) + '°' : '') + '</span>' +
    (pwMeteoRainLabel(info) ? '<span class="ml-meteo-p">' + pwMeteoRainLabel(info) + '</span>' : '') +
    (info.storico ? '<span class="ml-note" style="margin-left:6px;">osservato</span>' : '') +
  '</div>';

  const fasce = pwFasceOrarieFor(info);
  if (fasce.length) {
    html += '<div class="ml-meteo-fasce">' + fasce.map(h =>
      '<div class="ml-fascia"><div class="ml-fascia-h">' + esc(h.hour) + '</div>' +
      '<div class="ml-fascia-i">' + pwMeteoIconFor(h.code) + '</div>' +
      '<div class="ml-fascia-t">' + (h.temp != null ? Math.round(h.temp) + '°' : '—') + '</div></div>'
    ).join('') + '</div>';
  }

  const pcCol = pcColorePeggiore(pcInfoFor(g.cantiere, dateISO));
  if (pcCol) {
    html += '<div class="ml-alert ml-pc-' + esc(pcCol) + '">▲ Allerta Protezione Civile: ' + esc(pcCol) + '</div>';
  }
  return html + linkStorico;
}

/* Ore e km realmente registrati in Controllo Produzione per gli operatori di
   questa voce. In vista settimana somma i giorni coperti dalla voce. */
function mlProduzioneHtml(it) {
  // Vista storico: totale cumulato per cantiere, già aggregato da mlLoadProduzioneStorico
  // (la chiave per operatore/giorno non è utilizzabile, i giorni appartengono a settimane diverse).
  if (_mlDay === ML_ALL) {
    const agg = _mlCpCantiere[it.commessa + '|||' + it.squadra + '|||' + it.cantiere];
    if (!agg) return '';
    return '<div class="ml-kv"><span>Produzione</span><b>' +
      (Math.round(agg.ore * 10) / 10) + ' h · ' + (Math.round(agg.km * 10) / 10) + ' km/cad <i style="color:#94a3b8;font-weight:400;">(totale)</i></b></div>';
  }
  if (_mlDay === ML_RANGE) {
    const agg = _mlCpRangeKey === mlScopeKey(ML_RANGE) ? _mlCpRange[it.commessa + '|||' + it.squadra + '|||' + it.cantiere] : null;
    if (!agg) return '';
    return '<div class="ml-kv"><span>Produzione</span><b>' +
      (Math.round(agg.ore * 10) / 10) + ' h · ' + (Math.round(agg.km * 10) / 10) + ' km/cad <i style="color:#94a3b8;font-weight:400;">(intervallo)</i></b></div>';
  }
  const giorni = _mlDay === ML_WEEK ? it.giorni : [_mlDay];
  let ore = 0, km = 0, trovati = 0;
  it.operatori.forEach(nome => {
    giorni.forEach(d => {
      const r = _mlCp[it.commessa + '|||' + it.squadra + '|||' + nome + '|||' + d];
      if (!r) return;
      trovati++;
      if (r.ore_jira != null) ore += Number(r.ore_jira) || 0;
      if (r.km_cad != null) km += Number(r.km_cad) || 0;
    });
  });
  if (!trovati) return '';
  return '<div class="ml-kv"><span>Produzione</span><b>' +
    (Math.round(ore * 10) / 10) + ' h · ' + (Math.round(km * 10) / 10) + ' km/cad</b></div>';
}

function mlTaskHtml(tasks) {
  if (!tasks.length) return '<div class="ml-note">' + esc(ML_STATUS_NOTA) + '</div>';
  return tasks.map(t => {
    const col = ML_STATUS_COLORS[t.statusCategory] || '#94a3b8';
    const lbl = t.status || ML_STATUS_LABELS[t.statusCategory] || 'n/d';
    let h = '<div class="ml-task">' +
      '<a class="ml-task-k" href="' + esc(t.url || '') + '" target="_blank" rel="noopener">' + esc(t.key) + '</a>' +
      '<span class="ml-badge" style="background:' + esc(col) + '">' + esc(lbl) + '</span>' +
      '<div class="ml-task-s">' + esc(t.summary || '') + '</div>';
    if (t.epicKey) h += '<div class="ml-task-e">🟣 ' + esc(t.epicName || t.epicKey) + '</div>';
    if (t.targetProduction != null) h += '<div class="ml-task-e">🎯 Target ' + esc(String(t.targetProduction)) + '</div>';
    if (t.assignee) h += '<div class="ml-task-e">👤 ' + esc(t.assignee) + '</div>';
    return h + '</div>';
  }).join('');
}

/* ----- Drawer commessa ----- */

/* Dati della commessa attualmente aperta nel drawer, tenuti a parte perché
   l'elenco dei cantieri si ri-filtra e si riordina senza rileggere nulla: Jira e
   controllo_produzione vengono interrogati una volta sola, all'apertura. */
let _mlComm = null;                       // { nome, meta, cantieri, prod, statoCompleto }
let _mlCommFiltro = { q: '', stati: new Set(), sort: 'nome' };
/* Le due letture remote di mlOpenCommessa durano secondi: se nel frattempo si apre
   un'altra commessa, la risposta lenta della prima non deve sovrascrivere la seconda. */
let _mlCommSeq = 0;

const ML_COMM_SORT = [
  { v: 'nome',       l: 'Nome A-Z' },
  { v: 'nome-desc',  l: 'Nome Z-A' },
  { v: 'stato',      l: 'Stato' },
  { v: 'settimana',  l: 'Settimana (recenti)' },
  { v: 'produzione', l: 'Produzione (km)' },
];

/* Vista commessa: anagrafica completa, documenti allegati e tutti i cantieri di
   quella commessa presenti in pwData (tutte le settimane, non solo quella mostrata),
   con stato Jira dove noto e produzione totale. Risponde a "quali cantieri sono
   attivi e quali già fatti". La produzione viene riletta da controllo_produzione
   senza filtro di settimana. */
async function mlOpenCommessa(nome) {
  const d = document.getElementById('ml-drawer');
  const body = document.getElementById('ml-drawer-body');
  const title = document.getElementById('ml-drawer-title');
  if (!d || !body) return;
  // Azzera il cantiere selezionato: altrimenti il primo mlRender() successivo
  // rimpiazzerebbe questa vista commessa col dettaglio del cantiere aperto prima.
  _mlSelCantiere = null;
  d.classList.remove('hidden');
  if (title) title.textContent = nome;
  body.innerHTML = '<div class="ml-note">⏳ Caricamento…</div>';

  const seq = ++_mlCommSeq;
  const meta = (typeof getCommessaAttivaMeta === 'function') ? getCommessaAttivaMeta(nome) : {};

  // Primo giro solo per raccogliere le chiavi dei sottotask di TUTTE le settimane
  // della commessa, non solo di quella a video: senza questa chiamata un cantiere
  // lavorato in una settimana mai aperta resterebbe "Stato n/d" pur avendo un Task
  // Jira con stato noto. Poi si ricostruisce l'elenco con gli stati appena scaricati.
  const statoCompleto = await mlEnsureTaskStatus(mlCantieriDiCommessa(nome).flatMap(c => c.subtaskKeys));
  const cantieri = mlCantieriDiCommessa(nome);
  const prod = await mlLoadProduzioneCommessa(nome);
  if (seq !== _mlCommSeq) return;         // nel frattempo è stata aperta un'altra commessa

  _mlComm = { nome, meta, cantieri, prod, statoCompleto };
  _mlCommFiltro = { q: '', stati: new Set(), sort: 'nome' };
  body.innerHTML = mlCommessaHtml();
  mlBindCommessa(body);
  body.scrollTop = 0;
}

function mlCommessaHtml() {
  const c = _mlComm;
  if (!c) return '';
  let html = mlCommessaMetaHtml(c.meta, c.cantieri.length);
  html += mlCommessaDocsHtml(c.meta);

  html += '<div class="ml-sec"><div class="ml-sec-t">Cantieri</div>';
  if (!c.statoCompleto) {
    html += '<div class="ml-note">Commessa molto grande: lo stato Jira è stato caricato solo in parte, alcuni cantieri restano "Stato n/d".</div>';
  }
  if (!c.cantieri.length) {
    html += '<div class="ml-note">Nessun cantiere pianificato per questa commessa.</div></div>';
    return html;
  }
  html += '<div class="ml-comm-tools">' +
    '<input id="ml-comm-q" type="text" placeholder="cerca cantiere&hellip;">' +
    '<select id="ml-comm-sort" title="Ordinamento dei cantieri">' +
      ML_COMM_SORT.map(o => '<option value="' + o.v + '">' + esc(o.l) + '</option>').join('') +
    '</select>' +
  '</div>';
  html += '<div id="ml-comm-stati" class="ml-chips" style="margin-bottom:6px;"></div>';
  html += '<div id="ml-comm-n" class="ml-comm-n"></div>';
  html += '<div id="ml-comm-cant"></div>';
  html += '</div>';
  return html;
}

/* Anagrafica: gli stessi campi del modal "Modifica commessa attiva" del Dashboard,
   in sola lettura. Le voci vuote non vengono stampate, così una commessa con pochi
   metadati non produce una colonna di righe vuote. */
function mlCommessaMetaHtml(meta, nCantieri) {
  const m = meta || {};
  const kv = (label, val) => val ? '<div class="ml-kv"><span>' + esc(label) + '</span><b>' + esc(String(val)) + '</b></div>' : '';
  const dt = v => (v && typeof fmtDate === 'function') ? fmtDate(String(v).slice(0, 10)) : (v || '');
  const tags = (label, arr) => (arr && arr.length)
    ? '<div class="ml-kv"><span>' + esc(label) + '</span><b class="ml-tags">' +
      arr.map(x => '<span class="ml-tag">' + esc(String(x)) + '</span>').join('') + '</b></div>'
    : '';

  let html = '<div class="ml-sec">';
  html += kv('Cliente', m.cliente);
  html += kv('Codice', m.codice_commessa);
  html += kv('Industry', m.industry);
  html += kv('Progetto Jira', m.jira_project_code);
  html += kv('Luogo', [m.provincia, m.regione].filter(x => x).join(' · '));
  html += kv('Periodo', [dt(m.inizio), dt(m.fine)].filter(x => x).join(' → '));
  if (m.risorse_necessarie != null && m.risorse_necessarie !== '') {
    html += kv('Risorse', m.risorse_necessarie + ' previste' + (m._risorseAttuali != null ? ' · ' + m._risorseAttuali + ' allocate' : ''));
  } else if (m._risorseAttuali) {
    html += kv('Risorse allocate', m._risorseAttuali);
  }
  html += kv('Referente', m.email_referente);
  html += tags('Skills', m.skills);
  html += tags('Attestati', m.attestati_richiesti);
  html += tags('DPI', m.dpi_richiesti);
  html += kv('Note', m.note);
  html += '<div class="ml-kv"><span>Cantieri</span><b>' + nCantieri + '</b></div>';
  if (m._dedotto) {
    html += '<div class="ml-note" style="margin-top:5px;">Anagrafica dedotta dallo staffing: questa commessa non ha ancora metadati salvati nel Dashboard.</div>';
  }
  html += '</div>';
  return html;
}

/* Documenti allegati alla commessa (bucket privato "commesse-docs"): qui solo in
   lettura — caricamento ed eliminazione restano nel Dashboard, che è la schermata
   di modifica. Il link viene firmato al click e non generato ora: gli URL firmati
   di Supabase Storage scadono dopo 60 secondi. */
function mlCommessaDocsHtml(meta) {
  const docs = (meta && meta.documenti) || [];
  if (!docs.length) return '';
  let html = '<div class="ml-sec"><div class="ml-sec-t">📎 Documenti <span class="ml-note">(' + docs.length + ')</span></div>';
  html += docs.map(d => {
    const info = [
      (typeof _cmFmtFileSize === 'function' && d.size != null) ? _cmFmtFileSize(d.size) : '',
      d.caricato_da || '',
      (d.caricato_il && typeof fmtDate === 'function') ? fmtDate(String(d.caricato_il).slice(0, 10)) : '',
    ].filter(x => x).join(' · ');
    return '<div>' +
      '<button class="ml-doc" data-ml-doc="' + esc(d.path || '') + '" title="Scarica ' + esc(d.nome_file || '') + '">📄 ' + esc(d.nome_file || d.path || '') + '</button>' +
      (info ? '<div class="ml-doc-m">' + esc(info) + '</div>' : '') +
    '</div>';
  }).join('');
  return html + '</div>';
}

function mlBindCommessa(body) {
  // Handler via addEventListener e mai con onclick="..." inline: nomi di file e di
  // commessa contengono apostrofi (vedi convenzione jsAttr/esc in CLAUDE.md).
  // Il percorso viaggia in un data-attribute riletto via dataset, quindi esc().
  body.querySelectorAll('[data-ml-doc]').forEach(b => {
    b.onclick = () => {
      if (typeof cmDownloadDocumento === 'function') cmDownloadDocumento(b.dataset.mlDoc);
      else showAlertModal('Download documenti non disponibile.');
    };
  });

  const q = document.getElementById('ml-comm-q');
  if (q) {
    let t = null;
    q.oninput = () => {
      clearTimeout(t);
      t = setTimeout(() => { _mlCommFiltro.q = q.value || ''; mlRenderCommessaCantieri(); }, 180);
    };
  }
  const sort = document.getElementById('ml-comm-sort');
  if (sort) {
    sort.value = _mlCommFiltro.sort;
    sort.onchange = () => { _mlCommFiltro.sort = sort.value; mlRenderCommessaCantieri(); };
  }
  mlRenderCommessaStati();
  mlRenderCommessaCantieri();
}

/* Chip di stato del drawer commessa: indipendenti da quelle della toolbar (che
   filtrano la mappa) e con il conteggio dei cantieri, calcolato sempre sul totale
   della commessa così i numeri non ballano mentre si filtra. */
function mlRenderCommessaStati() {
  const el = document.getElementById('ml-comm-stati');
  if (!el || !_mlComm) return;
  const cnt = { new: 0, indeterminate: 0, done: 0, nd: 0 };
  _mlComm.cantieri.forEach(c => { cnt[c.stato || 'nd']++; });
  el.innerHTML = ML_STATI_FILTRO.map(s => {
    const col = ML_STATUS_COLORS[s.v] || '#cbd5e1';
    return '<button class="ml-chip' + (_mlCommFiltro.stati.has(s.v) ? ' active' : '') +
      '" style="--chip:' + col + '" data-v="' + s.v + '">' + esc(s.l) +
      '<span class="ml-chip-n">' + cnt[s.v] + '</span></button>';
  }).join('');
  el.querySelectorAll('.ml-chip').forEach(b => {
    b.onclick = () => {
      mlToggleSet(_mlCommFiltro.stati, b.dataset.v);
      mlRenderCommessaStati();
      mlRenderCommessaCantieri();
    };
  });
}

function mlRenderCommessaCantieri() {
  const el = document.getElementById('ml-comm-cant');
  if (!el || !_mlComm) return;
  const f = _mlCommFiltro;
  const prod = _mlComm.prod || {};
  const q = (f.q || '').toLowerCase().trim();
  const lista = _mlComm.cantieri.filter(c => {
    if (q && c.cantiere.toLowerCase().indexOf(q) === -1) return false;
    if (f.stati.size && !f.stati.has(c.stato || 'nd')) return false;
    return true;
  });

  // "In corso" prima di "Da fare" e "Completato" per ultimo: l'ordinamento per stato
  // serve a vedere subito su cosa si sta lavorando, non a raggruppare alfabeticamente.
  const rank = { indeterminate: 0, new: 1, done: 2, nd: 3 };
  const km = c => ((prod[c.key] || {}).km) || 0;
  const ultimaWeek = c => (c.weeks && c.weeks.length) ? c.weeks[c.weeks.length - 1] : '';
  lista.sort((a, b) => {
    if (f.sort === 'nome-desc') return b.cantiere.localeCompare(a.cantiere);
    if (f.sort === 'stato') {
      const d = rank[a.stato || 'nd'] - rank[b.stato || 'nd'];
      if (d) return d;
    } else if (f.sort === 'settimana') {
      const d = ultimaWeek(b).localeCompare(ultimaWeek(a));
      if (d) return d;
    } else if (f.sort === 'produzione') {
      const d = km(b) - km(a);
      if (d) return d;
    }
    return a.cantiere.localeCompare(b.cantiere);
  });

  const n = document.getElementById('ml-comm-n');
  if (n) {
    n.textContent = lista.length === _mlComm.cantieri.length
      ? _mlComm.cantieri.length + ' cantieri'
      : lista.length + ' di ' + _mlComm.cantieri.length + ' cantieri';
  }

  if (!lista.length) {
    el.innerHTML = '<div class="ml-note">Nessun cantiere con i filtri attivi.</div>';
    return;
  }
  el.innerHTML = lista.map(c => {
    const col = c.stato ? ML_STATUS_COLORS[c.stato] : '#cbd5e1';
    const lbl = c.stato ? ML_STATUS_LABELS[c.stato] : 'Stato n/d';
    const p = prod[c.key];
    let h = '<div class="ml-cant">' +
      '<div class="ml-cant-h"><span class="ml-badge" style="background:' + esc(col) + '">' + esc(lbl) + '</span>' +
      '<b>' + esc(c.cantiere) + '</b></div>';
    h += '<div class="ml-cant-m">Settimane: ' + esc(c.weeks.join(', ')) + '</div>';
    if (p) h += '<div class="ml-cant-m">' + (Math.round(p.ore * 10) / 10) + ' h · ' + (Math.round(p.km * 10) / 10) + ' km/cad</div>';
    return h + '</div>';
  }).join('');
}

/* Tutti i cantieri di una commessa in pwData, con le settimane in cui compaiono e
   lo stato del Task quando risolvibile. Usa _mlTasks/_mlTaskBySubtask popolati dal
   render corrente: i cantieri di settimane non ancora visitate compaiono comunque,
   ma senza stato finché non li si guarda. */
function mlCantieriDiCommessa(nome) {
  const byKey = {};
  const out = [];
  Object.keys(pwData).forEach(anno => {
    if (!/^\d{4}$/.test(anno)) return;    // pwData ospita anche chiavi non-anno (es. noteGenerali)
    const perWeek = pwData[anno] || {};
    Object.keys(perWeek).forEach(week => {
      (perWeek[week] || []).forEach(bc => {
        if (bc.commessa !== nome) return;
        const jiraMap = pwJiraSubtaskMappa(bc, Number(anno), Number(week));
        (bc.squadre || []).forEach(sq => {
          (sq.operatori || []).forEach(op => {
            for (let d = 0; d < 6; d++) {
              pwCellCantieri((op.giorni || {})[d]).forEach(cantiere => {
                const key = cantiere.toLowerCase().trim().replace(/\s+/g, ' ');
                if (!byKey[key]) {
                  byKey[key] = { key, cantiere, weeks: new Set(), cats: new Set(), subtaskKeys: new Set() };
                  out.push(byKey[key]);
                }
                byKey[key].weeks.add(mlWeekLabel(anno, week));
                pwJiraSubtaskEntriesFor(jiraMap, cantiere, op.nome).forEach(sub => {
                  if (!sub || !sub.key) return;
                  byKey[key].subtaskKeys.add(sub.key);
                  const tk = _mlTaskBySubtask[sub.key];
                  const t = tk ? _mlTasks[tk] : null;
                  if (t && t.statusCategory) byKey[key].cats.add(t.statusCategory);
                });
              });
            }
          });
        });
      });
    });
  });

  out.forEach(c => {
    const cats = c.cats;
    c.weeks = [...c.weeks].sort();
    c.subtaskKeys = [...c.subtaskKeys];
    c.stato = cats.has('indeterminate') ? 'indeterminate'
            : cats.has('new') ? 'new'
            : cats.has('done') ? 'done' : null;
    delete c.cats;
  });
  out.sort((a, b) => a.cantiere.localeCompare(b.cantiere));
  return out;
}

/* Ore/km cumulati per cantiere di una singola commessa, su tutte le settimane.
   Paginato come mlLoadProduzioneStorico: una commessa lunga supera agevolmente
   il tetto di 1000 righe per risposta di PostgREST, e senza paginazione i totali
   risulterebbero silenziosamente troncati. */
async function mlLoadProduzioneCommessa(nome) {
  const prod = {};
  if (!_sbClient || !_sbUser) return prod;
  const PAGE = 1000;
  const MAX_PAGES = 20;
  try {
    for (let p = 0; p < MAX_PAGES; p++) {
      const { data, error } = await _sbClient
        .from('controllo_produzione')
        .select('cantiere,ore_jira,km_cad')
        .eq('commessa', nome)
        .range(p * PAGE, p * PAGE + PAGE - 1);
      if (error) throw error;
      const rows = data || [];
      rows.forEach(r => {
        const k = (r.cantiere || '').toLowerCase().trim().replace(/\s+/g, ' ');
        if (!k) return;
        if (!prod[k]) prod[k] = { ore: 0, km: 0 };
        if (r.ore_jira != null) prod[k].ore += Number(r.ore_jira) || 0;
        if (r.km_cad != null) prod[k].km += Number(r.km_cad) || 0;
      });
      if (rows.length < PAGE) break;
    }
  } catch (e) {
    console.error('mlLoadProduzioneCommessa error:', e);
  }
  return prod;
}

/* ----- Auto-refresh ----- */

/* Il polling riguarda solo Jira e la produzione: la pianificazione arriva già via
   Realtime (vedi mlOnDataChanged). Si ferma quando la tab del browser non è
   visibile o quando non si è sullo screen Mappa, per non consumare rate-limit Jira
   a vuoto. */
function mlStartAutoRefresh() {
  mlStopAutoRefresh();
  if (!_mlAuto) return;
  _mlTimer = setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (!mlIsActive()) return;
    mlRender({ keepView: true });
  }, ML_REFRESH_MS);
}

function mlStopAutoRefresh() {
  if (_mlTimer) { clearInterval(_mlTimer); _mlTimer = null; }
}

function mlIsActive() {
  const el = document.getElementById('screen-mappa');
  return !!el && !el.classList.contains('hidden');
}

function mlToggleAuto(on) {
  _mlAuto = !!on;
  try { localStorage.setItem('ml_auto', _mlAuto ? '1' : '0'); } catch (_) {}
  if (_mlAuto) mlStartAutoRefresh(); else mlStopAutoRefresh();
}

/* Chiamata quando pwData cambia (pull Realtime da un altro utente): ridisegna
   senza rifare le chiamate Jira, che non c'entrano con quella modifica. */
function mlOnDataChanged() {
  mlInvalidateItems();
  if (!mlIsActive()) return;
  mlRender({ reloadJira: false, keepView: true });
}

/* ----- Ingresso nello screen ----- */

function mlEnter() {
  try { _mlAuto = localStorage.getItem('ml_auto') !== '0'; } catch (_) { _mlAuto = true; }
  try {
    const f = localStorage.getItem('ml_fonte');
    _mlFonte = f === 'prg' && mlPrgPuo() ? 'prg' : f === 'dom' && mlDomPuo() ? 'dom' : 'jira';
  } catch (_) {}
  // Selezione dalla Programmazione («🗺️ Visualizza in mappa»): vale solo sulla sua fonte.
  if (_mlFonte !== 'prg' && _mlPrgSoloIds) { _mlPrgSoloIds = null; mlPrgRenderSel([], []); }
  // pwData può essere cambiato mentre si era su un altro screen (modifiche in Griglia).
  mlInvalidateItems();
  mlJiraCacheLoad();
  if (_mlAnno == null || _mlWeek == null) {
    mlGoToday();
    // Primo ingresso: si riprende la modalità (e l'intervallo) dell'ultima volta.
    mlRangeLoad();
    if (_mlMode === 'range') { _mlDayWeekMode = _mlDay; _mlDay = ML_RANGE; }
  }
  // La Mappa sta tutta nella finestra: si parte dall'alto e si misura lo spazio (mappa-cerca.js).
  window.scrollTo(0, 0);
  mlAdattaAltezza();
  mlInit();
  setTimeout(() => {
    _mlMap.invalidateSize();
    mlRender({});
    mlStartAutoRefresh();
  }, 60);
}

/* Handler della toolbar, agganciati una sola volta all'avvio (vedi il primo
   DOMContentLoaded in dashboard-alerts-render.js). */
function mlBindToolbar() {
  const prev = document.getElementById('ml-prev');
  const next = document.getElementById('ml-next');
  const today = document.getElementById('ml-today');
  const anno = document.getElementById('ml-anno');
  const week = document.getElementById('ml-week');
  const clear = document.getElementById('ml-filtro-clear');
  const auto = document.getElementById('ml-auto');
  const refresh = document.getElementById('ml-refresh');
  const closeBtn = document.getElementById('ml-drawer-close');

  if (prev) prev.onclick = () => mlShiftWeek(-1);
  if (next) next.onclick = () => mlShiftWeek(1);
  if (today) today.onclick = () => { mlGoToday(); mlRender({}); };
  if (anno) anno.onchange = () => { _mlAnno = parseInt(anno.value, 10); mlRender({}); };
  if (week) week.onchange = () => { _mlWeek = parseInt(week.value, 10); mlRender({}); };
  if (clear) clear.onclick = () => mlClearFiltri();
  if (auto) auto.onchange = () => mlToggleAuto(auto.checked);
  // "Aggiorna" forza la rilettura da Jira anche in vista storico, dove il ciclo
  // normale si limita a riempire i buchi usando la cache.
  // In vista Programmazione rilegge invece board ed elementi.
  if (refresh) refresh.onclick = () => mlRender({ keepView: true, forceJira: true, forcePrg: true });
  if (closeBtn) closeBtn.onclick = () => mlCloseDrawer();

  const fonteJ = document.getElementById('ml-fonte-jira');
  const fonteP = document.getElementById('ml-fonte-prg');
  if (fonteJ) fonteJ.onclick = () => mlSetFonte('jira');
  if (fonteP) fonteP.onclick = () => mlSetFonte('prg');
  const fonteD = document.getElementById('ml-fonte-dom');
  if (fonteD) fonteD.onclick = () => mlSetFonte('dom');

  const modeW = document.getElementById('ml-mode-week');
  const modeR = document.getElementById('ml-mode-range');
  const rFrom = document.getElementById('ml-range-from');
  const rTo = document.getElementById('ml-range-to');
  if (modeW) modeW.onclick = () => mlSetMode('week');
  if (modeR) modeR.onclick = () => mlSetMode('range');
  if (rFrom) rFrom.onchange = () => { if (rFrom.value) mlSetRange(rFrom.value, rTo ? rTo.value : null); };
  if (rTo) rTo.onchange = () => { if (rTo.value) mlSetRange(rFrom ? rFrom.value : null, rTo.value); };

  // «▽ Filtri»: pannello chiuso di default, l'ultima scelta resta in questo browser.
  const fBtn = document.getElementById('ml-filtri-btn');
  if (fBtn) fBtn.onclick = () => mlFiltriApri();
  let filtriAperti = false;
  try { filtriAperti = localStorage.getItem('ml_filtri_aperti') === '1'; } catch (_) {}
  mlFiltriApri(filtriAperti);

  // Le ricerche di colonna restringono solo l'elenco delle chip: nulla cambia sulla
  // mappa finché non si seleziona qualcosa, quindi basta ridisegnare i filtri —
  // un mlRender() completo qui rifarebbe geocodifica e meteo a ogni tasto premuto.
  mlBindSearchColonna('ml-search-commesse', v => { _mlSearchCommesse = v; });
  mlBindSearchColonna('ml-search-operatori', v => { _mlSearchOperatori = v; });
  mlBindSearchColonna('ml-search-regioni', v => { _mlSearchRegioni = v; });
  mlBindSearchColonna('ml-search-cantieri', v => { _mlSearchCantieri = v; });
  mlBindSearchColonna('ml-search-tipi', v => { _mlSearchTipi = v; });
  mlCercaBind();   // «Cerca cantiere», mappa-cerca.js
}

function mlBindSearchColonna(id, setter) {
  const inp = document.getElementById(id);
  if (!inp) return;
  let t = null;
  inp.oninput = () => {
    clearTimeout(t);
    t = setTimeout(() => { setter(inp.value || ''); mlRenderFiltri(); }, 180);
  };
}

function mlShiftWeek(delta) {
  let w = _mlWeek + delta;
  let a = _mlAnno;
  if (w < 1) { a -= 1; w = weeksInYear(a); }
  else if (w > weeksInYear(a)) { a += 1; w = 1; }
  _mlAnno = a;
  _mlWeek = w;
  mlRender({});
}
