/**
 * The Event and To-Do tabs of the Calendar's new-item card: the words typed
 * in one are there in the other. Every name is invented.
 */

import { installDom } from "./mounted-dom.mjs";
import { check, suite } from "./harness.mjs";

installDom();

suite(async () => {
  window.__TODO_PRODUCT_FLAVOR__ = "standalone";
  const React = await import("react");
  const { $, $$, click, mountPage, press, typeInto, until } = await import("./page-walk.mjs");
  const { makeT } = await import("@/lib/todo/i18n");
  const { CalendarEventPopover } = await import("@/components/todo/CalendarEventPopover");
  const { CalendarTodoCreator } = await import("@/components/todo/todo-calendar-popover");
  const added = [];
  // The task the calendar draws while it is written.
  let drawn = null;
  window.PlanModule = {
    setTaskDraft(draft) {
      drawn = draft;
    },
  };
  const positions = [];
  let answer = () => {};
  let closed = 0;
  let cards = 0;
  const m = {
    state: {
      people: [],
      tasks: [{ id: "old", text: "Sort the post", dueOn: "2028-12-28", completed: false, position: 4 }],
    },
    assignEnabled: false,
    setPeopleEditorOpen() {},
    setCalendarCard() {
      cards += 1;
    },
    lang: "en",
    t: makeT("en"),
    listsSorted: [],
    mutateTask: async () => {},
    // The server answers only when the test says so.
    addTask: (_column, draft, position) => {
      added.push(draft);
      positions.push(position);
      return new Promise((resolve) => {
        answer = () => resolve("new-task");
      });
    },
  };
  mountPage(CalendarEventPopover, {
    state: {
      mode: "create",
      dateKey: "2028-12-28",
      startMinutes: null,
      isAllDay: true,
      anchor: { left: 100, top: 100, right: 200, bottom: 120, width: 100, height: 20 },
    },
    accounts: [
      {
        email: "sam@example.org",
        calendars: [{ id: "home", name: "Home", primary: true, writable: true }],
      },
    ],
    loadingAccounts: false,
    calendarDefaults: null,
    renderCreateTodo: (request, onClose) =>
      React.createElement(CalendarTodoCreator, { m, request, onDone: onClose }),
    onClose() {
      closed += 1;
    },
    onCreate: async () => ({}),
    onDraftChange() {},
    onOptimisticUpsert: () => true,
    onOptimisticRemove() {},
    onBackgroundSync() {},
  });
  const tab = (name) => $$(".cal-ev-kind-tab").find((el) => el.textContent === name);
  const eventTitle = () => $(".cal-ev-title-input");
  const todoName = () => $("input.task-composer-input");

  check("the event form shows", await until(() => Boolean(eventTitle())));
  typeInto(eventTitle(), "Renew the badge");
  typeInto($(".cal-ev-notes"), "Bring the old one");

  click(tab("To-Do"));
  check("To-Do keeps the event's words as its name", await until(() => todoName()?.value === "Renew the badge"), todoName()?.value);

  typeInto(todoName(), "Renew the door badge");
  click(tab("Event"));
  check("Event keeps the to-do's name", await until(() => eventTitle()?.value === "Renew the door badge"), eventTitle()?.value);

  click(tab("To-Do"));
  await until(() => todoName()?.value === "Renew the door badge");
  check("the calendar draws the task as it is written", await until(() => drawn?.name === "Renew the door badge"), drawn?.name);
  press(todoName(), "Enter");
  check("Enter adds the to-do", await until(() => added.length === 1));
  check("with the name", added[0]?.text === "Renew the door badge", added[0]?.text);
  check("with the event's notes", added[0]?.notes === "<p>Bring the old one</p>", added[0]?.notes);
  check("and the day", added[0]?.dueOn === "2028-12-28", added[0]?.dueOn);
  check("the box is empty after it", await until(() => !todoName() || todoName().value === ""), todoName()?.value);
  check("the calendar draws no empty task after it", await until(() => drawn === null), JSON.stringify(drawn));

  check("the card closes before the server answers", closed === 1 && cards === 0, `${closed} ${cards}`);
  check("the to-do is first of its day at once", positions[0] === 3, positions[0]);
  answer();
  check("the to-do's own card opens after the answer", await until(() => cards === 1), cards);

  typeInto(todoName(), "Return the badge");
  check("the next task is drawn as it is written", await until(() => drawn?.name === "Return the badge"), drawn?.name);
});
