import { test, expect, createBookmark, countTabsWithUrl, setStoredSettings } from './fixtures.mjs';

// The "Close bookmarked tabs" quick option: local only, reviewed before anything closes.
test('Close bookmarked tabs proposes only tabs with a bookmark, and applying closes them', async ({ context, server, panel }) => {
  const [saved, other] = ['/react/docs', '/news/sports'].map((p) => `${server}${p}`);
  await (await context.newPage()).goto(saved);
  await (await context.newPage()).goto(other);

  await panel.click('#closeBookmarked');
  await expect(panel.locator('#status')).toContainText('None of your open tabs are bookmarked.');

  await createBookmark(panel, { parentId: '2', title: 'Docs', url: saved });
  await panel.click('#closeBookmarked');
  await expect(panel.locator('#plan .item')).toHaveCount(1);
  await expect(panel.locator('#plan .itemUrl')).toHaveText(saved);
  expect(await countTabsWithUrl(panel, saved)).toBe(1); // nothing closes before review

  await panel.click('#approveAll');
  await expect.poll(() => countTabsWithUrl(panel, saved)).toBe(0);
  expect(await countTabsWithUrl(panel, other)).toBe(1);
  await panel.click('#undoToast button');
  await expect.poll(() => countTabsWithUrl(panel, saved)).toBe(1);
});

test('in auto mode the tabs close at once and the status says so', async ({ context, server, panel }) => {
  const saved = `${server}/react/docs`;
  await (await context.newPage()).goto(saved);
  await createBookmark(panel, { parentId: '2', title: 'Docs', url: saved });
  await setStoredSettings(panel, { automationMode: 'auto' });
  await panel.click('#closeBookmarked');
  await expect(panel.locator('#status')).toContainText('Auto mode handled 1 suggestion.');
  await expect.poll(() => countTabsWithUrl(panel, saved)).toBe(0);
});
