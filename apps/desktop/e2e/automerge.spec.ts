// Auto-merge and a merge past the rules: Lo, started on the replay server as rozed-bot, on
// generation 7 of `testing/fixtures/merge.sh`'s pull requests in rozed-dev/e2e, as recorded from the
// app with writes. Where waits are all that's in the way, the merge panel's main button turns on
// auto-merge, and says what GitHub waits for (`app_merge_auto`); `a` turns it on from anywhere in the
// panel, and off again while it's on, asking nothing (`app_merge_auto_off`). "Bypass rules…", which
// has no key, gives way to the field its merge is confirmed in, and lists the base branch's rules it
// skips; it goes only once the pull request's number is typed (`app_merge_override`). GitHub's
// refusals are said in the panel, from derived answers: a repository that doesn't allow auto-merge
// (`app_merge_auto_not_allowed`), and a pull request its code owner approved since, which nothing
// blocks then, whose merge the panel offers in auto-merge's place (`app_merge_auto_now`). An
// account below admin isn't offered a merge GitHub blocks for a rule it can't bypass, which the
// panel names (`app_merge_write_writer`, on generation 5).

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MERGE_PULLS, writeMergeRemote, type MergeGenerationNumber } from '@lo/testing/git';
import { serveReplay, type ReplayServer } from '@lo/testing/server';
import type { Page } from '@playwright/test';

import { appFolder, DIFF_FIRST, expect, KEYCHAIN, test as base } from './app.ts';
import { Staged, type Asked } from './staged.ts';

const { pulls } = MERGE_PULLS[7];

/** How long GitHub's recorded answers keep a merge pending, as Lo asks after 1 s, 2 s and 4 s. */
const MERGING = 20_000;

/** Whether `asked` merges a pull request. */
const merges = ({ method, url }: Asked) => method === 'PUT' && url.endsWith('/merge-async');

/**
 * `test`, with Lo signed in as rozed-bot on a replay server that answers from `cassette`, fetching
 * from `generation`'s repository, built on this machine.
 */
const test = base.extend<{
  cassette: string;
  /** Whether each read is answered as GitHub had it before the merge, until Lo sends that. */
  staged: boolean;
  generation: MergeGenerationNumber;
  github: ReplayServer;
  remote: string;
}>({
  cassette: ['app_merge_auto', { option: true }],
  staged: [false, { option: true }],
  generation: [7, { option: true }],
  github: async ({ cassette, staged }, use) => {
    const server = await serveReplay(
      staged ? new Staged(cassette, merges, { sooner: true }) : cassette,
    );
    await use(server);
    await server.close();
  },
  remote: async ({ generation }, use) => {
    // `merge.sh` builds nothing inside a work tree, so not in the test's output folder.
    const folder = mkdtempSync(join(tmpdir(), 'lo-automerge-'));
    await use(writeMergeRemote(join(folder, 'remote'), generation));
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

/** Opens pull request `number`'s tab once rozed-bot's account is added, and its merge panel. */
async function panelOf(page: Page, number: number, shown: string): Promise<void> {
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
  await page.keyboard.press('m');
  await expect(panel(page)).toBeVisible();
}

/** The header's merge status, while it opens the panel. */
const status = (page: Page) =>
  page.locator('header.pr-header:visible').locator('button[aria-haspopup="dialog"]');

/** The merge panel, once open. */
const panel = (page: Page) => page.locator('[data-lo-scope="merge"]');

/** Lo's writes of auto-merge so far, by operation. */
function autoWrites(github: ReplayServer, operation: string): number {
  return github.replay.seen.filter(({ body }) =>
    new TextDecoder().decode(body).includes(`mutation ${operation}`),
  ).length;
}

test('`⌘⏎` turns on auto-merge where waits are all that’s in the way, saying what GitHub waits for', async ({
  page,
  github,
}) => {
  const { number } = pulls.gatedPassing;
  await panelOf(page, number, 'Can’t merge yet');
  await expect(panel(page).getByRole('button', { name: /^Turn on auto-merge/ })).toBeVisible();
  await expect(panel(page)).toContainText(`GitHub merges #${number} into e4/gated once`);
  expect(autoWrites(github, 'EnablePullRequestAutoMerge')).toBe(0);

  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(panel(page)).toBeHidden();
  await expect(status(page)).toContainText('Auto-merge is on', { timeout: MERGING });
  expect(autoWrites(github, 'EnablePullRequestAutoMerge')).toBe(1);
});

test.describe('with auto-merge on', () => {
  test.use({ cassette: 'app_merge_auto_off' });

  test('`a` turns it off at once, asking nothing', async ({ page, github }) => {
    const { number } = pulls.queuedSlow1;
    await panelOf(page, number, 'Auto-merge is on');
    await expect(panel(page).getByRole('button', { name: /^Turn off auto-merge/ })).toBeVisible();
    await page.keyboard.press('a');
    await expect(status(page)).toContainText('Can’t merge yet', { timeout: MERGING });
    // The panel stays, to turn it on again.
    await expect(panel(page).getByRole('button', { name: /^Turn on auto-merge/ })).toBeVisible();
    expect(autoWrites(github, 'DisablePullRequestAutoMerge')).toBe(1);
  });
});

test.describe('past the rules', () => {
  // The rules are read once more in the merge's own turn, right before it goes.
  test.use({ cassette: 'app_merge_override', staged: true });

  test('“Bypass rules…” lists what it skips, and merges only once the number is typed', async ({
    page,
    github,
  }) => {
    const { number } = pulls.overridden;
    await panelOf(page, number, 'Can’t merge yet');
    await panel(page).getByRole('button', { name: 'Bypass rules…' }).click();
    await expect(panel(page)).toContainText('Rules to bypass');
    await expect(panel(page)).toContainText(`Type ${number} to confirm`);
    const button = panel(page).getByRole('button', { name: /^Bypass rules and merge/ });
    await expect(button).toHaveAttribute('aria-disabled', 'true');

    // Neither nothing typed nor a part of the number merges it.
    await expect(panel(page).getByRole('textbox')).toBeFocused();
    await page.keyboard.press('ControlOrMeta+Enter');
    await page.keyboard.type(String(number).slice(0, 2));
    await page.keyboard.press('ControlOrMeta+Enter');
    const sent = () =>
      github.replay.seen.filter(({ method, url }) => merges({ method, url, operation: undefined }))
        .length;
    expect(sent()).toBe(0);

    await page.keyboard.type(String(number).slice(2));
    await expect(button).not.toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(panel(page)).toBeHidden();
    await expect(page.locator('header.pr-header:visible')).toContainText(/Merged(?!.*Merging)/, {
      timeout: MERGING,
    });
    expect(sent()).toBe(1);
  });
});

test.describe('where the repository doesn’t allow auto-merge', () => {
  test.use({ cassette: 'app_merge_auto_not_allowed' });

  test('the panel says so in Lo’s words, and auto-merge stays off', async ({ page }) => {
    await panelOf(page, pulls.gatedPassing.number, 'Can’t merge yet');
    await page.keyboard.press('a');
    await expect(panel(page)).toContainText('Couldn’t turn on auto-merge', { timeout: MERGING });
    await expect(panel(page)).toContainText('rozed-dev/e2e');
    // Read again, the repository doesn't allow it, so nothing offers it any more.
    await expect(panel(page).getByRole('button', { name: /auto-merge/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeHidden();
    await expect(status(page)).toContainText('Can’t merge yet');
    await expect(status(page)).not.toContainText('Auto-merge is on');
  });
});

test.describe('when GitHub finds nothing blocks it', () => {
  test.use({ cassette: 'app_merge_auto_now' });

  test('Lo reads it again, and the panel offers the merge in its place', async ({
    page,
    github,
  }) => {
    const { number } = pulls.gatedPassing;
    await panelOf(page, number, 'Can’t merge yet');
    await page.keyboard.press('a');
    await expect(panel(page).getByRole('button', { name: `Merge #${number}` })).toBeVisible({
      timeout: MERGING,
    });
    // It waits for a press of its own.
    expect(github.replay.seen.filter(({ method }) => method === 'PUT')).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(status(page)).toContainText('Ready to merge');
    await expect(status(page)).not.toContainText('Auto-merge is on');
  });
});

test.describe('as an account GitHub won’t let merge', () => {
  test.use({ cassette: 'app_merge_write_writer', generation: 5 });

  test('no merge is offered, and the panel says why', async ({ page, github }) => {
    const { number } = MERGE_PULLS[5].pulls.squash;
    await panelOf(page, number, 'Can’t merge');
    await expect(status(page)).toContainText(/blocked by GitHub/i);
    // GitHub doesn't say why; Lo names the rule on the branch it doesn't check.
    await expect(panel(page)).toContainText('Blocked by GitHub');
    await expect(panel(page)).toContainText('is locked');
    // The same words as when it can merge, dimmed: the reasons above say why.
    await expect(panel(page).getByRole('button', { name: `Merge #${number}` })).toBeDisabled();
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(panel(page)).toBeVisible();
    expect(github.replay.seen.filter(({ method }) => method === 'PUT')).toEqual([]);
  });
});
