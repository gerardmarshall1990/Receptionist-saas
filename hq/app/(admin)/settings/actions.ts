"use server";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/session";
import { runBriefings } from "@/lib/briefingServer";

/** Settings → Morning briefings → "Generate now" / "Send now": run today's job straight away (ignores the time and day). */
export async function runBriefingsNow(): Promise<{ ok: boolean; message: string }> {
  await requireAdmin();
  try {
    const r = await runBriefings({ force: true });
    revalidatePath("/settings");
    const e = r.emails;
    return { ok: true, message: [`${r.routes.built} route${r.routes.built === 1 ? "" : "s"} ready`,
      e.sent ? `${e.sent} sent` : "", e.preview ? `${e.preview} preview${e.preview === 1 ? "" : "s"} saved` : "",
      e.skipped ? `${e.skipped} already done today` : "", e.failed ? `${e.failed} failed` : "",
      r.routes.failed.length ? `route errors: ${r.routes.failed.join("; ")}` : ""].filter(Boolean).join(" · ") };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}
