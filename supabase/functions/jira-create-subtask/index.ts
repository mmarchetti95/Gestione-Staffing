// supabase/functions/jira-create-subtask/index.ts
//
// Edge Function: crea sottotask Jira a partire dalla pianificazione della
// Griglia settimanale. Per ogni item: risolve l'accountId dell'operatore da
// email (assegnabile al progetto specifico), verifica se sotto il Task
// indicato esiste gia' un sottotask assegnato a quell'operatore PER LO STESSO
// GIORNO (idempotenza — vedi findExistingDailySubtask; per gli item senza
// "data", la stessa week: findExistingSubtask) e, solo se manca, lo crea.
// Con dryRun:true fa solo il check di esistenza (usato per l'anteprima prima
// della conferma utente).
//
// Un secondo mode ("fields") espone i campi extra (Data di scadenza, Stima
// originale, Activity Type, Target Production, Production Weight (%), Start
// date pianificato, Tempo Team) che su alcuni progetti sono obbligatori in
// creazione ma NON sono segnalati come required=true da /issue/createmeta
// (limite noto di questa istanza Jira, verificato empiricamente: createmeta li
// marca required=false ma la POST /issue li rifiuta con "Inserire: <campo>").
// Il frontend li mostra come form con un sample precompilato, editabile,
// prima della creazione reale — vedi weekly-jira-subtask.js.
//
// SECRET RICHIESTI (gli stessi delle altre funzioni Jira):
//   JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN
// ENV OPZIONALE:
//   JIRA_SUBTASK_ISSUETYPE  (default "Sottotask")
//
// Contratto richiesta (POST, JSON) — creazione:
//   { "items": [
//       { "projectKey": "W07R", "taskKey": "W07R-45",
//         "operatorEmail": "mrossi@eagleprojects.it",
//         "summary": "Rilievo GPS - Ivrea - Rossi - Week 37 - Gio 10/09/2026",
//         "data": "2026-09-10",       // giorno del sottotask (v18.229.0); senza, regola settimanale "Week N"
//         "duedate": "2026-09-10", "startDatePianificato": "2026-09-10",  // opzionali, per-item
//         "targetProduction": 12,     // opzionale, ereditato dal Task padre lato client
//         "productionWeight": 0.5,    // opzionale, per-Task, normalizzato a 1 (0.5 = 50%); il client converte dalla % mostrata in UI
//         "activityType": "14500" },  // opzionale, per attivita' della Griglia (v18.182.0), prevale su extraFields.activityType
//       ...
//     ],
//     "dryRun": false,
//     "recalcWeights": true,  // opzionale, vedi "Ricalcolo Production Weight" sotto
//     "week": 37,   // usata SOLO per il controllo anti-duplicati (vedi sotto)
//     "extraFields": { "duedate": "2026-09-02", "originalEstimate": "8h",
//                       "activityType": "14500",
//                       "startDatePianificato": "2026-08-31", "tempoTeam": "55",
//                       "rework": "20778" } }   // id opzione di «Rework» (True/False), da mode "fields"
//
// NB: targetProduction, productionWeight e activityType sono per-item (un
// batch puo' includere piu' Task/comuni/attivita' diversi, ciascuno col
// proprio Target Production ereditato, col proprio numero di operatori,
// quindi peso diverso, e col proprio Activity Type) — a differenza degli
// altri extraFields, condivisi da tutto il batch.
//
// Contratto risposta (JSON) — creazione:
//   { "results": [
//       { "taskKey", "operatorEmail", "status": "created"|"already_exists"|"would_create"|"error",
//         "key"?, "url"?, "message"?,
//         "transizione"?,     // solo se "created" ma non portato in TO DO: motivo (v18.241.0)
//         "codice"?, "projectKey"? },  // "non_assegnabile" (v18.245.0), vedi mode "aggiungiUtenti"
//       ...
//     ],
//     "weights"?: { "<taskKey>": { ... } } }   // solo con recalcWeights
//
// Ricalcolo Production Weight (recalcWeights:true, v18.199.0): il peso e'
// normalizzato a 1 (0.5 = 50%) e va diviso su TUTTI i sottotask del Task, non
// solo su quelli del batch — altrimenti aggiungendo un sottotask a un Task che
// ne ha gia' due il totale superava il 100%.
//   - dryRun: weights[taskKey] = { esistenti, nuovi, totale, peso } con
//     esistenti = sottotask gia' sotto il Task, nuovi = item "would_create".
//   - creazione: per ogni Task con almeno un sottotask creato, peso = 1/totale
//     scritto su TUTTI i suoi sottotask (anche quelli gia' esistenti):
//     weights[taskKey] = { totale, peso, aggiornati, errori: [{ key, message }] }.
// I sottotask del Task si leggono dal campo "subtasks" del Task (non dalla
// ricerca JQL, il cui indice puo' non vedere ancora un sottotask appena creato).
//
// Sottotask GIORNALIERI (v18.229.0): un sottotask per operatore + cantiere +
// attivita' + giorno. L'item porta "data" ("2026-10-29") e, se il progetto ha i
// campi, "duedate"/"startDatePianificato" (= data) e "originalEstimate", che
// prevalgono sugli extraFields condivisi. L'anti-duplicati per un item con
// "data" non usa piu' "Week N": legge i sottotask dell'operatore sotto il Task
// (una ricerca per coppia Task+assegnatario, riusata da tutti i giorni dello
// stesso batch) e cerca quello di quel giorno — vedi findExistingDailySubtask.
// Un item senza "data" (client meno recenti) segue la regola settimanale.
//
// Contratto richiesta — ricalcolo Production Weight separato (v18.229.0):
//   { "mode": "recalcWeights", "taskKey": "W07R-45", "createdKeys": ["W07R-120", ...] }
// Contratto risposta: { "weights": { "W07R-45": { totale, peso, aggiornati, errori } } }
// Il client crea i sottotask a blocchi (una chiamata ogni ~20) senza recalcWeights
// e ricalcola qui, una volta per Task, alla fine: con i giornalieri un Task ha
// molti sottotask e riscriverli tutti a ogni blocco sforava i tempi.
//
// Contratto richiesta — scoperta campi extra:
//   { "mode": "fields", "projectKey": "W07R" }
// Contratto risposta:
//   { "fields": [ { "key", "extraKey", "name", "type", "allowedValues"? }, ... ] }
// (solo i campi tra quelli noti che esistono davvero per quel progetto/issuetype)
//
// KPI_Quantità target (v18.229.0): l'item puo' portare "kpiTarget" (numero, il target
// giornaliero dell'operatore calcolato lato client dal catalogo attivita' della commessa:
// target della squadra diviso i presenti). Il campo non ha un id fisso: si cerca per nome
// fra i campi dello screen di creazione dei sottotask del progetto (stesso confronto
// tollerante di jira-update-production per "KPI_Quantità lavorata"); in mode "fields"
// compare come extraKey "kpiTarget". Se il progetto non lo ha, l'item va in errore invece
// di creare un sottotask senza target.
//
// Operatori non assegnabili (v18.245.0): l'errore di un item il cui operatore non e'
// assegnabile sul progetto porta codice "non_assegnabile" (+ projectKey). Il client
// propone allora di aggiungerli allo spazio Jira con il ruolo «Space User» e, dopo
// conferma, chiama:
//   { "mode": "aggiungiUtenti", "utenti": [{ "projectKey", "operatorEmail" }, ...],
//     "contesto"?: { anno, week, commessa } }   // solo per il log
// Risposta: { "ruolo": "Space User", "risultati": [{ projectKey, operatorEmail,
//   esito: "aggiunto" | "gia_assegnabile" | "non_trovato" | "errore",
//   assegnabile?: boolean, messaggio? }] }
// Solo admin e responsabile (ruolo letto dall'utente Supabase). L'account Jira si cerca
// per email fra tutti gli utenti del sito: chi non ha un account va invitato a mano da
// un amministratore Jira. Serve che l'account di servizio possa gestire i membri dello
// spazio («Administer Projects»). Dopo l'aggiunta l'assegnabilita' si ricontrolla: un
// ruolo che nello schema permessi non da' «Assignable User» non basta, e lo si dice.
// Le aggiunte riuscite vanno in activity_log (service_role).
//
// Tempo Team (customfield_10602) e' un campo del plugin Tempo: i team vivono
// in Tempo, non in Jira, e createmeta non ne restituisce le voci (per questo
// il frontend mostrava un campo di testo in cui digitare l'id numerico). Le
// voci si ricavano dai valori gia' presenti sui ticket esistenti (prima del
// progetto, poi di tutta l'istanza) — vedi fetchTempoTeamValues. Un team mai
// usato su nessun ticket non compare: in quel caso resta il campo di testo.

import { createClient } from "npm:@supabase/supabase-js@2";

const JIRA_BASE_URL      = (Deno.env.get("JIRA_BASE_URL")  || "").replace(/\/+$/, "");
const JIRA_EMAIL         =  Deno.env.get("JIRA_EMAIL")     || "";
const JIRA_API_TOKEN     =  Deno.env.get("JIRA_API_TOKEN") || "";
const SUBTASK_ISSUETYPE  =  Deno.env.get("JIRA_SUBTASK_ISSUETYPE") || "Sottotask";
const RUOLO_SPAZIO       =  Deno.env.get("JIRA_RUOLO_SPAZIO") || "Space User";
const SUPABASE_URL       =  Deno.env.get("SUPABASE_URL") || "";
const SERVICE_ROLE_KEY   =  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

// Campi extra noti che su questa istanza Jira possono essere obbligatori in
// creazione senza che createmeta lo segnali correttamente (vedi commento in
// testa al file). Chiave = customfield/system key Jira, extraKey = chiave
// usata nel payload extraFields lato frontend.
const KNOWN_EXTRA_FIELDS = [
  { key: "duedate",             extraKey: "duedate" },
  { key: "timetracking",        extraKey: "originalEstimate" },
  { key: "customfield_10402",   extraKey: "activityType" },
  { key: "customfield_11280",   extraKey: "targetProduction" },
  { key: "customfield_13027",   extraKey: "productionWeight" },
  { key: "customfield_13093",   extraKey: "startDatePianificato" },
  { key: "customfield_10602",   extraKey: "tempoTeam" },
  // Rework (v18.385.0): radio button True/False, di default False su Jira. Valori da createmeta.
  { key: "customfield_13308",   extraKey: "rework" },
];

const TEMPO_TEAM_FIELD = "customfield_10602";

const KPI_TARGET_FIELD_NAME = "KPI_Quantità target";

// Confronto tollerante a maiuscole, accenti e "_"/spazi: il nome e' digitato a mano su Jira.
function normNome(s: string): string {
  return String(s || "").normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/[_\s]+/g, " ").trim().toLowerCase();
}
const START_DATE_FIELD = "customfield_13093";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

function jiraAuthHeader(): string {
  return "Basic " + btoa(`${JIRA_EMAIL}:${JIRA_API_TOKEN}`);
}

async function jiraGet(path: string): Promise<Response> {
  return fetch(`${JIRA_BASE_URL}${path}`, {
    method: "GET",
    headers: { Authorization: jiraAuthHeader(), Accept: "application/json" },
  });
}

async function jiraPost(path: string, body: unknown): Promise<Response> {
  return fetch(`${JIRA_BASE_URL}${path}`, {
    method: "POST",
    headers: {
      Authorization: jiraAuthHeader(),
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

async function jiraPut(path: string, body: unknown): Promise<Response> {
  return fetch(`${JIRA_BASE_URL}${path}`, {
    method: "PUT",
    headers: {
      Authorization: jiraAuthHeader(),
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

function jqlEscape(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

// Risolve l'accountId di un operatore SOLO tra gli utenti assegnabili al
// progetto indicato (non la ricerca utenti globale) — una email puo' matchare
// un account Jira esistente ma non autorizzato/assegnabile su quel
// progetto specifico, il che faceva fallire la creazione con un errore Jira
// poco chiaro ("Utente '...' non puo' essere assegnato ai ticket").
async function resolveAssignableAccountId(
  email: string,
  projectKey: string,
  cache: Map<string, string | null>,
): Promise<string | null> {
  const cacheKey = `${projectKey}::${email}`;
  if (cache.has(cacheKey)) return cache.get(cacheKey)!;
  const res = await jiraGet(`/rest/api/3/user/assignable/search?project=${encodeURIComponent(projectKey)}&query=${encodeURIComponent(email)}&maxResults=2`);
  if (!res.ok) { cache.set(cacheKey, null); return null; }
  const users = await res.json();
  if (!Array.isArray(users) || users.length === 0) { cache.set(cacheKey, null); return null; }
  const exact = users.find((u: any) => (u.emailAddress || "").toLowerCase() === email.toLowerCase());
  const chosen = exact || users[0];
  const accountId = chosen?.accountId || null;
  cache.set(cacheKey, accountId);
  return accountId;
}

/* ----- Aggiunta allo spazio Jira (mode "aggiungiUtenti", v18.245.0) ----- */

// Messaggio leggibile da una risposta Jira d'errore.
async function jiraErrText(res: Response): Promise<string> {
  let det = "";
  try {
    const j = await res.json();
    det = [...(j.errorMessages || []), ...Object.values(j.errors || {})].join(" ");
  } catch { /* corpo vuoto */ }
  return `HTTP ${res.status}${det ? " · " + det : ""}`;
}

// Account Jira (persona, non app) con quell'email fra tutti gli utenti del sito. Con
// l'email nascosta dalla privacy del profilo vale l'unico candidato restituito.
async function findAccountByEmail(email: string): Promise<{ accountId?: string; errore?: string }> {
  const res = await jiraGet(`/rest/api/3/user/search?query=${encodeURIComponent(email)}&maxResults=10`);
  if (!res.ok) return { errore: `ricerca utente Jira fallita: ${await jiraErrText(res)}` };
  const users = (await res.json() || []).filter((u: any) => u?.accountType === "atlassian");
  const exact = users.filter((u: any) => String(u.emailAddress || "").toLowerCase() === email.toLowerCase());
  const pool = exact.length ? exact : users;
  if (!pool.length) return {};
  if (pool.length > 1) return { errore: `più account Jira corrispondono a ${email}: aggiungerlo a mano` };
  if (pool[0].active === false) return { errore: `l'account Jira di ${email} è disattivato` };
  return { accountId: String(pool[0].accountId) };
}

// Id del ruolo RUOLO_SPAZIO nel progetto (dalla mappa nome -> URL .../role/<id>).
async function findRuoloSpazio(projectKey: string): Promise<{ id?: string; errore?: string }> {
  const res = await jiraGet(`/rest/api/3/project/${encodeURIComponent(projectKey)}/role`);
  if (!res.ok) return { errore: `lettura dei ruoli di ${projectKey} fallita: ${await jiraErrText(res)}` };
  const ruoli = await res.json() || {};
  const nome = Object.keys(ruoli).find((n) => normNome(n) === normNome(RUOLO_SPAZIO));
  const id = nome ? (String(ruoli[nome]).match(/\/role\/(\d+)\/?$/) || [])[1] : "";
  if (!id) return { errore: `ruolo «${RUOLO_SPAZIO}» non trovato in ${projectKey} (ruoli: ${Object.keys(ruoli).join(", ") || "nessuno"})` };
  return { id };
}

type EsitoAggiunta = {
  projectKey: string; operatorEmail: string;
  esito: "aggiunto" | "gia_assegnabile" | "non_trovato" | "errore";
  assegnabile?: boolean; messaggio?: string;
};

async function aggiungiAlloSpazio(
  projectKey: string, email: string, ruoliCache: Map<string, { id?: string; errore?: string }>,
): Promise<EsitoAggiunta> {
  const base = { projectKey, operatorEmail: email };
  if (await resolveAssignableAccountId(email, projectKey, new Map())) {
    return { ...base, esito: "gia_assegnabile", assegnabile: true };
  }
  const acc = await findAccountByEmail(email);
  if (acc.errore) return { ...base, esito: "errore", messaggio: acc.errore };
  if (!acc.accountId) {
    return { ...base, esito: "non_trovato", messaggio: `nessun account Jira con l'email ${email}: va invitato sul sito Jira da un amministratore` };
  }
  if (!ruoliCache.has(projectKey)) ruoliCache.set(projectKey, await findRuoloSpazio(projectKey));
  const ruolo = ruoliCache.get(projectKey)!;
  if (ruolo.errore) return { ...base, esito: "errore", messaggio: ruolo.errore };

  const res = await jiraPost(`/rest/api/3/project/${encodeURIComponent(projectKey)}/role/${ruolo.id}`, { user: [acc.accountId] });
  if (!res.ok) {
    const det = await jiraErrText(res);
    // "già membro del ruolo": non e' un errore, si va al ricontrollo dell'assegnabilita'.
    if (!(res.status === 400 && /already|gi[aà]/i.test(det))) {
      const perm = res.status === 401 || res.status === 403
        ? ` — l'account di servizio Jira non può gestire i membri di ${projectKey} (serve «Administer Projects»)` : "";
      return { ...base, esito: "errore", messaggio: `aggiunta al ruolo «${RUOLO_SPAZIO}» fallita: ${det}${perm}` };
    }
  }
  // Il permesso puo' arrivare con un attimo di ritardo: un secondo tentativo.
  let assegnabile = !!(await resolveAssignableAccountId(email, projectKey, new Map()));
  if (!assegnabile) {
    await new Promise((r) => setTimeout(r, 1500));
    assegnabile = !!(await resolveAssignableAccountId(email, projectKey, new Map()));
  }
  return {
    ...base, esito: "aggiunto", assegnabile,
    ...(assegnabile ? {} : { messaggio: `aggiunto come «${RUOLO_SPAZIO}» ma non ancora assegnabile su ${projectKey}: verificare che il ruolo dia «Assignable User» nello schema permessi e che l'utente abbia accesso a Jira` }),
  };
}

// Un sottotask e' settimanale e nominativo: lo stesso operatore puo' avere un
// sottotask legittimo sotto lo stesso Task in week diverse (es. lavoro
// ricorrente sullo stesso cantiere/comune settimana dopo settimana). Il
// controllo di idempotenza va quindi ristretto, quando la week e' nota, alla
// week corrente (marker "Week N" nel summary — vedi pwJiraBuildSubtaskItem
// lato client) — altrimenti un vecchio sottotask di una week precedente
// risulterebbe erroneamente "already_exists" e bloccherebbe la creazione di
// quello nuovo. Se week non e' fornita (client meno recente), si ricade sul
// comportamento precedente (solo parent+assignee).
async function findExistingSubtask(taskKey: string, accountId: string, week: string): Promise<{ key: string } | null> {
  let jql = `parent = "${jqlEscape(taskKey)}" AND assignee = "${jqlEscape(accountId)}"`;
  if (week) jql += ` AND summary ~ "Week ${jqlEscape(week)}"`;
  const res = await jiraPost(`/rest/api/3/search/jql`, { jql, fields: ["summary"], maxResults: 1 });
  if (!res.ok) return null;
  const data = await res.json();
  const issue = (data.issues || [])[0];
  return issue ? { key: issue.key } : null;
}

// Sottotask giornaliero: tra i sottotask dell'operatore sotto il Task (i 200 piu'
// recenti) quello del giorno. Vale il marcatore "gg/mm/aaaa" nel summary, oppure
// scadenza = giorno con inizio vuoto o uguale. Un sottotask settimanale ("Week N"
// nel summary senza data, inizio lunedi' e scadenza sabato) non e' MAI quello di un
// giorno: altrimenti il lunedi' o il sabato risulterebbero gia' coperti. Dalla
// v18.248.0 anche i giornalieri hanno "Week N" nel summary, ma sempre con la data.
// La lista si legge una volta per Task+assegnatario e si riusa per tutti i giorni
// del batch; i sottotask creati nel frattempo vi si aggiungono (la ricerca JQL
// potrebbe non vederli ancora).
type SubtaskInfo = { key: string; summary: string; duedate: string; start: string };

async function listOperatorSubtasks(taskKey: string, accountId: string): Promise<SubtaskInfo[]> {
  const jql = `parent = "${jqlEscape(taskKey)}" AND assignee = "${jqlEscape(accountId)}" ORDER BY created DESC`;
  const out: SubtaskInfo[] = [];
  let nextPageToken: string | undefined;
  for (let page = 0; page < 2; page++) {
    const body: Record<string, unknown> = { jql, fields: ["summary", "duedate", START_DATE_FIELD], maxResults: 100 };
    if (nextPageToken) body.nextPageToken = nextPageToken;
    const res = await jiraPost(`/rest/api/3/search/jql`, body);
    if (!res.ok) throw new Error(`Ricerca sottotask esistenti fallita (HTTP ${res.status})`);
    const data = await res.json();
    for (const issue of (data.issues || [])) {
      const f = issue?.fields || {};
      out.push({
        key: String(issue.key || ""),
        summary: String(f.summary || ""),
        duedate: String(f.duedate || "").slice(0, 10),
        start: String(f[START_DATE_FIELD] || "").slice(0, 10),
      });
    }
    nextPageToken = data.nextPageToken;
    if (!nextPageToken || data.isLast) break;
  }
  return out;
}

function isDailySubtaskOf(st: SubtaskInfo, data: string): boolean {
  if (/\bWeek\s+\d+\b/i.test(st.summary) && !/\d{2}\/\d{2}\/\d{4}/.test(st.summary)) return false;
  const [y, m, d] = data.split("-");
  if (st.summary.includes(`${d}/${m}/${y}`)) return true;
  return st.duedate === data && (!st.start || st.start === data);
}

async function findExistingDailySubtask(
  taskKey: string, accountId: string, data: string, cache: Map<string, SubtaskInfo[]>,
): Promise<{ key: string } | null> {
  const cacheKey = `${taskKey}::${accountId}`;
  let list = cache.get(cacheKey);
  if (!list) { list = await listOperatorSubtasks(taskKey, accountId); cache.set(cacheKey, list); }
  const found = list.find((st) => isDailySubtaskOf(st, data));
  return found ? { key: found.key } : null;
}

async function resolveSubtaskIssueTypeId(projectKey: string): Promise<string | null> {
  const res = await jiraGet(`/rest/api/3/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes`);
  if (!res.ok) return null;
  const data = await res.json();
  const types = Array.isArray(data.issueTypes) ? data.issueTypes : [];
  const match = types.find((t: any) => (t.name || "").toLowerCase() === SUBTASK_ISSUETYPE.toLowerCase());
  return match?.id || null;
}

// Valore del campo Tempo Team letto da un ticket -> { id, value }. Il formato
// restituito dall'API non e' documentato in modo univoco (oggetto con
// id/name/title/value, oppure il solo id numerico o stringa): si accettano tutti.
function parseTempoTeamValue(v: any): { id: string; value: string } | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number" || typeof v === "string") {
    const id = String(v).trim();
    return id ? { id, value: `Team ${id}` } : null;
  }
  if (typeof v === "object") {
    const rawId = v.id ?? v.teamId ?? (typeof v.value === "object" ? v.value?.id : undefined);
    if (rawId === undefined || rawId === null || rawId === "") return null;
    const id = String(rawId).trim();
    const label = v.name || v.title || v.displayName || (typeof v.value === "string" ? v.value : "") || `Team ${id}`;
    return { id, value: String(label).trim() };
  }
  return null;
}

async function collectTempoTeams(jql: string, out: Map<string, string>): Promise<boolean> {
  const res = await jiraPost(`/rest/api/3/search/jql`, { jql, fields: [TEMPO_TEAM_FIELD], maxResults: 100 });
  if (!res.ok) return false;
  const data = await res.json();
  for (const issue of (data.issues || [])) {
    const parsed = parseTempoTeamValue(issue?.fields?.[TEMPO_TEAM_FIELD]);
    if (parsed && !out.has(parsed.id)) out.set(parsed.id, parsed.value);
  }
  return true;
}

// Voci per la tendina Tempo Team, dai ticket esistenti: prima quelli del
// progetto, poi (se nel progetto non ce n'e' nessuno) quelli dell'intera
// istanza — i team Tempo non sono per-progetto. Se la JQL con filtro sul campo
// non e' accettata (campo senza searcher), ripiega sui ticket piu' recenti
// del progetto, filtrando il valore qui.
async function fetchTempoTeamValues(projectKey: string): Promise<{ id: string; value: string }[]> {
  const out = new Map<string, string>();
  const pk = jqlEscape(projectKey);
  const ok = await collectTempoTeams(`project = "${pk}" AND cf[10602] is not EMPTY ORDER BY updated DESC`, out);
  if (!ok) await collectTempoTeams(`project = "${pk}" ORDER BY created DESC`, out);
  if (out.size === 0 && ok) await collectTempoTeams(`cf[10602] is not EMPTY ORDER BY updated DESC`, out);
  return [...out.entries()]
    .map(([id, value]) => ({ id, value }))
    .sort((a, b) => a.value.localeCompare(b.value, "it"));
}

// Campi dello screen di creazione dei sottotask di un progetto (createmeta).
async function fetchSubtaskCreateFields(projectKey: string): Promise<any[]> {
  const issueTypeId = await resolveSubtaskIssueTypeId(projectKey);
  if (!issueTypeId) return [];
  const res = await jiraGet(`/rest/api/3/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes/${issueTypeId}?maxResults=200`);
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data.fields) ? data.fields : [];
}

// Id del campo KPI_Quantità target sullo screen dei sottotask del progetto (null se
// assente o ambiguo).
function findKpiTargetField(allFields: any[]): any | null {
  const matches = allFields.filter((f: any) => normNome(f.name) === normNome(KPI_TARGET_FIELD_NAME));
  return matches.length === 1 ? matches[0] : null;
}

async function fetchKnownExtraFields(projectKey: string): Promise<any[]> {
  const allFields = await fetchSubtaskCreateFields(projectKey);
  if (!allFields.length) return [];
  const byKey = new Map(allFields.map((f: any) => [f.fieldId || f.key, f]));
  const out: any[] = [];
  for (const known of KNOWN_EXTRA_FIELDS) {
    const f: any = byKey.get(known.key);
    if (!f) continue;
    let allowedValues = Array.isArray(f.allowedValues) && f.allowedValues.length
      ? f.allowedValues.map((v: any) => ({ id: v.id, value: v.value || v.name }))
      : undefined;
    if (!allowedValues && known.key === TEMPO_TEAM_FIELD) {
      try {
        const teams = await fetchTempoTeamValues(projectKey);
        if (teams.length) allowedValues = teams;
      } catch { /* resta il campo di testo */ }
    }
    out.push({
      key: known.key,
      extraKey: known.extraKey,
      name: String(f.name || known.key).trim(),
      type: f.schema?.type || "string",
      allowedValues,
    });
  }
  const kpi = findKpiTargetField(allFields);
  if (kpi) {
    out.push({ key: kpi.fieldId || kpi.key, extraKey: "kpiTarget", name: String(kpi.name || KPI_TARGET_FIELD_NAME).trim(), type: kpi.schema?.type || "number" });
  }
  return out;
}

// Campi condivisi da tutto il batch (esclude targetProduction e
// productionWeight, entrambi per-item — vedi buildItemTargetProductionField
// e buildItemProductionWeightField; activityType puo' essere sovrascritto
// per-item, vedi buildItemActivityTypeField).
function buildExtraFieldsPayload(extraFields: any): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!extraFields || typeof extraFields !== "object") return out;
  if (extraFields.duedate) out.duedate = String(extraFields.duedate);
  if (extraFields.originalEstimate) out.timetracking = { originalEstimate: String(extraFields.originalEstimate) };
  if (extraFields.activityType) out.customfield_10402 = { id: String(extraFields.activityType) };
  if (extraFields.startDatePianificato) out.customfield_13093 = String(extraFields.startDatePianificato);
  if (extraFields.tempoTeam) out.customfield_10602 = Number(extraFields.tempoTeam);
  if (extraFields.rework) out.customfield_13308 = { id: String(extraFields.rework) };
  return out;
}

// Target Production e' per-item (ereditato dal Task padre di QUELLO
// specifico item lato client, vedi pwJiraBuildSubtaskItem/jira-list-tasks):
// un batch puo' includere piu' Task/comuni con Target Production diversi,
// quindi non puo' essere un valore unico condiviso come gli altri extraFields.
function buildItemTargetProductionField(item: any): Record<string, unknown> {
  const v = item?.targetProduction;
  if (v === undefined || v === null || v === "") return {};
  return { customfield_11280: Number(v) };
}

// Production Weight e' per-item, normalizzato a 1 (0.5 = 50%), inviato dal
// client gia' pronto per item. Con recalcWeights viene poi riscritto su tutti
// i sottotask del Task (vedi recalcTaskWeights).
function buildItemProductionWeightField(item: any): Record<string, unknown> {
  const v = item?.productionWeight;
  if (v === undefined || v === null || v === "") return {};
  return { customfield_13027: Number(v) };
}

const PRODUCTION_WEIGHT_FIELD = "customfield_13027";

// Chiavi di tutti i sottotask di un Task, dal suo campo "subtasks" (letto
// direttamente dall'issue, quindi include anche quelli creati un istante prima,
// a differenza della ricerca JQL). null se il Task non e' leggibile.
async function fetchTaskSubtaskKeys(taskKey: string): Promise<string[] | null> {
  const res = await jiraGet(`/rest/api/3/issue/${encodeURIComponent(taskKey)}?fields=subtasks`);
  if (!res.ok) return null;
  const data = await res.json();
  const subtasks = Array.isArray(data?.fields?.subtasks) ? data.fields.subtasks : [];
  return subtasks.map((st: any) => String(st?.key || "")).filter(Boolean);
}

// Peso normalizzato a 1, 4 decimali (1/3 -> 0.3333, cioe' 33,33% su Jira).
function weightFor(totale: number): number {
  return totale > 0 ? Math.round(10000 / totale) / 10000 : 1;
}

// Scrive lo stesso peso (1/totale) su tutti i sottotask del Task. createdKeys
// si uniscono per sicurezza a quelli letti dal Task.
async function recalcTaskWeights(taskKey: string, createdKeys: string[]): Promise<any> {
  const keys = await fetchTaskSubtaskKeys(taskKey);
  if (!keys) return { errore: `Task ${taskKey} non leggibile: Production Weight non ricalcolato` };
  const all = [...new Set([...keys, ...createdKeys])];
  const peso = weightFor(all.length);
  let aggiornati = 0;
  const errori: { key: string; message: string }[] = [];
  for (const key of all) {
    const res = await jiraPut(`/rest/api/3/issue/${encodeURIComponent(key)}`, { fields: { [PRODUCTION_WEIGHT_FIELD]: peso } });
    if (res.ok) { aggiornati++; continue; }
    let detail = `PUT issue HTTP ${res.status}`;
    try { const b = await res.json(); if (b) detail += " " + JSON.stringify(b); } catch { /* ignore */ }
    errori.push({ key, message: detail });
  }
  return { totale: all.length, peso, aggiornati, errori };
}

// Date e stima per-item dei sottotask giornalieri (inizio = scadenza = il giorno):
// prevalgono sui valori condivisi del batch. Il client le manda solo se il
// progetto ha quei campi (un campo assente dallo screen farebbe fallire la POST).
function buildItemDateFields(item: any): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (item?.duedate) out.duedate = String(item.duedate);
  if (item?.startDatePianificato) out[START_DATE_FIELD] = String(item.startDatePianificato);
  if (item?.originalEstimate) out.timetracking = { originalEstimate: String(item.originalEstimate) };
  return out;
}

// Come recalcTaskWeights ma con piu' PUT in parallelo: con i sottotask giornalieri
// un Task ne ha centinaia e in sequenza si sforava il tempo massimo della funzione.
async function recalcTaskWeightsParallel(taskKey: string, createdKeys: string[]): Promise<any> {
  const keys = await fetchTaskSubtaskKeys(taskKey);
  if (!keys) return { errore: `Task ${taskKey} non leggibile: Production Weight non ricalcolato` };
  const all = [...new Set([...keys, ...createdKeys])];
  const peso = weightFor(all.length);
  let aggiornati = 0;
  const errori: { key: string; message: string }[] = [];
  let next = 0;
  const worker = async () => {
    while (next < all.length) {
      const key = all[next++];
      const res = await jiraPut(`/rest/api/3/issue/${encodeURIComponent(key)}`, { fields: { [PRODUCTION_WEIGHT_FIELD]: peso } });
      if (res.ok) { aggiornati++; continue; }
      let detail = `PUT issue HTTP ${res.status}`;
      try { const b = await res.json(); if (b) detail += " " + JSON.stringify(b); } catch { /* ignore */ }
      errori.push({ key, message: detail });
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, all.length) }, worker));
  return { totale: all.length, peso, aggiornati, errori };
}

// Stato iniziale (v18.241.0): il workflow crea i sottotask in CREATED; appena
// creato, ciascuno viene portato in TO DO con la transizione che vi arriva.
// L'id della transizione si legge dal primo sottotask di ogni progetto e si
// riusa per gli altri (stesso workflow); se il riuso fallisce si rilegge.
// Un errore qui non annulla la creazione: torna come "transizione" nel risultato.
const STATO_TODO = /^(to\s*do|da\s*fare)$/i;

// Transizioni candidate verso TO DO, nell'ordine in cui provarle (v18.326.0).
// Un workflow può averne più d'una (WT037, da fine novembre 2026: «To do» globale con
// una condizione che l'utente del servizio non soddisfa + «Stimato» da CREATED).
// GET /transitions restituisce anche quelle con condizione non soddisfatta
// (isAvailable: false; si nascondono solo quelle con «Hide From User»): prima si
// prendeva la prima che arrivava a TO DO, Jira la rifiutava e il sottotask restava
// in CREATED. Ora: solo le disponibili, prima quelle proprie dello stato (non globali).
async function findTodoTransitionIds(key: string): Promise<string[]> {
  const res = await jiraGet(`/rest/api/3/issue/${encodeURIComponent(key)}/transitions`);
  if (!res.ok) throw new Error(`lettura transizioni HTTP ${res.status}`);
  const data = await res.json();
  return (data.transitions || [])
    .filter((t: any) => STATO_TODO.test(String(t?.to?.name || "").trim()) && t?.isAvailable !== false)
    .sort((a: any, b: any) => Number(!!a?.isGlobal) - Number(!!b?.isGlobal))
    .map((t: any) => String(t.id));
}

async function transitionToTodo(key: string, projectKey: string, cache: Map<string, string | null>): Promise<string | null> {
  const doPost = (id: string) => jiraPost(`/rest/api/3/issue/${encodeURIComponent(key)}/transitions`, { transition: { id } });
  try {
    const cached = cache.get(projectKey);
    if (cached) {
      const res = await doPost(cached);
      if (res.ok) return null;
    }
    const ids = (await findTodoTransitionIds(key)).filter((id) => id !== cached);
    if (!ids.length) {
      cache.set(projectKey, null);
      return "nessuna transizione verso TO DO disponibile: resta nello stato iniziale";
    }
    let detail = "";
    for (const id of ids) {
      const res = await doPost(id);
      if (res.ok) { cache.set(projectKey, id); return null; }
      detail = `transizione ${id} a TO DO HTTP ${res.status}`;
      try { const b = await res.json(); if (b) detail += " " + JSON.stringify(b); } catch { /* ignore */ }
    }
    cache.set(projectKey, null);
    return detail;
  } catch (e) {
    return String((e as Error)?.message || e);
  }
}

// Activity Type per-item: in Griglia ogni cantiere ha la sua attivita', e lo
// stesso cantiere con due attivita' diverse genera due sottotask con due
// Activity Type diversi nello stesso batch. Se presente prevale su
// extraFields.activityType (client meno recenti inviano solo quello).
function buildItemActivityTypeField(item: any): Record<string, unknown> {
  const v = item?.activityType;
  if (v === undefined || v === null || v === "") return {};
  return { customfield_10402: { id: String(v) } };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "Metodo non consentito" }, 405);

  const authz = req.headers.get("Authorization") || "";
  if (!authz.startsWith("Bearer ")) return json({ error: "Non autenticato" }, 401);

  if (!JIRA_BASE_URL || !JIRA_EMAIL || !JIRA_API_TOKEN) {
    return json({ error: "Secret Jira non configurati (JIRA_BASE_URL / JIRA_EMAIL / JIRA_API_TOKEN)" }, 500);
  }

  let payload: any;
  try { payload = await req.json(); } catch { return json({ error: "JSON non valido" }, 400); }

  if (payload?.mode === "fields") {
    const projectKey = String(payload?.projectKey || "").trim();
    if (!projectKey) return json({ error: "projectKey mancante" }, 400);
    try {
      const fields = await fetchKnownExtraFields(projectKey);
      return json({ fields });
    } catch (e) {
      return json({ error: String((e as Error)?.message || e) }, 500);
    }
  }

  if (payload?.mode === "aggiungiUtenti") {
    if (!SUPABASE_URL || !SERVICE_ROLE_KEY) return json({ error: "Configurazione mancante (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)" }, 500);
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: callerData, error: callerErr } = await admin.auth.getUser(authz.slice("Bearer ".length));
    if (callerErr || !callerData?.user) return json({ error: "Sessione non valida" }, 401);
    const role = callerData.user.app_metadata?.role || "operatore";
    if (role !== "admin" && role !== "responsabile") return json({ error: "Solo admin e responsabili possono aggiungere persone agli spazi Jira" }, 403);

    const visti = new Set<string>();
    const utenti = (Array.isArray(payload?.utenti) ? payload.utenti : [])
      .map((u: any) => ({ projectKey: String(u?.projectKey || "").trim().toUpperCase(), operatorEmail: String(u?.operatorEmail || "").trim() }))
      .filter((u: any) => {
        const k = `${u.projectKey}::${u.operatorEmail.toLowerCase()}`;
        if (!u.projectKey || !u.operatorEmail || visti.has(k)) return false;
        visti.add(k);
        return true;
      });
    if (!utenti.length) return json({ error: "Nessuna persona indicata" }, 400);
    if (utenti.length > 50) return json({ error: "Troppe persone in una richiesta (max 50)" }, 400);

    const ruoliCache = new Map<string, { id?: string; errore?: string }>();
    const risultati: EsitoAggiunta[] = [];
    for (const u of utenti) {
      try { risultati.push(await aggiungiAlloSpazio(u.projectKey, u.operatorEmail, ruoliCache)); }
      catch (e) { risultati.push({ ...u, esito: "errore", messaggio: String((e as Error)?.message || e) }); }
    }
    const aggiunti = risultati.filter((r) => r.esito === "aggiunto");
    if (aggiunti.length) {
      try {
        await admin.from("activity_log").insert({
          user_email: callerData.user.email,
          action: aggiunti.length === 1 ? `Utente aggiunto a Jira come ${RUOLO_SPAZIO}` : `Utenti aggiunti a Jira come ${RUOLO_SPAZIO} (${aggiunti.length})`,
          details: { contesto: payload?.contesto || {}, aggiunti },
        });
      } catch { /* il log non deve far fallire l'aggiunta già fatta */ }
    }
    return json({ ruolo: RUOLO_SPAZIO, risultati });
  }

  if (payload?.mode === "recalcWeights") {
    const taskKey = String(payload?.taskKey || "").trim();
    if (!taskKey) return json({ error: "taskKey mancante" }, 400);
    const createdKeys = Array.isArray(payload?.createdKeys) ? payload.createdKeys.map((k: unknown) => String(k)).filter(Boolean) : [];
    try {
      return json({ weights: { [taskKey]: await recalcTaskWeightsParallel(taskKey, createdKeys) } });
    } catch (e) {
      return json({ weights: { [taskKey]: { errore: String((e as Error)?.message || e) } } });
    }
  }

  const items: any[] = Array.isArray(payload?.items) ? payload.items : [];
  const dryRun = !!payload?.dryRun;
  const recalcWeights = !!payload?.recalcWeights;
  const week = payload?.week !== undefined && payload?.week !== null ? String(payload.week).trim() : "";
  const extraFieldsPayload = buildExtraFieldsPayload(payload?.extraFields);
  if (items.length === 0) return json({ error: "Nessun item fornito" }, 400);

  const accountIdCache = new Map<string, string | null>();
  const dailyCache = new Map<string, SubtaskInfo[]>();
  const kpiFieldCache = new Map<string, string | null>(); // projectKey -> id campo KPI_Quantità target
  const todoTransitionCache = new Map<string, string | null>(); // projectKey -> id transizione verso TO DO
  const results: any[] = [];

  for (const item of items) {
    const projectKey    = String(item?.projectKey || "").trim();
    const taskKey       = String(item?.taskKey || "").trim();
    const operatorEmail = String(item?.operatorEmail || "").trim();
    const summary       = String(item?.summary || "").trim();

    if (!projectKey || !taskKey || !operatorEmail || !summary) {
      results.push({ taskKey, operatorEmail, status: "error", message: "campi mancanti (projectKey/taskKey/operatorEmail/summary)" });
      continue;
    }

    try {
      const accountId = await resolveAssignableAccountId(operatorEmail, projectKey, accountIdCache);
      if (!accountId) {
        results.push({ taskKey, operatorEmail, projectKey, status: "error", codice: "non_assegnabile", message: `Nessun utente Jira assegnabile su ${projectKey} per ${operatorEmail} (verificare permessi/membership del progetto)` });
        continue;
      }

      const data = /^\d{4}-\d{2}-\d{2}$/.test(String(item?.data || "")) ? String(item.data) : "";
      const existing = data
        ? await findExistingDailySubtask(taskKey, accountId, data, dailyCache)
        : await findExistingSubtask(taskKey, accountId, week);
      if (existing) {
        results.push({
          taskKey, operatorEmail, status: "already_exists",
          key: existing.key, url: `${JIRA_BASE_URL}/browse/${existing.key}`,
        });
        continue;
      }

      if (dryRun) {
        results.push({ taskKey, operatorEmail, status: "would_create" });
        continue;
      }

      const kpiFields: Record<string, unknown> = {};
      const kpiRaw = item?.kpiTarget;
      if (kpiRaw !== undefined && kpiRaw !== null && kpiRaw !== "") {
        if (!kpiFieldCache.has(projectKey)) {
          const f = findKpiTargetField(await fetchSubtaskCreateFields(projectKey));
          kpiFieldCache.set(projectKey, f ? String(f.fieldId || f.key) : null);
        }
        const kpiId = kpiFieldCache.get(projectKey);
        if (!kpiId) {
          results.push({ taskKey, operatorEmail, status: "error", message: `Campo "${KPI_TARGET_FIELD_NAME}" non presente nella creazione dei sottotask di ${projectKey}` });
          continue;
        }
        kpiFields[kpiId] = Number(kpiRaw);
      }

      const createRes = await jiraPost(`/rest/api/3/issue`, {
        fields: {
          project: { key: projectKey },
          parent: { key: taskKey },
          issuetype: { name: SUBTASK_ISSUETYPE },
          summary,
          assignee: { accountId },
          ...extraFieldsPayload,
          ...buildItemDateFields(item),
          ...buildItemTargetProductionField(item),
          ...buildItemProductionWeightField(item),
          ...buildItemActivityTypeField(item),
          ...kpiFields,
        },
      });

      if (!createRes.ok) {
        let detail = `POST issue HTTP ${createRes.status}`;
        try { const b = await createRes.json(); if (b) detail += " " + JSON.stringify(b); } catch { /* ignore */ }
        results.push({ taskKey, operatorEmail, status: "error", message: detail });
        continue;
      }

      const created = await createRes.json();
      if (data) {
        const list = dailyCache.get(`${taskKey}::${accountId}`);
        if (list) list.unshift({ key: created.key, summary, duedate: data, start: data });
      }
      const transizione = await transitionToTodo(created.key, projectKey, todoTransitionCache);
      results.push({
        taskKey, operatorEmail, status: "created",
        key: created.key, url: `${JIRA_BASE_URL}/browse/${created.key}`,
        ...(transizione ? { transizione } : {}),
      });
    } catch (e) {
      results.push({ taskKey, operatorEmail, status: "error", message: String((e as Error)?.message || e) });
    }
  }

  if (!recalcWeights) return json({ results });

  const taskKeys = [...new Set(results.map((r) => r.taskKey).filter(Boolean))];
  const weights: Record<string, unknown> = {};
  for (const taskKey of taskKeys) {
    const mine = results.filter((r) => r.taskKey === taskKey);
    try {
      if (dryRun) {
        const keys = await fetchTaskSubtaskKeys(taskKey);
        if (!keys) { weights[taskKey] = { errore: `Task ${taskKey} non leggibile` }; continue; }
        const nuovi = mine.filter((r) => r.status === "would_create").length;
        const totale = keys.length + nuovi;
        weights[taskKey] = { esistenti: keys.length, nuovi, totale, peso: weightFor(totale) };
      } else {
        const createdKeys = mine.filter((r) => r.status === "created" && r.key).map((r) => r.key);
        if (createdKeys.length === 0) continue;
        weights[taskKey] = await recalcTaskWeights(taskKey, createdKeys);
      }
    } catch (e) {
      weights[taskKey] = { errore: String((e as Error)?.message || e) };
    }
  }
  return json({ results, weights });
});
