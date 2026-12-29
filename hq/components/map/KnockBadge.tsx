/**
 * Knock check badge: "12 m from house ✓" in the flag's colour (green ok, amber, red; grey "No GPS"), with the reason and
 * the numbers behind it as the tooltip (lib/knock.ts). Used by the site activity timeline, the list, trails and the
 * closer page. No hooks, so server components can render it too.
 */
import { distanceText, FLAG_COLOUR, FLAG_MARK, flagReason, fmtMetres, knockFlag, type KnockSettings } from "@/lib/knock";

export default function KnockBadge({ m, acc, refTo, s, short = false, explain = false }: {
  m: number | null | undefined; acc: number | null | undefined; refTo: string | null | undefined; s: KnockSettings;
  /** "12 m ✓" (list cells) instead of "12 m from house ✓" */
  short?: boolean;
  /** amber / red: also write the reason under the badge (phones have no tooltips) */
  explain?: boolean;
}) {
  const flag = knockFlag(m, acc, s);
  const c = FLAG_COLOUR[flag];
  const reason = flagReason(m, acc, refTo, s);
  const text = short && flag !== "no_gps"
    ? `${fmtMetres(m!)}${refTo === "house" ? "" : " (site pt)"} ${FLAG_MARK[flag]}`
    : distanceText(m ?? null, acc ?? null, refTo ?? null, s).text;
  const badge = (
    <span className="chip" title={reason} aria-label={`${text}. ${reason}`} data-flag={flag}
      style={{ background: c.bg, color: c.fg, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
      {text}
    </span>
  );
  if (!explain || (flag !== "amber" && flag !== "red")) return badge;
  return <>{badge}<span style={{ display: "block", fontSize: 12, color: c.fg, marginTop: 2 }}>{reason}</span></>;
}
