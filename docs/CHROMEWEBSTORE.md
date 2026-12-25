# Chrome Web Store / Edge Add-ons Listing: Browser Organizer

_Last updated: 2026-09-23_

**Publisher:** Lusk Technologies · **Website:** https://lusk.tech ·
**Privacy policy:** https://lusk.dev/browser-organizer/privacy · **Contact:** hello@lusk.dev

## Short description (≤132 chars)
Organize tabs & bookmarks with your own AI (local CLI or API): group tabs, close stale ones, tidy bookmarks. Review or auto-apply.

<!-- 130 chars. The store "summary" field caps at 132. -->

## Detailed description
Browser Organizer turns a 200-tab mess into order. Click one button and it groups your
open tabs by topic, flags forgotten tabs you can close (saving any worth keeping first),
files genuinely useful pages into tidy bookmark folders, and finds stale, dead, or
duplicate bookmarks to remove. You review every change before it happens, or turn on
automatic mode with one-click undo.

All processing runs through a small helper program on your own computer, which calls your
own AI CLI (Claude Code, Antigravity, Kiro, Copilot, Codex, or local Ollama), or an
OpenAI-compatible endpoint you configure. Tab titles and URLs are sent to that provider
under your own subscription, along with the text of any command you type. If you turn on
"Sort bookmarks" (off by default), the title, cleaned URL and folder of the bookmarks being
sorted, plus your folder names, go to that provider too; browsing
history never leaves your machine. Nothing is ever sent to our servers (we operate none).

## Permission justifications
- **tabs**: Read tab titles and URLs to suggest groupings and identify forgotten tabs.
- **tabGroups**: Create and label tab groups when organizing open tabs in place.
- **bookmarks**: Read your bookmarks to find duplicates/stale entries, spot open tabs you have
  already bookmarked, and create new ones.
- **history**: Check when a bookmarked page was last visited, to identify stale bookmarks.
- **storage**: Save your settings (synced via Chrome's own account sync when the user has
  Chrome Sync turned on and hasn't excluded Extensions from what syncs; otherwise local-only),
  plus tab-activity timestamps and the undo log (always local-only).
- **alarms**: Run scheduled organization passes and prune the undo log in auto mode.
- **sidePanel**: Show the review dashboard where you approve suggested changes.
- **nativeMessaging**: Communicate with the local helper that runs your AI CLI (see reviewer note).
- **notifications**: Tell you when a scheduled pass finishes and changes are ready/applied.
- **optional_host_permissions `<all_urls>`**: Requested at runtime only if you enable
  dead-link scanning, to check whether bookmarked pages still load. Not granted at install.
  The extension never reads page contents. It only checks the HTTP status.
- **optional_host_permissions `https://registry.npmjs.org/*`**: Requested at runtime only if
  you enable "Check npm for a newer helper" under Advanced settings, to read the published
  version of the helper package. Not granted at install; off by default. Only the version
  number is read, and no personal data is sent.

## Privacy
Privacy policy URL: **https://lusk.dev/browser-organizer/privacy** (source: `docs/privacy.html`).
Contact email: **hello@lusk.dev**. Enter both in the store's privacy/contact fields.
Tab titles and URLs (query strings/fragments stripped, private/loopback hosts coarsened to
origin, embedded credentials removed) are sent to your AI provider under your own
subscription, via your local helper. If "Sort bookmarks" is on (off by default), the title,
cleaned URL and folder path of each bookmark being sorted, and your folder names, are sent
the same way; protected folders, the Bookmarks Bar (while protected) and protected domains
are never sent. Browsing history is never sent anywhere. No data ever reaches the extension developer's servers; we operate none.

**Data-safety form note (publisher decision):** if "Sort bookmarks" stays available, bookmark titles and URLs sent to a user-chosen AI provider may need declaring in the dashboard's data-use answers. Whether and how to declare it is the publisher's call.

Other data: settings (feature toggles, protected folders/domains, chosen AI
backend) are stored via `chrome.storage.sync`, which only actually leaves the device when the
user has Chrome Sync turned on and hasn't excluded Extensions from what syncs (otherwise it
behaves like local storage). Check whatever box the dashboard's data-use questionnaire uses
for data synced through the browser's own account sync in that case; this is Chrome Sync, not
a developer-operated server. Tab-activity
timestamps, the undo log, and the
(encrypted) OpenAI-compatible API key use `chrome.storage.local` and are never synced.

## Notes for reviewers (IMPORTANT: read before testing)
This extension is the front-end for a **local companion helper** ("native messaging host")
that runs the user's own AI CLI. Because a native host cannot be distributed inside a store
package, the helper is installed once, separately, by the user:

0. On first install the extension opens a welcome tab with a guided setup wizard (find the
   extension, register the helper, pick and test an AI backend). It can be skipped, never opens
   on updates, and uses no extra permissions.
1. Until the helper is installed, the side panel shows an onboarding card with the exact
   one-line command to run. The extension loads and is safe, but analysis is inactive.
2. After the one-time install, all features work. To exercise functionality during review,
   install the helper the easy way: with Node 20+ present, run
   `npx @lusktech/browser-organizer-host` (works from any directory), or run the per-OS
   installer from the releases page (no Node required). See `INSTALL.md`.

Key safety facts:
- **No developer servers exist.** Tab titles/URLs go only to the *user's own* AI provider via
  the *user's own* subscription; history stays on-device, and bookmarks are sent only by the optional, off-by-default "Sort bookmarks".
- `nativeMessaging` is used **solely** to talk to that local helper. The helper runs only a
  fixed set of known CLIs (or an HTTPS OpenAI-compatible endpoint). The command, arguments and environment are resolved on your machine. The only
  per-request input is the OpenAI-compatible key, base URL and model entered in Settings. See
  [`security-model.md`](security-model.md).
- The development manifest's `key` is this item's own store key, so the unpacked ID equals the
  store-assigned ID and the helper's `allowed_origins` stays valid; please keep the ID stable.

## Test instructions (Access tab › "Test instructions", 500 characters max)
Paste this verbatim (456 characters). There is no username or password.

```
No login needed. A free local helper is required (store packages can't bundle native hosts); without it the side panel loads, shows setup steps, and Open tabs/Sessions/Settings work. Full test: install Node 20+, click "Copy command" in the side panel card, run it in a terminal, click "Recheck connection". Then Settings > AI backend: Ollama (ollama.com; run `ollama pull llama3.2`) or any OpenAI-compatible URL + key. Then Analyze > Apply selected > Undo.
```

### Extended steps (for support or a reviewer follow-up; too long for the field)
```
No login is needed. This extension is the front-end for a small local helper (a native
messaging host) that runs the user's own AI backend. Store packages cannot contain a native
host, so the helper is installed once, separately.

WITHOUT the helper (extension loads and is safe): click the toolbar icon. The side panel opens
and shows a "Connect your AI" card with the exact setup command. "Open tabs", "Sessions"
(save/restore a window) and "Settings" work without it; the Analyze/Run buttons stay disabled
until the helper is connected.

FULL FUNCTIONALITY (about 2 minutes; Node.js 20+ required):
1. In the side panel card, click "Copy command" and run it in a terminal. It looks like:
   npx @lusktech/browser-organizer-host install chrome,edge <extension-id>
2. Click "Recheck connection" (or reload the extension). The banner turns green once the helper
   can reach an AI backend.
3. Pick a backend in Settings > AI backend. Any one works: a local CLI (Claude Code, Codex,
   Copilot, Kiro, Antigravity, or Ollama) or "OpenAI-compatible API" with a Base URL and API
   key. Easiest with no account: install Ollama (https://ollama.com), run `ollama pull llama3.2`,
   and choose "Ollama (local)".
4. Open several tabs, click "Analyze my tabs & bookmarks", review the suggestions, click
   "Apply selected", then undo from the toast or "Undo history". Nothing is changed without
   the user's approval.

Tab titles and URLs go only to the AI backend the user chose; nothing is sent to the developer.
```

## Version history
- **0.4.0** (2026-12-24): A Close bookmarked tabs button (local, no AI), commands that can list tabs and
  check them against your bookmarks (compared on your device, not sent), long titles and URLs
  kept inside the panel, and one row layout for all tab suggestions. No new permissions.
- **0.3.1** (2026-12-23): Plain messages when an AI request fails (timeout, usage limit, sign-in,
  too many tabs), and low reasoning effort for the Antigravity CLI so grouping tabs no longer
  times out (needs the 0.3.1 helper). Side panel layout fixes. No new permissions.
- **0.3.0** (2026-11-26): Grouping rules (no AI), snooze tabs (with an optional keyboard
  shortcut), automatic and manual bookmark backups, a Remove duplicates button that ignores
  tracking parameters, a "Leave pinned tabs alone" setting, a floating action bar for long
  suggestion lists, and protected folders, the Bookmarks Bar and protected domains kept out of
  AI requests. Privacy wording corrected for "Sort bookmarks". No new permissions.
- **0.2.0** (2026-10-29): First-run setup wizard, Extension options link, and fixes from a full
  code audit.
- **0.1.9** (2026-10-12): Store extension ID adopted; release automation.
- **0.1.8** (2026-09-22): UX/UI refresh and accessibility enhancements (WCAG 2.1 AA); native
  host packaged for npm.
- **0.1.7** (2026-09-20): Reliability/bug-fix release addressing 11 findings from a systematic
  codebase audit across the extension and native host.
- **0.1.6-beta** (2026-08-27): Security/code audit across the extension and native host
  (stale-plan protections re-validated at apply time, CLI-adapter sandbox hardening,
  message-sender validation, permission cleanup), plus a side-panel UX pass.
- **0.1.5** (2026-07-19): Native-host security hardening (per-adapter flag allowlist, OpenAI
  SSRF fix, host crash-hardening) and an extension-only `prompt` passthrough extensibility path.
- **0.1.4** (2026-07-19): Organize fixes for Edge (non-Chrome root bookmark folder ids) plus
  Advanced settings (CLI control, debug logging).
- **0.1.3** (2026-07-16): The connection banner now shows the installed native-host bridge
  version alongside the CLI version, so a stale helper install is visible at a glance.
- **0.1.2** (2026-07-16): Organize bookmarks into folders (AI-driven), plus bookmark-cleanup
  status grouping.
- **0.1.1** (2026-07-15): Host package fixes: Windows `npx` install now registers the native
  host (was silently unregistered); corrected npm package metadata.
- **0.1.0** (2026-07-11): Initial submission. Tab grouping, stale-tab detection, bookmark
  cleanup (duplicate/stale/dead-link), auto-bookmarking, per-window scope, natural-language
  commands, sessions, scheduled auto-mode with undo. Six CLI backends + OpenAI-compatible API.

## Store assets still required (not in this repo)
- [x] Real 16/48/128 px icons in `extension/icons/` and referenced in manifest (`npm run icons`)
- [x] Upload zip built from `extension/` only (`npm run package` → `dist/`)
- [x] Store icon shown on the listing page (128×128, reuse `icons/icon-128.png`)
- [x] At least one screenshot at 1280×800 (`docs/screenshots/`: overview, bookmark-cleanup,
      settings; refreshed 2026-09-23 against the current UI)
- [x] Deploy `docs/privacy.html` to https://lusk.dev/browser-organizer/privacy, live and verified
      2026-09-23. Enter it + hello@lusk.dev in the store, and fill the data-use form.
- [x] Chrome Web Store developer account ($5 one-time) / Edge Partner Center account (free)
- [x] Store-assigned ID (`klpoodibgjgibiiadnhddnnbpgckajkl`) adopted as the manifest `key` and in
      the native host `allowed_origins` (verified: ID derived from the key matches)
