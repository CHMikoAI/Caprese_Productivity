import ClientOnly from "@/components/ClientOnly";
import FocusView from "@/components/focus/FocusView";
import SetupBanner from "@/components/SetupBanner";
import { PageSkeleton } from "@/components/Skeleton";
import { getSupabase } from "@/lib/supabase";
import type { FocusSession } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function FocusPage() {
  const sb = getSupabase();
  let sessions: FocusSession[] = [];

  if (sb) {
    // A few sessions a week — years of them still fit in one request, and the
    // whole log powers the weeks chart and the history client-side.
    const { data } = await sb
      .from("focus_sessions")
      .select("*")
      .order("started_at", { ascending: false })
      .limit(5000);
    sessions = data ?? [];
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!sb && <SetupBanner />}
      <ClientOnly fallback={<PageSkeleton />}>
        <FocusView initialSessions={sessions} />
      </ClientOnly>
    </div>
  );
}
