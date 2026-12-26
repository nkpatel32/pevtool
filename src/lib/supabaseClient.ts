import { createClient, SupabaseClient } from "@supabase/supabase-js";

export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

let cachedClient: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient {
  if (cachedClient) return cachedClient;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error("Presets & auth service is not configured.");
  }
  cachedClient = createClient(url, key);
  return cachedClient;
}

export const MAX_SESSION_MS = 2 * 24 * 60 * 60 * 1000; // 2 days (48 hours)
const LOGIN_TS_KEY = "pev_login_timestamp";

export function recordLoginTimestamp(): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(LOGIN_TS_KEY, String(Date.now()));
}

export function ensureLoginTimestamp(): void {
  if (typeof window === "undefined") return;
  if (!window.localStorage.getItem(LOGIN_TS_KEY)) {
    window.localStorage.setItem(LOGIN_TS_KEY, String(Date.now()));
  }
}

export function isSessionExpired(): boolean {
  if (typeof window === "undefined") return false;
  const raw = window.localStorage.getItem(LOGIN_TS_KEY);
  if (!raw) return false;
  const ts = Number(raw);
  if (!Number.isFinite(ts)) return true;
  return Date.now() - ts >= MAX_SESSION_MS;
}

export function clearLoginTimestamp(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(LOGIN_TS_KEY);
}
