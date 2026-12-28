"use client";
/**
 * Free tags on a site ("dog", "elderly owner", "landlord pack left"). Saved through the set_site_tags RPC,
 * which normalises them (trim, lower case, no duplicates) and logs the change in the site's activity.
 * offline=true (closer app) queues the save so it works without signal.
 */
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { enqueue, uuid } from "@/lib/offline";

export const SUGGESTED_TAGS = ["dog", "elderly owner", "landlord pack left", "renting", "call first", "gate locked"];
export const normaliseTag = (t: string) => t.trim().replace(/\s+/g, " ").toLowerCase();

export default function TagEditor({ siteId, initial, offline = false, onChange }: {
  siteId: string; initial: string[]; offline?: boolean; onChange?(tags: string[]): void;
}) {
  const sb = supabaseBrowser();
  const [tags, setTags] = useState<string[]>(initial);
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const key = initial.join("|");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setTags(initial); }, [siteId, key]);

  async function save(next: string[]) {
    const clean = Array.from(new Set(next.map(normaliseTag).filter(Boolean)));
    if (clean.some((t) => t.length > 40)) return setErr("Keep each tag under 40 characters.");
    if (clean.length > 20) return setErr("At most 20 tags on a site.");
    setErr(""); const before = tags; setTags(clean); onChange?.(clean);
    if (offline) { enqueue({ kind: "site_tags", id: uuid(), row: { sid: siteId, tags: clean } }); return; }
    const { data, error } = await sb.rpc("set_site_tags", { sid: siteId, tags: clean });
    if (error) { setErr(error.message); setTags(before); onChange?.(before); return; }
    setTags(data as string[]); onChange?.(data as string[]);
  }
  const add = () => { const t = normaliseTag(text); if (!t) return; setText(""); if (!tags.includes(t)) void save([...tags, t]); };
  const ideas = SUGGESTED_TAGS.filter((t) => !tags.includes(t)).slice(0, 4);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        {tags.length === 0 && <span className="small muted">No tags yet.</span>}
        {tags.map((t) => (
          <span key={t} className="chip soft" style={{ fontSize: 12, padding: "4px 4px 4px 10px" }}>
            {t}
            <button type="button" aria-label={`Remove tag ${t}`} onClick={() => save(tags.filter((x) => x !== t))}
              style={{ border: 0, background: "transparent", color: "inherit", cursor: "pointer", padding: "0 4px", fontSize: 14, lineHeight: 1 }}>×</button>
          </span>))}
      </div>
      <div className="row" style={{ gap: 6 }}>
        <input aria-label="Add a tag" placeholder="Add a tag, e.g. dog" value={text} maxLength={40} list={`tag-ideas-${siteId}`}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
        <datalist id={`tag-ideas-${siteId}`}>{SUGGESTED_TAGS.map((t) => <option key={t} value={t} />)}</datalist>
        <button type="button" className="btn" onClick={add}>Add</button>
      </div>
      {ideas.length > 0 && (
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          {ideas.map((t) => <button key={t} type="button" className="chip" onClick={() => save([...tags, t])}>+ {t}</button>)}
        </div>)}
      {err && <p className="err small" style={{ margin: 0 }}>{err}</p>}
    </div>
  );
}
