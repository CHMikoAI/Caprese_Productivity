"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import DateField from "@/components/DateField";
import Sheet from "@/components/Sheet";
import TimeSelect from "@/components/TimeSelect";
import {
  formatTime,
  isoWeek,
  isSameDay,
  minutesSinceMidnight,
  startOfDay,
  weekKey,
  withMinutes,
} from "@/lib/dates";
import {
  MAX_SESSION_SECONDS,
  MIN_SESSION_SECONDS,
  formatFocus,
} from "@/lib/focus";
import type { FocusSession } from "@/lib/types";

const HOURS = Array.from({ length: MAX_SESSION_SECONDS / 3600 + 1 }, (_, i) => i);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);

export type SessionDraft = {
  weekStart: string;
  startedAt: string;
  seconds: number;
  note: string | null;
};

/** A session's span on the clock, paused time included. */
function spanOf(s: Pick<FocusSession, "started_at" | "ended_at">, now: number) {
  return {
    from: Date.parse(s.started_at),
    to: s.ended_at ? Date.parse(s.ended_at) : now,
  };
}

/**
 * Add a session by hand — the timer wasn't running — or correct a logged one:
 * when it started and how much focus it was. A session's pauses stay as they
 * were, so its end follows from the two. Nothing is saved that would end in the
 * future or overlap another session.
 */
export default function SessionSheet({
  session,
  sessions,
  onSave,
  onDelete,
  onClose,
}: {
  /** The session to change; none to add one. */
  session?: FocusSession;
  /** Every session, to keep the new span clear of them. */
  sessions: FocusSession[];
  onSave: (draft: SessionDraft) => Promise<boolean>;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const [now] = useState(() => Date.now());
  // A new session defaults to the hour that just went by.
  const [initialStart] = useState(() => {
    if (session) return new Date(session.started_at);
    const d = new Date(now - 3600_000);
    d.setMinutes(Math.floor(d.getMinutes() / 5) * 5, 0, 0);
    return d;
  });
  const initialSeconds = session?.duration_seconds ?? 3600;

  const [note, setNote] = useState(session?.note ?? "");
  const [day, setDay] = useState(() => startOfDay(initialStart));
  const [startMin, setStartMin] = useState(() => minutesSinceMidnight(initialStart));
  const [hours, setHours] = useState(() => Math.floor(initialSeconds / 3600));
  const [minutes, setMinutes] = useState(() => Math.floor((initialSeconds % 3600) / 60));
  // Untouched, a logged session keeps its exact start and length (seconds and
  // all) — editing just the note must not shave anything off.
  const [startDirty, setStartDirty] = useState(!session);
  const [lengthDirty, setLengthDirty] = useState(!session);
  const [saving, setSaving] = useState(false);

  const start = startDirty ? withMinutes(day, startMin).getTime() : initialStart.getTime();
  const seconds = lengthDirty ? hours * 3600 + minutes * 60 : initialSeconds;
  const paused = session?.paused_seconds ?? 0;
  const end = start + (seconds + paused) * 1000;

  const clash = sessions.find((s) => {
    if (s.id === session?.id) return false;
    const span = spanOf(s, now);
    return span.from < end && span.to > start;
  });
  const clashSpan = clash ? spanOf(clash, now) : null;
  const error =
    seconds < MIN_SESSION_SECONDS
      ? "A session needs at least a minute."
      : seconds > MAX_SESSION_SECONDS
        ? "A session can be 12 hours at most."
        : end > now
          ? "It can't end in the future."
          : clashSpan
            ? `That overlaps a session (${formatTime(new Date(clashSpan.from))} – ${formatTime(new Date(clashSpan.to))}).`
            : null;

  const startDate = new Date(start);
  const endDate = new Date(end);
  const span = `${formatTime(startDate)} – ${formatTime(endDate)}${
    isSameDay(startDate, endDate) ? "" : " (next day)"
  }`;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (error || saving) return;
    setSaving(true);
    const saved = await onSave({
      weekStart: weekKey(startDate),
      startedAt: new Date(start).toISOString(),
      seconds,
      note: note.trim() || null,
    });
    if (!saved) setSaving(false);
  }

  const pill =
    "time-pill appearance-none bg-neutral-700 pr-3 text-center [text-align-last:center]";

  return (
    <Sheet
      title={session ? "Edit session" : "Add session"}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={session ? "Save" : "Add"}
      dismissOnBackdrop={false}
      footer={(close) => (
        <>
          {session && onDelete && (
            <button
              type="button"
              onClick={onDelete}
              className="btn-ghost -ml-2 text-accent-bright"
            >
              <Trash2 className="h-4 w-4" />
              Delete
            </button>
          )}
          <div className="ml-auto flex gap-2">
            <button type="button" onClick={close} className="btn-ghost">
              Cancel
            </button>
            <button type="submit" disabled={Boolean(error) || saving} className="btn-primary">
              {session ? "Save" : "Add"}
            </button>
          </div>
        </>
      )}
    >
      <label className="block">
        <span className="section-label">What did you work on?</span>
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. Pitch deck, website copy…"
          maxLength={200}
          autoComplete="off"
          enterKeyHint="done"
          className="field mt-1.5"
        />
      </label>

      <div className="card mt-5 list-group overflow-visible bg-neutral-800/60">
        <div className="flex min-h-14 items-center justify-between gap-3 px-4 py-2">
          <span className="text-sm font-medium text-neutral-200">Day</span>
          <div className="w-40">
            <DateField
              value={day}
              maxDate={new Date()}
              onChange={(d) => {
                setDay(startOfDay(d));
                setStartDirty(true);
              }}
            />
          </div>
        </div>
        <div className="flex min-h-14 items-center justify-between gap-3 px-4 py-2">
          <span className="text-sm font-medium text-neutral-200">Started</span>
          <TimeSelect
            label="Start time"
            every={5}
            value={startMin}
            onChange={(min) => {
              setStartMin(min);
              setStartDirty(true);
            }}
          />
        </div>
        <div className="flex min-h-14 items-center justify-between gap-3 px-4 py-2">
          <span className="text-sm font-medium text-neutral-200">Focus time</span>
          <span className="flex items-center gap-2">
            <label className="relative">
              <span className="sr-only">Hours</span>
              <select
                value={hours}
                onChange={(e) => {
                  setHours(Number(e.target.value));
                  setLengthDirty(true);
                }}
                className={pill}
              >
                {HOURS.map((h) => (
                  <option key={h} value={h}>
                    {h} h
                  </option>
                ))}
              </select>
            </label>
            <label className="relative">
              <span className="sr-only">Minutes</span>
              <select
                value={minutes}
                onChange={(e) => {
                  setMinutes(Number(e.target.value));
                  setLengthDirty(true);
                }}
                className={pill}
              >
                {MINUTES.map((m) => (
                  <option key={m} value={m}>
                    {m} min
                  </option>
                ))}
              </select>
            </label>
          </span>
        </div>
      </div>

      <p className="mt-3 px-1 text-sm text-neutral-400">
        <span className="tabular-nums text-neutral-200">{span}</span>
        {paused > 0 && <> · {formatFocus(paused)} paused</>} · counts for KW{" "}
        {isoWeek(startDate)}
      </p>
      {error && (
        <p role="alert" className="mt-1.5 px-1 text-sm font-medium text-accent-bright">
          {error}
        </p>
      )}
    </Sheet>
  );
}
