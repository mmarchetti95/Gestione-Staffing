/* ==================== LOGISTICA: MODALI ====================
   - «Assegna alloggio» (#lg-modal, z-index 99960): persone × notti × struttura + stato,
     codice prenotazione, note. Si apre da una cella (una persona, una notte), dalla cella
     notte della riga squadra (tutta la squadra, quella notte) o da «🏨 Assegna settimana»
     (le notti in cui serve). Salva con un upsert su (notte, operatore): un alloggio già
     presente per quella persona e quella notte viene sostituito, dopo conferma se cambia
     struttura. «Togli alloggio» cancella le righe di persone × notti selezionate.
   - Anagrafica strutture (#lg-str-modal, z-index 99965: sopra «Assegna» quando la si apre
     da lì con «＋ Nuova struttura»). Posizione = coordinate incollate («lat, lng», per
     esempio da Google Maps), altrimenti il comune geocodificato con geocodifica().
   - Rooming list (#lg-rl-modal, z-index 99960): per struttura chi dorme dove nella settimana,
     da copiare o mandare per email. Sola lettura. */

let _lgM = null;          // stato del modal «Assegna alloggio»
let _lgStr = null;        // stato del modal strutture: { vista: 'lista'|'form', cerca, form, onScelta }

function _lgModalEl(id, z) {
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement('div');
    el.id = id;
    el.className = 'lg-modal-back no-print';
    el.style.zIndex = String(z);
    document.body.appendChild(el);
  }
  el.style.display = 'flex';
  return el;
}
function _lgModalChiudi(id) {
  const el = document.getElementById(id);
  if (el) { el.style.display = 'none'; el.innerHTML = ''; }
}

function _lgUltimoStato() {
  try { const s = localStorage.getItem('lg_ultimo_stato'); return LG_STATI[s] ? s : 'confermata'; } catch (_) { return 'confermata'; }
}

/* ----- Apertura «Assegna alloggio» ----- */

function _lgMApri(cfg) {
  const idx = _lgIndicePernotti(_lgRigheSettimana());
  _lgM = {
    titolo: cfg.titolo,
    commessa: cfg.commessa || '',
    squadra: cfg.squadra || '',
    persone: cfg.persone,                 // nomi mostrati nella lista
    sel: new Set(cfg.sel),
    notti: new Set(cfg.notti),
    strutturaId: null, stato: _lgUltimoStato(), codice: '', note: '',
    cerca: '', errore: '', salvando: false,
    soloServe: !!cfg.soloServe,           // scrive solo le coppie persona/notte dove serve o c'è già un alloggio
    soloLettura: !lgPuoScrivere(),
  };
  // Precompila dai pernotti già presenti nelle celle scelte (il più frequente)
  const presenti = [];
  _lgM.sel.forEach(p => _lgM.notti.forEach(n => { const r = idx[p + '|' + _lgDataNotte(n)]; if (r) presenti.push(r); }));
  if (presenti.length) {
    const conta = {};
    presenti.forEach(r => { conta[r.struttura_id] = (conta[r.struttura_id] || 0) + 1; });
    const id = Number(Object.keys(conta).sort((a, b) => conta[b] - conta[a])[0]);
    const r0 = presenti.find(r => r.struttura_id === id);
    _lgM.strutturaId = id;
    _lgM.stato = r0.stato;
    _lgM.codice = r0.codice_prenotazione || '';
    _lgM.note = r0.note || '';
  }
  _lgMRender();
}

function lgApriCella(ci, si, mi, n) {
  const s = _lg.modello && _lg.modello.comm[ci] && _lg.modello.comm[ci].squadre[si];
  if (!s || !s.membri[mi]) return;
  _lgMApri({
    titolo: s.membri[mi].nome + ' · ' + s.nome,
    commessa: s.commessa, squadra: s.nome,
    persone: s.membri.map(m => m.nome), sel: [s.membri[mi].nome], notti: [n],
  });
}

/* notti = [n] dalla cella notte della squadra, null = «Assegna settimana» (notti in cui serve). */
function lgApriSquadra(ci, si, notti) {
  if (!lgPuoScrivere()) return;
  const mod = _lg.modello;
  const s = mod && mod.comm[ci] && mod.comm[ci].squadre[si];
  if (!s) return;
  const idx = _lgIndicePernotti(_lgRigheSettimana());
  const visibili = lgNottiVisibili(_lgRigheSettimana());
  const candidate = notti || visibili;
  const sel = [], nottiSel = new Set();
  s.membri.forEach(m => {
    const p = mod.persone[m.nome];
    let serve = false;
    candidate.forEach(n => {
      const an = lgAnalisi(p, n, idx);
      if (an.serve || an.pern) { serve = true; nottiSel.add(n); }
    });
    if (serve) sel.push(m.nome);
  });
  _lgMApri({
    titolo: s.nome + ' · ' + s.commessa,
    commessa: s.commessa, squadra: s.nome,
    persone: s.membri.map(m => m.nome),
    sel: sel.length ? sel : s.membri.map(m => m.nome),
    notti: notti ? notti : (nottiSel.size ? [...nottiSel] : LG_NOTTI_BASE),
    soloServe: sel.length > 0,
  });
}

function lgApriOrfano(id) {
  const r = (_lgRigheSettimana() || []).find(x => x.id === id);
  if (!r) return;
  const n = _lgIndiceNotte(r.notte);
  if (n === null) return;
  _lgMApri({
    titolo: r.operatore + ' · non in Griglia questa settimana',
    commessa: r.commessa || '', squadra: r.squadra || '',
    persone: [r.operatore], sel: [r.operatore], notti: [n],
  });
}

/* ----- Render «Assegna alloggio» ----- */

/* Cantieri di riferimento per ordinare le strutture: quelli del giorno dopo delle notti
   scelte, per le persone scelte; altrimenti tutta la settimana di quelle persone. */
function _lgMRiferimento() {
  const mod = _lg.modello;
  const voci = [];
  if (!mod) return voci;
  _lgM.sel.forEach(nome => {
    const p = mod.persone[nome];
    if (!p) return;
    _lgM.notti.forEach(n => _lgRiferimento(p, n).forEach(v => voci.push(v)));
  });
  if (!voci.length) _lgM.sel.forEach(nome => { const p = mod.persone[nome]; if (p) p.giorni.forEach(vv => vv.forEach(v => voci.push(v))); });
  return voci;
}

function _lgMStruttureOrdinate() {
  const rif = _lgMRiferimento();
  const q = _lgNorm(_lgM.cerca);
  return (_lg.strutture || [])
    .filter(s => s.attiva || s.id === _lgM.strutturaId)
    .filter(s => !q || _lgNorm([s.nome, s.comune, s.provincia, s.indirizzo, s.referente].join(' ')).indexOf(q) >= 0)
    .map(s => ({ s, km: (s.lat != null && s.lng != null) ? _lgKmMin(s.lat, s.lng, rif) : null }))
    .sort((a, b) => {
      if (a.s.id === _lgM.strutturaId) return -1;
      if (b.s.id === _lgM.strutturaId) return 1;
      if (a.km !== null && b.km !== null) return a.km - b.km;
      if (a.km !== null) return -1;
      if (b.km !== null) return 1;
      return a.s.nome.localeCompare(b.s.nome);
    });
}

function _lgMListaStruttureHtml() {
  const lista = _lgMStruttureOrdinate();
  if (!(_lg.strutture || []).length) return '<div class="lg-m-vuoto">Nessuna struttura in anagrafica: aggiungila con «＋ Nuova struttura».</div>';
  if (!lista.length) return '<div class="lg-m-vuoto">Nessuna struttura corrisponde alla ricerca.</div>';
  return lista.slice(0, 60).map(({ s, km }) => {
    const on = s.id === _lgM.strutturaId;
    return '<div class="lg-m-str' + (on ? ' on' : '') + (s.attiva ? '' : ' off') + '" data-lgm-str="' + s.id + '">' +
      '<div class="lg-m-str-nome">' + (on ? '● ' : '') + esc(s.nome) + ' <span class="lg-m-str-tipo">' + esc(LG_TIPI[s.tipo] || '') + (s.attiva ? '' : ' · disattivata') + '</span></div>' +
      '<div class="lg-m-str-sub">' + esc([s.comune ? s.comune + (s.provincia ? ' (' + s.provincia + ')' : '') : '', s.telefono ? '☎ ' + s.telefono : ''].filter(Boolean).join(' · ')) +
      (km !== null ? ' <span class="lg-m-km' + (km > LG_KM_LONTANO ? ' lontano' : '') + '">📍 ' + Math.round(km) + ' km</span>' : '') + '</div>' +
    '</div>';
  }).join('');
}

/* Coppie persona/notte da scrivere: tutte quelle scelte, oppure (soloServe) solo dove
   l'alloggio serve o c'è già: con «Assegna settimana» chi rientra il giovedì non si vede
   prenotare la notte Gio→Ven solo perché la serve a un compagno. */
function _lgMCoppie() {
  const mod = _lg.modello;
  const idx = _lgIndicePernotti(_lgRigheSettimana());
  const out = [];
  _lgM.sel.forEach(nome => _lgM.notti.forEach(n => {
    if (_lgM.soloServe) {
      const p = mod && mod.persone[nome];
      const an = lgAnalisi(p, n, idx);
      if (p && !an.serve && !an.pern) return;
    }
    out.push({ nome, n, r: idx[nome + '|' + _lgDataNotte(n)] || null });
  }));
  return out;
}

function _lgMConteggi() {
  const idx = _lgIndicePernotti(_lgRigheSettimana());
  let sostituisci = 0, esistenti = 0;
  const coppie = _lgMCoppie();
  coppie.forEach(c => { if (c.r && _lgM.strutturaId && c.r.struttura_id !== _lgM.strutturaId) sostituisci++; });
  _lgM.sel.forEach(p => _lgM.notti.forEach(n => { if (idx[p + '|' + _lgDataNotte(n)]) esistenti++; }));
  return { scrivi: coppie.length, sostituisci, esistenti, tutte: _lgM.sel.size * _lgM.notti.size };
}

function _lgMRender() {
  if (!_lgM) return;
  const el = _lgModalEl('lg-modal', 99960);
  const ro = _lgM.soloLettura;
  const mod = _lg.modello;
  const idx = _lgIndicePernotti(_lgRigheSettimana());

  const persone = _lgM.persone.map(nome => {
    const p = mod && mod.persone[nome];
    const gia = [];
    _lgM.notti.forEach(n => {
      const r = idx[nome + '|' + _lgDataNotte(n)];
      if (r) { const s = lgStruttura(r.struttura_id); gia.push(_lgLabelNotte(n) + ': ' + (s ? s.nome : '?')); }
    });
    return '<label class="lg-m-pers' + (_lgM.sel.has(nome) ? ' on' : '') + '" title="' + esc(gia.join('\n')) + '">' +
      '<input type="checkbox" data-lgm-pers="' + esc(nome) + '"' + (_lgM.sel.has(nome) ? ' checked' : '') + (ro ? ' disabled' : '') + '> ' +
      esc(nome) + (gia.length ? ' <span class="lg-m-gia">🛏 ' + gia.length + '</span>' : '') + (p ? '' : ' <span class="lg-m-gia">non in Griglia</span>') +
    '</label>';
  }).join('');

  const notti = LG_NOTTI_TUTTE.map(n => {
    let serve = 0;
    _lgM.sel.forEach(nome => { const p = mod && mod.persone[nome]; if (p && lgAnalisi(p, n, idx).serve) serve++; });
    return '<label class="lg-m-notte' + (_lgM.notti.has(n) ? ' on' : '') + '">' +
      '<input type="checkbox" data-lgm-notte="' + n + '"' + (_lgM.notti.has(n) ? ' checked' : '') + (ro ? ' disabled' : '') + '> ' +
      '<b>' + esc(_lgLabelNotte(n)) + '</b> <span class="lg-m-data">' + _lgDdMm(_lgDataNotte(n)) + '</span>' +
      (serve ? ' <span class="lg-m-serve" title="Persone scelte che lavorano il giorno prima e il giorno dopo senza alloggio">⚠ ' + serve + '</span>' : '') +
    '</label>';
  }).join('');

  const st = lgStruttura(_lgM.strutturaId);
  const c = _lgMConteggi();
  let riepilogo = '';
  if (!ro) {
    riepilogo = c.scrivi + ' pernott' + (c.scrivi === 1 ? 'o' : 'i') + ' da scrivere' +
      (c.scrivi < c.tutte ? ' (su ' + c.tutte + ' combinazioni: solo dove serve)' : ' (' + _lgM.sel.size + ' persone × ' + _lgM.notti.size + ' notti)');
    if (c.sostituisci) riepilogo += ' · <b class="lg-m-warn">' + c.sostituisci + ' sostituiscono un alloggio in un\'altra struttura</b>';
  }

  el.innerHTML =
    '<div class="lg-modal-box" style="max-width:900px;">' +
      '<div class="lg-m-head"><div><div class="lg-m-tit">🏨 Alloggio · ' + esc(_lgM.titolo) + '</div>' +
        '<div class="lg-m-sub">Settimana ' + _lg.week + ' · ' + _lgDdMm(_lgDataNotte(0)) + ' – ' + _lgDdMm(_lgDataNotte(5)) + (ro ? ' · sola lettura' : '') + '</div></div>' +
        '<button class="lg-x" data-lgm="chiudi" title="Chiudi">✕</button></div>' +
      '<div class="lg-m-body lg-m-body-2col">' +   // le due colonne scorrono ciascuna per conto suo (v18.356.0)
        '<div class="lg-m-col">' +
          '<div class="lg-m-sez">Persone' + (ro ? '' : ' <span class="lg-m-link" data-lgm="tutti">tutti</span> · <span class="lg-m-link" data-lgm="nessuno">nessuno</span>') + '</div>' +
          '<div class="lg-m-pers-lista">' + persone + '</div>' +
          '<div class="lg-m-sez">Notti</div>' +
          '<div class="lg-m-notti">' + notti + '</div>' +
          (ro ? '' : '<label class="lg-check" style="margin-top:6px;" title="Scrive solo le notti in cui la persona lavora il giorno prima e il giorno dopo lontano da casa, o ha già un alloggio da aggiornare"><input type="checkbox" data-lgm-solo' + (_lgM.soloServe ? ' checked' : '') + '> Solo dove serve (non prenotare notti a chi non lavora il giorno dopo)</label>') +
          '<div class="lg-m-sez">Prenotazione</div>' +
          '<div class="lg-m-campi">' +
            '<label>Stato<select class="lg-input" data-lgm-campo="stato"' + (ro ? ' disabled' : '') + '>' +
              Object.keys(LG_STATI).map(k => '<option value="' + k + '"' + (k === _lgM.stato ? ' selected' : '') + '>' + LG_STATI[k].icona + ' ' + LG_STATI[k].label + '</option>').join('') +
            '</select></label>' +
            '<label>Codice prenotazione<input class="lg-input" data-lgm-campo="codice" value="' + esc(_lgM.codice) + '"' + (ro ? ' disabled' : '') + '></label>' +
            '<label style="grid-column:1/-1;">Note (camere, orari, accordi…)<textarea class="lg-input" rows="2" data-lgm-campo="note"' + (ro ? ' disabled' : '') + '>' + esc(_lgM.note) + '</textarea></label>' +
          '</div>' +
        '</div>' +
        '<div class="lg-m-col lg-m-col-str">' +
          '<div class="lg-m-sez">Struttura' + (st ? ': <b>' + esc(st.nome) + '</b>' : '') + '</div>' +
          (st ? _lgStrSchedaHtml(st) : '') +
          (ro ? '' :
            '<div style="display:flex;gap:6px;margin:6px 0;"><input class="lg-input" data-lgm-campo="cerca" type="search" placeholder="Cerca struttura…" value="' + esc(_lgM.cerca) + '" style="flex:1;">' +
            '<button class="prg-btn" data-lgm="cerca" data-help-key="lg-cerca" title="Alberghi e B&B intorno al cantiere: ricerca su Google Maps e Booking.com, e strutture già in anagrafica">🔎 Cerca vicino</button>' +
            '<button class="prg-btn" data-lgm="nuova">＋ Nuova</button></div>' +
            '<div class="lg-m-str-hint">Ordinate per distanza dal cantiere del giorno dopo.</div>' +
            '<div id="lg-m-str-lista" class="lg-m-str-lista">' + _lgMListaStruttureHtml() + '</div>') +
        '</div>' +
      '</div>' +
      '<div class="lg-m-foot">' +
        (ro ? '' : '<button class="prg-btn lg-btn-del" data-lgm="togli"' + (c.esistenti ? '' : ' disabled') + ' title="Cancella gli alloggi già presenti per le persone e le notti scelte">🗑 Togli alloggio' + (c.esistenti ? ' (' + c.esistenti + ')' : '') + '</button>') +
        '<div class="lg-m-riep">' + riepilogo + (_lgM.errore ? ' <span class="lg-m-err">' + esc(_lgM.errore) + '</span>' : '') + '</div>' +
        '<button class="prg-btn" data-lgm="chiudi">' + (ro ? 'Chiudi' : 'Annulla') + '</button>' +
        (ro ? '' : '<button class="prg-btn prg-btn-pri" data-lgm="salva"' + (_lgM.salvando ? ' disabled' : '') + '>' + (_lgM.salvando ? 'Salvataggio…' : 'Salva') + '</button>') +
      '</div>' +
    '</div>';
  _lgMBind(el);
}

function _lgMBind(el) {
  if (el._lgLegato) return;
  el._lgLegato = true;
  el.addEventListener('click', (ev) => {
    if (ev.target === el) { lgMChiudi(); return; }
    const a = ev.target.closest('[data-lgm]');
    if (a) {
      const k = a.getAttribute('data-lgm');
      if (k === 'chiudi') lgMChiudi();
      else if (k === 'salva') lgMSalva();
      else if (k === 'togli') lgMTogli();
      else if (k === 'tutti') { _lgM.persone.forEach(p => _lgM.sel.add(p)); _lgMRender(); }
      else if (k === 'nessuno') { _lgM.sel.clear(); _lgMRender(); }
      else if (k === 'cerca') lgMCercaVicino();
      else if (k === 'nuova') lgApriStrutture({ nuova: true, onScelta: id => { if (_lgM) { _lgM.strutturaId = id; _lgM.cerca = ''; _lgMRender(); } } });
      return;
    }
    const s = ev.target.closest('[data-lgm-str]');
    if (s && !_lgM.soloLettura) { _lgM.strutturaId = Number(s.getAttribute('data-lgm-str')); _lgM.errore = ''; _lgMRender(); }
  });
  el.addEventListener('change', (ev) => {
    const t = ev.target;
    if (!_lgM) return;
    if (t.hasAttribute('data-lgm-pers')) {
      const n = t.getAttribute('data-lgm-pers');
      if (t.checked) _lgM.sel.add(n); else _lgM.sel.delete(n);
      _lgMRender();
    } else if (t.hasAttribute('data-lgm-notte')) {
      const n = Number(t.getAttribute('data-lgm-notte'));
      if (t.checked) _lgM.notti.add(n); else _lgM.notti.delete(n);
      _lgMRender();
    } else if (t.hasAttribute('data-lgm-solo')) {
      _lgM.soloServe = t.checked;
      _lgMRender();
    } else if (t.getAttribute('data-lgm-campo') === 'stato') {
      _lgM.stato = t.value;
    }
  });
  el.addEventListener('input', (ev) => {
    const t = ev.target;
    if (!_lgM) return;
    const c = t.getAttribute('data-lgm-campo');
    if (c === 'codice') _lgM.codice = t.value;
    else if (c === 'note') _lgM.note = t.value;
    else if (c === 'cerca') {
      _lgM.cerca = t.value;
      const l = document.getElementById('lg-m-str-lista');
      if (l) l.innerHTML = _lgMListaStruttureHtml();
    }
  });
}

/* «🔎 Cerca vicino» dall'assegnazione: cantieri del giorno dopo delle notti scelte, date
   dalla prima notte alla mattina dopo l'ultima, una persona = una camera. */
function lgMCercaVicino() {
  if (!_lgM) return;
  const notti = [..._lgM.notti].sort((a, b) => a - b);
  const n = _lgM.sel.size || 1;
  lgCercaApri({
    voci: _lgMRiferimento(),
    checkin: notti.length ? _lgDataNotte(notti[0]) : null,
    checkout: notti.length ? _lgDataNotte(notti[notti.length - 1] + 1) : null,
    adulti: n, camere: n,
    onScelta: id => { if (_lgM) { _lgM.strutturaId = id; _lgM.errore = ''; _lgMRender(); } },
  });
}

function lgMChiudi() {
  _lgM = null;
  _lgModalChiudi('lg-modal');
}

async function lgMSalva() {
  if (!_lgM || _lgM.salvando) return;
  if (!lgPuoScrivere()) { showAlertModal('Il tuo ruolo non può modificare gli alloggi.'); return; }
  if (!_lgM.strutturaId) { _lgM.errore = 'Scegli una struttura.'; _lgMRender(); return; }
  if (!_lgM.sel.size || !_lgM.notti.size) { _lgM.errore = 'Scegli almeno una persona e una notte.'; _lgMRender(); return; }
  const c = _lgMConteggi();
  if (!c.scrivi) { _lgM.errore = 'Nessuna notte da scrivere: alle persone scelte non serve un alloggio in quelle notti (togli la spunta «Solo dove serve» per prenotare comunque).'; _lgMRender(); return; }
  if (c.sostituisci) {
    const ok = await showConfirmAsync(c.sostituisci + ' pernott' + (c.sostituisci === 1 ? 'o è' : 'i sono') + ' già in un\'altra struttura e verr' + (c.sostituisci === 1 ? 'à sostituito' : 'anno sostituiti') + '. Continuare?', 'Sostituisci');
    if (!ok || !_lgM) return;
  }
  const righe = _lgMCoppie().map(cp => ({
    notte: _lgDataNotte(cp.n), operatore: cp.nome, struttura_id: _lgM.strutturaId, stato: _lgM.stato,
    codice_prenotazione: _lgM.codice.trim() || null, note: _lgM.note.trim() || null,
    commessa: _lgM.commessa || null, squadra: _lgM.squadra || null,
  }));
  _lgM.salvando = true; _lgM.errore = ''; _lgMRender();
  try {
    const { error } = await _sbClient.from(LG_T_PERNOTTO).upsert(righe, { onConflict: 'notte,operatore' });
    if (error) throw error;
    try { localStorage.setItem('lg_ultimo_stato', _lgM.stato); } catch (_) {}
    const st = lgStruttura(_lgM.strutturaId);
    sbLogActivity('Logistica: alloggio assegnato', { struttura: st ? st.nome : _lgM.strutturaId, pernotti: righe.map(r => r.operatore + ' ' + r.notte), stato: _lgM.stato });
    lgMChiudi();
    undoToast('🏨 ' + righe.length + ' pernott' + (righe.length === 1 ? 'o salvato' : 'i salvati'));
    await lgCaricaSettimana(_lg.anno, _lg.week, true);
    lgRender();
  } catch (e) {
    if (_lgM) { _lgM.salvando = false; _lgM.errore = 'Errore nel salvataggio: ' + ((e && e.message) || String(e)); _lgMRender(); }
  }
}

async function lgMTogli() {
  if (!_lgM || !lgPuoScrivere()) return;
  const idx = _lgIndicePernotti(_lgRigheSettimana());
  const ids = [];
  _lgM.sel.forEach(p => _lgM.notti.forEach(n => { const r = idx[p + '|' + _lgDataNotte(n)]; if (r) ids.push(r.id); }));
  if (!ids.length) return;
  if (!(await showConfirmAsync('Togliere ' + ids.length + ' pernott' + (ids.length === 1 ? 'o' : 'i') + ' (persone e notti scelte)?', 'Togli'))) return;
  try {
    const { error } = await _sbClient.from(LG_T_PERNOTTO).delete().in('id', ids);
    if (error) throw error;
    sbLogActivity('Logistica: alloggio tolto', { persone: _lgM ? [..._lgM.sel] : [], notti: _lgM ? [..._lgM.notti].map(n => _lgDataNotte(n)) : [], n: ids.length });
    lgMChiudi();
    undoToast('🗑 ' + ids.length + ' pernott' + (ids.length === 1 ? 'o tolto' : 'i tolti'));
    await lgCaricaSettimana(_lg.anno, _lg.week, true);
    lgRender();
  } catch (e) {
    showAlertModal('Impossibile togliere gli alloggi: ' + ((e && e.message) || String(e)));
  }
}

/* ----- Scheda struttura (riferimenti) ----- */

function _lgStrSchedaHtml(s) {
  const tel = s.telefono ? '<a href="tel:' + esc(String(s.telefono).replace(/[^\d+]/g, '')) + '">☎ ' + esc(s.telefono) + '</a>' : '';
  const mail = s.email ? '<a href="mailto:' + esc(s.email) + '">✉ ' + esc(s.email) + '</a>' : '';
  const ind = [s.indirizzo, s.comune ? s.comune + (s.provincia ? ' (' + s.provincia + ')' : '') : ''].filter(Boolean).join(', ');
  const mappa = (s.lat != null && s.lng != null)
    ? 'https://www.google.com/maps/search/?api=1&query=' + s.lat + ',' + s.lng
    : (ind ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(s.nome + ', ' + ind) : '');
  const sito = s.sito ? '<a href="' + esc(/^https?:\/\//i.test(s.sito) ? s.sito : 'https://' + s.sito) + '" target="_blank" rel="noopener">🌐 Sito</a>' : '';
  return '<div class="lg-scheda">' +
    '<div>' + esc(LG_TIPI[s.tipo] || '') + (ind ? ' · ' + esc(ind) : '') + (mappa ? ' · <a href="' + esc(mappa) + '" target="_blank" rel="noopener">mappa</a>' : '') + '</div>' +
    ((tel || mail || sito) ? '<div class="lg-scheda-link">' + [tel, mail, sito].filter(Boolean).join(' ') + '</div>' : '') +
    (s.referente ? '<div>Referente: ' + esc(s.referente) + '</div>' : '') +
    (s.note ? '<div class="lg-scheda-note">' + esc(s.note) + '</div>' : '') +
  '</div>';
}

/* ----- Anagrafica strutture ----- */

function lgApriStrutture(opts) {
  opts = opts || {};
  _lgStr = { vista: 'lista', cerca: '', form: null, onScelta: opts.onScelta || null, errore: '', salvando: false };
  if (opts.nuova) _lgStrForm(null);
  else _lgStrRender();
  if (!_lg.strutture) lgCaricaStrutture(true).then(() => _lgStrRender()).catch(() => {});
}

function _lgStrForm(s) {
  _lgStr.vista = 'form';
  _lgStr.errore = '';
  _lgStr.form = s ? Object.assign({}, s, { coord: (s.lat != null && s.lng != null) ? s.lat + ', ' + s.lng : '' })
    : { id: null, nome: '', tipo: 'hotel', indirizzo: '', comune: '', provincia: '', telefono: '', email: '', referente: '', sito: '', note: '', coord: '', attiva: true };
  _lgStrRender();
}

function _lgStrUsi() {
  const usi = {};
  Object.values(_lg.pernotti).forEach(rr => (rr || []).forEach(r => { usi[r.struttura_id] = (usi[r.struttura_id] || 0) + 1; }));
  return usi;
}

function _lgStrRender() {
  if (!_lgStr) return;
  const el = _lgModalEl('lg-str-modal', 99965);
  const puo = lgPuoScrivere();
  let corpo = '';
  if (_lgStr.vista === 'form') {
    const f = _lgStr.form;
    const campo = (k, label, extra) => '<label>' + label + '<input class="lg-input" data-lgs-campo="' + k + '" value="' + esc(f[k] == null ? '' : String(f[k])) + '"' + (extra || '') + '></label>';
    corpo =
      '<div class="lg-m-campi lg-str-form">' +
        campo('nome', 'Nome *', ' style="font-weight:600;"') +
        '<label>Tipo<select class="lg-input" data-lgs-campo="tipo">' + Object.keys(LG_TIPI).map(k => '<option value="' + k + '"' + (k === f.tipo ? ' selected' : '') + '>' + LG_TIPI[k] + '</option>').join('') + '</select></label>' +
        campo('indirizzo', 'Indirizzo') +
        campo('comune', 'Comune *') +
        campo('provincia', 'Provincia (sigla)', ' maxlength="2" style="text-transform:uppercase;"') +
        campo('coord', 'Coordinate (facoltative)', ' placeholder="es. 46.1699, 9.8711"') +
        campo('telefono', 'Telefono') +
        campo('email', 'Email') +
        campo('referente', 'Referente') +
        campo('sito', 'Sito web') +
        '<label style="grid-column:1/-1;">Note (convenzione, parcheggio furgoni, colazione, orari check-in…)<textarea class="lg-input" rows="3" data-lgs-campo="note">' + esc(f.note || '') + '</textarea></label>' +
        '<div class="lg-m-str-hint" style="grid-column:1/-1;">Senza coordinate la posizione è il centro del comune (basta per le distanze dai cantieri). Per la posizione esatta incolla «lat, lng» da Google Maps (tasto destro sul punto).</div>' +
      '</div>';
  } else {
    const q = _lgNorm(_lgStr.cerca);
    const usi = _lgStrUsi();
    const lista = (_lg.strutture || []).filter(s => !q || _lgNorm([s.nome, s.comune, s.provincia, s.indirizzo, s.referente, s.telefono, s.email].join(' ')).indexOf(q) >= 0);
    corpo =
      '<div style="display:flex;gap:6px;margin-bottom:8px;"><input class="lg-input" data-lgs-campo="__cerca" type="search" placeholder="Cerca per nome, comune, referente…" value="' + esc(_lgStr.cerca) + '" style="flex:1;">' +
      '<button class="prg-btn" data-lgs="cerca" data-help-key="lg-cerca">🔎 Cerca vicino ai cantieri</button>' +
      (puo ? '<button class="prg-btn prg-btn-pri" data-lgs="nuova">＋ Nuova struttura</button>' : '') + '</div>' +
      (!_lg.strutture ? '<div class="lg-m-vuoto">⏳ Caricamento…</div>' :
        !lista.length ? '<div class="lg-m-vuoto">' + ((_lg.strutture || []).length ? 'Nessuna struttura corrisponde alla ricerca.' : 'Nessuna struttura in anagrafica.') + '</div>' :
        '<div id="lg-str-lista" class="lg-str-lista">' + lista.map(s =>
          '<div class="lg-str-riga' + (s.attiva ? '' : ' off') + '">' +
            '<div style="flex:1;min-width:0;"><div class="lg-m-str-nome">' + esc(s.nome) + ' <span class="lg-m-str-tipo">' + esc(LG_TIPI[s.tipo] || '') + (s.attiva ? '' : ' · disattivata') + (usi[s.id] ? ' · ' + usi[s.id] + ' pernotti nelle settimane aperte' : '') + '</span></div>' +
            _lgStrSchedaHtml(s) + '</div>' +
            '<div class="lg-str-azioni">' +
              (_lgStr.onScelta && s.attiva ? '<button class="prg-btn prg-btn-pri" data-lgs="scegli" data-id="' + s.id + '">Scegli</button>' : '') +
              (puo ? '<button class="prg-btn" data-lgs="modifica" data-id="' + s.id + '">✎</button>' +
                '<button class="prg-btn" data-lgs="attiva" data-id="' + s.id + '" title="' + (s.attiva ? 'Disattiva: non compare più fra le strutture da scegliere' : 'Riattiva') + '">' + (s.attiva ? '⏸' : '▶') + '</button>' +
                '<button class="prg-btn lg-btn-del" data-lgs="elimina" data-id="' + s.id + '" title="Elimina (solo se mai usata)">🗑</button>' : '') +
            '</div>' +
          '</div>').join('') + '</div>');
  }
  const form = _lgStr.vista === 'form';
  el.innerHTML =
    '<div class="lg-modal-box" style="max-width:760px;">' +
      '<div class="lg-m-head"><div class="lg-m-tit">' + (form ? (_lgStr.form.id ? '✎ Modifica struttura' : '＋ Nuova struttura') : '🏨 Strutture') + '</div>' +
        '<button class="lg-x" data-lgs="chiudi" title="Chiudi">✕</button></div>' +
      '<div class="lg-m-body" style="display:block;">' + corpo + '</div>' +
      (form ? '<div class="lg-m-foot"><div class="lg-m-riep">' + (_lgStr.errore ? '<span class="lg-m-err">' + esc(_lgStr.errore) + '</span>' : '') + '</div>' +
        '<button class="prg-btn" data-lgs="indietro">Annulla</button>' +
        '<button class="prg-btn prg-btn-pri" data-lgs="salva"' + (_lgStr.salvando ? ' disabled' : '') + '>' + (_lgStr.salvando ? 'Salvataggio…' : 'Salva') + '</button></div>' : '') +
    '</div>';
  _lgStrBind(el);
}

function _lgStrBind(el) {
  if (el._lgLegato) return;
  el._lgLegato = true;
  el.addEventListener('click', (ev) => {
    if (ev.target === el) { lgStrChiudi(); return; }
    const b = ev.target.closest('[data-lgs]');
    if (!b || !_lgStr) return;
    const k = b.getAttribute('data-lgs');
    const id = Number(b.getAttribute('data-id'));
    if (k === 'chiudi') lgStrChiudi();
    else if (k === 'nuova') _lgStrForm(null);
    else if (k === 'cerca') {
      // Tutti i cantieri della settimana mostrata in Logistica, i più frequenti prima
      const voci = [];
      ((_lg.modello && _lg.modello.comm) || []).forEach(b => b.squadre.forEach(s => s.membri.forEach(m => m.giorni.forEach(vv => vv.forEach(v => voci.push(v))))));
      lgCercaApri({ voci, onScelta: _lgStr.onScelta ? (sid => { const cb = _lgStr && _lgStr.onScelta; lgStrChiudi(); if (cb) cb(sid); }) : null });
    }
    else if (k === 'modifica') _lgStrForm(lgStruttura(id));
    else if (k === 'indietro') {
      if (_lgStr.onScelta && !_lgStr.form.id && !(_lg.strutture || []).length) lgStrChiudi();
      else { _lgStr.vista = 'lista'; _lgStrRender(); }
    }
    else if (k === 'salva') lgStrSalva();
    else if (k === 'attiva') lgStrAttiva(id);
    else if (k === 'elimina') lgStrElimina(id);
    else if (k === 'scegli') { const cb = _lgStr.onScelta; lgStrChiudi(); if (cb) cb(id); }
  });
  el.addEventListener('input', (ev) => {
    const c = ev.target.getAttribute && ev.target.getAttribute('data-lgs-campo');
    if (!c || !_lgStr) return;
    if (c === '__cerca') {
      _lgStr.cerca = ev.target.value;
      const pos = ev.target.selectionStart;
      _lgStrRender();
      const inp = el.querySelector('[data-lgs-campo="__cerca"]');
      if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch (_) {} }
    } else if (_lgStr.form) _lgStr.form[c] = ev.target.value;
  });
  el.addEventListener('change', (ev) => {
    const c = ev.target.getAttribute && ev.target.getAttribute('data-lgs-campo');
    if (c === 'tipo' && _lgStr && _lgStr.form) _lgStr.form.tipo = ev.target.value;
  });
}

function lgStrChiudi() {
  _lgStr = null;
  _lgModalChiudi('lg-str-modal');
}

async function lgStrSalva() {
  if (!_lgStr || !_lgStr.form || _lgStr.salvando) return;
  if (!lgPuoScrivere()) { showAlertModal('Il tuo ruolo non può modificare le strutture.'); return; }
  const f = _lgStr.form;
  const t = k => String(f[k] == null ? '' : f[k]).trim();
  if (!t('nome')) { _lgStr.errore = 'Il nome è obbligatorio.'; _lgStrRender(); return; }
  if (!t('comune') && !t('coord')) { _lgStr.errore = 'Serve il comune (o le coordinate).'; _lgStrRender(); return; }
  let lat = null, lng = null;
  if (t('coord')) {
    const c = pwMapParseCoords(t('coord'));
    if (!c) { _lgStr.errore = 'Coordinate non valide: scrivi «lat, lng», per esempio 46.1699, 9.8711.'; _lgStrRender(); return; }
    lat = c.lat; lng = c.lng;
  }
  _lgStr.salvando = true; _lgStr.errore = ''; _lgStrRender();
  const prov = t('provincia').toUpperCase();
  const vecchia = f.id ? lgStruttura(f.id) : null;
  if (lat === null) {
    const stessoComune = vecchia && vecchia.lat != null && _lgNorm(vecchia.comune) === _lgNorm(t('comune')) && (vecchia.provincia || '') === prov;
    if (stessoComune) { lat = vecchia.lat; lng = vecchia.lng; }
    else {
      try {
        const g = await geocodifica(t('comune') + (prov ? ' (' + prov + ')' : ''));
        if (g && (g.lat || g.lng) && g.label !== '[non trovato]') { lat = g.lat; lng = g.lng; }
      } catch (_) {}
    }
  }
  const riga = {
    nome: t('nome'), tipo: f.tipo || 'hotel', indirizzo: t('indirizzo') || null, comune: t('comune') || null,
    provincia: prov || null, lat, lng, telefono: t('telefono') || null, email: t('email') || null,
    referente: t('referente') || null, sito: t('sito') || null, note: t('note') || null,
  };
  try {
    let id = f.id;
    if (id) {
      const { error } = await _sbClient.from(LG_T_STRUTTURA).update(riga).eq('id', id);
      if (error) throw error;
    } else {
      const { data, error } = await _sbClient.from(LG_T_STRUTTURA).insert(riga).select('id').single();
      if (error) throw error;
      id = data.id;
    }
    sbLogActivity(f.id ? 'Logistica: struttura modificata' : 'Logistica: struttura creata', { id, nome: riga.nome });
    await lgCaricaStrutture(true);
    const cb = _lgStr && _lgStr.onScelta;
    if (lat === null) undoToast('⚠ Comune non trovato: struttura salvata senza posizione');
    if (cb && !f.id) { lgStrChiudi(); cb(id); }
    else if (_lgStr) { _lgStr.salvando = false; _lgStr.vista = 'lista'; _lgStrRender(); }
    lgRender();
    if (_lgM) _lgMRender();
  } catch (e) {
    if (_lgStr) { _lgStr.salvando = false; _lgStr.errore = 'Errore nel salvataggio: ' + ((e && e.message) || String(e)); _lgStrRender(); }
  }
}

async function lgStrAttiva(id) {
  const s = lgStruttura(id);
  if (!s || !lgPuoScrivere()) return;
  try {
    const { error } = await _sbClient.from(LG_T_STRUTTURA).update({ attiva: !s.attiva }).eq('id', id);
    if (error) throw error;
    await lgCaricaStrutture(true);
    _lgStrRender();
  } catch (e) { showAlertModal('Operazione non riuscita: ' + ((e && e.message) || String(e))); }
}

async function lgStrElimina(id) {
  const s = lgStruttura(id);
  if (!s || !lgPuoScrivere()) return;
  if (!(await showConfirmAsync('Eliminare la struttura «' + s.nome + '»? Si può eliminare solo se non è mai stata usata; altrimenti disattivala.', 'Elimina'))) return;
  try {
    const { error } = await _sbClient.from(LG_T_STRUTTURA).delete().eq('id', id);
    if (error) {
      if (error.code === '23503') throw new Error('la struttura è usata in uno o più pernotti: disattivala invece di eliminarla.');
      throw error;
    }
    sbLogActivity('Logistica: struttura eliminata', { id, nome: s.nome });
    await lgCaricaStrutture(true);
    _lgStrRender();
  } catch (e) { showAlertModal('Impossibile eliminare: ' + ((e && e.message) || String(e))); }
}

/* ----- Rooming list ----- */

function _lgRoomingDati() {
  const righe = _lgRigheSettimana() || [];
  const per = new Map();   // struttura_id -> { s, notti: Map(n -> righe[]) , persone: Set }
  righe.forEach(r => {
    const n = _lgIndiceNotte(r.notte);
    if (n === null) return;
    const e = per.get(r.struttura_id) || { s: lgStruttura(r.struttura_id), notti: new Map(), persone: new Set() };
    if (!e.notti.has(n)) e.notti.set(n, []);
    e.notti.get(n).push(r);
    e.persone.add(r.operatore);
    per.set(r.struttura_id, e);
  });
  return [...per.values()].sort((a, b) => ((a.s && a.s.nome) || '').localeCompare((b.s && b.s.nome) || ''));
}

function _lgRoomingTesto(e) {
  const s = e.s;
  const righe = [];
  righe.push((s ? s.nome : 'Struttura') + (s && s.comune ? ' – ' + s.comune : ''));
  righe.push('Settimana ' + _lg.week + ': ' + _lgDdMm(_lgDataNotte(0)) + ' – ' + _lgDdMm(_lgDataNotte(5)) + '/' + _lg.anno);
  righe.push('');
  [...e.notti.keys()].sort((a, b) => a - b).forEach(n => {
    const rr = e.notti.get(n).slice().sort((a, b) => a.operatore.localeCompare(b.operatore));
    righe.push('Notte ' + _lgLabelNotteLunga(n) + ' (' + rr.length + (rr.length === 1 ? ' persona' : ' persone') + '): ' +
      rr.map(r => r.operatore + (r.stato !== 'confermata' ? ' [' + (LG_STATI[r.stato] || {}).label + ']' : '')).join(', '));
  });
  const codici = [...new Set([...e.notti.values()].flat().map(r => r.codice_prenotazione).filter(Boolean))];
  if (codici.length) { righe.push(''); righe.push('Codice prenotazione: ' + codici.join(', ')); }
  return righe.join('\n');
}

function lgApriRooming() {
  const el = _lgModalEl('lg-rl-modal', 99960);
  const dati = _lgRoomingDati();
  const notti = lgNottiVisibili(_lgRigheSettimana());
  let corpo = '';
  if (!dati.length) corpo = '<div class="lg-m-vuoto">Nessun alloggio assegnato in questa settimana.</div>';
  dati.forEach((e, i) => {
    const s = e.s;
    const persone = [...e.persone].sort((a, b) => a.localeCompare(b));
    corpo += '<div class="lg-rl-card">' +
      '<div class="lg-rl-head"><div><div class="lg-m-str-nome">' + esc(s ? s.nome : 'Struttura #?') + '</div>' + (s ? _lgStrSchedaHtml(s) : '') + '</div>' +
        '<div class="lg-rl-azioni"><button class="prg-btn" data-lgrl="copia" data-i="' + i + '">📋 Copia testo</button>' +
        (s && s.email ? '<button class="prg-btn" data-lgrl="mail" data-i="' + i + '">✉ Email</button>' : '') + '</div></div>' +
      '<table class="lg-rl-tab"><thead><tr><th>Persona</th>' + notti.map(n => '<th>' + esc(_lgLabelNotte(n)) + '</th>').join('') + '</tr></thead><tbody>' +
      persone.map(p => '<tr><td>' + esc(p) + '</td>' + notti.map(n => {
        const r = (e.notti.get(n) || []).find(x => x.operatore === p);
        return '<td class="lg-rl-c">' + (r ? '<span class="lg-st-dot lg-st-' + esc(r.stato) + '" title="' + esc((LG_STATI[r.stato] || {}).label || '') + '">' + (LG_STATI[r.stato] || {}).icona + '</span>' : '') + '</td>';
      }).join('') + '</tr>').join('') +
      '<tr class="lg-rl-tot"><td>Totale</td>' + notti.map(n => '<td class="lg-rl-c">' + ((e.notti.get(n) || []).length || '') + '</td>').join('') + '</tr>' +
      '</tbody></table></div>';
  });
  el.innerHTML =
    '<div class="lg-modal-box" style="max-width:880px;">' +
      '<div class="lg-m-head"><div><div class="lg-m-tit">📋 Rooming list</div><div class="lg-m-sub">Settimana ' + _lg.week + ' · ' + _lgDdMm(_lgDataNotte(0)) + ' – ' + _lgDdMm(_lgDataNotte(5)) + '</div></div>' +
        '<button class="lg-x" data-lgrl="chiudi" title="Chiudi">✕</button></div>' +
      '<div class="lg-m-body" style="display:block;">' + corpo + '</div>' +
    '</div>';
  el._lgDati = dati;
  if (!el._lgLegato) {
    el._lgLegato = true;
    el.addEventListener('click', async (ev) => {
      if (ev.target === el) { _lgModalChiudi('lg-rl-modal'); return; }
      const b = ev.target.closest('[data-lgrl]');
      if (!b) return;
      const k = b.getAttribute('data-lgrl');
      if (k === 'chiudi') { _lgModalChiudi('lg-rl-modal'); return; }
      const e = (el._lgDati || [])[Number(b.getAttribute('data-i'))];
      if (!e) return;
      const testo = _lgRoomingTesto(e);
      if (k === 'copia') {
        try { await navigator.clipboard.writeText(testo); undoToast('📋 Rooming list copiata'); }
        catch (_) { showAlertModal(testo); }
      } else if (k === 'mail' && e.s && e.s.email) {
        const ogg = 'Prenotazione settimana ' + _lg.week + ' (' + _lgDdMm(_lgDataNotte(0)) + ' – ' + _lgDdMm(_lgDataNotte(5)) + ')';
        window.location.href = 'mailto:' + encodeURIComponent(e.s.email) + '?subject=' + encodeURIComponent(ogg) + '&body=' + encodeURIComponent(testo);
      }
    });
  }
}

/* Dopo una rilettura (realtime o ↻): ridisegna i modali aperti sui dati nuovi. */
function lgModaliOnDataChanged() {
  if (_lgM && !_lgM.salvando) _lgMRender();
  if (_lgStr && _lgStr.vista === 'lista') _lgStrRender();
  const rl = document.getElementById('lg-rl-modal');
  if (rl && rl.style.display === 'flex') lgApriRooming();
  if (typeof lgMzOnDataChanged === 'function') lgMzOnDataChanged();
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const mr = document.getElementById('modal-root');
  if (mr && mr.innerHTML) return;
  if (typeof _lgC !== 'undefined' && _lgC) { lgCChiudi(); return; }
  if (_lgStr) { lgStrChiudi(); return; }
  const rl = document.getElementById('lg-rl-modal');
  if (rl && rl.style.display === 'flex') { _lgModalChiudi('lg-rl-modal'); return; }
  if (_lgM) lgMChiudi();
});
