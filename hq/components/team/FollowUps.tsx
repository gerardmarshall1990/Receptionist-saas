"use client";
/**
 * Follow-ups (a task with a due date and time, assigned to a closer) on a site or a lead.
 * Admin: assigns to anyone, saves straight away. Closer (offline=true): always their own, saved through the
 * offline queue so it works without signal. RLS decides what each person sees.
 */
import { useCallback, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { enqueue, pending, uuid } from "@/lib/offline";
import { localInput, nzDay, nzTime, nzToday, dayLabel } from "@/lib/calendar";

export interface FollowUp {
  id: string; site_id: string | null; lead_id: string | null; title: string; notes?: string | null; due_at: string;
  assigned_to: string; created_by: string | null; done_at: string | null; kind?: string; created_at?: string;
}
export interface Person { id: string; name: string | null; email?: string | null }

/** "Today 9:00 am" / "Tue 30 Dec 2:30 pm" in NZ time. */
export function dueLabel(iso: string): string {
  const d = nzDay(iso), t = nzToday();
  return `${d === t ? "Today" : dayLabel(d)} ${nzTime(iso)}`;
}
export const isOverdue = (f: Pick<FollowUp, "due_at" | "done_at">) => !f.done_at && Date.parse(f.due_at) < Date.now();

/** Tomorrow 9 am in device time, as a datetime-local value. */
function defaultDue(): string {
  const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0);
  return localInput(d);
}

export default function FollowUps({ siteId = null, leadId = null, meId, admin, people = [], defaultAssignee = null, offline = false, heading = "Follow-ups" }: {
  siteId?: string | null; leadId?: string | null; meId: string; admin: boolean; people?: Person[];
  defaultAssignee?: string | null; offline?: boolean; heading?: string | null;
}) {
  const sb = supabaseBrowser();
  const [rows, setRows] = useState<FollowUp[]>([]);
  const [showDone, setShowDone] = useState(false);
  const [editing, setEditing] = useState<string | null>(null); // "new" or a follow-up id
  const [form, setForm] = useState({ title: "", due: defaultDue(), assigned_to: defaultAssignee ?? meId });
  const [err, setErr] = useState("");
  const names = Object.fromEntries(people.map((p) => [p.id, p.name || p.email || "—"]));
  const byDue = (a: FollowUp, b: FollowUp) => Date.parse(a.due_at) - Date.parse(b.due_at);

  const load = useCallback(async () => {
    let q = sb.from("follow_ups").select("*").order("due_at");
    if (leadId) q = q.eq("lead_id", leadId); else if (siteId) q = q.eq("site_id", siteId); else return;
    const { data, error } = await q;
    // offline: keep what we have plus anything still queued for this site/lead
    const queued = pending().filter((o) => o.kind === "follow_up").map((o) => o.row as unknown as FollowUp)
      .filter((f) => (leadId ? f.lead_id === leadId : f.site_id === siteId));
    if (error) { setRows((r) => [...r.filter((x) => !queued.some((y) => y.id === x.id)), ...queued]); return; }
    const got = (data ?? []) as FollowUp[];
    setRows([...got, ...queued.filter((f) => !got.some((g) => g.id === f.id))]);
  }, [sb, siteId, leadId]);
  useEffect(() => { load(); }, [load]);

  const blank = () => ({ title: "", due: defaultDue(), assigned_to: defaultAssignee ?? meId });
  function startEdit(f: FollowUp | null) {
    setErr("");
    if (!f) { setForm(blank()); setEditing("new"); return; }
    setForm({ title: f.title, due: localInput(f.due_at), assigned_to: f.assigned_to }); setEditing(f.id);
  }

  async function save() {
    if (!form.title.trim()) return setErr("What needs doing?");
    if (!form.due) return setErr("Pick when it's due.");
    setErr("");
    const title = form.title.trim(), due_at = new Date(form.due).toISOString();
    const assigned_to = admin ? form.assigned_to || meId : meId;
    if (editing && editing !== "new") {
      const id = editing;
      const p: Partial<FollowUp> = admin ? { title, due_at, assigned_to } : { title, due_at };
      setRows((r) => r.map((x) => (x.id === id ? { ...x, ...p } : x)).sort(byDue));
      setEditing(null);
      if (offline || !admin) { enqueue({ kind: "follow_up_update", id: uuid(), row: { id, ...p } }); return; }
      const { error } = await sb.from("follow_ups").update(p).eq("id", id);
      if (error) { setErr(error.message); load(); }
      return;
    }
    const row = { id: uuid(), site_id: siteId, lead_id: leadId, title, due_at, assigned_to };
    if (offline || !admin) {
      enqueue({ kind: "follow_up", id: row.id, row });
      setRows((r) => [...r, { ...row, created_by: meId, done_at: null }].sort(byDue));
    } else {
      const { data, error } = await sb.from("follow_ups").insert(row).select().single();
      if (error) return setErr(error.message);
      setRows((r) => [...r, data as FollowUp].sort(byDue));
    }
    setForm(blank()); setEditing(null);
  }

  async function tick(f: FollowUp) {
    const done_at = f.done_at ? null : new Date().toISOString();
    setRows((r) => r.map((x) => (x.id === f.id ? { ...x, done_at } : x)));
    if (offline || !admin) { enqueue({ kind: "follow_up_update", id: uuid(), row: { id: f.id, done_at } }); return; }
    const { error } = await sb.from("follow_ups").update({ done_at }).eq("id", f.id);
    if (error) { setErr(error.message); load(); }
  }

  const editor = (
    <div className="grid" style={{ gap: 8 }}>
      <input aria-label="Follow-up" placeholder="e.g. Call back about finance" value={form.title} maxLength={200} autoFocus
        onChange={(e) => setForm({ ...form, title: e.target.value })} onKeyDown={(e) => e.key === "Enter" && save()} />
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        <input aria-label="Due" type="datetime-local" value={form.due} onChange={(e) => setForm({ ...form, due: e.target.value })} style={{ flex: "1 1 180px", width: "auto" }} />
        {admin && people.length > 0 && (
          <select aria-label="Assign to" value={form.assigned_to} onChange={(e) => setForm({ ...form, assigned_to: e.target.value })} style={{ flex: "1 1 140px", width: "auto" }}>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name || p.email}</option>)}
          </select>)}
      </div>
      <div className="row" style={{ gap: 6 }}>
        <button type="button" className="btn primary sm" onClick={save}>{editing === "new" ? "Save follow-up" : "Save changes"}</button>
        <button type="button" className="btn sm" onClick={() => { setEditing(null); setErr(""); }}>Cancel</button>
      </div>
    </div>);

  const open = rows.filter((f) => !f.done_at);
  const done = rows.filter((f) => f.done_at);
  const shown = showDone ? [...open, ...done] : open;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 13 }}>
      {heading != null && (
        <div className="spread" style={{ alignItems: "baseline" }}>
          <div style={{ fontWeight: 700 }}>{heading}{open.length > 0 && <span className="muted" style={{ fontWeight: 400 }}> · {open.length} open</span>}</div>
          {done.length > 0 && <button type="button" className="btn ghost sm" style={{ minHeight: 0, padding: 0, color: "var(--green)" }} onClick={() => setShowDone(!showDone)}>{showDone ? "Hide done" : `Show done (${done.length})`}</button>}
        </div>)}
      {shown.length === 0 && editing !== "new" && <div className="muted">Nothing to follow up.</div>}
      {shown.map((f) => (editing === f.id ? <div key={f.id}>{editor}</div> : (
        <div key={f.id} className="row" style={{ gap: 10, alignItems: "flex-start", opacity: f.done_at ? 0.6 : 1 }}>
          <input type="checkbox" checked={!!f.done_at} onChange={() => tick(f)} style={{ marginTop: 3, width: 18, height: 18 }} aria-label={`Done: ${f.title}`} />
          <span style={{ minWidth: 0, flex: 1 }}>
            <span style={{ fontWeight: 700, textDecoration: f.done_at ? "line-through" : undefined, overflowWrap: "anywhere" }}>{f.title}</span>
            <span className="small" style={{ display: "block", color: isOverdue(f) ? "var(--coral-dark)" : "var(--ink-2)", fontWeight: isOverdue(f) ? 700 : 400 }}>
              {isOverdue(f) ? "Overdue · " : ""}{dueLabel(f.due_at)}{admin && ` · ${names[f.assigned_to] ?? "closer"}`}{f.kind === "duplicate_lead" ? " · duplicate lead" : ""}
            </span>
          </span>
          {!f.done_at && <button type="button" className="btn ghost sm" style={{ minHeight: 0, padding: "2px 4px", color: "var(--green)" }} onClick={() => startEdit(f)}>Edit</button>}
        </div>)))}
      {editing === "new" ? editor : <div><button type="button" className="btn sm" onClick={() => startEdit(null)}>+ Follow-up</button></div>}
      {err && <p className="err small" style={{ margin: 0 }}>{err}</p>}
    </div>
  );
}
