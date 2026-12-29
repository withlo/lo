// A stack's overview in the app: Lo, started on the replay server as rozed-bot, opens #C, a layer of
// the stack #A, #B, #C and #D, whose overview names the stack's, `refs/lo/stack/82`. The stack's
// tree has a row for it first, which shows it in the Overview view, as `g s` and the notice on the
// layer's own overview do: its byline, its tl;dr, then Layers, the stack drawn live, each layer with
// its overview's tl;dr, else its description's first line, else "No description". Showing a layer
// shows that layer's own again, and `⌃o` comes back. Its code is the whole stack's, and goes to all
// the layers as one diff. A server in front of the replay server answers for the overviews' refs,
// commits and files, and for #D's description, which it empties. A GitHub stack whose layers both
// merged, opened once they had, shows the same: its tree, its overview and its code.

import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { cassette, recordedResource, Replay, type Interaction } from '@lo/testing';
import { MERGE_PULLS, STACK_PULLS, writeMergeRemote } from '@lo/testing/git';
import { serveReplay } from '@lo/testing/server';
import type { Page } from '@playwright/test';

import { expect, frontOf, onStacks, STACK } from './app.ts';

/** The stack's id: its bottom layer's number, as the skill names a stack of branches. */
const STACK_ID = STACK.a;

/** A blob's ID: what git names its bytes by. */
function blobId(bytes: Uint8Array): string {
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

/** An overview's commit made here: its ID, its tree's, and its `artifact.md`. */
interface Made {
  sha: string;
  tree: string;
  text: Uint8Array;
}

function made(seed: string, text: string): Made {
  return {
    sha: createHash('sha1').update(`commit ${seed}`).digest('hex'),
    tree: createHash('sha1').update(`tree ${seed}`).digest('hex'),
    text: new TextEncoder().encode(text),
  };
}

/** #C's own overview, which names the stack's. */
const OWN = made(
  'c',
  `---\nformat: 1\npr: ${STACK.c}\nstack: ${STACK_ID}\ncommit: ${STACK_PULLS.c.head}\n---\n\n## tl;dr\n\nCounts a query's nodes before it's sent.\n\n## How it works\n\nIt walks the query.\n`,
);

/** #A's, which Layers shows the tl;dr of. */
const BOTTOM = made(
  'a',
  `---\nformat: 1\npr: ${STACK.a}\nstack: ${STACK_ID}\ncommit: ${STACK_PULLS.a.head}\n---\n\n## tl;dr\n\nLoads each plan's limit, so a team gets more points than the default.\n\n## Why\n\nTeams asked.\n`,
);

/** The stack's, written at #C's head, with code the whole stack adds. */
const STACKED = made(
  'stack',
  `---\nformat: 1\nstack: ${STACK_ID}\ncommit: ${STACK_PULLS.c.head}\n---\n\n## tl;dr\n\nRate limits GraphQL queries by what each costs, against the limit of the plan the client is on.\n\n## How the layers fit\n\nThe plans come first, then what a query costs, then counting it. A plan names its limit:\n\n:::code src/plans.ts#L9-L12\n:::\n`,
);

/** Overviews, by the full name of the ref each is on. */
type Refs = Readonly<Record<string, Made>>;

/** What each overview's ref holds. */
const REFS: Refs = {
  [`refs/lo/pr/${STACK.a}`]: BOTTOM,
  [`refs/lo/pr/${STACK.c}`]: OWN,
  [`refs/lo/stack/${STACK_ID}`]: STACKED,
};

const REPO = '/repos/rozed-dev/e2e';

/**
 * What the front answers for `url` itself, with overviews in `refs`, or none, for the replay server
 * to answer.
 */
async function answerFor(origin: string, url: string, refs: Refs): Promise<Response | undefined> {
  // The replay server serves GitHub's REST API under /api.
  const [path = '', query = ''] = url.replace(/^\/api\//, '/').split('?');
  const prefix = /^\/repos\/rozed-dev\/e2e\/git\/matching-refs\/(lo\/.*)$/.exec(path)?.[1];
  if (prefix !== undefined) {
    const listed = Object.entries(refs)
      .filter(([ref]) => ref.startsWith(`refs/${prefix}`))
      .map(([ref, { sha }]) => ({ ref, object: { sha, type: 'commit' } }));
    const etag = `"${createHash('sha1').update(JSON.stringify(listed)).digest('hex')}"`;
    return Response.json(listed, { headers: { etag } });
  }
  for (const each of Object.values(refs)) {
    if (path === `${REPO}/git/trees/${each.sha}`) {
      return Response.json({
        sha: each.sha,
        tree: [
          {
            path: 'artifact.md',
            mode: '100644',
            type: 'blob',
            sha: blobId(each.text),
            size: each.text.length,
          },
        ],
        truncated: false,
      });
    }
    if (path === `${REPO}/contents/artifact.md` && query === `ref=${each.sha}`) {
      const content = Buffer.from(each.text).toString('base64');
      return Response.json({ type: 'file', path: 'artifact.md', encoding: 'base64', content });
    }
    if (path === `${REPO}/commits/${each.sha}`) {
      const who = { name: 'rozed-bot', email: 'bot@example.com', date: '2026-11-25T09:30:00Z' };
      return Response.json({
        sha: each.sha,
        commit: { author: who, committer: who, message: 'Overview', tree: { sha: each.tree } },
        author: { login: 'rozed-bot', type: 'User' },
      });
    }
  }
  // #D has no description.
  if (path === `${REPO}/pulls/${STACK.d}`) {
    const recorded = await fetch(`${origin}${url}`);
    const pull: unknown = await recorded.json();
    if (typeof pull !== 'object' || pull === null) throw new Error(`#${STACK.d} wasn't recorded`);
    return Response.json({ ...pull, body: null }, { headers: { etag: '"d"' } });
  }
  return undefined;
}

const test = onStacks.extend({
  githubOrigin: async ({ github }, use) => {
    const origin = new URL(github.urls.api).origin;
    const front = await frontOf(origin, (url) => answerFor(origin, url, REFS));
    await use(front.origin);
    await front.close();
  },
});

/** Waits for the account from the token file, then opens pull request `number`'s tab. */
async function open(page: Page, number: number): Promise<string> {
  await expect
    .poll(async () => JSON.stringify(await page.evaluate(() => window.lo.invoke('accounts.list'))))
    .toContain('rozed-bot');
  const reply = await page.evaluate(
    (pr) =>
      window.lo.invoke('tab.open', { kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: pr }),
    number,
  );
  if (!reply.ok || typeof reply.value !== 'string') throw new Error(JSON.stringify(reply));
  return reply.value;
}

/** The stack's tree on screen. */
const treeOf = (page: Page) => page.getByRole('tree', { name: 'Layers' });

/** The stack overview's row, first in the tree. */
const overviewRow = (page: Page) => treeOf(page).locator('[role="treeitem"][data-key="overview"]');

/** The stack's tree's row for layer `number`. */
const rowOf = (page: Page, number: number) =>
  treeOf(page).locator(`[role="treeitem"][data-key="${number}"]`);

/** The Overview view, drawn. */
const overviewView = (page: Page) => page.locator('[data-lo-middle-view="overview.view"]');

/** The overview's article. */
const article = (page: Page) => overviewView(page).locator('.lo-ov__article');

/** The header's view switch. */
const views = (page: Page) => page.getByRole('tablist', { name: 'View' });

test('the stack’s row shows its overview, with Layers, and a layer shows its own again', async ({
  page,
}) => {
  await open(page, STACK.c);
  // The row arrives first once the stack's overview is read, above the base branch's.
  await expect(overviewRow(page)).toBeVisible({ timeout: 20_000 });
  const items = treeOf(page).locator('[role="treeitem"]');
  await expect(items.first()).toHaveAttribute('data-key', 'overview');
  await expect(overviewRow(page)).toHaveText('Stack overview');
  await expect(overviewRow(page)).not.toHaveAttribute('aria-current', 'true');

  await overviewRow(page).click();
  await expect(overviewRow(page)).toHaveAttribute('aria-current', 'true');
  // The header, and the layer's ball, stay #C's.
  await expect(rowOf(page, STACK.c).locator('.stack-ball-current')).toHaveCount(1);
  await expect(overviewView(page).locator('[data-lo-byline]')).toContainText('Stack overview');
  await expect(overviewView(page).locator('.lo-toc__label')).toHaveText('Stack overview');
  await expect(article(page)).toContainText('Rate limits GraphQL queries by what each costs');
  // Layers, after the tl;dr and before the writer's other sections.
  const headings = article(page).getByRole('heading', { level: 2 });
  await expect(headings).toHaveText(['tl;dr', 'Layers', 'How the layers fit']);
  const layers = article(page).getByRole('list', { name: 'Layers' });
  const layer = (number: number) => layers.locator(`[data-key="${number}"]`);
  await expect(layers.getByRole('listitem')).toHaveCount(4);
  await expect(layer(STACK.a)).toContainText("Loads each plan's limit");
  await expect(layer(STACK.b)).toContainText('A pull request of the stacks Lo');
  await expect(layer(STACK.c)).toContainText('Counts a query');
  await expect(layer(STACK.d)).toContainText('No description');
  await expect(layer(STACK.c)).toHaveAttribute('aria-current', 'true');

  // A layer's row in Layers shows that layer, with its own overview.
  await layer(STACK.b).click();
  await expect(views(page).getByRole('tab', { name: 'Overview' })).toBeVisible();
  await expect(rowOf(page, STACK.b)).toHaveAttribute('aria-current', 'true');
  await expect(overviewRow(page)).not.toHaveAttribute('aria-current', 'true');
});

test('g s and the notice show the stack overview, ⌃o comes back, and its code is the whole stack’s', async ({
  page,
}) => {
  await open(page, STACK.c);
  await expect(overviewRow(page)).toBeVisible({ timeout: 20_000 });
  // #C's own overview, with the notice above what follows the byline.
  await views(page).getByRole('tab', { name: 'Overview' }).click();
  const notice = overviewView(page)
    .getByRole('note')
    .filter({ hasText: 'Part of a 4-layer stack' });
  await expect(notice).toBeVisible();
  await expect(article(page)).toContainText('Counts a query');

  await notice.getByRole('button', { name: /Stack overview/ }).click();
  await expect(overviewView(page).locator('[data-lo-byline]')).toContainText('Stack overview');
  await expect(overviewRow(page)).toHaveAttribute('aria-current', 'true');
  // Back to #C's own.
  await page.keyboard.press('Control+o');
  await expect(notice).toBeVisible();
  // g s, from anywhere in the tab.
  await article(page).click({ position: { x: 4, y: 4 } });
  await page.keyboard.press('g');
  await page.keyboard.press('s');
  await expect(overviewView(page).locator('[data-lo-byline]')).toContainText('Stack overview');

  // Its code block shows the whole stack's change, and goes to all its layers as one diff.
  const code = article(page).locator('[data-lo-excerpt]');
  await expect(code).toBeVisible();
  // Focused, the block offers its chip.
  await code.click();
  await article(page).getByRole('button', { name: 'Go to code' }).click();
  const run = page.getByRole('region', { name: /^Layers \d/ });
  await expect(run).toContainText(
    new RegExp(`\\b1–3\\b.*#${STACK.a} .*#${STACK.b} .*#${STACK.c} `),
    { timeout: 20_000 },
  );
});

/** The generation of `testing/fixtures/merge.sh`'s pull requests whose GitHub stack was recorded merging. */
const { stack1, stack2 } = MERGE_PULLS[8].pulls;

/** The GitHub stack's number, which its overview's ref names. */
const MERGED_ID = 245;

/** The overviews of its layers and of the stack, written before they merged. */
const MERGED_REFS: Refs = {
  [`refs/lo/pr/${stack1.number}`]: made(
    'stack-1',
    `---\nformat: 1\npr: ${stack1.number}\nstack: ${MERGED_ID}\ncommit: ${stack1.head}\n---\n\n## tl;dr\n\nKeeps the first layer's notes.\n`,
  ),
  [`refs/lo/pr/${stack2.number}`]: made(
    'stack-2',
    `---\nformat: 1\npr: ${stack2.number}\nstack: ${MERGED_ID}\ncommit: ${stack2.head}\n---\n\n## tl;dr\n\nKeeps the second layer's notes.\n`,
  ),
  [`refs/lo/stack/${MERGED_ID}`]: made(
    'merged stack',
    `---\nformat: 1\nstack: ${MERGED_ID}\ncommit: ${stack2.head}\n---\n\n## tl;dr\n\nKeeps notes in two layers.\n\n## How the layers fit\n\n:::code merge/8/stack-1/notes.md#L1\n:::\n`,
  ),
};

/** `cassette`'s recording as GitHub answered last, as once what was recorded was over. */
function lastOf(name: string): Replay {
  const last = new Map<string, Interaction>();
  for (const { interaction } of cassette(name).interactions) {
    const { request, response } = interaction;
    if (response.status !== 200) continue;
    const { if_none_match: _, if_modified_since: __, ...plain } = request;
    last.set(recordedResource(request), { request: plain, response });
  }
  return new Replay(`${name}, once over`, last.values());
}

test.describe('once every layer merged', () => {
  test.use({
    // oxlint-disable-next-line no-empty-pattern
    github: async ({}, use) => {
      const server = await serveReplay(lastOf('app_merge_stack'));
      await use(server);
      await server.close();
    },
    githubOrigin: async ({ github }, use) => {
      const origin = new URL(github.urls.api).origin;
      const front = await frontOf(origin, (url) => answerFor(origin, url, MERGED_REFS));
      await use(front.origin);
      await front.close();
    },
    // oxlint-disable-next-line no-empty-pattern
    remote: async ({}, use) => {
      // `merge.sh` builds nothing inside a work tree, so not in the test's output folder.
      const folder = mkdtempSync(join(tmpdir(), 'lo-merged-stack-'));
      await use(writeMergeRemote(join(folder, 'remote'), 8));
      rmSync(folder, { recursive: true, force: true });
    },
  });

  test('a layer opened shows the stack’s tree, its overview, with Layers, and its code', async ({
    page,
  }) => {
    await open(page, stack2.number);
    const stack = page.getByRole('region', { name: 'Stack' });
    await expect(stack).toContainText(/GitHub stack · 2 merged/, { timeout: 20_000 });
    await expect(overviewRow(page)).toBeVisible({ timeout: 20_000 });
    // With their overviews' marks, once the repository's are read.
    for (const { number } of [stack1, stack2]) {
      await expect(rowOf(page, number)).toContainText(/Merged/);
      await expect(rowOf(page, number).getByRole('img', { name: /^Overview/ })).toBeVisible({
        timeout: 20_000,
      });
    }
    await expect(rowOf(page, stack2.number)).toHaveAttribute('aria-current', 'true');
    // Nothing is offered of it, and no note says any of it is still being checked.
    await expect(stack.getByRole('button', { name: /^Convert/ })).toHaveCount(0);
    await expect(stack.getByRole('note')).toHaveCount(0);

    await page.keyboard.press('g');
    await page.keyboard.press('s');
    await expect(overviewView(page).locator('[data-lo-byline]')).toContainText('Stack overview');
    const layers = article(page).getByRole('list', { name: 'Layers' });
    await expect(layers.getByRole('listitem')).toHaveCount(2);
    await expect(layers.locator(`[data-key="${stack1.number}"]`)).toContainText(
      /Merged.*Keeps the first layer's notes\./,
    );
    await expect(layers.locator(`[data-key="${stack2.number}"]`)).toContainText(
      "Keeps the second layer's notes.",
    );
    // The bottom layer's file, in the diff of them both.
    const code = article(page).locator('[data-lo-excerpt]');
    await expect(code).toBeVisible();
    await code.click();
    await article(page).getByRole('button', { name: 'Go to code' }).click();
    await expect(page.getByRole('region', { name: /^Layers \d/ })).toContainText(
      new RegExp(`\\b1–2\\b.*#${stack1.number} .*#${stack2.number} `),
      { timeout: 20_000 },
    );
    await expect(page.getByRole('region', { name: 'Files' })).toContainText('stack-1');
  });
});
