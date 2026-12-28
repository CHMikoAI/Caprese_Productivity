"use server";

import { revalidatePath } from "next/cache";
import { JOURNAL_ARCHIVED, PARTNER_ARCHIVED } from "@/lib/features";
import {
  FOCUS_MAX_HOURS,
  MAX_SESSION_SECONDS,
  MIN_SESSION_SECONDS,
  focusGrantHour,
  focusGrantKey,
  focusPicksForHour,
  sessionSeconds,
} from "@/lib/focus";
import { reviseSeries } from "@/lib/recurrence";
import { getSupabase } from "@/lib/supabase";
import { sanitizeHtml } from "@/lib/sanitize";
import {
  PARTNER_OUTCOME_PICKS,
  PICKS_FOR,
  TODO_BATCH,
  streakMilestoneDates,
  type Ingredient,
  type Salad,
} from "@/lib/rewards";
import { PARTNER_NOTE_MIN, PARTNER_OUTCOMES, RECURRENCE_FREQS } from "@/lib/types";
import { REVIEW_OPENS_AFTER_DAYS, REVIEW_OPEN_WEEKS_BACK } from "@/lib/weekReview";
import type {
  Category,
  Entry,
  EntryStatus,
  EntryType,
  FocusSession,
  JournalEntry,
  PartnerGoal,
  PartnerOutcome,
  Pillar,
  Recurrence,
  RecurrenceRule,
  Thought,
  ThoughtSource,
  WeekReview,
} from "@/lib/types";

function db() {
  const sb = getSupabase();
  if (!sb) {
    throw new Error(
      "Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local.",
    );
  }
  return sb;
}

function refreshPlanning() {
  revalidatePath("/calendar");
  revalidatePath("/planner");
}

// ---------- rewards ----------

type GrantRow = {
  source:
    | "journal"
    | "task"
    | "goal"
    | "journal_streak"
    | "todo_streak"
    | "partner_goal"
    | "partner_week"
    | "week_review"
    | "focus";
  source_key: string;
  picks: number;
};

/**
 * Insert grants into the picks ledger. Duplicates (same source + key) are
 * silently ignored, so awards are idempotent — re-completing a reopened task
 * or re-saving a journal day never pays twice. Returns the picks that were
 * actually awarded now. Rewards are a bonus on top of the primary mutation:
 * a ledger failure is logged, never surfaced as an action error.
 */
async function grantPicks(rows: GrantRow[]): Promise<number> {
  const paid = await payGrants(rows);
  return paid.reduce((sum, row) => sum + row.picks, 0);
}

/** `grantPicks`, returning the rows that were paid now (not the duplicates). */
async function payGrants(rows: GrantRow[]): Promise<GrantRow[]> {
  if (rows.length === 0) return [];
  try {
    const { data, error } = await db()
      .from("reward_grants")
      .upsert(rows, { onConflict: "source,source_key", ignoreDuplicates: true })
      .select();
    if (error) throw new Error(error.message);
    const paid: GrantRow[] = data ?? [];
    // The picks badge lives in the app layout — refresh everything under it.
    if (paid.some((row) => row.picks > 0)) revalidatePath("/", "layout");
    return paid;
  } catch (err) {
    console.error("Could not grant picks:", err);
    return [];
  }
}

// ---------- categories ----------

export async function createCategory(
  name: string,
  color: string,
): Promise<Category> {
  const { data, error } = await db()
    .from("categories")
    .insert({ name, color })
    .select()
    .single();
  if (error) throw new Error(error.message);
  refreshPlanning();
  return data;
}

export async function updateCategory(
  id: string,
  patch: { name?: string; color?: string },
): Promise<void> {
  const { error } = await db().from("categories").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
  refreshPlanning();
}

export async function deleteCategory(id: string): Promise<void> {
  const { error } = await db().from("categories").delete().eq("id", id);
  if (error) throw new Error(error.message);
  refreshPlanning();
}

// ---------- entries (task / event / goal) ----------

export type EntryInput = {
  type: EntryType;
  title: string;
  categoryId: string | null;
  startAt: string | null;
  endAt: string | null;
  allDay: boolean;
  description: string | null;
  /** To-dos only: the calendar week it is planned for (that week's Monday). */
  planWeek?: string | null;
};

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** The ledger key of a finished task — see `saveOccurrence` for a recurring one. */
function taskGrantKey(entry: Entry): string {
  return entry.recurrence_id
    ? `${entry.recurrence_id}:${entry.occurrence_date}`
    : entry.id;
}

/** A week is named by its Monday (yyyy-mm-dd). */
function mondayKey(value: string): string {
  if (!DATE_KEY.test(value) || new Date(`${value}T00:00:00Z`).getUTCDay() !== 1) {
    throw new Error("Invalid week.");
  }
  return value;
}

/** To-dos — and tasks given a week rather than a date — carry a week. */
function planWeekOf(type: EntryType, week: string | null | undefined) {
  return (type === "todo" || type === "task") && week ? mondayKey(week) : null;
}

export async function createEntry(input: EntryInput): Promise<Entry> {
  const planWeek = planWeekOf(input.type, input.planWeek);
  const { data, error } = await db()
    .from("entries")
    .insert({
      type: input.type,
      title: input.title,
      category_id: input.categoryId,
      start_at: input.startAt,
      end_at: input.endAt,
      all_day: input.allDay,
      description: input.description ? sanitizeHtml(input.description) : null,
      ...(planWeek ? { plan_week: planWeek } : {}),
    })
    .select()
    .single();
  if (error) throw new Error(error.message);
  refreshPlanning();
  return data;
}

export async function updateEntry(
  id: string,
  patch: Partial<{
    type: EntryType;
    title: string;
    category_id: string | null;
    start_at: string | null;
    end_at: string | null;
    all_day: boolean;
    description: string | null;
    status: EntryStatus;
    plan_week: string | null;
  }>,
): Promise<void> {
  const clean = { ...patch };
  if (clean.plan_week) clean.plan_week = mondayKey(clean.plan_week);
  if (typeof clean.description === "string") {
    clean.description = sanitizeHtml(clean.description);
  }
  const { error } = await db().from("entries").update(clean).eq("id", id);
  if (error) throw new Error(error.message);
  refreshPlanning();
}

export async function setEntryStatus(
  id: string,
  status: EntryStatus,
): Promise<{ picksAwarded: number }> {
  const { data, error } = await db()
    .from("entries")
    .update({ status })
    .eq("id", id)
    .select()
    .single();
  if (error) throw new Error(error.message);
  refreshPlanning();

  const entry: Entry = data;
  let picksAwarded = 0;
  if (entry.type === "task" && status === "done") {
    picksAwarded = await grantPicks([
      { source: "task", source_key: taskGrantKey(entry), picks: PICKS_FOR.task },
    ]);
  } else if (entry.type === "goal" && status === "achieved") {
    picksAwarded = await grantPicks([
      { source: "goal", source_key: entry.id, picks: PICKS_FOR.goal },
    ]);
  } else if (entry.type === "todo" && status === "done") {
    // Every TODO_BATCH completed todos pays one pick. The milestone count is
    // the source_key, so re-completing a reopened todo never double-pays.
    const { count } = await db()
      .from("entries")
      .select("*", { count: "exact", head: true })
      .eq("type", "todo")
      .eq("status", "done");
    const completed = count ?? 0;
    if (completed > 0 && completed % TODO_BATCH === 0) {
      picksAwarded = await grantPicks([
        {
          source: "todo_streak",
          source_key: String(completed),
          picks: PICKS_FOR.todoBatch,
        },
      ]);
    }
  }
  return { picksAwarded };
}

export async function deleteEntry(id: string): Promise<void> {
  const { error } = await db().from("entries").delete().eq("id", id);
  if (error) throw new Error(error.message);
  refreshPlanning();
}

/**
 * Put a just-deleted entry back exactly as it was — the Undo on a delete. The
 * row keeps its id, so picks already paid for it stay keyed to it and
 * completing it again never pays twice.
 */
export async function restoreEntry(entry: Entry): Promise<void> {
  const { error } = await db()
    .from("entries")
    .upsert(
      {
        id: entry.id,
        type: entry.type,
        title: entry.title,
        category_id: entry.category_id,
        start_at: entry.start_at,
        end_at: entry.end_at,
        all_day: entry.all_day,
        description: entry.description ? sanitizeHtml(entry.description) : null,
        status: entry.status,
        created_at: entry.created_at,
        ...(entry.plan_week ? { plan_week: mondayKey(entry.plan_week) } : {}),
      },
      { onConflict: "id" },
    );
  if (error) throw new Error(error.message);
  refreshPlanning();
}

/**
 * Give a task or goal a (new) slot from the Plan dialog, so an overdue item
 * becomes upcoming again. Also re-activates it. `allDay` plans it for whole
 * days — start and end are then local midnights — rather than a time slot.
 */
export async function postponeEntry(
  id: string,
  startAt: string,
  endAt: string,
  allDay = false,
) {
  const { error } = await db()
    .from("entries")
    // A date replaces a week the task may have been planned for.
    .update({
      start_at: startAt,
      end_at: endAt,
      all_day: allDay,
      status: "active",
      plan_week: null,
    })
    .eq("id", id);
  if (error) throw new Error(error.message);
  refreshPlanning();
}

// ---------- recurring tasks and events ----------

export type RecurrenceInput = RecurrenceRule & {
  title: string;
  category_id: string | null;
  description: string | null;
  end_date: string | null;
};

const int = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max;

/** The columns a series is saved with, checked as a whole. */
function recurrenceRow(type: Recurrence["type"], input: RecurrenceInput) {
  const title = input.title.trim();
  const weekdays =
    input.freq === "weekly"
      ? [...new Set(input.weekdays)].sort((a, b) => a - b)
      : [];
  const byWeek = input.freq === "weekly" && weekdays.length === 0;
  const timed = input.start_min !== null && !byWeek;
  const valid =
    title !== "" &&
    RECURRENCE_FREQS.includes(input.freq) &&
    int(input.every, 1, 99) &&
    weekdays.every((day) => int(day, 1, 7)) &&
    DATE_KEY.test(input.start_date) &&
    (input.end_date === null || DATE_KEY.test(input.end_date)) &&
    // "Any day of the week" is something to tick off; an event has a day.
    !(type === "event" && byWeek) &&
    (!timed ||
      (int(input.start_min!, 0, 1439) && int(input.duration_min ?? 0, 1, 1440)));
  if (!valid) throw new Error("Invalid recurring entry.");
  return {
    title,
    category_id: input.category_id,
    description: input.description ? sanitizeHtml(input.description) : null,
    freq: input.freq,
    every: input.every,
    weekdays,
    start_date: input.start_date,
    end_date: input.end_date,
    start_min: timed ? input.start_min : null,
    duration_min: timed ? input.duration_min : null,
  };
}

async function getRecurrence(id: string): Promise<Recurrence> {
  const { data, error } = await db()
    .from("recurrences")
    .select("*")
    .eq("id", id)
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function createRecurrence(
  type: Recurrence["type"],
  input: RecurrenceInput,
): Promise<Recurrence> {
  if (type !== "task" && type !== "event") throw new Error("Invalid type.");
  const { data, error } = await db()
    .from("recurrences")
    .insert({ type, ...recurrenceRow(type, input) })
    .select()
    .single();
  if (error) throw new Error(error.message);
  refreshPlanning();
  return data;
}

/**
 * Change a series. A new rhythm or time counts from today on (the caller's
 * local day): what is behind keeps the old one, and occurrences ahead that had
 * been moved or skipped fall in line again. Finished ones are never touched.
 */
export async function updateRecurrence(
  id: string,
  input: RecurrenceInput,
  today: string,
): Promise<Recurrence> {
  if (!DATE_KEY.test(today)) throw new Error("Invalid date.");
  const current = await getRecurrence(id);
  const row = recurrenceRow(current.type, input);
  const { resetFrom, ...revision } = reviseSeries(current, row, today);
  const { data, error } = await db()
    .from("recurrences")
    .update({ ...row, ...revision })
    .eq("id", id)
    .select()
    .single();
  if (error) throw new Error(error.message);

  if (resetFrom) {
    const { error: resetError } = await db()
      .from("entries")
      .delete()
      .eq("recurrence_id", id)
      .gte("occurrence_date", resetFrom)
      .in("status", ["active", "cancelled"]);
    if (resetError) throw new Error(resetError.message);
  }
  // Open occurrences that have a row of their own carry the series' details.
  const { error: rowsError } = await db()
    .from("entries")
    .update({
      title: row.title,
      category_id: row.category_id,
      description: row.description,
    })
    .eq("recurrence_id", id)
    .eq("status", "active");
  if (rowsError) throw new Error(rowsError.message);
  refreshPlanning();
  return data;
}

/** Give a series a last day: how it is ended, or its end taken back (Undo). */
export async function setRecurrenceEnd(
  id: string,
  endDate: string | null,
): Promise<void> {
  if (endDate !== null && !DATE_KEY.test(endDate)) throw new Error("Invalid date.");
  const { error } = await db()
    .from("recurrences")
    .update({ end_date: endDate })
    .eq("id", id);
  if (error) throw new Error(error.message);
  refreshPlanning();
}

/**
 * Delete a series, or bring it back (Undo). It is only hidden: finished tasks
 * stay in the calendar, and so does the ledger key of each — a series that
 * comes back never pays twice.
 */
export async function setRecurrenceDeleted(
  id: string,
  deleted: boolean,
): Promise<void> {
  const { error } = await db()
    .from("recurrences")
    .update({ deleted_at: deleted ? new Date().toISOString() : null })
    .eq("id", id);
  if (error) throw new Error(error.message);
  refreshPlanning();
}

/**
 * Store one occurrence of a series on its own: done (or open again), moved to
 * another slot, or skipped (`cancelled`). A finished task pays the usual picks
 * — once per occurrence, whatever happens to its row afterwards.
 */
export async function saveOccurrence(
  occurrence: Pick<
    Entry,
    | "recurrence_id"
    | "occurrence_date"
    | "start_at"
    | "end_at"
    | "all_day"
    | "plan_week"
    | "status"
  >,
): Promise<{ entry: Entry; picksAwarded: number }> {
  const { recurrence_id, occurrence_date, status, start_at, end_at } = occurrence;
  if (!recurrence_id || !occurrence_date || !DATE_KEY.test(occurrence_date)) {
    throw new Error("Not an occurrence.");
  }
  const series = await getRecurrence(recurrence_id);
  if (
    !(status === "active" || status === "cancelled") &&
    !(status === "done" && series.type === "task")
  ) {
    throw new Error("Invalid status.");
  }
  const planWeek = start_at ? null : planWeekOf(series.type, occurrence.plan_week);
  if (!planWeek && !(start_at && end_at)) throw new Error("Invalid slot.");

  const { data, error } = await db()
    .from("entries")
    .upsert(
      {
        recurrence_id,
        occurrence_date,
        type: series.type,
        title: series.title,
        category_id: series.category_id,
        description: series.description,
        start_at,
        end_at,
        all_day: occurrence.all_day,
        plan_week: planWeek,
        status,
      },
      { onConflict: "recurrence_id,occurrence_date" },
    )
    .select()
    .single();
  if (error) throw new Error(error.message);
  refreshPlanning();

  const entry: Entry = data;
  const picksAwarded =
    status === "done"
      ? await grantPicks([
          { source: "task", source_key: taskGrantKey(entry), picks: PICKS_FOR.task },
        ])
      : 0;
  return { entry, picksAwarded };
}

/** Drop what was stored for one occurrence, so the rule places it again. */
export async function resetOccurrence(
  recurrenceId: string,
  date: string,
): Promise<void> {
  const { error } = await db()
    .from("entries")
    .delete()
    .eq("recurrence_id", recurrenceId)
    .eq("occurrence_date", date);
  if (error) throw new Error(error.message);
  refreshPlanning();
}

// ---------- week plan ----------

/**
 * Close a week after its review: a good one, or not. A good week pays picks —
 * once: the week is the ledger key, so reopening and closing it again never
 * pays twice. A week can be closed from its Friday until the end of the week
 * after (the page applies that rule in local time; here it is checked with a
 * day of slack either way, since the server does not know the time zone).
 */
export async function closeWeek(
  weekStart: string,
  successful: boolean,
): Promise<{ review: WeekReview; picksAwarded: number }> {
  const week = mondayKey(weekStart);
  const DAY = 86_400_000;
  const start = new Date(`${week}T00:00:00Z`).getTime();
  const now = Date.now();
  if (now < start + (REVIEW_OPENS_AFTER_DAYS - 1) * DAY) {
    throw new Error("This week cannot be reviewed yet.");
  }
  if (now > start + (7 * (REVIEW_OPEN_WEEKS_BACK + 1) + 1) * DAY) {
    throw new Error("This week can no longer be reviewed.");
  }

  const { data, error } = await db()
    .from("week_reviews")
    .upsert(
      { week_start: week, successful, closed_at: new Date().toISOString() },
      { onConflict: "week_start" },
    )
    .select()
    .single();
  if (error) throw new Error(error.message);
  revalidatePath("/calendar");

  const picksAwarded = successful
    ? await grantPicks([
        { source: "week_review", source_key: week, picks: PICKS_FOR.weekReview },
      ])
    : 0;
  return { review: data, picksAwarded };
}

/** Reopen a closed week. Picks it has paid stay paid. */
export async function reopenWeek(weekStart: string): Promise<void> {
  const { error } = await db()
    .from("week_reviews")
    .delete()
    .eq("week_start", mondayKey(weekStart));
  if (error) throw new Error(error.message);
  revalidatePath("/calendar");
}

// ---------- journal ----------

/**
 * The Journal is archived (lib/features.ts): its entries are read-only, so the
 * mutations — callable endpoints all the same — refuse too.
 */
function assertJournalActive() {
  if (JOURNAL_ARCHIVED) throw new Error("The Journal is archived.");
}

export async function saveJournalEntry(
  entryDate: string,
  pillar: Pillar,
  content: string,
): Promise<{
  entry: JournalEntry;
  picksAwarded: number;
  streakBonus: number;
}> {
  assertJournalActive();
  const sb = db();
  const { data, error } = await sb
    .from("journal_entries")
    .upsert(
      { entry_date: entryDate, pillar, content },
      { onConflict: "entry_date" },
    )
    .select()
    .single();
  if (error) throw new Error(error.message);
  revalidatePath("/journal");

  // One pick per journalled day (editing a day pays nothing extra), plus the
  // streak bonus for every full 10 consecutive days of the run this entry
  // belongs to.
  const picksAwarded = await grantPicks([
    { source: "journal", source_key: entryDate, picks: PICKS_FOR.journal },
  ]);

  let streakBonus = 0;
  const { data: days } = await sb.from("journal_entries").select("entry_date");
  if (days) {
    const dates = new Set<string>(days.map((d) => d.entry_date));
    streakBonus = await grantPicks(
      streakMilestoneDates(dates, entryDate).map((milestone) => ({
        source: "journal_streak" as const,
        source_key: milestone,
        picks: PICKS_FOR.journalStreak,
      })),
    );
  }

  return { entry: data, picksAwarded: picksAwarded + streakBonus, streakBonus };
}

export async function deleteJournalEntry(id: string): Promise<void> {
  assertJournalActive();
  const { error } = await db().from("journal_entries").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/journal");
}

// ---------- partner (weekly goals) ----------

/**
 * The Partner track is archived (lib/features.ts): its record is read-only.
 * The page no longer offers any of these mutations — this keeps the actions
 * themselves, which are callable endpoints, honest about it too.
 */
function assertPartnerActive() {
  if (PARTNER_ARCHIVED) throw new Error("The Partner track is archived.");
}

function weekKey(value: string): string {
  if (!DATE_KEY.test(value)) throw new Error("Invalid week.");
  return value;
}

/** Position a new goal after the ones already set for that week. */
async function nextPartnerPosition(weekStart: string): Promise<number> {
  const { count } = await db()
    .from("partner_goals")
    .select("*", { count: "exact", head: true })
    .eq("week_start", weekStart);
  return count ?? 0;
}

export async function createPartnerGoal(
  weekStart: string,
  title: string,
): Promise<PartnerGoal> {
  assertPartnerActive();
  const week = weekKey(weekStart);
  const clean = title.trim();
  if (!clean) throw new Error("A goal needs a title.");
  const { data, error } = await db()
    .from("partner_goals")
    .insert({
      week_start: week,
      title: clean.slice(0, 200),
      position: await nextPartnerPosition(week),
    })
    .select()
    .single();
  if (error) throw new Error(error.message);
  revalidatePath("/partner");
  return data;
}

/** Rename a goal and/or revise its debrief (difficulty + note). */
export async function updatePartnerGoal(
  id: string,
  patch: {
    title?: string;
    notes?: string | null;
    difficulty?: number | null;
    outcome?: PartnerOutcome | null;
  },
): Promise<PartnerGoal> {
  assertPartnerActive();
  const clean: {
    title?: string;
    notes?: string | null;
    difficulty?: number | null;
    outcome?: PartnerOutcome | null;
  } = {};
  if (patch.title !== undefined) {
    const title = patch.title.trim();
    if (!title) throw new Error("A goal needs a title.");
    clean.title = title.slice(0, 200);
  }
  if (patch.notes !== undefined) {
    clean.notes = patch.notes?.trim() ? patch.notes.trim().slice(0, 4000) : null;
  }
  if (patch.difficulty !== undefined) {
    clean.difficulty = patch.difficulty == null ? null : difficulty(patch.difficulty);
  }
  if (patch.outcome !== undefined) {
    if (patch.outcome !== null && !PARTNER_OUTCOMES.includes(patch.outcome)) {
      throw new Error("Unknown outcome.");
    }
    clean.outcome = patch.outcome;
  }
  const { data, error } = await db()
    .from("partner_goals")
    .update(clean)
    .eq("id", id)
    .select()
    .single();
  if (error) throw new Error(error.message);
  revalidatePath("/partner");
  return data;
}

function difficulty(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > 5) {
    throw new Error("Difficulty runs from 1 to 5.");
  }
  return value;
}

/**
 * Close a goal together with its debrief — a goal never counts as done without
 * one (the database enforces the same pairing). Pays picks for the goal, plus a
 * bonus once every goal of that week is closed. The goal id and the week key are
 * the ledger keys, so reopening and closing again never pays twice.
 */
export async function completePartnerGoal(
  id: string,
  debrief: { outcome: PartnerOutcome; difficulty: number; notes: string },
): Promise<{
  goal: PartnerGoal;
  picksAwarded: number;
  weekBonus: number;
  weekComplete: boolean;
}> {
  assertPartnerActive();
  const notes = debrief.notes.trim();
  if (notes.length < PARTNER_NOTE_MIN) {
    throw new Error("Add a short note before closing this goal.");
  }
  if (!PARTNER_OUTCOMES.includes(debrief.outcome)) {
    throw new Error("Pick how the goal went.");
  }
  const sb = db();
  const { data, error } = await sb
    .from("partner_goals")
    .update({
      notes: notes.slice(0, 4000),
      difficulty: difficulty(debrief.difficulty),
      outcome: debrief.outcome,
      done_at: new Date().toISOString(),
    })
    .eq("id", id)
    .select()
    .single();
  if (error) throw new Error(error.message);
  revalidatePath("/partner");

  const goal: PartnerGoal = data;
  // The goal id is the ledger key, so the first close sets the payout —
  // revising the outcome afterwards never tops it up.
  const picks = PARTNER_OUTCOME_PICKS[debrief.outcome];
  const picksAwarded =
    picks > 0
      ? await grantPicks([{ source: "partner_goal", source_key: id, picks }])
      : 0;

  // A week where every goal was at least partly achieved pays the bonus, once.
  const { data: week } = await sb
    .from("partner_goals")
    .select("done_at, outcome")
    .eq("week_start", goal.week_start);
  const weekComplete = Boolean(
    week &&
      week.length > 0 &&
      week.every((g) => g.done_at && g.outcome !== "missed"),
  );
  const weekBonus = weekComplete
    ? await grantPicks([
        {
          source: "partner_week",
          source_key: goal.week_start,
          picks: PICKS_FOR.partnerWeek,
        },
      ])
    : 0;

  return { goal, picksAwarded: picksAwarded + weekBonus, weekBonus, weekComplete };
}

/** Reopen a closed goal. The debrief stays — it was still true. */
export async function reopenPartnerGoal(id: string): Promise<PartnerGoal> {
  assertPartnerActive();
  const { data, error } = await db()
    .from("partner_goals")
    .update({ done_at: null })
    .eq("id", id)
    .select()
    .single();
  if (error) throw new Error(error.message);
  revalidatePath("/partner");
  return data;
}

/** The one thing to carry forward from a week. */
export async function savePartnerTakeaway(
  weekStart: string,
  takeaway: string,
): Promise<void> {
  assertPartnerActive();
  const week = weekKey(weekStart);
  const clean = takeaway.trim();
  const { error } = await db()
    .from("partner_weeks")
    .upsert(
      {
        week_start: week,
        takeaway: clean ? clean.slice(0, 2000) : null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "week_start" },
    );
  if (error) throw new Error(error.message);
  revalidatePath("/partner");
}

export async function deletePartnerGoal(id: string): Promise<void> {
  assertPartnerActive();
  const { error } = await db().from("partner_goals").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/partner");
}

/**
 * Carry a week's goals over to another week: same titles, fresh start (no
 * debrief, not done). Used to start a week from the last one in a single tap.
 */
export async function repeatPartnerWeek(
  fromWeek: string,
  toWeek: string,
): Promise<PartnerGoal[]> {
  assertPartnerActive();
  const from = weekKey(fromWeek);
  const to = weekKey(toWeek);
  const sb = db();
  const { data: source, error } = await sb
    .from("partner_goals")
    .select("title, position")
    .eq("week_start", from)
    .order("position");
  if (error) throw new Error(error.message);
  if (!source || source.length === 0) return [];

  const base = await nextPartnerPosition(to);
  const { data, error: insertError } = await sb
    .from("partner_goals")
    .insert(
      source.map((goal, i) => ({
        week_start: to,
        title: goal.title,
        position: base + i,
      })),
    )
    .select();
  if (insertError) throw new Error(insertError.message);
  revalidatePath("/partner");
  return data ?? [];
}

// ---------- thoughts ----------

/** True when HTML carries no visible text (empty editor, stray <br>, etc.). */
function htmlIsEmpty(html: string): boolean {
  return html.replace(/<[^>]*>/g, "").replace(/&nbsp;/gi, " ").trim() === "";
}

/**
 * Capture a thought on the Thoughts tab — a voice note or typed text. With a
 * project it is filed at once; without one it lands in the inbox to be sorted.
 */
export async function createThought(
  content: string,
  source: ThoughtSource,
  projectId: string | null = null,
): Promise<Thought> {
  const clean = sanitizeHtml(content);
  if (htmlIsEmpty(clean)) throw new Error("A thought needs some content.");
  const { data, error } = await db()
    .from("thoughts")
    .insert({
      content: clean,
      source,
      linked_project_id: projectId,
      triaged: projectId != null,
    })
    .select()
    .single();
  if (error) throw new Error(error.message);
  revalidatePath("/thoughts");
  return data;
}

/**
 * Edit a thought: fix its text (Whisper mishearing, added detail) and/or change
 * its project in one go. A thought counts as "sorted" once it has a project, so
 * `triaged` tracks that; an empty project puts it back in the Open inbox.
 */
export async function updateThought(
  id: string,
  content: string,
  projectId: string | null,
): Promise<Thought> {
  const clean = sanitizeHtml(content);
  if (htmlIsEmpty(clean)) throw new Error("A thought needs some content.");
  const { data, error } = await db()
    .from("thoughts")
    .update({
      content: clean,
      linked_project_id: projectId,
      triaged: projectId != null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .select()
    .single();
  if (error) throw new Error(error.message);
  revalidatePath("/thoughts");
  return data;
}

/**
 * Quick-assign a thought to a project from the inbox (or clear it). Having a
 * project is what makes a thought "sorted", so `triaged` mirrors that.
 */
export async function assignThoughtProject(
  id: string,
  projectId: string | null,
): Promise<void> {
  const { error } = await db()
    .from("thoughts")
    .update({ linked_project_id: projectId, triaged: projectId != null })
    .eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/thoughts");
}

/** Complete a thought (move it to the archive) or restore it from the archive. */
export async function setThoughtArchived(
  id: string,
  archived: boolean,
): Promise<void> {
  const { error } = await db()
    .from("thoughts")
    .update({ archived_at: archived ? new Date().toISOString() : null })
    .eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/thoughts");
}

/** Delete a thought for good. Only offered on completed (archived) thoughts. */
export async function deleteThought(id: string): Promise<void> {
  const { error } = await db().from("thoughts").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/thoughts");
}

/** Put a just-deleted thought back exactly as it was — the Undo on a delete. */
export async function restoreThought(thought: Thought): Promise<void> {
  const clean = sanitizeHtml(thought.content);
  if (htmlIsEmpty(clean)) throw new Error("A thought needs some content.");
  const { error } = await db()
    .from("thoughts")
    .upsert(
      {
        id: thought.id,
        content: clean,
        source: thought.source,
        linked_project_id: thought.linked_project_id,
        triaged: thought.linked_project_id != null,
        archived_at: thought.archived_at,
        created_at: thought.created_at,
        updated_at: thought.updated_at,
      },
      { onConflict: "id" },
    );
  if (error) throw new Error(error.message);
  revalidatePath("/thoughts");
}

// ---------- focus (the weekly productivity timer) ----------

const DAY_MS = 86_400_000;
const FOCUS_NOTE_MAX = 200;
/** How far the page's clock may be off the server's and still be trusted. */
const CLOCK_SLACK_MS = 2 * 60_000;

const iso = (ms: number) => new Date(ms).toISOString();

/** What a focus change did to the picks — and where its week now stands. */
export type FocusOutcome = {
  picksAwarded: number;
  picksRevoked: number;
  /** The hours of the week that were paid just now (5 → the weekly goal). */
  paidHours: number[];
  /** Full hours of focus the week holds now (for picks; at most 15). */
  hours: number;
};

const NO_OUTCOME: FocusOutcome = { picksAwarded: 0, picksRevoked: 0, paidHours: [], hours: 0 };

/** One line of plain text: what the session was for. */
function focusNote(note: string | null | undefined): string | null {
  const clean = note?.replace(/\s+/g, " ").trim() ?? "";
  return clean ? clean.slice(0, FOCUS_NOTE_MAX) : null;
}

/**
 * The moment a button was pressed, as the page saw it — so the clock on screen
 * and the stored session agree to the second, however long the request took.
 * A time far off the server's clock (or none) falls back to the server's.
 */
function pressedAt(at: number | undefined): number {
  const now = Date.now();
  return typeof at === "number" && Number.isFinite(at) && Math.abs(at - now) <= CLOCK_SLACK_MS
    ? at
    : now;
}

/**
 * A session counts for the week its start falls in. The page decides that in
 * local time; here it is checked with a day of slack either side, since the
 * server does not know the time zone.
 */
function assertInWeek(week: string, ms: number) {
  const monday = Date.parse(`${week}T00:00:00Z`);
  if (ms < monday - DAY_MS || ms >= monday + 8 * DAY_MS) {
    throw new Error("The session does not fall in that week.");
  }
}

/**
 * Bring a week's focus picks in line with its hours: pay every full hour that
 * is not paid yet (1 pick an hour, the milestone hours 5, 10 and 15 their own
 * amount) and take back the hours the week no longer has. Unlike every other
 * award these can be withdrawn — tracked time can be corrected, and a timer
 * left running overnight must not keep what it paid. Each hour is its own
 * ledger key, so paying is idempotent. A bonus on top of the change itself:
 * failures are logged, never thrown.
 */
async function settleFocusWeek(week: string): Promise<FocusOutcome> {
  try {
    const sb = db();
    const { data: rows, error } = await sb
      .from("focus_sessions")
      .select("started_at, ended_at, paused_at, paused_seconds, duration_seconds")
      .eq("week_start", week);
    if (error) throw new Error(error.message);
    const now = Date.now();
    const total = (rows ?? []).reduce((sum, row) => sum + sessionSeconds(row, now), 0);
    const hours = Math.min(FOCUS_MAX_HOURS, Math.floor(total / 3600));

    const keys = Array.from({ length: FOCUS_MAX_HOURS }, (_, i) =>
      focusGrantKey(week, i + 1),
    );
    const { data: paid, error: paidError } = await sb
      .from("reward_grants")
      .select("id, source_key, picks")
      .eq("source", "focus")
      .in("source_key", keys);
    if (paidError) throw new Error(paidError.message);

    let picksRevoked = 0;
    const stale = (paid ?? []).filter((g) => focusGrantHour(g.source_key) > hours);
    if (stale.length > 0) {
      const { error: revokeError } = await sb
        .from("reward_grants")
        .delete()
        .in(
          "id",
          stale.map((g) => g.id),
        );
      if (revokeError) throw new Error(revokeError.message);
      picksRevoked = stale.reduce((sum, g) => sum + g.picks, 0);
      revalidatePath("/", "layout");
    }

    const paidKeys = new Set((paid ?? []).map((g) => g.source_key));
    const due: GrantRow[] = [];
    for (let hour = 1; hour <= hours; hour += 1) {
      const key = focusGrantKey(week, hour);
      if (!paidKeys.has(key)) {
        due.push({ source: "focus", source_key: key, picks: focusPicksForHour(hour) });
      }
    }
    const paidNow = await payGrants(due);
    return {
      picksAwarded: paidNow.reduce((sum, g) => sum + g.picks, 0),
      picksRevoked,
      paidHours: paidNow.map((g) => focusGrantHour(g.source_key)).sort((a, b) => a - b),
      hours,
    };
  } catch (err) {
    console.error("Could not settle focus picks:", err);
    return { ...NO_OUTCOME };
  }
}

/** The session that is running (or paused) under this id. */
async function openFocusSession(id: string): Promise<FocusSession> {
  const { data, error } = await db()
    .from("focus_sessions")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || data.ended_at) throw new Error("This session is no longer running.");
  return data;
}

/** Start the timer. Only one session can run at a time (a unique index). */
export async function startFocusSession(
  weekStart: string,
  note: string | null,
  at?: number,
): Promise<FocusSession> {
  const week = mondayKey(weekStart);
  const startedAt = pressedAt(at);
  assertInWeek(week, startedAt);
  const { data, error } = await db()
    .from("focus_sessions")
    .insert({ week_start: week, started_at: iso(startedAt), note: focusNote(note) })
    .select()
    .single();
  if (error) {
    if (error.code === "23505") throw new Error("A session is already running.");
    throw new Error(error.message);
  }
  // The tab bar marks a running timer.
  revalidatePath("/", "layout");
  return data;
}

export async function pauseFocusSession(
  id: string,
  at?: number,
): Promise<FocusSession> {
  const row = await openFocusSession(id);
  if (row.paused_at) return row;
  const pausedAt = Math.max(pressedAt(at), Date.parse(row.started_at));
  const { data, error } = await db()
    .from("focus_sessions")
    .update({ paused_at: iso(pausedAt) })
    .eq("id", id)
    .is("ended_at", null)
    .is("paused_at", null)
    .select()
    .single();
  if (error) throw new Error(error.message);
  // Hours that went by while the page was closed are paid now.
  await settleFocusWeek(data.week_start);
  revalidatePath("/", "layout");
  return data;
}

export async function resumeFocusSession(
  id: string,
  at?: number,
): Promise<FocusSession> {
  const row = await openFocusSession(id);
  if (!row.paused_at) return row;
  const pausedFor = Math.max(
    0,
    Math.round((pressedAt(at) - Date.parse(row.paused_at)) / 1000),
  );
  const { data, error } = await db()
    .from("focus_sessions")
    .update({ paused_at: null, paused_seconds: row.paused_seconds + pausedFor })
    .eq("id", id)
    // Only the pause this was computed from — a second resume changes nothing.
    .eq("paused_at", row.paused_at)
    .select()
    .single();
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
  return data;
}

/**
 * Stop the timer and log the session. Under a minute it is dropped instead (a
 * tap by mistake); past the 12-hour cap it ends where its counted time runs
 * out. Its week is settled: every full hour pays its picks now.
 */
export async function finishFocusSession(
  id: string,
  at?: number,
): Promise<FocusOutcome & { session: FocusSession | null }> {
  const sb = db();
  const { data: row, error } = await sb
    .from("focus_sessions")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) throw new Error("This session no longer exists.");
  if (row.ended_at) {
    // Finished from another device in the meantime.
    return { session: row, ...NO_OUTCOME };
  }

  const started = Date.parse(row.started_at);
  const stoppedAt = row.paused_at
    ? Date.parse(row.paused_at)
    : Math.max(pressedAt(at), started);
  const seconds = Math.round((stoppedAt - started) / 1000 - row.paused_seconds);

  if (seconds < MIN_SESSION_SECONDS) {
    const { error: dropError } = await sb
      .from("focus_sessions")
      .delete()
      .eq("id", id)
      .is("ended_at", null);
    if (dropError) throw new Error(dropError.message);
    const outcome = await settleFocusWeek(row.week_start);
    revalidatePath("/", "layout");
    return { session: null, ...outcome };
  }

  const duration = Math.min(MAX_SESSION_SECONDS, seconds);
  const endedAt =
    duration < seconds ? started + (row.paused_seconds + duration) * 1000 : stoppedAt;
  const { data, error: finishError } = await sb
    .from("focus_sessions")
    .update({ ended_at: iso(endedAt), paused_at: null, duration_seconds: duration })
    .eq("id", id)
    .is("ended_at", null)
    .select()
    .single();
  if (finishError) throw new Error(finishError.message);
  const outcome = await settleFocusWeek(row.week_start);
  revalidatePath("/", "layout");
  return { session: data, ...outcome };
}

/** What the running session is for — editable while it runs. */
export async function setFocusNote(id: string, note: string | null): Promise<void> {
  const { error } = await db()
    .from("focus_sessions")
    .update({ note: focusNote(note) })
    .eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/focus");
}

export type FocusSessionInput = {
  /** Set to change a logged session; left out to add one by hand. */
  id?: string;
  /** The Monday of the week the start falls in (local time). */
  weekStart: string;
  startedAt: string;
  /** Productive time, in seconds. */
  seconds: number;
  note: string | null;
};

/**
 * Add a session by hand (the timer was not running) or correct a logged one:
 * its start and its productive time. A session keeps the pauses it had, so its
 * end is the start plus both. It may not end in the future or overlap another
 * session — time is never counted twice. Both weeks involved are settled.
 */
export async function saveFocusSession(
  input: FocusSessionInput,
): Promise<FocusOutcome & { session: FocusSession }> {
  const sb = db();
  const week = mondayKey(input.weekStart);
  const start = Date.parse(input.startedAt);
  if (!Number.isFinite(start)) throw new Error("Invalid start.");
  assertInWeek(week, start);
  const seconds = Math.round(input.seconds);
  if (!(seconds >= MIN_SESSION_SECONDS && seconds <= MAX_SESSION_SECONDS)) {
    throw new Error("A session runs from one minute to 12 hours.");
  }

  let previous: FocusSession | null = null;
  if (input.id) {
    const { data, error } = await sb
      .from("focus_sessions")
      .select("*")
      .eq("id", input.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error("This session no longer exists.");
    if (!data.ended_at) throw new Error("Finish the session before changing it.");
    previous = data;
  }

  const paused = previous?.paused_seconds ?? 0;
  const end = start + (seconds + paused) * 1000;
  if (end > Date.now() + CLOCK_SLACK_MS) {
    throw new Error("A session cannot end in the future.");
  }

  // Sessions are at most 12 hours plus their pauses: two days back is plenty.
  const { data: near, error: nearError } = await sb
    .from("focus_sessions")
    .select("id, started_at, ended_at")
    .lt("started_at", iso(end))
    .gte("started_at", iso(start - 2 * DAY_MS));
  if (nearError) throw new Error(nearError.message);
  const now = Date.now();
  const clash = (near ?? []).some(
    (s) => s.id !== input.id && (s.ended_at ? Date.parse(s.ended_at) : now) > start,
  );
  if (clash) throw new Error("That time overlaps another session.");

  const values = {
    week_start: week,
    started_at: iso(start),
    ended_at: iso(end),
    paused_at: null,
    paused_seconds: paused,
    duration_seconds: seconds,
    note: focusNote(input.note),
  };
  const { data, error } = await (input.id
    ? sb.from("focus_sessions").update(values).eq("id", input.id)
    : sb.from("focus_sessions").insert(values)
  )
    .select()
    .single();
  if (error) throw new Error(error.message);

  const outcome = await settleFocusWeek(week);
  if (previous && previous.week_start !== week) {
    // Moved to another week: the week it left may owe picks back.
    const left = await settleFocusWeek(previous.week_start);
    outcome.picksAwarded += left.picksAwarded;
    outcome.picksRevoked += left.picksRevoked;
  }
  revalidatePath("/", "layout");
  return { session: data, ...outcome };
}

/** Delete a session — logged or running. Hours it paid are taken back. */
export async function deleteFocusSession(id: string): Promise<FocusOutcome> {
  const { data, error } = await db()
    .from("focus_sessions")
    .delete()
    .eq("id", id)
    .select("week_start");
  if (error) throw new Error(error.message);
  const week: string | undefined = data?.[0]?.week_start;
  const outcome = week ? await settleFocusWeek(week) : { ...NO_OUTCOME };
  revalidatePath("/", "layout");
  return outcome;
}

/** Put a just-deleted session back exactly as it was — the Undo on a delete. */
export async function restoreFocusSession(
  session: FocusSession,
): Promise<FocusOutcome> {
  const week = mondayKey(session.week_start);
  const done = session.ended_at != null;
  if (
    done !== (session.duration_seconds != null) ||
    (done && (session.duration_seconds ?? 0) > MAX_SESSION_SECONDS) ||
    !(session.paused_seconds >= 0)
  ) {
    throw new Error("Invalid session.");
  }
  const { error } = await db()
    .from("focus_sessions")
    .upsert(
      {
        id: session.id,
        week_start: week,
        started_at: session.started_at,
        ended_at: session.ended_at,
        paused_at: done ? null : session.paused_at,
        paused_seconds: Math.round(session.paused_seconds),
        duration_seconds: session.duration_seconds,
        note: focusNote(session.note),
        created_at: session.created_at,
      },
      { onConflict: "id" },
    );
  if (error) throw new Error(error.message);
  const outcome = await settleFocusWeek(week);
  revalidatePath("/", "layout");
  return outcome;
}

/**
 * Pay the hours a running session has completed since the last settlement —
 * the timer page calls this as an hour fills up, so a pick lands the moment it
 * is earned rather than when the session ends.
 */
export async function syncFocusPicks(weekStart: string): Promise<FocusOutcome> {
  return settleFocusWeek(mondayKey(weekStart));
}

// ---------- pantry ----------

/**
 * Spend picks on cards. The `draw_cards` Postgres function rolls each card
 * independently (tomato 50 %, basil 20 %, oil 20 %, mozzarella 10 %), checks
 * the balance and inserts the draws in one transaction.
 */
export async function drawCards(count: number): Promise<Ingredient[]> {
  if (!Number.isInteger(count) || count < 1 || count > 100) {
    throw new Error("Invalid draw count.");
  }
  const { data, error } = await db().rpc("draw_cards", { draw_count: count });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
  return (data ?? []) as Ingredient[];
}

/** Craft one caprese salad; the recipe check and spend happen atomically. */
export async function craftSalad(): Promise<Salad> {
  const sb = db();
  const { data: saladId, error } = await sb.rpc("craft_caprese_salad");
  if (error) throw new Error(error.message);
  const { data, error: fetchError } = await sb
    .from("salads")
    .select("*")
    .eq("id", saladId)
    .single();
  if (fetchError) throw new Error(fetchError.message);
  revalidatePath("/", "layout");
  return data;
}

/**
 * Cash in salads for a real-life treat — one or several at once (each is worth
 * about SALAD_VALUE_CHF). The oldest ready salads go first. All of them get the
 * same redemption time and note, which is what groups them in the history.
 */
export async function redeemSalads(
  count: number,
  note: string | null,
): Promise<{ redeemed: number; redeemedAt: string }> {
  if (!Number.isInteger(count) || count < 1 || count > 1000) {
    throw new Error("Invalid number of salads.");
  }
  const sb = db();
  const { data: ready, error } = await sb
    .from("salads")
    .select("id")
    .is("redeemed_at", null)
    .order("created_at", { ascending: true })
    .limit(count);
  if (error) throw new Error(error.message);
  if (!ready || ready.length < count) throw new Error("Not enough salads ready.");

  const redeemedAt = new Date().toISOString();
  const { data, error: updateError } = await sb
    .from("salads")
    .update({ redeemed_at: redeemedAt, reward_note: note?.trim().slice(0, 500) || null })
    .in(
      "id",
      ready.map((s) => s.id),
    )
    .is("redeemed_at", null)
    .select("id");
  if (updateError) throw new Error(updateError.message);
  // The salad tracker lives in the app layout, so refresh everything under it.
  revalidatePath("/", "layout");
  return { redeemed: data?.length ?? 0, redeemedAt };
}
