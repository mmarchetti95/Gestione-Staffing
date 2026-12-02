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
