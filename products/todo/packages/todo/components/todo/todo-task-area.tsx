"use client";

/*
 * The task area: the tasks or the board, the add-task box, the Done pile, the Planner View and the footer.
 *
 * Part of TodoPage's markup, moved out of TodoPage.tsx. Each function takes
 * the page's model (`m`, from useTodoPage) and reads the names it needs
 * from it. The JSX is TodoPage's own, word for word.
 */

import * as React from "react";

import { AddTaskComposer } from "@/components/todo/AddTaskComposer";
import { BoardViewNudge } from "@/components/todo/BoardViewNudge";
import { newTaskAssigneeIds } from "@/components/todo/new-task-people";
import {
  CalendarTodoCreator,
  makeTodoOfCalendarEvent,
  removeTodoMadeEvent,
} from "@/components/todo/todo-calendar-popover";
import { TodoPlannerView } from "@/components/todo/TodoPlannerView";
import { DoneBox, DoneSummary } from "@/components/todo/done-summary";
import { DoneChevron, HeartIcon } from "@/components/todo/task-icons";
import { renderBoardColumn, renderBoardPills } from "@/components/todo/todo-board-view";
import { renderSyncControls } from "@/components/todo/todo-list-chrome";
import { SortControl } from "@/components/todo/sort-control";
import { renderTask } from "@/components/todo/todo-task-card";
import { GrowingCards } from "@/components/todo/growing-cards";
import type { TodoPageModel } from "@/components/todo/use-todo-page";
import { resolveBasecampImage } from "@/lib/todo/basecamp-image";
import { dayOrderWrites } from "@/lib/todo/board-drop";
import { groupDoneTasks } from "@/lib/todo/done-groups";
import { doneTasksShown, searchQueryOf } from "@/lib/todo/search-groups";
import { calendarDayPatch, calendarDuePatch, columnEnd } from "@/lib/todo/task-helpers";
import { type TodoBoardColumn } from "@/lib/todo/types";

export function renderTaskList(m: TodoPageModel) {
  const {
    visibleColumnOrder,
    boardLoadedRef,
    boardHadTask,
    view,
    boardStacked,
    somedayExpanded,
    somedayEnabled,
    tasksContainerRef,
    t,
    isSearching,
    searchGroups,
    openTasks,
    boardTasks,
    showBoard,
    flatListTasks,
    boardPills,
    boardAccordion,
    openStackColumn,
    showTodayRail,
    boardOpenColumns,
  } = m;
  return (
    <div
      className={`tasks-container ${showBoard ? "board-mode" : ""}`}
      ref={tasksContainerRef}
    >
      {/* Behind the Calendar the board is not on screen, and it is
          drawn again at each change of the page: every card of every
          task, for nothing. With some hundred tasks that was half a
          second for each click on the Calendar. So no cards there. */}
      {!boardHadTask && boardLoadedRef.current && !isSearching && !showBoard && view === "lists" ? (
        <div className="list-search-empty">{t("addTaskBelow")}</div>
      ) : null}
      {view === "plan" ? null : isSearching &&
      searchGroups.length === 0 &&
      (!showBoard || boardTasks.length === 0) ? (
        <div className="list-search-empty">{t("listSearchNoMatches")}</div>
      ) : showBoard ? (
        <div
          className={`list-board${
            !somedayEnabled
              ? " someday-off"
              : somedayExpanded
                ? " someday-expanded"
                : " someday-collapsed"
          }`}
        >
          {boardPills ? (
            (() => {
              /* Someday last, as the board reads it. The open one is
                 remembered across sessions with the accordion's, since
                 both answer the same question: which section is this
                 tile showing. */
              const sections: TodoBoardColumn[] = [
                ...visibleColumnOrder,
                ...(somedayEnabled ? (["someday"] as const) : []),
              ];
              const active = sections.includes(openStackColumn)
                ? openStackColumn
                : "today";
              return (
                <>
                  {renderBoardPills(m, sections, active)}
                  {renderBoardColumn(m, active)}
                </>
              );
            })()
          ) : (
            /* One keyed list of columns, the same shape stacked or across,
               so crossing the breakpoint (the divider, a narrower window)
               moves the columns and keeps their cards: two shapes made
               React draw every card again. */
            (() => {
              const cols: [TodoBoardColumn, boolean][] = [];
              if (boardAccordion) {
                // Someday goes last: the maybe-work sits under the real
                // columns. A remembered section that is not on this board
                // any more falls back to Today.
                const sections: TodoBoardColumn[] = [
                  ...visibleColumnOrder,
                  ...(somedayEnabled ? (["someday"] as const) : []),
                ];
                const open = sections.includes(openStackColumn) ? openStackColumn : "today";
                for (const column of sections) cols.push([column, column !== open]);
              } else {
                /* Someday leads a wide board and follows a stacked one.
                   Across, it is the rail on the left, before the work
                   proper. Down, first means at the top — the maybe-work
                   above everything being done today, which is not what
                   a rail on the left says at all. */
                if (somedayEnabled && !boardStacked) cols.push(["someday", !somedayExpanded]);
                for (const column of boardOpenColumns) cols.push([column, false]);
                if (showTodayRail) cols.push(["today", true]);
                if (somedayEnabled && boardStacked) cols.push(["someday", !somedayExpanded]);
              }
              return cols.map(([column, folded]) =>
                renderBoardColumn(m, column, boardAccordion ? false : folded, boardAccordion ? folded : undefined)
              );
            })()
          )}
        </div>
      ) : view === "favourites" && openTasks.length === 0 ? (
        <div className="favourites-empty">
          <HeartIcon size={22} />
          <p className="favourites-empty-title">{t("noFavouritesTitle")}</p>
          <p className="favourites-empty-hint">{t("noFavouritesHint")}</p>
        </div>
      ) : (
        <>
          {/* With Board View off, the list has its own order, as a board
              column does. With fewer than two tasks there is nothing to
              order, so the control is not shown. */}
          {view === "lists" && flatListTasks.length > 1 ? (
            <div className="list-sort-bar">
              <SortControl m={m} target="list" />
            </div>
          ) : null}
          <GrowingCards m={m} tasks={view === "lists" ? m.sortColumn("list", flatListTasks) : openTasks} />
        </>
      )}
    </div>
  );
}

export function renderAddTask(m: TodoPageModel) {
  const {
    state,
    view,
    assignEnabled,
    setPeopleEditorOpen,
    lang,
    t,
    lists,
    isAllListsView,
    activeList,
    addTargetList,
    showBoard,
    flatListTasks,
    boardNudgeOpen,
    addedInListViewRef,
    answerBoardNudge,
    addTask,
    uploaderForList,
    planEnabled,
  } = m;
  return (
    view === "lists" &&
    !showBoard &&
    (activeList || isAllListsView) ? (
      <div className="add-task-container" id="add-task-container">
        {boardNudgeOpen ? (
          <BoardViewNudge
            count={flatListTasks.length}
            lang={lang}
            t={t}
            onTry={() => answerBoardNudge(true)}
            onDecline={() => answerBoardNudge(false)}
          />
        ) : null}
        <AddTaskComposer
          inputId="new-task-input"
          placeholder={t("addTaskPlaceholder")}
          addLabel={t("addTask")}
          minutesLabel={t("minutes")}
          onSubmit={(draft) => {
            addedInListViewRef.current = true;
            void addTask("week", draft);
          }}
          defaultAssigneeIds={newTaskAssigneeIds(m)}
          uploadImageForList={uploaderForList}
          resolveImageSrc={resolveBasecampImage}
          people={state.people}
          assignEnabled={assignEnabled}
          calendarEnabled={planEnabled}
          onEditPeople={() => setPeopleEditorOpen(true)}
          lists={lists}
          defaultList={addTargetList}
          lang={lang}
          t={t}
        />
      </div>
    ) : null
  );
}

export function renderDonePile(m: TodoPageModel) {
  const {
    view,
    doneCollapsed,
    setDoneCollapsed,
    remindersConnected,
    doneTasksRef,
    doneHeadingRowRef,
    t,
    lists,
    isAllListsView,
    activeList,
    isSearching,
    filteredDoneTasks,
    clearDone,
  } = m;
  // Shown in focus mode too: it hides the tabs and the footer, not the work done.
  const syncBasecamp = isAllListsView
    ? lists.some((l) => Boolean(l.basecampListId))
    : Boolean(activeList?.basecampListId);
  const syncReminders = isAllListsView
    ? lists.some(
        (l) => Boolean(l.remindersListId) && remindersConnected
      )
    : Boolean(activeList?.remindersListId && remindersConnected);
  const syncGithub = isAllListsView
    ? lists.some((l) => Boolean(l.githubRepo))
    : Boolean(activeList?.githubRepo);
  // The desktop app only: there alone a list carries a Google link.
  const syncGoogle = isAllListsView
    ? lists.some((l) => Boolean(l.googleListId))
    : Boolean(activeList?.googleListId);
  const syncMicrosoft = isAllListsView
    ? lists.some((l) => Boolean(l.microsoftListId))
    : Boolean(activeList?.microsoftListId);
  const canSync =
    view === "lists" && (syncBasecamp || syncReminders || syncGithub || syncGoogle || syncMicrosoft);
  // A search reaches the pile when it is open: its matching done tasks
  // show under the open ones. Folded, it stays out of the search's way.
  const doneShown = doneTasksShown(filteredDoneTasks, isSearching ? searchQueryOf(m.searchQuery) : "");
  const showDone = doneShown.length > 0 && (!isSearching || !doneCollapsed);
  if (!canSync && !showDone) return null;
  const syncBtn = canSync
    ? renderSyncControls(m, {
        basecamp: syncBasecamp,
        reminders: syncReminders,
        github: syncGithub,
        google: syncGoogle,
        microsoft: syncMicrosoft,
        stopPropagation: true,
      })
    : null;
  if (!showDone) {
    return <div className="done-heading-row">{syncBtn}</div>;
  }
  return (
    <DoneBox collapsed={doneCollapsed} t={t}>
      <div className="done-heading-row" ref={doneHeadingRowRef}>
        {syncBtn}
        <div
          className="done-heading"
          id="done-heading"
          onClick={() => setDoneCollapsed((v) => !v)}
        >
          <div className="done-toggle">
            <span>{t("done")}</span>
            <DoneChevron />
          </div>
        </div>
        {/* How much was done in a day, a week, a month or ever, on the
            row itself: see done-summary. */}
        {!doneCollapsed ? <DoneSummary tasks={doneShown} lang={m.lang} t={t} /> : null}
        {/* Not while searching: it clears every done task, not only the
            ones the search shows. */}
        {!doneCollapsed && !isSearching ? (
          <button
            className="delete-all-btn"
            title={t("deleteAllCompleted")}
            onClick={clearDone}
          >
            {t("clearAll")}
          </button>
        ) : null}
      </div>
      {/* The pile reads as the mail list does: a heading per
          stretch of days, newest first, and none for a stretch
          with nothing in it. */}
      <div className="done-tasks" ref={doneTasksRef}>
        {(view === "plan" ? [] : groupDoneTasks(doneShown)).map((group) => (
          <React.Fragment key={group.bucket}>
            <div className="done-day-heading">{t(group.bucket)}</div>
            {group.tasks.map((task) => renderTask(m, task))}
          </React.Fragment>
        ))}
      </div>
    </DoneBox>
  );
}

export function renderPlanner(m: TodoPageModel) {
  const {
    state,
    view,
    setPeopleEditorOpen,
    planEnabled,
    lang,
    t,
    mePersonIds,
    makerKeys,
    mutateTask,
    openCalendarTask,
    openCalendarNewTask,
    openCalendarDay,
    closeCalendarDay,
    addBoardPerson,
    completeTaskWithFlight,
    groupsEnabled,
    assignEnabled,
  } = m;
  return (
    planEnabled && view === "plan" ? (
      <TodoPlannerView
        lang={lang}
        // With assigning off, the calendar has no people to filter by either.
        people={assignEnabled ? state.people : []}
        onAddPerson={(name) => addBoardPerson({ name })}
        tasks={state.tasks}
        lists={state.lists}
        groups={groupsEnabled ? state.groups : []}
        mePersonId={mePersonIds[0] ?? null}
        makerKeys={makerKeys}
        t={t}
        onEditPeople={() => setPeopleEditorOpen(true)}
        onTaskDueChange={(taskId, dueOn) =>
          m.mutateTaskUndoable(
            taskId,
            calendarDayPatch(dueOn, state.tasks.find((task) => task.id === taskId), columnEnd(m.boardColumns.week))
          )
        }
        onTaskTimeChange={(taskId, change) => {
          // One write for the day, the time and the Duration, so one undo
          // takes a drag back.
          const patch = calendarDuePatch(
            change,
            state.tasks.find((task) => task.id === taskId),
            columnEnd(m.boardColumns.week)
          );
          return change.quiet ? mutateTask(taskId, patch) : m.mutateTaskUndoable(taskId, patch);
        }}
        onTaskReorder={(_dateKey, ids) => {
          // As the list of the day writes a move: the same order everywhere.
          for (const write of dayOrderWrites(state.tasks, ids, Date.now())) {
            void mutateTask(write.id, write.patch);
          }
        }}
        onTaskOpen={openCalendarTask}
        onDayTasksOpen={openCalendarDay}
        onDayTasksClose={closeCalendarDay}
        onTaskCreate={openCalendarNewTask}
        // The Calendar app has no other way in but its menu.
        onOpenSettings={m.calendarOnly ? () => m.setSettingsOpen((open) => !open) : undefined}
        renderCreateTodo={(request, onClose) => (
          <CalendarTodoCreator m={m} request={request} onDone={onClose} />
        )}
        onEventToTodo={(todo) => makeTodoOfCalendarEvent(m, todo)}
        onRegisterUndo={(undo) => { m.lastUndoRef.current = undo; }}
        onTodoBecameEvent={(taskId, undoEvent) => void removeTodoMadeEvent(m, taskId, undoEvent)}
        // Undo of that: the whole change is taken back, so no Undo of its own.
        onTodoRemove={(taskId) => m.removeTask(taskId, { undo: false })}
        onTaskComplete={(taskId, completed) => {
          // The board's own tick: Cmd+Z takes it back. No row to fly from.
          const task = state.tasks.find((item) => item.id === taskId);
          if (task) completeTaskWithFlight(task, completed, null, null);
        }}
      />
    ) : null
  );
}
