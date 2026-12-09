/* ===================== AGGIUNGI RISORSE ALLA COMMESSA (v18.378.0) =====================
   Sostituisce il vecchio modal «Aggiungi allocazione» (tendina + 12 caselle + due sistemi
   di riempimento sovrapposti). Tre passi in una sola finestra: CHI (classifica consigliata
   con il perché di ogni nome), QUANDO (mesi dell'anno mostrato), QUANTO (100%, 50%,
   gg/settimana, gg/mese o a mano), con anteprima sempre visibile della capacità libera.

   Requisiti della commessa = per SQUADRA (scelta dell'utente, 2026-12-04): ogni skill o
   attestato richiesto deve averlo almeno N persone della squadra (meta.requisiti_min,
   chiave 'skill:Nome' | 'att:Nome', assente = 1). Un operatore senza un requisito non è
   escluso: la classifica premia chi copre ciò che manca alla squadra.

   Rendimento (Prestazioni operatori) = criterio SECONDARIO (scelta dell'utente): peso
   piccolo, riordina candidati comparabili; visibile solo a chi vede le Prestazioni
   (prfPuo), chip con classe .prf-griglia così «🧩 Funzioni» lo nasconde con la tab.

   Nessuna conferma nativa né showConfirmAsync (renderebbe nel #modal-root al posto della
   finestra): avvisi e sovraccarichi si vedono dentro la finestra prima di salvare. */

const STA_PESI = {
  libero: 40,          // × quota libera nel periodo (0..1)
  pieno: -40,          // quota libera < 10%
  copreRequisito: 30,  // per ogni requisito che manca alla squadra e che l'operatore ha
  copreFabbisogno: 30, // riempie una riga ancora scoperta del fabbisogno per skill
  senior: 25,          // squadra senza abbastanza senior sul tipo di WO
  esperienzaMax: 20,   // giornate in Griglia sulla commessa / 5, al massimo 20
  vicinanza: 10,       // stessa provincia/regione = 10, cala fino a 0 a 400 km
  rendimento: 8,       // × ln(indice/100)/ln 2, tagliato a ±1: criterio secondario
};
const STA_KM_ZERO = 400;
const STA_CONSIGLIATI = 3;

let _sta = null;

/* ----- Requisiti per squadra (condivisi con i modal di modifica commessa e il drawer) ----- */

function staReqMin(meta, tipo, nome) {
  const n = parseInt(((meta && meta.requisiti_min) || {})[tipo + ':' + nome], 10);
  return n >= 1 ? n : 1;
}

// Le skill già contate dal fabbisogno per skill non diventano anche chip «almeno N»
// (WO 0/1 accanto a WO 0/70 confondeva): le conta solo il fabbisogno.
function staRequisiti(meta) {
  const m = meta || {};
  const nelFabb = new Set();
  (m.fabbisogno_dettagliato || []).forEach(r => (r.skills || []).forEach(s => nelFabb.add(s)));
  return (m.skills || []).filter(s => !nelFabb.has(s)).map(s => ({ tipo: 'skill', nome: s, min: staReqMin(m, 'skill', s) }))
    .concat((m.attestati_richiesti || []).map(a => ({ tipo: 'att', nome: a, min: staReqMin(m, 'att', a) })));
}

// 'si' | 'scade' (valido oggi ma scade prima di fineIso) | 'no'
function staHaRequisito(op, req, fineIso) {
  if (!op) return 'no';
  if (req.tipo === 'skill') return (op.skills || []).includes(req.nome) ? 'si' : 'no';
  if (!attIsValido(op, req.nome)) return 'no';
  const voce = attVoceOperatore(op, req.nome);
  return voce && voce.scad && fineIso && voce.scad < fineIso ? 'scade' : 'si';
}

// Copertura dei requisiti da parte di un gruppo di operatori.
function staCopertura(meta, ops, fineIso) {
  return staRequisiti(meta).map(req => {
    const chi = [], scade = [];
    (ops || []).forEach(op => {
      const h = staHaRequisito(op, req, fineIso);
      if (h === 'si') chi.push(op.nome_esteso);
      else if (h === 'scade') { chi.push(op.nome_esteso); scade.push(op.nome_esteso); }
    });
    return Object.assign({}, req, { n: chi.length, chi: chi, scade: scade, ok: chi.length >= req.min });
  });
}

function staReqEtichetta(req) { return (req.tipo === 'skill' ? '🛠 ' : '🎓 ') + req.nome; }

/* Editor «quanti nella squadra» dei modal di modifica commessa (pipeline e attiva):
   una riga per requisito spuntato con il minimo N. selSkill/selAtt = selettori delle
   checkbox del modal; il box si ridisegna a ogni spunta conservando i valori scritti. */
function staReqMinEditor(boxId, selSkill, selAtt, meta, pulsanti) {
  const box = document.getElementById(boxId);
  if (!box) return { leggi: () => ({}) };
  const bozza = Object.assign({}, (meta && meta.requisiti_min) || {});
  const spuntati = () => [...document.querySelectorAll(selSkill + ':checked')].map(x => 'skill:' + x.value)
    .concat([...document.querySelectorAll(selAtt + ':checked')].map(x => 'att:' + x.value));
  const disegna = () => {
    const chiavi = spuntati();
    if (!chiavi.length) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="text-xs font-medium text-slate-600 mb-1">Quante persone della squadra devono averli?</div>' +
      '<div class="sta-reqmin">' + chiavi.map(k => {
        const i = k.indexOf(':');
        const req = { tipo: k.slice(0, i), nome: k.slice(i + 1) };
        const n = parseInt(bozza[k], 10) >= 1 ? parseInt(bozza[k], 10) : 1;
        return '<label class="sta-reqmin-riga"><span>' + esc(staReqEtichetta(req)) + '</span>' +
          '<span class="text-slate-500">almeno</span><input type="number" min="1" max="99" step="1" class="sta-reqmin-n" data-k="' + esc(k) + '" value="' + n + '"></label>';
      }).join('') + '</div>' +
      '<div class="text-[10px] text-slate-500 mt-1">Non serve che li abbiano tutti: «Aggiungi risorsa» consiglia chi copre ciò che manca alla squadra.</div>';
    box.querySelectorAll('.sta-reqmin-n').forEach(inp => {
      inp.oninput = () => { bozza[inp.dataset.k] = Math.max(1, parseInt(inp.value, 10) || 1); };
    });
  };
  document.querySelectorAll(selSkill + ',' + selAtt).forEach(cb => cb.addEventListener('change', disegna));
  // anche i pulsanti «Tutti»/«Nessuno» cambiano le spunte senza evento change
  (pulsanti || []).forEach(id => { const b = document.getElementById(id); if (b) b.addEventListener('click', () => setTimeout(disegna, 0)); });
  disegna();
  return {
    leggi: () => {
      const out = {};
      spuntati().forEach(k => { const n = parseInt(bozza[k], 10); if (n > 1) out[k] = n; });
      return out;
    },
  };
}

// Chip dei requisiti nel drawer della commessa: copertura della squadra dal mese corrente.
function staRequisitiDrawerHtml(commessa, meta) {
  const reqs = staRequisiti(meta);
  if (!reqs.length) return [];
  const mc = meseCorrente();
  const mesi = [];
  for (let i = mc; i < 12; i++) mesi.push(i);
  const squadra = _staSquadra(commessa, mesi);
  const fine = _staFineIso(meta, 11);
  return staCopertura(meta, squadra, fine).map(c => {
    const cls = c.ok ? (c.scade.length ? 'sta-req warn' : 'sta-req ok') : 'sta-req ko';
    const tit = staReqEtichetta(c) + ' — servono almeno ' + c.min + ' persone, nella squadra ' + c.n +
      (c.chi.length ? ': ' + c.chi.join(', ') : '') + (c.scade.length ? ' · in scadenza nel periodo: ' + c.scade.join(', ') : '');
    return '<span class="' + cls + '" title="' + esc(tit) + '">' + esc(staReqEtichetta(c)) + ' <b>' + c.n + '/' + c.min + '</b></span>';
  });
}

/* ----- Fabbisogno per skill: quanti ne mancano ancora da staffare (v18.381.0) -----
   meta.fabbisogno_dettagliato = [{ quantita, skills }] («Fabbisogno dettagliato per skill»).
   Ogni persona staffata conta per UNA sola riga (70 WO + 2 MMS = 72 persone diverse):
   abbinamento bipartito massimo (Kuhn), righe con capacità = quantità; le righe con più
   skill si provano per prime, così chi ha una skill rara va dove serve. Riga senza skill =
   qualsiasi persona. Gli attestati restano nei chip «Requisiti». */

function _staFabbIdonea(op, r) {
  const sk = (op && op.skills) || [];
  return r.skills.every(s => sk.includes(s));
}

function _staFabbAumenta(m, i, visti) {
  for (let t = 0; t < m.ordine.length; t++) {
    const r = m.ordine[t];
    if (visti[r] || !_staFabbIdonea(m.ops[i], m.righe[r])) continue;
    visti[r] = true;
    if (m.assegn[r].length < m.righe[r].quantita) { m.assegn[r].push(i); m.rigaDi[i] = r; return true; }
    for (let j = 0; j < m.assegn[r].length; j++) {
      if (_staFabbAumenta(m, m.assegn[r][j], visti)) { m.assegn[r][j] = i; m.rigaDi[i] = r; return true; }
    }
  }
  return false;
}

function _staFabbAggiungi(m, op) {
  m.ops.push(op);
  const i = m.ops.length - 1;
  m.rigaDi[i] = -1;
  return _staFabbAumenta(m, i, {});
}

function _staFabbClona(m) {
  return { righe: m.righe, ordine: m.ordine, ops: m.ops.slice(), assegn: m.assegn.map(a => a.slice()), rigaDi: m.rigaDi.slice() };
}

function staFabbEtichetta(r) { return r.skills.length ? r.skills.join(' + ') : 'qualsiasi skill'; }

function staFabbLivello(n, q) { return n >= q ? 'ok' : n * 2 >= q ? 'warn' : 'ko'; }

// null = la commessa non ha un fabbisogno per skill.
function staFabbisogno(meta, ops) {
  const righe = fabbisognoClona((meta && meta.fabbisogno_dettagliato) || []).filter(r => r.quantita > 0);
  if (!righe.length) return null;
  const m = {
    righe: righe,
    ordine: righe.map((r, k) => k).sort((a, b) => righe[b].skills.length - righe[a].skills.length || a - b),
    ops: [], assegn: righe.map(() => []), rigaDi: [],
  };
  const nIdonee = op => righe.filter(r => _staFabbIdonea(op, r)).length;
  (ops || []).slice().sort((a, b) => nIdonee(a) - nIdonee(b) || String(a.nome_esteso).localeCompare(String(b.nome_esteso)))
    .forEach(op => _staFabbAggiungi(m, op));
  return _staFabbRiepilogo(m);
}

function _staFabbRiepilogo(m) {
  const righe = m.righe.map((r, k) => {
    const chi = m.assegn[k].map(i => m.ops[i].nome_esteso).sort((a, b) => a.localeCompare(b, 'it'));
    return { skills: r.skills, quantita: r.quantita, etichetta: staFabbEtichetta(r), n: chi.length, chi: chi,
      mancano: Math.max(0, r.quantita - chi.length), livello: staFabbLivello(chi.length, r.quantita) };
  });
  const tot = righe.reduce((s, r) => s + r.quantita, 0);
  const coperti = righe.reduce((s, r) => s + r.n, 0);
  const fuori = m.ops.filter((o, i) => m.rigaDi[i] < 0).map(o => o.nome_esteso).sort((a, b) => a.localeCompare(b, 'it'));
  return { righe: righe, tot: tot, coperti: coperti, mancano: tot - coperti, livello: staFabbLivello(coperti, tot), fuori: fuori, m: m };
}

// Riga in cui op conterebbe aggiungendolo alla squadra (indice), -1 = non riduce il fabbisogno.
// È la riga che occupa lui (con le sue skill): l'abbinamento può spostare un altro nella
// riga che si riempie davvero (es. chi ha WO+MMS passa a MMS e lui prende il posto WO).
function staFabbCopre(f, op) {
  if (!f) return -1;
  const c = _staFabbClona(f.m);
  if (!_staFabbAggiungi(c, op)) return -1;
  return c.rigaDi[c.ops.length - 1];
}

// Riga per cui op (già nella squadra) è contato, -1 = nessuna.
function staFabbRigaDi(f, op) {
  if (!f) return -1;
  const i = f.m.ops.findIndex(o => o.id === op.id);
  return i < 0 ? -1 : f.m.rigaDi[i];
}

// Riquadro «Fabbisogno per skill»: totale + una barra per riga. periodo = testo dei mesi contati.
function staFabbisognoHtml(f, periodo) {
  if (!f) return '';
  const pct = (n, q) => q ? Math.min(100, Math.round(n / q * 100)) : 0;
  const testa = '<div class="sta-fabb-testa"><span class="sta-fabb-tit">🎯 Fabbisogno per skill</span>' +
    '<span>staffati <b>' + f.coperti + '/' + f.tot + '</b></span>' +
    (f.mancano > 0 ? '<span class="sta-fabb-manca ' + f.livello + '">mancano ' + f.mancano + '</span>' : '<span class="sta-fabb-manca ok">✓ completo</span>') + '</div>' +
    '<div class="sta-fabb-bar tot ' + f.livello + '"><i style="width:' + pct(f.coperti, f.tot) + '%"></i></div>';
  const righe = f.righe.map(r => {
    const tit = r.quantita + ' × ' + r.etichetta + ': staffati ' + r.n + (r.chi.length ? ' (' + r.chi.join(', ') + ')' : '') +
      (r.mancano ? ' · mancano ' + r.mancano : ' · completo');
    return '<div class="sta-fabb-riga ' + r.livello + '" title="' + esc(tit) + '">' +
      '<span class="sta-fabb-nome">🛠 ' + esc(r.etichetta) + '</span>' +
      '<span class="sta-fabb-bar ' + r.livello + '"><i style="width:' + pct(r.n, r.quantita) + '%"></i></span>' +
      '<span class="sta-fabb-n">' + r.n + '/' + r.quantita + '</span>' +
      '<span class="sta-fabb-m">' + (r.mancano ? 'mancano ' + r.mancano : '✓') + '</span></div>';
  }).join('');
  const fuori = f.fuori.length
    ? '<div class="sta-nota" title="' + esc(f.fuori.join(', ')) + '">+ ' + f.fuori.length + (f.fuori.length === 1 ? ' persona staffata che non rientra' : ' persone staffate che non rientrano') + ' in nessuna riga (skill diverse o riga già piena).</div>'
    : '';
  return '<div class="sta-fabb">' + testa + righe + fuori +
    '<div class="sta-nota">Conta chi ha giornate su questa commessa ' + esc(periodo) + '; ogni persona conta per una sola riga.</div></div>';
}

// Squadra della commessa nei mesi rimasti dell'anno mostrato (come i chip «Requisiti»).
function staFabbisognoCommessa(commessa, meta) {
  if (!((meta && meta.fabbisogno_dettagliato) || []).length) return null;
  const mc = meseCorrente();
  const mesi = [];
  for (let i = mc; i < 12; i++) mesi.push(i);
  return staFabbisogno(meta, _staSquadra(commessa, mesi));
}

function staFabbPeriodoTesto() {
  const mc = meseCorrente();
  return mc >= 11 ? 'a ' + MESI_LONG[11] + ' ' + ANNO : 'da ' + MESI[mc] + ' a Dic ' + ANNO;
}

function staFabbisognoDrawerHtml(commessa, meta) {
  return staFabbisognoHtml(staFabbisognoCommessa(commessa, meta), staFabbPeriodoTesto());
}

/* ----- Dati per operatore ----- */

// Operatori attivi con giorni su questa commessa in almeno uno dei mesi (anno mostrato).
function _staSquadra(commessa, mesi) {
  const nomi = new Set();
  stfRighe().forEach(r => {
    if (r.commessa !== commessa) return;
    if (mesi.some(i => (Number(r.mesi[i]) || 0) > 0)) nomi.add(r.risorsa);
  });
  return getOperatoriAttivi().filter(o => nomi.has(o.nome_esteso));
}

function _staFineIso(meta, aMese) {
  const fineMese = new Date(Date.UTC(ANNO, aMese + 1, 0)).toISOString().slice(0, 10);
  return meta && meta.fine && meta.fine < fineMese ? meta.fine : fineMese;
}

// Carico mensile di un operatore: ferie/non lavorate, questa commessa, altre commesse.
function _staCarico(nome, commessa) {
  const onl = new Array(12).fill(0), qui = new Array(12).fill(0), altrove = new Array(12).fill(0);
  stfRighe().forEach(r => {
    if (r.risorsa !== nome) return;
    const dest = r.commessa === STF_ONL ? onl : (r.commessa === commessa ? qui : altrove);
    for (let i = 0; i < 12; i++) dest[i] += Number(r.mesi[i]) || 0;
  });
  // uscita = fine del rapporto mese per mese (v18.382.0): dopo non c'è capacità
  return { onl: onl, qui: qui, altrove: altrove, uscita: opUscitaStaffing(nome) };
}

// Giorni lavorativi del mese i ancora coperti dal rapporto (tutti, se non esce nell'anno).
function _staGgRapporto(car, i) {
  const max = opUscitaMaxGg(car.uscita, i);
  return max === null ? stfGiorniLavorativi(i) : max;
}

// Giorni che l'operatore può dare a questa commessa nel mese i (ferie, altre commesse e
// mesi dopo la fine del contratto tolti).
function _staCapacita(car, i) {
  return Math.max(0, _staGgRapporto(car, i) - car.onl[i] - car.altrove[i]);
}

// Vero se nel mese i i giorni scelti vanno oltre la fine del rapporto
function _staFuoriContratto(x, i) {
  const max = opUscitaMaxGg(x.car.uscita, i);
  return max !== null && (Number(x.mesi[i]) || 0) > max + 0.01;
}

// Giornate in Griglia sulla commessa, per operatore (tutti gli anni).
function _staEsperienza(commessa) {
  const out = {};
  Object.keys(pwData || {}).forEach(anno => {
    if (!/^\d+$/.test(anno)) return;
    const sett = pwData[anno] || {};
    Object.keys(sett).forEach(w => {
      const blocchi = sett[w];
      if (!Array.isArray(blocchi)) return;
      blocchi.forEach(bc => {
        if (!bc || bc.commessa !== commessa) return;
        (bc.squadre || []).forEach(sq => (sq.operatori || []).forEach(o => {
          const nome = (o.nome || '').trim();
          if (!nome) return;
          for (let g = 0; g < 6; g++) {
            if (pwCellVoci((o.giorni && o.giorni[g]) || {}).length) out[nome] = (out[nome] || 0) + 1;
          }
        }));
      });
    });
  });
  return out;
}

// Indice di rendimento sulla commessa: media (pesata sulle giornate) degli indici sulle sue
// attività; senza dati sulla commessa, l'indice sul tipo di WO. null = nessun dato.
function _staRendimento(nome) {
  if (typeof prfPuo !== 'function' || !prfPuo() || !prfGrigliaPronta()) return null;
  const g = _prf.griglia;
  const minG = typeof PRF_MIN_GIORNI_CHIP === 'number' ? PRF_MIN_GIORNI_CHIP : 3;
  const somma = chiavi => {
    let w = 0, l = 0, insep = false, buona = false, comp = '';
    chiavi.forEach(k => {
      const o = g.pools[k] && g.pools[k].operatori[nome];
      if (!o || o.giorni < minG || !(o.indice > 0)) return;
      w += o.giorni; l += o.giorni * Math.log(o.indice / 100);
      if (o.inseparabile) { insep = true; comp = o.compagnoTop || comp; }
      if (o.affidabilita !== 'bassa') buona = true;
    });
    return w ? { indice: 100 * Math.exp(l / w), giorni: w, insep: insep, compagno: comp, bassa: !buona } : null;
  };
  const pref = 'a|' + _sta.commessa + '|';
  const att = somma(Object.keys(g.pools).filter(k => k.indexOf(pref) === 0));
  if (att) return Object.assign(att, { su: 'attività di ' + _sta.commessa });
  if (_sta.tipoWo) {
    const wo = somma(['w|' + _sta.tipoWo]);
    if (wo) return Object.assign(wo, { su: 'tipo di WO ' + _sta.tipoWo });
  }
  return null;
}

/* ----- Apertura ----- */

function staApri(commessa, opts) {
  opts = opts || {};
  const pipe = opts.commessaPipeline || null;
  const meta = pipe ? pipe : (typeof getCommessaAttivaMeta === 'function' ? getCommessaAttivaMeta(commessa) : (state.commesse_attive_meta[commessa] || {}));
  const mc = meseCorrente();
  let mesi = (meta.inizio && meta.fine) ? monthsBetween(meta.inizio, meta.fine) : [];
  if (!mesi.length) mesi = (opts.mesiSuggeriti || []).slice();
  let futuri = mesi.filter(i => i >= mc);
  if (!futuri.length && !mesi.length) futuri = [mc, 11];
  const base = futuri.length ? futuri : mesi;
  const catalogo = pipe ? [] : caCatalogo(commessa).filter(a => a.produttiva !== false).map(a => a.nome);
  _sta = {
    commessa: commessa,
    pipeline: !!pipe,
    meta: meta,
    regione: opts.regione || meta.regione || '',
    provincia: opts.provincia || meta.provincia || '',
    tipoWo: catalogo.length ? woTipoPrevalente(commessa, catalogo) : '',
    da: Math.min.apply(null, base),
    a: Math.max.apply(null, base),
    modo: '100',
    valSett: 3,
    valGg: 10,
    cap: true,
    sel: [],
    q: '',
    soloLiberi: false,
    esp: _staEsperienza(commessa),
    prf: '',
  };
  _staFiltri = _staFiltriVuoti();
  _staFiltriAperto = false;
  _staDisegnaGuscio();
  _staRenderTutto();
  setTimeout(() => { const q = document.getElementById('sta-q'); if (q) q.focus(); }, 30);
  if (typeof prfPuo === 'function' && prfPuo() && !prfGrigliaPronta()) {
    _sta.prf = 'calcolo';
    const mio = _sta;
    prfPreparaGriglia().then(() => { mio.prf = ''; }, () => { mio.prf = 'errore'; })
      .then(() => { if (_sta === mio && document.getElementById('sta-box')) _staRenderLista(); });
  }
}

function _staMesi() {
  const out = [];
  for (let i = _sta.da; i <= _sta.a; i++) out.push(i);
  return out;
}

function _staDisegnaGuscio() {
  const s = _sta;
  const opzMese = sel => MESI.map((m, i) => '<option value="' + i + '"' + (i === sel ? ' selected' : '') + '>' + m + ' ' + ANNO + '</option>').join('');
  const modo = (v, t, tit) => '<button type="button" class="sta-seg-btn" data-sta-modo="' + v + '" title="' + esc(tit) + '">' + t + '</button>';
  const html =
    '<div class="modal-backdrop"><div id="sta-box" class="sta-box bg-white rounded-lg shadow-xl">' +
      '<div class="sta-testa">' +
        '<div><div class="font-semibold text-slate-900">Aggiungi risorse a ' + esc(s.commessa) + '</div>' +
        '<div class="text-xs text-slate-500">Scegli chi, poi quando e quanto: l\'anteprima mostra subito i giorni e la capacità libera di ogni persona.</div></div>' +
        '<button type="button" class="sta-x" data-sta-chiudi title="Chiudi">✕</button>' +
      '</div>' +
      '<div class="sta-corpo">' +
        '<div class="sta-col sta-col-sx">' +
          '<div class="sta-passo">1 · Chi</div>' +
          '<div class="sta-cerca"><div class="sta-cerca-riga"><input id="sta-q" type="text" placeholder="🔍 Cerca operatore…" autocomplete="off">' +
          '<button type="button" id="sta-f-btn" class="sta-fbtn" data-sta-ftog title="Filtra per skill, attestati, livello, regione…">▽ Filtri</button></div>' +
          '<label class="sta-chk"><input type="checkbox" id="sta-liberi"> solo liberi almeno metà periodo</label>' +
          '<div id="sta-f-pan" class="sta-fpan" style="display:none"></div>' +
          '<div id="sta-f-attivi" class="sta-fattivi"></div></div>' +
          '<div id="sta-prf" class="sta-nota"></div>' +
          '<div id="sta-lista" class="sta-lista"></div>' +
        '</div>' +
        '<div class="sta-col sta-col-dx">' +
          '<div id="sta-squadra"></div>' +
          '<div class="sta-passo">2 · Quando</div>' +
          '<div class="sta-riga">da <select id="sta-da">' + opzMese(s.da) + '</select> a <select id="sta-a">' + opzMese(s.a) + '</select>' +
            '<span id="sta-finestra" class="sta-nota"></span></div>' +
          '<div class="sta-passo">3 · Quanto</div>' +
          '<div class="sta-riga"><div class="sta-seg">' +
            modo('100', 'Tempo pieno', 'Tutti i giorni lavorativi del mese, tolte le ferie') +
            modo('50', 'Metà tempo', 'Metà dei giorni lavorativi, tolte le ferie') +
            modo('sett', 'gg a settimana', 'Un certo numero di giorni a settimana') +
            modo('gg', 'gg al mese', 'Lo stesso numero di giorni ogni mese') +
            modo('mano', 'A mano', 'Scrivi tu i giorni mese per mese') +
          '</div>' +
          '<span id="sta-val-box"></span></div>' +
          '<label class="sta-chk"><input type="checkbox" id="sta-cap" checked> non superare i giorni liberi di ogni persona (ferie e altre commesse già tolte)</label>' +
          '<div id="sta-sel" class="sta-sel"></div>' +
        '</div>' +
      '</div>' +
      '<div class="sta-piede"><div id="sta-riep" class="sta-riep"></div>' +
        '<div class="flex gap-2"><button type="button" class="px-3 py-1.5 text-sm border border-slate-300 rounded" data-sta-chiudi>Annulla</button>' +
        '<button type="button" id="sta-salva" class="px-3 py-1.5 text-sm bg-teal-600 text-white rounded hover:bg-teal-700">Salva</button></div>' +
      '</div>' +
    '</div></div>';
  document.getElementById('modal-root').innerHTML = html;
  const box = document.getElementById('sta-box');
  box.addEventListener('click', _staClic);
  box.addEventListener('input', _staInput);
  box.addEventListener('change', _staChange);
  box.addEventListener('keydown', ev => { if (ev.key === 'Escape') closeModal(); });
}

function _staRenderTutto() {
  _staRenderControlli();
  _staRenderSquadra();
  _staRenderLista();
  _staRenderSel();
  _staRenderRiep();
}

function _staRenderControlli() {
  const s = _sta;
  document.querySelectorAll('#sta-box [data-sta-modo]').forEach(b => b.classList.toggle('on', b.dataset.staModo === s.modo));
  const vb = document.getElementById('sta-val-box');
  if (vb) {
    if (s.modo === 'sett') vb.innerHTML = '<input id="sta-val" class="sta-num" type="text" inputmode="decimal" value="' + esc(String(s.valSett).replace('.', ',')) + '"> gg a settimana';
    else if (s.modo === 'gg') vb.innerHTML = '<input id="sta-val" class="sta-num" type="text" inputmode="decimal" value="' + esc(String(s.valGg).replace('.', ',')) + '"> gg ogni mese';
    else vb.innerHTML = '';
  }
  const fin = document.getElementById('sta-finestra');
  if (fin) {
    const m = s.meta || {};
    fin.textContent = m.inizio && m.fine ? 'commessa: ' + fmtDate(m.inizio) + ' → ' + fmtDate(m.fine) : 'date della commessa non impostate';
  }
}

/* ----- Squadra e consigli ----- */

function _staSquadraCorrente() {
  const mesi = _staMesi();
  const fut = mesi.filter(i => i >= meseCorrente());
  const base = _staSquadra(_sta.commessa, fut.length ? fut : mesi);
  const nomi = new Set(base.map(o => o.nome_esteso));
  const nuovi = _sta.sel.map(x => state.operatori.find(o => o.id === x.id)).filter(o => o && !nomi.has(o.nome_esteso));
  return { base: base, nuovi: nuovi, tutti: base.concat(nuovi) };
}

// Bisogni della squadra (base + selezionati): requisiti scoperti e senior.
function _staBisogni() {
  const sq = _staSquadraCorrente();
  const fine = _staFineIso(_sta.meta, _sta.a);
  const cop = staCopertura(_sta.meta, sq.tutti, fine);
  const tipo = _sta.tipoWo;
  const senior = sq.tutti.filter(o => opSenioritaPer(o.nome_esteso, tipo) === 'senior').length;
  const junior = sq.tutti.filter(o => opSenioritaPer(o.nome_esteso, tipo) === 'junior').length;
  const servonoSenior = sq.tutti.length >= 1 && (senior === 0 || junior > 2 * senior);
  const fabb = staFabbisogno(_sta.meta, sq.tutti);
  return { sq: sq, fine: fine, cop: cop, senior: senior, junior: junior, servonoSenior: servonoSenior, fabb: fabb };
}

function _staRenderSquadra() {
  const box = document.getElementById('sta-squadra');
  if (!box) return;
  const b = _staBisogni();
  const n = b.sq.base.length, k = b.sq.nuovi.length;
  const righe = [];
  righe.push('<div class="sta-sq-titolo">Squadra nel periodo: <b>' + n + '</b> ' + (n === 1 ? 'persona' : 'persone') +
    (k ? ' <span class="text-teal-700">+ ' + k + ' che stai aggiungendo</span>' : '') + '</div>');
  if (b.fabb) {
    const per = 'da ' + MESI[_sta.da] + ' a ' + MESI[_sta.a] + ' ' + ANNO + (k ? ', compresi quelli che stai aggiungendo' : '');
    righe.push(staFabbisognoHtml(b.fabb, per));
  }
  if (b.cop.length) {
    righe.push('<div class="sta-sq-req">' + b.cop.map(c => {
      const cls = c.ok ? (c.scade.length ? 'sta-req warn' : 'sta-req ok') : 'sta-req ko';
      const tit = 'Servono almeno ' + c.min + (c.min === 1 ? ' persona' : ' persone') + ' con ' + c.nome + '. Nella squadra: ' + (c.chi.join(', ') || 'nessuno') +
        (c.scade.length ? '. Scade prima della fine del periodo per: ' + c.scade.join(', ') : '');
      return '<span class="' + cls + '" title="' + esc(tit) + '">' + esc(staReqEtichetta(c)) + ' <b>' + c.n + '/' + c.min + '</b>' + (c.scade.length ? ' ⏳' : '') + '</span>';
    }).join('') + '</div>');
  } else if (!b.fabb) {
    righe.push('<div class="sta-nota">Nessuna skill o attestato richiesto sulla commessa: impostali da «Modifica dettagli» per avere consigli più precisi.</div>');
  }
  const consigli = [];
  if (b.fabb) b.fabb.righe.filter(r => r.mancano > 0).forEach(r => consigli.push('mancano ' + r.mancano + ' con ' + r.etichetta));
  b.cop.filter(c => !c.ok).forEach(c => consigli.push('manca ' + (c.min - c.n) + ' con ' + c.nome));
  b.cop.filter(c => c.ok && c.scade.length && c.n - c.scade.length < c.min).forEach(c => consigli.push(c.nome + ' in scadenza per ' + c.scade.join(', ')));
  const tipoTxt = _sta.tipoWo ? ' su ' + _sta.tipoWo : '';
  if (b.sq.tutti.length) {
    const sen = '🎖 senior' + tipoTxt + ': ' + b.senior + ' · 🌱 junior: ' + b.junior;
    if (b.servonoSenior) consigli.push(b.senior === 0 ? 'nessun senior' + tipoTxt : 'pochi senior' + tipoTxt + ' per ' + b.junior + ' junior');
    righe.push('<div class="sta-nota">' + esc(sen) + '</div>');
  }
  if (consigli.length) righe.push('<div class="sta-consigli">💡 ' + esc(consigli.join(' · ')) + ' — i consigliati a sinistra tengono conto di questo.</div>');
  box.innerHTML = '<div class="sta-sq">' + righe.join('') + '</div>';
}

/* ----- Classifica candidati ----- */

function _staValuta(op, bis) {
  const nome = op.nome_esteso;
  const mesi = _staMesi();
  const fut = mesi.filter(i => i >= meseCorrente());
  const mesiLib = fut.length ? fut : mesi;
  const car = _staCarico(nome, _sta.commessa);
  let gl = 0, lib = 0;
  mesiLib.forEach(i => { gl += stfGiorniLavorativi(i); lib += Math.max(0, _staGgRapporto(car, i) - car.onl[i] - car.altrove[i] - car.qui[i]); });
  const libero = gl ? lib / gl : 0;
  const inSquadra = bis.sq.base.some(o => o.id === op.id);
  const motivi = [];
  let punti = STA_PESI.libero * libero + (libero < 0.1 ? STA_PESI.pieno : 0);
  // fine del contratto dentro il periodo: in evidenza, prima degli altri motivi
  if (car.uscita && mesi.some(i => car.uscita.mesi[i])) {
    const fuori = mesi.filter(i => car.uscita.mesi[i] === 'fuori');
    motivi.push({ cls: 'ko', t: '⛔ ' + car.uscita.breve, tit: 'Il rapporto finisce prima della fine del periodo scelto' +
      (fuori.length ? ': ' + fuori.map(i => MESI[i]).join(', ') + ' non sono staffabili' : '') + '. I giorni proposti si fermano alla fine del contratto.' });
  }

  // requisiti: premia chi copre ciò che manca (squadra senza di lui, se ne fa già parte)
  bis.cop.forEach(c => {
    const h = staHaRequisito(op, c, bis.fine);
    if (h === 'no') return;
    const contaSenza = c.n - (bis.sq.tutti.some(o => o.id === op.id) ? 1 : 0);
    const serve = contaSenza < c.min;
    if (serve) punti += STA_PESI.copreRequisito;
    const scad = h === 'scade' ? ' ⏳' : '';
    const voce = c.tipo === 'att' ? attVoceOperatore(op, c.nome) : null;
    const tit = c.nome + (h === 'scade' && voce && voce.scad ? ' — scade il ' + fmtDate(voce.scad) + ', prima della fine del periodo' : '') + (serve ? ' — manca alla squadra' : ' — la squadra ne ha già abbastanza');
    motivi.push({ cls: serve ? 'ok' : 'neutro', t: (serve ? '✓ ' : '') + c.nome + scad, tit: tit });
  });
  // fabbisogno per skill: premia chi riempie una riga ancora scoperta
  if (bis.fabb) {
    const nellaSquadra = bis.sq.tutti.some(o => o.id === op.id);
    if (nellaSquadra) {
      const r = staFabbRigaDi(bis.fabb, op);
      if (r >= 0) motivi.push({ cls: 'neutro', t: '🎯 conta per ' + bis.fabb.righe[r].etichetta, tit: 'Già nella squadra: copre una delle ' + bis.fabb.righe[r].quantita + ' persone con ' + bis.fabb.righe[r].etichetta });
    } else {
      const r = staFabbCopre(bis.fabb, op);
      if (r >= 0) {
        punti += STA_PESI.copreFabbisogno;
        const riga = bis.fabb.righe[r];
        motivi.push({ cls: 'ok', t: '🎯 copre ' + riga.etichetta, tit: 'Ridurrebbe il fabbisogno: mancano ancora ' + riga.mancano + ' persone con ' + riga.etichetta });
      } else if (bis.fabb.righe.some(x => x.skills.length && _staFabbIdonea(op, x))) {
        motivi.push({ cls: 'neutro', t: '🎯 righe già coperte', tit: 'Ha le skill di righe del fabbisogno già piene: non ridurrebbe quello che manca' });
      }
    }
  }
  const mancanti = bis.cop.filter(c => staHaRequisito(op, c, bis.fine) === 'no' && !c.ok).map(c => c.nome);
  if (mancanti.length) motivi.push({ cls: 'neutro', t: 'senza ' + mancanti.join(', '), tit: 'Non ha questi requisiti, che mancano ancora alla squadra' });

  const sen = opSenioritaPer(nome, _sta.tipoWo);
  if (sen === 'senior') {
    if (bis.servonoSenior && !inSquadra) punti += STA_PESI.senior;
    motivi.push({ cls: bis.servonoSenior && !inSquadra ? 'ok' : 'neutro', t: '🎖 senior' + (_sta.tipoWo ? ' ' + _sta.tipoWo : ''), tit: 'Senior' + (_sta.tipoWo ? ' sul tipo di WO ' + _sta.tipoWo : '') + (bis.servonoSenior ? ' — alla squadra servono senior' : '') });
  } else if (sen === 'junior') {
    motivi.push({ cls: 'neutro', t: '🌱 junior', tit: 'Junior' + (_sta.tipoWo ? ' sul tipo di WO ' + _sta.tipoWo : '') + ': da affiancare a un senior' });
  }

  const esp = _sta.esp[nome] || 0;
  if (esp > 0) {
    punti += Math.min(STA_PESI.esperienzaMax, esp / 5);
    motivi.push({ cls: 'neutro', t: '🧭 ' + esp + ' gg sulla commessa', tit: 'Giornate già lavorate su ' + _sta.commessa + ' secondo la Griglia' });
  }

  const dist = distanzaLavorazione(_sta.regione, _sta.provincia, op.provincia, op.regione);
  if (dist !== null) {
    punti += STA_PESI.vicinanza * Math.max(0, 1 - dist / STA_KM_ZERO);
    motivi.push({ cls: 'neutro', t: dist === 0 ? (_sta.provincia ? '📍 stessa provincia' : '📍 stessa regione') : '📍 ~' + Math.round(dist) + ' km', tit: 'Distanza dalla zona della commessa' });
  }

  const rend = _staRendimento(nome);
  if (rend) {
    const r = Math.max(-1, Math.min(1, Math.log(rend.indice / 100) / Math.LN2));
    punti += STA_PESI.rendimento * r;
    const i = Math.round(rend.indice);
    const cls = rend.insep ? 'neutro' : i >= 110 ? 'ok' : i <= 90 ? 'ko' : 'neutro';
    motivi.push({ cls: cls + ' prf-griglia', t: '⚡ ' + i + (rend.bassa ? '?' : ''), tit: 'Rendimento su ' + rend.su + ': ' + i + ' (100 = nella norma), ' + rend.giorni + ' giornate' +
      (rend.bassa ? ', affidabilità bassa' : '') + (rend.insep ? '. Lavora quasi sempre con ' + rend.compagno + ': l\'indice è della coppia' : '') + '. Conta poco nella classifica (criterio secondario).' });
  }

  return { op: op, punti: punti, libero: libero, motivi: motivi, inSquadra: inSquadra, car: car };
}

function _staBarreHtml(car) {
  return '<span class="sta-barre" title="Occupazione mese per mese nel periodo (ferie, altre commesse e questa)">' + _staMesi().map(i => {
    const gl = stfGiorniLavorativi(i) || 1;
    if (car.uscita && car.uscita.mesi[i] === 'fuori') return '<i class="fuori" style="height:100%" title="' + MESI[i] + ': dopo la fine del rapporto (' + esc(car.uscita.breve) + ')"></i>';
    const occ = car.onl[i] + car.altrove[i] + car.qui[i];
    const f = Math.min(1, occ / gl);
    const cls = occ > gl + 0.01 ? 'ko' : f >= 0.95 ? 'pieno' : f > 0.5 ? 'meta' : '';
    return '<i class="' + cls + '" style="height:' + Math.max(8, Math.round(f * 100)) + '%" title="' + MESI[i] + ': ' + ggFmt(occ) + '/' + gl + ' gg occupati"></i>';
  }).join('') + '</span>';
}

function _staRenderLista() {
  const lista = document.getElementById('sta-lista');
  if (!lista) return;
  const nota = document.getElementById('sta-prf');
  if (nota) {
    nota.textContent = _sta.prf === 'calcolo' ? '⚡ Calcolo del rendimento in corso…'
      : _sta.prf === 'errore' ? '⚡ Rendimento non disponibile (lettura dei dati non riuscita).' : '';
    nota.style.display = nota.textContent ? '' : 'none';
  }
  const bis = _staBisogni();
  const q = caNorm(_sta.q);
  const selIds = new Set(_sta.sel.map(x => x.id));
  let val = getOperatoriAttivi().map(op => _staValuta(op, bis));
  val.sort((x, y) => y.punti - x.punti || x.op.nome_esteso.localeCompare(y.op.nome_esteso));
  const consigliati = new Set(val.filter(v => !v.inSquadra && !selIds.has(v.op.id) && v.libero >= 0.1).slice(0, STA_CONSIGLIATI).map(v => v.op.id));
  const nTutti = val.length;
  // i già scelti restano visibili anche se non passano i filtri (solo la ricerca per nome li nasconde)
  val = val.filter(v => (!q || caNorm(v.op.nome_esteso).includes(q)) &&
    (selIds.has(v.op.id) || ((!_sta.soloLiberi || v.libero >= 0.5) && _staPassaFiltri(v, bis))));
  _staRenderFiltriAttivi(val.length, nTutti);
  if (!val.length) { lista.innerHTML = '<div class="sta-vuoto">Nessun operatore con questi filtri.</div>'; return; }
  lista.innerHTML = val.map(v => {
    const sel = selIds.has(v.op.id);
    const pct = Math.round(v.libero * 100);
    const libCls = pct >= 50 ? 'ok' : pct >= 10 ? 'warn' : 'ko';
    const motivi = v.motivi.map(m => '<span class="sta-mot ' + m.cls + '" title="' + esc(m.tit) + '">' + esc(m.t) + '</span>').join('');
    return '<button type="button" class="sta-cand' + (sel ? ' sel' : '') + '" data-sta-op="' + esc(v.op.id) + '">' +
      '<span class="sta-cand-testa"><span class="sta-cand-nome">' + (consigliati.has(v.op.id) ? '<span class="sta-stella" title="Consigliato">★</span> ' : '') + esc(v.op.nome_esteso) +
        (v.inSquadra ? ' <span class="sta-tag">già in squadra</span>' : '') + '</span>' +
        '<span class="sta-cand-lib ' + libCls + '" title="Giorni liberi nel periodo (mesi futuri), tolte ferie e altre commesse">libero ' + pct + '%</span>' +
        _staBarreHtml(v.car) +
        '<span class="sta-cand-chk">' + (sel ? '✓' : '+') + '</span></span>' +
      '<span class="sta-cand-mot">' + motivi + '</span>' +
    '</button>';
  }).join('');
}

/* ----- Filtri della classifica (v18.381.0) -----
   Si combinano in E: tutte le skill scelte, tutti gli attestati scelti (validi a fine
   periodo, anche se in scadenza), il livello sul tipo di WO della commessa, una delle
   regioni scelte, più «nascondi chi è già in squadra» e «solo chi copre ciò che manca».
   I già scelti restano sempre in elenco. Ripartono vuoti a ogni apertura. */

function _staFiltriVuoti() {
  return { skill: [], att: [], livello: '', regioni: [], nascondiSquadra: false, copre: false, attQ: '' };
}
let _staFiltri = _staFiltriVuoti();
let _staFiltriAperto = false;

function _staFiltriN() {
  const f = _staFiltri;
  return f.skill.length + f.att.length + f.regioni.length + (f.livello ? 1 : 0) + (f.nascondiSquadra ? 1 : 0) + (f.copre ? 1 : 0);
}

// Copre un requisito «almeno N» o una riga del fabbisogno ancora scoperti (solo chi non è già in squadra).
function _staCopreQualcosa(op, bis) {
  if (bis.sq.tutti.some(o => o.id === op.id)) return false;
  if (bis.cop.some(c => c.n < c.min && staHaRequisito(op, c, bis.fine) !== 'no')) return true;
  return !!(bis.fabb && typeof staFabbCopre === 'function' && staFabbCopre(bis.fabb, op) >= 0);
}

function _staPassaFiltri(v, bis) {
  const f = _staFiltri, op = v.op;
  if (f.skill.length && !f.skill.every(s => (op.skills || []).includes(s))) return false;
  if (f.att.length && !f.att.every(a => staHaRequisito(op, { tipo: 'att', nome: a }, bis.fine) !== 'no')) return false;
  if (f.livello && opSenioritaPer(op.nome_esteso, _sta.tipoWo) !== f.livello) return false;
  if (f.regioni.length && !f.regioni.includes(operatoreRegione(op))) return false;
  if (f.nascondiSquadra && v.inSquadra) return false;
  if (f.copre && !_staCopreQualcosa(op, bis)) return false;
  return true;
}

function _staFChip(tipo, val, testo, on, n, extraCls, tit) {
  return '<button type="button" class="sta-fchip' + (on ? ' on' : '') + (extraCls ? ' ' + extraCls : '') + '" data-sta-f="' + esc(tipo + '|' + val) + '"' +
    (tit ? ' title="' + esc(tit) + '"' : '') + '>' + esc(testo) + (n != null ? ' <span class="sta-fn">' + n + '</span>' : '') + '</button>';
}

function _staFiltriRichieste() {
  const m = _sta.meta || {};
  const sk = new Set(m.skills || []);
  (m.fabbisogno_dettagliato || []).forEach(r => (r.skills || []).forEach(s => sk.add(s)));
  return { skill: sk, att: new Set(m.attestati_richiesti || []) };
}

function _staRenderFiltriPan() {
  const pan = document.getElementById('sta-f-pan');
  if (!pan) return;
  pan.style.display = _staFiltriAperto ? '' : 'none';
  if (!_staFiltriAperto) return;
  const f = _staFiltri;
  const ops = getOperatoriAttivi();
  const ric = _staFiltriRichieste();
  const titRic = 'Richiesta dalla commessa';
  const conta = test => ops.filter(test).length;

  const tutteSkill = [...new Set(SKILLS.concat([].concat(...ops.map(o => o.skills || []))))];
  tutteSkill.sort((a, b) => (ric.skill.has(b) ? 1 : 0) - (ric.skill.has(a) ? 1 : 0));
  const skill = tutteSkill.map(s => _staFChip('skill', s, s, f.skill.includes(s), conta(o => (o.skills || []).includes(s)),
    ric.skill.has(s) ? 'req' : '', ric.skill.has(s) ? titRic : '')).join('');

  const tipo = _sta.tipoWo;
  const nLiv = l => conta(o => opSenioritaPer(o.nome_esteso, tipo) === l);
  const livello = _staFChip('livello', 'senior', '🎖 Senior', f.livello === 'senior', nLiv('senior')) +
    _staFChip('livello', 'junior', '🌱 Junior', f.livello === 'junior', nLiv('junior'));

  const perReg = {};
  ops.forEach(o => { const r = operatoreRegione(o); if (r) perReg[r] = (perReg[r] || 0) + 1; });
  const reg = Object.keys(perReg).sort((a, b) => a.localeCompare(b, 'it'))
    .map(r => _staFChip('regione', r, r, f.regioni.includes(r), perReg[r], r === _sta.regione ? 'req' : '', r === _sta.regione ? 'Regione della commessa' : '')).join('');

  const altro = _staFChip('flag', 'nascondiSquadra', 'nascondi chi è già in squadra', f.nascondiSquadra) +
    _staFChip('flag', 'copre', '✓ solo chi copre ciò che manca', f.copre, null, '', 'Requisiti o righe del fabbisogno per skill ancora scoperti nella squadra');

  const cercaAtt = ATTESTATI.length > 10
    ? '<input id="sta-f-attq" type="text" class="sta-f-attq" placeholder="cerca attestato…" autocomplete="off" value="' + esc(f.attQ) + '">' : '';
  pan.innerHTML =
    '<div class="sta-fsez"><div class="sta-ftit">🛠 Skill <span class="sta-nota">(tutte quelle scelte)</span></div><div class="sta-fchips">' + skill + '</div></div>' +
    '<div class="sta-fsez"><div class="sta-ftit">🎓 Attestati validi <span class="sta-nota">(tutti quelli scelti)</span>' + cercaAtt + '</div><div id="sta-f-att" class="sta-fchips"></div></div>' +
    '<div class="sta-fsez"><div class="sta-ftit">Livello' + (tipo ? ' su ' + esc(tipo) : '') + '</div><div class="sta-fchips">' + livello + '</div></div>' +
    (reg ? '<div class="sta-fsez"><div class="sta-ftit">📍 Regione <span class="sta-nota">(una qualsiasi)</span></div><div class="sta-fchips">' + reg + '</div></div>' : '') +
    '<div class="sta-fsez"><div class="sta-ftit">Altro</div><div class="sta-fchips">' + altro + '</div></div>';
  _staRenderFiltriAtt();
}

function _staRenderFiltriAtt() {
  const box = document.getElementById('sta-f-att');
  if (!box) return;
  const f = _staFiltri;
  const ops = getOperatoriAttivi();
  const ric = _staFiltriRichieste();
  const q = caNorm(f.attQ);
  let lista = ATTESTATI.filter(a => f.att.includes(a) || !q || caNorm(a).includes(q));
  lista.sort((a, b) => (f.att.includes(b) ? 2 : ric.att.has(b) ? 1 : 0) - (f.att.includes(a) ? 2 : ric.att.has(a) ? 1 : 0));
  const MAX = 24;
  const altri = Math.max(0, lista.length - MAX);
  lista = lista.slice(0, MAX);
  box.innerHTML = (lista.map(a => _staFChip('att', a, a, f.att.includes(a), ops.filter(o => attIsValido(o, a)).length,
    ric.att.has(a) ? 'req' : '', ric.att.has(a) ? 'Richiesto dalla commessa' : '')).join('') ||
    '<span class="sta-nota">Nessun attestato' + (q ? ' con questo nome' : '') + '.</span>') +
    (altri ? '<span class="sta-nota">+ altri ' + altri + ': scrivi per cercarli</span>' : '');
}

function _staRenderFiltriAttivi(nMostrati, nTutti) {
  const btn = document.getElementById('sta-f-btn');
  const n = _staFiltriN();
  if (btn) {
    btn.innerHTML = '▽ Filtri' + (n ? ' <b>' + n + '</b>' : '');
    btn.classList.toggle('on', _staFiltriAperto || n > 0);
  }
  const box = document.getElementById('sta-f-attivi');
  if (!box) return;
  if (!n) { box.innerHTML = ''; box.style.display = 'none'; return; }
  const f = _staFiltri;
  const chip = (tipo, val, testo) => '<span class="sta-fatt">' + esc(testo) +
    '<button type="button" data-sta-fx="' + esc(tipo + '|' + val) + '" title="Togli filtro">✕</button></span>';
  const parti = [];
  f.skill.forEach(s => parti.push(chip('skill', s, '🛠 ' + s)));
  f.att.forEach(a => parti.push(chip('att', a, '🎓 ' + a)));
  if (f.livello) parti.push(chip('livello', f.livello, (f.livello === 'senior' ? '🎖 senior' : '🌱 junior') + (_sta.tipoWo ? ' ' + _sta.tipoWo : '')));
  f.regioni.forEach(r => parti.push(chip('regione', r, '📍 ' + r)));
  if (f.nascondiSquadra) parti.push(chip('flag', 'nascondiSquadra', 'senza chi è già in squadra'));
  if (f.copre) parti.push(chip('flag', 'copre', '✓ copre ciò che manca'));
  box.style.display = '';
  box.innerHTML = '<span class="sta-nota">' + nMostrati + ' di ' + nTutti + '</span>' + parti.join('') +
    '<button type="button" class="sta-fazzera" data-sta-fx="*">Azzera</button>';
}

function _staFiltriClic(el) {
  const f = _staFiltri;
  if (el.hasAttribute('data-sta-ftog')) {
    _staFiltriAperto = !_staFiltriAperto;
    _staRenderFiltriPan();
    _staRenderLista();
    return;
  }
  const togli = el.hasAttribute('data-sta-fx');
  const raw = togli ? el.dataset.staFx : el.dataset.staF;
  if (raw === '*') {
    _staFiltri = _staFiltriVuoti();
  } else {
    const p = raw.indexOf('|');
    const tipo = raw.slice(0, p), val = raw.slice(p + 1);
    const lista = { skill: f.skill, att: f.att, regione: f.regioni }[tipo];
    if (lista) {
      const i = lista.indexOf(val);
      if (i >= 0) lista.splice(i, 1); else if (!togli) lista.push(val);
    } else if (tipo === 'livello') {
      f.livello = togli || f.livello === val ? '' : val;
    } else if (tipo === 'flag' && (val === 'nascondiSquadra' || val === 'copre')) {
      f[val] = togli ? false : !f[val];
    }
  }
  _staRenderFiltriPan();
  _staRenderLista();
}

/* ----- Selezionati e anteprima ----- */

function _staRegola(x, i) {
  const s = _sta;
  const gl = stfGiorniLavorativi(i);
  const netto = Math.max(0, gl - x.car.onl[i]);
  let v;
  if (s.modo === '100') v = netto;
  else if (s.modo === '50') v = netto / 2;
  else if (s.modo === 'sett') v = netto * (Number(s.valSett) || 0) / 5;
  else if (s.modo === 'gg') v = Number(s.valGg) || 0;
  else return x.mesi[i];
  if (s.cap) v = Math.min(v, _staCapacita(x.car, i));
  else v = Math.min(v, Math.max(0, _staGgRapporto(x.car, i) - x.car.onl[i]));
  return Math.max(0, Math.round(v * 2) / 2);
}

function _staApplicaRegola() {
  if (_sta.modo === 'mano') return;
  _sta.sel.forEach(x => _staMesi().forEach(i => { if (!x.mano[i]) x.mesi[i] = _staRegola(x, i); }));
}

function _staToggle(id) {
  const i = _sta.sel.findIndex(x => x.id === id);
  if (i >= 0) { _sta.sel.splice(i, 1); }
  else {
    const op = state.operatori.find(o => o.id === id);
    if (!op) return;
    const car = _staCarico(op.nome_esteso, _sta.commessa);
    const esiste = car.qui.some(v => v > 0);
    const x = { id: id, nome: op.nome_esteso, car: car, mesi: car.qui.slice(), mano: {}, esiste: esiste };
    if (!esiste) _staMesi().forEach(m => { x.mesi[m] = _staRegola(x, m); });
    _sta.sel.push(x);
  }
  _staRenderSquadra();
  _staRenderLista();
  _staRenderSel();
  _staRenderRiep();
}

function _staOltre(x, i) {
  return (Number(x.mesi[i]) || 0) > _staCapacita(x.car, i) + 0.01;
}

function _staCellaCls(x, i) {
  return _staFuoriContratto(x, i) ? ' oltre fuori' : _staOltre(x, i) ? ' oltre' : '';
}

function _staRenderSel() {
  const box = document.getElementById('sta-sel');
  if (!box) return;
  if (!_sta.sel.length) {
    box.innerHTML = '<div class="sta-vuoto">Scegli una o più persone dall\'elenco a sinistra: qui vedrai i giorni mese per mese.</div>';
    return;
  }
  const mesi = _staMesi();
  const testa = '<tr><th></th>' + mesi.map(i => '<th>' + MESI[i] + '</th>').join('') + '<th>Tot</th><th></th></tr>';
  const righe = _sta.sel.map(x => {
    const tot = mesi.reduce((t, i) => t + (Number(x.mesi[i]) || 0), 0);
    const celle = mesi.map(i => {
      const cap = _staCapacita(x.car, i);
      const gl = stfGiorniLavorativi(i);
      const usc = x.car.uscita && x.car.uscita.mesi[i];
      const tit = MESI_LONG[i] + ': ' + gl + ' gg lavorativi · ferie/non lavorate ' + ggFmt(x.car.onl[i] || 0) + ' · altre commesse ' + ggFmt(x.car.altrove[i] || 0) + ' → liberi per ' + _sta.commessa + ': ' + ggFmt(cap) +
        (x.esiste ? ' · ora su questa commessa: ' + ggFmt(x.car.qui[i] || 0) : '') +
        (usc === 'fuori' ? ' · ⛔ dopo la fine del rapporto (' + x.car.uscita.breve + ')' : usc ? ' · ⏳ ' + x.car.uscita.breve + ': al massimo ' + ggFmt(_staGgRapporto(x.car, i)) + ' gg' : '');
      return '<td' + (usc ? ' class="sta-usc-' + usc + '"' : '') + '><input type="text" inputmode="decimal" class="sta-cella' + _staCellaCls(x, i) + '" data-sta-cella="' + esc(x.id) + '|' + i + '" value="' + esc(ggFmt(x.mesi[i])) + '" placeholder="0" title="' + esc(tit) + '">' +
        '<div class="sta-cap" title="' + esc(tit) + '">' + (usc === 'fuori' ? '<b class="sta-cap-fuori">fuori contr.</b>' : 'lib ' + (ggFmt(cap) || '0')) + '</div></td>';
    }).join('');
    const uscNel = x.car.uscita && mesi.some(i => x.car.uscita.mesi[i]);
    return '<tr><td class="sta-sel-nome">' + esc(x.nome) +
      (uscNel ? '<div class="sta-usc-tag" title="Il rapporto finisce dentro il periodo: i mesi dopo sono tratteggiati e non staffabili">⛔ ' + esc(x.car.uscita.breve) + '</div>' : '') + (x.esiste ? '<div class="sta-tag" title="I valori mostrati sono quelli attuali su questa commessa: quelli che salvi li sostituiscono nei mesi del periodo">già in squadra · valori attuali</div>' : '') + '</td>' +
      celle + '<td class="sta-tot" data-sta-tot="' + esc(x.id) + '">' + (ggFmt(tot) || '0') + '</td>' +
      '<td><button type="button" class="sta-togli" data-sta-op="' + esc(x.id) + '" title="Togli dalla selezione">✕</button></td></tr>';
  }).join('');
  box.innerHTML = '<div class="sta-sel-wrap"><table class="sta-tab"><thead>' + testa + '</thead><tbody>' + righe + '</tbody></table></div>' +
    '<div class="sta-nota">«lib» = giorni ancora liberi della persona in quel mese. In rosso i mesi oltre la sua capacità; tratteggiati i mesi dopo la fine del contratto. Puoi correggere ogni casella a mano.</div>';
}

function _staRenderRiep() {
  const box = document.getElementById('sta-riep');
  const btn = document.getElementById('sta-salva');
  if (!box) return;
  const mesi = _staMesi();
  if (!_sta.sel.length) { box.innerHTML = '<span class="text-slate-500">Nessuna persona scelta.</span>'; if (btn) btn.disabled = true; return; }
  const periodo = mesi.length === 1 ? MESI_LONG[mesi[0]].toLowerCase() : 'da ' + MESI_LONG[_sta.da].toLowerCase() + ' a ' + MESI_LONG[_sta.a].toLowerCase();
  let totale = 0;
  const frasi = _sta.sel.map(x => {
    const tot = mesi.reduce((t, i) => t + (Number(x.mesi[i]) || 0), 0);
    totale += tot;
    const fuori = mesi.filter(i => _staFuoriContratto(x, i)).map(i => MESI[i]);
    const oltre = mesi.filter(i => _staOltre(x, i) && !_staFuoriContratto(x, i)).map(i => MESI[i] + ' +' + ggFmt(x.mesi[i] - _staCapacita(x.car, i)));
    return '<div>' + esc(x.nome) + ': <b>' + (ggFmt(tot) || '0') + ' gg-uomo</b>' +
      (fuori.length ? ' <span class="sta-riep-fuori">⛔ oltre la fine del contratto (' + esc(fmtDate(x.car.uscita.data)) + '): ' + esc(fuori.join(', ')) + '</span>' : '') +
      (oltre.length ? ' <span class="text-red-700">⚠ oltre la capacità: ' + esc(oltre.join(', ')) + ' gg</span>' : '') + '</div>';
  });
  box.innerHTML = '<div class="text-xs text-slate-500">Su ' + esc(_sta.commessa) + ' ' + esc(periodo) + ' ' + ANNO + ' — totale <b class="text-slate-900">' + (ggFmt(totale) || '0') + ' gg-uomo</b></div>' + frasi.join('');
  if (btn) {
    btn.disabled = !(totale > 0) && !_sta.sel.some(x => x.esiste);
    btn.textContent = _sta.sel.length === 1 ? 'Salva' : 'Salva ' + _sta.sel.length + ' persone';
  }
}

/* ----- Eventi ----- */

function _staNum(s) {
  const v = parseFloat(String(s || '').replace(',', '.'));
  return isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : 0;
}

function _staClic(ev) {
  const el = ev.target.closest('[data-sta-chiudi],[data-sta-op],[data-sta-modo],#sta-salva,[data-sta-ftog],[data-sta-f],[data-sta-fx]');
  if (!el) return;
  if (el.hasAttribute('data-sta-chiudi')) { closeModal(); return; }
  if (el.hasAttribute('data-sta-ftog') || el.hasAttribute('data-sta-f') || el.hasAttribute('data-sta-fx')) { _staFiltriClic(el); return; }
  if (el.id === 'sta-salva') { _staSalva(); return; }
  if (el.hasAttribute('data-sta-modo')) {
    _sta.modo = el.dataset.staModo;
    _sta.sel.forEach(x => { x.mano = {}; });
    _staApplicaRegola();
    _staRenderControlli(); _staRenderSel(); _staRenderRiep();
    return;
  }
  if (el.hasAttribute('data-sta-op')) _staToggle(el.dataset.staOp);
}

function _staInput(ev) {
  const t = ev.target;
  if (t.id === 'sta-q') { _sta.q = t.value; _staRenderLista(); return; }
  if (t.id === 'sta-f-attq') { _staFiltri.attQ = t.value; _staRenderFiltriAtt(); return; }
  if (t.id === 'sta-val') {
    if (_sta.modo === 'sett') _sta.valSett = Math.min(7, _staNum(t.value));
    else _sta.valGg = Math.min(31, _staNum(t.value));
    _staApplicaRegola(); _staRenderSel(); _staRenderRiep();
    return;
  }
  if (t.dataset && t.dataset.staCella) {
    const p = t.dataset.staCella.split('|');
    const x = _sta.sel.find(y => y.id === p[0]);
    if (!x) return;
    const i = parseInt(p[1], 10);
    x.mesi[i] = Math.min(31, _staNum(t.value));
    x.mano[i] = true;
    t.classList.toggle('oltre', _staOltre(x, i) || _staFuoriContratto(x, i));
    t.classList.toggle('fuori', _staFuoriContratto(x, i));
    const tot = document.querySelector('#sta-box [data-sta-tot="' + CSS.escape(x.id) + '"]');
    if (tot) tot.textContent = ggFmt(_staMesi().reduce((s, m) => s + (Number(x.mesi[m]) || 0), 0)) || '0';
    _staRenderRiep();
  }
}

function _staChange(ev) {
  const t = ev.target;
  if (t.id === 'sta-liberi') { _sta.soloLiberi = t.checked; _staRenderLista(); return; }
  if (t.id === 'sta-cap') { _sta.cap = t.checked; _staApplicaRegola(); _staRenderSel(); _staRenderRiep(); return; }
  if (t.id === 'sta-da' || t.id === 'sta-a') {
    let da = parseInt(document.getElementById('sta-da').value, 10);
    let a = parseInt(document.getElementById('sta-a').value, 10);
    if (da > a) { if (t.id === 'sta-da') a = da; else da = a; }
    _sta.da = da; _sta.a = a;
    document.getElementById('sta-da').value = da;
    document.getElementById('sta-a').value = a;
    // i mesi nuovi del periodo partono dalla regola (o dai valori attuali per chi è già in squadra)
    _sta.sel.forEach(x => _staMesi().forEach(i => {
      if (x.mano[i]) return;
      x.mesi[i] = x.esiste ? x.car.qui[i] : _staRegola(x, i);
    }));
    _staRenderSquadra(); _staRenderLista(); _staRenderSel(); _staRenderRiep();
  }
}

async function _staSalva() {
  if (!sbGuardWrite()) return;
  const mesi = _staMesi();
  const scelti = _sta.sel.filter(x => x.esiste || mesi.some(i => (Number(x.mesi[i]) || 0) > 0));
  if (!scelti.length) return;
  const nomi = [];
  scelti.forEach(x => {
    // la riga esistente della coppia (anno mostrato, senza sotto-progetto se ce n'è una)
    const righe = state.staffing.map((r, idx) => ({ r: r, idx: idx })).filter(o => stfDellAnno(o.r) && o.r.risorsa === x.nome && o.r.commessa === _sta.commessa);
    let riga = (righe.find(o => !o.r.sotto_progetto) || righe[0] || {}).r;
    if (righe.length > 1) {
      // più righe (sotto-progetti): i mesi del periodo si scrivono sulla prima, le altre si azzerano lì
      righe.forEach(o => { if (o.r !== riga) mesi.forEach(i => { o.r.mesi[i] = 0; }); });
    }
    if (!riga) {
      if (!mesi.some(i => (Number(x.mesi[i]) || 0) > 0)) return;
      const ref = state.staffing.find(r => r.risorsa === x.nome);
      riga = {
        risorsa: x.nome,
        societa: ref ? ref.societa : 'Eagleprojects',
        area: ref ? ref.area : 'Rilievi',
        team: ref ? ref.team : 'Rilievi',
        team_leader: ref ? ref.team_leader : null,
        commessa: _sta.commessa,
        sotto_progetto: null,
        anno: ANNO,
        mesi: new Array(12).fill(0),
      };
      state.staffing.push(riga);
    }
    mesi.forEach(i => { riga.mesi[i] = Number(x.mesi[i]) || 0; });
    nomi.push(x.nome);
  });
  ricalcolaAllocOperatori();
  await saveState('Aggiungi risorse alla commessa', { commessa: _sta.commessa, risorse: nomi.join(', '), periodo: MESI[_sta.da] + '-' + MESI[_sta.a] + ' ' + ANNO });
  closeModal();
  renderAll();
}
