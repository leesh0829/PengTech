# Multiple Browser Objects Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans inline; perform one final fresh whole-branch review. Follow the user's autonomous execution instructions without design/continuation permission prompts.

**Goal:** Add independent editable transparent browser objects alongside the existing Reactive overlay.

**Architecture:** A separate model and browser controller store per-object state without changing the Reactive profile. Dedicated preload/IPC and per-object sessions isolate generic pages from Discord integration.

**Tech Stack:** Existing Electron 37, Node stdlib/tests, native Windows CI, existing updater and packaging.

**Spec:** ../specs/2026-12-29-browser-objects.md

## Global constraints

- Preserve existing app identity, Reactive source behavior, userData and existing updater validation.
- Keep the supplied real widget link outside all public Git content and artifacts.
- Never execute Windows binaries or GUI workflows in WSL; use Windows CI and a native handoff.
- Use the existing local dependencies and native build entrypoint; no new runtime library is needed.

## Review focus

- Malformed settings and save failures must preserve the previous file and in-memory state.
- Page reloads, hide/show, app exit and removal must not lose other objects or resurrect removed ones.
- Generic pages and embedded/unmanaged frames may never read or control another object.
- Browser widgets must load without a working Discord/default-session proxy.
- Packaged modules/preload and persistent IDs must survive restart and relocations.

### Task 1: Browser-object persistence model

Files: browser-objects/model.cjs; test/browser-model.test.cjs.
Interface: BrowserObjectStore(file), list/get/add/update/remove; validate URL and bounds; atomic file replacement.

- [x] Write failing real temp-file tests for add/edit/remove/reload, unsafe inputs, malformed existing file and failed saves.
- [x] Observe RED, implement the minimal model, run the complete available Node suite to GREEN.
- [x] Commit the tested model.

### Task 2: Isolated transparent browser windows and controls

Files: browser-objects/controller.cjs, preload.cjs, overlay.cjs, dialog.cjs; test/browser-controller.test.cjs.
Interface: BrowserObjectController receives Electron dependencies/store/save-menu hooks and exposes openAll/add/edit/remove/show/hide/menu/windowAtPoint/dispose. Dedicated IPC resolves only the sender's managed main frame.

- [x] Write failing tests for independent windows, menu actions, state isolation, lifecycle, IPC and dialog validation.
- [x] Implement transparent native options, isolated sessions, controls and sender-bound events; run the full suite.
- [x] Commit the controller and controls.

### Task 3: App integration, packaged native acceptance and release

Files: main.js, package.json/lock, README.md, test/native-browser.cjs, test/run-native-browser.cjs; local bootstrap/handoff outside the repo.

- [x] Integrate tray/hotkey menus and start browser windows before the Discord proxy. Keep legacy profile separate and preserve browser state on quit.
- [x] Add a real packaged-module Windows harness for local synthetic widgets, preload/IPC, session independence, editing/removal and reopen.
- [x] Bump 1.0.3, include browser modules in packaging, run the canonical Node suite and native build acceptance.
- [x] Review the whole branch fresh, resolve material findings with tests, merge/push within existing authorization, publish verified artifacts in PengTech Releases.
- [x] Prepare a native installation/configuration handoff with the actual private widget link only in a local bootstrap file.

## Execution ledger

- T1 commit 64096b1: RED missing model -> GREEN 19 tests including existing updater suite.
- T2 commit fefaad8: RED missing controller -> GREEN 24, then form load-error regression RED -> GREEN 26.
- T3: generic sessions/preload/store are separate from the Reactive state and initialize before Discord. A real packaged-main Windows harness exercises editing, IPC, transparency and restart using only synthetic local pages.
- Ruling: preserve the updater's primary-renderer startup gate via an explicit startup-window promise; a loaded unrelated widget must not acknowledge the update. Regression RED -> GREEN.
- Model review: prevent saving a collection larger than the read limit and normalize persistent IDs before duplicate checks so Windows session folders cannot collide by case; both regressions RED -> GREEN.
- Native Windows execution is pending CI; Node validation does not claim GUI acceptance.

- Whole-branch fresh review: one Important resize-listener finding. Regression RED (210×90 vs 220×100), fixed by retaining controls during bounds-only updates; full canonical suite GREEN 32/32. Native harness extended with the same continuous gesture. No other actionable findings.
- Native runs 52495559498 / 52497259425: Windows packaging and 32 Node tests passed, but fixture launch stopped before JS with exit -1. Electron v37.10.3 `shell/app/command_line_args.cc` rejects any argument following a URL; the fixture passed its phase after its HTTP URL. Reordered test-only arguments to keep URL last, strengthened host probe with the same argument shape, and require explicit phase-complete markers. Canonical Node suite remains 32/32. Native UI acceptance still required before release.
- Native run 52498514421 reached the actual packaged UI: multiple transparent windows, sender-bound IPC, continuous resizing, default-session isolation, form link edits, show/hide and removal passed. It then exposed a native geometry persistence gap: Windows `setBounds` emits `resize`, whereas `resized` is normally manual-only. Updated the event boundary to realistic `move`/`resize`; new resize-only reopen regression RED (saved 360×160 vs native 260×100) -> GREEN 33/33 after observing these general geometry events. Native restart acceptance remains pending the next run.

- Native run 52499370170: SUCCESS for d5b7a871f9cc1a240a32510e65f5b4ebbb19783a. All 33 Node tests and native portable helper checks passed. Real packaged-main UI and restart phases both completed with explicit markers. NSIS/portable binaries and five metadata/artifact files verified; user-profile installation and the private live widget remain a Windows handoff.
- Published v1.0.3 in the public source repository only after successful native acceptance. GitHub stored asset sizes/SHA-256 match the five verified native artifacts. The local Windows handoff backs up the existing app/settings, applies the private widget once, and preserves the legacy Reactive file; it does not auto-launch the app.
