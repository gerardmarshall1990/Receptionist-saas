import LoginForm from "./LoginForm";
import Logo from "@/components/Logo";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  return (
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 16 }}>
      <div className="card pad" style={{ width: "100%", maxWidth: 380, padding: 28 }}>
        <div style={{ marginBottom: 22 }}><Logo size={20} /></div>
        <div className="eyebrow">Plus One HQ</div>
        <h1 style={{ margin: "4px 0 6px", fontSize: 28 }}>Sign in</h1>
        <p className="muted" style={{ marginTop: 0 }}>We&apos;ll email you a sign-in link.</p>
        {sp.inactive && <p className="err">This account has been deactivated. Ask your admin.</p>}
        {sp.error && <p className="err">That link didn&apos;t work or has expired. Request a new one.</p>}
        <LoginForm next={sp.next ?? ""} />
      </div>
    </main>
  );
}
