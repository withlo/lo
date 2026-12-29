// An overview written for an older push, in the app: Lo, started on the replay server as
// rozed-bot, opens rozed-dev/e2e#80, whose overview was written for its first push, r1, while the
// pull request is at its second, r2. The overview says so from its first frame, with how much
// changed since once the local copy is there; flags the code block on lines r2 changed, its code
// still r1's; compares r1 with r2 in the diff when asked; marks r1 in the revision picker as the
// revision it describes; and marks the lines it explains in the diff, mapped to r2, each with a
// note. A comment on a block whose lines r2 changed goes on the file, and on a block of a file the
// pull request leaves alone, on the pull request. Nothing on screen moves without the reader as all
// that comes in.

import { writeFileSync } from 'node:fs';

import { APP_PULL, writeAppRemote } from '@lo/testing/git';
import { serveReplay, type ReplayServer } from '@lo/testing/server';
import type { ElectronApplication, Page } from '@playwright/test';

import {
  appFolder,
  expect,
  frontOf,
  KEYCHAIN,
  keysToDiff,
  sizeWindow,
  test as base,
  type Held,
} from './app.ts';

declare global {
  interface Window {
    /** What moved on the overview while a test watched it, on a frame the reader gave no input. */
    loStaleMoved?: string[];
    /** Stops watching. */
    loStaleStill?: boolean;
  }
}

/** A stand-in token, never a real one: the cassette was recorded with the same. */
const TOKEN = 'gho_FAKE_E2E_ACCOUNT';

const test = base.extend<{
  github: ReplayServer;
  remote: string;
  tokenFile: string;
  /** The cassette GitHub answers from. */
  cassette: string;
  /** Whether the remote is written only once the test says, so the local copy comes late. */
  lateRemote: boolean;
  /**
   * Whether GitHub holds back the pull request's revisions until the test lets go of them, so
   * until then Lo names each commit by its short id.
   */
  holdRevisions: boolean;
  /** Lets go of what GitHub holds back. */
  held: Held;
  /** Where Lo finds GitHub: the replay server, or one in front of it that holds requests back. */
  githubOrigin: string;
}>({
  cassette: ['app_e2e', { option: true }],
  lateRemote: [false, { option: true }],
  holdRevisions: [false, { option: true }],
  github: async ({ cassette }, use) => {
    const server = await serveReplay(cassette);
    await use(server);
    await server.close();
  },
  // oxlint-disable-next-line no-empty-pattern
  held: async ({}, use) => {
    const waiting: (() => void)[] = [];
    let released = false;
    await use({
      released: () =>
        released ? Promise.resolve() : new Promise<void>((resolve) => waiting.push(resolve)),
      release() {
        released = true;
        for (const resolve of waiting.splice(0)) resolve();
      },
    });
    released = true;
    for (const resolve of waiting.splice(0)) resolve();
  },
  githubOrigin: async ({ github, holdRevisions, held }, use) => {
    const origin = new URL(github.urls.api).origin;
    if (!holdRevisions) {
      await use(origin);
      return;
    }
    const front = await frontOf(origin, (_url, body) =>
      body.includes('"operationName":"PullRequestRevisions"') ? held.released() : undefined,
    );
    await use(front.origin);
    await front.close();
  },
  remote: async ({ lateRemote }, use) => {
    const folder = test.info().outputPath('remote');
    await use(lateRemote ? `file://${folder}` : writeAppRemote(folder));
  },
  // Playwright reads a fixture's dependencies from its first parameter, which must be a pattern.
  // oxlint-disable-next-line no-empty-pattern
  tokenFile: async ({}, use) => {
    const file = test.info().outputPath('token');
    writeFileSync(file, `${TOKEN}\n`);
    await use(file);
  },
  launch: async ({ githubOrigin, remote, tokenFile }, use) => {
    await use({
      args: [appFolder, ...KEYCHAIN],
      env: {
        LO_GITHUB: githubOrigin,
        LO_TEST_TOKEN_FILE: tokenFile,
        LO_GIT_REMOTE: remote,
      },
    });
  },
});

/** Waits for the account from the token file, then opens #80's tab, and returns its id. */
async function open(page: Page): Promise<string> {
  await expect
    .poll(async () => JSON.stringify(await page.evaluate(() => window.lo.invoke('accounts.list'))))
    .toContain('rozed-bot');
  const reply = await page.evaluate(
    (number) =>
      window.lo.invoke('tab.open', { kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number }),
    APP_PULL.number,
  );
  if (!reply.ok || typeof reply.value !== 'string') throw new Error(JSON.stringify(reply));
  return reply.value;
}

/** What main has of a tab's overview, as the window asks it. */
async function current(page: Page, id: string): Promise<unknown> {
  const reply = await page.evaluate((tab) => window.lo.invoke('overview.current', { id: tab }), id);
  return reply.ok ? reply.value : reply;
}

/**
 * Watches, every frame from now until the test stops it, where each of the overview's article's
 * children on screen is, the banner among them, and says each time one has moved on a frame the
 * reader gave no input: from the first frame the overview is drawn. A frame within half a second of
 * the reader's wheel, keys, pointer or a change in the window's size takes where each is as its
 * place, once it's held two frames running. One counts as moved once it's been away from its
 * place two frames running, so a change made up for before it's painted doesn't count.
 */
async function watchStill(page: Page): Promise<void> {
  await page.evaluate(() => {
    const moved: string[] = [];
    window.loStaleMoved = moved;
    window.loStaleStill = false;
    let input = Number.NEGATIVE_INFINITY;
    for (const type of ['wheel', 'keydown', 'pointerdown', 'resize']) {
      window.addEventListener(type, () => (input = performance.now()), { capture: true });
    }
    let article: Element | null = null;
    let watched: { block: Element; y: number; away: number }[] = [];
    let before: { block: Element; y: number }[] = [];
    const onScreen = () => {
      const scroller = article?.closest('.lo-ov');
      if (!article || !scroller) return [];
      const box = scroller.getBoundingClientRect();
      // Its blocks, a section's read through its body, as the article holds them.
      const blocks = [...article.children].flatMap((child) =>
        child.classList.contains('lo-section')
          ? [...(child.querySelector(':scope > * > .lo-section__body')?.children ?? [])]
          : [child],
      );
      return blocks.flatMap((block) => {
        const { top, bottom } = block.getBoundingClientRect();
        return bottom > box.top && top < box.bottom ? [{ block, y: top, away: 0 }] : [];
      });
    };
    const tick = () => {
      // An article laid out but not yet seen, as its code blocks draw, isn't drawn yet.
      const found = document.querySelector('[data-lo-overview="shown"] .lo-ov__article');
      const now = found?.checkVisibility({ visibilityProperty: true }) ? found : null;
      if (now !== article || performance.now() - input < 500) {
        const fresh = now !== article;
        article = now;
        const seen = onScreen();
        const held =
          seen.length === before.length &&
          seen.every(
            (each, at) =>
              each.block === before[at]?.block && Math.abs(each.y - before[at].y) <= 0.5,
          );
        if (fresh || held) watched = seen;
        before = seen;
      } else {
        before = [];
        for (const each of watched) {
          const y = each.block.isConnected ? each.block.getBoundingClientRect().top : undefined;
          const off = y === undefined || Math.abs(y - each.y) > 0.5;
          each.away = off ? each.away + 1 : 0;
          if (each.away === 2) {
            moved.push(`${each.block.textContent?.slice(0, 40)} from ${each.y} to ${y}`);
          }
        }
      }
      if (!window.loStaleStill) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/** Stops watching, and says what moved. */
async function stillMoved(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    window.loStaleStill = true;
    return window.loStaleMoved ?? [];
  });
}

/** The overview's view, showing an overview. */
const shown = (page: Page) =>
  page.locator('[data-lo-middle-view="overview.view"] [data-lo-overview="shown"]');

/** The view switch's tab for the overview. */
const overviewTab = (page: Page) =>
  page.getByRole('tablist', { name: 'View' }).getByRole('tab').filter({ hasText: 'Overview' });

/** The view switch's tab for the diff. */
const diffTab = (page: Page) =>
  page.getByRole('tablist', { name: 'View' }).getByRole('tab').filter({ hasText: 'Diff' });

/**
 * The lines the diff marks as the overview explains them, each as `path from-to block`, the block
 * by its place in the overview (and a step's in its walkthrough), sorted.
 */
async function explained(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const diff = window.loDiff;
    if (!diff) return [];
    const paths = new Map(diff.files.map((file) => [file.id, file.path]));
    return diff
      .explained()
      .flatMap((mark) =>
        mark.kind === 'overview'
          ? [
              `${paths.get(mark.at.file)} ${mark.at.from}-${mark.at.to} ${mark.block.slice(mark.block.indexOf('.') + 1)}`,
            ]
          : [],
      )
      .toSorted();
  });
}

/** The banner over the overview, saying what it was written for and what changed since. */
const banner = (page: Page) => shown(page).locator('.lo-ov-stale');

/** The code block that shows `lines` of `path`. */
const codeBlock = (page: Page, path: string, lines: string) =>
  shown(page)
    .locator('.lo-codeblock')
    .filter({ has: page.locator('.lo-codeblock__path', { hasText: path }) })
    .filter({ has: page.locator('.lo-codeblock__lines', { hasText: lines }) });

/** Opens #80 on its overview, at 1100×800, and returns its tab's id. */
async function opened(app: ElectronApplication, page: Page): Promise<string> {
  await sizeWindow(app, 1100, 800);
  const id = await open(page);
  await expect(overviewTab(page).getByRole('img')).toBeVisible({ timeout: 20_000 });
  await overviewTab(page).click();
  await expect(shown(page)).toBeVisible();
  return id;
}

test('says it was written for r1 from its first frame, and flags the block on lines r2 changed; and keeps the banner as tall whatever its labels and what changed since say, at any width', async ({
  app,
  page,
}) => {
  test.setTimeout(90_000);
  const refused: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy|Refused to/i.test(message.text())) refused.push(message.text());
  });
  const id = await opened(app, page);

  await test.step('says it was written for r1 from its first frame, and flags the block on lines r2 changed', async () => {
    await expect(banner(page).locator('.lo-ov-stale__title')).toHaveText('Written for r1 · now r2');
    await expect(banner(page).getByRole('button')).toHaveText(['Compare r1 → r2']);
    const room = await banner(page).evaluate((element) => element.getBoundingClientRect().height);

    // Once the local copy is there: one file changed since, the parser alone (the README came with
    // the base it was rebased onto).
    await expect
      .poll(() => current(page, id), { timeout: 30_000 })
      .toMatchObject({ code: 'ready' });
    await expect(banner(page).locator('.lo-ov-stale__sub')).toHaveText('1 file changed', {
      timeout: 20_000,
    });
    expect(await banner(page).evaluate((element) => element.getBoundingClientRect().height)).toBe(
      room,
    );

    // The block on lines r2 changed is flagged, its code still r1's, its changed line marked.
    const parser = codeBlock(page, 'src/parser.ts', ':7–10');
    await expect(parser.locator('[data-lo-code="drawn"]')).toBeAttached({ timeout: 20_000 });
    const flag = parser.locator('.lo-codeblock__flag');
    await expect(flag).toContainText(
      'Line 7 changed in r2 · lines added after line 8 · showing r1',
    );
    await expect(flag.getByRole('button', { name: 'Compare r1 → r2' })).toBeVisible();
    await expect(parser.locator('.cm-gutterElement.is-stale')).toHaveText(['7']);
    expect(await parser.locator('[data-lo-code] .cm-line.lo-line-add').allTextContents()).toEqual([
      '/** Splits `input` into lines, on `\\n` or `\\r\\n`. */',
      '  return input.split(/\\r?\\n/).map((text, index) => ({ number: index + 1, text }));',
    ]);

    // Blocks on lines r2 left alone, and on a file only the base changed, aren't.
    for (const [path, lines] of [
      ['src/format.ts', ':1–3'],
      ['src/format.ts', ':5–8'],
      ['README.md', ':1–4'],
    ] as const) {
      const block = codeBlock(page, path, lines);
      await block.scrollIntoViewIfNeeded();
      await expect(block.locator('[data-lo-code="drawn"]')).toBeAttached({ timeout: 20_000 });
      await expect(block.locator('.lo-codeblock__flag')).toHaveCount(0);
    }
  });

  await test.step('a comment on a block whose lines r2 changed goes on the file, and on a file the pull request leaves alone, on the pull request', async () => {
    const boxes = shown(page).locator('.lo-diffcomposer');
    // Beside lines, as threads show, a block's box opens in the popover over the overview.
    const popover = shown(page).locator('.lo-ov > .lo-threadpop');
    // The block's menu, on the parser's lines r2 changed: on the file, under the block's last line.
    const parser = codeBlock(page, 'src/parser.ts', ':7–10');
    await parser.scrollIntoViewIfNeeded();
    // At its corner, its own: a right-click on its code is the line's.
    await parser.click({ button: 'right', position: { x: 4, y: 4 } });
    await page
      .getByRole('menu', { name: 'Block actions' })
      .getByRole('menuitem', { name: /^Comment on lines/ })
      .click();
    const onFile = popover.locator('.lo-diffcomposer');
    const head = onFile.locator('.lo-diffcomposer__head');
    await expect(head).toContainText('File', { timeout: 20_000 });
    await expect(head).toContainText('These lines changed since r1.');
    await expect(onFile.locator('.cm-content')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(boxes).toHaveCount(0);

    // `c` on a line of the README's block, which the pull request doesn't touch.
    const readme = codeBlock(page, 'README.md', ':1–4');
    await readme.scrollIntoViewIfNeeded();
    await readme.locator('.cm-line:visible').first().click();
    await page.keyboard.press('c');
    const onPull = popover.locator('.lo-diffcomposer');
    await expect(onPull.locator('.lo-diffcomposer__head')).toContainText('Pull request', {
      timeout: 20_000,
    });
    await expect(onPull).toContainText('This pull request doesn’t change this file.');
    await expect(onPull.locator('.cm-content')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(boxes).toHaveCount(0);
  });

  await test.step('keeps the banner as tall whatever its labels and what changed since say, at any width', async () => {
    await expect(banner(page).locator('.lo-ov-stale__sub')).toContainText('changed', {
      timeout: 20_000,
    });
    for (const width of [1440, 1100, 1020, 980, 900, 760, 700]) {
      await sizeWindow(app, width, 800);
      // A copy beside it, as wide, saying what it says before the revisions come, the commits by
      // their short ids, and before the local copy, nothing of what changed; and the most it says.
      const heights = await banner(page).evaluate((element) => {
        const holder = element.parentElement;
        const copy = holder?.cloneNode(true);
        if (!holder || !(copy instanceof HTMLElement)) return [];
        holder.after(copy);
        const height = () => copy.firstElementChild?.getBoundingClientRect().height;
        const compare = copy.querySelector('.lo-ov-stale__actions button');
        const sub = copy.querySelector('.lo-ov-stale__sub');
        if (!compare || !sub) return [];
        const seen = [element.getBoundingClientRect().height, height()];
        compare.textContent = 'Compare 45e4f22 → 57cc4a6';
        seen.push(height());
        sub.textContent = '';
        seen.push(height());
        sub.textContent = '128 files changed';
        seen.push(height());
        copy.remove();
        return seen;
      });
      expect(heights, String(width)).toHaveLength(5);
      expect(new Set(heights).size, `${width}: ${heights.join(', ')}`).toBe(1);
    }
  });

  expect(refused).toEqual([]);
});

test.describe('while the local copy and the revisions come late', () => {
  test.use({ cassette: 'app_e2e_late', lateRemote: true, holdRevisions: true });

  // What changed since has its line held from the first frame, beside the button or, where the
  // button doesn't fit beside the text, over it; and the banner and a block's flag are laid out for
  // the commits' short ids, the widest their labels say, whatever they say now.
  test('nothing on screen moves from the first frame as what changed since and the revisions’ names fill in, at 760 wide', async ({
    app,
    page,
    held,
  }) => {
    test.setTimeout(90_000);
    await sizeWindow(app, 760, 900);
    await watchStill(page);
    const id = await open(page);
    await expect(overviewTab(page).getByRole('img')).toBeVisible({ timeout: 20_000 });
    await overviewTab(page).click();
    await expect(shown(page)).toBeVisible();
    await expect
      .poll(() => current(page, id), { timeout: 20_000 })
      .toMatchObject({ code: 'failed' });
    // Without the local copy or the revisions, it says what it was written for, and where the pull
    // request is, by the commits' short ids.
    const title = banner(page).locator('.lo-ov-stale__title').first();
    await expect(title).toHaveText(/^Written for [0-9a-f]{7} · now [0-9a-f]{7}$/);
    await expect(banner(page).locator('.lo-ov-stale__sub')).toHaveText('');
    const tall = await banner(page).evaluate((element) => element.getBoundingClientRect().height);

    // The local copy comes, and with it how much changed and the flag.
    writeAppRemote(test.info().outputPath('remote'));
    await page.evaluate((tab) => window.lo.invoke('tab.retry', { id: tab }), id);
    await expect
      .poll(() => current(page, id), { timeout: 30_000 })
      .toMatchObject({ code: 'ready' });
    await expect(banner(page).locator('.lo-ov-stale__sub')).toHaveText('1 file changed', {
      timeout: 20_000,
    });
    const flag = codeBlock(page, 'src/parser.ts', ':7–10').locator('.lo-codeblock__flag');
    await expect(flag).toBeVisible({ timeout: 20_000 });
    await expect(flag).toContainText(/showing [0-9a-f]{7}/);

    // The revisions come, and with them their names.
    held.release();
    await expect(title).toHaveText('Written for r1 · now r2', { timeout: 20_000 });
    await expect(flag).toContainText('showing r1');
    await page.waitForTimeout(1500);
    expect(await stillMoved(page)).toEqual([]);
    expect(await banner(page).evaluate((element) => element.getBoundingClientRect().height)).toBe(
      tall,
    );
  });
});

test('marks the lines it explains in the diff at r2, opens what it says of them, and goes there; and compares r1 with r2 in the diff, and marks r1 in the picker as the revision it describes', async ({
  app,
  page,
}) => {
  test.setTimeout(120_000);
  const id = await opened(app, page);

  await test.step('marks the lines it explains in the diff at r2, opens what it says of them, and goes there', async () => {
    await expect
      .poll(() => current(page, id), { timeout: 30_000 })
      .toMatchObject({ code: 'ready' });
    // Seen, once its first blocks have drawn. "Show in overview" asks for a block's focus
    // once, and a block can't take it while the overview is hidden for its first draw, which ends at
    // the bound on what a tab holds back if it doesn't end sooner: left for the diff before then,
    // the ask would race that bound.
    await expect(shown(page).locator('.lo-ov')).not.toHaveClass(/is-drawing/, { timeout: 10_000 });
    await diffTab(page).click();
    const diff = page.locator('[data-lo-middle-view="diff.view"] .lo-diffview');
    await expect(diff).toBeVisible({ timeout: 20_000 });

    // Mapped from r1 to r2: src/parser.ts's line 7 changed and a line was added after line 8, so
    // its blocks mark the lines on either side and neither of those. Nothing marks README.md, which
    // the pull request doesn't change, or src/cache.ts, which isn't there.
    await expect
      .poll(() => explained(page), { timeout: 30_000 })
      .toEqual([
        // The code blocks (6 and 8), the figure's part (9) and the walkthrough's third step (10.2).
        'src/format.ts 1-3 6',
        'src/format.ts 5-8 8',
        'src/format.ts 6-8 10.2',
        'src/format.ts 6-8 9',
        // The code block (4), the figure's part and the walkthrough's first two steps.
        'src/parser.ts 10-11 10.0',
        'src/parser.ts 10-11 4',
        'src/parser.ts 10-11 9',
        'src/parser.ts 14-16 10.1',
        'src/parser.ts 8-8 10.0',
        'src/parser.ts 8-8 4',
        'src/parser.ts 8-8 9',
        'src/text/wrap.ts 2-15 9',
      ]);

    // src/format.ts at the top: the ball on line 3 opens the note of the block on lines 1–3, its
    // last, and Esc in the diff closes it.
    await keysToDiff(page);
    const format = await page.evaluate(
      () => window.loDiff?.files.find((file) => file.path === 'src/format.ts')?.id,
    );
    if (format === undefined) throw new Error('The diff has no src/format.ts.');
    await page.evaluate(
      (file) => window.loDiff?.scrollTo({ at: { kind: 'header', file, side: 'new' }, offset: 0 }),
      format,
    );
    // Once it's there. The view moves the header on its next frame, and a click before then lets
    // go of it, as any of the reader's does: the file stays at the foot of the screen, with its
    // note below it.
    await expect
      .poll(() =>
        page.evaluate((file) => {
          const top = window.loDiff?.probe.spotTop({ kind: 'header', file, side: 'new' });
          const frame = document
            .querySelector('[data-lo-middle-view="diff.view"] .lo-diffview')
            ?.getBoundingClientRect();
          return top === undefined || !frame ? undefined : Math.round(top - frame.top);
        }, format),
      )
      .toBe(0);
    // The ball beside the line, among those the editor draws around it, once the line is drawn in
    // the diff.
    const ballOf = () =>
      page.evaluate((file) => {
        const line = { kind: 'line' as const, at: { file, side: 'new' as const, line: 3 } };
        const top = window.loDiff?.probe.spotTop(line);
        const bottom = window.loDiff?.probe.spotBottom(line);
        const frame = document
          .querySelector('[data-lo-middle-view="diff.view"] .lo-diffview')
          ?.getBoundingClientRect();
        if (top === undefined || bottom === undefined || !frame) return undefined;
        if (top < frame.top || bottom > frame.bottom) return undefined;
        // Side by side or inline, as the window has room for: the editor out of sight has no box.
        const balls = document.querySelectorAll(
          '[data-lo-middle-view="diff.view"] .lo-ovcolumn .lo-ov-marker',
        );
        const found = [...balls].find((each) => {
          const box = each.getBoundingClientRect();
          const middle = (box.top + box.bottom) / 2;
          return middle >= top && middle <= bottom;
        });
        const box = found?.getBoundingClientRect();
        return box && { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
      }, format);
    await expect.poll(ballOf).toBeDefined();
    const ball = await ballOf();
    if (!ball) throw new Error('src/format.ts’s line 3 has no ball.');
    await page.mouse.click(ball.x, ball.y);
    // Beside lines, in the threads' popover, pinned.
    const note = diff.locator('.lo-threadpop [data-note-key]:visible');
    await expect(note).toHaveCount(1);
    await expect(note.getByRole('group')).toHaveAccessibleName('Overview note, lines 1–3');
    await expect(note.locator('[data-pop-head]')).toContainText('OverviewLines 1–3How it works');
    await expect(note.locator('[data-note-text]')).toHaveText(
      'The formatter takes its Line from the new path, and passes wrap on from where it lives now:',
    );
    // As the overview draws its words: its code as code.
    await expect(note.locator('[data-note-text] p code')).toHaveText(['Line', 'wrap']);
    await expect(note.getByRole('button', { name: 'Show in overview' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(note).toHaveCount(0);

    // "Show in overview" goes to the block, with focus, and `⌃o` comes back to the line the
    // note is under, the mark's last, with the screen where it was.
    await page.mouse.click(ball.x, ball.y);
    // On screen, so clicking it scrolls nothing first: the screen the diff is left on is the one
    // the ball was found on.
    const show = note.getByRole('button', { name: 'Show in overview' });
    await expect(show).toBeInViewport();
    await show.click();
    await expect(shown(page)).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() =>
          document.activeElement?.closest('[data-lo-block]')?.getAttribute('data-lo-block'),
        ),
      )
      .toBe('6');
    await page.keyboard.press('Control+o');
    await expect(diff).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const at = window.loDiff?.probe.cursor()?.at;
          return at?.kind === 'line' && 'line' in at.at ? at.at : undefined;
        }),
      )
      .toMatchObject({ file: format, side: 'new', line: 3 });
    expect(await ballOf()).toEqual(ball);
  });

  // The diff has the middle now: back to the overview, and its banner's way to compare.
  await overviewTab(page).click();
  await expect(shown(page)).toBeVisible();

  await test.step('compares r1 with r2 in the diff, and marks r1 in the picker as the revision it describes', async () => {
    const compare = banner(page).getByRole('button', { name: 'Compare r1 → r2' });
    await expect(compare).not.toHaveAttribute('aria-disabled', 'true', { timeout: 20_000 });
    await compare.click();

    // The diff, comparing r1 with r2 once the local copy has both.
    await expect(page.locator('[data-lo-middle-view="diff.view"] .lo-diffview')).toBeVisible({
      timeout: 20_000,
    });
    const header = page.locator('header').getByRole('button', { name: /→/ });
    await expect(header).toContainText('r1 → r2', { timeout: 20_000 });

    // `gv` opens the picker, which marks r1 as the revision the overview describes, and no other.
    await keysToDiff(page);
    await page.keyboard.press('g');
    await page.keyboard.press('v');
    const picker = page.getByRole('listbox', { name: 'Compare revisions' });
    await expect(picker).toBeFocused();
    await expect(picker.locator(`[data-key="${APP_PULL.firstHead}"]`)).toContainText('Overview');
    await expect(picker.locator(`[data-key="${APP_PULL.firstHead}"] .lo-ovmark`)).toHaveCount(1);
    await expect(picker.locator('.lo-ovmark')).toHaveCount(1);
    await expect(picker.locator(`[data-key="${APP_PULL.head}"]`)).not.toContainText('Overview');
  });
});
