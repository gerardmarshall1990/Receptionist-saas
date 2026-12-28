/**
 * Deal score, 0-100, from the site's best option. Weights and ranges come from Settings (score_*).
 *   net   : left after running costs per week, linear from score_net_lo (0) to score_net_hi (1)
 *   crane : 1 when the best option needs no crane
 *   ipa   : 1 outside an Investment Priority Area (lower council contribution)
 *   size  : site m², linear from score_size_lo (0) to score_size_hi (1)
 *   rent  : rent confidence = bonds behind the median / score_bonds_full, capped at 1
 * score = 100 x sum(weight x part) / sum(weights). No best option (nothing fits or no rent) = 0.
 */
import { siteNumbers, type FinanceSettings, type Product, type SiteFinanceInput, type SiteNumbers } from "./finance";

export interface ScoreSettings {
  score_w_net?: number | null; score_w_crane?: number | null; score_w_ipa?: number | null;
  score_w_size?: number | null; score_w_rent?: number | null;
  score_net_lo?: number | null; score_net_hi?: number | null;
  score_size_lo?: number | null; score_size_hi?: number | null; score_bonds_full?: number | null;
}
export const SCORE_DEFAULTS: Required<{ [K in keyof ScoreSettings]: number }> = {
  score_w_net: 50, score_w_crane: 10, score_w_ipa: 10, score_w_size: 10, score_w_rent: 20,
  score_net_lo: 0, score_net_hi: 250, score_size_lo: 450, score_size_hi: 1200, score_bonds_full: 100,
};
export interface ScoreInput extends SiteFinanceInput {
  site_m2?: number | null;
  bonds_3bed?: number | null;
  bonds_2bed?: number | null;
}
export interface DealScore { score: number; best: Product | null; parts: { net: number; crane: number; ipa: number; size: number; rent: number } }

const v = (s: ScoreSettings, k: keyof ScoreSettings) => { const x = s[k]; return x == null || Number.isNaN(Number(x)) ? SCORE_DEFAULTS[k] : Number(x); };
const lerp01 = (x: number, lo: number, hi: number) => (hi <= lo ? (x >= hi ? 1 : 0) : Math.min(1, Math.max(0, (x - lo) / (hi - lo))));

export function dealScore(site: ScoreInput, s: FinanceSettings & ScoreSettings, numbers?: SiteNumbers): DealScore {
  const n = numbers ?? siteNumbers(site, s);
  const best = n.best;
  const zero = { net: 0, crane: 0, ipa: 0, size: 0, rent: 0 };
  if (!best || n[best].net == null) return { score: 0, best, parts: zero };
  const p = n[best];
  const bonds = Number(best === "3bed" ? site.bonds_3bed : site.bonds_2bed) || 0;
  const parts = {
    net: lerp01(p.net as number, v(s, "score_net_lo"), v(s, "score_net_hi")),
    crane: p.crane ? 0 : 1,
    ipa: site.ipa ? 0 : 1,
    size: lerp01(Number(site.site_m2) || 0, v(s, "score_size_lo"), v(s, "score_size_hi")),
    rent: Math.min(1, bonds / Math.max(1, v(s, "score_bonds_full"))),
  };
  const w = { net: v(s, "score_w_net"), crane: v(s, "score_w_crane"), ipa: v(s, "score_w_ipa"), size: v(s, "score_w_size"), rent: v(s, "score_w_rent") };
  const total = w.net + w.crane + w.ipa + w.size + w.rent;
  if (total <= 0) return { score: 0, best, parts };
  const score = Math.round((100 * (w.net * parts.net + w.crane * parts.crane + w.ipa * parts.ipa + w.size * parts.size + w.rent * parts.rent)) / total);
  return { score, best, parts };
}
