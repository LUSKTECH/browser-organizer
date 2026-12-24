import { test, expect, send, queryTabs } from './fixtures.mjs';

// Layout checks for the Tools section, at the widths a side panel is really used at.
test('every Tools panel shares one look and nothing spills out of its box', async ({ panel }) => {
  await panel.evaluate(() => chrome.runtime.sendMessage({ cmd: 'backupNow' }));
  await panel.evaluate(() => { for (const d of document.querySelectorAll('.tools details')) d.open = true; });
  await expect(panel.locator('#backupList li')).toHaveCount(1);

  const looks = await panel.evaluate(() => [...document.querySelectorAll('.tools > details')].map((d) => {
    const s = window.getComputedStyle(d);
    const t = window.getComputedStyle(d.querySelector('summary'));
    return { id: d.id, look: [s.backgroundColor, s.borderTopWidth, s.borderRadius, t.padding, t.fontWeight, t.display].join(' | ') };
  }));
  expect(looks.map((l) => l.id)).toContain('backupPanel');
  for (const l of looks) expect(l.look, l.id).toBe(looks[0].look);

  for (const width of [320, 400]) {
    await panel.setViewportSize({ width, height: 900 });
    const spills = await panel.evaluate(() => {
      const boxed = [...document.querySelectorAll('.tools > details, .settingsGroup')];
      return boxed.flatMap((box) => {
        const { left, right } = box.getBoundingClientRect();
        return [...box.querySelectorAll('*')].filter((e) => e.getClientRects().length).filter((e) => {
          const r = e.getBoundingClientRect();
          return r.right > right + 0.5 || r.left < left - 0.5;
        }).map((e) => `${box.id || 'settingsGroup'}: ${e.tagName} ${e.getAttribute('name') || e.id || e.textContent.trim().slice(0, 40)}`);
      });
    });
    expect(spills, `at ${width}px`).toEqual([]);
  }

  // "Run setup again" and "Back up now" line up with the content around them.
  const lefts = await panel.evaluate(() => ['#rerunSetup', '.rerun .fieldHint', '.settingsGroup', '#backupNow', '#resetLearning'].map((q) => Math.round(document.querySelector(q).getBoundingClientRect().left)));
  expect(new Set(lefts).size, String(lefts)).toBe(1);

  if (process.env.SHOT) await panel.locator('.tools').screenshot({ path: process.env.SHOT });
});

test('long titles and URLs are cut to the panel, with the full text on hover, in matching rows', async ({ context, server, panel }) => {
  const url = `${server}/${'long-path-segment-'.repeat(20)}`;
  const title = 'A very long page title that keeps going '.repeat(8).trim();
  const page = await context.newPage();
  await page.goto(url);
  await page.evaluate((t) => { document.title = t; }, title);
  await expect.poll(async () => (await queryTabs(panel)).find((t) => t.url === url)?.title).toBe(title);

  const tab = { tabId: 1, title, url };
  const group = (n) => ({ itemId: `g${n}`, action: 'groupTabs', status: 'pending', reason: '', data: { groupName: `${title} ${n}`, color: 'blue', windowId: 1, tabIds: [1, 2], members: [tab, { ...tab, tabId: 2 }] } });
  await send(panel, { cmd: 'updatePlan', items: [
    group(1), group(2),
    { itemId: 'c1', action: 'closeTab', status: 'pending', reason: `Duplicate of "${title}"`, data: tab },
  ] });
  await panel.reload({ waitUntil: 'domcontentloaded' });
  await expect(panel.locator('.groupItem')).toHaveCount(2);
  await panel.evaluate(() => { for (const d of document.querySelectorAll('.groupItem details, #tabsPanel')) d.open = true; });
  await expect(panel.locator('#tabList li')).toHaveCount(1);

  for (const width of [320, 400]) {
    await panel.setViewportSize({ width, height: 900 });
    const spills = await panel.evaluate(() => ['#plan', '#tabsPanel'].flatMap((q) => {
      const box = document.querySelector(q);
      const { right } = box.getBoundingClientRect();
      return [...box.querySelectorAll('*')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > right + 0.5).map((e) => `${q} ${e.tagName}.${e.className}`);
    }));
    expect(spills, `at ${width}px`).toEqual([]);
    expect(await panel.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `page scrolls sideways at ${width}px`).toBe(true);
  }

  const close = panel.locator('.item:not(.groupItem):not(.memberList .item)');
  const member = panel.locator('.memberList .item').first();
  for (const row of [close, member]) {
    await expect(row.locator('.itemAction')).toHaveAttribute('title', title);
    await expect(row.locator('.itemUrl')).toHaveAttribute('title', url);
    await expect(row.locator('.itemFocus')).toHaveText('Go to tab');
  }
  await expect(panel.locator('#tabList li span').first()).toHaveAttribute('title', `${title}\n${url}`);

  const look = (sel) => sel.evaluate((el) => ['.itemAction', '.itemUrl', '.itemIgnore', '.itemFocus'].map((q) => {
    const s = window.getComputedStyle(el.querySelector(q));
    return [s.fontSize, s.fontWeight, s.color, s.fontFamily, s.margin, s.padding].join('|');
  }));
  expect(await look(member)).toEqual(await look(close));

  if (process.env.SHOT_ROWS) await panel.screenshot({ path: process.env.SHOT_ROWS, fullPage: true });
});
