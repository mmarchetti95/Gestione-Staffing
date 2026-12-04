/* ===================== STAFFING · FERIE SU «ORE NON LAVORATE» =====================
   Le giornate di FERIE della Pianificazione (pwFerie = 'ferie', non 'non_disponibile' né
   'festivo') diventano gg-uomo della commessa «ORE NON LAVORATE» dell'operatore e vengono
   tolte dalle commesse su cui era staffato nello stesso mese: 21 gg su A + 2 gg di ferie →
   19 su A e 2 su ORE NON LAVORATE.

   Calcolato e reversibile: ogni riga ricorda quanto il calcolo le ha tolto/aggiunto
   (r.ferie_tolte / r.ferie_aggiunte, 12 mesi). Ad ogni ricalcolo si torna al valore di
   partenza (mesi + ferie_tolte, mesi − ferie_aggiunte) e si rifà la sottrazione: se le
   ferie cambiano o spariscono i giorni tornano sulla commessa. Chi modifica a mano una
   cella modifica il valore che vede (quello già al netto delle ferie).

   Regole (scelte dall'utente, 03/12/2026):
   - si toglie sempre dalle commesse, anche se l'operatore non è staffato pieno;
   - da quale commessa: quella su cui è in Griglia nella settimana delle ferie (poi quella
     prima/dopo), altrimenti quella con più giorni rimasti nel mese;
   - permessi a ore: frazione di giornata (ore / 8, dal dettaglio importato);
   - un valore già scritto a mano su ORE NON LAVORATE in quel mese conta come ferie già
     tolte: si sposta solo l'eccedenza (le righe ONL manuali esistevano già prima).
   Solo lun–ven, festivi nazionali esclusi. Si ricalcolano l'anno di calendario e i
   successivi con righe (mai in base ad ANNO, che è una scelta di vista per browser e
   darebbe risultati diversi fra colleghi).
   Chiamato da loadState (dopo il primo pull: prima le ferie non sono ancora caricate),
   dalla fine di sbPull e da pwFerieSave (l'unico che salva il risultato). */

const STF_ONL = 'ORE NON LAVORATE';

function _stfR2(x) { return Math.round(x * 100) / 100; }
function _stfNorm(s) { return String(s || '').trim().toLowerCase(); }

// Frazione di giornata di ferie di un operatore (0 = nessuna).
function _stfFrazioneFerie(anno, week, nome, g) {
  const fw = pwFerie[anno] && pwFerie[anno][week];
  const v = fw && fw[nome] ? fw[nome][g] : undefined;
  if (!(v === true || v === 'ferie')) return 0;
  const dw = pwFerieDettagli && pwFerieDettagli[anno] && pwFerieDettagli[anno][week];
  const dett = dw && dw[nome] && dw[nome][g];
  const ore = Array.isArray(dett) ? dett.reduce((s, d) => s + (Number(d.ore) || 0), 0) : 0;
  return (ore > 0 && ore < PW_FERIE_ORE_GIORNATA) ? ore / PW_FERIE_ORE_GIORNATA : 1;
}

// { nome: { commessaNorm: giorni in Griglia } } della settimana (memo per un ricalcolo).
function _stfGriglia(cache, anno, week) {
  const k = anno + '|' + week;
  if (cache.has(k)) return cache.get(k);
  const out = {};
  const wk = pwData && pwData[anno] && pwData[anno][week];
  if (Array.isArray(wk)) wk.forEach(bc => {
    const c = _stfNorm(bc.commessa);
    if (!c) return;
    (bc.squadre || []).forEach(sq => (sq.operatori || []).forEach(op => {
      const nome = (op.nome || '').trim();
      if (!nome) return;
      let n = 0;
      for (let g = 0; g < 6; g++) if (pwCellCantieri((op.giorni || {})[g]).length) n++;
      if (!n) return;
      if (!out[nome]) out[nome] = {};
      out[nome][c] = (out[nome][c] || 0) + n;
    }));
  });
  cache.set(k, out);
  return out;
}

// [{ nome, mese, frac, anno, week }] delle ferie dell'anno, in ordine di data.
function _stfGiorniFerie(anno, nomi) {
  const out = [];
  const inizio = isoWeekYear(new Date(anno, 0, 1));
  let w = { anno: inizio.year, week: inizio.week };
  for (let i = 0; i < 54; i++) {
    const lun = isoWeekToMonday(w.anno, w.week);
    if (lun.getUTCFullYear() > anno) break;
    const fw = pwFerie[w.anno] && pwFerie[w.anno][w.week];
    if (fw) Object.keys(fw).forEach(nome => {
      if (!nomi.has(nome)) return;
      for (let g = 0; g < 5; g++) {
        const d = new Date(lun);
        d.setUTCDate(d.getUTCDate() + g);
        if (d.getUTCFullYear() !== anno) continue;
        if (pwFestivoDi(w.anno, w.week, g)) continue;
        const frac = _stfFrazioneFerie(w.anno, w.week, nome, g);
        if (frac > 0) out.push({ nome, mese: d.getUTCMonth(), frac, anno: w.anno, week: w.week });
      }
    });
    w = pwWeekAdd(w.anno, w.week, 1);
  }
  return out;
}

/* Ricalcola lo staffing al netto delle ferie, anno per anno: quello di calendario e i
   successivi che hanno già righe. Gli anni passati restano come sono. Solo memoria; true
   se è cambiato qualcosa. */
function stfFerieAllinea() {
  if (!Array.isArray(state.staffing) || typeof pwFerie !== 'object' || !pwFerie) return false;
  const oggi = new Date().getFullYear();
  const anni = [...new Set([oggi].concat(state.staffing.map(stfAnnoDi).filter(a => a > oggi)))];
  const cambiato = anni.map(_stfFerieAllineaAnno).some(Boolean);
  if (cambiato) ricalcolaAllocOperatori();
  return cambiato;
}

function _stfFerieAllineaAnno(anno) {
  const prima = JSON.stringify(state.staffing);
  const num = (a, i) => Array.isArray(a) ? (Number(a[i]) || 0) : 0;

  // 1. valore di partenza di ogni riga
  const info = new Map();
  stfRighe(anno).forEach(r => {
    if (!r || !Array.isArray(r.mesi)) return;
    const onl = r.commessa === STF_ONL;
    const adj = onl ? r.ferie_aggiunte : r.ferie_tolte;
    const base = [];
    for (let i = 0; i < 12; i++) base.push(Math.max(0, _stfR2((Number(r.mesi[i]) || 0) + (onl ? -1 : 1) * num(adj, i))));
    info.set(r, { onl, base, adj: Array.isArray(adj) ? adj : null, delta: new Array(12).fill(0) });
  });

  // 2. ferie per operatore e mese
  const nomi = new Set(stfRighe(anno).map(r => r.risorsa).filter(Boolean));
  (state.operatori || []).forEach(o => { if (o.nome_esteso) nomi.add(o.nome_esteso); });
  const giorni = _stfGiorniFerie(anno, nomi);
  const ferieMese = {};  // nome -> [12]
  giorni.forEach(x => {
    if (!ferieMese[x.nome]) ferieMese[x.nome] = new Array(12).fill(0);
    ferieMese[x.nome][x.mese] += x.frac;
  });

  // 3. riga ONL di riferimento per operatore (prima esistente; creata solo se serve)
  const onlDi = {};
  stfRighe(anno).forEach(r => { const it = info.get(r); if (it && it.onl && !onlDi[r.risorsa]) onlDi[r.risorsa] = r; });

  // ferie già coperte da un valore manuale su ONL, per mese
  const coperte = {};
  Object.keys(ferieMese).forEach(nome => {
    const r = onlDi[nome];
    coperte[nome] = r ? info.get(r).base.slice() : new Array(12).fill(0);
  });

  // 4. sottrazione dalle commesse, giorno per giorno
  const cache = new Map();
  giorni.forEach(x => {
    const cop = coperte[x.nome];
    let resto = x.frac;
    const giaCop = Math.min(cop[x.mese], resto);
    cop[x.mese] -= giaCop;
    resto = _stfR2(resto - giaCop);
    if (resto <= 0) return;
    const pref = {};
    [[0, 100], [-1, 10], [1, 10]].forEach(([d, peso]) => {
      const w = pwWeekAdd(x.anno, x.week, d);
      const gr = _stfGriglia(cache, w.anno, w.week)[x.nome] || {};
      Object.keys(gr).forEach(c => { pref[c] = (pref[c] || 0) + gr[c] * peso; });
    });
    const cand = stfRighe(anno).filter(r => {
      const it = info.get(r);
      return it && !it.onl && r.risorsa === x.nome && it.base[x.mese] - it.delta[x.mese] > 0;
    }).sort((a, b) => {
      const ia = info.get(a), ib = info.get(b);
      return ((pref[_stfNorm(b.commessa)] || 0) - (pref[_stfNorm(a.commessa)] || 0)) ||
        ((ib.base[x.mese] - ib.delta[x.mese]) - (ia.base[x.mese] - ia.delta[x.mese])) ||
        String(a.commessa).localeCompare(String(b.commessa));
    });
    for (const r of cand) {
      if (resto <= 0) break;
      const it = info.get(r);
      const prendi = Math.min(resto, it.base[x.mese] - it.delta[x.mese]);
      it.delta[x.mese] = _stfR2(it.delta[x.mese] + prendi);
      resto = _stfR2(resto - prendi);
    }
  });

  // 5. aggiunte su ORE NON LAVORATE = ferie del mese oltre il valore manuale
  Object.keys(ferieMese).forEach(nome => {
    const agg = ferieMese[nome].map((f, i) => {
      const r = onlDi[nome];
      const man = r ? info.get(r).base[i] : 0;
      return Math.max(0, _stfR2(f - man));
    });
    if (!agg.some(v => v > 0)) return;
    let r = onlDi[nome];
    if (!r) {
      const ref = state.staffing.find(x => x && x.risorsa === nome);
      r = {
        risorsa: nome,
        societa: ref ? ref.societa : 'Eagleprojects',
        area: ref ? ref.area : 'Rilievi',
        team: ref ? ref.team : 'Rilievi',
        team_leader: ref ? ref.team_leader : null,
        commessa: STF_ONL,
        sotto_progetto: null,
        anno,
        mesi: new Array(12).fill(0),
        ferie_auto: true,
      };
      state.staffing.push(r);
      onlDi[nome] = r;
      info.set(r, { onl: true, base: new Array(12).fill(0), adj: null, delta: new Array(12).fill(0) });
    }
    info.get(r).delta = agg;
  });

  // 6. scrittura: mesi = partenza ∓ delta, memoria del delta sulla riga
  const togli = new Set();
  info.forEach((it, r) => {
    for (let i = 0; i < 12; i++) {
      if (num(it.adj, i) || it.delta[i]) r.mesi[i] = _stfR2(it.base[i] + (it.onl ? 1 : -1) * it.delta[i]);
    }
    const campo = it.onl ? 'ferie_aggiunte' : 'ferie_tolte';
    if (it.delta.some(v => v > 0)) r[campo] = it.delta.map(_stfR2);
    else delete r[campo];
    if (it.onl && r.ferie_auto && !r.mesi.some(v => (Number(v) || 0) > 0)) togli.add(r);
  });
  if (togli.size) state.staffing = state.staffing.filter(r => !togli.has(r));

  return JSON.stringify(state.staffing) !== prima;
}

// Dopo un salvataggio delle Ferie: ricalcolo e salvataggio dello staffing (dominio core)
// nello stesso push delle ferie. Non è un passo di Indietro della Dashboard (dato derivato).
let _stfRenderTimer = null;
async function stfFerieDopoSalvataggio() {
  if (!sbCanWrite()) return;
  await dbUndoFlush();
  if (!stfFerieAllinea()) return;
  _sbDirty.core = true;
  try { await sset('staffing_modificato', state.staffing); } catch (e) { console.warn('stfFerie save', e); }
  await dbUndoRebase();
  clearTimeout(_stfRenderTimer);
  _stfRenderTimer = setTimeout(() => { if (typeof renderAll === 'function') renderAll(); }, 800);
}

// Testo per il title di una cella dello staffing ('' se le ferie non l'hanno toccata).
function stfFerieCellaTitolo(r, i) {
  if (!r) return '';
  const tolte = Array.isArray(r.ferie_tolte) ? Number(r.ferie_tolte[i]) || 0 : 0;
  const agg = Array.isArray(r.ferie_aggiunte) ? Number(r.ferie_aggiunte[i]) || 0 : 0;
  if (tolte) return ' · −' + tolte + ' gg per ferie (spostati su ORE NON LAVORATE)';
  if (agg) return ' · ' + agg + ' gg di ferie dalla Pianificazione';
  return '';
}
