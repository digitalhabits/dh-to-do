/**
 * The hours a to-do gets from the calendar's create box.
 *
 * The box always has a time in its Event form: with no hour clicked, it
 * is a suggestion (the next full hour, or 09:00). A to-do must not get that
 * suggestion. It gets hours only when the reader clicked in the hours, or
 * changed the time in the Event form. Otherwise it has a date and no time.
 */
export function hoursForCalendarTodo(input: {
  /** The hour that was clicked, or null for a place with no hours. */
  clickedStartMinutes: number | null;
  /** The box opened as an all-day event. */
  openedAllDay: boolean;
  isAllDay: boolean;
  /** The times the form started with, and those it has now. */
  initial: { startMinutes: number | null; endMinutes: number | null };
  current: { startMinutes: number | null; endMinutes: number | null };
}): { startMinutes: number | null; endMinutes: number | null } {
  const { initial, current } = input;
  const chosen =
    input.clickedStartMinutes != null ||
    input.openedAllDay ||
    current.startMinutes !== initial.startMinutes ||
    current.endMinutes !== initial.endMinutes;
  if (input.isAllDay || !chosen) return { startMinutes: null, endMinutes: null };
  return { ...current };
}
