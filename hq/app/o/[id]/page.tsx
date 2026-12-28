import { notFound } from "next/navigation";
import Logo from "@/components/Logo";
import type { Metadata } from "next";
import { supabaseAnon } from "@/lib/supabase/server";
import { siteNumbers, pmExtra, monthly, nzd, signedNzd, productLabel, type Product } from "@/lib/finance";
import { planSvg } from "@/lib/plan";
import { aboutMonth, companyLine, contactInfo, DISCLAIMER, rentFactorNote, rentSourceLine, runningNote, streetAddress, VALUE_COPY, watercareLabel, type OfferSite } from "@/lib/templates/common";
import type { Settings } from "@/lib/types";
import LeadForm from "./LeadForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your granny flat offer · Plus One Homes", robots: { index: false, follow: false } };

/** keeps "3-bed · 65 m²" on one line */
const NW = ({ children }: { children: React.ReactNode }) => <span style={{ whiteSpace: "nowrap" }}>{children}</span>;
const wm = (v: number | null, signed = false) => (v == null ? "—" : `${(signed ? signedNzd : nzd)(v)}/wk · ${(signed ? signedNzd : nzd)(monthly(v))}/mo`);

export default async function OfferPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { data } = await supabaseAnon().rpc("public_site", { sid: decodeURIComponent(id) });
  if (!data) notFound();
  const site = data as OfferSite & { settings: Settings };
  const s = site.settings;
  const n = siteNumbers(site, s);
  const best: Product = n.best ?? (site.fits_3bed ? "3bed" : "2bed");
  const opts = (["3bed", "2bed"] as const).filter((k) => n[k].fits);
  const c = contactInfo(site, s);
  const factor = rentFactorNote(s);
  return (
    <div className="o-page">
      <style>{CSS}</style>
      <header className="o-head"><span role="img" aria-label="Plus One Homes"><Logo size={16} /></span>{c.phone && <a href={`tel:${c.phone.replace(/\s+/g, "")}`} className="o-call">Call {c.phone}</a>}</header>
      <section className="o-hero">
        <div className="o-kick">Your personal offer</div>
        <h1>{streetAddress(site)}</h1>
        <p style={{ color: "#DDE8E1", marginTop: 4 }}>{site.suburb}</p>
        <div className="o-big">
          <div style={{ fontSize: 13, color: "#4A5A52", fontWeight: 600 }}><NW>{productLabel(best, s)}</NW> granny flat · left after repayments, before running costs</div>
          <div className="o-num">{signedNzd(n[best].surplus)}<small>/wk</small></div>
          {n[best].surplus != null && <div style={{ fontSize: 15, fontWeight: 700, color: "#1F4D3A" }}>{aboutMonth(n[best].surplus)}</div>}
          <div style={{ fontSize: 13, color: "#4A5A52", marginTop: 4 }}>rent {nzd(n[best].rent)} − repayments {nzd(n[best].repayment)} a week · $0 upfront</div>
        </div>
      </section>
      <main className="o-main">
        <div className="o-card" style={{ padding: 0, overflow: "hidden" }}>
          <div dangerouslySetInnerHTML={{ __html: planSvg(site.plan ?? null, { width: 640, height: 400, product: best }).replace('width="640" height="400"', 'width="100%"') }} />
          <p className="o-muted" style={{ fontSize: 12, padding: "0 14px 12px", margin: 0 }}>Your section from LINZ outlines. Orange is the flat, at least 2 m from every boundary and building. Final spot confirmed on site.</p>
        </div>
        <div className="o-opts">
          {opts.map((k) => (
            <div key={k} className={`o-card ${n.best === k ? "o-best" : ""}`}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><b><NW>{productLabel(k, s)}</NW></b>{n.best === k && <span className="o-tag">Best return</span>}</div>
              <div className="o-surplus">{signedNzd(n[k].surplus)}<small> /week</small></div>
              <div className="o-muted" style={{ fontSize: 12, marginTop: -6, marginBottom: 6 }}>left after repayments, before running costs{n[k].surplus != null ? ` · ${aboutMonth(n[k].surplus)}` : ""}</div>
              <div className="o-row"><span>Granny flat</span><b>{nzd(n[k].costs.unit)}</b></div>
              <div className="o-row"><span>Site works{n[k].crane ? " + crane" : ""}</span><b>{nzd(n[k].costs.site + n[k].costs.crane)}</b></div>
              <div className="o-row"><span>PIM (council project information)</span><b>{nzd(n[k].costs.pim)}</b></div>
              <div className="o-row"><span>Council contributions</span><b>{nzd(n[k].costs.dc)}</b></div>
              <div className="o-row"><span>{watercareLabel(site, n[k].costs)}</span><b>{nzd(n[k].costs.igc)}</b></div>
              <div className="o-row o-tot"><span>All-in cost</span><b>{nzd(n[k].allIn)}</b></div>
              <div className="o-row"><span>You pay upfront</span><b>$0</b></div>
              <div className="o-row"><span>Loan repayment</span><b>{wm(n[k].repayment)}</b></div>
              <div className="o-row"><span>Rent (local median)</span><b>{wm(n[k].rent)}</b></div>
              <div className="o-row o-tot"><span>Left after repayments</span><b>{wm(n[k].surplus, true)}</b></div>
              <div className="o-row"><span>Typical running costs</span><b>{wm(n[k].running?.total ?? null)}</b></div>
              <div className="o-row o-tot"><span>Left after running costs</span><b>{wm(n[k].net, true)}</b></div>
              <p className="o-muted" style={{ fontSize: 11.5, marginBottom: 0 }}>Typical running costs: {runningNote(s)}.{(pmExtra(n[k].rent, s) ?? 0) >= 0.5 ? ` Using a property manager? Add about ${nzd(pmExtra(n[k].rent, s)!)}/wk.` : ""} {rentSourceLine(site, k)}{factor ? ` ${factor}` : ""}</p>
            </div>))}
        </div>
        <div className="o-card o-value">
          <h2>{VALUE_COPY.headline}</h2>
          <p style={{ margin: "8px 0 0", lineHeight: 1.5 }}>{VALUE_COPY.line}</p>
          <p style={{ margin: "8px 0 0", fontSize: 12, opacity: 0.8 }}>Not a valuation.</p>
        </div>
        <LeadForm siteId={site.site_id} />
        {(c.phone || c.web || c.closer) && (
          <div className="o-card" style={{ display: "grid", gap: 6 }}>
            {c.closer && <b>{c.closer}</b>}
            {c.phone && <a href={`tel:${c.phone.replace(/\s+/g, "")}`} className="o-link">Call {c.phone}</a>}
            {c.web && <a href={`https://${c.web}`} className="o-link">{c.web}</a>}
          </div>
        )}
        <p className="o-muted" style={{ fontSize: 12, textAlign: "center" }}>{DISCLAIMER} Finance at {s.rate}% over {s.term_years} years. All-in cost includes site works, the PIM fee, council contributions and the Watercare connection charge. Your lender and adviser confirm the final figures.</p>
        {companyLine(s) && <p className="o-muted" style={{ fontSize: 11.5, textAlign: "center", marginTop: -6 }}>{companyLine(s)}</p>}
      </main>
    </div>
  );
}

const CSS = `
body{background:#F7F4EE;margin:0}
.o-page{font-family:"Plus Jakarta Sans",system-ui,sans-serif;color:#14231C;max-width:640px;margin:0 auto;min-height:100vh}
.o-head{display:flex;justify-content:space-between;align-items:center;padding:14px 18px;background:#F7F4EE}
.o-call{background:#F2694B;color:#fff;text-decoration:none;font-weight:700;padding:8px 14px;border-radius:99px;font-size:14px}
.o-hero{background:#1F4D3A;color:#fff;padding:26px 18px 22px}
.o-hero h1{font-size:28px;line-height:1.1;margin:6px 0 0;font-weight:800;letter-spacing:-.02em}
.o-kick{color:#F2694B;font-weight:800;font-size:12px;letter-spacing:.08em;text-transform:uppercase}
.o-big{background:#F7F4EE;color:#14231C;border-radius:18px;padding:16px 18px;margin-top:18px}
.o-num{font-size:52px;font-weight:800;color:#1F4D3A;letter-spacing:-.03em;line-height:1.05}
.o-num small{font-size:18px;font-weight:600;letter-spacing:0}
.o-main{padding:16px 14px 40px;display:grid;gap:14px}
.o-card{background:#fff;border:1px solid #E2DDD2;border-radius:18px;padding:16px}
.o-card h2{font-size:20px;margin:0;font-weight:800}
.o-best{border:2px solid #F2694B}
.o-tag{background:#F2694B;color:#fff;font-size:11px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;padding:3px 9px;border-radius:99px}
.o-opts{display:grid;gap:14px}
.o-surplus{font-size:34px;font-weight:800;color:#1F4D3A;margin:6px 0 8px}
.o-surplus small{font-size:14px;color:#7D8A83;font-weight:600}
.o-row{display:flex;justify-content:space-between;gap:10px;font-size:14px;padding:7px 0;border-top:1px solid #EFEAE0}
.o-row b{white-space:nowrap}
.o-tot{font-weight:800}
.o-value{background:#1F4D3A;color:#F7F4EE;border-color:#1F4D3A}
.o-value h2{color:#F7F4EE}
.o-link{color:#1F4D3A;font-weight:700;text-decoration:none;font-size:16px}
.o-muted{color:#4A5A52;font-size:14px;line-height:1.5}
.o-field{display:grid;gap:5px;font-weight:700;font-size:14px}
.o-field input,.o-field select{font:inherit;font-weight:500;font-size:16px;padding:12px;border-radius:12px;border:1.5px solid #E2DDD2;background:#fff}
.o-btn{font:inherit;font-weight:800;font-size:17px;padding:15px;border-radius:14px;border:0;background:#F2694B;color:#fff;cursor:pointer}
@media(min-width:560px){.o-opts{grid-template-columns:1fr 1fr}}
`;
