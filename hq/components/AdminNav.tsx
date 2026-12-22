"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";

const LINKS = [
  ["/map", "Map"], ["/dashboard", "Dashboard"], ["/territories", "Territories"], ["/leads", "Leads"],
  ["/deals", "Deals"], ["/team", "Team"], ["/downloads", "Downloads"], ["/settings", "Settings"],
] as const;

export default function AdminNav({ name }: { name: string }) {
  const path = usePathname();
  return (
    <nav className="side">
      <div className="logo"><img src="/brand/logo.svg" alt="Plus One Homes" style={{ height: 30, display: "block" }} /></div>
      {LINKS.map(([href, label]) => (
        <Link key={href} href={href} className={path.startsWith(href) ? "on" : ""}>{label}</Link>
      ))}
      <Link href="/closer">Closer view</Link>
      <div className="foot">
        <div style={{ fontWeight: 700 }}>{name}</div>
        <button className="btn ghost sm" style={{ color: "#DDE8E1", padding: 0 }}
          onClick={async () => { await supabaseBrowser().auth.signOut(); window.location.href = "/login"; }}>Sign out</button>
      </div>
    </nav>
  );
}
