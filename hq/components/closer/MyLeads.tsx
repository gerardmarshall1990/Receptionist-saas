"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { dropFailed, enqueue, onQueueChange, pending, sync, uuid } from "@/lib/offline";
import { LEAD_STATUSES, LEAD_STATUS_LABEL, SOURCE_LABEL } from "@/lib/types";

interface L { id: string; name: string | null; phone: string | null; email: string | null; best_time: string | null; source: string; status: string; created_at: string; site_id: string | null; notes: string | null; sites: { address: string; suburb: string } | null }

export default function MyLeads({ meId }: { meId: string }) {
  const sb = supabaseBrowser();
  const [leads, setLeads] = useState<L[]>([]);
  const [booking, setBooking] = useState<string | null>(null);
  const [when, setWhen] = useState("");
  const [q, setQ] = useState(pending());
  const [err, setErr] = useState("");
  useEffect(() => {
    (async () => {
      const { data, error } = await sb.from("leads").select("*, sites(address,suburb)").eq("assigned_closer", meId).order("created_at", { ascending: false });
      if (error) { try { setLeads(JSON.parse(localStorage.getItem("hq.myleads") ?? "[]")); } catch { /* none */ } return; }
      setLeads(data as L[]); try { localStorage.setItem("hq.myleads", JSON.stringify(data)); } catch { /* full */ }
    })();
    return onQueueChange(() => setQ(pending()));
  }, [sb, meId]);

  function setStatus(l: L, status: string) {
    setLeads((ls) => ls.map((x) => (x.id === l.id ? { ...x, status } : x)));
    enqueue({ kind: "lead_update", id: uuid(), row: { id: l.id, status } });
  }
  function book(l: L) {
    if (!when) return setErr("Pick a date and time.");
    const vid = uuid();
    enqueue({ kind: "visit", id: vid, row: { id: vid, lead_id: l.id, closer_id: meId, scheduled_at: new Date(when).toISOString() } });
    if (l.site_id) { const cid = uuid(); enqueue({ kind: "activity", id: cid, row: { client_id: cid, site_id: l.site_id, closer_id: meId, type: "visit_booked", note: `Visit ${new Date(when).toLocaleString("en-NZ")}`, recorded_at: new Date().toISOString() } }); }
    setStatus(l, "visit_booked"); setBooking(null); setWhen(""); setErr("");
  }
  const failed = q.filter((o) => o.error);
  return (
    <div>
      <h1 style={{ fontSize: 22, marginBottom: 10 }}>My leads</h1>
      {failed.length > 0 && (
        <div id="sync" className="card pad" style={{ marginBottom: 12, borderColor: "var(--coral)" }}>
          <b>{failed.length} save{failed.length > 1 ? "s" : ""} couldn&apos;t sync</b>
          {failed.map((o) => <div key={o.id} className="small" style={{ marginTop: 6 }}>{o.kind} · {String((o.row as { type?: string }).type ?? (o.row as { name?: string }).name ?? "")}: <span className="err">{o.error}</span> <button className="btn sm" onClick={() => dropFailed(o.id)}>Dismiss</button></div>)}
          <button className="btn sm" style={{ marginTop: 8 }} onClick={() => sync()}>Retry</button>
        </div>)}
      {leads.length === 0 && <div className="card empty">No leads yet.</div>}
      {leads.map((l) => (
        <div key={l.id} className="card pad" style={{ marginBottom: 10 }}>
          <div className="spread"><b>{l.name}</b><span className="chip">{SOURCE_LABEL[l.source]}</span></div>
          <div className="small muted">{l.sites?.address ?? "No address"} · {new Date(l.created_at).toLocaleDateString("en-NZ")}{l.best_time && ` · best: ${l.best_time}`}</div>
          <div className="row" style={{ marginTop: 8, flexWrap: "wrap" }}>
            {l.phone && <a className="btn primary sm" href={`tel:${l.phone}`}>Call {l.phone}</a>}
            {l.phone && <a className="btn sm" href={`sms:${l.phone}`}>Text</a>}
            {l.site_id && <a className="btn sm" href={`/closer?site=${l.site_id}`}>Site</a>}
            <select value={l.status} onChange={(e) => setStatus(l, e.target.value)} style={{ width: "auto" }}>{LEAD_STATUSES.map((s) => <option key={s} value={s}>{LEAD_STATUS_LABEL[s]}</option>)}</select>
            <button className="btn sm" onClick={() => setBooking(booking === l.id ? null : l.id)}>Book visit</button>
          </div>
          {booking === l.id && (
            <div className="row" style={{ marginTop: 8 }}>
              <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
              <button className="btn coral sm" onClick={() => book(l)}>Book</button>
            </div>)}
          {booking === l.id && err && <p className="err small">{err}</p>}
        </div>))}
    </div>
  );
}
