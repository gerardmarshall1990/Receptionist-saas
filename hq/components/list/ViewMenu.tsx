"use client";
import { useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { VIEWS_CHANGED, type ViewState } from "@/lib/views";
import { useFitViewport } from "./useFitViewport";

/** "Save view" (name + share with the team) and "Copy link" for the current map/list state. */
export default function ViewMenu({ state, canShare }: { state: ViewState; canShare: boolean }) {
  const sb = supabaseBrowser();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [shared, setShared] = useState(false);
  const [msg, setMsg] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  useFitViewport(pop, open);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);
  const flash = (m: string) => { setMsg(m); setTimeout(() => setMsg(""), 2500); };

  async function save() {
    if (!name.trim()) return;
    const { error } = await sb.from("saved_views").insert({ name: name.trim(), shared: canShare && shared, state });
    if (error) return flash(error.message);
    setOpen(false); setName(""); setShared(false);
    window.dispatchEvent(new Event(VIEWS_CHANGED));
    flash("View saved");
  }
  async function copy() {
    const u = new URL(location.href);
    u.searchParams.delete("site");
    await navigator.clipboard?.writeText(u.toString());
    flash("Link copied");
  }
  return (
    <div ref={box} className="row" style={{ gap: 6, position: "relative" }}>
      <button className="btn sm" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="dialog">Save view</button>
      <button className="btn sm" onClick={copy} title="Copy a link to this filter, sort and columns">Copy link</button>
      {msg && <span className="small muted">{msg}</span>}
      {open && (
        <div ref={pop} className="card grid popover" role="dialog" aria-label="Save view" style={{ right: 0, top: 44, width: 280, padding: 14, gap: 10 }}>
          <label className="field">View name
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} placeholder="e.g. Henderson T1, never knocked" />
          </label>
          {canShare && (
            <label className="row small" style={{ gap: 6, fontWeight: 600 }}>
              <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> Share with the team
            </label>)}
          <div className="small muted">Saves the filters, sort, columns, map or list, and the heatmap setting.</div>
          <button className="btn primary sm" onClick={save} disabled={!name.trim()}>Save</button>
        </div>)}
    </div>
  );
}
