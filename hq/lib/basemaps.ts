import L from "leaflet";

/**
 * Key-free basemaps.
 * - Map: OpenStreetMap standard tiles (tile.openstreetmap.org). Free under the OSMF tile usage policy for
 *   light use with attribution; the browser's Referer identifies the app. Max native zoom 19.
 * - Satellite: Esri World Imagery, free to view with attribution, no key for map tiles.
 */
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const SAT_ATTR = 'Imagery &copy; <a href="https://www.esri.com">Esri</a>, Maxar, Earthstar Geographics';

export function streetLayer() {
  return L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 20, maxNativeZoom: 19, attribution: OSM_ATTR });
}
export function satelliteLayer() {
  return L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
    maxZoom: 20, maxNativeZoom: 19, attribution: SAT_ATTR,
  });
}
/** street map on by default, with a Map / Satellite switch */
export function addBasemaps(m: L.Map, position: L.ControlPosition = "topright") {
  const street = streetLayer().addTo(m);
  const sat = satelliteLayer();
  L.control.layers({ Map: street, Satellite: sat }, {}, { position }).addTo(m);
  return { street, sat };
}
