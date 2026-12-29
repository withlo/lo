// Approving and merging at once: Lo, started on the replay server as rozed-bot, on generation 10 of
// `testing/fixtures/merge.sh`'s pull requests in rozed-dev/e2e, as recorded from the app with
// writes. `⌘⇧⏎` opens the merge panel on approving first. On a pull request rozed-bot opened there's
// nothing to approve, so it's the panel that merges it (`app_merge_ship`). From derived answers, as
// GitHub takes no approval from a pull request's author: on one someone else opened, into
// `e4/queued` while its `ci` runs, `⌘⏎` approves the revision on screen and then turns on auto-merge
// (`app_merge_ship_queued_others`); and a push once that's on has the watch turn auto-merge off
// (`app_merge_ship_watched`). Each is served a stage at a time, so however long Lo takes to look up
// the merged pull requests, it reads the pull request as it was until it changes it.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { cassette as recorded } from '@lo/testing';
import { MERGE_PULLS, writeMergeRemote } from '@lo/testing/git';
import { serveReplay, type ReplayServer } from '@lo/testing/server';
import type { Page } from '@playwright/test';

import { appFolder, DIFF_FIRST, expect, KEYCHAIN, tabBanners, test as base } from './app.ts';
import { type Asked, Staged } from './staged.ts';

const { pulls } = MERGE_PULLS[10];

/** How long GitHub's recorded answers keep a merge pending, as Lo asks after 1 s, 2 s and 4 s. */
const MERGING = 20_000;

/**
 * How often Lo lists a watched repository's pull requests, in place of every 2 minutes, where a test
 * says: a listing looks up the merged pull requests the last left out, and Lo tries again as often.
 */
const WATCHED = 5_000;

/**
 * How long Lo may take to look up the merged pull requests one listing left out, listing every 5 s:
 * about half a minute, as its tries again back off.
 */
const LOOKUPS = 60_000;

/** Whether a request merges a pull request, or turns on auto-merge. */
function merging({ method, url, operation }: Asked): boolean {
  if (operation === 'EnablePullRequestAutoMerge') return true;
  return method === 'PUT' && new URL(url).pathname.endsWith('/merge-async');
}

/**
 * `test`, with Lo signed in as rozed-bot on a replay server that answers from `cassette`, a stage at a
 * time, each ending with a merge or auto-merge turned on (`./staged.ts`), a read Lo makes sooner than
 * recorded getting its first answer, and an approval its answer from the start; fetching from
 * generation 10's repository, built on this machine.
 */
const test = base.extend<{
  cassette: string;
  watched: number | undefined;
  github: ReplayServer;
  remote: string;
}>({
  cassette: ['app_merge_ship', { option: true }],
  watched: [undefined, { option: true }],
  github: async ({ cassette }, use) => {
    const approvals = recorded(cassette)
      .interactions.map(({ interaction }) => interaction)
      .filter(({ request }) => request.operation === 'AddPullRequestReview');
    const server = await serveReplay(
      new Staged(cassette, merging, { first: approvals, sooner: true }),
    );
    await use(server);
    await server.close();
  },
  // oxlint-disable-next-line no-empty-pattern
  remote: async ({}, use) => {
    // `merge.sh` builds nothing inside a work tree, so not in the test's output folder.
    const folder = mkdtempSync(join(tmpdir(), 'lo-ship-'));
    await use(writeMergeRemote(join(folder, 'remote'), 10));
    rmSync(folder, { recursive: true, force: true });
  },
  launch: async ({ github, remote, watched }, use) => {
    const tokenFile = base.info().outputPath('token');
    writeFileSync(tokenFile, 'gho_FAKE_E2E_ACCOUNT\n');
    await use({
      args: [appFolder, ...KEYCHAIN],
      env: {
        LO_GITHUB: new URL(github.urls.api).origin,
        LO_TEST_TOKEN_FILE: tokenFile,
        LO_GIT_REMOTE: remote,
        ...(watched === undefined ? {} : { LO_WATCHED_POLL_MS: String(watched) }),
      },
    });
  },
});

// Their pull requests have no overview, and the cassette doesn’t answer for their timelines.
test.use({ settings: DIFF_FIRST });

/** The header of the tab on screen, which says how its merge goes. */
const header = (page: Page) => page.locator('header.pr-header:visible');

/** The header's merge status, while it opens the panel. */
const status = (page: Page) => header(page).locator('button[aria-haspopup="dialog"]');

/** `⌘⇧⏎`, which is Ctrl+Shift+Enter on Linux. */
const SHIP = process.platform === 'darwin' ? 'Meta+Shift+Enter' : 'Control+Shift+Enter';

/** The merge panel, once open. */
const panel = (page: Page) => page.locator('[data-lo-scope="merge"]');

/** Its steps, a line each. */
const steps = (page: Page) => panel(page).getByRole('listitem');

/** Opens pull request `number`'s tab once rozed-bot's account is added. */
async function open(page: Page, number: number, shown: string): Promise<void> {
  await expect
    .poll(async () => JSON.stringify(await page.evaluate(() => window.lo.invoke('accounts.list'))))
    .toContain('rozed-bot');
  const reply = await page.evaluate(
    (pr) =>
      window.lo.invoke('tab.open', { kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: pr }),
    number,
  );
  if (!reply.ok) throw new Error(JSON.stringify(reply));
  await expect(status(page)).toContainText(shown);
}

/**
 * `⌘⇧⏎`, until the panel's main button, `label`, can go. Lo places a pull request on a branch other
 * than a trunk only once it has looked up every merged pull request its stacks may link through, and
 * rozed-dev/e2e has more branches than one listing looks up: the rest are looked up a while later, as
 * recorded. Until then the button says "Checking…", at work.
 */
async function ship(page: Page, label: string): Promise<void> {
  await page.keyboard.press(SHIP);
  await expect(panel(page)).toBeVisible();
  const button = panel(page).getByRole('button', { name: label });
  await expect(button).toBeVisible({ timeout: LOOKUPS });
  await expect(button).not.toHaveAttribute('aria-busy', 'true', { timeout: LOOKUPS });
  await expect(button).not.toHaveAttribute('aria-disabled', 'true');
}

/** Lo's GraphQL writes so far, by operation. */
function writes(github: ReplayServer, operation: string): number {
  return github.replay.seen.filter(({ body }) =>
    new TextDecoder().decode(body).includes(`mutation ${operation}`),
  ).length;
}

/** Lo's merges of pull request `number` so far. */
function merges(github: ReplayServer, number: number): number {
  return github.replay.seen.filter(
    ({ method, url }) => method === 'PUT' && url.endsWith(`/pulls/${number}/merge-async`),
  ).length;
}

test.describe('on your own pull request', () => {
  test.use({ watched: WATCHED });

  test('`⌘⇧⏎` is the merge panel, with nothing to approve', async ({ page, github }) => {
    test.setTimeout(LOOKUPS + 60_000);
    const { number } = pulls.squash;
    await open(page, number, 'Ready to merge');
    await ship(page, `Merge #${number}`);
    await expect(panel(page)).not.toContainText('Approve');
    expect(merges(github, number)).toBe(0);

    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(panel(page)).toBeHidden();
    await expect(header(page).locator('[data-gives="detail"]')).toHaveText('into merge/10/base');
    await expect(header(page)).toContainText(/Merged(?!.*Merging)/, { timeout: MERGING });
    expect(merges(github, number)).toBe(1);
    expect(writes(github, 'AddPullRequestReview')).toBe(0);
  });
});

test.describe('on a pull request someone else opened', () => {
  test.use({ cassette: 'app_merge_ship_queued_others' });

  test('`⌘⇧⏎` says what it approves and what follows, and `⌘⏎` does both', async ({
    page,
    github,
  }) => {
    test.setTimeout(LOOKUPS + 60_000);
    const { number } = pulls.queuedSlow1;
    await open(page, number, 'Can’t merge yet');
    await ship(page, 'Approve and merge');
    await expect(steps(page)).toHaveCount(2);
    await expect(steps(page).nth(0)).toContainText('Approve r1.');
    await expect(steps(page).nth(1)).toContainText(
      `Add #${number} to the merge queue for e4/queued once ci passes.`,
    );
    // Your approval outlives a push: the panel says so, and that Lo watches for one.
    await expect(panel(page)).toContainText(
      'auto-merge turns off if a commit is pushed after your approval',
    );
    expect(writes(github, 'AddPullRequestReview')).toBe(0);

    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(panel(page)).toBeHidden();
    await expect(status(page)).toContainText('Auto-merge is on', { timeout: MERGING });
    expect(writes(github, 'AddPullRequestReview')).toBe(1);
    // It goes once the approval has, and the header says it's on from when it has left.
    await expect.poll(() => writes(github, 'EnablePullRequestAutoMerge')).toBe(1);
  });
});

test.describe('when someone pushes once auto-merge is on', () => {
  test.use({ cassette: 'app_merge_ship_watched' });

  test('Lo turns auto-merge off, so the push doesn’t merge with your approval', async ({
    page,
    github,
  }) => {
    test.setTimeout(LOOKUPS + 60_000);
    const { number } = pulls.queuedSlow1;
    await open(page, number, 'Can’t merge yet');
    await ship(page, 'Approve and merge');
    await page.keyboard.press('ControlOrMeta+Enter');
    // The tab's banner says it in one line, and offers the push.
    await expect(tabBanners(page).getByText(/after your approval · Auto-merge is off/)).toBeVisible(
      { timeout: MERGING },
    );
    expect(writes(github, 'AddPullRequestReview')).toBe(1);
    expect(writes(github, 'EnablePullRequestAutoMerge')).toBe(1);
    expect(writes(github, 'DisablePullRequestAutoMerge')).toBe(1);
  });
});
