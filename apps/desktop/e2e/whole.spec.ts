// The whole-file view in the app: Lo started on the replay server, as rozed-bot, opens
// rozed-dev/e2e#80, and shows a file whole in the middle of the tab, in place of the diff: from the
// diff with `gf`, at the cursor's line and in the version on its side; a file the pull request
// leaves alone, from the tree; and any file from the file finder's `⌥⏎`. `⌃o` goes back to where it
// was opened from, and `` ` `` steps between the diff and it. A push changes it in place, unless that
// waits for what the reader selected. Nothing it draws breaks the window's content security policy.

import { writeFileSync } from 'node:fs';

import { APP_PULL, writeAppRemote } from '@lo/testing/git';
import { serveReplay, type ReplayServer } from '@lo/testing/server';
import type { Target } from '@lo/ui/code';
import type { Page } from '@playwright/test';

import {
  appFolder,
  dataFolder,
  DIFF_FIRST,
  drawnWindow,
  expect,
  KEYCHAIN,
  sizeWindow,
  startLo,
  test as base,
} from './app.ts';

declare global {
  interface Window {
    /** The whole-file view on screen, which a build run from source gives the smoke test. */
    loWhole?:
      | {
          file(): { id: string; path: string; version: 'old' | 'new' } | undefined;
          content():
            | 'reading'
            | 'text'
            | 'failed'
            | 'large'
            | 'tooLarge'
            | 'binary'
            | 'refused'
            | 'waiting'
            | undefined;
          cursor(): Target | undefined;
        }
      | undefined;
  }
}

/** A stand-in token, never a real one: the cassette was recorded with the same. */
const TOKEN = 'gho_FAKE_E2E_ACCOUNT';

const held = process.platform === 'darwin' ? 'Meta' : 'Control';

const test = base.extend<{ github: ReplayServer; remote: string; tokenFile: string }>({
  // Playwright reads a fixture's dependencies from its first parameter, which must be a pattern.
  // oxlint-disable-next-line no-empty-pattern
  github: async ({}, use) => {
    const server = await serveReplay('app_e2e');
    // Closed once, by the test that takes GitHub away or after it.
    let closing: Promise<void> | undefined;
    const close = () => (closing ??= server.close());
    await use({ ...server, close });
    await close();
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

/** Opens #80, waits for its diff from the local copy and its tree, and returns the tab's id. */
async function drawn(page: Page): Promise<string> {
  await expect
    .poll(async () => JSON.stringify(await page.evaluate(() => window.lo.invoke('accounts.list'))))
    .toContain('rozed-bot');
  const reply = await page.evaluate(
    (number) =>
      window.lo.invoke('tab.open', { kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number }),
    APP_PULL.number,
  );
  if (!reply.ok || typeof reply.value !== 'string') throw new Error(JSON.stringify(reply));
  const id = reply.value;
  await expect
    .poll(
      async () => {
        const state = await page.evaluate(
          (tab) => window.lo.invoke('diff.versions', { id: tab }),
          id,
        );
        return state.ok ? state.value : state;
      },
      { timeout: 30_000 },
    )
    .toMatchObject({ at: APP_PULL.head, from: 'local' });
  await expect(page.locator('.lo-diffview')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('GitHub’s diff', { exact: true })).toHaveCount(0, {
    timeout: 20_000,
  });
  await expect(row(page, 'README.md')).toBeVisible({ timeout: 20_000 });
  return id;
}

const tree = (page: Page) => page.locator('[role="tree"][data-lo-scope="tree"]');
const row = (page: Page, key: string) => tree(page).locator(`[data-key="${key}"]`);
const whole = (page: Page) => page.locator('[data-lo-whole]');
const code = (page: Page) => whole(page).locator('.lo-fileview');

/** Where the diff's cursor is: on a line or a header, by the file's path. */
function diffCursor(page: Page) {
  return page.evaluate(() => {
    const reading = window.loDiff?.probe.cursor();
    if (!reading) return undefined;
    const id = reading.at.kind === 'line' ? reading.at.at.file : reading.at.file;
    return {
      path: window.loDiff?.files.find((file) => file.id === id)?.path,
      line: reading.at.kind === 'line' ? reading.at.at.line : 0,
      pane: reading.pane,
      /** How far down the window its line is drawn. */
      top: reading.top,
    };
  });
}

/** The line at the top of the diff's screen, 0 for a file's header, and how far above it it starts. */
function diffTop(page: Page) {
  return page.evaluate(() => {
    const top = window.loDiff?.viewport();
    if (!top) return undefined;
    return { line: top.at.kind === 'line' ? top.at.at.line : 0, offset: top.offset };
  });
}

/** The file the whole-file view has open, and the line its cursor is on. */
function wholeAt(page: Page) {
  return page.evaluate(() => {
    const file = window.loWhole?.file();
    const at = window.loWhole?.cursor();
    const line = at?.kind === 'line' && 'line' in at.at ? at.at.line : undefined;
    return file && { path: file.path, version: file.version, line };
  });
}

/** Presses keys one after another, as typed. */
async function press(page: Page, ...keys: string[]): Promise<void> {
  for (const key of keys) await page.keyboard.press(key);
}

/** Collects what the window's content security policy refuses, from the page's console. */
function refusals(page: Page): string[] {
  const refused: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy|Refused to/i.test(message.text())) refused.push(message.text());
  });
  return refused;
}

test('gf opens the file at the cursor whole, at its line and in its side’s version, and ⌃o goes back to the same place', async ({
  page,
}) => {
  const refused = refusals(page);
  const id = await drawn(page);
  // To src/parser.ts's change, on the head's side.
  await page.locator('.lo-diffview .cm-editor').nth(1).locator('.cm-content').focus();
  await press(page, 'g', 'g', ']', 'f', ']', 'f', ']', 'f', ']', 'f', ']', 'f', ']', 'c');
  await expect.poll(() => diffCursor(page)).toMatchObject({ path: 'src/parser.ts', pane: 'new' });
  const before = await diffCursor(page);
  expect(before?.line).toBeGreaterThan(1);

  // The whole file, at the same line, highlighted, in place of the diff.
  await press(page, 'g', 'f');
  await expect(code(page)).toBeVisible();
  await expect(code(page)).toContainText(
    '/** A line of input: its number, from 1, and its text. */',
  );
  await expect(page.locator('.lo-diffview')).toBeHidden();
  await expect
    .poll(() => wholeAt(page))
    .toEqual({ path: 'src/parser.ts', version: 'new', line: before?.line });
  await expect(whole(page)).toContainText('Changed');
  await expect(code(page).locator('[class*="lo-syn-"]').first()).toBeVisible();
  await expect(code(page).locator('.cm-content')).toBeFocused();
  // The tree marks it.
  await expect(row(page, 'src/parser.ts')).toHaveClass(/tree-current/);

  // ⌃o: the diff, with its cursor on the same line, where it was on the page, and focus.
  await press(page, 'Control+o');
  await expect(page.locator('.lo-diffview')).toBeVisible();
  await expect(code(page)).toBeHidden();
  await expect
    .poll(() => diffCursor(page))
    .toMatchObject({ path: before?.path, line: before?.line, pane: before?.pane });
  expect(Math.abs((await diffCursor(page))!.top - before!.top)).toBeLessThanOrEqual(1);
  await expect(page.locator('.lo-diffview .cm-editor').nth(1).locator('.cm-content')).toBeFocused();

  // ⌃i: the whole file again, where it was.
  await press(page, 'Control+i');
  await expect(code(page)).toBeVisible();
  await expect
    .poll(() => wholeAt(page))
    .toEqual({ path: 'src/parser.ts', version: 'new', line: before?.line });

  // Drawn afresh, as after showing another tab, the diff still comes back where it was.
  await page.evaluate(() => window.lo.invoke('tab.open', { kind: 'settings' }));
  await expect(page.locator('.lo-diffview')).toHaveCount(0);
  await page.evaluate((tab) => window.lo.invoke('tab.select', { id: tab }), id);
  await expect(code(page)).toBeVisible();
  await expect(page.locator('.lo-diffview')).toHaveCount(0);
  await press(page, 'Control+o');
  await expect(page.locator('.lo-diffview')).toBeVisible();
  await expect
    .poll(() => diffCursor(page))
    .toMatchObject({ path: before?.path, line: before?.line, pane: before?.pane });
  expect(Math.abs((await diffCursor(page))!.top - before!.top)).toBeLessThanOrEqual(1);

  // From the base's side, the base's version, by its old path.
  await press(page, 'Tab');
  await expect.poll(async () => (await diffCursor(page))?.pane).toBe('old');
  await press(page, 'g', 'f');
  await expect.poll(async () => (await wholeAt(page))?.path).toBe('src/parse.ts');
  await expect.poll(async () => (await wholeAt(page))?.version).toBe('old');
  await expect(whole(page)).toContainText('Before changes');
  await expect(code(page)).toContainText("input.split('\\n')");
  expect(refused).toEqual([]);
});

test('a push that changes what’s selected in the file waits, its bar, however narrow, saying for what and leading back to it, and then changes the file in place', async ({
  app,
  page,
}) => {
  const id = await drawn(page);
  const compare = (to: string) =>
    page.evaluate((input) => window.lo.invoke('revisions.compare', input), { id, from: null, to });
  // The first push whole, so the second comes as a newer push does.
  expect(await compare(APP_PULL.firstHead)).toMatchObject({ ok: true });
  await expect(page.getByRole('note', { name: 'Comparison' })).toHaveText(/^base → r1/);
  await expect(page.locator('[data-lo-diff][data-lo-held]')).toHaveCount(0);
  // On the line of src/parser.ts the first push changed first, which the second changes again.
  await page.locator('.lo-diffview .cm-editor').nth(1).locator('.cm-content').focus();
  await press(page, 'g', 'g', ']', 'f', ']', 'f', ']', 'f', ']', 'f', ']', 'f', ']', 'c');
  await expect.poll(() => diffCursor(page)).toMatchObject({ path: 'src/parser.ts', line: 7 });
  await press(page, 'g', 'f');
  await expect(code(page).locator('.cm-content')).toBeFocused();
  await expect(whole(page)).toContainText(APP_PULL.firstHead.slice(0, 7));
  await press(page, 'Shift+ArrowDown', 'Shift+ArrowDown');
  const picked = () => page.evaluate(() => getSelection()?.toString() ?? '');
  const before = await picked();
  expect(before).not.toBe('');
  // The narrowest it goes, the tree open beside the file.
  await sizeWindow(app, 720, 700);

  expect(await compare(APP_PULL.head)).toMatchObject({ ok: true });
  const says = whole(page).getByRole('status');
  await expect(says).toHaveText('r2 waits for your selection');
  expect(await says.evaluate((each) => each.scrollWidth - each.clientWidth)).toBe(0);
  await expect(whole(page).getByText('parser.ts', { exact: true })).toBeVisible();
  await tree(page).focus();
  await says.getByRole('button', { name: 'your selection' }).click();
  await expect(code(page).locator('.cm-content')).toBeFocused();
  expect(await picked()).toBe(before);

  // Nothing selected, the push comes, the file never gone meanwhile.
  await press(page, 'Escape');
  await expect(whole(page)).toContainText(APP_PULL.head.slice(0, 7));
  await expect(says).toHaveCount(0);
  await expect(code(page).locator('.cm-content')).toBeFocused();
});

test('after a restart, offline, its tab is back on it, and on the diff beside it, each at the line it was on', async ({
  app,
  page,
  github,
  launch,
  settings,
  motion,
  holdLimit,
}) => {
  test.setTimeout(90_000);
  await drawn(page);
  await page.locator('.lo-diffview .cm-editor').nth(1).locator('.cm-content').focus();
  await press(page, 'g', 'g', ']', 'f', ']', 'f', ']', 'f', ']', 'f', ']', 'f', ']', 'c');
  await expect.poll(() => diffCursor(page)).toMatchObject({ path: 'src/parser.ts', pane: 'new' });
  const { path, pane, line: inDiff } = (await diffCursor(page))!;
  const top = (await diffTop(page))!;
  await press(page, 'g', 'f');
  await expect(code(page).locator('.cm-content')).toBeFocused();
  const line = inDiff + 2;
  await press(page, 'j', 'j');
  const file = { path: 'src/parser.ts', version: 'new', line };
  await expect.poll(() => wholeAt(page)).toEqual(file);
  // Kept once the reader rests there.
  const kept = () => page.evaluate(async () => JSON.stringify(await window.lo.invoke('tab.list')));
  await expect.poll(kept).toContain(String.raw`\"cursor\":${line},`);
  await app.close();
  await github.close();

  const start = { launch, settings, motion, holdLimit, keymap: undefined, readEvery: undefined };
  const again = await startLo(start, dataFolder());
  try {
    const back = await drawnWindow(again);
    await expect(code(back)).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => wholeAt(back)).toEqual(file);
    await back.getByRole('tab', { name: 'Diff', exact: true }).click();
    await expect
      .poll(() => diffCursor(back), { timeout: 20_000 })
      .toMatchObject({ path, line: inDiff, pane });
    await expect.poll(async () => (await diffTop(back))?.line).toBe(top.line);
    expect(Math.abs((await diffTop(back))!.offset - top.offset)).toBeLessThanOrEqual(1);
  } finally {
    await again.close();
  }
});

test('a file the pull request leaves alone opens whole from the tree, and Back returns to the diff, or to the overview it was opened from', async ({
  page,
}) => {
  const refused = refusals(page);
  await drawn(page);
  await test.step('Back returns to the diff', async () => {
    await row(page, 'README.md').click();
    await expect(code(page)).toBeVisible();
    await expect(code(page)).toContainText('# App fixture');
    await expect(whole(page)).toContainText('Unchanged');
    await expect.poll(() => wholeAt(page)).toMatchObject({ path: 'README.md', version: 'new' });
    // The keyboard stays in the tree, which marks the file.
    await expect(tree(page)).toBeFocused();
    await expect(row(page, 'README.md')).toHaveClass(/tree-current/);

    // ⏎ on a changed file goes back to the diff, at its header.
    await row(page, 'src/legacy.ts').click();
    await expect(page.locator('.lo-diffview')).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const at = window.loDiff?.probe.cursor()?.at;
          const id = at?.kind === 'header' ? at.file : undefined;
          return window.loDiff?.files.find((file) => file.id === id)?.path;
        }),
      )
      .toBe('src/legacy.ts');

    // ⌃o from the tree goes back to the file left, and the bar's Back to the diff again.
    await press(page, 'Control+o');
    await expect(code(page)).toBeVisible();
    await expect(code(page)).toContainText('# App fixture');
    await whole(page).getByRole('button', { name: /^Back/ }).click();
    await expect(page.locator('.lo-diffview')).toBeVisible();
    // The tree follows the diff again.
    await expect(row(page, 'README.md')).not.toHaveClass(/tree-current/);
  });

  await test.step('opened while the overview shows, Back returns to it', async () => {
    // The overview, the view before the diff.
    await page.locator('main[data-lo-middle]').focus();
    await press(page, '~');
    const overview = page.locator('[data-lo-middle-view="overview.view"]');
    await expect(overview).toBeVisible();
    await row(page, 'README.md').click();
    await expect(code(page)).toContainText('# App fixture');
    const back = whole(page).getByRole('button', { name: /^Back/ });
    await expect(back).not.toHaveAttribute('aria-disabled', 'true');
    await back.click();
    await expect(overview).toBeVisible();
    await expect(code(page)).toBeHidden();
  });
  expect(refused).toEqual([]);
});

test('the finder’s ⌥⏎ opens any file whole, and ~ and ` step only through the views the header lists', async ({
  page,
}) => {
  const refused = refusals(page);
  await drawn(page);
  await page.locator('main[data-lo-middle]').focus();
  await page.keyboard.press(`${held}+p`);
  const finder = page.getByRole('dialog', { name: 'Go to file' });
  await expect(finder.getByRole('option').first()).toBeVisible();
  await page.keyboard.type('wrap');
  await expect(finder.getByRole('option').first()).toContainText('wrap.ts');
  await page.keyboard.press('Alt+Enter');
  await expect(finder).toBeHidden();
  await expect(code(page)).toContainText('export function wrap(text: string, width: number)');
  await expect(code(page).locator('.cm-content')).toBeFocused();

  // ~ and ` step through the views the header's switch lists: back from the file to the diff, and
  // past it to the overview, the first; then on to the diff again. The file isn't one of them: a
  // file opens in it.
  await press(page, '~');
  await expect(page.locator('.lo-diffview')).toBeVisible();
  await expect(code(page)).toBeHidden();
  await press(page, '~');
  await expect(page.locator('[data-lo-middle-view="overview.view"]')).toBeVisible();
  await expect(page.locator('.lo-diffview')).toBeHidden();
  await press(page, '`');
  await expect(page.locator('.lo-diffview')).toBeVisible();
  await expect(code(page)).toBeHidden();
  expect(refused).toEqual([]);
});
