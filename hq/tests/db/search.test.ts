/**
 * Search (migration 20261228000011_search.sql) against a real Postgres: fuzzy address matching, street / suburb
 * groups, leads (admin vs closer), the scanned set and the admin override, recent searches, and that the SQL twins
 * of lib/address.ts and lib/finance.ts + lib/score.ts agree with the TypeScript.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, beforeAll } from "vitest";
import { ADMIN, ALICE, BOB, useTestDb } from "./harness";
import { normaliseAddress, streetOf } from "../../lib/address";
import { dealScore } from "../../lib/score";
import { siteNumbers, type FinanceSettings } from "../../lib/finance";
import { parseCsv } from "../../lib/siteCsv";

const h = useTestDb("search");
const as = (...a: Parameters<typeof h.as>) => h.as(...a);
const ALICE_T = "10000000-0000-0000-0000-000000000001";
const search = async (uid: string, q: string, mine = false) => (await as(uid, "select search_hq($1, $2) r", [q, mine]))[0].r;

// Gardner Avenue, New Lynn: 7 sites (5 Tier 1, 2 Tier 2), three of them in Alice's territory; 2 more in Avondale
const GARDNER = [
  ["G30", "30 Gardner Avenue New Lynn Auckland 0600", "New Lynn", "tier1", 700, 590, ALICE_T],
  ["G32", "32 Gardner Avenue New Lynn Auckland 0600", "New Lynn", "tier1", 650, 560, ALICE_T],
  ["G2_14", "2/14 Gardner Avenue New Lynn Auckland 0600", "New Lynn", "tier1", 720, 600, ALICE_T],
  ["G41", "41 Gardner Avenue New Lynn Auckland 0600", "New Lynn", "tier1", 600, null, null],
  ["G44", "44 Gardner Avenue New Lynn Auckland 0600", "New Lynn", "tier1", null, null, null],
  ["G45", "45 Gardner Avenue New Lynn Auckland 0600", "New Lynn", "tier2", 640, 540, null],
  ["G62", "62 Gardner Avenue New Lynn Auckland 0600", "New Lynn", "tier2", 610, 520, null],
  ["GA1", "5 Gardner Avenue Avondale Auckland 1026", "Avondale", "tier2", 600, 500, null],
  ["GA2", "7 Gardner Avenue Avondale Auckland 1026", "Avondale", "tier1", 600, 500, null],
] as const;

beforeAll(async () => {
  for (const [id, address, suburb, tier, r3, r2, terr] of GARDNER)
    await h.db.query(`insert into sites (site_id, address, suburb, tier, lat, lon, territory_id, fits_3bed, fits_2bed, rent_3bed_median, rent_2bed_median, site_m2, bonds_3bed)
      values ($1, $2, $3, $4, -36.91, 174.68, $5, true, true, $6, $7, 700, 40)`, [id, address, suburb, tier, terr, r3, r2]);
  await h.db.query(`insert into scanned_texts (id, text) values (1, 'West Auckland'), (2, 'Residential - Mixed Housing Suburban Zone'),
    (3, 'Freehold'), (4, '128400 Ranui North'), (5, 'SA2: House 3-bed, Ranui North, Q4 2025 (Oct-Dec) to Q3 2026 (Jul-Sep)')`);
  await h.db.query(`insert into scanned_sites (site_id, address, suburb, area_id, status, tier, lead_type, reason_codes, zone_id, title_id, sa2_id,
      site_m2, fits_3bed, fits_2bed, rent_3bed_median, rent_2bed_median, bonds_3bed, rent_3bed_src, lat, lon) values
    ('S77', '77 Nowhere Road Ranui Auckland 0612', 'Ranui', 1, 'fail', null, null, 'TITLE_CROSS_LEASE|EXISTING_SECOND_DWELLING', 2, 3, 4, 820, false, false, 700, 560, 30, 5, -36.86, 174.60),
    ('S79', '79 Nowhere Road Ranui Auckland 0612', 'Ranui', 1, 'review', null, null, 'SECOND_OUTLINE_REVIEW', 2, 3, 4, 700, false, false, 700, 560, 30, 5, -36.86, 174.60),
    ('A1', '1 Alice St', 'Henderson', 1, 'pass', 'tier1', 'FITS', null, 2, 3, 4, 700, true, true, 700, 560, 30, 5, -36.88, 174.63)`);
});

describe("address matching", () => {
  it("finds an address with an abbreviation, a typo or a unit number", async () => {
    expect((await search(ADMIN, "30 Gardner Ave")).sites[0].site_id).toBe("G30");
    expect((await search(ADMIN, "30 gardnr avenue")).sites[0].site_id).toBe("G30");
    expect((await search(ADMIN, "1 Alice Street")).sites[0].site_id).toBe("A1");
    for (const q of ["2/14 Gardner Ave", "2-14 gardner avenue", "Unit 2 14 Gardner Ave", "flat 2, 14 gardner"])
      expect((await search(ADMIN, q)).sites[0].site_id, q).toBe("G2_14");
  });
  it("returns at most 8, with tier, status and closer", async () => {
    const r = await search(ADMIN, "gardner");
    expect(r.sites.length).toBe(8);
    const g30 = (await search(ADMIN, "30 gardner")).sites[0];
    expect(g30).toMatchObject({ site_id: "G30", tier: "tier1", status: "new", closer: "alice", suburb: "New Lynn" });
  });
  it("needs 2 characters and a signed-in active user", async () => {
    expect((await search(ADMIN, "g")).sites).toEqual([]);
    await expect(as(null, "select search_hq('gardner')")).rejects.toThrow(/permission denied/);
  });
  it("a closer only finds their own sites", async () => {
    const ids = (await search(ALICE, "gardner")).sites.map((s: { site_id: string }) => s.site_id).sort();
    expect(ids).toEqual(["G2_14", "G30", "G32"]);
    expect((await search(BOB, "gardner")).sites).toEqual([]);
    expect((await search(BOB, "1 alice st")).sites).toEqual([]);
  });
});

describe("street and suburb groups", () => {
  it("one group per street + suburb, counted by tier, top 5 by deal score", async () => {
    const r = await search(ADMIN, "gardner ave");
    const nl = r.streets.find((g: { suburb: string }) => g.suburb === "New Lynn");
    expect(nl).toMatchObject({ street: "Gardner Avenue", n: 7, t1: 5, t2: 2 });
    expect(nl.top).toHaveLength(5);
    const scores = nl.top.map((x: { score: number }) => x.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
    expect(nl.top.map((x: { site_id: string }) => x.site_id)).not.toContain("G44");   // no rent: score 0
    expect(r.streets.find((g: { suburb: string }) => g.suburb === "Avondale")).toMatchObject({ n: 2, t1: 1, t2: 1 });
  });
  it("the house number is ignored for the street group, typos are not fatal", async () => {
    expect((await search(ADMIN, "30 gardner avenue")).streets[0]).toMatchObject({ street: "Gardner Avenue" });
    expect((await search(ADMIN, "gardnr avenue")).streets.map((g: { suburb: string }) => g.suburb).sort()).toEqual(["Avondale", "New Lynn"]);
  });
  it("suburbs", async () => {
    const r = await search(ADMIN, "new lyn");
    expect(r.suburbs[0]).toMatchObject({ suburb: "New Lynn", n: 7, t1: 5, t2: 2 });
    expect((await search(ADMIN, "hendersn")).suburbs[0]).toMatchObject({ suburb: "Henderson", n: 2, t1: 2, t2: 0 });
  });
  it("a closer's groups count only their sites", async () => {
    const r = await search(ALICE, "gardner ave");
    expect(r.streets).toHaveLength(1);
    expect(r.streets[0]).toMatchObject({ suburb: "New Lynn", n: 3, t1: 3, t2: 0 });
    expect((await search(ALICE, "new lynn")).suburbs[0]).toMatchObject({ n: 3 });
    expect((await search(BOB, "new lynn")).suburbs).toEqual([]);
  });
});

describe("leads", () => {
  beforeAll(async () => {
    await h.db.query(`insert into leads (site_id, source, name, phone, assigned_closer) values
      ('A1', 'door', 'Mere Smith', '+64 21 555 1234', $1), ('B1', 'door', 'Mere Jones', '09 555 0123', $2)`, [ALICE, BOB]);
  });
  it("by name or phone in any NZ format; admin sees all, a closer only theirs", async () => {
    expect((await search(ADMIN, "mere")).leads.map((l: { name: string }) => l.name).sort()).toEqual(["Mere Jones", "Mere Smith"]);
    expect((await search(ADMIN, "mere smth")).leads.map((l: { name: string }) => l.name)).toEqual(["Mere Smith"]);
    expect((await search(ALICE, "mere")).leads.map((l: { name: string }) => l.name)).toEqual(["Mere Smith"]);
    expect((await search(BOB, "smith")).leads).toEqual([]);
    for (const q of ["021 555 1234", "0215551234", "+64215551234", "555 1234"])
      expect((await search(ADMIN, q)).leads.map((l: { name: string }) => l.name), q).toEqual(["Mere Smith"]);
    expect((await search(ADMIN, "mere", true)).leads).toEqual([]);   // p_mine: the admin's own leads only
  });
});

describe("not on the list", () => {
  it("looks in the scanned set only when no site matches the address", async () => {
    const r = await search(ADMIN, "77 nowhere rd");
    expect(r.sites).toEqual([]);
    expect(r.scanned[0]).toMatchObject({ site_id: "S77", status: "fail", reason_codes: "TITLE_CROSS_LEASE|EXISTING_SECOND_DWELLING",
      zone: "Residential - Mixed Housing Suburban Zone", area: "West Auckland", listed: false });
    expect((await search(ADMIN, "1 alice st")).scanned).toEqual([]);
    expect((await search(ADMIN, "zzqx")).scanned).toEqual([]);
  });
  it("tells a closer when the address is on the list in someone else's area", async () => {
    const r = await search(BOB, "1 alice st");
    expect(r.sites).toEqual([]);
    expect(r.scanned[0]).toMatchObject({ site_id: "A1", listed: true });
  });
  it("override: admin only, note required, logged, and the site joins the list with costs", async () => {
    const call = "select override_scanned_site($1, $2, $3, $4, $5) id";
    await expect(as(ALICE, call, ["S77", "tier1", "Checked: the 2nd dwelling is a garage", true, false])).rejects.toThrow(/only an admin/);
    await expect(as(ADMIN, call, ["S77", "tier1", "  ", true, false])).rejects.toThrow(/note is required/);
    await expect(as(ADMIN, call, ["S77", "tier3", "ok fine", true, false])).rejects.toThrow(/tier1 or tier2/);
    await expect(as(ADMIN, call, ["S77", "tier1", "ok fine", false, false])).rejects.toThrow(/at least one home/);
    await expect(as(ADMIN, call, ["A1", "tier1", "ok fine", true, true])).rejects.toThrow(/already on the list/);
    await expect(as(ADMIN, call, ["NOPE", "tier1", "ok fine", true, true])).rejects.toThrow(/not in the scanned set/);
    expect((await as(ADMIN, call, ["S77", "tier1", "Checked: the 2nd dwelling is a garage", true, false]))[0].id).toBe("S77");
    const [s] = (await h.db.query("select * from sites where site_id = 'S77'")).rows;
    expect(s).toMatchObject({ tier: "tier1", rules_status: "fail", fits_3bed: true, fits_2bed: false, status: "new", area: "West Auckland",
      zone: "Residential - Mixed Housing Suburban Zone", title_type: "Freehold", sa2: "128400 Ranui North",
      rent_3bed_source: "SA2: House 3-bed, Ranui North, Q4 2025 (Oct-Dec) to Q3 2026 (Jul-Sep)", tier1_3bed: true, street_name: "Nowhere Road" });
    expect(Number(s.rent_3bed_median)).toBe(700);
    const [a] = (await h.db.query("select type::text, note, closer_id from activities where site_id = 'S77'")).rows;
    expect(a.type).toBe("override");
    expect(a.closer_id).toBe(ADMIN);
    expect(a.note).toMatch(/^Override to Tier 1 \(scanner: Fail, TITLE_CROSS_LEASE\|EXISTING_SECOND_DWELLING; fits 3-bed\)\. Checked: the 2nd dwelling is a garage$/);
    // now an ordinary site: found by search, costed in SQL like any other
    expect((await search(ADMIN, "77 nowhere rd")).sites[0].site_id).toBe("S77");
    const [sc] = await as(ADMIN, "select sc.* from sites s cross join settings st cross join lateral hq_site_score(s, st) sc where s.site_id = 'S77'");
    expect(sc.best).toBe("3bed");
  });
  it("a closer can't log an override activity themselves", async () => {
    await expect(as(ALICE, "insert into activities (site_id, closer_id, type, note) values ('A1', $1, 'override', 'x')", [ALICE])).rejects.toThrow(/only an admin/);
  });
});

describe("recent searches", () => {
  it("keeps the last 10 per user, private to them", async () => {
    for (let i = 0; i < 12; i++) await as(ALICE, "select search_remember($1, $2, $3)", [`q${i}`, `label ${i}`, `/closer?site=A${i}`]);
    await as(ALICE, "select search_remember('q5', 'again', '/closer?site=A1')");
    const mine = await as(ALICE, "select q, label from search_recent order by created_at desc");
    expect(mine).toHaveLength(10);
    expect(mine[0]).toEqual({ q: "q5", label: "again" });
    expect(await as(BOB, "select q from search_recent")).toEqual([]);
    await expect(as(BOB, "insert into search_recent (user_id, q) values ($1, 'x')", [ALICE])).rejects.toThrow(/row-level security/);
    await expect(as(ALICE, "select search_remember('x', 'y', 'https://evil.example')")).rejects.toThrow(/check constraint/);
  });
});

describe("SQL twins agree with the TypeScript", () => {
  it("hq_norm_address / hq_street_of = normaliseAddress / streetOf", async () => {
    let addrs: [string, string][] = [
      ["2/14 Gardner Ave, New Lynn", "New Lynn"], ["Unit 2 14 Gardner Avenue", ""], ["71 Flat Bush Road Otara Auckland 2023", "Otara"],
      ["227 St Heliers Bay Road St Heliers Auckland 1071", "St Heliers"], ["13 Green Lane East Remuera Auckland 1050", "Remuera"],
      ["5 Great North Road East", ""], ["3 Māngere Rd", ""], ["122 Waipuna Road East PANMURE 1060", "Panmure"], ["", ""],
      ["15 Arklow Lane, Stanmore Bay 0932", "Stanmore Bay"], ["1/950 Whangaparaoa Road Manly 0930", "Manly"],
    ];
    const csv = path.join(__dirname, "../../../granny-site-finder/output/auckland_tier1_tier2_deduped.csv");
    if (fs.existsSync(csv)) {   // plus 3,000 real addresses
      const fd = fs.openSync(csv, "r"); const buf = Buffer.alloc(3_000_000); fs.readSync(fd, buf, 0, buf.length, 0); fs.closeSync(fd);
      const rows = parseCsv(buf.toString("utf8").split("\n").slice(0, 3000).join("\n"));
      const ai = rows[0].indexOf("address"), si = rows[0].indexOf("suburb");
      addrs = addrs.concat(rows.slice(1).map((r) => [r[ai], r[si]] as [string, string]));
    }
    const r = await h.db.query(`select a, s, hq_norm_address(a) n, hq_street_of(a, nullif(s, '')) st, hq_street_of(a) st0
      from unnest($1::text[], $2::text[]) x(a, s)`, [addrs.map((x) => x[0]), addrs.map((x) => x[1])]);
    for (const row of r.rows) {
      expect(row.n, row.a).toBe(normaliseAddress(row.a));
      expect(row.st, row.a).toBe(streetOf(row.a, row.s || null));
      expect(row.st0, row.a).toBe(streetOf(row.a));
    }
    expect(r.rows.length).toBeGreaterThan(10);
  });
  it("hq_site_score = dealScore / siteNumbers (best option, left after running costs)", async () => {
    // a spread of sites: crane, IPA, single service, missing rents, nothing fits, big and small sections
    const sets = [];
    for (let i = 0; i < 60; i++) sets.push([`Z${i}`, i % 7 !== 0, i % 5 !== 0, i % 3 === 0, i % 4 === 0, i % 6 === 0, i % 11 === 0 ? null : 520 + i * 7,
      i % 13 === 0 ? null : 470 + i * 5, 400 + i * 20, i * 3, i, ["both", "water", "wastewater"][i % 3]]);
    for (const z of sets)
      await h.db.query(`insert into sites (site_id, address, suburb, tier, fits_3bed, fits_2bed, crane_needed_3bed, crane_needed_2bed, ipa,
        rent_3bed_median, rent_2bed_median, site_m2, bonds_3bed, bonds_2bed, watercare_services) values ($1, $1 || ' Test Road', 'Testville', 'tier2', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`, z);
    await h.db.query("update settings set rate = 7.25, score_w_rent = 0, letting_fee_pct = 8, rent_factor_pct = 95 where id = 1");
    const st = (await h.db.query("select * from settings")).rows[0];
    for (const k of Object.keys(st)) if (typeof st[k] === "string" && st[k] !== "" && !Number.isNaN(Number(st[k]))) st[k] = Number(st[k]);
    const rows = (await h.db.query(`select s.*, sc.best as sbest, sc.net as snet, sc.score as sscore from sites s cross join settings st
      cross join lateral hq_site_score(s, st) sc where s.site_id like 'Z%' or s.site_id like 'G%'`)).rows;
    for (const r of rows) {
      for (const k of ["rent_3bed_median", "rent_2bed_median", "site_m2", "bonds_3bed", "bonds_2bed"]) if (r[k] != null) r[k] = Number(r[k]);
      const n = siteNumbers(r, st as FinanceSettings);
      expect(r.sbest, r.site_id).toBe(n.best);
      if (n.best) expect(r.snet, r.site_id).toBeCloseTo(n[n.best].net!, 6); else expect(r.snet).toBeNull();
      expect(r.sscore, r.site_id).toBe(dealScore(r, st).score);
    }
    expect(rows.length).toBe(70);   // 60 + 9 Gardner + G1
  });
});

describe("import-scanned.ts", () => {
  it("loads a subset, keeps one row per parcel (the HQ list's tier wins) and re-runs cleanly", async () => {
    const out = path.join(__dirname, "../../../granny-site-finder/output");
    if (!fs.existsSync(path.join(out, "henderson_leads.csv"))) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scan-"));
    const fd = fs.openSync(path.join(out, "henderson_leads.csv"), "r"); const buf = Buffer.alloc(400_000); fs.readSync(fd, buf, 0, buf.length, 0); fs.closeSync(fd);
    const rows = parseCsv(buf.toString("utf8")).slice(0, 101);           // header + 100 parcels (Tier 1 first)
    const head = rows[0], ti = head.indexOf("tier"), ii = head.indexOf("site_id");
    const line = (r: string[]) => r.map((v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(",");
    fs.writeFileSync(path.join(dir, "henderson_leads.csv"), rows.map(line).join("\n") + "\n");
    // West repeats the first two parcels: #1 with a different tier (Henderson's matches the HQ list -> kept),
    // #2 where West's tier matches the HQ list -> West's row wins; plus a fail-row copy of #3 under a new id
    const w1 = [...rows[1]]; w1[ti] = "tier2";
    const w2 = [...rows[2]]; w2[ti] = "tier2";
    const w3 = [...rows[3]]; w3[ii] = "W3"; w3[ti] = ""; w3[head.indexOf("status")] = "fail"; w3[head.indexOf("reason_codes")] = "COVERAGE_OVER";
    fs.writeFileSync(path.join(dir, "west_auckland_leads.csv"), [head, w1, w2, w3].map(line).join("\n") + "\n");
    fs.writeFileSync(path.join(dir, "hq.csv"), ["site_id,tier,area", `${rows[1][ii]},${rows[1][ti]},Henderson`, `${rows[2][ii]},tier2,Henderson`].join("\n") + "\n");
    const url = new URL(process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/postgres"); url.pathname = "/" + h.db.database;
    const run = () => execFileSync("npx", ["tsx", "scripts/import-scanned.ts", "--db", url.toString(), "--dir", dir, "--hq", path.join(dir, "hq.csv")],
      { cwd: path.join(__dirname, "../.."), encoding: "utf8" });
    const log = run();
    expect(log).toMatch(/103 rows read, 101 parcels/);
    run();                                                                 // idempotent
    const n = (await h.db.query("select count(*)::int n from scanned_sites where site_id not in ('S77', 'S79', 'A1')")).rows[0].n;
    expect(n).toBe(101);
    const t = (await h.db.query("select site_id, tier, status, reason_codes, (select text from scanned_texts where id = area_id) area from scanned_sites where site_id = any ($1)",
      [[rows[1][ii], rows[2][ii], "W3"]])).rows;
    const by = Object.fromEntries(t.map((r) => [r.site_id, r]));
    expect(by[rows[1][ii]]).toMatchObject({ tier: rows[1][ti] || null, area: "Henderson" });
    expect(by[rows[2][ii]]).toMatchObject({ tier: "tier2", area: "Henderson" });
    expect(by.W3).toMatchObject({ status: "fail", tier: null, reason_codes: "COVERAGE_OVER", area: "West Auckland" });
    fs.rmSync(dir, { recursive: true, force: true });
  }, 60000);
});
