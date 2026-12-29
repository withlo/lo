import { Replay, replayFetch, type Interaction, type Json } from '@lo/testing';
import { expect, test, vi } from 'vitest';

import { GithubClient } from './client.ts';
import { GithubError } from './errors.ts';
import {
  ALL_PAGES,
  earlyFilesPage,
  fileHead,
  filesHead,
  MAX_PAGES,
  nextLink,
  parsedPatch,
  pullFiles,
  readPullFiles,
  type FileStatus,
  type PullFile,
} from './files.ts';
import { PullRef } from './refs.ts';
import { Token } from './token.ts';

test('the next link is the one marked next', () => {
  const header =
    '<https://api.github.com/repositories/1/pulls/2/files?per_page=100&page=2>; rel="next", <https://api.github.com/repositories/1/pulls/2/files?per_page=100&page=4>; rel="last"';
  expect(nextLink(header)).toBe(
    'https://api.github.com/repositories/1/pulls/2/files?per_page=100&page=2',
  );
  const lastPage =
    '<https://api.github.com/repositories/1/pulls/2/files?page=1>; rel="prev", <https://api.github.com/repositories/1/pulls/2/files?page=1>; rel="first"';
  expect(nextLink(lastPage)).toBeUndefined();
  expect(nextLink('')).toBeUndefined();
  expect(nextLink('garbage')).toBeUndefined();
  expect(nextLink('<https://api.github.com/x?page=3>; rel="prev next"')).toBe(
    'https://api.github.com/x?page=3',
  );
});

/** A page of files at `url`, linking to the next page with `link` if there's one. */
function page(url: string, link: string | undefined, files: Json): Interaction {
  return {
    request: { method: 'GET', url },
    response: { status: 200, headers: link === undefined ? {} : { link }, body: files },
  };
}

const FIRST = 'https://api.github.com/repos/o/r/pulls/7/files?per_page=100';
const SECOND = 'https://api.github.com/repositories/9/pulls/7/files?per_page=100&page=2';
const PULL = new PullRef('o', 'r', 7);

function twoPages() {
  const next = `<${SECOND}>; rel="next", <${SECOND}>; rel="last"`;
  return replayFetch(
    new Replay('files', [
      page(FIRST, next, [
        {
          sha: '1111111111111111111111111111111111111111',
          filename: 'src/main.ts',
          status: 'modified',
          additions: 1,
          deletions: 1,
          changes: 2,
          patch: '@@ -1 +1 @@\n-old\n+new',
        },
      ]),
      page(SECOND, undefined, [
        {
          sha: '2222222222222222222222222222222222222222',
          filename: 'logo.png',
          status: 'added',
          additions: 0,
          deletions: 0,
          changes: 0,
        },
        {
          sha: '3333333333333333333333333333333333333333',
          filename: 'docs/new.md',
          previous_filename: 'docs/old.md',
          status: 'renamed',
          additions: 0,
          deletions: 0,
          changes: 0,
        },
        { filename: 'weird', status: 'something-new', additions: 0, deletions: 0, changes: 0 },
      ]),
    ]),
  );
}

const signedIn = (fetch: typeof globalThis.fetch) =>
  new GithubClient({ fetch, token: new Token('gho_FAKE') });

test('files are read from every page', async () => {
  const fetch = twoPages();
  const files = await pullFiles(signedIn(fetch), PULL);

  const summary = files.map((file) => [
    file.filename,
    file.status,
    file.patch !== undefined,
    file.previous_filename,
  ]);
  expect(summary).toEqual([
    ['src/main.ts', 'modified', true, undefined],
    ['logo.png', 'added', false, undefined],
    ['docs/new.md', 'renamed', false, 'docs/old.md'],
    ['weird', 'other', false, undefined],
  ]);
  const [modified, logo] = files;
  expect(parsedPatch(modified!)?.hunks[0]?.new).toEqual({ start: 0, end: 1 });
  expect(parsedPatch(logo!)).toBeUndefined();

  expect(fetch.seen.map((seen) => seen.url)).toEqual([FIRST, SECOND]);
  expect(fetch.seen.map((seen) => seen.headers.get('authorization'))).toEqual([
    'token gho_FAKE',
    'token gho_FAKE',
  ]);
});

test('without an account no token is sent', async () => {
  const fetch = twoPages();
  const files = await pullFiles(new GithubClient({ fetch }), PULL);
  expect(files).toHaveLength(4);
  expect(fetch.seen).toHaveLength(2);
  for (const seen of fetch.seen) {
    expect(seen.headers.get('authorization')).toBeNull();
    expect(seen.headers.get('accept')).toBe('application/vnd.github+json');
  }
});

test('a next page off githubs api is refused', async () => {
  const fetch = replayFetch(
    new Replay('files', [page(FIRST, '<https://evil.example/files?page=2>; rel="next"', [])]),
  );
  const error = await pullFiles(signedIn(fetch), PULL).catch((thrown: unknown) => thrown);
  expect(error instanceof GithubError && error.detail.kind).toBe('refusedUrl');
  expect(fetch.seen).toHaveLength(1);
});

/** What a page of a listing links to: page `to`, which is `rel` to it, as GitHub writes it. */
function linkTo(to: number, rel: 'next' | 'last'): string {
  return `<https://api.github.com/repositories/9/pulls/7/files?per_page=100&page=${to}>; rel="${rel}"`;
}

/**
 * GitHub listing `count` pages of one file each, named by its page, none after them, and the pages it
 * was asked for, in order. With `left`, that's how many requests it says are left after the first
 * page.
 */
function listing(count: number, left?: number) {
  const asked: number[] = [];
  const answers = new Map<number, () => void>();
  const fetch: typeof globalThis.fetch = (input) => {
    const at = Number(new URL(new Request(input).url).searchParams.get('page') ?? 1);
    asked.push(at);
    const headers = new Headers();
    if (at < count) {
      headers.set('link', [linkTo(at + 1, 'next'), linkTo(count, 'last')].join(', '));
    }
    if (left !== undefined) {
      headers.set('x-ratelimit-limit', '60');
      headers.set('x-ratelimit-remaining', String(left - asked.length + 1));
      headers.set('x-ratelimit-reset', String(Math.floor(Date.now() / 1000) + 3_600));
      headers.set('x-ratelimit-resource', 'core');
    }
    const file = { filename: `${at}.ts`, status: 'added', additions: 1, deletions: 0, changes: 1 };
    const files = at > count ? [] : [file];
    const { promise, resolve } = Promise.withResolvers<Response>();
    answers.set(at, () => resolve(Response.json(files, { headers })));
    return promise;
  };
  return { asked, answer: (at: number) => answers.get(at)?.(), fetch };
}

/** Reads a pull request's files from `github`, each page answered as it's asked for. */
async function readFrom(github: ReturnType<typeof listing>, limits = ALL_PAGES) {
  const client = new GithubClient({
    fetch: (...request) => {
      const answer = github.fetch(...request);
      github.answer(github.asked.at(-1) ?? 1);
      return answer;
    },
  });
  const { files, cutShort } = await readPullFiles(client, PULL, limits);
  return { names: files.map(({ filename }) => filename), cutShort };
}

test('the pages after the first are asked for at once', async () => {
  const github = listing(4);
  const reading = pullFiles(new GithubClient({ fetch: github.fetch }), PULL);
  await vi.waitFor(() => expect(github.asked).toEqual([1]));
  github.answer(1);
  await vi.waitFor(() => expect(github.asked).toEqual([1, 2, 3, 4]));
  // Whichever comes first, the files stay in GitHub's order.
  for (const at of [4, 2, 3]) github.answer(at);
  const files = await reading;
  expect(files.map(({ filename }) => filename)).toEqual(['1.ts', '2.ts', '3.ts', '4.ts']);
});

test.for<[string, number, number[][]]>([
  ['how many files there are', 320, [[1, 2, 3, 4]]],
  [
    'fewer than there are',
    150,
    [
      [1, 2],
      [3, 4],
    ],
  ],
  ['more than there are', 501, [[1, 2, 3, 4, 5, 6]]],
])('the pages are asked for at once, by %s', async ([, count, rounds]) => {
  const github = listing(4);
  const client = new GithubClient({ fetch: github.fetch });
  const reading = readPullFiles(client, PULL, ALL_PAGES, count);
  for (const [at, round] of rounds.entries()) {
    await vi.waitFor(() => expect(github.asked).toEqual(rounds.slice(0, at + 1).flat()));
    for (const asked of round) github.answer(asked);
  }
  const { files, cutShort } = await reading;
  expect(files.map(({ filename }) => filename)).toEqual(['1.ts', '2.ts', '3.ts', '4.ts']);
  expect(cutShort).toBeUndefined();
});

test('a first page asked for before isnt asked for again, and holds no other page up', async () => {
  const early = listing(3);
  const begun = [
    earlyFilesPage(new GithubClient({ fetch: early.fetch }), PULL, ALL_PAGES, 1, undefined),
  ];
  // Of the requests it may take, that page's is taken already.
  const github = listing(3, 63);
  const client = new GithubClient({ fetch: github.fetch });
  const reading = readPullFiles(client, PULL, { ...ALL_PAGES, keepRequests: 60 }, 250, begun);
  await vi.waitFor(() => expect(github.asked).toEqual([2, 3]));
  for (const at of github.asked) github.answer(at);
  early.answer(1);
  const { files } = await reading;
  expect(files.map(({ filename }) => filename)).toEqual(['1.ts', '2.ts', '3.ts']);
  // With none of the requests it may take left, the page there is still counts.
  const none = await readPullFiles(client, PULL, { ...ALL_PAGES, keepRequests: 5000 }, 50, begun);
  expect(none.files.map(({ filename }) => filename)).toEqual(['1.ts']);
  await expect(
    earlyFilesPage(client, PULL, { ...ALL_PAGES, keepRequests: 5000 }, 1, undefined),
  ).resolves.toBeUndefined();
  expect(github.asked).toEqual([2, 3]);
});

test('a page asked for by its ETag is nothing where it’s as it was, and the page where it isn’t', async () => {
  const etag = '"now"';
  const fetch: typeof globalThis.fetch = (input, init) => {
    const { headers } = new Request(input, init);
    return Promise.resolve(
      headers.get('if-none-match') === etag
        ? new Response(null, { status: 304, headers: { etag } })
        : Response.json([], { headers: { etag } }),
    );
  };
  const client = new GithubClient({ fetch });
  const given = { files: [], next: undefined, last: undefined, etag };
  await expect(earlyFilesPage(client, PULL, ALL_PAGES, 1, '"before"')).resolves.toEqual(given);
  await expect(earlyFilesPage(client, PULL, ALL_PAGES, 1, undefined)).resolves.toEqual(given);
  await expect(earlyFilesPage(client, PULL, ALL_PAGES, 1, etag)).resolves.toBeUndefined();
});

test('all the pages asked for before are used at once, though nothing says how many there are', async () => {
  const github = listing(3);
  const client = new GithubClient({ fetch: github.fetch });
  const begun = [1, 2, 3].map((at) => earlyFilesPage(client, PULL, ALL_PAGES, at, '"before"'));
  await vi.waitFor(() => expect(github.asked).toEqual([1, 2, 3]));
  const reading = readPullFiles(client, PULL, ALL_PAGES, undefined, begun);
  for (const at of [1, 2, 3]) github.answer(at);
  const { files } = await reading;
  expect(files.map(({ filename }) => filename)).toEqual(['1.ts', '2.ts', '3.ts']);
  expect(github.asked).toEqual([1, 2, 3]);
});

test('pages asked for before that came to nothing are asked for while requests are left', async () => {
  const github = listing(3, 63);
  const client = new GithubClient({ fetch: github.fetch });
  // GitHub says how many are left once it's asked anything.
  const first = readPullFiles(client, PULL, { ...ALL_PAGES, maxPages: 1 });
  await vi.waitFor(() => expect(github.asked).toEqual([1]));
  github.answer(1);
  await first;
  const nothing = [1, 2, 3].map(() => Promise.resolve(undefined));
  const reading = readPullFiles(client, PULL, { ...ALL_PAGES, keepRequests: 61 }, 250, nothing);
  await vi.waitFor(() => expect(github.asked).toEqual([1, 1, 2]));
  for (const at of [1, 2]) github.answer(at);
  const { files, cutShort } = await reading;
  expect(files.map(({ filename }) => filename)).toEqual(['1.ts', '2.ts']);
  expect(cutShort).toBe('rateLimit');
  // With none left, none is, also where a push took pages away.
  for (const count of [250, 50]) {
    const none = await readPullFiles(
      client,
      PULL,
      { ...ALL_PAGES, keepRequests: 61 },
      count,
      nothing,
    );
    expect(none).toEqual({
      files: [],
      head: undefined,
      named: false,
      cutShort: 'rateLimit',
      etags: [],
    });
  }
  // The list ends at the first page there's none of, whatever came after.
  const others = [1, 2, 3].map(async (at) => {
    const early = listing(3);
    const reading = earlyFilesPage(
      new GithubClient({ fetch: early.fetch }),
      PULL,
      ALL_PAGES,
      at,
      undefined,
    );
    await vi.waitFor(() => expect(early.asked).toEqual([at]));
    early.answer(at);
    return at === 2 ? undefined : reading;
  });
  const cut = await readPullFiles(client, PULL, { ...ALL_PAGES, keepRequests: 61 }, 250, others);
  expect(cut.files.map(({ filename }) => filename)).toEqual(['1.ts']);
  expect(cut.cutShort).toBe('rateLimit');
  expect(github.asked).toEqual([1, 1, 2]);
});

test('reading stops after the pages asked for', async () => {
  const fetch = twoPages();
  const read = await readPullFiles(new GithubClient({ fetch }), PULL, {
    maxPages: 1,
    keepRequests: 0,
  });
  expect(read.files).toHaveLength(1);
  expect(read.cutShort).toBe('pages');
  expect(fetch.seen).toHaveLength(1);

  // Reading every page isn't cut short.
  const every = await readPullFiles(new GithubClient({ fetch: twoPages() }), PULL, ALL_PAGES);
  expect(every.cutShort).toBeUndefined();
});

test('reading stops while few requests are left', async () => {
  const reset = Math.floor(Date.now() / 1000) + 3_600;
  const first = page(FIRST, `<${SECOND}>; rel="next"`, []);
  Object.assign(first.response.headers, {
    'x-ratelimit-limit': '60',
    'x-ratelimit-remaining': '10',
    'x-ratelimit-reset': String(reset),
    'x-ratelimit-resource': 'core',
  });
  const fetch = replayFetch(new Replay('files', [first]));
  const client = new GithubClient({ fetch });
  const limits = { maxPages: 3, keepRequests: 10 };

  const read = await readPullFiles(client, PULL, limits);

  expect(read.cutShort).toBe('rateLimit');
  expect(fetch.seen).toHaveLength(1);
  // With so few left, not even a first page is read.
  const again = await readPullFiles(client, PULL, limits);
  expect(again.cutShort).toBe('rateLimit');
  expect(fetch.seen).toHaveLength(1);
});

/** A file GitHub listed at the commit `at`. */
function listedAt(status: FileStatus, at: string): PullFile {
  return {
    filename: 'src/a b.ts',
    status,
    additions: 1,
    deletions: 0,
    changes: 1,
    blob_url: `https://github.com/o/r/blob/${at}/src%2Fa%20b.ts`,
    contents_url: `https://api.github.com/repos/o/r/contents/src%2Fa%20b.ts?ref=${at}`,
  };
}

test('the files name the head they were read at', () => {
  const head = 'd712aa7652cc723fee5fd9b3eba867b0480d40da';
  const base = 'b046244d9569964088e952243e5e557312322488';
  expect(fileHead(listedAt('modified', head))).toBe(head);
  // A removed file's links name the base, not the head.
  expect(fileHead(listedAt('removed', base))).toBeUndefined();
  const withoutContents = { ...listedAt('added', head), contents_url: undefined };
  expect(fileHead(withoutContents)).toBe(head);

  const files = [listedAt('modified', head), listedAt('removed', base), listedAt('added', head)];
  expect(filesHead(files)).toBe(head);
  expect(filesHead([])).toBeUndefined();
  // A push between two pages mixes heads.
  const mixed = [listedAt('modified', head), listedAt('added', base)];
  let error: unknown;
  try {
    filesHead(mixed);
  } catch (thrown) {
    error = thrown;
  }
  expect(error instanceof GithubError && error.detail.kind).toBe('inconsistent');
});

test('no more than 30 pages are read, nor more than are asked for or left', async () => {
  const endless = listing(1_000);
  const read = await readFrom(endless);
  expect(endless.asked).toHaveLength(MAX_PAGES);
  // GitHub lists no more, so that's all of them.
  expect(read.cutShort).toBeUndefined();

  const some = await readFrom(listing(5), { maxPages: 3, keepRequests: 0 });
  expect(some).toEqual({ names: ['1.ts', '2.ts', '3.ts'], cutShort: 'pages' });

  const few = await readFrom(listing(5, 12), { maxPages: MAX_PAGES, keepRequests: 10 });
  expect(few).toEqual({ names: ['1.ts', '2.ts', '3.ts'], cutShort: 'rateLimit' });
});
