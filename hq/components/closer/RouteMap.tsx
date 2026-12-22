"use client";
import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

export default function RouteMap({ stops, me, doneIds, height = 190 }: { stops: { site_id: string; lat: number; lon: number }[]; me: { lat: number; lon: number } | null; doneIds: Set<string>; height?: number }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const g = useRef<L.LayerGroup | null>(null);
  useEffect(() => {
    if (!el.current || map.current) return;
    map.current = L.map(el.current, { zoomControl: false, attributionControl: false }).setView([-36.88, 174.7], 15);
    L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", { subdomains: "abcd", maxZoom: 20 }).addTo(map.current);
    g.current = L.layerGroup().addTo(map.current);
    return () => { map.current?.remove(); map.current = null; };
  }, []);
  useEffect(() => {
    const m = map.current, layer = g.current;
    if (!m || !layer) return;
    layer.clearLayers();
    const pts = stops.map((s) => [s.lat, s.lon] as [number, number]);
    if (pts.length) L.polyline(me ? [[me.lat, me.lon], ...pts] : pts, { color: "#1F4D3A", weight: 2, opacity: 0.5, dashArray: "4 6" }).addTo(layer);
    stops.forEach((s, i) => {
      const done = doneIds.has(s.site_id);
      L.marker([s.lat, s.lon], { icon: L.divIcon({ className: "", iconSize: [20, 20], html: `<div style="width:20px;height:20px;border-radius:10px;background:${done ? "#7D8A83" : "#1F4D3A"};color:#fff;font:800 10px 'Plus Jakarta Sans',sans-serif;display:grid;place-items:center;border:2px solid #fff">${i + 1}</div>` }) }).addTo(layer);
    });
    if (me) L.circleMarker([me.lat, me.lon], { radius: 7, color: "#fff", weight: 3, fillColor: "#F2694B", fillOpacity: 1 }).addTo(layer);
    const all = me ? [[me.lat, me.lon] as [number, number], ...pts] : pts;
    if (all.length) m.fitBounds(L.latLngBounds(all), { padding: [16, 16], maxZoom: 17 });
  }, [stops, me, doneIds]);
  return <div ref={el} style={{ height, borderRadius: 14, overflow: "hidden", border: "1px solid var(--line)" }} />;
}
