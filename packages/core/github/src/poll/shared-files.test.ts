import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { GithubClient, type RequestGate } from '../client.ts';
import {
  earlyFilesPage,
  readPullFiles,
  type FilesPage,
  type PullFiles,
  type ReadFiles,
} from '../files.ts';
import { PullRef } from '../refs.ts';
import { RequestQueue } from './queue.ts';
import {
  BEGUN_KEPT_FOR,
  FilesUnwanted,
  MOST_BEGUN_AGAIN,
  PULL_FILES_KEPT_FOR,
  SharedPullFiles,
} from './shared-files.ts';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const PULL = new PullRef('octo', 'repo', 1);
const LIMITS: ReadFiles = { maxPages: 3, keepRequests: 0 };

/** A made-up read of the files: `pages` requests of 100 ms each, through the gate, logged. */
function pagesRead(pages: number, log: string[]) {
  return async (_pull: PullRef, _limits: ReadFiles, gate: RequestGate): Promise<PullFiles> => {
    for (let page = 1; page <= pages; page++) {
      const release = await gate(false);
      try {
        log.push(`files ${page}`);
        await new Promise((resolve) => setTimeout(resolve, 100));
      } finally {
        release();
      }
    }
    return { files: [], head: undefined, named: false, cutShort: undefined, etags: [] };
  };
}

test('a pull requests files are read once for everyone who asks, and kept a while', async () => {
  const log: string[] = [];
  const shared = new SharedPullFiles(pagesRead(2, log));
  const wanted = { wanted: () => true };
  const both = Promise.all([
    shared.read(PULL, 'abc', LIMITS, wanted),
    shared.read(PULL, 'abc', LIMITS, wanted),
  ]);
  await vi.advanceTimersByTimeAsync(300);
  const [diff, tree] = await both;
  expect(tree).toBe(diff);
  expect(await shared.read(PULL, 'abc', LIMITS, wanted)).toBe(diff);
  // Another head is read afresh, and so is this one once it's been kept long enough.
  void shared.read(PULL, 'def', LIMITS, wanted);
  await vi.advanceTimersByTimeAsync(PULL_FILES_KEPT_FOR);
  void shared.read(PULL, 'abc', LIMITS, wanted);
  await vi.advanceTimersByTimeAsync(300);
  expect(log).toEqual(['files 1', 'files 2', 'files 1', 'files 2', 'files 1', 'files 2']);
});

test('a pull requests files read nothing more once nobody wants them, and the next ask reads again', async () => {
  const log: string[] = [];
  const shared = new SharedPullFiles(pagesRead(3, log));
  let wanted = true;
  const first = shared.read(PULL, 'abc', LIMITS, { wanted: () => wanted }).catch((error) => error);
  await vi.advanceTimersByTimeAsync(50);
  // The tab closed, or another head is on screen, as the first page is read.
  wanted = false;
  await vi.advanceTimersByTimeAsync(500);
  expect(await first).toBeInstanceOf(FilesUnwanted);
  expect(log).toEqual(['files 1']);
  const again = shared.read(PULL, 'abc', LIMITS, { wanted: () => true });
  await vi.advanceTimersByTimeAsync(500);
  await again;
  expect(log).toEqual(['files 1', 'files 1', 'files 2', 'files 3']);
});

test('a pull requests files go ahead of background reads while someone who wants them waits on them', async () => {
  const log: string[] = [];
  const queue = new RequestQueue(0);
  const shared = new SharedPullFiles(pagesRead(2, log), queue);
  const background = async (name: string) => {
    const done = await queue.gate('background')(false);
    log.push(name);
    await new Promise((resolve) => setTimeout(resolve, 300));
    done();
  };
  for (const name of ['a', 'b', 'c']) void background(name);
  let onScreen = false;
  void shared.read(PULL, 'abc', LIMITS, {
    wanted: () => true,
    priority: () => (onScreen ? 'foreground' : 'background'),
  });
  await vi.advanceTimersByTimeAsync(200);
  expect(log).toEqual(['a']);
  // Its tab comes on screen, which the next request to come or go finds.
  onScreen = true;
  await vi.advanceTimersByTimeAsync(1000);
  expect(log.toSorted()).toEqual(['a', 'b', 'c', 'files 1', 'files 2']);
  // Both pages go while the second is read, and neither waits for the third.
  expect(log.at(-1)).toBe('c');
});

test('a pull requests files go at once when someone who waits on them asks too', async () => {
  const log: string[] = [];
  const queue = new RequestQueue(0);
  const shared = new SharedPullFiles(pagesRead(1, log), queue);
  void queue.gate('background')(false);
  void shared.read(PULL, 'abc', LIMITS, { wanted: () => true });
  await vi.advanceTimersByTimeAsync(0);
  expect(log).toEqual([]);
  void shared.read(PULL, 'abc', LIMITS, { wanted: () => true, priority: 'foreground' });
  await vi.advanceTimersByTimeAsync(0);
  expect(log).toEqual(['files 1']);
});

test('a first page nobody can use is let go of, and the files are read as ever', async () => {
  const log: string[] = [];
  const page = { files: [], next: undefined, last: undefined, etag: undefined };
  const reads = (first: () => Promise<FilesPage>) => {
    const given: unknown[] = [];
    const shared = new SharedPullFiles(
      async (_pull, _limits, _gate, _head, begun = []) => {
        given.push(...(await Promise.all(begun)));
        return { files: [], head: undefined, named: false, cutShort: undefined, etags: [] };
      },
      undefined,
      async (_pull, _limits, gate) => {
        (await gate(false))();
        log.push('first page');
        return first();
      },
    );
    return { shared, given };
  };
  const wanted = { wanted: () => true };
  // GitHub couldn't be reached, or it doesn't say which head it's at.
  for (const first of [() => Promise.reject(new Error('offline')), () => Promise.resolve(page)]) {
    const { shared, given } = reads(first);
    shared.begin(PULL, LIMITS, wanted);
    await shared.read(PULL, 'abc', LIMITS, wanted);
    expect(given).toEqual([undefined]);
  }
  expect(log.splice(0)).toEqual(['first page', 'first page']);
  // The tab closed before its turn: it never goes.
  const { shared } = reads(() => Promise.resolve(page));
  shared.begin(PULL, LIMITS, { wanted: () => false });
  await vi.advanceTimersByTimeAsync(0);
  expect(log).toEqual([]);
  // One of the head asked for is used, but only so long after it came: its base may have moved.
  const file = { filename: 'a', status: 'added' as const, additions: 1, deletions: 0, changes: 1 };
  const found = { ...page, files: [{ ...file, contents_url: 'https://a.test/a?ref=abc' }] };
  for (const [after, given] of [
    [BEGUN_KEPT_FOR - 1, [found]],
    [BEGUN_KEPT_FOR, []],
  ] as const) {
    const late = reads(() => Promise.resolve(found));
    late.shared.begin(PULL, LIMITS, wanted);
    await vi.advanceTimersByTimeAsync(after);
    await late.shared.read(PULL, 'abc', LIMITS, wanted);
    expect(late.given).toEqual(given);
  }
});

/** A page on which every file is deleted: its links name the base, so it's the same at any head. */
const GONE = 'gone';

/**
 * A GitHub that lists #1's files a page for each of `pages`, the head it's at or {@link GONE}, and
 * what it was asked for, in order: a page, `still` where its ETag said it's as it was. It answers
 * 100 ms after it's asked, with what it was then.
 */
function listing(...pages: string[]) {
  const github = { pages, asked: [] as string[], etags: true, refuses: [] as number[] };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const { url, headers } = new Request(input, init);
    const page = Number(new URL(url).searchParams.get('page') ?? 1);
    const at = github.pages[page - 1];
    const etag = `"${at} ${page}"`;
    const still = headers.get('if-none-match') === etag;
    github.asked.push(still ? `${page} still` : String(page));
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (github.refuses.includes(page)) {
      const message = 'You have exceeded a secondary rate limit.';
      return Response.json({ message }, { status: 403, headers: { 'retry-after': '60' } });
    }
    if (still) return new Response(null, { status: 304, headers: { etag } });
    const file = {
      filename: `${at} ${page}`,
      status: at === GONE ? 'removed' : 'modified',
      additions: 1,
      deletions: 1,
      changes: 2,
      contents_url: `https://api.github.com/repos/octo/repo/contents/a?ref=${at}`,
    };
    return Response.json(at === undefined ? [] : [file], {
      headers: github.etags ? { etag } : {},
    });
  };
  const client = new GithubClient({ fetch });
  const shared = new SharedPullFiles(
    // The head's own count of files, as the poller has it.
    (pull, limits, gate, _head, begun) =>
      readPullFiles(client.gated(gate), pull, limits, github.pages.length * 100, begun),
    new RequestQueue(0),
    (pull, limits, gate, page, etag) =>
      earlyFilesPage(client.gated(gate), pull, limits, page, etag),
  );
  const asker = { wanted: () => true, priority: 'foreground' } as const;
  const limits = { ...LIMITS, maxPages: 30 };
  return {
    github,
    /** Asks for the files again, as a refresh does, and what that asked GitHub for. */
    again: async (): Promise<string[]> => {
      shared.beginAgain(PULL, limits, asker);
      await vi.advanceTimersByTimeAsync(100);
      return github.asked.splice(0);
    },
    /** The files at `head`, by name, and what they took. */
    read: async (head: string): Promise<{ names: string[]; asked: string[] }> => {
      const read = shared.read(PULL, head, limits, asker);
      await vi.advanceTimersByTimeAsync(300);
      const names = (await read).files.map(({ filename }) => filename);
      return { names, asked: github.asked.splice(0) };
    },
    shared,
  };
}

test('files asked for again before the head is known cost nothing without a push', async () => {
  const { github, again, read } = listing('one', 'one', 'one');
  // Nothing tells whether files Lo hasn't read have changed.
  expect(await again()).toEqual([]);
  expect(await read('one')).toMatchObject({ asked: ['1', '2', '3'] });
  expect(await again()).toEqual(['1 still', '2 still', '3 still']);
  // A refresh right after it, with a push in between: the files come as early.
  github.pages = ['two', 'two', 'two'];
  expect(await again()).toEqual(['1', '2', '3']);
  // Nobody reads them, and asked again while they may still be used, they aren't asked for twice.
  expect(await again()).toEqual([]);
  await vi.advanceTimersByTimeAsync(BEGUN_KEPT_FOR);
  expect(await again()).toEqual(['1 still', '2 still', '3 still']);
});

test.each([
  ['a push before it', ['two', 'two', 'two'], ['1', '2', '3'], []],
  ['a push between two pages', ['one', 'two', 'two'], ['1 still', '2', '3'], ['1']],
  ['a page that names no head', ['two', GONE, 'two'], ['1', '2', '3'], ['2']],
  ['a push that adds a page', ['two', 'two', 'two', 'two'], ['1', '2', '3'], ['4']],
  ['a push that takes two away', ['two'], ['1', '2', '3'], []],
])(
  'files asked for again before the head is known are all of the one shown: %s',
  async (_, pages, asked, more) => {
    const { github, again, read } = listing('one', 'one', 'one');
    await read('one');
    github.pages = pages;
    expect(await again()).toEqual(asked);
    const now = pages.map((at) => (at === GONE ? GONE : 'two'));
    github.pages = now;
    const names = now.map((at, page) => `${at} ${page + 1}`);
    expect(await read('two')).toEqual({ names, asked: more });
  },
);

test('a page of deleted files alone is asked for in full after a push, though it’s as it was', async () => {
  const { github, again, read } = listing('one', GONE);
  await read('one');
  github.pages = ['two', GONE];
  expect(await again()).toEqual(['1', '2 still']);
  expect(await read('two')).toEqual({ names: ['two 1', 'gone 2'], asked: ['2'] });
});

test('pages of a push the tab hasn’t heard of aren’t put with those of the one it has', async () => {
  const { github, again, shared, read } = listing('one', 'one');
  await read('one');
  github.pages = ['two', 'three'];
  await again();
  github.pages = ['three', 'three'];
  const asker = { wanted: () => true };
  const reading = shared.read(PULL, 'two', LIMITS, asker).catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(300);
  expect(await reading).toMatchObject({ detail: { kind: 'inconsistent' } });
  expect(github.asked.splice(0)).toEqual(['2']);
  // What failed leaves nothing to ask by.
  expect(await again()).toEqual([]);
});

test('files GitHub lists at another head than the one asked for are asked for again', async () => {
  const { github, read } = listing('two');
  expect(await read('one')).toEqual({ names: ['two 1'], asked: ['1'] });
  github.pages = ['one'];
  expect(await read('one')).toEqual({ names: ['one 1'], asked: ['1'] });
  expect(await read('one')).toEqual({ names: ['one 1'], asked: [] });
});

test('files GitHub refused before the head was known aren’t asked for again, and say so', async () => {
  const { github, again, shared, read } = listing('one', 'one');
  await read('one');
  github.pages = ['two', 'two'];
  github.refuses = [1, 2];
  expect(await again()).toEqual(['1', '2']);
  const refused = shared.read(PULL, 'two', LIMITS, { wanted: () => true });
  await expect(refused).rejects.toMatchObject({ detail: { kind: 'rateLimited' } });
  expect(github.asked).toEqual([]);
});

test('a page GitHub refused before the head was known is of no matter where a push took it away', async () => {
  const { github, again, read } = listing('one', 'one');
  await read('one');
  github.pages = ['two'];
  github.refuses = [2];
  expect(await again()).toEqual(['1', '2']);
  expect(await read('two')).toEqual({ names: ['two 1'], asked: [] });
});

test('files are asked for again only once they’re in, and not where they’re many', async () => {
  const { github, again, read, shared } = listing('one');
  void shared.read(PULL, 'one', LIMITS, { wanted: () => true });
  expect(await again()).toEqual(['1']);
  expect(await again()).toEqual(['1 still']);
  for (const [count, asks] of [
    [MOST_BEGUN_AGAIN, MOST_BEGUN_AGAIN],
    [MOST_BEGUN_AGAIN + 1, 0],
  ] as const) {
    const many = listing(...Array.from({ length: count }, () => 'one'));
    await many.read('one');
    expect(await many.again()).toHaveLength(asks);
  }
  expect(await read('one')).toMatchObject({ asked: [] });
  // Without an ETag it would be a request.
  github.etags = false;
  await read('two');
  expect(await again()).toEqual([]);
});
