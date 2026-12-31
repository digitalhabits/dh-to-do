/**
 * The reader's own mark that shows an event in Months view.
 *
 * Google keeps "private" extended properties on each person's copy of an
 * event. The organizer and the other guests never see them, and a guest can
 * set them on an invitation they cannot edit. The older mark, "DH-TO-DO" at
 * the start of the description, still counts, but every guest can read it.
 *
 * packages/shared/lib/plan/calendar-board.ts has the same key and rule for
 * the Planner's server; tests/calendar-months-mark.test.mts keeps them equal.
 */

/** The private property on the reader's copy of the event. */
export const MONTHS_MARK_KEY = "dhMonths";

/** The older mark: "REDD-DO" or "DH-TO-DO" at the start of the description. */
export const BOARD_MARKER = /^(redd-do|dh-to-do)/i;

/** Whether Google's event carries the reader's private mark. */
export function hasMonthsMark(item: {
  extendedProperties?: { private?: Record<string, string | undefined> };
}): boolean {
  return item.extendedProperties?.private?.[MONTHS_MARK_KEY] === "1";
}

/** Whether an event shows in Months view: either mark puts it there. */
export function isMarkedForMonths(event: { description: string; marked?: boolean }): boolean {
  return event.marked === true || BOARD_MARKER.test(event.description.trim());
}

/**
 * The PATCH body that sets or clears the mark and changes nothing else.
 * Null clears the property.
 */
export function monthsMarkBody(marked: boolean): {
  extendedProperties: { private: Record<string, string | null> };
} {
  return { extendedProperties: { private: { [MONTHS_MARK_KEY]: marked ? "1" : null } } };
}
