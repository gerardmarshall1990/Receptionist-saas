/** A4 route sheet for a closer's day: stops in walking order with the best option and tick boxes. */
import { signedNzd, productLabel } from "../finance";
import type { Settings } from "../types";
import { companyLine, esc, htmlDoc, LOGO_SVG, numbersFor, shortAddress, type OfferSite } from "./common";

const CSS = `
@page{size:A4;margin:12mm}
.page{background:#fff}
h1{font-size:18pt;font-weight:800;margin:4mm 0 1mm}
table{width:100%;border-collapse:collapse;font-size:8.5pt;margin-top:4mm;table-layout:fixed}
.nw{white-space:nowrap}
th{text-align:left;font-size:7pt;text-transform:uppercase;letter-spacing:.05em;color:#7D8A83;border-bottom:1.5px solid #14231C;padding:1.5mm}
td{border-bottom:1px solid #E2DDD2;padding:2mm 1.5mm;vertical-align:top}
.box{display:inline-block;width:3mm;height:3mm;border:1px solid #14231C;margin-right:1mm;vertical-align:-0.5mm}
tr{break-inside:avoid}
`;
/** street part only: the suburb gets its own line */
function street(s: OfferSite): string {
  const a = shortAddress(s.address);
  return s.suburb && a.toLowerCase().endsWith(" " + s.suburb.toLowerCase()) ? a.slice(0, -s.suburb.length - 1) : a;
}
export function routeSheetHtml(sheets: { closer: string; day: string; sites: OfferSite[] }[], settings: Settings): string {
  const body = sheets.map((sh) => `<section class="page">
    ${LOGO_SVG}
    <h1>${esc(sh.closer)} · ${esc(sh.day)}</h1>
    <div style="font-size:9pt;color:#4A5A52">${sh.sites.length} stops in walking order. Outcome: K spoke · NA no answer · NI not interested · R renting · NH no hawkers · L lead · V visit</div>
    <table><thead><tr><th style="width:6mm">#</th><th>Address</th><th style="width:25mm">Best option</th><th style="width:21mm">Surplus/wk</th><th style="width:62mm">Outcome</th><th style="width:28mm">Notes</th></tr></thead><tbody>
    ${sh.sites.map((s, i) => { const n = numbersFor(s, settings); const b = n.best; return `<tr><td><b>${i + 1}</b></td><td><b>${esc(street(s))}</b><br><span style="color:#7D8A83">${esc(s.suburb)}</span></td><td class="nw">${b ? esc(productLabel(b, settings)) : "—"}${b && (b === "3bed" ? s.crane_needed_3bed : s.crane_needed_2bed) ? "<br>crane" : ""}</td><td class="nw"><b>${b ? signedNzd(n[b].surplus) : "—"}</b></td><td class="nw">${["K", "NA", "NI", "R", "NH", "L", "V"].map((c) => `<span class="box"></span>${c} `).join("")}</td><td></td></tr>`; }).join("")}
    </tbody></table>${companyLine(settings) ? `<div style="margin-top:8px;font-size:10px;color:#7D8A83">${esc(companyLine(settings))}</div>` : ""}
  </section>`).join("");
  return htmlDoc("Route sheets", CSS, body);
}
