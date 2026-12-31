/**
 * The time a search of the calendars covers, in two questions to Google:
 * what is coming, and what was earlier. Google gives events in the order of
 * time only, so one question for all years could stop before today.
 * A series with no end has events for ever, so the future has an end.
 */

const YEARS_BACK = 20;
const YEARS_AHEAD = 2;

export type SearchWindow = { timeMin: string; timeMax: string };

export function searchWindows(now = new Date()): SearchWindow[] {
  const year = (by: number) => new Date(now.getFullYear() + by, now.getMonth(), now.getDate()).toISOString();
  return [
    { timeMin: now.toISOString(), timeMax: year(YEARS_AHEAD) },
    { timeMin: year(-YEARS_BACK), timeMax: now.toISOString() },
  ];
}

/** The answers to both questions as one list: an event under way is in both. */
export function oneOfEach<T extends { uid: string }>(answers: T[][]): T[] {
  return [...new Map(answers.flat().map((event) => [event.uid, event])).values()];
}
