// A refresh of the open pull request, as the reader asks for one, on a fake clock: its poll goes
// at once, ahead of the interval and the offline backoff, fetches its details, and runs its reads
// again, and the refresh settles once they're in, or once they can't be.

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import {
  at,
  hold,
  living,
  log,
  LOGIN,
  Polling,
  pr,
  recorded,
  repoAnswers,
  useFakeClock,
  type Delay,
  type Logged,
} from './support/polling.ts';
import { GithubError } from '../src/errors.ts';
import { PUSH_HISTORY_WATCHED } from '../src/push-history.ts';
import type { Changes } from '../src/poll/poller.ts';
import type { ReadKind } from '../src/poll/reads.ts';

beforeEach(useFakeClock);

afterEach(() => {
  vi.useRealTimers();
});

/** A made-up read that sends nothing: it counts its runs, and fails while told to. */
const COUNTED: ReadKind<number> = { name: 'Counted', watched: PUSH_HISTORY_WATCHED };

/** Another, watching the same fields. */
const LATER: ReadKind<number> = { name: 'Later', watched: PUSH_HISTORY_WATCHED };

class Runs {
  count = 0;
  failing = false;
  /** How long each run takes, in milliseconds. */
  takes = 0;

  readonly request = async (): Promise<number> => {
    this.count += 1;
    if (this.takes > 0) await new Promise((resolve) => setTimeout(resolve, this.takes));
    if (this.failing) throw new GithubError({ kind: 'decode', message: 'not a count' });
    return this.count;
  };
}

/** Whether `promise` has settled, as the test reads it. */
function settling(promise: Promise<void>): { done: boolean } {
  const state = { done: false };
  void promise.then(() => {
    state.done = true;
  });
  return state;
}

/**
 * #1 open, with a {@link COUNTED} read, polled every 20 s: its first poll, its read and its
 * repository's are in, and the requests so far are cleared.
 */
async function opened(delay?: Delay): Promise<{ t: Polling; runs: Runs }> {
  const r = recorded();
  const interactions = [at(r, 0), at(r, 6), at(r, 1), at(r, 2), at(r, 3), at(r, 8)];
  const t = await Polling.start('refresh', [...interactions, ...repoAnswers(r)], {
    delay,
    config: { openInterval: 20_000 },
  });
  const runs = new Runs();
  void t.poller.setOpen(pr(1));
  void t.poller.readCached(pr(1), COUNTED, runs.request);
  await t.run();
  await t.runUntil(5);
  expect(runs.count).toBe(1);
  t.requests();
  return { t, runs };
}

test('a refresh polls the open pull request at once, with its details and reads, and settles once they’re in', async () => {
  const { t, runs } = await opened();
  const refresh = t.poller.refresh(pr(1));
  // Asked again while it's under way, it waits on the same one.
  expect(t.poller.refresh(pr(1))).toBe(refresh);
  const state = settling(refresh);
  await t.run();
  expect(t.requests()).toEqual(
    log([5, 'GET /pulls/1 (since)'], [5, 'PullRequestCheck'], [5, 'PullRequest']),
  );
  expect(runs.count).toBe(2);
  expect(state.done).toBe(true);
  // It was the open pull request's poll: the next is due 20 s after it.
  await t.runUntil(24);
  expect(t.requests()).toEqual([]);
  await t.runUntil(25);
  expect(t.requests()).toEqual(log([25, 'GET /pulls/1 (since)'], [25, 'PullRequestCheck']));
});

test('a refresh runs the reads of what’s on screen before the rest', async () => {
  const { t } = await opened();
  const ran: string[] = [];
  const read = (name: string) =>
    t.poller.readCached(pr(1), { name, watched: PUSH_HISTORY_WATCHED }, () => {
      ran.push(name);
      return Promise.resolve(1);
    });
  for (const name of ['Alpha', 'Beta', 'Zulu']) void read(name);
  await t.run();
  ran.length = 0;
  // Enough is under way that only what the screen waits on has a place.
  const release = await hold(t.poller, 4);
  const refresh = t.poller.refresh(pr(1), { first: ['Zulu', 'Beta'] });
  await t.run();
  expect(ran.toSorted()).toEqual(['Beta', 'Zulu']);
  release();
  await t.finish(refresh);
  expect(ran.at(-1)).toBe('Alpha');
});

test('a refresh reads the repository’s open pull requests too once its reads are in, when asked', async () => {
  const { t, runs } = await opened();
  const state = settling(t.poller.refresh(pr(1), { list: true }));
  await t.run();
  expect(t.requests()).toEqual(
    log(
      [5, 'GET /pulls/1 (since)'],
      [5, 'PullRequestCheck'],
      [5, 'PullRequest'],
      [5, 'GET /pulls?state=open&per_page=100 (etag)'],
    ),
  );
  expect(runs.count).toBe(2);
  expect(state.done).toBe(true);
});

test('the list a refresh reads comes behind what the screen waits on', async () => {
  const { t } = await opened(1000);
  const refresh = t.poller.refresh(pr(1), { first: [COUNTED.name], list: true });
  // Enough goes, while the refresh reads the details, that only what the screen waits on has a place.
  await t.runUntil(6.5);
  const release = await hold(t.poller, 3);
  const last = await hold(t.poller, 1);
  await t.runUntil(8);
  expect(t.requests()).toEqual(
    log([5, 'GET /pulls/1 (since)'], [5, 'PullRequestCheck'], [6, 'PullRequest']),
  );
  // Then it's the next to go, ahead of what nobody waits on.
  last();
  await t.finish(refresh);
  expect(t.requests()).toEqual(log([8, 'GET /pulls?state=open&per_page=100 (etag)']));
  release();
});

test.for([
  ['a merge', (t: Polling) => t.poller.listAgain(pr(1).repo)],
  ['a change to a stack', (t: Polling) => t.poller.changed(pr(1).repo)],
] as const)('a list %s needs goes at once', async ([, ask]) => {
  const { t } = await opened();
  const release = await hold(t.poller, 4);
  void ask(t);
  await t.run();
  expect(t.requests()[0]).toEqual([5, expect.stringContaining('GET /pulls?state=open')]);
  release();
});

test('a refresh asked for during a poll polls again once that one is done', async () => {
  // Each check takes 2 s, so the first poll ended at 2, and the next is at 22.
  const { t, runs } = await opened((what) => (what === 'PullRequestCheck' ? 2000 : undefined));
  await t.runUntil(23);
  expect(t.requests()).toEqual(log([22, 'GET /pulls/1 (since)'], [22, 'PullRequestCheck']));
  // The poll under way began before the refresh was asked for.
  const state = settling(t.poller.refresh(pr(1)));
  await t.runUntil(25);
  expect(state.done).toBe(false);
  expect(t.requests()).toEqual(
    log([24, 'GET /pulls/1 (since)'], [24, 'PullRequestCheck'], [24, 'PullRequest']),
  );
  await t.runUntil(27);
  expect(t.requests()).toEqual([]);
  expect(runs.count).toBe(2);
  expect(state.done).toBe(true);
});

test('a refresh settles once a read that fails has been tried', async () => {
  const { t, runs } = await opened();
  runs.failing = true;
  const state = settling(t.poller.refresh(pr(1)));
  await t.run();
  expect(runs.count).toBe(2);
  expect(state.done).toBe(true);
});

/** The open pull request's poll, tried at `secs`. */
function triedAt(secs: number): Logged[] {
  return log([secs, 'GET /pulls/1 (since)'], [secs, 'PullRequestCheck']);
}

test('a refresh tries at once while GitHub is out of reach, and settles as that fails', async () => {
  const { t, runs } = await opened();
  t.http.offline = true;
  await t.runUntil(20);
  expect(t.requests()).toEqual(triedAt(20));
  expect(t.status().offline).toBeDefined();
  // The backoff is still to run.
  await t.runUntil(21);
  expect(t.requests()).toEqual([]);
  const state = settling(t.poller.refresh(pr(1)));
  await t.run();
  expect(t.requests()).toEqual(triedAt(21));
  // The reads wait out the backoff.
  expect(runs.count).toBe(1);
  expect(state.done).toBe(true);
});

test('a refresh that fails while GitHub is out of reach doesn’t put Lo’s own next try off', async () => {
  const { t } = await opened();
  t.http.offline = true;
  await t.runUntil(20);
  expect(t.requests()).toEqual(triedAt(20));
  const retryAt = t.status().offline?.retryAt;
  for (const second of [21, 22, 23, 24]) {
    await t.runUntil(second);
    const state = settling(t.poller.refresh(pr(1)));
    await t.run();
    expect(state.done).toBe(true);
  }
  expect(t.requests()).toEqual([21, 22, 23, 24].flatMap(triedAt));
  expect(t.status().offline?.retryAt).toBe(retryAt);
  // Lo's own next try is still 20 s after the first failure.
  await t.runUntil(39);
  expect(t.requests()).toEqual([]);
  await t.runUntil(40);
  expect(t.requests()).toEqual(triedAt(40));
});

test('a refresh asked for while a read loads from the cache runs it once that’s loaded', async () => {
  const { t } = await opened();
  // What the cache holds for it was read at the check the pull request still has.
  const counted = await t.cache.get(LOGIN, pr(1).key, COUNTED.name);
  if (counted?.stamp === undefined) throw new Error('the count was kept without its stamp');
  await t.cache.put(LOGIN, pr(1).key, [{ name: LATER.name, entry: counted }]);
  const loading = Promise.withResolvers<void>();
  const get = t.cache.get.bind(t.cache);
  vi.spyOn(t.cache, 'get').mockImplementation(async (login, target, name) => {
    if (name === LATER.name) await loading.promise;
    return get(login, target, name);
  });
  const later = new Runs();
  void t.poller.readCached(pr(1), LATER, later.request);
  await t.run();
  const state = settling(t.poller.refresh(pr(1)));
  await t.run();
  expect(later.count).toBe(0);
  expect(state.done).toBe(false);
  loading.resolve();
  await t.run();
  expect(later.count).toBe(1);
  expect(state.done).toBe(true);
});

test('a refresh asked for while a read runs that fails tries it again at once', async () => {
  const { t } = await opened();
  const later = new Runs();
  later.failing = true;
  later.takes = 2000;
  void t.poller.readCached(pr(1), LATER, later.request);
  await t.runUntil(6);
  expect(later.count).toBe(1);
  const state = settling(t.poller.refresh(pr(1)));
  // The run under way fails at 7, and the refresh's own fails at 9.
  await t.runUntil(8);
  expect(later.count).toBe(2);
  expect(state.done).toBe(false);
  await t.runUntil(10);
  expect(state.done).toBe(true);
});

test('a refresh of a pull request that isn’t open asks nothing', async () => {
  const { t } = await opened();
  await t.poller.watch(pr(2));
  await t.run();
  expect(t.requests()).toEqual(log([5, 'GET /pulls/2']));
  const state = settling(t.poller.refresh(pr(2)));
  await t.run();
  expect(state.done).toBe(true);
  expect(t.requests()).toEqual([]);
});

test('a refresh under way settles as the poller stops', async () => {
  const { t } = await opened((what) => (what === 'PullRequestCheck' ? 2000 : undefined));
  const state = settling(t.poller.refresh(pr(1)));
  await t.run();
  expect(state.done).toBe(false);
  t.poller.stop();
  await t.run();
  expect(state.done).toBe(true);
});

const SHOWN: ReadKind<string> = { name: 'Shown', watched: [], around: (value) => value };

test.for<[string, Changes]>([
  ['anything', ['details', SHOWN]],
  ['some of a list', ['details', { of: SHOWN, items: [] }]],
])(
  'a refresh a write overtakes settles once what the write changed is read again: %s',
  async ([, changes]) => {
    const r = recorded();
    const pull = { head: 'one', title: 'before' };
    const t = await Polling.start('refresh_overtaken', r, { delay: 1000, there: living(r, pull) });
    /** Refreshes it, with a write that changes it `secs` later, and gives what `read` does once it settles. */
    const refreshed = (secs: number, read: () => string | undefined) => {
      const settled = t.poller.refresh(pr(1)).then(read);
      setTimeout(() => {
        pull.title = `after ${secs}`;
        void t.poller.writeChanging([pr(1)], () => Promise.resolve(), { changes });
      }, secs * 1000);
      return t.finish(settled);
    };
    void t.poller.setOpen(pr(1));
    await t.runUntil(5);
    // One goes while its poll is under way.
    const title = () => t.poller.pullRequest(pr(1))?.details.title;
    expect(await refreshed(0.5, title)).toBe('after 0.5');
    // And one while a read is.
    void t.poller.readCached(pr(1), SHOWN, async () => {
      const read = pull.title;
      await new Promise((resolve) => setTimeout(resolve, 2000));
      return read;
    });
    await t.runUntil(40);
    const shown = () => t.poller.cachedRead(pr(1), SHOWN)?.value;
    expect(await refreshed(1.5, shown)).toBe('after 1.5');
  },
);
