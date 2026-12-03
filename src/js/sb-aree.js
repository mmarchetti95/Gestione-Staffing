/* ===================== AREE AZIENDALI ===================== */
/* Dalla v18.369.0 ogni utente può stare in una o più aree aziendali (Rilievi, Logistica,
   Direzione Lavori, Amministrazione/HR…). Un'area dice quali schermate, schede e strumenti si
   vedono e da quale pagina si parte; chi sta in più aree vede l'unione.
   - Aree: tabella Supabase app_aree (tutti leggono, solo admin scrive; Realtime proprio), voci =
     chiavi del catalogo SB_FN_FUNZIONI (sb-funzioni.js), le stesse di sbCanSeePage.
   - Membri: auth.users.app_metadata.aree (array di id), scritto solo da admin-users (setAree).
   - Le aree restringono sempre, sopra al ruolo e a «🧩 Funzioni»; non decidono la scrittura
     (scelta dell'utente: lettura/scrittura resta al ruolo). È solo interfaccia, non un permesso
     sui dati.
   - Senza aree (o con aree tutte cancellate) si vede tutto come prima. L'admin vede sempre
     tutto, tranne in «Anteprima» di un'area (memoria di sessione).
   - Voci non nel catalogo (es. la schermata Amministrazione) non sono toccate dalle aree.
   Amministrazione → «🏢 Aree aziendali» (admin-aree.js) le modifica. */

const SB_AREE_TABLE = 'app_aree';
// Pagine iniziali possibili: chiave di pagina → etichetta. 'weekly:<tab>' apre quella scheda.
const SB_AREE_HOME = [
  ['', '— come l\'ultima volta —'],
  ['dashboard', '📊 Dashboard'],
  ['weekly:griglia', '📋 Pianificazione · Griglia'],
  ['weekly:ferie', '🏖 Pianificazione · Ferie'],
  ['weekly:controllo', '📊 Pianificazione · Controllo produzione'],
  ['weekly:avanzamento', '📍 Pianificazione · Avanzamento comuni'],
  ['mappa', '🗺 Mappa'],
  ['programmazione', '📋 Programmazione'],
  ['logistica', '🏨 Logistica'],
];

const _sbAree = { elenco: [], caricate: false, channel: null, anteprima: '', rev: 0, cache: null };

function sbAreeMie() {
  const ids = _sbUser && _sbUser.app_metadata && _sbUser.app_metadata.aree;
  return Array.isArray(ids) ? ids : [];
}

function sbAreeInAnteprima() {
  return !!_sbAree.anteprima && typeof sbIsAdmin === 'function' && sbIsAdmin();
}

/* Aree che contano adesso per l'utente collegato; null = nessuna restrizione. */
function sbAreeAttive() {
  if (!_sbUser) return null;
  if (sbIsAdmin()) {
    if (!_sbAree.anteprima) return null;
    const a = _sbAree.elenco.find(x => x.id === _sbAree.anteprima);
    return a ? [a] : null;
  }
  const mie = sbAreeMie();
  if (!mie.length) return null;
  const aree = _sbAree.elenco.filter(a => mie.includes(a.id));
  return aree.length ? aree : null;
}

/* Insieme delle chiavi visibili (null = tutto). Memoizzato su elenco + utente + anteprima. */
function sbAreeVoci() {
  const chiave = _sbAree.rev + '|' + (_sbUser ? _sbUser.id : '') + '|' + _sbAree.anteprima + '|' + sbAreeMie().join(',');
  if (_sbAree.cache && _sbAree.cache.k === chiave) return _sbAree.cache.v;
  const aree = sbAreeAttive();
  let v = null;
  if (aree && !aree.some(a => a.tutte)) {
    v = new Set();
    aree.forEach(a => (a.voci || []).forEach(x => v.add(x)));
  }
  _sbAree.cache = { k: chiave, v };
  return v;
}

function sbAreaVisibile(chiave) {
  const v = sbAreeVoci();
  if (!v) return true;
  if (typeof SB_FN_FUNZIONI === 'undefined' || !SB_FN_FUNZIONI.some(f => f.chiave === chiave)) return true;
  return v.has(chiave);
}

/* Nomi delle aree dell'utente, per il badge accanto al ruolo. */
function sbAreeEtichetta() {
  const aree = sbAreeAttive();
  if (!aree) return '';
  return aree.map(a => a.nome).join(', ') + (sbAreeInAnteprima() ? ' (anteprima)' : '');
}

async function sbAreeLoad() {
  if (!_sbClient) return;
  try {
    const { data, error } = await _sbClient.from(SB_AREE_TABLE)
      .select('id, nome, icona, descrizione, tutte, voci, home, ordine, aggiornato_da, aggiornato_il')
      .order('ordine').order('nome');
    if (error) throw error;
    _sbAree.elenco = (data || []).map(a => Object.assign({}, a, { voci: Array.isArray(a.voci) ? a.voci : [] }));
    _sbAree.caricate = true;
  } catch (e) {
    // Tabella assente (migrazione non applicata) o rete: nessuna area, si vede tutto.
    console.warn('Aree aziendali: caricamento fallito', e);
  }
  _sbAree.rev++;
  if (_sbAree.anteprima && !_sbAree.elenco.some(a => a.id === _sbAree.anteprima)) _sbAree.anteprima = '';
}

function sbAreeSubscribe() {
  if (_sbAree.channel || !_sbClient) return;
  try {
    _sbAree.channel = _sbClient.channel('app-aree')
      .on('postgres_changes', { event: '*', schema: 'public', table: SB_AREE_TABLE }, async () => {
        await sbAreeLoad();
        sbAreeApplica();
        if (typeof admAreeOnDataChanged === 'function') admAreeOnDataChanged();
      })
      .subscribe();
  } catch (e) { console.warn('Realtime aree aziendali:', e); }
}

function sbAreeUnsubscribe() {
  if (_sbAree.channel) {
    try { _sbClient.removeChannel(_sbAree.channel); } catch (e) {}
    _sbAree.channel = null;
  }
  _sbAree.elenco = [];
  _sbAree.anteprima = '';
  _sbAree.rev++;
  try { sessionStorage.removeItem('aree_home'); } catch (_) {}
  sbAreeAnteprimaUi();
}

/* Ridisegna tutto ciò che dipende dalle aree: foglio di stile delle funzioni (che richiama
   sbApplyPageVisibility) e badge del ruolo. */
function sbAreeApplica() {
  if (typeof sbFnApply === 'function') sbFnApply();
  else if (typeof sbApplyPageVisibility === 'function') sbApplyPageVisibility();
  if (typeof sbApplyReadOnlyBanner === 'function') sbApplyReadOnlyBanner();
  sbAreeAnteprimaUi();
}

/* ---------- Pagina iniziale ---------- */
function sbAreeHome() {
  const aree = sbAreeAttive();
  if (!aree) return '';
  for (const a of aree) if (a.home && sbCanSeePage(a.home)) return a.home;
  return '';
}

function sbAreeVaiHome(home) {
  if (!home) return;
  if (home.indexOf('weekly:') === 0) {
    switchScreen('weekly');
    if (typeof pwSwitchTab === 'function') pwSwitchTab(home.slice(7));
  } else {
    switchScreen(home);
  }
}

/* Dopo il login: la pagina iniziale dell'area, una sola volta per scheda del browser (un
   ricaricamento resta dov'era). */
function sbAreeDopoLogin() {
  let fatta = false;
  try { fatta = sessionStorage.getItem('aree_home') === '1'; sessionStorage.setItem('aree_home', '1'); } catch (_) {}
  if (fatta) return;
  const h = sbAreeHome();
  if (h) { try { sbAreeVaiHome(h); } catch (e) { console.warn('Pagina iniziale area:', e); } }
}

/* ---------- Anteprima (solo admin, memoria di sessione) ---------- */
function sbAreeAnteprima(id) {
  if (!sbIsAdmin()) return;
  _sbAree.anteprima = id || '';
  _sbAree.rev++;
  sbAreeApplica();
  if (id) {
    const h = sbAreeHome();
    if (h) sbAreeVaiHome(h);
  }
}

function sbAreeAnteprimaUi() {
  let el = document.getElementById('sb-aree-anteprima');
  const on = sbAreeInAnteprima();
  if (!on) { if (el) el.remove(); return; }
  if (!el) {
    el = document.createElement('div');
    el.id = 'sb-aree-anteprima';
    el.className = 'sb-aree-ant';
    el.addEventListener('click', ev => {
      if (ev.target.closest('[data-sb-aree-fine]')) sbAreeAnteprima('');
      else if (ev.target.closest('[data-sb-aree-admin]') && typeof admVai === 'function') admVai('aree');
    });
    document.body.appendChild(el);
  }
  const a = _sbAree.elenco.find(x => x.id === _sbAree.anteprima);
  el.innerHTML = '<span>👁 Stai vedendo l\'app come l\'area <b>' + esc(a ? (a.icona + ' ' + a.nome) : '') + '</b></span>' +
    '<button type="button" data-sb-aree-admin title="Torna all\'elenco delle aree">Aree</button>' +
    '<button type="button" data-sb-aree-fine title="Torna a vedere tutto">✕ Fine anteprima</button>';
}
