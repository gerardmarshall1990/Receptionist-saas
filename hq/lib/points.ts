/** Compact map points from the map_points() RPC. */
export interface MapPoint {
  id: string; lat: number; lng: number; tier: 1 | 2; status: string; territory: string | null; closer: string | null;
  area: string; suburb: string; fits3: boolean; crane3: boolean; crane2: boolean; hasLead: boolean; dnk: boolean;
  last: number | null; m2: number; rent3: number | null; rent2: number | null; fits2: boolean; ipa: boolean;
}

export function parsePoints(raw: unknown[][]): MapPoint[] {
  return raw.map((p) => ({
    id: p[0] as string, lat: p[1] as number, lng: p[2] as number, tier: p[3] as 1 | 2, status: p[4] as string,
    territory: (p[5] as string) ?? null, closer: (p[6] as string) ?? null, area: p[7] as string, suburb: p[8] as string,
    fits3: Boolean(p[9]), crane3: Boolean(p[10]), crane2: Boolean(p[11]), hasLead: Boolean(p[12]), dnk: Boolean(p[13]),
    last: p[14] == null ? null : Number(p[14]), m2: Number(p[15]), rent3: p[16] == null ? null : Number(p[16]),
    rent2: p[17] == null ? null : Number(p[17]), fits2: p[18] == null ? true : Boolean(p[18]), ipa: Boolean(p[19]),
  }));
}

export interface MapFilters {
  q?: string; tier?: string; area?: string; suburb?: string; territory?: string; closer?: string; status?: string;
  fits3?: string; crane?: string; from?: string; to?: string; lead?: string;
}
export const FILTER_KEYS: (keyof MapFilters)[] = ["tier", "area", "suburb", "territory", "closer", "status", "fits3", "crane", "from", "to", "lead"];

export function applyFilters(points: MapPoint[], f: MapFilters): MapPoint[] {
  const from = f.from ? Date.parse(f.from) / 1000 : null;
  const to = f.to ? Date.parse(f.to) / 1000 + 86400 : null;
  const sub = f.suburb?.toLowerCase();
  return points.filter((p) =>
    (!f.tier || String(p.tier) === f.tier.replace("tier", "")) &&
    (!f.area || p.area === f.area) &&
    (!sub || p.suburb?.toLowerCase() === sub) &&
    (!f.territory || (f.territory === "none" ? !p.territory : p.territory === f.territory)) &&
    (!f.closer || (f.closer === "none" ? !p.closer : p.closer === f.closer)) &&
    (!f.status || p.status === f.status) &&
    (!f.fits3 || p.fits3 === (f.fits3 === "yes")) &&
    (!f.crane || (p.crane3 || p.crane2) === (f.crane === "yes")) &&
    (!f.lead || p.hasLead === (f.lead === "yes")) &&
    (from == null || (p.last != null && p.last >= from)) &&
    (to == null || (p.last != null && p.last < to)));
}
