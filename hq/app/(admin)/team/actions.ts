"use server";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/session";
import { supabaseService } from "@/lib/supabase/server";

export async function inviteCloser(_: unknown, form: FormData): Promise<{ ok: boolean; message: string }> {
  await requireAdmin();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const name = String(form.get("name") ?? "").trim();
  const phone = String(form.get("phone") ?? "").trim() || null;
  const commission = Number(form.get("commission_per_sale") ?? 0) || 0;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, message: "Enter a valid email." };
  const svc = supabaseService();
  const base = process.env.NEXT_PUBLIC_SITE_URL ?? "";
  const { data, error } = await svc.auth.admin.inviteUserByEmail(email, { data: { name }, redirectTo: `${base}/auth/callback?next=/closer` });
  if (error) return { ok: false, message: error.message };
  // the sign-up trigger created the profile; fill in the rest
  await svc.from("profiles").update({ name, phone, commission_per_sale: commission, email }).eq("id", data.user.id);
  revalidatePath("/team");
  return { ok: true, message: `Invite sent to ${email}. They sign in from the link in that email.` };
}

export async function resendLink(id: string): Promise<{ ok: boolean; message: string }> {
  await requireAdmin();
  const svc = supabaseService();
  const { data: p } = await svc.from("profiles").select("email").eq("id", id).single();
  if (!p?.email) return { ok: false, message: "No email on file." };
  const base = process.env.NEXT_PUBLIC_SITE_URL ?? "";
  const { error } = await svc.auth.signInWithOtp({ email: p.email, options: { shouldCreateUser: false, emailRedirectTo: `${base}/auth/callback?next=/closer` } });
  return error ? { ok: false, message: error.message } : { ok: true, message: `Sign-in link sent to ${p.email}.` };
}
