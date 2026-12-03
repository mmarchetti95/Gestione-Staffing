/* ==================== LOGISTICA: PARCO AUTO ====================
   Mezzi delle squadre dentro la schermata «🏨 Logistica» (prefisso lgMz* per le
   assegnazioni, lgPa* per la finestra del parco), dal v18.370.0.
   - Tabelle Supabase lg_mezzo (anagrafica) e lg_mezzo_settimana (un mezzo assegnato a una
     squadra per una settimana ISO, unica su anno+week+mezzo_id: un mezzo sta con una sola
     squadra alla volta, una squadra può averne più d'uno). Migrazione
     20261203_parco_auto.sql. Stessi permessi degli alloggi (lgPuoScrivere / lg_puo_scrivere).
   - La squadra è identificata da commessa + nome squadra della Griglia di quella settimana
     (come i pernotti, è una fotografia): se il pianificatore rinomina o scioglie la squadra,
     l'assegnazione finisce fra le «non più in Griglia» in fondo alla pagina.
   - Avvisi sulla squadra: in trasferta (almeno una notte con alloggio che serve o assegnato)
     senza mezzo; posti insufficienti; mezzo in officina / fuori servizio; scadenze
     (assicurazione, bollo, revisione, tagliando, fine noleggio) entro la domenica della
     settimana; tagliando a meno di LG_MZ_TAGLIANDO_KM_PREAVVISO km; gomme invernali
     indicate «no» fra il 15/11 e il 15/4; autisti non più nella squadra.
   - Proposte (mai assegnate da sole): i mezzi che la settimana prima avevano squadre con
     persone in comune con questa, letti da pwData della settimana prima.
   - «Chi guidava?» per una multa: targa + data → squadra, autisti e persone/cantieri di quel
     giorno. Le assegnazioni sono per settimana: è un indizio da confermare con la squadra.
   - Import da Excel: intestazioni riconosciute per nome (LG_MZ_COLONNE + LG_MZ_ALIAS),
     anteprima, poi nuovi mezzi inseriti e quelli con la stessa targa aggiornati solo nelle
     celle piene (una cella vuota non cancella un dato già presente).
   - Se le tabelle non esistono ancora (migrazione non applicata) la parte mezzi si spegne
     (_lgMz.mancante) senza toccare gli alloggi.
   Finestre: assegnazione #lg-mz-modal (z-index 99960), parco #lg-pa-modal (99965, sopra
   l'assegnazione da cui si può aprire con «＋ Nuovo mezzo»). */

const LG_T_MEZZO = 'lg_mezzo';
const LG_T_MEZZO_SETT = 'lg_mezzo_settimana';
const LG_MZ_TIPI = { auto: '🚗 Auto', furgone: '🚐 Furgone', fuoristrada: '🚙 Fuoristrada', altro: '🚘 Altro' };
const LG_MZ_STATI = { disponibile: '✅ Disponibile', officina: '🔧 In officina', fuori_servizio: '⛔ Fuori servizio' };
const LG_MZ_PROPRIETA = { proprieta: 'Di proprietà', noleggio: 'Noleggio', leasing: 'Leasing' };
const LG_MZ_SCADENZE = [
  ['scad_assicurazione', 'Assicurazione'], ['scad_bollo', 'Bollo'], ['scad_revisione', 'Revisione'],
  ['tagliando_data', 'Tagliando'], ['contratto_fine', 'Fine noleggio'],
];
const LG_MZ_PREAVVISO_GG = 30;            // scadenze mostrate nel parco: entro tanti giorni
const LG_MZ_SCADENZE_TAB_GG = 60;         // scheda «Scadenze»: entro tanti giorni
const LG_MZ_TAGLIANDO_KM_PREAVVISO = 1000;
const LG_MZ_MSG_MANCANTE = 'Il parco auto non è ancora installato sul database (tabelle lg_mezzo / lg_mezzo_settimana): va applicata la migrazione 20261203_parco_auto.sql.';

/* Colonne dell'Excel (modello, export e import): [campo, intestazione, tipo valore] */
const LG_MZ_COLONNE = [
  ['targa', 'Targa', 'testo'],
  ['marca_modello', 'Marca e modello', 'testo'],
  ['tipo', 'Tipo', 'tipo'],
  ['posti', 'Posti', 'int'],
  ['alimentazione', 'Alimentazione', 'testo'],
  ['proprieta', 'Proprietà', 'proprieta'],
  ['fornitore', 'Noleggiatore', 'testo'],
  ['contratto_fine', 'Fine noleggio', 'data'],
  ['km_contratto', 'Km contratto', 'int'],
  ['carta_carburante', 'Carta carburante', 'testo'],
  ['telepass', 'Telepass', 'testo'],
  ['dotazioni', 'Dotazioni', 'testo'],
  ['sede', 'Sede', 'testo'],
  ['stato', 'Stato', 'stato'],
  ['scad_assicurazione', 'Scadenza assicurazione', 'data'],
  ['scad_bollo', 'Scadenza bollo', 'data'],
  ['scad_revisione', 'Scadenza revisione', 'data'],
  ['tagliando_data', 'Prossimo tagliando (data)', 'data'],
  ['tagliando_km', 'Prossimo tagliando (km)', 'int'],
  ['km_attuali', 'Km attuali', 'int'],
  ['gomme_invernali', 'Gomme invernali', 'bool'],
  ['note', 'Note', 'testo'],
];
/* Altri nomi di colonna riconosciuti (già normalizzati: minuscole, senza accenti né simboli) */
const LG_MZ_ALIAS = {
  targa: ['targa veicolo', 'targa auto', 'targa mezzo', 'plate'],
  marca_modello: ['modello', 'marca modello', 'marca', 'veicolo', 'mezzo', 'automezzo', 'descrizione'],
  tipo: ['tipologia', 'categoria', 'tipo mezzo', 'tipo veicolo'],
  posti: ['n posti', 'numero posti', 'posti a sedere', 'n posti a sedere'],
  alimentazione: ['carburante'],
  proprieta: ['contratto', 'tipo contratto', 'possesso', 'tipo possesso'],
  fornitore: ['fornitore', 'societa di noleggio', 'societa noleggio', 'noleggio', 'locatore'],
  contratto_fine: ['scadenza noleggio', 'scadenza contratto', 'fine contratto', 'data fine noleggio', 'scadenza leasing'],
  km_contratto: ['km inclusi', 'km noleggio', 'percorrenza contratto', 'km previsti'],
  carta_carburante: ['fuel card', 'carta', 'carta carburante n'],
  telepass: ['telepass n'],
  dotazioni: ['attrezzatura', 'allestimento', 'dotazione'],
  sede: ['deposito', 'ubicazione', 'parcheggio', 'sede mezzo'],
  stato: ['stato mezzo'],
  scad_assicurazione: ['assicurazione', 'rca', 'scadenza rca'],
  scad_bollo: ['bollo'],
  scad_revisione: ['revisione'],
  tagliando_data: ['tagliando', 'data tagliando', 'scadenza tagliando', 'prossimo tagliando'],
  tagliando_km: ['km tagliando', 'tagliando km'],
  km_attuali: ['km', 'chilometri', 'contachilometri', 'km percorsi', 'km attuali'],
  gomme_invernali: ['pneumatici invernali', 'invernali', 'gomme', 'gomme termiche'],
  note: ['annotazioni', 'osservazioni'],
};

const _lgMz = {
  mezzi: null,         // null = non ancora letti
  sett: {},            // 'anno|week' -> righe lg_mezzo_settimana
  inflight: {},
  mancante: false,     // tabelle non installate: parte mezzi spenta
  errore: '',
};
let _lgMzA = null;     // finestra «Mezzo della squadra»
let _lgPa = null;      // finestra «Parco auto»

/* ----- Utilità ----- */

function _lgMzTabellaMancante(e) {
  const c = e && e.code;
  return c === '42P01' || c === 'PGRST205' || /does not exist|could not find the table/i.test(String((e && e.message) || ''));
}
function lgMezzo(id) { return (_lgMz.mezzi || []).find(m => m.id === id) || null; }
function _lgMzTarga(s) { return String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9]/g, ''); }
function _lgMzOggi() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function _lgMzData(iso) { return iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : ''; }
function _lgMzGiorni(iso, rif) { return Math.round((Date.parse(iso + 'T00:00:00Z') - Date.parse(rif + 'T00:00:00Z')) / 86400000); }
function _lgMzInverno(iso) { const md = iso.slice(5); return md >= '11-15' || md <= '04-15'; }
function _lgMzErr(e) { return (e && e.message) || String(e); }
/* '' → null, numero valido → intero, altrimenti undefined. «125.000» = 125000 (punto delle migliaia). */
function _lgMzInt(v) {
  if (v == null) return null;
  if (typeof v === 'number') return isFinite(v) ? Math.round(v) : undefined;
  const t = String(v).trim().replace(/\s|km/gi, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  return isFinite(n) ? Math.round(n) : undefined;
}
function _lgMzSettPrima(anno, week) {
  let a = anno, w = week - 1;
  if (w < 1) { a--; w = weeksInYear(a); }
  return { anno: a, week: w };
}
function _lgMzRigheSett(anno, week) {
  return _lgMz.sett[_lgKey(anno == null ? _lg.anno : anno, week == null ? _lg.week : week)] || null;
}
function _lgMzDiSquadra(commessa, squadra, righe) {
  return (righe || []).filter(r => r.commessa === commessa && r.squadra === squadra);
}
function _lgMzPosti(n) { return n ? n + (n === 1 ? ' posto' : ' posti') : ''; }
function _lgMzNome(m) { return m ? m.targa + (m.marca_modello ? ' · ' + m.marca_modello : '') : '?'; }

/* Squadre di una settimana qualsiasi da pwData: 'commessa|squadra' -> [nomi]. Stesse regole
   di lgModello (nome mancante = «Squadra N», commessa mancante = «(senza commessa)»). */
function _lgMzSquadreSettimana(anno, week) {
  const out = {};
  const sett = pwData[anno] && pwData[anno][week];
  (Array.isArray(sett) ? sett : []).forEach(bc => {
    if (!bc) return;
    const comm = bc.commessa || '(senza commessa)';
    (bc.squadre || []).forEach((sq, si) => {
      const nome = (sq && sq.nome) || ('Squadra ' + (si + 1));
      const ops = ((sq && sq.operatori) || []).filter(op => op && String(op.nome || '').trim());
      if (ops.length) out[comm + '|' + nome] = ops;
    });
  });
  return out;
}

/* ----- Lettura ----- */

async function lgMzCaricaMezzi(forza) {
  if (_lgMz.mezzi && !forza) return _lgMz.mezzi;
  if (_lgMz.mancante || !_sbClient || !_sbUser) return _lgMz.mezzi || [];
  const { data, error } = await _sbClient.from(LG_T_MEZZO).select('*').order('targa');
  if (error) {
    if (_lgMzTabellaMancante(error)) { _lgMz.mancante = true; _lgMz.mezzi = []; return []; }
    throw error;
  }
  _lgMz.mezzi = data || [];
  return _lgMz.mezzi;
}

async function lgMzCaricaSettimana(anno, week, forza) {
  const k = _lgKey(anno, week);
  if (!forza && _lgMz.sett[k]) return _lgMz.sett[k];
  if (_lgMz.inflight[k]) return _lgMz.inflight[k];
  if (_lgMz.mancante || !_sbClient || !_sbUser) return [];
  _lgMz.inflight[k] = (async () => {
    try {
      const { data, error } = await _sbClient.from(LG_T_MEZZO_SETT).select('*').eq('anno', anno).eq('week', week);
      if (error) {
        if (_lgMzTabellaMancante(error)) { _lgMz.mancante = true; return []; }
        throw error;
      }
      _lgMz.sett[k] = data || [];
      return _lgMz.sett[k];
    } finally {
      delete _lgMz.inflight[k];
    }
  })();
  return _lgMz.inflight[k];
}

/* Da lgRicarica: mezzi + assegnazioni della settimana e di quella prima (per le proposte).
   Non lancia mai: un errore qui non deve far sparire gli alloggi. */
async function lgMzRicarica(forza) {
  _lgMz.errore = '';
  try {
    await lgMzCaricaMezzi(forza);
    const p = _lgMzSettPrima(_lg.anno, _lg.week);
    await Promise.all([lgMzCaricaSettimana(_lg.anno, _lg.week, forza), lgMzCaricaSettimana(p.anno, p.week, forza)]);
  } catch (e) {
    _lgMz.errore = _lgMzErr(e);
  }
}
function lgMzInvalida(tabella) {
  if (tabella === LG_T_MEZZO) _lgMz.mezzi = null;
  _lgMz.sett = {};
}
function lgMzReset() {
  _lgMz.mezzi = null; _lgMz.sett = {}; _lgMz.mancante = false; _lgMz.errore = '';
}

/* ----- Analisi ----- */

/* Scadenze di un mezzo rispetto a `rif` (default oggi) entro `preavviso` giorni (scadute comprese). */
function lgMzScadenze(m, rif, preavviso) {
  rif = rif || _lgMzOggi();
  if (preavviso == null) preavviso = LG_MZ_PREAVVISO_GG;
  const out = [];
  LG_MZ_SCADENZE.forEach(([c, label]) => {
    if (!m[c]) return;
    const gg = _lgMzGiorni(m[c], rif);
    if (gg <= preavviso) out.push({ campo: c, label, data: m[c], gg, livello: gg < 0 ? 'ko' : 'warn' });
  });
  if (m.tagliando_km != null && m.km_attuali != null) {
    const resto = m.tagliando_km - m.km_attuali;
    if (resto <= LG_MZ_TAGLIANDO_KM_PREAVVISO) out.push({ campo: 'tagliando_km', label: 'Tagliando', km: resto, gg: resto <= 0 ? -1 : 0, livello: resto <= 0 ? 'ko' : 'warn' });
  }
  return out.sort((a, b) => a.gg - b.gg);
}
function lgMzScadTesto(s) {
  if (s.km != null) return s.label + (s.km <= 0 ? ': superato di ' + (-s.km) + ' km' : ': mancano ' + s.km + ' km');
  return s.label + ': ' + _lgMzData(s.data) + (s.gg < 0 ? ' (scaduta)' : s.gg === 0 ? ' (oggi)' : ' (fra ' + s.gg + ' gg)');
}
function _lgMzScadBadge(s) {
  return '<span class="lg-mz-sc ' + s.livello + '">' + esc(lgMzScadTesto(s)) + '</span>';
}

/* Scadenze che cadono entro la domenica della settimana mostrata in Logistica. I giorni si
   contano da oggi se la settimana è quella in corso (dal lunedì «fra 5 gg» diceva un giorno
   che era già domani), altrimenti dal lunedì. */
function _lgMzScadSettimana(m) {
  const lun = _lgDataNotte(0), dom = _lgDataNotte(6), oggi = _lgMzOggi();
  const rif = oggi > lun && oggi <= dom ? oggi : lun;
  return lgMzScadenze(m, rif, _lgMzGiorni(dom, rif));
}

/* Avvisi di un mezzo per la settimana della Logistica (scadenze entro la domenica). */
function _lgMzAvvisiMezzo(m) {
  const out = [];
  if (!m) return out;
  if (m.stato === 'officina') out.push('in officina');
  else if (m.stato === 'fuori_servizio') out.push('fuori servizio');
  _lgMzScadSettimana(m).forEach(s => out.push(lgMzScadTesto(s)));
  if (m.gomme_invernali === false && (_lgMzInverno(_lgDataNotte(0)) || _lgMzInverno(_lgDataNotte(5)))) out.push('senza gomme invernali (periodo 15/11–15/4)');
  return out;
}

function _lgMzTrasferta(s, mod, idx, notti) {
  return s.membri.some(m => {
    const p = mod.persone[m.nome];
    return notti.some(n => { const an = lgAnalisi(p, n, idx); return an.serve || an.pern; });
  });
}

/* { ass: [{ r, m, avvisi }], avvisi: [testo], senza } per una squadra della settimana mostrata.
   null quando la parte mezzi è spenta o non ancora letta. */
function lgMzAnalisiSquadra(s, trasferta) {
  if (_lgMz.mancante || !_lgMz.mezzi) return null;
  const righe = _lgMzRigheSett();
  if (!righe) return null;
  const membri = new Set(s.membri.map(m => m.nome));
  const ass = _lgMzDiSquadra(s.commessa, s.nome, righe).map(r => {
    const m = lgMezzo(r.mezzo_id);
    const avvisi = _lgMzAvvisiMezzo(m);
    const fuori = (r.autisti || []).filter(a => !membri.has(a));
    if (fuori.length) avvisi.push('autista non più nella squadra: ' + fuori.join(', '));
    return { r, m, avvisi };
  });
  const avvisi = [];
  ass.forEach(a => a.avvisi.forEach(t => avvisi.push((a.m ? a.m.targa : '?') + ': ' + t)));
  if (ass.length && ass.every(a => a.m && a.m.posti)) {
    const posti = ass.reduce((t, a) => t + a.m.posti, 0);
    if (posti < s.membri.length) avvisi.push('posti insufficienti: ' + posti + ' per ' + s.membri.length + ' persone');
  }
  return { ass, avvisi, senza: !ass.length && !!trasferta };
}

/* Riga «🚗» sotto il nome della squadra in Logistica. */
function lgMzSquadraHtml(ci, si, an, puo) {
  if (!an) return '';
  let h = '<div class="lg-mz lg-mz-ui">';
  an.ass.forEach(a => {
    const m = a.m;
    const tit = [
      _lgMzNome(m),
      m ? [LG_MZ_TIPI[m.tipo], _lgMzPosti(m.posti)].filter(Boolean).join(' · ') : '',
      (a.r.autisti || []).length ? 'Autisti: ' + a.r.autisti.join(', ') : 'Autisti non indicati',
      a.r.km_inizio != null || a.r.km_fine != null ? 'Km: ' + (a.r.km_inizio != null ? a.r.km_inizio : '?') + ' → ' + (a.r.km_fine != null ? a.r.km_fine : '?') : '',
      a.r.note ? 'Note: ' + a.r.note : '',
    ].concat(a.avvisi.map(t => '⚠ ' + t)).filter(Boolean).join('\n');
    h += '<button class="lg-mz-chip' + (a.avvisi.length ? ' avv' : '') + '"' +
      (puo ? ' data-lg-mz="' + ci + '|' + si + '|' + a.r.mezzo_id + '"' : ' disabled') +
      ' data-help-key="lg-mz-chip" title="' + esc(tit) + '">' + (a.avvisi.length ? '⚠ ' : '') + '🚗 ' + esc(m ? m.targa : '?') +
      (m && m.marca_modello ? ' <span>' + esc(m.marca_modello) + '</span>' : '') + '</button>';
  });
  if (an.senza) h += '<span class="lg-mz-senza" title="La squadra è in trasferta (ha notti fuori casa) ma non ha un mezzo assegnato">🚗 senza mezzo</span>';
  if (puo) h += '<button class="lg-mz-add" data-lg-mz="' + ci + '|' + si + '|0" data-help-key="lg-mz-assegna">' + (an.ass.length ? '＋ mezzo' : '🚗 Assegna mezzo') + '</button>';
  h += '</div>';
  const altri = an.avvisi.filter(t => t.indexOf('posti insufficienti') === 0);
  if (altri.length) h += '<div class="lg-mz-avv lg-mz-ui">⚠ ' + esc(altri.join(' · ')) + '</div>';
  return h;
}

/* Pillole del riepilogo in alto (tutte le squadre della settimana, senza filtri). */
function lgMzRiepilogoHtml(mod, idx, notti) {
  if (_lgMz.mancante || !_lgMz.mezzi || !_lgMzRigheSett()) return '';
  let assegnati = 0, senza = 0, conAvvisi = 0;
  mod.comm.forEach(b => b.squadre.forEach(s => {
    const an = lgMzAnalisiSquadra(s, _lgMzTrasferta(s, mod, idx, notti));
    if (!an) return;
    assegnati += an.ass.length;
    if (an.senza) senza++;
    if (an.avvisi.length) conAvvisi++;
  }));
  const pill = (cls, testo, tit) => '<span class="lg-pill lg-mz-ui ' + cls + '" title="' + esc(tit) + '">' + testo + '</span>';
  return pill('', '🚗 ' + assegnati + ' mezz' + (assegnati === 1 ? 'o assegnato' : 'i assegnati'), 'Mezzi assegnati alle squadre in Griglia questa settimana') +
    (senza ? pill('lg-pill-ko', '🚗 ' + senza + ' squadr' + (senza === 1 ? 'a' : 'e') + ' in trasferta senza mezzo', 'Squadre con almeno una notte fuori casa e nessun mezzo assegnato') : '') +
    (conAvvisi ? pill('lg-pill-ko', '⚠ ' + conAvvisi + ' squadr' + (conAvvisi === 1 ? 'a' : 'e') + ' con avvisi sui mezzi', 'Posti insufficienti, mezzo in officina, scadenze entro la settimana, autisti non più nella squadra…') : '');
}

/* Assegnazioni della settimana a squadre che in Griglia non ci sono più (rinominate/sciolte). */
function lgMzOrfaniHtml(mod) {
  if (_lgMz.mancante || !_lgMz.mezzi) return '';
  const righe = _lgMzRigheSett() || [];
  const chiavi = new Set();
  mod.comm.forEach(b => b.squadre.forEach(s => chiavi.add(s.commessa + '|' + s.nome)));
  const orf = righe.filter(r => !chiavi.has(r.commessa + '|' + r.squadra));
  if (!orf.length) return '';
  const puo = lgPuoScrivere();
  return '<div class="lg-orfani lg-mz-ui"><div class="lg-orfani-tit">🚗 Mezzi assegnati a squadre che questa settimana non sono più in Griglia (' + orf.length + ')</div>' +
    '<div class="lg-m-str-hint">Di solito la squadra è stata rinominata o ricomposta: togli l\'assegnazione e riassegna il mezzo dalla riga della squadra giusta (lì compare fra i «già assegnati»).</div>' +
    '<table class="lg-orfani-tab"><thead><tr><th>Mezzo</th><th>Era assegnato a</th><th>Autisti</th><th></th></tr></thead><tbody>' +
    orf.map(r => {
      const m = lgMezzo(r.mezzo_id);
      return '<tr><td><b>' + esc(m ? m.targa : '?') + '</b>' + (m && m.marca_modello ? ' · ' + esc(m.marca_modello) : '') + '</td>' +
        '<td>' + esc(r.commessa + ' · ' + r.squadra) + '</td>' +
        '<td>' + esc((r.autisti || []).join(', ')) + '</td>' +
        '<td style="text-align:right;">' + (puo ? '<button class="prg-btn lg-btn-del" data-lg-mz-togli="' + r.id + '">🗑 Togli</button>' : '') + '</td></tr>';
    }).join('') + '</tbody></table></div>';
}

async function lgMzTogliRiga(id) {
  if (!lgPuoScrivere()) return;
  const r = (_lgMzRigheSett() || []).find(x => x.id === id);
  if (!r) return;
  const m = lgMezzo(r.mezzo_id);
  if (!(await showConfirmAsync('Togliere ' + (m ? m.targa : 'il mezzo') + ' da «' + r.squadra + '» (' + r.commessa + ') per la settimana ' + _lg.week + '?', 'Togli'))) return;
  try {
    const { error } = await _sbClient.from(LG_T_MEZZO_SETT).delete().eq('id', id);
    if (error) throw error;
    sbLogActivity('Logistica: mezzo tolto dalla squadra', { targa: m ? m.targa : r.mezzo_id, commessa: r.commessa, squadra: r.squadra, anno: r.anno, week: r.week });
    if (_lgMzA) lgMzAChiudi();
    undoToast('🗑 Mezzo tolto dalla squadra');
    await lgMzCaricaSettimana(_lg.anno, _lg.week, true);
    lgRender();
  } catch (e) { showAlertModal('Impossibile togliere il mezzo: ' + _lgMzErr(e)); }
}

/* ----- Finestra «Mezzo della squadra» ----- */

/* Mezzi della settimana prima su squadre con persone in comune: id -> { punti, comuni, autisti } */
function _lgMzProposte(commessa, squadra, membri) {
  const p = _lgMzSettPrima(_lg.anno, _lg.week);
  const righe = _lgMzRigheSett(p.anno, p.week) || [];
  const sqPrima = _lgMzSquadreSettimana(p.anno, p.week);
  const miei = new Set(membri);
  const out = {};
  righe.forEach(r => {
    const ops = sqPrima[r.commessa + '|' + r.squadra];
    const persone = ops ? ops.map(o => String(o.nome).trim()) : (r.autisti || []);
    const comuni = persone.filter(n => miei.has(n)).length;
    if (!comuni) return;
    const punti = comuni * 10 + (r.commessa === commessa && r.squadra === squadra ? 5 : 0);
    if (!out[r.mezzo_id] || out[r.mezzo_id].punti < punti) {
      out[r.mezzo_id] = { punti, comuni, autisti: (r.autisti || []).filter(a => miei.has(a)), squadra: r.squadra };
    }
  });
  return out;
}

function lgMzApri(ci, si, mezzoId) {
  const s = _lg.modello && _lg.modello.comm[ci] && _lg.modello.comm[ci].squadre[si];
  if (!s) return;
  if (_lgMz.mancante) { showAlertModal(LG_MZ_MSG_MANCANTE); return; }
  const righe = _lgMzRigheSett() || [];
  const membri = s.membri.map(m => m.nome);
  const orig = mezzoId ? righe.find(r => r.mezzo_id === mezzoId && r.commessa === s.commessa && r.squadra === s.nome) || null : null;
  const prop = _lgMzProposte(s.commessa, s.nome, membri);
  let sel = orig ? orig.mezzo_id : null;
  if (!sel) {
    const libere = Object.keys(prop).map(Number)
      .filter(id => { const m = lgMezzo(id); return m && m.attivo && m.stato === 'disponibile' && !righe.some(r => r.mezzo_id === id); })
      .sort((a, b) => prop[b].punti - prop[a].punti);
    sel = libere.length ? libere[0] : null;
  }
  _lgMzA = {
    commessa: s.commessa, squadra: s.nome, membri, orig, sel, prop,
    autisti: new Set(), kmInizio: '', kmFine: '', note: '',
    cerca: '', salvando: false, errore: '', soloLettura: !lgPuoScrivere(),
  };
  _lgMzAPrecompila();
  _lgMzARender();
}

function _lgMzAPrecompila() {
  const a = _lgMzA;
  const r = a.orig && a.orig.mezzo_id === a.sel ? a.orig : null;
  if (r) {
    a.autisti = new Set(r.autisti || []);
    a.kmInizio = r.km_inizio != null ? String(r.km_inizio) : '';
    a.kmFine = r.km_fine != null ? String(r.km_fine) : '';
    a.note = r.note || '';
  } else {
    const p = a.sel && a.prop[a.sel];
    a.autisti = new Set(p ? p.autisti : []);
    a.kmInizio = ''; a.kmFine = ''; a.note = '';
  }
}

function _lgMzAVoceHtml(it) {
  const a = _lgMzA;
  const m = it.m;
  const on = m.id === a.sel;
  const sub = [];
  if (it.prop) sub.push('<span class="lg-mz-prop">💡 la settimana scorsa con ' + it.prop.comuni + ' di questa squadra</span>');
  if (it.altrove) sub.push('<span class="lg-m-warn">ora con ' + esc(it.altrove.squadra + ' · ' + it.altrove.commessa) + '</span>');
  if (m.stato !== 'disponibile') sub.push('<span class="lg-m-err">' + esc(LG_MZ_STATI[m.stato]) + '</span>');
  if (m.posti && m.posti < a.membri.length) sub.push('<span class="lg-m-warn">' + _lgMzPosti(m.posti) + ' per ' + a.membri.length + '</span>');
  const sc = _lgMzScadSettimana(m);
  if (sc.length) sub.push('<span class="lg-m-err">⚠ ' + esc(sc.map(lgMzScadTesto).join(' · ')) + '</span>');
  if (m.sede) sub.push(esc('📍 ' + m.sede));
  return '<div class="lg-m-str' + (on ? ' on' : '') + (m.attivo ? '' : ' off') + '" data-lgz-mz="' + m.id + '">' +
    '<div class="lg-m-str-nome">' + (on ? '● ' : '') + esc(m.targa) + ' <span class="lg-m-str-tipo">' +
      esc([m.marca_modello, LG_MZ_TIPI[m.tipo], _lgMzPosti(m.posti)].filter(Boolean).join(' · ')) + '</span></div>' +
    (sub.length ? '<div class="lg-m-str-sub">' + sub.join(' · ') + '</div>' : '') +
  '</div>';
}

function _lgMzAListaHtml() {
  const a = _lgMzA;
  if (!(_lgMz.mezzi || []).length) return '<div class="lg-m-vuoto">Nessun mezzo in anagrafica: aggiungilo con «＋ Nuovo mezzo» o importa l\'Excel dal «🚗 Parco auto».</div>';
  const righe = _lgMzRigheSett() || [];
  const q = _lgNorm(a.cerca);
  const gruppi = { mio: [], prop: [], liberi: [], altrove: [], fermi: [] };
  (_lgMz.mezzi || [])
    .filter(m => m.attivo || m.id === a.sel)
    .filter(m => !q || _lgNorm([m.targa, m.marca_modello, m.sede, m.dotazioni, m.fornitore].join(' ')).indexOf(q) >= 0)
    .forEach(m => {
      const r = righe.find(x => x.mezzo_id === m.id);
      const mio = !!r && r.commessa === a.commessa && r.squadra === a.squadra;
      const it = { m, mio, altrove: r && !mio ? r : null, prop: a.prop[m.id] || null };
      if (mio) gruppi.mio.push(it);
      else if (m.stato !== 'disponibile') gruppi.fermi.push(it);
      else if (it.altrove) gruppi.altrove.push(it);
      else if (it.prop) gruppi.prop.push(it);
      else gruppi.liberi.push(it);
    });
  const n = a.membri.length;
  const perPosti = (x, y) => ((y.m.posti || 0) >= n) - ((x.m.posti || 0) >= n) || x.m.targa.localeCompare(y.m.targa);
  gruppi.prop.sort((x, y) => y.prop.punti - x.prop.punti);
  gruppi.liberi.sort(perPosti);
  gruppi.altrove.sort(perPosti);
  gruppi.fermi.sort(perPosti);
  const sez = (tit, lista) => lista.length ? '<div class="lg-mz-gr">' + tit + '</div>' + lista.map(_lgMzAVoceHtml).join('') : '';
  const html = sez('Già di questa squadra', gruppi.mio) + sez('💡 Proposti (dalla settimana scorsa)', gruppi.prop) +
    sez('Liberi questa settimana', gruppi.liberi) + sez('Già assegnati ad altre squadre (sceglierli li sposta)', gruppi.altrove) +
    sez('In officina / fuori servizio', gruppi.fermi);
  return html || '<div class="lg-m-vuoto">Nessun mezzo corrisponde alla ricerca.</div>';
}

function _lgMzSchedaHtml(m) {
  if (!m) return '';
  const righe = [
    [LG_MZ_TIPI[m.tipo], _lgMzPosti(m.posti), m.alimentazione, LG_MZ_STATI[m.stato]].filter(Boolean).join(' · '),
    [LG_MZ_PROPRIETA[m.proprieta], m.fornitore, m.contratto_fine ? 'fino al ' + _lgMzData(m.contratto_fine) : '', m.km_contratto ? m.km_contratto + ' km contratto' : ''].filter(Boolean).join(' · '),
    [m.carta_carburante ? '⛽ ' + m.carta_carburante : '', m.telepass ? 'Telepass ' + m.telepass : ''].filter(Boolean).join(' · '),
    m.km_attuali != null ? 'Km: ' + m.km_attuali + (m.km_letti_il ? ' (al ' + _lgMzData(m.km_letti_il) + ')' : '') : '',
    m.sede ? '📍 ' + m.sede : '',
    m.dotazioni ? '🧰 ' + m.dotazioni : '',
  ].filter(Boolean);
  const sc = lgMzScadenze(m);
  return '<div class="lg-scheda">' + righe.map(t => '<div>' + esc(t) + '</div>').join('') +
    (sc.length ? '<div class="lg-mz-scs">' + sc.map(_lgMzScadBadge).join('') + '</div>' : '') +
    (m.note ? '<div class="lg-scheda-note">' + esc(m.note) + '</div>' : '') + '</div>';
}

function _lgMzARender() {
  if (!_lgMzA) return;
  const a = _lgMzA;
  const ro = a.soloLettura;
  const el = _lgModalEl('lg-mz-modal', 99960);
  const m = lgMezzo(a.sel);
  const kmNoti = m && m.km_attuali != null ? 'ultimo valore noto: ' + m.km_attuali + ' km' : '';
  const autisti = a.membri.map(nome =>
    '<label class="lg-m-pers' + (a.autisti.has(nome) ? ' on' : '') + '"><input type="checkbox" data-lgz-autista="' + esc(nome) + '"' +
      (a.autisti.has(nome) ? ' checked' : '') + (ro ? ' disabled' : '') + '> ' + esc(nome) + '</label>').join('');
  const fuori = [...a.autisti].filter(n => a.membri.indexOf(n) < 0);
  el.innerHTML =
    '<div class="lg-modal-box" style="max-width:920px;">' +
      '<div class="lg-m-head"><div><div class="lg-m-tit">🚗 Mezzo · ' + esc(a.squadra) + ' · ' + esc(a.commessa) + '</div>' +
        '<div class="lg-m-sub">Settimana ' + _lg.week + ' · ' + _lgDdMm(_lgDataNotte(0)) + ' – ' + _lgDdMm(_lgDataNotte(5)) + ' · ' + a.membri.length + ' persone' + (ro ? ' · sola lettura' : '') + '</div></div>' +
        '<button class="lg-x" data-lgz="chiudi" title="Chiudi">✕</button></div>' +
      '<div class="lg-m-body lg-m-body-2col">' +
        '<div class="lg-m-col lg-m-col-str">' +
          '<div class="lg-m-sez">Mezzo' + (m ? ': <b>' + esc(m.targa) + '</b>' : '') + '</div>' +
          (ro ? '' : '<div style="display:flex;gap:6px;margin:0 0 6px;"><input class="lg-input" data-lgz-campo="cerca" type="search" placeholder="Cerca targa, modello, sede…" value="' + esc(a.cerca) + '" style="flex:1;">' +
            '<button class="prg-btn" data-lgz="nuovo">＋ Nuovo mezzo</button></div>') +
          '<div id="lg-mz-lista" class="lg-m-str-lista">' + _lgMzAListaHtml() + '</div>' +
        '</div>' +
        '<div class="lg-m-col">' +
          (m ? _lgMzSchedaHtml(m) : '<div class="lg-m-vuoto">Scegli un mezzo dall\'elenco.</div>') +
          '<div class="lg-m-sez">Autisti' + (ro ? '' : ' <span class="lg-m-link" data-lgz="tutti">tutti</span> · <span class="lg-m-link" data-lgz="nessuno">nessuno</span>') + '</div>' +
          '<div class="lg-m-pers-lista">' + autisti + '</div>' +
          (fuori.length ? '<div class="lg-m-str-hint lg-m-warn">Non più nella squadra (verranno tolti salvando): ' + esc(fuori.join(', ')) + '</div>' : '') +
          '<div class="lg-m-sez">Chilometri della settimana</div>' +
          '<div class="lg-m-campi">' +
            '<label>Km alla partenza<input class="lg-input" data-lgz-campo="kmInizio" inputmode="numeric" value="' + esc(a.kmInizio) + '" placeholder="' + esc(kmNoti) + '"' + (ro ? ' disabled' : '') + '></label>' +
            '<label>Km al rientro<input class="lg-input" data-lgz-campo="kmFine" inputmode="numeric" value="' + esc(a.kmFine) + '"' + (ro ? ' disabled' : '') + '></label>' +
            '<label style="grid-column:1/-1;">Note (ritiro/consegna, chiavi, danni…)<textarea class="lg-input" rows="2" data-lgz-campo="note"' + (ro ? ' disabled' : '') + '>' + esc(a.note) + '</textarea></label>' +
          '</div>' +
          '<div class="lg-m-str-hint">I km più alti di quelli noti aggiornano il contachilometri del mezzo in anagrafica.</div>' +
        '</div>' +
      '</div>' +
      '<div class="lg-m-foot">' +
        (!ro && a.orig ? '<button class="prg-btn lg-btn-del" data-lgz="togli">🗑 Togli dalla squadra</button>' : '') +
        '<div class="lg-m-riep">' + (a.errore ? '<span class="lg-m-err">' + esc(a.errore) + '</span>' : '') + '</div>' +
        '<button class="prg-btn" data-lgz="chiudi">' + (ro ? 'Chiudi' : 'Annulla') + '</button>' +
        (ro ? '' : '<button class="prg-btn prg-btn-pri" data-lgz="salva"' + (a.salvando ? ' disabled' : '') + '>' + (a.salvando ? 'Salvataggio…' : 'Salva') + '</button>') +
      '</div>' +
    '</div>';
  _lgMzABind(el);
}

function _lgMzABind(el) {
  if (el._lgLegato) return;
  el._lgLegato = true;
  el.addEventListener('click', (ev) => {
    if (!_lgMzA) return;
    if (ev.target === el) { lgMzAChiudi(); return; }
    const b = ev.target.closest('[data-lgz]');
    if (b) {
      const k = b.getAttribute('data-lgz');
      if (k === 'chiudi') lgMzAChiudi();
      else if (k === 'salva') lgMzASalva();
      else if (k === 'togli') { if (_lgMzA.orig) lgMzTogliRiga(_lgMzA.orig.id); }
      else if (k === 'tutti') { _lgMzA.membri.forEach(n => _lgMzA.autisti.add(n)); _lgMzARender(); }
      else if (k === 'nessuno') { _lgMzA.autisti.clear(); _lgMzARender(); }
      else if (k === 'nuovo') lgApriParco({ nuovo: true, onScelta: id => { if (_lgMzA) { _lgMzA.sel = id; _lgMzA.cerca = ''; _lgMzAPrecompila(); _lgMzARender(); } } });
      return;
    }
    const v = ev.target.closest('[data-lgz-mz]');
    if (v && !_lgMzA.soloLettura) {
      _lgMzA.sel = Number(v.getAttribute('data-lgz-mz'));
      _lgMzA.errore = '';
      _lgMzAPrecompila();
      _lgMzARender();
    }
  });
  el.addEventListener('change', (ev) => {
    const t = ev.target;
    if (!_lgMzA || !t.hasAttribute('data-lgz-autista')) return;
    const n = t.getAttribute('data-lgz-autista');
    if (t.checked) _lgMzA.autisti.add(n); else _lgMzA.autisti.delete(n);
    _lgMzARender();
  });
  el.addEventListener('input', (ev) => {
    const t = ev.target;
    if (!_lgMzA) return;
    const c = t.getAttribute('data-lgz-campo');
    if (c === 'cerca') {
      _lgMzA.cerca = t.value;
      const l = document.getElementById('lg-mz-lista');
      if (l) l.innerHTML = _lgMzAListaHtml();
    } else if (c === 'kmInizio' || c === 'kmFine' || c === 'note') _lgMzA[c] = t.value;
  });
}

function lgMzAChiudi() {
  _lgMzA = null;
  _lgModalChiudi('lg-mz-modal');
}

async function lgMzASalva() {
  const a = _lgMzA;
  if (!a || a.salvando) return;
  if (!lgPuoScrivere()) { showAlertModal('Il tuo ruolo non può modificare i mezzi.'); return; }
  const m = lgMezzo(a.sel);
  if (!m) { a.errore = 'Scegli un mezzo.'; _lgMzARender(); return; }
  const kmI = _lgMzInt(a.kmInizio), kmF = _lgMzInt(a.kmFine);
  if (kmI === undefined || kmF === undefined) { a.errore = 'Km non validi: scrivi solo il numero (es. 125430).'; _lgMzARender(); return; }
  if (kmI != null && kmF != null && kmF < kmI) { a.errore = 'I km al rientro sono meno di quelli alla partenza.'; _lgMzARender(); return; }
  const righe = _lgMzRigheSett() || [];
  const altrove = righe.find(r => r.mezzo_id === m.id && !(r.commessa === a.commessa && r.squadra === a.squadra));
  if (altrove && !(await showConfirmAsync(m.targa + ' questa settimana è già con «' + altrove.squadra + '» (' + altrove.commessa + '). Spostarlo su «' + a.squadra + '»?', 'Sposta'))) return;
  if (m.stato !== 'disponibile' && !(await showConfirmAsync(m.targa + ' risulta ' + (m.stato === 'officina' ? 'in officina' : 'fuori servizio') + '. Assegnarlo comunque?', 'Assegna'))) return;
  if (!_lgMzA) return;
  const riga = {
    anno: _lg.anno, week: _lg.week, mezzo_id: m.id, commessa: a.commessa, squadra: a.squadra,
    autisti: [...a.autisti].filter(n => a.membri.indexOf(n) >= 0),
    km_inizio: kmI, km_fine: kmF, note: a.note.trim() || null,
  };
  a.salvando = true; a.errore = ''; _lgMzARender();
  try {
    const { error } = await _sbClient.from(LG_T_MEZZO_SETT).upsert(riga, { onConflict: 'anno,week,mezzo_id' });
    if (error) throw error;
    // Cambio di mezzo su un'assegnazione esistente: la vecchia riga va via
    if (a.orig && a.orig.mezzo_id !== m.id) {
      const { error: e2 } = await _sbClient.from(LG_T_MEZZO_SETT).delete().eq('id', a.orig.id);
      if (e2) throw e2;
    }
    const kmMax = Math.max(kmI == null ? -1 : kmI, kmF == null ? -1 : kmF);
    if (kmMax >= 0 && (m.km_attuali == null || kmMax > m.km_attuali)) {
      const { error: e3 } = await _sbClient.from(LG_T_MEZZO).update({ km_attuali: kmMax, km_letti_il: _lgMzOggi() }).eq('id', m.id);
      if (!e3) await lgMzCaricaMezzi(true);
    }
    sbLogActivity('Logistica: mezzo assegnato', {
      targa: m.targa, commessa: a.commessa, squadra: a.squadra, anno: _lg.anno, week: _lg.week,
      autisti: riga.autisti, spostatoDa: altrove ? altrove.commessa + ' · ' + altrove.squadra : null,
    });
    lgMzAChiudi();
    undoToast('🚗 ' + m.targa + ' assegnato a ' + riga.squadra);
    await lgMzCaricaSettimana(_lg.anno, _lg.week, true);
    lgRender();
  } catch (e) {
    if (_lgMzA) { _lgMzA.salvando = false; _lgMzA.errore = 'Errore nel salvataggio: ' + _lgMzErr(e); _lgMzARender(); }
  }
}

/* ----- Finestra «Parco auto» ----- */

function lgApriParco(opts) {
  opts = opts || {};
  _lgPa = {
    vista: 'lista', tab: opts.tab || 'mezzi', cerca: '', filtro: '', form: null, onScelta: opts.onScelta || null,
    chi: { mezzoId: null, data: _lgMzOggi(), esito: null, caricando: false },
    imp: null, errore: '', salvando: false,
  };
  if (opts.nuovo) _lgPaForm(null); else _lgPaRender();
  if (!_lgMz.mezzi && !_lgMz.mancante) lgMzCaricaMezzi(true).then(() => _lgPaRender()).catch(e => { if (_lgPa) { _lgPa.errore = _lgMzErr(e); _lgPaRender(); } });
}

function _lgPaForm(m) {
  _lgPa.vista = 'form';
  _lgPa.errore = '';
  _lgPa.form = m ? Object.assign({}, m) : {
    id: null, targa: '', marca_modello: '', tipo: 'auto', posti: '', alimentazione: '', proprieta: 'noleggio', fornitore: '',
    contratto_fine: '', km_contratto: '', carta_carburante: '', telepass: '', dotazioni: '', sede: '', stato: 'disponibile',
    scad_assicurazione: '', scad_bollo: '', scad_revisione: '', tagliando_data: '', tagliando_km: '', km_attuali: '',
    gomme_invernali: null, note: '', attivo: true,
  };
  _lgPaRender();
}

/* Dove sta ogni mezzo nella settimana mostrata in Logistica: mezzo_id -> riga */
function _lgPaUsoSettimana() {
  const out = {};
  (_lgMzRigheSett() || []).forEach(r => { out[r.mezzo_id] = r; });
  return out;
}

function _lgPaListaHtml() {
  const q = _lgNorm(_lgPa.cerca);
  const f = _lgPa.filtro;
  const uso = _lgPaUsoSettimana();
  const puo = lgPuoScrivere();
  const lista = (_lgMz.mezzi || []).filter(m => {
    if (f === 'spenti') { if (m.attivo) return false; }
    else if (!m.attivo) return false;
    if (f && f !== 'spenti' && f !== 'scadenze' && m.stato !== f) return false;
    if (f === 'scadenze' && !lgMzScadenze(m).length) return false;
    return !q || _lgNorm([m.targa, m.marca_modello, m.fornitore, m.sede, m.dotazioni, m.carta_carburante, m.telepass, m.note].join(' ')).indexOf(q) >= 0;
  });
  if (!(_lgMz.mezzi || []).length) return '<div class="lg-m-vuoto">Nessun mezzo in anagrafica. Aggiungili uno per uno con «＋ Nuovo mezzo» oppure tutti insieme con «📥 Importa da Excel» (c\'è anche un modello da compilare).</div>';
  if (!lista.length) return '<div class="lg-m-vuoto">Nessun mezzo corrisponde ai filtri.</div>';
  return '<div class="lg-str-lista">' + lista.map(m => {
    const r = uso[m.id];
    const sc = lgMzScadenze(m);
    return '<div class="lg-str-riga' + (m.attivo ? '' : ' off') + '">' +
      '<div style="flex:1;min-width:0;">' +
        '<div class="lg-m-str-nome">' + esc(m.targa) + ' <span class="lg-m-str-tipo">' + esc([m.marca_modello, LG_MZ_TIPI[m.tipo], _lgMzPosti(m.posti)].filter(Boolean).join(' · ')) + '</span>' +
          (m.stato !== 'disponibile' ? ' <span class="lg-mz-sc ko">' + esc(LG_MZ_STATI[m.stato]) + '</span>' : '') +
          (m.attivo ? '' : ' <span class="lg-m-str-tipo">· disattivato</span>') + '</div>' +
        '<div class="lg-m-str-sub">' + esc([LG_MZ_PROPRIETA[m.proprieta] + (m.fornitore ? ' ' + m.fornitore : ''), m.sede ? '📍 ' + m.sede : '', m.km_attuali != null ? m.km_attuali + ' km' : ''].filter(Boolean).join(' · ')) + '</div>' +
        '<div class="lg-m-str-sub">' + (r ? '🗓 Settimana ' + _lg.week + ': <b>' + esc(r.squadra) + '</b> · ' + esc(r.commessa) + ((r.autisti || []).length ? ' · guida ' + esc(r.autisti.join(', ')) : '') : '<span style="color:var(--muted);">Settimana ' + _lg.week + ': libero</span>') + '</div>' +
        (sc.length ? '<div class="lg-mz-scs">' + sc.map(_lgMzScadBadge).join('') + '</div>' : '') +
      '</div>' +
      '<div class="lg-str-azioni">' +
        (_lgPa.onScelta && m.attivo ? '<button class="prg-btn prg-btn-pri" data-lgp="scegli" data-id="' + m.id + '">Scegli</button>' : '') +
        (puo ? '<button class="prg-btn" data-lgp="modifica" data-id="' + m.id + '" title="Modifica">✎</button>' +
          '<button class="prg-btn" data-lgp="attiva" data-id="' + m.id + '" title="' + (m.attivo ? 'Disattiva (venduto, restituito…): non compare più fra i mezzi da assegnare' : 'Riattiva') + '">' + (m.attivo ? '⏸' : '▶') + '</button>' +
          '<button class="prg-btn lg-btn-del" data-lgp="elimina" data-id="' + m.id + '" title="Elimina (solo se mai assegnato)">🗑</button>' : '') +
      '</div>' +
    '</div>';
  }).join('') + '</div>';
}

function _lgPaScadenzeHtml() {
  const oggi = _lgMzOggi();
  const voci = [];
  (_lgMz.mezzi || []).filter(m => m.attivo).forEach(m => lgMzScadenze(m, oggi, LG_MZ_SCADENZE_TAB_GG).forEach(s => voci.push({ m, s })));
  (_lgMz.mezzi || []).filter(m => m.attivo && m.gomme_invernali === false && _lgMzInverno(oggi))
    .forEach(m => voci.push({ m, s: { label: 'Gomme invernali', livello: 'warn', gg: 0, testo: 'indicato «no» in periodo invernale (15/11–15/4)' } }));
  if (!voci.length) return '<div class="lg-m-vuoto">Nessuna scadenza nei prossimi ' + LG_MZ_SCADENZE_TAB_GG + ' giorni (e nessuna scaduta). Le scadenze compaiono solo per i mezzi con le date compilate.</div>';
  voci.sort((x, y) => x.s.gg - y.s.gg);
  return '<table class="lg-orfani-tab"><thead><tr><th>Quando</th><th>Mezzo</th><th>Cosa</th><th></th></tr></thead><tbody>' +
    voci.map(v => '<tr>' +
      '<td><span class="lg-mz-sc ' + v.s.livello + '">' + esc(v.s.km != null ? (v.s.km <= 0 ? 'superato' : 'fra ' + v.s.km + ' km') : v.s.data ? (v.s.gg < 0 ? 'scaduta il ' + _lgMzData(v.s.data) : _lgMzData(v.s.data) + ' · fra ' + v.s.gg + ' gg') : 'ora') + '</span></td>' +
      '<td><b>' + esc(v.m.targa) + '</b>' + (v.m.marca_modello ? ' · ' + esc(v.m.marca_modello) : '') + '</td>' +
      '<td>' + esc(v.s.testo || lgMzScadTesto(v.s)) + '</td>' +
      '<td style="text-align:right;">' + (lgPuoScrivere() ? '<button class="prg-btn" data-lgp="modifica" data-id="' + v.m.id + '">✎</button>' : '') + '</td>' +
    '</tr>').join('') + '</tbody></table>';
}

function _lgPaChiHtml() {
  const c = _lgPa.chi;
  const opz = (_lgMz.mezzi || []).slice().sort((a, b) => a.targa.localeCompare(b.targa))
    .map(m => '<option value="' + m.id + '"' + (m.id === c.mezzoId ? ' selected' : '') + '>' + esc(_lgMzNome(m)) + '</option>').join('');
  let esito = '';
  const e = c.esito;
  if (c.caricando) esito = '<div class="lg-m-vuoto">⏳ Ricerca…</div>';
  else if (e && e.errore) esito = '<div class="lg-m-err" style="margin-top:10px;">' + esc(e.errore) + '</div>';
  else if (e && !e.r) esito = '<div class="lg-m-vuoto">Nessuna assegnazione registrata per ' + esc(e.targa) + ' nella settimana ' + e.week + ' del ' + e.anno + '.</div>';
  else if (e) {
    esito = '<div class="lg-scheda" style="margin-top:10px;font-size:13px;">' +
      '<div><b>' + esc(e.targa) + '</b> · settimana ' + e.week + ' del ' + e.anno + ' era con <b>' + esc(e.r.squadra) + '</b> (' + esc(e.r.commessa) + ')</div>' +
      '<div>Autisti indicati: <b>' + esc((e.r.autisti || []).join(', ') || 'nessuno') + '</b></div>' +
      (e.g > 5 ? '<div>Domenica: nessun giorno di lavoro in Griglia.</div>' :
        '<div style="margin-top:4px;">' + (e.persone.length ? 'In Griglia quel giorno (' + esc(LG_GIORNI[e.g] + ' ' + _lgMzData(c.data)) + '):<ul style="margin:3px 0 0 18px;list-style:disc;">' +
          e.persone.map(p => '<li>' + esc(p.nome) + (p.cantieri.length ? ' — ' + esc(p.cantieri.join(', ')) : ' — nessun cantiere') + '</li>').join('') + '</ul>'
          : 'La squadra non c\'è più in Griglia con questo nome.') + '</div>') +
      (e.r.note ? '<div class="lg-scheda-note">' + esc(e.r.note) + '</div>' : '') +
    '</div>' +
    '<div class="lg-m-str-hint" style="margin-top:6px;">Le assegnazioni sono per settimana: chi era al volante quel giorno va confermato con la squadra.</div>';
  }
  return '<div class="lg-m-str-hint">Per una multa o un passaggio al casello: scegli il mezzo e la data, trovi la squadra che lo aveva quella settimana, gli autisti indicati e chi lavorava quel giorno.</div>' +
    '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">' +
      '<select class="lg-input" data-lgp-campo="chi_mezzo" style="min-width:240px;"><option value="">— mezzo —</option>' + opz + '</select>' +
      '<input class="lg-input" type="date" data-lgp-campo="chi_data" value="' + esc(c.data) + '">' +
      '<button class="prg-btn prg-btn-pri" data-lgp="chi_cerca">🔎 Cerca</button>' +
    '</div>' + esito;
}

async function lgPaChiCerca() {
  const c = _lgPa && _lgPa.chi;
  if (!c) return;
  const m = lgMezzo(c.mezzoId);
  if (!m || !/^\d{4}-\d{2}-\d{2}$/.test(c.data)) { c.esito = { errore: 'Scegli il mezzo e la data.' }; _lgPaRender(); return; }
  const d = new Date(c.data + 'T12:00:00');
  const w = isoWeekYear(d);
  c.caricando = true; _lgPaRender();
  try {
    const righe = await lgMzCaricaSettimana(w.year, w.week, true);
    const r = (righe || []).find(x => x.mezzo_id === m.id) || null;
    const g = (d.getDay() + 6) % 7;
    const persone = [];
    if (r && g <= 5) {
      const ops = _lgMzSquadreSettimana(w.year, w.week)[r.commessa + '|' + r.squadra] || [];
      ops.forEach(op => {
        const visti = new Set();
        const cantieri = pwCellVoci((op.giorni || {})[g]).map(v => v.cantiere).filter(x => { const k = _lgNorm(x); if (!k || visti.has(k)) return false; visti.add(k); return true; });
        persone.push({ nome: String(op.nome).trim(), cantieri });
      });
    }
    if (_lgPa) _lgPa.chi.esito = { targa: m.targa, anno: w.year, week: w.week, r, g, persone };
  } catch (e) {
    if (_lgPa) _lgPa.chi.esito = { errore: 'Errore nella ricerca: ' + _lgMzErr(e) };
  }
  if (_lgPa) { _lgPa.chi.caricando = false; _lgPaRender(); }
}

function _lgPaFormHtml() {
  const f = _lgPa.form;
  const v = k => esc(f[k] == null ? '' : String(f[k]));
  const testo = (k, label, extra) => '<label>' + label + '<input class="lg-input" data-lgp-campo="' + k + '" value="' + v(k) + '"' + (extra || '') + '></label>';
  const data = (k, label) => '<label>' + label + '<input class="lg-input" type="date" data-lgp-campo="' + k + '" value="' + v(k) + '"></label>';
  const sel = (k, label, opz) => '<label>' + label + '<select class="lg-input" data-lgp-campo="' + k + '">' +
    Object.keys(opz).map(o => '<option value="' + o + '"' + (String(f[k]) === o ? ' selected' : '') + '>' + esc(opz[o]) + '</option>').join('') + '</select></label>';
  const gomme = f.gomme_invernali === true ? 'si' : f.gomme_invernali === false ? 'no' : '';
  return '<div class="lg-m-campi lg-pa-form">' +
    testo('targa', 'Targa *', ' style="font-weight:600;text-transform:uppercase;" maxlength="15"') +
    testo('marca_modello', 'Marca e modello') +
    sel('tipo', 'Tipo', LG_MZ_TIPI) +
    testo('posti', 'Posti', ' inputmode="numeric"') +
    testo('alimentazione', 'Alimentazione', ' placeholder="diesel, benzina, ibrida…"') +
    sel('stato', 'Stato', LG_MZ_STATI) +
    '<div class="lg-m-sez" style="grid-column:1/-1;">Contratto</div>' +
    sel('proprieta', 'Proprietà', LG_MZ_PROPRIETA) +
    testo('fornitore', 'Noleggiatore') +
    data('contratto_fine', 'Fine noleggio / leasing') +
    testo('km_contratto', 'Km del contratto', ' inputmode="numeric"') +
    testo('carta_carburante', 'Carta carburante') +
    testo('telepass', 'Telepass') +
    '<div class="lg-m-sez" style="grid-column:1/-1;">Scadenze e manutenzione</div>' +
    data('scad_assicurazione', 'Scadenza assicurazione') +
    data('scad_bollo', 'Scadenza bollo') +
    data('scad_revisione', 'Scadenza revisione') +
    data('tagliando_data', 'Prossimo tagliando (data)') +
    testo('tagliando_km', 'Prossimo tagliando (km)', ' inputmode="numeric"') +
    testo('km_attuali', 'Km attuali', ' inputmode="numeric"') +
    '<label>Gomme invernali<select class="lg-input" data-lgp-campo="gomme_invernali">' +
      '<option value=""' + (gomme === '' ? ' selected' : '') + '>Non indicato</option>' +
      '<option value="si"' + (gomme === 'si' ? ' selected' : '') + '>Sì (o catene a bordo)</option>' +
      '<option value="no"' + (gomme === 'no' ? ' selected' : '') + '>No</option></select></label>' +
    '<div class="lg-m-sez" style="grid-column:1/-1;">Altro</div>' +
    testo('sede', 'Sede / dove sta quando non è in uso') +
    testo('dotazioni', 'Dotazioni (attrezzatura a bordo)') +
    '<label style="grid-column:1/-1;">Note<textarea class="lg-input" rows="3" data-lgp-campo="note">' + v('note') + '</textarea></label>' +
  '</div>';
}

function _lgPaImportHtml() {
  const imp = _lgPa.imp;
  let h = '<div class="lg-m-str-hint">Va bene l\'Excel che usate già: basta una riga di intestazione con almeno la colonna «Targa». Le altre colonne riconosciute: ' +
    esc(LG_MZ_COLONNE.slice(1).map(c => c[1]).join(', ')) + ' (e nomi simili). Le date vanno bene come date Excel o gg/mm/aaaa.</div>' +
    '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:6px 0 10px;">' +
      '<input type="file" class="lg-input" accept=".xlsx,.xls,.csv" data-lgp-file>' +
      '<button class="prg-btn" data-lgp="modello" data-help-key="lg-pa-modello">⬇ Scarica il modello</button>' +
    '</div>';
  if (!imp) return h;
  if (imp.errore) return h + '<div class="lg-m-err">' + esc(imp.errore) + '</div>';
  const n = { nuovo: 0, aggiorna: 0, uguale: 0, errore: 0 };
  imp.righe.forEach(r => { n[r.esito]++; });
  h += '<div style="font-size:12.5px;margin-bottom:6px;"><b>' + esc(imp.nome) + '</b> · foglio «' + esc(imp.foglio) + '» · ' +
    '<span class="lg-mz-sc ok">' + n.nuovo + ' nuovi</span> <span class="lg-mz-sc warn">' + n.aggiorna + ' da aggiornare</span> ' +
    (n.uguale ? '<span class="lg-mz-sc">' + n.uguale + ' già uguali</span> ' : '') + (n.errore ? '<span class="lg-mz-sc ko">' + n.errore + ' con errori</span>' : '') + '</div>' +
    '<div class="lg-m-str-hint">Colonne lette: ' + esc(imp.mappate.join(', ')) + (imp.ignorate.length ? ' · <span class="lg-m-warn">ignorate: ' + esc(imp.ignorate.join(', ')) + '</span>' : '') +
    '. Sui mezzi già presenti si aggiornano solo le celle piene: una cella vuota non cancella niente.</div>' +
    '<table class="lg-orfani-tab"><thead><tr><th>Riga</th><th>Targa</th><th>Esito</th><th>Dettagli</th></tr></thead><tbody>' +
    imp.righe.map(r => '<tr>' +
      '<td>' + r.riga + '</td><td><b>' + esc(r.targa || '—') + '</b></td>' +
      '<td><span class="lg-mz-sc ' + ({ nuovo: 'ok', aggiorna: 'warn', uguale: '', errore: 'ko' })[r.esito] + '">' + ({ nuovo: 'nuovo', aggiorna: 'aggiorna', uguale: 'già uguale', errore: 'errore' })[r.esito] + '</span></td>' +
      '<td>' + esc(r.errori.length ? r.errori.join(' · ') : r.esito === 'aggiorna' ? 'cambia: ' + r.cambi.join(', ') : r.esito === 'nuovo' ? [r.campi.marca_modello, _lgMzPosti(r.campi.posti)].filter(Boolean).join(' · ') : '') + '</td>' +
    '</tr>').join('') + '</tbody></table>';
  return h;
}

function _lgPaRender() {
  if (!_lgPa) return;
  const el = _lgModalEl('lg-pa-modal', 99965);
  const puo = lgPuoScrivere();
  const v = _lgPa.vista;
  let corpo = '';
  let foot = '';
  let tit = '🚗 Parco auto';
  if (_lgMz.mancante) {
    corpo = '<div class="lg-m-vuoto">' + esc(LG_MZ_MSG_MANCANTE) + '</div>';
  } else if (v === 'form') {
    tit = _lgPa.form.id ? '✎ Modifica mezzo ' + _lgPa.form.targa : '＋ Nuovo mezzo';
    corpo = _lgPaFormHtml();
    foot = '<div class="lg-m-foot"><div class="lg-m-riep">' + (_lgPa.errore ? '<span class="lg-m-err">' + esc(_lgPa.errore) + '</span>' : '') + '</div>' +
      '<button class="prg-btn" data-lgp="indietro">Annulla</button>' +
      '<button class="prg-btn prg-btn-pri" data-lgp="salva"' + (_lgPa.salvando ? ' disabled' : '') + '>' + (_lgPa.salvando ? 'Salvataggio…' : 'Salva') + '</button></div>';
  } else if (v === 'import') {
    tit = '📥 Importa mezzi da Excel';
    corpo = _lgPaImportHtml();
    const daFare = _lgPa.imp && _lgPa.imp.righe ? _lgPa.imp.righe.filter(r => r.esito === 'nuovo' || r.esito === 'aggiorna').length : 0;
    foot = '<div class="lg-m-foot"><div class="lg-m-riep">' + (_lgPa.errore ? '<span class="lg-m-err">' + esc(_lgPa.errore) + '</span>' : '') + '</div>' +
      '<button class="prg-btn" data-lgp="indietro">Indietro</button>' +
      '<button class="prg-btn prg-btn-pri" data-lgp="importa"' + (daFare && !_lgPa.salvando ? '' : ' disabled') + '>' + (_lgPa.salvando ? 'Importazione…' : 'Importa ' + daFare + ' mezz' + (daFare === 1 ? 'o' : 'i')) + '</button></div>';
  } else {
    const tabs = [['mezzi', '🚗 Mezzi'], ['scadenze', '📅 Scadenze'], ['chi', '🔎 Chi guidava?']];
    const nScad = (_lgMz.mezzi || []).filter(m => m.attivo && lgMzScadenze(m, null, LG_MZ_SCADENZE_TAB_GG).length).length;
    corpo = '<div class="lg-pa-tabs">' + tabs.map(t => '<button class="lg-pa-tab' + (_lgPa.tab === t[0] ? ' on' : '') + '" data-lgp-tab="' + t[0] + '" data-help-key="lg-pa-' + t[0] + '">' + t[1] +
      (t[0] === 'scadenze' && nScad ? ' <span class="lg-pa-n">' + nScad + '</span>' : '') + '</button>').join('') + '</div>';
    if (_lgPa.errore) corpo += '<div class="lg-m-err" style="margin-bottom:8px;">' + esc(_lgPa.errore) + '</div>';
    if (!_lgMz.mezzi) corpo += '<div class="lg-m-vuoto">⏳ Caricamento…</div>';
    else if (_lgPa.tab === 'scadenze') corpo += _lgPaScadenzeHtml();
    else if (_lgPa.tab === 'chi') corpo += _lgPaChiHtml();
    else {
      corpo += '<div style="display:flex;gap:6px;margin-bottom:8px;flex-wrap:wrap;">' +
        '<input class="lg-input" data-lgp-campo="__cerca" type="search" placeholder="Cerca targa, modello, noleggiatore, sede…" value="' + esc(_lgPa.cerca) + '" style="flex:1;min-width:200px;">' +
        '<select class="lg-input" data-lgp-campo="__filtro">' +
          [['', 'Tutti gli attivi'], ['disponibile', '✅ Disponibili'], ['officina', '🔧 In officina'], ['fuori_servizio', '⛔ Fuori servizio'], ['scadenze', '📅 Con scadenze vicine'], ['spenti', '⏸ Disattivati']]
            .map(o => '<option value="' + o[0] + '"' + (_lgPa.filtro === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select>' +
        '<button class="prg-btn" data-lgp="esporta" data-help-key="lg-pa-esporta">⬇ Excel</button>' +
        (puo ? '<button class="prg-btn" data-lgp="import" data-help-key="lg-pa-import">📥 Importa da Excel</button>' +
          '<button class="prg-btn prg-btn-pri" data-lgp="nuovo">＋ Nuovo mezzo</button>' : '') +
      '</div><div id="lg-pa-lista">' + _lgPaListaHtml() + '</div>';
    }
  }
  el.innerHTML =
    '<div class="lg-modal-box" style="max-width:860px;">' +
      '<div class="lg-m-head"><div><div class="lg-m-tit">' + esc(tit) + '</div>' +
        (v === 'lista' && _lgMz.mezzi ? '<div class="lg-m-sub">' + (_lgMz.mezzi || []).filter(m => m.attivo).length + ' mezzi attivi · assegnazioni della settimana ' + _lg.week + ' mostrata in Logistica</div>' : '') + '</div>' +
        '<button class="lg-x" data-lgp="chiudi" title="Chiudi">✕</button></div>' +
      '<div class="lg-m-body" style="display:block;">' + corpo + '</div>' + foot +
    '</div>';
  _lgPaBind(el);
}

function _lgPaBind(el) {
  if (el._lgLegato) return;
  el._lgLegato = true;
  el.addEventListener('click', (ev) => {
    if (!_lgPa) return;
    if (ev.target === el) { lgPaChiudi(); return; }
    const t = ev.target.closest('[data-lgp-tab]');
    if (t) { _lgPa.tab = t.getAttribute('data-lgp-tab'); _lgPaRender(); return; }
    const b = ev.target.closest('[data-lgp]');
    if (!b) return;
    const k = b.getAttribute('data-lgp');
    const id = Number(b.getAttribute('data-id'));
    if (k === 'chiudi') lgPaChiudi();
    else if (k === 'nuovo') _lgPaForm(null);
    else if (k === 'modifica') _lgPaForm(lgMezzo(id));
    else if (k === 'indietro') {
      if (_lgPa.onScelta && _lgPa.vista === 'form' && !_lgPa.form.id && !(_lgMz.mezzi || []).length) lgPaChiudi();
      else { _lgPa.vista = 'lista'; _lgPa.errore = ''; _lgPaRender(); }
    }
    else if (k === 'salva') lgPaSalva();
    else if (k === 'attiva') lgPaAttiva(id);
    else if (k === 'elimina') lgPaElimina(id);
    else if (k === 'scegli') { const cb = _lgPa.onScelta; lgPaChiudi(); if (cb) cb(id); }
    else if (k === 'chi_cerca') lgPaChiCerca();
    else if (k === 'import') { _lgPa.vista = 'import'; _lgPa.imp = null; _lgPa.errore = ''; _lgPaRender(); }
    else if (k === 'importa') lgPaImporta();
    else if (k === 'modello') lgPaScaricaModello();
    else if (k === 'esporta') lgPaEsporta();
  });
  el.addEventListener('input', (ev) => {
    const c = ev.target.getAttribute && ev.target.getAttribute('data-lgp-campo');
    if (!c || !_lgPa) return;
    if (c === '__cerca') {
      _lgPa.cerca = ev.target.value;
      const l = document.getElementById('lg-pa-lista');
      if (l) l.innerHTML = _lgPaListaHtml();
    } else if (_lgPa.form && c.indexOf('chi_') !== 0 && c !== '__filtro') {
      _lgPa.form[c] = ev.target.value;
    }
  });
  el.addEventListener('change', (ev) => {
    const tg = ev.target;
    if (!_lgPa) return;
    if (tg.hasAttribute && tg.hasAttribute('data-lgp-file')) { if (tg.files && tg.files[0]) lgPaLeggiFile(tg.files[0]); return; }
    const c = tg.getAttribute && tg.getAttribute('data-lgp-campo');
    if (c === '__filtro') { _lgPa.filtro = tg.value; _lgPaRender(); }
    else if (c === 'chi_mezzo') { _lgPa.chi.mezzoId = Number(tg.value) || null; _lgPa.chi.esito = null; }
    else if (c === 'chi_data') { _lgPa.chi.data = tg.value; _lgPa.chi.esito = null; }
    else if (c && _lgPa.form) _lgPa.form[c] = tg.value;
  });
}

function lgPaChiudi() {
  _lgPa = null;
  _lgModalChiudi('lg-pa-modal');
}

async function lgPaSalva() {
  if (!_lgPa || !_lgPa.form || _lgPa.salvando) return;
  if (!lgPuoScrivere()) { showAlertModal('Il tuo ruolo non può modificare il parco auto.'); return; }
  const f = _lgPa.form;
  const t = k => String(f[k] == null ? '' : f[k]).trim();
  const targa = _lgMzTarga(f.targa);
  if (targa.length < 2) { _lgPa.errore = 'La targa è obbligatoria.'; _lgPaRender(); return; }
  const doppia = (_lgMz.mezzi || []).find(m => m.targa === targa && m.id !== f.id);
  if (doppia) { _lgPa.errore = 'C\'è già un mezzo con targa ' + targa + '.'; _lgPaRender(); return; }
  const riga = {
    targa, marca_modello: t('marca_modello') || null, tipo: f.tipo || 'auto', alimentazione: t('alimentazione') || null,
    stato: f.stato || 'disponibile', proprieta: f.proprieta || 'noleggio', fornitore: t('fornitore') || null,
    carta_carburante: t('carta_carburante') || null, telepass: t('telepass') || null, sede: t('sede') || null,
    dotazioni: t('dotazioni') || null, note: t('note') || null,
    gomme_invernali: f.gomme_invernali === 'si' || f.gomme_invernali === true ? true : f.gomme_invernali === 'no' || f.gomme_invernali === false ? false : null,
  };
  const numeri = { posti: 'Posti', km_contratto: 'Km del contratto', tagliando_km: 'Prossimo tagliando (km)', km_attuali: 'Km attuali' };
  for (const k of Object.keys(numeri)) {
    const n = _lgMzInt(f[k]);
    if (n === undefined || (n != null && n < 0)) { _lgPa.errore = numeri[k] + ': numero non valido.'; _lgPaRender(); return; }
    riga[k] = n;
  }
  if (riga.posti != null && (riga.posti < 1 || riga.posti > 30)) { _lgPa.errore = 'Posti: fra 1 e 30.'; _lgPaRender(); return; }
  ['contratto_fine', 'scad_assicurazione', 'scad_bollo', 'scad_revisione', 'tagliando_data'].forEach(k => { riga[k] = t(k) || null; });
  const vecchio = f.id ? lgMezzo(f.id) : null;
  if (riga.km_attuali != null && (!vecchio || vecchio.km_attuali !== riga.km_attuali)) riga.km_letti_il = _lgMzOggi();
  _lgPa.salvando = true; _lgPa.errore = ''; _lgPaRender();
  try {
    let id = f.id;
    if (id) {
      const { error } = await _sbClient.from(LG_T_MEZZO).update(riga).eq('id', id);
      if (error) throw error;
    } else {
      const { data, error } = await _sbClient.from(LG_T_MEZZO).insert(riga).select('id').single();
      if (error) throw error;
      id = data.id;
    }
    sbLogActivity(f.id ? 'Logistica: mezzo modificato' : 'Logistica: mezzo creato', { id, targa });
    await lgMzCaricaMezzi(true);
    const cb = _lgPa && _lgPa.onScelta;
    if (cb && !f.id) { lgPaChiudi(); cb(id); }
    else if (_lgPa) { _lgPa.salvando = false; _lgPa.vista = 'lista'; _lgPaRender(); }
    lgRender();
    if (_lgMzA) _lgMzARender();
  } catch (e) {
    if (_lgPa) {
      _lgPa.salvando = false;
      _lgPa.errore = (e && e.code === '23505') ? 'C\'è già un mezzo con targa ' + targa + '.' : 'Errore nel salvataggio: ' + _lgMzErr(e);
      _lgPaRender();
    }
  }
}

async function lgPaAttiva(id) {
  const m = lgMezzo(id);
  if (!m || !lgPuoScrivere()) return;
  try {
    const { error } = await _sbClient.from(LG_T_MEZZO).update({ attivo: !m.attivo }).eq('id', id);
    if (error) throw error;
    sbLogActivity(m.attivo ? 'Logistica: mezzo disattivato' : 'Logistica: mezzo riattivato', { id, targa: m.targa });
    await lgMzCaricaMezzi(true);
    _lgPaRender();
    lgRender();
  } catch (e) { showAlertModal('Operazione non riuscita: ' + _lgMzErr(e)); }
}

async function lgPaElimina(id) {
  const m = lgMezzo(id);
  if (!m || !lgPuoScrivere()) return;
  if (!(await showConfirmAsync('Eliminare il mezzo ' + m.targa + '? Si può eliminare solo se non è mai stato assegnato; altrimenti disattivalo (resta lo storico per «Chi guidava?»).', 'Elimina'))) return;
  try {
    const { error } = await _sbClient.from(LG_T_MEZZO).delete().eq('id', id);
    if (error) {
      if (error.code === '23503') throw new Error('il mezzo è stato assegnato almeno una volta: disattivalo invece di eliminarlo.');
      throw error;
    }
    sbLogActivity('Logistica: mezzo eliminato', { id, targa: m.targa });
    await lgMzCaricaMezzi(true);
    _lgPaRender();
    lgRender();
  } catch (e) { showAlertModal('Impossibile eliminare: ' + _lgMzErr(e)); }
}

/* ----- Excel: modello, export, import ----- */

function _lgMzNormH(s) {
  return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}
function _lgMzCampoDiIntestazione(h) {
  const n = _lgMzNormH(h);
  if (!n) return null;
  const c = LG_MZ_COLONNE.find(x => _lgMzNormH(x[1]) === n || x[0].replace(/_/g, ' ') === n);
  if (c) return c[0];
  const a = Object.keys(LG_MZ_ALIAS).find(k => LG_MZ_ALIAS[k].indexOf(n) >= 0);
  return a || null;
}

/* Valore di una cella → { v } oppure { err }. v null = cella vuota. */
function _lgMzValore(tipo, raw) {
  if (raw == null || raw === '') return { v: null };
  if (typeof raw === 'string' && !raw.trim()) return { v: null };
  const s = typeof raw === 'string' ? raw.trim() : raw;
  const low = typeof s === 'string' ? _lgMzNormH(s) : '';
  if (tipo === 'testo') return { v: String(s).trim() };
  if (tipo === 'int') {
    const n = _lgMzInt(s);
    return n === undefined || n < 0 ? { err: 'numero non valido «' + s + '»' } : { v: n };
  }
  if (tipo === 'data') {
    let y, m, d;
    if (typeof s === 'number') {
      const p = XLSX.SSF.parse_date_code(s);
      if (!p) return { err: 'data non valida' };
      y = p.y; m = p.m; d = p.d;
    } else if (s instanceof Date) {
      y = s.getFullYear(); m = s.getMonth() + 1; d = s.getDate();
    } else {
      let x = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/.exec(s);
      if (x) { d = +x[1]; m = +x[2]; y = +x[3]; if (y < 100) y += 2000; }
      else if ((x = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s))) { y = +x[1]; m = +x[2]; d = +x[3]; }
      else return { err: 'data non valida «' + s + '»' };
    }
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return { err: 'data non valida «' + s + '»' };
    return { v: dt.toISOString().slice(0, 10) };
  }
  if (tipo === 'tipo') {
    if (/furgon|van|cassonat/.test(low)) return { v: 'furgone' };
    if (/fuoristrada|4x4|suv|pick ?up/.test(low)) return { v: 'fuoristrada' };
    if (/auto|vettura|berlina|station|utilitaria|monovolume/.test(low)) return { v: 'auto' };
    return { v: 'altro' };
  }
  if (tipo === 'proprieta') {
    if (/leas/.test(low)) return { v: 'leasing' };
    if (/nol|rent/.test(low)) return { v: 'noleggio' };
    if (/propr|aziendal/.test(low)) return { v: 'proprieta' };
    return { err: 'proprietà non riconosciuta «' + s + '» (proprietà / noleggio / leasing)' };
  }
  if (tipo === 'stato') {
    if (/offic|manuten|riparaz/.test(low)) return { v: 'officina' };
    if (/fuori|fermo|guasto|rott/.test(low)) return { v: 'fuori_servizio' };
    if (/dispon|attiv|ok|in uso|uso/.test(low)) return { v: 'disponibile' };
    return { err: 'stato non riconosciuto «' + s + '» (disponibile / officina / fuori servizio)' };
  }
  if (tipo === 'bool') {
    if (s === true || s === 1 || /^(si|s|x|yes|y|vero|true|1|ok)$/.test(low)) return { v: true };
    if (s === false || s === 0 || /^(no|n|falso|false|0)$/.test(low)) return { v: false };
    return { err: 'gomme invernali: scrivi sì o no' };
  }
  return { v: s };
}

function _lgMzUguali(a, b) {
  if (a == null && b == null) return true;
  return String(a) === String(b);
}

async function lgPaLeggiFile(file) {
  if (!_lgPa) return;
  if (typeof XLSX === 'undefined') { _lgPa.imp = { errore: 'Libreria Excel non caricata: ricarica la pagina.' }; _lgPaRender(); return; }
  try {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    let trovato = null;
    for (const nome of wb.SheetNames) {
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[nome], { header: 1, raw: true, defval: '' });
      for (let i = 0; i < Math.min(rows.length, 15); i++) {
        if ((rows[i] || []).some(h => _lgMzCampoDiIntestazione(h) === 'targa')) { trovato = { nome, rows, i }; break; }
      }
      if (trovato) break;
    }
    if (!trovato) { _lgPa.imp = { errore: 'Non trovo una riga di intestazione con la colonna «Targa» nei primi 15 righi di nessun foglio.' }; _lgPaRender(); return; }
    const testata = trovato.rows[trovato.i];
    const col = {};
    const mappate = [], ignorate = [];
    testata.forEach((h, j) => {
      const c = _lgMzCampoDiIntestazione(h);
      if (c && col[c] == null) { col[c] = j; mappate.push(String(h).trim()); }
      else if (String(h).trim()) ignorate.push(String(h).trim());
    });
    const tipi = {};
    LG_MZ_COLONNE.forEach(c => { tipi[c[0]] = c[2]; });
    const esistenti = {};
    (_lgMz.mezzi || []).forEach(m => { esistenti[m.targa] = m; });
    const viste = new Set();
    const righe = [];
    for (let i = trovato.i + 1; i < trovato.rows.length; i++) {
      const row = trovato.rows[i] || [];
      if (!row.some(x => String(x).trim())) continue;
      const r = { riga: i + 1, targa: _lgMzTarga(row[col.targa]), campi: {}, errori: [], cambi: [], esito: 'nuovo', id: null };
      Object.keys(col).forEach(c => {
        if (c === 'targa') return;
        const x = _lgMzValore(tipi[c], row[col[c]]);
        if (x.err) r.errori.push(x.err); else r.campi[c] = x.v;
      });
      if (r.targa.length < 2) { if (Object.values(r.campi).every(v => v == null)) continue; r.errori.unshift('targa mancante'); }
      else if (viste.has(r.targa)) r.errori.unshift('targa ripetuta nel file');
      viste.add(r.targa);
      if (r.errori.length) r.esito = 'errore';
      else if (esistenti[r.targa]) {
        const m = esistenti[r.targa];
        r.id = m.id;
        Object.keys(r.campi).forEach(c => {
          if (r.campi[c] != null && !_lgMzUguali(r.campi[c], m[c])) r.cambi.push((LG_MZ_COLONNE.find(x => x[0] === c) || [c, c])[1]);
        });
        r.esito = r.cambi.length ? 'aggiorna' : 'uguale';
      }
      righe.push(r);
    }
    _lgPa.imp = { nome: file.name, foglio: trovato.nome, righe, mappate, ignorate, colonne: Object.keys(col) };
  } catch (e) {
    _lgPa.imp = { errore: 'File non leggibile: ' + _lgMzErr(e) };
  }
  _lgPaRender();
}

async function lgPaImporta() {
  const imp = _lgPa && _lgPa.imp;
  if (!imp || !imp.righe || _lgPa.salvando) return;
  if (!lgPuoScrivere()) { showAlertModal('Il tuo ruolo non può modificare il parco auto.'); return; }
  const nuovi = imp.righe.filter(r => r.esito === 'nuovo');
  const agg = imp.righe.filter(r => r.esito === 'aggiorna');
  if (!nuovi.length && !agg.length) return;
  if (!(await showConfirmAsync('Importare ' + nuovi.length + ' mezzi nuovi e aggiornarne ' + agg.length + ' già presenti?', 'Importa'))) return;
  if (!_lgPa) return;
  _lgPa.salvando = true; _lgPa.errore = ''; _lgPaRender();
  const oggi = _lgMzOggi();
  let fatti = 0;
  const errori = [];
  try {
    if (nuovi.length) {
      // Stesse chiavi per tutte le righe (colonne del file + i campi con default), così
      // l'insert multiplo non mette null dove la tabella vuole un valore.
      const righe = nuovi.map(r => {
        const o = { targa: r.targa };
        imp.colonne.forEach(c => { if (c !== 'targa') o[c] = r.campi[c] == null ? null : r.campi[c]; });
        if (o.tipo == null) o.tipo = 'auto';
        if (o.proprieta == null) o.proprieta = 'noleggio';
        if (o.stato == null) o.stato = 'disponibile';
        o.km_letti_il = o.km_attuali != null ? oggi : null;
        return o;
      });
      for (let i = 0; i < righe.length; i += 100) {
        const { error } = await _sbClient.from(LG_T_MEZZO).insert(righe.slice(i, i + 100));
        if (error) throw error;
        fatti += Math.min(100, righe.length - i);
      }
    }
    for (const r of agg) {
      const o = {};
      Object.keys(r.campi).forEach(c => { if (r.campi[c] != null) o[c] = r.campi[c]; });
      if (o.km_attuali != null) o.km_letti_il = oggi;
      const { error } = await _sbClient.from(LG_T_MEZZO).update(o).eq('id', r.id);
      if (error) errori.push(r.targa + ': ' + _lgMzErr(error)); else fatti++;
    }
    sbLogActivity('Logistica: mezzi importati da Excel', { file: imp.nome, nuovi: nuovi.length, aggiornati: agg.length - errori.length, errori });
  } catch (e) {
    errori.push(_lgMzErr(e));
  }
  await lgMzCaricaMezzi(true).catch(() => {});
  lgRender();
  if (!_lgPa) return;
  _lgPa.salvando = false;
  if (errori.length) {
    _lgPa.errore = 'Importati ' + fatti + ', errori: ' + errori.join(' · ');
    _lgPaRender();
  } else {
    _lgPa.vista = 'lista'; _lgPa.tab = 'mezzi'; _lgPa.imp = null;
    _lgPaRender();
    undoToast('📥 ' + fatti + ' mezzi importati');
  }
}

function _lgMzCellaExcel(tipo, v, campo) {
  if (v == null || v === '') return '';
  if (tipo === 'data') return _lgMzData(v);
  if (tipo === 'bool') return v ? 'sì' : 'no';
  if (campo === 'proprieta') return LG_MZ_PROPRIETA[v] || v;
  if (campo === 'stato') return ({ disponibile: 'disponibile', officina: 'officina', fuori_servizio: 'fuori servizio' })[v] || v;
  return v;
}

function _lgMzScriviExcel(righe, nomeFile) {
  if (typeof XLSX === 'undefined') { showAlertModal('Libreria Excel non caricata: ricarica la pagina.'); return; }
  const ws = XLSX.utils.aoa_to_sheet([LG_MZ_COLONNE.map(c => c[1])].concat(righe));
  ws['!cols'] = LG_MZ_COLONNE.map(c => ({ wch: Math.max(12, c[1].length + 2) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Mezzi');
  XLSX.writeFile(wb, nomeFile);
}

function lgPaScaricaModello() {
  _lgMzScriviExcel([[
    'AB123CD', 'Fiat Doblò', 'furgone', 5, 'diesel', 'noleggio', 'Leasys', '30/06/2027', 120000, '7001 2345', 'TP-01',
    'treppiede, GPS', 'Perugia', 'disponibile', '31/03/2027', '31/01/2027', '15/05/2027', '01/04/2027', 90000, 62000, 'sì', 'esempio: cancella questa riga',
  ]], 'parco_auto_modello.xlsx');
}

function lgPaEsporta() {
  const lista = (_lgMz.mezzi || []).filter(m => _lgPa && _lgPa.filtro === 'spenti' ? !m.attivo : m.attivo);
  _lgMzScriviExcel(lista.map(m => LG_MZ_COLONNE.map(c => _lgMzCellaExcel(c[2], m[c[0]], c[0]))), 'parco_auto_' + _lgMzOggi() + '.xlsx');
}

/* ----- Aggiornamenti e tastiera ----- */

/* Da lgModaliOnDataChanged (dopo una rilettura, anche per Realtime). */
function lgMzOnDataChanged() {
  if (_lgMzA && !_lgMzA.salvando) _lgMzARender();
  if (_lgPa && _lgPa.vista === 'lista' && !_lgPa.salvando) _lgPaRender();
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const mr = document.getElementById('modal-root');
  if (mr && mr.innerHTML) return;
  if (_lgPa) { lgPaChiudi(); return; }
  if (_lgMzA) lgMzAChiudi();
});

Object.assign(HELP_TEXTS, {
  'lg-parco': 'Anagrafica dei mezzi (targa, posti, noleggio, carta carburante, Telepass, scadenze, km), con le scadenze dei prossimi giorni, «Chi guidava?» per le multe e l\'import/export Excel. Condivisa con tutti; scrive chi gestisce la logistica.',
  'lg-mz-assegna': 'Assegna un mezzo alla squadra per tutta la settimana mostrata, con gli autisti e i km. Propone i mezzi che la settimana prima avevano persone di questa squadra. Un mezzo sta con una sola squadra a settimana: sceglierne uno già assegnato lo sposta qui (dopo conferma). La Griglia non viene toccata.',
  'lg-mz-chip': 'Mezzo assegnato alla squadra per la settimana: clic per cambiare autisti, km, note o mezzo, o per toglierlo. In rosso se c\'è un avviso (scadenza, officina, autista non più nella squadra…): passa sopra per i dettagli.',
  'lg-pa-mezzi': 'Elenco dei mezzi con dove sta ognuno nella settimana mostrata in Logistica e le scadenze entro ' + LG_MZ_PREAVVISO_GG + ' giorni.',
  'lg-pa-scadenze': 'Assicurazione, bollo, revisione, tagliando (per data o per km) e fine noleggio, scadute o entro ' + LG_MZ_SCADENZE_TAB_GG + ' giorni, dalla più vicina.',
  'lg-pa-chi': 'Da targa e data trova la squadra che aveva il mezzo quella settimana, gli autisti indicati e chi lavorava quel giorno (dalla Griglia). Le assegnazioni sono per settimana: va confermato con la squadra. Non scrive nulla.',
  'lg-pa-import': 'Carica l\'Excel dei mezzi: riconosce le colonne per nome (almeno «Targa»), mostra un\'anteprima e poi inserisce i mezzi nuovi e aggiorna quelli con la stessa targa solo nelle celle piene. Non cancella mai mezzi.',
  'lg-pa-modello': 'Scarica un Excel vuoto con le colonne giuste e una riga di esempio, da compilare e reimportare.',
  'lg-pa-esporta': 'Scarica in Excel i mezzi mostrati, con le stesse colonne del modello (si può correggere e reimportare). Non scrive nulla.',
});
