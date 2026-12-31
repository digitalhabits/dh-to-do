"use client";

import * as React from "react";

import { type UploadImage } from "@/components/todo/TrixNotesEditor";
import {
  pendingAttachments,
  type ImageSrcResolver,
} from "@/lib/todo/basecamp-richtext";
import type { TodoLang } from "@/lib/todo/i18n";
import { resolveListIconId } from "@/lib/todo/list-icons";
import {
  EMPTY_TASK_DRAFT,
  draftHasExtras,
  newDraftKey,
  notesHtmlIsEmpty,
  type SubtaskDraft,
  type TaskDraft,
} from "@/lib/todo/task-draft";
import type { TodoList, TodoPerson } from "@/lib/todo/types";

/** What AddTaskComposer is given. */
export type AddTaskComposerProps = {
  inputId?: string;
  placeholder: string;
  addLabel: string;
  minutesLabel: string;
  /** The draft to add. A subtask still being typed is folded into it. */
  onSubmit: (draft: TaskDraft) => void;
  /** People the new task can go to. */
  people: TodoPerson[];
  onEditPeople: () => void;
  /** Off, the row has no assign chip. The setting is in TodoSettingsModal. */
  assignEnabled?: boolean;
  /**
   * On, the due-day picker offers "Show in Months view", as a task's own
   * picker does. It follows the Calendar View setting.
   */
  calendarEnabled?: boolean;
  /** The lists the chip can pick from. */
  lists: TodoList[];
  /** The list the tab is on, or null on the All tab. */
  defaultList: TodoList | null;
  lang: TodoLang;
  t: (key: string) => string;
  /**
   * Where a picture pasted into the note goes, for the list the task will
   * be on. The same choice a task's own note makes. Left out, a picture is
   * refused rather than half kept.
   */
  uploadImageForList?: (listId: string | null) => UploadImage;
  /** Where a Basecamp picture in the note is read from. */
  resolveImageSrc?: ImageSrcResolver;
  /**
   * What the box starts with, and starts again with after each add: the
   * Calendar gives the due day of the day that was clicked, and the
   * board's Today column gives today. A function is asked each time, so a
   * board left open overnight does not give yesterday.
   */
  initialDraft?: Partial<TaskDraft> | (() => Partial<TaskDraft>);
  /**
   * Who a new task is for when `initialDraft` does not say: the reader, so
   * a task is theirs unless they pick someone else. Empty, it is for
   * nobody.
   */
  defaultAssigneeIds?: string[];
  /** Put the caret in the box when it shows. */
  autoFocus?: boolean;
  /** Told each change of the draft: the Calendar draws the task as it is
      written. */
  onDraftChanged?: (draft: TaskDraft) => void;
};

/** A new draft: empty, with what the box is given to start with. */
function makeDraft(
  given: AddTaskComposerProps["initialDraft"],
  defaultAssigneeIds: string[] = []
): TaskDraft {
  return {
    ...EMPTY_TASK_DRAFT,
    assigneeIds: defaultAssigneeIds,
    ...(typeof given === "function" ? given() : given),
  };
}

/**
 * The add-task row's state: the draft, which chip or section is open,
 * and what adding, dismissing and the step rows do. AddTaskComposer and
 * its parts (add-task-composer-parts.tsx) draw from it.
 */
export function useAddTaskComposer({
  inputId,
  placeholder,
  addLabel,
  minutesLabel,
  onSubmit,
  people,
  onEditPeople,
  assignEnabled = true,
  calendarEnabled = false,
  lists,
  defaultList,
  lang,
  t,
  uploadImageForList,
  resolveImageSrc,
  initialDraft,
  defaultAssigneeIds,
  autoFocus = false,
  onDraftChanged,
}: AddTaskComposerProps) {
  const textRef = React.useRef<HTMLInputElement | null>(null);
  const wrapperRef = React.useRef<HTMLDivElement | null>(null);
  const assignRef = React.useRef<HTMLButtonElement | null>(null);
  const listRef = React.useRef<HTMLButtonElement | null>(null);
  const durationChipRef = React.useRef<HTMLButtonElement | null>(null);
  const dueChipRef = React.useRef<HTMLButtonElement | null>(null);
  const notesChipRef = React.useRef<HTMLButtonElement | null>(null);
  const subtasksChipRef = React.useRef<HTMLButtonElement | null>(null);
  /** Pictures in the note still on their way up. Adding waits for them. */
  const notesUploading = React.useRef(0);
  /** Reads the note straight from the editor, pictures included. */
  const notesReadCurrent = React.useRef<(() => string) | null>(null);
  /** Add was pressed while a picture was still uploading. */
  const [notesWait, setNotesWait] = React.useState(false);
  const newSubtaskRef = React.useRef<HTMLInputElement | null>(null);
  const subtaskRefs = React.useRef(new Map<string, HTMLInputElement>());
  const subtaskAssignRefs = React.useRef(new Map<string, HTMLButtonElement>());

  const [assignOpen, setAssignOpen] = React.useState(false);
  const [listOpen, setListOpen] = React.useState(false);
  const [durationOpen, setDurationOpen] = React.useState(false);
  const [dueOpen, setDueOpen] = React.useState(false);
  const [notesOpen, setNotesOpen] = React.useState(false);
  const [subtasksOpen, setSubtasksOpen] = React.useState(false);
  /** The subtask row whose assign menu is up, by draft key. */
  const [subtaskAssignKey, setSubtaskAssignKey] = React.useState<string | null>(
    null
  );
  /** The subtask row still being typed, below the committed ones. */
  const [pendingSubtask, setPendingSubtask] = React.useState("");

  /*
    The draft lives here, not on the page. A keystroke then redraws this
    row and nothing else — held on the page it redrew every card on the
    board, which is what made typing a title feel slow.
  */
  /** The draft as the box last started it. Not changed since: see `open`. */
  const [startDraft, setStartDraft] = React.useState<TaskDraft>(() =>
    makeDraft(initialDraft, defaultAssigneeIds)
  );
  const [draft, onDraftChange] = React.useState<TaskDraft>(startDraft);
  /* A box on a list's tab adds to that list. On All it starts on the
     list it last added a task to, kept per device, or on no list; there
     the × puts the task on no list and forgets the list. */
  const onAll = defaultList == null;
  const [rememberedId, setRememberedId] = React.useState<string | null>(() =>
    onAll ? readLastAddList() : null
  );
  const defaultsKey = (defaultAssigneeIds ?? []).join(",");
  const startAgain = React.useCallback(() => {
    const fresh = makeDraft(initialDraft, defaultsKey ? defaultsKey.split(",") : []);
    setStartDraft(fresh);
    onDraftChange(fresh);
  }, [initialDraft, defaultsKey]);
  /* The people load after the box is drawn, so at first the reader is not
     known. A box nobody has used yet starts again once they are; one
     being used keeps what is in it. */
  const untouched = draft === startDraft;
  const untouchedRef = React.useRef(untouched);
  React.useInsertionEffect(() => {
    untouchedRef.current = untouched;
  });
  const startAgainRef = React.useRef(startAgain);
  React.useInsertionEffect(() => {
    startAgainRef.current = startAgain;
  });
  // Only on a change: run when the box is first drawn, it threw away
  // letters typed before the effect ran.
  const shownDefaultsRef = React.useRef(defaultsKey);
  React.useEffect(() => {
    if (shownDefaultsRef.current === defaultsKey) return;
    shownDefaultsRef.current = defaultsKey;
    if (untouchedRef.current) startAgainRef.current();
  }, [defaultsKey]);
  React.useEffect(() => {
    if (!autoFocus) return;
    const box = textRef.current;
    box?.focus();
    // After a name the box starts with, not before it.
    box?.setSelectionRange(box.value.length, box.value.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const draftChangedRef = React.useRef(onDraftChanged);
  React.useInsertionEffect(() => {
    draftChangedRef.current = onDraftChanged;
  });
  React.useEffect(() => {
    draftChangedRef.current?.(draft);
  }, [draft]);
  const patch = React.useCallback(
    (fields: Partial<TaskDraft>) =>
      onDraftChange((current) => ({ ...current, ...fields })),
    []
  );

  const hasText = draft.text.trim().length > 0;
  const hasDuration = draft.duration !== "";
  const hasNotes = !notesHtmlIsEmpty(draft.notes);
  const anyMenuOpen = assignOpen || listOpen || subtaskAssignKey !== null;
  /*
    The chips wait for the first letter. A focused, empty row stays a plain
    box — the row is for typing, and the chips are for what is typed.
    Once one holds a value, or a section or menu is up, they stay.
  */
  const open =
    hasText ||
    anyMenuOpen ||
    notesOpen ||
    subtasksOpen ||
    durationOpen ||
    dueOpen ||
    /* What the box starts with does not open a row that waits on the
       board (the Today column's due date): it opens once it is used. A
       box that opens with the caret in it, beside a Calendar day, shows
       it at once. */
    (draftHasExtras(draft) && (autoFocus || draft !== startDraft));

  const assignees = people.filter((person) =>
    draft.assigneeIds.includes(person.id)
  );
  const pickedList = draft.listId
    ? (lists.find((list) => list.id === draft.listId) ?? null)
    : null;
  // Every add box on All shows the same list: one remembering it tells the rest.
  React.useEffect(() => {
    if (!onAll) return;
    const onChange = () => setRememberedId(readLastAddList());
    window.addEventListener(LAST_ADD_LIST_EVENT, onChange);
    return () => window.removeEventListener(LAST_ADD_LIST_EVENT, onChange);
  }, [onAll]);
  const rememberedList = rememberedId
    ? (lists.find((list) => list.id === rememberedId) ?? null)
    : null;
  const targetList = pickedList ?? defaultList ?? (onAll ? rememberedList : null);

  /** On All, the × and "No list" in the menu: no list, and none kept. */
  const clearList = () => {
    patch({ listId: null });
    setRememberedId(null);
    writeLastAddList(null);
  };
  const targetIconId = resolveListIconId(targetList?.emoji);

  /**
   * Put the row away: what the chips held goes, and the row is a plain
   * box again. Only ever with no title typed — a title is work, and a
   * stray click must not lose it.
   */
  const dismiss = React.useCallback(() => {
    startAgain();
    setPendingSubtask("");
    setNotesOpen(false);
    setNotesWait(false);
    setSubtasksOpen(false);
    setDurationOpen(false);
    setDueOpen(false);
    setAssignOpen(false);
    setListOpen(false);
    setSubtaskAssignKey(null);
  }, [startAgain]);

  /** A box not used since it started is started again as it is entered: its day may be past. */
  const onTextFocus = () => {
    if (draft === startDraft) startAgain();
  };

  /* A click anywhere else, with nothing typed, puts the row away. The
     pickers live in portals outside the row; a click in one is not
     "elsewhere". */
  React.useEffect(() => {
    if (!open || hasText) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (wrapperRef.current?.contains(target)) return;
      if (
        (target as Element).closest?.(
          ".todo-menu-portal-root, .assign-menu-portal-root"
        )
      ) {
        return;
      }
      dismiss();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, hasText, dismiss]);

  /* Focus follows a section the moment it opens. */
  React.useEffect(() => {
    if (subtasksOpen) newSubtaskRef.current?.focus();
  }, [subtasksOpen]);

  /* The list menu closes on a click anywhere else, or on Escape. */
  React.useEffect(() => {
    if (!listOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (listRef.current?.contains(event.target as Node)) return;
      setListOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setListOpen(false);
        listRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [listOpen]);

  /*
    A picker hands the caret back to its own chip, not to the title: Tab
    then carries on to the next chip, so a task can be dressed from the
    keyboard in one pass. Cmd+Enter adds it from anywhere in the row.
  */
  function closeAssign() {
    setAssignOpen(false);
    assignRef.current?.focus();
  }

  function closeSubtaskAssign() {
    const key = subtaskAssignKey;
    setSubtaskAssignKey(null);
    if (key) subtaskRefs.current.get(key)?.focus();
  }

  function submit() {
    /*
      The note as the editor holds it, read from the editor itself: a
      picture that has just finished uploading may not have reached the
      draft through React yet, and a task added from the draft alone would
      go without it. And not at all while one is still uploading — it has
      nowhere to land once the row is cleared.
    */
    const notes = notesOpen
      ? (notesReadCurrent.current?.() ?? draft.notes)
      : draft.notes;
    if (notesUploading.current > 0 || pendingAttachments(notes) > 0) {
      setNotesOpen(true);
      setNotesWait(true);
      return;
    }
    setNotesWait(false);
    // The list the chip shows is the list the task goes on.
    const base: TaskDraft = { ...draft, notes, listId: targetList?.id ?? null };
    if (onAll && targetList) {
      setRememberedId(targetList.id);
      writeLastAddList(targetList.id);
    }
    const pending = pendingSubtask.trim();
    const final: TaskDraft = pending
      ? {
          ...base,
          subtasks: [
            ...base.subtasks,
            { key: newDraftKey(), text: pending, assigneeIds: [] },
          ],
        }
      : base;
    if (!final.text.trim()) return;
    setPendingSubtask("");
    setDurationOpen(false);
    setDueOpen(false);
    setNotesOpen(false);
    setSubtasksOpen(false);
    setAssignOpen(false);
    setListOpen(false);
    setSubtaskAssignKey(null);
    // Handed over first: what the box starts again with can depend on it.
    onSubmit(final);
    startAgain();
    textRef.current?.focus();
  }

  /* ----------------------------------------------------------- duration */

  const durationMinutes = hasDuration
    ? Number.parseInt(draft.duration, 10) || null
    : null;

  function closeDuration() {
    setDurationOpen(false);
    durationChipRef.current?.focus();
  }

  function closeDue() {
    setDueOpen(false);
    dueChipRef.current?.focus();
  }

  /* ----------------------------------------------------------- subtasks */

  function updateSubtask(key: string, fields: Partial<SubtaskDraft>) {
    onDraftChange((current) => ({
      ...current,
      subtasks: current.subtasks.map((row) =>
        row.key === key ? { ...row, ...fields } : row
      ),
    }));
  }

  function removeSubtask(key: string) {
    const index = draft.subtasks.findIndex((row) => row.key === key);
    onDraftChange((current) => ({
      ...current,
      subtasks: current.subtasks.filter((row) => row.key !== key),
    }));
    const previous = draft.subtasks[index - 1];
    if (previous) subtaskRefs.current.get(previous.key)?.focus();
    else textRef.current?.focus();
  }

  /** Enter on the new row: keep it, and start the next. */
  function commitPendingSubtask() {
    const text = pendingSubtask.trim();
    if (!text) return;
    onDraftChange((current) => ({
      ...current,
      subtasks: [
        ...current.subtasks,
        { key: newDraftKey(), text, assigneeIds: [] },
      ],
    }));
    setPendingSubtask("");
  }

  const subtaskCount =
    draft.subtasks.length + (pendingSubtask.trim() ? 1 : 0);

  return {
    onTextFocus,
    inputId,
    placeholder,
    addLabel,
    minutesLabel,
    onSubmit,
    people,
    onEditPeople,
    assignEnabled,
    calendarEnabled,
    lists,
    defaultList,
    lang,
    t,
    uploadImageForList,
    resolveImageSrc,
    initialDraft,
    autoFocus,
    textRef,
    wrapperRef,
    assignRef,
    listRef,
    durationChipRef,
    dueChipRef,
    notesChipRef,
    subtasksChipRef,
    notesUploading,
    notesReadCurrent,
    notesWait,
    setNotesWait,
    newSubtaskRef,
    subtaskRefs,
    subtaskAssignRefs,
    assignOpen,
    setAssignOpen,
    listOpen,
    setListOpen,
    durationOpen,
    setDurationOpen,
    dueOpen,
    setDueOpen,
    notesOpen,
    setNotesOpen,
    subtasksOpen,
    setSubtasksOpen,
    subtaskAssignKey,
    setSubtaskAssignKey,
    pendingSubtask,
    setPendingSubtask,
    draft,
    onDraftChange,
    patch,
    hasText,
    hasDuration,
    hasNotes,
    anyMenuOpen,
    open,
    assignees,
    pickedList,
    targetList,
    onAll,
    clearList,
    targetIconId,
    dismiss,
    closeAssign,
    closeSubtaskAssign,
    submit,
    durationMinutes,
    closeDuration,
    closeDue,
    updateSubtask,
    removeSubtask,
    commitPendingSubtask,
    subtaskCount,
  };
}

export type AddTaskComposerModel = ReturnType<typeof useAddTaskComposer>;

/** The list a box on All last added a task to, kept per device. */
const LAST_ADD_LIST_KEY = "redd-plan-todo-add-list";
const LAST_ADD_LIST_EVENT = "todo-add-list-changed";

function readLastAddList(): string | null {
  try {
    return typeof window === "undefined" ? null : localStorage.getItem(LAST_ADD_LIST_KEY);
  } catch {
    return null;
  }
}

function writeLastAddList(id: string | null) {
  try {
    if (id) localStorage.setItem(LAST_ADD_LIST_KEY, id);
    else localStorage.removeItem(LAST_ADD_LIST_KEY);
  } catch {
    /* private mode */
  }
  window.dispatchEvent(new Event(LAST_ADD_LIST_EVENT));
}
