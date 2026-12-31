"use client";

/*
 * What the page draws over itself: the list and group dialog, the people
 * editor, the question before a delete, Settings, the Today session and the
 * undo note.
 *
 * Part of TodoPage's markup, moved out of TodoPage.tsx. Each function takes
 * the page's model (`m`, from useTodoPage) and reads the names it needs
 * from it. The JSX is TodoPage's own, word for word.
 */

import type { DeletedListTask, DeletedTodoList } from "@/lib/todo/store";
import { Trash2 } from "lucide-react";

import { CloseOnEscape } from "@/components/todo/CloseOnEscape";
import { ListAppearancePicker } from "@/components/todo/ListAppearancePicker";
import { TodayFocusSession } from "@/components/todo/TodayFocusSession";
import { TodoPeopleEditor } from "@/components/todo/TodoPeopleEditor";
import { TodoSelect } from "@/components/todo/TodoSelect";
import { TodoSettingsModal } from "@/components/todo/TodoSettingsModal";
import { renderNotesEditor } from "@/components/todo/todo-task-overlay";
import { taskCardChrome, stepParentLine } from "@/components/todo/todo-task-card";
import type { TodoPageModel } from "@/components/todo/use-todo-page";
import { queueWithAdded, sessionTasksFromBoard } from "@/lib/todo/session-queue";
import { COLOR_SWATCHES } from "@/lib/todo/tab-colours";
import { FOCUS_SWITCH_REQUEST_MESSAGE, type TodoList, type TodoTask } from "@/lib/todo/types";

/**
 * The rows of a Google or Microsoft list picker. With more than one
 * account, each row says which account the list is in.
 */
function serviceListOptions(
  lists: { id: string; name: string; account: string }[],
  taken: Set<string>
) {
  const many = new Set(lists.map((l) => l.account)).size > 1;
  return lists
    .filter((l) => !taken.has(l.id))
    .map((l) => ({
      value: l.id,
      label: many ? `${l.name} (${l.account})` : l.name,
    }));
}

/**
 * The Google or Microsoft lists that another list of the board is linked
 * to. The picker leaves them out: one such list goes with one list here.
 * With two, a new task from there shows in one of them only. The store
 * refuses the second link too (google-link.ts, microsoft-link.ts).
 */
function takenServiceLists(
  lists: TodoList[],
  editedId: string | undefined,
  key: "googleListId" | "microsoftListId"
): Set<string> {
  return new Set(
    lists.filter((l) => l.id !== editedId && l[key]).map((l) => l[key] as string)
  );
}

export function renderListDialog(m: TodoPageModel) {
  const {
    listModal,
    setListModal,
    modalName,
    setModalName,
    modalColour,
    setModalColour,
    modalEmoji,
    setModalEmoji,
    bcProjects,
    bcTodolists,
    remindersLists,
    modalBcProjectId,
    modalBcListId,
    modalRemindersListId,
    githubConfigured,
    githubRepos,
    modalGithubRepo,
    googleAccount,
    googleLists,
    modalGoogleListId,
    selectGoogleList,
    microsoftAccount,
    microsoftLists,
    modalMicrosoftListId,
    selectMicrosoftList,
    importingGroup,
    state,
    bcConnected,
    remindersConnected,
    t,
    selectBcProject,
    selectBcList,
    selectRemindersList,
    selectGithubRepo,
    submitListModal,
    lists,
    groupsSorted,
    removeList,
    removeGroup,
  } = m;
  // The list that the dialog changes keeps its own link in the picker.
  const editedListId =
    listModal?.mode === "rename" && listModal.kind === "list" ? listModal.list.id : undefined;
  // The same delete as the tab's ×, where the tab has one.
  const remove =
    listModal?.mode !== "rename"
      ? null
      : listModal.kind === "list"
        ? lists.length > 1 ? () => removeList(listModal.list) : null
        : groupsSorted.length > 1 ? () => removeGroup(listModal.group) : null;
  return (
    listModal ? (
      <div
        id="tab-name-modal"
        className="modal-overlay"
        onClick={(e) => {
          if (e.target === e.currentTarget && !importingGroup) setListModal(null);
        }}
      >
        <CloseOnEscape onEscape={() => !importingGroup && setListModal(null)} />
        <div className="modal-content">
          {remove ? (
            <button
              type="button"
              className="modal-delete-btn"
              title={listModal.kind === "list" ? t("deleteList") : t("deleteGroup")}
              aria-label={listModal.kind === "list" ? t("deleteList") : t("deleteGroup")}
              onClick={() => {
                setListModal(null);
                remove();
              }}
            >
              <Trash2 size={16} aria-hidden />
            </button>
          ) : null}
          <h3>
            {listModal.kind === "group"
              ? listModal.mode === "create"
                ? t("enterGroupName")
                : t("editGroup")
              : listModal.mode === "create"
                ? t("enterListName")
                : t("renameList")}
          </h3>
          <input
            autoFocus
            type="text"
            id="tab-name-input"
            placeholder={listModal.kind === "group" ? "My Group" : "My to-do list"}
            maxLength={50}
            value={modalName}
            disabled={importingGroup}
            onChange={(e) => setModalName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void submitListModal();
            }}
          />
          {listModal.kind === "list" ? (
            <ListAppearancePicker
              emoji={modalEmoji}
              colour={modalColour}
              onEmojiChange={setModalEmoji}
              onColourChange={setModalColour}
              emojiLabel={t("listEmoji")}
              colourLabel={t("listColour")}
              logosLabel={t("listIconLogos")}
              uploadLabel={t("listIconUpload")}
              uploadFailedLabel={t("pictureAddFailed")}
            />
          ) : (
            <div className="tab-color-selection">
              <div className="bc-label">{t("tabColor")}</div>
              <div className="color-swatches">
                <button
                  type="button"
                  className={`color-swatch ${modalColour === "" ? "selected" : ""}`}
                  data-color=""
                  title="None"
                  onClick={() => setModalColour("")}
                />
                {COLOR_SWATCHES.map((swatch) => (
                  <button
                    key={swatch.key}
                    type="button"
                    className={`color-swatch ${modalColour === swatch.key ? "selected" : ""}`}
                    data-color={swatch.key}
                    title={swatch.title}
                    style={{ backgroundColor: swatch.display }}
                    onClick={() => setModalColour(swatch.key)}
                  />
                ))}
                <label
                  className={`color-swatch color-swatch-custom ${
                    modalColour.startsWith("#") ? "selected" : ""
                  }`}
                  data-color="custom"
                  title="Custom color"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10" />
                    <path d="M12 8v8" />
                    <path d="M8 12h8" />
                  </svg>
                  <input
                    type="color"
                    id="custom-color-input"
                    aria-label="Custom tab color"
                    value={
                      modalColour.startsWith("#") ? modalColour : "#2a9d8f"
                    }
                    onChange={(e) => setModalColour(e.target.value)}
                  />
                </label>
              </div>
            </div>
          )}
          {(listModal.kind === "list" ||
            (listModal.kind === "group" && listModal.mode === "create")) &&
          bcConnected ? (
            <div className="basecamp-selection">
              <div className="bc-label">{t("basecampProject")}</div>
              <TodoSelect
                aria-label={t("basecampProject")}
                value={modalBcProjectId}
                disabled={importingGroup}
                placeholder={t("selectBasecampProject")}
                options={bcProjects.map((p) => ({
                  value: p.id,
                  label: p.name,
                }))}
                onChange={(id) => void selectBcProject(id)}
              />
              {listModal.kind === "list" && modalBcProjectId ? (
                <>
                  <div className="bc-label">Basecamp List</div>
                  <TodoSelect
                    aria-label="Basecamp List"
                    value={modalBcListId}
                    placeholder={t("selectList")}
                    options={bcTodolists.map((l) => ({
                      value: l.id,
                      label: l.name,
                    }))}
                    onChange={selectBcList}
                  />
                </>
              ) : null}
            </div>
          ) : null}
          {listModal.kind === "list" && remindersConnected ? (
            <div className="basecamp-selection">
              <div className="bc-label">{t("appleReminders")}</div>
              <TodoSelect
                aria-label={t("appleReminders")}
                value={modalRemindersListId}
                placeholder={t("selectList")}
                options={remindersLists.map((l) => ({
                  value: l.id,
                  label: l.groupName ? `${l.groupName} — ${l.name}` : l.name,
                }))}
                onChange={selectRemindersList}
              />
            </div>
          ) : null}
          {listModal.kind === "list" && githubConfigured ? (
            <div className="basecamp-selection">
              <div className="bc-label">{t("githubRepository")}</div>
              <TodoSelect
                aria-label={t("githubRepository")}
                value={modalGithubRepo}
                // The first row is "none": choosing it unlinks the list.
                placeholder={t("notLinked")}
                options={
                  // A linked repository the app can no longer see still shows.
                  [...new Set([...githubRepos, modalGithubRepo].filter(Boolean))].map(
                    (repo) => ({ value: repo, label: repo })
                  )
                }
                onChange={selectGithubRepo}
              />
              {modalGithubRepo ? (
                <div className="bc-hint">{t("githubRepositoryHint")}</div>
              ) : null}
            </div>
          ) : null}
          {listModal.kind === "list" && googleAccount ? (
            <div className="basecamp-selection">
              <div className="bc-label">{t("googleTasksList")}</div>
              <TodoSelect
                aria-label={t("googleTasksList")}
                value={modalGoogleListId}
                // The first row is "none": choosing it unlinks the list.
                placeholder={t("notLinked")}
                options={serviceListOptions(googleLists, takenServiceLists(state.lists, editedListId, "googleListId"))}
                onChange={selectGoogleList}
              />
              {modalGoogleListId ? (
                <div className="bc-hint">{t("googleTasksListHint")}</div>
              ) : null}
            </div>
          ) : null}
          {listModal.kind === "list" && microsoftAccount ? (
            <div className="basecamp-selection">
              <div className="bc-label">{t("microsoftTasksList")}</div>
              <TodoSelect
                aria-label={t("microsoftTasksList")}
                value={modalMicrosoftListId}
                // The first row is "none": choosing it unlinks the list.
                placeholder={t("notLinked")}
                options={serviceListOptions(microsoftLists, takenServiceLists(state.lists, editedListId, "microsoftListId"))}
                onChange={selectMicrosoftList}
              />
              {modalMicrosoftListId ? (
                <div className="bc-hint">{t("microsoftTasksListHint")}</div>
              ) : null}
            </div>
          ) : null}
          <div className="modal-buttons">
            <button
              className="modal-btn cancel-btn"
              disabled={importingGroup}
              onClick={() => setListModal(null)}
            >
              {t("cancel")}
            </button>
            <button
              className="modal-btn create-btn"
              disabled={importingGroup}
              onClick={() => void submitListModal()}
            >
              {importingGroup
                ? t("importing")
                : listModal.kind === "group" &&
                    listModal.mode === "create" &&
                    modalBcProjectId
                  ? t("importListsFromProject")
                  : listModal.mode === "create"
                    ? listModal.kind === "group"
                      ? t("createGroup")
                      : t("create")
                    : t("save")}
            </button>
          </div>
        </div>
      </div>
    ) : null
  );
}

export function renderPeopleEditor(m: TodoPageModel) {
  const {
    state,
    markMe,
    peopleEditorOpen,
    setPeopleEditorOpen,
    standalone,
    t,
    mePersonIds,
    searchPeopleCandidates,
    addBoardPerson,
    setPersonPhoto,
    setPersonGithubLogin,
    removeBoardPerson,
  } = m;
  return (
    <TodoPeopleEditor
      open={peopleEditorOpen}
      people={state.people}
      t={t}
      onClose={() => setPeopleEditorOpen(false)}
      onAdd={addBoardPerson}
      onRemove={removeBoardPerson}
      onSearch={searchPeopleCandidates}
      onSetPhoto={setPersonPhoto}
      // Only where a list is on GitHub: elsewhere the field means nothing.
      onSetGithubLogin={
        state.lists.some((l) => l.githubRepo) ? setPersonGithubLogin : undefined
      }
      meIds={mePersonIds}
      // In the planner the login says who the reader is.
      onSetMe={standalone ? markMe : undefined}
    />
  );
}

export function renderConfirmDialog(m: TodoPageModel) {
  const {
    confirmModal,
    setConfirmModal,
    t,
  } = m;
  return (
    confirmModal ? (
      <div
        id="confirm-modal"
        className="modal-overlay"
        onClick={(e) => {
          if (e.target === e.currentTarget) setConfirmModal(null);
        }}
      >
        <CloseOnEscape onEscape={() => setConfirmModal(null)} />
        <div className="modal-content">
          <h3>{confirmModal.title}</h3>
          <p className="settings-desc" style={{ marginBottom: 20, lineHeight: 1.5 }}>
            {confirmModal.message}
          </p>
          <div className="modal-buttons">
            <button
              autoFocus
              className="modal-btn cancel-btn"
              onClick={() => setConfirmModal(null)}
            >
              {t("cancel")}
            </button>
            <button
              className={`modal-btn ${confirmModal.danger ? "delete-confirm-btn" : "create-btn"}`}
              onClick={() => {
                const action = confirmModal.onConfirm;
                setConfirmModal(null);
                action();
              }}
            >
              {confirmModal.confirmLabel}
            </button>
          </div>
        </div>
      </div>
    ) : null
  );
}

export function renderSettings(m: TodoPageModel) {
  const {
    appVersion,
    somedayEnabled,
    assignEnabled,
    focusTimerAlways,
    compactCards,
    changeCompactCards,
    settingsOpen,
    setSettingsOpen,
    kanbanEnabled,
    planEnabled,
    groupsEnabled,
    lang,
    theme,
    zoom,
    t,
    handleGroupsEnabledChange,
    exportData,
    importData,
    changeLang,
    changeTheme,
    changeZoom,
    changeKanbanEnabled,
    changeSomedayEnabled,
    changeAssignEnabled,
    changeFocusTimerAlways,
    changePlanEnabled,
  } = m;
  return (
    settingsOpen ? (
      <TodoSettingsModal
        t={t}
        lang={lang}
        onLangChange={changeLang}
        theme={theme}
        onThemeChange={changeTheme}
        zoom={zoom}
        onZoomChange={changeZoom}
        onExport={exportData}
        onImport={importData}
        onClose={() => setSettingsOpen(false)}
        appVersion={appVersion}
        kanbanEnabled={kanbanEnabled}
        onKanbanEnabledChange={changeKanbanEnabled}
        somedayEnabled={somedayEnabled}
        onSomedayEnabledChange={changeSomedayEnabled}
        assignEnabled={assignEnabled}
        onAssignEnabledChange={changeAssignEnabled}
        focusTimerAlways={focusTimerAlways}
        onFocusTimerAlwaysChange={changeFocusTimerAlways}
        compactCards={compactCards}
        onCompactCardsChange={changeCompactCards}
        groupsEnabled={groupsEnabled}
        onGroupsEnabledChange={handleGroupsEnabledChange}
        planEnabled={planEnabled}
        onPlanEnabledChange={changePlanEnabled}
        calendarOnly={m.calendarOnly}
        loadDeletedLists={async () =>
          ((await m.api("/api/todo/lists/deleted", "GET")) as { lists: DeletedTodoList[] }).lists
        }
        loadDeletedListTasks={async (id) =>
          (
            (await m.api(`/api/todo/lists/deleted?id=${encodeURIComponent(id)}`, "GET")) as {
              tasks: DeletedListTask[];
            }
          ).tasks
        }
        onRestoreList={async (id) => {
          await m.api("/api/todo/lists/deleted", "POST", { id });
          await m.refresh();
        }}
        onDeleteListForever={async (id) => {
          await m.api(`/api/todo/lists/deleted?id=${encodeURIComponent(id)}`, "DELETE");
        }}
      />
    ) : null
  );
}

export function renderTodaySession(m: TodoPageModel) {
  const {
    state,
    focusTimerAlways,
    sessionIds,
    setSessionIds,
    t,
    mutateTask,
    uncompleteSessionTask,
    skipSessionTask,
    reorderSessionTasks,
    addSessionTask,
    boardColumns,
    toggleNotes,
    subtasksByTask,
    toggleSubtaskDone,
    activeFocusTaskIds,
    focusChannelRef,
  } = m;
  /*
    Skip moves the session on to the next task, and a focus window on the
    skipped task moves on with it. Not when the next task has a window of
    its own already: two windows would show one task.
  */
  const sessionTasks = sessionIds
    ? sessionTasksFromBoard(sessionIds, boardColumns.today, state.tasks)
    : [];
  const skip = (task: TodoTask) => {
    skipSessionTask(task);
    const next = sessionTasks.find((other) => !other.completed && other.id !== task.id);
    if (!next || !activeFocusTaskIds.has(task.id) || activeFocusTaskIds.has(next.id)) return;
    focusChannelRef.current?.postMessage({
      type: FOCUS_SWITCH_REQUEST_MESSAGE,
      taskId: task.id,
      task: next,
    });
  };
  return (
    sessionIds ? (
      <TodayFocusSession
        tasks={sessionTasks}
        t={t}
        lang={m.lang}
        timerAlways={focusTimerAlways}
        subtasksOf={(taskId) => subtasksByTask.get(taskId) ?? []}
        renderChrome={(task, now) => ({
          ...taskCardChrome(m, task, now ? "now" : "session"),
          // A step says whose step it is, as on the board; a task, nothing.
          parentLine: stepParentLine(m, task),
        })}
        handlers={{
          onComplete: (task) => {
            // A step is ticked as a step, as on the board.
            if (task.parentTaskId) toggleSubtaskDone(task);
            else void mutateTask(task.id, { completed: true });
            // A task that came into Today during the session is in the
            // queue too, so it shows with the finished ones.
            setSessionIds((ids) => (ids?.includes(task.id) ? ids : queueWithAdded(ids, task.id)));
          },
          onUncomplete: uncompleteSessionTask,
          onToggleNotes: toggleNotes,
          onOpenDetails: (task: TodoTask) => m.openTaskOverlay(task),
          // Opened from "Notes ▾" in the session, which also closes it.
          renderNotes: (task: TodoTask) => renderNotesEditor(m, task, { chevron: true }),
          isNotesOpen: (task: TodoTask) => m.openNotesTaskId === task.id && !m.notesExpanded,
          onSetDuration: (task, minutes) =>
            void mutateTask(task.id, { expectedDurationMinutes: minutes }),
          onSkip: skip,
          onReorder: reorderSessionTasks,
          onAddTask: (text, durationMinutes) =>
            void addSessionTask(text, durationMinutes),
          onPersistTime: (taskId, totalSeconds) =>
            void mutateTask(taskId, { timeSpentSeconds: totalSeconds }),
          onEditText: (task, text) => void mutateTask(task.id, { text }),
          onToggleSubtask: toggleSubtaskDone,
          peopleOf: (ids) =>
            ids
              .map((id) => m.peopleById.get(id))
              .filter((p): p is NonNullable<typeof p> => Boolean(p)),
          subtaskFocus: m.nativeShell
            ? {
                isActive: (subtask) => activeFocusTaskIds.has(subtask.id),
                toggle: (subtask) => m.toggleTaskFocusPopout(subtask),
              }
            : undefined,
          onExit: () => setSessionIds(null),
        }}
      />
    ) : null
  );
}

export function renderUndoNote(m: TodoPageModel) {
  const {
    undoState,
    setUndoState,
    lastUndoRef,
    t,
  } = m;
  return (
    undoState ? (
      <div className="undo-toast">
        <span>{undoState.message}</span>
        <button
          className="undo-btn"
          onClick={() => {
            const restore = undoState.restore;
            lastUndoRef.current = null;
            setUndoState(null);
            restore();
          }}
        >
          {t("undo")}
        </button>
        <button className="close-undo-btn" onClick={() => setUndoState(null)}>
          ×
        </button>
      </div>
    ) : null
  );
}
