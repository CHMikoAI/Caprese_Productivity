import type { FocusSession } from "@/lib/types";

/**
 * Focus: the weekly productivity timer. Productive time is tracked in
 * sessions (start → optional pauses → done) and adds up per calendar week.
 * Shared by the server (picks) and the pages (timer, week plan), so both
 * always count the same way.
 */

/** The weekly goal — a productive week has at least this much focus. */
export const FOCUS_GOAL_HOURS = 5;
/** Picks stop here: hours past it still count, they just pay nothing more. */
export const FOCUS_MAX_HOURS = 15;

/**
 * Every full hour of focus in a week pays one pick — except the milestone
 * hours, which pay their own amount instead. 15 hours pay 34 picks in all.
 */
export const FOCUS_MILESTONES = [
  { hours: 5, picks: 5, label: "Weekly goal" },
  { hours: 10, picks: 7, label: "Strong week" },
  { hours: 15, picks: 10, label: "Full week" },
] as const;

/** Picks paid for reaching the `hour`-th full hour of a week. */
export function focusPicksForHour(hour: number): number {
  if (hour < 1 || hour > FOCUS_MAX_HOURS) return 0;
  return FOCUS_MILESTONES.find((m) => m.hours === hour)?.picks ?? 1;
}

/** Picks a week has paid once it holds `hours` full hours of focus. */
export function focusPicksUpTo(hours: number): number {
  let sum = 0;
  for (let h = 1; h <= Math.min(hours, FOCUS_MAX_HOURS); h += 1) {
    sum += focusPicksForHour(h);
  }
  return sum;
}

/** The most a week can pay. */
export const FOCUS_WEEK_PICKS = focusPicksUpTo(FOCUS_MAX_HOURS);

/** Ledger key of one paid hour: the week's Monday and the hour, "2026-12-07h5". */
export function focusGrantKey(week: string, hour: number): string {
  return `${week}h${hour}`;
}

/** The hour a ledger key pays for (0 when it is not a focus key). */
export function focusGrantHour(key: string): number {
  const match = /h(\d+)$/.exec(key);
  return match ? Number(match[1]) : 0;
}

/** A session shorter than this is not worth a log line — it is dropped. */
export const MIN_SESSION_SECONDS = 60;
/**
 * No single session counts for more than this. A timer left running overnight
 * stops counting here — and can be corrected in the log.
 */
export const MAX_SESSION_SECONDS = 12 * 3600;

type Timing = Pick<
  FocusSession,
  "started_at" | "ended_at" | "paused_at" | "paused_seconds" | "duration_seconds"
>;

/** What it takes to count a session towards its week — no note, no id. */
export type FocusTiming = Timing & Pick<FocusSession, "week_start">;

/** The columns behind `FocusTiming`, for pages that only need the hours. */
export const FOCUS_TIMING_COLUMNS =
  "week_start, started_at, ended_at, paused_at, paused_seconds, duration_seconds";

/** Productive seconds of a running session at `nowMs`, before the cap. */
export function rawSessionSeconds(s: Timing, nowMs: number): number {
  const end = s.paused_at ? Date.parse(s.paused_at) : nowMs;
  return Math.max(0, (end - Date.parse(s.started_at)) / 1000 - s.paused_seconds);
}

/**
 * Productive seconds of a session: what a finished one stored, or — while it
 * runs — the time since the start, minus the pauses, up to the cap.
 */
export function sessionSeconds(s: Timing, nowMs: number): number {
  if (s.ended_at && s.duration_seconds != null) return s.duration_seconds;
  return Math.min(MAX_SESSION_SECONDS, rawSessionSeconds(s, nowMs));
}

/** All focus of one week (its Monday as yyyy-mm-dd), running session included. */
export function weekFocusSeconds(
  sessions: FocusTiming[],
  week: string,
  nowMs: number,
): number {
  let total = 0;
  for (const s of sessions) {
    if (s.week_start === week) total += sessionSeconds(s, nowMs);
  }
  return total;
}

/** A running clock: "0:42:17", "12:00:00". */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}:${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** An amount of focus in words: "0 min", "45 min", "2 h", "4 h 5 min". */
export function formatFocus(seconds: number): string {
  const minutes = Math.floor(Math.max(0, seconds) / 60);
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** Hours with one decimal, for tight spots: "4.3". */
export function formatHoursShort(seconds: number): string {
  const tenths = Math.floor(Math.max(0, seconds) / 360);
  return (tenths / 10).toFixed(tenths % 10 === 0 ? 0 : 1);
}
