/* ==================== CONTROLLO PRODUZIONE ==================== */
let _cpData = {}; // chiave: "commessa|||squadra|||operatore|||giorno" → { ore_jira, ore_report, km_cad, note }

/* ----- Colorazione celle Griglia settimanale: SOLO se cella verificata ----- */
function pwCellaVerificata(commessa, squadra, operatore, giornoIdx) {
  const k = `${commessa}|||${squadra}|||${operatore}|||${giornoIdx}`;
  const r = _cpData[k];
  if (!r) return false;
  return r.verificato === true;
}

function pwApplyProduzioneColors() {
  const grid = document.getElementById('pw-grid');
  if (!grid) return;
  const data = pwGetWeekData();
  grid.querySelectorAll('.pw-day-cell[data-cidx]').forEach(cell => {
    if (cell.classList.contains('in-ferie')) return; // priorità visiva alla ferie
    const cidx = parseInt(cell.dataset.cidx, 10);
    const sidx = parseInt(cell.dataset.sidx, 10);
    const oidx = parseInt(cell.dataset.oidx, 10);
    const day  = parseInt(cell.dataset.day, 10);
    const bc = data[cidx];
    const sq = bc && bc.squadre && bc.squadre[sidx];
    const op = sq && sq.operatori && sq.operatori[oidx];
    const has = (op && op.nome) ? pwCellaVerificata(bc.commessa, sq.nome, op.nome, day) : false;
    cell.classList.toggle('produzione-ok', has);
  });
}

async function pwSyncCpDataForGrid() {
  if (!_sbClient || !_sbUser) { pwApplyProduzioneColors(); return; }
  try {
    const data = await cpwLeggiSettimana(pwAnno, pwWeek);
    _cpData = {};
    (data || []).forEach(r => {
      const k = `${r.commessa}|||${r.squadra}|||${r.operatore}|||${r.giorno}`;
      _cpData[k] = cpRowToCell(r);
    });
  } catch(e) {
    console.error('pwSyncCpDataForGrid error:', e);
  }
  pwApplyProduzioneColors();
}
/* Commesse/squadre collassate, separate per settimana. Le chiavi sono posizioni (indice del
   blocco commessa, "cidx-sidx" / "blIdx-sqIdx"), che in un'altra week indicano un'altra
   commessa: con un solo Set per tutte le week, chiudere la 5ª commessa di una week chiudeva
   la 5ª di tutte. area: 'pw' (Griglia) | 'cp' (Controllo produzione). */
const _collapseByWeek = {};
function _collapseSets(area) {
  const k = area + '|' + pwAnno + '-' + pwWeek;
  return _collapseByWeek[k] || (_collapseByWeek[k] = { comm: new Set(), sq: new Set() });
}
let _cpLoading = false;
let _cpLoadAncora = null; // opts di una richiesta arrivata durante una lettura in corso

/* Etichetta "🏖 2h" accanto all'operatore quando quel giorno ha un permesso di poche ore
   (la riga resta in Controllo Produzione, vedi pwFerieTipoGiornata). Vuota altrimenti. */
function cpPermessoTag(nome, g) {
  const ore = pwFerieOreGiorno(nome, g);
  if (!(ore > 0) || pwFerieTipoGiornata(nome, g)) return '';
  const dett = ((pwFerieDettagli[pwAnno] || {})[pwWeek] || {})[nome] || {};
  const tip = 'Assenza parziale: ' + (dett[g] || []).map(d => (d.descrizione || '—') + (d.ore ? ' (' + d.ore + 'h)' : '')).join(' · ');
  return '<span title="' + esc(tip) + '" style="margin-left:4px;padding:0 4px;border-radius:4px;font-size:10px;background:#fef3c7;color:#b45309;white-space:nowrap;">🏖 ' + esc(String(ore)) + 'h</span>';
}

// Somma i valori di una mappa {ticket: km}. Ritorna null se vuota.
function cpSumKm(map) {
  if (!map || typeof map !== 'object') return null;
  const vals = Object.values(map).map(Number).filter(v => isFinite(v));
  if (vals.length === 0) return null;
  return Math.round(vals.reduce((a, b) => a + b, 0) * 1000) / 1000;
}

// Converte una data "DD/MM" nella settimana corrente in ISO YYYY-MM-DD.
function cpDataISO(dataGiorno) {
  try {
    const [dd, mm] = String(dataGiorno).split('/');
    return `${pwAnno}-${mm.padStart(2,'0')}-${dd.padStart(2,'0')}`;
  } catch (_) { return null; }
}

// Costruisce l'oggetto cella (_cpData) da una riga Supabase, con migrazione lazy
// dal vecchio modello (km_cad/km_jira_last) alla mappa per-ticket quando la cella
// ha un solo ticket e non ha ancora dati per-ticket.
function cpRowToCell(r) {
  const cell = {
    ore_jira: r.ore_jira, ore_report: r.ore_report, km_cad: r.km_cad,
    note: r.note, jira_tickets: r.jira_tickets, verificato: r.verificato,
    km_jira_uploaded: r.km_jira_uploaded === true,
    km_jira_last: (r.km_jira_last == null ? null : Number(r.km_jira_last)),
    km_by_ticket: (r.km_by_ticket && typeof r.km_by_ticket === 'object') ? { ...r.km_by_ticket } : {},
    km_last_by_ticket: (r.km_last_by_ticket && typeof r.km_last_by_ticket === 'object') ? { ...r.km_last_by_ticket } : {},
    km_meta_by_ticket: (r.km_meta_by_ticket && typeof r.km_meta_by_ticket === 'object') ? JSON.parse(JSON.stringify(r.km_meta_by_ticket)) : {},
  };
  const tks = Array.isArray(cell.jira_tickets) ? cell.jira_tickets : [];
  if (Object.keys(cell.km_by_ticket).length === 0 && cell.km_cad != null && tks.length === 1 && tks[0] && tks[0].key) {
    cell.km_by_ticket = { [tks[0].key]: Number(cell.km_cad) };
    if (cell.km_jira_last != null) cell.km_last_by_ticket = { [tks[0].key]: Number(cell.km_jira_last) };
  }
  // Righe salvate prima della v18.224.0, senza provenienza: con "Ore Report Prod." compilate il
  // report è stato caricato e il Km/Cad viene da lì; altrimenti è il valore letto da Jira.
  Object.keys(cell.km_by_ticket).forEach(key => {
    const m = cell.km_meta_by_ticket[key] || (cell.km_meta_by_ticket[key] = {});
    if (!m.fonte) m.fonte = cell.ore_report != null ? 'report' : 'jira';
  });
  return cell;
}

// Costruisce il record da upsertare a partire dallo stato corrente di _cpData[k].
function cpBuildRecord(commessa, squadra, operatore, giorno, dataISO, cantiere, attivita) {
  const k = `${commessa}|||${squadra}|||${operatore}|||${giorno}`;
  return cpBuildRecordDa(_cpData[k] || {}, pwAnno, pwWeek, commessa, squadra, operatore, giorno, dataISO, cantiere, attivita);
}

// Come cpBuildRecord, ma da una cella e una settimana esplicite: serve a chi lavora in
// asincrono (Sincronizza da Jira) e non deve seguire l'utente se intanto cambia settimana.
function cpBuildRecordDa(cell, anno, week, commessa, squadra, operatore, giorno, dataISO, cantiere, attivita) {
  const byTicket = (cell.km_by_ticket && typeof cell.km_by_ticket === 'object') ? cell.km_by_ticket : {};
  const lastByTicket = (cell.km_last_by_ticket && typeof cell.km_last_by_ticket === 'object') ? cell.km_last_by_ticket : {};
  const kmSum = cpSumKm(byTicket);
  const lastSum = cpSumKm(lastByTicket);
  return {
    anno, week, commessa, squadra, operatore, giorno,
    data_giorno: dataISO || null,
    cantiere: cantiere || null, attivita: attivita || null,
    ore_jira: cell.ore_jira ?? null,
    jira_tickets: cell.jira_tickets ?? null,
    ore_report: cell.ore_report ?? null,
    km_cad: kmSum,                       // specchio derivato (somma per-ticket) per compatibilità
    km_jira_last: lastSum,               // idem
    km_jira_uploaded: lastSum != null,
    km_by_ticket: byTicket,
    km_last_by_ticket: lastByTicket,
    km_meta_by_ticket: (cell.km_meta_by_ticket && typeof cell.km_meta_by_ticket === 'object') ? cell.km_meta_by_ticket : {},
    note: cell.note ?? null,
    verificato: cell.verificato === true,
    updated_at: new Date().toISOString(),
    updated_by: _sbUser?.email || null,
  };
}

// opts.silenzioso (ricarica dopo un sync di un collega, pwRidisegnaDopoSync): la tabella
// resta visibile durante la lettura e lo scroll interno resta dov'era.
async function pwControlloLoad(opts) {
  const silenzioso = !!(opts && opts.silenzioso);
  const container = document.getElementById('cp-table-container');
  const status    = document.getElementById('cp-status');
  if (!container) return;
  // Una richiesta arrivata durante la lettura (tipicamente un cambio settimana) non si scarta
  // più: si rifà la lettura alla fine. Prima veniva ignorata e la tabella della nuova
  // settimana mostrava Ore Jira/MySond lette per la settimana precedente.
  if (_cpLoading) {
    _cpLoadAncora = (_cpLoadAncora && !_cpLoadAncora.silenzioso) ? _cpLoadAncora : (opts || {});
    return;
  }
  _cpLoading = true;
  _cpLoadAncora = null;
  const anno = pwAnno, week = pwWeek;

  if (!silenzioso) {
    container.innerHTML = '<div class="text-center text-slate-400 py-10 text-sm">⏳ Caricamento dati...</div>';
    if (status) status.textContent = '';
  }

  try {
    if (_sbClient && _sbUser) {
      const data = await cpwLeggiSettimana(anno, week, !!(opts && opts.completa));
      _cpData = {};
      (data || []).forEach(r => {
        const k = `${r.commessa}|||${r.squadra}|||${r.operatore}|||${r.giorno}`;
        _cpData[k] = cpRowToCell(r);
      });
      await cpMysondLoad(anno, week);
      await cpCampoProdLoad();
      if (status) status.textContent = `${(data||[]).length} record caricati`;
    } else {
      _cpData = {};
      _cpMysond = {};
      if (status) status.textContent = 'Modalità offline — i dati non verranno salvati';
    }
  } catch(e) {
    console.error('pwControlloLoad error:', e);
    if (status) status.textContent = '⚠ Errore caricamento';
  }

  _cpLoading = false;
  if (_cpLoadAncora || anno !== pwAnno || week !== pwWeek) {
    const prossima = _cpLoadAncora || opts;
    _cpLoadAncora = null;
    return pwControlloLoad(prossima);
  }
  // Il campo in cui si scriveva durante la lettura verrebbe ricreato: si aspetta il blur.
  if (silenzioso && container.contains(document.activeElement) && document.activeElement.matches('input, textarea, select')) {
    pwRidisegnaDopoSync();
    return;
  }
  const scrollPrima = container.scrollTop;
  pwControlloRender();
  if (silenzioso) container.scrollTop = scrollPrima;
}

function pwControlloRender() {
  const container = document.getElementById('cp-table-container');
  if (!container) return;
  const data    = pwGetWeekData();
  const monday  = isoWeekToMonday(pwAnno, pwWeek);
  const DAY_NAMES = ['Lun','Mar','Mer','Gio','Ven','Sab'];

  const dates = [], dateISOs = [];
  for (let i = 0; i < 6; i++) {
    const d = new Date(monday);
    d.setUTCDate(monday.getUTCDate() + i);
    dates.push(`${String(d.getUTCDate()).padStart(2,'0')}/${String(d.getUTCMonth()+1).padStart(2,'0')}`);
    dateISOs.push(d.toISOString().slice(0, 10));
  }

  // Struttura raggruppata: commessa → squadra → giorno → operatori
  const blocks = [];
  data.forEach((bc, cIdx) => {
    if (!bc.commessa) return;
    const sqList = [];
    (bc.squadre || []).forEach((sq, sIdx) => {
      const sqNome = sq.nome || 'Squadra';
      const giorni = [];
      for (let g = 0; g < 6; g++) {
        const ops = [];
        (sq.operatori || []).forEach((op, oIdx) => {
          if (!op.nome || !op.nome.trim()) return;
          const opG = op.giorni && op.giorni[g] ? op.giorni[g] : {};
          const cantieri = pwCellCantieri(opG);
          if (cantieri.length === 0) return;
          if (pwFerieTipoGiornata(op.nome, g)) return; // un permesso di poche ore non toglie la riga
          ops.push({ nome: op.nome, cantiere: cantieri.join(', '), cantieri, voci: pwCellVoci(opG), attivita: opG.attivita || '', cIdx, sIdx, oIdx });
        });
        if (ops.length > 0) giorni.push({ giornoIdx: g, ops });
      }
      if (giorni.length > 0) sqList.push({ nome: sqNome, giorni });
    });
    if (sqList.length > 0) blocks.push({ commessa: bc.commessa, squadre: sqList });
  });

  if (blocks.length === 0) {
    container.innerHTML = '<div class="text-center text-slate-400 py-10 text-sm">Nessun operatore pianificato questa settimana.</div>';
    cpaOnControlloRender();
    cpTlOnControlloRender();
    chsAggiorna();
    return;
  }

  const esc   = v => (v||'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
  const jsesc = v => (v||'').replace(/\\/g,'\\\\').replace(/'/g,"\\'");
  // Colonna «Q.Dato» (produzione-qualita-dato.js): solo se una commessa della settimana ha una
  // board della Programmazione con la colonna «Qualità Dato Fornito».
  const qd = cpQdServe(blocks.map(b => b.commessa));
  const nCol = qd ? 19 : 18;

  let html = `<table class="cp-table">
    <thead><tr>
      <th style="max-width:80px">Commessa</th><th style="max-width:70px">Squadra</th><th style="max-width:90px">Operatore</th>
      <th>Giorno</th><th>Data</th><th style="max-width:80px">Cantiere</th><th style="max-width:80px">Attività</th>
      <th style="text-align:center;min-width:70px;max-width:96px" title="Stato Jira dei sottotask della riga, nello stesso ordine della colonna Ticket (aggiornato ogni 30 secondi e a ogni Sincronizza da Jira)">Stato</th>
      <th style="text-align:center;min-width:44px;max-width:56px" title="Meteo osservato nel giorno sul cantiere (passa il mouse per il dettaglio)">Meteo</th>
      <th style="text-align:center;max-width:50px">Ore Jira</th><th style="text-align:center;max-width:56px" title="Totale ore inserite in MySond dall'operatore nel giorno (📥 Carica MySond). In ambra se diverso dalle Ore Jira; clicca per il dettaglio">MySond</th><th style="min-width:66px;max-width:66px">Ticket</th><th style="min-width:80px;max-width:80px">Epic</th><th style="max-width:60px">Ore Report Prod.</th>
      <th style="min-width:40px;text-align:center">Δ Ore</th>
      <th style="max-width:60px">Km / Cad</th><th style="text-align:center;min-width:60px" title="Stato del Km/Cad di ogni ticket rispetto a Jira (Actual Production): ✓ allineato · ↻ cambiato dopo l'ultimo invio · ⬆ mai inviato. Si invia con 🔄 Sincronizza">Su Jira</th>${qd ? '<th class="cp-qd" style="min-width:70px;max-width:110px" data-help-key="cp-qdato" title="Qualità Dato Fornito dalla Programmazione (board SINFI WALKOUT), per l\'elemento collegato al cantiere/attività della riga. Click destro per la guida">Q.Dato</th>' : ''}<th style="max-width:90px">Note</th>
    </tr></thead><tbody>`;

  let ri = 0;
  const ctxTk = cpCtxTicketCommessa();

  blocks.forEach((bl, blIdx) => {
    html += `<tr class="cp-tr-commessa" data-comm-idx="${blIdx}"><td colspan="${nCol}"><span class="cp-carr" style="cursor:pointer;user-select:none;margin-right:5px;font-size:11px;display:inline-block;width:10px;text-align:center;" onclick="cpToggleComm(${blIdx})">▼</span>📁 ${esc(bl.commessa)}${cpCampoSelectHtml(bl.commessa)}${cpBrdAggBtnHtml(bl.commessa)}</td></tr>`;
    bl.squadre.forEach((sq, sqIdx) => {
      const sqKey = blIdx + '-' + sqIdx;
      html += `<tr class="cp-tr-squadra" data-comm-idx="${blIdx}" data-sq-idx="${sqKey}"><td colspan="${nCol}">&nbsp;&nbsp;&nbsp;<span class="cp-sarr" style="cursor:pointer;user-select:none;margin-right:5px;font-size:11px;display:inline-block;width:10px;text-align:center;" onclick="cpToggleSq('${jsAttr(sqKey)}')">▼</span><span class="cp-sq-nome" title="${esc(sq.nome)}">👥 ${esc(sq.nome)}</span><span class="cp-sq-ops-col">${cpSqOperatoriHtml(sq)}</span><span class="cp-sq-b cp-sq-b1"><button class="no-print pw-write-action btn-jira" style="font-size:11px;font-weight:600;border-radius:5px;padding:2px 8px;cursor:pointer;" onclick="event.stopPropagation();pwControlloSyncJira('${jsesc(bl.commessa)}','${jsesc(sq.nome)}',this)">🔄 Sincronizza squadra</button></span><span class="cp-sq-b cp-sq-b2"><button class="no-print pw-write-action cp-sq-sec" style="font-size:11px;font-weight:600;padding:2px 8px;cursor:pointer;" data-help-key="cp-carica-report" title="Click destro per la guida" onclick="event.stopPropagation();cpCaricaReportSquadra('${jsesc(bl.commessa)}','${jsesc(sq.nome)}')">📄 Carica Report</button></span><span class="cp-sq-b cp-sq-b3">${cpBrdBtnHtml(bl.commessa, sq.nome)}</span><span class="cp-kmj-sum no-print" data-sq-idx="${sqKey}" onclick="event.stopPropagation();cpKmJiraVaiPrimo('${jsAttr(sqKey)}')"></span></td></tr>`;
      sq.giorni.forEach((gBlock, gIdx) => {
        const g   = gBlock.giornoIdx;
        const sep = gIdx > 0 ? ' cp-day-sep' : '';
        html += `<tr class="cp-tr-day${sep}" data-comm-idx="${blIdx}" data-sq-idx="${sqKey}" data-giorno="${g}" data-lbl="${DAY_NAMES[g]} ${dates[g]}"><td colspan="${nCol}">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;📅 ${DAY_NAMES[g]} ${dates[g]}${cpCwBtnHtml(bl.commessa, sq.nome, g, gBlock.ops.length, dateISOs[g])}</td></tr>`;

        gBlock.ops.forEach(op => {
          const k     = `${bl.commessa}|||${sq.nome}|||${op.nome}|||${g}`;
          const saved = _cpData[k] || {};
          const jVal  = saved.ore_jira   != null ? saved.ore_jira   : '';
          const rVal  = saved.ore_report != null ? saved.ore_report : '';
          const kVal  = saved.km_cad     != null ? saved.km_cad     : '';
          const nVal  = saved.note || '';
          // Solo i ticket di questa commessa; quelli di un'altra commessa (stesso giorno) in grigio in fondo.
          const tkSep = cpTicketsRiga(saved.jira_tickets, bl.commessa, op.nome, g, ctxTk);
          const tickets = tkSep.propri, altriTk = tkSep.altri;
          const byTicket     = (saved.km_by_ticket      && typeof saved.km_by_ticket      === 'object') ? saved.km_by_ticket      : {};
          const lastByTicket = (saved.km_last_by_ticket && typeof saved.km_last_by_ticket === 'object') ? saved.km_last_by_ticket : {};
          const altriHtml = altriTk.map(a => `<a href="${esc(a.t.url||'')}" target="_blank" rel="noopener" title="${esc("Ticket di un'altra commessa: " + a.commessa + (a.t.hours != null ? ' — ' + a.t.hours + 'h' : '') + "\nSi controlla (Km/Cad, stato) sulla riga di quella commessa.")}" style="display:block;height:24px;line-height:24px;color:#94a3b8;text-decoration:none;font-size:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">↪ ${esc(a.t.key||'')}</a>`).join('');
          const ticketHtml = (tickets.length === 0 && altriTk.length === 0)
            ? '<span style="color:#cbd5e1">—</span>'
            : tickets.map(t => `<a href="${esc(t.url||'')}" target="_blank" rel="noopener" title="${esc(t.key||'')}${t.hours!=null?(' — '+t.hours+'h'):''}" style="display:block;height:24px;line-height:24px;color:#2563eb;text-decoration:none;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">• ${esc(t.key||'')}</a>`).join('') + altriHtml;
          // Epic distinti fra i ticket del giorno (dedup per key)
          const epicMap = {};
          tickets.forEach(t => { if (t.epic && t.epic.key) epicMap[t.epic.key] = t.epic; });
          const epicList = Object.values(epicMap);
          const epicHtml = epicList.length === 0
            ? '<span style="color:#cbd5e1">—</span>'
            : epicList.map(ep => `<a href="${esc(ep.url||'')}" target="_blank" rel="noopener" title="${esc(ep.name||ep.key||'')}" style="display:block;height:24px;line-height:24px;color:#7c3aed;text-decoration:none;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">🟣 ${esc(ep.name||ep.key||'')}</a>`).join('');
          // Km/Cad e "Su Jira" per singolo ticket, allineati verticalmente ai ticket
          const kmCellHtml = tickets.length === 0
            ? '<span style="color:#cbd5e1">—</span>'
            : tickets.map(t => {
                const kv = byTicket[t.key];
                return `<input class="cp-input cp-km-in pw-write-action" type="number" step="0.1" min="0" style="width:64px;height:22px;display:block;margin:1px 0;box-sizing:border-box;" value="${kv==null?'':esc(String(kv))}" title="${esc(t.key||'')}" data-cpk="${esc(k)}" data-tk="${esc(t.key||'')}" onblur="cpSaveKmTicket('${jsesc(bl.commessa)}','${jsesc(sq.nome)}','${jsesc(op.nome)}',${g},'${jsesc(dates[g])}','${jsesc(op.cantiere)}','${jsesc(op.attivita)}','${jsesc(t.key||'')}',this.value)">`;
              }).join('');
          // Il badge si compila in cpKmJiraRefreshDom (subito dopo il render e a ogni modifica del Km/Cad).
          const suJiraHtml = tickets.length === 0
            ? '<span style="color:#cbd5e1">—</span>'
            : tickets.map(t => {
                const wrote = lastByTicket[t.key] != null;
                const reloadBtn = wrote ? `<button type="button" class="no-print pw-write-action" title="Rileggi il valore attuale da Jira (sovrascrive il Km/Cad locale di questo ticket)" style="border:none;background:transparent;cursor:pointer;font-size:12px;line-height:1;padding:0;margin-left:3px;" onclick="cpRereadTicket(event,'${jsesc(bl.commessa)}','${jsesc(sq.nome)}','${jsesc(op.nome)}',${g},'${jsesc(dates[g])}','${jsesc(op.cantiere)}','${jsesc(op.attivita)}','${jsesc(t.key||'')}')">🔄</button>` : '';
                return `<div style="height:24px;display:flex;align-items:center;justify-content:center;"><button type="button" class="cp-kmj" data-cpk="${esc(k)}" data-tk="${esc(t.key||'')}" data-operatore="${esc(op.nome)}" onclick="cpJiraFlagTicketClick(event,'${jsesc(bl.commessa)}','${jsesc(sq.nome)}','${jsesc(op.nome)}',${g},'${jsesc(t.key||'')}')"></button>${reloadBtn}</div>`;
              }).join('');
          // Ore Jira: quelle di questa commessa (totale del giorno meno i ticket delle altre), col
          // totale sotto. Il colore della cella resta sul totale: dice se l'operatore ha registrato la giornata.
          const jRiga = cpOreJiraRiga(jVal, altriTk);
          const jDisplay = (jVal === '' || jVal == null)
            ? '<span style="color:#cbd5e1">—</span>'
            : esc(String(jRiga)) + (jRiga !== jVal
              ? '<div style="font-size:9px;font-weight:400;color:#64748b;line-height:1.1;white-space:nowrap">di ' + esc(String(jVal)) + ' nel giorno</div>'
              : '');

          const jNum = parseFloat(String(jRiga)), rNum = parseFloat(String(rVal));
          let deltaHtml;
          if (!isNaN(jNum) && !isNaN(rNum)) {
            const dv  = jNum - rNum;
            const col = dv >= 0 ? '#16a34a' : '#dc2626';
            deltaHtml = `<span style="font-weight:700;color:${col}">${dv >= 0 ? '+' : ''}${dv.toFixed(1)}</span>`;
          } else {
            deltaHtml = `<span style="color:#cbd5e1">—</span>`;
          }

          const statoKeys = cpStatoKeysRiga(data[op.cIdx], op, tickets, g);
          const ci = jsesc(bl.commessa), si = jsesc(sq.nome), oi = jsesc(op.nome);
          const ca = jsesc(op.cantiere), at = jsesc(op.attivita), dt = jsesc(dates[g]);

          html += `<tr data-comm-idx="${blIdx}" data-sq-idx="${sqKey}" data-operatore="${esc(op.nome)}" data-cantiere="${esc(op.cantiere)}" data-attivita="${esc(op.attivita || '')}" data-cpk="${esc(k)}" oncontextmenu="return cpTlDaRiga(event, this)">
      <td class="cp-wrap" title="${esc(bl.commessa)}">${esc(bl.commessa)}</td>
      <td class="cp-wrap" title="${esc(sq.nome)}">${esc(sq.nome)}</td>
      <td class="cp-wrap" title="${esc(op.nome)}"><button type="button" class="no-print cp-griglia-btn" title="Apri questo intervento nella Griglia settimanale" onclick="cpApriInGriglia(${op.cIdx},${op.sIdx},${op.oIdx},${g})">🗓️</button><strong>${esc(op.nome)}</strong>${isOperatoreLicenziato(op.nome) ? '<span class="op-ex-tag">ex</span>' : ''}${cpPermessoTag(op.nome, g)}</td>
      <td>${DAY_NAMES[g]}</td>
      <td>${dates[g]}</td>
      <td class="cp-wrap" style="color:#64748b" title="${esc(op.cantiere)}">${esc(op.cantiere)}</td>
      <td class="cp-wrap" style="color:#64748b" title="${esc(op.attivita)}">${esc(op.attivita)}</td>
      <td class="cp-stato" data-keys="${esc(JSON.stringify(statoKeys))}" data-date="${dateISOs[g]}" style="vertical-align:top;padding-top:4px;text-align:center">${cpStatoCellHtml(statoKeys, dateISOs[g])}</td>
      <td class="cp-meteo" data-cantieri="${esc(JSON.stringify(op.cantieri))}" data-date="${dateISOs[g]}" data-commessa="${esc(bl.commessa)}" data-squadra="${esc(sq.nome)}" style="text-align:center" onclick="cpMeteoApri(this)">${cpMeteoCellHtml(op.cantieri, dateISOs[g])}</td>
      <td class="cp-oj-cell" style="${cpOreJiraStyle(jVal, g)}" data-date="${dateISOs[g]}" data-giorno="${esc(DAY_NAMES[g] + ' ' + dates[g])}" onmouseenter="cpOreJiraShow(this)" onmouseleave="cpOreJiraHide()"><span id="cp-j-${ri}" data-jval="${esc(String(jRiga))}">${jDisplay}</span><div class="cp-oj-live-slot"></div></td>
      <td class="cp-mysond" style="text-align:center">${cpMysondCellHtml(op.nome, g, jVal, op.cantieri)}</td>
      <td style="vertical-align:top;padding-top:4px;">${ticketHtml}</td>
      <td style="vertical-align:top;padding-top:4px;">${epicHtml}</td>
      <td class="cp-td-edit"><input id="cp-r-${ri}" class="cp-input pw-write-action" type="number" step="0.5" min="0" max="24"
        value="${esc(String(rVal))}" oninput="cpDelta(${ri})"
        onblur="pwControlloSaveCell('${ci}','${si}','${oi}',${g},'${dt}','${ca}','${at}','ore_report',this.value)"></td>
      <td id="cp-d-${ri}" style="text-align:center">${deltaHtml}</td>
      <td class="cp-td-edit" style="vertical-align:top;padding-top:4px;">${kmCellHtml}</td>
      <td style="vertical-align:top;padding-top:4px;">${suJiraHtml}</td>${qd ? '<td class="cp-qd" data-commessa="' + esc(bl.commessa) + '" data-voci="' + esc(JSON.stringify(op.voci || [])) + '" style="vertical-align:top;padding-top:4px;">' + cpQdCellHtml(bl.commessa, op.voci) + '</td>' : ''}
      <td class="cp-td-edit"><input class="cp-input note pw-write-action" type="text"
        value="${esc(nVal)}"
        onblur="pwControlloSaveCell('${ci}','${si}','${oi}',${g},'${dt}','${ca}','${at}','note',this.value)"></td>
    </tr>`;
          ri++;
        });
      });
    });
  });

  html += '</tbody></table>';
  cpOreJiraHide();
  container.innerHTML = html;
  cpKmJiraRefreshDom();
  cpApplyCollapse();
  // Re-applica ricerca operatore/cantiere se attiva (il DOM è appena stato ricreato)
  if (_cpSearchTerm) cpSearchOp(_cpSearchTerm);
  cpaOnControlloRender();
  cpTlOnControlloRender();
  chsAggiorna();
  cpMeteoRefresh(blocks, dateISOs);
  cpStatoRefresh(false);
  cpStatoStartTimer();
}

/* ----- Colonna "Meteo": meteo OSSERVATO del giorno sul cantiere (storico, meteo-storico.js) -----
   Solo giorni già trascorsi: per oggi/futuro non esiste ancora un osservato, e la previsione
   resta in Griglia. Con più cantieri nella riga mostra il più piovoso; il dettaglio di ognuno
   è nel tooltip. */
function cpMeteoCellHtml(cantieri, dateISO) {
  const vuoto = (ttl, txt) => '<span style="color:#cbd5e1" title="' + esc(ttl) + '">' + (txt || '—') + '</span>';
  if (!cantieri || !cantieri.length) return vuoto('Nessun cantiere');
  if (!dateISO || dateISO >= meteoTodayISO()) return vuoto('Il meteo osservato è disponibile dal giorno successivo');
  const infos = cantieri.map(c => ({ c, info: pwMeteoInfoFor(c, dateISO) }));
  const ok = infos.filter(x => x.info);
  if (!ok.length) return vuoto(cantieri.map(c => c + ': ' + pwMeteoMissingReason(c, dateISO)).join('\n'), '…');
  const main = ok.reduce((a, b) => ((b.info.precip || 0) > (a.info.precip || 0) ? b : a));
  const mm = main.info.precip || 0;
  const ttl = infos.map(x => x.c + ': ' + (x.info
    ? msMeteoDescr(x.info.code) + ', ' + Math.round(x.info.tmin) + '°/' + Math.round(x.info.tmax) + '°' +
      (pwMeteoRainLabel(x.info) ? ', ' + pwMeteoRainLabel(x.info).replace('💧', '') + ' di pioggia' : '')
    : pwMeteoMissingReason(x.c, dateISO))).join('\n');
  const mmHtml = mm >= 1
    ? '<span style="font-size:10px;color:' + (mm >= 10 ? '#1d4ed8;font-weight:700' : '#2563eb') + ';margin-left:2px">' + Math.round(mm) + 'mm</span>'
    : '';
  return '<span title="' + esc('Meteo osservato\n' + ttl + '\n\nClic: dettaglio per fasce orarie e bollettino PC del giorno') + '" style="cursor:pointer;white-space:nowrap">' +
    pwMeteoIconFor(main.info.code) + mmHtml + '</span>';
}

/* Clic sulla cella Meteo: storico osservato di quel giorno sui cantieri della riga (meteo-storico.js). */
function cpMeteoApri(td) {
  if (!td || typeof msApriGiornoCantieri !== 'function') return;
  let cantieri = [];
  try { cantieri = JSON.parse(td.dataset.cantieri || '[]'); } catch (_) {}
  if (!cantieri.length || !td.dataset.date) return;
  msApriGiornoCantieri(cantieri, td.dataset.date, td.dataset.commessa || '', td.dataset.squadra || '');
}

/* Ridisegna solo le celle meteo, senza un render completo (non fa perdere il focus agli input). */
function cpApplyMeteoToDom() {
  document.querySelectorAll('.cp-table td.cp-meteo').forEach(td => {
    let cantieri = [];
    try { cantieri = JSON.parse(td.dataset.cantieri || '[]'); } catch (_) {}
    td.innerHTML = cpMeteoCellHtml(cantieri, td.dataset.date);
  });
}

/* Legge (e se manca recupera) lo storico dei giorni passati della settimana mostrata. Una
   volta per settimana per sessione: i render successivi (salvataggi, sync) leggono la memoria. */
const _cpMeteoCaricate = new Set();
async function cpMeteoRefresh(blocks, dateISOs) {
  const wk = pwAnno + '-' + pwWeek;
  if (_cpMeteoCaricate.has(wk) || typeof msEnsurePast !== 'function' || !msCanSync()) return;
  const oggi = meteoTodayISO();
  const pairs = [];
  blocks.forEach(bl => bl.squadre.forEach(sq => sq.giorni.forEach(gb => {
    if (dateISOs[gb.giornoIdx] >= oggi) return;
    gb.ops.forEach(op => op.cantieri.forEach(c => pairs.push({ cantiere: c, dateISO: dateISOs[gb.giornoIdx] })));
  })));
  if (!pairs.length) return;
  _cpMeteoCaricate.add(wk);
  try {
    if (typeof _geoCacheLoading !== 'undefined' && _geoCacheLoading) { try { await _geoCacheLoading; } catch (_) {} }
    await msLoadRange(dateISOs[0], dateISOs[5], { hourly: false });
    cpApplyMeteoToDom();
    if (await msRun(() => msEnsurePast(msPairsOf(pairs)))) cpApplyMeteoToDom();
  } catch (e) {
    _cpMeteoCaricate.delete(wk);
    console.warn('[controllo produzione] meteo osservato non disponibile', e);
  }
}

/* ----- Colonna "Stato": stato Jira dei sottotask della riga (Edge Function jira-task-status,
   campo "subtasks") -----
   Le chiavi sono quelle della colonna Ticket (worklog), nello stesso ordine così le righe si
   allineano; dopo, i sottotask creati dalla Griglia per le coppie cantiere+attività di QUEL
   giorno che non compaiono fra i worklog della riga (pwJiraSubtaskLookup: è l'unico legame certo
   cantiere→sottotask). Solo l'attività del giorno, e dalla v18.229.0 solo il sottotask di QUEL
   giorno (o il settimanale, per le settimane create prima): gli altri sottotask dello stesso
   operatore sullo stesso cantiere qui non c'entrano. Si aggiorna
   da solo ogni CP_STATO_POLL_MS mentre il tab è aperto e visibile, e a ogni "Sincronizza".
   Per i sottotask IN PROGRESS / IN PENDING si chiede anche "statoDa", l'ora dell'ultimo cambio di
   stato letta dal changelog Jira: il worklog lo crea un'automazione Jira solo all'uscita da IN
   PROGRESS, quindi fino ad allora è l'unica traccia di quando l'operatore ha iniziato. Da qui la
   quota "in corso" (non ancora registrata) nella colonna Ore Jira delle righe di oggi. */
const CP_STATO_POLL_MS = 30000;
const CP_STATO_CHUNK = 400;                 // la Edge Function accetta al massimo 500 chiavi
const _cpStatoTicket = {};                  // chiave → { key, summary, status, statusCategory, url, statoDa?, statoDaAutore? } | null (non trovato)
let _cpStatoBusy = false, _cpStatoPending = false, _cpStatoTimer = null;

/* ----- Ticket di un'altra commessa sulla riga (v18.270.0) -----
   jira-sync-worklogs restituisce TUTTI i worklog del giorno dell'operatore e la sync li salva su
   ogni sua riga di quel giorno: una squadra che lo stesso giorno lavora su due commesse avrebbe su
   entrambe le righe gli stessi ticket, ore ed Epic. jira_tickets salvato resta intero (Ore Jira
   come totale del giorno, MySond, infografica, Timeline e Avanzamento leggono il giorno completo);
   per Ticket/Epic/Stato/Km/Cad/Δ Ore la riga usa solo i ticket della propria commessa. Un ticket
   è "di un'altra commessa" solo se attribuito con certezza a una commessa diversa della dashboard,
   con la stessa regola della Timeline (_cpTlCommessaTicket: sottotask di Griglia, poi codice
   progetto Jira, codice condiviso → commessa pianificata quel giorno); un ticket non riconosciuto
   resta sulla riga, come prima. Il contesto si calcola una volta per render/sync. */
function cpCtxTicketCommessa() {
  const pian = {};
  pwGetWeekData().forEach(bc => {
    if (!bc || !bc.commessa) return;
    (bc.squadre || []).forEach(sq => (sq.operatori || []).forEach(op => {
      const n = (op.nome || '').trim();
      if (!n) return;
      for (let g = 0; g < 6; g++) {
        const opG = op.giorni && op.giorni[g];
        if (!opG || !pwCellCantieri(opG).length) continue;
        const a = pian[n + '|||' + g] || (pian[n + '|||' + g] = []);
        if (!a.includes(bc.commessa)) a.push(bc.commessa);
      }
    }));
  });
  return { indice: _cpaIndiceSottotask(), progetti: _cpTlProgetti(), pian };
}

/* { propri, altri: [{ t, commessa }] } dei ticket di una riga commessa/operatore/giorno. */
function cpTicketsRiga(tickets, commessa, operatore, giorno, ctx) {
  const propri = [], altri = [];
  (Array.isArray(tickets) ? tickets : []).forEach(t => {
    if (!t) return;
    if (!t.key || !ctx) { propri.push(t); return; }
    const x = { commesse: ctx.pian[String(operatore || '').trim() + '|||' + giorno] || [] };
    const r = _cpTlCommessaTicket(t, x, ctx);
    if (r.commessa && r.commessa !== commessa) altri.push({ t, commessa: r.commessa });
    else propri.push(t);
  });
  return { propri, altri };
}

/* Ore Jira della sola commessa della riga: totale salvato meno le ore dei ticket delle altre
   commesse. Se qualcuno di quei ticket non ha le ore (righe vecchie) resta il totale. */
function cpOreJiraRiga(jVal, altri) {
  if (jVal === '' || jVal == null || !altri || !altri.length) return jVal;
  const tot = Number(jVal);
  if (!isFinite(tot) || altri.some(a => a.t.hours == null || !isFinite(Number(a.t.hours)))) return jVal;
  const altre = altri.reduce((s, a) => s + Number(a.t.hours), 0);
  return Math.max(0, Math.round((tot - altre) * 100) / 100);
}

/* Solo i ticket della commessa della riga (per chi non ha bisogno degli altri). */
function cpTicketsPropri(tickets, commessa, operatore, giorno, ctx) {
  return cpTicketsRiga(tickets, commessa, operatore, giorno, ctx).propri;
}

function cpStatoKeysRiga(bc, op, tickets, giorno) {
  const keys = [];
  const add = (k, fonte) => { if (k && !keys.some(x => x.key === k)) keys.push({ key: k, fonte }); };
  (tickets || []).forEach(t => add(t.key, 'ticket'));
  (op.voci || []).forEach(v => {
    // Come in pwJiraSubtaskInit: un giorno senza attività è coperto dal sottotask
    // dell'attività che l'operatore ha su quel cantiere nel resto della week.
    const att = pwJiraAttivitaSottotask(bc, v.cantiere, op.nome, v.attivita);
    const e = pwJiraSubtaskEntry(bc, v.cantiere, op.nome, att, giorno);
    add(e && e.key, 'griglia');
  });
  return keys;
}

/* Stati del workflow Jira dei sottotask: TO DO → IN PROGRESS (lavorano) ⇄ IN PENDING (pausa) → DONE. */
function cpStatoInProgress(t) { return !!t && /^in\s*progress$/i.test(String(t.status || '').trim()); }
function cpStatoInPending(t) { return !!t && /pending/i.test(String(t.status || '')); }

/* Ora di Roma adesso: { data: 'YYYY-MM-DD', min } (stesso formato di _cpOjParti). */
function cpOraRoma() { return _cpOjParti(new Date().toISOString()); }

/* statoDa (formato Jira) → { data, min, oggi, testo }: testo "07:42" se è oggi, "gio 22/10 17:30" se prima. */
function cpStatoDaInfo(statoDa) {
  const p = _cpOjParti(statoDa), ora = cpOraRoma();
  if (!p || !ora) return null;
  const oggi = p.data === ora.data;
  let testo = _cpOjOra(p.min);
  if (!oggi) {
    const gs = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'][new Date(p.data + 'T12:00:00Z').getUTCDay()];
    testo = gs + ' ' + p.data.slice(8, 10) + '/' + p.data.slice(5, 7) + ' ' + testo;
  }
  return { data: p.data, min: p.min, oggi, testo };
}

/* Lavoro in corso di una riga di Controllo Produzione: solo se la riga è di oggi e ha sottotask in
   IN PROGRESS con l'ora della transizione. Più sottotask aperti insieme si contano una volta sola
   (tutti finiscono "adesso", quindi l'unione parte dal primo). inizio/fine in minuti dalla
   mezzanotte del giorno della riga: inizio è negativo se il ticket è aperto da un giorno prima. */
function cpLavoroInCorso(tr, dateISO) {
  const ora = cpOraRoma();
  if (!tr || !ora || ora.data !== dateISO) return null;
  const td = tr.querySelector('td.cp-stato');
  let keys = [];
  try { keys = JSON.parse((td && td.dataset.keys) || '[]'); } catch (_) {}
  const voci = [];
  keys.forEach(x => {
    const t = _cpStatoTicket[x.key];
    if (!cpStatoInProgress(t) || !t.statoDa) return;
    const info = cpStatoDaInfo(t.statoDa);
    if (!info) return;
    const off = Math.round((Date.parse(info.data + 'T00:00:00Z') - Date.parse(dateISO + 'T00:00:00Z')) / 60000);
    if (isNaN(off)) return;
    voci.push({ t, info, inizio: info.min + off });
  });
  if (!voci.length) return null;
  const inizio = Math.min(...voci.map(v => v.inizio));
  return { voci, inizio, fine: ora.min, minuti: Math.max(0, ora.min - inizio), vecchio: voci.some(v => !v.info.oggi) };
}

/* Quota "in corso" sotto le Ore Jira: arancione, ambra con ⚠ se il ticket è IN PROGRESS da un giorno
   prima (nessuno l'ha messo in pausa: alla prossima transizione l'automazione registrerebbe tutto). */
function cpOreJiraLiveHtml(lv) {
  if (!lv) return '';
  const da = lv.voci.map(v => v.t.key + ' IN PROGRESS ' + (v.info.oggi ? 'dalle ' : 'da ') + v.info.testo + (v.t.statoDaAutore ? ' (' + v.t.statoDaAutore + ')' : '')).join('\n');
  const ttl = 'Lavoro in corso, non ancora registrato su Jira: ' + _cpOjDurata(lv.minuti) + '\n' + da +
    '\nIl worklog lo crea l\'automazione Jira al passaggio a IN PENDING o DONE.' +
    (lv.vecchio ? '\n⚠ Il ticket è IN PROGRESS da un giorno precedente: probabilmente non è stato messo in pausa.' : '');
  return '<div class="cp-oj-live' + (lv.vecchio ? ' vecchio' : '') + '" title="' + esc(ttl) + '">' +
    (lv.vecchio ? '⚠' : '▶') + ' +' + (lv.minuti / 60).toFixed(1) + '</div>';
}

/* dateISO = giorno della riga. Il sottotask è uno per operatore/settimana, quindi le righe di più
   giorni ne mostrano lo stesso stato: l'orario "▶ 07:59" compare solo sulla riga del giorno della
   transizione e, se il ticket è IN PROGRESS da un giorno prima, anche su quella di oggi (con ⚠). */
function cpStatoCellHtml(keys, dateISO) {
  if (!keys || !keys.length) return '<span style="color:#cbd5e1" title="Nessun ticket né sottotask Jira">—</span>';
  return keys.map(x => {
    const fonte = x.fonte === 'griglia' ? 'Sottotask creato dalla Griglia per questo cantiere/attività (nessun worklog in questo giorno)' : 'Ticket del worklog';
    const t = _cpStatoTicket[x.key];
    let lbl, bg, ttl;
    if (t === undefined) {
      lbl = '…'; bg = '#cbd5e1'; ttl = x.key + '\nStato in caricamento';
    } else if (t === null) {
      lbl = 'n/d'; bg = '#cbd5e1'; ttl = x.key + '\nNon trovato su Jira (o non visibile)';
    } else {
      lbl = t.status || ML_STATUS_LABELS[t.statusCategory] || 'n/d';
      bg = ML_STATUS_COLORS[t.statusCategory] || '#94a3b8';
      ttl = x.key + (t.summary && t.summary !== x.key ? ' — ' + t.summary : '') + '\nStato: ' + lbl;
    }
    // Da quando è nello stato attuale (solo IN PROGRESS / IN PENDING, se Jira ha restituito statoDa)
    let daHtml = '';
    const daInfo = t && t.statoDa && (cpStatoInProgress(t) || cpStatoInPending(t)) ? cpStatoDaInfo(t.statoDa) : null;
    const prog = cpStatoInProgress(t), vecchio = !!daInfo && prog && !daInfo.oggi;
    const ora = cpOraRoma();
    const giornoTransizione = !!daInfo && daInfo.data === dateISO;
    if (daInfo && (giornoTransizione || (vecchio && ora && ora.data === dateISO))) {
      // Sulla riga del giorno della transizione basta l'ora; su quella di oggi serve anche il giorno.
      const testo = giornoTransizione ? _cpOjOra(daInfo.min) : daInfo.testo;
      daHtml = '<span class="cp-stato-da' + (vecchio ? ' vecchio' : '') + '">' + (prog ? '▶' : '⏸') + ' ' + esc(testo) + (vecchio ? ' ⚠' : '') + '</span>';
      ttl += '\n' + lbl + (daInfo.oggi ? ' dalle ' : ' da ') + daInfo.testo + (t.statoDaAutore ? ' (' + t.statoDaAutore + ')' : '') +
        (vecchio ? '\n⚠ IN PROGRESS da un giorno precedente: probabilmente non è stato messo in pausa' : '');
    }
    const url = (t && t.url) || cpStatoUrlFor(x.key);
    const prefisso = x.fonte === 'griglia' ? '<span style="color:' + (url ? '#2563eb' : '#64748b') + ';font-size:10px;margin-right:3px">' + esc(x.key) + '</span>' : '';
    const stile = 'height:24px;display:flex;align-items:center;justify-content:center;white-space:nowrap;text-decoration:none';
    const badge = '<span style="display:inline-block;max-width:90px;overflow:hidden;text-overflow:ellipsis;background:' + bg + ';color:#fff;border-radius:9px;padding:1px 7px;font-size:10px;font-weight:600;line-height:16px">' + esc(lbl) + '</span>';
    // «✎» Sistema stato e ore del sottotask (produzione-stato-giornata.js), fuori dal link
    const sistema = cpGsBtnHtml(x.key, dateISO, t);
    if (sistema) ttl += '\n✎ accanto: sistema stato e ore senza aprire Jira';
    const cella = !url
      ? '<div style="' + stile + '" title="' + esc(ttl + '\n' + fonte) + '">' + prefisso + badge + daHtml + '</div>'
      : '<a href="' + esc(url) + '" target="_blank" rel="noopener" style="' + stile + ';cursor:pointer" title="' + esc(ttl + '\n' + fonte + '\nClic per aprire su Jira') + '">' + prefisso + badge + daHtml + '</a>';
    return sistema ? '<div style="display:flex;align-items:center;justify-content:center;height:24px;gap:2px">' + cella + sistema + '</div>' : cella;
  }).join('');
}

/* URL Jira di una chiave non (ancora) letta: la base si ricava da un ticket già in cache. */
function cpStatoUrlFor(key) {
  for (const k in _cpStatoTicket) {
    const u = _cpStatoTicket[k] && _cpStatoTicket[k].url;
    const i = u ? u.indexOf('/browse/') : -1;
    if (i > 0) return u.slice(0, i) + '/browse/' + encodeURIComponent(key);
  }
  return '';
}

/* Ridisegna solo le celle Stato e la quota "in corso" delle Ore Jira, senza un render completo
   (non fa perdere il focus agli input). */
function cpApplyStatoToDom() {
  document.querySelectorAll('.cp-table td.cp-stato').forEach(td => {
    let keys = [];
    try { keys = JSON.parse(td.dataset.keys || '[]'); } catch (_) {}
    td.innerHTML = cpStatoCellHtml(keys, td.dataset.date);
    const tr = td.closest('tr'), oj = tr && tr.querySelector('td.cp-oj-cell');
    const live = oj && oj.querySelector('.cp-oj-live-slot');
    if (live) live.innerHTML = cpOreJiraLiveHtml(cpLavoroInCorso(tr, oj.dataset.date));
  });
}

/* force=false: chiede solo le chiavi mai lette (render); force=true: rilegge tutte quelle a
   schermo (timer, Sincronizza). Una richiesta alla volta: quella che arriva durante un'altra
   viene accodata (una sola) invece che persa. */
async function cpStatoRefresh(force) {
  if (!_sbClient || !_sbUser) return;
  if (_cpStatoBusy) { if (force) _cpStatoPending = true; return; }
  const keys = new Set();
  document.querySelectorAll('.cp-table td.cp-stato').forEach(td => {
    try { JSON.parse(td.dataset.keys || '[]').forEach(x => { if (force || !(x.key in _cpStatoTicket)) keys.add(x.key); }); } catch (_) {}
  });
  if (!keys.size) return;
  _cpStatoBusy = true;
  try {
    const all = [...keys];
    for (let i = 0; i < all.length; i += CP_STATO_CHUNK) {
      const c = all.slice(i, i + CP_STATO_CHUNK);
      const { data, error } = await _sbClient.functions.invoke('jira-task-status', { body: { subtaskKeys: c, soloSottotask: true, statoDa: true } });
      if (error) throw new Error(await _cpEdgeErr(error, 'jira-task-status'));
      if (data && data.error) throw new Error(data.error);
      const sub = (data && data.subtasks) || {};
      c.forEach(k => { _cpStatoTicket[k] = sub[k] || null; });
    }
    cpApplyStatoToDom();
  } catch (e) {
    console.warn('[controllo produzione] stato Jira non disponibile', e);
  } finally {
    _cpStatoBusy = false;
    if (_cpStatoPending) { _cpStatoPending = false; cpStatoRefresh(true); }
  }
}

/* Polling: gira solo con il tab Controllo Produzione aperto; con la scheda del browser in
   background salta il giro. Uscendo dal tab il timer si ferma da solo al giro successivo. */
function cpStatoStartTimer() {
  if (_cpStatoTimer) return;
  _cpStatoTimer = setInterval(() => {
    const weeklyEl = document.getElementById('screen-weekly');
    if (_pwActiveTab !== 'controllo' || !weeklyEl || weeklyEl.classList.contains('hidden')) {
      clearInterval(_cpStatoTimer); _cpStatoTimer = null; return;
    }
    if (document.hidden) return;
    cpStatoRefresh(true);
  }, CP_STATO_POLL_MS);
}

/* Apre l'intervento (operatore + giorno) nella Griglia della stessa settimana, per un
   controllo rapido. Mostra un pulsante flottante per tornare al Controllo Produzione,
   che ripristina da solo la posizione di scroll (pwSwitchTab). */
function cpApriInGriglia(cIdx, sIdx, oIdx, g) {
  pwSwitchTab('griglia');
  if (_pwActiveTab !== 'griglia') return;
  pwGoToSearchCell(cIdx, sIdx, oIdx, g);
  let btn = document.getElementById('cp-torna-btn');
  if (!btn) {
    btn = document.createElement('button');
    btn.id = 'cp-torna-btn';
    btn.type = 'button';
    btn.className = 'no-print';
    btn.textContent = '⬅ Torna al Controllo Produzione';
    btn.onclick = () => { btn.remove(); pwSwitchTab('controllo'); };
    document.body.appendChild(btn);
  }
}

function cpDelta(ri) {
  const jEl = document.getElementById('cp-j-' + ri);
  const rEl = document.getElementById('cp-r-' + ri);
  const dEl = document.getElementById('cp-d-' + ri);
  if (!jEl || !rEl || !dEl) return;
  // Ore Jira ora e' una cella read-only: valore letto da data-jval
  const j = parseFloat(jEl.dataset ? jEl.dataset.jval : '');
  const r = parseFloat(rEl.value);
  if (isNaN(j) || isNaN(r)) { dEl.innerHTML = '<span style="color:#cbd5e1">—</span>'; return; }
  const dv  = j - r;
  const col = dv >= 0 ? '#16a34a' : '#dc2626';
  dEl.innerHTML = `<span style="font-weight:700;color:${col}">${dv >= 0 ? '+' : ''}${dv.toFixed(1)}</span>`;
}

/* ----- Colore cella "Ore Jira" in base a ore + giorno della settimana -----
   giornoIdx: 0=Lun 1=Mar 2=Mer 3=Gio 4=Ven 5=Sab
   Lun/Ven (giornate corte): <5 arancione, 5..8,5 verde, >8,5 giallo
   Altri giorni: <5 rosso, 5..<7 arancione, 7..8,5 verde, >8,5 giallo
   0 o vuoto: default. */
function cpOreJiraStyle(jVal, giornoIdx) {
  const base = 'text-align:center;font-weight:600;';
  const h = parseFloat(String(jVal));
  // 0 o vuoto/non numerico -> default
  if (isNaN(h) || h === 0) return base + 'background:#f8fafc;color:var(--accent-dark);';
  const isLunVen = (giornoIdx === 0 || giornoIdx === 4);
  let bg, fg;
  if (h > 8.5) {                       // troppe ore
    bg = '#fef9c3'; fg = '#854d0e';    // giallo
  } else if (isLunVen) {
    if (h < 5)      { bg = '#ffedd5'; fg = '#9a3412'; } // arancione
    else            { bg = '#dcfce7'; fg = '#166534'; } // verde (5..8,5)
  } else {
    if (h < 5)      { bg = '#fee2e2'; fg = '#991b1b'; } // rosso
    else if (h < 7) { bg = '#ffedd5'; fg = '#9a3412'; } // arancione
    else            { bg = '#dcfce7'; fg = '#166534'; } // verde (7..8,5)
  }
  return base + `background:${bg};color:${fg};`;
}

/* ----- Sincronizzazione worklog da Jira (Edge Function) ----- */
// Estrae il messaggio d'errore reale dal corpo della risposta di una Edge Function
// (supabase-js espone la Response in error.context). Fallback al messaggio generico.
async function _cpEdgeErr(error, fnName) {
  const prefix = fnName ? `[${fnName}] ` : '';
  try {
    if (error && error.context && typeof error.context.clone === 'function') {
      const body = await error.context.clone().text();
      if (body) {
        try { const j = JSON.parse(body); if (j && j.error) return prefix + j.error; } catch (_) {}
        return prefix + body.slice(0, 300);
      }
    }
  } catch (_) { /* ignore */ }
  return prefix + (error && error.message ? error.message : String(error));
}

HELP_TEXTS['cp-sync-jira'] = 'Aggiorna le colonne "Ore Jira" e "Ticket/Epic" di TUTTE le squadre pianificate questa settimana, prendendo i worklog reali da Jira. Sovrascrive i valori già presenti in quelle colonne; non tocca "Ore Report Prod.".\n\nKm/Cad: per i ticket che qui non hanno ancora un valore lo legge da Jira e lo segna "👁 da verificare". Dopo una seconda conferma SCRIVE SU JIRA i Km/Cad verificati (da report o confermati a mano), solo per la differenza rispetto all\'ultimo invio e nel campo scelto per la commessa; i valori da verificare non vengono inviati.\n\nOgni squadra ha anche un bottone "🔄 Sincronizza squadra" per farlo solo su quella riga invece che su tutta la settimana.';

// v18.383.0: la sync su tutta la settimana con molti operatori in un'unica chiamata
// a jira-sync-worklogs superava le risorse della funzione (WORKER_RESOURCE_LIMIT) e i giorni
// più recenti restavano vuoti. Qui le email vanno a gruppi piccoli, due chiamate alla volta;
// un gruppo che fallisce per risorse viene diviso a metà e riprovato. Stesso formato di
// risposta di jira-sync-worklogs: { results, errors } unite per email.
const CP_SYNC_GRUPPO = 5;
const CP_SYNC_PARALLELE = 2;

// Legge i worklog di un gruppo di email da jira-sync-worklogs. Se la funzione risponde
// WORKER_RESOURCE_LIMIT divide il gruppo a metà e riprova; con una sola email riprova
// fino a due volte con una pausa. Ritorna { results, errors } (unite per email).
async function cpWorklogGruppoRobusto(gruppo, startDate, endDate, tentativo) {
  tentativo = tentativo || 0;
  const { data, error } = await _sbClient.functions.invoke('jira-sync-worklogs', {
    body: { emails: gruppo, startDate, endDate },
  });
  if (!error) return { results: (data && data.results) || {}, errors: (data && data.errors) || {} };
  const msg = await _cpEdgeErr(error, 'jira-sync-worklogs');
  if (/WORKER_RESOURCE_LIMIT|compute resources/i.test(msg)) {
    if (gruppo.length > 1) {
      const meta = Math.ceil(gruppo.length / 2);
      const a = await cpWorklogGruppoRobusto(gruppo.slice(0, meta), startDate, endDate, 0);
      const b = await cpWorklogGruppoRobusto(gruppo.slice(meta), startDate, endDate, 0);
      return { results: Object.assign({}, a.results, b.results), errors: Object.assign({}, a.errors, b.errors) };
    }
    if (tentativo < 2) {
      await new Promise(r => setTimeout(r, 4000 * (tentativo + 1)));
      return cpWorklogGruppoRobusto(gruppo, startDate, endDate, tentativo + 1);
    }
  }
  throw new Error(msg);
}

async function cpLeggiWorklogGruppi(emails, startDate, endDate, status, etichetta) {
  const results = {};
  const errors = {};
  const gruppi = [];
  for (let i = 0; i < emails.length; i += CP_SYNC_GRUPPO) gruppi.push(emails.slice(i, i + CP_SYNC_GRUPPO));
  let fatti = 0, prossimo = 0;
  async function cpOperaioSync() {
    while (prossimo < gruppi.length) {
      const g = gruppi[prossimo++];
      const r = await cpWorklogGruppoRobusto(g, startDate, endDate, 0);
      Object.assign(results, r.results);
      Object.assign(errors, r.errors);
      fatti++;
      if (status) status.textContent = `⏳ Lettura Jira${etichetta} ${fatti}/${gruppi.length}…`;
    }
  }
  const n = Math.min(CP_SYNC_PARALLELE, gruppi.length);
  await Promise.all(Array.from({ length: n }, cpOperaioSync));
  return { results, errors };
}

// scopeCommessa/scopeSquadra: se entrambi valorizzati, la sync (worklog + KM) si limita
// a quella squadra invece che a tutta la settimana. btnEl: bottone da disabilitare durante
// la sync (default il bottone globale in header, per compatibilità con la chiamata senza argomenti).
// opts (v18.258.0, da «⧉ Copia worklog»): senzaConferma salta la domanda iniziale (l'utente ha
// appena confermato la copia), prefisso va in testa al riepilogo finale e agli errori.
async function pwControlloSyncJira(scopeCommessa, scopeSquadra, btnEl, opts) {
  opts = opts || {};
  const prefisso = opts.prefisso ? opts.prefisso + '\n\n— 🔄 Sincronizzazione —\n' : '';
  cpStatoRefresh(true);
  if (!sbGuardWrite()) return;
  if (!_sbClient || !_sbUser) { showAlertModal('Sincronizzazione non disponibile in modalità offline.'); return; }

  const scoped     = (scopeCommessa != null && scopeSquadra != null);
  const scopeLabel = scoped ? ` della squadra "${scopeSquadra}" (commessa "${scopeCommessa}")` : ' di questa settimana';

  // (Decisione A) conferma sovrascrittura
  const ok = opts.senzaConferma || await showConfirmAsync(
    `I valori "Ore Jira" e "Ticket"${scopeLabel} verranno sovrascritti con i dati reali da Jira. Procedere?`,
    'Sincronizza da Jira');
  if (!ok) return;

  // La sync dura anche un minuto: se intanto l'utente cambia settimana, pwAnno/pwWeek e
  // _cpData passano all'altra week. Settimana e celle si fissano qui (celle = riferimenti
  // agli oggetti di _cpData presi ora) e da qui in poi si usano solo questi.
  const anno = pwAnno, week = pwWeek;
  const celle = {};
  const status = document.getElementById('cp-status');
  const btn = btnEl || document.getElementById('cp-sync-jira');
  if (status) status.textContent = `⏳ Sincronizzazione${scopeLabel} in corso…`;
  if (btn) { btn.disabled = true; btn.style.opacity = '0.6'; }

  try {
    // Date ISO Lun..Sab della settimana corrente
    const monday = isoWeekToMonday(anno, week);
    const isoDates = [];
    for (let i = 0; i < 6; i++) {
      const d = new Date(monday);
      d.setUTCDate(monday.getUTCDate() + i);
      isoDates.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}-${String(d.getUTCDate()).padStart(2,'0')}`);
    }
    const startDate = isoDates[0], endDate = isoDates[5];

    // Mappa nome operatore -> email (pool e dipendenti fornitore)
    const emailByNome = opEmailMappa();

    // Raccogli le celle pianificate (stessa logica di inclusione del render)
    const data = pwGetWeekData();
    const cells = [];
    data.forEach(bc => {
      if (!bc.commessa) return;
      if (scoped && bc.commessa !== scopeCommessa) return;
      (bc.squadre || []).forEach(sq => {
        const sqNome = sq.nome || 'Squadra';
        if (scoped && sqNome !== scopeSquadra) return;
        for (let g = 0; g < 6; g++) {
          (sq.operatori || []).forEach(op => {
            if (!op.nome || !op.nome.trim()) return;
            const opG = op.giorni && op.giorni[g] ? op.giorni[g] : {};
            const cantieri = pwCellCantieri(opG);
            if (cantieri.length === 0) return;
            if (pwFerieTipoGiornata(op.nome, g)) return;
            cells.push({
              commessa: bc.commessa, squadra: sqNome, operatore: op.nome, giorno: g,
              dataISO: isoDates[g], cantiere: cantieri.join(', '), attivita: opG.attivita || '',
              email: emailByNome[op.nome] || '',
            });
          });
        }
      });
    });

    cells.forEach(c => {
      c.k = `${c.commessa}|||${c.squadra}|||${c.operatore}|||${c.giorno}`;
      celle[c.k] = _cpData[c.k] || (_cpData[c.k] = {});
    });
    const record = c => cpBuildRecordDa(celle[c.k], anno, week, c.commessa, c.squadra, c.operatore, c.giorno, c.dataISO, c.cantiere, c.attivita);

    const emails = [...new Set(cells.map(c => c.email).filter(Boolean))];
    const noEmailOps = [...new Set(cells.filter(c => !c.email).map(c => c.operatore))];

    if (emails.length === 0) {
      showAlertModal(prefisso + `Nessun operatore con email assegnata${scopeLabel}. Assegna le email dalla tab "Email/operatore".`);
      if (status) status.textContent = '';
      return;
    }

    // Prima i worklog dei dipendenti fornitore (copiati dal collega Eagle, v18.251.0), così
    // le Ore Jira lette subito dopo li comprendono. Un errore lì non ferma la sincronizzazione.
    const fornMsg = await cpFornWlPrimaDellaSync(anno, week, status);
    if (status) status.textContent = `⏳ Sincronizzazione${scopeLabel} in corso…`;

    // Lettura worklog da Jira, a gruppi (v18.383.0)
    const lettura = await cpLeggiWorklogGruppi(emails, startDate, endDate, status, scoped ? ' squadra' : '');
    if (status) status.textContent = `⏳ Sincronizzazione${scopeLabel} in corso…`;

    const results = lettura.results;
    const errs    = lettura.errors;

    // Costruisci i record da upsertare (Decisione B: operatori senza email saltati)
    const records = [];
    let updated = 0;
    cells.forEach(c => {
      if (!c.email) return;
      const dayData = (results[c.email.toLowerCase()] || {})[c.dataISO];
      // (Decisione C) giorno senza worklog -> 0 ore, nessun ticket
      const hours   = dayData ? dayData.hours   : 0;
      const tickets = dayData ? dayData.tickets : [];

      celle[c.k].ore_jira     = hours;
      celle[c.k].jira_tickets = tickets;

      records.push(record(c));
      updated++;
    });

    if (records.length > 0) {
      const { error: upErr } = await _sbClient
        .from('controllo_produzione')
        .upsert(records, { onConflict: 'anno,week,commessa,squadra,operatore,giorno' });
      if (upErr) throw new Error(upErr.message || 'Errore salvataggio');
    }

    // === Recupero KM/CAD da Jira (Actual Production) per ticket non ancora valorizzati ===
    // Per ogni ticket della cella che non ha ancora un valore locale, leggo l'Actual
    // Production dal ticket e lo adotto (byTicket = lastByTicket = valore letto), così
    // non verrà risommato ma potrà essere sostituito da un report successivo.
    // Solo i ticket della commessa della riga: lo stesso ticket salvato anche sulla riga di
    // un'altra commessa dello stesso giorno non va letto né inviato due volte (v18.270.0).
    const ctxTk = cpCtxTicketCommessa();
    const tkRiga = c => cpTicketsPropri(celle[c.k].jira_tickets, c.commessa, c.operatore, c.giorno, ctxTk);
    let kmReadMsg = '';
    const readSet = new Set();
    const readCellByKey = [];
    cells.forEach(c => {
      if (!c.email) return;
      const cell = celle[c.k];
      const tks = tkRiga(c);
      const byTicket = (cell.km_by_ticket && typeof cell.km_by_ticket === 'object') ? cell.km_by_ticket : {};
      tks.forEach(t => {
        if (!t.key) return;
        if (byTicket[t.key] != null) return; // già valorizzato localmente
        readSet.add(t.key);
        readCellByKey.push({ c, issueKey: t.key });
      });
    });

    if (readSet.size > 0) {
      if (status) status.textContent = '⏳ Recupero produzione da Jira…';
      await cpCampoProdLoad();
      const campoDiKey = {};
      readCellByKey.forEach(u => { campoDiKey[u.issueKey] = cpCampoProduzione(u.c.commessa); });
      const { data: rData, error: rErr } = await _sbClient.functions.invoke('jira-update-production', {
        body: { reads: [...readSet].map(k => ({ issueKey: k, campo: campoDiKey[k] })) },
      });
      if (rErr) {
        kmReadMsg = `\n\n⚠ Errore lettura Actual Production da Jira: ${await _cpEdgeErr(rErr, 'jira-update-production')}.`;
      } else if (rData && rData.error) {
        kmReadMsg = `\n\n⚠ Lettura Actual Production non riuscita: ${rData.error}.`;
      } else {
        const rvalues = (rData && rData.values) || {};
        const touchedCells = new Map();
        let filled = 0;
        readCellByKey.forEach(u => {
          const v = rvalues[u.issueKey];
          if (v == null || !isFinite(Number(v)) || Number(v) <= 0) return;
          const val = Math.round(Number(v) * 1000) / 1000;
          const cell = celle[u.c.k];
          if (!cell.km_by_ticket || typeof cell.km_by_ticket !== 'object') cell.km_by_ticket = {};
          if (!cell.km_last_by_ticket || typeof cell.km_last_by_ticket !== 'object') cell.km_last_by_ticket = {};
          cell.km_by_ticket[u.issueKey] = val;
          cell.km_last_by_ticket[u.issueKey] = val; // adottato: delta futuro = km - val
          // Valore messo su Jira (di solito dall'operatore per chiudere il ticket): da verificare.
          cpKmMetaSet(cell, u.issueKey, { fonte: 'jira', campoLast: campoDiKey[u.issueKey] });
          cell.km_cad = cpSumKm(cell.km_by_ticket);
          touchedCells.set(u.c.k, u.c);
          filled++;
        });
        if (touchedCells.size > 0) {
          const readRecords = [...touchedCells.values()].map(record);
          const { error: rUpErr } = await _sbClient
            .from('controllo_produzione')
            .upsert(readRecords, { onConflict: 'anno,week,commessa,squadra,operatore,giorno' });
          if (rUpErr) {
            kmReadMsg = `\n\n⚠ Valori KM recuperati da Jira ma errore nel salvataggio: ${rUpErr.message || rUpErr}.`;
          } else {
            kmReadMsg = `\n\nℹ ${filled} valore/i "Km/Cad" letti da Jira: restano 👁 da verificare finché non carichi il report o li confermi.`;
          }
        }
      }
    }

    // === Upload KM/CAD -> Jira "Actual Production" (modello delta, per ticket) ===
    // Per ogni ticket con valore locale, si scrive su Jira solo la DIFFERENZA
    // rispetto all'ultimo valore scritto per quel ticket (km_last_by_ticket).
    // delta può essere negativo. I ticket con delta 0 vengono saltati.
    // Solo i valori verificati dall'ufficio (report o inserimento confermato): quelli letti da
    // Jira restano lì come sono. Lo storico delta vale solo se l'ultimo invio era sullo stesso
    // campo della commessa: cambiato il campo (es. SINFI su KPI_Quantità lavorata) il primo invio
    // scrive il valore intero sul nuovo campo e l'altro resta com'è.
    let kmMsg = '';
    const kmUpdates = [];
    let nonVerificati = 0;
    await cpCampoProdLoad();
    cells.forEach(c => {
      if (!c.email) return;
      const cell = celle[c.k];
      const tks = tkRiga(c);
      const byTicket = (cell.km_by_ticket && typeof cell.km_by_ticket === 'object') ? cell.km_by_ticket : {};
      const ticketKeys = new Set(tks.map(t => t && t.key).filter(Boolean));
      const campo = cpCampoProduzione(c.commessa);
      Object.keys(byTicket).forEach(issueKey => {
        if (!ticketKeys.has(issueKey)) return; // ignora km orfani (ticket non più presente)
        const km = Number(byTicket[issueKey]);
        if (!isFinite(km)) return;
        if (!cpKmVerificato(cell, issueKey)) { nonVerificati++; return; }
        const lastEff = cpKmLastSulCampo(cell, issueKey, campo);
        const delta = Math.round((km - (lastEff == null ? 0 : lastEff)) * 1000) / 1000;
        if (delta === 0) return;
        kmUpdates.push({ c, issueKey, add: delta, newLast: km, isFirst: lastEff == null, campo });
      });
    });

    if (kmUpdates.length > 0) {
      const nNew = kmUpdates.filter(u => u.isFirst).length;
      const nUpd = kmUpdates.length - nNew;
      const nKpi = kmUpdates.filter(u => u.campo === CP_CAMPO_KPI).length;
      const okKm = await showConfirmAsync(
        `Aggiornamento della produzione su Jira per ${kmUpdates.length} ticket ` +
        `(${nNew} nuovi, ${nUpd} corretti` + (nKpi ? `; ${nKpi} su "${CP_CAMPO_KPI}"` : '') + `).\n\n` +
        `Verrà applicata la differenza rispetto all'ultimo valore già scritto per ciascun ticket (la tua quota viene sostituita, non risommata). ` +
        `Su "${CP_CAMPO_AP}" la stessa differenza viene sommata anche al Task padre diretto; su "${CP_CAMPO_KPI}" si aggiorna solo il sottotask. Procedere?`,
        'Aggiorna Jira');
      if (!okKm) {
        kmMsg = `\n\n(Aggiornamento KM su Jira annullato — nessuna modifica ai ticket.)`;
      } else {
        if (status) status.textContent = '⏳ Aggiornamento Actual Production su Jira…';
        const { data: pData, error: pErr } = await _sbClient.functions.invoke('jira-update-production', {
          body: { updates: kmUpdates.map(u => ({ issueKey: u.issueKey, add: u.add, campo: u.campo })) },
        });
        if (pErr) {
          kmMsg = `\n\n⚠ Errore upload KM su Jira: ${await _cpEdgeErr(pErr, 'jira-update-production')}. Nessuno storico modificato.`;
        } else if (pData && pData.error) {
          kmMsg = `\n\n⚠ Upload KM su Jira non riuscito: ${pData.error}. Nessuno storico modificato.`;
        } else {
          const pres      = (pData && pData.results)      || {};
          const perr      = (pData && pData.errors)       || {};
          const parentErr = (pData && pData.parentErrors) || {};
          const touched = new Map();
          let uploaded = 0, uploadedParents = 0;
          kmUpdates.forEach(u => {
            const r = pres[u.issueKey];
            if (r && r.ok) {
              const cell = celle[u.c.k];
              if (!cell.km_last_by_ticket || typeof cell.km_last_by_ticket !== 'object') cell.km_last_by_ticket = {};
              cell.km_last_by_ticket[u.issueKey] = u.newLast;
              cpKmMetaSet(cell, u.issueKey, { campoLast: r.campo || u.campo });
              touched.set(u.c.k, u.c);
              uploaded++;
              if (r.parentKey) uploadedParents++;
            }
          });
          if (touched.size > 0) {
            const flagRecords = [...touched.values()].map(record);
            const { error: fErr } = await _sbClient
              .from('controllo_produzione')
              .upsert(flagRecords, { onConflict: 'anno,week,commessa,squadra,operatore,giorno' });
            if (fErr) {
              kmMsg = `\n\n⚠ Jira aggiornato (${uploaded}) ma ERRORE nel salvare lo storico: ${fErr.message||fErr}. ` +
                      `Attenzione: una nuova sincronizzazione potrebbe riapplicare i valori. Contatta lo sviluppatore.`;
            }
          }
          if (!kmMsg) {
            kmMsg = `\n\n✅ Produzione aggiornata su Jira: ${uploaded}/${kmUpdates.length} ticket.`;
            if (uploadedParents > 0) {
              kmMsg += ` Aggiornato anche il Task padre per ${uploadedParents} ticket.`;
            }
            const perrKeys = Object.keys(perr);
            if (perrKeys.length) {
              kmMsg += ` ⚠ Errori: ` + perrKeys.map(kk => `${kk} (${perr[kk]})`).join('; ') + '.';
            }
            const parentErrKeys = Object.keys(parentErr);
            if (parentErrKeys.length) {
              kmMsg += ` ⚠ Aggiornamento Task padre non riuscito per: ` +
                       parentErrKeys.map(kk => `${kk} → ${parentErr[kk]}`).join('; ') + '.';
            }
          }
        }
      }
    }

    // === Tratti IN PROGRESS senza worklog (v18.313.0) ===
    // Jira ha registrato il cambio di stato ma non il worklog (23/11/2026): sola lettura qui,
    // l'inserimento è nella finestra «⏱ Worklog mancanti», con conferma.
    if (status) status.textContent = '⏳ Controllo dei tratti IN PROGRESS senza worklog…';
    const tw = await cpTwRileva(anno, week, data, cells, celle, isoDates);

    // Ancora sulla stessa week: rimette in _cpData le celle sincronizzate (un ricaricamento
    // partito durante la sync può averle sostituite con la versione precedente del database).
    // Su un'altra week non si tocca nulla: quella mostrata ha i suoi dati.
    if (pwAnno === anno && pwWeek === week) {
      Object.assign(_cpData, celle);
      pwControlloRender();
      pwApplyProduzioneColors();
    }

    // Riepilogo (Decisione B)
    let msg = `✅ Sincronizzati ${updated} record da Jira${scopeLabel}` + (pwAnno === anno && pwWeek === week ? '.' : ` (settimana ${week}/${anno}).`);
    if (noEmailOps.length) {
      msg += `\n\n⚠ ${noEmailOps.length} operator${noEmailOps.length>1?'i':'e'} senza email (saltati): ${noEmailOps.join(', ')}.`;
    }
    const errKeys = Object.keys(errs);
    if (errKeys.length) {
      msg += `\n\n⚠ ${errKeys.length} error${errKeys.length>1?'i':'e'} Jira: ` +
             errKeys.map(e => `${e} (${errs[e]})`).join('; ') + '.';
    }
    if (fornMsg) msg += `\n\n🏢 ${fornMsg}`;
    msg += kmReadMsg;
    msg += kmMsg;
    if (nonVerificati > 0) {
      msg += `\n\n👁 ${nonVerificati} Km/Cad letti da Jira e non ancora verificati: non inviati. Carica il report o confermali (clic su "👁 Verifica").`;
    }
    msg += cpTwMessaggio(tw);
    if (status) status.textContent = `${updated} record sincronizzati`;
    cpTwApri(tw, scoped ? { commessa: scopeCommessa, squadra: scopeSquadra } : null, anno, week);
    showAlertModal(prefisso + msg);
  } catch (e) {
    console.error('pwControlloSyncJira error:', e);
    if (status) status.textContent = '⚠ Errore sincronizzazione';
    showAlertModal(prefisso + 'Errore durante la sincronizzazione: ' + (e.message || e));
  } finally {
    if (btn) { btn.disabled = false; btn.style.opacity = '1'; }
  }
}

async function pwControlloSaveCell(commessa, squadra, operatore, giornoIdx, dataGiorno, cantiere, attivita, field, value) {
  if (!sbGuardWrite()) return;
  const k = `${commessa}|||${squadra}|||${operatore}|||${giornoIdx}`;
  if (!_cpData[k]) _cpData[k] = {};

  // Aggiorna cache locale
  const numFields  = ['ore_jira','ore_report','km_cad'];
  const boolFields = ['verificato'];
  if (boolFields.includes(field)) {
    _cpData[k][field] = (value === true || value === 'true');
  } else if (numFields.includes(field)) {
    _cpData[k][field] = value === '' ? null : parseFloat(value);
  } else {
    _cpData[k][field] = value === '' ? null : value;
  }

  // Aggiorna subito la colorazione nella Griglia settimanale (anche se non è la tab attiva)
  pwApplyProduzioneColors();

  if (!_sbClient || !_sbUser) return; // offline, solo cache locale

  // Calcola data_giorno ISO da dataGiorno "DD/MM"
  let dataISO = null;
  try {
    const [dd, mm] = dataGiorno.split('/');
    dataISO = `${pwAnno}-${mm.padStart(2,'0')}-${dd.padStart(2,'0')}`;
  } catch(e) {}

  const record = {
    anno:        pwAnno,
    week:        pwWeek,
    commessa,
    squadra,
    operatore,
    giorno:      giornoIdx,
    data_giorno: dataISO,
    cantiere:    cantiere || null,
    attivita:    attivita || null,
    ore_jira:    _cpData[k].ore_jira   ?? null,
    ore_report:  _cpData[k].ore_report ?? null,
    km_cad:      _cpData[k].km_cad    ?? null,
    note:        _cpData[k].note      ?? null,
    verificato:  _cpData[k].verificato === true,
    updated_at:  new Date().toISOString(),
    updated_by:  _sbUser?.email || null,
  };

  try {
    const { error } = await _sbClient
      .from('controllo_produzione')
      .upsert(record, { onConflict: 'anno,week,commessa,squadra,operatore,giorno' });
    if (error) throw error;
  } catch(e) {
    console.error('pwControlloSaveCell error:', e);
    const st = document.getElementById('cp-status');
    if (st) { st.textContent = '⚠ Errore salvataggio'; setTimeout(() => { st.textContent = ''; }, 3000); }
  }
}

// Gestisce il click sulla checkbox "Su Jira".
// - Riflette km_jira_last (l'ultimo valore scritto su Jira da questa app).
// - Non è spuntabile manualmente (si spunta solo dopo una scrittura su Jira).
// - Se spuntata, la si può azzerare (dimentica lo storico) solo con conferma:
//   alla sync successiva l'intero KM/CAD verrà nuovamente sommato all'Actual
//   Production. Usare solo se il campo su Jira è stato azzerato a mano.
async function cpJiraFlagClick(ev, commessa, squadra, operatore, giorno) {
  if (ev && ev.preventDefault) ev.preventDefault();
  if (!sbGuardWrite()) return;
  const k = `${commessa}|||${squadra}|||${operatore}|||${giorno}`;
  const cur = _cpData[k] && _cpData[k].km_jira_last != null;

  if (!cur) {
    showAlertModal('Questo indicatore si spunta automaticamente dopo la scrittura del KM/CAD su Jira. Non può essere attivato manualmente.');
    return;
  }

  const ok = await showConfirmAsync(
    'Vuoi azzerare lo storico di scrittura su Jira per questa cella?\n\n' +
    'Alla prossima sincronizzazione l\'INTERO valore KM/CAD verrà nuovamente SOMMATO all\'Actual Production del ticket ' +
    '(non solo la differenza). Usa questa opzione solo se hai azzerato il campo su Jira manualmente.',
    'Azzera storico');
  if (!ok) return;

  if (!_cpData[k]) _cpData[k] = {};
  _cpData[k].km_jira_last = null;
  _cpData[k].km_jira_uploaded = false;

  if (_sbClient && _sbUser) {
    try {
      const { error } = await _sbClient
        .from('controllo_produzione')
        .update({ km_jira_last: null, km_jira_uploaded: false, updated_at: new Date().toISOString(), updated_by: _sbUser?.email || null })
        .eq('anno', pwAnno).eq('week', pwWeek)
        .eq('commessa', commessa).eq('squadra', squadra)
        .eq('operatore', operatore).eq('giorno', giorno);
      if (error) throw error;
    } catch (e) {
      console.error('cpJiraFlagClick update error:', e);
      showAlertModal('Errore nell\'azzerare lo storico: ' + (e.message || e));
      return;
    }
  }

  pwControlloRender();
  pwApplyProduzioneColors();
}

// Salva il KM/Cad di un singolo ticket dentro la mappa per-ticket della cella.
async function cpSaveKmTicket(commessa, squadra, operatore, giorno, dataGiorno, cantiere, attivita, ticketKey, value) {
  if (!sbGuardWrite()) return;
  const k = `${commessa}|||${squadra}|||${operatore}|||${giorno}`;
  if (!_cpData[k]) _cpData[k] = {};
  if (!_cpData[k].km_by_ticket || typeof _cpData[k].km_by_ticket !== 'object') _cpData[k].km_by_ticket = {};

  const v = (value === '' || value == null) ? null : parseFloat(value);
  let nuovo = (v == null || isNaN(v)) ? null : Math.round(v * 1000) / 1000;
  const prima = _cpData[k].km_by_ticket[ticketKey] == null ? null : Number(_cpData[k].km_by_ticket[ticketKey]);
  if (nuovo === prima) return;   // uscita dal campo senza modifiche
  const ripristina = () => {
    const inp = document.querySelector('.cp-km-in[data-cpk="' + CSS.escape(k) + '"][data-tk="' + CSS.escape(ticketKey) + '"]');
    if (inp) inp.value = prima == null ? '' : String(prima);
  };
  const campo = cpCampoProduzione(commessa);
  const meta0 = cpKmMeta(_cpData[k], ticketKey);
  // Valore della board/report che la correzione sostituisce (v18.314.0): ai reimport serve a capire
  // se dopo la correzione sono arrivati dati nuovi.
  const kmReport = meta0.fonte === 'manuale' ? (meta0.kmReport == null ? null : Number(meta0.kmReport))
    : meta0.fonte === 'report' ? prima : null;
  // Svuotare un valore (v18.314.0) = nessuna produzione: diventa 0 corretto a mano, così la
  // sincronizzazione toglie da Jira quanto già inviato (delta negativo) e i reimport non lo
  // rimettono. Cancellarlo davvero lo farebbe rileggere da Jira alla sincronizzazione successiva.
  // Solo uno 0 svuotato di nuovo viene cancellato davvero.
  if (nuovo == null && prima != null && prima !== 0) {
    const lastEff = cpKmLastSulCampo(_cpData[k], ticketKey, campo);
    const ok = await showConfirmAsync(lastEff != null
      ? `Togliere da Jira la produzione del ticket ${ticketKey} (${operatore})?\n\n` +
        `Il Km/Cad diventa 0 (nessuna produzione). Con 🔄 Sincronizza su Jira viene sottratto ${lastEff}, il valore già inviato, dal campo "${campo}"` +
        (campo === CP_CAMPO_AP ? ' (e dal Task padre)' : '') + `.\n\nÈ una correzione a mano: i prossimi import dalla board o dal report non la sovrascrivono.`
      : `Azzerare il Km/Cad del ticket ${ticketKey} (${operatore})?\n\n` +
        `Diventa 0 (nessuna produzione). Non era ancora stato inviato, quindi su Jira non cambia niente.\n\nÈ una correzione a mano: i prossimi import dalla board o dal report non la sovrascrivono.`,
      lastEff != null ? 'Togli da Jira' : 'Azzera');
    if (!ok) { ripristina(); return; }
    nuovo = 0;
    const inp = document.querySelector('.cp-km-in[data-cpk="' + CSS.escape(k) + '"][data-tk="' + CSS.escape(ticketKey) + '"]');
    if (inp) inp.value = '0';
  } else if (nuovo != null) {
    // Un valore scritto a mano conta come verificato dall'ufficio solo dopo una conferma esplicita.
    const ok = await showConfirmAsync(
      `Confermi Km/Cad ${nuovo} per il ticket ${ticketKey} (${operatore})?\n\n` +
      `Il valore sarà considerato verificato dall'ufficio e, con 🔄 Sincronizza, su Jira andrà solo la differenza rispetto a quanto già inviato (campo "${campo}").\n\n` +
      `È una correzione a mano: i prossimi import dalla board o dal report non la sovrascrivono.`,
      'Conferma');
    if (!ok) { ripristina(); return; }
  }
  if (nuovo != null) {
    _cpData[k].km_by_ticket[ticketKey] = nuovo;
    // Correzione a mano: i reimport tengono questo valore e aggiornano solo reportUtenze (orari
    // per le Ore Report Prod.), vedi cpKmManualeDi.
    cpKmMetaSet(_cpData[k], ticketKey, { fonte: 'manuale', kmReport });
  } else {
    delete _cpData[k].km_by_ticket[ticketKey];
    cpKmMetaSet(_cpData[k], ticketKey, { fonte: null, reportUtenze: null, kmReport: null });
  }

  // Aggiorna lo specchio km_cad (somma) per colorazione griglia/export
  _cpData[k].km_cad = cpSumKm(_cpData[k].km_by_ticket);
  pwApplyProduzioneColors();
  cpKmJiraRefreshDom();

  if (!_sbClient || !_sbUser) return;
  try {
    const record = cpBuildRecord(commessa, squadra, operatore, giorno, cpDataISO(dataGiorno), cantiere, attivita);
    const { error } = await _sbClient
      .from('controllo_produzione')
      .upsert(record, { onConflict: 'anno,week,commessa,squadra,operatore,giorno' });
    if (error) throw error;
  } catch (e) {
    console.error('cpSaveKmTicket error:', e);
    const st = document.getElementById('cp-status');
    if (st) { st.textContent = '⚠ Errore salvataggio'; setTimeout(() => { st.textContent = ''; }, 3000); }
  }
}

/* ----- Stato "Su Jira" del Km/Cad di un ticket -----
   Confronta il Km/Cad locale (km_by_ticket) con l'ultimo valore scritto su Jira da questa app
   (km_last_by_ticket), con la stessa regola della sincronizzazione (delta arrotondato al metro):
   - ok            allineato: Jira ha già questo valore
   - da_aggiornare cambiato dopo l'ultimo invio (es. report ricaricato): Jira ha ancora il vecchio
   - da_inviare    compilato ma mai inviato
   - senza_email   come da_inviare, ma l'operatore non ha email: la sincronizzazione lo salta
   - vuoto         niente da inviare (nessun Km/Cad, o 0 mai inviato: delta nullo)
   - orfano        Km/Cad tolto qui ma su Jira resta l'ultimo valore inviato (la sync non lo toglie) */
function cpKmJiraStato(cell, ticketKey, operatore, campo) {
  campo = campo || CP_CAMPO_AP;
  const by = (cell && cell.km_by_ticket && typeof cell.km_by_ticket === 'object') ? cell.km_by_ticket : {};
  const lastMap = (cell && cell.km_last_by_ticket && typeof cell.km_last_by_ticket === 'object') ? cell.km_last_by_ticket : {};
  const km = by[ticketKey] == null ? null : Number(by[ticketKey]);
  const last = lastMap[ticketKey] == null ? null : Number(lastMap[ticketKey]);
  const base = { km: null, last, campo, campoLast: cpKmMeta(cell, ticketKey).campoLast || CP_CAMPO_AP };
  if (km == null || !isFinite(km)) return { ...base, stato: last != null ? 'orfano' : 'vuoto' };
  base.km = km;
  if (!cpKmVerificato(cell, ticketKey)) return { ...base, stato: 'da_verificare' };
  const lastEff = cpKmLastSulCampo(cell, ticketKey, campo);
  base.altroCampo = last != null && lastEff == null;
  const delta = Math.round((km - (lastEff == null ? 0 : lastEff)) * 1000) / 1000;
  // 0 verificato e mai inviato = nessuna produzione (es. maltempo): giorno compilato, niente da inviare.
  if (delta === 0) return { ...base, stato: lastEff != null ? 'ok' : (km === 0 ? 'nessuna' : 'vuoto') };
  if (operatore && !cpOperatoreHaEmail(operatore)) return { ...base, stato: 'senza_email' };
  return { ...base, stato: lastEff != null ? 'da_aggiornare' : 'da_inviare' };
}

/* ----- Provenienza e campo Jira del Km/Cad, per ticket (km_meta_by_ticket, dalla v18.224.0) -----
   fonte: 'report' | 'manuale' (verificati dall'ufficio) | 'jira' (letto da Jira, di solito il
   segnaposto messo dall'operatore per chiudere il ticket: non conta come allineato).
   campoLast: campo su cui è stato scritto km_last_by_ticket (assente = Actual Production). */
function cpKmMeta(cell, key) {
  const m = cell && cell.km_meta_by_ticket && cell.km_meta_by_ticket[key];
  return (m && typeof m === 'object') ? m : {};
}
function cpKmMetaSet(cell, key, patch) {
  if (!cell.km_meta_by_ticket || typeof cell.km_meta_by_ticket !== 'object') cell.km_meta_by_ticket = {};
  const m = { ...cpKmMeta(cell, key), ...patch };
  Object.keys(m).forEach(f => { if (m[f] == null) delete m[f]; });
  if (Object.keys(m).length) cell.km_meta_by_ticket[key] = m;
  else delete cell.km_meta_by_ticket[key];
}
function cpKmVerificato(cell, key) {
  const f = cpKmMeta(cell, key).fonte;
  return f === 'report' || f === 'manuale';
}
/* Correzione a mano davanti a un reimport (board o «Carica Report», v18.314.0): il valore a mano
   resta, salvo scelta esplicita. → null se il ticket non è corretto a mano, altrimenti
   { km, kmReport, nuovo, datiNuovi }: kmReport = valore della board/report che la correzione aveva
   sostituito (null = non noto), nuovo = quello che il reimport scriverebbe, datiNuovi = la
   board/report è cambiata dopo la correzione (da far vedere: forse vanno presi). */
function cpKmManualeDi(cell, key, nuovo) {
  const m = cpKmMeta(cell, key);
  if (m.fonte !== 'manuale') return null;
  const by = cell && cell.km_by_ticket;
  const km = by && by[key] != null ? Number(by[key]) : null;
  const kmReport = m.kmReport == null ? null : Number(m.kmReport);
  const diverso = (a, b) => a == null || b == null || Math.abs(a - b) > 0.0005;
  const datiNuovi = nuovo != null && (kmReport != null ? diverso(nuovo, kmReport) : diverso(nuovo, km));
  return { km, kmReport, nuovo: nuovo == null ? null : Number(nuovo), datiNuovi };
}
// Ultimo valore scritto sul campo indicato, o null se l'ultimo invio era su un altro campo.
function cpKmLastSulCampo(cell, key, campo) {
  const lastMap = (cell && cell.km_last_by_ticket && typeof cell.km_last_by_ticket === 'object') ? cell.km_last_by_ticket : {};
  if (lastMap[key] == null) return null;
  return (cpKmMeta(cell, key).campoLast || CP_CAMPO_AP) === campo ? Number(lastMap[key]) : null;
}
// Salva solo i meta di una cella (conferma di un valore, senza toccare il resto).
async function cpKmMetaSalva(commessa, squadra, operatore, giorno) {
  if (!_sbClient || !_sbUser) return;
  const k = `${commessa}|||${squadra}|||${operatore}|||${giorno}`;
  try {
    const { error } = await _sbClient
      .from('controllo_produzione')
      .update({ km_meta_by_ticket: (_cpData[k] && _cpData[k].km_meta_by_ticket) || {}, updated_at: new Date().toISOString(), updated_by: _sbUser?.email || null })
      .eq('anno', pwAnno).eq('week', pwWeek)
      .eq('commessa', commessa).eq('squadra', squadra)
      .eq('operatore', operatore).eq('giorno', giorno);
    if (error) throw error;
  } catch (e) {
    console.error('cpKmMetaSalva error:', e);
    showAlertModal('Errore nel salvare la conferma: ' + (e.message || e));
  }
}

/* ----- Campo Jira di produzione per commessa (tabella cp_campo_produzione) -----
   Le commesse col nuovo formato (per ora SINFI) scrivono su "KPI_Quantità lavorata". Su Jira non
   si può ricavare (il campo è sullo screen dei sottotask di tutte le commesse): lo si sceglie qui,
   sulla riga della commessa. Commessa assente = Actual Production. */
const CP_CAMPO_AP = 'Actual Production';
const CP_CAMPO_KPI = 'KPI_Quantità lavorata';
let _cpCampoProd = null;   // commessa → campo; null = non ancora letto

async function cpCampoProdLoad() {
  if (!_sbClient || !_sbUser) { if (!_cpCampoProd) _cpCampoProd = {}; return; }
  try {
    const { data, error } = await _sbClient.from('cp_campo_produzione').select('commessa,campo');
    if (error) throw error;
    const m = {};
    (data || []).forEach(r => { m[r.commessa] = r.campo; });
    _cpCampoProd = m;
  } catch (e) {
    console.warn('[controllo produzione] campo di produzione per commessa non letto', e);
    if (!_cpCampoProd) _cpCampoProd = {};
  }
}

function cpCampoProduzione(commessa) {
  return (_cpCampoProd && _cpCampoProd[commessa]) || CP_CAMPO_AP;
}

function cpCampoSelectHtml(commessa) {
  const campo = cpCampoProduzione(commessa);
  const opt = (v, l) => '<option value="' + esc(v) + '"' + (v === campo ? ' selected' : '') + '>' + esc(l) + '</option>';
  return '<select data-help-key="cp-campo-produzione" class="cp-campo-sel no-print pw-write-action' + (campo === CP_CAMPO_KPI ? ' kpi' : '') + '" ' +
    'title="Campo Jira del sottotask su cui va il Km/Cad di questa commessa (Sincronizza)" ' +
    'onclick="event.stopPropagation()" onchange="cpSetCampoProduzione(\'' + jsAttr(commessa) + '\',this)">' +
    opt(CP_CAMPO_AP, 'Produzione su: Actual Production') + opt(CP_CAMPO_KPI, 'Produzione su: KPI_Quantità lavorata') + '</select>';
}

async function cpSetCampoProduzione(commessa, sel) {
  const prima = cpCampoProduzione(commessa), campo = sel.value;
  if (campo === prima) return;
  if (!sbGuardWrite()) { sel.value = prima; return; }
  const ok = await showConfirmAsync(
    `Da ora il Km/Cad dei sottotask di "${commessa}" verrà scritto su Jira nel campo "${campo}" (prima: "${prima}").\n\n` +
    `I valori già scritti su "${prima}" restano dove sono. Alla prossima 🔄 Sincronizza ogni Km/Cad verificato viene scritto per intero su "${campo}".` +
    (campo === CP_CAMPO_KPI ? ` Su "${CP_CAMPO_KPI}" si aggiorna solo il sottotask, non il Task padre.` : ''),
    'Cambia campo');
  if (!ok) { sel.value = prima; return; }
  try {
    const { error } = await _sbClient.from('cp_campo_produzione')
      .upsert({ commessa, campo, aggiornato_da: _sbUser?.email || null, aggiornato_il: new Date().toISOString() }, { onConflict: 'commessa' });
    if (error) throw error;
  } catch (e) {
    sel.value = prima;
    showAlertModal('Errore nel salvare il campo di produzione: ' + (e.message || e));
    return;
  }
  if (!_cpCampoProd) _cpCampoProd = {};
  _cpCampoProd[commessa] = campo;
  sel.classList.toggle('kpi', campo === CP_CAMPO_KPI);
  cpKmJiraRefreshDom();
}

function cpOperatoreHaEmail(nome) {
  return !!opEmailDi(nome);
}

const CP_KMJ_STATI = {
  ok:            { lbl: '✓ Jira',  cls: 'ok' },
  da_verificare: { lbl: '👁 Verifica', cls: 'ver' },
  da_aggiornare: { lbl: '↻ Agg.',  cls: 'agg' },
  da_inviare:    { lbl: '⬆ Invia', cls: 'inv' },
  senza_email:   { lbl: '⚠ Email', cls: 'mail' },
  nessuna:       { lbl: '✓ Nessuna', cls: 'ok' },
  vuoto:         { lbl: '—',       cls: 'vuoto' },
  orfano:       { lbl: '○ Jira',  cls: 'vuoto' },
};
const CP_KMJ_IN_SOSPESO = ['da_verificare', 'da_aggiornare', 'da_inviare', 'senza_email'];

function cpKmJiraTitolo(st, ticketKey) {
  const f = v => String(Math.round(v * 1000) / 1000);
  const campo = '\nCampo Jira: ' + (st.campo || CP_CAMPO_AP);
  switch (st.stato) {
    case 'ok': return `${ticketKey}: su Jira c'è ${f(st.last)}, uguale al Km/Cad verificato.${campo}\nClic per azzerare lo storico (con conferma).`;
    case 'da_verificare': return `${ticketKey}: Km/Cad ${f(st.km)} letto da Jira (di solito il valore messo dall'operatore per chiudere il ticket), non verificato dall'ufficio.\nCarica il report o scrivi il valore giusto; se ${f(st.km)} è corretto, clic per confermarlo.`;
    case 'da_aggiornare': return `${ticketKey}: Km/Cad cambiato dopo l'ultimo invio.\nSu Jira: ${f(st.last)} → da inviare: ${f(st.km)}.${campo}\nPremi 🔄 Sincronizza squadra per aggiornarlo.`;
    case 'da_inviare': return `${ticketKey}: Km/Cad ${f(st.km)} non ancora inviato a Jira` +
      (st.altroCampo ? ` su questo campo (l'ultimo invio, ${f(st.last)}, era su "${st.campoLast}")` : '') + `.${campo}\nPremi 🔄 Sincronizza squadra per inviarlo.`;
    case 'senza_email': return `${ticketKey}: Km/Cad ${f(st.km)} non inviabile, l'operatore non ha un'email assegnata (la sincronizzazione lo salta).`;
    case 'nessuna': return `${ticketKey}: nessuna produzione (es. maltempo), Km/Cad 0.\nGiorno compilato: non c'è niente da inviare a Jira. Se la produzione c'è, scrivi il valore nel campo Km/Cad o carica il report.`;
    case 'orfano': return `${ticketKey}: Km/Cad vuoto qui, ma su Jira resta l'ultimo valore inviato (${f(st.last)}).\nPer toglierlo da Jira scrivi 0 nel campo Km/Cad e premi 🔄 Sincronizza squadra. Se invece su Jira l'hai già tolto a mano, clic per azzerare lo storico (con conferma).`;
    default: return `${ticketKey}: nessun Km/Cad da inviare.`;
  }
}

/* Ridisegna badge "Su Jira", bordo dei campi Km/Cad e riepiloghi per squadra dallo stato in _cpData,
   senza un render completo (non fa perdere il focus agli input). */
function cpKmJiraRefreshDom() {
  const perSquadra = {};
  document.querySelectorAll('.cp-table .cp-kmj').forEach(b => {
    const st = cpKmJiraStato(_cpData[b.dataset.cpk], b.dataset.tk, b.dataset.operatore, cpCampoProduzione(String(b.dataset.cpk || '').split('|||')[0]));
    const d = CP_KMJ_STATI[st.stato];
    b.className = 'cp-kmj cp-kmj-' + d.cls;
    b.textContent = d.lbl;
    b.title = cpKmJiraTitolo(st, b.dataset.tk);
    b.dataset.stato = st.stato;
    b.dataset.haKm = (st.km != null || st.last != null) ? '1' : '';
    const tr = b.closest('tr'), sq = tr && tr.dataset.sqIdx;
    if (sq == null) return;
    const c = perSquadra[sq] || (perSquadra[sq] = { ok: 0, nessuna: 0, da_verificare: 0, da_aggiornare: 0, da_inviare: 0, senza_email: 0 });
    if (st.stato in c) c[st.stato]++;
  });
  document.querySelectorAll('.cp-table .cp-km-in').forEach(inp => {
    const tr = inp.closest('tr'), b = tr && tr.querySelector('.cp-kmj[data-tk="' + CSS.escape(inp.dataset.tk) + '"]');
    const stato = b ? b.dataset.stato : '';
    inp.classList.toggle('cp-km-agg', stato === 'da_aggiornare');
    inp.classList.toggle('cp-km-inv', stato === 'da_inviare' || stato === 'senza_email');
    inp.classList.toggle('cp-km-ver', stato === 'da_verificare');
    // Correzione a mano (v18.314.0): i reimport da board/report non la sovrascrivono.
    const man = cpKmMeta(_cpData[inp.dataset.cpk], inp.dataset.tk).fonte === 'manuale';
    inp.classList.toggle('cp-km-man', man);
    inp.title = (inp.dataset.tk || '') + (man ? ' · ✋ corretto a mano: i reimport dalla board o dal report non lo sovrascrivono' : '');
  });
  const giorniSq = cpKmJiraGiorniMancanti();
  document.querySelectorAll('.cp-table .cp-kmj-sum').forEach(el => {
    const c = perSquadra[el.dataset.sqIdx];
    const pend = c ? c.da_verificare + c.da_aggiornare + c.da_inviare + c.senza_email : 0;
    if (!c || (!pend && !c.ok && !c.nessuna)) { el.innerHTML = ''; el.className = 'cp-kmj-sum no-print'; el.title = ''; return; }
    const manc = giorniSq[el.dataset.sqIdx] || [];
    const mancTxt = manc.length ? 'ancora da sincronizzare: ' + manc.map(d => d.lbl + (d.parziale ? ' (in parte)' : '')).join(', ') : '';
    const mancTitle = manc.length
      ? '\n\nGiorni pianificati ancora senza KM su Jira:\n' + manc.map(d => '• ' + d.lbl + ' — ' + d.dettaglio).join('\n')
      : '';
    if (!pend && !manc.length) {
      el.className = 'cp-kmj-sum no-print ok';
      el.textContent = '✓ KM verificati e allineati su Jira';
      el.title = 'Tutti i Km/Cad di questa squadra vengono da un report o sono stati confermati, e sono già su Jira (' + c.ok + ' ticket)' +
        (c.nessuna ? '; ' + c.nessuna + ' ticket senza produzione (✓ Nessuna, niente da inviare)' : '');
      return;
    }
    if (!pend) {
      el.className = 'cp-kmj-sum no-print parz';
      el.textContent = '✓ KM allineati su Jira · ' + mancTxt;
      el.title = 'I Km/Cad presenti (' + c.ok + ' ticket) sono verificati e già su Jira, ma la settimana non è completa.' + mancTitle + '\n\nClic qui per andare al primo giorno da sincronizzare.';
      return;
    }
    const parti = [];
    if (c.ok) parti.push(c.ok + ' ✓');
    if (c.da_verificare) parti.push(c.da_verificare + ' da verificare');
    if (c.da_aggiornare) parti.push(c.da_aggiornare + ' da aggiornare');
    if (c.da_inviare) parti.push(c.da_inviare + ' da inviare');
    if (c.senza_email) parti.push(c.senza_email + ' senza email');
    el.className = 'cp-kmj-sum no-print pend';
    el.textContent = 'KM su Jira: ' + parti.join(' · ') + (mancTxt ? ' · ' + mancTxt : '');
    el.title = 'Km/Cad di questa squadra non ancora verificati o non ancora su Jira.\n«Da verificare» = letti da Jira (valore dell\'operatore): carica il report o confermali. Gli altri si inviano con 🔄 Sincronizza squadra.' + mancTitle + '\n\nClic qui per andare al primo in sospeso.';
  });
}

/* Giorni pianificati di ogni squadra ancora senza KM su Jira: righe operatore in cui nessun ticket ha un
   Km/Cad (né un valore già inviato). Serve a non dire «allineati» quando il report copre solo i primi
   giorni della settimana. Segna le righe scoperte con data-km-senza (per il clic sul riepilogo).
   Va chiamata dopo aver aggiornato data-ha-km sui badge. → { sqKey: [{ g, lbl, parziale, dettaglio }] } */
function cpKmJiraGiorniMancanti() {
  const lbl = {};
  document.querySelectorAll('.cp-table tr.cp-tr-day[data-giorno]').forEach(tr => {
    lbl[tr.dataset.sqIdx + '|' + tr.dataset.giorno] = tr.dataset.lbl || '';
  });
  // Giorno passato senza nessun ticket Jira (nessuno ha lavorato: maltempo, fermo…) e con il report
  // caricato a 0 ore: nessuna produzione, giorno compilato (non c'è un sottotask su cui segnarlo).
  const lunedi = isoWeekToMonday(pwAnno, pwWeek);
  const oggi = new Date();
  const oggiISO = `${oggi.getFullYear()}-${String(oggi.getMonth() + 1).padStart(2, '0')}-${String(oggi.getDate()).padStart(2, '0')}`;
  const passato = g => {
    const d = new Date(lunedi);
    d.setUTCDate(lunedi.getUTCDate() + Number(g));
    return d.toISOString().slice(0, 10) < oggiISO;
  };
  const giorni = {};   // sqKey → g → { righe, senza: [{ nome, motivo }] }
  document.querySelectorAll('.cp-table tr[data-cpk]').forEach(tr => {
    const sq = tr.dataset.sqIdx;
    if (sq == null) return;
    const g = String(tr.dataset.cpk || '').split('|||')[3];
    const badges = tr.querySelectorAll('.cp-kmj');
    const cell = _cpData[tr.dataset.cpk];
    const fermo = !badges.length && cell && cell.ore_report != null && Number(cell.ore_report) === 0 && passato(g);
    const coperto = fermo || [...badges].some(b => b.dataset.haKm === '1');
    if (coperto) delete tr.dataset.kmSenza; else tr.dataset.kmSenza = '1';
    const perG = giorni[sq] || (giorni[sq] = {});
    const d = perG[g] || (perG[g] = { righe: 0, senza: [] });
    d.righe++;
    if (!coperto) d.senza.push({ nome: tr.dataset.operatore || '', motivo: badges.length ? 'km' : 'ticket' });
  });
  const MOTIVI = { ticket: 'nessun ticket letto da Jira', km: 'ticket senza Km/Cad (report non caricato)' };
  const out = {};
  Object.keys(giorni).forEach(sq => {
    out[sq] = Object.keys(giorni[sq]).map(Number).sort((a, b) => a - b)
      .filter(g => giorni[sq][g].senza.length)
      .map(g => {
        const d = giorni[sq][g];
        const parziale = d.senza.length < d.righe;
        const perMotivo = {};
        d.senza.forEach(x => (perMotivo[x.motivo] || (perMotivo[x.motivo] = [])).push(x.nome));
        const motivi = Object.keys(perMotivo);
        const dettaglio = (!parziale && motivi.length === 1)
          ? (d.righe > 1 ? 'tutti: ' : perMotivo[motivi[0]][0] + ': ') + MOTIVI[motivi[0]]
          : motivi.map(m => perMotivo[m].join(', ') + ': ' + MOTIVI[m]).join(' · ');
        return { g, lbl: lbl[sq + '|' + g] || ('giorno ' + (g + 1)), parziale, dettaglio };
      });
  });
  return out;
}

/* Clic sul riepilogo della squadra: apre la squadra se chiusa e va alla prima riga in sospeso,
   altrimenti alla prima riga di un giorno ancora senza KM. */
function cpKmJiraVaiPrimo(sqKey) {
  const b = [...document.querySelectorAll('.cp-table .cp-kmj')].find(x => {
    const tr = x.closest('tr');
    return tr && tr.dataset.sqIdx === String(sqKey) && CP_KMJ_IN_SOSPESO.includes(x.dataset.stato);
  });
  const tr = b ? b.closest('tr')
    : [...document.querySelectorAll('.cp-table tr[data-cpk][data-km-senza="1"]')].find(x => x.dataset.sqIdx === String(sqKey));
  if (!tr) return;
  if (_collapseSets('cp').comm.has(tr.dataset.commIdx)) cpToggleComm(Number(tr.dataset.commIdx));
  if (_collapseSets('cp').sq.has(String(sqKey))) cpToggleSq(String(sqKey));
  tr.scrollIntoView({ behavior: 'smooth', block: 'center' });
  tr.classList.remove('cpa-flash');
  void tr.offsetWidth;
  tr.classList.add('cpa-flash');
  setTimeout(() => tr.classList.remove('cpa-flash'), 4000);
}

// Click sull'indicatore "Su Jira" di un singolo ticket: non attivabile a mano,
// azzerabile solo con conferma (rimuove lo storico di scrittura per quel ticket).
async function cpJiraFlagTicketClick(ev, commessa, squadra, operatore, giorno, ticketKey) {
  if (ev && ev.preventDefault) ev.preventDefault();
  const k = `${commessa}|||${squadra}|||${operatore}|||${giorno}`;
  const cell = _cpData[k] || {};
  const lastMap = (cell.km_last_by_ticket && typeof cell.km_last_by_ticket === 'object') ? cell.km_last_by_ticket : {};
  const cur = lastMap[ticketKey] != null;
  const st0 = cpKmJiraStato(cell, ticketKey, operatore, cpCampoProduzione(commessa));

  if (st0.stato === 'da_verificare') {
    if (!sbGuardWrite()) return;
    const ok = await showConfirmAsync(
      `Il Km/Cad ${st0.km} del ticket ${ticketKey} è stato letto da Jira (di solito è il valore messo dall'operatore per chiudere il ticket).\n\n` +
      `Confermi che ${st0.km} è la produzione reale? Se non lo è, scrivi il valore giusto nel campo Km/Cad (o carica il report).`,
      'Confermo ' + st0.km);
    if (!ok) return;
    cpKmMetaSet(_cpData[k] || (_cpData[k] = {}), ticketKey, { fonte: 'manuale' });
    await cpKmMetaSalva(commessa, squadra, operatore, giorno);
    cpKmJiraRefreshDom();
    return;
  }

  if (!cur) {
    const st = st0;
    showAlertModal(st.stato === 'senza_email'
      ? `${operatore} non ha un'email assegnata: la sincronizzazione lo salta e il Km/Cad del ticket ${ticketKey} non può essere inviato a Jira. Assegna l'email dalla tab "Email/operatore".`
      : st.stato === 'da_inviare'
        ? `Il Km/Cad ${st.km} del ticket ${ticketKey} non è ancora su Jira.\n\nPremi 🔄 Sincronizza squadra (o Sincronizza da Jira) per inviarlo all'Actual Production.`
        : `Nessun Km/Cad da inviare per il ticket ${ticketKey}. Lo stato si aggiorna da solo dopo la scrittura su Jira.`);
    return;
  }
  if (!sbGuardWrite()) return;

  const ok = await showConfirmAsync(
    `Vuoi azzerare lo storico di scrittura su Jira per il ticket ${ticketKey}?\n\n` +
    'Alla prossima sincronizzazione l\'INTERO valore KM/CAD di quel ticket verrà nuovamente SOMMATO all\'Actual Production ' +
    '(non solo la differenza). Usa questa opzione solo se hai azzerato il campo su Jira manualmente.',
    'Azzera storico');
  if (!ok) return;

  if (!_cpData[k]) _cpData[k] = {};
  if (!_cpData[k].km_last_by_ticket || typeof _cpData[k].km_last_by_ticket !== 'object') _cpData[k].km_last_by_ticket = {};
  delete _cpData[k].km_last_by_ticket[ticketKey];
  cpKmMetaSet(_cpData[k], ticketKey, { campoLast: null });
  const newLastMap = _cpData[k].km_last_by_ticket;
  const lastSum = cpSumKm(newLastMap);

  if (_sbClient && _sbUser) {
    try {
      const { error } = await _sbClient
        .from('controllo_produzione')
        .update({
          km_last_by_ticket: newLastMap,
          km_meta_by_ticket: _cpData[k].km_meta_by_ticket || {},
          km_jira_last: lastSum,
          km_jira_uploaded: lastSum != null,
          updated_at: new Date().toISOString(),
          updated_by: _sbUser?.email || null,
        })
        .eq('anno', pwAnno).eq('week', pwWeek)
        .eq('commessa', commessa).eq('squadra', squadra)
        .eq('operatore', operatore).eq('giorno', giorno);
      if (error) throw error;
    } catch (e) {
      console.error('cpJiraFlagTicketClick error:', e);
      showAlertModal('Errore nell\'azzerare lo storico: ' + (e.message || e));
      return;
    }
  }

  pwControlloRender();
  pwApplyProduzioneColors();
}

// Rilegge manualmente l'Actual Production di UN ticket da Jira, anche se è già
// stato adottato in precedenza (bypassa lo skip "già valorizzato localmente" della
// sync automatica). Serve per il caso in cui il valore sia stato modificato a mano
// su Jira dopo che questa app l'aveva già letto/scritto: la sync normale non lo
// rileggerebbe mai più, perché applica solo il DELTA rispetto al valore adottato.
async function cpRereadTicket(ev, commessa, squadra, operatore, giorno, dataGiorno, cantiere, attivita, ticketKey) {
  if (ev && ev.preventDefault) ev.preventDefault();
  if (!sbGuardWrite()) return;
  if (!_sbClient || !_sbUser) { showAlertModal('Rilettura non disponibile in modalità offline.'); return; }

  const ok = await showConfirmAsync(
    `Rileggere ora da Jira l'Actual Production del ticket ${ticketKey}?\n\n` +
    `Il valore locale "Km/Cad" di questo ticket verrà sostituito con quello letto ora da Jira (campo "${cpCampoProduzione(commessa)}") e considerato verificato. ` +
    'Usa questa opzione se hai modificato il valore direttamente su Jira dopo che l\'app lo aveva già adottato.',
    'Rileggi da Jira');
  if (!ok) return;

  const k = `${commessa}|||${squadra}|||${operatore}|||${giorno}`;
  const status = document.getElementById('cp-status');
  if (status) status.textContent = '⏳ Rilettura Actual Production…';

  try {
    await cpCampoProdLoad();
    const campo = cpCampoProduzione(commessa);
    const { data: rData, error: rErr } = await _sbClient.functions.invoke('jira-update-production', {
      body: { reads: [{ issueKey: ticketKey, campo }] },
    });
    if (rErr) throw new Error(await _cpEdgeErr(rErr, 'jira-update-production'));
    if (rData && rData.error) throw new Error(rData.error);

    const v = (rData && rData.values) ? rData.values[ticketKey] : null;
    if (v == null || !isFinite(Number(v)) || Number(v) <= 0) {
      if (status) status.textContent = '';
      showAlertModal(`Nessun valore leggibile per ${ticketKey} (campo "${campo}" vuoto o non valido su Jira).`);
      return;
    }
    const val = Math.round(Number(v) * 1000) / 1000;

    if (!_cpData[k]) _cpData[k] = {};
    if (!_cpData[k].km_by_ticket || typeof _cpData[k].km_by_ticket !== 'object') _cpData[k].km_by_ticket = {};
    if (!_cpData[k].km_last_by_ticket || typeof _cpData[k].km_last_by_ticket !== 'object') _cpData[k].km_last_by_ticket = {};
    _cpData[k].km_by_ticket[ticketKey] = val;
    _cpData[k].km_last_by_ticket[ticketKey] = val; // adottato di nuovo: delta futuro = 0
    cpKmMetaSet(_cpData[k], ticketKey, { fonte: 'manuale', campoLast: campo, reportUtenze: null });
    _cpData[k].km_cad = cpSumKm(_cpData[k].km_by_ticket);

    const record = cpBuildRecord(commessa, squadra, operatore, giorno, cpDataISO(dataGiorno), cantiere, attivita);
    const { error: upErr } = await _sbClient
      .from('controllo_produzione')
      .upsert(record, { onConflict: 'anno,week,commessa,squadra,operatore,giorno' });
    if (upErr) throw upErr;

    if (status) status.textContent = '';
    pwControlloRender();
    pwApplyProduzioneColors();
  } catch (e) {
    console.error('cpRereadTicket error:', e);
    if (status) status.textContent = '⚠ Errore rilettura';
    showAlertModal('Errore durante la rilettura da Jira: ' + (e.message || e));
  }
}


/* Indicatore «sto lavorando» per le finestre che scrivono o leggono su Jira (v18.267.0): spinner,
   testo e secondi trascorsi. Ogni elemento con data-cp-t0 (ms) mostra i secondi da allora; un solo
   timer per tutta la pagina, che si ferma da solo quando non ce ne sono più. t0 va tenuto da chi
   ridisegna, così il conteggio non riparte a ogni render. */
let _cpAttesaTimer = null;
function cpAttesaHtml(testo, t0) {
  _cpAttesaAvvia();
  const da = Number(t0) || Date.now(), s = Math.floor((Date.now() - da) / 1000);
  return '<span class="cp-attesa"><span class="cp-attesa-spin"></span><span>' + esc(testo) + '</span>' +
    '<span class="cp-attesa-sec" data-cp-t0="' + da + '">' + (s >= 1 ? s + ' s' : '') + '</span></span>';
}
function _cpAttesaAvvia() {
  if (_cpAttesaTimer) return;
  _cpAttesaTimer = setInterval(() => {
    const els = document.querySelectorAll('[data-cp-t0]');
    if (!els.length) { clearInterval(_cpAttesaTimer); _cpAttesaTimer = null; return; }
    const ora = Date.now();
    els.forEach(el => {
      const s = Math.floor((ora - Number(el.dataset.cpT0)) / 1000);
      el.textContent = s >= 1 ? s + ' s' : '';
    });
  }, 500);
}

/* Nomi degli operatori della squadra (tutta la settimana, senza doppioni) accanto al nome della squadra:
   si trovano a colpo d'occhio anche a squadra chiusa. `data-n` = nome in minuscolo, usato da cpSearchOp
   per evidenziare chi corrisponde alla ricerca. */
function cpSqOperatoriHtml(sq) {
  const visti = new Set(), nomi = [];
  (sq.giorni || []).forEach(gb => (gb.ops || []).forEach(o => {
    const n = (o.nome || '').trim();
    if (n && !visti.has(n.toLowerCase())) { visti.add(n.toLowerCase()); nomi.push(n); }
  }));
  if (!nomi.length) return '';
  nomi.sort((a, b) => a.localeCompare(b, 'it'));
  return '<span class="cp-sq-ops" title="Operatori della squadra questa settimana">' +
    nomi.map(n => '<span class="cp-sq-op" data-n="' + esc(n.toLowerCase()) + '">' + esc(n) + '</span>').join('') + '</span>';
}
