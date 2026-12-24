/** Parse the scanner's CSV and map it onto the `sites` table (pure, unit-tested). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cur); cur = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else cur += c;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

const INT = new Set(["rank", "n_addresses", "nztm_x", "nztm_y"]);
const BOOL = /^((fits|rear_yard|crane_needed|tier1)_|ipa$)/;
const TEXT = new Set(["site_id", "area", "address", "suburb", "rules_status", "tier", "lead_type", "reason_codes", "reasons", "zone", "title_type",
  "legal_description", "outline_classes", "footprint_3bed", "footprint_2bed", "sa2", "rent_3bed_source", "rent_2bed_source", "geomaps", "satellite", "ipa_area", "ipa_source"]);

/** CSV header -> column: "3bed_clearance_m" -> "clearance_m_3bed", "status" -> "rules_status". */
export function columnName(h: string): string {
  const m = h.match(/^(3bed|2bed)_(.+)$/);
  if (m) return `${m[2]}_${m[1]}`;
  return h === "status" ? "rules_status" : h;
}

export function toValue(col: string, v: string): string | number | boolean | null {
  if (v === "" || v === "nan" || v === "NaN" || v === "None") return null;
  if (BOOL.test(col)) return v === "True" || v === "true" || v === "1";
  if (TEXT.has(col)) return v;
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  return INT.has(col) ? Math.round(n) : n;
}

export function mapRows(rows: string[][]): Record<string, unknown>[] {
  const head = rows[0].map(columnName);
  return rows.slice(1).map((r) => Object.fromEntries(head.map((c, i) => [c, toValue(c, r[i] ?? "")])));
}
