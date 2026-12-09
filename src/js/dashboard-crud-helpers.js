/* ===================== CRUD ===================== */
function openModal(html) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="modal-backdrop"><div class="bg-white rounded-lg shadow-xl w-full max-w-md mx-4 p-5">${html}</div></div>`;
}
function closeModal() { document.getElementById('modal-root').innerHTML = ''; }

function openCommessaModal(id) {
  const c = id ? state.pipeline.find(p => p.id === id) : { id:'p_new_'+Date.now(), cliente:'', progetto:'', industry: INDUSTRIES[0], inizio:'', fine:'', risorse_necessarie:1, skills:[], attestati_richiesti:[], dpi_richiesti:[], email_referente:'', regione:'', provincia:'' };
  const regioneIniziale = c.regione || (c.provincia && provinciaInfo(c.provincia)?.regione) || '';
  const cAttReq = c.attestati_richiesti || [];
  const cDpiReq = c.dpi_richiesti || [];
  const cSkills = c.skills || [];
  // Bozza del fabbisogno per skill: vive solo in questo modal e si salva con "Salva"
  // insieme al resto, cosi' funziona anche su una commessa nuova (non ancora in state).
  let fabbDraft = fabbisognoClona(c.fabbisogno_dettagliato);
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="modal-backdrop"><div class="bg-white rounded-lg shadow-xl w-full max-w-2xl mx-4 my-8 p-5 max-h-[90vh] overflow-y-auto">
    <h3 class="font-semibold text-slate-900 mb-3">${id?'Modifica':'Nuova'} commessa pipeline</h3>
    <div class="space-y-2">
      <label class="block text-xs"><span class="text-slate-600">Cliente</span><input id="m-cliente" class="mt-0.5 w-full border border-slate-300 rounded px-2 py-1.5 text-sm" value="${(c.cliente||'').replace(/"/g, '&quot;')}"></label>
      <label class="block text-xs"><span class="text-slate-600">Progetto</span><input id="m-progetto" class="mt-0.5 w-full border border-slate-300 rounded px-2 py-1.5 text-sm" value="${(c.progetto||'').replace(/"/g, '&quot;')}"></label>
      <label class="block text-xs"><span class="text-slate-600">Email referente tecnico <span class="text-red-500">*</span> <span class="text-slate-400 font-normal">(una o più, separate da virgola)</span></span><input id="m-email-ref" type="text" placeholder="mario.rossi@cliente.it, luigi.bianchi@cliente.it" class="mt-0.5 w-full border border-slate-300 rounded px-2 py-1.5 text-sm" value="${(c.email_referente||'').replace(/"/g, '&quot;')}"></label>
      <label class="block text-xs"><span class="text-slate-600">Industry</span>
        <select id="m-industry" class="mt-0.5 w-full border border-slate-300 rounded px-2 py-1.5 text-sm">
          ${INDUSTRIES.map(i => `<option ${i===c.industry?'selected':''}>${i}</option>`).join('')}
        </select>
      </label>
      <div class="grid grid-cols-2 gap-2">
        <label class="block text-xs"><span class="text-slate-600">Data inizio</span><input id="m-inizio" type="date" class="mt-0.5 w-full border border-slate-300 rounded px-2 py-1.5 text-sm" value="${c.inizio?c.inizio.slice(0,10):''}"></label>
        <label class="block text-xs"><span class="text-slate-600">Data fine</span><input id="m-fine" type="date" class="mt-0.5 w-full border border-slate-300 rounded px-2 py-1.5 text-sm" value="${c.fine?c.fine.slice(0,10):''}"></label>
      </div>
      <div class="grid grid-cols-2 gap-2">
        <label class="block text-xs"><span class="text-slate-600">Regione di lavorazione <span class="text-slate-400 font-normal">(usata per suggerire gli operatori più vicini)</span></span>
          <select id="m-regione" class="mt-0.5 w-full border border-slate-300 rounded px-2 py-1.5 text-sm">
            <option value="">(non specificata)</option>
            ${REGIONI_ITALIA.map(r => `<option value="${esc(r)}" ${r===regioneIniziale?'selected':''}>${esc(r)}</option>`).join('')}
          </select>
        </label>
        <label class="block text-xs"><span class="text-slate-600">Provincia <span class="text-slate-400 font-normal">(facoltativa)</span></span>
          <select id="m-provincia" class="mt-0.5 w-full border border-slate-300 rounded px-2 py-1.5 text-sm"></select>
        </label>
      </div>
      <label class="block text-xs"><span class="text-slate-600">Risorse necessarie</span>
        <div class="flex items-center gap-2 mt-0.5">
          <input id="m-risorse" type="number" min="1" class="flex-1 border border-slate-300 rounded px-2 py-1.5 text-sm" value="${c.risorse_necessarie||1}">
          <button type="button" id="m-btn-fabbisogno" class="px-2 py-1.5 text-xs bg-teal-50 text-teal-700 border border-teal-200 rounded hover:bg-teal-100 whitespace-nowrap" title="Definisci quanti operatori per skill">🎯 Dettaglio skill</button>
        </div>
        <div id="m-fabb-summary">${fabbisognoSummaryHtml(fabbDraft, false)}</div>
      </label>
      <div>
        <div class="text-xs text-slate-600 mb-1 font-medium">Skill richieste</div>
        <div class="grid grid-cols-3 gap-1 p-2 bg-slate-50 rounded border border-slate-200">
          ${SKILLS.map(s => `<label class="flex items-center gap-1 text-xs hover:bg-white rounded px-1 cursor-pointer"><input type="checkbox" class="m-skill" value="${s}" ${cSkills.includes(s)?'checked':''}>${s}</label>`).join('')}
        </div>
      </div>
      <div>
        <div class="flex items-center justify-between mb-1">
          <div class="text-xs text-slate-600 font-medium">Attestati e certificazioni richiesti</div>
          <div class="flex gap-1">
            <button type="button" id="m-att-all" class="text-[10px] px-2 py-0.5 bg-slate-100 text-slate-700 rounded border border-slate-300 hover:bg-slate-200">Tutti</button>
            <button type="button" id="m-att-none" class="text-[10px] px-2 py-0.5 bg-slate-100 text-slate-700 rounded border border-slate-300 hover:bg-slate-200">Nessuno</button>
          </div>
        </div>
        <div class="grid grid-cols-2 gap-1 p-2 bg-purple-50 rounded border border-purple-200">
          ${ATTESTATI.map(a => `<label class="flex items-center gap-1 text-xs hover:bg-white rounded px-1 cursor-pointer"><input type="checkbox" class="m-att" value="${a.replace(/"/g, '&quot;')}" ${cAttReq.includes(a)?'checked':''}><span>${a}</span></label>`).join('')}
        </div>
      </div>
      <div id="m-reqmin"></div>
      <div>
        <div class="flex items-center justify-between mb-1">
          <div class="text-xs text-slate-600 font-medium">DPI richiesti</div>
          <div class="flex gap-1">
            <button type="button" id="m-dpi-all" class="text-[10px] px-2 py-0.5 bg-slate-100 text-slate-700 rounded border border-slate-300 hover:bg-slate-200">Tutti</button>
            <button type="button" id="m-dpi-none" class="text-[10px] px-2 py-0.5 bg-slate-100 text-slate-700 rounded border border-slate-300 hover:bg-slate-200">Nessuno</button>
          </div>
        </div>
        <div class="grid grid-cols-2 gap-1 p-2 bg-yellow-50 rounded border border-yellow-200">
          ${(state.dpi_disponibili || []).map(d => `<label class="flex items-center gap-1 text-xs hover:bg-white rounded px-1 cursor-pointer"><input type="checkbox" class="m-dpi" value="${esc(d)}" ${cDpiReq.includes(d)?'checked':''}><span>${esc(d)}</span></label>`).join('')}
          ${(state.dpi_disponibili || []).length === 0 ? '<div class="text-[10px] text-yellow-700 italic col-span-2">Catalogo DPI vuoto: aggiungi i tipi di DPI dalla sezione “🦺 DPI &amp; scadenze”.</div>' : ''}
        </div>
      </div>
    </div>
    <div class="flex justify-end gap-2 mt-4">
      <button onclick="closeModal()" class="px-3 py-1.5 text-sm border border-slate-300 rounded">Annulla</button>
      <button id="m-save" class="px-3 py-1.5 text-sm bg-teal-600 text-white rounded hover:bg-teal-700">Salva</button>
    </div>
  </div></div>`;

  function rebuildProvinciaOptionsCommessa(preselect) {
    const regioneSel = document.getElementById('m-regione').value;
    const provSel = document.getElementById('m-provincia');
    if (!regioneSel) {
      provSel.innerHTML = '<option value="">(seleziona prima una regione)</option>';
      provSel.disabled = true;
      return;
    }
    provSel.disabled = false;
    const value = preselect !== undefined ? preselect : provSel.value;
    provSel.innerHTML = '<option value="">(non specificata)</option>' +
      provinceDiRegione(regioneSel).map(p => `<option value="${p.sigla}" ${p.sigla===value?'selected':''}>${esc(p.nome)} (${p.sigla})</option>`).join('');
  }
  rebuildProvinciaOptionsCommessa(c.provincia || '');
  document.getElementById('m-regione').onchange = () => rebuildProvinciaOptionsCommessa('');

  document.getElementById('m-att-all').onclick = () => document.querySelectorAll('.m-att').forEach(x => x.checked = true);
  document.getElementById('m-att-none').onclick = () => document.querySelectorAll('.m-att').forEach(x => x.checked = false);
  document.getElementById('m-dpi-all').onclick = () => document.querySelectorAll('.m-dpi').forEach(x => x.checked = true);
  document.getElementById('m-dpi-none').onclick = () => document.querySelectorAll('.m-dpi').forEach(x => x.checked = false);
  const reqMinEd = staReqMinEditor('m-reqmin', '.m-skill', '.m-att', c, ['m-att-all', 'm-att-none']);
  // Il dettaglio skill si apre SOPRA questo modal (non al suo posto): i campi gia'
  // compilati restano nel DOM. Chiuderlo e riaprirlo perdeva tutto, e su una commessa
  // nuova non riapriva nulla perche' la commessa non e' ancora in state.pipeline.
  document.getElementById('m-btn-fabbisogno').onclick = () => {
    const cliente = document.getElementById('m-cliente').value.trim();
    const progetto = document.getElementById('m-progetto').value.trim();
    openFabbisognoModal({
      nomeDisplay: [cliente, progetto].filter(Boolean).join(' — ') || 'Nuova commessa',
      inizio: document.getElementById('m-inizio').value,
      fine: document.getElementById('m-fine').value,
      attestatiRichiesti: [...document.querySelectorAll('.m-att:checked')].map(x => x.value),
      regione: document.getElementById('m-regione').value,
      provincia: document.getElementById('m-provincia').value,
      righe: fabbDraft,
      onSave: (righe, tot) => {
        fabbDraft = righe;
        document.getElementById('m-risorse').value = tot;
        document.getElementById('m-fabb-summary').innerHTML = fabbisognoSummaryHtml(fabbDraft, true);
      },
    });
  };

  document.getElementById('m-save').onclick = async () => {
    if (!sbGuardWrite()) return;
    const emailRefList = parseEmailList(document.getElementById('m-email-ref').value);
    if (!emailRefList) { showAlertModal('Email referente tecnico obbligatoria: inserisci una o più email valide separate da virgola.'); return; }
    const newC = {
      id: c.id,
      cliente: document.getElementById('m-cliente').value.trim(),
      progetto: document.getElementById('m-progetto').value.trim(),
      email_referente: emailRefList.join(', '),
      industry: document.getElementById('m-industry').value,
      inizio: document.getElementById('m-inizio').value,
      fine: document.getElementById('m-fine').value,
      regione: document.getElementById('m-regione').value,
      provincia: document.getElementById('m-provincia').value,
      risorse_necessarie: parseInt(document.getElementById('m-risorse').value)||0,
      skills: [...document.querySelectorAll('.m-skill:checked')].map(x => x.value),
      attestati_richiesti: [...document.querySelectorAll('.m-att:checked')].map(x => x.value),
      requisiti_min: reqMinEd.leggi(),
      dpi_richiesti: [...document.querySelectorAll('.m-dpi:checked')].map(x => x.value),
      fabbisogno_dettagliato: fabbDraft,
    };
    if (!newC.progetto || !newC.cliente) { showAlertModal('Cliente e Progetto sono obbligatori.'); return; }
    if (id) { Object.assign(state.pipeline.find(p => p.id === id), newC); await saveState('Modifica commessa pipeline', {commessa: newC.progetto, cliente: newC.cliente}); }
    else { state.pipeline.push(newC); await saveState('Nuova commessa pipeline', {commessa: newC.progetto, cliente: newC.cliente}); }
    renderAll(); closeModal();
  };
}

/* ===================== FABBISOGNO DETTAGLIATO PER SKILL =====================
   Sotto-modal condiviso tra commesse pipeline e commesse attive. Si apre come layer
   aggiuntivo in #modal-root SOPRA il modal della commessa, senza sostituirlo: i campi
   non ancora salvati restano intatti. Non scrive state: "Applica" passa le righe a
   opts.onSave, e la commessa le persiste col proprio "Salva".
   opts: { nomeDisplay, inizio, fine, attestatiRichiesti, regione, provincia, righe, onSave(righe, tot) }
   Il contesto (date, attestati, zona) e' quello attualmente nel form, non quello salvato.
*/
function fabbisognoClona(righe) {
  return (righe || []).map(r => ({ quantita: parseInt(r.quantita) || 1, skills: [...(r.skills || [])] }));
}

function fabbisognoSummaryHtml(righe, daSalvare) {
  if (!(righe || []).length) return '';
  return '<div class="mt-1 text-[10px] text-teal-700 bg-teal-50 rounded px-2 py-1 border border-teal-100">Fabbisogno dettagliato: ' +
    esc(righe.map(r => r.quantita + '× ' + ((r.skills || []).length ? r.skills.join('+') : 'qualsiasi')).join(', ')) +
    (daSalvare ? ' <span class="text-amber-700 font-medium">· premi «Salva» per confermarlo</span>' : '') + '</div>';
}

function openFabbisognoModal(opts) {
  const nomeDisplay = opts.nomeDisplay || '';
  const inizio = opts.inizio, fine = opts.fine;
  const attestatiRichiesti = opts.attestatiRichiesti || [];
  const provinciaCommessa = opts.provincia || '';
  const regioneCommessa = opts.regione || '';

  // Clona fabbisogno in locale per editing
  let righe = fabbisognoClona(opts.righe);
  if (righe.length === 0) righe.push({ quantita: 1, skills: [] });

  function totaleRighe() { return righe.reduce((s, r) => s + (parseInt(r.quantita)||0), 0); }

  // Commessa attiva (opts.commessa): chi è già staffato nei mesi rimasti dell'anno mostrato,
  // per mostrare riga per riga quanti ne mancano (stesso conteggio del pannello, v18.381.0).
  const squadraStaff = opts.commessa ? _staSquadra(opts.commessa, Array.from({ length: 12 - meseCorrente() }, (_, k) => meseCorrente() + k)) : null;
  function testoTotale() {
    const tot = totaleRighe();
    if (!squadraStaff) return `Totale: ${tot} operatori`;
    const f = staFabbisogno({ fabbisogno_dettagliato: righe }, squadraStaff);
    return `Totale: ${tot} operatori · staffati ${f ? f.coperti : 0} · mancano ${f ? f.mancano : tot}`;
  }
  function aggiornaStaffati() {
    const totEl = layer.querySelector('#fb-totale');
    if (totEl) totEl.textContent = testoTotale();
    if (!squadraStaff) return;
    const f = staFabbisogno({ fabbisogno_dettagliato: righe }, squadraStaff);
    layer.querySelectorAll('.fb-staff').forEach(el => {
      const r = f && f.righe[parseInt(el.dataset.idx)];
      if (!r) { el.textContent = ''; return; }
      el.className = 'fb-staff sta-fabb-manca ' + r.livello;
      el.textContent = 'staffati ' + r.n + '/' + r.quantita + (r.mancano ? ' · mancano ' + r.mancano : ' · ✓ completo');
      el.title = r.chi.length ? 'Già staffati: ' + r.chi.join(', ') : 'Nessuno staffato con queste skill ' + staFabbPeriodoTesto();
    });
  }

  function suggestOperatoriPerRiga(riga) {
    const mesiC = inizio && fine ? monthsBetween(inizio, fine) : [];
    return getOperatoriAttivi().map(op => {
      const matchSkill = riga.skills.length === 0 || riga.skills.every(s => op.skills.includes(s));
      const sat = mesiC.length ? operatoreSatPeriodo(op, mesiC) : 0;
      const skillMancanti = riga.skills.filter(s => !op.skills.includes(s));
      const attestatiMancanti = attNonCoperti(op, attestatiRichiesti);
      const matchCompleto = matchSkill && attestatiMancanti.length === 0;
      // null = ne' regione ne' provincia della commessa (o provincia dell'operatore) note,
      // nessun criterio di vicinanza applicabile
      const distanza = distanzaLavorazione(regioneCommessa, provinciaCommessa, op.provincia, op.regione);
      return { op, matchSkill, matchCompleto, sat, skillMancanti, attestatiMancanti, distanza };
    })
    .filter(x => x.sat < 1.0 || x.matchCompleto) // mostra anche saturi se idonei al 100% (skill+attestati)
    .sort((a, b) => {
      // prima i validi (tutte le skill+attestati richiesti)
      if (a.matchCompleto !== b.matchCompleto) return a.matchCompleto ? -1 : 1;
      // poi chi e' nella stessa provincia/regione (o comunque piu' vicino) viene prima;
      // chi ha provincia sconosciuta va dopo chi e' geolocalizzato ma lontano
      if (a.distanza !== b.distanza) {
        if (a.distanza === null) return 1;
        if (b.distanza === null) return -1;
        if (a.distanza !== b.distanza) return a.distanza - b.distanza;
      }
      // infine, in generale, ordine alfabetico
      return a.op.nome_esteso.localeCompare(b.op.nome_esteso);
    })
    .slice(0, 6);
  }

  const root = document.getElementById('modal-root');
  const layer = document.createElement('div');
  layer.className = 'modal-backdrop';
  const chiudi = () => layer.remove();

  function renderRighe() {
    const wrap = layer.querySelector('#fb-righe');
    if (!wrap) return;
    const tot = totaleRighe();
    wrap.innerHTML = righe.map((riga, idx) => {
      const candidati = suggestOperatoriPerRiga(riga);
      const skillsLabel = riga.skills.length > 0
        ? riga.skills.map(s => `<span class="skill-badge req text-[9px]">${s}</span>`).join('')
        : '<span class="text-[10px] text-slate-400 italic">nessuna skill specifica</span>';

      const candidatiHtml = candidati.length === 0
        ? `<div class="text-[10px] text-red-600 mt-1 pl-1">⚠ Nessun operatore disponibile — valuta assunzione</div>`
        : candidati.map(({op, matchSkill, matchCompleto, sat, skillMancanti, attestatiMancanti, distanza}) => {
            const satPct = Math.round(sat*100);
            const satCls = sat < 0.5 ? 'text-emerald-700' : sat < 0.85 ? 'text-amber-600' : 'text-red-600';
            const skillBadge = matchSkill
              ? `<span class="text-[9px] bg-emerald-100 text-emerald-700 px-1 rounded">✓ skill OK</span>`
              : `<span class="text-[9px] bg-red-100 text-red-700 px-1 rounded">manca skill: ${skillMancanti.join(', ')}</span>`;
            const attBadge = attestatiMancanti.length > 0
              ? '<span class="text-[9px] bg-purple-100 text-purple-700 px-1 rounded" title="Attestati richiesti dalla commessa, mancanti o scaduti">manca attestato: ' + esc(attestatiMancanti.map(a => attEtichettaMancanza(op, a)).join(', ')) + '</span>'
              : '';
            const geoBadge = distanza === null ? '' : distanza === 0
              ? (provinciaCommessa
                  ? `<span class="text-[9px] bg-sky-100 text-sky-700 px-1 rounded" title="Stessa provincia della commessa">📍 stessa provincia</span>`
                  : `<span class="text-[9px] bg-sky-100 text-sky-700 px-1 rounded" title="Stessa regione della commessa">📍 stessa regione</span>`)
              : `<span class="text-[9px] bg-sky-50 text-sky-700 px-1 rounded" title="Distanza dalla zona di lavorazione della commessa">📍 ~${Math.round(distanza)} km</span>`;
            // Colore leggero del riquadro: verde chi ha tutti i requisiti, ambra chi no —
            // per distinguerli a colpo d'occhio senza appesantire la lista.
            const cardCls = matchCompleto ? 'bg-emerald-50/60 border-emerald-200' : 'bg-amber-50/60 border-amber-200';
            return `<div class="flex items-center justify-between px-2 py-1 ${cardCls} rounded border text-[10px]">
              <span class="font-medium text-slate-800">${esc(op.nome_esteso)}</span>
              <span class="flex items-center gap-1 flex-wrap justify-end">${skillBadge} ${attBadge} ${geoBadge} <span class="${satCls} font-medium">${satPct}% sat</span></span>
            </div>`;
          }).join('');

      return `<div class="fb-riga border border-slate-200 rounded-lg p-2.5 bg-slate-50" data-idx="${idx}">
        <div class="flex items-start gap-2 mb-2">
          <div class="flex flex-col items-center gap-1">
            <label class="text-[9px] text-slate-500 uppercase">N°</label>
            <input type="number" min="1" max="200" value="${riga.quantita||1}"
              class="w-14 text-center border border-slate-300 rounded px-1 py-1 text-sm font-bold bg-white fb-qty"
              data-idx="${idx}">
          </div>
          <div class="flex-1">
            <div class="text-[9px] text-slate-500 uppercase mb-1">operatori con skill</div>
            <div class="grid grid-cols-3 gap-1 p-1.5 bg-white rounded border border-slate-200">
              ${SKILLS.map(s => `<label class="flex items-center gap-1 text-[10px] cursor-pointer hover:bg-slate-50 rounded px-0.5">
                <input type="checkbox" class="fb-skill" data-idx="${idx}" value="${s}" ${(riga.skills||[]).includes(s)?'checked':''}>${s}
              </label>`).join('')}
            </div>
          </div>
          <button class="fb-del-riga text-slate-300 hover:text-red-500 text-lg leading-none mt-0.5" data-idx="${idx}" title="Rimuovi riga">×</button>
        </div>
        ${squadraStaff ? '<div class="mb-1"><span class="fb-staff" data-idx="' + idx + '"></span></div>' : ''}
        <div class="mt-1.5">
          <div class="text-[9px] text-slate-500 uppercase mb-1 font-medium">
            ${riga.skills.length > 0 ? '🎯 Operatori suggeriti · skill: ' + skillsLabel : '🎯 Operatori suggeriti (qualsiasi skill)'}
            ${attestatiRichiesti.length > 0 ? ' · attestati richiesti: <span class="text-purple-700 font-semibold">' + attestatiRichiesti.join(', ') + '</span>' : ''}
          </div>
          <div class="space-y-0.5">${candidatiHtml}</div>
        </div>
      </div>`;
    }).join('');

    // Totale e staffati per riga
    const totEl = layer.querySelector('#fb-totale');
    aggiornaStaffati();

    // Re-bind eventi
    // La quantita' non cambia i candidati: aggiorna solo il totale, senza ri-renderizzare
    // (rigenerare l'HTML a ogni tasto faceva perdere il focus al campo dopo la prima cifra).
    wrap.querySelectorAll('.fb-qty').forEach(inp => {
      inp.oninput = () => {
        righe[parseInt(inp.dataset.idx)].quantita = Math.max(1, parseInt(inp.value) || 1);
        aggiornaStaffati();
      };
    });
    wrap.querySelectorAll('.fb-skill').forEach(cb => {
      cb.onchange = () => {
        const idx = parseInt(cb.dataset.idx);
        const s = cb.value;
        if (cb.checked) { if (!righe[idx].skills.includes(s)) righe[idx].skills.push(s); }
        else { righe[idx].skills = righe[idx].skills.filter(x => x !== s); }
        renderRighe();
      };
    });
    wrap.querySelectorAll('.fb-del-riga').forEach(btn => {
      btn.onclick = () => { if (righe.length > 1) { righe.splice(parseInt(btn.dataset.idx), 1); renderRighe(); } };
    });
  }

  layer.innerHTML = `<div class="bg-white rounded-lg shadow-xl w-full max-w-2xl mx-4 my-8 p-5 max-h-[90vh] overflow-y-auto">
    <div class="flex items-center justify-between mb-1">
      <div>
        <h3 class="font-semibold text-slate-900">Fabbisogno dettagliato per skill</h3>
        <p class="text-xs text-slate-500">${esc(nomeDisplay)}</p>
      </div>
      <button type="button" id="fb-close" class="text-slate-400 hover:text-slate-700 text-xl">×</button>
    </div>
    <p class="text-[11px] text-blue-800 mb-3 bg-blue-50 border border-blue-100 rounded px-2 py-1.5">
      Definisci quanti operatori ti servono per ogni combinazione di skill. Per ogni riga vedrai i candidati interni ordinati per saturazione.
    </p>
    <div id="fb-righe" class="space-y-2 mb-3"></div>
    <div class="flex items-center justify-between">
      <button id="fb-add-riga" class="text-xs px-3 py-1.5 bg-teal-50 text-teal-700 border border-teal-200 rounded hover:bg-teal-100">+ Aggiungi riga</button>
      <span id="fb-totale" class="text-sm font-semibold text-slate-700"></span>
    </div>
    <div class="flex justify-end gap-2 mt-4 pt-3 border-t border-slate-200">
      <button type="button" id="fb-cancel" class="px-3 py-1.5 text-sm border border-slate-300 rounded">Annulla</button>
      <button type="button" id="fb-save" class="px-3 py-1.5 text-sm bg-teal-600 text-white rounded hover:bg-teal-700">Applica fabbisogno</button>
    </div>
  </div>`;
  root.appendChild(layer);

  renderRighe();

  layer.querySelector('#fb-close').onclick = chiudi;
  layer.querySelector('#fb-cancel').onclick = chiudi;
  layer.querySelector('#fb-add-riga').onclick = () => {
    righe.push({ quantita: 1, skills: [] });
    renderRighe();
  };
  layer.querySelector('#fb-save').onclick = () => {
    if (typeof opts.onSave === 'function') opts.onSave(righe, totaleRighe());
    chiudi();
  };
}

async function deleteCommessa(id) {
  if (!sbGuardWrite()) return;
  if (!await showConfirmAsync('Eliminare la commessa? Le assegnazioni verranno rimosse.', 'Elimina commessa')) return;
  const delC = state.pipeline.find(p => p.id === id);
  state.pipeline = state.pipeline.filter(p => p.id !== id);
  state.assegnazioni = state.assegnazioni.filter(a => a.commessa_id !== id);
  await saveState('Eliminazione commessa pipeline', {commessa: delC?.progetto||id}); renderAll();
}

async function promuoviCommessa(id) {
  if (!sbGuardWrite()) return;
  const c = state.pipeline.find(p => p.id === id);
  if (!c) return;
  if (!await showConfirmAsync(`Promuovere "${c.progetto}" a commessa attiva?`, 'Promuovi')) return;

  const nuovaAttiva = { id: 'ca_'+Date.now(), progetto: c.progetto, cliente: c.cliente };
  state.commesse_attive.push(nuovaAttiva);

  // Salva anche nei meta così pwGetCommesseValide() la trova subito. Porta con sé tutto
  // ciò che la commessa attiva sa usare (email referente obbligatoria, zona, DPI, dettaglio
  // skill), altrimenti andava reinserito a mano. risorse_necessarie solo col dettaglio skill:
  // da sola nelle attive "sovrascrive la stima automatica", in pipeline vale sempre almeno 1.
  if (!state.commesse_attive_meta[c.progetto]) {
    const fabb = fabbisognoClona(c.fabbisogno_dettagliato);
    state.commesse_attive_meta[c.progetto] = {
      cliente: c.cliente || '',
      industry: c.industry || '',
      inizio: c.inizio || '',
      fine: c.fine || '',
      note: '',
      email_referente: c.email_referente || '',
      regione: c.regione || '',
      provincia: c.provincia || '',
      skills: c.skills || [],
      attestati_richiesti: c.attestati_richiesti || [],
      requisiti_min: c.requisiti_min || {},
      dpi_richiesti: c.dpi_richiesti || [],
      fabbisogno_dettagliato: fabb,
      ...(fabb.length ? { risorse_necessarie: fabb.reduce((t, r) => t + r.quantita, 0) } : {}),
    };
  }

  const extra = (await sget('commesse_attive_extra')) || [];
  extra.push({ progetto: c.progetto, cliente: c.cliente });
  await sset('commesse_attive_extra', extra);

  state.pipeline = state.pipeline.filter(p => p.id !== id);
  state.assegnazioni = state.assegnazioni.filter(a => a.commessa_id !== id);
  await saveState();
  renderAll();
}

function openOperatoreModal(id) {
  const op = id ? state.operatori.find(o => o.id === id) : { id:'op_new_'+Date.now(), nome_breve:'', nome_esteso:'', nome:'', cognome:'', email:'', regione:'', provincia:'', comune_residenza:'', contratto_tipo:'indeterminato', data_inizio_rapporto:'', data_fine_rapporto:'', skills:[], attestati:[], attestati_dett:{}, dpi:[], dpi_dett:{}, limitazioni_dett:null, alloc_mensile:new Array(12).fill(0), data_aggiunta: new Date().toISOString().slice(0,10) };
  const opAtt = op.attestati || [];
  const regioneIniziale = op.regione || (op.provincia && provinciaInfo(op.provincia)?.regione) || '';
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="modal-backdrop"><div class="bg-white rounded-lg shadow-xl w-full max-w-2xl mx-4 my-8 p-5 max-h-[90vh] overflow-y-auto">
    <h3 class="font-semibold text-slate-900 mb-3">${id?'Modifica':'Nuovo'} operatore</h3>
    <div class="space-y-3">
      <label class="block text-xs"><span class="text-slate-600">Nome esteso</span><input id="mo-esteso" class="mt-0.5 w-full border border-slate-300 rounded px-2 py-1.5 text-sm" value="${(op.nome_esteso||'').replace(/"/g, '&quot;')}"></label>
      <div class="grid grid-cols-2 gap-2">
        <label class="block text-xs"><span class="text-slate-600">Nome <span class="text-slate-400 font-normal">(facolt., per sottotask Jira)</span></span>
          <input id="mo-nome" class="mt-0.5 w-full border border-slate-300 rounded px-2 py-1.5 text-sm" value="${(op.nome||'').replace(/"/g, '&quot;')}"></label>
        <label class="block text-xs"><span class="text-slate-600">Cognome <span class="text-slate-400 font-normal">(facolt., per sottotask Jira)</span></span>
          <input id="mo-cognome" class="mt-0.5 w-full border border-slate-300 rounded px-2 py-1.5 text-sm" value="${(op.cognome||'').replace(/"/g, '&quot;')}"></label>
      </div>
      <label class="block text-xs"><span class="text-slate-600">Email aziendale</span><input id="mo-email" type="email" placeholder="nome@eagleprojects.it" class="mt-0.5 w-full border border-slate-300 rounded px-2 py-1.5 text-sm" value="${(op.email||'').replace(/"/g, '&quot;')}"></label>
      <div class="grid grid-cols-2 gap-2">
        <label class="block text-xs"><span class="text-slate-600">Regione di provenienza</span>
          <select id="mo-regione" class="mt-0.5 w-full border border-slate-300 rounded px-2 py-1.5 text-sm">
            <option value="">— non specificata —</option>
            ${REGIONI_ITALIA.map(r => `<option value="${esc(r)}" ${r===regioneIniziale?'selected':''}>${esc(r)}</option>`).join('')}
          </select>
        </label>
        <label class="block text-xs"><span class="text-slate-600">Provincia <span class="text-slate-400 font-normal">(facoltativa)</span></span>
          <select id="mo-provincia" class="mt-0.5 w-full border border-slate-300 rounded px-2 py-1.5 text-sm"></select>
        </label>
      </div>
      <label class="block text-xs"><span class="text-slate-600">Comune di residenza <span class="text-slate-400 font-normal">(facoltativo, anche da import Excel)</span></span>
        <input id="mo-comune" class="mt-0.5 w-full border border-slate-300 rounded px-2 py-1.5 text-sm" value="${(op.comune_residenza||'').replace(/"/g, '&quot;')}"></label>
      <div>
        <div class="text-xs text-slate-600 mb-1 font-medium">Tipo di rapporto</div>
        <div class="flex gap-4 text-xs mb-1.5">
          <label class="flex items-center gap-1 cursor-pointer"><input type="radio" name="mo-contratto" id="mo-contratto-indet" value="indeterminato" ${op.contratto_tipo!=='determinato'?'checked':''}> Tempo indeterminato</label>
          <label class="flex items-center gap-1 cursor-pointer"><input type="radio" name="mo-contratto" id="mo-contratto-det" value="determinato" ${op.contratto_tipo==='determinato'?'checked':''}> A termine (data inizio/fine)</label>
        </div>
        <div id="mo-contratto-date" class="grid grid-cols-2 gap-2 ${op.contratto_tipo==='determinato'?'':'hidden'}">
          <label class="block text-xs"><span class="text-slate-500">Data inizio</span><input id="mo-data-inizio" type="date" class="mt-0.5 w-full border border-slate-300 rounded px-2 py-1.5 text-sm" value="${op.data_inizio_rapporto||''}"></label>
          <label class="block text-xs"><span class="text-slate-500">Data fine</span><input id="mo-data-fine" type="date" class="mt-0.5 w-full border border-slate-300 rounded px-2 py-1.5 text-sm" value="${op.data_fine_rapporto||''}"></label>
        </div>
      </div>
      <label class="block text-xs"><span class="text-slate-600">Seniority generale <span class="text-slate-400 font-normal">(vale per tutte le attività; con la skill WO si può cambiare per tipo di WO più sotto. Auto-pianifica evita due junior insieme sullo stesso cantiere)</span></span>
        <select id="mo-seniorita" class="mt-0.5 w-full border border-slate-300 rounded px-2 py-1.5 text-sm">
          <option value="">— non definita —</option>
          ${Object.keys(SENIORITA).map(k => `<option value="${k}" ${op.seniorita===k?'selected':''}>${SENIORITA[k]}</option>`).join('')}
        </select>
      </label>
      <div>
        <div class="text-xs text-slate-600 mb-1 font-medium">Skill</div>
        <div class="grid grid-cols-3 gap-1 p-2 bg-slate-50 rounded border border-slate-200">
          ${SKILLS.map(s => `<label class="flex items-center gap-1 text-xs hover:bg-white rounded px-1 cursor-pointer"><input type="checkbox" class="mo-skill" value="${s}" ${op.skills.includes(s)?'checked':''}>${s}</label>`).join('')}
        </div>
      </div>
      ${woSezioneModaleHtml(op)}
      <div>
        <div class="flex items-center justify-between mb-1">
          <div class="text-xs text-slate-600 font-medium">Attestati e certificazioni posseduti</div>
          <div class="flex gap-1">
            <button type="button" id="mo-att-all" class="text-[10px] px-2 py-0.5 bg-slate-100 text-slate-700 rounded border border-slate-300 hover:bg-slate-200">Tutti</button>
            <button type="button" id="mo-att-none" class="text-[10px] px-2 py-0.5 bg-slate-100 text-slate-700 rounded border border-slate-300 hover:bg-slate-200">Nessuno</button>
          </div>
        </div>
        <div class="space-y-0.5 p-2 bg-purple-50 rounded border border-purple-200">
          <div class="flex items-center gap-1.5 text-[10px] text-slate-500 uppercase tracking-wider px-1 pb-0.5">
            <span class="w-3"></span><span class="flex-1">Attestato</span><span class="w-[118px]">Data del corso</span><span class="w-[86px] text-right">Scadenza</span>
          </div>
          ${ATTESTATI.map(a => attRigaModaleOperatore(op, a)).join('') || '<div class="text-[10px] text-slate-400 italic">Nessun attestato definito nel sistema.</div>'}
        </div>
      </div>
      <div>
        <div class="flex items-center justify-between mb-1">
          <div class="text-xs text-slate-600 font-medium">Limitazioni da idoneità medica <span class="text-slate-400 font-normal">(facoltative)</span></div>
          <button type="button" id="mo-lim-add" class="text-[10px] px-2 py-0.5 bg-slate-100 text-slate-700 rounded border border-slate-300 hover:bg-slate-200">+ Aggiungi limitazione</button>
        </div>
        <div class="p-2 bg-orange-50 rounded border border-orange-200">
          <div class="grid grid-cols-3 gap-2 mb-2">
            <label class="block text-[10px]"><span class="text-slate-500">Tipo visita</span>
              <input id="mo-lim-tipovisita" class="mt-0.5 w-full border border-slate-300 rounded px-1.5 py-1 text-xs" value="${((op.limitazioni_dett||{}).tipo_visita||'').replace(/"/g, '&quot;')}"></label>
            <label class="block text-[10px]"><span class="text-slate-500">Data visita</span>
              <input id="mo-lim-datavisita" type="date" class="mt-0.5 w-full border border-slate-300 rounded px-1.5 py-1 text-xs" value="${(op.limitazioni_dett||{}).data_visita||''}"></label>
            <label class="block text-[10px]"><span class="text-slate-500">Scadenza visita</span>
              <input id="mo-lim-scadvisita" type="date" class="mt-0.5 w-full border border-slate-300 rounded px-1.5 py-1 text-xs" value="${(op.limitazioni_dett||{}).scadenza_visita||''}"></label>
          </div>
          <div id="mo-lim-voci" class="space-y-1"></div>
          <div id="mo-lim-empty" class="text-[10px] text-slate-400 italic">Nessuna limitazione inserita.</div>
        </div>
        <datalist id="mo-lim-catalogo-dl">
          ${(state.limitazioni_catalogo||[]).map(t => '<option value="' + t.replace(/"/g, '&quot;') + '">').join('')}
        </datalist>
      </div>
      <div>
        <div class="flex items-center justify-between mb-1">
          <div class="text-xs text-slate-600 font-medium">DPI in dotazione <span class="text-slate-400 font-normal">(taglia e date facoltative)</span></div>
          <div class="flex gap-1">
            <button type="button" id="mo-dpi-all" class="text-[10px] px-2 py-0.5 bg-slate-100 text-slate-700 rounded border border-slate-300 hover:bg-slate-200">Tutti</button>
            <button type="button" id="mo-dpi-none" class="text-[10px] px-2 py-0.5 bg-slate-100 text-slate-700 rounded border border-slate-300 hover:bg-slate-200">Nessuno</button>
          </div>
        </div>
        <div class="space-y-0.5 p-2 bg-yellow-50 rounded border border-yellow-200">
          <div class="flex items-center gap-1.5 text-[10px] text-slate-500 uppercase tracking-wider px-1 pb-0.5">
            <span class="w-3"></span><span class="flex-1">DPI</span><span class="w-[54px]">Taglia</span><span class="w-[112px]">Consegna</span><span class="w-[112px]">Scadenza</span>
          </div>
          ${(state.dpi_disponibili || []).map(d => dpiRigaModaleOperatore(op, d)).join('') || '<div class="text-[10px] text-yellow-700 italic">Catalogo DPI vuoto: aggiungi i tipi di DPI dalla sezione “🦺 DPI &amp; scadenze”.</div>'}
        </div>
      </div>
    </div>
    <div class="flex justify-end gap-2 mt-4">
      <button onclick="closeModal()" class="px-3 py-1.5 text-sm border border-slate-300 rounded">Annulla</button>
      <button id="mo-save" class="px-3 py-1.5 text-sm bg-teal-600 text-white rounded hover:bg-teal-700">Salva</button>
    </div>
  </div></div>`;

  function rebuildProvinciaOptionsOperatore(preselect) {
    const regioneSel = document.getElementById('mo-regione').value;
    const provSel = document.getElementById('mo-provincia');
    if (!regioneSel) {
      provSel.innerHTML = '<option value="">(seleziona prima una regione)</option>';
      provSel.disabled = true;
      return;
    }
    provSel.disabled = false;
    const value = preselect !== undefined ? preselect : provSel.value;
    provSel.innerHTML = '<option value="">(non specificata)</option>' +
      provinceDiRegione(regioneSel).map(p => `<option value="${p.sigla}" ${p.sigla===value?'selected':''}>${esc(p.nome)} (${p.sigla})</option>`).join('');
  }
  rebuildProvinciaOptionsOperatore(op.provincia || '');
  document.getElementById('mo-regione').onchange = () => rebuildProvinciaOptionsOperatore('');

  document.getElementById('mo-att-all').onclick = () => document.querySelectorAll('.mo-att').forEach(x => x.checked = true);
  document.getElementById('mo-att-none').onclick = () => document.querySelectorAll('.mo-att').forEach(x => x.checked = false);

  // Compilando la data del corso l'attestato si spunta da solo e la scadenza calcolata
  // compare subito accanto: evita la combinazione incoerente "data valorizzata, spunta no".
  document.querySelectorAll('.mo-att-corso').forEach(inp => {
    inp.addEventListener('change', () => {
      const riga = inp.closest('.mo-att-riga');
      if (!riga) return;
      const cb = riga.querySelector('.mo-att');
      const out = riga.querySelector('.mo-att-scad');
      if (inp.value && cb) cb.checked = true;
      const scad = attScadenzaDaCorso(inp.dataset.att, inp.value);
      if (out) out.textContent = scad ? fmtDate(scad) : (inp.value ? 'senza scadenza' : '');
    });
  });

  dpiBindModaleOperatore();
  woBindModale();

  // Righe limitazioni: costruite via JS (non SSR nella stringa del modal) cosi'
  // aggiunta/rimozione condividono la stessa funzione sia all'apertura sia al click
  // su "+ Aggiungi limitazione".
  const moLimVoci = document.getElementById('mo-lim-voci');
  const moLimEmpty = document.getElementById('mo-lim-empty');
  function limUpdateEmptyState() { moLimEmpty.classList.toggle('hidden', moLimVoci.children.length > 0); }
  function limAddRow(voce) {
    moLimVoci.insertAdjacentHTML('beforeend', limRigaModaleOperatoreHtml(voce));
    const riga = moLimVoci.lastElementChild;
    riga.querySelector('.mo-lim-remove').onclick = () => { riga.remove(); limUpdateEmptyState(); };
    limUpdateEmptyState();
  }
  ((op.limitazioni_dett || {}).voci || []).forEach(v => limAddRow(v));
  limUpdateEmptyState();
  document.getElementById('mo-lim-add').onclick = () => limAddRow(null);

  const contrattoDateBox = document.getElementById('mo-contratto-date');
  document.querySelectorAll('input[name="mo-contratto"]').forEach(r => {
    r.onchange = () => contrattoDateBox.classList.toggle('hidden', !document.getElementById('mo-contratto-det').checked);
  });

  document.getElementById('mo-save').onclick = async () => {
    if (!sbGuardWrite()) return;
    const nomeEsteso = document.getElementById('mo-esteso').value.trim();
    if (!nomeEsteso) { showAlertModal('Nome obbligatorio.'); return; }
    const skills = [...document.querySelectorAll('.mo-skill:checked')].map(x => x.value);
    const attestati = [...document.querySelectorAll('.mo-att:checked')].map(x => x.value);
    // Dettaglio date: una voce gia' presente e non modificata conserva la sua fonte
    // (tipicamente 'import'); se la data viene cambiata a mano diventa 'manuale' e da quel
    // momento sopravvive ai reimport del file aziendale.
    const dettPrec = op.attestati_dett || {};
    const attestatiDett = {};
    document.querySelectorAll('.mo-att-riga').forEach(riga => {
      const cb = riga.querySelector('.mo-att');
      if (!cb || !cb.checked) return;
      const nomeAtt = cb.value;
      const inpCorso = riga.querySelector('.mo-att-corso');
      const corso = inpCorso ? inpCorso.value : '';
      const prec = dettPrec[nomeAtt];
      if (!corso) { if (prec) attestatiDett[nomeAtt] = prec; return; }
      if (prec && prec.corso === corso) { attestatiDett[nomeAtt] = prec; return; }
      attestatiDett[nomeAtt] = { corso: corso, scad: attScadenzaDaCorso(nomeAtt, corso), fonte: 'manuale' };
    });
    const letturaDpi = dpiLeggiModaleOperatore(op);
    if (letturaDpi.errore) { showAlertModal(letturaDpi.errore); return; }
    const limVoci = [...document.querySelectorAll('.mo-lim-riga')].map(riga => ({
      tipo: (riga.querySelector('.mo-lim-tipo')?.value || '').trim(),
      nota: (riga.querySelector('.mo-lim-nota')?.value || '').trim(),
    })).filter(v => v.tipo);
    const limitazioniDett = limVoci.length === 0 ? null : {
      tipo_visita: (document.getElementById('mo-lim-tipovisita')?.value || '').trim(),
      data_visita: document.getElementById('mo-lim-datavisita')?.value || '',
      scadenza_visita: document.getElementById('mo-lim-scadvisita')?.value || '',
      voci: limVoci, fonte: 'manuale',
    };
    if (limVoci.length) {
      const catalogoSet = new Set(state.limitazioni_catalogo || []);
      limVoci.forEach(v => catalogoSet.add(v.tipo));
      state.limitazioni_catalogo = [...catalogoSet];
    }
    const nome = (document.getElementById('mo-nome')?.value || '').trim();
    const cognome = (document.getElementById('mo-cognome')?.value || '').trim();
    const email = (document.getElementById('mo-email')?.value || '').trim();
    const regione = document.getElementById('mo-regione')?.value || '';
    const provincia = document.getElementById('mo-provincia')?.value || '';
    const comuneResidenza = (document.getElementById('mo-comune')?.value || '').trim();
    const contrattoTipo = document.getElementById('mo-contratto-det').checked ? 'determinato' : 'indeterminato';
    const dataInizio = document.getElementById('mo-data-inizio')?.value || '';
    const dataFine = document.getElementById('mo-data-fine')?.value || '';
    if (contrattoTipo === 'determinato' && dataInizio && dataFine && dataFine < dataInizio) {
      showAlertModal('La data di fine non può essere precedente alla data di inizio.'); return;
    }
    const dataInizioRapporto = contrattoTipo === 'determinato' ? dataInizio : '';
    const dataFineRapporto = contrattoTipo === 'determinato' ? dataFine : '';
    const seniorita = document.getElementById('mo-seniorita')?.value || '';
    const senioritaWo = woLeggiModale();
    if (id) { Object.assign(op, { nome_esteso: nomeEsteso, nome, cognome, email, regione, provincia, comune_residenza: comuneResidenza, seniorita, seniorita_wo: senioritaWo, contratto_tipo: contrattoTipo, data_inizio_rapporto: dataInizioRapporto, data_fine_rapporto: dataFineRapporto, skills, attestati, attestati_dett: attestatiDett, dpi: letturaDpi.dpi, dpi_dett: letturaDpi.dett, limitazioni_dett: limitazioniDett }); await saveState('Modifica operatore', {operatore: nomeEsteso}, true); }
    else { state.operatori.push({ ...op, nome_esteso: nomeEsteso, nome_breve: nomeEsteso, nome, cognome, email, regione, provincia, comune_residenza: comuneResidenza, seniorita, seniorita_wo: senioritaWo, contratto_tipo: contrattoTipo, data_inizio_rapporto: dataInizioRapporto, data_fine_rapporto: dataFineRapporto, skills, attestati, attestati_dett: attestatiDett, dpi: letturaDpi.dpi, dpi_dett: letturaDpi.dett, limitazioni_dett: limitazioniDett }); await saveState('Nuovo operatore', {operatore: nomeEsteso}, true); }
    renderAll(); closeModal();
  };
}

// esc() globale per HTML escaping — usata da showAlertModal, showConfirmAsync e tutti i render
const esc = v => (v||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
// Escape sicuro per una stringa passata dentro un onclick="...'VALORE'...":
// gestisce backslash e apice (contesto JS a virgolette singole) e doppio apice
// (contesto attributo HTML). Usare per QUALSIASI dato dinamico dentro un onclick.
const jsAttr = v => String(v == null ? '' : v).replace(/\\/g,'\\\\').replace(/'/g,"\\'").replace(/"/g,'&quot;');

// Valida una stringa di una o più email separate da virgola (formato base).
// Ritorna l'array di email pulite, o null se vuota o con almeno una voce non valida.
function parseEmailList(str) {
  const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const parts = String(str || '').split(',').map(s => s.trim()).filter(Boolean);
  if (parts.length === 0 || parts.some(p => !emailRe.test(p))) return null;
  return [...new Set(parts)];
}

function showConfirm(htmlMsg, onConfirm) {
  const root = document.getElementById('modal-root');
  root.innerHTML = '<div class="modal-backdrop"><div class="modal-dialog-box bg-white rounded-lg shadow-xl w-full max-w-md mx-4 p-5"><div class="modal-dialog-msg mb-4">' + htmlMsg + '</div><div class="modal-dialog-btns flex justify-end gap-2"><button id="sc-cancel" class="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50">Annulla</button><button id="sc-confirm" class="px-3 py-1.5 text-sm bg-red-600 text-white rounded hover:bg-red-700">Conferma eliminazione</button></div></div></div>';
  document.getElementById('sc-cancel').onclick = () => closeModal();
  document.getElementById('sc-confirm').onclick = () => { closeModal(); onConfirm(); };
}

function showAlertModal(msg) {
  const root = document.getElementById('modal-root');
  const safeMsg = typeof msg === 'string' ? esc(msg).replace(/\n/g, '<br>') : String(msg);
  root.innerHTML = '<div class="modal-backdrop"><div class="modal-dialog-box bg-white rounded-lg shadow-xl w-full max-w-md mx-4 p-5"><div class="modal-dialog-msg mb-4 whitespace-pre-line">' + safeMsg + '</div><div class="modal-dialog-btns flex justify-end"><button id="sa-ok" class="px-4 py-1.5 text-sm bg-teal-600 text-white rounded hover:bg-teal-700">OK</button></div></div></div>';
  document.getElementById('sa-ok').onclick = () => closeModal();
}

function showConfirmAsync(msg, btnLabel) {
  return new Promise(resolve => {
    const root = document.getElementById('modal-root');
    const safeMsg = typeof msg === 'string' ? esc(msg).replace(/\n/g, '<br>') : String(msg);
    const label = btnLabel || 'Conferma';
    root.innerHTML = '<div class="modal-backdrop"><div class="modal-dialog-box bg-white rounded-lg shadow-xl w-full max-w-md mx-4 p-5"><div class="modal-dialog-msg mb-4 whitespace-pre-line">' + safeMsg + '</div><div class="modal-dialog-btns flex justify-end gap-2"><button id="sca-cancel" class="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50">Annulla</button><button id="sca-confirm" class="px-3 py-1.5 text-sm bg-red-600 text-white rounded hover:bg-red-700">' + esc(label) + '</button></div></div></div>';
    document.getElementById('sca-cancel').onclick = () => { closeModal(); resolve(false); };
    document.getElementById('sca-confirm').onclick = () => { closeModal(); resolve(true); };
  });
}

// Guide contestuali sui bottoni (Pianificazione Settimanale): click destro su un bottone
// apre showHelpGuide(key) con un testo breve preso da HELP_TEXTS. La chiave si ricava
// dall'elemento (helpKeysFor), così i bottoni rigenerati dai render non vanno toccati uno a uno:
//   1. data-help-key="..."  (per elementi senza id né onclick/onchange inline, o per
//                            distinguere bottoni che chiamano la stessa funzione)
//   2. '#' + id             (es. '#pw-prev'; vale anche per click assegnati in JS)
//   3. da onclick/onchange inline, per ogni chiamata in ordine: 'fn:arg' se il primo
//      argomento è una stringa (es. 'pwNvSetTipo:nota'), poi 'fn'; getElementById('x').click()
//      → '#x'. closeModal/if sono saltati: 'closeModal();pwJiraSubtaskInit(1)' → pwJiraSubtaskInit.
// Si risale dall'elemento cliccato ai suoi antenati e vale il primo che ha un testo. Aggiungere
// una guida = HELP_TEXTS['chiave'] = '...' (i testi della settimanale sono in weekly-guida.js);
// senza testo il click destro resta quello del browser.
// La guida ha un suo contenitore (non #modal-root), così aprirla da dentro un modale che usa
// #modal-root non lo distrugge; z-index sotto quello di showAlertModal/showConfirmAsync
// (100050), per non nascondere un eventuale conferma/alert aperto sopra.
const HELP_TEXTS = {};
const _HELP_FN_SALTA = new Set(['if', 'return', 'closeModal']);

function helpKeysFor(el) {
  const keys = [];
  if (el.dataset && el.dataset.helpKey) keys.push(el.dataset.helpKey);
  if (el.id) keys.push('#' + el.id);
  const oc = (el.getAttribute && (el.getAttribute('onclick') || el.getAttribute('onchange'))) || '';
  const byId = oc.match(/getElementById\(\s*['"]([^'"]+)['"]\s*\)\s*\.click\(\)/);
  if (byId) keys.push('#' + byId[1]);
  oc.split(';').forEach(st => {
    const fn = st.trim().replace(/^return\s+/, '')
      .match(/^([A-Za-z_$][\w$]*)\s*\(\s*(?:(['"])((?:\\.|(?!\2).)*)\2)?/);
    if (!fn || _HELP_FN_SALTA.has(fn[1])) return;
    if (fn[2]) keys.push(fn[1] + ':' + fn[3].replace(/\\(.)/g, '$1'));
    keys.push(fn[1]);
  });
  return keys;
}

function helpKeyFor(el) {
  return helpKeysFor(el).find(k => HELP_TEXTS[k]) || null;
}

function closeHelpGuide() {
  const root = document.getElementById('help-guide-root');
  if (root) root.remove();
  document.removeEventListener('keydown', _helpGuideEsc, true);
}

function _helpGuideEsc(e) {
  if (e.key !== 'Escape') return;
  e.stopPropagation();
  closeHelpGuide();
}

function showHelpGuide(key, titolo) {
  const text = HELP_TEXTS[key];
  if (!text) return;
  closeHelpGuide();
  const root = document.createElement('div');
  root.id = 'help-guide-root';
  const safeMsg = esc(text).replace(/\n/g, '<br>');
  const head = titolo ? 'ℹ️ ' + esc(titolo) : 'ℹ️ Guida';
  root.innerHTML = '<div class="modal-backdrop" style="z-index:100040;"><div class="bg-white rounded-lg shadow-xl w-full max-w-lg mx-4 p-5 flex flex-col" style="max-height:80vh;">' +
    '<div class="flex items-center justify-between gap-3 mb-3" style="flex-shrink:0;"><span class="font-semibold text-slate-700">' + head + '</span><button id="hg-close" class="text-slate-400 hover:text-slate-600 text-xl leading-none">&times;</button></div>' +
    '<div class="text-sm text-slate-700" style="overflow-y:auto;flex:1;min-height:0;">' + safeMsg + '</div></div></div>';
  document.body.appendChild(root);
  root.querySelector('.modal-backdrop').addEventListener('click', e => { if (e.target === e.currentTarget) closeHelpGuide(); });
  document.getElementById('hg-close').onclick = closeHelpGuide;
  document.addEventListener('keydown', _helpGuideEsc, true);
}

// Titolo della guida: il testo visibile del bottone, o il suo title se è solo un'icona.
function _helpGuideTitolo(el) {
  let t = (el.textContent || '').replace(/\s+/g, ' ').trim();
  if (t.length < 3 && el.title) t = el.title.split(' — ')[0].trim() || t;
  return t.length > 60 ? t.slice(0, 57) + '…' : t;
}

// Per i menu del click destro delle celle (Griglia, Ferie): vero se il click destro è su un
// bottone della cella che ha una guida — il menu della cella deve allora lasciar passare
// l'evento (return true, niente preventDefault) e si apre la guida. `escludi` = funzioni
// dell'onclick per cui vince comunque il menu della cella (es. il nome operatore, che copre
// quasi tutta la cella del nome e porterebbe fuori portata «Copia/Incolla settimana»).
function helpGuidaSuBottone(ev, escludi) {
  const b = ev.target.closest('button');
  if (!b) return false;
  const oc = b.getAttribute('onclick') || '';
  if (escludi && escludi.some(fn => oc.indexOf(fn + '(') >= 0)) return false;
  return !!helpKeyFor(b);
}

// Delegato su document invece che per-elemento: i bottoni sono in gran parte rigenerati a
// ogni render, un listener diretto andrebbe riattaccato ogni volta. Un elemento che gestisce
// già il suo click destro (menu delle celle in Griglia/Ferie) chiama preventDefault e qui
// viene lasciato stare.
document.addEventListener('contextmenu', e => {
  if (e.defaultPrevented) return;
  // Nei campi di testo (copia/incolla) e sui link veri (apri in nuova scheda, copia link)
  // resta il menu del browser.
  if (e.target.closest('textarea, [contenteditable="true"], input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), a[href]')) return;
  for (let el = e.target; el && el !== document.body; el = el.parentElement) {
    if (el.nodeType !== 1) continue;
    const key = helpKeyFor(el);
    if (key) {
      e.preventDefault();
      showHelpGuide(key, _helpGuideTitolo(el));
      return;
    }
  }
});

/* Vero se il rapporto a termine e' scaduto (data fine gia' passata rispetto a oggi).
   Calcolato, non persistito: basta correggere/rimuovere la data fine per "riattivare"
   l'operatore, senza dover disfare un flag manuale. */
function isOperatoreScaduto(op) {
  if (!op || op.contratto_tipo !== 'determinato' || !op.data_fine_rapporto) return false;
  return op.data_fine_rapporto < new Date().toISOString().slice(0, 10);
}

function getOperatoriAttivi() {
  return (state.operatori || []).filter(o => !o.licenziato && !isOperatoreScaduto(o));
}

/* Pianificazione Settimanale: un operatore che esce (fine del contratto a termine o
   "Segna come Ex Collega", la prima delle due date) resta visibile fino alla settimana
   in cui esce compresa e sparisce dalla settimana successiva — anche nelle settimane
   future, così non lo si pianifica oltre la fine del contratto. La Dashboard continua a
   usare getOperatoriAttivi() (riferimento: oggi).
   opDataUscita: '' = in forza; '0000-00-00' = ex collega segnato prima che la data
   venisse registrata (licenziato_il, dalla v18.276.0): data ignota, escluso ovunque. */
function opDataUscita(op) {
  if (!op) return '';
  const date = [];
  if (op.contratto_tipo === 'determinato' && op.data_fine_rapporto) date.push(op.data_fine_rapporto);
  if (op.licenziato) date.push(op.licenziato_il || '0000-00-00');
  return date.length ? date.sort()[0] : '';
}

/* Fine del rapporto sui mesi dello staffing (v18.382.0): per ogni mese dell'anno
   '' = in forza, 'ultimo' = il rapporto finisce a metà mese (quota = parte dei giorni
   feriali ancora coperta), 'fuori' = mese tutto dopo la fine. null se l'operatore non
   esce entro l'anno (o è un ex collega senza data registrata). La data è opDataUscita:
   fine del contratto a termine o «Segna come Ex Collega», la prima delle due. */
function _opFerialiFino(anno, mese, giorno) {
  let n = 0;
  const ultimo = new Date(Date.UTC(anno, mese + 1, 0)).getUTCDate();
  for (let d = 1; d <= Math.min(giorno, ultimo); d++) {
    const g = new Date(Date.UTC(anno, mese, d)).getUTCDay();
    if (g !== 0 && g !== 6) n++;
  }
  return n;
}

function opUscitaStaffing(nome, anno) {
  if (!nome) return null;
  if (anno == null) anno = ANNO;
  const op = (state.operatori || []).find(o => (o.nome_esteso || o.nome) === nome);
  const data = opDataUscita(op);
  if (!data || data === '0000-00-00' || !/^\d{4}-\d{2}-\d{2}/.test(data)) return null;
  const y = +data.slice(0, 4), m = +data.slice(5, 7) - 1, d = +data.slice(8, 10);
  if (y > anno) return null;
  const mesi = new Array(12).fill(''), quota = new Array(12).fill(1);
  for (let i = 0; i < 12; i++) {
    if (y < anno || i > m) { mesi[i] = 'fuori'; quota[i] = 0; }
    else if (i === m) {
      const tot = _opFerialiFino(anno, i, 31), fino = _opFerialiFino(anno, i, d);
      if (fino < tot) { mesi[i] = 'ultimo'; quota[i] = tot ? fino / tot : 0; }
    }
  }
  if (!mesi.some(Boolean)) return null;
  const contratto = op.contratto_tipo === 'determinato' && op.data_fine_rapporto === data;
  return { data: data, contratto: contratto, mesi: mesi, quota: quota,
    breve: (contratto ? 'contratto fino al ' : 'ex collega dal ') + fmtDate(data) };
}

// Giorni massimi staffabili nel mese i dato il rapporto (null = nessun limite)
function opUscitaMaxGg(usc, i, anno) {
  if (!usc || usc.quota[i] >= 1) return null;
  return Math.floor(stfGiorniLavorativi(i, anno) * usc.quota[i] * 2) / 2;
}

/* Mesi con giorni staffati dopo la fine del rapporto (solo mesi 'fuori', ore non lavorate
   escluse). righe = righe di staffing da guardare (default: tutte quelle dell'anno). */
function opStaffatoOltreUscita(nome, anno, righe) {
  const usc = opUscitaStaffing(nome, anno);
  if (!usc) return [];
  const rr = (righe || stfRighe(anno == null ? ANNO : anno)).filter(r => r.risorsa === nome && r.commessa !== 'ORE NON LAVORATE');
  const out = [];
  for (let i = 0; i < 12; i++) {
    if (usc.mesi[i] !== 'fuori') continue;
    const gg = rr.reduce((s, r) => s + (Number(r.mesi[i]) || 0), 0);
    if (gg > 0) out.push({ i: i, gg: gg });
  }
  return out;
}

// anno/week ISO; senza argomenti la settimana mostrata in Pianificazione (pwAnno/pwWeek)
function opAttivoInSettimana(op, anno, week) {
  const uscita = opDataUscita(op);
  if (!uscita) return true;
  if (anno == null) { anno = pwAnno; week = pwWeek; }
  return uscita >= isoWeekToMonday(anno, week).toISOString().slice(0, 10);
}

function getOperatoriAttiviSettimana(anno, week) {
  return (state.operatori || []).filter(o => opAttivoInSettimana(o, anno, week));
}

// Vero se il nome è di un operatore del pool già uscito prima della settimana indicata
function isOperatoreExInSettimana(nome, anno, week) {
  if (!nome) return false;
  return (state.operatori || []).some(o => (o.nome_esteso || o.nome) === nome && !opAttivoInSettimana(o, anno, week));
}

/* Seniority dell'operatore ('senior' | 'junior' | '' = non definita). Serve ad affiancare
   sempre, quando possibile, un senior a un junior: due junior insieme sullo stesso cantiere
   sono da evitare. Non definita = nessun vincolo (né premiata né penalizzata). */
const SENIORITA = { senior: 'Senior', junior: 'Junior' };
function opSeniorita(nome) {
  if (!nome) return '';
  const op = (state.operatori || []).find(o => (o.nome_esteso || o.nome_breve) === nome);
  return op && SENIORITA[op.seniorita] ? op.seniorita : '';
}
// tipo (facoltativo) = tipo di WO a cui è riferito il livello (operatori-tipi-wo.js)
function senioritaBadgeHtml(seniorita, tipo) {
  const suff = tipo ? ' · ' + esc(tipo) : '';
  const tTipo = tipo ? ' su ' + esc(tipo) : '';
  if (seniorita === 'senior') return '<span class="text-[9px] bg-indigo-50 text-indigo-700 border border-indigo-200 px-1 rounded" title="Senior' + tTipo + '">🎖 Senior' + suff + '</span>';
  if (seniorita === 'junior') return '<span class="text-[9px] bg-lime-50 text-lime-700 border border-lime-200 px-1 rounded" title="Junior' + tTipo + ': da affiancare a un senior">🌱 Junior' + suff + '</span>';
  return '';
}

/* Operatori con contratto a termine scaduto o in scadenza che NON sono stati segnati
   come ex collega: getOperatoriAttivi() li esclude gia' (isOperatoreScaduto), quindi
   spariscono silenziosamente dagli incarichi senza che nessuno se ne accorga finche' non
   si controlla a mano la scheda — da qui il bisogno di un KPI dedicato che li tenga
   visibili finche' non vengono gestiti (rinnovo contratto o "Segna come Ex Collega").
   Si scansiona l'intero state.operatori (non getOperatoriAttivi) apposta. */
function contrattiScadenzaOperatori(giorniPreavviso) {
  const soglia = giorniPreavviso === undefined ? CONTRATTI_PREAVVISO_GG : giorniPreavviso;
  const out = [];
  (state.operatori || []).forEach(op => {
    if (op.licenziato || op.contratto_tipo !== 'determinato' || !op.data_fine_rapporto) return;
    const gg = attGiorniAllaScadenza(op.data_fine_rapporto);
    if (gg === null || gg > soglia) return;
    out.push({ op: op, scad: op.data_fine_rapporto, giorni: gg, stato: gg < 0 ? 'scaduto' : 'scadenza' });
  });
  out.sort((a, b) => a.giorni - b.giorni);
  return out;
}

/* Indice mese (0-11) di fine rapporto entro l'ANNO visualizzato:
   -1 se il rapporto e' terminato in un anno precedente (tutti i mesi dell'ANNO contano come "dopo"),
   12 se termina in un anno successivo (nessun mese dell'ANNO conta come "dopo"). */
function meseFineRapportoInAnno(op) {
  if (!op || !op.data_fine_rapporto) return null;
  const d = new Date(op.data_fine_rapporto + 'T00:00:00Z');
  if (isNaN(d.getTime())) return null;
  const y = d.getUTCFullYear();
  if (y < ANNO) return -1;
  if (y > ANNO) return 12;
  return d.getUTCMonth();
}

// Modale di selezione: mostra una tendina di opzioni e risolve col valore scelto (o null).
// options: array di { value, label }.
function cpSelectModal(title, message, options) {
  return new Promise(resolve => {
    const root = document.getElementById('modal-root');
    const opts = (options || []).map(o => `<option value="${esc(String(o.value))}">${esc(String(o.label))}</option>`).join('');
    const safeMsg = message ? ('<div class="mb-3 text-sm whitespace-pre-line">' + esc(message).replace(/\n/g,'<br>') + '</div>') : '';
    root.innerHTML = '<div class="modal-backdrop"><div class="bg-white rounded-lg shadow-xl w-full max-w-md mx-4 p-5">' +
      '<div class="mb-3 font-semibold">' + esc(title || 'Seleziona') + '</div>' + safeMsg +
      '<select id="csm-sel" class="w-full border border-slate-300 rounded px-2 py-1.5 text-sm mb-4">' + opts + '</select>' +
      '<div class="flex justify-end gap-2"><button id="csm-cancel" class="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50">Annulla</button>' +
      '<button id="csm-ok" class="px-3 py-1.5 text-sm bg-teal-600 text-white rounded hover:bg-teal-700">Conferma</button></div></div></div>';
    document.getElementById('csm-cancel').onclick = () => { closeModal(); resolve(null); };
    document.getElementById('csm-ok').onclick = () => { const v = document.getElementById('csm-sel').value; closeModal(); resolve(v); };
  });
}

function isOperatoreLicenziato(nome) {
  if (!nome) return false;
  return (state.operatori || []).some(o => (o.nome_esteso || o.nome) === nome && (o.licenziato || isOperatoreScaduto(o)));
}

async function deleteOperatore(id) {
  if (!sbGuardWrite()) return;
  const op = state.operatori.find(o => o.id === id);
  if (!op) return;

  const righeOp = state.staffing.filter(r => r.risorsa === op.nome_esteso);
  const impegniFuturi = righeOp
    .map(r => ({ commessa: r.commessa, gg: r.mesi.reduce((s,v,i) => s+(stfMeseTrascorso(r,i) ? 0 : Number(v)||0), 0) }))
    .filter(x => x.gg > 0 && x.commessa !== 'ORE NON LAVORATE');
  const impegniPassati = righeOp.some(r => stfHaGiorni(stfSoloStorico(r)));
  const assegnazioniPipeline = state.assegnazioni
    .filter(a => a.operatore_id === id)
    .map(a => state.pipeline.find(p => p.id === a.commessa_id))
    .filter(Boolean);

  let msg = '<div class="text-sm font-semibold text-slate-900 mb-2">Eliminare <span class="text-red-600">' + op.nome_esteso + '</span> dal pool operatori?</div>';

  if (impegniFuturi.length > 0 || assegnazioniPipeline.length > 0) {
    msg += '<div class="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded p-2 mb-2">';
    msg += '<div class="font-semibold mb-1">&#9888; Impegni futuri che verranno rimossi:</div>';
    impegniFuturi.forEach(x => {
      msg += '<div class="ml-2">&#8226; ' + x.commessa + ' &mdash; <b>' + x.gg + ' gg-uomo</b> futuri</div>';
    });
    assegnazioniPipeline.forEach(c => {
      msg += '<div class="ml-2">&#8226; ' + (c.progetto||c.nome||'') + ' <span style="color:#7c3aed">(pipeline)</span></div>';
    });
    msg += '</div>';
    msg += '<div class="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded p-2 mb-2">';
    msg += '&#10003; Le allocazioni gi&agrave; lavorate (mesi passati) verranno mantenute nelle commesse.<br>';
    msg += '&#10007; Le allocazioni future verranno azzerate.';
    msg += '</div>';
  } else if (impegniPassati) {
    msg += '<div class="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded p-2 mb-2">L&#39;operatore non ha impegni futuri. Lo storico allocazioni rimarr&agrave; nelle commesse.</div>';
  }

  showConfirm(msg, async () => {
    state.staffing = state.staffing.map(r => {
      if (r.risorsa !== op.nome_esteso) return r;
      return { ...r, mesi: stfSoloStorico(r) };
    }).filter(r => r.risorsa !== op.nome_esteso || r.mesi.some(v => (Number(v)||0) > 0));
    state.operatori = state.operatori.filter(o => o.id !== id);
    state.assegnazioni = state.assegnazioni.filter(a => a.operatore_id !== id);
    ricalcolaAllocOperatori();
    await saveState('Eliminazione operatore', {operatore: op.nome_esteso}, true);
    renderAll();
  });
}

function openLicenziaModal(id) {
  const op = state.operatori.find(o => o.id === id);
  if (!op) return;
  const root = document.getElementById('modal-root');
  root.innerHTML = '<div class="modal-backdrop">' +
    '<div class="bg-white rounded-lg shadow-xl w-full max-w-sm mx-4 p-5">' +
      '<div class="text-sm font-semibold text-slate-900 mb-1">Gestisci operatore</div>' +
      '<div class="text-xs text-slate-500 mb-4">Cosa vuoi fare con <span class="font-semibold text-slate-800">' + op.nome_esteso + '</span>?</div>' +
      '<div class="flex flex-col gap-2">' +
        '<button id="lic-ex" class="flex items-start gap-3 text-left px-3 py-2.5 border border-slate-200 rounded-md hover:bg-amber-50 hover:border-amber-300 transition-colors">' +
          '<span class="text-lg leading-none mt-0.5">\u{1F6AA}</span>' +
          '<div><div class="text-sm font-semibold text-slate-800">Segna come Ex Collega</div><div class="text-[11px] text-slate-500 mt-0.5">Rimosso dai nuovi incarichi \u00b7 Lo storico viene preservato con badge <span class=\'font-semibold text-red-500\'>ex</span></div></div>' +
        '</button>' +
        '<button id="lic-forn" class="flex items-start gap-3 text-left px-3 py-2.5 border border-slate-200 rounded-md hover:bg-indigo-50 hover:border-indigo-300 transition-colors">' +
          '<span class="text-lg leading-none mt-0.5">\u{1F3E2}</span>' +
          '<div><div class="text-sm font-semibold text-slate-800">Sposta in un fornitore</div><div class="text-[11px] text-slate-500 mt-0.5">Diventa dipendente di un fornitore esterno · Griglia e sottotask Jira lo riconoscono ancora</div></div>' +
        '</button>' +
        '<button id="lic-del" class="flex items-start gap-3 text-left px-3 py-2.5 border border-slate-200 rounded-md hover:bg-red-50 hover:border-red-300 transition-colors">' +
          '<span class="text-lg leading-none mt-0.5">\u{1F5D1}</span>' +
          '<div><div class="text-sm font-semibold text-red-700">Elimina definitivamente</div><div class="text-[11px] text-slate-500 mt-0.5">Rimozione completa dal sistema (es. utenti di test)</div></div>' +
        '</button>' +
        '<button id="lic-cancel" class="text-sm text-slate-500 hover:text-slate-700 text-center py-1.5 mt-1">Annulla</button>' +
      '</div>' +
    '</div>' +
  '</div>';
  document.getElementById('lic-ex').onclick = () => { closeModal(); licenziaOperatore(id); };
  document.getElementById('lic-forn').onclick = () => { closeModal(); apriSpostaInFornitore(id); };
  document.getElementById('lic-del').onclick = () => { closeModal(); deleteOperatore(id); };
  document.getElementById('lic-cancel').onclick = () => closeModal();
}

async function licenziaOperatore(id) {
  if (!sbGuardWrite()) return;
  const op = state.operatori.find(o => o.id === id);
  if (!op) return;
  op.licenziato = true;
  // Data dell'uscita: in Pianificazione resta visibile fino a questa settimana compresa
  op.licenziato_il = new Date().toISOString().slice(0, 10);
  ricalcolaAllocOperatori();
  await saveState('Licenziamento operatore', {operatore: op.nome_esteso}, true);
  renderAll();
}

