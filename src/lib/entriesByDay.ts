import { toDateKey } from "@/lib/dates";
import type { Entry } from "@/lib/types";

/**
 * Dated entries grouped by the local days they cover (yyyy-mm-dd → entries,
 * in start order). A multi-day entry is listed on every day it touches; an end
 * at midnight belongs to the day before.
 */
export function groupEntriesByDay(entries: Entry[]): Map<string, Entry[]> {
  const map = new Map<string, Entry[]>();
  const add = (key: string, entry: Entry) => {
    const list = map.get(key);
    if (list) list.push(entry);
    else map.set(key, [entry]);
  };
  for (const entry of entries) {
    if (!entry.start_at) continue;
    const start = new Date(entry.start_at);
    const end = entry.end_at ? new Date(entry.end_at) : start;
    const endInclusive = new Date(Math.max(end.getTime() - 1, start.getTime()));
    const lastKey = toDateKey(endInclusive);
    let cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    for (let guard = 0; guard < 400; guard++) {
      const key = toDateKey(cursor);
      add(key, entry);
      if (key === lastKey) break;
      cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1);
    }
  }
  for (const list of map.values()) {
    list.sort((a, b) => ((a.start_at ?? "") < (b.start_at ?? "") ? -1 : 1));
  }
  return map;
}
