import WeekCalendar from "@/components/calendar/WeekCalendar";
import ClientOnly from "@/components/ClientOnly";
import SetupBanner from "@/components/SetupBanner";
import { CalendarSkeleton } from "@/components/Skeleton";
import { FOCUS_TIMING_COLUMNS, type FocusTiming } from "@/lib/focus";
import { getSupabase } from "@/lib/supabase";
import type {
  Category,
  Entry,
  JournalEntry,
  Recurrence,
  WeekReview,
} from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function CalendarPage() {
  const sb = getSupabase();
  let entries: Entry[] = [];
  let recurrences: Recurrence[] = [];
  let categories: Category[] = [];
  let journalEntries: JournalEntry[] = [];
  let reviews: WeekReview[] = [];
  let focusSessions: FocusTiming[] = [];

  if (sb) {
    const [e, r, c, j, w, f] = await Promise.all([
      sb.from("entries").select("*"),
      // A missing table (before the migration) is no recurring series.
      sb.from("recurrences").select("*").is("deleted_at", null).order("created_at"),
      sb.from("categories").select("*").order("name"),
      sb.from("journal_entries").select("*"),
      sb.from("week_reviews").select("*"),
      // Only the hours — a missing table (before the migration) is no focus.
      sb
        .from("focus_sessions")
        .select(FOCUS_TIMING_COLUMNS)
        .order("started_at", { ascending: false })
        .limit(5000),
    ]);
    entries = e.data ?? [];
    recurrences = r.data ?? [];
    categories = c.data ?? [];
    journalEntries = j.data ?? [];
    reviews = w.data ?? [];
    focusSessions = (f.data as FocusTiming[] | null) ?? [];
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!sb && <SetupBanner />}
      <ClientOnly fallback={<CalendarSkeleton />}>
        <WeekCalendar
          initialEntries={entries}
          initialRecurrences={recurrences}
          categories={categories}
          journalEntries={journalEntries}
          initialReviews={reviews}
          focusSessions={focusSessions}
        />
      </ClientOnly>
    </div>
  );
}
