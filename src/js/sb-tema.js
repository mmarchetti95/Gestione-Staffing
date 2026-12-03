/* ===================== STILE DELL'APP (admin) ===================== */
// Dalla v18.360.0 l'admin sceglie lo stile grafico per tutti dal pulsante «🎨 Stile»:
// '' = attuale (teal), 'eagle' = colori e caratteri del sito Eagleprojects.
// Condiviso nella tabella Supabase app_impostazioni (riga chiave 'tema', valore
// { tema }; RLS: tutti leggono, solo admin scrive), con canale Realtime proprio, così
// cambia subito anche a chi ha l'app aperta. Il tema è solo l'attributo data-tema su
// <html>: i colori vengono dai token in src/head.html (html[data-tema="eagle"]).
// localStorage.app_tema è solo la copia dell'ultimo valore visto, letta dallo script nel
// <head> prima del primo disegno (niente sfarfallio, anche sulla schermata di login).
const SB_TEMA_TABLE = 'app_impostazioni';
const SB_TEMA_CHIAVE = 'tema';
const SB_TEMI = ['', 'eagle'];

const _sbTema = { tema: '', da: null, il: null, channel: null, salvando: false };

function sbTemaApplica(tema) {
  const t = SB_TEMI.includes(tema) ? tema : '';
  _sbTema.tema = t;
  if (t) document.documentElement.setAttribute('data-tema', t);
  else document.documentElement.removeAttribute('data-tema');
  try { if (t) localStorage.setItem('app_tema', t); else localStorage.removeItem('app_tema'); } catch (e) {}
  sbTemaRender();
}

// Colore risolto di un token del tema (es. '--accent'), per chi non può usare var():
// percorsi Leaflet (attributi SVG), canvas. Fallback se il token non c'è.
function temaColore(token, fallback) {
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
    if (v) return v;
  } catch (e) {}
  return fallback || '#0d9488';
}

async function sbTemaLoad() {
  if (!_sbClient) return;
  try {
    const { data, error } = await _sbClient.from(SB_TEMA_TABLE)
      .select('valore, aggiornato_da, aggiornato_il').eq('chiave', SB_TEMA_CHIAVE).maybeSingle();
    if (error) throw error;
    _sbTema.da = data ? data.aggiornato_da : null;
    _sbTema.il = data ? data.aggiornato_il : null;
    sbTemaApplica(data && data.valore ? (data.valore.tema || '') : '');
  } catch (e) {
    // Tabella assente o rete: resta lo stile già applicato dal <head> (ultimo visto).
    console.warn('Stile app: caricamento fallito', e);
  }
}

function sbTemaSubscribe() {
  if (_sbTema.channel || !_sbClient) return;
  try {
    _sbTema.channel = _sbClient.channel('app-impostazioni')
      .on('postgres_changes', { event: '*', schema: 'public', table: SB_TEMA_TABLE }, () => { sbTemaLoad(); })
      .subscribe();
  } catch (e) { console.warn('Realtime stile app:', e); }
}

function sbTemaUnsubscribe() {
  if (!_sbTema.channel) return;
  try { _sbClient.removeChannel(_sbTema.channel); } catch (e) {}
  _sbTema.channel = null;
  // Allo logout resta lo stile corrente (la schermata di login lo mostra come prima).
}

function sbTemaApri() {
  if (!sbIsAdmin()) return;
  document.getElementById('sb-tema-modal').style.display = 'flex';
  sbTemaRender();
  sbTemaLoad();
}

function sbTemaChiudi() {
  const m = document.getElementById('sb-tema-modal');
  if (m) m.style.display = 'none';
}

function sbTemaRender() {
  const m = document.getElementById('sb-tema-modal');
  if (!m || m.style.display !== 'flex') return;
  m.querySelectorAll('.sb-tema-opz').forEach(b => {
    b.classList.toggle('on', (b.dataset.tema || '') === _sbTema.tema);
    b.disabled = _sbTema.salvando;
  });
  const info = document.getElementById('sb-tema-info');
  if (!info) return;
  if (_sbTema.salvando) { info.textContent = 'Salvataggio…'; return; }
  let s = '';
  if (_sbTema.il) {
    try { s = 'Ultima modifica: ' + new Date(_sbTema.il).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' }); } catch (e) {}
    if (_sbTema.da) s += ' da ' + _sbTema.da;
  }
  info.textContent = s;
}

async function sbTemaScegli(tema) {
  if (!sbIsAdmin() || _sbTema.salvando) return;
  tema = SB_TEMI.includes(tema) ? tema : '';
  if (tema === _sbTema.tema) return;
  const nome = tema === 'eagle' ? 'Eagleprojects' : 'Attuale';
  if (!await showConfirmAsync('Applicare lo stile «' + nome + '» a tutti gli utenti? Cambia subito anche a chi ha l\'app aperta.', 'Applica a tutti')) return;
  const prima = _sbTema.tema;
  _sbTema.salvando = true;
  sbTemaRender();
  try {
    const { error } = await _sbClient.from(SB_TEMA_TABLE)
      .upsert({ chiave: SB_TEMA_CHIAVE, valore: { tema }, aggiornato_da: _sbUser?.email || null, aggiornato_il: new Date().toISOString() }, { onConflict: 'chiave' });
    if (error) throw error;
    _sbTema.da = _sbUser?.email || null;
    _sbTema.il = new Date().toISOString();
    _sbTema.salvando = false;
    sbTemaApplica(tema);
    sbLogActivity('Stile app cambiato', { da: prima || 'attuale', a: tema || 'attuale' });
  } catch (e) {
    _sbTema.salvando = false;
    sbTemaRender();
    showAlertModal('Impossibile salvare lo stile: ' + (e.message || e));
  }
}
