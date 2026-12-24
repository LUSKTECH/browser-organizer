// The direct open-tabs list: filter, multi-select, bulk-close and snooze — no AI. Owns
// its own openTabs/tabSelection state; the only outward call is showUndoToast()
// after a close so the just-closed tabs are one click from being reopened.
import { $, request, setStatus, currentScopeWindowId } from './dom.js';
import { filterTabs } from './viewmodel.js';
import { getSettings } from '../lib/storage.js';
import { presetTime, wakeAtError } from '../lib/snooze.js';
import { showUndoToast } from './undo.js';

let openTabs = [];
let tabSelection = new Set();
let lockPinned = true; // mirrors the "Leave pinned tabs alone" setting (refreshed each time the list loads)
let matches = null; // { urls: Map(tabId -> url), query } while the list shows a command's results
// A tab that has since moved to another page is no longer the one that matched.
const isMatch = (t) => !matches || matches.urls.get(t.id) === t.url;
const isLocked = (t) => lockPinned && t.pinned;

const shownTabs = () => filterTabs(openTabs.filter(isMatch), $('tabFilter').value);

function drawTabs() {
  const shown = shownTabs();
  $('tabMatches').hidden = !matches;
  $('tabMatchesText').textContent = matches ? `Results for “${matches.query}”` : '';
  $('tabMatchesText').title = matches ? matches.query : '';
  const list = $('tabList');
  list.textContent = '';
  for (const t of shown) {
    const li = document.createElement('li');
    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = tabSelection.has(t.id);
    if (isLocked(t)) { cb.disabled = true; cb.checked = false; cb.title = 'Pinned (change in Settings: Leave pinned tabs alone)'; }
    cb.addEventListener('change', () => { if (cb.checked) tabSelection.add(t.id); else tabSelection.delete(t.id); });
    const span = document.createElement('span');
    span.textContent = `${t.pinned ? '📌 ' : ''}${t.title || t.url}`;
    span.title = t.title ? `${t.title}\n${t.url}` : t.url;
    label.append(cb, span);
    // Non-http tabs (chrome://, edge://, about:, extensions) are shown but tagged
    // so it's clear they're browser pages, not normal sites.
    if (!/^https?:/i.test(t.url || '')) {
      li.classList.add('nonHttp');
      const tag = document.createElement('span');
      tag.className = 'tabTag';
      tag.textContent = 'browser page';
      label.append(tag);
    }
    li.appendChild(label);
    list.appendChild(li);
  }
  $('tabCount').textContent = `${shown.length} of ${openTabs.length} tabs`;
}

// Resolves true once the list on screen is current, false if it couldn't be refreshed.
async function renderTabs() {
  let res;
  try {
    res = await request({ cmd: 'listOpenTabs', windowId: await currentScopeWindowId() });
  } catch (err) {
    // Don't blank the list on a dropped/failed reply (SW asleep) — surface it and keep what's shown.
    setStatus(`Error: ${err.message}`);
    return false;
  }
  openTabs = res.tabs || [];
  lockPinned = (await getSettings()).ignorePinnedTabs !== false;
  tabSelection = new Set([...tabSelection].filter((id) => openTabs.some((t) => t.id === id && !isLocked(t) && isMatch(t))));
  drawTabs();
  return true;
}

// Shows the tabs a "list" command found, ready to tick, close or snooze.
export async function showTabMatches(tabs, query) {
  matches = { urls: new Map(tabs.map((t) => [t.tabId, t.url])), query };
  tabSelection = new Set(); // so "Close selected" can only touch what is on screen
  $('tabFilter').value = '';
  drawTabs(); // drop the previous rows now, not after the refresh
  if (!await renderTabs()) return false;
  const n = shownTabs().length;
  if (n) {
    $('tabsPanel').open = true;
    $('tabsPanel').scrollIntoView({ block: 'start' });
  }
  setStatus(n ? `${n} matching tab${n === 1 ? '' : 's'}, listed under Open tabs.` : 'No open tabs match.');
  return true;
}

// Results of a command typed in the address bar arrive through session storage, one slot per window.
async function receiveStoredMatches() {
  const key = `tabMatches:${(await chrome.windows.getCurrent()).id}`;
  const show = async (stored) => {
    if (!stored || !await showTabMatches(stored.tabs, stored.query)) return; // left in place, so reopening the panel retries
    const now = (await chrome.storage.session.get(key))[key];
    if (now?.at === stored.at) await chrome.storage.session.remove(key);
  };
  chrome.storage.onChanged.addListener((changes, area) => { if (area === 'session') show(changes[key]?.newValue); });
  await show((await chrome.storage.session.get(key))[key]);
}

export function initTabsView() {
  // The Settings page is this same document in a tab; the results belong to the side panel.
  if (window.location.hash !== '#settings') receiveStoredMatches().catch((err) => console.warn('[organizer] command results:', err));
  $('showAllTabs').addEventListener('click', () => { matches = null; tabSelection = new Set(); drawTabs(); $('tabFilter').focus(); });
  $('tabsPanel').addEventListener('toggle', () => { if ($('tabsPanel').open) renderTabs(); });
  $('tabFilter').addEventListener('input', drawTabs);
  $('selectAllTabs')?.addEventListener('click', () => {
    const shown = shownTabs();
    for (const t of shown) if (!isLocked(t)) tabSelection.add(t.id);
    drawTabs();
  });
  $('selectNoneTabs')?.addEventListener('click', () => {
    tabSelection.clear();
    drawTabs();
  });
  $('closeTabsBtn').addEventListener('click', async () => {
    const ids = [...tabSelection];
    if (!ids.length) { setStatus('No tabs selected.'); return; }
    let res;
    try {
      res = await request({ cmd: 'closeTabs', tabIds: ids });
    } catch (err) {
      setStatus(`Error: ${err.message}`);
      return;
    }
    tabSelection = new Set();
    setStatus(`Closed ${res.closed} tab${res.closed === 1 ? '' : 's'}.`);
    await renderTabs();
    await showUndoToast();
  });
  $('snoozePreset').addEventListener('change', () => { $('snoozeCustom').hidden = $('snoozePreset').value !== 'custom'; });
  $('snoozeTabsBtn').addEventListener('click', async () => {
    const ids = [...tabSelection];
    if (!ids.length) { setStatus('No tabs selected.'); return; }
    const kind = $('snoozePreset').value;
    const wakeAt = kind === 'custom' ? new Date($('snoozeCustom').value).getTime() : presetTime(kind);
    const badTime = wakeAtError(wakeAt);
    if (badTime) { setStatus(badTime); return; }
    let res;
    try {
      res = await request({ cmd: 'snoozeTabs', tabIds: ids, wakeAt });
    } catch (err) {
      setStatus(`Error: ${err.message}`);
      return;
    }
    tabSelection = new Set();
    setStatus(`Snoozed ${res.snoozed} tab${res.snoozed === 1 ? '' : 's'} until ${new Date(wakeAt).toLocaleString()}.${res.skipped ? ` Skipped ${res.skipped}.` : ''}${res.privateSkipped ? " Private (incognito) tabs can't be snoozed." : ''}`);
    await renderTabs();
    await showUndoToast();
  });
}
