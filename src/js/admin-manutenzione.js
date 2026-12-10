/* ===================== AMMINISTRAZIONE · MANUTENZIONE DATI ===================== */
/* v18.362.0. Quattro schede (data-adm-man):
   - «Comuni non localizzati»: le righe sentinella di geo_cache (label '[non trovato]', lat/lng 0)
     con l'uso in Griglia (settimane, ultima, commesse) letto da pwData; si corregge con un nome
     alternativo (geoCercaComune, stesse regole e contesto della Mappa) o con «lat, lng», come
     «Non localizzati» della Mappa (mlGeoFixSubmit). La correzione vale per tutti e per sempre.
   - «Pulizia Tempo»: interfaccia di jira-worklog-edit action 'pulisciTempo' (worklog eliminati
     solo da Jira e rimasti nel timesheet di Tempo): prima l'analisi (dryRun), poi l'eliminazione
     dopo conferma. La funzione registra lei l'esito nel registro attività.
   - «Anomalie ignorate»: tabella cpa_anomalie_ignorate (già in memoria da cpaIgnLoad, _cpaIgn.righe),
     con «Ripristina» = la riga si cancella e l'anomalia torna nel Controllo anomalie.
   - «Riconciliazione nomi»: la tabella statica di prima (renderRiconciliazione). */

const _admMan = {
  sub: 'comuni',
  geo: null, geoErr: '', geoCarica: false, soloUsati: true, cerca: '',
  tempo: null, tempoCarica: false, tempoErr: '',
  ign: { cerca: '', tipo: '' },
};

function admManApri() { admManSub(_admMan.sub); }

function admManSub(sub) {
  _admMan.sub = ['comuni', 'tempo', 'ignorate', 'egress', 'riconciliazione'].includes(sub) ? sub : 'comuni';
  document.querySelectorAll('#screen-admin [data-adm-man]').forEach(b => b.classList.toggle('on', b.dataset.admMan === _admMan.sub));
  document.querySelectorAll('#screen-admin [data-adm-man-sub]').forEach(p => { p.style.display = p.dataset.admManSub === _admMan.sub ? '' : 'none'; });
  if (_admMan.sub === 'comuni') { admGeoRender(); if (!_admMan.geo) admGeoCarica(); }
  else if (_admMan.sub === 'tempo') admTempoRender();
  else if (_admMan.sub === 'ignorate') admIgnRender();
  else if (_admMan.sub === 'egress') egApri();
  else if (typeof renderRiconciliazione === 'function') renderRiconciliazione();
  if (typeof fitRichiedi === 'function') fitRichiedi();
}

ADM_AZIONI['man-sub'] = el => admManSub(el.dataset.v);

/* ---------- Comuni non localizzati ---------- */
function _admGeoKey(nome) { return String(nome || '').toLowerCase().trim().replace(/\s+/g, ' '); }

/* Uso in Griglia di ogni cantiere (chiave come _geoCache): settimane, ultima, commesse. */
function _admGeoUsi() {
  const usi = {};
  if (typeof pwData !== 'object' || !pwData) return usi;
  Object.keys(pwData).forEach(anno => {
    if (!/^\d{4}$/.test(anno)) return;
    const settimane = pwData[anno] || {};
    Object.keys(settimane).forEach(week => {
      const blocchi = settimane[week];
      if (!Array.isArray(blocchi)) return;
      const visti = new Set();
      blocchi.forEach(bc => (bc.squadre || []).forEach(sq => (sq.operatori || []).forEach(op => {
        Object.values(op.giorni || {}).forEach(g => (g && g.cantieri || []).forEach(c => {
          const k = _admGeoKey(c);
          if (!k) return;
          const u = usi[k] || (usi[k] = { settimane: 0, ultima: 0, ultimaTxt: '', commesse: new Set() });
          u.commesse.add(bc.commessa);
          if (!visti.has(k)) {
            visti.add(k);
            u.settimane++;
            const ord = Number(anno) * 100 + Number(week);
            if (ord > u.ultima) { u.ultima = ord; u.ultimaTxt = 'W' + week + '/' + anno; }
          }
        }));
      })));
    });
  });
  return usi;
}

async function admGeoCarica() {
  if (_admMan.geoCarica) return;
  _admMan.geoCarica = true;
  _admMan.geoErr = '';
  admGeoRender();
  try {
    if (typeof pwLoad === 'function' && (!pwData || !Object.keys(pwData).length)) await pwLoad();
    const { data, error } = await _sbClient.from('geo_cache').select('key, updated_at, created_at').eq('label', '[non trovato]').limit(2000);
    if (error) throw error;
    const usi = _admGeoUsi();
    _admMan.geo = (data || []).map(r => Object.assign({ key: r.key, quando: r.updated_at || r.created_at }, { uso: usi[r.key] || null }));
  } catch (e) {
    _admMan.geoErr = (e && e.message) || String(e);
  }
  _admMan.geoCarica = false;
  admGeoRender();
}

function admGeoRender() {
  const box = document.getElementById('adm-man-comuni');
  if (!box) return;
  if (!box.querySelector('#adm-geo-lista')) {
    box.innerHTML =
      '<div class="db-panel">' +
        '<div class="adm-bar">' +
          '<input type="search" class="adm-input" style="flex:1 1 200px;max-width:300px;" placeholder="Cerca un nome…" data-adm-in="geo-cerca">' +
          '<label class="adm-check"><input type="checkbox" data-adm-in="geo-usati"' + (_admMan.soloUsati ? ' checked' : '') + '> Solo quelli usati in Griglia</label>' +
          '<button type="button" class="adm-btn" style="margin-left:auto;" data-adm-az="geo-ricarica">↻ Rileggi</button>' +
        '</div>' +
        '<div class="adm-nota" style="padding:0 16px 10px;">Nomi di cantiere che la ricerca automatica non ha trovato: in Mappa e meteo restano senza posizione. Scrivi il nome giusto del comune (anche con la provincia: «Ivrea (TO)») oppure le coordinate «lat, lng», poi «Salva». La correzione vale per tutte le settimane e per tutti gli utenti.</div>' +
        '<div id="adm-geo-lista" class="adm-scroll"></div>' +
      '</div>';
  }
  const lista = document.getElementById('adm-geo-lista');
  if (_admMan.geoErr) { lista.innerHTML = '<div class="adm-vuoto" style="color:var(--danger);">Errore: ' + esc(_admMan.geoErr) + '</div>'; return; }
  if (!_admMan.geo) { lista.innerHTML = '<div class="adm-vuoto">Caricamento…</div>'; return; }
  const q = _admMan.cerca.trim().toLowerCase();
  const righe = _admMan.geo
    .filter(r => (!_admMan.soloUsati || r.uso) && (!q || r.key.includes(q)))
    .sort((a, b) => ((b.uso && b.uso.ultima) || 0) - ((a.uso && a.uso.ultima) || 0) || a.key.localeCompare(b.key));
  const nUsati = _admMan.geo.filter(r => r.uso).length;
  admNavN('manutenzione', nUsati || '');
  const tit = document.querySelector('[data-adm-man="comuni"] .db-seg-n');
  if (tit) tit.textContent = nUsati;
  if (!righe.length) {
    lista.innerHTML = '<div class="adm-vuoto">' + (_admMan.geo.length ? 'Nessun nome con questi filtri.' : 'Tutti i cantieri sono localizzati.') + '</div>';
    return;
  }
  lista.innerHTML = '<table class="adm-tab"><thead><tr><th>Nome in Griglia</th><th>Uso in Griglia</th><th style="width:420px;">Correzione</th></tr></thead><tbody>' +
    righe.map(r => {
      const u = r.uso;
      const uso = u ? '<b>' + u.settimane + (u.settimane === 1 ? ' settimana' : ' settimane') + '</b>, ultima ' + esc(u.ultimaTxt) +
          '<div class="adm-muto" style="font-size:12px;white-space:normal;">' + esc(Array.from(u.commesse).filter(Boolean).join(', ')) + '</div>'
        : '<span class="adm-muto">non più in Griglia</span>';
      return '<tr data-geo-key="' + esc(r.key) + '">' +
        '<td><b>' + esc(r.key) + '</b></td><td>' + uso + '</td>' +
        '<td><div style="display:flex;gap:6px;">' +
          '<input class="adm-input" style="flex:1;min-width:0;" placeholder="Comune giusto oppure lat, lng" value="' + esc(r.key) + '" data-geo-inp>' +
          '<button type="button" class="adm-btn adm-btn-pri adm-btn-sm" data-adm-az="geo-salva" data-k="' + esc(r.key) + '">Salva</button>' +
        '</div><div class="adm-nota" data-geo-msg></div></td>' +
      '</tr>';
    }).join('') + '</tbody></table>';
}

ADM_AZIONI['eg-periodo'] = el => egImpostaFiltri(Number(el.value), undefined);
ADM_AZIONI['eg-utente'] = el => egImpostaFiltri(undefined, el.value);
ADM_AZIONI['eg-ricarica'] = () => { _egUi.dati = null; _egUi.det = null; _egUi.detCache = {}; egCaricaDati(); };
ADM_AZIONI['eg-riga'] = el => egSelezionaVoce(el.dataset.k);
ADM_AZIONI['eg-utente-filtra'] = el => egImpostaFiltri(undefined, _egUi.utente === el.dataset.u ? '' : el.dataset.u);
ADM_AZIONI['geo-cerca'] = el => { _admMan.cerca = el.value; admGeoRender(); };
ADM_AZIONI['geo-usati'] = el => { _admMan.soloUsati = el.checked; admGeoRender(); };
ADM_AZIONI['geo-ricarica'] = () => { _admMan.geo = null; admGeoCarica(); };
ADM_AZIONI['geo-salva'] = async (btn) => {
  const key = btn.dataset.k;
  const tr = btn.closest('tr');
  const inp = tr && tr.querySelector('[data-geo-inp]');
  const msg = tr && tr.querySelector('[data-geo-msg]');
  const query = (inp && inp.value || '').trim();
  if (!key || !query) return;
  const dici = (t, ko) => { if (msg) { msg.textContent = t; msg.style.color = ko ? 'var(--danger)' : ''; } };
  let result = typeof pwMapParseCoords === 'function' ? pwMapParseCoords(query) : null;
  if (result) result = { lat: result.lat, lng: result.lng, label: 'Coordinate manuali (' + result.lat + ', ' + result.lng + ')' };
  else {
    btn.disabled = true;
    dici('Ricerca…');
    try {
      result = await geoCercaComune(query, geoNominatimCerca, geoContestoCantiere(key));
    } catch (e) {
      btn.disabled = false;
      dici('Errore di rete: riprova.', true);
      return;
    }
    btn.disabled = false;
    if (!result) { dici('Non trovato: prova con la provincia («Nome (SIGLA)») o con le coordinate.', true); return; }
  }
  dici('');
  const ok = await showConfirmAsync('Impostare la posizione di "' + key + '" su:\n' + result.label +
    '\n(' + result.lat.toFixed(5) + ', ' + result.lng.toFixed(5) + ')?\n\nLa correzione vale per tutte le settimane e per tutti gli utenti.', 'Salva posizione');
  if (!ok) return;
  _geoCache[key] = result;
  await _geoCacheSaveSingle(key, result);
  sbLogActivity('Posizione cantiere corretta', { cantiere: key, posizione: result.label, lat: result.lat, lng: result.lng });
  _admMan.geo = (_admMan.geo || []).filter(r => r.key !== key);
  admGeoRender();
  if (typeof mlInvalidateItems === 'function') mlInvalidateItems();
  if (typeof undoToast === 'function') undoToast('Posizione di «' + key + '» salvata.');
};

/* ---------- Pulizia Tempo ---------- */
function admTempoRender() {
  const box = document.getElementById('adm-man-tempo');
  if (!box) return;
  const t = _admMan.tempo;
  let corpo = '';
  if (_admMan.tempoCarica) corpo = '<div class="adm-vuoto">' + (typeof cpAttesaHtml === 'function' ? cpAttesaHtml(_admMan.tempoCarica.testo, _admMan.tempoCarica.t0) : esc(_admMan.tempoCarica.testo)) + '</div>';
  else if (_admMan.tempoErr) corpo = '<div class="adm-msg adm-msg-ko" style="margin:12px 16px;">' + esc(_admMan.tempoErr) + '</div>';
  else if (t) {
    const trovati = t.trovati || [];
    const daEliminare = trovati.filter(v => !v.eliminato);
    corpo =
      '<div class="adm-bar" style="padding-top:0;"><div class="adm-nota" style="margin:0;">' +
        (t.dryRun ? 'Analisi' : 'Pulizia') + ' fatta ' + esc(admFa(t.quando)) + ' su ' + (t.ticket || 0) + ' sottotask con eliminazioni registrate: ' +
        (t.dryRun ? '<b>' + trovati.length + '</b> worklog rimasti su Tempo.' : '<b>' + (t.eliminati || 0) + '</b> eliminati da Tempo.') + '</div>' +
        (t.dryRun && daEliminare.length ? '<button type="button" class="adm-btn adm-btn-dan-pieno" style="margin-left:auto;" data-adm-az="tempo-pulisci">Elimina da Tempo ' + daEliminare.length + ' worklog…</button>' : '') +
      '</div>' +
      (trovati.length ? '<div class="adm-scroll"><table class="adm-tab"><thead><tr><th>Sottotask</th><th>Giorno</th><th>Ora</th><th class="adm-n">Durata</th><th>Operatore</th><th>Esito</th></tr></thead><tbody>' +
        trovati.map(v => '<tr><td><b>' + esc(v.issueKey) + '</b></td><td>' + esc(v.data) + '</td><td>' + esc(v.ora) + '</td>' +
          '<td class="adm-n">' + esc((Math.round((v.seconds || 0) / 360) / 10).toLocaleString('it-IT')) + ' h</td><td>' + esc(v.operatore || '') + '</td>' +
          '<td>' + (v.eliminato ? '<span style="color:#15803d;">eliminato</span>' : (t.dryRun ? '<span class="adm-muto">da eliminare</span>' : '<span style="color:var(--danger);">non eliminato</span>')) + '</td></tr>').join('') +
        '</tbody></table></div>' : '<div class="adm-tutto-ok"><span class="adm-dot ok"></span> Nessun worklog rimasto su Tempo.</div>') +
      ((t.errori || []).length ? '<div class="adm-msg adm-msg-warn" style="margin:12px 16px;"><b>' + t.errori.length + ' errori</b><br>' + t.errori.slice(0, 10).map(esc).join('<br>') + '</div>' : '');
  }
  box.innerHTML =
    '<div class="db-panel">' +
      '<div class="adm-bar"><div style="flex:1;min-width:260px;">' +
        '<div class="adm-sez-tit">Worklog eliminati da Jira ma rimasti su Tempo</div>' +
        '<div class="adm-nota">Prima della v18.254.0 la Timeline eliminava i worklog solo da Jira: in Tempo restavano e contavano nel limite di 12 ore al giorno. L\'analisi confronta le eliminazioni del registro attività con i worklog Tempo ancora presenti; non tocca niente finché non confermi.</div>' +
      '</div>' +
      '<button type="button" class="adm-btn" data-adm-az="tempo-analizza"' + (_admMan.tempoCarica ? ' disabled' : '') + '>🔍 Analizza</button></div>' +
      corpo +
    '</div>';
}

async function _admTempoChiama(dryRun) {
  _admMan.tempoErr = '';
  _admMan.tempoCarica = { testo: dryRun ? 'Analisi dei sottotask in corso…' : 'Eliminazione da Tempo in corso…', t0: Date.now() };
  admTempoRender();
  try {
    const r = await admInvoca('jira-worklog-edit', { action: 'pulisciTempo', dryRun });
    _admMan.tempo = Object.assign({ quando: new Date().toISOString() }, r);
  } catch (e) {
    _admMan.tempoErr = (e && e.message) || String(e);
  }
  _admMan.tempoCarica = false;
  admTempoRender();
}

ADM_AZIONI['tempo-analizza'] = () => _admTempoChiama(true);
ADM_AZIONI['tempo-pulisci'] = async () => {
  const n = ((_admMan.tempo && _admMan.tempo.trovati) || []).filter(v => !v.eliminato).length;
  if (!n) return;
  const ok = await showConfirmAsync('Eliminare da Tempo ' + n + ' worklog rimasti dopo un\'eliminazione su Jira?\n\nNon si possono ripristinare dall\'app.', 'Elimina da Tempo');
  if (ok) _admTempoChiama(false);
};

/* ---------- Anomalie ignorate ---------- */
function _admIgnRighe() {
  return Object.values((typeof _cpaIgn !== 'undefined' && _cpaIgn.righe) || {});
}

function admIgnRender() {
  const box = document.getElementById('adm-man-ignorate');
  if (!box) return;
  const tutte = _admIgnRighe();
  const tipi = {};
  tutte.forEach(r => { tipi[r.tipo] = (tipi[r.tipo] || 0) + 1; });
  const nomeTipo = t => (typeof CPA_TIPI !== 'undefined' && CPA_TIPI[t] ? CPA_TIPI[t].etichetta : t);
  if (!box.querySelector('#adm-ign-lista')) {
    box.innerHTML =
      '<div class="db-panel">' +
        '<div class="adm-bar">' +
          '<input type="search" class="adm-input" style="flex:1 1 200px;max-width:300px;" placeholder="Cerca titolo, cantiere, autore…" data-adm-in="ign-cerca">' +
          '<select class="adm-input" data-adm-in="ign-tipo" id="adm-ign-tipo"></select>' +
          '<span id="adm-ign-n" class="adm-muto" style="margin-left:auto;font-size:13px;"></span>' +
        '</div>' +
        '<div class="adm-nota" style="padding:0 16px 10px;">Anomalie del Controllo anomalie che qualcuno ha segnato «🗄 Ignora»: non contano più in nessun conteggio (pulsante, Chiusura settimana, solleciti, PDF). «Ripristina» le rimette fra quelle da guardare, per tutti.</div>' +
        '<div id="adm-ign-lista" class="adm-scroll"></div>' +
      '</div>';
  }
  const sel = document.getElementById('adm-ign-tipo');
  if (sel) sel.innerHTML = '<option value="">Tutti i tipi</option>' + Object.keys(tipi).sort().map(t =>
    '<option value="' + esc(t) + '"' + (_admMan.ign.tipo === t ? ' selected' : '') + '>' + esc(nomeTipo(t)) + ' (' + tipi[t] + ')</option>').join('');
  const q = _admMan.ign.cerca.trim().toLowerCase();
  const righe = tutte.filter(r => (!_admMan.ign.tipo || r.tipo === _admMan.ign.tipo) &&
      (!q || [r.titolo, r.dove, r.autore_nome, r.autore_email].join(' ').toLowerCase().includes(q)))
    .sort((a, b) => (b.anno * 100 + b.week) - (a.anno * 100 + a.week) || String(b.created_at).localeCompare(String(a.created_at)));
  const n = document.getElementById('adm-ign-n');
  if (n) n.textContent = righe.length + ' di ' + tutte.length;
  const lista = document.getElementById('adm-ign-lista');
  if (typeof _cpaIgn !== 'undefined' && !_cpaIgn.caricato) { lista.innerHTML = '<div class="adm-vuoto">Caricamento…</div>'; return; }
  if (!righe.length) { lista.innerHTML = '<div class="adm-vuoto">' + (tutte.length ? 'Nessuna anomalia con questi filtri.' : 'Nessuna anomalia ignorata.') + '</div>'; return; }
  const GG = ['lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
  lista.innerHTML = '<table class="adm-tab"><thead><tr><th>Settimana</th><th>Tipo</th><th>Anomalia</th><th>Ignorata da</th><th></th></tr></thead><tbody>' +
    righe.map(r => '<tr>' +
      '<td class="adm-muto">W' + r.week + '/' + r.anno + (r.giorno != null && GG[r.giorno] ? ' · ' + GG[r.giorno] : '') + '</td>' +
      '<td>' + esc(nomeTipo(r.tipo)) + '</td>' +
      '<td><b>' + esc(r.titolo || '—') + '</b>' + (r.dove ? '<div class="adm-muto" style="font-size:12px;white-space:normal;">' + esc(r.dove) + '</div>' : '') + '</td>' +
      '<td class="adm-muto">' + esc(r.autore_nome || admNomeUtente(r.autore_email)) + '<div style="font-size:12px;">' + esc(admQuando(r.created_at)) + '</div></td>' +
      '<td style="text-align:right;"><button type="button" class="adm-btn adm-btn-sm" data-adm-az="ign-ripristina" data-id="' + esc(r.anomalia_id) + '">Ripristina</button></td>' +
    '</tr>').join('') + '</tbody></table>';
}

ADM_AZIONI['ign-cerca'] = el => { _admMan.ign.cerca = el.value; admIgnRender(); };
ADM_AZIONI['ign-tipo'] = el => { _admMan.ign.tipo = el.value; admIgnRender(); };
ADM_AZIONI['ign-ripristina'] = async (btn) => {
  const id = btn.dataset.id;
  const r = _cpaIgn.righe[id];
  if (!r) return;
  btn.disabled = true;
  try {
    const { error } = await _sbClient.from(CPA_IGN_TABLE).delete().eq('anomalia_id', id);
    if (error) throw error;
    delete _cpaIgn.righe[id];
    sbLogActivity('Anomalia ripristinata', { tipo: r.tipo, settimana: r.week + '/' + r.anno, titolo: r.titolo || '' });
    if (typeof _cpaIgnAggiornaVista === 'function') _cpaIgnAggiornaVista();
    admIgnRender();
  } catch (e) {
    btn.disabled = false;
    showAlertModal('Impossibile ripristinare: ' + ((e && e.message) || e));
  }
};
