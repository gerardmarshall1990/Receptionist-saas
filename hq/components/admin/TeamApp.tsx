"use client";
import Link from "next/link";
import { useActionState, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { inviteCloser, resendLink } from "@/app/(admin)/team/actions";
import type { Profile } from "@/lib/types";

type Stat = { knocked: number; leads: number; visits: number; signed: number; overdue: number; last_seen: string | null };
/** Average doors a day over the last working days, and what "Auto" gives for tomorrow's route (lib/routePlan.ts). */
export type RouteStat = { avg: number | null; days: number; autoSize: number; autoNote: string };

export default function TeamApp({ people: initial, stats, meId, routeStats = {}, defaultSize = 50, autoDays = 7, briefingTime = "07:00" }: {
  people: Profile[]; stats: Record<string, Stat>; meId: string; routeStats?: Record<string, RouteStat>; defaultSize?: number; autoDays?: number; briefingTime?: string;
}) {
  const sb = supabaseBrowser();
  const [people, setPeople] = useState(initial);
  const [msg, setMsg] = useState("");
  const [state, action, pending] = useActionState(inviteCloser, { ok: false, message: "" });

  async function patch(id: string, p: Partial<Profile>) {
    const { error } = await sb.from("profiles").update(p).eq("id", id);
    if (error) return setMsg(error.message);
    setPeople((ps) => ps.map((x) => (x.id === id ? { ...x, ...p } : x)));
  }

  return (
    <main className="main">
      <div className="pagehead"><div><div className="eyebrow">Closers and admins</div><h1>Team</h1></div></div>
      <form action={action} className="card pad grid" style={{ gridTemplateColumns: "1.3fr 1fr 1fr 0.8fr auto", alignItems: "end", marginBottom: 16 }}>
        <label className="field">Email<input name="email" type="email" required /></label>
        <label className="field">Name<input name="name" required /></label>
        <label className="field">Phone<input name="phone" /></label>
        <label className="field">Commission / sale ($)<input name="commission_per_sale" type="number" min={0} /></label>
        <button className="btn primary" disabled={pending}>{pending ? "Sending…" : "Invite closer"}</button>
        {state.message && <p className={state.ok ? "muted" : "err"} style={{ gridColumn: "1 / -1", margin: 0 }}>{state.message}</p>}
      </form>
      {msg && <p className="err">{msg}</p>}
      <div className="card" style={{ overflowX: "auto" }}>
        <table className="data">
          <thead><tr><th>Name</th><th>Contact</th><th>Role</th><th>Commission</th><th>Knocked</th><th>Leads</th><th>Visits</th><th>Signed</th><th>Overdue</th><th title="Stops on each day's route">Route size</th><th className="r" title={`Doors completed a day, last ${autoDays} working days`}>Avg doors/day</th><th title="7am briefing email">Briefing</th><th>Last seen</th><th>Active</th><th></th></tr></thead>
          <tbody>
            {people.map((p) => {
              const s = stats[p.id];
              return (
                <tr key={p.id} style={{ opacity: p.active ? 1 : 0.5 }}>
                  <td><Link href={`/team/${p.id}`}><b>{p.name || "—"}</b></Link></td>
                  <td className="small">{p.email}<div><input type="tel" defaultValue={p.phone ?? ""} placeholder="Mobile" aria-label={`Mobile for ${p.name}`} title="Lead alerts are texted here; homeowners see it in visit confirmations" style={{ width: 130, marginTop: 4 }} onBlur={(e) => { const v = e.target.value.trim() || null; if (v !== (p.phone ?? null)) patch(p.id, { phone: v }); }} /></div></td>
                  <td><select value={p.role} style={{ minWidth: 92 }} disabled={p.id === meId} onChange={(e) => patch(p.id, { role: e.target.value as Profile["role"] })}><option value="closer">Closer</option><option value="admin">Admin</option></select></td>
                  <td><input type="number" defaultValue={p.commission_per_sale} style={{ width: 100 }} onBlur={(e) => Number(e.target.value) !== Number(p.commission_per_sale) && patch(p.id, { commission_per_sale: Number(e.target.value) })} /></td>
                  <td className="num">{s?.knocked ?? 0}</td><td className="num">{s?.leads ?? 0}</td><td className="num">{s?.visits ?? 0}</td>
                  <td className="num"><b>{s?.signed ?? 0}</b></td><td className="num">{s?.overdue ?? 0}</td>
                  <td style={{ minWidth: 170 }}>
                    <div className="row" style={{ gap: 6 }}>
                      <select aria-label={`Route size for ${p.name}`} value={p.route_auto ? "auto" : p.route_size != null ? "custom" : "default"}
                        onChange={(e) => { const v = e.target.value; patch(p.id, v === "auto" ? { route_auto: true } : v === "default" ? { route_auto: false, route_size: null } : { route_auto: false, route_size: p.route_size ?? defaultSize }); }}>
                        <option value="default">Default ({defaultSize})</option>
                        <option value="custom">Set</option>
                        <option value="auto">Auto</option>
                      </select>
                      {!p.route_auto && p.route_size != null && <input type="number" min={1} max={500} defaultValue={p.route_size} aria-label={`Stops a day for ${p.name}`} style={{ width: 70 }}
                        onBlur={(e) => { const v = Math.round(Number(e.target.value)); if (v >= 1 && v <= 500 && v !== p.route_size) patch(p.id, { route_size: v }); }} />}
                    </div>
                    {p.route_auto && routeStats[p.id] && <div className="small muted" style={{ marginTop: 4, maxWidth: 240 }} title={routeStats[p.id].autoNote}>Tomorrow: <b>{routeStats[p.id].autoSize}</b> · {routeStats[p.id].autoNote.replace(/^Auto: /, "")}</div>}
                  </td>
                  <td className="num r">{routeStats[p.id]?.avg != null ? <span title={`over ${routeStats[p.id].days} working day${routeStats[p.id].days === 1 ? "" : "s"}`}>{routeStats[p.id].avg!.toFixed(1)}</span> : <span className="muted">—</span>}</td>
                  <td><input type="checkbox" aria-label={`Morning briefing email for ${p.name}`} checked={p.briefing_enabled !== false} onChange={(e) => patch(p.id, { briefing_enabled: e.target.checked })} /></td>
                  <td className="small muted">{s?.last_seen ? new Date(s.last_seen).toLocaleString("en-NZ", { dateStyle: "short", timeStyle: "short" }) : "—"}</td>
                  <td><input type="checkbox" checked={p.active} disabled={p.id === meId} onChange={(e) => (e.target.checked || confirm(`Deactivate ${p.name}? They lose access straight away; their history stays.`)) && patch(p.id, { active: e.target.checked })} /></td>
                  <td><button className="btn sm" onClick={async () => setMsg((await resendLink(p.id)).message)}>Send link</button></td>
                </tr>);
            })}
          </tbody>
        </table>
      </div>
      <p className="small muted">Commission per sale is copied onto each new deal; edit a deal to override it.</p>
      <p className="small muted">Route size: Default uses Settings ({defaultSize} stops). Auto = the closer&apos;s average doors completed a day over their last {autoDays} working days
        (days with at least one door outcome) plus the uplift in Settings, kept within the Settings minimum and maximum; with no history yet it uses the default.
        Avg doors/day counts each site with a door outcome (not flyer drops or notes) once a day. Briefing = the {briefingTime} email with their route, follow-ups and visits (admins: yesterday&apos;s summary).</p>
    </main>
  );
}
