/**
 * Whether an event blocks the reader's time, and who can see what it is.
 *
 * Google's words: `transparency` "transparent" is free, "opaque" (or left
 * out) is busy. `visibility` "private" and "confidential" are the same.
 * packages/shared/lib/plan/calendar-board.ts reads them the same way for the
 * Planner's server; tests/calendar-busy.test.mts keeps the two equal.
 */

export type BusyAndPrivate = { isFree?: boolean; isPrivate?: boolean };

export function busyAndPrivate(item: { transparency?: string; visibility?: string }): BusyAndPrivate {
  return {
    ...(item.transparency === "transparent" ? { isFree: true } : null),
    ...(item.visibility === "private" || item.visibility === "confidential" ? { isPrivate: true } : null),
  };
}

/** For Google. What is left out of the change stays as Google has it. */
export function busyBody(change: BusyAndPrivate): { transparency?: string; visibility?: string } {
  return {
    ...(change.isFree === undefined ? null : { transparency: change.isFree ? "transparent" : "opaque" }),
    ...(change.isPrivate === undefined ? null : { visibility: change.isPrivate ? "private" : "default" }),
  };
}
