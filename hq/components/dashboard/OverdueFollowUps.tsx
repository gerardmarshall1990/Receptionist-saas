"use client";
/** Dashboard card: follow-ups past their due time and not done (every closer), plus the admin's unread notifications. */
import { useCallback, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { dueLabel } from "@/components/team/FollowUps";

interface Row {
  id: string; title: string; due_at: string; assigned_to: string; site_id: string | null; lead_id: string | null; kind: string;
  sites: { address: string; suburb: string } | null; leads: { name: string | null; phone: string | null; site_id: string | null } | null;
}
interface Note { id: string; title: string; body: string | null; site_id: string | null; deal_id?: string | null; created_at: string }
const short = (a?: string | null) => (a ?? "").replace(/,? Auckland \d{4}$/, "");
const late = (iso: string) => {
  const h = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 3600e3));
  return h < 48 ? `${h} h late` : `${Math.round(h / 24)} d late`;
};

export default function OverdueFollowUps({ meId, closers }: { meId: string; closers: { id: string; name: string | null; email: string | null }[] }) {
  const sb = supabaseBrowser();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [moving, setMoving] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const names = Object.fromEntries(closers.map((c) => [c.id, c.name || c.email || "—"]));

  const load = useCallback(async () => {
    const [f, n] = await Promise.all([
      sb.from("follow_ups").select("id,title,due_at,assigned_to,site_id,lead_id,kind,sites(address,suburb),leads(name,phone,site_id)")
        .is("done_at", null).lt("due_at", new Date().toISOString()).order("due_at").limit(100),
      sb.from("notifications").select("id,title,body,site_id,deal_id,created_at").eq("user_id", meId).is("read_at", null).order("created_at", { ascending: false }).limit(20),
    ]);
    if (f.error) setErr(f.error.message); else { setErr(""); setRows((f.data ?? []) as unknown as Row[]); }
    setNotes((n.data ?? []) as Note[]);
  }, [sb, meId]);
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, [load]);

  async function patch(id: string, p: Record<string, unknown>) {
    const { error } = await sb.from("follow_ups").update(p).eq("id", id);
    if (error) return setErr(error.message);
    setMoving(null); load();
  }
  async function read(ids: string[]) {
    await sb.from("notifications").update({ read_at: new Date().toISOString() }).in("id", ids);
    setNotes((n) => n.filter((x) => !ids.includes(x.id)));
  }

  const list = rows ?? [];
  return (
    <div className="card pad">
      <div className="spread" style={{ alignItems: "baseline" }}>
        <h2>Overdue follow-ups</h2>
        <span className="small" style={{ fontWeight: 700, color: list.length ? "var(--coral-dark)" : "var(--ink-2)" }}>{rows ? list.length : "…"}</span>
      </div>
      {err && <p className="err small">{err}</p>}
      {notes.length > 0 && (
        <div style={{ marginTop: 12, padding: 10, borderRadius: 10, background: "var(--coral-soft)", fontSize: 13, display: "flex", flexDirection: "column", gap: 6 }}>
          <div className="spread"><b>{notes.length} new {notes.length === 1 ? "notification" : "notifications"}</b>
            <button className="btn ghost sm" style={{ minHeight: 0, padding: 0, color: "var(--coral-dark)" }} onClick={() => read(notes.map((n) => n.id))}>Mark all read</button></div>
          {notes.map((n) => (
            <div key={n.id}>
              {n.deal_id ? <a href={`/deals/${n.deal_id}`} style={{ fontWeight: 700, color: "var(--ink)" }}>{n.title}</a> : n.site_id ? <a href={`/map?site=${n.site_id}`} style={{ fontWeight: 700, color: "var(--ink)" }}>{n.title}</a> : <b>{n.title}</b>}
              {n.body && <div className="muted" style={{ overflowWrap: "anywhere" }}>{n.body}</div>}
            </div>))}
        </div>)}
      <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 12, fontSize: 13 }}>
        {rows && list.length === 0 && <div className="muted">Nothing overdue.</div>}
        {list.map((f) => {
          const site = f.site_id ?? f.leads?.site_id ?? null;
          const where = [short(f.sites?.address), f.leads?.name].filter(Boolean).join(" · ");
          return (
            <div key={f.id}>
              <div className="spread" style={{ gap: 8, alignItems: "flex-start" }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, overflowWrap: "anywhere" }}>{f.title}</div>
                  <div className="muted">
                    {site ? <a href={`/map?site=${site}`}>{where || "Site"}</a> : where || "—"} · {names[f.assigned_to] ?? "closer"} ·{" "}
                    <span style={{ color: "var(--coral-dark)", fontWeight: 700 }} title={dueLabel(f.due_at)}>{late(f.due_at)}</span>
                  </div>
                </div>
                <div className="row" style={{ gap: 6, flex: "none" }}>
                  <button className="btn sm" style={{ minHeight: 36, padding: "0 10px" }} onClick={() => setMoving(moving === f.id ? null : f.id)}>Reassign</button>
                  <button className="btn sm" style={{ minHeight: 36, padding: "0 10px" }} onClick={() => patch(f.id, { done_at: new Date().toISOString() })}>Done</button>
                </div>
              </div>
              {moving === f.id && (
                <select style={{ marginTop: 6 }} value={f.assigned_to} onChange={(e) => patch(f.id, { assigned_to: e.target.value })} autoFocus>
                  {closers.map((c) => <option key={c.id} value={c.id}>{c.name || c.email}</option>)}
                </select>)}
            </div>);
        })}
      </div>
    </div>
  );
}
