// The diff in the app: Lo started on the replay server, as rozed-bot, opens rozed-dev/e2e#80 and
// draws every changed file in one scroll, in the left panel's order, each starting out as it should,
// and answers the diff's keys. Without git, it draws GitHub's diff, hunks only.

import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { buffer } from 'node:stream/consumers';

import { APP_PULL, writeAppRemote } from '@lo/testing/git';
import { serveReplay, type ReplayServer } from '@lo/testing/server';
import type { Mark, Place, Probe, ThreadView, Viewport } from '@lo/ui/code';
import type { ElectronApplication, Locator, Page } from '@playwright/test';

import {
  appFolder,
  barItem,
  browsed,
  clickBarItem,
  dataFolder,
  DIFF_FIRST,
  DIFF_FIRST_VIM,
  expect,
  FIND,
  keepMenus,
  KEYCHAIN,
  keysToDiff,
  rowOver,
  settingsPath,
  sizeWindow,
  tabBanners,
  test as base,
} from './app.ts';
import { holdFiles } from './ports.ts';
import { startTrace, styled } from './trace.ts';

declare global {
  interface Window {
    /** The diff on screen, which a build run from source gives the smoke test. */
    loDiff?:
      | {
          probe: Probe;
          draws: number;
          files: { id: string; path: string }[];
          viewport(): Viewport;
          scrollTo(viewport: Viewport): boolean;
          filesOnScreen(): readonly string[];
          close(file: string): void;
          setMarks(marks: readonly Mark[]): void;
          openNote(at: Place): boolean;
          explained(): readonly Mark[];
          threads(): readonly ThreadView[];
        }
      | undefined;
    /**
     * When each frame's animation callbacks ran while a test timed them, on the page's clock, in
     * milliseconds.
     */
    loFrames?: number[];
    /** Where the diff was scrolled to at each frame while a test timed them. */
    loTops?: number[];
    /** Whether the local copy's files have all gone in, as a frame a test timed saw. */
    loCame?: boolean;
    /**
     * What moved on the page while a test watched it: the line at the top of the screen, or the one
     * in its middle, on a frame the reader gave no input.
     */
    loMoved?: string[];
    /** Stops watching. */
    loStill?: boolean;
    /** Each change, frame by frame, in where a row is, the box and the scroll, while a test traces it. */
    loTrace?: string[];
    /**
     * Where a line was drawn as each frame started, and how many views the page had drawn, while
     * a test watched it.
     */
    loLine?: { draws: number; y: number | undefined }[];
    /**
     * While a test watches jumps: each frame, how many had landed and where the cursor's line was;
     * and each change that came, with how many had landed by then, the scroll as it came, and the
     * scroll as the last one landed.
     */
    loJumps?: {
      frames: { jumps: number; top: number; onScreen: boolean }[];
      changes: { jumps: number; scroll: number; landed: number }[];
      /** Whether it has watched long enough: 1.5 s from when it began, and the jump has shown. */
      done: boolean;
    };
  }
}

/** A stand-in token, never a real one: the cassette was recorded with the same. */
const TOKEN = 'gho_FAKE_E2E_ACCOUNT';

const test = base.extend<{
  github: ReplayServer;
  remote: string;
  tokenFile: string;
  /** Whether Lo starts without git, so it has only GitHub's diff. */
  noGit: boolean;
  /** The cassette GitHub answers from. */
  cassette: string;
  /** Whether the remote is written only once the test says, so the local copy comes late. */
  lateRemote: boolean;
  /**
   * How long GitHub takes to list the repository's files, in milliseconds, which the tree waits
   * for, as does every request queued after it.
   */
  slowTree: number;
  /**
   * How many files GitHub lists after the pull request's own, made here, the last two each with a
   * review thread.
   */
  moreFiles: number;
  /** Where Lo finds GitHub: the replay server, or one in front of it that's slower or lists more. */
  githubOrigin: string;
}>({
  noGit: [false, { option: true }],
  cassette: ['app_e2e', { option: true }],
  lateRemote: [false, { option: true }],
  slowTree: [0, { option: true }],
  moreFiles: [0, { option: true }],
  github: async ({ cassette }, use) => {
    const server = await serveReplay(cassette);
    await use(server);
    await server.close();
  },
  githubOrigin: async ({ github, slowTree, moreFiles }, use) => {
    const origin = new URL(github.urls.api).origin;
    if (slowTree === 0 && moreFiles === 0) {
      await use(origin);
      return;
    }
    // Passes each request on to the replay server, holding the repository's files at the head back,
    // and nothing else, such as the overview's: a request held past the test's end would find the
    // replay server gone.
    const front = createServer((incoming, outgoing) => {
      void (async () => {
        const body = await buffer(incoming);
        if (incoming.url?.includes(`/git/trees/${APP_PULL.head}`)) {
          await new Promise((resolve) => setTimeout(resolve, slowTree));
        }
        const headers = new Headers();
        for (const [name, value] of Object.entries(incoming.headers)) {
          if (typeof value === 'string' && name !== 'host') headers.set(name, value);
        }
        const method = incoming.method ?? 'GET';
        const response = await fetch(`${origin}${incoming.url ?? '/'}`, {
          method,
          headers,
          body: method === 'GET' || method === 'HEAD' ? undefined : new Uint8Array(body),
          redirect: 'manual',
        });
        const out: Record<string, string> = {};
        response.headers.forEach((value, name) => {
          if (!['content-length', 'content-encoding', 'transfer-encoding'].includes(name)) {
            out[name] = value;
          }
        });
        outgoing.writeHead(response.status, out);
        const answer = Buffer.from(await response.arrayBuffer());
        const files = incoming.url?.includes(`/pulls/${APP_PULL.number}/files`);
        if (files && response.ok) outgoing.end(withMore(answer.toString(), moreFiles));
        else if (moreFiles > 0 && body.includes('"operationName":"ReviewThreads"')) {
          outgoing.end(threadsOn([madeFile(moreFiles - 2), madeFile(moreFiles - 1)]));
        } else outgoing.end(answer);
      })().catch(() => {
        // The test has ended, and the replay server with it: the request goes unanswered.
        outgoing.destroy();
      });
    });
    await new Promise<void>((resolve) => front.listen(0, '127.0.0.1', resolve));
    const address = front.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    await use(`http://127.0.0.1:${address.port}`);
    front.closeAllConnections();
    await new Promise((resolve) => front.close(resolve));
  },
  remote: async ({ lateRemote }, use) => {
    const folder = test.info().outputPath('remote');
    await use(lateRemote ? `file://${folder}` : writeAppRemote(folder));
  },
  // oxlint-disable-next-line no-empty-pattern
  tokenFile: async ({}, use) => {
    const file = test.info().outputPath('token');
    writeFileSync(file, `${TOKEN}\n`);
    await use(file);
  },
  launch: async ({ githubOrigin, remote, tokenFile, noGit }, use) => {
    await use({
      args: [appFolder, ...KEYCHAIN],
      env: {
        LO_GITHUB: githubOrigin,
        LO_TEST_TOKEN_FILE: tokenFile,
        LO_GIT_REMOTE: remote,
        ...(noGit ? { LO_GIT: 'none' } : {}),
      },
    });
  },
});

/** The name of the file {@link withMore} lists as its one at `index`, from 0. */
function madeFile(index: number): string {
  return `z-${String(index).padStart(2, '0')}.ts`;
}

/** GitHub's answer for the review threads, with one on the second line of each of `files`. */
function threadsOn(files: readonly string[]): string {
  const last = { hasNextPage: false, endCursor: null };
  const commit = { oid: APP_PULL.head };
  const nodes = files.map((path) => ({
    id: `PRRT_${path}`,
    path,
    subjectType: 'LINE',
    diffSide: 'RIGHT',
    startDiffSide: null,
    line: 2,
    startLine: null,
    originalLine: 2,
    originalStartLine: null,
    isOutdated: false,
    isResolved: false,
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
    comments: {
      totalCount: 1,
      pageInfo: last,
      nodes: [
        {
          id: `PRRC_${path}`,
          author: { __typename: 'User', login: 'rozed-bot' },
          body: `Why 3 in ${path}?`,
          state: 'SUBMITTED',
          createdAt: '2026-11-06T12:00:00Z',
          url: `https://github.com/rozed-dev/e2e/pull/${APP_PULL.number}#discussion_r1`,
          isMinimized: false,
          minimizedReason: null,
          viewerCanUpdate: true,
          viewerCanDelete: true,
          commit,
          originalCommit: commit,
          pullRequestReview: { id: 'PRR_1' },
        },
      ],
    },
  }));
  const resetAt = '2026-11-27T05:22:23Z';
  const rateLimit = { cost: 1, limit: 5000, remaining: 4958, used: 42, resetAt };
  const reviewThreads = { totalCount: nodes.length, pageInfo: last, nodes };
  return JSON.stringify({ data: { rateLimit, repository: { pullRequest: { reviewThreads } } } });
}

/**
 * GitHub's list of files, `answer`, with `count` more after them, which come last in the left panel
 * too: `z-00.ts` and on, each with its second line changed.
 */
function withMore(answer: string, count: number): string {
  const listed: unknown = JSON.parse(answer);
  const own: unknown[] = Array.isArray(listed) ? listed : [];
  const more = Array.from({ length: count }, (_, index) => ({
    sha: String(index).padStart(40, '0'),
    filename: madeFile(index),
    status: 'modified',
    additions: 1,
    deletions: 1,
    changes: 2,
    patch: `@@ -1,3 +1,3 @@\n const at = ${index};\n-const next = 2;\n+const next = 3;\n export { at };`,
  }));
  return JSON.stringify([...own, ...more]);
}

// The diff, not the overview, is what these tests open on.
test.use({ settings: DIFF_FIRST });

/** Waits for the account from the token file, then opens #80's tab, and returns its id. */
async function openE2e(page: Page): Promise<string> {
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

/** Opens #80 and waits for its diff, drawn from `from`. */
async function drawn(
  page: Page,
  from: 'local' | 'github' = 'local',
  { moves = true }: { moves?: boolean } = {},
): Promise<string> {
  const id = await openE2e(page);
  await expect
    .poll(
      async () => {
        const reply = await page.evaluate(
          (tab) => window.lo.invoke('diff.versions', { id: tab }),
          id,
        );
        return reply.ok ? reply.value : reply;
      },
      { timeout: 30_000 },
    )
    .toMatchObject({ at: APP_PULL.head, from });
  await expect(page.locator('.lo-diffview')).toBeVisible({ timeout: 20_000 });
  if (from === 'local') {
    await expect(page.getByText('GitHub’s diff', { exact: true })).toHaveCount(0, {
      timeout: 20_000,
    });
  }
  // The local copy's diff takes GitHub's place a file at a time, which the status bar counts.
  await expect(page.getByText(/^Diffing files · \d+ of \d+$/)).toHaveCount(0, { timeout: 20_000 });
  // Every file's diff is in once the moves are: they're found last. Inline, the sides' editors are
  // hidden, labels and all.
  if (moves) {
    await expect(page.locator('.lo-movedlabel:visible').first()).toBeVisible({ timeout: 20_000 });
  }
  return id;
}

/** The paths of the files the diff shows, in its order. */
function paths(page: Page): Promise<string[]> {
  return page.evaluate(() => window.loDiff?.files.map((file) => file.path) ?? []);
}

/** Where the cursor is: on a line or a header, by the file's path. */
async function cursor(page: Page) {
  return page.evaluate(() => {
    const reading = window.loDiff?.probe.cursor();
    if (!reading) return undefined;
    const id = reading.at.kind === 'line' ? reading.at.at.file : reading.at.file;
    const path = window.loDiff?.files.find((file) => file.id === id)?.path;
    return {
      path,
      header: reading.at.kind === 'header',
      line: reading.at.kind === 'line' ? reading.at.at.line : 0,
      side: reading.at.kind === 'line' ? reading.at.at.side : reading.at.side,
      pane: reading.pane,
    };
  });
}

/** Presses keys one after another, as typed. */
async function press(page: Page, ...keys: string[]): Promise<void> {
  for (const key of keys) await page.keyboard.press(key);
}

/** Puts the cursor in the diff, at the first header, on the new side, or inline. */
async function focusDiff(page: Page): Promise<void> {
  const added = page.locator('.lo-diffview .cm-editor:visible').last();
  await added.locator('.cm-content').focus();
  await press(page, 'g', 'g');
  await expect.poll(async () => (await cursor(page))?.header).toBe(true);
}

test('draws every changed file in the left panel’s order, each as it starts out, with no styles refused, and little styled twice', async ({
  page,
}) => {
  const refused: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy|Refused to/i.test(message.text())) refused.push(message.text());
  });
  await drawn(page);

  // The tree's order: folders before files, at each level.
  expect(await paths(page)).toEqual([
    'assets/mark.png',
    'data/numbers.txt',
    'src/text/wrap.ts',
    'src/format.ts',
    'src/legacy.ts',
    'src/parser.ts',
    'pnpm-lock.yaml',
  ]);
  const view = page.locator('.lo-diffview');
  // A binary file's header shows its two sizes and no counts; a large one waits for its button;
  // a lockfile starts closed. The right column draws all a header says.
  const mark = view.locator('.cm-editor .lo-diffhead[data-path="assets/mark.png"]');
  await expect(mark.last()).toContainText(/binary · \d+ B → \d+ B/);
  await expect(mark.locator('.lo-stat')).toHaveCount(0);
  await expect(view.getByText(/^Show [0-9,]+ lines$/).first()).toBeVisible();
  // The code src/format.ts moves to src/text/wrap.ts, highlighted, under the window's content
  // security policy.
  await expect(view.locator('.lo-movedlabel').first()).toContainText(/moved/i);
  await expect(view.locator('[class*="lo-syn-"]').first()).toBeVisible();
  // A rename, with the words it changed.
  await focusDiff(page);
  await press(page, ']', 'f', ']', 'f', ']', 'f', ']', 'f', ']', 'f');
  await expect.poll(async () => (await cursor(page))?.path).toBe('src/parser.ts');
  await expect(view.getByText('← src/parse.ts', { exact: true }).first()).toBeVisible();
  await expect(view.locator('.lo-word-add').first()).toBeVisible();
  // The lockfile, last, starts closed.
  await press(page, 'Shift+G');
  await expect(
    view.locator('.cm-editor .lo-diffhead--end[data-path="pnpm-lock.yaml"]').first(),
  ).toContainText('lockfile');
  await expect(view.getByText('Expand file').first()).toBeVisible();
  // What says so is a button, which opens the file as `za` does.
  await view.getByRole('button', { name: 'Expand file' }).first().click();
  await expect(view.getByText('Expand file')).toHaveCount(0);
  expect(refused).toEqual([]);

  // Focus going from the code to the window's middle and back has the browser work out the styles
  // of what shows it. One rule that asks about whatever is in an element with focus, and it works
  // out every element's, both times.
  const elements = await page.evaluate(() => document.querySelectorAll('*').length);
  const code = view.locator('.cm-editor:visible .cm-content').last();
  await code.focus();
  const count = await styled(page, () =>
    code.evaluate((each: HTMLElement) => {
      document.querySelector<HTMLElement>('main[data-lo-middle]')?.focus({ preventScroll: true });
      each.focus({ preventScroll: true });
    }),
  );
  expect(count).toBeGreaterThan(0);
  expect(count).toBeLessThan(elements / 2);

  // What opens over the window comes last in it. One rule that asks about what's in a last child, and
  // it works out every element's. The pointer goes by where the ball is, since a locator has styles
  // of its own worked out as it finds it.
  const ball = view.locator('.cm-editor:visible .lo-diffhead--end [role="checkbox"]').last();
  const box = (await ball.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  for (const [what, open, close] of [
    ['.lo-tip', () => page.mouse.move(x, y), () => page.mouse.move(0, 0)],
    [
      '[role="menu"]',
      () => page.mouse.click(x, y, { button: 'right' }),
      () => press(page, 'Escape'),
    ],
    ['[role="dialog"]', () => press(page, 'ControlOrMeta+Shift+p'), () => press(page, 'Escape')],
  ] as const) {
    const opened = await styled(page, async () => {
      await open();
      await page.waitForSelector(what);
    });
    expect(opened, what).toBeLessThan(elements / 2);
    await close();
    await expect(page.locator(what)).toHaveCount(0);
  }

  // Everything in the left panel's style worked out again, as when a view is shown: each element's
  // once, but for a few. A `::selection` that names more has its own, and both highlights', worked
  // out with it: four for each.
  const panel = page.locator('[data-lo-left]');
  const inside = await panel.evaluate((each) => each.querySelectorAll('*').length + 1);
  const anew = await styled(page, () =>
    panel.evaluate((each: HTMLElement) => {
      each.style.setProperty('--lo-probe', '1');
      return each.offsetHeight;
    }),
  );
  expect(anew).toBeGreaterThanOrEqual(inside);
  expect(anew).toBeLessThan(inside * 3);
});

test('answers its keys: files, changes, sides, layout, whitespace and folds, Esc on an overview’s note, and copying', async ({
  app,
  page,
}) => {
  await drawn(page);
  await focusDiff(page);
  const clipboard = () => app.evaluate(({ clipboard: board }) => board.readText());

  await test.step('a key held shows in the status bar, and no mode does, with Vim keys off', async () => {
    const status = page.locator('footer[aria-label="Status bar"]');
    await expect(status.locator('.mode-chip')).toHaveCount(0);
    const held = status.locator('[data-lo-keys-typed]');
    await press(page, 'g');
    await expect(held).toHaveText('g');
    await press(page, 'Escape');
    await expect(held).toHaveCount(0);
    // Lines selected show no mode either.
    await press(page, 'Shift+ArrowDown');
    await expect(status.locator('.mode-chip')).toHaveCount(0);
    await press(page, 'Escape');
    await focusDiff(page);
  });

  await test.step('files, changes, sides, layout, whitespace and folds', async () => {
    await press(page, ']', 'f');
    await expect.poll(async () => (await cursor(page))?.path).toBe('data/numbers.txt');
    await press(page, ']', 'f');
    await expect.poll(async () => (await cursor(page))?.path).toBe('src/text/wrap.ts');
    await press(page, '[', 'f');
    await expect.poll(async () => (await cursor(page))?.path).toBe('data/numbers.txt');

    // `za` loads the large file kept out.
    await press(page, 'z', 'a');
    await expect(page.locator('.lo-diffview').getByText(/^Show [0-9,]+ lines$/)).toHaveCount(0, {
      timeout: 20_000,
    });

    // To src/parser.ts's change, then across to the old side and back.
    await press(page, ']', 'f', ']', 'f', ']', 'f', ']', 'f', ']', 'c');
    await expect
      .poll(() => cursor(page))
      .toMatchObject({
        path: 'src/parser.ts',
        header: false,
        pane: 'new',
      });
    await press(page, 'Tab');
    await expect.poll(async () => (await cursor(page))?.pane).toBe('old');
    await press(page, 'Tab');
    await expect.poll(async () => (await cursor(page))?.pane).toBe('new');

    // The arrows in the file's header, or the one pinned for it, jump as `[c` and `]c` do, and leave
    // focus in the diff.
    const landed = await cursor(page);
    const arrow = (name: string) =>
      page
        .locator(
          `.lo-diffview .lo-diffhead[data-path="src/parser.ts"] button[aria-label="${name}"]`,
        )
        .filter({ visible: true })
        .first();
    await arrow('Previous change').click();
    await expect.poll(() => cursor(page)).not.toEqual(landed);
    await arrow('Next change').click();
    await expect.poll(() => cursor(page)).toEqual(landed);

    // `zR` opens the file's unchanged lines: src/parser.ts is the sixth file.
    const collapsed = page.locator('.lo-diffview [data-row^="c:5:"]');
    await expect(collapsed.first()).toBeVisible();
    await press(page, 'z', 'Shift+R');
    await expect(collapsed).toHaveCount(0);

    // `gi` lays it out inline, for every tab, and back.
    await press(page, 'g', 'i');
    await expect.poll(() => page.evaluate(() => window.loDiff?.probe.layout)).toBe('inline');
    await expect.poll(() => readSettings()).toMatchObject({ 'diff.layout': 'inline' });
    await press(page, 'g', 'i');
    await expect.poll(() => page.evaluate(() => window.loDiff?.probe.layout)).toBe('split');

    // `gw` hides changes to whitespace alone.
    await press(page, 'g', 'w');
    await expect(page.getByText('Whitespace changes hidden', { exact: true })).toBeVisible();
    await expect.poll(() => readSettings()).toMatchObject({ 'diff.whitespace': 'hide' });
    await press(page, 'g', 'w');
    await expect(page.getByText('Whitespace changes hidden', { exact: true })).toHaveCount(0);

    // `gx` opens the line in the pull request's changes on GitHub.
    await press(page, 'g', 'x');
    await expect
      .poll(() => browsed())
      .toEqual([
        expect.stringMatching(
          /^https:\/\/github\.com\/rozed-dev\/e2e\/pull\/80\/files#diff-[0-9a-f]{64}R\d+$/,
        ),
      ]);
  });

  await test.step('Esc closes an overview’s note, then does what it always does', async () => {
    await focusDiff(page);
    await press(page, ']', 'c');
    const at = await page.evaluate(() => {
      const reading = window.loDiff?.probe.cursor();
      return reading?.at.kind === 'line' ? reading.at.at : undefined;
    });
    if (!at) throw new Error('The cursor isn’t on a line.');
    const place = { file: at.file, side: at.side, line: at.line };
    await page.evaluate((line) => {
      window.loDiff?.setMarks([
        {
          kind: 'overview',
          at: { file: line.file, side: line.side, from: line.line, to: line.line },
          block: 'one',
          note: { label: 'Where to look', text: 'Why this line changed.' },
        },
      ]);
    }, place);
    await expect(page.locator('.lo-diffview .lo-ov-marker:visible')).toHaveCount(1);
    expect(await page.evaluate((line) => window.loDiff?.openNote(line), place)).toBe(true);
    // Beside lines, in the threads' popover, pinned, focus in it.
    const note = page.locator('.lo-diffview .lo-threadpop [data-note-key]:visible');
    await expect(note).toHaveText(/Why this line changed\./);
    await press(page, 'Escape');
    await expect(note).toHaveCount(0);
    // With no note open, Esc gives focus back to the middle view, which has it: nothing changes.
    await press(page, 'Escape');
    await expect(note).toHaveCount(0);
    expect(
      await page.evaluate(() => document.activeElement?.closest('.lo-diffview') !== null),
    ).toBe(true);
    expect(await cursor(page)).toMatchObject({ line: place.line, side: place.side });
  });

  // Writing the clipboard only where it's the test's own: not on a Mac someone works on.
  if (process.platform !== 'darwin') {
    await test.step('copies the lines, the line’s link and the file’s path', async () => {
      await focusDiff(page);
      await press(page, ']', 'f', ']', 'f', ']', 'c');

      await press(page, 'y', 'p');
      await expect.poll(clipboard).toBe('src/text/wrap.ts');
      await press(page, 'y', 'l');
      await expect
        .poll(clipboard)
        .toMatch(/^https:\/\/github\.com\/rozed-dev\/e2e\/pull\/80\/files#diff-[0-9a-f]{64}R1$/);
      await press(page, 'y', 'y');
      await expect
        .poll(clipboard)
        .toBe('/** `text` broken into lines of at most `width` characters, at spaces. */');
      // A count copies that many, as Vim's `2yy` yanks two.
      await press(page, '2', 'y', 'y');
      await expect
        .poll(clipboard)
        .toBe(
          [
            '/** `text` broken into lines of at most `width` characters, at spaces. */',
            'export function wrap(text: string, width: number): string[] {',
          ].join('\n'),
        );
    });
  }
});

test('the edge between the sides: a drag keeps the old side’s share in the tab’s layout, `>`, `<` and `=` size the side the cursor is on, and Reset layout puts them even', async ({
  app,
  page,
}) => {
  if (process.platform !== 'darwin') await keepMenus(app);
  await sizeWindow(app, 1440, 900);
  await drawn(page);
  await focusDiff(page);
  // To src/format.ts's first change, on the new side.
  await press(page, ']', 'f', ']', 'f', ']', 'f', ']', 'c');
  await expect
    .poll(() => cursor(page))
    .toMatchObject({ path: 'src/format.ts', header: false, pane: 'new' });
  const view = page.locator('.lo-diffview');
  const edge = view.getByRole('separator', { name: 'Resize sides' });
  const room = await view.evaluate((box) => box.clientWidth);
  const old = () =>
    view
      .locator('.cm-editor[data-side="old"]')
      .evaluate((side) => side.getBoundingClientRect().width);
  const share = async () => {
    const reply = await page.evaluate(() => window.lo.invoke('tab.layout'));
    const sides: unknown =
      reply.ok && typeof reply.value === 'object' && reply.value !== null
        ? Reflect.get(reply.value, 'sides')
        : reply;
    return sides;
  };
  expect(await old()).toBeCloseTo(room / 2, 0);
  await expect(edge).toHaveAttribute('aria-valuenow', String(Math.round(room / 2)));

  // Dragged 100 px over code, the old side keeps its share of the width.
  const { x, y } = (await edge.boundingBox())!;
  await page.mouse.move(x, y + 160);
  await page.mouse.down();
  await page.mouse.move(x - 100, y + 160, { steps: 4 });
  await page.mouse.up();
  expect(await old()).toBeCloseTo(room / 2 - 100, 0);
  await expect.poll(share).toBeCloseTo((room / 2 - 100) / room, 3);

  // `>` widens the side the cursor is on, `<` narrows it, and across on the old side `>` widens
  // that one. `=` puts them even, kept so.
  await keysToDiff(page);
  await press(page, '>');
  expect(await old()).toBeCloseTo(room / 2 - 132, 0);
  await press(page, '<', '<');
  expect(await old()).toBeCloseTo(room / 2 - 68, 0);
  await press(page, 'Tab');
  await expect.poll(async () => (await cursor(page))?.pane).toBe('old');
  await press(page, '>');
  expect(await old()).toBeCloseTo(room / 2 - 36, 0);
  await expect.poll(share).toBeCloseTo((room / 2 - 36) / room, 3);
  await press(page, '=');
  expect(await old()).toBeCloseTo(room / 2, 0);
  await expect.poll(share).toBeUndefined();

  // Reset layout puts them even as well.
  await press(page, '<');
  await expect.poll(share).toBeDefined();
  await clickBarItem(app, page, 'tab.resetLayout');
  await expect.poll(share).toBeUndefined();
  expect(await old()).toBeCloseTo(room / 2, 0);
});

test('Find…, by its key in the diff or from the app menu wherever focus is, opens a bar over the diff that searches it, and is dimmed with no diff on screen', async ({
  app,
  page,
}) => {
  if (process.platform !== 'darwin') await keepMenus(app);
  await expect.poll(() => barItem(app, page, 'find.open', 'enabled')).toBe(false);
  await drawn(page);
  await expect.poll(() => barItem(app, page, 'find.open', 'enabled')).toBe(true);
  const bar = page.getByRole('search', { name: 'Find' });
  const field = bar.getByRole('textbox');
  await focusDiff(page);
  await press(page, FIND);
  await expect(field).toBeFocused();
  await page.keyboard.type('export');
  await expect(bar.getByRole('status')).toHaveText(/^1 of \d+$/);
  await press(page, 'Enter');
  await expect(bar.getByRole('status')).toHaveText(/^2 of \d+$/);
  await expect(field).toBeFocused();
  // The match is on screen, clear of the bar and of the file's header pinned under it.
  const match = page.locator('.lo-diffview .lo-match.is-current');
  await expect(match).toHaveText('export');
  const over = (await bar.boundingBox())!;
  expect((await match.boundingBox())!.y).toBeGreaterThanOrEqual(over.y + over.height);
  // Closed, the cursor's on the match's line.
  await press(page, 'Escape');
  await expect(bar).toHaveCount(0);
  await expect(page.locator('.lo-diffview .lo-match')).toHaveCount(0);
  await expect(page.locator('.lo-diffview .cm-content:focus')).toHaveCount(1);
  expect(await cursor(page)).toMatchObject({ header: false });
  // From the tree, the menu's Find… opens it over the diff, with focus in it, on the last search.
  await page.locator('[role="tree"][data-lo-scope="tree"]').focus();
  await clickBarItem(app, page, 'find.open');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('export');
});

test('Go’s steps through files and threads are on in the app menu wherever their keys would run, at a header and with focus outside the diff, and go from the diff’s cursor', async ({
  app,
  page,
}) => {
  if (process.platform !== 'darwin') await keepMenus(app);
  await drawn(page);
  const steps = ['diff.nextFile', 'diff.previousFile', 'diff.nextThread', 'diff.previousThread'];
  const on = async () => {
    const enabled: (boolean | null)[] = [];
    for (const id of steps) enabled.push(await barItem(app, page, id, 'enabled'));
    return enabled;
  };
  const path = async () => (await cursor(page))?.path;
  // In the code, at the first file's header, where `] f` goes from as from a line.
  await focusDiff(page);
  await expect.poll(on).toEqual([true, true, true, true]);
  const first = await path();
  await clickBarItem(app, page, 'diff.nextFile');
  await expect.poll(path).not.toBe(first);
  // With focus in the tree, from the diff's cursor, as `] f` in the diff would.
  const second = await path();
  await page.locator('[role="tree"][data-lo-scope="tree"]').focus();
  await expect.poll(on).toEqual([true, true, true, true]);
  await clickBarItem(app, page, 'diff.nextFile');
  await expect.poll(path).not.toBe(second);
  expect(await path()).not.toBe(first);
});

test.describe('with Vim keys on', () => {
  test.use({ settings: DIFF_FIRST_VIM });

  test('`/` opens Vim’s prompt, and Find… the bar all the same', async ({ page }) => {
    await drawn(page);
    await focusDiff(page);
    await press(page, '/');
    await expect(page.locator('.cm-vim-panel input')).toBeFocused();
    await press(page, 'Escape');
    await expect(page.locator('.cm-vim-panel')).toHaveCount(0);
    await press(page, FIND);
    await expect(page.getByRole('search', { name: 'Find' }).getByRole('textbox')).toBeFocused();
  });

  test('Vim’s mode shows in the status bar while the diff has focus, and its cursor hides no header', async ({
    page,
  }) => {
    await drawn(page);
    await focusDiff(page);
    const status = page.locator('footer[aria-label="Status bar"]');
    await expect(status).toContainText('NORMAL');
    await press(page, 'Shift+V');
    await expect(status).toContainText('V-LINE');
    await press(page, 'Escape');
    await expect(status).toContainText('NORMAL');
    // Vim's block cursor on a file's header, where the diff starts, draws nothing over it: the
    // ring around the header's band is the cursor there.
    await expect.poll(async () => (await cursor(page))?.header).toBe(true);
    const after = page.locator('.lo-diffview .cm-editor', {
      has: page.locator('.cm-content[aria-label="After"]'),
    });
    await expect(after.locator('.cm-fat-cursor')).toBeHidden();
    await expect(page.locator('.lo-diffview .lo-diffhead.is-keyed')).toHaveCount(2);
    await page.locator('[role="tree"][data-lo-scope="tree"]').focus();
    await expect(status).not.toContainText('NORMAL');
  });
});

test('gm and a moved label’s click go to the other end of the moved code, and ⌃o comes back', async ({
  page,
}) => {
  await drawn(page);
  await focusDiff(page);
  const view = page.locator('.lo-diffview');
  // src/format.ts's code moved to src/text/wrap.ts: each end's label names the other's first line.
  const label = (side: 'Before' | 'After', path: string) =>
    view.locator(`.cm-content[aria-label="${side}"] .lo-movedlabel`, { hasText: `${path}:` });
  const firstOf = async (side: 'Before' | 'After', path: string) =>
    Number(/:(\d+)$/.exec(await label(side, path).locator('button').innerText())?.[1]);
  const wrapFirst = await firstOf('Before', 'src/text/wrap.ts');
  const formatFirst = await firstOf('After', 'src/format.ts');
  await expect(label('After', 'src/format.ts')).toContainText('Moved from');

  // On src/text/wrap.ts's third line, `gm` goes to the same line of the code in src/format.ts.
  await press(page, ']', 'f', ']', 'f', ']', 'c', 'j', 'j');
  const there = { path: 'src/text/wrap.ts', side: 'new', line: 3 };
  await expect.poll(() => cursor(page)).toMatchObject(there);
  await press(page, 'g', 'm');
  const back = { path: 'src/format.ts', side: 'old', line: formatFirst + 3 - wrapFirst };
  await expect.poll(() => cursor(page)).toMatchObject(back);
  await press(page, 'Control+o');
  await expect.poll(() => cursor(page)).toMatchObject(there);
  await press(page, 'Control+i');
  await expect.poll(() => cursor(page)).toMatchObject(back);

  // The label over src/format.ts's end goes to the first line where the code went, and `⌃o` back
  // to the label's line.
  await label('Before', 'src/text/wrap.ts').locator('button').click();
  await expect
    .poll(() => cursor(page))
    .toMatchObject({ path: 'src/text/wrap.ts', side: 'new', line: wrapFirst });
  await press(page, 'Control+o');
  await expect
    .poll(() => cursor(page))
    .toMatchObject({ path: 'src/format.ts', side: 'old', line: formatFirst });
});

test('the tree follows the file on screen, and shows the file it’s asked for', async ({ page }) => {
  await drawn(page);
  const tree = page.locator('[role="tree"][data-lo-scope="tree"]');
  // A file in the tree, clicked, has its header brought on screen in the diff.
  await tree.locator('[data-key="pnpm-lock.yaml"]').click();
  await expect
    .poll(() => cursor(page))
    .toMatchObject({
      path: 'pnpm-lock.yaml',
      header: true,
    });
  // As the reader scrolls, the wheel lets go of the click's file at the top.
  const toTop = (path: string) =>
    page
      .locator('.lo-diffview .cm-editor')
      .nth(1)
      .locator(`.lo-diffhead[data-path="${path}"]`)
      .evaluate((header) => {
        header.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -1 }));
        header.scrollIntoView({ block: 'start' });
      });
  // The file the cursor is on is the one the tree marks while it's on screen, wherever it is there.
  await toTop('src/legacy.ts');
  await expect(tree.locator('[data-key="pnpm-lock.yaml"]')).toHaveClass(/tree-current/);
  // With the cursor off screen, it's the file at the top of the diff.
  await tree.locator('[data-key="data/numbers.txt"]').click();
  await expect.poll(() => cursor(page)).toMatchObject({ path: 'data/numbers.txt', header: true });
  await toTop('src/format.ts');
  await expect(tree.locator('[data-key="src/format.ts"]')).toHaveClass(/tree-current/);
  await focusDiff(page);
  await expect(tree.locator('[data-key="assets/mark.png"]')).toHaveClass(/tree-current/);
});

test('a new order puts back what was at the top of the screen, with the cursor off it, and holds it', async ({
  page,
}) => {
  await drawn(page);
  await focusDiff(page);
  // Wheeled down, the cursor on the first header left above the screen.
  const view = page.locator('.lo-diffview');
  const box = await view.boundingBox();
  await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) * 0.75, (box?.y ?? 0) + 200);
  await page.mouse.wheel(0, 700);
  await expect.poll(() => view.evaluate((each) => each.scrollTop)).toBeGreaterThan(600);
  await page.waitForTimeout(300);
  const top = await page.evaluate(() => {
    const at = window.loDiff?.viewport().at;
    return at && { at, y: window.loDiff?.probe.spotTop(at) };
  });
  if (top?.y === undefined) throw new Error('nothing at the top of the screen');
  // Where that line is drawn as each frame starts, from before the new order on.
  await page.evaluate((spot) => {
    const frames: { draws: number; y: number | undefined }[] = [];
    window.loLine = frames;
    const tick = () => {
      frames.push({ draws: window.loDiff?.draws ?? 0, y: window.loDiff?.probe.spotTop(spot) });
      if (window.loLine === frames) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, top.at);

  const tree = page.locator('[role="tree"][data-lo-scope="tree"]');
  await tree.focus();
  await page.keyboard.press('t');
  await expect(tree).toHaveAttribute('aria-label', 'Changed files in review order');
  await expect.poll(() => page.evaluate(() => window.loDiff?.draws)).toBe(2);
  await page.waitForTimeout(1500);
  const frames = await page.evaluate(() => {
    const seen = window.loLine ?? [];
    window.loLine = undefined;
    return seen;
  });

  // The new view puts the line back where it was on the page, though that leaves the cursor off
  // screen, and it stays there: from the view's second frame, every frame.
  expect(await paths(page)).not.toEqual([
    'assets/mark.png',
    'data/numbers.txt',
    'src/text/wrap.ts',
    'src/format.ts',
    'src/legacy.ts',
    'src/parser.ts',
    'pnpm-lock.yaml',
  ]);
  const drawnAt = frames.findIndex((frame) => frame.draws === 2);
  expect(drawnAt).toBeGreaterThanOrEqual(0);
  const away = frames
    .slice(drawnAt + 1)
    .filter((frame) => frame.y === undefined || Math.abs(frame.y - (top.y ?? 0)) >= 1);
  expect(away, `the line was at ${top.y}`).toEqual([]);
});

/** When a change comes, against a jump. */
type Landing = 'in its task' | 'just after it' | 'all along';

/** Every landing. Each jump starts from another, so each meets a view yet to draw a jump's target. */
const LANDINGS: readonly Landing[] = ['in its task', 'just after it', 'all along'];

/** The landings in the order jump number `index` goes through them: from the next one each time. */
function landingsFor(index: number): Landing[] {
  const first = index % LANDINGS.length;
  return [...LANDINGS.slice(first), ...LANDINGS.slice(0, first)];
}

/** How many frames in a row the diff holds still for before a jump is watched. */
const STILL_FRAMES = 10;

/**
 * Waits until the diff has held still for {@link STILL_FRAMES} frames, its scroll and the cursor's
 * line where they were: what a key or a click before has started is drawn.
 */
async function scrollStill(page: Page): Promise<void> {
  await page.evaluate(
    (frames) =>
      new Promise<void>((resolve) => {
        const view = document.querySelector<HTMLElement>('.lo-diffview');
        let last = '';
        let still = 0;
        const tick = () => {
          const now = `${view?.scrollTop} ${window.loDiff?.probe.cursor()?.top}`;
          still = now === last ? still + 1 : 0;
          last = now;
          if (still >= frames) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    STILL_FRAMES,
  );
}

/** A way to jump, and where it takes the cursor. */
interface Jump {
  name: string;
  /** Gets ready to jump, before the change is armed. */
  ready(page: Page): Promise<void>;
  go(page: Page): Promise<void>;
  /**
   * The event the jump lands in, heard after whatever handles it, in the editor or the window.
   * The finder gives focus back to the diff, then shows the file, in the same task. A key of Lo's
   * own never reaches the editor: it's heard as `lo-key`, which Lo sends as the key's command is
   * about to run, in the key's task.
   */
  heard: {
    type: 'keydown' | 'click' | 'focusin' | 'lo-key';
    key?: string;
    on: 'editor' | 'window';
  };
  /** On the file's header or a line of it, or on its header only inline. */
  to: { path: string; header: boolean | 'inline' };
}

const finder = (page: Page) => page.getByRole('dialog', { name: 'Go to file' });

/**
 * The jumps, in the order one Lo goes through them. `]f` is last: the first time, it opens a file's
 * 5,001 lines, which would change the screen for each jump after it.
 */
const JUMPS: Jump[] = [
  {
    name: 'a click in the tree',
    ready: async () => {},
    go: (page) =>
      page.locator('[role="tree"][data-lo-scope="tree"] [data-key="pnpm-lock.yaml"]').click(),
    heard: { type: 'click', on: 'window' },
    to: { path: 'pnpm-lock.yaml', header: true },
  },
  {
    // The last file starts closed: inline, its lines come only as it opens.
    name: 'G',
    ready: async () => {},
    go: (page) => press(page, 'Shift+G'),
    heard: { type: 'keydown', key: 'G', on: 'editor' },
    to: { path: 'pnpm-lock.yaml', header: 'inline' },
  },
  {
    name: 'the finder',
    ready: async (page) => {
      await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+p`);
      await expect(finder(page).getByRole('combobox')).toBeFocused();
      await page.keyboard.type('pnpm-lock');
      await expect(finder(page).getByRole('option').first()).toContainText('pnpm-lock.yaml');
    },
    go: (page) => press(page, 'Enter'),
    heard: { type: 'focusin', on: 'editor' },
    to: { path: 'pnpm-lock.yaml', header: true },
  },
  {
    // From data/numbers.txt's header, with its 5,001 lines loaded: past them all.
    name: '`]f`',
    ready: async (page) => {
      await press(page, ']', 'f');
      await expect
        .poll(() => cursor(page))
        .toMatchObject({ path: 'data/numbers.txt', header: true });
      // Kept out as large, its lines are opened by the first landing's step, and stay.
      const show = page.locator('.lo-diffview').getByText(/^Show [0-9,]+ lines$/);
      if ((await show.count()) > 0) await press(page, 'z', 'a');
      await expect(show).toHaveCount(0, { timeout: 20_000 });
      // Its lines are in once they fill the screen below its header.
      await expect
        .poll(() =>
          page.evaluate(() => {
            const diff = window.loDiff;
            const shown = new Set(diff?.filesOnScreen());
            return diff?.files.filter((file) => shown.has(file.id)).map((file) => file.path);
          }),
        )
        .toEqual(['data/numbers.txt']);
    },
    go: (page) => press(page, ']', 'f'),
    heard: { type: 'lo-key', on: 'window' },
    to: { path: 'src/text/wrap.ts', header: true },
  },
];

/**
 * Watches for the jump, and every frame: as the jump lands, a change comes, as `landing` says. It
 * closes a file that can't close, which changes nothing, but keeps what's at the top of the screen
 * in place as the local copy's files do as they come: in the jump's own task; in the next task or
 * the next frame, whichever comes first, before anything draws the jump; or every millisecond, in a
 * stream of tasks, and every frame, for 1.5 s from now. Whatever the landing, it watches until then.
 */
async function watchJumps(page: Page, landing: Landing, heard: Jump['heard']): Promise<void> {
  await page.evaluate(
    ({ when, hear }) => {
      const diff = window.loDiff;
      const view = document.querySelector<HTMLElement>('.lo-diffview');
      const file = diff?.files.find((each) => each.path === 'assets/mark.png')?.id;
      if (!diff || !view || file === undefined) throw new Error('no diff to watch');
      const watched: NonNullable<Window['loJumps']> = { frames: [], changes: [], done: false };
      window.loJumps = watched;
      let jumps = 0;
      let landed = view.scrollTop;
      const change = () => {
        watched.changes.push({ jumps, scroll: view.scrollTop, landed });
        diff.close(file);
      };
      let waiting = false;
      const comeNow = () => {
        if (!waiting) return;
        waiting = false;
        change();
      };
      const jumped = (event: Event) => {
        if (window.loJumps !== watched) return;
        if (event instanceof KeyboardEvent && event.key !== hear.key) return;
        jumps += 1;
        landed = view.scrollTop;
        if (when === 'in its task') {
          queueMicrotask(change);
        } else if (when === 'just after it') {
          waiting = true;
          setTimeout(comeNow, 0);
        }
      };
      const targets =
        hear.on === 'window' ? [window] : [...view.querySelectorAll<HTMLElement>('.cm-content')];
      for (const target of targets) target.addEventListener(hear.type, jumped);
      const end = performance.now() + 1500;
      if (when === 'all along') {
        // A task after every other, the change in one each millisecond.
        const channel = new MessageChannel();
        let last = -Infinity;
        channel.port1.addEventListener('message', () => {
          const now = performance.now();
          if (now >= end) return;
          if (now - last >= 1) {
            last = now;
            change();
          }
          channel.port2.postMessage(null);
        });
        channel.port1.start();
        channel.port2.postMessage(null);
      }
      const tick = () => {
        if (window.loJumps !== watched) return;
        comeNow();
        if (when === 'all along' && performance.now() < end) change();
        const reading = diff.probe.cursor();
        watched.frames.push({
          jumps,
          top: reading?.top ?? Number.NaN,
          onScreen: reading?.onScreen ?? false,
        });
        // Watched long enough at `end`, once the jump has shown: past every change, whenever it
        // came, and the moves after.
        watched.done =
          performance.now() >= end &&
          watched.frames.some((frame) => frame.jumps === 1 && frame.onScreen);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },
    { when: landing, hear: heard },
  );
}

for (const layout of ['inline', 'split'] as const) {
  test.describe(`${layout === 'inline' ? 'Inline' : 'Side by side'}, a change as a jump lands`, () => {
    // On the diff first, as `DIFF_FIRST` has it, in this layout. Side by side runs with Lo's moves
    // on, as most readers have them.
    test.use({
      settings: JSON.stringify({ 'tab.open': 'diff', 'diff.layout': layout }),
      motion: layout === 'split' ? 'on' : undefined,
    });

    test('leaves the screen where each jump takes it, with the change in its task, just after it, and all along', async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await drawn(page);
      // One Lo for every jump and landing, each from the first header as a fresh Lo has the
      // cursor. Each jump goes with each landing before the next jump, so `]f` is last, and starts
      // from the landing after the one the jump before started from.
      for (const [index, jump] of JUMPS.entries()) {
        for (const landing of landingsFor(index)) {
          await test.step(`${jump.name}, the change ${landing}`, async () => {
            await focusDiff(page);
            await expect.poll(() => cursor(page)).toMatchObject({ path: 'assets/mark.png' });
            await jump.ready(page);
            await scrollStill(page);
            await watchJumps(page, landing, jump.heard);
            await jump.go(page);
            await expect
              .poll(() => page.evaluate(() => window.loJumps?.done ?? false), { timeout: 10_000 })
              .toBe(true);
            const { frames, changes } = await page.evaluate(() => {
              const watched = window.loJumps;
              window.loJumps = undefined;
              return watched ?? { frames: [], changes: [] };
            });

            expect(frames.at(-1)?.jumps).toBe(1);
            const after = changes.filter((change) => change.jumps === 1);
            expect(after.length).toBeGreaterThan(0);
            // Inline, the editor scrolls to the cursor a jump moved as it next measures, in the
            // next frame: a change in the jump's task comes before the screen has moved.
            if (layout === 'inline' && landing === 'in its task') {
              expect(after[0]?.scroll).toBe(after[0]?.landed);
            }
            // From the first frame that shows where the jump took the cursor, its line stays
            // drawn and on screen, where it is: with no input, nothing moves.
            const shown = frames.findIndex((frame) => frame.jumps === 1 && frame.onScreen);
            expect(shown).toBeGreaterThanOrEqual(0);
            const top = frames[shown]?.top ?? Number.NaN;
            const moved = frames
              .slice(shown)
              .filter((frame) => !frame.onScreen || Math.abs(frame.top - top) >= 1);
            expect(moved, `the cursor's line was at ${top}`).toEqual([]);
            const { path, header } = jump.to;
            expect(await cursor(page)).toMatchObject({
              path,
              header: header === 'inline' ? layout === 'inline' : header,
            });
          });
        }
      }
    });
  });
}

/** What the settings file holds now. */
function readSettings(): unknown {
  try {
    return JSON.parse(readFileSync(settingsPath(dataFolder()), 'utf8'));
  } catch {
    return undefined;
  }
}

test.describe('without git', () => {
  test.use({ noGit: true });

  test('draws GitHub’s diff, hunks only, with the lines between them not loaded', async ({
    page,
  }) => {
    await drawn(page, 'github');
    await expect(page.getByText('GitHub’s diff', { exact: true })).toBeVisible();
    // The local copy's item says Git can't be found, and its details how to get it, as a command
    // to copy.
    const item = page.locator('footer').getByRole('button', { name: 'Can’t find Git' });
    await expect(item).toBeVisible();
    await item.click();
    const details = page.getByRole('dialog', { name: 'Can’t find Git' });
    await expect(details.locator('code').first()).not.toBeEmpty();
    await expect(details.getByRole('button', { name: 'Copy' }).first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(details).toHaveCount(0);
    // The unchanged lines before src/parser.ts's hunk aren't GitHub's to show.
    await focusDiff(page);
    await press(page, ']', 'f', ']', 'f', ']', 'f', ']', 'f', ']', 'f');
    await expect.poll(async () => (await cursor(page))?.path).toBe('src/parser.ts');
    await expect(page.locator('.lo-diffview .lo-collapsed.is-missing').first()).toBeVisible();
    expect(await paths(page)).toContain('src/parser.ts');
  });
});

test.describe('while files past the first screen’s are on their way', () => {
  test.use({ noGit: true, moreFiles: 12 });

  test('shows every file’s header, saying which it’s still reading, and ]c goes to a change there once its lines come', async ({
    app,
    page,
  }) => {
    const letCome = await holdFiles(app, page);
    await openE2e(page);
    const view = page.locator('.lo-diffview');
    await expect(view).toBeVisible({ timeout: 30_000 });
    const files = await paths(page);
    expect(files).toHaveLength(19);
    expect(files.at(-1)).toBe('z-11.ts');

    await focusDiff(page);
    for (let at = 1; at < files.length; at++) await press(page, ']', 'f');
    await expect.poll(() => cursor(page)).toMatchObject({ path: 'z-11.ts', header: true });
    await expect(view.getByText('Reading file…').first()).toBeVisible();

    await press(page, ']', 'c');
    await letCome();
    await expect
      .poll(() => cursor(page))
      .toMatchObject({ path: 'z-11.ts', header: false, line: 2 });
    await expect(view.getByText('Reading file…')).toHaveCount(0);
  });

  test('leaves the threads panel’s keys on the thread the reader went on to, though the file of the one before comes after', async ({
    app,
    page,
  }) => {
    const letCome = await holdFiles(app, page);
    await openE2e(page);
    const view = page.locator('.lo-diffview');
    await expect(view).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press(
      `${process.platform === 'darwin' ? 'Meta' : 'Control'}+Shift+Backslash`,
    );
    const on = page.locator('[data-lo-threads] [role="option"][aria-selected="true"]');
    await expect(on).toContainText('Why 3 in z-10.ts?');
    await press(page, 'Enter');
    await expect.poll(() => cursor(page)).toMatchObject({ path: 'z-10.ts', header: true });
    await press(page, 'j');
    await expect(on).toContainText('Why 3 in z-11.ts?');
    await letCome();
    await expect(view.getByText('Reading file…')).toHaveCount(0);
    expect(await cursor(page)).toMatchObject({ path: 'z-10.ts', header: true });
    await expect(on).toContainText('Why 3 in z-11.ts?');
  });
});

test.describe('when the tree has the changed files after the diff does', () => {
  // The diff's first draw waits for the review threads, whose first read goes ahead of the tree's
  // in the account's queue, so the tree comes well after the diff.
  test.use({ cassette: 'app_e2e_late', lateRemote: true, slowTree: 1500 });

  test('draws one view, in the panel’s order, from the tab’s opening to the local copy’s', async ({
    app,
    page,
  }) => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1200, 440));
    // Where the diff is scrolled to at each frame, from before the tab opens.
    await page.evaluate(() => {
      const tops: number[] = [];
      window.loTops = tops;
      const tick = () => {
        const view = document.querySelector('.lo-diffview');
        if (view) tops.push(view.scrollTop);
        if (window.loTops === tops) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const id = await drawn(page, 'github', { moves: false });
    const tree = page.locator('[role="tree"][data-lo-scope="tree"]');
    await expect(tree.locator('[data-key="src/parser.ts"]')).toHaveCount(0);
    // The reader scrolls down before the tree has the files.
    const box = await page.locator('.lo-diffview').boundingBox();
    await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) * 0.75, (box?.y ?? 0) + 200);
    await page.mouse.wheel(0, 360);
    await expect
      .poll(() => page.locator('.lo-diffview').evaluate((view) => view.scrollTop))
      .toBeGreaterThan(0);
    const scrolledAt = await page.evaluate(() => window.loTops?.length ?? 0);
    // The tree's order comes, then the local copy's files.
    await expect(tree.locator('[data-key="src/parser.ts"]')).toBeVisible({ timeout: 10_000 });
    writeAppRemote(test.info().outputPath('remote'));
    await page.evaluate((tab) => window.lo.invoke('tab.retry', { id: tab }), id);
    await expect(page.locator('footer').getByText('GitHub’s diff', { exact: true })).toHaveCount(
      0,
      { timeout: 30_000 },
    );
    await expect(page.locator('footer').getByText(/^Diffing files · \d+ of \d+$/)).toHaveCount(0, {
      timeout: 20_000,
    });
    const tops = await page.evaluate(() => {
      const seen = window.loTops ?? [];
      window.loTops = undefined;
      return seen;
    });

    expect(await page.evaluate(() => window.loDiff?.draws)).toBe(1);
    // Once the reader had scrolled, no frame went back to the top.
    expect(Math.min(...tops.slice(scrolledAt))).toBeGreaterThan(0);
    // In the panel's order all along: folders before files, at each level.
    expect(await paths(page)).toEqual([
      'assets/mark.png',
      'data/numbers.txt',
      'src/text/wrap.ts',
      'src/format.ts',
      'src/legacy.ts',
      'src/parser.ts',
      'pnpm-lock.yaml',
    ]);
  });
});

/**
 * Watches, every frame until the test stops it, where the line at the top of the screen and the
 * one in its middle are on the page, and says each time either has moved on a frame without
 * the reader's input. Each is sampled as a frame starts, and counts as moved once it's been away
 * from its place for two frames running, so a change made up for before it's painted doesn't.
 */
async function watchStill(page: Page): Promise<void> {
  await page.evaluate(() => {
    const view = document.querySelector<HTMLElement>('.lo-diffview');
    const diff = window.loDiff;
    if (!view || !diff) throw new Error('no diff to watch');
    const box = view.getBoundingClientRect();
    const middle = (() => {
      for (let dy = 0; dy < box.height / 2; dy += 4) {
        const spot = diff.probe.spotAt(box.top + box.height / 2 + dy);
        if (spot) return spot;
      }
      return undefined;
    })();
    const watched = [
      { name: 'top', spot: diff.viewport().at },
      { name: 'middle', spot: middle },
    ].flatMap(({ name, spot }) => {
      const y = spot ? diff.probe.spotTop(spot) : undefined;
      return spot && y !== undefined ? [{ name, spot, y, away: 0 }] : [];
    });
    if (watched.length < 2) throw new Error('no line to watch in the middle of the screen');
    const moved: string[] = [];
    window.loMoved = moved;
    window.loStill = false;
    let input = false;
    for (const type of ['wheel', 'keydown', 'pointerdown']) {
      window.addEventListener(type, () => (input = true), { capture: true });
    }
    const tick = () => {
      for (const each of watched) {
        const y = window.loDiff?.probe.spotTop(each.spot);
        if (input) {
          // The reader moved it: where it is now is its place.
          if (y !== undefined) each.y = y;
          each.away = 0;
          continue;
        }
        const off = y === undefined || Math.abs(y - each.y) > 0.5;
        each.away = off ? each.away + 1 : 0;
        if (each.away === 2) {
          moved.push(`${each.name} ${JSON.stringify(each.spot)} from ${each.y} to ${y}`);
        }
      }
      input = false;
      if (!window.loStill) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

test.describe('while the local copy takes GitHub’s place', () => {
  test.use({ cassette: 'app_e2e_late', lateRemote: true });

  // Each order, from three places down. The local copy takes GitHub's place only once a Lo, and
  // stays in its data folder after, so each place is watched in a Lo of its own.
  const places = (['tree', 'review'] as const).flatMap((order) =>
    [0.25, 0.5, 0.75].map((depth) => [order, depth] as const),
  );
  for (const [order, depth] of places) {
    test(`nothing on screen moves, in ${order} order, ${depth * 100}% of the way down`, async ({
      app,
      page,
    }) => {
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]?.setSize(1200, 440),
      );
      const id = await drawn(page, 'github', { moves: false });
      const view = page.locator('.lo-diffview');
      if (order === 'review') {
        const before = await paths(page);
        const tree = page.locator('[role="tree"][data-lo-scope="tree"]');
        await tree.focus();
        await page.keyboard.press('t');
        await expect(tree).toHaveAttribute('aria-label', 'Changed files in review order');
        await expect.poll(() => paths(page)).not.toEqual(before);
        await scrollStill(page);
      }
      // Wheeled down, with the banner that says the copy couldn't be fetched over the diff.
      const box = await view.boundingBox();
      await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) * 0.75, (box?.y ?? 0) + 200);
      const goal = await view.evaluate(
        (each, part) => Math.round((each.scrollHeight - each.clientHeight) * part),
        depth,
      );
      await expect
        .poll(
          async () => {
            const at = await view.evaluate((each) => each.scrollTop);
            if (at < goal) await page.mouse.wheel(0, Math.min(120, goal - at));
            return at >= goal - 1;
          },
          { timeout: 10_000 },
        )
        .toBe(true);
      await scrollStill(page);
      await watchStill(page);

      // The banner goes, the local copy comes and takes GitHub's place, and its moves and
      // highlighting follow.
      writeAppRemote(test.info().outputPath('remote'));
      await page.evaluate((tab) => window.lo.invoke('tab.retry', { id: tab }), id);
      const status = page.locator('footer');
      await expect(status.getByText('GitHub’s diff', { exact: true })).toHaveCount(0, {
        timeout: 30_000,
      });
      await expect(status.getByText(/^Diffing files · \d+ of \d+$/)).toHaveCount(0, {
        timeout: 20_000,
      });
      await expect(tabBanners(page)).toHaveCount(0);
      // Watched a while after, for the moves and the highlighting, which come last and say nothing.
      await page.waitForTimeout(1500);
      const moved = await page.evaluate(() => {
        window.loStill = true;
        return window.loMoved ?? [];
      });

      expect(moved).toEqual([]);
    });
  }
});

/**
 * A task the page's main thread ran: when it started, on the page's clock, how long it took, and
 * its CPU time, in milliseconds.
 */
interface Task {
  start: number;
  wall: number;
  cpu: number;
}

/** A time the page's main thread laid the page out: when, on the page's clock, and how many boxes. */
interface Layout {
  start: number;
  boxes: number;
}

/**
 * Traces the page's main thread: the tasks it runs from now until the returned function is called,
 * which gives them in order, and each time it lays the page out. Each task's CPU time leaves out
 * time the machine gave other processes while it ran.
 */
async function traceMainThread(
  page: Page,
): Promise<() => Promise<{ tasks: Task[]; layouts: Layout[] }>> {
  const stop = await startTrace(page, ['toplevel', 'devtools.timeline']);
  return async () => {
    const { events, offset } = await stop();
    const ran = events
      .flatMap((event) =>
        event.ph === 'X' && event.name === 'ThreadControllerImpl::RunTask' && event.ts !== undefined
          ? [{ ts: event.ts, dur: event.dur ?? 0, tdur: event.tdur }]
          : [],
      )
      .toSorted((a, b) => a.ts - b.ts);
    const tasks: Task[] = [];
    let busyUntil = -Infinity;
    for (const event of ran) {
      // A task run inside another is counted in that one's time.
      if (event.ts < busyUntil) continue;
      busyUntil = event.ts + event.dur;
      tasks.push({
        start: event.ts / 1000 - offset,
        wall: event.dur / 1000,
        // A task too short to measure comes without its CPU time: its length stands in.
        cpu: (event.tdur ?? event.dur) / 1000,
      });
    }
    if (tasks.length === 0) throw new Error('the trace has none of the page’s tasks');
    const layouts = events.flatMap(({ name, ts, args }) =>
      name === 'Layout' && ts !== undefined
        ? [{ start: ts / 1000 - offset, boxes: args?.beginData?.dirtyObjects ?? 0 }]
        : [],
    );
    return { tasks, layouts };
  };
}

test.describe('when the local copy comes after GitHub’s diff', () => {
  // Its frames are timed, which a trace's snapshots would slow.
  test.use({ cassette: 'app_e2e_late', lateRemote: true, traced: false });

  test('takes its place in place: what’s at the top of the screen holds, and no frame runs long', async ({
    app,
    page,
  }) => {
    // A short window, so the pull request's few files scroll.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1200, 440));
    // Without src/format.ts's patch, there's no move to find.
    const id = await drawn(page, 'github', { moves: false });
    // GitHub's list has no patch of src/format.ts, so GitHub's diff keeps it out.
    const formatNote = page.locator('.lo-diffview').getByText('Show 20 lines');
    await expect(formatNote.first()).toBeAttached();
    await page.evaluate(() => Object.assign(window.loDiff ?? {}, { first: true }));
    // Wheeled down until src/format.ts is above the screen.
    const box = await page.locator('.lo-diffview').boundingBox();
    await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) * 0.75, (box?.y ?? 0) + 200);
    await expect
      .poll(
        async () => {
          await page.mouse.wheel(0, 120);
          return page.evaluate(() => {
            const files = window.loDiff?.files ?? [];
            const at = window.loDiff?.viewport().at;
            const file = at?.kind === 'header' ? at.file : at?.at.file;
            return files.findIndex((each) => each.id === file);
          });
        },
        { timeout: 10_000 },
      )
      .toBeGreaterThan(3);
    await page.waitForTimeout(300);
    // A row of src/parser.ts at the top of the screen, and where it is on the page.
    const row = await page.evaluate(() => {
      const view = document.querySelector('.lo-diffview');
      const top = view?.getBoundingClientRect().top ?? 0;
      const rows = [
        ...(view?.querySelectorAll<HTMLElement>('.cm-editor:last-of-type [data-row^="p:5:"]') ??
          []),
      ];
      return rows.find((each) => each.getBoundingClientRect().top >= top)?.dataset.row;
    });
    expect(row).toBeDefined();
    const where = () =>
      page.evaluate(
        (key) =>
          document
            .querySelector(`.lo-diffview .cm-editor:last-of-type [data-row="${key}"]`)
            ?.getBoundingClientRect().top,
        row,
      );
    const before = await where();

    // The local copy comes, and swaps GitHub's diff out a file at a time, frames timed meanwhile,
    // the page's main thread traced, with where the row, the box and the scroll are, for a failure
    // to show. The page itself says when the swap is done, as Playwright's looking for words, again
    // and again, would run in the frames being timed.
    const traced = await traceMainThread(page);
    await page.evaluate((key) => {
      const frames: number[] = [];
      window.loFrames = frames;
      window.loTops = [];
      const trace: string[] = [];
      window.loTrace = trace;
      let seen = '';
      // As each frame starts, once it's painted, and as the box changes size.
      const sample = (when: string) => {
        const view = document.querySelector('.lo-diffview');
        const at = view
          ?.querySelector(`.cm-editor:last-of-type [data-row="${key}"]`)
          ?.getBoundingClientRect().top;
        const banners = document.querySelector('[data-lo-banners]')?.getBoundingClientRect().height;
        const rect = view?.getBoundingClientRect();
        const anchor = window.loDiff?.viewport();
        const anchorAt = anchor && window.loDiff?.probe.spotTop(anchor.at);
        const state = `row ${at} box ${rect?.top}+${rect?.height} scroll ${view?.scrollTop} banners ${banners} dpr ${devicePixelRatio} anchor ${JSON.stringify(anchor)} at ${anchorAt}`;
        if (state !== seen) trace.push(`${when} ${Math.round(performance.now())} ${state}`);
        seen = state;
      };
      const tick = () => {
        frames.push(performance.now());
        window.loTops?.push(document.querySelector('.lo-diffview')?.scrollTop ?? 0);
        sample('frame');
        // The status bar says neither whose diff it is nor how far it is, and src/format.ts, off
        // screen, came in.
        const says = document.querySelector('footer')?.textContent ?? '';
        const out = [...document.querySelectorAll('.lo-diffview .lo-filerow')];
        window.loCame =
          !/GitHub’s diff|Diffing files/.test(says) &&
          !out.some((each) => each.textContent === 'Show 20 lines');
        setTimeout(() => sample('painted'), 0);
        if (window.loFrames === frames) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      const scroller = document.querySelector('.lo-diffview');
      if (scroller) new ResizeObserver(() => sample('resized')).observe(scroller);
    }, row);
    writeAppRemote(test.info().outputPath('remote'));
    await page.evaluate((tab) => window.lo.invoke('tab.retry', { id: tab }), id);
    await expect
      .poll(() => page.evaluate(() => window.loCame), { timeout: 50_000, intervals: [500] })
      .toBe(true);
    await page.waitForTimeout(500);
    const { frames, tops } = await page.evaluate(() => {
      const timed = { frames: window.loFrames ?? [], tops: window.loTops ?? [] };
      window.loFrames = undefined;
      window.loTops = undefined;
      return timed;
    });
    const { tasks, layouts } = await traced();
    // src/parser.ts, on screen, keeps GitHub's rows, with none for the lines past its last hunk.
    await expect(formatNote).toHaveCount(0);
    const folds = page.locator(
      '.lo-diffview .cm-content[aria-label="Before"] .lo-collapsed[data-row^="c:5:"]',
    );
    await expect(folds).toHaveCount(1);
    await expect(folds).toHaveAttribute('data-row', 'c:5:1');
    // Each frame ends with the task that ran its animation callbacks, which lays out and paints
    // what changed since the frame before. So from one such task's end to the next's, a frame
    // holds the pacer's share, which runs once the frame before is painted, and its own layout.
    // The page rounds both the mark and each frame's time to a tenth of a millisecond, so a
    // frame's time can sit up to 0.2 ms off its task on the trace's clock: past an edge, the task
    // nearest it within 0.3 ms ran it, a little more to spare.
    const ends = frames.map((at) => {
      const off = (task: Task) => Math.max(0, task.start - at, at - (task.start + task.wall));
      const ran = tasks.reduce<Task | undefined>(
        (best, task) => (best === undefined || off(task) < off(best) ? task : best),
        undefined,
      );
      if (!ran || off(ran) > 0.3) {
        throw new Error(`no task in the trace ran the frame at ${at.toFixed(1)} ms`);
      }
      return ran.start + ran.wall;
    });
    // Each frame with the CPU time of the page's tasks in it: its own work, without the time the
    // machine gave other processes meanwhile. And how many boxes it lays out, each time it does.
    const timed = ends.slice(1).map((end, index) => {
      const start = ends[index]!;
      const held = tasks.filter((task) => task.start >= start && task.start < end);
      if (held.length === 0) throw new Error(`the frame at ${start.toFixed(1)} ms holds no task`);
      const own = held.reduce((sum, task) => sum + task.cpu, 0);
      const laid = layouts.filter((layout) => layout.start >= start && layout.start < end);
      return { start, length: end - start, own, laid: laid.map(({ boxes }) => boxes) };
    });

    // The same view, and the row that was at the top of the screen where it was on the page,
    // through the banners going and the files changing above it.
    expect(await page.evaluate(() => 'first' in (window.loDiff ?? {}))).toBe(true);
    const after = (await where()) ?? Number.NaN;
    // Frame by frame, for a failure to say where the row went and why.
    const trace = [
      `row ${row}: ${before} then ${after}`,
      ...(await page.evaluate(() => window.loTrace ?? [])),
      ...timed
        .filter((frame) => frame.length > 20 || frame.own > 10)
        .map(
          (frame) =>
            `frame ${Math.round(frame.start)}: ${frame.length.toFixed(1)} ms long, ${frame.own.toFixed(1)} ms of the page's own`,
        ),
    ].join('\n');
    writeFileSync(test.info().outputPath('where.txt'), trace);
    if (Math.abs(after - (before ?? Number.NaN)) > 0.5) console.log(trace);
    expect(Math.abs(after - (before ?? Number.NaN))).toBeLessThanOrEqual(1);
    // No frame does much more than bring a file in. How long one takes says little: one CI runner
    // takes three to five times as long over the same frame as a Mac does, and itself more one time
    // than the next. How often a frame lays the page out, and how many boxes, is the same on each.
    // A file coming in is 8 or 9 times, and 250 boxes. Every row laid out again is over 1,500, and
    // the sides lined up from the start again are 12 times or more.
    const longest = timed.toSorted((a, b) => b.own - a.own).slice(0, 3);
    // Whether it passes or not, so its log says how near the limits it comes.
    for (const { own, laid } of longest) {
      console.log(`long frame: ${own.toFixed(1)} ms, boxes laid out ${laid.join(' + ') || 'none'}`);
    }
    let most = 0;
    for (const { start, laid } of timed) {
      const frame = `the frame at ${start.toFixed(1)} ms, which laid out ${laid.join(' + ')}`;
      const boxes = laid.reduce((sum, each) => sum + each, 0);
      most = Math.max(most, boxes);
      expect(laid.length, `how often: ${frame}`).toBeLessThan(11);
      expect(boxes, `how many boxes: ${frame}`).toBeLessThan(500);
    }
    // Were it none, Chromium would no longer say it in the trace the way it's read here.
    expect(most, 'the most boxes a frame laid out').toBeGreaterThan(100);
    // What that can't see is slow code that lays nothing out. It shows here only past what the
    // slowest runner takes over the frame as it is: none takes 100 ms of the page's main thread.
    // The time from one frame to the next also counts the time the machine gave its other
    // processes, which on a CI runner shared with another copy of Lo and other suites has stretched
    // frames to two or three times the page's own work, past 80 ms. A frame that waits, as on a
    // synchronous call or the GPU, takes no CPU time while it does, so none may take long however
    // its time went.
    expect(longest[0]?.own).toBeLessThan(100);
    expect(Math.max(...timed.map((frame) => frame.length))).toBeLessThan(200);
    // One view from the tab's opening on: the panel's order came with the first, and the local
    // copy's files went into it. No frame went back to the top.
    expect(await page.evaluate(() => window.loDiff?.draws)).toBe(1);
    expect(tops.length).toBeGreaterThan(0);
    expect(Math.min(...tops)).toBeGreaterThan(0);

    // Its lines are the local copy's by now, so its fold opens with a click.
    await folds.click();
    await expect(
      page.getByText('/** A line of input: its number, from 1, and its text. */').first(),
    ).toBeVisible();
    // The one left holds those past its last hunk.
    await expect(folds).toHaveCount(1);
    await expect(folds).not.toHaveAttribute('data-row', 'c:5:1');
  });
});

test.describe('when the local copy comes after GitHub’s diff, on a file the reader is looking at', () => {
  test.use({ cassette: 'app_e2e_late', lateRemote: true });

  test('leaves the file as it was until it’s scrolled away', async ({ app, page }) => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1200, 440));
    const id = await drawn(page, 'github', { moves: false });
    // src/format.ts's row under its header, whose words the left column draws.
    const keptOut = page
      .locator('.lo-diffview .cm-editor', { has: page.locator('.cm-content[aria-label="Before"]') })
      .getByText('Show 20 lines');
    await expect(keptOut).toHaveCount(1);
    // Wheeled down until src/format.ts, which GitHub's diff keeps out, is on screen.
    const box = await page.locator('.lo-diffview').boundingBox();
    await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) * 0.75, (box?.y ?? 0) + 100);
    const format = await page.evaluate(
      () => window.loDiff?.files.find((file) => file.path === 'src/format.ts')?.id,
    );
    const onScreen = () =>
      page.evaluate((file) => window.loDiff?.filesOnScreen().includes(file ?? '') ?? false, format);
    await expect
      .poll(
        async () => {
          if (await onScreen()) return true;
          await page.mouse.wheel(0, 60);
          return false;
        },
        { timeout: 10_000 },
      )
      .toBe(true);

    writeAppRemote(test.info().outputPath('remote'));
    await page.evaluate((tab) => window.lo.invoke('tab.retry', { id: tab }), id);
    await expect(page.getByText('GitHub’s diff', { exact: true })).toHaveCount(0, {
      timeout: 30_000,
    });
    await expect(page.getByText(/^Diffing files · \d+ of \d+$/)).toHaveCount(0, {
      timeout: 20_000,
    });
    await page.waitForTimeout(500);
    // Still kept out, under the reader.
    expect(await onScreen()).toBe(true);
    await expect(keptOut).toHaveCount(1);

    // Scrolled away, it comes in.
    await expect
      .poll(
        async () => {
          if (!(await onScreen())) return true;
          await page.mouse.wheel(0, -200);
          return false;
        },
        { timeout: 10_000 },
      )
      .toBe(true);
    await expect(keptOut).toHaveCount(0);
  });
});

/** Opens #80 in a short window, GitHub's diff with a banner's row over it. */
async function underBanner(app: ElectronApplication, page: Page): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1200, 440));
  await drawn(page, 'github', { moves: false });
  await rowOver(page);
}

/** Where the first row below `view`'s top is on the page now, and how to read it again. */
async function rowAtTop(view: Locator) {
  const row = await view.evaluate((each) => {
    const top = each.getBoundingClientRect().top;
    return [...each.querySelectorAll<HTMLElement>('.cm-editor:last-of-type [data-row]')].find(
      (one) => one.getBoundingClientRect().top >= top,
    )?.dataset.row;
  });
  const at = async () =>
    (await view.evaluate(
      (each, key) =>
        each.querySelector(`.cm-editor:last-of-type [data-row="${key}"]`)?.getBoundingClientRect()
          .top,
      row,
    )) ?? Number.NaN;
  return { at, before: await at() };
}

/** Wheels the diff down from its top, and returns where the first row below it is on the page. */
async function wheeled(page: Page) {
  const view = page.locator('.lo-diffview');
  await view.evaluate((each) => {
    each.scrollTop = 0;
  });
  const box = await view.boundingBox();
  await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) * 0.75, (box?.y ?? 0) + 200);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => view.evaluate((each) => each.scrollTop)).toBeGreaterThan(100);
  await page.waitForTimeout(300);
  return rowAtTop(view);
}

/** Shows the banner again, once a step has hidden it, and lets the diff settle. */
async function bannerBack(page: Page): Promise<void> {
  await page.evaluate(() =>
    document.querySelector<HTMLElement>('[data-lo-banners]')?.style.removeProperty('display'),
  );
  await page.waitForTimeout(300);
}

test.describe('when a banner over the diff goes', () => {
  test.use({ cassette: 'app_e2e_late', lateRemote: true });

  test('at its top, takes the room a banner leaves, and moves no more as the local copy’s diff comes', async ({
    page,
  }) => {
    const id = await drawn(page, 'github', { moves: false });
    // Where the first file's header is on the page, read as frames start, once two running agree:
    // a read between a change and the view making up for it, before the frame is painted, would
    // see a place no frame shows.
    const at = () =>
      page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            let last = Number.NaN;
            let frames = 0;
            const tick = () => {
              const top =
                document
                  .querySelector('.lo-diffview .cm-editor:last-of-type [data-row="h:0"]')
                  ?.getBoundingClientRect().top ?? Number.NaN;
              frames += 1;
              if (Math.abs(top - last) <= 0.5 || frames > 30) resolve(top);
              else requestAnimationFrame(tick);
              last = top;
            };
            requestAnimationFrame(tick);
          }),
      );
    // A banner's row over the diff, which is at its top: there's less to scroll up than the row is
    // tall. Two frames on, the view has made up for the row coming, which it does as a frame is
    // laid out: a scroll to the top before then would be taken back.
    const gone = await rowOver(page, 34);
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await page.locator('.lo-diffview').evaluate((view) => {
      view.scrollTop = 0;
    });
    await page.waitForTimeout(300);
    const before = await at();

    // The row goes: the first file takes its room, with no band left over it.
    await gone();
    await page.waitForTimeout(300);
    expect(Math.abs((await at()) - (before - 34))).toBeLessThanOrEqual(1);
    expect(await page.locator('.lo-diffview').evaluate((view) => view.scrollTop)).toBe(0);
    const after = await at();
    await watchStill(page);

    // The local copy's diff then takes GitHub's place, which on a busy machine comes well after:
    // nothing moves meanwhile.
    writeAppRemote(test.info().outputPath('remote'));
    await page.evaluate((tab) => window.lo.invoke('tab.retry', { id: tab }), id);
    const status = page.locator('footer');
    await expect(status.getByText('GitHub’s diff', { exact: true })).toHaveCount(0, {
      timeout: 30_000,
    });
    await expect(status.getByText(/^Diffing files · \d+ of \d+$/)).toHaveCount(0, {
      timeout: 20_000,
    });
    await page.waitForTimeout(300);
    const moved = await page.evaluate(() => {
      window.loStill = true;
      return window.loMoved ?? [];
    });

    expect(moved).toEqual([]);
    expect(Math.abs((await at()) - after)).toBeLessThanOrEqual(1);
  });

  test('leaves the diff where it is on the page as the banner goes or comes, with a line held, a scroll in the frame, at its end, and files above closed', async ({
    app,
    page,
  }) => {
    test.setTimeout(60_000);
    await underBanner(app, page);

    await test.step('leaves a line the view is holding where it is', async () => {
      const { at, before } = await wheeled(page);
      // The view holds what's at the top as it changes, and the banner goes meanwhile.
      await page.evaluate(() => {
        const top = window.loDiff?.viewport();
        if (top) window.loDiff?.scrollTo(top);
        document
          .querySelector<HTMLElement>('[data-lo-banners]')
          ?.style.setProperty('display', 'none');
      });
      await page.waitForTimeout(500);

      expect(Math.abs((await at()) - before)).toBeLessThanOrEqual(1);
      await bannerBack(page);
    });

    await test.step('takes a scroll in the frame the banner goes as the reader’s, and the move as the box’s', async () => {
      const { at, before } = await wheeled(page);
      // The diff scrolls 2 px, and the banner goes before the scroll is heard of.
      await page.evaluate(() => {
        const scroller = document.querySelector<HTMLElement>('.lo-diffview');
        if (scroller) scroller.scrollTop += 2;
        document
          .querySelector<HTMLElement>('[data-lo-banners]')
          ?.style.setProperty('display', 'none');
      });
      await page.waitForTimeout(500);

      expect(Math.abs((await at()) - (before - 2))).toBeLessThanOrEqual(1);
      await bannerBack(page);
    });

    await test.step('leaves the diff where it is at its end, as less is left to scroll', async () => {
      const view = page.locator('.lo-diffview');
      // Two pixels short of the end, then at it: the box growing pulls the scroll back to the end.
      for (const short of [2, 0]) {
        await view.evaluate((each, by) => {
          each.scrollTop = each.scrollHeight - each.clientHeight - by;
        }, short);
        await page.waitForTimeout(300);
        const { at, before } = await rowAtTop(view);
        await page.evaluate(() =>
          document
            .querySelector<HTMLElement>('[data-lo-banners]')
            ?.style.setProperty('display', 'none'),
        );
        await page.waitForTimeout(300);

        expect(Math.abs((await at()) - before)).toBeLessThanOrEqual(0.5);
        await bannerBack(page);
      }
    });

    await test.step('leaves the diff where it is when a banner comes, after files above closed at its end', async () => {
      const view = page.locator('.lo-diffview');
      // At the end, the files above close, as the local copy's say would: the view keeps what's on
      // screen in place, which takes the scroll back to the new end.
      await page.evaluate(() => document.querySelector('[data-lo-test-row]')?.remove());
      await page.waitForTimeout(300);
      await view.evaluate((each) => {
        each.scrollTop = each.scrollHeight;
      });
      await page.waitForTimeout(300);
      await page.evaluate(() => {
        const diff = window.loDiff;
        const shown = new Set(diff?.filesOnScreen());
        for (const { id } of diff?.files ?? []) if (!shown.has(id)) diff?.close(id);
      });
      await page.waitForTimeout(500);
      // Wheeled up, away from the end.
      const box = await view.boundingBox();
      await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) * 0.75, (box?.y ?? 0) + 200);
      await page.mouse.wheel(0, -120);
      await page.waitForTimeout(500);
      const { at, before } = await rowAtTop(view);

      // A banner comes: the box moves down and shrinks.
      await view.evaluate((each) => each.parentElement?.style.setProperty('padding-top', '30px'));
      await page.waitForTimeout(500);

      expect(Math.abs((await at()) - before)).toBeLessThanOrEqual(0.5);
    });
  });
});
