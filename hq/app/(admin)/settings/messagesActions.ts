"use server";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/session";
import { runOutbox } from "@/lib/messagesServer";

/** Settings → Messages log → "Send due messages now": the same run pg_cron does every minute. */
export async function runMessagesNow(): Promise<{ ok: boolean; message: string }> {
  await requireAdmin();
  try {
    const r = await runOutbox();
    revalidatePath("/settings");
    return { ok: true, message: r.claimed ? [`${r.claimed} due`, r.sent && `${r.sent} sent`, r.preview && `${r.preview} saved as previews`,
      r.retry && `${r.retry} to retry`, r.failed && `${r.failed} failed`, r.cancelled && `${r.cancelled} cancelled`].filter(Boolean).join(" · ") : "Nothing due." };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}
