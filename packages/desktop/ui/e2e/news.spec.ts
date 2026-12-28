// Where a timeline's button that says what's new is, in Chromium itself, as jsdom lays nothing out:
// at the pane's foot while the rows' end is under it, at that end otherwise, and beside a box taller
// than the pane. It's never over the box, and nothing moves as it comes.

import type { ElectronApplication, Page } from '@playwright/test';

import { buildPage, expect, launch, test, utilities } from './electron.ts';

/** Where the page is built, once in each worker. */
const harness = () => buildPage('news.tsx', 'News', utilities);

let app: ElectronApplication | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** The pane's height. */
const PANE = 400;

type Drawn = Parameters<typeof window.news.draw>[0];

async function open(): Promise<
  (drawn: Drawn, scroll: number) => ReturnType<typeof window.news.draw>
> {
  app = await launch(await harness());
  const page: Page = await app.firstWindow();
  await page.waitForSelector('#box');
  return (drawn, scroll) =>
    page.evaluate(([what, to]) => window.news.draw(what, to), [drawn, scroll] as const);
}

test('the button is at the pane’s foot while the rows’ end is under it, and at that end otherwise, over no box', async () => {
  const draw = await open();
  const before = await draw({ box: 200 }, 100);
  expect(before.buttons).toBe(0);
  const pinned = await draw({ box: 200, says: '1 new comment' }, 100);
  expect({ rows: pinned.rows, box: pinned.box, height: pinned.height }).toEqual({
    rows: before.rows,
    box: before.box,
    height: before.height,
  });
  expect(pinned.rows.bottom).toBeGreaterThan(PANE);
  expect(pinned.button!.bottom).toBeLessThan(PANE);
  expect(pinned.button!.bottom).toBeGreaterThan(PANE - 24);
  expect(pinned.clear).toBe(true);

  // Scrolled to the end: the rows end above the box, in sight.
  const end = await draw({ box: 200, says: '1 new comment' }, before.height);
  expect(end.rows.bottom).toBeLessThan(PANE);
  expect(end.button!.bottom).toBeLessThanOrEqual(end.rows.bottom);
  expect(end.button!.bottom).toBeGreaterThan(end.rows.bottom - 12);
  expect(end.button!.bottom).toBeLessThan(end.box.top);
  expect(end.clear).toBe(true);
});

test('beside a box taller than the pane, an arrow stays in sight, over none of it', async () => {
  const draw = await open();
  const { height } = await draw({ box: 900 }, 0);
  const { buttons, button, box, rows, clear } = await draw(
    { box: 900, says: '1 new comment', above: true },
    height,
  );
  expect(rows.bottom).toBeLessThan(0);
  expect(buttons).toBe(1);
  expect(button!.top).toBeGreaterThan(0);
  expect(button!.bottom).toBeLessThan(100);
  expect(button!.right).toBeLessThanOrEqual(box.left);
  expect(clear).toBe(true);
});
