/**
 * Why a homeowner said "not interested" (asked on the door screen, stored in activities.reason; migration 22 checks
 * the same list). "Other" needs a note.
 */
export const NOT_INTERESTED_REASONS = ["price", "no_space", "renting", "timing", "partner_no", "other"] as const;
export type NotInterestedReason = (typeof NOT_INTERESTED_REASONS)[number];
export const REASON_LABEL: Record<string, string> = {
  price: "Price", no_space: "No space", renting: "Renting", timing: "Timing", partner_no: "Partner said no", other: "Other", none: "No reason given",
};

/** null when fine, else what's missing. */
export function reasonError(outcome: string, reason: string | null | undefined, note: string | null | undefined): string | null {
  if (outcome !== "not_interested") return reason ? "A reason only goes with Not interested." : null;
  if (!reason) return "Pick why they're not interested.";
  if (!(NOT_INTERESTED_REASONS as readonly string[]).includes(reason)) return "Unknown reason.";
  if (reason === "other" && !String(note ?? "").trim()) return "Add a note saying why (Other).";
  return null;
}
