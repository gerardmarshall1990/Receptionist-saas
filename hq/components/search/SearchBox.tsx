"use client";
/**
 * The search box and its dropdown, shared by the admin header (GlobalSearch) and the closer app (CloserSearch).
 * Sites, street and suburb groups, leads, and (when no site matches) the scanner's verdict on the address.
 * Keyboard: "/" focuses (GlobalSearch / CloserSearch wire it), arrows move, Enter picks, Esc closes.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { nzd } from "@/lib/finance";
import { shortAddress } from "@/lib/address";
import { verdict } from "@/lib/scanReasons";
import { LEAD_STATUS_LABEL, STATUS_LABEL } from "@/lib/types";
import {
  groupNet, houseNo, keyAction, links, MIN_CHARS, siteLabel, streetHeader, suburbHeader, tierLabel,
  type GroupSite, type Mode, type ScannedHit,
} from "@/lib/search";
import { useSearch } from "./useSearch";
import OverrideForm from "./OverrideForm";
import { useFitViewport } from "@/components/list/useFitViewport";

interface Opt { id: string; href?: string; label: string; run?: () => void }

export default function SearchBox({ mode, isAdmin, autoFocus, onDone, inputRef: extRef }: {
  mode: Mode; isAdmin: boolean; autoFocus?: boolean; onDone?: () => void;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  const router = useRouter();
  const s = useSearch(mode);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [expanded, setExpanded] = useState<string | null>(null);  // scanned site with its detail / override form open
  const ownRef = useRef<HTMLInputElement | null>(null);
  const input = extRef ?? ownRef;
  const box = useRef<HTMLDivElement | null>(null);
  const drop = useRef<HTMLDivElement | null>(null);
  const listId = mode === "admin" ? "gs-list" : "cs-list";
  const showRecent = s.q.trim().length < MIN_CHARS;
  const r = s.res;

  // the options in display order (what the arrow keys walk through)
  const opts = useMemo<Opt[]>(() => {
    const o: Opt[] = [];
    if (showRecent) {
      for (const x of s.recent) o.push({ id: `r:${x.q}`, label: x.label ?? x.q, href: x.href ?? undefined, run: x.href ? undefined : () => s.run(x.q) });
      return o;
    }
    // "not on the list" first: it only appears when no site starts with the address typed
    for (const x of r.scanned) {
      if (x.listed && mode === "admin") o.push({ id: `x:${x.site_id}`, label: siteLabel(x), href: links.site(mode, x.site_id) });
      else o.push({ id: `x:${x.site_id}`, label: siteLabel(x), run: () => setExpanded((e) => (e === x.site_id ? null : x.site_id)) });
    }
    for (const x of r.sites) o.push({ id: `s:${x.site_id}`, label: siteLabel(x), href: links.site(mode, x.site_id) });
    for (const g of r.streets) {
      if (mode === "admin") {
        o.push({ id: `sl:${g.street}|${g.suburb}`, label: streetHeader(g), href: links.streetList(g.street, g.suburb) });
        o.push({ id: `sm:${g.street}|${g.suburb}`, label: `${g.street}, ${g.suburb} on the map`, href: links.streetMap(g.street, g.suburb) });
      }
      for (const x of g.top) o.push({ id: `st:${g.street}|${g.suburb}:${x.site_id}`, label: siteLabel(x), href: links.site(mode, x.site_id) });
    }
    for (const g of r.suburbs) {
      if (mode === "admin") {
        o.push({ id: `bl:${g.suburb}`, label: suburbHeader(g), href: links.suburbList(g.suburb) });
        o.push({ id: `bm:${g.suburb}`, label: `${g.suburb} on the map`, href: links.suburbMap(g.suburb) });
      }
      for (const x of g.top) o.push({ id: `bt:${g.suburb}:${x.site_id}`, label: siteLabel(x), href: links.site(mode, x.site_id) });
    }
    for (const l of r.leads) o.push({ id: `l:${l.id}`, label: `${l.name ?? "Lead"}${l.address ? ", " + shortAddress(l.address, l.suburb) : ""}`, href: links.lead(mode, l.id) });
    return o;
  }, [showRecent, s, r, mode]);
  const index = useMemo(() => new Map(opts.map((o, i) => [o.id, i])), [opts]);

  useEffect(() => { setActive(-1); }, [r, showRecent]);
  useEffect(() => {
    if (active < 0) return;
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, listId]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);
  useEffect(() => { if (autoFocus) input.current?.focus(); }, [autoFocus, input]);
  const showDrop = open && (showRecent ? s.recent.length > 0 : true);
  useFitViewport(drop, showDrop, { flip: false });  // never past the screen edge; the list scrolls inside

  function pick(o: Opt | undefined) {
    if (!o) return;
    if (o.run) { o.run(); return; }
    if (!o.href) return;
    s.remember(s.q || o.label, o.label, o.href);
    setOpen(false);
    input.current?.blur();
    onDone?.();
    router.push(o.href);
  }

  function onKey(e: React.KeyboardEvent<HTMLInputElement>) {
    const a = keyAction(e.key, active, opts.length);
    if (a.type === "none") return;
    if (a.type === "close") {
      e.preventDefault();
      if (open) setOpen(false); else { input.current?.blur(); onDone?.(); }
      return;
    }
    if (!open) setOpen(true);
    e.preventDefault();
    if (a.type === "move") setActive(a.to);
    else if (a.index >= 0) pick(opts[a.index]);
  }

  const optProps = (id: string) => {
    const i = index.get(id) ?? -1;
    return {
      id: `${listId}-${i}`, role: "option", "aria-selected": i === active,
      className: `gs-opt${i === active ? " on" : ""}`,
      onMouseEnter: () => setActive(i),
      onMouseDown: (e: React.MouseEvent) => e.preventDefault(),   // keep focus in the input
      onClick: () => pick(opts[i]),
    } as const;
  };

  const net = (x: GroupSite) => groupNet(x, s.settings);
  const nothing = !showRecent && !s.loading && !s.error && !r.sites.length && !r.streets.length && !r.suburbs.length && !r.leads.length && !r.scanned.length;

  return (
    <div className={`gs gs-${mode}`} ref={box}>
      <label htmlFor={`${listId}-q`} className="gs-sr">Search addresses, streets, suburbs and leads</label>
      <input id={`${listId}-q`} ref={input} className="gs-input" type="search" autoComplete="off" spellCheck={false}
        placeholder={mode === "admin" ? "Search address, street, suburb or lead   /" : "Search address, street or lead"}
        value={s.q} role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        onFocus={() => { setOpen(true); if (!s.recent.length) s.loadRecent(); }}
        onChange={(e) => { s.run(e.target.value); setOpen(true); setExpanded(null); }}
        onKeyDown={onKey} />
      {s.loading && <span className="gs-spin" aria-hidden />}
      {showDrop && (
        <div ref={drop} className="gs-drop card" id={listId} role="listbox" aria-label="Search results">
          {showRecent && <>
            <div className="gs-sec">Recent searches</div>
            {s.recent.map((x) => (
              <div key={x.q} {...optProps(`r:${x.q}`)}>
                <span className="gs-main">{x.label ?? x.q}</span>
                {x.label && x.label !== x.q && <span className="gs-sub">“{x.q}”</span>}
              </div>))}
          </>}

          {!showRecent && <>
            {s.error && <div className="gs-empty err">{s.error}</div>}
            {nothing && <div className="gs-empty">No matches for “{s.q.trim()}”.</div>}

            {r.scanned.length > 0 && <div className="gs-sec">Not on the list</div>}
            {r.scanned.map((x) => <Scanned key={x.site_id} x={x} mode={mode} isAdmin={isAdmin} open={expanded === x.site_id}
              props={optProps(`x:${x.site_id}`)}
              onDone={(id) => { setOpen(false); onDone?.(); s.remember(s.q, siteLabel(x), links.site(mode, id)); router.push(links.site(mode, id)); }} />)}
            {r.sites.length > 0 && <div className="gs-sec">{r.scanned.length ? "Similar addresses on the list" : "Sites"}</div>}
            {r.sites.map((x) => (
              <div key={x.site_id} {...optProps(`s:${x.site_id}`)}>
                <span className="gs-main">{shortAddress(x.address, x.suburb)}<span className="gs-sub"> {x.suburb}</span></span>
                <span className="gs-meta">
                  {tierLabel(x.tier) && <span className={`chip ${x.tier === "tier1" ? "t1" : "t2"}`}>{tierLabel(x.tier)}</span>}
                  <span className="chip">{STATUS_LABEL[x.status] ?? x.status}</span>
                  {mode === "admin" && <span className="gs-closer">{x.closer ?? "Unassigned"}</span>}
                </span>
              </div>))}

            {r.streets.map((g) => (
              <div key={`${g.street}|${g.suburb}`} className="gs-group">
                <div className="gs-ghead">
                  <span className="gs-gtitle">{streetHeader(g)}</span>
                  {mode === "admin" && <span className="gs-gbtns">
                    <span {...optProps(`sl:${g.street}|${g.suburb}`)} className={`btn sm ${index.get(`sl:${g.street}|${g.suburb}`) === active ? "primary" : ""}`}>Open all in list view</span>
                    <span {...optProps(`sm:${g.street}|${g.suburb}`)} className={`btn sm ${index.get(`sm:${g.street}|${g.suburb}`) === active ? "primary" : ""}`}>Show on map</span>
                  </span>}
                </div>
                {g.top.map((x) => <GroupRow key={x.site_id} x={x} net={net(x)} props={optProps(`st:${g.street}|${g.suburb}:${x.site_id}`)} label={houseNo(x)} />)}
              </div>))}

            {r.suburbs.map((g) => (
              <div key={g.suburb} className="gs-group">
                <div className="gs-ghead">
                  <span className="gs-gtitle">{suburbHeader(g)}</span>
                  {mode === "admin" && <span className="gs-gbtns">
                    <span {...optProps(`bl:${g.suburb}`)} className={`btn sm ${index.get(`bl:${g.suburb}`) === active ? "primary" : ""}`}>Open all in list view</span>
                    <span {...optProps(`bm:${g.suburb}`)} className={`btn sm ${index.get(`bm:${g.suburb}`) === active ? "primary" : ""}`}>Show on map</span>
                  </span>}
                </div>
                {g.top.map((x) => <GroupRow key={x.site_id} x={x} net={net(x)} props={optProps(`bt:${g.suburb}:${x.site_id}`)} label={shortAddress(x.address, x.suburb)} />)}
              </div>))}

            {r.leads.length > 0 && <div className="gs-sec">Leads</div>}
            {r.leads.map((l) => (
              <div key={l.id} {...optProps(`l:${l.id}`)}>
                <span className="gs-main">{l.name ?? "Lead"}<span className="gs-sub"> {l.phone ?? ""}</span></span>
                <span className="gs-meta">
                  <span className="chip soft">{LEAD_STATUS_LABEL[l.status] ?? l.status}</span>
                  <span className="gs-closer">{l.address ? shortAddress(l.address, l.suburb) : "No address"}{mode === "admin" ? ` · ${l.closer ?? "Unassigned"}` : ""}</span>
                </span>
              </div>))}

          </>}
        </div>)}
    </div>
  );
}

function GroupRow({ x, net, props, label }: { x: GroupSite; net: number | null; props: object; label: string }) {
  return (
    <div {...props}>
      <span className="gs-main gs-indent">{label}</span>
      <span className="gs-meta">
        {tierLabel(x.tier) && <span className={`chip ${x.tier === "tier1" ? "t1" : "t2"}`}>{tierLabel(x.tier)}</span>}
        <span className="gs-net num" title="Left after running costs, best option">{net == null ? "No rent data" : `${nzd(net)}/wk`}</span>
      </span>
    </div>
  );
}

function Scanned({ x, mode, isAdmin, open, props, onDone }: {
  x: ScannedHit; mode: Mode; isAdmin: boolean; open: boolean; props: object; onDone(id: string): void;
}) {
  const v = verdict(x);
  return (
    <div className="gs-scan">
      <div {...props}>
        <span className="gs-main">{shortAddress(x.address, x.suburb)}<span className="gs-sub"> {x.suburb ?? ""}</span></span>
        <span className="gs-meta">
          <span className={`chip ${v.kind === "fail" ? "coral" : v.kind === "review" ? "" : "soft"}`}>{v.headline.split(":")[0]}</span>
          {isAdmin && mode === "admin" && !x.listed && <span className="gs-closer">{open ? "Close" : "Put on the list…"}</span>}
        </span>
      </div>
      <div className="gs-why">
        {x.listed ? <b>On the list{mode === "closer" ? ", in someone else's area" : ""}.</b> : <b>{v.headline}</b>}
        {!x.listed && v.reasons.length > 1 && <span> Also: {v.reasons.slice(1).join("; ")}.</span>}
        {x.zone && v.reasons.some((w) => /zone/.test(w)) && <span className="muted"> Zone: {x.zone}.</span>}
      </div>
      {open && !x.listed && isAdmin && mode === "admin" && <OverrideForm site={x} onDone={onDone} />}
      {open && !x.listed && !(isAdmin && mode === "admin") && (
        <div className="gs-why muted small">Only an admin can put a site on the list.</div>)}
    </div>
  );
}
