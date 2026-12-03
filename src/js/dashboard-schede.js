/* ===================== DASHBOARD: SOTTO-TAB, PANORAMICA ===================== */
/* Dalla v18.336.0 la Dashboard non è più una pagina unica con tutte le sezioni in fila:
   cinque sotto-tab (Panoramica · Commesse · Operatori · Pianificazione mesi · Conformità),
   uno visibile alla volta, l'ultimo scelto ricordato in questo browser
   (localStorage.db_tab). I pannelli sono div .db-pane[data-db-tab] in src/head.html; il
   CSS nasconde quelli senza .on, tranne in modalità presentazione, dove restano visibili
   tutte le parti non .no-present (KPI, avvisi, Vista mensile, Gap) come prima.
   Dalla v18.342.0 le voci sono nel menu laterale (.sn-side, side-nav.js) con l'anno
   pipeline in cima; i contatori stanno nel titolo .sn-tit di ogni sottocategoria.

   Conformità mostra uno dei tre registri alla volta (Attestati / Limitazioni / DPI,
   localStorage.db_conf): la sezione scelta viene aperta da sola, così il suo
   ontoggle costruisce la matrice come quando la si apriva a mano. */

const DB_TABS = ['panoramica', 'commesse', 'operatori', 'mesi', 'conformita'];
const DB_TAB_NOMI = { panoramica: 'Panoramica', commesse: 'Commesse', operatori: 'Operatori', mesi: 'Pianificazione mesi', conformita: 'Conformità' };
const DB_CONF = ['attestati', 'limitazioni', 'dpi'];

let _dbTab = (function () {
  try { const t = localStorage.getItem('db_tab'); return DB_TABS.includes(t) ? t : 'panoramica'; } catch (_) { return 'panoramica'; }
})();
let _dbConf = (function () {
  try { const t = localStorage.getItem('db_conf'); return DB_CONF.includes(t) ? t : 'attestati'; } catch (_) { return 'attestati'; }
})();

function dbSwitchTab(tab) {
  if (!DB_TABS.includes(tab)) tab = 'panoramica';
  const cambio = _dbTab !== tab;
  _dbTab = tab;
  try { localStorage.setItem('db_tab', tab); } catch (_) {}
  document.querySelectorAll('#db-subtabs .db-subtab').forEach(b => {
    const on = b.dataset.dbTab === tab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-current', on ? 'page' : 'false');
  });
  document.querySelectorAll('main .db-pane').forEach(p => {
    p.classList.toggle('on', p.dataset.dbTab === tab);
    if (cambio && p.dataset.dbTab === tab) snAnimaEntrata(p);   // v18.357.0
  });
  if (tab === 'conformita') dbConfMostra(_dbConf);
  if (tab === 'commesse' && typeof _cmScorriStaffing === 'function') _cmScorriStaffing();
}

function dbConfMostra(sez) {
  if (!DB_CONF.includes(sez)) sez = 'attestati';
  _dbConf = sez;
  try { localStorage.setItem('db_conf', sez); } catch (_) {}
  document.querySelectorAll('#db-conf-seg .db-seg-btn').forEach(b => b.classList.toggle('on', b.dataset.conf === sez));
  document.querySelectorAll('.db-conf-sez').forEach(s => {
    const on = s.dataset.confSez === sez;
    s.classList.toggle('on', on);
    // La sezione scelta è sempre aperta: aprendola parte il suo ontoggle, che costruisce
    // la matrice (finché è chiusa resta vuota apposta, vedi renderAttestati & co.).
    const d = s.querySelector('details');
    if (on && d && !d.open) d.open = true;
  });
}

/* Porta a un tab (e, se indicato, a una sua vista): usata da KPI, «Da sistemare» e link. */
function dbVai(tab, sub) {
  if (typeof switchScreen === 'function' && document.querySelector('main') && document.querySelector('main').classList.contains('hidden')) switchScreen('dashboard');
  if (tab === 'conformita' && sub) _dbConf = DB_CONF.includes(sub) ? sub : _dbConf;
  dbSwitchTab(tab);
  if (tab === 'commesse' && sub) {
    if (['attive', 'pipeline', 'chiuse'].includes(sub)) cmImpostaTab(sub);
    else { _cmFiltro = sub; cmImpostaTab('attive'); }
  }
  if (tab === 'operatori' && sub) { switchOpTab('pool'); opImpostaVista(sub === 'tutti' ? '' : sub); }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* Apre una commessa attiva nel pannello laterale del tab Commesse. */
function dbApriCommessa(nome) {
  dbVai('commesse', 'attive');
  cmSeleziona(nome, true);
}

/* Apre la scheda di un operatore nel tab Operatori. */
function dbApriOperatore(opId) {
  dbVai('operatori');
  switchOpTab('pool');
  opSeleziona(opId, true);
}

function dbAggiornaContatori() {
  const set = (id, testo, warn) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = testo;
    el.classList.toggle('warn', !!warn);
  };
  // Dalla v18.342.0 i contatori non sono più sulle voci del menu laterale ma nel titolo
  // della sottocategoria, scritti per esteso.
  const nCm = getNomiCommesseAttive().length;
  const nOp = getOperatoriAttivi().length;
  set('db-subtab-n-commesse', nCm + (nCm === 1 ? ' commessa attiva' : ' commesse attive'));
  set('db-subtab-n-operatori', nOp + (nOp === 1 ? ' operatore attivo' : ' operatori attivi'));
  const att = attScadenzeOperatori();
  const nScad = att.filter(s => s.stato === 'scaduto').length;
  set('db-subtab-n-conformita', nScad ? nScad + (nScad === 1 ? ' attestato scaduto' : ' attestati scaduti') + ' nel pool operatori' : 'nessun attestato scaduto', nScad > 0);
}

function dbTabInit() {
  document.querySelectorAll('#db-subtabs .db-subtab').forEach(b => { b.onclick = () => dbSwitchTab(b.dataset.dbTab); });
  document.querySelectorAll('#db-conf-seg .db-seg-btn').forEach(b => { b.onclick = () => dbConfMostra(b.dataset.conf); });
  dbSwitchTab(_dbTab);
  snAggiornaRiduci();
}

/* ---------------------------------------------------------------- Panoramica: carico */
/* FTE sulle commesse attive per mese (stessa grandezza della riga «Totale FTE attive»
   della Vista mensile, ma solo dallo staffing delle commesse attive) + le commesse più
   cariche nel mese corrente. Sola lettura. */
function renderDbCarico() {
  const box = document.getElementById('db-carico');
  if (!box) return;
  const mc = meseCorrente();
  const chiuse = new Set((state.commesse_escluse || []).map(n => (n || '').trim()));
  const righe = state.staffing.filter(r => r.commessa && r.commessa !== 'ORE NON LAVORATE' && !chiuse.has(r.commessa.trim()));
  const da = Math.max(0, mc - 2);
  const mesi = [];
  for (let i = da; i < 12; i++) {
    const gl = INITIAL_DATA.giorni_lavorativi[i] || 20;
    const gg = righe.reduce((s, r) => s + (Number(r.mesi[i]) || 0), 0);
    mesi.push({ i: i, fte: gg / gl });
  }
  const max = Math.max(1, ...mesi.map(m => m.fte));
  const barre = mesi.map(m => {
    const h = Math.max(3, Math.round(m.fte / max * 100));
    const colore = m.i === mc ? 'var(--accent)' : (m.i < mc ? '#cbd5e1' : 'rgb(var(--acc-200))');
    return '<div style="display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;gap:3px;" title="' +
      esc(MESI_LONG[m.i]) + ': ' + m.fte.toFixed(1) + ' FTE' + (m.i < mc ? ' (mese passato)' : '') + '">' +
      '<span style="font-size:11px;font-weight:600;color:' + (m.i < mc ? '#64748b' : '#334155') + ';">' + m.fte.toFixed(1).replace('.', ',') + '</span>' +
      '<div style="width:70%;height:' + h + '%;background:' + colore + ';border-radius:4px 4px 0 0;"></div></div>';
  }).join('');
  const etichette = mesi.map(m => '<div style="text-align:center;font-size:11.5px;color:' + (m.i === mc ? '#0f172a' : '#64748b') + ';font-weight:' + (m.i === mc ? '700' : '400') + ';">' + MESI[m.i] + '</div>').join('');

  const perCommessa = {};
  righe.forEach(r => { perCommessa[r.commessa] = (perCommessa[r.commessa] || 0) + (Number(r.mesi[mc]) || 0); });
  const top = Object.entries(perCommessa).filter(e => e[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const maxTop = top.length ? top[0][1] : 1;
  const topHtml = top.length ? top.map(e => {
    return '<button type="button" class="db-top-c" data-cm="' + encodeURIComponent(e[0]) + '" style="display:grid;grid-template-columns:minmax(0,1fr) 110px 56px;gap:10px;align-items:center;width:100%;padding:6px 0;background:none;border:0;cursor:pointer;text-align:left;font-size:13px;color:#0f172a;" title="Apri la commessa">' +
      '<span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(e[0]) + '</span>' +
      '<span class="db-bar"><div style="width:' + Math.round(e[1] / maxTop * 100) + '%;background:var(--accent);"></div></span>' +
      '<span class="db-num" style="font-weight:600;">' + e[1] + ' gg</span></button>';
  }).join('') : '<div class="text-sm text-slate-500 py-2">Nessuna commessa con giorni allocati a ' + esc(MESI_LONG[mc]) + '.</div>';

  box.innerHTML =
    '<div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;">' +
      '<h2 class="font-semibold text-slate-900" style="margin:0;font-size:15px;">Carico sulle commesse attive</h2>' +
      '<button type="button" class="db-kpi-vai" style="margin-left:auto;" onclick="dbVai(\'mesi\')">Apri vista mensile →</button>' +
    '</div>' +
    '<div class="text-xs text-slate-500" style="margin-top:2px;">FTE per mese dallo staffing (gg-uomo ÷ giorni lavorativi).</div>' +
    '<div style="display:grid;grid-template-columns:repeat(' + mesi.length + ',minmax(0,1fr));gap:6px;align-items:end;height:130px;margin-top:12px;border-bottom:1px solid #e2e8f0;padding-bottom:2px;">' + barre + '</div>' +
    '<div style="display:grid;grid-template-columns:repeat(' + mesi.length + ',minmax(0,1fr));gap:6px;margin-top:5px;">' + etichette + '</div>' +
    '<div class="db-dett-tit" style="margin-top:18px;">Più cariche a ' + esc(MESI_LONG[mc].toLowerCase()) + '</div>' + topHtml;
  box.querySelectorAll('.db-top-c').forEach(b => { b.onclick = () => dbApriCommessa(decodeURIComponent(b.dataset.cm)); });
}
