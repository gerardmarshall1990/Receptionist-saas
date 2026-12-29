"use client";
/** "Navigate": walking directions to a site in Apple Maps (iPhone / iPad) or Google Maps (everything else). */
import { useEffect, useState } from "react";
import { mapsAppFor, navigateUrl, type MapsApp } from "@/lib/navigate";

export default function Navigate({ lat, lon, address, className = "btn sm", label = "Navigate" }: {
  lat?: number | null; lon?: number | null; address?: string | null; className?: string; label?: string;
}) {
  const [app, setApp] = useState<MapsApp>("google");
  useEffect(() => { setApp(mapsAppFor(navigator.userAgent, navigator.maxTouchPoints)); }, []);
  return (
    <a className={className} href={navigateUrl({ lat, lon, address }, app)} target="_blank" rel="noreferrer"
      aria-label={`${label} to ${address ?? "this site"} in ${app === "apple" ? "Apple Maps" : "Google Maps"}`}
      onClick={(e) => e.stopPropagation()}>{label}</a>
  );
}
