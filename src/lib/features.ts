/**
 * The Partner track ("find a life partner", weekly goals) is archived: it is off
 * the navigation and the keyboard shortcuts, its goals and debriefs stay in the
 * database, and `/partner` shows them read-only (linked from the Planner's
 * archive). Nothing was deleted — set this to `false` to bring the tab back
 * exactly as it was.
 */
export const PARTNER_ARCHIVED = true;

/**
 * The Journal is archived the same way: Focus took over its tab. Its entries
 * stay in the database (and on the calendar days they belong to), `/journal`
 * shows them read-only and the Planner's archive links there. Journal picks are
 * off with it. Set this to `false` to bring the tab back as it was.
 */
export const JOURNAL_ARCHIVED = true;
