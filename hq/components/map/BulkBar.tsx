"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { downloadText, toCsv } from "@/lib/csv";
import type { Profile, SiteRow, Territory } from "@/lib/types";

const CHUNK = 5000;

/** Fetch full site rows for many ids through RLS, 1000 rows a page. */
export async function fetchSites(ids: string[]): Promise<Record<string, unknown>[]> {
  const sb = supabaseBrowser();
  const out: Record<string, unknown>[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.rpc("sites_by_ids", { ids: chunk }).range(from, from + 999);
      if (error) throw error;
      out.push(...(data as Record<string, unknown>[]));
      if (!data || data.length < 1000) break;
    }
  }
  return out;
}

export default function BulkBar({ ids, usingSelection, closers, territories, statuses, meId, onApplied }: {
  ids: string[]; usingSelection: boolean; closers: Profile[]; territories: Territory[]; statuses: [string, string][]; meId: string;
  onApplied(patch: Partial<SiteRow>): void;
}) {
  const sb = supabaseBrowser();
  const [action, setAction] = useState("");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState("");
  const [batches, setBatches] = useState<{ id: string; name: string; site_ids: string[] }[]>([]);
  useEffect(() => { if (action === "mailer") sb.from("mailer_batches").select("id,name,site_ids").order("created_at", { ascending: false }).then(({ data }: { data: { id: string; name: string; site_ids: string[] }[] | null }) => setBatches(data ?? [])); }, [action, sb]);

  async function apply() {
    if (!ids.length) return;
    if (ids.length > 2000 && !confirm(`Apply to ${ids.length.toLocaleString()} sites?`)) return;
    setBusy("Working…");
    try {
      if (action === "csv") {
        const rows = await fetchSites(ids);
        downloadText(`sites-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(rows));
      } else if (action === "mailer") {
        if (value === "new" || !value) {
          const name = prompt("Name for the new mailer batch", `Mailer ${new Date().toLocaleDateString("en-NZ")}`);
          if (!name) return setBusy("");
          const { error } = await sb.from("mailer_batches").insert({ name, site_ids: ids, created_by: meId });
          if (error) throw error;
        } else {
          const b = batches.find((x) => x.id === value)!;
          const { error } = await sb.from("mailer_batches").update({ site_ids: Array.from(new Set([...b.site_ids, ...ids])) }).eq("id", value);
          if (error) throw error;
        }
      } else {
        const key = action === "closer" ? "assigned_closer" : action === "territory" ? "territory_id" : action === "status" ? "status" : "do_not_knock";
        const v = action === "dnk" ? value === "yes" : value || null;
        for (let i = 0; i < ids.length; i += CHUNK) {
          const { error } = await sb.rpc("bulk_update_sites", { ids: ids.slice(i, i + CHUNK), patch: { [key]: v } });
          if (error) throw error;
        }
        onApplied({ [key]: v } as Partial<SiteRow>);
      }
      setBusy("Done ✓"); setTimeout(() => setBusy(""), 2000);
    } catch (e) {
      setBusy("Error: " + (e as Error).message);
    }
  }

  const opts: Record<string, [string, string][]> = {
    closer: [["", "— Unassign —"], ...closers.map((c) => [c.id, c.name || c.email || c.id] as [string, string])],
    territory: [["", "— No territory —"], ...territories.map((t) => [t.id, t.name] as [string, string])],
    status: statuses,
    dnk: [["yes", "Do not knock"], ["no", "OK to knock"]],
    mailer: [["new", "+ New batch"], ...batches.map((b) => [b.id, `${b.name} (${b.site_ids.length})`] as [string, string])],
  };
  return (
    <div className="row small" style={{ marginTop: 8, flexWrap: "wrap", gap: 6 }}>
      <b>{usingSelection ? "Selection" : "Current filter"} ({ids.length.toLocaleString()}):</b>
      <select style={{ width: "auto" }} value={action} onChange={(e) => { setAction(e.target.value); setValue(opts[e.target.value]?.[0]?.[0] ?? ""); }}>
        <option value="">Bulk action…</option>
        <option value="closer">Assign to closer</option>
        <option value="territory">Move to territory</option>
        <option value="status">Set status</option>
        <option value="dnk">Do-not-knock</option>
        <option value="mailer">Add to mailer batch</option>
        <option value="csv">Export CSV</option>
      </select>
      {opts[action] && (
        <select style={{ width: "auto", maxWidth: 220 }} value={value} onChange={(e) => setValue(e.target.value)}>
          {opts[action].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>)}
      {action && <button className="btn primary sm" onClick={apply} disabled={!!busy && busy === "Working…"}>Apply</button>}
      {busy && <span className={busy.startsWith("Error") ? "err" : "muted"}>{busy}</span>}
    </div>
  );
}
