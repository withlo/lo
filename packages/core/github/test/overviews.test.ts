// A pull request's overview from GitHub's REST API: its ref watched with an ETag, the commit it
// holds and that commit's files, raw, recorded from rozed-dev/e2e#80's; which pull requests in
// rozed-dev/e2e have one; and the overview workflow's file.

import { createHash } from 'node:crypto';

import { Replay, replayFetch } from '@lo/testing';
import { describe, expect, test } from 'vitest';

import { GithubClient } from '../src/client.ts';
import { GithubError } from '../src/errors.ts';
import {
  blobBytes,
  commitSummary,
  fileBytes,
  keptOverviewRef,
  keptStackOverviewRef,
  matchingRefsPath,
  MAX_POLL_INTERVAL,
  overviewRef,
  overviewRefCommits,
  overviewRefNumbers,
  pollInterval,
  readOverviewRef,
  readOverviewRefCommits,
  readOverviewRefNumbers,
  readRef,
  stackOverviewRef,
  watchOverviewRef,
  watchRef,
  WORKFLOW_LIMIT,
  workflowFile,
} from '../src/overviews.ts';
import { RepoRef } from '../src/refs.ts';
import { Token } from '../src/token.ts';
import { repoTree } from '../src/trees.ts';
import { E2E_OVERVIEW } from './scenarios/overviews.ts';

const E2E = new RepoRef('rozed-dev', 'e2e');

const signedIn = (fetch: typeof globalThis.fetch) =>
  new GithubClient({ fetch, token: new Token('gho_FAKE') });

/** What's read of the overview workflow's file where GitHub answers `json`, with `status`. */
function workflowFrom(json: unknown, status = 200) {
  return workflowFile(
    signedIn(async (input, init) => {
      expect(new Request(input, init).url).toBe(
        'https://api.github.com/repos/rozed-dev/e2e/contents/.github/workflows/lo-overview.yml',
      );
      return Response.json(json, { status });
    }),
    E2E,
  );
}

/** The ID git gives a blob of `bytes`. */
function blobId(bytes: Uint8Array): string {
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

describe('the ref', () => {
  test('holds the overview, and costs nothing to ask again while it holds the same', async () => {
    const fetch = replayFetch('rest_overview_refs_e2e');
    const client = signedIn(fetch);
    const first = await watchOverviewRef(client, E2E, 80, undefined);
    expect(first).toEqual({
      notModified: false,
      value: { kind: 'commit', sha: E2E_OVERVIEW.commit },
      etag: expect.stringMatching(/^W\/"[0-9a-f]{64}"$/),
      // GitHub asks to be asked no more often than every 5 minutes.
      pollInterval: 300,
    });
    if (first.notModified) throw new Error('unreachable');
    expect(await watchOverviewRef(client, E2E, 80, first.etag)).toEqual({ notModified: true });
    expect(fetch.seen.map(({ url }) => url)).toEqual([
      'https://api.github.com/repos/rozed-dev/e2e/git/matching-refs/lo/pr/80',
      'https://api.github.com/repos/rozed-dev/e2e/git/matching-refs/lo/pr/80',
    ]);
    expect(fetch.seen[1]?.headers.get('if-none-match')).toBe(first.etag);
  });

  test("counts only the pull request's own ref, never another it starts", async () => {
    const client = signedIn(replayFetch('rest_overview_refs_e2e'));
    // #8's ref starts #80's, which GitHub lists.
    const eight = await watchOverviewRef(client, E2E, 8, undefined);
    expect(eight).toMatchObject({ notModified: false, value: { kind: 'none' } });
    const nine = await watchOverviewRef(client, E2E, 9, undefined);
    expect(nine).toMatchObject({ notModified: false, value: { kind: 'none' } });
    // An empty answer has an ETag too, so a pull request without an overview is watched free.
    if (nine.notModified || nine.etag === undefined) throw new Error('no ETag for an empty list');
    expect(await watchOverviewRef(client, E2E, 9, nine.etag)).toEqual({ notModified: true });
  });

  test("of a pull request that doesn't exist holds none; of a repository that doesn't, isn't found", async () => {
    // A tab reads its overview's ref as it opens, before it knows whether its pull request exists.
    const client = signedIn(replayFetch('rest_overview_refs_missing_e2e'));
    const none = await watchOverviewRef(client, E2E, 9999, undefined);
    expect(none).toMatchObject({ notModified: false, value: { kind: 'none' } });
    if (none.notModified || none.etag === undefined) throw new Error('no ETag for an empty list');
    expect(await watchOverviewRef(client, E2E, 9999, none.etag)).toEqual({ notModified: true });
    await expect(
      watchOverviewRef(client, new RepoRef('rozed-dev', 'gone'), 1, undefined),
    ).rejects.toMatchObject({ detail: { kind: 'notFound' } });
  });

  test('that holds a tag, a tree or a blob holds no overview', () => {
    const sha = 'a'.repeat(40);
    for (const type of ['tag', 'tree', 'blob']) {
      const answer = [{ ref: overviewRef(5), object: { sha, type } }];
      expect(readOverviewRef(5)(answer)).toEqual({ kind: 'other', type, sha });
    }
  });

  test("refuses an answer that isn't GitHub's, or names no object", () => {
    const read = readOverviewRef(5);
    expect(() => read({})).toThrow(GithubError);
    expect(() =>
      read([{ ref: 'refs/lo/pr/5', object: { sha: '../../user', type: 'commit' } }]),
    ).toThrow("isn't an object's ID");
    expect(() => read([{ ref: 'refs/lo/pr/5' }])).toThrow(GithubError);
  });

  test("reads how long GitHub's x-poll-interval asks to wait, within bounds", () => {
    expect(pollInterval('300')).toBe(300);
    expect(pollInterval(' 60 ')).toBe(60);
    expect(pollInterval('999999999')).toBe(MAX_POLL_INTERVAL);
    for (const header of [undefined, '', '0', '-5', '1.5', '5 minutes', '1e3']) {
      expect(pollInterval(header)).toBeUndefined();
    }
  });

  test("refuses a number that isn't a pull request's", () => {
    expect(() => watchOverviewRef(signedIn(fetch), E2E, 0, undefined)).toThrow(RangeError);
    expect(() => watchOverviewRef(signedIn(fetch), E2E, 1.5, undefined)).toThrow(RangeError);
  });
});

describe('other refs Lo reads', () => {
  test("are a fork's overview's copy, a stack's overview and its copy, by their numbers", () => {
    expect(keptOverviewRef(5)).toBe('refs/lo/kept/pr/5');
    expect(stackOverviewRef(12)).toBe('refs/lo/stack/12');
    expect(keptStackOverviewRef(12)).toBe('refs/lo/kept/stack/12');
    for (const make of [keptOverviewRef, stackOverviewRef, keptStackOverviewRef]) {
      expect(() => make(0)).toThrow(RangeError);
      expect(() => make(1.5)).toThrow(RangeError);
    }
  });

  test('are asked for by the refs they start, and only under refs/lo/', () => {
    expect(matchingRefsPath(E2E, 'refs/lo/terms')).toBe(
      '/repos/rozed-dev/e2e/git/matching-refs/lo/terms',
    );
    expect(matchingRefsPath(E2E, keptOverviewRef(80))).toBe(
      '/repos/rozed-dev/e2e/git/matching-refs/lo/kept/pr/80',
    );
    for (const ref of ['refs/heads/main', 'refs/lo', 'refs/lo/', 'refs/lo/../x', 'refs/lo/a b']) {
      expect(() => matchingRefsPath(E2E, ref)).toThrow(RangeError);
    }
  });

  test('count only the ref itself, never another it starts', () => {
    const sha = 'a'.repeat(40);
    const answer = [
      { ref: 'refs/lo/terms2', object: { sha, type: 'commit' } },
      { ref: 'refs/lo/terms/old', object: { sha, type: 'commit' } },
    ];
    expect(readRef('refs/lo/terms')(answer)).toEqual({ kind: 'none' });
    expect(
      readRef('refs/lo/terms')([
        ...answer,
        { ref: 'refs/lo/terms', object: { sha, type: 'commit' } },
      ]),
    ).toEqual({ kind: 'commit', sha });
  });

  test('are watched with an ETag, which costs nothing while they hold the same', async () => {
    const etag = 'W/"abc"';
    const seen: Request[] = [];
    const client = signedIn(async (input, init) => {
      const request = new Request(input, init);
      seen.push(request);
      if (request.headers.get('if-none-match') === etag) {
        return new Response(null, { status: 304, headers: { etag } });
      }
      return Response.json(
        [{ ref: 'refs/lo/terms', object: { sha: 'b'.repeat(40), type: 'commit' } }],
        { headers: { etag, 'x-poll-interval': '300' } },
      );
    });
    expect(await watchRef(client, E2E, 'refs/lo/terms', undefined)).toEqual({
      notModified: false,
      value: { kind: 'commit', sha: 'b'.repeat(40) },
      etag,
      pollInterval: 300,
    });
    expect(await watchRef(client, E2E, 'refs/lo/terms', etag)).toEqual({
      notModified: true,
      pollInterval: undefined,
    });
    expect(seen.map(({ url }) => url)).toEqual([
      'https://api.github.com/repos/rozed-dev/e2e/git/matching-refs/lo/terms',
      'https://api.github.com/repos/rozed-dev/e2e/git/matching-refs/lo/terms',
    ]);
  });
});

describe("a repository's overviews", () => {
  test('are the pull requests with a ref, and cost nothing to ask about again while the same', async () => {
    const fetch = replayFetch('rest_overview_ref_numbers_e2e');
    const client = signedIn(fetch);
    const first = await overviewRefNumbers(client, E2E, undefined);
    expect(first).toEqual({
      numbers: [79, 80, 81, 83],
      etag: expect.stringMatching(/^W\/"[0-9a-f]{64}"$/),
    });
    const again = await overviewRefNumbers(client, E2E, first);
    expect(again).toEqual(first);
    // A copy, so changing one leaves the other.
    expect(again).not.toBe(first);
    expect(fetch.seen.map(({ url }) => url)).toEqual([
      'https://api.github.com/repos/rozed-dev/e2e/git/matching-refs/lo/pr/',
      'https://api.github.com/repos/rozed-dev/e2e/git/matching-refs/lo/pr/',
    ]);
    expect(fetch.seen.map(({ headers }) => headers.get('if-none-match'))).toEqual([
      null,
      first.etag,
    ]);
  });

  test("of a repository that doesn't exist aren't found", async () => {
    const client = signedIn(replayFetch('rest_overview_ref_numbers_e2e'));
    await expect(
      overviewRefNumbers(client, new RepoRef('rozed-dev', 'gone'), undefined),
    ).rejects.toMatchObject({ detail: { kind: 'notFound' } });
  });

  test("count only refs named exactly as a pull request's overview is", () => {
    const sha = 'a'.repeat(40);
    const refs = [
      'refs/lo/pr/12',
      'refs/lo/pr/7',
      // Another ref under a pull request's, a number written another way, and no number.
      'refs/lo/pr/80/old',
      'refs/lo/pr/080',
      'refs/lo/pr/0',
      'refs/lo/pr/-3',
      'refs/lo/pr/1e3',
      'refs/lo/pr/ 5',
      'refs/lo/pr/',
      'refs/lo/pr/x',
      // More than a number can be.
      'refs/lo/pr/9007199254740993',
      // Refs that only look like one.
      'refs/lo/prs/4',
      'refs/heads/lo/pr/6',
      'lo/pr/9',
    ];
    const answer = refs.map((ref) => ({ ref, object: { sha, type: 'commit' } }));
    expect(readOverviewRefNumbers(answer)).toEqual([7, 12]);
    expect(readOverviewRefNumbers([])).toEqual([]);
  });

  test('leave out a ref that holds a tag, a tree or a blob', () => {
    const sha = 'b'.repeat(40);
    const answer = [
      { ref: overviewRef(1), object: { sha, type: 'commit' } },
      ...['tag', 'tree', 'blob'].map((type, index) => ({
        ref: overviewRef(index + 2),
        object: { sha, type },
      })),
    ];
    expect(readOverviewRefNumbers(answer)).toEqual([1]);
  });

  test("say the commit each pull request's overview's ref holds", async () => {
    const [a, b] = ['a'.repeat(40), 'b'.repeat(40)];
    const answer = [
      { ref: overviewRef(12), object: { sha: a, type: 'commit' } },
      { ref: 'refs/lo/pr/12/old', object: { sha: b, type: 'commit' } },
      { ref: overviewRef(3), object: { sha: b, type: 'commit' } },
      { ref: overviewRef(4), object: { sha: a, type: 'tag' } },
    ];
    expect([...readOverviewRefCommits(answer)]).toEqual([
      [12, a],
      [3, b],
    ]);
    const etag = 'W/"one"';
    const client = signedIn(async (input, init) => {
      const request = new Request(input, init);
      if (request.headers.get('if-none-match') === etag) {
        return new Response(null, { status: 304, headers: { etag } });
      }
      return Response.json(answer, { headers: { etag } });
    });
    const first = await overviewRefCommits(client, E2E, undefined);
    expect(first).toEqual({
      commits: new Map([
        [12, a],
        [3, b],
      ]),
      etag,
    });
    const again = await overviewRefCommits(client, E2E, first);
    expect(again).toEqual(first);
    expect(again.commits).not.toBe(first.commits);
  });

  test("refuse an answer that isn't GitHub's", () => {
    expect(() => readOverviewRefNumbers({})).toThrow(GithubError);
    expect(() => readOverviewRefNumbers([{ object: {} }])).toThrow(GithubError);
    expect(() =>
      readOverviewRefNumbers([
        { ref: 'refs/lo/pr/5', object: { sha: '../../user', type: 'commit' } },
      ]),
    ).toThrow("isn't an object's ID");
    expect(() => readOverviewRefNumbers([{ ref: 'refs/lo/pr/5' }])).toThrow(GithubError);
  });

  test('a 304 to a list never read is an error, not a list', async () => {
    const fetch = replayFetch(
      new Replay('unasked', [
        {
          request: {
            method: 'GET',
            url: 'https://api.github.com/repos/rozed-dev/e2e/git/matching-refs/lo/pr/',
          },
          response: { status: 304, headers: { etag: 'W/"x"' } },
        },
      ]),
    );
    await expect(overviewRefNumbers(signedIn(fetch), E2E, undefined)).rejects.toMatchObject({
      detail: { kind: 'inconsistent' },
    });
  });
});

describe('the commit', () => {
  test('says who wrote it, by their login and name, and when', async () => {
    const fetch = replayFetch('rest_overview_e2e');
    expect(await commitSummary(signedIn(fetch), E2E, E2E_OVERVIEW.commit)).toEqual({
      sha: E2E_OVERVIEW.commit,
      tree: E2E_OVERVIEW.tree,
      login: 'rozed-bot',
      name: 'rozed-bot',
      committedAt: Date.parse('2026-11-11T09:30:00Z'),
    });
  });

  test('has no login when GitHub maps the author to no account', async () => {
    const answer = {
      sha: E2E_OVERVIEW.commit,
      author: null,
      commit: {
        author: { name: 'A. Writer', date: '2026-11-11T09:00:00Z' },
        committer: { name: 'A. Writer', date: '2026-11-11T09:30:00Z' },
        tree: { sha: E2E_OVERVIEW.tree },
      },
    };
    const client = signedIn(async () => Response.json(answer));
    expect(await commitSummary(client, E2E, E2E_OVERVIEW.commit)).toMatchObject({
      login: undefined,
      name: 'A. Writer',
      committedAt: Date.parse('2026-11-11T09:30:00Z'),
    });
  });

  test('lists its files with their sizes, and its folders, by its own ID', async () => {
    const tree = await repoTree(
      signedIn(replayFetch('rest_overview_e2e')),
      E2E,
      E2E_OVERVIEW.commit,
    );
    // GitHub names the tree by what was asked for: the commit.
    expect(tree.sha).toBe(E2E_OVERVIEW.commit);
    expect(tree.truncated).toBe(false);
    expect(tree.items.map(({ path, type, size }) => ({ path, type, size }))).toEqual([
      { path: 'artifact.md', type: 'blob', size: 2016 },
      { path: 'figures', type: 'tree', size: undefined },
      { path: 'figures/flow.svg', type: 'blob', size: 1389 },
    ]);
  });
});

describe('a blob', () => {
  test('comes raw, as the bytes its ID names', async () => {
    const fetch = replayFetch('rest_overview_e2e');
    const client = signedIn(fetch);
    const artifact = await blobBytes(client, E2E, E2E_OVERVIEW.artifact);
    const figure = await blobBytes(client, E2E, E2E_OVERVIEW.figure);
    expect(blobId(artifact)).toBe(E2E_OVERVIEW.artifact);
    expect(blobId(figure)).toBe(E2E_OVERVIEW.figure);
    expect(new TextDecoder().decode(artifact)).toMatch(/^---\nformat: 1\npr: 80\n/);
    expect(fetch.seen.map(({ headers }) => headers.get('accept'))).toEqual([
      'application/vnd.github.raw+json',
      'application/vnd.github.raw+json',
    ]);
  });

  test("is asked for only by an object's ID", async () => {
    await expect(blobBytes(signedIn(fetch), E2E, 'HEAD')).rejects.toThrow("isn't an object's ID");
  });

  test('comes by its path in a commit too, as the bytes the tree’s ID names', async () => {
    const fetch = replayFetch('rest_overview_e2e');
    const { commit, artifact } = E2E_OVERVIEW;
    const bytes = await fileBytes(signedIn(fetch), E2E, commit, 'artifact.md');
    expect(bytes && blobId(bytes)).toBe(artifact);
  });

  test('is nothing where GitHub gives no bytes by a path: past 1 MB, or a folder', async () => {
    const answers: Record<string, unknown> = {
      'large%20one.md': { type: 'file', size: 2 ** 21, encoding: 'none', content: '' },
      figures: [{ type: 'file', name: 'a.svg' }],
    };
    const asked: string[] = [];
    const client = signedIn(async (input) => {
      const { pathname, search } = new URL(new Request(input).url);
      asked.push(`${pathname}${search}`);
      return Response.json(answers[pathname.split('/').at(-1) ?? '']);
    });
    const { commit } = E2E_OVERVIEW;
    expect(await fileBytes(client, E2E, commit, 'large one.md')).toBeUndefined();
    expect(await fileBytes(client, E2E, commit, 'figures')).toBeUndefined();
    expect(asked).toEqual([
      `/repos/rozed-dev/e2e/contents/large%20one.md?ref=${commit}`,
      `/repos/rozed-dev/e2e/contents/figures?ref=${commit}`,
    ]);
  });
});

describe("the overview workflow's file", () => {
  const text = "# Lo’s, in a line longer than GitHub's lines of base64 are\nname: lo-overview\n";
  const lines = Buffer.from(text).toString('base64').replace(/.{60}/g, '$&\n');
  const file = { type: 'file', encoding: 'base64', size: Buffer.byteLength(text), content: lines };

  test('is its text, or none where the default branch has none', async () => {
    expect(await workflowFrom(file)).toEqual({ kind: 'file', text });
    expect(await workflowFrom({ message: 'Not Found', status: '404' }, 404)).toEqual({
      kind: 'none',
    });
  });

  test('is read only from a file, and no larger than Lo reads', async () => {
    const other = { kind: 'other' };
    expect(await workflowFrom([file])).toEqual(other);
    expect(await workflowFrom({ ...file, type: 'symlink' })).toEqual(other);
    expect(await workflowFrom({ ...file, size: WORKFLOW_LIMIT + 1 })).toEqual(other);
    await expect(workflowFrom({ ...file, content: 'not base64!' })).rejects.toThrow('base64');
  });

  test("isn't none where GitHub doesn't say", async () => {
    await expect(workflowFrom({ message: 'Server Error' }, 500)).rejects.toThrow(GithubError);
  });
});
