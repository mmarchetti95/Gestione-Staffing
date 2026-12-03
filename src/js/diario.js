/* ===================== DIARIO OPERATORE / CANTIERE ===================== */
/* Dalla v18.363.0. Finestra #dio-modal apribile da ovunque (pulsante «📜 Diario» in alto,
   Ctrl+K, scheda operatore della Dashboard, cassetto cantiere della Mappa). Solo admin e
   responsabili (chiave pagina 'diario' in SB_PAGINE_RESPONSABILI: ci sono domicilio, alloggi
   e ore MySond, dati personali).

   Due modi sullo stesso motore:
   - 👷 Operatore: giorno per giorno, su tutto lo storico, dove era in Griglia (commessa,
     squadra, cantieri, attività, compagni), assenze, sottotask, worklog Jira con barra oraria,
     produzione per ticket, ore MySond, alloggio, meteo osservato, note della settimana, e un
     controllo di coerenza fra le fonti (Griglia / Jira / MySond).
   - 📍 Cantiere (la ricerca al contrario): chi c'era su un cantiere/comune, giorno per giorno,
     con le ore registrate sui sottotask di quel cantiere.

   SOLA LETTURA. Fonti: pwData/pwFerie/pwFerieDettagli/pwDoppiaWeek (in memoria), indice dei
   sottotask (_cpaIndiceSottotask), Supabase controllo_produzione / mysond_ore / lg_pernotto /
   lg_struttura / pw_note_variazioni (lette per operatore, cache di sessione, «↻ Aggiorna» rilegge),
   storico meteo (msLoadRange). Jira si rilegge solo col pulsante «↻ Rileggi da Jira» di un
   giorno (jira-sync-worklogs, settimana di quel giorno, solo in memoria): le ore lette
   sostituiscono quelle salvate per quei giorni e permettono di vedere anche le ore su Jira
   senza Griglia (il Controllo Produzione ha righe solo per i giorni pianificati). */

const DIO_CP_COLONNE = 'anno,week,giorno,data_giorno,commessa,squadra,operatore,cantiere,attivita,ore_jira,ore_report,km_cad,note,jira_tickets,km_by_ticket,km_meta_by_ticket,updated_at';
const DIO_PAG = 1000;
const DIO_ORE_MIN = 0.25;        // sotto: giorno «senza ore» (come Controllo anomalie)
const DIO_TOLL_MYSOND = 0.5;     // scarto Jira/MySond tollerato (h)
const DIO_CHI_VISIBILI = 8;      // persone mostrate subito in «Chi ci è stato» (modo cantiere)
const DIO_GIORNI = ['lun', 'mar', 'mer', 'gio', 'ven', 'sab', 'dom'];
const DIO_STATI = {
  ko:      { ord: 6, label: 'Incoerente',            ico: '🔴' },
  warn:    { ord: 5, label: 'Da verificare',         ico: '🟠' },
  ignoto:  { ord: 4, label: 'Ore Jira non lette',    ico: '⚪' },
  ok:      { ord: 3, label: 'In regola',             ico: '🟢' },
  futuro:  { ord: 2, label: 'Pianificato',           ico: '🔵' },
  assente: { ord: 1, label: 'Assente',               ico: '🟣' },
  festivo: { ord: 0, label: 'Festivo',               ico: '🎌' },
};

const _dio = {
  modo: 'op', op: '', cant: '',       // cant = caNorm del cantiere
  dal: '', al: '', commessa: '', stato: '', cerca: '',
  sel: null,                           // iso del giorno aperto nel dettaglio
  dati: {},                            // nome -> { stato, cp, mysond, lg, errori }
  cantDati: {},                        // cant -> { stato, cp: { 'op|iso': [righe] }, mysond: { 'op|iso': rec } }
  live: {},                            // nome -> iso -> { hours, tickets, ts }
  liveCarico: '',                      // nome|lunedì in lettura
  comuni: null,                        // { note: [], strutture: {} }
  idx: null, idxPw: null,
  meteoChiesto: new Set(),
  locs: [],                            // loc per «Apri in Griglia» (indice nei data-*)
  msg: '',
};

function dioPuo() {
  return typeof sbCanSeePage !== 'function' || sbCanSeePage('diario');
}

/* ----------------------------- date ----------------------------- */
const _dioLunedi = {};
function _dioIso(anno, week, g) {
  const k = anno + '|' + week;
  let t = _dioLunedi[k];
  if (t == null) t = _dioLunedi[k] = isoWeekToMonday(Number(anno), Number(week)).getTime();
  return new Date(t + g * 86400000).toISOString().slice(0, 10);
}
function _dioAddGiorni(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function _dioSettimanaDi(iso) {
  const d = new Date(iso + 'T00:00:00Z');
  const w = isoWeekYear(new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  return { anno: w.year, week: w.week, g: (d.getUTCDay() + 6) % 7 };
}
function _dioOggi() {
  const t = new Date();
  return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
}
function _dioData(iso, conAnno) {
  if (!iso) return '';
  const s = _dioSettimanaDi(iso);
  return DIO_GIORNI[s.g] + ' ' + iso.slice(8, 10) + '/' + iso.slice(5, 7) + (conAnno === false ? '' : '/' + iso.slice(0, 4));
}
function _dioOre(h) {
  if (h == null || isNaN(h)) return '–';
  return (Math.round(Number(h) * 100) / 100).toLocaleString('it-IT') + ' h';
}
function _dioNum(n) {
  return (Math.round(Number(n || 0) * 100) / 100).toLocaleString('it-IT');
}
function _dioE(v) { return esc(v == null ? '' : String(v)); }

/* ----------------------------- indice dalla Griglia ----------------------------- */
/* Ricostruito all'apertura, con «↻ Aggiorna» e quando pwData viene sostituito (sync). */
function _dioIndice(forza) {
  if (!forza && _dio.idx && _dio.idxPw === pwData) return _dio.idx;
  const perOp = {}, perCant = {}, nomiCant = {}, assenze = {}, commesse = new Set();
  const push = (o, k, v) => { (o[k] || (o[k] = [])).push(v); };
  Object.keys(pwData || {}).forEach(anno => {
    if (!/^\d+$/.test(anno)) return;
    Object.keys(pwData[anno] || {}).forEach(week => {
      const data = pwData[anno][week];
      if (!/^\d+$/.test(week) || !Array.isArray(data)) return;
      data.forEach((bc, cIdx) => {
        if (!bc) return;
        if (bc.commessa) commesse.add(bc.commessa);
        (bc.squadre || []).forEach((sq, sIdx) => {
          (sq.operatori || []).forEach((op, oIdx) => {
            const nome = (op.nome || '').trim();
            if (!nome) return;
            for (let g = 0; g < 6; g++) {
              const voci = pwCellVoci((op.giorni || {})[g]);
              if (!voci.length) continue;
              const r = {
                anno: Number(anno), week: Number(week), g, iso: _dioIso(anno, week, g),
                commessa: bc.commessa || '', squadra: sq.nome || '', operatore: nome, voci, bc, sq,
                loc: { anno: Number(anno), week: Number(week), cIdx, sIdx, oIdx, day: g },
              };
              push(perOp, nome, r);
              voci.forEach(v => {
                const k = caNorm(v.cantiere);
                if (!k) return;
                push(perCant, k, { r, v });
                const n = nomiCant[k] || (nomiCant[k] = {});
                n[v.cantiere] = (n[v.cantiere] || 0) + 1;
              });
            }
          });
        });
      });
    });
  });
  // Assenze (ferie, non disponibile, festivi) di ogni settimana
  Object.keys(pwFerie || {}).forEach(anno => {
    if (!/^\d+$/.test(anno)) return;
    Object.keys(pwFerie[anno] || {}).forEach(week => {
      const fw = pwFerie[anno][week];
      if (!/^\d+$/.test(week) || !fw || typeof fw !== 'object') return;
      Object.keys(fw).forEach(nome => {
        const giorni = fw[nome] || {};
        for (let g = 0; g < 7; g++) {
          const v = giorni[g];
          if (!pwFerieTipo(v)) continue;
          const dett = (((pwFerieDettagli[anno] || {})[week] || {})[nome] || {})[g];
          const ore = Array.isArray(dett) ? dett.reduce((s, d) => s + (Number(d.ore) || 0), 0) : 0;
          push(assenze, nome, {
            iso: _dioIso(anno, week, g), anno: Number(anno), week: Number(week), g,
            tipo: pwFerieIsFestivo(v) ? 'festivo' : pwFerieTipo(v), ore,
            dett: Array.isArray(dett) ? dett : [],
            giornata: pwFerieTipo(v) !== 'ferie' || !(ore > 0 && ore < PW_FERIE_ORE_GIORNATA),
          });
        }
      });
    });
  });
  const nomeCant = {};
  Object.keys(nomiCant).forEach(k => {
    nomeCant[k] = Object.entries(nomiCant[k]).sort((a, b) => b[1] - a[1])[0][0];
  });
  let sub = {};
  try { sub = _cpaIndiceSottotask(); } catch (e) { console.warn('[diario] indice sottotask', e); }
  _dio.idx = { perOp, perCant, nomeCant, assenze, sub, commesse: [...commesse].sort((a, b) => a.localeCompare(b)) };
  _dio.idxPw = pwData;
  return _dio.idx;
}

/* Tutti i nomi selezionabili: pool (anche ex), dipendenti fornitore, chi compare in Griglia. */
function _dioNomiOperatori() {
  const s = new Set();
  (state.operatori || []).forEach(o => { const n = o.nome_esteso || o.nome_breve || o.nome; if (n) s.add(n); });
  (state.fornitori || []).forEach(f => (f.dipendenti || []).forEach(d => { if (d.nome_esteso) s.add(d.nome_esteso); }));
  Object.keys(_dioIndice().perOp).forEach(n => s.add(n));
  return [...s].sort((a, b) => a.localeCompare(b));
}

function _dioTrovaOperatore(testo) {
  const t = caNorm(testo);
  if (!t) return '';
  const nomi = _dioNomiOperatori();
  const esatto = nomi.find(n => caNorm(n) === t);
  if (esatto) return esatto;
  const parole = t.split(' ').filter(Boolean);
  const cand = nomi.filter(n => { const nn = caNorm(n); return parole.every(p => nn.includes(p)); });
  return cand.length === 1 ? cand[0] : '';
}

function _dioTrovaCantiere(testo) {
  const idx = _dioIndice();
  const t = caNorm(testo);
  if (!t) return '';
  if (idx.perCant[t]) return t;
  const cand = Object.keys(idx.perCant).filter(k => k.includes(t) || caNorm(idx.nomeCant[k]).includes(t));
  return cand.length === 1 ? cand[0] : '';
}

/* ----------------------------- letture Supabase ----------------------------- */
async function _dioPaginato(build) {
  const out = [];
  for (let p = 0; ; p++) {
    const { data, error } = await build().range(p * DIO_PAG, p * DIO_PAG + DIO_PAG - 1);
    if (error) throw error;
    (data || []).forEach(r => out.push(r));
    if (!data || data.length < DIO_PAG) break;
  }
  return out;
}

async function _dioCaricaComuni(forza) {
  if (_dio.comuni && !forza) return _dio.comuni;
  const c = { note: [], strutture: {}, errori: [] };
  const [note, str] = await Promise.allSettled([
    _dioPaginato(() => _sbClient.from('pw_note_variazioni').select('anno,week,giorno,tipo,testo,autore_nome,autore_email,created_at').order('created_at')),
    _dioPaginato(() => _sbClient.from('lg_struttura').select('id,nome,tipo,comune,provincia').order('id')),
  ]);
  if (note.status === 'fulfilled') c.note = note.value; else c.errori.push('note/variazioni non lette');
  if (str.status === 'fulfilled') str.value.forEach(s => { c.strutture[s.id] = s; }); else c.errori.push('strutture di Logistica non lette');
  _dio.comuni = c;
  return c;
}

async function _dioCaricaOperatore(nome, forza) {
  if (!nome || typeof _sbClient === 'undefined' || !_sbClient) return;
  const prima = _dio.dati[nome];
  if (prima && !forza && prima.stato !== 'errore') return;
  const d = { stato: 'carico', cp: [], mysond: {}, lg: {}, errori: [] };
  _dio.dati[nome] = d;
  dioRender();
  const [cp, ms, lg] = await Promise.allSettled([
    _dioPaginato(() => _sbClient.from('controllo_produzione').select(DIO_CP_COLONNE).eq('operatore', nome).order('data_giorno').order('id')),
    _dioPaginato(() => _sbClient.from('mysond_ore').select('data,ore,dettaglio,caricato_at').eq('operatore', nome).order('data')),
    _dioPaginato(() => _sbClient.from('lg_pernotto').select('id,notte,stato,struttura_id,commessa,squadra,note,codice_prenotazione').eq('operatore', nome).order('notte')),
    _dioCaricaComuni(forza),
  ]);
  if (_dio.dati[nome] !== d) return;   // nel frattempo riletto
  if (cp.status === 'fulfilled') d.cp = cp.value; else d.errori.push('Controllo Produzione: ' + ((cp.reason && cp.reason.message) || cp.reason));
  if (ms.status === 'fulfilled') ms.value.forEach(r => { d.mysond[r.data] = { ore: r.ore, dettaglio: Array.isArray(r.dettaglio) ? r.dettaglio : [], caricato_at: r.caricato_at }; });
  else d.errori.push('MySond: ' + ((ms.reason && ms.reason.message) || ms.reason));
  if (lg.status === 'fulfilled') lg.value.forEach(r => { d.lg[r.notte] = r; });
  else d.errori.push('Logistica: ' + ((lg.reason && lg.reason.message) || lg.reason));
  d.stato = d.errori.length && !d.cp.length ? 'errore' : 'ok';
  dioRender();
}

/* Ricerca al contrario: righe di produzione e MySond di chi è passato dal cantiere, nel periodo
   in cui ci è passato (una lettura per cantiere, poi i filtri lavorano in memoria). */
async function _dioCaricaCantiere(key, forza) {
  if (!key || typeof _sbClient === 'undefined' || !_sbClient) return;
  const prima = _dio.cantDati[key];
  if (prima && !forza && prima.stato !== 'errore') return;
  const voci = _dioIndice().perCant[key] || [];
  const d = { stato: 'carico', cp: {}, mysond: {}, errori: [] };
  _dio.cantDati[key] = d;
  if (!voci.length) { d.stato = 'ok'; dioRender(); return; }
  dioRender();
  const nomi = [...new Set(voci.map(x => x.r.operatore))];
  const isos = voci.map(x => x.r.iso).sort();
  const da = isos[0], a = isos[isos.length - 1];
  try {
    for (let i = 0; i < nomi.length; i += 40) {
      const blocco = nomi.slice(i, i + 40);
      const [cp, ms] = await Promise.all([
        _dioPaginato(() => _sbClient.from('controllo_produzione').select(DIO_CP_COLONNE).in('operatore', blocco).gte('data_giorno', da).lte('data_giorno', a).order('data_giorno').order('id')),
        _dioPaginato(() => _sbClient.from('mysond_ore').select('data,operatore,ore,dettaglio').in('operatore', blocco).gte('data', da).lte('data', a).order('data')),
      ]);
      if (_dio.cantDati[key] !== d) return;
      cp.forEach(r => { const k = r.operatore + '|' + r.data_giorno; (d.cp[k] || (d.cp[k] = [])).push(r); });
      ms.forEach(r => { d.mysond[r.operatore + '|' + r.data] = { ore: r.ore, dettaglio: Array.isArray(r.dettaglio) ? r.dettaglio : [] }; });
    }
    d.stato = 'ok';
  } catch (e) {
    d.errori.push((e && e.message) || String(e));
    d.stato = 'errore';
  }
  if (_dio.cantDati[key] === d) dioRender();
}

/* «↻ Rileggi da Jira»: worklog della settimana del giorno, solo in memoria. */
async function dioRileggiJira(nome, iso) {
  const email = ((typeof opEmailMappa === 'function' ? opEmailMappa() : {})[nome] || '').toLowerCase();
  if (!email) { showAlertModal('«' + nome + '» non ha un\'email in anagrafica: non si possono leggere i suoi worklog da Jira.'); return; }
  const s = _dioSettimanaDi(iso);
  const lun = _dioIso(s.anno, s.week, 0);
  _dio.liveCarico = nome + '|' + lun;
  _dio.msg = '';
  dioRender();
  try {
    const { data: fn, error } = await _sbClient.functions.invoke('jira-sync-worklogs', {
      body: { emails: [email], startDate: lun, endDate: _dioAddGiorni(lun, 6) },
    });
    if (error) throw new Error(await _cpEdgeErr(error, 'jira-sync-worklogs'));
    const errs = (fn && fn.errors) || {};
    if (errs[email]) throw new Error(errs[email]);
    const per = ((fn && fn.results) || {})[email] || {};
    const L = _dio.live[nome] || (_dio.live[nome] = {});
    for (let i = 0; i < 7; i++) {
      const d = _dioAddGiorni(lun, i);
      const x = per[d];
      L[d] = { hours: x ? Number(x.hours) || 0 : 0, tickets: x ? (x.tickets || []) : [], ts: Date.now() };
    }
    _dio.msg = '✓ Worklog della week ' + s.week + ' riletti da Jira (solo in questa finestra, non salvati).';
  } catch (e) {
    _dio.msg = '⚠ Lettura da Jira non riuscita: ' + ((e && e.message) || e);
  } finally {
    _dio.liveCarico = '';
    dioRender();
  }
}

/* ----------------------------- modello del giorno (operatore) ----------------------------- */
function _dioUnisciTicket(righe) {
  const lista = [];
  righe.forEach(r => _cpTlUnisciTicket(lista, r.jira_tickets));
  return lista;
}

function _dioProduzione(righe, sub) {
  const out = [];
  righe.forEach(row => {
    const kbt = row.km_by_ticket || {};
    const keys = Object.keys(kbt);
    keys.forEach(k => {
      const meta = (row.km_meta_by_ticket || {})[k] || {};
      const s = sub[k];
      out.push({ key: k, km: Number(kbt[k]) || 0, fonte: meta.fonte || '', commessa: row.commessa, cantiere: s ? s.cantiere : (row.cantiere || '') });
    });
    if (!keys.length && Number(row.km_cad) > 0) out.push({ key: '', km: Number(row.km_cad), fonte: '', commessa: row.commessa, cantiere: row.cantiere || '' });
  });
  return out;
}

function _dioGiorniOperatore(nome) {
  const idx = _dioIndice();
  const d = _dio.dati[nome] || {};
  const giorni = {};
  const G = iso => giorni[iso] || (giorni[iso] = { iso, righe: [], cp: [], assenza: null, mysond: null, lgSera: null, lgPrima: null, live: null });
  (idx.perOp[nome] || []).forEach(r => G(r.iso).righe.push(r));
  (idx.assenze[nome] || []).forEach(a => { G(a.iso).assenza = a; });
  (d.cp || []).forEach(r => G(r.data_giorno).cp.push(r));
  Object.keys(d.mysond || {}).forEach(iso => { G(iso).mysond = d.mysond[iso]; });
  Object.keys(d.lg || {}).forEach(iso => { G(iso).lgSera = d.lg[iso]; });
  const live = _dio.live[nome] || {};
  Object.keys(live).forEach(iso => { if (giorni[iso] || live[iso].hours >= DIO_ORE_MIN) G(iso).live = live[iso]; });
  Object.values(giorni).forEach(x => {
    if (!x.live && live[x.iso]) x.live = live[x.iso];
    const prima = (d.lg || {})[_dioAddGiorni(x.iso, -1)];
    if (prima) x.lgPrima = prima;
    _dioValuta(nome, x, idx);
  });
  // I festivi futuri sono messi in Ferie in anticipo per tutti (weekly-festivi.js): da soli non
  // dicono niente della persona e allungherebbero il calendario di un anno.
  const oggi = _dioOggi();
  return Object.values(giorni)
    .filter(x => !(x.iso > oggi && !x.righe.length && x.assenza && x.assenza.tipo === 'festivo' && !x.cp.length && !x.mysond && !x.lgSera))
    .sort((a, b) => b.iso.localeCompare(a.iso));
}

/* Giornata dichiarata «non lavorata» su MySond (maltempo, permesso…): nessuna ora di lavoro e
   almeno qualche ora «ORE NON LAVORATE». Giustifica un giorno in Griglia senza ore su Jira. */
function _dioNonLavorata(m) {
  return !!(m && m.lavoro < DIO_ORE_MIN && m.nonLavorate >= DIO_ORE_MIN);
}

function _dioMotivoNonLavorata(m) {
  const v = (m.voci || []).find(x => x.tipo === 'non_lavorate' && x.descrizione);
  if (!v) return '';
  const t = String(v.descrizione).trim();
  return ': «' + (t.length > 90 ? t.slice(0, 88) + '…' : t) + '»';
}

function _dioMysondTesto(m) {
  return _dioOre(m.lavoro) + ' di lavoro' + (m.viaggio ? ', ' + _dioOre(m.viaggio) + ' di viaggio' : '') + (m.nonLavorate ? ', ' + _dioOre(m.nonLavorate) + ' non lavorate' : '');
}

function _dioValuta(nome, x, idx) {
  const oggi = _dioOggi();
  const s = x.righe[0] ? { anno: x.righe[0].anno, week: x.righe[0].week, g: x.righe[0].g } : _dioSettimanaDi(x.iso);
  x.anno = s.anno; x.week = s.week; x.g = s.g;
  x.tickets = x.live ? x.live.tickets : _dioUnisciTicket(x.cp);
  const oreSalvate = x.cp.map(r => r.ore_jira).filter(v => v != null && v !== '').map(Number);
  x.oreJira = x.live ? x.live.hours : (oreSalvate.length ? Math.max(...oreSalvate) : null);
  x.prod = _dioProduzione(x.cp, idx.sub);
  x.prodTot = x.prod.reduce((t, p) => t + p.km, 0);
  x.oreReport = x.cp.reduce((t, r) => t + (Number(r.ore_report) || 0), 0);
  x.m = x.mysond ? cpaMysondRipartisci(x.mysond) : null;
  x.cantieri = [...new Set(x.righe.flatMap(r => r.voci.map(v => v.cantiere)))];
  x.commesse = [...new Set(x.righe.map(r => r.commessa).concat(x.cp.map(r => r.commessa)).filter(Boolean))];
  const avvisi = x.avvisi = [];
  const pian = x.righe.length > 0;
  const ass = x.assenza;
  const assGiornata = !!(ass && ass.giornata);
  const passato = x.iso < oggi;
  const h = x.oreJira;
  if (pian && assGiornata) avvisi.push({ liv: 'warn', testo: 'In Griglia ma segnato ' + (ass.tipo === 'festivo' ? 'festivo' : ass.tipo === 'ferie' ? 'in ferie' : 'non disponibile') + ' in Ferie.' });
  if (passato) {
    if (pian && !assGiornata) {
      if (h == null) avvisi.push({ liv: 'ignoto', testo: 'Ore Jira non ancora sincronizzate per questo giorno: usa «↻ Rileggi da Jira».' });
      else if (h < DIO_ORE_MIN) {
        if (_dioNonLavorata(x.m)) avvisi.push({ liv: 'info', testo: 'Nessuna ora su Jira, ma su MySond è una giornata non lavorata (' + _dioOre(x.m.nonLavorate) + ')' + _dioMotivoNonLavorata(x.m) + '.' });
        else avvisi.push({ liv: 'ko', testo: 'In Griglia ma nessuna ora registrata su Jira' + (x.m ? ' (MySond: ' + _dioMysondTesto(x.m) + ')' : '') + '.' });
      }
    }
    if (!pian && h != null && h >= DIO_ORE_MIN && !assGiornata) avvisi.push({ liv: 'ko', testo: _dioOre(h) + ' su Jira ma nessun cantiere in Griglia.' });
    if (assGiornata && ass.tipo !== 'festivo' && h != null && h >= DIO_ORE_MIN) avvisi.push({ liv: 'warn', testo: 'Segnato assente ma con ' + _dioOre(h) + ' su Jira.' });
    if (x.m && h != null) {
      const sc = cpaMysondScarto(h, x.m, DIO_TOLL_MYSOND);
      if (sc && !(h < DIO_ORE_MIN && _dioNonLavorata(x.m))) avvisi.push({ liv: 'warn', testo: 'Jira ' + _dioOre(h) + ' contro MySond ' + _dioMysondTesto(x.m) + '.' });
    }
    if (x.m && !pian && !ass && x.m.lavoro >= DIO_ORE_MIN) avvisi.push({ liv: 'warn', testo: _dioOre(x.m.lavoro) + ' di lavoro su MySond ma nessun cantiere in Griglia.' });
  }
  const cantSet = new Set(x.cantieri.map(caNorm));
  (x.tickets || []).forEach(t => {
    const sb = idx.sub[t.key];
    if (!sb || sb.operatore !== nome) return;
    if (sb.giorno != null) {
      const isoSub = _dioIso(sb.anno, sb.week, sb.giorno);
      if (isoSub !== x.iso) { avvisi.push({ liv: 'warn', testo: 'Ore sul sottotask ' + t.key + ' che in Griglia è del ' + _dioData(isoSub) + '.' }); return; }
    }
    if (pian && !cantSet.has(caNorm(sb.cantiere))) avvisi.push({ liv: 'warn', testo: 'Ore sul sottotask ' + t.key + ' di «' + sb.cantiere + '», che quel giorno non era in Griglia.' });
  });
  if (x.prod.some(p => p.fonte === 'jira')) avvisi.push({ liv: 'info', testo: 'Produzione presa da Jira e non ancora verificata (👁).' });
  let st;
  if (!passato && x.iso !== oggi) st = pian ? 'futuro' : (ass ? (ass.tipo === 'festivo' ? 'festivo' : 'assente') : 'futuro');
  else {
    const peggiore = avvisi.filter(a => DIO_STATI[a.liv]).sort((a, b) => DIO_STATI[b.liv].ord - DIO_STATI[a.liv].ord)[0];
    if (peggiore && (peggiore.liv === 'ko' || peggiore.liv === 'warn')) st = peggiore.liv;
    else if (!pian && ass) st = ass.tipo === 'festivo' ? 'festivo' : 'assente';
    else if (x.iso === oggi) st = 'futuro';
    else if (peggiore) st = peggiore.liv;
    else st = 'ok';
  }
  x.stato = st;
}

/* ----------------------------- modello del giorno (cantiere) ----------------------------- */
function _dioGiorniCantiere(key) {
  const idx = _dioIndice();
  const d = _dio.cantDati[key] || { cp: {}, mysond: {} };
  const oggi = _dioOggi();
  const giorni = {};
  (idx.perCant[key] || []).forEach(({ r, v }) => {
    const x = giorni[r.iso] || (giorni[r.iso] = { iso: r.iso, anno: r.anno, week: r.week, g: r.g, presenze: [] });
    let p = x.presenze.find(y => y.r === r);
    if (!p) { p = { r, voci: [] }; x.presenze.push(p); }
    p.voci.push(v);
  });
  Object.values(giorni).forEach(x => {
    x.commesse = [...new Set(x.presenze.map(p => p.r.commessa))];
    x.oreCant = 0; x.prodCant = 0; let letti = 0, conOre = 0;
    x.presenze.forEach(p => {
      const righe = d.cp[p.r.operatore + '|' + x.iso] || [];
      const live = (_dio.live[p.r.operatore] || {})[x.iso];
      const tickets = live ? live.tickets : _dioUnisciTicket(righe);
      const oreGiorno = live ? live.hours : (righe.map(r => r.ore_jira).filter(v => v != null).map(Number).reduce((a, b) => Math.max(a, b), -1));
      const soloQui = _dioCantieriDiPresenza(p.r).every(c => caNorm(c) === key);
      p.tickets = tickets.filter(t => {
        const sb = idx.sub[t.key];
        if (sb) return caNorm(sb.cantiere) === key;
        return soloQui;   // ticket senza sottotask in Griglia: suo solo se quel giorno aveva solo questo cantiere
      });
      p.oreCant = p.tickets.reduce((t, k) => t + (Number(k.hours) || 0), 0);
      p.oreGiorno = oreGiorno >= 0 ? oreGiorno : null;
      p.prod = _dioProduzione(righe, idx.sub).filter(q => caNorm(q.cantiere) === key);
      p.prodTot = p.prod.reduce((t, q) => t + q.km, 0);
      p.mysond = d.mysond[p.r.operatore + '|' + x.iso] || null;
      p.m = p.mysond ? cpaMysondRipartisci(p.mysond) : null;
      p.nonLavorata = p.oreCant < DIO_ORE_MIN && _dioNonLavorata(p.m);   // maltempo ecc.: giustificato
      if (p.oreGiorno != null) letti++;
      if (p.oreCant >= DIO_ORE_MIN || p.nonLavorata) conOre++;
      x.oreCant += p.oreCant;
      x.prodCant += p.prodTot;
    });
    x.presenze.sort((a, b) => (a.r.squadra || '').localeCompare(b.r.squadra || '') || a.r.operatore.localeCompare(b.r.operatore));
    if (x.iso >= oggi) x.stato = 'futuro';
    else if (!letti) x.stato = 'ignoto';
    else if (conOre === x.presenze.length) x.stato = 'ok';
    else x.stato = conOre ? 'warn' : 'ko';
  });
  return Object.values(giorni).sort((a, b) => b.iso.localeCompare(a.iso));
}

function _dioCantieriDiPresenza(r) {
  return r.voci.map(v => v.cantiere);
}

/* ----------------------------- filtri ----------------------------- */
function _dioNelPeriodo(iso) {
  return (!_dio.dal || iso >= _dio.dal) && (!_dio.al || iso <= _dio.al);
}

function _dioFiltraOp(giorni) {
  const q = caNorm(_dio.cerca);
  return giorni.filter(x => {
    if (!_dioNelPeriodo(x.iso)) return false;
    if (_dio.commessa && !x.commesse.includes(_dio.commessa)) return false;
    if (_dio.stato === 'lavorati' && !x.righe.length) return false;
    if (_dio.stato === 'assenze' && !(x.assenza && x.assenza.tipo !== 'festivo')) return false;
    if (_dio.stato === 'controllo' && x.stato !== 'ko' && x.stato !== 'warn') return false;
    if (_dio.stato === 'ignoto' && x.stato !== 'ignoto') return false;
    if (q) {
      const testo = caNorm([
        x.righe.map(r => [r.commessa, r.squadra, r.voci.map(v => v.cantiere + ' ' + v.attivita).join(' '), _dioCompagni(r).join(' ')].join(' ')).join(' '),
        (x.tickets || []).map(t => t.key + ' ' + (t.summary || '')).join(' '),
        x.assenza ? x.assenza.tipo + ' ' + x.assenza.dett.map(d => d.descrizione || '').join(' ') : '',
        x.m ? x.m.voci.map(v => v.commessa + ' ' + v.attivita + ' ' + v.descrizione).join(' ') : '',
      ].join(' '));
      if (!q.split(' ').every(p => testo.includes(p))) return false;
    }
    return true;
  });
}

function _dioFiltraCant(giorni) {
  const q = caNorm(_dio.cerca);
  return giorni.filter(x => {
    if (!_dioNelPeriodo(x.iso)) return false;
    if (_dio.commessa && !x.commesse.includes(_dio.commessa)) return false;
    if (_dio.stato === 'controllo' && x.stato !== 'ko' && x.stato !== 'warn') return false;
    if (_dio.stato === 'ignoto' && x.stato !== 'ignoto') return false;
    if (q) {
      const testo = caNorm(x.presenze.map(p => p.r.operatore + ' ' + p.r.squadra + ' ' + p.r.commessa + ' ' + p.voci.map(v => v.attivita).join(' ') + ' ' + (p.tickets || []).map(t => t.key).join(' ')).join(' '));
      if (!q.split(' ').every(p => testo.includes(p))) return false;
    }
    return true;
  });
}

function _dioCompagni(r) {
  return (r.sq.operatori || []).filter(o => (o.nome || '').trim() && (o.nome || '').trim() !== r.operatore && pwCellVoci((o.giorni || {})[r.g]).length)
    .map(o => o.nome.trim());
}

/* ----------------------------- finestra ----------------------------- */
function _dioModal() {
  let m = document.getElementById('dio-modal');
  if (m) return m;
  m = document.createElement('div');
  m.id = 'dio-modal';
  m.className = 'no-print';
  m.setAttribute('role', 'dialog');
  m.setAttribute('aria-modal', 'true');
  m.setAttribute('aria-label', 'Diario operatore');
  m.innerHTML =
    '<div class="dio-box">' +
      '<div class="dio-head">' +
        '<div class="dio-head-tit"><div class="dio-tit">📜 Diario</div><div class="dio-sub" id="dio-sub"></div></div>' +
        '<div class="dio-seg" role="tablist">' +
          '<button type="button" data-dio-modo="op" data-help-key="dio-modo-op">👷 Operatore</button>' +
          '<button type="button" data-dio-modo="cant" data-help-key="dio-modo-cant">📍 Cantiere</button>' +
        '</div>' +
        '<button type="button" class="dio-chiudi" data-dio-chiudi="1">Chiudi</button>' +
      '</div>' +
      '<div class="dio-bar">' +
        '<button type="button" class="dio-pick" id="dio-pick-op" data-dio-scegli="op" data-help-key="dio-scegli-op"><span>👷</span><span class="dio-pick-v" id="dio-op"></span><span class="dio-pick-ch">▾</span></button>' +
        '<button type="button" class="dio-pick" id="dio-pick-cant" data-dio-scegli="cant" data-help-key="dio-scegli-cant"><span>📍</span><span class="dio-pick-v" id="dio-cant"></span><span class="dio-pick-ch">▾</span></button>' +
        '<label class="dio-lab">Dal <input id="dio-dal" type="date"></label>' +
        '<label class="dio-lab">Al <input id="dio-al" type="date"></label>' +
        '<span class="dio-rng">' +
          '<button type="button" data-dio-range="30">30 gg</button>' +
          '<button type="button" data-dio-range="90">3 mesi</button>' +
          '<button type="button" data-dio-range="365">12 mesi</button>' +
          '<button type="button" data-dio-range="tutto">Tutto</button>' +
        '</span>' +
        '<select id="dio-commessa" aria-label="Commessa"></select>' +
        '<select id="dio-stato" aria-label="Giorni"></select>' +
        '<input id="dio-cerca" type="text" class="dio-cerca" placeholder="Filtra: cantiere, attività, ticket, collega…" autocomplete="off">' +
        '<button type="button" class="btn-sec dio-btn" id="dio-export" data-help-key="dio-export">⬇ Excel</button>' +
        '<button type="button" class="btn-sec dio-btn" id="dio-aggiorna" data-help-key="dio-aggiorna">↻ Aggiorna</button>' +
      '</div>' +
      '<div id="dio-status" class="dio-status"></div>' +
      '<div id="dio-kpi" class="dio-kpi"></div>' +
      '<div id="dio-cal" class="dio-cal"></div>' +
      '<div class="dio-main"><div id="dio-lista" class="dio-lista"></div><div id="dio-dett" class="dio-dett"></div></div>' +
    '</div>';
  document.body.appendChild(m);
  m.addEventListener('mousedown', e => { if (e.target === m) dioChiudi(); });
  m.addEventListener('click', _dioClick);
  const q = id => m.querySelector('#' + id);
  q('dio-dal').addEventListener('change', () => { _dio.dal = q('dio-dal').value || ''; dioRender(); });
  q('dio-al').addEventListener('change', () => { _dio.al = q('dio-al').value || ''; dioRender(); });
  q('dio-commessa').addEventListener('change', () => { _dio.commessa = q('dio-commessa').value; dioRender(); });
  q('dio-stato').addEventListener('change', () => { _dio.stato = q('dio-stato').value; dioRender(); });
  let t = null;
  q('dio-cerca').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { _dio.cerca = q('dio-cerca').value; dioRender(); }, 200); });
  q('dio-export').addEventListener('click', dioEsporta);
  q('dio-aggiorna').addEventListener('click', dioAggiorna);
  return m;
}

function dioAperto() {
  const m = document.getElementById('dio-modal');
  return !!(m && m.style.display === 'flex');
}

/* opts: { op, cant, iso, dal, al } — op/cant = nome (cant anche testo libero, risolto sull'indice);
   dal/al (aaaa-mm-gg) impostano il periodo, altrimenti resta quello di prima. */
function dioApri(opts) {
  if (!dioPuo()) return;
  opts = opts || {};
  const m = _dioModal();
  _dioIndice(true);
  if (opts.op) { _dio.modo = 'op'; _dio.op = opts.op; }
  if (opts.cant) { _dio.modo = 'cant'; _dio.cant = _dioTrovaCantiere(opts.cant) || caNorm(opts.cant); }
  _dio.sel = opts.iso || null;
  if (opts.dal !== undefined || opts.al !== undefined) { _dio.dal = opts.dal || ''; _dio.al = opts.al || ''; }
  else if (opts.iso && !_dioNelPeriodo(opts.iso)) { _dio.dal = ''; _dio.al = ''; }
  _dio.msg = '';
  m.style.display = 'flex';
  _dioRiempiElenchi();
  _dioPickTesti(m);
  m.querySelector('#dio-dal').value = _dio.dal;
  m.querySelector('#dio-al').value = _dio.al;
  m.querySelector('#dio-cerca').value = _dio.cerca;
  if (_dio.modo === 'op' && _dio.op) _dioCaricaOperatore(_dio.op);
  if (_dio.modo === 'cant' && _dio.cant) _dioCaricaCantiere(_dio.cant);
  dioRender();
  // Nessuno scelto: si apre subito la finestra di scelta
  if (_dio.modo === 'op' ? !_dio.op : !_dio.cant) setTimeout(() => dioScegliApri(_dio.modo), 0);
}

function dioApriOperatore(nome, iso) { dioApri({ op: nome, iso: iso || null }); }
function dioApriCantiere(nome, iso) { dioApri({ cant: nome, iso: iso || null }); }

/* Diario dell'operatore filtrato su un mese (mese 0..11), dal 1° all'ultimo giorno. */
function dioApriOperatoreMese(nome, anno, mese) {
  const mm = String(mese + 1).padStart(2, '0');
  const ultimo = new Date(Date.UTC(anno, mese + 1, 0)).getUTCDate();
  dioApri({ op: nome, dal: anno + '-' + mm + '-01', al: anno + '-' + mm + '-' + String(ultimo).padStart(2, '0') });
}

function dioChiudi() {
  const m = document.getElementById('dio-modal');
  if (m) m.style.display = 'none';
  dioScegliChiudi();
}

function dioAggiorna() {
  _dioIndice(true);
  _dioRiempiElenchi();
  _dio.meteoChiesto.clear();
  _dio.comuni = null;
  if (_dio.modo === 'op' && _dio.op) _dioCaricaOperatore(_dio.op, true);
  else if (_dio.modo === 'cant' && _dio.cant) _dioCaricaCantiere(_dio.cant, true);
  else dioRender();
}

function _dioImpostaOperatore(nome, iso) {
  _dio.modo = 'op';
  _dio.op = nome;
  _dio.sel = iso || null;
  _dio.msg = '';
  _dioPickTesti(_dioModal());
  _dioCaricaOperatore(nome);
  dioRender();
}

function _dioImpostaCantiere(key, iso) {
  _dio.modo = 'cant';
  _dio.cant = key;
  _dio.sel = iso || null;
  _dio.msg = '';
  _dioPickTesti(_dioModal());
  _dioCaricaCantiere(key);
  dioRender();
}

/* Testo dei due campi (operatore / cantiere scelto, o l'invito a sceglierlo). */
function _dioPickTesti(m) {
  if (!m) return;
  const op = m.querySelector('#dio-op'), ca = m.querySelector('#dio-cant');
  op.textContent = _dio.op || 'Scegli operatore…';
  op.classList.toggle('vuoto', !_dio.op);
  ca.textContent = _dio.cant ? (_dioIndice().nomeCant[_dio.cant] || _dio.cant) : 'Scegli cantiere…';
  ca.classList.toggle('vuoto', !_dio.cant);
}

/* L'elenco è costruito all'apertura della finestra di scelta (dioScegliApri): qui solo il testo dei campi. */
function _dioRiempiElenchi() {
  _dioPickTesti(document.getElementById('dio-modal'));
}

/* ----------------------------- finestra di scelta -----------------------------
   Come «Seleziona operatore» della Griglia (stesse classi .op-modal-*), ma serve solo a
   scegliere il nome: niente disponibilità della settimana. Sopra il Diario (z-index 99964). */
const _dioSc = { modo: 'op', cerca: '', commessa: '', ord: 'nome', voci: [] };

function _dioScVociOperatori() {
  const idx = _dioIndice();
  const attivi = new Set((typeof getOperatoriAttivi === 'function' ? getOperatoriAttivi() : (state.operatori || []))
    .map(o => o.nome_esteso || o.nome_breve || o.nome).filter(Boolean));
  const opDi = {};
  (state.operatori || []).forEach(o => { const n = o.nome_esteso || o.nome_breve || o.nome; if (n) opDi[n] = o; });
  const fornDi = {};
  (state.fornitori || []).forEach(f => (f.dipendenti || []).forEach(d => { if (d.nome_esteso && !opDi[d.nome_esteso]) fornDi[d.nome_esteso] = f.nome || 'Fornitore'; }));
  return _dioNomiOperatori().map(nome => {
    const righe = idx.perOp[nome] || [];
    let ultimo = '', comm = '';
    const commesse = new Set();
    righe.forEach(r => { commesse.add(r.commessa); if (r.iso > ultimo) { ultimo = r.iso; comm = r.commessa; } });
    const op = opDi[nome];
    const gruppo = fornDi[nome] ? 'forn' : attivi.has(nome) ? 'pool' : 'ex';
    const meta = [];
    if (fornDi[nome]) meta.push('🏢 ' + fornDi[nome]);
    else if (gruppo === 'ex') meta.push(op ? 'ex collega' : 'non in anagrafica');
    if (op && (op.provincia || op.regione)) meta.push('📍 ' + [op.provincia, op.regione].filter(Boolean).join(', '));
    if (ultimo) meta.push('ultimo giorno in Griglia ' + _dioData(ultimo) + (comm ? ' · ' + comm : ''));
    else meta.push('mai in Griglia');
    return { chiave: nome, nome, gruppo, meta, giorni: righe.length, ultimo, commesse, testo: caNorm(nome + ' ' + (fornDi[nome] || '')) };
  });
}

function _dioScVociCantieri() {
  const idx = _dioIndice();
  return Object.keys(idx.perCant).map(k => {
    const voci = idx.perCant[k];
    let ultimo = '', primo = '';
    const commesse = new Set(), persone = new Set();
    voci.forEach(x => {
      commesse.add(x.r.commessa); persone.add(x.r.operatore);
      if (x.r.iso > ultimo) ultimo = x.r.iso;
      if (!primo || x.r.iso < primo) primo = x.r.iso;
    });
    const nome = idx.nomeCant[k] || k;
    const meta = [
      [...commesse].filter(Boolean).join(', '),
      voci.length + ' giornate-persona · ' + persone.size + (persone.size === 1 ? ' persona' : ' persone'),
      primo === ultimo ? _dioData(ultimo) : _dioData(primo) + ' → ' + _dioData(ultimo),
    ].filter(Boolean);
    return { chiave: k, nome, gruppo: ultimo >= _dioAddGiorni(_dioOggi(), -_dioSettimanaDi(_dioOggi()).g) ? 'ora' : 'prima', meta, giorni: voci.length, ultimo, commesse, testo: caNorm(nome + ' ' + [...commesse].join(' ')) };
  });
}

const DIO_SC_GRUPPI = {
  op: [['pool', 'Pool operatori', 'libero'], ['forn', 'Dipendenti fornitori', 'ferie_parziale'], ['ex', 'Ex colleghi e altri nomi trovati in Griglia', 'nessuno']],
  cant: [['ora', 'In Griglia da questa settimana in poi', 'libero'], ['prima', 'Solo nelle settimane passate', 'nessuno']],
};
const DIO_SC_MAX = 400;

function dioScegliApri(modo) {
  dioScegliChiudi();
  _dioSc.modo = modo === 'cant' ? 'cant' : 'op';
  _dioSc.cerca = '';
  _dioSc.voci = _dioSc.modo === 'op' ? _dioScVociOperatori() : _dioScVociCantieri();
  const commesse = _dioIndice().commesse;
  const bg = document.createElement('div');
  bg.className = 'op-modal-backdrop';
  bg.id = 'dio-scegli';
  bg.style.zIndex = '99964';
  bg.innerHTML =
    '<div class="op-modal dio-sc" role="dialog" aria-modal="true">' +
      '<div class="op-modal-header"><span>' + (_dioSc.modo === 'op' ? '👷 Scegli operatore' : '📍 Scegli cantiere') + '</span>' +
        '<button type="button" class="op-modal-close" data-dio-sc-chiudi="1" aria-label="Chiudi">×</button></div>' +
      '<div class="op-modal-filtri">' +
        '<select class="op-modal-select" id="dio-sc-comm" title="' + (_dioSc.modo === 'op' ? 'Solo chi ha lavorato su questa commessa' : 'Solo i cantieri di questa commessa') + '">' +
          '<option value="">Tutte le commesse</option>' +
          commesse.map(c => '<option value="' + _dioE(c) + '"' + (c === _dioSc.commessa ? ' selected' : '') + '>' + _dioE(c) + '</option>').join('') +
        '</select>' +
        '<select class="op-modal-select" id="dio-sc-ord" title="Ordine">' +
          '<option value="nome"' + (_dioSc.ord === 'nome' ? ' selected' : '') + '>Ordina per nome</option>' +
          '<option value="recenti"' + (_dioSc.ord === 'recenti' ? ' selected' : '') + '>Più recenti in Griglia</option>' +
          '<option value="giorni"' + (_dioSc.ord === 'giorni' ? ' selected' : '') + '>Più giornate in Griglia</option>' +
        '</select>' +
      '</div>' +
      '<input type="text" class="op-modal-search" id="dio-sc-cerca" autocomplete="off" spellcheck="false" placeholder="' +
        (_dioSc.modo === 'op' ? '🔍 Cerca per nome o fornitore…' : '🔍 Cerca cantiere / comune o commessa…') + '">' +
      '<div class="op-modal-list" id="dio-sc-lista"></div>' +
      '<div class="op-modal-legend" id="dio-sc-piede"></div>' +
    '</div>';
  document.body.appendChild(bg);
  bg.addEventListener('mousedown', e => { if (e.target === bg) dioScegliChiudi(); });
  bg.addEventListener('click', e => {
    if (e.target.closest('[data-dio-sc-chiudi]')) { dioScegliChiudi(); return; }
    const it = e.target.closest('[data-dio-sc]');
    if (it) _dioScScegli(it.dataset.dioSc);
  });
  const cerca = bg.querySelector('#dio-sc-cerca');
  cerca.addEventListener('input', () => { _dioSc.cerca = cerca.value; _dioScRender(); });
  cerca.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.stopPropagation(); dioScegliChiudi(); }
    if (e.key === 'Enter') { const p = bg.querySelector('[data-dio-sc]'); if (p) _dioScScegli(p.dataset.dioSc); }
  });
  bg.querySelector('#dio-sc-comm').addEventListener('change', e => { _dioSc.commessa = e.target.value; _dioScRender(); });
  bg.querySelector('#dio-sc-ord').addEventListener('change', e => { _dioSc.ord = e.target.value; _dioScRender(); });
  _dioScRender();
  setTimeout(() => cerca.focus(), 30);
}

function dioScegliChiudi() {
  const bg = document.getElementById('dio-scegli');
  if (bg) bg.remove();
}

function _dioScScegli(chiave) {
  dioScegliChiudi();
  if (_dioSc.modo === 'op') _dioImpostaOperatore(chiave);
  else _dioImpostaCantiere(chiave);
}

function _dioScRender() {
  const bg = document.getElementById('dio-scegli');
  if (!bg) return;
  const parole = caNorm(_dioSc.cerca).split(' ').filter(Boolean);
  const scelto = _dioSc.modo === 'op' ? _dio.op : _dio.cant;
  let voci = _dioSc.voci.filter(v => (!_dioSc.commessa || v.commesse.has(_dioSc.commessa)) && parole.every(p => v.testo.includes(p)));
  const perNome = (a, b) => a.nome.localeCompare(b.nome);
  if (_dioSc.ord === 'recenti') voci.sort((a, b) => (b.ultimo || '').localeCompare(a.ultimo || '') || perNome(a, b));
  else if (_dioSc.ord === 'giorni') voci.sort((a, b) => b.giorni - a.giorni || perNome(a, b));
  else voci.sort(perNome);
  const tot = voci.length;
  const troppi = tot > DIO_SC_MAX;
  if (troppi) voci = voci.slice(0, DIO_SC_MAX);
  let html = '';
  DIO_SC_GRUPPI[_dioSc.modo].forEach(g => {
    const qui = voci.filter(v => v.gruppo === g[0]);
    if (!qui.length) return;
    html += '<div class="dio-sc-grp">' + _dioE(g[1]) + ' <span>' + qui.length + '</span></div>';
    html += qui.map(v =>
      '<div class="op-modal-item stato-' + g[2] + (v.chiave === scelto ? ' is-selected' : '') + '" data-dio-sc="' + _dioE(v.chiave) + '">' +
        '<div class="op-modal-dot stato-' + g[2] + '"></div>' +
        '<div class="op-modal-item-body"><div class="op-modal-item-nome">' + _dioE(v.nome) + '</div>' +
        '<div class="op-modal-item-meta">' + v.meta.map(x => '<span>' + _dioE(x) + '</span>').join('') + '</div></div>' +
        (v.chiave === scelto ? '<span class="op-modal-tag stato-libero">APERTO</span>' : '') +
      '</div>').join('');
  });
  if (!tot) html = '<div class="op-modal-item stato-nessuno">' + (_dioSc.modo === 'op' ? 'Nessun operatore' : 'Nessun cantiere in Griglia') + ' con questi filtri.</div>';
  bg.querySelector('#dio-sc-lista').innerHTML = html;
  bg.querySelector('#dio-sc-piede').textContent = troppi
    ? 'Mostrati i primi ' + DIO_SC_MAX + ' su ' + tot + ': scrivi per restringere. Invio = sceglie il primo.'
    : tot + (_dioSc.modo === 'op' ? (tot === 1 ? ' operatore' : ' operatori') : (tot === 1 ? ' cantiere' : ' cantieri')) + ' · Invio = sceglie il primo · Esc = chiude';
}

function _dioClick(e) {
  const el = e.target.closest('[data-dio-chiudi],[data-dio-scegli],[data-dio-modo],[data-dio-range],[data-dio-giorno],[data-dio-griglia],[data-dio-vai-op],[data-dio-vai-cant],[data-dio-rileggi],[data-dio-storico]');
  if (!el) return;
  const ds = el.dataset;
  if (ds.dioChiudi) { dioChiudi(); return; }
  if (ds.dioScegli) { dioScegliApri(ds.dioScegli); return; }
  if (ds.dioModo) {
    _dio.modo = ds.dioModo;
    _dio.sel = null; _dio.msg = '';
    if (_dio.modo === 'op' && _dio.op) _dioCaricaOperatore(_dio.op);
    if (_dio.modo === 'cant' && _dio.cant) _dioCaricaCantiere(_dio.cant);
    dioRender();
    if (_dio.modo === 'op' ? !_dio.op : !_dio.cant) dioScegliApri(_dio.modo);
    return;
  }
  if (ds.dioRange) {
    const oggi = _dioOggi();
    if (ds.dioRange === 'tutto') { _dio.dal = ''; _dio.al = ''; }
    else { _dio.dal = _dioAddGiorni(oggi, -Number(ds.dioRange)); _dio.al = ''; }
    document.getElementById('dio-dal').value = _dio.dal;
    document.getElementById('dio-al').value = _dio.al;
    dioRender();
    return;
  }
  if (ds.dioGiorno) { _dio.sel = ds.dioGiorno; dioRender(); const dt = document.getElementById('dio-dett'); if (dt) dt.scrollTop = 0; return; }
  if (ds.dioGriglia != null) {
    const loc = _dio.locs[Number(ds.dioGriglia)];
    if (loc) { dioChiudi(); mlGoToGriglia(loc); }
    return;
  }
  if (ds.dioVaiOp) { _dioImpostaOperatore(ds.dioVaiOp, ds.dioIso || null); return; }
  if (ds.dioVaiCant) { const k = _dioTrovaCantiere(ds.dioVaiCant) || caNorm(ds.dioVaiCant); _dioImpostaCantiere(k, ds.dioIso || null); return; }
  if (ds.dioRileggi) { dioRileggiJira(_dio.op, ds.dioRileggi); return; }
  if (ds.dioStorico) { msOpenStoricoCantiere(ds.dioStorico); return; }
}

/* ----------------------------- render ----------------------------- */
function dioRender() {
  if (!dioAperto()) return;
  const m = document.getElementById('dio-modal');
  _dio.locs = [];
  m.querySelectorAll('[data-dio-modo]').forEach(b => b.classList.toggle('on', b.dataset.dioModo === _dio.modo));
  m.querySelector('#dio-pick-op').style.display = _dio.modo === 'op' ? '' : 'none';
  m.querySelector('#dio-pick-cant').style.display = _dio.modo === 'cant' ? '' : 'none';
  m.querySelector('#dio-sub').textContent = _dio.modo === 'op'
    ? 'Dove è stato e cosa ha fatto un operatore, giorno per giorno: Griglia, assenze, Jira, produzione, MySond, alloggio. Sola lettura.'
    : 'Chi c\'era su un cantiere, giorno per giorno, con le ore registrate sui sottotask di quel cantiere. Sola lettura.';
  // Commesse e stati
  const idx = _dioIndice();
  const selC = m.querySelector('#dio-commessa');
  selC.innerHTML = '<option value="">Tutte le commesse</option>' + idx.commesse.map(c => '<option value="' + _dioE(c) + '"' + (c === _dio.commessa ? ' selected' : '') + '>' + _dioE(c) + '</option>').join('');
  const stati = _dio.modo === 'op'
    ? [['', 'Tutti i giorni'], ['lavorati', 'Solo giorni in Griglia'], ['assenze', 'Solo assenze'], ['controllo', '🔴🟠 Da controllare'], ['ignoto', '⚪ Ore Jira non lette']]
    : [['', 'Tutti i giorni'], ['controllo', '🔴🟠 Senza ore sul cantiere'], ['ignoto', '⚪ Ore Jira non lette']];
  if (!stati.some(s => s[0] === _dio.stato)) _dio.stato = '';
  m.querySelector('#dio-stato').innerHTML = stati.map(s => '<option value="' + s[0] + '"' + (s[0] === _dio.stato ? ' selected' : '') + '>' + s[1] + '</option>').join('');
  m.querySelectorAll('[data-dio-range]').forEach(b => {
    const v = b.dataset.dioRange;
    const on = v === 'tutto' ? (!_dio.dal && !_dio.al) : (!_dio.al && _dio.dal === _dioAddGiorni(_dioOggi(), -Number(v)));
    b.classList.toggle('on', on);
  });

  if (_dio.modo === 'op') _dioRenderOp(m); else _dioRenderCant(m);
}

function _dioStatus(m, testo) {
  const st = m.querySelector('#dio-status');
  const parti = [testo, _dio.msg].filter(Boolean);
  st.innerHTML = parti.map(p => '<span>' + _dioE(p) + '</span>').join('');
  st.style.display = parti.length ? '' : 'none';
}

function _dioVuoto(m, testo) {
  m.querySelector('#dio-kpi').innerHTML = '';
  m.querySelector('#dio-cal').innerHTML = '';
  m.querySelector('#dio-lista').innerHTML = '<div class="dio-vuoto">' + testo + '</div>';
  m.querySelector('#dio-dett').innerHTML = '';
}

function _dioKpiHtml(kpi) {
  return kpi.map(k => '<div class="dio-k"' + (k[2] ? ' title="' + _dioE(k[2]) + '"' : '') + '><div class="dio-k-v">' + k[1] + '</div><div class="dio-k-l">' + _dioE(k[0]) + '</div></div>').join('');
}

function _dioChip(stato) {
  const s = DIO_STATI[stato];
  return s ? '<span class="dio-chip dio-s-' + stato + '">' + s.label + '</span>' : '';
}

/* Calendario a quadretti: una colonna per settimana ISO, una riga per giorno (lun–dom). */
function _dioCalendarioHtml(giorni) {
  if (!giorni.length) return '';
  const per = {};
  giorni.forEach(x => { per[x.iso] = x; });
  const isos = giorni.map(x => x.iso).sort();
  let da = _dio.dal || isos[0], a = _dio.al || isos[isos.length - 1];
  if (a < da) a = da;
  const s0 = _dioSettimanaDi(da);
  let lun = _dioAddGiorni(da, -s0.g);
  const col = [];
  let n = 0;
  while (lun <= a && n++ < 600) {
    const s = _dioSettimanaDi(lun);
    const mese = lun.slice(5, 7) !== _dioAddGiorni(lun, -7).slice(5, 7) || !col.length;
    let celle = '';
    for (let g = 0; g < 7; g++) {
      const iso = _dioAddGiorni(lun, g);
      const x = per[iso];
      const fuori = iso < da || iso > a;
      const cls = 'dio-cc' + (x ? ' dio-s-' + x.stato : '') + (fuori ? ' fuori' : '') + (iso === _dio.sel ? ' sel' : '') + (g >= 5 ? ' we' : '');
      const tit = _dioData(iso) + (x ? ' · ' + (DIO_STATI[x.stato] ? DIO_STATI[x.stato].label : '') + (x.cantieri ? (x.cantieri.length ? ' · ' + x.cantieri.join(', ') : '') : ' · ' + x.presenze.length + ' persone') : '');
      celle += x ? '<button type="button" class="' + cls + '" data-dio-giorno="' + iso + '" title="' + _dioE(tit) + '"></button>' : '<span class="' + cls + '" title="' + _dioE(_dioData(iso)) + '"></span>';
    }
    col.push('<div class="dio-ccol"><div class="dio-cm">' + (mese ? _dioMese(lun) : '') + '</div>' + celle + '<div class="dio-cw">' + s.week + '</div></div>');
    lun = _dioAddGiorni(lun, 7);
  }
  const leg = ['ok', 'warn', 'ko', 'ignoto', 'futuro', 'assente', 'festivo'].map(k => '<span><i class="dio-s-' + k + '"></i>' + DIO_STATI[k].label + '</span>').join('');
  return '<div class="dio-cal-in"><div class="dio-ccol dio-cgg"><div class="dio-cm"></div>' + DIO_GIORNI.map(g => '<span>' + g[0].toUpperCase() + '</span>').join('') + '<div class="dio-cw">W</div></div>' + col.join('') + '</div>' +
    '<div class="dio-leg">' + leg + '</div>';
}

function _dioMese(iso) {
  return ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'][Number(iso.slice(5, 7)) - 1] + (iso.slice(5, 7) === '01' ? ' ' + iso.slice(0, 4) : '');
}

/* ------- modo operatore ------- */
function _dioRenderOp(m) {
  if (!_dio.op) { _dioStatus(m, ''); _dioVuoto(m, 'Scegli un operatore (anche ex colleghi e dipendenti dei fornitori) per vederne lo storico.'); return; }
  const d = _dio.dati[_dio.op];
  const carico = !d || d.stato === 'carico';
  _dioStatus(m, carico ? '⏳ Leggo Controllo Produzione, MySond e alloggi di ' + _dio.op + '…' : (d.errori.length ? '⚠ ' + d.errori.join(' · ') : ''));
  const tutti = _dioGiorniOperatore(_dio.op);
  const giorni = _dioFiltraOp(tutti);
  if (!tutti.length) { _dioVuoto(m, carico ? 'Caricamento…' : 'Nessun giorno trovato per «' + _dioE(_dio.op) + '» in Griglia, Ferie, Controllo Produzione, MySond o Logistica.'); return; }
  const oggi = _dioOggi();
  const lav = giorni.filter(x => x.righe.length);
  const lavPass = lav.filter(x => x.iso < oggi);
  const ass = giorni.filter(x => x.assenza && x.assenza.tipo !== 'festivo');
  const cant = new Set(lav.flatMap(x => x.cantieri.map(caNorm)));
  const comm = new Set(lav.flatMap(x => x.righe.map(r => r.commessa)));
  const oreJ = giorni.reduce((t, x) => t + (x.oreJira || 0), 0);
  const oreM = giorni.reduce((t, x) => t + (x.m ? x.m.totale : 0), 0);
  const prod = giorni.reduce((t, x) => t + x.prodTot, 0);
  const daCtrl = giorni.filter(x => x.stato === 'ko' || x.stato === 'warn').length;
  const isos = giorni.map(x => x.iso).sort();
  m.querySelector('#dio-kpi').innerHTML = _dioKpiHtml([
    ['Giorni in Griglia', lav.length + (lav.length !== lavPass.length ? ' <small>(' + (lav.length - lavPass.length) + ' futuri)</small>' : ''), 'Giornate con almeno un cantiere in Griglia nel periodo'],
    ['Assenze', ass.length, 'Ferie e non disponibilità (festivi esclusi)'],
    ['Commesse', comm.size],
    ['Cantieri diversi', cant.size],
    ['Ore Jira', _dioNum(oreJ), 'Somma delle ore Jira salvate (o rilette) dei giorni nel periodo'],
    ['Ore MySond', _dioNum(oreM)],
    ['Produzione', _dioNum(prod), 'Km/Cad registrati in Controllo Produzione'],
    ['Da controllare', daCtrl ? '<span style="color:var(--danger)">' + daCtrl + '</span>' : '0', 'Giorni 🔴 / 🟠'],
    ['Periodo', isos.length ? _dioData(isos[0]) + ' → ' + _dioData(isos[isos.length - 1]) : '–'],
  ]);
  m.querySelector('#dio-cal').innerHTML = _dioCalendarioHtml(giorni);
  if (!giorni.some(x => x.iso === _dio.sel)) {
    const passati = giorni.filter(x => x.iso < oggi);
    _dio.sel = (passati[0] || giorni[giorni.length - 1] || {}).iso || null;
    m.querySelectorAll('.dio-cc.sel').forEach(c => c.classList.remove('sel'));
    const c = m.querySelector('.dio-cc[data-dio-giorno="' + _dio.sel + '"]');
    if (c) c.classList.add('sel');
  }
  m.querySelector('#dio-lista').innerHTML = giorni.length ? _dioListaOpHtml(giorni) : '<div class="dio-vuoto">Nessun giorno con questi filtri.</div>';
  const x = giorni.find(y => y.iso === _dio.sel);
  m.querySelector('#dio-dett').innerHTML = x ? _dioDettOpHtml(x) : '';
  _dioCaricaMeteo(x ? x.iso : null, x ? x.cantieri : []);
  _dioScorriSel(m);
}

function _dioScorriSel(m) {
  const lista = m.querySelector('#dio-lista');
  const tr = lista.querySelector('tr.sel');
  if (!tr) return;
  const top = tr.offsetTop - lista.scrollTop;
  if (top < 30 || top > lista.clientHeight - 30) lista.scrollTop = tr.offsetTop - lista.clientHeight / 3;
}

function _dioListaOpHtml(giorni) {
  let ultimoMese = '';
  const righe = giorni.map(x => {
    const mese = x.iso.slice(0, 7);
    const sep = mese !== ultimoMese ? '<tr class="dio-mese"><td colspan="7">' + _dioMese(x.iso + '').replace(/ \d+$/, '') + ' ' + x.iso.slice(0, 4) + '</td></tr>' : '';
    ultimoMese = mese;
    const dove = x.righe.length
      ? x.righe.map(r => '<div><b>' + _dioE(r.commessa) + '</b> <span class="dio-mut">· ' + _dioE(r.squadra) + '</span></div>').join('')
      : (x.assenza ? '<span class="dio-mut">' + _dioE(_dioAssenzaLabel(x.assenza)) + '</span>' : '<span class="dio-mut">— non in Griglia</span>');
    const cant = x.righe.flatMap(r => r.voci).map(v => _dioE(v.cantiere) + (v.attivita ? ' <span class="dio-mut">' + _dioE(v.attivita) + '</span>' : '')).join('<br>');
    return sep + '<tr data-dio-giorno="' + x.iso + '" class="' + (x.iso === _dio.sel ? 'sel' : '') + '">' +
      '<td class="dio-nw"><b>' + _dioData(x.iso, false) + '</b><div class="dio-mut">W' + x.week + '</div></td>' +
      '<td>' + dove + '</td>' +
      '<td>' + (cant || '') + '</td>' +
      '<td class="dio-num">' + (x.oreJira != null && (x.iso <= _dioOggi() || x.oreJira > 0) ? _dioNum(x.oreJira) + (x.live ? '<sup title="riletto da Jira">↻</sup>' : '') : '<span class="dio-mut">–</span>') + '</td>' +
      '<td class="dio-num">' + (x.m ? _dioNum(x.m.totale) : '<span class="dio-mut">–</span>') + '</td>' +
      '<td class="dio-num">' + (x.prodTot ? _dioNum(x.prodTot) : '<span class="dio-mut">–</span>') + '</td>' +
      '<td>' + _dioChip(x.stato) + '</td></tr>';
  }).join('');
  return '<table class="dio-tab"><thead><tr><th>Giorno</th><th>Commessa · squadra</th><th>Cantieri · attività</th><th class="dio-num">Jira</th><th class="dio-num">MySond</th><th class="dio-num">Prod.</th><th>Stato</th></tr></thead><tbody>' + righe + '</tbody></table>';
}

function _dioAssenzaLabel(a) {
  const t = a.tipo === 'festivo' ? '🎌 Festivo' : a.tipo === 'ferie' ? (a.giornata ? '🏖 Ferie' : '🏖 Permesso ' + _dioOre(a.ore)) : '🚫 Non disponibile';
  return t;
}

function _dioCard(titolo, corpo, extra) {
  return '<section class="dio-card"><div class="dio-card-h"><span>' + titolo + '</span>' + (extra || '') + '</div><div class="dio-card-b">' + corpo + '</div></section>';
}

function _dioLinkTicket(t) {
  const url = t.url || (t.key ? 'https://eagleprojects.atlassian.net/browse/' + encodeURIComponent(t.key) : '');
  return url ? '<a href="' + _dioE(url) + '" target="_blank" rel="noopener" class="dio-tk">' + _dioE(t.key) + '</a>' : _dioE(t.key || '');
}

function _dioDettOpHtml(x) {
  const idx = _dioIndice();
  const oggi = _dioOggi();
  let h = '<div class="dio-dett-h"><div><div class="dio-dett-tit">' + _dioData(x.iso) + '</div><div class="dio-mut">Week ' + x.week + ' · ' + _dioE(_dio.op) + '</div></div>' + _dioChip(x.stato) + '</div>';
  if (x.avvisi.length) {
    h += '<ul class="dio-avvisi">' + x.avvisi.map(a => '<li class="dio-av-' + a.liv + '">' + (DIO_STATI[a.liv] ? DIO_STATI[a.liv].ico : 'ℹ️') + ' ' + _dioE(a.testo) + '</li>').join('') + '</ul>';
  }
  // Griglia
  let g = '';
  if (x.righe.length) {
    x.righe.forEach(r => {
      const li = _dio.locs.push(r.loc) - 1;
      const comp = _dioCompagni(r);
      const dw = pwIsDwStart(r.anno, r.week, r.operatore) || (() => { const p = pwWeekAdd(r.anno, r.week, -1); return pwIsDwStart(p.anno, p.week, r.operatore); })();
      g += '<div class="dio-gr"><div class="dio-gr-h"><b>' + _dioE(r.commessa) + '</b> · ' + _dioE(r.squadra || 'senza squadra') + (dw ? ' <span class="dio-tag">🧳 doppia week</span>' : '') +
        '<button type="button" class="dio-link" data-dio-griglia="' + li + '" data-help-key="dio-griglia">📋 Apri in Griglia</button></div>';
      g += '<ul class="dio-voci">' + r.voci.map(v => {
        const e = pwJiraSubtaskEntry(r.bc, v.cantiere, r.operatore, pwJiraAttivitaSottotask(r.bc, v.cantiere, r.operatore, v.attivita), r.g, r.anno, r.week);
        const sub = pwJiraSubtaskIsResolved(e) && e.key ? ' ' + _dioLinkTicket({ key: e.key, url: e.url }) : (e && e.status === 'error' ? ' <span class="dio-mut">sottotask in errore</span>' : ' <span class="dio-mut">nessun sottotask</span>');
        return '<li><button type="button" class="dio-link dio-cant" data-dio-vai-cant="' + _dioE(v.cantiere) + '" data-dio-iso="' + x.iso + '" title="Chi c\'era su questo cantiere">📍 ' + _dioE(v.cantiere) + '</button>' +
          (v.attivita ? ' <span class="dio-mut">' + _dioE(v.attivita) + '</span>' : '') + sub + '</li>';
      }).join('') + '</ul>';
      if (comp.length) g += '<div class="dio-comp">Con: ' + comp.map(n => '<button type="button" class="dio-link" data-dio-vai-op="' + _dioE(n) + '" data-dio-iso="' + x.iso + '" title="Diario di ' + _dioE(n) + '">' + _dioE(n) + '</button>').join(', ') + '</div>';
      g += '</div>';
    });
  } else g = '<div class="dio-mut">Nessun cantiere in Griglia questo giorno.</div>';
  h += _dioCard('📋 Griglia', g);
  // Assenza
  if (x.assenza) {
    const a = x.assenza;
    h += _dioCard('🏖 Assenza', '<div>' + _dioE(_dioAssenzaLabel(a)) + '</div>' +
      (a.dett.length ? '<ul class="dio-voci">' + a.dett.map(d => '<li>' + _dioOre(d.ore) + ' <span class="dio-mut">' + _dioE(d.descrizione || '') + '</span></li>').join('') + '</ul>' : ''));
  }
  // Jira
  const s = _dioSettimanaDi(x.iso);
  const inLettura = _dio.liveCarico === _dio.op + '|' + _dioIso(s.anno, s.week, 0);
  const btn = x.iso <= oggi
    ? '<button type="button" class="btn-jira dio-btn-s" data-dio-rileggi="' + x.iso + '" data-help-key="dio-rileggi"' + (inLettura ? ' disabled' : '') + '>' + (inLettura ? '⏳ Leggo…' : '↻ Rileggi da Jira') + '</button>'
    : '';
  let j = '';
  if (x.oreJira == null && !(x.tickets || []).length) j = '<div class="dio-mut">' + (x.iso > oggi ? 'Giorno futuro.' : 'Nessuna ora Jira salvata per questo giorno.') + '</div>';
  else {
    const fonte = x.live ? 'riletto da Jira alle ' + new Date(x.live.ts).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }) + ' (non salvato)' : 'salvato dal Controllo Produzione' + (x.cp[0] && x.cp[0].updated_at ? ' il ' + fmtDate(x.cp[0].updated_at) : '');
    j += '<div class="dio-tot"><b>' + _dioOre(x.oreJira) + '</b> <span class="dio-mut">totale del giorno, tutte le commesse · ' + _dioE(fonte) + '</span></div>';
    const iv = cpOreJiraInterventi(x.tickets, x.iso);
    if (iv.interventi.length) j += '<div class="dio-oj">' + _cpOjTimeline(iv.interventi) + _cpOjElenco(iv.interventi) + '</div>';
    j += '<ul class="dio-voci">' + (x.tickets || []).map(t => {
      const sb = idx.sub[t.key];
      return '<li>' + _dioLinkTicket(t) + ' <b>' + _dioOre(t.hours) + '</b> ' +
        (sb ? '<span class="dio-mut">📍 ' + _dioE(sb.cantiere) + (sb.attivita ? ' · ' + _dioE(sb.attivita) : '') + ' (' + _dioE(sb.commessa) + ')</span>' : '<span class="dio-mut">' + _dioE(t.summary || (t.epic && t.epic.name) || 'non collegato a un sottotask della Griglia') + '</span>') + '</li>';
    }).join('') + '</ul>';
  }
  h += _dioCard('⏱ Ore Jira', j, btn);
  // Produzione
  if (x.prod.length || x.oreReport || x.cp.some(r => r.note)) {
    let p = '<ul class="dio-voci">' + x.prod.map(q => '<li>' + (q.key ? _dioLinkTicket({ key: q.key }) + ' ' : '') + '<b>' + _dioNum(q.km) + '</b> Km/Cad <span class="dio-mut">📍 ' + _dioE(q.cantiere) + ' · ' + _dioE(q.commessa) + '</span> ' +
      (q.fonte === 'report' ? '<span class="dio-tag ok">✓ report</span>' : q.fonte === 'manuale' ? '<span class="dio-tag ok">✓ a mano</span>' : q.fonte === 'jira' ? '<span class="dio-tag warn">👁 da Jira</span>' : '') + '</li>').join('') + '</ul>';
    if (x.oreReport) p += '<div class="dio-mut">Ore report produzione: ' + _dioOre(x.oreReport) + '</div>';
    x.cp.filter(r => r.note).forEach(r => { p += '<div class="dio-nota">📝 ' + _dioE(r.note) + '</div>'; });
    h += _dioCard('📈 Produzione', p);
  }
  // MySond
  if (x.m) {
    let ms = '<div class="dio-tot"><b>' + _dioOre(x.m.totale) + '</b> <span class="dio-mut">lavoro ' + _dioOre(x.m.lavoro) + (x.m.viaggio ? ' · viaggio ' + _dioOre(x.m.viaggio) : '') + (x.m.nonLavorate ? ' · non lavorate ' + _dioOre(x.m.nonLavorate) : '') + '</span></div>';
    ms += '<ul class="dio-voci">' + x.m.voci.map(v => '<li' + (v.tipo !== 'lavoro' ? ' class="dio-mut"' : '') + '><b>' + _dioOre(v.ore) + '</b> ' + _dioE(v.commessa) + (v.attivita ? ' · ' + _dioE(v.attivita) : '') + (v.descrizione ? ' <span class="dio-mut">' + _dioE(v.descrizione) + '</span>' : '') + '</li>').join('') + '</ul>';
    h += _dioCard('🧾 MySond', ms);
  }
  // Alloggio
  if (x.lgPrima || x.lgSera) {
    const str = (_dio.comuni && _dio.comuni.strutture) || {};
    const riga = (lab, p) => {
      if (!p) return '';
      const st = str[p.struttura_id] || {};
      return '<li><span class="dio-mut">' + lab + ':</span> <b>' + _dioE(st.nome || 'struttura #' + p.struttura_id) + '</b>' + (st.comune ? ' <span class="dio-mut">' + _dioE(st.comune) + '</span>' : '') +
        ' <span class="dio-tag">' + _dioE({ da_prenotare: 'da prenotare', richiesta: 'richiesta', confermata: 'confermata' }[p.stato] || p.stato || '') + '</span>' + (p.note ? ' <span class="dio-mut">' + _dioE(p.note) + '</span>' : '') + '</li>';
    };
    h += _dioCard('🏨 Alloggio', '<ul class="dio-voci">' + riga('notte prima', x.lgPrima) + riga('notte di ' + _dioData(x.iso, false), x.lgSera) + '</ul>');
  }
  // Meteo
  if (x.cantieri.length && x.iso <= oggi) h += _dioCard('🌦 Meteo osservato', _dioMeteoHtml(x.iso, x.cantieri));
  // Note
  const note = _dioNoteDelGiorno(x, _dio.op);
  if (note.length) h += _dioCard('📝 Note / variazioni della settimana', '<ul class="dio-voci">' + note.map(n => '<li><span class="dio-tag">' + _dioE(n.tipo === 'variazione' ? 'variazione' : 'nota') + (n.giorno != null ? ' · ' + DIO_GIORNI[n.giorno] : '') + '</span> ' + _dioE(n.testo) + ' <span class="dio-mut">— ' + _dioE(n.autore_nome || n.autore_email || '') + '</span></li>').join('') + '</ul>');
  return h;
}

/* Note/variazioni della stessa settimana, di quel giorno o di tutta la settimana, che citano
   l'operatore (cognome/nome) o uno dei cantieri del giorno. */
function _dioNoteDelGiorno(x, nome) {
  const note = (_dio.comuni && _dio.comuni.note) || [];
  const parole = caNorm(nome).split(' ').filter(p => p.length >= 4);
  const cant = (x.cantieri || []).map(caNorm).filter(c => c.length >= 3);
  return note.filter(n => Number(n.anno) === x.anno && Number(n.week) === x.week && (n.giorno == null || Number(n.giorno) === x.g)).filter(n => {
    const t = caNorm(n.testo);
    return parole.some(p => t.includes(p)) || cant.some(c => t.includes(c));
  });
}

function _dioMeteoHtml(iso, cantieri) {
  return '<ul class="dio-voci">' + cantieri.map(c => {
    const info = pwMeteoInfoFor(c, iso);
    const link = (typeof sbCanSeePage !== 'function' || sbCanSeePage('weekly:meteo-storico'))
      ? ' <button type="button" class="dio-link" data-dio-storico="' + _dioE(c) + '" title="Storico meteo del cantiere">storico</button>' : '';
    if (!info) return '<li>📍 ' + _dioE(c) + ' <span class="dio-mut">' + _dioE(pwMeteoMissingReason(c, iso)) + '</span>' + link + '</li>';
    const pioggia = (info.hourly || []).filter(hh => hh.hour >= 9 && hh.hour <= 17 && (Number(hh.precip) || 0) >= 0.2).length;
    return '<li>📍 ' + _dioE(c) + ' <span class="dio-meteo">' + pwMeteoIconFor(info.code) + ' ' +
      (info.tmin != null ? Math.round(info.tmin) + '° / ' : '') + (info.tmax != null ? Math.round(info.tmax) + '°' : '') + ' ' + _dioE(pwMeteoRainLabel(info)) + '</span>' +
      (pioggia ? ' <span class="dio-tag warn">pioggia in ' + pioggia + ' ore fra le 8 e le 17</span>' : '') + link + '</li>';
  }).join('') + '</ul>';
}

/* Lo storico meteo si legge su richiesta (una volta per giorno per sessione), poi ridisegna. */
function _dioCaricaMeteo(iso, cantieri) {
  if (!iso || !cantieri || !cantieri.length || iso >= _dioOggi() || typeof msLoadRange !== 'function') return;
  if (_dio.meteoChiesto.has(iso)) return;
  _dio.meteoChiesto.add(iso);
  Promise.resolve(msLoadRange(iso, iso)).then(() => {
    if (dioAperto() && _dio.sel === iso) dioRender();
  }).catch(() => {});
}

/* ------- modo cantiere (ricerca al contrario) ------- */
function _dioRenderCant(m) {
  if (!_dio.cant) { _dioStatus(m, ''); _dioVuoto(m, 'Scegli un cantiere o un comune pianificato in Griglia per vedere chi ci è stato e quando.'); return; }
  const idx = _dioIndice();
  const nome = idx.nomeCant[_dio.cant] || _dio.cant;
  const d = _dio.cantDati[_dio.cant];
  const carico = !d || d.stato === 'carico';
  _dioStatus(m, carico ? '⏳ Leggo ore Jira e produzione di chi è passato da ' + nome + '…' : (d.errori.length ? '⚠ ' + d.errori.join(' · ') : ''));
  const tutti = _dioGiorniCantiere(_dio.cant);
  if (!tutti.length) { _dioVuoto(m, '«' + _dioE(nome) + '» non compare in Griglia.'); return; }
  const giorni = _dioFiltraCant(tutti);
  const pers = new Map();
  giorni.forEach(x => x.presenze.forEach(p => { pers.set(p.r.operatore, (pers.get(p.r.operatore) || 0) + 1); }));
  const oggi = _dioOggi();
  const isos = giorni.map(x => x.iso).sort();
  m.querySelector('#dio-kpi').innerHTML = _dioKpiHtml([
    ['Giorni', giorni.length + (giorni.some(x => x.iso >= oggi) ? ' <small>(' + giorni.filter(x => x.iso >= oggi).length + ' da oggi)</small>' : '')],
    ['Persone diverse', pers.size],
    ['Giornate-persona', giorni.reduce((t, x) => t + x.presenze.length, 0)],
    ['Commesse', new Set(giorni.flatMap(x => x.commesse)).size],
    ['Ore sul cantiere', _dioNum(giorni.reduce((t, x) => t + x.oreCant, 0)), 'Ore Jira sui sottotask di questo cantiere'],
    ['Produzione', _dioNum(giorni.reduce((t, x) => t + x.prodCant, 0)), 'Km/Cad sui ticket di questo cantiere'],
    ['Periodo', isos.length ? _dioData(isos[0]) + ' → ' + _dioData(isos[isos.length - 1]) : '–'],
  ]);
  // «Chi ci è stato»: i primi DIO_CHI_VISIBILI sempre, gli altri in un <details> (con 25 persone
  // l'elenco intero toglieva metà dell'altezza a giorni e dettaglio)
  const chi = [...pers.entries()].sort((a, b) => b[1] - a[1]).map(([n, c]) =>
    '<button type="button" class="dio-link" data-dio-vai-op="' + _dioE(n) + '" title="Diario di ' + _dioE(n) + '">' + _dioE(n) + '</button> <span class="dio-mut">' + c + ' gg</span>');
  m.querySelector('#dio-cal').innerHTML = _dioCalendarioHtml(giorni) +
    (chi.length ? '<div class="dio-chi">Chi ci è stato (' + chi.length + '): ' + chi.slice(0, DIO_CHI_VISIBILI).join(' · ') +
      (chi.length > DIO_CHI_VISIBILI ? ' <details class="dio-chi-altri"' + (_dio.chiAperto ? ' open' : '') + '><summary>altri ' + (chi.length - DIO_CHI_VISIBILI) + '</summary>' + chi.slice(DIO_CHI_VISIBILI).join(' · ') + '</details>' : '') + '</div>' : '');
  const det = m.querySelector('.dio-chi-altri');
  if (det) det.addEventListener('toggle', () => { _dio.chiAperto = det.open; });
  if (!giorni.some(x => x.iso === _dio.sel)) {
    const passati = giorni.filter(x => x.iso < oggi);
    _dio.sel = (passati[0] || giorni[giorni.length - 1] || {}).iso || null;
    const c = m.querySelector('.dio-cc[data-dio-giorno="' + _dio.sel + '"]');
    if (c) c.classList.add('sel');
  }
  m.querySelector('#dio-lista').innerHTML = giorni.length ? _dioListaCantHtml(giorni) : '<div class="dio-vuoto">Nessun giorno con questi filtri.</div>';
  const x = giorni.find(y => y.iso === _dio.sel);
  m.querySelector('#dio-dett').innerHTML = x ? _dioDettCantHtml(x, nome) : '';
  _dioCaricaMeteo(x ? x.iso : null, x ? [nome] : []);
  _dioScorriSel(m);
}

function _dioListaCantHtml(giorni) {
  let ultimoMese = '';
  const righe = giorni.map(x => {
    const mese = x.iso.slice(0, 7);
    const sep = mese !== ultimoMese ? '<tr class="dio-mese"><td colspan="6">' + _dioMese(x.iso).replace(/ \d+$/, '') + ' ' + x.iso.slice(0, 4) + '</td></tr>' : '';
    ultimoMese = mese;
    const perSq = {};
    x.presenze.forEach(p => { const k = p.r.commessa + ' · ' + (p.r.squadra || '—'); (perSq[k] || (perSq[k] = [])).push(p); });
    const chi = Object.keys(perSq).map(k => '<div><span class="dio-mut">' + _dioE(k) + ':</span> ' + perSq[k].map(p => _dioE(p.r.operatore)).join(', ') + '</div>').join('');
    const att = [...new Set(x.presenze.flatMap(p => p.voci.map(v => v.attivita).filter(Boolean)))].join(', ');
    return sep + '<tr data-dio-giorno="' + x.iso + '" class="' + (x.iso === _dio.sel ? 'sel' : '') + '">' +
      '<td class="dio-nw"><b>' + _dioData(x.iso, false) + '</b><div class="dio-mut">W' + x.week + '</div></td>' +
      '<td>' + chi + '</td>' +
      '<td>' + _dioE(att) + '</td>' +
      '<td class="dio-num">' + (x.oreCant ? _dioNum(x.oreCant) : '<span class="dio-mut">–</span>') + '</td>' +
      '<td class="dio-num">' + (x.prodCant ? _dioNum(x.prodCant) : '<span class="dio-mut">–</span>') + '</td>' +
      '<td>' + _dioChip(x.stato) + '</td></tr>';
  }).join('');
  return '<table class="dio-tab"><thead><tr><th>Giorno</th><th>Chi (commessa · squadra)</th><th>Attività</th><th class="dio-num">Ore cantiere</th><th class="dio-num">Prod.</th><th>Stato</th></tr></thead><tbody>' + righe + '</tbody></table>';
}

function _dioDettCantHtml(x, nome) {
  const oggi = _dioOggi();
  let h = '<div class="dio-dett-h"><div><div class="dio-dett-tit">📍 ' + _dioE(nome) + '</div><div class="dio-mut">' + _dioData(x.iso) + ' · Week ' + x.week + '</div></div>' + _dioChip(x.stato) + '</div>';
  if (x.iso < oggi) h += _dioCard('🌦 Meteo osservato', _dioMeteoHtml(x.iso, [nome]));
  x.presenze.forEach(p => {
    const li = _dio.locs.push(p.r.loc) - 1;
    const sub = p.voci.map(v => {
      const e = pwJiraSubtaskEntry(p.r.bc, v.cantiere, p.r.operatore, pwJiraAttivitaSottotask(p.r.bc, v.cantiere, p.r.operatore, v.attivita), p.r.g, p.r.anno, p.r.week);
      return (v.attivita ? _dioE(v.attivita) : '<span class="dio-mut">senza attività</span>') + (pwJiraSubtaskIsResolved(e) && e.key ? ' ' + _dioLinkTicket({ key: e.key, url: e.url }) : ' <span class="dio-mut">nessun sottotask</span>');
    }).join(' · ');
    const altri = _dioCantieriDiPresenza(p.r).filter(c => caNorm(c) !== _dio.cant);
    let b = '<div>' + sub + '</div>';
    if (altri.length) b += '<div class="dio-mut">Quel giorno anche: ' + altri.map(c => '<button type="button" class="dio-link" data-dio-vai-cant="' + _dioE(c) + '" data-dio-iso="' + x.iso + '">' + _dioE(c) + '</button>').join(', ') + '</div>';
    if (x.iso <= oggi) {
      b += '<div class="dio-tot"><b>' + _dioOre(p.oreCant) + '</b> <span class="dio-mut">sul cantiere' + (p.oreGiorno != null ? ' · ' + _dioOre(p.oreGiorno) + ' in tutto il giorno' : ' · ore del giorno non sincronizzate') +
        (p.m ? ' · MySond ' + _dioMysondTesto(p.m) : '') + '</span></div>';
      if (p.nonLavorata) b += '<div class="dio-mut">ℹ️ Giornata non lavorata su MySond' + _dioE(_dioMotivoNonLavorata(p.m)) + '</div>';
      else if (p.oreCant < DIO_ORE_MIN && p.oreGiorno >= DIO_ORE_MIN) {
        const altrove = [...new Set(_dioUnisciTicket(_dio.cantDati[_dio.cant].cp[p.r.operatore + '|' + x.iso] || []).map(t => (_dioIndice().sub[t.key] || {}).cantiere).filter(c => c && caNorm(c) !== _dio.cant))];
        if (altrove.length) b += '<div class="dio-av-inline">🟠 Ore registrate su sottotask di altri cantieri: ' + altrove.map(c => _dioE(c)).join(', ') + '</div>';
      }
      const iv = cpOreJiraInterventi(p.tickets, x.iso);
      if (iv.interventi.length) b += '<div class="dio-oj">' + _cpOjTimeline(iv.interventi) + '</div>';
      if (p.prod.length) b += '<div class="dio-mut">Produzione: ' + p.prod.map(q => (q.key ? _dioE(q.key) + ' ' : '') + '<b>' + _dioNum(q.km) + '</b>' + (q.fonte === 'jira' ? ' 👁' : '')).join(' · ') + '</div>';
    }
    h += _dioCard('👷 <button type="button" class="dio-link dio-op-tit" data-dio-vai-op="' + _dioE(p.r.operatore) + '" data-dio-iso="' + x.iso + '" title="Diario di questa persona">' + _dioE(p.r.operatore) + '</button> <span class="dio-mut">' + _dioE(p.r.commessa) + ' · ' + _dioE(p.r.squadra || '—') + '</span>', b,
      '<button type="button" class="dio-link" data-dio-griglia="' + li + '" data-help-key="dio-griglia">📋 Griglia</button>');
  });
  return h;
}

/* ----------------------------- export ----------------------------- */
function dioEsporta() {
  if (typeof XLSX === 'undefined') { showAlertModal('Libreria Excel non caricata.'); return; }
  let righe, nomeFile;
  if (_dio.modo === 'op') {
    if (!_dio.op) return;
    righe = _dioFiltraOp(_dioGiorniOperatore(_dio.op)).slice().reverse().map(x => ({
      Data: x.iso, Giorno: DIO_GIORNI[x.g], Week: x.week,
      Commessa: x.righe.map(r => r.commessa).join(' | '), Squadra: x.righe.map(r => r.squadra).join(' | '),
      Cantieri: x.righe.flatMap(r => r.voci.map(v => v.cantiere)).join(' | '),
      'Attività': x.righe.flatMap(r => r.voci.map(v => v.attivita)).join(' | '),
      Compagni: [...new Set(x.righe.flatMap(_dioCompagni))].join(', '),
      Assenza: x.assenza ? _dioAssenzaLabel(x.assenza).replace(/^\S+\s/, '') : '',
      'Ore Jira': x.oreJira, Ticket: (x.tickets || []).map(t => t.key).join(', '),
      'Ore MySond': x.m ? x.m.totale : null, 'MySond lavoro': x.m ? x.m.lavoro : null,
      'Produzione Km/Cad': x.prodTot || null,
      Stato: DIO_STATI[x.stato] ? DIO_STATI[x.stato].label : '',
      Avvisi: x.avvisi.map(a => a.testo).join(' / '),
    }));
    nomeFile = 'diario_' + _dio.op;
  } else {
    if (!_dio.cant) return;
    righe = [];
    _dioFiltraCant(_dioGiorniCantiere(_dio.cant)).slice().reverse().forEach(x => x.presenze.forEach(p => righe.push({
      Data: x.iso, Giorno: DIO_GIORNI[x.g], Week: x.week, Commessa: p.r.commessa, Squadra: p.r.squadra, Operatore: p.r.operatore,
      'Attività': p.voci.map(v => v.attivita).join(' | '), 'Ore sul cantiere': p.oreCant, 'Ore del giorno': p.oreGiorno,
      Ticket: (p.tickets || []).map(t => t.key).join(', '), 'Produzione Km/Cad': p.prodTot || null,
    })));
    nomeFile = 'cantiere_' + (_dioIndice().nomeCant[_dio.cant] || _dio.cant);
  }
  if (!righe.length) { showAlertModal('Niente da esportare con questi filtri.'); return; }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(righe), 'Diario');
  XLSX.writeFile(wb, nomeFile.replace(/[^\w\-]+/g, '_') + '.xlsx');
}

/* ----------------------------- guide (tasto destro) ----------------------------- */
HELP_TEXTS['dio-btn'] = 'Apre il Diario: scegli un operatore per vedere giorno per giorno, su tutto lo storico, dove era in Griglia, assenze, sottotask e worklog Jira, produzione, ore MySond, alloggio e meteo; oppure un cantiere per vedere chi ci è stato e quando.\n\nSola lettura: non modifica niente. Visibile solo ad admin e responsabili.';
HELP_TEXTS['dio-modo-op'] = 'Diario di un operatore: tutti i giorni in cui compare in Griglia, in Ferie, nel Controllo Produzione, in MySond o in Logistica, con un controllo di coerenza fra le fonti.';
HELP_TEXTS['dio-modo-cant'] = 'Ricerca al contrario: scegli un cantiere o comune e vedi chi c\'era ogni giorno, con le ore Jira registrate sui sottotask di quel cantiere e la produzione.';
HELP_TEXTS['dio-rileggi'] = 'Rilegge da Jira i worklog della settimana di questo giorno, solo per questo operatore. Il risultato vale solo in questa finestra: non viene salvato e non cambia il Controllo Produzione (per quello usa «🔄 Sincronizza da Jira»).\n\nServe anche a scoprire ore registrate su Jira in giorni senza Griglia.';
HELP_TEXTS['dio-scegli-op'] = 'Apre l\'elenco degli operatori (pool, dipendenti dei fornitori, ex colleghi e altri nomi trovati in Griglia) con ricerca, filtro per commessa e ordine; un clic apre il suo diario.';
HELP_TEXTS['dio-scegli-cant'] = 'Apre l\'elenco dei cantieri presenti in Griglia con ricerca, filtro per commessa e ordine; un clic apre il diario del cantiere.';
HELP_TEXTS['dio-export'] = 'Scarica in Excel i giorni mostrati, con i filtri applicati. Solo un file sul tuo computer.';
HELP_TEXTS['dio-aggiorna'] = 'Rilegge da Supabase Controllo Produzione, MySond, alloggi e note, e ricostruisce l\'indice dalla Griglia. Non legge Jira.';
HELP_TEXTS['dio-griglia'] = 'Chiude il Diario e apre la Griglia su quella settimana, evidenziando la cella dell\'operatore.';

document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !dioAperto()) return;
  if (document.querySelector('#modal-root .modal-backdrop')) return;
  if (typeof msAperto === 'function' && msAperto()) return;
  dioChiudi();
});
