/* =====================================================================
   CONTATORE EGRESS (solo lato browser) — v18.388.0

   Conta i byte di risposta di ogni chiamata che l'app fa a Supabase (REST, RPC,
   Edge Functions, Auth), per tabella / funzione e per giorno, in localStorage
   di questo browser. Serve a vedere DOVE va l'egress del piano Free prima di
   ottimizzare. Non scrive nulla su Supabase e non fa richieste di rete proprie.

   Dove si vede: Amministrazione → Manutenzione → 📊 Egress.

   Limiti:
   - non conta il traffico Realtime (websocket) né le richieste a servizi esterni
     (GitHub, Open-Meteo, Nominatim, OSRM): non vanno su Supabase;
   - ogni utente ha il suo contatore: l'admin vede solo il proprio browser;
   - se la risposta non dichiara Content-Length, si misura il corpo in una copia
     (clone) della risposta, senza ritardare l'app.
   Il client Supabase usa egFetch come fetch (sb-admin.js, sbInit).
   ===================================================================== */

const EG_CHIAVE = 'eg_contatore_v1';
const EG_GIORNI = 30;        // giorni conservati nel contatore
const EG_SALVA_MS = 4000;    // scritture in localStorage raggruppate

let _eg = null;              // { giorni: { 'AAAA-MM-GG': { b: { chiave: byte }, n: { chiave: chiamate } } } }
let _egTimer = null;

function egCarica() {
  if (_eg) return _eg;
  _eg = { giorni: {} };
  try {
    const raw = localStorage.getItem(EG_CHIAVE);
    if (raw) {
      const v = JSON.parse(raw);
      if (v && v.giorni && typeof v.giorni === 'object') _eg = v;
    }
  } catch (_) { /* contatore corrotto: si ricomincia da zero */ }
  return _eg;
}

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

function egPrune(c) {
  const limite = egGiorno(new Date(Date.now() - EG_GIORNI * 86400000));
  Object.keys(c.giorni).forEach(g => { if (g < limite) delete c.giorni[g]; });
}

function egRegistra(url, byte) {
  const b = Math.max(0, Number(byte) || 0);
  const k = egChiave(url);
  const c = egCarica();
  const oggi = egGiorno();
  const g = c.giorni[oggi] || (c.giorni[oggi] = { b: {}, n: {} });
  g.b[k] = (g.b[k] || 0) + b;
  g.n[k] = (g.n[k] || 0) + 1;
  if (!_egTimer) _egTimer = setTimeout(egSalva, EG_SALVA_MS);
}

function egSalva() {
  _egTimer = null;
  if (!_eg) return;
  egPrune(_eg);
  try { localStorage.setItem(EG_CHIAVE, JSON.stringify(_eg)); } catch (_) { /* quota piena: si perde solo il conteggio */ }
}

window.addEventListener('pagehide', () => {
  if (_egTimer) { clearTimeout(_egTimer); egSalva(); }
});

// Sostituto di fetch per il client Supabase. Misura solo la risposta: l'upload
// (ingresso) non è egress. Non ritarda mai la risposta all'app.
async function egFetch(input, init) {
  const res = await fetch(input, init);
  try {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    const cl = parseInt(res.headers.get('content-length'), 10);
    if (!isNaN(cl)) egRegistra(url, cl);
    else res.clone().arrayBuffer().then(b => egRegistra(url, b.byteLength)).catch(() => {});
  } catch (_) { /* il contatore non deve mai rompere una richiesta */ }
  return res;
}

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

function egRiepilogo(ultimi) {
  const c = egCarica();
  const agg = {};
  const perGiorno = [];
  let tot = 0, chiamate = 0;
  ultimi.forEach(g => {
    const d = c.giorni[g];
    let bg = 0, ng = 0;
    if (d) Object.keys(d.b).forEach(k => {
      const a = agg[k] || (agg[k] = { b: 0, n: 0 });
      const n = (d.n && d.n[k]) || 0;
      a.b += d.b[k]; a.n += n;
      bg += d.b[k]; ng += n;
    });
    tot += bg; chiamate += ng;
    perGiorno.push({ g: g, b: bg, n: ng });
  });
  const righe = Object.keys(agg).map(k => ({ k: k, b: agg[k].b, n: agg[k].n })).sort((x, y) => y.b - x.b);
  return { tot: tot, chiamate: chiamate, righe: righe, perGiorno: perGiorno };
}

function egPannelloHtml() {
  const ultimi = [];
  for (let i = 6; i >= 0; i--) ultimi.push(egGiorno(new Date(Date.now() - i * 86400000)));
  const r = egRiepilogo(ultimi);
  const oggi = r.perGiorno[r.perGiorno.length - 1];
  const max = r.righe.length ? r.righe[0].b : 0;

  let h = '<div class="adm-nota" style="margin-bottom:12px;">Quanti byte scarica questo browser da Supabase, per tabella e per funzione. ' +
    'Misura le risposte (non il Realtime né i servizi esterni) e conta solo questo browser: ogni utente ha il suo contatore. ' +
    'Serve a decidere cosa ottimizzare, non è il conteggio ufficiale di Supabase.</div>';

  h += '<div class="adm-grid">' +
    '<div class="adm-card"><div class="adm-card-lbl">Oggi</div><div class="adm-card-val">' + egTxt(oggi.b) + '</div>' +
      '<div class="adm-card-sub">' + oggi.n + ' chiamate</div></div>' +
    '<div class="adm-card"><div class="adm-card-lbl">Ultimi 7 giorni</div><div class="adm-card-val">' + egTxt(r.tot) + '</div>' +
      '<div class="adm-card-sub">' + r.chiamate + ' chiamate</div></div>' +
    '</div>';

  if (!r.righe.length) {
    h += '<div class="adm-vuoto">Nessuna chiamata registrata negli ultimi 7 giorni in questo browser.</div>';
  } else {
    h += '<h4 style="margin:14px 0 6px;">Per tabella e funzione (ultimi 7 giorni)</h4>' +
      '<table class="adm-tab"><thead><tr><th>Voce</th><th style="text-align:right;">Chiamate</th><th style="text-align:right;">Dati</th><th style="width:30%;">Quota</th></tr></thead><tbody>' +
      r.righe.slice(0, 40).map(x => '<tr>' +
        '<td>' + egEtichetta(x.k) + '</td>' +
        '<td style="text-align:right;">' + x.n + '</td>' +
        '<td style="text-align:right;">' + egTxt(x.b) + '</td>' +
        '<td><div style="height:6px;border-radius:3px;background:var(--accent);width:' + (max ? Math.max(2, Math.round(100 * x.b / max)) : 0) + '%;"></div></td>' +
        '</tr>').join('') +
      '</tbody></table>';
  }

  h += '<h4 style="margin:14px 0 6px;">Per giorno</h4>' +
    '<table class="adm-tab"><thead><tr><th>Giorno</th><th style="text-align:right;">Chiamate</th><th style="text-align:right;">Dati</th></tr></thead><tbody>' +
    r.perGiorno.slice().reverse().map(x => '<tr><td>' + esc(x.g) + '</td><td style="text-align:right;">' + x.n + '</td><td style="text-align:right;">' + egTxt(x.b) + '</td></tr>').join('') +
    '</tbody></table>';

  h += '<div style="margin-top:14px;display:flex;justify-content:flex-end;">' +
    '<button type="button" class="adm-btn" data-adm-az="eg-azzera">Azzera contatore</button></div>';
  return h;
}

function egRenderPannello() {
  const root = document.getElementById('adm-man-egress');
  if (!root) return;
  root.innerHTML = egPannelloHtml();
}

// Il bottone «Azzera» (data-adm-az="eg-azzera") è registrato in admin-manutenzione.js:
// ADM_AZIONI è dichiarato più avanti, in admin.js.
async function egAzzeraConferma() {
  const ok = await showConfirmAsync('Azzerare il contatore di questo browser? I conteggi di tutti i giorni vanno persi.', 'Azzera');
  if (!ok) return;
  _eg = { giorni: {} };
  egSalva();
  egRenderPannello();
}
