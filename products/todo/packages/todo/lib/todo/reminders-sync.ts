/**
 * Apple Reminders sync for a linked list. Unlike Basecamp (server-side),
 * EventKit lives on the user's Mac, so this runs in the client: the desktop
 * shell bridges to EventKit and the shared board is updated through the
 * normal to-do API. Local actions push immediately (see TodoPage). A sync
 * settles what is left, field by field, against the state both sides last
 * agreed on (see reminders-base.ts): the side that changed wins, and
 * Reminders wins when both did, or when there is no record. Unknown
 * reminders are pulled in, vanished ones removed, and never-pushed local
 * tasks are created in Reminders.
 */
import {
  createRemindersTask,
  fetchRemindersTasks,
  updateRemindersDue,
  updateRemindersStatus,
  updateRemindersTitle,
} from "@/lib/todo/native-bridge";
import { settle, type Settled } from "./github-merge";
import { readRemindersBase, saveRemindersBase, type ReminderBase } from "./reminders-base";

import type { TodoList, TodoTask } from "./types";

/** The board's api: `(path, method, body)`, answering with the parsed JSON. */
export type RemindersSyncApi = (
  path: string,
  method: string,
  body?: unknown
) => Promise<Record<string, unknown>>;

/**
 * The api when the host gives none: a request to the server.
 *
 * Right for the planner, and only there. The desktop app has no server: its
 * board is a SQLite file, and the page's own api writes to it. This module
 * once always used the request below. In the desktop app every write then
 * went to a page that does not exist, so a list from Reminders came in with
 * its name and none of its tasks. The page now passes its api in `options`.
 */
async function serverApi(
  path: string,
  method: string,
  body?: unknown
): Promise<Record<string, unknown>> {
  const res = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error((json.error as string) || `Request failed (${res.status})`);
  }
  return json;
}

/** Run async work over items with a fixed concurrency limit. */
async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (!items.length) return [];
  const results = new Array<R>(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index], index);
    }
  }
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    () => worker()
  );
  await Promise.all(workers);
  return results;
}

export type RemindersSyncProgress = {
  phase: "reading" | "importing" | "updating" | "pushing" | "removing";
  done: number;
  total: number;
};

/** More removals than this in one sync: ask the person first. */
export const REMINDERS_REMOVE_LIMIT = 5;

export type RemindersSyncOptions = {
  /** The person said yes to removing the tasks that Reminders no longer has. */
  confirmRemovals?: boolean;
  /** How to write to the board. The page passes its own. See `serverApi`. */
  api?: RemindersSyncApi;
  onProgress?: (progress: RemindersSyncProgress) => void;
  /** Called as soon as each pulled task is saved (for live UI). */
  onTaskPulled?: (task: TodoTask) => void;
  /**
   * The whole board. A reminder that is not in this list can be in another
   * list that is linked too, and then its task goes there. Without the board
   * the sync cannot know, and takes the reminder for deleted.
   */
  board?: { lists: TodoList[]; tasks: TodoTask[] };
  /** Parallel API creates when importing many reminders. */
  pullConcurrency?: number;
};

/**
 * Reminders that the board is moving to another list now. For that moment
 * the board and Reminders do not agree, and a sync must not settle it.
 */
export const remindersOnTheMove = new Set<string>();

/** The other lists of the board that are linked to Reminders. */
function otherLinkedLists(list: TodoList, board: RemindersSyncOptions["board"]): TodoList[] {
  return (board?.lists ?? []).filter(
    (l) => l.id !== list.id && l.remindersListId && l.remindersListId !== list.remindersListId
  );
}

/** Where each of these reminders is now, by reminder id: a list of the board. */
async function findInOtherLists(tasks: TodoTask[], others: TodoList[]): Promise<Map<string, string>> {
  const wanted = new Set(tasks.map((task) => task.remindersId));
  const found = new Map<string, string>();
  for (const other of others) {
    if (found.size >= wanted.size) break;
    // An error here stops the sync, before it removes anything.
    for (const reminder of await fetchRemindersTasks(other.remindersListId as string)) {
      if (wanted.has(reminder.id)) found.set(reminder.id, other.id);
    }
  }
  return found;
}

export async function syncRemindersList(
  list: TodoList,
  tasks: TodoTask[],
  options: RemindersSyncOptions = {}
): Promise<{
  pulled: number;
  pushed: number;
  removed: number;
  updated: number;
  /**
   * Set when Reminders no longer has many of the list's tasks: nothing was
   * written. Run it again with `confirmRemovals` to remove them.
   */
  needsConfirm?: { count: number; titles: string[] };
}> {
  if (!list.remindersListId) {
    throw new Error("List is not linked to Apple Reminders");
  }
  const api = options.api ?? serverApi;

  // Read with the tasks, before Reminders answers: a change pushed in
  // between must not make these older tasks look like the newer side.
  const base = readRemindersBase(list.remindersListId);
  options.onProgress?.({ phase: "reading", done: 0, total: 0 });
  const remote = await fetchRemindersTasks(list.remindersListId);
  const remoteById = new Map(remote.map((r) => [r.id, r]));
  const counts = { pulled: 0, pushed: 0, removed: 0, updated: 0 };
  const seen = new Set<string>();

  const toUpdate: { task: TodoTask; reminder: (typeof remote)[number] }[] = [];
  const missing: TodoTask[] = [];
  const toPush: TodoTask[] = [];

  for (const task of tasks) {
    if (task.remindersId && remindersOnTheMove.has(task.remindersId)) continue;
    if (task.remindersId && remoteById.has(task.remindersId)) {
      seen.add(task.remindersId);
      const reminder = remoteById.get(task.remindersId)!;
      if (
        reminder.completed !== task.completed ||
        reminder.name !== task.text ||
        (reminder.dueOn ?? null) !== task.dueOn
      ) {
        toUpdate.push({ task, reminder });
      }
    } else if (task.remindersId) {
      missing.push(task);
    } else {
      toPush.push(task);
    }
  }

  /*
    A task and its reminder are in two linked lists: one of them was moved
    where the other side did not hear of it, in the Reminders app, or on a
    computer without it. Reminders decides, as for the words and the day. The
    task goes to the list of its reminder, whole. It was deleted from the one
    list and made again in the other, without its notes and its steps.
  */
  const others = otherLinkedLists(list, options.board);
  const elsewhere = missing.length ? await findInOtherLists(missing, others) : new Map<string, string>();
  const toRemove = missing.filter((task) => !elsewhere.has(task.remindersId as string));
  if (toRemove.length > REMINDERS_REMOVE_LIMIT && !options.confirmRemovals) {
    return {
      ...counts,
      needsConfirm: {
        count: toRemove.length,
        titles: toRemove.slice(0, REMINDERS_REMOVE_LIMIT).map((task) => task.text),
      },
    };
  }
  const otherIds = new Set(others.map((l) => l.id));
  const toMove = missing.flatMap((task) => {
    const listId = elsewhere.get(task.remindersId as string);
    return listId ? [{ id: task.id, listId }] : [];
  });
  const toPull: typeof remote = [];
  for (const reminder of remote) {
    if (seen.has(reminder.id) || remindersOnTheMove.has(reminder.id)) continue;
    const task = options.board?.tasks.find(
      (one) => one.remindersId === reminder.id && !one.parentTaskId && otherIds.has(one.listId ?? "")
    );
    if (task) toMove.push({ id: task.id, listId: list.id });
    else toPull.push(reminder);
  }
  for (const move of toMove) {
    await api("/api/todo/tasks", "PATCH", move);
    counts.updated += 1;
  }

  const agreed = new Map<string, ReminderBase>(
    remote.map((r) => [r.id, { name: r.name, completed: r.completed, dueOn: r.dueOn ?? "" }])
  );
  // Not compared in this sync: the old record stays, if there is one.
  for (const id of remindersOnTheMove) {
    const before = base.get(id);
    if (before && agreed.has(id)) agreed.set(id, before);
    else agreed.delete(id);
  }
  let refused: unknown = null;
  if (toUpdate.length) {
    options.onProgress?.({
      phase: "updating",
      done: 0,
      total: toUpdate.length,
    });
    let done = 0;
    const toSend: {
      reminder: (typeof remote)[number];
      name: Settled<string>;
      completed: Settled<boolean>;
      dueOn: Settled<string>;
    }[] = [];
    await mapPool(toUpdate, 6, async ({ task, reminder }) => {
      const before = base.get(reminder.id);
      const name = settle(task.text, reminder.name, before?.name ?? null, false);
      const completed = settle(task.completed, reminder.completed, before?.completed ?? null, false);
      const dueOn = settle(task.dueOn ?? "", reminder.dueOn ?? "", before?.dueOn ?? null, false);
      if (name.pull || completed.pull || dueOn.pull) {
        await api("/api/todo/tasks", "PATCH", {
          id: task.id,
          ...(name.pull ? { text: name.value } : {}),
          ...(completed.pull ? { completed: completed.value } : {}),
          ...(dueOn.pull ? { dueOn: dueOn.value || null } : {}),
        });
        counts.updated += 1;
      }
      if (name.push || completed.push || dueOn.push) toSend.push({ reminder, name, completed, dueOn });
      done += 1;
      options.onProgress?.({
        phase: "updating",
        done,
        total: toUpdate.length,
      });
    });
    // EventKit writes stay serial. One that Reminders refuses keeps its old
    // record, so the next sync tries it again; the rest of the sync goes on.
    for (const { reminder, name, completed, dueOn } of toSend) {
      try {
        if (name.push) await updateRemindersTitle(reminder.id, name.value);
        if (completed.push) await updateRemindersStatus(reminder.id, completed.value);
        if (dueOn.push) await updateRemindersDue(reminder.id, dueOn.value || null);
        agreed.set(reminder.id, { name: name.value, completed: completed.value, dueOn: dueOn.value });
        counts.pushed += 1;
      } catch (err) {
        refused ??= err;
      }
    }
  }

  if (toRemove.length) {
    options.onProgress?.({
      phase: "removing",
      done: 0,
      total: toRemove.length,
    });
    let done = 0;
    await mapPool(toRemove, 6, async (task) => {
      await api(`/api/todo/tasks?id=${encodeURIComponent(task.id)}`, "DELETE");
      counts.removed += 1;
      done += 1;
      options.onProgress?.({
        phase: "removing",
        done,
        total: toRemove.length,
      });
    });
  }

  if (toPush.length) {
    options.onProgress?.({
      phase: "pushing",
      done: 0,
      total: toPush.length,
    });
    let done = 0;
    // EventKit writes stay serial — Apple’s store is picky about parallel creates.
    for (const task of toPush) {
      const created = await createRemindersTask(
        list.remindersListId,
        task.text,
        task.dueOn
      );
      if (created.id) {
        if (task.completed) {
          await updateRemindersStatus(created.id, true);
        }
        await api("/api/todo/tasks", "PATCH", {
          id: task.id,
          remindersId: created.id,
        });
        agreed.set(created.id, { name: task.text, completed: task.completed, dueOn: task.dueOn ?? "" });
      }
      counts.pushed += 1;
      done += 1;
      options.onProgress?.({
        phase: "pushing",
        done,
        total: toPush.length,
      });
    }
  }

  if (toPull.length) {
    options.onProgress?.({
      phase: "importing",
      done: 0,
      total: toPull.length,
    });
    let done = 0;
    const concurrency = options.pullConcurrency ?? 8;
    await mapPool(toPull, concurrency, async (reminder) => {
      const json = await api("/api/todo/tasks", "POST", {
        listId: list.id,
        text: reminder.name,
        remindersId: reminder.id,
        dueOn: reminder.dueOn ?? null,
        ...(reminder.completed ? { completed: true } : {}),
      });
      const task = json.task as TodoTask;
      counts.pulled += 1;
      done += 1;
      options.onTaskPulled?.(task);
      options.onProgress?.({
        phase: "importing",
        done,
        total: toPull.length,
      });
    });
  }

  saveRemindersBase(list.remindersListId, agreed);
  if (refused) throw refused;
  return counts;
}
