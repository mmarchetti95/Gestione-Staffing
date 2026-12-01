/* ===================== ASSISTENTE AI (widget flottante) ===================== */
// Widget di domande e risposte in sola lettura sui dati dell'app (operatori,
// pipeline, pianificazione, ferie, produzione). Nessuna scrittura: la Edge
// Function 'ai-assistant' interroga staffing_state/controllo_produzione con
// il JWT dell'utente (stesse RLS del browser) e usa il provider LLM/modello
// scelti dall'admin nel modal "Gestione Assistente AI" (Edge Function
// 'ai-assistant-config'). Storico conversazione tenuto solo in memoria,
// azzerato al reload — nessun nuovo dominio di sync. Dalla v18.333.0 la
// domanda va in streaming (aiChiediStream): il testo compare mentre arriva.

let _aiHistory = [];
let _aiPanelOpen = false;

function aiApplyWidgetVisibility() {
  const btn = document.getElementById('ai-assistant-btn');
  if (!btn) return;
  btn.style.display = (sbRole() === 'guest') ? 'none' : 'flex';
}

function aiToggleWidget() {
  const panel = document.getElementById('ai-assistant-panel');
  if (!panel) return;
  _aiPanelOpen = !_aiPanelOpen;
  panel.style.display = _aiPanelOpen ? 'flex' : 'none';
  if (_aiPanelOpen) {
    if (_aiWidgetMode !== 'chat') aiWidgetBackToChat();
    aiCheckStatus();
  }
}

async function aiCheckStatus() {
  const banner = document.getElementById('ai-assistant-disabled-banner');
  const inputRow = document.getElementById('ai-assistant-input-row');
  try {
    const { data, error } = await _sbClient.functions.invoke('ai-assistant', { body: { action: 'status' } });
    if (error) throw new Error(await _cpEdgeErr(error, 'ai-assistant'));
    const enabled = !!(data && data.enabled);
    if (banner) banner.style.display = enabled ? 'none' : 'block';
    if (inputRow) inputRow.style.display = enabled ? 'flex' : 'none';
  } catch (e) {
    if (banner) { banner.textContent = 'Errore nel contattare l\'assistente: ' + e.message; banner.style.display = 'block'; }
    if (inputRow) inputRow.style.display = 'none';
  }
}

// Markdown minimale usato dalle risposte dell'assistente (grassetto **testo** ed
// elenchi puntati "* "/"- ") -> HTML. Esegue sempre prima esc() sul testo grezzo:
// i tag <strong>/<ul>/<li>/<div> inseriti dopo sono letterali nostri, mai
// interpretati a partire dal testo del modello (nessun rischio di injection).
function aiFormatMarkdown(rawText) {
  const lines = esc(rawText).split('\n');
  const htmlParts = [];
  let listBuffer = [];
  function flushList() {
    if (!listBuffer.length) return;
    htmlParts.push('<ul style="margin:4px 0 4px 18px;padding:0;">' + listBuffer.map(li => '<li>' + li + '</li>').join('') + '</ul>');
    listBuffer = [];
  }
  lines.forEach(line => {
    const bulletMatch = line.match(/^\s*[*-]\s+(.*)$/);
    if (bulletMatch) {
      listBuffer.push(bulletMatch[1]);
      return;
    }
    flushList();
    htmlParts.push(line.trim() === '' ? '<div style="height:6px;"></div>' : '<div>' + line + '</div>');
  });
  flushList();
  return htmlParts.join('').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

function aiAppendMessage(role, text) {
  const box = document.getElementById('ai-assistant-messages');
  if (!box) return null;
  const isUser = role === 'user';
  const bubble = document.createElement('div');
  bubble.style.cssText = 'max-width:88%;padding:8px 10px;border-radius:10px;line-height:1.45;' +
    (isUser ? 'align-self:flex-end;background:var(--accent);color:white;white-space:pre-wrap;' : 'align-self:flex-start;background:#f1f5f9;color:#334155;');
  bubble.innerHTML = isUser ? esc(text) : aiFormatMarkdown(text);
  box.appendChild(bubble);
  box.scrollTop = box.scrollHeight;
  return bubble;
}

// Bollicina "sta scrivendo…" mostrata mentre si attende la risposta della Edge
// Function — senza questo l'utente non ha alcun segnale che la domanda è stata
// inviata. Con lo streaming (v18.332.0) mostra anche cosa sta facendo l'assistente
// («Cerco Marinelli nella Griglia…»), testo che arriva dagli eventi 'stato'.
function aiShowTyping(stato) {
  const box = document.getElementById('ai-assistant-messages');
  if (!box) return;
  let bubble = document.getElementById('ai-typing-indicator');
  if (!bubble) {
    bubble = document.createElement('div');
    bubble.id = 'ai-typing-indicator';
    bubble.style.cssText = 'align-self:flex-start;background:#f1f5f9;padding:9px 12px;border-radius:10px;display:flex;align-items:center;gap:8px;max-width:88%;';
    bubble.innerHTML = '<span class="ai-typing-dots"><span></span><span></span><span></span></span><span class="ai-typing-stato" style="font-size:11px;color:#64748b;"></span>';
    box.appendChild(bubble);
  }
  const st = bubble.querySelector('.ai-typing-stato');
  if (st && stato !== undefined) st.textContent = stato || '';
  box.scrollTop = box.scrollHeight;
}

function aiHideTyping() {
  const el = document.getElementById('ai-typing-indicator');
  if (el) el.remove();
}

/* Domanda alla Edge Function in streaming (text/event-stream, un evento
   "data: {json}" per blocco: stato / testo / reset / fine / errore — vedi
   supabase/functions/ai-assistant). fetch diretto perché functions.invoke
   aspetta la risposta intera. Gli errori prima dello stream (assistente
   disattivato, chiave mancante) arrivano come JSON { error }. */
async function aiChiediStream(body, onEvento) {
  const { data: { session } } = await _sbClient.auth.getSession();
  const token = session && session.access_token;
  if (!token) throw new Error('Sessione scaduta: ricarica la pagina e rientra.');
  const res = await fetch(SB_URL + '/functions/v1/ai-assistant', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, apikey: SB_ANON_KEY },
    body: JSON.stringify(Object.assign({}, body, { stream: true })),
  });
  const tipo = res.headers.get('content-type') || '';
  if (!tipo.includes('text/event-stream')) {
    let data = null;
    try { data = await res.json(); } catch (_) { /* corpo non JSON */ }
    if (data && data.error) throw new Error(data.error);
    if (!res.ok || !data) throw new Error('HTTP ' + res.status);
    return { answer: data.answer || '', modello_usato: data.modello_usato || null, riserva: !!data.riserva };
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let risposta = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const blocco = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const dati = blocco.split('\n').filter(r => r.startsWith('data:')).map(r => r.slice(5).trim()).join('');
      if (!dati) continue;
      let ev;
      try { ev = JSON.parse(dati); } catch (_) { continue; }
      if (ev.t === 'errore') throw new Error(ev.errore || 'errore');
      if (ev.t === 'fine') risposta = { answer: ev.answer || '', modello_usato: ev.modello_usato || null, riserva: !!ev.riserva };
      onEvento(ev);
    }
  }
  if (risposta === null) throw new Error('Risposta interrotta: riprova.');
  return risposta;
}

async function aiSendQuestion() {
  const input = document.getElementById('ai-assistant-input');
  const btn = document.getElementById('ai-assistant-send-btn');
  if (!input) return;
  const question = input.value.trim();
  if (!question) return;
  input.value = '';
  aiAppendMessage('user', question);
  const storia = _aiHistory.slice(-12);
  _aiHistory.push({ role: 'user', content: question });
  if (btn) { btn.disabled = true; btn.textContent = '…'; }
  aiShowTyping('');
  // Bolla della risposta creata al primo pezzo di testo, ridisegnata al più una
  // volta per frame (il Markdown va riformattato sul testo intero).
  let bolla = null;
  let testo = '';
  let ridisegno = 0;
  const disegna = () => {
    ridisegno = 0;
    if (!bolla) return;
    const box = document.getElementById('ai-assistant-messages');
    const inFondo = box && box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    bolla.innerHTML = aiFormatMarkdown(testo);
    if (box && inFondo) box.scrollTop = box.scrollHeight;
  };
  try {
    const esito = await aiChiediStream({
      action: 'ask',
      question,
      // settimana aperta in Griglia: "oggi" e la settimana corrente li calcola il server
      anno: typeof pwAnno !== 'undefined' ? pwAnno : new Date().getFullYear(),
      settimana: typeof pwWeek !== 'undefined' ? pwWeek : 1,
      history: storia,
    }, ev => {
      if (ev.t === 'stato') {
        if (!bolla) aiShowTyping(ev.testo);
      } else if (ev.t === 'testo') {
        testo += ev.d || '';
        if (!bolla) { aiHideTyping(); bolla = aiAppendMessage('assistant', ''); }
        if (!ridisegno) ridisegno = requestAnimationFrame(disegna);
      } else if (ev.t === 'reset') {
        // era un preambolo prima di una lettura di dati: si torna alla bolla di attesa
        if (ridisegno) { cancelAnimationFrame(ridisegno); ridisegno = 0; }
        testo = '';
        if (bolla) { bolla.remove(); bolla = null; }
        aiShowTyping('');
      }
    });
    if (ridisegno) { cancelAnimationFrame(ridisegno); ridisegno = 0; }
    aiHideTyping();
    const finale = (esito.answer || '').trim() || 'Nessuna risposta.';
    if (bolla) bolla.innerHTML = aiFormatMarkdown(finale);
    else bolla = aiAppendMessage('assistant', finale);
    // chi ha risposto, solo se non è il primo modello configurato (riserva o openrouter/free)
    if (bolla && esito.modello_usato) {
      const nota = document.createElement('div');
      nota.style.cssText = 'margin-top:5px;font-size:10px;color:#94a3b8;';
      nota.textContent = (esito.riserva ? '↪ ha risposto la riserva ' : 'modello: ') + esito.modello_usato;
      bolla.appendChild(nota);
    }
    _aiHistory.push({ role: 'assistant', content: finale });
    _aiHistory = _aiHistory.slice(-12);
    aiLogHistory(question, finale);
  } catch (e) {
    if (ridisegno) { cancelAnimationFrame(ridisegno); ridisegno = 0; }
    aiHideTyping();
    if (bolla) bolla.remove();
    aiAppendMessage('assistant', 'Errore: ' + e.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Invia'; }
  }
}

// Storico persistente domanda/risposta (tabella ai_assistant_history, insert-only
// per l'utente stesso, lettura solo admin via RLS) — a differenza di _aiHistory
// (contesto conversazionale in memoria, azzerato al reload) questo non torna mai
// indietro al client: serve solo alla vista admin "Storico Assistente AI".
// Fire-and-forget: un fallimento qui non deve mai rompere la chat.
async function aiLogHistory(question, answer) {
  if (!_sbClient || !_sbUser) return;
  try {
    await _sbClient.from('ai_assistant_history').insert({
      user_email: _sbUser.email,
      question,
      answer
    });
  } catch (e) {
    console.warn('AI history log error:', e);
  }
}

/* ----- Storico personale nel widget (🕘, tutti gli utenti non-guest) -----
   Legge solo le proprie righe (RLS read_ai_history_own: user_email = proprio
   JWT). Riapre una domanda passata come due bubble di sola lettura dentro lo
   stesso contenitore #ai-assistant-messages: la chat live viene salvata in
   _aiWidgetChatSnapshot e ripristinata tornando indietro, così non si perde
   nulla della conversazione in corso. */

let _aiWidgetMode = 'chat'; // 'chat' | 'historyList' | 'historyEntry'
let _aiWidgetChatSnapshot = null;
let _aiMyHistoryRows = [];

function aiWidgetToggleHistory() {
  if (_aiWidgetMode === 'chat') {
    aiWidgetShowHistoryList();
  } else {
    aiWidgetBackToChat();
  }
}

async function aiWidgetShowHistoryList() {
  const box = document.getElementById('ai-assistant-messages');
  const inputRow = document.getElementById('ai-assistant-input-row');
  if (!box || !_sbUser) return;
  if (_aiWidgetMode === 'chat') _aiWidgetChatSnapshot = box.innerHTML;
  _aiWidgetMode = 'historyList';
  if (inputRow) inputRow.style.display = 'none';
  box.innerHTML = '<div style="text-align:center;color:#94a3b8;font-size:11.5px;padding:10px;">Caricamento storico…</div>';
  try {
    const { data, error } = await _sbClient
      .from('ai_assistant_history')
      .select('*')
      .eq('user_email', _sbUser.email)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) throw error;
    _aiMyHistoryRows = data || [];
    aiWidgetRenderHistoryList();
  } catch (e) {
    box.innerHTML = '<div style="text-align:center;color:#ef4444;font-size:11.5px;padding:10px;">Errore: ' + esc(e.message) + '</div>';
  }
}

function aiWidgetRenderHistoryList() {
  const box = document.getElementById('ai-assistant-messages');
  if (!box) return;
  const header = '<div style="display:flex;align-items:center;justify-content:space-between;padding:2px 2px 8px;border-bottom:1px solid #f1f5f9;margin-bottom:6px;">' +
    '<div style="font-weight:600;font-size:11.5px;color:#475569;">🕘 Le tue domande</div>' +
    '<button onclick="aiWidgetBackToChat()" style="background:none;border:none;color:var(--accent);font-size:11px;cursor:pointer;">← Torna alla chat</button>' +
    '</div>';
  if (!_aiMyHistoryRows.length) {
    box.innerHTML = header + '<div style="text-align:center;color:#94a3b8;font-size:11.5px;padding:14px 6px;">Nessuna domanda registrata.</div>';
    return;
  }
  const items = _aiMyHistoryRows.map((row, idx) => {
    const dt = new Date(row.created_at);
    const dateStr = dt.toLocaleDateString('it-IT') + ' ' + dt.toLocaleTimeString('it-IT', {hour:'2-digit', minute:'2-digit'});
    return '<div onclick="aiWidgetOpenHistoryEntry(' + idx + ')" style="cursor:pointer;padding:8px 9px;border-radius:8px;background:#f8fafc;border:1px solid #f1f5f9;">' +
      '<div style="font-size:10px;color:#94a3b8;margin-bottom:2px;">' + esc(dateStr) + '</div>' +
      '<div style="font-size:12px;color:#334155;">' + esc(aiHistoryTruncate(row.question || '', 90)) + '</div>' +
      '</div>';
  }).join('');
  box.innerHTML = header + '<div style="display:flex;flex-direction:column;gap:6px;">' + items + '</div>';
}

function aiWidgetOpenHistoryEntry(idx) {
  const box = document.getElementById('ai-assistant-messages');
  const row = _aiMyHistoryRows[idx];
  if (!box || !row) return;
  _aiWidgetMode = 'historyEntry';
  const dt = new Date(row.created_at);
  const dateStr = dt.toLocaleDateString('it-IT') + ' ' + dt.toLocaleTimeString('it-IT', {hour:'2-digit', minute:'2-digit'});
  box.innerHTML = '<div style="display:flex;align-items:center;justify-content:space-between;padding:2px 2px 8px;border-bottom:1px solid #f1f5f9;margin-bottom:8px;">' +
    '<div style="font-size:10.5px;color:#94a3b8;">🕘 ' + esc(dateStr) + ' · sola lettura</div>' +
    '<button onclick="aiWidgetShowHistoryList()" style="background:none;border:none;color:var(--accent);font-size:11px;cursor:pointer;">← Elenco</button>' +
    '</div>';
  const userBubble = document.createElement('div');
  userBubble.style.cssText = 'max-width:88%;padding:8px 10px;border-radius:10px;line-height:1.45;align-self:flex-end;background:var(--accent);color:white;white-space:pre-wrap;';
  userBubble.innerHTML = esc(row.question || '');
  const assistantBubble = document.createElement('div');
  assistantBubble.style.cssText = 'max-width:88%;padding:8px 10px;border-radius:10px;line-height:1.45;align-self:flex-start;background:#f1f5f9;color:#334155;';
  assistantBubble.innerHTML = aiFormatMarkdown(row.answer || '');
  box.appendChild(userBubble);
  box.appendChild(assistantBubble);
}

function aiWidgetBackToChat() {
  const box = document.getElementById('ai-assistant-messages');
  if (box && _aiWidgetChatSnapshot !== null) box.innerHTML = _aiWidgetChatSnapshot;
  _aiWidgetMode = 'chat';
  _aiWidgetChatSnapshot = null;
  aiCheckStatus();
}

/* ----- Modal admin "Gestione Assistente AI" ----- */

const AI_PROVIDER_DEFAULT_MODEL = {
  gemini: 'gemini-2.5-flash',
  groq: 'llama-3.3-70b-versatile',
  openrouter: 'openrouter/free',
  anthropic: 'claude-haiku-5-5',
};
const AI_PROVIDER_NOME = { gemini: 'Gemini', groq: 'Groq', openrouter: 'OpenRouter', anthropic: 'Anthropic' };

/* Suggerimenti nel campo Modello (datalist): si può sempre scrivere un altro nome.
   Per OpenRouter l'elenco vero arriva dal vivo dal selettore sotto il campo. */
const AI_PROVIDER_MODELLI = {
  gemini: ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro'],
  groq: ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'qwen/qwen3-32b'],
  openrouter: ['openrouter/free'],
  anthropic: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-4-5-20251001'],
};

const AI_PROVIDER_NOTA = {
  gemini: 'Chiave su <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio</a>. Con il piano gratuito Google può usare i dati inviati per migliorare i suoi prodotti; con la fatturazione attiva no.',
  groq: 'Chiave su <a href="https://console.groq.com/keys" target="_blank" rel="noopener">console.groq.com</a>. Piano gratuito con limiti di token al minuto: con l\'Auto-pianifica si raggiungono facilmente.',
  openrouter: 'Chiave su <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">openrouter.ai/keys</a>. Modelli <b>:free</b>: 20 richieste/min e 50/giorno senza crediti, 1.000/giorno dopo aver caricato almeno 10 $ una volta. Chi fornisce i modelli gratuiti può usare i dati inviati (impostazioni privacy di OpenRouter).',
  anthropic: 'Chiave su <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com</a>. A pagamento; i dati inviati via API non sono usati per l\'addestramento.',
};

let _aiCfg = { providers_with_key: [], provider_models: {}, provider: 'gemini' };

async function aiConfigCall(action, extra) {
  const { data, error } = await _sbClient.functions.invoke('ai-assistant-config', { body: { action, ...extra } });
  if (error) throw new Error(await _cpEdgeErr(error, 'ai-assistant-config'));
  if (data && data.error) throw new Error(data.error);
  return data;
}

function aiConfigMsg(errText, okText) {
  const errEl = document.getElementById('ai-config-error');
  const okEl = document.getElementById('ai-config-success');
  if (errText) { errEl.textContent = errText; errEl.style.display = 'block'; } else { errEl.style.display = 'none'; }
  if (okText) { okEl.textContent = okText; okEl.style.display = 'block'; } else { okEl.style.display = 'none'; }
}

/* Stato chiavi (una per provider) accanto al menu, e il suffisso "✓ chiave" nelle voci */
function aiConfigRenderChiavi() {
  const sel = document.getElementById('ai-config-provider');
  const provider = sel.value;
  const conChiave = new Set(_aiCfg.providers_with_key || []);
  Array.from(sel.options).forEach(o => {
    if (!o.dataset.base) o.dataset.base = o.textContent;
    o.textContent = o.dataset.base + (conChiave.has(o.value) ? '  ·  ✓ chiave' : '');
  });
  document.getElementById('ai-config-keys').innerHTML = Object.keys(AI_PROVIDER_NOME).map(k =>
    '<span class="aic-key' + (conChiave.has(k) ? ' ok' : '') + (k === provider ? ' sel' : '') + '">' +
    esc(AI_PROVIDER_NOME[k]) + ' ' + (conChiave.has(k) ? '✓' : '—') + '</span>').join('');
  document.getElementById('ai-config-provider-note').innerHTML = AI_PROVIDER_NOTA[provider] || '';
  document.getElementById('ai-config-apikey-status').textContent = conChiave.has(provider)
    ? '✓ Chiave ' + AI_PROVIDER_NOME[provider] + ' configurata (lascia vuoto per non modificarla)'
    : 'Nessuna chiave per ' + AI_PROVIDER_NOME[provider] + ': inseriscila per usare questo provider';
  document.getElementById('ai-config-apikey').placeholder = conChiave.has(provider) ? 'Lascia vuoto per non modificare' : 'Incolla la chiave ' + AI_PROVIDER_NOME[provider];
}

function aiConfigRenderSuggerimenti(provider) {
  const dl = document.getElementById('ai-config-model-list');
  const voci = new Set(AI_PROVIDER_MODELLI[provider] || []);
  if (_aiCfg.provider_models[provider]) voci.add(_aiCfg.provider_models[provider]);
  dl.innerHTML = Array.from(voci).map(m => '<option value="' + esc(m) + '"></option>').join('');
  const or = document.getElementById('ai-config-or');
  or.style.display = provider === 'openrouter' ? 'block' : 'none';
  if (provider === 'openrouter') aiConfigOrCarica(false);
}

/* Cambio provider: il modello torna all'ultimo scelto per quel provider (o al default) */
function aiConfigProviderChanged() {
  const provider = document.getElementById('ai-config-provider').value;
  document.getElementById('ai-config-model').value = _aiCfg.provider_models[provider] || AI_PROVIDER_DEFAULT_MODEL[provider] || '';
  document.getElementById('ai-config-apikey').value = '';
  aiConfigRenderChiavi();
  aiConfigRenderSuggerimenti(provider);
}

async function aiConfigPopulate() {
  const data = await aiConfigCall('get');
  _aiCfg = {
    providers_with_key: data.providers_with_key || (data.has_api_key ? [data.provider] : []),
    provider_models: data.provider_models || {},
    provider: data.provider || 'gemini'
  };
  document.getElementById('ai-config-enabled').checked = !!data.enabled;
  document.getElementById('ai-config-provider').value = _aiCfg.provider;
  document.getElementById('ai-config-model').value = data.model || AI_PROVIDER_DEFAULT_MODEL[_aiCfg.provider] || '';
  document.getElementById('ai-config-instructions').value = data.custom_instructions || '';
  aiConfigRenderChiavi();
  aiConfigRenderSuggerimenti(_aiCfg.provider);
}

async function aiConfigOpen() {
  document.getElementById('ai-config-modal').style.display = 'flex';
  aiConfigMsg(null, null);
  document.getElementById('ai-config-apikey').value = '';
  try {
    await aiConfigPopulate();
  } catch (e) {
    aiConfigMsg('Errore caricamento configurazione: ' + e.message, null);
  }
}

function aiConfigClose() {
  document.getElementById('ai-config-modal').style.display = 'none';
}

async function aiConfigSave() {
  const btn = document.getElementById('ai-config-save-btn');
  const enabled = document.getElementById('ai-config-enabled').checked;
  const provider = document.getElementById('ai-config-provider').value;
  const model = document.getElementById('ai-config-model').value.trim();
  const customInstructions = document.getElementById('ai-config-instructions').value.trim();
  const apiKey = document.getElementById('ai-config-apikey').value;
  if (!model) { aiConfigMsg('Il modello non può essere vuoto.', null); return; }
  const nModelli = aiConfigModelli().length;
  if (nModelli > 1 && provider !== 'openrouter') { aiConfigMsg('I modelli di riserva (separati da virgola) funzionano solo con OpenRouter: con ' + AI_PROVIDER_NOME[provider] + ' indica un solo modello.', null); return; }
  if (nModelli > 1 + AI_OR_MAX_RISERVE) { aiConfigMsg('Al massimo ' + AI_OR_MAX_RISERVE + ' modelli di riserva oltre al principale.', null); return; }
  if (enabled && !apiKey.trim() && !(_aiCfg.providers_with_key || []).includes(provider)) {
    const ok = await showConfirmAsync('Non c\'è una chiave per ' + AI_PROVIDER_NOME[provider] + ': l\'assistente resterà attivo ma non potrà rispondere finché non la inserisci. Salvare comunque?', 'Salva comunque');
    if (!ok) return;
  }
  btn.disabled = true; btn.textContent = 'Salvataggio…';
  try {
    const body = { enabled, provider, model, custom_instructions: customInstructions };
    if (apiKey.trim()) body.api_key = apiKey;
    await aiConfigCall('set', body);
    document.getElementById('ai-config-apikey').value = '';
    await aiConfigPopulate();
    if (typeof _apc !== 'undefined') _apc.stato = null; // la chat dell'Auto-pianifica rilegge lo stato
    aiConfigMsg(null, '✓ Configurazione salvata: ' + AI_PROVIDER_NOME[provider] + ' · ' + model.split(',').map(s => s.trim()).filter(Boolean).join(' → '));
  } catch (e) {
    aiConfigMsg('Errore salvataggio: ' + e.message, null);
  } finally {
    btn.disabled = false; btn.textContent = 'Salva';
  }
}

async function aiConfigRevokeKey() {
  const provider = document.getElementById('ai-config-provider').value;
  if (!(_aiCfg.providers_with_key || []).includes(provider)) { aiConfigMsg('Non c\'è una chiave ' + AI_PROVIDER_NOME[provider] + ' da revocare.', null); return; }
  const attivo = provider === _aiCfg.provider;
  const conferma = await showConfirmAsync('Revocare la API key di ' + AI_PROVIDER_NOME[provider] + '?' +
    (attivo ? ' È il provider in uso: l\'assistente smetterà di funzionare finché non ne verrà impostata una nuova o non si sceglierà un altro provider.' : ''), 'Revoca chiave');
  if (!conferma) return;
  try {
    const enabled = document.getElementById('ai-config-enabled').checked;
    const model = document.getElementById('ai-config-model').value.trim() || AI_PROVIDER_DEFAULT_MODEL[provider];
    const customInstructions = document.getElementById('ai-config-instructions').value.trim();
    await aiConfigCall('set', { enabled, provider, model, custom_instructions: customInstructions, revoke_api_key: true });
    await aiConfigPopulate();
    aiConfigMsg(null, '✓ Chiave ' + AI_PROVIDER_NOME[provider] + ' revocata.');
  } catch (e) {
    aiConfigMsg('Errore revoca chiave: ' + e.message, null);
  }
}

/* ----- Selettore modelli OpenRouter -----
   Il catalogo è pubblico (https://openrouter.ai/api/v1/models, CORS aperto, senza chiave)
   e cambia spesso, soprattutto i gratuiti: si legge dal vivo invece di tenerne una copia.
   Solo modelli che supportano gli strumenti, perché entrambi gli assistenti li usano. */
let _aiOrModelli = null;
let _aiOrCaricamento = null;

async function aiConfigOrCarica(forza) {
  const lista = document.getElementById('ai-config-or-lista');
  if (_aiOrModelli && !forza) { aiConfigOrRender(); return; }
  if (_aiOrCaricamento) return _aiOrCaricamento;
  lista.innerHTML = '<div class="aic-or-vuoto">Carico il catalogo di OpenRouter…</div>';
  _aiOrCaricamento = (async () => {
    try {
      const res = await fetch('https://openrouter.ai/api/v1/models', { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      _aiOrModelli = (data.data || [])
        .filter(m => (m.supported_parameters || []).includes('tools'))
        .map(m => {
          const pin = Number((m.pricing || {}).prompt) || 0;
          const pout = Number((m.pricing || {}).completion) || 0;
          return { id: m.id, nome: m.name || m.id, ctx: m.context_length || 0, gratis: pin === 0 && pout === 0, pin, pout };
        })
        .sort((a, b) => (a.id === 'openrouter/free' ? -1 : b.id === 'openrouter/free' ? 1 : 0) ||
          (b.gratis - a.gratis) || a.nome.localeCompare(b.nome));
      aiConfigOrRender();
    } catch (e) {
      lista.innerHTML = '<div class="aic-or-vuoto">Catalogo non raggiungibile (' + esc(e.message || e) + '): scrivi il nome del modello a mano.</div>';
    } finally {
      _aiOrCaricamento = null;
    }
  })();
  return _aiOrCaricamento;
}

function _aiOrPrezzo(m) {
  if (m.gratis) return 'gratis';
  const perM = v => (v * 1e6).toFixed(v * 1e6 < 1 ? 2 : 1).replace('.', ',');
  return perM(m.pin) + ' / ' + perM(m.pout) + ' $';
}

/* Campo Modello = "principale, riserva, riserva" (v18.333.0). Le riserve valgono solo su
   OpenRouter: la Edge Function le manda come `models`, provate in ordine quando il
   modello prima è saturo, giù o in errore. Al massimo AI_OR_MAX_RISERVE (il limite di
   OpenRouter sull'elenco non è documentato con certezza; 3 modelli in tutto). */
const AI_OR_MAX_RISERVE = 2;

function aiConfigModelli() {
  const el = document.getElementById('ai-config-model');
  return [...new Set((el ? el.value : '').split(',').map(s => s.trim()).filter(Boolean))];
}
function aiConfigModelliScrivi(lista) {
  document.getElementById('ai-config-model').value = lista.join(', ');
  aiConfigOrRender();
}

function aiConfigOrRender() {
  const lista = document.getElementById('ai-config-or-lista');
  if (!lista || !_aiOrModelli) return;
  const q = (document.getElementById('ai-config-or-cerca').value || '').trim().toLowerCase();
  const pagamento = document.getElementById('ai-config-or-pagamento').checked;
  const modelli = aiConfigModelli();
  const principale = modelli[0] || '';
  const riserve = modelli.slice(1);
  const piene = riserve.length >= AI_OR_MAX_RISERVE;
  aiConfigOrRenderOrdine(principale, riserve);
  // principale e riserve restano visibili anche se la ricerca o il filtro gratis li escluderebbero
  const voci = _aiOrModelli.filter(m => modelli.includes(m.id) ||
    ((pagamento || m.gratis) && (!q || m.id.toLowerCase().includes(q) || m.nome.toLowerCase().includes(q))));
  if (!voci.length) { lista.innerHTML = '<div class="aic-or-vuoto">Nessun modello' + (pagamento ? '' : ' gratuito') + ' con strumenti corrisponde alla ricerca.</div>'; return; }
  lista.innerHTML = voci.slice(0, 150).map(m => {
    const isPrinc = m.id === principale;
    const nRis = riserve.indexOf(m.id);
    const coda = isPrinc
      ? '<span class="aic-or-princ" title="Modello usato per primo">★ principale</span>'
      : '<label class="aic-or-ris-cb" title="' + (nRis >= 0 ? 'Riserva n. ' + (nRis + 1) + ': togli la spunta per toglierla' : (piene ? 'Al massimo ' + AI_OR_MAX_RISERVE + ' riserve' : 'Usalo se il principale (o la riserva prima) è saturo o in errore')) + '">' +
          '<input type="checkbox" data-model="' + esc(m.id) + '" onchange="aiConfigOrRiserva(this)"' + (nRis >= 0 ? ' checked' : '') + (nRis < 0 && (piene || !principale) ? ' disabled' : '') + '>' +
          '<span>' + (nRis >= 0 ? 'riserva ' + (nRis + 1) : 'riserva') + '</span></label>';
    return '<div class="aic-or-item' + (isPrinc ? ' sel' : nRis >= 0 ? ' ris' : '') + '" title="' + esc(m.id) + '">' +
      '<button type="button" class="aic-or-scegli" data-model="' + esc(m.id) + '" onclick="aiConfigOrScegli(this)">' +
        '<span class="n"><b>' + esc(m.id === 'openrouter/free' ? 'Scelta automatica fra i gratuiti' : m.nome) + '</b><small>' + esc(m.id) + (m.ctx ? ' · ' + Math.round(m.ctx / 1000) + 'k token' : '') + '</small></span>' +
        '<span class="aic-tag ' + (m.gratis ? 'free' : 'paid') + '" title="' + (m.gratis ? 'Nessun costo per token' : 'Costo per milione di token: ingresso / uscita') + '">' + esc(_aiOrPrezzo(m)) + '</span>' +
      '</button>' + coda +
    '</div>';
  }).join('') +
    (voci.length > 150 ? '<div class="aic-or-vuoto">… e altri ' + (voci.length - 150) + ': restringi la ricerca</div>' : '');
}

/* Riepilogo sotto l'elenco: ordine in cui OpenRouter prova i modelli, con gli avvisi */
function aiConfigOrRenderOrdine(principale, riserve) {
  const el = document.getElementById('ai-config-or-ordine');
  if (!el) return;
  if (!principale) { el.innerHTML = ''; return; }
  const info = id => (_aiOrModelli || []).find(m => m.id === id);
  const avvisi = [];
  const pIsFree = !info(principale) || info(principale).gratis;
  if (pIsFree && riserve.some(id => info(id) && !info(id).gratis)) avvisi.push('una riserva è a pagamento: se OpenRouter ci passa, la risposta si paga (e senza crediti fallisce)');
  if (riserve.length && /^openrouter\//.test(principale)) avvisi.push('il principale sceglie già a caso fra i gratuiti: meglio un modello preciso come principale');
  if (riserve.includes('openrouter/free')) avvisi.push('openrouter/free come riserva va bene come ultima spiaggia, ma può finire su un modello piccolo');
  el.innerHTML = '<b>Ordine:</b> ' + [principale].concat(riserve).map((id, i) => (i ? '→ ' : '') + esc(id)).join(' ') +
    (riserve.length ? '' : ' <span style="color:#94a3b8;">(nessuna riserva)</span>') +
    avvisi.map(a => '<div class="warn">⚠ ' + esc(a) + '</div>').join('');
}

/* Clic su un modello: diventa il principale; le riserve restano (tolto lui, se c'era) */
function aiConfigOrScegli(el) {
  const id = el && el.dataset.model;
  if (!id) return;
  const riserve = aiConfigModelli().slice(1).filter(m => m !== id);
  aiConfigModelliScrivi([id].concat(riserve).slice(0, 1 + AI_OR_MAX_RISERVE));
}

/* Casella «riserva»: aggiunge in coda (ordine = ordine delle spunte) o toglie */
function aiConfigOrRiserva(cb) {
  const id = cb && cb.dataset.model;
  const modelli = aiConfigModelli();
  if (!id || !modelli.length) return;
  let riserve = modelli.slice(1).filter(m => m !== id);
  if (cb.checked && riserve.length < AI_OR_MAX_RISERVE) riserve.push(id);
  aiConfigModelliScrivi([modelli[0]].concat(riserve));
}

/* ----- Modal admin "Storico Assistente AI" ----- */

let _aiHistoryRows = [];

async function aiHistoryShow() {
  document.getElementById('ai-history-modal').style.display = 'flex';
  await aiHistoryLoad();
}

function aiHistoryClose() {
  document.getElementById('ai-history-modal').style.display = 'none';
}

function aiHistoryTruncate(text, max) {
  if (!text) return '';
  return text.length > max ? text.slice(0, max) + '…' : text;
}

function aiHistoryRenderRows(rows) {
  const tbody = document.getElementById('ai-history-tbody');
  if (!tbody) return;
  if (!rows || rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" style="padding:20px;text-align:center;color:#94a3b8;">Nessuna domanda registrata.</td></tr>';
    return;
  }
  tbody.innerHTML = rows.map(row => {
    const dt = new Date(row.created_at);
    const dateStr = dt.toLocaleDateString('it-IT') + ' ' + dt.toLocaleTimeString('it-IT', {hour:'2-digit', minute:'2-digit'});
    const question = row.question || '';
    const answer = row.answer || '';
    return '<tr style="border-bottom:1px solid #f1f5f9;">' +
      '<td style="padding:7px 12px;white-space:nowrap;color:#64748b;vertical-align:top;">' + esc(dateStr) + '</td>' +
      '<td style="padding:7px 12px;color:#374151;vertical-align:top;">' + esc(row.user_email || '') + '</td>' +
      '<td style="padding:7px 12px;color:#0f172a;max-width:220px;vertical-align:top;" title="' + esc(question) + '">' + esc(aiHistoryTruncate(question, 140)) + '</td>' +
      '<td style="padding:7px 12px;color:#64748b;font-size:11px;max-width:280px;vertical-align:top;" title="' + esc(answer) + '">' + esc(aiHistoryTruncate(answer, 180)) + '</td>' +
      '</tr>';
  }).join('');
}

async function aiHistoryLoad() {
  const tbody = document.getElementById('ai-history-tbody');
  tbody.innerHTML = '<tr><td colspan="4" style="padding:20px;text-align:center;color:#94a3b8;">Caricamento…</td></tr>';
  const filterInput = document.getElementById('ai-history-filter');
  if (filterInput) filterInput.value = '';
  try {
    const { data, error } = await _sbClient
      .from('ai_assistant_history')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(500);
    if (error) throw error;
    _aiHistoryRows = data || [];
    aiHistoryRenderRows(_aiHistoryRows);
  } catch (e) {
    tbody.innerHTML = '<tr><td colspan="4" style="padding:20px;text-align:center;color:#ef4444;">Errore: ' + esc(e.message) + '</td></tr>';
  }
}

function aiHistoryFilter() {
  const input = document.getElementById('ai-history-filter');
  const term = (input ? input.value : '').trim().toLowerCase();
  if (!term) { aiHistoryRenderRows(_aiHistoryRows); return; }
  const filtered = _aiHistoryRows.filter(row =>
    (row.user_email || '').toLowerCase().includes(term) ||
    (row.question || '').toLowerCase().includes(term) ||
    (row.answer || '').toLowerCase().includes(term)
  );
  aiHistoryRenderRows(filtered);
}
