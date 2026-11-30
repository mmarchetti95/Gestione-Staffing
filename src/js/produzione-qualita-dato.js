/* ==================== CONTROLLO PRODUZIONE — colonna «Q.Dato» (v18.329.0) ====================
   Prefisso cpQd*. Mostra, prima di Note, la «Qualità Dato Fornito» dell'elemento della
   Programmazione collegato al cantiere+attività della riga (board SINFI WALKOUT). Serve a capire
   dove ricontrollare i km arrivati da «📡 Importa da board»: un dato Non Conforme o Da Lavorare
   rende meno affidabile l'import.

   Sola lettura. Board = quelle della commessa della riga con una colonna di tipo `stato` intitolata
   «Qualità Dato Fornito» (trovata per titolo, mai per id di board; la board SINFI MMS/PEDESTRIAN ha
   una colonna omonima di testo libero e resta fuori per scelta dell'utente). Abbinamento SOLO dal
   collegamento alla Griglia dell'elemento (`valori.__griglia = { cantiere, attivita }`, scritto da
   «🔗 Collega alla Griglia»), con la stessa chiave della Programmazione → Griglia (_prgGChiave):
   mai per nome. Un collegamento senza attività vale per tutto il cantiere.
   Dati: memoria della Programmazione (_prg), caricata al login da prgGPrepara e tenuta allineata
   dal suo Realtime (_prgRtRender → cpQdOnDataChanged). La colonna compare solo se nella settimana
   c'è almeno una commessa con una board così. */

const CP_QD_COL_RE = /^qualita\s*(del\s*)?dato/;
const CP_QD_WO_RE = /\bwo\b|walk\s*out/;          // attività WO: senza elemento collegato mostrano «—»

function cpQdColonna(b) {
  return prgCols(b).find(c => c.tipo === 'stato' && CP_QD_COL_RE.test(caNorm(c.titolo || ''))) || null;
}

function cpQdBoards(commessa) {
  if (typeof _prg === 'undefined' || !commessa) return [];
  return _prg.boards.filter(b => b.commessa && b.commessa === commessa && _prg.caricate[b.id] && cpQdColonna(b));
}

/* Indice per commessa: chiave _prgGChiave → [{ b, col, el }], ricostruito quando cambiano i dati. */
let _cpQdIndice = null;
function _cpQdIdx(commessa) {
  if (!_cpQdIndice) _cpQdIndice = {};
  if (_cpQdIndice[commessa]) return _cpQdIndice[commessa];
  const perChiave = new Map();
  cpQdBoards(commessa).forEach(b => {
    const col = cpQdColonna(b);
    prgEls(b.id).forEach(el => {
      const g = el.valori && el.valori[PRG_LINK];
      if (!g || !g.cantiere) return;
      const k = _prgGChiave(commessa, g.cantiere, g.attivita || '');
      if (!perChiave.has(k)) perChiave.set(k, []);
      perChiave.get(k).push({ b, col, el });
    });
  });
  return (_cpQdIndice[commessa] = perChiave);
}

/* Elementi collegati alle voci (cantiere+attività) di una riga, senza doppioni. */
function cpQdElementi(commessa, voci) {
  const idx = _cpQdIdx(commessa), out = [], visti = new Set();
  const add = arr => (arr || []).forEach(x => { if (!visti.has(x.el.id)) { visti.add(x.el.id); out.push(x); } });
  (voci || []).forEach(v => {
    if (!v || !v.cantiere) return;
    const prima = out.length;
    if (v.attivita) add(idx.get(_prgGChiave(commessa, v.cantiere, v.attivita)));
    if (out.length === prima) add(idx.get(_prgGChiave(commessa, v.cantiere, '')));
    // Giorno senza attività: vale l'unico elemento collegato a quel cantiere.
    if (out.length === prima && !v.attivita) {
      const pref = caNorm(v.cantiere) + '|';
      const cand = [];
      idx.forEach((arr, k) => { if (k.startsWith(pref)) cand.push(...arr); });
      if (cand.length === 1) add(cand);
    }
  });
  return out;
}

function cpQdServe(commesse) {
  return (commesse || []).some(c => cpQdBoards(c).length > 0);
}

function cpQdCellHtml(commessa, voci) {
  if (!cpQdBoards(commessa).length) return '';
  const els = cpQdElementi(commessa, voci);
  if (!els.length) {
    const wo = (voci || []).some(v => CP_QD_WO_RE.test(caNorm(v.attivita || '')));
    return wo ? '<span style="color:#cbd5e1" title="' + esc('Nessun elemento della Programmazione collegato a questo cantiere/attività.\nSi collega dalla Programmazione con «🔗 Collega alla Griglia».') + '">—</span>' : '';
  }
  const apre = cpQdPuoAprire();
  return els.map(x => {
    const v = x.el.valori ? x.el.valori[x.col.id] : null;
    const o = v ? (x.col.opzioni || []).find(z => z.id === v) : null;
    const nome = (x.el.valori && x.el.valori.__nome) || '';
    const label = o ? o.label : (v ? '?' : '—');
    const colore = o ? (o.colore || '#c4c4c4') : (v ? '#94a3b8' : '#e2e8f0');
    const testo = o || v ? prgTestoSuColore(colore) : '#64748b';
    const ttl = x.b.nome + (nome ? ' · ' + nome : '') + '\n' + (x.col.titolo || 'Qualità Dato Fornito') + ': ' +
      (o ? o.label : (v ? 'etichetta non più presente fra quelle della colonna' : 'non compilata')) +
      (apre ? '\n\nClic: apri l\'elemento nella Programmazione' : '');
    return '<span class="cp-qd-lbl" data-help-key="cp-qdato" data-el="' + esc(String(x.el.id)) + '" title="' + esc(ttl) +
      '" style="display:block;max-width:110px;margin:1px 0;padding:1px 6px;border-radius:4px;font-size:10px;font-weight:600;line-height:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:' +
      esc(colore) + ';color:' + testo + ';' + (apre ? 'cursor:pointer;' : '') + '"' +
      (apre ? ' onclick="cpQdApri(this)"' : '') + '>' + esc(label) + '</span>';
  }).join('');
}

function cpQdPuoAprire() {
  return typeof sbCanSeePage !== 'function' || sbCanSeePage('programmazione');
}

/* Clic sul badge: apre l'elemento nel pannello della Programmazione (come «📋 Apri» della Mappa). */
function cpQdApri(span) {
  if (!span || !cpQdPuoAprire()) return;
  const id = Number(span.dataset.el);
  const el = prgEl(id);
  if (!el) return;
  _prg.boardId = el.board_id;
  _prg.pref.board = el.board_id;
  prgSalvaPref();
  _prg.sel = new Set();
  switchScreen('programmazione');
  prgApriDrawer(id, 'dettagli');
}

/* Ridisegna le sole celle Q.Dato (niente perdita di focus negli input della tabella). */
function cpQdApplicaDom() {
  document.querySelectorAll('#cp-table-container .cp-table td.cp-qd').forEach(td => {
    let voci = [];
    try { voci = JSON.parse(td.dataset.voci || '[]'); } catch (_) {}
    td.innerHTML = cpQdCellHtml(td.dataset.commessa || '', voci);
  });
}

/* Dati della Programmazione cambiati (Realtime o fine caricamento al login). Se la colonna deve
   comparire o sparire serve un render completo, rimandato finché si scrive in un campo. */
let _cpQdRimandato = false;
function cpQdOnDataChanged() {
  _cpQdIndice = null;
  const cont = document.getElementById('cp-table-container');
  const tab = cont && cont.querySelector('.cp-table');
  if (!tab) return;
  const commesse = [...new Set([...cont.querySelectorAll('tr[data-cpk]')].map(tr => (tr.dataset.cpk || '').split('|||')[0]))];
  const presente = !!tab.querySelector('th.cp-qd');
  if (cpQdServe(commesse) === presente) { cpQdApplicaDom(); return; }
  const att = document.activeElement;
  if (att && cont.contains(att) && att.matches('input, textarea, select')) {
    if (!_cpQdRimandato) {
      _cpQdRimandato = true;
      att.addEventListener('blur', () => setTimeout(() => { _cpQdRimandato = false; cpQdOnDataChanged(); }, 0), { once: true });
    }
    return;
  }
  const scroll = cont.scrollTop;
  pwControlloRender();
  cont.scrollTop = scroll;
}

HELP_TEXTS['cp-qdato'] = 'Qualità Dato Fornito dell\'elemento della Programmazione (board SINFI WALKOUT) collegato a questo cantiere e attività. Se è Non Conforme, Da Lavorare o Assente, conviene ricontrollare bene i km arrivati da «📡 Importa da board».\n\nSola lettura: il valore si cambia nella Programmazione, e qui si aggiorna da solo. Clic sull\'etichetta per aprire l\'elemento.\n\n«—» = nessun elemento collegato: si collega dalla Programmazione con «🔗 Collega alla Griglia».';
