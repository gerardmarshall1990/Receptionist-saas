"use client";
import { useMemo, useState } from "react";

export function useSort<T>(rows: T[], initial: keyof T, desc = true) {
  const [key, setKey] = useState<keyof T>(initial);
  const [dir, setDir] = useState(desc ? -1 : 1);
  const sorted = useMemo(() => [...rows].sort((a, b) => {
    const x = a[key] as unknown, y = b[key] as unknown;
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * dir;
  }), [rows, key, dir]);
  const th = (k: keyof T, label: string) => ({
    onClick: () => { if (k === key) setDir(-dir); else { setKey(k); setDir(1); } },
    children: label + (k === key ? (dir > 0 ? " ↑" : " ↓") : ""),
  });
  return { sorted, th };
}
