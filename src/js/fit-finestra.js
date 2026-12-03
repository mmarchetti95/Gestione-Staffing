/* ===================== PAGINE A FINESTRA: UNA SOLA ZONA CHE SCORRE ===================== */
/* v18.355.0. Regola UX: in ogni vista scorre in verticale UNA sola zona. Prima molte pagine
   erano poco più alte della finestra (40–170 px) e avevano dentro un riquadro con un'altezza
   fissa che scorreva per conto suo (Controllo Produzione 600 px, Programmazione, Conformità,
   Operatori/Commesse, Logistica, Doppia week, Prestazioni): la rotellina scorreva prima il
   riquadro, poi all'improvviso la pagina, con due barre affiancate.

   Qui si misura, per la schermata visibile, quanto spazio resta davvero sotto header e banner
   e lo si scrive in due variabili CSS sulla schermata:
   - --sn-col-alto: altezza della colonna del menu laterale (.sn-col). Prima era
     100vh − header − 40 px e non contava la barra di stato e i margini: da sola allungava la
     pagina di ~45 px anche dove la tabella stava nello schermo.
   - --fit-alto: altezza del riquadro principale della vista (FIT_RIQUADRI, il primo visibile),
     calcolata in modo che la pagina finisca esattamente in fondo alla finestra. Le tabelle
     tengono le intestazioni ferme (sticky) dentro il riquadro, che resta l'unica zona che
     scorre. Il CSS usa la variabile con il vecchio valore come ripiego.
   Le variabili stanno sulla schermata (non sul riquadro) perché i riquadri vengono ricreati
   a ogni render e così ereditano subito l'altezza giusta. Si ricalcola quando cambiano
   finestra, header/banner, schermata o contenuto (ResizeObserver). Sotto FIT_MIN px il
   riquadro non si accorcia più: su finestre molto basse la pagina torna a scorrere.
   La Mappa ha il suo calcolo (mlAdattaAltezza in mappa-cerca.js) e qui è esclusa. */

const FIT_RIQUADRI = ['#cp-table-container', '#prg-scroll', '#pw-dw-scroll', '.prf-tw', '.lg-wrap', '.att-scroll', '.db-split', '.adm-split', '.adm-reg-scroll'];
const FIT_SCHERMATE = ['main', '#screen-weekly', '#screen-programmazione', '#screen-logistica', '#screen-admin'];
const FIT_MIN = 360;
let _fitRaf = 0;
let _fitObs = null;

function _fitVisibile(el) {
  return !!el && el.offsetParent !== null && el.getClientRects().length > 0;
}

function _fitImposta(el, nome, px) {
  const v = Math.floor(px) + 'px';   // per difetto: con i mezzi pixel la pagina usciva di 1 px
  if (el.style.getPropertyValue(nome) !== v) el.style.setProperty(nome, v);
}

function fitAdatta() {
  _fitRaf = 0;
  const sy = window.scrollY;
  FIT_SCHERMATE.forEach(sel => {
    const scr = document.querySelector(sel);
    if (!_fitVisibile(scr)) return;
    const sr = scr.getBoundingClientRect();
    const lay = scr.querySelector('.sn-layout');
    const conMenu = _fitVisibile(lay);
    // limite = fin dove può arrivare il contenuto perché la pagina finisca in fondo alla finestra
    let limite = window.innerHeight;
    if (conMenu) {
      const lr = lay.getBoundingClientRect();
      limite = window.innerHeight - (sr.bottom - lr.bottom);   // spazio sotto il layout (padding)
      const colAlto = Math.max(FIT_MIN, limite - (lr.top + sy));
      _fitImposta(scr, '--sn-col-alto', colAlto);
      _fitColonnaLibera(lay.querySelector('.sn-col'), colAlto);
    }
    let box = null;
    for (const s of FIT_RIQUADRI) {
      box = [...scr.querySelectorAll(s)].find(_fitVisibile) || null;
      if (box) break;
    }
    if (!box) return;
    // fondo del contenuto: il .sn-main (la colonna del menu non conta), altrimenti la schermata
    const main = conMenu ? box.closest('.sn-main') : null;
    const fondo = main ? main.getBoundingClientRect().bottom + sy : sr.bottom + sy;
    const alto = box.getBoundingClientRect().height + (limite - fondo);
    _fitImposta(scr, '--fit-alto', Math.max(FIT_MIN, alto));
  });
}

/* v18.371.0: la colonna del menu (.sn-col) è fissa e alta quanto lo spazio sotto l'header; se
   periodo + menu non ci stanno, prima scorreva per conto suo accanto alla pagina (due barre).
   Ora in quel caso diventa una colonna normale che scorre con la pagina (.sn-col-libera).
   L'altezza necessaria si misura dai figli, che non cambiano fra i due modi: niente oscillazioni. */
function _fitColonnaLibera(col, alto) {
  if (!col) return;
  let serve = 0, n = 0;
  [...col.children].forEach(c => { if (_fitVisibile(c)) { serve += c.getBoundingClientRect().height; n++; } });
  const gap = parseFloat(getComputedStyle(col).rowGap) || 0;
  serve += gap * Math.max(0, n - 1);
  const libera = serve > alto + 1;
  if (col.classList.contains('sn-col-libera') !== libera) col.classList.toggle('sn-col-libera', libera);
}

function fitRichiedi() {
  if (!_fitRaf) _fitRaf = requestAnimationFrame(fitAdatta);
}

/* Una sola volta, all'avvio: header, banner e schermate sono già nel DOM (lo script è in
   fondo alla pagina). */
function fitAggancia() {
  if (_fitObs) return;
  window.addEventListener('resize', fitRichiedi);
  if (typeof ResizeObserver !== 'function') { _fitObs = true; fitRichiedi(); return; }
  _fitObs = new ResizeObserver(fitRichiedi);
  ['app-header', 'sb-banner', 'readonly-banner', 'version-banner'].forEach(id => {
    const el = document.getElementById(id);
    if (el) _fitObs.observe(el);
  });
  // La schermata cambia altezza quando compare o cambia sottoscheda; il .sn-main quando
  // cambia ciò che sta sopra il riquadro (filtri, barre) anche se la colonna del menu,
  // più alta, tiene ferma l'altezza della schermata.
  FIT_SCHERMATE.forEach(sel => {
    const scr = document.querySelector(sel);
    if (!scr) return;
    _fitObs.observe(scr);
    scr.querySelectorAll('.sn-main').forEach(m => _fitObs.observe(m));
    // periodo e menu: se cambiano altezza la colonna può smettere/tornare a starci (v18.371.0)
    scr.querySelectorAll('.sn-col > *').forEach(c => _fitObs.observe(c));
  });
}

fitAggancia();
