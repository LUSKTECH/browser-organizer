# Browser Organizer

A Chrome and Edge extension that cleans up your tabs and bookmarks with an AI backend you bring yourself. Point it at a local AI CLI you've already signed into, or at any OpenAI-compatible API key. It groups open tabs by topic, flags the ones you forgot were open, files the pages worth keeping into bookmark folders, and clears out stale, dead, and duplicate bookmarks. Nothing happens until you approve it.

Your browsing history stays on your machine. Tab titles and URLs go to the AI provider you picked. Bookmarks go there only if you turn on "Sort bookmarks" (off by default), and then only the ones being sorted: title, a cleaned URL and folder, plus your folder names. Protected folders, the Bookmarks Bar (while "Never touch the Bookmarks Bar" is on) and protected domains are never sent.

## Screenshots

| Organize a window | Clean up bookmarks | Bring your own AI |
|:---:|:---:|:---:|
| ![Grouping open tabs into named tab groups and reviewing the suggestions](docs/screenshots/overview.png) | ![Reviewing duplicate and dead bookmarks before deleting them](docs/screenshots/bookmark-cleanup.png) | ![Choosing an AI backend and toggling what the extension scans](docs/screenshots/settings.png) |

## Requirements

- One backend: an OpenAI-compatible API key (nothing to install), or one of six supported AI CLIs you've installed and signed into. See [AI backends](#ai-backends) below.
- Chrome 116+ or Edge (any recent Chromium build).
- Node.js 20+ if you register the helper with `npx`. The standalone per-OS installer bundles its own runtime, so it needs no Node.

## AI backends

Choose a backend in **Settings → AI backend**. The extension hands each request to a small local helper (the native host), which runs that backend and returns the result. Secrets live on the host, never in the extension, and the only traffic leaving your machine is the backend's own call to its provider. Ollama is the exception: it runs the model locally, so with it selected nothing leaves at all.

Seven backends ship today. The first six are command-line tools; the last talks to an HTTP API directly.

| Backend | Command / transport | How it's invoked | Auth |
|---------|---------|------------------|------|
| Claude Code *(default)* | `claude` | `claude -p --output-format json --allowedTools '' --tools '' --disallowedTools <built-in tools>` (prompt on stdin) | saved `claude` login |
| Antigravity | `agy` | `agy --sandbox --effort low -p "<prompt>"` | saved `agy` login, or `GEMINI_API_KEY` / `ANTIGRAVITY_API_KEY` |
| Kiro | `kiro-cli` | `kiro-cli chat --no-interactive "<prompt>"` | `KIRO_API_KEY` (Kiro Pro and up) |
| GitHub Copilot | `copilot` | `copilot -s --no-ask-user -p "<prompt>"` | Copilot subscription via `COPILOT_GITHUB_TOKEN` / `GH_TOKEN` / `GITHUB_TOKEN`, or an existing `gh` login |
| OpenAI Codex | `codex` | `codex exec --sandbox read-only --skip-git-repo-check "<prompt>"` | saved ChatGPT login, or `OPENAI_API_KEY` |
| Ollama | `ollama` | `ollama run <model>` (prompt on stdin) | none; fully local |
| OpenAI-compatible API | HTTP | `POST <base>/chat/completions` | API key in **Settings** (encrypted at rest), or `BROWSER_ORGANIZER_OPENAI_API_KEY` |

Claude Code is the backend the extension falls back to when you haven't picked one; switch to any of the other six in **Settings** and they all work the same way. Five of the six CLIs return plain text and Claude returns JSON, but either way the host pulls out the strict JSON that the extension's prompts request.

The installer bakes in the absolute path of each CLI it finds. To override where a binary lives, set its env var: `BROWSER_ORGANIZER_CLI` (Claude), `BROWSER_ORGANIZER_ANTIGRAVITY_CMD`, `BROWSER_ORGANIZER_KIRO_CMD`, `BROWSER_ORGANIZER_COPILOT_CMD`, `BROWSER_ORGANIZER_CODEX_CMD`, or `BROWSER_ORGANIZER_OLLAMA_CMD`. Ollama's model comes from `BROWSER_ORGANIZER_OLLAMA_MODEL` (default `llama3.2`). If a CLI authenticates with an API key, export that key in the environment the browser launches from; the host inherits it.

### OpenAI-compatible API backend

This backend calls any `/chat/completions`-shaped endpoint straight from the native host, with no CLI in between.

The simple path: choose **OpenAI-compatible API** in **Settings** and paste your key there, along with an optional base URL and model. The key is encrypted at rest (AES-GCM, using a non-extractable WebCrypto key) in this browser's local storage on this device. It never lands in `storage.sync`, and it never leaves except as a request to the endpoint you configured. On each request the extension hands it to the local helper, and the helper makes the call.

For headless or scripted setups, skip the UI and set host-side env vars instead. They take over when no key is entered in Settings:

- `BROWSER_ORGANIZER_OPENAI_API_KEY`: bearer token
- `BROWSER_ORGANIZER_OPENAI_BASE_URL`: default `https://api.openai.com/v1`
- `BROWSER_ORGANIZER_OPENAI_MODEL`: default `gpt-4o-mini`

One adapter covers OpenAI, OpenRouter, Groq, Together, and local servers like LM Studio or vLLM; just repoint the base URL. Unlike the CLI subscriptions, this route is metered per token, and a local endpoint keeps everything on-device.

## Install (developer / unpacked)

> Handing a build to testers before the store release? [docs/TESTING.md](docs/TESTING.md) is a short, cross-platform walkthrough for loading it on Windows, macOS, and Linux.

1. Load the extension.
   - Chrome: open `chrome://extensions`, turn on Developer mode, click **Load unpacked**, and pick `extension/`.
   - Edge: the same steps at `edge://extensions`.

   The extension ID is pinned by a key in the manifest, so it's identical in both browsers and step 2 already knows it.
2. Register the native messaging host so the extension can reach your backend. From any directory:
   ```
   npx @lusktech/browser-organizer-host
   ```
   From a clone you can instead run `node native-host/cli.js`, which defaults to the pinned ID and registers both Chrome and Edge. Either way the host is copied into `~/.browser-organizer` (macOS/Linux) or `%LOCALAPPDATA%\BrowserOrganizer` (Windows), so the repo or bundle is safe to delete afterward. Non-technical users can grab the per-OS installer from the releases page and skip Node entirely; see [INSTALL.md](INSTALL.md).
3. Open the side panel from the toolbar icon and click **Analyze my tabs & bookmarks**.

## How it works

The extension collects tab and bookmark metadata, then passes the parts a feature needs to the local Node host over Chrome Native Messaging. The host runs whichever backend you selected, gets a set of suggestions back, and returns them. The only network traffic is your chosen provider's normal subscription or API call; no server of ours sits in the path. Destructive actions wait for your approval, and in auto mode they're logged so one click undoes them.

## Safety features

- **Leave pinned tabs alone** (Settings, on by default): pinned tabs are never sent to the AI, never grouped or bulk-closed, and a plan can't close one. A normal tab that duplicates a pinned tab can still be flagged; the pinned copy is the one kept.
- **Remove duplicates**: one button, no AI needed, finds duplicate open tabs and duplicate bookmarks (same URL ignoring `#fragment`, letter case, a trailing slash and, by default, tracking parameters such as `utm_*` and `fbclid`; a setting turns that off) and sends them through the usual review and undo.
- **Close bookmarked tabs**: one button, no AI needed, finds open tabs you have already bookmarked (matched like Remove duplicates) and suggests closing them. It only runs when you press it, never as part of Analyze or a scheduled run.
- **Grouping rules**: your own rules (domain, URL prefix or title text, up to 40) group tabs instantly with no AI. The "Apply rules" button works without a helper, rules run before the AI on a full Analyze, and tabs join an existing same-named group in their window.
- **Bookmark backups** (best effort): before a run that deletes or moves bookmarks, a copy of the whole bookmark tree is saved on your device (last 3, kept 30 days). If a backup can't be saved, for example because browser storage is nearly full, you're told and the run still goes ahead; per-run undo still applies. Download one as JSON or as a `bookmarks.html` file any browser can import, or restore it into a new folder; restoring never changes what you have now. "Back up now" in the same section takes one by hand.
- **Snooze tabs**: close the ticked tabs now and have them reopen later (in 3 hours, tomorrow 9:00, next Monday 9:00, or a time you pick) as background tabs; pinned tabs are skipped while "Leave pinned tabs alone" is on, private (incognito) tabs are never snoozed, undo reopens one at once, and the Snoozed list has Wake now and Delete. A snoozed page comes back as a plain link, so logins and form contents aren't restored. To snooze the current tab until tomorrow 9:00 from the keyboard, assign a shortcut to "Snooze this tab until tomorrow 9:00" at chrome://extensions/shortcuts.
- **Protected folders and domains** (also never sent to the AI; protected folders and the Bookmarks Bar are never cleaned up, and grouping rules can still group tabs on a protected domain), per-run **undo**, and a **first-run setup wizard** (reopen it from Settings).

## Development

`npm test` runs the unit suite (`node --test`, no browser needed).

## End-to-end tests

`npm run e2e` runs the Playwright suite in `e2e/`. It loads the real extension into Chrome for Testing, drives the side panel, and exercises the whole path down through the native host. Most specs run without a CLI. Five need a real backend and skip when `BORG_SKIP_CLI=1` is set.

Specs that run without a CLI:
- **tab-panel**: search, filter, and bulk-close on open tabs (no AI); closing the selected tabs, then restoring them with undo
- **snooze**: snoozes a tab from the panel, wakes it, rejects a past time, undoes a snooze, and skips a pinned tab
- **duplicate-tabs**: spots a duplicate open tab, closes it on apply, restores it on undo
- **sessions**: saves the current window as a session (closing its tabs), then restores them
- **bookmark-cleanup**: spots a duplicate bookmark, deletes it on apply, restores it on undo
- **dom-panel**: the real UI from end to end, covering *Clean bookmarks*, *Apply all*, the toast *Undo*, editing a proposed group (rename, drop a tab) followed by *Apply this group*, and the settings form persisting
- **auto-apply**: `onInstalled` schedules the alarms; auto mode applies tab actions but never auto-deletes bookmarks
- **enhancements**: the plan toolbar (filter, select all), click-to-focus, and the lower-assurance adapter note
- **notification**: a basic notification with a generated icon succeeds
- **undo-and-muted**: the undo-history dialog reverts a run, and the muted list works
- **openai-key**: entering, storing, and clearing the OpenAI-compatible key in Settings
- **options-page**: the Extension options page
- **wizard**: the first-run setup wizard

Specs that need a CLI (they use whichever backend is configured, which defaults to `claude`, and skip under `BORG_SKIP_CLI=1`):
- **health**: the panel reports the backend connected
- **grouping**: clusters tabs and checks that a real Chrome tab group forms
- **command**: turns a natural-language instruction into an actionable plan
- **stale-tabs**: seeds a long-idle tab and checks the backend proposes closing or suspending it
- **organize-bookmarks**: sorts loose bookmarks into a folder, and undo restores them

Dead-link detection's HTTP logic has its own real-server integration test (`test/dead-link-integration.test.js`, part of `npm test`). The full in-browser dead-link flow isn't automated, because granting the optional `<all_urls>` permission needs a Chrome prompt that can't be accepted headlessly.

To run the suite on Linux, WSL, or CI you need the default CLI (`claude`) on PATH plus `xvfb` for a virtual display; the `e2e` script wraps the run in `xvfb-run`. Google Chrome's branded builds dropped `--load-extension`, so the suite uses Playwright's bundled Chromium (Chrome for Testing); install it once with `npx playwright install chromium`. Set `BORG_SKIP_CLI=1` to skip the five CLI-backed specs in offline or fast CI. The fixture registers the native host on its own, so there's no manual install-host step.
