/* ============================================================
   CHATLY — Supabase connectivity smoke test
   Runs once through the Vite dev server. It only performs a
   read-only health request and never touches app data or auth.
   ============================================================ */

import { checkSupabaseConnection, isSupabaseConfigured } from "./supabase.js";

/* Available in the browser console for a manual re-check:
   await checkSupabaseConnection() */
window.checkSupabaseConnection = checkSupabaseConnection;

if (!isSupabaseConfigured) {
  console.warn(
    "[Chatly] Supabase is not configured yet. " +
      "Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env, then restart the Vite dev server."
  );
} else {
  console.info("[Chatly] Supabase credentials detected. Running connection test…");
  checkSupabaseConnection().then((result) => {
    if (result.ok) {
      console.info(
        `[Chatly] Supabase connected (${result.service}${result.version ? ` ${result.version}` : ""}) in ${result.durationMs} ms.`
      );
    } else {
      console.warn("[Chatly] Supabase connection test failed:", result);
    }
  });
}
