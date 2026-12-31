/**
 * Choices for the calendar, kept on this device. The calendar script
 * (public/redd-do-calendar/plan.js) reads the same keys, and draws again on
 * CALENDAR_PREFS_EVENT.
 */

export type Clock = "12" | "24";

export const CLOCK_KEY = "redd-plan-clock";
export const EVENT_MINUTES_KEY = "redd-plan-event-minutes";
export const CALENDAR_PREFS_EVENT = "redd-plan-prefs";

export const EVENT_MINUTES_CHOICES: readonly number[] = [15, 20, 25, 30, 45, 50, 60, 90, 120];
const EVENT_MINUTES_DEFAULT = 60;

const ALERT_KEY = "redd-plan-alert";
const ALL_DAY_ALERT_KEY = "redd-plan-alert-all-day";
const ALERT_DEFAULT = 10;

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null; // private mode
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* private mode: the choice is not kept */
  }
  window.dispatchEvent(new Event(CALENDAR_PREFS_EVENT));
}

/** The clock the reader picked; null: none picked, the system's. */
export function pickedClock(): Clock | null {
  const value = read(CLOCK_KEY);
  return value === "12" || value === "24" ? value : null;
}

/** The clock in use: the reader's pick, else the system's. */
export function clockInUse(): Clock {
  const picked = pickedClock();
  if (picked) return picked;
  return new Intl.DateTimeFormat([], { hour: "numeric" }).resolvedOptions().hour12 ? "12" : "24";
}

export function writeClock(clock: Clock): void {
  write(CLOCK_KEY, clock);
}

/** "13:05" as the clock has it: "13:05", or "1:05 pm" ("1:05 PM" in the US). */
export function clockText(hm: string, clock: Clock = clockInUse()): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hm);
  if (!match || clock === "24") return hm;
  return new Date(2000, 0, 1, Number(match[1]), Number(match[2])).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

/** The alerts of a new event, as minutes before its start: one, or none. */
export function readNewEventAlerts(isAllDay: boolean): number[] {
  const value = read(isAllDay ? ALL_DAY_ALERT_KEY : ALERT_KEY);
  if (value === null) return isAllDay ? [] : [ALERT_DEFAULT];
  return /^\d{1,5}$/.test(value) ? [Number(value)] : [];
}

export function writeNewEventAlerts(isAllDay: boolean, alerts: number[]): void {
  write(isAllDay ? ALL_DAY_ALERT_KEY : ALERT_KEY, alerts.length ? String(alerts[0]) : "none");
}

/** How long a new event is. */
export function readEventMinutes(): number {
  const value = Number(read(EVENT_MINUTES_KEY));
  return EVENT_MINUTES_CHOICES.includes(value) ? value : EVENT_MINUTES_DEFAULT;
}

export function writeEventMinutes(minutes: number): void {
  write(EVENT_MINUTES_KEY, String(minutes));
}
