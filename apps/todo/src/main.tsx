import React from "react";
import ReactDOM from "react-dom/client";
import { Toaster } from "sonner";

import { FocusWindow } from "@/components/todo/FocusWindow";
import { TodoPage } from "@/components/todo/TodoPage";
import { TodoPlanStorageContext } from "@/lib/todo/plan-storage";
import { TODO_APP_VERSION } from "@/lib/todo/version";

import { calendarHost } from "./calendar-host";
import { isDemoApp, seedDemoBoard } from "./demo/seed";
import { installStandaloneTodoHost } from "./standalone-host";
import { UpdateNotice } from "./update-notice";
import { showUsagePingSwitchInDev, startUsagePing } from "./usage-ping";
import { installStoreReviewLink, StoreReviewPrompt } from "./store-review";
import { WelcomeScreen } from "./WelcomeScreen";
import { WindowControls } from "./WindowControls";

import "react-quill-new/dist/quill.snow.css";
import "react-quill-new/dist/quill.bubble.css";
import "@/todo.css";
import "@/todo-shell.css";
import "./standalone.css";

window.__TODO_PRODUCT_FLAVOR__ = "standalone";
// To-Do's host: local SQLite, no offline queue (lib/todo/host.ts).
installStandaloneTodoHost();

const params = new URLSearchParams(window.location.search);
const isFocusWindow = params.get("focus") === "1";
if (isFocusWindow) {
  // Lets standalone.css drop the opaque page background: the panel is a
  // transparent window with its own rounded bar.
  document.documentElement.classList.add("focus-window");
}
// On Windows: the focus panel's rounded corners and shadow are drawn by
// Windows (focus.rs), so standalone.css drops the bar's own; and the main
// window has no system title bar, so WindowControls draws its buttons.
if (/^Win/.test(navigator.platform)) document.documentElement.classList.add("platform-windows");

/**
 * The demo app (`pnpm app:dev:demo`) fills its own board before the page
 * reads it, and counts nothing and shows no welcome: it is for videos.
 */
const demo = !isFocusWindow && (await isDemoApp());
if (demo) await seedDemoBoard();

if (!isFocusWindow && !demo) {
  // Anonymous daily usage count. The main window sends it; the focus
  // windows are the same install and would only count it twice. Only a
  // released build sets VITE_TODO_STORE, and a dev server is never counted.
  startUsagePing(import.meta.env.PROD ? import.meta.env.VITE_TODO_STORE : undefined);
  // Dev shows the switch, so the page looks as users see it; it sends nothing.
  if (import.meta.env.DEV) showUsagePingSwitchInDev();
}

// A store build: Settings gets its "Write a review" link.
if (!isFocusWindow && !demo) installStoreReviewLink();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {isFocusWindow ? (
      <FocusWindow params={params} />
    ) : (
      <>
        <TodoPlanStorageContext.Provider value={calendarHost}>
          <TodoPage initialState={null} appVersion={TODO_APP_VERSION} />
        </TodoPlanStorageContext.Provider>
        {demo ? null : <WelcomeScreen alwaysShow={import.meta.env.DEV} />}
        {demo ? null : <StoreReviewPrompt />}
        {demo ? null : <UpdateNotice />}
        <WindowControls />
        <Toaster position="bottom-center" richColors closeButton />
      </>
    )}
  </React.StrictMode>
);
