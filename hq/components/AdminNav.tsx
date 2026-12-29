"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
import { LogoMark } from "@/components/Logo";
import SavedViewsNav from "@/components/list/SavedViewsNav";

const LINKS = [
  ["/map", "Map"], ["/dashboard", "Dashboard"], ["/campaigns", "Campaigns"], ["/territories", "Territories"], ["/leads", "Leads"], ["/calendar", "Calendar"],
  ["/downloads", "Offers and mailers"], ["/deals", "Deals"], ["/team", "Team"], ["/settings", "Settings"],
] as const;

export default function AdminNav({ name }: { name: string }) {
  const path = usePathname();
  return (
    <nav className="side" aria-label="Main">
      <Link href="/map" className="brand" aria-label="Plus One Homes">
        <LogoMark stroke="#F7F4EE" width={36} />
        <span className="word">Plus One Homes</span>
      </Link>
      {LINKS.map(([href, label]) => (
        <Link key={href} href={href} className={`nav ${path.startsWith(href) ? "on" : ""}`}>{label}</Link>
      ))}
      <div className="sep" />
      <SavedViewsNav />
      <Link href="/closer" className="nav">Closer view</Link>
      <div className="foot">
        <div style={{ fontWeight: 700, color: "#F7F4EE" }}>{name}</div>
        <button className="btn ghost sm"
          onClick={async () => { await supabaseBrowser().auth.signOut(); window.location.href = "/login"; }}>Sign out</button>
      </div>
    </nav>
  );
}
