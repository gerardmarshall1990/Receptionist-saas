/** Map marker colours from design/hq/Main: Tier 1 brand green, Tier 2 blue, selected coral. */
export const TIER_COLOUR = { 1: "#1F4D3A", 2: "#5B8DD6" } as const;
export const SELECTED = "#F2694B";

/**
 * Surplus heatmap: net weekly surplus (after running costs) in five bands. The scale runs between the deal-score
 * range in Settings (score_net_lo .. score_net_hi), so nothing is hard-coded: below lo is dark coral, then three
 * equal bands up to hi, then hi and above in brand green. Sites with no figure are grey.
 */
export const HEAT_COLOURS = ["#B8432A", "#F2A58E", "#E9DFA8", "#7FB08F", "#1F4D3A"] as const;
export const HEAT_NONE = "#B5B0A5";
export function heatBands(lo: number, hi: number): number[] {
  const step = (hi - lo) / 3;
  return [lo, lo + step, lo + 2 * step, hi];
}
export function heatColour(net: number | null | undefined, lo: number, hi: number): string {
  if (net == null || Number.isNaN(net)) return HEAT_NONE;
  const b = heatBands(lo, hi);
  let i = 0;
  while (i < b.length && net >= b[i]) i++;
  return HEAT_COLOURS[i];
}

/**
 * Colour by Status: each dot takes its site's latest outcome (sites.status, the same value the Status filter uses; a
 * flyer drop never hides a door outcome). One legend entry per colour, in visit order; "Not interested" and
 * "No hawkers" share one (both are never re-knocked).
 */
export const STATUS_LEGEND: { key: string; label: string; colour: string; statuses: string[] }[] = [
  { key: "new", label: "Not visited", colour: "#B5B0A5", statuses: ["new"] },
  { key: "flyer_delivered", label: "Flyer delivered", colour: "#5B8DD6", statuses: ["flyer_delivered"] },
  { key: "no_answer", label: "No answer", colour: "#E3B23C", statuses: ["no_answer"] },
  { key: "knocked", label: "Spoke", colour: "#2A9D8F", statuses: ["knocked"] },
  { key: "not_now", label: "Not now", colour: "#E07A1F", statuses: ["not_now"] },
  { key: "renting_landlord_pack", label: "Renting · landlord pack", colour: "#8A5CD1", statuses: ["renting_landlord_pack"] },
  { key: "lead", label: "Lead", colour: "#D6336C", statuses: ["lead"] },
  { key: "visit_booked", label: "Visit booked", colour: "#B8432A", statuses: ["visit_booked"] },
  { key: "signed", label: "Signed", colour: "#1F4D3A", statuses: ["signed"] },
  { key: "not_interested", label: "Not interested / no hawkers", colour: "#14231C", statuses: ["not_interested", "no_hawkers"] },
];
const STATUS_TO_COLOUR = new Map(STATUS_LEGEND.flatMap((e) => e.statuses.map((s) => [s, e.colour] as [string, string])));
/** dot colour for a site status (unknown statuses grey, like "Not visited") */
export const statusColour = (status: string | null | undefined) => STATUS_TO_COLOUR.get(status ?? "new") ?? STATUS_LEGEND[0].colour;
/** legend entry key for a status */
export const statusKey = (status: string | null | undefined) => STATUS_LEGEND.find((e) => e.statuses.includes(status ?? "new"))?.key ?? "new";

/** CSS conic-gradient for a cluster: one slice per status colour, in legend order, sized by count. */
export function statusPie(counts: Map<string, number>): string {
  const total = [...counts.values()].reduce((a, b) => a + b, 0) || 1;
  let at = 0;
  const stops: string[] = [];
  for (const e of STATUS_LEGEND) {
    const n = counts.get(e.key) ?? 0;
    if (!n) continue;
    const to = at + (360 * n) / total;
    stops.push(`${e.colour} ${at.toFixed(1)}deg ${to.toFixed(1)}deg`);
    at = to;
  }
  return stops.length ? `conic-gradient(${stops.join(", ")})` : STATUS_LEGEND[0].colour;
}
