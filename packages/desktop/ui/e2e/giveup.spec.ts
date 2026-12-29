// What a row gives up, in Chromium itself, where it's laid out: jsdom lays nothing out.

import type { ElectronApplication, Page } from '@playwright/test';

import { buildPage, expect, inTheAppsFont, launch, test, utilities } from './electron.ts';

/** Where the page is built, once in each worker. */
const harness = () => buildPage('giveup.tsx', 'Give up', utilities);

let app: ElectronApplication | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function open(): Promise<Page> {
  app = await launch(await harness());
  const page = await app.firstWindow();
  await page.waitForSelector('#frame .give-up');
  return page;
}

/**
 * Makes the frame `width` wide, as a window or a panel beside it would, drawing nothing of it again,
 * and says what each row that gives up, `rows`, has given up once it's laid out: by default the
 * header's second row and the merge status's own.
 */
function at(page: Page, width: number, rows = '#frame .give-up:not(:has(h1))'): Promise<string[]> {
  return page.evaluate(
    async ({ wide, found }) => {
      const frame = document.querySelector<HTMLElement>(found.split(' ')[0]!)!;
      frame.style.width = `${wide}px`;
      // What it gives up is measured as the frame is laid out, before it's painted.
      await window.waits.frames(`the frame of ${found} laid out ${wide} px wide`, 3);
      return [...document.querySelectorAll(found)].map(
        (row) => row.getAttribute('data-gave-up') ?? '',
      );
    },
    { wide: width, found: rows },
  );
}

test('a row that gave something up has it back as the room beside it grows, though it’s sized to what it draws', async () => {
  const page = await open();
  // The header's branches, then the merge status's detail, each row alone beside a spacer.
  expect(await at(page, 1440)).toEqual(['', '']);
  expect(await at(page, 160)).toEqual(['branches', 'detail']);
  expect(await at(page, 1440)).toEqual(['', '']);
  // A step at a time: the detail comes back once there's room for it, then the branches. The room
  // is the merge status whole and its spacer's 8 px, as fonts make it, with a few to spare.
  const room = await page.evaluate(
    () => Math.ceil(document.getElementById('status')!.getBoundingClientRect().width) + 12,
  );
  expect(await at(page, room)).toEqual(['branches', '']);
  expect(await at(page, 160)).toEqual(['branches', 'detail']);
  expect(await at(page, room)).toEqual(['branches', '']);
  expect(await at(page, 1440)).toEqual(['', '']);
});

test('narrowed, the header’s second row gives up its branches, then what the chip after them says besides the revisions, then cuts its author’s name, and the chip is never drawn over that', async () => {
  const page = await open();
  const widths = Array.from({ length: 65 }, (_, step) => 1440 - step * 20);
  const seen = await page.evaluate(async (each) => {
    const frame = document.getElementById('header')!;
    const row = frame.querySelector('.give-up:not(:has(h1))')!;
    const name = row.querySelector('strong')!;
    const chip = document.getElementById('chip')!;
    const [revisions, reason] = chip.querySelectorAll('span');
    const found = [];
    for (const width of each) {
      frame.style.width = `${width}px`;
      await window.waits.resized(`the header laid out ${width} px wide`, frame);
      found.push({
        width,
        gave: row.getAttribute('data-gave-up') ?? '',
        cut: name.scrollWidth > name.clientWidth,
        apart: name.getBoundingClientRect().right <= chip.getBoundingClientRect().left,
        revisions: revisions!.offsetWidth,
        heard: getComputedStyle(reason!).display !== 'none',
      });
    }
    return found;
  }, widths);
  const gave = seen.map((each) => each.gave).filter((each, nth, all) => each !== all[nth - 1]);
  expect(gave).toEqual(['', 'branches', 'branches reason', 'branches reason cut']);
  for (const { width, gave: steps, cut, apart, revisions, heard } of seen) {
    expect([cut, apart, revisions, heard], `${width} px`).toEqual([
      steps.endsWith('cut'),
      true,
      seen[0]!.revisions,
      true,
    ]);
  }
});

/** The first row of the header in its own frame, which holds the merge status. */
const TOP = '#header .give-up:has(h1)';

/**
 * Whether the merge status is drawn beside "Submit review…", not under it, its verdict whole, and
 * its words, the verdict and the detail, there to be heard, drawn or not.
 */
function status(page: Page): Promise<{ apart: boolean; whole: boolean; heard: boolean }> {
  return page.evaluate(() => {
    const [merge, submit] = [...document.querySelectorAll<HTMLElement>('#header button')];
    const verdict = merge!.querySelector('strong')!;
    const detail = merge!.querySelector<HTMLElement>('[data-gives="detail"]')!;
    return {
      apart: merge!.getBoundingClientRect().right <= submit!.getBoundingClientRect().left,
      whole: verdict.offsetWidth > 1 && verdict.scrollWidth <= verdict.clientWidth,
      heard: [verdict, detail].every((each) => getComputedStyle(each).display !== 'none'),
    };
  });
}

/**
 * What the merge status's tooltip says, pointed at. The pointer goes off the status first, and the
 * tooltip it had goes, so the one read is the one that opens now.
 */
async function statusTip(page: Page): Promise<string> {
  const tip = page.locator('.tooltip');
  await page.mouse.move(0, 0);
  await expect(tip).toHaveCount(0);
  await page.locator('#header button').first().hover();
  await expect(tip).toBeVisible();
  return (await tip.textContent()) ?? '';
}

/** What the header's first row had given up at one width, whether its title was cut, and how wide. */
interface Fitted {
  readonly width: number;
  readonly steps: readonly string[];
  readonly cut: boolean;
  readonly title: number;
}

/**
 * Makes the header's frame each of `widths` wide in turn, and says at each what its first row has
 * given up and whether its title is cut, and how wide it is. Each width takes one frame: the row fits itself in its own
 * resize observer, made before the one that waits for the frame, so it has run by the time that one
 * does.
 */
function fittedAt(page: Page, widths: readonly number[]): Promise<Fitted[]> {
  return page.evaluate(async (each) => {
    const frame = document.getElementById('header')!;
    const row = frame.querySelector('.give-up:has(h1)')!;
    const heading = frame.querySelector('h1')!;
    const seen: Fitted[] = [];
    for (const width of each) {
      frame.style.width = `${width}px`;
      await window.waits.resized(`the header laid out ${width} px wide`, frame);
      seen.push({
        width,
        steps: (row.getAttribute('data-gave-up') ?? '').split(' ').filter(Boolean),
        cut: heading.scrollWidth > heading.clientWidth,
        title: heading.clientWidth,
      });
    }
    return seen;
  }, widths);
}

/** The widest the header's frame is with its first row having given up `count` steps or more. */
async function widestGivingUp(page: Page, count: number): Promise<number> {
  // A row gives up no fewer steps as it narrows, so the widths are searched by halves.
  let [wide, narrow] = [1440, 300];
  while (wide - narrow > 1) {
    const middle = Math.floor((wide + narrow) / 2);
    const [fitted] = await fittedAt(page, [middle]);
    if (fitted!.steps.length >= count) narrow = middle;
    else wide = middle;
  }
  return narrow;
}

/** The first row's steps, in the order it takes them. */
const ORDER = ['keys', 'detail', 'as', 'cut', 'title', 'account'];

test('narrowed from 1440 to 600 px, the header’s first row gives up its key chips, then the merge status’s detail, then the account’s “as”, then cuts its title, and its title is cut only after the first three', async () => {
  const page = await open();
  const seen: string[] = [];
  let before = 0;
  const widths = Array.from({ length: 29 }, (_, step) => 1440 - step * 30);
  for (const { width, steps, cut } of await fittedAt(page, widths)) {
    // A step at a time, in its order, and none back as the row narrows.
    expect(steps, `${width} px`).toEqual(ORDER.slice(0, steps.length));
    expect(steps.length, `${width} px`).toBeGreaterThanOrEqual(before);
    before = steps.length;
    // Whole until the chips, the detail and “as” have gone, and cut once they have and it still
    // doesn't fit.
    expect(cut, `${width} px`).toBe(steps.includes('cut'));
    const said = steps.join(' ');
    if (seen.at(-1) !== said) seen.push(said);
  }
  // The status's words go only once the title is as short as it gets, which may be past 600 px.
  expect(seen.slice(0, 5)).toEqual([
    '',
    'keys',
    'keys detail',
    'keys detail as',
    'keys detail as cut',
  ]);
  const { apart, heard } = await status(page);
  expect([apart, heard]).toEqual([true, true]);
});

test('the header’s first row says what it gave up in the merge status’s tooltip, gives up the status’s words only once its title is as short as it gets, and nothing in it is drawn over another', async () => {
  const page = await open();
  expect(await at(page, 1440, TOP)).toEqual(['']);
  expect(await status(page)).toEqual({ apart: true, whole: true, heard: true });
  expect(await statusTip(page)).toContain('Merge panel');
  // The key chips go, and the detail, still heard and in the tooltip; the title and the verdict
  // stay whole.
  const [detail] = await fittedAt(page, [await widestGivingUp(page, 2)]);
  expect([detail!.steps, detail!.cut]).toEqual([['keys', 'detail'], false]);
  expect(await status(page)).toEqual({ apart: true, whole: true, heard: true });
  expect(await statusTip(page)).toContain('Ready to merge · Merge commit into comments/base');
  // The verdict's words go only once the title is as short as it gets: a pixel wider, they're there.
  const widest = await widestGivingUp(page, 5);
  const [title] = await fittedAt(page, [widest + 1]);
  expect(title!.steps).toEqual(['keys', 'detail', 'as', 'cut']);
  expect(title!.title).toBeLessThanOrEqual(49);
  // At last the verdict, which leaves its dot beside "Submit review…", what it says its tooltip.
  const [words] = await fittedAt(page, [widest]);
  expect(words!.steps).toEqual(ORDER.slice(0, -1));
  const narrow = await status(page);
  expect([narrow.apart, narrow.heard]).toEqual([true, true]);
  expect(await statusTip(page)).toContain('Ready to merge · Merge commit into comments/base');
  // And last the account's name, whole until then, which leaves its picture in a square as tall as
  // the header's controls, and who it is as its tooltip.
  const account = page.getByRole('button', { name: 'as rozed-bot' });
  const named = async () => [
    await account.evaluate((button) => button.getBoundingClientRect().width === 28),
    await account.getByText('rozed-bot', { exact: true }).isVisible(),
  ];
  const last = await widestGivingUp(page, 6);
  await fittedAt(page, [last + 1]);
  expect(await named()).toEqual([false, true]);
  await fittedAt(page, [last]);
  expect(await named()).toEqual([true, false]);
  await page.mouse.move(0, 0);
  await expect(page.locator('.tooltip')).toHaveCount(0);
  await account.hover();
  await expect(page.locator('.tooltip')).toContainText('as rozed-bot');
  // And back, as the room grows.
  expect(await at(page, 1440, TOP)).toEqual(['']);
});

test('the merge status’s tooltip, pointed at again before it has gone, says what its row has given up since it opened', async () => {
  const page = await open();
  // A tooltip takes a second to go here, so the pointer is back well before it has.
  await page.addStyleTag({
    content: '.tooltip[data-ending-style] { transition-duration: 1s !important; }',
  });
  const width = await widestGivingUp(page, 2);
  expect(await at(page, 1440, TOP)).toEqual(['']);
  expect(await statusTip(page)).toContain('Merge panel');
  // The row gives up the status's detail, and the pointer goes off the status and back.
  const [detail] = await fittedAt(page, [width]);
  expect(detail!.steps).toEqual(['keys', 'detail']);
  const box = (await page.locator('#header button').first().boundingBox())!;
  await page.mouse.move(0, 0);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator('.tooltip')).toContainText(
    'Ready to merge · Merge commit into comments/base',
  );
});

test('narrowed, a pull request’s tab gives up its stack’s count and its repository for a few words of its title, and its number only for the title’s first letters', async () => {
  const page = await open();
  await inTheAppsFont(page);
  const seen = await page.evaluate(async () => {
    const strip = document.getElementById('tabs')!;
    const labels = [...strip.querySelectorAll<HTMLElement>('.give-up')];
    const found: { tab: string; width: number; steps: string; title: number }[] = [];
    for (let width = 280; width >= 120; width -= 8) {
      strip.style.setProperty('--lo-tab-w', `${width}px`);
      await window.waits.resized(`the tabs laid out ${width} px wide`, labels[0]!);
      for (const label of labels) {
        found.push({
          tab: label.closest('[data-tab]')!.getAttribute('data-tab')!,
          width,
          steps: label.getAttribute('data-gave-up') ?? '',
          title: label.lastElementChild!.getBoundingClientRect().width,
        });
      }
    }
    return found;
  });
  const of = (tab: string) => seen.filter((each) => each.tab === tab);
  const stepsOf = (tab: string) => [...new Set(of(tab).map((each) => each.steps))];
  // On screen or not, with its state's ball or a spinner in its place, the narrowest keeps a number
  // of six digits, with a pixel or two to spare. One of more digits than any has loses it last.
  expect(stepsOf('selected'), JSON.stringify(seen)).toEqual(['', 'stack', 'stack repo']);
  expect(stepsOf('refreshing')).toEqual(['', 'stack', 'stack repo']);
  expect(stepsOf('long')).toEqual(['', 'stack', 'stack repo', 'stack repo number']);
  for (const { steps, title } of seen) {
    expect(title).toBeGreaterThanOrEqual(steps.includes('repo') ? 20 : 64);
  }
  // On screen, its close button covers what's left of the title there, and its number says it all.
  await page.locator('#tabs [data-tab="selected"] .lo-num').first().hover();
  await expect(page.locator('.tooltip')).toHaveText('rate-limits #140186 Back off between retries');
});

test('narrowed from 640 to 160 px, a diff’s note gives up its control, then its facts after the first one at a time, each only once it doesn’t fit, as what’s given up but still heard takes no room', async () => {
  const page = await open();
  const widths = Array.from({ length: 21 }, (_, step) => 640 - step * 24);
  const seen = await page.evaluate(async (each) => {
    const frame = document.getElementById('note')!;
    const row = frame.querySelector<HTMLElement>('.give-up')!;
    const group = row.querySelector<HTMLElement>('[data-fit]')!;
    const fits = () => row.scrollWidth <= row.clientWidth && group.scrollWidth <= group.clientWidth;
    const found: { width: number; steps: string; needed: boolean; shown: number }[] = [];
    for (const width of each) {
      frame.style.width = `${width}px`;
      // One frame: the row fits itself in its own resize observer, made before this one.
      await window.waits.resized(`the note laid out ${width} px wide`, frame);
      const steps = row.getAttribute('data-gave-up') ?? '';
      // Drawn with one step fewer, the row or what it keeps whole runs past its end.
      const fewer = steps.split(' ').filter(Boolean).slice(0, -1).join(' ');
      if (fewer === '') row.removeAttribute('data-gave-up');
      else row.setAttribute('data-gave-up', fewer);
      const needed = steps === '' || !fits();
      if (steps !== '') row.setAttribute('data-gave-up', steps);
      const shown = [...group.children].filter((part) => part.getClientRects()[0]!.width > 1);
      found.push({ width, steps, needed, shown: shown.length });
    }
    return found;
  }, widths);
  let before = 0;
  for (const { width, steps, needed, shown } of seen) {
    expect(needed, `${width} px: ${steps}`).toBe(true);
    // A fact at a time, and none back as the row narrows.
    const facts = steps.split(' ').filter((step) => step.startsWith('drop')).length;
    expect(shown, `${width} px: ${steps}`).toBe(4 - facts);
    expect(facts, `${width} px`).toBeGreaterThanOrEqual(before);
    before = facts;
  }
  // Each fact went, down to what it compares.
  expect(before).toBe(3);
});

test('narrowed from 960 to 400 px, the bar over a file shown whole cuts its folders short before they go, and then its buttons, each only once it doesn’t fit', async () => {
  const page = await open();
  const widths = Array.from({ length: 36 }, (_, step) => 960 - step * 16);
  const seen = await page.evaluate(async (each) => {
    const frame = document.getElementById('file')!;
    const row = frame.querySelector<HTMLElement>('.give-up')!;
    const folders = row.querySelector<HTMLElement>('[data-cuts="folders"]')!;
    const found: { steps: string; folders: number; spare: number }[] = [];
    for (const width of each) {
      frame.style.width = `${width}px`;
      // One frame: the row fits itself in its own resize observer, made before this one.
      await window.waits.resized(`the bar laid out ${width} px wide`, frame);
      const steps = row.getAttribute('data-gave-up') ?? '';
      const spare = row.querySelector<HTMLElement>('.flex-1')!.offsetWidth;
      found.push({ steps, folders: folders.offsetWidth, spare });
    }
    return found;
  }, widths);
  const cut = seen.filter(({ steps }) => steps.endsWith('folders'));
  // Down to the least of them, a step of 16 px at a time, with no room left beside them meanwhile.
  expect(Math.min(...cut.map(({ folders }) => folders))).toBeLessThan(48 + 16);
  expect(cut.map(({ spare }) => spare)).toEqual(cut.map(() => 8));
  // Then they go, and each button after them, and never one that a wider bar did without.
  const gone = seen.map(({ steps }) => steps.split(' ').length);
  expect(gone).toEqual(gone.toSorted((a, b) => a - b));
  expect(seen.at(-1)!.steps).toContain('drop3');
});
