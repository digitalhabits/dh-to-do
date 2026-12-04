import type { TaskWrite } from "./board-drop";

/**
 * The day a task's steps ask for first (design "19b"): the earliest due
 * date among its open steps, when that comes before the task's own day
 * (or the task has none). Otherwise null: the task's day says it already.
 */
export function earliestStepDue(
  steps: readonly { completed: boolean; dueOn?: string | null }[],
  taskDueOn: string | null
): string | null {
  let first: string | null = null;
  for (const step of steps) {
    if (step.completed || !step.dueOn) continue;
    if (first === null || step.dueOn < first) first = step.dueOn;
  }
  if (first === null) return null;
  return taskDueOn === null || first < taskDueOn ? first : null;
}

type StepLike = {
  id: string;
  parentTaskId?: string | null;
  completed: boolean;
  dueOn?: string | null;
  assigneeIds: string[];
  position: number;
};

/**
 * The steps the board's Today column shows as cards of their own: open,
 * due today or before, of a parent on this tab that is not in Today
 * itself (there the parent says it already). A step with people on it is
 * shown by the person filter as a task is; one with nobody, as its parent.
 * Earliest day first, then in the parent's order.
 */
export function stepsDueToday<T extends StepLike>(
  tasks: readonly T[],
  {
    today,
    parentsInView,
    parentInToday,
    parentShown,
    stepShown,
  }: {
    /** "YYYY-MM-DD". */
    today: string;
    /** The open tasks on this tab, by id, before the person filter. */
    parentsInView: ReadonlyMap<string, T>;
    parentInToday: (parent: T) => boolean;
    /** Whether the person filter shows the parent. */
    parentShown: (parent: T) => boolean;
    /** Whether the person filter shows a step that has people on it. */
    stepShown: (step: T) => boolean;
  }
): T[] {
  const due = tasks.filter((step) => {
    if (!step.parentTaskId || step.completed || !step.dueOn || step.dueOn > today) return false;
    const parent = parentsInView.get(step.parentTaskId);
    if (!parent || parentInToday(parent)) return false;
    return step.assigneeIds.length ? stepShown(step) : parentShown(parent);
  });
  return due.sort(
    (a, b) =>
      (a.dueOn! < b.dueOn! ? -1 : a.dueOn! > b.dueOn! ? 1 : 0) ||
      (parentsInView.get(a.parentTaskId!)!.position - parentsInView.get(b.parentTaskId!)!.position) ||
      a.position - b.position
  );
}

type TodayCardLike = StepLike & {
  isToday: boolean;
  isBacklog: boolean;
  isSomeday: boolean;
  todayPosition?: number | null;
};

/**
 * The due steps as cards of the Today column: with Today's flags, and with
 * their place in Today as their `position`, so the column sorts, draws and
 * drags them with its tasks. A step's own `position` is its place under its
 * parent, so the card's comes from `todayPosition`. A step not placed yet
 * goes above everything in Today (`todayTasks`, and the placed steps), in
 * the order stepsDueToday gives.
 *
 * The cards are copies, for the board only: a write for one goes through
 * todayStepWrites, which puts the place back in `todayPosition`.
 */
export function todayStepCards<T extends TodayCardLike>(
  steps: readonly T[],
  todayTasks: readonly { position: number }[]
): T[] {
  const placed = steps.filter((step) => step.todayPosition != null);
  const unplaced = steps.filter((step) => step.todayPosition == null);
  const top = Math.min(
    0,
    ...todayTasks.map((task) => task.position),
    ...placed.map((step) => step.todayPosition as number)
  );
  return steps.map((step) => ({
    ...step,
    isToday: true,
    isBacklog: false,
    isSomeday: false,
    position:
      step.todayPosition != null
        ? step.todayPosition
        : top - (unplaced.length - unplaced.indexOf(step)),
  }));
}

/**
 * The writes of a drop in Today (or of the Today session's order), with
 * the step cards' places put in `todayPosition`, where a step keeps its
 * place in Today. A step card changes nothing else: it cannot leave Today
 * or its list. A step not placed yet gets the place it shows at, so a task
 * put between two of them stays there when the top of Today moves.
 */
export function todayStepWrites(
  writes: readonly TaskWrite[],
  stepCards: readonly { id: string; position: number; todayPosition?: number | null }[]
): TaskWrite[] {
  const cards = new Map(stepCards.map((card) => [card.id, card]));
  const out: TaskWrite[] = [];
  const written = new Set<string>();
  for (const write of writes) {
    const card = cards.get(write.id);
    if (!card) {
      out.push(write);
      continue;
    }
    written.add(write.id);
    if (write.patch.position !== undefined) {
      out.push({ id: write.id, patch: { todayPosition: write.patch.position } });
    } else if (card.todayPosition == null) {
      out.push({ id: write.id, patch: { todayPosition: card.position } });
    }
  }
  for (const card of stepCards) {
    if (!written.has(card.id) && card.todayPosition == null) {
      out.push({ id: card.id, patch: { todayPosition: card.position } });
    }
  }
  return out;
}

/**
 * The Today column with its step cards in it, in Today's order: the order a
 * drag is drawing, while one is, and the places otherwise. The tasks come
 * in that order already; the cards join them at their places. (A manual
 * column keeps the order it is given, so the cards must not just follow.)
 */
export function withTodaySteps<T extends { id: string; position: number }>(
  todayTasks: readonly T[],
  stepCards: readonly T[],
  previewIds: readonly string[] | null
): T[] {
  if (stepCards.length === 0) return [...todayTasks];
  const all = [...todayTasks, ...stepCards];
  if (previewIds) {
    const at = new Map(previewIds.map((id, index) => [id, index]));
    const rank = (task: T) => at.get(task.id) ?? Number.MAX_SAFE_INTEGER;
    return all.map((task, index) => ({ task, index }))
      .sort((a, b) => rank(a.task) - rank(b.task) || a.index - b.index)
      .map(({ task }) => task);
  }
  return all.map((task, index) => ({ task, index }))
    .sort((a, b) => a.task.position - b.task.position || a.index - b.index)
    .map(({ task }) => task);
}
