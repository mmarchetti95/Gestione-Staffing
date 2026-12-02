/* ===================== MENU LATERALE DELLE SOTTOCATEGORIE ===================== */
/* Dalla v18.342.0 le sottocategorie di una schermata stanno in un menu verticale a
   sinistra (.sn-side dentro .sn-layout, stili in src/head.html) invece che in una barra
   orizzontale: in cima il periodo (anno o settimana), che vale per tutte le
   sottocategorie, sotto le voci .sn-item (quella aperta ha .on). Ogni schermata tiene la
   propria logica di cambio sottocategoria (Dashboard: dbSwitchTab); qui c'è solo ciò che è
   comune, cioè «Riduci»: il menu con le sole icone, uguale per tutte le schermate e
   ricordato da questo browser (localStorage.sn_ridotto, classe html.sn-ridotto). */

(function () {
  try { if (localStorage.getItem('sn_ridotto') === '1') document.documentElement.classList.add('sn-ridotto'); } catch (_) {}
})();

function snRiduciToggle() {
  const rid = document.documentElement.classList.toggle('sn-ridotto');
  try { localStorage.setItem('sn_ridotto', rid ? '1' : '0'); } catch (_) {}
  snAggiornaRiduci();
  // Mappe e tabelle che misurano la propria larghezza devono accorgersi del nuovo spazio.
  window.dispatchEvent(new Event('resize'));
}

/* Testo d'aiuto del bottone «Riduci» secondo lo stato attuale (anche all'avvio). */
function snAggiornaRiduci() {
  const rid = document.documentElement.classList.contains('sn-ridotto');
  document.querySelectorAll('.sn-riduci').forEach(b => {
    b.title = rid ? 'Mostra il menu con i nomi delle sezioni' : 'Riduci il menu alle sole icone';
    b.setAttribute('aria-label', b.title);
  });
}

/* ---- Animazioni di navigazione (v18.357.0, CSS in fondo allo <style> di src/head.html) ----
   Partono solo da qui, su un cambio vero di schermata/sottosezione: mai da regole CSS che
   scattano a ogni ridisegno (pwRender, sync di un collega, cambio settimana), che farebbero
   lampeggiare la pagina. */
function snAnimaEntrata(el, classe) {
  if (!el) return;
  const c = classe || 'sn-entra';
  el.classList.remove(c);
  void el.offsetWidth;   // riavvia l'animazione se la classe c'era già
  el.classList.add(c);
  const fine = ev => {
    if (ev.target !== el) return;   // animationend risale dai figli (es. puntini dell'assistente)
    el.classList.remove(c);
    el.removeEventListener('animationend', fine);
  };
  el.addEventListener('animationend', fine);
}

/* Evidenziazione che scivola fra le voci del menu laterale: uno <span class="sn-ind"> per
   ogni .sn-nav, spostato sotto la voce attiva (.on o .active, chiunque la imposti). Le
   schermate cambiano la voce attiva ciascuna a modo suo (dbSwitchTab, pwSwitchTab,
   mlSetFonte…), quindi qui si osservano le classi delle voci invece di toccare quelle
   funzioni. Se il menu era nascosto (schermata chiusa) o non c'è voce attiva, la prima
   posizione si prende senza animazione (.sn-ind-fermo), così non scivola dall'alto. */
function snIndicatoreAggiorna(nav) {
  const ind = nav.querySelector(':scope > .sn-ind');
  if (!ind) return;
  const on = Array.from(nav.querySelectorAll(':scope > .sn-item'))
    .find(b => (b.classList.contains('on') || b.classList.contains('active')) && b.offsetParent !== null);
  if (!on || !nav.offsetWidth) { nav.classList.remove('sn-ind-ok'); return; }
  const fermo = !nav.classList.contains('sn-ind-ok');
  if (fermo) nav.classList.add('sn-ind-fermo');
  ind.style.transform = 'translateY(' + on.offsetTop + 'px)';
  ind.style.height = on.offsetHeight + 'px';
  nav.classList.add('sn-ind-ok');
  if (fermo) { void ind.offsetWidth; nav.classList.remove('sn-ind-fermo'); }
}

function snIndicatoreInit() {
  document.querySelectorAll('.sn-nav').forEach(nav => {
    if (nav.querySelector(':scope > .sn-ind')) return;
    const ind = document.createElement('span');
    ind.className = 'sn-ind';
    ind.setAttribute('aria-hidden', 'true');
    nav.prepend(ind);
    let attesa = false;
    const pianifica = () => {
      if (attesa) return;
      attesa = true;
      requestAnimationFrame(() => { attesa = false; snIndicatoreAggiorna(nav); });
    };
    new MutationObserver(rec => {
      if (rec.some(r => r.target !== ind)) pianifica();
    }).observe(nav, { subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
    if (typeof ResizeObserver === 'function') new ResizeObserver(pianifica).observe(nav);
    snIndicatoreAggiorna(nav);
  });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', snIndicatoreInit);
else snIndicatoreInit();
