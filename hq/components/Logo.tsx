/** The Plus One mark (two house outlines + coral plus) with a wordmark, as in design/. */
export function LogoMark({ stroke = "#1F4D3A", width = 52 }: { stroke?: string; width?: number }) {
  return (
    <svg width={width} height={Math.round((width * 40) / 52)} viewBox="0 0 52 40" aria-hidden="true" style={{ flex: "none" }}>
      <path d="M3 20 L15 9 L27 20 V36 H3 Z" fill="none" stroke={stroke} strokeWidth="3" strokeLinejoin="round" />
      <path d="M21 23 L31 14 L41 23 V36 H27" fill="none" stroke={stroke} strokeWidth="3" strokeLinejoin="round" />
      <path d="M44 4 V16 M38 10 H50" stroke="#F2694B" strokeWidth="3.5" strokeLinecap="round" />
    </svg>
  );
}
export default function Logo({ light = false, word = "Plus One Homes", size = 18 }: { light?: boolean; word?: string; size?: number }) {
  const ink = light ? "#F7F4EE" : "#1F4D3A";
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: Math.round(size * 0.55), color: ink, fontWeight: 800, fontSize: size, lineHeight: 1, letterSpacing: "-.01em" }}>
      <LogoMark stroke={ink} width={Math.round(size * 2)} />
      {word}
    </span>
  );
}
