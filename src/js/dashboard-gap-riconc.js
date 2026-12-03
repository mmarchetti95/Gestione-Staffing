/* ===================== GAP & RACCOMANDAZIONI ===================== */
/* v18.371.0: la scheda «Pianificazione mesi» mostra solo un riepilogo (#gap-riepilogo); il
   dettaglio per commessa e le raccomandazioni si aprono a richiesta in una finestra dedicata
   (gapApri). renderGap calcola tutto e tiene l'HTML in _gapDati per la finestra. */
let _gapDati = null;
let _gapVista = 'gap';

function renderGap() {
  const today = new Date();
  let nScoperte = 0;

  const detailItems = [];
  // aggregato per assunzione: skill -> { count, commesse, prioritaAlta }
  const skillDemand = {};
  // aggregato per formazione: attestato -> { commesse, candidati: Set di nomi }
  const formazioneDemand = {};

  state.pipeline.forEach(c => {
    const assegnate = state.assegnazioni.filter(a => a.commessa_id === c.id).length;
    const gap = (c.risorse_necessarie||0) - assegnate;
    if (gap <= 0) return;

    const mesiC = monthsBetween(c.inizio, c.fine);
    const attReq = c.attestati_richiesti || [];

    // disponibili: skill OK + attestati OK + saturazione < 0.85
    const disponibili = getOperatoriAttivi().filter(op => {
      if (c.skills.length>0 && !c.skills.every(s => op.skills.includes(s))) return false;
      if (attReq.length>0 && !attReq.every(a => (op.attestati||[]).includes(a))) return false;
      if (state.assegnazioni.some(a => a.operatore_id === op.id && a.commessa_id === c.id)) return false;
      const sat = operatoreSatPeriodo(op, mesiC);
      return sat < 0.85;
    });

    // candidati alla formazione: skill OK + sat < 0.85 ma manca uno o più attestati
    const candidatiFormazione = [];
    if (attReq.length > 0) {
      getOperatoriAttivi().forEach(op => {
        if (c.skills.length>0 && !c.skills.every(s => op.skills.includes(s))) return;
        if (state.assegnazioni.some(a => a.operatore_id === op.id && a.commessa_id === c.id)) return;
        if (operatoreSatPeriodo(op, mesiC) >= 0.85) return;
        // se ha già tutti gli attestati è "disponibile", non "candidato alla formazione"
        const mancanti = attReq.filter(a => !(op.attestati||[]).includes(a));
        if (mancanti.length > 0 && mancanti.length < attReq.length + 1) {
          candidatiFormazione.push({ op, mancanti });
        }
      });
    }

    const giorni = c.inizio ? (new Date(c.inizio) - today) / 86400000 : 999;
    const priorita = giorni <= 60 ? 'ALTA' : 'MEDIA';

    let icon = '🔴';
    if (disponibili.length >= gap) icon = '🟡';
    else if (disponibili.length > 0 || candidatiFormazione.length > 0) icon = '🟠';

    const skillReqHtml = c.skills.map(s => `<span class="skill-badge req">${s}</span>`).join(' ') || '<i>—</i>';
    const attReqHtml = attReq.length > 0 ? `<div class="mt-1">Attestati: ${attReq.map(a => `<span class="att-badge req">${a}</span>`).join(' ')}</div>` : '';

    if (disponibili.length < gap) nScoperte++;
    detailItems.push(`
      <div class="border border-slate-200 rounded p-3">
        <div class="flex items-start gap-2">
          <div class="text-lg leading-none mt-0.5">${icon}</div>
          <div class="flex-1">
            <div class="font-medium text-sm text-slate-900">${esc(c.cliente)} — ${c.progetto}</div>
            <div class="text-[11px] text-slate-500">${fmtDate(c.inizio)} → ${fmtDate(c.fine)} · gap <b>${gap}</b> risorse · skill: ${skillReqHtml}${attReqHtml}</div>
            <div class="text-[12px] mt-1 text-slate-700">
              ${disponibili.length>0
                ? `<b>Disponibili</b> (skill+attestati OK, sat &lt;85%): ${disponibili.map(o=>esc(o.nome_esteso)).join(', ')}`
                : `<span class="text-red-600">Nessun operatore interno copre completamente i requisiti.</span>`}
            </div>
            ${candidatiFormazione.length > 0 ? `
              <div class="text-[12px] mt-1 text-purple-700">
                <b>Da formare</b> (skill OK ma mancano attestati): ${candidatiFormazione.map(cf => `${esc(cf.op.nome_esteso)} <span class="text-[10px]">(manca: ${cf.mancanti.join(', ')})</span>`).join('; ')}
              </div>` : ''}
            ${disponibili.length < gap ? `<div class="text-[12px] mt-1 text-amber-700">→ <b>Manca personale: ${gap - disponibili.length}</b> risorsa/e. Priorità ${priorita}.</div>` : ''}
          </div>
        </div>
      </div>
    `);

    // aggregato assunzioni (per skill)
    if (disponibili.length < gap) {
      const mancanti = gap - disponibili.length;
      const keys = c.skills.length > 0 ? c.skills : ['GENERICA'];
      keys.forEach(sk => {
        if (!skillDemand[sk]) skillDemand[sk] = { count: 0, commesse: [], prioritaAlta: false };
        skillDemand[sk].count += mancanti;
        skillDemand[sk].commesse.push(c);
        if (priorita === 'ALTA') skillDemand[sk].prioritaAlta = true;
      });
    }

    // aggregato formazione (per attestato)
    candidatiFormazione.forEach(cf => {
      cf.mancanti.forEach(att => {
        if (!formazioneDemand[att]) formazioneDemand[att] = { commesse: new Set(), candidati: new Set(), prioritaAlta: false };
        formazioneDemand[att].commesse.add(c.progetto);
        formazioneDemand[att].candidati.add(cf.op.nome_esteso);
        if (priorita === 'ALTA') formazioneDemand[att].prioritaAlta = true;
      });
    });
  });

  const detailHtml = detailItems.join('') || '<div class="text-sm text-emerald-700">✓ Tutte le commesse pipeline hanno il fabbisogno coperto o sono coperte da risorse disponibili.</div>';

  // raccomandazioni assunzione
  const recs = Object.entries(skillDemand).map(([sk, info]) => ({
    tipo: 'assunzione',
    skill: sk,
    persone: Math.max(1, Math.ceil(info.count / 2)),
    priorita: info.prioritaAlta ? 'ALTA' : 'MEDIA',
    commesse: info.commesse,
    impatto: info.commesse.length,
  }));

  // raccomandazioni formazione
  const recsForm = Object.entries(formazioneDemand).map(([att, info]) => ({
    tipo: 'formazione',
    attestato: att,
    candidati: [...info.candidati],
    priorita: info.prioritaAlta ? 'ALTA' : 'MEDIA',
    commesse: [...info.commesse],
    impatto: info.commesse.size,
  }));

  const allRecs = [...recs, ...recsForm].sort((a,b) =>
    (b.priorita==='ALTA'?1:0) - (a.priorita==='ALTA'?1:0) || b.impatto - a.impatto
  );

  const recsHtml = allRecs.map(r => {
    if (r.tipo === 'formazione') {
      return `
        <div class="border border-purple-300 bg-purple-50 rounded p-3">
          <div class="flex items-start gap-2">
            <span class="text-xs font-bold px-2 py-0.5 rounded bg-purple-600 text-white">FORMAZIONE</span>
            <div class="flex-1">
              <div class="font-medium text-sm text-slate-900">Certificare <b>${r.candidati.length}</b> interno/i — attestato <span class="att-badge req">${r.attestato}</span> ${r.priorita==='ALTA'?'<span class="text-[10px] text-red-700 ml-1">[priorità ALTA]</span>':''}</div>
              <div class="text-[11px] text-slate-600 mt-1">Candidati: <i>${r.candidati.join(', ')}</i></div>
              <div class="text-[11px] text-slate-600">Commesse impattate (${r.impatto}): ${r.commesse.map(c=>`<i>${c}</i>`).join(', ')}</div>
            </div>
          </div>
        </div>`;
    }
    return `
      <div class="border ${r.priorita==='ALTA'?'border-red-300 bg-red-50':'border-amber-300 bg-amber-50'} rounded p-3">
        <div class="flex items-start gap-2">
          <span class="text-xs font-bold px-2 py-0.5 rounded ${r.priorita==='ALTA'?'bg-red-600 text-white':'bg-amber-600 text-white'}">${r.priorita} · ASSUMI</span>
          <div class="flex-1">
            <div class="font-medium text-sm text-slate-900"><b>+${r.persone}</b> persona/e con skill <span class="skill-badge req">${r.skill}</span></div>
            <div class="text-[11px] text-slate-600 mt-1">Commesse impattate (${r.impatto}): ${r.commesse.map(c => `<i>${esc(c.progetto)}</i>`).join(', ')}</div>
          </div>
        </div>
      </div>`;
  }).join('') || '<div class="text-sm text-emerald-700">Nessun gap di assunzione o formazione necessario con la copertura attuale.</div>';

  _gapDati = {
    detailHtml, recsHtml,
    nGap: detailItems.length, nScoperte,
    nAssumi: recs.length, persone: recs.reduce((s, r) => s + r.persone, 0),
    nForma: recsForm.length, nRecs: allRecs.length,
  };
  _gapRiepilogo();
  if (document.getElementById('db-gap-modal')) _gapModalRender();
}

function _gapRiepilogo() {
  const box = document.getElementById('gap-riepilogo');
  if (!box || !_gapDati) return;
  const d = _gapDati;
  const ROSSO = '#dc2626', AMBRA = '#d97706', VERDE = '#059669';
  const btn = (vista, n, colore, testo, sotto, title) =>
    '<button type="button" class="db-gap-btn" data-gap-apri="' + vista + '" title="' + esc(title) + '">' +
      '<span class="db-gap-btn-n" style="color:' + colore + ';">' + n + '</span>' +
      '<span class="db-gap-btn-l">' + testo + '<small>' + sotto + '</small></span>' +
    '</button>';
  box.innerHTML =
    btn('gap', d.nGap, d.nScoperte ? ROSSO : (d.nGap ? AMBRA : VERDE),
      d.nGap === 1 ? 'commessa con gap' : 'commesse con gap',
      d.nGap ? (d.nScoperte + ' senza copertura interna · Apri ›') : 'fabbisogno coperto · Apri ›',
      'Apri il dettaglio per commessa in partenza') +
    btn('recs', d.nRecs, d.nRecs ? AMBRA : VERDE,
      d.nRecs === 1 ? 'raccomandazione' : 'raccomandazioni',
      d.nRecs ? (d.nAssumi ? '+' + d.persone + ' da assumere' : '') + (d.nAssumi && d.nForma ? ' · ' : '') + (d.nForma ? d.nForma + ' attestati da formare' : '') + ' · Apri ›' : 'nessuna necessaria · Apri ›',
      'Apri le raccomandazioni di assunzione e formazione');
  box.querySelectorAll('[data-gap-apri]').forEach(b => { b.onclick = () => gapApri(b.dataset.gapApri); });
}

/* Finestra dedicata (in #modal-root: closeModal la chiude). vista = 'gap' | 'recs'. */
function gapApri(vista) {
  _gapVista = vista === 'recs' ? 'recs' : 'gap';
  if (!_gapDati) renderGap();
  _gapModalRender();
}

function _gapModalRender() {
  const root = document.getElementById('modal-root');
  if (!root || !_gapDati) return;
  const d = _gapDati;
  const seg = (v, lbl, n) => '<button type="button" class="db-seg-btn' + (_gapVista === v ? ' on' : '') + '" data-gap-vista="' + v + '">' + lbl + ' <span class="db-seg-n">' + n + '</span></button>';
  const intro = _gapVista === 'gap'
    ? 'Per ogni commessa in partenza confronta il fabbisogno con gli operatori interni disponibili (skill e attestati richiesti, saturazione &lt; 85% nel periodo).'
    : 'Assunzioni aggregate per skill mancante e formazione aggregata per attestato mancante, in ordine di priorità.';
  root.innerHTML =
    '<div class="modal-backdrop" data-gap-sfondo="1">' +
      '<div id="db-gap-modal" class="db-gap-modal" role="dialog" aria-label="Gap risorse e raccomandazioni">' +
        '<div class="db-gap-modal-head">' +
          '<h3 class="font-semibold text-slate-900" style="margin:0;font-size:16px;">Gap risorse &amp; raccomandazioni</h3>' +
          '<div class="db-seg" role="tablist">' + seg('gap', 'Gap per commessa', d.nGap) + seg('recs', 'Raccomandazioni', d.nRecs) + '</div>' +
          '<button type="button" onclick="closeModal()" class="text-slate-400 hover:text-slate-700 text-xl leading-none" style="margin-left:auto;" title="Chiudi (Esc)">×</button>' +
        '</div>' +
        '<div class="db-gap-modal-body">' +
          '<p class="text-xs text-slate-500" style="margin:0 0 12px;">' + intro + '</p>' +
          '<div class="space-y-2">' + (_gapVista === 'gap' ? d.detailHtml : d.recsHtml) + '</div>' +
        '</div>' +
      '</div>' +
    '</div>';
  root.querySelectorAll('[data-gap-vista]').forEach(b => { b.onclick = () => { _gapVista = b.dataset.gapVista; _gapModalRender(); }; });
  const sf = root.querySelector('[data-gap-sfondo]');
  if (sf) sf.onclick = e => { if (e.target === sf) closeModal(); };
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && document.getElementById('db-gap-modal')) closeModal();
});

/* ===================== RICONCILIAZIONE ===================== */
function renderRiconciliazione() {
  const tbody = document.getElementById('recon-tbody');
  tbody.innerHTML = INITIAL_DATA.riconciliazione.map(r => {
    let cls = '';
    if (r.status === 'ambiguous') cls = 'bg-yellow-50';
    else if (r.status === 'missing') cls = 'bg-red-50';
    return `<tr class="${cls} border-b border-slate-100">
      <td class="p-2 font-mono">${r.breve}</td>
      <td class="p-2">${r.esteso || '<i class="text-red-600">— nessun match —</i>'}</td>
      <td class="p-2 text-[10px] uppercase">${r.status}</td>
    </tr>`;
  }).join('');
}

