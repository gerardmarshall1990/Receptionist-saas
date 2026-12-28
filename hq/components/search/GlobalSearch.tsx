"use client";
/** The admin header search (every admin screen; mounted in app/(admin)/layout.tsx). "/" focuses it. */
import { useEffect, useRef } from "react";
import { slashOpensSearch } from "@/lib/search";
import SearchBox from "./SearchBox";
import "./search.css";

export default function GlobalSearch() {
  const input = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!slashOpensSearch(e, document.activeElement as HTMLElement | null)) return;
      e.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return (
    <header className="hq-topbar">
      <SearchBox mode="admin" isAdmin inputRef={input} />
    </header>
  );
}
