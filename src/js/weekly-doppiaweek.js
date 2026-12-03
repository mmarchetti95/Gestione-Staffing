/* ==================== DOPPIA WEEK (prospetto mensile) ==================== */
let pwDwYear  = new Date().getUTCFullYear();
let pwDwMonth = new Date().getUTCMonth();
const PW_MESI_IT = ['Gennaio','Febbraio','Marzo','Aprile','Maggio','Giugno','Luglio','Agosto','Settembre','Ottobre','Novembre','Dicembre'];

function pwDwMonthNav(delta) {
  pwDwMonth += delta;
  while (pwDwMonth > 11) { pwDwMonth -= 12; pwDwYear++; }
  while (pwDwMonth < 0)  { pwDwMonth += 12; pwDwYear--; }
  pwDoppiaWeekRender();
}

/* Filtro (regione → provincia a cascata, come in Pool operatori) e ordinamento
   per provenienza. Stato per-browser in localStorage: è una comodità di vista,
   non un dato condiviso. Valgono sia per la griglia sia per l'Esporta PDF. */
const PW_DW_VISTA_KEY = 'pw_dw_vista_v1';
let pwDwVista = { regione: '', provincia: '', ordine: 'nome' };
try { Object.assign(pwDwVista, JSON.parse(localStorage.getItem(PW_DW_VISTA_KEY) || '{}')); } catch (e) { /* vista di default */ }

function pwDwSetFiltro(campo, valore) {
  pwDwVista[campo] = valore || '';
  if (campo === 'regione') pwDwVista.provincia = '';
  if (!pwDwVista.ordine) pwDwVista.ordine = 'nome';
  try { localStorage.setItem(PW_DW_VISTA_KEY, JSON.stringify(pwDwVista)); } catch (e) { /* non persistito */ }
  pwDoppiaWeekRender();
}

function _pwDwSyncControlli() {
  const selR = document.getElementById('pw-dw-f-regione');
  const selP = document.getElementById('pw-dw-f-provincia');
  const selO = document.getElementById('pw-dw-ordine');
  if (selR) {
    if (selR.options.length <= 1) {
      selR.innerHTML = '<option value="">Tutte le regioni</option>' +
        REGIONI_ITALIA.map(r => '<option value="' + esc(r) + '">' + esc(r) + '</option>').join('');
    }
    selR.value = pwDwVista.regione;
  }
  if (selP) {
    const province = pwDwVista.regione ? provinceDiRegione(pwDwVista.regione) : PROVINCE_ITALIA.slice().sort((a, b) => a.nome.localeCompare(b.nome));
    selP.innerHTML = '<option value="">Tutte le province</option>' +
      province.map(p => '<option value="' + p.sigla + '">' + esc(p.nome) + ' (' + p.sigla + ')</option>').join('');
    selP.value = pwDwVista.provincia;
  }
  if (selO) selO.value = pwDwVista.ordine;
}

// Provenienza leggibile: "Comune (PG)", "Perugia (PG)", la sola regione o ''.
function pwDwProvenienza(op) {
  const info = provinciaInfo(op && op.provincia);
  if (info) return (op.comune_residenza || info.nome) + ' (' + info.sigla + ')';
  return operatoreRegione(op);
}

// Operatori attivi filtrati/ordinati secondo pwDwVista: [{ nome, op }]
function pwDwOperatori() {
  const v = pwDwVista;
  // Chi esce resta fino alla sua settimana di uscita: lo si mostra se è ancora in forza
  // nella prima settimana del mese visualizzato.
  const w0 = pwMonthWeeks(pwDwYear, pwDwMonth)[0];
  const out = (w0 ? getOperatoriAttiviSettimana(w0.anno, w0.week) : getOperatoriAttivi())
    .map(o => ({ nome: o.nome_esteso || o.nome, op: o }))
    .filter(x => x.nome)
    .filter(x => {
      if (v.provincia) return x.op.provincia === v.provincia;
      if (v.regione) return operatoreRegione(x.op) === v.regione;
      return true;
    });
  const perNome = (a, b) => a.nome.localeCompare(b.nome);
  if (v.ordine === 'provenienza') {
    // Regione, poi provincia, poi nome; chi non ha provenienza nota va in fondo
    const chiave = x => {
      const info = provinciaInfo(x.op.provincia);
      return [operatoreRegione(x.op), info ? info.nome : ''];
    };
    out.sort((a, b) => {
      const ka = chiave(a), kb = chiave(b);
      if (!ka[0] !== !kb[0]) return ka[0] ? -1 : 1;
      return ka[0].localeCompare(kb[0]) || (!ka[1] !== !kb[1] ? (ka[1] ? -1 : 1) : ka[1].localeCompare(kb[1])) || perNome(a, b);
    });
  } else {
    out.sort(perNome);
  }
  return out;
}

function _pwDwFiltroLabel() {
  if (pwDwVista.provincia) { const info = provinciaInfo(pwDwVista.provincia); return info ? info.nome + ' (' + info.sigla + ')' : pwDwVista.provincia; }
  return pwDwVista.regione || '';
}

function pwDoppiaWeekRender() {
  const jsesc = v => (v || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const label = document.getElementById('pw-dw-month-label');
  if (label) label.textContent = `${PW_MESI_IT[pwDwMonth]} ${pwDwYear}`;
  const grid = document.getElementById('pw-dw-grid');
  if (!grid) return;
  _pwDwSyncControlli();

  const weeks = pwMonthWeeks(pwDwYear, pwDwMonth);
  const opsInfo = pwDwOperatori();
  const ops = opsInfo.map(x => x.nome);
  const provDi = {};
  opsInfo.forEach(x => { provDi[x.nome] = pwDwProvenienza(x.op); });
  if (ops.length === 0) {
    const filtro = _pwDwFiltroLabel();
    grid.innerHTML = '<div style="padding:20px;color:#94a3b8;font-size:13px;">' + (filtro ? 'Nessun operatore attivo con provenienza ' + esc(filtro) + '.' : 'Nessun operatore attivo.') + '</div>';
    _pwDwCercaLista([]);
    _pwDwCercaApplica(false);
    return;
  }

  const colW = 84; // larghezza minima colonna settimana
  const cols = `180px repeat(${weeks.length}, minmax(${colW}px, 1fr))`;
  const minW = 180 + weeks.length * colW;

  // Header (riga sticky in alto durante lo scroll verticale)
  let html = `<div style="display:grid;grid-template-columns:${cols};min-width:${minW}px;position:sticky;top:0;z-index:5;">`;
  html += `<div style="position:sticky;left:0;z-index:6;background:#eef2ff;font-size:10px;font-weight:700;color:#3730a3;text-transform:uppercase;padding:8px;border-bottom:1px solid #e2e8f0;">Operatore</div>`;
  weeks.forEach(wk => {
    const mon = isoWeekToMonday(wk.anno, wk.week);
    const sat = new Date(mon); sat.setUTCDate(mon.getUTCDate() + 5);
    html += `<div style="text-align:center;font-size:11px;font-weight:700;color:#3730a3;background:#eef2ff;padding:6px 2px;border-bottom:1px solid #e2e8f0;border-left:1px solid #e2e8f0;">W${wk.week}<div style="font-size:9px;font-weight:400;color:#6366f1;">${formatDate(mon)}–${formatDate(sat)}</div></div>`;
  });
  html += `</div>`;

  // Righe operatori
  ops.forEach(nome => {
    const cnt = pwDwCount(nome, weeks, pwDwYear);
    html += `<div data-dw-nome="${esc(nome)}" style="display:grid;grid-template-columns:${cols};min-width:${minW}px;">`;
    const prov = provDi[nome];
    html += `<div style="position:sticky;left:0;z-index:1;background:#fff;padding:4px 8px;border-bottom:1px solid #f1f5f9;overflow:hidden;" title="${esc(nome + (prov ? ' · ' + prov : ''))}">
      <div style="font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(nome)}</div>
      <div style="font-size:9px;color:#94a3b8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">📍 ${prov ? esc(prov) : 'provenienza n/d'}</div>
      <div style="font-size:9px;color:#6366f1;white-space:nowrap;" title="Doppie week nel mese e nell'anno">🔁 ${cnt.mese} mese · ${cnt.anno} anno</div>
    </div>`;
    weeks.forEach(wk => {
      const ferie    = pwHasFeriaWeek(wk.anno, wk.week, nome);
      const isStart  = pwIsDwStart(wk.anno, wk.week, nome);
      const prev     = pwWeekAdd(wk.anno, wk.week, -1);
      const isSecond = pwIsDwStart(prev.anno, prev.week, nome);
      const inDouble = isStart || isSecond;
      // "di fila": un blocco inizia qui e la settimana precedente era già in doppia
      const p2 = pwWeekAdd(wk.anno, wk.week, -2);
      const diFila = isStart && (pwIsDwStart(prev.anno, prev.week, nome) || pwIsDwStart(p2.anno, p2.week, nome));

      let bg = '#fff', color = '#334155', lbl = '', sub = '', cursor = 'pointer';
      let title = 'Clicca per assegnare una doppia week (questa settimana + la successiva)';
      if (ferie && inDouble) {
        bg = '#f59e0b'; color = '#fff'; lbl = '🏖🔁';
        title = 'Conflitto: assegnato in doppia week ma risulta in ferie in questa settimana';
      } else if (ferie) {
        bg = '#fca5a5'; color = '#7f1d1d'; lbl = '🏖'; cursor = 'not-allowed';
        title = 'In ferie/permesso: non assegnabile';
      } else if (isStart) {
        bg = '#6366f1'; color = '#fff'; lbl = '🔁 ➊';
        title = 'Doppia week (1ª settimana). Clicca per rimuovere il blocco.';
      } else if (isSecond) {
        bg = '#818cf8'; color = '#fff'; lbl = '➋'; sub = '<div style="font-size:8px;line-height:1;margin-top:1px;">↩ gio · rip. ven</div>';
        title = 'Doppia week (2ª settimana) — rientro giovedì, riposo compensativo venerdì. Clicca per rimuovere.';
      }
      const warn = diFila ? '<span style="position:absolute;top:1px;right:2px;font-size:10px;" title="Doppia week di fila (sconsigliato)">⚠</span>' : '';
      html += `<div class="pw-write-action pw-dw-cella" onclick="pwDwToggle('${jsesc(nome)}',${wk.anno},${wk.week})" title="${esc(title)}" style="position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:36px;background:${bg};color:${color};font-size:11px;font-weight:600;cursor:${cursor};border-bottom:1px solid #f1f5f9;border-left:1px solid #f1f5f9;">${lbl}${sub}${warn}</div>`;
    });
    html += `</div>`;
  });

  // Footer: conteggio operatori in doppia week per settimana
  html += `<div style="display:grid;grid-template-columns:${cols};min-width:${minW}px;">`;
  html += `<div style="position:sticky;left:0;z-index:1;background:#f8fafc;font-size:10px;font-weight:700;color:#64748b;padding:6px 8px;border-top:2px solid #e2e8f0;text-transform:uppercase;">In doppia week</div>`;
  weeks.forEach(wk => {
    let cnt = 0;
    ops.forEach(nome => {
      const prev = pwWeekAdd(wk.anno, wk.week, -1);
      if (pwIsDwStart(wk.anno, wk.week, nome) || pwIsDwStart(prev.anno, prev.week, nome)) cnt++;
    });
    html += `<div style="text-align:center;font-size:12px;font-weight:700;color:${cnt>0?'#4f46e5':'#cbd5e1'};background:#f8fafc;padding:6px 2px;border-top:2px solid #e2e8f0;border-left:1px solid #f1f5f9;">${cnt}</div>`;
  });
  html += `</div>`;

  grid.innerHTML = html;
  _pwDwCercaLista(ops);
  _pwDwCercaApplica(false); // dopo un clic su una cella o un cambio mese l'evidenza resta, senza saltare
}

/* Ricerca operatore: porta alla sua riga nel prospetto e la evidenzia.
   Solo vista (niente salvato): il testo resta finché non si svuota il campo. */
let _pwDwCerca = { testo: '', idx: 0, timer: null };

function _pwDwNorm(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// Nomi che contengono tutte le parole cercate (in qualsiasi ordine): prima il nome
// identico, poi chi inizia così, poi gli altri nell'ordine del prospetto.
function _pwDwCercaTrova(testo, nomi) {
  const q = _pwDwNorm(testo);
  if (!q) return [];
  const parole = q.split(' ');
  const rank = n => { const x = _pwDwNorm(n); return x === q ? 0 : (x.startsWith(q) ? 1 : 2); };
  return nomi
    .filter(n => { const x = _pwDwNorm(n); return parole.every(p => x.includes(p)); })
    .map((n, i) => ({ n, i, r: rank(n) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map(o => o.n);
}

function _pwDwCercaLista(nomi) {
  const dl = document.getElementById('pw-dw-cerca-lista');
  if (dl) dl.innerHTML = nomi.map(n => '<option value="' + esc(n) + '"></option>').join('');
}

function pwDwCerca(valore) {
  _pwDwCerca.testo = valore || '';
  _pwDwCerca.idx = 0;
  clearTimeout(_pwDwCerca.timer);
  _pwDwCerca.timer = setTimeout(() => _pwDwCercaApplica(true), 150);
}

function pwDwCercaTasto(ev) {
  if (ev.key === 'Enter') {
    ev.preventDefault();
    clearTimeout(_pwDwCerca.timer);
    _pwDwCerca.testo = ev.target.value || '';
    _pwDwCerca.idx++;
    _pwDwCercaApplica(true);
  } else if (ev.key === 'Escape') {
    ev.target.value = '';
    pwDwCerca('');
  }
}

// Toglie i filtri di provenienza per mostrare un operatore che cadeva fuori, tenendo la ricerca
function pwDwCercaMostraTutti() {
  pwDwVista.regione = '';
  pwDwVista.provincia = '';
  try { localStorage.setItem(PW_DW_VISTA_KEY, JSON.stringify(pwDwVista)); } catch (e) { /* non persistito */ }
  _pwDwCerca.idx = 0;
  pwDoppiaWeekRender();
  _pwDwCercaApplica(true);
}

function _pwDwCercaApplica(scorri) {
  const grid = document.getElementById('pw-dw-grid');
  const info = document.getElementById('pw-dw-cerca-info');
  if (!grid) return;
  const righe = Array.from(grid.querySelectorAll('[data-dw-nome]'));
  righe.forEach(r => r.classList.remove('pw-dw-trovato', 'pw-dw-attuale'));
  const inp = document.getElementById('pw-dw-cerca');
  if (inp && inp.value !== _pwDwCerca.testo && document.activeElement !== inp) inp.value = _pwDwCerca.testo;
  if (!_pwDwNorm(_pwDwCerca.testo)) { if (info) info.innerHTML = ''; return; }

  const perNome = {};
  righe.forEach(r => { perNome[r.dataset.dwNome] = r; });
  const trovati = _pwDwCercaTrova(_pwDwCerca.testo, righe.map(r => r.dataset.dwNome));
  if (!trovati.length) {
    // Forse c'è ma i filtri di provenienza lo nascondono
    const w0 = pwMonthWeeks(pwDwYear, pwDwMonth)[0];
    const tutti = (w0 ? getOperatoriAttiviSettimana(w0.anno, w0.week) : getOperatoriAttivi()).map(o => o.nome_esteso || o.nome).filter(Boolean);
    const fuori = (pwDwVista.regione || pwDwVista.provincia) ? _pwDwCercaTrova(_pwDwCerca.testo, tutti) : [];
    if (info) info.innerHTML = fuori.length
      ? 'Nascosto dai filtri <button type="button" class="pw-dw-cerca-mostra" onclick="pwDwCercaMostraTutti()" title="Toglie il filtro di regione/provincia">Mostra</button>'
      : 'Nessuno';
    return;
  }
  _pwDwCerca.idx = ((_pwDwCerca.idx % trovati.length) + trovati.length) % trovati.length;
  trovati.forEach(n => perNome[n].classList.add('pw-dw-trovato'));
  const riga = perNome[trovati[_pwDwCerca.idx]];
  riga.classList.add('pw-dw-attuale');
  if (info) info.textContent = trovati.length > 1 ? (_pwDwCerca.idx + 1) + '/' + trovati.length + ' (Invio = succ.)' : '';
  if (!scorri) return;
  const box = document.getElementById('pw-dw-scroll');
  if (box) {
    // Scorre solo il riquadro del prospetto, riga al centro (sotto l'intestazione fissa)
    const rb = riga.getBoundingClientRect(), bb = box.getBoundingClientRect();
    box.scrollTop += (rb.top - bb.top) - (box.clientHeight - rb.height) / 2;
    if (bb.top < 0 || bb.bottom > window.innerHeight) box.scrollIntoView({ block: 'nearest' });
  }
}

async function pwDwToggle(nome, anno, week) {
  if (!sbGuardWrite()) return;
  const prev = pwWeekAdd(anno, week, -1);
  const isStart  = pwIsDwStart(anno, week, nome);
  const isSecond = pwIsDwStart(prev.anno, prev.week, nome);

  if (isStart || isSecond) {
    // Rimozione del blocco (che inizia qui o di cui questa è la 2ª settimana): chiede conferma
    const ini = isStart ? { anno, week } : prev;
    const fin = pwWeekAdd(ini.anno, ini.week, 1);
    const mon = isoWeekToMonday(ini.anno, ini.week);
    const sat = isoWeekToMonday(fin.anno, fin.week); sat.setUTCDate(sat.getUTCDate() + 5);
    const impiegato = pwOperatoreImpiegato(ini.anno, ini.week, nome) || pwOperatoreImpiegato(fin.anno, fin.week, nome);
    let msg = 'Rimuovere la doppia week di ' + nome + '?\n\nW' + ini.week + ' + W' + fin.week + ' (' + formatDate(mon) + ' – ' + formatDate(sat) + ')';
    if (impiegato) msg += '\n\n⚠ In queste settimane è già impiegato in Griglia: la pianificazione non viene modificata, verifica rientro e riposo compensativo.';
    if (!await showConfirmAsync(msg, 'Rimuovi doppia week')) return;
    pwSetDwStart(ini.anno, ini.week, nome, false);
  } else {
    // Nuovo blocco: valida ferie su entrambe le settimane coperte
    if (pwHasFeriaWeek(anno, week, nome)) { showAlertModal(`${nome} è in ferie in questa settimana (W${week}): non assegnabile.`); return; }
    const next = pwWeekAdd(anno, week, 1);
    if (pwHasFeriaWeek(next.anno, next.week, nome)) {
      showAlertModal(`${nome} è in ferie nella settimana successiva (W${next.week}): la doppia week (che copre W${week} e W${next.week}) non è assegnabile.`);
      return;
    }
    pwSetDwStart(anno, week, nome, true);
  }

  await pwDwSave();
  pwDoppiaWeekRender();
}

async function pwDwSave() {
  if (!sbGuardWrite()) return;
  pwUndoRegistra();
  _sbDirty.dw = true;
  try { await sset('pw_doppia_week', pwDoppiaWeek); } catch(e) { console.warn('pwDwSave sset error', e); }
  // Push su Supabase con debounce breve (500ms), come per le ferie, per non perdere il dato al refresh
  if (typeof _sbUser !== 'undefined' && _sbUser) {
    clearTimeout(_sbPwPushTimer);
    _sbPwPushTimer = setTimeout(() => sbPush(), 500);
  }
}

// Esporta la griglia Doppia Week del mese in un PDF orizzontale, colorato e
// leggibile in una sola pagina (per condivisione).
function pwDoppiaWeekExportPDF() {
  if (!window.jspdf || !window.jspdf.jsPDF) { showAlertModal('Libreria PDF non disponibile.'); return; }
  const { jsPDF } = window.jspdf;

  const weeks = pwMonthWeeks(pwDwYear, pwDwMonth);
  // Stessi filtro e ordinamento per provenienza della griglia a schermo
  const tuttiOps = pwDwOperatori();
  const filtro = _pwDwFiltroLabel();
  if (tuttiOps.length === 0) { showAlertModal(filtro ? 'Nessun operatore attivo con provenienza ' + filtro + '.' : 'Nessun operatore attivo da esportare.'); return; }

  // Stato per ogni cella
  const statiDi = nome => weeks.map(wk => {
    const ferie    = pwHasFeriaWeek(wk.anno, wk.week, nome);
    const isStart  = pwIsDwStart(wk.anno, wk.week, nome);
    const prev     = pwWeekAdd(wk.anno, wk.week, -1);
    const isSecond = pwIsDwStart(prev.anno, prev.week, nome);
    if (ferie && (isStart || isSecond)) return 'conflict';
    if (ferie) return 'ferie';
    if (isStart) return 'start';
    if (isSecond) return 'second';
    return 'empty';
  });
  // Nel report solo chi ha almeno una doppia week nel mese (chi ha solo ferie o
  // nessuna assegnazione non è allocato e viene omesso)
  const ops = [], provs = [], stateGrid = [];
  tuttiOps.forEach(x => {
    const st = statiDi(x.nome);
    if (st.some(s => s === 'start' || s === 'second' || s === 'conflict')) { ops.push(x.nome); provs.push(pwDwProvenienza(x.op)); stateGrid.push(st); }
  });
  if (ops.length === 0) { showAlertModal(`Nessun operatore in doppia week a ${PW_MESI_IT[pwDwMonth]} ${pwDwYear}` + (filtro ? ' con provenienza ' + filtro : '') + '.'); return; }

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();

  doc.setFontSize(14); doc.setFont(undefined, 'bold'); doc.setTextColor(55, 48, 163);
  doc.text(`Doppia Week — ${PW_MESI_IT[pwDwMonth]} ${pwDwYear}`, 14, 13);
  doc.setFontSize(8); doc.setFont(undefined, 'normal'); doc.setTextColor(100, 116, 139);
  doc.text(`Generato il ${new Date().toLocaleDateString('it-IT')}` + (filtro ? ' · Provenienza: ' + filtro : '') + (pwDwVista.ordine === 'provenienza' ? ' · Ordinati per provenienza' : ''), 14, 18);
  doc.setTextColor(0, 0, 0);

  // Font ridotto in base al numero di righe, per stare in una sola pagina
  const totalRows = ops.length + 1;
  const availH = pageH - 22 - 14; // sotto l'intestazione, sopra la legenda
  let fs = 8.5;
  const rowH = () => (fs * 0.42) + 2.4;
  while (rowH() * totalRows > availH && fs > 4) fs -= 0.5;

  const head = [['Operatore', 'Provenienza', ...weeks.map(wk => {
    const mon = isoWeekToMonday(wk.anno, wk.week);
    return `W${wk.week}\n${String(mon.getUTCDate()).padStart(2,'0')}/${String(mon.getUTCMonth()+1).padStart(2,'0')}`;
  })]];
  const LBL = { start: 'DOPPIA 1', second: 'DOPPIA 2\n(rientro gio/ven)', ferie: 'FERIE', conflict: 'DOPPIA+FERIE', empty: '' };
  const body = ops.map((nome, ri) => [nome, provs[ri] || '—', ...weeks.map((wk, ci) => LBL[stateGrid[ri][ci]])]);

  const opColW = 42, provColW = 32;
  const weekColW = (pageW - 28 - opColW - provColW) / weeks.length;
  const colStyles = { 0: { cellWidth: opColW, halign: 'left', fontStyle: 'bold' }, 1: { cellWidth: provColW, halign: 'left', textColor: [100, 116, 139] } };
  for (let i = 2; i < weeks.length + 2; i++) colStyles[i] = { cellWidth: weekColW, halign: 'center' };

  const COLORS = {
    start:    { fill: [99, 102, 241],  text: [255, 255, 255] },
    second:   { fill: [129, 140, 248], text: [255, 255, 255] },
    ferie:    { fill: [252, 165, 165], text: [127, 29, 29] },
    conflict: { fill: [245, 158, 11],  text: [255, 255, 255] },
  };

  doc.autoTable({
    startY: 22,
    head, body,
    styles: { fontSize: fs, cellPadding: 1.1, overflow: 'linebreak', valign: 'middle', halign: 'center', lineWidth: 0.1, lineColor: [226, 232, 240] },
    headStyles: { fillColor: [79, 70, 229], textColor: 255, fontStyle: 'bold', halign: 'center', fontSize: fs },
    columnStyles: colStyles,
    margin: { left: 14, right: 14 },
    didParseCell: function (h) {
      if (h.section === 'body' && h.column.index >= 2) {
        const st = stateGrid[h.row.index][h.column.index - 2];
        const c = COLORS[st];
        if (c) { h.cell.styles.fillColor = c.fill; h.cell.styles.textColor = c.text; h.cell.styles.fontStyle = 'bold'; }
      }
    },
  });

  // Legenda
  let ly = doc.lastAutoTable.finalY + 6;
  if (ly > pageH - 8) ly = pageH - 8;
  doc.setFontSize(7); doc.setFont(undefined, 'normal');
  const leg = [['Doppia week (1a/2a sett.)', [99, 102, 241]], ['In ferie', [252, 165, 165]], ['Conflitto doppia+ferie', [245, 158, 11]]];
  let lx = 14;
  leg.forEach(([lbl, rgb]) => {
    doc.setFillColor(rgb[0], rgb[1], rgb[2]); doc.rect(lx, ly - 3, 4, 4, 'F');
    doc.setTextColor(51, 65, 85); doc.text(lbl, lx + 5, ly);
    lx += doc.getTextWidth(lbl) + 14;
  });

  doc.save(`Doppia_Week_${PW_MESI_IT[pwDwMonth]}_${pwDwYear}.pdf`);
}

