import { test } from 'node:test';
import assert from 'node:assert/strict';
import { partitionForApply, applyItems, buildPlan, sliceForScan, projectTabsForHost, ignoreKey, applyIgnoreList, recordDecision, decisionRules } from '../extension/lib/orchestrator.js';

import { dedupeTabActions, finalizePlan, runCommand, selectOrganizeCandidates, projectBookmarksForHost, findEmptyFolders } from '../extension/lib/orchestrator.js';
import { applyWhitelist, applyFolderProtection, isProtectedHost } from '../extension/lib/protections.js';
import { applyItem, ProtectedTargetError } from '../extension/lib/executor.js';

// A chrome.storage.local that holds nothing and ignores writes (buildPlan only needs it to exist).
const emptyLocalStorage = () => ({ async get(k) { return typeof k === 'string' ? { [k]: undefined } : {}; }, async set() {} });

test('findEmptyFolders proposes empty/emptied leaf folders; skips roots, non-empty, and folders with subfolders', () => {
  const folders = [
    { id: '1', parentId: '0', index: 0, title: 'Bar', path: ['Bar'], isRoot: true },
    { id: '10', parentId: '2', index: 0, title: 'EmptyNow', path: ['Other', 'EmptyNow'] },
    { id: '11', parentId: '2', index: 1, title: 'HasChild', path: ['Other', 'HasChild'] },
    { id: '12', parentId: '2', index: 2, title: 'EmptiedByMove', path: ['Other', 'EmptiedByMove'] },
    { id: '13', parentId: '2', index: 3, title: 'Parent', path: ['Other', 'Parent'] },
    { id: '14', parentId: '13', index: 0, title: 'Sub', path: ['Other', 'Parent', 'Sub'] },
  ];
  const bookmarks = [
    { id: 'a', parentId: '11' }, // HasChild stays non-empty
    { id: 'b', parentId: '12' }, // moved out below
  ];
  const moves = [{ action: 'moveBookmark', data: { bookmarkId: 'b', fromParentId: '12', toParentId: '20' } }];
  const out = findEmptyFolders(folders, bookmarks, moves);
  assert.deepEqual(out.map((i) => i.data.folderId).sort(), ['10', '12', '14']);
  assert.equal(out[0].action, 'removeFolder');
});
import { validatePlanItem } from '../extension/lib/plan.js';

test('selectOrganizeCandidates: match/additive = unfiled only, full = all', () => {
  const bms = [
    { id: '1', parentId: '2' },  // unfiled (Other Bookmarks root)
    { id: '2', parentId: '10' }, // filed
    { id: '3', parentId: '1' },  // unfiled (bar root)
  ];
  assert.deepEqual(selectOrganizeCandidates(bms, 'match').map((b) => b.id), ['1', '3']);
  assert.deepEqual(selectOrganizeCandidates(bms, 'additive').map((b) => b.id), ['1', '3']);
  assert.deepEqual(selectOrganizeCandidates(bms, 'full').map((b) => b.id), ['1', '2', '3']);
});

test('projectBookmarksForHost redacts urls and flattens the folder path', () => {
  const p = projectBookmarksForHost([{ id: '9', title: 'T', url: 'https://x.com/p?q=secret#h', path: ['Other Bookmarks', 'Dev'] }]);
  assert.equal(p[0].id, '9');
  assert.equal(p[0].folder, 'Other Bookmarks/Dev');
  assert.ok(!p[0].url.includes('secret')); // query redacted before egress
});

test('applyFolderProtection drops moves/removes touching the bar or whitelisted folders', () => {
  const folders = [
    { id: '1', parentId: '0', path: ['Bookmarks Bar'], isRoot: true },
    { id: '10', parentId: '2', path: ['Other Bookmarks', 'Work'] },
    { id: '20', parentId: '2', path: ['Other Bookmarks', 'Misc'] },
  ];
  const items = [
    { action: 'moveBookmark', data: { bookmarkId: 'a', fromParentId: '1', toParentId: '20' } }, // out of bar -> drop
    { action: 'moveBookmark', data: { bookmarkId: 'b', fromParentId: '2', toParentId: '10' } }, // into Work (protected) -> drop
    { action: 'moveBookmark', data: { bookmarkId: 'c', fromParentId: '2', toParentId: '20' } }, // allowed
    { action: 'removeFolder', data: { folderId: '10', parentId: '2', title: 'Work' } },          // protected -> drop
    { action: 'removeFolder', data: { folderId: '20', parentId: '2', title: 'Misc' } },          // allowed
    { action: 'closeTab', data: { url: 'https://x.com' } },                                      // untouched
  ];
  const out = applyFolderProtection(items, { protectBookmarkBar: true, protectedFolders: ['Work'], folders });
  assert.deepEqual(out.map((i) => i.data.bookmarkId || i.data.folderId || 'tab'), ['c', '20', 'tab']);
});

test('applyFolderProtection blocks new-folder moves into the bar or a protected path (projected)', () => {
  const folders = [
    { id: '1', parentId: '0', path: ['Bookmarks Bar'], isRoot: true },
    { id: '2', parentId: '0', path: ['Other Bookmarks'], isRoot: true },
  ];
  const items = [
    { action: 'moveBookmark', data: { bookmarkId: 'a', fromParentId: '2', toRootId: '1', toFolderPath: ['X'] } },      // into bar via root -> drop
    { action: 'moveBookmark', data: { bookmarkId: 'b', fromParentId: '2', toRootId: '2', toFolderPath: ['Work'] } },   // projected Other/Work protected -> drop
    { action: 'moveBookmark', data: { bookmarkId: 'c', fromParentId: '2', toRootId: '2', toFolderPath: ['Reading'] } },// ok
  ];
  const out = applyFolderProtection(items, { protectBookmarkBar: true, protectedFolders: ['Work'], folders });
  assert.deepEqual(out.map((i) => i.data.bookmarkId), ['c']);
});

test('applyFolderProtection allows moving out of the bar when protection is off', () => {
  const folders = [{ id: '1', parentId: '0', path: ['Bookmarks Bar'], isRoot: true }, { id: '20', parentId: '2', path: ['Other Bookmarks', 'Misc'] }];
  const out = applyFolderProtection(
    [{ action: 'moveBookmark', data: { bookmarkId: 'a', fromParentId: '1', toParentId: '20' } }],
    { protectBookmarkBar: false, protectedFolders: [], folders },
  );
  assert.equal(out.length, 1);
});

test('organize actions validate and are review-only in auto mode', () => {
  assert.equal(validatePlanItem({ itemId: 'm', action: 'moveBookmark', status: 'pending', data: {} }), true);
  assert.equal(validatePlanItem({ itemId: 'r', action: 'removeFolder', status: 'pending', data: {} }), true);
  const { autoApply, needsReview } = partitionForApply(
    [{ action: 'moveBookmark', data: {} }, { action: 'removeFolder', data: {} }, { action: 'closeTab', data: {} }],
    { automationMode: 'auto' },
  );
  assert.deepEqual(autoApply.map((i) => i.action), ['closeTab']);
  assert.equal(needsReview.length, 2);
});

test('runCommand applies whitelist + ignore-list via finalizePlan (safety controls hold on the command path)', async () => {
  const chromeApi = {
    storage: { local: { async get() { return {}; }, async set() {} } },
    tabs: { async query() { return [
      { id: 1, url: 'https://github.com/x', windowId: 1, index: 0 },
      { id: 2, url: 'https://other.com/y', windowId: 1, index: 1 },
    ]; } },
  };
  const nativeClient = { request: async () => ({ json: { close: [{ tabId: 1, reason: 'a' }, { tabId: 2, reason: 'b' }] } }) };
  const settings = { adapter: 'claude', decisions: {}, whitelist: ['github.com'], ignore: [] };
  const { items } = await runCommand('close old tabs', { nativeClient, chromeApi, settings });
  const urls = items.filter((i) => i.action === 'closeTab').map((i) => i.data.url);
  assert.ok(!urls.some((u) => new URL(u).hostname === 'github.com'), 'whitelisted host dropped on command path');
  assert.ok(urls.some((u) => new URL(u).hostname === 'other.com'), 'non-whitelisted tab kept');
});

test('projectTabsForHost coarsens private/localhost URLs to origin only', () => {
  const out = projectTabsForHost([
    { tabId: 1, title: 'a', url: 'https://example.com/path?q=1#f', idleDays: 1 },
    { tabId: 2, title: 'b', url: 'http://192.168.1.1/admin/secret?token=x', idleDays: 1 },
    { tabId: 3, title: 'c', url: 'http://localhost:8080/private/id', idleDays: 1 },
  ]);
  assert.equal(out[0].url, 'https://example.com/path'); // public: query stripped, path kept
  assert.equal(out[1].url, 'http://192.168.1.1');       // private: origin only, path dropped
  assert.equal(out[2].url, 'http://localhost:8080');    // localhost: origin only
});

test('buildPlan preserves free/local results when an AI phase throws', async () => {
  const stored = {};
  const chromeApi = {
    storage: { local: { async get(k) { return typeof k === 'string' ? { [k]: stored[k] } : { ...stored }; }, async set(o) { Object.assign(stored, o); } } },
    tabs: { async query() { return [
      { id: 1, url: 'https://a.com', windowId: 1, index: 0, pinned: false },
      { id: 2, url: 'https://a.com', windowId: 1, index: 1, pinned: false }, // duplicate → local result
    ]; } },
    bookmarks: { async getTree() { return []; } },
    history: { async getVisits() { return []; } },
  };
  const nativeClient = { request: async () => { throw new Error('CLI crashed'); } };
  const settings = { adapter: 'claude', enabledFeatures: { dupeTabs: true, groupTabs: true, staleTabs: false, importantBookmarks: false, cleanBookmarks: false }, staleTabDays: 14, staleBookmarkDays: 180, deadLinkBatchSize: 200 };
  const items = await buildPlan({ settings, nativeClient, chromeApi, now: 1 });
  assert.ok(items.some((i) => i.action === 'closeTab'), 'local dupe-tab result preserved despite the group phase throwing');
});

test('applyWhitelist drops destructive actions on protected domains (and subdomains)', () => {
  const items = [
    { action: 'closeTab', data: { url: 'https://mail.google.com/x' } },
    { action: 'closeTab', data: { url: 'https://random.com' } },
    { action: 'deleteBookmark', data: { url: 'https://sub.github.com/y' } },
    { action: 'groupTabs', data: { tabIds: [1] } },
  ];
  const out = applyWhitelist(items, ['google.com', 'github.com']);
  assert.deepEqual(out.map((i) => i.data.url || 'group'), ['https://random.com', 'group']);
});

test('buildPlan excludes already-grouped tabs from group candidates (respects existing groups)', async () => {
  const stored = {};
  const chromeApi = {
    storage: { local: { async get(k) { return typeof k === 'string' ? { [k]: stored[k] } : { ...stored }; }, async set(o) { Object.assign(stored, o); } } },
    tabs: { async query() { return [
      { id: 1, url: 'https://a.com', windowId: 1, index: 0, groupId: 7 },   // already in a group
      { id: 2, url: 'https://b.com', windowId: 1, index: 1, groupId: -1 },
      { id: 3, url: 'https://c.com', windowId: 1, index: 2, groupId: -1 },
    ]; } },
    bookmarks: { async getTree() { return []; } },
    history: { async getVisits() { return []; } },
  };
  let groupPayload = null;
  const nativeClient = { request: async (m) => { if (m.task === 'group') groupPayload = m.payload; return { groups: [], stale: [], important: [] }; } };
  const settings = { adapter: 'claude', enabledFeatures: { groupTabs: true, staleTabs: false, importantBookmarks: false, cleanBookmarks: false, dupeTabs: false }, staleTabDays: 14, staleBookmarkDays: 180, deadLinkBatchSize: 200 };
  await buildPlan({ settings, nativeClient, chromeApi, now: 1 });
  const ids = groupPayload.tabs.map((t) => t.tabId).sort();
  assert.deepEqual(ids, [2, 3]); // the grouped tab (1) is excluded
});

test('buildPlan excludes pinned tabs from stale close candidates', async () => {
  const stored = {};
  const chromeApi = {
    storage: { local: { async get(k) { return typeof k === 'string' ? { [k]: stored[k] } : { ...stored }; }, async set(o) { Object.assign(stored, o); } } },
    tabs: { async query() { return [
      { id: 1, url: 'https://a.com', windowId: 1, index: 0, pinned: true, lastAccessed: 0 },
      { id: 2, url: 'https://b.com', windowId: 1, index: 1, pinned: false, lastAccessed: 0 },
    ]; } },
    bookmarks: { async getTree() { return []; } },
    history: { async getVisits() { return []; } },
  };
  let stalePayload = null;
  const nativeClient = { request: async (m) => { if (m.task === 'stale') stalePayload = m.payload; return { groups: [], stale: [], important: [] }; } };
  const settings = { adapter: 'claude', enabledFeatures: { groupTabs: false, staleTabs: true, importantBookmarks: false, cleanBookmarks: false, dupeTabs: false }, staleTabDays: 14, staleBookmarkDays: 180, deadLinkBatchSize: 200 };
  await buildPlan({ settings, nativeClient, chromeApi, now: 100 * 86400000 });
  assert.ok(stalePayload, 'stale task should run');
  const ids = stalePayload.tabs.map((t) => t.tabId);
  assert.ok(!ids.includes(1), 'pinned tab excluded from stale candidates');
  assert.ok(ids.includes(2), 'unpinned idle tab included');
});

test('dedupeTabActions keeps one close/discard per tab (dupe+stale collision)', () => {
  const items = [
    { itemId: 'dupe-close-5', action: 'closeTab', data: { tabId: 5 } },
    { itemId: 'close-5', action: 'closeTab', data: { tabId: 5 } },   // same tab, other source
    { itemId: 'close-6', action: 'closeTab', data: { tabId: 6 } },
    { itemId: 'group-0', action: 'groupTabs', data: { tabIds: [5, 6] } }, // untouched
  ];
  const out = dedupeTabActions(items);
  assert.deepEqual(out.map((i) => i.itemId), ['dupe-close-5', 'close-6', 'group-0']);
});

test('finalizePlan dedupes, validates, and applies the ignore list', () => {
  const items = [
    { itemId: 'close-5', action: 'closeTab', status: 'pending', data: { tabId: 5, url: 'https://a.com' } },
    { itemId: 'close-5b', action: 'closeTab', status: 'pending', data: { tabId: 5, url: 'https://a.com' } },
    { action: 'bogus' }, // dropped by validatePlanItem
  ];
  const out = finalizePlan(items, { ignore: [] });
  assert.equal(out.length, 1); // one valid close for tab 5
});

test('partitionForApply routes everything to review in review mode', () => {
  const items = [{ itemId: 'a' }, { itemId: 'b' }];
  const r = partitionForApply(items, { automationMode: 'review' });
  assert.equal(r.needsReview.length, 2);
  assert.equal(r.autoApply.length, 0);
});

test('partitionForApply auto-applies in auto mode', () => {
  const items = [{ itemId: 'a' }];
  const r = partitionForApply(items, { automationMode: 'auto' });
  assert.equal(r.autoApply.length, 1);
  assert.equal(r.needsReview.length, 0);
});

test('applyItems (as wired by handleApply) fails a moveBookmark whose target became protected after the plan was built, without moving it', async () => {
  const removed = [], moved = [];
  const chrome = {
    bookmarks: {
      async get(id) { return [{ id, parentId: '2', index: 0 }]; },
      async getChildren() { return []; },
      async create(n) { return { id: 'new', ...n }; },
      async move(id, dest) { moved.push({ id, dest }); return { id, ...dest }; },
      async remove(id) { removed.push(id); },
    },
  };
  const folders = [{ id: '10', parentId: '2', path: ['Other Bookmarks', 'Work'] }];
  const item = { itemId: 'm1', action: 'moveBookmark', data: { bookmarkId: '9', fromParentId: '2', fromIndex: 0, toParentId: '10', title: 't', url: 'https://x.com' } };
  const recorded = [];
  // Simulates handleApply: settings/folders are fetched fresh (here: post-change,
  // now protecting "Work"), not whatever was current when the plan was built.
  const settings = { protectBookmarkBar: true, protectedFolders: ['Work'] };
  const res = await applyItems([item], {
    runId: 'run-1',
    applyItem: (i) => applyItem(i, { chrome, runId: 'run-1', settings, folders }),
    recordUndo: async (entries) => { recorded.push(...entries); },
  });
  assert.deepEqual(res.applied, []);
  assert.deepEqual(res.failed, ['m1']);
  assert.deepEqual(moved, []); // nothing actually moved
  assert.equal(recorded.length, 0); // no undo recorded for a skipped/failed item
});

test('applyItems applies each item, records undo, and reports failures', async () => {
  const applied = [];
  const recorded = [];
  const items = [
    { itemId: 'ok', action: 'groupTabs', data: {} },
    { itemId: 'bad', action: 'groupTabs', data: {} },
  ];
  const deps = {
    applyItem: async (item) => {
      if (item.itemId === 'bad') throw new Error('fail');
      applied.push(item.itemId);
      return { undoId: 'u-' + item.itemId, ts: 1, action: item.action, reverse: {} };
    },
    recordUndo: async (entries) => { recorded.push(...entries); },
  };
  const res = await applyItems(items, deps);
  assert.deepEqual(applied, ['ok']);
  assert.deepEqual(res.applied, ['ok']);
  assert.deepEqual(res.failed, ['bad']);
  assert.equal(recorded.length, 1);
});

test('buildPlan includes the configured adapter in native requests', async () => {
  let seen = null;
  const stored = {};
  const chromeApi = {
    storage: { local: { async get(k) { return typeof k === 'string' ? { [k]: stored[k] } : { ...stored }; }, async set(o) { Object.assign(stored, o); } } },
    tabs: { async query() { return [{ id: 1, url: 'https://a.com', windowId: 1, index: 0 }]; } },
    bookmarks: { async getTree() { return []; } },
    history: { async getVisits() { return []; } },
  };
  const nativeClient = { request: async (m) => { seen = m; return { groups: [], stale: [], important: [] }; } };
  const settings = { adapter: 'kiro', enabledFeatures: { groupTabs: true, staleTabs: false, importantBookmarks: false, cleanBookmarks: false }, staleTabDays: 14, staleBookmarkDays: 180, deadLinkBatchSize: 200 };
  await buildPlan({ settings, nativeClient, chromeApi, now: 1 });
  assert.equal(seen.adapter, 'kiro');
});

test('buildPlan reconciles activity and persists it (drops closed tabs)', async () => {
  const stored = { tabActivity: { 1: { firstSeen: 0, lastActive: 0 }, 999: { firstSeen: 0, lastActive: 0 } } };
  const chromeApi = {
    storage: { local: {
      async get(k) { return typeof k === 'string' ? { [k]: stored[k] } : { ...stored }; },
      async set(obj) { Object.assign(stored, obj); },
    } },
    tabs: { async query() { return [{ id: 1, url: 'https://a.com', windowId: 1, index: 0, lastAccessed: 1000 }]; } },
    bookmarks: { async getTree() { return []; } },
    history: { async getVisits() { return []; } },
  };
  const nativeClient = { request: async () => ({ groups: [], stale: [], important: [] }) };
  const settings = { enabledFeatures: { groupTabs: false, staleTabs: false, importantBookmarks: false, cleanBookmarks: false }, staleTabDays: 14, staleBookmarkDays: 180 };
  await buildPlan({ settings, nativeClient, chromeApi, now: 2000 });
  assert.ok(!stored.tabActivity['999'], 'closed tab entry pruned');
  assert.ok(stored.tabActivity['1'], 'open tab kept');
});

test('deleteBookmark is never auto-applied, even in auto mode', () => {
  const items = [{ itemId: 'g', action: 'groupTabs' }, { itemId: 'd', action: 'deleteBookmark' }];
  const r = partitionForApply(items, { automationMode: 'auto' });
  assert.deepEqual(r.autoApply.map((i) => i.itemId), ['g']);
  assert.deepEqual(r.needsReview.map((i) => i.itemId), ['d']);
});

test('projectTabsForHost redacts query strings before sending to the model', () => {
  const out = projectTabsForHost([{ tabId: 1, title: 't', url: 'https://a.com/x?session=abc', idleDays: 2 }]);
  assert.equal(out[0].url, 'https://a.com/x');
});

test('buildPlan reports progress and honors cancel', async () => {
  const phases = [];
  const chromeApi = {
    storage: { local: { async get() { return {}; }, async set() {} } },
    tabs: { async query() { return [{ id: 1, url: 'https://a.com', windowId: 1, index: 0 }]; } },
    bookmarks: { async getTree() { return []; } },
    history: { async getVisits() { return []; } },
  };
  const nativeClient = { request: async () => ({ groups: [], stale: [], important: [] }) };
  const settings = { enabledFeatures: { groupTabs: true, staleTabs: false, importantBookmarks: false, cleanBookmarks: false }, staleTabDays: 14, staleBookmarkDays: 180, deadLinkBatchSize: 200 };
  const items = await buildPlan({ settings, nativeClient, chromeApi, now: 1, onProgress: (p, d, t) => phases.push([p, d, t]), shouldCancel: () => true });
  assert.ok(phases.length >= 1);
  assert.deepEqual(items, []); // cancelled before producing work
});

test('ignoreKey is stable per target and applyIgnoreList filters matches', () => {
  const closeItem = { action: 'closeTab', data: { url: 'https://a.com/x' } };
  const key = ignoreKey(closeItem);
  const items = [closeItem, { action: 'closeTab', data: { url: 'https://b.com' } }];
  const kept = applyIgnoreList(items, [key]);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].data.url, 'https://b.com');
});

test('recordDecision + decisionRules surface repeated rejects as keep-rules', () => {
  let d = {};
  const item = { action: 'closeTab', data: { url: 'https://mail.google.com/x' } };
  d = recordDecision(d, item, 'reject');
  d = recordDecision(d, item, 'reject');
  const rules = decisionRules(d);
  assert.ok(rules.keep.includes('Do not suggest actions on https://mail.google.com/x'));
});

test('sliceForScan returns a batch and wraps the cursor', () => {
  const items = Array.from({ length: 5 }, (_, i) => i);
  let { slice, nextCursor } = sliceForScan(items, 0, 2);
  assert.deepEqual(slice, [0, 1]);
  assert.equal(nextCursor, 2);
  ({ slice, nextCursor } = sliceForScan(items, 4, 2));
  assert.deepEqual(slice, [4]);
  assert.equal(nextCursor, 0); // wrapped
});

test('ignoreKey distinguishes removeFolder items by folder so ignoring one does not suppress all', () => {
  const a = { action: 'removeFolder', data: { folderId: '10', title: 'Misc' } };
  const b = { action: 'removeFolder', data: { folderId: '11', title: 'Other' } };
  assert.notEqual(ignoreKey(a), ignoreKey(b));
  assert.equal(ignoreKey(a), ignoreKey({ action: 'removeFolder', data: { folderId: '10', title: 'Misc' } }));
  assert.deepEqual(applyIgnoreList([a, b], [ignoreKey(a)]).map((i) => i.data.folderId), ['11']);
});

test('buildPlan does not propose removing a folder that protections keep non-empty', async () => {
  const stored = {};
  const chromeApi = {
    storage: { local: { async get(k) { return typeof k === 'string' ? { [k]: stored[k] } : { ...stored }; }, async set(o) { Object.assign(stored, o); } } },
    tabs: { async query() { return []; } },
    bookmarks: { async getTree() { return [{ id: '0', children: [{ id: '1', title: 'Bar', parentId: '0', index: 0, children: [] }, { id: '2', title: 'Other Bookmarks', parentId: '0', index: 1, children: [
      { id: '10', title: 'Misc', parentId: '2', index: 0, children: [{ id: '9', title: 'Doc', url: 'https://x.com', parentId: '10', index: 0 }] },
      { id: '11', title: 'Keep', parentId: '2', index: 1, children: [] },
    ] }] }]; } },
    history: { async getVisits() { return []; } },
  };
  const nativeClient = { request: async (m) => (m.task === 'organize-bookmarks' ? { moves: [{ bookmarkId: '9', targetFolderId: '11' }] } : {}) };
  const settings = { adapter: 'claude', enabledFeatures: { organizeBookmarks: true }, organizeMode: 'full', removeEmptyFolders: true, protectedFolders: ['Keep'], staleTabDays: 14, staleBookmarkDays: 180, deadLinkBatchSize: 200 };
  const items = await buildPlan({ settings, nativeClient, chromeApi, now: 1 });
  assert.equal(items.filter((i) => i.action === 'removeFolder' && i.data.folderId === '10').length, 0);
});

test('applyItems puts skipped results in their own bucket: not applied, not recorded for undo', async () => {
  const recorded = [];
  const items = [{ itemId: 'rf-1', action: 'removeFolder', data: {} }, { itemId: 'ok', action: 'groupTabs', data: {} }];
  const res = await applyItems(items, {
    applyItem: async (item) => (item.itemId === 'rf-1'
      ? { undoId: 'u1', ts: 1, action: item.action, reverse: null, skipped: true }
      : { undoId: 'u2', ts: 1, action: item.action, reverse: {} }),
    recordUndo: async (e) => { recorded.push(...e); },
  });
  assert.deepEqual(res.applied, ['ok']);
  assert.deepEqual(res.skipped, ['rf-1']);
  assert.deepEqual(res.failed, []);
  assert.deepEqual(recorded.map((e) => e.undoId), ['u2']);
});

test('buildPlan surfaces AI phase failures as warnings naming the phase', async () => {
  const chromeApi = {
    storage: { local: emptyLocalStorage() },
    tabs: { async query() { return [{ id: 1, url: 'https://a.com', windowId: 1, index: 0, pinned: false }]; } },
    bookmarks: { async getTree() { return []; } },
    history: { async getVisits() { return []; } },
  };
  const nativeClient = { request: async () => { throw new Error('CLI crashed'); } };
  const settings = { adapter: 'claude', enabledFeatures: { groupTabs: true, staleTabs: false, importantBookmarks: false, cleanBookmarks: false, dupeTabs: false }, staleTabDays: 14, staleBookmarkDays: 180, deadLinkBatchSize: 200 };
  const warnings = [];
  await buildPlan({ settings, nativeClient, chromeApi, now: 1, onWarning: (w) => warnings.push(w) });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /group/i);
});

test('buildPlan surfaces the offline warning from a dead-link scan', async () => {
  const bm = (id, host) => ({ id, parentId: '1', url: `https://${host}/p`, title: host, dateAdded: 1 });
  const chromeApi = {
    storage: { local: emptyLocalStorage() },
    tabs: { async query() { return []; } },
    bookmarks: { async getTree() { return [{ id: '0', children: [{ id: '1', title: 'Bookmarks bar', children: [bm('b1', 'a.example'), bm('b2', 'b.example'), bm('b3', 'c.example')] }] }]; } },
    history: { async getVisits() { return []; } },
    permissions: { async contains() { return true; } },
  };
  const settings = { adapter: 'claude', enabledFeatures: { groupTabs: false, staleTabs: false, importantBookmarks: false, cleanBookmarks: true, deadLinkScan: true, dupeTabs: false, organizeBookmarks: false }, staleTabDays: 14, staleBookmarkDays: 180, deadLinkBatchSize: 200, whitelist: [], protectedFolders: [] };
  const warnings = [];
  const fetchFn = async () => { throw new Error('offline'); };
  await buildPlan({ settings, nativeClient: null, chromeApi, now: 1, onWarning: (w) => warnings.push(w), fetchFn });
  assert.ok(warnings.some((w) => /offline/i.test(w)), JSON.stringify(warnings));
});

function pinnedChrome() {
  const tabs = [
    { id: 1, url: 'https://pinned.example/a', title: 'Pinned mail', windowId: 1, index: 0, pinned: true, groupId: -1 },
    { id: 2, url: 'https://news.example/b', title: 'News', windowId: 1, index: 1, pinned: false, groupId: -1 },
  ];
  return {
    storage: { local: emptyLocalStorage() },
    tabs: { async query() { return tabs; } },
    bookmarks: { async getTree() { return []; } },
    history: { async getVisits() { return []; } },
  };
}

async function tabsSentToTheModel(settingsPatch) {
  const sent = [];
  const nativeClient = { request: async (msg) => { sent.push(...(msg.payload.tabs || [])); return { groups: [], important: [], close: [] }; } };
  const settings = { adapter: 'claude', enabledFeatures: { groupTabs: true, importantBookmarks: true, staleTabs: false, cleanBookmarks: false, dupeTabs: false }, staleTabDays: 14, staleBookmarkDays: 180, deadLinkBatchSize: 200, ...settingsPatch };
  await buildPlan({ settings, nativeClient, chromeApi: pinnedChrome(), now: 1 });
  return [...new Set(sent.map((t) => t.tabId))].sort();
}

test('buildPlan keeps pinned tabs away from grouping and bookmark suggestions when ignorePinnedTabs is on', async () => {
  assert.deepEqual(await tabsSentToTheModel({ ignorePinnedTabs: true }), [2]);
  assert.deepEqual(await tabsSentToTheModel({}), [2], 'a missing key means on, matching the default');
});

test('buildPlan includes pinned tabs when ignorePinnedTabs is off', async () => {
  assert.deepEqual(await tabsSentToTheModel({ ignorePinnedTabs: false }), [1, 2]);
});

function dupeChrome() {
  const tabs = [
    { id: 1, url: 'https://news.example/a#top', title: 'News', windowId: 1, index: 0, pinned: false, groupId: -1 },
    { id: 2, url: 'https://news.example/a', title: 'News again', windowId: 1, index: 1, pinned: false, groupId: -1 },
    { id: 3, url: 'https://other.example/z', title: 'Other', windowId: 1, index: 2, pinned: false, groupId: -1 },
  ];
  const bm = (id, url) => ({ id, parentId: '2', url, title: url, dateAdded: Date.now() });
  const tree = [{ id: '0', children: [{ id: '1', title: 'Bookmarks bar', children: [] }, { id: '2', title: 'Other bookmarks', children: [bm('b1', 'https://a.example/p'), bm('b2', 'https://a.example/p'), bm('b3', 'https://b.example/q')] }] }];
  return {
    storage: { local: emptyLocalStorage() },
    tabs: { async query() { return tabs; } },
    bookmarks: { async getTree() { return tree; } },
    history: { async getVisits() { return []; } },
    permissions: { async contains() { return false; } },
  };
}

test('a duplicates-only run finds duplicate tabs and bookmarks without touching the AI or stale/dead checks', async () => {
  const requests = [];
  const nativeClient = { request: async (msg) => { requests.push(msg); throw new Error('the AI must not be called'); } };
  const settings = { adapter: 'claude', enabledFeatures: {}, staleTabDays: 14, staleBookmarkDays: 1, deadLinkBatchSize: 200, whitelist: [], protectedFolders: [] };
  const items = await buildPlan({
    settings, nativeClient, chromeApi: dupeChrome(), now: Date.now() + 40 * 86400000, // far enough out that every bookmark would be "stale"
    features: { groupTabs: false, staleTabs: false, importantBookmarks: false, cleanBookmarks: false, organizeBookmarks: false, dupeTabs: true, dupeBookmarks: true },
  });
  assert.equal(items.filter((i) => i.action === 'closeTab').length, 1, 'one of the two matching tabs');
  assert.equal(items.filter((i) => i.action === 'deleteBookmark').length, 1, 'only the duplicate bookmark, no stale deletions');
  assert.ok(items.every((i) => i.data.category !== 'stale'));
  // The phase catch blocks swallow errors, so count the requests instead of relying on the throw.
  assert.equal(requests.length, 0, 'a duplicates-only run must never call the AI');
});

test('a duplicates-only run makes no history or fetch calls, even with dead-link scanning enabled and all URLs granted', async () => {
  const chromeApi = dupeChrome();
  let visitCalls = 0;
  let fetchCalls = 0;
  chromeApi.history.getVisits = async () => { visitCalls += 1; return []; };
  chromeApi.permissions.contains = async () => true;
  const fetchFn = async () => { fetchCalls += 1; throw new Error('no fetch expected'); };
  await buildPlan({
    settings: { adapter: 'claude', enabledFeatures: { deadLinkScan: true }, staleTabDays: 14, staleBookmarkDays: 1, deadLinkBatchSize: 200, whitelist: [], protectedFolders: [] },
    nativeClient: null, chromeApi, fetchFn, now: Date.now() + 40 * 86400000,
    features: { groupTabs: false, staleTabs: false, importantBookmarks: false, cleanBookmarks: false, organizeBookmarks: false, dupeTabs: true, dupeBookmarks: true, deadLinkScan: true },
  });
  assert.equal(visitCalls, 0, 'history must not be read for duplicates-only runs');
  assert.equal(fetchCalls, 0, 'dead links must not be fetched for duplicates-only runs');
});

for (const order of ['pinned-first', 'pinned-last']) test(`a normal tab that duplicates a PINNED tab is still proposed for closing, and the pinned one is kept (${order})`, async () => {
  const tab = (id, pinned) => ({ id, url: 'https://mail.example/inbox', title: 'Mail', windowId: 1, index: id, pinned, groupId: -1 });
  const chromeApi = {
    storage: { local: emptyLocalStorage() },
    tabs: { async query() { return order === 'pinned-first' ? [tab(1, true), tab(2, false)] : [tab(2, false), tab(1, true)]; } },
    bookmarks: { async getTree() { return []; } },
    history: { async getVisits() { return []; } },
  };
  const settings = { adapter: 'claude', ignorePinnedTabs: true, enabledFeatures: {}, staleTabDays: 14, staleBookmarkDays: 180, deadLinkBatchSize: 200 };
  const items = await buildPlan({ settings, nativeClient: null, chromeApi, now: 1, features: { dupeTabs: true, groupTabs: false, staleTabs: false, importantBookmarks: false, cleanBookmarks: false, organizeBookmarks: false } });
  assert.deepEqual(items.map((i) => `${i.action}:${i.data.tabId}`), ['closeTab:2']);
});

// Rules + AI
function rulesChrome(groups = []) {
  const tabs = [
    { id: 1, url: 'https://github.com/a', title: 'A', windowId: 1, index: 0, pinned: false, groupId: -1 },
    { id: 2, url: 'https://gist.github.com/b', title: 'B', windowId: 1, index: 1, pinned: false, groupId: -1 },
    { id: 3, url: 'https://news.example/c', title: 'C', windowId: 1, index: 2, pinned: false, groupId: -1 },
    { id: 4, url: 'https://blog.example/d', title: 'D', windowId: 1, index: 3, pinned: false, groupId: -1 },
  ];
  return {
    storage: { local: emptyLocalStorage() },
    tabs: { async query() { return tabs; } },
    tabGroups: { async query() { return groups; } },
    bookmarks: { async getTree() { return []; } },
    history: { async getVisits() { return []; } },
  };
}
const devRule = [{ id: 'dev', name: 'Dev', match: { kind: 'domain', value: 'github.com' }, group: { name: 'Code', color: 'blue' } }];
const rulesSettings = { adapter: 'claude', enabledFeatures: { groupTabs: true, importantBookmarks: false, staleTabs: false, cleanBookmarks: false, dupeTabs: false }, staleTabDays: 14, staleBookmarkDays: 180, deadLinkBatchSize: 200 };

test('rule-matched tabs never reach the model, and their group item comes from the rule', async () => {
  const requests = [];
  const nativeClient = { request: async (msg) => { requests.push(msg); return { groups: [] }; } };
  const items = await buildPlan({ settings: rulesSettings, nativeClient, chromeApi: rulesChrome([{ id: 10, title: 'code', windowId: 1 }]), now: 1, rules: devRule });
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].payload.tabs.map((t) => t.tabId).sort(), [3, 4]);
  const ruleItem = items.find((i) => i.itemId === 'rule-dev-w1');
  assert.deepEqual(ruleItem.data.tabIds, [1, 2]);
  assert.equal(ruleItem.data.existingGroupId, 10);
});

test('an applyRules-only run groups by rule and makes no AI request', async () => {
  const requests = [];
  const nativeClient = { request: async (msg) => { requests.push(msg); throw new Error('the AI must not be called'); } };
  const features = { groupTabs: false, staleTabs: false, importantBookmarks: false, cleanBookmarks: false, organizeBookmarks: false, dupeTabs: false, dupeBookmarks: false, applyRules: true };
  const items = await buildPlan({ settings: rulesSettings, nativeClient, chromeApi: rulesChrome(), now: 1, rules: devRule, features });
  assert.equal(requests.length, 0);
  assert.deepEqual(items.map((i) => i.itemId), ['rule-dev-w1']);
});

test('rules do not run when neither applyRules nor groupTabs is on', async () => {
  const features = { groupTabs: false, staleTabs: false, importantBookmarks: false, cleanBookmarks: false, dupeTabs: false };
  const items = await buildPlan({ settings: rulesSettings, nativeClient: null, chromeApi: rulesChrome(), now: 1, rules: devRule, features });
  assert.deepEqual(items, []);
});
async function trackingDupePlan(settingsPatch) {
  const tab = (id, url) => ({ id, url, title: `Docs ${id}`, windowId: 1, index: id, pinned: false, groupId: -1 });
  const bm = (id, url) => ({ id, parentId: '2', url, title: url, dateAdded: Date.now() });
  const tree = [{ id: '0', children: [{ id: '1', title: 'Bookmarks bar', children: [] }, { id: '2', title: 'Other bookmarks', children: [bm('b1', 'https://a.example/p'), bm('b2', 'https://a.example/p?utm_source=x')] }] }];
  const chromeApi = {
    storage: { local: emptyLocalStorage() },
    tabs: { async query() { return [tab(1, 'https://a.example/docs'), tab(2, 'https://a.example/docs?utm_source=x')]; } },
    bookmarks: { async getTree() { return tree; } },
    history: { async getVisits() { return []; } },
  };
  const settings = { adapter: 'claude', enabledFeatures: {}, staleTabDays: 14, staleBookmarkDays: 180, deadLinkBatchSize: 200, ...settingsPatch };
  return buildPlan({ settings, nativeClient: null, chromeApi, now: 1, features: { dupeTabs: true, dupeBookmarks: true, groupTabs: false, staleTabs: false, importantBookmarks: false, cleanBookmarks: false, organizeBookmarks: false } });
}

test('buildPlan treats ?utm_source copies as duplicates (tabs and bookmarks) unless dupeIgnoreTrackingParams is false', async () => {
  for (const patch of [{}, { dupeIgnoreTrackingParams: true }]) {
    const items = await trackingDupePlan(patch);
    assert.equal(items.filter((i) => i.action === 'closeTab').length, 1);
    assert.equal(items.filter((i) => i.action === 'deleteBookmark').length, 1);
  }
});

test('buildPlan with dupeIgnoreTrackingParams: false keeps ?utm_source copies apart', async () => {
  const items = await trackingDupePlan({ dupeIgnoreTrackingParams: false });
  assert.equal(items.length, 0);
});


// ---- Protected items are never sent to the AI ----

function protectedTabsChrome() {
  const tabs = [
    { id: 1, url: 'https://github.com/a', title: 'Repo secret', windowId: 1, index: 0, pinned: false, groupId: -1 },
    { id: 2, url: 'https://gist.github.com/b', title: 'Gist secret', windowId: 1, index: 1, pinned: false, groupId: -1 },
    { id: 3, url: 'https://news.example/c', title: 'News', windowId: 1, index: 2, pinned: false, groupId: -1 },
  ];
  return {
    storage: { local: emptyLocalStorage() },
    tabs: { async query() { return tabs; } },
    bookmarks: { async getTree() { return []; } },
    history: { async getVisits() { return []; } },
  };
}

test('isProtectedHost matches the host and subdomains, normalising entries like applyWhitelist', () => {
  assert.equal(isProtectedHost('https://github.com/a', ['github.com']), true);
  assert.equal(isProtectedHost('https://gist.github.com/a', [' https://GitHub.com/x ']), true);
  assert.equal(isProtectedHost('https://notgithub.com/a', ['github.com']), false);
  assert.equal(isProtectedHost('not a url', ['github.com']), false);
  assert.equal(isProtectedHost('https://github.com', []), false);
});

test('buildPlan never sends protected-domain tabs (or subdomains) to the group, stale or important prompts', async () => {
  const requests = [];
  const nativeClient = { request: async (msg) => { requests.push(msg); return { groups: [], important: [], stale: [] }; } };
  const settings = { adapter: 'claude', whitelist: ['github.com'], enabledFeatures: { groupTabs: true, staleTabs: true, importantBookmarks: true, cleanBookmarks: false, dupeTabs: false }, staleTabDays: 0, staleBookmarkDays: 180, deadLinkBatchSize: 200 };
  await buildPlan({ settings, nativeClient, chromeApi: protectedTabsChrome(), now: 1 });
  assert.deepEqual(requests.map((r) => r.task).sort(), ['group', 'important', 'stale']);
  for (const r of requests) {
    assert.deepEqual(r.payload.tabs.map((t) => t.tabId), [3], `${r.task} sees only the unprotected tab`);
    assert.ok(!JSON.stringify(r.payload).includes('secret'));
  }
});

// The tab ids listed in a command prompt.
const promptTabIds = (msg) => msg.payload.prompt.split('BEGIN TAB DATA\n')[1].split('\nEND TAB DATA')[0].split('\n').map((l) => Number(l.split('\t')[0]));

test('runCommand never sends protected-domain tabs to the model', async () => {
  const requests = [];
  const nativeClient = { request: async (msg) => { requests.push(msg); return { json: {} }; } };
  await runCommand('tidy', { nativeClient, chromeApi: protectedTabsChrome(), settings: { adapter: 'claude', whitelist: ['github.com'] } });
  assert.deepEqual(promptTabIds(requests[0]), [3]);
  assert.ok(!requests[0].payload.prompt.includes('secret'));
});

function bookmarkTreeChrome() {
  const bm = (id, parentId, title) => ({ id, parentId, title, url: `https://${title}.example/`, index: 0 });
  return {
    storage: { local: emptyLocalStorage() },
    tabs: { async query() { return []; } },
    history: { async getVisits() { return []; } },
    bookmarks: { async getTree() { return [{ id: '0', children: [
      { id: '1', title: 'Bookmarks bar', parentId: '0', index: 0, children: [bm('20', '1', 'barmark'), { id: '30', title: 'BarSub', parentId: '1', index: 1, children: [bm('21', '30', 'barsubmark')] }] },
      { id: '2', title: 'Other bookmarks', parentId: '0', index: 1, children: [
        { id: '10', title: 'Vault', parentId: '2', index: 0, children: [bm('22', '10', 'vaultmark')] },
        { id: '11', title: 'Reading', parentId: '2', index: 1, children: [bm('23', '11', 'readmark')] },
        bm('24', '2', 'loosemark'),
      ] },
    ] }]; } },
  };
}

async function organizePayload(settingsPatch) {
  let payload = null;
  const nativeClient = { request: async (m) => { if (m.task === 'organize-bookmarks') payload = m.payload; return { moves: [] }; } };
  const settings = { adapter: 'claude', enabledFeatures: { organizeBookmarks: true }, organizeMode: 'full', protectedFolders: ['Vault'], staleTabDays: 14, staleBookmarkDays: 180, deadLinkBatchSize: 200, ...settingsPatch };
  await buildPlan({ settings, nativeClient, chromeApi: bookmarkTreeChrome(), now: 1 });
  return payload;
}

test('organize payload omits bookmarks in protected folders and the bar, and those folders from the folder list', async () => {
  const p = await organizePayload({});
  assert.deepEqual(p.bookmarks.map((b) => b.id).sort(), ['23', '24']);
  assert.ok(!/barmark|barsubmark|vaultmark|Vault|BarSub|Bookmarks bar/.test(JSON.stringify(p)), 'no protected names in the payload');
  assert.ok(p.folders.some((f) => f.path.endsWith('Reading')), 'unprotected folders are still offered');
});

test('organize payload includes the bar when protectBookmarkBar is false (protected folders stay out)', async () => {
  const p = await organizePayload({ protectBookmarkBar: false });
  assert.deepEqual(p.bookmarks.map((b) => b.id).sort(), ['20', '21', '23', '24']);
  assert.ok(p.folders.some((f) => f.path.includes('BarSub')));
  assert.ok(!JSON.stringify(p).includes('Vault'));
});

// ---- Review follow-ups: protected items vs bookmarks, notes, rules, pinned and deleteBookmark ----

test('Sort bookmarks payload omits candidate bookmarks on a protected domain', async () => {
  const p = await organizePayload({ whitelist: ['loosemark.example'] });
  assert.deepEqual(p.bookmarks.map((b) => b.id), ['23']);
  assert.ok(!JSON.stringify(p).includes('loosemark'));
});

test('decisionRules skips notes about protected domains and coarsens private URLs; group names and ids are unchanged', () => {
  const rej = { reject: 2 };
  const decisions = {
    'closeTab:https://github.com/secret/repo': rej,
    'closeTab:https://gist.github.com/x': rej,
    'closeTab:https://news.example/a': rej,
    'closeTab:http://localhost:3000/admin/token123': rej,
    'groupTabs:group:Work stuff': rej,
    'moveBookmark:42': rej,
  };
  const { keep } = decisionRules(decisions, ['github.com']);
  assert.deepEqual(keep, [
    'Do not suggest actions on https://news.example/a',
    'Do not suggest actions on http://localhost:3000',
    'Do not suggest actions on group:Work stuff',
    'Do not suggest actions on 42',
  ]);
});

test('buildPlan puts no protected-domain note into any prompt', async () => {
  const requests = [];
  const nativeClient = { request: async (msg) => { requests.push(msg); return { groups: [], important: [], stale: [] }; } };
  const decisions = { 'closeTab:https://github.com/secret/repo': { reject: 2 } };
  const settings = { adapter: 'claude', decisions, whitelist: ['github.com'], enabledFeatures: { groupTabs: true, staleTabs: false, importantBookmarks: false, cleanBookmarks: false, dupeTabs: false }, staleTabDays: 0, staleBookmarkDays: 180, deadLinkBatchSize: 200 };
  await buildPlan({ settings, nativeClient, chromeApi: protectedTabsChrome(), now: 1 });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].payload.rules, '');
});

test('grouping rules still group protected-domain tabs, but those tabs never reach an AI payload', async () => {
  const requests = [];
  const nativeClient = { request: async (msg) => { requests.push(msg); return { groups: [] }; } };
  const items = await buildPlan({ settings: { ...rulesSettings, whitelist: ['github.com'] }, nativeClient, chromeApi: rulesChrome(), now: 1, rules: devRule });
  const ruleItem = items.find((i) => i.itemId === 'rule-dev-w1');
  assert.deepEqual(ruleItem.data.tabIds, [1, 2]);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].payload.tabs.map((t) => t.tabId).sort(), [3, 4]);
});

test('runCommand leaves pinned tabs out of the prompt unless ignorePinnedTabs is false', async () => {
  const chromeApi = {
    storage: { local: emptyLocalStorage() },
    tabs: { async query() { return [
      { id: 1, url: 'https://a.example/', title: 'P', windowId: 1, index: 0, pinned: true },
      { id: 2, url: 'https://b.example/', title: 'N', windowId: 1, index: 1, pinned: false },
    ]; } },
  };
  const ids = async (settings) => {
    let sent = null;
    await runCommand('tidy', { nativeClient: { request: async (m) => { sent = promptTabIds(m); return { json: {} }; } }, chromeApi, settings });
    return sent;
  };
  assert.deepEqual(await ids({ adapter: 'claude' }), [2]);
  assert.deepEqual(await ids({ adapter: 'claude', ignorePinnedTabs: true }), [2]);
  assert.deepEqual(await ids({ adapter: 'claude', ignorePinnedTabs: false }), [1, 2]);
});

test('applyFolderProtection drops deleteBookmark inside a protected folder or the protected bar, keeps others', () => {
  const folders = [
    { id: '1', parentId: '0', path: ['Bookmarks bar'] },
    { id: '2', parentId: '0', path: ['Other bookmarks'] },
    { id: '10', parentId: '2', path: ['Other bookmarks', 'Work'] },
    { id: '11', parentId: '2', path: ['Other bookmarks', 'Loose'] },
  ];
  const del = (parentId) => ({ action: 'deleteBookmark', data: { bookmarkId: 'b' + parentId, parentId, url: 'https://x.example' } });
  const out = applyFolderProtection([del('10'), del('1'), del('11'), del('2')], { protectBookmarkBar: true, protectedFolders: ['Work'], folders });
  assert.deepEqual(out.map((i) => i.data.parentId), ['11', '2']);
  const noBar = applyFolderProtection([del('1')], { protectBookmarkBar: false, protectedFolders: [], folders });
  assert.equal(noBar.length, 1);
});

test('applyItem refuses deleteBookmark at apply time when its live parent is now protected', async () => {
  const removed = [];
  const chrome = { bookmarks: {
    async get(id) { return [{ id, url: 'https://x.example', parentId: '20', index: 0 }]; },
    async remove(id) { removed.push(id); },
  } };
  const folders = [{ id: '20', parentId: '2', path: ['Other Bookmarks', 'Keep'] }];
  const item = { action: 'deleteBookmark', data: { bookmarkId: '9', parentId: '2', index: 0, title: 't', url: 'https://x.example' } }; // plan-time parent was unprotected
  await assert.rejects(() => applyItem(item, { chrome, settings: { protectBookmarkBar: true, protectedFolders: ['Keep'] }, folders }), ProtectedTargetError);
  assert.deepEqual(removed, []);
  await applyItem(item, { chrome, settings: { protectBookmarkBar: true, protectedFolders: [] }, folders }); // unprotected: deletes
  assert.deepEqual(removed, ['9']);
});

test('decisionRules never sends notes about bookmark deletions or folder removals (they are local-only)', () => {
  const decisions = {
    'deleteBookmark:https://a.example/p': { reject: 2 },
    'removeFolder:42': { reject: 3 },
    'closeTab:https://b.example/q': { reject: 2 },
    'groupTabs:group:Work': { reject: 2 },
  };
  const { keep } = decisionRules(decisions, []);
  assert.ok(!keep.some((r) => r.includes('a.example')), keep.join(' | '));
  assert.ok(!keep.some((r) => r.includes('42')), keep.join(' | '));
  assert.ok(keep.some((r) => r.includes('b.example')));
  assert.ok(keep.some((r) => r.includes('Work')));
});
