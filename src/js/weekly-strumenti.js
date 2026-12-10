/* ==================== STRUMENTI SQUADRA (da Jira GAR) ==================== */
// Elenco strumenti (cache in memoria + localStorage): [{key, name}]
let pwStrumenti = [];
try { const _c = localStorage.getItem('pw_strumenti_cache'); if (_c) pwStrumenti = JSON.parse(_c) || []; } catch (_) {}

HELP_TEXTS['pw-strumenti-refresh'] = 'Ricarica dal progetto Jira "GAR" l\'elenco degli strumenti (Strumentazione, Drone, Hard disk) con chi li ha in mano (assegnatario) e il loro stato, e aggiorna la cache del browser. L\'elenco si rilegge anche da solo aprendo la Griglia, se ha più di 30 minuti.\n\nCon l\'elenco aggiornato, in Griglia ogni operatore mostra i «🔧» degli strumenti che ha su Jira e la riga Strumenti della squadra propone («💡») quelli IN USO non ancora in nessuna squadra: si aggiungono solo confermandoli. Non scrive nulla, né in Griglia né su Jira.';

async function pwFetchStrumenti() {
  const st = document.getElementById('pw-strumenti-status');
  if (!_sbClient || !_sbUser) { showAlertModal('Non connesso: impossibile contattare Jira.'); return; }
  if (st) st.textContent = '⏳ Carico strumenti da Jira…';
  try {
    await pwStrCarica();
    if (st) st.textContent = `✓ ${pwStrumenti.length} strumenti caricati`;
    pwRender();
    setTimeout(() => { if (st) st.textContent = ''; }, 6000);
  } catch (e) {
    console.error('pwFetchStrumenti', e);
    if (st) st.textContent = '';
    showAlertModal('Errore caricamento strumenti da Jira: ' + (e.message || e));
  }
}

function pwSqStrumentiJira(sq) {
  if (Array.isArray(sq.strumentiJira)) return sq.strumentiJira.slice();
  if (Array.isArray(sq.strumenti)) return sq.strumenti.slice();
  return [];
}
function pwSetSqStrumentiJira(sq, arr) {
  sq.strumentiJira = arr;
  if (Array.isArray(sq.strumenti)) sq.strumenti = '';
}

// Chiave di uno strumento fornitore nella tendina (per distinguerlo dalle chiavi
// Jira/GAR, salvate senza prefisso per compatibilità coi dati già esistenti).
function pwFornStrKey(fornitoreId, strumentoId) { return `forn:${fornitoreId}:${strumentoId}`; }
function pwFornStrFromKey(key) {
  if (!key || !key.startsWith('forn:')) return null;
  const [, fornitoreId, strumentoId] = key.split(':');
  const f = (state.fornitori || []).find(f => f.id === fornitoreId);
  const s = f && (f.strumenti || []).find(s => s.id === strumentoId);
  return s ? { fornitore: f, strumento: s } : null;
}

function pwStrLabel(key) {
  if (!key) return '— strumento —';
  const forn = pwFornStrFromKey(key);
  if (forn) return `🏢 ${forn.fornitore.nome} · ${forn.strumento.nome}`;
  const s = pwStrumenti.find(x => x.key === key);
  return s ? (s.key + ' · ' + s.name) : key;
}

function pwStrumentoCounts() {
  const cnt = {};
  pwGetWeekData().forEach(bc => (bc.squadre || []).forEach(sq => pwSqStrumentiJira(sq).forEach(k => {
    if (k) cnt[k] = (cnt[k] || 0) + 1;
  })));
  return cnt;
}

async function pwAddStrumento(btn) {
  if (!sbGuardWrite()) return;
  const { cidx, sidx } = btn.dataset;
  const sq = pwGetWeekData()[cidx]?.squadre[sidx];
  if (!sq) return;
  const arr = pwSqStrumentiJira(sq);
  arr.push('');
  pwSetSqStrumentiJira(sq, arr);
  await pwSave();
  pwRender();
}

async function pwRemoveStrumento(btn) {
  if (!sbGuardWrite()) return;
  const { cidx, sidx, idx } = btn.dataset;
  const sq = pwGetWeekData()[cidx]?.squadre[sidx];
  if (!sq) return;
  const arr = pwSqStrumentiJira(sq);
  // Tolto a mano: l'aggiunta automatica da Jira non lo rimette in questa squadra.
  pwStrEscludi(sq, arr[parseInt(idx)]);
  arr.splice(parseInt(idx), 1);
  pwSetSqStrumentiJira(sq, arr);
  await pwSave();
  pwRender();
}

/* --- Tendina custom con ricerca: si apre verso il basso se c'è spazio, altrimenti
   verso l'alto (flip), così coi gruppi Jira+fornitori (più voci di prima) non resta
   mai tagliata fuori dal viewport quando il bottone è verso il fondo della pagina. --- */
let _pwStrTarget = null;
function pwStrEnsurePanel() {
  let p = document.getElementById('pw-str-panel');
  if (p) return p;
  p = document.createElement('div');
  p.id = 'pw-str-panel';
  p.className = 'pw-str-panel';
  p.style.cssText = 'position:fixed;z-index:9999;width:280px;display:none;overflow:hidden;';
  p.innerHTML = '<div class="pw-str-panel-search"><input id="pw-str-search" type="text" placeholder="Cerca strumento…"></div><div id="pw-str-list" style="overflow-y:auto;"></div>';
  document.body.appendChild(p);
  p.querySelector('#pw-str-search').addEventListener('input', e => pwStrRenderList(e.target.value));
  document.addEventListener('mousedown', e => {
    const pan = document.getElementById('pw-str-panel');
    if (pan && pan.style.display !== 'none' && !pan.contains(e.target) && !(e.target.classList && e.target.classList.contains('pw-str-trigger'))) pwStrClose();
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') pwStrClose(); });
  return p;
}
function pwStrClose() {
  const p = document.getElementById('pw-str-panel');
  if (p) p.style.display = 'none';
  _pwStrTarget = null;
}
function pwStrOpen(btn) {
  const p = pwStrEnsurePanel();
  _pwStrTarget = { cidx: btn.dataset.cidx, sidx: btn.dataset.sidx, idx: parseInt(btn.dataset.idx) };
  const cerca = p.querySelector('.pw-str-panel-search');
  if (cerca) cerca.style.display = '';
  const search = p.querySelector('#pw-str-search');
  search.value = '';
  pwStrRenderList('');
  pwStrPosiziona(btn);
  setTimeout(() => search.focus(), 0);
}
function pwStrPosiziona(btn) {
  const p = pwStrEnsurePanel();
  const r = btn.getBoundingClientRect();
  p.style.display = 'block';
  p.style.left = Math.max(6, Math.min(r.left, window.innerWidth - 290)) + 'px';

  // Apre verso il basso se c'è abbastanza spazio (o comunque più che sopra),
  // altrimenti verso l'alto — evita che la tendina finisca tagliata fuori dal
  // viewport quando il bottone è vicino al fondo pagina.
  const SEARCH_BAR_H = 38, MARGIN = 10, MIN_LIST_H = 120, MAX_LIST_H = 320;
  const spaceBelow = window.innerHeight - r.bottom - MARGIN;
  const spaceAbove = r.top - MARGIN;
  const list = p.querySelector('#pw-str-list');
  if (spaceBelow >= MIN_LIST_H || spaceBelow >= spaceAbove) {
    p.style.top = (r.bottom + 2) + 'px';
    p.style.bottom = 'auto';
    list.style.maxHeight = Math.max(MIN_LIST_H, Math.min(MAX_LIST_H, spaceBelow - SEARCH_BAR_H)) + 'px';
  } else {
    p.style.top = 'auto';
    p.style.bottom = (window.innerHeight - r.top + 2) + 'px';
    list.style.maxHeight = Math.max(MIN_LIST_H, Math.min(MAX_LIST_H, spaceAbove - SEARCH_BAR_H)) + 'px';
  }
}
function pwStrRenderList(filter) {
  const list = document.getElementById('pw-str-list');
  if (!list) return;
  const f = (filter || '').toLowerCase().trim();
  let html = '<div class="pw-str-item empty" data-key="">— nessuno —</div>';

  // Strumenti GAR raggruppati per chi li ha su Jira (v18.304.0); KO/manutenzione in fondo.
  let _fuori = '';
  if (pwStrumenti.length === 0) {
    html += '<div style="padding:4px 8px;font-size:10px;font-weight:600;color:#94a3b8;text-transform:uppercase;">Jira / GAR</div>';
    html += '<div style="padding:8px;font-size:11px;color:#b45309;">Nessuno strumento in cache. Clicca "🔧 Strumenti" in alto.</div>';
  } else {
    const v = pwStrVociJiraHtml(f);
    html += v.html;
    _fuori = v.fuori;
  }

  // Strumenti messi a disposizione dai fornitori esterni (state.fornitori, vedi
  // dashboard-fornitori.js) — stessa tendina, gruppo a parte per fornitore.
  (state.fornitori || []).forEach(fr => {
    const strumenti = (fr.strumenti || []).filter(s => !f || ((fr.nome||'') + ' ' + s.nome + ' ' + (s.tipo||'')).toLowerCase().includes(f));
    if (strumenti.length === 0) return;
    html += `<div style="padding:4px 8px;font-size:10px;font-weight:600;color:#4338ca;text-transform:uppercase;">🏢 ${esc(fr.nome)}</div>`;
    strumenti.forEach(s => {
      html += `<div class="pw-str-item" data-key="${esc(pwFornStrKey(fr.id, s.id))}">${esc(s.nome)}${s.tipo ? ' · ' + esc(s.tipo) : ''}</div>`;
    });
  });

  html += _fuori;
  list.innerHTML = html;
  list.querySelectorAll('.pw-str-item').forEach(el => {
    el.dataset.helpKey = 'pw-str-voce';
    el.onclick = () => pwStrPick(el.dataset.key);
  });
}
async function pwStrPick(key) {
  if (!sbGuardWrite()) { pwStrClose(); return; }
  if (!_pwStrTarget) return;
  const { cidx, sidx, idx } = _pwStrTarget;
  const sq = pwGetWeekData()[cidx]?.squadre[sidx];
  if (sq) {
    const arr = pwSqStrumentiJira(sq);
    // Sostituito o svuotato a mano: quello di prima non torna da solo (aggiunta da Jira).
    if (arr[idx] && arr[idx] !== key) pwStrEscludi(sq, arr[idx]);
    if (key) pwStrRiammetti(sq, key);
    arr[idx] = key;
    pwSetSqStrumentiJira(sq, arr);
    await pwSave();
  }
  // Strumento Jira non ancora in mano (IN USO) a un operatore della squadra: secondo
  // passo della tendina per assegnarlo anche su Jira (v18.302.0).
  if (sq && key && pwStrServeAssegnare(key, sq)) {
    pwRender();
    pwStrRenderAssegna(key);
    return;
  }
  pwStrClose();
  pwRender();
}

/* Numero squadra automatico (v18.384.0). Il nome salvato è sempre «Squadra N» + nome libero
   facoltativo («Squadra 2 Trentino_Lombardia»): N è la POSIZIONE della squadra nella commessa
   e viene riscritto da pwSquadreRinumera a ogni aggiunta/rimozione/spostamento/rinomina; il
   nome libero resta dell'utente. Il nome intero resta la chiave di controllo_produzione e
   lg_mezzo_settimana, quindi chi rinumera deve passare le rinomine a pwSqPropagaRinomine. */
function pwSqParse(nome) {
  const t = (nome || '').trim();
  const m = /^Squadra(?:\s+\d+)?(?=$|[\s\-–·:])\s*[-–·:]?\s*(.*)$/i.exec(t);
  return { extra: (m ? m[1] : t).trim() };
}
function pwSqNomeDa(n, extra) { return 'Squadra ' + n + (extra ? ' ' + extra : ''); }
// Etichetta mostrata (Griglia, mail): numero = posizione nella commessa, nome libero se c'è.
function pwSqEtichetta(sq, idx) { return pwSqNomeDa(idx + 1, pwSqParse(sq && sq.nome).extra); }

// Riscrive il numero di ogni squadra del blocco secondo la posizione. Ritorna le rinomine
// [{ da, a }] (da = chiave usata finora, 'Squadra' se il nome era vuoto).
function pwSquadreRinumera(cidx) {
  const squadre = pwGetWeekData()[cidx]?.squadre;
  const rinomine = [];
  if (!Array.isArray(squadre)) return rinomine;
  squadre.forEach((sq, i) => {
    const nuovo = pwSqNomeDa(i + 1, pwSqParse(sq.nome).extra);
    if (sq.nome !== nuovo) {
      rinomine.push({ da: (sq.nome || '').trim() ? sq.nome : 'Squadra', a: nuovo });
      sq.nome = nuovo;
    }
  });
  return rinomine;
}

// Porta dietro le rinomine i dati salvati per nome squadra: Controllo Produzione e mezzi della
// settimana. Due fasi (nomi provvisori) perché uno scambio 1↔2 urterebbe la chiave unica.
async function pwSqPropagaRinomine(anno, week, commessa, rinomine) {
  if (!rinomine || !rinomine.length || !commessa || !_sbClient || !_sbUser) return;
  try {
    const tmp = rinomine.map((r, i) => '__rin' + i + '__');
    for (let i = 0; i < rinomine.length; i++) {
      const { error } = await _sbClient.from('controllo_produzione').update({ squadra: tmp[i], updated_at: new Date().toISOString() })
        .eq('anno', anno).eq('week', week).eq('commessa', commessa).eq('squadra', rinomine[i].da);
      if (error) throw error;
    }
    for (let i = 0; i < rinomine.length; i++) {
      const { error } = await _sbClient.from('controllo_produzione').update({ squadra: rinomine[i].a, updated_at: new Date().toISOString() })
        .eq('anno', anno).eq('week', week).eq('commessa', commessa).eq('squadra', tmp[i]);
      if (error) throw error;
    }
    _cpData = {};
  } catch (e) {
    console.error('pwSqPropagaRinomine (controllo_produzione):', e);
    showAlertModal('Le squadre sono state rinumerate, ma non sono riuscito ad aggiornare i dati di Controllo Produzione collegati al vecchio nome: ' + (e.message || e) + '\nRiapri Controllo Produzione per verificare.');
  }
  try {
    const { data: righe, error } = await _sbClient.from('lg_mezzo_settimana').select('id,squadra')
      .eq('anno', anno).eq('week', week).eq('commessa', commessa);
    if (!error && righe && righe.length) {
      const mappa = {};
      rinomine.forEach(r => { mappa[r.da] = r.a; });
      for (const r of righe) {
        if (mappa[r.squadra] && mappa[r.squadra] !== r.squadra) {
          await _sbClient.from('lg_mezzo_settimana').update({ squadra: mappa[r.squadra] }).eq('id', r.id);
        }
      }
      if (typeof lgMzInvalida === 'function') lgMzInvalida();
    }
  } catch (e) { console.warn('pwSqPropagaRinomine (mezzi):', e); }
}

// Usata dai flussi che solo AGGIUNGONO squadre in coda (controllo anomalie, auto-pianifica,
// bonifica): rinumera le sole squadre con nome ancora «Squadra N» senza nome libero, così le
// squadre già esistenti (e i dati di produzione agganciati al loro nome) non si toccano.
function pwRinumeraSquadreDefault(cidx) {
  const squadre = pwGetWeekData()[cidx]?.squadre;
  if (!Array.isArray(squadre)) return;
  squadre.forEach((sq, i) => {
    if (/^Squadra \d+$/.test((sq.nome || '').trim())) sq.nome = 'Squadra ' + (i + 1);
  });
}

async function pwUpdateSquadraNome(inp) {
  if (!sbGuardWrite()) return;
  const { cidx, sidx } = inp.dataset;
  const data = pwGetWeekData();
  const sq = data[cidx]?.squadre[sidx];
  if (!sq) return;
  const vecchio = (sq.nome || '').trim() ? sq.nome : 'Squadra';
  sq.nome = pwSqNomeDa(parseInt(sidx) + 1, pwSqParse(inp.value).extra);
  const rin = vecchio !== sq.nome ? [{ da: vecchio, a: sq.nome }] : [];
  const commessa = data[cidx].commessa, anno = pwAnno, week = pwWeek;
  await pwSave();
  await pwSqPropagaRinomine(anno, week, commessa, rin);
  pwRender();
}

async function pwUpdateCommessa(sel) {
  if (!sbGuardWrite()) return;
  const cidx = parseInt(sel.dataset.cidx);
  const data = pwGetWeekData();
  if (data[cidx]) {
    // Cambiare commessa NON azzera più le squadre (fix v18.301.0): chi corregge la
    // commessa dopo aver composto squadre, operatori e cantieri perdeva tutto.
    // Si cambia solo l'etichetta del blocco; se fosse vuoto si crea la squadra iniziale.
    data[cidx].commessa = sel.value;
    if (!Array.isArray(data[cidx].squadre) || !data[cidx].squadre.length) {
      data[cidx].squadre = [{ nome: 'Squadra 1', operatori: [{ nome: '', giorni: {} }] }];
    }
    await pwSave(); pwRender();
  }
}

async function pwAddSquadra(btn) {
  if (!sbGuardWrite()) return;
  const cidx = parseInt(btn.dataset.cidx);
  const data = pwGetWeekData();
  if (data[cidx]) {
    const n = data[cidx].squadre.length + 1;
    data[cidx].squadre.push({ nome: `Squadra ${n}`, operatori: [{ nome: '', giorni: {} }] });
    const rin = pwSquadreRinumera(cidx), commessa = data[cidx].commessa, anno = pwAnno, week = pwWeek;
    await pwSave();
    await pwSqPropagaRinomine(anno, week, commessa, rin);
    pwRender();
  }
}

async function pwRemoveSquadra(btn) {
  if (!sbGuardWrite()) return;
  const { cidx, sidx } = btn.dataset;
  const data = pwGetWeekData();
  if (!data[cidx]) return;
  const sq = data[cidx].squadre[sidx];
  const msg = data[cidx].squadre.length <= 1
    ? 'Rimuovere l\'unica squadra? La commessa rimarrà senza squadre.'
    : `Rimuovere "${sq?.nome || 'la squadra'}" e le assegnazioni della settimana dei suoi operatori?`;
  if (!await showConfirmAsync(msg, 'Rimuovi squadra')) return;
  data[cidx].squadre.splice(parseInt(sidx), 1);
  const rin = pwSquadreRinumera(parseInt(cidx)), commessa = data[cidx].commessa, anno = pwAnno, week = pwWeek;
  await pwSave();
  await pwSqPropagaRinomine(anno, week, commessa, rin);
  pwRender();
}

async function pwAddOp(btn) {
  if (!sbGuardWrite()) return;
  const { cidx, sidx } = btn.dataset;
  const data = pwGetWeekData();
  const sq = data[cidx]?.squadre[sidx];
  if (sq) { sq.operatori.push({ nome: '', giorni: {} }); await pwSave(); pwRender(); }
}

async function pwRemoveOp(btn) {
  if (!sbGuardWrite()) return;
  const { cidx, sidx, oidx } = btn.dataset;
  const data = pwGetWeekData();
  const sq = data[cidx]?.squadre[sidx];
  if (!sq) return;
  if (sq.operatori.length <= 1) { showAlertModal('Ogni squadra deve avere almeno un operatore.'); return; }
  const op = sq.operatori[oidx];
  const nome = (op?.nome || '').trim();
  const msg = nome ? `Rimuovere "${nome}" e le sue assegnazioni della settimana da questa squadra?` : 'Rimuovere questo operatore dalla squadra?';
  if (!await showConfirmAsync(msg, 'Rimuovi operatore')) return;
  sq.operatori.splice(parseInt(oidx), 1);
  await pwSave(); pwRender();
}

async function pwSqDopoSpostamento(cidx) {
  const bc = pwGetWeekData()[cidx];
  const rin = pwSquadreRinumera(cidx), commessa = bc && bc.commessa, anno = pwAnno, week = pwWeek;
  await pwSave();
  await pwSqPropagaRinomine(anno, week, commessa, rin);
  pwRender();
}

async function pwMoveSquadraUp(btn) {
  if (!sbGuardWrite()) return;
  const cidx = parseInt(btn.dataset.cidx);
  const sidx = parseInt(btn.dataset.sidx);
  const data = pwGetWeekData();
  const squadre = data[cidx]?.squadre;
  if (squadre && sidx > 0) {
    [squadre[sidx - 1], squadre[sidx]] = [squadre[sidx], squadre[sidx - 1]];
    await pwSqDopoSpostamento(cidx);
  }
}

async function pwMoveSquadraDown(btn) {
  if (!sbGuardWrite()) return;
  const cidx = parseInt(btn.dataset.cidx);
  const sidx = parseInt(btn.dataset.sidx);
  const data = pwGetWeekData();
  const squadre = data[cidx]?.squadre;
  if (squadre && sidx < squadre.length - 1) {
    [squadre[sidx], squadre[sidx + 1]] = [squadre[sidx + 1], squadre[sidx]];
    await pwSqDopoSpostamento(cidx);
  }
}

async function pwRemoveCommessa(btn) {
  if (!sbGuardWrite()) return;
  const cidx = parseInt(btn.dataset.cidx);
  if (!await showConfirmAsync('Rimuovere questa commessa dalla pianificazione della settimana?', 'Rimuovi commessa')) return;
  const data = pwGetWeekData();
  data.splice(cidx, 1);
  await pwSave(); pwRender();
}

async function pwMoveCommessaUp(btn) {
  if (!sbGuardWrite()) return;
  const cidx = parseInt(btn.dataset.cidx);
  const data = pwGetWeekData();
  if (cidx > 0) {
    [data[cidx - 1], data[cidx]] = [data[cidx], data[cidx - 1]];
    await pwSave(); pwRender();
  }
}

async function pwMoveCommessaDown(btn) {
  if (!sbGuardWrite()) return;
  const cidx = parseInt(btn.dataset.cidx);
  const data = pwGetWeekData();
  if (cidx < data.length - 1) {
    [data[cidx], data[cidx + 1]] = [data[cidx + 1], data[cidx]];
    await pwSave(); pwRender();
  }
}

/* Altezza reale dell'header fisso, per agganciarci sotto la barra azioni
   sticky della Griglia (var CSS --pw-toolbar-top, letta da head.html). */
function pwSyncStickyOffsets() {
  const header = document.getElementById('app-header');
  if (header) document.documentElement.style.setProperty('--pw-toolbar-top', header.offsetHeight + 'px');
}

/* ----- Init pianificazione ----- */
document.addEventListener('DOMContentLoaded', async () => {
  pwSyncStickyOffsets();
  window.addEventListener('resize', pwSyncStickyOffsets);

  await pwLoad();

  // pwData/pwFerie arrivano da un DOMContentLoaded separato da quello del Dashboard
  // (nessun ordine garantito tra i due): se la tab Commesse è già stata renderizzata
  // prima che pwLoad() finisse, il box "Confronto Preventivo/Effettivo" andrebbe
  // rigenerato con i dati ora disponibili.
  if (document.getElementById('commesse-list')) renderCommesse();

  // Imposta settimana corrente
  const now = new Date();
  const { week, year } = isoWeekYear(now);
  pwAnno = year; pwWeek = week;

  // Ripristina l'ultima settimana visualizzata, se salvata
  try {
    const sa = parseInt(localStorage.getItem('pw_last_anno'));
    const sw = parseInt(localStorage.getItem('pw_last_week'));
    if (sa && sw && sw >= 1 && sw <= weeksInYear(sa)) { pwAnno = sa; pwWeek = sw; }
  } catch (_) {}

  // Selettori anno/week
  const annoSel = document.getElementById('pw-anno');
  const weekSel = document.getElementById('pw-week');
  if (annoSel) {
    annoSel.value = String(pwAnno);
    annoSel.onchange = () => {
      pwAnno = parseInt(annoSel.value);
      // Correggi se week > weeksInYear
      const maxW = weeksInYear(pwAnno);
      if (pwWeek > maxW) pwWeek = maxW;
      pwSwitchTab(_pwActiveTab || 'griglia');
    };
  }
  if (weekSel) {
    weekSel.onchange = () => { pwWeek = parseInt(weekSel.value); pwSwitchTab(_pwActiveTab || 'griglia'); };
  }

  document.getElementById('pw-prev').onclick = () => {
    pwWeek--;
    if (pwWeek < 1) { pwAnno--; pwWeek = weeksInYear(pwAnno); }
    pwSwitchTab(_pwActiveTab || 'griglia');
  };
  document.getElementById('pw-next').onclick = () => {
    pwWeek++;
    const maxW = weeksInYear(pwAnno);
    if (pwWeek > maxW) { pwAnno++; pwWeek = 1; }
    pwSwitchTab(_pwActiveTab || 'griglia');
  };
  const _strBtn = document.getElementById('pw-strumenti-refresh');
  if (_strBtn) _strBtn.onclick = pwFetchStrumenti;
  document.getElementById('pw-today').onclick = () => {
    const { week, year } = isoWeekYear(new Date());
    pwAnno = year;
    pwWeek = week;
    // Aggiorna anche il selettore anno se presente
    const aS = document.getElementById('pw-anno');
    if (aS) aS.value = String(pwAnno);
    pwSwitchTab(_pwActiveTab || 'griglia');
  };
  document.getElementById('pw-add-commessa').onclick = async () => {
    if (!sbGuardWrite()) return;
    const data = pwGetWeekData();
    data.push({ commessa: '', squadre: [{ nome: 'Squadra 1', operatori: [{ nome: '', giorni: {} }] }] });
    await pwSave(); pwRender();
  };
  document.getElementById('pw-gen-mail').onclick = () => pwGeneraMail();

  // Ricerca operatore nella griglia
  const searchInput = document.getElementById('pw-search-op');
  const searchClear = document.getElementById('pw-search-op-clear');
  if (searchInput) {
    searchInput.addEventListener('input', () => pwSearchOp(searchInput.value));
    searchInput.addEventListener('keydown', e => {
      if (e.key === 'Escape') { searchInput.value = ''; pwSearchOp(''); }
    });
  }
  if (searchClear) {
    searchClear.onclick = () => { searchInput.value = ''; pwSearchOp(''); searchInput.focus(); };
  }

  // Ricerca operatore/cantiere in Controllo Produzione
  const cpSearchInput = document.getElementById('cp-search-op');
  const cpSearchClear = document.getElementById('cp-search-op-clear');
  if (cpSearchInput) {
    cpSearchInput.addEventListener('input', () => cpSearchOp(cpSearchInput.value));
    cpSearchInput.addEventListener('keydown', e => {
      if (e.key === 'Escape') { cpSearchInput.value = ''; cpSearchOp(''); }
      else if (e.key === 'Enter') { e.preventDefault(); cpGoToFirstMatch(_cpFirstMatchRow); }
    });
  }
  if (cpSearchClear) {
    cpSearchClear.onclick = () => { cpSearchInput.value = ''; cpSearchOp(''); cpSearchInput.focus(); };
  }
});


