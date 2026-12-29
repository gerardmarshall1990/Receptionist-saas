import { describe, expect, it } from "vitest";
import { buildRows, clickSort, COL_KEYS, COLUMNS, DEFAULT_COLS, parseCols, parseSort, rowsToCsv, sortRows, sortToString, type ListRow } from "../lib/listColumns";
import { parsePoints } from "../lib/points";
import { summarise, median } from "../lib/summary";
import { paramsFromState, stateFromParams, viewHref } from "../lib/views";

const row = (o: Partial<ListRow>): ListRow => ({
  id: "x", address: null, suburb: "S", area: "A", tier: 1, best: null, net: null, surplus: null, monthly: null, rent: null, cost: null,
  m2: 500, crane: false, ipa: false, score: null, status: "new", closer: null, territory: null, last: null, door: null, t2: null, t2fails: null,
  visit: null, visitor: null, outcome: null, dist: null, distRef: null, acc: null, flag: null, ...o,
});
const rows = [
  row({ id: "a", address: "10 Bay Road", suburb: "Henderson", net: 50, score: 40, tier: 2 }),
  row({ id: "b", address: "2 Bay Road", suburb: "Avondale", net: null, score: 0, tier: 1 }),
  row({ id: "c", address: "1 Ash Street", suburb: "Henderson", net: 120, score: 80, tier: 1 }),
  row({ id: "d", address: null, suburb: "Avondale", net: 50, score: 60, tier: 1 }),
];
const order = (r: ListRow[]) => r.map((x) => x.id);

describe("list sorting", () => {
  it("sorts one column either way with empty values last", () => {
    expect(order(sortRows(rows, [{ key: "net", dir: "desc" }]))).toEqual(["c", "a", "d", "b"]);
    expect(order(sortRows(rows, [{ key: "net", dir: "asc" }]))).toEqual(["a", "d", "c", "b"]);
    expect(order(sortRows(rows, [{ key: "address", dir: "asc" }]))).toEqual(["c", "b", "a", "d"]); // numeric-aware: 2 before 10
    expect(order(sortRows(rows, [{ key: "address", dir: "desc" }]))).toEqual(["a", "b", "c", "d"]);
  });
  it("multi-column: later keys break ties", () => {
    expect(order(sortRows(rows, [{ key: "suburb", dir: "asc" }, { key: "score", dir: "desc" }]))).toEqual(["d", "b", "c", "a"]);
    expect(order(sortRows(rows, [{ key: "net", dir: "desc" }, { key: "score", dir: "asc" }]))).toEqual(["c", "a", "d", "b"]);
    expect(order(sortRows(rows, [{ key: "tier", dir: "asc" }, { key: "net", dir: "desc" }]))).toEqual(["c", "d", "b", "a"]);
  });
  it("is stable and doesn't mutate its input", () => {
    const copy = rows.slice();
    expect(order(sortRows(rows, []))).toEqual(["a", "b", "c", "d"]);
    sortRows(rows, [{ key: "net", dir: "desc" }]);
    expect(rows).toEqual(copy);
  });
  it("parses and prints sort strings; unknown columns dropped", () => {
    expect(parseSort("net:desc,score,zzz:asc,net:asc")).toEqual([{ key: "net", dir: "desc" }, { key: "score", dir: "asc" }]);
    expect(sortToString(parseSort("net:desc,score:asc"))).toBe("net:desc,score:asc");
    expect(parseSort(null)).toEqual([]);
  });
  it("header clicks: click sorts alone / flips; shift-click adds or flips a key", () => {
    expect(clickSort([], "net", false)).toEqual([{ key: "net", dir: "desc" }]); // numbers start biggest first
    expect(clickSort([], "address", false)).toEqual([{ key: "address", dir: "asc" }]);
    expect(clickSort([{ key: "net", dir: "desc" }], "net", false)).toEqual([{ key: "net", dir: "asc" }]);
    const two = clickSort([{ key: "net", dir: "desc" }], "suburb", true);
    expect(two).toEqual([{ key: "net", dir: "desc" }, { key: "suburb", dir: "asc" }]);
    expect(clickSort(two, "suburb", true)).toEqual([{ key: "net", dir: "desc" }, { key: "suburb", dir: "desc" }]);
    expect(clickSort(two, "score", false)).toEqual([{ key: "score", dir: "desc" }]);
  });
});

describe("columns", () => {
  it("has every column the owner asked for", () => {
    expect(COLUMNS.map((c) => c.key)).toEqual([...COL_KEYS]);
    expect(COL_KEYS).toEqual(expect.arrayContaining(["address", "suburb", "area", "tier", "best", "net", "surplus", "monthly", "rent", "cost", "m2", "crane", "ipa", "score", "status", "closer", "territory", "last"]));
  });
  it("parses the cols param (defaults when empty or all unknown)", () => {
    expect(parseCols("address,net,nope,net")).toEqual(["address", "net"]);
    expect(parseCols("")).toEqual(DEFAULT_COLS);
    expect(parseCols("nope")).toEqual(DEFAULT_COLS);
  });
  it("builds rows with names for closer (direct or territory's) and territory", () => {
    const pts = parsePoints([["1", 0, 0, 1, "knocked", "T1", null, "Henderson", "Henderson", true, false, false, false, false, 1766361600, 700, 900, 600, true, false, "both", 50, 5, []]]);
    const r = buildRows(pts, {
      addresses: new Map([["1", "30 Gardner Avenue"]]), territoryCloser: new Map([["T1", "C1"]]),
      closerName: new Map([["C1", "Alice"]]), territoryName: new Map([["T1", "West"]]),
    })[0];
    expect(r).toMatchObject({ id: "1", address: "30 Gardner Avenue", closer: "Alice", territory: "West", status: "knocked", score: null });
  });
});

describe("csv export", () => {
  it("writes exactly the visible columns, in order, with on-screen headers and plain values", () => {
    const r = [row({ id: "a", address: "10 Bay Road, Henderson", net: 50.4, cost: 312345.67, crane: true, tier: 2, status: "no_answer", last: 1766361600, best: "3bed", monthly: 220 })];
    expect(rowsToCsv(r, ["address", "tier", "best", "net", "monthly", "cost", "crane", "status", "last"])).toBe(
      "Address,Tier,Best option,Net $/wk (after running costs),Monthly net,All-in cost,Crane,Status,Last activity\n" +
      '"10 Bay Road, Henderson",Tier 2,3-bed,50,220,312346,Yes,No answer,2025-12-22\n');
  });
  it("blank cells for missing figures", () => {
    expect(rowsToCsv([row({ net: null, closer: null })], ["net", "closer"])).toBe("Net $/wk (after running costs),Closer\n,\n");
  });
});

describe("summary", () => {
  it("median of odd, even and empty lists", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([-10, 5])).toBe(-2.5);
    expect(median([])).toBeNull();
  });
  it("counts, tier split, average/median net, knocked %, leads, visits, signed", () => {
    const pts = parsePoints([
      ["1", 0, 0, 1, "new", null, null, "A", "S", true, false, false, false, false, null, 700, 1100, 600, true, false, "both", 100, 5, []],
      ["2", 0, 0, 2, "new", null, null, "A", "S", true, false, false, false, false, null, 700, 1100, 600, true, false, "both", 100, 5, []],
      ["3", 0, 0, 1, "new", null, null, "A", "S", true, false, false, false, false, null, 700, 1100, 600, true, false, "both", 100, 5, []],
      ["4", 0, 0, 2, "new", null, null, "A", "S", true, false, false, false, false, null, 700, 1100, 600, true, false, "both", 100, 5, []],
    ]);
    const metrics = new Map([["1", { net: 100 }], ["2", { net: -20 }], ["3", { net: 40 }], ["4", { net: null }]].map(([k, v]) => [k, v])) as never;
    const extras = new Map([
      ["1", { sources: ["qr"], leads: 2, visits: 1, signed: true, knocked: true }],
      ["3", { sources: [], leads: 0, visits: 0, signed: false, knocked: true }],
    ]);
    const s = summarise(pts, metrics, extras);
    expect(s).toMatchObject({ sites: 4, t1: 2, t2: 2, avgNet: 40, medianNet: 40, knocked: 2, knockedPct: 50, leads: 2, visits: 1, signed: 1 });
    expect(summarise([], metrics, extras)).toMatchObject({ sites: 0, avgNet: null, medianNet: null, knockedPct: null });
  });
});

describe("saved view state", () => {
  it("is the /map query (minus site) as an object, and back", () => {
    const sp = new URLSearchParams("view=list&tier=1&street=Gardner%20Avenue&sort=net:desc&cols=address,net&heat=1&site=ABC&junk=1");
    const st = stateFromParams(sp);
    expect(st).toEqual({ view: "list", tier: "1", street: "Gardner Avenue", sort: "net:desc", cols: "address,net", heat: "1" });
    expect(paramsFromState(st).get("street")).toBe("Gardner Avenue");
    expect(viewHref(st)).toBe("/map?street=Gardner+Avenue&tier=1&view=list&sort=net%3Adesc&cols=address%2Cnet&heat=1");
    expect(viewHref({})).toBe("/map");
    expect(stateFromParams(new URLSearchParams(viewHref(st).split("?")[1]))).toEqual(st);
  });
});
