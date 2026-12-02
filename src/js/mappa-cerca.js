/* ===================== MAPPA: ALTEZZA A FINESTRA E «CERCA CANTIERE» ===================== */
/* v18.351.0.
   1) La Mappa sta tutta nella finestra, senza scorrere la pagina: mlAdattaAltezza misura
      dove inizia il layout (sotto header e banner, che non sono sempre alti uguali) e
      scrive --ml-alto su #screen-mappa; il CSS fa di .sn-main una colonna flex in cui la
      mappa (.ml-stage) prende lo spazio che resta. Aprire/chiudere i filtri, la barra della
      selezione o il menu ridotto cambia solo l'altezza della mappa, mai quella della pagina.
      Un ResizeObserver sulla mappa fa rimisurare Leaflet (invalidateSize) a ogni cambio.
   2) «Cerca cantiere» (#ml-cerca, viste Griglia e Jira e Programmazione): NON è un filtro.
      Cerca il nome fra i pin disegnati (_mlGroups, quindi dopo i filtri attivi), centra la
      mappa sul pin scelto con uno zoom che lascia vedere i vicini e lo evidenzia per qualche
      secondo con un alone. Nessuna scrittura, nessuna chiamata di rete. */

let _mlAltObs = null;
const _mlCerca = { ris: [], sel: -1, alone: null, aloneT: null };

function mlAdattaAltezza() {
  const scr = document.getElementById('screen-mappa');
  if (!scr || scr.classList.contains('hidden')) return;
  const lay = scr.querySelector('.sn-layout');
  if (!lay) return;
  const top = lay.getBoundingClientRect().top + window.scrollY;
  const pb = parseFloat(getComputedStyle(scr).paddingBottom) || 0;
  const h = Math.max(420, Math.floor(window.innerHeight - top - pb));
  scr.style.setProperty('--ml-alto', h + 'px');
}

/* Una sola volta (da mlInit, dopo aver creato la mappa). */
function mlAltezzaAggancia() {
  if (_mlAltObs) return;
  window.addEventListener('resize', mlAdattaAltezza);
  if (typeof ResizeObserver !== 'function') { _mlAltObs = true; return; }
  // Header e banner (sync, sola lettura) cambiano altezza: cambia dove inizia la Mappa.
  const sopra = new ResizeObserver(() => mlAdattaAltezza());
  ['app-header', 'sb-banner', 'readonly-banner'].forEach(id => {
    const el = document.getElementById(id);
    if (el) sopra.observe(el);
  });
  // La mappa cambia dimensione (filtri aperti/chiusi, menu ridotto, finestra): Leaflet
  // deve rimisurarsi, altrimenti restano zone grigie o pin spostati.
  let raf = 0;
  const mappa = new ResizeObserver(() => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => { if (_mlMap) _mlMap.invalidateSize({ pan: false }); });
  });
  const wrap = document.querySelector('#screen-mappa .ml-map-wrap');
  if (wrap) mappa.observe(wrap);
  _mlAltObs = { sopra, mappa };
}

/* ----- Cerca cantiere ----- */

function _mlCercaTrova(testo) {
  const q = caNorm(testo);
  if (!q) return [];
  const out = [];
  (_mlGroups || []).forEach((g, idx) => {
    const n = caNorm(g.cantiere);
    if (!n.includes(q)) return;
    if (!(g.geo || mlGeo(g.key))) return;   // senza posizione non c'è dove andare
    out.push({ g, idx, n, inizio: n.startsWith(q) });
  });
  out.sort((a, b) => (b.inizio - a.inizio) || a.n.localeCompare(b.n));
  return out.slice(0, 12);
}

function _mlCercaSotto(g) {
  const c = g.commesse;
  const comm = Array.isArray(c) || c instanceof Set ? [...c] : [];
  const n = Array.isArray(g.items) ? g.items.length : 0;
  const parti = [];
  if (comm.length) parti.push(comm.slice(0, 2).join(', ') + (comm.length > 2 ? ' +' + (comm.length - 2) : ''));
  if (n > 1) parti.push(n + (_mlFonte === 'prg' ? ' elementi' : ' voci'));
  return parti.join(' · ');
}

function mlCercaAggiorna() {
  const inp = document.getElementById('ml-cerca');
  const lista = document.getElementById('ml-cerca-lista');
  if (!inp || !lista) return;
  const testo = inp.value.trim();
  if (!testo) { lista.hidden = true; _mlCerca.ris = []; return; }
  _mlCerca.ris = _mlCercaTrova(testo);
  _mlCerca.sel = _mlCerca.ris.length ? 0 : -1;
  lista.innerHTML = _mlCerca.ris.length
    ? _mlCerca.ris.map((r, i) => {
        const sotto = _mlCercaSotto(r.g);
        return '<div class="ml-cerca-voce' + (i === 0 ? ' on' : '') + '" role="option" data-i="' + i + '">' +
          '<b>' + esc(r.g.cantiere) + '</b>' + (sotto ? '<span>' + esc(sotto) + '</span>' : '') + '</div>';
      }).join('')
    : '<div class="ml-cerca-vuoto">Nessun pin con questo nome' +
      (ML_FILTRI_ATTIVI.some(f => (!f.prg || _mlFonte === 'prg') && f.set().size) ? ' fra quelli filtrati' : '') + '.</div>';
  lista.hidden = false;
}

function _mlCercaEvidenzia(i) {
  const lista = document.getElementById('ml-cerca-lista');
  if (!lista) return;
  _mlCerca.sel = i;
  lista.querySelectorAll('.ml-cerca-voce').forEach(el => el.classList.toggle('on', Number(el.dataset.i) === i));
  const on = lista.querySelector('.ml-cerca-voce.on');
  if (on) on.scrollIntoView({ block: 'nearest' });
}

function mlCercaChiudi() {
  const lista = document.getElementById('ml-cerca-lista');
  if (lista) lista.hidden = true;
}

/* Centra la mappa sul pin: zoom almeno 10 (si vedono i comuni vicini), ma se si era già
   più vicini si resta a quello zoom. Il dettaglio non si apre: basta cliccare il pin. */
function mlCercaVai(i) {
  const r = _mlCerca.ris[i];
  if (!r || !_mlMap) return;
  const geo = r.g.geo || mlGeo(r.g.key);
  if (!geo) return;
  const inp = document.getElementById('ml-cerca');
  if (inp) { inp.value = r.g.cantiere; inp.blur(); }
  mlCercaChiudi();
  _mlMap.setView([geo.lat, geo.lng], Math.max(_mlMap.getZoom(), 10), { animate: true });
  if (_mlCerca.alone) { _mlCerca.alone.remove(); clearTimeout(_mlCerca.aloneT); }
  _mlCerca.alone = L.marker([geo.lat, geo.lng], {
    icon: L.divIcon({ className: 'ml-cerca-alone', html: '<span></span>', iconSize: [72, 72], iconAnchor: [36, 36] }),
    interactive: false, keyboard: false, zIndexOffset: -1000,
  }).addTo(_mlMap);
  _mlCerca.aloneT = setTimeout(() => { if (_mlCerca.alone) { _mlCerca.alone.remove(); _mlCerca.alone = null; } }, 4000);
}

/* Cambio vista (fonte): il nome cercato non vale più. */
function mlCercaReset() {
  const inp = document.getElementById('ml-cerca');
  if (inp) inp.value = '';
  mlCercaChiudi();
}

function mlCercaBind() {
  const inp = document.getElementById('ml-cerca');
  const lista = document.getElementById('ml-cerca-lista');
  if (!inp || !lista) return;
  let t = null;
  inp.oninput = () => { clearTimeout(t); t = setTimeout(mlCercaAggiorna, 120); };
  inp.onfocus = () => { if (inp.value.trim()) mlCercaAggiorna(); };
  inp.onblur = () => setTimeout(mlCercaChiudi, 150);
  inp.onkeydown = ev => {
    const n = _mlCerca.ris.length;
    if (ev.key === 'ArrowDown' && n) { ev.preventDefault(); _mlCercaEvidenzia((_mlCerca.sel + 1) % n); }
    else if (ev.key === 'ArrowUp' && n) { ev.preventDefault(); _mlCercaEvidenzia((_mlCerca.sel - 1 + n) % n); }
    else if (ev.key === 'Enter') {
      ev.preventDefault();
      if (lista.hidden) mlCercaAggiorna();
      if (_mlCerca.sel >= 0) mlCercaVai(_mlCerca.sel);
    } else if (ev.key === 'Escape') { inp.value = ''; mlCercaChiudi(); }
  };
  // mousedown (non click): arriva prima del blur del campo, che chiude l'elenco.
  lista.onmousedown = ev => {
    const v = ev.target.closest('.ml-cerca-voce');
    if (!v) return;
    ev.preventDefault();
    mlCercaVai(Number(v.dataset.i));
  };
}
