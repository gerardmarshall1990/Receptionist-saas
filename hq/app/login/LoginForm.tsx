"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

export default function LoginForm({ next }: { next: string }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [msg, setMsg] = useState("");
  async function send(e: React.FormEvent) {
    e.preventDefault();
    setState("sending");
    const base = process.env.NEXT_PUBLIC_SITE_URL || window.location.origin;
    const { error } = await supabaseBrowser().auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: `${base}/auth/callback?next=${encodeURIComponent(next || "/")}`, shouldCreateUser: false },
    });
    if (error) { setState("error"); setMsg(error.message); } else setState("sent");
  }
  if (state === "sent") return <p><b>Check your email.</b> The link signs you in on this device.</p>;
  return (
    <form onSubmit={send} className="grid">
      <label className="field">Email<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
      <button className="btn primary" disabled={state === "sending"}>{state === "sending" ? "Sending…" : "Email me a link"}</button>
      {state === "error" && <p className="err">{msg}</p>}
      <p className="small muted">New closers: your admin invites you first.</p>
    </form>
  );
}
