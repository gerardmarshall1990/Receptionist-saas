"use client";
/**
 * Offline save queue for the closer app. Every save is written to localStorage first, then synced in order.
 * Activities carry a client_id and leads/visits a client-made id, so a retried sync can't create duplicates
 * (inserts use ON CONFLICT DO NOTHING). A save the server rejects (e.g. no longer your territory) is kept
 * with its error so nothing silently disappears.
 */
import { supabaseBrowser } from "./supabase/client";

export type QueuedOp =
  | { kind: "activity"; id: string; row: Record<string, unknown> }
  | { kind: "lead"; id: string; row: Record<string, unknown> }
  | { kind: "visit"; id: string; row: Record<string, unknown> }
  | { kind: "lead_update"; id: string; row: Record<string, unknown> };
type Stored = QueuedOp & { tries: number; error?: string; queued_at: string };

const KEY = "hq.queue.v1";
const listeners = new Set<() => void>();

function read(): Stored[] {
  try { return JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch { return []; }
}
function write(q: Stored[]) {
  try { localStorage.setItem(KEY, JSON.stringify(q)); } catch { /* storage full or blocked */ }
  listeners.forEach((f) => f());
}

export function uuid(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID()
    : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === "x" ? r : (r & 3) | 8).toString(16); });
}

export function enqueue(op: QueuedOp) {
  write([...read(), { ...op, tries: 0, queued_at: new Date().toISOString() }]);
  void sync();
}
export function pending(): Stored[] { return read(); }
export function onQueueChange(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; }

let syncing = false;
export async function sync(): Promise<{ sent: number; left: number }> {
  if (syncing || (typeof navigator !== "undefined" && !navigator.onLine)) return { sent: 0, left: read().length };
  syncing = true;
  const sb = supabaseBrowser();
  let sent = 0;
  try {
    for (;;) {
      const q = read();
      const op = q.find((o) => !o.error);
      if (!op) break;
      let error: { message: string; code?: string } | null = null;
      try {
        if (op.kind === "activity") ({ error } = await sb.from("activities").upsert(op.row, { onConflict: "client_id", ignoreDuplicates: true }));
        else if (op.kind === "lead") ({ error } = await sb.from("leads").upsert(op.row, { onConflict: "id", ignoreDuplicates: true }));
        else if (op.kind === "visit") ({ error } = await sb.from("visits").upsert(op.row, { onConflict: "id", ignoreDuplicates: true }));
        else { const { id, ...rest } = op.row as { id: string }; ({ error } = await sb.from("leads").update(rest).eq("id", id)); }
      } catch (e) {
        error = { message: (e as Error).message, code: "network" };
      }
      const now = read();
      const i = now.findIndex((o) => o.id === op.id && o.kind === op.kind);
      if (!error) { now.splice(i, 1); write(now); sent++; continue; }
      const transient = error.code === "network" || /fetch|network|timeout|Failed/i.test(error.message);
      if (transient) { now[i] = { ...now[i], tries: now[i].tries + 1 }; write(now); break; }
      now[i] = { ...now[i], error: error.message }; write(now); // keep it, flagged, and move on
    }
  } finally { syncing = false; }
  return { sent, left: read().length };
}

export function dropFailed(id: string) { write(read().filter((o) => o.id !== id)); }

if (typeof window !== "undefined") {
  window.addEventListener("online", () => void sync());
  setInterval(() => void sync(), 30000);
}
