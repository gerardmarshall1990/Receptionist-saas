"use client";
/**
 * Pipeline board (admins): a column per deal stage with counts and value; drag a card to another column, or use the
 * card's "Move to" menu (keyboard and phones). The move shows straight away and is undone if the database refuses it
 * (cooling-off, permissions): the refusal is shown as it came back. Columns a dragged deal can't go to are greyed out
 * with the reason. Days in stage and "stuck" come from deal_stage_age() and the alert lines in Settings → Deal alerts.
 */
import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { supabaseBrowser } from "@/lib/supabase/client";
import { nzd } from "@/lib/finance";
import { DEAL_STAGES, DEAL_STAGE_LABEL } from "@/lib/types";
import { ageLine, coolingRuns, filterDeals, groupByStage, moveCheck, moved, type AlertLines, type BoardDeal } from "@/lib/pipeline";
import { coolingLabel } from "@/components/admin/CoolingOff";
import css from "./pipeline.module.css";

const short = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}m` : v >= 1e3 ? `$${Math.round(v / 1e3)}k` : nzd(v));

export default function PipelineBoard({ initial, closers, lines, loadError }: { initial: BoardDeal[]; closers: { id: string; name: string }[]; lines: AlertLines; loadError: string | null }) {
  const sb = supabaseBrowser();
  const [deals, setDeals] = useState(initial);
  const [closer, setCloser] = useState("");
  const [q, setQ] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [err, setErr] = useState(loadError ? `Couldn't load deals: ${loadError}` : "");
  const [note, setNote] = useState("");
  const errRef = useRef<HTMLDivElement>(null);

  const shown = useMemo(() => filterDeals(deals, { closer, q }), [deals, closer, q]);
  const cols = useMemo(() => groupByStage(shown), [shown]);
  const drag = dragging ? deals.find((d) => d.id === dragging) ?? null : null;
  const open = shown.filter((d) => d.stage !== "cancelled" && d.stage !== "delivered");
  const stuck = shown.filter((d) => d.stuck).length;

  async function move(id: string, to: string) {
    const d = deals.find((x) => x.id === id);
    if (!d || busy.has(id)) return;
    const chk = moveCheck(d, to);
    if (!chk.ok) { if (to !== d.stage) { setErr(`${d.address}: ${chk.reason}`); errRef.current?.focus(); } return; }
    setErr(""); setNote("");
    setDeals((ds) => ds.map((x) => (x.id === id ? moved(x, to, lines) : x)));
    setBusy((b) => new Set(b).add(id));
    const { data, error } = await sb.from("deals").update({ stage: to }).eq("id", id).select("id,stage,stage_entered_at,cooling_off_until").single();
    setBusy((b) => { const n = new Set(b); n.delete(id); return n; });
    if (error || !data) {
      setDeals((ds) => ds.map((x) => (x.id === id ? d : x)));                    // undo: back where it was
      setErr(`Couldn't move ${d.address} to ${DEAL_STAGE_LABEL[to]}: ${error?.message ?? "no change saved"}`);
      requestAnimationFrame(() => errRef.current?.focus());
      return;
    }
    setDeals((ds) => ds.map((x) => (x.id === id ? { ...x, stage: data.stage, entered_at: data.stage_entered_at ?? x.entered_at, cooling_off_until: data.cooling_off_until } : x)));
    setNote(`Moved ${d.address} to ${DEAL_STAGE_LABEL[to]}.`);
  }

  return (
    <main className={`main ${css.main}`}>
      <div className="pagehead">
        <div>
          <div className="eyebrow">{open.length} open {open.length === 1 ? "deal" : "deals"} · {nzd(open.reduce((s, d) => s + (d.all_in_cost ?? 0), 0))} all-in{stuck ? <> · <span style={{ color: "var(--coral-dark)" }}>{stuck} stuck</span></> : null}</div>
          <h1>Pipeline</h1>
        </div>
        <div className={css.filters}>
          <input type="search" placeholder="Search address or closer" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search deals" />
          <select value={closer} onChange={(e) => setCloser(e.target.value)} aria-label="Closer">
            <option value="">All closers</option>
            {closers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value="none">No closer</option>
          </select>
          <Link className="btn" href="/deals">List</Link>
        </div>
      </div>
      <p className="small muted" style={{ margin: "-12px 0 12px" }}>
        Drag a card to another stage, or use its <b>Move to</b> menu. Red cards are past their stage&apos;s alert line
        (<Link href="/settings#deal-alerts">Settings → Deal alerts</Link>); admins get an email and a notification once per stage.
      </p>
      <div ref={errRef} tabIndex={-1} role="alert" className={err ? css.alert : undefined}>
        {err && <><span>{err}</span><button className="btn ghost sm" onClick={() => setErr("")} aria-label="Dismiss">✕</button></>}
      </div>
      <div className={css.sr} aria-live="polite">{note}</div>

      <div className={css.board}>
        {cols.map((c) => {
          const chk = drag ? moveCheck(drag, c.stage) : null;
          const blocked = !!drag && drag.stage !== c.stage && !chk?.ok;
          return (
            <section key={c.stage} aria-label={`${c.label}: ${c.count} ${c.count === 1 ? "deal" : "deals"}`} data-stage={c.stage}
              className={`${css.col} ${over === c.stage && !blocked ? css.over : ""} ${blocked ? css.blocked : ""} ${c.stage === "cancelled" ? css.cancelled : ""}`}
              onDragOver={(e) => { if (!drag || blocked || drag.stage === c.stage) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (over !== c.stage) setOver(c.stage); }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver((o) => (o === c.stage ? null : o)); }}
              onDrop={(e) => { e.preventDefault(); const id = e.dataTransfer.getData("text/plain") || dragging; setOver(null); setDragging(null); if (id) move(id, c.stage); }}>
              <header className={css.head}>
                <div className="spread"><b>{c.label}</b><span className="chip soft">{c.count}</span></div>
                <div className="small muted">{c.value ? `${short(c.value)} all-in` : "—"}{c.fees ? ` · ${short(c.fees)} fees` : ""}{c.stuck ? <span style={{ color: "var(--coral-dark)", fontWeight: 700 }}> · {c.stuck} stuck</span> : null}</div>
              </header>
              {blocked && <div className={css.why}>{chk?.reason}</div>}
              <div className={css.cards}>
                {c.deals.length === 0 && !blocked && <div className={css.empty}>No deals</div>}
                {c.deals.map((d) => <Card key={d.id} d={d} busy={busy.has(d.id)} dragging={dragging === d.id}
                  onDragStart={(e) => { e.dataTransfer.setData("text/plain", d.id); e.dataTransfer.effectAllowed = "move"; setDragging(d.id); setErr(""); }}
                  onDragEnd={() => { setDragging(null); setOver(null); }} onMove={(to) => move(d.id, to)} />)}
              </div>
            </section>);
        })}
      </div>
    </main>
  );
}

function Card({ d, busy, dragging, onDragStart, onDragEnd, onMove }: { d: BoardDeal; busy: boolean; dragging: boolean;
  onDragStart: (e: React.DragEvent) => void; onDragEnd: () => void; onMove: (to: string) => void }) {
  const age = ageLine(d);
  const cooling = coolingRuns(d) && d.cooling_off_until ? coolingLabel(d.cooling_off_until) : null;
  return (
    <article className={`${css.card} ${age.tone === "stuck" ? css.stuck : ""} ${dragging ? css.dragging : ""}`} draggable={!busy}
      onDragStart={onDragStart} onDragEnd={onDragEnd} aria-busy={busy} data-deal={d.id}>
      <div className="spread" style={{ alignItems: "flex-start", gap: 6 }}>
        <Link href={`/deals/${d.id}`} className={css.addr} draggable={false}>{d.address}</Link>
        <span className={css.grip} aria-hidden="true">⠿</span>
      </div>
      <div className="small muted">{[d.suburb, d.product === "2bed" ? "2-bed" : "3-bed", d.closer ?? "No closer"].filter(Boolean).join(" · ")}</div>
      <div className={css.meta}>
        <span className={age.tone === "stuck" ? css.stuckTag : css.age}>{age.text}</span>
        {d.all_in_cost != null && <span className="small num" style={{ fontWeight: 700 }}>{nzd(d.all_in_cost)}</span>}
      </div>
      {cooling && <span className="chip coral" title="Until then it can have its site check or be cancelled">{cooling}</span>}
      <label className={css.moveTo}>
        <span className={css.sr}>Move {d.address} to</span>
        <select value="" disabled={busy} onChange={(e) => { if (e.target.value) onMove(e.target.value); }} aria-label={`Move ${d.address} to another stage`}>
          <option value="">{busy ? "Saving…" : "Move to…"}</option>
          {DEAL_STAGES.filter((s) => s !== d.stage).map((s) => {
            const chk = moveCheck(d, s);
            return <option key={s} value={s} disabled={!chk.ok}>{DEAL_STAGE_LABEL[s]}{chk.ok ? "" : " (cooling-off)"}</option>;
          })}
        </select>
      </label>
    </article>
  );
}
