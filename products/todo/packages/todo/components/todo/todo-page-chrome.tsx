"use client";

/*
 * The title bar, the group and list tab rows, and the search row with the people filter.
 *
 * Part of TodoPage's markup, moved out of TodoPage.tsx. Each function takes
 * the page's model (`m`, from useTodoPage) and reads the names it needs
 * from it. The JSX is TodoPage's own, word for word.
 */

import { SearchInput } from "@/components/todo/search-input";
import { Plus } from "lucide-react";

import { HoverRow } from "@/components/todo/hover-row";
import { todoHost } from "@/lib/todo/host";
import { TodoPersonAvatar } from "@/components/todo/TodoPeopleEditor";
import { ViewSwitcher } from "@/components/todo/ViewSwitcher";
import {
  FocusModeIcon,
  HeartIcon,
  ListsIcon,
  PlanViewIcon,
  SettingsGearIcon,
} from "@/components/todo/task-icons";
import {
  renderAllListTab,
  renderEverythingGroupTab,
  renderGroupTab,
  renderListTab,
} from "@/components/todo/todo-list-chrome";
import { hasEverythingGroup, isEverythingGroup } from "@/lib/todo/list-scope";
import type { TodoPageModel } from "@/components/todo/use-todo-page";
import { toggleId } from "@/lib/todo/task-helpers";
import { firstNameOf } from "@/lib/todo/people";

export function renderTitleBar(m: TodoPageModel) {
  const { OfflineStatusPill } = todoHost();
  const {
    isOffline,
    pendingOpsCount,
    isSyncing,
    syncOfflineOps,
    syncError,
    view,
    setView,
    focusMode,
    setFocusMode,
    setSettingsOpen,
    kanbanEnabled,
    planEnabled,
    t,
  } = m;
  return (
    <div className="title-bar" data-tauri-drag-region="deep">
      <div className="title-bar-toolbar">
        <button
          type="button"
          className={`title-bar-focus-btn${focusMode ? " active" : ""}`}
          title={focusMode ? t("exitFocusMode") : t("focusMode")}
          aria-pressed={focusMode}
          onClick={() => {
            setFocusMode((v) => !v);
          }}
        >
          <FocusModeIcon on={focusMode} />
        </button>
        {/* The board has no favourites view, so it has no switch —
            unless the Planner View is on, which needs a way there and
            back. */}
        {!kanbanEnabled || planEnabled ? (
          <ViewSwitcher
            active={view}
            onSelect={setView}
            items={[
              { id: "lists" as const, title: t("listsView"), icon: <ListsIcon /> },
              ...(!kanbanEnabled
                ? [
                    {
                      id: "favourites" as const,
                      title: t("favouritesView"),
                      icon: <HeartIcon size={16} filled />,
                    },
                  ]
                : []),
              ...(planEnabled
                ? [
                    {
                      id: "plan" as const,
                      title: t("enablePlanMode"),
                      icon: <PlanViewIcon />,
                    },
                  ]
                : []),
            ]}
          />
        ) : null}
        <OfflineStatusPill
          isOffline={isOffline}
          pendingOpsCount={pendingOpsCount}
          isSyncing={isSyncing}
          onRetry={() => void syncOfflineOps()}
          lastError={syncError}
        />
        <button
          className="title-bar-settings-btn"
          title={t("settingsTooltip")}
          onClick={() => setSettingsOpen(true)}
        >
          <SettingsGearIcon />
        </button>
      </div>
    </div>
  );
}

export function renderGroupsRow(m: TodoPageModel) {
  const {
    view,
    focusMode,
    groupsEnabled,
    groupsRowRef,
    groupsForRender,
    groupsSorted,
    openCreateGroupModal,
    t,
  } = m;
  return (
    view === "lists" && groupsEnabled && !focusMode ? (
      <HoverRow className="groups-container" style={{ display: "flex" }}>
        <div className="groups" ref={groupsRowRef} style={{ display: "flex" }}>
          {hasEverythingGroup(groupsEnabled, groupsSorted) ? renderEverythingGroupTab(m) : null}
          {groupsForRender.map((group) => renderGroupTab(m, group))}
          <button
            className="add-group-btn"
            title={t("addNewGroup")}
            onClick={openCreateGroupModal}
          >
            <Plus size={16} strokeWidth={2} aria-hidden />
          </button>
        </div>
      </HoverRow>
    ) : null
  );
}

export function renderTabsRow(m: TodoPageModel) {
  const {
    view,
    focusMode,
    tabsRowRef,
    lists,
    activeGroup,
    openCreateListModal,
    t,
  } = m;
  // Everything has the plain row: All, then every list, group by group.
  // A list is made in a group, so the + is in each group, not here.
  const canAddList = !isEverythingGroup(activeGroup);
  return (
    view === "lists" && !focusMode ? (
      <HoverRow className="tabs-container">
        <div className="tabs" ref={tabsRowRef}>
          {lists.length > 1 ? renderAllListTab(m) : null}
          {lists.map((list) => renderListTab(m, list))}
          {canAddList ? (
            <button
              className="add-tab-btn-subtle"
              title={t("addNewTab")}
              onClick={openCreateListModal}
            >
              <Plus size={16} strokeWidth={2} aria-hidden />
            </button>
          ) : null}
        </div>
      </HoverRow>
    ) : null
  );
}

export function renderListSearch(m: TodoPageModel) {
  const {
    view,
    assigneeFilterIds,
    setAssigneeFilterIds,
    choosePeopleScope,
    searchRevealed,
    setSearchRevealed,
    searchQuery,
    setSearchQuery,
    setSearchListId,
    searchInputRef,
    listSearchRef,
    draggingPersonId,
    personDragRef,
    filterRowRef,
    suppressPersonClickUntil,
    t,
    revealSearch,
    navigateToList,
    searchGroups,
    selectedSearchGroup,
    otherListSearchHits,
    openTasks,
    assigneeFilterPeople,
    hasMe,
    scope,
    myOpenCount,
    boardTasks,
  } = m;
  /* Every face, the reader's too: picking them with someone else shows
     the two together (see tasksInScope). */
  const facePeople = assigneeFilterPeople;
  /** Faces picked under Everyone: its half then says whose. */
  const picked = scope === "everyone" && assigneeFilterIds.length > 0;
  return (
    <div
      id="list-search"
      ref={listSearchRef}
      className={`list-search${
        (view === "favourites" && searchGroups.length > 0) ||
        otherListSearchHits.length > 0
          ? " has-tabs"
          : ""
      }${
        assigneeFilterPeople.length > 0 ? " has-assignee-filter" : ""
      }`}
    >
      <div className="list-search-row">
        {hasMe ? (
          /* Mine or everyone (the design's "18d"): a two-way switch, and
             the faces only on "everyone", the reader's among them. With a
             face picked, the Everyone half says whose and how many, and
             a click on it shows everyone again. */
          <div
            className="board-people-scope"
            role="group"
            aria-label={t("filterByAssignee")}
          >
            <button
              type="button"
              className={`board-people-scope-btn${scope === "mine" ? " active" : ""}`}
              aria-pressed={scope === "mine"}
              onClick={() => choosePeopleScope("mine")}
            >
              {t("myTasks")}
              <span className="board-people-scope-count">{myOpenCount}</span>
            </button>
            <button
              type="button"
              className={`board-people-scope-btn${scope === "everyone" ? " active" : ""}`}
              aria-pressed={scope === "everyone"}
              onClick={() =>
                picked ? setAssigneeFilterIds([]) : choosePeopleScope("everyone")
              }
            >
              {picked
                ? assigneeFilterIds.length === 1
                  ? firstNameOf(assigneeFilterPeople.find((p) => p.id === assigneeFilterIds[0])?.name ?? "")
                  : t("filterPeopleCount").replace("{n}", String(assigneeFilterIds.length))
                : t("filterEveryone")}
              <span className="board-people-scope-count">
                {picked ? boardTasks.length : openTasks.length}
              </span>
            </button>
          </div>
        ) : null}
        {facePeople.length > 0 && (!hasMe || scope === "everyone") ? (
          <div
            className={`board-assignee-filter${hasMe ? " after-scope" : ""}`}
            role="group"
            aria-label={t("filterByAssignee")}
            ref={filterRowRef}
          >
            {hasMe ? null : (
              <button
                type="button"
                className={`board-assignee-filter-btn${
                  assigneeFilterIds.length === 0 ? " active" : ""
                }`}
                onClick={() => setAssigneeFilterIds([])}
              >
                {t("filterEveryone")}
              </button>
            )}
            {facePeople.map((person) => (
              <button
                key={person.id}
                type="button"
                className={`board-assignee-filter-btn is-person${
                  assigneeFilterIds.includes(person.id) ? " active" : ""
                }${
                  assigneeFilterIds.length > 0 && !assigneeFilterIds.includes(person.id) ? " is-dimmed" : ""
                }${draggingPersonId === person.id ? " dragging" : ""}`}
                title={person.name}
                aria-label={person.name}
                aria-pressed={assigneeFilterIds.includes(person.id)}
                data-person-id={person.id}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  // The chip is the handle, so the guard the tabs use
                  // against dragging by their controls cannot apply.
                  personDragRef.current = {
                    personId: person.id,
                    startX: e.clientX,
                    startY: e.clientY,
                    started: false,
                  };
                }}
                onClick={() => {
                  // A drag ends over a chip and would otherwise also
                  // turn its filter on.
                  if (Date.now() < suppressPersonClickUntil.current) return;
                  // Each face is a toggle: on, off, and any number at once.
                  // With none on, the board is everyone's again.
                  setAssigneeFilterIds((ids) => toggleId(ids, person.id));
                }}
              >
                <TodoPersonAvatar
                  name={person.name}
                  colour={person.colour}
                  photoUrl={person.photoUrl}
                  size={26}
                />
                {/* The face alone: the name is its tooltip. */}
              </button>
            ))}
          </div>
        ) : null}
        {/* An icon until it is opened; then a field that takes the
            rest of the row. */}
        <div
          className={`list-search-inner${searchRevealed ? " open" : ""}`}
          onMouseDown={(e) => {
            if (searchRevealed) return;
            e.preventDefault();
            revealSearch();
          }}
        >
          <button
            type="button"
            className="list-search-toggle"
            aria-label={t("listSearchPlaceholder")}
            aria-expanded={searchRevealed}
            tabIndex={searchRevealed ? -1 : 0}
            onClick={() => {
              if (searchRevealed) searchInputRef.current?.focus();
              else revealSearch();
            }}
          >
            <svg className="list-search-icon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </button>
          <SearchInput
            ref={searchInputRef}
            type="text"
            className="list-search-input"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder={t("listSearchPlaceholder")}
            value={searchQuery}
            tabIndex={searchRevealed ? 0 : -1}
            onFocus={() => setSearchRevealed(true)}
            onChange={setSearchQuery}
          />
        </div>
        {m.boardExtension?.renderToolbar({ allTab: m.isAllListsView }) ?? null}
      </div>
      {view === "favourites" && searchGroups.length > 0 ? (
        <div className="list-search-tabs" role="tablist">
          {searchGroups.map((group) => {
            const selected =
              group.list.id === selectedSearchGroup?.list.id;
            return (
              <button
                key={group.list.id}
                type="button"
                className={`list-search-tab ${selected ? "active" : ""}`}
                role="tab"
                aria-selected={selected}
                onClick={() => {
                  setSearchListId(group.list.id);
                  searchInputRef.current?.focus();
                }}
              >
                <span className="list-search-tab-name">
                  {group.list.name}
                </span>
                <span className="list-search-tab-count">
                  {group.tasks.length}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
      {view === "lists" && otherListSearchHits.length > 0 ? (
        <div className="list-search-tabs" role="tablist">
          {otherListSearchHits.map((group) => (
            <button
              key={group.list.id}
              type="button"
              className="list-search-tab"
              role="tab"
              onClick={() => {
                navigateToList(group.list.id);
                setSearchListId(group.list.id);
                searchInputRef.current?.focus();
              }}
            >
              <span className="list-search-tab-name">
                {group.list.name}
              </span>
              <span className="list-search-tab-count">
                {group.tasks.length}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
