/* ===================== COMMIT CELLE INLINE ===================== */
/* Gestisce la validazione e il salvataggio di una cella inline della griglia staffing.
   Aggiorna lo stato e ricalcola solo il totale riga + il box fabbisogno,
   senza un re-render completo (per non interrompere l'editing). */
async function _commitInlineCell(inp) {
  if (!sbGuardWrite()) return;
  const staffingIdx = parseInt(inp.dataset.idx);
  const meseIdx     = parseInt(inp.dataset.mese);
  const gl          = parseInt(inp.dataset.gl) || 20;
  const rawVal      = inp.value.trim();

  // Vuoto = 0
  const nuovoValore = rawVal === '' ? 0 : parseFloat(rawVal);

  // Validazione: numero valido
  if (isNaN(nuovoValore) || nuovoValore < 0) {
    inp.classList.add('over-limit');
    // Mostriamo alert non bloccante usando un div temporaneo
    _showInlineAlert(inp, `Valore non valido — inserisci un numero ≥ 0.`);
    inp.value = ggInputVal(state.staffing[staffingIdx]?.mesi[meseIdx]);
    inp.classList.remove('over-limit');
    return;
  }

  // Nessuna modifica reale. La casella mostra il valore arrotondato a 1 decimale
  // (ggInputVal: le ferie a ore lasciano frazioni come 20.19): se il testo è ancora
  // quello mostrato si tiene il valore esatto. Prima del controllo sui giorni
  // lavorativi, così un mese già oltre il limite non chiede conferma ad ogni uscita.
  const vecchio = Number(state.staffing[staffingIdx]?.mesi[meseIdx]) || 0;
  if (nuovoValore === vecchio || rawVal === ggInputVal(vecchio)) {
    inp.classList.remove('modified');
    return;
  }

  // Validazione: > giorni lavorativi = alert ma si può forzare
  if (nuovoValore > gl) {
    const conferma = await showConfirmAsync(
      `⚠ Attenzione\n${nuovoValore} giorni-uomo supera i ${gl} giorni lavorativi di ${MESI_LONG[meseIdx]}.\nQuesto porterà l'operatore oltre il 100% di saturazione per quel mese.\nConfermare comunque?`
    );
    if (!conferma) {
      // ripristina il valore precedente
      inp.value = ggInputVal(state.staffing[staffingIdx]?.mesi[meseIdx]);
      inp.classList.remove('over-limit', 'modified');
      return;
    }
  }

  // Oltre la fine del contratto: si può forzare, ma va confermato (v18.382.0)
  const rUsc = state.staffing[staffingIdx];
  const usc = rUsc && rUsc.commessa !== 'ORE NON LAVORATE' ? opUscitaStaffing(rUsc.risorsa, stfAnnoDi(rUsc)) : null;
  const maxUsc = opUscitaMaxGg(usc, meseIdx, stfAnnoDi(rUsc));
  if (usc && usc.mesi[meseIdx] && nuovoValore > (maxUsc || 0) + 0.01 && nuovoValore > vecchio) {
    const chi = usc.contratto ? 'Il contratto a termine di ' + rUsc.risorsa + ' finisce il ' : rUsc.risorsa + ' è ex collega dal ';
    const dove = usc.mesi[meseIdx] === 'fuori'
      ? MESI_LONG[meseIdx] + ' è tutto dopo la fine del rapporto.'
      : 'In ' + MESI_LONG[meseIdx] + ' il rapporto copre al massimo ' + ggFmt(maxUsc) + ' gg.';
    const ok = await showConfirmAsync('⛔ Oltre la fine del contratto\n' + chi + fmtDate(usc.data) + '.\n' + dove + '\nStaffare comunque ' + ggFmt(nuovoValore) + ' gg?', 'Staffa comunque');
    if (!ok) {
      inp.value = ggInputVal(vecchio);
      inp.classList.remove('over-limit', 'modified');
      return;
    }
  }

  // Applico la modifica allo stato
  const r = state.staffing[staffingIdx];
  if (!r) return;
  r.mesi[meseIdx] = nuovoValore;

  // Se tutta la riga è a zero, la rimuovo
  if (r.mesi.every(v => !v)) {
    const confDel = await showConfirmAsync(`Tutti i giorni di "${r.risorsa}" su "${r.commessa}" sono ora 0.\nRimuovere l'intera riga?`, 'Rimuovi riga');
    if (confDel) {
      state.staffing.splice(staffingIdx, 1);
      ricalcolaAllocOperatori();
      await saveState();
      renderAll(); // serve un render completo perché la riga sparisce
      return;
    } else {
      // Ripristina l'ultimo valore diverso da zero
      r.mesi[meseIdx] = vecchio;
      inp.value = ggInputVal(vecchio);
      inp.classList.remove('modified');
      return;
    }
  }

  ricalcolaAllocOperatori();
  await saveState();

  // Aggiornamento visivo parziale: solo totale riga e box fabbisogno
  // (evita di fare renderAll() che farebbe perdere il focus)
  inp.classList.remove('modified', 'over-limit');
  // Colore cella aggiornato
  if (nuovoValore > gl) {
    inp.classList.add('over-limit');
  } else if (nuovoValore > 0) {
    inp.style.fontWeight = '600';
    inp.style.color = '#1e293b';
  } else {
    inp.style.fontWeight = '';
    inp.style.color = '#94a3b8';
  }
  // Fine del rapporto: colore della casella e del nome
  if (usc) {
    const td = inp.closest('td');
    if (td) {
      td.classList.remove('cm-fuori', 'cm-fuori-ko', 'cm-ultimo');
      const c = cmUscitaCellaCls(usc, meseIdx, nuovoValore);
      if (c) td.classList.add(c);
      const tr = td.closest('tr');
      const badge = tr && tr.querySelector('.cm-usc-badge');
      if (badge) {
        const n = tr.querySelectorAll('td.cm-fuori-ko').length;
        badge.outerHTML = cmUscitaBadgeHtml(usc, n);
      }
    }
  }
  // Aggiorna il totale di riga
  const totCell = document.querySelector(`.row-total[data-idx="${staffingIdx}"]`);
  if (totCell) {
    const newTot = r.mesi.reduce((s,v)=>s+(Number(v)||0),0);
    totCell.textContent = ggFmt(newTot) || '—';
  }
  // Aggiorna il box fabbisogno (delicato: rigeneriamo solo quella parte)
  // Identifichiamo la commessa dalla riga e aggiorniamo il parent card
  _refreshFabbisognoBox(r.commessa);
}

function _showInlineAlert(anchorEl, msg) {
  // Toast temporaneo non bloccante ancorato all'input
  const toast = document.createElement('div');
  toast.className = 'fixed z-50 bg-red-600 text-white text-xs px-3 py-2 rounded shadow-lg pointer-events-none';
  toast.style.cssText = 'top: 1rem; right: 1rem; max-width: 280px;';
  toast.textContent = msg;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 3000);
}

function _refreshFabbisognoBox(commessaNome) {
  // Dalla v18.336.0 lo staffing modificabile sta nel pannello laterale del tab Commesse
  // (#cm-drawer, data-commessa = nome codificato): si rigenerano il box fabbisogno, i
  // numeri in testa al pannello e l'elenco a sinistra, senza toccare le caselle (fuoco).
  // Prima cercava la card per titolo fra i figli di #commesse-list e trovava sempre la prima.
  const card = document.getElementById('cm-drawer');
  if (card && card.dataset.commessa === encodeURIComponent(commessaNome)) {
      const slot = card.querySelector('.cm-fabb-slot');
      if (slot) slot.innerHTML = _cmFabbisognoHtml(commessaNome);
      const kpi = card.querySelector('.cm-drawer-kpi');
      const ass0 = stfRighe().filter(r => r.commessa === commessaNome);
      if (kpi) kpi.innerHTML = _cmDrawerKpiHtml(_cmInfo(commessaNome, ass0));
      if (state.activeTab === 'attive') _cmRenderLista();

      // Aggiorna colori intestazioni mese in tempo reale (logica FTE + range date)
      const meta2 = state.commesse_attive_meta[commessaNome] || {};
      const risDich2 = (meta2.risorse_necessarie != null) ? meta2.risorse_necessarie : null;
      const mc2 = meseCorrente();
      const ass2 = stfRighe().filter(r => r.commessa === commessaNome);

      // Range date commessa
      let mInizio2 = -1, mFine2 = -1;
      if (meta2.inizio) { const d2 = new Date(meta2.inizio); if (d2.getFullYear() === ANNO) mInizio2 = d2.getMonth(); }
      if (meta2.fine)   { const d2 = new Date(meta2.fine);   if (d2.getFullYear() === ANNO) mFine2   = d2.getMonth(); }

      const thead = card.querySelector('.cm-staff-table thead tr');
      if (thead) {
        const ths = thead.querySelectorAll('th');
        MESI.forEach((m, i) => {
          const th = ths[i + 1];
          if (!th) return;
          const gl  = stfGiorniLavorativi(i);
          const ggM = ass2.reduce((s, a) => s + (Number(a.mesi[i]) || 0), 0);
          const fte = ggM / gl;

          th.onclick = null;
          th.style.cursor = '';
          th.className = 'text-center px-0.5 font-medium';

          // Mese fuori range: grigio neutro
          const inRange = (mInizio2 < 0 || i >= mInizio2) && (mFine2 < 0 || i <= mFine2);
          if (!inRange) {
            th.className += ' text-slate-300';
            th.title = m + ' (fuori finestra commessa)';
            th.innerHTML = m;
            return;
          }

          if (i < mc2) {
            // Mese storico: grigio con info FTE
            th.className += ' text-slate-400';
            th.title = m + ' (storico): ' + fte.toFixed(2) + ' FTE' + (risDich2 ? ' / ' + risDich2 + ' richiesti' : '');
            th.innerHTML = m;
            return;
          }

          if (risDich2 === null) {
            // Nessun target dichiarato: teal neutro
            th.className += ggM > 0 ? ' text-teal-700' : ' text-slate-400';
            th.title = m + ': ' + fte.toFixed(2) + ' FTE';
            th.style.cursor = 'pointer';
            th.innerHTML = m;
            th.onclick = ev => apriDettaglioMeseCommessa(ev, encodeURIComponent(commessaNome), i);
            return;
          }

          const diff = fte - risDich2;
          if (Math.abs(diff) < 0.05) {
            th.className += ' text-emerald-700 bg-emerald-50 rounded';
            th.title = m + ': ' + fte.toFixed(2) + ' / ' + risDich2 + ' FTE ✓';
            th.style.cursor = 'pointer';
            th.innerHTML = m;
          } else if (diff > 0) {
            th.className += ' text-amber-700 bg-amber-50 rounded';
            th.title = m + ': ' + fte.toFixed(2) + ' FTE — surplus +' + diff.toFixed(2);
            th.style.cursor = 'pointer';
            th.innerHTML = m + '<span style="font-size:8px">▲</span>';
          } else {
            th.className += ' text-red-700 bg-red-50 rounded';
            th.title = m + ': ' + fte.toFixed(2) + ' FTE — deficit ' + diff.toFixed(2);
            th.style.cursor = 'pointer';
            th.innerHTML = m + '<span style="font-size:8px">▼</span>';
          }
          th.onclick = ev => apriDettaglioMeseCommessa(ev, encodeURIComponent(commessaNome), i);
        });
      }
  }
}

// Rigenera solo il contenuto del box confronto (select mese + tabella) per la
// commessa indicata, individuato via data-attribute (non per titolo, a differenza
// di _refreshFabbisognoBox) — così funziona indipendentemente dalla posizione
// della card nella lista. Non tocca il <details> esterno: ne preserva lo stato aperto/chiuso.
function _refreshConfrontoBox(commessaNome) {
  const box = document.querySelector(`.confronto-box[data-commessa="${CSS.escape(encodeURIComponent(commessaNome))}"]`);
  if (!box) return;
  const body = box.querySelector('.confronto-body');
  if (!body) return;
  const meseSel = _confrontoMeseSel[commessaNome] !== undefined ? _confrontoMeseSel[commessaNome] : meseCorrente();
  body.innerHTML = _confrontoBodyHtml(commessaNome, meseSel);
  // body.innerHTML sostituisce anche la <select>: il suo onchange, legato una sola
  // volta durante il renderCommesse() completo, va ricollegato qui — altrimenti dopo
  // il primo cambio mese la nuova <select> resta senza handler e i cambi successivi
  // non ricaricano più la tabella (v18.79.0).
  const sel = body.querySelector('.confronto-mese-sel');
  if (sel) sel.onchange = () => {
    _confrontoMeseSel[commessaNome] = parseInt(sel.value, 10);
    _refreshConfrontoBox(commessaNome);
  };
}

