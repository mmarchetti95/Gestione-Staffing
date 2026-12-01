/* ==================== MAPPA: DOMICILIO OPERATORI (fonte «dom») ====================
   Terza vista dello screen Mappa (v18.334.0), accanto a «Griglia e Jira» e «Programmazione»
   nel selettore #ml-fonte, un po' staccata perché non mostra cantieri ma dove abitano gli
   operatori. Sostituisce la mappa «Residenze operatori» di «Mappa squadre» (Pianificazione
   Settimanale), tolta: dove lavorano le squadre si vede già nella vista Griglia e Jira.
   Prefisso mlDom*.
   - Operatori: quelli attivi del pool (getOperatoriAttivi: niente ex colleghi né contratti
     scaduti), anche se non pianificati.
   - Posizione: il COMUNE di residenza dell'anagrafica (op.comune_residenza, con la sigla di
     provincia per gli omonimi: «Foligno (PG)»), cercato con geocodifica() come i cantieri e
     salvato nella stessa rubrica condivisa. Finché il comune non è localizzato, o se manca,
     si ripiega sul centro della provincia, poi della regione («≈», bordo tratteggiato).
     Senza nessuno dei tre l'operatore non va in mappa e compare in «Senza domicilio».
   - Un pin per luogo col numero di operatori; il dettaglio dice anche dove lavorano nella
     settimana scelta in Mappa (_mlAnno/_mlWeek, da pwData).
   - Filtri: solo Operatore e Regione (regione = quella dell'operatore, non di un cantiere).
   - Ctrl+clic su pin/righe = distanze in auto (mappa-percorso.js), come nelle altre viste:
     i gruppi portano `geo` già risolto (mlDrawMarkers/mlFocusGruppo/mlPerToggle lo usano
     prima di mlGeo, perché il ripiego su provincia/regione non è nella rubrica).
   Nessuna scrittura, tranne le posizioni trovate da geocodifica() nella rubrica condivisa. */

const ML_DOM_COLORE = '#0ea5e9';

/* Solo admin e responsabile (domicili = dati personali): la chiave weekly:mappa, quella della
   vecchia «Mappa squadre», è in SB_PAGINE_RESPONSABILI (sb-admin.js), quindi sbCanSeePage la
   nega agli altri ruoli. Nascondibile anche da «🧩 Funzioni». */
function mlDomPuo() {
  return typeof sbCanSeePage !== 'function' || sbCanSeePage('weekly:mappa');
}

function _mlDomNorm(s) {
  return String(s || '').toLowerCase().trim().replace(/\s+/g, ' ');
}

/* Nome da cercare per il comune di residenza: «Comune (SIGLA)» se la sigla è nota. */
function _mlDomNomeComune(op) {
  const c = String(op.comune_residenza || '').trim();
  if (!c) return '';
  const p = String(op.provincia || '').trim().toUpperCase();
  return p && provinciaInfo(p) ? c + ' (' + p + ')' : c;
}

/* Una voce per operatore attivo, con il luogo risolto. */
function mlDomBuildItems() {
  const ops = typeof getOperatoriAttivi === 'function' ? getOperatoriAttivi() : (state.operatori || []);
  const out = [];
  ops.forEach(op => {
    const nome = op.nome_esteso || op.nome_breve || op.nome || '';
    if (!nome) return;
    const regione = operatoreRegione(op) || '';
    const sigla = String(op.provincia || '').trim().toUpperCase();
    const prov = sigla ? provinciaInfo(sigla) : null;
    const nomeComune = _mlDomNomeComune(op);
    const it = { dom: true, op, nome, operatori: [nome], commessa: '', regione, sigla, nomeComune,
                 key: null, cantiere: '', geo: null, approx: null };
    if (nomeComune) {
      it.key = _mlDomNorm(nomeComune);
      it.cantiere = nomeComune;
      const g = mlGeo(it.key);
      if (g) it.geo = g;
      else if (prov) { it.geo = { lat: prov.lat, lng: prov.lng }; it.approx = 'provincia'; }
      else if (regione) { const c = regioneCentroid(regione); if (c) { it.geo = c; it.approx = 'regione'; } }
    } else if (prov) {
      it.key = '__prov:' + sigla;
      it.cantiere = 'Provincia di ' + prov.nome + ' (' + sigla + ')';
      it.geo = { lat: prov.lat, lng: prov.lng };
      it.approx = 'provincia';
    } else if (regione) {
      const c = regioneCentroid(regione);
      it.key = '__reg:' + _mlDomNorm(regione);
      it.cantiere = regione;
      if (c) { it.geo = c; it.approx = 'regione'; }
    }
    out.push(it);
  });
  return out;
}

/* Filtri della vista: Operatore e Regione. */
function mlDomFiltra(items) {
  return items.filter(it =>
    (!_mlFiltroOperatori.size || _mlFiltroOperatori.has(it.nome)) &&
    (!_mlFiltroRegioni.size || _mlFiltroRegioni.has(it.regione || 'n/d')));
}

/* Un gruppo per luogo, ordinati per nome; operatori in ordine alfabetico. */
function mlDomRaggruppa(items) {
  const by = {};
  const groups = [];
  items.forEach(it => {
    if (!it.key || !it.geo) return;
    if (!by[it.key]) {
      by[it.key] = { dom: true, key: it.key, cantiere: it.cantiere, items: [], geo: it.geo, approx: it.approx,
                     commesse: new Set(), squadre: new Set(), operatori: new Set() };
      groups.push(by[it.key]);
    }
    by[it.key].items.push(it);
    by[it.key].operatori.add(it.nome);
  });
  groups.forEach(g => {
    g.items.sort((a, b) => a.nome.localeCompare(b.nome, 'it'));
    g.nOperatori = g.items.length;
    g.stato = 'dom';
  });
  groups.sort((a, b) => a.cantiere.localeCompare(b.cantiere, 'it'));
  return groups;
}

function mlDomMarkerHtml(g) {
  return '<div class="ml-pin ml-pin-dom' + (g.approx ? ' ml-pin-dom-approx' : '') + '" style="background:' + ML_DOM_COLORE + '">' +
    '<span class="ml-pin-n">' + g.items.length + '</span><span class="ml-pin-casa">🏠</span></div>';
}

/* Dove lavora ciascun operatore nella settimana scelta in Mappa: nome → [{ giorno, cantiere }]. */
function _mlDomLavoroSettimana() {
  const out = {};
  const wk = (pwData[_mlAnno] && pwData[_mlAnno][_mlWeek]) || [];
  if (!Array.isArray(wk)) return out;
  wk.forEach(bc => (bc.squadre || []).forEach(sq => (sq.operatori || []).forEach(o => {
    const n = (o.nome || '').trim();
    if (!n) return;
    for (let d = 0; d < 6; d++) {
      pwCellCantieri((o.giorni || {})[d]).forEach(c => {
        (out[n] = out[n] || []).push({ giorno: d, cantiere: c, commessa: bc.commessa || '' });
      });
    }
  })));
  return out;
}

function _mlDomLavoroTesto(voci) {
  if (!voci || !voci.length) return 'non pianificato';
  const per = new Map();
  voci.forEach(v => {
    if (!per.has(v.cantiere)) per.set(v.cantiere, []);
    if (!per.get(v.cantiere).includes(v.giorno)) per.get(v.cantiere).push(v.giorno);
  });
  return [...per.entries()].map(([c, gg]) => c + ' (' + gg.sort((a, b) => a - b).map(d => PW_MAP_DAY_SHORT[d]).join('·') + ')').join(', ');
}

/* Render chiamato da mlRender con la sua generazione: niente rete da attendere, la
   geocodifica dei comuni nuovi gira in sottofondo (mlDomGeoSfondo). */
async function mlDomRender(o, gen) {
  if (!_mlGeoCacheReady) {
    if (_mlLayer) _mlLayer.clearLayers();
    mlAttesa(gen, 'carico la rubrica dei luoghi…');
    await mlGeoAttendiRubrica();
    if (gen === _mlGen) mlAttesa(gen, null);
    if (gen !== _mlGen || _mlFonte !== 'dom' || !mlIsActive()) return;
  }
  mlDomDisegna(o.keepView === true);
}

function mlDomDisegna(keepView) {
  const tutti = mlDomBuildItems();
  mlDomRenderFiltri(tutti);
  const items = mlDomFiltra(tutti);
  const groups = mlDomRaggruppa(items);
  _mlGroups = groups;
  _mlItems = items;
  mlDrawMarkers(groups, keepView);
  mlDomRenderLista(groups, items);
  mlDomRenderRiepilogo(groups, items);
  mlDomTestata(tutti);
  if (_mlSelCantiere) {
    const still = groups.findIndex(g => g.key === _mlSelCantiere);
    if (still >= 0) mlOpenDettaglio(still, true); else mlCloseDrawer();
  }
  mlDomGeoSfondo(tutti);
}

/* Colonne Operatore e Regione (le altre sono nascoste in vista domicili). */
function mlDomRenderFiltri(tutti) {
  const all = tutti || mlDomBuildItems();
  const operatori = [...new Set(all.map(i => i.nome))].sort((a, b) => a.localeCompare(b, 'it'));
  const regioni = [...new Set(all.map(i => i.regione || 'n/d'))]
    .sort((a, b) => (a === 'n/d') - (b === 'n/d') || a.localeCompare(b, 'it'));
  [..._mlFiltroOperatori].forEach(o => { if (!operatori.includes(o)) _mlFiltroOperatori.delete(o); });
  [..._mlFiltroRegioni].forEach(r => { if (!regioni.includes(r)) _mlFiltroRegioni.delete(r); });
  mlRenderChips('ml-filtro-operatori', operatori, _mlFiltroOperatori, _mlSearchOperatori, 'nessun operatore attivo', false);
  mlRenderChips('ml-filtro-regioni', regioni, _mlFiltroRegioni, _mlSearchRegioni, 'nessuna regione nota', false);
  mlSetFiltroCount('ml-n-operatori', _mlFiltroOperatori.size);
  mlSetFiltroCount('ml-n-regioni', _mlFiltroRegioni.size);
  const btnClear = document.getElementById('ml-filtro-clear');
  if (btnClear) btnClear.style.display = (_mlFiltroOperatori.size + _mlFiltroRegioni.size) ? '' : 'none';
}

function mlDomRenderLista(groups) {
  const el = document.getElementById('ml-lista');
  if (!el) return;
  const tc = document.getElementById('ml-side-cantieri');
  if (tc) tc.classList.add('active');
  if (!groups.length) {
    el.innerHTML = '<div class="ml-empty" style="padding:14px;">Nessun operatore con domicilio noto con i filtri attivi.</div>';
    return;
  }
  el.innerHTML = groups.map((g, idx) => {
    const approx = g.approx ? '<span class="ml-warn" title="Posizione approssimata: centro della ' + g.approx + '">≈</span>' : '';
    const nomi = g.items.map(it => it.nome);
    return '<button class="ml-row" data-idx="' + idx + '">' +
      '<span class="ml-row-main">' +
        '<span class="ml-row-t">' + esc(g.cantiere) + ' ' + approx + '</span>' +
        '<span class="ml-row-s" title="' + esc(nomi.join('\n')) + '">' + esc(nomi.join(' · ')) + '</span>' +
      '</span>' +
      '<span class="ml-row-n" title="Operatori">' + g.items.length + '</span>' +
      '<span class="ml-row-st" style="background:' + ML_DOM_COLORE + '"></span>' +
    '</button>';
  }).join('');
  el.querySelectorAll('.ml-row').forEach(b => {
    b.onclick = ev => {
      const i = parseInt(b.dataset.idx, 10);
      if (mlPerClic(ev, _mlGroups[i])) return;
      mlFocusGruppo(i);
    };
  });
}

function mlDomRenderRiepilogo(groups, items) {
  const el = document.getElementById('ml-riepilogo');
  if (!el) return;
  const senza = items.filter(it => !it.geo).length;
  const approx = items.filter(it => it.geo && it.approx).length;
  const box = (v, l, kind, titolo) =>
    '<button class="ml-kpi" data-ml-kpi="' + kind + '" title="' + esc(titolo) + '">' +
      '<span class="ml-kpi-v">' + v + '</span><span class="ml-kpi-l">' + esc(l) + '</span></button>';
  let html =
    box(items.length - senza, 'Operatori', 'cantieri', 'Operatori attivi con un domicilio in mappa: mostra l\'elenco per luogo') +
    box(groups.length, 'Comuni', 'cantieri', 'Luoghi di residenza: mostra l\'elenco');
  if (approx) html += box(approx, 'Posizione ≈', 'domapprox', 'Operatori messi al centro della provincia o della regione: comune di residenza mancante o non ancora localizzato');
  if (senza) html += box(senza, 'Senza domicilio', 'domsenza', 'Operatori senza comune, provincia né regione in anagrafica: non sono in mappa');
  el.innerHTML = html;
  el.querySelectorAll('[data-ml-kpi]').forEach(b => { b.onclick = () => mlOpenKpi(b.dataset.mlKpi); });
}

function mlDomTestata(tutti) {
  const lbl = document.getElementById('ml-header-dates');
  if (!lbl || _mlFonte !== 'dom') return;
  let t = '🏠 Domicilio operatori · ' + tutti.length + ' operatori attivi del pool';
  if (_mlDomGeo.attivo && _mlDomGeo.resto) t += ' · 📍 localizzo ' + _mlDomGeo.resto + ' comuni…';
  lbl.textContent = t;
}

/* Elenco per i KPI «Posizione ≈» e «Senza domicilio» (drawer). */
function mlDomKpiHtml(kind) {
  const tutti = mlDomFiltra(mlDomBuildItems());
  const lista = kind === 'domsenza' ? tutti.filter(it => !it.geo) : tutti.filter(it => it.geo && it.approx);
  if (!lista.length) return '<div class="ml-empty" style="padding:14px;">Nessuno.</div>';
  const nota = kind === 'domsenza'
    ? 'Manca in anagrafica il comune di residenza, la provincia e la regione. Si completa dalla scheda operatore (Dashboard → Pool operatori) o con «Importa anagrafica».'
    : 'Sono al centro della provincia o della regione: il comune di residenza manca in anagrafica, o non è ancora stato localizzato (succede da solo in pochi secondi) o non è stato trovato.';
  return '<div class="ml-sec"><div class="ml-kv" style="display:block;color:#64748b;font-size:11px;">' + esc(nota) + '</div></div>' +
    '<div class="ml-sec">' + lista.map(it => {
      const dove = it.nomeComune ? it.nomeComune + (it.geo ? ' (non localizzato)' : '')
        : it.sigla ? 'provincia ' + it.sigla : it.regione || '—';
      return '<div class="ml-kv"><span>' + esc(it.nome) + '</span><b>' + esc(dove) + '</b></div>';
    }).join('') + '</div>';
}

/* Dettaglio di un luogo: gli operatori che ci abitano e dove lavorano nella settimana scelta. */
function mlDomDettaglioHtml(g) {
  const lavoro = _mlDomLavoroSettimana();
  const kv = (l, v) => '<div class="ml-kv"><span>' + esc(l) + '</span><b>' + esc(v) + '</b></div>';
  let h = '';
  if (g.approx) {
    h += '<div class="ml-sec"><div class="ml-kv" style="display:block;color:#b45309;font-size:11px;">≈ Posizione approssimata al centro della ' +
      esc(g.approx) + ': ' + esc(g.items[0].nomeComune ? 'comune non ancora localizzato o non trovato.' : 'comune di residenza mancante in anagrafica.') + '</div></div>';
  }
  h += g.items.map(it => {
    const op = it.op;
    let s = '<div class="ml-sec"><div class="ml-sec-t">👷 ' + esc(it.nome) + '</div>';
    s += kv('Residenza', [op.comune_residenza, it.sigla].filter(Boolean).join(' · ') || '—');
    if (it.regione) s += kv('Regione', it.regione);
    if (op.contratto_tipo) s += kv('Contratto', op.contratto_tipo + (op.data_fine_rapporto ? ' fino al ' + op.data_fine_rapporto.split('-').reverse().join('/') : ''));
    s += kv('Week ' + _mlWeek + ' lavora a', _mlDomLavoroTesto(lavoro[it.nome]));
    return s + '</div>';
  }).join('');
  return h;
}

/* Geocodifica in sottofondo dei comuni di residenza non ancora in rubrica: una ricerca al
   secondo (limite Nominatim), ridisegno ogni 10 trovati e alla fine. Un solo giro alla volta,
   si ferma cambiando vista o schermata. */
const _mlDomGeo = { attivo: false, resto: 0 };

async function mlDomGeoSfondo(tutti) {
  if (_mlDomGeo.attivo) return;
  const visti = new Set();
  const coda = tutti.filter(it => {
    if (!it.nomeComune || visti.has(it.key)) return false;
    visti.add(it.key);
    return mlGeoPending(it.key);
  });
  if (!coda.length) return;
  _mlDomGeo.attivo = true;
  _mlDomGeo.resto = coda.length;
  mlDomTestata(tutti);
  let nuovi = 0;
  try {
    for (const it of coda) {
      if (_mlFonte !== 'dom' || !mlIsActive()) break;
      if (mlGeoPending(it.key)) {
        await geocodifica(it.nomeComune);
        if (!(it.key in _geoCache)) _mlGeoFailed.add(it.key);
        nuovi++;
        await new Promise(r => setTimeout(r, 1000));
      }
      _mlDomGeo.resto--;
      mlDomTestata(tutti);
      if (nuovi && nuovi % 10 === 0) mlDomRidisegna();
    }
  } finally {
    _mlDomGeo.attivo = false;
    _mlDomGeo.resto = 0;
    if (nuovi) mlDomRidisegna();
    else mlDomTestata(tutti);
  }
}

function mlDomRidisegna() {
  if (_mlFonte !== 'dom' || !mlIsActive() || !_mlMap || !_mlGeoCacheReady) return;
  mlDomDisegna(true);
}
