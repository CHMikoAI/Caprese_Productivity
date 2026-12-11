"use client";

import { useEffect, useState } from "react";
import { MAX_SESSION_SECONDS, rawSessionSeconds } from "@/lib/focus";

/** The Focus session that is running (or paused) — what the tabs need of it. */
export type RunningFocus = {
  started_at: string;
  paused_at: string | null;
  paused_seconds: number;
};

const GO = "#30d158";
const HOLD = "#ff9f0a";

export function focusTabLabel(focus: RunningFocus | null | undefined): string {
  if (!focus) return "Focus";
  return focus.paused_at ? "Focus, timer paused" : "Focus, timer running";
}

/**
 * The dot the Focus tab wears while a session runs (green, breathing) or is
 * paused (orange) — so a timer left running is never out of sight.
 */
export function FocusDot({
  focus,
  className = "",
}: {
  focus: RunningFocus;
  className?: string;
}) {
  const paused = Boolean(focus.paused_at);
  return (
    <span
      className={`block h-2 w-2 rounded-full ring-2 ring-neutral-900 ${
        paused ? "" : "animate-pulse"
      } ${className}`}
      style={{ backgroundColor: paused ? HOLD : GO }}
      aria-hidden
    />
  );
}

/** The running session's time to the minute, "0:42" — for the desktop tab. */
export function FocusClock({ focus }: { focus: RunningFocus }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (focus.paused_at) return;
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [focus.paused_at, focus.started_at]);
  const seconds = Math.min(
    MAX_SESSION_SECONDS,
    rawSessionSeconds({ ...focus, ended_at: null, duration_seconds: null }, now),
  );
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return (
    <span className="tabular-nums" aria-hidden>
      {h}:{String(m).padStart(2, "0")}
    </span>
  );
}
