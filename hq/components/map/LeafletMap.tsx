"use client";
/**
 * Imperative Leaflet map: ~44k sites as canvas circle markers inside a marker-cluster group.
 * Markers are created once; filter changes swap the cluster group's contents (chunked) instead of rebuilding.
 */
import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet.markercluster";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster/dist/MarkerCluster.css";
import type { MapPoint } from "@/lib/points";
import type { Territory } from "@/lib/types";

export const TIER_COLOUR = { 1: "#1F4D3A", 2: "#2D6CDF" } as const;
export const SELECTED = "#F2694B";

export interface MapHandle {
  flyTo(lat: number, lng: number, zoom?: number): void;
  fitTo(points: MapPoint[]): void;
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
}

export default function LeafletMap(props: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const cluster = useRef<L.MarkerClusterGroup | null>(null);
  const markers = useRef(new Map<string, L.CircleMarker>());
  const terrLayer = useRef<L.LayerGroup | null>(null);
  const cb = useRef(props);
  cb.current = props;

  // init once
  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { preferCanvas: true, zoomControl: true }).setView([-36.88, 174.75], 11);
    const street = L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
      maxZoom: 20, subdomains: "abcd",
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
    }).addTo(m);
    const sat = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
      maxZoom: 20, maxNativeZoom: 19, attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics",
    });
    L.control.layers({ Map: street, Satellite: sat }, {}, { position: "topright" }).addTo(m);
    terrLayer.current = L.layerGroup().addTo(m);
    cluster.current = L.markerClusterGroup({
      chunkedLoading: true, chunkInterval: 120, removeOutsideVisibleBounds: true, showCoverageOnHover: false,
      maxClusterRadius: (z) => (z >= 16 ? 30 : 55), disableClusteringAtZoom: 17, spiderfyOnMaxZoom: false,
      iconCreateFunction: (c) => {
        const kids = c.getAllChildMarkers() as unknown as L.CircleMarker[];
        const n = kids.length;
        const sel = kids.some((k) => (k.options as { sel?: boolean }).sel);
        const t1 = kids.filter((k) => (k.options as { tier?: number }).tier === 1).length;
        const bg = sel ? SELECTED : t1 >= n / 2 ? TIER_COLOUR[1] : TIER_COLOUR[2];
        const size = n < 10 ? 30 : n < 100 ? 36 : n < 1000 ? 44 : 52;
        return L.divIcon({
          html: `<div style="background:${bg};width:${size}px;height:${size}px;border-radius:50%;display:grid;place-items:center;color:#fff;font:800 12px 'Plus Jakarta Sans',sans-serif;border:3px solid rgba(255,255,255,.85);box-shadow:0 2px 6px rgba(0,0,0,.25)">${n >= 1000 ? (n / 1000).toFixed(1) + "k" : n}</div>`,
          className: "", iconSize: [size, size],
        });
      },
    });
    m.addLayer(cluster.current);
    map.current = m;
    if (cb.current.handleRef) cb.current.handleRef.current = {
      flyTo: (lat, lng, zoom = 18) => m.flyTo([lat, lng], zoom, { duration: 0.8 }),
      fitTo: (pts) => { if (pts.length) m.fitBounds(L.latLngBounds(pts.map((p) => [p.lat, p.lng])), { padding: [40, 40], maxZoom: 17 }); },
    };
    return () => { m.remove(); map.current = null; markers.current.clear(); };
  }, []);

  // create markers once per point set
  useEffect(() => {
    const ms = markers.current;
    ms.clear();
    for (const p of props.points) {
      const mk = L.circleMarker([p.lat, p.lng], {
        radius: 6, weight: 1.5, color: "#fff", fillColor: TIER_COLOUR[p.tier], fillOpacity: 0.95,
        ...( { tier: p.tier, sel: false } as object),
      });
      mk.on("mouseover", (e) => {
        const ev = e.originalEvent as MouseEvent;
        cb.current.onHover(p, ev.clientX, ev.clientY);
      });
      mk.on("mouseout", () => cb.current.onHover(null, 0, 0));
      mk.on("click", () => cb.current.onClick(p));
      ms.set(p.id, mk);
    }
  }, [props.points]);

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
      mk.setStyle({ fillColor: on ? SELECTED : TIER_COLOUR[tier], radius: on ? 7.5 : 6 });
    };
    for (const id of prevSel.current) if (!props.selected.has(id)) restyle(id, false);
    for (const id of props.selected) if (!prevSel.current.has(id)) restyle(id, true);
    if (props.focused) restyle(props.focused, true);
    prevSel.current = new Set([...props.selected, ...(props.focused ? [props.focused] : [])]);
    cluster.current?.refreshClusters();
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
