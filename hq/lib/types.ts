import type { FinanceSettings } from "./finance";

export type Role = "admin" | "closer";
export interface Profile {
  id: string; name: string; phone: string | null; email: string | null; role: Role; active: boolean;
  commission_per_sale: number; created_at: string;
  /** route automation (migration 20): fixed route size (null = Settings default), Auto, morning email on/off */
  route_size?: number | null; route_auto?: boolean; briefing_enabled?: boolean;
}
export interface Settings extends FinanceSettings {
  id: 1; our_fee: number;
  gfa_3bed: number; gfa_2bed: number; small_unit_max_m2: number; dc_per_hue_normal: number; dc_per_hue_ipa: number;
  hue_factor_small: number; hue_factor_large: number; igc_small: number; igc_large: number; igc_single_service_share: number; pim_fee: number;
  run_rates_week: number; run_insurance_week: number; run_maintenance_week: number; letting_fee_pct: number; pm_letting_fee_pct: number; vacancy_weeks: number; rent_factor_pct: number;
  score_w_net: number; score_w_crane: number; score_w_ipa: number; score_w_size: number; score_w_rent: number;
  score_net_lo: number; score_net_hi: number; score_size_lo: number; score_size_hi: number; score_bonds_full: number; contact_phone: string; website: string;
  company_legal_name: string; company_number: string; nzbn: string; gst_number: string; contact_email: string; postal_address: string; overdue_hours: number; closer_route_size: number;
  /** route automation (migration 20) */
  reknock_no_answer_days?: number; reknock_no_answer_max?: number; reknock_not_now_months?: number; reknock_renting_days?: number;
  route_auto_days?: number; route_auto_uplift_pct?: number; route_auto_min?: number; route_auto_max?: number;
  perf_flag_pct?: number; perf_flag_days?: number; briefing_enabled?: boolean; briefing_time?: string; briefing_days?: number[];
  /** messages and cooling-off (migration 22): templates tpl_* (lib/messages.ts), reminder lead time, offer link expiry, AlphaCall webhook */
  visit_reminder_hours?: number; offer_link_days?: number; alphacall_webhook_url?: string; cooling_off_working_days?: number;
  tpl_lead_alert_sms?: string; tpl_lead_alert_email_subject?: string; tpl_lead_alert_email?: string;
  tpl_visit_confirm_sms?: string; tpl_visit_confirm_email_subject?: string; tpl_visit_confirm_email?: string;
  tpl_visit_reminder_sms?: string; tpl_visit_reminder_email_subject?: string; tpl_visit_reminder_email?: string;
  tpl_offer_sms?: string; tpl_offer_email_subject?: string; tpl_offer_email?: string;
  /** knock checks (migration 21): amber / red distance lines and the worst acceptable GPS accuracy, metres (lib/knock.ts) */
  knock_amber_m?: number; knock_red_m?: number; knock_max_accuracy_m?: number;
  /** deal flow (migrations 24 and 26): blank = not set. Commission ledger + forecast (lib/commissions.ts, lib/forecast.ts) */
  default_commission?: number | null; supplier_fee_default?: number | null; lender_fee_default?: number | null;
  commission_bonus_tiers?: { min_funded_in_month: number; bonus_per_deal: number }[];
  stage_prob_signed?: number | null; stage_prob_site_check?: number | null; stage_prob_finance_submitted?: number | null;
  stage_prob_approved?: number | null; stage_prob_funded?: number | null;
  /** pipeline (migrations 24 and 25): stuck-deal alert lines (days) and the lender pack email template */
  deal_alert_site_check_days?: number; deal_alert_finance_days?: number; deal_alert_approved_days?: number;
  tpl_lender_pack_email_subject?: string; tpl_lender_pack_email?: string;
  updated_at: string;
}
export interface Campaign { id: string; name: string; tier: string; area: string | null; start_date: string | null; end_date: string | null; target_sales: number }
/** What a campaign was built from (migration 19): the map/list filter, the sort routes follow, the saved view. */
export interface CampaignSource { filter: Record<string, string>; sort: string | null; view_id: string | null; view_name: string | null; overlap: "move" | "skip" | null; created_by: string | null; created_at: string }
export interface Territory { id: string; name: string; polygon: GeoJSONPolygon | null; closer_id: string | null; campaign_id: string | null; colour: string }
export interface GeoJSONPolygon { type: "Polygon"; coordinates: [number, number][][] }

export const ACTIVITY_TYPES = [
  "flyer_delivered", "knocked", "no_answer", "not_interested", "not_now", "renting_landlord_pack", "no_hawkers",
  "lead", "visit_booked", "signed", "admin_note",
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];
export const ACTIVITY_LABEL: Record<ActivityType | "override", string> = {
  flyer_delivered: "Flyer delivered", knocked: "Knocked · spoke", no_answer: "No answer", not_interested: "Not interested", not_now: "Not now",
  renting_landlord_pack: "Renting · landlord pack", no_hawkers: "No hawkers", lead: "Lead", visit_booked: "Visit booked",
  signed: "Signed", admin_note: "Admin note", override: "Override",
};
export const SITE_STATUSES = ["new", ...ACTIVITY_TYPES.filter((t) => t !== "admin_note")] as const;
export const STATUS_LABEL: Record<string, string> = { new: "Not yet visited", ...ACTIVITY_LABEL };

export const LEAD_SOURCES = ["qr", "door", "ad", "referral", "property_manager"] as const;
export const SOURCE_LABEL: Record<string, string> = { qr: "QR code", door: "Door", ad: "Ad", referral: "Referral", property_manager: "Property manager" };
export const LEAD_STATUSES = ["new", "contacted", "visit_booked", "won", "lost"] as const;
export const LEAD_STATUS_LABEL: Record<string, string> = { new: "New", contacted: "Contacted", visit_booked: "Visit booked", won: "Won", lost: "Lost" };
export const DEAL_STAGES = ["signed", "site_check", "finance_submitted", "approved", "funded", "delivered", "cancelled"] as const;
export const DEAL_STAGE_LABEL: Record<string, string> = { signed: "Signed", site_check: "Site check", finance_submitted: "Finance submitted", approved: "Approved", funded: "Funded", delivered: "Delivered", cancelled: "Cancelled" };

export const AREAS = ["Henderson", "West Auckland", "North Shore", "Central", "East", "South"] as const;

/** Columns a site row carries (subset used in the UI). */
export interface SiteRow {
  site_id: string; address: string; suburb: string; area: string; tier: string; site_m2: number; zone: string;
  title_type: string; legal_description: string; sa2: string; lat: number; lon: number;
  fits_3bed: boolean; fits_2bed: boolean; crane_needed_3bed: boolean | null; crane_needed_2bed: boolean | null;
  footprint_3bed: string | null; footprint_2bed: string | null; access_m_3bed: number | null; access_m_2bed: number | null;
  rent_3bed_median: number | null; rent_2bed_median: number | null; rent_3bed_source: string | null; rent_2bed_source: string | null;
  bonds_3bed: number | null; bonds_2bed: number | null; outline_classes: string | null;
  ipa: boolean | null; ipa_area: string | null; ipa_source: string | null; watercare_services: "both" | "water" | "wastewater"; tags: string[];
  territory_id: string | null; status: string; assigned_closer: string | null; last_activity_at: string | null;
  do_not_knock: boolean; has_lead: boolean; geomaps: string | null; satellite: string | null;
  t2_reason?: string | null; t2_fail_count?: number | null; last_door_at?: string | null;
}
