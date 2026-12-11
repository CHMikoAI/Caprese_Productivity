"use client";

import { useEffect, useRef, useState } from "react";

/** `list` plus `value` when it is not one of the presets, in order. */
export function withValue(list: number[], value: number): number[] {
  return list.includes(value) ? list : [...list, value].sort((a, b) => a - b);
}

/** Every `step` minutes of the day, in minutes since midnight. */
function slots(step: number): number[] {
  return Array.from({ length: Math.ceil(1440 / step) }, (_, i) => i * step);
}

export function timeLabel(min: number) {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

/**
 * One list of times — every half hour on the 24-hour clock (or `every` so many
 * minutes). Under a finger it is the system's own menu; under a mouse it is a
 * list drawn to match the rest of the dialog. A time that sits between two
 * slots (dragged to 09:10, say) keeps its real time on the list.
 */
export default function TimeSelect({
  value,
  onChange,
  label,
  invalid = false,
  every = 30,
}: {
  value: number;
  onChange: (min: number) => void;
  label: string;
  invalid?: boolean;
  /** Minutes between two times on the list. */
  every?: number;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const current = ((value % 1440) + 1440) % 1440;
  const options = withValue(slots(every), current);

  // Close on a press anywhere else.
  useEffect(() => {
    if (!open) return;
    function onDown(e: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  // Open on the current time, with the list itself in view.
  useEffect(() => {
    if (!open) return;
    const list = listRef.current;
    const selected = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (list && selected) {
      list.scrollTop = selected.offsetTop - (list.clientHeight - selected.offsetHeight) / 2;
    }
    list?.scrollIntoView({ block: "nearest" });
  }, [open]);

  function step(delta: number) {
    const index = options.indexOf(current);
    const next = options[Math.min(options.length - 1, Math.max(0, index + delta))];
    if (next !== current) onChange(next);
  }

  // The arrow keys move the time while the list is open — keep it in sight.
  useEffect(() => {
    if (!open) return;
    listRef.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [open, current]);

  return (
    <span ref={rootRef} className="relative inline-flex">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${timeLabel(current)}`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            step(e.key === "ArrowDown" ? 1 : -1);
          } else if (e.key === "Escape" && open) {
            // Close the list only — not the dialog it sits in.
            e.stopPropagation();
            setOpen(false);
          } else if (e.key === "Tab") {
            setOpen(false);
          }
        }}
        className={`time-pill ${invalid ? "text-accent-bright" : ""} ${
          open ? "bg-neutral-600" : ""
        }`}
      >
        {timeLabel(current)}
      </button>

      {/* Under a finger: the system menu, laid invisibly over the pill. */}
      <select
        aria-label={label}
        value={current}
        onChange={(e) => onChange(Number(e.target.value))}
        className="absolute inset-0 hidden h-full w-full cursor-pointer opacity-0 [@media(pointer:coarse)]:block"
      >
        {options.map((min) => (
          <option key={min} value={min}>
            {timeLabel(min)}
          </option>
        ))}
      </select>

      {open && (
        <div
          ref={listRef}
          role="listbox"
          aria-label={label}
          className="time-list absolute right-0 top-full z-[60] mt-1.5 max-h-64 w-28 scroll-mb-3 overflow-y-auto overscroll-contain rounded-2xl bg-neutral-800 p-1.5 shadow-2xl ring-1 ring-white/15"
        >
          {options.map((min) => {
            const selected = min === current;
            return (
              <button
                key={min}
                type="button"
                role="option"
                aria-selected={selected}
                tabIndex={-1}
                onClick={() => {
                  onChange(min);
                  setOpen(false);
                }}
                className={`flex h-9 w-full items-center justify-center rounded-lg text-sm tabular-nums transition-colors ${
                  selected
                    ? "bg-accent font-semibold text-white"
                    : "text-neutral-200 hover:bg-neutral-700"
                }`}
              >
                {timeLabel(min)}
              </button>
            );
          })}
        </div>
      )}
    </span>
  );
}
