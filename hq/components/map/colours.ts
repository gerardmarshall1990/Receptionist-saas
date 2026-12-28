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
