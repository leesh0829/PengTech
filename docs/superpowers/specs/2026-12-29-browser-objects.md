# Multiple independent browser objects

The user wants a transparent heart-rate browser widget alongside the existing Discord Reactive overlay, with editable links and arbitrary additional browser objects. Keep the existing overlay and its saved link/bounds intact. Generic objects must load and remain usable without Discord.

## Behavior

The tray and Ctrl+Shift+M menus expose browser-object creation and an object list. Each object has a name, editable HTTP(S) URL, bounds, visible state, edit mode, click-through and always-on-top flags. Users may show/hide, reload, rename/edit, resize/reposition and remove individual objects. Objects reopen with their saved state. A new object starts in edit mode so it can be placed before enabling click-through.

## Architecture

Leave the existing Reactive implementation and fugitech-window-state.json intact. Store browser objects in a separate versioned browser-objects.json in the same app userData directory. A pure model validates and atomically saves settings. A browser controller owns separate frameless transparent BrowserWindows with persistent per-object session partitions, sandboxed renderer/preload and sender-bound IPC. Browser sessions never receive Discord proxy configuration or RPC warning injection. A local form edits name/link; native menus manage windows. Initialize browsers before Discord service startup.

## Privacy and preservation

The supplied private widget address belongs only in this user's local settings/bootstrap, never in Git history, source defaults, screenshots, test fixtures or release notes. Public examples use synthetic URLs. Preserve legacy settings and the application identity; no Discord token or health measurements are collected. Read failure preserves the original browser settings file and does not overwrite it with an empty model. Bad URL schemes and cross-window/unmanaged-frame IPC must be rejected.

## Validation

Node tests cover real file persistence, malformed settings, independent object updates/removal and IPC isolation at the controller boundary. A real Windows Electron harness exercises packaged browser modules and preload against synthetic local widget pages, with a conflicting default-session interceptor to prove session separation and no Discord dependency. Existing updater tests and native helper transactions stay required. Windows NSIS and portable artifacts must build and be verified before publication. Actual user widget/profile application remains a Windows handoff with the private link outside the public repository.

## Execution ruling

The user has explicitly opted into autonomous implementation and prohibited confirmation unless ambiguous or destructive. Their feature request resolves the product choices above; technical defaults are implementation calls. Continue without a redundant design-approval stop. The existing push/build/release authorization applies; no private widget address is authorized for public publication.
