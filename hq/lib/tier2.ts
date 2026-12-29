/**
 * Why a site is Tier 2: the first Tier 1 rule it fails and how many it fails (sites.t2_reason / t2_fail_count,
 * computed by scripts/why_tier2.py from the scan's placement figures against granny-site-finder presets.tier1).
 * Rules are checked in this order; the product (3-bed or 2-bed) with the fewest fails is the one reported.
 */
export const T2_REASONS = ["clearance", "coverage", "parcel", "slope", "hazard", "rear_yard", "access"] as const;
export type T2Reason = (typeof T2_REASONS)[number];
export const T2_LABEL: Record<T2Reason, string> = {
  clearance: "Spare room under 0.5 m",
  coverage: "Coverage over 45%",
  parcel: "Section under 500 m²",
  slope: "Slope steeper than 1:8",
  hazard: "Under 3 m from a hazard",
  rear_yard: "No rear yard",
  access: "No road access on record",
};
export const t2Label = (r: string | null | undefined) => (r && r in T2_LABEL ? T2_LABEL[r as T2Reason] : "");
