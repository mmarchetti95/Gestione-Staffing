/* ==================== SOTTOTASK JIRA DA GRIGLIA SETTIMANALE ====================
   Flusso: bottone "🎫 Sottotask Jira" nell'header di ogni blocco commessa in
   Griglia -> pwJiraSubtaskInit(cIdx), oppure lo stesso bottone nell'header di
   una singola squadra -> pwJiraSubtaskInit(cIdx, sIdx), che limita i comuni
   considerati ai soli operatori di quella squadra. Richiede che la commessa
   abbia "Codice progetto Jira" ed "Epic Jira" configurati in anagrafica (dashboard-commessa-attiva.js).
   Per ogni comune/cantiere pianificato questa settimana si sceglie un Task Jira
   (sotto l'Epic della commessa, scelta da rifare ogni volta, non cacheata), poi
   si seleziona puntualmente quali dei sottotask proposti creare davvero (per
   operatore/comune, non solo per comune intero), poi si compilano gli eventuali
   campi extra obbligatori in creazione su quel progetto (Data scadenza, Stima
   originale, Activity Type, Target Production, Production Weight (%), Start
   date pianificato, Tempo Team — vedi pwJiraFetchExtraFields), infine si crea un sottotask per ogni
   operatore assegnato: "[Attività] - [Comune] - [Cognome]".
   Anteprima obbligatoria (dryRun) prima di ogni creazione reale — vedi jira-create-subtask
   Edge Function per il contratto e il check di idempotenza per assignee/Task.
*/

HELP_TEXTS['pw-sottotask-jira'] = 'Crea sottotask su Jira per gli operatori pianificati questa settimana su QUESTA commessa (o, se lanciato dal bottone nell\'header di una squadra, solo per quella squadra): uno per operatore, cantiere/attività e GIORNO ("[Attività] - [Comune] - [Cognome] - Week 44 - Gio 29/10/2026"), con data inizio e scadenza nel giorno stesso. Di solito si lancia il giovedì/venerdì per la settimana dopo, e di nuovo durante la settimana per i giorni aggiunti o cambiati: i giorni che hanno già il sottotask non vengono ricreati.\n\nRichiede di scegliere Epic e Task Jira per ogni cantiere/attività, poi permette di selezionare giorno per giorno quali sottotask creare davvero. Mostra sempre un\'anteprima (dryRun) prima di creare qualsiasi cosa su Jira.\n\nSe la commessa ha il catalogo «🏷️ Attività e KPI», ogni sottotask riceve il suo KPI_Quantità target: il target giornaliero della squadra diviso chi della squadra è quel giorno sullo stesso cantiere con la stessa attività (da solo prende il target intero). In quel caso il Target Production del Task non viene più copiato. Le attività non produttive (Viaggio, Riposo…) partono senza spunta.\n\nGli indicatori 🎫 sono condivisi con i colleghi. Richiede il "Codice progetto Jira" configurato sulla commessa.';

/* ----- Pannello di ricerca condiviso (Epic/Task Jira) -----
   Clone parametrico del pattern "tendina custom" di weekly-strumenti.js
   (pw-str-panel), qui riusato per liste caricate on-demand da Jira invece che
   da una cache statica. */
let _pwJiraPanelTarget = null;
let _pwJiraPanelReqId = 0;

function pwJiraSearchPanelEnsure() {
  let p = document.getElementById('pw-jira-panel');
  if (p) return p;
  p = document.createElement('div');
  p.id = 'pw-jira-panel';
  p.className = 'pw-str-panel';
  p.style.cssText = 'position:fixed;z-index:100060;width:320px;display:none;overflow:hidden;';
  p.innerHTML = '<div class="pw-str-panel-search"><input id="pw-jira-panel-search" type="text" placeholder="Cerca…"></div><div id="pw-jira-panel-list" style="overflow-y:auto;"></div>';
  document.body.appendChild(p);
  let debounceTimer = null;
  p.querySelector('#pw-jira-panel-search').addEventListener('input', e => {
    clearTimeout(debounceTimer);
    const val = e.target.value;
    debounceTimer = setTimeout(() => pwJiraSearchPanelLoad(val), 300);
  });
  document.addEventListener('mousedown', e => {
    const pan = document.getElementById('pw-jira-panel');
    if (pan && pan.style.display !== 'none' && !pan.contains(e.target) && !(e.target.classList && e.target.classList.contains('pw-jira-panel-trigger'))) pwJiraSearchPanelClose();
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') pwJiraSearchPanelClose(); });
  return p;
}

function pwJiraSearchPanelClose() {
  const p = document.getElementById('pw-jira-panel');
  if (p) p.style.display = 'none';
  _pwJiraPanelTarget = null;
}

// triggerBtn: elemento che apre il pannello (posizionato subito sotto).
// opts.fetchItems(search): Promise<[{key,summary}]> (anche un array sincrono va bene, viene comunque
// atteso con await). opts.onPick(item|null). opts.renderItem(item): stringa HTML per la riga della
// lista — di default "chiave · summary" (Epic/Task), sovrascrivibile per liste senza quella forma
// (es. valori di un campo select, vedi pwExtraFieldSelectOpen).
function pwJiraSearchPanel(triggerBtn, opts) {
  const p = pwJiraSearchPanelEnsure();
  _pwJiraPanelTarget = { fetchItems: opts.fetchItems, onPick: opts.onPick, renderItem: opts.renderItem, emptyLabel: opts.emptyLabel || '— nessuno —' };
  const r = triggerBtn.getBoundingClientRect();
  p.style.display = 'block';
  p.style.left = Math.max(6, Math.min(r.left, window.innerWidth - 330)) + 'px';
  p.style.top = (r.bottom + 2) + 'px';
  const avail = window.innerHeight - r.bottom - 16;
  const list = p.querySelector('#pw-jira-panel-list');
  list.style.maxHeight = Math.max(120, Math.min(320, avail)) + 'px';
  const search = p.querySelector('#pw-jira-panel-search');
  search.value = '';
  pwJiraSearchPanelLoad('');
  setTimeout(() => search.focus(), 0);
}

async function pwJiraSearchPanelLoad(filter) {
  const list = document.getElementById('pw-jira-panel-list');
  const target = _pwJiraPanelTarget;
  if (!list || !target) return;
  const reqId = ++_pwJiraPanelReqId;
  list.innerHTML = '<div style="padding:8px;font-size:11px;color:#94a3b8;">⏳ Ricerca…</div>';
  let items = [];
  try {
    items = await target.fetchItems(filter);
  } catch (e) {
    if (reqId !== _pwJiraPanelReqId) return; // superata da una ricerca più recente
    list.innerHTML = `<div style="padding:8px;font-size:11px;color:#b91c1c;">Errore: ${esc(e.message || String(e))}</div>`;
    return;
  }
  if (reqId !== _pwJiraPanelReqId) return;
  let html = `<div class="pw-str-item empty" data-idx="-1">${esc(target.emptyLabel)}</div>`;
  if (!items || items.length === 0) {
    html += '<div style="padding:8px;font-size:11px;color:#94a3b8;">Nessun risultato.</div>';
  } else {
    items.forEach((it, i) => {
      const rowHtml = target.renderItem ? target.renderItem(it) : (() => {
        const typeTag = it.issuetype ? `<span style="color:#94a3b8;">[${esc(it.issuetype)}]</span> ` : '';
        return `${typeTag}<b>${esc(it.key)}</b> · ${esc(it.summary)}`;
      })();
      html += `<div class="pw-str-item" data-idx="${i}">${rowHtml}</div>`;
    });
  }
  list.innerHTML = html;
  list.querySelectorAll('.pw-str-item').forEach(el => {
    el.onclick = () => {
      const idx = parseInt(el.dataset.idx);
      target.onPick(idx >= 0 ? items[idx] : null);
      pwJiraSearchPanelClose();
    };
  });
}

/* ----- Tendina custom con ricerca per i campi extra a scelta fissa (Activity Type,
   Tempo Team, ...) di pwJiraSubtaskOpenExtraFieldsModal. Riusa il pannello di ricerca
   Epic/Task (stesso markup/posizionamento/scroll di pwJiraSearchPanel) invece di un
   <select> nativo: la lista di un progetto Jira può avere molte voci, e un <select>
   nativo su alcuni browser/OS non si apre sempre verso il basso né è ricercabile. -----*/
let _pwExtraFieldsByKey = {};

function pwExtraFieldSelectOpen(btn) {
  const key = btn.dataset.selectFor;
  const field = _pwExtraFieldsByKey[key];
  if (!field) return;
  pwJiraSearchPanel(btn, {
    fetchItems: search => {
      const f = (search || '').toLowerCase().trim();
      return (field.allowedValues || []).filter(v => !f || v.value.toLowerCase().includes(f));
    },
    renderItem: v => esc(v.value),
    emptyLabel: '— seleziona —',
    onPick: v => pwExtraFieldSelectPick(key, v),
  });
}

function pwExtraFieldSelectPick(key, v) {
  const container = document.getElementById('modal-root');
  if (!container) return;
  const hidden = Array.from(container.querySelectorAll('input[type="hidden"][data-select-value]')).find(el => el.dataset.selectValue === key);
  const trigger = Array.from(container.querySelectorAll('.pw-extra-select-trigger')).find(el => el.dataset.selectFor === key);
  if (hidden) hidden.value = v ? String(v.id) : '';
  if (trigger) {
    const label = trigger.querySelector('.pw-extra-select-label');
    if (label) label.textContent = v ? v.value : '— seleziona —';
  }
}

/* ----- Chiamate alle Edge Function Jira (stesso schema di errore di pwFetchStrumenti) ----- */
async function pwJiraFetchEpics(projectKey, search) {
  if (!_sbClient || !_sbUser) throw new Error('Non connesso a Supabase.');
  const { data, error } = await _sbClient.functions.invoke('jira-list-epics', { body: { projectKey, search } });
  if (error) throw new Error(await _cpEdgeErr(error, 'jira-list-epics'));
  if (data && data.error) throw new Error(data.error);
  return Array.isArray(data && data.epics) ? data.epics : [];
}

async function pwJiraFetchTasks(epicKey, search) {
  if (!_sbClient || !_sbUser) throw new Error('Non connesso a Supabase.');
  const { data, error } = await _sbClient.functions.invoke('jira-list-tasks', { body: { epicKey, search } });
  if (error) throw new Error(await _cpEdgeErr(error, 'jira-list-tasks'));
  if (data && data.error) throw new Error(data.error);
  return Array.isArray(data && data.tasks) ? data.tasks : [];
}

// Production Weight ricalcolato su tutti i sottotask del Task (v18.199.0):
// scelta dello Step 1.5, e conteggi/esito per Task restituiti dall'ultima
// chiamata a jira-create-subtask (vedi "Ricalcolo Production Weight" lato
// Edge Function).
let _pwJiraWeightRecalc = false;
let _pwJiraWeightInfo = null;

// Item per chiamata alla Edge Function: con i sottotask giornalieri una settimana ne ha
// centinaia, e in una sola chiamata si sforava il tempo massimo. Gli item di uno stesso
// operatore sono consecutivi, così la ricerca dei suoi sottotask esistenti sotto un Task
// (una per coppia Task+operatore, lato server) serve a tutti i suoi giorni del blocco.
const PW_JIRA_CHUNK = 20;

async function _pwJiraInvokeCreate(body) {
  const { data, error } = await _sbClient.functions.invoke('jira-create-subtask', { body });
  if (error) throw new Error(await _cpEdgeErr(error, 'jira-create-subtask'));
  if (data && data.error) throw new Error(data.error);
  return data || {};
}

/* onProgress(fatti, totale) opzionale. In anteprima (dryRun) un blocco fallito fa fallire
   tutto (l'utente riprova); in creazione no: i blocchi già passati hanno creato sottotask
   veri, quindi un blocco fallito diventa un errore per ciascuno dei suoi item e si va avanti.
   Il Production Weight si ricalcola alla fine, una chiamata per Task (mode recalcWeights). */
async function pwJiraCreateSubtasks(items, dryRun, extraFields, onProgress) {
  if (!_sbClient || !_sbUser) throw new Error('Non connesso a Supabase.');
  // week: usata lato server solo per il controllo anti-duplicati degli item senza
  // "data" (sottotask settimanali, client precedenti alla v18.229.0).
  // Production Weight: in UI resta in percentuale (50 = 50%), ma il campo Jira
  // e' normalizzato a 1 (0.5 = 50%) — inviare 50 mostrava 5000%. Conversione
  // solo qui, su copie, perche' gli stessi item servono ad anteprima e creazione.
  const payloadItems = items.map(item => {
    const w = item.productionWeight;
    if (w === undefined || w === null || w === '') return item;
    const pct = parseFloat(String(w).replace(',', '.'));
    if (!isFinite(pct)) return item;
    return Object.assign({}, item, { productionWeight: Math.round(pct * 100) / 10000 });
  });
  _pwJiraWeightInfo = null;
  const results = [];
  const pesi = {}; // taskKey -> { esistenti, nuovi } (anteprima)
  for (let i = 0; i < payloadItems.length; i += PW_JIRA_CHUNK) {
    const chunk = payloadItems.slice(i, i + PW_JIRA_CHUNK);
    let data;
    try {
      data = await _pwJiraInvokeCreate({ items: chunk, dryRun: !!dryRun, recalcWeights: !!(dryRun && _pwJiraWeightRecalc), extraFields: extraFields || {}, week: pwWeek });
    } catch (e) {
      if (dryRun) throw e;
      chunk.forEach(it => results.push({ taskKey: it.taskKey, operatorEmail: it.operatorEmail, status: 'error', message: e.message || String(e) }));
      if (onProgress) onProgress(results.length, payloadItems.length);
      continue;
    }
    const res = Array.isArray(data.results) ? data.results : [];
    chunk.forEach((it, k) => results.push(res[k] || { taskKey: it.taskKey, operatorEmail: it.operatorEmail, status: 'error', message: 'Nessuna risposta per questo sottotask' }));
    Object.entries(data.weights || {}).forEach(([taskKey, w]) => {
      if (!w || typeof w.esistenti !== 'number') { pesi[taskKey] = pesi[taskKey] || { errore: (w && w.errore) || 'conteggio non disponibile' }; return; }
      const p = pesi[taskKey] && !pesi[taskKey].errore ? pesi[taskKey] : { esistenti: w.esistenti, nuovi: 0 };
      p.nuovi += w.nuovi || 0;
      pesi[taskKey] = p;
    });
    if (onProgress) onProgress(results.length, payloadItems.length);
  }

  if (dryRun && _pwJiraWeightRecalc) {
    _pwJiraWeightInfo = {};
    Object.entries(pesi).forEach(([taskKey, p]) => {
      if (p.errore) { _pwJiraWeightInfo[taskKey] = { errore: p.errore }; return; }
      const totale = p.esistenti + p.nuovi;
      _pwJiraWeightInfo[taskKey] = { esistenti: p.esistenti, nuovi: p.nuovi, totale, peso: totale > 0 ? Math.round(10000 / totale) / 10000 : 1 };
    });
  } else if (!dryRun && _pwJiraWeightRecalc) {
    const creatiPerTask = {};
    results.forEach(r => { if (r.status === 'created' && r.key && r.taskKey) (creatiPerTask[r.taskKey] = creatiPerTask[r.taskKey] || []).push(r.key); });
    const taskKeys = Object.keys(creatiPerTask);
    if (taskKeys.length) _pwJiraWeightInfo = {};
    for (const taskKey of taskKeys) {
      if (onProgress) onProgress(results.length, payloadItems.length, 'Ricalcolo Production Weight di ' + taskKey + '…');
      try {
        const data = await _pwJiraInvokeCreate({ mode: 'recalcWeights', taskKey, createdKeys: creatiPerTask[taskKey] });
        Object.assign(_pwJiraWeightInfo, data.weights || {});
      } catch (e) {
        _pwJiraWeightInfo[taskKey] = { errore: e.message || String(e) };
      }
    }
  }
  return results;
}

// Campi extra (Data scadenza, Stima originale, Activity Type, Target
// Production, Production Weight (%), Start date pianificato, Tempo Team) che su alcuni progetti
// Jira sono obbligatori in creazione senza che l'API createmeta lo segnali
// correttamente (verificato empiricamente sull'istanza Jira di Eagleprojects:
// createmeta li marca required=false ma la creazione fallisce con "Inserire:
// <campo>"). Restituisce solo i campi che esistono per quel progetto.
async function pwJiraFetchExtraFields(projectKey) {
  if (!_sbClient || !_sbUser) throw new Error('Non connesso a Supabase.');
  const { data, error } = await _sbClient.functions.invoke('jira-create-subtask', { body: { mode: 'fields', projectKey } });
  if (error) throw new Error(await _cpEdgeErr(error, 'jira-create-subtask'));
  if (data && data.error) throw new Error(data.error);
  return Array.isArray(data && data.fields) ? data.fields : [];
}

/* ----- Operatori non assegnabili sullo spazio Jira (v18.245.0) -----
   Un item in errore con codice "non_assegnabile" ha un operatore che non è membro
   dello spazio Jira della commessa (o non può essere assegnatario). Dall'anteprima e
   dal riepilogo della creazione si può aggiungerlo con il ruolo «Space User»
   (jira-create-subtask, mode "aggiungiUtenti"), dopo conferma, e ripetere il passo.
   Una persona per spazio + email, con i nomi della Griglia che la usano. */
function pwJiraNonAssegnabili(items, results) {
  const out = new Map();
  (results || []).forEach((r, i) => {
    if (!r || r.status !== 'error' || r.codice !== 'non_assegnabile') return;
    const item = items[i] || {};
    const projectKey = r.projectKey || item.projectKey;
    const email = r.operatorEmail || item.operatorEmail;
    if (!projectKey || !email) return;
    const k = projectKey + '|' + email.toLowerCase();
    if (!out.has(k)) out.set(k, { projectKey, operatorEmail: email, operatore: item._operatore || email });
  });
  return [...out.values()];
}

// Conferma dentro il flusso: si apre sopra la modale corrente (come pwJiraFlowAlert) e
// «Annulla» la lascia com'era; showConfirmAsync riscrive #modal-root e chiudeva il flusso.
function pwJiraFlowConfirm(msg, label) {
  return new Promise(resolve => {
    const root = document.getElementById('modal-root');
    if (!root) { resolve(false); return; }
    const layer = document.createElement('div');
    layer.className = 'modal-backdrop';
    layer.innerHTML = '<div class="modal-dialog-box bg-white rounded-lg shadow-xl w-full max-w-md mx-4 p-5"><div class="modal-dialog-msg mb-4 text-sm">' + esc(msg).replace(/\n/g, '<br>') + '</div><div class="modal-dialog-btns flex justify-end gap-2"><button type="button" data-r="0" class="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50">Annulla</button><button type="button" data-r="1" class="px-3 py-1.5 text-sm bg-teal-600 text-white rounded hover:bg-teal-700">' + esc(label || 'Conferma') + '</button></div></div>';
    layer.querySelectorAll('button').forEach(b => { b.onclick = () => { layer.remove(); resolve(b.dataset.r === '1'); }; });
    root.appendChild(layer);
  });
}

function pwJiraNonAssegnabiliHtml(lista, btnId, btnLabel) {
  if (!lista.length) return '';
  const nomi = lista.map(u => esc(u.operatore) + ' <span class="text-slate-400">(' + esc(u.projectKey) + ')</span>').join(', ');
  const btn = sbCanWrite()
    ? '<button type="button" id="' + btnId + '" class="mt-2 px-3 py-1.5 text-sm bg-amber-600 text-white rounded hover:bg-amber-700">' + esc(btnLabel) + '</button>' : '';
  return '<div class="border border-amber-300 bg-amber-50 rounded p-2 mb-3 text-[12px] text-amber-900">'
    + '👤 <b>Non assegnabili su Jira:</b> ' + nomi
    + '<div class="text-[11px] text-amber-800 mt-0.5">Non sono membri dello spazio Jira della commessa (o non possono essere assegnatari): i loro sottotask non si possono creare.</div>'
    + btn + '</div>';
}

// Chiede conferma, aggiunge le persone allo spazio e restituisce { ok, html, testo }:
// ok = almeno una persona ora assegnabile; html/testo = esito da mostrare nel passo
// successivo. null se l'utente annulla. Un errore della chiamata diventa esito.
async function pwJiraAggiungiSpazio(lista, commessaNome, onAvvio) {
  if (!sbGuardWrite()) return null;
  const elenco = lista.map(u => '• ' + u.operatore + ' (' + u.operatorEmail + ') → ' + u.projectKey).join('\n');
  const conferma = await pwJiraFlowConfirm('Aggiungere su Jira, con il ruolo «Space User», ' + (lista.length === 1 ? 'questa persona' : 'queste ' + lista.length + ' persone') + '?\n\n' + elenco + '\n\nDiventano membri dello spazio Jira (lo vedono e possono esserne assegnatari). Dall\'app non si può annullare: per toglierle serve un amministratore dello spazio su Jira.', 'Aggiungi');
  if (!conferma) return null;
  if (onAvvio) onAvvio();
  let risultati, ruolo = 'Space User';
  try {
    const contesto = { anno: pwAnno, week: pwWeek, commessa: commessaNome };
    const { data, error } = await _sbClient.functions.invoke('jira-create-subtask', { body: { mode: 'aggiungiUtenti', utenti: lista.map(u => ({ projectKey: u.projectKey, operatorEmail: u.operatorEmail })), contesto } });
    if (error) throw new Error(await _cpEdgeErr(error, 'jira-create-subtask'));
    if (data && data.error) throw new Error(data.error);
    risultati = Array.isArray(data && data.risultati) ? data.risultati : [];
    if (data && data.ruolo) ruolo = data.ruolo;
  } catch (e) {
    const msg = 'Aggiunta su Jira non riuscita: ' + (e.message || String(e));
    return { ok: false, html: '<div class="border border-red-300 bg-red-50 rounded p-2 mb-3 text-[12px] text-red-800">' + esc(msg) + '</div>', testo: msg };
  }
  const nomeDi = r => { const u = lista.find(x => x.projectKey === r.projectKey && x.operatorEmail.toLowerCase() === String(r.operatorEmail || '').toLowerCase()); return u ? u.operatore : r.operatorEmail; };
  const buoni = risultati.filter(r => (r.esito === 'aggiunto' || r.esito === 'gia_assegnabile') && r.assegnabile !== false);
  const cattivi = risultati.filter(r => !buoni.includes(r));
  const righe = [];
  buoni.forEach(r => righe.push({ ok: true, t: nomeDi(r) + ' → ' + r.projectKey + (r.esito === 'aggiunto' ? ': aggiunto come «' + ruolo + '»' : ': era già assegnabile') }));
  cattivi.forEach(r => righe.push({ ok: false, t: nomeDi(r) + ' → ' + r.projectKey + ': ' + (r.messaggio || r.esito) }));
  const html = '<div class="border ' + (cattivi.length ? 'border-amber-300 bg-amber-50' : 'border-emerald-300 bg-emerald-50') + ' rounded p-2 mb-3 text-[12px]">'
    + '<div class="font-medium mb-0.5">Spazi Jira</div>'
    + righe.map(x => '<div class="' + (x.ok ? 'text-emerald-800' : 'text-red-700') + '">' + (x.ok ? '✅ ' : '⚠️ ') + esc(x.t) + '</div>').join('')
    + '</div>';
  const testo = 'Spazi Jira:\n' + righe.map(x => (x.ok ? '✅ ' : '⚠️ ') + x.t).join('\n');
  return { ok: buoni.length > 0, html, testo };
}

/* ----- Costruzione item da griglia ----- */
// Cognome per il summary del sottotask: usa il nuovo campo dedicato se compilato,
// altrimenti ricade sull'euristica già usata altrove nel codice (primo token di
// nome_esteso, dashboard-operatori.js).
function pwJiraResolveCognome(op) {
  if (op.cognome && op.cognome.trim()) return op.cognome.trim();
  const esteso = (op.nome_esteso || '').trim();
  return esteso ? esteso.split(/\s+/)[0] : '';
}

// Email operatore da anagrafica (state.operatori) per assegnare il sottotask
// su Jira. Un operatore pianificato in griglia ma senza email in anagrafica
// non produce MAI un item (né dryRun né creazione reale): niente chiamata a
// Jira, quindi nessun status 'error' dalla Edge Function per lui — va perciò
// intercettato qui, lato client, per non escluderlo silenziosamente (vedi
// pwJiraSubtaskMarkMissingEmail e i punti che la chiamano).
// Dalla v18.251.0 anche i dipendenti fornitore con email (opEmailDi).
function pwJiraOperatorEmail(nomeOperatore) {
  return opEmailDi(nomeOperatore);
}

// Sottotask giornaliero (v18.229.0): uno per operatore + cantiere + attività + giorno.
// Il giorno è nel summary ("… - Week 44 - Gio 29/10/2026"; la week dalla v18.248.0) e in "data": lato server
// (jira-create-subtask) l'anti-duplicati cerca, fra i sottotask dell'operatore sotto il
// Task, quello di quel giorno (marcatore gg/mm/aaaa o scadenza = giorno). Con i campi
// presenti sul progetto, inizio e scadenza diventano il giorno stesso (vedi
// pwJiraSubtaskOpenExtraFieldsModal).
function pwJiraBuildSubtaskItem(meta, task, comune, nomeOperatore, attivita, giorno) {
  const fd = fornitoreDiNome(nomeOperatore);
  const op = (state.operatori || []).find(o => (o.nome_esteso || o.nome_breve) === nomeOperatore) || (fd && fd.dipendente);
  const email = pwJiraOperatorEmail(nomeOperatore);
  if (!email) return null;
  const cognome = op ? pwJiraResolveCognome(op) : '';
  const summary = [attivita, comune, cognome].filter(Boolean).join(' - ') + ' - Week ' + pwWeek + ' - ' + pwJsubGiornoLabel(pwAnno, pwWeek, giorno, true);
  return {
    projectKey: meta.jira_project_code,
    taskKey: task.key,
    operatorEmail: email,
    summary,
    data: pwJsubDataIso(pwAnno, pwWeek, giorno),
    _comune: comune,
    _operatore: nomeOperatore,
    _attivita: attivita || '',
    _giorno: Number(giorno),
    _anno: pwAnno,
    _week: pwWeek,
    // Target Production del Task padre (vedi jira-list-tasks), ereditato
    // cosi' com'e' senza ricalcolo. Puo' mancare (progetto/Task senza il
    // campo): in tal caso resta undefined e non viene mai inviato alla Edge
    // Function (vedi pwJiraSubtaskOpenExtraFieldsModal).
    _targetProduction: (task.targetProduction === null || task.targetProduction === undefined) ? undefined : task.targetProduction,
  };
}

/* ----- Badge persistente in Griglia (stato "sottotask già esistente/creato/errore") -----
   Dalla v18.229.0 il sottotask è GIORNALIERO e il legame sta nella tabella
   pw_jira_subtask (vedi weekly-jira-subtask-db.js), chiave
   "<comune>|||<operatore>|||<attività>|||<giorno>" -> {status, key, url, message, ts, …}.
   Gli entry SETTIMANALI salvati prima restano in bc.jiraSubtask (oggetto sibling di
   `squadre` sul blocco commessa), chiave "<comune>|||<operatore>|||<attività>" (senza
   attività, e prima della v18.182.0, "<comune>|||<operatore>"): non si scrivono più, ma
   coprono ancora tutti i giorni della loro settimana (vedi pwJiraSubtaskLookup).
   status 'error' (fallito su Jira: sia in anteprima/dryRun — Step 1 o Step 2
   — sia in creazione reale, Step 3) mostra un badge rosso ⚠️ con il messaggio
   d'errore in tooltip, ma NON viene trattato come "coperto" altrove nel
   flusso (vedi pwJiraSubtaskIsResolved) — a differenza di
   'created'/'already_exists', un comune/operatore in errore resta
   selezionabile per un nuovo tentativo.
   Volutamente NON dentro giorni/cantieri della cella, per due motivi:
   - rinominare il cantiere in una cella fa sparire da solo il vecchio badge:
      la chiave vecchia non è più referenziata da nessuna cella (vedi
      pwJiraSubtaskApplyBadgesToDom, richiamata da pwUpdateCantiere).
   - copia/incolla di una cella o dell'intera settimana di un operatore
      (weekly-clipboard-cantiere.js) copia solo {cantieri, attivita}, mai il
      legame: il badge non segue mai il copia/incolla su un altro
      operatore/cantiere/giorno. */
function pwJiraSubtaskMapKey(comune, operatoreNome, attivita, giorno) {
  const a = (attivita || '').trim();
  if (giorno !== undefined && giorno !== null && giorno !== '') return comune + '|||' + operatoreNome + '|||' + a + '|||' + Number(giorno);
  return comune + '|||' + operatoreNome + (a ? '|||' + a : '');
}

// Attività distinte con cui un operatore compare su un comune nella week del
// blocco (tutte le squadre, tutti i giorni).
function pwJiraSubtaskAttivitaDiOperatore(bc, comune, operatoreNome) {
  const out = new Set();
  ((bc && bc.squadre) || []).forEach(sq => (sq.operatori || []).forEach(op => {
    if (op.nome !== operatoreNome) return;
    Object.keys(op.giorni || {}).forEach(d => pwCellVoci(op.giorni[d]).forEach(v => {
      if (v.cantiere === comune) out.add(v.attivita);
    }));
  }));
  return [...out];
}

// Attività del sottotask di una voce: la sua, o — per un giorno senza attività — quella
// che l'operatore ha sullo stesso cantiere nel resto della settimana (un giorno senza
// attività non fa un sottotask "senza attività" a sé). Stessa regola in creazione
// (pwJiraSubtaskInit), badge, controllo sottotask, Controllo Produzione e anomalie.
function pwJiraAttivitaSottotask(bc, comune, operatoreNome, attivita) {
  return attivita || pwJiraSubtaskAttivitaDiOperatore(bc, comune, operatoreNome).find(Boolean) || '';
}

/* Mappa di TUTTI i sottotask di un blocco in una settimana (anno/week: di default quella
   mostrata): gli entry settimanali di bc.jiraSubtask più quelli giornalieri della tabella,
   ciascuno con { cantiere, operatore, attivita, giorno } (giorno null = settimanale;
   attivita null = entry settimanale senza attività, vedi pwJiraSubtaskLookup). Copia nuova
   a ogni chiamata: per chi scorre i sottotask (controllo, report, anomalie, Mappa). */
function pwJiraSubtaskMappa(bc, anno, week) {
  const out = {};
  if (!bc) return out;
  Object.keys(bc.jiraSubtask || {}).forEach(mk => {
    const e = bc.jiraSubtask[mk];
    if (!e) return;
    const p = mk.split('|||');
    out[mk] = Object.assign({}, e, { cantiere: p[0], operatore: p[1] || '', attivita: p.length > 2 ? p[2] : null, giorno: null });
  });
  if (bc.commessa) Object.assign(out, pwJsubVociDi(anno == null ? pwAnno : anno, week == null ? pwWeek : week, bc.commessa));
  return out;
}

/* Entry del sottotask per comune+operatore+attività(+giorno). Prima il sottotask
   giornaliero della tabella; poi quello settimanale di bc.jiraSubtask, che copre tutti i
   giorni della sua settimana. Un entry legacy (chiave senza attività, salvato prima della
   v18.182.0, quando esisteva un solo sottotask per comune+operatore) vale solo se
   l'operatore ha UNA sola attività su quel comune: con due attività non si sa a quale
   apparteneva, e attribuirlo a entrambe farebbe saltare la creazione del secondo.
   anno/week: di default la settimana mostrata. */
function pwJiraSubtaskLookup(bc, comune, operatoreNome, attivita, giorno, anno, week) {
  if (!bc) return null;
  if (giorno !== undefined && giorno !== null && bc.commessa) {
    const mk = pwJiraSubtaskMapKey(comune, operatoreNome, attivita, giorno);
    const e = pwJsubVociDi(anno == null ? pwAnno : anno, week == null ? pwWeek : week, bc.commessa)[mk];
    if (e) return { entry: e, mapKey: mk };
  }
  const map = bc.jiraSubtask || {};
  const mapKey = pwJiraSubtaskMapKey(comune, operatoreNome, attivita);
  if (map[mapKey]) return { entry: map[mapKey], mapKey };
  const legacyKey = comune + '|||' + operatoreNome;
  if (legacyKey !== mapKey && map[legacyKey] && pwJiraSubtaskAttivitaDiOperatore(bc, comune, operatoreNome).length <= 1) {
    return { entry: map[legacyKey], mapKey: legacyKey };
  }
  return null;
}

function pwJiraSubtaskEntry(bc, comune, operatoreNome, attivita, giorno, anno, week) {
  const found = pwJiraSubtaskLookup(bc, comune, operatoreNome, attivita, giorno, anno, week);
  return found ? found.entry : null;
}

// Tutti gli entry di un comune+operatore, qualunque attività e giorno (per chi, come la
// Mappa, raccoglie i sottotask di un cantiere). jiraMap = pwJiraSubtaskMappa(...).
function pwJiraSubtaskEntriesFor(jiraMap, comune, operatoreNome) {
  const prefix = comune + '|||' + operatoreNome;
  return Object.keys(jiraMap || {})
    .filter(k => k === prefix || k.startsWith(prefix + '|||'))
    .map(k => jiraMap[k]);
}

/* Salva l'esito di uno o più sottotask giornalieri del blocco cIdx:
   voci = [{ comune, operatore, attivita, giorno, status, key, url, message, taskKey }].
   Una sola scrittura sulla tabella; in errore avvisa sopra il flusso aperto (il sottotask
   su Jira c'è comunque: la prossima verifica lo ritrova come "già esistente"). */
async function pwJiraSubtaskMarkBadges(cIdx, voci) {
  if (!sbGuardWrite()) return;
  // anno/week delle voci (la settimana in cui il flusso è partito), anche se nel
  // frattempo la Griglia ne mostra un'altra.
  const v0 = (voci || [])[0] || {};
  const anno = v0.anno != null ? v0.anno : pwAnno, week = v0.week != null ? v0.week : pwWeek;
  const bc = ((pwData[anno] || {})[week] || [])[cIdx];
  if (!bc || !bc.commessa) return;
  const lista = (voci || []).filter(v => v && v.comune && v.operatore && v.giorno !== undefined && v.giorno !== null)
    .map(v => Object.assign({}, v, { commessa: bc.commessa, cantiere: v.comune, anno, week }));
  if (!lista.length) return;
  try {
    await pwJsubSalva(lista);
  } catch (e) {
    const msg = 'Collegamento ai sottotask Jira non salvato: ' + (e.message || String(e))
      + '\nI sottotask su Jira non cambiano: rifai la verifica per ricollegarli.';
    if (document.querySelector('#modal-root .modal-backdrop')) pwJiraFlowAlert(msg); else showAlertModal(msg);
  }
  pwJiraSubtaskApplyBadgesToDom();
}

// Vedi commento su pwJiraOperatorEmail: un operatore senza email in anagrafica
// non genera mai un item da inviare a Jira, quindi va marcato "a mano" con lo
// stesso badge rosso ⚠️ usato per gli errori restituiti dalla Edge Function,
// altrimenti sparisce dalla creazione senza alcuna evidenza in griglia.
function pwJiraSubtaskMarkMissingEmail(cIdx, comune, operatoreNome, attivita, giorni) {
  return pwJiraSubtaskMarkBadges(cIdx, (giorni || []).map(g => ({
    comune, operatore: operatoreNome, attivita, giorno: g, status: 'error',
    message: 'Email non trovata in anagrafica: sottotask non creato.',
  })));
}

// Un entry va considerato "risolto" (sottotask presente su Jira, o già
// esistente prima ancora del tentativo) solo per status created/already_exists.
// Un entry con status 'error' resta segnalato in griglia ma NON deve far
// considerare l'operatore/comune come coperto altrove nel flusso (Step 1
// "salta" pre-selezionato, Step 1.4 riga pre-deselezionata): l'utente deve
// poter ritentare la creazione senza doverlo prima capire da un badge rosso.
function pwJiraSubtaskIsResolved(entry) {
  return !!entry && (entry.status === 'created' || entry.status === 'already_exists');
}

/* Toglie un indicatore: riga della tabella (giornaliero) o entry di bc.jiraSubtask
   (settimanale, vale per tutti i giorni). Su Jira non cambia niente. */
async function pwJiraSubtaskBadgeRemove(cIdx, mapKey) {
  if (!sbGuardWrite()) return;
  const bc = pwGetWeekData()[cIdx];
  if (!bc) return;
  const e = bc.commessa ? pwJsubVociDi(pwAnno, pwWeek, bc.commessa)[mapKey] : null;
  if (e && e.id) {
    try { await pwJsubElimina([e.id]); } catch (err) { showAlertModal('Indicatore non tolto: ' + (err.message || String(err))); return; }
  } else {
    if (!bc.jiraSubtask || !bc.jiraSubtask[mapKey]) return;
    delete bc.jiraSubtask[mapKey];
    await pwSave();
  }
  pwJiraSubtaskApplyBadgesToDom();
}

// includeCreated=false per le verifiche dryRun (Step 1 per-comune e Step 2
// anteprima): marcano "already_exists" e "error", mai i "would_create" (non
// ancora creati per davvero). Gli "error" vanno marcati anche in dryRun — non
// solo dopo la creazione reale (Step 3) — perché un errore di anteprima (es.
// operatore/assignee non risolvibile su Jira) tipicamente disabilita il
// pulsante "Crea" (0 da creare): senza questo, quell'item non passa MAI da
// Step 3 e l'errore, visibile solo nella modale di anteprima corrente,
// sparirebbe chiudendola senza lasciare traccia in griglia.
// includeCreated=true solo dopo la creazione reale (Step 3), dove va marcato
// anche "created".
function pwJiraSubtaskApplyResultsToBadges(cIdx, items, results, includeCreated) {
  const voci = [];
  (results || []).forEach((r, i) => {
    const item = items[i];
    if (!item) return;
    if (r.status === 'already_exists' || r.status === 'error' || (includeCreated && r.status === 'created')) {
      voci.push({ anno: item._anno, week: item._week, comune: item._comune, operatore: item._operatore, attivita: item._attivita, giorno: item._giorno,
        status: r.status, key: r.key, url: r.url, message: r.message, taskKey: item.taskKey });
    }
  });
  return pwJiraSubtaskMarkBadges(cIdx, voci);
}

function pwJiraSubtaskBadgeInnerHtml(cIdx, bc, operatoreNome, cantiere, attivita, giorno) {
  const c = (cantiere || '').trim();
  if (!c || !operatoreNome || !bc) return '';
  const found = pwJiraSubtaskLookup(bc, c, operatoreNome, pwJiraAttivitaSottotask(bc, c, operatoreNome, attivita), giorno);
  if (!found) return '';
  const { entry, mapKey } = found;
  const isError = entry.status === 'error';
  const label = entry.status === 'created' ? 'creato' : (isError ? 'creazione fallita' : 'già esistente');
  const quando = entry._db ? ' (' + pwJsubGiornoLabel(pwAnno, pwWeek, entry.giorno) + ')' : ' (settimanale)';
  const title = `Sottotask Jira${quando} ${label}${entry.key ? ': ' + entry.key : ''}${isError && entry.message ? ' — ' + entry.message : ''}`;
  const body = (isError ? '⚠️' : '🎫') + (entry.key ? ' ' + esc(entry.key) : '');
  const linkClass = 'pw-jira-sub-link' + (isError ? ' pw-jira-sub-link-error' : '');
  const linkHtml = entry.url
    ? `<a href="${esc(entry.url)}" target="_blank" rel="noopener" class="${linkClass}" title="${esc(title)}" onclick="event.stopPropagation()">${body}</a>`
    : `<span class="${linkClass}" title="${esc(title)}">${body}</span>`;
  // Niente ✕ «Rimuovi indicatore» in cella (tolta in v18.316.0): togliendo l'indicatore
  // l'app perdeva il sottotask e il Controllo sottotask non poteva più proporre di
  // eliminarlo su Jira. Si toglie solo da lì (righe orfano/cancellato, con conferma).
  return linkHtml;
}

// Wrapper con data-* usato in pwRender() (weekly-operatore-modal.js): stesso
// pattern del badge meteo (pwWeatherBadgeHtml/pwApplyMeteoBadgesToDom in
// weekly-meteo.js), per poter aggiornare il singolo badge senza un pwRender()
// completo (che farebbe perdere il focus a un input cantiere/attività).
function pwJiraSubtaskBadgeHtml(cIdx, sIdx, oIdx, dKey, ci, bc, operatoreNome, cantiere, attivita) {
  return `<span class="pw-jira-sub-slot" data-cidx="${cIdx}" data-sidx="${sIdx}" data-oidx="${oIdx}" data-day="${dKey}" data-idx="${ci}">${pwJiraSubtaskBadgeInnerHtml(cIdx, bc, operatoreNome, cantiere, attivita, Number(dKey))}</span>`;
}

function pwJiraSubtaskApplyBadgesToDom() {
  const data = pwGetWeekData();
  document.querySelectorAll('.pw-jira-sub-slot').forEach(slot => {
    const cIdx = Number(slot.dataset.cidx), sIdx = Number(slot.dataset.sidx), oIdx = Number(slot.dataset.oidx), dKey = Number(slot.dataset.day), ci = Number(slot.dataset.idx);
    const bc = data[cIdx];
    const op = bc && bc.squadre && bc.squadre[sIdx] && bc.squadre[sIdx].operatori[oIdx];
    if (!bc || !op) { slot.innerHTML = ''; return; }
    const g = op.giorni && op.giorni[dKey];
    const cantieri = pwCellCantieriRaw(g);
    slot.innerHTML = pwJiraSubtaskBadgeInnerHtml(cIdx, bc, op.nome, cantieri[ci] || '', pwCellAttivitaAt(g, ci), dKey);
  });
  // Bottone/evidenziazione del controllo sottotask (weekly-jira-check.js).
  pwJchkRefresh();
}

/* ----- Entry point dal bottone in Griglia -----
   sIdx opzionale: se passato (bottone nell'header della singola squadra),
   limita i comuni considerati agli operatori di quella squadra soltanto,
   invece che all'intero blocco commessa. */
function pwJiraSubtaskInit(cIdx, sIdx) {
  if (!sbGuardWrite()) return;
  const data = pwGetWeekData();
  const bc = data[cIdx];
  if (!bc || !bc.commessa) { showAlertModal('Seleziona prima una commessa per questo blocco.'); return; }

  const meta = (state.commesse_attive_meta && state.commesse_attive_meta[bc.commessa]) || {};
  if (!meta.jira_project_code) {
    showAlertModal('Configura prima il "Codice progetto Jira" nell\'anagrafica della commessa attiva (Dashboard → Commesse attive → Modifica commessa).');
    return;
  }

  const scopedSquadra = (sIdx !== undefined && sIdx !== null) ? (bc.squadre || [])[sIdx] : null;
  const squadreScope = scopedSquadra ? [scopedSquadra] : (bc.squadre || []);
  const displayNome = scopedSquadra ? `${bc.commessa} · ${scopedSquadra.nome || 'Squadra'}` : bc.commessa;

  // Gruppi comune+attività pianificati questa settimana (per l'intera
  // commessa, o per la sola squadra scelta se scopedSquadra e' valorizzato):
  // ogni cantiere della cella ha la sua attività (pwCellVoci), e lo stesso
  // comune con due attività diverse diventa due gruppi, ciascuno col suo
  // Epic/Task. Dentro il gruppo, un sottotask per operatore per GIORNO
  // (gr.giorni[operatore]). Un giorno senza attività va nel gruppo
  // dell'attività che l'operatore ha sullo stesso comune nel resto della
  // settimana (pwJiraAttivitaSottotask), non in un gruppo "senza attività" a
  // sé. Ogni gruppo viene attribuito alla prima squadra in cui compare il
  // comune, per raggruppare la UI per squadra.
  const comuneSquadra = {}; // comune -> nome squadra
  const squadreOrder = []; // ordine di comparsa delle squadre che hanno almeno un comune
  const gruppi = []; // { comune, attivita, squadra, operatori: string[], giorni: { operatore: number[] } }
  const byKey = {};
  squadreScope.forEach(sq => {
    const sqNome = sq.nome || 'Squadra';
    (sq.operatori || []).forEach(op => {
      if (!op.nome) return;
      const giorni = op.giorni || {};
      Object.keys(giorni).filter(d => /^[0-5]$/.test(d)).sort().forEach(dKey => {
        pwCellVoci(giorni[dKey]).forEach(v => {
          if (!comuneSquadra[v.cantiere]) {
            comuneSquadra[v.cantiere] = sqNome;
            if (!squadreOrder.includes(sqNome)) squadreOrder.push(sqNome);
          }
          const attivita = pwJiraAttivitaSottotask(bc, v.cantiere, op.nome, v.attivita);
          const k = v.cantiere + '|||' + attivita;
          if (!byKey[k]) {
            byKey[k] = { comune: v.cantiere, attivita, squadra: comuneSquadra[v.cantiere], operatori: [], giorni: {} };
            gruppi.push(byKey[k]);
          }
          const gr = byKey[k];
          if (!gr.giorni[op.nome]) { gr.giorni[op.nome] = []; gr.operatori.push(op.nome); }
          const g = Number(dKey);
          if (!gr.giorni[op.nome].includes(g)) gr.giorni[op.nome].push(g);
        });
      });
    });
  });
  gruppi.forEach(gr => Object.values(gr.giorni).forEach(arr => arr.sort((a, b) => a - b)));

  if (gruppi.length === 0) {
    showAlertModal(scopedSquadra ? 'Nessun cantiere pianificato questa settimana per questa squadra.' : 'Nessun cantiere pianificato questa settimana per questa commessa.');
    return;
  }

  pwJiraSubtaskOpenComuniModal(cIdx, displayNome, meta, gruppi, squadreOrder);
}

// Etichetta di un gruppo comune+attività nelle modali Jira.
function pwJiraGruppoLabel(comune, attivita) {
  return comune + (attivita ? ' · ' + attivita : '');
}

// Item (uno per operatore per giorno) di un gruppo comune+attività col Task scelto, più
// gli operatori senza email (nessun item: vanno segnalati, vedi pwJiraOperatorEmail).
function pwJiraItemsDelGruppo(meta, task, gr) {
  const items = [];
  const noEmail = [];
  gr.operatori.forEach(nomeOp => {
    if (!pwJiraOperatorEmail(nomeOp)) { noEmail.push(nomeOp); return; }
    (gr.giorni[nomeOp] || []).forEach(g => {
      const built = pwJiraBuildSubtaskItem(meta, task, gr.comune, nomeOp, gr.attivita, g);
      if (built) items.push(built);
    });
  });
  return { items, noEmail };
}

// "Lun, Mar, Gio" — giorni di un operatore in un gruppo.
function pwJiraGiorniLabel(giorni) {
  return (giorni || []).map(g => PW_JSUB_GIORNI[g]).join(', ');
}

/* ----- Navigazione tra i passi e avvisi che non chiudono il flusso -----
   Ogni passo riscrive #modal-root. Prima di passare al successivo, il nodo del
   passo corrente viene messo da parte (pwJiraStepPush) con tutto il suo stato:
   Epic/Task scelti, spunte, valori digitati, handler. "← Indietro" lo rimette
   com'era (pwJiraStepBack), senza dover ricominciare dal primo passo.
   Dentro il flusso gli avvisi usano pwJiraFlowAlert, che si apre SOPRA la
   modale corrente e alla chiusura la lascia intatta: showAlertModal riscrive
   #modal-root, quindi il suo "OK" chiudeva l'intero flusso. */
let _pwJiraSteps = [];

function pwJiraStepPush() {
  const root = document.getElementById('modal-root');
  const node = root && root.firstElementChild;
  if (node) _pwJiraSteps.push(node);
}

function pwJiraStepBack() {
  const node = _pwJiraSteps.pop();
  if (!node) { closeModal(); return; }
  pwJiraSearchPanelClose();
  document.getElementById('modal-root').replaceChildren(node);
}

function pwJiraBackButtonHtml(label) {
  if (!_pwJiraSteps.length) return '';
  return '<button type="button" onclick="pwJiraStepBack()" class="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50 mr-auto">← ' + esc(label || 'Indietro') + '</button>';
}

function pwJiraFlowAlert(msg) {
  const root = document.getElementById('modal-root');
  if (!root) return;
  const layer = document.createElement('div');
  layer.className = 'modal-backdrop';
  layer.innerHTML = '<div class="modal-dialog-box bg-white rounded-lg shadow-xl w-full max-w-md mx-4 p-5"><div class="modal-dialog-msg mb-4 whitespace-pre-line text-sm">' + esc(msg).replace(/\n/g, '<br>') + '</div><div class="modal-dialog-btns flex justify-end"><button type="button" class="px-4 py-1.5 text-sm bg-teal-600 text-white rounded hover:bg-teal-700">OK</button></div></div>';
  layer.querySelector('button').onclick = () => layer.remove();
  root.appendChild(layer);
}

// Schermata di esito/errore con "← Indietro" (al passo dei dati), "Riprova" e
// "Chiudi". onRetry opzionale.
function pwJiraFlowResultScreen(commessaNome, bodyHtml, onRetry, retryLabel) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="modal-backdrop"><div class="bg-white rounded-lg shadow-xl w-full max-w-xl mx-4 my-8 p-5 max-h-[90vh] overflow-y-auto">
    <h3 class="font-semibold text-slate-900 mb-3">Crea sottotask Jira — ${esc(commessaNome)}</h3>
    <div class="text-sm">${bodyHtml}</div>
    <div class="flex justify-end gap-2 mt-4">
      ${pwJiraBackButtonHtml('Indietro, modifica i dati')}
      <button type="button" onclick="closeModal()" class="px-3 py-1.5 text-sm border border-slate-300 rounded">Chiudi</button>
      ${onRetry ? '<button type="button" id="pw-jira-retry" class="px-3 py-1.5 text-sm bg-teal-600 text-white rounded hover:bg-teal-700">' + esc(retryLabel || 'Riprova') + '</button>' : ''}
    </div>
  </div></div>`;
  if (onRetry) document.getElementById('pw-jira-retry').onclick = onRetry;
}

/* ----- Step 1: scelta, per ciascun comune, dell'Epic e poi del Task Jira sotto quell'Epic -----
   Una commessa può avere più Epic (aree/lotti diversi), quindi non è fissato in
   anagrafica: si sceglie qui, comune per comune, a cascata (prima Epic poi Task,
   il Task si azzera se si cambia Epic). I comuni sono raggruppati per squadra
   (accordion collassabile) per ridurre il rumore visivo quando ci sono molti
   comuni/squadre nella stessa commessa. Appena si sceglie il Task per un comune
   parte in automatico una verifica dryRun che mostra, riga per riga, quanti
   sottotask sono già presenti su Jira — senza dover arrivare fino all'anteprima
   finale (vedi pwJiraSubtaskCheckExisting). */
function pwJiraSubtaskOpenComuniModal(cIdx, commessaNome, meta, gruppi, squadreOrder) {
  const root = document.getElementById('modal-root');
  _pwJiraSteps = []; // nuovo flusso: nessun passo precedente
  _pwJiraWeightRecalc = false; // le verifiche di questo passo non contano i pesi

  // Comuni per cui TUTTI gli operatori hanno già un sottotask (creato o già
  // esistente, vedi bc.jiraSubtask) partono con "salta" pre-selezionato e i
  // trigger Epic/Task disattivati: non ha senso riproporre la scelta
  // Epic/Task per un comune già completamente coperto solo per poi doverlo
  // saltare a mano. Resta comunque deselezionabile per rifare la verifica.
  const bcForBadges = pwGetWeekData()[cIdx];
  const entryOf = (gr, op, g) => pwJiraSubtaskEntry(bcForBadges, gr.comune, op, gr.attivita, g);
  // Struttura Jira del comune (v18.311.0): con il modello impostato, ogni riga dice se il
  // comune ha la struttura registrata e la fa creare da qui, senza uscire dal flusso.
  const commessaVera = (bcForBadges && bcForBadges.commessa) || '';
  const modelloStrutt = jstModelloDi(meta);

  const bySquadra = {};
  (squadreOrder || []).forEach(sq => { bySquadra[sq] = []; });
  gruppi.forEach((gr, i) => {
    const sq = gr.squadra || 'Squadra';
    if (!bySquadra[sq]) bySquadra[sq] = [];
    bySquadra[sq].push(i);
  });
  const squadreNames = (squadreOrder && squadreOrder.length) ? squadreOrder : Object.keys(bySquadra);

  // Gruppo con il sottotask per tutti gli operatori e tutti i giorni: va nella sezione
  // «Già completi» (chiusa), così in cima restano solo i cantieri da fare (v18.249.0).
  function gruppoCompleto(i) {
    const gr = gruppi[i];
    const coppie = [];
    gr.operatori.forEach(op => (gr.giorni[op] || []).forEach(g => coppie.push({ op, g })));
    return coppie.length > 0 && coppie.every(c => pwJiraSubtaskIsResolved(entryOf(gr, c.op, c.g)));
  }
  const completo = gruppi.map((gr, i) => gruppoCompleto(i));

  function rowHtml(i) {
    const gr = gruppi[i];
    const operatori = gr.operatori;
    // Unità = operatore + giorno: un sottotask per ciascuna.
    const coppie = [];
    operatori.forEach(op => (gr.giorni[op] || []).forEach(g => coppie.push({ op, g })));
    const doneCoppie = coppie.filter(c => pwJiraSubtaskIsResolved(entryOf(gr, c.op, c.g)));
    // Calcolato subito, indipendentemente da badge pregressi e dalla scelta
    // di Epic/Task, così un operatore senza email in anagrafica (es. appena
    // inserito, mai ancora tentato per questo comune) è visibile fin dalla
    // primissima apertura del modal invece che solo dopo aver scelto un
    // Task (pwJiraSubtaskCheckExisting) o cliccato "Continua".
    const noEmailOperatori = operatori.filter(op => !pwJiraOperatorEmail(op));
    // Esclude chi è già coperto da noEmailNote sotto, per non duplicare lo
    // stesso operatore in due avvisi rossi separati.
    const erroredOperatori = operatori.filter(op => (gr.giorni[op] || []).some(g => { const e = entryOf(gr, op, g); return e && e.status === 'error'; })).filter(op => !noEmailOperatori.includes(op));
    const allDone = coppie.length > 0 && doneCoppie.length === coppie.length;
    const someDone = doneCoppie.length > 0 && !allDone;
    const operatoriNote = someDone ? ` <span class="text-blue-600">(${doneCoppie.length}/${coppie.length} giornate già con sottotask)</span>` : '';
    const operatoriHtml = operatori.map(op => esc(op) + ' <span class="text-slate-400">(' + esc(pwJiraGiorniLabel(gr.giorni[op])) + ')</span>').join(', ');
    const doneNote = allDone ? '<div class="text-[11px] text-blue-700 mb-1">🎫 Sottotask già presenti per tutti i giorni di tutti gli operatori — "salta" pre-selezionato, deseleziona per rifare la verifica.</div>' : '';
    const errorNote = erroredOperatori.length ? `<div class="text-[11px] text-red-700 mb-1">⚠️ Creazione fallita per: ${erroredOperatori.map(esc).join(', ')} — ritenta.</div>` : '';
    const noEmailNote = noEmailOperatori.length ? `<div class="text-[11px] text-red-700 mb-1">⚠️ Email mancante in anagrafica, verranno esclusi: ${noEmailOperatori.map(esc).join(', ')}</div>` : '';
    return `<div class="border border-slate-200 rounded p-2 mb-2" data-comune-idx="${i}">
      <div class="flex items-center justify-between gap-2 mb-1">
        <div class="text-sm font-medium text-slate-800">${esc(gr.comune)}${gr.attivita ? ' <span class="text-[11px] font-normal text-slate-500">· ' + esc(gr.attivita) + '</span>' : ''}</div>
        <label data-help-key="pw-jira-salta-comune" class="text-[11px] text-slate-500 flex items-center gap-1 cursor-pointer">
          <input type="checkbox" class="pw-jira-skip-comune" data-idx="${i}"${allDone ? ' checked' : ''}> salta
        </label>
      </div>
      <div class="text-[11px] text-slate-500 mb-1">Operatori: ${operatoriHtml}${operatoriNote}</div>
      ${doneNote}
      ${errorNote}
      ${noEmailNote}
      ${modelloStrutt ? '<div class="pw-jira-strutt text-[11px] mb-1" data-idx="' + i + '"></div>' : ''}
      <div class="grid grid-cols-2 gap-2">
        <button type="button" data-help-key="pw-jira-epic" class="pw-jira-panel-trigger pw-jira-epic-trigger w-full text-left border border-slate-300 rounded px-2 py-1.5 text-sm bg-white hover:bg-slate-50 truncate block" data-idx="${i}"${allDone ? ' disabled style="opacity:0.5;"' : ''}>— scegli Epic —</button>
        <button type="button" data-help-key="pw-jira-task" class="pw-jira-panel-trigger pw-jira-task-trigger w-full text-left border border-slate-300 rounded px-2 py-1.5 text-sm bg-white hover:bg-slate-50 truncate block" data-idx="${i}" disabled style="opacity:0.5;">— scegli prima l'Epic —</button>
      </div>
      <div class="pw-jira-comune-status text-[11px] mt-1.5 min-h-[14px]" data-idx="${i}"></div>
    </div>`;
  }

  const cantieriLabel = n => n + ' cantier' + (n === 1 ? 'e' : 'i');

  // Gruppi per squadra di una sezione; data-squadra-idx = "<sezione>-<squadra>", unico
  // fra le due sezioni (la stessa squadra può comparire in entrambe).
  function squadreHtml(sez, filtro) {
    return squadreNames.map((sqNome, gi) => {
      const list = (bySquadra[sqNome] || []).filter(filtro);
      if (!list.length) return '';
      const sid = sez + '-' + gi;
      const rows = list.map(i => rowHtml(i)).join('');
      return `<div class="pw-jira-squadra-group border border-slate-200 rounded mb-2 overflow-hidden">
      <div class="w-full flex items-center justify-between gap-2 px-2.5 py-2 bg-slate-50 hover:bg-slate-100">
        <button type="button" data-help-key="pw-jira-squadra-toggle" class="pw-jira-squadra-toggle flex items-center gap-1.5 text-sm font-medium text-slate-700 flex-1 min-w-0 text-left" data-squadra-idx="${sid}">
          <span class="pw-jira-squadra-arrow text-slate-400 shrink-0">▾</span>
          <span class="truncate">${esc(sqNome)} <span class="text-slate-400 font-normal">(${cantieriLabel(list.length)})</span></span>
        </button>
        <div class="flex gap-2 shrink-0 text-[11px]">
          <button type="button" data-help-key="pw-jira-salta-tutti" class="pw-jira-squadra-skip-all text-slate-500 hover:underline whitespace-nowrap" data-squadra-idx="${sid}">salta tutti</button>
          <button type="button" data-help-key="pw-jira-includi-tutti" class="pw-jira-squadra-skip-none text-teal-700 hover:underline whitespace-nowrap" data-squadra-idx="${sid}">includi tutti</button>
        </div>
      </div>
      <div class="pw-jira-squadra-body px-2.5 pt-2 pb-1" data-squadra-idx="${sid}">${rows}</div>
    </div>`;
    }).join('');
  }

  // Due sezioni: «Da creare» aperta in cima, «Già completi» chiusa sotto.
  function sezioneHtml(sez, titolo, n, aperta, corpo, coloreTitolo) {
    return `<div class="pw-jira-sezione mb-3" data-sezione="${sez}">
      <button type="button" data-help-key="pw-jira-sezione-toggle" class="pw-jira-sezione-toggle w-full flex items-center gap-1.5 text-left text-sm font-semibold ${coloreTitolo} border-b border-slate-200 pb-1 mb-2" data-sezione="${sez}">
        <span class="pw-jira-sezione-arrow text-slate-400 shrink-0">${aperta ? '▾' : '▸'}</span>
        <span>${titolo} <span class="font-normal text-slate-400">(${cantieriLabel(n)})</span></span>
      </button>
      <div class="pw-jira-sezione-body" data-sezione="${sez}"${aperta ? '' : ' style="display:none;"'}>${corpo}</div>
    </div>`;
  }
  const nDaFare = completo.filter(c => !c).length;
  const nCompleti = gruppi.length - nDaFare;
  const groupsHtml =
    sezioneHtml('dafare', '🟢 Da creare', nDaFare, true,
      nDaFare ? squadreHtml('dafare', i => !completo[i]) : '<div class="text-xs text-slate-500 px-1 pb-2">Tutti i cantieri hanno già i sottotask per ogni operatore e giorno.</div>',
      'text-emerald-800') +
    (nCompleti ? sezioneHtml('completi', '🔵 Già completi', nCompleti, false, squadreHtml('completi', i => completo[i]), 'text-blue-800') : '');

  root.innerHTML = `<div class="modal-backdrop"><div class="bg-white rounded-lg shadow-xl w-full max-w-xl mx-4 my-8 p-5 max-h-[90vh] overflow-y-auto">
    <h3 class="font-semibold text-slate-900 mb-1">Crea sottotask Jira — ${esc(commessaNome)}</h3>
    <div class="flex items-center justify-between mb-3">
      <p class="text-xs text-slate-500">Per ciascun cantiere (e attività) scegli Epic e Task Jira, oppure spunta "salta".</p>
      <div class="flex gap-2 shrink-0">
        <button type="button" id="pw-jira-expand-all" class="text-[11px] text-teal-700 hover:underline whitespace-nowrap">Espandi tutto</button>
        <button type="button" id="pw-jira-collapse-all" class="text-[11px] text-slate-500 hover:underline whitespace-nowrap">Comprimi tutto</button>
      </div>
    </div>
    ${modelloStrutt ? '<div id="pw-jira-strutt-head"></div>' : ''}
    <div id="pw-jira-comuni-list">${groupsHtml}</div>
    <div class="flex justify-end gap-2 mt-4">
      <button onclick="closeModal()" class="px-3 py-1.5 text-sm border border-slate-300 rounded">Annulla</button>
      <button id="pw-jira-continua" class="px-3 py-1.5 text-sm bg-teal-600 text-white rounded hover:bg-teal-700">Continua</button>
    </div>
  </div></div>`;

  root.querySelectorAll('.pw-jira-squadra-toggle').forEach(btn => {
    btn.onclick = () => {
      const gi = btn.dataset.squadraIdx;
      const body = root.querySelector(`.pw-jira-squadra-body[data-squadra-idx="${gi}"]`);
      const arrow = btn.querySelector('.pw-jira-squadra-arrow');
      const collapsed = body.style.display === 'none';
      body.style.display = collapsed ? '' : 'none';
      if (arrow) arrow.textContent = collapsed ? '▾' : '▸';
    };
  });
  root.querySelectorAll('.pw-jira-sezione-toggle').forEach(btn => {
    btn.onclick = () => {
      const body = root.querySelector(`.pw-jira-sezione-body[data-sezione="${btn.dataset.sezione}"]`);
      const arrow = btn.querySelector('.pw-jira-sezione-arrow');
      const collapsed = body.style.display === 'none';
      body.style.display = collapsed ? '' : 'none';
      if (arrow) arrow.textContent = collapsed ? '▾' : '▸';
    };
  });
  // Espandi/Comprimi tutto valgono anche per le due sezioni.
  document.getElementById('pw-jira-expand-all').onclick = () => {
    root.querySelectorAll('.pw-jira-squadra-body, .pw-jira-sezione-body').forEach(b => { b.style.display = ''; });
    root.querySelectorAll('.pw-jira-squadra-arrow, .pw-jira-sezione-arrow').forEach(a => { a.textContent = '▾'; });
  };
  document.getElementById('pw-jira-collapse-all').onclick = () => {
    root.querySelectorAll('.pw-jira-squadra-body, .pw-jira-sezione-body').forEach(b => { b.style.display = 'none'; });
    root.querySelectorAll('.pw-jira-squadra-arrow, .pw-jira-sezione-arrow').forEach(a => { a.textContent = '▸'; });
  };

  const chosenEpics = {}; // idx -> {key, summary}
  const chosenTasks = {}; // idx -> {key, summary}
  const existingReqIds = {}; // idx -> ultimo numero di richiesta (per scartare risposte superate)
  const chiaviModello = jstChiaviModello(meta);

  /* ----- Struttura Jira dei comuni (v18.311.0) -----
     Stato dal registro dell'app (jstStatoComune), letto all'apertura. Non si dice niente per
     i cantieri già coperti dai sottotask (la struttura su Jira c'è per forza) e per le
     attività non produttive (Viaggio, Riposo…). «Crea struttura» apre la creazione strutture
     SOPRA questo modal (che resta com'è, con le scelte già fatte) con l'anteprima già
     avviata; alla chiusura le etichette si aggiornano e la ricerca Task trova i nuovi. */
  const modalEl = root.firstElementChild;
  let struttLettura = !!modelloStrutt;
  function gruppoSenzaStruttura(i) {
    const gr = gruppi[i];
    if (completo[i]) return false;
    const voce = gr.attivita ? caTrova(commessaVera, gr.attivita) : null;
    return !(voce && (voce.servizio || voce.produttiva === false));
  }
  function apriCreaStrutture(comuni) {
    pwJiraSearchPanelClose();
    jstOpenCreaModal(commessaVera, modelloStrutt, comuni, {
      anteprima: true,
      onChiuso: () => { if (modalEl && modalEl.isConnected) aggiornaStrutture(); },
    });
  }
  function aggiornaStrutture() {
    if (!modelloStrutt || !modalEl) return;
    const daCreare = {}; // caNorm(comune) -> comune (mancanti o parziali)
    modalEl.querySelectorAll('.pw-jira-strutt').forEach(el => {
      const i = Number(el.dataset.idx);
      const gr = gruppi[i];
      if (!gr || !gruppoSenzaStruttura(i)) { el.innerHTML = ''; return; }
      if (struttLettura) { el.innerHTML = '<span class="text-slate-400">⏳ controllo struttura Jira…</span>'; return; }
      const st = jstStatoComune(commessaVera, gr.comune);
      if (!st) { el.innerHTML = ''; return; }
      if (st.stato === 'completa') {
        el.innerHTML = '<span class="text-slate-500">🏗️ Struttura Jira registrata (<a href="' + esc(_jstUrl(st.riga.radice_key, modelloStrutt)) + '" target="_blank" rel="noopener" class="text-teal-700 hover:underline">' + esc(st.riga.radice_key) + '</a>)</span>';
        return;
      }
      daCreare[caNorm(gr.comune)] = gr.comune;
      el.innerHTML = '<span class="text-amber-700">🏗️ ' + (st.stato === 'parziale' ? 'Struttura Jira parziale' : 'Nessuna struttura Jira registrata per questo comune') + '</span> '
        + '<button type="button" data-help-key="pw-jira-strutt-crea" class="pw-jira-strutt-crea ml-1 px-1.5 py-0.5 border border-amber-300 bg-amber-50 text-amber-800 rounded hover:bg-amber-100">'
        + (st.stato === 'parziale' ? '🏗️ Completa struttura' : '🏗️ Crea struttura') + '</button>';
      el.querySelector('.pw-jira-strutt-crea').onclick = () => apriCreaStrutture([gr.comune]);
    });
    const head = modalEl.querySelector('#pw-jira-strutt-head');
    if (!head) return;
    const lista = Object.values(daCreare).sort((a, b) => a.localeCompare(b, 'it'));
    head.innerHTML = lista.length > 1
      ? '<div class="flex items-center justify-between gap-2 mb-3 px-2.5 py-2 rounded border border-amber-200 bg-amber-50 text-xs text-amber-800">'
        + '<span>🏗️ ' + lista.length + ' comuni senza struttura Jira registrata: creala prima di scegliere Epic e Task.</span>'
        + '<button type="button" data-help-key="pw-jira-strutt-crea-tutte" class="pw-jira-strutt-tutte shrink-0 px-2 py-1 border border-amber-300 bg-white rounded hover:bg-amber-100">🏗️ Crea strutture (' + lista.length + ')</button></div>'
      : '';
    const tutte = head.querySelector('.pw-jira-strutt-tutte');
    if (tutte) tutte.onclick = () => apriCreaStrutture(lista);
  }
  if (modelloStrutt) {
    aggiornaStrutture();
    jstCarica(commessaVera)
      .catch(e => console.warn('Registro strutture Jira non letto', e))
      .then(() => { struttLettura = false; aggiornaStrutture(); });
  }

  function taskTriggerFor(idx) {
    return root.querySelector(`.pw-jira-task-trigger[data-idx="${idx}"]`);
  }
  function statusElFor(idx) {
    return root.querySelector(`.pw-jira-comune-status[data-idx="${idx}"]`);
  }

  // Verifica dryRun immediata (senza campi extra: non servono per determinare
  // se il sottotask esiste già) dei sottotask che risulterebbero da questo
  // comune con il Task appena scelto. Puramente informativa: eventuali errori
  // qui non bloccano il flusso, l'utente li rivede comunque nell'anteprima finale.
  async function pwJiraSubtaskCheckExisting(idx) {
    const statusEl = statusElFor(idx);
    // Ogni chiamata invalida subito qualunque richiesta precedente ancora in
    // volo per lo stesso idx, anche quando questa esce da un ramo che non fa
    // fetch (task/email mancante) — altrimenti una risposta tardiva di una
    // verifica precedente potrebbe sovrascrivere uno stato già azzerato qui.
    const myReq = (existingReqIds[idx] || 0) + 1;
    existingReqIds[idx] = myReq;
    const task = chosenTasks[idx];
    if (!task) { if (statusEl) statusEl.innerHTML = ''; return; }
    const gr = gruppi[idx];
    const { items, noEmail } = pwJiraItemsDelGruppo(meta, task, gr);
    // Un operatore senza email va segnalato anche quando NON è l'unico del
    // comune (items.length > 0): altrimenti resta escluso senza alcun avviso,
    // visibile solo — se lo si nota — nel piccolo elenco "Esclusi" in fondo
    // all'anteprima finale (vedi Tajar Lico, caso segnalato dall'utente).
    noEmail.forEach(nomeOp => pwJiraSubtaskMarkMissingEmail(cIdx, gr.comune, nomeOp, gr.attivita, gr.giorni[nomeOp]));
    const noEmailHtml = noEmail.length ? `<span class="text-red-700">⚠️ senza email: ${noEmail.map(esc).join(', ')}</span>&nbsp; ` : '';
    if (items.length === 0) {
      if (statusEl) statusEl.innerHTML = noEmailHtml || '<span class="text-amber-600">Nessuna email operatore trovata in anagrafica.</span>';
      return;
    }
    if (statusEl) statusEl.innerHTML = noEmailHtml + '<span class="text-slate-400">⏳ verifica su Jira…</span>';
    try {
      const results = await pwJiraCreateSubtasks(items, true, {});
      if (existingReqIds[idx] !== myReq) return; // superata da una scelta più recente
      pwJiraSubtaskApplyResultsToBadges(cIdx, items, results, false);
      const already = results.filter(r => r.status === 'already_exists').length;
      const toCreate = results.filter(r => r.status === 'would_create').length;
      const errors = results.filter(r => r.status === 'error').length;
      let html = noEmailHtml;
      if (already) html += `<span class="text-blue-700">🔵 ${already} già esistenti</span>&nbsp; `;
      if (toCreate) html += `<span class="text-emerald-700">🟢 ${toCreate} da creare</span>&nbsp; `;
      if (errors) html += `<span class="text-red-700">⚠️ ${errors} errori</span>`;
      if (statusEl) statusEl.innerHTML = html || '<span class="text-slate-400">—</span>';
    } catch (e) {
      if (existingReqIds[idx] !== myReq) return;
      if (statusEl) statusEl.innerHTML = `<span class="text-red-600">Errore verifica: ${esc(e.message || String(e))}</span>`;
    }
  }

  // NB: il bottone va catturato in una variabile locale (non letto da
  // e.currentTarget dentro onPick) perché onPick scatta in modo asincrono,
  // ben dopo che il click originale è terminato — a quel punto
  // e.currentTarget è già tornato null per specifica DOM.
  root.querySelectorAll('.pw-jira-epic-trigger').forEach(btn => {
    btn.onclick = (e) => {
      const triggerEl = e.currentTarget;
      const idx = triggerEl.dataset.idx;
      pwJiraSearchPanel(triggerEl, {
        // Le Epic del modello della struttura (jira-struttura-comune.js) non si propongono.
        fetchItems: (search) => pwJiraFetchEpics(meta.jira_project_code, search).then(list => list.filter(it => !chiaviModello.has(it.key))),
        onPick: (item) => {
          const taskTrigger = taskTriggerFor(idx);
          delete chosenTasks[idx];
          if (item) {
            chosenEpics[idx] = { key: item.key, summary: item.summary };
            triggerEl.textContent = item.key + ' · ' + item.summary;
            if (taskTrigger) { taskTrigger.disabled = false; taskTrigger.style.opacity = '1'; taskTrigger.textContent = '— scegli Task —'; }
          } else {
            delete chosenEpics[idx];
            triggerEl.textContent = '— scegli Epic —';
            if (taskTrigger) { taskTrigger.disabled = true; taskTrigger.style.opacity = '0.5'; taskTrigger.textContent = '— scegli prima l\'Epic —'; }
          }
          pwJiraSubtaskCheckExisting(idx);
        },
        emptyLabel: '— nessun Epic —',
      });
    };
  });

  root.querySelectorAll('.pw-jira-task-trigger').forEach(btn => {
    btn.onclick = (e) => {
      const triggerEl = e.currentTarget;
      const idx = triggerEl.dataset.idx;
      const epic = chosenEpics[idx];
      if (!epic) return; // disabilitato finché non si sceglie l'Epic
      pwJiraSearchPanel(triggerEl, {
        fetchItems: (search) => pwJiraFetchTasks(epic.key, search),
        onPick: (item) => {
          if (item) {
            chosenTasks[idx] = { key: item.key, summary: item.summary, targetProduction: item.targetProduction };
            triggerEl.textContent = item.key + ' · ' + item.summary;
          } else {
            delete chosenTasks[idx];
            triggerEl.textContent = '— scegli Task —';
          }
          pwJiraSubtaskCheckExisting(idx);
        },
        emptyLabel: '— nessun Task —',
      });
    };
  });

  root.querySelectorAll('.pw-jira-skip-comune').forEach(chk => {
    chk.onchange = (e) => {
      const idx = e.target.dataset.idx;
      const row = root.querySelector(`[data-comune-idx="${idx}"]`);
      row.querySelectorAll('.pw-jira-epic-trigger, .pw-jira-task-trigger').forEach(trigger => {
        if (trigger.classList.contains('pw-jira-task-trigger') && !chosenEpics[idx]) return; // resta disabilitato dalla cascata
        trigger.disabled = e.target.checked;
        trigger.style.opacity = e.target.checked ? '0.5' : '1';
      });
    };
  });

  // "salta tutti"/"includi tutti" per squadra: riusa il change handler dei
  // singoli checkbox appena registrato sopra (dispatchEvent), invece di
  // duplicare la logica di disabilitazione dei trigger Epic/Task.
  function setSquadraSkip(gi, val) {
    const body = root.querySelector(`.pw-jira-squadra-body[data-squadra-idx="${gi}"]`);
    if (!body) return;
    body.querySelectorAll('.pw-jira-skip-comune').forEach(chk => {
      if (chk.checked !== val) { chk.checked = val; chk.dispatchEvent(new Event('change')); }
    });
  }
  root.querySelectorAll('.pw-jira-squadra-skip-all').forEach(btn => {
    btn.onclick = () => setSquadraSkip(btn.dataset.squadraIdx, true);
  });
  root.querySelectorAll('.pw-jira-squadra-skip-none').forEach(btn => {
    btn.onclick = () => setSquadraSkip(btn.dataset.squadraIdx, false);
  });

  document.getElementById('pw-jira-continua').onclick = () => {
    const missing = [];
    gruppi.forEach((gr, i) => {
      const skipChk = root.querySelector(`.pw-jira-skip-comune[data-idx="${i}"]`);
      if (skipChk && skipChk.checked) return;
      if (!chosenTasks[i]) missing.push(pwJiraGruppoLabel(gr.comune, gr.attivita));
    });
    if (missing.length) { pwJiraFlowAlert('Scegli Epic e Task per: ' + missing.join(', ') + ' (oppure spunta "salta").'); return; }

    const items = [];
    const skipped = [];
    gruppi.forEach((gr, i) => {
      const label = pwJiraGruppoLabel(gr.comune, gr.attivita);
      const skipChk = root.querySelector(`.pw-jira-skip-comune[data-idx="${i}"]`);
      if (skipChk && skipChk.checked) { skipped.push(label); return; }
      const built = pwJiraItemsDelGruppo(meta, chosenTasks[i], gr);
      items.push(...built.items);
      built.noEmail.forEach(nomeOp => {
        skipped.push(`${label} / ${nomeOp} (email non trovata in anagrafica)`);
        pwJiraSubtaskMarkMissingEmail(cIdx, gr.comune, nomeOp, gr.attivita, gr.giorni[nomeOp]);
      });
    });
    if (items.length === 0) { pwJiraFlowAlert('Nessun sottotask da creare' + (skipped.length ? ':\n' + skipped.join('\n') : '.')); return; }
    pwJiraStepPush();
    pwJiraSubtaskOpenSelectItemsModal(cIdx, commessaNome, meta, items, skipped);
  };
}

/* ----- Step 1.4: selezione puntuale di quali sottotask creare -----
   La scelta "salta" dello step precedente esclude un intero comune; qui si
   sceglie invece a livello di singolo operatore/comune/task, utile quando
   solo alcuni degli operatori pianificati in un comune necessitano davvero
   del sottotask. Selezionato di default, tranne le righe già coperte da un
   sottotask esistente (vedi bc.jiraSubtask), che partono deselezionate. */
function pwJiraSubtaskOpenSelectItemsModal(cIdx, commessaNome, meta, items, skippedComuni) {
  const root = document.getElementById('modal-root');
  const bcForBadges = pwGetWeekData()[cIdx];
  // Catalogo attività della commessa (commessa-attivita.js): KPI_Quantità target di ogni
  // sottotask, calcolato qui sulla Griglia intera (presenti della squadra quel giorno), non
  // sui soli sottotask che si selezionano. Una voce non produttiva (Viaggio, Riposo…)
  // parte senza spunta: di solito non ha un sottotask.
  const conCatalogo = caHaCatalogo(bcForBadges && bcForBadges.commessa);
  items.forEach(it => {
    it._voce = conCatalogo ? caTrova(bcForBadges.commessa, it._attivita) : null;
    it._kpi = conCatalogo ? caKpiTargetVoce(bcForBadges, it._comune || '', it._operatore || '', it._attivita, it._giorno) : null;
  });
  // Una riga per comune+attività+operatore (stesso Task), con una casella per giorno:
  // ogni casella è un sottotask. Un giorno che ha già il suo sottotask (creato o già
  // esistente) parte deselezionato: inutile riproporlo per poi doverlo scartare a mano.
  // Resta comunque visibile e riselezionabile (es. per rifare la verifica).
  const righe = [];
  const perRiga = {};
  items.forEach((item, i) => {
    const k = [item._comune, item._attivita, item._operatore, item.taskKey].join('|||');
    if (!perRiga[k]) { perRiga[k] = { item, idx: [] }; righe.push(perRiga[k]); }
    perRiga[k].idx.push(i);
  });
  let nGia = 0;
  const rows = righe.map(({ item, idx }) => {
    const giorni = idx.map(i => {
      const it = items[i];
      const entry = pwJiraSubtaskEntry(bcForBadges, it._comune || '', it._operatore || '', it._attivita, it._giorno);
      const already = pwJiraSubtaskIsResolved(entry) ? entry : null;
      if (already) nGia++;
      const nonProduttiva = !!(it._voce && (it._voce.servizio || it._voce.produttiva === false));
      const errored = !already && entry && entry.status === 'error';
      const stato = already ? ' 🎫' : (errored ? ' ⚠️' : '');
      const title = already ? 'Già presente' + (already.key ? ': ' + already.key : '') + (already._db ? '' : ' (sottotask settimanale)')
        : (errored ? 'Tentativo precedente fallito' + (entry.message ? ': ' + entry.message : '') : it.summary)
          + (nonProduttiva ? ' (attività non produttiva: di solito senza sottotask)' : '')
          + (it._kpi ? ' · KPI target ' + caFmtNum(it._kpi.target) + (it._kpi.unita ? ' ' + it._kpi.unita : '') : '');
      return `<label data-help-key="pw-jira-seleziona-sottotask" class="pw-jira-day-chip inline-flex items-center gap-1 border rounded px-1.5 py-0.5 text-[11px] cursor-pointer whitespace-nowrap ${already ? 'border-blue-200 bg-blue-50 text-blue-800' : (errored ? 'border-red-200 bg-red-50 text-red-800' : 'border-slate-300 bg-white text-slate-700')}" title="${esc(title)}">
        <input type="checkbox" class="pw-jira-select-item" data-idx="${i}"${already || nonProduttiva ? '' : ' checked'}>${esc(pwJsubGiornoLabel(pwAnno, pwWeek, it._giorno))}${stato}</label>`;
    }).join('');
    return `<div class="border-b border-slate-100 py-1.5 text-sm">
      <div class="truncate mb-1">${esc(pwJiraGruppoLabel(item._comune || '', item._attivita))} — ${esc(item._operatore || '')} <span class="text-[11px] text-slate-400">(${esc(item.taskKey || '')})</span></div>
      <div class="flex flex-wrap gap-1">${giorni}</div>
    </div>`;
  }).join('');

  root.innerHTML = `<div class="modal-backdrop"><div class="bg-white rounded-lg shadow-xl w-full max-w-xl mx-4 my-8 p-5 max-h-[90vh] overflow-y-auto">
    <h3 class="font-semibold text-slate-900 mb-1">Crea sottotask Jira — ${esc(commessaNome)}</h3>
    <div class="flex items-center justify-between mb-2">
      <p class="text-xs text-slate-500">Un sottotask per operatore per giorno: seleziona quelli da creare (${items.length} totali${nGia ? ', ' + nGia + ' già presenti' : ''}).</p>
      <div class="flex gap-2">
        <button type="button" id="pw-jira-select-all" class="text-[11px] text-teal-700 hover:underline">Seleziona tutti</button>
        <button type="button" id="pw-jira-select-none" class="text-[11px] text-slate-500 hover:underline">Deseleziona tutti</button>
      </div>
    </div>
    <div id="pw-jira-select-list">${rows}</div>
    <div class="flex justify-end gap-2 mt-4">
      ${pwJiraBackButtonHtml()}
      <button onclick="closeModal()" class="px-3 py-1.5 text-sm border border-slate-300 rounded">Annulla</button>
      <button id="pw-jira-select-continua" class="px-3 py-1.5 text-sm bg-teal-600 text-white rounded hover:bg-teal-700">Continua</button>
    </div>
  </div></div>`;

  document.getElementById('pw-jira-select-all').onclick = () => root.querySelectorAll('.pw-jira-select-item').forEach(chk => chk.checked = true);
  document.getElementById('pw-jira-select-none').onclick = () => root.querySelectorAll('.pw-jira-select-item').forEach(chk => chk.checked = false);

  document.getElementById('pw-jira-select-continua').onclick = () => {
    const selected = [];
    root.querySelectorAll('.pw-jira-select-item').forEach(chk => {
      if (chk.checked) selected.push(items[parseInt(chk.dataset.idx)]);
    });
    if (selected.length === 0) { pwJiraFlowAlert('Seleziona almeno un sottotask da creare.'); return; }
    pwJiraStepPush();
    pwJiraSubtaskOpenExtraFieldsModal(cIdx, commessaNome, meta, selected, skippedComuni);
  };
}

// Sottotask giornaliero: inizio e scadenza = il giorno del sottotask, per item (la Edge
// Function li fa prevalere sui campi condivisi). Solo se il progetto ha quei campi: un
// campo assente dallo screen farebbe fallire la creazione.
function pwJiraSubtaskApplyGiorno(items, hasDue, hasStart) {
  items.forEach(item => {
    item.duedate = hasDue && item.data ? item.data : undefined;
    item.startDatePianificato = hasStart && item.data ? item.data : undefined;
  });
}

// Production Weight (%) = 100 / N, N = numero di sottotask selezionati in
// questo batch SOTTO LO STESSO Task Jira (non sul totale del batch, che puo'
// includere piu' Task diversi — vedi raggruppamento per taskKey in
// pwJiraSubtaskOpenExtraFieldsModal) — 1 operatore sotto quel Task -> 100%,
// 2 -> 50% ciascuno, ecc.
function pwJiraComputeProductionWeight(n) {
  if (!n || n <= 0) return '100';
  return (Math.round((100 / n) * 100) / 100).toString();
}

/* ----- Scelte ricordate per i campi extra (per browser, localStorage) -----
   Activity Type per attività della Griglia e Tempo Team (sempre lo stesso),
   per progetto Jira: solo una precompilazione, sempre modificabile. */
const PW_JIRA_EXTRA_MEMORY_KEY = 'pw_jira_extra_memory_v1';

function pwJiraExtraMemoryLoad() {
  try { return JSON.parse(localStorage.getItem(PW_JIRA_EXTRA_MEMORY_KEY) || '{}') || {}; } catch (e) { return {}; }
}

function pwJiraExtraMemorySave(projectKey, patch) {
  try {
    const all = pwJiraExtraMemoryLoad();
    const cur = all[projectKey] || {};
    all[projectKey] = {
      tempoTeam: patch.tempoTeam !== undefined ? patch.tempoTeam : cur.tempoTeam,
      activityType: Object.assign({}, cur.activityType || {}, patch.activityType || {}),
    };
    localStorage.setItem(PW_JIRA_EXTRA_MEMORY_KEY, JSON.stringify(all));
  } catch (e) { /* solo una comodità */ }
}

// Activity Type proposto per un'attività della Griglia: quello del catalogo attività
// della commessa, altrimenti l'ultimo scelto per quell'attività su questo progetto (in
// questo browser), altrimenti la voce Jira con lo stesso nome, altrimenti l'unica voce
// disponibile.
function pwJiraActivityTypeGuess(projectKey, attivita, field, commessa) {
  const values = (field && field.allowedValues) || [];
  const has = id => values.some(v => String(v.id) === String(id));
  const voce = commessa ? caTrova(commessa, attivita) : null;
  if (voce && voce.activity_type && has(voce.activity_type.id)) return String(voce.activity_type.id);
  const mem = (pwJiraExtraMemoryLoad()[projectKey] || {}).activityType || {};
  const a = (attivita || '').trim().toLowerCase();
  if (mem[a] && has(mem[a])) return String(mem[a]);
  const byName = a ? values.find(v => String(v.value || '').trim().toLowerCase() === a) : null;
  if (byName) return String(byName.id);
  return values.length === 1 ? String(values[0].id) : '';
}

/* Sezione "KPI_Quantità target" del passo dei campi extra (solo commesse col catalogo
   attività): riepilogo per attività di quanto si scrive su ogni sottotask (target della
   squadra diviso i presenti quel giorno), più gli avvisi su cosa resta senza target. Solo
   lettura: il valore si corregge nel catalogo della commessa. */
function pwJiraKpiSectionHtml(items, kpiField, projectKey) {
  const perVoce = {};
  const fuori = new Set();
  const senzaTarget = new Set();
  items.forEach(it => {
    if (it._kpi) {
      const g = perVoce[it._kpi.voce] = perVoce[it._kpi.voce] || { kpi: it._kpi.kpiSquadra, unita: it._kpi.unita, valori: {} };
      const k = it._kpi.target + '|' + it._kpi.presenti;
      g.valori[k] = (g.valori[k] || 0) + 1;
    } else if (!it._voce) {
      fuori.add(it._attivita || '(senza attività)');
    } else if (!it._voce.servizio && it._voce.produttiva !== false) {
      senzaTarget.add(it._voce.nome);
    }
  });
  const righe = Object.keys(perVoce).map(nome => {
    const g = perVoce[nome];
    const u = g.unita ? ' ' + g.unita : '';
    const dett = Object.keys(g.valori).map(k => {
      const [t, p] = k.split('|');
      return g.valori[k] + ' a ' + caFmtNum(t) + u + (Number(p) === 1 ? ' (da solo)' : ' (' + p + ' presenti)');
    }).join(' · ');
    return '<div class="py-1 border-b border-slate-100 last:border-0 text-xs"><b>' + esc(nome) + '</b> — ' + esc(caFmtNum(g.kpi) + u) + ' per squadra al giorno: ' + esc(dett) + '</div>';
  }).join('');
  const avvisi = [];
  if (!kpiField && righe) avvisi.push('Il progetto Jira ' + projectKey + ' non ha il campo «KPI_Quantità target» nella creazione dei sottotask: il target non verrà scritto.');
  if (fuori.size) avvisi.push('Attività fuori catalogo, senza target: ' + [...fuori].join(', ') + '.');
  if (senzaTarget.size) avvisi.push('Attività del catalogo senza KPI target: ' + [...senzaTarget].join(', ') + '.');
  if (!righe && !avvisi.length) return '';
  return '<div class="mb-3"><label class="block text-[11px] text-slate-500 mb-1">' + esc(kpiField ? kpiField.name : 'KPI_Quantità target') + ' — dal catalogo attività della commessa</label>' +
    (righe ? '<div class="border border-slate-200 rounded px-2">' + righe + '</div>' : '') +
    avvisi.map(a => '<div class="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1">⚠ ' + esc(a) + '</div>').join('') +
    '</div>';
}

/* ----- Step 1.5: campi extra spesso obbligatori in creazione (Data scadenza,
   Stima originale, Activity Type, Start date pianificato, Tempo Team) — vedi
   commento su pwJiraFetchExtraFields. Un solo form per l'intero batch (si
   applica a tutti i sottotask creati in questa sessione), con un valore di
   esempio precompilato ma sempre modificabile. Se il progetto non ha nessuno
   di questi campi (e nemmeno Production Weight, sotto) si salta direttamente
   all'anteprima.
   Target Production e Production Weight NON compaiono in questa lista di
   campi condivisi: sono entrambi per-item, non un valore unico da tutto il
   batch — un batch puo' includere piu' Task/comuni diversi. Lo stesso vale
   per Activity Type quando Jira ne espone le voci: una tendina per ogni
   attività della Griglia presente nel batch (vedi activityField sotto).
   - Target Production e' ereditato per-item dal Task padre scelto per quel
     comune (vedi pwJiraBuildSubtaskItem/jira-list-tasks), non modificabile qui.
   - Production Weight (%) si calcola per-Task (100% diviso il numero di
     operatori selezionati sotto lo STESSO Task in questo batch, non sul
     totale del batch — un batch con piu' Task andrebbe altrimenti diviso in
     modo scorretto: es. 10 operatori sparsi su 3 Task diversi finivano tutti
     al 10% invece che, correttamente, 25%/33%/33% ciascuno sul proprio
     Task), mostrato in una sezione a parte con una riga per item ed
     editabile singolarmente (a differenza di Target Production).
   Applicato qui, prima di ogni render, cosi' vale anche se il progetto non
   ha altri campi extra (ramo visibleFields.length===0 sotto). */
async function pwJiraSubtaskOpenExtraFieldsModal(cIdx, commessaNome, meta, items, skippedComuni) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="modal-backdrop"><div class="bg-white rounded-lg shadow-xl w-full max-w-md mx-4 p-5">
    <div class="text-sm text-slate-600">⏳ Verifica campi obbligatori Jira…</div>
  </div></div>`;

  let fields;
  try {
    fields = await pwJiraFetchExtraFields(meta.jira_project_code);
  } catch (e) {
    // Non blocca il flusso: si procede senza campi extra, l'eventuale errore
    // di creazione reale su Jira resterà comunque visibile nel riepilogo finale.
    fields = [];
  }

  // Commessa col catalogo attività: il target va SOLO in KPI_Quantità target (per item,
  // dal catalogo), mai il Target Production copiato dal Task.
  const commessa = (pwGetWeekData()[cIdx] || {}).commessa || '';
  const conCatalogo = caHaCatalogo(commessa);
  const kpiField = fields.find(f => f.extraKey === 'kpiTarget') || null;
  items.forEach(item => {
    item.targetProduction = undefined;
    item.kpiTarget = kpiField && item._kpi ? item._kpi.target : undefined;
  });
  if (!conCatalogo && fields.some(f => f.extraKey === 'targetProduction')) {
    items.forEach(item => {
      if (item._targetProduction !== undefined && item._targetProduction !== null && item._targetProduction !== '') {
        item.targetProduction = item._targetProduction;
      }
    });
  }

  // Production Weight (%): per-Task, non sul totale del batch — raggruppa gli
  // item selezionati per taskKey e assegna a ciascuno 100 / (operatori sotto
  // QUEL taskKey), non 100 / items.length come prima (bug: un batch con piu'
  // Task diversi veniva diviso sul totale invece che per singolo Task).
  const hasProductionWeight = fields.some(f => f.extraKey === 'productionWeight');
  _pwJiraWeightRecalc = false;
  if (hasProductionWeight) {
    const countByTask = {};
    items.forEach(item => { countByTask[item.taskKey] = (countByTask[item.taskKey] || 0) + 1; });
    items.forEach(item => { item.productionWeight = pwJiraComputeProductionWeight(countByTask[item.taskKey]); });
  }

  // Activity Type per attività della Griglia (non condiviso dal batch): lo
  // stesso cantiere può avere due attività, con due Activity Type diversi.
  // Resta un campo condiviso solo se Jira non ne espone le voci.
  const activityField = fields.find(f => f.extraKey === 'activityType' && f.allowedValues && f.allowedValues.length) || null;
  const attivitaDistinte = [...new Set(items.map(it => it._attivita || ''))];

  // Sottotask giornaliero: Data scadenza e Start date pianificato sono il giorno del
  // sottotask (per item, vedi pwJiraSubtaskApplyGiorno), non un valore del form.
  const hasDue = fields.some(f => f.extraKey === 'duedate');
  const hasStart = fields.some(f => f.extraKey === 'startDatePianificato');
  pwJiraSubtaskApplyGiorno(items, hasDue, hasStart);
  const visibleFields = fields.filter(f => f.extraKey !== 'targetProduction' && f.extraKey !== 'productionWeight' && f.extraKey !== 'kpiTarget'
    && f.extraKey !== 'duedate' && f.extraKey !== 'startDatePianificato' && !(activityField && f.extraKey === 'activityType'));
  const fieldsRecap = fields.filter(f => f.extraKey === 'duedate' || f.extraKey === 'startDatePianificato').concat(visibleFields);

  const kpiSectionHtml = conCatalogo ? pwJiraKpiSectionHtml(items, kpiField, meta.jira_project_code) : '';

  if (visibleFields.length === 0 && !hasProductionWeight && !activityField && !kpiSectionHtml) {
    pwJiraSubtaskPreview(cIdx, commessaNome, items, skippedComuni, {}, fieldsRecap);
    return;
  }

  const defaults = {
    // Un sottotask = una giornata (inizio = scadenza).
    originalEstimate: '1d',
    activityType: '',
    tempoTeam: (pwJiraExtraMemoryLoad()[meta.jira_project_code] || {}).tempoTeam || '',
  };
  // Rework: sempre False in partenza (come il default di Jira), mai ricordato fra una creazione e l'altra.
  const reworkField = fields.find(f => f.extraKey === 'rework' && f.allowedValues && f.allowedValues.length);
  const reworkFalse = reworkField ? reworkField.allowedValues.find(v => /^false$/i.test(String(v.value).trim())) : null;
  if (reworkFalse) defaults.rework = String(reworkFalse.id);

  _pwExtraFieldsByKey = {};
  const rowsHtml = visibleFields.map(f => {
    const val = defaults[f.extraKey] !== undefined ? defaults[f.extraKey] : '';
    let inputHtml;
    if (f.allowedValues && f.allowedValues.length) {
      _pwExtraFieldsByKey[f.extraKey] = f;
      const remembered = val && f.allowedValues.some(v => String(v.id) === String(val)) ? String(val) : '';
      const preselect = remembered || (f.allowedValues.length === 1 ? String(f.allowedValues[0].id) : '');
      const selected = f.allowedValues.find(v => String(v.id) === preselect);
      const label = selected ? selected.value : '— seleziona —';
      inputHtml = `<input type="hidden" data-extra-key="${esc(f.extraKey)}" data-select-value="${esc(f.extraKey)}" value="${esc(preselect)}">
        <button type="button" class="pw-jira-panel-trigger pw-extra-select-trigger w-full border border-slate-300 rounded px-2 py-1.5 text-sm text-left bg-white flex items-center justify-between gap-2" data-select-for="${esc(f.extraKey)}" onclick="pwExtraFieldSelectOpen(this)">
          <span class="pw-extra-select-label truncate">${esc(label)}</span><span class="text-slate-400 text-[10px]">▾</span>
        </button>`;
    } else if (f.type === 'date') {
      inputHtml = `<input type="date" data-extra-key="${esc(f.extraKey)}" value="${esc(val)}" class="w-full border border-slate-300 rounded px-2 py-1.5 text-sm">`;
    } else if (f.type === 'number' || f.key === 'customfield_11280') {
      // onwheel + blur: Chrome/Edge incrementano/decrementano il valore di un
      // <input type="number"> quando ci si scorre sopra con la rotellina/trackpad,
      // anche solo di passaggio scrollando la modale (che e' overflow-y-auto) per
      // arrivare al pulsante "Continua". Con uno scroll a inerzia bastano pochi
      // istanti per alterare silenziosamente un valore come 50 senza che l'utente
      // lo digiti mai (bug segnalato su "Production Weight (%)": 50 -> 5000).
      inputHtml = `<input type="number" data-extra-key="${esc(f.extraKey)}" value="${esc(val)}" onwheel="this.blur()" class="w-full border border-slate-300 rounded px-2 py-1.5 text-sm">`;
    } else {
      inputHtml = `<input type="text" data-extra-key="${esc(f.extraKey)}" value="${esc(val)}" class="w-full border border-slate-300 rounded px-2 py-1.5 text-sm">`;
    }
    return `<div class="mb-2">
      <label class="block text-[11px] text-slate-500 mb-0.5">${esc(f.name)}</label>
      ${inputHtml}
    </div>`;
  }).join('');

  // Una riga per item (comune — operatore, con il Task tra parentesi) con un
  // input numerico precompilato col default per-Task calcolato sopra, ma
  // editabile singolarmente prima della creazione — a differenza degli altri
  // campi extra, condivisi da tutto il batch (vedi commento sopra la funzione).
  const productionWeightRowsHtml = hasProductionWeight ? items.map((item, i) => `
    <div class="flex items-center justify-between gap-2 border-b border-slate-100 py-1 text-sm last:border-b-0">
      <div class="min-w-0 truncate">
        <span class="text-slate-700">${esc(pwJiraGruppoLabel(item._comune || '', item._attivita))} — ${esc(item._operatore || '')}</span>
        <span class="text-[11px] text-slate-400"> (${esc(item.taskKey || '')})</span>
      </div>
      <input type="number" data-pw-weight-idx="${i}" value="${esc(item.productionWeight)}" onwheel="this.blur()" disabled class="w-20 shrink-0 border border-slate-300 rounded px-2 py-1 text-sm text-right disabled:bg-slate-100 disabled:text-slate-400">
    </div>`).join('') : '';
  const productionWeightSectionHtml = hasProductionWeight ? `<div class="mb-3">
      <label class="block text-[11px] text-slate-500 mb-1">Production Weight (%)</label>
      <label data-help-key="pw-jira-ricalcola-weight" class="flex items-start gap-2 text-xs text-slate-700 mb-1.5 cursor-pointer">
        <input type="checkbox" id="pw-jira-weight-recalc" checked class="mt-0.5">
        <span>Ricalcola su <b>tutti</b> i sottotask del Task (100% diviso il totale, aggiorna anche quelli già su Jira). Il conteggio reale compare nell'anteprima.</span>
      </label>
      <div class="border border-slate-200 rounded px-2">${productionWeightRowsHtml}</div>
      <div class="text-[11px] text-slate-400 mt-1">Togli la spunta per inserire i valori a mano, riga per riga (solo sui sottotask nuovi).</div>
    </div>` : '';

  // Una tendina Activity Type per ciascuna attività presente nel batch.
  let activitySectionHtml = '';
  if (activityField) {
    const rows = attivitaDistinte.map((attivita, i) => {
      const selKey = 'activityType::' + i;
      _pwExtraFieldsByKey[selKey] = activityField;
      const preselect = pwJiraActivityTypeGuess(meta.jira_project_code, attivita, activityField, commessa);
      const selected = activityField.allowedValues.find(v => String(v.id) === preselect);
      return `<div class="flex items-center justify-between gap-2 py-1 text-sm border-b border-slate-100 last:border-b-0">
        <span class="min-w-0 truncate ${attivita ? 'text-slate-700' : 'text-slate-400 italic'}">${esc(attivita || '(senza attività)')}</span>
        <input type="hidden" data-select-value="${esc(selKey)}" data-attv-idx="${i}" value="${esc(preselect)}">
        <button type="button" class="pw-jira-panel-trigger pw-extra-select-trigger w-48 shrink-0 border border-slate-300 rounded px-2 py-1 text-sm text-left bg-white flex items-center justify-between gap-2" data-select-for="${esc(selKey)}" onclick="pwExtraFieldSelectOpen(this)">
          <span class="pw-extra-select-label truncate">${esc(selected ? selected.value : '— seleziona —')}</span><span class="text-slate-400 text-[10px]">▾</span>
        </button>
      </div>`;
    }).join('');
    activitySectionHtml = `<div class="mb-3">
      <label class="block text-[11px] text-slate-500 mb-1">${esc(activityField.name)} — uno per attività della Griglia</label>
      <div class="border border-slate-200 rounded px-2">${rows}</div>
    </div>`;
  }

  root.innerHTML = `<div class="modal-backdrop"><div class="bg-white rounded-lg shadow-xl w-full max-w-md mx-4 my-8 p-5 max-h-[90vh] overflow-y-auto">
    <h3 class="font-semibold text-slate-900 mb-1">Crea sottotask Jira — ${esc(commessaNome)}</h3>
    <p class="text-xs text-slate-500 mb-3">Alcuni campi possono essere obbligatori in creazione su questo progetto Jira. Valori di esempio precompilati, modificabili o lasciabili vuoti.</p>
    ${(hasDue || hasStart) ? '<div class="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded px-2 py-1.5 mb-2">📅 ' + esc(fields.filter(f => f.extraKey === 'duedate' || f.extraKey === 'startDatePianificato').map(f => f.name).join(' e ')) + ': il giorno di ciascun sottotask (un sottotask per operatore per giorno).</div>' : ''}
    <div id="pw-jira-extra-fields">${rowsHtml}</div>
    ${kpiSectionHtml}
    ${activitySectionHtml}
    ${productionWeightSectionHtml}
    <div class="flex justify-end gap-2 mt-4">
      ${pwJiraBackButtonHtml()}
      <button onclick="closeModal()" class="px-3 py-1.5 text-sm border border-slate-300 rounded">Annulla</button>
      <button id="pw-jira-extra-continua" class="px-3 py-1.5 text-sm bg-teal-600 text-white rounded hover:bg-teal-700">Continua</button>
    </div>
  </div></div>`;

  // Con il ricalcolo attivo i pesi per riga non si toccano: li decide la Edge
  // Function sul totale reale dei sottotask del Task.
  const weightRecalcBox = root.querySelector('#pw-jira-weight-recalc');
  if (weightRecalcBox) {
    weightRecalcBox.addEventListener('change', () => {
      root.querySelectorAll('[data-pw-weight-idx]').forEach(el => { el.disabled = weightRecalcBox.checked; });
    });
  }

  document.getElementById('pw-jira-extra-continua').onclick = () => {
    const extraFields = {};
    root.querySelectorAll('[data-extra-key]').forEach(el => {
      const key = el.dataset.extraKey;
      if (el.value !== '') extraFields[key] = el.value;
    });
    // Riporta gli eventuali valori corretti a mano nella sezione Production
    // Weight sugli item stessi (per-item, non in extraFields — vedi sopra).
    root.querySelectorAll('[data-pw-weight-idx]').forEach(el => {
      const item = items[parseInt(el.dataset.pwWeightIdx)];
      if (item) item.productionWeight = el.value !== '' ? el.value : undefined;
    });
    _pwJiraWeightRecalc = !!(weightRecalcBox && weightRecalcBox.checked);
    // Activity Type per attività -> per item (inviato per-item alla Edge
    // Function, vedi buildItemActivityTypeField lato server).
    const memoryActivity = {};
    if (activityField) {
      const byAttivita = {};
      root.querySelectorAll('[data-attv-idx]').forEach(el => {
        const attivita = attivitaDistinte[parseInt(el.dataset.attvIdx)];
        byAttivita[attivita] = el.value;
        if (el.value) memoryActivity[(attivita || '').trim().toLowerCase()] = el.value;
      });
      items.forEach(item => {
        const id = byAttivita[item._attivita || ''];
        const match = id ? activityField.allowedValues.find(v => String(v.id) === String(id)) : null;
        item.activityType = id || undefined;
        item._activityTypeLabel = match ? match.value : undefined;
      });
    }
    pwJiraExtraMemorySave(meta.jira_project_code, { tempoTeam: extraFields.tempoTeam, activityType: memoryActivity });
    pwJiraStepPush();
    pwJiraSubtaskPreview(cIdx, commessaNome, items, skippedComuni, extraFields, fieldsRecap);
  };
}

// Etichette di fallback per i campi extra note (vedi KNOWN_EXTRA_FIELDS lato
// Edge Function jira-create-subtask), usate solo se `fields` non e' disponibile
// (caso fields.length===0, extraFields comunque vuoto in quel caso).
const PW_JIRA_EXTRA_FIELD_LABELS = {
  duedate: 'Data scadenza',
  originalEstimate: 'Stima originale',
  activityType: 'Activity Type',
  targetProduction: 'Target Production',
  productionWeight: 'Production Weight (%)',
  startDatePianificato: 'Start date pianificato',
  tempoTeam: 'Tempo Team',
  rework: 'Rework',
};

// Riepilogo dei campi extra (Step 1.5) mostrato nell'anteprima finale (Step 2),
// cosi' il valore che sta per essere scritto su Jira per OGNI sottotask di
// questo batch resta visibile e verificabile un'ultima volta prima della
// creazione reale — non solo nel form dove e' stato digitato (vedi fix
// onwheel su pwJiraSubtaskOpenExtraFieldsModal: senza questo riepilogo, un
// valore alterato per sbaglio dopo la compilazione del form non sarebbe mai
// più visibile prima della creazione).
function pwJiraSubtaskExtraFieldsRecapHtml(extraFields, fields) {
  const keys = Object.keys(extraFields || {});
  // Date del sottotask giornaliero: per item (= il giorno), non in extraFields.
  const dateFields = (fields || []).filter(f => f.extraKey === 'duedate' || f.extraKey === 'startDatePianificato');
  if (keys.length === 0 && !dateFields.length) return '';
  const byExtraKey = {};
  (fields || []).forEach(f => { byExtraKey[f.extraKey] = f; });
  const dateRows = dateFields.map(f => `<div class="flex items-baseline justify-between gap-2"><span class="text-slate-500">${esc(f.name)}</span><span class="font-medium text-slate-800">il giorno del sottotask</span></div>`).join('');
  const rows = dateRows + keys.map(key => {
    const f = byExtraKey[key];
    const label = f ? f.name : (PW_JIRA_EXTRA_FIELD_LABELS[key] || key);
    let value = extraFields[key];
    if (f && f.allowedValues) {
      const match = f.allowedValues.find(v => String(v.id) === String(value));
      if (match) value = match.value;
    }
    return `<div class="flex items-baseline justify-between gap-2"><span class="text-slate-500">${esc(label)}</span><span class="font-medium text-slate-800">${esc(String(value))}</span></div>`;
  }).join('');
  return `<div class="border border-slate-200 rounded p-2 mb-3 text-[11px] space-y-0.5">${rows}</div>`;
}

// Peso normalizzato a 1 -> etichetta % italiana (0.3333 -> "33,33%").
function pwJiraWeightPctLabel(peso) {
  return (Math.round(peso * 10000) / 100).toString().replace('.', ',') + '%';
}

// Riepilogo per Task nell'anteprima: quanti sottotask ci sono già, quanti se
// ne aggiungono e il peso che avranno tutti dopo il ricalcolo.
function pwJiraWeightPreviewHtml(weights) {
  const taskKeys = Object.keys(weights || {});
  if (!taskKeys.length) return '';
  const rows = taskKeys.map(taskKey => {
    const w = weights[taskKey] || {};
    if (w.errore || typeof w.peso !== 'number') {
      return '<div class="text-amber-700">' + esc(taskKey) + ': ' + esc(w.errore || 'conteggio non disponibile') + '</div>';
    }
    const dettaglio = w.esistenti + ' già su Jira + ' + w.nuovi + ' nuov' + (w.nuovi === 1 ? 'o' : 'i') + ' = ' + w.totale;
    const aggiorna = (w.esistenti > 0 && w.nuovi > 0) ? ' <span class="text-slate-400">(aggiorna anche i ' + w.esistenti + ' esistenti)</span>' : '';
    return '<div class="flex items-baseline justify-between gap-2"><span class="text-slate-600">' + esc(taskKey) + ' · ' + esc(dettaglio) + aggiorna + '</span>'
      + '<span class="font-medium text-slate-800 whitespace-nowrap">' + esc(pwJiraWeightPctLabel(w.peso)) + ' ciascuno</span></div>';
  }).join('');
  return '<div class="border border-teal-200 bg-teal-50/40 rounded p-2 mb-3 text-[11px] space-y-0.5">'
    + '<div class="font-medium text-teal-800 mb-0.5">Production Weight ricalcolato su tutto il Task</div>' + rows + '</div>';
}

// Esito del ricalcolo per il messaggio finale (Step 3).
function pwJiraWeightResultText(weights) {
  const taskKeys = Object.keys(weights || {});
  if (!taskKeys.length) return '';
  let out = '\n\nProduction Weight ricalcolato:';
  taskKeys.forEach(taskKey => {
    const w = weights[taskKey] || {};
    if (w.errore) { out += '\n• ' + taskKey + ': ' + w.errore; return; }
    out += '\n• ' + taskKey + ': ' + w.totale + ' sottotask al ' + pwJiraWeightPctLabel(w.peso) + ' (' + w.aggiornati + ' aggiornati)';
    (w.errori || []).forEach(e => { out += '\n   ⚠ ' + e.key + ' non aggiornato: ' + e.message; });
  });
  return out;
}

/* ----- Step 2: anteprima (dryRun) ----- */
// avvisoHtml: esito di un'aggiunta agli spazi Jira appena fatta, mostrato in testa.
async function pwJiraSubtaskPreview(cIdx, commessaNome, allItems, skippedComuni, extraFields, fields, avvisoHtml) {
  const root = document.getElementById('modal-root');
  // Esclusi gli item già creati in un tentativo precedente di questo flusso
  // (vedi _done in pwJiraSubtaskConfirmCreate): su "Riprova"/"Indietro" non
  // ci si affida al solo controllo di esistenza su Jira, la cui ricerca può
  // non vedere ancora un sottotask creato pochi secondi prima.
  const items = allItems.filter(it => !it._done);
  if (items.length === 0) {
    pwJiraFlowResultScreen(commessaNome, (avvisoHtml || '') + '<div class="text-slate-700">Tutti i sottotask selezionati sono già stati creati.</div>');
    return;
  }
  root.innerHTML = `<div class="modal-backdrop"><div class="bg-white rounded-lg shadow-xl w-full max-w-xl mx-4 my-8 p-5 max-h-[90vh] overflow-y-auto">
    <h3 class="font-semibold text-slate-900 mb-3">Crea sottotask Jira — ${esc(commessaNome)}</h3>
    ${avvisoHtml || ''}
    <div id="pw-jira-preview-body" class="text-sm text-slate-500">⏳ Verifica su Jira in corso…</div>
  </div></div>`;

  let results;
  try {
    results = await pwJiraCreateSubtasks(items, true, extraFields, (fatti, tot) => {
      const el = document.getElementById('pw-jira-preview-body');
      if (el) el.textContent = '⏳ Verifica su Jira in corso… ' + fatti + '/' + tot;
    });
  } catch (e) {
    pwJiraFlowResultScreen(commessaNome,
      (avvisoHtml || '') + `<div class="text-red-600">Errore durante il controllo su Jira: ${esc(e.message || String(e))}</div>`,
      () => pwJiraSubtaskPreview(cIdx, commessaNome, items, skippedComuni, extraFields, fields), 'Riprova la verifica');
    return;
  }

  pwJiraSubtaskApplyResultsToBadges(cIdx, items, results, false);
  // Peso dei sottotask nuovi = quello che la Edge Function scriverà su tutto il
  // Task (1 / totale reale), mostrato in % come nel form.
  if (_pwJiraWeightRecalc && _pwJiraWeightInfo) {
    items.forEach(item => {
      const w = _pwJiraWeightInfo[item.taskKey];
      if (w && typeof w.peso === 'number') item.productionWeight = String(Math.round(w.peso * 10000) / 100);
    });
  }
  pwJiraSubtaskRenderPreview(cIdx, commessaNome, items, results, skippedComuni, extraFields, fields, avvisoHtml);
}

function pwJiraSubtaskRenderPreview(cIdx, commessaNome, items, results, skippedComuni, extraFields, fields, avvisoHtml) {
  const root = document.getElementById('modal-root');
  const wouldCreate = results.filter(r => r.status === 'would_create').length;
  const extraFieldsRecapHtml = pwJiraSubtaskExtraFieldsRecapHtml(extraFields, fields);
  const weightRecapHtml = pwJiraWeightPreviewHtml(_pwJiraWeightRecalc ? _pwJiraWeightInfo : null);
  const nonAssegnabili = pwJiraNonAssegnabili(items, results);

  const rows = results.map((r, i) => {
    const item = items[i] || {};
    let statusHtml;
    if (r.status === 'would_create') {
      statusHtml = '<span class="text-[11px] font-medium text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded whitespace-nowrap">Da creare</span>';
    } else if (r.status === 'already_exists') {
      statusHtml = `<a href="${esc(r.url || '#')}" target="_blank" rel="noopener" class="text-[11px] font-medium text-blue-700 bg-blue-100 px-1.5 py-0.5 rounded whitespace-nowrap hover:underline">Già esistente${r.key ? ' · ' + esc(r.key) : ''}</a>`;
    } else {
      statusHtml = `<span class="text-[11px] font-medium text-red-700 bg-red-100 px-1.5 py-0.5 rounded whitespace-nowrap" title="${esc(r.message || '')}">Errore</span>`;
    }
    // Production Weight mostrato qui perche' e' per-item ed editabile (Step
    // 1.5), quindi non compare nel recap dei campi condivisi sopra — questa
    // e' l'ultima occasione per accorgersi di un valore sbagliato prima della
    // creazione reale.
    const weightHtml = (item.productionWeight !== undefined && item.productionWeight !== null && item.productionWeight !== '')
      ? ` <span class="text-slate-400">· Weight ${esc(String(item.productionWeight))}%</span>` : '';
    const activityTypeHtml = item._activityTypeLabel ? ` <span class="text-slate-400">· ${esc(item._activityTypeLabel)}</span>` : '';
    const kpiHtml = (item.kpiTarget !== undefined && item.kpiTarget !== null)
      ? ' <span class="text-teal-700">· KPI target ' + esc(caFmtNum(item.kpiTarget) + (item._kpi && item._kpi.unita ? ' ' + item._kpi.unita : '')) + '</span>' : '';
    return `<div class="flex items-center justify-between gap-2 border-b border-slate-100 py-1.5 text-sm">
      <div class="min-w-0">
        <div class="truncate">${esc(pwJiraGruppoLabel(item._comune || '', item._attivita))} — ${esc(item._operatore || '')} <span class="text-slate-500">· ${esc(pwJsubGiornoLabel(pwAnno, pwWeek, item._giorno))}</span></div>
        <div class="text-[11px] text-slate-400 truncate">${esc(item.summary || '')}${activityTypeHtml}${kpiHtml}${weightHtml}</div>
      </div>
      ${statusHtml}
    </div>`;
  }).join('');

  const skippedHtml = skippedComuni && skippedComuni.length
    ? `<div class="text-[11px] text-amber-600 mt-2">Esclusi: ${skippedComuni.map(esc).join(', ')}</div>` : '';

  root.innerHTML = `<div class="modal-backdrop"><div class="bg-white rounded-lg shadow-xl w-full max-w-xl mx-4 my-8 p-5 max-h-[90vh] overflow-y-auto">
    <h3 class="font-semibold text-slate-900 mb-1">Crea sottotask Jira — ${esc(commessaNome)}</h3>
    <p class="text-xs text-slate-500 mb-3">${wouldCreate} da creare su ${results.length} totali.</p>
    ${avvisoHtml || ''}
    ${pwJiraNonAssegnabiliHtml(nonAssegnabili, 'pw-jira-aggiungi-spazio', '➕ Aggiungi come «Space User» e ricontrolla')}
    ${extraFieldsRecapHtml}
    ${weightRecapHtml}
    <div>${rows}</div>
    ${skippedHtml}
    ${wouldCreate === 0 ? '<div class="text-[11px] text-slate-500 mt-2">Nessun sottotask da creare: torna indietro per modificare la selezione o i campi.</div>' : ''}
    <div class="flex justify-end gap-2 mt-4">
      ${pwJiraBackButtonHtml()}
      <button onclick="closeModal()" class="px-3 py-1.5 text-sm border border-slate-300 rounded">Annulla</button>
      <button id="pw-jira-confirm-create" class="px-3 py-1.5 text-sm bg-teal-600 text-white rounded hover:bg-teal-700 disabled:opacity-50" ${(wouldCreate === 0 || !sbCanWrite()) ? 'disabled' : ''}>Crea ${wouldCreate} sottotask</button>
    </div>
  </div></div>`;

  if (wouldCreate > 0) {
    document.getElementById('pw-jira-confirm-create').onclick = () => pwJiraSubtaskConfirmCreate(cIdx, commessaNome, items, extraFields, results, skippedComuni, fields);
  }
  const btnSpazio = document.getElementById('pw-jira-aggiungi-spazio');
  if (btnSpazio) btnSpazio.onclick = async () => {
    const esito = await pwJiraAggiungiSpazio(nonAssegnabili, commessaNome, () => {
      root.querySelector('.modal-backdrop > div').innerHTML = '<div class="text-sm text-slate-600">⏳ Aggiunta agli spazi Jira in corso…</div>';
    });
    if (esito) pwJiraSubtaskPreview(cIdx, commessaNome, items, skippedComuni, extraFields, fields, esito.html);
  };
}

/* ----- Step 3: creazione reale + riepilogo -----
   previewResults: i risultati dryRun dello Step 2 (stesso ordine di items),
   usati SOLO come fallback se la chiamata reale fallisce nel suo insieme
   (vedi catch sotto) — non per la marcatura badge del percorso normale, che
   usa sempre i risultati reali.
   avviso: { html, testo } dell'aggiunta agli spazi Jira che ha portato a questo
   tentativo (v18.245.0), mostrato nel riepilogo. */
async function pwJiraSubtaskConfirmCreate(cIdx, commessaNome, items, extraFields, previewResults, skippedComuni, fields, avviso) {
  if (!sbGuardWrite()) return;
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="modal-backdrop"><div class="bg-white rounded-lg shadow-xl w-full max-w-md mx-4 p-5">
    <div id="pw-jira-create-progress" class="text-sm text-slate-600">⏳ Creazione sottotask su Jira in corso…</div>
    <div class="text-[11px] text-slate-400 mt-1">Non chiudere la pagina: i sottotask si creano a blocchi.</div>
  </div></div>`;

  let results;
  try {
    results = await pwJiraCreateSubtasks(items, false, extraFields, (fatti, tot, nota) => {
      const el = document.getElementById('pw-jira-create-progress');
      if (el) el.textContent = '⏳ ' + (nota || ('Creazione sottotask su Jira in corso… ' + fatti + '/' + tot));
    });
  } catch (e) {
    // La chiamata alla Edge Function è fallita nel suo insieme (es. eccezione
    // non gestita lato server risolvendo l'assignee di un operatore non
    // presente su Jira) PRIMA di restituire risultati per-item: senza questo
    // fallback l'errore restava visibile solo nel popup di riepilogo, che
    // sparisce dopo la chiusura, e la griglia non mostrava alcuna traccia del
    // fallimento.
    // Marchiamo come 'error' tutti gli item tranne quelli che nell'anteprima
    // (dryRun, Step 2 — vedi pwJiraSubtaskApplyResultsToBadges, ora marca
    // anche gli 'error' di anteprima) risultavano già 'already_exists' (badge
    // corretto, sottotask realmente presente su Jira) o già 'error' (badge
    // già presente con il messaggio specifico di quell'item, più utile del
    // messaggio generico di fallimento dell'intero batch che avremmo qui).
    const msg = e.message || String(e);
    const toMark = items.filter((_, i) => !(previewResults && previewResults[i] && (previewResults[i].status === 'already_exists' || previewResults[i].status === 'error')));
    pwJiraSubtaskApplyResultsToBadges(cIdx, toMark, toMark.map(() => ({ status: 'error', message: msg })), true);
    // "Riprova" rifà l'anteprima (dryRun): i sottotask eventualmente creati
    // prima dell'errore risultano "già esistenti" e non vengono duplicati.
    pwJiraFlowResultScreen(commessaNome,
      (avviso ? avviso.html : '') + `<div class="text-red-600">Errore durante la creazione: ${esc(msg)}</div>`,
      () => pwJiraSubtaskPreview(cIdx, commessaNome, items, skippedComuni, extraFields, fields), 'Riprova');
    return;
  }

  await pwJiraSubtaskApplyResultsToBadges(cIdx, items, results, true);
  results.forEach((r, i) => {
    if (items[i] && (r.status === 'created' || r.status === 'already_exists')) items[i]._done = true;
  });

  const created = results.filter(r => r.status === 'created');
  const already = results.filter(r => r.status === 'already_exists');
  const errors = results.filter(r => r.status === 'error');

  // Dalla v18.241.0 la Edge Function porta ogni sottotask creato in TO DO;
  // "transizione" c'è solo per quelli rimasti nello stato iniziale (CREATED).
  const nonTodo = created.filter(r => r.transizione);
  let msg = `Sottotask creati: ${created.length}`;
  if (nonTodo.length) {
    msg += `\nRimasti in CREATED (non spostati in TO DO): ${nonTodo.length} — ` + nonTodo.slice(0, 5).map(r => r.key).join(', ') + (nonTodo.length > 5 ? '…' : '');
    msg += `\nMotivo: ${nonTodo[0].transizione}`;
  }
  if (already.length) msg += `\nGià esistenti (non ricreati): ${already.length}`;
  if (_pwJiraWeightRecalc) msg += pwJiraWeightResultText(_pwJiraWeightInfo);
  if (!errors.length) { showAlertModal((avviso ? avviso.testo + '\n\n' : '') + msg); return; }

  // Con errori il flusso resta aperto: "← Indietro" torna ai dati da
  // correggere, "Riprova" rifà l'anteprima (i sottotask appena creati
  // risultano "già esistenti", quindi si ritentano solo quelli falliti).
  const errorRows = results.map((r, i) => ({ r, item: items[i] || {} })).filter(x => x.r.status === 'error').map(({ r, item }) =>
    `<div class="border-b border-slate-100 py-1.5">
      <div class="truncate">${esc(pwJiraGruppoLabel(item._comune || '', item._attivita))} — ${esc(item._operatore || r.operatorEmail || '')} · ${esc(item._giorno != null ? pwJsubGiornoLabel(pwAnno, pwWeek, item._giorno) : '')} <span class="text-[11px] text-slate-400">(${esc(r.taskKey || '')})</span></div>
      <div class="text-[11px] text-red-700 break-words">${esc(r.message || 'Errore sconosciuto')}</div>
    </div>`).join('');
  const nonAssegnabili = pwJiraNonAssegnabili(items, results);
  pwJiraFlowResultScreen(commessaNome,
    (avviso ? avviso.html : '') +
    `<div class="text-slate-700 mb-2 whitespace-pre-line">${esc(msg)}</div>
     ${pwJiraNonAssegnabiliHtml(nonAssegnabili, 'pw-jira-aggiungi-spazio-crea', '➕ Aggiungi come «Space User» e riprova la creazione')}
     <div class="text-red-700 font-medium mb-1">Errori: ${errors.length}</div>
     <div>${errorRows}</div>`,
    () => pwJiraSubtaskPreview(cIdx, commessaNome, items, skippedComuni, extraFields, fields), 'Riprova i falliti');
  // Dopo l'aggiunta si ricrea subito (senza ripassare dall'anteprima, già vista per
  // questi sottotask) tutto ciò che non è stato ancora creato. Se nessuno è diventato
  // assegnabile, resta l'esito con «Riprova i falliti».
  const btnSpazio = document.getElementById('pw-jira-aggiungi-spazio-crea');
  if (btnSpazio) btnSpazio.onclick = async () => {
    const esito = await pwJiraAggiungiSpazio(nonAssegnabili, commessaNome, () => {
      root.innerHTML = '<div class="modal-backdrop"><div class="bg-white rounded-lg shadow-xl w-full max-w-md mx-4 p-5"><div class="text-sm text-slate-600">⏳ Aggiunta agli spazi Jira in corso…</div></div></div>';
    });
    if (!esito) return;
    if (!esito.ok) {
      pwJiraFlowResultScreen(commessaNome, esito.html + '<div class="text-slate-700">Nessuno è diventato assegnabile: i sottotask non sono stati ritentati.</div>',
        () => pwJiraSubtaskPreview(cIdx, commessaNome, items, skippedComuni, extraFields, fields), 'Riprova i falliti');
      return;
    }
    pwJiraSubtaskConfirmCreate(cIdx, commessaNome, items.filter(it => !it._done), extraFields, null, skippedComuni, fields, esito);
  };
}
