/** A4 route sheet for a closer's day: stops in walking order with the best option and tick boxes. */
import { signedNzd, productLabel } from "../finance";
import type { Settings } from "../types";
import { esc, htmlDoc, LOGO_SVG, numbersFor, shortAddress, type OfferSite } from "./common";

const CSS = `
@page{size:A4;margin:12mm}
.page{background:#fff}
h1{font-size:18pt;font-weight:800;margin:4mm 0 1mm}
table{width:100%;border-collapse:collapse;font-size:8.5pt;margin-top:4mm}
th{text-align:left;font-size:7pt;text-transform:uppercase;letter-spacing:.05em;color:#7D8A83;border-bottom:1.5px solid #14231C;padding:1.5mm}
td{border-bottom:1px solid #E2DDD2;padding:2mm 1.5mm;vertical-align:top}
.box{display:inline-block;width:3mm;height:3mm;border:1px solid #14231C;margin-right:1mm;vertical-align:-0.5mm}
tr{break-inside:avoid}
`;
export function routeSheetHtml(sheets: { closer: string; day: string; sites: OfferSite[] }[], settings: Settings): string {
  const body = sheets.map((sh) => `<section class="page">
    ${LOGO_SVG}
    <h1>${esc(sh.closer)} · ${esc(sh.day)}</h1>
    <div style="font-size:9pt;color:#4A5A52">${sh.sites.length} stops in walking order. Outcome: K spoke · NA no answer · NI not interested · R renting · NH no hawkers · L lead · V visit</div>
    <table><thead><tr><th>#</th><th>Address</th><th>Best option</th><th>Surplus/wk</th><th>Outcome</th><th style="width:40mm">Notes</th></tr></thead><tbody>
    ${sh.sites.map((s, i) => { const n = numbersFor(s, settings); const b = n.best; return `<tr><td><b>${i + 1}</b></td><td><b>${esc(shortAddress(s.address))}</b><br><span style="color:#7D8A83">${esc(s.suburb)}</span></td><td>${b ? esc(productLabel(b, settings)) : "—"}${(s.crane_needed_3bed || s.crane_needed_2bed) ? "<br>crane" : ""}</td><td><b>${b ? signedNzd(n[b].surplus) : "—"}</b></td><td>${["K", "NA", "NI", "R", "NH", "L", "V"].map((c) => `<span class="box"></span>${c} `).join("")}</td><td></td></tr>`; }).join("")}
    </tbody></table>
  </section>`).join("");
  return htmlDoc("Route sheets", CSS, body);
}
