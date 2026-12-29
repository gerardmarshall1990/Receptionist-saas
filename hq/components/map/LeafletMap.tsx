"use client";
/**
 * Imperative Leaflet map: ~44k sites as canvas circle markers inside a marker-cluster group.
 * Markers are created once; filter changes swap the cluster group's contents (chunked) instead of rebuilding.
 */
import { useEffect, useRef } from "react";
import L from "leaflet";
import { addBasemaps } from "@/lib/basemaps";
import "leaflet.markercluster";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster/dist/MarkerCluster.css";
import type { MapPoint } from "@/lib/points";
import type { Territory } from "@/lib/types";

import { heatColour, SELECTED, statusColour, statusKey, statusPie, TIER_COLOUR } from "./colours";
export { SELECTED, TIER_COLOUR };

/** Surplus heatmap: colour points (and clusters, by their average) by net weekly surplus. */
export interface HeatLayer { net: Map<string, number | null>; lo: number; hi: number }

export interface MapHandle {
  flyTo(lat: number, lng: number, zoom?: number): void;
  fitTo(points: MapPoint[]): void;
  /** call after the map container was hidden (list view) and shown again */
  invalidate(): void;
}

interface Props {
  points: MapPoint[];
  visible: MapPoint[];
  selected: Set<string>;
  focused: string | null;
  territories: Territory[];
  lasso: boolean;
  onLasso(ring: [number, number][]): void;
  onHover(p: MapPoint | null, x: number, y: number): void;
  onClick(p: MapPoint): void;
  handleRef?: React.MutableRefObject<MapHandle | null>;
  heat?: HeatLayer | null;
  /** "status": colour by each site's latest outcome (the heatmap, when on, wins) */
  colourBy?: "tier" | "status";
  /** bumped when statuses change live, to recolour */
  version?: number;
}

export default function LeafletMap(props: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const cluster = useRef<L.MarkerClusterGroup | null>(null);
  const markers = useRef(new Map<string, L.CircleMarker>());
  const terrLayer = useRef<L.LayerGroup | null>(null);
  const cb = useRef(props);
  cb.current = props;
  const byId = useRef(new Map<string, MapPoint>());
  /** a marker's resting fill: tier colour, its status colour (Colour by: Status), or its surplus band (heatmap) */
  const fillOf = (id: string, tier: 1 | 2) => {
    const h = cb.current.heat;
    if (h) return heatColour(h.net.get(id), h.lo, h.hi);
    return cb.current.colourBy === "status" ? statusColour(byId.current.get(id)?.status) : TIER_COLOUR[tier];
  };

  // init once
  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { preferCanvas: true, zoomControl: false }).setView([-36.88, 174.75], 11);
    addBasemaps(m);
    L.control.zoom({ position: "bottomright" }).addTo(m);
    terrLayer.current = L.layerGroup().addTo(m);
    cluster.current = L.markerClusterGroup({
      chunkedLoading: true, chunkInterval: 120, removeOutsideVisibleBounds: true, showCoverageOnHover: false,
      maxClusterRadius: (z) => (z >= 16 ? 30 : 55), disableClusteringAtZoom: 17, spiderfyOnMaxZoom: false,
      iconCreateFunction: (c) => {
        const kids = c.getAllChildMarkers() as unknown as L.CircleMarker[];
        const n = kids.length;
        const sel = kids.some((k) => (k.options as { sel?: boolean }).sel);
        const t1 = kids.filter((k) => (k.options as { tier?: number }).tier === 1).length;
        const h = cb.current.heat;
        let bg: string = sel ? SELECTED : t1 >= n / 2 ? TIER_COLOUR[1] : TIER_COLOUR[2];
        if (!h && !sel && cb.current.colourBy === "status") {
          // a pie of the cluster's outcomes, in legend order
          const counts = new Map<string, number>();
          for (const k of kids) { const key = statusKey(byId.current.get((k.options as { id?: string }).id ?? "")?.status); counts.set(key, (counts.get(key) ?? 0) + 1); }
          bg = statusPie(counts);
        }
        if (h && !sel) {
          let sum = 0, cnt = 0;
          for (const k of kids) { const v = h.net.get((k.options as { id?: string }).id ?? ""); if (v != null) { sum += v; cnt++; } }
          bg = heatColour(cnt ? sum / cnt : null, h.lo, h.hi);
        }
        const size = n < 10 ? 30 : n < 100 ? 36 : n < 1000 ? 44 : 52;
        return L.divIcon({
          html: `<div style="background:${bg};width:${size}px;height:${size}px;border-radius:50%;display:grid;place-items:center;color:#fff;text-shadow:0 0 3px rgba(20,35,28,.8);font:800 12px 'Plus Jakarta Sans',sans-serif;border:3px solid rgba(255,255,255,.85);box-shadow:0 2px 6px rgba(0,0,0,.25)">${n >= 1000 ? (n / 1000).toFixed(1) + "k" : n}</div>`,
          className: "", iconSize: [size, size],
        });
      },
    });
    m.addLayer(cluster.current);
    map.current = m;
    if (cb.current.handleRef) cb.current.handleRef.current = {
      flyTo: (lat, lng, zoom = 18) => m.flyTo([lat, lng], zoom, { duration: 0.8 }),
      fitTo: (pts) => { if (pts.length) m.fitBounds(L.latLngBounds(pts.map((p) => [p.lat, p.lng])), { padding: [40, 40], maxZoom: 17 }); },
      invalidate: () => m.invalidateSize(),
    };
    return () => { m.remove(); map.current = null; markers.current.clear(); };
  }, []);

  // create markers once per point set
  useEffect(() => {
    const ms = markers.current;
    ms.clear();
    byId.current = new Map(props.points.map((p) => [p.id, p]));
    for (const p of props.points) {
      const mk = L.circleMarker([p.lat, p.lng], {
        radius: p.tier === 1 ? 6 : 5, weight: 1.5, color: "#fff", fillColor: fillOf(p.id, p.tier), fillOpacity: p.tier === 1 ? 0.95 : 0.85,
        ...( { tier: p.tier, sel: false, id: p.id } as object),
      });
      mk.on("mouseover", (e) => {
        const ev = e.originalEvent as MouseEvent;
        cb.current.onHover(p, ev.clientX, ev.clientY);
      });
      mk.on("mouseout", () => cb.current.onHover(null, 0, 0));
      mk.on("click", () => cb.current.onClick(p));
      ms.set(p.id, mk);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.points]);

  // heatmap on/off, colour mode or live status changes: recolour every resting marker, then the clusters
  useEffect(() => {
    for (const [id, mk] of markers.current) {
      const o = mk.options as { sel?: boolean; tier?: 1 | 2 };
      if (!o.sel) mk.setStyle({ fillColor: fillOf(id, o.tier ?? 1) });
    }
    cluster.current?.refreshClusters();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.heat, props.colourBy, props.version]);

  // swap visible markers
  useEffect(() => {
    const c = cluster.current;
    if (!c) return;
    c.clearLayers();
    c.addLayers(props.visible.map((p) => markers.current.get(p.id)!).filter(Boolean));
  }, [props.visible, props.points]);

  // selection styling
  const prevSel = useRef(new Set<string>());
  useEffect(() => {
    const restyle = (id: string, on: boolean) => {
      const mk = markers.current.get(id);
      if (!mk) return;
      (mk.options as { sel?: boolean }).sel = on;
      const tier = (mk.options as { tier?: 1 | 2 }).tier ?? 1;
      mk.setStyle({ fillColor: on ? SELECTED : fillOf(id, tier), radius: on ? 8 : tier === 1 ? 6 : 5, weight: on ? 3 : 1.5 });
    };
    for (const id of prevSel.current) if (!props.selected.has(id)) restyle(id, false);
    for (const id of props.selected) if (!prevSel.current.has(id)) restyle(id, true);
    if (props.focused) restyle(props.focused, true);
    prevSel.current = new Set([...props.selected, ...(props.focused ? [props.focused] : [])]);
    cluster.current?.refreshClusters();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.selected, props.focused]);

  // territories
  useEffect(() => {
    const g = terrLayer.current;
    if (!g) return;
    g.clearLayers();
    for (const t of props.territories) {
      if (!t.polygon) continue;
      L.geoJSON(t.polygon as GeoJSON.Polygon, { style: { color: t.colour, weight: 2, fillOpacity: 0.06, dashArray: "6 4" }, interactive: false })
        .bindTooltip(t.name, { permanent: false }).addTo(g);
    }
  }, [props.territories]);

  // lasso: drag a freehand outline while lasso mode is on
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!props.lasso) { m.dragging.enable(); m.getContainer().style.cursor = ""; return; }
    m.dragging.disable();
    m.getContainer().style.cursor = "crosshair";
    let line: L.Polyline | null = null;
    let pts: L.LatLng[] = [];
    const down = (e: L.LeafletMouseEvent) => { pts = [e.latlng]; line = L.polyline(pts, { color: SELECTED, weight: 2, dashArray: "4 4" }).addTo(m); };
    const move = (e: L.LeafletMouseEvent) => { if (line) { pts.push(e.latlng); line.setLatLngs(pts); } };
    const up = () => {
      if (line) {
        line.remove(); line = null;
        if (pts.length > 2) cb.current.onLasso(pts.map((p) => [p.lng, p.lat]));
      }
      pts = [];
    };
    m.on("mousedown", down); m.on("mousemove", move); m.on("mouseup", up);
    return () => { m.off("mousedown", down); m.off("mousemove", move); m.off("mouseup", up); m.dragging.enable(); m.getContainer().style.cursor = ""; };
  }, [props.lasso]);

  return <div ref={el} style={{ position: "absolute", inset: 0 }} />;
}
