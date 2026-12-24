import { test, expect, countTabsWithUrl, queryTabs } from './fixtures.mjs';

// Direct tab search + bulk-close (no AI) — the top product gap. Deterministic.
test.describe.configure({ mode: 'serial' });

test('open-tabs panel filters, bulk-closes selected, and undo restores', async ({ context, server, panel }) => {
  const u1 = `${server}/react/docs`;
  const u2 = `${server}/react/hooks`;
  const u3 = `${server}/news/sports`;
  await (await context.newPage()).goto(u1);
  await (await context.newPage()).goto(u2);
  await (await context.newPage()).goto(u3);
  await panel.reload({ waitUntil: 'domcontentloaded' });

  await panel.click('#tabsPanel summary');           // opens -> renders the tab list
  await panel.fill('#tabFilter', 'react');           // live filter
  await expect(panel.locator('#tabCount')).toContainText(/2 of 3/);

  const boxes = panel.locator('#tabList li input[type="checkbox"]');
  const n = await boxes.count();
  for (let i = 0; i < n; i++) await boxes.nth(i).check();
  await panel.click('#closeTabsBtn');

  await expect.poll(() => countTabsWithUrl(panel, u1)).toBe(0);
  await expect.poll(() => countTabsWithUrl(panel, u2)).toBe(0);
  expect(await countTabsWithUrl(panel, u3)).toBe(1);  // non-matching tab untouched

  await expect(panel.locator('#undoToast')).toBeVisible();
  await panel.click('#undoToast button');
  await expect.poll(() => countTabsWithUrl(panel, u1)).toBe(1); // reopened
});

test('results of a list command show in Open tabs, act only on those tabs, and can be cleared', async ({ context, server, panel }) => {
  const urls = ['/react/docs', '/react/hooks', '/news/sports'].map((p) => `${server}${p}`);
  for (const u of urls) await (await context.newPage()).goto(u);
  const tabs = await queryTabs(panel);
  const { id, windowId } = tabs.find((t) => t.url === urls[1]);
  const moved = tabs.find((t) => t.url === urls[2]).id;
  const deliver = (win, matched, query) => panel.evaluate(([k, v]) => chrome.storage.session.set({ [k]: v }), [`tabMatches:${win}`, { tabs: matched, query, at: Date.now() }]);

  // The same hand-off the address-bar command uses.
  await deliver(windowId + 1000, [], 'other window'); // not ours: ignored and left alone
  // The second tab matched while it was on another page, so it no longer counts.
  await deliver(windowId, [{ tabId: id, url: urls[1] }, { tabId: moved, url: `${server}/elsewhere` }], 'list hooks');
  await expect(panel.locator('#tabMatchesText')).toHaveText('Results for “list hooks”');
  await expect(panel.locator('#tabList li')).toHaveCount(1);
  await panel.click('#selectAllTabs');
  await panel.click('#closeTabsBtn');
  await expect.poll(() => countTabsWithUrl(panel, urls[1])).toBe(0);
  expect(await countTabsWithUrl(panel, urls[0])).toBe(1);

  // A command that finds nothing replaces the earlier result and its ticks.
  await deliver(windowId, [{ tabId: moved, url: urls[2] }], 'sports');
  await panel.locator('#tabList input').check();
  await deliver(windowId, [], 'nothing');
  await expect(panel.locator('#status')).toContainText('No open tabs match.');
  await expect(panel.locator('#tabMatchesText')).toHaveText('Results for “nothing”');
  await expect(panel.locator('#tabList li')).toHaveCount(0);
  await panel.click('#closeTabsBtn');
  await expect(panel.locator('#status')).toContainText('No tabs selected.');
  expect(Object.keys(await panel.evaluate(() => chrome.storage.session.get())).filter((k) => k.startsWith('tabMatches'))).toEqual([`tabMatches:${windowId + 1000}`]);

  await panel.click('#showAllTabs');
  await expect(panel.locator('#tabMatches')).toBeHidden();
  await expect(panel.locator('#tabCount')).toContainText('2 of 2');
});

test('when the tab list cannot be refreshed, the error stays and the result is kept for a retry', async ({ panel }) => {
  await panel.evaluate(async () => {
    const real = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (m, cb) => (m.cmd === 'listOpenTabs' ? cb({ ok: false, error: 'worker asleep' }) : real(m, cb));
    const { id } = await chrome.windows.getCurrent();
    await chrome.storage.session.set({ [`tabMatches:${id}`]: { tabs: [{ tabId: 1, url: 'https://a.example/' }], query: 'q', at: 1 } });
  });
  await expect(panel.locator('#status')).toContainText('worker asleep');
  expect(Object.keys(await panel.evaluate(() => chrome.storage.session.get())).some((k) => k.startsWith('tabMatches:'))).toBe(true);
});
