/**
 * The notice of a new version (src/update-notice.tsx), over a fake shell
 * that has a version waiting, or none.
 */

import { installDom } from "./mounted-dom.mjs";
import { check, suite } from "./harness.mjs";

installDom();

const NEWS = "This update has two changes.\n\nCalendar\n- The first change.\n- The second change.";

suite(async () => {
  const { $, $$, click, mountPage, sleep, until } = await import("./page-walk.mjs");
  const { UpdateNotice } = await import("../src/update-notice");

  let mounted;
  /** A new start of the app. `waiting` is what the shell has downloaded. */
  async function start({ waiting = null, agreed = true, lang = "en", install = "works" } = {}) {
    mounted?.unmount?.();
    localStorage.clear();
    localStorage.setItem("redd-plan-todo-lang", lang);
    if (agreed) localStorage.setItem("todo_eula", JSON.stringify({ acceptedRevision: 1, acceptedAt: 1 }));
    const asked = [];
    let say;
    window.__TAURI__ = {
      core: {
        invoke: async (command) => {
          asked.push(command);
          if (command === "update_status") return waiting;
          if (install === "fails") throw new Error("disk is full");
          return new Promise(() => {});
        },
      },
      event: { listen: async (_name, handler) => ((say = (payload) => handler({ payload })), () => {}) },
    };
    mounted = await mountPage(UpdateNotice, {});
    await sleep(30);
    return { asked, say: (payload) => say(payload) };
  }
  const notice = () => $(".update-notice");
  const text = () => $(".update-notice .store-review-prompt-body")?.textContent ?? "";
  const button = (label) => $$(".update-notice button").find((b) => b.textContent.trim() === label);

  await start();
  check("with no version waiting, nothing shows (a store package)", !notice());

  let app = await start();
  app.say({ version: "3.5.0", whats_new: NEWS });
  await until(notice);
  check("a version that comes while the app is open shows", text().startsWith("To-Do 3.5.0 is ready."), text());

  app = await start({ waiting: { version: "3.5.0", whats_new: NEWS } });
  check("a version that came before the page loaded shows too", Boolean(notice()));
  check("nothing is installed before the click", !app.asked.includes("install_update"), app.asked.join());
  check("the news is folded away at first", !$(".update-notice-news"));
  click(button("What's new"));
  await until(() => $(".update-notice-news"));
  check(
    "What's new shows the heading and each change",
    $(".update-notice-news h3")?.textContent === "Calendar" && $$(".update-notice-news li").length === 2,
    $(".update-notice-news")?.innerHTML
  );
  click(button("Restart to update"));
  await until(() => app.asked.includes("install_update"));
  check("one click installs", app.asked.filter((c) => c === "install_update").length === 1);
  check("and the button cannot be clicked twice", button("Restarting…")?.disabled === true);

  await start({ waiting: { version: "3.5.0" } });
  check("a version with no news has no button for it", Boolean(notice()) && !button("What's new"));
  click(button("Later"));
  await until(() => !notice());
  check("Later puts the notice away", !notice());

  await start({ waiting: { version: "3.5.0" }, install: "fails" });
  click(button("Restart to update"));
  await until(() => text().startsWith("Could not update"));
  check("a fault says so, and it can be tried again", button("Restart to update")?.disabled === false, text());

  await start({ waiting: { version: "3.5.0" }, agreed: false });
  check("not over the welcome screen", !notice());

  const board = document.createElement("div");
  board.className = "todo-shell";
  document.body.append(board);
  await start({ waiting: { version: "3.5.0" } });
  board.setAttribute("data-theme", "dark");
  await until(() => notice().closest(".todo-shell").getAttribute("data-theme") === "dark");
  check("the card follows a theme that the board sets later", notice().closest(".todo-shell").getAttribute("data-theme") === "dark");
  board.remove();

  await start({ waiting: { version: "3.5.0" }, lang: "da" });
  check("in Danish", text().includes("er klar") && Boolean(button("Genstart og opdater")), text());
});
