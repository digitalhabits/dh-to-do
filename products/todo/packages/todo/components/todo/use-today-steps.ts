"use client";

import * as React from "react";

import { tasksInScope, type PeopleScope } from "@/lib/todo/people-scope";
import { stepsDueToday, todayStepCards } from "@/lib/todo/step-due";
import { todayDueOn } from "@/lib/todo/task-draft";
import { boardColumnOf, type TodoTask } from "@/lib/todo/types";

/**
 * The steps due today or before whose parent is on this tab but not in
 * Today, as cards of the Today column (see stepsDueToday, todayStepCards):
 * the board draws and drags them with Today's tasks, and the Today session
 * works through them in that order. None while searching, where the board
 * shows what the words find.
 */
export function useTodaySteps({
  isSearching,
  boardTasks,
  tasks,
  openTasks,
  somedayEnabled,
  scope,
  mePersonIds,
  assigneeFilterIds,
  makerKeys,
}: {
  isSearching: boolean;
  /** The open tasks the board shows, after the person filter. */
  boardTasks: TodoTask[];
  tasks: TodoTask[];
  /** The open tasks on this tab, before the person filter. */
  openTasks: TodoTask[];
  somedayEnabled: boolean;
  scope: PeopleScope;
  mePersonIds: string[];
  assigneeFilterIds: string[];
  makerKeys: string[];
}): TodoTask[] {
  // Read on every draw, so the list moves on at midnight.
  const today = todayDueOn();
  return React.useMemo(() => {
    if (isSearching) return [];
    const shown = new Set(boardTasks.map((task) => task.id));
    const steps = stepsDueToday(tasks, {
      today,
      parentsInView: new Map(openTasks.map((task) => [task.id, task])),
      parentInToday: (parent) => boardColumnOf(parent, somedayEnabled) === "today",
      parentShown: (parent) => shown.has(parent.id),
      stepShown: (step) =>
        tasksInScope([step], scope, mePersonIds, assigneeFilterIds, makerKeys).length > 0,
    });
    // Every list's Today, not this tab's: a step's place is the same on each.
    const todayTasks = tasks.filter(
      (task) => !task.parentTaskId && !task.completed && boardColumnOf(task, somedayEnabled) === "today"
    );
    return todayStepCards(steps, todayTasks);
  }, [isSearching, boardTasks, tasks, today, openTasks, somedayEnabled, scope, mePersonIds, assigneeFilterIds, makerKeys]);
}
