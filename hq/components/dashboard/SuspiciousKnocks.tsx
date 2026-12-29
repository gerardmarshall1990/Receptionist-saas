"use client";
/**
 * Dashboard → Suspicious knocks: per closer, the last 7 days of knocks (door outcomes and flyer drops, not admin notes)
 * checked against the distance and GPS accuracy lines in Settings → Knock checks: count and % flagged amber or red.
 * Click a closer to list their flagged knocks with the numbers behind each flag. Data: knock_checks() (admin only),
 * then activities for the closer you open. Flags are worked out from the current Settings (lib/knock.ts).
 */
import { Fragment, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { knockFlag, knockSettings, nzShort, type KnockSettings } from "@/lib/knock";
import KnockBadge from "@/components/map/KnockBadge";
import { ACTIVITY_LABEL, type ActivityType, type Profile } from "@/lib/types";

const DAYS = 7;
interface Row { closer_id: string; name: string; active: boolean; knocks: number; ok: number; amber: number; red: number; no_gps: number; flagged: number; with_gps: number; pct: number | null }
interface Checks { days: number; since: string; amber_m: number; red_m: number; max_accuracy_m: number; closers: Row[] }
interface Knock { id: number; type: ActivityType; site_id: string; created_at: string; recorded_at: string | null; distance_m: number | null; distance_ref: string | null; gps_accuracy: number | null; sites: { address: string } | null }

export default function SuspiciousKnocks({ closers }: { closers: Profile[] }) {
  const sb = supabaseBrowser();
  const [d, setD] = useState<Checks | null>(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [items, setItems] = useState<Record<string, Knock[]>>({});
  useEffect(() => {
    sb.rpc("knock_checks", { p_days: DAYS }).then(({ data, error }: { data: Checks | null; error: { message: string } | null }) => {
      if (error) setErr(error.message); else setD(data);
    });
  }, [sb]);
  const ks: KnockSettings = knockSettings(d ? { knock_amber_m: d.amber_m, knock_red_m: d.red_m, knock_max_accuracy_m: d.max_accuracy_m } : null);

  async function toggle(id: string) {
    if (open === id) return setOpen(null);
    setOpen(id);
    if (items[id] || !d) return;
    // newest first; offline saves are filtered by their device time below
    const { data } = await sb.from("activities").select("id,type,site_id,created_at,recorded_at,distance_m,distance_ref,gps_accuracy,sites(address)")
      .eq("closer_id", id).not("type", "in", "(admin_note,override)").gte("created_at", d.since).order("created_at", { ascending: false }).limit(500);
    const rows = ((data ?? []) as unknown as Knock[])
      .filter((a) => Date.parse(a.recorded_at ?? a.created_at) >= Date.parse(d.since))
      .filter((a) => ["amber", "red"].includes(knockFlag(a.distance_m, a.gps_accuracy, ks)));
    setItems((x) => ({ ...x, [id]: rows }));
  }

  const rows = d?.closers ?? [];
  const seen = new Set(rows.map((r) => r.closer_id));
  const idle = closers.filter((c) => c.role === "closer" && c.active && !seen.has(c.id));
  const flaggedPeople = rows.filter((r) => r.flagged > 0).length;
  return (
    <div className="card pad">
      <div className="spread" style={{ alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
        <h2>Suspicious knocks</h2>
        {flaggedPeople > 0 ? <span className="chip coral">{flaggedPeople} closer{flaggedPeople === 1 ? "" : "s"} with flagged knocks</span>
          : <span className="small muted">Last {DAYS} days</span>}
      </div>
      {err && <p className="err small">{err}</p>}
      <div style={{ overflowX: "auto", marginTop: 10 }}>
        <table className="data" style={{ minWidth: 480 }}>
          <thead><tr><th style={{ paddingLeft: 0 }}>Closer</th>
            <th className="r" title="Amber + red, as a % of knocks with GPS">Flagged</th><th className="r">Knocks</th><th className="r">OK</th>
            <th className="r" title={`Over ${ks.knock_amber_m} m from the house, or GPS accuracy worse than ${ks.knock_max_accuracy_m} m`}>Amber</th>
            <th className="r" title={`Over ${ks.knock_red_m} m from the house`}>Red</th><th className="r" style={{ paddingRight: 0 }}>No GPS</th></tr></thead>
          <tbody>
            {!d && !err && <tr><td colSpan={7} className="empty">Loading…</td></tr>}
            {d && rows.length === 0 && idle.length === 0 && <tr><td colSpan={7} className="empty">No knocks in the last {DAYS} days.</td></tr>}
            {rows.map((r) => (
              <Fragment key={r.closer_id}>
                <tr onClick={() => r.flagged && toggle(r.closer_id)} style={{ cursor: r.flagged ? "pointer" : undefined }} aria-expanded={r.flagged ? open === r.closer_id : undefined}>
                  <td style={{ paddingLeft: 0, fontWeight: 700 }}>{r.flagged > 0 && <span aria-hidden style={{ display: "inline-block", width: 14 }}>{open === r.closer_id ? "▾" : "▸"}</span>}{r.name || "—"}{!r.active && <span className="chip" style={{ marginLeft: 6 }}>inactive</span>}</td>
                  <td className="r num" title={`${r.flagged} of ${r.with_gps} knocks with GPS`}>
                    {r.pct == null ? <span className="muted">—</span> : <span style={{ fontWeight: 800, color: r.flagged ? "var(--coral-dark)" : "var(--green)" }}>{r.flagged} · {r.pct}%</span>}
                  </td>
                  <td className="r num">{r.knocks}</td>
                  <td className="r num">{r.ok}</td>
                  <td className="r num" style={{ color: r.amber ? "#8A5A00" : undefined, fontWeight: r.amber ? 800 : 400 }}>{r.amber}</td>
                  <td className="r num" style={{ color: r.red ? "var(--coral-dark)" : undefined, fontWeight: r.red ? 800 : 400 }}>{r.red}</td>
                  <td className="r num" title="No position was sent with these knocks: location off, or no signal" style={{ paddingRight: 0, color: r.no_gps ? "var(--ink-2)" : undefined }}>{r.no_gps}</td>
                </tr>
              </Fragment>))}
            {d && idle.map((c) => (
              <tr key={c.id}><td style={{ paddingLeft: 0, fontWeight: 700 }}>{c.name || c.email}</td><td className="r num muted">—</td><td colSpan={5} className="small muted" style={{ paddingRight: 0 }}>No knocks in the last {DAYS} days</td></tr>))}
          </tbody>
        </table>
      </div>
      {open && (() => {
        const r = rows.find((x) => x.closer_id === open);
        const list = items[open];
        return (
          <div style={{ marginTop: 10, padding: "10px 12px", borderRadius: 10, background: "var(--ivory)" }}>
            <div className="spread small" style={{ marginBottom: 8 }}><b>{r?.name}: flagged knocks, last {DAYS} days</b>
              <button type="button" className="linkbtn" onClick={() => setOpen(null)}>Close</button></div>
            {!list ? <span className="small muted">Loading…</span> : list.length === 0 ? <span className="small muted">None.</span> : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 13 }}>
                {list.map((a) => (
                  <div key={a.id}>
                    <b>{nzShort(a.recorded_at ?? a.created_at)} · {ACTIVITY_LABEL[a.type] ?? a.type}</b> · <a href={`/map?site=${a.site_id}`}>{a.sites?.address?.replace(/,? Auckland \d{4}$/, "") ?? a.site_id}</a>
                    <div style={{ marginTop: 3 }}><KnockBadge m={a.distance_m} acc={a.gps_accuracy} refTo={a.distance_ref} s={ks} explain /></div>
                  </div>))}
              </div>)}
          </div>);
      })()}
      <p className="small muted" style={{ margin: "10px 0 0" }}>
        Distance from the closer&apos;s phone to the house outline (or the site point where there&apos;s no outline) when the outcome was saved.
        Amber: over {ks.knock_amber_m} m, or GPS accuracy worse than {ks.knock_max_accuracy_m} m. Red: over {ks.knock_red_m} m. Flagged % is of knocks with GPS.
        Change the lines in Settings → Knock checks. Click a closer to see each flagged knock.
      </p>
    </div>
  );
}
