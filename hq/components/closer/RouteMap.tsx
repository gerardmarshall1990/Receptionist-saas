"use client";
import { useEffect, useRef } from "react";
import L from "leaflet";
import { addBasemaps } from "@/lib/basemaps";
import "leaflet/dist/leaflet.css";

export default function RouteMap({ stops, me, doneIds, nextId = null, height = 190 }: { stops: { site_id: string; lat: number; lon: number }[]; me: { lat: number; lon: number } | null; doneIds: Set<string>; nextId?: string | null; height?: number }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const g = useRef<L.LayerGroup | null>(null);
  useEffect(() => {
    if (!el.current || map.current) return;
    map.current = L.map(el.current, { zoomControl: false }).setView([-36.88, 174.7], 15);
    map.current.attributionControl.setPrefix(false);
    addBasemaps(map.current, "topright");
    g.current = L.layerGroup().addTo(map.current);
    return () => { map.current?.remove(); map.current = null; };
  }, []);
  useEffect(() => {
    const m = map.current, layer = g.current;
    if (!m || !layer) return;
    layer.clearLayers();
    const pts = stops.map((s) => [s.lat, s.lon] as [number, number]);
    if (pts.length) L.polyline(me ? [[me.lat, me.lon], ...pts] : pts, { color: "#1F4D3A", weight: 3, opacity: 0.85, dashArray: "4 6" }).addTo(layer);
    stops.forEach((s, i) => {
      // design: done stops pale green, the next stop coral, the rest brand green
      const done = doneIds.has(s.site_id), next = s.site_id === nextId;
      const size = next ? 24 : 20;
      L.marker([s.lat, s.lon], { zIndexOffset: next ? 1000 : 0, icon: L.divIcon({ className: "", iconSize: [size, size], html: `<div style="width:${size}px;height:${size}px;border-radius:${size}px;background:${next ? "#F2694B" : done ? "#9CC2AA" : "#1F4D3A"};color:${next || done ? "#14231C" : "#F7F4EE"};font:800 10px 'Plus Jakarta Sans',sans-serif;display:grid;place-items:center;border:2px solid #fff">${i + 1}</div>` }) }).addTo(layer);
    });
    if (me) L.circleMarker([me.lat, me.lon], { radius: 7, color: "#fff", weight: 3, fillColor: "#5B8DD6", fillOpacity: 1 }).addTo(layer);
    const all = me ? [[me.lat, me.lon] as [number, number], ...pts] : pts;
    if (all.length) m.fitBounds(L.latLngBounds(all), { padding: [16, 16], maxZoom: 17 });
  }, [stops, me, doneIds, nextId]);
  return <div ref={el} style={{ height }} />;
}
