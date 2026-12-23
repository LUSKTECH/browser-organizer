import { test, expect } from './fixtures.mjs';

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
