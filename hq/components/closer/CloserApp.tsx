"use client";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
import { dealRoute, nearestNeighbourRoute } from "@/lib/route";
import { addDays, dayLabel, nzToday } from "@/lib/calendar";
import { REASON_LABEL, type StopReason } from "@/lib/routePlan";
import { dealScore } from "@/lib/score";
import { onQueueChange, pending } from "@/lib/offline";
import type { SitePlan } from "@/lib/plan";
import { ACTIVITY_LABEL, STATUS_LABEL, type ActivityType, type Settings } from "@/lib/types";
import { productLabel, signedNzd, siteNumbers } from "@/lib/finance";
import DoorView from "./DoorView";
import CloserList from "./CloserList";
import Navigate from "./Navigate";

const RouteMap = dynamic(() => import("./RouteMap"), { ssr: false, loading: () => <div style={{ height: 190 }} /> });

export interface CloserSite {
  site_id: string; address: string; suburb: string; lat: number; lon: number; tier: string; status: string; do_not_knock: boolean;
  fits_3bed: boolean; fits_2bed: boolean; crane_needed_3bed: boolean | null; crane_needed_2bed: boolean | null;
  rent_3bed_median: number | null; rent_2bed_median: number | null; rent_3bed_source: string | null; rent_2bed_source: string | null;
  site_m2: number; territory_id: string | null; ipa: boolean | null; watercare_services: string | null;
  bonds_3bed: number | null; bonds_2bed: number | null; tags: string[] | null;
}
const FIELDS = "site_id,address,suburb,lat,lon,tier,status,do_not_knock,fits_3bed,fits_2bed,crane_needed_3bed,crane_needed_2bed,rent_3bed_median,rent_2bed_median,rent_3bed_source,rent_2bed_source,site_m2,territory_id,ipa,watercare_services,bonds_3bed,bonds_2bed,tags";
const today = () => nzToday();
/** Today's saved route as /api/route/today returns it (lib/routeServer.ts RouteView). */
interface RouteInfo {
  route: { route_date: string; size: number; size_note: string };
  stops: { site_id: string; position: number; reason: StopReason; reason_detail: string; visited_at: string | null }[];
  counts: { stops: number; carried: number; reknocks: number; fresh: number; visited: number };
  carriedFrom: string | null;
}
const ls = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full */ } },
};
const UNKNOCKED = new Set(["new", "flyer_delivered"]);

export default function CloserApp({ settings: serverSettings, meId, name = "" }: { settings: Settings | null; meId: string; name?: string }) {
  const sb = supabaseBrowser();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const openId = sp.get("site");
  const view = sp.get("view") === "list" ? "list" : "route";
  const [settings, setSettings] = useState<Settings | null>(serverSettings);
  const [sites, setSites] = useState<CloserSite[]>([]);
  const [plans, setPlans] = useState<Record<string, SitePlan>>({});
  const [route, setRoute] = useState<string[]>([]);
  const [done, setDone] = useState<Record<string, string>>({}); // site_id -> outcome, today
  const [me, setMe] = useState<{ lat: number; lon: number } | null>(null);
  const [counts, setCounts] = useState({ done: 0, leads: 0, visits: 0 });
  const [msg, setMsg] = useState("");
  const [terrNames, setTerrNames] = useState<string[]>([]);
  const [info, setInfo] = useState<RouteInfo | null>(null);   // the saved route: reasons, carried over, size
  const [routeSites, setRouteSites] = useState<CloserSite[]>([]);

  // settings + sites: network first, cache fallback
  useEffect(() => {
    if (serverSettings) ls.set("hq.settings", serverSettings); else setSettings(ls.get("hq.settings", null));
    setSites(ls.get<CloserSite[]>("hq.sites", []));
    setRoute(ls.get<string[]>(`hq.route.${today()}`, []));
    setInfo(ls.get<RouteInfo | null>(`hq.routeInfo.${today()}`, null));
    setRouteSites(ls.get<CloserSite[]>(`hq.routeSites.${today()}`, []));
    setDone(ls.get(`hq.done.${today()}`, {}));
    setPlans(ls.get("hq.plans", {}));
    setTerrNames(ls.get<string[]>("hq.territories", []));
    (async () => {
      // my territories + sites assigned to me (admins see everything through RLS, so filter explicitly)
      const t = await sb.from("territories").select("id,name").eq("closer_id", meId).order("name");
      if (t.error) { setMsg("Offline: showing your saved route."); return; }
      const ids = (t.data ?? []).map((x: { id: string }) => x.id);
      const tn = (t.data ?? []).map((x: { name: string }) => x.name);
      setTerrNames(tn); ls.set("hq.territories", tn);
      const mine = ids.length ? `assigned_closer.eq.${meId},territory_id.in.(${ids.join(",")})` : `assigned_closer.eq.${meId}`;
      const all: CloserSite[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await sb.from("sites").select(FIELDS).or(mine).order("site_id").range(from, from + 999);
        if (error) { if (!all.length) setMsg("Offline: showing your saved route."); return; }
        all.push(...((data ?? []) as CloserSite[]));
        if (!data || data.length < 1000) break;
      }
      setSites(all); ls.set("hq.sites", all);
    })();
  }, [sb, serverSettings, meId]);

  // live counters: today's saves on the server + anything still queued
  const recount = useCallback(async () => {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const q = pending();
    const queuedActs = q.filter((o) => o.kind === "activity").map((o) => o.row as { type: string });
    let acts: { type: string }[] = [];
    const r = await sb.from("activities").select("type").eq("closer_id", meId).gte("created_at", start.toISOString());
    if (!r.error) acts = r.data ?? [];
    const all = [...acts, ...queuedActs].filter((a) => a.type !== "admin_note");
    const v = await sb.from("visits").select("id", { count: "exact", head: true }).eq("closer_id", meId).gte("created_at", start.toISOString());
    setCounts({
      done: all.filter((a) => a.type !== "flyer_delivered").length || Object.keys(done).length,
      leads: all.filter((a) => a.type === "lead" || a.type === "visit_booked" || a.type === "signed").length,
      visits: (v.count ?? 0) + q.filter((o) => o.kind === "visit").length,
    });
  }, [sb, meId, done]);
  useEffect(() => { recount(); return onQueueChange(recount); }, [recount]);

  const locate = useCallback(() => new Promise<{ lat: number; lon: number } | null>((res) => {
    if (!("geolocation" in navigator)) return res(null);
    navigator.geolocation.getCurrentPosition((p) => { const v = { lat: p.coords.latitude, lon: p.coords.longitude }; setMe(v); res(v); },
      () => res(null), { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 });
  }), []);
  useEffect(() => { locate(); }, [locate]);

  // the patch list wins over the route's copy (it carries the statuses saved on this phone today)
  const byId = useMemo(() => new Map([...routeSites, ...sites].map((s) => [s.site_id, s])), [routeSites, sites]);
  const candidates = useMemo(() => sites.filter((s) => UNKNOCKED.has(s.status) && !s.do_not_knock), [sites]);
  // deal score (lib/score.ts, weights in Settings) for every site: the default order for routes and the list
  const scores = useMemo(() => {
    const m = new Map<string, number>();
    if (settings) for (const s of sites) m.set(s.site_id, dealScore(s, settings).score);
    return m;
  }, [sites, settings]);
  const scoreOf = useCallback((s: { site_id: string }) => scores.get(s.site_id) ?? 0, [scores]);

  async function cachePlans(r: string[]) {
    // cache plans for the route so the door screen works offline
    const missing = r.filter((id) => !plans[id]);
    if (missing.length) {
      const { data } = await sb.from("site_plans").select("site_id,plan").in("site_id", missing);
      if (data) {
        const next = { ...plans, ...Object.fromEntries(data.map((d: { site_id: string; plan: SitePlan }) => [d.site_id, d.plan])) };
        setPlans(next); ls.set("hq.plans", next);
      }
    }
  }
  /**
   * Today's route is built and saved on the server once a day (carried over, re-knocks, new: lib/routePlan.ts).
   * Offline with nothing saved on the phone, fall back to a local route from the cached sites.
   */
  async function load() {
    const pos = me ?? (await Promise.race([locate(), new Promise<null>((r) => setTimeout(() => r(null), 3000))]));
    try {
      const res = await fetch("/api/route/today", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(pos ?? {}) });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? res.statusText);
      const { sites: fromServer, ...ri } = (await res.json()) as RouteInfo & { sites: CloserSite[] };
      setInfo(ri); ls.set(`hq.routeInfo.${today()}`, ri);
      // a re-plan on this phone keeps its order; stops the server has that the phone doesn't are appended
      const ids = ri.stops.map((x) => x.site_id);
      const saved = ls.get<string[]>(`hq.route.${today()}`, []).filter((id) => ids.includes(id));
      const r = saved.length === ids.length ? saved : ids;
      setRoute(r); ls.set(`hq.route.${today()}`, r);
      // the stops' own site rows (a re-knock or carried stop may not be in the patch list loaded on this phone)
      setRouteSites(fromServer ?? []); ls.set(`hq.routeSites.${today()}`, fromServer ?? []);
      // stops visited on another phone (or before this one synced) show as done
      const seen = ri.stops.filter((x) => x.visited_at);
      if (seen.length) setDone((d) => {
        const n = { ...d };
        for (const x of seen) n[x.site_id] = n[x.site_id] ?? "visited";
        ls.set(`hq.done.${today()}`, n);
        return n;
      });
      cachePlans(r);
    } catch {
      if (ls.get<string[]>(`hq.route.${today()}`, []).length) { setMsg("Offline: showing your saved route."); return; }
      setMsg("Offline: today's route couldn't be loaded, so this one is from the sites saved on your phone.");
      setLocalFrom(pos ?? { lat: NaN, lon: NaN });
    }
  }
  // offline fallback: best deals from the cached sites, walked nearest-first (not saved on the server)
  const [localFrom, setLocalFrom] = useState<{ lat: number; lon: number } | null>(null);
  useEffect(() => {
    if (!localFrom || route.length || !candidates.length) return;
    const size = settings?.closer_route_size ?? 50;
    const pos = Number.isFinite(localFrom.lat) ? localFrom : null;
    const r = dealRoute(candidates.filter((s) => !done[s.site_id]), pos, size, settings ? scoreOf : undefined).map((s) => s.site_id);
    setRoute(r); ls.set(`hq.route.${today()}`, r);
    cachePlans(r);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [localFrom, candidates.length]);
  /** "Re-plan from here": walk the stops not done yet nearest-first from where the closer is now (this phone only). */
  async function replan() {
    const pos = (await locate()) ?? me;
    const left = route.filter((id) => !done[id]).map((id) => byId.get(id)).filter(Boolean) as CloserSite[];
    const r = [...route.filter((id) => done[id]), ...nearestNeighbourRoute(left, pos, left.length).map((s) => s.site_id)];
    setRoute(r); ls.set(`hq.route.${today()}`, r);
  }
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const stops = useMemo(() => route.map((id) => byId.get(id)).filter(Boolean) as CloserSite[], [route, byId]);
  const open = openId ? byId.get(openId) : null;

  function markDone(id: string, outcome: string) {
    const next = { ...done, [id]: outcome };
    setDone(next); ls.set(`hq.done.${today()}`, next);
    setSites((ss) => {
      const out = ss.map((s) => (s.site_id === id && outcome !== "flyer_delivered" ? { ...s, status: outcome, do_not_knock: s.do_not_knock || outcome === "no_hawkers" } : s));
      ls.set("hq.sites", out);
      return out;
    });
    if (outcome !== "flyer_delivered") setRouteSites((rs) => rs.map((s) => (s.site_id === id ? { ...s, status: outcome } : s)));
  }
  const base = view === "list" ? `${pathname}?view=list` : pathname;
  const goto = (id: string | null) => router.push(id ? `${pathname}?${view === "list" ? "view=list&" : ""}site=${id}` : base);
  const setView = (v: "route" | "list") => router.push(v === "list" ? `${pathname}?view=list` : pathname);
  const nextStop = (after: string) => {
    const i = route.indexOf(after);
    return route.slice(i + 1).find((id) => !done[id]) ?? route.find((id) => !done[id] && id !== after) ?? null;
  };

  function setTags(id: string, tags: string[]) {
    setSites((ss) => { const out = ss.map((s) => (s.site_id === id ? { ...s, tags } : s)); ls.set("hq.sites", out); return out; });
  }

  const doneIds = useMemo(() => new Set(Object.keys(done)), [done]);
  if (open && settings) {
    const idx = route.indexOf(open.site_id);
    return <DoorView site={open} plan={plans[open.site_id] ?? null} settings={settings} meId={meId}
      stop={view === "route" && idx >= 0 ? `${idx + 1} of ${route.length}` : null} backLabel={view === "list" ? "List" : "Route"}
      onSaved={(outcome) => { markDone(open.site_id, outcome); goto(view === "list" ? null : nextStop(open.site_id)); }}
      onTags={(tags) => setTags(open.site_id, tags)}
      onBack={() => goto(null)} />;
  }

  const toggle = (
    <div className="row" role="tablist" aria-label="Route or list" style={{ gap: 6, margin: "0 0 12px" }}>
      <button role="tab" aria-selected={view === "route"} className={`pill ${view === "route" ? "on" : ""}`} onClick={() => setView("route")}>Route</button>
      <button role="tab" aria-selected={view === "list"} className={`pill ${view === "list" ? "on" : ""}`} onClick={() => setView("list")}>List</button>
    </div>);
  if (view === "list") {
    return <div>{toggle}<CloserList sites={sites} me={me} settings={settings} scoreOf={scoreOf} meId={meId} done={done}
      onOpen={(id) => goto(id)} onLogged={markDone} onLocate={locate} /></div>;
  }

  const todo = stops.filter((s) => !done[s.site_id]);
  const finished = stops.filter((s) => done[s.site_id]);
  const first = name.trim().split(/\s+/)[0];
  const hi = [first ? `Kia ora ${first}` : "Kia ora", terrNames.length ? `Territory ${terrNames.join(", ")}` : null].filter(Boolean).join(" · ");
  const short = (a: string) => a.replace(/,? Auckland \d{4}$/, "");
  const detail = (s: CloserSite) => {
    const bits: string[] = [STATUS_LABEL[s.status] ?? s.status];
    if (settings) {
      const n = siteNumbers(s, settings);
      if (n.best && n[n.best].surplus != null) bits.push(`${productLabel(n.best, settings).split(" · ")[0]} ${signedNzd(n[n.best].surplus)}/wk`);
    }
    if (settings) bits.push(`deal score ${scoreOf(s)}`);
    if (s.crane_needed_3bed || s.crane_needed_2bed) bits.push("crane needed");
    if (s.do_not_knock) bits.push("do not knock");
    if (s.tags?.length) bits.push(s.tags.join(", "));
    return bits.join(" · ");
  };
  // why each stop is on today's route (lib/routePlan.ts), and the "18 carried over from yesterday" line
  const why = new Map((info?.stops ?? []).map((x) => [x.site_id, x]));
  const whyChip = (id: string) => {
    const w = why.get(id);
    if (!w) return null;
    const cls = w.reason === "reknock" ? "chip coral" : w.reason === "carried" ? "chip dark" : "chip soft";
    return <span className={cls} title={w.reason_detail} style={{ marginRight: 6 }}>{REASON_LABEL[w.reason]}</span>;
  };
  const whyText = (id: string) => {
    const w = why.get(id);
    // the chip says what kind; the text says the rest ("from Tue 29 Dec", "no answer, try 2 of 3")
    return w && w.reason !== "new" ? w.reason_detail.replace(/^Carried over /, "").replace(/^Re-knock: /, "") : null;
  };
  const fromLabel = (d: string | null) => (!d ? "" : d === addDays(today(), -1) ? "yesterday" : dayLabel(d, { weekday: "long", day: "numeric", month: "short" }));
  const summary = info && info.route.route_date === today() ? [
    info.counts.carried ? `${info.counts.carried} carried over from ${fromLabel(info.carriedFrom)}` : null,
    info.counts.reknocks ? `${info.counts.reknocks} re-knock${info.counts.reknocks === 1 ? "" : "s"}` : null,
    info.counts.fresh ? `${info.counts.fresh} new` : null,
  ].filter(Boolean).join(" · ") : "";
  return (
    <div>
      <div className="route-hero bleed">
        <div className="hi">{hi}</div>
        <h1>Today&apos;s route</h1>
        <div className="tiles">
          <div className="tile"><div className="l">Done</div><div className="v num">{counts.done}{route.length ? ` / ${route.length}` : ""}</div></div>
          <div className="tile"><div className="l">Leads</div><div className="v num">{counts.leads}</div></div>
          <div className="tile coral"><div className="l">Visits today</div><div className="v num">{counts.visits}</div></div>
        </div>
        {summary && <div className="route-why" role="status">{summary}</div>}
        {info?.route.size_note && info.route.route_date === today() && <div className="route-size">Route size {info.route.size} · {info.route.size_note}</div>}
      </div>
      <div className="bleed"><RouteMap stops={stops} me={me} doneIds={doneIds} nextId={todo[0]?.site_id ?? null} height={150} /></div>
      {msg && <p className="small muted">{msg}</p>}
      <div style={{ marginTop: 12 }}>{toggle}</div>
      <div className="spread" style={{ margin: "4px 0 10px", alignItems: "baseline" }}>
        <div className="label">Next up</div>
        <button className="btn ghost sm" style={{ minHeight: 0, padding: 0, color: "var(--green)", whiteSpace: "nowrap" }} onClick={() => replan()}>Re-plan from here</button>
      </div>
      {stops.length === 0 && <div className="card empty">{sites.length ? "Nothing left to knock in your patch. Nice work." : "No sites in your territory yet. Ask your admin."}</div>}
      <div className="stops">
        {todo.map((s, i) => (
          <div key={s.site_id} className="row" style={{ gap: 8, alignItems: "stretch" }}>
          <button className={`stop ${i === 0 ? "next" : ""}`} style={{ flex: 1, minWidth: 0 }} onClick={() => goto(s.site_id)}>
            <span className="n">{route.indexOf(s.site_id) + 1}</span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span className="a">{short(s.address)}</span>
              <span className="d" style={{ display: "block" }}>{whyChip(s.site_id)}{whyText(s.site_id) ?? ""}</span>
              <span className="d">{detail(s)}</span>
            </span>
            {i === 0 && <span aria-hidden="true" style={{ fontSize: 22, fontWeight: 700, lineHeight: 1 }}>›</span>}
          </button>
          <Navigate lat={s.lat} lon={s.lon} address={s.address} className="btn outline-green" />
          </div>))}
      </div>
      {finished.length > 0 && <>
        <div className="label" style={{ margin: "14px 0 10px" }}>Done today</div>
        <div className="stops">
          {finished.map((s) => (
            <button key={s.site_id} className="stop done" onClick={() => goto(s.site_id)}>
              <span className="n">{route.indexOf(s.site_id) + 1}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span className="a">{short(s.address)}</span>
                <span className="d">{ACTIVITY_LABEL[done[s.site_id] as ActivityType] ?? done[s.site_id].replace(/_/g, " ")}</span>
              </span>
            </button>))}
        </div>
      </>}
    </div>
  );
}
