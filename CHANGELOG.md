# Changelog

## 0.4.0 — 2026-12-24
**Bookmark-aware commands, a Close bookmarked tabs button and tidier tab lists.** The helper is unchanged since 0.3.1, so there is no need to update it.

- **Close bookmarked tabs button** ("Run one" row). Finds open tabs you have already bookmarked and suggests closing them, with the usual review and undo. It runs on your machine with no AI. Pinned tabs (while "Leave pinned tabs alone" is on) and protected domains are left out.
- **Long titles and URLs stay inside the panel.** They are cut to the width of the list; hover to see the whole title or address.
- **Tabs look the same everywhere in the suggestions.** Tabs inside a proposed group now show title, URL and "Go to tab" like the tabs proposed for closing.
- **Commands can use your bookmarks and list tabs.** "List open tabs that already have a bookmark" now works, as does "close the tabs I already bookmarked". The AI only decides which check to run; your bookmarks are compared on your machine and never sent for a command. Commands that ask to list or find tabs show the result under Open tabs, ready to close or snooze. No helper update needed.

## 0.3.1 — 2026-12-23
**Faster Antigravity, clearer AI errors and side panel layout fixes.** Update the host to 0.3.1 too: it carries the Antigravity fix.

- **Antigravity no longer times out on ordinary tab counts.** The helper now asks `agy` for low reasoning effort, which is plenty for sorting tabs; its default could take longer than the two-minute limit. Your own `--model` still wins, and `--effort` is now accepted under Settings → Advanced → Extra CLI flags. Needs the updated helper.
- **AI failures say what went wrong.** A timeout, a used-up quota (with the reset time when the CLI gives one), a missing sign-in, too many tabs for one request or a CLI that won't start now show a plain message in the panel instead of pointing to the service-worker console.
- **Side panel layout fixes.** Bookmark backups now has the same card as the other sections, long settings labels and dropdowns wrap inside their box instead of running off the edge, and "Run setup again" lines up with the rest of Settings. The Sessions form no longer squashes its button in a narrow panel.

## 0.3.0 — 2026-11-26
**Rules, snooze, backups, smarter cleanup, a floating action bar, and tighter privacy.** Update the host to 0.3.0 too: it carries the Windows install fix (PowerShell and cmd.exe pass `chrome,edge` differently).

- **Floating action bar.** With a long suggestion list, the actions no longer sit below it: a bar pinned to the bottom of the panel shows how many items are selected, Select all / None, Apply selected, Apply all and a More menu (Export, Clear list). The selection only ever covers rows you can see.
- **Snooze the current tab from the keyboard.** New "Snooze this tab until tomorrow 9:00" command with no default key; assign one at chrome://extensions/shortcuts. A notification says it was snoozed, or why not (private tab, pinned tab, browser page). No new permissions.
- **Back up now.** The "Bookmark backups" section has a "Back up now" button that saves a snapshot of your bookmarks on demand (same last-3 limit and storage check as the automatic ones).
- **"Don't suggest" notes stay out of AI requests for bookmark deletions and folder removals.** Those suggestions are worked out locally, so a note about them only leaked the bookmark's URL; they keep working locally through the ignore list.
- **Privacy wording corrected.** Docs and the privacy policy said bookmarks never leave your machine. "Sort bookmarks" (off by default) sends the title, a cleaned URL and the folder of each bookmark it sorts, plus your folder names, to your AI provider. Protected folders, the Bookmarks Bar (while protected) and protected domains are never sent. Browsing history is never sent.
- **Protected items are no longer sent to the AI.** Tabs on a protected domain (and its subdomains) are left out of every phase and prompt, including the command box and grouping rules. Bookmarks inside protected folders or the protected Bookmarks Bar, and those folders' names, are left out of the Sort bookmarks request. Duplicate detection is unchanged and still never closes a protected tab. Related fixes: bookmarks on a protected domain are left out of Sort bookmarks, learned "don't suggest" notes about protected domains are no longer sent (private addresses are shortened to their origin), grouping rules still group protected-domain tabs, the command box respects "Leave pinned tabs alone", duplicate, stale and dead-link bookmark deletions are never planned or applied inside protected folders or the protected Bookmarks Bar, and protected-domain entries now accept `localhost:3000`, `*.example.com`, a trailing slash, non-ASCII names and `[::1]` (an entry with a port matches only that port).
- **Snooze tabs.** In the Open tabs list, tick tabs and choose Later today (3 hours), Tomorrow 9:00, Next Monday 9:00 or a date and time you pick, then Snooze selected: the tabs close and reopen as background tabs in your last-focused window when the time comes (and a notification says how many woke). A new "Snoozed (n)" section lists them with Wake now and Delete, and the undo toast reopens a snoozed tab straight away. Pinned tabs (while "Leave pinned tabs alone" is on), private (incognito) tabs and browser pages can't be snoozed; up to 200 at a time. A snoozed page reopens as a plain link, so logins and form contents aren't restored. If the browser was closed at wake time, the tabs reopen at the next start. No new permissions.
- **Grouping rules** (no AI). New "Grouping rules" section in the panel: match tabs by domain (subdomains included), URL prefix or title text, and name the group and its color. The first matching rule wins. The new "Apply rules" button (Run one row) groups matching tabs instantly and works without a helper; a full Analyze runs your rules first, so the AI only sees tabs no rule claimed. If a group with the same name already exists in that window, tabs join it, and undo removes only the tabs that were added. Up to 40 rules, stored in their own synced item. No new permissions.
- **Duplicates ignore tracking parameters.** Duplicate tabs and bookmarks (including the Remove duplicates button) now treat pages that differ only by `utm_*`, `fbclid`, `gclid`, `dclid`, `msclkid`, `mc_cid`, `mc_eid`, `igshid`, `yclid`, `_hsenc` or `_hsmi` as the same page, and ignore the order of the remaining parameters; every other parameter (`id`, `page`, `q`, `ref`, `source`, …) still counts. The reason says "tracking parameters ignored" when that was what matched. On by default; turn it off in Settings → Tab Organization.
- **Duplicate of a pinned tab.** With "Leave pinned tabs alone" on, a normal tab that duplicates a pinned tab was no longer flagged (pinned tabs were removed before duplicate detection). Duplicates are judged against every tab again; the pinned copy is kept and never closed. Auto mode now also says in its notification when a bookmark backup couldn't be saved, and the "Restored" folder is named in local time like the panel list.
- **Remove duplicates button** ("Run one" row). Finds duplicate open tabs and duplicate bookmarks in one step, with no AI involved, so it works even when no helper or backend is connected. It goes through the normal review list and undo like any other run. "Same page" means the same URL ignoring `#fragment`, letter case and a trailing slash; pages that differ in their query string are kept. The other "Run one" buttons no longer also report duplicate tabs.
- **Automatic bookmark backups.** Before any run that deletes or moves bookmarks (or removes an empty folder), a snapshot of the whole bookmark tree is saved on this device: the last 3, kept 30 days. New "Bookmark backups" section in the panel: download a backup as JSON or as a `bookmarks.html` file that Chrome, Edge, Firefox and Safari can import, or restore it. Restore adds a new "Restored <date>" folder to Other bookmarks and never changes or removes what you have now. A backup that can't be saved is reported but doesn't block the run. Per-run undo is unchanged. No new permissions (downloads use a plain link).
- **Leave pinned tabs alone** (Settings → Protected Items, on by default). Pinned tabs are no longer sent to the AI for grouping or bookmark suggestions, a grouping plan that includes a tab pinned since the scan is refused at Apply (Chrome would move it out of the pinned strip), and the Open tabs list shows pinned tabs locked, skips them for "Select all", and the worker won't bulk-close them. Closing a pinned tab through a plan was already always refused. Turn the setting off to restore the old behaviour.

## 0.2.0 — 2026-10-29
**First-run setup wizard and a large audit pass.** Update the host to 0.2.0 together with the extension (the audit's host fixes ship there; the extension itself still works with host 0.1.5 or newer).

- **First-run setup wizard.** A fresh install opens a welcome tab that shows how to find the extension (pin it, open the panel, the `Ctrl+Shift+O` shortcut), detects the helper and which AI CLIs are installed, lets you choose a backend (CLI, Ollama, or an OpenAI-compatible API key), walks through its setup, and tests the connection (an automatic health check plus an opt-in "Test sign-in" that sends only "Reply with OK"). Skippable at every step; reopen it from the side panel's connect card ("Set up…") or Settings ("Run setup again"). Never opens on an update. No new permissions.
- **Extension options link.** `chrome://extensions` / `edge://extensions` → Details now shows "Extension options", which opens the settings in a full tab.
- `release-extension.yml` prints the Web Store API's response body when an upload or submit is rejected.

**Audit fixes (2026-10-26).** A full review of the extension, host, installers, CI and docs. Highlights:
- Apply-time safety: the domain whitelist is re-checked when you click Apply, not only when the plan was built; `moveBookmark` checks protection against where the bookmark is now and records the live origin for undo; a "skipped" folder removal no longer counts as applied or shows up in Undo history.
- Undo: undoing a folder removal on its own now redirects later single undos into the recreated folder; re-queued failed entries keep their order; reopening a closed tab falls back to the current window when the original is gone.
- "Never suggest this" also drops the item from the stored plan, so it doesn't come back when the panel is reopened. Ignoring one empty-folder removal no longer suppresses all of them.
- Dead links: a scan where most probes fail (offline, captive portal) no longer counts those as strikes and warns instead. `*.localhost` and the CGNAT range 100.64.0.0/10 are treated as private hosts (coarsened before being sent to the AI; skipped by the link checker).
- Secrets: an API key that can no longer be decrypted (for example after clearing site data) is cleared instead of showing as "saved".
- Wizard: API key, address and model are committed only after the connection check passes, so an abandoned re-run can't break a working setup.
- Panel: undo, restore, save and ignore report the real result of the request instead of assuming success; the "Apply selected (n)" count updates as you tick boxes; bulk tab close is one `tabs.remove` call; background scans that fail now raise a notification; Cancel also drops a queued run; Markdown export escapes `]` and `)`.
- Host: the Claude adapter now passes an explicit `--disallowedTools` list (`--allowedTools ''` alone still let read-only tools run); passthrough prompts must be strings and can't start with `-`; replies over 1 MiB become a small error instead of killing the port; in-flight CLIs and temp dirs are reaped when the browser closes the port; hostile model output with null entries is dropped rather than crashing the parse; frame reassembly no longer copies the buffer per chunk; on Windows the installer prefers a CLI's `.exe` over its npm shim; one install-arg parser with extension-ID validation (`node native-host/cli.js`).
- Installers and release: the portable Linux install script finds the versioned release binary; the Windows per-user uninstaller removes the shared manifest; the macOS signing job imports the certificate into a temporary keychain (new secrets `MACOS_CERT_P12_BASE64`, `MACOS_CERT_PASSWORD`); the host is built on Node 24 and the SEA binary is executed once in CI; artifact renames and checksums fail loudly; INSTALL.md documents removing the macOS package and uses the released Windows file names.
- Docs: PRIVACY.md now matches `chrome.storage.sync` behaviour; the README backend table matches the adapters; stale claims, counts and planning references removed throughout.


## 0.1.9 — 2026-10-12
Chrome Web Store readiness: the extension now uses its Web Store ID, the host trusts it, and releases to the store and to npm are automated.

**Breaking for unpacked / self-host installs**
- **New extension ID.** The Web Store assigned `klpoodibgjgibiiadnhddnnbpgckajkl`, which differs from the ID derived from the old manifest `key`. The manifest `key` is now the store's own public key and the native host's `allowed_origins` (`native-host/paths.js`, deb/rpm/Windows host manifests) trust the new ID, so the unpacked and store builds share one ID. Installs that loaded the extension unpacked with the old key get a new ID on update: their per-ID settings reset and the helper must be re-registered (`npx @lusktech/browser-organizer-host repair`). **Update the host to 0.1.9 before (or together with) the extension.**

**Release automation**
- `release-extension.yml`: a stable `vX.Y.Z` tag uploads the store zip and submits it for review through the Chrome Web Store API v2, using keyless GitHub OIDC → Workload Identity Federation (no stored credentials).
- Host releases now open with a notice that the Windows and macOS installers are not code-signed yet (SmartScreen / Gatekeeper warnings and how to proceed); the same note is in `INSTALL.md`. Signing is deferred until the project qualifies for a free certificate.
- `release-host.yml`: a `host-v*` tag now also publishes `@lusktech/browser-organizer-host` to npm via trusted publishing (skips a version that is already published).

**Security**
- Bumped `brace-expansion` to 1.1.21 to close three high-severity DoS advisories (dev-only transitive dependency of eslint).

**Docs**
- Privacy policy (and the lusk.dev page) corrected: settings are saved with `chrome.storage.sync`, so they sync only when Chrome Sync is on and Extensions aren't excluded; tab-activity, the undo log and the encrypted API key stay local. Store listing doc, screenshots, promo tile and reviewer test instructions refreshed.

## 0.1.8 — 2026-09-22
UX/UI refresh, accessibility enhancements (WCAG 2.1 AA), and native host packaging for npm.

**User Experience & Layout**
- **Slim sticky app header**: The 44px sticky top bar holds the logo, undo shortcut, and animated progress bar, and leaves more vertical room for suggestions.
- **Plan controls & export**: Reorganized `#planTools` into a responsive 2-row layout with segmented button controls and moved "Export as Markdown" into the contextual action bar.
- **Categorized settings**: Grouped the 15+ settings into `<fieldset>` cards, each with a section legend.
- **Open tabs bulk management**: Added "Select all" and "None" bulk controls above the open tabs list.
- **Empty state guidance**: Added a placeholder message when no suggestions are queued.

**Accessibility & Safety**
- **Touch device discoverability**: Made `.itemIgnore` ("Never suggest this") discoverable with a visible baseline (0.85 opacity, 32px touch target) on touchscreens.
- **Screen reader protection**: Separated live status announcer from 1-second interval elapsed timer to prevent speech flooding (WCAG 4.1.3).
- **Destructive action confirmations**: Added modal confirmations to session deletion and "Reset learning" wipes, plus Escape key support in inline session renaming.
- **Non-color state encoding**: Added icon prefixes (`✓` and `⚠`) to backend health banners (WCAG 1.4.1).
- **Toast timing**: Added pause-on-hover and pause-on-focus to the undo toast auto-dismiss timer (WCAG 2.2.1).

## 0.1.7 — 2026-09-20
Reliability and bug-fix release addressing 11 findings from a systematic codebase audit across the extension and native host.

**Fixes & Reliability**
- **Session saving window context**: `saveCurrentWindowSession` now accepts explicit `windowId`, forwards the originating sidepanel window, handles missing window states gracefully, and falls back to `windows.getLastFocused` instead of throwing an unhandled `TypeError`.
- **Windows CLI argument length guard**: Added Win32 character length limit (28,000 chars) in `cli-adapter.js` to catch oversized prompts before `child_process.spawn` fails with `EINVAL` due to the OS 32 KB command-line limit.
- **Native host installer arguments & repair**: `install()` and `repair()` in `installer.js` now default `browsers` safely so direct calls without parameters don't crash with `TypeError`. Normalized CLI entry argument parsing to flexibly accept both `[extensionId] [browsers]` and `[browsers] [extensionId]`.
- **Undo history UX**: Separated Close and Undo actions in the undo dialog; the Close button now safely dismisses the dialog without executing pending reversals, and a dedicated "Undo selected" button applies the checked reversals.
- **OpenAI API key management**: Added a "Clear key" button to the settings panel under the OpenAI configuration, allowing users to remove their stored encrypted API key.
- **Bookmark Bar protection on creation**: `createBookmark` and safety bookmarks created before closing tabs now honor `protectBookmarkBar` and route new folders to `otherId` ("Other Bookmarks") by default rather than polluting the Bookmarks Bar.
- **Tab activity leak prevention**: Added a `chrome.tabs.onRemoved` listener in `activity-tracker.js` to clean closed tab IDs from `storage.local.tabActivity` under mutex serialization.
- **Advanced CLI settings merge**: `setSettings` now deep-merges `advancedCli.extraArgs` so updating settings for one AI adapter preserves custom flags configured for other adapters.

**Internal & Maintenance**
- **Cleaned orphan exports and magic strings**: Imported and used `OTHER_ID` constant in `plan.js` and `executor.js`, removed redundant re-exports in `orchestrator.js`, and cleaned unused `extraArgs` handling in `ollama.js`.
- **Installer version synchronization**: Synchronized Inno Setup fallback `AppVersion` to `0.1.7`.

## 0.1.6-beta — 2026-08-27
A systematic security/code audit across the extension and native host, plus a UX pass on the
side panel. Pre-release.

**Security**
- Bookmark-folder/whitelist protections (`protectBookmarkBar`, `protectedFolders`, whitelist)
  are now re-validated against *live* settings at apply time, not just when a plan is built — a
  plan sitting unreviewed could previously execute a `moveBookmark`/`removeFolder` against a
  protection the user added after the plan was generated.
- The `codex`/`kiro` CLI adapters now insert a `--` end-of-options marker before a bare
  positional prompt, so a flag-shaped prompt (via the `prompt` passthrough task) can no longer
  be parsed as a real CLI flag and defeat their sandbox args.
- `runtime.onMessage`/`onConnect` now reject anything not from the extension's own `sender.id`
  (defense-in-depth ahead of any future content-script/`externally_connectable` surface).
- An optional host permission (`<all_urls>`, npm registry) is now revoked once the feature that
  needed it is turned off, instead of held indefinitely.
- Generated native-host launcher scripts (`run.sh`/`run.bat`) reject resolved CLI paths
  containing shell/batch metacharacters instead of interpolating them unescaped.
- Bumped `js-yaml` and `brace-expansion` to close two high-severity DoS advisories in the dev
  toolchain (eslint's config-resolution chain — not shipped in the packaged extension or host).

**Fixes**
- Fixed a sandbox-escape bug where a win32-simulated install/e2e test run could silently write
  outside its isolated temp directory on non-Windows machines.
- The settings panel's CSS grid had no explicit column sizing, so several fields (Extra CLI
  flags, Never-touch folders, Protected domains) were silently clipped at real side-panel
  widths. Fixed the underlying grid sizing, not just the symptom.
- Numeric settings fields (stale-tab/bookmark days, undo retention) now clamp to a safe minimum
  instead of silently saving `0` when the field is cleared.
- Apply buttons now show a busy state during the apply call instead of remaining clickable with
  no feedback.
- The side panel's first-paint sequence is now fault-isolated per step, so one step failing
  (e.g. a storage/crypto error) can't silently leave the rest of the panel uninitialized.

**Internal**
- `sidepanel.js` split into focused per-feature view modules (was a single 906-line file).
- Extracted shared folder/whitelist protection logic into `extension/lib/protections.js` so
  plan-build time and apply time enforce identical rules from one implementation.

## 0.1.5 — 2026-07-19
Security hardening of the native host + an extension-only extensibility path.

**Security**
- **`extraArgs` is now a per-adapter allowlist, not a denylist.** A compromised extension
  could previously slip short/config flags past the denylist (e.g. codex `-s danger-full-access`
  or `-c sandbox_mode=…`) and override an agentic CLI's single safety flag. Only each adapter's
  explicitly-allowed flags are accepted now, and a value flag's value may not itself start with
  `-` (no flag smuggling).
- **OpenAI adapter no longer sends the host's env API key to a message-supplied base URL.** That
  combination could exfiltrate an operator-configured key; the endpoint and key must now come
  from the same source.
- A malformed message (`null` / non-object frame) is rejected cleanly instead of crashing the
  host, and top-level `unhandledRejection`/`uncaughtException` guards keep the connection alive.

**Robustness**
- `stderr` is size-capped (was unbounded); on timeout the whole process tree is killed on POSIX
  (not just the direct child); concurrent in-flight requests are capped.

**Extensibility**
- New `prompt` passthrough task: the extension can run a client-supplied prompt and get the raw
  (optionally JSON-parsed) model output back, so new AI features ship without a host edit.
- The health response now advertises `capabilities` (types, tasks, passthrough, adapters) so the
  extension can feature-detect instead of probing for "Unknown task" errors.

## 0.1.4 — 2026-07-19
Organize fixes for Edge + Advanced settings.

**Fixes**
- **Organize now works on Edge (and any Chromium with non-Chrome root ids).** Root folder
  ids are read from the live tree instead of assuming Chrome's `1/2/3` — Edge's "Other
  favourites" is `203` (plus a `722` "Workspaces" root), so its loose bookmarks were being
  skipped. New folders now land under the real "Other bookmarks" root.
- Move suggestions show their **destination folder as a chip** (leaf name, full path on hover)
  instead of a redundant sentence.
- Organize no longer reports a misleading "looks tidy" when it actually produced nothing —
  it says why (no candidates / model returned nothing / moves matched no bookmark / all moves
  skipped by a protection / the helper is out of date).

**Features**
- **Advanced settings** (warning-gated): debug logging; Claude "Load MCP servers" / "Load
  plugins & settings" toggles (default off = faster, side-effect-free, OAuth login intact);
  and a per-backend **extra CLI flags** field for CLI flag changes or obscure CLIs. Flags are
  validated host-side against a denylist (tool/file/permission grants, sandbox, mcp-config,
  plugins/settings, `--bare`, etc. are rejected).

## 0.1.3 — 2026-07-16
- **Show the host bridge version in the panel.** The connection banner now reads
  e.g. "Claude CLI connected (2.1.209) · bridge v0.1.3", so you can confirm which
  native-host version the extension is actually talking to (the CLI version and
  the bridge version were previously indistinguishable). The host reports its own
  version in the `health` response.

## 0.1.2 — 2026-07-16
Organize bookmarks into folders (AI), plus bookmark-cleanup status grouping.

**Features**
- **Organize/categorize bookmarks into folders** with your chosen method: *match* (sort into
  existing folders only, no new folders), *additive* (keep existing folders, add category
  folders, sort loose bookmarks), or *full* (reorganize everything, including already-filed
  bookmarks). New folders are created under "Other Bookmarks".
- Protections, enforced in code (not left to the model): the **Bookmarks Bar is never touched**
  by default, whitelisted folders and their contents are never touched, and empty folders can
  optionally be removed after sorting. Every move/removal is a reviewable, undoable suggestion.
- Bookmark cleanup can now be **grouped by status** (Not found 404 / Gone 410 / Unreachable /
  Duplicate / Not visited) via a panel toggle; the dead-link check records the real HTTP status.

**Host**
- New native-host task `organize-bookmarks` (prompt + parser). Additive: existing tasks are
  unchanged. An older host paired with the new extension simply skips the organize scan.
- New reversible actions `moveBookmark` and `removeFolder` (empty-guarded).

## 0.1.1 — 2026-07-15
Host package fixes.
- **Windows: `npx` install now registers the native host.** The `bin` (`cli.js`) skipped the
  `reg add` step, so on Windows the manifest was written but never registered — the browser
  (which finds native hosts via the registry there) couldn't reach it. `install`/`repair`/
  `uninstall` now run the registry commands via a shared `runRegistryCommands` helper.
- Corrected the npm package `homepage` (lusk.dev) and `repository` URL
  (`LUSKTECH/browser-organizer`) — the 0.1.0 metadata pointed at the old domain/repo name.
- Fixed CI: `esbuild`/`postject` are fetched on demand via `npx` in `build:sea`, so they were
  removed from `devDependencies` (they had desynced `package-lock.json` and broken `npm ci`);
  their versions are now pinned in `scripts/build-sea.mjs`.

## 0.1.0 — 2026-07-14
First release.

**Features**
- Group open tabs by topic; detect forgotten/stale tabs (close or suspend, saving important
  ones first); auto-bookmark useful pages into tidy folders; clean duplicate/stale/dead
  bookmarks.
- Duplicate open-tab detection (local, no AI). Per-window or all-windows scope.
- Natural-language commands (side panel + `org` omnibox keyword). Save/restore named sessions.
- Scheduled auto-mode with one-click undo and an undo-history dialog. Whitelist + "never
  suggest this" learning.
- Six local AI CLI backends (Claude Code, Antigravity, Kiro, Copilot, Codex, Ollama) plus a
  host-side OpenAI-compatible API backend (OpenAI/OpenRouter/Groq/LM Studio/vLLM).

**Distribution**
- The helper installs into a stable per-user home (`~/.browser-organizer`,
  `%LOCALAPPDATA%\BrowserOrganizer`) with the browser manifest pointing there — the
  repo/bundle/npx cache can be deleted after install. `install`/`repair`/`uninstall`.
- Directory-independent install for technical users: `npx @lusktech/browser-organizer-host`
  (dependency-free npm package). The extension ID is baked in, so no arguments are needed.
- Standalone path for non-technical users: a Node SEA binary (`npm run build:sea`) that
  self-registers via `--install`/`--uninstall`, per-OS installer sources under `installer/`
  (Inno Setup / `.pkg` / `.deb`/`.rpm` / portable `install.sh`), and a signed/notarized
  release CI matrix (`.github/workflows/release-host.yml`).

**Quality / security**
- Full security + concurrency audit remediation: serialized storage read-modify-write,
  single-flight scans, incremental undo persistence, native-host stdin-crash guard, URL
  credential/redaction hardening, SSRF guard for dead-link checks, no-shell installer.
- 256 unit tests + 21 Playwright E2E; ESLint (security-first `no-unsanitized`) gate; CI.

**Packaging**
- Store zip (`npm run package`) and self-host bundle (`npm run package:selfhost`).
- Generated 16/48/128 icons; native-host `install`/`repair`/`uninstall` support.
