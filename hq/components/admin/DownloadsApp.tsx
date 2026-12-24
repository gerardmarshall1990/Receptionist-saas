"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Job = { id: string; kind: string; params: { label: string }; status: string; progress: number; total: number; parts: string[]; file_path: string | null; error: string | null; created_at: string; updated_at: string };
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Pacific/Auckland" });

export default function DownloadsApp({ closers, territories, batches, initialJobs }: { closers: any[]; territories: any[]; batches: any[]; initialJobs: Job[] }) {
  const sb = supabaseBrowser();
  const [jobs, setJobs] = useState<Job[]>(initialJobs);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const active = closers.filter((c) => c.active && c.role === "closer");

  // mailers / offers
  const [kind, setKind] = useState<"mailers" | "offers">("mailers");
  const [source, setSource] = useState<"territory" | "closer" | "batch">("territory");
  const [terr, setTerr] = useState(territories[0]?.id ?? "");
  const [closer, setCloser] = useState(active[0]?.id ?? "");
  const [batch, setBatch] = useState(batches[0]?.id ?? "");
  const [tier, setTier] = useState("");
  const [unknocked, setUnknocked] = useState(true);
  const [day, setDay] = useState(today());
  // route sheets
  const [rsCloser, setRsCloser] = useState("all");
  const [rsDay, setRsDay] = useState(today());
  // csv
  const [csvKind, setCsvKind] = useState("activities");
  const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const [csvCloser, setCsvCloser] = useState(""); const [csvTerr, setCsvTerr] = useState("");
  // single offer
  const [q, setQ] = useState(""); const [hits, setHits] = useState<any[]>([]);

  async function refresh() {
    const { data } = await sb.from("jobs").select("*").order("created_at", { ascending: false }).limit(50);
    if (data) setJobs(data as Job[]);
  }
  useEffect(() => {
    const ch = sb.channel("jobs").on("postgres_changes", { event: "*", schema: "public", table: "jobs" }, refresh).subscribe();
    const t = setInterval(() => { if (jobs.some((j) => j.status === "queued" || j.status === "running")) refresh(); }, 5000);
    return () => { sb.removeChannel(ch); clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs.length, jobs.map((j) => j.status).join()]);
  useEffect(() => {
    if (q.trim().length < 3) return setHits([]);
    const t = setTimeout(async () => setHits(((await sb.rpc("search_sites", { q })).data ?? []).slice(0, 8)), 250);
    return () => clearTimeout(t);
  }, [q, sb]);

  async function create(spec: Record<string, unknown>) {
    setBusy(true); setMsg("");
    const r = await fetch("/api/jobs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(spec) });
    const j = await r.json();
    setBusy(false);
    if (!r.ok) return setMsg(j.error ?? "Couldn't start the job.");
    setMsg(`Started: ${j.total} ${spec.kind === "csv" ? "file" : "sites"}. It appears below when ready.`);
    refresh();
  }
  async function resume(id: string) { await fetch("/api/jobs/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }) }); refresh(); }

  const csvQuery = () => new URLSearchParams(Object.entries({ from, to, closer: csvCloser, territory: csvTerr }).filter(([, v]) => v) as [string, string][]).toString();

  return (
    <main className="main">
      <div className="pagehead"><div><div className="eyebrow">Print and export</div><h1>Offers and mailers</h1></div></div>
      {msg && <p className={msg.startsWith("Started") ? "muted" : "err"}>{msg}</p>}
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(330px, 1fr))", alignItems: "start", marginBottom: 18 }}>
        <section className="card pad grid">
          <h2>Mailers &amp; offer packs</h2>
          <div className="row"><label className="field" style={{ flex: 1 }}>Print<select value={kind} onChange={(e) => setKind(e.target.value as any)}><option value="mailers">A5 mailers (front + back)</option><option value="offers">A4 offer packs (5 pages each)</option></select></label>
            <label className="field" style={{ flex: 1 }}>For<select value={source} onChange={(e) => setSource(e.target.value as any)}><option value="territory">A territory</option><option value="closer">A closer&apos;s route</option><option value="batch">A mailer batch / selection</option></select></label></div>
          {source === "territory" && <>
            <label className="field">Territory<select value={terr} onChange={(e) => setTerr(e.target.value)}>{territories.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
            <div className="row"><label className="field" style={{ flex: 1 }}>Tier<select value={tier} onChange={(e) => setTier(e.target.value)}><option value="">Both</option><option value="tier1">Tier 1</option><option value="tier2">Tier 2</option></select></label>
              <label className="row small" style={{ flex: 1, marginTop: 18 }}><input type="checkbox" checked={unknocked} onChange={(e) => setUnknocked(e.target.checked)} style={{ width: "auto" }} /> Not yet knocked only</label></div>
          </>}
          {source === "closer" && <div className="row"><label className="field" style={{ flex: 1 }}>Closer<select value={closer} onChange={(e) => setCloser(e.target.value)}>{active.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label className="field" style={{ flex: 1 }}>Day<input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></label></div>}
          {source === "batch" && <label className="field">Batch<select value={batch} onChange={(e) => setBatch(e.target.value)}>{batches.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.site_ids.length})</option>)}</select>{!batches.length && <span className="muted small">Make one on the map: select sites, then Bulk → Add to mailer batch.</span>}</label>}
          <p className="small muted" style={{ margin: 0 }}>{kind === "mailers" ? "Walking order, split into routes with a cover sheet each. Duplex print, flip on long edge." : "One 5-page offer per site, in walking order."}</p>
          <button className="btn primary" disabled={busy} onClick={() => create({ kind, source, territory_id: terr, closer_id: closer, batch_id: batch, tier: tier || undefined, unknocked, day })}>Build PDF</button>
        </section>

        <section className="card pad grid">
          <h2>Route sheets</h2>
          <label className="field">Closer<select value={rsCloser} onChange={(e) => setRsCloser(e.target.value)}><option value="all">All active closers</option>{active.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label className="field">Day<input type="date" value={rsDay} onChange={(e) => setRsDay(e.target.value)} /></label>
          <p className="small muted" style={{ margin: 0 }}>Today or later: the next un-knocked stops in walking order. Past days: where they actually went, in time order.</p>
          <button className="btn primary" disabled={busy} onClick={() => create({ kind: "route_sheets", source: rsCloser === "all" ? "all_closers" : "closer", closer_id: rsCloser === "all" ? undefined : rsCloser, day: rsDay })}>Build PDF</button>
          <h2 style={{ marginTop: 10 }}>One offer</h2>
          <input placeholder="Search an address…" value={q} onChange={(e) => setQ(e.target.value)} />
          {hits.map((h) => <a key={h.site_id} className="small" href={`/api/offer/${h.site_id}`} target="_blank" rel="noreferrer">{h.address} →</a>)}
        </section>

        <section className="card pad grid">
          <h2>CSV</h2>
          <label className="field">Data<select value={csvKind} onChange={(e) => setCsvKind(e.target.value)}>{["activities", "leads", "visits", "deals", "commissions", "sites"].map((k) => <option key={k}>{k}</option>)}</select></label>
          {csvKind === "activities" && <>
            <div className="row"><label className="field" style={{ flex: 1 }}>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label><label className="field" style={{ flex: 1 }}>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label></div>
            <div className="row"><label className="field" style={{ flex: 1 }}>Closer<select value={csvCloser} onChange={(e) => setCsvCloser(e.target.value)}><option value="">All</option>{closers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
              <label className="field" style={{ flex: 1 }}>Territory<select value={csvTerr} onChange={(e) => setCsvTerr(e.target.value)}><option value="">All</option>{territories.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label></div>
          </>}
          {csvKind === "sites" && <p className="small muted" style={{ margin: 0 }}>For the current map filters, use Bulk → Export CSV on the map. This exports every site.</p>}
          <div className="row">
            <a className="btn primary" href={`/api/export/${csvKind}?${csvKind === "activities" ? csvQuery() : ""}`}>Download now</a>
            <button className="btn" disabled={busy} onClick={() => create({ kind: "csv", csv: { kind: csvKind, query: csvKind === "activities" ? csvQuery() : "" } })}>Run in background</button>
          </div>
          <p className="small muted" style={{ margin: 0 }}>Use background for big exports (all sites, a long date range).</p>
        </section>
      </div>

      <div className="card">
        <div className="pad spread"><h2>Your files</h2><button className="btn sm" onClick={refresh}>Refresh</button></div>
        <table className="data">
          <thead><tr><th>Started</th><th>What</th><th>Progress</th><th>Status</th><th>Files</th></tr></thead>
          <tbody>
            {jobs.length === 0 && <tr><td colSpan={5} className="muted">Nothing yet.</td></tr>}
            {jobs.map((j) => {
              const stalled = (j.status === "queued" || j.status === "running") && Date.now() - Date.parse(j.updated_at ?? j.created_at) > 120000;
              return (
                <tr key={j.id}>
                  <td className="small">{new Date(j.created_at).toLocaleString("en-NZ", { dateStyle: "short", timeStyle: "short" })}</td>
                  <td><b>{j.params?.label}</b></td>
                  <td style={{ minWidth: 140 }}><div style={{ height: 6, background: "var(--ivory-2)", borderRadius: 3 }}><div style={{ height: 6, borderRadius: 3, background: "var(--green)", width: `${j.total ? Math.round((100 * j.progress) / j.total) : 0}%` }} /></div><span className="small muted">{j.progress} / {j.total}</span></td>
                  <td>{j.status === "failed" ? <span className="err small">Failed: {j.error}</span> : <span className={`chip ${j.status === "done" ? "t1" : ""}`}>{j.status}</span>} {stalled && <button className="btn sm" onClick={() => resume(j.id)}>Resume</button>}</td>
                  <td className="small">
                    {j.status === "done" && j.file_path && <a className="btn primary sm" href={`/api/jobs/${j.id}/file`}>Download</a>}
                    {j.parts.length > 1 && <details><summary>{j.parts.length} parts{!j.file_path && j.status === "done" ? " (too big to merge)" : ""}</summary>{j.parts.map((_, i) => <a key={i} href={`/api/jobs/${j.id}/file?part=${i + 1}`} style={{ display: "block" }}>Part {i + 1}</a>)}</details>}
                  </td>
                </tr>);
            })}
          </tbody>
        </table>
      </div>
    </main>
  );
}
