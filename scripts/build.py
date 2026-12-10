#!/usr/bin/env python3
"""Rigenera index.html concatenando src/head.html + src/js/*.js (nell'ordine
di questo elenco) + src/tail.html.

USO:
    python3 scripts/build.py

L'ordine qui sotto conta: riproduce esattamente l'ordine con cui il codice
compariva nel vecchio blocco <script> unico, quindi anche l'ordine di
registrazione dei due handler DOMContentLoaded (dashboard prima, poi
pianificazione settimanale). Aggiungere un file nuovo = aggiungerlo a questa
lista nel punto giusto.
"""
import os

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(REPO, 'src')
JS_DIR = os.path.join(SRC, 'js')

JS_FILES = [
    'config.js',
    'egress-contatore.js',
    'sb-admin.js',
    'sb-funzioni.js',
    'sb-aree.js',
    'sb-tema.js',
    'storage-utils.js',
    'staffing-ferie.js',
    'undo-history.js',
    'dashboard-undo.js',
    'dashboard-kpi.js',
    'dashboard-operatori.js',
    'dashboard-attestati.js',
    'dashboard-limitazioni.js',
    'dashboard-anagrafica-import.js',
    'dashboard-commesse.js',
    'dashboard-fornitori.js',
    'dashboard-assegnazioni.js',
    'dashboard-staffing-aggiungi.js',
    'dashboard-crud-helpers.js',
    'dashboard-gap-riconc.js',
    'dashboard-import-export.js',
    'dashboard-gantt.js',
    'dashboard-commessa-attiva.js',
    'commessa-attivita.js',
    'operatori-tipi-wo.js',
    'dashboard-dpi-admin.js',
    'dashboard-staffing-celle.js',
    'dashboard-dettaglio-mese.js',
    'side-nav.js',
    'fit-finestra.js',
    'dashboard-schede.js',
    'cerca-globale.js',
    'dashboard-alerts-render.js',
    'weekly-mail-core.js',
    'weekly-ferie-import.js',
    'weekly-ferie-massiva.js',
    'weekly-festivi.js',
    'weekly-operatore-modal.js',
    'weekly-popover-stats.js',
    'weekly-clipboard-cantiere.js',
    'weekly-strumenti.js',
    'weekly-strumenti-jira.js',
    'weekly-jira-subtask.js',
    'weekly-jira-subtask-db.js',
    'jira-struttura-comune.js',
    'weekly-nav.js',
    'weekly-doppiaweek.js',
    'weekly-collapse-cp.js',
    'produzione-core.js',
    'produzione-orari-jira.js',
    'qfield-utenti.js',
    'produzione-report.js',
    'produzione-board.js',
    'produzione-qualita-dato.js',
    'produzione-mysond.js',
    'produzione-scorciatoie.js',
    'produzione-anomalie-core.js',
    'produzione-anomalie.js',
    'produzione-anomalie-ignorate.js',
    'produzione-anomalie-solleciti.js',
    'produzione-anomalie-pdf.js',
    'produzione-timeline.js',
    'produzione-timeline-worklog.js',
    'produzione-timeline-copia.js',
    'produzione-stato-giornata.js',
    'produzione-copia-worklog.js',
    'produzione-worklog-transizioni.js',
    'produzione-fornitori-worklog.js',
    'geo-comune.js',
    'weekly-mappa.js',
    'weekly-spostamenti.js',
    'weekly-ricerca-squadre.js',
    'autoplan-solver.js',
    'autoplan-squadre.js',
    'weekly-autoplan.js',
    'weekly-autoplan-wizard.js',
    'weekly-autoplan-chat.js',
    'weekly-meteo.js',
    'weekly-regione-cantiere.js',
    'weekly-note-variazioni.js',
    'weekly-jira-check.js',
    'weekly-jira-bonifica.js',
    'weekly-chiusura.js',
    'weekly-undo.js',
    'weekly-guida.js',
    'meteo-storico.js',
    'mappa-live.js',
    'avanzamento-comuni.js',
    'controllo-cache.js',   # dopo avanzamento-comuni.js: usa AV_COLONNE al caricamento
    'prestazioni-core.js',
    'prestazioni.js',
    'programmazione.js',
    'programmazione-colonne.js',
    'programmazione-import.js',
    'programmazione-dashboard.js',
    'programmazione-filtri.js',
    'programmazione-menu-colonna.js',
    'mappa-programmazione.js',
    'mappa-domicili.js',
    'mappa-percorso.js',
    'mappa-cerca.js',
    'logistica.js',
    'logistica-modali.js',
    'logistica-cerca.js',
    'logistica-mezzi.js',
    'admin.js',
    'admin-utenti.js',
    'admin-aree.js',
    'admin-registro.js',
    'admin-manutenzione.js',
    'diario.js',
    'ai-assistant.js',
]


def build_bytes():
    """Ritorna il contenuto di index.html così come lo produrrebbe la build,
    senza scrivere su disco. Usato anche da smoke_test.py per verificare che
    index.html sia allineato a src/."""
    parts = []
    with open(os.path.join(SRC, 'head.html'), 'rb') as f:
        parts.append(f.read())
    for name in JS_FILES:
        path = os.path.join(JS_DIR, name)
        if not os.path.isfile(path):
            raise SystemExit(f"File mancante: {path}")
        with open(path, 'rb') as f:
            parts.append(f.read())
    with open(os.path.join(SRC, 'tail.html'), 'rb') as f:
        parts.append(f.read())
    return b''.join(parts)


def main():
    data = build_bytes()
    out_path = os.path.join(REPO, 'index.html')
    with open(out_path, 'wb') as f:
        f.write(data)
    print(f"index.html rigenerato ({len(data)} byte) da {len(JS_FILES)} file in src/js/")


if __name__ == '__main__':
    main()
