"use client";
/**
 * Closer list view: every site in the closer's patch, sorted by distance from where they are now and/or deal
 * score (lib/route.ts sortForCloser). Tap a site for the door screen; "Log" shows the same outcome buttons as
 * the door screen for a quick save (outcomes that capture a lead open the door screen).
 */
import { useEffect, useMemo, useState } from "react";
import { CLOSER_SORT_LABEL, sortForCloser, type CloserSort } from "@/lib/route";
import { productLabel, signedNzd, siteNumbers } from "@/lib/finance";
import { ACTIVITY_LABEL, STATUS_LABEL, type ActivityType, type Settings } from "@/lib/types";
import { LEAD_OUTCOMES, OUTCOMES, logOutcome } from "./DoorView";
import type { CloserSite } from "./CloserApp";

const SORTS: CloserSort[] = ["blend", "nearest", "score"];
const UNKNOCKED = new Set(["new", "flyer_delivered"]);
const PAGE = 100;
const short = (a: string) => a.replace(/,? Auckland \d{4}$/, "");
const dist = (m: number | null) => (m == null ? "" : m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);

export default function CloserList({ sites, me, settings, scoreOf, meId, done, onOpen, onLogged, onLocate }: {
  sites: CloserSite[]; me: { lat: number; lon: number } | null; settings: Settings | null; scoreOf(s: CloserSite): number;
  meId: string; done: Record<string, string>; onOpen(id: string): void; onLogged(id: string, outcome: string): void;
  onLocate(): Promise<unknown>;
}) {
  const [sort, setSort] = useState<CloserSort>("blend");
  const [all, setAll] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const [logging, setLogging] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  useEffect(() => {
    try { const v = localStorage.getItem("hq.listSort") as CloserSort | null; if (v && SORTS.includes(v)) setSort(v); } catch { /* none */ }
  }, []);
  const pick = (v: CloserSort) => { setSort(v); try { localStorage.setItem("hq.listSort", v); } catch { /* full */ } };

  const pool = useMemo(() => (all ? sites : sites.filter((s) => UNKNOCKED.has(s.status) && !s.do_not_knock && !done[s.site_id])), [sites, all, done]);
  const rows = useMemo(() => sortForCloser(pool, me, scoreOf, sort), [pool, me, scoreOf, sort]);

  async function quick(s: CloserSite, outcome: string) {
    // outcomes that need more (homeowner details, or why they're not interested) open the door screen
    if (LEAD_OUTCOMES.includes(outcome) || outcome === "not_interested") { onOpen(s.site_id); return; }
    setLogging(null);
    await logOutcome(s.site_id, meId, outcome, null);
    onLogged(s.site_id, outcome);
    setToast(`${short(s.address)}: ${ACTIVITY_LABEL[outcome as ActivityType] ?? outcome}`);
    setTimeout(() => setToast(""), 3000);
  }
  const net = (s: CloserSite) => {
    if (!settings) return null;
    const n = siteNumbers(s, settings);
    return n.best && n[n.best].net != null ? `${productLabel(n.best, settings).split(" · ")[0]} ${signedNzd(n[n.best].net)}/wk after running costs` : null;
  };

  return (
    <div>
      <div className="row" style={{ gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
        {SORTS.map((k) => <button key={k} className={`pill ${sort === k ? "on" : ""}`} aria-pressed={sort === k} onClick={() => pick(k)}>{CLOSER_SORT_LABEL[k]}</button>)}
      </div>
      <div className="spread small" style={{ marginBottom: 10, gap: 8 }}>
        <label className="row" style={{ gap: 6, fontWeight: 600 }}>
          <input type="checkbox" checked={all} onChange={(e) => { setAll(e.target.checked); setShown(PAGE); }} /> Include knocked and do-not-knock
        </label>
        <button className="btn ghost sm" style={{ minHeight: 0, padding: 0, color: "var(--green)", whiteSpace: "nowrap" }} onClick={() => onLocate()}>{me ? "Update location" : "Use my location"}</button>
      </div>
      <p className="small muted" style={{ margin: "0 0 10px" }}>
        {rows.length.toLocaleString()} {rows.length === 1 ? "site" : "sites"}{!me && " · location off, so sorted by deal score"}
        {me && sort === "blend" && " · nearest good deals: distance rank + deal score rank, equal weight"}
      </p>
      {toast && <div className="chip dark" role="status" style={{ marginBottom: 10 }}>Saved · {toast}</div>}
      {rows.length === 0 && <div className="card empty">{sites.length ? "Nothing left to knock in your patch." : "No sites in your territory yet. Ask your admin."}</div>}
      <div className="stops">
        {rows.slice(0, shown).map(({ site: s, metres, score }) => (
          <div key={s.site_id}>
            <div className="stop" style={{ alignItems: "flex-start" }}>
              <span className="n" title="Deal score" aria-label={`Deal score ${score}`} style={{ fontSize: 12 }}>{score}</span>
              <button onClick={() => onOpen(s.site_id)} style={{ flex: 1, minWidth: 0, textAlign: "left", background: "none", border: 0, padding: 0, font: "inherit", color: "inherit", cursor: "pointer" }}>
                <span className="a">{short(s.address)}</span>
                <span className="d" style={{ display: "block" }}>
                  {[dist(metres), done[s.site_id] ? `today: ${ACTIVITY_LABEL[done[s.site_id] as ActivityType] ?? done[s.site_id]}` : STATUS_LABEL[s.status] ?? s.status,
                    s.do_not_knock ? "do not knock" : null].filter(Boolean).join(" · ")}
                </span>
                {net(s) && <span className="d" style={{ display: "block" }}>{net(s)}</span>}
                {!!s.tags?.length && <span className="row" style={{ gap: 4, flexWrap: "wrap", marginTop: 4 }}>{s.tags.map((t) => <span key={t} className="chip soft">{t}</span>)}</span>}
              </button>
              <button className="btn sm" onClick={() => setLogging(logging === s.site_id ? null : s.site_id)} aria-expanded={logging === s.site_id}>Log</button>
            </div>
            {logging === s.site_id && (
              <div className="outcomes" style={{ marginTop: 8 }}>
                {OUTCOMES.map((o) => <button key={o.type} className="outcome" onClick={() => quick(s, o.type)}>{o.label}</button>)}
              </div>)}
          </div>))}
      </div>
      {rows.length > shown && <button className="btn" style={{ width: "100%", marginTop: 12 }} onClick={() => setShown(shown + PAGE)}>Show {Math.min(PAGE, rows.length - shown)} more</button>}
    </div>
  );
}
