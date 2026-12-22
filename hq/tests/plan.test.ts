import { describe, expect, it } from "vitest";
import { planSvg, type SitePlan } from "../lib/plan";

const plan: SitePlan = {
  parcel: [[-10, -20], [10, -20], [10, 20], [-10, 20], [-10, -20]],
  setback: [[[-8, -18], [8, -18], [8, 18], [-8, 18], [-8, -18]]],
  buildings: [{ cls: "main_house", ring: [[-6, 5], [6, 5], [6, 15], [-6, 15], [-6, 5]] }],
  fp3: [[-3, -15], [3, -15], [3, -4], [-3, -4], [-3, -15]], fp3_eaves: null,
  fp2: [[-3, -14], [2, -14], [2, -5], [-3, -5], [-3, -14]], fp2_eaves: null,
};
describe("site plan", () => {
  it("draws parcel, setback, house, footprint, north arrow and scale bar", () => {
    const svg = planSvg(plan, { product: "3bed" });
    expect(svg).toContain("stroke-dasharray=\"5 4\"");
    expect(svg).toContain(">N<");
    expect(svg).toMatch(/>\d+ m</);
    expect(svg).toContain("3-bed 70 m²");
    expect(svg).toContain("House");
  });
  it("keeps north up: a point further north is drawn higher", () => {
    const svg = planSvg({ ...plan, setback: [], fp2: null, fp3: null, buildings: [] }, { compact: true, width: 100, height: 100 });
    const m = svg.match(/<path d="M([^"]+)Z"/)!;
    const ys = m[1].split("L").map((p) => Number(p.split(",")[1]));
    expect(ys[2]).toBeLessThan(ys[1]); // (10,20) north of (10,-20) -> smaller SVG y
  });
  it("handles a missing plan", () => {
    expect(planSvg(null)).toContain("Site plan unavailable");
  });
});
