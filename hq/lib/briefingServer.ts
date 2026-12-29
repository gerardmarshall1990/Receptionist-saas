import "server-only";
/**
 * The morning job: build today's routes for active closers, then email each closer their briefing and each admin
 * yesterday's summary (lib/briefing.ts). Every email is logged in `briefings`; claim_briefing() makes it at most one
 * per recipient per NZ day. Preview mode (lib/briefing.ts briefingMode) stores the emails and sends nothing.
 * Email goes through the Resend REST API (no SDK): POST https://api.resend.com/emails.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseService } from "./supabase/server";
import { getSettings } from "./session";
import { ensureRoute, loadRoute } from "./routeServer";
import { adminEmail, briefingDue, briefingMode, closerEmail, summaryPeriod } from "./briefing";
import { dayRange } from "./calendar";
import { SOURCE_LABEL, type Settings } from "./types";

interface Person { id: string; name: string; email: string | null; role: string; active: boolean; briefing_enabled: boolean | null }
export interface RunResult {
  ran: boolean; reason: string; day: string; mode: string;
  routes: { built: number; failed: string[] };
  emails: { sent: number; preview: number; failed: number; skipped: number };
}

const siteUrl = (origin?: string) => (process.env.NEXT_PUBLIC_SITE_URL || origin || "").replace(/\/$/, "");

/** Run the morning job. `force` (Settings "Generate now") ignores the time and day checks. */
export async function runBriefings(opts: { force?: boolean; now?: Date; origin?: string } = {}): Promise<RunResult> {
  const svc = supabaseService();
  const settings = await getSettings(svc);
  const now = opts.now ?? new Date();
  const due = briefingDue(settings, now);
  const mode = briefingMode(process.env);
  const out: RunResult = { ran: false, reason: due.reason, day: due.day, mode: mode.label, routes: { built: 0, failed: [] }, emails: { sent: 0, preview: 0, failed: 0, skipped: 0 } };
  if (!due.due && !opts.force) return out;
  out.ran = true;
  if (opts.force && !due.due) out.reason = `Run by hand (${due.reason.toLowerCase()})`;
  const day = due.day;

  const ppl = await svc.from("profiles").select("id,name,email,role,active,briefing_enabled").eq("active", true);
  if (ppl.error) throw new Error(ppl.error.message);
  const people = (ppl.data ?? []) as Person[];
  const closers = people.filter((p) => p.role === "closer");
  const admins = people.filter((p) => p.role === "admin");

  // routes first, so the emails match what the closer sees when they open the app
  if (due.workingDay || opts.force) {
    for (const c of closers) {
      try { if (await ensureRoute(svc, c.id, day, settings, { source: "cron" })) out.routes.built++; }
      catch (e) { out.routes.failed.push(`${c.name || c.id}: ${(e as Error).message}`); }
    }
  }
  if (settings.briefing_enabled === false && !opts.force) return { ...out, reason: "Routes built; briefings are off in Settings" };

  const base = siteUrl(opts.origin);
  for (const c of closers.filter((p) => p.briefing_enabled !== false)) {
    await sendOne(svc, out, { day, recipient: c, kind: "closer", live: mode.live, force: !!opts.force },
      () => closerContent(svc, c, day, now, `${base}/closer`));
  }
  if (admins.some((p) => p.briefing_enabled !== false)) {
    const content = await adminContent(svc, settings, day, now, `${base}/dashboard`, people);
    for (const a of admins.filter((p) => p.briefing_enabled !== false))
      await sendOne(svc, out, { day, recipient: a, kind: "admin", live: mode.live, force: !!opts.force }, async () => content);
  }
  return out;
}

async function emailOf(svc: SupabaseClient, p: Person): Promise<string | null> {
  if (p.email?.includes("@")) return p.email;
  const u = await svc.auth.admin.getUserById(p.id).catch(() => null);
  return u?.data?.user?.email ?? null;
}

async function sendOne(svc: SupabaseClient, out: RunResult,
  m: { day: string; recipient: Person; kind: "closer" | "admin"; live: boolean; force: boolean },
  build: () => Promise<{ subject: string; html: string; text: string }>) {
  const claim = await svc.rpc("claim_briefing", { p_day: m.day, p_recipient: m.recipient.id, p_kind: m.kind, p_live: m.live, p_force: m.force });
  if (claim.error) throw new Error(`claim_briefing: ${claim.error.message}`);
  const id = claim.data as string | null;
  if (!id) { out.emails.skipped++; return; }
  const done = (patch: Record<string, unknown>) => svc.from("briefings").update(patch).eq("id", id);
  try {
    const email = await emailOf(svc, m.recipient);
    const c = await build();
    const row = { email, subject: c.subject, html: c.html, body_text: c.text };
    if (!m.live) { await done({ ...row, status: "preview" }); out.emails.preview++; return; }
    if (!email) { await done({ ...row, status: "failed", error: "No email address on file" }); out.emails.failed++; return; }
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json", "idempotency-key": `hq-briefing-${id}` },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [email], subject: c.subject, html: c.html, text: c.text }),
    });
    const j = (await r.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
    if (!r.ok || !j.id) {
      await done({ ...row, status: "failed", error: `Resend ${r.status}: ${j.message ?? j.name ?? "no id returned"}`.slice(0, 500) });
      out.emails.failed++; return;
    }
    await done({ ...row, status: "sent", provider_id: j.id, sent_at: new Date().toISOString() });
    out.emails.sent++;
  } catch (e) {
    await done({ status: "failed", error: (e as Error).message.slice(0, 500) });
    out.emails.failed++;
  }
}

async function closerContent(svc: SupabaseClient, c: Person, day: string, now: Date, link: string) {
  const today = dayRange(day);
  const [route, f, v] = await Promise.all([
    loadRoute(svc, c.id, day),
    svc.from("follow_ups").select("title,due_at,sites(address)").eq("assigned_to", c.id).is("done_at", null)
      .lt("due_at", today.to.toISOString()).order("due_at").limit(50),
    svc.from("visits").select("scheduled_at,leads(sites(address))").eq("closer_id", c.id)
      .gte("scheduled_at", today.from.toISOString()).lt("scheduled_at", today.to.toISOString()).order("scheduled_at"),
  ]);
  if (f.error) throw new Error(f.error.message);
  if (v.error) throw new Error(v.error.message);
  const addr = new Map((route?.sites ?? []).map((s) => [String(s.site_id), String(s.address ?? "")]));
  const first = route?.stops.find((s) => !s.visited_at);
  type F = { title: string; due_at: string; sites: { address: string } | null };
  type V = { scheduled_at: string; leads: { sites: { address: string } | null } | null };
  return closerEmail({
    name: c.name, day, link,
    route: route ? { ...route.counts, first: first ? addr.get(first.site_id) ?? null : null, sizeNote: route.route.size_note } : null,
    followUps: ((f.data ?? []) as unknown as F[]).map((x) => ({ title: x.title, due_at: x.due_at, address: x.sites?.address ?? null, overdue: Date.parse(x.due_at) < now.getTime() })),
    visits: ((v.data ?? []) as unknown as V[]).map((x) => ({ at: x.scheduled_at, address: x.leads?.sites?.address ?? null })),
  });
}

/** Read every row of a query, 1000 at a time. */
async function all<T>(q: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q(from, from + 999);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

async function adminContent(svc: SupabaseClient, settings: Settings, day: string, now: Date, link: string, people: Person[]) {
  const period = summaryPeriod(day, settings);
  const r = dayRange(period.from, period.to);
  const [from, to] = [r.from.toISOString(), r.to.toISOString()];
  const [acts, leads, visits, deals, open, everyone] = await Promise.all([
    all<{ closer_id: string | null }>((a, b) => svc.from("activities").select("closer_id").not("type", "in", "(flyer_delivered,admin_note)")
      .gte("created_at", from).lt("created_at", to).order("id").range(a, b)),
    all<{ assigned_closer: string | null }>((a, b) => svc.from("leads").select("assigned_closer").gte("created_at", from).lt("created_at", to).order("id").range(a, b)),
    all<{ closer_id: string | null }>((a, b) => svc.from("visits").select("closer_id").gte("created_at", from).lt("created_at", to).order("id").range(a, b)),
    all<{ closer_id: string | null }>((a, b) => svc.from("deals").select("closer_id").neq("stage", "cancelled").gte("signed_at", from).lt("signed_at", to).order("id").range(a, b)),
    all<{ source: string; assigned_closer: string | null; created_at: string; assigned_at: string | null; sites: { address: string } | null }>((a, b) =>
      svc.from("leads").select("source,assigned_closer,created_at,assigned_at,sites(address)").eq("status", "new").is("first_contact_at", null).order("created_at").range(a, b)),
    svc.from("profiles").select("id,name,role,active"),
  ]);
  const names = new Map(((everyone.data ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name || "—"]));
  const count = (rows: Record<string, unknown>[], k: string) => {
    const m = new Map<string, number>();
    for (const x of rows) { const id = x[k] as string | null; if (id) m.set(id, (m.get(id) ?? 0) + 1); }
    return m;
  };
  const K = count(acts, "closer_id"), L = count(leads, "assigned_closer"), V = count(visits, "closer_id"), D = count(deals, "closer_id");
  const ids = new Set([...people.filter((p) => p.role === "closer").map((p) => p.id), ...K.keys(), ...L.keys(), ...V.keys(), ...D.keys()]);
  const rows = [...ids].map((id) => ({ name: names.get(id) ?? "—", knocks: K.get(id) ?? 0, leads: L.get(id) ?? 0, visits: V.get(id) ?? 0, signed: D.get(id) ?? 0 }))
    .sort((a, b) => b.signed - a.signed || b.knocks - a.knocks || a.name.localeCompare(b.name));
  const hours = Number(settings.overdue_hours);
  const overdue = open
    .map((o) => ({ ...o, h: (now.getTime() - Date.parse(o.assigned_at ?? o.created_at)) / 3600e3 }))
    .filter((o) => o.h > hours)
    .map((o) => ({ address: o.sites?.address ?? null, source: SOURCE_LABEL[o.source] ?? o.source, closer: o.assigned_closer ? names.get(o.assigned_closer) ?? null : null, hours: Math.floor(o.h) }));
  return adminEmail({ day, link, period, overdueHours: hours, rows, overdue });
}
