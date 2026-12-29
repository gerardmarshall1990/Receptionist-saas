import { describe, expect, it, vi } from "vitest";

const upserts: { table: string; row: Record<string, unknown> }[] = [];
vi.mock("../lib/supabase/client", () => ({
  supabaseBrowser: () => ({
    from: (table: string) => ({ upsert: async (row: Record<string, unknown>) => { record(table, row); return { error: null }; } }),
  }),
}));
function record(table: string, row: Record<string, unknown>) { upserts.push({ table, row }); }
vi.stubGlobal("navigator", { onLine: true });
const store = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });

describe("offline queue", () => {
  it("carries the not-interested reason and note with the activity", async () => {
    const { enqueue, sync, pending } = await import("../lib/offline");
    enqueue({ kind: "activity", id: "c1", row: { client_id: "c1", site_id: "A1", closer_id: "u", type: "not_interested", reason: "other", note: "Selling soon" } });
    await sync();
    expect(upserts).toEqual([{ table: "activities", row: { client_id: "c1", site_id: "A1", closer_id: "u", type: "not_interested", reason: "other", note: "Selling soon" } }]);
    expect(pending()).toEqual([]);
  });
});
