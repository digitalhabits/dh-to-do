# Digital Habits: To-Do (standalone)

Client-only Tauri shell for the store app. Board data lives in SQLite under the
app data directory. The UI is the shared package in `products/todo`.

## Commands

From the monorepo root:

1. Run `pnpm todo:dev` to open the desktop shell.
2. Run `pnpm todo:build` to build the app.
3. If Apple signing env is set, the Mac build signs with Developer ID.

## Distribution

- **Mac:** the Mac App Store only. A Developer ID build (`pnpm todo:build`) is
  for tests.
- **Windows:** the Microsoft Store, and a signed installer from the GitHub
  release for people who cannot use the Store, such as staff at an
  institution.
- **Linux:** an AppImage and a .deb from the GitHub release.

The stores update what they installed, and those packages have no updater.
The Windows installer and the AppImage update themselves as Mail does: a
notice says that a new version is ready and what is new, and it installs on a
click or when the reader quits (`src-tauri/src/updates.rs`). They read
`latest.json` from the newest published release.

The identifier is `com.redd.do`, the identifier of 2.x, so 3.x updates 2.x
in both stores. Do not change it: the store listings are tied to it, and the
2.x board is found through it. See `lib/todo/legacy-import.ts` in the product
for what comes over at the first start after an update.

## Store builds

```bash
pnpm --dir apps/todo app:build:mas         # macOS: for-distribution/Digital-Habits-To-Do.pkg
pnpm --dir apps/todo app:build:win-store   # Windows: for-distribution/*.msix
```

Neither one uploads anything. The upload is a separate step:
`fastlane/Fastfile` for the Mac App Store, and
`scripts/submit-microsoft-store.ps1` for the Microsoft Store.

**Mac App Store.** `scripts/build-mas-package.cjs` is the script that built
2.x. It builds a universal app with `macOSPrivateApi` off, because the App
Store does not take private API. It then signs the app with the App Store
identity, the sandbox entitlements (`src-tauri/entitlements.mas.plist`) and the
provisioning profile, and makes the installer package. It needs the two
"Reduce Digital Distraction Ltd" identities in the keychain, and an App Store
provisioning profile for `com.redd.do`. Give the path of the profile in
`APPLE_PROVISIONING_PROFILE_PATH`, or let the script find the newest one that
Xcode has. The head of the script lists every name it reads.

Version 3 is in the Mac App Store. The store build runs in the sandbox,
and the focus bar works there with the private API off. The other builds
still draw the focus bar with private API.

**Microsoft Store.** `scripts/build-win-store.ps1` uses the packaging steps of
Mail's script. The identity is the one 2.x has, `ReduceDigitalDistraction.ReDDTodo`.
Version 3 is in the Microsoft Store.

## The Windows installer

```bash
pnpm --dir apps/todo app:build:win-direct             # signed: for-distribution/*-setup.exe
pnpm --dir apps/todo app:build:win-direct -Unsigned   # for a test on this computer
```

It installs for one person and asks for no administrator password. It is
signed with the Centre's Azure signing account
(`scripts/sign-windows.ps1`). It keeps its board apart from the Store app's
board, because Windows gives a Store app a folder of its own. To move from one
to the other, use Settings → Data: save a backup in the old app, and open it in
the new one.

## Storage

- Mac path: `~/Library/Application Support/com.redd.do/todo.sqlite3`
- Windows: app data directory from Tauri, file name `todo.sqlite3`
- No Clerk. No Planner Postgres. No cloud board database.

## Assets

`public/` holds the files that the shared UI requests by URL. The planner
serves the same paths from its own `public/`, so an asset the UI names must
exist in both places. `public/todo/basecamp-logo.png` is one of them. A missing
file shows as a broken image, and no typecheck or build reports it.

## Integrations

- **Apple Reminders** on Mac through EventKit IPC.
- **Basecamp** via the existing Amplify OAuth broker at
  `https://todo.digitalhabits.org` (same as Digitals Habits: To-Do / redd-do).
  The client secret stays in AWS Secrets Manager. Access tokens live in local
  SQLite. Deep-link fallback scheme: `reddtodo://`.
- **Google Tasks**, in this app only. The sign-in is in
  `src-tauri/src/google.rs`: a loopback redirect with PKCE, and no server.
  The refresh token is kept in the system's credential store (a file that
  only the user can read on Linux), never in SQLite and never in a backup.
  The sync is `lib/todo/google-sync.ts`. Task data from Google stays on the
  computer: that is what Google approved, so the planner has no such sync.
  A build needs `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in the
  environment, or in `apps/todo/.env` (gitignored) for a local build.
  Without them the app builds and shows no Google row. The app may ask
  only for the scopes Google approved (`GOOGLE_SCOPE` in `google.rs`).
- **Microsoft To Do**, in this app only, built as Google Tasks is. The
  sign-in is in `src-tauri/src/microsoft.rs` (the parts it shares with
  Google's are in `sign_in.rs`), and the sync is `lib/todo/microsoft-sync.ts`.
  It reads changes with a Graph delta link, which the list's link row keeps.
  A build needs `MICROSOFT_CLIENT_ID` in the environment, or in
  `apps/todo/.env` for a local build. There is no client secret: a desktop
  app is a public client at Microsoft. Without the id the app builds and
  shows no Microsoft row. The app registration (Microsoft Entra) needs:
  accounts in any organization and personal accounts; the platform "Mobile
  and desktop applications" with the redirect `http://localhost`; and the
  delegated Graph permission `Tasks.ReadWrite`.

See [products/todo/README.md](../../products/todo/README.md) for the storage
model and backup notes.
