// Merging a pull request: Lo, started on the replay server as rozed-bot, on generation 5 of
// `testing/fixtures/merge.sh`'s pull requests in rozed-dev/e2e, as `app_merge_write` recorded from
// the app with writes. The merge panel says who merges, how, into what and which revision, and `⌘⏎`
// in it merges, once however long it's held, with the method shown and the squash commit's title as
// typed; so does a second click where the first opened it, and a double click never. The panel closes,
// and the header says "Merging…", then "Merged". A head that moved just before the press is merged by
// nobody: GitHub fails it, the header says so, and the panel offers the newer revision
// (`app_merge_write_moved`). With the window's page crashed on the way, the page that loads in its
// place says so, and nothing is left for the next start to say.
// With GitHub's answer lost (`app_merge_write_lost`), Lo reads the pull request to tell, and never
// sends the merge again, nor does a Lo started again after it quit right after the press. Into
// `e4/queued`, `⌘⏎` adds it to the merge queue, and the header says where it is there
// (`app_merge_enqueue_listed`).

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { MERGE_PULLS, writeMergeRemote } from '@lo/testing/git';
import { serveReplay, type ReplayServer } from '@lo/testing/server';
import type { Page } from '@playwright/test';

import {
  appFolder,
  crash,
  dataFolder,
  DIFF_FIRST,
  expect,
  inWindow,
  KEYCHAIN,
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

/** The header of the tab on screen, which says how its merge goes. */
const header = (page: Page) => page.locator('header.pr-header:visible');

/** The header's merge status, while it opens the panel. */
const status = (page: Page) => header(page).locator('button[aria-haspopup="dialog"]');

/** The merge panel, once open. */
const panel = (page: Page) => page.locator('[data-lo-scope="merge"]');

/** The note Lo says at the bottom of the window. */
const said = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

/** Waits for pull request `number`'s header to say it merged into `branch`, which no toast says too. */
async function merged(page: Page, number: number, branch: string): Promise<void> {
  await expect(panel(page)).toBeHidden();
  await expect(header(page).locator('[data-gives="detail"]')).toHaveText(`into ${branch}`);
  await expect(
    header(page)
      .locator('[data-gives="title"]')
      .filter({ hasText: /^Merged$/ }),
  ).toBeVisible({
    timeout: MERGING,
  });
  await expect(said(page, `Merged #${number}`)).toHaveCount(0);
}

/** Whether `request` reads what decides a merge: the merge facts' query. */
function readsFacts({ body }: { body: Uint8Array }): boolean {
  return new TextDecoder().decode(body).includes('query MergeSnapshot');
}

/** What each merge of pull request `number` Lo sent `github` asked for. */
function mergesOf(github: ReplayServer, number: number): unknown[] {
  return github.replay.seen
    .filter(({ method, url }) => method === 'PUT' && url.endsWith(`/pulls/${number}/merge-async`))
    .map(({ body }) => JSON.parse(new TextDecoder().decode(body)));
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

test('`⌘⏎` in the panel merges with the title typed, once though it’s held, and the header says it merged', async ({
  page,
  github,
}) => {
  const { number, head } = pulls.squash;
  await panelOf(page, number);
  await expect(panel(page)).toContainText('r1 into merge/5/base as rozed-bot');
  await roundTo(page, 'Squash');
  await page.keyboard.press('i');
  await page.keyboard.type('Squash two commits, from Lo');
  await page.keyboard.press('Escape');

  await page.keyboard.down('ControlOrMeta');
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await page.keyboard.up('ControlOrMeta');
  await merged(page, number, 'merge/5/base');
  expect(mergesOf(github, number)).toMatchObject([
    { sha: head, merge_method: 'squash', commit_title: 'Squash two commits, from Lo' },
  ]);
});

// The method the panel shows goes with the merge: a rebase, which a round of the methods reaches
// past a merge commit. That the merge asks GitHub for the method chosen, whichever it is, is
// merging.test's.
test('a second click where the first opened the panel merges, with the method it shows', async ({
  page,
  github,
}) => {
  const { number } = pulls.rebase;
  await panelOf(page, number);
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeHidden();
  const box = await status(page).boundingBox();
  if (!box) throw new Error('the header shows no merge status');
  const [x, y] = [box.x + 24, box.y + box.height / 2];
  // A double click only opens it.
  await page.mouse.dblclick(x, y);
  await expect(panel(page)).toBeVisible();
  await roundTo(page, 'Rebase');
  expect(mergesOf(github, number)).toEqual([]);
  // A click counts once the panel has been up 350 ms.
  await page.waitForTimeout(400);
  await page.mouse.click(x, y);
  await merged(page, number, 'merge/5/base');
  expect(mergesOf(github, number)).toMatchObject([{ merge_method: 'rebase' }]);
});

test.describe('with its head moved just before the press', () => {
  // Lo reads the push at its first poll after the merge, not after the polls the recording waited.
  test.use({ cassette: 'app_merge_write_moved' });

  test('GitHub fails the merge, the header says so, and the panel why, with the newer revision', async ({
    page,
    github,
  }) => {
    const { number } = pulls.moved;
    await panelOf(page, number);
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(status(page)).toContainText('Couldn’t merge', { timeout: MERGING });
    expect(mergesOf(github, number)).toHaveLength(1);
    await page.keyboard.press('m');
    await expect(panel(page).getByRole('heading')).toHaveText('Couldn’t merge');
    await expect(panel(page).getByRole('button', { name: /^Show r2/ })).toBeVisible();

    // Seen in the panel, it leaves the header, and no banner says it.
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeHidden();
    await expect(page.getByText('Couldn’t merge')).toHaveCount(0);
  });

  test.describe('and the window crashed since', () => {
    // A trace is of the page that goes.
    test.use({ traced: false });

    test('the page that loads in its place says so, and nothing is kept for the next start', async ({
      app,
      page,
      github,
    }) => {
      test.setTimeout(90_000);
      const { number } = pulls.moved;
      await panelOf(page, number);
      // GitHub takes the merge a while after the press, by when the window is back.
      const { replay } = github;
      const answer = replay.answer.bind(replay);
      replay.answer = (request) => {
        github.delay = request.method === 'PUT' ? 8_000 : 0;
        return answer(request);
      };
      await page.keyboard.press('ControlOrMeta+Enter');
      await expect.poll(() => mergesOf(github, number)).toHaveLength(1);
      await crash(app);
      await expect
        .poll(() => inWindow(app, () => document.body.innerText), { timeout: 2 * MERGING })
        .toContain('Couldn’t merge');
      expect(mergesOf(github, number)).toHaveLength(1);

      await app.close();
      const database = new DatabaseSync(join(dataFolder(), 'lo.db'), { readOnly: true });
      const kept = database.prepare('SELECT number, refusal FROM merge_pressed').all();
      database.close();
      expect(kept).toEqual([]);
    });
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
    await expect(status(page)).toContainText('Merge not confirmed', { timeout: MERGING });
    await page.keyboard.press('m');
    await expect(panel(page)).toContainText('Merge not confirmed');
    await expect(panel(page)).toContainText(`#${number} is still open.`);

    // Checking again is a read: once GitHub has answered it, nothing more was sent.
    const reads = () => github.replay.seen.filter(readsFacts).length;
    const before = reads();
    await panel(page)
      .getByRole('button', { name: /^Check again/ })
      .click();
    await expect.poll(reads).toBeGreaterThan(before);
    await expect(panel(page)).toContainText(`#${number} is still open.`);
    expect(mergesOf(github, number)).toHaveLength(1);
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
    await page.evaluate((tab) => window.lo.invoke('tab.close', { ids: [tab] }), id);
    await app.close();
    expect(mergesOf(github, number)).toHaveLength(1);

    const start = { launch, settings, motion, holdLimit, keymap: undefined, readEvery: undefined };
    const again = await startLo(start, dataFolder());
    try {
      const note = said(await again.firstWindow(), 'Merge not confirmed');
      await expect(note).toContainText(`#${number} is still open.`);
      await expect(note.getByRole('button', { name: `Open #${number}` })).toBeVisible();
      expect(mergesOf(github, number)).toHaveLength(1);
    } finally {
      await again.close();
    }
  });
});

test.describe('into a branch with a merge queue', () => {
  test.use({ cassette: 'app_merge_enqueue_listed' });

  test('`⌘⏎` adds it to the queue, whose settings choose the method', async ({ page, github }) => {
    const { number } = pulls.queuedSlow1;
    await panelOf(page, number, 'Ready for merge queue');
    await expect(panel(page)).toContainText('into e4/queued');
    await expect(panel(page)).toContainText('set by the merge queue · 0 ahead');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(panel(page)).toBeHidden();
    // Where it is, as the queue read once it's there says, with GitHub's estimate.
    await expect(status(page)).toContainText('Queued, 1st', { timeout: MERGING });
    await expect(status(page)).toContainText(/about \d+ min/);
    await expect(said(page, `Added #${number} to merge queue`)).toHaveCount(0);
    expect(mergesOf(github, number)).toMatchObject([{ merge_action: 'merge_queue' }]);
  });
});
