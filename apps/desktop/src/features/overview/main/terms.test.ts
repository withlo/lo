// The repositories' definitions in main: `refs/lo/terms` watched with an ETag, and for a commit not
// read yet, the top of its tree and `terms.json`, in one turn; never a file past the store's limit;
// one read for every tab of a repository acting as one account; read with the tab's overview, on
// its own cadence; and kept, so they show at once the next time. With a commit, whether the account
// may change them; and what an edit wrote, taken as read for every account.

import { STORE_READ } from '@lo/artifact';
import { RepoRef, type GithubClient, type ReadPriority, type ReadPriorityNow } from '@lo/github';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { IpcError } from '../../../ipc/contract.ts';
import type { Acting } from '../../tab/contract.ts';
import { waitedFor } from '../background/index.ts';
import { STORE_BYTES, type Problem, type StoreFound, type StoreState } from '../contract.ts';
import {
  JOINS_SOON,
  JOINS_WITHIN,
  KeptStores,
  STORE_EVERY,
  STORE_SHOWN,
  Stores,
  STORES_KEPT_FOR,
  TabStore,
} from './terms.ts';
import { database, FakeGithub, fakeId, idOf, overview } from './test/support.ts';

const ROZED: Acting = { kind: 'account', login: 'rozed-bot' };
const E2E = new RepoRef('rozed-dev', 'e2e');
const TERMS = 'refs/lo/terms';

/** `terms.json` holding a term for each of `names`, and one that waits for each of `pulls`. */
function waitingJson(pulls: readonly number[], ...names: string[]): string {
  const lease = {
    term: 'Lease',
    definition: 'How long a bucket is held.',
    written: 'human',
    by: { login: 'elle-kzn' },
    at: '2026-11-27T11:30:00Z',
  };
  const waiting = Object.fromEntries(pulls.map((pull) => [`#${pull}`, { lease }]));
  return JSON.stringify({ ...JSON.parse(termsJson(...names)), waiting });
}

/** `terms.json` holding a term for each of `names`. */
function termsJson(...names: string[]): string {
  const terms = Object.fromEntries(
    names.map((name) => [
      name.toLowerCase(),
      {
        term: name,
        definition: `The ${name}.`,
        written: 'agent',
        by: { login: 'rozed-bot' },
        from: '#80',
        at: '2026-11-27T10:30:00Z',
      },
    ]),
  );
  return JSON.stringify({ format: 1, terms });
}

/** Definitions read with `github`'s client, kept in `db`, with every turn they took. */
function storesWith(github: FakeGithub, db = database()) {
  const turns: string[] = [];
  const priorities: (ReadPriority | undefined)[] = [];
  const lines: string[] = [];
  const kept = new KeptStores(db);
  const waits: number[][] = [];
  const stores = new Stores({
    github: async <T>(
      _acting: Acting,
      request: (client: GithubClient) => Promise<T>,
      priority?: ReadPriorityNow,
    ): Promise<T> => {
      priorities.push(typeof priority === 'function' ? priority() : priority);
      const before = github.asked.length;
      try {
        return await request(github.client);
      } finally {
        turns.push(github.paths().slice(before).join(' '));
      }
    },
    kept,
    waits: async (bytes) => {
      const pulls = waitedFor(bytes);
      waits.push(pulls);
      return pulls;
    },
    log: (line) => lines.push(line),
  });
  return { stores, turns, priorities, lines, waits, kept, db };
}

/**
 * A tab following `repository`'s definitions in `stores`, as `acting`, `null` for not known yet,
 * with what it sends.
 */
function tabOf(stores: Stores, id = 't1', acting: Acting | null = ROZED, repository = E2E) {
  const sent: StoreState[] = [];
  const tab = new TabStore({ id, stores, publish: (state) => sent.push(state) });
  tab.update(acting ?? undefined, repository);
  return { tab, sent, last: () => sent.at(-1) };
}

/** GitHub's answer for what isn't there, or the account can't see. */
const notFound = () => Response.json({ message: 'Not Found' }, { status: 404 });

async function settle(): Promise<void> {
  for (let round = 0; round < 5; round++) await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(new Date('2026-11-27T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a repository's definitions", () => {
  it('reads the ref, the top of its commit and terms.json in one turn, then asks with the ETag', async () => {
    const github = new FakeGithub();
    const json = termsJson('Bucket');
    const store = overview('store', { 'terms.json': json });
    github.push('rozed-dev/e2e', TERMS, store);
    const { stores, turns } = storesWith(github);
    const { tab, last } = tabOf(stores);
    expect(last()).toEqual({
      id: 't1',
      repository: { owner: 'rozed-dev', name: 'e2e' },
      found: { kind: 'unknown' },
      saved: false,
      checkedAt: null,
      problem: null,
      readable: null,
      push: null,
    });
    tab.read('foreground', true);
    await settle();
    // And whether the account may change them, asked once.
    expect(turns).toEqual([
      [
        'rozed-dev/e2e/git/matching-refs/lo/terms',
        `rozed-dev/e2e/git/trees/${store.commit}`,
        `rozed-dev/e2e/git/blobs/${idOf(json)}`,
        'graphql TermsAccess',
      ].join(' '),
    ]);
    expect(last()).toEqual({
      id: 't1',
      repository: { owner: 'rozed-dev', name: 'e2e' },
      found: { kind: 'file', commit: store.commit, id: idOf(json), size: json.length },
      saved: false,
      checkedAt: Date.now(),
      problem: null,
      readable: true,
      push: true,
    });
    expect(new TextDecoder().decode(tab.file(idOf(json)))).toBe(json);
    expect(() => tab.file(fakeId('other'))).toThrow(IpcError);

    // Every 5 minutes, it costs nothing while the ref holds the same.
    await vi.advanceTimersByTimeAsync(STORE_EVERY);
    tab.read('background', false);
    await settle();
    expect(turns.at(-1)).toBe('rozed-dev/e2e/git/matching-refs/lo/terms');
    expect(github.asked.at(-1)?.etag).toMatch(/^"/);
    tab.close();
  });

  it('reads a newer commit whole, and only the ref while the same', async () => {
    const github = new FakeGithub();
    github.push('rozed-dev/e2e', TERMS, overview('one', { 'terms.json': termsJson('Bucket') }));
    const { stores, turns } = storesWith(github);
    const { tab, last } = tabOf(stores);
    tab.read('foreground', true);
    await settle();
    const json = termsJson('Bucket', 'Tenant');
    const newer = overview('two', { 'terms.json': json });
    github.push('rozed-dev/e2e', TERMS, newer);
    await vi.advanceTimersByTimeAsync(STORE_EVERY);
    tab.read('background', false);
    await settle();
    expect(turns.at(-1)?.split(' ')).toHaveLength(3);
    expect(last()?.found).toEqual({
      kind: 'file',
      commit: newer.commit,
      id: idOf(json),
      size: json.length,
    });
    tab.close();
  });

  it('says a repository with none has none', async () => {
    const github = new FakeGithub();
    // Another ref the store's starts is no store.
    github.push('rozed-dev/e2e', 'refs/lo/terms2', overview('x', { 'terms.json': termsJson('A') }));
    const { stores, turns } = storesWith(github);
    const { tab, last } = tabOf(stores);
    tab.read('foreground', true);
    await settle();
    expect(last()?.found).toEqual({ kind: 'none' });
    expect(turns).toEqual(['rozed-dev/e2e/git/matching-refs/lo/terms graphql TermsAccess']);
    tab.close();
  });

  it('never reads a terms.json larger than the store may be, or what isn’t one', async () => {
    expect(STORE_BYTES).toBe(STORE_READ);
    const cases: { name: string; made: () => FakeGithub; found: object }[] = [
      {
        name: 'too large',
        made: () => {
          const github = new FakeGithub();
          const made = overview('large', { 'terms.json': 'x' });
          made.items[0]!.size = STORE_BYTES + 1;
          github.push('rozed-dev/e2e', TERMS, made);
          return github;
        },
        found: { kind: 'unreadable', why: 'tooLarge', size: STORE_BYTES + 1 },
      },
      {
        name: 'missing',
        made: () => {
          const github = new FakeGithub();
          github.push('rozed-dev/e2e', TERMS, overview('none', { 'other.json': '{}' }));
          return github;
        },
        found: { kind: 'unreadable', why: 'missing', size: null },
      },
      {
        name: 'a link',
        made: () => {
          const github = new FakeGithub();
          const made = overview('link', { 'terms.json': 'elsewhere.json' });
          made.items[0]!.mode = '120000';
          github.push('rozed-dev/e2e', TERMS, made);
          return github;
        },
        found: { kind: 'unreadable', why: 'notFile', size: null },
      },
      {
        name: 'in a folder',
        made: () => {
          const github = new FakeGithub();
          github.push('rozed-dev/e2e', TERMS, overview('deep', { 'lo/terms.json': '{}' }));
          return github;
        },
        found: { kind: 'unreadable', why: 'missing', size: null },
      },
      {
        name: 'a tag',
        made: () => {
          const github = new FakeGithub();
          github.point('rozed-dev/e2e', TERMS, fakeId('tag'), 'tag');
          return github;
        },
        found: { kind: 'unreadable', why: 'notCommit', size: null },
      },
    ];
    for (const { name, made, found } of cases) {
      const github = made();
      const { stores } = storesWith(github);
      const { tab, last } = tabOf(stores);
      tab.read('foreground', true);
      await settle();
      expect({ name, found: last()?.found }).toMatchObject({ name, found });
      expect({
        name,
        blobs: github.paths().filter((path) => path.includes('/git/blobs/')),
      }).toEqual({ name, blobs: [] });
      tab.close();
    }
  });

  it('refuses a file that isn’t the one its ID names, and says why until a read goes through', async () => {
    const github = new FakeGithub();
    const json = termsJson('Bucket');
    const store = overview('store', { 'terms.json': json });
    github.push('rozed-dev/e2e', TERMS, store);
    github.blobs.set(idOf(json), new TextEncoder().encode(termsJson('Other')));
    const { stores } = storesWith(github);
    const { tab, last } = tabOf(stores);
    tab.read('foreground', true);
    await settle();
    expect(last()).toMatchObject({ found: { kind: 'unknown' }, problem: { kind: 'failed' } });
    github.blobs.set(idOf(json), new TextEncoder().encode(json));
    await tab.retry();
    await settle();
    expect(last()).toMatchObject({ found: { kind: 'file' }, problem: null });
    tab.close();
  });

  it('is read once for every tab of the repository acting as one account', async () => {
    const github = new FakeGithub();
    github.push('rozed-dev/e2e', TERMS, overview('store', { 'terms.json': termsJson('Bucket') }));
    const { stores, turns } = storesWith(github);
    const one = tabOf(stores, 't1');
    const two = tabOf(stores, 't2', { kind: 'account', login: 'ROZED-BOT' });
    one.tab.read('foreground', true);
    two.tab.read('foreground', true);
    await settle();
    expect(turns).toHaveLength(1);
    expect(one.last()?.found).toEqual(two.last()?.found);
    expect(two.last()?.id).toBe('t2');
    // Another account reads them itself.
    const other = tabOf(stores, 't3', { kind: 'account', login: 'someone' });
    other.tab.read('foreground', true);
    await settle();
    expect(turns).toHaveLength(2);
    for (const each of [one, two, other]) each.tab.close();
  });

  it('is read as a tab is shown only when not read in the last 30 s, and else every 5 minutes', async () => {
    const github = new FakeGithub();
    github.push('rozed-dev/e2e', TERMS, overview('store', { 'terms.json': termsJson('Bucket') }));
    // GitHub asks to be asked no more often than every 10 minutes.
    github.pollInterval = '600';
    const { stores, turns } = storesWith(github);
    const { tab } = tabOf(stores);
    tab.read('foreground', true);
    await settle();
    tab.read('foreground', true);
    await vi.advanceTimersByTimeAsync(STORE_SHOWN - 1);
    tab.read('foreground', true);
    tab.read('background', false);
    await settle();
    expect(turns).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    tab.read('foreground', true);
    await settle();
    expect(turns).toHaveLength(2);
    // On its own cadence, never sooner than GitHub asked.
    await vi.advanceTimersByTimeAsync(STORE_EVERY);
    tab.read('background', false);
    await settle();
    expect(turns).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(600_000 - STORE_EVERY);
    tab.read('background', false);
    await settle();
    expect(turns).toHaveLength(3);
    tab.close();
  });

  it('is read by itself as its pull request is found merged, a minute later, and once the workflow has had its time, which says what didn’t join, whatever GitHub asks of polls', async () => {
    // By GitHub's clock, which said when it merged, however far off this computer's is.
    for (const ahead of [0, -2 * 60 * 60_000, 2 * 60 * 60_000]) {
      const github = new FakeGithub();
      github.ahead = ahead;
      github.pollInterval = '300';
      github.push(
        'rozed-dev/e2e',
        TERMS,
        overview('store', { 'terms.json': waitingJson([80, 81, 82, 83], 'Bucket') }),
      );
      const { stores, turns, priorities } = storesWith(github);
      const { tab, last } = tabOf(stores);
      tab.show(true);
      tab.read('foreground', true);
      await settle();
      await vi.advanceTimersByTimeAsync(1_000);
      const merged = { number: 80, at: Date.now() + ahead };
      tab.update(ROZED, E2E, { number: 80, at: undefined });
      tab.update(ROZED, E2E, merged);
      await settle();
      expect(turns).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(JOINS_SOON - 1);
      expect(turns).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);
      await settle();
      expect(turns).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(JOINS_WITHIN - JOINS_SOON);
      expect(turns).toHaveLength(3);
      expect(last()?.merged).toBeUndefined();
      // GitHub says the time in whole seconds.
      await vi.advanceTimersByTimeAsync(6_000);
      await settle();
      expect(turns).toHaveLength(4);
      expect(last()?.merged).toBe(80);
      // Behind everything else the account asks for, and only the ref, asked with its ETag.
      expect(priorities.slice(1)).toEqual(['background', 'background', 'background']);
      expect(new Set(turns.slice(1))).toEqual(
        new Set(['rozed-dev/e2e/git/matching-refs/lo/terms']),
      );
      // Then as often as ever, counted from the last, as the overview's reads come.
      await vi.advanceTimersByTimeAsync(STORE_EVERY - 2_000);
      tab.read('background', false);
      await settle();
      expect(turns).toHaveLength(4);
      // Another layer, not merged; and this one again.
      tab.update(ROZED, E2E);
      expect(last()?.merged).toBeUndefined();
      tab.update(ROZED, E2E, merged);
      expect(last()?.merged).toBe(80);
      await settle();
      expect(turns).toHaveLength(4);
      tab.close();
    }
  });

  it('is read for a merge only while the tab is on screen with an overview to show, as it’s shown again if that was missed, and as an edit has just written it', async () => {
    const github = new FakeGithub();
    github.ahead = 0;
    github.pollInterval = '300';
    const json = waitingJson([80, 81, 82, 83], 'Bucket');
    const store = overview('store', { 'terms.json': json });
    github.push('rozed-dev/e2e', TERMS, store);
    const { stores, turns } = storesWith(github);
    const { tab, last } = tabOf(stores);
    const merged = { number: 80, at: Date.now() };
    // No overview to show yet.
    tab.show(true);
    tab.update(ROZED, E2E, merged);
    await vi.advanceTimersByTimeAsync(JOINS_WITHIN);
    expect(turns).toHaveLength(0);
    tab.read('foreground', true);
    await settle();
    expect(turns).toHaveLength(1);
    // Off screen, the tab or Lo.
    const next = { number: 81, at: Date.now() };
    tab.show(false);
    tab.update(ROZED, E2E, next);
    await vi.advanceTimersByTimeAsync(2 * JOINS_WITHIN);
    expect(turns).toHaveLength(1);
    expect(last()?.merged).toBeUndefined();
    tab.show(true);
    await settle();
    expect(turns).toHaveLength(2);
    expect(last()?.merged).toBe(81);
    await vi.advanceTimersByTimeAsync(2 * JOINS_WITHIN);
    expect(turns).toHaveLength(2);
    // An edit's write isn't a read of what the workflow moved.
    const found = {
      kind: 'file',
      commit: store.commit,
      id: idOf(json),
      size: json.length,
    } as const;
    stores.wrote(ROZED, E2E, found, new TextEncoder().encode(json));
    tab.update(ROZED, E2E, { number: 82, at: Date.now() });
    await settle();
    expect(turns).toHaveLength(3);
    // Closed, nothing more.
    tab.close();
    await vi.advanceTimersByTimeAsync(2 * JOINS_WITHIN);
    expect(turns).toHaveLength(3);
  });

  it('is read by itself three times at most for a merge, whatever comes of it, and never ahead of a failure’s wait', async () => {
    const github = new FakeGithub();
    github.ahead = 0;
    github.push(
      'rozed-dev/e2e',
      TERMS,
      overview('store', { 'terms.json': waitingJson([80, 81, 82, 83], 'Bucket') }),
    );
    const { stores, turns } = storesWith(github);
    const { tab, last } = tabOf(stores);
    tab.show(true);
    tab.read('foreground', true);
    await settle();
    github.answer.set(
      'rozed-dev/e2e/git/matching-refs/lo/terms',
      () => new Response('{"message":"Server Error"}', { status: 500 }),
    );
    await vi.advanceTimersByTimeAsync(1_000);
    tab.update(ROZED, E2E, { number: 80, at: Date.now() });
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(turns).toHaveLength(4);
    expect(last()?.merged).toBeUndefined();
    // It's left to the overview's reads, which it's then read with.
    github.answer.clear();
    tab.read('background', false);
    await settle();
    expect(turns).toHaveLength(5);
    expect(last()?.merged).toBe(80);
    // Out of reach, it asks nothing before the overview does.
    tab.failed({ kind: 'rateLimited', secondary: false, retryAt: Date.now() + 60 * 60_000 });
    tab.update(ROZED, E2E, { number: 81, at: Date.now() });
    await vi.advanceTimersByTimeAsync(2 * JOINS_WITHIN);
    expect(turns).toHaveLength(5);
    tab.close();
    // A merge GitHub says is years ahead is wanted read as it's found, and a minute later, alone.
    const far = tabOf(stores, 't2');
    await stores.read(ROZED, E2E, { force: true });
    far.tab.show(true);
    far.tab.read('background', false);
    await vi.advanceTimersByTimeAsync(1_000);
    far.tab.update(ROZED, E2E, { number: 82, at: Date.now() + 3_650 * 24 * 60 * 60_000 });
    const before = turns.length;
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(turns).toHaveLength(before + 2);
    far.tab.close();
    // GitHub's clock stopped, so the workflow never has had its time.
    const stopped = Date.now();
    Object.defineProperty(github, 'ahead', { get: () => stopped - Date.now() });
    const { tab: still } = tabOf(stores, 't3');
    still.show(true);
    still.read('background', false);
    await vi.advanceTimersByTimeAsync(1_000);
    const asked = turns.length;
    still.update(ROZED, E2E, { number: 83, at: stopped });
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(turns).toHaveLength(asked + 3);
    still.close();
  });

  it('is read as its tab is shown again after a merge, when not read in the last 30 s, whatever GitHub asks of polls', async () => {
    const github = new FakeGithub();
    github.ahead = 0;
    github.pollInterval = '300';
    github.push(
      'rozed-dev/e2e',
      TERMS,
      overview('store', { 'terms.json': waitingJson([80, 81, 82, 83], 'Bucket') }),
    );
    const { stores, turns } = storesWith(github);
    const { tab } = tabOf(stores);
    tab.update(ROZED, E2E, { number: 80, at: Date.now() });
    tab.read('foreground', true);
    await settle();
    expect(turns).toHaveLength(1);
    // Wanted a minute after it was found, and 40 s on.
    for (const read of [2, 3]) {
      await vi.advanceTimersByTimeAsync(JOINS_SOON + 40_000);
      tab.read('foreground', true);
      await settle();
      expect(turns).toHaveLength(read);
    }
    await vi.advanceTimersByTimeAsync(STORE_SHOWN - 1);
    tab.read('foreground', true);
    await settle();
    expect(turns).toHaveLength(3);
    tab.close();
  });

  it('is read for a merge only where a term waits for it, as last read: else as often as ever', async () => {
    const github = new FakeGithub();
    github.ahead = 0;
    github.pollInterval = '300';
    const push = (name: string, json: string) =>
      github.push('rozed-dev/e2e', TERMS, overview(name, { 'terms.json': json }));
    push('one', waitingJson([79], 'Bucket'));
    const { stores, turns, waits } = storesWith(github);
    const { tab } = tabOf(stores);
    tab.show(true);
    tab.read('foreground', true);
    await settle();
    // Nothing waits for one that's open, so nothing is asked of the file.
    expect(waits).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    tab.update(ROZED, E2E, { number: 80, at: Date.now() });
    /** Passes `ms`, with the overview's reads every 30 s. */
    const pass = async (ms: number) => {
      for (let left = ms; left > 0; left -= 30_000) {
        await vi.advanceTimersByTimeAsync(Math.min(left, 30_000));
        tab.read('background', false);
        await settle();
      }
    };
    await pass(STORE_EVERY - 2_000);
    expect(turns).toHaveLength(1);
    expect(waits).toEqual([[79]]);
    // The next poll's, which finds none, and not once more for the same file.
    await pass(2_000);
    expect(turns).toHaveLength(2);
    expect(waits).toEqual([[79]]);
    // Another's, until a read finds one that waits for it.
    tab.update(ROZED, E2E, { number: 82, at: Date.now() });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(turns).toHaveLength(2);
    push('two', waitingJson([82], 'Bucket'));
    await tab.retry();
    await settle();
    expect(turns).toHaveLength(3);
    expect(waits).toEqual([[79], [82]]);
    await vi.advanceTimersByTimeAsync(JOINS_SOON);
    expect(turns).toHaveLength(4);
    tab.close();
  });

  it('is read for a merge from the first ordinary read, which says whether a term waits: never from what was kept', async () => {
    const github = new FakeGithub();
    github.ahead = 0;
    github.push(
      'rozed-dev/e2e',
      TERMS,
      overview('store', { 'terms.json': waitingJson([80], 'Bucket') }),
    );
    const { stores: before, db } = storesWith(github);
    await before.read(ROZED, E2E);
    const { stores, turns, waits } = storesWith(github, db);
    const { tab, last } = tabOf(stores);
    tab.show(true);
    tab.update(ROZED, E2E, { number: 80, at: Date.now() });
    github.answer.set(
      'rozed-dev/e2e/git/matching-refs/lo/terms',
      () => new Response('{"message":"Server Error"}', { status: 500 }),
    );
    tab.read('background', false);
    await vi.advanceTimersByTimeAsync(2 * JOINS_SOON);
    expect(last()).toMatchObject({ saved: true, problem: { kind: 'failed' } });
    expect(turns).toHaveLength(1);
    expect(waits).toEqual([]);
    github.answer.clear();
    tab.read('foreground', true);
    await settle();
    expect(turns).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(JOINS_WITHIN);
    expect(turns).toHaveLength(3);
    tab.close();
  });

  it('is read for a merge where its tab’s first read isn’t due, as another tab read them since', async () => {
    const github = new FakeGithub();
    github.ahead = 0;
    github.pollInterval = '300';
    github.push(
      'rozed-dev/e2e',
      TERMS,
      overview('store', { 'terms.json': waitingJson([80, 81], 'Bucket') }),
    );
    const { stores, turns } = storesWith(github);
    const { tab } = tabOf(stores);
    tab.show(true);
    tab.update(ROZED, E2E, { number: 80, at: Date.now() });
    await vi.advanceTimersByTimeAsync(1_000);
    const { tab: other } = tabOf(stores, 't2');
    other.update(ROZED, E2E, { number: 81, at: Date.now() });
    other.read('foreground', true);
    await settle();
    other.read('background', false);
    await settle();
    expect(turns).toHaveLength(1);
    tab.read('foreground', false);
    await settle();
    expect(turns).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(JOINS_SOON);
    expect(turns).toHaveLength(2);
    tab.close();
    other.close();
  });

  it('says what didn’t join from any read of one merged long ago, never from what was kept, nor without GitHub’s clock', async () => {
    const github = new FakeGithub();
    github.ahead = 0;
    github.push('rozed-dev/e2e', TERMS, overview('store', { 'terms.json': termsJson('Bucket') }));
    const { stores, turns, db } = storesWith(github);
    const long = { number: 80, at: Date.now() - JOINS_WITHIN };
    const { tab, last } = tabOf(stores);
    tab.update(ROZED, E2E, long);
    expect(last()?.merged).toBeUndefined();
    tab.read('foreground', true);
    await settle();
    expect(last()?.merged).toBe(80);
    // Nothing more is read for it.
    await vi.advanceTimersByTimeAsync(STORE_EVERY - 1);
    tab.read('background', false);
    await settle();
    expect(turns).toHaveLength(1);
    tab.close();
    /** What a tab of it says, reading through `github` as `acting`, long after the merge or as it `merges`. */
    const says = async (other: FakeGithub, acting: Acting, merges: boolean) => {
      const made = tabOf(storesWith(other, merges ? undefined : db).stores, 't2', acting);
      if (merges) {
        made.tab.read('foreground', true);
        await settle();
      }
      made.tab.update(acting, E2E, merges ? { number: 80, at: Date.now() } : long);
      for (let round = 0; round < 4; round += 1) {
        made.tab.read('foreground', true);
        await vi.advanceTimersByTimeAsync(merges ? JOINS_WITHIN : 0);
      }
      made.tab.close();
      return made.last();
    };
    // Started again offline, with what was kept.
    const offline = new FakeGithub();
    offline.answer.set('rozed-dev/e2e/git/matching-refs/lo/terms', () => {
      throw new TypeError('fetch failed');
    });
    expect(await says(offline, ROZED, false)).toMatchObject({ saved: true });
    expect((await says(offline, ROZED, false))?.merged).toBeUndefined();
    // Without an account, which reads them once; and with no word of GitHub's clock.
    github.ahead = 0;
    expect((await says(github, { kind: 'anonymous' }, true))?.merged).toBeUndefined();
    github.ahead = undefined;
    const unsaid = new FakeGithub();
    unsaid.push('rozed-dev/e2e', TERMS, overview('store', { 'terms.json': termsJson('Bucket') }));
    expect((await says(unsaid, ROZED, true))?.merged).toBeUndefined();
  });

  it('after a failure, is read once its wait is over, or as the tab is shown', async () => {
    const github = new FakeGithub();
    github.answer.set(
      'rozed-dev/e2e/git/matching-refs/lo/terms',
      () => new Response('{"message":"Server Error"}', { status: 500 }),
    );
    const { stores, turns } = storesWith(github);
    const { tab, last } = tabOf(stores);
    tab.read('foreground', true);
    await settle();
    expect(last()?.problem).toMatchObject({ kind: 'failed' });
    tab.read('background', false);
    await settle();
    expect(turns.filter((turn) => turn !== '')).toHaveLength(1);
    tab.read('foreground', true);
    await settle();
    expect(turns.filter((turn) => turn !== '')).toHaveLength(2);
    tab.close();
  });

  it('never goes ahead of what a view waits on: next after an overview read at once', async () => {
    const github = new FakeGithub();
    const { stores, priorities } = storesWith(github);
    const { tab } = tabOf(stores);
    tab.read('foreground', true);
    await settle();
    await vi.advanceTimersByTimeAsync(STORE_EVERY);
    tab.read(() => 'background', false);
    await settle();
    // Retry is what someone waits on.
    await tab.retry();
    expect(priorities).toEqual(['next', 'background', 'foreground']);
    tab.close();
  });

  it('reads them without an account once', async () => {
    const github = new FakeGithub();
    github.push('rozed-dev/e2e', TERMS, overview('store', { 'terms.json': termsJson('Bucket') }));
    const { stores, turns } = storesWith(github);
    const { tab, last } = tabOf(stores, 't1', { kind: 'anonymous' });
    tab.read('foreground', true);
    await settle();
    await vi.advanceTimersByTimeAsync(10 * STORE_EVERY);
    tab.read('foreground', true);
    await settle();
    expect(turns).toHaveLength(1);
    expect(last()?.found.kind).toBe('file');
    tab.close();
  });

  it('shows what was kept at once, before the tab knows its account, and reads only the ref after', async () => {
    const github = new FakeGithub();
    const json = termsJson('Bucket');
    const store = overview('store', { 'terms.json': json });
    github.push('rozed-dev/e2e', TERMS, store);
    const first = storesWith(github);
    const one = tabOf(first.stores);
    one.tab.read('foreground', true);
    await settle();
    one.tab.close();

    const again = storesWith(github, first.db);
    const { tab, last } = tabOf(again.stores, 't1', null);
    expect(last()).toMatchObject({
      found: { kind: 'file', commit: store.commit, id: idOf(json) },
      saved: true,
      checkedAt: null,
    });
    expect(new TextDecoder().decode(tab.file(idOf(json)))).toBe(json);
    // Not knowing who it acts as, it reads nothing.
    tab.read('foreground', true);
    await settle();
    expect(again.turns).toEqual([]);
    tab.update(ROZED, E2E);
    tab.read('foreground', true);
    await settle();
    // Whether the account may change them isn't kept: it's asked again.
    expect(again.turns).toEqual(['rozed-dev/e2e/git/matching-refs/lo/terms graphql TermsAccess']);
    expect(last()).toMatchObject({ saved: false, checkedAt: Date.now() });
    tab.close();
  });

  it('says whether the account may change them, asked again by Retry, and reads them whatever GitHub says', async () => {
    const github = new FakeGithub();
    github.push('rozed-dev/e2e', TERMS, overview('store', { 'terms.json': termsJson('Bucket') }));
    github.permissions.set('rozed-dev/e2e', 'READ');
    const { stores, turns, lines } = storesWith(github);
    const { tab, last } = tabOf(stores);
    tab.read('foreground', true);
    await settle();
    expect(last()).toMatchObject({ found: { kind: 'file' }, push: false });

    github.permissions.set('rozed-dev/e2e', 'MAINTAIN');
    await tab.retry();
    expect(turns.at(-1)).toBe('rozed-dev/e2e/git/matching-refs/lo/terms graphql TermsAccess');
    expect(last()).toMatchObject({ push: true });

    // Not answered, it stays as it was, and the read goes through.
    github.answer.set('graphql TermsAccess', () =>
      Response.json({ message: 'x' }, { status: 502 }),
    );
    await tab.retry();
    expect(last()).toMatchObject({ found: { kind: 'file' }, push: true, problem: null });
    expect(lines.at(-1)).toMatch(/asking whether Lo may change rozed-dev\/e2e's definitions/);
    tab.close();
  });

  it('says so where there are none too, which the first term makes, and asks nothing without an account', async () => {
    const github = new FakeGithub();
    const { stores, turns } = storesWith(github);
    const { tab, last } = tabOf(stores);
    tab.read('foreground', true);
    await settle();
    expect(turns).toEqual(['rozed-dev/e2e/git/matching-refs/lo/terms graphql TermsAccess']);
    expect(last()).toMatchObject({ found: { kind: 'none' }, push: true });
    tab.close();

    for (const found of ['none', 'file']) {
      const anonymous = storesWith(github);
      const nobody = tabOf(anonymous.stores, 't2', { kind: 'anonymous' });
      nobody.tab.read('foreground', true);
      await settle();
      expect(anonymous.turns.at(-1)).not.toMatch(/graphql/);
      expect(nobody.last()).toMatchObject({ found: { kind: found }, push: null });
      nobody.tab.close();
      github.push('rozed-dev/e2e', TERMS, overview('store', { 'terms.json': termsJson('Bucket') }));
    }
  });

  it('takes what an edit wrote as read, for every account, and asks each afresh next time', async () => {
    const github = new FakeGithub();
    github.push('rozed-dev/e2e', TERMS, overview('one', { 'terms.json': termsJson('Bucket') }));
    const { stores, turns, kept } = storesWith(github);
    const one = tabOf(stores);
    const other = tabOf(stores, 't2', { kind: 'account', login: 'elle-kzn' });
    one.tab.read('foreground', true);
    other.tab.read('foreground', true);
    await settle();

    const json = termsJson('Bucket', 'Tenant');
    const edited = overview('two', { 'terms.json': json });
    github.push('rozed-dev/e2e', TERMS, edited);
    await vi.advanceTimersByTimeAsync(1000);
    const found: StoreFound = {
      kind: 'file',
      commit: edited.commit,
      id: idOf(json),
      size: json.length,
    };
    stores.wrote(ROZED, E2E, found, new TextEncoder().encode(json));
    for (const tab of [one, other]) {
      expect(tab.last()).toMatchObject({ found, saved: false, checkedAt: Date.now() });
    }
    expect(kept.get(E2E)?.found).toEqual(found);
    expect(new TextDecoder().decode(other.tab.file(idOf(json)))).toBe(json);

    // Read just now: not again as it's shown, and then without the ETag of what was heard before.
    const before = turns.length;
    one.tab.read('foreground', true);
    await settle();
    expect(turns).toHaveLength(before);
    await vi.advanceTimersByTimeAsync(STORE_SHOWN);
    one.tab.read('foreground', true);
    await settle();
    expect(github.asked.at(-1)).toMatchObject({
      path: 'rozed-dev/e2e/git/matching-refs/lo/terms',
      etag: null,
    });
    expect(turns.at(-1)).toBe('rozed-dev/e2e/git/matching-refs/lo/terms');
    one.tab.close();
    other.tab.close();
  });

  it('takes nothing an edit wrote as read by an account GitHub refused, or hasn’t answered', async () => {
    const github = new FakeGithub();
    github.push('rozed-dev/e2e', TERMS, overview('one', { 'terms.json': termsJson('Bucket') }));
    const { stores } = storesWith(github);
    const one = tabOf(stores);
    const refused = tabOf(stores, 't2', { kind: 'account', login: 'elle-kzn' });
    const unheard = tabOf(stores, 't3', { kind: 'account', login: 'ravi-k' });
    one.tab.read('foreground', true);
    refused.tab.read('foreground', true);
    await settle();
    github.answer.set('rozed-dev/e2e/git/matching-refs/lo/terms', notFound);
    await refused.tab.retry();
    const problem: Problem = { kind: 'rateLimited', secondary: false, retryAt: 5 };
    unheard.tab.failed(problem);
    const json = termsJson('Tenant');
    const found: StoreFound = {
      kind: 'file',
      commit: fakeId('two'),
      id: idOf(json),
      size: json.length,
    };
    const before = [refused, unheard].map((each) => each.last());
    expect(before[0]).toMatchObject({ readable: false, problem: { kind: 'failed' } });
    await vi.advanceTimersByTimeAsync(1000);
    stores.wrote(ROZED, E2E, found, new TextEncoder().encode(json));
    expect(one.last()).toMatchObject({ found, readable: true, problem: null });
    // Nor is it theirs to see, whatever each was listed before.
    expect(before[1]).toMatchObject({ readable: null, problem });
    [refused, unheard].forEach((each, at) => {
      expect(each.last()).toEqual({ ...before[at], found, readable: false });
    });
    for (const each of [one, refused, unheard]) each.tab.close();
  });

  it('says an account refused while it reads them may not, as another’s edit is written, until its read ends', async () => {
    const github = new FakeGithub();
    const store = overview('one', { 'terms.json': termsJson('Bucket') });
    github.push('rozed-dev/e2e', TERMS, store);
    const { stores } = storesWith(github);
    const { tab, last } = tabOf(stores);
    tab.read('foreground', true);
    await settle();
    const json = termsJson('Tenant');
    const found: StoreFound = {
      kind: 'file',
      commit: fakeId('two'),
      id: idOf(json),
      size: json.length,
    };
    let meanwhile: StoreState | undefined;
    github.before.set('rozed-dev/e2e/git/matching-refs/lo/terms', async () => {
      github.before.clear();
      // Once the read is under way.
      await Promise.resolve();
      tab.failed({ kind: 'signedOut', login: 'rozed-bot', retryAt: 0 });
      const other: Acting = { kind: 'account', login: 'elle-kzn' };
      stores.wrote(other, E2E, found, new TextEncoder().encode(json));
      meanwhile = last();
      github.answer.set('rozed-dev/e2e/git/matching-refs/lo/terms', notFound);
    });
    await tab.retry();
    expect(meanwhile).toMatchObject({ found, problem: null, readable: false });
    expect(last()).toMatchObject({ problem: { kind: 'failed' }, readable: false });
    tab.close();
  });

  it('gives what it kept only to an account GitHub gave it to and hasn’t refused since', async () => {
    const github = new FakeGithub();
    const ref = 'rozed-dev/e2e/git/matching-refs/lo/terms';
    github.push('rozed-dev/e2e', TERMS, overview('one', { 'terms.json': termsJson('Bucket') }));
    const ELLE: Acting = { kind: 'account', login: 'elle-kzn' };
    const db = database();
    /** What a tab opened as `acting`, in a Lo started again, has before its read answers, and after. */
    const opened = async (acting: Acting | null, read = true) => {
      const { stores } = storesWith(github, db);
      const { tab, last } = tabOf(stores, 't1', acting);
      const before = last()?.readable;
      expect(last()?.found.kind).toBe('file');
      if (read) {
        tab.read('foreground', true);
        await settle();
      }
      tab.close();
      return [before, last()?.readable];
    };
    // Nothing's kept yet.
    const first = storesWith(github, db);
    const one = tabOf(first.stores);
    one.tab.read('foreground', true);
    await settle();
    one.tab.close();

    // As kept for the account that read it, alone; before a tab knows its account, it's nobody's.
    expect(await opened(null, false)).toEqual([null, null]);
    expect((await opened(ROZED, false))[0]).toBe(null);
    expect(await opened(ELLE, false)).toEqual([false, false]);
    expect(await opened({ kind: 'anonymous' }, false)).toEqual([false, false]);
    // Until it reads it too: found as it's kept, it's both's.
    expect(await opened(ELLE)).toEqual([false, true]);
    expect((await opened(ELLE, false))[0]).toBe(null);
    expect((await opened({ kind: 'account', login: 'Rozed-Bot' }, false))[0]).toBe(null);

    // Refused, it's that one's no more, reopened in the same Lo or another.
    github.answer.set(ref, notFound);
    const same = storesWith(github, db);
    const elle = tabOf(same.stores, 't1', ELLE);
    elle.tab.read('foreground', true);
    await settle();
    expect(elle.last()).toMatchObject({ readable: false, problem: { kind: 'failed' } });
    elle.tab.update(ROZED, E2E);
    expect(elle.last()).toMatchObject({ readable: null });
    elle.tab.update(ELLE, E2E);
    expect(elle.last()).toMatchObject({ readable: false });
    elle.tab.close();
    expect(await opened(ELLE, false)).toEqual([false, false]);
    expect((await opened(ROZED, false))[0]).toBe(null);
    // Nor once the overview's read says so.
    const overviews = storesWith(github, db);
    const rozed = tabOf(overviews.stores);
    rozed.tab.failed({ kind: 'offline', cause: { kind: 'offline' }, message: '', retryAt: 0 });
    expect((await opened(ROZED, false))[0]).toBe(null);
    rozed.tab.failed({ kind: 'signedOut', login: 'rozed-bot', retryAt: 0 });
    rozed.tab.close();
    expect(await opened(ROZED, false)).toEqual([false, false]);
    // Until GitHub gives it to it again.
    github.answer.clear();
    expect(await opened(ELLE)).toEqual([false, true]);
    expect((await opened(ELLE, false))[0]).toBe(null);

    // A newer one is its reader's alone.
    github.push('rozed-dev/e2e', TERMS, overview('two', { 'terms.json': termsJson('Tenant') }));
    expect(await opened(ROZED)).toEqual([false, true]);
    expect((await opened(ROZED, false))[0]).toBe(null);
    expect(await opened(ELLE, false)).toEqual([false, false]);
  });

  it('gives what an edit wrote to none but the account that made it and those that may read it', async () => {
    const github = new FakeGithub();
    github.push('rozed-dev/e2e', TERMS, overview('one', { 'terms.json': termsJson('Bucket') }));
    const ELLE: Acting = { kind: 'account', login: 'elle-kzn' };
    const RAVI: Acting = { kind: 'account', login: 'ravi-k' };
    const first = storesWith(github);
    for (const acting of [ROZED, ELLE, RAVI]) {
      const each = tabOf(first.stores, 't1', acting);
      each.tab.read('foreground', true);
      await settle();
      each.tab.close();
    }
    // All three read it before; ravi-k's hasn't answered since.
    const { stores, kept } = storesWith(github, first.db);
    const [one, other, unheard] = [ROZED, ELLE, RAVI].map((acting) => tabOf(stores, 't1', acting));
    one?.tab.read('foreground', true);
    other?.tab.read('foreground', true);
    await settle();
    expect([one, other, unheard].map((each) => each?.last()?.readable)).toEqual([true, true, null]);
    const json = new TextEncoder().encode(termsJson('Tenant'));
    const found: StoreFound = {
      kind: 'file',
      commit: fakeId('two'),
      id: idOf(json),
      size: json.length,
    };
    stores.wrote(ROZED, E2E, found, json);
    expect([one, other, unheard].map((each) => each?.last()?.readable)).toEqual([
      true,
      true,
      false,
    ]);
    expect(kept.get(E2E)?.readers).toEqual(['@rozed-bot', '@elle-kzn']);
    for (const each of [one, other, unheard]) each?.tab.close();
  });

  it('never puts back what a read that began before an edit wrote found, where the edit’s comes after it', async () => {
    const github = new FakeGithub();
    const older = overview('one', { 'terms.json': termsJson('Bucket') });
    github.push('rozed-dev/e2e', TERMS, older);
    const { stores, kept } = storesWith(github);
    const { tab, last } = tabOf(stores);
    // An edit lands as the read asks for the older commit's tree, after it read the ref.
    const json = termsJson('Tenant');
    const edited = overview('two', { 'terms.json': json });
    const found: StoreFound = {
      kind: 'file',
      commit: edited.commit,
      id: idOf(json),
      size: json.length,
    };
    github.before.set(`rozed-dev/e2e/git/trees/${older.commit}`, () => {
      github.before.clear();
      github.push('rozed-dev/e2e', TERMS, edited);
      github.commits.set(edited.commit, {
        ...github.commits.get(edited.commit)!,
        parents: [older.commit],
      });
      stores.wrote(ROZED, E2E, found, new TextEncoder().encode(json));
    });
    tab.read('foreground', true);
    await settle();
    expect(last()?.found).toEqual(found);
    expect(kept.get(E2E)?.found).toEqual(found);

    // A read that found a commit after the edit's is taken.
    const newer = overview('three', { 'terms.json': termsJson('Lease') });
    github.push('rozed-dev/e2e', TERMS, newer);
    github.commits.set(newer.commit, {
      ...github.commits.get(newer.commit)!,
      parents: [edited.commit],
    });
    github.before.set(`rozed-dev/e2e/git/trees/${newer.commit}`, () => {
      github.before.clear();
      stores.wrote(ROZED, E2E, found, new TextEncoder().encode(json));
    });
    await vi.advanceTimersByTimeAsync(STORE_SHOWN);
    tab.read('foreground', true);
    await settle();
    expect(last()?.found).toMatchObject({ kind: 'file', commit: newer.commit });
    expect(kept.get(E2E)?.found).toMatchObject({ commit: newer.commit });
    tab.close();
  });

  it('forgets what was kept that no longer reads', () => {
    const { kept, db } = storesWith(new FakeGithub());
    const json = new TextEncoder().encode(termsJson('Bucket'));
    kept.set(
      E2E,
      { kind: 'file', commit: fakeId('c'), id: idOf(json), size: json.length },
      json,
      [],
    );
    expect(kept.get(new RepoRef('Rozed-Dev', 'E2E'))?.bytes).toEqual(json);
    db.prepare('UPDATE overview_stores SET bytes = ?').run(new TextEncoder().encode('{}'));
    expect(kept.get(E2E)).toBeUndefined();
    kept.set(E2E, { kind: 'none' }, null, []);
    db.prepare('UPDATE overview_stores SET found = ?').run('{"kind":"file"}');
    expect(kept.get(E2E)).toBeUndefined();
  });

  it('empties as the cache is cleared, and is read afresh', async () => {
    const github = new FakeGithub();
    github.push('rozed-dev/e2e', TERMS, overview('store', { 'terms.json': termsJson('Bucket') }));
    const { stores, turns, kept } = storesWith(github);
    const { tab, last } = tabOf(stores);
    tab.read('foreground', true);
    await settle();
    stores.clear();
    expect(last()?.found).toEqual({ kind: 'unknown' });
    expect(kept.get(E2E)).toBeUndefined();
    tab.read('foreground', true);
    await settle();
    expect(turns.at(-1)?.split(' ')).toHaveLength(3);
    expect(last()?.found.kind).toBe('file');
    tab.close();
  });

  it('reads the file again when what’s kept isn’t it, as after a write that failed or another account’s older read', async () => {
    const github = new FakeGithub();
    const json = termsJson('Bucket');
    github.push('rozed-dev/e2e', TERMS, overview('store', { 'terms.json': json }));
    const { stores, turns, kept } = storesWith(github);
    const { tab, last } = tabOf(stores);
    const blob = `rozed-dev/e2e/git/blobs/${idOf(json)}`;
    const id = idOf(json);
    // The write fails.
    vi.spyOn(kept, 'set').mockImplementationOnce(() => {
      throw new Error('The disk is full.');
    });
    tab.read('foreground', true);
    await settle();
    expect(last()?.found).toMatchObject({ kind: 'file', id });
    expect(() => tab.file(id)).toThrow(IpcError);
    // Read again, found the same: the file is read again by its ID, and kept.
    await vi.advanceTimersByTimeAsync(STORE_EVERY);
    tab.read('background', false);
    await settle();
    expect(turns.at(-1)).toBe(`rozed-dev/e2e/git/matching-refs/lo/terms ${blob}`);
    expect(new TextDecoder().decode(tab.file(id))).toBe(json);
    // Another account's older read, kept after it.
    kept.set(E2E, { kind: 'none' }, null, []);
    expect(() => tab.file(id)).toThrow(IpcError);
    await vi.advanceTimersByTimeAsync(STORE_EVERY);
    tab.read('background', false);
    await settle();
    expect(turns.at(-1)).toBe(`rozed-dev/e2e/git/matching-refs/lo/terms ${blob}`);
    expect(new TextDecoder().decode(tab.file(id))).toBe(json);
    // Kept as found: only the ref is asked.
    await vi.advanceTimersByTimeAsync(STORE_EVERY);
    tab.read('background', false);
    await settle();
    expect(turns.at(-1)).toBe('rozed-dev/e2e/git/matching-refs/lo/terms');
    tab.close();
  });

  it('says why they weren’t read when the overview’s read failed, and reads them once it goes through', async () => {
    const github = new FakeGithub();
    const { stores, turns } = storesWith(github);
    const { tab, last } = tabOf(stores);
    const problem: Problem = {
      kind: 'offline',
      cause: { kind: 'offline' },
      message: 'Lo is offline.',
      retryAt: 0,
    };
    tab.failed(problem);
    expect(last()).toMatchObject({ found: { kind: 'unknown' }, problem });
    expect(turns).toEqual([]);
    tab.read('background', false);
    await settle();
    expect(turns).toEqual(['rozed-dev/e2e/git/matching-refs/lo/terms graphql TermsAccess']);
    expect(last()).toMatchObject({ found: { kind: 'none' }, problem: null });
    tab.close();
  });

  it('says the account may read them from a read that went through until one is refused, whatever fails since', async () => {
    const path = 'rozed-dev/e2e/git/matching-refs/lo/terms';
    const refusals: [string, () => Response][] = [
      ['not found', notFound],
      ['signed out', () => Response.json({ message: 'Bad credentials' }, { status: 401 })],
      ['taken down', () => Response.json({ message: 'Access blocked' }, { status: 451 })],
      ['forbidden', () => Response.json({ message: 'Forbidden' }, { status: 403 })],
    ];
    const passing: (() => Response)[] = [
      () => Response.json({ message: 'Server Error' }, { status: 502 }),
      () =>
        Response.json(
          { message: 'API rate limit exceeded' },
          { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '0' } },
        ),
      () => {
        throw new TypeError('fetch failed');
      },
    ];
    for (const [name, refusal] of refusals) {
      const github = new FakeGithub();
      github.push('rozed-dev/e2e', TERMS, overview('store', { 'terms.json': termsJson('A') }));
      const { stores } = storesWith(github);
      const { tab, last } = tabOf(stores);
      const readable = async (answer: (() => Response) | undefined) => {
        if (answer) github.answer.set(path, answer);
        else github.answer.delete(path);
        await tab.retry();
        return { problem: last()?.problem?.kind ?? null, readable: last()?.readable };
      };
      const failures = ['failed', 'rateLimited', 'offline'];
      for (const [at, answer] of passing.entries()) {
        expect({ name, ...(await readable(answer)) }).toEqual({
          name,
          problem: failures[at],
          readable: null,
        });
      }
      expect(await readable(undefined)).toEqual({ problem: null, readable: true });
      for (const answer of passing) expect((await readable(answer)).readable).toBe(true);
      expect((await readable(refusal)).readable).toBe(false);
      for (const answer of passing) expect((await readable(answer)).readable).toBe(false);
      // Nor does what a pull request's tab that shares its reads runs into.
      tab.failed({ kind: 'rateLimited', secondary: false, retryAt: 0 });
      expect(last()).toMatchObject({ problem: { kind: 'rateLimited' }, readable: false });
      expect(await readable(undefined)).toEqual({ problem: null, readable: true });
      // Refused, as the overview's read is.
      tab.failed({ kind: 'signedOut', login: 'rozed-bot', retryAt: 0 });
      expect(last()).toMatchObject({ readable: false });
      tab.close();
    }
  });

  it('takes no failure of one tab’s overview with what it read as every tab’s reason', async () => {
    const github = new FakeGithub();
    github.answer.set(
      'rozed-dev/e2e/git/matching-refs/lo/terms',
      () => new Response('{"message":"Server Error"}', { status: 500 }),
    );
    const { stores, turns } = storesWith(github);
    const one = tabOf(stores, 't1');
    const two = tabOf(stores, 't2');
    one.tab.read('foreground', true);
    await settle();
    const before = two.last();
    expect(before?.problem).toMatchObject({ kind: 'failed' });
    // Another tab's overview read a commit that isn't the one its ID names: that's its own.
    one.tab.failed({ kind: 'failed', message: 'Not the file its ID names.', retryAt: 0 });
    expect(two.last()).toBe(before);
    // Its wait stands: nothing is read again before it's over.
    two.tab.read('background', false);
    await settle();
    expect(turns).toHaveLength(1);
    // Offline is every tab's.
    one.tab.failed({ kind: 'offline', cause: { kind: 'offline' }, message: '', retryAt: 0 });
    expect(two.last()?.problem).toMatchObject({ kind: 'offline' });
    one.tab.close();
    two.tab.close();
  });
});

/** A repository of rozed-dev's, `name`. */
function repo(name: string): RepoRef {
  return new RepoRef('rozed-dev', name);
}

describe('what’s kept of the definitions', () => {
  const at = Date.parse('2026-11-27T12:00:00Z');
  const commit = 'c'.repeat(40);
  const file = (text: string): [StoreFound, Uint8Array] => {
    const bytes = new TextEncoder().encode(text);
    return [{ kind: 'file', commit, id: idOf(bytes), size: bytes.length }, bytes];
  };

  it('forgets a repository’s not read for 30 days, however small', () => {
    let now = at;
    const kept = new KeptStores(database(), { now: () => now });
    kept.set(repo('old'), { kind: 'none' }, null, []);
    kept.set(repo('read'), { kind: 'none' }, null, []);
    now += STORES_KEPT_FOR - 1;
    // Read again, and found as it was.
    kept.touch(repo('read'), '@rozed-bot');
    now += 2;
    kept.set(repo('new'), ...file('{}'), []);
    expect(kept.found(repo('old'))).toBeUndefined();
    expect(kept.found(repo('read'))).toEqual({ kind: 'none' });
    expect(kept.found(repo('new'))?.kind).toBe('file');
  });

  it('has readers of what’s kept, and none of what isn’t theirs, or doesn’t read as any', () => {
    const db = database();
    const kept = new KeptStores(db);
    const readers = () => kept.get(repo('a'))?.readers;
    kept.set(repo('a'), ...file('{}'), ['@rozed-bot']);
    kept.touch(repo('a'), '@elle-kzn');
    kept.touch(repo('a'), '@elle-kzn');
    expect(readers()).toEqual(['@rozed-bot', '@elle-kzn']);
    // Kept again as it was, it has those it had.
    kept.set(repo('a'), ...file('{}'), ['@ravi-k']);
    expect(readers()).toEqual(['@rozed-bot', '@elle-kzn', '@ravi-k']);
    kept.refuse(repo('a'), '@rozed-bot');
    kept.refuse(repo('a'), 'nobody');
    expect(readers()).toEqual(['@elle-kzn', '@ravi-k']);
    kept.set(repo('a'), { kind: 'none' }, null, ['@rozed-bot']);
    expect(readers()).toEqual(['@rozed-bot']);
    kept.refuse(repo('b'), '@rozed-bot');
    expect(kept.get(repo('b'))).toBeUndefined();
    for (const wrong of ['', '{}', '[1]', 'null']) {
      db.prepare('UPDATE overview_stores SET readers = ?').run(wrong);
      expect(readers()).toEqual([]);
    }
  });

  it('past its cap, forgets the files read least recently, never the one just kept', () => {
    let now = at;
    const kept = new KeptStores(database(), { now: () => now, cap: 20 });
    kept.set(repo('a'), ...file('0123456789'), []);
    now += 1000;
    kept.set(repo('b'), ...file('abcdefghij'), []);
    now += 2 * 60 * 60_000;
    // Read again: now the latest.
    kept.touch(repo('a'), '@rozed-bot');
    kept.set(repo('c'), ...file('klmnopqrst'), []);
    expect(kept.found(repo('a'))?.kind).toBe('file');
    expect(kept.found(repo('b'))).toBeUndefined();
    expect(kept.found(repo('c'))?.kind).toBe('file');
    // One past the cap alone stays.
    kept.set(repo('d'), ...file('x'.repeat(30)), []);
    expect(kept.found(repo('d'))?.kind).toBe('file');
    expect(kept.found(repo('a'))).toBeUndefined();
    expect(kept.found(repo('c'))).toBeUndefined();
  });
});
