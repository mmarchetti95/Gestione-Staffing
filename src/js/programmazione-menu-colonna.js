/* ================ PROGRAMMAZIONE · MENU «⋯» DELLE COLONNE (v18.345.0) ================
   Ogni intestazione della tabella ha i tre puntini (prgMcBtnHtml) che aprono, nel popover
   condiviso #prg-pop, un menu come quello di Monday. Le voci sono di due specie:
   - solo per questo browser, per tutti i ruoli (preferenze in localStorage.prg_pref_v1, per
     board): Filtro, Ordina, Comprimi (pb.compresse), Text wrap (pb.acapo), Raggruppa per
     (pb.gruppo, solo colonne di stato), Nascondi (pb.nascoste);
   - per tutti, solo admin/responsabile: Impostazioni (apre «⚙️ Colonne» su quella colonna),
     Duplica, Aggiungi colonna a destra, Cambia tipo, Rinomina, Elimina. Passano tutte da
     prgColonneScrivi (programmazione-colonne.js): stesse conversioni dei valori, stessi avvisi
     e stesso storico dell'editor.
   Colonne calcolate dall'app (tipo 'app'): solo Filtro, Ordina, Comprimi, Text wrap, Nascondi.
   Colonna «Elemento» (__nome): Filtro, Ordina, Text wrap e Rinomina (config.titoloNome).
   Le voci con sotto-scelte (Ordina, Duplica, Aggiungi, Cambia tipo, Rinomina) cambiano il
   contenuto del popover, con «‹» per tornare al menu. */

const _prgMc = { col: null, vista: 'menu', chiusoTs: 0, chiusoCol: null, tipoNuovo: null };
const PRG_LARG_COMPRESSA = 40;

function prgMcBtnHtml(colId) {
  return '<button type="button" class="prg-mc-btn" data-prg-mc="' + prgEsc(colId) + '" data-help-key="prg-mc" title="Menu della colonna">⋯</button>';
}

/* Colonna del menu: { id, titolo, tipo, nome?, app?, c? (definizione della board) } */
function _prgMcCol(b, id) {
  if (id === '__nome') return { id, titolo: (b.config && b.config.titoloNome) || 'Elemento', tipo: 'nome', nome: true };
  const c = prgColsTutte(b).find(x => x.id === id);
  if (!c) return null;
  return { id, titolo: c.titolo, tipo: c.tipo, app: c.tipo === 'app', c };
}

function prgMcApri(btn) {
  const b = prgBoard();
  if (!b) return;
  const id = btn.dataset.prgMc;
  // Il mousedown su questo stesso pulsante ha appena chiuso il menu: il clic non lo riapre.
  if (_prgMc.chiusoCol === id && Date.now() - _prgMc.chiusoTs < 300) return;
  const k = _prgMcCol(b, id);
  if (!k) return;
  _prgMc.col = id;
  _prgMc.vista = 'menu';
  _prgMc.tipoNuovo = null;
  btn.classList.add('on');
  // Il contenuto va passato subito: prgPopApri misura il popover per non farlo uscire dallo schermo.
  const pop = prgPopApri(btn, '<div class="prg-mc">' + prgMcHtml(b, k) + '</div>', () => {
    _prgMc.chiusoTs = Date.now();
    _prgMc.chiusoCol = id;
    document.querySelectorAll('.prg-mc-btn.on').forEach(x => x.classList.remove('on'));
  });
  pop._prgMc = true;
  pop.addEventListener('click', prgMcClick);
  pop.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || !e.target.matches('[data-mc-inp]')) return;
    e.preventDefault();
    const ok = pop.querySelector('[data-mc-ok]');
    if (ok) ok.click();
  });
}

function prgMcRender() {
  const pop = document.getElementById('prg-pop');
  const b = prgBoard();
  if (!pop || !pop._prgMc || !b) return;
  const k = _prgMcCol(b, _prgMc.col);
  if (!k) { prgPopChiudi(); return; }
  pop.innerHTML = '<div class="prg-mc">' + prgMcHtml(b, k) + '</div>';
  const inp = pop.querySelector('[data-mc-inp]');
  if (inp) { inp.focus(); inp.select(); }
}

function _prgMcVoce(az, ico, testo, opz) {
  const o = opz || {};
  return '<button type="button" class="prg-mc-voce' + (o.dis ? ' dis' : '') + (o.del ? ' del' : '') + '" data-mc="' + az + '"'
    + (o.dis ? ' disabled' : '') + ' data-help-key="prg-mc-' + az + '"' + (o.tit ? ' title="' + prgEsc(o.tit) + '"' : '') + '>'
    + '<span class="prg-mc-ico">' + ico + '</span><span class="prg-mc-t">' + testo + '</span>'
    + (o.sub ? '<span class="prg-mc-sub">›</span>' : '') + (o.on ? '<span class="prg-mc-on">✓</span>' : '') + '</button>';
}

function prgMcHtml(b, k) {
  const pb = prgPrefB(b.id);
  const w = sbCanWrite();
  const dellaBoard = !k.nome && !k.app;
  const testa = t => '<div class="prg-mc-head"><button type="button" class="prg-mc-back" data-mc="indietro" title="Torna al menu">‹</button><b>' + t + '</b></div>';
  const tit = '<div class="prg-mc-tit" title="' + prgEsc(k.titolo) + '">' + prgEsc(k.titolo) + '</div>';
  const sep = '<div class="prg-mc-sep"></div>';

  if (_prgMc.vista === 'ordina') {
    const o = pb.ord && pb.ord.col === k.id ? pb.ord.dir : '';
    return testa('Ordina')
      + _prgMcVoce('ord-asc', '↑', 'Crescente (A → Z, 1 → 9)', { on: o === 'asc' })
      + _prgMcVoce('ord-desc', '↓', 'Decrescente (Z → A, 9 → 1)', { on: o === 'desc' })
      + _prgMcVoce('ord-via', '✕', 'Togli ordinamento', { dis: !o });
  }
  if (_prgMc.vista === 'duplica') {
    return testa('Duplica colonna')
      + _prgMcVoce('dup-valori', '⧉', 'Con i valori')
      + _prgMcVoce('dup-vuota', '▭', 'Senza valori (colonna vuota)');
  }
  if (_prgMc.vista === 'aggiungi' || _prgMc.vista === 'tipo') {
    const agg = _prgMc.vista === 'aggiungi';
    if (agg && _prgMc.tipoNuovo) {
      return testa('Nuova colonna · ' + prgEsc(prgEtichettaTipo(_prgMc.tipoNuovo)))
        + '<div class="prg-mc-form"><input class="prg-f-inp" data-mc-inp maxlength="80" placeholder="Titolo della colonna" value="' + prgEsc(prgEtichettaTipo(_prgMc.tipoNuovo)) + '">'
        + '<button type="button" class="prg-btn prg-btn-pri" data-mc="agg-crea" data-mc-ok>Crea</button></div>'
        + '<div class="prg-mc-nota">La colonna si aggiunge a destra di «' + prgEsc(k.titolo) + '», per tutti.</div>';
    }
    const tipi = Object.keys(PRG_TIPI);
    return testa(agg ? 'Aggiungi colonna a destra' : 'Cambia tipo di colonna')
      + (agg ? '' : '<div class="prg-mc-nota">I valori già inseriti vengono convertiti; quelli non convertibili si svuotano dopo conferma e restano nello storico.</div>')
      + '<div class="prg-mc-lista">' + tipi.map(t => _prgMcVoce((agg ? 'agg-tipo:' : 'tipo:') + t, '', prgEsc(PRG_TIPI[t].label), { on: !agg && t === k.tipo, dis: !agg && t === k.tipo })).join('') + '</div>';
  }
  if (_prgMc.vista === 'rinomina') {
    return testa('Rinomina')
      + '<div class="prg-mc-form"><input class="prg-f-inp" data-mc-inp maxlength="80" value="' + prgEsc(k.titolo) + '">'
      + '<button type="button" class="prg-btn prg-btn-pri" data-mc="rin-ok" data-mc-ok>Salva</button></div>'
      + '<div class="prg-mc-nota">Il nuovo titolo vale per tutti.</div>';
  }

  // Menu principale
  const ordAtt = pb.ord && pb.ord.col === k.id;
  const compressa = (pb.compresse || []).includes(k.id);
  const acapo = (pb.acapo || []).includes(k.id);
  const gc = prgColonnaGruppo(b);
  const raggr = !!gc && gc.id === k.id;
  let h = tit;
  if (w && dellaBoard) h += _prgMcVoce('impostazioni', '⚙️', 'Impostazioni', { tit: 'Apre «⚙️ Colonne» su questa colonna: larghezza, etichette, unità…' }) + sep;
  h += _prgMcVoce('filtro', '▽', 'Filtro', { tit: 'Apre il filtro con una regola già pronta su questa colonna' })
    + _prgMcVoce('ordina', '⇅', 'Ordina', { sub: true, on: ordAtt })
    + (k.nome ? '' : _prgMcVoce('comprimi', compressa ? '⇔' : '⇥', compressa ? 'Espandi' : 'Comprimi'))
    + _prgMcVoce('acapo', '↵', 'Text wrap', { on: acapo, tit: 'Il testo va a capo invece di essere tagliato' })
    + (k.tipo === 'stato'
      ? _prgMcVoce('raggruppa', '▤', raggr ? 'Togli raggruppamento' : 'Raggruppa per questa colonna', { on: raggr })
      : _prgMcVoce('raggruppa', '▤', 'Raggruppa per', { dis: true, tit: 'Si può raggruppare solo per una colonna di stato' }));
  if (w && dellaBoard) {
    h += sep
      + _prgMcVoce('duplica', '⧉', 'Duplica colonna', { sub: true })
      + _prgMcVoce('aggiungi', '＋', 'Aggiungi colonna a destra', { sub: true })
      + _prgMcVoce('tipo', '⇄', 'Cambia tipo di colonna', { sub: true });
  }
  const rin = w && !k.app;
  if (rin || !k.nome) h += sep;
  if (rin) h += _prgMcVoce('rinomina', '✎', 'Rinomina', { sub: true });
  if (!k.nome) h += _prgMcVoce('nascondi', '👁', 'Nascondi colonna', { tit: 'Solo per te, in questo browser: si rimostra da «👁 Colonne visibili»' });
  if (w && dellaBoard) h += _prgMcVoce('elimina', '🗑', 'Elimina', { del: true });
  return h;
}

async function prgMcClick(e) {
  const x = e.target.closest('[data-mc]');
  if (!x || x.disabled) return;
  const b = prgBoard();
  if (!b) return;
  const k = _prgMcCol(b, _prgMc.col);
  if (!k) { prgPopChiudi(); return; }
  const pb = prgPrefB(b.id);
  const az = x.dataset.mc;
  const vista = v => { _prgMc.vista = v; prgMcRender(); };
  const locale = () => { prgSalvaPref(); prgPopChiudi(); prgRenderTesta(); prgRenderTabella(); };
  const toggle = (lista, id) => { pb[lista] = (pb[lista] || []).includes(id) ? pb[lista].filter(z => z !== id) : (pb[lista] || []).concat(id); };

  if (az === 'indietro') { _prgMc.tipoNuovo = null; vista('menu'); return; }
  if (az === 'ordina' || az === 'duplica' || az === 'aggiungi' || az === 'tipo' || az === 'rinomina') { vista(az); return; }
  if (az === 'ord-asc' || az === 'ord-desc') { pb.ord = { col: k.id, dir: az === 'ord-asc' ? 'asc' : 'desc' }; locale(); return; }
  if (az === 'ord-via') { pb.ord = null; locale(); return; }
  if (az === 'comprimi') { toggle('compresse', k.id); locale(); return; }
  if (az === 'acapo') { toggle('acapo', k.id); locale(); return; }
  if (az === 'nascondi') { pb.nascoste = (pb.nascoste || []).filter(z => z !== k.id).concat(k.id); locale(); return; }
  if (az === 'raggruppa') {
    const gc = prgColonnaGruppo(b);
    const def = prgColonnaGruppoBoard(b);
    pb.gruppo = gc && gc.id === k.id ? '__nessuno' : (def && def.id === k.id ? null : k.id);
    locale(); return;
  }
  if (az === 'filtro') {
    pb.filtroModo = 'avanzati';
    const f = prgFFiltro(pb);
    const fc = prgFCol(b, k.id);
    if (fc && !f.regole.some(r => !r.gruppo && r.col === k.id && !prgFRegolaCompleta(b, r))) {
      f.regole.push({ id: prgNuovoId('f'), col: k.id, cond: prgFCondizioni(fc)[0] || '', val: null });
    }
    prgSalvaPref();
    prgPopChiudi();
    prgRenderTesta();
    prgFiltroApri();
    return;
  }
  if (az === 'impostazioni') {
    prgPopChiudi();
    prgColonneApri();
    const i = prgCols(b).findIndex(c => c.id === k.id);
    const box = document.querySelector('#prg-modal-body .prg-ce-col[data-i="' + i + '"]');
    if (box) {
      box.scrollIntoView({ block: 'center' });
      box.classList.add('prg-ce-evid');
      const t = box.querySelector('.prg-ce-tit');
      if (t) t.focus();
    }
    return;
  }

  // ---- da qui in poi: cambiano la board per tutti ----
  if (!sbGuardWrite()) return;
  if (az === 'rin-ok') {
    const inp = document.querySelector('#prg-pop [data-mc-inp]');
    const nuovo = inp ? inp.value.trim() : '';
    if (!nuovo || nuovo === k.titolo) { prgPopChiudi(); return; }
    prgPopChiudi();
    if (k.nome) { await _prgMcTitoloNome(b, nuovo); return; }
    const cols = _prgMcCopia(b);
    const c = cols.find(z => z.id === k.id);
    if (!c) return;
    c.titolo = nuovo;
    await prgColonneScrivi(b, cols, _prgMcGruppo(b), { log: 'Programmazione: colonna rinominata' });
    return;
  }
  if (az === 'dup-valori' || az === 'dup-vuota') {
    prgPopChiudi();
    const cols = _prgMcCopia(b);
    const i = cols.findIndex(z => z.id === k.id);
    if (i < 0) return;
    const nuova = JSON.parse(JSON.stringify(cols[i]));
    nuova.id = prgNuovoId('c');
    nuova.titolo = cols[i].titolo + ' (copia)';
    cols.splice(i + 1, 0, nuova);
    let extra = null;
    if (az === 'dup-valori') {
      extra = new Map();
      prgEls(b.id).forEach(el => {
        const v = el.valori && el.valori[k.id];
        if (v !== undefined && v !== null && v !== '') extra.set(el, { [nuova.id]: JSON.parse(JSON.stringify(v)) });
      });
    }
    await prgColonneScrivi(b, cols, _prgMcGruppo(b), { extra, log: 'Programmazione: colonna duplicata' });
    return;
  }
  if (az.indexOf('agg-tipo:') === 0) { _prgMc.tipoNuovo = az.slice(9); prgMcRender(); return; }
  if (az === 'agg-crea') {
    const inp = document.querySelector('#prg-pop [data-mc-inp]');
    const titolo = inp ? inp.value.trim() : '';
    if (!titolo) { if (inp) inp.focus(); return; }
    const tipo = _prgMc.tipoNuovo;
    prgPopChiudi();
    const cols = _prgMcCopia(b);
    const i = cols.findIndex(z => z.id === k.id);
    const nuova = { id: prgNuovoId('c'), titolo, tipo };
    if (tipo === 'stato') nuova.opzioni = [];
    if (tipo === 'settimane') { const tl = cols.find(z => z.tipo === 'timeline'); nuova.da = tl ? tl.id : ''; }
    cols.splice(i < 0 ? cols.length : i + 1, 0, nuova);
    await prgColonneScrivi(b, cols, _prgMcGruppo(b), { log: 'Programmazione: colonna aggiunta' });
    return;
  }
  if (az.indexOf('tipo:') === 0) {
    const tipo = az.slice(5);
    prgPopChiudi();
    const cols = _prgMcCopia(b);
    const c = cols.find(z => z.id === k.id);
    if (!c || c.tipo === tipo) return;
    c.tipo = tipo;
    delete c.larghezza;
    if (tipo === 'stato' && !(c.opzioni && c.opzioni.length)) c.opzioni = [];
    if (tipo === 'settimane') { const tl = cols.find(z => z.tipo === 'timeline'); c.da = tl ? tl.id : ''; }
    await prgColonneScrivi(b, cols, _prgMcGruppo(b), { log: 'Programmazione: tipo di colonna cambiato' });
    return;
  }
  if (az === 'elimina') {
    prgPopChiudi();
    const usati = prgEls(b.id).filter(el => el.valori && el.valori[k.id] !== undefined && el.valori[k.id] !== null && el.valori[k.id] !== '').length;
    const msg = 'Eliminare la colonna «' + k.titolo + '» dalla board «' + b.nome + '» per tutti?'
      + (usati ? '\n\n' + usati + (usati === 1 ? ' elemento ha' : ' elementi hanno') + ' un valore in questa colonna: i valori restano solo nello storico di ogni elemento.' : '');
    if (!(await showConfirmAsync(msg, 'Elimina colonna'))) return;
    const cols = _prgMcCopia(b).filter(z => z.id !== k.id);
    await prgColonneScrivi(b, cols, _prgMcGruppo(b), { senzaConferma: true, log: 'Programmazione: colonna eliminata' });
  }
}

function _prgMcCopia(b) { return JSON.parse(JSON.stringify(prgCols(b))); }
function _prgMcGruppo(b) { return (b.config && b.config.gruppo) || null; }

/* Rinomina della prima colonna: è config.titoloNome della board, come in «✎ Board». */
async function _prgMcTitoloNome(b, nuovo) {
  try {
    const config = Object.assign({}, b.config, { titoloNome: nuovo });
    const { data, error } = await _sbClient.from(PRG_T.board).update({ config }).eq('id', b.id).select().single();
    if (error) throw error;
    _prgUpsertBoard(data);
    sbLogActivity('Programmazione: colonna rinominata', { board: b.nome, colonna: '__nome', titolo: nuovo });
    prgRender();
  } catch (e) {
    showAlertModal('Titolo non salvato: ' + (e.message || String(e)));
  }
}

/* Colonne compresse / con testo a capo della board mostrata (preferenze di questo browser). */
function prgMcCompressa(pb, id) { return id !== '__nome' && (pb.compresse || []).includes(id); }
function prgMcAcapo(pb, id) { return (pb.acapo || []).includes(id); }

HELP_TEXTS['prg-mc'] = 'Apre il menu della colonna: filtro, ordinamento, comprimi, testo a capo, raggruppa, nascondi e, per admin e responsabili, impostazioni, duplica, aggiungi a destra, cambia tipo, rinomina ed elimina.\n\nFiltro, ordinamento, comprimi, testo a capo, raggruppa e nascondi valgono solo per te, in questo browser. Le altre voci cambiano la board per tutti.';
HELP_TEXTS['prg-mc-comprimi'] = 'Restringe la colonna a una striscia sottile, per fare spazio alle altre; clic sulla striscia (o di nuovo qui) per riaprirla.\n\nSolo per te, in questo browser. Non modifica nessun dato.';
HELP_TEXTS['prg-mc-acapo'] = 'Manda a capo il testo delle celle di questa colonna invece di tagliarlo con i puntini; le righe diventano più alte quanto serve.\n\nSolo per te, in questo browser. Non modifica nessun dato.';
HELP_TEXTS['prg-mc-duplica'] = 'Crea una copia della colonna subito a destra, con o senza i valori già inseriti.\n\nVale per tutti (admin e responsabili). La copia si può eliminare dal suo menu.';
HELP_TEXTS['prg-mc-tipo'] = 'Cambia il tipo della colonna (testo, stato, numero, data…). I valori già inseriti vengono convertiti; quelli non convertibili si svuotano, dopo conferma, e restano nello storico di ogni elemento.\n\nVale per tutti (admin e responsabili).';
HELP_TEXTS['prg-mc-elimina'] = 'Elimina la colonna dalla board, per tutti, dopo conferma. I valori che conteneva restano solo nello storico di ogni elemento.\n\nSolo admin e responsabili.';
