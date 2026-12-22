import "server-only";
import { supabaseService } from "./supabase/server";
import { getSettings } from "./session";
import { runStep, type JobRow } from "./jobs";

/** Claim a job, run one step, and if more remains ask the server to run the next step in a fresh invocation. */
export async function runJob(id: string, origin: string): Promise<{ done: boolean; error?: string }> {
  const svc = supabaseService();
  const { data } = await svc.rpc("claim_job", { jid: id, p_seconds: 240 });
  const job = (data as JobRow[] | null)?.[0];
  if (!job) return { done: false, error: "busy or finished" };
  try {
    const settings = await getSettings(svc);
    const done = await runStep(svc, job, settings);
    if (!done) {
      await svc.from("jobs").update({ locked_until: null }).eq("id", id);
      await kick(id, origin);
    }
    return { done };
  } catch (e) {
    await svc.from("jobs").update({ status: "failed", error: (e as Error).message.slice(0, 1000), locked_until: null, updated_at: new Date().toISOString() }).eq("id", id);
    return { done: false, error: (e as Error).message };
  }
}

/** Fire the next step without waiting for it (the next invocation runs on its own time budget). */
export async function kick(id: string, origin: string) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 2500);
  try {
    await fetch(`${process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || origin}/api/jobs/run`, {
      method: "POST", signal: ctl.signal,
      headers: { "content-type": "application/json", "x-job-secret": process.env.JOB_SECRET ?? "" },
      body: JSON.stringify({ id }),
    });
  } catch { /* aborted on purpose: the request is already on its way */ } finally { clearTimeout(t); }
}
