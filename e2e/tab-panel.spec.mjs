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
  const id = (await queryTabs(panel)).find((t) => t.url === urls[1]).id;

  // The same hand-off the address-bar command uses.
  await panel.evaluate((i) => chrome.storage.session.set({ tabMatches: { ids: [i], query: 'list hooks' } }), id);
  await expect(panel.locator('#tabMatchesText')).toHaveText('Results for “list hooks”');
  await expect(panel.locator('#tabList li')).toHaveCount(1);
  await panel.click('#selectAllTabs');
  await panel.click('#closeTabsBtn');
  await expect.poll(() => countTabsWithUrl(panel, urls[1])).toBe(0);
  expect(await countTabsWithUrl(panel, urls[0])).toBe(1);

  await panel.click('#showAllTabs');
  await expect(panel.locator('#tabMatches')).toBeHidden();
  await expect(panel.locator('#tabCount')).toContainText('2 of 2');
});
