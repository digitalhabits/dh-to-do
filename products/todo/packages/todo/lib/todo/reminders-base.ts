/**
 * What the board and Reminders last agreed on, for each reminder.
 *
 * Without it a sync cannot know which side changed, and Reminders always
 * won: a change made here that did not get to Reminders was undone. It is
 * kept on this computer, because the Reminders it is about are on this
 * computer too.
 */

export type ReminderBase = { name: string; completed: boolean; dueOn: string };

const KEY = "redd-todo-reminders-base";

type Bases = Record<string, Record<string, ReminderBase>>;

function readAll(): Bases {
  try {
    const found: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return found && typeof found === "object" ? (found as Bases) : {};
  } catch {
    return {};
  }
}

function writeAll(bases: Bases) {
  try {
    localStorage.setItem(KEY, JSON.stringify(bases));
  } catch {
    // No room or no store: Reminders wins, as with no record.
  }
}

/** The record of one Reminders list, by reminder id. */
export function readRemindersBase(remindersListId: string): Map<string, ReminderBase> {
  return new Map(Object.entries(readAll()[remindersListId] ?? {}));
}

/** Put a list's new record in the place of its old one. */
export function saveRemindersBase(remindersListId: string, base: Map<string, ReminderBase>) {
  writeAll({ ...readAll(), [remindersListId]: Object.fromEntries(base) });
}

/** A change made here got to Reminders: both sides hold it now. */
export function noteReminderPushed(reminderId: string, change: Partial<ReminderBase>) {
  const all = readAll();
  for (const list of Object.values(all)) {
    if (!list[reminderId]) continue;
    list[reminderId] = { ...list[reminderId], ...change };
    writeAll(all);
    return;
  }
}
