/** What changed among a repository's pull requests, as its two lists of them say (`repoChanges`). */

import { expect, test } from 'vitest';

import { repoChanges, type ChangesMark } from '../src/changes.ts';
import { GithubClient } from '../src/client.ts';
import { RepoRef } from '../src/refs.ts';
import { Token } from '../src/token.ts';

const REPO = new RepoRef('o', 'r');
const NOW = Date.parse('2026-12-01T12:00:00Z');
const MINUTE = 60_000;

/** A pull request as GitHub's list has it, which changed `ago` milliseconds before {@link NOW}. */
function pull(
  number: number,
  ago: number,
  more: { sha?: string; merged?: boolean; fork?: boolean } = {},
) {
  const at = new Date(NOW - ago).toISOString();
  return {
    node_id: `P${number}`,
    number,
    title: 'Title',
    draft: false,
    state: more.merged ? 'closed' : 'open',
    merged_at: more.merged ? at : null,
    merge_commit_sha: 'merge',
    updated_at: at,
    head: { ref: `b${number}`, sha: more.sha ?? 'one', repo: more.fork ? null : { id: 1 } },
    base: { ref: 'main', sha: 'base', repo: { id: 1 } },
  };
}

/** A GitHub stack of the pull requests `layers`, those in `merged` merged. */
function stack(number: number, layers: readonly number[], merged: readonly number[] = []) {
  return {
    number,
    node_id: `S${number}`,
    base: { ref: 'main' },
    open: merged.length < layers.length,
    pull_requests: layers.map((layer) => ({
      number: layer,
      state: merged.includes(layer) ? 'closed' : 'open',
      draft: false,
      merged_at: merged.includes(layer) ? '2026-12-01T11:00:00Z' : null,
      head: { ref: `b${layer}`, sha: 'one' },
    })),
  };
}

/** GitHub's two lists as a test changes them. */
class Lists {
  pulls: object[] = [];
  /** Nothing where GitHub has no Stacks API. */
  stacks: object[] | undefined = [];
  #mark: ChangesMark | undefined;
  /** The ETag each request since the last {@link Lists.ask} sent, and what it got. */
  asked: [path: string, status: number][] = [];

  readonly #client = new GithubClient({
    token: new Token('gho_FAKE'),
    fetch: (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      const list = path.endsWith('/pulls') ? this.pulls : this.stacks;
      const etag = `"${JSON.stringify(list)?.length} ${JSON.stringify(list)}"`;
      const status = !list ? 404 : request.headers.get('if-none-match') === etag ? 304 : 200;
      this.asked.push([path.replace('/repos/o/r/', ''), status]);
      const body = status === 304 ? null : JSON.stringify(list ?? { message: 'Not Found' });
      return Promise.resolve(new Response(body, { status, headers: { etag } }));
    },
  });

  /** The numbers of those that changed since the last ask, `after` milliseconds after {@link NOW}. */
  async ask(after = 0) {
    this.asked = [];
    const { mark, pulls, stacked } = await repoChanges(this.#client, REPO, this.#mark, NOW + after);
    this.#mark = mark;
    return { pulls: pulls?.map(({ number }) => number), stacked };
  }
}

const NOTHING = { pulls: [], stacked: [] };

test('what changed is what the list says differently, and an unchanged list is a free answer', async () => {
  const lists = new Lists();
  lists.pulls = [pull(3, 5 * MINUTE), pull(2, 6 * MINUTE), pull(1, 7 * MINUTE)];
  expect(await lists.ask()).toEqual(NOTHING);
  expect(await lists.ask()).toEqual(NOTHING);
  expect(lists.asked).toEqual([
    ['pulls', 304],
    ['stacks', 304],
  ]);
  // A push, a merge and a new one, and a comment, which changes only when it was updated.
  lists.pulls = [
    pull(4, 2 * MINUTE),
    pull(1, 2 * MINUTE, { sha: 'two' }),
    pull(2, 3 * MINUTE, { merged: true }),
    pull(3, 4 * MINUTE),
  ];
  expect(await lists.ask()).toEqual({ pulls: [4, 1, 2], stacked: [] });
  expect(await lists.ask()).toEqual(NOTHING);
});

test('one that changed within the last minute is given once more, since GitHub may still say it as it was', async () => {
  const lists = new Lists();
  lists.pulls = [pull(1, 5 * MINUTE)];
  await lists.ask();
  lists.pulls = [pull(2, 10_000), pull(1, 5 * MINUTE)];
  expect((await lists.ask()).pulls).toEqual([2]);
  expect((await lists.ask(30_000)).pulls).toEqual([2]);
  // Asked in full each time meanwhile, so one that shows late isn't missed.
  expect(lists.asked[0]).toEqual(['pulls', 200]);
  lists.pulls = [pull(2, 10_000), pull(3, 40_000), pull(1, 5 * MINUTE)];
  expect((await lists.ask(MINUTE)).pulls).toEqual([2, 3]);
  expect(await lists.ask(2 * MINUTE)).toEqual(NOTHING);
  expect(lists.asked[0]).toEqual(['pulls', 304]);
});

test('when more changed than the list has, any may have', async () => {
  const many = (sha: string, ago: number, count: number) =>
    Array.from({ length: count }, (_, index) => pull(100 - index, ago + index, { sha }));
  const lists = new Lists();
  lists.pulls = many('one', 10 * MINUTE, 50);
  await lists.ask();
  // Those in the list go back to what was in it before.
  lists.pulls = [...many('two', 2 * MINUTE, 49), pull(1, 10 * MINUTE + MINUTE * 2)];
  expect((await lists.ask()).pulls).toHaveLength(49);
  lists.pulls = many('three', MINUTE + 1000, 50);
  expect((await lists.ask()).pulls).toBeUndefined();
});

test('those whose GitHub stack changed are given though the list says nothing of them', async () => {
  const lists = new Lists();
  lists.pulls = [pull(1, 5 * MINUTE)];
  lists.stacks = [stack(9, [1, 2])];
  await lists.ask();
  lists.stacks = [stack(10, [5, 6]), stack(9, [1, 2, 3])];
  expect(new Set((await lists.ask()).stacked)).toEqual(new Set([1, 2, 3, 5, 6]));
  // One merged, and one stack undone.
  lists.stacks = [stack(9, [1, 2, 3], [1])];
  expect(new Set((await lists.ask()).stacked)).toEqual(new Set([1, 2, 3, 5, 6]));
  expect(await lists.ask()).toEqual(NOTHING);
});

test('a GitHub without stacks has none, and isn’t asked for them again', async () => {
  const lists = new Lists();
  lists.stacks = undefined;
  expect(await lists.ask()).toEqual(NOTHING);
  expect(await lists.ask()).toEqual(NOTHING);
  expect(lists.asked.map(([path]) => path)).toEqual(['pulls']);
});
