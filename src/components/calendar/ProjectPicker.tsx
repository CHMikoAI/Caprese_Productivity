"use client";

import { blockPalette } from "@/lib/colorContrast";
import type { Category } from "@/lib/types";

const projectChip =
  "inline-flex shrink-0 items-center rounded-full px-3.5 py-2 text-sm font-medium transition-colors";

/** The project of an entry (or a series) as chips — one of them, or none (""). */
export default function ProjectPicker({
  categories,
  value,
  onChange,
}: {
  categories: Category[];
  value: string;
  onChange: (categoryId: string) => void;
}) {
  if (categories.length === 0) return null;
  return (
    <section className="flex flex-col gap-2.5" aria-label="Project">
      <p className="section-label">Project</p>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Project">
        <button
          type="button"
          onClick={() => onChange("")}
          aria-pressed={value === ""}
          className={`${projectChip} ${
            value === "" ? "bg-neutral-600 text-white" : "bg-neutral-800 text-neutral-400"
          }`}
        >
          None
        </button>
        {categories.map((c) => {
          const selected = value === c.id;
          // The chosen project wears its own colour — the one its blocks have
          // on the calendar.
          const pal = selected ? blockPalette(c.color, 0.9) : null;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => onChange(selected ? "" : c.id)}
              aria-pressed={selected}
              className={`${projectChip} ${selected ? "" : "bg-neutral-800 text-neutral-200"}`}
              style={pal ? { backgroundColor: pal.bg, color: pal.title } : undefined}
            >
              {c.name}
            </button>
          );
        })}
      </div>
    </section>
  );
}
