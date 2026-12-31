#!/usr/bin/env node
/**
 * Print latest.json, the manifest that the updater reads
 * (src-tauri/src/updates.rs), for the AppImages and the Windows installers
 * in a directory.
 *
 *   node scripts/write-update-manifest.cjs 3.1.2 \
 *     https://github.com/digitalhabits/dh-to-do/releases/download/v3.1.2 files > files/latest.json
 *
 * The build workflow runs it in the release job. Each file must have its .sig
 * beside it:
 *
 *   Digital-Habits-To-Do_linux_<x86_64|aarch64>.AppImage
 *   Digital-Habits-To-Do_windows_<x64|arm64>-setup.exe
 *
 * The system and the architecture come from the file name, so a build for
 * one gives a manifest for that one only.
 */

const fs = require("node:fs");
const path = require("node:path");

const { changesFor } = require("./changelog-to-store-whats-new.cjs");

const [version, baseUrl, dir] = process.argv.slice(2);
if (!version || !baseUrl || !dir) {
  console.error("usage: write-update-manifest.cjs <version> <download-base-url> <directory>");
  process.exit(1);
}

/** What the updater calls each file: "<system>-<architecture>", and the kind. */
const NAMES = {
  "Digital-Habits-To-Do_linux_x86_64.AppImage": ["linux-x86_64", "appimage"],
  "Digital-Habits-To-Do_linux_aarch64.AppImage": ["linux-aarch64", "appimage"],
  "Digital-Habits-To-Do_windows_x64-setup.exe": ["windows-x86_64", "nsis"],
  "Digital-Habits-To-Do_windows_arm64-setup.exe": ["windows-aarch64", "nsis"],
};
const files = fs.readdirSync(dir);
const platforms = {};
for (const [name, [system, kind]] of Object.entries(NAMES)) {
  const signature = `${name}.sig`;
  if (files.includes(name) !== files.includes(signature)) {
    console.error(`${name} and ${signature} must both be there, or neither`);
    process.exit(1);
  }
  if (!files.includes(name)) continue;
  const entry = {
    signature: fs.readFileSync(path.join(dir, signature), "utf8").trim(),
    url: `${baseUrl.replace(/\/$/, "")}/${name}`,
  };
  // The updater reads the key with the kind first. The plain key is the
  // fallback.
  platforms[`${system}-${kind}`] = entry;
  platforms[system] = entry;
}

if (Object.keys(platforms).length === 0) {
  console.error(`no signed file for the updater in ${dir}`);
  process.exit(1);
}

// What the app shows under "What's new" (src/update-notice.tsx). One text for
// each system, because a change can be for one of them only.
const changelog = fs.readFileSync(path.join(__dirname, "../changelog.md"), "utf8");
const manifest = {
  version,
  notes: `Digital Habits: To-Do ${version}`,
  whats_new: {
    linux: changesFor(changelog, version, "linux"),
    windows: changesFor(changelog, version, "windows"),
  },
  pub_date: new Date().toISOString(),
  platforms,
};
process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
