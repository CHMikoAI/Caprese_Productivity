"use client";

import { useState } from "react";
import { LAP_COLORS, lapState } from "@/components/focus/FocusRing";
import { FOCUS_GOAL_HOURS, FOCUS_MAX_HOURS } from "@/lib/focus";

/*
 * Drawn on a 400 × 400 grid and scaled to the width of its box. From the
 * outside in: the hour labels, the hour ring, a dial of 60 ticks, the face.
 */
const VB = 400;
const C = VB / 2;
const RING_R = 162;
const RING_W = 20;
/** Room between two hours on the ring, on top of their rounded ends. */
const GAP = 9;
const LABEL_R = 188;
const TICK_OUT = 145;
const TICK_IN = 140;
const TICK_IN_MAJOR = 136;

const HOURS = FOCUS_GOAL_HOURS; // per lap
const LAPS = FOCUS_MAX_HOURS / FOCUS_GOAL_HOURS;
const CIRC = 2 * Math.PI * RING_R;
const STEP = CIRC / HOURS;
/** One hour's dash, between its rounded caps. */
const DASH = STEP - GAP - RING_W;

/** A point `r` from the centre, `deg` clockwise from twelve o'clock. */
function polar(r: number, deg: number) {
  const rad = ((deg - 90) * Math.PI) / 180;
  return { x: C + r * Math.cos(rad), y: C + r * Math.sin(rad) };
}

const TICKS = Array.from({ length: 60 }, (_, i) => {
  const major = i % 5 === 0;
  const a = polar(TICK_OUT, i * 6);
  const b = polar(major ? TICK_IN_MAJOR : TICK_IN, i * 6);
  return { major, a, b };
});

/** One hour of the ring, filled to `share` (0–1). */
function HourArc({
  hour,
  share,
  color,
  opacity,
  filter,
}: {
  hour: number;
  share: number;
  color: string;
  opacity?: number;
  filter?: string;
}) {
  return (
    <circle
      cx={C}
      cy={C}
      r={RING_R}
      fill="none"
      stroke={color}
      strokeOpacity={opacity}
      strokeWidth={RING_W}
      strokeLinecap="round"
      strokeDasharray={`${DASH * share} ${CIRC}`}
      strokeDashoffset={-(hour * STEP + GAP / 2 + RING_W / 2)}
      style={{
        transition: "stroke-dasharray 0.6s cubic-bezier(0.32, 0.72, 0, 1)",
        filter,
      }}
    />
  );
}

/**
 * The second hand of the running session: a dot that goes round the dial once
 * a minute, in step with the clock. It is a CSS animation, so it runs smoothly
 * between the clock's ticks and on through a phone's background pauses; it is
 * set up once per run — `anchor` changes with every resume and remounts it.
 */
function SecondHand({
  anchor,
  pausedAt,
  color,
}: {
  /** When the session's clock read 0 (start plus the time spent paused). */
  anchor: number;
  pausedAt: number | null;
  color: string;
}) {
  const [delay] = useState(() => -((((pausedAt ?? Date.now()) - anchor) / 1000) % 60));
  const tip = polar((TICK_OUT + TICK_IN) / 2, 0);
  return (
    <g
      className="animate-sweep motion-reduce:hidden"
      style={{
        transformBox: "view-box",
        transformOrigin: "50% 50%",
        animationDelay: `${delay}s`,
        animationPlayState: pausedAt ? "paused" : "running",
      }}
    >
      <circle cx={tip.x} cy={tip.y} r={4.5} fill={color} />
    </g>
  );
}

/**
 * The Focus page's timer face. The ring is the week, one lap the 5-hour goal,
 * split into its hours — every full hour pays a pick, so every hour is a step
 * of its own, labelled where it ends. Past the goal the next lap (hours 6–10,
 * then 11–15) runs over the finished one in a lighter shade, as on Apple's
 * activity rings. Inside, a dial of 60 ticks carries the running session's
 * second hand; the face itself (`children`) sits in the middle.
 */
export default function FocusDial({
  seconds,
  state,
  anchor,
  pausedAt,
  label,
  children,
}: {
  /** The week's focus so far. */
  seconds: number;
  state: "idle" | "running" | "paused";
  /** The running session's zero point (ms) — for the second hand. */
  anchor: number | null;
  pausedAt: number | null;
  label: string;
  children?: React.ReactNode;
}) {
  const { done, share } = lapState(seconds);
  const finished = done >= LAPS;
  const lap = Math.min(done, LAPS - 1);
  const hours = finished ? HOURS : share * HOURS; // into the lap shown
  const color = LAP_COLORS[lap];
  const running = state === "running";
  // The hour that is filling: lifted off the lap below it, glowing while it runs.
  const current = finished ? -1 : Math.floor(hours);

  return (
    <div className="@container relative aspect-square w-full">
      {/* A soft light behind the ring — it breathes while the clock runs
          (the animation outranks the resting opacity set here). */}
      <div
        className={`pointer-events-none absolute inset-[8%] rounded-full transition-opacity duration-700 ${
          running ? "animate-breathe" : ""
        }`}
        style={{
          background: `radial-gradient(closest-side, ${color}, transparent)`,
          opacity: running ? 0.2 : state === "paused" ? 0.06 : 0.1,
        }}
        aria-hidden
      />
      <svg
        viewBox={`0 0 ${VB} ${VB}`}
        className="absolute inset-0 h-full w-full overflow-visible"
        role="img"
        aria-label={label}
      >
        {/* The minute dial. */}
        <g strokeLinecap="round">
          {TICKS.map((t, i) => (
            <line
              key={i}
              x1={t.a.x}
              y1={t.a.y}
              x2={t.b.x}
              y2={t.b.y}
              stroke={t.major ? "#636366" : "#3a3a3c"}
              strokeWidth={t.major ? 2 : 1.5}
            />
          ))}
        </g>
        {anchor !== null && state !== "idle" && (
          <SecondHand
            key={anchor}
            anchor={anchor}
            pausedAt={pausedAt}
            color={running ? "#ff4d4f" : "#8e8e93"}
          />
        )}

        {/* The hours: the lap below (or the empty track), then this lap's. */}
        <g transform={`rotate(-90 ${C} ${C})`}>
          {Array.from({ length: HOURS }, (_, h) => (
            <HourArc
              key={`base-${h}`}
              hour={h}
              share={1}
              color={lap > 0 ? LAP_COLORS[lap - 1] : color}
              opacity={lap > 0 ? undefined : 0.2}
            />
          ))}
          {Array.from({ length: HOURS }, (_, h) => {
            const fill = Math.max(0, Math.min(1, hours - h));
            if (fill <= 0) return null;
            const glow = running && h === current;
            const filters = [
              lap > 0 ? `drop-shadow(0 0 3.5px rgba(0, 0, 0, 0.65))` : "",
              glow ? `drop-shadow(0 0 7px ${color}99)` : "",
            ].filter(Boolean);
            return (
              <HourArc
                key={`lap${lap}-${h}`}
                hour={h}
                share={fill}
                color={color}
                filter={filters.join(" ") || undefined}
              />
            );
          })}
        </g>

      </svg>
      {/* Where each hour ends: 1–5 h, then 6–10 h and 11–15 h. Text, not SVG,
          so it keeps a readable size when the dial is small. */}
      {Array.from({ length: HOURS }, (_, i) => {
        const step = i + 1;
        const p = polar(LABEL_R, step * (360 / HOURS));
        const reached = hours >= step;
        const next = !finished && step === current + 1;
        return (
          <span
            key={step}
            className={`absolute -translate-x-1/2 -translate-y-1/2 text-[length:max(0.6875rem,3.3cqw)] leading-none tabular-nums ${
              next ? "font-semibold text-neutral-50" : reached ? "font-medium text-neutral-400" : "font-medium text-neutral-600"
            }`}
            style={{ left: `${(p.x / VB) * 100}%`, top: `${(p.y / VB) * 100}%` }}
            aria-hidden
          >
            {lap * HOURS + step}h
          </span>
        );
      })}
      {children && (
        <div className="absolute inset-[18%] flex flex-col items-center justify-center text-center">
          {children}
        </div>
      )}
    </div>
  );
}
