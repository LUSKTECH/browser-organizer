import { getSettings, setSettings, getRules, setRules } from '../lib/storage.js';
import { installActivityListeners, reconcile } from '../lib/activity-tracker.js';
import { createNativeClient } from '../lib/native-client.js';
import { buildPlan, partitionForApply, applyItems, runCommand, recordDecision, ignoreKey } from '../lib/orchestrator.js';
import { applyItem } from '../lib/executor.js';
import { collectTree } from '../lib/bookmark-collector.js';
import { recordUndo, reverseEntry, pruneUndo, getUndoLog, claimUndoEntries, restoreUndoEntries, remapEntries } from '../lib/undo-log.js';
import { listSessions, saveCurrentWindowSession, restoreSession, removeSession, renameSession, mutateSessions } from '../lib/sessions.js';
import { parseOmnibox } from '../lib/omnibox.js';
import { digestText } from '../lib/plan-summary.js';
import { withLock } from '../lib/mutex.js';
import { uniqueId } from '../lib/ids.js';
import { makeSnooze, nextWake, addSnoozes, wakeAtError, wakeEntries, reconcileSnoozes, selectSnoozable, cleanSnoozed, presetTime, snoozeNoticeText } from '../lib/snooze.js';
import { getSecret } from '../lib/secret-store.js';
import { PROBE_ADAPTERS, TEST_PROMPT, normalizeState } from '../lib/onboarding.js';
import { needsBackup, buildSnapshot, saveSnapshot, listSnapshots, getSnapshot, pruneSnapshots, restoreSnapshot, toNetscapeHtml, snapshotLabel } from '../lib/bookmark-backup.js';

const errText = (err) => String((err && err.message) || err);

// Creates the native client, attaching the openai adapter's UI-entered config
// (key decrypted from secret-store here, base/model from settings) so the host
// resolves them per-request. Other adapters send no config.
// Advanced-settings CLI controls for the active adapter, sent with every request.
// The host re-validates (sanitizeCli) — this is convenience, not a trust boundary.
function cliExtrasFor(settings) {
  const adv = settings.advancedCli || {};
  return {
    cli: {
      loadMcpServers: adv.loadMcpServers === true,
      loadPluginsSettings: adv.loadPluginsSettings === true,
      extraArgs: (adv.extraArgs && adv.extraArgs[settings.adapter]) || '',
    },
  };
}

// `override` ({apiKey, baseUrl, model}, all optional strings) is merged over the saved
// openai config for this one client only; the wizard uses it to test unsaved values.
async function makeClient(settings, override = null) {
  const extras = cliExtrasFor(settings);
  if (settings.adapter === 'openai') {
    const o = override || {};
    extras.config = {
      apiKey: o.apiKey || await getSecret('openaiApiKey'),
      baseUrl: typeof o.baseUrl === 'string' ? o.baseUrl : (settings.openaiBaseUrl || ''),
      model: typeof o.model === 'string' ? o.model : (settings.openaiModel || ''),
    };
  }
  return createNativeClient({ requestExtras: extras });
}

const ALARM_SCAN = 'organizer-scan';
const ALARM_PRUNE = 'organizer-prune';
const ALARM_SNOOZE = 'organizer-snooze';

// Progress streaming: the panel opens a port named 'scan' before requesting a
// run; runScan broadcasts {progress} to every connected scan port.
const scanPorts = new Set();

chrome.runtime.onConnect.addListener((port) => {
  if (port.sender?.id !== chrome.runtime.id) return; // ignore connections from anything but ourselves
  if (port.name !== 'scan') return;
  scanPorts.add(port);
  port.onDisconnect.addListener(() => scanPorts.delete(port));
});

function broadcastProgress(phase, done, total) {
  for (const port of scanPorts) {
    try { port.postMessage({ progress: { phase, done, total } }); } catch { /* port gone */ }
  }
}

chrome.action.onClicked.addListener(async (tab) => {
  await chrome.sidePanel.open({ windowId: tab.windowId });
});

chrome.runtime.onInstalled.addListener(async (details) => {
  // First install only (never on update): show where the extension lives and walk through setup.
  if (details && details.reason === 'install') {
    await chrome.storage.local.set({ onboarding: normalizeState(null) });
    await chrome.tabs.create({ url: chrome.runtime.getURL('welcome/welcome.html') });
  }
  const settings = await getSettings();
  await chrome.alarms.create(ALARM_SCAN, { periodInMinutes: settings.scanIntervalMinutes });
  await chrome.alarms.create(ALARM_PRUNE, { periodInMinutes: 1440 });
  await reconcileSnoozed();
});

// Keep the scheduled-scan cadence in sync when it changes — but ONLY when the
// interval actually changed. chrome.alarms.create restarts the countdown, so
// recreating on every settings write (incl. each ignore/decision update or a
// remote sync echo) would perpetually defer the scan.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'sync' || !changes.settings) return;
  const newMin = changes.settings.newValue && changes.settings.newValue.scanIntervalMinutes;
  if (newMin == null) return;
  const oldMin = changes.settings.oldValue && changes.settings.oldValue.scanIntervalMinutes;
  if (oldMin === newMin) return;
  await chrome.alarms.create(ALARM_SCAN, { periodInMinutes: newMin });
});

chrome.runtime.onStartup.addListener(async () => {
  const now = Date.now();
  const rawTabs = await chrome.tabs.query({});
  // Share the 'tabActivity' lock with the activity listeners so this startup
  // reconcile can't clobber a concurrently-written timestamp.
  await withLock('tabActivity', async () => {
    const { tabActivity = {} } = await chrome.storage.local.get('tabActivity');
    await chrome.storage.local.set({ tabActivity: reconcile(tabActivity, rawTabs, now) });
  });
  await chrome.storage.local.remove('currentPlan'); // a plan saved by an earlier install is stale
  await reconcileSnoozed();
});

installActivityListeners(chrome);

chrome.commands.onCommand.addListener(async (command) => {
  if (command === 'run-scan') await backgroundScan('Scan failed');
  if (command === 'open-panel') {
    const win = await chrome.windows.getLastFocused();
    await chrome.sidePanel.open({ windowId: win.id });
  }
  if (command === 'snooze-tab') await notify((await snoozeActiveTab()).message);
});

// A command that only lists tabs leaves the suggestions already on screen alone.
async function saveCommandPlan({ items, matches }) {
  if (matches && !items.length) return;
  await withLock('currentPlan', () => chrome.storage.local.set({ currentPlan: items }));
}

chrome.omnibox.onInputEntered.addListener(async (text) => {
  const { instruction } = parseOmnibox(text);
  if (!instruction) return;
  const settings = await getSettings();
  const win = await chrome.windows.getLastFocused();
  const client = await makeClient(settings);
  try {
    const res = await runCommand(instruction, { nativeClient: client, windowId: win.id, settings });
    await saveCommandPlan(res);
    // The panel may not be open yet, so leave the matches where this window's panel picks them up (tabs-view.js).
    if (res.matches) await chrome.storage.session.set({ [`tabMatches:${win.id}`]: { tabs: res.matches, query: instruction, at: Date.now() } });
    await chrome.sidePanel.open({ windowId: win.id });
  } finally {
    client.disconnect();
  }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_SNOOZE) { await reconcileSnoozed(); return; }
  const settings = await getSettings();
  if (alarm.name === ALARM_PRUNE) {
    await pruneUndo(Date.now(), settings.undoRetentionDays);
    await pruneSnapshots();
    return;
  }
  if (alarm.name === ALARM_SCAN && settings.automationMode === 'auto') {
    await backgroundScan('Scheduled scan failed');
  }
});

// ---- Snoozed tabs ----
// chrome.storage.local.snoozed holds the entries; ONE alarm tracks the earliest wake time.
// Every read-modify-write runs under withLock('snoozed') (undo-log.js takes the same lock).

const getSnoozed = async () => (await chrome.storage.local.get('snoozed')).snoozed || [];

async function scheduleSnoozeAlarm(list) {
  const when = nextWake(list);
  if (when == null) await chrome.alarms.clear(ALARM_SNOOZE);
  else await chrome.alarms.create(ALARM_SNOOZE, { when });
}

// Open `entry` as a background tab in the last-focused normal window (any window if that lookup fails).
async function openSnoozed(entry) {
  let windowId;
  try { windowId = (await chrome.windows.getLastFocused({ windowTypes: ['normal'] })).id; } catch { /* none focused */ }
  try {
    await chrome.tabs.create({ url: entry.url, active: false, windowId });
  } catch {
    await chrome.tabs.create({ url: entry.url, active: false });
  }
}

const openTabUrls = async () => (await chrome.tabs.query({})).map((t) => t.url);

// Reopens the entries named by `ids` (or every due one when `ids` is null) and returns how many woke.
// wakeEntries marks them under the 'snoozed' lock, opens them outside it and removes the opened ones,
// so a worker that dies mid-wake loses nothing. The outer 'snoozeWake' lock keeps two wakes from
// mistaking each other's in-flight entries for interrupted ones.
function wakeSnoozed(ids = null) {
  return withLock('snoozeWake', async () => {
    const { woke } = await wakeEntries({
      read: getSnoozed,
      write: async (snoozed) => { await chrome.storage.local.set({ snoozed }); await scheduleSnoozeAlarm(snoozed); },
      open: openSnoozed,
      openUrls: openTabUrls,
      lock: (fn) => withLock('snoozed', fn),
      ids,
    });
    return woke;
  });
}

// Alarm, browser start and install all land here: wake what is due, tell the user once.
const reconcileSnoozed = () => reconcileSnoozes({
  wake: wakeSnoozed,
  notify: (n) => notify(`${n} snoozed tab${n === 1 ? '' : 's'} woke up`),
  rearm: (when) => chrome.alarms.create(ALARM_SNOOZE, { when }),
});

// Hotkey and alarm scans have no panel to show an error in, so surface a failure as a notification.
async function backgroundScan(failLabel) {
  try { await runScan({ background: true }); }
  catch (err) { await notify(`${failLabel}: ${errText(err)}`); }
}

// Single-flight: three callers (panel, hotkey, 12h alarm) can trigger a scan.
// Overlapping scans would interleave read-modify-write on deadCursor/deadStrikes/
// currentPlan and corrupt them. A second caller with the SAME scope+features
// joins the in-flight run; a caller with DIFFERENT scope (e.g. the panel asks
// for one window while a background all-windows scan runs) must NOT receive the
// other run's plan, so it waits and then runs with its own parameters.
// Each run gets its own cancel token so a Cancel targets exactly one scan.
let scanInFlight = null;
let scanInFlightSig = null;
let currentScanCancel = null;
const queuedRuns = new Set(); // runs waiting behind an in-flight run of a different scope; Cancel drops them

function scanSig(deps = {}) {
  return JSON.stringify({ w: deps.windowId ?? null, f: deps.features ?? null });
}

function runScan(deps = {}) {
  const sig = scanSig(deps);
  if (scanInFlight) {
    if (scanInFlightSig === sig) return scanInFlight;
    // Different scope/features: chain after the current run rather than return it.
    const queued = { cancelled: false };
    queuedRuns.add(queued);
    const next = () => {
      queuedRuns.delete(queued);
      return queued.cancelled ? { cancelled: true } : runScan(deps);
    };
    return scanInFlight.then(next, next);
  }
  scanInFlightSig = sig;
  const token = { cancelled: false };
  currentScanCancel = token;
  const onProgress = deps.onProgress || broadcastProgress;
  const shouldCancel = deps.shouldCancel || (() => token.cancelled);
  scanInFlight = (async () => {
    const settings = await getSettings();
    const nativeClient = await makeClient(settings);
    const warnings = [];
    try {
      const items = await buildPlan({ settings, nativeClient, onProgress, shouldCancel, onWarning: (w) => warnings.push(w), features: deps.features, windowId: deps.windowId ?? null });
      if (settings.debugLogging) console.info('[organizer] scan produced', items.length, 'item(s),', warnings.length, 'warning(s)');
      const { autoApply, needsReview } = partitionForApply(items, settings);
      await withLock('currentPlan', () => chrome.storage.local.set({ currentPlan: needsReview }));
      if (autoApply.length) {
        const runId = uniqueId('run-');
        const { folders, rootIds, barId, otherId } = await collectTree(chrome);
        const backup = await backupBeforeApply(autoApply);
        const res = await applyItems(autoApply, { runId, applyItem: (i) => applyItem(i, { runId, settings, folders, rootIds, barId, otherId }), recordUndo });
        await notify(`Applied ${res.applied.length} changes (${res.failed.length} failed). Undo available.${backup.error ? ` Bookmark backup could not be saved: ${backup.error}` : ''}`);
      } else if (needsReview.length && deps.background) {
        // Only notify for background/scheduled scans; a foreground run already shows the panel.
        await notify(digestText(needsReview));
      }
      return { items, warnings };
    } finally {
      nativeClient.disconnect();
    }
  })().finally(() => { scanInFlight = null; scanInFlightSig = null; currentScanCancel = null; });
  return scanInFlight;
}

// Clicking a background digest notification opens the panel. sidePanel.open may
// require a user gesture that a notification click doesn't carry in every
// browser, so fall back to opening the panel page as a tab.
chrome.notifications.onClicked.addListener(async () => {
  const win = await chrome.windows.getLastFocused();
  try {
    await chrome.sidePanel.open({ windowId: win.id });
  } catch {
    await chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel/sidepanel.html') });
  }
});

// A `basic` notification requires an iconUrl (Edge rejects it otherwise). We
// render one at runtime via OffscreenCanvas so no packaged image file is needed,
// and memoize it.
let _iconUrl = null;
async function notificationIcon() {
  if (_iconUrl) return _iconUrl;
  const canvas = new OffscreenCanvas(128, 128);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#16a34a';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 84px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('B', 64, 74);
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  _iconUrl = `data:image/png;base64,${btoa(bin)}`;
  return _iconUrl;
}

async function notify(message) {
  try {
    await chrome.notifications.create({ type: 'basic', iconUrl: await notificationIcon(), title: 'Browser Organizer', message });
  } catch { /* notifications are best-effort */ }
}

// Snapshot the bookmark tree before a batch that deletes or rearranges bookmarks. A failed backup
// is reported, never fatal: the user still gets the run they asked for (and per-run undo).
async function backupBeforeApply(items) {
  if (!needsBackup(items)) return { taken: false };
  try {
    await saveSnapshot(buildSnapshot(await chrome.bookmarks.getTree()));
    return { taken: true };
  } catch (err) {
    console.warn('[organizer] bookmark backup failed:', err);
    return { taken: false, error: errText(err) };
  }
}

// ---- Message handlers (one function per command; dispatched by the map below) ----

async function handleRun(m) {
  const res = await runScan({ features: m.features, windowId: m.windowId ?? null });
  if (res.cancelled) return { ok: true, items: [], warnings: [], cancelled: true };
  return { ok: true, items: res.items, warnings: res.warnings };
}

function handleCancel() {
  if (currentScanCancel) currentScanCancel.cancelled = true;
  for (const q of queuedRuns) q.cancelled = true; // a queued run must not start after Cancel
  return { ok: true };
}

// The single settings writer. The side panel and service worker run in separate
// JS contexts with separate in-memory locks, so a panel writing settings directly
// couldn't be serialized against SW writers (handleIgnore etc.) — last write wins
// and clobbers. Routing every panel settings write through here puts all writers
// in ONE context under ONE 'settings' lock.
async function handleSetSettings(m) {
  return withLock('settings', async () => ({ ok: true, settings: await setSettings(m.patch || {}) }));
}

async function handleIgnore(m) {
  // Serialize with other settings writers so concurrent rejects don't clobber.
  return withLock('settings', async () => {
    const settings = await getSettings();
    const next = [...new Set([...(settings.ignore || []), ...(m.keys || [])])];
    let decisions = settings.decisions || {};
    for (const item of m.items || []) decisions = recordDecision(decisions, item, 'reject');
    await setSettings({ ignore: next, decisions });
    return { ok: true, ignore: next };
  }).then(async (res) => {
    // Drop the muted items from the stored plan too, or reopening the panel brings
    // them back and "Apply all" would apply them. Separate lock, taken after the settings one.
    const muted = new Set(m.keys || []);
    await withLock('currentPlan', async () => {
      const { currentPlan = [] } = await chrome.storage.local.get('currentPlan');
      const remaining = currentPlan.filter((i) => !muted.has(ignoreKey(i)));
      if (remaining.length !== currentPlan.length) await chrome.storage.local.set({ currentPlan: remaining });
    });
    return res;
  });
}

async function handleListOpenTabs(m) {
  // Include browser pages (chrome://, edge://, about:) too — the panel tags them
  // so the user can still bulk-close them; the AI send-path elsewhere still only
  // ever sees http(s) URLs. Exclude our own extension pages, about:blank, and
  // empty/loading tabs so the list stays meaningful.
  const all = await chrome.tabs.query(m.windowId ? { windowId: m.windowId } : {});
  const tabs = all
    .filter((t) => t.id != null && t.url && t.url !== 'about:blank' && !/^chrome-extension:|^moz-extension:/i.test(t.url))
    .map((t) => ({ id: t.id, title: t.title || '', url: t.url, pinned: !!t.pinned, windowId: t.windowId, groupId: t.groupId }));
  return { ok: true, tabs };
}

async function handleFocusTab(m) {
  const t = await chrome.tabs.get(m.tabId).catch(() => null);
  if (t) { await chrome.tabs.update(t.id, { active: true }); await chrome.windows.update(t.windowId, { focused: true }); }
  return { ok: !!t };
}

async function handleCloseTabs(m) {
  // Manual, explicit bulk close (no AI). Records undo only for tabs that were
  // actually removed, so "Undo" can't re-create still-open tabs.
  const runId = uniqueId('run-');
  const wanted = new Set(m.tabIds || []);
  const skipPinned = (await getSettings()).ignorePinnedTabs !== false;
  const targets = (await chrome.tabs.query({})).filter((t) => wanted.has(t.id) && !(skipPinned && t.pinned));
  if (!targets.length) return { ok: true, closed: 0 };
  try { await chrome.tabs.remove(targets.map((t) => t.id)); } catch { /* a tab vanished mid-call; the re-query below tells which actually closed */ }
  const stillOpen = new Set((await chrome.tabs.query({})).map((t) => t.id));
  const entries = targets
    .filter((t) => !stillOpen.has(t.id))
    .map((t) => ({ undoId: uniqueId(), runId, ts: Date.now(), action: 'closeTab', label: `Close tab: ${t.title || t.url}`, reverse: { url: t.url, windowId: t.windowId, index: t.index, pinned: t.pinned } }));
  if (entries.length) await recordUndo(entries);
  return { ok: true, closed: entries.length };
}

// Closing every tab of a window closes the window (and the browser, if it is the last one), so
// give each such window a blank New Tab page first.
async function keepWindowsOpen(targets) {
  const closing = new Set(targets.map((t) => t.id));
  const byWindow = new Map();
  for (const t of await chrome.tabs.query({})) byWindow.set(t.windowId, [...(byWindow.get(t.windowId) || []), t]);
  for (const [windowId, tabs] of byWindow) {
    if (tabs.every((t) => closing.has(t.id))) await chrome.tabs.create({ windowId, active: true });
  }
}

// Removes entries by id (best effort on the alarm: a stale alarm only fires early and finds nothing).
const dropSnoozed = (ids) => withLock('snoozed', async () => {
  const next = (await getSnoozed()).filter((e) => !ids.has(e.id));
  await chrome.storage.local.set({ snoozed: next });
  try { await scheduleSnoozeAlarm(next); } catch (err) { console.warn('[organizer] could not update snooze alarm:', err); }
});

// Stores the entries and arms the alarm; if the alarm can't be set, takes them out again and throws.
async function storeSnoozes(entries) {
  await withLock('snoozed', async () => {
    const next = addSnoozes(await getSnoozed(), entries); // throws over the cap
    await chrome.storage.local.set({ snoozed: next });
    try { await scheduleSnoozeAlarm(next); } catch (err) {
      await chrome.storage.local.set({ snoozed: next.filter((e) => !entries.includes(e)) });
      throw err;
    }
  });
}

async function snoozeTabsNow(m) {
  const wanted = new Set(m.tabIds || []);
  const ignorePinned = (await getSettings()).ignorePinnedTabs !== false;
  const { targets, privateCount } = selectSnoozable((await chrome.tabs.query({})).filter((t) => wanted.has(t.id)), { ignorePinned });
  if (!targets.length) return { ok: true, snoozed: 0, skipped: wanted.size, privateSkipped: privateCount };
  const now = Date.now();
  const made = targets.map((t) => ({ tab: t, entry: makeSnooze({ url: t.url, title: t.title, wakeAt: m.wakeAt }, now) }));
  addSnoozes(await getSnoozed(), made.map((x) => x.entry)); // cap check first: a refused snooze leaves windows alone
  await keepWindowsOpen(targets);
  await storeSnoozes(made.map((x) => x.entry));
  try { await chrome.tabs.remove(targets.map((t) => t.id)); } catch { /* a tab vanished mid-call; the re-query below tells which actually closed */ }
  const stillOpen = new Set((await chrome.tabs.query({})).map((t) => t.id));
  const closed = made.filter((x) => !stillOpen.has(x.tab.id));
  const kept = new Set(made.filter((x) => stillOpen.has(x.tab.id)).map((x) => x.entry.id));
  if (kept.size) await dropSnoozed(kept); // a tab that is still open must not also be waiting to reopen
  const runId = uniqueId('run-');
  const undo = closed.map(({ tab: t, entry }) => ({ undoId: uniqueId(), runId, ts: now, action: 'snoozeTab', label: `Snooze tab: ${t.title || t.url}`, reverse: { snoozeId: entry.id, url: t.url, windowId: t.windowId, index: t.index, pinned: t.pinned } }));
  if (undo.length) await recordUndo(undo);
  return { ok: true, snoozed: closed.length, skipped: wanted.size - closed.length, privateSkipped: privateCount };
}

// One request at a time, so two clicks can't snooze the same tab twice.
async function handleSnoozeTabs(m) {
  const badTime = wakeAtError(m.wakeAt);
  if (badTime) throw new Error(badTime);
  return withLock('snoozeRequest', () => snoozeTabsNow(m));
}

// Snoozes the active tab of the last-focused window until tomorrow 9:00 through the same path as
// the panel (validation, incognito/pinned skipping, keepWindowsOpen, undo). Never throws.
async function snoozeActiveTab() {
  try {
    const win = await chrome.windows.getLastFocused();
    const [tab] = await chrome.tabs.query({ active: true, windowId: win.id });
    if (!tab) return { ok: true, snoozed: 0, message: snoozeNoticeText(null, null) };
    const res = await handleSnoozeTabs({ tabIds: [tab.id], wakeAt: presetTime('tomorrow') });
    const ignorePinned = (await getSettings()).ignorePinnedTabs !== false;
    return { ok: true, snoozed: res.snoozed, message: snoozeNoticeText(res, tab, { ignorePinned }) };
  } catch (err) {
    return { ok: false, snoozed: 0, message: `Not snoozed: ${errText(err)}`, error: errText(err) };
  }
}

// Reads the list, dropping (and persisting the removal of) malformed entries. Caller holds the lock.
async function readCleanSnoozed() {
  const raw = await getSnoozed();
  const list = cleanSnoozed(raw);
  if (list.length !== raw.length) await chrome.storage.local.set({ snoozed: list });
  return list;
}

const handleListSnoozed = () => withLock('snoozed', async () => ({ ok: true, snoozed: (await readCleanSnoozed()).sort((a, b) => a.wakeAt - b.wakeAt) }));

async function handleWakeSnoozed(m) {
  return { ok: true, woke: await wakeSnoozed(m.ids || []) };
}

async function handleDeleteSnoozed(m) {
  const gone = new Set(m.ids || []);
  return withLock('snoozed', async () => {
    const list = await readCleanSnoozed();
    const rest = list.filter((e) => !gone.has(e.id));
    await chrome.storage.local.set({ snoozed: rest });
    await scheduleSnoozeAlarm(rest);
    return { ok: true, deleted: list.length - rest.length };
  });
}

async function handleGetPlan() {
  const { currentPlan = [] } = await chrome.storage.local.get('currentPlan');
  return { ok: true, items: currentPlan };
}

async function handleUpdatePlan(m) {
  return withLock('currentPlan', async () => {
    await chrome.storage.local.set({ currentPlan: m.items || [] });
    return { ok: true };
  });
}

async function handleApply(m) {
  // Serialize the read-modify-write on currentPlan so a double-clicked Apply
  // (or an auto-scan writing the plan concurrently) can't double-execute an
  // item or clobber the stored plan.
  return withLock('currentPlan', async () => {
    const { currentPlan = [] } = await chrome.storage.local.get('currentPlan');
    const chosen = currentPlan.filter((i) => m.itemIds.includes(i.itemId));
    const runId = uniqueId('run-');
    // Fetch settings/folder structure fresh (not whatever was current when the
    // plan was built) so a protection added while the plan sat unreviewed still
    // blocks a now-stale moveBookmark/removeFolder item (see executor.js).
    const settings = await getSettings();
    const { folders, rootIds, barId, otherId } = await collectTree(chrome);
    const backup = await backupBeforeApply(chosen);
    const res = await applyItems(chosen, { runId, applyItem: (i) => applyItem(i, { runId, settings, folders, rootIds, barId, otherId }), recordUndo });
    const remaining = currentPlan.filter((i) => !res.applied.includes(i.itemId));
    await chrome.storage.local.set({ currentPlan: remaining });
    return { ok: true, ...res, backupError: backup.error };
  });
}

async function handleUndo(m) {
  // Claim (remove) the entries first so a concurrent undo can't select and
  // double-reverse the same entry; restore only the ones that failed to reverse.
  const chosen = await claimUndoEntries(m.undoIds);
  const failed = [];
  // Undo in REVERSE apply order so later ops are reversed first — e.g. a folder
  // removed after its bookmarks moved out is recreated before those moves are
  // reversed. A shared idRemap redirects those moves to the recreated folder
  // (whose id changed on re-create).
  const idRemap = new Map();
  for (const entry of [...chosen].reverse()) {
    try { await reverseEntry(entry, chrome, idRemap); } catch { failed.push(entry); }
  }
  // A failed entry may point at a folder this batch recreated under a new id.
  await restoreUndoEntries(remapEntries(failed, idRemap));
  return { ok: true, undone: chosen.length - failed.length, failed: failed.length };
}

async function handleGetUndo() {
  return { ok: true, entries: await getUndoLog() };
}

async function handleCommand(m) {
  const settings = await getSettings();
  const nativeClient = await makeClient(settings);
  try {
    const res = await runCommand(m.instruction, { nativeClient, windowId: m.windowId ?? null, settings });
    await saveCommandPlan(res);
    return { ok: true, ...res };
  } finally {
    nativeClient.disconnect();
  }
}

async function handleSaveSession(m) {
  const session = await saveCurrentWindowSession(m.name, { chrome, close: m.close !== false, windowId: m.windowId });
  return { ok: true, session };
}

async function handleRenameSession(m) {
  await mutateSessions((s) => renameSession(s, m.id, m.name));
  return { ok: true };
}

async function handleListSessions() {
  return { ok: true, sessions: await listSessions() };
}

async function handleRestoreSession(m) {
  const session = await restoreSession(m.id, { chrome });
  return { ok: true, session };
}

async function handleDeleteSession(m) {
  await mutateSessions((s) => removeSession(s, m.id));
  return { ok: true };
}

// Optional unsaved openai config ({apiKey, baseUrl, model}) from the wizard, so a check can use
// values that are only committed once it passes. Accepted from our own pages only (onMessage
// drops other senders); never logged.
function openaiOverride(m) {
  const o = m && m.openai;
  if (!o || typeof o !== 'object') return null;
  const str = (v) => (typeof v === 'string' ? v : undefined);
  return { apiKey: str(o.apiKey), baseUrl: str(o.baseUrl), model: str(o.model) };
}

// `m.adapter` (optional) checks a backend without saving it as the active one; the wizard uses
// it so a half-finished setup can't replace a working configuration.
async function handleHealth(m) {
  const saved = await getSettings();
  const settings = m && PROBE_ADAPTERS.includes(m.adapter) ? { ...saved, adapter: m.adapter } : saved;
  const client = await makeClient(settings, openaiOverride(m));
  try { return { ok: true, health: await client.request({ type: 'health', adapter: settings.adapter }) }; }
  catch (err) { return { ok: true, health: { adapter: settings.adapter, ready: false, error: errText(err) } }; }
  finally { client.disconnect(); }
}

// Wizard: ask the helper how every backend looks, in parallel, each with its own short
// timeout so one hung CLI can't stall the page. Reads `health` only (CLIs run `--version`; the
// API adapter does a key-checked GET /models), and only probes the API once a key is saved.
const PROBE_TIMEOUT_MS = 8000;

async function probeOne(adapter, settings) {
  const client = await makeClient({ ...settings, adapter });
  const timeout = new Promise((resolve) => setTimeout(() => resolve({ adapter, ready: false, error: 'Timed out' }), PROBE_TIMEOUT_MS));
  try {
    return await Promise.race([
      client.request({ type: 'health', adapter }).catch((err) => ({ adapter, ready: false, error: errText(err) })),
      timeout,
    ]);
  } finally { client.disconnect(); }
}

async function handleProbe() {
  const settings = await getSettings();
  const hasKey = await getSecret('openaiApiKey');
  const results = {};
  await Promise.all(PROBE_ADAPTERS.map(async (a) => {
    if (a === 'openai' && !hasKey) { results[a] = { adapter: a, ready: false, error: 'API key not set' }; return; }
    results[a] = await probeOne(a, settings);
  }));
  return { ok: true, results };
}

// Wizard "Test sign-in": one constant prompt (no tab data) through the saved backend.
async function handleTestPrompt(m) {
  const saved = await getSettings();
  const settings = m && PROBE_ADAPTERS.includes(m.adapter) ? { ...saved, adapter: m.adapter } : saved;
  const client = await makeClient(settings, openaiOverride(m));
  try {
    const out = await client.request({ type: 'prompt', adapter: settings.adapter, payload: { prompt: TEST_PROMPT } });
    return { ok: true, reply: String((out && out.raw) || '').slice(0, 200) };
  } catch (err) {
    return { ok: false, error: errText(err) };
  } finally { client.disconnect(); }
}

async function handleListBackups() {
  return { ok: true, backups: await listSnapshots() };
}

// Back up now: the same snapshot and storage checks as the automatic one, but a failure is the answer here.
async function handleBackupNow() {
  try {
    const snap = buildSnapshot(await chrome.bookmarks.getTree());
    const id = await saveSnapshot(snap, chrome.storage.local, { skipIfUnchanged: true });
    if (id === null) {
      const newest = (await listSnapshots())[0];
      return { ok: true, count: newest.count, unchanged: true, ts: newest.ts };
    }
    return { ok: true, count: snap.count };
  } catch (err) {
    return { ok: false, error: errText(err) };
  }
}

// format: 'json' (the snapshot itself) or 'html' (Netscape bookmarks file) for the panel to download.
async function handleGetBackup(m) {
  const snap = await getSnapshot(m.id);
  if (!snap) return { ok: false, error: 'Backup not found (it may have expired)' };
  const text = m.format === 'html' ? toNetscapeHtml(snap) : JSON.stringify(snap);
  return { ok: true, text, name: `browser-organizer-backup-${new Date(snap.ts).toISOString().slice(0, 10)}.${m.format === 'html' ? 'html' : 'json'}` };
}

async function handleRestoreBackup(m) {
  const snap = await getSnapshot(m.id);
  if (!snap) return { ok: false, error: 'Backup not found (it may have expired)' };
  const { otherId } = await collectTree(chrome);
  const created = await restoreSnapshot(snap, otherId);
  return { ok: true, created, label: snapshotLabel(snap) };
}

async function handleGetRules() {
  return { ok: true, rules: await getRules() };
}

async function handleSetRules(m) {
  return withLock('rules', async () => ({ ok: true, rules: await setRules(m.rules) }));
}

const HANDLERS = {
  getRules: handleGetRules,
  setRules: handleSetRules,
  listBackups: handleListBackups,
  backupNow: handleBackupNow,
  getBackup: handleGetBackup,
  restoreBackup: handleRestoreBackup,
  probe: handleProbe,
  testPrompt: handleTestPrompt,
  run: handleRun,
  cancel: handleCancel,
  setSettings: handleSetSettings,
  ignore: handleIgnore,
  listOpenTabs: handleListOpenTabs,
  focusTab: handleFocusTab,
  closeTabs: handleCloseTabs,
  snoozeTabs: handleSnoozeTabs,
  snoozeActiveTab,
  listSnoozed: handleListSnoozed,
  wakeSnoozed: handleWakeSnoozed,
  deleteSnoozed: handleDeleteSnoozed,
  getPlan: handleGetPlan,
  updatePlan: handleUpdatePlan,
  apply: handleApply,
  undo: handleUndo,
  getUndo: handleGetUndo,
  command: handleCommand,
  saveSession: handleSaveSession,
  renameSession: handleRenameSession,
  listSessions: handleListSessions,
  restoreSession: handleRestoreSession,
  deleteSession: handleDeleteSession,
  health: handleHealth,
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false; // ignore messages from anything but ourselves
  const handler = HANDLERS[message && message.cmd];
  if (!handler) { sendResponse({ ok: false, error: 'unknown command' }); return; }
  (async () => {
    try {
      sendResponse(await handler(message));
    } catch (err) {
      sendResponse({ ok: false, error: errText(err) });
    }
  })();
  return true; // async response
});
