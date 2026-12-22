"use server";
import { supabaseAnon } from "@/lib/supabase/server";

export async function submitLead(siteId: string, _: unknown, form: FormData): Promise<{ ok: boolean; message: string }> {
  if (String(form.get("website") ?? "")) return { ok: true, message: "Thanks!" }; // honeypot
  const name = String(form.get("name") ?? "").trim();
  const phone = String(form.get("phone") ?? "").trim();
  if (!name) return { ok: false, message: "Please add your name." };
  if (phone.replace(/\D/g, "").length < 7) return { ok: false, message: "Please add a phone number we can call." };
  const { error } = await supabaseAnon().rpc("public_submit_lead", {
    sid: siteId, p_name: name, p_phone: phone,
    p_best_time: String(form.get("best_time") ?? "").trim() || null,
    p_email: String(form.get("email") ?? "").trim() || null,
  });
  if (error) return { ok: false, message: /too many/.test(error.message) ? "We've already had a few requests for this address today. Please call us instead." : "Sorry, that didn't go through. Please try again or call us." };
  return { ok: true, message: `Thanks ${name.split(" ")[0]}! We'll be in touch at your best time to book your free site visit.` };
}
