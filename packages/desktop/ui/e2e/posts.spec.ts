// A post's text in Chromium itself, where it's laid out: jsdom lays nothing out.

import type { ElectronApplication, Page } from '@playwright/test';

import { buildPage, expect, launch, test, utilities } from './electron.ts';

/** Where the page is built, once in each worker. */
const harness = () => buildPage('posts.tsx', 'Posts', utilities);

let app: ElectronApplication | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function open(): Promise<Page> {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForSelector('#post hr');
  return page;
}

/** Where what a post holds is, from its left edge and its top, with the post `width` wide. */
const laidOut = (page: Page, width: number) =>
  page.evaluate(async (wide) => {
    const post = document.getElementById('post')!;
    post.style.width = `${wide}px`;
    await window.waits.frames(`the post laid out ${wide} px wide`, 2);
    const from = post.getBoundingClientRect();
    const boxes = (selector: string) =>
      [...post.querySelectorAll(selector)].map((element) => {
        const { x, y, width: across, height } = element.getBoundingClientRect();
        return {
          x: Math.round(x - from.x),
          y: Math.round(y - from.y),
          width: Math.round(across),
          height: Math.round(height),
        };
      });
    const [task] = post.querySelectorAll('li:has(> [role="img"])');
    const words = document.createRange();
    words.selectNodeContents(task!.lastChild!);
    return {
      past: post.scrollWidth - post.clientWidth,
      bullets: [...post.querySelectorAll('ul')].map((list) => getComputedStyle(list).listStyleType),
      marks: boxes('[role="img"]'),
      lines: [...words.getClientRects()].map(({ x, y }) => ({
        x: Math.round(x - from.x),
        y: Math.round(y - from.y),
      })),
      tables: boxes('table'),
      scrolls: [...post.querySelectorAll('div:has(> table)')].map(
        (box) => box.scrollWidth > box.clientWidth,
      ),
      heading: getComputedStyle(post.querySelector('th')!).textTransform,
      rule: boxes('hr')[0],
      alerts: boxes('[role="note"]'),
      titles: boxes('summary'),
      chevrons: boxes('summary > svg'),
      held: boxes('details[open] p')[0],
      directions: [...post.querySelectorAll('p[dir]')].map(
        (paragraph) => getComputedStyle(paragraph).direction,
      ),
    };
  }, width);

test('a post’s lists, tasks, tables, alerts and folds are laid out as github.com has them', async () => {
  const post = await laidOut(await open(), 800);
  // By its level in the post, though the post is in a list itself.
  expect(post.bullets.slice(0, 3)).toEqual(['disc', 'circle', 'square']);
  // A task's words start after its box on every line, and its box is by the first.
  expect(post.lines.map(({ x }) => x)).toEqual([22, 22]);
  expect(post.marks[0]).toMatchObject({ x: 2, width: 14, height: 14 });
  expect(post.marks[0]!.y).toBeLessThan(post.lines[1]!.y);
  // As wide as its words, which are as they're written.
  expect(post.tables[0]!.x).toBe(0);
  expect(post.tables[0]!.width).toBeLessThan(200);
  expect(post.heading).toBe('none');
  // From the text's edge: a rule, alerts as wide as each other, and folds, a line each.
  expect(post.rule!.x).toBe(0);
  expect(post.alerts.map(({ x, width }) => [x, width])).toEqual([
    [0, 800],
    [0, 800],
  ]);
  expect([...post.chevrons, post.held!].map(({ x }) => x)).toEqual([0, 0, 0]);
  expect(post.titles.map(({ height }) => height)).toEqual([28, 28]);
  expect(post.titles[1]!.y - post.titles[0]!.y).toBe(28);
  // Hebrew reads from the right.
  expect([post.directions[0], post.directions.at(-1)]).toEqual(['ltr', 'rtl']);
});

test('a word longer than a post is wide breaks in its text, and scrolls in a table of its own', async () => {
  const post = await laidOut(await open(), 320);
  expect(post.past).toBe(0);
  expect(post.scrolls).toEqual([false, true]);
});

test('code is as large in color as before its color comes, and so is a diff', async () => {
  const page = await open();
  const blocks = await page.evaluate(() =>
    [...document.querySelectorAll('#code pre')].map((block) => ({
      height: block.getBoundingClientRect().height,
      isColored: block.querySelector('code > span') !== null,
    })),
  );
  expect(blocks.map(({ isColored }) => isColored)).toEqual([false, true, false, true]);
  const [plain, colored, lines, diff] = blocks.map(({ height }) => Math.round(height));
  expect([colored, diff]).toEqual([plain, lines]);
});

test('a suggested change has a line of code’s height for each of its lines, an empty one too', async () => {
  const page = await open();
  const cells = await page.evaluate(() =>
    [...document.querySelectorAll('#change :is(del, ins) > span')].map(
      (cell) => cell.getBoundingClientRect().height,
    ),
  );
  // Each side's signs, then its lines.
  expect(cells.map(Math.round)).toEqual([40, 40, 60, 60]);
});
