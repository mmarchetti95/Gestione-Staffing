/* ===== CONTROLLO PRODUZIONE: ORE MYSOND ===== */
// "📥 Carica MySond" importa l'export delle ore inserite in MySond (stesso formato dell'export
// ferie: Dipendente, commessa, voce, attività 1°/2° livello, descrizione, dataintervento
// Anno/Mese/Giorno, Somma di durata), abbina i dipendenti agli operatori con
// pwFerieMatchOperatore e salva un totale per operatore+giorno nella tabella Supabase
// `mysond_ore` (condivisa, una riga per data+operatore, dettaglio in jsonb). La colonna
// "MySond" accanto a "Ore Jira" mostra il totale del giorno dell'operatore (tutte le commesse,
// come Ore Jira); click = modal con la composizione. Non tocca controllo_produzione né Jira.

HELP_TEXTS['cp-mysond'] = 'Carica l\'export Excel delle ore inserite in MySond (colonne Dipendente, commessa, voce, attività, descrizione, dataintervento Anno/Mese/Giorno, Somma di durata).\n\nPer ogni operatore riconosciuto viene salvato il totale ore di ogni giorno, mostrato nella colonna "MySond" accanto a "Ore Jira" (click sul numero per il dettaglio). Il file può coprire qualsiasi periodo: i giorni presenti nel file sostituiscono quelli caricati in precedenza, gli altri restano invariati.\n\nI dipendenti non presenti nel Pool operatori vengono ignorati.';

let _cpMysond = {}; // operatore → { giornoIdx: { ore, dipendente, dettaglio, caricato_at, caricato_da } }
let _cpMysondDi = ''; // 'anno|week' a cui si riferisce _cpMysond (lo legge il Controllo anomalie)

const CP_MYSOND_CHUNK = 500;

function _cpMysondNum(v) {
  const n = typeof v === 'number' ? v : parseFloat(String(v == null ? '' : v).replace(',', '.'));
  return isFinite(n) ? n : 0;
}

function _cpMysondOre(n) {
  return String(Math.round(n * 100) / 100).replace('.', ',');
}

function _cpMysondIsoAdd(iso, days) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/* Data ISO (aaaa-mm-gg) del giorno g (0 = lunedì) della settimana ISO anno/week */
function _cpMysondDataGiorno(anno, week, g) {
  return _cpMysondIsoAdd(isoWeekToMonday(anno, week).toISOString().slice(0, 10), g);
}

/* Carica le ore MySond di una settimana (lun..dom; di default quella mostrata). Settimana
   passata da pwControlloLoad, che la fissa all'inizio della sua lettura: rileggere pwAnno/pwWeek
   qui, dopo un await, prendeva la settimana su cui l'utente era passato nel frattempo e la
   tabella mostrava ore MySond di un'altra settimana. Una tabella mancante o un errore lasciano
   la colonna vuota senza bloccare il Controllo produzione. */
/* v18.390.0: la settimana letta si tiene in memoria CP_MYSOND_TTL_MS (ogni apertura/ridisegno del
   Controllo Produzione la rileggeva). Chiamata senza argomenti (dopo un caricamento del file) =
   sempre rilettura; un caricamento fatto da un collega si vede alla scadenza o al cambio pagina. */
const CP_MYSOND_TTL_MS = 10 * 60 * 1000;
const _cpMysondCache = {};   // 'anno|week' -> { ts, nuovo }
async function cpMysondLoad(anno, week) {
  const forza = (anno == null);
  if (anno == null) anno = pwAnno;
  if (week == null) week = pwWeek;
  const di = anno + '|' + week;
  _cpMysond = {};
  _cpMysondDi = '';
  if (!_sbClient || !_sbUser) return;
  const lun = _cpMysondDataGiorno(anno, week, 0);
  const c = _cpMysondCache[di];
  if (!forza && c && Date.now() - c.ts < CP_MYSOND_TTL_MS) {
    if (anno === pwAnno && week === pwWeek) { _cpMysond = c.nuovo; _cpMysondDi = di; }
    return;
  }
  try {
    const { data, error } = await _sbClient
      .from('mysond_ore')
      .select('data,operatore,dipendente,ore,dettaglio,caricato_at,caricato_da')
      .gte('data', lun)
      .lte('data', _cpMysondIsoAdd(lun, 6));
    if (error) throw error;
    const nuovo = {};
    (data || []).forEach(r => {
      const dow = new Date(r.data + 'T00:00:00Z').getUTCDay();
      if (dow === 0) return; // domenica: fuori dalla tabella (Lun..Sab)
      if (!nuovo[r.operatore]) nuovo[r.operatore] = {};
      nuovo[r.operatore][dow - 1] = {
        data: r.data, ore: Number(r.ore) || 0, dipendente: r.dipendente || '',
        dettaglio: Array.isArray(r.dettaglio) ? r.dettaglio : [],
        caricato_at: r.caricato_at, caricato_da: r.caricato_da,
      };
    });
    _cpMysondCache[di] = { ts: Date.now(), nuovo };
    // Due letture sovrapposte: vince solo quella della settimana ancora mostrata.
    if (anno !== pwAnno || week !== pwWeek) return;
    _cpMysond = nuovo;
    _cpMysondDi = di;
  } catch (e) {
    console.warn('cpMysondLoad:', e);
  }
}

/* Record MySond dell'operatore nel giorno g della settimana MOSTRATA, o null. Ultima difesa
   contro dati di un'altra settimana: il record deve essere stato letto per questa settimana
   e la sua data deve essere proprio quella della colonna. */
function _cpMysondRec(operatore, g) {
  if (_cpMysondDi !== pwAnno + '|' + pwWeek) return null;
  const rec = (_cpMysond[operatore] || {})[g];
  if (!rec) return null;
  if (rec.data && rec.data !== _cpMysondDataGiorno(pwAnno, pwWeek, g)) {
    console.warn('MySond: record del ' + rec.data + ' scartato per ' + operatore + ' (giorno ' + g + ' della W' + pwWeek + ')');
    return null;
  }
  return rec;
}

/* Cella "MySond" di una riga del Controllo produzione. In ambra se le Ore Jira del giorno
   (entrambe sono il totale giornaliero dell'operatore) escono dall'intervallo atteso: fra le
   ore di lavoro senza viaggio e quelle con il viaggio (stessa regola del Controllo anomalie). */
function cpMysondCellHtml(operatore, g, jVal, cantieri) {
  const rec = _cpMysondRec(operatore, g);
  if (!rec) return '<span style="color:#cbd5e1" title="Nessuna ora MySond caricata per questo giorno">—</span>';
  const jNum = parseFloat(String(jVal));
  const m = cpaMysondRipartisci(rec);
  const diverso = !isNaN(jNum) && cpaMysondScarto(jNum, m, 0.25) !== 0;
  const ttl = 'Totale ore MySond del giorno (' + rec.dettaglio.length + ' inseriment' + (rec.dettaglio.length === 1 ? 'o' : 'i') + ')'
    + (m.viaggio > 0 ? ', di cui ' + _cpMysondOre(m.viaggio) + ' h di viaggio (non richieste su Jira)' : '')
    + (diverso ? ' — diverso dalle Ore Jira (' + jVal + ')' : '') + ' — clicca per il dettaglio';
  return '<button type="button" class="cp-mysond-btn' + (diverso ? ' cp-mysond-diff' : '') + '" title="' + esc(ttl) + '"'
    + ' data-op="' + esc(operatore) + '" data-g="' + g + '" data-jval="' + esc(String(jVal == null ? '' : jVal)) + '"'
    + ' data-cantieri="' + esc(JSON.stringify(cantieri || [])) + '" onclick="cpMysondDettaglio(this)">'
    + _cpMysondOre(rec.ore) + '</button>';
}

function cpMysondDettaglio(btn) {
  const operatore = btn.dataset.op;
  const g = parseInt(btn.dataset.g, 10);
  const rec = _cpMysondRec(operatore, g);
  if (!rec) return;
  let cantieri = [];
  try { cantieri = JSON.parse(btn.dataset.cantieri || '[]'); } catch (_) {}
  const norm = s => pwFerieNormTokens(s).join(' ');
  const cantNorm = new Set(cantieri.map(norm).filter(Boolean));

  // Etichetta dalla data salvata nel record, non ricalcolata dalla settimana mostrata.
  const iso = rec.data || _cpMysondDataGiorno(pwAnno, pwWeek, g);
  const dataLbl = ['Dom', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'][new Date(iso + 'T00:00:00Z').getUTCDay()] + ' '
    + iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);

  const voci = rec.dettaglio.slice().sort((a, b) => (b.ore || 0) - (a.ore || 0));
  const m = cpaMysondRipartisci(rec);
  const nonLav = m.nonLavorate;
  const righe = voci.map(v => {
    const isNonLav = cpaMysondNonLavorata(v);
    const isViaggio = !isNonLav && cpaMysondViaggio(v);
    const suCantiere = !isNonLav && v.voce && cantNorm.has(norm(v.voce));
    const att = [v.att1, v.att2].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(' › ');
    const bg = isNonLav ? 'background:#fff7ed;' : (isViaggio ? 'background:#eff6ff;' : (suCantiere ? 'background:#ecfdf5;' : ''));
    return '<tr style="' + bg + '">'
      + '<td class="px-2 py-1 align-top">' + esc(v.commessa || '') + (v.tipo ? '<div class="text-[10px] text-slate-400">' + esc(v.tipo) + '</div>' : '') + '</td>'
      + '<td class="px-2 py-1 align-top">' + esc(v.voce || '') + (suCantiere ? ' <span title="Cantiere pianificato in Griglia per questa riga">📍</span>' : '') + '</td>'
      + '<td class="px-2 py-1 align-top">' + (isViaggio ? '<span title="Viaggio: nella norma non va su Jira">🚐</span> ' : '') + esc(att || '—') + '</td>'
      + '<td class="px-2 py-1 align-top text-slate-500">' + esc(v.descrizione || '') + '</td>'
      + '<td class="px-2 py-1 align-top text-right font-semibold whitespace-nowrap">' + _cpMysondOre(Number(v.ore) || 0) + '</td>'
      + '</tr>';
  }).join('');

  const jVal = btn.dataset.jval;
  const jNum = parseFloat(jVal);
  const scarto = isNaN(jNum) ? 0 : cpaMysondScarto(jNum, m, 0.25);
  const atteso = m.viaggio > 0 ? _cpMysondOre(m.lavoro) + '–' + _cpMysondOre(m.lavoro + m.viaggio) : _cpMysondOre(m.lavoro);
  const jiraLbl = isNaN(jNum) ? 'non sincronizzate'
    : _cpMysondOre(jNum) + ' h' + (scarto ? ' <span class="text-amber-700">(Δ ' + (scarto > 0 ? '+' : '') + _cpMysondOre(scarto) + ' h rispetto alle ' + atteso + ' h attese)</span>' : '');
  const caricato = rec.caricato_at
    ? 'Caricato il ' + new Date(rec.caricato_at).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' }) + (rec.caricato_da ? ' da ' + esc(rec.caricato_da) : '')
    : '';

  document.getElementById('modal-root').innerHTML = `
    <div class="modal-backdrop" onclick="if(event.target===this)closeModal()">
      <div class="bg-white rounded-lg shadow-xl w-full max-w-3xl mx-4 flex flex-col" style="max-height:85vh;">
        <div class="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3">
          <div>
            <div class="font-semibold text-slate-900 text-sm">MySond — ${esc(operatore)} · ${dataLbl}</div>
            <div class="text-xs text-slate-500 mt-0.5">Totale <b>${_cpMysondOre(rec.ore)} h</b>${(nonLav > 0 || m.viaggio > 0) ? ' (di cui ' + [m.viaggio > 0 ? _cpMysondOre(m.viaggio) + ' h di viaggio' : '', nonLav > 0 ? _cpMysondOre(nonLav) + ' h non lavorate' : ''].filter(Boolean).join(', ') + ')' : ''} · Ore Jira ${jiraLbl}</div>
          </div>
          <button class="text-slate-400 hover:text-slate-600 text-lg leading-none" onclick="closeModal()">×</button>
        </div>
        <div class="px-5 py-3" style="overflow-y:auto;">
          <table class="w-full text-xs">
            <thead><tr class="text-left text-slate-500 border-b border-slate-200">
              <th class="px-2 py-1">Commessa</th><th class="px-2 py-1">Voce</th><th class="px-2 py-1">Attività</th><th class="px-2 py-1">Descrizione</th><th class="px-2 py-1 text-right">Ore</th>
            </tr></thead>
            <tbody class="divide-y divide-slate-100">${righe}</tbody>
          </table>
          <div class="text-[11px] text-slate-400 mt-3">Totale del giorno su tutte le commesse. Viaggio (🚐, in azzurro) e ore non lavorate (in arancio) nella norma non vanno su Jira.${cantNorm.size ? ' In verde le voci sul cantiere pianificato in questa riga.' : ''}${rec.dipendente && rec.dipendente !== operatore ? ' In MySond: «' + esc(rec.dipendente) + '».' : ''}${caricato ? ' ' + caricato + '.' : ''}</div>
        </div>
        <div class="px-5 py-3 border-t border-slate-100 flex justify-end">
          <button class="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50" onclick="closeModal()">Chiudi</button>
        </div>
      </div>
    </div>`;
}

function cpMysondPick(inputEl) {
  const file = inputEl.files && inputEl.files[0];
  inputEl.value = ''; // permette di ricaricare lo stesso file
  if (file) cpMysondImportFile(file);
}

// Riepilogo pre-caricamento: showConfirmAsync farebbe l'escape dell'HTML degli elenchi.
// Con errori il bottone diventa rosso «Carica comunque».
function _cpMysondConferma(fileName, bodyHtml, errori) {
  const btnCls = errori ? 'bg-red-600 hover:bg-red-700' : 'bg-teal-600 hover:bg-teal-700';
  return new Promise(resolve => {
    document.getElementById('modal-root').innerHTML = `
      <div class="modal-backdrop">
        <div class="bg-white rounded-lg shadow-xl w-full max-w-2xl mx-4 flex flex-col" style="max-height:85vh;">
          <div class="px-5 py-4 border-b border-slate-100">
            <div class="font-semibold text-slate-900 text-sm">Caricamento ore MySond — controlli</div>
            <div class="text-xs text-slate-500 mt-0.5">${esc(fileName)}</div>
          </div>
          <div class="px-5 py-4" style="overflow-y:auto;">${bodyHtml}</div>
          <div class="px-5 py-3 border-t border-slate-100 flex justify-end gap-2">
            <button id="cpms-cancel" class="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50">Annulla</button>
            <button id="cpms-confirm" class="px-3 py-1.5 text-sm ${btnCls} text-white rounded">${errori ? 'Carica comunque' : 'Carica'}</button>
          </div>
        </div>
      </div>`;
    document.getElementById('cpms-cancel').onclick = () => { closeModal(); resolve(false); };
    document.getElementById('cpms-confirm').onclick = () => { closeModal(); resolve(true); };
  });
}

// Abbina prima gli operatori attivi; solo se nessuno corrisponde prova anche gli ex/scaduti
// (settimane passate), così un omonimo licenziato non rende ambiguo un operatore attivo.
function _cpMysondMatch(nomeExcel, attivi, tutti) {
  const r = pwFerieMatchOperatore(nomeExcel, attivi);
  if (r.match || r.ambiguous) return r;
  return pwFerieMatchOperatore(nomeExcel, tutti);
}


/* ---------- Controlli sull'import ---------- */

const _CP_MYSOND_GG = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];

/* Mese da numero (1..12) o nome italiano, anche abbreviato ("nov", "sett."); -1 se non valido */
function _cpMysondMese(raw) {
  const s = String(raw == null ? '' : raw).trim().toLowerCase().replace(/\.$/, '');
  if (/^\d{1,2}$/.test(s)) {
    const n = parseInt(s, 10);
    return n >= 1 && n <= 12 ? n - 1 : -1;
  }
  if (s.length < 3) return -1;
  const nome = Object.keys(PW_FERIE_MESI).find(m => m === s || m.startsWith(s));
  return nome ? PW_FERIE_MESI[nome] : -1;
}

/* Data ISO di una riga con controllo stretto: { iso } oppure { errore }. Date.UTC accetta
   anche il 31 novembre (diventa il 1° dicembre) o il giorno 45, e prima le ore finivano così
   su un altro giorno senza alcun avviso. Un giorno scritto come "16-nov" deve essere dello
   stesso mese della colonna Mese. */
function _cpMysondData(annoRaw, meseRaw, giornoRaw) {
  const anno = typeof annoRaw === 'number' ? annoRaw : parseInt(String(annoRaw == null ? '' : annoRaw).trim(), 10);
  if (!Number.isInteger(anno) || anno < 2000 || anno > 2100) return { errore: 'anno «' + (annoRaw == null ? '' : annoRaw) + '» non valido' };
  const mese = _cpMysondMese(meseRaw);
  if (mese < 0) return { errore: 'mese «' + (meseRaw == null ? '' : meseRaw) + '» non valido' };
  let gg;
  if (typeof giornoRaw === 'number') {
    gg = giornoRaw;
  } else {
    const s = String(giornoRaw == null ? '' : giornoRaw).trim().toLowerCase();
    const m = s.match(/^(\d{1,2})(?:[\s\-\/.]+([a-zàèéìòù]+)\.?)?$/);
    if (!m) return { errore: 'giorno «' + s + '» non valido' };
    gg = parseInt(m[1], 10);
    if (m[2] && _cpMysondMese(m[2]) !== mese) return { errore: 'giorno «' + s + '» di un mese diverso da «' + meseRaw + '»' };
  }
  const ultimo = new Date(Date.UTC(anno, mese + 1, 0)).getUTCDate();
  if (!Number.isInteger(gg) || gg < 1 || gg > ultimo) return { errore: 'giorno ' + giornoRaw + ' inesistente in ' + meseRaw + ' ' + anno };
  return { iso: anno + '-' + String(mese + 1).padStart(2, '0') + '-' + String(gg).padStart(2, '0') };
}

/* Stesso luogo fra voce MySond e cantiere di Griglia (già normalizzati): uguali, o uno è
   l'inizio dell'altro a parola intera ("moena" ↔ "moena ip"). */
function _cpMysondStessoLuogo(a, b) {
  if (!a || !b) return false;
  return a === b || a.startsWith(b + ' ') || b.startsWith(a + ' ');
}

/* Settimana ISO e giorno (0 = lunedì … 6 = domenica) di una data ISO */
function _cpMysondSettimana(iso) {
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7) - 1, d = +iso.slice(8, 10);
  const w = isoWeekYear(new Date(y, m, d));
  return { anno: w.year, week: w.week, g: (new Date(Date.UTC(y, m, d)).getUTCDay() + 6) % 7 };
}

/* Cantieri di Griglia per operatore e giorno nella settimana della data (cache per settimana):
   idx = { nome: [Map(cantiere normalizzato → nome) × 6] }, null se la settimana è vuota. */
function _cpMysondGriglia(cache, iso) {
  const s = _cpMysondSettimana(iso);
  const k = s.anno + '|' + s.week;
  if (!cache.has(k)) {
    const blocchi = pwData[s.anno] && pwData[s.anno][s.week];
    let idx = null;
    if (Array.isArray(blocchi) && blocchi.length) {
      idx = {};
      blocchi.forEach(bc => (bc.squadre || []).forEach(sq => (sq.operatori || []).forEach(op => {
        if (!op.nome) return;
        const giorni = idx[op.nome] || (idx[op.nome] = [0, 1, 2, 3, 4, 5].map(() => new Map()));
        for (let g = 0; g < 6; g++) {
          pwCellCantieri((op.giorni || {})[g]).forEach(c => {
            const n = pwFerieNormTokens(c).join(' ');
            if (n) giorni[g].set(n, c);
          });
        }
      })));
    }
    cache.set(k, idx);
  }
  return { ...s, idx: cache.get(k) };
}

/* Tutte le righe mysond_ore di un periodo (a pagine: oltre 1000 righe la risposta è troncata) */
async function _cpMysondLeggiPeriodo(da, a, campi) {
  const out = [];
  const PAG = 1000;
  for (let from = 0; ; from += PAG) {
    const { data, error } = await _sbClient.from('mysond_ore').select(campi)
      .gte('data', da).lte('data', a).order('data').order('operatore').range(from, from + PAG - 1);
    if (error) throw error;
    (data || []).forEach(r => out.push(r));
    if (!data || data.length < PAG) break;
  }
  return out;
}

async function _cpMysondInserisci(records) {
  for (let i = 0; i < records.length; i += CP_MYSOND_CHUNK) {
    const { error } = await _sbClient.from('mysond_ore').insert(records.slice(i, i + CP_MYSOND_CHUNK));
    if (error) throw error;
  }
}

async function cpMysondImportFile(file) {
  if (!sbGuardWrite()) return;
  if (!_sbClient || !_sbUser) { showAlertModal('Caricamento non disponibile in modalità offline.'); return; }
  if (typeof XLSX === 'undefined') { showAlertModal('Libreria XLSX non caricata. Verifica la connessione internet e ricarica la pagina.'); return; }

  let rows;
  try {
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: null, raw: true });
  } catch (err) {
    showAlertModal('Errore nella lettura del file:\n\n' + err.message);
    return;
  }

  // L'header non è in riga 1 (prima c'è "Filtri applicati: ..."): lo cerco per contenuto.
  let headerIdx = -1;
  for (let i = 0; i < Math.min(10, rows.length); i++) {
    if ((rows[i] || []).some(c => ('' + (c || '')).trim().toLowerCase() === 'dipendente')) { headerIdx = i; break; }
  }
  if (headerIdx < 0) { showAlertModal('Colonna "Dipendente" non trovata nel file.\n\nVerifica che sia l\'export delle ore MySond.'); return; }
  const header = rows[headerIdx].map(h => ('' + (h || '')).trim().toLowerCase());
  const col = name => header.indexOf(name.toLowerCase());
  const c = {
    dip: col('Dipendente'), commessa: col('commessa'), voce: col('voce'),
    att1: col('attivita_primo_livello'), att2: col('attivita_secondo_livello'),
    descr: col('descrizione'), tipo: col('commessa_tipo'),
    anno: col('dataintervento - Anno'), mese: col('dataintervento - Mese'), giorno: col('dataintervento - Giorno'),
    durata: col('Somma di durata'),
  };
  if (c.anno < 0 || c.mese < 0 || c.giorno < 0 || c.durata < 0) {
    showAlertModal('Colonne attese non trovate ("dataintervento - Anno/Mese/Giorno", "Somma di durata").');
    return;
  }
  const txt = (row, i) => (i >= 0 && row[i] != null) ? ('' + row[i]).trim() : '';
  const pieno = v => v != null && String(v).trim() !== '';
  // Righe sopra l'header ("Filtri applicati: …"): mostrate nel riepilogo, un export filtrato
  // per dipendente o commessa cancellerebbe gli altri dati del periodo.
  const filtri = rows.slice(0, headerIdx).map(r => (r || []).filter(pieno).join(' ')).filter(Boolean).join(' · ');

  const operatori = state.operatori || [];
  const attivi = getOperatoriAttivi();
  const cacheMatch = new Map(); // nome excel → risultato abbinamento
  const unmatched = new Set(), ambiguous = new Set();
  const perCella = new Map();   // "data|||operatore" → record
  const esclusi = { senzaDip: { n: 0, ore: 0 }, data: { n: 0, ore: 0, es: [] }, nonPool: { n: 0, ore: 0 }, ambigui: { n: 0, ore: 0 } };
  const visteRighe = new Set();
  let righeLette = 0, oreLette = 0, righeTotale = 0, totaleFile = null, duplicate = 0, dataMin = null, dataMax = null;
  const RE_TOTALE = /^\s*(totale|total)\b|\b(totale|total)\s*$/i;
  const RE_TOTALE_GENERALE = /^\s*(totale( complessivo| generale)?|total|grand total)\s*$/i;

  for (let r = headerIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || !row.some(pieno)) continue;
    // Righe di totale della pivot (etichetta nelle colonne fino a Dipendente): non sono
    // interventi. Il totale generale serve a verificare che sia stata letta ogni riga.
    const etichetta = row.slice(0, Math.max(c.dip, 0) + 1).find(pieno);
    if (etichetta != null && RE_TOTALE.test(String(etichetta))) {
      righeTotale++;
      if (RE_TOTALE_GENERALE.test(String(etichetta))) totaleFile = _cpMysondNum(row[c.durata]);
      continue;
    }
    const ore = _cpMysondNum(row[c.durata]);
    righeLette++;
    oreLette += ore;
    const nomeExcel = txt(row, c.dip);
    if (!nomeExcel) { esclusi.senzaDip.n++; esclusi.senzaDip.ore += ore; continue; }
    const dt = _cpMysondData(row[c.anno], row[c.mese], row[c.giorno]);
    if (!dt.iso) {
      esclusi.data.n++; esclusi.data.ore += ore;
      if (esclusi.data.es.length < 8) esclusi.data.es.push('riga ' + (r + 1) + ' · ' + nomeExcel + ': ' + dt.errore);
      continue;
    }
    const dataISO = dt.iso;
    const chiaveRiga = [nomeExcel, dataISO, txt(row, c.commessa), txt(row, c.voce), txt(row, c.att1), txt(row, c.att2), txt(row, c.descr), ore].join('\u0001');
    if (visteRighe.has(chiaveRiga)) duplicate++; else visteRighe.add(chiaveRiga);

    if (!cacheMatch.has(nomeExcel)) cacheMatch.set(nomeExcel, _cpMysondMatch(nomeExcel, attivi, operatori));
    const m = cacheMatch.get(nomeExcel);
    if (!m.match) {
      const e = m.ambiguous ? esclusi.ambigui : esclusi.nonPool;
      e.n++; e.ore += ore;
      (m.ambiguous ? ambiguous : unmatched).add(nomeExcel);
      continue;
    }
    if (!dataMin || dataISO < dataMin) dataMin = dataISO;
    if (!dataMax || dataISO > dataMax) dataMax = dataISO;

    const operatore = m.match.nome_esteso || m.match.nome;
    const key = dataISO + '|||' + operatore;
    if (!perCella.has(key)) perCella.set(key, { data: dataISO, operatore, dipendente: nomeExcel, ore: 0, dettaglio: [] });
    const rec = perCella.get(key);
    if (rec.dipendente !== nomeExcel && rec.dipendente.indexOf(nomeExcel) < 0) rec.dipendente += ' / ' + nomeExcel;
    rec.ore = Math.round((rec.ore + ore) * 100) / 100;
    rec.dettaglio.push({
      commessa: txt(row, c.commessa), voce: txt(row, c.voce),
      att1: txt(row, c.att1), att2: txt(row, c.att2),
      descrizione: txt(row, c.descr), tipo: txt(row, c.tipo), ore,
    });
  }
  const arr = n => Math.round(n * 100) / 100;
  oreLette = arr(oreLette);
  Object.values(esclusi).forEach(e => { e.ore = arr(e.ore); });

  if (perCella.size === 0) {
    showAlertModal('Nessuna riga abbinabile a un operatore del Pool trovata nel file (' + righeLette + ' righe lette'
      + (esclusi.data.n ? ', ' + esclusi.data.n + ' con data non valida' : '') + ').'
      + (esclusi.data.es.length ? '\n\n' + esclusi.data.es.join('\n') : ''));
    return;
  }
  const records = [...perCella.values()];
  const oreSalvate = arr(records.reduce((s, r) => s + r.ore, 0));

  /* ----- Controlli sul contenuto ----- */
  const oggi = new Date().toISOString().slice(0, 10);
  const fmt = iso => iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);
  const fmtG = iso => _CP_MYSOND_GG[_cpMysondSettimana(iso).g] + ' ' + iso.slice(8, 10) + '/' + iso.slice(5, 7);
  const oltre = [], futuro = [], altroGiorno = [];
  const perSettimana = new Map();
  const cacheGriglia = new Map();
  records.forEach(rec => {
    const m = cpaMysondRipartisci(rec);
    if (rec.ore > 16) oltre.push(rec);
    if (rec.data > oggi && m.lavoro + m.viaggio > 0) futuro.push(rec);
    const gr = _cpMysondGriglia(cacheGriglia, rec.data);
    const ks = gr.anno + '|' + gr.week;
    if (!perSettimana.has(ks)) perSettimana.set(ks, { anno: gr.anno, week: gr.week, giorni: 0, ore: 0 });
    const ps = perSettimana.get(ks);
    ps.giorni++; ps.ore += rec.ore;
    // Voce di lavoro che in Griglia l'operatore ha in un ALTRO giorno della stessa settimana e
    // non in questo: ore probabilmente sul giorno sbagliato (in MySond o nel file).
    const giorni = gr.idx && gr.idx[rec.operatore];
    if (!giorni || gr.g > 5) return;
    const oggiG = [...giorni[gr.g].keys()];
    const visti = new Set();
    rec.dettaglio.forEach(v => {
      if (cpaMysondNonLavorata(v) || cpaMysondViaggio(v)) return;
      const nv = pwFerieNormTokens(v.voce).join(' ');
      if (!nv || visti.has(nv) || oggiG.some(n => _cpMysondStessoLuogo(nv, n))) return;
      const altri = [];
      for (let g = 0; g < 6; g++) {
        if (g !== gr.g && [...giorni[g].keys()].some(n => _cpMysondStessoLuogo(nv, n))) altri.push(_CP_MYSOND_GG[g]);
      }
      if (!altri.length) return;
      visti.add(nv);
      altroGiorno.push({ rec, voce: v.voce, ore: v.ore, altri, oggi: [...giorni[gr.g].values()] });
    });
  });

  // Operatori pianificati nella settimana mostrata che il file copre ma per cui non ha ore:
  // è l'informazione utile (gli altri dipendenti non abbinati sono quasi sempre di altri reparti).
  const lun = _cpMysondDataGiorno(pwAnno, pwWeek, 0);
  const sab = _cpMysondIsoAdd(lun, 5);
  const copreSettimana = dataMin <= sab && dataMax >= lun;
  const operatoriFile = new Set(records.map(r => r.operatore));
  const mancanti = new Set();
  if (copreSettimana) {
    pwGetWeekData().forEach(bc => (bc.squadre || []).forEach(sq => (sq.operatori || []).forEach(op => {
      if (op.nome && !pwRigaFornitore(op) && !operatoriFile.has(op.nome)
          && Object.values(op.giorni || {}).some(gd => pwCellCantieri(gd || {}).length)) mancanti.add(op.nome);
    })));
  }

  /* ----- Confronto con quanto già caricato nel periodo (serve anche per il ripristino) ----- */
  let precedenti;
  try {
    precedenti = await _cpMysondLeggiPeriodo(dataMin, dataMax, 'data,operatore,dipendente,ore,dettaglio,caricato_at,caricato_da');
  } catch (e) {
    console.error('cpMysondImportFile (lettura precedenti):', e);
    showAlertModal('Impossibile leggere le ore MySond già caricate per il periodo, caricamento annullato:\n\n' + (e.message || e));
    return;
  }
  const precMap = new Map(precedenti.map(p => [p.data + '|||' + p.operatore, p]));
  let nuovi = 0, uguali = 0;
  const cambiati = [];
  records.forEach(r => {
    const p = precMap.get(r.data + '|||' + r.operatore);
    if (!p) nuovi++;
    else if (Math.abs((Number(p.ore) || 0) - r.ore) < 0.005) uguali++;
    else cambiati.push({ r, prima: Number(p.ore) || 0 });
  });
  const spariti = precedenti.filter(p => !perCella.has(p.data + '|||' + p.operatore));
  const sparitiPerOp = new Map();
  spariti.forEach(p => {
    const x = sparitiPerOp.get(p.operatore) || { giorni: 0, ore: 0 };
    x.giorni++; x.ore += Number(p.ore) || 0;
    sparitiPerOp.set(p.operatore, x);
  });
  const fileParziale = precedenti.length >= 20 && spariti.length > precedenti.length * 0.3;

  /* ----- Riepilogo ----- */
  const lista = set => [...set].sort().map(esc).join(', ');
  const STILE = { ok: ['✅', 'text-slate-600'], info: ['•', 'text-slate-600'], warn: ['⚠️', 'text-amber-700'], err: ['⛔', 'text-red-700 font-semibold'] };
  const riga = (liv, html, dettagli) => '<div class="' + STILE[liv][1] + '">' + STILE[liv][0] + ' ' + html
    + (dettagli && dettagli.length ? '<details class="mt-0.5 ml-4 font-normal"><summary class="cursor-pointer text-slate-500">dettaglio</summary>'
      + '<div class="text-slate-600">' + dettagli.map(d => '<div>' + d + '</div>').join('') + '</div></details>' : '')
    + '</div>';
  const h = n => _cpMysondOre(arr(n)) + ' h';
  let errori = 0;
  const out = [];

  out.push(riga('info', righeLette + ' righe lette, periodo <b>' + fmt(dataMin) + ' – ' + fmt(dataMax) + '</b>'));
  if (filtri) out.push(riga('info', 'Filtri dell\'export: <span class="text-slate-500">' + esc(filtri.slice(0, 300)) + '</span>'));
  out.push(riga('info', '<b>' + operatoriFile.size + '</b> operatori riconosciuti, ' + perCella.size + ' giorni-operatore, ' + h(oreSalvate)));
  out.push(riga('info', 'Per settimana', [...perSettimana.values()].sort((a, b) => a.anno - b.anno || a.week - b.week).map(s => {
    const l = _cpMysondDataGiorno(s.anno, s.week, 0);
    return 'W' + s.week + ' (' + fmt(l).slice(0, 5) + ' – ' + fmt(_cpMysondIsoAdd(l, 6)).slice(0, 5) + '): ' + s.giorni + ' giorni-operatore, ' + h(s.ore);
  })));

  // Quadratura ore: ogni ora del file è salvata o esclusa per un motivo preciso.
  const oreEscluse = arr(esclusi.senzaDip.ore + esclusi.data.ore + esclusi.nonPool.ore + esclusi.ambigui.ore);
  const quadra = Math.abs(arr(oreSalvate + oreEscluse) - oreLette) < 0.01;
  if (!quadra) { errori++; out.push(riga('err', 'Le ore non quadrano: ' + h(oreLette) + ' nel file, ' + h(oreSalvate) + ' da salvare + ' + h(oreEscluse) + ' escluse')); }
  if (totaleFile != null) {
    if (Math.abs(totaleFile - oreLette) < 0.01) out.push(riga('ok', 'Totale del file (' + h(totaleFile) + ') uguale alla somma delle righe lette'));
    else { errori++; out.push(riga('err', 'Il totale del file (' + h(totaleFile) + ') è diverso dalla somma delle righe lette (' + h(oreLette) + '): alcune righe non sono state lette correttamente')); }
  } else if (righeTotale) {
    out.push(riga('info', righeTotale + ' righe di subtotale ignorate'));
  }
  if (esclusi.data.n) { errori++; out.push(riga('err', esclusi.data.n + ' righe con data non valida (' + h(esclusi.data.ore) + ') non verranno caricate', esclusi.data.es.map(esc))); }
  if (esclusi.senzaDip.n) { errori++; out.push(riga('err', esclusi.senzaDip.n + ' righe con ore ma senza dipendente (' + h(esclusi.senzaDip.ore) + ') non verranno caricate: l\'export ha celle raggruppate?')); }
  if (unmatched.size) out.push(riga('info', unmatched.size + ' dipendenti non presenti nel Pool operatori (' + h(esclusi.nonPool.ore) + ', ignorati)', [lista(unmatched)]));
  if (ambiguous.size) out.push(riga('warn', ambiguous.size + ' nominativi ambigui (' + h(esclusi.ambigui.ore) + ', ignorati): ' + lista(ambiguous)));
  if (duplicate) out.push(riga('warn', duplicate + ' righe identiche ripetute (stesso dipendente, giorno, voce e ore): sommate'));

  if (altroGiorno.length) {
    out.push(riga('warn', altroGiorno.length + ' voci di lavoro su un cantiere che in Griglia l\'operatore ha in un altro giorno della settimana (giorno probabilmente sbagliato)',
      altroGiorno.sort((a, b) => a.rec.data.localeCompare(b.rec.data) || a.rec.operatore.localeCompare(b.rec.operatore)).map(a =>
        esc(fmtG(a.rec.data)) + ' · <b>' + esc(a.rec.operatore) + '</b>: ' + esc(a.voce) + ' ' + h(a.ore)
        + ' <span class="text-slate-400">— in Griglia ' + esc(a.altri.join(', ')) + (a.oggi.length ? '; quel giorno: ' + esc(a.oggi.join(', ')) : '; quel giorno nessun cantiere') + '</span>')));
  } else {
    out.push(riga('ok', 'Nessuna voce su un cantiere che la Griglia mette in un altro giorno'));
  }
  if (futuro.length) out.push(riga('warn', futuro.length + ' giorni-operatore con ore di lavoro in date future',
    futuro.map(r => esc(fmtG(r.data)) + ' · ' + esc(r.operatore) + ': ' + h(r.ore))));
  if (oltre.length) out.push(riga('warn', oltre.length + ' giorni-operatore oltre 16 h',
    oltre.map(r => esc(fmtG(r.data)) + ' · ' + esc(r.operatore) + ': ' + h(r.ore))));
  if (mancanti.size) out.push(riga('warn', mancanti.size + ' operatori pianificati in W' + pwWeek + ' senza ore nel file', [lista(mancanti)]));
  if (!copreSettimana) out.push(riga('warn', 'Il file non copre la settimana mostrata (W' + pwWeek + '): i dati saranno visibili aprendo le settimane del periodo.'));

  // Confronto con i dati già caricati.
  if (!precedenti.length) {
    out.push(riga('info', 'Nessuna ora MySond già caricata nel periodo'));
  } else {
    out.push(riga('info', 'Rispetto ai dati già caricati: ' + uguali + ' invariati, ' + nuovi + ' nuovi, ' + cambiati.length + ' con ore diverse',
      cambiati.sort((a, b) => a.r.data.localeCompare(b.r.data)).slice(0, 200).map(x =>
        esc(fmtG(x.r.data)) + ' · ' + esc(x.r.operatore) + ': ' + _cpMysondOre(x.prima) + ' → ' + h(x.r.ore))));
    if (spariti.length) {
      if (fileParziale) errori++;
      out.push(riga(fileParziale ? 'err' : 'warn', spariti.length + ' giorni-operatore già caricati (' + sparitiPerOp.size + ' operatori) non sono nel file e verranno cancellati'
        + (fileParziale ? ': il file sembra parziale (filtrato per dipendente o commessa?)' : ''),
        [...sparitiPerOp.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([op, x]) => esc(op) + ': ' + x.giorni + ' gg, ' + h(x.ore))));
    }
  }
  out.push('<div class="mt-2 text-slate-600">Le ore MySond già caricate per i giorni dal ' + fmt(dataMin) + ' al ' + fmt(dataMax) + ' verranno sostituite.'
    + (errori ? ' <b class="text-red-700">Controlla i punti in rosso prima di caricare.</b>' : '') + '</div>');

  if (!await _cpMysondConferma(file.name, '<div class="text-xs space-y-1">' + out.join('') + '</div>', errori)) return;

  /* ----- Salvataggio: cancella il periodo e inserisce; se fallisce rimette i dati di prima ----- */
  const status = document.getElementById('cp-status');
  if (status) status.textContent = '⏳ Caricamento ore MySond…';
  const caricato_da = _sbUser.email || null;
  const daSalvare = records.map(r => ({ ...r, caricato_da }));
  try {
    const { error: delErr } = await _sbClient.from('mysond_ore').delete().gte('data', dataMin).lte('data', dataMax);
    if (delErr) throw delErr;
    await _cpMysondInserisci(daSalvare);
  } catch (e) {
    console.error('cpMysondImportFile:', e);
    let ripristino = 'I dati precedenti sono stati ripristinati.';
    try {
      const { error: delErr } = await _sbClient.from('mysond_ore').delete().gte('data', dataMin).lte('data', dataMax);
      if (delErr) throw delErr;
      await _cpMysondInserisci(precedenti);
    } catch (e2) {
      console.error('cpMysondImportFile (ripristino):', e2);
      ripristino = 'ATTENZIONE: anche il ripristino dei dati precedenti è fallito (' + (e2.message || e2) + '): ricarica il file.';
    }
    if (status) status.textContent = '⚠ Errore caricamento MySond';
    showAlertModal('Errore nel salvataggio delle ore MySond:\n\n' + (e.message || e) + '\n\n' + ripristino);
    await cpMysondLoad();
    pwControlloRender();
    return;
  }

  /* ----- Verifica: si rilegge il periodo e lo si confronta con quanto inviato ----- */
  let verifica;
  try {
    const salvati = await _cpMysondLeggiPeriodo(dataMin, dataMax, 'data,operatore,ore,dettaglio');
    const attesi = new Map(records.map(r => [r.data + '|||' + r.operatore, r]));
    let diversi = 0, estranei = 0;
    salvati.forEach(s => {
      const k = s.data + '|||' + s.operatore;
      const a = attesi.get(k);
      if (!a) { estranei++; return; }
      if (Math.abs((Number(s.ore) || 0) - a.ore) > 0.005 || (Array.isArray(s.dettaglio) ? s.dettaglio.length : -1) !== a.dettaglio.length) diversi++;
      attesi.delete(k);
    });
    verifica = { ok: !attesi.size && !diversi && !estranei, salvati: salvati.length, mancanti: attesi.size, diversi, estranei };
  } catch (e) {
    verifica = { ok: false, errore: e.message || String(e) };
  }

  sbLogActivity('Controllo produzione: ore MySond caricate', {
    periodo: dataMin + '..' + dataMax, operatori: operatoriFile.size, giorni_operatore: perCella.size, ore: oreSalvate,
    righe_data_non_valida: esclusi.data.n, righe_senza_dipendente: esclusi.senzaDip.n, voci_altro_giorno: altroGiorno.length,
    cancellati_non_nel_file: spariti.length, verifica,
  });

  await cpMysondLoad();
  pwControlloRender();
  if (verifica.ok) {
    if (status) status.textContent = '✅ Ore MySond caricate e verificate (' + fmt(dataMin) + ' – ' + fmt(dataMax) + ', ' + verifica.salvati + ' giorni-operatore)';
  } else {
    if (status) status.textContent = '⚠ Ore MySond caricate ma la verifica non torna';
    showAlertModal('Ore MySond caricate, ma la rilettura dal database non corrisponde al file:\n\n'
      + (verifica.errore ? 'Rilettura fallita: ' + verifica.errore
        : verifica.mancanti + ' giorni-operatore mancanti, ' + verifica.diversi + ' con ore diverse, ' + verifica.estranei + ' non presenti nel file (un altro caricamento in contemporanea?)')
      + '\n\nRicarica il file.');
  }
}
