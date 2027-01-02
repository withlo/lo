// The code view in Chromium itself, where lines and threads take the room they're drawn in: what's
// held on screen for the reader's next input comes with it, and what they read stays where it is,
// side by side and inline: the cursor's line as `j` moves it, the comment box they type in, and the
// thread they click. A change the view takes on its own as the view narrows, lines wrapping anew,
// leaves the line at the top of the screen where it is, and the reader's own scroll as it narrows,
// by key, wheel or jump, goes where it says. A view drawn anew is where the last one was before
// anything is done in it, however soon that is. A peek opens under its line and closes, leaving the
// line where it is, the sides level, unless it would end below the foot of the screen: then the
// least scroll shows it whole. A word is found where it's drawn, and under the pointer. Beside
// lines, threads, their popover and a comment box in it lay out no row other than the same diff
// does without them. A jump lands where what it goes to can be read, a fold opens with the code at
// that end where it was, and `j` and `k` cross one as the one row it is. A line starts on its first
// row, however long its first word.

import { readFileSync } from 'node:fs';

import type { ElectronApplication, Page } from '@playwright/test';

import { buildCss, declarations } from '../scripts/stylesheet.ts';
import type { DiffLayout, ThreadsMode } from '../src/code/index.ts';
import { buildPage, expect, launch, test, utilities } from './electron.ts';

/** How tall the file's header pinned over the top of the diff is, as `--lo-file-header-h` has it. */
const PINNED = 38;

const STYLE = [
  readFileSync(new URL('../src/code/view.css', import.meta.url), 'utf8'),
  // The tokens the page's own measures need: the room a box brought on screen keeps under it, the
  // height of the file's header pinned over the top, the narrowest a side is drawn, and how wide an
  // edge's grip is. And that header is over the threads' popover, which is over the code.
  `:root { --lo-sp-8: 8px; --lo-file-header-h: ${PINNED}px; --lo-side-min-w: 240px; --lo-splitter-w: 8px; --lo-z-sticky: 10; }`,
  '.lo-diffpin { z-index: var(--lo-z-sticky); }',
  // Boxes are as tall as the window's styles have them, the room a jump makes under the last file in it.
  '* { box-sizing: border-box; }',
  'body { margin: 0; } #root { width: 1000px; height: 600px; } .card { background: #ddd; }',
].join('\n');

/** The rules of the code itself, for what depends on them. */
const CODE_STYLE = readFileSync(
  new URL('../../../../design/css/code.css', import.meta.url),
  'utf8',
);

/** The page's styles, with how a threads' popover scrolls, as the app's own stylesheet has it. */
const styles = async () =>
  `${STYLE}\n.thread-pop { ${declarations(await buildCss(['thread-pop']), 'thread-pop')} }`;

/** Where the page is built, once in each worker. */
const harness = () => buildPage('code.ts', 'Code', styles);

let app: ElectronApplication | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

/**
 * The page, its view in `layout`, new line 20 at the top of the screen or `below` pixels below it,
 * and the first `wrapped` lines long enough to wrap; with `height`, in a box that tall.
 */
async function open(
  layout: DiffLayout,
  {
    wrapped = 0,
    below = 0,
    height,
    added = 0,
  }: { wrapped?: number; below?: number; height?: number; added?: number } = {},
): Promise<Page> {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForFunction(() => 'harness' in window);
  await page.evaluate(
    ({ shown, lines, under, tall, more }) => {
      if (tall !== undefined) window.harness.setHeight(tall);
      window.harness.open(shown, lines, more);
      window.harness.scrollTo(20, under);
    },
    { shown: layout, lines: wrapped, under: below, tall: height, more: added },
  );
  await frames(page);
  return page;
}

/**
 * The page with three files side by side, as `harness.openFiles` draws them, in a box `height`
 * tall; with `addedLast`, a fourth after them, added whole.
 */
async function openFiles(height?: number, addedLast = false): Promise<Page> {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForFunction(() => 'harness' in window);
  await page.evaluate(
    ({ tall, last }) => {
      if (tall !== undefined) window.harness.setHeight(tall);
      window.harness.openFiles(last);
    },
    { tall: height, last: addedLast },
  );
  await frames(page);
  return page;
}

/** The page, the file's new version whole, line 20 at the top; with `height`, in a box that tall. */
async function openWhole(height?: number): Promise<Page> {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForFunction(() => 'harness' in window);
  await page.evaluate((tall) => {
    if (tall !== undefined) window.harness.setHeight(tall);
    window.harness.openFile(20);
  }, height);
  await frames(page);
  return page;
}

/**
 * The page, its view in `layout`, with the lines above new line 20 long enough to wrap, the last
 * rows of line 19 across the top of the screen and line 20 below them, and the reader's cursor on
 * line 25, on screen, so the jump that put them there is over. As the view narrows, the lines
 * above the screen wrap onto more rows, line 19 among them, which moves the lines on screen down
 * until the view puts them back.
 */
async function wrapping(layout: DiffLayout, below = 30): Promise<Page> {
  const page = await open(layout, { wrapped: 19, below });
  await page.evaluate(() => window.harness.cursor(25));
  await frames(page);
  return page;
}

/** The view narrows to 640 px, and a frame starts before the view has taken it. */
function narrowed(page: Page): Promise<void> {
  return page.evaluate(() => {
    window.harness.narrow(640);
    return window.waits.frames('a frame to start with the view narrowed to 640 px');
  });
}

/** Where unchanged line `line` starts, down from the top of the screen. */
function lineTop(page: Page, line: number): Promise<number | undefined> {
  return page.evaluate((at) => window.harness.lineTop(at), line);
}

/** The layout `layout` isn't. */
function other(layout: DiffLayout): DiffLayout {
  return layout === 'split' ? 'inline' : 'split';
}

/** Changes the layout from `from` and back, `times` times in all, and says where `line` is after each. */
async function relaid(page: Page, from: DiffLayout, line: number, times: number) {
  const tops: (number | undefined)[] = [];
  let layout = from;
  for (let time = 0; time < times; time++) {
    layout = other(layout);
    await page.evaluate((shown) => window.harness.layoutOnKey(shown), layout);
    await frames(page);
    tops.push(await lineTop(page, line));
  }
  return tops;
}

/** Waits for a few frames, which lay out and measure what changed, and line it up. */
function frames(page: Page): Promise<void> {
  return page.evaluate(() =>
    window.waits.frames('the view to lay out what changed, and line it up', 3),
  );
}

/** An unchanged line, and where it starts, down from the top of the screen. */
interface Shown {
  line: number;
  top: number;
}

/** The unchanged lines all on screen, top to bottom. */
function onScreen(page: Page): Promise<Shown[]> {
  return page.evaluate(() => window.harness.onScreen());
}

/** Waits until the threads drawn are `ids`, in order, none held. */
async function drawn(page: Page, ids: string[]): Promise<void> {
  const shown = () =>
    page.evaluate(() => ({
      ids: [...document.querySelectorAll<HTMLElement>('[data-thread-id]')].map(
        (each) => each.dataset.threadId,
      ),
      held: document.querySelectorAll('.is-held').length,
    }));
  await expect.poll(shown, { timeout: 20_000 }).toEqual({ ids, held: 0 });
}

/** The lines of `after` are those of `before`, each within a pixel of where it was. */
function same(after: Shown[], before: Shown[]): void {
  expect(after.map((each) => each.line)).toEqual(before.map((each) => each.line));
  near(
    after.map((each) => each.top),
    before.map((each) => each.top),
  );
}

/** The same lines are all on screen as `before` were, each within a pixel of where it was. */
async function still(page: Page, before: Shown[]): Promise<void> {
  same(await onScreen(page), before);
}

/**
 * A search goes to a line far down, and a letter more finds nothing: the next frame painted shows the
 * screen as it was, and the cursor is on `line`.
 */
async function comesBack(page: Page, line: number): Promise<void> {
  const before = await onScreen(page);
  expect(await page.evaluate(() => window.harness.find('line 256'))).toBe(1);
  await frames(page);
  expect(await lineTop(page, 256)).toBeGreaterThan(0);
  const next = await page.evaluate(async () => {
    const count = window.harness.find('line 256x');
    await window.waits.frames('the frame after the letter');
    // Once it's painted: until then, more of it can still be laid out.
    await new Promise((painted) => {
      setTimeout(painted);
    });
    return { count, shown: window.harness.onScreen() };
  });
  expect(next.count).toBe(0);
  same(next.shown, before);
  await frames(page);
  await still(page, before);
  expect(await page.evaluate(() => window.harness.cursorLine())).toBe(line);
}

/** What the event of a press of `key` says, as the page's own events of input do. */
function press(key: string): { key: string; bubbles: boolean; cancelable: boolean } {
  return { key, bubbles: true, cancelable: true };
}

/** Each of `after` is within a pixel of the same of `before`. */
function near(after: (number | undefined)[], before: (number | undefined)[]): void {
  expect(after).toHaveLength(before.length);
  after.forEach((each, index) => expect(Math.abs(each! - before[index]!)).toBeLessThan(1));
}

/** The lines on screen, by what they say, and how far down it each starts. */
function seenIn(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => window.harness.linesSeen());
}

/** How tall the screen is: the scrolling box, short of a scrollbar across its foot. */
function screenHeight(page: Page): Promise<number> {
  return page.evaluate(() => document.querySelector('.lo-diffview, .lo-fileview')!.clientHeight);
}

/** How far down the screen the peek ends. */
function peekEnd(page: Page): Promise<number> {
  return page.evaluate(() => {
    const screen = document.querySelector('.lo-diffview, .lo-fileview')!.getBoundingClientRect();
    return document.querySelector('.lo-diffpeek')!.getBoundingClientRect().bottom - screen.top;
  });
}

/** How tall a row is: from unchanged line 38's top to line 39's, as lines 20 on show. */
async function rowHeight(page: Page): Promise<number> {
  return (await lineTop(page, 39))! - (await lineTop(page, 38))!;
}

/**
 * Where the reveal cases put line 40: partly below the foot of the screen, its top half a row above
 * it, so the peek under it would end below the foot. `peek.test.ts` works out where the line goes
 * from other places too, the last line wholly on screen and one two rows above the foot.
 */
const FOOT_ROWS = 0.5;

for (const layout of ['split', 'inline'] as const) {
  test.describe(layout === 'split' ? 'Side by side' : 'Inline', () => {
    test('a peek opens and closes under its line, by a thread and a comment box, leaving its line and the lines above where they are, the sides level', async () => {
      const page = await open(layout);
      const lines = await onScreen(page);
      const line = lines[5]!.line;
      await page.evaluate(
        (at) => window.harness.threads([{ id: 'above', line: at, height: 60 }], true),
        lines[3]!.line,
      );
      await page.evaluate((at) => window.harness.compose(at), lines[8]!.line);
      await frames(page);
      const above = lines.slice(0, 6).map((each) => each.line);
      const tops = () =>
        page.evaluate((each) => each.map((at) => window.harness.lineTop(at)), above);
      const box = () => page.evaluate(() => window.harness.top('.lo-diffcomposer'));
      const level = () => page.evaluate(() => window.harness.misalignment());
      const before = { tops: await tops(), box: await box() };

      expect(await page.evaluate((at) => window.harness.peek(at), line)).toBe(true);
      await frames(page);
      near(await tops(), before.tops);
      const peek = page.locator('.lo-diffpeek');
      const under = await page.evaluate(() => window.harness.top('.lo-diffpeek'));
      expect(under!).toBeGreaterThan((await lineTop(page, line))!);
      expect((await box())! - before.box!).toBeGreaterThan(200);
      expect(await level()).toBeLessThan(1);
      // What its frame draws in its list, later, scrolls there: the code alone sets its height.
      const list = page.locator('.lo-diffpeek__list');
      expect(await list.evaluate((each) => each.scrollHeight > each.clientHeight)).toBe(true);
      const height = await peek.evaluate((each) => each.getBoundingClientRect().height);
      const opened = [...(await tops()), under, await box()];
      await page.evaluate(() => window.waits.frames('ten frames more, in which nothing moves', 10));
      near(
        [
          ...(await tops()),
          await page.evaluate(() => window.harness.top('.lo-diffpeek')),
          await box(),
        ],
        opened,
      );
      expect(await peek.evaluate((each) => each.getBoundingClientRect().height)).toBe(height);

      expect(await page.evaluate((at) => window.harness.unpeek(at), line)).toBe(true);
      await frames(page);
      await expect(peek).toHaveCount(0);
      near([...(await tops()), await box()], [...before.tops, before.box]);
      expect(await level()).toBeLessThan(1);
    });

    for (const where of ['above', 'below'] as const) {
      test(`a peek opened and closed under a line ${where} the screen, focus in it, leaves the screen where it is`, async () => {
        const page = await open(layout);
        const lines = await onScreen(page);
        // Drawn, though off screen: line 20 is at the top.
        const line = where === 'above' ? 14 : lines.at(-1)!.line + 6;
        await page.evaluate((at) => window.harness.cursor(at), lines[5]!.line);
        await frames(page);
        const before = await onScreen(page);

        expect(await page.evaluate((at) => window.harness.peek(at), line)).toBe(true);
        await frames(page);
        expect(await page.evaluate(() => window.harness.focused())).toBe('peek');
        await still(page, before);
        expect(await page.evaluate((at) => window.harness.unpeek(at), line)).toBe(true);
        await frames(page);
        await still(page, before);
      });
    }

    test('a thread above the screen, closed as the view before had it, moves nothing on it, nor as it grows', async () => {
      const page = await open(layout);
      const { before, next } = await page.evaluate(async () => {
        window.harness.threads([{ id: 't1', line: 36, height: 200 }], true);
        window.harness.cursor(40);
        window.harness.scrollTo(40, -8);
        const were = window.harness.onScreen();
        window.harness.goOnClosed('t1');
        await window.waits.frames('the frame after the thread closed');
        // Once it's painted: until then, more of it can still be laid out.
        await new Promise((painted) => {
          setTimeout(painted);
        });
        return { before: were, next: window.harness.onScreen() };
      });
      same(next, before);
      // Nor does what it shows, which the reader didn't ask for.
      await page.evaluate(() => window.harness.grow('t1', 90));
      await frames(page);
      await still(page, before);
    });

    test('words selected in a thread under its line are in hand as the threads change, which has each editor take the page’s selection', async () => {
      const page = await open(layout);
      const thread = { id: 't1', line: 24, height: 60 };
      await page.evaluate((one) => window.harness.threads([one], true), thread);
      await frames(page);
      const { x, y } = (await page.locator('.card').boundingBox())!;
      await page.mouse.move(x + 1, y + 10);
      await page.mouse.down();
      await page.mouse.move(x + 80, y + 10, { steps: 4 });
      await page.mouse.up();
      const words = await page.evaluate(() => window.harness.words());
      expect(words).toBeDefined();
      const then = await page.evaluate((one) => {
        window.harness.threads([one, { id: 't2', line: 30, height: 60 }], true);
        return window.harness.words();
      }, thread);
      expect(then).toBe(words);
      await frames(page);
      expect(await page.evaluate(() => getSelection()?.toString())).toBe('t1');
    });

    test('a peek scrolled off the screen comes back on it, with focus, as it’s gone back to', async () => {
      const page = await open(layout);
      expect(await page.evaluate(() => window.harness.peek(24))).toBe(true);
      await frames(page);
      await page.evaluate(() => {
        window.harness.cursor(24);
        window.harness.scrollTo(250);
      });
      await frames(page);
      expect(await page.evaluate(() => window.harness.focused())).not.toBe('peek');
      await page.evaluate(() => window.harness.backTo('peek'));
      await frames(page);
      expect(await page.evaluate(() => window.harness.focused())).toBe('peek');
      const height = await screenHeight(page);
      expect(await page.evaluate(() => window.harness.top('.lo-diffpeek'))).toBeGreaterThan(0);
      expect(await peekEnd(page)).toBeLessThanOrEqual(height);
    });

    test('a search that finds nothing has the screen as it was before it, whose first letters were far down', async () => {
      const page = await open(layout);
      // Partway down a line, the cursor scrolled off the top.
      await page.evaluate(() => {
        window.harness.cursor(20);
        window.harness.scrollTo(60, -8);
      });
      await frames(page);
      await comesBack(page, 20);
    });

    // Line 20, 18 px tall, partly above the top, 10 px or 2 px of it on screen, or at the top
    // where a jump left it, the cursor on it: the peek under it ends on screen.
    for (const { name, line, below } of [
      { name: 'partly above the top of the screen', line: 20, below: -8 },
      { name: 'all but 2 px above the top of the screen', line: 20, below: -16 },
      { name: 'at the top of the screen, where a jump put it', line: 20, below: 0 },
    ]) {
      test(`a peek under a line ${name} opens under it and closes, the line staying where it is`, async () => {
        const page = await open(layout);
        await page.evaluate(
          (at) => {
            window.harness.cursor(at.line);
            window.harness.scrollTo(at.line, at.below);
          },
          { line, below },
        );
        await frames(page);
        const before = await lineTop(page, line);

        expect(await page.evaluate((at) => window.harness.peek(at), line)).toBe(true);
        await frames(page);
        expect(await page.evaluate(() => window.harness.focused())).toBe('peek');
        near([await lineTop(page, line)], [before]);
        const peek = await page.evaluate(() => window.harness.top('.lo-diffpeek'));
        expect(peek!).toBeGreaterThan(before!);
        expect(await page.evaluate((at) => window.harness.unpeek(at), line)).toBe(true);
        await frames(page);
        near([await lineTop(page, line)], [before]);
      });
    }

    test('a peek under a line partly below the foot of the screen comes on screen whole by the least scroll, and stays there', async () => {
      const page = await open(layout);
      const height = await screenHeight(page);
      const below = height - FOOT_ROWS * (await rowHeight(page));
      await page.evaluate((at) => {
        window.harness.cursor(40);
        window.harness.scrollTo(40, at);
      }, below);
      await frames(page);
      const before = (await lineTop(page, 40))!;
      expect(Math.abs(before - below)).toBeLessThan(1);

      expect(await page.evaluate(() => window.harness.peek(40))).toBe(true);
      await frames(page);
      expect(await page.evaluate(() => window.harness.focused())).toBe('peek');
      // It ends at the foot: the line went up as far as the peek ran past it, and no further.
      expect(Math.abs((await peekEnd(page)) - height)).toBeLessThan(1);
      const top = (await lineTop(page, 40))!;
      expect(top).toBeGreaterThan(0);
      expect(top).toBeLessThan(before);
      expect(await page.evaluate(() => window.harness.misalignment())).toBeLessThan(1);
      // Nothing moves in the frames after the one that brought it on screen.
      const shown = await onScreen(page);
      await page.evaluate(() => window.waits.frames('ten frames more, in which nothing moves', 10));
      await still(page, shown);
      near([await peekEnd(page)], [height]);
      // Closing it scrolls nothing back.
      expect(await page.evaluate(() => window.harness.unpeek(40))).toBe(true);
      await frames(page);
      near([await lineTop(page, 40)], [top]);
    });

    test('a peek under the last line on screen, opened before its code comes, moves nothing as it comes, the wheel’s scroll kept', async () => {
      const page = await open(layout);
      const height = await screenHeight(page);
      const below = height - (await rowHeight(page));
      await page.evaluate((at) => {
        window.harness.cursor(40);
        window.harness.scrollTo(40, at);
      }, below);
      await frames(page);

      expect(await page.evaluate(() => window.harness.peekWaiting(40))).toBe(true);
      await frames(page);
      // On screen whole, as tall as its code can be.
      expect(Math.abs((await peekEnd(page)) - height)).toBeLessThan(1);
      // The reader wheels while the code loads.
      await page.mouse.move(300, 100);
      await page.mouse.wheel(0, -40);
      await frames(page);
      const before = await onScreen(page);
      const end = await peekEnd(page);

      // Its code comes, 12 lines: shorter than the peek, which keeps its height.
      expect(await page.evaluate(() => window.harness.peek(40, 12))).toBe(true);
      await page.evaluate(() => window.waits.frames('ten frames more, in which nothing moves', 10));
      await still(page, before);
      near([await peekEnd(page)], [end]);
    });

    test('a peek taller than the room under its line puts the line at the top, under the file’s pinned header', async () => {
      const page = await open(layout, { height: 300 });
      const below = 300 - (await rowHeight(page));
      await page.evaluate((at) => {
        window.harness.cursor(40);
        window.harness.scrollTo(40, at);
      }, below);
      await frames(page);

      expect(await page.evaluate(() => window.harness.peek(40, 15))).toBe(true);
      await frames(page);
      // At the top, under the header pinned there, within the pixel the scroll rounds to.
      expect(Math.abs((await lineTop(page, 40))! - PINNED)).toBeLessThan(1);
      expect(await peekEnd(page)).toBeGreaterThan(300);
      const shown = await onScreen(page);
      await page.evaluate(() => window.waits.frames('ten frames more, in which nothing moves', 10));
      await still(page, shown);
    });

    test('a peek opened and shown again in one go, under a line partly above the top, opens under it, the line staying where it is', async () => {
      const page = await open(layout);
      await page.evaluate(() => {
        window.harness.cursor(20);
        window.harness.scrollTo(20, -8);
      });
      await frames(page);
      const before = await lineTop(page, 20);

      await page.evaluate(() => {
        window.harness.peek(20);
        window.harness.peek(20, 14);
      });
      await frames(page);
      near([await lineTop(page, 20)], [before]);
      expect((await page.evaluate(() => window.harness.top('.lo-diffpeek')))!).toBeGreaterThan(
        before!,
      );
    });

    test('keys in a peek scroll its code, and never the diff under it', async () => {
      const page = await open(layout);
      const line = (await onScreen(page))[5]!.line;
      await page.evaluate((at) => {
        window.harness.cursor(at);
        window.harness.peek(at, 60);
      }, line);
      await frames(page);
      expect(await page.evaluate(() => window.harness.focused())).toBe('peek');
      const before = await onScreen(page);
      const scrolled = () => page.evaluate(() => window.harness.peekScroll()!);
      for (const key of ['ArrowDown', 'PageDown', 'Space', 'End']) {
        const was = await scrolled();
        await page.keyboard.press(key);
        await frames(page);
        expect(await scrolled()).toBeGreaterThan(was);
      }
      for (const key of ['ArrowUp', 'PageUp', 'Shift+Space', 'Home']) {
        const was = await scrolled();
        await page.keyboard.press(key);
        await frames(page);
        expect(await scrolled()).toBeLessThan(was);
      }
      await still(page, before);
    });

    test('a peek drawn again, as a thread comes under its line, keeps its code where the reader scrolled it', async () => {
      const page = await open(layout);
      const line = (await onScreen(page))[5]!.line;
      await page.evaluate((at) => {
        window.harness.cursor(at);
        window.harness.peek(at, 60);
      }, line);
      await frames(page);
      await page.keyboard.press('PageDown');
      await frames(page);
      const scrolled = await page.evaluate(() => window.harness.peekScroll());
      expect(scrolled).toBeGreaterThan(0);

      await page.evaluate(
        (at) => window.harness.threads([{ id: 'here', line: at, height: 60 }], true),
        line,
      );
      await frames(page);
      await expect(page.locator('[data-thread-id="here"]')).toHaveCount(1);
      expect(await page.evaluate(() => window.harness.peekScroll())).toBe(scrolled);
    });

    test(`focus in a peek off the cursor's line stays there as the layout changes, the peek's line where it is`, async () => {
      const page = await open(layout);
      const lines = await onScreen(page);
      await page.evaluate(
        (at) => {
          window.harness.cursor(at.cursor);
          window.harness.peek(at.peek);
        },
        { cursor: lines[2]!.line, peek: lines[12]!.line },
      );
      await frames(page);
      expect(await page.evaluate(() => window.harness.focused())).toBe('peek');

      const top = await lineTop(page, lines[12]!.line);
      for (const from of [layout, other(layout)]) {
        near(await relaid(page, from, lines[12]!.line, 1), [top]);
        expect(await page.evaluate(() => window.harness.focused())).toBe('peek');
      }
    });

    test('a word’s anchor is where it’s drawn, and the pointer resting on it says where it is, and leaving it says so', async () => {
      const page = await open(layout);
      const line = (await onScreen(page))[4]!.line;
      const word = (await page.evaluate((at) => window.harness.wordBox(at), line))!;
      const anchor = await page.evaluate((at) => window.harness.anchor(at, 2), line);
      near(
        [anchor?.left, anchor?.top, anchor?.right, anchor?.bottom],
        [word.left, word.top, word.right, word.bottom],
      );
      // Off screen, a word has none.
      expect(await page.evaluate(() => window.harness.anchor(250, 0))).toBeUndefined();

      const middle = (word.top + word.bottom) / 2;
      await page.mouse.move((word.left + word.right) / 2, middle);
      const rests = () => page.evaluate(() => window.harness.rests());
      const rested = expect.objectContaining({ file: 'a', line, column: 0 });
      await expect.poll(rests).toEqual([rested]);
      // Past the end of its line, on no word.
      await page.mouse.move(word.right + 200, middle);
      await expect.poll(rests).toEqual([rested, undefined]);
    });

    test('`j` lets threads waiting and held above the cursor come, and the line it goes to stays where it is, near the foot', async () => {
      const page = await open(layout);
      const first = await onScreen(page);
      const held = first[1]!.line;
      const late = first[3]!.line;
      await page.evaluate(
        (line) => window.harness.threads([{ id: 'held', line, height: 60 }], true),
        held,
      );
      await frames(page);
      // The last line with an unchanged line after it, which `j` goes to, and room enough under it
      // for a jump there to move nothing.
      const lines = (await onScreen(page)).slice(0, -3);
      const cursor = lines.findLast(({ line }) => lines.some((next) => next.line === line + 1))!;
      await page.evaluate((line) => window.harness.cursor(line), cursor.line);
      await frames(page);
      // Grown with no input, as when an image in it loads, it's held as it was drawn.
      await page.evaluate(() => window.harness.grow('held', 140));
      await expect(page.locator('[data-thread-id="held"]')).toHaveClass(/is-held/);
      await page.evaluate(
        (at) =>
          window.harness.threads([
            { id: 'held', line: at.held, height: 140 },
            { id: 'late', line: at.late, height: 120 },
          ]),
        { held, late },
      );
      await frames(page);
      await expect(page.locator('[data-thread-id="late"]')).toHaveCount(0);
      const before = await page.evaluate((line) => window.harness.lineTop(line), cursor.line + 1);

      await page.keyboard.press('j');
      await drawn(page, ['held', 'late']);
      await frames(page);
      const after = await page.evaluate((line) => window.harness.lineTop(line), cursor.line + 1);
      expect(Math.abs(after! - before!)).toBeLessThan(1);
    });

    test('typing in a comment box lets a thread waiting above it come, and the box stays where it is', async () => {
      const page = await open(layout);
      const lines = await onScreen(page);
      const late = lines[2]!.line;
      await page.evaluate((line) => window.harness.compose(line), lines[10]!.line);
      await frames(page);
      await page.evaluate(
        (line) => window.harness.threads([{ id: 'late', line, height: 120 }]),
        late,
      );
      await frames(page);
      await expect(page.locator('[data-thread-id="late"]')).toHaveCount(0);
      const before = await page.evaluate(() => window.harness.top('.lo-diffcomposer'));

      await page.keyboard.type('x');
      await drawn(page, ['late']);
      await frames(page);
      const after = await page.evaluate(() => window.harness.top('.lo-diffcomposer'));
      expect(Math.abs(after! - before!)).toBeLessThan(1);
    });

    test('a thread that goes from above the screen leaves a comment box being written in where it is, with no line on screen above it', async () => {
      const page = await open(layout);
      const lines = await onScreen(page);
      const above = lines[2]!.line;
      const under = lines[10]!.line;
      const height = await page.evaluate(() => window.innerHeight);
      const tall = { id: 'tall', line: under, height };
      await page.evaluate(
        (at) =>
          window.harness.threads([{ id: 'going', line: at.above, height: 120 }, at.tall], true),
        { above, tall },
      );
      await drawn(page, ['going', 'tall']);
      await page.evaluate((line) => window.harness.compose(line), under);
      await frames(page);
      const before = await page.evaluate(() => window.harness.top('.lo-diffcomposer'));
      expect(before).toBeGreaterThan(0);
      expect(before).toBeLessThan(height);

      await page.evaluate((thread) => window.harness.threads([thread]), tall);
      await frames(page);
      const after = await page.evaluate(() => window.harness.top('.lo-diffcomposer'));
      expect(Math.abs(after! - before!)).toBeLessThan(1);
    });

    test('a click on a thread lets a thread waiting above it come, and the one clicked stays under the pointer', async () => {
      const page = await open(layout);
      const lines = await onScreen(page);
      const late = lines[2]!.line;
      const clicked = lines[10]!.line;
      await page.evaluate(
        (line) => window.harness.threads([{ id: 'clicked', line, height: 80 }], true),
        clicked,
      );
      await frames(page);
      await page.evaluate(
        (at) =>
          window.harness.threads([
            { id: 'late', line: at.late, height: 120 },
            { id: 'clicked', line: at.clicked, height: 80 },
          ]),
        { clicked, late },
      );
      await frames(page);
      await expect(page.locator('[data-thread-id="late"]')).toHaveCount(0);
      const before = await page.evaluate(() => window.harness.top('[data-thread-id="clicked"]'));

      await page.click('[data-thread-id="clicked"] .card');
      await drawn(page, ['late', 'clicked']);
      await frames(page);
      const after = await page.evaluate(() => window.harness.top('[data-thread-id="clicked"]'));
      expect(Math.abs(after! - before!)).toBeLessThan(1);
    });

    // A peek or comment box under line 19, wrapped, whose last rows are across the top, then the
    // view's width changing, wider, or narrower and then wider: the first line on screen stays
    // where it is, as with neither, at each width.
    for (const opened of ['peek', 'comment box'] as const) {
      for (const widths of [[1300], [640, 1000]]) {
        test(`a ${opened} under a wrapped line partly above the top, then the view ${widths.join(' px, then ')} px wide, leaves the first line on screen where it is`, async () => {
          const page = await wrapping(layout);
          await page.evaluate((kind) => {
            if (kind === 'peek') window.harness.peek(19);
            else window.harness.compose(19);
          }, opened);
          await frames(page);
          const before = await lineTop(page, 20);
          expect(before).toBeGreaterThan(0);

          for (const width of widths) {
            await page.evaluate((to) => window.harness.narrow(to), width);
            await frames(page);
            near([await lineTop(page, 20)], [before]);
          }
        });
      }

      test(`a ${opened} under a wrapped line partly above the top, the view narrowing the frame after, leaves the first line on screen where it is`, async () => {
        const page = await wrapping(layout);
        const before = await page.evaluate(async (kind) => {
          if (kind === 'peek') window.harness.peek(19);
          else window.harness.compose(19);
          // In the next frame, before it's laid out.
          await window.waits.frames(`the frame after the ${kind} opened`);
          const top = window.harness.lineTop(20);
          window.harness.narrow(640);
          return top;
        }, opened);
        await frames(page);
        expect(before).toBeGreaterThan(0);
        near([await lineTop(page, 20)], [before]);
      });
    }

    test('the view narrowing leaves the line at the top where it is', async () => {
      const page = await wrapping(layout);
      const before = await page.evaluate(() => window.harness.lineTop(20));

      await page.evaluate(() => window.harness.narrow(640));
      await frames(page);
      const after = await page.evaluate(() => window.harness.lineTop(20));
      expect(Math.abs(after! - before!)).toBeLessThan(1);
    });

    test('a thread above the screen that changes as the view narrows leaves the line at the top where it is', async () => {
      const page = await wrapping(layout);
      await page.evaluate(() =>
        window.harness.threads([{ id: 'above', line: 18, height: 60 }], true),
      );
      await frames(page);
      // Drawn, and all of it above the screen.
      await expect(page.locator('[data-thread-id="above"]')).toHaveCount(1);
      expect(
        await page.evaluate(() => window.harness.top('[data-thread-id="above"]')),
      ).toBeLessThan(-60);
      const before = await page.evaluate(() => window.harness.lineTop(20));

      // It grows with no input, so the view takes the change in a frame of its own, keeping what's
      // at the top of the screen; the view narrows at the start of that frame, as when a panel
      // opens beside it then.
      await page.evaluate(() => window.harness.growAsItNarrows('above', 140, 640));
      await frames(page);
      const after = await page.evaluate(() => window.harness.lineTop(20));
      expect(Math.abs(after! - before!)).toBeLessThan(1);
    });

    test('a new line typed in a comment box as the view narrows leaves the box where it is', async () => {
      const page = await wrapping(layout);
      // Holding as many lines as it shows with none, so the next makes it taller.
      await page.evaluate(() => window.harness.compose(30, 'one\ntwo\nthree'));
      await frames(page);
      const box = () => page.evaluate(() => window.harness.top('.lo-diffcomposer'));
      const height = () =>
        page.locator('.lo-diffcomposer').evaluate((each) => each.getBoundingClientRect().height);
      const before = { top: await box(), height: await height() };

      // The box grows with the new line as the key is handled, at the width the key came at.
      await page.evaluate(() => window.harness.narrowOnKey(640));
      await page.keyboard.press('Enter');
      await frames(page);
      expect(await height()).toBeGreaterThan(before.height);
      expect(Math.abs((await box())! - before.top!)).toBeLessThan(1);
    });

    test('the cursor moved below the screen as the view narrows comes on screen', async () => {
      const page = await wrapping(layout);

      // The editor brings it on screen as it next measures, at the new width.
      await page.evaluate(() => {
        window.harness.cursor(80);
        window.harness.narrow(640);
      });
      await frames(page);
      expect(await page.evaluate(() => window.harness.cursorOnScreen())).toBe(true);
    });

    test('the view narrowing just after the layout changes leaves the screen where it is', async () => {
      const page = await open(layout);
      const [before] = await relaid(page, layout, 20, 1);

      await page.evaluate(() => window.harness.narrow(640));
      await frames(page);
      expect(Math.abs((await lineTop(page, 20))! - before!)).toBeLessThan(1);
    });

    // The reader's input as the view narrows, or as it's still putting back what the narrowing
    // moved: the narrowing is put back, the input's scroll never is.
    for (const when of ['as', 'after'] as const) {
      const narrowing = when === 'as' ? 'as the view narrows' : 'a frame after the view narrows';

      test(`\`Ctrl-d\` ${narrowing} scrolls half a screen from what the reader saw, the cursor staying on its row`, async () => {
        const page = await wrapping(layout, 0);
        // `Ctrl-d` is Vim's key.
        await page.evaluate(() => window.harness.vim(true));
        const cursor = () => page.evaluate(() => window.harness.cursorTop());
        const before = { cursor: await cursor(), line: await lineTop(page, 40) };

        if (when === 'as') await page.evaluate(() => window.harness.narrowOnKey(640));
        else await narrowed(page);
        await page.keyboard.press('Control+d');
        await frames(page);
        expect(Math.abs((await cursor())! - before.cursor!)).toBeLessThan(1);
        expect(before.line! - (await lineTop(page, 40))!).toBeGreaterThan(200);
      });

      test(`\`PageDown\` ${narrowing}, with Vim keys off, goes a page on from what the reader saw`, async () => {
        const page = await wrapping(layout, 0);
        const before = await lineTop(page, 40);

        if (when === 'as') await page.evaluate(() => window.harness.narrowOnKey(640));
        else await narrowed(page);
        await page.keyboard.press('PageDown');
        await frames(page);
        // A page is most of the screen, which is more than the narrowing moves anything.
        expect(before! - (await lineTop(page, 40))!).toBeGreaterThan(400);
      });

      test(`the wheel ${narrowing} scrolls as far as it turns from what the reader saw`, async () => {
        const page = await wrapping(layout);
        await page.mouse.move(300, 300);
        const before = await lineTop(page, 40);

        if (when === 'as') await page.evaluate(() => window.harness.narrowOnWheel(640));
        else await narrowed(page);
        await page.mouse.wheel(0, 200);
        await frames(page);
        expect(Math.abs((await lineTop(page, 40))! - (before! - 200))).toBeLessThan(1);
      });

      test(`a jump ${narrowing} puts its line at the top`, async () => {
        const page = await wrapping(layout);

        // Made before the frame the view takes the narrowing in, there or as it starts.
        await page.evaluate((now) => {
          window.harness.narrow(640);
          if (now) window.harness.scrollTo(60);
          else requestAnimationFrame(() => window.harness.scrollTo(60));
        }, when === 'as');
        await frames(page);
        expect(Math.abs((await lineTop(page, 60))!)).toBeLessThan(1);
      });
    }
  });
}

for (const where of ['above', 'below'] as const) {
  test(`in the whole file, a peek opened and closed under a line ${where} the screen, focus in it, leaves the screen where it is`, async () => {
    app = await launch(await harness());
    const page = await app.firstWindow();
    await page.waitForFunction(() => 'harness' in window);
    await page.evaluate(() => window.harness.openFile(20));
    await frames(page);
    const lines = await onScreen(page);
    const line = where === 'above' ? 14 : lines.at(-1)!.line + 6;
    await page.evaluate((at) => window.harness.fileCursor(at), lines[5]!.line);
    await frames(page);
    const before = await onScreen(page);

    expect(await page.evaluate((at) => window.harness.filePeek(at), line)).toBe(true);
    await frames(page);
    expect(await page.evaluate(() => window.harness.focused())).toBe('peek');
    await still(page, before);
    expect(await page.evaluate((at) => window.harness.filePeek(at, false), line)).toBe(true);
    await frames(page);
    await still(page, before);
  });
}

test('a long first word starts on its line’s first row, beside its indent, and breaks inside', async () => {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForFunction(() => 'harness' in window);
  await page.addStyleTag({ content: CODE_STYLE });
  const long = `'${'word'.repeat(30)}',`;
  const rows = await page.evaluate((word) => {
    window.harness.narrow(400);
    return window.harness.rowsOf([`    ${word}`, `\t\t${word}`, word, '    short']);
  }, long);
  expect(rows).toEqual([
    { rows: expect.any(Number), from: 1, inside: true },
    { rows: expect.any(Number), from: 1, inside: true },
    { rows: expect.any(Number), from: 1, inside: true },
    { rows: 1, from: 1, inside: true },
  ]);
  for (const each of rows.slice(0, 3)) expect(each.rows).toBeGreaterThan(1);
});

test('a line indented past the view’s edge wraps inside it, and changes no other line', async () => {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForFunction(() => 'harness' in window);
  await page.addStyleTag({ content: CODE_STYLE });
  const { without, within } = await page.evaluate(() => {
    window.harness.narrow(350);
    const lines = ['short', '    some(words, that, go, on, past, the, edge, of, a, narrow, view);'];
    const deep = ' '.repeat(60);
    const far = [`${deep}// a comment far in`, `${deep}${'word'.repeat(20)}`];
    return {
      without: window.harness.rowsOf(lines),
      within: window.harness.rowsOf([...lines, ...far]),
    };
  });
  expect(within.slice(0, 2)).toEqual(without);
  expect(within.map(({ inside }) => inside)).toEqual([true, true, true, true]);
  // Its words are read as words, not a letter a row.
  for (const { rows } of within) expect(rows).toBeLessThan(10);
});

test('the whole file drawn again is back where it was, partway down a line, though its cursor is off the screen', async () => {
  const page = await openWhole();
  await page.evaluate(() => window.harness.fileScrollTo(20, -8));
  await frames(page);
  const before = await onScreen(page);
  expect(await lineTop(page, 20)).toBeLessThan(0);

  await page.evaluate(() => window.harness.fileAgain(2));
  await frames(page);
  await still(page, before);

  // And it goes as far as the wheel goes before its first frame.
  await page.evaluate(() => {
    window.harness.fileAgain(2);
    document.querySelector('.lo-fileview')!.scrollTop += 40;
  });
  await frames(page);
  near([await lineTop(page, 20)], [-48]);
});

test('a push’s lines come and go above the screen in the whole file, and what’s read stays where it is from the frame they do, the cursor on screen or off it', async () => {
  const page = await openWhole();
  for (const cursor of [35, 2]) {
    await page.evaluate((line) => window.harness.fileCursor(line), cursor);
    await frames(page);
    await page.evaluate(() => window.harness.fileScrollTo(30, -8));
    await frames(page);
    const before = await lineTop(page, 30);
    // 40 lines more, and then none of them.
    for (const added of [40, 0]) {
      const at = await page.evaluate((more) => {
        window.harness.pushFile(more);
        return window.harness.lineTop(30);
      }, added);
      near([at], [before]);
      await frames(page);
      near([await lineTop(page, 30)], [before]);
    }
  }
});

test('a push that puts long lines among short ones above the cursor in the whole file, low on the screen, leaves its line where it is', async () => {
  const page = await openWhole(600);
  for (const added of [30, 60]) {
    await page.evaluate(() => window.harness.openFile(38, true));
    await frames(page);
    await page.evaluate(() => window.harness.fileCursor(38));
    await frames(page);
    await page.evaluate(() => window.harness.fileScrollTo(38, 540));
    await frames(page);
    near([await lineTop(page, 38)], [540]);
    const at = await page.evaluate((more) => {
      window.harness.pushFile(more, 38, true);
      return window.harness.lineTop(38);
    }, added);
    await frames(page);
    near([at, await lineTop(page, 38)], [540, 540]);
  }
});

test('a push leaves the whole file’s cursor its column and its place on the screen, and a jump just made where it goes', async () => {
  const page = await openWhole();
  // Line 36 is shorter than 37, which the arrow goes to the end of from its own.
  const down = async (push: boolean) => {
    await page.evaluate(() => window.harness.fileCursor(37));
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowUp');
    if (push) await page.evaluate(() => window.harness.pushFile(40));
    await page.keyboard.press('ArrowDown');
    return page.evaluate(() => window.harness.cursorColumn());
  };
  const column = await down(false);
  expect(column).toBeGreaterThan('line 36'.length);
  expect(await down(true)).toBe(column);
  // Far down, it lands where it does without a push, whose lines come above it.
  const landed = async (push: boolean) => {
    await page.evaluate(() => {
      window.harness.pushFile(40);
      window.harness.fileCursor(2);
    });
    await frames(page);
    await page.evaluate((isPushed) => {
      window.harness.fileCursor(200);
      if (isPushed) window.harness.pushFile(0);
    }, push);
    await frames(page);
    return lineTop(page, 160);
  };
  near([await landed(false)], [await landed(true)]);
  // The cursor's line stays where it is, and not one above it, as lines come between the two.
  await page.evaluate(() => window.harness.fileCursor(35));
  await frames(page);
  await page.evaluate(() => window.harness.fileScrollTo(30, -8));
  await frames(page);
  const before = await lineTop(page, 35);
  await page.evaluate(() => window.harness.pushFile(2, 33));
  await frames(page);
  near([await lineTop(page, 35)], [before]);
});

test('a push that cuts off the end of the whole file, or all of it, with that on screen, shows what’s left, the cursor on screen or off it, and one that has lines again shows them from the first', async () => {
  const page = await openWhole();
  const push = (count: number | undefined) =>
    page.evaluate((left) => {
      if (left === undefined) window.harness.pushFile(0);
      else window.harness.cutFile(left);
    }, count);
  const keyAt = () => page.evaluate(() => window.harness.cursorLine());
  for (const cursor of [298, 2]) {
    await page.evaluate((line) => window.harness.fileCursor(line), cursor);
    await frames(page);
    await page.locator('.lo-fileview').evaluate((box) => box.scrollTo(0, box.scrollHeight));
    await frames(page);
    expect(await lineTop(page, 298)).toBeDefined();

    await push(50);
    await frames(page);
    const last = await lineTop(page, 50);
    expect(last).toBeGreaterThanOrEqual(0);
    expect(last).toBeLessThan(await page.evaluate(() => innerHeight));
    expect(await keyAt()).toBe(Math.min(cursor, 50));
    await page.keyboard.press('ArrowUp');
    expect(await keyAt()).toBe(Math.min(cursor, 50) - 1);

    await push(0);
    await frames(page);
    // With no lines, the cursor is on the file itself.
    expect(await keyAt()).toBeUndefined();
    await push(undefined);
    await frames(page);
    expect(await lineTop(page, 2)).toBeLessThan(60);
    expect(await keyAt()).toBe(1);
  }
});

test('in the whole file, a search that finds nothing has the screen as it was before it, a push since or not', async () => {
  const page = await openWhole();
  await page.evaluate(() => window.harness.fileCursor(2));
  await frames(page);
  await page.evaluate(() => window.harness.fileScrollTo(20, -8));
  await frames(page);
  await comesBack(page, 2);
  // A push meanwhile puts more lines over it.
  const before = await lineTop(page, 30);
  await page.evaluate(() => {
    window.harness.find('line 200');
    window.harness.pushFile(40);
    window.harness.find('');
  });
  await frames(page);
  near([await lineTop(page, 30)], [before]);
});

test('in the whole file, a peek under a line partly above the top of the screen opens under it, the line staying where it is', async () => {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForFunction(() => 'harness' in window);
  await page.evaluate(() => {
    window.harness.openFile(20);
    window.harness.fileCursor(20);
  });
  await frames(page);
  await page.evaluate(() => window.harness.fileScrollTo(20, -8));
  await frames(page);
  const before = await lineTop(page, 20);
  expect(before).toBeLessThan(0);

  expect(await page.evaluate(() => window.harness.filePeek(20))).toBe(true);
  await frames(page);
  near([await lineTop(page, 20)], [before]);
  expect(await page.evaluate(() => window.harness.filePeek(20, false))).toBe(true);
  await frames(page);
  near([await lineTop(page, 20)], [before]);
});

test('in the whole file, a peek under a line partly below the foot of the screen comes on screen whole by the least scroll, and stays there', async () => {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForFunction(() => 'harness' in window);
  await page.evaluate(() => window.harness.openFile(20));
  await frames(page);
  const height = await screenHeight(page);
  const below = height - FOOT_ROWS * (await rowHeight(page));
  // The cursor two lines up, on screen: the whole file keeps the cursor's line all on screen,
  // and a line's menu opens a peek under a line partly off it.
  await page.evaluate((at) => {
    window.harness.fileCursor(38);
    window.harness.fileScrollTo(40, at);
  }, below);
  await frames(page);
  const before = (await lineTop(page, 40))!;
  expect(Math.abs(before - below)).toBeLessThan(1);

  expect(await page.evaluate(() => window.harness.filePeek(40))).toBe(true);
  await frames(page);
  expect(await page.evaluate(() => window.harness.focused())).toBe('peek');
  expect(Math.abs((await peekEnd(page)) - height)).toBeLessThan(1);
  const top = (await lineTop(page, 40))!;
  expect(top).toBeGreaterThan(0);
  expect(top).toBeLessThan(before);
  const shown = await onScreen(page);
  await page.evaluate(() => window.waits.frames('ten frames more, in which nothing moves', 10));
  await still(page, shown);
  near([await peekEnd(page)], [height]);
  expect(await page.evaluate(() => window.harness.filePeek(40, false))).toBe(true);
  await frames(page);
  near([await lineTop(page, 40)], [top]);
});

test('in the whole file, a peek under the last line on screen, opened before its code comes, moves nothing as it comes, the wheel’s scroll kept', async () => {
  const page = await openWhole();
  const height = await screenHeight(page);
  const below = height - (await rowHeight(page));
  await page.evaluate((at) => {
    window.harness.fileCursor(38);
    window.harness.fileScrollTo(40, at);
  }, below);
  await frames(page);

  expect(await page.evaluate(() => window.harness.filePeekWaiting(40))).toBe(true);
  await frames(page);
  expect(Math.abs((await peekEnd(page)) - height)).toBeLessThan(1);
  await page.mouse.move(300, 100);
  await page.mouse.wheel(0, -40);
  await frames(page);
  const before = await onScreen(page);
  const end = await peekEnd(page);

  // Its code comes, 9 lines.
  expect(await page.evaluate(() => window.harness.filePeek(40))).toBe(true);
  await page.evaluate(() => window.waits.frames('ten frames more, in which nothing moves', 10));
  await still(page, before);
  near([await peekEnd(page)], [end]);
});

test('in the whole file, a peek taller than the room under its line puts the line at the very top', async () => {
  const page = await openWhole(200);
  const below = 200 - (await rowHeight(page));
  await page.evaluate((at) => {
    window.harness.fileCursor(38);
    window.harness.fileScrollTo(40, at);
  }, below);
  await frames(page);

  expect(await page.evaluate(() => window.harness.filePeek(40))).toBe(true);
  await frames(page);
  // At the top, within the pixel the scroll rounds to.
  expect(Math.abs((await lineTop(page, 40))!)).toBeLessThan(1);
  expect(await peekEnd(page)).toBeGreaterThan(200);
  const shown = await onScreen(page);
  await page.evaluate(() => window.waits.frames('ten frames more, in which nothing moves', 10));
  await still(page, shown);
});

test('a whole file’s lines stay where they are on the page as a bar over it comes and goes, unless that would hide the cursor’s', async () => {
  const page = await openWhole(300);
  /** Where line `line` is on the page once the view starts `down` pixels lower, its foot where it was. */
  const under = async (down: number, line: number) => {
    await page.evaluate((bar) => {
      const box = document.querySelector('.lo-fileview')!.parentElement!;
      box.style.marginTop = `${bar}px`;
      box.style.height = `${300 - bar}px`;
    }, down);
    await frames(page);
    return down + (await lineTop(page, line))!;
  };
  await page.evaluate(() => window.harness.fileCursor(26));
  await frames(page);
  const at = await under(0, 26);
  near([await under(12, 26), await under(34, 26), await under(0, 26)], [at, at, at]);
  // The cursor's line at the top goes down with the bar, and the lines stay there as it goes, though
  // it starts a part of a pixel above the top, as where the screen scrolls by whole ones.
  await page.evaluate(() => window.harness.fileCursor(20));
  await frames(page);
  for (const above of [0, 0.4]) {
    await page.evaluate((part) => window.harness.fileScrollTo(20, -part), above);
    await frames(page);
    const first = await under(0, 20);
    near([await under(34, 20), await under(0, 20)], [first + 34, first + 34]);
  }
});

test('closing a comment box with `Esc` leaves its line where it is, above the screen', async () => {
  const page = await open('split');
  const line = (await onScreen(page))[10]!.line;
  await page.evaluate((at) => window.harness.compose(at), line);
  await frames(page);
  // The reader wheels the box's line off the top, the box on screen with focus in it.
  await page.mouse.move(300, 500);
  await page.mouse.wheel(0, (await lineTop(page, line))! + 40);
  await frames(page);
  await expect(page.locator('.lo-diffcomposer')).toHaveCount(1);
  const before = await lineTop(page, line);
  expect(before).toBeLessThan(0);

  await page.keyboard.press('Escape');
  await expect(page.locator('.lo-diffcomposer')).toHaveCount(0);
  await frames(page);
  expect(Math.abs((await lineTop(page, line))! - before!)).toBeLessThan(1);
});

test('a comment box that grows as lines are typed in it keeps its foot 8 px clear of the pane’s', async () => {
  const page = await open('split');
  const lines = await onScreen(page);
  await page.evaluate((at) => window.harness.compose(at), lines.at(-1)!.line);
  await frames(page);
  const box = page.locator('.lo-diffcomposer');
  const tall = (await box.boundingBox())!.height;
  await page.keyboard.type('one');
  for (const line of ['two', 'three', 'four', 'five', 'six']) {
    await page.keyboard.press('Enter');
    await page.keyboard.type(line);
  }
  await frames(page);
  expect((await box.boundingBox())!.height).toBeGreaterThan(tall);
  const under = await box.evaluate((each) => {
    const foot = document.querySelector('#root')!.getBoundingClientRect().bottom;
    return foot - each.getBoundingClientRect().bottom;
  });
  expect(Math.abs(under - 8)).toBeLessThan(1);
});

test('equal runs of empty space look equal, at the end of the last file too, and a side with none of a file’s lines is never hatched', async () => {
  const page = await openFiles();
  const spacers = async () => {
    const all = await page.evaluate(() => window.harness.spacers());
    const of = (path: string) => all.filter((each) => each.path === path && each.height > 1);
    return { a: of('src/a.ts'), b: of('src/b.ts'), c: of('src/c.ts') };
  };
  // src/a.ts and src/c.ts each end with three lines the old side doesn't have; src/b.ts has no old
  // side at all.
  await expect
    .poll(async () => {
      const { a, b, c } = await spacers();
      return {
        a: a.map(({ look }) => look),
        b: b.map(({ look }) => look),
        c: c.map(({ look }) => look),
      };
    })
    .toEqual({ a: ['hatched'], b: ['flat'], c: ['hatched'] });
  const { a, c } = await spacers();
  expect(Math.abs(a[0]!.height - c[0]!.height)).toBeLessThan(1);
});

test('an added file’s gap looks the same last in the diff as before another file, its gutter not filled in', async () => {
  const page = await openFiles(undefined, true);
  const spacers = async () => {
    const all = await page.evaluate(() => window.harness.spacers());
    const of = (path: string) => all.filter((each) => each.path === path && each.height > 1);
    return { b: of('src/b.ts'), d: of('src/d.ts') };
  };
  // src/b.ts's gap is caught up above src/c.ts's header, and src/d.ts's below its own.
  await expect
    .poll(async () => {
      const { b, d } = await spacers();
      return { b: b.map(({ look }) => look), d: d.map(({ look }) => look) };
    })
    .toEqual({ b: ['flat'], d: ['flat'] });
  const { b, d } = await spacers();
  expect(Math.abs(b[0]!.height - d[0]!.height)).toBeLessThan(1);
});

test('the next file’s header pushes the pinned row up as it comes under it, and the row is that file’s once it reaches the top', async () => {
  const page = await openFiles(100);
  const pinned = () => page.evaluate(() => window.harness.pinned());
  // src/c.ts's header 20 px below the top edge: src/b.ts's row, pushed up by the rest of its height.
  await page.evaluate(() => window.harness.headerAt('src/c.ts', 20));
  await frames(page);
  const pushed = await pinned();
  expect(pushed?.path).toBe('src/b.ts');
  const shift = Number(/translateY\((-?[\d.]+)px\)/.exec(pushed?.transform ?? '')?.[1]);
  expect(Math.abs(shift + (PINNED - 20))).toBeLessThan(1);
  // Past the top edge, it's src/c.ts's, in place.
  await page.evaluate(() => window.harness.headerAt('src/c.ts', -10));
  await frames(page);
  expect(await pinned()).toEqual({ path: 'src/c.ts', transform: '' });
});

test('beside a deleted file’s lines, with the cursor two files down, a key on a file acts on the one the pinned header and the tree name', async () => {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForFunction(() => 'harness' in window);
  await page.evaluate(() => window.harness.openDeleted());
  await frames(page);
  const on = () => page.evaluate(() => window.harness.keysOn());
  expect(await on()).toEqual({ key: 'c', tree: 'c', away: undefined });
  // `src/a.ts`'s removed lines to 400 px down, with nothing beside them, and `src/b.ts` from there.
  await page.mouse.move(150, 300);
  await page.mouse.wheel(0, -5000);
  await frames(page);
  await page.evaluate(() => window.harness.headerAt('src/b.ts', 400));
  await frames(page);
  expect((await page.evaluate(() => window.harness.pinned()))?.path).toBe('src/a.ts');
  expect(await on()).toEqual({ key: 'a', tree: 'a', away: 'a' });
});

/** Each box on `page`: its width, and whether what's drawn at either end of its middle is the box. */
function boxesOn(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('.lo-diffcomposer')].map((box) => {
      const rect = box.getBoundingClientRect();
      const middle = rect.top + Math.min(rect.height / 2, 40);
      // Clear of the pane's scrollbar, which takes the pointer over what's under it.
      const ends = [rect.left + 4, rect.right - 24].map((x) =>
        box.contains(document.elementFromPoint(x, middle)),
      );
      return { width: Math.round(rect.width), whole: ends.every(Boolean) };
    }),
  );
}

test('side by side and narrow, a box on the new side alone reaches over the old side', async () => {
  const page = await open('split');
  await page.evaluate(() => {
    window.harness.narrow(560);
    window.harness.compose(24);
  });
  await frames(page);
  const [alone] = await boxesOn(page);
  expect(alone!.width).toBeGreaterThan(400);
  expect(alone!.whole).toBe(true);
});

test('side by side and narrow, a box takes both sides, and two boxes, one on each side, cover nothing of each other', async () => {
  const page = await open('split');
  const boxes = () => boxesOn(page);
  await page.evaluate(() => {
    window.harness.narrow(560);
    window.harness.compose(22, '', 'old');
  });
  await frames(page);
  // Alone, the old side's box reaches over the new side, over everything there.
  const [alone] = await boxes();
  expect(alone!.width).toBeGreaterThan(400);
  expect(alone!.whole).toBe(true);
  await page.evaluate(() => window.harness.compose(24));
  await frames(page);
  // With one on each side, each keeps its own, and both are whole.
  const both = await boxes();
  expect(both).toHaveLength(2);
  for (const each of both) expect(each).toMatchObject({ whole: true });
  expect(Math.max(...both.map((each) => each.width))).toBeLessThan(280);
});

test('a comment box between two lines shows its own selection, with none of the browser’s over it', async () => {
  const page = await open('split');
  await page.evaluate(() => window.harness.compose(24, 'some words'));
  const box = page.locator('.lo-diffcomposer .cm-content');
  await expect(box).toBeFocused();
  const browsers = await box
    .locator('.cm-line')
    .evaluate((line) => getComputedStyle(line, '::selection').backgroundColor);
  expect(browsers).toBe('rgba(0, 0, 0, 0)');
});

for (const layout of ['split', 'inline'] as const) {
  test(`${layout}, beside lines, threads, a pinned popover and a comment box lay out every row as the same diff without them`, async () => {
    const page = await open(layout, { wrapped: 6 });
    const rows = () => page.evaluate(() => window.harness.rows());
    await page.evaluate(() => window.harness.threadsMode('beside'));
    // Side by side, the sides split unevenly, as a drag on the seam leaves them.
    if (layout === 'split') await page.evaluate(() => window.harness.sides(0.62));
    await frames(page);
    const bare = await rows();
    // Every line the threads go on is drawn, so its row is measured.
    for (const editor of bare) expect(editor.lines.length).toBeGreaterThan(50);
    // A thread on a line of each side, one up a range, a resolved one and one on the file.
    await page.evaluate(() =>
      window.harness.markedThreads([
        { id: 'one', line: 9 },
        { id: 'range', line: 41, from: 33 },
        { id: 'old', side: 'old', line: 22, resolved: true },
        { id: 'file' },
      ]),
    );
    await frames(page);
    // Each has its mark, the file's in its header.
    await expect(page.locator('.lo-threadlane .lo-bubble')).toHaveCount(3);
    await expect(page.locator('.lo-diffhead__bubble').first()).toBeAttached();
    expect(await rows()).toEqual(bare);
    expect(await page.evaluate(() => window.harness.pin('range'))).toBe(true);
    await expect(page.locator('.lo-threadpop [data-thread-id="range"]')).toBeVisible();
    await frames(page);
    expect(await rows()).toEqual(bare);
    await page.evaluate(() => {
      window.harness.closePopover();
      window.harness.compose(26, 'A new comment');
    });
    await frames(page);
    await expect(page.locator('.lo-threadpop .lo-diffcomposer')).toHaveCount(1);
    expect(await rows()).toEqual(bare);
    // Between lines the same threads take room in the flow, which the rows show.
    await page.evaluate(() => window.harness.threadsMode('between'));
    await frames(page);
    expect(await rows()).not.toEqual(bare);
  });
}

test('beside lines, a comment box fades in with its popover as the reader opens it, and one that was open elsewhere is there whole in the first frame', async () => {
  const page = await open('split');
  // The moves, as the window has them.
  await page.addStyleTag({ content: await utilities() });
  await page.evaluate(() => {
    window.harness.threadsMode('beside');
    window.harness.markedThreads([{ id: 't', line: 28 }]);
  });
  /** How opaque the popover is in its first frame, a box opening in it, or in thread `t`'s first. */
  const first = (line: number, kept: boolean, thread = false) =>
    page.evaluate(
      async ([at, goesOn, pinned]) => {
        window.harness.closePopover();
        if (pinned) {
          window.harness.pin('t');
          // It has a style by then, as focus going in it needs.
          document.querySelector('.lo-threadpop')!.getBoundingClientRect();
        }
        window.harness.compose(at, 'Its words', 'new', goesOn);
        await window.waits.frames('the popover to come', 1);
        return Number(getComputedStyle(document.querySelector('.lo-threadpop')!).opacity);
      },
      [line, kept, thread] as const,
    );
  expect(await first(24, false)).toBeLessThan(1);
  expect(await first(32, true)).toBe(1);
  // In a thread's, opened for it.
  expect(await first(28, true, true)).toBe(1);
});

test('beside lines, a box being written in stays on screen as threads land over it, in a popover with room to grow and in one as tall as it gets', async () => {
  const page = await open('split');
  await page.evaluate(() => window.harness.threadsMode('beside'));
  const land = async (count: number) => {
    await page.evaluate(
      (ids) => window.harness.markedThreads(ids.map((id) => ({ id, line: 50 }))),
      Array.from({ length: count }, (_, index) => `t${index}`),
    );
    await frames(page);
  };
  // How far the box's foot is under the feet of its popover and of the diff, whichever is more.
  const under = () =>
    page.evaluate(() => {
      const [box, pop, diff] = [
        '.lo-threadpop .lo-diffcomposer',
        '.lo-threadpop',
        '.lo-diffview',
      ].map((within) => document.querySelector(within)!.getBoundingClientRect().bottom);
      return box! - Math.min(pop!, diff!);
    });
  await land(1);
  await page.evaluate(() => window.harness.compose(50, 'The next one'));
  await frames(page);
  expect(await under()).toBeLessThan(1);
  // Before the reader's first key in it too.
  await land(2);
  expect(await under()).toBeLessThan(1);
  for (const count of [3, 5, 6]) {
    await page.keyboard.type('.');
    // The editor brings its caret on screen first, as a key does.
    await frames(page);
    await land(count);
    expect(await under()).toBeLessThan(1);
  }
  // Scrolled away from, it stays where the reader left it.
  const box = (await page.locator('.lo-threadpop .lo-diffcomposer').boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 5);
  await page.mouse.wheel(0, -2000);
  await frames(page);
  expect(await under()).toBeGreaterThan(1);
  const top = () => page.evaluate(() => document.querySelector('[data-thread-pop]')!.scrollTop);
  const left = await top();
  await land(7);
  expect(await top()).toBe(left);
});

for (const layout of ['split', 'inline'] as const) {
  test(`${layout}, threads going beside lines and back between them keep the cursor's row where it is, though what was at the top of the screen was being held there, and a thread’s card is drawn a moment late`, async () => {
    const page = await open(layout);
    // Two threads between line 20 at the top of the screen and the cursor's line: a tall one, and
    // one whose card comes two frames after it's asked for.
    await page.evaluate(() => {
      window.harness.threadsMode('between');
      window.harness.threads(
        [
          { id: 'tall', line: 22, height: 156 },
          { id: 'late', line: 23, height: 48, late: true },
        ],
        true,
      );
      window.harness.cursor(30);
    });
    await page.evaluate(() => window.waits.frames('the late card and what it moves', 10));
    const row = await lineTop(page, 30);
    expect(row).toBeGreaterThan(156 + 48);
    for (const mode of ['beside', 'between'] as const) {
      // Line 20 held at the top, as when a file's lines land from the local copy, as threads go.
      await page.evaluate((next) => {
        window.harness.keepStill();
        window.harness.threadsMode(next);
      }, mode);
      await page.evaluate(() => window.waits.frames('ten frames more, in which nothing moves', 10));
      near([await lineTop(page, 30)], [row]);
    }
  });
}

test('side by side, the code stays where it is across as a file with longer line numbers comes in', async () => {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForFunction(() => 'harness' in window);
  const widths = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-side] .cm-lineNumbers')].map(
        (each) => each.getBoundingClientRect().width,
      ),
    );
  await page.evaluate(() => window.harness.openComing('split', 'beside'));
  await frames(page);
  const before = await widths();
  await page.evaluate(() => window.harness.come(1_200));
  await frames(page);
  expect(before).toHaveLength(2);
  expect(before[0]).toBe(before[1]);
  expect(await widths()).toEqual(before);
});

for (const [layout, mode] of [
  ['split', 'between'],
  ['inline', 'between'],
  ['inline', 'beside'],
] as const) {
  test(`${layout}, threads ${mode} lines, what’s typed in a comment box goes in it as a large diff’s files come in around it, and however far it’s scrolled away`, async () => {
    app = await launch(await harness());
    const page = await app.firstWindow();
    await page.waitForFunction(() => 'harness' in window);
    await page.evaluate(([shown, threads]) => window.harness.openLarge(shown, threads), [
      layout,
      mode,
    ] as const);
    await frames(page);
    const written = () => page.evaluate(() => window.harness.written());
    /** A file comes in, and what's on the page then, before a frame, and once it's drawn. */
    const comes = (id: string) =>
      page.evaluate(async (which) => {
        window.harness.comes(which);
        const now = window.harness.written();
        await window.waits.frames('what the file moves', 4);
        return [now, window.harness.written()];
      }, id);
    /** The reader's wheel turned by `by`, its scroll there as it's heard, as the browser has it. */
    const scrolls = (by: number) =>
      page.evaluate(async (far) => {
        const view = document.querySelector('.lo-diffview')!;
        view.scrollTop += far;
        view.dispatchEvent(new WheelEvent('wheel', { deltaY: far, bubbles: true }));
        await window.waits.frames('the scroll', 4);
      }, by);
    const { top, line } = await written();
    // In the middle of the text, where it goes on after every one.
    await page.keyboard.press('ArrowLeft');
    const typed = 'as they come';
    for (const [at, id] of ['f0', 'f6', 'f3', 'f7', 'f5', 'f8'].entries()) {
      await page.keyboard.type(typed.slice(at * 2, at * 2 + 2));
      for (const seen of await comes(id)) {
        expect(seen).toMatchObject({ text: `word${typed.slice(0, at * 2 + 2)}s`, focus: 'text' });
        near([seen.top, seen.line], [top, line]);
        // Nor does it stop what plays in the thread beside it.
        expect(seen.plays).toBe(mode === 'between');
      }
    }
    // A word an input method composes goes in it as any does.
    const session = await page.context().newCDPSession(page);
    for (const text of ['に', 'にh', 'にほ']) {
      await session.send('Input.imeSetComposition', {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      });
    }
    await session.send('Input.insertText', { text: '日' });
    expect(await written()).toMatchObject({ text: `word${typed}日s`, focus: 'text' });
    await page.keyboard.press('Backspace');

    // What's selected stays so, and what's typed can be undone.
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Shift+ArrowLeft');
    for (const seen of await comes('f4'))
      expect(seen).toMatchObject({ selected: 'me', focus: 'text' });
    await page.keyboard.press('ControlOrMeta+z');
    expect((await written()).text).toBe('words');

    if (mode === 'beside') return;
    // Far away it isn't drawn, and has its focus still, for its own keys, and what's typed goes in it,
    // on screen again.
    for (const [by, keys] of [
      [30_000, ['ControlOrMeta+Enter', 'x', 'y', 'z']],
      [-30_000, ['Tab', 'Shift+Tab', 'x', 'y', 'z']],
    ] as const) {
      await scrolls(by);
      expect(await written()).toMatchObject({ focus: 'text', top: undefined });
      for (const key of keys) await page.keyboard.press(key);
      await frames(page);
      const seen = await written();
      expect(seen.focus).toBe('text');
      expect(seen.top).toBeGreaterThan(PINNED);
      expect(seen.top).toBeLessThan(500);
    }
    expect(await written()).toMatchObject({ text: 'wordxyzxyzs', sends: 1 });

    // A card keeps its focus too, and a video in it plays on.
    await page.evaluate(() => window.harness.toCard());
    for (const seen of await comes('f2'))
      expect(seen).toMatchObject({ focus: 'card', plays: true });
    // Far away as its file closes, it's in no block any more, and lets focus go.
    await scrolls(30_000);
    const waits = () => page.evaluate(() => document.querySelector('.lo-away') !== null);
    expect(await waits()).toBe(true);
    await page.evaluate(() => window.harness.closeFiles('b'));
    await frames(page);
    expect(await waits()).toBe(false);
  });
}

for (const [layout, mode] of [
  ['split', 'between'],
  ['inline', 'between'],
  ['split', 'beside'],
] as const) {
  test(`${layout}, threads ${mode} lines, a comment box being written in stays where it is as the lines of a file above it come in`, async () => {
    app = await launch(await harness());
    const page = await app.firstWindow();
    await page.waitForFunction(() => 'harness' in window);
    await page.evaluate(([shown, threads]) => window.harness.openComing(shown, threads), [
      layout,
      mode,
    ] as const);
    await frames(page);
    const box = () => page.evaluate(() => window.harness.top('.lo-diffcomposer'));
    const before = await box();
    const scroll = await page.evaluate(async () => {
      window.harness.come();
      await window.waits.frames('the file to come in, and what it moves', 10);
      return document.querySelector('.lo-diffview')!.scrollTop;
    });
    near([await box()], [before]);
    // All its rows are above the box, which the scroll made up for.
    expect(scroll).toBeGreaterThan(60 * 15);

    // And with a letter typed as they come, or the wheel turned, before the frame that shows them.
    for (const turned of [0, 20]) {
      await page.evaluate(([shown, threads]) => window.harness.openComing(shown, threads), [
        layout,
        mode,
      ] as const);
      await frames(page);
      const was = (await box())!;
      await page.evaluate(
        async ([letter, by]) => {
          window.harness.come();
          const focused = document.activeElement!;
          if (by === 0) focused.dispatchEvent(new KeyboardEvent('keydown', letter));
          else {
            // Its scroll is there as it's heard, as the browser has it.
            document.querySelector('.lo-diffview')!.scrollTop += by;
            focused.dispatchEvent(new WheelEvent('wheel', letter));
          }
          await window.waits.frames('the file to come in, and what it moves', 10);
        },
        [press('x'), turned] as const,
      );
      near([await box()], [was - turned]);
    }
  });
}

for (const [where, cursor] of [
  ['the cursor on it', 100],
  ['the cursor far from it', 1],
] as const) {
  test(`a push that drops the last file leaves a line at the top of the screen, ${where}, no emptier a screen under it`, async () => {
    app = await launch(await harness());
    const page = await app.firstWindow();
    await page.waitForFunction(() => 'harness' in window);
    await page.evaluate((line) => {
      window.harness.openNumbered({ a: [1, 100], b: [1, 60] });
      window.harness.putAt('a', line);
    }, cursor);
    await frames(page);
    if (cursor === 1) await page.evaluate(() => window.harness.wheelTo('a', 100));
    await frames(page);
    expect(Object.keys(await seenIn(page)).slice(0, 2)).toEqual(['a 100', 'b 1']);
    await page.evaluate(() => window.harness.openNumbered({ a: [1, 100] }, true));
    await frames(page);
    const seen = await seenIn(page);
    // Full, to its foot, of what's left.
    expect(seen['a 100']).toBeGreaterThan((await screenHeight(page)) - 40);
    expect(Object.keys(seen).length).toBeGreaterThan(20);
  });
}

test('a push leaves a line where it is on the screen with more over it, near the end of a short diff, and at the top where a jump put it', async () => {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForFunction(() => 'harness' in window);
  // Shorter than the screen.
  await page.evaluate(() => {
    window.harness.openNumbered({ a: [11, 20] });
    window.harness.putAt('a', 5, 150);
  });
  await frames(page);
  const { 'a 15': before } = await seenIn(page);
  await page.evaluate(() => window.harness.openNumbered({ a: [6, 20] }, true));
  await frames(page);
  near([(await seenIn(page))['a 15']], [before]);
  // The last file's header at the top, with little under it.
  await page.evaluate(() => {
    window.harness.openNumbered({ a: [11, 100], b: [1, 5] });
    window.harness.putAt('b', 0);
  });
  await frames(page);
  const { 'b 1': first } = await seenIn(page);
  expect(first).toBeLessThan(50);
  await page.evaluate(() => window.harness.openNumbered({ a: [1, 120], b: [1, 5] }, true));
  await frames(page);
  near([(await seenIn(page))['b 1']], [first]);
});

/** Gives the page room for a banner over the view, which the view gives up as one comes. */
function bannered(page: Page): Promise<void> {
  return page.evaluate(() => {
    document.body.style.cssText = 'display: flex; flex-direction: column; height: 600px';
    document.getElementById('root')!.style.cssText = 'flex: 1; min-height: 0; width: 1000px';
  });
}

/** The banner over the view comes, or goes, a part at a time, to be `tall`. */
async function banner(page: Page, tall: number): Promise<void> {
  for (const part of [0.3, 0.7, 1]) {
    await page.evaluate(
      ([to, by]) => {
        const from = document.getElementById('note')?.offsetHeight ?? 0;
        window.harness.note(from + (to - from) * by);
      },
      [tall, part] as const,
    );
    await frames(page);
  }
}

for (const [layout, next] of [
  ['split', 'inline'],
  ['inline', 'split'],
] as const) {
  test(`${layout}, lines a push put back stay where they are on the page as the next push’s banner comes and goes, unless that would hide the cursor’s, and a jump’s go down with it`, async () => {
    app = await launch(await harness());
    const page = await app.firstWindow();
    await page.waitForFunction(() => 'harness' in window);
    await bannered(page);
    /** Draws the file from its line `first` on, in place of the last one drawn with `push`. */
    const draw = (first: number, push = true) =>
      page.evaluate(
        ([from, pushed, shown]) => {
          window.harness.openNumbered({ a: [from, 200] }, pushed, shown);
        },
        [first, push, layout] as const,
      );
    /** Where line `a 60` is on the page once a banner over the view has come to be `tall`. */
    const under = async (tall: number) => {
      await banner(page, tall);
      return page.evaluate(
        () =>
          [...document.querySelectorAll('.cm-line')]
            .find((line) => line.textContent === 'a 60' && line.getClientRects().length > 0)!
            .getBoundingClientRect().top,
      );
    };
    await draw(31, false);
    // A jump puts the cursor's line there.
    await page.evaluate(() => window.harness.putAt('a', 30, 300));
    const jumped = await under(0);
    near([await under(34)], [jumped + 34]);
    // Each push drawn with the last banner still there, on its way, or gone.
    for (const [first, tall] of [
      [21, 34],
      [11, 12],
      [1, 0],
    ] as const) {
      await under(tall);
      await draw(first);
      near([await under(0), await under(34)], [jumped + 34, jumped + 34]);
    }
    // In the other layout, too.
    await under(0);
    await page.evaluate((to) => window.harness.layout(to), next);
    near([await under(0), await under(34)], [jumped + 34, jumped + 34]);
    // At the top of the screen, the cursor's line goes down with the banner, and stays there after.
    await under(0);
    await page.evaluate(() => window.harness.putAt('a', 60));
    await draw(11);
    const top = await under(0);
    expect(top).toBeLessThan(1);
    near([await under(34), await under(0), await under(34)], [top + 34, top + 34, top + 34]);
    // So it does with a banner that opens in the first frames of the push.
    await under(0);
    await page.evaluate(() => window.harness.putAt('a', 50));
    await page.evaluate(async (shown) => {
      window.harness.openNumbered({ a: [1, 200] }, true, shown);
      for (const tall of [4, 12, 22, 34]) {
        window.harness.note(tall);
        await window.waits.frames('the banner to open a little further');
      }
    }, layout);
    near([await under(34)], [top + 34]);
  });
}

for (const [layout, mode] of [
  ['split', 'between'],
  ['inline', 'beside'],
] as const) {
  test(`${layout}, threads ${mode} lines, a comment box a push put back at the top of the screen goes down with the next push’s banner, never under it`, async () => {
    app = await launch(await harness());
    const page = await app.firstWindow();
    await page.waitForFunction(() => 'harness' in window);
    await bannered(page);
    const draw = (push: boolean) =>
      page.evaluate(
        ([shown, threads, next]) => {
          window.harness.openTwo(shown, threads, 30, next);
        },
        [layout, mode, push] as const,
      );
    const box = async () => (await page.locator('.lo-diffcomposer').boundingBox())!.y;
    await draw(false);
    await frames(page);
    // The reader wheels it there: its own top, or beside lines its line's, with the box under it.
    await page.evaluate((beside) => {
      const view = document.querySelector('.lo-diffview')!;
      const line = [...document.querySelectorAll('.cm-line')].find(
        (each) => each.textContent === 'b 3' && each.getClientRects().length > 0,
      )!;
      const at = beside ? line : document.querySelector('.lo-diffcomposer')!;
      view.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
      view.scrollTop += at.getBoundingClientRect().top;
    }, mode === 'beside');
    await frames(page);
    await draw(true);
    await frames(page);
    const top = await box();
    expect(top).toBeLessThan(40);
    await banner(page, 34);
    near([await box()], [top + 34]);
  });
}

for (const [layout, mode] of [
  ['split', 'between'],
  ['inline', 'between'],
  ['split', 'beside'],
  ['inline', 'beside'],
] as const) {
  test(`${layout}, threads ${mode} lines, a comment box being written in stays where it is as a push comes with more lines over it, and then fewer, the cursor above them`, async () => {
    app = await launch(await harness());
    const page = await app.firstWindow();
    await page.waitForFunction(() => 'harness' in window);
    const draw = (lines: number, push: boolean) =>
      page.evaluate(
        ([shown, threads, count, next]) => {
          window.harness.openTwo(shown, threads, count, next);
        },
        [layout, mode, lines, push] as const,
      );
    const box = () => page.evaluate(() => window.harness.top('.lo-diffcomposer'));
    await draw(12, false);
    await frames(page);
    const before = await box();
    expect(before).toBeGreaterThan(200);
    for (const lines of [30, 20]) {
      await draw(lines, true);
      near([await box()], [before]);
      await frames(page);
      near([await box()], [before]);
    }
  });

  test(`${layout}, threads ${mode} lines, a view drawn anew has its line and the box under it where they were, whatever the reader does before its first frame, and as the note over it goes`, async () => {
    app = await launch(await harness());
    const page = await app.firstWindow();
    await page.waitForFunction(() => 'harness' in window);
    // Near the top, and so far down that the view draws none of it until it has scrolled there.
    for (const line of [20, 150]) {
      for (const does of ['a letter in the box', 'j', 'a press', 'the wheel'] as const) {
        const seen = await page.evaluate(
          async ([shown, threads, at, input, letter, down]) => {
            window.harness.vim(true);
            window.harness.openAnew(shown, threads, at, input === 'j' ? 'code' : 'box');
            const view = document.querySelector('.lo-diffview')!;
            const tops = () => {
              const { top } = view.getBoundingClientRect();
              return {
                line: top + window.harness.lineTop(at)!,
                box: top + window.harness.top('.lo-diffcomposer')!,
              };
            };
            const focused = document.activeElement!;
            if (input === 'a press') focused.dispatchEvent(new PointerEvent('pointerdown', letter));
            else if (input === 'the wheel') {
              focused.dispatchEvent(new WheelEvent('wheel', letter));
              view.scrollTop += 40;
            } else {
              focused.dispatchEvent(new KeyboardEvent('keydown', input === 'j' ? down : letter));
            }
            const first = tops();
            for (const height of [31, 24, 17, 10, 3, 0]) {
              await window.waits.frames('the note to go a little further');
              window.harness.note(height);
            }
            await window.waits.frames('the view to follow the note, and hold still', 6);
            return [first, tops()];
          },
          [layout, mode, line, does, press('x'), press('j')] as const,
        );
        // Where it was, under the note, or as far from there as the wheel went.
        const top = 138 - (does === 'the wheel' ? 40 : 0);
        for (const each of seen) {
          const said = JSON.stringify({ line, does, seen });
          expect(Math.abs(each.line - top), said).toBeLessThan(1);
          // Under its line, its foot a row down, not over it.
          expect(each.box - each.line, said).toBeGreaterThan(10);
          expect(each.box - each.line, said).toBeLessThan(40);
        }
      }
    }
  });
}

/**
 * The page side by side with every line long enough to wrap, new line 20 the first under the
 * pinned header, 10 px below it.
 */
async function wrappedUnderPin(): Promise<Page> {
  return open('split', { wrapped: 300, below: PINNED + 10 });
}

/** Where the edge between the sides is, and how far down it reaches, while it's shown. */
function seam(page: Page) {
  return page.evaluate(() => window.harness.seam());
}

/** How wide each side is drawn. */
function sideWidths(page: Page): Promise<{ old: number; new: number }> {
  return page.evaluate(() => window.harness.sideWidths());
}

/** The view's box on the page, and how wide it shows its sides, short of a scrollbar. */
function viewBox(page: Page): Promise<{ left: number; top: number; room: number }> {
  return page.evaluate(() => {
    const box = document.querySelector('.lo-diffview')!;
    const { left, top } = box.getBoundingClientRect();
    return { left, top, room: box.clientWidth };
  });
}

test('the edge between the sides follows the pointer within its limits, the rows level and the first line under the pinned header where it is in every frame', async () => {
  const page = await wrappedUnderPin();
  const { left, top, room } = await viewBox(page);
  const before = await lineTop(page, 20);
  expect(before).toBeGreaterThan(PINNED);
  const edge = (await seam(page))!;
  expect(edge.x - left).toBeCloseTo(room / 2, 0);
  // It reaches from under the pinned header.
  expect(edge.top - top).toBeCloseTo(PINNED, 0);

  const y = top + 300;
  await page.mouse.move(edge.x, y);
  await page.mouse.down();
  // Each move is drawn, lined up and put back in its own frame, before it's painted.
  for (const x of [470, 400, 330, 300, 360, 640, 720]) {
    await page.mouse.move(left + x, y);
    expect((await sideWidths(page)).old).toBeCloseTo(x, 0);
    expect(await page.evaluate(() => window.harness.misalignment())).toBeLessThan(1);
    near([await lineTop(page, 20)], [before]);
  }
  // A quarter of the width is the least either side is drawn.
  await page.mouse.move(left + 100, y);
  expect((await sideWidths(page)).old).toBeCloseTo(room / 4, 0);
  await page.mouse.move(left + room - 20, y);
  expect((await sideWidths(page)).new).toBeCloseTo(room / 4, 0);
  await page.mouse.move(left + 700, y);
  await page.mouse.up();
  await frames(page);
  const shares = await page.evaluate(() => window.harness.shares());
  expect(shares).toHaveLength(1);
  expect(shares[0]! * room).toBeCloseTo(700, 0);
  expect((await sideWidths(page)).old).toBeCloseTo(700, 0);
  near([await lineTop(page, 20)], [before]);
});

test('`Esc` puts the edge between the sides back where the press found it, and a double-click puts the sides even', async () => {
  const page = await open('split', { wrapped: 300 });
  const { room, top } = await viewBox(page);
  await page.evaluate(() => window.harness.sides(0.4));
  await frames(page);
  expect((await sideWidths(page)).old).toBeCloseTo(0.4 * room, 0);
  const edge = (await seam(page))!;
  await page.mouse.move(edge.x, top + 300);
  await page.mouse.down();
  await page.mouse.move(edge.x + 200, top + 300);
  expect((await sideWidths(page)).old).toBeCloseTo(0.4 * room + 200, 0);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await frames(page);
  expect((await sideWidths(page)).old).toBeCloseTo(0.4 * room, 0);
  expect(await page.evaluate(() => window.harness.shares())).toEqual([]);

  await page.mouse.dblclick(edge.x, top + 300);
  await frames(page);
  expect((await sideWidths(page)).old).toBeCloseTo(room / 2, 0);
  expect(await page.evaluate(() => window.harness.shares())).toEqual([undefined]);
  expect(await page.evaluate(() => window.harness.misalignment())).toBeLessThan(1);
});

test('the sides shared anew leave the first line under the pinned header where it is, and at 480 px split evenly with no edge', async () => {
  const page = await wrappedUnderPin();
  const { room } = await viewBox(page);
  const before = await lineTop(page, 20);
  for (const share of [0.3, 0.75, undefined]) {
    await page.evaluate((to) => window.harness.sides(to), share);
    await frames(page);
    expect((await sideWidths(page)).old).toBeCloseTo((share ?? 0.5) * room, 0);
    expect(await page.evaluate(() => window.harness.misalignment())).toBeLessThan(1);
    near([await lineTop(page, 20)], [before]);
  }
  await page.evaluate(() => {
    window.harness.sides(0.3);
    window.harness.narrow(480);
  });
  await frames(page);
  const { old, new: added } = await sideWidths(page);
  expect(Math.abs(old - added)).toBeLessThan(1);
  expect(await seam(page)).toBeUndefined();
});

/** The layout drawn, the room for two sides the view says it has, and each room it said it came to. */
function drawnLayout(page: Page) {
  return page.evaluate(() => window.harness.drawn());
}

test('a side-by-side diff narrower than 480 px draws inline, and side by side again at 480, the cursor’s line staying where it is, the cursor and focus too', async () => {
  const page = await open('split', { below: 10 });
  await page.evaluate(() => window.harness.cursor(26));
  await frames(page);
  const top = await lineTop(page, 26);
  for (const [width, layout] of [
    [479, 'inline'],
    [480, 'split'],
    [400, 'inline'],
    [720, 'split'],
  ] as const) {
    await page.evaluate((wide) => window.harness.narrow(wide), width);
    await frames(page);
    expect((await drawnLayout(page)).layout).toBe(layout);
    near([await lineTop(page, 26)], [top]);
    expect(await page.evaluate(() => window.harness.cursorOnScreen())).toBe(true);
    // Focus stays in the code, in the editor drawn now.
    expect(await page.evaluate(() => document.activeElement?.closest('.cm-content') !== null)).toBe(
      true,
    );
    if (layout === 'split') {
      expect(await page.evaluate(() => window.harness.misalignment())).toBeLessThan(1);
    } else expect(await seam(page)).toBeUndefined();
  }
  // It said so each time the box crossed 480 px, and never changed what it was asked for.
  expect((await drawnLayout(page)).said).toEqual(['none', 'tight', 'none', 'tight']);
});

test('a side-by-side diff that crosses 480 px as something in it changes leaves the comment box being written in where it is', async () => {
  const page = await open('split', { wrapped: 300, below: 10 });
  await page.evaluate(() => window.harness.compose(26, 'Half a thought'));
  await frames(page);
  const box = () => page.evaluate(() => window.harness.top('.lo-diffcomposer'));
  const top = await box();
  await page.evaluate(() => {
    window.harness.narrow(400);
    window.harness.threads([{ id: 'under', line: 28, height: 60 }], true);
  });
  await frames(page);
  expect((await drawnLayout(page)).layout).toBe('inline');
  near([await box()], [top]);
});

test('a diff asked for inline where two sides are tight is inline under 900 px and side by side from there, once a window that widens keeps its width, the line at the top of the screen staying where it is', async () => {
  const page = await open('split', { below: 10 });
  await page.evaluate(() => window.harness.layout('split', 'inline'));
  await frames(page);
  const top = await lineTop(page, 20);
  for (const [width, layout] of [
    [899, 'inline'],
    [900, 'split'],
    [600, 'inline'],
  ] as const) {
    await page.evaluate((wide) => window.harness.narrow(wide), width);
    await frames(page);
    expect((await drawnLayout(page)).layout).toBe(layout);
    near([await lineTop(page, 20)], [top]);
  }
  for (const [width, layout] of [
    [960, 'split'],
    [600, 'inline'],
  ] as const) {
    await page.evaluate((wide) => window.harness.narrowWindow(wide), width);
    await expect.poll(async () => (await drawnLayout(page)).layout).toBe(layout);
    await frames(page);
    near([await lineTop(page, 20)], [top]);
  }
  // Asked for side by side there too, it is.
  await page.evaluate(() => window.harness.layout('split', 'split'));
  await frames(page);
  expect(await drawnLayout(page)).toMatchObject({ layout: 'split', room: 'tight' });
  await page.evaluate(() => window.harness.narrow(400));
  await frames(page);
  expect(await drawnLayout(page)).toMatchObject({ layout: 'inline', room: 'none' });
});

// A key pressed in the code that opens or closes a panel beside it, as `⌘⇧\` does, takes the box
// across 480 px in the frame after: the layout changes, and the cursor moves to it, though not as
// the key moved it. The editor measures the new width as the key comes, lines above the screen
// wrapping in the narrower one, and scrolls to keep its own place, which isn't the reader's scroll.
for (const [from, to] of [
  [360, 720],
  [720, 360],
] as const) {
  test(`a key that ${to > from ? 'widens' : 'narrows'} the diff across 480 px leaves the line at the top where it is, and a cursor the wheel took off screen off it`, async () => {
    const page = await open('split', { below: 10 });
    await page.evaluate((wide) => window.harness.narrow(wide), from);
    await frames(page);
    // Focus in the code, the cursor on line 26, and then the wheel takes it off screen.
    await page.evaluate(() => window.harness.cursor(26));
    await frames(page);
    await page.mouse.move(150, 300);
    await page.mouse.wheel(0, 600);
    await frames(page);
    expect(await page.evaluate(() => window.harness.cursorOnScreen())).toBe(false);
    const [first] = await onScreen(page);

    await page.evaluate((wide) => window.harness.narrowOnKey(wide), to);
    // A key nothing is bound to, the reader's all the same; and past the frames the view holds the
    // line at the top for, as a key keeps the cursor on screen for a while.
    await page.keyboard.press('F2');
    await page.evaluate(() => window.waits.frames('40 frames after the key', 40));
    expect((await drawnLayout(page)).layout).toBe(to < 480 ? 'inline' : 'split');
    near([await lineTop(page, first!.line)], [first!.top]);
    expect(await page.evaluate(() => window.harness.cursorOnScreen())).toBe(false);
  });
}

/** The page with a file whose changes have folds around them, as `harness.openFolds` draws it. */
async function openFolds(layout: DiffLayout, height?: number): Promise<Page> {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForFunction(() => 'harness' in window);
  await page.evaluate(
    ({ shown, tall }) => {
      if (tall !== undefined) window.harness.setHeight(tall);
      window.harness.openFolds(shown);
    },
    { shown: layout, tall: height },
  );
  await frames(page);
  return page;
}

for (const layout of ['split', 'inline'] as const) {
  const named = layout === 'split' ? 'side by side' : 'inline';

  test(`${named}, a jump leaves a change on screen where it is, and puts one that isn’t a quarter of the way down, on the way back too`, async () => {
    const page = await open(layout);
    const jump = async (count: number) => {
      await page.evaluate((by) => window.harness.jump(by), count);
      await frames(page);
    };
    await page.evaluate(() => window.harness.cursor(23));
    const before = await onScreen(page);
    // Line 25's change, a few rows down the screen.
    await jump(1);
    expect(await page.evaluate(() => window.harness.cursorLine())).toBe(25);
    await still(page, before);
    const height = await screenHeight(page);
    for (const [by, line] of [
      [30, 145],
      [-20, 65],
    ] as const) {
      await jump(by);
      expect(await page.evaluate(() => window.harness.cursorLine())).toBe(line);
      // Inline, the change starts with its removed line, a row above the added one.
      const removed = layout === 'inline' ? 20 : 0;
      const top = await page.evaluate(
        (text) => window.harness.textTop(text),
        `line ${line}, changed`,
      );
      expect(Math.abs(top! - removed - height / 4)).toBeLessThan(4);
      expect(await page.evaluate(() => window.harness.misalignment())).toBeLessThan(1);
    }
  });

  test(`${named}, a fold’s lines come 20 at a time from the end the cursor is nearer, the code at that end staying where it is, and go again from the change`, async () => {
    const page = await openFolds(layout, 300);
    const top = (text: string) => page.evaluate((starts) => window.harness.textTop(starts), text);
    const fold = async (how: 'open' | 'all' | 'close') => {
      await page.evaluate((as) => window.harness.fold(as), how);
      await frames(page);
      expect(await page.evaluate(() => window.harness.misalignment())).toBeLessThan(1);
    };
    // On the change, both folds beside it open, and it stays.
    await page.evaluate(() => window.harness.cursor(60));
    await frames(page);
    const change = await top('a 60, changed');
    await fold('open');
    near([await top('a 60, changed')], [change]);
    expect(await top('a 56')).toBeDefined();
    await fold('close');
    near([await top('a 60, changed')], [change]);
    expect(await top('a 56')).toBeUndefined();

    // On the fold under it, from above: its first lines come under line 63, which stays.
    for (const key of ['j', 'j', 'j', 'j']) await page.keyboard.press(key);
    await frames(page);
    const above = await top('a 63');
    await fold('open');
    near([await top('a 63')], [above]);
    expect(await top('a 64')).toBeDefined();
    await fold('close');
    near([await top('a 63')], [above]);
    expect(await top('a 64')).toBeUndefined();
  });

  for (const vim of [false, true]) {
    test(`${named}, with Vim keys ${vim ? 'on' : 'off'}, \`j\` and \`k\` cross a fold as the one row it is`, async () => {
      const page = await openFolds(layout);
      await page.evaluate((on) => {
        window.harness.vim(on);
        window.harness.cursor(63);
      }, vim);
      const line = () => page.evaluate(() => window.harness.cursorLine());
      const passed: (number | undefined)[] = [await line()];
      for (const key of ['j', 'j', 'k', 'k']) {
        await page.keyboard.press(key);
        passed.push(await line());
      }
      // The fold holds lines 64 to 136: the cursor is at whichever of its ends it came by.
      expect(passed).toEqual([63, 64, 137, 136, 63]);
    });
  }
}

test('with Vim keys on, `H` and `L` go to the first and last lines on screen, which stays where it is', async () => {
  const page = await open('split', { below: 10 });
  await page.evaluate(() => {
    window.harness.vim(true);
    window.harness.cursor(30);
  });
  await frames(page);
  const before = await onScreen(page);
  for (const key of ['Shift+H', 'Shift+L', 'Shift+H']) {
    await page.keyboard.press(key);
    await frames(page);
    await still(page, before);
  }
});

test('in a whole file, a jump leaves a line on screen where it is, and puts one that isn’t a quarter of the way down', async () => {
  const page = await openWhole();
  const jump = async (line: number) => {
    await page.evaluate((to) => window.harness.fileCursor(to), line);
    await frames(page);
  };
  const before = await onScreen(page);
  await jump(30);
  await still(page, before);
  const height = await screenHeight(page);
  for (const line of [200, 60]) {
    await jump(line);
    expect(Math.abs((await lineTop(page, line))! - height / 4)).toBeLessThan(4);
  }
});

test('a jump to a file puts its header at the top, the last one’s too, though little is under it', async () => {
  const page = await openFolds('split');
  await page.evaluate(() => window.harness.cursor(60));
  await page.evaluate(() => window.harness.jump(1, 'file'));
  await frames(page);
  const top = await page.evaluate(() =>
    window.harness.top('.cm-content[aria-label="After"] [data-path="src/b.ts"]'),
  );
  expect(Math.abs(top!)).toBeLessThan(1);
});

test('a jump’s line stays where the jump put it as the diff crosses 480 px', async () => {
  const page = await open('split', { below: 10 });
  for (const width of [400, 720]) {
    await page.evaluate((wide) => {
      window.harness.scrollTo(60);
      window.harness.narrow(wide);
    }, width);
    await frames(page);
    expect(Math.abs((await lineTop(page, 60))!)).toBeLessThan(1);
  }
});

test('a jump to a change after a scroll put a line at the top leaves the change where it is as the diff crosses 480 px, not the line the scroll put there', async () => {
  // Line 20 is put at the top, as the file tree puts a file's top there; then a jump from the menu
  // bar goes 30 changes on, off the screen.
  const page = await open('split');
  await page.evaluate(() => window.harness.jump(30));
  await frames(page);
  const change = () => page.evaluate(() => window.harness.cursorTop());
  const before = await change();
  expect(await page.evaluate(() => window.harness.cursorLine())).toBeGreaterThan(60);
  await page.evaluate(() => window.harness.narrow(400));
  await frames(page);
  near([await change()], [before]);
});

test('a diff asked for side by side while too narrow stays inline until it’s 480 px, and one asked for inline stays inline', async () => {
  const page = await open('inline', { below: 10 });
  await page.evaluate(() => window.harness.narrow(400));
  await frames(page);
  expect(await drawnLayout(page)).toMatchObject({ layout: 'inline', room: 'none' });
  await page.evaluate(() => window.harness.layout('split'));
  await frames(page);
  expect((await drawnLayout(page)).layout).toBe('inline');
  await page.evaluate(() => window.harness.narrow(600));
  await frames(page);
  expect(await drawnLayout(page)).toMatchObject({ layout: 'split', room: 'tight' });
  await page.evaluate(() => {
    window.harness.layout('inline');
    window.harness.narrow(400);
  });
  await frames(page);
  await page.evaluate(() => window.harness.narrow(600));
  await frames(page);
  expect((await drawnLayout(page)).layout).toBe('inline');
});

test('a row the new side alone has, first under the pinned header, stays where it is as the sides are shared anew, with focus on the old side', async () => {
  // New line 20 is the first of six the old side doesn't have, and old line 20 comes after them.
  const page = await open('split', { wrapped: 300, below: PINNED + 10, added: 6 });
  const { top } = await viewBox(page);
  // A click on old code on screen gives the old side focus, and moves nothing.
  const old = await page.locator('.cm-editor[data-side="old"] .cm-content').boundingBox();
  await page.mouse.click(old!.x + 40, top + 400);
  await frames(page);
  const first = () => page.evaluate(() => window.harness.textTop('added 1 '));
  const before = await first();
  expect(before).toBeCloseTo(PINNED + 10, 0);
  for (const share of [0.3, 0.7]) {
    await page.evaluate((to) => window.harness.sides(to), share);
    await frames(page);
    near([await first()], [before]);
    expect(await page.evaluate(() => window.harness.misalignment())).toBeLessThan(1);
  }
});

test('over the end of 3,000 lines the new side alone has, the wheel moves what’s on screen as far as it turns, both ways, the sides level', async () => {
  const page = await open('split', { added: 3000 });
  // The lines after them, line 20 at the top.
  await page.evaluate(() => window.harness.scrollTo(3020));
  await frames(page);
  const { top } = await viewBox(page);
  const before = await lineTop(page, 22);
  expect(before).toBeGreaterThan(0);
  const wheel = async (by: number) => {
    await wheelBy(page, by, top + 200);
    expect(await page.evaluate(() => window.harness.misalignment())).toBeLessThan(1);
  };
  await wheel(-300);
  near([await lineTop(page, 22)], [before! + 300]);
  // On until no line both sides have is drawn, each step within what's drawn off screen, and back.
  for (let step = 0; step < 8; step += 1) await wheel(-400);
  expect(await lineTop(page, 22)).toBeUndefined();
  for (let step = 0; step < 8; step += 1) await wheel(400);
  near([await lineTop(page, 22)], [before! + 300]);
  await wheel(300);
  near([await lineTop(page, 22)], [before]);
});

test('a change of layout leaves the cursor’s line where it is, twenty times over, or, with the cursor off screen, the first line there, or the one a comment box being written in is under', async () => {
  // Lines that wrap, whose heights the editor guesses until it draws them.
  const page = await open('split', { wrapped: 300 });
  await page.evaluate(() => window.harness.cursor(120));
  await frames(page);
  const top = await lineTop(page, 120);
  near(
    await relaid(page, 'split', 120, 20),
    Array.from({ length: 20 }, () => top),
  );

  await page.mouse.move(400, 300);
  await page.mouse.wheel(0, 2000);
  await expect.poll(() => page.evaluate(() => window.harness.cursorOnScreen())).toBe(false);
  await frames(page);
  // On until the first line there is one that didn't change, however tall those above it are.
  const [next] = await onScreen(page);
  await page.mouse.wheel(0, next!.top - 10);
  await expect.poll(() => lineTop(page, next!.line)).toBeLessThan(11);
  await frames(page);
  const [first, second] = await onScreen(page);
  near(await relaid(page, 'split', first!.line, 2), [first!.top, first!.top]);

  await page.evaluate((at) => window.harness.compose(at, 'Half a thought'), second!.line);
  await frames(page);
  const before = await lineTop(page, second!.line);
  near(await relaid(page, 'split', second!.line, 2), [before, before]);
});

test('by the top of the diff, where the scroll can’t keep the cursor’s line where it is, a change of layout and back leaves it where it was', async () => {
  const page = await open('inline');
  await page.evaluate(() => window.harness.cursor(12));
  await frames(page);
  await page.mouse.move(400, 300);
  await page.mouse.wheel(0, -2000);
  await expect.poll(() => lineTop(page, 1)).toBeGreaterThan(0);
  await frames(page);
  const top = await lineTop(page, 12);
  const [there, back] = await relaid(page, 'inline', 12, 2);
  expect(there!).toBeLessThan(top! - 1);
  near([back], [top]);
});

test('what’s drawn under the edge between the sides keeps the pointer and the press, even arriving under a pointer at rest, and code gives them to the edge', async () => {
  const page = await open('split');
  const { top } = await viewBox(page);
  // Under an old line, the thread reaches the edge, on its left.
  const under = [{ id: 'under', line: 24, height: 80, side: 'old' as const }];
  await page.evaluate((given) => window.harness.threads(given, true), under);
  await drawn(page, ['under']);
  const x = (await seam(page))!.x - 2;
  const thread = await page.evaluate(() => {
    const block = document.querySelector('[data-thread-id="under"]')!.closest('.lo-diffthread')!;
    const rect = block.getBoundingClientRect();
    return (rect.top + rect.bottom) / 2;
  });
  const code = top + (await lineTop(page, 30))! + 5;
  /** Whether the edge is drawn under the pointer at `y`, and the cursor there. */
  const pointedAt = (y: number) =>
    page.evaluate(
      ({ across, down }) => {
        const pointed = document.elementFromPoint(across, down)!;
        return {
          near: document.querySelector('.lo-diffseam > .splitter')!.classList.contains('is-near'),
          cursor: getComputedStyle(pointed).cursor,
        };
      },
      { across: x, down: y },
    );
  await page.mouse.move(x, code);
  expect(await pointedAt(code)).toEqual({ near: true, cursor: 'col-resize' });
  // Over the thread, the thread keeps the pointer.
  await page.mouse.move(x, thread);
  expect((await pointedAt(thread)).near).toBe(false);
  expect((await pointedAt(thread)).cursor).not.toBe('col-resize');

  // The thread goes, and comes back under the pointer at rest: the press is the thread's, and
  // nothing drags.
  await page.evaluate(() => window.harness.threads([], true));
  await drawn(page, []);
  await page.evaluate((given) => window.harness.threads(given, true), under);
  await drawn(page, ['under']);
  await page.evaluate(() => {
    const pressed: string[] = [];
    Reflect.set(window, 'loPressed', pressed);
    document.addEventListener(
      'pointerdown',
      (event) => {
        const target = event.target instanceof Element ? event.target : null;
        pressed.push(target?.closest('.lo-diffthread') ? 'thread' : (target?.className ?? ''));
      },
      { capture: true },
    );
  });
  await page.mouse.down();
  await page.mouse.move(x - 40, thread);
  await page.mouse.up();
  const pressed = await page.evaluate(() => {
    const kept: unknown = Reflect.get(window, 'loPressed');
    return Array.isArray(kept) ? kept.map(String) : [];
  });
  expect(pressed).toEqual(['thread']);
  expect(await page.evaluate(() => window.harness.shares())).toEqual([]);

  // Over code, a press is the edge's, and drags it.
  await page.mouse.move(x, code);
  await page.mouse.down();
  await page.mouse.move(x - 40, code, { steps: 2 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.harness.shares())).toHaveLength(1);
});

test('after a press on the edge between the sides, a key on a comment box’s button still clicks it', async () => {
  const page = await open('split');
  const { top } = await viewBox(page);
  await page.evaluate(() => window.harness.compose(24));
  await frames(page);
  const x = (await seam(page))!.x;
  const code = top + (await lineTop(page, 30))! + 5;
  await page.mouse.move(x, code);
  await page.mouse.down();
  await page.mouse.move(x - 40, code, { steps: 2 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.harness.shares())).toHaveLength(1);
  // A button in the box's foot, as the app draws there, with focus.
  await page.evaluate(() => {
    const button = document.createElement('button');
    button.textContent = 'Close';
    const clicks: number[] = [];
    Reflect.set(window, 'loClicks', clicks);
    button.addEventListener('click', (event) => clicks.push(event.detail));
    document.querySelector('.lo-diffcomposer__foot')!.append(button);
    button.focus();
  });
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await page.evaluate(() =>
    document.querySelector<HTMLButtonElement>('.lo-diffcomposer__foot button')!.click(),
  );
  const clicks = await page.evaluate(() => {
    const kept: unknown = Reflect.get(window, 'loClicks');
    return Array.isArray(kept) ? kept.map(Number) : [];
  });
  expect(clicks).toEqual([0, 0, 0]);
});

test('a text selection dragged across the edge between the sides doesn’t draw it, and at rest there after, it does', async () => {
  const page = await open('split');
  const { top } = await viewBox(page);
  const x = (await seam(page))!.x;
  const code = top + (await lineTop(page, 30))! + 5;
  /** Whether the edge is drawn under the pointer, and the view says which cursor it shows. */
  const shown = () =>
    page.evaluate(() => ({
      near: document.querySelector('.lo-diffseam > .splitter')!.classList.contains('is-near'),
      seam: document.querySelector<HTMLElement>('.lo-diffview')!.dataset.loSeam,
    }));
  await page.mouse.move(x - 120, code);
  await page.mouse.down();
  await page.mouse.move(x, code, { steps: 4 });
  expect(await shown()).toEqual({ near: false, seam: undefined });
  await page.mouse.move(x + 60, code + 20, { steps: 2 });
  await page.mouse.move(x, code, { steps: 2 });
  expect(await shown()).toEqual({ near: false, seam: undefined });
  await page.mouse.up();
  expect(await shown()).toEqual({ near: true, seam: 'col' });
  expect(await page.evaluate(() => window.harness.shares())).toEqual([]);
});

test('a drag whose view goes out of sight keeps a share of the width it began at, never one that isn’t a number', async () => {
  const page = await open('split', { wrapped: 300 });
  const { left, top, room } = await viewBox(page);
  const edge = (await seam(page))!;
  await page.mouse.move(edge.x, top + 300);
  await page.mouse.down();
  await page.mouse.move(left + 400, top + 300, { steps: 2 });
  await page.evaluate(() => {
    document.getElementById('root')!.style.display = 'none';
  });
  await page.mouse.move(left + 420, top + 300);
  await page.mouse.up();
  const shares = await page.evaluate(() => window.harness.shares());
  for (const share of shares) expect(share === undefined || Number.isFinite(share)).toBe(true);
  await page.evaluate(() => {
    document.getElementById('root')!.style.display = '';
  });
  await frames(page);
  const { old } = await sideWidths(page);
  expect(old).toBeCloseTo((shares.at(-1) ?? 0.5) * room, 0);
});

test('the sides let go at even keep no share, as the default', async () => {
  const page = await open('split', { wrapped: 300 });
  const { top, room } = await viewBox(page);
  await page.evaluate(() => window.harness.sides(0.4));
  await frames(page);
  const { old } = await sideWidths(page);
  const from = Math.round((await seam(page))!.x);
  await page.mouse.move(from, top + 300);
  await page.mouse.down();
  await page.mouse.move(from + 60, top + 300);
  await page.mouse.move(from + (room / 2 - old), top + 300);
  await page.mouse.up();
  await frames(page);
  expect(await page.evaluate(() => window.harness.shares())).toEqual([undefined]);
  expect((await sideWidths(page)).old).toBeCloseTo(room / 2, 0);
});

test('a line less than a pixel short of the pinned header’s foot stays where it is as the sides are shared anew, again and again', async () => {
  const page = await open('split', { wrapped: 300, below: PINNED - 0.5 });
  const before = await lineTop(page, 20);
  expect(before).toBeGreaterThan(PINNED - 1);
  expect(before).toBeLessThan(PINNED);
  // On a screen that scrolls by whole pixels, each share draws it a fraction of one off where it's
  // held, and no more: steps one after another don't walk it past a pixel short, onto the next line.
  for (const share of [0.3, 0.7, 0.4, 0.6]) {
    await page.evaluate((to) => window.harness.sides(to), share);
    await frames(page);
    const after = await lineTop(page, 20);
    expect(Math.abs(after! - before!), JSON.stringify({ share, before, after })).toBeLessThan(1);
  }
});

test('threads and a comment box on screen stay level with their lines as the sides are shared anew', async () => {
  // Tall enough that the box, which has focus, stays on screen however its side wraps: one that
  // would run past the foot is brought back on screen, as a box is whenever its view's width changes.
  const page = await open('split', { wrapped: 300, below: PINNED + 10, height: 1000 });
  await page.evaluate(() =>
    window.harness.compose(21, 'a comment that wraps as its box narrows '.repeat(3), 'old'),
  );
  await frames(page);
  await page.evaluate((below) => {
    window.harness.scrollTo(20, below);
    window.harness.threads(
      [
        { id: 'old', line: 20, height: 40, side: 'old' },
        { id: 'new', line: 20, height: 60 },
      ],
      true,
    );
  }, PINNED + 10);
  await drawn(page, ['old', 'new']);
  await frames(page);
  const before = await lineTop(page, 20);
  expect(before).toBeCloseTo(PINNED + 10, 0);
  /** How far below its line's top each thread and the box start. */
  const gaps = () =>
    page.evaluate(() =>
      (
        [
          ['[data-thread-id="old"]', 'old', 'line 20 '],
          ['[data-thread-id="new"]', 'new', 'line 20 '],
          ['.lo-diffcomposer', 'old', 'line 21 '],
        ] as const
      ).map(([selector, side, text]) => {
        const found = document.querySelector(selector);
        const line = [
          ...document.querySelectorAll(`.cm-editor[data-side="${side}"] .cm-line`),
        ].find((each) => each.textContent?.startsWith(text));
        if (!found || !line) return Number.NaN;
        return found.getBoundingClientRect().top - line.getBoundingClientRect().top;
      }),
    );
  for (const share of [0.3, 0.7, undefined]) {
    await page.evaluate((to) => window.harness.sides(to), share);
    await frames(page);
    expect(await page.evaluate(() => window.harness.misalignment())).toBeLessThan(1);
    near([await lineTop(page, 20)], [before]);
    // Each is still drawn under its line, however tall the line now wraps.
    for (const gap of await gaps()) expect(gap).toBeGreaterThan(0);
  }
  const [box] = await boxesOn(page);
  expect(box!.whole).toBe(true);
});

test('a box on a side narrower than a box may be takes both sides, and one on a wide side keeps to it', async () => {
  const page = await open('split');
  await page.evaluate(() => window.harness.sides(0.25));
  // Until the sides are drawn anew, the first line under the pinned header is held where it is, so a
  // box opened above it would come partly under that header.
  await frames(page);
  await page.evaluate(() => window.harness.compose(22, '', 'old'));
  await frames(page);
  const [spanned] = await boxesOn(page);
  expect(spanned!.width).toBeGreaterThan(700);
  expect(spanned!.whole).toBe(true);
  await page.evaluate(() => window.harness.sides(0.75));
  await frames(page);
  const [kept] = await boxesOn(page);
  expect(kept!.width).toBeLessThan(700);
});

// Picking lines with the `+` ---------------------------------------------------------------------

/** The page with two files to pick lines in, as `harness.openPicking` draws them. */
async function openPicking(layout: DiffLayout, unknown = false): Promise<Page> {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForFunction(() => 'harness' in window);
  await page.evaluate(([shown, later]) => window.harness.openPicking(shown, later), [
    layout,
    unknown,
  ] as const);
  await frames(page);
  return page;
}

/** The text of the line the caret is on. */
function cursorText(page: Page): Promise<string | null | undefined> {
  return page.evaluate(() => {
    const node = document.getSelection()?.anchorNode;
    const element = node instanceof Element ? node : node?.parentElement;
    return element?.closest('.cm-line')?.textContent;
  });
}

/** The middle of the row `text` is drawn on in `editor` ("Before", "After" or "Changes"). */
async function rowOf(page: Page, editor: string, text: string): Promise<{ x: number; y: number }> {
  const row = await page.evaluate(
    ([label, words]) => {
      const content = document.querySelector(`.cm-content[aria-label="${label}"]`)!;
      const line = [...content.querySelectorAll('.cm-line')].find(
        (each) => each.textContent === words,
      );
      if (!line) return undefined;
      const { left, top, height } = line.getBoundingClientRect();
      return { x: left + 40, y: top + height / 2 };
    },
    [editor, text] as const,
  );
  if (!row) throw new Error(`No row says ${text} in ${editor}`);
  return row;
}

/** Brings the `+` to the row `text` is drawn on in `editor`: the middle of the `+`. */
async function plusAt(page: Page, editor: string, text: string): Promise<{ x: number; y: number }> {
  const row = await rowOf(page, editor, text);
  await page.mouse.move(row.x, row.y);
  await frames(page);
  const add = page.locator('.lo-gutteradd');
  await expect(add).toBeVisible();
  const box = (await add.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Moves a pointer held down to the row `text` is drawn on in `editor`, a frame drawn after it. */
async function dragTo(page: Page, editor: string, text: string): Promise<void> {
  const row = await rowOf(page, editor, text);
  await page.mouse.move(row.x, row.y, { steps: 6 });
  await frames(page);
}

/** What's picked in each editor, what the tip by the pointer says, and what was commented on. */
function picking(page: Page) {
  return page.evaluate(() => ({
    picked: window.harness.picked(),
    tip: document.querySelector('.lo-picktip:not([hidden])')?.textContent ?? undefined,
    commented: window.harness.commented(),
  }));
}

for (const [editor, side, opposite, last] of [
  ['After', 'new', 'Before', 'a 50, changed'],
  ['Before', 'old', 'After', 'a 50'],
] as const) {
  test(`side by side, a drag from the \`+\` in the ${side} column over a fold picks that column’s lines, says them by the pointer, holds at the last line that takes a comment, and comments on them let go`, async () => {
    const page = await openPicking('split');
    await plusAt(page, editor, 'a 5');
    await page.mouse.down();
    await dragTo(page, editor, last);
    const removed = side === 'old' ? ', removed' : '';
    const changed = side === 'new' ? 'a 6, changed' : 'a 6';
    const crossed = ['a 5', changed, 'a 7', 'a 8', 'a 9', 'a 47', 'a 48', 'a 49', last];
    let now = await picking(page);
    // The fold's lines are its own, and the other column has none.
    expect(now.picked[editor]).toEqual(crossed);
    expect(now.picked[opposite]).toEqual([]);
    expect(now.tip).toBe(`Lines 5–50${removed}`);
    expect(now.commented).toEqual([]);

    // Into the next file, the end holds at this one's last line that takes one.
    await dragTo(page, editor, 'b 2');
    now = await picking(page);
    expect(now.picked[editor]).toEqual([...crossed, 'a 51', 'a 52', 'a 53']);
    expect(now.tip).toBe(`Lines 5–53${removed}`);

    // Back on the fold between the hunks, it holds at the line before it, nearer the start.
    const fold = await page.evaluate((label) => {
      const content = document.querySelector(`.cm-content[aria-label="${label}"]`)!;
      const between = content.querySelectorAll('.lo-collapsed')[1]!;
      const { top, height } = between.getBoundingClientRect();
      return top + height / 2;
    }, editor);
    await page.mouse.move((await rowOf(page, editor, 'a 9')).x, fold, { steps: 4 });
    await frames(page);
    now = await picking(page);
    expect(now.picked[editor]).toEqual(crossed.slice(0, 5));
    expect(now.tip).toBe(`Lines 5–9${removed}`);

    await page.mouse.up();
    await frames(page);
    now = await picking(page);
    expect(now.commented).toEqual([{ kind: 'line', at: { file: 'a', side, from: 5, to: 9 } }]);
    expect(now.tip).toBeUndefined();
    expect(now.picked[editor]).toEqual([]);
  });
}

test('`Esc` drops a drag from the `+`, which then comments on nothing; a click comments on its line, and Shift with it on the lines from the cursor’s', async () => {
  const page = await openPicking('split');
  await plusAt(page, 'After', 'a 5');
  await page.mouse.down();
  await dragTo(page, 'After', 'a 8');
  expect((await picking(page)).picked.After).toEqual(['a 5', 'a 6, changed', 'a 7', 'a 8']);
  await page.keyboard.press('Escape');
  await frames(page);
  let now = await picking(page);
  expect(now.picked.After).toEqual([]);
  expect(now.tip).toBeUndefined();
  await page.mouse.up();
  await frames(page);
  expect((await picking(page)).commented).toEqual([]);

  const at = await plusAt(page, 'After', 'a 8');
  await page.mouse.click(at.x, at.y);
  now = await picking(page);
  expect(now.commented).toEqual([{ kind: 'line', at: { file: 'a', side: 'new', line: 8 } }]);

  // The cursor on line 7, Shift and a click on line 49's `+` comment on lines 7–49.
  await page.mouse.click(
    (await rowOf(page, 'After', 'a 7')).x,
    (await rowOf(page, 'After', 'a 7')).y,
  );
  const far = await plusAt(page, 'After', 'a 49');
  await page.keyboard.down('Shift');
  await page.mouse.click(far.x, far.y);
  await page.keyboard.up('Shift');
  expect((await picking(page)).commented.at(-1)).toEqual({
    kind: 'line',
    at: { file: 'a', side: 'new', from: 7, to: 49 },
  });
});

test('a line’s number comments on it, by a click or a drag, and the `+` beside it covers neither the number nor a thread’s mark', async () => {
  const page = await openPicking('split');
  /** The middle of the number beside the row `text` is drawn on, after the pointer comes to it. */
  const numberAt = async (text: string): Promise<{ x: number; y: number }> => {
    const { y } = await rowOf(page, 'After', text);
    const x = await page.evaluate(() => {
      const editor = document
        .querySelector('.cm-content[aria-label="After"]')!
        .closest('.cm-editor');
      const { left, width } = editor!.querySelector('.cm-lineNumbers')!.getBoundingClientRect();
      return left + width / 2;
    });
    await page.mouse.move(x, y);
    await frames(page);
    return { x, y };
  };
  const plus = page.locator('.lo-gutteradd__plus');

  let at = await numberAt('a 5');
  expect((await plus.boundingBox())!.x).toBeGreaterThan(at.x);
  await page.mouse.click(at.x, at.y);
  expect((await picking(page)).commented).toEqual([
    { kind: 'line', at: { file: 'a', side: 'new', line: 5 } },
  ]);

  at = await numberAt('a 7');
  await page.mouse.down();
  await page.mouse.move(at.x, (await rowOf(page, 'After', 'a 9')).y, { steps: 6 });
  await frames(page);
  expect((await picking(page)).tip).toBe('Lines 7–9');
  await page.mouse.up();
  expect((await picking(page)).commented.at(-1)).toEqual({
    kind: 'line',
    at: { file: 'a', side: 'new', from: 7, to: 9 },
  });

  // Beside a thread's mark, which takes its own clicks.
  await page.evaluate(() => window.harness.markedThreads([{ id: 't', line: 8 }]));
  await frames(page);
  at = await numberAt('a 8');
  await expect(plus).toBeHidden();
  await page.mouse.click(at.x, at.y);
  expect((await picking(page)).commented.at(-1)).toMatchObject({
    kind: 'line',
    at: { file: 'a', side: 'new', line: 8 },
  });
});

test('inline, a drag from the `+` keeps to its first line’s side, the other side’s lines left out', async () => {
  const page = await openPicking('inline');
  await plusAt(page, 'Changes', 'a 6');
  await page.mouse.down();
  await dragTo(page, 'Changes', 'a 50, changed');
  let now = await picking(page);
  // From a removed line, the end rests on the removed line before the added one it's on.
  expect(now.picked.Changes).toEqual(['a 6', 'a 7', 'a 8', 'a 9', 'a 47', 'a 48', 'a 49', 'a 50']);
  expect(now.tip).toBe('Lines 6–50, removed');
  await page.mouse.up();
  await frames(page);

  await plusAt(page, 'Changes', 'a 6, changed');
  await page.mouse.down();
  await dragTo(page, 'Changes', 'a 4');
  now = await picking(page);
  expect(now.picked.Changes).toEqual(['a 4', 'a 5', 'a 6, changed']);
  expect(now.tip).toBe('Lines 4–6');
  await page.mouse.up();
  expect((await picking(page)).commented).toEqual([
    { kind: 'line', at: { file: 'a', side: 'old', from: 6, to: 50 } },
    { kind: 'line', at: { file: 'a', side: 'new', from: 4, to: 6 } },
  ]);
});

/** New line `line`, as the comment command runs on it. */
function onLine(line: number) {
  return { kind: 'line', at: { file: 'a', side: 'new', line } };
}

test('in a block of code on a page, a line’s number and the `+` beside it comment on the line, a drag from there on the lines of its side it crosses, and Shift with a click on those from the cursor’s', async () => {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForFunction(() => 'harness' in window);
  await page.evaluate(() => window.harness.openExcerpt('between'));
  await frames(page);
  await wheelBy(page, 200);
  const block = 'src/a.ts';
  const add = page.locator('.lo-gutteradd');

  let at = await plusAt(page, block, 'line 24');
  // Over the line's number, and as tall as the line.
  const number = await page.evaluate(() => {
    const numbers = document.querySelectorAll('.lo-inlinenumbers--new .cm-gutterElement');
    const beside = [...numbers].find((each) => each.textContent === '24')!;
    const { left, top, height } = beside.getBoundingClientRect();
    return { left, top, height };
  });
  const box = (await add.boundingBox())!;
  expect(box.x).toBeLessThanOrEqual(number.left);
  expect(box.y).toBeCloseTo(number.top, 0);
  expect(box.height).toBeCloseTo(number.height, 0);
  await page.mouse.click(at.x, at.y);
  expect((await picking(page)).commented).toEqual([onLine(24)]);
  await expect(add).toBeHidden();

  // From new line 26 to 29, over the old line 29 that changed.
  at = await plusAt(page, block, 'line 26');
  await page.mouse.down();
  await dragTo(page, block, 'line 29, changed');
  let now = await picking(page);
  expect(now.picked[block]).toEqual(['line 26', 'line 27', 'line 28', 'line 29, changed']);
  expect(now.tip).toBe('Lines 26–29');
  await page.mouse.up();
  await frames(page);
  now = await picking(page);
  expect(now.commented.at(-1)).toEqual({
    kind: 'line',
    at: { file: 'a', side: 'new', from: 26, to: 29 },
  });
  expect(now.picked[block]).toEqual([]);

  // The cursor is on line 22, whose thread's mark takes the `+`'s place, and not its number's.
  at = await plusAt(page, block, 'line 27');
  await page.keyboard.down('Shift');
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up('Shift');
  expect((await picking(page)).commented.at(-1)).toEqual({
    kind: 'line',
    at: { file: 'a', side: 'new', from: 22, to: 27 },
  });
  at = await plusAt(page, block, 'line 22');
  await expect(page.locator('.lo-gutteradd__plus')).toBeHidden();
  await page.mouse.click(at.x, at.y);
  expect((await picking(page)).commented.at(-1)).toMatchObject(onLine(22));
});

test('a drag from the `+` held near the foot of the pane scrolls it under a still pointer, the end following to the last line that takes a comment, with no tip until the lines that do are known, and then one', async () => {
  const page = await openPicking('split', true);
  await page.evaluate(() => window.harness.setHeight(300));
  await frames(page);
  await plusAt(page, 'After', 'a 5');
  await page.mouse.down();
  const foot = await page.evaluate(
    () => document.querySelector('.lo-diffview')!.getBoundingClientRect().bottom,
  );
  await page.mouse.move((await rowOf(page, 'After', 'a 5')).x, foot - 8, { steps: 6 });
  // Not known yet, the end holds on any line the column draws, and no tip says them.
  await expect
    .poll(async () => (await picking(page)).picked.After?.at(-1), { timeout: 5000 })
    .toBe('a 53');
  expect((await picking(page)).tip).toBeUndefined();
  const scrolled = await page.evaluate(() => document.querySelector('.lo-diffview')!.scrollTop);
  expect(scrolled).toBeGreaterThan(0);
  // Once they're known, the tip says them under the pointer held still, the end where a comment
  // can go.
  await page.evaluate(() => window.harness.know());
  await frames(page);
  expect((await picking(page)).tip).toBe('Lines 5–53');
  await page.mouse.up();
  expect((await picking(page)).commented).toEqual([
    { kind: 'line', at: { file: 'a', side: 'new', from: 5, to: 53 } },
  ]);
});

test('a right-click inside lines selected gives the menu the line and column clicked, and the lines selected for the commands that comment', async () => {
  const page = await openPicking('split');
  const seven = await rowOf(page, 'After', 'a 7');
  // The cursor at line 7's start, then selected to line 9's: lines 7 and 8.
  await page.mouse.click(seven.x - 39, seven.y);
  for (const key of ['Shift+ArrowDown', 'Shift+ArrowDown']) await page.keyboard.press(key);
  await page.mouse.click(seven.x - 30, seven.y, { button: 'right' });
  const [menu] = await page.evaluate(() => window.harness.menus());
  expect(menu).toMatchObject({
    kind: 'line',
    at: { file: 'a', side: 'new', line: 7 },
    selected: { file: 'a', side: 'new', from: 7, to: 8 },
  });
  // What acts on a word, as Show definition, has the one clicked.
  expect(menu && 'at' in menu && 'column' in menu.at).toBe(true);
});

test('Shift alone leaves the `+` where it is, and a key a command takes after it takes the `+` away', async () => {
  const page = await openPicking('split');
  const seven = await rowOf(page, 'After', 'a 7');
  await page.mouse.click(seven.x, seven.y);
  await plusAt(page, 'After', 'a 8');
  const add = page.locator('.lo-gutteradd');
  await page.keyboard.press('Shift');
  await frames(page);
  await expect(add).toBeVisible();
  // `c`, which the key listener takes for Comment before the view hears it.
  await page.keyboard.press('c');
  await frames(page);
  expect((await picking(page)).commented).toHaveLength(1);
  await expect(add).toBeHidden();
});

/** What's out of sight of what a key at the cursor acts on, if anything is, as the view says. */
function awayIn(page: Page) {
  return page.evaluate(() => window.harness.away());
}

/** Scrolls the page by `by`, with the wheel, the pointer `y` down it. */
async function wheelBy(page: Page, by: number, y = 100): Promise<void> {
  await page.mouse.move(150, y);
  await page.mouse.wheel(0, by);
  await frames(page);
}

/**
 * Brings the cursor's line, or its thread, back in sight, as the first press of a key on it does, and
 * says whether anything moved for that.
 */
async function bringBack(page: Page, what: 'line' | 'thread'): Promise<boolean | undefined> {
  const moved = await page.evaluate((back) => window.harness.bringBack(back), what);
  await frames(page);
  return moved;
}

test('each file’s header that a jump puts at the top is in sight, wherever in a pixel the scroll leaves it, and `c` comments on it', async () => {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForFunction(() => 'harness' in window);
  await page.evaluate(() => window.harness.openMany(25));
  await frames(page);
  const files = Array.from({ length: 24 }, (_, index) => `${index + 2}`);
  const tops: number[] = [];
  const away: string[] = [];
  for (const file of files) {
    await page.evaluate(() => window.harness.jump(1, 'file'));
    await frames(page);
    if (await awayIn(page)) away.push(file);
    await page.keyboard.press('c');
    const header = `.cm-content[aria-label="After"] [data-path="src/${file}.ts"]`;
    tops.push((await page.evaluate((at) => window.harness.top(at), header))!);
  }
  // Some are a little over the top, and some a little under it.
  expect(tops.filter((top) => Math.abs(top) >= 1)).toEqual([]);
  expect(Math.min(...tops)).toBeLessThan(0);
  expect(away).toEqual([]);
  const { commented } = await picking(page);
  expect(commented).toEqual(files.map((file) => ({ kind: 'header', file, side: 'new' })));
});

test('`c` on a line that something covers comments at once where that’s as far as the line comes', async () => {
  const page = await openPicking('split');
  await page.evaluate(() => {
    window.harness.setHeight(200);
    window.harness.cursor(7);
  });
  await frames(page);
  await page.evaluate(() => window.harness.cover(true));
  expect((await awayIn(page))?.line).toBe(true);
  await page.keyboard.press('c');
  expect((await picking(page)).commented).toHaveLength(1);
});

test('with the cursor scrolled out of sight, `c` brings its line back, and comments only once it’s on screen, whatever of its thread’s card is', async () => {
  const page = await openPicking('split');
  const wheel = async () => {
    await wheelBy(page, 260);
    expect(await page.evaluate(() => window.harness.cursorOnScreen())).toBe(false);
  };
  const comment = async () => {
    await page.keyboard.press('c');
    await frames(page);
    return (await picking(page)).commented.length;
  };
  await page.evaluate(() => {
    window.harness.setHeight(200);
    window.harness.cursor(7);
  });
  await frames(page);
  await wheel();
  expect(await comment()).toBe(0);
  expect(await page.evaluate(() => window.harness.cursorOnScreen())).toBe(true);
  expect(await comment()).toBe(1);
  // Under a thread taller than the screen, the line is gone and its card isn't.
  await page.evaluate(() => window.harness.threads([{ id: 't', line: 7, height: 900 }], true));
  await drawn(page, ['t']);
  await wheel();
  expect(await awayIn(page)).toEqual({ line: true, thread: false, file: 'a' });
  expect(await comment()).toBe(1);
  expect(await page.evaluate(() => window.harness.cursorOnScreen())).toBe(true);
  expect(await comment()).toBe(2);
});

test('a thread is in sight while some of its own card can be seen, not only the header it’s under pinned over the last of it', async () => {
  const page = await openPicking('split');
  await page.evaluate(() => {
    window.harness.setHeight(200);
    window.harness.threads([{ id: 't', height: 120 }], true);
    window.harness.showThread('t');
  });
  await drawn(page, ['t']);
  expect(await awayIn(page)).toBeUndefined();
  // The card's last few pixels are under the pinned header.
  await wheelBy(page, 125);
  expect((await page.evaluate(() => window.harness.pinned()))?.path).toBe('src/a.ts');
  expect(await awayIn(page)).toEqual({ line: false, thread: true, file: undefined });
  expect(await bringBack(page, 'thread')).toBe(true);
  expect(await awayIn(page)).toBeUndefined();
  // Behind something over the diff, neither can be seen. The file is still the one on screen.
  await page.evaluate(() => window.harness.cover(true));
  expect(await awayIn(page)).toEqual({ line: true, thread: true, file: undefined });
  expect(await bringBack(page, 'thread')).toBe(false);
  await page.evaluate(() => window.harness.cover(false));
  expect(await awayIn(page)).toBeUndefined();
});

test('beside lines, with a file’s last line gone and its thread’s popover hanging over the next file, each key goes by what it acts on: the line, the thread, or the file the tree names', async () => {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForFunction(() => 'harness' in window);
  await page.evaluate(() => {
    window.harness.setHeight(300);
    window.harness.openDeleted();
    window.harness.threadsMode('beside');
    window.harness.markedThreads([{ id: 't', file: 'b', line: 60 }]);
  });
  await frames(page);
  await page.evaluate(() => window.harness.showThread('t'));
  await expect(page.locator('.lo-threadpop [data-thread-id="t"]')).toBeVisible();
  await frames(page);
  expect(await awayIn(page)).toBeUndefined();
  await page.evaluate(() => window.harness.headerAt('src/c.ts', -2));
  await frames(page);
  await expect(page.locator('.lo-threadpop [data-thread-id="t"]')).toBeInViewport();
  expect(await awayIn(page)).toEqual({ line: true, thread: false, file: 'c' });
  expect(await page.evaluate(() => window.harness.keysOn())).toEqual({
    key: 'c',
    tree: 'c',
    away: 'c',
  });
  // Off the screen as well, each comes back for its own key.
  await wheelBy(page, 400);
  expect(await awayIn(page)).toEqual({ line: true, thread: true, file: 'c' });
  expect(await bringBack(page, 'thread')).toBe(true);
  expect((await awayIn(page))?.thread ?? false).toBe(false);
  await wheelBy(page, 600);
  expect(await bringBack(page, 'line')).toBe(true);
  expect(await awayIn(page)).toBeUndefined();
});

test('asked while a jump’s line is on its way, the view says it’s in sight, and scrolls nothing before the frame that shows it', async () => {
  const page = await open('split', { height: 300 });
  const asked = await page.evaluate(() => {
    const box = document.querySelector('.lo-diffview')!;
    window.harness.cursor(200);
    const before = box.scrollTop;
    return { away: window.harness.away(), scrolled: box.scrollTop - before };
  });
  expect(asked).toEqual({ away: undefined, scrolled: 0 });
  await frames(page);
  expect(await page.evaluate(() => window.harness.cursorOnScreen())).toBe(true);
});

test('in a whole file, a key on the cursor’s line brings it back first when it can’t be seen', async () => {
  const page = await openWhole(200);
  await page.evaluate(() => window.harness.fileCursor(26));
  await frames(page);
  expect(await awayIn(page)).toBeUndefined();
  await wheelBy(page, 400);
  expect(await awayIn(page)).toEqual({ line: true, thread: false, file: undefined });
  expect(await bringBack(page, 'line')).toBe(true);
  expect(await lineTop(page, 26)).toBeGreaterThanOrEqual(0);
  expect(await awayIn(page)).toBeUndefined();
  await page.evaluate(() => window.harness.cover(true));
  expect(await awayIn(page)).toEqual({ line: true, thread: false, file: undefined });
  expect(await bringBack(page, 'line')).toBe(false);
});

test('a thread’s popover scrolled off the screen comes back on it, with focus, as it’s gone back to', async () => {
  const page = await open('split');
  await page.evaluate(() => {
    window.harness.threadsMode('beside');
    window.harness.markedThreads([{ id: 't', file: 'a', line: 20 }]);
  });
  await frames(page);
  await page.evaluate(() => window.harness.pin('t'));
  await frames(page);
  const popover = page.locator('.lo-threadpop [data-thread-id="t"]');
  await expect(popover).toBeInViewport();
  await wheelBy(page, 900);
  await expect(popover).not.toBeInViewport();
  await page.evaluate(() => window.harness.backTo('threads'));
  await frames(page);
  await expect(popover).toBeInViewport();
  await expect(page.locator('.lo-threadpop:focus-within')).toBeVisible();
});

for (const mode of ['beside', 'between'] as const) {
  test(`${mode} lines, in a block of code on a page that scrolls, a line and its thread are each in sight by themselves, and come back by themselves`, async () => {
    app = await launch(await harness());
    const page = await app.firstWindow();
    await page.waitForFunction(() => 'harness' in window);
    await page.evaluate((threads) => window.harness.openExcerpt(threads), mode);
    await frames(page);
    expect(await awayIn(page)).toBeUndefined();
    // The line goes off the top of the screen, and the thread, under it, a scroll later: the pointer
    // is under them, so the wheel is the page's.
    const under = await page.evaluate(() => {
      const card = document.querySelector('.card')!.getBoundingClientRect();
      return card.top - document.getElementById('root')!.getBoundingClientRect().top;
    });
    await wheelBy(page, Math.round(under + 40), 580);
    expect(await awayIn(page)).toEqual({ line: true, thread: false, file: undefined });
    await wheelBy(page, 200, 580);
    expect(await awayIn(page)).toEqual({ line: true, thread: true, file: undefined });
    expect(await bringBack(page, 'thread')).toBe(true);
    expect((await awayIn(page))?.thread ?? false).toBe(false);
    await wheelBy(page, 600, 580);
    expect(await bringBack(page, 'line')).toBe(true);
    expect((await awayIn(page))?.line ?? false).toBe(false);
    await page.evaluate(() => window.harness.cover(true));
    // A popover closes first, in case it's what's over the line.
    expect(await bringBack(page, 'line')).toBe(mode === 'beside');
    expect(await bringBack(page, 'line')).toBe(false);
  });
}

test('narrowed until it’s inline and widened again, twice, a diff of lines that wrap is as tall as it was the first time', async () => {
  const page = await open('split', { wrapped: 300 });
  const tall: number[] = [];
  for (const width of [479, 900, 479, 900]) {
    await page.evaluate((to) => window.harness.narrow(to), width);
    await frames(page);
    if (width === 900) tall.push((await page.evaluate(() => window.harness.rows()))[0]!.height);
  }
  // Most lines aren't drawn: they're as tall as so many characters are at the width there is.
  expect(tall[1]! / tall[0]!).toBeCloseTo(1, 1);
});

for (const how of ['narrowed', 'asked to'] as const) {
  /** Has the diff turn inline and back, twice, a letter typed after each going in the box with focus. */
  const typesOn = async (page: Page) => {
    let text = 'words';
    for (const [letter, layout] of [
      ['x', 'inline'],
      ['e', 'split'],
      ['s', 'inline'],
      ['t', 'split'],
    ] as const) {
      const { focus } = await page.evaluate(
        async ([to, narrows]) => {
          if (narrows) window.harness.narrow(to === 'inline' ? 479 : 900);
          else window.harness.layout(to);
          await Promise.resolve();
          return window.harness.written();
        },
        [layout, how === 'narrowed'] as const,
      );
      // The next letter may come before a frame does, though not before what the change queued.
      expect(focus).toBe('text');
      await frames(page);
      expect(await page.evaluate(() => window.harness.written())).toMatchObject({
        text,
        focus: 'text',
      });
      await page.keyboard.type(letter);
      await frames(page);
      text += letter;
      const seen = await page.evaluate(() => window.harness.written());
      expect(seen).toMatchObject({ text, focus: 'text' });
      expect(seen.top).toBeGreaterThan(0);
      expect(seen.top).toBeLessThan(700);
    }
  };

  test(`what’s typed in a comment box goes in it as the diff turns inline and back, ${how}, though its lines are far off the screen for a moment`, async () => {
    app = await launch(await harness());
    const page = await app.firstWindow();
    await page.waitForFunction(() => 'harness' in window);
    // Every line wraps, on more rows once it's inline: those above move the box far down at once.
    await page.evaluate(() => {
      window.harness.open('split', 300);
      window.harness.scrollTo(20, 0);
    });
    await frames(page);
    await page.evaluate(() => window.harness.cursor(120));
    await frames(page);
    await page.evaluate(() => window.harness.compose(123, 'words'));
    await frames(page);
    await typesOn(page);
  });

  for (const reply of [false, true]) {
    test(`what’s typed in ${reply ? 'a reply in a thread' : 'a comment box'} on a file, under its header, goes in it as the diff turns inline and back, ${how}`, async () => {
      app = await launch(await harness());
      const page = await app.firstWindow();
      await page.waitForFunction(() => 'harness' in window);
      await page.evaluate((within) => window.harness.openOnFile(within), reply);
      await frames(page);
      await typesOn(page);
    });
  }
}

test('a block of code is as tall far down a page as once it’s seen, so what’s after it stays where it is', async () => {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForFunction(() => 'harness' in window);
  await page.evaluate(() => window.harness.openFarExcerpt(219));
  await frames(page);
  const after = () => page.evaluate(() => window.harness.afterExcerpt());
  const before = await after();
  // As far as its first lines, and then on through it.
  for (const by of [5_800, 2_000, 2_000, 2_000]) {
    await wheelBy(page, by, 300);
    await frames(page);
    near([await after()], [before]);
  }
});

test('in a long block of code on a page, a comment box scrolled far away keeps its focus, and what’s typed goes in it, back on screen', async () => {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForFunction(() => 'harness' in window);
  await page.evaluate(() => {
    window.harness.openExcerpt('between', { to: 600, added: 500 });
    window.harness.excerptBox(21);
  });
  await frames(page);
  await wheelBy(page, 3_000, 580);
  const written = () => page.evaluate(() => window.harness.written());
  expect(await written()).toMatchObject({ focus: 'text', top: undefined });
  await page.keyboard.type('xyz');
  await frames(page);
  const seen = await written();
  expect(seen).toMatchObject({ text: 'wordsxyz', focus: 'text' });
  expect(seen.top).toBeGreaterThan(0);
  expect(seen.top).toBeLessThan(500);
});

test('inline, Shift with a click on the `+` of a line no range from the cursor’s line can end on comments on that line alone', async () => {
  const page = await openPicking('inline');
  // The cursor on removed line 6; the `+` beside the line added for it, under it.
  const removed = await rowOf(page, 'Changes', 'a 6');
  await page.mouse.click(removed.x, removed.y);
  const at = await plusAt(page, 'Changes', 'a 6, changed');
  await page.keyboard.down('Shift');
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up('Shift');
  expect((await picking(page)).commented).toEqual([
    { kind: 'line', at: { file: 'a', side: 'new', line: 6 } },
  ]);
});

test('a drag from the `+` whose column stops being drawn, let go before the pointer moves again, comments on nothing', async () => {
  const page = await openPicking('split');
  await page.evaluate(() =>
    document.addEventListener(
      'pointerdown',
      (event) => document.body.setAttribute('data-pointer', String(event.pointerId)),
      { capture: true },
    ),
  );
  await plusAt(page, 'After', 'a 5');
  await page.mouse.down();
  await dragTo(page, 'After', 'a 8');
  expect((await picking(page)).picked.After).toHaveLength(4);
  // Drawn inline, and let go in the same task, before a frame follows the pointer.
  await page.evaluate(() => {
    window.harness.layout('inline');
    const pointerId = Number(document.body.getAttribute('data-pointer'));
    document
      .querySelector('.lo-gutteradd')!
      .dispatchEvent(new PointerEvent('pointerup', { pointerId, bubbles: true, clientY: 300 }));
  });
  await page.mouse.up();
  await frames(page);
  const now = await picking(page);
  expect(now.commented).toEqual([]);
  expect(now.tip).toBeUndefined();
});

// The wheel, wherever the pointer is -------------------------------------------------------------

/**
 * The page in `layout`, 480 px wide, with the folds between its hunks, the file's header pinned over
 * its code, and a thread and an open box: each under its line, or both in the popover of one, which
 * makes the diff no taller.
 */
async function openAll(layout: DiffLayout, mode: ThreadsMode): Promise<Page> {
  const page = await openPicking(layout);
  await page.evaluate((beside) => {
    window.harness.setHeight(beside ? 360 : 480);
    window.harness.narrow(480);
    if (beside) {
      window.harness.threadsMode('beside');
      window.harness.markedThreads([{ id: 't', line: 8 }]);
      window.harness.pin('t');
      window.harness.compose(8, 'a comment');
    } else {
      window.harness.threads([{ id: 't', line: 8, height: 60 }], true);
      window.harness.compose(48, 'a comment');
    }
  }, mode === 'beside');
  await drawn(page, ['t']);
  await wheelBy(page, 60);
  return page;
}

/** What a point of the view can be on, each by what it's in; anywhere else is code. */
const PARTS = [
  ['the `+`', '.lo-gutteradd'],
  ['a file’s header', '.lo-diffpin, .lo-diffhead'],
  ['a box in the popover', '.lo-threadpop .lo-diffcomposer'],
  ['a thread in the popover', '.lo-threadpop .card'],
  ['a box', '.lo-diffcomposer'],
  ['a thread', '.card'],
  ['a fold', '.lo-collapsed'],
] as const;

/**
 * Turns the wheel by 40 px at points 40 px apart over all that scrolls in `scroller`, the pointer
 * resting at each first: down, and back up at the next. What was under the pointer at each, and
 * how far it scrolled.
 */
async function wheelOver(
  page: Page,
  scroller: string,
): Promise<{ x: number; y: number; under: string; by: number }[]> {
  const box = (await page.locator(scroller).boundingBox())!;
  const turned: { x: number; y: number; under: string; by: number }[] = [];
  let next = 40;
  for (let y = box.y + 10; y < box.y + box.height; y += 40) {
    for (let x = box.x + 20; x < box.x + box.width; x += 40) {
      await page.mouse.move(x, y);
      const { under, from } = await page.evaluate(
        async ({ selector, parts, at }) => {
          await window.waits.frames('the view to follow the pointer');
          const on = document.elementFromPoint(at.x, at.y);
          return {
            under: parts.find(([, part]) => on?.closest(part))?.[0] ?? 'code',
            from: document.querySelector(selector)!.scrollTop,
          };
        },
        { selector: scroller, parts: PARTS, at: { x, y } },
      );
      await page.mouse.wheel(0, next);
      const by = await page.evaluate(
        async ({ selector, was }) => {
          const view = document.querySelector(selector)!;
          for (let waited = 0; waited < 5 && view.scrollTop === was; waited += 1) {
            await window.waits.frames('the wheel’s scroll');
          }
          return view.scrollTop - was;
        },
        { selector: scroller, was: from },
      );
      turned.push({ x, y, under, by });
      if (by !== 0) next = -next;
    }
  }
  return turned;
}

for (const [layout, mode, parts] of [
  ['split', 'between', ['a fold', 'a box', 'a thread']],
  // The popover is over the folds.
  ['inline', 'beside', ['a box in the popover', 'a thread in the popover']],
] as const) {
  test(`${layout}, a thread and a box ${mode} lines, the wheel scrolls the diff wherever the pointer is, on them and on the \`+\` as on the code`, async () => {
    const page = await openAll(layout, mode);
    const turned = await wheelOver(page, '.lo-diffview');
    expect(turned.filter(({ by }) => by === 0)).toEqual([]);
    expect(new Set(turned.map(({ under }) => under))).toEqual(
      new Set(['code', 'the `+`', 'a file’s header', ...parts]),
    );
  });
}

/**
 * Swipes the page `by` pixels on from `at`, as on a trackpad: one gesture, all of which goes to what
 * was under it as it began.
 */
async function swipe(page: Page, at: { x: number; y: number }, by: number): Promise<void> {
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Input.synthesizeScrollGesture', {
    ...at,
    yDistance: -by,
    gestureSourceType: 'mouse',
  });
  await frames(page);
}

for (const [where, layout, editor, line, scroller] of [
  ['split', 'split', 'After', 'a 5', '.lo-diffview'],
  ['inline', 'inline', 'Changes', 'a 5', '.lo-diffview'],
  ['in a block of code on a page', undefined, 'src/a.ts', 'line 24', '#root'],
] as const) {
  test(`${where}, a swipe that starts on the \`+\` takes it away and scrolls all the way`, async () => {
    app = await launch(await harness());
    const page = await app.firstWindow();
    await page.waitForFunction(() => 'harness' in window);
    await page.evaluate((shown) => {
      if (shown === undefined) window.harness.openExcerpt('between');
      else {
        window.harness.openPicking(shown);
        window.harness.setHeight(300);
      }
    }, layout);
    await frames(page);
    const scrolled = () =>
      page.evaluate((selector) => document.querySelector(selector)!.scrollTop, scroller);
    const from = await scrolled();
    await swipe(page, await plusAt(page, editor, line), 100);
    expect((await scrolled()) - from).toBe(100);
    await expect(page.locator('.lo-gutteradd')).toBeHidden();
  });
}

test('a swipe over a thread’s popover scrolls the diff, the popover going with its line, open, and the box in it as it was; one over a popover longer than it shows stays in it to its end, and the next goes on to the diff', async () => {
  const page = await openAll('inline', 'beside');
  await page.evaluate(() =>
    document.querySelector<HTMLElement>('.lo-threadpop .cm-content')!.focus(),
  );
  await page.keyboard.type(', now');
  await frames(page);
  /** Where the popover is, and its line, what's scrolled, and what's in the box. */
  const now = () =>
    page.evaluate(() => {
      const pop = document.querySelector('[data-thread-pop]')!;
      const { left, top, width } = pop.getBoundingClientRect();
      const text = pop.querySelector('.cm-content');
      return {
        at: { x: left + width / 2, y: top + 20 },
        under: top - window.harness.textTop('a 8')!,
        pop: pop.scrollTop,
        diff: document.querySelector('.lo-diffview')!.scrollTop,
        box: { text: text?.textContent, focus: text === document.activeElement },
      };
    });
  const before = await now();
  expect(before.box).toEqual({ text: 'a comment, now', focus: true });
  await swipe(page, before.at, -40);
  const after = await now();
  expect(after).toMatchObject({ diff: before.diff - 40, pop: 0, box: before.box });
  expect(after.under).toBeCloseTo(before.under, 0);

  // Six threads on the line, more than the popover shows at once.
  await page.evaluate(() =>
    window.harness.markedThreads(
      Array.from({ length: 6 }, (_, index) => ({ id: `t${index}`, line: 8 })),
    ),
  );
  await frames(page);
  const long = await now();
  await swipe(page, long.at, 2000);
  const end = await now();
  expect(end.diff).toBe(long.diff);
  expect(end.pop).toBeGreaterThan(0);
  await swipe(page, end.at, 40);
  expect(await now()).toMatchObject({ diff: end.diff + 40, pop: end.pop, box: before.box });
});

test('a swipe over a thread’s preview scrolls the diff, the preview going with its line, open for as long as the pointer is on it', async () => {
  const page = await openPicking('inline');
  await page.evaluate(() => {
    window.harness.setHeight(300);
    window.harness.threadsMode('beside');
    window.harness.markedThreads([{ id: 't', line: 8 }]);
  });
  await frames(page);
  const mark = (await page.locator('.lo-threadlane .lo-bubble:visible').boundingBox())!;
  await page.mouse.move(mark.x + mark.width / 2, mark.y + mark.height / 2);
  const preview = page.locator('.lo-threadpop');
  await expect(preview).toBeVisible();
  const { x, y, width, height } = (await preview.boundingBox())!;
  const at = { x: x + width / 2, y: y + height / 2 };
  await page.mouse.move(at.x, at.y);
  await frames(page);
  await swipe(page, at, 20);
  await expect(preview).toBeVisible();
  expect((await preview.boundingBox())!.y).toBeCloseTo(y - 20, 0);
  await swipe(page, at, 80);
  await expect(preview).toBeHidden();
});

test('through a drag from the `+` that scrolls, the `+` stays beside its first line, cut where that’s under the pinned header, gone while the line is out of sight, and back with it', async () => {
  const page = await openPicking('split');
  await page.evaluate(() => window.harness.setHeight(300));
  await frames(page);
  /** The `+`, and the row of its first line, down the page. */
  const held = async () => {
    const row = await rowOf(page, 'After', 'a 8');
    const add = await page.evaluate(() => {
      const plus = document.querySelector<HTMLElement>('.lo-gutteradd:not([hidden])')!;
      const { top, height } = plus.getBoundingClientRect();
      const { visibility } = getComputedStyle(plus);
      return { top, middle: top + height / 2, height, seen: visibility === 'visible' };
    });
    return { row: row.y, ...add };
  };
  await plusAt(page, 'After', 'a 8');
  const { height, row } = await held();
  await page.mouse.down();
  await dragTo(page, 'After', 'a 9');
  // The line's first 6 px go under the header.
  const under = row - height / 2 - (PINNED - 6);
  await page.mouse.wheel(0, under);
  await frames(page);
  let now = await held();
  expect(now.seen).toBe(true);
  expect(now.top).toBeCloseTo(PINNED, 0);
  expect(now.top + now.height).toBeCloseTo(now.row + height / 2, 0);
  await page.mouse.wheel(0, 40);
  await frames(page);
  expect((await held()).seen).toBe(false);
  await page.mouse.wheel(0, -40 - under);
  await frames(page);
  now = await held();
  expect(now).toMatchObject({ height, seen: true });
  expect(now.middle).toBeCloseTo(now.row, 0);
  await page.mouse.up();
});

test('a drag of the edge between the sides takes the `+` beside it away', async () => {
  const page = await openPicking('split');
  const { y } = await rowOf(page, 'After', 'a 5');
  const { x } = (await seam(page))!;
  await page.mouse.move(x + 1, y);
  await frames(page);
  await expect(page.locator('.lo-gutteradd')).toBeVisible();
  await page.mouse.down();
  await page.mouse.move(x + 60, y, { steps: 3 });
  await frames(page);
  expect((await sideWidths(page)).old).toBeGreaterThan(540);
  await expect(page.locator('.lo-gutteradd')).toBeHidden();
  await page.mouse.up();
});

// Changing a box's lines by its bracket's ends ---------------------------------------------------

/** The ends of open boxes' brackets in `editor`'s lane: which end, the row beside it, where. */
function handlesIn(page: Page, editor: string) {
  return page.evaluate((label) => {
    const content = document.querySelector(`.cm-content[aria-label="${label}"]`)!;
    const view = content.closest('.cm-editor')!;
    const lines = [...content.querySelectorAll('.cm-line')];
    return [...view.querySelectorAll<HTMLElement>('.lo-threadlane .lo-handle')].map((handle) => {
      const rect = handle.getBoundingClientRect();
      const y = rect.top + 10;
      const row = lines.find((line) => {
        const box = line.getBoundingClientRect();
        return box.top <= y && y < box.bottom;
      });
      return {
        end: handle.dataset.handle,
        row: row?.textContent,
        pressed: handle.classList.contains('is-pressed'),
        x: rect.left + rect.width / 2,
        y,
      };
    });
  }, editor);
}

/** The open box: whether it's drawn, its text, its top, the foot of row `text` in `editor`. */
function boxBy(page: Page, editor: string, text: string) {
  return page.evaluate(
    ([label, words]) => {
      const box = document.querySelector<HTMLElement>('.lo-diffcomposer');
      const content = document.querySelector(`.cm-content[aria-label="${label}"]`)!;
      const line = [...content.querySelectorAll('.cm-line')].find(
        (each) => each.textContent === words,
      );
      return {
        drawn: box !== null && box.getClientRects().length > 0,
        text: box?.querySelector('.cm-content')?.textContent,
        top: box?.getBoundingClientRect().top,
        under: line?.getBoundingClientRect().bottom,
        focused: box?.contains(document.activeElement) ?? false,
      };
    },
    [editor, text] as const,
  );
}

/** How far apart the two sides draw the row `text`, which both have. */
function apart(page: Page, text: string): Promise<number> {
  return page.evaluate((words) => {
    const top = (label: string) =>
      [...document.querySelectorAll(`.cm-content[aria-label="${label}"] .cm-line`)]
        .find((each) => each.textContent === words)!
        .getBoundingClientRect().top;
    return Math.abs(top('Before') - top('After'));
  }, text);
}

test('between lines, a drag from the end of a new comment’s bracket on its last line takes its box out of the flow, and let go puts it under the new last line, its text kept, focus back in it, the sides level', async () => {
  const page = await openPicking('split');
  await page.evaluate(() => window.harness.composeLines(5, 7, 'between', 'Kept text'));
  await frames(page);
  let handles = await handlesIn(page, 'After');
  expect(handles.map(({ end, row }) => [end, row])).toEqual([
    ['first', 'a 5'],
    ['last', 'a 7'],
  ]);
  expect(await apart(page, 'a 47')).toBeLessThan(1);
  const last = handles[1]!;
  await page.mouse.move(last.x, last.y);
  await page.mouse.down();
  await page.mouse.move(last.x, last.y + 30, { steps: 4 });
  await frames(page);
  // Out of the flow while it's dragged, its room on the other side with it.
  expect((await boxBy(page, 'After', 'a 7')).drawn).toBe(false);
  expect(await apart(page, 'a 47')).toBeLessThan(1);
  await dragTo(page, 'After', 'a 9');
  let now = await picking(page);
  expect(now.picked.After).toEqual(['a 5', 'a 6, changed', 'a 7', 'a 8', 'a 9']);
  expect(now.tip).toBe('Lines 5–9');
  handles = await handlesIn(page, 'After');
  expect(handles.map(({ row, pressed }) => [row, pressed])).toEqual([
    ['a 5', false],
    ['a 9', true],
  ]);

  await page.mouse.up();
  await frames(page);
  expect(await page.evaluate(() => window.harness.relined())).toEqual([
    { file: 'a', side: 'new', from: 5, to: 9 },
  ]);
  const box = await boxBy(page, 'After', 'a 9');
  expect(box).toMatchObject({ drawn: true, text: 'Kept text', focused: true });
  expect(Math.abs(box.top! - box.under!)).toBeLessThan(24);
  expect(await apart(page, 'a 47')).toBeLessThan(1);
  now = await picking(page);
  expect(now.tip).toBeUndefined();
  expect(now.picked.After).toEqual(['a 5', 'a 6, changed', 'a 7', 'a 8', 'a 9']);
  expect((await handlesIn(page, 'After')).map(({ row }) => row)).toEqual(['a 5', 'a 9']);
});

test('inline, between lines, a drag from an end of a box’s bracket keeps to its side, and its box goes under the new last line', async () => {
  const page = await openPicking('inline');
  await page.evaluate(() => window.harness.composeLines(5, 7, 'between', 'Kept text'));
  await frames(page);
  const handles = await handlesIn(page, 'Changes');
  expect(handles.map(({ end, row }) => [end, row])).toEqual([
    ['first', 'a 5'],
    ['last', 'a 7'],
  ]);
  await page.mouse.move(handles[0]!.x, handles[0]!.y);
  await page.mouse.down();
  await dragTo(page, 'Changes', 'a 4');
  expect((await picking(page)).picked.Changes).toEqual(['a 4', 'a 5', 'a 6, changed', 'a 7']);
  await page.mouse.up();
  await frames(page);
  expect(await page.evaluate(() => window.harness.relined())).toEqual([
    { file: 'a', side: 'new', from: 4, to: 7 },
  ]);
  expect(await boxBy(page, 'Changes', 'a 7')).toMatchObject({ text: 'Kept text', focused: true });
});

test('beside lines, the popover steps aside while an end of its box’s bracket is dragged, which never goes past the other end; `Esc` puts the lines back, and let go the box goes to its new lines', async () => {
  const page = await openPicking('split');
  await page.evaluate(() => window.harness.composeLines(5, 7, 'beside', 'Kept text'));
  await frames(page);
  const pop = page.locator('.lo-threadpop');
  await expect(pop).toBeVisible();
  // Focus in the popover, which goes back there.
  const inPop = () =>
    page.evaluate(() => document.querySelector('.lo-threadpop')!.contains(document.activeElement));
  expect(await inPop()).toBe(true);
  const first = (await handlesIn(page, 'After'))[0]!;
  expect(first.row).toBe('a 5');
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  await dragTo(page, 'After', 'a 3');
  await expect(pop).toBeHidden();
  expect((await picking(page)).tip).toBe('Lines 3–7');
  // Past the other end, it holds there: one line.
  await dragTo(page, 'After', 'a 9');
  expect((await picking(page)).picked.After).toEqual(['a 7']);
  expect((await picking(page)).tip).toBe('Line 7');
  await page.keyboard.press('Escape');
  await frames(page);
  await expect(pop).toBeVisible();
  expect(await inPop()).toBe(true);
  expect((await picking(page)).picked.After).toEqual(['a 5', 'a 6, changed', 'a 7']);
  await page.mouse.up();
  expect(await page.evaluate(() => window.harness.relined())).toEqual([]);

  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  await dragTo(page, 'After', 'a 4');
  await page.mouse.up();
  await frames(page);
  expect(await page.evaluate(() => window.harness.relined())).toEqual([
    { file: 'a', side: 'new', from: 4, to: 7 },
  ]);
  await expect(pop).toBeVisible();
  expect((await boxBy(page, 'After', 'a 7')).text).toBe('Kept text');
  expect(await inPop()).toBe(true);
  expect((await handlesIn(page, 'After')).map(({ row }) => row)).toEqual(['a 4', 'a 7']);
});

test('on one line the one end of a box’s bracket is both, a drag up moving its first line; a click on it does nothing, and its tip says which end it is and the keys that move it, over its line, clear of the box', async () => {
  const page = await openPicking('split');
  await page.evaluate(() => window.harness.composeLines(7, 7, 'between'));
  await frames(page);
  const [both] = await handlesIn(page, 'After');
  expect(both).toMatchObject({ end: 'both', row: 'a 7' });
  await page.mouse.click(both!.x, both!.y);
  await frames(page);
  expect(await page.evaluate(() => window.harness.relined())).toEqual([]);
  expect((await boxBy(page, 'After', 'a 7')).focused).toBe(true);
  await page.mouse.move(both!.x, both!.y + 2);
  const tip = page.locator('.lo-tip[role="tooltip"]');
  await expect(tip).toHaveText('First and last lineCtrl+Alt+Shift+↑Ctrl+Alt+↓');
  // Over the end, never under it, where the box is: `y` is 10 px under the end's top.
  const shownAt = (await tip.boundingBox())!;
  expect(shownAt.y + shownAt.height).toBeLessThanOrEqual(both!.y - 10);
  expect(shownAt.y + shownAt.height).toBeLessThan((await boxBy(page, 'After', 'a 7')).top!);

  await page.mouse.down();
  await dragTo(page, 'After', 'a 5');
  await page.mouse.up();
  await frames(page);
  expect(await page.evaluate(() => window.harness.relined())).toEqual([
    { file: 'a', side: 'new', from: 5, to: 7 },
  ]);
  const handles = await handlesIn(page, 'After');
  expect(handles.map(({ end, row }) => [end, row])).toEqual([
    ['first', 'a 5'],
    ['last', 'a 7'],
  ]);
  await page.mouse.move(handles[0]!.x, handles[0]!.y + 1);
  await expect(page.locator('.lo-tip[role="tooltip"]')).toHaveText(
    'First lineCtrl+Alt+Shift+↑Ctrl+Alt+Shift+↓',
  );
});

for (const [layout, mode, editor] of [
  ['split', 'between', 'After'],
  ['split', 'beside', 'After'],
  ['inline', 'between', 'Changes'],
] as const) {
  test(`${layout === 'split' ? 'side by side' : 'inline'}, ${mode} lines, a new comment’s box moved to other lines as a key in it moves it goes under the new last line in one change, the same element, its text and focus kept${layout === 'split' ? ', the sides level before and after' : ''}`, async () => {
    const page = await openPicking(layout);
    await page.evaluate((shown) => window.harness.composeLines(5, 7, shown, 'Kept text'), mode);
    await frames(page);
    const inBox = () =>
      page.evaluate(() =>
        document.querySelector('.lo-diffcomposer')!.contains(document.activeElement),
      );
    const had = await inBox();
    const level = async () => {
      if (layout === 'split') expect(await apart(page, 'a 47')).toBeLessThan(1);
    };
    await level();
    for (const [from, to, under] of [
      [5, 9, 'a 9'],
      [4, 9, 'a 9'],
      [4, 8, 'a 8'],
      [8, 8, 'a 8'],
    ] as const) {
      expect(
        await page.evaluate(([a, b]) => window.harness.moveLines(a, b), [from, to] as const),
      ).toEqual({
        moved: true,
        same: true,
      });
      // In the same task: the lines picked are the new ones before a frame is drawn.
      await frames(page);
      const box = await boxBy(page, editor, under);
      expect(box.text).toBe('Kept text');
      expect(await inBox()).toBe(had);
      if (mode === 'between') expect(Math.abs(box.top! - box.under!)).toBeLessThan(24);
      else expect(box.top!).toBeGreaterThan(box.under! - 1);
      const picked = (await picking(page)).picked[editor]!;
      expect(picked[0]).toMatch(new RegExp(`^a ${from}\\b`));
      expect(picked.at(-1)).toMatch(new RegExp(`^a ${to}\\b`));
      await level();
    }
  });
}

for (const [layout, mode] of [
  ['split', 'between'],
  ['split', 'beside'],
  ['inline', 'between'],
] as const) {
  test(`${layout === 'split' ? 'side by side' : 'inline'}, ${mode} lines, a box on a removed line moved to lines that end on an unchanged one goes under it${layout === 'split' ? ', in the new column' : ''}, the same element, its text and focus kept`, async () => {
    const page = await openPicking(layout);
    await page.evaluate(
      (shown) => window.harness.composeLines(6, 6, shown, 'Kept text', 'old'),
      mode,
    );
    await frames(page);
    const [from, to] = layout === 'split' ? ['Before', 'After'] : ['Changes', 'Changes'];
    // Focus is in the box, or beside lines in its popover.
    const focusIn = () =>
      page.evaluate(
        (within) => document.querySelector(within)!.contains(document.activeElement),
        mode === 'beside' ? '.lo-threadpop' : '.lo-diffcomposer',
      );
    expect((await boxBy(page, from, 'a 6')).text).toBe('Kept text');
    expect(await focusIn()).toBe(true);
    // As GitHub takes them, the removed line 6 down to the unchanged line 7 end on the new side.
    expect(await page.evaluate(() => window.harness.moveLines(7, 7, 'new'))).toEqual({
      moved: true,
      same: true,
    });
    await frames(page);
    const box = await boxBy(page, to, 'a 7');
    expect(box).toMatchObject({ drawn: true, text: 'Kept text' });
    expect(await focusIn()).toBe(true);
    if (mode === 'between') expect(Math.abs(box.top! - box.under!)).toBeLessThan(24);
    else expect(box.top!).toBeGreaterThan(box.under! - 1);
    const column = await page.evaluate((label) => {
      const editor = document
        .querySelector(`.cm-content[aria-label="${label}"]`)!
        .closest('.cm-editor')!
        .getBoundingClientRect();
      const rect = document.querySelector('.lo-diffcomposer')!.getBoundingClientRect();
      const middle = rect.left + rect.width / 2;
      return middle > editor.left && middle < editor.right;
    }, to);
    expect(column).toBe(true);
    if (layout === 'split') expect(await apart(page, 'a 47')).toBeLessThan(1);
  });
}

for (const mode of ['beside', 'between'] as const) {
  test(`${mode} lines, a box whose comment is sent, after its lines changed, gives focus to its new last line`, async () => {
    const page = await openPicking('split');
    await page.evaluate((shown) => window.harness.composeLines(5, 7, shown, 'Kept text'), mode);
    await frames(page);
    await page.evaluate(() => window.harness.moveLines(5, 9));
    await frames(page);
    await page.locator('.lo-diffcomposer .cm-content').focus();
    expect((await boxBy(page, 'After', 'a 9')).focused).toBe(true);
    await page.evaluate(() => window.harness.freezeLines());
    expect(await page.evaluate(() => window.harness.focused())).toBe('After');
    expect(await cursorText(page)).toBe('a 9');
  });
}

test('beside lines, the popover of a comment on its way stays as the cursor moves above it, and goes as it comes to a line under it', async () => {
  const page = await openPicking('split');
  await page.evaluate(() => window.harness.composeLines(5, 7, 'beside', 'Kept text'));
  await frames(page);
  await page.locator('.lo-diffcomposer .cm-content').focus();
  await page.evaluate(() => window.harness.freezeLines());
  const composer = page.locator('.lo-diffcomposer');
  for (const [keys, line, shown] of [
    ['kkkk', 'a 3', true],
    ['jjjj', 'a 7', true],
    ['j', 'a 8', false],
  ] as const) {
    await page.keyboard.type(keys);
    await frames(page);
    expect(await cursorText(page)).toBe(line);
    expect(await composer.isVisible()).toBe(shown);
  }
});

test('let go over the end of a box’s bracket it dragged, that end shows no tip over the box until the pointer leaves it', async () => {
  const page = await openPicking('split');
  await page.evaluate(() => window.harness.composeLines(7, 7, 'between'));
  await frames(page);
  const [both] = await handlesIn(page, 'After');
  await page.mouse.move(both!.x, both!.y);
  await page.mouse.down();
  // Down the lane, as a hand on the handle drags it, once the box has stepped aside.
  await page.mouse.move(both!.x, both!.y + 8, { steps: 2 });
  await frames(page);
  const row = await rowOf(page, 'After', 'a 9');
  await page.mouse.move(both!.x, row.y, { steps: 6 });
  await frames(page);
  await page.mouse.up();
  await frames(page);
  const last = (await handlesIn(page, 'After'))[1]!;
  expect(last).toMatchObject({ end: 'last', row: 'a 9' });
  await page.mouse.move(last.x, last.y + 1);
  // Longer than a tip waits for the pointer to rest.
  await page.waitForTimeout(700);
  const tip = page.locator('.lo-tip[role="tooltip"]');
  await expect(tip).toHaveCount(0);
  await page.mouse.move(last.x + 80, last.y);
  await page.mouse.move(last.x, last.y);
  await expect(tip).toHaveText('Last lineCtrl+Alt+↓Ctrl+Alt+↑');
});

test('taken down as it scrolls, as a comparison is as the next takes its place, the scroll said after finds nothing to fail on', async () => {
  // Every file closed, so nothing drawn is a line of text.
  const page = await openFolds('split', 60);
  await page.evaluate(() => window.harness.closeFiles('a', 'b'));
  await page.evaluate(() => window.harness.headerAt('src/a.ts', -20));
  await frames(page);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.evaluate(() => window.harness.destroyScrolling(10));
  await page.evaluate(() => window.waits.frames('the scroll to be said', 3));
  expect(errors).toEqual([]);
});
