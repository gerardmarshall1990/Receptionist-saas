/**
 * Address helpers shared by search, the list view's street filter and the closer app.
 *
 *   normaliseAddress("2/14 Gardner Ave, New Lynn")  -> "2 14 gardner avenue new lynn"
 *     The search key: lower case, macrons dropped, punctuation -> space (so "2/14", "2-14" and "Unit 2 14" all
 *     read "2 14"), a trailing "Auckland" and postcode dropped, unit/flat/apt dropped before a number, and street-type
 *     abbreviations expanded (St -> street, Ave -> avenue, Rd -> road, Mt -> mount ...). Typos are left to the
 *     trigram match in Postgres. SQL twin: public.hq_norm_address() in migration 20261228000011_search.sql;
 *     tests/db/search.test.ts checks the two agree on every address in the test set.
 *
 *   streetOf("2/14 Gardner Avenue New Lynn Auckland 0600", "New Lynn") -> "Gardner Avenue"
 *     With the suburb (preferred: exact): drops a trailing Auckland/postcode and the suburb, then the house/unit number.
 *     Without it (or when the address doesn't end with that suburb): drops the house/unit number, then keeps words up to the first street-type word after the first word
 *     (Street, Road, Avenue ...), plus a trailing North/South/East/West when nothing follows it. The scanner's
 *     addresses carry the suburb with no comma ("16 Hope Place Otara Auckland 2023"), so the type word is what
 *     separates street from suburb. With a comma, everything before it is the street. No type word -> all words
 *     after the number. SQL twin: public.hq_street_of().
 */

/** abbreviation -> full word (lower case), used by normaliseAddress and to tidy streetOf's type word */
export const ABBREVIATIONS: Record<string, string> = {
  st: "street", str: "street", rd: "road", ave: "avenue", av: "avenue", avn: "avenue", dr: "drive", drv: "drive",
  pl: "place", cres: "crescent", cr: "crescent", crs: "crescent", cresc: "crescent", tce: "terrace", terr: "terrace",
  cl: "close", hwy: "highway", pde: "parade", ln: "lane", ct: "court", crt: "court", gr: "grove", gv: "grove",
  grv: "grove", mt: "mount", sq: "square", blvd: "boulevard", esp: "esplanade", hts: "heights", wy: "way",
  cir: "circle", gdns: "gardens", prom: "promenade", pt: "point", nth: "north", sth: "south", ext: "extension",
  upr: "upper", lwr: "lower", pkwy: "parkway", qy: "quay", rse: "rise", trk: "track", wk: "walk", lp: "loop",
};

/** street-type words that end a street name (full words; abbreviations map onto these) */
export const STREET_TYPES = new Set([
  "street", "road", "avenue", "drive", "place", "crescent", "terrace", "close", "highway", "parade", "lane", "court",
  "grove", "way", "rise", "glade", "mews", "square", "esplanade", "boulevard", "track", "walk", "quay", "loop",
  "circle", "common", "promenade", "row", "parkway", "causeway", "link", "motorway",
]);
const DIRECTIONS = new Set(["north", "south", "east", "west", "extension", "upper", "lower"]);
const DROP_WORDS = new Set(["unit", "flat", "apt", "apartment"]);

const MACRONS: Record<string, string> = { "ā": "a", "ē": "e", "ī": "i", "ō": "o", "ū": "u" };

/** The search key (see the file comment). */
export function normaliseAddress(q: string): string {
  let s = (q ?? "").toLowerCase().replace(/[āēīōū]/g, (c) => MACRONS[c]);
  s = s.replace(/[^a-z0-9]+/g, " ").trim();
  s = s.replace(/ auckland( [0-9]{4})?$/, "").replace(/ [0-9]{4}$/, "");
  const w = s.split(" ").filter(Boolean);
  return w.filter((x, i) => !(DROP_WORDS.has(x) && /[0-9]/.test(w[i + 1] ?? ""))).map((x) => ABBREVIATIONS[x] ?? x).join(" ");
}

const typeWord = (w: string) => { const l = w.toLowerCase().replace(/\.$/, ""); return ABBREVIATIONS[l] ?? l; };
const title = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

/** Address without the trailing ", Auckland 0600" / " 0600". */
function trimTail(a: string): string {
  return (a ?? "").replace(/\s+/g, " ").trim().replace(/,?\s*auckland(\s+[0-9]{4})?$/i, "").replace(/,?\s+[0-9]{4}$/, "").trim();
}

/** Words after the house / unit number ("2/14", "3-7", "103G", "Unit 2 14", "Flat 3, 12"). */
function afterNumber(words: string[]): string[] {
  let i = 0;
  while (i < words.length - 1) {
    const w = words[i].toLowerCase().replace(/[,.]$/, "");
    if (/\d/.test(w) || (DROP_WORDS.has(w) && /\d/.test(words[i + 1]))) { i++; continue; }
    break;
  }
  return words.slice(i);
}

/** "2/14 Gardner Avenue New Lynn Auckland 0600" -> "Gardner Avenue" (see the file comment). */
export function streetOf(address: string, suburb?: string | null): string {
  if (suburb) {
    const short = shortAddress(address, suburb);
    if (short !== trimTail(address)) return streetOfWords(afterNumber(short.split(" ").filter(Boolean)), true);
  }
  const s = trimTail(address);
  const comma = s.indexOf(",");
  if (comma >= 0) {
    return streetOfWords(afterNumber(s.slice(0, comma).trim().split(" ").filter(Boolean)), true);
  }
  return streetOfWords(afterNumber(s.split(" ").filter(Boolean)), false);
}

function streetOfWords(w: string[], whole: boolean): string {
  if (whole) {
    if (w.length) w[w.length - 1] = tidyType(w[w.length - 1]);
    return w.join(" ");
  }
  for (let i = 1; i < w.length; i++) {
    if (!STREET_TYPES.has(typeWord(w[i]))) continue;
    const out = w.slice(0, i + 1);
    out[i] = tidyType(w[i]);
    if (i + 2 === w.length && DIRECTIONS.has(w[i + 1].toLowerCase())) out.push(w[i + 1]);
    return out.join(" ");
  }
  return w.join(" ");
}

/** "Ave" / "ave." -> "Avenue"; a full word keeps its own spelling. */
function tidyType(w: string): string {
  const l = w.toLowerCase().replace(/\.$/, "");
  return ABBREVIATIONS[l] && STREET_TYPES.has(ABBREVIATIONS[l]) ? title(ABBREVIATIONS[l]) : w.replace(/\.$/, "");
}

/** "2/14 Gardner Avenue New Lynn Auckland 0600" + "New Lynn" -> "2/14 Gardner Avenue" (falls back to the trimmed address). */
export function shortAddress(address: string, suburb?: string | null): string {
  const s = trimTail(address);
  if (suburb) {
    const re = new RegExp(`,?\\s+${suburb.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
    const out = s.replace(re, "").trim();
    if (out) return out;
  }
  return s;
}

/** House number part of an address ("2/14", "3-7", "103G"), or "" */
export function houseNumber(address: string): string {
  const w = trimTail(address).split(" ");
  const out: string[] = [];
  for (let i = 0; i < w.length; i++) {
    const x = w[i];
    if (/\d/.test(x) || (DROP_WORDS.has(x.toLowerCase()) && /\d/.test(w[i + 1] ?? ""))) out.push(x.replace(/,$/, "")); else break;
  }
  return out.filter((x) => !DROP_WORDS.has(x.toLowerCase())).join(" ");
}

/** The query without a leading house/unit number: "30 gardner avenue" -> "gardner avenue" (input already normalised). */
export function withoutNumber(key: string): string {
  const w = key.split(" ");
  let i = 0;
  while (i < w.length && /\d/.test(w[i])) i++;
  return w.slice(i).join(" ");
}

/**
 * NZ phone digits for matching: non-digits dropped, +64 / 64 / 0064 -> 0. "+64 21 123 4567" -> "0211234567".
 * SQL twin: public.hq_norm_phone().
 */
export function normalisePhone(p: string): string {
  let d = (p ?? "").replace(/\D/g, "");
  if (d.startsWith("0064")) d = "0" + d.slice(4);
  else if (d.startsWith("64") && d.length >= 9) d = "0" + d.slice(2);
  return d;
}

/**
 * Suburb names for the filter list: one entry per suburb whatever its capitals ("PUKEKOHE" and "Pukekohe" are the same
 * place). Keeps the spelling with lower-case letters when there is one, else title case; sorted.
 */
export function uniqueSuburbs(names: (string | null | undefined)[]): string[] {
  const byKey = new Map<string, string>();
  for (const n of names) {
    if (!n) continue;
    const k = n.toLowerCase(), cur = byKey.get(k);
    if (!cur || (cur === cur.toUpperCase() && n !== n.toUpperCase())) byKey.set(k, n);
  }
  return [...byKey.values()].map((n) => (n === n.toUpperCase() ? titleCase(n) : n)).sort((a, b) => a.localeCompare(b, "en-NZ"));
}

/** "AUCKLAND AIRPORT" -> "Auckland Airport" (each word, and after a hyphen or apostrophe, as Postgres initcap) */
export function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[^\p{L}\p{N}])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase());
}
