"use client";
/**
 * Signed agreement on a deal: upload a PDF, JPG or PNG (10 MB) to the private deal-docs bucket (admins only), view or
 * replace it. The type is checked from the file's first bytes; the bucket enforces type and size again.
 */
import { useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { AGREEMENT_BUCKET, agreementPath, checkAgreementFile, sniffType } from "@/lib/lenderPack";

/* eslint-disable @typescript-eslint/no-explicit-any */
export default function AgreementUpload({ deal, onSaved }: { deal: any; onSaved: (d: any) => void }) {
  const sb = supabaseBrowser();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");

  async function upload(f: File) {
    setMsg("");
    const chk = checkAgreementFile(f);
    if (!chk.ok) return setMsg(chk.error);
    const real = sniffType(new Uint8Array(await f.slice(0, 8).arrayBuffer()));
    if (real !== f.type) return setMsg("That file isn't really a PDF, JPG or PNG.");
    setBusy("Uploading…");
    const path = agreementPath(deal.id, chk.ext);
    const up = await sb.storage.from(AGREEMENT_BUCKET).upload(path, f, { contentType: f.type, upsert: false });
    if (up.error) { setBusy(""); return setMsg(`Upload failed: ${up.error.message}`); }
    const { data, error } = await sb.from("deals").update({ agreement_path: path, agreement_name: f.name.slice(0, 200), agreement_type: f.type, agreement_size: f.size })
      .eq("id", deal.id).select().single();
    if (error || !data) {
      await sb.storage.from(AGREEMENT_BUCKET).remove([path]);
      setBusy(""); return setMsg(`Couldn't save it on the deal: ${error?.message ?? "no change"}`);
    }
    if (deal.agreement_path && deal.agreement_path !== path) await sb.storage.from(AGREEMENT_BUCKET).remove([deal.agreement_path]);
    setBusy(""); setMsg("Uploaded ✓"); onSaved(data);
  }
  async function view() {
    setMsg("");
    const { data, error } = await sb.storage.from(AGREEMENT_BUCKET).createSignedUrl(deal.agreement_path, 300);
    if (error || !data) return setMsg(error?.message ?? "Couldn't open it");
    window.open(data.signedUrl, "_blank", "noopener");
  }

  const has = !!deal.agreement_path;
  return (
    <div className="card pad grid" id="agreement" style={{ alignContent: "start" }}>
      <h3>Signed agreement</h3>
      {has ? (
        <div className="small">
          <b style={{ overflowWrap: "anywhere" }}>{deal.agreement_name ?? "Agreement"}</b>
          <div className="muted">{deal.agreement_type === "application/pdf" ? "PDF" : "Image"}{deal.agreement_size ? ` · ${deal.agreement_size >= 1048576 ? `${(deal.agreement_size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(deal.agreement_size / 1024))} KB`}` : ""}
            {deal.agreement_uploaded_at ? ` · uploaded ${new Date(deal.agreement_uploaded_at).toLocaleDateString("en-NZ", { timeZone: "Pacific/Auckland" })}` : ""}</div>
        </div>) : <p className="small muted" style={{ margin: 0 }}>Not uploaded yet. The lender pack ends with this file: scan or photograph the signed agreement and upload it here.</p>}
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <input ref={input} type="file" accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" hidden
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload(f); }} aria-label="Signed agreement file" />
        <button type="button" className={`btn ${has ? "" : "primary"}`} disabled={!!busy} onClick={() => input.current?.click()}>{busy || (has ? "Replace" : "Upload signed agreement")}</button>
        {has && <button type="button" className="btn" onClick={view}>View</button>}
      </div>
      <span className="small muted">PDF, JPG or PNG, up to 10 MB. Only admins can see it.</span>
      {msg && <span className={`small ${msg.endsWith("✓") ? "muted" : "err"}`} role="status">{msg}</span>}
    </div>
  );
}
