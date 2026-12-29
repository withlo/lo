// Opening pull requests in the app, on the replay server: the open box (`⌘L`) with what it lists,
// what it opens and as whom, a public pull request read only without signing in, links from other
// apps (`lo://`, a second launch's arguments, the arguments Lo starts with), the Recent list and its
// keys, a closed tab opened again, and the `lo` command, installed and run.

import { execFile } from 'node:child_process';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { writeAppRemote } from '@lo/testing/git';
import { serveReplay, type ReplayServer } from '@lo/testing/server';
import type { ElectronApplication, Page } from '@playwright/test';

import {
  appFolder,
  browsed,
  dataFolder,
  DIFF_FIRST,
  expect,
  KEYCHAIN,
  test as base,
} from './app.ts';

/** A stand-in token, never a real one: the cassette was recorded with the same. */
const TOKEN = 'gho_FAKE_E2E_ACCOUNT';
const TITLE = "App: the pull request Lo's end-to-end tests open";
const E2E = 'https://github.com/rozed-dev/e2e/pull/80';

const mac = process.platform === 'darwin';
const cmd = (key: string) => `${mac ? 'Meta' : 'Control'}+${key}`;

const test = base.extend<{
  github: ReplayServer;
  remote: string;
  /** Whether Lo starts signed in as rozed-bot. */
  signedIn: boolean;
  /** Arguments Lo starts with, after its own. */
  links: string[];
}>({
  signedIn: [true, { option: true }],
  links: [[], { option: true }],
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
  launch: async ({ github, remote, signedIn, links }, use) => {
    const tokenFile = test.info().outputPath('token');
    writeFileSync(tokenFile, `${TOKEN}\n`);
    await use({
      args: [appFolder, ...KEYCHAIN, ...links],
      env: {
        LO_GITHUB: new URL(github.urls.api).origin,
        LO_GIT_REMOTE: remote,
        LO_COMMAND_FOLDER: test.info().outputPath('bin'),
        ...(signedIn ? { LO_TEST_TOKEN_FILE: tokenFile } : {}),
      },
    });
  },
});

// Some of their pull requests have no overview, and the cassette doesn’t answer for timelines.
test.use({ settings: DIFF_FIRST });

/** Waits for the account from the token file. */
async function accountIn(page: Page): Promise<void> {
  await expect
    .poll(async () => JSON.stringify(await page.evaluate(() => window.lo.invoke('accounts.list'))))
    .toContain('rozed-bot');
}

const box = (page: Page) => page.getByRole('dialog', { name: 'Open pull request' });
const input = (page: Page) => box(page).getByRole('combobox', { name: 'Open pull request' });
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const header = (page: Page) => page.locator('header').first();
const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

/** Opens the box with `⌘L` and types `text` into it. */
async function type(page: Page, text: string): Promise<void> {
  await page.keyboard.press(cmd('L'));
  await expect(box(page)).toBeVisible();
  await input(page).fill(text);
}

test('says what a link it doesn’t open is, and sends a web link to the browser; and ⌘L opens a pull request by its link or its number, as the account that can see it', async ({
  page,
}) => {
  await accountIn(page);

  await test.step('says what a link it doesn’t open is, and sends a web link to the browser', async () => {
    await type(page, 'https://github.com/rozed-dev/e2e/issues/12');
    await expect(box(page)).toContainText('This link is to an issue');
    await expect(box(page)).toContainText('Open on GitHub');
    await page.keyboard.press('Enter');
    await expect(box(page)).toBeHidden();
    await expect.poll(browsed).toEqual(['https://github.com/rozed-dev/e2e/issues/12']);

    await type(page, 'lo://github.com/rozed-dev/e2e/issues/12');
    await expect(box(page)).toContainText('Not a pull request link');
    await page.keyboard.press('Enter');
    await expect(box(page)).toBeVisible();

    // With nothing typed and nothing opened lately, the box is as tall as its field.
    await input(page).fill('');
    const field = await input(page).evaluate((element) => element.clientHeight);
    await expect.poll(() => box(page).evaluate((element) => element.clientHeight)).toBe(field);

    await input(page).fill('https://github.com/rozed-dev/gone/pull/1');
    // Its row stays, with why it can't be opened under it.
    const listed = box(page).getByRole('option');
    await expect(listed.first()).toContainText('gone #1');
    await expect(box(page)).toContainText('Can’t open rozed-dev/gone#1');
    await expect(box(page)).toContainText('It doesn’t exist, or none of your accounts can see it.');
    // What helps has rows of its own, and `⏎` on the pull request's does none of it.
    await expect(listed).toHaveCount(3);
    await expect(listed.nth(1)).toHaveText('Add account…');
    await expect(listed.nth(2)).toHaveText('Open on GitHub');
    await page.keyboard.press('Enter');
    await expect(box(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(box(page)).toBeHidden();
    expect(browsed()).toHaveLength(1);
  });

  await test.step('⌘L opens a pull request by its link or its number, as the account that can see it', async () => {
    await type(page, `${E2E}/files#diff-1`);
    const row = box(page).getByRole('option');
    await expect(row).toContainText('e2e #80');
    await expect(row).toContainText(TITLE);
    // `⏎` names the pull request it opens.
    await expect(box(page)).toContainText('Open #80');
    await page.keyboard.press('Enter');

    await expect(box(page)).toBeHidden();
    await expect(heading(page)).toHaveText(TITLE);
    await expect(header(page).getByRole('button', { name: 'as rozed-bot' })).toBeVisible();
    // `⌘T` opens it too on macOS. A number is a pull request of the repository on screen, and one
    // that's open already shows its tab.
    await page.keyboard.press(mac ? 'Meta+T' : 'Control+L');
    await input(page).fill('80');
    await expect(row.first()).toContainText('e2e #80');
    await expect(row.first()).toContainText(TITLE);
    await page.keyboard.press('Enter');
    await expect(box(page)).toBeHidden();
    await expect(page.getByRole('tablist', { name: 'Tabs' }).getByRole('tab')).toHaveCount(1);
  });
});

test.describe('without an account', () => {
  test.use({ signedIn: false });

  test('opens a public pull request read only, unpolled and not in Recent', async ({ page }) => {
    await expect(page.getByText('No pull requests yet')).toBeVisible();
    await type(page, E2E);
    await expect(box(page).getByRole('option')).toContainText('Read only');
    await page.keyboard.press('Enter');

    await expect(heading(page)).toHaveText(TITLE);
    await expect(header(page).getByRole('button', { name: 'Not signed in' })).toBeVisible();
    await expect(header(page)).toContainText('Read only');
    await expect(
      header(page).getByRole('button', { name: 'Sign in to compare revisions' }),
    ).toBeVisible();

    // Closed, it isn't among the pull requests opened lately.
    // Once the box has closed: keys under it are its own until then.
    await expect(box(page)).toBeHidden();
    await page.keyboard.press(cmd('W'));
    await expect(page.getByText('No pull requests yet')).toBeVisible();
    expect(await page.evaluate(() => window.lo.invoke('open.recent'))).toEqual({
      ok: true,
      value: [],
    });
  });
});

/** Hands Lo a link the way the system does, as if another app opened it. */
async function openUrl(app: ElectronApplication, url: string): Promise<void> {
  await app.evaluate(({ app: electron }, link) => {
    electron.emit('open-url', { preventDefault: () => undefined }, link);
  }, url);
}

/** Runs `program` with `args`, and resolves once it exits. */
function run(program: string, args: readonly string[]): Promise<number> {
  return new Promise((resolve) => {
    execFile(program, args, { timeout: 30_000 }, (error) => {
      resolve(error ? Number(error.code ?? 1) : 0);
    });
  });
}

test('opens lo:// links and a second launch’s links as a typed link, and says why it can’t; and installs the lo command, which hands a link to the Lo running', async ({
  app,
  page,
}) => {
  await accountIn(page);

  await test.step('opens lo:// links and a second launch’s links as a typed link, and says why it can’t', async () => {
    await openUrl(app, 'lo://github.com/rozed-dev/e2e/pull/80');
    await expect(heading(page)).toHaveText(TITLE);

    await openUrl(app, 'lo://github.com/rozed-dev/e2e/issues/12');
    await expect(toast(page, 'Not a pull request link')).toContainText(
      'A pull request link looks like lo://github.com/owner/repo/pull/123.',
    );
    expect(browsed()).toEqual([]);

    // A second launch's switches are never taken, nor anything but links.
    await app.evaluate(({ app: electron }) => {
      electron.emit(
        'second-instance',
        {},
        [
          '/Applications/Lo.app/Contents/MacOS/Lo',
          '--inspect=9229',
          'https://github.com/rozed-dev/e2e/pull/9999',
        ],
        '/',
      );
    });
    await expect(page.getByRole('tablist', { name: 'Tabs' }).getByRole('tab')).toHaveCount(2);
    await expect(page.getByRole('alert').filter({ hasText: 'Can’t open #9999' })).toBeVisible();
  });

  await test.step('installs the lo command, which hands a link to the Lo running', async () => {
    const reply = await page.evaluate(() => window.lo.invoke('open.installCommand'));
    const lo = join(test.info().outputPath('bin'), 'lo');
    expect(reply).toEqual({ ok: true, value: { kind: 'installed', path: lo, onPath: false } });
    expect(statSync(lo).mode & 0o111).not.toBe(0);
    expect(readFileSync(lo, 'utf8')).toContain(`LO_USER_DATA_DIR=${dataFolder()}`);

    // An option never reaches Lo.
    expect(await run(lo, ['--remote-debugging-port=9222'])).toBe(2);
    expect(await run(lo, [E2E])).toBe(0);
    await expect(heading(page)).toHaveText(TITLE);
  });
});

test.describe('started with a link', () => {
  test.use({ links: [E2E, '--not-a-link-just-a-switch', 'file:///etc/passwd'] });

  test('opens the pull request it was started with', async ({ page }) => {
    await expect(heading(page)).toHaveText(TITLE);
    await expect(page.getByRole('tablist', { name: 'Tabs' }).getByRole('tab')).toHaveCount(1);
  });
});

test('lists the pull requests opened lately, filters them and opens one by its keys', async ({
  page,
  github,
}) => {
  await accountIn(page);
  await expect(page.getByText('No pull requests yet')).toBeVisible();
  await type(page, E2E);
  await expect(box(page).getByRole('option')).toContainText(TITLE);
  await page.keyboard.press('Enter');
  await expect(heading(page)).toHaveText(TITLE);
  // Its poller has read it, which keeps it among the recent ones, with its title.
  await expect
    .poll(async () => JSON.stringify(await page.evaluate(() => window.lo.invoke('open.recent'))))
    .toContain(TITLE);
  // Opened again, its poller would read the repository's list again, which the cassette doesn't
  // hold, so GitHub goes away first, which checks everything asked of it so far: the row opens
  // with its account, from what Lo saved.
  await github.close();
  // Once the box has closed: keys under it are its own until then.
  await expect(box(page)).toBeHidden();
  await page.keyboard.press(cmd('W'));

  const list = page.getByRole('listbox', { name: 'Recent pull requests' });
  await expect(list.getByRole('option')).toHaveCount(1);
  await expect(list.getByRole('option')).toContainText('#80rozed-dev/e2e');
  await expect(list.getByRole('option')).toContainText(TITLE);
  await expect(list.getByRole('option').getByRole('img', { name: 'Open' })).toBeVisible();
  await expect(list).toBeFocused();

  await page.keyboard.press('/');
  const filter = page.getByRole('searchbox', { name: 'Filter pull requests' });
  await expect(filter).toBeFocused();
  await page.keyboard.type('nothing like it');
  await expect(list.getByText('No matches', { exact: true })).toBeVisible();
  await list.getByRole('button', { name: 'Clear filter' }).click();
  await expect(filter).toHaveValue('');
  await expect(filter).toBeFocused();
  await expect(list.getByRole('option')).toHaveCount(1);
  // The field keeps ⌘⌫, Ctrl+Backspace on Linux, for its own editing, back from the caret, and
  // says nothing on an empty field: Clear filter's key is the list's.
  await filter.fill('nothing like it');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press(cmd('Backspace'));
  await expect(filter).not.toHaveValue('');
  await expect(filter).toHaveValue(/it$/);
  await filter.fill('');
  await page.keyboard.press(cmd('Backspace'));
  await filter.fill('e2e 80');
  await expect(list.getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(list).toBeFocused();
  await page.keyboard.press(cmd('Backspace'));
  await expect(filter).toHaveValue('');
  await expect(filter).toBeFocused();
  await expect(toast(page, 'The filter is empty')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(list).toBeFocused();
  await page.keyboard.press('j');
  await page.keyboard.press('Enter');
  await expect(heading(page)).toHaveText(TITLE);
  await expect(header(page).getByRole('button', { name: 'as rozed-bot' })).toBeVisible();

  // Closed, `⌘⇧T` opens it again.
  await page.keyboard.press(cmd('W'));
  await expect(list).toBeVisible();
  await page.keyboard.press(cmd('Shift+T'));
  await expect(heading(page)).toHaveText(TITLE);

  // The open box finds it by the words of its title, though GitHub can't be asked for others, which
  // the box says under it.
  await page.keyboard.press(cmd('W'));
  await expect(list).toBeVisible();
  await type(page, 'tests END-to-end');
  await expect(box(page)).toContainText('Couldn’t search GitHub');
  const found = box(page).getByRole('option');
  await expect(found.first()).toContainText('e2e #80');
  await expect(found.last()).toHaveText('Search GitHub for “tests END-to-end”');
  await page.keyboard.press('Enter');
  await expect(heading(page)).toHaveText(TITLE);
});

/**
 * Has main find `text` on the clipboard from now on. The clipboard is the system's, which the tests
 * running beside this one use too, and on a Mac someone works on it's theirs.
 */
async function copied(app: ElectronApplication, text: string): Promise<void> {
  await app.evaluate(({ clipboard }, found) => {
    clipboard.readText = async () => found;
  }, text);
}

test('the box lists the pull request the clipboard links to, and never takes anything else on it', async ({
  app,
  page,
}) => {
  await accountIn(page);
  await copied(app, 'a secret, not a link');
  await page.keyboard.press(cmd('L'));
  await expect(box(page)).toBeVisible();
  // The box asks main for a pull request's link, and main says there's none.
  expect(await page.evaluate(() => window.lo.invoke('open.clipboard'))).toEqual({
    ok: true,
    value: null,
  });
  await expect(input(page)).toHaveValue('');
  await expect(box(page).getByRole('option')).toHaveCount(0);
  await page.keyboard.press('Escape');
  // Once the box has closed: keys under it are its own until then.
  await expect(box(page)).toBeHidden();

  await copied(app, `${E2E}/files?token=abc#x`);
  await page.keyboard.press(cmd('L'));
  const row = box(page).getByRole('option');
  // Its name alone: GitHub isn't asked about it before it opens.
  await expect(row).toHaveText('e2e #80From clipboard');
  await expect(input(page)).toHaveValue('');
  await page.keyboard.press('Escape');

  // `⌘V` in Recent opens it.
  await expect(page.getByRole('listbox', { name: 'Recent pull requests' })).toBeFocused();
  await page.keyboard.press(cmd('V'));
  await expect(heading(page)).toHaveText(TITLE);
});
