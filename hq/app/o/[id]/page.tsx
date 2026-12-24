import { notFound } from "next/navigation";
import Logo from "@/components/Logo";
import type { Metadata } from "next";
import { supabaseAnon } from "@/lib/supabase/server";
import { siteNumbers, nzd, signedNzd, productLabel, type Product } from "@/lib/finance";
import { planSvg } from "@/lib/plan";
import { DISCLAIMER, rentSourceLine, shortAddress, type OfferSite } from "@/lib/templates/common";
import type { Settings } from "@/lib/types";
import LeadForm from "./LeadForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your granny flat offer · Plus One Homes", robots: { index: false, follow: false } };

export default async function OfferPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { data } = await supabaseAnon().rpc("public_site", { sid: decodeURIComponent(id) });
  if (!data) notFound();
  const site = data as OfferSite & { settings: Settings };
  const s = site.settings;
  const n = siteNumbers(site, s);
  const best: Product = n.best ?? (site.fits_3bed ? "3bed" : "2bed");
  const opts = (["3bed", "2bed"] as const).filter((k) => n[k].fits);
  return (
    <div className="o-page">
      <style>{CSS}</style>
      <header className="o-head"><span role="img" aria-label="Plus One Homes"><Logo size={16} /></span>{s.contact_phone && <a href={`tel:${s.contact_phone}`} className="o-call">Call {s.contact_phone}</a>}</header>
      <section className="o-hero">
        <div className="o-kick">Your personal offer</div>
        <h1>{shortAddress(site.address)}</h1>
        <p style={{ color: "#DDE8E1", marginTop: 4 }}>{site.suburb}</p>
        <div className="o-big">
          <div style={{ fontSize: 13, color: "#4A5A52", fontWeight: 600 }}>{productLabel(best, s)} granny flat · estimated weekly surplus</div>
          <div className="o-num">{signedNzd(n[best].surplus)}</div>
          <div style={{ fontSize: 13, color: "#4A5A52" }}>rent {nzd(n[best].rent)} − repayments {nzd(n[best].repayment)} a week · $0 upfront</div>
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
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><b>{productLabel(k, s)}</b>{n.best === k && <span className="o-tag">Best return</span>}</div>
              <div className="o-surplus">{signedNzd(n[k].surplus)}<small> /week</small></div>
              <div className="o-row"><span>Granny flat + site works{n[k].crane ? " + crane" : ""}</span><b>{nzd(n[k].costs.unit + n[k].costs.site + n[k].costs.crane)}</b></div>
              <div className="o-row"><span>Council contributions</span><b>{nzd(n[k].costs.dc)}</b></div>
              <div className="o-row"><span>Watercare connection charge</span><b>{n[k].costs.igc == null ? "not yet counted" : nzd(n[k].costs.igc)}</b></div>
              <div className="o-row"><span>All-in cost</span><b>{nzd(n[k].allIn)}</b></div>
              <div className="o-row"><span>You pay upfront</span><b>$0</b></div>
              <div className="o-row"><span>Weekly rent (median)</span><b>{nzd(n[k].rent)}</b></div>
              <div className="o-row"><span>Weekly repayment</span><b>{nzd(n[k].repayment)}</b></div>
              <p className="o-muted" style={{ fontSize: 11.5, marginBottom: 0 }}>{rentSourceLine(site, k)}</p>
            </div>))}
        </div>
        <LeadForm siteId={site.site_id} />
        <p className="o-muted" style={{ fontSize: 12, textAlign: "center" }}>{DISCLAIMER} Finance at {s.rate}% over {s.term_years} years. All-in cost includes council contributions{n[best].costs.igc == null ? "; the Watercare connection charge is not counted yet" : " and the Watercare connection charge"}.</p>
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
.o-main{padding:16px 14px 40px;display:grid;gap:14px}
.o-card{background:#fff;border:1px solid #E2DDD2;border-radius:18px;padding:16px}
.o-card h2{font-size:20px;margin:0;font-weight:800}
.o-best{border:2px solid #F2694B}
.o-tag{background:#F2694B;color:#fff;font-size:11px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;padding:3px 9px;border-radius:99px}
.o-opts{display:grid;gap:14px}
.o-surplus{font-size:34px;font-weight:800;color:#1F4D3A;margin:6px 0 8px}
.o-surplus small{font-size:14px;color:#7D8A83;font-weight:600}
.o-row{display:flex;justify-content:space-between;font-size:14px;padding:7px 0;border-top:1px solid #EFEAE0}
.o-muted{color:#4A5A52;font-size:14px;line-height:1.5}
.o-field{display:grid;gap:5px;font-weight:700;font-size:14px}
.o-field input,.o-field select{font:inherit;font-weight:500;font-size:16px;padding:12px;border-radius:12px;border:1.5px solid #E2DDD2;background:#fff}
.o-btn{font:inherit;font-weight:800;font-size:17px;padding:15px;border-radius:14px;border:0;background:#F2694B;color:#fff;cursor:pointer}
@media(min-width:560px){.o-opts{grid-template-columns:1fr 1fr}}
`;
