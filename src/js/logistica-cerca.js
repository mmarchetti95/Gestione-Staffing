/* ==================== LOGISTICA: CERCA ALLOGGI VICINO AL CANTIERE ====================
   Modal #lg-cerca-modal (z-index 99968: sopra «Assegna alloggio» 99960 e «Strutture» 99965,
   da cui si apre). Prefisso lgC*.
   - Nessuna ricerca dentro l'app: la cerca la fanno Google Maps e Booking.com, aperti in
     una nuova scheda già centrati sul cantiere (Booking con date e persone impostate).
     OpenStreetMap/Overpass è stato tolto (v18.338.0, scelta dell'utente): i server gratuiti
     erano spesso sovraccarichi (502/timeout) e l'elenco era incompleto. Google Places
     richiederebbe una chiave con fatturazione: scartato per ora.
   - Booking.com NON si può incorporare (blocca gli iframe) e non ha un'API di ricerca libera:
     i link usano parametri dell'URL non ufficiali (ss, checkin, checkout, group_adults,
     no_rooms; dal v18.340.0 anche dest_type=latlong + latitude/longitude = ricerca intorno al
     cantiere, order=distance_from_search = più vicine prima, nflt=price=EUR-0-N-1 = budget a
     notte, verificati il 02/12/2026) — se Booking li cambia, va aggiornata solo lgBookingUrl.
   - Google Maps non accetta date né prezzo dal link (provato: «hotel sotto 80 euro» viene
     ignorato): si apre centrato sul cantiere e i filtri si mettono lì. Il suo embed senza
     chiave funzionerebbe in un iframe, ma l'utente ha preferito la nuova scheda (v18.340.0).
   - Elenco e mappa = strutture della nostra anagrafica (lg_struttura) entro il raggio, con
     le notti già fatte; «＋ Nuova struttura» apre il modulo dell'anagrafica per inserire
     quella trovata su Google Maps/Booking (coordinate incollabili da Google Maps). */

const LG_C_RAGGI = [5, 10, 20, 30, 50];

let _lgC = null;
let _lgCMap = null, _lgCLayer = null;
let _lgCUsi = null;            // struttura_id -> notti (tutte le settimane), letto all'apertura

/* URL di ricerca Booking.com con date e persone. ss = testo libero (comune o nome struttura).
   zona (facoltativa) = { lat, lng, prezzoMax }: cerca intorno al punto, più vicine prima e,
   con prezzoMax (€ a camera a notte), il budget. Booking applica il budget al prezzo a notte
   dell'intera prenotazione, quindi va moltiplicato per le camere. */
function lgBookingUrl(ss, c, zona) {
  const camere = Math.max(1, c.camere || 1);
  const p = new URLSearchParams({
    ss: ss, checkin: c.checkin, checkout: c.checkout,
    group_adults: String(Math.max(1, c.adulti || 1)), no_rooms: String(camere),
    group_children: '0',
  });
  if (zona && zona.lat != null && zona.lng != null) {
    p.set('dest_type', 'latlong');
    p.set('latitude', zona.lat.toFixed(5));
    p.set('longitude', zona.lng.toFixed(5));
    p.set('order', 'distance_from_search');
  }
  if (zona && zona.prezzoMax > 0) {
    p.set('nflt', 'price=EUR-0-' + Math.round(zona.prezzoMax * camere) + '-1');
    p.set('selected_currency', 'EUR');
  }
  return 'https://www.booking.com/searchresults.it.html?' + p.toString();
}
/* Ricerca «hotel» su Google Maps centrata sul cantiere (stesso URL che genera Google Maps
   quando si cerca su un punto della mappa); zoom 14 = il paese e i dintorni, così l'elenco
   parte da quelli vicini. Nuova scheda, nessuna chiave. */
function lgGoogleZonaUrl(p, cosa) {
  return 'https://www.google.com/maps/search/' + encodeURIComponent(cosa || 'hotel') + '/@' + p.lat.toFixed(5) + ',' + p.lng.toFixed(5) + ',14z';
}
const LG_C_PREZZO_KEY = 'lg_c_prezzo_max';
function _lgCPrezzoLeggi() { try { return Math.max(0, Number(localStorage.getItem(LG_C_PREZZO_KEY)) || 0); } catch (_) { return 0; } }
function _lgCPrezzoSalva(v) { try { if (v > 0) localStorage.setItem(LG_C_PREZZO_KEY, String(v)); else localStorage.removeItem(LG_C_PREZZO_KEY); } catch (_) {} }
/* Scheda della struttura su Google Maps: per nome + comune (apre la scheda con recensioni e
   telefono); senza comune, il punto salvato. */
function _lgCMapsUrl(s) {
  const q = s.comune ? s.nome + ', ' + s.comune : (s.lat != null && s.lng != null ? s.lat + ',' + s.lng : s.nome + ', ' + _lgCPunto().nome);
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
}

/* ----- Apertura ----- */

/* ctx: { voci: [{cantiere}], checkin, checkout, adulti, camere, onScelta } */
function lgCercaApri(ctx) {
  ctx = ctx || {};
  // Punti = cantieri localizzati, più frequenti prima
  const conta = new Map();
  (ctx.voci || []).forEach(v => {
    const k = _lgNorm(v.cantiere);
    if (!k) return;
    const e = conta.get(k) || { nome: v.cantiere, n: 0 };
    e.n++;
    conta.set(k, e);
  });
  const punti = [...conta.values()].sort((a, b) => b.n - a.n)
    .map(e => { const g = _lgGeoCantiere(e.nome); return g ? { nome: e.nome, lat: g.lat, lng: g.lng } : null; })
    .filter(Boolean);
  const lun = _lgDataNotte(0), ven = _lgDataNotte(4);
  _lgC = {
    punti, puntoIdx: 0, raggio: 20, cerca: '',
    checkin: ctx.checkin || lun, checkout: ctx.checkout || ven,
    adulti: ctx.adulti || 2, camere: ctx.camere || ctx.adulti || 2,
    prezzoMax: _lgCPrezzoLeggi(),
    onScelta: ctx.onScelta || null, sel: null,
  };
  _lgCScheletro();
  if (!_lgCUsi && _sbClient && _sbUser) {
    _sbClient.from(LG_T_PERNOTTO).select('struttura_id').range(0, 19999).then(({ data }) => {
      _lgCUsi = {};
      (data || []).forEach(r => { _lgCUsi[r.struttura_id] = (_lgCUsi[r.struttura_id] || 0) + 1; });
      if (_lgC) _lgCRenderLista();
    });
  }
  if (!_lg.strutture) lgCaricaStrutture(true).then(() => { if (_lgC) _lgCAggiorna(true); }).catch(() => {});
}

function _lgCPunto() { return (_lgC && _lgC.punti[_lgC.puntoIdx]) || { nome: '', lat: 0, lng: 0 }; }

function lgCChiudi() {
  _lgC = null;
  if (_lgCMap) { try { _lgCMap.remove(); } catch (_) {} _lgCMap = null; _lgCLayer = null; }
  _lgModalChiudi('lg-cerca-modal');
}

/* «＋ Nuova struttura»: chiude la ricerca e apre il modulo dell'anagrafica. Se la ricerca era
   aperta da «Strutture» si torna lì (form), altrimenti si apre Strutture con la stessa
   callback di scelta, così la struttura salvata finisce nell'assegnazione. */
function lgCNuovaStruttura() {
  if (!_lgC) return;
  const cb = _lgC.onScelta;
  lgCChiudi();
  if (_lgStr) _lgStrForm(null);
  else lgApriStrutture({ nuova: true, onScelta: cb });
}

/* ----- Risultati: anagrafica nel raggio ----- */

function _lgCRisultati() {
  const p = _lgCPunto();
  const q = _lgNorm(_lgC.cerca);
  return (_lg.strutture || [])
    .filter(s => s.attiva && s.lat != null && s.lng != null)
    .map(s => ({ s, km: haversineKm(p.lat, p.lng, s.lat, s.lng) }))
    .filter(r => r.km <= _lgC.raggio)
    .filter(r => !q || _lgNorm(r.s.nome + ' ' + (r.s.comune || '') + ' ' + (r.s.indirizzo || '')).indexOf(q) >= 0)
    .sort((a, b) => a.km - b.km);
}

/* ----- Render ----- */

function _lgCScheletro() {
  const el = _lgModalEl('lg-cerca-modal', 99968);
  const c = _lgC;
  const puntiOpt = c.punti.map((p, i) => '<option value="' + i + '">' + esc(p.nome) + '</option>').join('');
  el.innerHTML =
    '<div class="lg-modal-box" style="max-width:1180px;height:calc(100vh - 32px);">' +
      '<div class="lg-m-head"><div><div class="lg-m-tit">🔎 Cerca alloggi vicino al cantiere</div>' +
        '<div class="lg-m-sub">La ricerca si fa su Booking.com e Google Maps, in una nuova scheda già centrata sul cantiere (su Booking le più vicine per prime). Qui sotto le strutture della nostra anagrafica nel raggio.</div></div>' +
        '<button class="lg-x" data-lgc="chiudi" title="Chiudi">✕</button></div>' +
      (c.punti.length ? (
      '<div class="lg-c-filtri lg-c-booking">' +
        '<label>Vicino a <select class="lg-input" data-lgc-campo="punto">' + puntiOpt + '</select></label>' +
        '<label>Arrivo <input class="lg-input" type="date" data-lgc-campo="checkin" value="' + esc(c.checkin) + '"></label>' +
        '<label>Partenza <input class="lg-input" type="date" data-lgc-campo="checkout" value="' + esc(c.checkout) + '"></label>' +
        '<label>Persone <input class="lg-input" type="number" min="1" max="30" data-lgc-campo="adulti" value="' + c.adulti + '" style="width:60px;"></label>' +
        '<label>Camere <input class="lg-input" type="number" min="1" max="30" data-lgc-campo="camere" value="' + c.camere + '" style="width:60px;"></label>' +
        '<label title="Prezzo massimo a camera a notte, in euro. Vale per Booking (dove viene moltiplicato per le camere, perché Booking filtra sul totale a notte); vuoto = nessun limite. Resta salvato in questo browser.">Max €/camera/notte <input class="lg-input" type="number" min="0" step="5" data-lgc-campo="prezzoMax" value="' + (c.prezzoMax || '') + '" placeholder="—" style="width:70px;"></label>' +
      '</div>' +
      '<div class="lg-c-filtri lg-c-cerca">' +
        '<button class="prg-btn prg-btn-pri" data-lgc="booking-zona" title="Apre Booking.com in una nuova scheda: strutture intorno al cantiere, le più vicine per prime, con date, persone, camere e prezzo massimo impostati qui sopra">🅱 Booking ↗</button>' +
        '<button class="prg-btn prg-btn-pri" data-lgc="google-zona" title="Apre Google Maps in una nuova scheda con gli hotel intorno al cantiere">🗺 Hotel su Google Maps ↗</button>' +
        '<button class="prg-btn" data-lgc="google-bnb" title="Apre Google Maps in una nuova scheda con B&B e affittacamere intorno al cantiere">🛏 B&B su Google Maps ↗</button>' +
        '<span class="lg-c-nota">Google Maps non riceve date né prezzo dal link: si impostano lì.</span>' +
      '</div>' +
      '<div class="lg-c-filtri">' +
        '<b>In anagrafica</b>' +
        '<label>Raggio <select class="lg-input" data-lgc-campo="raggio">' + LG_C_RAGGI.map(r => '<option value="' + r + '"' + (r === c.raggio ? ' selected' : '') + '>' + r + ' km</option>').join('') + '</select></label>' +
        '<input class="lg-input" type="search" data-lgc-campo="cerca" placeholder="Nome…" style="width:150px;">' +
        (lgPuoScrivere() ? '<button class="prg-btn" data-lgc="nuova" title="Inserisci in anagrafica una struttura trovata su Google Maps o Booking (puoi incollare le coordinate da Google Maps)">＋ Nuova struttura</button>' : '') +
      '</div>' +
      '<div class="lg-c-body">' +
        '<div class="lg-c-lista-wrap"><div id="lg-c-stato" class="lg-c-stato"></div><div id="lg-c-lista" class="lg-c-lista"></div></div>' +
        '<div id="lg-c-mappa" class="lg-c-mappa"></div>' +
      '</div>') :
      '<div class="lg-m-vuoto" style="padding:40px;">Nessun cantiere localizzato per questa ricerca: i cantieri della squadra non sono ancora geocodificati (riprova fra poco, la Logistica li cerca in background) oppure non ci sono giorni pianificati in Griglia.</div>') +
    '</div>';
  _lgCBind(el);
  if (c.punti.length) { _lgCRenderLista(); _lgCMappaCrea(); }
}

function _lgCBind(el) {
  if (el._lgLegato) return;
  el._lgLegato = true;
  el.addEventListener('click', (ev) => {
    if (ev.target === el) { lgCChiudi(); return; }
    if (!_lgC) return;
    const b = ev.target.closest('[data-lgc]');
    if (b) {
      const k = b.getAttribute('data-lgc');
      if (k === 'chiudi') lgCChiudi();
      else if (k === 'google-zona') window.open(lgGoogleZonaUrl(_lgCPunto(), 'hotel'), '_blank', 'noopener');
      else if (k === 'google-bnb') window.open(lgGoogleZonaUrl(_lgCPunto(), 'b&b affittacamere'), '_blank', 'noopener');
      else if (k === 'booking-zona') { const p = _lgCPunto(); window.open(lgBookingUrl(p.nome, _lgC, { lat: p.lat, lng: p.lng, prezzoMax: _lgC.prezzoMax }), '_blank', 'noopener'); }
      else if (k === 'nuova') lgCNuovaStruttura();
      else if (k === 'scegli') { const cb = _lgC.onScelta; const id = Number(b.getAttribute('data-id')); lgCChiudi(); if (cb) cb(id); }
      return;
    }
    const it = ev.target.closest('[data-lgc-item]');
    if (it && !ev.target.closest('a')) _lgCSeleziona(Number(it.getAttribute('data-lgc-item')), false);
  });
  el.addEventListener('change', (ev) => {
    if (!_lgC) return;
    const t = ev.target;
    const c = t.getAttribute('data-lgc-campo');
    if (c === 'punto') { _lgC.puntoIdx = Number(t.value); _lgC.sel = null; _lgCAggiorna(true); }
    else if (c === 'raggio') { _lgC.raggio = Number(t.value); _lgC.sel = null; _lgCAggiorna(true); }
    else if (c === 'checkin' || c === 'checkout') { _lgC[c] = t.value; _lgCRenderLista(); }
    else if (c === 'adulti' || c === 'camere') { _lgC[c] = Math.max(1, Number(t.value) || 1); _lgCRenderLista(); }
    else if (c === 'prezzoMax') { _lgC.prezzoMax = Math.max(0, Number(String(t.value).replace(',', '.')) || 0); _lgCPrezzoSalva(_lgC.prezzoMax); }
  });
  el.addEventListener('input', (ev) => {
    if (_lgC && ev.target.getAttribute('data-lgc-campo') === 'cerca') { _lgC.cerca = ev.target.value; _lgC.sel = null; _lgCAggiorna(); }
  });
}

/* centra = ricentra la mappa sul cerchio (solo al cambio di cantiere o raggio). */
function _lgCAggiorna(centra) {
  if (!_lgC) return;
  _lgCRenderLista();
  _lgCMappaDisegna(!!centra);
}

function _lgCRenderLista() {
  const lista = document.getElementById('lg-c-lista');
  const stato = document.getElementById('lg-c-stato');
  if (!lista || !_lgC) return;
  const p = _lgCPunto();
  if (!_lg.strutture) {
    stato.innerHTML = '⏳ Carico l\'anagrafica strutture…';
    lista.innerHTML = '';
    return;
  }
  const ris = _lgCRisultati();
  _lgC.ultimi = ris;
  stato.innerHTML = '<b>' + ris.length + '</b> ' + (ris.length === 1 ? 'struttura' : 'strutture') + ' in anagrafica entro ' + _lgC.raggio + ' km da ' + esc(p.nome);
  if (!ris.length) {
    lista.innerHTML = '<div class="lg-m-vuoto">Nessuna struttura della nostra anagrafica in questo raggio. Cerca su Google Maps o Booking qui sopra e inserisci quella scelta con «＋ Nuova struttura».</div>';
    return;
  }
  lista.innerHTML = ris.map((r, i) => {
    const s = r.s;
    const usi = _lgCUsi ? _lgCUsi[s.id] || 0 : 0;
    const sito = s.sito ? '<a href="' + esc(/^https?:\/\//i.test(s.sito) ? s.sito : 'https://' + s.sito) + '" target="_blank" rel="noopener">🌐 Sito</a>' : '';
    const tel = s.telefono ? '<a href="tel:' + esc(String(s.telefono).split(/[;,]/)[0].replace(/[^\d+]/g, '')) + '">☎ ' + esc(String(s.telefono).split(/[;,]/)[0]) + '</a>' : '';
    const mail = s.email ? '<a href="mailto:' + esc(s.email) + '">✉ ' + esc(s.email) + '</a>' : '';
    const azione = _lgC.onScelta ? '<button class="prg-btn prg-btn-pri" data-lgc="scegli" data-id="' + s.id + '">Scegli</button>' : '';
    return '<div class="lg-c-item anag' + (_lgC.sel === i ? ' on' : '') + '" data-lgc-item="' + i + '" id="lg-c-item-' + i + '">' +
      '<div class="lg-c-item-top"><div style="min-width:0;">' +
        '<div class="lg-m-str-nome">' + esc(s.nome) + (usi ? ' <span class="lg-tag" title="Notti già assegnate a questa struttura, tutte le settimane">' + usi + ' notti</span>' : '') + '</div>' +
        '<div class="lg-m-str-sub">' + esc(LG_TIPI[s.tipo] || '') + ' · <span class="lg-m-km' + (r.km > LG_KM_LONTANO ? ' lontano' : '') + '">📍 ' + r.km.toFixed(1).replace('.', ',') + ' km</span>' +
          (s.indirizzo || s.comune ? ' · ' + esc([s.indirizzo, s.comune].filter(Boolean).join(', ')) : '') + '</div>' +
      '</div><div class="lg-str-azioni">' + azione + '</div></div>' +
      '<div class="lg-c-link">' + [tel, mail, sito,
        '<a href="' + esc(lgBookingUrl(s.nome + ', ' + (s.comune || p.nome), _lgC)) + '" target="_blank" rel="noopener" title="Cerca questa struttura su Booking.com con le date e le persone impostate sopra">🅱 Booking ↗</a>',
        '<a href="' + esc(_lgCMapsUrl(s)) + '" target="_blank" rel="noopener">🗺 Google Maps ↗</a>'].filter(Boolean).join(' ') + '</div>' +
    '</div>';
  }).join('');
}

/* ----- Mappa ----- */

function _lgCMappaCrea() {
  const el = document.getElementById('lg-c-mappa');
  if (!el || typeof L === 'undefined') return;
  if (_lgCMap) { try { _lgCMap.remove(); } catch (_) {} }
  const p = _lgCPunto();
  _lgCMap = L.map(el, { zoomControl: true, attributionControl: true }).setView([p.lat, p.lng], 11);
  const strada = mapStreetLayer();
  strada.addTo(_lgCMap);
  if (typeof mapAddSatelliteToggle === 'function') mapAddSatelliteToggle(_lgCMap, strada);
  _lgCLayer = L.layerGroup().addTo(_lgCMap);
  setTimeout(() => { if (_lgCMap) { _lgCMap.invalidateSize(); _lgCMappaDisegna(true); } }, 60);
}

function _lgCMappaDisegna(centra) {
  if (!_lgCMap || !_lgCLayer || !_lgC) return;
  _lgCLayer.clearLayers();
  const p = _lgCPunto();
  const cerchio = L.circle([p.lat, p.lng], { radius: _lgC.raggio * 1000, color: temaColore('--accent'), weight: 1, fillOpacity: 0.04 }).addTo(_lgCLayer);
  L.circleMarker([p.lat, p.lng], { radius: 9, color: '#fff', weight: 2, fillColor: '#dc2626', fillOpacity: 1 })
    .bindTooltip('🏗 ' + esc(p.nome), { permanent: true, direction: 'top', offset: [0, -8] }).addTo(_lgCLayer);
  (_lgC.ultimi || []).forEach((r, i) => {
    const on = _lgC.sel === i;
    const s = r.s;
    const m = L.circleMarker([s.lat, s.lng], {
      radius: on ? 9 : 7, color: on ? '#0f172a' : '#fff', weight: on ? 3 : 1.5,
      fillColor: s.tipo === 'hotel' ? '#4f46e5' : s.tipo === 'bnb' ? '#d97706' : '#059669', fillOpacity: 0.95,
    }).bindTooltip(esc(s.nome) + ' · ' + r.km.toFixed(1).replace('.', ',') + ' km').addTo(_lgCLayer);
    m.on('click', () => _lgCSeleziona(i, true));
  });
  if (centra) {
    try { _lgCMap.fitBounds(cerchio.getBounds(), { padding: [10, 10] }); } catch (_) {}
  }
}

function _lgCSeleziona(i, daMappa) {
  if (!_lgC) return;
  _lgC.sel = i;
  _lgCRenderLista();
  _lgCMappaDisegna(false);
  const r = (_lgC.ultimi || [])[i];
  if (!r) return;
  if (daMappa) {
    // Scorre solo la colonna dell'elenco, mai il modal (vedi Ricerca squadre)
    const lista = document.getElementById('lg-c-lista');
    const it = document.getElementById('lg-c-item-' + i);
    if (lista && it) lista.scrollTop = it.offsetTop - lista.offsetTop - 8;
  } else if (_lgCMap) {
    _lgCMap.panTo([r.s.lat, r.s.lng]);
  }
}

Object.assign(HELP_TEXTS, {
  'lg-cerca': 'Cerca alloggi intorno al cantiere. «🗺 Hotel / B&B su Google Maps» e «🅱 Cerca su Booking nella zona» aprono la ricerca in una nuova scheda già centrata sul cantiere (Booking con date e persone impostate): l\'app non cerca da sola. Sotto, elenco e mappa delle strutture già nella nostra anagrafica nel raggio scelto, con le notti fatte. «＋ Nuova struttura» apre il modulo dell\'anagrafica per inserire quella trovata (coordinate incollabili da Google Maps). Scrive solo se salvi una nuova struttura.',
});
