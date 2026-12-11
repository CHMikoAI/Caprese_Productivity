"use server";

import { revalidatePath } from "next/cache";
import { PARTNER_ARCHIVED } from "@/lib/features";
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
import { PARTNER_NOTE_MIN, PARTNER_OUTCOMES } from "@/lib/types";
import { REVIEW_OPENS_AFTER_DAYS, REVIEW_OPEN_WEEKS_BACK } from "@/lib/weekReview";
import type {
  Category,
  Entry,
  EntryStatus,
  EntryType,
  JournalEntry,
  PartnerGoal,
  PartnerOutcome,
  Pillar,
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
    | "week_review";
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
  if (rows.length === 0) return 0;
  try {
    const { data, error } = await db()
      .from("reward_grants")
      .upsert(rows, { onConflict: "source,source_key", ignoreDuplicates: true })
      .select();
    if (error) throw new Error(error.message);
    const awarded = (data ?? []).reduce((sum, row) => sum + row.picks, 0);
    // The picks badge lives in the app layout — refresh everything under it.
    if (awarded > 0) revalidatePath("/", "layout");
    return awarded;
  } catch (err) {
    console.error("Could not grant picks:", err);
    return 0;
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
      { source: "task", source_key: entry.id, picks: PICKS_FOR.task },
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

export async function saveJournalEntry(
  entryDate: string,
  pillar: Pillar,
  content: string,
): Promise<{
  entry: JournalEntry;
  picksAwarded: number;
  streakBonus: number;
}> {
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
