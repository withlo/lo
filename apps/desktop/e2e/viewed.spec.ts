// Viewed marks in the app: Lo started on the replay server, as rozed-bot, opens rozed-dev/e2e#80,
// whose GitHub keeps each file's viewed mark as GitHub does. `e` in the diff marks the file at the
// cursor viewed, closes it and goes on to the next file that isn't viewed, round the end, keeping
// the next file's header where the reader expects it; it's refused in GitHub's pause; clearing a
// mark opens the file again; a write GitHub refuses takes back the mark alone; and a file a push
// changed since it was viewed opens to what changed since.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { cassette, Replay, type SeenRequest } from '@lo/testing';
import { APP_PULL, writeAppRemote } from '@lo/testing/git';
import { serveReplay, type ReplayServer } from '@lo/testing/server';
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

import {
  appEnvironment,
  appFolder,
  dataFolder,
  DIFF_FIRST,
  drawnWindow,
  expect,
  KEYCHAIN,
  test as base,
} from './app.ts';

/** Where a header was drawn, and how far the diff was scrolled, as a frame was painted. */
interface HeaderFrame {
  /** How far down the page the header was, if it was drawn. */
  y: number | undefined;
  scroll: number;
  /** How far the diff scrolls. */
  end: number;
  /** Whether the cursor was in the header's file. */
  cursor: boolean;
}

declare global {
  interface Window {
    /** Each frame's {@link HeaderFrame}, while a test watches a header. */
    loHeader?: HeaderFrame[];
  }
}

/** A stand-in token, never a real one: the cassette was recorded with the same. */
const TOKEN = 'gho_FAKE_E2E_ACCOUNT';

/** A viewed mark, as GitHub's API names it. */
type Mark = 'VIEWED' | 'UNVIEWED' | 'DISMISSED';

/** How GitHub answers the next viewed-mark write: takes it, asks Lo to slow down, or refuses it. */
type Answer = 'take' | 'slowDown' | 'refuse';

/** `value`'s field `name`, if `value` is an object that has one. */
function field(value: unknown, name: string): unknown {
  return typeof value === 'object' && value !== null && name in value
    ? Reflect.get(value, name)
    : undefined;
}

/** `value` at the end of `path`, its fields one after another. */
function dig(value: unknown, ...path: string[]): unknown {
  return path.reduce((at, name) => field(at, name), value);
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });

/**
 * #80's GitHub, from the app's cassette, keeping viewed marks as GitHub does: a write it takes
 * changes the mark the pull request's details give from then on.
 */
class ViewedGithub extends Replay {
  /** Each file's mark, by path, where it isn't the recorded one. */
  readonly marks = new Map<string, Mark>();
  /** The viewed-mark writes GitHub got, in order: the operation and the path. */
  readonly writes: string[] = [];
  /** How the next write is answered: `take` from then on. */
  next: Answer = 'take';
  /** What holds the pull request's details back: settled when they may go, or from the start. */
  #details: Promise<void> = Promise.resolve();

  constructor() {
    super(
      'app_e2e',
      cassette('app_e2e').interactions.map(({ interaction }) => interaction),
    );
  }

  /** Holds the pull request's details back from now, until the function it gives is called. */
  holdDetails(): () => void {
    const gate = Promise.withResolvers<void>();
    this.#details = gate.promise;
    return gate.resolve;
  }

  override answer(request: SeenRequest): Response {
    const { pathname } = new URL(request.url);
    if (request.method !== 'POST' || pathname !== '/graphql') return super.answer(request);
    const body: unknown = JSON.parse(new TextDecoder().decode(request.body));
    const operationName = field(body, 'operationName');
    if (operationName === 'MarkFileAsViewed' || operationName === 'UnmarkFileAsViewed') {
      const path = dig(body, 'variables', 'path');
      return this.#write(operationName, typeof path === 'string' ? path : '');
    }
    const recorded = super.answer(request);
    return operationName === 'PullRequest' ? this.#withMarks(recorded) : recorded;
  }

  #write(operation: 'MarkFileAsViewed' | 'UnmarkFileAsViewed', path: string): Response {
    this.writes.push(`${operation} ${path}`);
    const answer = this.next;
    this.next = 'take';
    switch (answer) {
      case 'take': {
        this.marks.set(path, operation === 'MarkFileAsViewed' ? 'VIEWED' : 'UNVIEWED');
        const name = operation === 'MarkFileAsViewed' ? 'markFileAsViewed' : 'unmarkFileAsViewed';
        return json({ data: { [name]: { pullRequest: { id: 'PR_kwDOVleUfc8AAAABOgnSkg' } } } });
      }
      case 'slowDown':
        return json(
          {
            message:
              'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.',
          },
          403,
          { 'retry-after': '60', 'x-ratelimit-remaining': '4990' },
        );
      case 'refuse':
        return json({
          data: { markFileAsViewed: null },
          errors: [
            {
              type: 'UNPROCESSABLE',
              path: ['markFileAsViewed'],
              message: 'Filepath must be part of pull request',
            },
          ],
        });
      default:
        answer satisfies never;
        throw new Error(`An answer the test doesn't know: ${String(answer)}`);
    }
  }

  /** The recorded details, with the marks as they are now. */
  #withMarks(recorded: Response): Response {
    const marks = this.marks;
    const details = this.#details;
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        await details;
        const read: unknown = JSON.parse(await recorded.text());
        const nodes = dig(read, 'data', 'repository', 'pullRequest', 'files', 'nodes');
        for (const node of Array.isArray(nodes) ? nodes : []) {
          const mark = marks.get(String(field(node, 'path')));
          if (mark !== undefined && typeof node === 'object' && node !== null) {
            Reflect.set(node, 'viewerViewedState', mark);
          }
        }
        controller.enqueue(new TextEncoder().encode(JSON.stringify(read)));
        controller.close();
      },
    });
    const headers = new Headers(recorded.headers);
    headers.delete('content-length');
    return new Response(body, { status: recorded.status, headers });
  }
}

const test = base.extend<{
  fake: ViewedGithub;
  github: ReplayServer;
  remote: string;
  tokenFile: string;
}>({
  // Playwright reads a fixture's dependencies from its first parameter, which must be a pattern.
  // oxlint-disable-next-line no-empty-pattern
  fake: async ({}, use) => {
    await use(new ViewedGithub());
  },
  github: async ({ fake }, use) => {
    const server = await serveReplay(fake);
    await use(server);
    await server.close();
  },
  // oxlint-disable-next-line no-empty-pattern
  remote: async ({}, use) => {
    await use(writeAppRemote(test.info().outputPath('remote')));
  },
  // oxlint-disable-next-line no-empty-pattern
  tokenFile: async ({}, use) => {
    const file = test.info().outputPath('token');
    writeFileSync(file, `${TOKEN}\n`);
    await use(file);
  },
  launch: async ({ github, remote, tokenFile }, use) => {
    await use({
      args: [appFolder, ...KEYCHAIN],
      env: {
        LO_GITHUB: new URL(github.urls.api).origin,
        LO_TEST_TOKEN_FILE: tokenFile,
        LO_GIT_REMOTE: remote,
      },
    });
  },
});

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

/** Opens #80 and waits for its diff from the local copy, and for GitHub's marks in the tree. */
async function shown(page: Page): Promise<{ id: string; path: string }[]> {
  const id = await openE2e(page);
  await expect
    .poll(
      async () => {
        const reply = await page.evaluate(
          (tab) => window.lo.invoke('diff.versions', { id: tab }),
          id,
        );
        return reply.ok ? JSON.stringify(reply.value) : '';
      },
      { timeout: 30_000 },
    )
    .toContain('"from":"local"');
  await expect(page.locator('.lo-diffview')).toBeVisible({ timeout: 20_000 });
  await expect(ball(page, 'src/format.ts')).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => files(page)).toHaveLength(7);
  return files(page);
}

/** The diff's files, in the order it shows them. */
function files(page: Page): Promise<{ id: string; path: string }[]> {
  return page.evaluate(() => window.loDiff?.files ?? []);
}

/** The path of the file the diff's cursor is in. */
function cursorPath(page: Page): Promise<string | undefined> {
  return page.evaluate(() => {
    const at = window.loDiff?.probe.cursor()?.at;
    const id = at?.kind === 'line' ? at.at.file : at?.file;
    return window.loDiff?.files.find((file) => file.id === id)?.path;
  });
}

/** How far down the page file `id`'s header is drawn, on the new side, if it's drawn. */
function headerTop(page: Page, id: string): Promise<number | undefined> {
  return page.evaluate(
    (file) => window.loDiff?.probe.spotTop({ kind: 'header', file, side: 'new' }),
    id,
  );
}

/** Puts the diff's cursor on `path`'s header, from the first file's, with `]f`. */
async function cursorTo(page: Page, path: string): Promise<void> {
  const order = await files(page);
  const at = order.findIndex((file) => file.path === path);
  if (at < 0) throw new Error(`the diff has no ${path}`);
  await page.locator('.lo-diffview .cm-editor').nth(1).locator('.cm-content').focus();
  await page.keyboard.press('g');
  await page.keyboard.press('g');
  await expect.poll(() => cursorPath(page)).toBe(order[0]?.path);
  for (let step = 0; step < at; step++) {
    await page.keyboard.press(']');
    await page.keyboard.press('f');
  }
  await expect.poll(() => cursorPath(page)).toBe(path);
}

const tree = (page: Page) => page.locator('[role="tree"][data-lo-scope="tree"]');
/** A changed file's viewed ball in the tree. */
const ball = (page: Page, path: string) =>
  tree(page).locator(`[data-key="${path}"]`).locator('.ball[role="img"]');
/**
 * Whether `path`'s file shows closed, its lines in one block: in the new side's editor, its header
 * is followed by a note that says so.
 */
function closed(page: Page, path: string): Promise<boolean> {
  return page.evaluate((file) => {
    // The left column says what the row under a header does; the right draws its ground.
    const before = document.querySelector('.lo-diffview .cm-content[aria-label="Before"]');
    const header = [...(before?.querySelectorAll('.lo-diffhead') ?? [])].find(
      (each) => each instanceof HTMLElement && each.dataset.path === file,
    );
    // In the header's block, where the column has none of the file's lines; else after it, past
    // the spacers that keep the sides level. A Problem drawn with the header isn't it.
    const block = header?.closest('.cm-content > *');
    let next =
      block?.querySelector('.lo-filerow:not(.lo-fileproblem)') ?? block?.nextElementSibling;
    while (next?.classList.contains('lo-spacer')) next = next.nextElementSibling;
    return Boolean(
      next?.classList.contains('lo-filerow') && next.textContent?.includes('Expand file'),
    );
  }, path);
}

/** The `Problem` under a file's header that says why its viewed mark didn't take, by its name. */
const refusal = (page: Page, name: string) =>
  page
    .locator('.lo-diffview .lo-fileproblem')
    .filter({ hasText: `Couldn’t mark ${name} viewed` })
    .first();

/** A file's viewed ball in its header. */
const headerBall = (page: Page, path: string) =>
  page
    .locator(`.lo-diffview .cm-editor .lo-diffhead[data-path="${path}"]`)
    .locator('.lo-diffhead__ball')
    .first();

/** How far down the page the diff's scrolling box starts, how tall it is, and its scroll. */
function box(page: Page): Promise<{ top: number; height: number; scroll: number; end: number }> {
  return page.evaluate(() => {
    const view = document.querySelector('.lo-diffview');
    if (!view) throw new Error('no diff');
    return {
      top: view.getBoundingClientRect().top,
      height: view.clientHeight,
      scroll: view.scrollTop,
      end: view.scrollHeight - view.clientHeight,
    };
  });
}

/** Scrolls the diff so `path`'s header is `down` pixels below the top of the screen. */
async function headerAt(page: Page, path: string, down = 0): Promise<void> {
  const order = await files(page);
  const id = order.find((file) => file.path === path)?.id;
  if (id === undefined) throw new Error(`the diff has no ${path}`);
  await page.evaluate(
    ([file, offset]) =>
      window.loDiff?.scrollTo({ at: { kind: 'header', file, side: 'new' }, offset: -offset }),
    [id, down] as const,
  );
  const { top } = await box(page);
  await expect
    .poll(async () => Math.round((await headerTop(page, id)) ?? Number.NaN))
    .toBe(Math.round(top + down));
}

test('`e` marks the file viewed and closes it, and the next file’s header stays where it was; a write GitHub refuses takes back the mark alone; and it is refused while GitHub has asked Lo to hold off', async ({
  page,
  fake,
}) => {
  test.setTimeout(60_000);
  const order = await shown(page);

  await test.step('`e` marks the file viewed and closes it, and the next file’s header stays where it was', async () => {
    const format = order.find((file) => file.path === 'src/format.ts');
    if (!format) throw new Error('the diff has no src/format.ts');
    await cursorTo(page, 'src/text/wrap.ts');
    // src/format.ts's header a little way down the screen, src/text/wrap.ts's lines above it, and its
    // header, where the cursor is, scrolled away above: `e` acts on the file at the top.
    await headerAt(page, 'src/format.ts', 100);
    const before = (await headerTop(page, format.id)) ?? Number.NaN;

    await page.keyboard.press('e');
    // The mark shows at once, in the tree and the header, and GitHub gets it.
    await expect(ball(page, 'src/text/wrap.ts')).toHaveAttribute('aria-label', 'Viewed');
    await expect(headerBall(page, 'src/text/wrap.ts')).toHaveClass(/is-viewed/);
    await expect.poll(() => closed(page, 'src/text/wrap.ts')).toBe(true);
    await expect.poll(() => fake.writes).toEqual(['MarkFileAsViewed src/text/wrap.ts']);
    // The cursor is on src/format.ts's header, which hasn't moved: what was above it closed up.
    await expect.poll(() => cursorPath(page)).toBe('src/format.ts');
    await expect
      .poll(async () => Math.abs(((await headerTop(page, format.id)) ?? Number.NaN) - before))
      .toBeLessThan(2);
    await page.waitForTimeout(300);
    expect(Math.abs(((await headerTop(page, format.id)) ?? Number.NaN) - before)).toBeLessThan(2);

    // GitHub's details, read again after the write, say so too: the mark stays.
    await page.waitForTimeout(1500);
    await expect(ball(page, 'src/text/wrap.ts')).toHaveAttribute('aria-label', 'Viewed');
  });

  await test.step('a write GitHub refuses takes back the mark alone, not the closing, the cursor or the scroll', async () => {
    await cursorTo(page, 'src/format.ts');
    fake.next = 'refuse';

    await page.keyboard.press('e');
    const next = order[order.findIndex((file) => file.path === 'src/format.ts') + 1]?.path;
    await expect.poll(() => cursorPath(page)).toBe(next);
    const viewport = await page.evaluate(() => window.loDiff?.viewport());
    await expect
      .poll(() => fake.writes)
      .toEqual(['MarkFileAsViewed src/text/wrap.ts', 'MarkFileAsViewed src/format.ts']);
    await expect(ball(page, 'src/format.ts')).toHaveAttribute('aria-label', 'Not viewed');
    await expect(headerBall(page, 'src/format.ts')).not.toHaveClass(/is-viewed/);
    // Why shows under the file's header, with a way to try again, and no toast says it.
    const problem = refusal(page, 'format.ts');
    await expect(problem).toContainText('GitHub doesn’t list this file in this pull request.');
    await expect(problem.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'format.ts' })).toHaveCount(0);

    // The file stays closed, and the cursor and what's at the top of the screen stay put.
    await expect.poll(() => closed(page, 'src/format.ts')).toBe(true);
    expect(await cursorPath(page)).toBe(next);
    const after = await page.evaluate(() => window.loDiff?.viewport());
    expect(after?.at).toEqual(viewport?.at);
    expect(Math.abs((after?.offset ?? 0) - (viewport?.offset ?? 0))).toBeLessThan(2);
  });

  // Last: GitHub's pause lasts a minute, and nothing is sent in it.
  await test.step('`e` is refused while GitHub has asked Lo to hold off, and the mark goes back', async () => {
    // Every write so far: the first file's mark, the refused one, and the one the pause turns away.
    const WRITES = [
      'MarkFileAsViewed src/text/wrap.ts',
      'MarkFileAsViewed src/format.ts',
      'MarkFileAsViewed src/format.ts',
    ];
    await cursorTo(page, 'src/format.ts');
    fake.next = 'slowDown';

    await page.keyboard.press('e');
    await expect.poll(() => fake.writes).toEqual(WRITES);
    // GitHub turned it away: the mark goes back, and the file's header says why.
    await expect(ball(page, 'src/format.ts')).toHaveAttribute('aria-label', 'Not viewed');
    await expect(refusal(page, 'format.ts')).toContainText('GitHub’s rate limit was reached.');

    // Now nothing is sent until the pause ends, marking or clearing: `e` says why it can't.
    await cursorTo(page, 'src/format.ts');
    await page.keyboard.press('e');
    await expect(page.getByText(/GitHub’s rate limit resets at/).first()).toBeVisible();
    await expect(ball(page, 'src/format.ts')).toHaveAttribute('aria-label', 'Not viewed');
    await page.waitForTimeout(1000);
    expect(fake.writes).toEqual(WRITES);
  });
});

/**
 * Notes, every frame just before it's painted, where file `id`'s header is drawn, how far the diff
 * is scrolled and whether the cursor is in the file, until the function it returns is called, which
 * returns the frames. Each is read once the frame's callbacks have run and it's laid out, so a place
 * the view makes up for before the paint isn't noted, and one it shows for a single frame is.
 */
async function watchHeader(page: Page, id: string): Promise<() => Promise<HeaderFrame[]>> {
  await page.evaluate((file) => {
    const frames: HeaderFrame[] = [];
    window.loHeader = frames;
    // A box that changes size every frame: its observer hears of it once the frame is laid out,
    // after the view's own observers, as the last thing before the paint.
    const beat = document.body.appendChild(document.createElement('div'));
    const styles: [string, string][] = [
      ['position', 'fixed'],
      ['top', '0'],
      ['left', '0'],
      ['width', '1px'],
      ['height', '1px'],
      ['visibility', 'hidden'],
      ['pointer-events', 'none'],
    ];
    for (const [name, value] of styles) beat.style.setProperty(name, value);
    const observer = new ResizeObserver(() => {
      const view = document.querySelector('.lo-diffview');
      const at = window.loDiff?.probe.cursor()?.at;
      if (!view || window.loHeader !== frames) return;
      frames.push({
        y: window.loDiff?.probe.spotTop({ kind: 'header', file, side: 'new' }),
        scroll: view.scrollTop,
        end: view.scrollHeight - view.clientHeight,
        cursor: (at?.kind === 'line' ? at.at.file : at?.file) === file,
      });
    });
    observer.observe(beat);
    const tick = () => {
      if (window.loHeader !== frames) {
        observer.disconnect();
        beat.remove();
        return;
      }
      beat.style.setProperty('width', beat.style.width === '1px' ? '2px' : '1px');
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, id);
  return () =>
    page.evaluate(() => {
      const frames = window.loHeader ?? [];
      window.loHeader = undefined;
      return frames;
    });
}

/**
 * How tall `path`'s header is drawn on the new side, if it's drawn: the whole block the editor
 * draws for it, with the note a file of no lines has in it.
 */
function headerHeight(page: Page, path: string): Promise<number | undefined> {
  return page.evaluate((file) => {
    const after = document.querySelector('.lo-diffview .cm-content[aria-label="After"]');
    const header = [...(after?.querySelectorAll('.lo-diffhead') ?? [])].find(
      (each) => each instanceof HTMLElement && each.dataset.path === file,
    );
    return header?.closest('.cm-content > *')?.getBoundingClientRect().height;
  }, path);
}

/**
 * Presses `e` in `path`, and watches the next file's header, `following`'s, every frame for a
 * second. It stays where it was, if it was wholly on screen; one the foot of the screen cut off
 * comes up just far enough to show whole, or is whole already with the diff at its top, as the file
 * over it closed; any other comes to the top of the screen, or as near as the scroll goes. It's there
 * from the first frame the cursor is on it, or from before the key when it stays, and never leaves.
 */
async function viewAndWatch(
  page: Page,
  path: string,
  following: { id: string; path: string },
): Promise<void> {
  const before = await headerTop(page, following.id);
  const tall = await headerHeight(page, following.path);
  const bottom = before === undefined || tall === undefined ? undefined : before + tall;
  const { top, height } = await box(page);
  const foot = top + height;
  const drawn = before !== undefined && bottom !== undefined && before >= top && before < foot;
  const whole = drawn && bottom <= foot;
  const goal = !drawn ? top : whole ? before : foot - (bottom - before);
  const watched = await watchHeader(page, following.id);
  await page.keyboard.press('e');
  await expect(ball(page, path)).toHaveAttribute('aria-label', 'Viewed');
  await expect.poll(() => cursorPath(page)).toBe(following.path);
  await page.waitForTimeout(1000);
  const frames = await watched();
  const there = ({ y, scroll, end }: HeaderFrame) =>
    y !== undefined &&
    (Math.abs(y - goal) < 2 || (drawn ? scroll < 1 && y >= top && y < goal : end - scroll < 2));
  const moving = frames.findIndex((frame) => frame.cursor);
  expect(moving, JSON.stringify(frames)).toBeGreaterThanOrEqual(0);
  const watchedFrames = frames.slice(whole ? 0 : moving);
  expect(
    watchedFrames.findIndex((frame) => !there(frame)),
    `the header belongs at ${goal}: ${JSON.stringify(watchedFrames)}`,
  ).toBe(-1);
}

test('`e` goes on to the next file not viewed, its header staying put or coming up, and round the end', async ({
  page,
  fake,
}) => {
  test.setTimeout(90_000);
  const order = await shown(page);
  const at = order.findIndex((file) => file.path === 'src/format.ts');
  const rest = order.slice(at);
  await cursorTo(page, 'src/format.ts');
  await headerAt(page, 'src/format.ts');

  for (const [step, file] of rest.entries()) {
    const following = rest[step + 1] ?? order[0];
    await expect.poll(() => cursorPath(page)).toBe(file.path);
    if (!following) throw new Error('the diff has no files');
    await viewAndWatch(page, file.path, following);
  }
  // Round the end, to the first file, which isn't viewed.
  await expect.poll(() => cursorPath(page)).toBe(order[0]?.path);
  await expect
    .poll(() => fake.writes, { timeout: 20_000 })
    .toEqual(rest.map((file) => `MarkFileAsViewed ${file.path}`));

  // The rest too: once the last is viewed, a line under the diff says so, clear of the last header,
  // where the cursor stays.
  const all = page.getByRole('status').filter({ hasText: `All ${order.length} files viewed` });
  await expect(all).toHaveCount(0);
  for (const file of order.slice(0, at)) {
    await expect.poll(() => cursorPath(page)).toBe(file.path);
    await page.keyboard.press('e');
  }
  await expect(all).toHaveCount(1);
  const last = order[at - 1];
  if (!last) throw new Error('src/format.ts is the first file');
  expect(await cursorPath(page)).toBe(last.path);
  await expect
    .poll(async () => {
      const { top, height } = await box(page);
      const header = (await headerTop(page, last.id)) ?? Number.NaN;
      return top + height - header - ((await headerHeight(page, last.path)) ?? Number.NaN);
    })
    .toBeGreaterThan(-1);
  await expect
    .poll(() => fake.writes, { timeout: 20_000 })
    .toEqual([...rest, ...order.slice(0, at)].map((file) => `MarkFileAsViewed ${file.path}`));
});

// 12 px of the next header on screen, between a sliver and most of it: the arithmetic for the rest
// is `drawing.test.ts`'s.
test('`e` brings up the next file’s header, 12 px of it on screen, just far enough to show whole', async ({
  page,
}) => {
  const order = await shown(page);
  const parser = order.find((file) => file.path === 'src/parser.ts');
  if (!parser) throw new Error('the diff has no src/parser.ts');
  await cursorTo(page, 'src/legacy.ts');
  const { height } = await box(page);
  await headerAt(page, 'src/parser.ts', height - 12);
  await viewAndWatch(page, 'src/legacy.ts', parser);
});

/** The key of the tree's row the keyboard is on. */
function treeFocus(page: Page): Promise<string | null> {
  return tree(page).evaluate((element) => {
    const id = element.getAttribute('aria-activedescendant');
    return id === null ? null : (document.getElementById(id)?.getAttribute('data-key') ?? null);
  });
}

test('`e` in the tree marks the file viewed and goes on to the next changed file not viewed', async ({
  page,
  fake,
}) => {
  await shown(page);
  // In the tree's order, folders first: src/text/wrap.ts, then src/format.ts.
  await tree(page).locator('[data-key="src/text/wrap.ts"]').click();
  await expect(tree(page)).toBeFocused();
  await expect.poll(() => treeFocus(page)).toBe('src/text/wrap.ts');

  await page.keyboard.press('e');
  await expect(ball(page, 'src/text/wrap.ts')).toHaveAttribute('aria-label', 'Viewed');
  await expect.poll(() => treeFocus(page)).toBe('src/format.ts');
  await expect.poll(() => fake.writes).toEqual(['MarkFileAsViewed src/text/wrap.ts']);
  // The diff's header shows it too.
  await expect(headerBall(page, 'src/text/wrap.ts')).toHaveClass(/is-viewed/);

  // Again on a viewed file clears its mark, and the keyboard stays.
  await page.keyboard.press('k');
  await expect.poll(() => treeFocus(page)).toBe('src/text/wrap.ts');
  await page.keyboard.press('e');
  await expect(ball(page, 'src/text/wrap.ts')).toHaveAttribute('aria-label', 'Not viewed');
  expect(await treeFocus(page)).toBe('src/text/wrap.ts');
  await expect
    .poll(() => fake.writes)
    .toEqual(['MarkFileAsViewed src/text/wrap.ts', 'UnmarkFileAsViewed src/text/wrap.ts']);
});

test('clearing a viewed file’s mark opens it again, and the cursor stays', async ({
  page,
  fake,
}) => {
  test.setTimeout(60_000);
  fake.marks.set('src/format.ts', 'VIEWED');
  await shown(page);
  await expect(ball(page, 'src/format.ts')).toHaveAttribute('aria-label', 'Viewed');
  await expect(headerBall(page, 'src/format.ts')).toHaveClass(/is-viewed/);
  await cursorTo(page, 'src/format.ts');
  // A viewed file starts closed, unless GitHub said so once it was on screen: then the reader
  // closes it.
  if (!(await closed(page, 'src/format.ts'))) {
    await page.keyboard.press('z');
    await page.keyboard.press('a');
  }
  await expect.poll(() => closed(page, 'src/format.ts')).toBe(true);

  await page.keyboard.press('e');
  await expect(ball(page, 'src/format.ts')).toHaveAttribute('aria-label', 'Not viewed');
  await expect.poll(() => fake.writes).toEqual(['UnmarkFileAsViewed src/format.ts']);
  await expect.poll(() => closed(page, 'src/format.ts')).toBe(false);
  expect(await cursorPath(page)).toBe('src/format.ts');
});

/**
 * Waits until the ball in the header of `path`'s file has stayed where it is, and the diff hasn't
 * scrolled, for `frames` frames in a row. What arrives after the diff is drawn, as a banner does,
 * pushes it down, and the view scrolls to put back what's on screen: a ball that moves from under
 * the pointer leaves it resting on something else.
 */
async function atRest(page: Page, path: string, frames = 30): Promise<void> {
  await page.evaluate(
    ({ file, still }) =>
      new Promise<void>((resolve, reject) => {
        const view = document.querySelector('.lo-diffview');
        let scrolled = false;
        const onScroll = () => {
          scrolled = true;
        };
        view?.addEventListener('scroll', onScroll, { capture: true, passive: true });
        let last = '';
        let quiet = 0;
        let seen = 0;
        const frame = () => {
          // A header is two bands, one in each column: the ball is in the newer column's.
          const rect = [...document.querySelectorAll('.lo-diffview .cm-editor .lo-diffhead')]
            .filter((head) => head instanceof HTMLElement && head.dataset.path === file)
            .map((head) => head.querySelector('.lo-diffhead__ball'))
            .find(Boolean)
            ?.getBoundingClientRect();
          const now = rect ? JSON.stringify(rect) : '';
          quiet = now !== '' && now === last && !scrolled ? quiet + 1 : 0;
          last = now;
          scrolled = false;
          seen += 1;
          if (quiet < still && seen <= 1_200) {
            requestAnimationFrame(frame);
            return;
          }
          view?.removeEventListener('scroll', onScroll, true);
          if (quiet >= still) resolve();
          else reject(new Error(`the ball of ${file} never came to rest`));
        };
        requestAnimationFrame(frame);
      }),
    { file: path, still: frames },
  );
}

test('a click on a file’s viewed ball unmarks it, and another marks it', async ({ page, fake }) => {
  test.setTimeout(60_000);
  fake.marks.set('src/format.ts', 'VIEWED');
  await shown(page);
  const mark = headerBall(page, 'src/format.ts');
  await expect(mark).toHaveRole('checkbox');
  await expect(mark).toHaveAccessibleName('Viewed');
  await expect(mark).toHaveAttribute('aria-checked', 'true');
  // Its tooltip is what a click does. It comes once the pointer has rested on the ball for half a
  // second, so the diff must be at rest first. A scroll or a moving row that takes it away while
  // the pointer stays, it comes back once the pointer rests again.
  await atRest(page, 'src/format.ts');
  await mark.hover();
  await expect(page.getByRole('tooltip')).toContainText('Unmark viewed');
  await mark.click();
  await expect(mark).toHaveAttribute('aria-checked', 'false');
  await expect.poll(() => fake.writes).toEqual(['UnmarkFileAsViewed src/format.ts']);
  await mark.click();
  await expect(mark).toHaveAttribute('aria-checked', 'true');
  await expect
    .poll(() => fake.writes)
    .toEqual(['UnmarkFileAsViewed src/format.ts', 'MarkFileAsViewed src/format.ts']);
});

/**
 * Lo started again on the test's data folder, the first run's database holding that the reader
 * marked src/parser.ts viewed at the first push.
 */
async function relaunchViewedAtFirstPush(
  app: ElectronApplication,
  github: ReplayServer,
  remote: string,
  tokenFile: string,
): Promise<ElectronApplication> {
  await app.close();
  const database = new DatabaseSync(join(dataFolder(), 'lo.db'));
  try {
    database
      .prepare(
        'INSERT INTO revisions_viewed (login, pull, path, head, marked_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run('rozed-bot', 'rozed-dev/e2e#80', 'src/parser.ts', APP_PULL.firstHead, Date.now());
  } finally {
    database.close();
  }
  return electron.launch({
    args: [appFolder, ...KEYCHAIN],
    env: {
      ...appEnvironment(dataFolder()),
      LO_GITHUB: new URL(github.urls.api).origin,
      LO_TEST_TOKEN_FILE: tokenFile,
      LO_GIT_REMOTE: remote,
    },
    chromiumSandbox: true,
  });
}

/** What main has of a tab's diff: which files show from where, and src/parser.ts's versions. */
async function narrowing(page: Page, id: string): Promise<{ since: unknown; parser: unknown }> {
  const reply = await page.evaluate((tab) => window.lo.invoke('diff.versions', { id: tab }), id);
  const state = reply.ok ? reply.value : undefined;
  const list = field(state, 'files');
  return {
    since: field(state, 'since'),
    parser: (Array.isArray(list) ? list : []).find(
      (file) => dig(file, 'path', 'text') === 'src/parser.ts',
    ),
  };
}

test('a file that comes to show what changed since after the diff is drawn moves nothing on screen', async ({
  app,
  fake,
  github,
  remote,
  tokenFile,
}) => {
  test.setTimeout(90_000);
  fake.marks.set('src/parser.ts', 'DISMISSED');
  const again = await relaunchViewedAtFirstPush(app, github, remote, tokenFile);
  const release = fake.holdDetails();
  try {
    // GitHub's details, with the marks that say src/parser.ts changed since it was viewed, come
    // late: the local copy's diff of the whole pull request is drawn first.
    const page = await drawnWindow(again);
    const id = await openE2e(page);
    await expect
      .poll(
        async () => {
          const reply = await page.evaluate(
            (tab) => window.lo.invoke('diff.versions', { id: tab }),
            id,
          );
          return reply.ok ? field(reply.value, 'from') : undefined;
        },
        { timeout: 30_000 },
      )
      .toBe('local');
    await expect(page.locator('.lo-diffview')).toBeVisible();
    expect((await narrowing(page, id)).since).toBeNull();

    // src/parser.ts on screen, a little way down, and the file after it.
    const order = await files(page);
    const parser = order.find((file) => file.path === 'src/parser.ts');
    const after = order[order.findIndex((file) => file.path === 'src/parser.ts') + 1];
    if (!parser || !after)
      throw new Error(`no src/parser.ts, or nothing after it: ${JSON.stringify(order)}`);
    // As far down the diff as it goes, which is the end of it here.
    await page.evaluate(
      (file) => window.loDiff?.scrollTo({ at: { kind: 'header', file, side: 'new' }, offset: -60 }),
      parser.id,
    );
    // Once the scroll has been put back and let go.
    await page.waitForTimeout(1000);
    const draws = await page.evaluate(() => window.loDiff?.draws);
    const before = {
      parser: await headerTop(page, parser.id),
      after: await headerTop(page, after.id),
      onScreen: await page.evaluate(() => window.loDiff?.filesOnScreen()),
    };
    expect(before.onScreen).toContain(parser.id);
    expect((await narrowing(page, id)).since).toBeNull();

    // The marks come, and with them src/parser.ts shows from the first push: only the second
    // push's change to it, two lines added and one deleted since r1, not the rename the first made.
    release();
    await expect
      .poll(async () => JSON.stringify((await narrowing(page, id)).parser), { timeout: 30_000 })
      .toMatch(/"additions":2,"deletions":1.*"since":\{"label":"r1","why":"viewed"\}/);
    await page.waitForTimeout(1000);

    // Nothing on screen moved: src/parser.ts keeps the lines it had while the reader looks at it,
    // so the file after it stays where it was too, and the view wasn't drawn again.
    expect(Math.abs((await headerTop(page, parser.id))! - before.parser!)).toBeLessThan(2);
    expect(Math.abs((await headerTop(page, after.id))! - before.after!)).toBeLessThan(2);
    expect(await page.evaluate(() => window.loDiff?.filesOnScreen())).toEqual(before.onScreen);
    expect(await page.evaluate(() => window.loDiff?.draws)).toBe(draws);
    // Its ball says it changed since, in place. Its header says from where only once the lines under
    // it are those, which they are as the reader closes it or it's off screen.
    const header = page
      .locator('.lo-diffview .cm-editor .lo-diffhead--end[data-path="src/parser.ts"]')
      .first();
    await expect(header.locator('.lo-diffhead__ball')).toHaveClass(/is-stale/);
    await expect(header).not.toContainText('since r1');
    await cursorTo(page, 'src/parser.ts');
    await page.keyboard.press('z');
    await page.keyboard.press('a');
    await expect(header).toContainText('since r1');
  } finally {
    release();
    await again.close();
  }
});

test('a large file the reader loaded is loaded in the next push too, stays open as another’s mark changes, and closes as it’s marked viewed', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await shown(page);
  const id = await openE2e(page);
  const compare = (to: string) =>
    page.evaluate((input) => window.lo.invoke('revisions.compare', input), { id, from: null, to });
  const LARGE = 'data/numbers.txt';
  const button = page.locator('[data-lo-diff]').getByText('Show 5,001 lines');
  const first = page.locator('[data-lo-diff] .cm-line').filter({ hasText: /^00001 7919$/ });
  /** Goes to the large file, and says whether its lines show without being asked for. */
  const isOpen = async () => {
    await cursorTo(page, LARGE);
    await expect(first.or(button).first()).toBeVisible();
    return first.isVisible();
  };

  // The first push whole, so the second comes as a newer push does.
  expect(await compare(APP_PULL.firstHead)).toMatchObject({ ok: true });
  await expect.poll(() => cursorPath(page)).toBeDefined();
  await expect(page.getByRole('note', { name: 'Comparison' })).toHaveText(/^base → r1/);
  await expect(page.locator('[data-lo-diff][data-lo-held]')).toHaveCount(0);
  expect(await isOpen()).toBe(false);
  await page.keyboard.press('z');
  await page.keyboard.press('a');
  await expect(first).toBeVisible();

  await cursorTo(page, 'src/text/wrap.ts');
  expect(await compare(APP_PULL.head)).toMatchObject({ ok: true });
  await expect(page.getByRole('note', { name: 'Comparison' })).toHaveCount(0, { timeout: 20_000 });
  await expect(page.locator('[data-lo-diff][data-lo-held]')).toHaveCount(0);
  expect(await isOpen()).toBe(true);

  // At the diff's end, none of its lines are on screen.
  await page.keyboard.press('Shift+G');
  await atRest(page, 'src/legacy.ts');
  await headerBall(page, 'src/legacy.ts').click();
  await expect(ball(page, 'src/legacy.ts')).toHaveAttribute('aria-label', 'Viewed');
  await page.waitForTimeout(300);
  expect(await isOpen()).toBe(true);
  // Marked viewed itself, it closes as any does.
  await page.keyboard.press('e');
  await expect.poll(() => closed(page, LARGE)).toBe(true);
});
