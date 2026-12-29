"use client";
/**
 * Settings → Lenders: who lender packs can be emailed to (name, contact, email, phone, referral fee, active).
 * Admin only (lenders RLS, migration 24). Inactive lenders stay on old deals but can't be picked for a new send.
 */
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { isEmail } from "@/lib/providers";

export interface LenderRow { id: string; name: string; contact_name: string; email: string; phone: string; referral_fee: number | null; active: boolean }
const BLANK = { name: "", contact_name: "", email: "", phone: "", referral_fee: "" };

export default function LendersPanel({ initial }: { initial: LenderRow[] }) {
  const sb = supabaseBrowser();
  const [rows, setRows] = useState(initial);
  const [add, setAdd] = useState(BLANK);
  const [msg, setMsg] = useState("");

  const clean = (r: { name: string; contact_name: string; email: string; phone: string; referral_fee: string | number | null }) => {
    const name = r.name.trim(), email = r.email.trim();
    if (!name) return { error: "A lender needs a name." };
    if (email && !isEmail(email)) return { error: `${email} isn't an email address.` };
    const fee = r.referral_fee === "" || r.referral_fee == null ? null : Number(r.referral_fee);
    if (fee != null && (!Number.isFinite(fee) || fee < 0)) return { error: "The referral fee must be a number of dollars, or blank." };
    return { value: { name, contact_name: r.contact_name.trim(), email, phone: r.phone.trim(), referral_fee: fee } };
  };
  async function create(e: React.FormEvent) {
    e.preventDefault(); setMsg("");
    const c = clean(add);
    if ("error" in c) return setMsg(c.error!);
    const { data, error } = await sb.from("lenders").insert(c.value).select().single();
    if (error) return setMsg(error.message);
    setRows([...rows, data as LenderRow].sort((a, b) => a.name.localeCompare(b.name))); setAdd(BLANK); setMsg(`Added ${c.value.name}.`);
  }
  async function patch(id: string, p: Partial<LenderRow>) {
    setMsg("");
    const cur = rows.find((r) => r.id === id)!;
    if ("name" in p || "email" in p || "referral_fee" in p) {
      const c = clean({ ...cur, ...p, referral_fee: p.referral_fee === undefined ? cur.referral_fee : p.referral_fee });
      if ("error" in c) return setMsg(c.error!);
    }
    const { data, error } = await sb.from("lenders").update(p).eq("id", id).select().single();
    if (error) return setMsg(error.message);
    setRows(rows.map((r) => (r.id === id ? (data as LenderRow) : r))); setMsg("Saved ✓");
  }
  async function remove(r: LenderRow) {
    if (!confirm(`Delete ${r.name}? Deals that used it keep their history but lose the link. Making it inactive keeps everything.`)) return;
    const { error } = await sb.from("lenders").delete().eq("id", r.id);
    if (error) return setMsg(error.message);
    setRows(rows.filter((x) => x.id !== r.id));
  }
  const txt = (r: LenderRow, k: "name" | "contact_name" | "email" | "phone", label: string) => (
    <input aria-label={`${r.name} ${label}`} defaultValue={r[k]} onBlur={(e) => { const v = e.target.value.trim(); if (v !== r[k]) patch(r.id, { [k]: v }); }} />);

  return (
    <div className="card pad" id="lender-list" style={{ marginBottom: 16 }}>
      <div className="spread"><h2>Lenders</h2><span className="small muted">{rows.filter((r) => r.active).length} active</span></div>
      <p className="small muted">Lender packs are emailed from a deal page to one of the active lenders here. The referral fee is what the lender pays us per funded deal (blank = the default in Settings).</p>
      <div style={{ overflowX: "auto" }}>
        <table className="data">
          <thead><tr><th>Name</th><th>Contact</th><th>Email</th><th>Phone</th><th>Referral fee ($)</th><th>Active</th><th></th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={7} className="empty">No lenders yet. Add the first one below.</td></tr>}
            {rows.map((r) => (
              <tr key={r.id} style={r.active ? undefined : { opacity: 0.6 }}>
                <td>{txt(r, "name", "name")}</td><td>{txt(r, "contact_name", "contact")}</td><td>{txt(r, "email", "email")}</td><td>{txt(r, "phone", "phone")}</td>
                <td><input type="number" min={0} step="any" aria-label={`${r.name} referral fee`} defaultValue={r.referral_fee ?? ""} style={{ width: 110 }}
                  onBlur={(e) => { const v = e.target.value === "" ? null : Number(e.target.value); if (v !== (r.referral_fee == null ? null : Number(r.referral_fee))) patch(r.id, { referral_fee: v }); }} /></td>
                <td><input type="checkbox" aria-label={`${r.name} active`} checked={r.active} onChange={(e) => patch(r.id, { active: e.target.checked })} /></td>
                <td><button className="btn ghost sm" onClick={() => remove(r)}>Delete</button></td>
              </tr>))}
          </tbody>
        </table>
      </div>
      <form onSubmit={create} className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 12, alignItems: "flex-end" }}>
        <label className="field" style={{ flex: "1 1 160px" }}>Name<input value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} required /></label>
        <label className="field" style={{ flex: "1 1 140px" }}>Contact<input value={add.contact_name} onChange={(e) => setAdd({ ...add, contact_name: e.target.value })} /></label>
        <label className="field" style={{ flex: "1 1 180px" }}>Email<input type="email" value={add.email} onChange={(e) => setAdd({ ...add, email: e.target.value })} /></label>
        <label className="field" style={{ flex: "1 1 120px" }}>Phone<input value={add.phone} onChange={(e) => setAdd({ ...add, phone: e.target.value })} /></label>
        <label className="field" style={{ flex: "0 1 120px" }}>Referral fee ($)<input type="number" min={0} step="any" value={add.referral_fee} onChange={(e) => setAdd({ ...add, referral_fee: e.target.value })} /></label>
        <button className="btn primary">Add lender</button>
      </form>
      {msg && <p className={msg.startsWith("Saved") || msg.startsWith("Added") ? "muted small" : "err small"} role="status">{msg}</p>}
    </div>
  );
}
