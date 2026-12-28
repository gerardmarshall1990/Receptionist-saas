"use client";
/**
 * Search in the closer app header (CloserShell mounts it as a full-width row under the logo). Picking a site opens
 * its door screen (/closer?site=<id>), a lead goes to My leads (/closer/leads#<id>).
 * Sites, street and suburb groups only count and show the sites this closer can work (the same rule as the map's
 * Row Level Security); leads are only their own. Street / suburb groups have no list / map buttons here (the closer
 * app has no list filters): the top sites under each group open the door screen.
 */
import { useEffect, useRef } from "react";
import { slashOpensSearch } from "@/lib/search";
import SearchBox from "./SearchBox";
import "./search.css";

export default function CloserSearch() {
  const input = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!slashOpensSearch(e, document.activeElement as HTMLElement | null)) return;
      e.preventDefault();
      input.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="cs-row">
      <SearchBox mode="closer" isAdmin={false} inputRef={input} />
    </div>
  );
}
