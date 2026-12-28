"use client";
/**
 * Admin override: put a review / fail parcel from the scanned set on the list as Tier 1 or Tier 2, with a required
 * note (public.override_scanned_site logs it in activities). The site then has costs and an offer like any other;
 * there is no site plan (the scanner only draws plans for sites it placed a home on), so the offer's plan page
 * shows "site plan unavailable" and the crane / Investment Priority Area flags read as not assessed.
 */
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { ScannedHit } from "@/lib/search";

export default function OverrideForm({ site, onDone }: { site: ScannedHit; onDone(id: string): void }) {
  const [tier, setTier] = useState<"tier1" | "tier2">("tier2");
  const [f3, setF3] = useState(Boolean(site.fits_3bed));
  const [f2, setF2] = useState(Boolean(site.fits_2bed));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const placed = Boolean(site.fits_3bed || site.fits_2bed);
  const ok = note.trim().length >= 3 && (f3 || f2) && !busy;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!ok) return;
    setBusy(true); setErr("");
    const { data, error } = await supabaseBrowser().rpc("override_scanned_site", {
      p_site_id: site.site_id, p_tier: tier, p_note: note.trim(), p_fits_3bed: f3, p_fits_2bed: f2,
    });
    setBusy(false);
    if (error) return setErr(error.message);
    onDone(String(data ?? site.site_id));
  }

  return (
    <form className="gs-override" onSubmit={save} onKeyDown={(e) => e.stopPropagation()}>
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        <span className="label">Put on the list as</span>
        <button type="button" className={`pill ${tier === "tier1" ? "on" : ""}`} onClick={() => setTier("tier1")}>Tier 1</button>
        <button type="button" className={`pill ${tier === "tier2" ? "on" : ""}`} onClick={() => setTier("tier2")}>Tier 2</button>
      </div>
      <div className="row" style={{ gap: 14, flexWrap: "wrap" }}>
        <span className="label">Fits</span>
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={f3} onChange={(e) => setF3(e.target.checked)} /> 3-bed</label>
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={f2} onChange={(e) => setF2(e.target.checked)} /> 2-bed</label>
      </div>
      <label className="field">Why should it be on the list? (required)
        <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Checked on site: the second building is a garage" />
      </label>
      <p className="small muted" style={{ margin: 0 }}>
        {placed ? "" : "The scanner didn't place a home on this section, so tick what you know fits; crane access isn't assessed (costed without a crane). "}
        No site plan is drawn for an override: the offer shows “site plan unavailable”. Investment Priority Area isn't
        tagged (costed at the normal contribution). Logged in the site's history with your note.
      </p>
      {err && <div className="err small">{err}</div>}
      <div className="row" style={{ gap: 8 }}>
        <button className="btn primary sm" disabled={!ok}>{busy ? "Saving…" : `Put on the list as ${tier === "tier1" ? "Tier 1" : "Tier 2"}`}</button>
        {!(f3 || f2) && <span className="small muted">Tick at least one home.</span>}
      </div>
    </form>
  );
}
