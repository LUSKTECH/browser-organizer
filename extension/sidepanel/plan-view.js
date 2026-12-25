// The suggestions feature: the plan list and everything that mutates it — render,
// per-item edits, the run/command scans that produce a plan, and apply. These
// share the plan/selection state so they live together; other panels talk to this
// one only through initPlanView() (bootstrap) and showUndoToast() (undo module).
import { $, setStatus, flashStatus, send, request, downloadText, fetchPlan, focusTab, currentScopeWindowId, confirmAction } from './dom.js';
import { getSettings } from '../lib/storage.js';
import { hasUnsavedRules } from './rules-view.js';
import { startScanClock, stopScanClock, ensureScanPort } from './scan-clock.js';
import { showUndoToast } from './undo.js';
import { showTabMatches } from './tabs-view.js';
import { ignoreKey } from '../lib/orchestrator.js';
import { TAB_GROUP_COLORS as GROUP_COLORS } from '../lib/colors.js';
import { STATUS_LABELS } from '../lib/labels.js';
import {
  summarize, groupByAction, toggleSelection, selectedItems, actionLabel,
  ADAPTER_LABELS, excludeMember, renameGroup, recolorGroup, moveMember, toMarkdown,
  allItemIds, filterPlan, needsBulkConfirm, destructiveCount, groupByStatus, statusLabel,
} from './viewmodel.js';

let plan = [];
let selection = new Set();
const expandedGroups = new Set();
let planFilter = '';
let groupBookmarksByStatus = false; // panel-local pref: bucket the Delete-bookmark group by status

// Display order for the bookmark status buckets. The priority list fixes the
// order of the known buckets; any bucket added to STATUS_LABELS later is appended
// automatically so it can't silently fail to render (it just lands before 'other').
const BUCKET_PRIORITY = ['http-404', 'http-410', 'unreachable', 'dead-other', 'duplicate', 'stale', 'other'];
const BUCKET_ORDER = [
  ...BUCKET_PRIORITY.filter((k) => k !== 'other'),
  ...Object.keys(STATUS_LABELS).filter((k) => !BUCKET_PRIORITY.includes(k)),
  'other',
];
const collapsedBuckets = new Set(); // status sub-groups the user has collapsed

// Persists an edited plan item locally and pushes the full plan to the
// service worker so it survives panel reloads.
function updatePlanItem(itemId, updater) {
  plan = plan.map((it) => (it.itemId === itemId ? updater(it) : it));
  send({ cmd: 'updatePlan', items: plan });
  renderPlan();
}

// Titles and URLs are cut to the width of the panel; hovering shows the whole string.
function setClipped(el, text) {
  el.textContent = text || '';
  el.title = text || '';
}

function goToTabButton(tabId, name) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'itemFocus';
  b.textContent = 'Go to tab';
  b.setAttribute('aria-label', `Go to tab: ${name}`);
  b.addEventListener('click', () => focusTab(tabId));
  return b;
}

function renderGroupItem(item) {
  const li = document.createElement('li');
  li.className = 'item groupItem';

  const details = document.createElement('details');
  details.open = expandedGroups.has(item.itemId);
  details.addEventListener('toggle', () => {
    if (details.open) expandedGroups.add(item.itemId); else expandedGroups.delete(item.itemId);
  });

  const summaryEl = document.createElement('summary');

  const check = document.createElement('input');
  check.type = 'checkbox';
  check.className = 'itemCheck';
  check.checked = selection.has(item.itemId);
  check.setAttribute('aria-label', `Select group ${item.data.groupName}`);
  check.addEventListener('click', (e) => e.stopPropagation()); // don't toggle the <details>
  check.addEventListener('change', () => { selection = toggleSelection(selection, item.itemId); updateApplySelectedLabel(); });

  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.className = 'groupName';
  nameInput.value = item.data.groupName;
  nameInput.title = item.data.groupName;
  nameInput.setAttribute('aria-label', `Rename group ${item.data.groupName}`);
  nameInput.addEventListener('click', (e) => e.stopPropagation());
  nameInput.addEventListener('change', () => {
    updatePlanItem(item.itemId, (it) => renameGroup(it, nameInput.value));
  });

  const colorSelect = document.createElement('select');
  colorSelect.className = 'groupColor';
  colorSelect.setAttribute('aria-label', `Color for group ${item.data.groupName}`);
  for (const c of GROUP_COLORS) {
    const opt = document.createElement('option');
    opt.value = c;
    opt.textContent = c;
    if (c === item.data.color) opt.selected = true;
    colorSelect.appendChild(opt);
  }
  colorSelect.addEventListener('click', (e) => e.stopPropagation());
  colorSelect.addEventListener('change', () => {
    updatePlanItem(item.itemId, (it) => recolorGroup(it, colorSelect.value));
  });

  const countSpan = document.createElement('span');
  countSpan.className = 'itemReason';
  countSpan.textContent = ` (${item.data.tabIds.length} tabs)`;

  summaryEl.append(check, nameInput, colorSelect, countSpan);
  details.appendChild(summaryEl);

  const memberList = document.createElement('ul');
  memberList.className = 'memberList';
  for (const m of item.data.members) {
    const name = m.title || m.url;
    // Same layout as every other suggestion row: title, URL, then the buttons.
    const mLi = document.createElement('li');
    mLi.className = 'item';
    const text = document.createElement('div');
    text.className = 'itemText';
    const titleEl = document.createElement('span');
    titleEl.className = 'itemAction';
    const urlEl = document.createElement('span');
    urlEl.className = 'itemUrl';
    setClipped(titleEl, name);
    setClipped(urlEl, m.url);
    text.append(titleEl, urlEl);
    // "Move to" another proposed group.
    const otherGroups = plan.filter((i) => i.action === 'groupTabs' && i.itemId !== item.itemId);
    const moveSel = document.createElement('select');
    moveSel.setAttribute('aria-label', `Move "${m.title || m.url}" to another group`);
    const placeholder = document.createElement('option');
    placeholder.value = ''; placeholder.textContent = 'Move to…';
    moveSel.appendChild(placeholder);
    for (const g of otherGroups) {
      const opt = document.createElement('option');
      opt.value = g.itemId; opt.textContent = g.data.groupName;
      moveSel.appendChild(opt);
    }
    moveSel.addEventListener('change', () => {
      if (!moveSel.value) return;
      expandedGroups.add(item.itemId);
      expandedGroups.add(moveSel.value);
      plan = moveMember(plan, item.itemId, moveSel.value, m.tabId);
      send({ cmd: 'updatePlan', items: plan });
      renderPlan();
    });
    moveSel.className = 'itemMove';
    if (!otherGroups.length) moveSel.style.display = 'none';

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'itemIgnore';
    removeBtn.title = 'Leave this tab out of the group';
    removeBtn.textContent = 'Remove';
    removeBtn.addEventListener('click', () => {
      expandedGroups.add(item.itemId);
      updatePlanItem(item.itemId, (it) => excludeMember(it, m.tabId));
    });
    mLi.append(text, removeBtn, goToTabButton(m.tabId, name), moveSel);
    memberList.appendChild(mLi);
  }
  details.appendChild(memberList);

  const applyBtn = document.createElement('button');
  applyBtn.type = 'button';
  applyBtn.className = 'applySection';
  applyBtn.textContent = 'Apply this group';
  applyBtn.addEventListener('click', () => applyItems([item.itemId]));
  details.appendChild(applyBtn);

  const ignoreBtn = document.createElement('button');
  ignoreBtn.type = 'button';
  ignoreBtn.className = 'itemIgnore';
  ignoreBtn.title = 'Never suggest this again';
  ignoreBtn.textContent = 'Never suggest this';
  ignoreBtn.addEventListener('click', () => ignoreItem(item));
  details.appendChild(ignoreBtn);

  li.appendChild(details);
  return li;
}

let planBusy = false;

// Single source of truth for everything that depends on the selection size:
// the Apply button's label/disabled state and the floating bar's live count.
function updateApplySelectedLabel() {
  const n = selection.size;
  const btn = $('approveSelected');
  if (btn) {
    btn.textContent = n ? `Apply selected (${n})` : 'Apply selected';
    btn.disabled = planBusy || n === 0;
  }
  const count = $('planSelCount');
  if (count) count.textContent = n ? `${n} selected` : 'Nothing selected';
}

export function renderPlan(animate = false) {
  const container = $('plan');
  container.textContent = '';
  let enterIdx = 0; // staggers the entrance animation for fresh results only
  const shown = filterPlan(plan, planFilter);
  // The selection only ever covers rows that are in the plan and visible under the filter.
  const visibleIds = new Set(allItemIds(shown));
  selection = new Set([...selection].filter((id) => visibleIds.has(id)));
  const counts = summarize(shown);
  const summary = $('summary');
  summary.hidden = plan.length === 0;
  const filterNote = planFilter && shown.length !== plan.length ? `  (filtered from ${plan.length})` : '';
  summary.textContent = Object.entries(counts).map(([a, n]) => `${actionLabel(a)}: ${n}`).join('  •  ') + filterNote;
  $('planTools').hidden = plan.length === 0;
  $('planActions').hidden = plan.length === 0; // contextual: apply/clear only when there's a plan

  const emptyEl = $('planEmptyState');
  if (emptyEl) {
    const onboarding = $('onboarding');
    const isOnboarding = onboarding && !onboarding.hidden;
    emptyEl.hidden = plan.length > 0 || isOnboarding;
  }
  updateApplySelectedLabel();

  const groups = groupByAction(shown);
  const tpl = $('itemTemplate');
  const stagger = (el) => {
    if (!animate) return;
    el.classList.add('enter');
    el.style.setProperty('--i', Math.min(enterIdx++, 10));
  };
  const appendItem = (ul, item) => {
    if (item.action === 'groupTabs') {
      const gEl = renderGroupItem(item);
      stagger(gEl);
      ul.appendChild(gEl);
      return;
    }
    const node = buildItemNode(item, tpl);
    stagger(node.querySelector('.item'));
    ul.appendChild(node);
  };
  for (const [action, items] of Object.entries(groups)) {
    const section = document.createElement('div');
    section.className = 'group';
    const h = document.createElement('h2');
    h.textContent = `${actionLabel(action)} (${items.length})`;
    section.appendChild(h);
    // Bookmark cleanup can optionally split into per-status sub-groups.
    if (action === 'deleteBookmark' && groupBookmarksByStatus) {
      const buckets = groupByStatus(items);
      for (const key of BUCKET_ORDER) {
        const bItems = buckets[key];
        if (!bItems || !bItems.length) continue;
        // <details> so each status sub-group collapses independently and the
        // Expand/Collapse-groups buttons can drive it.
        const sub = document.createElement('details');
        sub.className = 'subgroup';
        sub.open = !collapsedBuckets.has(key);
        sub.addEventListener('toggle', () => { if (sub.open) collapsedBuckets.delete(key); else collapsedBuckets.add(key); });
        const sm = document.createElement('summary');
        sm.textContent = `${statusLabel(key)} (${bItems.length})`;
        sub.appendChild(sm);
        const subUl = document.createElement('ul');
        for (const item of bItems) appendItem(subUl, item);
        sub.appendChild(subUl);
        section.appendChild(sub);
      }
    } else {
      const ul = document.createElement('ul');
      for (const item of items) appendItem(ul, item);
      section.appendChild(ul);
    }
    container.appendChild(section);
  }
}

// Builds one suggestion row (checkbox, title/reason/url, ignore, optional
// go-to-tab) from the shared <template>. Returns the cloned fragment.
function buildItemNode(item, tpl) {
  const node = tpl.content.cloneNode(true);
  const check = node.querySelector('.itemCheck');
  check.checked = selection.has(item.itemId);
  check.addEventListener('change', () => { selection = toggleSelection(selection, item.itemId); updateApplySelectedLabel(); });
  setClipped(node.querySelector('.itemAction'), item.data.groupName || item.data.title || item.data.url);
  const reasonEl = node.querySelector('.itemReason');
  if (item.action === 'moveBookmark' && item.data.toLabel) {
    // Show the destination as a chip ("Move to [Folder]"), full path on hover.
    reasonEl.textContent = '';
    const lead = document.createElement('span');
    lead.className = 'moveLead';
    lead.textContent = 'Move to ';
    const chip = document.createElement('span');
    chip.className = item.data.toNew ? 'destChip destChip--new' : 'destChip';
    chip.textContent = item.data.toLabel;
    chip.title = (item.data.toNew ? 'New folder: ' : '') + (item.data.toPath || item.data.toLabel);
    reasonEl.append(lead, chip);
  } else {
    reasonEl.classList.add('clamp');
    setClipped(reasonEl, item.reason);
  }
  setClipped(node.querySelector('.itemUrl'), item.data.url || (item.data.tabIds ? `${item.data.tabIds.length} tabs` : ''));
  node.querySelector('.itemIgnore').addEventListener('click', () => ignoreItem(item));
  // Click-to-focus: only meaningful when the suggestion targets a live tab.
  if (item.data.tabId != null) {
    node.querySelector('.item').appendChild(goToTabButton(item.data.tabId, item.data.title || item.data.url || ''));
  }
  return node;
}

// Marks an item as "never suggest again": persists the key server-side and
// drops it from the currently displayed plan immediately.
async function ignoreItem(item) {
  try {
    await request({ cmd: 'ignore', keys: [ignoreKey(item)], items: [item] });
  } catch (err) {
    setStatus(`Error: ${err.message}`);
    return;
  }
  plan = plan.filter((it) => it.itemId !== item.itemId);
  renderPlan();
  setStatus('Won’t suggest that again.');
}

async function startScan(features, label = 'Analyzing… (running your local AI CLI)', emptyText = 'Nothing to do — your browser looks tidy.') {
  ensureScanPort();
  $('cancelRun').hidden = false;
  startScanClock(label);
  const windowId = await currentScopeWindowId();
  let res;
  try {
    res = await request({ cmd: 'run', features, windowId });
  } catch (err) {
    setStatus(`Error: ${err.message}`);
    return;
  } finally {
    stopScanClock();
    $('cancelRun').hidden = true;
  }
  plan = await fetchPlan();
  selection = new Set();
  renderPlan(true);
  // Surface actionable warnings (e.g. an out-of-date helper) instead of the
  // misleading "looks tidy" when a phase couldn't run.
  if (res.warnings && res.warnings.length) { flashStatus(res.warnings[0]); return; }
  if (res.cancelled) { setStatus('Cancelled.'); return; }
  // Auto mode has already applied the tab actions, so an empty list doesn't mean nothing was found.
  const autoApplied = !plan.length && (res.items || []).length;
  setStatus(plan.length ? `${plan.length} suggestions.` : autoApplied ? `Auto mode handled ${autoApplied} suggestion${autoApplied === 1 ? '' : 's'}. See Undo history.` : emptyText);
}

// Confirms a large destructive batch via a modal before applying. Resolves true
// to proceed, false to cancel (Cancel button or Esc).
function confirmBulk(items) {
  return confirmAction({
    title: 'Apply changes?',
    message: `Apply ${items.length} changes — ${destructiveCount(items)} will close, suspend, or delete tabs/bookmarks. This can be undone, but continue?`,
    confirmLabel: 'Apply',
  });
}

// Disabled for the duration of an in-flight apply so a fast double-click can't
// fire it twice and gives the same busy feedback the scan button already has.
function setPlanActionsBusy(busy) {
  planBusy = busy;
  for (const id of ['approveAll', 'exportMarkdown', 'clearPlan', 'selectAll', 'selectNone']) {
    const el = $(id);
    if (el) el.disabled = busy;
  }
  updateApplySelectedLabel();
  if (busy) closeMoreMenu();
}

function closeMoreMenu(returnFocus = false) {
  const more = $('planMore');
  if (!more || !more.open) return;
  more.open = false;
  if (returnFocus) more.querySelector('summary').focus();
}

async function applyItems(itemIds) {
  if (!itemIds.length) { setStatus('Nothing selected.'); return; }
  const chosen = selectedItems(new Set(itemIds), plan);
  if (needsBulkConfirm(chosen)) {
    const ok = await confirmBulk(chosen);
    if (!ok) { setStatus('Cancelled — nothing applied.'); return; }
  }
  setStatus(`Applying ${itemIds.length}…`);
  setPlanActionsBusy(true);
  try {
    const res = await request({ cmd: 'apply', itemIds });
    plan = await fetchPlan();
    selection = new Set();
    renderPlan();
    setStatus(`Applied ${res.applied.length}. ${res.failed.length ? res.failed.length + ' failed.' : ''}${res.backupError ? ' Backup could not be saved: ' + res.backupError : ''}`);
    await showUndoToast();
  } catch (err) {
    setStatus(`Error: ${err.message}`);
  } finally {
    setPlanActionsBusy(false);
  }
}

// Per-action run buttons: run just one feature without touching settings.
const ALL_FEATURES = ['groupTabs', 'staleTabs', 'importantBookmarks', 'cleanBookmarks', 'organizeBookmarks', 'dupeTabs', 'dupeBookmarks', 'applyRules', 'bookmarkedTabs'];

// Rules only: the user's own grouping rules, deterministic, so it needs no AI backend.
const RULES_ONLY = Object.fromEntries(ALL_FEATURES.map((f) => [f, f === 'applyRules']));

// Duplicate open tabs and duplicate bookmarks only: deterministic, so it needs no AI backend.
const DUPLICATES_ONLY = Object.fromEntries(ALL_FEATURES.map((f) => [f, f === 'dupeTabs' || f === 'dupeBookmarks']));

// Open tabs that are already bookmarked: compared locally, so it needs no AI backend.
const BOOKMARKED_ONLY = Object.fromEntries(ALL_FEATURES.map((f) => [f, f === 'bookmarkedTabs']));

// Wire every control that reads or mutates the plan, load the panel-local
// group-by-status pref, then paint the stored plan. Called once from the bootstrap.
export async function initPlanView() {
  $('run').addEventListener('click', () => startScan());
  $('cancelRun').addEventListener('click', () => send({ cmd: 'cancel' }));
  $('applyRulesBtn').addEventListener('click', () => {
    if (hasUnsavedRules()) { setStatus('Save your rules first: Apply rules uses the saved ones'); return; }
    startScan(RULES_ONLY, 'Applying your rules…');
  });
  $('removeDupes').addEventListener('click', () => startScan(DUPLICATES_ONLY, 'Looking for duplicates…'));
  $('closeBookmarked').addEventListener('click', () => startScan(BOOKMARKED_ONLY, 'Looking for bookmarked tabs…', 'None of your open tabs are bookmarked.'));
  for (const btn of $('runOne').querySelectorAll('button[data-feature]')) {
    btn.addEventListener('click', () => {
      const only = btn.dataset.feature;
      const features = Object.fromEntries(ALL_FEATURES.map((f) => [f, f === only]));
      startScan(features);
    });
  }

  // "More" menu: Esc closes it (focus back on the trigger), as does a click elsewhere or choosing an item.
  const more = $('planMore');
  more.addEventListener('keydown', (e) => { if (e.key === 'Escape' && more.open) { e.stopPropagation(); closeMoreMenu(true); } });
  document.addEventListener('click', (e) => { if (!more.contains(e.target)) closeMoreMenu(); });
  more.querySelector('.barMenu').addEventListener('click', () => closeMoreMenu(true));
  // Tabbing out of the open menu closes it.
  more.addEventListener('focusout', (e) => { if (more.open && e.relatedTarget && !more.contains(e.relatedTarget)) closeMoreMenu(); });
  // Keep the undo toast above the bar: publish the bar's height as a CSS variable.
  if (typeof window.ResizeObserver === 'function') {
    new window.ResizeObserver(() => document.documentElement.style.setProperty('--actionbar-h', `${$('planActions').offsetHeight}px`)).observe($('planActions'));
  }

  $('clearPlan').addEventListener('click', async () => {
    plan = [];
    selection = new Set();
    planFilter = '';
    $('planFilter').value = '';
    await send({ cmd: 'updatePlan', items: [] }); // also clear the stored plan so it doesn't reappear on reload
    renderPlan();
    setStatus('Cleared.');
    // The bar that held focus is hidden now. Analyze is disabled while no AI is connected, so fall back
    // to Remove duplicates, which never needs one.
    ($('run').disabled ? $('removeDupes') : $('run')).focus();
  });

  // Plan toolbar: filter, bulk-select, expand/collapse.
  $('planFilter').addEventListener('input', (e) => { planFilter = e.target.value; renderPlan(); });
  $('selectAll').addEventListener('click', () => { selection = new Set(allItemIds(filterPlan(plan, planFilter))); renderPlan(); });
  $('selectNone').addEventListener('click', () => { selection = new Set(); renderPlan(); });
  $('expandAll').addEventListener('click', () => {
    for (const it of plan) if (it.action === 'groupTabs') expandedGroups.add(it.itemId);
    collapsedBuckets.clear(); // status sub-groups all open
    renderPlan();
  });
  $('collapseAll').addEventListener('click', () => {
    expandedGroups.clear();
    for (const key of BUCKET_ORDER) collapsedBuckets.add(key); // status sub-groups all closed
    renderPlan();
  });

  // "Group bookmarks by status" toggle — panel-local pref persisted in storage.local.
  $('groupByStatus').addEventListener('change', (e) => {
    groupBookmarksByStatus = e.target.checked;
    chrome.storage.local.set({ groupBookmarksByStatus });
    renderPlan();
  });

  $('commandForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('commandInput');
    const instruction = input.value.trim();
    if (!instruction) return;
    const { adapter } = await getSettings();
    setStatus(`Running your command… (${ADAPTER_LABELS[adapter] || 'AI backend'})`);
    const windowId = await currentScopeWindowId();
    let res;
    try {
      res = await request({ cmd: 'command', instruction, windowId });
    } catch (err) {
      setStatus(`Error: ${err.message}`);
      return;
    }
    input.value = '';
    const items = res.items || [];
    if (items.length || !res.matches) { // a command that only lists tabs keeps the current suggestions
      plan = items;
      selection = new Set();
      renderPlan(true);
      setStatus(plan.length ? `${plan.length} suggestions.` : 'No matching tabs found.');
    }
    if (res.matches) await showTabMatches(res.matches, instruction);
  });

  $('approveSelected').addEventListener('click', () => applyItems([...selection]));
  $('approveAll').addEventListener('click', () => applyItems(plan.map((i) => i.itemId)));

  $('exportMarkdown').addEventListener('click', async () => {
    const md = toMarkdown(plan);
    try {
      await navigator.clipboard.writeText(md);
      setStatus('Markdown copied to clipboard.');
    } catch {
      downloadText('browser-organizer-export.md', md, 'text/markdown');
      setStatus('Markdown downloaded.');
    }
  });

  // Load the persisted group-by-status pref, then paint the stored plan.
  const { groupBookmarksByStatus: pref } = await chrome.storage.local.get('groupBookmarksByStatus');
  groupBookmarksByStatus = !!pref;
  $('groupByStatus').checked = groupBookmarksByStatus;
  plan = await fetchPlan();
  renderPlan(true);
}
