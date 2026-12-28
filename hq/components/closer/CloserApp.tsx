"use client";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
import { dealRoute } from "@/lib/route";
import { dealScore } from "@/lib/score";
import { onQueueChange, pending } from "@/lib/offline";
import type { SitePlan } from "@/lib/plan";
import { ACTIVITY_LABEL, STATUS_LABEL, type ActivityType, type Settings } from "@/lib/types";
import { productLabel, signedNzd, siteNumbers } from "@/lib/finance";
import DoorView from "./DoorView";
import CloserList from "./CloserList";

const RouteMap = dynamic(() => import("./RouteMap"), { ssr: false, loading: () => <div style={{ height: 190 }} /> });

export interface CloserSite {
  site_id: string; address: string; suburb: string; lat: number; lon: number; tier: string; status: string; do_not_knock: boolean;
  fits_3bed: boolean; fits_2bed: boolean; crane_needed_3bed: boolean | null; crane_needed_2bed: boolean | null;
  rent_3bed_median: number | null; rent_2bed_median: number | null; rent_3bed_source: string | null; rent_2bed_source: string | null;
  site_m2: number; territory_id: string | null; ipa: boolean | null; watercare_services: string | null;
  bonds_3bed: number | null; bonds_2bed: number | null; tags: string[] | null;
}
const FIELDS = "site_id,address,suburb,lat,lon,tier,status,do_not_knock,fits_3bed,fits_2bed,crane_needed_3bed,crane_needed_2bed,rent_3bed_median,rent_2bed_median,rent_3bed_source,rent_2bed_source,site_m2,territory_id,ipa,watercare_services,bonds_3bed,bonds_2bed,tags";
const today = () => new Date().toLocaleDateString("en-CA");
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

  // settings + sites: network first, cache fallback
  useEffect(() => {
    if (serverSettings) ls.set("hq.settings", serverSettings); else setSettings(ls.get("hq.settings", null));
    setSites(ls.get<CloserSite[]>("hq.sites", []));
    setRoute(ls.get<string[]>(`hq.route.${today()}`, []));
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

  const byId = useMemo(() => new Map(sites.map((s) => [s.site_id, s])), [sites]);
  const candidates = useMemo(() => sites.filter((s) => UNKNOCKED.has(s.status) && !s.do_not_knock), [sites]);
  // deal score (lib/score.ts, weights in Settings) for every site: the default order for routes and the list
  const scores = useMemo(() => {
    const m = new Map<string, number>();
    if (settings) for (const s of sites) m.set(s.site_id, dealScore(s, settings).score);
    return m;
  }, [sites, settings]);
  const scoreOf = useCallback((s: { site_id: string }) => scores.get(s.site_id) ?? 0, [scores]);

  async function plan(force = false) {
    if (!force && route.length) return;
    const pos = me ?? (await locate());
    const size = settings?.closer_route_size ?? 60;
    const left = candidates.filter((s) => !done[s.site_id]);
    // best deals first (deal score), then walked in nearest-neighbour order
    const r = dealRoute(left, pos, size, settings ? scoreOf : undefined).map((s) => s.site_id);
    setRoute(r); ls.set(`hq.route.${today()}`, r);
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
  useEffect(() => { if (!route.length && candidates.length) plan(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [candidates.length]);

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
      </div>
      <div className="bleed"><RouteMap stops={stops} me={me} doneIds={doneIds} nextId={todo[0]?.site_id ?? null} height={150} /></div>
      {msg && <p className="small muted">{msg}</p>}
      <div style={{ marginTop: 12 }}>{toggle}</div>
      <div className="spread" style={{ margin: "4px 0 10px", alignItems: "baseline" }}>
        <div className="label">Next up</div>
        <button className="btn ghost sm" style={{ minHeight: 0, padding: 0, color: "var(--green)", whiteSpace: "nowrap" }} onClick={() => plan(true)}>Re-plan from here</button>
      </div>
      {stops.length === 0 && <div className="card empty">{sites.length ? "Nothing left to knock in your patch. Nice work." : "No sites in your territory yet. Ask your admin."}</div>}
      <div className="stops">
        {todo.map((s, i) => (
          <button key={s.site_id} className={`stop ${i === 0 ? "next" : ""}`} onClick={() => goto(s.site_id)}>
            <span className="n">{route.indexOf(s.site_id) + 1}</span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span className="a">{short(s.address)}</span>
              <span className="d">{detail(s)}</span>
            </span>
            {i === 0 && <span aria-hidden="true" style={{ fontSize: 22, fontWeight: 700, lineHeight: 1 }}>›</span>}
          </button>))}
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
