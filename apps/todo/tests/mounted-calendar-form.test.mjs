/**
 * The Calendar's new-event form: what Escape and a click outside do, and
 * where its ticks are. Every name is invented.
 */

import { installDom } from "./mounted-dom.mjs";
import { check, suite } from "./harness.mjs";

installDom();

suite(async () => {
  window.__TODO_PRODUCT_FLAVOR__ = "standalone";
  const { $, $$, click, mountPage, press, typeInto, until } = await import("./page-walk.mjs");
  const { CalendarEventPopover } = await import("@/components/todo/CalendarEventPopover");
  const made = [];
  let closed = 0;
  mountPage(CalendarEventPopover, {
    state: {
      mode: "create",
      dateKey: "2028-12-28",
      startMinutes: 600,
      endMinutes: 660,
      isAllDay: false,
      anchor: { left: 100, top: 100, right: 200, bottom: 120, width: 100, height: 20 },
    },
    accounts: [
      {
        email: "sam@example.org",
        calendars: [
          { id: "home", name: "Home", primary: true, writable: true },
          { id: "work", name: "Work", primary: false, writable: true },
        ],
      },
    ],
    loadingAccounts: false,
    calendarDefaults: null,
    onClose() {
      closed += 1;
    },
    onCreate: async (input) => {
      made.push(input);
      return { uid: "e1", summary: input.title, start: "2028-12-28", end: "2028-12-29" };
    },
    onDraftChange() {},
    onOptimisticUpsert: () => true,
    onOptimisticRemove() {},
    onBackgroundSync() {},
  });
  const title = () => $(".cal-ev-title-input");
  const pressOutside = () => document.body.dispatchEvent(new window.Event("pointerdown", { bubbles: true }));

  check("the form shows", await until(() => Boolean(title())));
  const top = $(".cal-ev-when-top");
  check("All day is in the row with the times", /All day/.test(top?.textContent ?? ""), top?.textContent);
  const group = top?.closest(".cal-ev-group");
  check("Show in Months view and Private are the last of that box", /Show in Months viewPrivate$/.test((group?.textContent ?? "").replace(group?.querySelector("[role=tooltip]")?.textContent ?? "", "")), group?.textContent);

  pressOutside();
  check("a click outside a blank form closes it", closed === 1, closed);
  check("and makes no event", made.length === 0, made.length);

  typeInto(title(), "Pick the apples");
  click($(".cal-ev-cal-button"));
  await until(() => $$(".cal-ev-cal-item").length === 2);
  press($(".cal-ev-cal-item"), "Escape");
  check("Escape closes the list of calendars", await until(() => !$(".cal-ev-cal-menu")));
  check("and the form stays, with its words", closed === 1 && title()?.value === "Pick the apples", `${closed} ${title()?.value}`);

  click($(".cal-ev-zone"));
  await until(() => Boolean($(".cal-ev-zone-search")));
  press($(".cal-ev-zone-search"), "Escape");
  check("Escape closes the time zones, not the form", (await until(() => !$(".cal-ev-zone-menu"))) && closed === 1, closed);

  pressOutside();
  check("a click outside a form with a name makes the event", await until(() => made.length === 1), made.length);
  check("with that name", made[0]?.title === "Pick the apples", made[0]?.title);
});
