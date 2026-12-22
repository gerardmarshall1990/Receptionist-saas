"use client";
/** Leaflet map for territories: polygons (editable), preview splits, and closer trails. */
import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { GeoJSONPolygon, Territory } from "@/lib/types";

export interface TrailStop { lat: number; lng: number; time: string; label: string; note: string | null; colour: string }

interface Props {
  territories: (Territory & { preview?: boolean })[];
  points?: { lat: number; lng: number; colour: string }[];
  editingId: string | null;
  drawing: boolean;
  onPolygon(id: string | null, poly: GeoJSONPolygon): void; // id null = newly drawn
  trail?: TrailStop[];
}

export default function TerritoryMap(props: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const pts = useRef<L.LayerGroup | null>(null);
  const trail = useRef<L.LayerGroup | null>(null);
  const edit = useRef<L.LayerGroup | null>(null);
  const cb = useRef(props);
  cb.current = props;

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { preferCanvas: true }).setView([-36.88, 174.7], 11);
    L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
      maxZoom: 20, subdomains: "abcd", attribution: "&copy; OpenStreetMap &copy; CARTO",
    }).addTo(m);
    pts.current = L.layerGroup().addTo(m);
    layer.current = L.layerGroup().addTo(m);
    trail.current = L.layerGroup().addTo(m);
    edit.current = L.layerGroup().addTo(m);
    map.current = m;
    return () => { m.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    const g = pts.current; if (!g) return;
    g.clearLayers();
    const r = L.canvas();
    for (const p of props.points ?? []) L.circleMarker([p.lat, p.lng], { renderer: r, radius: 3, weight: 0, fillColor: p.colour, fillOpacity: 0.8, interactive: false }).addTo(g);
  }, [props.points]);

  useEffect(() => {
    const g = layer.current, m = map.current; if (!g || !m) return;
    g.clearLayers();
    const bounds: L.LatLngBounds[] = [];
    for (const t of props.territories) {
      if (!t.polygon || t.id === props.editingId) continue;
      const gj = L.geoJSON(t.polygon as GeoJSON.Polygon, {
        style: { color: t.colour, weight: 2.5, fillOpacity: t.preview ? 0.18 : 0.1, dashArray: t.preview ? "6 4" : undefined },
      }).bindTooltip(t.name, { sticky: true }).addTo(g);
      bounds.push(gj.getBounds());
    }
    if (bounds.length && !props.trail?.length) m.fitBounds(bounds.reduce((a, b) => a.extend(b)), { padding: [30, 30] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.territories, props.editingId]);

  // vertex editor for the polygon being edited
  useEffect(() => {
    const g = edit.current; if (!g) return;
    g.clearLayers();
    const t = props.territories.find((x) => x.id === props.editingId);
    if (!t?.polygon) return;
    const ring = t.polygon.coordinates[0].slice(0, -1).map(([lng, lat]) => L.latLng(lat, lng));
    const poly = L.polygon(ring, { color: t.colour, weight: 3, fillOpacity: 0.15 }).addTo(g);
    const emit = () => {
      const ll = (poly.getLatLngs()[0] as L.LatLng[]).map((p) => [p.lng, p.lat] as [number, number]);
      cb.current.onPolygon(t.id, { type: "Polygon", coordinates: [[...ll, ll[0]]] });
    };
    const icon = L.divIcon({ className: "", html: '<div style="width:12px;height:12px;border-radius:6px;background:#fff;border:2px solid #F2694B"></div>', iconSize: [12, 12] });
    ring.forEach((p, i) => {
      const mk = L.marker(p, { draggable: true, icon }).addTo(g);
      mk.on("drag", () => { const r = poly.getLatLngs()[0] as L.LatLng[]; r[i] = mk.getLatLng(); poly.setLatLngs(r); });
      mk.on("dragend", emit);
    });
  }, [props.editingId, props.territories]);

  // freehand-by-clicks drawing: click to add corners, double-click to finish
  useEffect(() => {
    const m = map.current; if (!m || !props.drawing) return;
    m.doubleClickZoom.disable();
    const ll: L.LatLng[] = [];
    const line = L.polyline([], { color: "#F2694B", weight: 2, dashArray: "4 4" }).addTo(m);
    const click = (e: L.LeafletMouseEvent) => { ll.push(e.latlng); line.setLatLngs(ll); };
    const dbl = () => {
      if (ll.length >= 3) {
        const ring = ll.map((p) => [p.lng, p.lat] as [number, number]);
        cb.current.onPolygon(null, { type: "Polygon", coordinates: [[...ring, ring[0]]] });
      }
    };
    m.on("click", click); m.on("dblclick", dbl);
    m.getContainer().style.cursor = "crosshair";
    return () => { m.off("click", click); m.off("dblclick", dbl); line.remove(); m.doubleClickZoom.enable(); m.getContainer().style.cursor = ""; };
  }, [props.drawing]);

  // closer trail
  useEffect(() => {
    const g = trail.current, m = map.current; if (!g || !m) return;
    g.clearLayers();
    const t = props.trail ?? [];
    if (!t.length) return;
    L.polyline(t.map((s) => [s.lat, s.lng]), { color: "#14231C", weight: 2, opacity: 0.6, dashArray: "3 5" }).addTo(g);
    t.forEach((s, i) => {
      L.marker([s.lat, s.lng], {
        icon: L.divIcon({ className: "", iconSize: [24, 24], html: `<div style="width:24px;height:24px;border-radius:12px;background:${s.colour};color:#fff;font:800 11px 'Plus Jakarta Sans',sans-serif;display:grid;place-items:center;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.3)">${i + 1}</div>` }),
      }).bindPopup(`<b>${i + 1}. ${s.time}</b><br>${s.label}${s.note ? `<br><i>${s.note.replace(/</g, "&lt;")}</i>` : ""}`).addTo(g);
    });
    m.fitBounds(L.latLngBounds(t.map((s) => [s.lat, s.lng])), { padding: [40, 40], maxZoom: 18 });
  }, [props.trail]);

  return <div ref={el} style={{ position: "absolute", inset: 0 }} />;
}
