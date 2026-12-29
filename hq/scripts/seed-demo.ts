/**
 * Demo campaign:  npm run seed:demo            (add)
 *                 npm run seed:demo -- --remove (take it out again)
 * Creates 3 demo closers (demo.closer1..3@example.com, no real inbox), a "DEMO Henderson" campaign, splits Henderson's
 * Tier 1 sites into 3 territories, and writes a week of door activity, leads, visits and deals.
 * Note: activities are append-only by design, so --remove cannot delete them. It resets the demo sites, deletes the
 * demo leads/visits/deals/territories/campaign and deactivates the demo closers; their activities stay, marked "[demo]".
 */
import { serviceClient } from "./_env";
import { splitTerritories } from "../lib/territory";
import { nearestNeighbourRoute } from "../lib/route";

const CAMPAIGN = "DEMO Henderson";
const CLOSERS = [
  { email: "demo.closer1@example.com", name: "Demo Closer Aroha", phone: "021 000 0001" },
  { email: "demo.closer2@example.com", name: "Demo Closer Ben", phone: "021 000 0002" },
  { email: "demo.closer3@example.com", name: "Demo Closer Mere", phone: "021 000 0003" },
];
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = <T,>(xs: [T, number][]): T => { let r = rnd() * xs.reduce((a, [, w]) => a + w, 0); for (const [x, w] of xs) { if ((r -= w) <= 0) return x; } return xs[0][0]; };
const NAMES = ["Sam", "Priya", "Tom", "Leilani", "Hemi", "Grace", "Wei", "Olivia", "Rawiri", "Jack", "Fatima", "Noah"];

async function main() {
  const sb = serviceClient();
  const remove = process.argv.includes("--remove");
  const { data: camp } = await sb.from("campaigns").select("id").eq("name", CAMPAIGN).maybeSingle();

  if (remove) {
    if (!camp) return console.log("No demo campaign found.");
    const { data: terrs } = await sb.from("territories").select("id").eq("campaign_id", camp.id);
    const tids = (terrs ?? []).map((t) => t.id);
    const { data: sites } = await sb.from("sites").select("site_id").in("territory_id", tids.length ? tids : ["00000000-0000-0000-0000-000000000000"]);
    const sids = (sites ?? []).map((s) => s.site_id);
    const { data: leads } = await sb.from("leads").select("id").in("site_id", sids.length ? sids : ["-"]).like("notes", "[demo]%");
    const lids = (leads ?? []).map((l) => l.id);
    await sb.from("deals").delete().like("notes", "[demo]%");
    if (lids.length) { await sb.from("visits").delete().in("lead_id", lids); await sb.from("leads").delete().in("id", lids); }
    for (let i = 0; i < sids.length; i += 500)
      await sb.from("sites").update({ status: "new", last_activity_at: null, has_lead: false, do_not_knock: false, territory_id: null, assigned_closer: null }).in("site_id", sids.slice(i, i + 500));
    await sb.from("territories").delete().eq("campaign_id", camp.id);
    await sb.from("campaigns").delete().eq("id", camp.id);
    await sb.from("profiles").update({ active: false }).in("email", CLOSERS.map((c) => c.email));
    return console.log(`Removed the demo campaign (${sids.length} sites reset). Demo activities remain, marked [demo], because activities are append-only.`);
  }
  if (camp) return console.log("Demo already seeded. Run with --remove first to re-seed.");

  // closers
  const ids: string[] = [];
  const { data: existing } = await sb.from("profiles").select("id,email").in("email", CLOSERS.map((c) => c.email));
  for (const c of CLOSERS) {
    let id = existing?.find((e) => e.email === c.email)?.id;
    if (!id) {
      const { data, error } = await sb.auth.admin.createUser({ email: c.email, email_confirm: true, user_metadata: { name: c.name } });
      if (error) throw new Error(`create ${c.email}: ${error.message}`);
      id = data.user.id;
    }
    await sb.from("profiles").update({ name: c.name, phone: c.phone, email: c.email, role: "closer", active: true, commission_per_sale: 3000 }).eq("id", id);
    ids.push(id);
  }
  // campaign + territories
  const today = new Date();
  const start = new Date(today.getTime() - 7 * 86400000).toISOString().slice(0, 10);
  const end = new Date(today.getTime() + 49 * 86400000).toISOString().slice(0, 10);
  const { data: c, error: ce } = await sb.from("campaigns").insert({ name: CAMPAIGN, tier: "tier1", area: "Henderson", start_date: start, end_date: end, target_sales: 6 }).select("id").single();
  if (ce) throw new Error(ce.message);
  const { data: hs } = await sb.from("sites").select("site_id,lat,lon").eq("area", "Henderson").eq("tier", "tier1").limit(5000);
  if (!hs?.length) throw new Error("No Henderson Tier 1 sites: run npm run import:sites first.");
  const parts = splitTerritories(hs.map((s) => ({ id: s.site_id, lat: s.lat, lng: s.lon })), 3, "DEMO Henderson");
  const byId = new Map(hs.map((s) => [s.site_id, s]));
  const plan: { closer: string; sites: string[] }[] = [];
  for (const [i, t] of parts.entries()) {
    const { data: tr, error } = await sb.from("territories").insert({ name: t.name, colour: t.colour, polygon: t.polygon, closer_id: ids[i], campaign_id: c.id }).select("id").single();
    if (error) throw new Error(error.message);
    for (let j = 0; j < t.site_ids.length; j += 500) await sb.from("sites").update({ territory_id: tr.id }).in("site_id", t.site_ids.slice(j, j + 500));
    plan.push({ closer: ids[i], sites: t.site_ids });
  }
  // a week of doors: flyers first, then knocks in walking order
  let acts = 0, leadsN = 0, visitsN = 0, dealsN = 0;
  for (const [ci, p] of plan.entries()) {
    const pts = p.sites.map((id) => ({ site_id: id, lat: byId.get(id)!.lat, lon: byId.get(id)!.lon }));
    const route = nearestNeighbourRoute(pts, null, Math.min(pts.length, 150));
    const rows: Record<string, unknown>[] = [];
    route.forEach((s, k) => {
      const day = 6 - Math.floor(k / 25);
      const t0 = new Date(today); t0.setDate(t0.getDate() - Math.max(day, 0)); t0.setHours(9 + Math.floor((k % 25) / 4), (k * 7) % 60, 0, 0);
      const gps = { lat: s.lat + (rnd() - 0.5) * 0.0002, lng: s.lon + (rnd() - 0.5) * 0.0002, gps_accuracy: 5 + Math.round(rnd() * 20) };
      rows.push({ site_id: s.site_id, closer_id: p.closer, type: "flyer_delivered", note: "[demo]", created_at: new Date(t0.getTime() - 3 * 86400000).toISOString(), ...gps });
      if (k >= 110) return; // the rest are flyered only
      const type = pick<string>([["no_answer", 30], ["knocked", 20], ["not_interested", 25], ["renting_landlord_pack", 8], ["no_hawkers", 4], ["lead", 8], ["visit_booked", 4], ["signed", 1]]);
      rows.push({ site_id: s.site_id, closer_id: p.closer, type, note: `[demo] ${type === "not_interested" ? "Happy with the backyard as is" : type === "lead" ? "Keen, wants to talk to partner" : type === "visit_booked" ? "Booked a visit" : ""}`.trim(), created_at: t0.toISOString(), recorded_at: t0.toISOString(), ...gps });
    });
    rows.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    for (let j = 0; j < rows.length; j += 500) { const { error } = await sb.from("activities").insert(rows.slice(j, j + 500)); if (error) throw new Error(error.message); }
    acts += rows.length;
    // leads, visits, deals for the hot doors
    for (const r of rows.filter((x) => ["lead", "visit_booked", "signed"].includes(String(x.type)))) {
      const name = `${NAMES[Math.floor(rnd() * NAMES.length)]} (demo)`;
      const created = String(r.created_at);
      const { data: lead, error } = await sb.from("leads").insert({ site_id: r.site_id, source: "door", name, phone: `021 555 0${100 + leadsN}`, best_time: "Weekday evenings", assigned_closer: p.closer, status: r.type === "signed" ? "won" : r.type === "visit_booked" ? "visit_booked" : "contacted", created_at: created, first_contact_at: created, notes: "[demo]" }).select("id").single();
      if (error) throw new Error(error.message);
      leadsN++;
      if (r.type !== "lead") {
        await sb.from("visits").insert({ lead_id: lead.id, closer_id: p.closer, scheduled_at: new Date(Date.parse(created) + 2 * 86400000).toISOString(), outcome: r.type === "signed" ? "Signed" : null, notes: "[demo]" });
        visitsN++;
      }
      if (r.type === "signed") {
        await sb.from("deals").insert({ site_id: r.site_id, lead_id: lead.id, closer_id: p.closer, product: dealsN % 2 ? "2bed" : "3bed", stage: (["signed", "finance_submitted", "approved"] as const)[dealsN % 3], supplier: "Demo supplier", lender: "Demo lender", notes: "[demo]" });
        dealsN++;
      }
    }
    // two QR leads per territory, one of them overdue
    for (let q = 0; q < 2; q++) {
      const s = route[120 + q * 5] ?? route[route.length - 1];
      await sb.from("leads").insert({ site_id: s.site_id, source: "qr", name: `${NAMES[(ci * 2 + q) % NAMES.length]} (demo QR)`, phone: `021 555 09${ci}${q}`, best_time: "Weekends", assigned_closer: p.closer, created_at: new Date(Date.now() - (q ? 40 : 3) * 3600000).toISOString(), notes: "[demo]" });
      leadsN++;
    }
  }
  console.log(`Demo seeded: 3 closers, ${parts.length} territories (${parts.map((p) => p.site_ids.length).join(" / ")} sites), ${acts} activities, ${leadsN} leads, ${visitsN} visits, ${dealsN} deals.`);
}
main().catch((e) => { console.error(String(e.message ?? e)); process.exit(1); });
