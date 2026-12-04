/* ===== Scorciatoie da tastiera di Controllo Produzione e Griglia (v18.373.0 / v18.374.0) =====
   Attive solo quando la vista è visibile, nessun modal è aperto e il focus non è in un campo
   di testo. Ogni scorciatoia si limita a cliccare il pulsante che esiste già (stessi
   permessi, stesse conferme, stessa chiave «🧩 Funzioni»): se il pulsante è nascosto o
   disabilitato non succede nulla. Tasti scelti raggiungibili sulla tastiera italiana senza
   AltGr. Una nuova vista = una voce in CP_SC_VISTE (id della vista, id della ricerca, elenco). */

const CP_SC_COMUNI = [
  { tasto: ',', desc: 'Settimana precedente', btn: 'pw-prev' },
  { tasto: '.', desc: 'Settimana successiva', btn: 'pw-next' },
  { tasto: 'O', desc: 'Torna alla settimana corrente', btn: 'pw-today' }
];

const CP_SC_VISTE = [
  {
    nome: 'Controllo Produzione', vista: 'pw-view-controllo', ricerca: 'cp-search-op',
    voci: [
      { tasto: 'R', desc: 'Cerca operatore o cantiere (anche «/»)', cerca: true },
      ...CP_SC_COMUNI,
      { tasto: 'A', desc: 'Controllo anomalie', btn: 'cpa-toggle' },
      { tasto: 'T', desc: 'Timeline worklog', btn: 'cptl-toggle' },
      { tasto: 'M', desc: 'Storico meteo', btn: 'ms-btn' },
      { tasto: 'F', desc: 'Worklog fornitori', btn: 'cpfw-toggle' },
      { tasto: 'C', desc: 'Chiusura settimana', btn: 'cp-chs-btn' },
      { tasto: 'E', desc: 'Collassa / espandi tutto', btn: 'cp-collapse-all' },
      { tasto: 'Maiusc+S', desc: 'Sincronizza da Jira (chiede conferma)', btn: 'cp-sync-jira' }
    ]
  },
  {
    nome: 'Griglia settimanale', vista: 'pw-view-griglia', ricerca: 'pw-search-op',
    voci: [
      { tasto: 'R', desc: 'Cerca operatore o cantiere (anche «/»)', cerca: true },
      ...CP_SC_COMUNI,
      { tasto: 'W', desc: 'Meteo settimana', btn: 'pw-weather-week-btn' },
      { tasto: 'N', desc: 'Note / Variazioni', btn: 'pw-nv-btn' },
      { tasto: 'S', desc: 'Ricerca squadre', btn: 'pw-rs-btn' },
      { tasto: 'J', desc: 'Controllo sottotask Jira', btn: 'pw-jchk-btn' },
      { tasto: 'C', desc: 'Chiusura settimana', btn: 'pw-chs-btn' },
      { tasto: 'Ctrl+Z / Ctrl+Y', desc: 'Indietro / Avanti (già presenti)', solo_elenco: true }
    ]
  }
];

function cpScVistaAttiva() {
  for (const v of CP_SC_VISTE) {
    const el = document.getElementById(v.vista);
    if (el && el.offsetParent !== null && !el.classList.contains('hidden')) return v;
  }
  return null;
}

function cpScFocusCerca(v) {
  const i = document.getElementById(v.ricerca);
  if (i && i.offsetParent !== null) { i.focus(); i.select(); }
}

function cpScAiuto(v) {
  const righe = v.voci.map(s => s.tasto.padEnd(9, ' ') + s.desc);
  righe.push('?'.padEnd(9, ' ') + 'Mostra questo elenco');
  showAlertModal('Scorciatoie — ' + v.nome + '\n\n' + righe.join('\n') +
    '\n\nFunzionano fuori dai campi di testo. Esc nella ricerca la svuota.');
}

// Voce della vista per l'evento, o null (o 'aiuto'). Le lettere vanno senza Maiusc (tranne
// «Maiusc+S»); la punteggiatura si riconosce dal carattere prodotto, qualunque sia il layout
// (su quello italiano «?» e «/» richiedono Maiusc).
function cpScTrova(e, v) {
  const k = e.key;
  if (!k || k.length !== 1) return null;
  if (k === '?') return 'aiuto';
  if (k === '/') return v.voci.find(s => s.cerca) || null;
  const lettera = /[a-z]/i.test(k);
  const K = k.toUpperCase();
  for (const s of v.voci) {
    if (s.solo_elenco) continue;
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
  if (e.key === 'Escape' && t && CP_SC_VISTE.some(v => v.ricerca === t.id)) {
    if (t.value) { t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true })); }
    t.blur();
    return;
  }
  if (inCampo) return;
  const v = cpScVistaAttiva();
  if (!v) return;
  if (typeof undoModalAperto === 'function' && undoModalAperto()) return;
  const voce = cpScTrova(e, v);
  if (!voce) return;
  if (voce === 'aiuto') { e.preventDefault(); cpScAiuto(v); return; }
  if (voce.cerca) { e.preventDefault(); cpScFocusCerca(v); return; }
  const b = document.getElementById(voce.btn);
  if (!b || b.offsetParent === null || b.disabled) return;
  e.preventDefault();
  b.click();
});
