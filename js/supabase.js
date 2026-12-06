/* ============================================================
   CHATLY — Supabase configuration
   Reads the public project URL and Publishable/anon key from
   Vite environment variables. Never put secret keys here.
   ============================================================ */

import { createClient } from "@supabase/supabase-js";

const rawUrl = (import.meta.env.VITE_SUPABASE_URL ?? "").trim();
const rawKey = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? "").trim();

export const supabaseUrl = rawUrl.replace(/\/+$/, "");
export const supabaseAnonKey = rawKey;

/* Reject values that are still placeholders so the app can load
   normally before real credentials are added to .env. */
const looksLikePlaceholder = /your[-_ ]?project|your[-_ ]?publishable|replace[-_ ]?me|example\.com/i;
const looksLikeSecretKey = /^sb_secret_/i.test(rawKey);

/* Decode a legacy Supabase JWT only to make sure a service_role key
   was not pasted into the public environment file. */
function jwtRole(key) {
  try {
    const segment = key.split(".")[1];
    if (!segment) return "";
    const payload = JSON.parse(
      atob(segment.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(segment.length / 4) * 4, "="))
    );
    return String(payload.role || "");
  } catch {
    return "";
  }
}

const hasSecretKey = looksLikeSecretKey || jwtRole(rawKey) === "service_role";

export const isSupabaseConfigured =
  /^https?:\/\/.+/i.test(supabaseUrl) &&
  rawKey.length >= 20 &&
  !looksLikePlaceholder.test(`${supabaseUrl} ${rawKey}`) &&
  !hasSecretKey;

if (hasSecretKey) {
  console.error(
    "[Chatly] A Supabase secret/service_role key was found in VITE_SUPABASE_ANON_KEY. " +
      "Use only the Publishable key (or legacy anon key) in the browser."
  );
}

/* The client stays null until both public environment variables are set.
   Sessions persist in localStorage and refresh automatically when the
   browser reopens. This keeps the existing Chatly frontend working
   without credentials. */
export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: "chatly-auth",
      },
    })
  : null;

/* Lightweight connectivity check. It does not read or write app data. */
export async function checkSupabaseConnection({ timeoutMs = 8000 } = {}) {
  if (!isSupabaseConfigured || !supabase) {
    return {
      ok: false,
      reason: "not-configured",
      message:
        "Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env, then restart the Vite dev server.",
    };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = performance.now();

  try {
    const response = await fetch(`${supabaseUrl}/auth/v1/health`, {
      method: "GET",
      headers: { apikey: supabaseAnonKey },
      signal: controller.signal,
    });

    let payload = null;
    try {
      payload = await response.json();
    } catch {
      /* A non-JSON response still proves the endpoint was reached. */
    }

    return {
      ok: response.ok,
      status: response.status,
      service: payload?.name || "Supabase",
      version: payload?.version || "",
      durationMs: Math.round(performance.now() - startedAt),
    };
  } catch (error) {
    return {
      ok: false,
      reason: error?.name === "AbortError" ? "timeout" : "network-error",
      message: error?.message || "Unable to reach Supabase.",
      durationMs: Math.round(performance.now() - startedAt),
    };
  } finally {
    window.clearTimeout(timer);
  }
}
