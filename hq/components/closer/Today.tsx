"use client";
/**
 * Closer "Today": notifications (e.g. duplicate leads), follow-ups due today or overdue (tick to complete,
 * works offline through the save queue), today's visits, and what's coming up this week.
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { enqueue, onQueueChange, pending, uuid } from "@/lib/offline";
import { dayRange, nzTime, nzToday } from "@/lib/calendar";
import { dueLabel, isOverdue, type FollowUp } from "@/components/team/FollowUps";
import { endOfTodayNz, endOfWeekNz } from "@/components/team/todayCount";

type F = FollowUp & { sites: { address: string; suburb: string } | null; leads: { name: string | null; phone: string | null; site_id: string | null } | null };
interface N { id: string; kind: string; title: string; body: string | null; site_id: string | null; lead_id: string | null; read_at: string | null; created_at: string }
interface V { id: string; scheduled_at: string; leads: { name: string | null; phone: string | null; site_id: string | null; sites: { address: string } | null } | null }
interface Data { follow: F[]; notes: N[]; visits: V[] }
const KEY = "hq.today";
const short = (a?: string | null) => (a ?? "").replace(/,? Auckland \d{4}$/, "");

export default function Today({ meId }: { meId: string }) {
  const sb = supabaseBrowser();
  const [d, setD] = useState<Data>({ follow: [], notes: [], visits: [] });
  const [offline, setOffline] = useState(false);
  const [ticked, setTicked] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    const t = dayRange(nzToday());
    const [f, n, v] = await Promise.all([
      sb.from("follow_ups").select("*, sites(address,suburb), leads(name,phone,site_id)").eq("assigned_to", meId).is("done_at", null)
        .lt("due_at", endOfWeekNz().toISOString()).order("due_at"),
      sb.from("notifications").select("*").eq("user_id", meId).gte("created_at", new Date(Date.now() - 14 * 86400e3).toISOString())
        .order("created_at", { ascending: false }).limit(30),
      sb.from("visits").select("id,scheduled_at,leads(name,phone,site_id,sites(address))").eq("closer_id", meId)
        .gte("scheduled_at", t.from.toISOString()).lt("scheduled_at", t.to.toISOString()).order("scheduled_at"),
    ]);
    if (f.error || n.error || v.error) {
      setOffline(true);
      try { setD(JSON.parse(localStorage.getItem(KEY) ?? "null") ?? { follow: [], notes: [], visits: [] }); } catch { /* none */ }
      return;
    }
    const next = { follow: (f.data ?? []) as F[], notes: (n.data ?? []) as N[], visits: (v.data ?? []) as unknown as V[] };
    setOffline(false); setD(next);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* full */ }
  }, [sb, meId]);
  useEffect(() => { load(); }, [load]);
  // follow-ups ticked offline stay ticked until the queue has sent them
  useEffect(() => {
    const upd = () => setTicked(new Set(pending().filter((o) => o.kind === "follow_up_update" && (o.row as { done_at?: string | null }).done_at).map((o) => String((o.row as { id: string }).id))));
    upd(); return onQueueChange(upd);
  }, []);

  function tick(f: F) {
    enqueue({ kind: "follow_up_update", id: uuid(), row: { id: f.id, done_at: new Date().toISOString() } });
    const next = { ...d, follow: d.follow.filter((x) => x.id !== f.id) };
    setD(next); try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* full */ }
  }
  async function read(ids: string[]) {
    if (!ids.length) return;
    const at = new Date().toISOString();
    setD((x) => ({ ...x, notes: x.notes.map((n) => (ids.includes(n.id) ? { ...n, read_at: at } : n)) }));
    await sb.from("notifications").update({ read_at: at }).in("id", ids);
  }

  const end = endOfTodayNz().getTime();
  const open = d.follow.filter((f) => !ticked.has(f.id));
  const due = open.filter((f) => Date.parse(f.due_at) < end);
  const later = open.filter((f) => Date.parse(f.due_at) >= end);
  const unread = d.notes.filter((n) => !n.read_at);
  const where = (f: F) => {
    const site = f.site_id ?? f.leads?.site_id ?? null;
    const label = [short(f.sites?.address), f.leads?.name].filter(Boolean).join(" · ");
    return { site, label };
  };
  const item = (f: F) => {
    const w = where(f);
    return (
      <div key={f.id} className="stop" style={{ cursor: "default", alignItems: "flex-start", borderColor: isOverdue(f) ? "var(--coral)" : undefined }}>
        <input type="checkbox" onChange={() => tick(f)} aria-label={`Done: ${f.title}`} style={{ width: 24, height: 24, marginTop: 2, flex: "none" }} />
        <span style={{ flex: 1, minWidth: 0 }}>
          <span className="a" style={{ whiteSpace: "normal" }}>{f.title}</span>
          <span className="d" style={{ display: "block", color: isOverdue(f) ? "var(--coral-dark)" : undefined, fontWeight: isOverdue(f) ? 700 : 400 }}>
            {isOverdue(f) ? "Overdue · " : ""}{dueLabel(f.due_at)}{w.label && ` · ${w.label}`}
          </span>
          <span className="row" style={{ gap: 6, marginTop: 6, flexWrap: "wrap" }}>
            {f.leads?.phone && <a className="btn primary sm" href={`tel:${f.leads.phone}`}>Call</a>}
            {w.site && <Link className="btn sm" href={`/closer?site=${w.site}`}>Site</Link>}
            {f.lead_id && <Link className="btn sm" href={`/closer/leads#${f.lead_id}`}>Lead</Link>}
          </span>
        </span>
      </div>);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="spread" style={{ alignItems: "baseline" }}>
        <h1 style={{ fontSize: 22 }}>Today</h1>
        {offline && <span className="chip dark">Offline · saved copy</span>}
      </div>

      {d.notes.length > 0 && (
        <div className="card pad" style={{ borderColor: unread.length ? "var(--coral)" : undefined }}>
          <div className="spread" style={{ alignItems: "baseline" }}>
            <b>Notifications{unread.length > 0 && <span className="chip coral" style={{ marginLeft: 6 }}>{unread.length} new</span>}</b>
            {unread.length > 0 && <button className="btn ghost sm" style={{ minHeight: 0, padding: 0, color: "var(--green)" }} onClick={() => read(unread.map((n) => n.id))}>Mark all read</button>}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
            {d.notes.slice(0, unread.length ? undefined : 5).map((n) => (
              <div key={n.id} style={{ opacity: n.read_at ? 0.6 : 1 }}>
                <div style={{ fontWeight: 700 }}>{n.title}</div>
                {n.body && <div className="small muted" style={{ overflowWrap: "anywhere" }}>{n.body}</div>}
                <div className="row small" style={{ gap: 10, marginTop: 4 }}>
                  <span className="muted">{new Date(n.created_at).toLocaleString("en-NZ", { timeZone: "Pacific/Auckland", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span>
                  {n.lead_id && <Link href={`/closer/leads#${n.lead_id}`} onClick={() => read([n.id])}>Open lead</Link>}
                  {n.site_id && <Link href={`/closer?site=${n.site_id}`} onClick={() => read([n.id])}>Site</Link>}
                  {!n.read_at && <button className="btn ghost sm" style={{ minHeight: 0, padding: 0, color: "var(--green)" }} onClick={() => read([n.id])}>Mark read</button>}
                </div>
              </div>))}
          </div>
        </div>)}

      <div>
        <div className="label" style={{ marginBottom: 8 }}>Follow-ups due{due.length ? ` · ${due.length}` : ""}</div>
        <div className="stops">
          {due.length === 0 && <div className="card empty">Nothing due today. Add follow-ups from a site or a lead.</div>}
          {due.map(item)}
        </div>
      </div>

      {d.visits.length > 0 && (
        <div>
          <div className="label" style={{ marginBottom: 8 }}>Visits today</div>
          <div className="stops">
            {d.visits.map((v) => (
              <Link key={v.id} className="stop" href={v.leads?.site_id ? `/closer?site=${v.leads.site_id}` : "/closer/visits"}>
                <span className="n" style={{ width: "auto", padding: "0 8px", borderRadius: 8, fontSize: 12 }}>{nzTime(v.scheduled_at)}</span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span className="a">{short(v.leads?.sites?.address) || "No address"}</span>
                  <span className="d">{v.leads?.name}{v.leads?.phone ? ` · ${v.leads.phone}` : ""}</span>
                </span>
              </Link>))}
          </div>
        </div>)}

      {later.length > 0 && (
        <div>
          <div className="label" style={{ marginBottom: 8 }}>Coming up this week</div>
          <div className="stops">{later.map(item)}</div>
        </div>)}
    </div>
  );
}
