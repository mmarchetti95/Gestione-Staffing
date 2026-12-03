/* ===================== AMMINISTRAZIONE · REGISTRO ATTIVITÀ ===================== */
/* Tabella activity_log (scritta da sbLogActivity e dalle Edge Function; lettura solo admin via
   RLS). Prima: ultime 200 righe senza filtri, dettagli «chiave: valore» in una riga (gli oggetti
   annidati diventavano [object Object]) e testi non escapati. Ora: filtri lato server (periodo,
   utente, categoria, testo nell'azione, senza Login), pagine da ADM_REG_PAGINA righe con
   «Carica altre», ripetizioni consecutive raggruppate (la Griglia scrive «Modifica Griglia» a
   ogni salvataggio: ~70% del registro), clic su una riga = dettagli leggibili (prima → dopo
   come tabella di differenze), export Excel delle righe caricate. */

const ADM_REG_PAGINA = 300;
const ADM_REG_GRUPPO_MIN = 15;   // ripetizioni a meno di 15 minuti l'una dall'altra = un gruppo

/* Categorie: filtri «or» di PostgREST sul testo dell'azione (i nomi delle azioni sono liberi,
   scelti da chi scrive il log). */
const ADM_REG_CAT = [
  { k: '', nome: 'Tutte' },
  { k: 'accessi', nome: 'Accessi e utenti', or: ['action.eq.Login', 'action.ilike.*utente*', 'action.ilike.Funzion*', 'action.ilike.Ripristino*'] },
  { k: 'pianificazione', nome: 'Griglia e Ferie', or: ['action.ilike.Modifica Griglia*', 'action.ilike.Modifica Ferie*', 'action.ilike.Modifica Doppia*', 'action.ilike.Griglia*', 'action.ilike.Chiusura settimana*', 'action.ilike.Auto-pianifica*'] },
  { k: 'jira', nome: 'Jira', or: ['action.ilike.*Jira*', 'action.ilike.*worklog*', 'action.ilike.*sottotask*', 'action.ilike.Struttur*', 'action.ilike.*strument*'] },
  { k: 'anagrafiche', nome: 'Operatori e commesse', or: ['action.ilike.*operator*', 'action.ilike.*commess*', 'action.ilike.*fornitor*', 'action.ilike.Licenziamento*'] },
  { k: 'programmazione', nome: 'Programmazione', or: ['action.ilike.Programmazione*'] },
  { k: 'produzione', nome: 'Produzione', or: ['action.ilike.Controllo*', 'action.ilike.*MySond*'] },
];

const _admReg = {
  f: { periodo: '7', dal: '', al: '', utente: '', cat: '', q: '', senzaLogin: false },
  raggruppa: true,
  righe: [], totale: null, fine: false, carica: false, errore: '',
  gen: 0, letto: false,
  aperte: new Set(),
  timerQ: 0,
};

function admRegApri() {
  admRegScheletro();
  if (!_admReg.letto) admRegCarica(true);
  else admRegRender();
}

/* Da «Apri nel registro →» nel pannello di un utente. */
function admRegFiltraUtente(email) {
  Object.assign(_admReg.f, { utente: email, cat: '', q: '', periodo: '30', senzaLogin: false });
  _admReg.letto = false;
  const root = document.getElementById('adm-reg');
  if (root) root.innerHTML = '';   // lo scheletro si ricostruisce con i nuovi filtri
  admVai('registro');
}

function admRegScheletro() {
  const root = document.getElementById('adm-reg');
  if (!root || root.querySelector('#adm-reg-corpo')) return;
  const f = _admReg.f;
  const utenti = (_adm.utenti || []).map(u => u.email).sort();
  if (f.utente && !utenti.includes(f.utente)) utenti.unshift(f.utente);
  root.innerHTML =
    '<div class="db-panel">' +
      '<div class="adm-bar">' +
        '<select class="adm-input" data-adm-in="reg-periodo" title="Periodo">' +
          [['1', 'Ultime 24 ore'], ['7', 'Ultimi 7 giorni'], ['30', 'Ultimi 30 giorni'], ['tutto', 'Tutto'], ['range', 'Intervallo…']]
            .map(p => '<option value="' + p[0] + '"' + (f.periodo === p[0] ? ' selected' : '') + '>' + p[1] + '</option>').join('') +
        '</select>' +
        '<span id="adm-reg-range" style="display:' + (f.periodo === 'range' ? 'inline-flex' : 'none') + ';gap:6px;align-items:center;">' +
          '<input type="date" class="adm-input" data-adm-in="reg-dal" value="' + esc(f.dal) + '" title="Dal">' +
          '<span class="adm-muto">–</span>' +
          '<input type="date" class="adm-input" data-adm-in="reg-al" value="' + esc(f.al) + '" title="Al">' +
        '</span>' +
        '<select id="adm-reg-utente" class="adm-input" data-adm-in="reg-utente" title="Utente" style="max-width:260px;">' +
          '<option value="">Tutti gli utenti</option>' +
          utenti.map(e => '<option value="' + esc(e) + '"' + (f.utente === e ? ' selected' : '') + '>' + esc(e) + '</option>').join('') +
        '</select>' +
        '<input type="search" class="adm-input" style="flex:1 1 180px;max-width:280px;" placeholder="Cerca nell\'azione…" data-adm-in="reg-q" value="' + esc(f.q) + '">' +
        '<button type="button" class="adm-btn" style="margin-left:auto;" data-adm-az="reg-excel" title="Esporta in Excel le righe caricate">⬇ Excel</button>' +
        '<button type="button" class="adm-btn" data-adm-az="reg-ricarica" title="Rileggi il registro">↻</button>' +
      '</div>' +
      '<div class="adm-bar" style="padding-top:0;">' +
        '<div id="adm-reg-cat" class="db-seg" role="tablist" aria-label="Categoria"></div>' +
        '<label class="adm-check" style="margin-left:auto;"><input type="checkbox" data-adm-in="reg-login"' + (f.senzaLogin ? ' checked' : '') + '> Senza i Login</label>' +
        '<label class="adm-check" title="Unisce le stesse azioni ripetute di seguito dallo stesso utente (es. i salvataggi della Griglia)"><input type="checkbox" data-adm-in="reg-gruppi"' + (_admReg.raggruppa ? ' checked' : '') + '> Raggruppa ripetizioni</label>' +
      '</div>' +
      '<div class="adm-reg-scroll" id="adm-reg-corpo"></div>' +
    '</div>';
  _admRegRenderCat();
  // L'elenco utenti arriva dalla stessa cache della sezione Utenti: se non c'è ancora, si
  // riempie la tendina appena pronta.
  if (!_adm.utenti) admUtenti(false).then(() => _admRegRiempiUtenti()).catch(() => {});
}

function _admRegRiempiUtenti() {
  const sel = document.getElementById('adm-reg-utente');
  if (!sel) return;
  const f = _admReg.f;
  const utenti = (_adm.utenti || []).map(u => u.email).sort();
  if (f.utente && !utenti.includes(f.utente)) utenti.unshift(f.utente);
  sel.innerHTML = '<option value="">Tutti gli utenti</option>' +
    utenti.map(e => '<option value="' + esc(e) + '"' + (f.utente === e ? ' selected' : '') + '>' + esc(e) + '</option>').join('');
}

function _admRegRenderCat() {
  const box = document.getElementById('adm-reg-cat');
  if (!box) return;
  box.innerHTML = ADM_REG_CAT.map(c =>
    '<button type="button" class="db-seg-btn' + (_admReg.f.cat === c.k ? ' on' : '') + '" data-adm-az="reg-cat" data-v="' + c.k + '">' + esc(c.nome) + '</button>').join('');
}

ADM_AZIONI['reg-periodo'] = el => {
  _admReg.f.periodo = el.value;
  const r = document.getElementById('adm-reg-range');
  if (r) r.style.display = el.value === 'range' ? 'inline-flex' : 'none';
  if (el.value !== 'range' || (_admReg.f.dal || _admReg.f.al)) admRegCarica(true);
};
ADM_AZIONI['reg-dal'] = el => { _admReg.f.dal = el.value; admRegCarica(true); };
ADM_AZIONI['reg-al'] = el => { _admReg.f.al = el.value; admRegCarica(true); };
ADM_AZIONI['reg-utente'] = el => { _admReg.f.utente = el.value; admRegCarica(true); };
ADM_AZIONI['reg-login'] = el => { _admReg.f.senzaLogin = el.checked; admRegCarica(true); };
ADM_AZIONI['reg-gruppi'] = el => { _admReg.raggruppa = el.checked; _admReg.aperte.clear(); admRegRender(); };
ADM_AZIONI['reg-q'] = el => {
  _admReg.f.q = el.value;
  clearTimeout(_admReg.timerQ);
  _admReg.timerQ = setTimeout(() => admRegCarica(true), 400);
};
ADM_AZIONI['reg-cat'] = el => { _admReg.f.cat = el.dataset.v || ''; _admRegRenderCat(); admRegCarica(true); };
ADM_AZIONI['reg-ricarica'] = () => admRegCarica(true);
ADM_AZIONI['reg-altre'] = () => admRegCarica(false);

function _admRegQuery(da) {
  const f = _admReg.f;
  let q = _sbClient.from('activity_log')
    .select('id, user_email, action, details, created_at', da === 0 ? { count: 'exact' } : undefined)
    .order('created_at', { ascending: false }).order('id', { ascending: false })
    .range(da, da + ADM_REG_PAGINA - 1);
  if (f.periodo === '1' || f.periodo === '7' || f.periodo === '30') {
    q = q.gte('created_at', new Date(Date.now() - Number(f.periodo) * 86400000).toISOString());
  } else if (f.periodo === 'range') {
    if (f.dal) q = q.gte('created_at', new Date(f.dal + 'T00:00:00').toISOString());
    if (f.al) { const a = new Date(f.al + 'T00:00:00'); a.setDate(a.getDate() + 1); q = q.lt('created_at', a.toISOString()); }
  }
  if (f.utente) q = q.eq('user_email', f.utente);
  const cat = ADM_REG_CAT.find(c => c.k === f.cat);
  if (cat && cat.or) q = q.or(cat.or.join(','));
  const t = f.q.trim().replace(/[%_,()]/g, ' ').trim();
  if (t) q = q.ilike('action', '%' + t + '%');
  if (f.senzaLogin) q = q.neq('action', 'Login');
  return q;
}

async function admRegCarica(daCapo) {
  if (!_sbClient) return;
  const gen = ++_admReg.gen;
  if (daCapo) { _admReg.righe = []; _admReg.fine = false; _admReg.totale = null; _admReg.aperte.clear(); }
  _admReg.carica = true;
  _admReg.errore = '';
  admRegRender();
  try {
    const { data, error, count } = await _admRegQuery(_admReg.righe.length);
    if (gen !== _admReg.gen) return;   // filtri cambiati nel frattempo: vale la lettura più nuova
    if (error) throw error;
    _admReg.righe = _admReg.righe.concat(data || []);
    if (typeof count === 'number') _admReg.totale = count;
    _admReg.fine = (data || []).length < ADM_REG_PAGINA;
    _admReg.letto = true;
  } catch (e) {
    if (gen !== _admReg.gen) return;
    _admReg.errore = (e && e.message) || String(e);
  }
  _admReg.carica = false;
  admRegRender();
}

/* Ripetizioni consecutive (stesso utente, azione e dettagli, a meno di ADM_REG_GRUPPO_MIN
   minuti l'una dall'altra) = una riga «×N». Le righe arrivano dalla più recente. */
function _admRegGruppi() {
  const out = [];
  _admReg.righe.forEach(r => {
    const chiave = r.user_email + '|' + r.action + '|' + JSON.stringify(r.details || {});
    const g = out[out.length - 1];
    if (_admReg.raggruppa && g && g.chiave === chiave &&
        (new Date(g.righe[g.righe.length - 1].created_at) - new Date(r.created_at)) / 60000 <= ADM_REG_GRUPPO_MIN) {
      g.righe.push(r);
    } else out.push({ chiave, id: String(r.id), righe: [r] });
  });
  return out;
}

function admRegRender() {
  const corpo = document.getElementById('adm-reg-corpo');
  if (!corpo) return;
  const n = document.getElementById('adm-reg-n');
  if (n) n.textContent = _admReg.totale == null ? '' : admNum(_admReg.totale) + ' azioni' + (_admReg.totale > _admReg.righe.length ? ' · caricate ' + admNum(_admReg.righe.length) : '');
  if (_admReg.errore && !_admReg.righe.length) {
    corpo.innerHTML = '<div class="adm-vuoto" style="color:var(--danger);">Errore: ' + esc(_admReg.errore) + '</div>';
    return;
  }
  if (!_admReg.righe.length) {
    corpo.innerHTML = '<div class="adm-vuoto">' + (_admReg.carica ? 'Caricamento…' : 'Nessuna azione con questi filtri.') + '</div>';
    return;
  }
  const gruppi = _admRegGruppi();
  const righe = gruppi.map(g => {
    const r = g.righe[0];
    const ult = g.righe[g.righe.length - 1];
    const quando = g.righe.length > 1
      ? esc(admQuando(ult.created_at)) + '–' + esc(new Date(r.created_at).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }))
      : esc(admQuando(r.created_at));
    const aperta = _admReg.aperte.has(g.id);
    let html = '<tr class="adm-cl' + (aperta ? ' adm-sel' : '') + '" data-adm-az="reg-apri" data-id="' + esc(g.id) + '">' +
      '<td class="adm-muto">' + quando + '</td>' +
      '<td title="' + esc(r.user_email || '') + '">' + esc(admNomeUtente(r.user_email)) + '</td>' +
      '<td><b>' + esc(r.action || '') + '</b>' + (g.righe.length > 1 ? '<span class="adm-reg-x">×' + g.righe.length + '</span>' : '') + '</td>' +
      '<td class="adm-reg-riep">' + admRegRiassunto(r.details) + '</td>' +
    '</tr>';
    if (aperta) {
      html += '<tr class="adm-reg-det"><td colspan="4"><div class="adm-det">' +
        (g.righe.length > 1 ? '<div class="adm-nota" style="margin:0 0 8px;">' + g.righe.length + ' volte, fra ' + esc(admQuando(ult.created_at)) + ' e ' + esc(admQuando(r.created_at)) + ', con gli stessi dettagli.</div>' : '') +
        '<div class="adm-nota" style="margin:0 0 8px;">' + esc(r.user_email || '') + ' · ' + esc(new Date(r.created_at).toLocaleString('it-IT')) + '</div>' +
        admRegDettagliHtml(r.details) + '</div></td></tr>';
    }
    return html;
  }).join('');
  corpo.innerHTML =
    '<table class="adm-tab"><thead><tr><th style="width:150px;">Quando</th><th style="width:150px;">Utente</th><th style="width:300px;">Azione</th><th>Dettagli</th></tr></thead>' +
    '<tbody>' + righe + '</tbody></table>' +
    (_admReg.fine ? '' : '<div class="adm-reg-piu"><button type="button" class="adm-btn" data-adm-az="reg-altre"' + (_admReg.carica ? ' disabled' : '') + '>' +
      (_admReg.carica ? 'Caricamento…' : 'Carica altre ' + ADM_REG_PAGINA) + '</button></div>') +
    (_admReg.errore ? '<div class="adm-vuoto" style="color:var(--danger);">Errore: ' + esc(_admReg.errore) + '</div>' : '');
}

ADM_AZIONI['reg-apri'] = el => {
  const id = el.dataset.id;
  if (_admReg.aperte.has(id)) _admReg.aperte.delete(id); else _admReg.aperte.add(id);
  admRegRender();
};

/* ---------- Dettagli ---------- */
function _admRegBreve(v) {
  if (v == null || v === '') return '—';
  if (Array.isArray(v)) return v.every(x => x == null || typeof x !== 'object') ? v.join(', ') : v.length + ' elementi';
  if (typeof v === 'object') return Object.keys(v).length + ' campi';
  if (typeof v === 'boolean') return v ? 'sì' : 'no';
  return String(v);
}

/* Una riga, per l'elenco: «prima → dopo» se c'è, altrimenti i primi campi come etichette. */
function admRegRiassunto(det) {
  if (!det || typeof det !== 'object') return det == null ? '' : esc(String(det));
  const parti = [];
  if ('prima' in det && 'dopo' in det) {
    const p = det.prima, d = det.dopo;
    if ((p == null || typeof p !== 'object') && (d == null || typeof d !== 'object')) parti.push(esc(_admRegBreve(p)) + ' → ' + esc(_admRegBreve(d)));
    else {
      const k = _admRegDiff(p, d);
      parti.push(k.length ? (k.length === 1 ? '1 campo cambiato' : k.length + ' campi cambiati') + ' (' + esc(k.slice(0, 3).join(', ')) + (k.length > 3 ? '…' : '') + ')' : 'prima → dopo');
    }
  }
  Object.keys(det).filter(k => k !== 'prima' && k !== 'dopo').slice(0, 4).forEach(k => {
    let v = _admRegBreve(det[k]);
    if (v.length > 60) v = v.slice(0, 57) + '…';
    parti.push('<span class="chip">' + esc(k) + ': ' + esc(v) + '</span>');
  });
  return parti.join(' ');
}

function _admRegDiff(p, d) {
  const a = p && typeof p === 'object' ? p : {}, b = d && typeof d === 'object' ? d : {};
  return Array.from(new Set(Object.keys(a).concat(Object.keys(b))))
    .filter(k => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

function _admRegValore(v, prof) {
  if (v == null || v === '') return '<span class="adm-muto">—</span>';
  if (typeof v === 'boolean') return v ? 'sì' : 'no';
  if (typeof v !== 'object') return esc(String(v));
  if (Array.isArray(v)) {
    if (!v.length) return '<span class="adm-muto">nessuno</span>';
    if (v.every(x => x == null || typeof x !== 'object')) return esc(v.join(', '));
    if (prof < 2 && v.every(x => x && typeof x === 'object' && !Array.isArray(x))) {
      const col = Array.from(new Set(v.flatMap(x => Object.keys(x)))).slice(0, 12);
      const mostra = v.slice(0, 100);
      return '<table class="adm-mini"><thead><tr>' + col.map(c => '<th>' + esc(c) + '</th>').join('') + '</tr></thead><tbody>' +
        mostra.map(x => '<tr>' + col.map(c => '<td>' + _admRegCella(x[c]) + '</td>').join('') + '</tr>').join('') + '</tbody></table>' +
        (v.length > mostra.length ? '<div class="adm-nota">… e altri ' + (v.length - mostra.length) + '</div>' : '');
    }
    return '<pre>' + esc(JSON.stringify(v, null, 2)) + '</pre>';
  }
  if (prof >= 2) return '<pre>' + esc(JSON.stringify(v, null, 2)) + '</pre>';
  return '<dl class="adm-kv">' + Object.keys(v).map(k => '<dt>' + esc(k) + '</dt><dd>' + _admRegValore(v[k], prof + 1) + '</dd>').join('') + '</dl>';
}

function _admRegCella(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'object') {
    if (Array.isArray(v) && v.every(x => x == null || typeof x !== 'object')) return esc(v.join(', '));
    const s = JSON.stringify(v);
    return esc(s.length > 120 ? s.slice(0, 117) + '…' : s);
  }
  return esc(String(v));
}

function admRegDettagliHtml(det) {
  if (det == null || (typeof det === 'object' && !Object.keys(det).length)) return '<div class="adm-muto">Nessun dettaglio.</div>';
  if (typeof det !== 'object') return esc(String(det));
  let html = '';
  if ('prima' in det && 'dopo' in det && det.prima && det.dopo && typeof det.prima === 'object' && typeof det.dopo === 'object' &&
      !Array.isArray(det.prima) && !Array.isArray(det.dopo)) {
    const p = det.prima, d = det.dopo;
    const diversi = new Set(_admRegDiff(p, d));
    const chiavi = Array.from(new Set(Object.keys(p).concat(Object.keys(d))));
    html += '<table class="adm-mini" style="margin-bottom:10px;"><thead><tr><th>Campo</th><th>Prima</th><th>Dopo</th></tr></thead><tbody>' +
      chiavi.map(k => {
        const c = diversi.has(k) ? ' class="diverso"' : '';
        return '<tr><td><b>' + esc(k) + '</b></td><td' + c + '>' + _admRegCella(p[k]) + '</td><td' + c + '>' + _admRegCella(d[k]) + '</td></tr>';
      }).join('') + '</tbody></table>';
    const resto = Object.keys(det).filter(k => k !== 'prima' && k !== 'dopo');
    if (resto.length) html += '<dl class="adm-kv">' + resto.map(k => '<dt>' + esc(k) + '</dt><dd>' + _admRegValore(det[k], 1) + '</dd>').join('') + '</dl>';
    return html;
  }
  return _admRegValore(det, 0);
}

/* ---------- Export ---------- */
ADM_AZIONI['reg-excel'] = () => {
  if (typeof XLSX === 'undefined') { showAlertModal('Libreria Excel non disponibile.'); return; }
  if (!_admReg.righe.length) { showAlertModal('Nessuna riga da esportare con questi filtri.'); return; }
  const righe = _admReg.righe.map(r => ({
    'Data/ora': new Date(r.created_at).toLocaleString('it-IT'),
    'Utente': r.user_email || '',
    'Azione': r.action || '',
    'Dettagli': r.details ? JSON.stringify(r.details) : '',
  }));
  const ws = XLSX.utils.json_to_sheet(righe);
  ws['!cols'] = [{ wch: 19 }, { wch: 32 }, { wch: 40 }, { wch: 100 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Registro');
  XLSX.writeFile(wb, 'registro_attivita_' + new Date().toISOString().slice(0, 10) + '.xlsx');
};
