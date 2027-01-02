// What narrows in Chromium itself, where it's laid out: jsdom lays nothing out. An out-of-date
// overview's callout and a code block's flag are one column only where the button doesn't fit beside
// the text, the head of a walkthrough and of tabs shows all its words, a path wraps only after a
// slash, a new thread's comment on its way has the one-line head
// row its card will, lines or none, and a card's head never draws its words under its buttons. And
// the card under the pointer shows its head's `⋯`, and a comment's only with the pointer on it. And a
// pinned popover's keys go with the view it's in.

import type { ElectronApplication, Page } from '@playwright/test';

import { buildPage, expect, launch, test, utilities } from './electron.ts';

/** Where the page is built, once in each worker. */
const harness = () => buildPage('narrow.tsx', 'Narrow', utilities);

let app: ElectronApplication | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function open(): Promise<Page> {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForSelector('#frame .lo-ov-stale');
  return page;
}

/** Where the callout's parts are, once its frame is `width` wide and laid out, in its own pixels. */
function callout(page: Page, width: number) {
  return page.evaluate(async (wide) => {
    document.querySelector<HTMLElement>('#frame')!.style.width = `${wide}px`;
    // What it gives up is measured as the frame is laid out, before it's painted.
    await window.waits.frames(`the callout laid out ${wide} px wide`, 3);
    const box = document.querySelector<HTMLElement>('#frame .lo-ov-stale')!;
    const rect = (selector: string) => box.querySelector(selector)!.getBoundingClientRect();
    const [banner, icon, title, sub, button] = [
      box.getBoundingClientRect(),
      rect('.lo-i'),
      rect('.lo-ov-stale__title'),
      rect('.lo-ov-stale__sub'),
      rect('.lo-ov-stale__actions button'),
    ];
    return {
      gaveUp: box.getAttribute('data-gave-up') ?? '',
      height: banner.height,
      // The icon's middle on the title's, the button's top under what changed since.
      iconOff: icon.top + icon.height / 2 - (title.top + title.height / 2),
      under: button.top - sub.bottom,
      // Its left edge on the text's.
      left: button.left - title.left,
      // What's under the button, inside the callout: its padding alone.
      below: banner.bottom - button.bottom,
      padding: Number.parseFloat(getComputedStyle(box).paddingBottom),
      subLines:
        sub.height /
        Number.parseFloat(getComputedStyle(box.querySelector('.lo-ov-stale__sub')!).lineHeight),
      beside: button.left > title.right && button.top < sub.bottom,
    };
  }, width);
}

test('the callout keeps its button beside its text while it fits, and is one column once it doesn’t', async () => {
  const page = await open();
  for (const width of [680, 494]) {
    const at = await callout(page, width);
    expect(at.gaveUp, String(width)).toBe('');
    expect(at.beside, String(width)).toBe(true);
  }

  const narrow = await callout(page, 316);
  expect(narrow.gaveUp).toBe('beside');
  expect(narrow.beside).toBe(false);
  expect(Math.abs(narrow.iconOff)).toBeLessThanOrEqual(1);
  expect(narrow.under).toBeCloseTo(8, 0);
  expect(narrow.left).toBeCloseTo(0, 0);
  expect(narrow.below).toBeCloseTo(narrow.padding, 0);
  expect(narrow.subLines).toBeCloseTo(1, 1);

  // What changed since comes in its line, and nothing moves.
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent('say', { detail: '1 file changed' })),
  );
  await expect(page.locator('.lo-ov-stale__sub')).toHaveText('1 file changed');
  expect((await callout(page, 316)).height).toBe(narrow.height);

  // Wide again, the button is beside its text again.
  expect((await callout(page, 680)).gaveUp).toBe('');
});

/** Where a code block's flag's parts are, once its frame is `width` wide and laid out. */
function flag(page: Page, width: number) {
  return page.evaluate(async (wide) => {
    document.querySelector<HTMLElement>('#flagframe')!.style.width = `${wide}px`;
    await window.waits.frames(`the flag laid out ${wide} px wide`, 3);
    const box = document.querySelector<HTMLElement>('#flagframe .lo-codeblock__flag')!;
    const text = box.querySelector<HTMLElement>('.lo-codeblock__flagtext')!;
    const line = Number.parseFloat(getComputedStyle(text).lineHeight);
    const [strip, icon, words, button] = [
      box.getBoundingClientRect(),
      box.querySelector('.lo-i')!.getBoundingClientRect(),
      text.getBoundingClientRect(),
      box.querySelector('button')!.getBoundingClientRect(),
    ];
    return {
      gaveUp: box.getAttribute('data-gave-up') ?? '',
      // The icon's middle on the text's first line's.
      iconOff: icon.top + icon.height / 2 - (words.top + line / 2),
      lines: Math.round(words.height / line),
      cut: text.scrollWidth > text.clientWidth,
      under: button.top - words.bottom,
      left: button.left - words.left,
      below: strip.bottom - button.bottom,
      // Its padding and the line under it, and no more.
      padding:
        Number.parseFloat(getComputedStyle(box).paddingBottom) +
        Number.parseFloat(getComputedStyle(box).borderBottomWidth),
      beside: button.left > words.right && button.top < words.bottom,
    };
  }, width);
}

test('a code block’s flag keeps its button beside its text while the text shows whole, and is one column once it doesn’t', async () => {
  const page = await open();
  const wide = await flag(page, 680);
  expect(wide.gaveUp).toBe('');
  expect(wide.beside).toBe(true);
  expect([wide.lines, wide.cut]).toEqual([1, false]);

  // As narrow as a code block beside the code in a window 720 px wide.
  const narrow = await flag(page, 300);
  expect(narrow.gaveUp).toBe('beside');
  expect(narrow.beside).toBe(false);
  expect(narrow.lines).toBeGreaterThan(1);
  expect(narrow.cut).toBe(false);
  expect(Math.abs(narrow.iconOff)).toBeLessThanOrEqual(1);
  expect(narrow.under).toBeCloseTo(8, 0);
  expect(narrow.left).toBeCloseTo(0, 0);
  expect(narrow.below).toBeCloseTo(narrow.padding, 0);

  // Wide again, the button is beside its text again.
  expect((await flag(page, 680)).gaveUp).toBe('');
});

/**
 * The heads of a walkthrough and of tabs in an overview `widths` wide in turn: how tall each is, in
 * lines how tall a walkthrough's title, its count and its buttons are, whether anything in them is
 * drawn past their edges or over what's beside it, and at its steps, each height the walkthrough's
 * has and how much its count's width changes, in pixels.
 */
function overviewHeads(page: Page, widths: readonly number[]) {
  return page.evaluate(async (each) => {
    const frame = document.querySelector<HTMLElement>('#heads')!;
    const walk = frame.querySelector('.lo-walk__head')!;
    const count = walk.querySelector('.lo-walk__count')!;
    const tabs = frame.querySelector('.lo-tabs__list')!;
    /** Where the words of each part at `selector` are drawn, and on how many lines. */
    const words = (selector: string) =>
      [...frame.querySelectorAll(selector)].map((part) => {
        const range = document.createRange();
        range.selectNodeContents(part);
        const lines = [...range.getClientRects()].filter((line) => line.width > 0);
        return {
          left: Math.min(...lines.map((line) => line.left)),
          top: Math.min(...lines.map((line) => line.top)),
          right: Math.max(...lines.map((line) => line.right)),
          bottom: Math.max(...lines.map((line) => line.bottom)),
          lines: new Set(lines.map((line) => Math.round(line.top))).size,
        };
      });
    /** What of `all`, each its words, is past an edge of `box`, or over another's. */
    const wrong = (box: Element, all: ReturnType<typeof words>) => {
      const edge = box.getBoundingClientRect();
      return all.filter(
        (one, at) =>
          one.left < edge.left ||
          one.right > edge.right ||
          one.top < edge.top ||
          one.bottom > edge.bottom ||
          all.some(
            (other, place) =>
              place !== at &&
              one.left < other.right &&
              other.left < one.right &&
              one.top < other.bottom &&
              other.top < one.bottom,
          ),
      ).length;
    };
    const found = [];
    for (const width of each) {
      frame.style.width = `${width}px`;
      const steps = [...frame.querySelectorAll<HTMLElement>('.lo-walk__step')];
      const heights = new Set<number>();
      const counts: number[] = [];
      for (const step of steps) {
        step.click();
        await window.waits.frames('the step clicked, drawn');
        heights.add(walk.getBoundingClientRect().height);
        counts.push(count.getBoundingClientRect().width);
      }
      const said = words('.lo-walk__title, .lo-walk__count, .lo-walk__head button');
      found.push({
        width,
        lines: said.map(({ lines }) => lines),
        wrong: wrong(walk, said) + wrong(tabs, words('.lo-tabs__tab')),
        walk: [...heights],
        // To the nearest pixel: words drawn in two pieces come out a hundredth wider than in one.
        counts: Math.round(Math.max(...counts) - Math.min(...counts)),
        tabs: tabs.getBoundingClientRect().height,
      });
    }
    return found;
  }, widths);
}

test('the heads of a walkthrough and of tabs show every word at any width, growing as they wrap, a walkthrough’s as tall at every step', async () => {
  const page = await open();
  const widths = [900, 640, 480, 396, 340, 280];
  const drawn = await overviewHeads(page, widths);
  for (const head of drawn) {
    // The count and each button are one line, whatever the title takes, and the count is as wide at
    // every step, as the head is as tall.
    expect(head, String(head.width)).toMatchObject({
      lines: [expect.any(Number), 1, 1, 1],
      wrong: 0,
      counts: 0,
    });
    expect(head.walk, String(head.width)).toHaveLength(1);
  }
  // As they are where all of it fits on a line, and taller where it doesn't.
  expect(drawn[0]).toMatchObject({ lines: [1, 1, 1, 1], walk: [38], tabs: 37 });
  expect(drawn.at(-1)!.walk[0]).toBeGreaterThan(38);
  expect(drawn.at(-1)!.tabs).toBeGreaterThan(37);
});

test('a path wraps only after a slash, and inside a name only where the name is longer than the line', async () => {
  const page = await open();
  const lines = (box: string) =>
    page.locator(`${box} code`).evaluate((code) => {
      const line = Number.parseFloat(getComputedStyle(code).lineHeight);
      const names = [...code.querySelectorAll('span')].map((name) => ({
        text: name.textContent ?? '',
        lines: Math.round(name.getBoundingClientRect().height / line),
        top: name.getBoundingClientRect().top,
      }));
      return { names, rows: new Set(names.map((name) => name.top)).size };
    });
  const path = await lines('#path');
  // It wraps, and each name, hyphens, dots and spaces and all, is whole on its line.
  expect(path.rows).toBeGreaterThan(1);
  for (const name of path.names) expect(name.lines, name.text).toBe(1);

  const long = await lines('#long');
  expect(long.names.map((name) => name.lines)).toEqual([1, expect.any(Number), 1]);
  expect(long.names[1]!.lines).toBeGreaterThan(1);
});

/**
 * The head row of the thread in `frame`, made each of `widths` wide in turn: how wide and tall, and
 * what it gave up.
 */
function heads(page: Page, frame: string, widths: readonly number[]) {
  return page.evaluate(
    async ({ selector, each }) => {
      const box = document.querySelector<HTMLElement>(selector)!;
      const found: { width: number; height: number; gaveUp: string }[] = [];
      for (const width of each) {
        box.style.width = `${width}px`;
        // One frame: a popover's head fits itself in its own resize observer, made before this one.
        await window.waits.resized(`${selector} laid out ${width} px wide`, box);
        // The one row drawn with a border under it.
        const head = box.querySelector('.border-b')!;
        const { height } = head.getBoundingClientRect();
        found.push({ width, height, gaveUp: head.getAttribute('data-gave-up') ?? '' });
      }
      return found;
    },
    { selector: frame, each: widths },
  );
}

test('a comment on its way is laid out as GitHub’s is, its spinner in the room its time takes', async () => {
  const page = await open();
  const parts = (frame: string) =>
    page.locator(frame).evaluate((element) => {
      const box = element.getBoundingClientRect();
      const inside = ['[data-comment]', '[data-gives="time"]', '.read-comment', '.border-b'];
      return inside.map((selector) => {
        const part = element.querySelector(selector)!.getBoundingClientRect();
        return [part.left - box.left, part.top - box.top, part.width, part.height].map((each) =>
          Math.round(each),
        );
      });
    });
  await expect(page.locator('#sent .spinner')).toBeVisible();
  await expect(page.locator('#landed .spinner')).toHaveCount(0);
  expect(await parts('#sent')).toEqual(await parts('#landed'));
});

test('a card’s head that says its lines stays one line at every width, giving up its count, then Resolve’s words', async () => {
  const page = await open();
  const widths = Array.from({ length: 16 }, (_, step) => 280 + step * 16);
  const seen = await heads(page, '#landed', widths);
  expect(seen[0]!.gaveUp).toBe('keys detail labels');
  expect(seen.at(-1)!.gaveUp).toBe('');
  expect(new Set(seen.map(({ height }) => height)).size).toBe(1);
});

/**
 * The head row of the thread in `frame`, made each of `widths` wide in turn: what it gave up,
 * whether what its words hold lies within their box, and whether any of it is drawn, and so hit,
 * under its buttons.
 */
function spills(page: Page, frame: string, widths: readonly number[]) {
  return page.evaluate(
    async ({ selector, each }) => {
      const frameBox = document.querySelector<HTMLElement>(selector)!;
      const found: { width: number; gaveUp: string; inside: boolean; under: boolean }[] = [];
      for (const width of each) {
        frameBox.style.width = `${width}px`;
        await window.waits.resized(`${selector} laid out ${width} px wide`, frameBox);
        const head = frameBox.querySelector<HTMLElement>('.border-b')!;
        // On screen, where what's drawn there can be hit.
        head.scrollIntoView({ block: 'center' });
        const words = head.firstElementChild!;
        const buttons = head.lastElementChild!.getBoundingClientRect();
        const box = words.getBoundingClientRect();
        const inside = [...words.children].every(
          (part) => part.getBoundingClientRect().right <= box.right + 0.5,
        );
        let under = false;
        for (let x = buttons.left + 1; x < buttons.right; x += 4) {
          const hit = document.elementsFromPoint(x, buttons.top + buttons.height / 2);
          if (!hit.some((element) => head.contains(element))) throw new Error('Not on screen');
          if (hit.some((element) => words.contains(element))) under = true;
        }
        found.push({ width, gaveUp: head.getAttribute('data-gave-up') ?? '', inside, under });
      }
      return found;
    },
    { selector: frame, each: widths },
  );
}

test('a card’s head with no lines to say gives up its count, then Resolve’s words, as soon as its words don’t fit, and never draws them under its buttons', async () => {
  const page = await open();
  const widths = Array.from({ length: 21 }, (_, step) => 200 + step * 16);
  const seen = await heads(page, '#landedone', widths);
  expect(seen[0]!.gaveUp).toBe('keys detail labels');
  expect(seen.at(-1)!.gaveUp).toBe('');
  expect(new Set(seen.map(({ height }) => height)).size).toBe(1);
  for (const { width, gaveUp, inside, under } of await spills(page, '#landedone', widths)) {
    // Until it has nothing left to give up, what it says is whole in its room.
    if (gaveUp !== 'keys detail labels') expect(inside, `${width} px`).toBe(true);
    expect(under, `${width} px`).toBe(false);
  }
});

test('a card’s head with more to say than it has room for, once it has given up all it can, cuts its words at their end rather than drawing them under its buttons', async () => {
  const page = await open();
  const widths = Array.from({ length: 14 }, (_, step) => 200 + step * 16);
  const seen = await spills(page, '#crowded', widths);
  expect(seen[0]!.gaveUp).toBe('keys detail labels');
  for (const { width, under } of seen) expect(under, `${width} px`).toBe(false);
});

test('beside the lines, a popover’s head stays one line at every width, giving up its count last', async () => {
  const page = await open();
  const widths = Array.from({ length: 21 }, (_, step) => 200 + step * 16);
  const seen = await heads(page, '#landedpop', widths);
  expect(seen[0]!.gaveUp).toContain('detail');
  expect(new Set(seen.map(({ height }) => height)).size).toBe(1);
});

test('a pinned popover’s keys show, and are hidden with the view it’s in', async () => {
  const page = await open();
  const pinned = page.locator('#pinnedpop');
  const keys = ['x', 'r'].map((key) =>
    pinned.locator('.key-focus').getByText(key, { exact: true }),
  );
  for (const key of keys) await expect(key).toBeVisible();
  // As a tab hides the view another has taken the place of.
  await pinned.evaluate((view) => view.classList.add('invisible'));
  for (const key of keys) await expect(key).toBeHidden();
});

test('the card under the pointer shows its head’s `⋯`, and a comment’s only with the pointer on that comment', async () => {
  const page = await open();
  const card = page.locator('#landed [data-thread-state]');
  const head = card
    .locator('.shy')
    .filter({ has: page.getByRole('button', { name: 'More actions', exact: true }) });
  const comment = card.locator('[data-comment="c1"]');
  const mine = comment.locator('.shy');
  await expect(head).toHaveCount(1);
  await expect(mine).toHaveCount(1);
  await card.scrollIntoViewIfNeeded();
  await expect(head).toHaveCSS('opacity', '0');
  await expect(mine).toHaveCSS('opacity', '0');
  // On the card's head: its `⋯` shows, and the comment's stays hidden.
  await card.hover({ position: { x: 24, y: 12 } });
  await expect(head).toHaveCSS('opacity', '1');
  await expect(mine).toHaveCSS('opacity', '0');
  // On the comment: both.
  await comment.hover();
  await expect(mine).toHaveCSS('opacity', '1');
  await expect(head).toHaveCSS('opacity', '1');
});
