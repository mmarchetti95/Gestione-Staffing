/* ===================== RICERCA GLOBALE (Ctrl+K) ===================== */
/* Dalla v18.337.0: da qualunque schermata Ctrl+K (Cmd+K su Mac) o «🔍 Cerca» nella barra
   in alto apre una ricerca unica. Si scrive un nome e si va dritti a:
   - un operatore → scheda nel tab Operatori della Dashboard (ex colleghi compresi);
   - una commessa attiva → suo pannello nel tab Commesse; in partenza / chiusa → elenco
     filtrato su quel nome;
   - un fornitore → tab Fornitori con la ricerca impostata;
   - una sezione dell'app (tab della Dashboard e della Pianificazione, Mappa, Programmazione,
     finestre come lo Storico meteo).
   Solo navigazione: non scrive niente. Frecce + Invio, Esc chiude. Le pagine che l'utente
   non può vedere (sbCanSeePage) non compaiono. */

const _cg = { voci: [], sel: 0 };

function _cgNorm(t) {
  return String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function _cgPuo(pagina) {
  return typeof sbCanSeePage !== 'function' || sbCanSeePage(pagina);
}

/* Tutte le voci cercabili (ricostruite a ogni apertura: i dati cambiano). */
function _cgTutteLeVoci() {
  const out = [];
  const dash = _cgPuo('dashboard');
  // Sezioni
  if (dash) {
    DB_TABS.forEach(t => out.push({ tipo: 'Sezione', icona: '📊', titolo: 'Dashboard · ' + DB_TAB_NOMI[t], sub: '', vai: () => dbVai(t) }));
  }
  if (typeof PW_TAB_KEYS !== 'undefined') {
    PW_TAB_KEYS.forEach(k => {
      if (!_cgPuo('weekly:' + k)) return;
      const b = document.getElementById('pw-tab-' + k);
      if (!b) return;
      const nome = b.textContent.replace(/\s+/g, ' ').trim().replace(/^[^\p{L}\p{N}]+/u, '');
      out.push({ tipo: 'Sezione', icona: '🗓', titolo: 'Pianificazione · ' + nome, sub: '', vai: () => { switchScreen('weekly'); setTimeout(() => pwSwitchTab(k), 0); } });
    });
  }
  // Storico meteo (v18.339.0): non è più un tab, si apre la sua finestra sopra la schermata attuale
  if (_cgPuo('weekly:meteo-storico')) out.push({ tipo: 'Sezione', icona: '🌦️', titolo: 'Storico meteo', sub: 'meteo osservato sui cantieri, giorni passati', vai: () => msApri() });
  if (_cgPuo('mappa')) out.push({ tipo: 'Sezione', icona: '🗺', titolo: 'Mappa', sub: 'chi lavora dove', vai: () => switchScreen('mappa') });
  if (_cgPuo('programmazione')) out.push({ tipo: 'Sezione', icona: '📋', titolo: 'Programmazione', sub: 'board dei comuni', vai: () => switchScreen('programmazione') });
  if (_cgPuo('logistica')) out.push({ tipo: 'Sezione', icona: '🏨', titolo: 'Logistica', sub: 'alloggi delle squadre', vai: () => switchScreen('logistica') });
  const dio = _cgPuo('diario') && typeof dioApri === 'function';
  if (dio) out.push({ tipo: 'Sezione', icona: '📜', titolo: 'Diario operatore / cantiere', sub: 'dove è stato qualcuno, chi c\'era su un cantiere', vai: () => dioApri() });
  if (_cgPuo('logistica')) out.push({ tipo: 'Sezione', icona: '🏨', titolo: 'Strutture (alberghi)', sub: 'Logistica · anagrafica', vai: () => { switchScreen('logistica'); lgApriStrutture(); } });
  if (_cgPuo('logistica')) out.push({ tipo: 'Sezione', icona: '🚗', titolo: 'Parco auto', sub: 'Logistica · mezzi, scadenze, chi guidava', vai: () => { switchScreen('logistica'); lgApriParco(); } });
  // Amministrazione (v18.362.0): solo admin, una voce per sezione.
  if (typeof sbIsAdmin === 'function' && sbIsAdmin()) {
    [['panoramica', '🧭', 'Panoramica', 'stato del sistema, cose da sistemare'],
     ['utenti', '👥', 'Utenti e accessi', 'ruoli, pagine guest, chi è collegato'],
     ['aree', '🏢', 'Aree aziendali', 'chi vede cosa: schermate e strumenti per area, pagina iniziale'],
     ['registro', '📋', 'Registro attività', 'chi ha fatto cosa'],
     ['funzioni', '🧩', 'Funzioni visibili', 'nascondi pagine e pulsanti ai non admin'],
     ['backup', '🗄️', 'Backup e ripristino', 'snapshot notturni'],
     ['ai', '🤖', 'Assistente AI', 'provider, modello, chiavi, storico domande'],
     ['manutenzione', '🧹', 'Manutenzione dati', 'riconciliazione nomi'],
    ].forEach(v => out.push({ tipo: 'Sezione', icona: v[1], titolo: 'Amministrazione · ' + v[2], sub: v[3], vai: () => admVai(v[0]) }));
  }
  if (!dash) return out;

  // Operatori (attivi prima, poi ex)
  const attivi = new Set(getOperatoriAttivi().map(o => o.id));
  (state.operatori || []).slice().sort((a, b) => (attivi.has(b.id) - attivi.has(a.id)) || (a.nome_esteso || '').localeCompare(b.nome_esteso || '')).forEach(op => {
    const prov = provinciaInfo(op.provincia);
    const dove = op.comune_residenza || (prov ? prov.nome : operatoreRegione(op));
    const ex = !attivi.has(op.id);
    out.push({
      tipo: ex ? 'Ex collega' : 'Operatore', icona: '👷', titolo: op.nome_esteso || '',
      sub: [dove, (op.skills || []).join(', ')].filter(Boolean).join(' · '),
      extra: (op.email || '') + ' ' + (op.skills || []).join(' '),
      vai: () => { if (ex) opImpostaVista('ex'); dbApriOperatore(op.id); },
    });
  });
  // Diario (v18.363.0): stessa persona → storico giorno per giorno; cantieri della Griglia →
  // chi c'era (ricerca al contrario). Compaiono solo scrivendo, vedi _cgFiltra.
  if (dio) {
    _dioNomiOperatori().forEach(n => out.push({ tipo: 'Diario operatore', icona: '📜', titolo: n, sub: 'dove è stato, giorno per giorno', vai: () => dioApriOperatore(n) }));
    const idx = _dioIndice();
    Object.keys(idx.perCant).forEach(k => out.push({ tipo: 'Diario cantiere', icona: '📍', titolo: idx.nomeCant[k], sub: 'chi c\'era · ' + idx.perCant[k].length + ' giornate-persona', vai: () => dioApriCantiere(idx.nomeCant[k]) }));
  }
  // Commesse
  getNomiCommesseAttive().forEach(n => {
    const meta = (state.commesse_attive_meta || {})[n] || {};
    out.push({ tipo: 'Commessa attiva', icona: '📁', titolo: n, sub: meta.cliente || '', extra: meta.jira_project_code || '', vai: () => dbApriCommessa(n) });
  });
  const cercaCommesse = (tab, testo) => {
    state.searchCommesse = testo;
    const inp = document.getElementById('commesse-search');
    if (inp) inp.value = testo;
    dbVai('commesse', tab);
  };
  (state.pipeline || []).forEach(c => {
    out.push({ tipo: 'In partenza', icona: '🚀', titolo: c.progetto || '', sub: [c.cliente, c.inizio ? 'dal ' + fmtDate(c.inizio) : ''].filter(Boolean).join(' · '), vai: () => cercaCommesse('pipeline', c.progetto || '') });
  });
  (state.commesse_chiuse || []).forEach(cc => {
    out.push({ tipo: 'Commessa chiusa', icona: '🗄', titolo: cc.progetto || '', sub: cc.dataChiusura ? 'chiusa ' + cc.dataChiusura : '', vai: () => cercaCommesse('chiuse', cc.progetto || '') });
  });
  // Fornitori
  (state.fornitori || []).forEach(f => {
    const nome = f.nome || f.ragione_sociale || '';
    if (!nome) return;
    out.push({
      tipo: 'Fornitore', icona: '🏢', titolo: nome, sub: f.referente || '',
      extra: (f.dipendenti || []).map(d => d.nome || '').join(' '),
      vai: () => {
        dbVai('operatori'); switchOpTab('fornitori');
        state.searchFornitori = nome;
        const inp = document.getElementById('fornitori-search');
        if (inp) inp.value = nome;
        renderFornitori();
      },
    });
  });
  return out;
}

function _cgFiltra(q) {
  const tutte = _cgTutteLeVoci();
  const parole = _cgNorm(q).split(/\s+/).filter(Boolean);
  if (!parole.length) return tutte.filter(v => v.tipo === 'Sezione');
  const punteggio = v => {
    const t = _cgNorm(v.titolo);
    const testo = t + ' ' + _cgNorm(v.sub) + ' ' + _cgNorm(v.tipo) + ' ' + _cgNorm(v.extra);
    if (!parole.every(p => testo.includes(p))) return -1;
    let s = 0;
    if (t.startsWith(parole[0])) s += 4;
    if (parole.every(p => t.includes(p))) s += 2;
    if (t.split(/[\s'·-]+/).some(w => w.startsWith(parole[0]))) s += 1;
    if (v.tipo === 'Ex collega' || v.tipo === 'Commessa chiusa') s -= 1;
    if ((v.tipo === 'Diario operatore' || v.tipo === 'Diario cantiere') && s >= 1) s -= 0.5;
    return s;
  };
  return tutte.map(v => ({ v: v, s: punteggio(v) })).filter(x => x.s >= 0)
    .sort((a, b) => (b.s - a.s) || a.v.titolo.localeCompare(b.v.titolo))
    .slice(0, 40).map(x => x.v);
}

function _cgModal() {
  let m = document.getElementById('cg-modal');
  if (m) return m;
  m = document.createElement('div');
  m.id = 'cg-modal';
  m.setAttribute('role', 'dialog');
  m.setAttribute('aria-modal', 'true');
  m.setAttribute('aria-label', 'Ricerca');
  m.innerHTML =
    '<div class="cg-box">' +
      '<div class="cg-head"><span aria-hidden="true">🔍</span>' +
        '<input id="cg-input" type="text" autocomplete="off" spellcheck="false" placeholder="Cerca operatore, commessa, fornitore o sezione…" aria-label="Cerca" aria-controls="cg-lista">' +
        '<kbd>Esc</kbd></div>' +
      '<div id="cg-lista" class="cg-lista" role="listbox"></div>' +
      '<div class="cg-foot"><span><kbd>↑</kbd> <kbd>↓</kbd> scegli</span><span><kbd>Invio</kbd> apri</span><span><kbd>Ctrl</kbd> + <kbd>K</kbd> da qualunque schermata</span></div>' +
    '</div>';
  document.body.appendChild(m);
  m.addEventListener('mousedown', e => { if (e.target === m) cgChiudi(); });
  const inp = m.querySelector('#cg-input');
  inp.addEventListener('input', () => { _cg.sel = 0; _cgRender(inp.value); });
  inp.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); _cgMuovi(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); _cgMuovi(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); _cgEsegui(_cg.sel); }
    else if (e.key === 'Escape') { e.preventDefault(); cgChiudi(); }
  });
  m.querySelector('#cg-lista').addEventListener('click', e => {
    const r = e.target.closest('[data-cg-i]');
    if (r) _cgEsegui(Number(r.dataset.cgI));
  });
  return m;
}

function _cgRender(q) {
  const lista = document.getElementById('cg-lista');
  if (!lista) return;
  _cg.voci = _cgFiltra(q);
  if (_cg.sel >= _cg.voci.length) _cg.sel = Math.max(0, _cg.voci.length - 1);
  if (!_cg.voci.length) { lista.innerHTML = '<div class="cg-vuoto">Nessun risultato per «' + esc(q) + '».</div>'; return; }
  let ultimoTipo = null;
  lista.innerHTML = _cg.voci.map((v, i) => {
    const gruppo = v.tipo !== ultimoTipo ? '<div class="cg-gruppo">' + esc(v.tipo) + '</div>' : '';
    ultimoTipo = v.tipo;
    return gruppo + '<div class="cg-voce' + (i === _cg.sel ? ' sel' : '') + '" role="option" aria-selected="' + (i === _cg.sel) + '" data-cg-i="' + i + '" id="cg-v-' + i + '">' +
      '<span class="cg-ico" aria-hidden="true">' + v.icona + '</span>' +
      '<span class="cg-testo"><span class="cg-tit">' + esc(v.titolo) + '</span>' + (v.sub ? '<span class="cg-sub">' + esc(v.sub) + '</span>' : '') + '</span>' +
    '</div>';
  }).join('');
  const inp = document.getElementById('cg-input');
  if (inp) inp.setAttribute('aria-activedescendant', 'cg-v-' + _cg.sel);
}

function _cgMuovi(d) {
  if (!_cg.voci.length) return;
  _cg.sel = (_cg.sel + d + _cg.voci.length) % _cg.voci.length;
  const lista = document.getElementById('cg-lista');
  lista.querySelectorAll('.cg-voce').forEach(el => {
    const on = Number(el.dataset.cgI) === _cg.sel;
    el.classList.toggle('sel', on);
    el.setAttribute('aria-selected', on ? 'true' : 'false');
    if (on) el.scrollIntoView({ block: 'nearest' });
  });
  document.getElementById('cg-input').setAttribute('aria-activedescendant', 'cg-v-' + _cg.sel);
}

function _cgEsegui(i) {
  const v = _cg.voci[i];
  if (!v) return;
  cgChiudi();
  try { v.vai(); } catch (e) { console.error('Ricerca: apertura non riuscita', e); }
}

function cgApri() {
  const login = document.getElementById('sb-login-screen');
  if (login && getComputedStyle(login).display !== 'none') return;
  const m = _cgModal();
  m.style.display = 'flex';
  const inp = m.querySelector('#cg-input');
  inp.value = '';
  _cg.sel = 0;
  _cgRender('');
  setTimeout(() => inp.focus(), 0);
}

function cgChiudi() {
  const m = document.getElementById('cg-modal');
  if (m) m.style.display = 'none';
}

document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) {
    e.preventDefault();
    const m = document.getElementById('cg-modal');
    if (m && m.style.display === 'flex') cgChiudi(); else cgApri();
  }
});
