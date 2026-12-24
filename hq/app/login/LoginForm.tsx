"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

export default function LoginForm({ next }: { next: string }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [msg, setMsg] = useState("");
  const [firstAdmin, setFirstAdmin] = useState(false);
  useEffect(() => { supabaseBrowser().rpc("setup_needed").then(({ data }: { data: boolean | null }) => setFirstAdmin(Boolean(data))); }, []);
  async function send(e: React.FormEvent) {
    e.preventDefault();
    setState("sending");
    const base = process.env.NEXT_PUBLIC_SITE_URL || window.location.origin;
    const { error } = await supabaseBrowser().auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: `${base}/auth/callback?next=${encodeURIComponent(next || "/")}`, shouldCreateUser: firstAdmin },
    });
    if (error) { setState("error"); setMsg(/signups? not allowed|not found/i.test(error.message) ? "That email isn't on the team yet. Ask your admin for an invite." : error.message); } else setState("sent");
  }
  if (state === "sent") return <p><b>Check your email.</b> The link signs you in on this device.</p>;
  return (
    <form onSubmit={send} className="grid">
      {firstAdmin && <p className="small" style={{ margin: 0 }}><b>First sign-in.</b> No admin exists yet: the email you enter becomes the HQ admin.</p>}
      <label className="field">Email<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
      <button className="btn primary" disabled={state === "sending"}>{state === "sending" ? "Sending…" : "Email me a link"}</button>
      {state === "error" && <p className="err">{msg}</p>}
      <p className="small muted">New closers: your admin invites you first.</p>
    </form>
  );
}
