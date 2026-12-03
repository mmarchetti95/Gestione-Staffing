/* ===================== GENERA MAIL PIANIFICAZIONE ===================== */
// Normalizza una lista di email (una per riga o separate da virgola/punto e virgola):
// trim, rimuove vuoti, deduplica (case-insensitive) e ordina alfabeticamente.
function pwMailParseEmailList(text) {
  const seen = new Set();
  const out = [];
  (text || '').split(/[\n,;]+/).forEach(raw => {
    const e = raw.trim();
    if (!e) return;
    const key = e.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(e);
  });
  out.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  return out;
}

// Adatta l'altezza di una textarea al proprio contenuto (niente scrollbar interna).
function pwMailAutoGrow(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = el.scrollHeight + 'px';
}

// Sincronizza l'altezza di una coppia di textarea (note/strumenti di una squadra) sulla
// più alta delle due, così le due colonne restano allineate qualunque sia il contenuto.
function pwMailAutoGrowPair(idA, idB) {
  const elA = document.getElementById(idA);
  const elB = document.getElementById(idB);
  if (!elA || !elB) return;
  elA.style.height = 'auto';
  elB.style.height = 'auto';
  const h = Math.max(elA.scrollHeight, elB.scrollHeight);
  elA.style.height = h + 'px';
  elB.style.height = h + 'px';
}

// Hook del modal Genera mail aperto ({ onPull }), chiamato da sbPull() dopo aver sostituito
// pwData: null quando il modal è chiuso.
let _pwMailModal = null;

function pwMailOnDataChanged() {
  if (_pwMailModal) _pwMailModal.onPull();
}

function pwGeneraMail() {
  const data = pwGetWeekData();
  const mailAnno = pwAnno, mailWeek = pwWeek;
  const monday = isoWeekToMonday(pwAnno, pwWeek);
  const days = [];
  for (let i = 0; i < 6; i++) {
    const d = new Date(monday);
    d.setUTCDate(monday.getUTCDate() + i);
    days.push(d);
  }
  const saturday = days[5];

  // Email sempre in CC salvate, normalizzate (ordinate alfabeticamente, deduplicate)
  const emailSempreArr = pwMailParseEmailList(pwData.emailSempreIncluse || '');

  // Raccoglie tutte le squadre per costruire i campi note nel modal
  const squadreInfo = []; // { commessa, squadraNome, idx }
  data.forEach((bc, cIdx) => {
    if (!bc.commessa) return;
    (bc.squadre || []).forEach((sq, sIdx) => {
      squadreInfo.push({ commessa: bc.commessa, squadraNome: sq.nome || `Squadra ${sIdx+1}`, nomeRaw: sq.nome || '', cIdx, sIdx });
    });
  });

  // Costruisce il modal
  const root = document.getElementById('modal-root');

  const noteSquadreHtml = squadreInfo.length > 0
    ? squadreInfo.map((s, i) => {
        const sq = data[s.cIdx]?.squadre[s.sIdx];
        const noteSalvate      = sq?.note       || '';
        const strumentiSalvati = (typeof sq?.strumenti === 'string') ? sq.strumenti : '';
        const strumentiJiraLbl = sq ? pwSqStrumentiJira(sq).filter(Boolean).map(k => pwStrLabel(k)) : [];
        const jiraHint = strumentiJiraLbl.length
          ? `<div style="font-size:10px;color:var(--accent-dark);margin-top:1px;">✓ Da griglia: ${esc(strumentiJiraLbl.join(', '))}</div>`
          : '';
        const cognomiSq = sq ? pwSquadraCognomi({ operatori: pwMailOperatoriSquadra(sq) }) : [];
        const cognomiHtml = cognomiSq.length
          ? `<span class="text-slate-400 mx-1">·</span><span class="text-slate-500 font-normal">${esc(cognomiSq.join(', '))}</span>`
          : '';
        // Cantieri della squadra nella settimana (unione dei giorni, in ordine di comparsa)
        const cantieriSq = [];
        if (sq) for (let d = 0; d < 6; d++) {
          pwSquadraCantieriGiorno(sq, d).forEach(c => { if (!cantieriSq.includes(c)) cantieriSq.push(c); });
        }
        const cantieriHtml = cantieriSq.length
          ? `<div class="text-[11px] font-normal text-slate-500" style="margin-top:2px; padding-left:14px;">🏗 ${esc(cantieriSq.join(', '))}</div>`
          : '';
        return `
        <div class="mb-3 p-3 bg-slate-50 rounded-lg border border-slate-200">
          <details open>
            <summary class="text-xs font-semibold text-slate-700 mb-2" style="cursor:pointer; user-select:none;">
              <span class="text-teal-700">${esc(s.commessa)}</span>
              <span class="text-slate-400 mx-1">/</span>
              <span class="text-amber-700">${esc(s.squadraNome)}</span>
              ${cognomiHtml}
              ${cantieriHtml}
            </summary>
            <div style="display:grid; grid-template-columns:1fr 1fr; column-gap:8px; row-gap:4px; margin-top:8px;">
              <label class="block text-[10px] text-slate-500 font-medium">📝 Note squadra <span class="text-slate-400 font-normal">(facoltativo)</span></label>
              <div>
                <label class="block text-[10px] text-slate-500 font-medium">🔧 Strumenti / attrezzatura <span class="text-slate-400 font-normal">(aggiuntivi, facoltativo)</span></label>
                ${jiraHint}
              </div>
                <textarea id="mail-note-sq-${i}" rows="2"
                  class="w-full border border-slate-200 rounded px-2 py-1 text-xs text-slate-700 focus:outline-none focus:border-teal-400 bg-white pw-write-action"
                  style="resize:none; overflow-y:hidden; box-sizing:border-box;"
                  placeholder="Es: Affiancamento, istruzioni operative…">${esc(noteSalvate)}</textarea>
                <textarea id="mail-strumenti-sq-${i}" rows="2"
                  class="w-full border border-slate-200 rounded px-2 py-1 text-xs text-slate-700 focus:outline-none focus:border-teal-400 bg-white pw-write-action"
                  style="resize:none; overflow-y:hidden; box-sizing:border-box;"
                  placeholder="Es: GPS Leica RX1250, Auto targa AB123CD…">${esc(strumentiSalvati)}</textarea>
            </div>
          </details>
        </div>`;
      }).join('')
    : '<div class="text-xs text-slate-400 italic">Nessuna squadra pianificata.</div>';

  // Rimuovi eventuale modal precedente
  const _existingMailModal = document.getElementById('pw-mail-modal-wrap');
  if (_existingMailModal) _existingMailModal.remove();

  // Costruisce il modal direttamente su body → nessun conflitto z-index con Leaflet
  const wrap = document.createElement('div');
  wrap.id = 'pw-mail-modal-wrap';
  wrap.style.cssText = [
    'position:fixed', 'inset:0', 'z-index:99999',
    'display:flex', 'align-items:center', 'justify-content:center',
    'background:var(--backdrop)', 'padding:16px'
  ].join(';');

  wrap.innerHTML = `
    <div style="
      background:white; border-radius:var(--radius-lg);
      box-shadow:var(--shadow-lg);
      width:100%; max-width:760px;
      display:flex; flex-direction:column;
      max-height:calc(100vh - 32px);
      overflow:hidden;
    ">
      <!-- Header fisso -->
      <div style="flex-shrink:0; padding:16px 20px; border-bottom:1px solid #e2e8f0;
                  display:flex; align-items:center; justify-content:space-between;">
        <div>
          <div style="font-weight:700; font-size:15px; color:#0f172a; font-family:var(--font-display);">📧 Genera mail — Week ${pwWeek}</div>
          <div style="font-size:11px; color:#64748b; margin-top:2px;">${formatDate(monday)} → ${formatDate(saturday)} ${pwAnno}</div>
        </div>
        <button id="pw-mail-close-btn"
          style="background:none; border:none; font-size:24px; color:#94a3b8;
                 cursor:pointer; line-height:1; padding:0 4px;">×</button>
      </div>

      <!-- Parametri fissi -->
      <div style="flex-shrink:0; padding:12px 20px; background:#f8fafc; border-bottom:1px solid #e2e8f0;">
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:12px;">
          <label style="font-size:11px;">
            <div style="color:#475569; font-weight:600; margin-bottom:3px;">Orario partenza sede</div>
            <input id="mail-orario-partenza" type="text" class="pw-write-action" value="${esc(pwData.mailOrarioPartenza || '08:00')}"
              style="width:100%; border:1px solid #e2e8f0; border-radius:6px;
                     padding:6px 10px; font-size:13px; outline:none; box-sizing:border-box;">
          </label>
          <label style="font-size:11px;">
            <div style="color:#475569; font-weight:600; margin-bottom:3px;">Orario lavoro</div>
            <input id="mail-orario-lavoro" type="text" class="pw-write-action" value="${esc(pwData.mailOrarioLavoro || '08:00/08:30 – 16:30/17:00')}"
              style="width:100%; border:1px solid #e2e8f0; border-radius:6px;
                     padding:6px 10px; font-size:13px; outline:none; box-sizing:border-box;">
          </label>
        </div>
        <details id="mail-email-sempre-details" style="margin-top:10px;">
          <summary style="font-size:11px; font-weight:600; color:#475569; cursor:pointer; user-select:none;">
            📧 Email sempre in CC
            <span id="mail-email-sempre-count" style="font-weight:400; color:#94a3b8;">(${emailSempreArr.length} indirizzo${emailSempreArr.length === 1 ? '' : 'i'} — una per riga, ordinate alfabeticamente)</span>
          </summary>
          <textarea id="mail-email-sempre" rows="3" class="pw-write-action"
            placeholder="ufficio.tecnico@eagleprojects.it&#10;capocommessa@eagleprojects.it"
            style="width:100%; margin-top:6px; border:1px solid #e2e8f0; border-radius:6px;
                   padding:6px 10px; font-size:13px; outline:none; box-sizing:border-box;
                   font-family:inherit; line-height:1.5; resize:vertical; overflow-y:hidden;"
            >${esc(emailSempreArr.join('\n'))}</textarea>
        </details>
      </div>

      <!-- Corpo scrollabile: note squadra + note generali + anteprima -->
      <div style="flex:1; overflow-y:auto; min-height:0;">

        <!-- Note & strumenti per squadra -->
        <div style="padding:12px 20px; border-bottom:1px solid #e2e8f0;">
          <details open>
            <summary style="font-size:11px; font-weight:600; color:#1e293b; margin-bottom:8px; cursor:pointer; user-select:none;">
              Note &amp; strumenti per squadra
            </summary>
            <div style="margin-top:8px;">
              ${noteSquadreHtml}
            </div>
          </details>
        </div>

        <!-- Note generali -->
        <div style="padding:12px 20px; border-bottom:1px solid #e2e8f0;">
          <label style="display:block; font-size:11px; font-weight:600; color:#1e293b; margin-bottom:4px;">
            📌 Note generali
            <span style="font-weight:400; color:#94a3b8;">(ferie manuali, istruzioni…)</span>
          </label>
          <textarea id="mail-note-generali" rows="3" class="pw-write-action"
            style="width:100%; border:1px solid #e2e8f0; border-radius:6px;
                   padding:8px 10px; font-size:11px; color:#334155; outline:none;
                   resize:vertical; box-sizing:border-box;"
            placeholder="Es: permesso pomeriggio @Mario Rossi">${esc(pwGetNoteGeneraliWeek())}</textarea>
        </div>

        <!-- Anteprima mail -->
        <div style="padding:12px 20px;">
          <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:6px;">
            <div style="font-size:11px; font-weight:600; color:#1e293b;">Anteprima mail</div>
            <button id="mail-rigenera"
              style="font-size:11px; padding:3px 10px; background:#f1f5f9; color:#475569;
                     border:1px solid #e2e8f0; border-radius:4px; cursor:pointer;">↺ Rigenera</button>
          </div>
          <textarea id="mail-testo" rows="18"
            style="width:100%; border:1px solid #e2e8f0; border-radius:6px;
                   padding:10px 12px; font-size:11px; font-family:monospace;
                   background:#f8fafc; color:#1e293b; outline:none;
                   resize:none; line-height:1.6; box-sizing:border-box;"></textarea>
        </div>

      </div>

      <!-- Footer fisso -->
      <div style="flex-shrink:0; padding:12px 20px; border-top:1px solid #e2e8f0;
                  display:flex; justify-content:flex-end; gap:8px;">
        <button id="pw-mail-chiudi-btn"
          style="padding:7px 16px; font-size:13px; border:1px solid #cbd5e1;
                 border-radius:6px; background:white; cursor:pointer; color:#475569;">Chiudi</button>
        <button id="mail-apri-outlook"
          style="padding:7px 16px; font-size:13px; background:#0ea5e9; color:white;
                 border:none; border-radius:6px; cursor:pointer; font-weight:600;">✉️ Apri Outlook (destinatari)</button>
        <button id="mail-copia"
          style="padding:7px 18px; font-size:13px; background:#4f46e5; color:white;
                 border:none; border-radius:6px; cursor:pointer; font-weight:600;">📋 Copia negli appunti</button>
      </div>
    </div>`;

  document.body.appendChild(wrap);

  // Chiudi solo tramite i bottoni chiudi (niente chiusura su click fuori: si perdono facilmente le note inserite)
  document.getElementById('pw-mail-close-btn').onclick  = () => chiudiMail();
  document.getElementById('pw-mail-chiudi-btn').onclick = () => chiudiMail();

  // Altezza iniziale delle textarea auto-espandibili note/strumenti per squadra, allineate a coppia.
  squadreInfo.forEach((_, i) => pwMailAutoGrowPair(`mail-note-sq-${i}`, `mail-strumenti-sq-${i}`));

  // "Email sempre in CC" è collassato di default (details senza "open"): l'altezza va
  // ricalcolata solo quando viene espanso, perché un elemento dentro un <details> chiuso
  // non è renderizzato e scrollHeight risulterebbe 0.
  document.getElementById('mail-email-sempre-details').addEventListener('toggle', (e) => {
    if (e.target.open) pwMailAutoGrow(document.getElementById('mail-email-sempre'));
  });

  // Funzione che compone il testo della mail
  function componiTesto() {
    const orarioPartenza = document.getElementById('mail-orario-partenza').value.trim() || '08:00';
    const orarioLavoro   = document.getElementById('mail-orario-lavoro').value.trim()   || '08:00/08:30 – 16:30/17:00';
    const noteGenerali   = document.getElementById('mail-note-generali').value.trim();
    const sep = '━'.repeat(34);
    const prevWeek = pwWeekAdd(pwAnno, pwWeek, -1);
    const dwLabel = nome => {
      if (pwIsDwStart(pwAnno, pwWeek, nome)) return ' [🔁 doppia week, 1ª sett.]';
      if (pwIsDwStart(prevWeek.anno, prevWeek.week, nome)) return ' [🔁 doppia week, 2ª sett. — rientro gio]';
      return '';
    };

    let testo = '';
    testo += `📅 PIANIFICAZIONE WEEK ${pwWeek} — ${formatDate(monday)} / ${formatDate(saturday)} ${pwAnno}\n`;
    testo += `\n`;
    testo += `🕗 Orario partenza: ${orarioPartenza} presso la sede aziendale\n`;
    testo += `🕗 Orario lavoro: ${orarioLavoro}\n`;
    testo += `⚠️  Pausa pranzo obbligatoria (30 min, max 1h)\n`;

    let sqInfoIdx = 0;
    data.forEach((bc) => {
      if (!bc.commessa) return;
      testo += `\n${sep}\n`;
      const metaCommessa = state.commesse_attive_meta[bc.commessa] || {};
      const codiceCommessa = metaCommessa.codice_commessa || '';
      testo += `📋 ${bc.commessa.toUpperCase()}${codiceCommessa ? ' (Cod. ' + codiceCommessa + ')' : ''}\n`;
      testo += `👤 Referente tecnico: ${metaCommessa.email_referente || '⚠️ non impostato'}\n`;
      testo += `${sep}\n`;

      (bc.squadre || []).forEach((sq) => {
        const nomeSquadra  = sq.nome || 'Squadra';
        const operatori    = pwMailOperatoriSquadra(sq);
        const noteEl       = document.getElementById(`mail-note-sq-${sqInfoIdx}`);
        const strumentiEl  = document.getElementById(`mail-strumenti-sq-${sqInfoIdx}`);
        const noteSq       = noteEl      ? noteEl.value.trim()      : '';
        const strumentiSq  = strumentiEl ? strumentiEl.value.trim() : '';
        sqInfoIdx++;
        // Squadra rimasta vuota solo per i Non disponibili esclusi: non la si scrive.
        const haNomi = (sq.operatori || []).some(o => o.nome && o.nome.trim());
        if (haNomi && !operatori.length && !noteSq && !strumentiSq) return;

        // Solo il nome della squadra: gli operatori seguono subito nella riga 👷.
        testo += `\n🟡 ${nomeSquadra}\n`;

        if (operatori.length > 0) {
          testo += `👷 ${operatori.map(o => o.nome + dwLabel(o.nome)).join(' · ')}\n`;
        }

        const strumentiJiraTxt = pwSqStrumentiJira(sq).filter(Boolean).map(k => pwStrLabel(k));
        const strumentiParts = [...strumentiJiraTxt];
        if (strumentiSq) strumentiParts.push(strumentiSq);
        if (strumentiParts.length > 0) {
          testo += `🔧 Strumenti: ${strumentiParts.join(', ')}\n`;
        }

        // Cantieri/attività della squadra per l'intera settimana, deduplicati e senza
        // vincolo di giorno: si vuole lasciare alla squadra la libertà di organizzarsi
        // su quale cantiere andare quale giorno, non imporre un programma rigido "lunedì
        // qui, martedì lì". Una riga per cantiere con le sue attività (pwCellVoci), così
        // si legge quale attività va su quale cantiere.
        const cantieriSett = new Map(); // cantiere -> Set(attività)
        const attivitaSett = new Set();
        for (let di = 0; di < 6; di++) {
          operatori.forEach(op => {
            const g = (op.giorni || {})[di] || {};
            pwCellVoci(g).forEach(v => {
              if (!cantieriSett.has(v.cantiere)) cantieriSett.set(v.cantiere, new Set());
              // le celle legacy riportano il riepilogo "A, B" su ogni cantiere
              v.attivita.split(',').map(a => a.trim()).filter(Boolean)
                .forEach(a => cantieriSett.get(v.cantiere).add(a));
            });
            pwCellAttivitaElenco(g).forEach(a => attivitaSett.add(a));
          });
        }

        if (cantieriSett.size > 0) {
          testo += `🏗 Cantieri:\n`;
          cantieriSett.forEach((att, cantiere) => {
            testo += `   • ${cantiere}${att.size ? ' — ' + [...att].join(', ') : ''}\n`;
          });
        } else {
          testo += `  (nessun cantiere pianificato)\n`;
          // attività segnate senza cantiere: non vanno perse
          if (attivitaSett.size > 0) testo += `📌 Attività: ${[...attivitaSett].join(', ')}\n`;
        }

        if (noteSq) {
          testo += `📝 ${noteSq}\n`;
        }
      });
    });

    if (noteGenerali) {
      testo += `\n${sep}\n`;
      testo += `📌 NOTE GENERALI\n`;
      testo += `${sep}\n`;
      testo += noteGenerali + '\n';
    }

    // --- Sezione ferie automatica ---
    const fw = pwGetFerieWeek();
    const DAY_NAMES_FERIE = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'];
    const righeF = [];
    Object.entries(fw).forEach(([nome, giorni]) => {
      const giorniFerie = Object.entries(giorni)
        .filter(([, v]) => pwFerieTipo(v) === 'ferie' && !pwFerieIsFestivo(v))
        .map(([di]) => parseInt(di));
      if (giorniFerie.length === 0) return;
      if (giorniFerie.length === 6) {
        righeF.push(`• ${nome} → tutta la settimana`);
      } else {
        const etichette = giorniFerie.map(di => {
          const d = new Date(monday);
          d.setUTCDate(monday.getUTCDate() + di);
          return `${DAY_NAMES_FERIE[di]} ${formatDate(d)}`;
        });
        righeF.push(`• ${nome} → ${etichette.join(', ')}`);
      }
    });

    // Festivi della settimana: una riga per giorno, non ripetuti su ogni operatore.
    const festiviMail = pwFestiviSettimana(pwAnno, pwWeek).map(({ g, nome }) => {
      const d = new Date(monday);
      d.setUTCDate(monday.getUTCDate() + g);
      return `• ${DAY_NAMES_FERIE[g]} ${formatDate(d)} → ${nome}`;
    });
    if (festiviMail.length > 0) {
      testo += `\n${sep}\n`;
      testo += `🎉 FESTIVI\n`;
      testo += `${sep}\n`;
      testo += festiviMail.join('\n') + '\n';
    }

    if (righeF.length > 0) {
      testo += `\n${sep}\n`;
      testo += `🏖 FERIE / PERMESSI\n`;
      testo += `${sep}\n`;
      testo += righeF.join('\n') + '\n';
    }

    // --- Sezione doppia week automatica ---
    const dwStart = (pwDoppiaWeek[pwAnno] && pwDoppiaWeek[pwAnno][pwWeek]) || {};
    const dwPrevStart = (pwDoppiaWeek[prevWeek.anno] && pwDoppiaWeek[prevWeek.anno][prevWeek.week]) || {};
    const righeDw = [];
    Object.keys(dwStart).forEach(nome => {
      if (dwStart[nome] === true) righeDw.push(`• ${nome} → 1ª settimana doppia week (fuori tutta la settimana)`);
    });
    Object.keys(dwPrevStart).forEach(nome => {
      if (dwPrevStart[nome] === true) righeDw.push(`• ${nome} → 2ª settimana doppia week (rientro giovedì, riposo compensativo venerdì)`);
    });

    if (righeDw.length > 0) {
      testo += `\n${sep}\n`;
      testo += `🔁 DOPPIA WEEK\n`;
      testo += `${sep}\n`;
      testo += righeDw.join('\n') + '\n';
    }

    return testo;
  }

  // Campi persistiti del modal. Ognuno legge/scrive SEMPRE il pwData corrente, mai
  // riferimenti catturati all'apertura: un sbPull() (Realtime di un altro utente, o
  // ricarica dopo un conflitto) sostituisce pwData con un oggetto nuovo, e le note scritte
  // nel vecchio oggetto andavano perse in silenzio alla riapertura.
  // set(v) ritorna true se ha cambiato pwData; get() ritorna null se il dato non esiste più.
  function squadraCorrente(s) {
    const wk = (pwData[mailAnno] && pwData[mailAnno][mailWeek]) || [];
    const bc = wk[s.cIdx];
    const sq = (bc && bc.commessa === s.commessa && bc.squadre) ? bc.squadre[s.sIdx] : null;
    if (sq && (sq.nome || '') === s.nomeRaw) return sq;
    // La Griglia è cambiata sotto il modal (squadre aggiunte/spostate): cerca per commessa + nome
    if (!s.nomeRaw) return null;
    for (const b of wk) {
      if (!b || b.commessa !== s.commessa) continue;
      const trovata = (b.squadre || []).find(x => (x.nome || '') === s.nomeRaw);
      if (trovata) return trovata;
    }
    return null;
  }
  function campoSquadra(s, prop) {
    return {
      get: () => {
        const sq = squadraCorrente(s);
        if (!sq) return null;
        return (typeof sq[prop] === 'string') ? sq[prop] : '';
      },
      set: v => {
        const sq = squadraCorrente(s);
        if (!sq || sq[prop] === v) return false;
        sq[prop] = v;
        return true;
      }
    };
  }
  function campoGlobale(prop, def) {
    return {
      get: () => (pwData[prop] || def),
      set: v => {
        if (pwData[prop] === v) return false;
        pwData[prop] = v;
        return true;
      }
    };
  }
  // Aggiorna il conteggio indirizzi mostrato nel titolo (visibile anche a details chiuso)
  function aggiornaContatoreEmailSempre(count) {
    const el = document.getElementById('mail-email-sempre-count');
    if (el) el.textContent = `(${count} indirizzo${count === 1 ? '' : 'i'} — una per riga, ordinate alfabeticamente)`;
  }

  const campi = [];
  squadreInfo.forEach((s, i) => {
    // Note e strumenti squadra: le due colonne restano allineate in altezza
    const allinea = () => pwMailAutoGrowPair(`mail-note-sq-${i}`, `mail-strumenti-sq-${i}`);
    campi.push(Object.assign({ id: `mail-note-sq-${i}`, dopo: allinea }, campoSquadra(s, 'note')));
    campi.push(Object.assign({ id: `mail-strumenti-sq-${i}`, dopo: allinea }, campoSquadra(s, 'strumenti')));
  });
  campi.push({
    id: 'mail-note-generali',
    get: () => (pwData.noteGenerali && pwData.noteGenerali[mailAnno] && pwData.noteGenerali[mailAnno][mailWeek]) || '',
    set: v => {
      if (!pwData.noteGenerali) pwData.noteGenerali = {};
      if (!pwData.noteGenerali[mailAnno]) pwData.noteGenerali[mailAnno] = {};
      if (pwData.noteGenerali[mailAnno][mailWeek] === v) return false;
      pwData.noteGenerali[mailAnno][mailWeek] = v;
      return true;
    }
  });
  campi.push(Object.assign({ id: 'mail-orario-partenza' }, campoGlobale('mailOrarioPartenza', '08:00')));
  campi.push(Object.assign({ id: 'mail-orario-lavoro' }, campoGlobale('mailOrarioLavoro', '08:00/08:30 – 16:30/17:00')));
  // Email sempre incluse: persistita in pwData, non fa parte del testo della mail
  campi.push({
    id: 'mail-email-sempre',
    get: () => pwMailParseEmailList(pwData.emailSempreIncluse || '').join('\n'),
    set: v => {
      if (pwData.emailSempreIncluse === v) return false;
      pwData.emailSempreIncluse = v;
      return true;
    },
    dopo: el => {
      pwMailAutoGrow(el);
      aggiornaContatoreEmailSempre(pwMailParseEmailList(el.value).length);
    }
  });

  // Campi toccati dall'utente in questa apertura del modal: dopo un pull vengono
  // riscritti nel nuovo pwData (il testo digitato vince finché il modal è aperto).
  const modificati = new Set();

  // Riscrive i campi modificati nel pwData corrente; true se qualcosa è cambiato
  function applicaModifiche() {
    let cambiato = false;
    campi.forEach(c => {
      if (!modificati.has(c.id)) return;
      const el = document.getElementById(c.id);
      if (el && c.set(el.value)) cambiato = true;
    });
    return cambiato;
  }

  // Prima generazione
  document.getElementById('mail-testo').value = componiTesto();

  // Rigenera al click
  document.getElementById('mail-rigenera').onclick = () => {
    document.getElementById('mail-testo').value = componiTesto();
  };
  // Ogni modifica: salva in pwData (+ push su Supabase) e rigenera l'anteprima
  campi.forEach(c => {
    const el = document.getElementById(c.id);
    if (!el) return;
    el.addEventListener('input', () => {
      modificati.add(c.id);
      if (sbGuardWrite() && c.set(el.value)) pwSave();
      if (c.dopo) c.dopo(el);
      document.getElementById('mail-testo').value = componiTesto();
    });
  });
  // Al blur: riordina alfabeticamente e deduplica, così la lista resta sempre "in ordine"
  // e si vede subito chi c'è/chi manca senza disturbare la digitazione in corso.
  document.getElementById('mail-email-sempre').addEventListener('blur', (e) => {
    if (!sbGuardWrite()) return;
    const lista = pwMailParseEmailList(e.target.value);
    e.target.value = lista.join('\n');
    modificati.add('mail-email-sempre');
    if (pwData.emailSempreIncluse !== e.target.value) {
      pwData.emailSempreIncluse = e.target.value;
      pwSave();
    }
    pwMailAutoGrow(e.target);
    aggiornaContatoreEmailSempre(lista.length);
  });

  // Dopo un pull: riporta nel nuovo pwData quanto scritto qui (altrimenti il push
  // successivo salverebbe la versione remota senza queste note) e mostra le modifiche
  // degli altri utenti nei campi non toccati qui e non in editing.
  _pwMailModal = {
    onPull: () => {
      if (!document.body.contains(wrap)) { _pwMailModal = null; return; }
      if (sbCanWrite() && applicaModifiche()) pwSave();
      campi.forEach(c => {
        if (modificati.has(c.id)) return;
        const el = document.getElementById(c.id);
        if (!el || el === document.activeElement) return;
        const remoto = c.get();
        if (remoto === null || remoto === el.value) return;
        el.value = remoto;
        if (c.dopo) c.dopo(el);
      });
      document.getElementById('mail-testo').value = componiTesto();
    }
  };

  // Chiusura: ultima riscrittura dei campi modificati nel pwData corrente, poi via il modal
  function chiudiMail() {
    if (sbCanWrite() && applicaModifiche()) pwSave();
    if (_pwMailModal) _pwMailModal = null;
    wrap.remove();
  }

  // Apri Outlook con i destinatari precompilati (email degli operatori pianificati questa
  // settimana). Il testo NON va nel corpo del mailto: (il link ha un limite di lunghezza
  // e lo tronca su testi lunghi) — resta comunque negli appunti, basta un Ctrl+V.
  document.getElementById('mail-apri-outlook').onclick = async () => {
    const testo = document.getElementById('mail-testo').value;
    try { await navigator.clipboard.writeText(testo); } catch(e) {}

    // Solo operatori attivi/registrati in Anagrafica (esclude licenziati/scaduti e nomi
    // non corrispondenti a un operatore reale) possono finire in copia conoscenza, sia che
    // provengano dalla Griglia sia dalla lista Ferie.
    const nomiAttivi = new Set();
    const emailByNome = {};
    getOperatoriAttiviSettimana().forEach(o => {
      const n = o.nome_esteso || o.nome_breve || o.nome;
      if (!n) return;
      nomiAttivi.add(n);
      if (o.email && o.email.trim()) emailByNome[n] = o.email.trim();
    });
    const nomiSettimana = new Set();
    data.forEach(bc => {
      if (!bc.commessa) return;
      (bc.squadre || []).forEach(sq => (sq.operatori || []).forEach(op => {
        if (op.nome && op.nome.trim() && !pwMailEscludiNonDisp(op.nome)) nomiSettimana.add(op.nome.trim());
      }));
    });
    // Operatori in ferie/permesso questa settimana: inclusi tra i destinatari. I Non
    // disponibili senza giorni lavorativi no (pwMailEscludiNonDisp).
    Object.entries(pwGetFerieWeek()).forEach(([nome, giorni]) => {
      if (nome && nome.trim() && Object.values(giorni).some(v => pwFerieTipo(v) && !pwFerieIsFestivo(v)) && !pwMailEscludiNonDisp(nome)) nomiSettimana.add(nome.trim());
    });
    const senzaEmail = [];
    const nonAttivi = [];
    const emailDipendenti = [];
    nomiSettimana.forEach(n => {
      if (!nomiAttivi.has(n)) {
        // Dipendenti dei fornitori: non sono nel pool interno, l'email sta in
        // state.fornitori[].dipendenti[] (stesso lookup di opEmailDi).
        const fd = fornitoreDiNome(n);
        if (!fd) { nonAttivi.push(n); return; }
        const em = (fd.dipendente.email || '').trim();
        if (em) emailDipendenti.push(em);
        else senzaEmail.push(n + ' (' + (fd.fornitore.nome || 'fornitore') + ')');
        return;
      }
      if (emailByNome[n]) emailDipendenti.push(emailByNome[n]);
      else senzaEmail.push(n);
    });

    // Referenti tecnici delle commesse pianificate questa settimana
    const commesseSenzaRef = [];
    const emailReferenti = [];
    data.forEach(bc => {
      if (!bc.commessa) return;
      const ref = (state.commesse_attive_meta[bc.commessa] || {}).email_referente || '';
      if (ref) ref.split(',').map(s => s.trim()).filter(Boolean).forEach(e => emailReferenti.push(e));
      else commesseSenzaRef.push(bc.commessa);
    });

    // Email sempre incluse (impostazione salvata, es. ufficio tecnico, capocommessa…)
    const emailSempre = pwMailParseEmailList(document.getElementById('mail-email-sempre').value || '');

    // Unico destinatario ("A:"): logistica. Tutti gli altri vanno in copia conoscenza (CC),
    // nell'ordine: email sempre in CC → referenti tecnici → dipendenti (compresi quelli in ferie), deduplicati.
    const destinatario = 'logistica@eagleprojects.it';
    const ccSeen = new Set([destinatario.toLowerCase()]);
    const ccEmails = [];
    [...emailSempre, ...emailReferenti, ...emailDipendenti].forEach(e => {
      const key = e.toLowerCase();
      if (ccSeen.has(key)) return;
      ccSeen.add(key);
      ccEmails.push(e);
    });

    const subject = `Pianificazione Week ${pwWeek} — ${formatDate(monday)} / ${formatDate(saturday)} ${pwAnno}`;
    let mailtoUrl = 'mailto:' + encodeURIComponent(destinatario) + '?subject=' + encodeURIComponent(subject);
    if (ccEmails.length > 0) mailtoUrl += '&cc=' + encodeURIComponent(ccEmails.join(','));
    const a = document.createElement('a');
    a.href = mailtoUrl;
    a.target = '_blank';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();

    if (senzaEmail.length > 0 || nonAttivi.length > 0 || commesseSenzaRef.length > 0) {
      let warn = 'Testo copiato negli appunti (incollalo nel corpo della mail).';
      if (senzaEmail.length > 0) {
        warn += `\n\n⚠ ${senzaEmail.length} operatore/i senza email assegnata, non inclusi in copia conoscenza: ${senzaEmail.join(', ')}.`;
      }
      if (nonAttivi.length > 0) {
        warn += `\n\n⚠ ${nonAttivi.length} nome/i in Griglia/Ferie non corrispondenti a un operatore attivo in Anagrafica, non inclusi in copia conoscenza: ${nonAttivi.join(', ')}.`;
      }
      if (commesseSenzaRef.length > 0) {
        warn += `\n\n⚠ Referente tecnico non impostato per: ${commesseSenzaRef.join(', ')} (Dashboard → Commesse attive → Modifica). Non incluso in copia conoscenza.`;
      }
      showAlertModal(warn);
    }
  };

  // Copia negli appunti
  document.getElementById('mail-copia').onclick = async () => {
    const testo = document.getElementById('mail-testo').value;
    const btn   = document.getElementById('mail-copia');
    try {
      await navigator.clipboard.writeText(testo);
      btn.textContent = '✓ Copiato!';
      btn.style.background = '#059669';
      setTimeout(() => {
        btn.textContent = '📋 Copia negli appunti';
        btn.style.background = '#4f46e5';
      }, 2500);
    } catch(e) {
      const ta = document.getElementById('mail-testo');
      ta.select();
      document.execCommand('copy');
      showAlertModal('Testo selezionato — premi Ctrl+C per copiare.');
    }
  };
}

/* ----- Utilities ISO week ----- */
function isoWeekYear(date) {
  // Ritorna { week, year } ISO 8601
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return {
    week: Math.ceil((((d - yearStart) / 86400000) + 1) / 7),
    year: d.getUTCFullYear()
  };
}

function isoWeekToMonday(year, week) {
  // Ritorna la data del Lunedì della settimana ISO
  const jan4 = new Date(Date.UTC(year, 0, 4)); // 4 gennaio è sempre nella week 1
  const dayOfWeek = jan4.getUTCDay() || 7;
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() - (dayOfWeek - 1) + (week - 1) * 7);
  return monday;
}

function weeksInYear(year) {
  // 52 o 53 settimane
  const dec31 = new Date(Date.UTC(year, 11, 31));
  return isoWeekYear(dec31).week === 1 ? 52 : isoWeekYear(dec31).week;
}

function formatDate(d) {
  return d.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', timeZone: 'UTC' });
}

function formatDateFull(d) {
  return d.toLocaleDateString('it-IT', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' });
}

/* ----- Stato pianificazione settimanale ----- */
// Struttura: pwData[anno][week] = [ { commessa, commessaId, squadre: [ { nome, operatori: [ { nome, giorni: {0..5: {cantieri: string[], attivita}} } ] } ] } ]
// giorni[d].cantieri è un elenco (più cantieri nello stesso giorno per lo stesso operatore).
// Settimane salvate prima di questa modifica hanno ancora giorni[d].cantiere come stringa
// singola: si legge sempre tramite pwCellCantieri(), mai leggendo il campo direttamente.
let pwData = {};
let pwAnno = 2026;
let pwWeek = 22;

// Unica funzione di lettura dei cantieri di una cella operatore/giorno: normalizza sia il
// nuovo formato (giorni[d].cantieri: string[]) sia il vecchio (giorni[d].cantiere: string).
function pwCellCantieri(g) {
  if (!g) return [];
  if (Array.isArray(g.cantieri)) return g.cantieri.map(c => (c || '').trim()).filter(Boolean);
  if (g.cantiere && g.cantiere.trim()) return [g.cantiere.trim()];
  return [];
}

// Come pwCellCantieri(), ma SENZA scartare le voci vuote: usata solo per renderizzare la
// cella editabile in Griglia, dove un campo appena aggiunto con "+ cantiere" deve restare
// visibile (vuoto, pronto per la digitazione) invece di sparire al render successivo.
function pwCellCantieriRaw(g) {
  if (!g) return [];
  if (Array.isArray(g.cantieri)) return g.cantieri.slice();
  if (g.cantiere && g.cantiere.trim()) return [g.cantiere.trim()];
  return [];
}

// Attività PER CANTIERE: giorni[d].attivitaCantieri: string[], allineato per indice a
// giorni[d].cantieri. Lo stesso cantiere può comparire due volte nella stessa cella con
// due attività diverse (es. due sottotask Jira sotto due Task diversi, vedi
// weekly-jira-subtask.js). giorni[d].attivita resta scritto come RIEPILOGO della cella
// (attività distinte separate da ", ") per tutti i lettori che ragionano per cella
// (Controllo Produzione, mail, report, Mappa squadre): si aggiorna solo tramite
// pwCellSyncAttivita(), mai a mano. Le celle salvate prima di questa modifica hanno solo
// giorni[d].attivita, che vale per tutti i cantieri della cella.
function pwCellAttivitaAt(g, i) {
  if (!g) return '';
  if (Array.isArray(g.attivitaCantieri)) return (g.attivitaCantieri[i] || '').trim();
  return (g.attivita || '').trim();
}

// Allineata a pwCellCantieriRaw(g), con almeno un elemento: la cella vuota mostra
// comunque una riga cantiere "sintetica" con il suo campo attività.
function pwCellAttivitaRaw(g) {
  const n = Math.max(pwCellCantieriRaw(g).length, 1);
  const out = [];
  for (let i = 0; i < n; i++) out.push(pwCellAttivitaAt(g, i));
  return out;
}

// Coppie { cantiere, attivita } dei soli cantieri non vuoti — l'equivalente di
// pwCellCantieri() per chi ha bisogno dell'attività del singolo cantiere.
function pwCellVoci(g) {
  return pwCellCantieriRaw(g)
    .map((c, i) => ({ cantiere: (c || '').trim(), attivita: pwCellAttivitaAt(g, i) }))
    .filter(v => v.cantiere);
}

// Singole attività distinte della cella, per chi raccoglie le attività di più celle:
// g.attivita è il riepilogo già unito ("A, B"), e aggiungerlo così com'è a un Set
// ripeterebbe la stessa attività presente in celle diverse.
function pwCellAttivitaElenco(g) {
  return [...new Set(pwCellAttivitaRaw(g).filter(Boolean))];
}

// Converte una cella al formato per-cantiere (se non lo è già) e restituisce l'array,
// da chiamare PRIMA di aggiungere/togliere cantieri, per non perdere l'attività legacy.
function pwCellEnsureAttivitaArray(g) {
  if (!Array.isArray(g.attivitaCantieri)) g.attivitaCantieri = pwCellAttivitaRaw(g);
  const n = Math.max(pwCellCantieriRaw(g).length, 1);
  while (g.attivitaCantieri.length < n) g.attivitaCantieri.push('');
  return g.attivitaCantieri;
}

function pwCellSyncAttivita(g) {
  if (!g || !Array.isArray(g.attivitaCantieri)) return;
  const n = Math.max(pwCellCantieriRaw(g).length, 1);
  g.attivitaCantieri.length = Math.min(g.attivitaCantieri.length, n);
  g.attivita = [...new Set(g.attivitaCantieri.map(a => (a || '').trim()).filter(Boolean))].join(', ');
}

// Copia indipendente di una cella (copia/incolla in Griglia): solo i cantieri non vuoti,
// ciascuno con la sua attività.
function pwCellCopy(g) {
  const voci = pwCellVoci(g);
  if (!voci.length) return { cantieri: [], attivita: (g && g.attivita) || '' };
  const out = { cantieri: voci.map(v => v.cantiere), attivitaCantieri: voci.map(v => v.attivita) };
  pwCellSyncAttivita(out);
  return out;
}

/* ----- Stato ferie ----- */
// Struttura: pwFerie[anno][week][nomeOperatore] = { 0: tipo, 1: tipo, ..., 5: tipo }
// dove tipo è 'ferie' | 'non_disponibile' (assente, blocca l'assegnazione in Griglia esattamente
// come 'ferie') oppure false/assente (disponibile). Le settimane salvate prima di questa
// versione hanno ancora `true` booleano puro per i giorni di ferie: si legge sempre tramite
// pwFerieTipo()/troth-check (mai `=== true`), che tratta `true` come equivalente a 'ferie'.
let pwFerie = {};

// Normalizza il valore di una cella pwFerie in un tipo canonico, gestendo la retrocompatibilità
// col vecchio formato booleano. Ritorna null se il giorno non è segnato come assente.
// 'festivo' (festività nazionale messa di default, weekly-festivi.js) vale come 'ferie' per
// la disponibilità del giorno; i lettori di settimana lo saltano con pwFerieIsFestivo().
function pwFerieTipo(v) {
  if (v === true || v === 'ferie' || v === 'festivo') return 'ferie';
  if (v === 'non_disponibile') return 'non_disponibile';
  return null;
}

// Dettaglio ferie/permessi importato da Excel (ore + descrizione), a corredo del flag
// booleano pwFerie: pwFerieDettagli[anno][week][nomeOperatore][giorno] = [{ ore, descrizione }, ...]
// (array perché nello stesso giorno possono coesistere più voci, es. permesso + ferie).
// Vive nello stesso dominio di sync di pwFerie (row "ferie"), vedi pwFerieSave/pwFerieLoad.
let pwFerieDettagli = {};

// Doppia week (Opzione 1, a blocco): pwDoppiaWeek[anno][week][nomeOperatore] = true
// significa che un blocco doppia-week INIZIA in (anno, week) e copre week e week+1.
let pwDoppiaWeek = {};

// Sposta (anno, week) di delta settimane gestendo il cambio anno (52/53 week ISO)
function pwWeekAdd(anno, week, delta) {
  let y = anno, w = week + delta;
  while (w > weeksInYear(y)) { w -= weeksInYear(y); y++; }
  while (w < 1) { y--; w += weeksInYear(y); }
  return { anno: y, week: w };
}

// True se l'operatore ha almeno un giorno di ferie/non disponibilità nella settimana indicata
function pwHasFeriaWeek(anno, week, nome) {
  const wk = pwFerie[anno] && pwFerie[anno][week] ? pwFerie[anno][week][nome] : null;
  if (!wk) return false;
  // Il festivo è di tutti: non rende "in ferie" la settimana (Doppia week resta assegnabile).
  for (let i = 0; i < 6; i++) if (wk[i] && !pwFerieIsFestivo(wk[i])) return true;
  return false;
}

// True se in (anno, week) inizia un blocco doppia-week per l'operatore
function pwIsDwStart(anno, week, nome) {
  return !!(pwDoppiaWeek[anno] && pwDoppiaWeek[anno][week] && pwDoppiaWeek[anno][week][nome] === true);
}

// True se l'operatore ha almeno una cella con cantiere nella Griglia di (anno, week)
function pwOperatoreImpiegato(anno, week, nome) {
  const wk = (pwData[anno] && pwData[anno][week]) || [];
  const n = (nome || '').trim();
  if (!n) return false;
  return wk.some(bc => (bc.squadre || []).some(sq => (sq.operatori || []).some(op =>
    (op.nome || '').trim() === n && [0, 1, 2, 3, 4, 5].some(d => pwCellCantieri((op.giorni || {})[d]).length))));
}

// Doppia week EFFETTIVA: il flag da solo spesso è la disponibilità data dall'operatore a
// una trasferta lunga, messa prima di sapere dove andrà. È fuori sede davvero solo se in
// quella settimana (di inizio) è già impiegato in Griglia. Chi ha solo il flag resta
// pianificabile, sabato compreso (la doppia week lo comprende). Usata da Ricerca Squadre
// e Auto-pianifica per la disponibilità; la tab Doppia Week e le mail leggono il flag puro.
function pwIsDwEffettiva(anno, week, nome) {
  return pwIsDwStart(anno, week, nome) && pwOperatoreImpiegato(anno, week, nome);
}

// Genera mail: chi nella settimana aperta è segnato "Non disponibile" e non ha nessun
// giorno con cantiere in Griglia non compare nella mail (né nella squadra né in CC).
// Chi ha anche giorni di Ferie resta: la sezione Ferie lo elenca e va informato.
function pwMailEscludiNonDisp(nome) {
  const n = (nome || '').trim();
  const giorni = (pwFerie[pwAnno] && pwFerie[pwAnno][pwWeek] && pwFerie[pwAnno][pwWeek][n]) || {};
  const tipi = Object.values(giorni).filter(v => !pwFerieIsFestivo(v)).map(pwFerieTipo);
  if (!tipi.includes('non_disponibile') || tipi.includes('ferie')) return false;
  return !pwOperatoreImpiegato(pwAnno, pwWeek, n);
}

// Operatori (con nome) di una squadra che compaiono nella mail.
function pwMailOperatoriSquadra(sq) {
  return ((sq && sq.operatori) || []).filter(o => o.nome && o.nome.trim() && !pwMailEscludiNonDisp(o.nome));
}

function pwSetDwStart(anno, week, nome, val) {
  if (val) {
    if (!pwDoppiaWeek[anno]) pwDoppiaWeek[anno] = {};
    if (!pwDoppiaWeek[anno][week]) pwDoppiaWeek[anno][week] = {};
    pwDoppiaWeek[anno][week][nome] = true;
  } else if (pwDoppiaWeek[anno] && pwDoppiaWeek[anno][week]) {
    delete pwDoppiaWeek[anno][week][nome];
  }
}

// Conta i blocchi doppia-week (start) di un operatore: nell'insieme di settimane
// indicato (mese corrente) e nell'intero anno.
function pwDwCount(nome, weeksList, year) {
  let mese = 0;
  (weeksList || []).forEach(wk => { if (pwIsDwStart(wk.anno, wk.week, nome)) mese++; });
  let anno = 0;
  const y = pwDoppiaWeek[year];
  if (y) {
    Object.keys(y).forEach(wk => { if (y[wk] && y[wk][nome] === true) anno++; });
  }
  return { mese, anno };
}

// Ritorna le settimane ISO che toccano il mese (anno, mese 0-11), in ordine.
function pwMonthWeeks(anno, mese) {
  const seen = new Set();
  const out = [];
  const last = new Date(Date.UTC(anno, mese + 1, 0)).getUTCDate();
  for (let day = 1; day <= last; day++) {
    const iw = isoWeekYear(new Date(Date.UTC(anno, mese, day)));
    const key = `${iw.year}-${iw.week}`;
    if (!seen.has(key)) { seen.add(key); out.push({ anno: iw.year, week: iw.week }); }
  }
  return out;
}

async function pwFerieLoad() {
  try { const r = await sget('pw_ferie'); if (r) pwFerie = r; } catch(e) { pwFerie = {}; }
  try { const r = await sget('pw_ferie_dettagli'); if (r) pwFerieDettagli = r; } catch(e) { pwFerieDettagli = {}; }
}

async function pwDwLoad() {
  try { const r = await sget('pw_doppia_week'); if (r) pwDoppiaWeek = r; } catch(e) { pwDoppiaWeek = {}; }
}

async function pwFerieSave() {
  if (!sbGuardWrite()) return;
  pwUndoRegistra();
  _sbDirty.ferie = true;
  try { await sset('pw_ferie', pwFerie); } catch(e) { console.warn('pwFerieSave error', e); }
  try { await sset('pw_ferie_dettagli', pwFerieDettagli); } catch(e) { console.warn('pwFerieSave dettagli error', e); }
  // Ferie → ORE NON LAVORATE nello staffing (staffing-ferie.js): parte con lo stesso push
  await stfFerieDopoSalvataggio();
  // Push immediato su Supabase con debounce breve (500ms) per evitare perdita dati al refresh
  if (typeof _sbUser !== 'undefined' && _sbUser) {
    clearTimeout(_sbPwPushTimer);
    _sbPwPushTimer = setTimeout(() => sbPush(), 500);
  }
}

// Ritorna (creandolo se serve) l'array di dettagli [{ore, descrizione}] per operatore/giorno
// nella settimana correntemente aperta (pwAnno/pwWeek).
function pwGetFerieDettagliWeek() {
  if (!pwFerieDettagli[pwAnno]) pwFerieDettagli[pwAnno] = {};
  if (!pwFerieDettagli[pwAnno][pwWeek]) pwFerieDettagli[pwAnno][pwWeek] = {};
  return pwFerieDettagli[pwAnno][pwWeek];
}

function pwGetFerieWeek() {
  if (!pwFerie[pwAnno]) pwFerie[pwAnno] = {};
  if (!pwFerie[pwAnno][pwWeek]) pwFerie[pwAnno][pwWeek] = {};
  return pwFerie[pwAnno][pwWeek];
}

/* Assenze di poche ore (settimana aperta). L'import ferie da Excel segna 'ferie' il giorno
   intero anche per un permesso di 2h: le ore vere stanno solo in pwFerieDettagli. */
const PW_FERIE_ORE_GIORNATA = 8;

// Totale ore di assenza importate per operatore/giorno (0 = nessun dettaglio). Non crea oggetti.
function pwFerieOreGiorno(nome, g) {
  const dw = pwFerieDettagli[pwAnno] && pwFerieDettagli[pwAnno][pwWeek];
  const dett = dw && dw[nome] && dw[nome][g];
  return Array.isArray(dett) ? dett.reduce((s, d) => s + (Number(d.ore) || 0), 0) : 0;
}

/* Tipo di assenza solo se toglie l'operatore per TUTTA la giornata: 'ferie' con dettaglio
   importato inferiore a PW_FERIE_ORE_GIORNATA è un permesso parziale (quel giorno ha
   lavorato) → null. Flag manuale senza dettaglio e 'non_disponibile' restano giornata intera.
   Usato da Controllo Produzione per decidere se la cella pianificata va controllata. */
function pwFerieTipoGiornata(nome, g) {
  const fw = pwFerie[pwAnno] && pwFerie[pwAnno][pwWeek];
  const tipo = fw && fw[nome] ? pwFerieTipo(fw[nome][g]) : null;
  if (tipo !== 'ferie') return tipo;
  const ore = pwFerieOreGiorno(nome, g);
  return (ore > 0 && ore < PW_FERIE_ORE_GIORNATA) ? null : tipo;
}

/* Restituisce true se l'operatore è in ferie/non disponibile almeno un giorno della settimana corrente */
function pwIsInFerie(nomeOp) {
  const fw = pwGetFerieWeek();
  const days = fw[nomeOp];
  if (!days) return false;
  return Object.values(days).some(v => !!pwFerieTipo(v) && !pwFerieIsFestivo(v));
}

/* Restituisce true se l'operatore è già assegnato in qualsiasi commessa/squadra/cella
   della settimana corrente, ESCLUDENDO solo la cella (commessa+squadra+operatore) indicata
   da excludeCidx/excludeSidx/excludeOidx — cioè quella che si sta effettivamente modificando.
   Prima escludeva l'intero blocco commessa: un operatore già assegnato a un'altra squadra
   della STESSA commessa risultava erroneamente "libero". */
function pwIsGiaAssegnato(nomeOp, excludeCidx, excludeSidx, excludeOidx) {
  if (!nomeOp || !nomeOp.trim()) return false;
  const data = pwGetWeekData();
  for (let ci = 0; ci < data.length; ci++) {
    const bc = data[ci];
    const squadre = bc.squadre || [];
    for (let si = 0; si < squadre.length; si++) {
      const operatori = squadre[si].operatori || [];
      for (let oi = 0; oi < operatori.length; oi++) {
        if (ci === excludeCidx && si === excludeSidx && oi === excludeOidx) continue; // escludi solo la cella corrente
        const op = operatori[oi];
        if (op.nome && op.nome.trim() === nomeOp.trim()) return true;
      }
    }
  }
  return false;
}

// Tipo di assenza prevalente dell'operatore nella settimana corrente, per badge/status: se
// anche un solo giorno è 'non_disponibile' lo segnala come tale (più specifico e rilevante
// da vedere in fase di assegnazione di quanto lo sia il generico 'ferie'), altrimenti 'ferie'
// se presente, altrimenti null. Non distingue i singoli giorni: per quello si legge la cella
// pwFerie del giorno specifico (vedi pwFerieTipo() nella Griglia).
function pwFerieTipoWeek(nomeOp) {
  const fw = pwGetFerieWeek();
  const days = fw[nomeOp];
  if (!days) return null;
  let hasFerie = false;
  for (const v of Object.values(days)) {
    if (pwFerieIsFestivo(v)) continue; // festivo di tutti: non è una ferie della persona
    const t = pwFerieTipo(v);
    if (t === 'non_disponibile') return 'non_disponibile';
    if (t === 'ferie') hasFerie = true;
  }
  if (!hasFerie) return null;
  // Ferie su tutti i giorni lavorativi (lun-ven) = 'ferie'; solo alcuni giorni =
  // 'ferie_parziale', colore diverso in Griglia per non sembrare indisponibile tutta la week.
  // Un festivo conta come giorno coperto (ferie lun-gio + venerdì festivo = tutta la week).
  for (let d = 0; d < 5; d++) if (pwFerieTipo(days[d]) !== 'ferie') return 'ferie_parziale';
  return 'ferie';
}

// Etichetta giorni di ferie della settimana corrente, es. "Lun, Mar"
function pwFerieGiorniLabel(nomeOp) {
  const days = pwGetFerieWeek()[nomeOp] || {};
  const NOMI = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'];
  return NOMI.filter((_, d) => pwFerieTipo(days[d]) === 'ferie' && !pwFerieIsFestivo(days[d])).join(', ');
}

/* Calcola stato operatore: 'ferie' | 'ferie_parziale' | 'non_disponibile' | 'assegnato' | 'libero'
   excludeCidx/excludeSidx/excludeOidx = cella corrente, esclusa dal check assegnato */
function pwStatoOperatore(nomeOp, excludeCidx, excludeSidx, excludeOidx) {
  if (!nomeOp || !nomeOp.trim()) return 'libero';
  const tipo = pwFerieTipoWeek(nomeOp);
  if (tipo) return tipo;
  if (pwIsGiaAssegnato(nomeOp, excludeCidx, excludeSidx, excludeOidx)) return 'assegnato';
  return 'libero';
}

/* ----- Render griglia ferie ----- */
function pwFerieRender() {
  // Festivi di default sulla settimana mostrata (operatori nuovi compresi): weekly-festivi.js
  pwFestiviApplicaSettimana(pwAnno, pwWeek);
  const fw = pwGetFerieWeek();
  const monday = isoWeekToMonday(pwAnno, pwWeek);
  const days = [];
  for (let i = 0; i < 6; i++) {
    const d = new Date(monday);
    d.setUTCDate(monday.getUTCDate() + i);
    days.push(d);
  }
  const DAY_NAMES = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'];
  const today = new Date().toISOString().slice(0, 10);
  const festivi = [0, 1, 2, 3, 4, 5].map(i => pwFestivoDi(pwAnno, pwWeek, i));
  const festiviAuto = _pwFestivoDaApplicare(pwAnno, pwWeek); // nel passato non si mettono

  // Label settimana
  const labelEl = document.getElementById('pw-ferie-week-label');
  if (labelEl) labelEl.textContent = `WEEK ${pwWeek} · ${formatDate(days[0])} — ${formatDate(days[5])} ${pwAnno}`;

  const gridEl = document.getElementById('pw-ferie-grid');
  if (!gridEl) return;

  // Ordinamento, selezione e ricerca: weekly-ferie-massiva.js
  pwFerieSelCheckWeek();
  const gruppi = pwFerieOperatoriOrdinati(fw);
  const sortEl = document.getElementById('pw-ferie-sort');
  if (sortEl) sortEl.value = pwFerieSortMode();
  const cols = `200px repeat(6, 1fr) 130px`;

  // Header
  let html = `<div class="pw-ferie-header-row" style="grid-template-columns:${cols};">
    <div class="pw-ferie-op-cell text-[10px] text-rose-700 uppercase font-bold">
      <input type="checkbox" class="pw-ferie-sel-cb pw-ferie-sel-all no-print" title="Seleziona / deseleziona tutti" onclick="pwFerieSelAll(this.checked)">Cognome Nome</div>
    ${days.map((d, i) => {
      const ds = d.toISOString().slice(0, 10);
      const isSab = i === 5;
      const isTod = ds === today;
      const fest = festivi[i];
      return `<div class="pw-ferie-day-header ${isSab ? 'sabato' : ''} ${isTod ? 'today' : ''} ${fest ? 'festivo' : ''}">
        ${DAY_NAMES[i]}<div class="pw-date">${formatDate(d)}</div>${fest ? '<div class="pw-festivo-nome">🎉 ' + esc(fest) + '</div>' : ''}
      </div>`;
    }).join('')}
    <div class="pw-ferie-day-header text-[10px] text-rose-700 uppercase font-bold">Settimana</div>
  </div>`;

  // Righe operatori: prima il pool interno, poi la sezione separata dei dipendenti dei
  // fornitori (un sotto-titolo per fornitore). Stesse celle, stesso salvataggio per nome.
  const dw = pwGetFerieDettagliWeek();
  const rigaHtml = ({ nome, label }) => {
    const row = (fw[nome] || {});
    const allSet = [0,1,2,3,4,5].every(i => !!row[i]);
    const dettRow = dw[nome] || {};
    const sel = _pwFerieSel.has(nome);
    return `<div class="pw-ferie-row${sel ? ' selezionata' : ''}" data-op="${esc(nome)}" style="grid-template-columns:${cols};">
      <label class="pw-ferie-op-cell" title="${esc(nome)} — Maiusc+click per selezionare un intervallo">
        <input type="checkbox" class="pw-ferie-sel-cb no-print" data-op="${esc(nome)}" ${sel ? 'checked' : ''} onclick="pwFerieSelClick(event, this)">${esc(label)}</label>
      ${days.map((d, i) => {
        const tipo = pwFerieTipo(row[i]);
        const checked = !!tipo;
        const isSab = i === 5;
        const dett = checked ? dettRow[i] : null;
        const importata = !!(dett && dett.length > 0);
        const badge = importata ? pwFerieDettaglioBadge(nome, i, dett) : '';
        const festivo = pwFerieIsFestivo(row[i]);
        const lavoraFestivo = festiviAuto && !!festivi[i] && !checked; // festivo tolto: lavora
        const cls = ['pw-ferie-cell', isSab ? 'sabato' : '', checked ? 'assente' : '',
          tipo === 'non_disponibile' ? 'non-disponibile' : '', festivo ? 'festivo' : '',
          lavoraFestivo ? 'festivo-lavora' : '', importata ? 'importata' : ''].filter(Boolean).join(' ');
        const titolo = festivo ? festivi[i] + ' (festivo) — togli la spunta se lavora'
          : lavoraFestivo ? festivi[i] + ': lavora — click destro per rimettere il festivo'
          : importata ? '' : (tipo ? 'Click destro per cambiare tipo assenza' : '');
        return `<div class="${cls}" oncontextmenu="return pwFerieCellCtxMenu(event, '${jsAttr(nome)}', ${i})"
            title="${esc(titolo)}">
          <input type="checkbox" class="pw-ferie-cb pw-write-action"
            data-op="${nome.replace(/"/g, '&quot;')}" data-day="${i}"
            ${checked ? 'checked' : ''}
            onchange="pwToggleFeria(this)">
          ${festivo ? '<span class="pw-festivo-chip">🎉</span>' : lavoraFestivo ? '<span class="pw-festivo-chip lavora">💼</span>' : ''}${badge}
        </div>`;
      }).join('')}
      <div class="pw-ferie-cell" style="padding:2px 6px;">
        <button class="pw-write-action" data-op="${nome.replace(/"/g, '&quot;')}" onclick="pwFerieToggleWeek(this.dataset.op)"
          title="${allSet ? 'Rimuovi le ferie da tutta la settimana' : 'Applica le ferie a tutta la settimana'}"
          style="width:100%;font-size:11px;font-weight:600;border-radius:5px;padding:3px 6px;cursor:pointer;border:1px solid ${allSet ? '#fca5a5' : '#cbd5e1'};background:${allSet ? '#fee2e2' : '#f8fafc'};color:${allSet ? '#991b1b' : '#475569'};white-space:nowrap;">
          ${allSet ? 'Tutta la Settimana' : 'Tutta la Settimana'}
        </button>
      </div>
    </div>`;
  };
  gruppi.interni.forEach(o => { html += rigaHtml(o); });

  if (gruppi.fornitori.length) {
    html += '<div class="pw-ferie-section">🏢 Operatori dei fornitori' +
      '<span class="pw-ferie-section-n">' + gruppi.fornitori.length + '</span></div>';
    let fornCorrente = null;
    gruppi.fornitori.forEach(o => {
      if (o.fornitore !== fornCorrente) {
        fornCorrente = o.fornitore;
        html += '<div class="pw-ferie-subsection">' + esc(o.fornitore) + '</div>';
      }
      html += rigaHtml(o);
    });
  }

  gridEl.innerHTML = html;
  pwFerieSelSync();
  pwFerieSearchApply(false);

  // Riepilogo disponibili
  pwFerieSummaryRender(days, DAY_NAMES, today);
}

// Riepilogo "disponibili per giorno": conta il pool interno come prima; i dipendenti dei
// fornitori (sezione separata) hanno una riga a parte sotto, solo se ce ne sono.
function pwFerieSummaryRender(days, DAY_NAMES, today) {
  const fw = pwGetFerieWeek();
  const sumEl = document.getElementById('pw-ferie-summary');
  if (!sumEl) return;
  const allOps = _pwFerieNomiInterni;
  const fornOps = _pwFerieNomiFornitori;

  const cols = `repeat(6, 1fr)`;
  let html = `<div style="display:grid;grid-template-columns:${cols};gap:8px;">`;
  days.forEach((d, i) => {
    const ds = d.toISOString().slice(0, 10);
    const isSab = i === 5;
    const isTod = ds === today;
    const inFerie = allOps.filter(nome => pwFerieTipo((fw[nome] || {})[i]));
    const disponibili = allOps.length - inFerie.length;
    const fest = pwFestivoDi(pwAnno, pwWeek, i);
    const borderColor = isTod ? '#f59e0b' : fest ? '#d97706' : isSab ? '#fb923c' : '#e2e8f0';
    html += `<div style="border:1px solid ${borderColor};border-radius:8px;padding:10px 8px;text-align:center;background:${isTod ? '#fef9c7' : fest ? '#fef3c7' : isSab ? '#fff7ed' : '#f8fafc'}">
      <div style="font-size:11px;font-weight:700;color:#475569;">${DAY_NAMES[i]}</div>
      <div style="font-size:9px;color:#94a3b8;margin-bottom:${fest ? 2 : 6}px;">${formatDate(d)}</div>
      ${fest ? '<div style="font-size:9px;font-weight:700;color:#92400e;margin-bottom:4px;">🎉 ' + esc(fest) + '</div>' : ''}
      <div style="font-size:22px;font-weight:800;color:${disponibili === 0 ? '#ef4444' : '#10b981'};">${disponibili}</div>
      <div style="font-size:9px;color:#64748b;">disponibili</div>
      ${inFerie.length > 0 ? `<div style="font-size:9px;color:#be123c;margin-top:4px;border-top:1px solid #fecdd3;padding-top:4px;">${inFerie.length} assente/i</div>` : ''}
      ${fornOps.length ? '<div style="font-size:9px;color:#475569;margin-top:4px;border-top:1px dashed #cbd5e1;padding-top:4px;" title="Dipendenti dei fornitori disponibili / totale">🏢 ' +
        fornOps.filter(nome => !pwFerieTipo((fw[nome] || {})[i])).length + '/' + fornOps.length + ' fornitori</div>' : ''}
    </div>`;
  });
  html += '</div>';

  if (allOps.length === 0 && fornOps.length === 0) {
    sumEl.innerHTML = '<div class="text-xs text-slate-400 italic">Nessun operatore presente.</div>';
    return;
  }

  sumEl.innerHTML = html;
}

// Toggle rapido (checkbox, click sinistro): spunta = tipo 'ferie', deseleziona = libero.
// Per scegliere "Non disponibile" (o rimuovere l'assenza lasciando la spunta) si usa il
// click destro sulla cella, vedi pwFerieCellCtxMenu()/pwSetFeriaTipo().
async function pwToggleFeria(cb) {
  if (!sbGuardWrite()) return;
  const nome = cb.dataset.op;
  const day = parseInt(cb.dataset.day);
  const fw = pwGetFerieWeek();
  // Giorno festivo: la spunta rimette il festivo, toglierla = "lavora nel festivo".
  const fest = pwFestivoDi(pwAnno, pwWeek, day);
  if (!cb.checked) {
    const ok = pwFerieIsFestivo((fw[nome] || {})[day])
      ? await showConfirmAsync(`${nome} lavora il giorno di ${fest}? Il festivo viene tolto solo a lui e diventa assegnabile in Griglia.`, 'Lavora')
      : await showConfirmAsync(`Rimuovere l'assenza di ${nome}?`, 'Rimuovi');
    if (!ok) { cb.checked = true; return; }
  }
  if (!fw[nome]) fw[nome] = {};
  fw[nome][day] = cb.checked ? (fest ? PW_FESTIVO : 'ferie') : false;
  if (fest) {
    // Il festivo cambia colore/etichetta della cella: ridisegno completo (caso raro).
    const dwF = pwGetFerieDettagliWeek();
    if (!cb.checked && dwF[nome]) delete dwF[nome][day];
    await pwFerieSave();
    pwFerieRender();
    return;
  }
  // Se l'assenza viene tolta a mano, il dettaglio ore/descrizione importato da Excel
  // (se presente) non ha più senso: lo scarto per non mostrare un badge "fantasma".
  const dw = pwGetFerieDettagliWeek();
  if (!cb.checked && dw[nome]) delete dw[nome][day];
  // Aggiorna classi/badge della cella senza re-render completo della griglia (194 righe)
  const cell = cb.closest('.pw-ferie-cell');
  if (cell) {
    cell.classList.toggle('assente', cb.checked);
    // Il checkbox imposta sempre 'ferie' senza dettaglio: eventuali classi/badge residui
    // di uno stato precedente (non disponibile, importato) non sono più validi.
    cell.classList.remove('non-disponibile', 'importata');
    const badgeEl = cell.querySelector('.pw-ferie-badge');
    if (badgeEl) badgeEl.remove();
  }
  await pwFerieSave();
  // Aggiorna summary senza re-render completo (nomi delle due sezioni dall'ultimo render)
  const monday = isoWeekToMonday(pwAnno, pwWeek);
  const days = [];
  for (let i = 0; i < 6; i++) {
    const d = new Date(monday); d.setUTCDate(monday.getUTCDate() + i); days.push(d);
  }
  pwFerieSummaryRender(days, ['Lun','Mar','Mer','Gio','Ven','Sab'], new Date().toISOString().slice(0,10));
}

// Applica o rimuove le ferie a tutta la settimana (6 giorni) per un operatore.
async function pwFerieToggleWeek(nome) {
  if (!sbGuardWrite()) return;
  const fw = pwGetFerieWeek();
  if (!fw[nome]) fw[nome] = {};
  const allSet = [0,1,2,3,4,5].every(i => !!fw[nome][i]);
  // Se tutta piena -> svuota, altrimenti riempi di 'ferie'. I giorni festivi restano (o
  // tornano) 'festivo': svuotare la settimana non vuol dire lavorare a Natale.
  for (let i = 0; i < 6; i++) {
    const fest = pwFestivoDi(pwAnno, pwWeek, i);
    if (fest && (allSet || !fw[nome][i] || pwFerieIsFestivo(fw[nome][i]))) fw[nome][i] = PW_FESTIVO;
    else fw[nome][i] = allSet ? false : 'ferie';
  }
  // Come pwToggleFeria: svuotando la settimana si scartano anche i dettagli importati.
  if (allSet) {
    const dw = pwGetFerieDettagliWeek();
    delete dw[nome];
  }
  await pwFerieSave();
  pwFerieRender();
}

/* ----- Click destro su una cella Ferie: scelta del tipo di assenza -----
   Coerente con il pattern già usato in Griglia (weekly-clipboard-cantiere.js): click
   sinistro/checkbox resta il toggle rapido "Ferie", click destro apre un mini-menu per
   scegliere esplicitamente "Ferie" / "Non disponibile" o rimuovere l'assenza. */
function pwFerieCellCtxMenu(ev, nome, day) {
  if (helpGuidaSuBottone(ev)) return true;
  ev.preventDefault();
  const fw = pwGetFerieWeek();
  const valore = (fw[nome] || {})[day];
  const tipoAttuale = pwFerieTipo(valore);
  const fest = pwFestivoDi(pwAnno, pwWeek, day);
  const voceFestivo = fest ? [{ label: (pwFerieIsFestivo(valore) ? '✓ ' : '') + '🎉 Festivo (' + fest + ')', helpKey: 'pw-ctx-festivo',
    disabled: !sbCanWrite(), onClick: () => pwSetFeriaTipo(nome, day, PW_FESTIVO) }] : [];
  _pwShowCtxMenu(ev.clientX, ev.clientY, voceFestivo.concat([
    { label: (tipoAttuale === 'ferie' && !pwFerieIsFestivo(valore) ? '✓ ' : '') + '🏖 Ferie', helpKey: 'pw-ctx-ferie', disabled: !sbCanWrite(), onClick: () => pwSetFeriaTipo(nome, day, 'ferie') },
    { label: (tipoAttuale === 'non_disponibile' ? '✓ ' : '') + '🚫 Non disponibile', helpKey: 'pw-ctx-non-disp', disabled: !sbCanWrite(), onClick: () => pwSetFeriaTipo(nome, day, 'non_disponibile') },
    { label: pwFerieIsFestivo(valore) ? '💼 Lavora nel festivo' : '✕ Rimuovi assenza', helpKey: 'pw-ctx-rimuovi-assenza', disabled: !tipoAttuale || !sbCanWrite(), onClick: () => pwSetFeriaTipo(nome, day, null) },
  ]));
  return false;
}

async function pwSetFeriaTipo(nome, day, tipo) {
  if (!sbGuardWrite()) return;
  const fw = pwGetFerieWeek();
  if (!fw[nome]) fw[nome] = {};
  fw[nome][day] = tipo || false;
  if (!tipo) {
    const dw = pwGetFerieDettagliWeek();
    if (dw[nome]) delete dw[nome][day];
  }
  await pwFerieSave();
  pwFerieRender();
}

async function pwLoad() {
  await pwUndoFlush();  // Indietro/Avanti: registra l'eventuale modifica in attesa prima di rileggere
  try {
    const r = await sget('pw_data');
    if (r) pwData = r;
  } catch(e) { pwData = {}; }
  await pwFerieLoad();
  await pwDwLoad();
  pwFestiviApplica();   // festivi di default (solo in memoria), prima del rebase: non è un passo
  await pwUndoRebase();
}

async function pwSave() {
  if (!sbGuardWrite()) return;
  pwUndoRegistra();
  _sbDirty.planning = true;
  try { await sset('pw_data', pwData); } catch(e) { console.warn('pwSave error', e); }
  // Programmazione: un comune collegato che entra in Griglia passa da Backlog a Pianificazione.
  if (typeof prgOnGrigliaSalvata === 'function') prgOnGrigliaSalvata();
  // Push immediato su Supabase con debounce breve (500ms) per evitare perdita dati al refresh
  if (typeof _sbUser !== 'undefined' && _sbUser) {
    clearTimeout(_sbPwPushTimer);
    _sbPwPushTimer = setTimeout(() => sbPush(), 500);
  }
}

function pwGetWeekData() {
  if (!pwData[pwAnno]) pwData[pwAnno] = {};
  if (!pwData[pwAnno][pwWeek]) pwData[pwAnno][pwWeek] = [];
  return pwData[pwAnno][pwWeek];
}

// "Note generali" del modal Genera mail: testo libero specifico della settimana corrente
// (a differenza di orario/CC, che sono impostazioni globali). Vive in pwData (dominio
// "planning"), quindi persiste e si sincronizza tra utenti come il resto della Griglia.
function pwGetNoteGeneraliWeek() {
  return (pwData.noteGenerali && pwData.noteGenerali[pwAnno] && pwData.noteGenerali[pwAnno][pwWeek]) || '';
}

/* ----- Calcola commesse e operatori validi per la settimana corrente ----- */
function pwGetCommesseValide() {
  const monday = isoWeekToMonday(pwAnno, pwWeek);
  const mese = monday.getUTCMonth(); // 0-based

  // 1. Commesse dallo staffing con almeno una riga con gg>0 nel mese
  const commesseConStaffing = new Set();
  state.staffing.forEach(r => {
    if (r.commessa && r.commessa !== 'ORE NON LAVORATE' && (Number(r.mesi[mese]) || 0) > 0) {
      commesseConStaffing.add(r.commessa);
    }
  });

  // 2. Tutte le commesse attive (incluse quelle promosse da pipeline o create manualmente)
  //    che NON sono già coperte dallo staffing
  state.commesse_attive.forEach(ca => {
    const nome = ca.progetto || ca.nome;
    if (nome && nome !== 'ORE NON LAVORATE') {
      commesseConStaffing.add(nome);
    }
  });

  // 3. Commesse attive da meta (create/modificate manualmente)
  Object.keys(state.commesse_attive_meta || {}).forEach(nome => {
    if (nome && nome !== 'ORE NON LAVORATE') {
      commesseConStaffing.add(nome);
    }
  });

  // Escludi commesse escluse permanentemente — non devono apparire nel selettore
  const nomiChiuse = new Set(
    (state.commesse_escluse || []).map(n => (n||'').trim()).filter(Boolean)
  );
  return [...commesseConStaffing].filter(n => !nomiChiuse.has((n||'').trim())).sort();
}

function pwGetOperatoriPerCommessa(commessaNome) {
  const monday = isoWeekToMonday(pwAnno, pwWeek);
  const mese = monday.getUTCMonth();

  // Operatori con gg>0 su questa commessa nel mese (dallo staffing)
  const nomi = new Set();
  state.staffing
    .filter(r => r.commessa === commessaNome && (Number(r.mesi[mese]) || 0) > 0)
    .forEach(r => nomi.add(r.risorsa));

  // Se la commessa non ha righe staffing (es. promossa da pipeline o creata manualmente)
  // restituisci tutti gli operatori del sistema come fallback
  if (nomi.size === 0) {
    getOperatoriAttiviSettimana()
      .map(o => o.nome_esteso || o.nome)
      .filter(Boolean)
      .forEach(n => nomi.add(n));
  }

  return [...nomi].sort();
}

