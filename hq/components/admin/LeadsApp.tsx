"use client";
import { useEffect, useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { downloadText, toCsv } from "@/lib/csv";
import { LEAD_SOURCES, LEAD_STATUSES, LEAD_STATUS_LABEL, SOURCE_LABEL, type Profile } from "@/lib/types";
import { useSort } from "./useSort";

export interface LeadRow {
  id: string; site_id: string | null; source: string; name: string | null; phone: string | null; email: string | null;
  best_time: string | null; status: string; assigned_closer: string | null; notes: string | null; created_at: string;
  assigned_at: string | null; first_contact_at: string | null; address?: string | null; suburb?: string | null;
}

export default function LeadsApp({ initial, closers, overdueHours }: { initial: LeadRow[]; closers: Profile[]; overdueHours: number }) {
  const sb = supabaseBrowser();
  const [rows, setRows] = useState(initial);
  const [f, setF] = useState({ q: "", status: "", source: "", closer: "", overdue: false });
  const [adding, setAdding] = useState(false);
  const [err, setErr] = useState("");
  const names = Object.fromEntries(closers.map((c) => [c.id, c.name || c.email]));

  useEffect(() => {
    const ch = sb.channel("leads-live").on("postgres_changes", { event: "INSERT", schema: "public", table: "leads" }, async (m: { new: LeadRow }) => {
      const l = m.new;
      const site = l.site_id ? (await sb.from("sites").select("address,suburb").eq("site_id", l.site_id).maybeSingle()).data : null;
      setRows((r) => (r.some((x) => x.id === l.id) ? r : [{ ...l, address: site?.address, suburb: site?.suburb }, ...r]));
    }).subscribe();
    return () => { sb.removeChannel(ch); };
  }, [sb]);

  const isOverdue = (l: LeadRow) => l.status === "new" && !l.first_contact_at && Date.now() - Date.parse(l.assigned_at ?? l.created_at) > overdueHours * 3600e3;
  const filtered = useMemo(() => rows.filter((l) =>
    (!f.q || [l.name, l.phone, l.email, l.address, l.suburb].some((v) => v?.toLowerCase().includes(f.q.toLowerCase()))) &&
    (!f.status || l.status === f.status) && (!f.source || l.source === f.source) &&
    (!f.closer || (f.closer === "none" ? !l.assigned_closer : l.assigned_closer === f.closer)) && (!f.overdue || isOverdue(l))),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [rows, f]);
  const { sorted, th } = useSort(filtered, "created_at");

  async function patch(id: string, p: Partial<LeadRow>) {
    setErr("");
    const { data, error } = await sb.from("leads").update(p).eq("id", id).select().single();
    if (error) return setErr(error.message);
    setRows((r) => r.map((x) => (x.id === id ? { ...x, ...(data as LeadRow) } : x)));
  }

  async function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const v = Object.fromEntries([...fd.entries()].map(([k, x]) => [k, String(x).trim() || null]));
    let site_id: string | null = null;
    if (v.address) {
      const { data } = await sb.rpc("search_sites", { q: v.address });
      site_id = (data as { site_id: string }[] | null)?.[0]?.site_id ?? null;
      if (!site_id && !confirm("No matching site found for that address. Add the lead without a site?")) return;
    }
    const { data, error } = await sb.from("leads").insert({ site_id, source: v.source, name: v.name, phone: v.phone, email: v.email, best_time: v.best_time, assigned_closer: v.assigned_closer, notes: v.notes }).select().single();
    if (error) return setErr(error.message);
    setRows((r) => [data as LeadRow, ...r]); setAdding(false);
  }

  async function makeDeal(l: LeadRow) {
    if (!l.site_id) return setErr("Link the lead to a site before creating a deal.");
    const product = confirm("3-bed? (Cancel for 2-bed)") ? "3bed" : "2bed";
    const { data, error } = await sb.from("deals").insert({ site_id: l.site_id, lead_id: l.id, closer_id: l.assigned_closer, product }).select("id").single();
    if (error) return setErr(error.message);
    await patch(l.id, { status: "won" });
    window.location.href = `/deals/${data!.id}`;
  }

  return (
    <main className="main">
      <div className="pagehead">
        <div><div className="eyebrow">{filtered.length.toLocaleString()} {filtered.length === 1 ? "lead" : "leads"} shown</div><h1>Leads</h1></div>
        <div className="row">
          <button className="btn" onClick={() => downloadText("leads.csv", toCsv(filtered.map((l) => ({ ...l, assigned_closer_name: l.assigned_closer ? names[l.assigned_closer] : "" }))))}>Export CSV</button>
          <button className="btn primary" onClick={() => setAdding(!adding)}>+ Add lead</button>
        </div>
      </div>
      {adding && (
        <form className="card pad grid" style={{ gridTemplateColumns: "repeat(4, 1fr)", marginBottom: 14 }} onSubmit={add}>
          <label className="field">Name<input name="name" required /></label>
          <label className="field">Phone<input name="phone" /></label>
          <label className="field">Email<input name="email" type="email" /></label>
          <label className="field">Best time<input name="best_time" /></label>
          <label className="field">Source<select name="source">{LEAD_SOURCES.map((s) => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}</select></label>
          <label className="field">Address (optional)<input name="address" placeholder="e.g. 12 Smith St" /></label>
          <label className="field">Closer<select name="assigned_closer"><option value="">— Unassigned —</option>{closers.map((c) => <option key={c.id} value={c.id}>{c.name || c.email}</option>)}</select></label>
          <label className="field">Notes<input name="notes" /></label>
          <div><button className="btn primary">Save lead</button></div>
        </form>)}
      <div className="card pad row" style={{ marginBottom: 14, flexWrap: "wrap" }}>
        <input placeholder="Search name, phone, address" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} style={{ maxWidth: 260 }} />
        <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} style={{ width: 150 }}><option value="">Any status</option>{LEAD_STATUSES.map((s) => <option key={s} value={s}>{LEAD_STATUS_LABEL[s]}</option>)}</select>
        <select value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} style={{ width: 170 }}><option value="">Any source</option>{LEAD_SOURCES.map((s) => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}</select>
        <select value={f.closer} onChange={(e) => setF({ ...f, closer: e.target.value })} style={{ width: 170 }}><option value="">Any closer</option><option value="none">Unassigned</option>{closers.map((c) => <option key={c.id} value={c.id}>{c.name || c.email}</option>)}</select>
        <label className="row small" style={{ fontWeight: 600 }}><input type="checkbox" checked={f.overdue} onChange={(e) => setF({ ...f, overdue: e.target.checked })} /> Overdue only</label>
      </div>
      {err && <p className="err">{err}</p>}
      <div className="card" style={{ overflowX: "auto" }}>
        <table className="data">
          <thead><tr>
            <th {...th("created_at", "Received")} /><th {...th("name", "Name")} /><th {...th("phone", "Phone")} /><th {...th("address", "Address")} />
            <th {...th("source", "Source")} /><th {...th("status", "Status")} /><th {...th("assigned_closer", "Closer")} /><th {...th("best_time", "Best time")} /><th></th>
          </tr></thead>
          <tbody>
            {sorted.length === 0 && <tr><td colSpan={9} className="empty">No leads match.</td></tr>}
            {sorted.map((l) => (
              <tr key={l.id} style={isOverdue(l) ? { background: "var(--coral-soft)" } : undefined}>
                <td className="small">{new Date(l.created_at).toLocaleString("en-NZ", { dateStyle: "short", timeStyle: "short" })}{isOverdue(l) && <div className="err small">overdue</div>}</td>
                <td><b>{l.name}</b>{l.email && <div className="small muted">{l.email}</div>}</td>
                <td className="num">{l.phone && <a href={`tel:${l.phone}`}>{l.phone}</a>}</td>
                <td className="small">{l.site_id ? <a href={`/map?site=${l.site_id}`}>{l.address ?? l.site_id}</a> : "—"}<div className="muted">{l.suburb}</div></td>
                <td className="small">{SOURCE_LABEL[l.source]}</td>
                <td><select value={l.status} onChange={(e) => patch(l.id, { status: e.target.value })}>{LEAD_STATUSES.map((s) => <option key={s} value={s}>{LEAD_STATUS_LABEL[s]}</option>)}</select></td>
                <td><select value={l.assigned_closer ?? ""} onChange={(e) => patch(l.id, { assigned_closer: e.target.value || null })}><option value="">—</option>{closers.map((c) => <option key={c.id} value={c.id}>{c.name || c.email}</option>)}</select></td>
                <td className="small">{l.best_time}</td>
                <td><button className="btn sm" onClick={() => makeDeal(l)}>Deal →</button></td>
              </tr>))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
