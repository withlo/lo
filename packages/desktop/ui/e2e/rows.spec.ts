// A timeline's rows in Chromium itself, where they're laid out: jsdom lays nothing out. Down to the
// narrowest a view is drawn, nothing a row holds runs out of the pane, however long its names; when
// something happened is on its first line; and a thread's line gives up what it says a part at a
// time, its file's name last, cut at its start and never to a letter.

import type { ElectronApplication, Page } from '@playwright/test';

import { buildPage, expect, launch, test, utilities } from './electron.ts';

/** Where the page is built, once in each worker. */
const harness = () => buildPage('rows.tsx', 'Rows', utilities);

let app: ElectronApplication | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function open(): Promise<Page> {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForFunction(() => 'rows' in window);
  return page;
}

/** How wide a pane may be: the narrowest a view is drawn, and up, as `--lo-view-min-w` has it. */
const WIDTHS = [340, 400, 480, 640, 900];

test('nothing in a timeline’s rows runs out of their pane or their card, however narrow it is', async () => {
  const page = await open();
  for (const width of WIDTHS) {
    await page.evaluate((wide) => window.rows.draw(wide), width);
    expect(await page.evaluate(() => window.rows.over()), `${width} px wide`).toEqual([]);
  }
});

test('a row says when on its first line, and under its words where they have little room beside it', async () => {
  const page = await open();
  await page.evaluate((wide) => window.rows.draw(wide), 340);
  const heads = await page.evaluate(() => window.rows.heads());
  // An event's words run to several lines, as many as the system's own font takes, beside its date;
  // the edited comment's date has a line of its own.
  expect(heads.link!.lines).toBeGreaterThan(2);
  expect(heads.link!.when).toBe('first');
  expect(heads.edited!.when).toBe('under');
  // The marker's middle is by the first line's, at any width.
  for (const width of WIDTHS) {
    await page.evaluate((wide) => window.rows.draw(wide), width);
    expect(await page.evaluate(() => window.rows.markerOff()), `${width} px wide`).toBeLessThan(2);
  }
});

test('a thread’s line gives up who replied last, then words for marks, then its lines, cuts its file’s name, and gives up the comment’s words last', async () => {
  const page = await open();
  await page.evaluate(() => window.rows.threads(1, 900));
  const at = (width: number) => page.evaluate((wide) => window.rows.first(wide), width);
  const seen: string[] = [];
  for (let width = 900; width >= 228; width -= 8) {
    const { gaveUp, letters } = await at(width);
    if (seen.at(-1) !== gaveUp) seen.push(gaveUp);
    // Whole ones, so where its name starts is where the "…" of one cut short does.
    expect(Math.abs(letters - Math.round(letters)), `${width} px wide`).toBeLessThan(0.05);
  }
  expect(seen).toEqual([
    '',
    'last',
    'last replies',
    'last replies tags',
    'last replies tags where',
    'last replies tags where cut',
    'last replies tags where cut words',
  ]);
  const line = await at(228);
  // The end of its name shows, in no less room than what's cut short keeps.
  expect(line.name).toBeGreaterThanOrEqual(47.5);
  expect(line.nameEnd).toBeLessThan(1);
  // All it gave up is still heard, and comes back with the room.
  expect(line.says).toBe((await at(900)).says);
  expect((await at(900)).gaveUp).toBe('');
});

test('the lines under one review give up what the one with the least room must, and another’s don’t', async () => {
  const page = await open();
  const drawn = (under: Record<string, string[]>) =>
    page.evaluate((files) => window.rows.reviews(700, files), under);
  const long = 'checkpoint_conversion_test.go';
  const longer = 'checkpoint_conversion_with_legacy_fallback_test.go';
  // Each alone: one has room for all it says, and the others don't.
  expect(await drawn({ a: ['types.go'] })).toEqual(['']);
  const [least] = await drawn({ a: [long] });
  const [most] = await drawn({ a: [longer] });
  expect(least).not.toBe('');
  expect(most).not.toBe(least);
  expect(await drawn({ a: ['types.go', long], b: ['types.go'] })).toEqual([least, least, '']);
  // More of its threads, as they're shown, keep to that, unless one has less room yet.
  expect(await drawn({ a: ['types.go', long, 'validation.go'], b: ['types.go'] })).toEqual([
    least,
    least,
    least,
    '',
  ]);
  expect(await drawn({ a: ['types.go', long, longer] })).toEqual([most, most, most]);
  // Put away again, they take what they gave up with them.
  expect(await drawn({ a: ['types.go', long] })).toEqual([least, least]);
  expect(await drawn({ a: ['types.go'] })).toEqual(['']);
});

test('of hundreds of threads’ lines, the last is fitted before the reader comes to it, the pane never scrolling sideways until then, and one again as it says less', async () => {
  const page = await open();
  await page.evaluate(() => window.rows.threads(300, 900));
  expect(await page.evaluate(() => window.rows.spare(340))).toBe(0);
  // It's far off screen, so it's fitted as there's time.
  await expect
    .poll(() => page.evaluate(() => window.rows.last()))
    .toBe('last replies tags where cut');
  expect(await page.evaluate(() => window.rows.firstSaysLess())).toBe('');
});
