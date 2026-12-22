import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

/** Load .env.local / .env (never printed) and return a service-role client for scripts. */
export function serviceClient() {
  for (const f of [".env.local", ".env"]) {
    const p = path.join(process.cwd(), f);
    if (fs.existsSync(p)) process.loadEnvFile(p);
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in hq/.env.local first.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
