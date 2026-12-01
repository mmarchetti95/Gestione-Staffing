/* ==================== RUBRICA LUOGHI + NOMINATIM (condivisi) ====================
   Dal v18.334.0 qui resta solo la parte usata da tutta l'app: colori delle commesse,
   rubrica luoghi condivisa (_geoCache, Supabase geo_cache), coda Nominatim, geocodifica(),
   nomi brevi dei giorni e lettura di coordinate scritte a mano. La vista «Mappa squadre»
   della Pianificazione (mappe Cantieri e Residenze) è stata tolta: i cantieri sono nella
   schermata Mappa (vista «Griglia e Jira»), i domicili nella sua vista «Domicilio
   operatori» (mappa-domicili.js). */
const MAP_COLORS = ['#0d9488','#6366f1','#f59e0b','#ef4444','#10b981','#8b5cf6','#ec4899','#0ea5e9','#f97316','#84cc16'];
let _mapColors = {};
function _mapColor(commessa) {
  if (!_mapColors[commessa]) {
    _mapColors[commessa] = MAP_COLORS[Object.keys(_mapColors).length % MAP_COLORS.length];
  }
  return _mapColors[commessa];
}

/* Rubrica luoghi persistente (sincronizzata su Supabase) */
let _geoCache = {};
/* Promise del caricamento in corso (null = mai avviato). All'avvio _geoCacheLoad()
   parte senza await: chi deve leggere la rubrica appena aperta l'app (es. la Mappa
   ripristinata come ultimo screen) deve attendere questa, altrimenti vede una
   rubrica vuota e tutti i cantieri risultano "non localizzati". */
let _geoCacheLoading = null;
function _geoCacheLoad() {
  _geoCacheLoading = (async () => {
    try {
      const { data, error } = await _sbClient.from('geo_cache').select('key, lat, lng, label');
      if (error) throw error;
      if (data) {
        const fresh = {};
        data.forEach(row => {
          fresh[row.key] = { lat: row.lat, lng: row.lng, label: row.label };
        });
        // Le voci geocodificate in questa sessione mentre il caricamento era in
        // corso non vanno perse (sono già state salvate anche su Supabase).
        _geoCache = Object.assign(fresh, _geoCache);
      }
    } catch(e) {
      console.warn('Errore caricamento geo_cache da Supabase:', e);
    }
  })();
  return _geoCacheLoading;
}
async function _geoCacheSaveSingle(key, value) {
  try {
    if (value === null) {
      await _sbClient.from('geo_cache').upsert({ key, lat: 0, lng: 0, label: '[non trovato]' }, { onConflict: 'key' });
    } else {
      await _sbClient.from('geo_cache').upsert({ key, lat: value.lat, lng: value.lng, label: value.label }, { onConflict: 'key' });
    }
  } catch(e) {
    console.warn('Errore salvataggio geo_cache su Supabase:', e);
  }
}
async function _geoCacheSave() {
  try { await sset('geo_cache_v1', _geoCache); } catch(e) {}
}

/* Una ricerca Nominatim alla volta, almeno 1,1 s fra l'una e l'altra (regole d'uso del
   servizio). In coda unica perché geoCercaComune può fare più tentativi per un nome e
   più moduli (Mappa, meteo, regione) geocodificano insieme. → array di risultati;
   un errore HTTP/rete viene rilanciato. `opz.viewbox` = cerca solo in quel riquadro. */
let _geoNomCoda = Promise.resolve();
let _geoNomUltima = 0;
function geoNominatimCerca(q, opz) {
  const giro = _geoNomCoda.then(async () => {
    const attesa = _geoNomUltima + 1100 - Date.now();
    if (attesa > 0) await new Promise(r => setTimeout(r, attesa));
    _geoNomUltima = Date.now();
    const box = opz && opz.viewbox ? '&viewbox=' + encodeURIComponent(opz.viewbox) + '&bounded=1' : '';
    const res = await fetch(GEO_NOMINATIM_URL + encodeURIComponent(q) + box, { headers: { 'Accept-Language': 'it' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  });
  _geoNomCoda = giro.catch(() => {});
  return giro;
}

/* Contesto per scegliere fra comuni omonimi (vedi geo-comune.js): le commesse che usano
   quel cantiere in Griglia (più `commesse` passate da chi chiama, es. la board della
   Programmazione) → i loro campi regione e provincia; e la posizione già nota degli altri cantieri
   della stessa squadra nelle settimane in cui compare. Letto da pwData a ogni chiamata:
   si geocodifica solo un nome mai visto, quindi di rado. */
const GEO_CONTESTO_MAX_PUNTI = 40;
function geoContestoCantiere(nome, commesse) {
  const key = String(nome || '').toLowerCase().trim().replace(/\s+/g, ' ');
  const comm = new Set((commesse || []).filter(Boolean));
  const vicini = new Set();
  const pd = typeof pwData === 'object' && pwData ? pwData : {};
  Object.keys(pd).forEach(anno => {
    const sett = pd[anno];
    if (!/^\d+$/.test(anno) || !sett || typeof sett !== 'object') return;
    Object.keys(sett).forEach(w => {
      const blocchi = sett[w];
      if (!Array.isArray(blocchi)) return;
      blocchi.forEach(bc => (bc && bc.squadre || []).forEach(sq => {
        const nomi = [];
        (sq.operatori || []).forEach(op => Object.values(op.giorni || {}).forEach(g => {
          (g && g.cantieri || []).forEach(c => { if (c && String(c).trim()) nomi.push(String(c)); });
        }));
        const qui = nomi.map(c => c.toLowerCase().trim().replace(/\s+/g, ' '));
        if (qui.indexOf(key) < 0) return;
        if (bc.commessa) comm.add(bc.commessa);
        qui.forEach(c => { if (c !== key) vicini.add(c); });
      }));
    });
  });
  const meta = (typeof state === 'object' && state && state.commesse_attive_meta) || {};
  const regioni = [...new Set([...comm].map(c => meta[c] && meta[c].regione).filter(Boolean))];
  const province = [...new Set([...comm].map(c => meta[c] && meta[c].provincia).filter(Boolean))];
  const punti = [];
  vicini.forEach(c => {
    if (punti.length >= GEO_CONTESTO_MAX_PUNTI) return;
    const g = meteoGeoFor(c);
    if (g && g.lat >= 35.4 && g.lat <= 47.2 && g.lng >= 6.5 && g.lng <= 18.7) punti.push({ lat: g.lat, lng: g.lng });
  });
  return { regioni, province, punti };
}

/* Geocodifica singolo nome: comune italiano via geoCercaComune (geo-comune.js), fra gli
   omonimi quello della regione della commessa / vicino agli altri cantieri della squadra.
   `commesse` facoltativo: commesse note a chi chiama oltre a quelle trovate in Griglia. */
async function geocodifica(nome, commesse) {
  const key = nome.toLowerCase().trim().replace(/\s+/g, ' ');
  if (!key) return null;
  if (key in _geoCache) return _geoCache[key]; // null = non trovato
  const statusEl = document.getElementById('pw-map-geocoding-status');
  if (statusEl) statusEl.textContent = 'Ricerca: ' + nome + '…';
  try {
    const val = await geoCercaComune(nome, geoNominatimCerca, geoContestoCantiere(nome, commesse));
    _geoCache[key] = val;
    await _geoCacheSaveSingle(key, val);
    if (statusEl) statusEl.textContent = '';
    return val;
  } catch(e) {
    if (statusEl) statusEl.textContent = '';
    return null;
  }
}

/* Etichette brevi dei giorni, usate sia dai bottoni vista sia dai chip giorno
   della vista "Tutta la settimana". */
const PW_MAP_DAY_SHORT = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'];

/* Riconosce "lat, lng" (o "lat lng"/"lat;lng", con decimali e segno) come
   coordinate dirette; altrimenti l'input va trattato come nome da geocodificare. */
function pwMapParseCoords(text) {
  const m = text.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = parseFloat(m[1]), lng = parseFloat(m[2]);
  if (isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}
