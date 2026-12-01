/* ===================== RENDER KPI ===================== */
function calcKPI() {
  const nAttive = getNomiCommesseAttive().length;
  const nPipeline = state.pipeline.length;
  const nOperatori = getOperatoriAttivi().length;

  // saturazione media prox 3 mesi (mese corrente + 2) — solo mesi futuri
  const mese0 = meseCorrente();
  const mesi3 = [mese0, mese0+1, mese0+2].filter(m => m>=0 && m<12);
  let totSat = 0, count = 0;
  getOperatoriAttivi().forEach(op => {
    const s = operatoreSatPeriodo(op, mesi3);
    if (s > 0) { totSat += s; count++; }
  });
  const satMedia = count > 0 ? totSat/count : 0;

  // gap risorse totale
  let gapTot = 0, alertCritici = 0;
  const today = new Date();
  state.pipeline.forEach(p => {
    const assegnate = state.assegnazioni.filter(a => a.commessa_id === p.id).length;
    const gap = Math.max(0, (p.risorse_necessarie||0) - assegnate);
    gapTot += gap;
    // critico se: gap > 0 E nessun operatore interno ha tutte le skill richieste OPPURE inizio nei prossimi 60 gg
    if (gap > 0) {
      const giorni = p.inizio ? (new Date(p.inizio) - today) / 86400000 : 999;
      if (giorni <= 60) alertCritici++;
      else {
        const haInternoConSkill = getOperatoriAttivi().some(op => p.skills.every(s => op.skills.includes(s)));
        if (!haInternoConSkill && p.skills.length > 0) alertCritici++;
      }
    }
  });

  // attestati scaduti / in scadenza (operatori del pool)
  const scadenzeAtt = attScadenzeOperatori();
  const nAttScaduti = scadenzeAtt.filter(s => s.stato === 'scaduto').length;
  const nAttInScadenza = scadenzeAtt.length - nAttScaduti;

  // contratti a termine scaduti / in scadenza, non ancora segnati come ex collega
  const scadenzeContratti = contrattiScadenzaOperatori();
  const nContrScaduti = scadenzeContratti.filter(s => s.stato === 'scaduto').length;
  const nContrInScadenza = scadenzeContratti.length - nContrScaduti;

  return { nAttive, nPipeline, nOperatori, satMedia, gapTot, alertCritici, nAttScaduti, nAttInScadenza, nContrScaduti, nContrInScadenza };
}

function renderKPI() {
  const k = calcKPI();
  // Dalla v18.336.0 (Panoramica) i KPI sono in tre gruppi — Commesse, Persone,
  // Conformità — ciascuno con il suo «Apri →» verso il tab. Un clic sul numero apre lo
  // stesso dettaglio di prima (showKpiModal). Tolto «Totale commesse» (= attive + in
  // partenza); «Alert critici» compare solo quando ce n'è almeno uno.
  const ROSSO = '#dc2626', AMBRA = '#c2410c', VERDE = '#047857';
  const tono = c => c === ROSSO ? 'background:#fef2f2;' : (c === AMBRA ? 'background:#fffbeb;' : '');
  const cella = (icona, label, val, colore, onclick, title) =>
    '<button type="button" class="db-kpi" style="' + tono(colore) + '" onclick="' + onclick + '"' + (title ? ' title="' + esc(title) + '"' : '') + '>' +
      '<div class="db-kpi-num" style="color:' + (colore || '#0f172a') + ';">' + val + '</div>' +
      '<div class="db-kpi-lbl">' + icona + ' ' + label + '</div>' +
    '</button>';
  const gruppo = (titolo, tab, sub, celle) =>
    '<section class="db-kpi-gruppo">' +
      '<div class="db-kpi-gruppo-head"><span class="db-kpi-gruppo-tit">' + titolo + '</span>' +
      '<button type="button" class="db-kpi-vai no-present" onclick="dbVai(&quot;' + tab + '&quot;' + (sub ? ', &quot;' + sub + '&quot;' : '') + ')">Apri →</button></div>' +
      '<div class="db-kpi-celle">' + celle + '</div>' +
    '</section>';

  const satColor = k.satMedia > 1.0 ? ROSSO : (k.satMedia > 0.9 ? AMBRA : VERDE);
  const nAttTot = k.nAttScaduti + k.nAttInScadenza;
  const attColor = k.nAttScaduti > 0 ? ROSSO : (k.nAttInScadenza > 0 ? AMBRA : VERDE);
  const nContrTot = k.nContrScaduti + k.nContrInScadenza;
  const contrColor = k.nContrScaduti > 0 ? ROSSO : (k.nContrInScadenza > 0 ? AMBRA : VERDE);
  // Visite mediche (limitazioni) scadute o in scadenza, solo operatori del pool
  const lim = (typeof limRigheRegistro === 'function' ? limRigheRegistro() : []).filter(r => r.inPool);
  const nLimScad = lim.filter(r => limStatoVisita(r.reg) === 'scaduto').length;
  const nLimProx = lim.filter(r => limStatoVisita(r.reg) === 'scadenza').length;
  const limColor = nLimScad > 0 ? ROSSO : (nLimProx > 0 ? AMBRA : VERDE);

  const html =
    gruppo('Commesse', 'commesse', 'attive',
      cella('📋', 'attive', k.nAttive, '#1e40af', "showKpiModal('attive')") +
      cella('🚀', 'in partenza', k.nPipeline, 'var(--accent-dark)', "showKpiModal('pipeline')") +
      (k.alertCritici > 0 ? cella('🚨', 'alert critici', k.alertCritici, ROSSO, "showKpiModal('alert')", 'Commesse in partenza scoperte che iniziano entro 60 giorni o senza operatori interni con le skill richieste') : '')) +
    gruppo('Persone', 'operatori', null,
      cella('👷', 'operatori', k.nOperatori, '#4338ca', "showKpiModal('operatori')") +
      cella('📊', 'saturazione 3 mesi', (k.satMedia * 100).toFixed(0) + '%', satColor, "showKpiModal('saturazione')") +
      cella('📉', 'gap risorse', k.gapTot, k.gapTot > 0 ? ROSSO : VERDE, "showKpiModal('gap')")) +
    gruppo('Conformità', 'conformita', null,
      cella('🎓', 'attestati scaduti o in scadenza', nAttTot, attColor, "showKpiModal('attestatiKpi')") +
      cella('⚠️', 'visite mediche scadute o in scadenza', nLimScad + nLimProx, limColor, "dbVai('conformita', 'limitazioni')") +
      cella('📅', 'contratti scaduti o in scadenza', nContrTot, contrColor, "showKpiModal('contrattiKpi')"));
  document.getElementById('kpi-grid').innerHTML = html;
  if (typeof dbAggiornaContatori === 'function') dbAggiornaContatori();
}


/* ===================== KPI MODAL ===================== */
function showKpiModal(type) {
  const root = document.getElementById('modal-root');
  if (!root) return;

  const esc = v => (v||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const mese0 = meseCorrente();
  const mesi3 = [mese0, mese0+1, mese0+2].filter(m => m >= 0 && m < 12);

  // Skill badges colorati
  const skillBadge = s => `<span style="background:#e0f2fe;color:#0369a1;padding:1px 7px;border-radius:9999px;font-size:10px;font-weight:600;">${esc(s)}</span>`;

  // Barra saturazione
  const satBar = (sat) => {
    const pct = Math.min(150, Math.round(sat * 100));
    const col = sat <= 0.80 ? '#10b981' : sat <= 0.95 ? '#f59e0b' : sat <= 1.05 ? '#f97316' : '#ef4444';
    return `<div style="display:flex;align-items:center;gap:8px;min-width:160px;">
      <div style="flex:1;height:7px;background:#e2e8f0;border-radius:4px;overflow:hidden;">
        <div style="height:100%;width:${Math.min(100,pct)}%;background:${col};border-radius:4px;"></div>
      </div>
      <span style="font-size:11px;font-weight:700;color:${col};min-width:38px;">${pct}%</span>
    </div>`;
  };

  let title = '', headerBg = 'var(--accent-dark)', bodyHtml = '';

  /* ── COMMESSE ATTIVE ─────────────────────────────── */
  if (type === 'attive') {
    title = '📋 Commesse attive';
    headerBg = '#1e40af';
    const rows = getNomiCommesseAttive().map(nome => {
      const meta  = (state.commesse_attive_meta || {})[nome] || {};
      const righe = state.staffing.filter(r => r.commessa === nome);
      const nOp   = new Set(righe.filter(r => (r.mesi || []).some((v,i) => Number(v) > 0 && i >= mese0)).map(r => r.risorsa)).size;
      const inizio = meta.inizio ? fmtDate(meta.inizio) : '';
      const fine   = meta.fine   ? fmtDate(meta.fine)   : '';
      return { nome, cliente: meta.cliente||'', periodo: inizio&&fine?`${inizio} → ${fine}`:(inizio||fine||'—'), nOp };
    });
    bodyHtml = `<div style="font-size:12px;color:#64748b;margin-bottom:12px;">${rows.length} commesse attive</div>
    <table style="width:100%;border-collapse:collapse;font-size:13px;">
      <thead><tr style="background:#f1f5f9;">
        <th style="text-align:left;padding:8px 10px;font-size:11px;color:#475569;font-weight:700;border-bottom:2px solid #e2e8f0;">Commessa</th>
        <th style="text-align:left;padding:8px 10px;font-size:11px;color:#475569;font-weight:700;border-bottom:2px solid #e2e8f0;">Cliente</th>
        <th style="text-align:left;padding:8px 10px;font-size:11px;color:#475569;font-weight:700;border-bottom:2px solid #e2e8f0;">Periodo</th>
        <th style="text-align:center;padding:8px 10px;font-size:11px;color:#475569;font-weight:700;border-bottom:2px solid #e2e8f0;">Operatori</th>
      </tr></thead><tbody>
      ${rows.map((r,i) => `<tr style="background:${i%2?'#f8fafc':'#fff'};">
        <td style="padding:7px 10px;font-weight:600;color:#1e293b;">${esc(r.nome)}</td>
        <td style="padding:7px 10px;color:#475569;">${esc(r.cliente)}</td>
        <td style="padding:7px 10px;color:#64748b;">${esc(r.periodo)}</td>
        <td style="padding:7px 10px;text-align:center;font-weight:700;color:var(--accent-dark);">${r.nOp}</td>
      </tr>`).join('')}
      </tbody></table>`;
  }

  /* ── COMMESSE IN PARTENZA (PIPELINE) ─────────────── */
  else if (type === 'pipeline') {
    title = '🚀 Commesse in partenza';
    headerBg = 'var(--accent-dark)';
    const sorted = [...state.pipeline].sort((a,b) => new Date(a.inizio||'9999-01-01') - new Date(b.inizio||'9999-01-01'));
    bodyHtml = `<div style="font-size:12px;color:#64748b;margin-bottom:12px;">${sorted.length} commesse in pipeline</div>
    <table style="width:100%;border-collapse:collapse;font-size:13px;">
      <thead><tr style="background:#f0fdf4;">
        <th style="text-align:left;padding:8px 10px;font-size:11px;color:#475569;font-weight:700;border-bottom:2px solid #e2e8f0;">Cliente / Progetto</th>
        <th style="text-align:left;padding:8px 10px;font-size:11px;color:#475569;font-weight:700;border-bottom:2px solid #e2e8f0;">Inizio</th>
        <th style="text-align:center;padding:8px 10px;font-size:11px;color:#475569;font-weight:700;border-bottom:2px solid #e2e8f0;">Risorse</th>
        <th style="text-align:left;padding:8px 10px;font-size:11px;color:#475569;font-weight:700;border-bottom:2px solid #e2e8f0;">Skills</th>
      </tr></thead><tbody>
      ${sorted.map((p,i) => {
        const assegnate = state.assegnazioni.filter(a => a.commessa_id === p.id).length;
        const gap = Math.max(0, (p.risorse_necessarie||0) - assegnate);
        const gapBadge = gap > 0
          ? `<span style="background:#fee2e2;color:#dc2626;padding:1px 6px;border-radius:9999px;font-size:10px;font-weight:700;margin-left:4px;">gap ${gap}</span>` : '';
        return `<tr style="background:${i%2?'#f8fafc':'#fff'};">
          <td style="padding:7px 10px;">
            <div style="font-weight:600;color:#1e293b;">${esc(p.progetto||'')}</div>
            <div style="font-size:11px;color:#64748b;">${esc(p.cliente||'')}</div>
          </td>
          <td style="padding:7px 10px;color:#475569;white-space:nowrap;">${p.inizio ? fmtDate(p.inizio) : '—'}</td>
          <td style="padding:7px 10px;text-align:center;font-weight:700;">
            <span style="color:var(--accent-dark);">${assegnate}</span><span style="color:#94a3b8;">/${p.risorse_necessarie||0}</span>${gapBadge}
          </td>
          <td style="padding:7px 10px;">${(p.skills||[]).map(skillBadge).join(' ')}</td>
        </tr>`;
      }).join('')}
      </tbody></table>`;
  }

  /* ── OPERATORI ───────────────────────────────────── */
  else if (type === 'operatori') {
    title = '👷 Operatori';
    headerBg = '#4f46e5';
    const ops = getOperatoriAttivi().map(op => ({ op, sat: operatoreSatPeriodo(op, mesi3) }))
                               .sort((a,b) => b.sat - a.sat);
    bodyHtml = `<div style="font-size:12px;color:#64748b;margin-bottom:12px;">${ops.length} operatori · mesi ${mesi3.map(m=>MESI[m]).join(', ')}</div>
    <table style="width:100%;border-collapse:collapse;font-size:13px;">
      <thead><tr style="background:#f5f3ff;">
        <th style="text-align:left;padding:8px 10px;font-size:11px;color:#475569;font-weight:700;border-bottom:2px solid #e2e8f0;">Operatore</th>
        <th style="text-align:left;padding:8px 10px;font-size:11px;color:#475569;font-weight:700;border-bottom:2px solid #e2e8f0;">Skills</th>
        <th style="text-align:left;padding:8px 10px;font-size:11px;color:#475569;font-weight:700;border-bottom:2px solid #e2e8f0;">Saturazione 3 mesi</th>
      </tr></thead><tbody>
      ${ops.map(({op,sat},i) => `<tr style="background:${i%2?'#f8fafc':'#fff'};">
        <td style="padding:7px 10px;font-weight:600;color:#1e293b;">${esc(op.nome_esteso||op.nome_breve||op.nome||'')}</td>
        <td style="padding:7px 10px;">${(op.skills||[]).map(skillBadge).join(' ')}</td>
        <td style="padding:7px 10px;">${satBar(sat)}</td>
      </tr>`).join('')}
      </tbody></table>`;
  }

  /* ── SATURAZIONE 3 MESI ─────────────────────────── */
  else if (type === 'saturazione') {
    title = '📊 Saturazione 3 mesi';
    headerBg = '#d97706';
    // Per mese
    const perMese = mesi3.map(m => {
      let tot2 = 0, cnt = 0;
      getOperatoriAttivi().forEach(op => { const s = operatoreSatPeriodo(op,[m]); if(s>0){tot2+=s;cnt++;} });
      return { mese: m, sat: cnt>0?tot2/cnt:0 };
    });
    const mesiHtml = perMese.map(({mese,sat}) => {
      const pct = Math.round(sat*100);
      const col = sat<=0.80?'#10b981':sat<=0.95?'#f59e0b':sat<=1.05?'#f97316':'#ef4444';
      return `<div style="flex:1;text-align:center;padding:14px 10px;background:#f8fafc;border-radius:8px;border:1px solid #e2e8f0;">
        <div style="font-size:11px;color:#64748b;font-weight:600;margin-bottom:6px;">${MESI_LONG[mese]}</div>
        <div style="font-size:28px;font-weight:800;color:${col};">${pct}%</div>
        <div style="height:4px;background:#e2e8f0;border-radius:2px;margin-top:8px;overflow:hidden;">
          <div style="height:100%;width:${Math.min(100,pct)}%;background:${col};border-radius:2px;"></div>
        </div>
      </div>`;
    }).join('');
    // Per operatore
    const opsSat = getOperatoriAttivi().map(op => ({ op, sat: operatoreSatPeriodo(op,mesi3) })).sort((a,b)=>b.sat-a.sat);
    const sopra  = opsSat.filter(x => x.sat > 0.95);
    const norma  = opsSat.filter(x => x.sat <= 0.95);
    const opRow  = ({op,sat},i,bg) => `<tr style="background:${bg};">
      <td style="padding:6px 10px;font-weight:600;color:#1e293b;">${esc(op.nome_esteso||op.nome_breve||op.nome||'')}</td>
      <td style="padding:6px 10px;">${satBar(sat)}</td>
    </tr>`;
    bodyHtml = `<div style="display:flex;gap:10px;margin-bottom:20px;">${mesiHtml}</div>
    ${sopra.length>0?`<div style="font-weight:700;color:#dc2626;font-size:12px;margin-bottom:6px;">⚠ Sopra soglia &gt;95% (${sopra.length})</div>
    <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:16px;">
      <tbody>${sopra.map((x,i)=>opRow(x,i,i%2?'#fff7ed':'#fff')).join('')}</tbody></table>`:``}
    <div style="font-weight:700;color:#16a34a;font-size:12px;margin-bottom:6px;">✅ Nella norma ≤95% (${norma.length})</div>
    <table style="width:100%;border-collapse:collapse;font-size:13px;">
      <tbody>${norma.map((x,i)=>opRow(x,i,i%2?'#f0fdf4':'#fff')).join('')}</tbody></table>`;
  }

  /* ── GAP RISORSE ─────────────────────────────────── */
  else if (type === 'gap') {
    title = '⚠️ Gap risorse';
    headerBg = '#dc2626';
    const today2 = new Date();
    const righe = state.pipeline.map(p => {
      const assegnate = state.assegnazioni.filter(a => a.commessa_id === p.id).length;
      const gap = Math.max(0, (p.risorse_necessarie||0) - assegnate);
      return { p, assegnate, gap };
    }).sort((a,b) => b.gap - a.gap);
    // Skill aggregato
    const skillCount = {};
    righe.filter(r => r.gap > 0).forEach(({ p, gap }) => {
      (p.skills||[]).forEach(s => { skillCount[s] = (skillCount[s]||0) + gap; });
    });
    const skillSorted = Object.entries(skillCount).sort((a,b)=>b[1]-a[1]);
    const skillAggHtml = skillSorted.length > 0
      ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:20px;">
          ${skillSorted.map(([s,n]) => `<span style="background:#fee2e2;color:#dc2626;padding:3px 10px;border-radius:9999px;font-size:12px;font-weight:700;">${esc(s)} <span style="opacity:.7">×${n}</span></span>`).join('')}
        </div>`
      : `<div style="color:#16a34a;font-size:13px;margin-bottom:16px;">✅ Nessun gap di skill</div>`;
    bodyHtml = `<div style="font-size:12px;color:#64748b;margin-bottom:8px;">Fabbisogno non coperto per skill:</div>
    ${skillAggHtml}
    <div style="font-size:12px;color:#64748b;margin-bottom:8px;">Dettaglio per commessa:</div>
    <table style="width:100%;border-collapse:collapse;font-size:13px;">
      <thead><tr style="background:#fef2f2;">
        <th style="text-align:left;padding:8px 10px;font-size:11px;color:#475569;font-weight:700;border-bottom:2px solid #fecaca;">Commessa</th>
        <th style="text-align:center;padding:8px 10px;font-size:11px;color:#475569;font-weight:700;border-bottom:2px solid #fecaca;">Necessarie</th>
        <th style="text-align:center;padding:8px 10px;font-size:11px;color:#475569;font-weight:700;border-bottom:2px solid #fecaca;">Assegnate</th>
        <th style="text-align:center;padding:8px 10px;font-size:11px;color:#475569;font-weight:700;border-bottom:2px solid #fecaca;">Gap</th>
      </tr></thead><tbody>
      ${righe.map(({p,assegnate,gap},i) => `<tr style="background:${i%2?'#f8fafc':'#fff'};">
        <td style="padding:7px 10px;">
          <div style="font-weight:600;color:#1e293b;">${esc(p.progetto||'')}</div>
          <div style="font-size:11px;color:#64748b;">${esc(p.cliente||'')} · ${p.inizio?fmtDate(p.inizio):'—'}</div>
        </td>
        <td style="padding:7px 10px;text-align:center;color:#475569;">${p.risorse_necessarie||0}</td>
        <td style="padding:7px 10px;text-align:center;color:var(--accent-dark);font-weight:700;">${assegnate}</td>
        <td style="padding:7px 10px;text-align:center;font-weight:800;color:${gap>0?'#dc2626':'#16a34a'};">${gap>0?'+'+gap:'✓'}</td>
      </tr>`).join('')}
      </tbody></table>`;
  }

  /* ── ALERT CRITICI ───────────────────────────────── */
  else if (type === 'alert') {
    title = '🚨 Alert critici';
    headerBg = '#9f1239';
    const today3 = new Date();
    const alerts = [];
    state.pipeline.forEach(p => {
      const assegnate = state.assegnazioni.filter(a => a.commessa_id === p.id).length;
      const gap = Math.max(0, (p.risorse_necessarie||0) - assegnate);
      if (gap <= 0) return;
      const giorni = p.inizio ? (new Date(p.inizio) - today3) / 86400000 : 999;
      let motivo = '';
      if (giorni <= 60) {
        motivo = `⏰ Inizio tra ${Math.max(0,Math.round(giorni))} giorni (${p.inizio ? fmtDate(p.inizio) : '—'})`;
      } else {
        const haInterno = getOperatoriAttivi().some(op => (p.skills||[]).every(s => (op.skills||[]).includes(s)));
        if (!haInterno && (p.skills||[]).length > 0) {
          motivo = '🔴 Nessun operatore interno con le skill richieste';
        }
      }
      if (motivo) alerts.push({ p, gap, motivo, giorni });
    });
    alerts.sort((a,b) => a.giorni - b.giorni);
    if (alerts.length === 0) {
      bodyHtml = `<div style="text-align:center;padding:32px;color:#16a34a;font-size:14px;">✅ Nessun alert critico</div>`;
    } else {
      bodyHtml = `<div style="font-size:12px;color:#64748b;margin-bottom:12px;">${alerts.length} alert ${alerts.length===1?'critico':'critici'}</div>
      <div style="display:flex;flex-direction:column;gap:10px;">
      ${alerts.map(({p,gap,motivo}) => `
        <div style="border:1px solid #fecaca;border-radius:8px;padding:12px 14px;background:#fff5f5;">
          <div style="font-weight:700;color:#1e293b;font-size:13px;">${esc(p.progetto||'')}</div>
          <div style="font-size:11px;color:#64748b;margin-bottom:6px;">${esc(p.cliente||'')} · Inizio: ${p.inizio?fmtDate(p.inizio):'—'} · Gap: <strong style="color:#dc2626;">+${gap}</strong></div>
          <div style="font-size:12px;color:#b91c1c;font-weight:600;margin-bottom:6px;">${motivo}</div>
          <div style="display:flex;flex-wrap:wrap;gap:4px;">${(p.skills||[]).map(s => `<span style="background:#fee2e2;color:#dc2626;padding:1px 8px;border-radius:9999px;font-size:10px;font-weight:700;">${esc(s)}</span>`).join('')}</div>
        </div>`).join('')}
      </div>`;
    }
  }

  /* ── ATTESTATI SCADUTI/IN SCADENZA ────────────────── */
  else if (type === 'attestatiKpi') {
    title = '🎓 Attestati scaduti o in scadenza';
    headerBg = '#b45309';
    const scadenze = attScadenzeOperatori();
    const scaduti = scadenze.filter(s => s.stato === 'scaduto');
    const inScadenza = scadenze.filter(s => s.stato === 'scadenza');

    // raggruppa le voci per operatore, ordinando i gruppi alfabeticamente
    // (le voci dentro ogni gruppo restano ordinate per urgenza)
    const raggruppaPerOperatore = lista => {
      const gruppi = [];
      const byKey = new Map();
      lista.forEach(s => {
        const key = s.op.id || s.op.nome_esteso || s.op.nome;
        let g = byKey.get(key);
        if (!g) { g = { op: s.op, voci: [] }; byKey.set(key, g); gruppi.push(g); }
        g.voci.push(s);
      });
      gruppi.sort((a, b) => (a.op.nome_esteso||a.op.nome||'').localeCompare(b.op.nome_esteso||b.op.nome||'', 'it'));
      return gruppi;
    };

    const sezione = (lista, opts) => {
      if (!lista.length) return '';
      const gruppi = raggruppaPerOperatore(lista);
      return `<div style="margin-bottom:20px;">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;">
          <span style="font-size:12px;font-weight:800;color:${opts.color};text-transform:uppercase;letter-spacing:.04em;">${opts.label}</span>
          <span style="font-size:11px;font-weight:700;color:#fff;background:${opts.color};padding:1px 8px;border-radius:9999px;">${lista.length}</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${gruppi.map(g => `
            <div style="border:1px solid ${opts.border};border-radius:8px;background:${opts.bg};overflow:hidden;">
              <div style="padding:8px 12px;font-weight:700;color:#1e293b;font-size:13px;border-bottom:1px solid ${opts.border};">${esc(g.op.nome_esteso||g.op.nome||'')}</div>
              <div style="display:flex;flex-direction:column;">
                ${g.voci.map((s,i) => `
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:6px 12px;${i>0?`border-top:1px dashed ${opts.border};`:''}">
                    <span style="color:#334155;font-size:12px;">${esc(s.nome)}</span>
                    <span style="display:flex;align-items:center;gap:10px;flex-shrink:0;">
                      <span style="color:#94a3b8;font-size:11px;white-space:nowrap;">${fmtDate(s.scad)}</span>
                      <span style="font-weight:700;color:${opts.color};font-size:11px;white-space:nowrap;min-width:78px;text-align:right;">${s.stato==='scaduto' ? ('scaduto da '+Math.abs(s.giorni)+'gg') : ('tra '+s.giorni+'gg')}</span>
                    </span>
                  </div>`).join('')}
              </div>
            </div>`).join('')}
        </div>
      </div>`;
    };

    if (scadenze.length === 0) {
      bodyHtml = `<div style="text-align:center;padding:32px;color:#16a34a;font-size:14px;">✅ Nessun attestato scaduto o in scadenza</div>`;
    } else {
      bodyHtml = `<div style="font-size:12px;color:#64748b;margin-bottom:16px;">${scaduti.length} scaduti, ${inScadenza.length} in scadenza entro ${ATTESTATI_PREAVVISO_GG} giorni</div>
      ${sezione(scaduti, { label: '❌ Scaduti', color: '#dc2626', bg: '#fff5f5', border: '#fecaca' })}
      ${sezione(inScadenza, { label: '⚠️ In scadenza', color: '#c2410c', bg: '#fffbeb', border: '#fde68a' })}
      <div style="margin-top:6px;text-align:right;">
        <button onclick="closeModal(); dbVai('conformita', 'attestati');"
          style="font-size:12px;padding:6px 12px;background:#0f172a;color:#fff;border:none;border-radius:6px;cursor:pointer;">Apri sezione Attestati &amp; scadenze →</button>
      </div>`;
    }
  }

  /* ── CONTRATTI SCADUTI/IN SCADENZA (non segnati come Ex Collega) ── */
  else if (type === 'contrattiKpi') {
    title = '📅 Contratti scaduti o in scadenza';
    headerBg = '#b45309';
    const scadenze = contrattiScadenzaOperatori();
    const scaduti = scadenze.filter(s => s.stato === 'scaduto');
    const inScadenza = scadenze.filter(s => s.stato === 'scadenza');

    const rigaOperatore = (s, color) => `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px 12px;">
        <div>
          <div style="font-weight:700;color:#1e293b;font-size:13px;">${esc(s.op.nome_esteso || s.op.nome || '')}</div>
          <div style="font-size:11px;color:#64748b;">Fine rapporto: ${fmtDate(s.scad)} · <span style="font-weight:700;color:${color};">${s.stato === 'scaduto' ? ('scaduto da ' + Math.abs(s.giorni) + 'gg') : ('tra ' + s.giorni + 'gg')}</span></div>
        </div>
        <div style="display:flex;gap:6px;flex-shrink:0;">
          <button onclick="closeModal(); openOperatoreModal('${jsAttr(s.op.id)}')" style="font-size:11px;padding:5px 10px;background:#fff;color:#334155;border:1px solid #cbd5e1;border-radius:6px;cursor:pointer;white-space:nowrap;">✎ Modifica</button>
          <button onclick="closeModal(); openLicenziaModal('${jsAttr(s.op.id)}')" style="font-size:11px;padding:5px 10px;background:#fff;color:#b45309;border:1px solid #fde68a;border-radius:6px;cursor:pointer;white-space:nowrap;">🚪 Gestisci</button>
        </div>
      </div>`;

    const sezione = (lista, opts) => {
      if (!lista.length) return '';
      return `<div style="margin-bottom:20px;">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;">
          <span style="font-size:12px;font-weight:800;color:${opts.color};text-transform:uppercase;letter-spacing:.04em;">${opts.label}</span>
          <span style="font-size:11px;font-weight:700;color:#fff;background:${opts.color};padding:1px 8px;border-radius:9999px;">${lista.length}</span>
        </div>
        <div style="border:1px solid ${opts.border};border-radius:8px;background:${opts.bg};overflow:hidden;">
          ${lista.map((s, i) => (i > 0 ? `<div style="border-top:1px solid ${opts.border};"></div>` : '') + rigaOperatore(s, opts.color)).join('')}
        </div>
      </div>`;
    };

    if (scadenze.length === 0) {
      bodyHtml = `<div style="text-align:center;padding:32px;color:#16a34a;font-size:14px;">✅ Nessun contratto a termine scaduto o in scadenza</div>`;
    } else {
      bodyHtml = `<div style="font-size:12px;color:#64748b;margin-bottom:16px;">${scaduti.length} scaduti, ${inScadenza.length} in scadenza entro ${CONTRATTI_PREAVVISO_GG} giorni — non ancora segnati come Ex Collega</div>
      ${sezione(scaduti, { label: '❌ Scaduti', color: '#dc2626', bg: '#fff5f5', border: '#fecaca' })}
      ${sezione(inScadenza, { label: '⚠️ In scadenza', color: '#c2410c', bg: '#fffbeb', border: '#fde68a' })}`;
    }
  }

  root.innerHTML = `<div class="modal-backdrop">
    <div style="background:#fff;border-radius:var(--radius-lg);box-shadow:var(--shadow-lg);width:100%;max-width:760px;margin:2rem auto;display:flex;flex-direction:column;max-height:85vh;">
      <div style="background:${headerBg};border-radius:var(--radius-lg) var(--radius-lg) 0 0;padding:14px 18px;display:flex;justify-content:space-between;align-items:center;flex-shrink:0;">
        <span style="font-weight:800;color:#fff;font-size:15px;font-family:var(--font-display);">${title}</span>
        <button onclick="closeModal()" style="color:rgba(255,255,255,.8);font-size:22px;font-weight:700;line-height:1;background:none;border:none;cursor:pointer;" onmouseover="this.style.color='#fff'" onmouseout="this.style.color='rgba(255,255,255,.8)'">✕</button>
      </div>
      <div style="overflow-y:auto;padding:18px 20px;flex:1;">${bodyHtml}</div>
    </div>
  </div>`;
}

/* ===================== CHART SATURAZIONE ===================== */


