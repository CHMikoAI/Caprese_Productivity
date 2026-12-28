import ClientOnly from "@/components/ClientOnly";
import SetupBanner from "@/components/SetupBanner";
import PlannerView from "@/components/planner/PlannerView";
import { ListSkeleton } from "@/components/Skeleton";
import { JOURNAL_ARCHIVED, PARTNER_ARCHIVED } from "@/lib/features";
import { getSupabase } from "@/lib/supabase";
import type { Category, Entry, Recurrence } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function PlannerPage() {
  const sb = getSupabase();
  let entries: Entry[] = [];
  let recurrences: Recurrence[] = [];
  let categories: Category[] = [];
  let partnerGoals = 0;
  let journalEntries = 0;

  if (sb) {
    const [e, r, c, p, j] = await Promise.all([
      // All types — the planner can show upcoming events too (toggle).
      sb.from("entries").select("*").order("created_at", { ascending: false }),
      // A missing table (before the migration) is no recurring series.
      sb.from("recurrences").select("*").is("deleted_at", null).order("created_at"),
      sb.from("categories").select("*").order("name"),
      // The archived Partner track is reached from the planner's archive; the
      // count decides whether there is anything to link to.
      PARTNER_ARCHIVED
        ? sb.from("partner_goals").select("*", { count: "exact", head: true })
        : null,
      // The same for the archived Journal.
      JOURNAL_ARCHIVED
        ? sb.from("journal_entries").select("*", { count: "exact", head: true })
        : null,
    ]);
    entries = e.data ?? [];
    recurrences = r.data ?? [];
    categories = c.data ?? [];
    partnerGoals = p?.count ?? 0;
    journalEntries = j?.count ?? 0;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!sb && <SetupBanner />}
      <ClientOnly fallback={<ListSkeleton sidebar />}>
        <PlannerView
          initialEntries={entries}
          initialRecurrences={recurrences}
          initialCategories={categories}
          archivedPartnerGoals={partnerGoals}
          archivedJournalEntries={journalEntries}
        />
      </ClientOnly>
    </div>
  );
}
