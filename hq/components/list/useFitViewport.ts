"use client";
import { useLayoutEffect, type RefObject } from "react";

const MARGIN = 8;

/**
 * Keep an absolutely positioned popover inside the viewport: nudge it sideways when it would cross the left or
 * right edge, open it upwards when there is more room above its anchor, and cap its height (scrolling inside)
 * when it would still run off the screen. Re-fits on resize.
 */
export function useFitViewport(ref: RefObject<HTMLElement | null>, open: boolean, opt: { flip?: boolean } = {}) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!open || !el) return;
    const base = el.style.maxHeight;  // the popover's own cap, if any
    const baseTop = el.style.top, baseBottom = el.style.bottom;
    const fit = () => {
      el.style.translate = "";
      el.style.maxHeight = base;
      el.style.top = baseTop; el.style.bottom = baseBottom;
      const vw = document.documentElement.clientWidth, vh = window.innerHeight;
      const r = el.getBoundingClientRect();
      let dx = 0;
      if (r.right > vw - MARGIN) dx = vw - MARGIN - r.right;
      if (r.left + dx < MARGIN) dx = MARGIN - r.left;
      if (dx) el.style.translate = `${Math.round(dx)}px 0`;
      let room = vh - r.top - MARGIN;
      // cramped below (under ~220px) with more room above the anchor (a button near the bottom of a phone screen): open upwards
      const anchor = el.offsetParent?.getBoundingClientRect();
      if (room < Math.min(r.height, 220) && anchor && anchor.top - MARGIN > room && opt.flip !== false) {
        el.style.top = "auto"; el.style.bottom = "calc(100% + 6px)";
        room = anchor.top - 6 - MARGIN;
      }
      if (r.height > room) { el.style.maxHeight = `${Math.max(120, Math.floor(room))}px`; el.style.overflowY = "auto"; }
      contentH = el.scrollHeight;
    };
    let contentH = -1;
    fit();
    // content that arrives later (search results) re-fits; the max-height fit() sets doesn't change scrollHeight
    const ro = new ResizeObserver(() => { if (el.scrollHeight !== contentH) fit(); });
    ro.observe(el);
    for (const c of Array.from(el.children)) ro.observe(c);
    window.addEventListener("resize", fit);
    return () => { window.removeEventListener("resize", fit); ro.disconnect(); };
  }, [ref, open, opt.flip]);
}
