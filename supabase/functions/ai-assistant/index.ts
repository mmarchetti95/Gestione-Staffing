// supabase/functions/ai-assistant/index.ts
//
// Edge Function: assistente AI in-app di sola lettura. Riceve una domanda in
// linguaggio naturale e risponde usando un loop di tool-use verso il
// provider LLM configurato dall'admin (Gemini / Groq / Anthropic / OpenRouter —
// vedi ai-assistant-config). I tool leggono solo dati (nessuna scrittura) da
// staffing_state, controllo_produzione e (strumenti GAR) Jira, e solo quelli
// richiesti dal modello per rispondere alla domanda specifica.
//
// Velocità (v18.333.0): il tempo di risposta dipende quasi tutto dai token che il
// modello deve leggere, perché a ogni passaggio del loop rilegge la conversazione
// intera. Per questo gli strumenti restituiscono testo compatto e filtrato
// (una Griglia di settimana era 33 KB di JSON grezzo, ~10k token; il pool
// operatori 66 KB): righe "Nome: mar-mer Moena [attività]", campi vuoti omessi,
// dettagli (attestati, DPI, limitazioni) solo se chiesti o per pochi operatori.
// Le chiamate di uno stesso turno girano in parallelo e ogni riga di
// staffing_state si legge una volta sola per domanda. Data di oggi, settimana
// ISO reale e numerazione dei giorni (0 = lunedì) sono nel prompt: prima il
// modello non sapeva che giorno fosse e usava come "questa settimana" quella
// aperta in Griglia.
//
// Streaming (v18.333.0): con { stream: true } la risposta è text/event-stream,
// un evento per riga "data: {json}":
//   { t: 'stato', testo }   strumenti in esecuzione (mostrato nella bolla di attesa)
//   { t: 'testo', d }       pezzo di risposta
//   { t: 'reset' }          il testo mandato finora era un preambolo prima di una
//                           chiamata a strumenti: il client lo cancella
//   { t: 'fine', answer, modello_usato?, riserva? }   risposta completa; modello_usato
//                           solo se non ha risposto il primo modello configurato
//   { t: 'errore', errore }
// Senza stream la risposta resta il JSON { answer } di prima. Verso il provider si
// usa sempre la sua API in streaming.
//
// Modelli di riserva (v18.333.0): il campo Modello può essere "principale, riserva,
// riserva" (vedi modelliDa). Su OpenRouter va come `models`, provati in ordine; gli
// altri provider usano il primo. Ogni domanda scrive una riga di log JSON
// (evento "ai-assistant": modello che ha risposto, riserva, passi, strumenti, ms).
//
// Autenticazione dati applicativi: le letture di staffing_state/
// controllo_produzione passano per un client Supabase che inoltra il JWT
// dell'utente chiamante, quindi rispettano le stesse RLS del browser
// (nessun privilegio elevato sui dati applicativi). Solo la configurazione
// dell'assistente (tabella ai_assistant_settings, RLS admin-only, e le API
// key in Vault, una per provider) viene letta con la service_role key, perché
// deve essere leggibile dalla function per servire qualunque utente non-guest.
// get_strumenti legge Jira (progetto GAR, sola lettura) con gli stessi secret
// delle altre funzioni Jira: JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN.
//
// Contratto richiesta (POST, JSON):
//   { action: 'status' }
//   { action: 'ask', question, anno, settimana, contesto?, history?, stream? }
//     anno/settimana: la settimana aperta in Griglia dall'utente (non "oggi");
//       con `contesto` conta invece la sua settimana
//     contesto (v18.335.0): cosa l'utente sta guardando nell'app —
//       { schermo, tab, anno, settimana, giorno, dettagli: [testo] } — oppure false
//       se l'ha escluso dal widget. Va in testa alla domanda (non nel prompt di
//       sistema, che resta uguale per tutta la conversazione e si può mettere in cache).
//     history: [{ role: 'user'|'assistant', content: string }, ...] (facoltativo, breve)
//
// Link (v18.335.0): il prompt chiede di scrivere operatori, cantieri e commesse dei
// dati come [[op:Nome|sNN|gN]], [[cantiere:Nome|sNN]], [[commessa:Nome]]; il widget
// (src/js/ai-assistant.js, AI_LINK_RE) li trasforma in link alla Griglia / Mappa.
//
// Contratto risposta (JSON, senza stream):
//   { enabled: boolean } | { answer: string } | { error }
//
// Versionata nel repo dal v18.187.0 (prima esisteva solo su Supabase).

import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const JIRA_BASE_URL = (Deno.env.get("JIRA_BASE_URL") || "").replace(/\/+$/, "");
const JIRA_EMAIL = Deno.env.get("JIRA_EMAIL") || "";
const JIRA_API_TOKEN = Deno.env.get("JIRA_API_TOKEN") || "";

const MAX_TOOL_ITERATIONS = 6;
const MAX_TOKENS = 4096;
const MAX_HISTORY_MESSAGES = 12;
const MAX_ROWS = 300;
const MAX_RISULTATO = 40000;        // caratteri di un risultato di strumento mandati al modello
const STRUMENTI_TTL_MS = 5 * 60 * 1000;
const MAX_STRUMENTI_ELENCO = 80;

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

function msgErr(e: unknown): string {
  return String((e as Error)?.message || e);
}

/* Campo Modello: "principale, riserva 1, riserva 2" (v18.333.0). Le riserve valgono
   solo su OpenRouter, che le prova in ordine quando il modello prima è saturo, giù o
   in errore (parametro `models`); gli altri provider usano il primo nome. Al massimo
   MAX_MODELLI: il limite di OpenRouter sull'array non è documentato con certezza. */
const MAX_MODELLI = 3;
function modelliDa(campo: unknown): string[] {
  return [...new Set(String(campo || "").split(",").map((s) => s.trim()).filter(Boolean))].slice(0, MAX_MODELLI);
}
/* "google/gemma-4-31b-it:free" e "google/gemma-4-31b-it" sono lo stesso modello */
function stessoModello(a: string, b: string): boolean {
  return a.replace(/:free$/, "") === b.replace(/:free$/, "");
}

/* Errore HTTP del provider -> messaggio comprensibile (i piani gratuiti finiscono spesso in 429) */
async function providerError(nome: string, res: Response): Promise<Error> {
  const t = (await res.text().catch(() => "")).slice(0, 300);
  if (res.status === 429) return new Error(`Limite di richieste raggiunto su ${nome} (tipico dei piani gratuiti): riprova tra un minuto o scegli un altro modello nel pannello admin.`);
  if (res.status === 401 || res.status === 403) return new Error(`${nome} ha rifiutato la API key: controllala in Gestione Assistente AI.`);
  if (res.status === 402) return new Error(`${nome}: credito insufficiente per questo modello.`);
  if (/tool|function/i.test(t) && (res.status === 400 || res.status === 404)) return new Error(`Il modello scelto su ${nome} non supporta gli strumenti: scegline un altro nel pannello admin.`);
  return new Error(`${nome} HTTP ${res.status}: ${t}`);
}

/* ===================== Date, settimane e nomi ===================== */

const GIORNI = ["lun", "mar", "mer", "gio", "ven", "sab"];
const GIORNI_ESTESI = ["lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica"];
const MESI = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];

/* Oggi a Roma: { y, m, d, dow } con dow 0 = lunedì … 6 = domenica */
function oggiRoma() {
  const s = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const [y, m, d] = s.split("-").map(Number);
  const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  return { y, m, d, dow };
}

function settimanaIso(y: number, m: number, d: number) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7) + 3); // giovedì della stessa settimana
  const anno = dt.getUTCFullYear();
  const jan4 = new Date(Date.UTC(anno, 0, 4));
  const week = 1 + Math.round(((dt.getTime() - jan4.getTime()) / 86400000 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
  return { anno, week };
}

function lunediIso(anno: number, week: number): Date {
  const jan4 = new Date(Date.UTC(anno, 0, 4));
  const lun = new Date(jan4);
  lun.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7) + (week - 1) * 7);
  return lun;
}

function ddmm(dt: Date): string {
  return String(dt.getUTCDate()).padStart(2, "0") + "/" + String(dt.getUTCMonth() + 1).padStart(2, "0");
}

function dataGiorno(anno: number, week: number, g: number): Date {
  const dt = lunediIso(anno, week);
  dt.setUTCDate(dt.getUTCDate() + g);
  return dt;
}

function etichettaGiorno(anno: number, week: number, g: number): string {
  return GIORNI[g] + " " + ddmm(dataGiorno(anno, week, g));
}

function descriviSettimana(anno: number, week: number): string {
  return `${anno} settimana ${week} (${etichettaGiorno(anno, week, 0)} – ${etichettaGiorno(anno, week, 5)})`;
}

/* Minuscolo, senza accenti né punteggiatura: "D'Ivrea" -> "d ivrea" */
function norm(s: unknown): string {
  return String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
/* Come norm ma senza spazi: "RIEGL - 1" e "riegl1" coincidono */
function compatto(s: unknown): string {
  return norm(s).replace(/ /g, "");
}
/* Ogni parola cercata è contenuta nel nome (ordine libero): "de nicola" ~ "De Nicola Stefano" */
function corrisponde(testo: unknown, cerca: unknown): boolean {
  const t = norm(testo);
  const parole = norm(cerca).split(" ").filter(Boolean);
  return parole.length > 0 && parole.every((p) => t.includes(p));
}

/* Giorni 0..5 da una stringa di nomi ("martedì") o numero */
function giornoArg(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  if (Number.isInteger(n) && n >= 0 && n <= 5) return n;
  const s = norm(v).slice(0, 3);
  const i = GIORNI.indexOf(s);
  return i >= 0 ? i : null;
}

/* Voci (cantiere + attività) di una cella di Griglia, come pwCellVoci nel client */
function vociCella(g: any): { cantiere: string; attivita: string }[] {
  if (!g || !Array.isArray(g.cantieri)) return [];
  const att = Array.isArray(g.attivitaCantieri) ? g.attivitaCantieri : null;
  return g.cantieri
    .map((c: unknown, i: number) => ({ cantiere: String(c || "").trim(), attivita: String((att ? att[i] : g.attivita) || "").trim() }))
    .filter((v: { cantiere: string }) => v.cantiere);
}

function etichettaVoci(voci: { cantiere: string; attivita: string }[]): string {
  return voci.map((v) => v.cantiere + (v.attivita ? ` [${v.attivita}]` : "")).join(" + ");
}

/* "mar-mer Moena [X]; gio-ven Lecco [Y]" — giorni consecutivi con la stessa voce uniti */
function programmaCompatto(perGiorno: (string | null)[]): string {
  const pezzi: string[] = [];
  let i = 0;
  while (i < perGiorno.length) {
    const v = perGiorno[i];
    if (!v) { i++; continue; }
    let j = i;
    while (j + 1 < perGiorno.length && perGiorno[j + 1] === v) j++;
    pezzi.push((i === j ? GIORNI[i] : GIORNI[i] + "-" + GIORNI[j]) + " " + v);
    i = j + 1;
  }
  return pezzi.join("; ");
}

function testoBreve(s: unknown, max: number): string {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max) + "…" : t;
}

/* ===================== Tool definitions (provider-agnostic) ===================== */

const SETTIMANA_PROPS = {
  anno: { type: "integer", description: "Anno ISO. Se omesso: quello di oggi." },
  settimana: { type: "integer", description: "Settimana ISO. Se omessa: quella di oggi." },
};

const TOOLS = [
  {
    name: "dove_lavora",
    description: "Dove lavora un operatore e con chi, giorno per giorno, in una settimana della Griglia: commessa, squadra, cantiere, attività, compagni di squadra, altri sullo stesso cantiere, ferie/assenze e doppia week. È lo strumento giusto per 'dove si trova X', 'con chi è X oggi', 'cosa fa X mercoledì'. Ricerca per nome parziale (anche solo il cognome).",
    parameters: {
      type: "object",
      properties: {
        operatore: { type: "string", description: "Nome o cognome, anche parziale." },
        ...SETTIMANA_PROPS,
        giorno: { type: "integer", description: "0 = lunedì … 5 = sabato. Se omesso: tutta la settimana." },
      },
      required: ["operatore"],
    },
  },
  {
    name: "get_pianificazione",
    description: "Griglia di pianificazione settimanale in forma compatta: per ogni commessa e squadra, una riga per operatore (o gruppo di operatori con lo stesso programma) con giorni, cantieri e [attività]. Filtri facoltativi (ricerca parziale) per restringere: usali sempre quando la domanda riguarda una commessa, squadra, cantiere o giorno precisi.",
    parameters: {
      type: "object",
      properties: {
        ...SETTIMANA_PROPS,
        commessa: { type: "string" },
        squadra: { type: "string" },
        cantiere: { type: "string", description: "Comune/cantiere: tiene solo chi ci lavora in settimana." },
        operatore: { type: "string" },
        giorno: { type: "integer", description: "0 = lunedì … 5 = sabato." },
        con_note: { type: "boolean", description: "Includi le note delle squadre (default no)." },
      },
      required: [],
    },
  },
  {
    name: "get_operatori",
    description: "Pool operatori. Di base: nome, provincia, regione, contratto, skills. I filtri (ricerca parziale) restringono l'elenco; con 'includi' aggiungi attestati (con scadenza), dpi, limitazioni (idoneità mediche), email, seniorita. Se filtri per nome e trovi al massimo 5 operatori ricevi già tutti i dettagli. Gli ex colleghi sono esclusi salvo ex_colleghi=true.",
    parameters: {
      type: "object",
      properties: {
        nome: { type: "string" },
        skill: { type: "string" },
        attestato: { type: "string", description: "Tiene chi ha un attestato che contiene questo testo (e mostra gli attestati)." },
        regione: { type: "string" },
        provincia: { type: "string" },
        includi: { type: "array", items: { type: "string", enum: ["attestati", "dpi", "limitazioni", "email", "seniorita"] } },
        ex_colleghi: { type: "boolean" },
      },
      required: [],
    },
  },
  {
    name: "get_commesse",
    description: "Commesse: attive (con cliente, regione, provincia, date, progetto Jira, skill/attestati richiesti, catalogo attività), chiuse/archiviate (data chiusura, risorse) e pipeline commerciale. Filtro facoltativo per nome; con un solo risultato ricevi anche note e fabbisogno.",
    parameters: {
      type: "object",
      properties: {
        nome: { type: "string" },
        stato: { type: "string", enum: ["attive", "chiuse", "pipeline", "tutte"], description: "Default: tutte." },
      },
      required: [],
    },
  },
  {
    name: "get_staffing_mensile",
    description: "Allocazione gg-uomo mensile per commessa (Staffing mensile / saturazione) per un anno (default: quello in corso): per ogni risorsa-commessa i giorni-uomo dei mesi con valore > 0. Filtri facoltativi per anno, risorsa e/o commessa (ricerca parziale).",
    parameters: {
      type: "object",
      properties: { anno: { type: "integer" }, risorsa: { type: "string" }, commessa: { type: "string" } },
      required: [],
    },
  },
  {
    name: "get_ferie",
    description: "Ferie e assenze (ferie, non disponibile) di una settimana, con ore e descrizione quando presenti. Filtro facoltativo per operatore.",
    parameters: {
      type: "object",
      properties: { ...SETTIMANA_PROPS, operatore: { type: "string" } },
      required: [],
    },
  },
  {
    name: "get_doppia_week",
    description: "Operatori con il flag 'doppia week' (trasferta di due settimane consecutive) in una settimana.",
    parameters: { type: "object", properties: { ...SETTIMANA_PROPS }, required: [] },
  },
  {
    name: "get_produzione",
    description: "Controllo Produzione: righe giornaliere (data, operatore, commessa, squadra, cantiere, attività, ore Jira, ore report, km/cad, verificato) di una settimana, con totali per operatore. ore_jira è il totale del giorno dell'operatore su tutte le commesse (nei totali conta una volta per giorno). Filtri facoltativi.",
    parameters: {
      type: "object",
      properties: {
        ...SETTIMANA_PROPS,
        operatore: { type: "string" },
        commessa: { type: "string" },
        cantiere: { type: "string" },
        giorno: { type: "integer", description: "0 = lunedì … 5 = sabato." },
        con_note: { type: "boolean" },
      },
      required: [],
    },
  },
  {
    name: "get_strumenti",
    description: "Strumenti del progetto Jira GAR (strumentazione, droni, laser scanner, hard disk, es. 'RIEGL - 1', 'GOOGLE - 1'): chiave GAR, nome, tipo, stato (IN USO, DISPONIBILE, KO, MANUTENZIONE…), chi lo ha in mano su Jira e in quale squadra della Griglia è nella settimana. Filtra con 'cerca' (nome o chiave, spazi e trattini ignorati: 'riegl1' trova 'RIEGL - 1') o con 'operatore'.",
    parameters: {
      type: "object",
      properties: {
        cerca: { type: "string" },
        operatore: { type: "string", description: "Strumenti in mano a questo operatore o nella sua squadra." },
        stato: { type: "string", description: "Es. 'IN USO', 'DISPONIBILE', 'KO'." },
        ...SETTIMANA_PROPS,
      },
      required: [],
    },
  },
  {
    name: "get_dpi_catalogo",
    description: "Catalogo DPI disponibili e relativa durata di validità in mesi (i DPI dei singoli operatori sono in get_operatori con includi=['dpi']).",
    parameters: { type: "object", properties: {}, required: [] },
  },
  {
    name: "get_registro_esterno",
    description: "Archivio grezzo dell'ultimo import Excel di attestati o limitazioni: copre TUTTI i dipendenti aziendali, anche quelli fuori dal pool operatori rilievi. Usalo solo se la domanda riguarda personale non presente nel pool operatori.",
    parameters: {
      type: "object",
      properties: {
        tipo: { type: "string", enum: ["attestati", "limitazioni"] },
        nome: { type: "string" },
      },
      required: ["tipo"],
    },
  },
];

/* Testo della bolla di attesa mentre gli strumenti girano */
function etichettaStrumento(nome: string, a: any): string {
  switch (nome) {
    case "dove_lavora": return `Cerco ${a?.operatore || "l'operatore"} nella Griglia`;
    case "get_pianificazione": return "Leggo la Griglia" + (a?.commessa ? ` di ${a.commessa}` : "") + (a?.settimana ? ` (sett. ${a.settimana})` : "");
    case "get_operatori": return a?.nome ? `Cerco ${a.nome} nel pool operatori` : "Leggo il pool operatori";
    case "get_commesse": return a?.nome ? `Cerco la commessa ${a.nome}` : "Leggo le commesse";
    case "get_staffing_mensile": return "Leggo lo staffing mensile";
    case "get_ferie": return "Leggo ferie e assenze";
    case "get_doppia_week": return "Leggo le doppie week";
    case "get_produzione": return "Leggo il Controllo Produzione";
    case "get_strumenti": return a?.cerca ? `Cerco ${a.cerca} fra gli strumenti GAR su Jira` : "Leggo gli strumenti GAR da Jira";
    case "get_dpi_catalogo": return "Leggo il catalogo DPI";
    case "get_registro_esterno": return "Leggo il registro " + (a?.tipo || "");
  }
  return nome;
}

/* ===================== Strumenti GAR (Jira, sola lettura) ===================== */

type StrumentoJira = { key: string; nome: string; tipo: string; stato: string; email: string; assegnatario: string };
let _strumentiCache: { ts: number; dati: StrumentoJira[] } | null = null;

async function leggiStrumentiJira(): Promise<StrumentoJira[]> {
  if (_strumentiCache && Date.now() - _strumentiCache.ts < STRUMENTI_TTL_MS) return _strumentiCache.dati;
  if (!JIRA_BASE_URL || !JIRA_EMAIL || !JIRA_API_TOKEN) throw new Error("Jira non configurato (secret JIRA_* mancanti)");
  const jql = `project = "GAR" AND (issuetype = "Strumentazione" OR issuetype = "Drone" OR issuetype = "Hard disk") ORDER BY summary ASC`;
  const dati: StrumentoJira[] = [];
  let nextPageToken: string | undefined;
  do {
    const body: Record<string, unknown> = { jql, fields: ["summary", "assignee", "status", "issuetype"], maxResults: 100 };
    if (nextPageToken) body.nextPageToken = nextPageToken;
    const res = await fetch(`${JIRA_BASE_URL}/rest/api/3/search/jql`, {
      method: "POST",
      headers: {
        Authorization: "Basic " + btoa(`${JIRA_EMAIL}:${JIRA_API_TOKEN}`),
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Jira search HTTP ${res.status}`);
    const data = await res.json();
    for (const iss of data.issues || []) {
      const f = iss.fields || {};
      dati.push({
        key: iss.key,
        nome: f.summary || iss.key,
        tipo: f.issuetype?.name || "",
        stato: f.status?.name || "",
        email: String(f.assignee?.emailAddress || "").trim().toLowerCase(),
        assegnatario: f.assignee?.displayName || "",
      });
    }
    nextPageToken = data.nextPageToken;
  } while (nextPageToken);
  _strumentiCache = { ts: Date.now(), dati };
  return dati;
}

/* ===================== Tool executor ===================== */

type Contesto = { oggi: ReturnType<typeof oggiRoma>; corrente: { anno: number; week: number } };

function makeToolExecutor(userClient: ReturnType<typeof createClient>, ctx: Contesto) {
  // Una lettura per riga di staffing_state per domanda, anche con più strumenti in parallelo
  const righe = new Map<number, Promise<any>>();
  function riga(id: number): Promise<any> {
    if (!righe.has(id)) {
      righe.set(id, (async () => {
        const { data, error } = await userClient.from("staffing_state").select("payload").eq("id", id).maybeSingle();
        if (error) throw error;
        return (data as any)?.payload || {};
      })());
    }
    return righe.get(id)!;
  }

  function settimanaDa(args: any) {
    const anno = Number(args?.anno) || ctx.corrente.anno;
    const week = Number(args?.settimana) || ctx.corrente.week;
    return { anno, week };
  }

  async function grigliaSettimana(anno: number, week: number): Promise<any[]> {
    const p = await riga(2);
    const w = p?.pw_data?.[String(anno)]?.[String(week)];
    return Array.isArray(w) ? w : [];
  }

  async function ferieSettimana(anno: number, week: number) {
    const p = await riga(3);
    return {
      ferie: p?.pw_ferie?.[String(anno)]?.[String(week)] || {},
      dettagli: p?.pw_ferie_dettagli?.[String(anno)]?.[String(week)] || {},
    };
  }

  function assenzaTesto(ferie: any, dettagli: any, nome: string, g: number): string | null {
    const v = ferie?.[nome]?.[String(g)];
    if (!v) return null;
    const det = (dettagli?.[nome]?.[String(g)] || [])
      .map((x: any) => [x?.ore ? x.ore + "h" : "", x?.descrizione || ""].filter(Boolean).join(" "))
      .filter(Boolean);
    return String(v).replace(/_/g, " ") + (det.length ? ` (${det.join(", ")})` : "");
  }

  // Indice di una settimana di Griglia: per ogni (operatore, giorno) le sue voci
  type Presenza = { operatore: string; commessa: string; squadra: string; voci: { cantiere: string; attivita: string }[]; fornitore: boolean };
  function indicizza(settimana: any[]) {
    const perGiorno: Presenza[][] = [[], [], [], [], [], []];
    const squadre: { commessa: string; squadra: string; sq: any }[] = [];
    for (const bc of settimana) {
      for (const sq of bc?.squadre || []) {
        squadre.push({ commessa: bc.commessa || "", squadra: sq?.nome || "", sq });
        for (const op of sq?.operatori || []) {
          if (!op?.nome) continue;
          for (let g = 0; g < 6; g++) {
            const voci = vociCella(op.giorni?.[String(g)]);
            if (voci.length) perGiorno[g].push({ operatore: op.nome, commessa: bc.commessa || "", squadra: sq.nome || "", voci, fornitore: !!op.fornitore });
          }
        }
      }
    }
    return { perGiorno, squadre };
  }

  function strumentiSquadra(sq: any): string[] {
    if (Array.isArray(sq?.strumentiJira)) return sq.strumentiJira.filter(Boolean);
    if (Array.isArray(sq?.strumenti)) return sq.strumenti.filter(Boolean);
    return [];
  }

  return async function toolExecutor(name: string, args: any): Promise<unknown> {
    /* ----- dove_lavora ----- */
    if (name === "dove_lavora") {
      const cerca = String(args?.operatore || "").trim();
      if (!cerca) return { error: "Indica il nome dell'operatore." };
      const { anno, week } = settimanaDa(args);
      const gSolo = giornoArg(args?.giorno);
      const [settimana, fe, dwRow, core] = await Promise.all([grigliaSettimana(anno, week), ferieSettimana(anno, week), riga(4), riga(1)]);
      const { perGiorno } = indicizza(settimana);
      const dw = dwRow?.pw_doppia_week?.[String(anno)]?.[String(week)] || {};

      const nomi = new Set<string>();
      perGiorno.forEach((l) => l.forEach((p) => { if (corrisponde(p.operatore, cerca)) nomi.add(p.operatore); }));
      Object.keys(fe.ferie).forEach((n) => { if (corrisponde(n, cerca)) nomi.add(n); });
      for (const bc of settimana) for (const sq of bc?.squadre || []) for (const op of sq?.operatori || []) {
        if (op?.nome && corrisponde(op.nome, cerca)) nomi.add(op.nome);
      }

      const giorni = gSolo === null ? [0, 1, 2, 3, 4, 5] : [gSolo];
      const risultati = [...nomi].slice(0, 10).map((nome) => {
        const righeG: string[] = [];
        for (const g of giorni) {
          const etich = etichettaGiorno(anno, week, g);
          const assenza = assenzaTesto(fe.ferie, fe.dettagli, nome, g);
          const mie = perGiorno[g].filter((p) => p.operatore === nome);
          if (!mie.length) {
            if (assenza) righeG.push(`${etich}: assente — ${assenza}`);
            else if (gSolo !== null) righeG.push(`${etich}: niente in Griglia`);
            continue;
          }
          for (const p of mie) {
            const compagni = perGiorno[g]
              .filter((x) => x.operatore !== nome && x.commessa === p.commessa && x.squadra === p.squadra)
              .map((x) => {
                const stesso = x.voci.some((v) => p.voci.some((w) => norm(v.cantiere) === norm(w.cantiere)));
                return stesso ? x.operatore : `${x.operatore} (a ${etichettaVoci(x.voci)})`;
              });
            const cantieriMiei = new Set(p.voci.map((v) => norm(v.cantiere)));
            const altri = perGiorno[g]
              .filter((x) => x.operatore !== nome && !(x.commessa === p.commessa && x.squadra === p.squadra) && x.voci.some((v) => cantieriMiei.has(norm(v.cantiere))))
              .map((x) => `${x.operatore} (${x.squadra})`);
            let r = `${etich}: ${etichettaVoci(p.voci)} — ${p.commessa} / ${p.squadra}`;
            r += compagni.length ? ` — con ${compagni.join(", ")}` : " — da solo in squadra";
            if (altri.length) r += ` — sullo stesso cantiere anche ${altri.join(", ")}`;
            if (assenza) r += ` — ATTENZIONE: segnato anche ${assenza}`;
            righeG.push(r);
          }
        }
        const out: any = { operatore: nome, giorni: righeG.length ? righeG : ["nessun giorno pianificato e nessuna assenza in questa settimana"] };
        if (dw[nome]) out.doppia_week = true;
        return out;
      });

      if (!risultati.length) {
        const nelPool = (core.operatori || []).filter((o: any) => corrisponde(o.nome_esteso, cerca)).map((o: any) => o.nome_esteso + (o.licenziato ? " (ex collega)" : ""));
        return {
          settimana: descriviSettimana(anno, week),
          esito: nelPool.length
            ? `Nessuna riga in Griglia per "${cerca}" in questa settimana. Nel pool operatori: ${nelPool.join(", ")}.`
            : `Nessun operatore "${cerca}" né in Griglia né nel pool operatori.`,
        };
      }
      return {
        settimana: descriviSettimana(anno, week),
        ...(nomi.size > 10 ? { avviso: `Trovati ${nomi.size} operatori, mostrati i primi 10: precisa il nome.` } : {}),
        risultati,
      };
    }

    /* ----- get_pianificazione ----- */
    if (name === "get_pianificazione") {
      const { anno, week } = settimanaDa(args);
      const gSolo = giornoArg(args?.giorno);
      const settimana = await grigliaSettimana(anno, week);
      const blocchi: any[] = [];
      for (const bc of settimana) {
        if (args?.commessa && !corrisponde(bc?.commessa, args.commessa)) continue;
        for (const sq of bc?.squadre || []) {
          if (args?.squadra && !corrisponde(sq?.nome, args.squadra)) continue;
          // programma di ogni operatore; operatori con lo stesso programma su una riga sola
          const gruppi = new Map<string, string[]>();
          const senzaGiorni: string[] = [];
          for (const op of sq?.operatori || []) {
            if (!op?.nome) continue;
            if (args?.operatore && !corrisponde(op.nome, args.operatore)) continue;
            const perGiorno: (string | null)[] = [];
            let suCantiere = !args?.cantiere;
            for (let g = 0; g < 6; g++) {
              const voci = vociCella(op.giorni?.[String(g)]);
              if (args?.cantiere && voci.some((v) => corrisponde(v.cantiere, args.cantiere))) suCantiere = true;
              perGiorno.push(gSolo !== null && g !== gSolo ? null : (voci.length ? etichettaVoci(voci) : null));
            }
            if (!suCantiere) continue;
            const prog = programmaCompatto(perGiorno);
            const nomeOp = op.nome + (op.fornitore ? " (fornitore)" : "");
            if (!prog) { senzaGiorni.push(nomeOp); continue; }
            if (!gruppi.has(prog)) gruppi.set(prog, []);
            gruppi.get(prog)!.push(nomeOp);
          }
          if (!gruppi.size && (args?.cantiere || args?.operatore || gSolo !== null || !senzaGiorni.length)) continue;
          const blocco: any = {
            commessa: bc.commessa || "",
            squadra: sq.nome || "",
            righe: [...gruppi.entries()].map(([prog, nomi]) => `${nomi.join(", ")}: ${prog}`),
          };
          if (senzaGiorni.length) blocco.senza_giorni = senzaGiorni;
          const str = strumentiSquadra(sq);
          if (str.length) blocco.strumenti = str.map((k: string) => k.startsWith("forn:") ? "strumento fornitore" : k);
          if (args?.con_note && sq.note) blocco.note = testoBreve(sq.note, 400);
          blocchi.push(blocco);
        }
      }
      const giorniSett: Record<string, string> = {};
      for (let g = 0; g < 6; g++) giorniSett[GIORNI[g]] = ddmm(dataGiorno(anno, week, g));
      return {
        settimana: descriviSettimana(anno, week),
        giorni: giorniSett,
        squadre: blocchi,
        ...(blocchi.length ? {} : { esito: "Nessuna squadra corrisponde ai filtri in questa settimana." }),
      };
    }

    /* ----- get_operatori ----- */
    if (name === "get_operatori") {
      const core = await riga(1);
      const includi = new Set<string>(Array.isArray(args?.includi) ? args.includi.map(String) : []);
      if (args?.attestato) includi.add("attestati");
      let ops = (core.operatori || []) as any[];
      if (!args?.ex_colleghi) ops = ops.filter((o) => !o.licenziato);
      if (args?.nome) ops = ops.filter((o) => corrisponde(o.nome_esteso, args.nome));
      if (args?.skill) ops = ops.filter((o) => (o.skills || []).some((s: string) => corrisponde(s, args.skill)));
      if (args?.attestato) ops = ops.filter((o) => (o.attestati || []).some((s: string) => corrisponde(s, args.attestato)));
      if (args?.regione) ops = ops.filter((o) => corrisponde(o.regione, args.regione));
      if (args?.provincia) ops = ops.filter((o) => corrisponde(o.provincia, args.provincia));
      const dettaglio = !!args?.nome && ops.length <= 5;
      const operatori = ops.map((o) => {
        const r: any = { nome: o.nome_esteso };
        if (o.provincia) r.provincia = o.provincia;
        if (o.regione) r.regione = o.regione;
        if (dettaglio && o.comune_residenza) r.comune = o.comune_residenza;
        if (o.contratto_tipo) r.contratto = o.contratto_tipo + (o.data_fine_rapporto ? ` fino al ${o.data_fine_rapporto}` : "");
        if (dettaglio && o.data_inizio_rapporto) r.inizio_rapporto = o.data_inizio_rapporto;
        if (o.licenziato) r.ex_collega = true;
        if ((o.skills || []).length) r.skills = o.skills;
        if (dettaglio || includi.has("seniorita")) {
          if (o.seniorita) r.seniorita = o.seniorita;
          if (o.seniorita_wo && Object.keys(o.seniorita_wo).length) r.seniorita_per_tipo_wo = o.seniorita_wo;
        }
        if (dettaglio || includi.has("attestati")) {
          r.attestati = (o.attestati || []).map((n: string) => {
            const s = o.attestati_dett?.[n]?.scad;
            return s ? `${n} (scad. ${s})` : n;
          });
        }
        if (dettaglio || includi.has("dpi")) {
          r.dpi = (o.dpi || []).map((n: string) => {
            const d = o.dpi_dett?.[n] || {};
            return n + [d.taglia ? `taglia ${d.taglia}` : "", d.scad ? `scad. ${d.scad}` : ""].filter(Boolean).map((x) => ` (${x})`).join("");
          });
        }
        if ((dettaglio || includi.has("limitazioni")) && o.limitazioni_dett) {
          const l = o.limitazioni_dett;
          r.limitazioni = {
            visita: [l.tipo_visita, l.scadenza_visita ? `scad. ${l.scadenza_visita}` : ""].filter(Boolean).join(" ") || undefined,
            voci: (l.voci || []).map((v: any) => [v.tipo, v.nota].filter(Boolean).join(": ")),
          };
        }
        if ((dettaglio || includi.has("email")) && o.email) r.email = o.email;
        for (const k of ["attestati", "dpi"]) if (Array.isArray(r[k]) && !r[k].length) delete r[k];
        return r;
      });
      return { totale: operatori.length, operatori };
    }

    /* ----- get_commesse ----- */
    if (name === "get_commesse") {
      const core = await riga(1);
      const stato = ["attive", "chiuse", "pipeline"].includes(args?.stato) ? args.stato : "tutte";
      const filtro = (n: unknown) => !args?.nome || corrisponde(n, args.nome);
      const out: any = {};
      const meta = core.commesse_attive_meta || {};
      const staffing = core.staffing_modificato || [];

      if (stato === "attive" || stato === "tutte") {
        const escluse = new Set((core.commesse_escluse || []).map((n: string) => String(n || "").trim()));
        const nomi = new Set<string>();
        staffing.forEach((r: any) => { if (r?.commessa) nomi.add(r.commessa); });
        (core.commesse_attive_extra || []).forEach((c: any) => { const n = c?.progetto || c?.nome; if (n) nomi.add(n); });
        Object.keys(meta).forEach((n) => nomi.add(n));
        const attive = [...nomi]
          .filter((n) => n !== "ORE NON LAVORATE" && !escluse.has(n.trim()) && filtro(n))
          .sort((a, b) => a.localeCompare(b));
        const dettaglio = !!args?.nome && attive.length === 1;
        out.attive = attive.map((n) => {
          const m = meta[n] || {};
          const extra = (core.commesse_attive_extra || []).find((c: any) => (c?.progetto || c?.nome) === n) || {};
          const r: any = { nome: n };
          const cliente = m.cliente || extra.cliente;
          if (cliente) r.cliente = cliente;
          if (m.codice_commessa) r.codice = m.codice_commessa;
          if (m.regione) r.regione = m.regione;
          if (m.provincia) r.provincia = m.provincia;
          if (m.inizio || m.fine) r.periodo = `${m.inizio || "?"} → ${m.fine || "?"}`;
          if (m.jira_project_code) r.progetto_jira = m.jira_project_code;
          if ((m.skills || []).length) r.skills_richieste = m.skills;
          if ((m.attestati_richiesti || []).length) r.attestati_richiesti = m.attestati_richiesti;
          if ((m.dpi_richiesti || []).length) r.dpi_richiesti = m.dpi_richiesti;
          if (m.risorse_necessarie) r.risorse_necessarie = m.risorse_necessarie;
          if (Array.isArray(m.attivita) && m.attivita.length) r.attivita = m.attivita.map((a: any) => a?.nome).filter(Boolean);
          const risorse = [...new Set(staffing.filter((s: any) => s?.commessa === n).map((s: any) => s.risorsa))];
          if (risorse.length) r.risorse_staffing = risorse.length;
          if (dettaglio) {
            if (m.note) r.note = testoBreve(m.note, 1500);
            if (m.fabbisogno_dettagliato) r.fabbisogno = m.fabbisogno_dettagliato;
            if (m.email_referente) r.email_referente = m.email_referente;
            if (risorse.length) r.risorse = risorse;
          }
          return r;
        });
      }
      if (stato === "chiuse" || stato === "tutte") {
        out.chiuse = (core.commesse_chiuse || []).filter((c: any) => filtro(c?.progetto)).map((c: any) => {
          const risorse = [...new Set((c.staffingArchiviato || []).map((s: any) => s?.risorsa).filter(Boolean))];
          return { nome: c.progetto, chiusa_il: c.dataChiusura || null, risorse: args?.nome ? risorse : risorse.length };
        });
      }
      if (stato === "pipeline" || stato === "tutte") {
        out.pipeline = (core.commesse_pipeline || []).filter((c: any) => filtro(`${c?.progetto || ""} ${c?.cliente || ""}`)).map((c: any) => {
          const r: any = {};
          for (const [k, v] of Object.entries(c || {})) {
            if (v === null || v === "" || (Array.isArray(v) && !v.length) || k === "id") continue;
            r[k] = typeof v === "string" ? testoBreve(v, 500) : v;
          }
          return r;
        });
      }
      return out;
    }

    /* ----- get_staffing_mensile ----- */
    if (name === "get_staffing_mensile") {
      const core = await riga(1);
      // Staffing per anno: le righe senza anno sono del 2026 (STF_ANNO_BASE nel client)
      const annoStf = Number(args?.anno) || new Date().getFullYear();
      let rows = ((core.staffing_modificato || []) as any[]).filter((r) => (Number(r?.anno) || 2026) === annoStf);
      if (args?.risorsa) rows = rows.filter((r) => corrisponde(r?.risorsa, args.risorsa));
      if (args?.commessa) rows = rows.filter((r) => corrisponde(r?.commessa, args.commessa));
      const righe = rows.slice(0, MAX_ROWS).map((r) => {
        const mesi = (r.mesi || []).map((v: unknown, i: number) => Number(v) ? `${MESI[i]} ${Number(v)}` : "").filter(Boolean);
        return `${r.risorsa} | ${r.commessa}${r.team ? ` | team ${r.team}` : ""} | ${mesi.join(", ") || "nessun giorno"}`;
      });
      return { anno: annoStf, formato: "risorsa | commessa | gg-uomo per mese", totale: rows.length, righe };
    }

    /* ----- get_ferie ----- */
    if (name === "get_ferie") {
      const { anno, week } = settimanaDa(args);
      const fe = await ferieSettimana(anno, week);
      const assenze: Record<string, string> = {};
      for (const nome of Object.keys(fe.ferie)) {
        if (args?.operatore && !corrisponde(nome, args.operatore)) continue;
        const pezzi: string[] = [];
        for (let g = 0; g < 7; g++) {
          const t = assenzaTesto(fe.ferie, fe.dettagli, nome, g);
          if (t) pezzi.push(`${GIORNI[g] || "dom"} ${t}`);
        }
        if (pezzi.length) assenze[nome] = pezzi.join("; ");
      }
      return { settimana: descriviSettimana(anno, week), assenze, ...(Object.keys(assenze).length ? {} : { esito: "Nessuna assenza registrata." }) };
    }

    /* ----- get_doppia_week ----- */
    if (name === "get_doppia_week") {
      const { anno, week } = settimanaDa(args);
      const p = await riga(4);
      const dw = p?.pw_doppia_week?.[String(anno)]?.[String(week)] || {};
      return { settimana: descriviSettimana(anno, week), operatori: Object.keys(dw).filter((n) => dw[n]) };
    }

    /* ----- get_produzione ----- */
    if (name === "get_produzione") {
      const { anno, week } = settimanaDa(args);
      const gSolo = giornoArg(args?.giorno);
      let q = userClient
        .from("controllo_produzione")
        .select("data_giorno,giorno,operatore,commessa,squadra,cantiere,attivita,ore_jira,ore_report,km_cad,verificato" + (args?.con_note ? ",note" : ""))
        .eq("anno", anno)
        .eq("week", week);
      if (args?.operatore) q = q.ilike("operatore", `%${String(args.operatore)}%`);
      if (args?.commessa) q = q.ilike("commessa", `%${String(args.commessa)}%`);
      if (args?.cantiere) q = q.ilike("cantiere", `%${String(args.cantiere)}%`);
      if (gSolo !== null) q = q.eq("giorno", gSolo);
      const { data, error } = await q.order("data_giorno").order("operatore").limit(MAX_ROWS);
      if (error) throw error;
      const righe = (data || []) as any[];
      const colonne = ["data", "operatore", "commessa", "squadra", "cantiere", "attivita", "ore_jira", "ore_report", "km_cad", "verificato"].concat(args?.con_note ? ["note"] : []);
      const tot = new Map<string, { ore: number; giorniVisti: Set<string>; km: number }>();
      const valori = righe.map((r) => {
        const t = tot.get(r.operatore) || { ore: 0, giorniVisti: new Set<string>(), km: 0 };
        if (!t.giorniVisti.has(r.data_giorno)) { t.giorniVisti.add(r.data_giorno); t.ore += Number(r.ore_jira) || 0; }
        t.km += Number(r.km_cad) || 0;
        tot.set(r.operatore, t);
        const v = [r.data_giorno, r.operatore, r.commessa, r.squadra, r.cantiere, r.attivita, r.ore_jira, r.ore_report, r.km_cad, r.verificato ? "sì" : ""];
        if (args?.con_note) v.push(testoBreve(r.note, 200));
        return v;
      });
      return {
        settimana: descriviSettimana(anno, week),
        colonne,
        righe: valori,
        totali_operatore: [...tot.entries()].map(([op, t]) => `${op}: ${Math.round(t.ore * 100) / 100} ore Jira, ${Math.round(t.km * 100) / 100} km/cad`),
        ...(righe.length >= MAX_ROWS ? { avviso: `Elenco limitato a ${MAX_ROWS} righe: usa i filtri.` } : {}),
      };
    }

    /* ----- get_strumenti ----- */
    if (name === "get_strumenti") {
      const { anno, week } = settimanaDa(args);
      const [jira, settimana, core] = await Promise.all([leggiStrumentiJira(), grigliaSettimana(anno, week), riga(1)]);
      // email -> nome in app (pool e dipendenti dei fornitori); mai per nome
      const perEmail = new Map<string, string>();
      for (const o of core.operatori || []) if (o?.email) perEmail.set(String(o.email).trim().toLowerCase(), o.nome_esteso);
      for (const f of core.fornitori || []) for (const d of f?.dipendenti || []) if (d?.email) perEmail.set(String(d.email).trim().toLowerCase(), d.nome || d.email);
      // chiave GAR -> squadre della settimana
      const inGriglia = new Map<string, string[]>();
      const squadreOperatore = new Set<string>();
      for (const bc of settimana) for (const sq of bc?.squadre || []) {
        const membri = (sq?.operatori || []).map((o: any) => o?.nome).filter(Boolean);
        const desc = `${bc.commessa} / ${sq.nome} (${membri.join(", ")})`;
        for (const k of strumentiSquadra(sq)) {
          if (!inGriglia.has(k)) inGriglia.set(k, []);
          inGriglia.get(k)!.push(desc);
        }
        if (args?.operatore && membri.some((n: string) => corrisponde(n, args.operatore))) strumentiSquadra(sq).forEach((k: string) => squadreOperatore.add(k));
      }
      let elenco = jira.map((s) => ({ ...s, chi: (s.email && perEmail.get(s.email)) || s.assegnatario || "" }));
      if (args?.cerca) {
        const c = compatto(args.cerca);
        elenco = elenco.filter((s) => compatto(s.key + " " + s.nome).includes(c) || compatto(s.nome).includes(c) || compatto(s.key) === c);
      }
      if (args?.operatore) elenco = elenco.filter((s) => corrisponde(s.chi, args.operatore) || squadreOperatore.has(s.key));
      if (args?.stato) elenco = elenco.filter((s) => corrisponde(s.stato, args.stato));
      const riga1 = (s: typeof elenco[number]) => {
        const sq = inGriglia.get(s.key);
        return `${s.key} · ${s.nome} · ${s.tipo} · ${s.stato || "stato n/d"} · in mano a: ${s.chi || "nessuno"}` +
          (sq ? ` · in Griglia: ${sq.join("; ")}` : " · in Griglia: in nessuna squadra");
      };
      const perStato: Record<string, number> = {};
      elenco.forEach((s) => { perStato[s.stato || "n/d"] = (perStato[s.stato || "n/d"] || 0) + 1; });
      return {
        settimana: descriviSettimana(anno, week),
        totale: elenco.length,
        per_stato: perStato,
        strumenti: elenco.slice(0, MAX_STRUMENTI_ELENCO).map(riga1),
        ...(elenco.length > MAX_STRUMENTI_ELENCO ? { avviso: `Mostrati i primi ${MAX_STRUMENTI_ELENCO} di ${elenco.length}: usa 'cerca', 'stato' o 'operatore'.` } : {}),
        ...(elenco.length ? {} : { esito: "Nessuno strumento GAR corrisponde." }),
      };
    }

    /* ----- get_dpi_catalogo ----- */
    if (name === "get_dpi_catalogo") {
      const core = await riga(1);
      return { dpi_disponibili: core.dpi_disponibili || [], dpi_catalogo: core.dpi_catalogo || {} };
    }

    /* ----- get_registro_esterno ----- */
    if (name === "get_registro_esterno") {
      const tipo = args?.tipo === "limitazioni" ? "limitazioni" : "attestati";
      const core = await riga(1);
      const registro = tipo === "limitazioni" ? (core.limitazioni_registro || {}) : (core.attestati_registro || {});
      let dipendenti = registro.dipendenti || [];
      if (args?.nome) dipendenti = dipendenti.filter((d: any) => corrisponde(d?.nome, args.nome));
      return {
        aggiornato_il: registro.aggiornato_il || null,
        file: registro.file || null,
        totale: dipendenti.length,
        dipendenti: dipendenti.slice(0, 50),
      };
    }

    return { error: `Tool sconosciuto: ${name}` };
  };
}

/* ===================== Esecuzione strumenti (parallela) ===================== */

type Emit = (ev: Record<string, unknown>) => void;
type Chiamata = { id: string; nome: string; args: any };
type Esecutore = (nome: string, args: any) => Promise<unknown>;

/* Risultato troppo grande -> troncato con un avviso (meglio un filtro che 100k token) */
function limita(r: unknown): any {
  const s = JSON.stringify(r ?? null);
  if (s.length <= MAX_RISULTATO) return r;
  return { avviso: "Risultato troppo lungo, troncato: ripeti la chiamata con filtri più stretti.", parziale: s.slice(0, MAX_RISULTATO) };
}

async function eseguiStrumenti(chiamate: Chiamata[], esegui: Esecutore, emit: Emit, info?: { strumenti: string[] }): Promise<any[]> {
  if (info) chiamate.forEach((c) => info.strumenti.push(c.nome));
  emit({ t: "stato", testo: chiamate.map((c) => etichettaStrumento(c.nome, c.args)).join(" · ") + "…" });
  return Promise.all(chiamate.map(async (c) => {
    try { return limita(await esegui(c.nome, c.args || {})); } catch (e) { return { error: msgErr(e) }; }
  }));
}

/* ===================== Lettura stream SSE dei provider ===================== */

async function* leggiSSE(res: Response): AsyncGenerator<{ evento: string; dati: string }> {
  if (!res.body) return;
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  let evento = "";
  let dati: string[] = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      let r = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (r.endsWith("\r")) r = r.slice(0, -1);
      if (r === "") {
        if (dati.length) yield { evento, dati: dati.join("\n") };
        evento = "";
        dati = [];
      } else if (r.startsWith(":")) {
        continue; // commento/keep-alive (OpenRouter: ": OPENROUTER PROCESSING")
      } else if (r.startsWith("event:")) {
        evento = r.slice(6).trim();
      } else if (r.startsWith("data:")) {
        dati.push(r.slice(5).replace(/^ /, ""));
      }
    }
  }
  if (dati.length) yield { evento, dati: dati.join("\n") };
}

/* ===================== Provider adapters (streaming) ===================== */
// Interfaccia comune: (apiKey, model, systemPrompt, question, history, esegui, emit) => Promise<string>

type Storia = { role: string; content: string }[];
/* Cosa è successo nella risposta: modello che ha risposto (con le riserve può non essere
   il primo), passaggi del loop, strumenti chiamati. Va nei log e nell'evento 'fine'. */
type Info = { modello: string; passi: number; strumenti: string[] };
const FINE_PASSI = "Non sono riuscito a rispondere entro il numero massimo di passaggi consentiti.";
const VUOTA = "Non sono riuscito a generare una risposta.";

async function runGemini(apiKey: string, model: string, systemPrompt: string, question: string, history: Storia, esegui: Esecutore, emit: Emit, info: Info): Promise<string> {
  info.modello = model;
  const functionDeclarations = TOOLS.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }));
  const contents: any[] = history.map((h) => ({ role: h.role === "assistant" ? "model" : "user", parts: [{ text: h.content }] }));
  contents.push({ role: "user", parts: [{ text: question }] });

  for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter++) {
    info.passi++;
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents,
          tools: [{ functionDeclarations }],
          generationConfig: { maxOutputTokens: MAX_TOKENS },
        }),
      },
    );
    if (!res.ok) throw await providerError("Gemini", res);
    const parts: any[] = [];
    let testo = "";
    for await (const ev of leggiSSE(res)) {
      let j: any;
      try { j = JSON.parse(ev.dati); } catch { continue; }
      if (j?.error) throw new Error("Gemini: " + String(j.error.message || JSON.stringify(j.error)).slice(0, 300));
      for (const p of j?.candidates?.[0]?.content?.parts || []) {
        parts.push(p); // tutte, così le thoughtSignature tornano al modello
        if (typeof p.text === "string" && p.text && !p.thought) { testo += p.text; emit({ t: "testo", d: p.text }); }
      }
    }
    const functionCalls = parts.filter((p) => p.functionCall).map((p) => p.functionCall);
    if (functionCalls.length === 0) return testo.trim() || VUOTA;
    if (testo) emit({ t: "reset" });
    contents.push({ role: "model", parts });
    const risultati = await eseguiStrumenti(functionCalls.map((fc: any, i: number) => ({ id: String(i), nome: fc.name, args: fc.args || {} })), esegui, emit, info);
    contents.push({
      role: "user",
      parts: functionCalls.map((fc: any, i: number) => ({ functionResponse: { name: fc.name, response: risultati[i] && typeof risultati[i] === "object" && !Array.isArray(risultati[i]) ? risultati[i] : { risultato: risultati[i] } } })),
    });
  }
  return FINE_PASSI;
}

/* Formato OpenAI (chat/completions con tools): Groq e OpenRouter */
const OPENAI_COMPAT: Record<string, { nome: string; url: string; headers: Record<string, string> }> = {
  groq: { nome: "Groq", url: "https://api.groq.com/openai/v1/chat/completions", headers: {} },
  openrouter: {
    nome: "OpenRouter",
    url: "https://openrouter.ai/api/v1/chat/completions",
    headers: { "HTTP-Referer": "https://mmarchetti95.github.io/Gestione-Staffing/", "X-Title": "Gestione Staffing" },
  },
};

async function runOpenAICompat(provider: string, apiKey: string, modelli: string[], systemPrompt: string, question: string, history: Storia, esegui: Esecutore, emit: Emit, info: Info): Promise<string> {
  const cfg = OPENAI_COMPAT[provider];
  // OpenRouter con riserve: `models` in ordine di priorità; altrimenti il solo `model`
  const sceltaModello = provider === "openrouter" && modelli.length > 1 ? { models: modelli } : { model: modelli[0] };
  info.modello = modelli[0];
  const toolsSchema = TOOLS.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
  const messages: any[] = [{ role: "system", content: systemPrompt }];
  for (const h of history) messages.push({ role: h.role === "assistant" ? "assistant" : "user", content: h.content });
  messages.push({ role: "user", content: question });

  for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter++) {
    info.passi++;
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}`, ...cfg.headers },
      body: JSON.stringify({ ...sceltaModello, messages, tools: toolsSchema, tool_choice: "auto", max_tokens: MAX_TOKENS, stream: true }),
    });
    if (!res.ok) throw await providerError(cfg.nome, res);
    let testo = "";
    const calls: any[] = [];
    for await (const ev of leggiSSE(res)) {
      if (ev.dati === "[DONE]") break;
      let j: any;
      try { j = JSON.parse(ev.dati); } catch { continue; }
      if (j?.error) throw new Error(`${cfg.nome}: ${String(j.error.message || JSON.stringify(j.error)).slice(0, 300)}`);
      if (typeof j?.model === "string" && j.model) info.modello = j.model; // con le riserve: chi ha risposto davvero
      const delta = j?.choices?.[0]?.delta || {};
      if (typeof delta.content === "string" && delta.content) { testo += delta.content; emit({ t: "testo", d: delta.content }); }
      for (const tc of delta.tool_calls || []) {
        const idx = typeof tc.index === "number" ? tc.index : calls.length;
        const c = calls[idx] || (calls[idx] = { id: "", type: "function", function: { name: "", arguments: "" } });
        if (tc.id) c.id = tc.id;
        if (tc.function?.name && !c.function.name) c.function.name = tc.function.name;
        if (typeof tc.function?.arguments === "string") c.function.arguments += tc.function.arguments;
      }
    }
    const toolCalls = calls.filter((c) => c && c.function.name).map((c, i) => ({ ...c, id: c.id || `call_${iter}_${i}` }));
    if (toolCalls.length === 0) return testo.trim() || VUOTA;
    if (testo) emit({ t: "reset" });
    messages.push({ role: "assistant", content: testo || null, tool_calls: toolCalls });
    const chiamate = toolCalls.map((tc) => {
      let args: any = {};
      try { args = JSON.parse(tc.function.arguments || "{}"); } catch { /* ignore */ }
      return { id: tc.id, nome: tc.function.name, args };
    });
    const risultati = await eseguiStrumenti(chiamate, esegui, emit, info);
    chiamate.forEach((c, i) => messages.push({ role: "tool", tool_call_id: c.id, content: JSON.stringify(risultati[i]) }));
  }
  return FINE_PASSI;
}

async function runAnthropic(apiKey: string, model: string, systemPrompt: string, question: string, history: Storia, esegui: Esecutore, emit: Emit, info: Info): Promise<string> {
  info.modello = model;
  const toolsSchema = TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
  const messages: any[] = history.map((h) => ({ role: h.role === "assistant" ? "assistant" : "user", content: h.content }));
  messages.push({ role: "user", content: question });
  // Cache del prompt: strumenti + istruzioni sono uguali per tutta la giornata
  const system = [{ type: "text", text: systemPrompt, cache_control: { type: "ephemeral" } }];

  for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter++) {
    info.passi++;
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model, max_tokens: MAX_TOKENS, system, messages, tools: toolsSchema, stream: true }),
    });
    if (!res.ok) throw await providerError("Anthropic", res);
    const blocchi: any[] = [];
    const jsonParziale: string[] = [];
    let testo = "";
    for await (const ev of leggiSSE(res)) {
      let j: any;
      try { j = JSON.parse(ev.dati); } catch { continue; }
      if (j.type === "error") throw new Error("Anthropic: " + String(j.error?.message || "errore nello stream").slice(0, 300));
      if (j.type === "content_block_start") {
        blocchi[j.index] = { ...j.content_block };
        if (j.content_block?.type === "tool_use") { blocchi[j.index].input = {}; jsonParziale[j.index] = ""; }
      } else if (j.type === "content_block_delta") {
        const b = blocchi[j.index];
        const d = j.delta || {};
        if (!b) continue;
        if (d.type === "text_delta") { b.text = (b.text || "") + d.text; testo += d.text; emit({ t: "testo", d: d.text }); }
        else if (d.type === "input_json_delta") jsonParziale[j.index] += d.partial_json || "";
        else if (d.type === "thinking_delta") b.thinking = (b.thinking || "") + (d.thinking || "");
        else if (d.type === "signature_delta") b.signature = d.signature;
      } else if (j.type === "content_block_stop") {
        const b = blocchi[j.index];
        if (b?.type === "tool_use") {
          try { b.input = jsonParziale[j.index] ? JSON.parse(jsonParziale[j.index]) : {}; } catch { b.input = {}; }
        }
      }
    }
    const content = blocchi.filter((b) => b && !(b.type === "text" && !b.text));
    const toolUses = content.filter((c) => c.type === "tool_use");
    if (toolUses.length === 0) return testo.trim() || VUOTA;
    if (testo) emit({ t: "reset" });
    messages.push({ role: "assistant", content });
    const risultati = await eseguiStrumenti(toolUses.map((tu) => ({ id: tu.id, nome: tu.name, args: tu.input || {} })), esegui, emit, info);
    messages.push({ role: "user", content: toolUses.map((tu, i) => ({ type: "tool_result", tool_use_id: tu.id, content: JSON.stringify(risultati[i]) })) });
  }
  return FINE_PASSI;
}

/* ===================== Prompt di sistema ===================== */

/* Contesto della schermata mandato dal widget (v18.335.0), ripulito: testi corti e
   pochi, numeri validi. null = assente o escluso dall'utente. */
type ContestoUi = { anno: number | null; week: number | null; giorno: number | null; dettagli: string[] };

function contestoDa(raw: any): ContestoUi | null {
  if (!raw || typeof raw !== "object") return null;
  const anno = Number(raw.anno);
  const week = Number(raw.settimana);
  const g = Number(raw.giorno);
  const valida = Number.isInteger(anno) && anno > 2000 && anno < 2100 && Number.isInteger(week) && week >= 1 && week <= 53;
  const dettagli = (Array.isArray(raw.dettagli) ? raw.dettagli : [])
    .slice(0, 12)
    .map((d: unknown) => testoBreve(String(d ?? "").replace(/\s+/g, " "), 200))
    .filter(Boolean);
  return {
    anno: valida ? anno : null,
    week: valida ? week : null,
    giorno: valida && raw.giorno !== null && raw.giorno !== undefined && Number.isInteger(g) && g >= 0 && g <= 5 ? g : null,
    dettagli,
  };
}

/* Blocco messo in testa alla domanda corrente */
function testoContesto(ctx: Contesto, ui: ContestoUi): string {
  const righe = ui.dettagli.map((d) => "- " + d);
  if (ui.anno && ui.week) {
    const stessa = ui.anno === ctx.corrente.anno && ui.week === ctx.corrente.week;
    righe.push("- settimana mostrata: " + descriviSettimana(ui.anno, ui.week) +
      (stessa ? " (è la settimana di oggi)" : "") +
      (ui.giorno !== null ? `, giorno selezionato: ${ui.giorno} (${GIORNI_ESTESI[ui.giorno]} ${ddmm(dataGiorno(ui.anno, ui.week, ui.giorno))})` : ""));
  }
  if (!righe.length) return "";
  return "[Cosa sto guardando nell'app mentre faccio la domanda]\n" + righe.join("\n");
}

function promptDiSistema(ctx: Contesto, griglia: { anno: number; week: number } | null, customInstructions: string): string {
  const o = ctx.oggi;
  const dataOggi = `${String(o.d).padStart(2, "0")}/${String(o.m).padStart(2, "0")}/${o.y}`;
  const giornoGriglia = o.dow <= 5
    ? `Oggi in Griglia è il giorno ${o.dow} (${GIORNI_ESTESI[o.dow]}).`
    : "Oggi è domenica: in Griglia non c'è; 'domani' è il giorno 0 della settimana successiva.";
  // griglia = solo client vecchi senza `contesto`: la settimana aperta in Griglia
  const stessa = griglia && griglia.anno === ctx.corrente.anno && griglia.week === ctx.corrente.week;
  let p =
    "Sei l'assistente della Dashboard Staffing di Eagleprojects (reparto rilievi/surveying).\n" +
    `Oggi è ${GIORNI_ESTESI[o.dow]} ${dataOggi}, settimana ISO ${ctx.corrente.week} del ${ctx.corrente.anno} (${etichettaGiorno(ctx.corrente.anno, ctx.corrente.week, 0)} – ${etichettaGiorno(ctx.corrente.anno, ctx.corrente.week, 5)}). ` +
    "Nella Griglia i giorni sono 0 = lunedì, 1 = martedì, 2 = mercoledì, 3 = giovedì, 4 = venerdì, 5 = sabato. " + giornoGriglia + "\n" +
    "'Oggi', 'domani', 'questa settimana', 'la prossima' si riferiscono al calendario qui sopra: gli strumenti senza anno/settimana usano già la settimana di oggi. " +
    (!griglia
      ? "\n"
      : stessa
      ? "L'utente ha aperta in Griglia proprio questa settimana.\n"
      : `L'utente ha aperta in Griglia la settimana ${griglia.week} del ${griglia.anno}: usala solo se parla della settimana che sta guardando.\n`) +
    "Contesto: la domanda può iniziare con un blocco «[Cosa sto guardando nell'app…]» (schermata, tab, settimana mostrata, filtri, pannello aperto). " +
    "Usalo per capire 'qui', 'questo cantiere', 'questa squadra', 'questa commessa', 'quello che vedo'. " +
    "Se la domanda non indica un periodo e riguarda ciò che l'utente sta guardando, usa la settimana mostrata (e il giorno selezionato, se c'è); " +
    "se invece dice 'oggi', 'domani', 'questa settimana' valgono le date di calendario. Se il contesto non c'entra con la domanda, ignoralo. Non ripeterlo nella risposta.\n" +
    "Regole:\n" +
    "- Rispondi in italiano, breve e concreto, basandoti SOLO sui dati degli strumenti: non inventare nomi, date o numeri. Se un dato manca, dillo.\n" +
    "- 'Dove si trova / con chi è / cosa fa X' → dove_lavora (una chiamata basta). Strumenti, droni, laser scanner, codici GAR (es. 'RIEGL 1') → get_strumenti.\n" +
    "- Chiama nello stesso turno, in parallelo, gli strumenti che non dipendono l'uno dall'altro, e usa i filtri per leggere solo ciò che serve.\n" +
    "- Formato: frasi brevi, **grassetto** ed elenchi puntati con '- '. Niente tabelle né titoli markdown: la chat è un riquadro stretto.\n" +
    "- Link: quando nomini un operatore, un cantiere/comune o una commessa che compaiono nei risultati degli strumenti, scrivilo come link, copiando il nome esatto dai dati: " +
    "[[op:Nome Cognome]], [[cantiere:Nome]], [[commessa:Nome]]. Per op e cantiere aggiungi |sNN con la settimana ISO dei dati e, se parli di un giorno preciso, |gN (0 = lunedì … 5 = sabato); " +
    "|aAAAA solo se l'anno non è quello di oggi. Esempi: [[op:Mario Rossi|s49|g2]], [[cantiere:Sondrio|s49]], [[commessa:SINFI]]. " +
    "Il link sostituisce il nome (non ripeterlo accanto); non metterlo dentro il **grassetto**; niente link per nomi che non vengono dai dati; al massimo un link per nome per risposta, alla prima menzione.";
  if (customInstructions) {
    p += "\nIstruzioni aggiuntive impostate dall'amministratore (rispettale insieme a quelle sopra, senza contraddire la regola di non inventare dati): " + customInstructions;
  }
  return p;
}

/* ===================== Handler ===================== */

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "Metodo non consentito" }, 405);

  const authz = req.headers.get("Authorization") || "";
  if (!authz.startsWith("Bearer ")) return json({ error: "Non autenticato" }, 401);
  const jwt = authz.slice("Bearer ".length);

  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_ROLE_KEY) {
    return json({ error: "Configurazione mancante (SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY)" }, 500);
  }

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: authz } },
  });

  let payload: any;
  try { payload = await req.json(); } catch { return json({ error: "JSON non valido" }, 400); }
  const action = String(payload?.action || "");

  try {
    // utente e impostazioni in parallelo: sono indipendenti
    const [{ data: callerData, error: callerErr }, { data: settings, error: sErr }] = await Promise.all([
      admin.auth.getUser(jwt),
      admin.from("ai_assistant_settings").select("enabled, provider, model, custom_instructions").eq("id", 1).maybeSingle(),
    ]);
    if (callerErr || !callerData?.user) return json({ error: "Sessione non valida" }, 401);
    const role = callerData.user.app_metadata?.role || "operatore";
    if (role === "guest") return json({ error: "Funzione non disponibile per il tuo ruolo" }, 403);
    if (sErr) throw sErr;
    const enabled = !!(settings as any)?.enabled;

    if (action === "status") {
      return json({ enabled });
    }

    if (action === "ask") {
      if (!enabled) return json({ error: "L'assistente AI è disattivato dall'amministratore." }, 200);

      const question = String(payload?.question || "").trim().slice(0, 2000);
      if (!question) return json({ error: "Domanda vuota" }, 400);

      const oggi = oggiRoma();
      const ctx: Contesto = { oggi, corrente: settimanaIso(oggi.y, oggi.m, oggi.d) };
      // Client dal v18.335.0: `contesto` (oggetto, o false se escluso). Client vecchi: solo
      // anno/settimana della Griglia, detti nel prompt di sistema come prima.
      const nuovoClient = payload?.contesto !== undefined;
      const ui = contestoDa(payload?.contesto);
      const griglia = nuovoClient ? null : {
        anno: Number(payload?.anno) || ctx.corrente.anno,
        week: Number(payload?.settimana) || ctx.corrente.week,
      };
      const blocco = ui ? testoContesto(ctx, ui) : "";
      const domanda = blocco ? blocco + "\n\n" + question : question;

      const rawHistory = Array.isArray(payload?.history) ? payload.history : [];
      const history = rawHistory
        .slice(-MAX_HISTORY_MESSAGES)
        .filter((h: any) => h && (h.role === "user" || h.role === "assistant") && typeof h.content === "string")
        .map((h: any) => ({ role: h.role, content: String(h.content).slice(0, 4000) }));
      // la domanda corrente arriva anche in coda alla history dal client: non duplicarla
      if (history.length && history[history.length - 1].role === "user" && history[history.length - 1].content.trim() === question) history.pop();
      while (history.length && history[0].role === "assistant") history.shift(); // la conversazione parte da una domanda

      const provider = (settings as any)?.provider || "gemini";
      const modelli = modelliDa((settings as any)?.model);
      if (!modelli.length) modelli.push("gemini-2.5-flash");
      const model = modelli[0];
      const { data: apiKey, error: kErr } = await admin.rpc("ai_assistant_get_provider_key", { p_provider: provider });
      if (kErr) throw kErr;
      if (!apiKey) {
        return json({ error: "Nessuna API key configurata per il provider scelto (" + provider + "). Contatta l'amministratore." }, 200);
      }

      const esegui = makeToolExecutor(userClient, ctx);
      const systemPrompt = promptDiSistema(ctx, griglia, String((settings as any)?.custom_instructions || "").trim());

      const info: Info = { modello: model, passi: 0, strumenti: [] };
      const t0 = Date.now();
      const esegui1 = (emit: Emit): Promise<string> => {
        if (provider === "gemini") return runGemini(apiKey, model, systemPrompt, domanda, history, esegui, emit, info);
        if (provider === "groq" || provider === "openrouter") return runOpenAICompat(provider, apiKey, modelli, systemPrompt, domanda, history, esegui, emit, info);
        if (provider === "anthropic") return runAnthropic(apiKey, model, systemPrompt, domanda, history, esegui, emit, info);
        throw new Error("Provider configurato non valido");
      };
      // "openrouter/free" e simili sono instradatori: rispondono sempre con un altro nome,
      // che non è una riserva. riserva = ha risposto un modello diverso dal primo configurato.
      const instradatore = /^openrouter\//.test(model);
      const usatoAltro = () => !stessoModello(info.modello, model);
      const riserva = () => usatoAltro() && !instradatore;
      // Una riga di log per domanda (mai il testo): serve a confrontare modelli e tempi
      // con i log delle Edge Function.
      const registra = (esito: string) => {
        console.log(JSON.stringify({
          evento: "ai-assistant", esito, provider, configurati: modelli, modello: info.modello,
          riserva: riserva(), passi: info.passi, strumenti: info.strumenti, ms: Date.now() - t0,
        }));
      };
      const run = async (emit: Emit): Promise<string> => {
        try {
          const r = await esegui1(emit);
          registra("ok");
          return r;
        } catch (e) {
          registra("errore: " + msgErr(e).slice(0, 200));
          throw e;
        }
      };
      // Sotto la risposta il client mostra chi ha risposto solo quando non è il primo
      // modello configurato (riserva, o il modello scelto da un instradatore)
      const chiHaRisposto = () => (usatoAltro() ? { modello_usato: info.modello, riserva: riserva() } : {});

      if (!payload?.stream) {
        const answer = await run(() => {});
        return json({ answer, ...chiHaRisposto() });
      }

      const enc = new TextEncoder();
      const body = new ReadableStream({
        async start(controller) {
          let chiuso = false;
          const emit: Emit = (ev) => {
            if (chiuso) return;
            try { controller.enqueue(enc.encode("data: " + JSON.stringify(ev) + "\n\n")); } catch { chiuso = true; }
          };
          try {
            emit({ t: "stato", testo: "Penso…" });
            const answer = await run(emit);
            emit({ t: "fine", answer, ...chiHaRisposto() });
          } catch (e) {
            emit({ t: "errore", errore: msgErr(e) });
          } finally {
            chiuso = true;
            try { controller.close(); } catch { /* già chiuso */ }
          }
        },
      });
      return new Response(body, {
        headers: { ...CORS_HEADERS, "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache" },
      });
    }

    return json({ error: "Azione non riconosciuta" }, 400);
  } catch (e) {
    return json({ error: msgErr(e) }, 500);
  }
});
