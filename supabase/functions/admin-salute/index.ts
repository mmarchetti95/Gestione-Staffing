// supabase/functions/admin-salute/index.ts  (v18.362.0)
//
// Edge Function di sola lettura per Amministrazione → Panoramica (src/js/admin.js): dice se i
// collegamenti esterni usati dalle altre Edge Function funzionano, senza mai restituire i segreti.
//   - Jira: GET /rest/api/3/myself con JIRA_BASE_URL / JIRA_EMAIL / JIRA_API_TOKEN (gli stessi
//     secret delle jira-*): ok + nome dell'account di servizio, oppure il codice HTTP.
//   - Tempo: token da TEMPO_API_TOKEN, altrimenti Vault 'tempo_api_token' via tempo_get_api_token()
//     (come jira-worklog-edit); se c'è, GET /4/work-attributes (lettura leggera) per vedere se è valido.
// Solo admin (ruolo riletto via Admin API, non dai claim del JWT). verify_jwt = true.
//
// Risposta: { jira: { configurato, ok, account?, stato?, errore?, ms },
//             tempo: { configurato, origine?: 'env'|'vault', ok?, stato?, errore?, ms? } }

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const JIRA_BASE_URL = (Deno.env.get("JIRA_BASE_URL") || "").replace(/\/+$/, "");
const JIRA_EMAIL = Deno.env.get("JIRA_EMAIL") || "";
const JIRA_API_TOKEN = Deno.env.get("JIRA_API_TOKEN") || "";
const TEMPO_API_URL = (Deno.env.get("TEMPO_API_URL") || "https://api.tempo.io").replace(/\/+$/, "");
const TIMEOUT_MS = 10000;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}

async function prova(url: string, headers: Record<string, string>) {
  const t0 = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers, signal: ctl.signal });
    let corpo: any = null;
    try { corpo = await res.json(); } catch { /* non JSON */ }
    return { ok: res.ok, stato: res.status, corpo, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, stato: 0, corpo: null, ms: Date.now() - t0, errore: (e as Error)?.name === "AbortError" ? "nessuna risposta in 10 s" : String((e as Error)?.message || e) };
  } finally {
    clearTimeout(timer);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "Metodo non consentito" }, 405);
  const authz = req.headers.get("Authorization") || "";
  if (!authz.startsWith("Bearer ")) return json({ error: "Non autenticato" }, 401);
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) return json({ error: "Configurazione mancante (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)" }, 500);

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: callerData, error: callerErr } = await admin.auth.getUser(authz.slice("Bearer ".length));
  if (callerErr || !callerData?.user) return json({ error: "Sessione non valida" }, 401);
  if (callerData.user.user_metadata?.role !== "admin") return json({ error: "Solo un amministratore può leggere lo stato dei collegamenti" }, 403);

  const verificaJira = async () => {
    if (!JIRA_BASE_URL || !JIRA_EMAIL || !JIRA_API_TOKEN) return { configurato: false, ok: false, errore: "Secret Jira non configurati" };
    const r = await prova(`${JIRA_BASE_URL}/rest/api/3/myself`, {
      Authorization: "Basic " + btoa(`${JIRA_EMAIL}:${JIRA_API_TOKEN}`), Accept: "application/json",
    });
    return {
      configurato: true, ok: r.ok, stato: r.stato, ms: r.ms,
      account: r.ok ? (r.corpo?.displayName || r.corpo?.emailAddress || "") : undefined,
      errore: r.ok ? undefined : (r.errore || (r.stato === 401 ? "token non valido o scaduto" : r.stato === 403 ? "accesso negato" : "HTTP " + r.stato)),
    };
  };

  const verificaTempo = async () => {
    let token = Deno.env.get("TEMPO_API_TOKEN") || "";
    let origine: "env" | "vault" | undefined = token ? "env" : undefined;
    if (!token) {
      const { data: tok } = await admin.rpc("tempo_get_api_token");
      token = typeof tok === "string" ? tok.trim() : "";
      if (token) origine = "vault";
    }
    if (!token) return { configurato: false };
    const r = await prova(`${TEMPO_API_URL}/4/work-attributes`, { Authorization: `Bearer ${token}`, Accept: "application/json" });
    return {
      configurato: true, origine, ok: r.ok, stato: r.stato, ms: r.ms,
      errore: r.ok ? undefined : (r.errore || (r.stato === 401 ? "token non valido o scaduto" : "HTTP " + r.stato)),
    };
  };

  const [jira, tempo] = await Promise.all([verificaJira(), verificaTempo()]);
  return json({ jira, tempo });
});
