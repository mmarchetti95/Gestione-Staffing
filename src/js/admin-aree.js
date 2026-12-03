/* ===================== AMMINISTRAZIONE · AREE AZIENDALI ===================== */
/* Sezione «🏢 Aree aziendali» (v18.369.0): elenco delle aree a sinistra, pannello a destra con
   nome, icona, pagina iniziale, voci visibili (catalogo SB_FN_FUNZIONI, raggruppato come in
   «Funzioni visibili») e membri. Tutto si sceglie in una bozza e si salva con «Salva area»:
   riga in app_aree + per ogni utente aggiunto/tolto una chiamata admin-users setAree
   (app_metadata.aree). Modello e regole in sb-aree.js. */

const _admAree = {
  sel: null,        // id dell'area aperta, '__nuova' per una nuova
  bozza: null,      // { id, nome, icona, descrizione, tutte, voci: Set, home, ordine, membri: Set }
  msg: null,        // { tipo, testo }
  salva: false,
};

function admAreeApri() {
  admAreeRender();
  Promise.all([sbAreeLoad(), admUtenti(false)])
    .catch(e => { _admAree.msg = { tipo: 'ko', testo: 'Errore: ' + ((e && e.message) || e) }; })
    .then(() => admAreeRender());
}

/* Dal canale Realtime delle aree. Una bozza aperta non viene toccata. */
function admAreeOnDataChanged() {
  if (typeof admSezioneAperta === 'function' && admSezioneAperta('aree')) {
    if (_admAree.bozza) _admAreeRenderLista();
    else admAreeRender();
  }
}

function _admAreeMembri(id) {
  return (_adm.utenti || []).filter(u => Array.isArray(u.aree) && u.aree.includes(id));
}

function _admAreeHomeLabel(k) {
  const h = SB_AREE_HOME.find(x => x[0] === (k || ''));
  return h ? h[1] : k;
}

function admAreeRender() {
  const root = document.getElementById('adm-aree');
  if (!root) return;
  if (!root.querySelector('#adm-aree-lista')) {
    root.innerHTML =
      '<div class="db-panel">' +
        '<div class="adm-nota" style="padding:12px 16px 4px;margin:0;">Ogni area decide quali schermate, schede e strumenti vedono i suoi membri e da quale pagina partono. ' +
          'Chi sta in più aree vede l\'unione; chi non sta in nessuna area vede tutto, come prima. Modificare resta deciso dal ruolo. ' +
          'Gli admin vedono sempre tutto (usa «👁 Anteprima» per provare un\'area). È un filtro dell\'interfaccia, non un permesso sui dati.</div>' +
        '<div id="adm-aree-split" class="adm-split no-drawer" style="margin-top:10px;">' +
          '<div class="adm-split-list" id="adm-aree-lista"></div>' +
          '<div class="adm-drawer" id="adm-aree-drawer"></div>' +
        '</div>' +
      '</div>';
  }
  _admAreeRenderLista();
  _admAreeRenderDrawer();
}

function _admAreeRenderLista() {
  const box = document.getElementById('adm-aree-lista');
  if (!box) return;
  const n = document.getElementById('adm-aree-n');
  const aree = _sbAree.elenco;
  if (n) n.textContent = aree.length ? aree.length + (aree.length === 1 ? ' area' : ' aree') : '';
  if (!_sbAree.caricate) {
    box.innerHTML = '<div class="adm-vuoto">Caricamento… Se resta così, la tabella app_aree non è ancora stata creata su Supabase.</div>';
    return;
  }
  const tot = SB_FN_FUNZIONI.length;
  const utenti = _adm.utenti || [];
  const senza = utenti.filter(u => u.role !== 'admin' && !(u.aree || []).some(id => aree.some(a => a.id === id)));
  let html = '<table class="adm-tab"><thead><tr><th>Area</th><th class="adm-n">Membri</th><th>Vede</th><th>Pagina iniziale</th></tr></thead><tbody>';
  if (!aree.length) html += '<tr><td colspan="4" class="adm-muto" style="padding:20px 12px !important;">Nessuna area. Creane una con «＋ Nuova area».</td></tr>';
  aree.forEach(a => {
    const m = _admAreeMembri(a.id);
    html += '<tr class="adm-cl' + (a.id === _admAree.sel ? ' adm-sel' : '') + '" data-adm-az="aree-sel" data-id="' + esc(a.id) + '">' +
      '<td><b>' + esc(a.icona + ' ' + a.nome) + '</b>' + (a.descrizione ? '<div class="adm-muto" style="white-space:normal;font-size:12px;">' + esc(a.descrizione) + '</div>' : '') +
        (_sbAree.anteprima === a.id ? ' <span class="adm-ruolo adm-ruolo-guest">in anteprima</span>' : '') + '</td>' +
      '<td class="adm-n">' + (_adm.utenti ? m.length : '…') + '</td>' +
      '<td class="adm-muto">' + (a.tutte ? 'tutta l\'app' : (a.voci || []).filter(v => SB_FN_FUNZIONI.some(f => f.chiave === v)).length + ' voci su ' + tot) + '</td>' +
      '<td class="adm-muto">' + esc(_admAreeHomeLabel(a.home)) + '</td></tr>';
  });
  html += '</tbody></table>';
  if (_adm.utenti) {
    html += '<div class="adm-nota" style="padding:10px 12px;margin:0;">' +
      (senza.length ? '<b>' + senza.length + '</b> ' + (senza.length === 1 ? 'utente non admin non è' : 'utenti non admin non sono') + ' in nessuna area e ' + (senza.length === 1 ? 'vede' : 'vedono') + ' tutto: ' +
        senza.slice(0, 8).map(u => esc(admNomeUtente(u.email))).join(', ') + (senza.length > 8 ? '…' : '') + '.'
        : 'Tutti gli utenti non admin sono in almeno un\'area.') + '</div>';
  }
  box.innerHTML = html;
}

ADM_AZIONI['aree-sel'] = el => {
  const id = el.dataset.id;
  if (_admAree.sel === id) return;
  _admAree.sel = id;
  _admAree.bozza = null;
  _admAree.msg = null;
  _admAreeRenderLista();
  _admAreeRenderDrawer();
};
ADM_AZIONI['aree-chiudi'] = () => { _admAree.sel = null; _admAree.bozza = null; _admAree.msg = null; admAreeRender(); };
ADM_AZIONI['aree-nuova'] = () => {
  _admAree.sel = '__nuova';
  _admAree.bozza = { id: '', nome: '', icona: '🏢', descrizione: '', tutte: false, voci: new Set(), home: '', ordine: (_sbAree.elenco.length + 1) * 10, membri: new Set(), nuova: true };
  _admAree.msg = null;
  admAreeRender();
  setTimeout(() => document.getElementById('adm-aree-nome')?.focus(), 0);
};

function _admAreeSel() {
  return _sbAree.elenco.find(a => a.id === _admAree.sel) || null;
}

function _admAreeBozza() {
  if (_admAree.bozza) return _admAree.bozza;
  const a = _admAreeSel();
  if (!a) return null;
  _admAree.bozza = {
    id: a.id, nome: a.nome, icona: a.icona, descrizione: a.descrizione || '', tutte: !!a.tutte,
    voci: new Set(a.voci || []), home: a.home || '', ordine: a.ordine || 0,
    membri: new Set(_admAreeMembri(a.id).map(u => u.id)), nuova: false,
  };
  return _admAree.bozza;
}

/* La bozza differisce dall'area salvata? */
function _admAreeCambiata(b) {
  if (!b) return false;
  if (b.nuova) return true;
  const a = _admAreeSel();
  if (!a) return false;
  const vociA = (a.voci || []).slice().sort().join('|');
  const vociB = [...b.voci].sort().join('|');
  const memA = _admAreeMembri(a.id).map(u => u.id).sort().join('|');
  const memB = [...b.membri].sort().join('|');
  return a.nome !== b.nome || a.icona !== b.icona || (a.descrizione || '') !== b.descrizione || !!a.tutte !== b.tutte ||
    (a.home || '') !== b.home || vociA !== vociB || memA !== memB;
}

function admAreeSlug(nome) {
  return String(nome || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}

function _admAreeRenderDrawer() {
  const split = document.getElementById('adm-aree-split');
  const box = document.getElementById('adm-aree-drawer');
  if (!split || !box) return;
  const b = _admAree.sel ? _admAreeBozza() : null;
  split.classList.toggle('no-drawer', !b);
  if (!b) { box.innerHTML = ''; return; }
  const cambiata = _admAreeCambiata(b);
  const msg = _admAree.msg ? '<div class="adm-msg adm-msg-' + (_admAree.msg.tipo === 'ok' ? 'ok' : 'ko') + '">' + esc(_admAree.msg.testo) + '</div>' : '';

  // Voci, raggruppate come in «Funzioni visibili»
  const gruppi = [];
  SB_FN_FUNZIONI.forEach(f => {
    let g = gruppi.find(x => x.nome === f.gruppo);
    if (!g) { g = { nome: f.gruppo, voci: [] }; gruppi.push(g); }
    g.voci.push(f);
  });
  const vociHtml = gruppi.map(g => {
    const n = g.voci.filter(f => b.tutte || b.voci.has(f.chiave)).length;
    return '<div class="adm-aree-gr">' +
      '<div class="adm-aree-gr-h"><b>' + esc(g.nome) + '</b><span class="adm-muto">' + n + '/' + g.voci.length + '</span>' +
        (b.tutte ? '' : '<button type="button" class="adm-btn adm-btn-sm" data-adm-az="aree-gruppo" data-gr="' + esc(g.nome) + '" data-on="1">tutte</button>' +
          '<button type="button" class="adm-btn adm-btn-sm" data-adm-az="aree-gruppo" data-gr="' + esc(g.nome) + '" data-on="0">nessuna</button>') + '</div>' +
      '<div class="adm-pagine" style="margin-top:4px;">' + g.voci.map(f =>
        '<label' + (b.tutte ? ' style="opacity:.6;"' : '') + '><input type="checkbox" data-adm-in="aree-voce" value="' + esc(f.chiave) + '"' +
          (b.tutte || b.voci.has(f.chiave) ? ' checked' : '') + (b.tutte ? ' disabled' : '') + '><span>' + esc(f.label) + '</span></label>').join('') +
      '</div></div>';
  }).join('');

  // Membri
  const utenti = (_adm.utenti || []).slice().sort((x, y) => admNomeUtente(x.email).localeCompare(admNomeUtente(y.email)));
  const membriHtml = !_adm.utenti
    ? '<div class="adm-nota" style="margin:0;">Caricamento utenti…</div>'
    : '<div class="adm-pagine" style="grid-template-columns:1fr;">' + utenti.map(u => {
        const altre = (u.aree || []).filter(id => id !== b.id).map(id => _sbAree.elenco.find(a => a.id === id)).filter(Boolean);
        return '<label><input type="checkbox" data-adm-in="aree-membro" value="' + esc(u.id) + '"' + (b.membri.has(u.id) ? ' checked' : '') + '>' +
          '<span style="flex:1;">' + esc(admNomeUtente(u.email)) + ' <span class="adm-muto" style="font-size:11.5px;">' + esc(u.email) + '</span>' +
          (altre.length ? ' <span class="adm-muto" style="font-size:11.5px;">· anche ' + esc(altre.map(a => a.icona + ' ' + a.nome).join(', ')) + '</span>' : '') + '</span>' +
          admRuoloBadge(u.role) + (u.role === 'admin' ? ' <span class="adm-muto" style="font-size:11px;">vede comunque tutto</span>' : '') + '</label>';
      }).join('') + '</div>';

  const homeOpz = SB_AREE_HOME.map(h => '<option value="' + esc(h[0]) + '"' + (h[0] === b.home ? ' selected' : '') + '>' + esc(h[1]) + '</option>').join('');
  const inAnteprima = !b.nuova && _sbAree.anteprima === b.id;

  box.innerHTML =
    '<div class="adm-dr-head">' +
      '<div style="flex:1;min-width:0;"><h3>' + esc(b.nuova ? 'Nuova area' : (b.icona + ' ' + b.nome)) + '</h3>' +
        (b.nuova ? '' : '<div class="adm-muto" style="font-size:12px;margin-top:4px;">' + b.membri.size + (b.membri.size === 1 ? ' membro · ' : ' membri · ') + (b.tutte ? 'tutta l\'app' : b.voci.size + (b.voci.size === 1 ? ' voce' : ' voci')) + '</div>') + '</div>' +
      (b.nuova ? '' : '<button type="button" class="adm-btn adm-btn-sm" data-adm-az="aree-anteprima" title="Vedi l\'app come un membro di quest\'area (solo per te, fino a «Fine anteprima»)">' + (inAnteprima ? '✕ Fine anteprima' : '👁 Anteprima') + '</button>') +
      '<button type="button" class="adm-btn adm-btn-sm" data-adm-az="aree-chiudi" title="Chiudi il pannello">✕</button>' +
    '</div>' +
    '<div class="adm-dr-body">' + msg +
      '<div class="adm-dr-sez"><h4>Area</h4>' +
        '<div class="adm-nuovo-riga">' +
          '<div style="flex:0 0 70px;"><label class="adm-lbl" for="adm-aree-icona">Icona</label><input id="adm-aree-icona" class="adm-input" maxlength="4" value="' + esc(b.icona) + '" data-adm-in="aree-campo" data-campo="icona"></div>' +
          '<div style="flex:1 1 200px;"><label class="adm-lbl" for="adm-aree-nome">Nome</label><input id="adm-aree-nome" class="adm-input" maxlength="60" value="' + esc(b.nome) + '" placeholder="es. Direzione Lavori" data-adm-in="aree-campo" data-campo="nome"></div>' +
        '</div>' +
        '<div style="margin-top:8px;"><label class="adm-lbl" for="adm-aree-desc">Descrizione</label><input id="adm-aree-desc" class="adm-input" style="width:100%;" maxlength="200" value="' + esc(b.descrizione) + '" data-adm-in="aree-campo" data-campo="descrizione"></div>' +
        '<div style="margin-top:8px;"><label class="adm-lbl" for="adm-aree-home">Pagina iniziale</label><select id="adm-aree-home" class="adm-input" style="width:100%;" data-adm-in="aree-campo" data-campo="home">' + homeOpz + '</select>' +
          '<div class="adm-nota">Si apre quando un membro entra nell\'app (una volta per scheda del browser; ricaricando resta dov\'era).</div></div>' +
      '</div>' +
      '<div class="adm-dr-sez"><h4>Cosa vede</h4>' +
        '<label class="adm-check" style="margin-bottom:6px;"><input type="checkbox" data-adm-in="aree-tutte"' + (b.tutte ? ' checked' : '') + '> Tutta l\'app, anche le funzioni che verranno aggiunte in futuro</label>' +
        vociHtml + '</div>' +
      '<div class="adm-dr-sez"><h4>Membri (' + b.membri.size + ')</h4>' + membriHtml +
        '<div class="adm-nota">Chi è collegato ora vede il cambio dopo aver ricaricato la pagina.</div></div>' +
      (cambiata
        ? '<div class="adm-form-az adm-aree-salva"><button type="button" class="adm-btn" data-adm-az="aree-annulla">Annulla</button>' +
          '<button type="button" class="adm-btn adm-btn-pri" data-adm-az="aree-salva"' + (_admAree.salva ? ' disabled' : '') + '>' + (_admAree.salva ? 'Salvataggio…' : (b.nuova ? 'Crea area' : 'Salva area')) + '</button></div>'
        : '') +
      (b.nuova ? '' : '<div class="adm-dr-sez"><h4>Elimina</h4><div class="adm-nota" style="margin:0 0 8px;">I membri escono dall\'area; chi resta senza aree torna a vedere tutto.</div>' +
        '<button type="button" class="adm-btn adm-btn-dan" data-adm-az="aree-elimina">Elimina area…</button></div>') +
    '</div>';
}

/* Ridisegna solo l'intestazione/salva senza perdere il cursore nei campi di testo. */
function _admAreeAggiornaSalva() {
  const b = _admAree.bozza;
  const box = document.getElementById('adm-aree-drawer');
  if (!b || !box) return;
  const c = _admAreeCambiata(b);
  let bar = box.querySelector('.adm-aree-salva');
  if (c && !bar) _admAreeRenderDrawerConservaFocus();
  else if (!c && bar) bar.remove();
}

function _admAreeRenderDrawerConservaFocus() {
  const att = document.activeElement;
  const id = att && att.id;
  const pos = att && typeof att.selectionStart === 'number' ? att.selectionStart : null;
  _admAreeRenderDrawer();
  if (id) {
    const el = document.getElementById(id);
    if (el) { el.focus(); if (pos !== null && el.setSelectionRange) try { el.setSelectionRange(pos, pos); } catch (_) {} }
  }
}

ADM_AZIONI['aree-campo'] = el => {
  const b = _admAreeBozza();
  if (!b) return;
  b[el.dataset.campo] = el.value;
  _admAreeAggiornaSalva();
};
ADM_AZIONI['aree-tutte'] = el => {
  const b = _admAreeBozza();
  if (!b) return;
  b.tutte = el.checked;
  _admAreeRenderDrawerConservaFocus();
};
ADM_AZIONI['aree-voce'] = el => {
  const b = _admAreeBozza();
  if (!b) return;
  if (el.checked) b.voci.add(el.value); else b.voci.delete(el.value);
  _admAreeRenderDrawerConservaFocus();
};
ADM_AZIONI['aree-gruppo'] = el => {
  const b = _admAreeBozza();
  if (!b) return;
  const on = el.dataset.on === '1';
  SB_FN_FUNZIONI.filter(f => f.gruppo === el.dataset.gr).forEach(f => { if (on) b.voci.add(f.chiave); else b.voci.delete(f.chiave); });
  _admAreeRenderDrawerConservaFocus();
};
ADM_AZIONI['aree-membro'] = el => {
  const b = _admAreeBozza();
  if (!b) return;
  if (el.checked) b.membri.add(el.value); else b.membri.delete(el.value);
  _admAreeRenderDrawerConservaFocus();
};
ADM_AZIONI['aree-annulla'] = () => {
  if (_admAree.bozza && _admAree.bozza.nuova) _admAree.sel = null;
  _admAree.bozza = null;
  _admAree.msg = null;
  admAreeRender();
};

ADM_AZIONI['aree-anteprima'] = () => {
  const b = _admAree.bozza || _admAreeBozza();
  if (!b || b.nuova) return;
  if (_sbAree.anteprima === b.id) { sbAreeAnteprima(''); _admAreeRenderLista(); _admAreeRenderDrawer(); return; }
  if (_admAreeCambiata(b)) {
    _admAree.msg = { tipo: 'ko', testo: 'Salva o annulla le modifiche prima dell\'anteprima: l\'anteprima mostra l\'area salvata.' };
    _admAreeRenderDrawer();
    return;
  }
  sbAreeAnteprima(b.id);
  if (typeof undoToast === 'function') undoToast('Anteprima di «' + b.nome + '»: l\'app è come la vede un suo membro. Per uscire: «✕ Fine anteprima» in basso.');
};

/* Utenti da aggiornare: per ognuno la nuova lista di aree. */
function _admAreeDiffMembri(id, membri) {
  const out = [];
  (_adm.utenti || []).forEach(u => {
    const prima = Array.isArray(u.aree) ? u.aree : [];
    const dentro = prima.includes(id);
    const dovrebbe = membri.has(u.id);
    if (dentro === dovrebbe) return;
    out.push({ u, aree: dovrebbe ? prima.concat([id]) : prima.filter(x => x !== id), entra: dovrebbe });
  });
  return out;
}

async function _admAreeScriviMembri(diff) {
  const errori = [];
  for (const d of diff) {
    try { await sbCallAdminUsers('setAree', { userId: d.u.id, aree: d.aree }); }
    catch (e) { errori.push(d.u.email + ': ' + _admUtErrore(e)); }
  }
  return errori;
}

ADM_AZIONI['aree-salva'] = async () => {
  const b = _admAree.bozza;
  if (!b || _admAree.salva) return;
  const nome = b.nome.trim();
  if (!nome) { _admAree.msg = { tipo: 'ko', testo: 'Dai un nome all\'area.' }; _admAreeRenderDrawer(); return; }
  let id = b.id;
  if (b.nuova) {
    id = admAreeSlug(nome);
    if (!id) { _admAree.msg = { tipo: 'ko', testo: 'Il nome deve contenere almeno una lettera o una cifra.' }; _admAreeRenderDrawer(); return; }
    if (_sbAree.elenco.some(a => a.id === id)) { _admAree.msg = { tipo: 'ko', testo: 'Esiste già un\'area con un nome simile.' }; _admAreeRenderDrawer(); return; }
  }
  if (!b.tutte && !b.voci.size) { _admAree.msg = { tipo: 'ko', testo: 'Scegli almeno una voce visibile (o «Tutta l\'app»).' }; _admAreeRenderDrawer(); return; }
  const voci = SB_FN_FUNZIONI.map(f => f.chiave).filter(k => b.voci.has(k));
  if (!b.tutte && !voci.some(k => ['dashboard', 'mappa', 'programmazione', 'logistica'].includes(k) || k.indexOf('weekly:') === 0 && PW_TAB_KEYS.includes(k.slice(7)))) {
    _admAree.msg = { tipo: 'ko', testo: 'Scegli almeno una schermata (Dashboard, Mappa, Programmazione, Logistica o una scheda della Pianificazione): altrimenti i membri non vedrebbero nulla.' };
    _admAreeRenderDrawer();
    return;
  }
  const diff = _admAreeDiffMembri(id, b.membri);
  const entrano = diff.filter(d => d.entra).length, escono = diff.length - entrano;
  const ok = await showConfirmAsync(
    (b.nuova ? 'Creare l\'area «' + nome + '»?' : 'Salvare l\'area «' + nome + '»?') + '\n\n' +
    'I membri vedranno ' + (b.tutte ? 'tutta l\'app' : voci.length + ' voci su ' + SB_FN_FUNZIONI.length) + '.' +
    (entrano ? '\n' + entrano + (entrano === 1 ? ' persona entra' : ' persone entrano') + ' nell\'area.' : '') +
    (escono ? '\n' + escono + (escono === 1 ? ' persona esce' : ' persone escono') + ' dall\'area.' : ''),
    b.nuova ? 'Crea area' : 'Salva area');
  if (!ok) return;
  _admAree.salva = true;
  _admAreeRenderDrawer();
  try {
    const riga = {
      id, nome, icona: (b.icona || '').trim() || '🏢', descrizione: b.descrizione.trim(), tutte: !!b.tutte,
      voci, home: b.home || '', ordine: b.ordine || 0,
      aggiornato_da: (_sbUser && _sbUser.email) || null, aggiornato_il: new Date().toISOString(),
    };
    const { error } = await _sbClient.from(SB_AREE_TABLE).upsert(riga, { onConflict: 'id' });
    if (error) throw error;
    const errori = await _admAreeScriviMembri(diff);
    sbLogActivity(b.nuova ? 'Area aziendale creata' : 'Area aziendale modificata', {
      area: nome, voci: b.tutte ? 'tutte' : voci.length,
      entrati: diff.filter(d => d.entra).map(d => d.u.email), usciti: diff.filter(d => !d.entra).map(d => d.u.email),
    });
    _admAree.sel = id;
    _admAree.bozza = null;
    _admAree.msg = errori.length
      ? { tipo: 'ko', testo: 'Area salvata, ma alcuni membri non sono stati aggiornati: ' + errori.join(' · ') }
      : { tipo: 'ok', testo: b.nuova ? 'Area creata.' : 'Area salvata.' };
    await Promise.all([sbAreeLoad(), diff.length ? admUtenti(true) : Promise.resolve()]);
    sbAreeApplica();
  } catch (e) {
    _admAree.msg = { tipo: 'ko', testo: 'Errore: ' + ((e && e.message) || e) };
  }
  _admAree.salva = false;
  admAreeRender();
};

ADM_AZIONI['aree-elimina'] = async () => {
  const a = _admAreeSel();
  if (!a) return;
  const membri = _admAreeMembri(a.id);
  const ok = await showConfirmAsync('Eliminare l\'area «' + a.nome + '»?' +
    (membri.length ? '\n\n' + membri.length + (membri.length === 1 ? ' persona esce' : ' persone escono') + ' dall\'area; chi resta senza aree torna a vedere tutto.' : ''),
    'Elimina area');
  if (!ok) return;
  try {
    const errori = await _admAreeScriviMembri(_admAreeDiffMembri(a.id, new Set()));
    if (errori.length) throw new Error('membri non aggiornati: ' + errori.join(' · '));
    const { error } = await _sbClient.from(SB_AREE_TABLE).delete().eq('id', a.id);
    if (error) throw error;
    sbLogActivity('Area aziendale eliminata', { area: a.nome, membri: membri.map(u => u.email) });
    if (_sbAree.anteprima === a.id) sbAreeAnteprima('');
    _admAree.sel = null;
    _admAree.bozza = null;
    _admAree.msg = null;
    await Promise.all([sbAreeLoad(), membri.length ? admUtenti(true) : Promise.resolve()]);
    sbAreeApplica();
    if (typeof undoToast === 'function') undoToast('Area «' + a.nome + '» eliminata.');
  } catch (e) {
    _admAree.msg = { tipo: 'ko', testo: 'Errore eliminazione: ' + ((e && e.message) || e) };
  }
  admAreeRender();
};
