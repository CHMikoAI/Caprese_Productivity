import Link from "next/link";
import { Archive, ChevronLeft } from "lucide-react";
import {
  addDays,
  fromDateKey,
  isoWeek,
  startOfWeek,
  toDateKey,
  weekRangeLabel,
  WEEKDAYS_SHORT,
} from "@/lib/dates";
import { PILLAR_META } from "@/lib/pillarIcons";
import { PILLARS, type JournalEntry, type Pillar } from "@/lib/types";

/**
 * The Journal, archived: every sentence that was written, week by week,
 * read-only. Focus took its place in the tab bar; nothing here can be added or
 * changed. (`JournalView` is the live version; it comes back by flipping
 * `JOURNAL_ARCHIVED` in `lib/features.ts`.)
 *
 * A Server Component on purpose: entry dates are plain dates, so nothing
 * depends on the viewer's time zone and the page ships no JavaScript of its own.
 */
export default function JournalArchive({ entries }: { entries: JournalEntry[] }) {
  const sorted = [...entries].sort((a, b) => (a.entry_date < b.entry_date ? 1 : -1));

  const weeks: { key: string; start: Date; entries: JournalEntry[] }[] = [];
  for (const entry of sorted) {
    const start = startOfWeek(fromDateKey(entry.entry_date));
    const key = toDateKey(start);
    const last = weeks[weeks.length - 1];
    if (last?.key === key) last.entries.push(entry);
    else weeks.push({ key, start, entries: [entry] });
  }

  const byPillar: Record<Pillar, number> = { freedom: 0, health: 0, relationship: 0 };
  for (const entry of entries) byPillar[entry.pillar] += 1;
  const days = new Set(entries.map((e) => e.entry_date)).size;
  const share = (n: number) =>
    entries.length > 0 ? `${Math.round((n / entries.length) * 100)}% of all` : "—";

  const stats: { label: string; value: string; sub: string; pillar?: Pillar }[] = [
    {
      label: "Entries",
      value: String(entries.length),
      sub: `on ${days} ${days === 1 ? "day" : "days"}`,
    },
    ...PILLARS.map((p) => ({
      label: PILLAR_META[p].label,
      value: String(byPillar[p]),
      sub: share(byPillar[p]),
      pillar: p,
    })),
  ];

  return (
    <div className="mx-auto w-full max-w-4xl flex-1 px-4 pt-5 pb-page sm:px-6 sm:pt-6">
      <Link
        href="/planner"
        className="-ml-1.5 inline-flex items-center gap-0.5 rounded-lg py-1 pr-2 text-sm font-medium text-accent-bright transition-opacity active:opacity-50"
      >
        <ChevronLeft className="h-4 w-4" />
        Planner
      </Link>

      <div className="mt-1 flex flex-wrap items-center gap-2.5">
        <h1 className="title-lg">Journal</h1>
        <span className="flex items-center gap-1.5 rounded-full bg-neutral-800 px-2.5 py-1 text-xs font-medium text-neutral-300">
          <Archive className="h-3.5 w-3.5" />
          Archived
        </span>
      </div>
      <p className="mt-2 max-w-prose text-sm leading-relaxed text-neutral-500">
        The journal is archived for now — Focus took its place. Everything you
        wrote is kept here to look back on; nothing can be added or changed.
      </p>

      {entries.length === 0 ? (
        <p className="card mt-6 px-4 py-10 text-center text-sm text-neutral-500">
          No entries were written.
        </p>
      ) : (
        <>
          <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {stats.map((stat) => {
              const Icon = stat.pillar ? PILLAR_META[stat.pillar].icon : null;
              return (
                <div key={stat.label} className="card p-4">
                  <div className="section-label flex items-center gap-1.5">
                    {Icon && <Icon className="h-3.5 w-3.5" />}
                    {stat.label}
                  </div>
                  <p className="mt-1.5 text-xl font-semibold tabular-nums text-neutral-50">
                    {stat.value}
                  </p>
                  <p className="mt-0.5 text-xs text-neutral-500">{stat.sub}</p>
                </div>
              );
            })}
          </div>

          <div className="mt-7 flex flex-col gap-6">
            {weeks.map((week) => (
              <section key={week.key}>
                <h2 className="section-label flex items-baseline gap-2 px-1">
                  {/* The Thursday of a week decides its ISO week number. */}
                  <span className="text-neutral-300">
                    KW {isoWeek(addDays(week.start, 3))}
                  </span>
                  <span>{weekRangeLabel(week.start)}</span>
                  <span className="ml-auto tabular-nums">
                    {week.entries.length}{" "}
                    {week.entries.length === 1 ? "entry" : "entries"}
                  </span>
                </h2>
                <ul className="card mt-1.5 list-group overflow-hidden">
                  {week.entries.map((entry) => (
                    <EntryRow key={entry.id} entry={entry} />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function EntryRow({ entry }: { entry: JournalEntry }) {
  const date = fromDateKey(entry.entry_date);
  const { icon: Icon, label } = PILLAR_META[entry.pillar];
  const day = `${WEEKDAYS_SHORT[(date.getDay() + 6) % 7]} ${date.getDate()}`;
  return (
    // On a phone the sentence gets the full width, under its day; from sm on
    // the day sits beside it — as in the live journal.
    <li className="flex flex-col gap-1 px-3.5 py-3 sm:flex-row sm:gap-3">
      <span
        title={label}
        className="flex w-16 shrink-0 items-center gap-1.5 text-xs text-neutral-500 sm:pt-0.5"
      >
        <Icon className="h-3.5 w-3.5 shrink-0" aria-label={label} />
        {day}
      </span>
      <p className="min-w-0 flex-1 whitespace-pre-line text-sm leading-relaxed text-neutral-100">
        {entry.content}
      </p>
    </li>
  );
}
