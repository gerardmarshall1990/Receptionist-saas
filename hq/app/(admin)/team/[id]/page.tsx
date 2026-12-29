import { notFound } from "next/navigation";
import { getSettings, requireAdmin } from "@/lib/session";
import KnockBadge from "@/components/map/KnockBadge";
import { knockSettings } from "@/lib/knock";
import { nzd } from "@/lib/finance";
import { ACTIVITY_LABEL, DEAL_STAGE_LABEL, LEAD_STATUS_LABEL, SOURCE_LABEL, type ActivityType } from "@/lib/types";

export default async function CloserPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase } = await requireAdmin();
  const { data: p } = await supabase.from("profiles").select("*").eq("id", id).maybeSingle();
  if (!p) notFound();
  const [{ data: acts }, { data: leads }, { data: deals }, { data: terrs }, settings] = await Promise.all([
    supabase.from("activities").select("id,type,note,created_at,recorded_at,site_id,distance_m,distance_ref,gps_accuracy,sites(address,suburb)").eq("closer_id", id).order("created_at", { ascending: false }).limit(300),
    supabase.from("leads").select("id,name,phone,source,status,created_at,sites(address)").eq("assigned_closer", id).order("created_at", { ascending: false }).limit(200),
    supabase.from("deals").select("id,product,stage,closer_commission,commission_paid,sites(address)").eq("closer_id", id).order("created_at", { ascending: false }),
    supabase.from("territories").select("id,name").eq("closer_id", id),
    getSettings(supabase),
  ]);
  const knock = knockSettings(settings);
  type A = { id: number; type: ActivityType; note: string | null; created_at: string; recorded_at: string | null; site_id: string; distance_m: number | null; distance_ref: string | null; gps_accuracy: number | null; sites: { address: string; suburb: string } | null };
  const counts: Record<string, number> = {};
  for (const a of (acts ?? []) as unknown as A[]) counts[a.type] = (counts[a.type] ?? 0) + 1;
  return (
    <main className="main">
      <div className="pagehead">
        <div><a href="/team" className="small">← Team</a><h1>{p.name}</h1>
          <div className="muted">{p.email} · {p.phone} · {p.role}{!p.active && " · inactive"} · territories: {(terrs ?? []).map((t) => t.name).join(", ") || "none"}</div></div>
        <a className="btn" href={`/territories?trail=${id}`}>Trails</a>
      </div>
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", marginBottom: 16 }}>
        {Object.entries(counts).map(([k, v]) => <div key={k} className="card kpi"><div className="l">{ACTIVITY_LABEL[k as ActivityType]}</div><div className="v">{v}</div></div>)}
      </div>
      <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <div className="card">
          <div className="pad"><h2>Recent activity</h2><p className="small muted" style={{ margin: 0 }}>Last 300</p></div>
          <table className="data"><tbody>
            {((acts ?? []) as unknown as A[]).map((a) => (
              <tr key={a.id}><td className="small">{new Date(a.recorded_at ?? a.created_at).toLocaleString("en-NZ", { dateStyle: "short", timeStyle: "short" })}</td>
                <td><b>{ACTIVITY_LABEL[a.type]}</b><div className="small"><a href={`/map?site=${a.site_id}`}>{a.sites?.address}</a></div>
                {a.type !== "admin_note" && <div className="small" style={{ marginTop: 3 }}><KnockBadge m={a.distance_m} acc={a.gps_accuracy} refTo={a.distance_ref} s={knock} explain /></div>}{a.note && <div className="small muted">{a.note}</div>}</td></tr>))}
          </tbody></table>
        </div>
        <div className="grid" style={{ alignContent: "start" }}>
          <div className="card">
            <div className="pad"><h2>Leads</h2></div>
            <table className="data"><tbody>
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {((leads ?? []) as any[]).map((l) => <tr key={l.id}><td><b>{l.name}</b> {l.phone}<div className="small muted">{l.sites?.address} · {SOURCE_LABEL[l.source]}</div></td><td>{LEAD_STATUS_LABEL[l.status]}</td></tr>)}
            </tbody></table>
          </div>
          <div className="card">
            <div className="pad"><h2>Deals</h2></div>
            <table className="data"><tbody>
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {((deals ?? []) as any[]).map((d) => <tr key={d.id}><td><a href={`/deals/${d.id}`}>{d.sites?.address}</a></td><td>{DEAL_STAGE_LABEL[d.stage]}</td><td className="num">{nzd(d.closer_commission)} {d.commission_paid ? "paid" : "owed"}</td></tr>)}
            </tbody></table>
          </div>
        </div>
      </div>
    </main>
  );
}
