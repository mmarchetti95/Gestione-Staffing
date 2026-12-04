/* ===== Scorciatoie da tastiera di Controllo Produzione (v18.373.0) =====
   Attive solo quando la vista Controllo Produzione è visibile, nessun modal è aperto e il
   focus non è in un campo di testo. Ogni scorciatoia si limita a cliccare il pulsante che
   esiste già (stessi permessi, stesse conferme, stessa chiave «🧩 Funzioni»): se il pulsante è
   nascosto o disabilitato non succede nulla. Tasti scelti raggiungibili sulla tastiera
   italiana senza AltGr. */

const CP_SCORCIATOIE = [
  { tasto: 'R', desc: 'Cerca operatore o cantiere (anche «/»)', fn: () => cpScFocusCerca() },
  { tasto: ',', desc: 'Settimana precedente', btn: 'pw-prev' },
  { tasto: '.', desc: 'Settimana successiva', btn: 'pw-next' },
  { tasto: 'O', desc: 'Torna alla settimana corrente', btn: 'pw-today' },
  { tasto: 'A', desc: 'Controllo anomalie', btn: 'cpa-toggle' },
  { tasto: 'T', desc: 'Timeline worklog', btn: 'cptl-toggle' },
  { tasto: 'M', desc: 'Storico meteo', btn: 'ms-btn' },
  { tasto: 'F', desc: 'Worklog fornitori', btn: 'cpfw-toggle' },
  { tasto: 'C', desc: 'Chiusura settimana', btn: 'cp-chs-btn' },
  { tasto: 'E', desc: 'Collassa / espandi tutto', btn: 'cp-collapse-all' },
  { tasto: 'Maiusc+S', desc: 'Sincronizza da Jira (chiede conferma)', btn: 'cp-sync-jira' },
  { tasto: '?', desc: 'Mostra questo elenco', fn: () => cpScAiuto() }
];

function cpScVisibile() {
  const v = document.getElementById('pw-view-controllo');
  return !!(v && v.offsetParent !== null && !v.classList.contains('hidden'));
}

function cpScFocusCerca() {
  const i = document.getElementById('cp-search-op');
  if (i && i.offsetParent !== null) { i.focus(); i.select(); }
}

function cpScAiuto() {
  const righe = CP_SCORCIATOIE.map(s => s.tasto.padEnd(9, ' ') + s.desc);
  showAlertModal('Scorciatoie di Controllo Produzione\n\n' + righe.join('\n') +
    '\n\nFunzionano fuori dai campi di testo. Esc nella ricerca la svuota.');
}

// Voce di CP_SCORCIATOIE per l'evento, o null. Le lettere vanno senza Maiusc (tranne la
// voce «Maiusc+S»); la punteggiatura si riconosce dal carattere prodotto, qualunque sia il
// layout (su quello italiano «?» e «/» richiedono Maiusc).
function cpScTrova(e) {
  const k = e.key;
  if (!k || k.length !== 1) return null;
  if (k === '/') return CP_SCORCIATOIE[0];
  const lettera = /[a-z]/i.test(k);
  const K = k.toUpperCase();
  for (const s of CP_SCORCIATOIE) {
    if (s.tasto === 'Maiusc+S') { if (e.shiftKey && K === 'S') return s; continue; }
    if (lettera) { if (!e.shiftKey && K === s.tasto) return s; }
    else if (k === s.tasto) return s;
  }
  return null;
}

document.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  const inCampo = !!(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)));
  if (e.key === 'Escape' && t && t.id === 'cp-search-op') {
    if (t.value) { t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true })); }
    t.blur();
    return;
  }
  if (inCampo || !cpScVisibile()) return;
  if (typeof undoModalAperto === 'function' && undoModalAperto()) return;
  const voce = cpScTrova(e);
  if (!voce) return;
  if (voce.btn) {
    const b = document.getElementById(voce.btn);
    if (!b || b.offsetParent === null || b.disabled) return;
    e.preventDefault();
    b.click();
  } else {
    e.preventDefault();
    voce.fn();
  }
});
