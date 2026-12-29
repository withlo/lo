// What the find bar says besides the count, in Chromium itself, where it's laid out: jsdom lays
// nothing out. It's never cut: whole, or its short form whole.

import type { ElectronApplication, Page } from '@playwright/test';

import type { Found, Missed } from '../src/find.ts';
import { buildPage, expect, inTheAppsFont, launch, test, utilities } from './electron.ts';

/** Where the page is built, once in each worker. */
const harness = () => buildPage('find.tsx', 'Find', utilities);

let app: ElectronApplication | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** The overview's width in a window 980 px wide with the Files panel, and the least a view has. */
const [IN_980, LEAST] = [680, 340];

/** What two overviews can't search, and the second as its code is still on its way. */
const FEW: Missed = [
  { what: 'step', count: 2 },
  { what: 'figure', count: 1 },
];
const MORE: Missed = [
  { what: 'step', count: 8 },
  { what: 'figure', count: 1 },
];
const COMING: Missed = [{ what: 'code', count: 3 }, { what: 'section', count: 1 }, ...MORE];
/** What a very large diff can't. */
const MANY: Missed = [
  { what: 'large', count: 1_204 },
  { what: 'failed', count: 4 },
];

/** Has the bar say `found` in a view `width` px wide, and says what it draws, and where. */
function drawn(page: Page, width: number, found: Partial<Found>) {
  return page.evaluate(
    async ({ wide, says }) => {
      const view = document.getElementById('view')!;
      view.style.width = `${wide}px`;
      window.say({ count: 374, at: 1, more: 0, looking: false, missed: [], ...says });
      await window.waits.frames(`the bar laid out in a view ${wide} px wide`, 2);
      const bar = view.querySelector('[role="search"]')!;
      const box = bar.getBoundingClientRect();
      const line = bar.querySelector('.whole-or-short > :last-child')!;
      const [short, whole] = [line.firstElementChild!, line.lastElementChild!];
      const { top, bottom } = line.getBoundingClientRect();
      const fits = whole.getBoundingClientRect().top < bottom;
      const words = fits ? whole : short;
      const rect = (selector: string) => bar.querySelector(selector)!.getBoundingClientRect();
      const [field, count] = [rect('input'), bar.querySelector('[role="status"]')!];
      return {
        says: words.textContent,
        // Whole in its line, which nothing else in the bar runs over.
        cut:
          words.scrollWidth > words.clientWidth ||
          words.getBoundingClientRect().right > line.getBoundingClientRect().right + 0.01 ||
          words.getBoundingClientRect().top < top ||
          count.scrollWidth > count.clientWidth ||
          bar.scrollWidth > bar.clientWidth,
        // One of the two is drawn, never both.
        alone: !fits || short.clientWidth === 0,
        field: field.width,
        fieldAt: field.left,
        // Its last row and the room under it are in what the view keeps for it.
        clear: box.bottom - view.getBoundingClientRect().top + 8 <= window.room(wide),
      };
    },
    { wide: width, says: found },
  );
}

test('the find bar says what it can’t look in whole, or in short where there’s no room, never cut', async () => {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForSelector('[role="search"]');
  await inTheAppsFont(page);
  const whole = { cut: false, alone: true, clear: true };
  const none = { count: 0, at: 0 };
  const said = [
    [1000, { missed: MORE, more: 5 }, '8 steps’ code, 1 figure not searched'],
    [IN_980, { missed: FEW }, '2 steps’ code, 1 figure not searched'],
    [IN_980, { missed: MORE, more: 5 }, '9 parts not searched'],
    [IN_980, { ...none, missed: COMING, more: 1_204 }, 'More still to come'],
    [IN_980, { missed: MANY, more: 12_345 }, '1,208 parts not searched'],
    [LEAST, { missed: FEW }, '2 steps’ code, 1 figure not searched'],
    [LEAST, { missed: MORE, more: 5 }, '9 parts not searched'],
    [LEAST, { ...none, missed: COMING, more: 1_204 }, 'More still to come'],
  ] as const;
  for (const [width, found, says] of said) {
    const now = await drawn(page, width, found);
    expect(now, `${width} px: ${says}`).toMatchObject({ ...whole, says });
    expect(now.field, `${width} px: its field`).toBeGreaterThan(100);
  }

  // The count changes, and the field and the words stay as they are.
  const before = await drawn(page, IN_980, { missed: MORE, more: 5 });
  const after = await drawn(page, IN_980, { missed: MORE, more: 5, count: 12_408, at: 9_999 });
  expect(after).toEqual(before);

  // The short form's tooltip says it whole.
  await page.locator('.whole-or-short').hover();
  await expect(page.locator('.tooltip')).toHaveText('8 steps’ code, 1 figure not searched');
});
