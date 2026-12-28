/**
 * Map/list page state <-> URL. A saved view's state (saved_views.state jsonb) is simply the /map query
 * params as an object, so a view and a shared link are the same thing.
 */
import { FILTER_KEYS } from "./points";

/** every key that makes up a view (filters + view mode + sort + columns + heat); `site` is not part of a view */
export const VIEW_KEYS: string[] = [...FILTER_KEYS, "view", "sort", "cols", "heat"];

export type ViewState = Record<string, string>;

export function stateFromParams(sp: URLSearchParams): ViewState {
  const out: ViewState = {};
  for (const k of VIEW_KEYS) { const v = sp.get(k); if (v) out[k] = v; }
  return out;
}
export function paramsFromState(state: Record<string, unknown> | null | undefined): URLSearchParams {
  const p = new URLSearchParams();
  for (const k of VIEW_KEYS) {
    const v = state?.[k];
    if (v != null && v !== "") p.set(k, String(v));
  }
  return p;
}
export function viewHref(state: Record<string, unknown> | null | undefined): string {
  const p = paramsFromState(state);
  return `/map${p.size ? "?" + p : ""}`;
}

export interface SavedView { id: string; owner: string; name: string; shared: boolean; state: ViewState; created_at: string }
/** fired on window after a view is saved/renamed/deleted so the sidebar list reloads */
export const VIEWS_CHANGED = "hq:views-changed";
