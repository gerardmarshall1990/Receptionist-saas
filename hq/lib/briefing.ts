/**
 * Morning briefing emails: when to send, preview or live, and what they say. Pure functions (unit-tested);
 * lib/briefingServer.ts gathers the data, sends through Resend and logs every email in `briefings`.
 *
 * When: every pg_cron tick (15 min) the app checks NZ local time (Pacific/Auckland, DST-safe). It runs once
 * briefing_enabled is on, today is one of briefing_days (ISO 1 = Monday) and the time is at or after briefing_time.
 * Each recipient gets at most one email a day (briefings row per recipient, day and kind).
 * Live only when BRIEFINGS_LIVE=1 and RESEND_API_KEY and EMAIL_FROM are set; otherwise every email is stored as a
 * preview (Settings → Morning briefings shows them) and nothing is sent.
 */
import { addDays, dayLabel } from "./calendar";
import { hhmmMinutes, isoWeekday, nzParts } from "./time";

export interface BriefingSettings { briefing_enabled?: boolean | null; briefing_time?: string | null; briefing_days?: number[] | null }
export const BRIEFING_DEFAULTS = { briefing_time: "07:00", briefing_days: [1, 2, 3, 4, 5] } as const;
export const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const days = (s: BriefingSettings) => (Array.isArray(s.briefing_days) ? s.briefing_days.map(Number) : [...BRIEFING_DEFAULTS.briefing_days]);

/** Is it time for today's briefings? */
export function briefingDue(s: BriefingSettings, now: Date | number = Date.now()): { due: boolean; day: string; workingDay: boolean; reason: string } {
  const p = nzParts(now);
  const at = hhmmMinutes(s.briefing_time) ?? hhmmMinutes(BRIEFING_DEFAULTS.briefing_time)!;
  const workingDay = days(s).includes(p.weekday);
  const base = { day: p.day, workingDay };
  if (s.briefing_enabled === false) return { ...base, due: false, reason: "Morning briefings are off in Settings" };
  if (!workingDay) return { ...base, due: false, reason: `${DAY_NAMES[p.weekday - 1]} isn't a briefing day` };
  if (p.minutes < at) return { ...base, due: false, reason: `Before ${s.briefing_time ?? BRIEFING_DEFAULTS.briefing_time} NZ time (now ${p.hhmm})` };
  return { ...base, due: true, reason: `${DAY_NAMES[p.weekday - 1]} ${p.hhmm} NZ time, at or after ${s.briefing_time ?? BRIEFING_DEFAULTS.briefing_time}` };
}

/** Preview or live, and what's missing for live. Never returns secret values. */
export function briefingMode(env: Record<string, string | undefined>): { live: boolean; missing: string[]; label: string } {
  const missing = ["RESEND_API_KEY", "EMAIL_FROM"].filter((k) => !env[k]?.trim());
  if (env.BRIEFINGS_LIVE !== "1") missing.push("BRIEFINGS_LIVE=1");
  const live = missing.length === 0;
  return { live, missing, label: live ? "Live: emails are sent" : `Preview: nothing is sent (needs ${missing.join(", ")})` };
}

/** The days the admin summary covers: from the previous briefing day up to yesterday (Mon–Fri briefings: Monday's covers Fri–Sun). */
export function summaryPeriod(day: string, s: BriefingSettings): { from: string; to: string; label: string } {
  const set = days(s);
  const to = addDays(day, -1);
  // the previous briefing day's email covered the days before it, so this one starts on that day
  let from = to;
  for (let i = 1; i <= 7; i++) {
    const d = addDays(day, -i);
    from = d;
    if (set.includes(isoWeekday(d))) break;
  }
  const l = (d: string) => dayLabel(d, { weekday: "long", day: "numeric", month: "short" });
  return { from, to, label: from === to ? l(to) : `${l(from)} to ${l(to)}` };
}

// ---- content ------------------------------------------------------------------------------------------------------
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const short = (a?: string | null) => (a ?? "").replace(/,? Auckland \d{4}$/, "");
const C = { green: "#1F4D3A", coral: "#F2694B", coralDark: "#B8432A", ivory: "#F7F4EE", ink: "#14231C", ink2: "#4A5A52", line: "#E2DCD0", soft: "#EEF2EC" };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function shell(title: string, pre: string, body: string, link: string, cta: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title></head>
<body style="margin:0;background:${C.ivory};font-family:'Plus Jakarta Sans',Inter,Arial,sans-serif;color:${C.ink};font-size:14px">
<span style="display:none">${esc(pre)}</span>
<div style="max-width:560px;margin:0 auto;padding:20px 16px">
<div style="background:${C.green};color:${C.ivory};border-radius:14px 14px 0 0;padding:16px 20px;font-weight:800;font-size:15px">Plus One Homes</div>
<div style="background:#fff;border:1px solid ${C.line};border-top:0;border-radius:0 0 14px 14px;padding:20px">
${body}
<p style="margin:22px 0 4px"><a href="${esc(link)}" style="display:inline-block;background:${C.green};color:${C.ivory};text-decoration:none;font-weight:800;padding:12px 18px;border-radius:12px">${esc(cta)}</a></p>
</div>
<p style="color:${C.ink2};font-size:11px;margin:12px 4px">Sent by Plus One HQ. Your admin can switch these emails off on the Team page.</p>
</div></body></html>`;
}
const h1 = (t: string) => `<h1 style="margin:0 0 4px;font-size:22px;color:${C.green}">${esc(t)}</h1>`;
const h2 = (t: string) => `<h2 style="margin:18px 0 8px;font-size:15px;color:${C.ink}">${esc(t)}</h2>`;
const muted = (t: string) => `<p style="margin:0;color:${C.ink2};font-size:13px">${t}</p>`;

export interface CloserBriefing {
  name: string; day: string; link: string;
  route: { stops: number; carried: number; reknocks: number; fresh: number; visited?: number; first: string | null; sizeNote?: string } | null;
  followUps: { title: string; due_at: string; address: string | null; overdue: boolean }[];
  visits: { at: string; address: string | null }[];
}
const nzTime = (t: string) => new Date(t).toLocaleTimeString("en-NZ", { timeZone: "Pacific/Auckland", hour: "numeric", minute: "2-digit" });
const nzWhen = (t: string) => new Date(t).toLocaleString("en-NZ", { timeZone: "Pacific/Auckland", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function closerEmail(b: CloserBriefing): { subject: string; html: string; text: string } {
  const first = b.name.trim().split(/\s+/)[0] || "there";
  const r = b.route;
  const routeLine = !r || r.stops === 0 ? "No stops on today's route." : [
    `${plural(r.stops, "stop")} on today's route`,
    [r.carried ? `${r.carried} carried over` : "", r.reknocks ? plural(r.reknocks, "re-knock") : "", r.fresh ? `${r.fresh} new` : ""].filter(Boolean).join(", "),
  ].filter(Boolean).join(": ");
  const overdue = b.followUps.filter((f) => f.overdue).length;
  const subject = `Today: ${r?.stops ?? 0} stops${b.followUps.length ? `, ${plural(b.followUps.length, "follow-up")}` : ""}${b.visits.length ? `, ${plural(b.visits.length, "visit")}` : ""}`;
  const fu = b.followUps.map((f) => `<li style="margin:0 0 6px"><b>${esc(f.title)}</b><br><span style="color:${f.overdue ? C.coralDark : C.ink2}">${f.overdue ? "Overdue · " : ""}${esc(nzWhen(f.due_at))}${f.address ? ` · ${esc(short(f.address))}` : ""}</span></li>`).join("");
  const vi = b.visits.map((v) => `<li style="margin:0 0 6px"><b>${esc(nzTime(v.at))}</b> · ${esc(short(v.address) || "No address")}</li>`).join("");
  const html = shell(subject, routeLine,
    `${h1(`Kia ora ${first}`)}${muted(esc(dayLabel(b.day, { weekday: "long", day: "numeric", month: "long" })))}
${h2("Today's route")}
<p style="margin:0 0 6px">${esc(routeLine)}.</p>
${r?.first ? `<p style="margin:0">First stop: <b>${esc(short(r.first))}</b></p>` : ""}
${h2(`Follow-ups due${b.followUps.length ? ` · ${b.followUps.length}` : ""}${overdue ? ` (${overdue} overdue)` : ""}`)}
${fu ? `<ul style="margin:0;padding-left:18px">${fu}</ul>` : muted("Nothing due today.")}
${h2(`Visits booked today${b.visits.length ? ` · ${b.visits.length}` : ""}`)}
${vi ? `<ul style="margin:0;padding-left:18px">${vi}</ul>` : muted("No visits booked today.")}`,
    b.link, "Open today's route");
  const text = [
    `Kia ora ${first}`, "", `Today's route: ${routeLine}.`, r?.first ? `First stop: ${short(r.first)}` : "", "",
    `Follow-ups due: ${b.followUps.length}${overdue ? ` (${overdue} overdue)` : ""}`,
    ...b.followUps.map((f) => `- ${f.title} (${f.overdue ? "overdue, " : ""}${nzWhen(f.due_at)}${f.address ? `, ${short(f.address)}` : ""})`), "",
    `Visits booked today: ${b.visits.length}`, ...b.visits.map((v) => `- ${nzTime(v.at)} ${short(v.address) || "No address"}`), "",
    `Open the app: ${b.link}`,
  ].filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n");
  return { subject, html, text };
}

export interface AdminBriefing {
  day: string; link: string; period: { from: string; to: string; label: string }; overdueHours: number;
  rows: { name: string; knocks: number; leads: number; visits: number; signed: number }[];
  overdue: { address: string | null; source: string; closer: string | null; hours: number }[];
}
export function adminEmail(b: AdminBriefing): { subject: string; html: string; text: string } {
  const t = b.rows.reduce((a, r) => ({ knocks: a.knocks + r.knocks, leads: a.leads + r.leads, visits: a.visits + r.visits, signed: a.signed + r.signed }),
    { knocks: 0, leads: 0, visits: 0, signed: 0 });
  const subject = `${b.period.label}: ${t.knocks} knocks, ${plural(t.leads, "lead")}, ${plural(t.visits, "visit")}, ${t.signed} signed${b.overdue.length ? ` · ${b.overdue.length} overdue` : ""}`;
  const td = (v: unknown, b2 = false) => `<td style="padding:6px 8px;border-top:1px solid ${C.line};text-align:${typeof v === "number" ? "right" : "left"}${b2 ? ";font-weight:800" : ""}">${esc(v)}</td>`;
  const th = (v: string, r = true) => `<th style="padding:6px 8px;font-size:12px;color:${C.ink2};text-align:${r ? "right" : "left"}">${v}</th>`;
  const rows = b.rows.map((r) => `<tr>${td(r.name)}${td(r.knocks)}${td(r.leads)}${td(r.visits)}${td(r.signed, true)}</tr>`).join("");
  const od = b.overdue.map((o) => `<li style="margin:0 0 6px"><b>${esc(short(o.address) || "No address")}</b><br><span style="color:${C.ink2}">${esc(o.source)} lead · ${esc(o.closer ?? "unassigned")} · ${o.hours} h waiting</span></li>`).join("");
  const html = shell(subject, `${t.knocks} knocks, ${t.leads} leads, ${t.visits} visits, ${t.signed} signed`,
    `${h1(b.period.from === b.period.to ? "Yesterday at a glance" : "Since the last briefing")}${muted(esc(b.period.label))}
${h2("By closer")}
<table style="border-collapse:collapse;width:100%;font-size:13px"><thead><tr>${th("Closer", false)}${th("Knocks")}${th("Leads")}${th("Visits")}${th("Signed")}</tr></thead>
<tbody>${rows || `<tr><td colspan="5" style="padding:8px;color:${C.ink2}">No closer activity.</td></tr>`}
<tr>${td("Total", true)}${td(t.knocks, true)}${td(t.leads, true)}${td(t.visits, true)}${td(t.signed, true)}</tr></tbody></table>
${muted("Knocks = door outcomes recorded (not flyer drops or notes). Leads = new leads assigned to the closer. Visits = visits booked. Signed = deals signed.")}
${h2(`Overdue leads · ${b.overdue.length}`)}
${od ? `<ul style="margin:0;padding-left:18px">${od}</ul>` : muted(`Nothing overdue (no first contact after ${b.overdueHours} h).`)}`,
    b.link, "Open the dashboard");
  const text = [
    `${b.period.from === b.period.to ? "Yesterday" : "Since the last briefing"}: ${b.period.label}`, "", "Closer: knocks / leads / visits / signed",
    ...b.rows.map((r) => `- ${r.name}: ${r.knocks} / ${r.leads} / ${r.visits} / ${r.signed}`),
    `Total: ${t.knocks} / ${t.leads} / ${t.visits} / ${t.signed}`, "",
    `Overdue leads: ${b.overdue.length}`, ...b.overdue.map((o) => `- ${short(o.address) || "No address"} (${o.source}, ${o.closer ?? "unassigned"}, ${o.hours} h)`), "",
    `Open the dashboard: ${b.link}`,
  ].join("\n");
  return { subject, html, text };
}
