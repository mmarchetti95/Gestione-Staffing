/* ===================== COMMESSE ===================== */
// Mese selezionato per il box "Confronto Preventivo/Effettivo" di ogni commessa attiva
// (nomeCommessa -> indice mese 0-11). Solo stato di vista, non persistito.
let _confrontoMeseSel = {};

/* Nomi univoci delle commesse attive: unione di quelle con righe staffing, quelle
   promosse/create in commesse_attive e quelle presenti solo nei meta, esclusi
   "ORE NON LAVORATE" e le commesse chiuse (state.commesse_escluse). Fonte unica per
   il badge del tab, la KPI "Commesse attive" e il relativo modal di dettaglio: prima
   ognuno rifaceva il conteggio a modo suo e potevano non coincidere (es. il modal
   leggeva solo state.commesse_attive, che copre solo le commesse promosse esplicitamente
   e non quelle con semplici righe di staffing). */
function getNomiCommesseAttive() {
  const set = new Set();
  state.staffing.forEach(r => { if (r.commessa && r.commessa !== 'ORE NON LAVORATE') set.add(r.commessa); }); // tutti gli anni
  state.commesse_attive.forEach(ca => { const n = ca.progetto||ca.nome; if (n && n !== 'ORE NON LAVORATE') set.add(n); });
  Object.keys(state.commesse_attive_meta||{}).forEach(n => { if (n && n !== 'ORE NON LAVORATE') set.add(n); });
  const nomiChiuse = new Set((state.commesse_escluse||[]).map(n => (n||'').trim()).filter(Boolean));
  return [...set].filter(n => !nomiChiuse.has(n.trim())).sort((a,b) => a.localeCompare(b));
}

/* Tab Commesse (v18.336.0): Attive = elenco compatto + pannello laterale con il dettaglio
   della commessa scelta (staffing modificabile, fabbisogno, confronto con la Griglia);
   In partenza = card della pipeline + elenco operatori da trascinare; Chiuse = archivio.
   Stato di vista solo in memoria (filtro, commessa aperta) o in questo browser (tab,
   ordinamento). */
let _cmSel = null;
let _cmFiltro = 'tutte';
let _cmOrd = (function () { try { return localStorage.getItem('db_commesse_ord') || 'scoperte'; } catch (_) { return 'scoperte'; } })();

const CM_FILTRI = [
  { id: 'tutte', label: 'Tutte', test: () => true },
  { id: 'carenza', label: 'In carenza', test: i => i.carenza },
  { id: 'avvisi', label: 'Con avvisi', test: i => i.avvisi.length > 0 },
  { id: 'senza', label: 'Senza risorse', test: i => !i.isONL && i.ass.length === 0 },
];

function cmImpostaTab(tab) {
  if (!['attive', 'pipeline', 'chiuse'].includes(tab)) tab = 'attive';
  state.activeTab = tab;
  try { localStorage.setItem('db_commesse_tab', tab); } catch (_) {}
  renderCommesse();
}

function _cmFmt1(n) { return (Math.round(n * 10) / 10).toFixed(1).replace('.', ','); }

/* Giorni-uomo da mostrare. Dalla v18.361.0 i permessi a ore diventano frazioni di
   giornata (1 h = 0,125 → 0.13) e le somme davano numeri come 11.379999999999999:
   al massimo 1 decimale, virgola italiana, '' per zero (il chiamante mette «—»).
   Il dato resta esatto: si arrotonda solo la vista. */
function ggFmt(n) {
  const v = Math.round((Number(n) || 0) * 10) / 10;
  return v ? String(v).replace('.', ',') : '';
}
// Stesso arrotondamento per le caselle <input type="number"> (punto decimale).
function ggInputVal(n) {
  const v = Math.round((Number(n) || 0) * 10) / 10;
  return v ? String(v) : '';
}

/* Righe staffing per commessa (con _idx = indice in state.staffing) per tutte le
   commesse attive visibili: staffing + promosse senza righe + solo meta, meno le chiuse. */
function _cmRaggruppa() {
  const grouped = {};
  state.staffing.forEach((r, idx) => {
    if (!r.commessa) return;
    if (!grouped[r.commessa]) grouped[r.commessa] = [];
    if (!stfDellAnno(r)) return; // la commessa resta in elenco, le righe sono dell'anno mostrato
    grouped[r.commessa].push({ ...r, _idx: idx });
  });
  state.commesse_attive.forEach(ca => {
    const nome = ca.progetto || ca.nome;
    if (nome && !grouped[nome]) grouped[nome] = [];
  });
  Object.keys(state.commesse_attive_meta || {}).forEach(nome => {
    if (nome && !grouped[nome]) grouped[nome] = [];
  });
  const nomiChiuse = new Set((state.commesse_escluse || []).map(n => (n || '').trim()).filter(Boolean));
  Object.keys(grouped).forEach(k => { if (nomiChiuse.has(k.trim())) delete grouped[k]; });
  return grouped;
}

/* Dati di una riga dell'elenco: risorse, gg del mese e dell'anno, fabbisogno, avvisi. */
function _cmInfo(k, ass) {
  const mc = meseCorrente();
  const meta = state.commesse_attive_meta[k] || {};
  const isONL = k === 'ORE NON LAVORATE';
  const risorse = new Set(ass.map(a => a.risorsa)).size;
  const ggMese = ass.reduce((s, a) => s + (Number(a.mesi[mc]) || 0), 0);
  const ggAnno = ass.reduce((s, a) => s + a.mesi.reduce((x, v) => x + (Number(v) || 0), 0), 0);
  const f = isONL ? null : calcolaFabbisognoCommessa(k);
  let fabb = { cls: 't-neutro', txt: '—', ord: 5, val: 0 };
  if (!isONL) {
    if (ass.length === 0) fabb = { cls: 't-neutro', txt: 'Senza risorse', ord: 2, val: 0 };
    else if (f && f.completata) fabb = { cls: 't-neutro', txt: 'Nessun carico futuro', ord: 4, val: 0 };
    else if (f && f.mesiAttivi > 0) {
      const sr = Math.round(f.surplus * 100) / 100;
      if (sr < -0.05) fabb = { cls: 't-carenza', txt: 'mancano ' + _cmFmt1(-sr) + ' FTE', ord: 0, val: sr };
      else if (sr > 0.05) fabb = { cls: 't-surplus', txt: '+' + _cmFmt1(sr) + ' FTE in più', ord: 1, val: sr };
      else fabb = { cls: 't-ok', txt: 'Ottimale', ord: 3, val: 0 };
    }
  }
  const avvisi = [];
  if (!isONL) {
    const ff = staFabbisognoCommessa(k, meta);
    if (ff && ff.mancano > 0) avvisi.push({ t: ff.livello === 'ko' ? 'r' : 'a', txt: 'mancano ' + ff.mancano + '/' + ff.tot + ' da staffare' });
  }
  if (!isONL) {
    const oltre = [...new Set(ass.map(a => a.risorsa))].filter(n => opStaffatoOltreUscita(n, ANNO, ass).length);
    if (oltre.length) avvisi.push({ t: 'r', txt: '⛔ ' + (oltre.length === 1 ? oltre[0] + ' staffato' : oltre.length + ' persone staffate') + ' dopo la fine del contratto' });
  }
  if (!isONL && !meta.email_referente) avvisi.push({ t: 'a', txt: 'Referente non impostato' });
  if (!isONL && ass.length) {
    const conf = calcolaConfrontoCommessa(k, mc);
    if (!conf.datiGrigliaAssenti) {
      const n = conf.righe.filter(r => r.stato !== 'ok').length;
      if (n) avvisi.push({ t: 'a', txt: n + (n === 1 ? ' scostamento' : ' scostamenti') + ' Griglia ' + MESI[mc] });
    }
  }
  if (f && f.completata) avvisi.push({ t: 'g', txt: 'Valuta la chiusura' });
  return { k: k, meta: meta, ass: ass, isONL: isONL, risorse: risorse, ggMese: ggMese, ggAnno: ggAnno, fabb: fabb, avvisi: avvisi, carenza: fabb.ord === 0 };
}

/* Fine del rapporto nelle caselle dello staffing (v18.382.0). 'cm-fuori' = mese dopo la
   fine, vuoto; 'cm-fuori-ko' = con giorni (o, nel mese in cui finisce, più giorni di quelli
   ancora coperti dal contratto). Usate dal pannello e da _commitInlineCell. */
function cmUscitaCellaCls(usc, i, val) {
  if (!usc || !usc.mesi[i]) return '';
  const max = opUscitaMaxGg(usc, i);
  if (val > (max || 0) + 0.01) return 'cm-fuori-ko';
  return usc.mesi[i] === 'fuori' ? 'cm-fuori' : 'cm-ultimo';
}

function cmUscitaCellaTitolo(usc, i) {
  if (!usc || !usc.mesi[i]) return '';
  const chi = usc.contratto ? 'Il contratto termina il ' : 'Ex collega dal ';
  if (usc.mesi[i] === 'fuori') return ' · ⛔ ' + chi + fmtDate(usc.data) + ': mese dopo la fine del rapporto, non staffabile';
  return ' · ⏳ ' + chi + fmtDate(usc.data) + ': in questo mese al massimo ' + ggFmt(opUscitaMaxGg(usc, i)) + ' gg';
}

function cmUscitaBadgeHtml(usc, nOltre) {
  const tit = (usc.contratto ? 'Contratto a termine fino al ' : 'Ex collega dal ') + fmtDate(usc.data) +
    (nOltre ? ': ha giorni staffati in ' + nOltre + (nOltre === 1 ? ' mese' : ' mesi') + ' dopo la fine del rapporto' : ': i mesi dopo sono tratteggiati');
  return '<span class="cm-usc-badge' + (nOltre ? ' ko' : '') + '" title="' + esc(tit) + '">' + (nOltre ? '⛔ ' : '⏳ ') + 'fino al ' + esc(fmtDate(usc.data)) + '</span>';
}

function _cmPeriodo(meta) {
  if (!meta || (!meta.inizio && !meta.fine)) return '';
  return (meta.inizio ? fmtDate(meta.inizio) : '…') + ' → ' + (meta.fine ? fmtDate(meta.fine) : '…');
}

function _cmAvvisiHtml(avvisi) {
  if (!avvisi.length) return '<span class="text-xs text-slate-400">—</span>';
  return avvisi.map(a => '<span class="db-avv ' + a.t + '">' + esc(a.txt) + '</span>').join('');
}

const _CM_CHEVRON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6"></path></svg>';

function renderCommesse() {
  const panel = document.getElementById('commesse-panel');
  const list = document.getElementById('commesse-list');
  if (!panel || !list) return;
  const split = document.getElementById('cm-split');
  const drawer = document.getElementById('cm-drawer');
  const chips = document.getElementById('cm-chips');
  const tab = ['attive', 'pipeline', 'chiuse'].includes(state.activeTab) ? state.activeTab : 'attive';
  if (tab !== 'attive' && dbEspanso('cm-drawer')) dbEspandi('cm-drawer', false);

  document.getElementById('count-pipeline').textContent = state.pipeline.length;
  document.getElementById('count-attive').textContent = getNomiCommesseAttive().length;
  const cntChiuse = document.getElementById('count-chiuse');
  if (cntChiuse) cntChiuse.textContent = (state.commesse_chiuse || []).length;
  panel.querySelectorAll('.cm-tab').forEach(b => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });

  const q = (state.searchCommesse || '').toLowerCase();
  if (tab === 'pipeline') {
    // NOTA: a differenza della vista Attive, qui NON si filtra per state.commesse_escluse.
    // Quella lista esclude per NOME ed è pensata per le commesse attive (derivate da righe
    // staffing senza id proprio); le commesse pipeline hanno invece un id univoco e un ciclo
    // di vita esplicito (creazione/eliminazione via CRUD). Filtrarle per nome può nascondere
    // per sempre un'opportunità pipeline del tutto legittima che riusa il nome di una vecchia
    // commessa attiva chiusa — causando un conteggio "in partenza" disallineato dalla lista
    // visibile (v18.78.0).
    const filtered = q
      ? state.pipeline.filter(c => ((c.cliente || '') + ' ' + (c.progetto || '') + ' ' + (c.industry || '')).toLowerCase().includes(q))
      : state.pipeline;
    chips.innerHTML = '<span class="text-xs text-slate-500">Trascina un operatore dall\'elenco a destra su una commessa per assegnarlo a tempo pieno sulla sua finestra, oppure usa «+ Aggiungi con tempo specifico».</span>';
    chips.classList.remove('hidden');
    list.innerHTML = filtered.length
      ? '<div class="grid gap-3 p-3" style="grid-template-columns:repeat(auto-fill,minmax(320px,1fr));">' + filtered.map(c => renderCommessaPipelineCard(c)).join('') + '</div>'
      : '<div class="db-vuoto">' + (q ? 'Nessuna commessa corrisponde alla ricerca.' : 'Nessuna commessa in partenza.') + '</div>';
    split.classList.remove('no-drawer');
    drawer.dataset.commessa = '';
    drawer.innerHTML = _cmPoolMiniHtml();
  } else if (tab === 'chiuse') {
    chips.innerHTML = '';
    chips.classList.add('hidden');
    const arch = renderArchivioCommesseChiuse();
    list.innerHTML = arch ? '<div class="p-3">' + arch + '</div>' : '<div class="db-vuoto">' + (q ? 'Nessuna commessa chiusa corrisponde alla ricerca.' : 'Nessuna commessa chiusa.') + '</div>';
    split.classList.add('no-drawer');
  } else {
    chips.classList.remove('hidden');
    _cmRenderLista();
    split.classList.remove('no-drawer');
    _cmRenderDrawer();
  }
  _cmBind(panel);
  // pannello ingrandito: è fuori da #commesse-panel, va legato a parte
  if (drawer && !panel.contains(drawer)) _cmBind(drawer);
}

/* Solo l'elenco delle Attive (filtri, ordinamento, righe): rigenerato anche dopo una
   modifica nel pannello senza toccare il pannello stesso (che ha il fuoco). */
function _cmRenderLista() {
  const list = document.getElementById('commesse-list');
  const chips = document.getElementById('cm-chips');
  if (!list || !chips) return;
  const mc = meseCorrente();
  const grouped = _cmRaggruppa();
  const q = (state.searchCommesse || '').toLowerCase();
  let infos = Object.keys(grouped)
    .filter(k => !q || k.toLowerCase().includes(q) || ((state.commesse_attive_meta[k] || {}).cliente || '').toLowerCase().includes(q))
    .map(k => _cmInfo(k, grouped[k]));
  const f = CM_FILTRI.find(x => x.id === _cmFiltro) || CM_FILTRI[0];

  chips.innerHTML = CM_FILTRI.map(x => {
    const n = infos.filter(i => !i.isONL && x.test(i)).length;
    return '<button type="button" class="db-chip' + (x.id === f.id ? ' on' : '') + '" data-cm-filtro="' + x.id + '">' + x.label + ' <span class="db-chip-n">' + n + '</span></button>';
  }).join('') +
    '<label class="db-ordina" style="margin-left:auto;">Ordina' +
      '<select id="cm-ordine" class="text-xs border border-slate-300 rounded px-1.5 py-1">' +
        [['scoperte', 'più scoperte prima'], ['carico', 'più cariche a ' + MESI[mc].toLowerCase()], ['nome', 'per nome']]
          .map(o => '<option value="' + o[0] + '"' + (_cmOrd === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') +
      '</select></label>';

  infos = infos.filter(i => f.id === 'tutte' || (!i.isONL && f.test(i)));
  infos.sort((a, b) => {
    if (a.isONL !== b.isONL) return a.isONL ? 1 : -1;
    if (_cmOrd === 'nome') return a.k.localeCompare(b.k);
    if (_cmOrd === 'carico') return (b.ggMese - a.ggMese) || a.k.localeCompare(b.k);
    return (a.fabb.ord - b.fabb.ord) || (a.fabb.val - b.fabb.val) || (b.avvisi.length - a.avvisi.length) || a.k.localeCompare(b.k);
  });

  const head = '<div class="db-row-head cm-cols"><div>Commessa</div><div class="db-num">Risorse</div><div class="db-num">gg ' + MESI[mc] + '</div><div class="db-num">gg ' + ANNO + '</div><div>Fabbisogno</div><div>Avvisi</div><div></div></div>';
  const righe = infos.map(i => {
    const sub = [i.meta.cliente, _cmPeriodo(i.meta)].filter(Boolean).join(' · ');
    return '<button type="button" class="db-row cm-cols cm-row' + (i.k === _cmSel ? ' sel' : '') + (i.isONL ? ' muted' : '') + '" data-cm="' + encodeURIComponent(i.k) + '">' +
      '<div style="min-width:0;"><div class="db-nome">' + esc(i.k) + '</div><div class="db-sub">' + esc(sub || (i.isONL ? 'assenze e ore non produttive' : '—')) + '</div></div>' +
      '<div class="db-num">' + i.risorse + '</div>' +
      '<div class="db-num" style="font-weight:600;">' + (ggFmt(i.ggMese) || '—') + '</div>' +
      '<div class="db-num">' + (ggFmt(i.ggAnno) || '—') + '</div>' +
      '<div>' + (i.isONL ? '' : '<span class="db-pill ' + i.fabb.cls + '">' + esc(i.fabb.txt) + '</span>') + '</div>' +
      '<div class="db-avvs">' + (i.isONL ? '' : _cmAvvisiHtml(i.avvisi)) + '</div>' +
      _CM_CHEVRON +
    '</button>';
  }).join('');
  list.innerHTML = righe
    ? head + righe
    : '<div class="db-vuoto">' + (q || f.id !== 'tutte' ? 'Nessuna commessa corrisponde ai filtri.' : 'Nessuna commessa attiva.') + '</div>';
  _cmBindLista();
}

function _cmBindLista() {
  const list = document.getElementById('commesse-list');
  const chips = document.getElementById('cm-chips');
  if (list) list.querySelectorAll('.cm-row').forEach(b => { b.onclick = () => cmSeleziona(decodeURIComponent(b.dataset.cm)); });
  if (chips) {
    chips.querySelectorAll('[data-cm-filtro]').forEach(b => { b.onclick = () => { _cmFiltro = b.dataset.cmFiltro; _cmRenderLista(); }; });
    const sel = document.getElementById('cm-ordine');
    if (sel) sel.onchange = () => { _cmOrd = sel.value; try { localStorage.setItem('db_commesse_ord', _cmOrd); } catch (_) {} _cmRenderLista(); };
  }
}

function cmSeleziona(nome, scorri) {
  _cmSel = nome;
  const list = document.getElementById('commesse-list');
  if (list) list.querySelectorAll('.cm-row').forEach(b => b.classList.toggle('sel', decodeURIComponent(b.dataset.cm) === nome));
  _cmRenderDrawer();
  const drawer = document.getElementById('cm-drawer');
  if (drawer) { _cmBind(drawer); drawer.scrollTop = 0; }
  if (scorri && list) {
    const riga = [...list.querySelectorAll('.cm-row')].find(b => decodeURIComponent(b.dataset.cm) === nome);
    if (riga) riga.scrollIntoView({ block: 'nearest' });
  }
}

/* Box fabbisogno della commessa: FTE (stesso testo delle vecchie card) + fabbisogno per
   skill con quanti ne mancano ancora (v18.381.0). Rigenerato anche da _refreshFabbisognoBox
   a ogni modifica di una casella, così il «mancano» scende mentre si staffa. */
function _cmFabbisognoHtml(k) {
  if (k === 'ORE NON LAVORATE') return '';
  return _cmFabbFteHtml(k) + staFabbisognoDrawerHtml(k, state.commesse_attive_meta[k] || {});
}

function _cmFabbFteHtml(k) {
  const f = calcolaFabbisognoCommessa(k);
  if (!f) return '';
  if (f.completata) {
    return '<div class="fabbisogno-box my-2 p-2 rounded border bg-slate-100 border-slate-300 text-[11px] text-slate-600">' +
      '<b>⓵ Nessun carico futuro</b> · Tutti i ' + f.mesiAttiviStorici + ' mesi allocati sono nel passato. ' +
      'Valuta di <b>chiudere</b> questa commessa per liberare formalmente le risorse.</div>';
  }
  if (!(f.mesiAttivi > 0)) return '';
  const sr = Math.round(f.surplus * 100) / 100;
  let sLabel, sCls, sIcon;
  if (sr > 0.05) { sLabel = '+' + sr.toFixed(2) + ' FTE surplus'; sCls = 'bg-amber-100 text-amber-800 border-amber-300'; sIcon = '⚠'; }
  else if (sr < -0.05) { sLabel = Math.abs(sr).toFixed(2) + ' FTE carenza'; sCls = 'bg-red-100 text-red-800 border-red-300'; sIcon = '🔴'; }
  else { sLabel = 'ottimale'; sCls = 'bg-emerald-100 text-emerald-800 border-emerald-300'; sIcon = '✓'; }
  const storico = f.mesiAttiviStorici > 0 ? ' <span class="text-[9px] text-slate-500">(+' + f.mesiAttiviStorici + ' storici)</span>' : '';
  const fabbSrc = f.risDichiarate !== null ? '<span class="text-[9px] font-medium bg-blue-100 text-blue-700 px-1 rounded ml-1">📋 dichiarato</span>' : '<span class="text-[9px] text-slate-500 ml-1">(stimato)</span>';
  const meseRif = f.risDichiarate !== null && f.mesePeggioreFuturo >= 0 ? MESI_LONG[f.mesePeggioreFuturo] : null;
  const fteLabel = f.risDichiarate !== null
    ? '<b>' + (f.fteMesePeggiore || 0).toFixed(2) + ' FTE</b> nel mese più scoperto' + (meseRif ? ' <b>(' + meseRif + ')</b>' : '') + ' su <b>' + f.nNecessari + '</b> richiesti ' + fabbSrc
    : f.fteNec + ' FTE stimati (picco ' + f.ftePicco.toFixed(2) + ' a ' + (f.mesePicco >= 0 ? MESI_LONG[f.mesePicco] : '—') + ') ' + fabbSrc;
  return '<div class="fabbisogno-box my-2 p-2 rounded border ' + sCls + '"><div class="flex items-center justify-between gap-2 flex-wrap"><div class="text-[11px]"><span class="font-semibold">Fabbisogno:</span> ' + fteLabel + ' · ' + (ggFmt(f.totGGFuturo) || '0') + ' gg-uomo' + storico + '</div><span class="text-[10px] font-bold px-2 py-0.5 rounded ' + sCls.replace('-100', '-200') + '">' + sIcon + ' ' + sLabel + '</span></div>' +
    (sr > 0.05 ? '<div class="text-[10px] mt-1 text-amber-700">Surplus FTE in <b>' + (meseRif || 'alcuni mesi') + '</b>. Clicca il mese ▲ per dettagli.</div>' : '') +
    (sr < -0.05 ? '<div class="text-[10px] mt-1 text-red-700">Mancano FTE in <b>' + (meseRif || 'alcuni mesi') + '</b>. Clicca il mese ▼ per suggerimenti.</div>' : '') + '</div>';
}

function _cmDrawerKpiHtml(info) {
  const mc = meseCorrente();
  const cella = (lbl, val) => '<div style="background:#f1f5f9;border-radius:8px;padding:8px 10px;"><div style="font-size:11px;color:#475569;">' + lbl + '</div><div style="font-size:18px;font-weight:700;margin-top:1px;">' + val + '</div></div>';
  return cella('Risorse', info.risorse) + cella('gg ' + MESI[mc], ggFmt(info.ggMese) || '—') + cella('gg ' + ANNO, ggFmt(info.ggAnno) || '—');
}

function _cmRenderDrawer() {
  const drawer = document.getElementById('cm-drawer');
  if (!drawer) return;
  const k = _cmSel;
  const grouped = _cmRaggruppa();
  if (!k || !grouped[k]) {
    if (dbEspanso('cm-drawer')) { dbEspandi('cm-drawer', false); return; }
    drawer.dataset.commessa = '';
    drawer.innerHTML = '<div class="db-drawer-vuoto"><div style="font-size:15px;font-weight:600;color:#334155;margin-bottom:4px;">Nessuna commessa aperta</div>Clicca una commessa nell\'elenco per vederne lo staffing mese per mese, il fabbisogno e il confronto con la Griglia.</div>';
    return;
  }
  const ass = grouped[k];
  const info = _cmInfo(k, ass);
  const meta = info.meta;
  const mc = meseCorrente();
  const isONL = info.isONL;
  const enc = encodeURIComponent(k);
  drawer.dataset.commessa = enc;

  const sub = [meta.cliente, _cmPeriodo(meta)].filter(Boolean).map(esc).join(' · ');
  const referente = isONL ? '' : (meta.email_referente
    ? '<div class="db-sub">Referente tecnico: ' + esc(meta.email_referente) + '</div>'
    : '<div class="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 mt-1 inline-block">⚠ referente tecnico non impostato</div>');
  const azioni = isONL ? '' :
    '<div class="flex flex-wrap gap-2 mt-3">' +
      '<button type="button" class="add-risorsa-attiva db-btn-primary" data-commessa="' + enc + '">+ Aggiungi risorsa</button>' +
      '<button type="button" class="edit-attiva db-btn" data-commessa="' + enc + '" title="Modifica dettagli, date, proroga, note">✎ Modifica dettagli</button>' +
      '<button type="button" class="close-commessa db-btn" style="margin-left:auto;color:#065f46;border-color:#a7f3d0;" data-commessa="' + enc + '" title="Chiudi commessa e libera personale">✓ Chiudi commessa</button>' +
    '</div>';

  const requisiti = [];
  // skill e attestati con la copertura della squadra (almeno N, v18.378.0)
  if (!isONL) staRequisitiDrawerHtml(k, meta).forEach(h => requisiti.push(h));
  (meta.dpi_richiesti || []).forEach(d => requisiti.push('<span class="dpi-badge req text-[10px] font-medium bg-yellow-100 text-yellow-800 px-2 py-1 rounded" title="DPI richiesto">🦺 ' + esc(d) + '</span>'));

  const soloGriglia = isONL ? {} : calcolaSoloGrigliaCommessa(k);
  const nomiSoloGriglia = Object.keys(soloGriglia).sort((a, b) => a.localeCompare(b, 'it', { sensitivity: 'base' }));

  let staffing;
  if (!ass.length && !nomiSoloGriglia.length) {
    staffing = '<div class="db-vuoto" style="padding:20px 8px;">Nessuna risorsa allocata.<br>Usa «+ Aggiungi risorsa» per iniziare.</div>';
  } else {
    // In ordine alfabetico; gli ex colleghi (licenziati o con contratto scaduto) in una
    // sezione a parte in fondo, anch'essa alfabetica.
    const perNome = (a, b) => String(a.risorsa || '').localeCompare(String(b.risorsa || ''), 'it', { sensitivity: 'base' }) ||
      String(a.sotto_progetto || '').localeCompare(String(b.sotto_progetto || '')) || (a._idx - b._idx);
    const attivi = ass.filter(a => !isOperatoreLicenziato(a.risorsa)).sort(perNome);
    const exCol = ass.filter(a => isOperatoreLicenziato(a.risorsa)).sort(perNome);
    // Clic sul nome = scheda dell'operatore (con «⬅ Torna alla commessa»).
    const opDi = {};
    (state.operatori || []).forEach(o => { const n = o.nome_esteso || o.nome; if (n && !opDi[n]) opDi[n] = o; });
    const nomeHtml = n => opDi[n]
      ? '<button type="button" class="cm-op-link" data-db-apri-op="' + esc(opDi[n].id) + '" title="Apri la scheda di ' + esc(n) + '">' + esc(n) + '</button>'
      : esc(n);
    let conUscita = false;
    const riga = a => {
      const ggTot = a.mesi.reduce((s, v) => s + (Number(v) || 0), 0);
      // fine del rapporto: mesi dopo tratteggiati, in rosso se hanno giorni (v18.382.0)
      const usc = isONL ? null : opUscitaStaffing(a.risorsa);
      if (usc) conUscita = true;
      let oltreUsc = 0;
      const mesiHtml = a.mesi.map((v, i) => {
        const val = Number(v) || 0;
        const gl = stfGiorniLavorativi(i);
        const isPast = i < mc;
        const uscCls = cmUscitaCellaCls(usc, i, val);
        if (uscCls === 'cm-fuori-ko') oltreUsc++;
        const bgCls = isPast ? 'bg-slate-50' : (val > gl ? 'bg-red-50' : 'bg-white');
        const inputCls = val > gl
          ? 'border-red-400 text-red-700 font-bold'
          : (val > 0 ? 'border-slate-300 text-slate-800 font-medium' : 'border-slate-200 text-slate-400');
        const ferieTit = stfFerieCellaTitolo(state.staffing[a._idx], i);
        const esatto = val && ggInputVal(val) !== String(val) ? ' · valore esatto ' + String(val).replace('.', ',') + ' gg' : '';
        const uscTit = cmUscitaCellaTitolo(usc, i);
        const title = (isPast ? MESI_LONG[i] + ' (mese storico) · ' + gl + ' gg lavorativi' : MESI_LONG[i] + ' · ' + gl + ' gg lavorativi disponibili') + esatto + ferieTit + uscTit;
        return '<td class="p-0.5 ' + bgCls + (uscCls ? ' ' + uscCls : '') + '" title="' + esc(title) + '"' + (ferieTit ? ' style="box-shadow:inset 0 -2px 0 #38bdf8;"' : '') + '>' +
          '<input type="number" min="0" max="99" step="0.5" class="inline-cell-input w-10 text-center text-[11px] border rounded py-0.5 ' + inputCls + (isPast ? ' opacity-50' : '') + '"' +
          ' data-idx="' + a._idx + '" data-mese="' + i + '" data-gl="' + gl + '" value="' + ggInputVal(val) + '" placeholder="·" aria-label="' + esc(a.risorsa) + ', ' + MESI_LONG[i] + '">' +
        '</td>';
      }).join('');
      const ex = isOperatoreLicenziato(a.risorsa);
      return '<tr class="border-b border-slate-100 staffing-row" data-idx="' + a._idx + '">' +
        '<td class="p-1 text-xs font-medium text-slate-800 sticky left-0 bg-white whitespace-nowrap" style="z-index:2;box-shadow:1px 0 0 #e2e8f0;">' + nomeHtml(a.risorsa) + (ex ? '<span class="text-[9px] font-semibold bg-red-100 text-red-500 rounded px-1 ml-1">ex</span>' : '') +
          (usc && (!ex || oltreUsc) ? cmUscitaBadgeHtml(usc, oltreUsc) : '') + '</td>' +
        mesiHtml +
        '<td class="text-center text-xs font-semibold text-slate-700 px-1 row-total" data-idx="' + a._idx + '">' + (ggFmt(ggTot) || '—') + '</td>' +
        '<td class="p-1 text-right"><button type="button" class="del-staffing text-xs text-slate-400 hover:text-red-600" data-idx="' + a._idx + '" title="Rimuovi tutta questa riga" aria-label="Rimuovi la riga di ' + esc(a.risorsa) + '">🗑</button></td>' +
      '</tr>';
    };
    // In Griglia ma senza riga di staffing: sola lettura, giorni effettivi
    const rigaGriglia = n => {
      const mesi = soloGriglia[n];
      return '<tr class="border-b border-slate-100">' +
        '<td class="p-1 text-xs font-medium text-slate-800 sticky left-0 bg-white whitespace-nowrap" style="z-index:2;box-shadow:1px 0 0 #e2e8f0;">' + nomeHtml(n) + '</td>' +
        mesi.map((v, i) => '<td class="text-center text-[11px] p-0.5 ' + (v ? 'text-blue-700 font-semibold' : 'text-slate-300') + '" title="' + MESI_LONG[i] + ': ' + v + ' gg effettivi in Griglia">' + (v || '·') + '</td>').join('') +
        '<td class="text-center text-xs font-semibold text-blue-700 px-1">' + mesi.reduce((s, v) => s + v, 0) + '</td><td></td>' +
      '</tr>';
    };
    const rows = attivi.map(riga).join('') +
      (exCol.length
        ? '<tr class="cm-staff-sep"><td colspan="15"><span>Ex colleghi · ' + exCol.length + '</span></td></tr>' + exCol.map(riga).join('')
        : '') +
      (nomiSoloGriglia.length
        ? '<tr class="cm-staff-sep"><td colspan="15"><span>⚡ In Griglia senza staffing · giorni effettivi · ' + nomiSoloGriglia.length + '</span></td></tr>' + nomiSoloGriglia.map(rigaGriglia).join('')
        : '');
    staffing = '<div class="cm-staff-wrap overflow-x-auto border border-slate-200 rounded"><table class="cm-staff-table w-full text-[10px]">' +
      '<thead class="bg-slate-50"><tr>' +
        '<th class="text-left text-xs font-semibold text-slate-600 p-1 sticky left-0 bg-slate-50" style="z-index:2;box-shadow:1px 0 0 #e2e8f0;">Risorsa</th>' +
        MESI.map((m, i) => '<th data-mese="' + i + '" class="text-center text-[9px] font-medium ' + (i < mc ? 'text-slate-400' : 'text-slate-600') + ' px-0.5">' + m + '</th>').join('') +
        '<th class="text-center text-[9px] font-medium text-slate-600 px-1">TOT</th><th></th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<div class="text-[11px] text-slate-500 mt-1">Clic su un numero per cambiarlo (Invio per salvare, Esc per annullare). In rosso i mesi oltre i giorni lavorativi.' +
        (conUscita ? ' <span class="cm-usc-legenda"><i></i> tratteggiati i mesi dopo la fine del contratto: <b class="text-red-700">pieni di rosso se hanno giorni staffati</b>.</span>' : '') + '</div>';
  }
  const meseSel = _confrontoMeseSel[k] !== undefined ? _confrontoMeseSel[k] : mc;

  drawer.innerHTML =
    '<div class="db-drawer-head">' +
      '<div style="display:flex;align-items:center;gap:8px;">' +
        '<div style="font-size:11px;font-weight:700;color:#475569;text-transform:uppercase;letter-spacing:.05em;">' + (isONL ? 'Ore non lavorate' : 'Commessa attiva') + '</div>' +
        dbEspandiBtnHtml('cm-drawer') +
      '</div>' +
      '<h2 style="margin:3px 0 2px;font-size:19px;font-weight:700;color:#0f172a;">' + esc(k) + '</h2>' +
      (sub ? '<div class="db-sub" style="white-space:normal;">' + sub + '</div>' : '') +
      referente +
      '<div class="cm-drawer-kpi" style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:12px;">' + _cmDrawerKpiHtml(info) + '</div>' +
      azioni +
    '</div>' +
    '<div class="db-drawer-body">' +
      '<div class="cm-fabb-slot">' + _cmFabbisognoHtml(k) + '</div>' +
      (requisiti.length ? '<div class="db-dett-tit">Requisiti</div><div class="flex flex-wrap gap-1">' + requisiti.join('') + '</div>' : '') +
      '<div class="db-dett-tit">Staffing ' + ANNO + ' (gg-uomo)</div>' + staffing +
      (isONL ? '' : (dbEspanso('cm-drawer') ? renderConfrontoBox(k, meseSel).replace('<details ', '<details open ') : renderConfrontoBox(k, meseSel))) +
    '</div>';
  if (!dbEspanso('cm-drawer')) _cmScorriStaffing();
}

/* Porta la tabella dello staffing (12 mesi, più larga del pannello) al mese scorso, così
   mese corrente e successivi sono in vista. Serve il pannello visibile (offsetLeft). */
function _cmScorriStaffing() {
  const wrap = document.querySelector('#cm-drawer .cm-staff-wrap');
  if (!wrap || !wrap.offsetParent) return;
  const th = wrap.querySelector('th[data-mese="' + Math.max(0, meseCorrente() - 1) + '"]');
  const primo = wrap.querySelector('th');
  if (th && primo) wrap.scrollLeft = Math.max(0, th.offsetLeft - primo.offsetWidth);
}

/* «In partenza»: operatori attivi da trascinare sulle card, i più liberi in cima. */
function _cmPoolMiniHtml() {
  const mc = meseCorrente();
  const mesi3 = [mc, Math.min(11, mc + 1), Math.min(11, mc + 2)];
  const ops = getOperatoriAttivi()
    .map(op => ({ op: op, s: operatoreSatPeriodo(op, mesi3) }))
    .sort((a, b) => (a.s - b.s) || (a.op.nome_esteso || '').localeCompare(b.op.nome_esteso || ''));
  const righe = ops.map(x => {
    const op = x.op;
    const prov = provinciaInfo(op.provincia);
    const dove = op.comune_residenza || (prov ? prov.nome : operatoreRegione(op));
    const pct = Math.round(x.s * 100);
    return '<div class="op-card cm-pool-op" draggable="true" data-op-id="' + esc(op.id) + '" data-nome="' + esc((op.nome_esteso || '').toLowerCase() + ' ' + (op.skills || []).join(' ').toLowerCase()) + '"' +
      ' style="display:grid;grid-template-columns:minmax(0,1fr) 90px;gap:10px;align-items:center;padding:8px 14px;border-bottom:1px solid #eef2f6;background:#fff;" title="Trascina su una commessa in partenza">' +
      '<div style="min-width:0;"><div class="db-nome" style="font-size:13px;">' + esc(op.nome_esteso) + '</div><div class="db-sub">' + esc([dove, (op.skills || []).slice(0, 3).join(', ')].filter(Boolean).join(' · ')) + '</div></div>' +
      '<div style="display:flex;align-items:center;gap:6px;"><span class="db-bar"><div class="' + satColorClass(x.s) + '" style="width:' + Math.min(100, pct) + '%;"></div></span><span style="font-size:11.5px;font-weight:600;width:34px;text-align:right;">' + pct + '%</span></div>' +
    '</div>';
  }).join('');
  return '<div class="db-drawer-head" style="padding-bottom:10px;">' +
      '<h2 style="margin:0;font-size:15px;font-weight:700;color:#0f172a;">Operatori disponibili</h2>' +
      '<div class="db-sub" style="white-space:normal;margin:2px 0 8px;">I più liberi nei prossimi 3 mesi in cima. Trascinali su una commessa.</div>' +
      '<input id="cm-pool-cerca" type="text" class="db-search" style="width:100%;" placeholder="Cerca nome o skill…" aria-label="Cerca operatore da assegnare">' +
    '</div>' +
    '<div>' + (righe || '<div class="db-vuoto">Nessun operatore attivo.</div>') + '</div>';
}

/* Handler di elenco e pannello: legati sugli elementi appena creati sotto root. */
function _cmBind(root) {
  if (!root) return;
  if (root.id === 'commesse-panel') _cmBindLista();
  // drop handlers per pipeline
  root.querySelectorAll('.drop-zone').forEach(dz => {
    dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('drag-over'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('drag-over'));
    dz.addEventListener('drop', e => {
      e.preventDefault();
      dz.classList.remove('drag-over');
      try {
        const data = JSON.parse(e.dataTransfer.getData('text/plain'));
        if (data.type === 'operatore') assegnaOperatore(dz.dataset.commessaId, data.id);
        else if (data.type === 'assegnazione') spostaAssegnazione(data.commessa_id, data.operatore_id, dz.dataset.commessaId);
      } catch (err) { console.error(err); }
    });
  });
  // operatori trascinabili («In partenza»)
  root.querySelectorAll('.cm-pool-op').forEach(card => {
    card.addEventListener('dragstart', e => {
      e.dataTransfer.setData('text/plain', JSON.stringify({ type: 'operatore', id: card.dataset.opId }));
      card.classList.add('dragging');
    });
    card.addEventListener('dragend', () => card.classList.remove('dragging'));
  });
  const cerca = root.querySelector('#cm-pool-cerca');
  if (cerca) cerca.oninput = () => {
    const t = cerca.value.trim().toLowerCase();
    root.querySelectorAll('.cm-pool-op').forEach(c => { c.style.display = !t || c.dataset.nome.includes(t) ? '' : 'none'; });
  };
  // chip rimozione
  root.querySelectorAll('.chip-remove').forEach(b => b.onclick = () => rimuoviAssegnazione(b.dataset.cid, b.dataset.oid));
  // chip drag (sposta tra commesse)
  root.querySelectorAll('.chip-drag').forEach(chip => {
    chip.addEventListener('dragstart', e => {
      e.dataTransfer.setData('text/plain', JSON.stringify({ type: 'assegnazione', commessa_id: chip.dataset.cid, operatore_id: chip.dataset.oid }));
    });
  });
  root.querySelectorAll('.edit-c').forEach(b => b.onclick = () => openCommessaModal(b.dataset.id));
  root.querySelectorAll('.del-c').forEach(b => b.onclick = () => deleteCommessa(b.dataset.id));
  root.querySelectorAll('.promote-c').forEach(b => b.onclick = () => promuoviCommessa(b.dataset.id));
  // rimozione riga staffing
  root.querySelectorAll('.del-staffing').forEach(b => b.onclick = () => rimuoviRigaStaffing(parseInt(b.dataset.idx)));
  // modifica cella singola staffing (click sul numero) — card pipeline
  root.querySelectorAll('.edit-cell-staffing').forEach(b => b.onclick = () => openEditCellModal(parseInt(b.dataset.idx), parseInt(b.dataset.mese)));

  // INPUT INLINE — pannello della commessa attiva: validazione e salvataggio on-blur/Enter
  root.querySelectorAll('.inline-cell-input').forEach(inp => {
    const origVal = inp.value;
    inp.addEventListener('input', () => {
      const v = parseFloat(inp.value);
      const gl = parseInt(inp.dataset.gl) || 20;
      inp.classList.remove('over-limit', 'modified');
      if (inp.value !== '' && inp.value !== origVal) inp.classList.add('modified');
      if (!isNaN(v) && v > gl) {
        inp.classList.add('over-limit');
        inp.title = `⚠ ${v} gg supera i ${gl} giorni lavorativi di ${MESI_LONG[parseInt(inp.dataset.mese)]}`;
      }
    });
    inp.addEventListener('blur', () => _commitInlineCell(inp));
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); inp.blur(); }
      if (e.key === 'Escape') { inp.value = origVal; inp.blur(); }
    });
  });
  // aggiungi risorsa su commessa pipeline
  root.querySelectorAll('.add-risorsa-pipeline').forEach(b => b.onclick = () => {
    const c = state.pipeline.find(p => p.id === b.dataset.cid);
    if (!c) return;
    const mesi = monthsBetween(c.inizio, c.fine);
    openAddAllocazioneModal(c.progetto, { mesiSuggeriti: mesi, commessaPipeline: c, skillRichieste: c.skills, attestatiRichiesti: c.attestati_richiesti || [], provincia: c.provincia || '', regione: c.regione || '' });
  });
  // aggiungi risorsa su commessa attiva
  root.querySelectorAll('.add-risorsa-attiva').forEach(b => b.onclick = (e) => {
    e.preventDefault(); e.stopPropagation();
    const commessa = decodeURIComponent(b.dataset.commessa);
    const mesiAttivi = new Set();
    stfRighe().filter(r => r.commessa === commessa).forEach(r => {
      r.mesi.forEach((v, i) => { if (Number(v) > 0) mesiAttivi.add(i); });
    });
    const metaAttiva = state.commesse_attive_meta[commessa] || {};
    openAddAllocazioneModal(commessa, { mesiSuggeriti: [...mesiAttivi].sort((a, b) => a - b), provincia: metaAttiva.provincia || '', regione: metaAttiva.regione || '' });
  });
  root.querySelectorAll('.edit-attiva').forEach(b => b.onclick = (e) => {
    e.preventDefault(); e.stopPropagation();
    openCommessaAttivaModal(decodeURIComponent(b.dataset.commessa));
  });
  root.querySelectorAll('.close-commessa').forEach(b => b.onclick = (e) => {
    e.preventDefault(); e.stopPropagation();
    chiudiCommessa(decodeURIComponent(b.dataset.commessa));
  });
  root.querySelectorAll('.restore-commessa').forEach(b => b.onclick = () => ripristinaCommessa(parseInt(b.dataset.idx)));
  root.querySelectorAll('.delete-commessa-chiusa').forEach(b => b.onclick = () => eliminaCommessaChiusa(parseInt(b.dataset.idx)));
  // cambio mese nel box "Confronto Preventivo/Effettivo" — refresh mirato
  root.querySelectorAll('.confronto-mese-sel').forEach(sel => sel.onchange = () => {
    const nome = decodeURIComponent(sel.dataset.commessa);
    _confrontoMeseSel[nome] = parseInt(sel.value, 10);
    _refreshConfrontoBox(nome);
  });
}

function renderCommessaPipelineCard(c) {
  const assegnati = state.assegnazioni.filter(a => a.commessa_id === c.id);
  // righe staffing già esistenti per questa commessa (assegnazioni con tempo specifico)
  const staffingRows = state.staffing
    .map((r, idx) => ({ ...r, _idx: idx }))
    .filter(r => stfDellAnno(r) && r.commessa === c.progetto && r.mesi.some(v => Number(v) > 0));
  // risorse uniche tra entrambe le fonti
  const risorseDaStaffing = new Set(staffingRows.map(r => r.risorsa));
  const risorseDaAssegnazioni = new Set(assegnati.map(a => {
    const op = state.operatori.find(o => o.id === a.operatore_id);
    return op ? op.nome_esteso : null;
  }).filter(Boolean));
  const totRisorseDistinte = new Set([...risorseDaStaffing, ...risorseDaAssegnazioni]).size;
  const pct = c.risorse_necessarie > 0 ? Math.min(100, (totRisorseDistinte/c.risorse_necessarie)*100) : 0;
  const statusColor = pct >= 100 ? 'bg-emerald-500' : (pct >= 50 ? 'bg-amber-500' : 'bg-red-500');

  const chips = assegnati.map(a => {
    const op = state.operatori.find(o => o.id === a.operatore_id);
    if (!op) return '';
    return `<span class="chip chip-drag ${a.forzata?'forzata':''}" draggable="true" data-cid="${c.id}" data-oid="${op.id}" title="${a.forzata?'Assegnazione forzata: skill non presente o operatore saturo':'Assegnazione drag&drop (full-time per tutta la finestra)'}">
      ${op.nome_esteso}
      <button class="chip-remove" data-cid="${c.id}" data-oid="${op.id}" aria-label="Rimuovi">×</button>
    </span>`;
  }).join('');
  const skillBadges = c.skills.map(s => `<span class="skill-badge req">${s}</span>`).join('');
  const attReq = c.attestati_richiesti || [];
  const attBadges = attReq.map(a => `<span class="att-badge req" title="Attestato richiesto: ${a}">${a.length>14 ? a.substring(0,13)+'…' : a}</span>`).join('');
  const dpiReq = c.dpi_richiesti || [];
  const dpiBadges = dpiReq.map(d => `<span class="dpi-badge req" title="DPI richiesto: ${esc(d)}">${esc(d.length>16 ? d.substring(0,15)+'…' : d)}</span>`).join('');

  // tabella allocazioni dettagliate (gg per mese)
  let staffingTable = '';
  if (staffingRows.length > 0) {
    const rows = staffingRows.map(r => {
      const ggTot = r.mesi.reduce((s,v)=>s+(Number(v)||0), 0);
      const mesiHtml = r.mesi.map((v, i) => {
        const val = Number(v) || 0;
        if (val === 0) return `<td class="text-center text-slate-300 px-0.5">·</td>`;
        return `<td class="text-center p-0.5">
          <button class="edit-cell-staffing font-medium text-slate-700 hover:text-teal-700 hover:underline" data-idx="${r._idx}" data-mese="${i}" title="${MESI_LONG[i]}: ${String(val).replace('.', ',')} gg · click per modificare">${ggFmt(val) || '0'}</button>
        </td>`;
      }).join('');
      return `
        <tr class="border-b border-slate-100 hover:bg-slate-50">
          <td class="p-0.5 text-[10px]">${esc(r.risorsa)}${isOperatoreLicenziato(r.risorsa) ? '<span class="text-[9px] font-semibold bg-red-100 text-red-400 rounded px-1 ml-1">ex</span>' : ''}</td>
          ${mesiHtml}
          <td class="text-center text-[10px] font-medium text-slate-600 px-0.5">${ggFmt(ggTot) || '—'}</td>
          <td class="p-0.5 text-right">
            <button class="del-staffing text-[10px] text-slate-400 hover:text-red-600" data-idx="${r._idx}" title="Rimuovi">🗑</button>
          </td>
        </tr>`;
    }).join('');
    staffingTable = `
      <div class="mt-2 overflow-x-auto border border-slate-200 rounded">
        <table class="w-full text-[9px]">
          <thead class="bg-slate-50">
            <tr>
              <th class="text-left p-0.5 font-medium text-slate-500">Risorsa</th>
              ${MESI.map(m => `<th class="text-center px-0.5 font-medium text-slate-500">${m}</th>`).join('')}
              <th class="text-center px-0.5 font-medium text-slate-500">Tot</th>
              <th class="p-0.5"></th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  }

  return `
    <div class="commessa-card bg-white border border-slate-200 rounded-md p-3" data-cid="${c.id}">
      <div class="flex items-start justify-between gap-2 mb-2">
        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-2 mb-1">
            <span class="industry-pill">${esc(c.industry || '—')}</span>
            ${pct >= 100 ? '<span class="text-[10px] bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded">✓ coperta</span>':''}
          </div>
          <div class="font-medium text-sm text-slate-900 truncate" title="${c.progetto}">${esc(c.progetto)}</div>
          <div class="text-xs text-slate-500">${esc(c.cliente)}</div>
          <div class="text-[11px] text-slate-500 mt-1">📅 ${fmtDate(c.inizio)} → ${fmtDate(c.fine)}</div>
          ${!c.email_referente ? '<div class="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 mt-1 inline-block">⚠ referente tecnico non impostato</div>' : ''}
        </div>
        <div class="flex items-center gap-1">
          <button class="promote-c text-xs text-slate-400 hover:text-teal-700" data-id="${c.id}" title="Promuovi a commessa attiva">↗</button>
          <button class="edit-c text-xs text-slate-400 hover:text-teal-700" data-id="${c.id}" title="Modifica">✎</button>
          <button class="del-c text-xs text-slate-400 hover:text-red-600" data-id="${c.id}" title="Elimina">🗑</button>
        </div>
      </div>
      <div class="mb-2">${skillBadges || '<span class="text-[10px] text-slate-400">nessuna skill</span>'}${attBadges ? '<div class="mt-1">'+attBadges+'</div>' : ''}${dpiBadges ? '<div class="mt-1">'+dpiBadges+'</div>' : ''}</div>
      <div class="flex items-center justify-between text-xs text-slate-600 mb-1">
        <span class="font-medium">${totRisorseDistinte}/${c.risorse_necessarie} risorse</span>
        <span class="text-[10px] text-slate-400">${Math.round(pct)}%</span>
      </div>
      <div class="h-1.5 bg-slate-100 rounded mb-2 overflow-hidden">
        <div class="h-full ${statusColor}" style="width:${pct}%"></div>
      </div>
      <div class="drop-zone p-2" data-commessa-id="${c.id}">
        ${chips || '<div class="text-[11px] text-slate-400 text-center py-1">Trascina qui un operatore (full-time per tutta la finestra)</div>'}
      </div>
      ${staffingTable}
      <div class="mt-2 text-right">
        <button class="add-risorsa-pipeline text-xs px-2 py-1 bg-teal-50 text-teal-700 rounded border border-teal-200 hover:bg-teal-100" data-cid="${c.id}">+ Aggiungi con tempo specifico</button>
      </div>
    </div>
  `;
}
