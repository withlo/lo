// Merging a pull request: Lo, started on the replay server as rozed-bot, on generation 5 of
// `testing/fixtures/merge.sh`'s pull requests in rozed-dev/e2e, as `app_merge_write` recorded from
// the app with writes. `⌘⏎` in the merge panel opens the confirmation in its place, saying who
// merges, how, into what and which revision; a held `⌘⏎` confirms nothing, and a fresh one merges
// with the method shown and the squash commit's title as typed. Once GitHub merged it, the dialog
// says so, with "Done". A head that moved just before the press is merged by nobody: GitHub fails
// it, and the dialog says so and offers the newer revision (`app_merge_write_moved`). With GitHub's
// answer lost (`app_merge_write_lost`), Lo reads the pull request to tell, and never sends the merge
// again, nor does a Lo started again after it quit right after the press. Into `e4/queued`, `⌘⏎`
// adds it to the merge queue, and the header says where it is there (`app_merge_enqueue_listed`).

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MERGE_PULLS, writeMergeRemote } from '@lo/testing/git';
import { serveReplay, type ReplayServer } from '@lo/testing/server';
import type { Page } from '@playwright/test';

import {
  appFolder,
  dataFolder,
  DIFF_FIRST,
  expect,
  KEYCHAIN,
  sendAgain,
  startLo,
  test as base,
} from './app.ts';

/** The generation `app_merge_write` was recorded on. */
const { pulls } = MERGE_PULLS[5];

/** How long GitHub's recorded answers keep a merge pending, as Lo asks after 1 s, 2 s and 4 s. */
const MERGING = 20_000;

/**
 * `test`, with Lo signed in as rozed-bot on a replay server that answers from `cassette`,
 * `app_merge_write_polled` unless a test says: `app_merge_write` with GitHub's answer to a poll after
 * each merge, which Lo here may make sooner than the recording did. It fetches from the
 * generation's repository, built on this machine, with `moved`'s newer push.
 */
const test = base.extend<{ cassette: string; github: ReplayServer; remote: string }>({
  cassette: ['app_merge_write_polled', { option: true }],
  github: async ({ cassette }, use) => {
    const server = await serveReplay(cassette);
    await use(server);
    await server.close();
  },
  // oxlint-disable-next-line no-empty-pattern
  remote: async ({}, use) => {
    // `merge.sh` builds nothing inside a work tree, so not in the test's output folder.
    const folder = mkdtempSync(join(tmpdir(), 'lo-merging-'));
    await use(writeMergeRemote(join(folder, 'remote'), 5, { pushed: true }));
    rmSync(folder, { recursive: true, force: true });
  },
  launch: async ({ github, remote }, use) => {
    const tokenFile = base.info().outputPath('token');
    writeFileSync(tokenFile, 'gho_FAKE_E2E_ACCOUNT\n');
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

// Their pull requests have no overview, and the cassette doesn’t answer for their timelines.
test.use({ settings: DIFF_FIRST });

/** Opens pull request `number`'s tab once rozed-bot's account is added, and its merge panel: its id. */
async function panelOf(page: Page, number: number, ready = 'Ready to merge'): Promise<string> {
  await expect
    .poll(async () => JSON.stringify(await page.evaluate(() => window.lo.invoke('accounts.list'))))
    .toContain('rozed-bot');
  const reply = await page.evaluate(
    (pr) =>
      window.lo.invoke('tab.open', { kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: pr }),
    number,
  );
  if (!reply.ok || typeof reply.value !== 'string') throw new Error(JSON.stringify(reply));
  await expect(status(page)).toContainText(ready);
  await page.keyboard.press('m');
  await expect(panel(page)).toBeVisible();
  return reply.value;
}

/** The header's merge status, while it opens the panel. */
const status = (page: Page) =>
  page.locator('header.pr-header:visible').locator('button[aria-haspopup="dialog"]');

/** The merge panel, once open. */
const panel = (page: Page) => page.locator('[data-lo-scope="merge"]');

/** The merge's dialog. */
const dialog = (page: Page) => page.getByTestId('merge-confirm');

/**
 * Waits for the merge's dialog to ask under `title`: the title is there while Lo still checks, so
 * this waits for its main button to stop being busy too.
 */
async function asks(page: Page, title: string, options: { timeout?: number } = {}): Promise<void> {
  await expect(dialog(page).getByRole('heading', { name: title, exact: true })).toBeVisible(
    options,
  );
  await expect(dialog(page).locator('button[aria-busy="true"]')).toHaveCount(0);
}

/** The note Lo says at the bottom of the window. */
const said = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

/**
 * Waits for the dialog to say it's done, `line`, beside "Done", which closes it; no toast says it
 * while the dialog does.
 */
async function done(page: Page, line: string): Promise<void> {
  await expect(dialog(page).getByRole('status').filter({ hasText: line })).toBeVisible({
    timeout: MERGING,
  });
  await expect(said(page, line)).toHaveCount(1);
  await expect(dialog(page).getByRole('button', { name: /^Done/ })).toBeVisible();
  await sendAgain(page);
  await expect(dialog(page)).toBeHidden();
}

/** Whether `request` reads what decides a merge: the merge facts' query. */
function readsFacts({ body }: { body: Uint8Array }): boolean {
  return new TextDecoder().decode(body).includes('query MergeSnapshot');
}

/** How many times Lo asked `github` to merge pull request `number`. */
function mergesOf(github: ReplayServer, number: number): number {
  return github.replay.seen.filter(
    ({ method, url }) => method === 'PUT' && url.endsWith(`/pulls/${number}/merge-async`),
  ).length;
}

/** Steps the panel's method round to `method`, whichever it opened on. */
async function roundTo(page: Page, method: string): Promise<void> {
  const chosen = panel(page).locator('[role="radio"][aria-checked="true"]');
  await expect(chosen).toBeVisible();
  for (let step = 0; step < 3 && (await chosen.textContent()) !== method; step++) {
    await page.keyboard.press('Tab');
  }
  await expect(chosen).toHaveText(method);
}

/** The dialog's facts, as label and value. */
async function facts(page: Page): Promise<Record<string, string>> {
  return dialog(page).evaluate((box) =>
    Object.fromEntries(
      [...box.querySelectorAll('dt')].map((label) => [
        label.textContent ?? '',
        label.nextElementSibling?.textContent ?? '',
      ]),
    ),
  );
}

test('`⌘⏎` confirms a squash with the title typed, never on a held key, and the dialog says it merged', async ({
  page,
}) => {
  const { number } = pulls.squash;
  await panelOf(page, number);
  await roundTo(page, 'Squash');
  await page.keyboard.press('e');
  await page.keyboard.type('Squash two commits, from Lo');
  await page.keyboard.press('Escape');

  // Held down, `⌘⏎` opens the confirmation, and its repeats confirm nothing.
  await page.keyboard.down('ControlOrMeta');
  await page.keyboard.down('Enter');
  await asks(page, `Merge #${number}`);
  await expect(panel(page)).toBeHidden();
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await page.keyboard.up('ControlOrMeta');
  expect(await facts(page)).toMatchObject({
    As: expect.stringContaining('rozed-bot'),
    Method: 'Squash',
    Into: 'merge/5/base',
    Commit: 'Squash two commits, from Lo',
  });
  await expect(dialog(page).getByRole('button', { name: `Merge #${number}` })).toBeVisible();

  await sendAgain(page);
  await done(page, `Merged #${number}`);
});

// The method the panel shows goes with the merge: a rebase, which a round of the methods reaches
// past a merge commit. That the merge asks GitHub for the method chosen, whichever it is, is
// merging.test's.
test('a rebase goes with the method the panel shows', async ({ page }) => {
  const { number } = pulls.rebase;
  await panelOf(page, number);
  await roundTo(page, 'Rebase');
  await page.keyboard.press('ControlOrMeta+Enter');
  await asks(page, `Merge #${number}`);
  expect(await facts(page)).toMatchObject({ Method: 'Rebase', Into: 'merge/5/base' });
  // The button names the pull request whatever the method.
  await expect(dialog(page).getByRole('button', { name: `Merge #${number}` })).toBeVisible();
  await sendAgain(page);
  await done(page, `Merged #${number}`);
});

test.describe('with its head moved just before the press', () => {
  // Lo reads the push at its first poll after the merge, not after the polls the recording waited.
  test.use({ cassette: 'app_merge_write_moved' });

  test('GitHub fails the merge, and the dialog says so and offers the newer revision', async ({
    page,
  }) => {
    const { number } = pulls.moved;
    await panelOf(page, number);
    await page.keyboard.press('ControlOrMeta+Enter');
    await asks(page, `Merge #${number}`);
    await sendAgain(page);
    const alert = dialog(page).getByRole('alert');
    await expect(alert).toContainText(`Couldn’t merge #${number}`);
    await expect(dialog(page).getByRole('button', { name: /^Show r2/ })).toBeVisible();
    // Nothing was sent that went, so it can be closed, not cancelled.
    await expect(dialog(page).getByRole('button', { name: /^Close/ })).toBeVisible();

    // Seen in the dialog, it leaves no banner.
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(page.getByText(`Couldn’t merge #${number}`)).toHaveCount(0);
  });
});

test.describe('with GitHub’s answer to the merge lost', () => {
  test.use({ cassette: 'app_merge_write_lost' });

  test('Lo reads the pull request to tell, and never sends the merge again', async ({
    page,
    github,
  }) => {
    const { number } = pulls.moved;
    await panelOf(page, number);
    await page.keyboard.press('ControlOrMeta+Enter');
    await asks(page, `Merge #${number}`);
    await sendAgain(page);
    const alert = dialog(page).getByRole('alert');
    await expect(alert).toContainText('Merge not confirmed');
    await expect(alert).toContainText(`#${number} is still open.`);

    // Checking again is a read: once GitHub has answered it, nothing more was sent.
    const reads = () => github.replay.seen.filter(readsFacts).length;
    const before = reads();
    await dialog(page)
      .getByRole('button', { name: /^Check again/ })
      .click();
    await expect.poll(reads).toBeGreaterThan(before);
    await expect(alert).toContainText(`#${number} is still open.`);
    expect(mergesOf(github, number)).toBe(1);
  });

  test('Lo quit right after the press, its tab closed, still sends it, once, and says at its next start that it can’t tell', async ({
    app,
    page,
    github,
    launch,
    settings,
    motion,
    holdLimit,
  }) => {
    const { number } = pulls.moved;
    const id = await panelOf(page, number);
    await page.keyboard.press('ControlOrMeta+Enter');
    await asks(page, `Merge #${number}`);
    await sendAgain(page);
    await page.evaluate((tab) => window.lo.invoke('tab.close', { id: tab }), id);
    await app.close();
    expect(mergesOf(github, number)).toBe(1);

    const start = { launch, settings, motion, holdLimit, keymap: undefined, readEvery: undefined };
    const again = await startLo(start, dataFolder());
    try {
      const note = said(await again.firstWindow(), 'Merge not confirmed');
      await expect(note).toContainText(`#${number} is still open.`);
      await expect(note.getByRole('button', { name: `Open #${number}` })).toBeVisible();
      expect(mergesOf(github, number)).toBe(1);
    } finally {
      await again.close();
    }
  });
});

test.describe('into a branch with a merge queue', () => {
  test.use({ cassette: 'app_merge_enqueue_listed' });

  test('`⌘⏎` twice adds it to the queue, whose settings choose the method', async ({ page }) => {
    const { number } = pulls.queuedSlow1;
    await panelOf(page, number, 'Ready for merge queue');
    await expect(panel(page)).toContainText('0 ahead');
    await page.keyboard.press('ControlOrMeta+Enter');
    await asks(page, `Add #${number} to merge queue`);
    await expect(dialog(page)).toContainText('set by the merge queue');
    expect(await facts(page)).toMatchObject({ Into: 'e4/queued' });
    await sendAgain(page);
    await done(page, `Added #${number} to merge queue`);
    // Where it is, as the queue read once it's there says, with GitHub's estimate.
    await expect(status(page)).toContainText('Queued, 1st', { timeout: MERGING });
    await expect(status(page)).toContainText(/about \d+ min/);
  });
});
