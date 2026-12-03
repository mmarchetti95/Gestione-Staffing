/* ===== Festivi nazionali nella vista Ferie ===== */
// I festivi del calendario italiano compaiono di default come assenza di tipo 'festivo' in
// pwFerie (colore proprio, nome della festa in testata). pwFerieTipo('festivo') = 'ferie',
// quindi ogni lettore giornaliero (Griglia, Auto-pianifica, Ricerca squadre, Logistica,
// Controllo Produzione) tratta il giorno come non lavorato senza altre modifiche. I lettori
// "di settimana" (badge Ferie in Griglia, Doppia week, mail, banner statistiche) lo saltano:
// il festivo vale per tutti e non è una ferie della persona.
// Chi lavora nel festivo: si toglie la spunta → il valore diventa false e non viene più
// rimesso (si aggiunge 'festivo' solo dove la cella non ha mai avuto un valore). Non si
// aggiunge nemmeno a chi in Griglia ha già un cantiere quel giorno.
// Le aggiunte sono solo in memoria (deterministiche, ogni client le calcola uguali) e
// finiscono su Supabase col primo salvataggio Ferie di chiunque.
const PW_FESTIVO = 'festivo';
const PW_FESTIVI_SETTIMANE = 60; // dalla settimana corrente in avanti

function pwFerieIsFestivo(v) { return v === PW_FESTIVO; }

// Domenica di Pasqua (algoritmo di Meeus/Jones/Butcher, calendario gregoriano).
function pwPasqua(anno) {
  const a = anno % 19, b = Math.floor(anno / 100), c = anno % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mese = Math.floor((h + l - 7 * m + 114) / 31), giorno = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(anno, mese - 1, giorno));
}

const _pwFestiviCache = {};
// { 'AAAA-MM-GG': nome } dei festivi nazionali dell'anno.
function pwFestiviAnno(anno) {
  if (_pwFestiviCache[anno]) return _pwFestiviCache[anno];
  const out = {};
  const fissa = (m, g, nome) => { out[anno + '-' + String(m).padStart(2, '0') + '-' + String(g).padStart(2, '0')] = nome; };
  fissa(1, 1, 'Capodanno');
  fissa(1, 6, 'Epifania');
  const pasquetta = pwPasqua(anno);
  pasquetta.setUTCDate(pasquetta.getUTCDate() + 1);
  out[pasquetta.toISOString().slice(0, 10)] = 'Pasquetta';
  fissa(4, 25, 'Festa della Liberazione');
  fissa(5, 1, 'Festa dei Lavoratori');
  fissa(6, 2, 'Festa della Repubblica');
  fissa(8, 15, 'Ferragosto (Assunzione)');
  // San Francesco d'Assisi: di nuovo festa nazionale dal 2026 (legge approvata il 1/10/2025)
  if (anno >= 2026) fissa(10, 4, 'San Francesco');
  fissa(11, 1, 'Ognissanti');
  fissa(12, 8, 'Immacolata Concezione');
  fissa(12, 25, 'Natale');
  fissa(12, 26, 'Santo Stefano');
  _pwFestiviCache[anno] = out;
  return out;
}

// Nome del festivo del giorno g (0 = lunedì … 5 = sabato) della settimana ISO, o null.
function pwFestivoDi(anno, week, g) {
  const d = isoWeekToMonday(anno, week);
  d.setUTCDate(d.getUTCDate() + g);
  return pwFestiviAnno(d.getUTCFullYear())[d.toISOString().slice(0, 10)] || null;
}

// [{ g, nome }] dei festivi della settimana (lun-sab).
function pwFestiviSettimana(anno, week) {
  const out = [];
  for (let g = 0; g < 6; g++) { const nome = pwFestivoDi(anno, week, g); if (nome) out.push({ g, nome }); }
  return out;
}

// True se l'operatore ha almeno un cantiere in Griglia quel giorno (= è pianificato per lavorare).
function _pwFestivoPianificato(anno, week, nome, g) {
  const wk = (pwData[anno] && pwData[anno][week]) || [];
  return Array.isArray(wk) && wk.some(bc => (bc.squadre || []).some(sq => (sq.operatori || []).some(op =>
    (op.nome || '').trim() === nome && pwCellCantieri((op.giorni || {})[g]).length)));
}

// Settimana ≥ quella corrente? I festivi si mettono solo da qui in avanti: il passato resta com'è.
function _pwFestivoDaApplicare(anno, week) {
  const oggi = isoWeekYear(new Date());
  return anno > oggi.year || (anno === oggi.year && week >= oggi.week);
}

// Mette 'festivo' sui giorni festivi della settimana dove la cella non ha mai avuto un valore.
function pwFestiviApplicaSettimana(anno, week) {
  if (!_pwFestivoDaApplicare(anno, week)) return false;
  const festivi = pwFestiviSettimana(anno, week);
  if (!festivi.length) return false;
  const nomi = new Set(getOperatoriAttiviSettimana(anno, week).map(o => o.nome_esteso || o.nome).filter(Boolean));
  if (typeof pwFerieDipendentiFornitori === 'function') pwFerieDipendentiFornitori().forEach(o => nomi.add(o.nome));
  let cambiato = false;
  nomi.forEach(nome => {
    festivi.forEach(({ g }) => {
      const row = pwFerie[anno] && pwFerie[anno][week] && pwFerie[anno][week][nome];
      if (row && Object.prototype.hasOwnProperty.call(row, g)) return; // già deciso (anche "lavora" = false)
      if (_pwFestivoPianificato(anno, week, nome, g)) return;
      if (!pwFerie[anno]) pwFerie[anno] = {};
      if (!pwFerie[anno][week]) pwFerie[anno][week] = {};
      if (!pwFerie[anno][week][nome]) pwFerie[anno][week][nome] = {};
      pwFerie[anno][week][nome][g] = PW_FESTIVO;
      cambiato = true;
    });
  });
  return cambiato;
}

// Tutte le settimane dalla corrente per PW_FESTIVI_SETTIMANE. Chiamata da pwLoad e sbPull
// prima di pwUndoRebase, così le aggiunte non diventano un passo di Indietro.
function pwFestiviApplica() {
  if (typeof pwFerie !== 'object' || !pwFerie) return;
  const oggi = isoWeekYear(new Date());
  for (let i = 0; i < PW_FESTIVI_SETTIMANE; i++) {
    const w = pwWeekAdd(oggi.year, oggi.week, i);
    pwFestiviApplicaSettimana(w.anno, w.week);
  }
}
