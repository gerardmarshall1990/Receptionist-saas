"use client";
/**
 * Search state shared by the admin header box and the closer app: debounced public.search_hq calls (stale ones
 * aborted), live Settings for the net figures, and the user's last 10 searches (public.search_recent, server-side so
 * they follow the user from laptop to phone).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { FinanceSettings } from "@/lib/finance";
import { addRecent, DEBOUNCE_MS, EMPTY, MIN_CHARS, RECENT_MAX, type Recent, type SearchResult } from "@/lib/search";

let settingsPromise: Promise<FinanceSettings | null> | null = null;
function loadSettings(): Promise<FinanceSettings | null> {
  settingsPromise ??= (async () => {
    const { data } = await supabaseBrowser().from("settings").select("*").eq("id", 1).maybeSingle();
    return (data as FinanceSettings | null) ?? null;
  })();
  return settingsPromise;
}

export function useSearch(mode: "admin" | "closer") {
  const sb = supabaseBrowser();
  const [q, setQ] = useState("");
  const [res, setRes] = useState<SearchResult>(EMPTY);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [settings, setSettings] = useState<FinanceSettings | null>(null);
  const [recent, setRecent] = useState<Recent[]>([]);
  const ctrl = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);

  const loadRecent = useCallback(async () => {
    const { data } = await sb.from("search_recent").select("q,label,href,created_at").order("created_at", { ascending: false }).limit(RECENT_MAX);
    if (data) setRecent(data as Recent[]);
  }, [sb]);

  const run = useCallback((text: string) => {
    setQ(text);
    if (timer.current) clearTimeout(timer.current);
    ctrl.current?.abort();
    const mine = ++seq.current;
    if (text.trim().length < MIN_CHARS) { setRes(EMPTY); setLoading(false); setError(""); return; }
    setLoading(true);
    timer.current = setTimeout(async () => {
      const c = new AbortController();
      ctrl.current = c;
      if (!settings) loadSettings().then(setSettings).catch(() => {});
      const { data, error: e } = await sb.rpc("search_hq", { q: text, p_mine: mode === "closer" }).abortSignal(c.signal);
      if (mine !== seq.current || c.signal.aborted) return;
      setLoading(false);
      if (e) { setError(e.message.includes("abort") ? "" : "Search isn't available right now."); return; }
      setError("");
      setRes({ ...EMPTY, ...(data as SearchResult) });
    }, DEBOUNCE_MS);
  }, [sb, mode, settings]);

  /** remember a search (and what was picked); best effort */
  const remember = useCallback(async (text: string, label: string | null, href: string | null) => {
    const t = text.trim();
    if (!t) return;
    setRecent((r) => addRecent(r, { q: t, label, href }));
    await sb.rpc("search_remember", { p_q: t, p_label: label, p_href: href });
  }, [sb]);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); ctrl.current?.abort(); }, []);

  return { q, run, res, loading, error, settings, recent, loadRecent, remember, setQ };
}
