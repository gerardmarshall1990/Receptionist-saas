"use client";
import Link from "next/link";
import { useActionState, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { inviteCloser, resendLink } from "@/app/(admin)/team/actions";
import type { Profile } from "@/lib/types";

type Stat = { knocked: number; leads: number; visits: number; signed: number; overdue: number; last_seen: string | null };

export default function TeamApp({ people: initial, stats, meId }: { people: Profile[]; stats: Record<string, Stat>; meId: string }) {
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
          <thead><tr><th>Name</th><th>Contact</th><th>Role</th><th>Commission</th><th>Knocked</th><th>Leads</th><th>Visits</th><th>Signed</th><th>Overdue</th><th>Last seen</th><th>Active</th><th></th></tr></thead>
          <tbody>
            {people.map((p) => {
              const s = stats[p.id];
              return (
                <tr key={p.id} style={{ opacity: p.active ? 1 : 0.5 }}>
                  <td><Link href={`/team/${p.id}`}><b>{p.name || "—"}</b></Link></td>
                  <td className="small">{p.email}<div className="muted">{p.phone}</div></td>
                  <td><select value={p.role} disabled={p.id === meId} onChange={(e) => patch(p.id, { role: e.target.value as Profile["role"] })}><option value="closer">Closer</option><option value="admin">Admin</option></select></td>
                  <td><input type="number" defaultValue={p.commission_per_sale} style={{ width: 100 }} onBlur={(e) => Number(e.target.value) !== Number(p.commission_per_sale) && patch(p.id, { commission_per_sale: Number(e.target.value) })} /></td>
                  <td className="num">{s?.knocked ?? 0}</td><td className="num">{s?.leads ?? 0}</td><td className="num">{s?.visits ?? 0}</td>
                  <td className="num"><b>{s?.signed ?? 0}</b></td><td className="num">{s?.overdue ?? 0}</td>
                  <td className="small muted">{s?.last_seen ? new Date(s.last_seen).toLocaleString("en-NZ", { dateStyle: "short", timeStyle: "short" }) : "—"}</td>
                  <td><input type="checkbox" checked={p.active} disabled={p.id === meId} onChange={(e) => (e.target.checked || confirm(`Deactivate ${p.name}? They lose access straight away; their history stays.`)) && patch(p.id, { active: e.target.checked })} /></td>
                  <td><button className="btn sm" onClick={async () => setMsg((await resendLink(p.id)).message)}>Send link</button></td>
                </tr>);
            })}
          </tbody>
        </table>
      </div>
      <p className="small muted">Commission per sale is copied onto each new deal; edit a deal to override it.</p>
    </main>
  );
}
