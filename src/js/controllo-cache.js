/* =====================================================================
   CACHE DEI DATI DI CONTROLLO PRODUZIONE (controllo_produzione)
   Usata da Prestazioni operatori e Avanzamento comuni.

   Prima ogni lettura scaricava l'INTERA tabella (~2,6 MB, con tutte le colonne
   compresi i ticket Jira) a ogni ricaricamento della pagina e ogni 6 ore:
   con il piano Free di Supabase l'egress superava la quota.

   Ora:
   - lettura completa al primo avvio e poi al massimo una volta al giorno;
   - fra una lettura completa e l'altra si scaricano solo le righe con
     updated_at più recente del cursore (con 5 minuti di margine, l'upsert è idempotente);
   - la copia vive in IndexedDB, per utente (email), e sopravvive al ricaricamento.

   Cancellazioni e scritture che non impostano updated_at (rinomina squadra) si vedono
   solo nella lettura completa giornaliera.
   Solo lettura: non scrive mai su Supabase.
   ===================================================================== */

const CPC_PAGE = 1000;
const CPC_MAX_PAGES = 60;
const CPC_COLONNE = 'id,commessa,' + AV_COLONNE;   // AV_COLONNE: avanzamento-comuni.js
const CPC_LETTURA_COMPLETA_MS = 24 * 3600 * 1000;  // lettura completa al massimo una volta al giorno
const CPC_FRESCO_MS = 60 * 1000;                   // richieste ravvicinate: nessuna nuova lettura
const CPC_MARGINE_MS = 5 * 60 * 1000;              // margine sul cursore (scritture non ancora visibili)
const CPC_IDB_NOME = 'staffing_cache';
const CPC_IDB_STORE = 'cp';

let _cpc = { utente: null, mappa: null, cursore: null, fullTs: 0, ts: 0, arr: null, caricando: null };
let _cpcDbP = null;

function cpcIdb() {
  if (!_cpcDbP) {
    _cpcDbP = new Promise((res, rej) => {
      if (!window.indexedDB) { rej(new Error('IndexedDB non disponibile')); return; }
      const r = indexedDB.open(CPC_IDB_NOME, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(CPC_IDB_STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    _cpcDbP.catch(() => { _cpcDbP = null; });
  }
  return _cpcDbP;
}

async function cpcIdbLeggi(chiave) {
  try {
    const db = await cpcIdb();
    return await new Promise((res, rej) => {
      const q = db.transaction(CPC_IDB_STORE).objectStore(CPC_IDB_STORE).get(chiave);
      q.onsuccess = () => res(q.result || null);
      q.onerror = () => rej(q.error);
    });
  } catch (e) { return null; }   // senza cache persistente si rilegge tutto: non è un errore
}

async function cpcIdbScrivi(chiave, valore) {
  try {
    const db = await cpcIdb();
    await new Promise((res, rej) => {
      const t = db.transaction(CPC_IDB_STORE, 'readwrite');
      t.objectStore(CPC_IDB_STORE).put(valore, chiave);
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error);
    });
  } catch (e) { console.warn('cpcIdbScrivi:', e); }
}

// Cursore = updated_at massimo ricevuto meno il margine (ISO, orario del server).
function cpcCursoreDa(righe, precedente) {
  let max = 0;
  righe.forEach(r => { const t = r.updated_at ? Date.parse(r.updated_at) : 0; if (t > max) max = t; });
  return max ? new Date(max - CPC_MARGINE_MS).toISOString() : precedente;
}

async function cpcLeggiCompleta(st) {
  const nuova = new Map();
  let troncato = false;
  for (let p = 0; p < CPC_MAX_PAGES; p++) {
    const { data, error } = await _sbClient
      .from('controllo_produzione')
      .select(CPC_COLONNE)
      .order('id')
      .range(p * CPC_PAGE, p * CPC_PAGE + CPC_PAGE - 1);
    if (error) throw error;
    const blocco = data || [];
    blocco.forEach(r => nuova.set(r.id, r));
    if (blocco.length < CPC_PAGE) break;
    if (p === CPC_MAX_PAGES - 1) troncato = true;
  }
  st.mappa = nuova;
  st.fullTs = Date.now();
  st.cursore = cpcCursoreDa(Array.from(nuova.values()), null);
  return troncato;
}

async function cpcLeggiModificate(st) {
  const righe = [];
  for (let p = 0; p < CPC_MAX_PAGES; p++) {
    const { data, error } = await _sbClient
      .from('controllo_produzione')
      .select(CPC_COLONNE)
      .gt('updated_at', st.cursore)
      .order('updated_at').order('id')
      .range(p * CPC_PAGE, p * CPC_PAGE + CPC_PAGE - 1);
    if (error) throw error;
    const blocco = data || [];
    blocco.forEach(r => { righe.push(r); st.mappa.set(r.id, r); });
    if (blocco.length < CPC_PAGE) break;
  }
  st.cursore = cpcCursoreDa(righe, st.cursore);
  return righe.length;
}

async function cpcSincronizza(forza) {
  const email = _sbUser.email || '';
  if (_cpc.utente !== email) _cpc = { utente: email, mappa: null, cursore: null, fullTs: 0, ts: 0, arr: null, caricando: null };
  if (!_cpc.mappa) {
    const salvato = await cpcIdbLeggi('dati:' + email);
    if (salvato && salvato.righe && salvato.cursore !== undefined) {
      _cpc.mappa = new Map(salvato.righe.map(r => [r.id, r]));
      _cpc.cursore = salvato.cursore;
      _cpc.fullTs = salvato.fullTs || 0;
    } else {
      _cpc.mappa = new Map();
      _cpc.cursore = null;
      _cpc.fullTs = 0;
    }
  }
  const serveCompleta = !_cpc.fullTs || !_cpc.cursore || Date.now() - _cpc.fullTs > CPC_LETTURA_COMPLETA_MS;
  let troncato = false;
  if (serveCompleta) troncato = await cpcLeggiCompleta(_cpc);
  else await cpcLeggiModificate(_cpc);
  // Stesso ordine delle vecchie letture (commessa, anno, settimana, giorno, squadra, operatore, id).
  _cpc.arr = Array.from(_cpc.mappa.values()).sort((a, b) =>
    String(a.commessa).localeCompare(String(b.commessa)) || (a.anno - b.anno) || (a.week - b.week) ||
    (a.giorno - b.giorno) || String(a.squadra).localeCompare(String(b.squadra)) ||
    String(a.operatore).localeCompare(String(b.operatore)) || (a.id - b.id));
  _cpc.ts = Date.now();
  cpcIdbScrivi('dati:' + email, { righe: _cpc.arr, cursore: _cpc.cursore, fullTs: _cpc.fullTs, salvato: _cpc.ts });
  return { rows: _cpc.arr, ts: _cpc.ts, troncato };
}

/* Dati di tutte le commesse. forza = rilettura delle modifiche (mai la lettura completa
   prima del tempo). Ritorna { rows, ts, troncato }. */
async function cpcCarica(forza) {
  if (!_sbClient || !_sbUser) return { rows: [], ts: Date.now(), troncato: false };
  if (_cpc.caricando) return _cpc.caricando;
  if (!forza && _cpc.arr && _cpc.utente === (_sbUser.email || '') && Date.now() - _cpc.ts < CPC_FRESCO_MS) {
    return { rows: _cpc.arr, ts: _cpc.ts, troncato: false };
  }
  _cpc.caricando = cpcSincronizza(!!forza);
  try { return await _cpc.caricando; }
  finally { _cpc.caricando = null; }
}


/* =====================================================================
   CACHE PER SETTIMANA (v18.390.0) — Griglia e Controllo Produzione
   Prima ogni disegno della Griglia (pwSyncCpDataForGrid) e ogni apertura/ridisegno del
   Controllo Produzione (pwControlloLoad) rileggevano TUTTA la settimana con jira_tickets e
   i km per ticket (~150 kB ogni volta), anche solo per colorare le celle verdi.
   Ora: lettura completa la prima volta (e al massimo ogni CPW_COMPLETA_MS, per vedere
   cancellazioni e scritture senza updated_at, es. rinomina commessa/squadra), poi solo le
   righe con updated_at oltre il cursore (margine CPW_MARGINE_MS, l'upsert è idempotente).
   Solo memoria, per utente; «completa» forza la rilettura intera. Solo lettura.
   ===================================================================== */
const CPW_COLONNE = 'commessa,squadra,operatore,giorno,ore_jira,ore_report,km_cad,note,jira_tickets,verificato,km_jira_uploaded,km_jira_last,km_by_ticket,km_last_by_ticket,km_meta_by_ticket,updated_at';
const CPW_COMPLETA_MS = 15 * 60 * 1000;
const CPW_MARGINE_MS = 5 * 60 * 1000;
const CPW_MAX_SETTIMANE = 8;
let _cpw = { utente: null, sett: {} };

function _cpwChiaveRiga(r) { return r.commessa + '|||' + r.squadra + '|||' + r.operatore + '|||' + r.giorno; }

/* Righe di controllo_produzione della settimana (stessa forma della vecchia select). */
async function cpwLeggiSettimana(anno, week, completa) {
  const email = (_sbUser && _sbUser.email) || '';
  if (_cpw.utente !== email) _cpw = { utente: email, sett: {} };
  const k = anno + '|' + week;
  let S = _cpw.sett[k];
  const serveCompleta = !!completa || !S || !S.cursore || (Date.now() - S.fullTs > CPW_COMPLETA_MS);
  if (S && S.caricando) return S.caricando;
  const lavoro = (async () => {
    let q = _sbClient.from('controllo_produzione').select(CPW_COLONNE).eq('anno', anno).eq('week', week);
    if (!serveCompleta) q = q.gt('updated_at', S.cursore);
    const { data, error } = await q;
    if (error) throw error;
    const righe = data || [];
    if (serveCompleta) {
      S = _cpw.sett[k] = { mappa: new Map(), cursore: null, fullTs: Date.now(), caricando: null, uso: Date.now() };
    }
    righe.forEach(r => S.mappa.set(_cpwChiaveRiga(r), r));
    S.cursore = cpcCursoreDa(righe, S.cursore);
    if (serveCompleta && !S.cursore) S.cursore = new Date(Date.now() - CPW_MARGINE_MS).toISOString();
    S.uso = Date.now();
    // poche settimane in memoria
    const chiavi = Object.keys(_cpw.sett);
    if (chiavi.length > CPW_MAX_SETTIMANE) {
      chiavi.sort((a, b) => _cpw.sett[a].uso - _cpw.sett[b].uso).slice(0, chiavi.length - CPW_MAX_SETTIMANE).forEach(x => delete _cpw.sett[x]);
    }
    return Array.from(S.mappa.values());
  })();
  if (S) S.caricando = lavoro;
  try { return await lavoro; }
  finally { if (_cpw.sett[k]) _cpw.sett[k].caricando = null; }
}
