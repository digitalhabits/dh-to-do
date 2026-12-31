/**
 * A stamp from the database, as ISO text. SQLite's datetime('now') gives
 * "YYYY-MM-DD HH:MM:SS" in UTC with no zone, and Date reads that as local
 * time: a task done at 12:55 in Copenhagen showed 11:55.
 */
export function isoStamp(value: unknown): string {
  const text =
    typeof value === "string" && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)
      ? `${value.replace(" ", "T")}Z`
      : value;
  return new Date(text as string).toISOString();
}
