/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * "mac" or "windows", set only by scripts/build-mas-package.cjs and
   * scripts/build-win-store.ps1; or "windows-direct", the installer that
   * people download from us (scripts/build-win-direct.ps1).
   */
  readonly VITE_TODO_STORE?: string;
  /** A test build only: "1" shows the review prompt soon after each start. */
  readonly VITE_TODO_PREVIEW_REVIEW?: string;
  /** A test build only: "1" has the Google calendars (calendar-host.ts). */
  readonly VITE_TODO_GOOGLE_CALENDARS?: string;
}
