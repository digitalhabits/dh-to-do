"use client";

/*
 * Everything TodoPage knows and does, apart from what it draws.
 *
 * TodoPage calls this once, at its top, and draws from what it returns.
 * The statements here are TodoPage's own, in the order they ran, so the
 * hooks run in the same order as before. The markup, which calls no hook,
 * stayed in TodoPage.tsx.
 *
 * New logic for the page goes in a hook of its own (see the use-*.ts files
 * beside this one) and is called from here. `TodoPageModel` is what the
 * markup can read.
 */

import * as React from "react";

import { toast } from "sonner";

import { todoHost } from "@/lib/todo/host";
import { listenOpenSettings } from "@/lib/todo/native-bridge";
import { useWriteTracking } from "@/components/todo/use-write-tracking";
import { useZoomKeys } from "@/components/todo/use-zoom-keys";
import { useCompactCards } from "@/components/todo/use-compact-cards";
import { useUndoKey, useUndoState } from "@/components/todo/use-undo";
// Installs the guard that keeps a dialog open when a drag ends outside it.
import "@/lib/todo/press-origin";
import { tickFromFocus, useFocusChannel, useFocusWindowState } from "@/components/todo/use-focus-windows";
import {
  useSearchField,
  useSearchResults,
  useSearchState,
} from "@/components/todo/use-search";
import { useColumnSorts } from "@/components/todo/use-column-sorts";
import { usePeopleFilter, usePeopleScopeState } from "@/components/todo/use-people-scope";
import { useTodaySteps } from "@/components/todo/use-today-steps";
import { withTodaySteps } from "@/lib/todo/step-due";
import { useBoardLayout, useColumnDrag, useShellSize } from "@/components/todo/use-board-layout";
import { useWidenForBoardAfterSettings } from "@/components/todo/board-window-fit";
import { useIntegrationStatus, useSync, useSyncState } from "@/components/todo/use-sync";
import { usePointerDrag, useDragState } from "@/components/todo/use-pointer-drag";
import {
  useListDialogActions,
  useListDialogLinks,
  useListDialogState,
} from "@/components/todo/use-list-dialog";
import {
  useTaskActions,
  type ConfirmModalState,
} from "@/components/todo/use-task-actions";
import { useNotesCard, useNotesCardState } from "@/components/todo/use-notes-card";
import { useSubtasks } from "@/components/todo/use-subtasks";
import { useBoardPeople } from "@/components/todo/use-board-people";
import { useBackup } from "@/components/todo/use-backup";
import { useSavedPrefs } from "@/components/todo/use-saved-prefs";
import { EMPTY_STATE, useBoardReads } from "@/components/todo/use-board-reads";
import { useGroupsAndLists } from "@/components/todo/use-groups";
import { useTitleEdit } from "@/components/todo/use-title-edit";
import { useCalendarCard, useCalendarCardState } from "@/components/todo/use-calendar-card";
import { useCardMenusClose, useCardMenusState } from "@/components/todo/use-card-menus";
import { useBoardNudge } from "@/components/todo/use-board-nudge";
import { rescueBrowserTasks } from "@/lib/todo/browser-tasks-rescue";
import {
  addStarterList,
  carryLegacySettings,
  importLegacyBoard,
} from "@/lib/todo/legacy-import";
import { byPosition, sortColumnTasks } from "@/lib/todo/column-sort";
import { isStandaloneTodo } from "@/lib/todo/product-flavor";
import { type UploadImage } from "@/components/todo/TrixNotesEditor";
import { makeT, type TodoLang } from "@/lib/todo/i18n";
import {
  CURRENT_GROUP_KEY,
  DEFAULT_COLUMN_ORDER,
  HAD_TASK_KEY,
  KANBAN_KEY,
  LANG_KEY,
  VIEW_KEY,
  persistPref,
} from "@/lib/todo/saved-prefs";
import {
  activeGroupOf,
  byPositionOrder,
  favKey,
  inPreviewOrder,
  listScopeOf,
  moveTargetLists,
  listsInScope,
} from "@/lib/todo/list-scope";
import { normalizeTaskAssignees } from "@/lib/todo/task-helpers";
import { uploaderForListOn, uploaderForTaskOn } from "@/lib/todo/note-uploads";
import {
  TODO_ALL_LIST_ID,
  TODO_CURRENT_LIST_KEY,
  boardColumnOf,
  emptyBoardColumns,
  TODO_BOARD_COLUMNS,
  type TodoBoardColumn,
  type TodoList,
  type TodoState,
  type TodoTask,
} from "@/lib/todo/types";

import { boardViewIsOn } from "@/lib/todo/board-view-default";
import { settingsActions } from "@/components/todo/settings-actions";
import { useViewTasks } from "@/components/todo/use-view-tasks";
import { useLockedState } from "@/components/todo/use-locked-state";
import type { TodoBoardExtension } from "@/lib/todo/board-extension";
import { nextFocusInSession } from "@/lib/todo/session-queue";
export type { TodoPageSnapshot } from "@/components/todo/use-board-reads";

export type TodoPageProps = {
  initialState: TodoState | null;
  appVersion?: string;
  /**
   * The reader's addresses, for "My tasks": the roster rows with one of
   * them are the reader. Left out, or matching nobody, the board has no
   * "mine" and shows everyone — the desktop app, with no login, is so.
   */
  viewerEmails?: string[];
  /**
   * The keys the reader's own tasks carry as their maker, for "My tasks":
   * a task with nobody on it is the reader's when they made it. The
   * desktop app has no login and uses THIS_DEVICE_MAKER instead.
   */
  viewerKeys?: string[];
  /** What the Planner adds for its CRM next steps. */
  boardExtension?: TodoBoardExtension;
  /** Only these cards, no board around them (a CRM record's own page); no flight to Done. */
  embedTaskIds?: readonly string[];
  /** With embedTaskIds: the add row, into this list; `onAdded` hears each new task's id. */
  embedComposer?: { listId: string; placeholder: string; onAdded: (taskId: string) => void };
  /** The Calendar View only, and nothing that leads off it: the Planner's Calendar tab. */
  calendarOnly?: boolean;
  /** Over the To-Do's theme setting: the Planner's Calendar tab gives the Planner's. */
  colorMode?: "light" | "dark";
};

export function useTodoPage({
  initialState,
  appVersion,
  viewerEmails = [],
  viewerKeys = [],
  boardExtension,
  embedTaskIds,
  embedComposer,
  calendarOnly = false,
  colorMode,
}: TodoPageProps) {
  const refreshRef = React.useRef<() => Promise<void>>(async () => {});
  const {
    api: offlineApi,
    isOffline,
    pendingOpsCount,
    isSyncing,
    syncOfflineOps,
    lastError: syncError,
  } = todoHost().useOffline({
    onSynced: () => {
      void refreshRef.current();
    },
  });

  const { api, mutationSeqRef, inFlightWritesRef } = useWriteTracking(offlineApi);

  /**
   * The tasks the server sent, and only those, for the first render.
   *
   * Local-only tasks live in this browser — the ones made on the All tab,
   * which never went to the server. Reading them here would make the first
   * render on the reader's machine hold more tasks than the HTML the server
   * sent, and React would refuse the mismatch: "Text content did not match.
   * Server: 3, Client: 6", one number per task the server never saw. They
   * are merged in the moment after, below.
   */
  const [state, setState] = React.useState<TodoState>(() => {
    if (!initialState) return { ...EMPTY_STATE };
    return {
      ...EMPTY_STATE,
      ...initialState,
      people: initialState.people ?? [],
      tasks: (initialState.tasks ?? []).map(normalizeTaskAssignees),
    };
  });

  /**
   * True when the board on the screen came from the store, and not from the
   * empty start. The desktop app starts empty and reads its board a moment
   * later. "No lists" means something only after that read.
   */
  const boardLoadedRef = React.useRef(Boolean(initialState));

  /*
    A new reader's board, until its first task: the empty list says where to
    add one. Once the board has held a task, a mark keeps the words away for
    good, also when every task is gone again. Not before the board is read,
    so the words never flash up for a reader whose tasks are on their way.
    The desktop app only; the planner's board is the team's.
  */
  const [boardHadTask, setBoardHadTask] = React.useState(() => {
    if (!isStandaloneTodo()) return true;
    try {
      return localStorage.getItem(HAD_TASK_KEY) === "1";
    } catch {
      return true;
    }
  });
  if (!boardHadTask && state.tasks.length > 0) setBoardHadTask(true);
  React.useEffect(() => {
    if (!boardHadTask || !isStandaloneTodo()) return;
    try {
      localStorage.setItem(HAD_TASK_KEY, "1");
    } catch {
      /* private mode: the words may come back on an empty board */
    }
  }, [boardHadTask]);

  /*
    Tasks this browser kept on its own, from before a task could be on no
    list. Each goes to the server as the reader's own and leaves the
    browser. See browser-tasks-rescue.ts.
  */
  const rescued = React.useRef(false);
  React.useEffect(() => {
    if (rescued.current) return;
    rescued.current = true;
    void rescueBrowserTasks(api).then((count) => {
      if (!count) return;
      toast.success(`${count} tasks from this browser are now on the board`);
      void refresh();
    });
    // Once, on mount: the store is read and emptied as it goes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /*
    The board of version 2, at the first start of the desktop app after an
    update. Version 2 kept it in this web view's localStorage, and it is still
    there. See legacy-import.ts for when this does nothing, which is nearly
    always.
  */
  const legacyImported = React.useRef(false);
  React.useEffect(() => {
    if (legacyImported.current || !isStandaloneTodo()) return;
    legacyImported.current = true;
    // Before the board: this is synchronous, and the effect further down
    // that reads the language and the theme must find them copied.
    carryLegacySettings(window.localStorage);
    void importLegacyBoard(api, window.localStorage).then((result) => {
      if (result.outcome === "failed") {
        console.error("[todo] version 2 import failed:", result.error);
        toast.error(t("legacyImportFailed"));
        return;
      }
      if (result.outcome !== "imported") {
        // Nothing came over: a new reader starts with one list. The name is
        // read from the saved language, which `t` may not have yet.
        let lang: TodoLang = "en";
        try {
          if (localStorage.getItem(LANG_KEY) === "da") lang = "da";
        } catch {
          /* English */
        }
        void addStarterList(
          api,
          window.localStorage,
          result,
          makeT(lang)("starterListName")
        ).then((made) => {
          if (made) void refresh();
        });
        return;
      }
      toast.success(
        t("legacyImportDone")
          .replace("{lists}", String(result.lists))
          .replace("{tasks}", String(result.tasks))
      );
      if (result.basecamp === "again") toast.message(t("legacyImportBasecampAgain"));
      void refresh();
    });
    // Once, on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [view, setView] = useLockedState<"lists" | "favourites" | "plan">(
    calendarOnly, "plan", "lists");
  /**
   * The app opens on the view the reader left it on, as it opens on the
   * list they left it on. This is before the effect that reads the settings,
   * and that order matters: on the first pass the saved view is not read
   * yet, and "lists" must not go over it.
   */
  const calendarCardState = useCalendarCardState({ view });

  const viewRestoredRef = React.useRef(false);
  React.useEffect(() => {
    if (viewRestoredRef.current) persistPref(VIEW_KEY, view);
  }, [view]);
  /** Hides list/group tabs and the footer for a quieter board. */
  const [focusMode, setFocusMode] = React.useState(false);
  const [currentListId, setCurrentListId] = React.useState<string | null>(
    TODO_ALL_LIST_ID
  );
  /** The task just added, marked on the board until JUST_ADDED_MS is up. */
  const [justAddedTaskId, setJustAddedTaskId] = React.useState<string | null>(
    null
  );
  const justAddedTimer = React.useRef<number | null>(null);
  React.useEffect(
    () => () => {
      if (justAddedTimer.current) window.clearTimeout(justAddedTimer.current);
    },
    []
  );
  /**
   * The order of the three columns, left to right on a wide board. Stacked in
   * one column the board reads it the other way up, so Today, the work in
   * hand, is at the top and the Backlog at the foot.
   */
  const [columnOrder, setColumnOrder] =
    React.useState<TodoBoardColumn[]>(DEFAULT_COLUMN_ORDER);
  const [boardStacked, setBoardStacked] = React.useState(false);
  const [draggingColumn, setDraggingColumn] =
    React.useState<TodoBoardColumn | null>(null);

  /** Someday starts as a rail. Open it and Today becomes the rail. */
  const [somedayExpanded, setSomedayExpanded] = React.useState(false);
  /** Opened by hand while the backlog is folded to a rail for want of width. */
  /** Off by default. Someday tasks sit in Backlog until this is on. */
  const [somedayEnabled, setSomedayEnabled] = React.useState(false);
  /**
   * Off, the board has no assign controls, no avatars and no people
   * filters, and it shows every task. The assignees stay on the tasks.
   */
  const [assignEnabled, setAssignEnabled] = React.useState(false);
  const [focusTimerAlways, setFocusTimerAlways] = React.useState(true);
  const { compactCards, changeCompactCards } = useCompactCards();
  const [editingTaskId, setEditingTaskId] = React.useState<string | null>(null);
  /**
   * The words in the title box that is open. A ref, not state: as state,
   * each letter drew every card of the board again, and on a board of some
   * hundred tasks a letter took longer than the next one came. The box
   * keeps its own text, and this follows it for the save.
   */
  const editingTextRef = React.useRef("");
  const [editingDurationTaskId, setEditingDurationTaskId] = React.useState<string | null>(null);
  const cardMenus = useCardMenusState();
  const {
    duePopoverTaskId,
    editingDuration,
    openMenuTaskId,
    openListPickerTaskId,
    openAssignTaskId,
    setOpenAssignTaskId,
    assignAnchorEl,
    setAssignAnchorEl,
  } = cardMenus;
  const {
    assigneeFilterIds,
    setAssigneeFilterIds,
    peopleScope,
    markedMeId,
    markMe,
    choosePeopleScope,
  } = usePeopleScopeState();
  const [peopleEditorOpen, setPeopleEditorOpen] = React.useState(false);
  const notesCard = useNotesCardState();
  const {
    openNotesTaskId,
    notesExpanded,
  } = notesCard;
  const [doneCollapsed, setDoneCollapsed] = React.useState(true);
  const listDialog = useListDialogState();
  const {
    listModal,
  } = listDialog;
  // Integration linking (Basecamp project/list, Apple Reminders list)
  const {
    bcConnected,
    setBcConnected,
    remindersConnected,
    setRemindersConnected,
    syncing,
    setSyncing,
    suppressAutoSyncListIdsRef,
    autoSyncKeyRef,
    syncChainRef,
    remindersConnectedRef,
  } = useSyncState();
  const listsRef = React.useRef<TodoList[]>([]);
  const tasksRef = React.useRef<TodoTask[]>([]);
  const [confirmModal, setConfirmModal] = React.useState<ConfirmModalState>(null);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const { undoState, setUndoState, undoTimer, lastUndoRef, registerUndo, showUndo } =
    useUndoState();

  const {
    searchRevealed,
    setSearchRevealed,
    searchQuery,
    setSearchQuery,
    searchListId,
    setSearchListId,
    searchInputRef,
    listSearchRef,
  } = useSearchState();
  const tasksContainerRef = React.useRef<HTMLDivElement | null>(null);
  const doneTasksRef = React.useRef<HTMLDivElement | null>(null);
  /** The Done bar. A task completed while Done is shut flies to it. */
  const doneHeadingRowRef = React.useRef<HTMLDivElement | null>(null);
  /**
   * The rows a flight is carrying right now. A row here is not painted, so
   * the card is on screen once, as the ghost. A set, not one slot: tick two
   * tasks in a row and the first flight must keep its row hidden while the
   * second one starts.
   */
  const [animHiddenTargets, setAnimHiddenTargets] = React.useState<Set<string>>(
    () => new Set()
  );
  const dropAnimTarget = React.useCallback((key: string) => {
    setAnimHiddenTargets((keys) => {
      if (!keys.has(key)) return keys;
      const next = new Set(keys);
      next.delete(key);
      return next;
    });
  }, []);

  /**
   * The Today session: the ids it works through, in its own order. Null when
   * no session is running. New tasks join the end, and Skip moves one there.
   */
  const [sessionIds, setSessionIds] = React.useState<string[] | null>(null);

  // Kanban board (default on). Off = single list, Today → Soon (-ish) → Backlog.
  /**
   * The desktop app has no server page, so it can read the choice for the
   * first paint: a new reader does not see an empty board for a moment. In
   * the planner the server and the browser must paint the same first page,
   * and the choice is read after it, below.
   */
  const [kanbanEnabled, setKanbanEnabled] = React.useState(() => {
    if (!isStandaloneTodo()) return true;
    try {
      return boardViewIsOn({
        stored: localStorage.getItem(KANBAN_KEY),
        savedCurrentList: localStorage.getItem(TODO_CURRENT_LIST_KEY),
      });
    } catch {
      return false;
    }
  });
  // Planner View — the calendar surface, toggled in settings (default off).
  const [planEnabled, setPlanEnabled] = useLockedState(calendarOnly, true, false);
  // Tab groups (feature-flagged like redd-do's enableGroups, default off)
  const [groupsEnabled, setGroupsEnabled] = React.useState(false);
  const [currentGroupId, setCurrentGroupId] = React.useState<string | null>(null);

  // Floating always-on-top focus windows — desktop shell only.
  /**
   * The focus window's tick: see tickFromFocus. It is seen in the lists, so the
   * board goes back to them first and ticks once their rows are drawn (setView
   * does nothing on the Calendar tab). In the Today session, the focus window
   * then goes on to the session's next task.
   */
  function completeFromFocus(taskId: string, timeSpentSeconds?: number) {
    if (view === "plan" && !calendarOnly && tasksRef.current.some((t) => t.id === taskId && !t.completed)) {
      setView("lists");
      window.setTimeout(() => completeFromFocusRef.current(taskId, timeSpentSeconds), 50);
      return;
    }
    const next = nextFocusInSession(sessionIds, boardColumns.today, state.tasks, taskId, activeFocusTaskIds);
    tickFromFocus(tasksRef.current, taskId, timeSpentSeconds, completeTaskWithFlight);
    if (next) void whenFocusEnds(taskId).then(() => toggleTaskFocusPopout(next));
  }
  const {
    nativeShell,
    activeFocusTaskIds,
    setActiveFocusTaskIds,
    focusChannelRef,
    focusEndWaitersRef,
    completeFromFocusRef,
  } = useFocusWindowState({ completeFromFocus, tasksLoaded: state.tasks.length > 0 });

  // Pointer-based drag reorder (ported from redd-do: 4px threshold, live preview)
  const drag = useDragState();
  const {
    boardDragHover,
    suppressRailClickRef,
    taskPreviewIds,
    listPreviewIds,
    groupPreviewIds,
    personPreviewIds,
  } = drag;

  /**
   * The open tasks this view holds, as the board itself works them out.
   *
   * The window-level drag builds its preview from this rather than working
   * the same thing out a second time. It had its own copy of the rule and
   * the copy was wrong: it dropped every task with no list of its own — the
   * ones made on the All tab, which is where they live — so they fell off
   * the screen for as long as a drag lasted, and out of the order the drop
   * was written from. One rule, in one place, and the preview cannot be a
   * different set of tasks from the one on screen.
   */
  const boardScopeRef = React.useRef<TodoTask[]>([]);

  // Latest-value mirrors for window-level event handlers.
  const live = {
    view,
    searchRevealed,
    searchQuery,
    assigneeFilterIds,
    taskPreviewIds,
    listPreviewIds,
    groupPreviewIds,
    personPreviewIds,
    state,
    currentListId,
    currentGroupId,
    groupsEnabled,
    somedayEnabled,
    modalOpen: Boolean(
      listModal ||
        confirmModal ||
        settingsOpen ||
        openMenuTaskId ||
        openListPickerTaskId ||
        openAssignTaskId ||
        peopleEditorOpen
    ),
  };
  const liveRef = React.useRef(live);
  React.useInsertionEffect(() => {
    liveRef.current = live;
  });

  // Preferences (persisted like redd-do's theme/language/zoom, planner-scoped keys)
  const { lang, setLang, theme, setTheme, zoom, setZoom, systemDark } = useSavedPrefs({
    setKanbanEnabled,
    setPlanEnabled,
    setColumnOrder,
    setSomedayExpanded,
    setSomedayEnabled,
    setAssignEnabled,
    setFocusTimerAlways,
    setGroupsEnabled,
    setCurrentGroupId,
    setCurrentListId,
    setView,
    viewRestoredRef,
  });

  /**
   * The board is the lists view. It has no favourites, and no switch to leave
   * it by, so a session that sat in favourites when the board came on must
   * not stay there.
   */
  React.useEffect(() => {
    if (kanbanEnabled && view === "favourites") setView("lists");
  }, [kanbanEnabled, view]);

  /** Same rule for the Planner View: its toggle off means the view goes. */
  React.useEffect(() => {
    if (!planEnabled && view === "plan") setView("lists");
  }, [planEnabled, view]);

  /** The store app, or the planner's To-Do tab. Fixed for this page. */
  const standalone = React.useMemo(() => isStandaloneTodo(), []);

  const { shellRef, shellWidth, shellHeight, shellWidthClasses, detailsWidth, setDetailsWidth } =
    useShellSize({
      setBoardStacked,
      detailsOpen: notesExpanded,
      // Board View's columns, or a list: a width each (details-width.ts).
      beside: kanbanEnabled && view === "lists" ? "board" : "list",
    });

  const t = React.useMemo(() => makeT(lang), [lang]);
  const effectiveDark = colorMode ? colorMode === "dark" : theme === "dark" || (theme === "system" && systemDark);

  const { refresh } = useBoardReads({
    state,
    setState,
    api,
    inFlightWritesRef,
    mutationSeqRef,
    boardLoadedRef,
    refreshRef,
    editingTaskId: notesExpanded ? openNotesTaskId : editingTaskId,
    editingDurationTaskId,
    t,
  });

  useIntegrationStatus({ settingsOpen, api, setRemindersConnected, setBcConnected });
  useWidenForBoardAfterSettings({ settingsOpen, kanbanEnabled, shellRef });

  const { selectBcProject, selectBcList, selectRemindersList, selectGithubRepo, selectGoogleList, selectMicrosoftList } = useListDialogLinks({
    listDialog,
    api,
    bcConnected,
    remindersConnected,
  });

  function listOfTask(task: TodoTask): TodoList | undefined {
    return state.lists.find((l) => l.id === task.listId);
  }

  useCardMenusClose(cardMenus);

  const { toggleTaskFocusPopout, whenFocusEnds } = useFocusChannel({
    nativeShell,
    refresh,
    setState,
    standalone,
    activeFocusTaskIds,
    setActiveFocusTaskIds,
    focusChannelRef,
    focusEndWaitersRef,
    completeFromFocusRef,
    t,
  });

  // "Settings…" in the app menu of the desktop app, and Cmd+Comma.
  React.useEffect(() => {
    if (!isStandaloneTodo()) return;
    let off: (() => void) | null = null;
    let gone = false;
    void listenOpenSettings(() => setSettingsOpen(true)).then((unlisten) => {
      if (gone) unlisten();
      else off = unlisten;
    });
    return () => {
      gone = true;
      off?.();
    };
  }, []);

  useZoomKeys(zoom, setZoom, calendarOnly);

  const { revealSearch } = useSearchField({
    liveRef,
    searchInputRef,
    listSearchRef,
    setSearchRevealed,
    setSearchQuery,
    setSearchListId,
  });

  usePointerDrag({
    drag,
    api,
    refresh,
    setState,
    // mutateTask comes from useTaskActions, further down; a drop calls it
    // long after this render.
    mutateTask: (id, patch) => mutateTask(id, patch),
    liveRef,
    boardScopeRef,
    tasksContainerRef,
    // The column sorts come from useColumnSorts, further down; a drop reads
    // them long after this render.
    isManualColumn: (column) => columnSorts[column].sort === "manual",
    setManualColumn: (column) => pickColumnSort(column, "manual"),
    t,
  });

  const listsSorted = React.useMemo(() => byPositionOrder(state.lists), [state.lists]);

  const groupsSorted = React.useMemo(() => byPositionOrder(state.groups), [state.groups]);
  /**
   * People in the order their positions put them, as lists and groups are.
   *
   * The server sends them ordered, so reading them in the order they arrived
   * looked the same and needed no sort — until a drag moved one. A drop
   * writes a new position and nothing else: the array it came in still holds
   * the old order, so the chip the user let go of jumped back to where it
   * started and stayed there until the next reload, with the move already
   * saved. Sorting here is what makes the drop show.
   */
  const peopleSorted = React.useMemo(() => byPositionOrder(state.people), [state.people]);
  const groupsForRender = React.useMemo(
    () => inPreviewOrder(groupsSorted, groupPreviewIds),
    [groupsSorted, groupPreviewIds]
  );
  const activeGroup = activeGroupOf(groupsEnabled, groupsSorted, currentGroupId);

  const lists = React.useMemo(
    () => listsInScope(listsSorted, groupsEnabled, activeGroup, listPreviewIds, groupsSorted),
    [listsSorted, listPreviewIds, groupsEnabled, activeGroup, groupsSorted]
  );
  /** Where a task can move: every list, the open group's first. */
  const moveTargets = React.useMemo(() => {
    const targets = moveTargetLists(listsSorted, groupsSorted, groupsEnabled, activeGroup);
    const headings = new Map(targets.map((x) => [x.list.id, x.heading]));
    const headingOf = (list: TodoList) => headings.get(list.id) ?? null;
    return { lists: targets.map((x) => x.list), headingOf };
  }, [listsSorted, groupsSorted, groupsEnabled, activeGroup]);
  const { isAllListsView, activeList } = listScopeOf(lists, currentListId);
  /** Named list for creates; All-tab creates stay local (no list). */
  const addTargetList = activeList;

  React.useInsertionEffect(() => {
    listsRef.current = lists;
    tasksRef.current = state.tasks;
    remindersConnectedRef.current = remindersConnected;
  });

  // All is virtual and only exists with 2+ lists. With one list, select it.
  React.useEffect(() => {
    if (lists.length > 1) return;
    if (lists.length === 1) {
      const onlyId = lists[0].id;
      if (currentListId !== onlyId) {
        setCurrentListId(onlyId);
        persistPref(TODO_CURRENT_LIST_KEY, onlyId);
      }
      return;
    }
    // Before the board is read there are no lists yet. The list the reader
    // left the app on must stay, so the app can open on it.
    if (!boardLoadedRef.current) return;
    if (currentListId !== null) {
      setCurrentListId(null);
      persistPref(TODO_CURRENT_LIST_KEY, "");
    }
  }, [lists, currentListId]);

  const { pushReminders, doSync } = useSync({
    api,
    refresh,
    view,
    currentListId,
    lists,
    isAllListsView,
    activeList,
    remindersConnected,
    remindersConnectedRef,
    listsRef,
    tasksRef,
    setSyncing,
    syncChainRef,
    suppressAutoSyncListIdsRef,
    autoSyncKeyRef,
    t,
  });
  const scopedListIds = React.useMemo(
    () => new Set(lists.map((l) => l.id)),
    [lists]
  );

  /** From favourites/search: open a task's home list (and its group). */
  function navigateToList(listId: string) {
    const list = state.lists.find((l) => l.id === listId);
    if (groupsEnabled && list?.groupId) {
      setCurrentGroupId(list.groupId);
      persistPref(CURRENT_GROUP_KEY, list.groupId);
    }
    setView("lists");
    setCurrentListId(listId);
    persistPref(TODO_CURRENT_LIST_KEY, listId);
  }

  /*
    The base order of a run is the drag order. Each board column then
    applies its own order on top — due date unless the reader picked
    another from the header — in `boardColumns` and `flatListTasks`.
    A drag still writes positions, and in a column sorted by anything
    but the drag order a dropped task goes back to its sorted place: the
    sort is the fact, the drag a preference, and the fact wins.
  */
  const byOrder = byPosition;

  /* Parents only: a step is in its parent's card (and Today's when due, useTodaySteps).
     On All, the lists the extension asks to leave out (the Planner's client steps, while off) go. */
  const hiddenOnAll = boardExtension?.hiddenListIdsOnAll;
  const parentTasks = React.useMemo(() => {
    const hidden = isAllListsView && hiddenOnAll?.length ? new Set(hiddenOnAll) : null;
    return state.tasks.filter(
      (t) => !t.parentTaskId && !(hidden && t.listId && hidden.has(t.listId))
    );
  }, [state.tasks, isAllListsView, hiddenOnAll]);
  const { tasksForView, openTasksSorted, doneTasks } = useViewTasks({
    tasks: state.tasks, parentTasks,
    view,
    isAllListsView,
    scopedListIds,
    activeListId: activeList?.id ?? null,
  });

  // Search: incomplete tasks across every list, grouped per list, preferred
  // (current) list first — matching redd-do's getListSearchGroups.
  const {
    isSearching,
    searchGroups,
    selectedSearchGroup,
    otherListSearchHits,
    openTasks,
  } = useSearchResults({
    searchQuery,
    searchListId,
    view,
    activeList,
    isAllListsView,
    listsSorted,
    tasks: state.tasks,
    taskPreviewIds,
    openTasksSorted,
  });

  const {
    assigneeFilterPeople,
    mePersonIds,
    hasMe,
    scope,
    makerKeys,
    boardTasks,
    myOpenCount,
    filteredDoneTasks,
  } = usePeopleFilter({
    assignEnabled,
    view,
    tasksForView,
    peopleSorted,
    personPreviewIds,
    setAssigneeFilterIds,
    people: state.people,
    viewerEmails,
    markedMeId: standalone ? markedMeId : null, // signed in, the sign-in says who; "Me" is the no-sign-in app's
    peopleScope,
    viewerKeys,
    openTasks,
    doneTasks,
    assigneeFilterIds,
  });

  const todaySteps = useTodaySteps({ isSearching, boardTasks, tasks: state.tasks, openTasks, somedayEnabled, scope, mePersonIds, assigneeFilterIds, makerKeys });
  /** Board columns stay up while searching in lists; favourites stays a flat list. */
  const showBoard =
    kanbanEnabled &&
    view === "lists" &&
    (isAllListsView || Boolean(activeList));
  const boardWidth = showBoard;
  const {
    columnSorts,
    pickColumnSort,
    columnSortMenu,
    setColumnSortMenu,
    columnSortAnchor,
    setColumnSortAnchor,
    sortColumn,
  } = useColumnSorts({ assignEnabled, people: state.people, taskPreviewIds });
  /*
    What a drag starts from: each column in the order it shows, not in
    saved positions. A drag stops the sort so the card can follow the
    pointer; built from positions, a sorted column jumped to its last
    Manual order the moment a card was picked up. Built from the saved
    tasks, not the drag's preview, so it holds still while the card moves.
  */
  const dragScope = React.useMemo(() => {
    const byColumn = emptyBoardColumns<TodoTask>();
    for (const task of openTasksSorted) {
      byColumn[boardColumnOf(task, somedayEnabled)].push(task);
    }
    byColumn.today = withTodaySteps(byColumn.today, todaySteps, null); // a drag finds them here
    return TODO_BOARD_COLUMNS.flatMap((column) =>
      sortColumnTasks(columnSorts[column], byColumn[column], state.people, false)
    );
  }, [openTasksSorted, todaySteps, somedayEnabled, columnSorts, state.people]);
  React.useInsertionEffect(() => {
    boardScopeRef.current = dragScope;
  });

  const boardColumns = React.useMemo(() => {
    const cols = emptyBoardColumns<TodoTask>();
    for (const task of boardTasks) {
      const col =
        boardDragHover?.taskId === task.id
          ? boardDragHover.column
          : boardColumnOf(task, somedayEnabled);
      cols[col].push(task);
    }
    cols.today = withTodaySteps(cols.today, todaySteps, taskPreviewIds); // due steps: Today cards
    for (const column of TODO_BOARD_COLUMNS) {
      cols[column] = sortColumn(column, cols[column]);
    }
    return cols;
  }, [boardTasks, todaySteps, taskPreviewIds, boardDragHover, somedayEnabled, sortColumn]);

  /** Single-column lists view: Today, then Soon (-ish), then Backlog. */
  const flatListTasks = React.useMemo(() => {
    const order: TodoBoardColumn[] = ["today", "week", "backlog", "someday"];
    const byColumn = emptyBoardColumns<TodoTask>();
    for (const task of boardTasks) {
      // A card carried into another section is drawn there, as on the board.
      const column =
        boardDragHover?.taskId === task.id
          ? boardDragHover.column
          : boardColumnOf(task, somedayEnabled);
      byColumn[column].push(task);
    }
    return order.flatMap((column) => sortColumn(column, byColumn[column]));
  }, [boardTasks, boardDragHover, somedayEnabled, sortColumn]);

  const { boardNudgeOpen, addedInListViewRef, answerBoardNudge } = useBoardNudge(
    { kanbanEnabled, setKanbanEnabled, flatListTasks, shellRef, t }
  );

  /**
   * The first and last task of every run — each board column, or the
   * favourites list — so the menu can leave out a move that would change
   * nothing. The ends are the first and last card as the view shows them.
   */
  const runEdges = React.useMemo(() => {
    const first = new Set<string>();
    const last = new Set<string>();
    const mark = (run: TodoTask[]) => {
      if (run.length === 0) return;
      first.add(run[0].id);
      last.add(run[run.length - 1].id);
    };
    if (view === "favourites") {
      mark(
        state.tasks
          .filter((t) => t.isFavourite && !t.completed)
          .sort((a, b) => favKey(a) - favKey(b) || byOrder(a, b))
      );
    } else {
      for (const column of TODO_BOARD_COLUMNS) mark(boardColumns[column]);
    }
    return { first, last };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.tasks, boardColumns, view]);

  useUndoKey({ lastUndoRef, undoTimer, setUndoState });

  const {
    visibleColumnOrder,
    storeColumnOrder,
    storeSomedayExpanded,
    boardPills,
    boardAccordion,
    foldPillActions,
    openStackColumn,
    pillMenuOpen,
    setPillMenuOpen,
    openStackSection,
    showStackSectionForSearch,
    restoreStackSection,
    showTodayRail,
    boardOpenColumns,
    onRailActivate,
  } = useBoardLayout({
    boardStacked,
    columnOrder,
    setColumnOrder,
    setSomedayExpanded,
    somedayEnabled,
    somedayExpanded,
    shellWidth,
    shellHeight,
    suppressRailClickRef,
  });

  /*
    A search on a stacked board, one section open at a time: when the open
    section has no match and another has, open the first one that has.
    Cleared, the board goes back to the section the reader had open.
  */
  const searchMovedStackRef = React.useRef(false);
  React.useEffect(() => {
    if (!isSearching) {
      if (searchMovedStackRef.current) {
        searchMovedStackRef.current = false;
        restoreStackSection();
      }
      return;
    }
    if (!boardAccordion && !boardPills) return;
    if (boardColumns[openStackColumn].length > 0) return;
    const withMatches = visibleColumnOrder.find((column) => boardColumns[column].length > 0);
    if (!withMatches || withMatches === openStackColumn) return;
    searchMovedStackRef.current = true;
    showStackSectionForSearch(withMatches);
    // The two setters are new each render and only set state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSearching, boardAccordion, boardPills, boardColumns, openStackColumn, visibleColumnOrder]);

  function boardColumnLabel(column: TodoBoardColumn): string {
    if (column === "someday") return t("boardSomeday");
    if (column === "backlog") return t("boardBacklog");
    if (column === "week") return t("boardThisWeek");
    return t("boardToday");
  }

  const { startColumnDrag } = useColumnDrag({
    boardStacked,
    columnOrder,
    setColumnOrder,
    setDraggingColumn,
    storeColumnOrder,
  });

  const {
    mutateTask, mutateTaskUndoable,
    startTodaySession,
    uncompleteSessionTask,
    skipSessionTask,
    reorderSessionTasks,
    addSessionTask,
    moveTaskToEdge,
    toggleFavourite,
    toggleTaskCompleted,
    completeTaskWithFlight,
    addTask,
    recreateTask,
    removeTask,
    clearDone,
  } = useTaskActions({
    noFlight: Boolean(embedTaskIds),
    onTaskCompleted: boardExtension
      ? (task) => boardExtension.onTaskCompleted(task, refresh)
      : undefined,
    onTaskDeleted: boardExtension?.onTaskDeleted,
    api,
    refresh,
    state,
    setState,
    t,
    view,
    lists,
    addTargetList,
    listOfTask,
    listsRef,
    tasksRef,
    openTasks,
    doneTasks,
    boardColumns, todaySteps,
    showBoard,
    isSearching,
    somedayEnabled,
    doneCollapsed,
    assigneeFilterIds,
    assigneeFilterPeople,
    makerKeys,
    pushReminders,
    focusChannelRef,
    registerUndo,
    showUndo,
    setConfirmModal,
    setSessionIds,
    setJustAddedTaskId,
    justAddedTimer,
    setAnimHiddenTargets,
    dropAnimTarget,
    tasksContainerRef,
    doneTasksRef,
    doneHeadingRowRef,
    columnSorts,
    sortColumn,
    pickColumnSort,
  });

  const {
    openCreateListModal,
    openRenameListModal,
    openCreateGroupModal,
    openRenameGroupModal,
    submitListModal,
  } = useListDialogActions({
    listDialog,
    api,
    refresh,
    setState,
    t,
    bcConnected,
    remindersConnected,
    suppressAutoSyncListIdsRef,
    groupsEnabled,
    activeGroup,
    setCurrentGroupId,
    setCurrentListId,
  });

  const { handleGroupsEnabledChange, switchToGroup, removeGroup, removeList } = useGroupsAndLists({
    state,
    setState,
    api,
    refresh,
    t,
    lists,
    currentListId,
    currentGroupId,
    setGroupsEnabled,
    setCurrentGroupId,
    setCurrentListId,
    setConfirmModal,
    showUndo,
    recreateTask,
  });

  const {
    editInputRef,
    resizeEditTextarea,
    startEditTask,
    caretAfterEditRef,
    commitEditTask,
    commitEditDuration,
  } = useTitleEdit({
    view,
    navigateToList,
    editingTextRef,
    editingTaskId,
    setEditingTaskId,
    editingDuration,
    setEditingDurationTaskId,
    mutateTask,
  });

  /** Where this task's note sends a picture: see uploaderForTaskOn. */
  function uploaderForTask(task: TodoTask): UploadImage {
    return uploaderForTaskOn(task, lists);
  }

  /** Where a note on this list sends a picture: see uploaderForListOn. */
  function uploaderForList(listId: string | null): UploadImage {
    return uploaderForListOn(listId, lists);
  }

  // The shared editor saves on leaving or switching tasks and guards uploads.
  const { toggleNotes, saveNotes, openTaskOverlay } = useNotesCard({
    notesCard,
    mutateTask,
    storedNotesOf: (taskId) => state.tasks.find((task) => task.id === taskId)?.notesHtml,
    t,
  });
  /* Start, with a task's details open: they are put away first (their
     note saved), or the session would open behind them. A picture still
     uploading keeps them open, and says so. */
  const startTodaySessionFromBoard = () => {
    if (notesExpanded && openNotesTaskId && !saveNotes(openNotesTaskId, false)) return;
    startTodaySession();
  };

  /**
   * The card of a task, over the Calendar, beside the task there.
   *
   * It is `renderTask`, so it looks and works as the card in the lists view:
   * the tick, the words, the chips, the hover bubble, the button that opens
   * the full-screen card. The shell is zoomed by CSS, and a fixed box in it
   * counts in zoomed pixels, so the window's pixels are divided by the zoom.
   */
  const calendarCardActions = useCalendarCard({
    calendarCardState,
    state,
    duePopoverTaskId,
    openMenuTaskId,
    openListPickerTaskId,
    openAssignTaskId,
    editingTaskId,
    openNotesTaskId,
    removeTask,
  });

  const {
    subtasksByTask,
    toggleSubtaskDone,
    subtaskNotesId,
    setSubtaskNotesId,
    subtaskNotesDraft,
    setSubtaskNotesDraft,
    subtaskDurEditId,
    setSubtaskDurEditId,
    newSubtaskText,
    setNewSubtaskText,
    newSubtaskAssigneeIds,
    setNewSubtaskAssigneeIds,
    newSubtaskNotes,
    setNewSubtaskNotes,
    newSubtaskNotesOpen,
    setNewSubtaskNotesOpen,
    newSubtaskDuration, newSubtaskDue, setNewSubtaskDue,
    setNewSubtaskDuration,
    newSubtaskDurEditing,
    setNewSubtaskDurEditing,
    newSubtaskInputRef,
    submitNewSubtask,
    saveSubtaskNotes,
    subtaskDragId,
    subtaskPreview,
    subtaskListRef,
    subtaskHoldRef,
    startSubtaskDrag,
    reorderSubtasks, addSubtask,
  } = useSubtasks({
    state,
    setState,
    api,
    makerKeys,
    mutateTask,
    openNotesTaskId,
    notesExpanded,
    focusSubtaskOnOpenRef: notesCard.focusSubtaskOnOpenRef,
    t,
  });

  const {
    peopleById,
    searchPeopleCandidates,
    addBoardPerson,
    setPersonPhoto,
    setPersonGithubLogin,
    removeBoardPerson,
    toggleTaskAssignee,
    closeAssignMenu,
  } = useBoardPeople({
    state,
    setState,
    api,
    refresh,
    t,
    liveRef,
    subtasksByTask,
    mutateTask,
    setConfirmModal,
    assignAnchorEl,
    setOpenAssignTaskId,
    setAssignAnchorEl,
    registerUndo,
  });

  const { exportData, importData } = useBackup({
    state,
    api,
    refresh,
    t,
    setSettingsOpen,
    setConfirmModal,
  });

  const settings = settingsActions({
    setLang,
    setTheme,
    setZoom,
    setKanbanEnabled,
    setSomedayEnabled,
    setAssignEnabled,
    setFocusTimerAlways,
    setPlanEnabled,
    setAssigneeFilterIds,
    setPeopleEditorOpen,
    closeAssignMenu,
    tasksRef,
    focusChannelRef,
    mutateTask,
  });

  return {
    boardExtension,
    embedTaskIds,
    calendarOnly,
    embedComposer,
    api, // the settings' Deleted lists, and refresh after a restore
    refresh,
    ...settings,
    ...calendarCardState,
    ...cardMenus,
    ...notesCard,
    ...listDialog,
    ...drag,
    appVersion,
    visibleColumnOrder,
    isOffline,
    pendingOpsCount,
    isSyncing,
    syncOfflineOps,
    syncError,
    state,
    boardLoadedRef,
    boardHadTask,
    view,
    setView,
    focusMode,
    setFocusMode,
    currentListId,
    setCurrentListId,
    justAddedTaskId,
    boardStacked,
    draggingColumn,
    somedayExpanded,
    somedayEnabled,
    setSomedayEnabled,
    assignEnabled,
    setAssignEnabled,
    focusTimerAlways,
    compactCards,
    changeCompactCards,
    setFocusTimerAlways,
    editingTaskId,
    setEditingTaskId,
    editingTextRef,
    editingDurationTaskId,
    setEditingDurationTaskId,
    assigneeFilterIds,
    setAssigneeFilterIds,
    markMe,
    choosePeopleScope,
    peopleEditorOpen,
    setPeopleEditorOpen,
    doneCollapsed,
    setDoneCollapsed,
    bcConnected,
    remindersConnected,
    syncing,
    tasksRef,
    confirmModal,
    setConfirmModal,
    settingsOpen, setSettingsOpen,
    undoState,
    setUndoState,
    lastUndoRef,
    searchRevealed,
    setSearchRevealed,
    searchQuery,
    setSearchQuery,
    setSearchListId,
    searchInputRef,
    listSearchRef,
    tasksContainerRef,
    doneTasksRef,
    doneHeadingRowRef,
    animHiddenTargets,
    sessionIds,
    setSessionIds,
    kanbanEnabled,
    setKanbanEnabled,
    planEnabled,
    setPlanEnabled,
    groupsEnabled,
    nativeShell,
    activeFocusTaskIds,
    focusChannelRef,
    lang,
    setLang,
    theme,
    setTheme,
    zoom,
    setZoom,
    standalone,
    shellRef,
    shellWidth,
    shellWidthClasses,
    detailsWidth,
    setDetailsWidth,
    t,
    effectiveDark,
    selectBcProject,
    selectBcList,
    selectRemindersList,
    selectGithubRepo, selectGoogleList, selectMicrosoftList,
    listOfTask,
    toggleTaskFocusPopout,
    revealSearch,
    groupsSorted,
    groupsForRender,
    activeGroup,
    lists,
    listsSorted,
    moveTargets,
    isAllListsView,
    activeList,
    addTargetList,
    doSync,
    navigateToList,
    isSearching,
    searchGroups,
    selectedSearchGroup,
    otherListSearchHits,
    openTasks,
    assigneeFilterPeople,
    mePersonIds, makerKeys,
    hasMe,
    scope,
    boardTasks,
    myOpenCount,
    filteredDoneTasks,
    showBoard,
    boardWidth,
    columnSorts,
    sortColumn,
    pickColumnSort,
    columnSortMenu,
    setColumnSortMenu,
    columnSortAnchor,
    setColumnSortAnchor,
    boardColumns,
    flatListTasks,
    boardNudgeOpen,
    addedInListViewRef,
    answerBoardNudge,
    runEdges,
    storeSomedayExpanded,
    boardPills,
    boardAccordion,
    foldPillActions,
    openStackColumn,
    pillMenuOpen,
    setPillMenuOpen,
    openStackSection,
    showTodayRail,
    boardOpenColumns,
    onRailActivate,
    boardColumnLabel,
    startColumnDrag,
    mutateTask, mutateTaskUndoable, todaySteps,
    startTodaySession: startTodaySessionFromBoard,
    uncompleteSessionTask,
    skipSessionTask,
    reorderSessionTasks,
    addSessionTask,
    moveTaskToEdge,
    toggleFavourite,
    toggleTaskCompleted,
    completeTaskWithFlight,
    addTask,
    removeTask, recreateTask,
    clearDone,
    openCreateListModal,
    openRenameListModal,
    openCreateGroupModal,
    openRenameGroupModal,
    submitListModal,
    handleGroupsEnabledChange,
    switchToGroup,
    removeGroup,
    removeList,
    editInputRef,
    resizeEditTextarea,
    startEditTask,
    caretAfterEditRef,
    commitEditTask,
    commitEditDuration,
    uploaderForTask,
    uploaderForList,
    toggleNotes,
    saveNotes,
    openTaskOverlay,
    ...calendarCardActions,
    subtasksByTask, addSubtask,
    toggleSubtaskDone,
    subtaskNotesId,
    setSubtaskNotesId,
    subtaskNotesDraft,
    setSubtaskNotesDraft,
    subtaskDurEditId,
    setSubtaskDurEditId,
    newSubtaskText,
    setNewSubtaskText,
    newSubtaskAssigneeIds,
    setNewSubtaskAssigneeIds,
    newSubtaskNotes,
    setNewSubtaskNotes,
    newSubtaskNotesOpen,
    setNewSubtaskNotesOpen,
    newSubtaskDuration, newSubtaskDue, setNewSubtaskDue,
    setNewSubtaskDuration,
    newSubtaskDurEditing,
    setNewSubtaskDurEditing,
    newSubtaskInputRef,
    submitNewSubtask,
    saveSubtaskNotes,
    subtaskDragId,
    subtaskPreview,
    subtaskListRef,
    subtaskHoldRef,
    startSubtaskDrag,
    reorderSubtasks,
    peopleById,
    searchPeopleCandidates,
    addBoardPerson,
    setPersonPhoto,
    setPersonGithubLogin,
    removeBoardPerson,
    toggleTaskAssignee,
    closeAssignMenu,
    exportData,
    importData,
  };
}

export type TodoPageModel = ReturnType<typeof useTodoPage>;
