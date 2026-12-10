/* =====================================================================
   REGISTRO EGRESS DI TUTTI GLI UTENTI — v18.392.0 (contatore locale: v18.388.0)

   Ogni browser conta i byte di risposta di ogni chiamata a Supabase (REST, RPC, Edge
   Functions, Auth) e li invia ogni minuto alla tabella egress_log con la RPC egress_registra
   (migrazione 20261210_egress_log.sql). Un bucket = ora + utente + voce + schermata + funzione
   JS che ha fatto la chiamata. L'admin vede tutti gli utenti in
   Amministrazione → Manutenzione → 📊 Egress: totali, per voce, e per ogni voce chi la usa,
   quale attività la esegue e quando.

   Come si sa «quale attività»:
   - schermata = quella visibile al momento della chiamata (egSchermo);
   - funzione = nomi delle funzioni dell'app nello stack della chiamata. I builder di
     supabase-js sono thenable: dentro fetch lo stack non contiene più il chiamante, quindi
     lo stack si legge quando la query viene CREATA (from/rpc, egStrumenta) e si porta fino
     a egFetch nel frammento dell'URL (#eg=…, il browser non lo invia). Per functions.invoke
     l'etichetta passa per nome di funzione (_egFn). Le chiamate fatte direttamente con
     egFetch (assistente AI in streaming, Auth) leggono lo stack in egFetch.

   Limiti:
   - non conta il Realtime (websocket) né i servizi esterni (GitHub, Open-Meteo, Nominatim,
     OSRM): non vanno su Supabase;
   - conta solo i browser con questa versione; i byte sono quelli della risposta (Content-Length
     o, se manca, il corpo di una copia della risposta); l'upload non è egress;
   - la chiamata che invia il registro (egress_registra) non si conta.
   Il client Supabase usa egFetch come fetch e viene strumentato da egStrumenta (sb-admin.js).
   ===================================================================== */

const EG_BUFFER = 'eg_buffer_v2';   // byte non ancora inviati (sopravvivono a una chiusura della pagina)
const EG_INVIO_MS = 300000;         // ogni quanto si invia il registro (5 min: ogni invio è una RPC in più per utente)
const EG_PAUSA_ERRORE_MS = 600000;  // dopo un errore (es. migrazione mancante) si riprova dopo 10 minuti
const EG_MAX_VOCI = 1500;           // tetto del buffer in memoria
const EG_RPC_INVIO = 'egress_registra';

const _eg = { buf: new Map(), inVolo: false, pausa: 0, caricato: false, errore: '' };
const _egFn = {};                   // nome Edge Function → ultima etichetta { s, o }

function egGiorno(d) {
  const x = d || new Date();
  return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
}

// Chiave di una richiesta: 'tabella:nome', 'rpc:nome', 'funzione:nome', 'auth', 'storage', 'altro:host'
function egChiave(url) {
  let u;
  try { u = new URL(String(url), location.href); } catch (_) { return 'altro:?'; }
  const p = u.pathname;
  let m = p.match(/^\/rest\/v1\/rpc\/([^/?]+)/);
  if (m) return 'rpc:' + m[1];
  m = p.match(/^\/rest\/v1\/([^/?]+)/);
  if (m) return 'tabella:' + m[1];
  m = p.match(/^\/functions\/v1\/([^/?]+)/);
  if (m) return 'funzione:' + m[1];
  if (p.indexOf('/auth/v1/') === 0) return 'auth';
  if (p.indexOf('/storage/v1/') === 0) return 'storage';
  return 'altro:' + u.host;
}

/* ---------------------------- attività della chiamata ---------------------------- */

// Schermata (e sezione) visibile ora, in forma breve e stabile.
function egSchermo() {
  const nascosto = id => { const el = id === 'main' ? document.querySelector('main') : document.getElementById(id); return !el || el.classList.contains('hidden'); };
  try {
    if (!nascosto('screen-weekly')) return 'Pianificazione › ' + (typeof _pwActiveTab !== 'undefined' ? _pwActiveTab : '?');
    if (!nascosto('screen-mappa')) return 'Mappa';
    if (!nascosto('screen-programmazione')) return 'Programmazione';
    if (!nascosto('screen-logistica')) return 'Logistica';
    if (!nascosto('screen-admin')) return 'Amministrazione';
    if (!nascosto('main')) return 'Dashboard' + (typeof _dbTab !== 'undefined' && _dbTab ? ' › ' + _dbTab : '');
  } catch (_) { /* il contatore non deve mai rompere una richiesta */ }
  return 'Accesso';
}

// Nomi delle funzioni dell'app nello stack, dalla più vicina alla chiamata. `salta` = frame
// iniziali da scartare (la funzione stessa e il wrapper che la chiama).
function egFunzioni(salta) {
  const vecchio = Error.stackTraceLimit;
  let stack = '';
  try { Error.stackTraceLimit = 30; stack = new Error().stack || ''; } finally { Error.stackTraceLimit = vecchio; }
  const nomi = [];
  const righe = stack.split('\n').slice(1 + (salta || 0));
  for (let i = 0; i < righe.length && nomi.length < 3; i++) {
    const m = righe[i].match(/^\s*at (?:async )?(?:new )?([^\s(]+) \((.+):\d+:\d+\)\s*$/);
    if (!m || m[2].indexOf(location.origin) !== 0) continue;           // solo codice dell'app (non CDN, non estensioni)
    let n = m[1].replace(/^(?:Object|Array|Function|Window|Promise)\./, '');
    if (!n || n.indexOf('<anonymous>') >= 0 || n === 'eval' || /^eg[A-Z]/.test(n) || /^client\./.test(n)) continue;
    if (nomi.indexOf(n) < 0) nomi.push(n);
  }
  return nomi.join(' ‹ ');
}

function egEtichettaChiamata(salta) {
  return { s: egSchermo(), o: egFunzioni((salta || 0) + 1) };
}

/* ------------------------------ buffer e invio ------------------------------ */

function egCarica() {
  if (_eg.caricato) return;
  _eg.caricato = true;
  try {
    const raw = localStorage.getItem(EG_BUFFER);
    if (raw) JSON.parse(raw).forEach(r => egUnisci(_eg.buf, r));
    localStorage.removeItem(EG_BUFFER);
  } catch (_) { /* buffer corrotto: si ricomincia */ }
}

function egChiaveBucket(r) { return r.h + '|' + r.k + '|' + r.s + '|' + r.o; }

function egUnisci(mappa, r) {
  const k = egChiaveBucket(r);
  const e = mappa.get(k);
  if (e) { e.b += r.b; e.n += r.n; if (r.u > e.u) e.u = r.u; }
  else mappa.set(k, { h: r.h, k: r.k, s: r.s, o: r.o, b: r.b, n: r.n, u: r.u });
}

function egRegistra(url, byte, etichetta) {
  const k = egChiave(url);
  if (k === 'rpc:' + EG_RPC_INVIO) return;
  egCarica();
  const ora = Date.now();
  const et = etichetta || { s: egSchermo(), o: '' };
  egUnisci(_eg.buf, {
    h: Math.floor(ora / 3600000) * 3600000, k: k, s: et.s || '', o: et.o || '',
    b: Math.max(0, Number(byte) || 0), n: 1, u: ora,
  });
  if (_eg.buf.size > EG_MAX_VOCI) {                 // buffer troppo pieno (invio fermo): si perdono i più vecchi
    const chiavi = Array.from(_eg.buf.keys());
    chiavi.slice(0, chiavi.length - EG_MAX_VOCI).forEach(c => _eg.buf.delete(c));
  }
}

function egPersisti() {
  if (!_eg.buf.size) return;
  try { localStorage.setItem(EG_BUFFER, JSON.stringify(Array.from(_eg.buf.values()))); } catch (_) { /* quota piena: si perde solo il conteggio */ }
}

// Invia il buffer. `forza` ignora la pausa dopo un errore (apertura del pannello admin).
async function egInvia(forza) {
  egCarica();
  if (_eg.inVolo || !_eg.buf.size) return;
  if (!forza && Date.now() < _eg.pausa) return;
  if (typeof _sbClient === 'undefined' || !_sbClient) return;
  _eg.inVolo = true;
  const righe = Array.from(_eg.buf.values()).slice(0, 400);
  righe.forEach(r => _eg.buf.delete(egChiaveBucket(r)));
  try {
    const { data } = await _sbClient.auth.getSession();
    if (!data || !data.session) { righe.forEach(r => egUnisci(_eg.buf, r)); return; }   // non ancora loggato
    const { error } = await _sbClient.rpc(EG_RPC_INVIO, { p_righe: righe });
    if (error) throw error;
    _eg.errore = '';
  } catch (e) {
    righe.forEach(r => egUnisci(_eg.buf, r));
    _eg.errore = (e && e.message) || String(e);
    _eg.pausa = Date.now() + EG_PAUSA_ERRORE_MS;
  } finally {
    _eg.inVolo = false;
  }
}

setInterval(() => { egInvia(false); }, EG_INVIO_MS);
window.addEventListener('pagehide', egPersisti);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') egPersisti(); });

/* ------------------------------- fetch e client ------------------------------- */

function egHash(et) { return '#eg=' + encodeURIComponent(JSON.stringify([et.s, et.o])); }

function egLeggiHash(url) {
  const i = url.indexOf('#eg=');
  if (i < 0) return null;
  try { const a = JSON.parse(decodeURIComponent(url.slice(i + 4))); return { s: String(a[0] || ''), o: String(a[1] || '') }; } catch (_) { return null; }
}

// Sostituto di fetch per il client Supabase. Misura solo la risposta: l'upload
// (ingresso) non è egress. Non ritarda mai la risposta all'app.
async function egFetch(input, init) {
  let url = '', et = null;
  try {
    url = typeof input === 'string' ? input : (input && input.url) || '';
    et = egLeggiHash(url);
    if (et) { input = typeof input === 'string' ? url.slice(0, url.indexOf('#eg=')) : input; url = url.slice(0, url.indexOf('#eg=')); }
    const k = egChiave(url);
    if (!et && k.indexOf('funzione:') === 0) et = _egFn[k.slice(9)] || null;
    if (!et && k !== 'rpc:' + EG_RPC_INVIO) et = egEtichettaChiamata(1);   // chiamata diretta: lo stack è ancora quello del chiamante
  } catch (_) { /* il contatore non deve mai rompere una richiesta */ }
  const res = await fetch(input, init);
  try {
    const cl = parseInt(res.headers.get('content-length'), 10);
    if (!isNaN(cl)) egRegistra(url, cl, et);
    else res.clone().arrayBuffer().then(b => egRegistra(url, b.byteLength, et)).catch(() => {});
  } catch (_) { /* il contatore non deve mai rompere una richiesta */ }
  return res;
}

// Dopo createClient: from/rpc/functions.invoke registrano QUI chi li chiama (stack sincrono).
function egStrumenta(client) {
  if (!client || client._egStrumentato) return client;
  client._egStrumentato = true;
  try {
    const from0 = client.from.bind(client);
    client.from = function (rel) {
      const b = from0(rel);
      try { if (b && b.url && typeof b.url.hash === 'string') b.url.hash = egHash(egEtichettaChiamata(1)); } catch (_) {}
      return b;
    };
    const rpc0 = client.rpc.bind(client);
    client.rpc = function (nome, args, opz) {
      const b = rpc0(nome, args, opz);
      try { if (nome !== EG_RPC_INVIO && b && b.url && typeof b.url.hash === 'string') b.url.hash = egHash(egEtichettaChiamata(1)); } catch (_) {}
      return b;
    };
    // `functions` è un getter che crea un nuovo FunctionsClient a ogni accesso: si avvolge il getter.
    const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(client), 'functions');
    if (desc && desc.get) {
      Object.defineProperty(client, 'functions', {
        configurable: true,
        get() {
          const f = desc.get.call(client);
          if (f && f.invoke && !f._egStrumentato) {
            f._egStrumentato = true;
            const inv = f.invoke.bind(f);
            f.invoke = function (nome, opz) {
              try { _egFn[nome] = egEtichettaChiamata(1); } catch (_) {}
              return inv(nome, opz);
            };
          }
          return f;
        },
      });
    }
  } catch (e) { console.warn('Contatore egress: strumentazione non riuscita', e); }
  return client;
}

/* --------------------------- pannello (solo admin) --------------------------- */

const _egUi = {
  giorni: 7, utente: '', dati: null, carica: false, errore: '',
  sel: null, det: null, detCarica: false, detErrore: '', detCache: {},
};

function egTxt(b) {
  const n = Number(b) || 0;
  const s = (x, d) => x.toFixed(d).replace('.', ',');
  if (n >= 1048576) return s(n / 1048576, n >= 10 * 1048576 ? 1 : 2) + ' MB';
  if (n >= 1024) return s(n / 1024, 0) + ' kB';
  return n + ' B';
}

function egEtichetta(k) {
  if (k.indexOf('tabella:') === 0) return 'Tabella <b>' + esc(k.slice(8)) + '</b>';
  if (k.indexOf('rpc:') === 0) return 'Funzione SQL <b>' + esc(k.slice(4)) + '</b>';
  if (k.indexOf('funzione:') === 0) return 'Edge Function <b>' + esc(k.slice(9)) + '</b>';
  if (k === 'auth') return 'Accesso (Auth)';
  if (k === 'storage') return 'Storage';
  return esc(k);
}

function egUtenteHtml(email) {
  const e = String(email || '');
  return '<span title="' + esc(e) + '">' + esc(e.split('@')[0]) + '</span>';
}

function egQuando(iso, conMinuti) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const p = n => String(n).padStart(2, '0');
  return p(d.getDate()) + '/' + p(d.getMonth() + 1) + ' ' + p(d.getHours()) + ':' + (conMinuti ? p(d.getMinutes()) : '00');
}

function egErroreTesto(e) {
  const m = (e && e.message) || String(e);
  if (/egress_riepilogo|egress_dettaglio|egress_log|schema cache|PGRST202|42P01/i.test(m + ' ' + ((e && e.code) || ''))) {
    return 'Manca la migrazione supabase/migrations/20261210_egress_log.sql: va eseguita su Supabase, poi «↻ Aggiorna».';
  }
  return m;
}

function egApri() {
  egRenderPannello();
  if (!_egUi.dati && !_egUi.carica) egCaricaDati();
}

async function egCaricaDati() {
  if (_egUi.carica) return;
  _egUi.carica = true; _egUi.errore = '';
  egRenderPannello();
  try {
    await egInvia(true);   // prima i byte di questo browser, così compaiono subito
    const { data, error } = await _sbClient.rpc('egress_riepilogo', { p_giorni: _egUi.giorni, p_utente: _egUi.utente || null });
    if (error) throw error;
    _egUi.dati = data;
  } catch (e) {
    _egUi.errore = egErroreTesto(e);
  }
  _egUi.carica = false;
  egRenderPannello();
  if (_egUi.sel && !_egUi.errore) egCaricaDettaglio(_egUi.sel);
}

async function egCaricaDettaglio(k) {
  const ck = k + '|' + _egUi.giorni + '|' + _egUi.utente;
  if (_egUi.detCache[ck]) { _egUi.det = _egUi.detCache[ck]; _egUi.detErrore = ''; egRenderPannello(); return; }
  _egUi.det = null; _egUi.detCarica = true; _egUi.detErrore = '';
  egRenderPannello();
  try {
    const { data, error } = await _sbClient.rpc('egress_dettaglio', { p_giorni: _egUi.giorni, p_chiave: k, p_utente: _egUi.utente || null });
    if (error) throw error;
    _egUi.detCache[ck] = data;
    if (_egUi.sel === k) _egUi.det = data;
  } catch (e) {
    if (_egUi.sel === k) _egUi.detErrore = egErroreTesto(e);
  }
  if (_egUi.sel === k) { _egUi.detCarica = false; egRenderPannello(); }
}

function egDettaglioHtml() {
  if (_egUi.detCarica) return '<div class="adm-vuoto">Carico il dettaglio…</div>';
  if (_egUi.detErrore) return '<div class="adm-vuoto">' + esc(_egUi.detErrore) + '</div>';
  const d = _egUi.det;
  if (!d) return '';
  const th = (t, dx) => '<th' + (dx ? ' style="text-align:right;"' : '') + '>' + t + '</th>';
  const num = v => '<td style="text-align:right;white-space:nowrap;">' + v + '</td>';
  const funz = o => o ? '<code>' + esc(o) + '</code>' : '<span class="adm-muto">interna / timer</span>';

  let h = '<div style="padding:6px 4px 10px;">';

  h += '<h5 style="margin:6px 0 4px;font-weight:600;">Chi la usa</h5>' +
    '<table class="adm-tab"><thead><tr>' + th('Utente') + th('Chiamate', 1) + th('Dati', 1) + th('Ultima chiamata') + '</tr></thead><tbody>' +
    (d.utenti || []).map(x => '<tr><td>' + egUtenteHtml(x.u) + '</td>' + num(x.n) + num(egTxt(x.b)) + '<td>' + egQuando(x.ultima, true) + '</td></tr>').join('') +
    '</tbody></table>';

  h += '<h5 style="margin:14px 0 4px;font-weight:600;">Quale attività la esegue</h5>' +
    '<div class="adm-nota" style="margin-bottom:6px;">Schermata aperta e funzioni dell\'app che hanno fatto la chiamata (dalla più vicina alla più lontana).</div>' +
    '<table class="adm-tab"><thead><tr>' + th('Schermata') + th('Funzione') + th('Utenti') + th('Chiamate', 1) + th('Dati', 1) + th('Ultima') + '</tr></thead><tbody>' +
    (d.attivita || []).map(x => '<tr><td>' + esc(x.s || '—') + '</td><td>' + funz(x.o) + '</td><td>' +
      (x.utenti || []).map(u => egUtenteHtml(u)).join(', ') + '</td>' + num(x.n) + num(egTxt(x.b)) + '<td>' + egQuando(x.ultima, true) + '</td></tr>').join('') +
    '</tbody></table>';

  h += '<h5 style="margin:14px 0 4px;font-weight:600;">Quando (ultime fasce orarie)</h5>' +
    '<table class="adm-tab"><thead><tr>' + th('Ora') + th('Utente') + th('Schermata') + th('Funzione') + th('Chiamate', 1) + th('Dati', 1) + '</tr></thead><tbody>' +
    (d.cronologia || []).map(x => '<tr><td style="white-space:nowrap;">' + egQuando(x.ora) + '</td><td>' + egUtenteHtml(x.u) + '</td><td>' + esc(x.s || '—') + '</td><td>' + funz(x.o) + '</td>' +
      num(x.n) + num(egTxt(x.b)) + '</tr>').join('') +
    '</tbody></table>';

  return h + '</div>';
}

function egPannelloHtml() {
  let h = '<div class="adm-nota" style="margin-bottom:12px;">Quanti byte scaricano da Supabase i browser di <b>tutti gli utenti</b> (versione ≥ 18.392.0), per tabella e per funzione. ' +
    'Clicca una voce per vedere chi la usa, quale attività la esegue e quando. Misura le risposte (non il Realtime né i servizi esterni): serve a decidere cosa ottimizzare, ' +
    'non è il conteggio ufficiale di Supabase. I dati si inviano ogni minuto e si cancellano dopo 45 giorni.</div>';

  const utentiTutti = (_egUi.dati && _egUi.dati.utenti) || [];
  const utentiOpz = utentiTutti.map(u => u.u).sort();
  if (_egUi.utente && utentiOpz.indexOf(_egUi.utente) < 0) utentiOpz.unshift(_egUi.utente);

  h += '<div class="adm-bar" style="padding:0 0 10px;">' +
    '<select class="adm-input" data-adm-in="eg-periodo" title="Periodo">' +
      [[1, 'Oggi'], [7, 'Ultimi 7 giorni'], [30, 'Ultimi 30 giorni']].map(p => '<option value="' + p[0] + '"' + (_egUi.giorni === p[0] ? ' selected' : '') + '>' + p[1] + '</option>').join('') +
    '</select>' +
    '<select class="adm-input" data-adm-in="eg-utente" title="Utente" style="max-width:260px;">' +
      '<option value="">Tutti gli utenti</option>' +
      utentiOpz.map(e => '<option value="' + esc(e) + '"' + (_egUi.utente === e ? ' selected' : '') + '>' + esc(e) + '</option>').join('') +
    '</select>' +
    '<button type="button" class="adm-btn" style="margin-left:auto;" data-adm-az="eg-ricarica" title="Rileggi i dati">↻ Aggiorna</button>' +
    '</div>';

  if (_egUi.errore) return h + '<div class="adm-vuoto">' + esc(_egUi.errore) + '</div>';
  if (!_egUi.dati) return h + '<div class="adm-vuoto">' + (_egUi.carica ? 'Carico i dati…' : 'Nessun dato.') + '</div>';

  const d = _egUi.dati;
  const giorni = d.giorni || [];
  const oggiRiga = giorni.find(x => x.g === egGiorno());
  let totB = 0, totN = 0;
  giorni.forEach(x => { totB += x.b; totN += x.n; });
  const nomeP = _egUi.giorni === 1 ? 'Oggi' : 'Ultimi ' + _egUi.giorni + ' giorni';

  h += '<div class="adm-grid">' +
    '<div class="adm-card"><div class="adm-card-lbl">Oggi' + (_egUi.utente ? ' · ' + esc(_egUi.utente.split('@')[0]) : '') + '</div><div class="adm-card-val">' + egTxt(oggiRiga ? oggiRiga.b : 0) + '</div>' +
      '<div class="adm-card-sub">' + (oggiRiga ? oggiRiga.n : 0) + ' chiamate</div></div>' +
    '<div class="adm-card"><div class="adm-card-lbl">' + nomeP + (_egUi.utente ? ' · ' + esc(_egUi.utente.split('@')[0]) : '') + '</div><div class="adm-card-val">' + egTxt(totB) + '</div>' +
      '<div class="adm-card-sub">' + totN + ' chiamate</div></div>' +
    '<div class="adm-card"><div class="adm-card-lbl">Utenti con attività</div><div class="adm-card-val">' + utentiTutti.length + '</div>' +
      '<div class="adm-card-sub">' + nomeP.toLowerCase() + '</div></div>' +
    '</div>';

  const chiavi = d.chiavi || [];
  if (!chiavi.length) {
    h += '<div class="adm-vuoto">Nessuna chiamata registrata in questo periodo.</div>';
  } else {
    const max = chiavi[0].b;
    h += '<h4 style="margin:14px 0 6px;">Per tabella e funzione</h4>' +
      '<table class="adm-tab"><thead><tr><th>Voce</th><th style="text-align:right;">Utenti</th><th style="text-align:right;">Chiamate</th><th style="text-align:right;">Dati</th><th>Ultima</th><th style="width:22%;">Quota</th></tr></thead><tbody>' +
      chiavi.slice(0, 60).map(x => {
        const aperto = _egUi.sel === x.k;
        return '<tr class="adm-cl' + (aperto ? ' adm-sel' : '') + '" data-adm-az="eg-riga" data-k="' + esc(x.k) + '">' +
          '<td>' + (aperto ? '▾ ' : '▸ ') + egEtichetta(x.k) + '</td>' +
          '<td style="text-align:right;">' + x.utenti + '</td>' +
          '<td style="text-align:right;">' + x.n + '</td>' +
          '<td style="text-align:right;">' + egTxt(x.b) + '</td>' +
          '<td style="white-space:nowrap;">' + egQuando(x.ultima, true) + '</td>' +
          '<td><div style="height:6px;border-radius:3px;background:var(--accent);width:' + (max ? Math.max(2, Math.round(100 * x.b / max)) : 0) + '%;"></div></td>' +
          '</tr>' +
          (aperto ? '<tr><td colspan="6" style="background:var(--zebra);">' + egDettaglioHtml() + '</td></tr>' : '');
      }).join('') +
      '</tbody></table>';
  }

  if (utentiTutti.length) {
    const maxU = utentiTutti[0].b;
    h += '<h4 style="margin:18px 0 6px;">Per utente <span class="adm-muto" style="font-weight:400;font-size:12px;">· clic su un utente per filtrare tutto il pannello</span></h4>' +
      '<table class="adm-tab"><thead><tr><th>Utente</th><th style="text-align:right;">Chiamate</th><th style="text-align:right;">Dati</th><th>Ultima chiamata</th><th style="width:22%;">Quota</th></tr></thead><tbody>' +
      utentiTutti.map(x => '<tr class="adm-cl' + (_egUi.utente === x.u ? ' adm-sel' : '') + '" data-adm-az="eg-utente-filtra" data-u="' + esc(x.u) + '">' +
        '<td>' + esc(x.u) + '</td><td style="text-align:right;">' + x.n + '</td><td style="text-align:right;">' + egTxt(x.b) + '</td>' +
        '<td style="white-space:nowrap;">' + egQuando(x.ultima, true) + '</td>' +
        '<td><div style="height:6px;border-radius:3px;background:var(--accent);width:' + (maxU ? Math.max(2, Math.round(100 * x.b / maxU)) : 0) + '%;"></div></td></tr>').join('') +
      '</tbody></table>';
  }

  if (giorni.length) {
    h += '<h4 style="margin:18px 0 6px;">Per giorno</h4>' +
      '<table class="adm-tab"><thead><tr><th>Giorno</th><th style="text-align:right;">Chiamate</th><th style="text-align:right;">Dati</th></tr></thead><tbody>' +
      giorni.slice().reverse().map(x => '<tr><td>' + esc(x.g) + '</td><td style="text-align:right;">' + x.n + '</td><td style="text-align:right;">' + egTxt(x.b) + '</td></tr>').join('') +
      '</tbody></table>';
  }
  return h;
}

function egRenderPannello() {
  const root = document.getElementById('adm-man-egress');
  if (!root) return;
  root.innerHTML = egPannelloHtml();
}

// Le azioni (eg-periodo, eg-utente, eg-ricarica, eg-riga, eg-utente-filtra) sono registrate in
// admin-manutenzione.js: ADM_AZIONI è dichiarato più avanti, in admin.js.
function egImpostaFiltri(giorni, utente) {
  if (giorni !== undefined) _egUi.giorni = giorni;
  if (utente !== undefined) _egUi.utente = utente;
  _egUi.dati = null; _egUi.det = null; _egUi.detCache = {};
  egCaricaDati();
}

function egSelezionaVoce(k) {
  _egUi.sel = _egUi.sel === k ? null : k;
  _egUi.det = null; _egUi.detErrore = '';
  if (_egUi.sel) egCaricaDettaglio(_egUi.sel); else egRenderPannello();
}
