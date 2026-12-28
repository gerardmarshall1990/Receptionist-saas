/**
 * Site diagram for the offer pack (page 2) and the mailer back, in the design/offer style:
 * parcel outline in green, 2 m setback dashed, main house grey, the new flat flat coral with its size,
 * a street strip on the street side, north arrow and scale bar.
 *
 * Drawn from the real placement plan (site_plans, NZTM metres). The address street's frontage comes from plan.roads
 * (LINZ named road sections, scripts/road_frontages.py); without road data it is inferred: the parcel edge far from
 * the new flat and close to the main house. The drawing is rotated so that edge is on the left, as in the design,
 * and the north arrow is rotated with it. On corner sections every other street the parcel fronts gets its own
 * labelled strip.
 */
import type { SitePlan, XY } from "../plan";
import { esc } from "./common";

export interface SitePlanOptions {
  product: "3bed" | "2bed";
  width: number;
  height: number;
  /** "offer": dimensions, north arrow, scale bar, legend. "mailer": simple labels and a caption. */
  mode: "offer" | "mailer";
  flatTitle: string;   // "New 3-bed"
  flatDetail: string;  // "6.0 × 10.8 m · 65 m²" or "65 m²"
  street?: string;     // "Surrey Crescent"; defaults to "Street"
}

const FONT = `font-family="Plus Jakarta Sans, sans-serif"`;
const C = { green: "#1F4D3A", coral: "#F2694B", coralEdge: "#C94E33", ink: "#14231C", ink2: "#4A5A52", parcel: "#EEF5F0", setback: "#7A8F84", house: "#CFD8D2", shed: "#E2DCD0", street: "#E9E4DA" };

const STREET_ABBR: Record<string, string> = { Road: "Rd", Street: "St", Avenue: "Ave", Drive: "Dr", Place: "Pl", Crescent: "Cres", Terrace: "Tce", Close: "Cl", Highway: "Hwy", Parade: "Pde", Lane: "Ln", Court: "Ct", Grove: "Gr", Heights: "Hts", Boulevard: "Blvd", Esplanade: "Esp", Views: "Vws", Way: "Way" };
/** "Sapphire Sea Road" -> "Sapphire Sea Rd" (the last word only) */
export function abbreviateStreet(name: string): string {
  const w = name.trim().split(/\s+/);
  const last = w[w.length - 1];
  return STREET_ABBR[last] ? [...w.slice(0, -1), STREET_ABBR[last]].join(" ") : name;
}
const sub = (a: XY, b: XY): XY => [a[0] - b[0], a[1] - b[1]];
const len = (a: XY) => Math.hypot(a[0], a[1]);
const ringPts = (r: XY[]) => (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.slice(0, -1) : r);
function centroid(r: XY[]): XY {
  const p = ringPts(r);
  return [p.reduce((a, q) => a + q[0], 0) / p.length, p.reduce((a, q) => a + q[1], 0) / p.length];
}
function area(r: XY[]): number {
  const p = ringPts(r);
  let s = 0;
  for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return Math.abs(s) / 2;
}
function closestOnSeg(p: XY, a: XY, b: XY): XY {
  const ab = sub(b, a), l2 = ab[0] ** 2 + ab[1] ** 2;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / l2));
  return [a[0] + t * ab[0], a[1] + t * ab[1]];
}
/** Nearest pair of points between two rings (vertex-to-segment both ways). */
function nearest(r1: XY[], r2: XY[]): { a: XY; b: XY; d: number } {
  let best = { a: r1[0], b: r2[0], d: Infinity };
  const test = (from: XY[], to: XY[], flip: boolean) => {
    const t = ringPts(to);
    for (const p of ringPts(from)) for (let i = 0; i < t.length; i++) {
      const q = closestOnSeg(p, t[i], t[(i + 1) % t.length]);
      const d = len(sub(p, q));
      if (d < best.d) best = flip ? { a: q, b: p, d } : { a: p, b: q, d };
    }
  };
  test(r1, r2, false);
  test(r2, r1, true);
  return best;
}
function closestOnRing(p: XY, q: XY[]): XY {
  let best: XY = q[0], bd = Infinity;
  for (let i = 0; i < q.length; i++) { const c = closestOnSeg(p, q[i], q[(i + 1) % q.length]); const d = len(sub(p, c)); if (d < bd) { bd = d; best = c; } }
  return best;
}
function closestOnBox(p: XY, b: { x0: number; x1: number; y0: number; y1: number }): XY {
  return [Math.max(b.x0, Math.min(b.x1, p[0])), Math.max(b.y0, Math.min(b.y1, p[1]))];
}
function insideRing(p: XY, r: XY[]): boolean {
  const q = ringPts(r);
  let c = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    if ((q[i][1] > p[1]) !== (q[j][1] > p[1]) && p[0] < ((q[j][0] - q[i][0]) * (p[1] - q[i][1])) / (q[j][1] - q[i][1]) + q[i][0]) c = !c;
  }
  return c;
}

export function placeholderPlan(width: number, height: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Site plan"><rect width="${width}" height="${height}" fill="#FFFFFF"/><rect x="40" y="30" width="${width - 80}" height="${height - 60}" rx="6" fill="${C.parcel}" stroke="${C.green}" stroke-width="2" stroke-dasharray="6 5"/><text x="${width / 2}" y="${height / 2}" text-anchor="middle" ${FONT} font-size="15" font-weight="700" fill="${C.green}">Your site plan is drawn at the free site check</text></svg>`;
}

let clipSeq = 0;
export function sitePlanSvg(plan: SitePlan | null | undefined, o: SitePlanOptions): string {
  const W = o.width, H = o.height;
  if (!plan?.parcel?.length) return placeholderPlan(W, H);
  const parcel = plan.parcel;
  const fp = (o.product === "3bed" ? plan.fp3 : plan.fp2) ?? plan.fp3 ?? plan.fp2 ?? null;
  // ignore building outlines that are nowhere near the parcel (bad joins in the source data)
  const pc = centroid(parcel);
  const reach = Math.max(...parcel.map((p) => len(sub(p, pc)))) + 15;
  const buildings = plan.buildings.filter((b) => b.ring?.length && len(sub(centroid(b.ring), pc)) < reach) as { cls: string; ring: XY[] }[];
  const houses = buildings.filter((b) => b.cls === "main_house").sort((a, b) => area(b.ring) - area(a.ring));
  const house = houses[0]?.ring ?? null;

  // street edge: far from the flat, close to the house, and long enough to be a frontage
  const pts = ringPts(parcel);
  const fc = fp ? centroid(fp) : null, hc = house ? centroid(house) : null;
  let streetEdge = 0, bestScore = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], L = len(sub(b, a));
    if (L < 2.5) continue;
    const m: XY = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    // only edges on the outside of the lot (nothing of the parcel beyond them), so a rear lot's frontage is its access leg
    let en: XY = [(b[1] - a[1]) / L, -(b[0] - a[0]) / L];
    if (en[0] * (m[0] - pc[0]) + en[1] * (m[1] - pc[1]) < 0) en = [-en[0], -en[1]];
    if (pts.some((v) => (v[0] - m[0]) * en[0] + (v[1] - m[1]) * en[1] > 0.75)) continue;
    const score = (fc ? len(sub(m, fc)) : 0) - (hc ? len(sub(m, hc)) : 0) + (fc || hc ? 0 : L) + Math.min(L, 15) * 0.15;
    if (score > bestScore) { bestScore = score; streetEdge = i; }
  }
  // known frontages: the address street (else the longest frontage) is the main street on the left
  const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "");
  const roads = (plan.roads ?? []).filter((r) => r.name && r.edges?.length && r.edges.every((i) => i >= 0 && i < pts.length));
  const mainRoad = roads.find((r) => o.street && norm(r.name) === norm(o.street)) ?? roads[0] ?? null;
  const edgeLen = (i: number) => len(sub(pts[(i + 1) % pts.length], pts[i]));
  if (mainRoad) streetEdge = mainRoad.edges.reduce((a, b) => (edgeLen(b) > edgeLen(a) ? b : a));
  const ea = pts[streetEdge], eb = pts[(streetEdge + 1) % pts.length];
  const dir = sub(eb, ea);
  let nrm: XY = [dir[1], -dir[0]];
  const em: XY = [(ea[0] + eb[0]) / 2, (ea[1] + eb[1]) / 2];
  if (nrm[0] * (em[0] - pc[0]) + nrm[1] * (em[1] - pc[1]) < 0) nrm = [-nrm[0], -nrm[1]];
  // rotate world so the outward normal of the street edge points west (left on the page)
  const th = Math.PI - Math.atan2(nrm[1], nrm[0]);
  const cos = Math.cos(th), sin = Math.sin(th);
  const rot = (p: XY): XY => [p[0] * cos - p[1] * sin, p[0] * sin + p[1] * cos];

  const R = (r: XY[]) => r.map(rot);
  const rParcel = R(parcel);
  const xs = rParcel.map((p) => p[0]), ys = rParcel.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const offer = o.mode === "offer";
  const box = offer ? { l: 64, r: W - 56, t: 34, b: H - 58 } : { l: 52, r: W - 16, t: 14, b: H - 36 };
  const s = Math.min((box.r - box.l) / Math.max(maxX - minX, 1), (box.b - box.t) / Math.max(maxY - minY, 1));
  const ox = box.l + ((box.r - box.l) - (maxX - minX) * s) / 2, oy = box.t + ((box.b - box.t) - (maxY - minY) * s) / 2;
  const T = (p: XY): XY => { const q = rot(p); return [ox + (q[0] - minX) * s, oy + (maxY - q[1]) * s]; };
  const f1 = (v: number) => v.toFixed(1);
  const path = (r: XY[]) => "M" + ringPts(r).map((p) => T(p).map(f1).join(",")).join("L") + "Z";
  const bbox = (r: XY[]) => { const q = ringPts(r).map(T); const X = q.map((p) => p[0]), Y = q.map((p) => p[1]); return { x0: Math.min(...X), x1: Math.max(...X), y0: Math.min(...Y), y1: Math.max(...Y) }; };

  const out: string[] = [];
  const clipId = `pc${++clipSeq}`;
  out.push(`<rect width="${W}" height="${H}" fill="#FFFFFF"/>`);
  out.push(`<defs><clipPath id="${clipId}"><rect x="${box.l - 30}" y="${box.t - 20}" width="${box.r - box.l + 60}" height="${box.b - box.t + 40}"/></clipPath></defs>`);

  // street strip along the (now vertical, leftmost) street edge
  const se = [T(ea), T(eb)];
  const sx = Math.min(se[0][0], se[1][0]);
  const seMid = (se[0][1] + se[1][1]) / 2, seHalf = Math.max(Math.abs(se[0][1] - se[1][1]) / 2 + 26, offer ? 90 : 70);
  const sy0 = Math.max(4, seMid - seHalf), sy1 = Math.min(H - (offer ? 50 : 30), seMid + seHalf);
  const stripW = offer ? 32 : 26, stripX = Math.max(2, sx - stripW - 10);
  const streetName = mainRoad?.name || o.street || "Street";
  const syc = (sy0 + sy1) / 2;
  out.push(`<rect x="${f1(stripX)}" y="${f1(sy0)}" width="${stripW}" height="${f1(sy1 - sy0)}" fill="${C.street}"/>`);
  const streetFont = offer ? 12 : 14;
  const maxChars = Math.floor((sy1 - sy0 - 8) / (streetFont * 0.56));
  const streetText = streetName.length <= maxChars ? streetName : maxChars >= 6 ? "Street" : "";
  if (streetText) out.push(`<text x="${f1(stripX + stripW / 2)}" y="${f1(syc)}" dy="4" font-size="${streetFont}" fill="${C.ink2}" text-anchor="middle" transform="rotate(-90 ${f1(stripX + stripW / 2)} ${f1(syc)})" ${FONT}>${esc(streetText)}</text>`);

  // other streets the section fronts (corner sections): a strip outside each frontage edge, named once on its longest edge
  const streetBoxes: { x0: number; x1: number; y0: number; y1: number }[] = [];
  const scrPc = T(pc);
  for (const r of roads) {
    if (r === mainRoad) continue;
    let label: { mx: number; my: number; ang: number; L: number } | null = null;
    for (const i of r.edges) {
      const a = T(pts[i]), b = T(pts[(i + 1) % pts.length]);
      const L = len(sub(b, a));
      if (L < 4) continue;
      let n: XY = [(b[1] - a[1]) / L, -(b[0] - a[0]) / L];
      const m: XY = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (n[0] * (m[0] - scrPc[0]) + n[1] * (m[1] - scrPc[1]) < 0) n = [-n[0], -n[1]];
      const g = 10, w = stripW;
      const q = (p: XY, d: number): XY => [p[0] + n[0] * d, p[1] + n[1] * d];
      const poly = [q(a, g), q(b, g), q(b, g + w), q(a, g + w)];
      out.push(`<path d="M${poly.map((p) => p.map(f1).join(",")).join("L")}Z" fill="${C.street}"/>`);
      if (!label || L > label.L) {
        let ang = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
        if (ang > 90) ang -= 180; else if (ang <= -90) ang += 180;
        const c = q(m, g + w / 2);
        label = { mx: c[0], my: c[1], ang, L };
      }
    }
    if (!label) continue;
    // fit the name along the longest edge: full size, then smaller, then with the road type abbreviated
    const short = abbreviateStreet(r.name);
    const room = label.L * 1.4 - 4;
    const fits = (t: string, f: number) => t.length * f * 0.56 <= room;
    const [text, font] = ([[r.name, streetFont], [r.name, streetFont - 2], [short, streetFont - 2], [short, streetFont - 4], [short, 8]] as [string, number][])
      .find(([t, f]) => fits(t, f)) ?? ["", streetFont];
    const half = (text.length * font * 0.56) / 2;
    const inside = label.mx - half >= 0 && label.mx + half <= W && label.my >= 8 && label.my <= H - 8;
    if (text && inside) {
      out.push(`<text x="${f1(label.mx)}" y="${f1(label.my)}" dy="4" font-size="${font}" fill="${C.ink2}" text-anchor="middle" transform="rotate(${label.ang.toFixed(1)} ${f1(label.mx)} ${f1(label.my)})" ${FONT}>${esc(text)}</text>`);
      const rad = (label.ang * Math.PI) / 180, ex = Math.abs(Math.cos(rad)) * half + 8, ey = Math.abs(Math.sin(rad)) * half + 8;
      streetBoxes.push({ x0: label.mx - ex, x1: label.mx + ex, y0: label.my - ey, y1: label.my + ey });
    }
  }

  out.push(`<path d="${path(parcel)}" fill="${C.parcel}" stroke="${C.green}" stroke-width="${offer ? 2 : 2.5}" stroke-linejoin="round"/>`);
  for (const r of plan.setback) if (r?.length) out.push(`<path d="${path(r)}" fill="none" stroke="${C.setback}" stroke-width="${offer ? 1.2 : 1.5}" stroke-dasharray="${offer ? "6 5" : "7 6"}"/>`);
  out.push(`<g clip-path="url(#${clipId})">`);
  for (const b of buildings) {
    const main = b.ring === house, dwelling = main || b.cls === "second_dwelling";
    out.push(`<path d="${path(b.ring)}" fill="${dwelling ? C.house : C.shed}" stroke="${dwelling ? C.ink2 : "#B5AD9E"}" stroke-width="${dwelling ? 1.5 : 1}" stroke-linejoin="round"/>`);
  }
  out.push(`</g>`);
  if (fp) out.push(`<path d="${path(fp)}" fill="${C.coral}" stroke="${C.coralEdge}" stroke-width="2" stroke-linejoin="round"/>`);

  // Every label is drawn once (copy-and-paste reads normally): a soft background box behind the text instead of a
  // stroked halo copy. Labels outside a shape are kept inside the section outline where there is room.
  type Box = { x0: number; x1: number; y0: number; y1: number };
  const scrParcel = ringPts(parcel).map(T);
  const taken: Box[] = [];
  const tw = (t: string, size: number, bold: boolean) => t.length * size * (bold ? 0.6 : 0.54);
  const overlaps = (b: Box, list: Box[]) => list.some((t) => b.x0 < t.x1 && b.x1 > t.x0 && b.y0 < t.y1 && b.y1 > t.y0);
  const inParcel = (b: Box) => ([[b.x0, b.y0], [b.x1, b.y0], [b.x0, b.y1], [b.x1, b.y1], [(b.x0 + b.x1) / 2, b.y0], [(b.x0 + b.x1) / 2, b.y1]] as XY[]).every((p) => insideRing(p, scrParcel));
  const inDrawing = (b: Box) => b.x0 >= 2 && b.x1 <= W - 2 && b.y0 >= 2 && b.y1 <= H - (offer ? 48 : 30);
  /** first candidate inside the section and clear of other things, then clear only, then the first one */
  const pick = (cands: Box[], avoid: Box[]) =>
    cands.find((b) => inParcel(b) && inDrawing(b) && !overlaps(b, avoid))
    ?? cands.find((b) => inDrawing(b) && !overlaps(b, avoid))
    ?? cands.find((b) => inParcel(b) && inDrawing(b))
    ?? cands[0];
  const bg = (b: Box) => `<rect x="${f1(b.x0)}" y="${f1(b.y0)}" width="${f1(b.x1 - b.x0)}" height="${f1(b.y1 - b.y0)}" rx="3" fill="#FFFFFF" fill-opacity="0.88"/>`;
  const obstacles = [...[fp, house].filter((r): r is XY[] => !!r).map(bbox), ...streetBoxes];

  /** a one-line label in a box next to the point (mx, my), preferring the given sides */
  function pointLabel(t: string, mx: number, my: number, horizontalFirst: boolean, extra: Box[] = []): string {
    const w = tw(t, 10, false) + 8, h = 14;
    const at = (cx: number, cy: number): Box => ({ x0: cx - w / 2, x1: cx + w / 2, y0: cy - h / 2, y1: cy + h / 2 });
    const above = [at(mx, my - h / 2 - 3), at(mx - w / 2 + 6, my - h / 2 - 3), at(mx + w / 2 - 6, my - h / 2 - 3)];
    const below = [at(mx, my + h / 2 + 3), at(mx - w / 2 + 6, my + h / 2 + 3), at(mx + w / 2 - 6, my + h / 2 + 3)];
    const right = [at(mx + w / 2 + 5, my), at(mx + w / 2 + 5, my - h), at(mx + w / 2 + 5, my + h)];
    const left = [at(mx - w / 2 - 5, my), at(mx - w / 2 - 5, my - h), at(mx - w / 2 - 5, my + h)];
    const cands = horizontalFirst ? [...above, ...below, ...right, ...left] : [...right, ...left, ...above, ...below];
    const b = pick(cands, [...taken, ...obstacles, ...extra]);
    taken.push(b);
    return `${bg(b)}<text x="${f1((b.x0 + b.x1) / 2)}" y="${f1(b.y0 + 10.5)}" font-size="10" fill="${C.green}" text-anchor="middle" ${FONT}>${esc(t)}</text>`;
  }

  // dimension lines (offer only): flat to nearest boundary, flat to the house
  const lineLabels: string[] = [];
  if (offer && fp) {
    const nb = nearest(fp, parcel);
    const a = T(nb.a), b = T(nb.b);
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, px = -dy / L * 5, py = dx / L * 5;
    out.push(`<path d="M${f1(a[0])} ${f1(a[1])} L${f1(b[0])} ${f1(b[1])}" stroke="${C.green}" stroke-width="1.2"/>`);
    out.push(`<path d="M${f1(a[0] + px)} ${f1(a[1] + py)} L${f1(a[0] - px)} ${f1(a[1] - py)} M${f1(b[0] + px)} ${f1(b[1] + py)} L${f1(b[0] - px)} ${f1(b[1] - py)}" stroke="${C.green}" stroke-width="1.2"/>`);
    lineLabels.push(pointLabel(`${nb.d.toFixed(1)} m to boundary`, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(dx) > Math.abs(dy)));
    if (house) {
      const nh = nearest(fp, house);
      if (nh.d >= 2) {
        const p = T(nh.a), q = T(nh.b);
        out.push(`<path d="M${f1(p[0])} ${f1(p[1])} L${f1(q[0])} ${f1(q[1])}" stroke="${C.green}" stroke-width="1" stroke-dasharray="3 3"/>`);
        lineLabels.push(pointLabel(`${nh.d.toFixed(1)} m from house`, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2, Math.abs(q[0] - p[0]) > Math.abs(q[1] - p[1])));
      }
    }
  }

  // labels: inside the shape when a text box fits within it, otherwise beside it (inside the section where possible)
  type Line = { t: string; size: number; bold: boolean; fill: string };
  const dims = (lines: Line[]) => ({ w: Math.max(...lines.map((l) => tw(l.t, l.size, l.bold))) + 8, h: lines.reduce((a, l) => a + l.size * 1.3, 0) + 2 });
  function place(r: XY[], alts: Line[][]) {
    const bb = bbox(r);
    const scr = ringPts(r).map(T);
    const c = T(centroid(r));
    for (const alt of alts) {
      const { w, h } = dims(alt);
      const corners: XY[] = [[c[0] - w / 2, c[1] - h / 2], [c[0] + w / 2, c[1] - h / 2], [c[0] - w / 2, c[1] + h / 2], [c[0] + w / 2, c[1] + h / 2]];
      if (corners.every((p) => insideRing(p, scr))) return draw(alt, { x0: c[0] - w / 2, x1: c[0] + w / 2, y0: c[1] - h / 2, y1: c[1] + h / 2 }, true);
    }
    // outside the shape: try every size, nearest side first, inside the section outline
    const cands: { lines: Line[]; b: Box }[] = [];
    for (const alt of alts) {
      const { w, h } = dims(alt);
      const mk = (cx: number, y0: number) => ({ lines: alt, b: { x0: cx - w / 2, x1: cx + w / 2, y0, y1: y0 + h } });
      for (const dxs of [0, -0.25, 0.25]) {
        const cx = c[0] + dxs * (bb.x1 - bb.x0);
        cands.push(mk(cx, bb.y1 + 4), mk(cx, bb.y0 - h - 4));
      }
      for (const dys of [0, -0.3, 0.3]) {
        const cy = c[1] + dys * (bb.y1 - bb.y0) - h / 2;
        cands.push(mk(bb.x1 + w / 2 + 6, cy), mk(bb.x0 - w / 2 - 6, cy));
      }
    }
    const avoid = [...taken, ...obstacles];
    const beside = cands.find((k) => inParcel(k.b) && inDrawing(k.b) && !overlaps(k.b, avoid));
    if (beside) return draw(beside.lines, beside.b, false);
    // no room beside it: anywhere in the section clear of buildings and labels, nearest first, with a leader line
    const solid = [fp, house].filter((q): q is XY[] => !!q).map((q) => ringPts(q).map(T));
    const clear = (b: Box) => {
      for (let i = 0; i <= 4; i++) for (let j = 0; j <= 2; j++) {
        const pt: XY = [b.x0 + ((b.x1 - b.x0) * i) / 4, b.y0 + ((b.y1 - b.y0) * j) / 2];
        if (solid.some((q) => insideRing(pt, q))) return false;
      }
      return !solid.some((q) => q.some((v) => v[0] > b.x0 && v[0] < b.x1 && v[1] > b.y0 && v[1] < b.y1)) && !overlaps(b, taken);
    };
    for (const alt of alts) {
      const { w, h } = dims(alt);
      let found: Box | null = null, bestD = Infinity;
      for (let y = 2; y + h <= H - 2; y += 4) for (let x = 2; x + w <= W - 2; x += 4) {
        const bx = { x0: x, x1: x + w, y0: y, y1: y + h };
        const d = Math.hypot(x + w / 2 - c[0], y + h / 2 - c[1]);
        if (d < bestD && inParcel(bx) && clear(bx)) { bestD = d; found = bx; }
      }
      if (found) {
        const q = closestOnRing([(found.x0 + found.x1) / 2, (found.y0 + found.y1) / 2], scr);
        const e = closestOnBox(q, found);
        return `<path d="M${f1(e[0])} ${f1(e[1])} L${f1(q[0])} ${f1(q[1])}" stroke="${C.ink2}" stroke-width="1"/>` + draw(alt, found, false);
      }
    }
    const last = cands.find((k) => inDrawing(k.b) && !overlaps(k.b, avoid)) ?? cands[0];
    return draw(last.lines, last.b, false);
  }
  function draw(lines: Line[], b: Box, inside: boolean) {
    taken.push(b);
    const x = (b.x0 + b.x1) / 2;
    let yy = b.y0 + 1;
    const texts = lines.map((l) => { yy += l.size * 1.15; const el = `<text x="${f1(x)}" y="${f1(yy)}" font-size="${f1(l.size)}" font-weight="${l.bold ? 800 : 400}" fill="${inside ? l.fill : (l.bold ? C.ink : C.ink2)}" text-anchor="middle" ${FONT}>${esc(l.t)}</text>`; yy += l.size * 0.15; return el; }).join("");
    return (inside ? "" : bg(b)) + texts;
  }
  const big = offer ? 1 : 1.45;
  if (fp) {
    const title: Line = { t: o.flatTitle, size: 13 * big, bold: true, fill: C.ink };
    const det = o.flatDetail.split(" · ").map((t) => ({ t, size: 11 * big * (offer ? 1 : 0.9), bold: false, fill: C.ink }));
    // "New" / "3-bed" on two lines fits a narrow footprint
    const words = o.flatTitle.split(" ").map((t) => ({ ...title, t }));
    const alts: Line[][] = [];
    for (const k of [1, 0.85, 0.72]) {
      const sc = (l: Line): Line => ({ ...l, size: l.size * k });
      alts.push([sc(title), sc({ ...det[0], t: o.flatDetail })], [sc(title), ...det.map(sc)], [...words.map(sc), ...det.map(sc)]);
    }
    out.push(place(fp, alts));
  }
  if (house) {
    const lines: Line[] = offer
      ? [{ t: "Main house", size: 14, bold: true, fill: C.ink }, { t: "stays as is", size: 11, bold: false, fill: C.ink2 }]
      : [{ t: "Your house", size: 20, bold: true, fill: C.ink }];
    out.push(place(house, [lines, lines.map((l) => ({ ...l, size: l.size * 0.8 })), lines.map((l) => ({ ...l, size: l.size * 0.65 }))]));
  }
  out.push(...lineLabels);

  if (offer) {
    // north arrow, rotated with the drawing
    const nx = -Math.sin(th), ny = Math.cos(th); // world north after rotation
    const ang = (Math.atan2(nx, ny) * 180) / Math.PI; // clockwise from page-up
    out.push(`<g transform="translate(${W - 28},${30})"><g transform="rotate(${ang.toFixed(1)})"><path d="M0 -10 L-6 6 L0 2 L6 6 Z" fill="${C.ink}"/></g><text y="-16" font-size="11" font-weight="700" fill="${C.ink}" text-anchor="middle" ${FONT}>N</text></g>`);
    // scale bar: a round length close to 110 px
    const m = [2, 5, 10, 20, 25, 50, 100].reduce((a, b) => (Math.abs(b * s - 110) < Math.abs(a * s - 110) ? b : a));
    const x0 = box.l, x1 = box.l + m * s, y0 = H - 26;
    out.push(`<path d="M${x0} ${y0} H${f1(x1)}" stroke="${C.ink}" stroke-width="1.5"/><path d="M${x0} ${y0 - 5} V${y0 + 5} M${f1((x0 + x1) / 2)} ${y0 - 3} V${y0 + 3} M${f1(x1)} ${y0 - 5} V${y0 + 5}" stroke="${C.ink}" stroke-width="1.5"/>`);
    out.push(`<text x="${x0}" y="${y0 + 18}" font-size="10" fill="${C.ink2}" ${FONT}>0</text><text x="${f1(x1)}" y="${y0 + 18}" font-size="10" fill="${C.ink2}" text-anchor="middle" ${FONT}>${m} m</text>`);
    const lx = Math.max(x1 + 60, box.l + 180);
    out.push(`<rect x="${f1(lx)}" y="${y0 - 8}" width="14" height="10" fill="none" stroke="${C.setback}" stroke-dasharray="3 2"/><text x="${f1(lx + 20)}" y="${y0 + 1}" font-size="10" fill="${C.ink2}" ${FONT}>2 m setback line</text>`);
  } else {
    out.push(`<text x="${W / 2}" y="${H - 10}" font-size="14" fill="${C.ink2}" text-anchor="middle" ${FONT}>Dashed line: 2 m from every boundary</text>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Site plan: main house, new granny flat and 2 metre setbacks">${out.join("")}</svg>`;
}
