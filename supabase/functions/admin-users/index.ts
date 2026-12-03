// supabase/functions/admin-users/index.ts
//
// Edge Function: gestione utenti (elenco, creazione, cambio ruolo, eliminazione, nuova password,
// disattivazione) per Amministrazione → Utenti e accessi (src/js/admin-utenti.js). Usa la
// service_role key (mai esposta al client, iniettata automaticamente da Supabase come env var
// per ogni Edge Function) per chiamare l'Admin API di Supabase Auth.
// Versionata nel repo dalla v18.362.0 (prima viveva solo su Supabase, versione 3).
//
// Autenticazione: il chiamante deve avere un JWT valido (verify_jwt=true a
// livello di gateway, quindi la firma e' gia' verificata quando questo codice
// gira) E ruolo 'admin'. Il ruolo NON viene letto dai claim del JWT ma
// ririchiesto via Admin API (getUser), perche' un JWT gia' emesso resta
// valido fino a scadenza anche se un altro admin ha nel frattempo retrocesso
// quell'utente: fidarsi del claim permetterebbe a un ex-admin di continuare
// a gestire utenti finche' il token non scade.
//
// Gerarchia ruoli: admin (tutto) / responsabile (RW, no funzioni admin-only) /
// operatore (sola lettura) / guest (sola lettura, solo sulle pagine elencate
// in app_metadata.guest_pages). Il RW effettivo e' applicato dalla RLS su
// staffing_state (solo admin/responsabile scrivono), qui si valida solo che
// il ruolo richiesto sia uno dei 4 e si gestisce guest_pages.
//
// Contratto richiesta (POST, JSON):
//   { action: 'list' }
//   { action: 'create', email, password, role, guestPages? }
//   { action: 'updateRole', userId, role, guestPages? }
//   { action: 'delete', userId }
//   { action: 'setPassword', userId, password }        (v18.362.0)
//   { action: 'disattiva', userId } | { action: 'riattiva', userId }   (v18.362.0)
//   { action: 'setAree', userId, aree: string[] }      (v18.367.0, Aree aziendali)
//     Disattivato = ban di Supabase Auth: non può più entrare né rinnovare la sessione; chi è
//     collegato esce al più tardi alla scadenza del token (un'ora). Riattivabile, a differenza
//     dell'eliminazione, e il registro attività resta legato alla stessa email.
//
// Contratto risposta (JSON): { users: [...] } | { user: {...} } | { ok: true } | { error }
//
// Dove sta il ruolo (v18.367.0): in app_metadata { role, guest_pages, aree }, che solo la
// service_role può scrivere. Prima era in user_metadata, che ogni utente può cambiarsi da solo
// con auth.updateUser() — e le RLS se ne fidavano. user_metadata.role resta scritto come copia
// per i client vecchi ancora aperti, ma nessuna regola lo legge più.

import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

const ROLES = ["admin", "responsabile", "operatore", "guest"];
const BAN_PER_SEMPRE = "876000h";   // 100 anni: Supabase Auth non ha un ban senza scadenza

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

// Ruolo letto da app_metadata; senza ruolo = operatore (sola lettura), come le RLS.
function ruoloDi(u: any): string {
  const r = u?.app_metadata?.role;
  return ROLES.includes(r) ? r : "operatore";
}

function summarizeUser(u: any) {
  const role = ruoloDi(u);
  const am = u.app_metadata || {};
  const bannedUntil = u.banned_until || null;
  return {
    id: u.id,
    email: u.email,
    role,
    guest_pages: role === "guest" && Array.isArray(am.guest_pages) ? am.guest_pages : [],
    aree: Array.isArray(am.aree) ? am.aree : [],
    created_at: u.created_at,
    last_sign_in_at: u.last_sign_in_at,
    email_confirmed_at: u.email_confirmed_at,
    banned_until: bannedUntil,
    disattivato: !!bannedUntil && new Date(bannedUntil).getTime() > Date.now(),
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "Metodo non consentito" }, 405);

  const authz = req.headers.get("Authorization") || "";
  if (!authz.startsWith("Bearer ")) return json({ error: "Non autenticato" }, 401);
  const jwt = authz.slice("Bearer ".length);

  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    return json({ error: "Configurazione mancante (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)" }, 500);
  }

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: callerData, error: callerErr } = await admin.auth.getUser(jwt);
  if (callerErr || !callerData?.user) return json({ error: "Sessione non valida" }, 401);
  const caller = callerData.user;
  if (ruoloDi(caller) !== "admin") {
    return json({ error: "Solo un amministratore può gestire gli utenti" }, 403);
  }

  let payload: any;
  try { payload = await req.json(); } catch { return json({ error: "JSON non valido" }, 400); }
  const action = String(payload?.action || "");

  // Normalizza guestPages (array di stringhe, dedup) solo se il ruolo e' guest.
  function guestPagesFor(role: string): string[] {
    if (role !== "guest") return [];
    const raw = Array.isArray(payload?.guestPages) ? payload.guestPages : [];
    return Array.from(new Set(raw.map((p: unknown) => String(p)).filter(Boolean)));
  }
  function areeDa(raw: unknown): string[] {
    const a = Array.isArray(raw) ? raw : [];
    return Array.from(new Set(a.map((p: unknown) => String(p).trim()).filter((p) => /^[a-z0-9_-]{1,40}$/.test(p))));
  }

  try {
    if (action === "list") {
      const users: any[] = [];
      let page = 1;
      const perPage = 200;
      while (true) {
        const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
        if (error) throw error;
        users.push(...(data?.users || []));
        if (!data?.users || data.users.length < perPage) break;
        page++;
      }
      users.sort((a, b) => (a.email || "").localeCompare(b.email || ""));
      return json({ users: users.map(summarizeUser) });
    }

    if (action === "create") {
      const email = String(payload?.email || "").trim().toLowerCase();
      const password = String(payload?.password || "");
      const role = String(payload?.role || "responsabile");
      if (!email || !password) return json({ error: "Email e password sono obbligatorie" }, 400);
      if (password.length < 6) return json({ error: "La password deve essere di almeno 6 caratteri" }, 400);
      if (!ROLES.includes(role)) return json({ error: "Ruolo non valido" }, 400);
      const gp = guestPagesFor(role);
      const { data, error } = await admin.auth.admin.createUser({
        email, password, email_confirm: true,
        app_metadata: { role, guest_pages: gp, aree: areeDa(payload?.aree) },
        user_metadata: { role, guest_pages: gp },
      });
      if (error) throw error;
      return json({ user: summarizeUser(data.user) });
    }

    if (action === "updateRole") {
      const userId = String(payload?.userId || "");
      const role = String(payload?.role || "");
      if (!userId) return json({ error: "userId mancante" }, 400);
      if (!ROLES.includes(role)) return json({ error: "Ruolo non valido" }, 400);
      if (userId === caller.id && role !== "admin") {
        return json({ error: "Non puoi rimuovere il ruolo admin al tuo stesso account" }, 400);
      }
      const { data: target, error: getErr } = await admin.auth.admin.getUserById(userId);
      if (getErr || !target?.user) return json({ error: "Utente non trovato" }, 404);
      const gp = guestPagesFor(role);
      const { data, error } = await admin.auth.admin.updateUserById(userId, {
        app_metadata: { ...(target.user.app_metadata || {}), role, guest_pages: gp },
        user_metadata: { ...(target.user.user_metadata || {}), role, guest_pages: gp },
      });
      if (error) throw error;
      return json({ user: summarizeUser(data.user) });
    }

    if (action === "setAree") {
      const userId = String(payload?.userId || "");
      if (!userId) return json({ error: "userId mancante" }, 400);
      const { data: target, error: getErr } = await admin.auth.admin.getUserById(userId);
      if (getErr || !target?.user) return json({ error: "Utente non trovato" }, 404);
      const { data, error } = await admin.auth.admin.updateUserById(userId, {
        app_metadata: { ...(target.user.app_metadata || {}), aree: areeDa(payload?.aree) },
      });
      if (error) throw error;
      return json({ user: summarizeUser(data.user) });
    }

    if (action === "delete") {
      const userId = String(payload?.userId || "");
      if (!userId) return json({ error: "userId mancante" }, 400);
      if (userId === caller.id) return json({ error: "Non puoi eliminare il tuo stesso account" }, 400);
      const { error } = await admin.auth.admin.deleteUser(userId);
      if (error) throw error;
      return json({ ok: true });
    }

    if (action === "setPassword") {
      const userId = String(payload?.userId || "");
      const password = String(payload?.password || "");
      if (!userId) return json({ error: "userId mancante" }, 400);
      if (password.length < 6) return json({ error: "La password deve essere di almeno 6 caratteri" }, 400);
      const { data, error } = await admin.auth.admin.updateUserById(userId, { password });
      if (error) throw error;
      return json({ user: summarizeUser(data.user) });
    }

    if (action === "disattiva" || action === "riattiva") {
      const userId = String(payload?.userId || "");
      if (!userId) return json({ error: "userId mancante" }, 400);
      if (userId === caller.id) return json({ error: "Non puoi disattivare il tuo stesso account" }, 400);
      const { data, error } = await admin.auth.admin.updateUserById(userId, {
        ban_duration: action === "disattiva" ? BAN_PER_SEMPRE : "none",
      } as any);
      if (error) throw error;
      return json({ user: summarizeUser(data.user) });
    }

    return json({ error: "Azione non riconosciuta" }, 400);
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
