/**
 * The first day of the week in the calendar: 1 Monday (the default), 0 Sunday
 * or 6 Saturday. The calendar script (public/redd-do-calendar/plan.js) reads
 * the same key, and draws again on WEEK_START_EVENT.
 */
export type WeekStart = 0 | 1 | 6;

export const WEEK_START_KEY = "redd-plan-week-start";
export const WEEK_START_EVENT = "redd-plan-week-start";
export const WEEK_START_CHOICES: readonly WeekStart[] = [1, 0, 6];

export function readWeekStart(): WeekStart {
  try {
    const value = window.localStorage.getItem(WEEK_START_KEY);
    if (value === "0") return 0;
    if (value === "6") return 6;
  } catch {
    /* private mode */
  }
  return 1;
}

export function writeWeekStart(day: WeekStart): void {
  try {
    window.localStorage.setItem(WEEK_START_KEY, String(day));
  } catch {
    /* private mode */
  }
  window.dispatchEvent(new Event(WEEK_START_EVENT));
}
