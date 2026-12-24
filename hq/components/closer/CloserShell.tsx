"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { onQueueChange, pending, sync } from "@/lib/offline";
import { LogoMark } from "@/components/Logo";

export default function CloserShell({ children, name, isAdmin }: { children: React.ReactNode; name: string; isAdmin: boolean }) {
  const path = usePathname();
  const [online, setOnline] = useState(true);
  const [queued, setQueued] = useState(0);
  const [failed, setFailed] = useState(0);
  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
    const upd = () => { const q = pending(); setQueued(q.filter((o) => !o.error).length); setFailed(q.filter((o) => o.error).length); };
    const net = () => setOnline(navigator.onLine);
    upd(); net();
    const off = onQueueChange(upd);
    window.addEventListener("online", net); window.addEventListener("offline", net);
    return () => { off(); window.removeEventListener("online", net); window.removeEventListener("offline", net); };
  }, []);
  const tab = (href: string, label: string) => (
    <Link href={href} className={`ctab ${path === href ? "on" : ""}`}>{label}</Link>
  );
  return (
    <div className="closer">
      <header className="chead">
        <span className="row" style={{ gap: 8, minWidth: 0 }} aria-label="Plus One Homes">
          <LogoMark stroke="#F7F4EE" width={30} />
          <span className="word">Plus One Homes</span>
        </span>
        <div className="row small" style={{ gap: 6 }}>
          {!online && <span className="chip dark">Offline</span>}
          {queued > 0 && <button className="chip coral" onClick={() => sync()}>{queued} to sync</button>}
          {failed > 0 && <Link href="/closer/leads#sync" className="chip dark">{failed} failed</Link>}
          {isAdmin && <Link href="/map" className="chip">HQ</Link>}
          <span style={{ color: "#CFE3D8" }}>{name.split(" ")[0]}</span>
        </div>
      </header>
      <div className="cbody">{children}</div>
      <nav className="cnav">{tab("/closer", "Route")}{tab("/closer/leads", "My leads")}{tab("/closer/visits", "Visits")}</nav>
    </div>
  );
}
