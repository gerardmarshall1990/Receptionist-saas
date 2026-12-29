"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
import { allInCost, costBreakdown, flatRent, monthly, nzd, paidDownAt, productLabel, runningCosts, weeklyRepayment } from "@/lib/finance";
import type { Settings } from "@/lib/types";
import BonusTiersEditor from "@/components/commissions/BonusTiersEditor";
import { cleanTiers } from "@/lib/commissions";

const FIELDS: { k: keyof Settings; label: string; hint?: string; type?: string; step?: string; optional?: boolean; group?: string; rows?: number }[] = [
  { k: "rate", label: "Interest rate (% a year)", step: "0.01" },
  { k: "term_years", label: "Loan term (years)" },
  { k: "gfa_3bed", label: "3-bed gross floor area (m², outside the walls)" },
  { k: "gfa_2bed", label: "2-bed gross floor area (m², outside the walls)" },
  { k: "price_3bed", label: "Supplier price · 3-bed ($)" },
  { k: "site_costs_3bed", label: "Site costs · 3-bed ($)", hint: "Foundations, services, consent-exempt works" },
  { k: "price_2bed", label: "Supplier price · 2-bed ($)" },
  { k: "site_costs_2bed", label: "Site costs · 2-bed ($)" },
  { k: "crane_cost", label: "Crane cost ($)", hint: "Added where the access is too narrow for a truck" },
  { k: "dc_per_hue_normal", label: "Council DC per HUE · normal areas ($)", group: "Council development contribution = DC per HUE × HUE factor", hint: "Contributions Policy 2025" },
  { k: "dc_per_hue_ipa", label: "Council DC per HUE · Investment Priority Areas ($)" },
  { k: "small_unit_max_m2", label: "Small unit up to (m²)", hint: "At or under this floor area: small HUE factor and small Watercare charge" },
  { k: "hue_factor_small", label: "HUE factor · small unit", step: "0.01" },
  { k: "hue_factor_large", label: "HUE factor · larger unit", step: "0.01" },
  { k: "igc_small", label: "Watercare IGC · small unit ($)", step: "0.01", group: "Watercare Infrastructure Growth Charge", hint: "2026/27 metropolitan water + wastewater: two-thirds of the larger-unit charge" },
  { k: "igc_large", label: "Watercare IGC · larger unit ($)", step: "0.01" },
  { k: "igc_single_service_share", label: "Share paid by water-only or wastewater-only sites", step: "0.01", hint: "0.5 = half the charge" },
  { k: "pim_fee", label: "PIM fee ($)", group: "Council", hint: "Project information memorandum, included in the all-in cost" },
  { k: "rent_factor_pct", label: "Granny flat rent factor (% of the local house median)", step: "1", group: "Rent and typical running costs", hint: "100% = the SA2 bond median for houses with the same bedrooms" },
  { k: "run_rates_week", label: "Extra rates ($ a week)", step: "0.01" },
  { k: "run_insurance_week", label: "Insurance ($ a week)", step: "0.01" },
  { k: "run_maintenance_week", label: "Maintenance ($ a week)", step: "0.01" },
  { k: "letting_fee_pct", label: "Letting fee counted in running costs (% of rent; 0 = self-managed)", step: "0.1" },
  { k: "pm_letting_fee_pct", label: "Property manager fee for the \"Using a property manager?\" line (% of rent, incl. GST)", step: "0.1" },
  { k: "vacancy_weeks", label: "Vacancy (weeks a year without rent)", step: "0.5" },
  { k: "score_w_net", label: "Weight · left after running costs", group: "Deal score (0-100): weights and ranges", hint: "Weights are relative: each part counts weight / total of weights" },
  { k: "score_w_crane", label: "Weight · no crane needed" },
  { k: "score_w_ipa", label: "Weight · outside a priority area (lower council cost)" },
  { k: "score_w_size", label: "Weight · site size" },
  { k: "score_w_rent", label: "Weight · rent confidence (bonds behind the median)" },
  { k: "score_net_lo", label: "Left after running costs scoring 0 ($/wk)" },
  { k: "score_net_hi", label: "Left after running costs scoring full marks ($/wk)" },
  { k: "score_size_lo", label: "Site size scoring 0 (m²)" },
  { k: "score_size_hi", label: "Site size scoring full marks (m²)" },
  { k: "score_bonds_full", label: "Bonds for full rent confidence" },
  { k: "our_fee", label: "Default fee per deal ($)" },
  { k: "company_legal_name", label: "Company legal name", type: "text", group: "Company details", hint: "Shown in offer, mailer, QR page and route sheet footers and in the customer agreement. Leave a field blank to hide it everywhere." },
  { k: "company_number", label: "Company number (Companies Office)", type: "text" },
  { k: "nzbn", label: "NZBN", type: "text" },
  { k: "gst_number", label: "GST number", type: "text" },
  { k: "contact_email", label: "Contact email", type: "text" },
  { k: "contact_phone", label: "Contact phone", type: "text" },
  { k: "website", label: "Website", type: "text" },
  { k: "postal_address", label: "Postal address", type: "text" },
  { k: "overdue_hours", label: "Lead overdue after (hours)" },
  { k: "closer_route_size", label: "Default route size (stops a day)", group: "Closer routes", hint: "Each closer's Today's route: yesterday's unvisited stops first, then due re-knocks, then new sites, up to this size. Set a size or Auto per closer on the Team page." },
  { k: "reknock_no_answer_days", label: "No answer: re-knock after (days)" },
  { k: "reknock_no_answer_max", label: "No answer: most knocks in total (first knock included)" },
  { k: "reknock_not_now_months", label: "Not now: re-knock after (months)" },
  { k: "reknock_renting_days", label: "Renting · landlord pack: re-knock after (days)", hint: "Not interested and No hawkers are never re-knocked." },
  { k: "route_auto_days", label: "Auto size: average over the last (working days)", hint: "Auto = average doors completed a day over the closer's last working days (days with at least one door outcome) + the uplift, kept between the minimum and maximum." },
  { k: "route_auto_uplift_pct", label: "Auto size: uplift (%)", step: "1" },
  { k: "route_auto_min", label: "Auto size: minimum (stops)" },
  { k: "route_auto_max", label: "Auto size: maximum (stops)" },
  { k: "perf_flag_pct", label: "Flag a closer under this route completion (%)", group: "Performance (dashboard)", step: "1" },
  { k: "perf_flag_days", label: "...for this many route days running" },
  { k: "knock_amber_m", label: "Amber when the closer is over this far from the house (m)", group: "Knock checks", step: "1", hint: "Distance from the closer's phone to the house outline (or the site point when a site has none) when they save an outcome. Shown on the map, the list, site activity, trails and the dashboard." },
  { k: "knock_red_m", label: "Red when over this far (m)", step: "1", hint: "Must be more than the amber distance." },
  { k: "knock_max_accuracy_m", label: "Amber when GPS accuracy is worse than (m)", step: "1", hint: "Changing these re-checks every knock, past ones included: the distance and accuracy are stored, the flag is worked out from these lines." },
  // messages (migration 22, lib/messages.ts): blank template = that message is off
  { k: "tpl_lead_alert_sms", label: "New lead · text to the closer", type: "text", rows: 3, group: "Messages", hint: "Placeholders: {name} {address} {phone} {email} {best_time} {source} {link}. Sent within a minute of a lead being created (QR page, door, admin) to its closer, or to every admin when it has no closer. Leave a template blank to switch that message off. Nothing is sent until MESSAGES_LIVE=1 and the provider keys are set in Vercel: until then every message is saved as a preview in the Messages log below." },
  { k: "tpl_lead_alert_email_subject", label: "New lead · email subject", type: "text" },
  { k: "tpl_lead_alert_email", label: "New lead · email to the closer", type: "text", rows: 6 },
  { k: "alphacall_webhook_url", label: "AlphaCall webhook URL (QR leads)", type: "text", hint: "https://… Blank = off. Each QR lead is POSTed straight away as JSON {lead_id, name, phone, address, best_time, source, created_at, link}. An optional header secret goes in the Vercel variable ALPHACALL_WEBHOOK_SECRET (sent as x-webhook-secret)." },
  { k: "tpl_visit_confirm_sms", label: "Visit booked · text to the homeowner", type: "text", rows: 3, hint: "Placeholders: {name} {address} {date} {time} {closer_first} {closer_mobile} {company} {sender}. Homeowners only get a text if they gave a mobile number, and an email if they gave an email address. {sender} (company name and contact from Company details) is added at the end if a template leaves it out." },
  { k: "tpl_visit_confirm_email_subject", label: "Visit booked · email subject", type: "text" },
  { k: "tpl_visit_confirm_email", label: "Visit booked · email to the homeowner", type: "text", rows: 7 },
  { k: "visit_reminder_hours", label: "Visit reminder: hours before the visit" },
  { k: "tpl_visit_reminder_sms", label: "Visit reminder · text", type: "text", rows: 3 },
  { k: "tpl_visit_reminder_email_subject", label: "Visit reminder · email subject", type: "text" },
  { k: "tpl_visit_reminder_email", label: "Visit reminder · email", type: "text", rows: 6 },
  { k: "tpl_offer_sms", label: "Send my offer · text", type: "text", rows: 3, hint: "Placeholders: {name} {address} {qr_link} {offer_link} {link_days} {closer_first} {closer_mobile} {company} {sender}. Only sent when the closer ticks \"Homeowner agreed to receive this\"." },
  { k: "tpl_offer_email_subject", label: "Send my offer · email subject", type: "text" },
  { k: "tpl_offer_email", label: "Send my offer · email", type: "text", rows: 7 },
  { k: "offer_link_days", label: "Offer PDF link works for (days)" },
  { k: "cooling_off_working_days", label: "Cooling-off after signing (NZ working days)", group: "Cooling-off", hint: "Counted from the day after signing; weekends and Auckland public holidays don't count. Until it ends a signed deal can have its site check or be cancelled, but not move on to finance." },
  // pipeline (migrations 24 and 25): stuck-deal alert lines and the lender pack email (lenders list: Settings page, below)
  { k: "deal_alert_site_check_days", label: "Site check: alert after (days)", group: "Deal alerts", hint: "A deal in a stage this many days or more shows red on the Pipeline board, and every active admin gets an email and a notification, once each time it enters the stage. Signed, Funded, Delivered and Cancelled have no alert line." },
  { k: "deal_alert_finance_days", label: "Finance submitted: alert after (days)" },
  { k: "deal_alert_approved_days", label: "Approved (waiting to fund): alert after (days)" },
  { k: "tpl_lender_pack_email_subject", label: "Lender pack · email subject", type: "text", group: "Lenders", hint: "Placeholders: {lender} {lender_contact} {customer} {address} {product} {supplier} {company} {sender}. Filled in when you press Email to lender on a deal, where you can still edit it before sending. The lenders themselves are listed below the settings." },
  { k: "tpl_lender_pack_email", label: "Lender pack · email", type: "text", rows: 8 },
  // commission ledger and forecast (migration 26, lib/commissions.ts, lib/forecast.ts): blank = not set, never assumed
  { k: "default_commission", label: "Default commission per funded deal ($)", optional: true, group: "Commission and fees", hint: "Used when a closer has no commission on the Team page ($0 counts as none). Blank = not set: the closer's ledger row waits for you to set the amount." },
  { k: "commission_bonus_tiers", label: "Bonus tiers" },
  { k: "supplier_fee_default", label: "Supplier fee default per funded deal ($)", optional: true, hint: "What a supplier pays us when a deal funds, unless the deal has its own. Blank = not set." },
  { k: "lender_fee_default", label: "Lender referral fee default per funded deal ($)", optional: true, hint: "Used when neither the deal nor its lender has a referral fee. Blank = not set." },
  { k: "stage_prob_signed", label: "Chance a Signed deal funds (%)", optional: true, step: "1", group: "Forecast", hint: "Forecast weights each open deal's fees by its stage's chance. Blank = that stage is shown unweighted only." },
  { k: "stage_prob_site_check", label: "Chance a Site check deal funds (%)", optional: true, step: "1" },
  { k: "stage_prob_finance_submitted", label: "Chance a Finance submitted deal funds (%)", optional: true, step: "1" },
  { k: "stage_prob_approved", label: "Chance an Approved deal funds (%)", optional: true, step: "1" },
  { k: "stage_prob_funded", label: "Chance a Funded deal's fees arrive (%)", optional: true, step: "1", hint: "Also used for Delivered deals with fees still to come." },
];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default function SettingsForm({ initial }: { initial: Settings }) {
  const sb = supabaseBrowser();
  const router = useRouter();
  const [s, setS] = useState(initial);
  const [msg, setMsg] = useState("");
  const preview = useMemo(() => (["3bed", "2bed"] as const).map((p) => {
    const P = allInCost(p, false, s);
    return { p, P, pmt: weeklyRepayment(P, Number(s.rate), Number(s.term_years)), p10: paidDownAt(P, Number(s.rate), Number(s.term_years), 10) };
  }), [s]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const patch: Record<string, unknown> = Object.fromEntries(FIELDS.map(({ k, type, optional }) => [k, k === "commission_bonus_tiers" ? cleanTiers(s[k]) : type === "text" ? String(s[k] ?? "") : optional && (s[k] == null || String(s[k]).trim() === "") ? null : Number(s[k])]));
    patch.briefing_enabled = s.briefing_enabled !== false;
    patch.briefing_time = s.briefing_time ?? "07:00";
    patch.briefing_days = [...(s.briefing_days ?? [1, 2, 3, 4, 5])].map(Number).sort();
    const { error } = await sb.from("settings").update(patch).eq("id", 1);
    if (error) return setMsg(error.message);
    setMsg("Saved. Every page now uses these numbers."); router.refresh();
  }

  return (
    <main className="main" style={{ maxWidth: 900 }}>
      <div className="pagehead"><div><div className="eyebrow">Every price, rate and size the app uses</div><h1>Settings</h1></div></div>
      <form onSubmit={save} className="grid" style={{ gridTemplateColumns: "1fr 1fr", alignItems: "start" }}>
        <div className="card pad grid">
          {FIELDS.map(({ k, label, hint, type, step, group, rows }) => k === "commission_bonus_tiers"
            ? <BonusTiersEditor key={k} value={s[k]} rate={s.default_commission == null || String(s.default_commission) === "" ? null : Number(s.default_commission)} onChange={(v) => setS({ ...s, [k]: v })} /> : (
            <label key={k} className="field" id={group ? group.toLowerCase().replace(/[^a-z]+/g, "-") : undefined}>{group && <b style={{ display: "block", marginTop: 8, color: "var(--green)" }}>{group}</b>}{label}
              {rows ? <textarea rows={rows} value={String(s[k] ?? "")} onChange={(e) => setS({ ...s, [k]: e.target.value })} style={{ resize: "vertical", fontFamily: "inherit" }} />
                : <input type={type ?? "number"} step={step ?? "any"} value={String(s[k] ?? "")} onChange={(e) => setS({ ...s, [k]: e.target.value })} />}
              {hint && <span className="muted" style={{ fontWeight: 400 }}>{hint}</span>}
            </label>))}
          <div className="field">
            <b style={{ display: "block", marginTop: 8, color: "var(--green)" }}>Morning briefings</b>
            <label className="row" style={{ gap: 8, fontWeight: 600 }}>
              <input type="checkbox" checked={s.briefing_enabled !== false} onChange={(e) => setS({ ...s, briefing_enabled: e.target.checked })} />
              Email closers their day and admins yesterday&apos;s summary
            </label>
          </div>
          <label className="field">Send at (NZ time)
            <input type="time" value={s.briefing_time ?? "07:00"} onChange={(e) => setS({ ...s, briefing_time: e.target.value })} />
            <span className="muted" style={{ fontWeight: 400 }}>Checked every 15 minutes, so emails go within 15 minutes of this time.</span>
          </label>
          <div className="field">Working days (briefings and the morning routes)
            <div className="row" style={{ gap: 6, flexWrap: "wrap", marginTop: 4 }}>
              {DAYS.map((d, i) => {
                const on = (s.briefing_days ?? [1, 2, 3, 4, 5]).map(Number).includes(i + 1);
                return <button type="button" key={d} className={`pill ${on ? "on" : ""}`} aria-pressed={on} style={{ height: 34 }}
                  onClick={() => { const cur = (s.briefing_days ?? [1, 2, 3, 4, 5]).map(Number); setS({ ...s, briefing_days: on ? cur.filter((x) => x !== i + 1) : [...cur, i + 1] }); }}>{d}</button>;
              })}
            </div>
          </div>
          <button className="btn primary">Save settings</button>{" "}
          <a className="btn" href="/api/agreement" target="_blank" rel="noreferrer">Customer agreement (PDF)</a>
          {msg && <p className={msg.startsWith("Saved") ? "muted" : "err"}>{msg}</p>}
        </div>
        <div className="card pad">
          <h3 style={{ marginBottom: 8 }}>Preview (no crane)</h3>
          <table className="data">
            <thead><tr><th></th><th>All-in (normal area)</th><th>Weekly repayment</th><th>Paid down at 10 yrs</th></tr></thead>
            <tbody>{preview.map((r) => <tr key={r.p}><td><b>{productLabel(r.p, s)}</b></td><td className="num">{nzd(r.P)}</td><td className="num">{nzd(r.pmt, 2)}</td><td className="num">{nzd(r.p10)}</td></tr>)}</tbody>
          </table>
          <p className="small muted">All-in cost = supplier price + site costs (+ crane where needed) + PIM fee + council development contribution
            (DC per HUE for the site&apos;s area × HUE factor) + Watercare Infrastructure Growth Charge (× the single-service share for water-only or wastewater-only sites).</p>
          <table className="data">
            <thead><tr><th></th><th>Council DC normal</th><th>Council DC priority area</th><th>Watercare IGC</th></tr></thead>
            <tbody>{(["3bed", "2bed"] as const).map((p) => { const a = costBreakdown(p, false, s, false), b = costBreakdown(p, false, s, true); return (
              <tr key={p}><td><b>{productLabel(p, s)}</b><div className="small muted">{a.small ? "small unit" : "larger unit"}, HUE {a.hueFactor}</div></td>
                <td className="num">{nzd(a.dc)}</td><td className="num">{nzd(b.dc)}</td><td className="num">{nzd(a.igc)}</td></tr>); })}</tbody>
          </table>
          <h3 style={{ margin: "14px 0 8px" }}>Typical running costs at a $600/wk rent</h3>
          {(() => { const r = runningCosts(flatRent(600, s) ?? 0, s); return (
            <table className="data"><tbody>
              <tr><td>Extra rates</td><td className="num">{nzd(r.rates)}/wk</td></tr>
              <tr><td>Insurance</td><td className="num">{nzd(r.insurance)}/wk</td></tr>
              <tr><td>Maintenance</td><td className="num">{nzd(r.maintenance)}/wk</td></tr>
              <tr><td>Letting fee</td><td className="num">{nzd(r.letting)}/wk</td></tr>
              <tr><td>Vacancy</td><td className="num">{nzd(r.vacancy)}/wk</td></tr>
              <tr><td><b>Total</b></td><td className="num"><b>{nzd(r.total)}/wk</b> · {nzd(monthly(r.total))}/month</td></tr>
            </tbody></table>); })()}
        </div>
      </form>
    </main>
  );
}
