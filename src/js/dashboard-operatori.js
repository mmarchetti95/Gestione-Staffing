/* ===================== POOL OPERATORI ===================== */
function renderSkillFilters() {
  const wrap = document.getElementById('skill-filters');
  wrap.innerHTML = SKILLS.map(s => `
    <button data-skill="${s}" class="skill-filter-btn text-[10px] px-2 py-0.5 rounded border ${state.filters.skills.has(s)?'bg-teal-100 border-teal-400 text-teal-800':'bg-white border-slate-300 text-slate-600'}">${s}</button>
  `).join('');
  wrap.querySelectorAll('.skill-filter-btn').forEach(b => {
    b.onclick = () => {
      const s = b.dataset.skill;
      state.filters.skills.has(s) ? state.filters.skills.delete(s) : state.filters.skills.add(s);
      renderSkillFilters(); renderOperatori();
    };
  });
}

function renderAttestatiFilters() {
  const wrap = document.getElementById('att-filters');
  if (!wrap) return;
  wrap.innerHTML = ATTESTATI.map(a => `
    <label class="flex items-center gap-1.5 py-0.5 text-[11px] hover:bg-slate-100 rounded px-1 cursor-pointer">
      <input type="checkbox" class="att-filter-cb" data-att="${a.replace(/"/g, '&quot;')}" ${state.filters.attestati.has(a)?'checked':''}>
      <span class="text-slate-700">${a}</span>
    </label>
  `).join('') || '<div class="text-[10px] text-slate-400 italic">Nessun attestato disponibile.</div>';
  wrap.querySelectorAll('.att-filter-cb').forEach(cb => {
    cb.onchange = () => {
      const a = cb.dataset.att;
      cb.checked ? state.filters.attestati.add(a) : state.filters.attestati.delete(a);
      updateAttestatiSummary();
      renderOperatori();
    };
  });
  updateAttestatiSummary();
}

/* Filtro provenienza (regione → provincia a cascata). La select regione è
   popolata una volta sola; la select provincia si ricalcola quando cambia
   la regione scelta, così mostra solo le province coerenti. */
function renderProvinciaFilterOptions() {
  const selRegione = document.getElementById('op-filter-regione');
  if (!selRegione) return;
  if (selRegione.options.length <= 1) {
    selRegione.innerHTML = '<option value="">Tutte le regioni</option>' +
      REGIONI_ITALIA.map(r => `<option value="${esc(r)}">${esc(r)}</option>`).join('');
  }
  selRegione.value = state.filters.regione || '';
  updateProvinciaFilterOptions();
}

function updateProvinciaFilterOptions() {
  const selProvincia = document.getElementById('op-filter-provincia');
  if (!selProvincia) return;
  const regione = state.filters.regione || '';
  const province = regione ? provinceDiRegione(regione) : PROVINCE_ITALIA.slice().sort((a,b) => a.nome.localeCompare(b.nome));
  selProvincia.innerHTML = '<option value="">Tutte le province</option>' +
    province.map(p => `<option value="${p.sigla}">${esc(p.nome)} (${p.sigla})</option>`).join('');
  selProvincia.value = state.filters.provincia || '';
}

function updateAttestatiSummary() {
  const sum = document.getElementById('att-filter-summary');
  if (!sum) return;
  const n = state.filters.attestati.size;
  sum.textContent = n === 0 ? 'Tutti' : `${n} selezionato/i`;
}

/* Filtro "Inserimento nel pool" su op.data_aggiunta (YYYY-MM-DD, registrata solo per gli
   operatori creati da "+ Nuovo" da v18.84.0 in poi): '' = tutti, 'tutti' = solo quelli con
   data, 'nd' = solo quelli senza, un numero = inseriti negli ultimi N giorni. */
function opPassaFiltroAggiunta(op, filtro) {
  if (!filtro) return true;
  const d = op.data_aggiunta || '';
  if (filtro === 'nd') return !d;
  if (!d) return false;
  if (filtro === 'tutti') return true;
  return d >= opDataGiorniFa(Number(filtro));
}

function opDataGiorniFa(n) {
  const t = new Date();
  t.setDate(t.getDate() - n);
  const pad = x => String(x).padStart(2, '0');
  return t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate());
}

/* Badge "🆕" sulle card degli operatori entrati nel pool negli ultimi 30 giorni. */
function opNuovoBadgeHtml(op) {
  if (!op.data_aggiunta || op.data_aggiunta < opDataGiorniFa(30)) return '';
  return '<span class="text-[9px] bg-emerald-50 text-emerald-700 border border-emerald-200 px-1 rounded" title="Aggiunto al pool il ' + esc(fmtDate(op.data_aggiunta)) + '">🆕 dal ' + esc(fmtDate(op.data_aggiunta)) + '</span>';
}

function checkCoerenzaOperatori() {
  const mc = meseCorrente();
  const nomiPool = new Set(state.operatori.map(o => o.nome_esteso));
  const fantasmi = new Set();
  stfRighe().forEach(r => {
    if (!r.risorsa || r.commessa === 'ORE NON LAVORATE') return;
    if (nomiPool.has(r.risorsa)) return;
    if (r.mesi.slice(mc).some(v => (Number(v)||0) > 0)) fantasmi.add(r.risorsa);
  });
  const banner = document.getElementById('op-coerenza-banner');
  if (!banner) return;
  if (fantasmi.size === 0) {
    banner.className = 'hidden';
    banner.innerHTML = '';
    return;
  }
  const nomi = [...fantasmi].sort().join(', ');
  banner.className = 'mx-3 mt-2 mb-1 text-xs bg-amber-50 border border-amber-300 text-amber-800 rounded px-3 py-2';
  banner.innerHTML = '<span class="font-semibold">&#9888; ' + fantasmi.size + ' operatore/i con impegni futuri non nel pool:</span> ' + nomi + '. <span class="text-amber-600">Aggiungili al pool o verifica i dati.</span>';
}

/* Tab Operatori (v18.336.0): elenco ordinabile (una riga per operatore) + scheda laterale
   dell'operatore scelto (_vistaOpId). Viste rapide al posto delle due caselle «carico
   <50%» e «ex colleghi»; gli altri filtri stanno nel pannello «▽ Filtri» e, quando
   attivi, compaiono come etichette togliibili. Stato di vista: filtri in memoria,
   ordinamento e scheda aperta (tab) in questo browser. */
let _opOrdine = (function () { try { return localStorage.getItem('db_op_ordine') || 'nome'; } catch (_) { return 'nome'; } })();
let _opDTab = (function () { try { return localStorage.getItem('db_op_dtab') || 'impegni'; } catch (_) { return 'impegni'; } })();

const OP_VISTE = [
  { id: '', label: 'Tutti' },
  { id: 'liberi', label: 'Liberi il prossimo mese', title: 'Carico sotto il 50% nel mese prossimo' },
  { id: 'scadenze', label: 'Con scadenze', title: 'Attestati scaduti o in scadenza, visita medica scaduta o in scadenza, contratto a termine in scadenza' },
  { id: 'ex', label: 'Ex colleghi' },
];

function opVistaCorrente() {
  if (state.filters.showEx) return 'ex';
  if (state.filters.lowSat) return 'liberi';
  if (state.filters.scadenze) return 'scadenze';
  return '';
}

function opImpostaVista(v) {
  state.filters.lowSat = v === 'liberi';
  state.filters.showEx = v === 'ex';
  state.filters.scadenze = v === 'scadenze';
  renderOperatori();
}

/* Avvisi di un operatore, dal più grave: { t: 'r'|'a'|'g', txt, scad (conta per «Con scadenze"), tip } */
function opAvvisi(op) {
  const out = [];
  let nKo = 0, nWarn = 0;
  (op.attestati || []).forEach(a => {
    const st = attStatoOperatore(op, a);
    if (st === 'scaduto') nKo++; else if (st === 'scadenza') nWarn++;
  });
  if (nKo) out.push({ t: 'r', txt: nKo === 1 ? '1 attestato scaduto' : nKo + ' attestati scaduti', scad: true });
  if (nWarn) out.push({ t: 'a', txt: nWarn === 1 ? '1 attestato in scadenza' : nWarn + ' attestati in scadenza', scad: true });
  const reg = limRegistroOperatore(op);
  if (reg) {
    const st = limStatoVisita(reg);
    out.push({
      t: st === 'scaduto' ? 'r' : 'a',
      txt: st === 'scaduto' ? 'Visita medica scaduta' : (st === 'scadenza' ? 'Visita in scadenza' : 'Con limitazioni'),
      scad: st === 'scaduto' || st === 'scadenza',
      tip: limDescrizioneRegistro(reg),
    });
  }
  if (op.contratto_tipo === 'determinato' && op.data_fine_rapporto) {
    const gg = attGiorniAllaScadenza(op.data_fine_rapporto);
    if (gg !== null && gg <= CONTRATTI_PREAVVISO_GG) {
      out.push({ t: gg < 0 ? 'r' : 'g', txt: (gg < 0 ? 'Contratto scaduto il ' : 'Contratto fino al ') + fmtDate(op.data_fine_rapporto), scad: true });
    }
  }
  const oltreUsc = opStaffatoOltreUscita(op.nome_esteso);
  if (oltreUsc.length) out.push({ t: 'r', txt: '⛔ Staffato dopo la fine del rapporto', tip: 'Giorni allocati dopo il ' + fmtDate(opDataUscita(op)) + ': ' + oltreUsc.map(o => MESI[o.i] + ' ' + ggFmt(o.gg) + ' gg').join(', ') });
  if (op.orphan) out.push({ t: 'g', txt: 'no skill matrix', tip: 'Non presente nel foglio OPERATORI' });
  return out;
}

/* Carico mese per mese (staffing + assegnazioni pipeline a tempo pieno), come la vecchia barra. */
function _opCaricoMesi(op) {
  const extra = new Array(12).fill(0);
  state.assegnazioni.filter(a => a.operatore_id === op.id).forEach(a => {
    const c = state.pipeline.find(p => p.id === a.commessa_id);
    if (!c) return;
    monthsBetween(c.inizio, c.fine).forEach(i => { extra[i] += stfGiorniLavorativi(i); });
  });
  return MESI.map((m, i) => ((op.alloc_mensile[i] || 0) + extra[i]) / (stfGiorniLavorativi(i)));
}

function _opPassaFiltri(op) {
  const f = state.filters;
  if (f.search && !op.nome_esteso.toLowerCase().includes(f.search.toLowerCase())) return false;
  if (f.skills.size > 0 && ![...f.skills].every(s => op.skills.includes(s))) return false;
  if (f.attestati.size > 0 && ![...f.attestati].every(a => (op.attestati || []).includes(a))) return false;
  if (f.provincia && op.provincia !== f.provincia) return false;
  if (f.regione && !f.provincia && operatoreRegione(op) !== f.regione) return false;
  if (!woPassaFiltroPool(op, f.seniorita, f.wo_tipo)) return false;
  if (!opPassaFiltroAggiunta(op, f.aggiunta)) return false;
  return true;
}

/* Filtri del pannello attivi, ciascuno con la sua etichetta e il modo di toglierlo. */
function _opFiltriAttivi() {
  const f = state.filters;
  const out = [];
  [...f.skills].forEach(s => out.push({ txt: 'Skill: ' + s, via: () => { f.skills.delete(s); renderSkillFilters(); } }));
  [...f.attestati].forEach(a => out.push({ txt: 'Attestato: ' + a, via: () => { f.attestati.delete(a); renderAttestatiFilters(); } }));
  if (f.regione) out.push({ txt: 'Regione: ' + f.regione, via: () => { f.regione = ''; f.provincia = ''; } });
  if (f.provincia) { const p = provinciaInfo(f.provincia); out.push({ txt: 'Provincia: ' + (p ? p.nome : f.provincia), via: () => { f.provincia = ''; } }); }
  if (f.seniorita) out.push({ txt: 'Seniority: ' + ({ senior: 'Senior', junior: 'Junior', nd: 'non definita' }[f.seniorita] || f.seniorita) + (f.wo_tipo ? ' su ' + f.wo_tipo : ''), via: () => { f.seniorita = ''; } });
  else if (f.wo_tipo) out.push({ txt: 'Livello proprio su ' + f.wo_tipo, via: () => { f.wo_tipo = ''; } });
  if (f.aggiunta) {
    const sel = document.getElementById('op-filter-aggiunta');
    const opt = sel ? [...sel.options].find(o => o.value === f.aggiunta) : null;
    out.push({ txt: 'Inserimento: ' + (opt ? opt.textContent : f.aggiunta), via: () => { f.aggiunta = ''; } });
  }
  return out;
}

function _opSincronizzaControlli() {
  renderProvinciaFilterOptions();
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
  set('op-filter-seniorita', state.filters.seniorita);
  set('op-filter-wo', state.filters.wo_tipo);
  set('op-filter-aggiunta', state.filters.aggiunta);
}

function opAzzeraFiltri() {
  const f = state.filters;
  f.skills.clear(); f.attestati.clear();
  f.regione = ''; f.provincia = ''; f.seniorita = ''; f.wo_tipo = ''; f.aggiunta = '';
  renderSkillFilters(); renderAttestatiFilters(); _opSincronizzaControlli();
  renderOperatori();
}

function opBindToolbar() {
  const btn = document.getElementById('op-filtri-btn');
  const pan = document.getElementById('op-filtri-panel');
  if (btn && pan) btn.onclick = () => {
    const apri = pan.classList.contains('hidden');
    pan.classList.toggle('hidden', !apri);
    btn.classList.toggle('on', apri);
    btn.setAttribute('aria-expanded', apri ? 'true' : 'false');
  };
  const az = document.getElementById('op-filtri-azzera');
  if (az) az.onclick = () => opAzzeraFiltri();
  const ord = document.getElementById('op-ordine');
  if (ord) {
    ord.value = _opOrdine;
    ord.onchange = () => { _opOrdine = ord.value; try { localStorage.setItem('db_op_ordine', _opOrdine); } catch (_) {} renderOperatori(); };
  }
}

function renderOperatori() {
  const list = document.getElementById('op-list');
  if (!list) return;
  woFiltroPoolSync();
  const mc = meseCorrente();
  const meseProx = Math.min(11, mc + 1);
  const mesi3 = [mc, meseProx, Math.min(11, mc + 2)];
  const vista = opVistaCorrente();
  const modoEx = vista === 'ex';

  const attivi = getOperatoriAttivi();
  const exTutti = state.operatori.filter(op => op.licenziato || isOperatoreScaduto(op));
  const base = (modoEx ? exTutti : attivi).filter(_opPassaFiltri);
  const caricoDi = new Map();
  const carico = op => { if (!caricoDi.has(op.id)) caricoDi.set(op.id, _opCaricoMesi(op)); return caricoDi.get(op.id); };
  const avvisiDi = new Map();
  const avvisi = op => { if (!avvisiDi.has(op.id)) avvisiDi.set(op.id, opAvvisi(op)); return avvisiDi.get(op.id); };
  const testVista = {
    '': () => true,
    liberi: op => operatoreSatPeriodo(op, [meseProx]) < 0.5,
    scadenze: op => avvisi(op).some(a => a.scad),
    ex: () => true,
  };
  let ops = base.filter(testVista[vista] || testVista['']);

  // Viste rapide con i conteggi (sui filtri del pannello già applicati)
  const basiAttivi = attivi.filter(_opPassaFiltri);
  const conteggi = { '': basiAttivi.length, liberi: basiAttivi.filter(testVista.liberi).length, scadenze: basiAttivi.filter(testVista.scadenze).length, ex: exTutti.filter(_opPassaFiltri).length };
  const viste = document.getElementById('op-viste');
  if (viste) {
    viste.innerHTML = OP_VISTE.map(v => '<button type="button" class="db-chip' + (v.id === vista ? ' on' : '') + '" data-op-vista="' + v.id + '"' + (v.title ? ' title="' + esc(v.title) + '"' : '') + '>' + v.label + ' <span class="db-chip-n">' + conteggi[v.id] + '</span></button>').join('');
    viste.querySelectorAll('[data-op-vista]').forEach(b => { b.onclick = () => opImpostaVista(b.dataset.opVista); });
  }
  // Filtri attivi come etichette togliibili + contatore sul pulsante
  const attiviF = _opFiltriAttivi();
  const nF = document.getElementById('op-filtri-n');
  if (nF) nF.textContent = attiviF.length ? '(' + attiviF.length + ')' : '';
  const chipsF = document.getElementById('op-filtri-chips');
  if (chipsF) {
    chipsF.classList.toggle('hidden', attiviF.length === 0);
    chipsF.innerHTML = attiviF.map((x, i) => '<span class="db-fchip">' + esc(x.txt) + '<button type="button" data-op-fvia="' + i + '" aria-label="Togli il filtro ' + esc(x.txt) + '">×</button></span>').join('') +
      (attiviF.length > 1 ? '<button type="button" class="db-kpi-vai" data-op-fvia="tutti">Togli tutti</button>' : '');
    chipsF.querySelectorAll('[data-op-fvia]').forEach(b => {
      b.onclick = () => {
        if (b.dataset.opFvia === 'tutti') { opAzzeraFiltri(); return; }
        const x = attiviF[Number(b.dataset.opFvia)];
        if (x) x.via();
        _opSincronizzaControlli();
        renderOperatori();
      };
    });
  }

  const perAggiunta = state.filters.aggiunta && state.filters.aggiunta !== 'nd';
  const peso = op => avvisi(op).reduce((s, a) => s + (a.t === 'r' ? 3 : a.t === 'a' ? 2 : 1), 0);
  ops.sort((a, b) => {
    if (perAggiunta) { const d = (b.data_aggiunta || '').localeCompare(a.data_aggiunta || ''); if (d) return d; }
    if (_opOrdine === 'carico') { const d = operatoreSatPeriodo(a, mesi3) - operatoreSatPeriodo(b, mesi3); if (Math.abs(d) > 1e-9) return d; }
    if (_opOrdine === 'avvisi') { const d = peso(b) - peso(a); if (d) return d; }
    return (a.nome_esteso || '').localeCompare(b.nome_esteso || '');
  });

  document.getElementById('op-count').textContent = '(' + attivi.length + ')';
  const nForn = document.getElementById('op-tab-fornitori-n');
  if (nForn) nForn.textContent = (state.fornitori || []).length ? '(' + state.fornitori.length + ')' : '';
  checkCoerenzaOperatori();
  renderProvinciaFilterOptions();

  const barra = s => '<span class="db-bar"><div class="' + satColorClass(s) + '" style="width:' + Math.min(100, Math.round(s * 100)) + '%;"></div></span>';
  const head = '<div class="db-row-head op-cols">' +
    '<button type="button" class="db-sort' + (_opOrdine === 'nome' ? ' on' : '') + '" data-op-ord="nome">Operatore' + (_opOrdine === 'nome' ? ' ↓' : '') + '</button>' +
    '<div>Seniority</div>' +
    '<button type="button" class="db-sort' + (_opOrdine === 'carico' ? ' on' : '') + '" data-op-ord="carico" title="Ordina dal più libero nei prossimi 3 mesi">Carico ' + MESI[mc] + (_opOrdine === 'carico' ? ' ↑' : '') + '</button>' +
    '<div>' + mesi3.filter((x, i, a) => a.indexOf(x) === i).map(i => MESI[i]).join(' · ') + '</div>' +
    '<div>Skill</div>' +
    '<button type="button" class="db-sort' + (_opOrdine === 'avvisi' ? ' on' : '') + '" data-op-ord="avvisi">Avvisi' + (_opOrdine === 'avvisi' ? ' ↓' : '') + '</button>' +
    '<div></div></div>';
  const righe = ops.map(op => {
    const c = carico(op);
    const s0 = c[mc];
    const prov = provinciaInfo(op.provincia);
    const dove = op.comune_residenza || (prov ? prov.nome : operatoreRegione(op));
    const exTag = modoEx ? '<span class="op-ex-tag">ex</span>' : '';
    const m3 = mesi3.filter((x, i, a) => a.indexOf(x) === i).map(i => '<span class="' + satColorClass(c[i]) + '" style="height:' + Math.max(3, Math.round(Math.min(c[i], 1.2) / 1.2 * 24)) + 'px;" title="' + MESI_LONG[i] + ': ' + Math.round(c[i] * 100) + '%"></span>').join('');
    const skill = (op.skills || []).slice(0, 2).map(s => '<span class="skill-badge">' + esc(s) + '</span>').join('') + ((op.skills || []).length > 2 ? '<span class="text-xs text-slate-500">+' + (op.skills.length - 2) + '</span>' : '');
    const av = avvisi(op);
    const avHtml = av.length ? av.slice(0, 2).map(a => '<span class="db-avv ' + a.t + '"' + (a.tip ? ' title="' + esc(a.tip) + '"' : '') + '>' + esc(a.txt) + '</span>').join('') + (av.length > 2 ? '<span class="text-xs text-slate-500">+' + (av.length - 2) + '</span>' : '') : '<span class="text-xs text-slate-400">—</span>';
    return '<button type="button" class="db-row op-cols op-row' + (op.id === _vistaOpId ? ' sel' : '') + (modoEx ? ' muted' : '') + '" data-op-id="' + esc(op.id) + '">' +
      '<div style="min-width:0;"><div class="db-nome">' + esc(op.nome_esteso) + exTag + ' ' + opNuovoBadgeHtml(op) + '</div><div class="db-sub">' + esc(dove || '—') + '</div></div>' +
      '<div>' + (senioritaBadgeHtml(op.seniorita) || '<span class="text-xs text-slate-400">—</span>') + '</div>' +
      '<div style="display:flex;align-items:center;gap:6px;">' + barra(s0) + '<span style="font-size:12px;font-weight:600;width:38px;text-align:right;">' + Math.round(s0 * 100) + '%</span></div>' +
      '<div class="db-m3">' + m3 + '</div>' +
      '<div class="db-avvs">' + (skill || '<span class="text-xs text-slate-400">nessuna</span>') + '</div>' +
      '<div class="db-avvs">' + avHtml + '</div>' +
      _CM_CHEVRON +
    '</button>';
  }).join('');
  list.innerHTML = righe ? head + righe : '<div class="db-vuoto">' + (modoEx ? 'Nessun ex collega corrisponde ai filtri.' : 'Nessun operatore corrisponde ai filtri.') + '</div>';
  list.querySelectorAll('.op-row').forEach(b => { b.onclick = () => opSeleziona(b.dataset.opId); });
  list.querySelectorAll('[data-op-ord]').forEach(b => {
    b.onclick = () => {
      _opOrdine = b.dataset.opOrd;
      try { localStorage.setItem('db_op_ordine', _opOrdine); } catch (_) {}
      const ord = document.getElementById('op-ordine'); if (ord) ord.value = _opOrdine;
      renderOperatori();
    };
  });
  _opRenderDrawer();
}

function opSeleziona(opId, scorri) {
  _vistaOpId = opId;
  const list = document.getElementById('op-list');
  if (list) list.querySelectorAll('.op-row').forEach(b => b.classList.toggle('sel', b.dataset.opId === opId));
  _opRenderDrawer();
  const drawer = document.getElementById('op-drawer');
  if (drawer) drawer.scrollTop = 0;
  if (scorri && list) {
    const riga = [...list.querySelectorAll('.op-row')].find(b => b.dataset.opId === opId);
    if (riga) riga.scrollIntoView({ block: 'nearest' });
  }
}

function _opRenderDrawer() {
  const drawer = document.getElementById('op-drawer');
  if (!drawer) return;
  const op = _vistaOpId ? state.operatori.find(o => o.id === _vistaOpId) : null;
  if (!op) {
    if (dbEspanso('op-drawer')) { dbEspandi('op-drawer', false); return; }
    drawer.innerHTML = '<div class="db-drawer-vuoto"><div style="font-size:15px;font-weight:600;color:#334155;margin-bottom:4px;">Nessun operatore aperto</div>Clicca un operatore nell\'elenco per vederne impegni, skill, attestati, limitazioni e DPI.</div>';
    return;
  }
  const mc = meseCorrente();
  const isEx = !!(op.licenziato || isOperatoreScaduto(op));
  const prov = provinciaInfo(op.provincia);
  const dove = [op.comune_residenza, prov ? prov.nome + ' (' + prov.sigla + ')' : '', operatoreRegione(op)].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(' · ');
  const contratto = op.contratto_tipo === 'determinato'
    ? 'Contratto a termine' + (op.data_inizio_rapporto ? ' dal ' + fmtDate(op.data_inizio_rapporto) : '') + (op.data_fine_rapporto ? ' al ' + fmtDate(op.data_fine_rapporto) : '')
    : 'Contratto a tempo indeterminato';
  const sat3 = operatoreSatPeriodo(op, [mc, Math.min(11, mc + 1), Math.min(11, mc + 2)]);
  const idA = jsAttr(op.id);
  const azioni =
    '<div class="flex flex-wrap gap-2 mt-3">' +
      '<button type="button" class="db-btn-primary" onclick="openOperatoreModal(\'' + idA + '\')">✎ Modifica scheda</button>' +
      (isEx
        ? '<button type="button" class="db-btn" onclick="riattivaOperatore(\'' + idA + '\')" title="Riattiva (rimuovi stato ex collega)">↩ Riattiva</button>'
        : '<button type="button" class="db-btn" onclick="openLicenziaModal(\'' + idA + '\')" title="Segna come ex collega, sposta in un fornitore o elimina">🚪 Gestisci</button>') +
      (typeof dioPuo === 'function' && dioPuo()
        ? '<button type="button" class="db-btn dio-apri" onclick="dioApriOperatore(\'' + jsAttr(op.nome_esteso || '') + '\')" data-help-key="dio-btn" title="Dove è stato, giorno per giorno: Griglia, Jira, produzione, MySond, alloggi">📜 Diario</button>'
        : '') +
    '</div>';
  const tabs = [['impegni', 'Impegni'], ['skill', 'Skill e attestati'], ['conformita', 'Limitazioni e DPI']];
  if (!tabs.some(t => t[0] === _opDTab)) _opDTab = 'impegni';
  drawer.innerHTML =
    '<div class="db-drawer-head">' +
      '<div style="display:flex;align-items:center;gap:8px;">' +
        '<div style="font-size:11px;font-weight:700;color:#475569;text-transform:uppercase;letter-spacing:.05em;">' + (isEx ? 'Ex collega' : 'Operatore') + '</div>' +
        dbEspandiBtnHtml('op-drawer') +
      '</div>' +
      '<h2 style="margin:3px 0 2px;font-size:19px;font-weight:700;color:#0f172a;">' + esc(op.nome_esteso) + '</h2>' +
      (dove ? '<div class="db-sub" style="white-space:normal;">📍 ' + esc(dove) + '</div>' : '') +
      '<div class="db-sub" style="white-space:normal;">' + esc(contratto) + ' · carico 3 mesi <b>' + Math.round(sat3 * 100) + '%</b></div>' +
      '<div class="flex flex-wrap gap-1 mt-2">' + senioritaBadgeHtml(op.seniorita) + woBadgesHtml(op) + opNuovoBadgeHtml(op) + '</div>' +
      azioni +
      '<div class="db-dtabs" role="tablist">' + tabs.map(t => '<button type="button" class="db-dtab' + (t[0] === _opDTab ? ' on' : '') + '" data-op-dtab="' + t[0] + '">' + t[1] + '</button>').join('') + '</div>' +
    '</div>' +
    '<div class="db-drawer-body" id="op-drawer-body"></div>';
  drawer.querySelectorAll('[data-op-dtab]').forEach(b => {
    b.onclick = () => { _opDTab = b.dataset.opDtab; try { localStorage.setItem('db_op_dtab', _opDTab); } catch (_) {} _opRenderDrawer(); };
  });
  const body = document.getElementById('op-drawer-body');
  if (_opDTab === 'impegni') renderVistaOperatore(op.id, body);
  else if (_opDTab === 'skill') body.innerHTML = _opSkillHtml(op);
  else body.innerHTML = _opConformitaHtml(op);
}

function _opRigaStato(dot, nome, destra) {
  return '<div style="display:flex;align-items:center;gap:10px;padding:7px 0;border-bottom:1px solid #eef2f6;font-size:13px;">' +
    '<span class="att-dot ' + dot + '"></span><span style="flex:1;min-width:0;">' + esc(nome) + '</span>' +
    '<span style="font-size:12px;color:#475569;white-space:nowrap;">' + esc(destra) + '</span></div>';
}
const _OP_DOT = { valido: 'ok', scadenza: 'warn', scaduto: 'ko', 'senza-data': 'nodate' };

function _opSkillHtml(op) {
  const skill = (op.skills || []).map(s => '<span class="skill-badge">' + esc(s) + '</span>').join('') || '<span class="text-sm text-slate-500">Nessuna skill.</span>';
  const att = (op.attestati || []).slice().sort((a, b) => {
    const pa = { scaduto: 0, scadenza: 1 }[attStatoOperatore(op, a)], pb = { scaduto: 0, scadenza: 1 }[attStatoOperatore(op, b)];
    return ((pa === undefined ? 2 : pa) - (pb === undefined ? 2 : pb)) || a.localeCompare(b);
  }).map(a => {
    const voce = attVoceOperatore(op, a) || {};
    const st = attStatoOperatore(op, a);
    const quando = voce.scad ? (st === 'scaduto' ? 'scaduto il ' : 'scade il ') + fmtDate(voce.scad) : 'scadenza non nota';
    return _opRigaStato(_OP_DOT[st] || 'nodate', a, quando);
  }).join('') || '<div class="text-sm text-slate-500">Nessun attestato registrato.</div>';
  return '<div class="db-dett-tit">Skill</div><div class="flex flex-wrap gap-1">' + skill + '</div>' +
    '<div class="db-dett-tit">Attestati</div>' + att +
    '<div class="text-[11px] text-slate-500 mt-2">Si modificano da «✎ Modifica scheda»; il registro completo è in Conformità.</div>';
}

function _opConformitaHtml(op) {
  const reg = limRegistroOperatore(op);
  const lim = reg
    ? '<div style="white-space:pre-line;font-size:13px;color:#334155;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px;">' + esc(limDescrizioneRegistro(reg)) + '</div>'
    : '<div class="text-sm text-slate-500">Nessuna limitazione registrata.</div>';
  const nomiDpi = [...new Set(Object.keys(op.dpi_dett || {}).concat(op.dpi || []))].sort((a, b) => a.localeCompare(b));
  const dpi = nomiDpi.map(n => {
    const voce = dpiVoceOperatore(op, n) || {};
    const st = dpiStatoOperatore(op, n);
    const quando = voce.scad ? (st === 'scaduto' ? 'da sostituire dal ' : 'scade il ') + fmtDate(voce.scad) : 'senza scadenza';
    return _opRigaStato(_OP_DOT[st] || 'nodate', n + (voce.taglia ? ' · taglia ' + voce.taglia : ''), quando);
  }).join('') || '<div class="text-sm text-slate-500">Nessun DPI in dotazione.</div>';
  return '<div class="db-dett-tit">Idoneità e limitazioni</div>' + lim +
    '<div class="db-dett-tit">DPI in dotazione</div>' + dpi;
}

/* Esporta l'intero pool operatori (attivi ed ex) in un unico foglio Excel,
   con tutte le informazioni anagrafiche/contrattuali più la data di
   aggiunta al pool (valorizzata solo per gli operatori creati da quando
   il campo esiste; per i precedenti la cella resta vuota). */
function exportOperatoriXlsx() {
  if (typeof XLSX === 'undefined') { showAlertModal('Libreria XLSX non caricata. Verifica la connessione internet e ricarica la pagina.'); return; }
  const header = ['Nome', 'Email', 'Stato', 'Comune residenza', 'Provincia', 'Regione', 'Tipo contratto', 'Data inizio rapporto', 'Data fine rapporto', 'Skill', 'Attestati e certificazioni', 'Attestati scaduti', 'Prima scadenza', 'Data aggiunta al pool'];
  const rows = [...state.operatori]
    .sort((a, b) => (a.nome_esteso || '').localeCompare(b.nome_esteso || ''))
    .map(op => {
      const provInfo = provinciaInfo(op.provincia);
      const stato = (op.licenziato || isOperatoreScaduto(op)) ? 'Ex collega' : 'Attivo';
      const scadenzeOp = (op.attestati || [])
        .map(a => (attVoceOperatore(op, a) || {}).scad)
        .filter(Boolean)
        .sort();
      const primaScadenza = scadenzeOp.length ? scadenzeOp[0] : '';
      return [
        op.nome_esteso || '',
        op.email || '',
        stato,
        op.comune_residenza || '',
        provInfo ? provInfo.nome : '',
        operatoreRegione(op),
        op.contratto_tipo === 'determinato' ? 'A termine' : 'Tempo indeterminato',
        op.data_inizio_rapporto ? fmtDate(op.data_inizio_rapporto) : '',
        op.data_fine_rapporto ? fmtDate(op.data_fine_rapporto) : '',
        (op.skills || []).join(', '),
        // gli attestati con scadenza nota la portano tra parentesi, per non dover
        // incrociare questo export con quello del registro attestati
        (op.attestati || []).map(a => {
          const voce = attVoceOperatore(op, a);
          return (voce && voce.scad) ? a + ' (scad. ' + fmtDate(voce.scad) + ')' : a;
        }).join(', '),
        (op.attestati || []).filter(a => attStatoOperatore(op, a) === 'scaduto').join(', '),
        primaScadenza ? fmtDate(primaScadenza) : '',
        op.data_aggiunta ? fmtDate(op.data_aggiunta) : ''
      ];
    });
  const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
  ws['!cols'] = [{wch:28},{wch:26},{wch:12},{wch:20},{wch:18},{wch:16},{wch:16},{wch:14},{wch:14},{wch:35},{wch:50},{wch:30},{wch:14},{wch:16}];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Operatori');
  const ts = new Date();
  const pad = n => String(n).padStart(2, '0');
  XLSX.writeFile(wb, `Pool_Operatori_${ts.getFullYear()}${pad(ts.getMonth()+1)}${pad(ts.getDate())}.xlsx`);
}

/* Rimuove lo stato "ex collega": azzera il flag manuale e, se il contratto
   a termine risultava scaduto, lo riporta a tempo indeterminato (altrimenti
   tornerebbe ex al prossimo render finche' non si aggiorna la data di fine). */
async function riattivaOperatore(id) {
  if (!sbGuardWrite()) return;
  const op = state.operatori.find(o => o.id === id);
  if (!op) return;
  const eraScaduto = isOperatoreScaduto(op);
  const msg = eraScaduto
    ? `Riattivare ${op.nome_esteso}? Il contratto a termine (scaduto il ${fmtDate(op.data_fine_rapporto)}) verrà impostato a tempo indeterminato: modifica la scheda operatore se vuoi impostare una nuova data di fine.`
    : `Riattivare ${op.nome_esteso} e rimuoverlo dagli ex colleghi?`;
  const ok = await showConfirmAsync(msg, 'Riattiva');
  if (!ok) return;
  op.licenziato = false;
  delete op.licenziato_il;
  if (eraScaduto) { op.contratto_tipo = 'indeterminato'; op.data_inizio_rapporto = ''; op.data_fine_rapporto = ''; }
  await saveState('Riattivazione operatore', {operatore: op.nome_esteso});
  renderAll();
}

/* ===================== VISTA OPERATORE ===================== */
let _vistaOpId = null;

function switchOpTab(tab) {
  const tabs = { pool: 'op-tab-pool', fornitori: 'op-tab-fornitori', email: 'op-tab-email' };
  if (!tabs[tab]) tab = 'pool';
  Object.keys(tabs).forEach(t => { const b = document.getElementById(tabs[t]); if (b) b.classList.toggle('active', t === tab); });
  const mostra = (id, si) => { const el = document.getElementById(id); if (el) el.classList.toggle('hidden', !si); };
  mostra('op-pool-filters', tab === 'pool');
  mostra('op-split', tab === 'pool');
  mostra('op-email-container', tab === 'email');
  mostra('op-fornitori-container', tab === 'fornitori');
  const banner = document.getElementById('op-coerenza-banner');
  if (banner && tab !== 'pool') banner.classList.add('hidden');
  if (tab !== 'pool' && dbEspanso('op-drawer')) dbEspandi('op-drawer', false);
  if (tab === 'email') renderEmailOperatori();
  if (tab === 'pool') checkCoerenzaOperatori();
}

/* ===================== EMAIL / OPERATORE ===================== */
/* Mappa seed esplicita: email → nome esteso come compare in state.operatori.
   Match esplicito (non euristico) per evitare ambiguita' su nomi multipli/invertiti. */
const EMAIL_SEED = {
  'Fiore Davide':                     'dfiore@eagleprojects.it',
  'Di Pierro Gianluigi':              'gdipierro@eagleprojects.it',
  'Morazzini Stefano':                'smorazzini@eagleprojects.it',
  'Perelli Quartilio':                'qperelli@eagleprojects.it',
  'Caronti Lorenzo':                  'lcaronti@eagleprojects.it',
  'Ballestra Giandomenico':           'gballestra@eagleprojects.it',
  'Dominici Laerte':                  'ldominici@eagleprojects.it',
  'Contini Fabio':                    'fcontini@eagleprojects.it',
  'Angeluzzi Fabio':                  'fangeluzzi@eagleprojects.it',
  'Arduini Giacomo':                  'garduini@eagleprojects.it',
  'Semry Hazem Said Mohamed':         'hsmsemry@eagleprojects.it',
  "Bertoglio Nicolo'":               'nbertoglio@eagleprojects.it',
  'Benosmane Aymen Mohamed Zaki':     'amzbenosmane@eagleprojects.it',
  'Fernandez Begazo Julio Cesar':     'jfernandez@eagleprojects.it',
  'Cozzari Samuele':                  'scozzari@eagleprojects.it',
  'Terrasi Nicola':                   'nterrasi@eagleprojects.it',
  'De Nicola Stefano':                'sdenicola@eagleprojects.it',
  'Ienachescu Cristian Laurentiu':    'cienachescu@eagleprojects.it',
  'Petrolati Michele':                'mpetrolati@eagleprojects.it',
  'Marchetti Michele':                'mmarchetti@eagleprojects.it',
};

/* Applica il seed una-tantum: solo agli operatori senza email valorizzata.
   Ritorna true se ha modificato lo stato (per decidere se salvare). */
function seedEmailOperatori() {
  let changed = false;
  (state.operatori || []).forEach(op => {
    const nome = op.nome_esteso || op.nome_breve || op.nome || '';
    if ((!op.email || !op.email.trim()) && EMAIL_SEED[nome]) {
      op.email = EMAIL_SEED[nome];
      changed = true;
    }
  });
  return changed;
}

function renderEmailOperatori() {
  const container = document.getElementById('op-email-container');
  if (!container) return;
  const ops = [...(state.operatori || [])].sort((a, b) =>
    (a.nome_esteso || '').localeCompare(b.nome_esteso || ''));
  if (ops.length === 0) {
    container.innerHTML = '<div class="text-sm text-slate-400 text-center py-4">Nessun operatore.</div>';
    return;
  }
  const nMiss = ops.filter(o => !o.email || !o.email.trim()).length;
  let html = `<div class="text-[11px] text-slate-500 mb-2">Email aziendale usata per la sincronizzazione dei worklog da Jira. «Utente QField» serve solo se l'utenza del tablet non si riconosce da sola dall'email o dal nome (board e report produzione). ${nMiss > 0 ? `<span style="color:#dc2626;font-weight:600;">${nMiss} mancanti.</span>` : '<span style="color:#16a34a;font-weight:600;">Tutte assegnate.</span>'}</div>`;
  html += `<table style="width:100%;border-collapse:collapse;font-size:13px;">
    <thead><tr style="text-align:left;border-bottom:1px solid #e2e8f0;">
      <th style="padding:6px 8px;color:#64748b;font-weight:600;">Operatore</th>
      <th style="padding:6px 8px;color:#64748b;font-weight:600;">Email</th>
      <th style="padding:6px 8px;color:#64748b;font-weight:600;width:170px;" title="Solo se l'utenza QField (board / report produzione) non si riconosce da sola dall'email o dal nome">Utente QField</th>
      <th style="padding:6px 8px;color:#64748b;font-weight:600;width:90px;">Stato</th>
    </tr></thead><tbody>`;
  ops.forEach(op => {
    const nome = op.nome_esteso || op.nome_breve || op.nome || '';
    const email = op.email || '';
    const missing = !email.trim();
    const badge = missing
      ? '<span style="font-size:10px;font-weight:700;background:#fee2e2;color:#dc2626;border-radius:3px;padding:2px 6px;">⚠ mancante</span>'
      : '<span style="font-size:10px;font-weight:700;background:#dcfce7;color:#16a34a;border-radius:3px;padding:2px 6px;">✓ ok</span>';
    const exTag = (typeof isOperatoreLicenziato === 'function' && isOperatoreLicenziato(nome))
      ? '<span class="op-ex-tag">ex</span>' : '';
    html += `<tr style="border-bottom:1px solid #f1f5f9;">
      <td style="padding:5px 8px;font-weight:600;color:#1e293b;">${esc(nome)}${exTag}</td>
      <td style="padding:5px 8px;"><input type="email" value="${esc(email)}" placeholder="nome@eagleprojects.it"
        data-op-id="${esc(op.id)}"
        style="width:100%;border:1px solid #cbd5e1;border-radius:4px;padding:3px 6px;font-size:12px;"
        onblur="saveEmailOperatore('${String(op.id).replace(/'/g, "\\'")}', this.value)"></td>
      <td style="padding:5px 8px;"><input type="text" value="${esc(qfuEspliciti(op).join(', '))}" placeholder="${esc(email.includes('@') ? email.split('@')[0].toLowerCase() : 'automatico')}"
        title="Utente QField se diverso dall'email (es. hsemry). Più utenze separate da virgola. Vuoto = riconosciuto da email o nome."
        style="width:100%;border:1px solid #cbd5e1;border-radius:4px;padding:3px 6px;font-size:12px;"
        onblur="saveUtenteQfieldOperatore('${jsAttr(op.id)}', this.value)"></td>
      <td style="padding:5px 8px;" id="op-email-badge-${esc(op.id)}">${badge}</td>
    </tr>`;
  });
  html += '</tbody></table>';
  container.innerHTML = html;
}

async function saveEmailOperatore(opId, value) {
  if (!sbGuardWrite()) return;
  const op = (state.operatori || []).find(o => o.id === opId);
  if (!op) return;
  const val = (value || '').trim();
  if (op.email === val) return; // nessun cambiamento
  op.email = val;
  // Aggiorna il badge senza re-render completo
  const badgeCell = document.getElementById('op-email-badge-' + opId);
  if (badgeCell) {
    badgeCell.innerHTML = val
      ? '<span style="font-size:10px;font-weight:700;background:#dcfce7;color:#16a34a;border-radius:3px;padding:2px 6px;">✓ ok</span>'
      : '<span style="font-size:10px;font-weight:700;background:#fee2e2;color:#dc2626;border-radius:3px;padding:2px 6px;">⚠ mancante</span>';
  }
  await saveState('Email operatore', { operatore: op.nome_esteso || op.id });
}

// «Utente QField» (since v18.275.0): solo per le utenze che l'abbinamento automatico non
// riconosce (vedi qfield-utenti.js). Vuoto = campo tolto.
async function saveUtenteQfieldOperatore(opId, value) {
  if (!sbGuardWrite()) return;
  const op = (state.operatori || []).find(o => o.id === opId);
  if (!op) return;
  const val = [...new Set(String(value || '').split(/[,;\s]+/).map(x => x.trim().toLowerCase()).filter(Boolean))].join(', ');
  if ((op.utente_qfield || '') === val) return;
  if (val) op.utente_qfield = val; else delete op.utente_qfield;
  await saveState('Utente QField operatore', { operatore: op.nome_esteso || op.id });
}

function apriVistaOperatore(opId) {
  if (typeof dbApriOperatore === 'function') dbApriOperatore(opId);
}

/* «Impegni» della scheda operatore (pannello laterale del tab Operatori, dalla v18.336.0):
   saturazione mensile, commesse attive con gg preventivati (modificabili) ed effettivi
   da Griglia, commesse solo in Griglia, pipeline assegnata. */
function renderVistaOperatore(opId, containerEl) {
  const container = containerEl || document.getElementById('op-drawer-body');
  if (!container) return;
  const op = state.operatori.find(o => o.id === opId);
  if (!op) { container.innerHTML = '<div class="text-sm text-slate-400 text-center py-4">Operatore non trovato.</div>'; return; }

  const mc = meseCorrente();
  // --- Barra saturazione mensile espansa ---
  let extraPerMese = new Array(12).fill(0);
  state.assegnazioni.filter(a => a.operatore_id === op.id).forEach(a => {
    const c = state.pipeline.find(p => p.id === a.commessa_id);
    if (!c) return;
    monthsBetween(c.inizio, c.fine).forEach(i => { extraPerMese[i] += stfGiorniLavorativi(i); });
  });
  // Clic su un mese = Diario dell'operatore su quel mese (solo chi vede il Diario)
  const dioOk = typeof dioPuo === 'function' && dioPuo();
  const dioAttr = i => dioOk ? ' data-dio-mese="' + i + '" data-dio-anno="' + ANNO + '" data-dio-op="' + encodeURIComponent(op.nome_esteso || '') + '"' : '';
  const dioTit = i => dioOk ? ' — clic: Diario di ' + MESI_LONG[i].toLowerCase() : '';
  const satBarExpHtml = MESI.map((m, i) => {
    const gl = stfGiorniLavorativi(i);
    const alloc = op.alloc_mensile[i] + extraPerMese[i];
    const s = alloc / gl;
    const pct = Math.min(100, Math.round(s * 100));
    const isPast = i < mc;
    const barCls = s <= 0.80 ? 'bg-emerald-500' : s <= 0.95 ? 'bg-amber-400' : s <= 1.05 ? 'bg-orange-500' : 'bg-red-500';
    return `<div class="flex flex-col items-center gap-0.5 flex-1${dioOk ? ' op-dio-mese' : ''}"${dioAttr(i)} title="${esc(m + ': ' + pct + '% sat (' + Math.round(alloc) + '/' + gl + ' gg)' + dioTit(i))}" style="${isPast?'opacity:0.4':''}">
      <div class="text-[8px] text-slate-500 font-medium">${pct}%</div>
      <div class="w-full bg-slate-100 rounded-sm" style="height:32px;position:relative;">
        <div class="${barCls} rounded-sm" style="position:absolute;bottom:0;width:100%;height:${pct}%;transition:height .2s;"></div>
      </div>
      <div class="text-[8px] text-slate-400">${m}</div>
    </div>`;
  }).join('');

  // --- Commesse attive dove è impiegato ---
  const commesseAttiveOp = [];
  const righeOp = stfRighe().filter(r => r.risorsa === op.nome_esteso);
  const commesseNomi = [...new Set(righeOp.map(r => r.commessa))].filter(n => n && n !== 'ORE NON LAVORATE');
  commesseNomi.forEach(nome => {
    const righe = righeOp.filter(r => r.commessa === nome);
    const totGG = righe.reduce((s,r) => s + r.mesi.reduce((a,b)=>a+(Number(b)||0),0), 0);
    const mesiAttivi = righe[0]?.mesi.map((v,i) => ({ v: Number(v)||0, i })).filter(x => x.v > 0) || [];
    commesseAttiveOp.push({ nome, righe, totGG, mesiAttivi });
  });

  const nomiAttive = new Set(getNomiCommesseAttive());
  const commesseAttiveHtml = commesseAttiveOp.length === 0
    ? '<div class="text-[11px] text-slate-400 italic px-1">Nessuna commessa attiva.</div>'
    : commesseAttiveOp.map(ca => {
        const meta = state.commesse_attive_meta[ca.nome] || {};
        const mesiBar = MESI.map((m, i) => {
          const gg = ca.righe.reduce((s,r) => s+(Number(r.mesi[i])||0), 0);
          const gl = stfGiorniLavorativi(i);
          const isPast = i < mc;
          return `<td class="p-0" title="${m}: ${ggFmt(gg) || 0} gg">
            <input type="number" min="0" max="99" step="0.5"
              class="inline-cell-input w-10 text-center text-[11px] border rounded py-0.5
                ${gg > gl ? 'border-red-400 text-red-700 font-bold' : gg > 0 ? 'border-slate-300 text-slate-800 font-medium' : 'border-slate-200 text-slate-400'}
                ${isPast ? 'opacity-50 bg-slate-50' : 'bg-white'}"
              data-risorsa="${op.nome_esteso}" data-commessa="${ca.nome.replace(/"/g,'&quot;')}" data-mese="${i}" data-gl="${gl}"
              value="${ggInputVal(gg)}" placeholder="·"
              onchange="aggiornaGgOpVistaCommessa(this)">
          </td>`;
        }).join('');
        const mesiEffRow = MESI.map((m, i) => {
          const isPast = i < mc;
          const confronto = calcolaConfrontoCommessa(ca.nome, i);
          const rigaOp = confronto.righe.find(r => r.nome === op.nome_esteso);
          if (confronto.datiGrigliaAssenti) {
            return `<td class="text-center text-[10px] py-0.5 text-slate-300${dioOk ? ' op-dio-mese' : ''}"${dioAttr(i)} title="${esc(m + ': nessun dato dalla Griglia settimanale' + dioTit(i))}">·</td>`;
          }
          const eff = rigaOp ? rigaOp.eff : 0;
          const stato = rigaOp ? rigaOp.stato : 'assente';
          const clsByStato = { ok: 'text-emerald-600 font-medium', scostamento: 'text-amber-600 font-semibold', assente: 'text-red-400', extra: 'text-blue-600 font-semibold' };
          return `<td class="text-center text-[10px] py-0.5 ${clsByStato[stato]||'text-slate-300'} ${isPast?'opacity-50':''}${dioOk ? ' op-dio-mese' : ''}"${dioAttr(i)} title="${esc(m + ': ' + eff + ' gg effettivi da Griglia settimanale (' + stato + ')' + dioTit(i))}">${eff || '·'}</td>`;
        }).join('');
        return `<div class="border border-slate-200 rounded p-2 mb-2">
          <div class="flex items-center justify-between mb-1">
            ${nomiAttive.has(ca.nome)
              ? '<button type="button" class="cm-op-link font-medium text-xs" data-db-apri-cm="' + encodeURIComponent(ca.nome) + '" title="Apri la commessa">' + esc(ca.nome) + '</button>'
              : '<div class="font-medium text-xs text-slate-800">' + esc(ca.nome) + '</div>'}
            <div class="text-[10px] text-slate-500">${ggFmt(ca.totGG) || 0} gg-uomo${meta.cliente?' · '+esc(meta.cliente):''}</div>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-[9px]">
              <thead><tr>
                <th class="text-left text-[8px] font-medium text-slate-400 px-0.5"></th>
                ${MESI.map((m,i)=>`<th class="text-center text-[8px] font-medium ${i<mc?'text-slate-300':'text-slate-500'} px-0.5">${m}</th>`).join('')}
              </tr></thead>
              <tbody>
                <tr><td class="text-[8px] text-slate-400 pr-1 whitespace-nowrap">Prev.</td>${mesiBar}</tr>
                <tr class="border-t border-slate-100"><td class="text-[8px] text-slate-400 pr-1 whitespace-nowrap">Eff.</td>${mesiEffRow}</tr>
              </tbody>
            </table>
          </div>
        </div>`;
      }).join('');

  // --- Commesse "solo Griglia": impiegato in Griglia settimanale ma mai
  // preventivato nello staffing (scoperte solo scansionando pwData). ---
  const effAnno = calcolaImpegniEffettiviAnnoOperatore(op.nome_esteso);
  const soloEffettivoOp = Object.entries(effAnno)
    .filter(([nome, mesi]) => !commesseNomi.includes(nome) && mesi.some(v => v > 0))
    .map(([nome, mesi]) => ({ nome, mesi, totEff: mesi.reduce((a,b)=>a+b,0) }));

  const soloEffettivoHtml = soloEffettivoOp.length === 0 ? '' : `
      <div>
        <div class="text-[9px] text-amber-700 uppercase font-medium mb-1.5">⚡ Solo in Griglia settimanale — non preventivate (${soloEffettivoOp.length})</div>
        ${soloEffettivoOp.map(ca => {
          const meta = state.commesse_attive_meta[ca.nome] || {};
          const effRow = MESI.map((m, i) => {
            const isPast = i < mc;
            const v = ca.mesi[i] || 0;
            return `<td class="text-center text-[10px] py-0.5 ${v>0?'text-blue-700 font-semibold':'text-slate-300'} ${isPast?'opacity-50':''}${dioOk ? ' op-dio-mese' : ''}"${dioAttr(i)} title="${esc(m + ': ' + v + ' gg effettivi da Griglia settimanale, mai preventivati' + dioTit(i))}">${v || '·'}</td>`;
          }).join('');
          return `<div class="border border-amber-300 bg-amber-50 rounded p-2 mb-2">
            <div class="flex items-center justify-between mb-1">
              <div class="font-medium text-xs text-slate-800">${esc(ca.nome)} <span class="text-[9px] bg-amber-100 text-amber-800 px-1 rounded ml-1">⚠ mai preventivata</span></div>
              <div class="text-[10px] text-slate-500">${ca.totEff} gg effettivi${meta.cliente?' · '+esc(meta.cliente):''}</div>
            </div>
            <div class="overflow-x-auto">
              <table class="w-full text-[9px]">
                <thead><tr>
                  <th class="text-left text-[8px] font-medium text-slate-400 px-0.5"></th>
                  ${MESI.map((m,i)=>`<th class="text-center text-[8px] font-medium ${i<mc?'text-slate-300':'text-slate-500'} px-0.5">${m}</th>`).join('')}
                </tr></thead>
                <tbody><tr><td class="text-[8px] text-slate-400 pr-1 whitespace-nowrap">Eff.</td>${effRow}</tr></tbody>
              </table>
            </div>
          </div>`;
        }).join('')}
      </div>`;

  // --- Pipeline assegnazioni ---
  const pipelineOp = state.assegnazioni
    .filter(a => a.operatore_id === op.id)
    .map(a => state.pipeline.find(p => p.id === a.commessa_id))
    .filter(Boolean);

  const pipelineHtml = pipelineOp.length === 0
    ? '<div class="text-[11px] text-slate-400 italic px-1">Nessuna commessa pipeline assegnata.</div>'
    : pipelineOp.map(c => {
        const mesiC = monthsBetween(c.inizio, c.fine);
        return `<div class="border border-teal-100 bg-teal-50 rounded p-2 mb-1.5">
          <div class="flex items-center justify-between">
            <div class="font-medium text-xs text-slate-800">${esc(c.progetto)}</div>
            <div class="text-[10px] text-slate-500">${esc(c.cliente)} · ${fmtDate(c.inizio)}→${fmtDate(c.fine)}</div>
          </div>
          <div class="flex flex-wrap gap-0.5 mt-1">
            ${mesiC.map(i => `<span class="text-[9px] bg-teal-100 text-teal-700 px-1.5 py-0.5 rounded">${MESI[i]}</span>`).join('')}
            ${c.skills.map(s=>`<span class="skill-badge req text-[9px]">${s}</span>`).join('')}
          </div>
        </div>`;
      }).join('');

  const sat3 = operatoreSatPeriodo(op, [mc, Math.min(11,mc+1), Math.min(11,mc+2)]);

  container.innerHTML = `
    <div class="space-y-3">
      <!-- Barra saturazione espansa -->
      <div>
        <div class="text-[9px] text-slate-500 uppercase font-medium mb-1">Saturazione mensile</div>
        <div class="flex gap-0.5 items-end" style="height:60px;">${satBarExpHtml}</div>
      </div>
      <!-- Commesse attive -->
      <div>
        <div class="text-[9px] text-slate-500 uppercase font-medium mb-1.5">Commesse attive (${commesseAttiveOp.length})</div>
        ${commesseAttiveHtml}
      </div>
      ${soloEffettivoHtml}
      <!-- Pipeline -->
      <div>
        <div class="text-[9px] text-slate-500 uppercase font-medium mb-1.5">Pipeline assegnata (${pipelineOp.length})</div>
        ${pipelineHtml}
      </div>
    </div>
  `;

}

async function aggiornaGgOpVistaCommessa(inp) {
  if (!sbGuardWrite()) return;
  const risorsa = inp.dataset.risorsa;
  const commessa = inp.dataset.commessa;
  const meseIdx = parseInt(inp.dataset.mese);
  const gl = parseInt(inp.dataset.gl) || 20;
  const val = parseFloat(inp.value) || 0;
  // trova la riga staffing
  const riga = stfRighe().find(r => r.risorsa === risorsa && r.commessa === commessa);
  if (!riga) return;
  riga.mesi[meseIdx] = val;
  // aggiorna tot
  ricalcolaAllocOperatori();
  await saveState();
  // ridisegna elenco e scheda (carico cambiato) senza reload completo
  renderOperatori();
  renderKPI();
  renderAlerts();
}

