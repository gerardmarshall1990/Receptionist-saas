"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { nzd, signedNzd } from "@/lib/finance";
import { clickSort, COLUMN, COLUMNS, DEFAULT_COLS, outcomeText, type ColKey, type ListRow, type SortKey } from "@/lib/listColumns";
import { t2Label } from "@/lib/tier2";
import { STATUS_LABEL } from "@/lib/types";
import { shortAddress } from "@/lib/address";
import { useFitViewport } from "./useFitViewport";
import { KNOCK_DEFAULTS, nzShort, type KnockSettings } from "@/lib/knock";
import KnockBadge from "@/components/map/KnockBadge";
import { statusColour } from "@/components/map/colours";

const PAGE_SIZES = [50, 100, 250];


function cell(k: ColKey, r: ListRow, knock: KnockSettings): React.ReactNode {
  switch (k) {
    case "address": return r.address ? <b>{shortAddress(r.address, r.suburb)}</b> : <span className="muted">…</span>;
    case "tier": return <span className={`chip ${r.tier === 1 ? "t1" : "t2"}`}>Tier {r.tier}</span>;
    case "best": return r.best ? `${r.best[0]}-bed` : <span className="muted">—</span>;
    case "net": case "surplus": return <span style={{ color: (r[k] ?? 0) < 0 ? "var(--coral-dark)" : undefined }}>{r[k] == null ? "—" : signedNzd(Math.round(r[k] as number))}</span>;
    case "monthly": return r.monthly == null ? "—" : `${signedNzd(r.monthly)}/mo`;
    case "rent": return nzd(r.rent);
    case "cost": return nzd(r.cost);
    case "m2": return Math.round(r.m2).toLocaleString();
    case "crane": return r.crane ? <span className="chip coral">Crane</span> : <span className="muted">—</span>;
    case "ipa": return r.ipa ? "Yes" : <span className="muted">No</span>;
    case "score": return r.score == null ? "—" : (
      <span className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
        <span className="bar" style={{ width: 40, height: 6 }}><div style={{ width: `${r.score}%`, height: 6, background: "var(--green)" }} /></span>{r.score}
      </span>);
    case "status": return STATUS_LABEL[r.status] ?? r.status;
    case "closer": return r.closer ?? <span className="muted">—</span>;
    case "territory": return r.territory ?? <span className="muted">—</span>;
    case "last": case "door": return r[k] == null ? <span className="muted">{k === "door" ? "Never" : "—"}</span> : new Date((r[k] as number) * 1000).toLocaleDateString("en-NZ", { day: "numeric", month: "short", year: "2-digit" });
    case "t2": {
      const l = t2Label(r.t2);
      if (!l) return <span className="muted" title={r.tier === 2 ? "Not worked out yet" : undefined}>—</span>;
      return <>{l}{r.t2fails != null && r.t2fails > 1 && <span className="muted"> · fails {r.t2fails}</span>}</>;
    }
    case "visit": return r.visit == null ? <span className="muted">Not visited</span> : nzShort(r.visit);
    case "visitor": return r.visitor ?? <span className="muted">—</span>;
    case "outcome": return r.outcome ? <span className="row" style={{ gap: 6 }}><span className="dot" style={{ background: statusColour(r.outcome) }} />{outcomeText(r.outcome)}</span> : <span className="muted">—</span>;
    case "dist": return r.visit == null ? <span className="muted">—</span> : <KnockBadge m={r.dist} acc={r.acc} refTo={r.distRef} s={knock} short />;
    default: return String(r[k as keyof ListRow] ?? "");
  }
}

/** The sortable, paginated site table. Rows arrive filtered and sorted; selection is shared with the map. */
export default function ListView({ rows, cols, sort, onSort, onCols, selected, setSelected, focused, onOpen, onExport, exporting, knock = KNOCK_DEFAULTS }: {
  rows: ListRow[]; cols: ColKey[]; sort: SortKey[]; onSort(s: SortKey[]): void; onCols(c: ColKey[]): void;
  selected: Set<string>; setSelected(s: Set<string>): void; focused: string | null; onOpen(id: string): void;
  onExport(): void; exporting: boolean;
  /** knock check thresholds (Settings) for the Distance from house column */
  knock?: KnockSettings;
}) {
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(100);
  const [chooser, setChooser] = useState(false);
  const chooserRef = useRef<HTMLDivElement>(null);
  const chooserPop = useRef<HTMLDivElement>(null);
  useFitViewport(chooserPop, chooser);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  useEffect(() => { setPage(0); }, [rows.length, sort, size]);
  useEffect(() => {
    if (!chooser) return;
    const close = (e: MouseEvent) => { if (chooserRef.current && !chooserRef.current.contains(e.target as Node)) setChooser(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setChooser(false); };
    document.addEventListener("mousedown", close); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [chooser]);
  const p = Math.min(page, pages - 1);
  const slice = useMemo(() => rows.slice(p * size, p * size + size), [rows, p, size]);
  const allOnPage = slice.length > 0 && slice.every((r) => selected.has(r.id));
  const toggleRow = (id: string) => { const s = new Set(selected); if (s.has(id)) s.delete(id); else s.add(id); setSelected(s); };
  const togglePage = () => {
    const s = new Set(selected);
    for (const r of slice) if (allOnPage) s.delete(r.id); else s.add(r.id);
    setSelected(s);
  };
  const sortIdx = (k: ColKey) => sort.findIndex((s) => s.key === k);
  const toggleCol = (k: ColKey) => {
    const next = cols.includes(k) ? cols.filter((c) => c !== k) : COLUMNS.map((c) => c.key).filter((c) => c === k || cols.includes(c));
    onCols(next.length ? next : [...DEFAULT_COLS]);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <div className="spread small" style={{ padding: "8px 16px", flexWrap: "wrap", gap: 8, background: "var(--white)", borderBottom: "1px solid var(--line)" }}>
        <span className="muted">
          {sort.length > 0
            ? <>Sorted by {sort.map((s, i) => <b key={s.key}>{i ? ", then " : ""}{COLUMN[s.key].label} {s.dir === "desc" ? "↓" : "↑"}</b>)} · shift-click a header to add a sort key</>
            : "Click a header to sort; shift-click to add a second sort key"}
        </span>
        <div className="row" style={{ gap: 6 }}>
          <div ref={chooserRef} style={{ position: "relative" }}>
            <button className="btn sm" aria-expanded={chooser} onClick={() => setChooser(!chooser)}>Columns ({cols.length})</button>
            {chooser && (
              <div ref={chooserPop} className="card popover" role="group" aria-label="Columns" style={{ right: 0, top: 44, width: 260, padding: 10, maxHeight: 420, overflowY: "auto" }}>
                {COLUMNS.map((c) => (
                  <label key={c.key} className="row small" style={{ gap: 8, padding: "4px 4px", cursor: "pointer" }}>
                    <input type="checkbox" checked={cols.includes(c.key)} onChange={() => toggleCol(c.key)} /> {c.label}
                  </label>))}
                <button className="btn ghost sm" onClick={() => onCols([...DEFAULT_COLS])}>Reset columns</button>
              </div>)}
          </div>
          <button className="btn sm" onClick={onExport} disabled={exporting || rows.length === 0} title="Every filtered row, the visible columns, in this order">
            {exporting ? "Preparing…" : `Export CSV (${rows.length.toLocaleString()})`}
          </button>
        </div>
      </div>
      <div style={{ flex: 1, overflow: "auto", minHeight: 0, background: "var(--white)" }}>
        <table className="data" style={{ fontSize: 13 }}>
          <thead style={{ position: "sticky", top: 0, background: "var(--white)", zIndex: 2 }}>
            <tr>
              <th style={{ width: 34, cursor: "default" }}>
                <input type="checkbox" aria-label="Select every row on this page" checked={allOnPage} onChange={togglePage} />
              </th>
              {cols.map((k) => {
                const i = sortIdx(k);
                const c = COLUMN[k];
                return (
                  <th key={k} className={c.num ? "r" : ""} aria-sort={i < 0 ? "none" : sort[i].dir === "asc" ? "ascending" : "descending"}
                    onClick={(e) => onSort(clickSort(sort, k, e.shiftKey))} title="Click to sort; shift-click to add as another sort key">
                    {c.label}{i >= 0 && <> {sort[i].dir === "desc" ? "↓" : "↑"}{sort.length > 1 && <sup>{i + 1}</sup>}</>}
                  </th>);
              })}
            </tr>
          </thead>
          <tbody>
            {slice.map((r) => (
              <tr key={r.id} onClick={() => onOpen(r.id)} style={{ cursor: "pointer", background: r.id === focused ? "var(--coral-soft)" : undefined }}>
                <td onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" aria-label="Select site" checked={selected.has(r.id)} onChange={() => toggleRow(r.id)} />
                </td>
                {cols.map((k) => <td key={k} className={COLUMN[k].num ? "r num" : ""} style={{ whiteSpace: k === "address" ? "normal" : "nowrap" }}>{cell(k, r, knock)}</td>)}
              </tr>))}
          </tbody>
        </table>
        {rows.length === 0 && <div className="empty">No sites match these filters.</div>}
      </div>
      <div className="spread small" style={{ padding: "8px 16px", background: "var(--white)", borderTop: "1px solid var(--line)", flexWrap: "wrap", gap: 8 }}>
        <span className="muted">
          {rows.length ? `${(p * size + 1).toLocaleString()}–${Math.min(rows.length, (p + 1) * size).toLocaleString()} of ${rows.length.toLocaleString()}` : "0 sites"}
        </span>
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          <select aria-label="Rows per page" value={size} onChange={(e) => setSize(Number(e.target.value))} style={{ width: "auto", minHeight: 32, padding: "4px 8px" }}>
            {PAGE_SIZES.map((n) => <option key={n} value={n}>{n} a page</option>)}
          </select>
          <button className="btn sm" disabled={p === 0} onClick={() => setPage(0)} aria-label="First page">«</button>
          <button className="btn sm" disabled={p === 0} onClick={() => setPage(p - 1)}>Previous</button>
          <span className="num">Page {p + 1} of {pages.toLocaleString()}</span>
          <button className="btn sm" disabled={p >= pages - 1} onClick={() => setPage(p + 1)}>Next</button>
          <button className="btn sm" disabled={p >= pages - 1} onClick={() => setPage(pages - 1)} aria-label="Last page">»</button>
        </div>
      </div>
    </div>
  );
}
