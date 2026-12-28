/**
 * The scanner's verdict on a site, in plain words, for the "Not on the list" search result.
 *
 * Codes come from granny-site-finder (gsf/grannyflat/rules.py, pipeline.py): a site's reason_codes are joined by
 * "|" (one per failed or review rule) and overlays by "+". The import (scripts/import-scanned.ts) adds two of its
 * own for sites that passed the rules but aren't Tier 1 / Tier 2: NO_FIT (neither home fits) and NOT_TIERED (a
 * home fits but the placement misses the Tier 2 checks). Unknown codes fall back to the scanner's own reasons text.
 *
 *   verdict({ status: "fail", reason_codes: "EXISTING_SECOND_DWELLING" }) -> "Fail: already has a second dwelling"
 *   verdict(null)                                                       -> "Not scanned: ..."
 */

export const REASON_WORDS: Record<string, string> = {
  ZONE_NOT_RESIDENTIAL: "not a residential zone",
  ZONE_RURAL_REVIEW: "rural zone (rural rules to check)",
  ZONE_UNKNOWN: "zone not found",
  TITLE_CROSS_LEASE: "cross-lease title (the other owners must agree)",
  TITLE_UNIT: "unit title (the body corporate must agree)",
  TITLE_LEASEHOLD: "leasehold title (the landowner must agree)",
  TITLE_OTHER: "unusual title type",
  TITLE_UNVERIFIED: "title type not confirmed",
  EXISTING_SECOND_DWELLING: "already has a second home on the section",
  SECOND_OUTLINE_REVIEW: "possible second dwelling",
  SECOND_OUTLINE_LIKELY_ACCESSORY: "second building is probably a garage or sleepout (not checked by eye yet)",
  NO_MAIN_OUTLINE: "no main house found (empty section or missing outline)",
  MULTI_ADDRESS: "more than one address on the section",
  COVERAGE_OVER: "section too built-up (building coverage over the limit)",
  OVERLAY_HERITAGE: "heritage overlay",
  OVERLAY_SPECIAL_CHARACTER: "special character overlay",
  OVERLAY_SEA: "significant ecological area",
  OVERLAY_ONL: "outstanding natural landscape",
  OVERLAY_ONF: "outstanding natural feature",
  OLFP_NEAR: "too close to an overland flow path (flooding)",
  FITS_IF_GARAGE_REMOVED: "fits only if the garage or sleepout comes down",
  NO_FIT: "neither home fits on the section",
  NOT_TIERED: "a home fits, but the spot misses the Tier 2 checks (slope, access or hazards)",
};

/** codes that fail a site on their own (the rest send it to review); a fail headline leads with one of these */
export const FAIL_CODES = new Set(["ZONE_NOT_RESIDENTIAL", "EXISTING_SECOND_DWELLING", "COVERAGE_OVER", "NO_FIT", "NOT_TIERED"]);

export const STATUS_WORD: Record<string, string> = { pass: "Pass", likely: "Review", review: "Review", fail: "Fail" };

export interface ScannedLike {
  status?: string | null;
  tier?: string | null;
  lead_type?: string | null;
  reason_codes?: string | null;
  reasons?: string | null;
  /** already in the HQ list (sites) */
  listed?: boolean | null;
}

/** "A|B+C" -> ["A", "B", "C"] (blanks and duplicates dropped) */
export function reasonCodes(codes: string | null | undefined): string[] {
  return [...new Set((codes ?? "").split(/[|+;]/).map((c) => c.trim()).filter(Boolean))];
}

/** One code in plain words; unknown overlays read "planning overlay", other unknown codes null. */
export function reasonWords(code: string): string | null {
  if (REASON_WORDS[code]) return REASON_WORDS[code];
  if (code.startsWith("OVERLAY_")) return "planning overlay";
  return null;
}

/** The scanner's own reasons text, tidied: "dwelling: Existing second dwelling: ..." -> "Existing second dwelling: ..." */
export function scannerReasons(reasons: string | null | undefined): string[] {
  return (reasons ?? "").split(/;\s*(?=[a-z]+:)|\|/).map((r) => r.replace(/^[a-z_]+:\s*/, "").trim()).filter(Boolean);
}

export interface Verdict {
  kind: "tier1" | "tier2" | "pass" | "review" | "fail" | "not_scanned";
  /** "Fail: already has a second home on the section" */
  headline: string;
  /** every reason in plain words (the headline repeats the first) */
  reasons: string[];
  /** the scanner's own words, for the detail line */
  detail: string[];
}

/** The scanned site's result in plain words; null/undefined = not in the scanned set. */
export function verdict(s: ScannedLike | null | undefined): Verdict {
  if (!s) {
    return { kind: "not_scanned", headline: "Not scanned: outside the areas we've scanned (or not a residential parcel)", reasons: [], detail: [] };
  }
  const detail = scannerReasons(s.reasons);
  if (s.status === "pass" && (s.tier === "tier1" || s.tier === "tier2")) {
    const t = s.tier === "tier1" ? "Tier 1" : "Tier 2";
    if (s.listed === false) {
      // South Auckland's scan is the older 70 m² run; the HQ list was rebuilt at 65 m²
      const why = `an earlier scan rated it ${t}, but it isn't on the current list`;
      return { kind: "review", headline: `Review: ${why}`, reasons: [why], detail };
    }
    return { kind: s.tier, headline: `${t}: on the list`, reasons: [], detail };
  }
  let codes = reasonCodes(s.reason_codes);
  if (s.status === "pass" && !codes.some((c) => c === "NO_FIT" || c === "NOT_TIERED" || c === "FITS_IF_GARAGE_REMOVED")) {
    codes = [...codes, s.lead_type === "NO_FIT" ? "NO_FIT" : "NOT_TIERED"];
  }
  if (s.status === "fail") codes = [...codes.filter((c) => FAIL_CODES.has(c)), ...codes.filter((c) => !FAIL_CODES.has(c))];
  const words = codes.map(reasonWords).filter(Boolean) as string[];
  // codes we have no words for: show the scanner's text instead
  const unknown = codes.filter((c) => !reasonWords(c));
  const reasons = unknown.length && detail.length ? [...words, ...detail] : words.length ? words : detail;
  const kind = s.status === "fail" ? "fail" : s.status === "pass" ? (s.lead_type === "FITS_IF_GARAGE_REMOVED" ? "review" : "fail") : "review";
  const label = kind === "fail" ? "Fail" : "Review";
  return { kind, headline: `${label}: ${reasons[0] ?? "no reason recorded"}`, reasons, detail };
}
