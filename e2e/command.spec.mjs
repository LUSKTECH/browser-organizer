import { test, expect, send, createBookmark } from './fixtures.mjs';

// Natural-language commands run through the Claude CLI: tolerant + skippable.
test.describe.configure({ mode: 'serial' });

test('a natural-language command returns an actionable plan via the Claude CLI', async ({ context, server, panel }) => {
  test.skip(process.env.BORG_SKIP_CLI === '1', 'CLI tests disabled via BORG_SKIP_CLI');
  test.setTimeout(150000);

  for (const p of ['/react/docs', '/react/hooks', '/news/politics', '/news/sports']) {
    await (await context.newPage()).goto(`${server}${p}`);
  }

  const res = await send(panel, { cmd: 'command', instruction: 'Group all the React tabs together into one group.' });
  expect(res.ok, `command error: ${res.error}`).toBeTruthy();
  expect(Array.isArray(res.items)).toBeTruthy();
  expect(res.items.length, 'the model should propose at least one action').toBeGreaterThan(0);
  // An explicit grouping instruction should yield a groupTabs action.
  expect(res.items.some((i) => i.action === 'groupTabs')).toBeTruthy();
});

test('a command can list the open tabs that are already bookmarked', async ({ context, server, panel }) => {
  test.skip(process.env.BORG_SKIP_CLI === '1', 'CLI tests disabled via BORG_SKIP_CLI');
  test.setTimeout(150000);

  for (const p of ['/react/docs', '/react/hooks', '/news/politics']) await (await context.newPage()).goto(`${server}${p}`);
  await createBookmark(panel, { parentId: '2', title: 'Saved', url: `${server}/react/hooks` });

  await panel.evaluate(() => { document.querySelector('#commandPanel').open = true; });
  await panel.fill('#commandInput', 'List any open tabs that already have a bookmark');
  await panel.click('#commandForm button');
  await expect(panel.locator('#tabMatches')).toBeVisible({ timeout: 120000 });
  await expect(panel.locator('#tabList li')).toHaveCount(1);
  await expect(panel.locator('#tabList li span').first()).toHaveAttribute('title', /react\/hooks/);
});
