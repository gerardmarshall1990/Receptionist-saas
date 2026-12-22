"use client";
import { useActionState } from "react";
import { submitLead } from "./actions";

export default function LeadForm({ siteId }: { siteId: string }) {
  const [state, action, pending] = useActionState(submitLead.bind(null, siteId), { ok: false, message: "" });
  if (state.ok) return <div className="o-card" style={{ background: "#1F4D3A", color: "#fff" }}><h2 style={{ color: "#fff" }}>You&apos;re on the list</h2><p style={{ color: "#DDE8E1" }}>{state.message}</p></div>;
  return (
    <form action={action} className="o-card" style={{ display: "grid", gap: 12 }}>
      <h2>Book a free site visit</h2>
      <p className="o-muted" style={{ margin: 0 }}>No cost, no obligation. We&apos;ll check the spot with you and answer your questions.</p>
      <label className="o-field">Your name<input name="name" required autoComplete="name" /></label>
      <label className="o-field">Phone<input name="phone" type="tel" required autoComplete="tel" inputMode="tel" /></label>
      <label className="o-field">Best time to call<select name="best_time" defaultValue=""><option value="">Any time</option><option>Weekday mornings</option><option>Weekday afternoons</option><option>Weekday evenings</option><option>Weekends</option></select></label>
      <label className="o-field">Email (optional)<input name="email" type="email" autoComplete="email" /></label>
      <input name="website" tabIndex={-1} autoComplete="off" style={{ position: "absolute", left: -9999 }} aria-hidden />
      {state.message && <p style={{ color: "#B8432A", margin: 0, fontWeight: 600 }}>{state.message}</p>}
      <button className="o-btn" disabled={pending}>{pending ? "Sending…" : "Call me back"}</button>
      <p className="o-muted" style={{ fontSize: 12, margin: 0 }}>We only use your details to contact you about this offer.</p>
    </form>
  );
}
