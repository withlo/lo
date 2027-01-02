// Writing comments in the diff: Lo, started on the replay server as rozed-bot, on the comments
// fixture (`testing/fixtures/comments.sh`), rozed-dev/e2e#94. With threads between lines, `c` on a
// line opens a box under it, whose head says what the comment is on, typed in at once, and `⌘⏎`
// adds it to a pending review it starts, as `app_comments_write` recorded from the app; the thread
// comes under the line. `C`
// opens one whose button sends it at once, as `app_comments_now` recorded. `c` with lines selected
// opens one on them, `s` one with them in a suggestion block, and `c` on a file's header one on
// the file. A box closed with `Esc` keeps its draft on this computer, and after a restart, here
// with GitHub out of reach, it's back, unfocused, saying so; offline, nothing sends, and it stays
// until it's discarded. With Vim keys on, a box has Vim's modes, and says which. With the comment
// pending, `⌘⏎` opens the submit dialog, whose summary is the comment box's, headed "Summary"; on
// rozed-bot's own pull request Approve and Request changes are dimmed, and the review goes as
// `app_comments_write` recorded, the dialog closing at the press. On `app_comments_write_others`,
// derived from it as if someone else had opened the pull request (`testing/src/derivations.ts`),
// `A` opens the dialog on Approve, what's typed right after goes in it, and the header says the
// approval; so does a second click in the same place as the first. Beside lines, as Lo
// starts, a box opens in its line's popover over the code, moving no line, sends there, and leaves
// its draft's mark as it closes, which opens it again; closed by its tab, as the last letter is
// typed, its draft is whole, and the note that says so opens it. With GitHub slow to answer, a
// box opens at its key all the same, and gives the keys back as its comment is sent; two sent one
// after the other, as `app_comments_two` recorded, are on their lines and in the count of the review
// before GitHub has answered either, and the second joins the review the first starts. A window that
// crashes as one is sent comes back by itself on the same line, and the comment goes once. A box
// being written in as Lo quits, or as the window crashes, is open again with focus.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { cassette as recorded, type SeenRequest } from '@lo/testing';
import { COMMENTS_PULL, writeCommentsRemote } from '@lo/testing/git';
import { serveReplay, type ReplayServer } from '@lo/testing/server';
import {
  _electron as electron,
  type ElectronApplication,
  type Locator,
  type Page,
} from '@playwright/test';

import {
  appEnvironment,
  appFolder,
  crash,
  dataFolder,
  DIFF_FIRST,
  DIFF_FIRST_BETWEEN,
  DIFF_FIRST_VIM,
  expect,
  inWindow,
  KEYCHAIN,
  sendAgain,
  test as base,
} from './app.ts';
import { type BodiesServer, serveBodies } from './bodies.ts';
import { Staged } from './staged.ts';

/** A stand-in token, never a real one: the cassettes were recorded with the same. */
const TOKEN = 'gho_FAKE_E2E_ACCOUNT';

const cmd = process.platform === 'darwin' ? 'Meta' : 'Control';

/** The writes the recordings sent, by their GraphQL operations. */
const WRITES = new Set([
  'AddPullRequestReview',
  'AddPullRequestReviewThread',
  'SubmitPullRequestReview',
]);

/**
 * The cassette `name` a stage at a time, a stage ending with each write (`./staged.ts`): however
 * often Lo reads, as it does at once when its window comes to the front again, a read never gets
 * an answer from past a write Lo hasn't sent, nor one from before a write it has, and one Lo makes
 * sooner than recorded, as of an image in a thread, gets its first answer. The pending review's
 * submissions answer from the start, whichever verdict Lo sends: `app_comments_write_others`
 * answers those the recording never sent after everything it recorded.
 */
class Reopened extends Staged {
  constructor(name: string) {
    const submissions = recorded(name)
      .interactions.map(({ interaction }) => interaction)
      .filter(({ request }) => request.operation === 'SubmitPullRequestReview');
    super(name, ({ operation }) => WRITES.has(operation ?? ''), {
      first: submissions,
      sooner: true,
    });
  }

  /**
   * The open pull requests are answered whole when they're listed again with their ETag, as a tab
   * opens a second time: the recordings list them once.
   */
  override answer(request: SeenRequest): Response {
    if (new URL(request.url).pathname.endsWith('/pulls')) request.headers.delete('if-none-match');
    return super.answer(request);
  }
}

const test = base.extend<{
  cassette: string;
  /** The GraphQL operation whose connection drops once GitHub has its request, if any. */
  cut: string | undefined;
  /** The GraphQL operation GitHub takes a second to answer, if any. */
  slow: string | undefined;
  /** The GraphQL operation GitHub hasn't got until the test resolves {@link gate}, if any. */
  held: string | undefined;
  /** The one it has done, and hasn't answered until then, if any. */
  unanswered: string | undefined;
  /** When it is by GitHub's clock as the test starts, where that matters. */
  clock: string | undefined;
  gate: PromiseWithResolvers<void>;
  github: ReplayServer;
  front: BodiesServer;
  githubOrigin: string;
  remote: string;
}>({
  cassette: ['app_comments', { option: true }],
  cut: [undefined, { option: true }],
  slow: [undefined, { option: true }],
  held: [undefined, { option: true }],
  unanswered: [undefined, { option: true }],
  clock: [undefined, { option: true }],
  // oxlint-disable-next-line no-empty-pattern
  gate: async ({}, use) => {
    const gate = Promise.withResolvers<void>();
    await use(gate);
    gate.resolve();
  },
  github: async ({ cassette }, use) => {
    const server = await serveReplay(new Reopened(cassette));
    await use(server);
    await server.close();
  },
  front: async ({ cassette, cut, slow, held, unanswered, clock, gate, github }, use) => {
    const behind = new URL(github.urls.api).origin;
    const waiting = (operation: string | undefined) =>
      operation === undefined ? undefined : { operation, until: gate.promise };
    const front = await serveBodies(cassette, behind, undefined, {
      cut,
      slow,
      held: waiting(held),
      unanswered: waiting(unanswered),
      clock,
    });
    await use(front);
    await front.close();
  },
  githubOrigin: async ({ front }, use) => {
    await use(front.origin);
  },
  // oxlint-disable-next-line no-empty-pattern
  remote: async ({}, use) => {
    await use(writeCommentsRemote(test.info().outputPath('remote')));
  },
  launch: async ({ githubOrigin, remote }, use) => {
    await use({ args: [appFolder, ...KEYCHAIN], env: launchEnvironment(githubOrigin, remote) });
  },
});

// The diff, not the overview, is what these tests open on.
test.use({ settings: DIFF_FIRST });

/** What Lo starts with: GitHub's stand-in, the stand-in token, and the fixture's git. */
function launchEnvironment(githubOrigin: string, remote: string): Record<string, string> {
  const tokenFile = test.info().outputPath('token');
  writeFileSync(tokenFile, `${TOKEN}\n`);
  return { LO_GITHUB: githubOrigin, LO_TEST_TOKEN_FILE: tokenFile, LO_GIT_REMOTE: remote };
}

/** Waits for the account from the token file, then opens #94's tab. Its id. */
async function open(page: Page): Promise<string> {
  await expect
    .poll(async () => JSON.stringify(await page.evaluate(() => window.lo.invoke('accounts.list'))))
    .toContain('rozed-bot');
  const reply = await page.evaluate(
    (pr) =>
      window.lo.invoke('tab.open', { kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: pr }),
    COMMENTS_PULL.number,
  );
  if (!reply.ok || typeof reply.value !== 'string') throw new Error(JSON.stringify(reply));
  return reply.value;
}

/**
 * The threads the diff on screen draws under `line` of `path`'s newer side, by ID: GitHub's, or, for
 * one a comment on its way starts, its send's.
 */
function idsUnder(page: Page, path: string, line: number): Promise<string[]> {
  return page.evaluate(
    ([file, at]) => {
      const diff = window.loDiff;
      const id = diff?.files.find((each) => each.path === file)?.id;
      return (diff?.threads() ?? [])
        .filter((thread) => 'line' in thread.at && thread.at.file === id && thread.at.line === at)
        .map((thread) => thread.id);
    },
    [path, line] as const,
  );
}

/** How many threads the diff on screen draws under `line` of `path`'s newer side. */
async function threadsUnder(page: Page, path: string, line: number): Promise<number> {
  return (await idsUnder(page, path, line)).length;
}

/** How many of those {@link threadsUnder} counts are GitHub's. */
async function namedUnder(page: Page, path: string, line: number): Promise<number> {
  return (await idsUnder(page, path, line)).filter((id) => !id.startsWith('sent:')).length;
}

/** In the page: where the diff's cursor is, a file's path, and its side and line, or `header`. */
function cursorNow(): string | undefined {
  const diff = window.loDiff;
  const spot = diff?.probe.cursor()?.at;
  if (!spot) return undefined;
  const file = spot.kind === 'line' ? spot.at.file : spot.file;
  const path = diff?.files.find((each) => each.id === file)?.path;
  return spot.kind === 'line' ? `${path} ${spot.at.side} ${spot.at.line}` : `${path} header`;
}

/** Where the diff's cursor is, as {@link cursorNow} says it. */
function cursor(page: Page): Promise<string | undefined> {
  return page.evaluate(cursorNow);
}

/** Puts the cursor on src/backoff.ts's header, on the newer side, from anywhere in the diff. */
async function onHeader(page: Page): Promise<void> {
  await expect(async () => {
    if ((await cursor(page))?.includes(' old ')) await page.keyboard.press('Tab');
    for (const key of ['g', 'g', ']', 'f']) await page.keyboard.press(key);
    expect(await cursor(page)).toBe('src/backoff.ts header');
  }).toPass({ timeout: 30_000 });
}

/**
 * Waits for the diff to draw its threads and take focus, then puts the cursor on line 2 of
 * src/backoff.ts, a file the pull request adds, on the newer side, where the first thread is.
 */
async function onLineTwo(page: Page): Promise<void> {
  await expect.poll(() => threadsUnder(page, 'src/backoff.ts', 2), { timeout: 20_000 }).toBe(1);
  await expect
    .poll(
      () => page.evaluate(() => document.activeElement?.closest('[data-lo-middle-view]') !== null),
      { timeout: 20_000 },
    )
    .toBe(true);
  await onHeader(page);
  await page.keyboard.press('j');
  await page.keyboard.press('j');
  await expect.poll(() => cursor(page)).toBe('src/backoff.ts new 2');
}

/** The comment boxes in the diff. */
const boxes = (page: Page) => page.locator('[data-lo-diff] .lo-diffcomposer');

/** The mark of a draft on line `line`, with no thread there. */
const draftMark = (page: Page, line: number) =>
  page.getByRole('button', { name: `Draft · line ${line}`, exact: true });

/**
 * How far below src/backoff.ts's new line 1 its line 10 is drawn, to the pixel: it grows as
 * anything comes between them in the flow, and stays as the pane scrolls.
 */
function lineGap(page: Page): Promise<number> {
  return page.evaluate(() => {
    const diff = window.loDiff;
    const file = diff?.files.find((each) => each.path === 'src/backoff.ts')?.id;
    if (!diff || file === undefined) return Number.NaN;
    const top = (line: number) =>
      diff.probe.spotTop({ kind: 'line', at: { file, side: 'new', line } });
    const [first, tenth] = [top(1), top(10)];
    return first === undefined || tenth === undefined ? Number.NaN : Math.round(tenth - first);
  });
}

/** The toast that says `text`. */
const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

/** The comment the review's tests add, and the summary they submit it with, as recorded. */
const COMMENT = 'Does the first wait need a cap?';
const SUMMARY = 'One question inline.';

/**
 * `c` on line 2 of src/backoff.ts, the comment typed and `⌘⏎`, which starts rozed-bot's pending
 * review with it: from the press it's a comment under the line, pending, in the box's place. Its
 * thread.
 */
async function addComment(page: Page): Promise<Locator> {
  await open(page);
  await onLineTwo(page);
  await page.keyboard.press('c');
  const box = boxes(page);
  await expect(box).toHaveCount(1);
  await expect(box.locator('.lo-diffcomposer__head')).toContainText('Line 2');
  // One account is signed in: the head doesn't say whose comment it is.
  await expect(box).not.toContainText('as rozed-bot');
  await expect(box.getByRole('button', { name: /Add to review/ })).toBeVisible();
  // With Vim keys off, as Lo starts, the box is typed in at once, and says no mode.
  await expect(box.locator('.mode-chip')).toHaveCount(0);
  await page.keyboard.type(COMMENT);
  await page.keyboard.press(`${cmd}+Enter`);
  await expect(box).toHaveCount(0);
  await expect.poll(() => threadsUnder(page, 'src/backoff.ts', 2)).toBe(2);
  const thread = page.locator('[data-lo-diff] [role="group"]').filter({ hasText: COMMENT });
  await expect(thread).toContainText('Pending');
  return thread;
}

/**
 * Opens the submit dialog with `⌘⏎` from the diff, once the status bar counts the pending comment,
 * and waits for its summary to take focus. The dialog.
 */
async function openSubmit(page: Page): Promise<Locator> {
  await expect(page.getByRole('button', { name: '1 pending comment', exact: true })).toBeVisible();
  await sendAgain(page);
  const dialog = page.getByTestId('submit-review');
  await expect(dialog).toBeVisible();
  // The summary is the comment box, headed with what it is.
  await expect(dialog.locator('.lo-diffcomposer__head')).toContainText('Summary');
  await expect(dialog.getByRole('heading', { name: '1 pending comment' })).toBeVisible();
  await expect(dialog).toContainText(`backoff.ts · line 2${COMMENT}`);
  // The summary's editor takes focus once it's made, in insert mode.
  await expect(dialog.getByRole('textbox', { name: 'Summary' })).toBeFocused();
  return dialog;
}

/** Your review as the header says it, in the place of what approves. */
function yours(page: Page): Locator {
  return page.locator('header [data-review-opens="APPROVE"]');
}

test.describe('between lines, with a write recorded', () => {
  test.use({ cassette: 'app_comments_write', settings: DIFF_FIRST_BETWEEN });

  test('`c` on a line opens a box under it, `⌘⏎` adds the comment to a pending review, and `⌘⏎` again submits it', async ({
    page,
  }) => {
    const thread = await addComment(page);
    await test.step('on rozed-bot’s own pull request, Approve and Request changes are dimmed', async () => {
      const dialog = await openSubmit(page);
      await expect(dialog).toContainText(/e2e #94 · r\d+/);
      await expect(dialog.getByRole('radio')).toHaveCount(3);
      await expect(dialog.getByRole('radio', { name: /Comment/ })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      for (const name of [/^Approve/, /^Request changes/]) {
        await expect(dialog.getByRole('radio', { name })).toHaveAttribute('aria-disabled', 'true');
      }
      await expect(dialog.getByRole('button', { name: /^Comment/ })).toBeVisible();
      await expect(page.locator('header').getByRole('button', { name: /^Approve/ })).toHaveCount(0);
    });
    await test.step('the summary typed, `⌘⏎` submits the review, the header says so, and the comment is no longer pending', async () => {
      await page.keyboard.type(SUMMARY);
      await page.keyboard.press(`${cmd}+Enter`);
      await expect(page.getByTestId('submit-review')).toBeHidden();
      await expect(yours(page)).toHaveText(/^You commented on r\d+$/);
      await expect(thread).not.toContainText('Pending', { timeout: 20_000 });
    });
  });
});

test.describe('beside lines, with a write recorded', () => {
  test.use({ cassette: 'app_comments_write' });

  test('`c` opens the box in the popover after the line’s thread, and `⌘⏎` makes its card there, moving no line', async ({
    page,
  }) => {
    await open(page);
    await onLineTwo(page);
    const before = await lineGap(page);
    await page.keyboard.press('c');
    const popover = page.getByRole('dialog', { name: /line 2/ });
    const box = popover.locator('.lo-diffcomposer');
    await expect(box).toHaveCount(1);
    await expect(popover).toContainText('Start a little higher?');
    await expect(box.locator('.lo-diffcomposer__head')).toContainText('Line 2');
    await page.keyboard.type(COMMENT);
    expect(await lineGap(page)).toBe(before);
    await page.keyboard.press(`${cmd}+Enter`);
    // The box is the comment from the send, in the popover, which stays as GitHub's takes its place
    // there; focus goes to the line.
    await expect(box).toHaveCount(0);
    const made = popover.locator('[data-thread-id]').filter({ hasText: COMMENT });
    await expect(made).toContainText('Pending');
    await expect.poll(() => cursor(page)).toBe('src/backoff.ts new 2');
    await expect.poll(() => namedUnder(page, 'src/backoff.ts', 2), { timeout: 20_000 }).toBe(2);
    await expect(made).toBeVisible();
    expect(await threadsUnder(page, 'src/backoff.ts', 2)).toBe(2);
    expect(await lineGap(page)).toBe(before);
  });
});

test.describe('with GitHub 800 ms away', () => {
  test.use({ cassette: 'app_comments_write' });

  test('two comments typed in a row: each box opens at its key and takes every key after it, and `⌘⏎` doubled only sends', async ({
    page,
    github,
  }) => {
    await open(page);
    await onLineTwo(page);
    github.delay = 800;
    await page.keyboard.press('c');
    await page.keyboard.type(COMMENT);
    await expect(boxes(page)).toContainText(COMMENT);
    await page.keyboard.press(`${cmd}+Enter`);
    await page.keyboard.press(`${cmd}+Enter`);
    await page.keyboard.press('j');
    await page.keyboard.press('c');
    await page.keyboard.type(SUMMARY);
    const next = boxes(page).filter({ hasText: SUMMARY });
    await expect(next.locator('.lo-diffcomposer__head')).toContainText('Line 3');
    // GitHub's own takes the first's place meanwhile, and leaves the next as it is, still typed in.
    await expect.poll(() => namedUnder(page, 'src/backoff.ts', 2), { timeout: 20_000 }).toBe(2);
    await page.keyboard.type(' Go on.');
    await expect(next).toContainText(`${SUMMARY} Go on.`);
  });
});

test.describe('two comments sent one after the other, GitHub yet to answer the first', () => {
  test.use({ cassette: 'app_comments_two', held: 'AddPullRequestReview' });

  test('each is on its line and counted from its press, and GitHub’s take their places, in one review', async ({
    page,
    front,
    gate,
  }) => {
    const count = (says: string) => page.getByRole('button', { name: says, exact: true });
    const writes = () => front.operations.filter((name) => WRITES.has(name));
    await open(page);
    await onLineTwo(page);
    await page.keyboard.press('c');
    await page.keyboard.type(COMMENT);
    await page.keyboard.press(`${cmd}+Enter`);
    await expect(count('1 pending comment')).toBeVisible();
    expect(await threadsUnder(page, 'src/backoff.ts', 2)).toBe(2);
    await page.keyboard.press('j');
    await page.keyboard.press('c');
    await page.keyboard.type('And the last one?');
    await page.keyboard.press(`${cmd}+Enter`);
    await expect(count('2 pending comments')).toBeVisible();
    expect(await threadsUnder(page, 'src/backoff.ts', 3)).toBe(1);
    // None of that waited for GitHub.
    expect(await namedUnder(page, 'src/backoff.ts', 2)).toBe(1);
    expect(await namedUnder(page, 'src/backoff.ts', 3)).toBe(0);
    await expect.poll(writes).toEqual(['AddPullRequestReview']);
    gate.resolve();
    await expect.poll(() => namedUnder(page, 'src/backoff.ts', 3), { timeout: 20_000 }).toBe(1);
    expect(writes()).toEqual(['AddPullRequestReview', 'AddPullRequestReviewThread']);
    expect(await threadsUnder(page, 'src/backoff.ts', 2)).toBe(2);
    expect(await namedUnder(page, 'src/backoff.ts', 2)).toBe(2);
    expect(await threadsUnder(page, 'src/backoff.ts', 3)).toBe(1);
    await expect(count('2 pending comments')).toBeVisible();
  });
});

test.describe('a comment GitHub has made, its answer yet to come', () => {
  test.use({
    cassette: 'app_comments_write',
    unanswered: 'AddPullRequestReview',
    // A while before it was made, as recorded, so Lo sees it was made since it was sent.
    clock: '2026-12-28T03:14:00Z',
    readEvery: 1_000,
  });

  test('is one comment, counted once, as Lo reads it before the answer, and once that comes', async ({
    page,
    gate,
  }) => {
    const counted = page.getByRole('button', { name: '1 pending comment', exact: true });
    const tab = await open(page);
    const drafts = async () =>
      JSON.stringify(
        await page.evaluate((id) => window.lo.invoke('comments.currentDrafts', { id }), tab),
      );
    await onLineTwo(page);
    await page.keyboard.press('c');
    await page.keyboard.type(COMMENT);
    await page.keyboard.press(`${cmd}+Enter`);
    await expect(counted).toBeVisible();
    // GitHub's own takes its place as Lo reads it, before the answer.
    await expect.poll(() => namedUnder(page, 'src/backoff.ts', 2), { timeout: 20_000 }).toBe(2);
    expect(await drafts()).toContain('"sending":"sending"');
    expect(await threadsUnder(page, 'src/backoff.ts', 2)).toBe(2);
    await expect(counted).toBeVisible();
    gate.resolve();
    await expect.poll(drafts, { timeout: 20_000 }).not.toContain('"sending":"sending"');
    expect(await threadsUnder(page, 'src/backoff.ts', 2)).toBe(2);
    await expect(counted).toBeVisible();
  });
});

test.describe('as if someone else had opened the pull request', () => {
  test.use({ cassette: 'app_comments_write_others' });

  test('`A` opens the submit dialog on Approve, takes what’s typed right after, and the header says the approval at the press', async ({
    page,
  }) => {
    await addComment(page);
    await expect(
      page.getByRole('button', { name: '1 pending comment', exact: true }),
    ).toBeVisible();
    await page.keyboard.press('Shift+A');
    await page.keyboard.type(SUMMARY);
    const dialog = page.getByTestId('submit-review');
    await expect(dialog.getByRole('textbox', { name: 'Summary' })).toHaveText(SUMMARY);
    await expect(dialog.getByRole('radio', { name: 'Approve' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: /^Comment/ })).toBeVisible();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press(`${cmd}+Enter`);
    await expect(dialog).toBeHidden();
    await expect(yours(page)).toHaveText(/^You approved r\d+$/);
    // Its comment goes with it, and the count of them with that.
    await expect(page.getByRole('button', { name: /pending comment/ })).toHaveCount(0);
    await expect(page.locator('.toast')).toHaveCount(0);
  });
});

test.describe('when Lo quits right after the press', () => {
  // What the pending review holds is read before it's submitted.
  test.use({ cassette: 'app_comments_write_others', slow: 'PendingComments' });

  test('the approval still goes, once', async ({ app, page, front }) => {
    await addComment(page);
    await expect(
      page.getByRole('button', { name: '1 pending comment', exact: true }),
    ).toBeVisible();
    await page.keyboard.press('Shift+A');
    await page.keyboard.type(SUMMARY);
    await page.keyboard.press(`${cmd}+Enter`);
    await expect(yours(page)).toHaveText(/^You approved r\d+$/);
    const submissions = () => front.operations.filter((name) => name === 'SubmitPullRequestReview');
    expect(submissions()).toHaveLength(0);
    await app.close();
    expect(submissions()).toHaveLength(1);
  });
});

/**
 * GitHub as `app_comments_write_others` has it, which takes an approval too, keeping the commit it
 * names. The recording has no timeline or details of the pull request, nor the first push's files:
 * GitHub fails to give them. It has no overview, however often Lo asks.
 */
class Approvals extends Reopened {
  readonly on: unknown[] = [];

  override answer(request: SeenRequest): Response {
    const { pathname } = new URL(request.url);
    if (pathname.endsWith(`/git/trees/${COMMENTS_PULL.firstHead}`)) {
      return Response.json({ message: 'Bad gateway' }, { status: 502 });
    }
    if (pathname.includes('/git/matching-refs/lo/pr/')) return Response.json([]);
    if (pathname !== '/graphql') return super.answer(request);
    const asked: unknown = JSON.parse(new TextDecoder().decode(request.body));
    const operation = Reflect.get(Object(asked), 'operationName');
    if (operation === 'Timeline' || operation === 'PullRequestSidebar') {
      return Response.json({ message: 'Bad gateway' }, { status: 502 });
    }
    if (operation !== 'AddPullRequestReview') return super.answer(request);
    this.on.push(Reflect.get(Object(Reflect.get(Object(asked), 'variables')), 'commitOID'));
    const pullRequestReview = { id: 'PRR_new', state: 'APPROVED', comments: { nodes: [] } };
    return Response.json({ data: { addPullRequestReview: { pullRequestReview } } });
  }
}

const pushedSince = test.extend<{ approvals: Approvals }>({
  // oxlint-disable-next-line no-empty-pattern
  approvals: async ({}, use) => {
    await use(new Approvals('app_comments_write_others'));
  },
  github: async ({ approvals }, use) => {
    const server = await serveReplay(approvals);
    await use(server);
    await server.close();
  },
});

pushedSince.describe('a pull request pushed to since Lo last read it', () => {
  for (const view of ['Overview', 'Timeline']) {
    pushedSince.describe(`on its ${view.toLowerCase()}`, () => {
      pushedSince.use({
        cassette: 'app_comments_write_others',
        settings: `{ "tab.open": "${view.toLowerCase()}" }\n`,
      });

      pushedSince(
        'the review box, opened before GitHub answers, approves the revision it names, which stays on screen',
        async ({ app, page, front, github, approvals, remote }) => {
          const { head, firstHead } = COMMENTS_PULL;
          const id = await open(page);
          const read = (from: Page) =>
            from.evaluate(async (tab) => {
              const reply = await window.lo.invoke('tab.state', { id: tab });
              return reply.ok ? reply.value : undefined;
            }, id);
          await expect
            .poll(() => read(page), { timeout: 20_000 })
            .toMatchObject({ local: { state: { kind: 'ready', head } }, pull: { shown: head } });
          await app.close();
          await front.close();
          // What Lo saved is from before the last push.
          const database = new DatabaseSync(join(dataFolder(), 'lo.db'));
          for (const name of ['headRefOid', 'sha']) {
            database
              .prepare('UPDATE accounts_answers SET value = replace(value, ?, ?), stamp = NULL')
              .run(`"${name}":"${head}"`, `"${name}":"${firstHead}"`);
          }
          database.close();

          // GitHub takes its time over every answer, so Lo opens on what it saved.
          const answers = Promise.withResolvers<void>();
          const back = await serveBodies(
            'app_comments_write_others',
            new URL(github.urls.api).origin,
            () => answers.promise,
            { port: Number(new URL(front.origin).port) },
          );
          const again = await launchOffline(front.origin, remote);
          try {
            await expect
              .poll(() => read(again.page), { timeout: 20_000 })
              .toMatchObject({ pull: { shown: firstHead, newer: null } });
            await again.page.keyboard.press('Shift+A');
            const box = again.page.getByTestId('submit-review');
            // By its number, once Lo has read its revisions.
            const named = /Approves the changes at (r1|df679fa)\./;
            await expect(box).toContainText(named);

            answers.resolve();
            await expect
              .poll(() => read(again.page), { timeout: 20_000 })
              .toMatchObject({ pull: { shown: firstHead, newer: head } });
            await expect(box).toContainText(named);
            await again.page.keyboard.press(`${cmd}+Enter`);
            await expect(box).toBeHidden();
            await expect(yours(again.page)).toHaveText('You approved r1');
            await expect.poll(() => approvals.on).toEqual([firstHead]);
          } finally {
            answers.resolve();
            await again.app.close();
            await back.close();
          }
        },
      );
    });
  }
});

test.describe('when the connection drops once a comment has gone', () => {
  test.use({ cassette: 'app_comments_write', cut: 'AddPullRequestReview' });

  test('the comment goes to GitHub once, and Lo looks for it', async ({ page, front }) => {
    const tab = await open(page);
    await onLineTwo(page);
    await page.keyboard.press('c');
    await expect(boxes(page)).toHaveCount(1);
    await page.keyboard.type('Does the first wait need a cap?');
    await page.keyboard.press(`${cmd}+Enter`);
    // Its answer lost, it may have posted: Lo looks for it rather than send it again.
    await expect
      .poll(
        async () =>
          JSON.stringify(
            await page.evaluate((id) => window.lo.invoke('comments.currentDrafts', { id }), tab),
          ),
        { timeout: 20_000 },
      )
      .toContain('"sending":"checking"');
    // The comment stays where it was sent from, and says so.
    await expect(page.getByRole('dialog', { name: /line 2/ })).toContainText('Checking…');
    expect(front.operations.filter((name) => name === 'AddPullRequestReview')).toHaveLength(1);
  });
});

/** In the page: how many of GitHub's threads line 2 of src/backoff.ts has, and the boxes open. */
function onLineTwoNow(): { threads: number; boxes: number } {
  const diff = window.loDiff;
  const id = diff?.files.find((each) => each.path === 'src/backoff.ts')?.id;
  const threads = (diff?.threads() ?? []).filter(
    ({ at, id: thread }) =>
      'line' in at && at.file === id && at.line === 2 && !thread.startsWith('sent:'),
  );
  return { threads: threads.length, boxes: document.querySelectorAll('.lo-diffcomposer').length };
}

test.describe('when the window crashes as a comment is sent', () => {
  // A trace is of the page that goes.
  test.use({ cassette: 'app_comments_write', slow: 'AddPullRequestReview', traced: false });

  test('it’s back by itself on the same line, saying so, and the comment goes to GitHub once', async ({
    app,
    page,
    front,
  }) => {
    test.setTimeout(90_000);
    await open(page);
    await onLineTwo(page);
    // Kept once the reader rests there.
    await expect
      .poll(() => page.evaluate(async () => JSON.stringify(await window.lo.invoke('tab.list'))))
      .toContain(String.raw`\"line\":2}`);
    await page.keyboard.press('c');
    await expect(boxes(page)).toHaveCount(1);
    await page.keyboard.type(COMMENT);
    await page.keyboard.press(`${cmd}+Enter`);
    await expect.poll(() => front.operations).toContain('AddPullRequestReview');
    await crash(app);

    await expect
      .poll(() => inWindow(app, () => document.body.innerText))
      .toContain('Lo’s window crashed and reloaded');
    await expect
      .poll(() => inWindow(app, cursorNow), { timeout: 20_000 })
      .toBe('src/backoff.ts new 2');
    // GitHub's answer finds the page that came back: the comment is GitHub's own thread.
    await expect
      .poll(() => inWindow(app, onLineTwoNow), { timeout: 20_000 })
      .toEqual({ threads: 2, boxes: 0 });
    expect(front.operations.filter((name) => name === 'AddPullRequestReview')).toHaveLength(1);
  });
});

/** What the box that has focus says, or nothing where none has. */
function writtenNow(): string | undefined {
  return document.activeElement?.closest('.lo-diffcomposer .cm-content')?.textContent ?? undefined;
}

/** Presses `key` every 30 ms, whatever page the window has, or none, until what this gives is called. */
async function holdOn(app: ElectronApplication, key: string): Promise<() => Promise<void>> {
  await app.evaluate(async ({ BrowserWindow }, keyCode) => {
    await new Promise((go) => setImmediate(go));
    Reflect.set(globalThis, 'loHeld', true);
    const timer = setInterval(() => {
      if (Reflect.get(globalThis, 'loHeld') !== true) clearInterval(timer);
      const contents = BrowserWindow.getAllWindows()[0]?.webContents;
      if (!contents || contents.isCrashed()) return;
      for (const type of ['keyDown', 'char', 'keyUp'] as const) {
        contents.sendInputEvent({ type, keyCode });
      }
    }, 30);
  }, key);
  return () => app.evaluate(() => void Reflect.set(globalThis, 'loHeld', false));
}

test.describe('when the window crashes as a comment is typed', () => {
  test.use({ cassette: 'app_comments_write', traced: false });

  test('its box is open again with focus, and what’s typed until then goes in it, resolving nothing', async ({
    app,
    page,
    front,
  }) => {
    test.setTimeout(90_000);
    const tab = await open(page);
    await onLineTwo(page);
    await page.keyboard.press('c');
    await expect(boxes(page)).toHaveCount(1);
    await page.keyboard.type('Is two e');
    await expect
      .poll(() =>
        page.evaluate(
          async (id) => JSON.stringify(await window.lo.invoke('comments.currentDrafts', { id })),
          tab,
        ),
      )
      .toContain('Is two e');
    // On a line with a thread, where `x` resolves it anywhere but in the box.
    const letGo = await holdOn(app, 'x');
    await crash(app);
    await expect
      .poll(() => inWindow(app, writtenNow), { timeout: 20_000 })
      .toMatch(/^Is two ex{5,}$/);
    await letGo();
    expect(front.operations).not.toContain('ResolveReviewThread');
    expect(await inWindow(app, onLineTwoNow)).toEqual({ threads: 1, boxes: 1 });
  });
});

test.describe('when Lo quits as a comment is typed', () => {
  test.use({ cassette: 'app_comments_write' });

  test('its box is open again with focus, and what’s typed until then goes in it, resolving nothing', async ({
    app,
    page,
    front,
    remote,
  }) => {
    test.setTimeout(90_000);
    await open(page);
    await onLineTwo(page);
    await page.keyboard.press('c');
    await expect(boxes(page)).toHaveCount(1);
    await page.keyboard.type('Is two e');
    await app.close();

    const again = await launchOffline(front.origin, remote);
    try {
      const letGo = await holdOn(again.app, 'x');
      await expect
        .poll(() => inWindow(again.app, writtenNow), { timeout: 20_000 })
        .toMatch(/^Is two ex{5,}$/);
      await letGo();
      expect(front.operations).not.toContain('ResolveReviewThread');
      expect(await inWindow(again.app, onLineTwoNow)).toEqual({ threads: 1, boxes: 1 });
    } finally {
      await again.app.close();
    }
  });
});

test.describe('with a comment posted at once recorded', () => {
  test.use({ cassette: 'app_comments_now' });

  test('`C` opens a box whose button sends the comment at once', async ({ page }) => {
    await open(page);
    await onLineTwo(page);
    await page.keyboard.press('Shift+C');
    const box = boxes(page);
    await expect(box).toHaveCount(1);
    // The buttons keep their order: the fill moves to "Send now".
    const foot = box.locator('.lo-diffcomposer__foot button');
    await expect(foot.last()).toContainText('Add to review');
    const primary = foot.filter({ hasText: 'Send now' });
    await page.keyboard.type('Is two the right start?');
    await primary.click();
    // It's a comment under the line from the press, posted, in the box's place, and then GitHub's.
    await expect(box).toHaveCount(0);
    await expect.poll(() => namedUnder(page, 'src/backoff.ts', 2), { timeout: 20_000 }).toBe(2);
    const thread = page
      .locator('[data-lo-diff] [role="group"]')
      .filter({ hasText: 'Is two the right start?' });
    await expect(thread).toBeVisible();
    await expect(thread).not.toContainText('Pending');
  });
});

/**
 * Starts Lo on the test's data folder, with GitHub at `githubOrigin`, out of reach now, and waits
 * for its window.
 */
async function launchOffline(
  githubOrigin: string,
  remote: string,
): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: [appFolder, ...KEYCHAIN],
    env: {
      ...appEnvironment(dataFolder()),
      ...launchEnvironment(githubOrigin, remote),
      // Offline shows once it has lasted, here a second rather than the app's own wait.
      LO_OFFLINE_AFTER_MS: '1000',
    },
    chromiumSandbox: true,
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('load');
  return { app, page };
}

/** Closes the box focus is in, as `Esc` does, once its head says `where`, emptied first. */
async function closeEmpty(page: Page, where: string): Promise<void> {
  const box = boxes(page);
  await expect(box).toHaveCount(1);
  await expect(box.locator('.lo-diffcomposer__head')).toContainText(where);
  for (const key of [`${cmd}+a`, 'Backspace', 'Escape']) await page.keyboard.press(key);
  await expect(box).toHaveCount(0);
}

test('the `+` the pointer brings beside a line opens a box on that line', async ({ page }) => {
  await open(page);
  await onLineTwo(page);
  // Line 2 of src/backoff.ts, which has a thread.
  const line = page
    .locator('[data-lo-diff] .cm-content[aria-label="After"] .cm-line')
    .filter({ hasText: /^const FIRST = 250;$/ });
  const add = page.locator('[data-lo-diff] .lo-gutteradd');
  await expect(add).toBeHidden();
  // A scroll takes the `+` away until the pointer next moves, so the pointer moves once the line
  // is where it stays.
  await line.scrollIntoViewIfNeeded();
  await expect(async () => {
    await line.hover({ position: { x: 60, y: 6 } });
    await line.hover({ position: { x: 64, y: 8 } });
    await expect(add).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await expect(add).toHaveAccessibleName('Comment');
  await add.click();
  const box = boxes(page);
  await expect(box).toHaveCount(1);
  await expect(box.locator('.lo-diffcomposer__head')).toContainText('Line 2');
  await expect(box.locator('.cm-content')).toBeFocused();
  await expect(add).toBeHidden();
});

test('a drag from the `+` opens a box on the lines it crossed, the tip by the pointer saying them as its head does, and a right-click on lines selected comments on them', async ({
  page,
}) => {
  await open(page);
  await onLineTwo(page);
  const row = (text: RegExp) =>
    page
      .locator('[data-lo-diff] .cm-content[aria-label="After"] .cm-line')
      .filter({ hasText: text });
  const line = row(/^const FIRST = 250;$/);
  const add = page.locator('[data-lo-diff] .lo-gutteradd');
  await line.scrollIntoViewIfNeeded();
  await expect(async () => {
    await line.hover({ position: { x: 60, y: 6 } });
    await line.hover({ position: { x: 64, y: 8 } });
    await expect(add).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  const from = (await add.boundingBox())!;
  const to = (await row(/^\/\*\* How much longer/).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, to.y + to.height / 2, { steps: 6 });
  const tip = page.locator('.lo-picktip');
  await expect(tip).toHaveText('Lines 2–4');
  await expect(add).toHaveClass(/is-pressed/);
  await page.mouse.up();
  await expect(tip).toHaveCount(0);
  await closeEmpty(page, 'Lines 2–4');

  // Lines 2 and 3 selected, a right-click on one of them names them on Comment's row.
  for (const key of ['g', 'g', ']', 'f', 'j', 'j']) await page.keyboard.press(key);
  await expect.poll(() => cursor(page)).toBe('src/backoff.ts new 2');
  // Selected to line 4's start, as text is, the lines are 2 and 3.
  for (const key of ['Shift+ArrowDown', 'Shift+ArrowDown']) await page.keyboard.press(key);
  await line.click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Comment on lines 2–3/ }).click();
  await closeEmpty(page, 'Lines 2–3');
});

/** How far the box's foot is over its pane's: below it where it's less than 0. */
function footRoom(page: Page): Promise<number> {
  return boxes(page)
    .first()
    .evaluate((box) => {
      let pane = box.parentElement;
      while (pane && !['auto', 'scroll'].includes(getComputedStyle(pane).overflowY)) {
        pane = pane.parentElement;
      }
      if (!pane) return Number.NaN;
      const foot = pane.getBoundingClientRect().top + pane.clientTop + pane.clientHeight;
      return foot - box.getBoundingClientRect().bottom;
    });
}

// A box in the flow, under its line: where it stays, and how it comes back.
test.describe('between lines', () => {
  test.use({ settings: DIFF_FIRST_BETWEEN });

  test('a box being written in stays on screen whole as the window narrows and the code over it wraps again', async ({
    app,
    page,
  }) => {
    await open(page);
    await onLineTwo(page);
    // A short window, so the box opens at the foot of the diff.
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.setContentSize(1400, 560),
    );
    await expect.poll(() => page.evaluate(() => window.innerHeight)).toBe(560);
    await page.keyboard.press('c');
    const box = boxes(page);
    await expect(box).toHaveCount(1);
    await page.keyboard.type('Wraps');
    // Whole on screen, 8 px over the pane's foot.
    await expect.poll(() => footRoom(page)).toBeGreaterThanOrEqual(7.5);
    // Narrower, the code over it wraps again, a frame or more after the box did, and moves it down:
    // its foot comes back on screen.
    for (const width of [1100, 900, 760]) {
      await app.evaluate(
        ({ BrowserWindow }, across) =>
          BrowserWindow.getAllWindows()[0]?.setContentSize(across, 560),
        width,
      );
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
      await expect.poll(() => footRoom(page)).toBeGreaterThanOrEqual(7.5);
    }
    await expect(box.locator('.cm-content')).toBeFocused();
  });

  test('a new comment’s lines change by key and from its lines button’s menu, the box keeping its text, and a key that can’t says why', async ({
    page,
  }) => {
    await open(page);
    await onLineTwo(page);
    await page.keyboard.press('c');
    const box = boxes(page);
    await expect(box).toHaveCount(1);
    await page.keyboard.type('Both lines?');
    const lines = box.getByRole('button', { name: /^Lines? / });
    await expect(lines).toHaveText('Line 2');
    await page.keyboard.press(`${cmd}+Alt+ArrowDown`);
    await expect(lines).toHaveText('Lines 2–3');
    await page.keyboard.press(`${cmd}+Alt+Shift+ArrowUp`);
    await expect(lines).toHaveText('Lines 1–3');
    // Typing goes on in the box, where it was.
    await page.keyboard.type(' Yes.');
    await expect(box.locator('.cm-content')).toHaveText('Both lines? Yes.');
    await page.keyboard.press(`${cmd}+Alt+Shift+ArrowUp`);
    await expect(toast(page, 'No line above takes a comment')).toBeVisible();
    await lines.click();
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: /Add line above/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await menu.getByRole('menuitem', { name: /Remove last line/ }).click();
    await expect(lines).toHaveText('Lines 1–2');
    await expect(box.locator('.cm-content')).toHaveText('Both lines? Yes.');
  });

  test('`c` on lines selected, `s` and a header’s `c` open their boxes; one kept with `Esc` is its mark after a restart, offline, which opens it, sending nothing until it’s discarded', async ({
    app,
    page,
    front,
    remote,
  }) => {
    test.setTimeout(90_000);
    const tab = await open(page);
    await onLineTwo(page);
    // Shift selects, as in text anywhere, and `c` opens a box under the last of the lines selected,
    // on them all. Closed, the cursor is there.
    for (const key of ['Shift+ArrowDown', 'Shift+ArrowDown', 'c']) await page.keyboard.press(key);
    await closeEmpty(page, 'Lines 2–3');
    await expect.poll(() => cursor(page)).toBe('src/backoff.ts new 3');
    // `s`: the line in a suggestion block, the cursor in it.
    await page.keyboard.press('s');
    await expect(boxes(page).locator('.cm-content')).toContainText('```suggestion');
    await closeEmpty(page, 'Line 3');
    // `c` on the file's header: on the file, under it.
    for (const key of ['g', 'g', ']', 'f']) await page.keyboard.press(key);
    await expect.poll(() => cursor(page)).toBe('src/backoff.ts header');
    await page.keyboard.press('c');
    await closeEmpty(page, 'File');
    // A line with no thread, whose mark is the draft's own.
    for (const key of ['j', 'j', 'j']) await page.keyboard.press(key);
    await expect.poll(() => cursor(page)).toBe('src/backoff.ts new 3');
    await page.keyboard.press('c');
    const kept = boxes(page);
    await expect(kept).toHaveCount(1);
    // The box opens in view, all of it, with its control for closing. The one for discarding comes
    // with the first letter.
    await expect(kept).toBeInViewport({ ratio: 1 });
    await expect(kept.getByRole('button', { name: 'Close comment box' })).toBeVisible();
    await expect(kept.getByRole('button', { name: 'Discard draft' })).toBeHidden();
    await page.keyboard.type('Kept for later.');
    await expect(kept.getByRole('button', { name: 'Discard draft' })).toBeVisible();
    // One `Esc` closes it, and keeps the draft, whose mark is on its line.
    await page.keyboard.press('Escape');
    await expect(kept).toHaveCount(0);
    await expect(draftMark(page, 3)).toBeVisible();
    // Saved on this computer, as the box closed.
    await expect
      .poll(async () =>
        JSON.stringify(
          await page.evaluate((id) => window.lo.invoke('comments.currentDrafts', { id }), tab),
        ),
      )
      .toContain('Kept for later.');
    await app.close();

    // GitHub goes away, at the same address.
    await front.close();
    const again = await launchOffline(front.origin, remote);
    try {
      const box = boxes(again.page);
      await expect(draftMark(again.page, 3)).toBeVisible({ timeout: 30_000 });
      // It was closed, so it's closed still, until `⏎` on its line opens it.
      await again.page.locator('[data-lo-diff] .cm-content[aria-label="After"]').focus();
      await onHeader(again.page);
      for (const key of ['j', 'j', 'j']) await again.page.keyboard.press(key);
      await expect.poll(() => cursor(again.page)).toBe('src/backoff.ts new 3');
      await expect(box).toHaveCount(0);
      await again.page.keyboard.press('Enter');
      await expect(box).toHaveCount(1);
      await expect(box).toContainText(/Draft from .+/);
      await expect(box.locator('.cm-content')).toHaveText('Kept for later.');
      await expect(box.locator('.cm-content')).toBeFocused();
      // Offline, its buttons are dimmed, saying why, and `⌘⏎` sends nothing: the draft stays.
      const add = box.getByRole('button', { name: /Add to review/ });
      await expect(add).toHaveAccessibleDescription('Offline', { timeout: 20_000 });
      await box.locator('.cm-content').click();
      await again.page.keyboard.press(`${cmd}+Enter`);
      await expect(box).toHaveCount(1);
      await expect
        .poll(async () =>
          JSON.stringify(
            await again.page.evaluate(
              (id) => window.lo.invoke('comments.currentDrafts', { id }),
              tab,
            ),
          ),
        )
        .toMatch(/"text":"Kept for later\.".*"sending":null/);
      // What the foot's "Discard draft" does is on the frame's right-click menu too, and only what
      // the box offers.
      await box.locator('.lo-diffcomposer__head').click({ button: 'right' });
      const menu = again.page.getByRole('menu', { name: 'Comment box actions' });
      await expect(menu.getByRole('menuitem', { name: /^Discard draft/ })).toBeVisible();
      await expect(menu.getByRole('menuitem', { name: /^Send it anyway/ })).toHaveCount(0);
      await again.page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
      await box.getByRole('button', { name: 'Discard draft' }).click();
      await expect(box).toHaveCount(0);
      // A toast says so, and its "Undo" opens the box again where it was, with its text.
      const discarded = again.page.locator('.toast', { hasText: 'Discarded draft' });
      await discarded.getByRole('button', { name: 'Undo' }).click();
      await expect(box).toHaveCount(1);
      await expect(box.locator('.cm-content')).toHaveText('Kept for later.');
      await expect(discarded).toHaveCount(0);
      // Emptied, the box has nothing to discard.
      await box.locator('.cm-content').click();
      await again.page.keyboard.press(`${cmd}+a`);
      await again.page.keyboard.press('Backspace');
      await expect(box.getByRole('button', { name: 'Discard draft' })).toBeHidden();
    } finally {
      await again.app.close();
    }
  });
});

test('beside lines, `c` opens a box alone over the code, `Esc` leaves its draft’s mark, which opens it again, and its tab closing says it’s saved', async ({
  page,
}) => {
  await open(page);
  await onLineTwo(page);
  await page.keyboard.press('j');
  await expect.poll(() => cursor(page)).toBe('src/backoff.ts new 3');
  const before = await lineGap(page);
  await page.keyboard.press('c');
  const popover = page.getByRole('dialog', { name: 'Draft · line 3', exact: true });
  await expect(popover.locator('.lo-diffcomposer')).toHaveCount(1);
  await expect(popover.locator('.lo-diffcomposer__head')).toContainText('Line 3');
  await page.keyboard.type('A draft to finish');
  expect(await lineGap(page)).toBe(before);
  // `Esc` closes the box, keeping its draft, and the popover it opened; focus goes back to the line.
  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();
  await expect(boxes(page)).toHaveCount(0);
  await expect.poll(() => cursor(page)).toBe('src/backoff.ts new 3');
  const mark = draftMark(page, 3);
  await expect(mark).toBeVisible();
  expect(await lineGap(page)).toBe(before);
  // Its mark opens it again, with its words.
  await mark.click();
  await expect(popover.locator('.lo-diffcomposer')).toContainText('A draft to finish');
  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();
  // So does `⏎` on its line.
  await page.keyboard.press('Enter');
  await expect(popover.locator('.lo-diffcomposer')).toContainText('A draft to finish');
  expect(await lineGap(page)).toBe(before);
  // Its tab closed on the last letter typed loses none of it, says so, and has a way back.
  // By its button: on Linux, Ctrl+W in a box deletes a word.
  await page.keyboard.type(', to its last letter');
  await page
    .locator('[data-tab][aria-selected="true"]')
    .getByRole('button', { name: 'Close tab' })
    .click();
  const saved = toast(page, 'Saved draft on #94');
  await expect(saved).toBeVisible();
  await expect(boxes(page)).toHaveCount(0);
  await saved.getByRole('button', { name: 'Open draft' }).click();
  const box = popover.locator('.lo-diffcomposer .cm-content');
  await expect(box).toHaveText('A draft to finish, to its last letter', { timeout: 20_000 });
  await expect(box).toBeFocused();
});

test('keys stay with the diff, and with a comment half written in it, through clicks on the window around it', async ({
  page,
}) => {
  await open(page);
  await onLineTwo(page);
  const toggle = page.getByRole('button', { name: /^Threads panel/ });
  // The tab on screen, its view on screen, a panel opened and closed, and a popover come and gone.
  const clicks = [
    () => page.locator('[data-tab][aria-selected="true"]').click(),
    () => page.getByRole('tab', { name: 'Diff', exact: true }).click(),
    () => toggle.click(),
    () => toggle.click(),
    async () => {
      await page.getByRole('button', { name: /base → r\d/ }).click();
      await expect(page.getByRole('dialog', { name: 'Compare revisions' })).toBeVisible();
      await page.keyboard.press('Escape');
    },
  ];
  let line = 2;
  for (const click of clicks) {
    await click();
    await page.keyboard.press('j');
    line += 1;
    await expect.poll(() => cursor(page)).toBe(`src/backoff.ts new ${line}`);
  }
  await page.keyboard.press('c');
  await expect(boxes(page)).toHaveCount(1);
  await page.keyboard.type('Half a');
  for (const click of clicks.slice(0, 4)) await click();
  await page.keyboard.type(' thought');
  await expect(boxes(page).locator('.cm-content')).toHaveText('Half a thought');
});

test.describe('with Vim keys on', () => {
  test.use({ settings: DIFF_FIRST_VIM });

  test('a box opens in insert mode and says so; `Esc` leaves it, and `Esc` again closes the box', async ({
    page,
  }) => {
    await open(page);
    await onLineTwo(page);
    const status = page.locator('footer[aria-label="Status bar"]');
    await expect(status).toContainText('NORMAL');
    // `v` then `c`: on the lines selected.
    for (const key of ['v', 'j', 'c']) await page.keyboard.press(key);
    const box = boxes(page);
    await expect(box.locator('.lo-diffcomposer__head')).toContainText('Lines 2–3');
    // The mode shows once in the focused box, and once in the status bar.
    await expect(box.locator('.mode-chip')).toHaveText('INSERT');
    await expect(status).toContainText('INSERT');
    await page.keyboard.type('Kept.');
    await page.keyboard.press('Escape');
    await expect(box.locator('.mode-chip')).toHaveText('NORMAL');
    await page.keyboard.press('Escape');
    await expect(box).toHaveCount(0);
    await expect.poll(() => cursor(page)).toBe('src/backoff.ts new 3');
  });
});
