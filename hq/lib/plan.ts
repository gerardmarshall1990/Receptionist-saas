/**
 * Site plan as an SVG string, from the parcel boundary, building outlines and placed footprint.
 * Plan JSON (scripts/export_plans.py): NZTM metres relative to the parcel centroid, x east, y north.
 * Drawn north-up (NZTM grid north is within ~1–2° of true north in Auckland), with the 2 m setback line,
 * a north arrow and a scale bar.
 */
export type XY = [number, number];
export interface SitePlan {
  parcel: XY[] | null;
  setback: XY[][];
  buildings: { cls: string; ring: XY[] | null }[];
  fp3: XY[] | null; fp3_eaves: XY[] | null;
  fp2: XY[] | null; fp2_eaves: XY[] | null;
  /** named road frontages (scripts/road_frontages.py): edge i runs parcel[i] -> parcel[i + 1]; longest first */
  roads?: { name: string; edges: number[]; length: number }[];
}

export interface PlanOptions {
  product?: "3bed" | "2bed" | "both";
  width?: number; height?: number;
  showLabels?: boolean;
  compact?: boolean; // thumbnail: no scale bar text, thinner strokes
}

const C = { green: "#1F4D3A", coral: "#F2694B", coralDark: "#B8432A", ink: "#14231C", ivory: "#F7F4EE", line: "#C9C2B4", house: "#D9D3C7" };

export function planSvg(plan: SitePlan | null | undefined, opts: PlanOptions = {}): string {
  const W = opts.width ?? 480, H = opts.height ?? 360;
  if (!plan?.parcel?.length) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="${C.ivory}"/><text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#7D8A83">Site plan unavailable</text></svg>`;
  }
  const product = opts.product ?? "both";
  const fps: { ring: XY[]; eaves: XY[] | null; label: string; main: boolean }[] = [];
  if ((product === "3bed" || product === "both") && plan.fp3) fps.push({ ring: plan.fp3, eaves: plan.fp3_eaves, label: "3-bed", main: product !== "both" || !plan.fp2 });
  if ((product === "2bed" || product === "both") && plan.fp2) fps.push({ ring: plan.fp2, eaves: plan.fp2_eaves, label: "2-bed", main: true });

  const all = [...plan.parcel, ...plan.buildings.flatMap((b) => b.ring ?? [])];
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const pad = opts.compact ? 8 : 28, bottom = opts.compact ? 8 : 34;
  const s = Math.min((W - 2 * pad) / Math.max(maxX - minX, 1), (H - pad - bottom) / Math.max(maxY - minY, 1));
  const ox = pad + ((W - 2 * pad) - (maxX - minX) * s) / 2, oy = pad + ((H - pad - bottom) - (maxY - minY) * s) / 2;
  const tx = (p: XY) => `${(ox + (p[0] - minX) * s).toFixed(1)},${(oy + (maxY - p[1]) * s).toFixed(1)}`;
  const path = (r: XY[] | null) => (r && r.length ? "M" + r.map(tx).join("L") + "Z" : "");
  const sw = opts.compact ? 1 : 1.6;
  /** does an 11 px label fit inside this ring's on-screen box? */
  const fitsText = (r: XY[], text: string) => {
    const rx = r.map((q) => q[0]), ry = r.map((q) => q[1]);
    return (Math.max(...rx) - Math.min(...rx)) * s >= text.length * 6.6 + 6 && (Math.max(...ry) - Math.min(...ry)) * s >= 15;
  };

  const parts: string[] = [];
  parts.push(`<rect width="${W}" height="${H}" fill="${C.ivory}"/>`);
  parts.push(`<path d="${path(plan.parcel)}" fill="#FFFFFF" stroke="${C.ink}" stroke-width="${sw * 1.3}"/>`);
  for (const r of plan.setback) parts.push(`<path d="${path(r)}" fill="none" stroke="${C.green}" stroke-width="${sw * 0.8}" stroke-dasharray="5 4" opacity=".75"/>`);
  for (const b of plan.buildings) {
    const dwelling = b.cls === "main_house" || b.cls === "second_dwelling";
    parts.push(`<path d="${path(b.ring)}" fill="${dwelling ? C.house : "#E9E5DC"}" stroke="#8C8577" stroke-width="${sw * 0.8}"/>`);
  }
  for (const f of fps) {
    if (f.eaves) parts.push(`<path d="${path(f.eaves)}" fill="none" stroke="${f.main ? C.coralDark : C.green}" stroke-width="${sw * 0.7}" stroke-dasharray="2 2"/>`);
    parts.push(`<path d="${path(f.ring)}" fill="${f.main ? C.coral : C.green}" fill-opacity="${f.main ? 0.9 : 0.35}" stroke="${f.main ? C.coralDark : C.green}" stroke-width="${sw}"/>`);
  }
  if (opts.showLabels !== false && !opts.compact) {
    const house = plan.buildings.find((b) => b.cls === "main_house")?.ring;
    if (house) {
      const [cx, cy] = centroid(house);
      if (fitsText(house, "House")) parts.push(label(tx([cx, cy]), "House", C.ink));
    }
    for (const f of fps.filter((f) => f.main)) {
      const [cx, cy] = centroid(f.ring);
      if (fitsText(f.ring, f.label)) parts.push(label(tx([cx, cy]), f.label, "#FFFFFF", true));
      else {
        // too small to hold the text at this scale: label it just outside, in ink
        const top = Math.max(...f.ring.map((q) => q[1]));
        parts.push(label(tx([cx, top]).replace(/,([\d.-]+)$/, (_, y) => "," + (Number(y) - 9).toFixed(1)), f.label, C.ink, true));
      }
    }
  }
  if (!opts.compact) {
    // north arrow
    parts.push(`<g transform="translate(${W - 26},${26})"><circle r="15" fill="#FFFFFF" stroke="${C.line}"/><path d="M0,-10 L6,7 L0,3 L-6,7 Z" fill="${C.ink}"/><text y="-17" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-size="10" font-weight="800" fill="${C.ink}">N</text></g>`);
    // scale bar: largest of 2/5/10/20/50 m that fits in a quarter of the width
    const len = [50, 20, 10, 5, 2].find((m) => m * s <= W / 4) ?? 2;
    const px = len * s, x0 = pad, y0 = H - 14;
    parts.push(`<g font-family="Plus Jakarta Sans, sans-serif" font-size="10" fill="${C.ink}"><rect x="${x0}" y="${y0 - 5}" width="${(px / 2).toFixed(1)}" height="5" fill="${C.ink}"/><rect x="${(x0 + px / 2).toFixed(1)}" y="${y0 - 5}" width="${(px / 2).toFixed(1)}" height="5" fill="#FFFFFF" stroke="${C.ink}" stroke-width=".8"/><text x="${x0}" y="${y0 + 9}">0</text><text x="${(x0 + px).toFixed(1)}" y="${y0 + 9}" text-anchor="middle">${len} m</text></g>`);
    parts.push(`<g font-family="Plus Jakarta Sans, sans-serif" font-size="9.5" fill="#4A5A52" transform="translate(${(x0 + px + 30).toFixed(1)},${y0 + 2})"><line x1="0" y1="-3" x2="16" y2="-3" stroke="${C.green}" stroke-dasharray="5 4"/><text x="20" y="0">2 m setback</text></g>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Site plan">${parts.join("")}</svg>`;
}

function centroid(r: XY[]): XY {
  const pts = r.slice(0, -1);
  return [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
}
function label(at: string, text: string, fill: string, bold = false) {
  const [x, y] = at.split(",");
  return `<text x="${x}" y="${y}" dy="4" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-size="11" font-weight="${bold ? 800 : 600}" fill="${fill}">${text}</text>`;
}
