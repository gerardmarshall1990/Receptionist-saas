"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import VisitsCalendar from "@/components/team/VisitsCalendar";

interface V { id: string; scheduled_at: string; outcome: string | null; notes: string | null; leads: { name: string; phone: string | null; site_id: string | null; sites: { address: string; suburb: string } | null } | null }

export default function MyVisits({ meId }: { meId: string }) {
  const sb = supabaseBrowser();
  const [visits, setVisits] = useState<V[]>([]);
  const [past, setPast] = useState(false);
  const [mode, setMode] = useState<"list" | "day" | "week">("list");
  const [err, setErr] = useState("");
  useEffect(() => {
    (async () => {
      const { data, error } = await sb.from("visits").select("id,scheduled_at,outcome,notes,leads(name,phone,site_id,sites(address,suburb))").eq("closer_id", meId).order("scheduled_at");
      if (error) { try { setVisits(JSON.parse(localStorage.getItem("hq.myvisits") ?? "[]")); } catch { /* none */ } return; }
      setVisits(data as unknown as V[]); try { localStorage.setItem("hq.myvisits", JSON.stringify(data)); } catch { /* full */ }
    })();
  }, [sb, meId]);
  async function outcome(v: V, o: string) {
    const { error } = await sb.from("visits").update({ outcome: o }).eq("id", v.id);
    if (error) return setErr(error.message);
    setVisits((vs) => vs.map((x) => (x.id === v.id ? { ...x, outcome: o } : x)));
  }
  const now = Date.now();
  const shown = visits.filter((v) => (Date.parse(v.scheduled_at) >= now - 3 * 3600e3) !== past);
  if (past) shown.reverse();
  let day = "";
  return (
    <div>
      <div className="spread" style={{ marginBottom: 10 }}>
        <h1 style={{ fontSize: 22 }}>My visits</h1>
        {mode === "list" && <button className="btn sm" onClick={() => setPast(!past)}>{past ? "Upcoming" : "Past"}</button>}
      </div>
      <div className="row" style={{ gap: 6, marginBottom: 12 }}>
        {(["list", "day", "week"] as const).map((m) => (
          <button key={m} className={`pill ${mode === m ? "on" : ""}`} aria-pressed={mode === m} onClick={() => setMode(m)}>{m === "list" ? "List" : m === "day" ? "Day" : "Week"}</button>))}
      </div>
      {mode !== "list" && <VisitsCalendar key={mode} mode="closer" meId={meId} initialView={mode} viewToggle={false} />}
      {mode === "list" && err && <p className="err">{err}</p>}
      {mode === "list" && shown.length === 0 && <div className="card empty">{past ? "No past visits." : "No visits booked. Book one from a lead or at the door."}</div>}
      {mode === "list" && shown.map((v) => {
        const d = new Date(v.scheduled_at);
        const label = d.toLocaleDateString("en-NZ", { weekday: "long", day: "numeric", month: "short" });
        const head = label !== day ? (day = label) : null;
        return (
          <div key={v.id}>
            {head && <h3 style={{ margin: "14px 0 6px" }}>{head}</h3>}
            <div className="card pad" style={{ marginBottom: 8 }}>
              <div className="spread"><b>{d.toLocaleTimeString("en-NZ", { hour: "numeric", minute: "2-digit" })} · {v.leads?.name}</b>{v.outcome && <span className="chip t1">{v.outcome}</span>}</div>
              <div className="small muted">{v.leads?.sites?.address}</div>
              <div className="row" style={{ marginTop: 8, flexWrap: "wrap" }}>
                {v.leads?.phone && <a className="btn primary sm" href={`tel:${v.leads.phone}`}>Call</a>}
                {v.leads?.sites?.address && <a className="btn sm" href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(v.leads.sites.address)}`} target="_blank" rel="noreferrer">Directions</a>}
                {v.leads?.site_id && <a className="btn sm" href={`/api/offer/${v.leads.site_id}`} target="_blank" rel="noreferrer">Offer</a>}
                <select value={v.outcome ?? ""} onChange={(e) => outcome(v, e.target.value)} style={{ width: "auto" }}>
                  <option value="">Outcome…</option><option>Signed</option><option>Thinking it over</option><option>Not proceeding</option><option>Rescheduled</option><option>No show</option>
                </select>
              </div>
            </div>
          </div>);
      })}
    </div>
  );
}
