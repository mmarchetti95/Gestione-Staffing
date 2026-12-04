/* ===================== AMMINISTRAZIONE · UTENTI E ACCESSI ===================== */
/* Elenco degli utenti (Edge Function admin-users, service_role lato server) unito alle sessioni
   aperte (active_sessions): pallino verde = collegato ora. Clic su un utente = pannello a destra
   con accesso, ruolo (si sceglie e si salva con conferma, non più al cambio della tendina),
   pagine del guest, sessioni, ultime azioni dal registro ed eliminazione. Assorbe i vecchi
   «👥 Gestione utenti», «🟢 Sessioni attive» e l'editor delle pagine guest. */

const _admUt = {
  filtro: { q: '', ruolo: '', online: false },
  sel: null,            // id utente aperto nel pannello
  bozza: null,          // { ruolo, pagine } scelti nel pannello e non ancora salvati
  nuovo: false,
  creato: null,         // { email, password } dell'ultimo utente creato, da comunicare
  msg: null,            // { tipo: 'ok'|'ko', testo }
  attivita: {},         // email -> righe del registro (o 'carica' / { errore })
  errore: '',
  pwd: null,            // { id, password } nuova password in preparazione nel pannello
  pwdFatta: null,       // { email, password } appena impostata, da comunicare
  aree: null,           // Set degli id delle aree scelte nel pannello e non ancora salvate
};

/* Icone + nomi delle aree di un utente (sb-aree.js), per elenco e pannello. */
function _admUtAreeDi(u) {
  return (Array.isArray(u.aree) ? u.aree : []).map(id => _sbAree.elenco.find(a => a.id === id)).filter(Boolean);
}

/* Le azioni nuove di admin-users (setPassword, disattiva, riattiva: v18.362.0) rispondono
   «Azione non riconosciuta» finché la Edge Function non è aggiornata su Supabase. */
function _admUtErrore(e) {
  const m = (e && e.message) || String(e);
  return /azione non riconosciuta/i.test(m)
    ? 'Questa funzione richiede l\'aggiornamento della Edge Function admin-users su Supabase.'
    : m;
}

async function admUtApri() {
  admUtRender();
  await admUtCarica(false);
}

async function admUtCarica(forza) {
  _admUt.errore = '';
  try {
    await Promise.all([admUtenti(forza), admSessioni(forza)]);
  } catch (e) {
    _admUt.errore = (e && e.message) || String(e);
  }
  if (forza) _admUt.attivita = {};
  admUtRender();
}

ADM_AZIONI['ut-ricarica'] = () => admUtCarica(true);

function _admUtOnlineDi(u) {
  const s = admSessioniDi(u.email);
  return { sessioni: s, online: s.some(admOnline) };
}

function _admUtFiltrati() {
  const f = _admUt.filtro;
  const q = f.q.trim().toLowerCase();
  return (_adm.utenti || []).filter(u => {
    if (f.ruolo === '__off') { if (!u.disattivato) return false; }
    else if (f.ruolo && u.role !== f.ruolo) return false;
    if (f.online && !_admUtOnlineDi(u).online) return false;
    if (q) {
      const op = admOperatoreDiEmail(u.email);
      const t = (u.email + ' ' + (op ? op.nome : '')).toLowerCase();
      if (!t.includes(q)) return false;
    }
    return true;
  }).sort((a, b) => {
    // collegati in cima, poi per ultimo accesso più recente
    const oa = _admUtOnlineDi(a).online, ob = _admUtOnlineDi(b).online;
    if (oa !== ob) return oa ? -1 : 1;
    return (new Date(b.last_sign_in_at || 0)) - (new Date(a.last_sign_in_at || 0));
  });
}

/* Scheletro (barra filtri + split) una sola volta, poi si ridisegnano elenco e pannello:
   così il campo di ricerca non perde il cursore a ogni tasto. */
function admUtRender() {
  const root = document.getElementById('adm-ut');
  if (!root) return;
  if (!root.querySelector('#adm-ut-lista')) {
    root.innerHTML =
      '<div class="db-panel">' +
        '<div id="adm-ut-nuovo"></div>' +
        '<div class="adm-bar">' +
          '<input type="search" class="adm-input" style="flex:1 1 220px;max-width:320px;" placeholder="Cerca email o operatore…" data-adm-in="ut-q">' +
          '<div id="adm-ut-ruoli" class="db-seg" role="tablist" aria-label="Ruolo"></div>' +
          '<label class="adm-check"><input type="checkbox" data-adm-in="ut-online"> Solo collegati ora</label>' +
        '</div>' +
        '<div id="adm-ut-split" class="adm-split no-drawer">' +
          '<div class="adm-split-list" id="adm-ut-lista"></div>' +
          '<div class="adm-drawer" id="adm-ut-drawer"></div>' +
        '</div>' +
      '</div>';
  }
  _admUtRenderNuovo();
  _admUtRenderRuoli();
  _admUtRenderLista();
  _admUtRenderDrawer();
}

function _admUtRenderRuoli() {
  const box = document.getElementById('adm-ut-ruoli');
  if (!box) return;
  const per = {};
  (_adm.utenti || []).forEach(u => { per[u.role] = (per[u.role] || 0) + 1; });
  const voci = [['', 'Tutti', (_adm.utenti || []).length]].concat(Object.keys(ADM_RUOLI).map(r => [r, ADM_RUOLI[r].nome, per[r] || 0]));
  const nOff = (_adm.utenti || []).filter(u => u.disattivato).length;
  if (nOff || _admUt.filtro.ruolo === '__off') voci.push(['__off', 'Disattivati', nOff]);
  box.innerHTML = voci.map(v =>
    '<button type="button" class="db-seg-btn' + (_admUt.filtro.ruolo === v[0] ? ' on' : '') + '" data-adm-az="ut-ruolo" data-v="' + v[0] + '">' +
      esc(v[1]) + ' <span class="db-seg-n">' + v[2] + '</span></button>').join('');
}

function _admUtRenderLista() {
  const box = document.getElementById('adm-ut-lista');
  if (!box) return;
  const n = document.getElementById('adm-ut-n');
  if (_admUt.errore && !_adm.utenti) {
    box.innerHTML = '<div class="adm-vuoto" style="color:var(--danger);">Errore: ' + esc(_admUt.errore) + '</div>';
    return;
  }
  if (!_adm.utenti) { box.innerHTML = '<div class="adm-vuoto">Caricamento…</div>'; return; }
  const lista = _admUtFiltrati();
  const nOnline = (_adm.utenti || []).filter(u => _admUtOnlineDi(u).online).length;
  if (n) n.textContent = _adm.utenti.length + ' utenti · ' + nOnline + ' collegati ora';
  if (!lista.length) { box.innerHTML = '<div class="adm-vuoto">Nessun utente corrisponde ai filtri.</div>'; return; }
  const io = _sbUser && _sbUser.id;
  box.innerHTML = '<table class="adm-tab"><thead><tr><th style="width:22px;"></th><th>Utente</th><th>Ruolo</th><th>Aree</th><th>Operatore</th><th>Ultimo accesso</th></tr></thead><tbody>' +
    lista.map(u => {
      const st = _admUtOnlineDi(u);
      const op = admOperatoreDiEmail(u.email);
      const dot = st.online ? '<span class="adm-dot ok" title="Collegato ora"></span>'
        : st.sessioni.length ? '<span class="adm-dot warn" title="Pagina aperta ma inattiva da più di un minuto"></span>'
        : '<span class="adm-dot" title="Non collegato"></span>';
      const pag = u.role === 'guest' ? ' <span class="adm-muto" style="font-size:11.5px;">' + (u.guest_pages || []).length + ' pag.</span>' : '';
      return '<tr class="adm-cl' + (u.id === _admUt.sel ? ' adm-sel' : '') + '" data-adm-az="ut-sel" data-id="' + esc(u.id) + '"' + (u.disattivato ? ' style="opacity:.6;"' : '') + '>' +
        '<td>' + dot + '</td>' +
        '<td><b>' + esc(u.email) + '</b>' + (u.id === io ? ' <span class="adm-muto" style="font-size:11px;">(tu)</span>' : '') + '</td>' +
        '<td>' + admRuoloBadge(u.role) + pag + (u.disattivato ? ' <span class="adm-ruolo adm-ruolo-off">disattivato</span>' : '') + '</td>' +
        '<td>' + (u.role === 'admin' ? '<span class="adm-muto">tutte</span>'
          : (_admUtAreeDi(u).map(a => '<span class="adm-area-chip" title="' + esc(a.nome) + '">' + esc(a.icona + ' ' + a.nome) + '</span>').join(' ') || '<span class="adm-muto">—</span>')) + '</td>' +
        '<td>' + (op ? esc(op.nome) + (op.fornitore ? ' <span class="adm-muto" style="font-size:11.5px;">· ' + esc(op.fornitore) + '</span>' : '') : '<span class="adm-muto">—</span>') + '</td>' +
        '<td class="adm-muto" title="' + esc(u.last_sign_in_at ? new Date(u.last_sign_in_at).toLocaleString('it-IT') : '') + '">' +
          (st.online ? '<b style="color:#15803d;">collegato ora</b>' : esc(u.last_sign_in_at ? admQuando(u.last_sign_in_at) : 'mai')) + '</td>' +
      '</tr>';
    }).join('') + '</tbody></table>';
}

ADM_AZIONI['ut-q'] = el => { _admUt.filtro.q = el.value; _admUtRenderLista(); };
ADM_AZIONI['ut-online'] = el => { _admUt.filtro.online = el.checked; _admUtRenderLista(); };
ADM_AZIONI['ut-ruolo'] = el => { _admUt.filtro.ruolo = el.dataset.v || ''; _admUtRenderRuoli(); _admUtRenderLista(); };
ADM_AZIONI['ut-sel'] = el => {
  const id = el.dataset.id;
  if (_admUt.sel === id) return;
  _admUt.sel = id;
  _admUt.bozza = null;
  _admUt.msg = null;
  _admUt.pwd = null;
  _admUt.pwdFatta = null;
  _admUt.aree = null;
  _admUtRenderLista();
  _admUtRenderDrawer();
};
ADM_AZIONI['ut-chiudi'] = () => { _admUt.sel = null; _admUt.bozza = null; _admUt.msg = null; _admUt.pwd = null; _admUt.pwdFatta = null; _admUt.aree = null; _admUtRenderLista(); _admUtRenderDrawer(); };

/* Mostra un utente: da fuori (Panoramica, collegamenti) o dopo la creazione. */
function admUtMostra(email) {
  const u = (_adm.utenti || []).find(x => x.email === email);
  _admUt.sel = u ? u.id : null;
  _admUt.bozza = null;
  admVai('utenti');
}

/* ---------- Pannello dell'utente ---------- */
function _admUtSel() { return (_adm.utenti || []).find(u => u.id === _admUt.sel) || null; }

function _admUtRenderDrawer() {
  const split = document.getElementById('adm-ut-split');
  const box = document.getElementById('adm-ut-drawer');
  if (!split || !box) return;
  const u = _admUtSel();
  split.classList.toggle('no-drawer', !u);
  if (!u) { box.innerHTML = ''; return; }
  const io = _sbUser && u.id === _sbUser.id;
  const st = _admUtOnlineDi(u);
  const op = admOperatoreDiEmail(u.email);
  const bozza = _admUt.bozza || { ruolo: u.role, pagine: (u.guest_pages || []).slice() };
  const cambiato = bozza.ruolo !== u.role ||
    (bozza.ruolo === 'guest' && JSON.stringify(bozza.pagine.slice().sort()) !== JSON.stringify((u.guest_pages || []).slice().sort()));

  const msg = _admUt.msg ? '<div class="adm-msg adm-msg-' + (_admUt.msg.tipo === 'ok' ? 'ok' : 'ko') + '">' + esc(_admUt.msg.testo) + '</div>' : '';

  const ruoli = Object.keys(ADM_RUOLI).map(r =>
    '<button type="button" class="adm-ruolo-opz' + (bozza.ruolo === r ? ' on' : '') + '" data-adm-az="ut-bozza-ruolo" data-v="' + r + '"' +
      (io ? ' disabled title="Non puoi cambiare il tuo ruolo"' : '') + '>' +
      '<b>' + esc(ADM_RUOLI[r].nome) + '</b><span>' + esc(ADM_RUOLI[r].desc) + '</span></button>').join('');
  const pagine = bozza.ruolo === 'guest'
    ? '<div class="adm-pagine">' + sbAllPageKeys().map(k =>
        '<label><input type="checkbox" data-adm-in="ut-bozza-pagina" value="' + esc(k) + '"' + (bozza.pagine.includes(k) ? ' checked' : '') + '>' +
        '<span>' + esc(SB_PAGE_LABELS[k] || k) + '</span></label>').join('') + '</div>' +
      (bozza.pagine.length ? '' : '<div class="adm-nota" style="color:#b45309;">Senza pagine il guest non vede nulla.</div>')
    : '';
  const salva = cambiato
    ? '<div class="adm-form-az" style="margin-top:10px;"><button type="button" class="adm-btn" data-adm-az="ut-bozza-annulla">Annulla</button>' +
      '<button type="button" class="adm-btn adm-btn-pri" data-adm-az="ut-salva-ruolo">Salva ruolo</button></div>' +
      '<div class="adm-nota">Chi è collegato ora vede il nuovo ruolo dopo aver ricaricato la pagina.</div>'
    : '';

  const sess = st.sessioni.length
    ? '<ul class="adm-att">' + st.sessioni.map(s =>
        '<li><span class="q">' + (admOnline(s) ? '<span class="adm-dot ok"></span> attiva' : '<span class="adm-dot warn"></span> inattiva') + '</span>' +
        '<span>entrato ' + esc(admQuando(s.login_at)) + ' · ultimo segnale ' + esc(admFa(s.last_seen)) + '</span></li>').join('') + '</ul>'
    : '<div class="adm-nota" style="margin:0;">Nessuna pagina aperta in questo momento.</div>';

  const att = _admUt.attivita[u.email];
  let attHtml;
  if (!att || att === 'carica') attHtml = '<div class="adm-nota" style="margin:0;">Caricamento…</div>';
  else if (att.errore) attHtml = '<div class="adm-nota" style="margin:0;color:var(--danger);">Errore: ' + esc(att.errore) + '</div>';
  else if (!att.length) attHtml = '<div class="adm-nota" style="margin:0;">Nessuna azione registrata.</div>';
  else attHtml = '<ul class="adm-att">' + att.map(r =>
      '<li><span class="q">' + esc(admQuando(r.created_at)) + '</span><span><b>' + esc(r.action) + '</b>' +
      (typeof admRegRiassunto === 'function' ? ' <span class="adm-reg-riep">' + admRegRiassunto(r.details) + '</span>' : '') + '</span></li>').join('') + '</ul>';

  box.innerHTML =
    '<div class="adm-dr-head">' +
      '<div style="flex:1;min-width:0;"><h3>' + esc(u.email) + '</h3>' +
        '<div style="margin-top:6px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;">' + admRuoloBadge(u.role) +
          (st.online ? '<span style="font-size:12px;color:#15803d;"><span class="adm-dot ok"></span> collegato ora</span>' : '') +
          (u.disattivato ? '<span class="adm-ruolo adm-ruolo-off">disattivato</span>' : '') +
          (io ? '<span class="adm-muto" style="font-size:12px;">sei tu</span>' : '') + '</div></div>' +
      '<button type="button" class="adm-btn adm-btn-sm" data-adm-az="ut-chiudi" title="Chiudi il pannello">✕</button>' +
    '</div>' +
    '<div class="adm-dr-body">' + msg +
      '<div class="adm-dr-sez"><h4>Accesso</h4><dl class="adm-kv">' +
        (u.disattivato ? '<dt>Stato</dt><dd><span class="adm-ruolo adm-ruolo-off">disattivato</span> non può entrare</dd>' : '') +
        '<dt>Ultimo accesso</dt><dd>' + esc(u.last_sign_in_at ? admQuando(u.last_sign_in_at) + ' (' + admFa(u.last_sign_in_at) + ')' : 'mai entrato') + '</dd>' +
        '<dt>Creato il</dt><dd>' + esc(admQuando(u.created_at, true)) + '</dd>' +
        '<dt>Email confermata</dt><dd>' + (u.email_confirmed_at ? 'sì' : '<span style="color:#b45309;">no</span>') + '</dd>' +
        '<dt>Operatore</dt><dd>' + (op ? esc(op.nome) + (op.fornitore ? ' · dipendente di ' + esc(op.fornitore) : '') + (op.ex ? ' · ex' : '')
          : '<span class="adm-muto">nessun operatore del Pool con questa email</span>') + '</dd>' +
      '</dl></div>' +
      '<div class="adm-dr-sez"><h4>Ruolo</h4><div class="adm-ruoli">' + ruoli + '</div>' + pagine + salva + '</div>' +
      _admUtAreeHtml(u) +
      '<div class="adm-dr-sez"><h4>Pagine aperte</h4>' + sess + '</div>' +
      '<div class="adm-dr-sez"><h4 style="display:flex;align-items:center;">Ultime azioni' +
        '<button type="button" class="adm-btn adm-btn-sm" style="margin-left:auto;text-transform:none;letter-spacing:0;" data-adm-az="ut-registro">Apri nel registro →</button></h4>' + attHtml + '</div>' +
      _admUtPasswordHtml(u, io) +
      (io ? '' : '<div class="adm-dr-sez"><h4>Sospendi o elimina</h4>' +
        (u.disattivato
          ? '<div class="adm-nota" style="margin:0 0 8px;">L\'accesso è sospeso: riattivandolo l\'utente rientra con la sua password e il suo ruolo.</div>' +
            '<button type="button" class="adm-btn" data-adm-az="ut-riattiva">Riattiva accesso</button> '
          : '<div class="adm-nota" style="margin:0 0 8px;">«Disattiva» sospende l\'accesso e si può annullare; «Elimina» cancella l\'utente per sempre. In entrambi i casi le sue azioni restano nel registro.</div>' +
            '<button type="button" class="adm-btn adm-btn-dan" data-adm-az="ut-disattiva">Disattiva accesso…</button> ') +
        '<button type="button" class="adm-btn adm-btn-dan" data-adm-az="ut-elimina">Elimina utente…</button></div>') +
    '</div>';

  if (!att) _admUtCaricaAttivita(u.email);
}

async function _admUtCaricaAttivita(email) {
  _admUt.attivita[email] = 'carica';
  try {
    const { data, error } = await _sbClient.from('activity_log').select('action, details, created_at')
      .eq('user_email', email).order('created_at', { ascending: false }).limit(12);
    if (error) throw error;
    _admUt.attivita[email] = data || [];
  } catch (e) {
    _admUt.attivita[email] = { errore: (e && e.message) || String(e) };
  }
  const u = _admUtSel();
  if (u && u.email === email) _admUtRenderDrawer();
}

ADM_AZIONI['ut-registro'] = () => {
  const u = _admUtSel();
  if (u && typeof admRegFiltraUtente === 'function') admRegFiltraUtente(u.email);
};

ADM_AZIONI['ut-bozza-ruolo'] = el => {
  const u = _admUtSel();
  if (!u) return;
  const b = _admUt.bozza || { ruolo: u.role, pagine: (u.guest_pages || []).slice() };
  b.ruolo = el.dataset.v;
  _admUt.bozza = b;
  _admUt.msg = null;
  _admUtRenderDrawer();
};
ADM_AZIONI['ut-bozza-pagina'] = el => {
  const u = _admUtSel();
  if (!u) return;
  const b = _admUt.bozza || { ruolo: u.role, pagine: (u.guest_pages || []).slice() };
  const set = new Set(b.pagine);
  if (el.checked) set.add(el.value); else set.delete(el.value);
  b.pagine = sbAllPageKeys().filter(k => set.has(k));
  _admUt.bozza = b;
  _admUtRenderDrawer();
};
ADM_AZIONI['ut-bozza-annulla'] = () => { _admUt.bozza = null; _admUtRenderDrawer(); };

ADM_AZIONI['ut-salva-ruolo'] = async (btn) => {
  const u = _admUtSel();
  const b = _admUt.bozza;
  if (!u || !b) return;
  if (b.ruolo === 'guest' && !b.pagine.length) {
    _admUt.msg = { tipo: 'ko', testo: 'Scegli almeno una pagina per il guest.' };
    _admUtRenderDrawer();
    return;
  }
  const cosa = {
    admin: 'potrà gestire utenti, backup e tutte le impostazioni dell\'app',
    responsabile: 'potrà modificare pianificazione e dati, senza le funzioni di amministrazione',
    operatore: 'vedrà tutto in sola lettura',
    guest: 'vedrà in sola lettura solo ' + (b.pagine.length === 1 ? 'una pagina' : b.pagine.length + ' pagine'),
  }[b.ruolo];
  const ok = await showConfirmAsync(
    (b.ruolo === u.role ? 'Cambiare le pagine visibili di ' : 'Rendere ' + ADM_RUOLI[b.ruolo].nome + ' ') + u.email + '?\n\n' +
    'Da ora ' + cosa + '.', 'Salva ruolo');
  if (!ok) return;
  btn.disabled = true;
  btn.textContent = 'Salvataggio…';
  try {
    await sbCallAdminUsers('updateRole', { userId: u.id, role: b.ruolo, guestPages: b.ruolo === 'guest' ? b.pagine : [] });
    sbLogActivity('Modifica ruolo utente', Object.assign({ email: u.email, role: b.ruolo }, b.ruolo === 'guest' ? { pagine: b.pagine } : {}));
    _admUt.bozza = null;
    _admUt.msg = { tipo: 'ok', testo: 'Ruolo salvato: ' + ADM_RUOLI[b.ruolo].nome + '.' };
    await admUtenti(true);
  } catch (e) {
    _admUt.msg = { tipo: 'ko', testo: 'Errore: ' + ((e && e.message) || e) };
  }
  admUtRender();
};

ADM_AZIONI['ut-elimina'] = async () => {
  const u = _admUtSel();
  if (!u) return;
  const ok = await showConfirmAsync('Eliminare definitivamente l\'utente "' + u.email + '"?\n\nNon potrà più accedere alla dashboard. Azione irreversibile.', 'Elimina utente');
  if (!ok) return;
  try {
    await sbCallAdminUsers('delete', { userId: u.id });
    sbLogActivity('Eliminazione utente', { email: u.email });
    _admUt.sel = null;
    _admUt.msg = null;
    await admUtenti(true);
    admUtRender();
    if (typeof undoToast === 'function') undoToast('Utente ' + u.email + ' eliminato.');
  } catch (e) {
    _admUt.msg = { tipo: 'ko', testo: 'Errore eliminazione: ' + ((e && e.message) || e) };
    _admUtRenderDrawer();
  }
};

/* ---------- Nuovo utente ---------- */
ADM_AZIONI['ut-nuovo'] = () => {
  _admUt.nuovo = !_admUt.nuovo;
  _admUt.creato = null;
  _admUtRenderNuovo();
  if (_admUt.nuovo) setTimeout(() => document.getElementById('adm-ut-n-email')?.focus(), 0);
};

/* Password iniziale leggibile al telefono: niente 0/O, 1/l/I. */
function admUtGeneraPassword() {
  const alfabeto = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const n = new Uint32Array(12);
  crypto.getRandomValues(n);
  return Array.from(n, x => alfabeto[x % alfabeto.length]).join('');
}

function _admUtRenderNuovo() {
  const box = document.getElementById('adm-ut-nuovo');
  if (!box) return;
  if (_admUt.creato) {
    const c = _admUt.creato;
    box.innerHTML = '<div class="adm-nuovo"><div class="adm-msg adm-msg-ok" style="margin:0;display:flex;align-items:center;gap:10px;flex-wrap:wrap;">' +
      '<span>✓ Creato <b>' + esc(c.email) + '</b> · password iniziale <span class="adm-pwd">' + esc(c.password) + '</span></span>' +
      '<button type="button" class="adm-btn adm-btn-sm" data-adm-az="ut-copia">Copia credenziali</button>' +
      '<button type="button" class="adm-btn adm-btn-sm" style="margin-left:auto;" data-adm-az="ut-nuovo-chiudi">Chiudi</button></div>' +
      '<div class="adm-nota">Comunicala all\'utente: al primo accesso può cambiarla da «🔑 Cambia password».</div></div>';
    return;
  }
  if (!_admUt.nuovo) { box.innerHTML = ''; return; }
  box.innerHTML =
    '<div class="adm-nuovo">' +
      '<div class="adm-sez-tit" style="margin-bottom:10px;">Nuovo utente</div>' +
      '<div id="adm-ut-n-msg"></div>' +
      '<div class="adm-nuovo-riga">' +
        '<div style="flex:1 1 220px;"><label class="adm-lbl" for="adm-ut-n-email">Email</label><input id="adm-ut-n-email" type="email" class="adm-input" placeholder="nome@eagleprojects.it" autocomplete="off"></div>' +
        '<div style="flex:1 1 200px;"><label class="adm-lbl" for="adm-ut-n-pwd">Password iniziale</label>' +
          '<div style="display:flex;gap:6px;"><input id="adm-ut-n-pwd" type="text" class="adm-input" style="flex:1;min-width:0;" value="' + esc(admUtGeneraPassword()) + '" autocomplete="off">' +
          '<button type="button" class="adm-btn" data-adm-az="ut-genera" title="Genera un\'altra password">↻</button></div></div>' +
        '<div style="flex:0 1 190px;"><label class="adm-lbl" for="adm-ut-n-ruolo">Ruolo</label><select id="adm-ut-n-ruolo" class="adm-input" data-adm-in="ut-n-ruolo">' +
          Object.keys(ADM_RUOLI).map(r => '<option value="' + r + '"' + (r === 'responsabile' ? ' selected' : '') + '>' + esc(ADM_RUOLI[r].nome) + '</option>').join('') +
        '</select></div>' +
      '</div>' +
      '<div id="adm-ut-n-pagine" style="display:none;"><div class="adm-pagine">' + sbAllPageKeys().map(k =>
        '<label><input type="checkbox" class="adm-ut-n-pag" value="' + esc(k) + '"><span>' + esc(SB_PAGE_LABELS[k] || k) + '</span></label>').join('') + '</div></div>' +
      '<div class="adm-nota" id="adm-ut-n-desc">' + esc(ADM_RUOLI.responsabile.desc) + '</div>' +
      '<div class="adm-form-az" style="justify-content:flex-end;"><button type="button" class="adm-btn" data-adm-az="ut-nuovo-chiudi">Annulla</button>' +
        '<button type="button" class="adm-btn adm-btn-pri" data-adm-az="ut-crea">Crea utente</button></div>' +
    '</div>';
}

ADM_AZIONI['ut-genera'] = () => { const el = document.getElementById('adm-ut-n-pwd'); if (el) el.value = admUtGeneraPassword(); };
ADM_AZIONI['ut-n-ruolo'] = el => {
  const pag = document.getElementById('adm-ut-n-pagine');
  if (pag) pag.style.display = el.value === 'guest' ? '' : 'none';
  const d = document.getElementById('adm-ut-n-desc');
  if (d) d.textContent = (ADM_RUOLI[el.value] || {}).desc || '';
};
ADM_AZIONI['ut-nuovo-chiudi'] = () => { _admUt.nuovo = false; _admUt.creato = null; _admUtRenderNuovo(); };
ADM_AZIONI['ut-copia'] = async () => {
  const c = _admUt.creato;
  if (!c) return;
  const testo = 'NexPlan: ' + location.origin + location.pathname + '\nEmail: ' + c.email + '\nPassword: ' + c.password;
  try { await navigator.clipboard.writeText(testo); if (typeof undoToast === 'function') undoToast('Credenziali copiate.'); }
  catch (e) { showAlertModal('Copia non riuscita: seleziona e copia la password a mano.'); }
};

ADM_AZIONI['ut-crea'] = async (btn) => {
  const email = (document.getElementById('adm-ut-n-email')?.value || '').trim().toLowerCase();
  const password = document.getElementById('adm-ut-n-pwd')?.value || '';
  const role = document.getElementById('adm-ut-n-ruolo')?.value || 'responsabile';
  const guestPages = role === 'guest' ? [...document.querySelectorAll('#adm-ut-nuovo .adm-ut-n-pag:checked')].map(c => c.value) : [];
  const msg = t => { const el = document.getElementById('adm-ut-n-msg'); if (el) el.innerHTML = t ? '<div class="adm-msg adm-msg-ko">' + esc(t) + '</div>' : ''; };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { msg('Scrivi un\'email valida.'); return; }
  if (password.length < 6) { msg('La password deve avere almeno 6 caratteri.'); return; }
  if (role === 'guest' && !guestPages.length) { msg('Scegli almeno una pagina per il guest.'); return; }
  if ((_adm.utenti || []).some(u => (u.email || '').toLowerCase() === email)) { msg('Esiste già un utente con questa email.'); return; }
  btn.disabled = true;
  btn.textContent = 'Creazione…';
  try {
    await sbCallAdminUsers('create', { email, password, role, guestPages });
    sbLogActivity('Creazione utente', { email, role });
    _admUt.nuovo = false;
    _admUt.creato = { email, password };
    await admUtenti(true);
    const u = (_adm.utenti || []).find(x => x.email === email);
    _admUt.sel = u ? u.id : null;
    _admUt.bozza = null;
    _admUt.msg = null;
    admUtRender();
  } catch (e) {
    msg('Errore creazione utente: ' + ((e && e.message) || e));
    btn.disabled = false;
    btn.textContent = 'Crea utente';
  }
};

/* ---------- Password e sospensione (admin-users: setPassword, disattiva, riattiva) ---------- */
function _admUtPasswordHtml(u, io) {
  if (io) return '<div class="adm-dr-sez"><h4>Password</h4><div class="adm-nota" style="margin:0;">La tua la cambi da «🔑 Cambia password» nella barra in alto.</div></div>';
  const fatta = _admUt.pwdFatta && _admUt.pwdFatta.email === u.email ? _admUt.pwdFatta : null;
  if (fatta) {
    return '<div class="adm-dr-sez"><h4>Password</h4><div class="adm-msg adm-msg-ok" style="margin:0;">✓ Nuova password <span class="adm-pwd">' + esc(fatta.password) + '</span>' +
      ' <button type="button" class="adm-btn adm-btn-sm" data-adm-az="ut-pwd-copia">Copia credenziali</button></div>' +
      '<div class="adm-nota">Comunicala all\'utente: la vecchia non vale più. Può cambiarla da «🔑 Cambia password».</div></div>';
  }
  const p = _admUt.pwd && _admUt.pwd.id === u.id ? _admUt.pwd : null;
  if (!p) {
    return '<div class="adm-dr-sez"><h4>Password</h4><div class="adm-nota" style="margin:0 0 8px;">Se l\'utente l\'ha dimenticata, impostane una nuova e comunicagliela.</div>' +
      '<button type="button" class="adm-btn" data-adm-az="ut-pwd-apri">Imposta nuova password…</button></div>';
  }
  return '<div class="adm-dr-sez"><h4>Password</h4>' +
    '<div style="display:flex;gap:6px;"><input id="adm-ut-pwd" class="adm-input" style="flex:1;min-width:0;" autocomplete="off" value="' + esc(p.password) + '">' +
    '<button type="button" class="adm-btn" data-adm-az="ut-pwd-genera" title="Genera un\'altra password">↻</button></div>' +
    '<div class="adm-form-az" style="justify-content:flex-end;"><button type="button" class="adm-btn" data-adm-az="ut-pwd-annulla">Annulla</button>' +
    '<button type="button" class="adm-btn adm-btn-pri" data-adm-az="ut-pwd-salva">Salva password</button></div></div>';
}

ADM_AZIONI['ut-pwd-apri'] = () => { _admUt.pwd = { id: _admUt.sel, password: admUtGeneraPassword() }; _admUtRenderDrawer(); };
ADM_AZIONI['ut-pwd-genera'] = () => { const el = document.getElementById('adm-ut-pwd'); if (el) el.value = admUtGeneraPassword(); };
ADM_AZIONI['ut-pwd-annulla'] = () => { _admUt.pwd = null; _admUtRenderDrawer(); };
ADM_AZIONI['ut-pwd-salva'] = async (btn) => {
  const u = _admUtSel();
  const password = (document.getElementById('adm-ut-pwd') || {}).value || '';
  if (!u) return;
  if (password.length < 6) { _admUt.msg = { tipo: 'ko', testo: 'La password deve avere almeno 6 caratteri.' }; _admUtRenderDrawer(); return; }
  const ok = await showConfirmAsync('Impostare una nuova password per ' + u.email + '?\n\nLa vecchia smette di funzionare subito.', 'Imposta password');
  if (!ok) return;
  btn.disabled = true;
  btn.textContent = 'Salvataggio…';
  try {
    await sbCallAdminUsers('setPassword', { userId: u.id, password });
    sbLogActivity('Password utente reimpostata', { email: u.email });
    _admUt.pwd = null;
    _admUt.pwdFatta = { email: u.email, password };
    _admUt.msg = null;
  } catch (e) {
    _admUt.msg = { tipo: 'ko', testo: 'Errore: ' + _admUtErrore(e) };
  }
  _admUtRenderDrawer();
};
ADM_AZIONI['ut-pwd-copia'] = async () => {
  const c = _admUt.pwdFatta;
  if (!c) return;
  const testo = 'NexPlan: ' + location.origin + location.pathname + '\nEmail: ' + c.email + '\nPassword: ' + c.password;
  try { await navigator.clipboard.writeText(testo); if (typeof undoToast === 'function') undoToast('Credenziali copiate.'); }
  catch (e) { showAlertModal('Copia non riuscita: seleziona e copia la password a mano.'); }
};

async function _admUtSospendi(attiva) {
  const u = _admUtSel();
  if (!u) return;
  const ok = await showConfirmAsync(attiva
    ? 'Riattivare l\'accesso di ' + u.email + '?\n\nRientra con la sua password e il suo ruolo.'
    : 'Disattivare l\'accesso di ' + u.email + '?\n\nNon potrà più entrare; se è collegato ora, esce al più tardi entro un\'ora. Si può riattivare in qualsiasi momento.',
    attiva ? 'Riattiva' : 'Disattiva');
  if (!ok) return;
  try {
    await sbCallAdminUsers(attiva ? 'riattiva' : 'disattiva', { userId: u.id });
    sbLogActivity(attiva ? 'Utente riattivato' : 'Utente disattivato', { email: u.email });
    _admUt.msg = { tipo: 'ok', testo: attiva ? 'Accesso riattivato.' : 'Accesso disattivato.' };
    await admUtenti(true);
  } catch (e) {
    _admUt.msg = { tipo: 'ko', testo: 'Errore: ' + _admUtErrore(e) };
  }
  admUtRender();
}
ADM_AZIONI['ut-disattiva'] = () => _admUtSospendi(false);
ADM_AZIONI['ut-riattiva'] = () => _admUtSospendi(true);

/* ---------- Aree aziendali dell'utente (sb-aree.js, admin-users setAree) ---------- */
function _admUtAreeHtml(u) {
  const elenco = _sbAree.elenco;
  const salvate = Array.isArray(u.aree) ? u.aree : [];
  const scelte = _admUt.aree || new Set(salvate);
  const cambiate = [...scelte].sort().join('|') !== salvate.filter(id => elenco.some(a => a.id === id)).sort().join('|');
  let corpo;
  if (!elenco.length) {
    corpo = '<div class="adm-nota" style="margin:0;">Nessuna area aziendale. ' +
      '<button type="button" class="adm-btn adm-btn-sm" data-adm-az="vai" data-sez="aree">Crea le aree →</button></div>';
  } else {
    corpo = '<div class="adm-pagine">' + elenco.map(a =>
      '<label><input type="checkbox" data-adm-in="ut-area" value="' + esc(a.id) + '"' + (scelte.has(a.id) ? ' checked' : '') + '>' +
      '<span>' + esc(a.icona + ' ' + a.nome) + '</span></label>').join('') + '</div>' +
      '<div class="adm-nota">' + (u.role === 'admin' ? 'Un admin vede comunque tutto.'
        : scelte.size ? 'Vede solo le schermate e gli strumenti delle aree scelte (di tutte insieme, se più di una).'
        : 'In nessuna area: vede tutto ciò che il ruolo gli consente.') + '</div>';
    if (cambiate) {
      corpo += '<div class="adm-form-az"><button type="button" class="adm-btn" data-adm-az="ut-aree-annulla">Annulla</button>' +
        '<button type="button" class="adm-btn adm-btn-pri" data-adm-az="ut-aree-salva">Salva aree</button></div>';
    }
  }
  return '<div class="adm-dr-sez"><h4>Aree aziendali</h4>' + corpo + '</div>';
}

ADM_AZIONI['ut-area'] = el => {
  const u = _admUtSel();
  if (!u) return;
  const set = _admUt.aree || new Set((u.aree || []).filter(id => _sbAree.elenco.some(a => a.id === id)));
  if (el.checked) set.add(el.value); else set.delete(el.value);
  _admUt.aree = set;
  _admUtRenderDrawer();
};
ADM_AZIONI['ut-aree-annulla'] = () => { _admUt.aree = null; _admUtRenderDrawer(); };
ADM_AZIONI['ut-aree-salva'] = async (btn) => {
  const u = _admUtSel();
  if (!u || !_admUt.aree) return;
  const aree = _sbAree.elenco.map(a => a.id).filter(id => _admUt.aree.has(id));
  btn.disabled = true;
  btn.textContent = 'Salvataggio…';
  try {
    await sbCallAdminUsers('setAree', { userId: u.id, aree });
    sbLogActivity('Aree utente modificate', { email: u.email, aree: aree.map(id => (_sbAree.elenco.find(a => a.id === id) || {}).nome || id) });
    _admUt.aree = null;
    _admUt.msg = { tipo: 'ok', testo: aree.length ? 'Aree salvate.' : 'Tolto da tutte le aree: vede tutto ciò che il ruolo gli consente.' };
    await admUtenti(true);
  } catch (e) {
    _admUt.msg = { tipo: 'ko', testo: 'Errore: ' + _admUtErrore(e) };
  }
  admUtRender();
};
