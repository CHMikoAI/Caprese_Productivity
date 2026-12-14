"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, ChevronRight, Layers, Plus, Timer } from "lucide-react";
import {
  deleteFocusSession,
  finishFocusSession,
  pauseFocusSession,
  restoreFocusSession,
  resumeFocusSession,
  saveFocusSession,
  setFocusNote,
  startFocusSession,
  syncFocusPicks,
  type FocusOutcome,
} from "@/app/actions";
import PageHeader from "@/components/PageHeader";
import RewardToast, { useRewardToast } from "@/components/RewardToast";
import Toast, { useToast } from "@/components/Toast";
import FocusDial from "@/components/focus/FocusDial";
import { LAP_COLORS } from "@/components/focus/FocusRing";
import FocusWeeks from "@/components/focus/FocusWeeks";
import SessionSheet, { type SessionDraft } from "@/components/focus/SessionSheet";
import {
  addDays,
  formatDayFull,
  formatTime,
  fromDateKey,
  isoWeek,
  relativeWeekLabel,
  startOfDay,
  toDateKey,
  weekKey,
  weekRangeLabel,
} from "@/lib/dates";
import {
  FOCUS_GOAL_HOURS,
  FOCUS_MAX_HOURS,
  FOCUS_MILESTONES,
  FOCUS_WEEK_PICKS,
  MAX_SESSION_SECONDS,
  MIN_SESSION_SECONDS,
  focusPicksForHour,
  focusPicksUpTo,
  formatClock,
  formatFocus,
  rawSessionSeconds,
  sessionSeconds,
} from "@/lib/focus";
import { useShortcuts } from "@/lib/useShortcuts";
import type { FocusSession } from "@/lib/types";

/** Weeks in the chart above the log. */
const CHART_WEEKS = 8;
/** Apple's system green and orange (dark): go, and hold. */
const GO = "#30d158";
const HOLD = "#ff9f0a";
/** Coming back to the page after this long pulls in what other devices did. */
const STALE_MS = 30_000;

const GOAL_SECONDS = FOCUS_GOAL_HOURS * 3600;

const CHEER: Record<number, string> = {
  5: "Weekly goal reached",
  10: "10 hours — a strong week",
  15: "15 hours — every pick of the week",
};

type SheetState = { session?: FocusSession } | null;

const iso = (ms: number) => new Date(ms).toISOString();
/** The wall clock, for event handlers — what render shows comes from `useNow`. */
const readClock = () => Date.now();
const isTemp = (s: FocusSession) => s.id.startsWith("temp-");
const plural = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;

/**
 * The current time — re-read on every second of the running session (on its
 * own second boundary, so the clock never skips or doubles a second), every
 * half minute otherwise. Coming back to the app re-reads it at once: a phone
 * stops timers in the background, the session never stops.
 */
function useNow(running: boolean, anchor: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer = 0;
    const delay = () =>
      running ? 1000 - ((((Date.now() - anchor) % 1000) + 1000) % 1000) + 15 : 30_000;
    const tick = () => {
      setNow(Date.now());
      timer = window.setTimeout(tick, delay());
    };
    timer = window.setTimeout(tick, running ? delay() : 1000);
    const wake = () => {
      if (document.visibilityState !== "visible") return;
      window.clearTimeout(timer);
      tick();
    };
    document.addEventListener("visibilitychange", wake);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [running, anchor]);
  return now;
}

/**
 * Focus: the weekly productivity timer. Start it when the real work starts,
 * pause it for a break, stop it when you are done — every session lands in
 * the log, and the week adds them up. The ring fills to the weekly goal (5 h)
 * and keeps going in laps to 10 and 15 h; every full hour pays a pick, the
 * milestone hours more, and a pick lands the moment its hour is full.
 */
export default function FocusView({
  initialSessions,
}: {
  initialSessions: FocusSession[];
}) {
  const router = useRouter();
  const { message: toast, show: showToast, dismiss: dismissToast } = useToast();
  const { reward, showReward } = useRewardToast();

  const [sessions, setSessions] = useState(initialSessions);
  // Re-adopt server state whenever a fresh payload arrives.
  const [syncedSessions, setSyncedSessions] = useState(initialSessions);
  if (syncedSessions !== initialSessions) {
    setSyncedSessions(initialSessions);
    setSessions(initialSessions);
  }

  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<SheetState>(null);
  const [burst, setBurst] = useState(0);

  const active = sessions.find((s) => !s.ended_at) ?? null;
  const state: "idle" | "running" | "paused" = !active
    ? "idle"
    : active.paused_at
      ? "paused"
      : "running";
  // When the running session's clock read 0: its start plus the time paused.
  const clockZero = active ? Date.parse(active.started_at) + active.paused_seconds * 1000 : null;
  const now = useNow(state === "running", clockZero ?? 0);

  // The note: typed ahead before a start, then the running session's own.
  const [draft, setDraft] = useState("");
  const [draftFor, setDraftFor] = useState<string | null>(null);
  const activeId = active?.id ?? null;
  if (draftFor !== activeId) {
    setDraftFor(activeId);
    setDraft(active ? (active.note ?? "") : "");
  }

  // ----- the week in numbers -----

  const currentWeek = weekKey(new Date(now));
  const totals = useMemo(() => {
    const byWeek = new Map<string, number>();
    for (const s of sessions) {
      byWeek.set(s.week_start, (byWeek.get(s.week_start) ?? 0) + sessionSeconds(s, now));
    }
    return byWeek;
  }, [sessions, now]);
  const weekSeconds = totals.get(currentWeek) ?? 0;
  const fullHours = Math.min(FOCUS_MAX_HOURS, Math.floor(weekSeconds / 3600));
  const weekPicks = focusPicksUpTo(fullHours);
  const toNextHour = (fullHours + 1) * 3600 - weekSeconds;
  const sessionSecs = active ? sessionSeconds(active, now) : 0;
  const capped = active ? rawSessionSeconds(active, now) >= MAX_SESSION_SECONDS : false;

  // ----- picks while the timer runs -----

  const announce = useCallback(
    (outcome: FocusOutcome) => {
      if (outcome.picksAwarded <= 0) return;
      const milestone = [...outcome.paidHours].reverse().find((h) => CHEER[h]);
      showReward(
        outcome.picksAwarded,
        milestone ? CHEER[milestone] : `${outcome.hours} h of focus this week`,
      );
      if (milestone) setBurst((b) => b + 1);
    },
    [showReward],
  );

  // The hours the server has paid for the running session's week, so far.
  const settled = useRef<{ week: string; hours: number } | null>(null);
  const activeWeek = active && !isTemp(active) ? active.week_start : null;
  const activeHours = activeWeek
    ? Math.min(FOCUS_MAX_HOURS, Math.floor((totals.get(activeWeek) ?? 0) / 3600))
    : 0;

  const settle = useCallback(
    async (week: string, expected: number) => {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        // A server clock a moment behind ours: ask again shortly.
        if (attempt > 0) await new Promise((r) => window.setTimeout(r, 4000));
        try {
          const outcome = await syncFocusPicks(week);
          settled.current = { week, hours: outcome.hours };
          announce(outcome);
          if (outcome.hours >= expected) return;
        } catch {
          return; // the next full hour (or the stop) settles it
        }
      }
    },
    [announce],
  );

  useEffect(() => {
    if (!activeWeek) return;
    const known = settled.current?.week === activeWeek ? settled.current.hours : null;
    if (known !== null && activeHours <= known) return;
    // On arrival: catch up at once. A fresh hour: give the server's clock a beat.
    const timer = window.setTimeout(
      () => void settle(activeWeek, activeHours),
      known === null ? 0 : 2500,
    );
    return () => window.clearTimeout(timer);
  }, [activeWeek, activeHours, settle]);

  // Back on the page after a while: pick up what other devices did meanwhile.
  useEffect(() => {
    let left = Date.now();
    function onVisibility() {
      if (document.visibilityState === "hidden") left = Date.now();
      else if (Date.now() - left > STALE_MS) router.refresh();
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [router]);

  // ----- timer actions -----

  function patch(id: string, change: Partial<FocusSession>) {
    setSessions((list) => list.map((s) => (s.id === id ? { ...s, ...change } : s)));
  }

  /** Put a session back the way it was before a failed change. */
  function undoLocal(before: FocusSession) {
    setSessions((list) =>
      list.some((s) => s.id === before.id)
        ? list.map((s) => (s.id === before.id ? before : s))
        : [before, ...list],
    );
  }

  async function start() {
    if (active || busy) return;
    const at = readClock();
    const week = weekKey(new Date(at));
    const temp: FocusSession = {
      id: `temp-${at}`,
      week_start: week,
      started_at: iso(at),
      ended_at: null,
      paused_at: null,
      paused_seconds: 0,
      duration_seconds: null,
      note: draft.trim() || null,
      created_at: iso(at),
    };
    setSessions((list) => [temp, ...list]);
    setBusy(true);
    try {
      const created = await startFocusSession(week, temp.note, at);
      setSessions((list) => list.map((s) => (s.id === temp.id ? created : s)));
    } catch {
      setSessions((list) => list.filter((s) => s.id !== temp.id));
      showToast("Could not start the timer.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function pause() {
    if (!active || active.paused_at || busy || isTemp(active)) return;
    const before = active;
    const at = readClock();
    patch(before.id, { paused_at: iso(at) });
    setBusy(true);
    try {
      const saved = await pauseFocusSession(before.id, at);
      patch(before.id, saved);
    } catch {
      undoLocal(before);
      showToast("Could not pause the timer.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function resume() {
    if (!active || !active.paused_at || busy) return;
    const before = active;
    const at = readClock();
    const pausedFor = Math.max(0, Math.round((at - Date.parse(before.paused_at!)) / 1000));
    patch(before.id, { paused_at: null, paused_seconds: before.paused_seconds + pausedFor });
    setBusy(true);
    try {
      const saved = await resumeFocusSession(before.id, at);
      patch(before.id, saved);
    } catch {
      undoLocal(before);
      showToast("Could not resume the timer.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    if (!active || busy || isTemp(active)) return;
    const before = active;
    const at = readClock();
    const seconds = Math.round(sessionSeconds(before, at));
    const stoppedAt = before.paused_at ? Date.parse(before.paused_at) : at;
    if (seconds < MIN_SESSION_SECONDS) {
      setSessions((list) => list.filter((s) => s.id !== before.id));
    } else {
      patch(before.id, {
        ended_at: iso(Math.min(stoppedAt, Date.parse(before.started_at) + (before.paused_seconds + seconds) * 1000)),
        paused_at: null,
        duration_seconds: seconds,
      });
    }
    setBusy(true);
    try {
      const result = await finishFocusSession(before.id, at);
      settled.current = { week: before.week_start, hours: result.hours };
      if (result.session) {
        const done = result.session;
        patch(before.id, done);
        showToast(`Session logged · ${formatFocus(done.duration_seconds ?? 0)}`);
      } else {
        showToast("Under a minute — not logged.");
      }
      announce(result);
    } catch {
      undoLocal(before);
      showToast("Could not stop the timer.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  function toggle() {
    if (state === "idle") void start();
    else if (state === "running") void pause();
    else void resume();
  }

  /** The running session's note is saved when the field is left. */
  function saveNote() {
    if (!active || isTemp(active)) return;
    const note = draft.trim() || null;
    if (note === (active.note ?? null)) return;
    const before = active;
    patch(before.id, { note });
    setFocusNote(before.id, note).catch(() => {
      patch(before.id, { note: before.note });
      showToast("Could not save the note.");
    });
  }

  // ----- the log -----

  const [logWeek, setLogWeek] = useState(() => weekKey(new Date()));
  const logStart = fromDateKey(logWeek);
  const logSeconds = totals.get(logWeek) ?? 0;
  const logPicks = focusPicksUpTo(Math.floor(logSeconds / 3600));

  /** The chart ends at this week — or further back, once the log goes there. */
  const chartWeeks = useMemo(() => {
    const oldest = toDateKey(addDays(fromDateKey(currentWeek), -7 * (CHART_WEEKS - 1)));
    const end = fromDateKey(logWeek < oldest ? logWeek : currentWeek);
    return Array.from({ length: CHART_WEEKS }, (_, i) => {
      const key = toDateKey(addDays(end, -7 * (CHART_WEEKS - 1 - i)));
      return { key, seconds: totals.get(key) ?? 0 };
    });
  }, [currentWeek, logWeek, totals]);

  const days = useMemo(() => {
    const list = sessions
      .filter((s) => s.week_start === logWeek)
      .sort((a, b) => (a.started_at < b.started_at ? 1 : -1));
    const groups: { key: string; day: Date; seconds: number; sessions: FocusSession[] }[] = [];
    for (const s of list) {
      const day = startOfDay(new Date(s.started_at));
      const key = toDateKey(day);
      let group = groups.find((g) => g.key === key);
      if (!group) {
        group = { key, day, seconds: 0, sessions: [] };
        groups.push(group);
      }
      group.sessions.push(s);
      group.seconds += sessionSeconds(s, now);
    }
    return groups;
  }, [sessions, logWeek, now]);

  async function save(draftIn: SessionDraft, editing?: FocusSession): Promise<boolean> {
    try {
      const result = await saveFocusSession({ id: editing?.id, ...draftIn });
      const saved = result.session;
      setSessions((list) =>
        editing ? list.map((s) => (s.id === editing.id ? saved : s)) : [saved, ...list],
      );
      setSheet(null);
      setLogWeek(saved.week_start);
      showToast(
        [
          editing ? "Session updated" : "Session added",
          result.picksRevoked > 0 ? `${plural(result.picksRevoked, "pick")} taken back` : null,
        ]
          .filter(Boolean)
          .join(" · "),
      );
      announce(result);
      return true;
    } catch {
      showToast("Could not save the session.");
      return false;
    }
  }

  function remove(session: FocusSession) {
    setSheet(null);
    setSessions((list) => list.filter((s) => s.id !== session.id));
    const deleted = deleteFocusSession(session.id);
    const undo = {
      label: "Undo",
      run: () => {
        setSessions((list) => [session, ...list.filter((s) => s.id !== session.id)]);
        void deleted
          .then(() => restoreFocusSession(session))
          .then(announce)
          .catch(() => {
            setSessions((list) => list.filter((s) => s.id !== session.id));
            showToast("Could not restore the session.");
          });
      },
    };
    showToast("Session deleted", undo);
    deleted
      .then((outcome) => {
        if (outcome.picksRevoked > 0) {
          showToast(`Session deleted · ${plural(outcome.picksRevoked, "pick")} taken back`, undo);
        }
      })
      .catch(() => {
        setSessions((list) => [session, ...list]);
        showToast("Could not delete the session.");
      });
  }

  useShortcuts({
    s: toggle,
    n: () => setSheet({}),
  });

  // ----- drawing -----

  const reached = weekSeconds >= GOAL_SECONDS;
  const nextLine =
    fullHours >= FOCUS_MAX_HOURS
      ? "All picks earned"
      : `+${focusPicksForHour(fullHours + 1)} in ${formatFocus(Math.max(60, toNextHour))}`;
  const wholeHours = Math.floor(weekSeconds / 3600);
  const restMinutes = Math.floor((weekSeconds % 3600) / 60);
  // Sizes in the face follow the dial (cqw = 1 % of its width), with a floor
  // for the small one on a phone.
  const small = "text-[length:max(0.75rem,3.4cqw)]";
  const sub = "text-[length:max(0.8125rem,3.9cqw)]";
  const big = "text-[length:max(2.5rem,14cqw)]";
  const unit = "text-[length:max(1rem,5cqw)]";

  const face =
    state === "idle" ? (
      <>
        <span className={`${small} font-medium uppercase tracking-[0.12em] text-neutral-500`}>
          This week
        </span>
        <span className="mt-[2.5cqw] flex items-baseline font-light leading-none tracking-tight text-neutral-50 tabular-nums">
          <span className={big}>{wholeHours}</span>
          <span className={`${unit} ml-[0.8cqw] text-neutral-400`}>h</span>
          <span className={`${big} ml-[2.5cqw]`}>{restMinutes}</span>
          <span className={`${unit} ml-[0.8cqw] text-neutral-400`}>min</span>
        </span>
        <span className={`${sub} mt-[3.5cqw] flex items-center gap-1 text-neutral-400`}>
          {reached ? (
            <>
              <Check className="h-[1.1em] w-[1.1em] text-accent-bright" strokeWidth={3} />
              Goal reached
            </>
          ) : (
            `of ${FOCUS_GOAL_HOURS} h goal`
          )}
        </span>
      </>
    ) : (
      <>
        <span className={`${small} flex items-center gap-[0.45em] font-medium text-neutral-300`}>
          <span
            className={`h-[0.6em] w-[0.6em] rounded-full ${state === "running" ? "animate-pulse" : ""}`}
            style={{ backgroundColor: state === "running" ? GO : HOLD }}
          />
          {state === "running" ? "Focusing" : "Paused"}
        </span>
        <span
          role="timer"
          aria-label={`This session: ${formatFocus(sessionSecs)}`}
          className={`${big} mt-[2.5cqw] font-light leading-none tabular-nums tracking-tight transition-colors ${
            state === "paused" ? "text-neutral-400" : "text-neutral-50"
          }`}
        >
          {formatClock(sessionSecs)}
        </span>
        <span className={`${sub} mt-[3.5cqw] text-neutral-400`}>Week · {formatFocus(weekSeconds)}</span>
      </>
    );

  const hero = (
    <section
      aria-label="Timer"
      className="card relative overflow-hidden px-5 pb-5 pt-4 lg:grid lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:items-center lg:gap-12 lg:p-8 xl:grid-cols-[minmax(0,32rem)_minmax(0,1fr)] xl:gap-16 xl:px-12"
    >
      {/* A phone stacks the dial over its controls; a wide screen puts them
          side by side — the dial as large as its column (and the window's
          height) allows. */}
      <div className="mx-auto w-full max-w-[22rem] lg:max-w-[max(18rem,calc(100dvh_-_13rem))]">
        <FocusDial
          seconds={weekSeconds}
          state={state}
          // A capped session's clock stands still at 12 h — so does its second hand.
          anchor={capped ? null : clockZero}
          pausedAt={active?.paused_at ? Date.parse(active.paused_at) : null}
          label={`${formatFocus(weekSeconds)} of focus this week, goal ${FOCUS_GOAL_HOURS} h`}
        >
          {burst > 0 && <Confetti key={burst} />}
          {face}
        </FocusDial>
      </div>

      <div className="mx-auto mt-5 flex w-full max-w-[30rem] flex-col gap-5 lg:mt-0 lg:gap-7">
        {capped && (
          <p className="rounded-xl bg-accent/15 px-3 py-2 text-center text-xs font-medium text-accent-bright lg:text-sm">
            A session counts 12 hours at most — stop it and fix the time in the log.
          </p>
        )}

        <div className="flex items-center justify-between gap-2">
          <RoundButton
            tone="gray"
            onClick={() => void finish()}
            disabled={!active || busy}
            label="Done"
            title="Stop and log the session"
          />
          <div className="min-w-0 flex-1 text-center">
            <p className="flex items-center justify-center gap-1.5 text-base font-semibold text-neutral-50 lg:text-xl">
              <Layers className="h-4 w-4 text-accent lg:h-5 lg:w-5" />
              <span className="tabular-nums">{weekPicks}</span>
              <span className="text-sm font-normal text-neutral-400 lg:text-base">
                {weekPicks === 1 ? "pick" : "picks"}
              </span>
            </p>
            <p className="mt-0.5 truncate text-xs text-neutral-500 lg:mt-1 lg:text-sm">{nextLine}</p>
          </div>
          <RoundButton
            tone={state === "running" ? "hold" : "go"}
            onClick={toggle}
            disabled={busy}
            label={state === "idle" ? "Start" : state === "running" ? "Pause" : "Resume"}
            title={`${state === "idle" ? "Start" : state === "running" ? "Pause" : "Resume"} (S)`}
          />
        </div>

        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={saveNote}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          placeholder="What are you working on?"
          aria-label="What are you working on?"
          maxLength={200}
          autoComplete="off"
          enterKeyHint="done"
          className="field text-center lg:py-3 lg:text-base"
        />

        <div>
          <ul className="grid grid-cols-3 gap-2" aria-label="Milestones this week">
            {FOCUS_MILESTONES.map((m, i) => {
              const done = weekSeconds >= m.hours * 3600;
              return (
                <li
                  key={m.hours}
                  title={`${m.label}: ${m.hours} h — +${m.picks} picks`}
                  className={`flex min-w-0 items-center justify-center gap-1.5 rounded-full px-2 py-1.5 text-xs lg:py-2 lg:text-sm ${
                    done ? "bg-neutral-800 text-neutral-100" : "bg-neutral-800/50 text-neutral-500"
                  }`}
                >
                  <span
                    className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full"
                    style={
                      done
                        ? { backgroundColor: LAP_COLORS[i] }
                        : { boxShadow: `inset 0 0 0 1.5px ${LAP_COLORS[i]}` }
                    }
                    aria-hidden
                  >
                    {done && <Check className="h-2.5 w-2.5 text-neutral-950" strokeWidth={4} />}
                  </span>
                  <span className="font-semibold">{m.hours} h</span>
                  <span>+{m.picks}</span>
                  <span className="sr-only">{done ? "reached" : "not yet"}</span>
                </li>
              );
            })}
          </ul>
          <p className="mt-2.5 text-center text-xs text-neutral-500">
            Every other full hour +1 · up to {FOCUS_WEEK_PICKS} picks a week
          </p>
        </div>
      </div>
    </section>
  );

  const kw = isoWeek(logStart);
  const log = (
    <section
      aria-label="Sessions"
      className="card overflow-hidden pb-2 lg:grid lg:grid-cols-[minmax(0,29.5rem)_minmax(0,1fr)] lg:pb-0 xl:grid-cols-[minmax(0,37rem)_minmax(0,1fr)]"
    >
      {/* The week in numbers; on a wide screen a column of its own beside the
          sessions — as wide as the timer's dial column above, so the two
          cards share one line down the middle. */}
      <div className="lg:border-r-[0.5px] lg:border-neutral-800 lg:pb-5">
        <div className="flex items-center gap-1 px-2 pt-2">
          <button
            type="button"
            onClick={() => setLogWeek(toDateKey(addDays(logStart, -7)))}
            className="icon-btn"
            aria-label="Previous week"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="truncate text-sm font-semibold text-neutral-50">
              {relativeWeekLabel(logStart, new Date(now))} · KW {kw}
            </p>
            <p className="truncate text-xs text-neutral-500">{weekRangeLabel(logStart)}</p>
          </div>
          <button
            type="button"
            onClick={() => setLogWeek(toDateKey(addDays(logStart, 7)))}
            disabled={logWeek >= currentWeek}
            className="icon-btn disabled:opacity-30"
            aria-label="Next week"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>

        <div className="px-4 pt-3">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-2xl font-semibold tracking-tight text-neutral-50">
              {formatFocus(logSeconds)}
            </p>
            <p className="shrink-0 text-sm text-neutral-400">
              {plural(logPicks, "pick")}
              {logSeconds >= GOAL_SECONDS ? " · goal reached" : ""}
            </p>
          </div>
          <FocusWeeks weeks={chartWeeks} selected={logWeek} onSelect={setLogWeek} />
        </div>
      </div>

      <div className="mt-4 min-w-0 border-t border-neutral-800 lg:mt-0 lg:border-t-0 lg:pb-3">
        {days.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-8 text-center lg:h-full lg:justify-center">
            <p className="text-sm text-neutral-500">No focus logged in KW {kw}.</p>
            <button type="button" onClick={() => setSheet({})} className="btn-plain px-3.5">
              <Plus className="h-4 w-4" />
              Add a session
            </button>
          </div>
        ) : (
          days.map((group) => (
            <div key={group.key}>
              <div className="flex items-baseline justify-between gap-3 px-4 pb-1 pt-4">
                <h3 className="section-label">{formatDayFull(group.day)}</h3>
                <span className="text-xs tabular-nums text-neutral-500">
                  {formatFocus(group.seconds)}
                </span>
              </div>
              <ul className="list-group">
                {group.sessions.map((s) => (
                  <SessionRow
                    key={s.id}
                    session={s}
                    now={now}
                    onOpen={s.ended_at ? () => setSheet({ session: s }) : undefined}
                  />
                ))}
              </ul>
            </div>
          ))
        )}
      </div>
    </section>
  );

  return (
    <div className="mx-auto w-full max-w-xl flex-1 px-4 pt-5 pb-page sm:px-6 sm:pt-6 lg:max-w-6xl">
      <PageHeader
        title="Focus"
        meta={`KW ${isoWeek(new Date(now))}`}
        actions={
          <button
            type="button"
            onClick={() => setSheet({})}
            className="btn-plain px-3.5"
            title="Add a session by hand (N)"
          >
            <Plus className="h-4 w-4" />
            Add
          </button>
        }
      />

      {/* The timer, then its log — stacked at every width; on a wide screen
          each card lays itself out in two columns instead. */}
      <div className="mt-4 flex flex-col gap-4 lg:gap-5">
        {hero}
        {log}
      </div>

      {sheet && (
        <SessionSheet
          session={sheet.session}
          sessions={sessions}
          onSave={(d) => save(d, sheet.session)}
          onDelete={sheet.session ? () => remove(sheet.session!) : undefined}
          onClose={() => setSheet(null)}
        />
      )}

      <RewardToast reward={reward} />
      <Toast message={toast} onDismiss={dismissToast} />
    </div>
  );
}

/** One line of the log: what it was for, when, and how long. */
function SessionRow({
  session,
  now,
  onOpen,
}: {
  session: FocusSession;
  now: number;
  /** Logged sessions open for editing; the running one does not. */
  onOpen?: () => void;
}) {
  const live = !session.ended_at;
  const seconds = sessionSeconds(session, now);
  const from = formatTime(new Date(session.started_at));
  const when = live
    ? session.paused_at
      ? `Paused · started ${from}`
      : `Running since ${from}`
    : `${from} – ${formatTime(new Date(session.ended_at!))}${
        session.paused_seconds >= 60 ? ` · ${formatFocus(session.paused_seconds)} paused` : ""
      }`;

  const body = (
    <>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-neutral-800">
        {live ? (
          <span
            className={`h-2.5 w-2.5 rounded-full ${session.paused_at ? "" : "animate-pulse"}`}
            style={{ backgroundColor: session.paused_at ? HOLD : GO }}
          />
        ) : (
          <Timer className="h-4 w-4 text-neutral-400" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={`block truncate text-sm ${session.note ? "text-neutral-100" : "text-neutral-400"}`}
        >
          {session.note || "Focus session"}
        </span>
        <span className="block truncate text-xs tabular-nums text-neutral-500">{when}</span>
      </span>
      <span className="shrink-0 text-sm font-semibold tabular-nums text-neutral-100">
        {live ? formatClock(seconds) : formatFocus(seconds)}
      </span>
    </>
  );

  return (
    <li>
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors active:bg-neutral-800 hover:bg-neutral-800/50"
        >
          {body}
        </button>
      ) : (
        <div className="flex items-center gap-3 px-4 py-2.5">{body}</div>
      )}
    </li>
  );
}

/** The two round buttons of the timer, after the iOS clock. */
function RoundButton({
  tone,
  label,
  title,
  onClick,
  disabled,
}: {
  tone: "go" | "hold" | "gray";
  label: string;
  title: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  const color = tone === "go" ? GO : tone === "hold" ? HOLD : null;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`flex h-[5.25rem] w-[5.25rem] shrink-0 items-center justify-center rounded-full text-[0.9375rem] font-semibold lg:h-28 lg:w-28 lg:text-lg ring-[3px] ring-offset-[3px] ring-offset-neutral-900 transition-[opacity,transform] duration-150 active:scale-95 disabled:opacity-40 disabled:active:scale-100 ${
        color ? "" : "bg-neutral-800 text-neutral-100 ring-neutral-800"
      }`}
      style={
        color
          ? {
              backgroundColor: `${color}33`,
              color,
              // the ring of the same tint, set off by a gap — the iOS look
              ["--tw-ring-color" as string]: `${color}33`,
            }
          : undefined
      }
    >
      {label}
    </button>
  );
}

/** A short burst of confetti from the middle of the dial when a milestone is reached. */
function Confetti() {
  const colors = [...LAP_COLORS, "#F6F1E7"];
  return (
    <span className="pointer-events-none absolute inset-0 z-10" aria-hidden>
      {Array.from({ length: 22 }).map((_, i) => {
        const angle = (i / 22) * Math.PI * 2;
        const dist = 90 + (i % 4) * 24;
        return (
          <span
            key={i}
            className="absolute left-1/2 top-1/2 -ml-1 -mt-1 h-2 w-2 animate-confetti rounded-[2px]"
            style={
              {
                backgroundColor: colors[i % colors.length],
                "--dx": `${Math.round(Math.cos(angle) * dist)}px`,
                "--dy": `${Math.round(Math.sin(angle) * dist - 30)}px`,
                animationDelay: `${(i % 5) * 40}ms`,
              } as React.CSSProperties
            }
          />
        );
      })}
    </span>
  );
}
