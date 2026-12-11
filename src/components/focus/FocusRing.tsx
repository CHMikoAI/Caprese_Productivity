import { FOCUS_GOAL_HOURS, FOCUS_MAX_HOURS } from "@/lib/focus";

/**
 * The colour of each lap: the weekly goal in the accent, then a step lighter
 * for every lap after it — one hue, so the ring reads as one measure that keeps
 * going. Validated as an ordinal ramp on the card surface (#1c1c1e).
 */
export const LAP_COLORS = ["#e63946", "#ff7378", "#ffaeb0"] as const;

/** One lap of the ring is the weekly goal: 5 h, then 10 h, then 15 h. */
const LAP_SECONDS = FOCUS_GOAL_HOURS * 3600;
const LAPS = FOCUS_MAX_HOURS / FOCUS_GOAL_HOURS;

/** How far the week is: laps completed (0–3) and the share of the current one. */
export function lapState(seconds: number): { done: number; share: number } {
  const done = Math.min(LAPS, Math.floor(Math.max(0, seconds) / LAP_SECONDS));
  const share = done >= LAPS ? 1 : (seconds - done * LAP_SECONDS) / LAP_SECONDS;
  return { done, share };
}

/**
 * The week's focus as a ring, the way Apple's activity rings do it: the first
 * lap fills up to the goal, and past it the ring keeps going — the next lap
 * runs over the finished one in a lighter shade, its tip lifted by a shadow so
 * the overlap shows. Three laps are the 15 hours that pay picks; after that the
 * ring stays full.
 */
export default function FocusRing({
  seconds,
  size,
  stroke,
  label,
  fluid = false,
  track = "tint",
  className = "",
  children,
}: {
  seconds: number;
  /** Size in px — the drawing size when `fluid`, where the box sets the size. */
  size: number;
  stroke: number;
  label: string;
  /** Fill the width of its box (a square) instead of a fixed size. */
  fluid?: boolean;
  /** The empty ring: the lap's colour, faint — or the plain grey of the
   * week plan's other rings, when it sits next to them. */
  track?: "tint" | "neutral";
  className?: string;
  /** What sits in the middle of the ring. */
  children?: React.ReactNode;
}) {
  const { done, share } = lapState(seconds);
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const center = size / 2;
  const finished = done >= LAPS;
  const arcColor = LAP_COLORS[Math.min(done, LAPS - 1)];
  // The tip's shadow scales with the ring, so the small one stays crisp.
  const shadow = Math.max(1, stroke * 0.18);

  return (
    <div
      className={`relative shrink-0 ${fluid ? "aspect-square w-full" : ""} ${className}`}
      style={fluid ? undefined : { width: size, height: size }}
    >
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="absolute inset-0 h-full w-full -rotate-90"
        role="img"
        aria-label={label}
      >
        {/* The track: the current lap's own colour, faint. */}
        <circle
          cx={center}
          cy={center}
          r={r}
          fill="none"
          strokeWidth={stroke}
          {...(track === "tint"
            ? { stroke: arcColor, strokeOpacity: 0.2 }
            : { className: "stroke-neutral-800" })}
        />
        {/* The lap that is complete underneath the one that is filling. */}
        {done > 0 && (
          <circle
            cx={center}
            cy={center}
            r={r}
            fill="none"
            strokeWidth={stroke}
            stroke={LAP_COLORS[Math.min(done, LAPS) - 1]}
          />
        )}
        {!finished && share > 0 && (
          <circle
            // A new lap starts from the top instead of winding back.
            key={done}
            cx={center}
            cy={center}
            r={r}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            stroke={arcColor}
            strokeDasharray={c}
            strokeDashoffset={c * (1 - Math.min(1, share))}
            style={{
              transition: "stroke-dashoffset 0.6s cubic-bezier(0.32, 0.72, 0, 1)",
              filter:
                done > 0
                  ? `drop-shadow(0 0 ${shadow}px rgba(0, 0, 0, 0.65))`
                  : undefined,
            }}
          />
        )}
      </svg>
      {children && (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          {children}
        </div>
      )}
    </div>
  );
}
