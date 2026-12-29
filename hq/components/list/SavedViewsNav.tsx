"use client";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
import { viewHref, VIEWS_CHANGED, type SavedView } from "@/lib/views";

/** Sidebar dropdown of saved map/list views (mine + shared). Picking one opens /map with that view's state. */
export default function SavedViewsNav() {
  const sb = supabaseBrowser();
  const router = useRouter();
  const [views, setViews] = useState<SavedView[]>([]);
  const [me, setMe] = useState<string | null>(null);
  const [cur, setCur] = useState("");
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    const [{ data: u }, { data }] = await Promise.all([sb.auth.getUser(), sb.from("saved_views").select("*").order("name")]);
    setMe(u.user?.id ?? null);
    setViews((data as SavedView[]) ?? []);
  }, [sb]);
  useEffect(() => {
    load();
    window.addEventListener(VIEWS_CHANGED, load);
    return () => window.removeEventListener(VIEWS_CHANGED, load);
  }, [load]);

  const mine = views.filter((v) => v.owner === me);
  const shared = views.filter((v) => v.owner !== me && v.shared);
  const chosen = views.find((v) => v.id === cur);
  const flash = (m: string) => { setMsg(m); setTimeout(() => setMsg(""), 2000); };

  async function rename() {
    if (!chosen) return;
    const name = prompt("Rename view", chosen.name)?.trim();
    if (!name || name === chosen.name) return;
    const { error } = await sb.from("saved_views").update({ name }).eq("id", chosen.id);
    if (error) return flash(error.message);
    load();
  }
  async function remove() {
    if (!chosen || !confirm(`Delete the view "${chosen.name}"?`)) return;
    const { error } = await sb.from("saved_views").delete().eq("id", chosen.id);
    if (error) return flash(error.message);
    setCur(""); load();
  }
  async function copy() {
    if (!chosen) return;
    await navigator.clipboard?.writeText(location.origin + viewHref(chosen.state));
    flash("Link copied");
  }

  if (!views.length) return null;
  const darkSel: React.CSSProperties = { background: "var(--green-3)", color: "var(--ivory)", border: "1px solid rgba(255,255,255,.15)", minHeight: 36, padding: "6px 8px", fontSize: 13 };
  const linkBtn: React.CSSProperties = { color: "var(--green-mint)", padding: "0 4px", minHeight: 0, fontWeight: 600 };
  return (
    <><div style={{ padding: "6px 8px", display: "grid", gap: 6 }}>
      <label htmlFor="saved-views" className="small" style={{ color: "var(--green-mint)", fontWeight: 700 }}>Saved views</label>
      <select id="saved-views" style={darkSel} value={cur}
        onChange={(e) => { const v = views.find((x) => x.id === e.target.value); setCur(e.target.value); if (v) router.push(viewHref(v.state)); }}>
        <option value="">Choose a view…</option>
        {mine.length > 0 && <optgroup label="My views">{mine.map((v) => <option key={v.id} value={v.id}>{v.name}{v.shared ? " (shared)" : ""}</option>)}</optgroup>}
        {shared.length > 0 && <optgroup label="Shared with the team">{shared.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</optgroup>}
      </select>
      {chosen && (
        <div className="row small" style={{ gap: 4, flexWrap: "wrap" }}>
          <button className="btn ghost sm" style={linkBtn} onClick={copy}>Copy link</button>
          <button className="btn ghost sm" style={linkBtn} onClick={() => router.push(`/campaigns/new?saved=${chosen.id}`)} title="Create a campaign from this view">New campaign</button>
          {chosen.owner === me && <>
            <button className="btn ghost sm" style={linkBtn} onClick={rename}>Rename</button>
            <button className="btn ghost sm" style={linkBtn} onClick={remove}>Delete</button>
          </>}
        </div>)}
      {msg && <div className="small" style={{ color: "var(--green-mint)" }}>{msg}</div>}
    </div><div className="sep" /></>
  );
}
