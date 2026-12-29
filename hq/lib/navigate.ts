/**
 * "Navigate" on a route stop: Apple Maps on iPhone/iPad, Google Maps everywhere else, walking directions to the site.
 * Uses the coordinates when known (exact door), with the address as the label / fallback.
 */
export type MapsApp = "apple" | "google";

/** iPhone, iPad (incl. iPadOS that reports as a Mac with touch) and iPod. */
export function mapsAppFor(ua: string, maxTouchPoints = 0): MapsApp {
  if (/iPhone|iPad|iPod/i.test(ua)) return "apple";
  if (/Macintosh/i.test(ua) && maxTouchPoints > 1) return "apple";
  return "google";
}

export function navigateUrl(dest: { lat?: number | null; lon?: number | null; address?: string | null }, app: MapsApp): string {
  const hasLL = Number.isFinite(dest.lat) && Number.isFinite(dest.lon) && !(dest.lat === 0 && dest.lon === 0);
  const ll = hasLL ? `${Number(dest.lat).toFixed(6)},${Number(dest.lon).toFixed(6)}` : "";
  const addr = String(dest.address ?? "").trim();
  if (app === "apple") {
    const p = new URLSearchParams({ daddr: ll || addr, dirflg: "w" });
    if (ll && addr) p.set("q", addr);
    return `https://maps.apple.com/?${p.toString()}`;
  }
  const p = new URLSearchParams({ api: "1", destination: ll || addr, travelmode: "walking" });
  return `https://www.google.com/maps/dir/?${p.toString()}`;
}
