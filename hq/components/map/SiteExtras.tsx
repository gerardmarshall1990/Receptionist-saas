"use client";
/**
 * Extra site-panel sections: tags and follow-ups. Rendered by SitePanel below the activity list (which
 * already shows notes and the "Add an admin note" box, so notes aren't repeated here).
 * Owned by the team-features work; SitePanel only renders <SiteExtras siteId=... />.
 */
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import TagEditor from "@/components/team/TagEditor";
import FollowUps, { type Person } from "@/components/team/FollowUps";

export default function SiteExtras({ siteId }: { siteId: string }) {
  const sb = supabaseBrowser();
  const [tags, setTags] = useState<string[] | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [closer, setCloser] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const [s, u, p] = await Promise.all([
        sb.from("sites").select("tags,assigned_closer,territories(closer_id)").eq("site_id", siteId).maybeSingle(),
        sb.auth.getUser(),
        sb.from("profiles").select("id,name,email").eq("active", true).order("name"),
      ]);
      if (!live) return;
      const row = s.data as { tags: string[] | null; assigned_closer: string | null; territories: { closer_id: string | null } | null } | null;
      setTags(row?.tags ?? []);
      setCloser(row?.assigned_closer ?? row?.territories?.closer_id ?? null);
      setMe(u.data.user?.id ?? null);
      setPeople((p.data ?? []) as Person[]);
    })();
    return () => { live = false; };
  }, [sb, siteId]);

  if (tags == null || !me) return null;
  return (
    <>
      <div style={{ borderTop: "1px solid var(--line)", paddingTop: 14, fontSize: 13, display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ fontWeight: 700 }}>Tags</div>
        <TagEditor siteId={siteId} initial={tags} onChange={setTags} />
      </div>
      <div style={{ borderTop: "1px solid var(--line)", paddingTop: 14 }}>
        <FollowUps siteId={siteId} meId={me} admin people={people} defaultAssignee={closer ?? me} />
      </div>
    </>
  );
}
