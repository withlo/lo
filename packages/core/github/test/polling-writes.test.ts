// The poller's writes on a fake clock: how they share the account's queue with polls, and what
// each reads again afterwards, replaying `poll_playground` with the writes' answers added.

import { cassette, type Interaction, type Json } from '@lo/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import {
  PLAYGROUND,
  Polling,
  QUIET,
  READS,
  answer,
  at,
  comment,
  hold,
  idOf,
  living,
  log,
  object,
  outcome,
  postComment,
  pr,
  recorded,
  type PollingOptions,
  useFakeClock,
  wall,
  withBody,
} from './support/polling.ts';
import type { GithubClient } from '../src/client.ts';
import { GithubError } from '../src/errors.ts';
import { unchecked } from '../src/json.ts';
import { directMerge, isRefusal, type MergeRequest } from '../src/merge-writes.ts';
import type { MergeFacts } from '../src/merge.ts';
import type { WriteGuard } from '../src/poll/poller.ts';
import {
  MERGE_FACTS,
  PENDING_REVIEW,
  REVIEW_THREADS,
  TIMELINE,
  type AnyReadKind,
  type ReadKind,
} from '../src/poll/reads.ts';
import { took } from '../src/poll/took.ts';
import { readPullSummary, type PullSummary } from '../src/pulls.ts';
import type { RepoRef } from '../src/refs.ts';
import type { CommentId, ReviewWrite, Sent } from '../src/review-writes.ts';
import type { ReviewThread, ReviewThreadList } from '../src/threads.ts';
import type { PullRequestTimeline } from '../src/timeline.ts';

beforeEach(useFakeClock);

afterEach(() => {
  vi.useRealTimers();
});

/** Holds a pull request's check for 9 seconds. */
const slowCheck = (what: string) => (what === 'PullRequestCheck' ? 9000 : undefined);

/** A write that GitHub takes at once. */
const taken = () => Promise.resolve('taken');

/** A write whose answer never came. */
const neverAnswered = () => Promise.reject(new Error('its answer was lost'));

test('what was pressed has the queue to itself as Lo quits', async () => {
  const r = recorded();
  const there = living(r, { head: 'one', title: 'Title' });
  const t = await Polling.start('finishing', r, { there, delay: slowCheck });
  // With GraphQL's time in the last minute taken, its reads go one at a time.
  const release = await hold(t.poller, 6, true);
  await t.runUntil(10);
  release();
  void t.poller.setOpen(pr(1));
  await t.runUntil(11);
  // What a review reads before it goes waits for the open pull request's check.
  const read = vi.fn<(done: () => void) => void>((done) => done());
  void t.poller.gate('foreground')(true).then(read);
  await t.runUntil(12);
  expect(read).not.toHaveBeenCalled();
  t.poller.finishing();
  await t.run();
  expect(read).toHaveBeenCalled();
  const write = t.poller.writeChanging([pr(1)], taken, { changes: 'all' });
  expect(await t.finish(write)).toBe('taken');
  t.requests();
  await t.runUntil(120);
  expect(t.requests()).toEqual([]);
});

test('a write waits for no poll, only for the previous write and the second after it', async () => {
  const r = recorded();
  const t = await Polling.start('write', [...recorded(), comment(r)], { delay: 1000 });
  void t.poller.setOpen(pr(1));
  const release = await hold(t.poller, READS - 2);
  await t.runUntil(0.5);
  const first = postComment(t.poller);
  const second = postComment(t.poller);
  await t.runUntil(20);
  expect(idOf(await t.finish(first))).toBe(1);
  expect(idOf(await t.finish(second))).toBe(1);
  release();

  const posts = t.requests().filter(([, what]) => what.startsWith('POST /issues'));
  // Sent at 0.5 s, and a second after the first ended.
  expect(posts.map(([secs]) => secs)).toEqual([0, 2]);
});

test('what a write changed is read back ahead of the rest of the tab', async () => {
  const r = recorded();
  const there = living(r, { head: 'one', title: 'Title' });
  const t = await Polling.start('write_read_back_first', r, { there });
  void t.poller.setOpen(pr(1));
  const ran: string[] = [];
  const kinds = ['Changed', 'Beside'].map((name): ReadKind<string> => ({ name, watched: [] }));
  for (const kind of kinds) {
    void t.poller.readCached(pr(1), kind, () => {
      ran.push(kind.name);
      return Promise.resolve(kind.name);
    });
  }
  await t.run();
  ran.length = 0;
  // Enough is under way that only what the screen waits on has a place.
  const release = await hold(t.poller, 4);
  const again = () => kinds.map(({ name }) => ({ name, afresh: false }));
  const changes = kinds.slice(0, 1);
  await t.finish(t.poller.writeChanging([pr(1)], () => Promise.resolve(), { changes, again }));
  expect(ran).toEqual(['Changed']);
  release();
  await t.run();
  expect(ran).toEqual(['Changed', 'Beside']);
  // Once it is, it waits with the rest again.
  const letGo = await hold(t.poller, 4);
  void t.poller.refresh(pr(1));
  await t.run();
  expect(ran).toHaveLength(2);
  letGo();
});

/** A write that GitHub takes 300 ms over. */
const slowly = () => new Promise<void>((resolve) => setTimeout(resolve, 300));

/** A viewed mark on #1. */
function mark(t: Polling): Promise<void> {
  return t.poller.writeChanging([pr(1)], slowly, { changes: ['details'] });
}

test('a write has another ahead of it while one is under way or in line, not for the second after it', async () => {
  const t = await Polling.start('writes_ahead', recorded());
  expect(t.poller.writesAhead()).toBe(false);
  const [first, second] = [mark(t), mark(t)];
  await t.runUntil(0.1);
  expect(t.poller.writesAhead()).toBe(true);
  await t.finish(first);
  expect(t.poller.writesAhead()).toBe(true);
  // Under way by now, with none in line.
  await t.runUntil(1.4);
  expect(t.poller.writesAhead()).toBe(true);
  await t.finish(second);
  expect(t.poller.writesAhead()).toBe(false);
});

/** A comment on #1, which changes what `kinds` read. */
function commented(t: Polling, ...kinds: AnyReadKind[]): Promise<void> {
  return t.poller.writeChanging([pr(1)], slowly, { changes: kinds });
}

test.for([
  { writes: 'viewed marks', write: mark },
  { writes: 'comments', write: commented },
])(
  'a push shows no later while one write after another goes, and what it changes is read: $writes',
  async ({ write }) => {
    const pull = { head: 'one', title: 'Title' };
    // As long as the check of a large pull request takes, and a write as often.
    const t = await Polling.start('push_under_writes', recorded(), {
      delay: (what) => (what === 'PullRequestCheck' ? 1870 : 300),
      there: living(recorded(), pull),
    });
    const kind: ReadKind<string> = { name: 'Shown', watched: ['/headRefOid'] };
    void t.poller.setOpen(pr(1));
    void t.poller.readCached(pr(1), kind, () => Promise.resolve(`at ${pull.head}`));
    await t.runUntil(3);
    const writing = setInterval(() => void write(t), 1800);
    await t.runUntil(5);
    pull.head = 'two';
    let secs = 5;
    for (; t.poller.check(pr(1))?.headRefOid !== 'two'; secs += 0.1) await t.runUntil(secs);
    expect(secs).toBeLessThan(9);
    expect(t.poller.summary(pr(1))?.head.sha).toBe('two');
    await t.runUntil(secs + 2);
    expect(t.poller.cachedRead(pr(1), kind)?.value).toBe('at two');
    clearInterval(writing);
    expect(t.poller.pullRequest(pr(1))?.details.headRefOid).toBe('two');
  },
);

test('a write reads the details, and what it changes, once each, when its own poll is in', async () => {
  const pull = { head: 'one', title: 'Title' };
  const t = await Polling.start('write_reads_once', recorded(), {
    delay: 1000,
    there: living(recorded(), pull),
  });
  const kind: ReadKind<number> = { name: 'Shown', watched: [] };
  const ran: number[] = [];
  void t.poller.setOpen(pr(1));
  void t.poller.readCached(pr(1), kind, async () => {
    ran.push(t.now());
    await new Promise((resolve) => setTimeout(resolve, 500));
    return ran.length;
  });
  // Out of date as the poll due at 21 s goes, and read by the time that's in.
  await t.runUntil(20.9);
  t.poller.readAfresh(pr(1), kind);
  // The first goes while that poll is under way.
  for (const secs of [21.5, 30]) {
    await t.runUntil(secs);
    t.requests();
    void t.poller.writeChanging([pr(1)], () => Promise.resolve((pull.title = `At ${secs}`)), {
      changes: [kind],
      again: () => [{ name: kind.name, afresh: false }],
    });
    await t.runUntil(secs + 5);
    const details = t.requests().filter(([, what]) => what === 'PullRequest');
    expect(details).toHaveLength(1);
  }
  // Each with the poll the write asked for.
  expect(ran).toEqual([1, 20, 23, 31]);
});

/** Reads #1. */
const readPull = (client: GithubClient) => client.get(pr(1).restPath(), readPullSummary);

test('what a write reads before it goes waits for no place, and is as of then', async () => {
  const pull = { head: 'one', title: 'before' };
  const t = await Polling.start('write_reads_in_its_turn', recorded(), {
    delay: 2000,
    there: living(recorded(), pull),
  });
  const asked = t.poller.readOnce(readPull);
  await t.runUntil(1);
  pull.title = 'after';
  // Every place a read may have is taken, one by the same read from before.
  const release = await hold(t.poller, READS - 1);
  const write = t.poller.writeChanging([pr(1)], readPull, { changes: [] });
  await t.runUntil(1.5);
  expect(t.requests()).toEqual(log([0, 'GET /pulls/1'], [1, 'GET /pulls/1']));
  expect((await t.finish(write)).title).toBe('after');
  expect((await t.finish(asked)).title).toBe('before');
  release();
});

test('details read before a write that changed them aren’t put in place of what’s shown', async () => {
  const pull = { head: 'one', title: 'first' };
  const t = await Polling.start('write_over_details', recorded(), {
    delay: (what) => (what === 'PullRequest' ? 3000 : 500),
    there: living(recorded(), pull),
  });
  void t.poller.setOpen(pr(1));
  await t.runUntil(5);
  t.events();
  pull.title = 'before';
  void t.poller.refresh(pr(1));
  // Its details are asked for at 5.5 s, and the write goes from 6 to 6.3.
  await t.runUntil(6);
  const write = mark(t);
  pull.title = 'after';
  await t.finish(write);
  await t.runUntil(15);
  const details = t.events().filter((event) => event.startsWith('details'));
  expect(details).toEqual(['details #1: after']);
});

/** A read kept for the pull request, as a view shows it, that a write to it changes. */
test('what a read under way read before a write isn’t put in place of what’s shown', async () => {
  const r = recorded();
  const t = await Polling.start('write_over_read', [...recorded(), comment(r)], { delay: 1000 });
  const kind: ReadKind<string> = { name: 'Shown', watched: [] };
  /** What GitHub has, which each run reads as it starts and answers 2 s later. */
  let there = 'first';
  const request = async () => {
    const read = there;
    await new Promise((resolve) => setTimeout(resolve, 2000));
    return read;
  };
  void t.poller.setOpen(pr(1));
  void t.poller.readCached(pr(1), kind, request);
  await t.runUntil(6);
  expect(t.poller.cachedRead(pr(1), kind)?.value).toBe('first');
  there = 'before';
  t.poller.readAfresh(pr(1), kind);
  await t.runUntil(6.5);
  const write = t.poller.writeChanging(
    [pr(1)],
    (client) =>
      client.write(
        'POST',
        '/repos/rozed-dev/playground/issues/1/comments',
        '{"body":"hi"}',
        (json) => json,
      ),
    { changes: [kind], again: () => [{ name: kind.name, afresh: false }] },
  );
  there = 'after';
  await t.finish(write);
  const seen = new Set<string | undefined>();
  for (let secs = 7.5; secs < 12; secs += 0.5) {
    await t.runUntil(secs);
    seen.add(t.poller.cachedRead(pr(1), kind)?.value);
  }
  expect([...seen]).toEqual(['first', 'after']);
});

test('a read writes keep overtaking is asked again at once, then ever later', async () => {
  const r = recorded();
  const there = living(r, { head: 'one', title: 'Title' });
  const t = await Polling.start('overtaken_again', r, { there });
  const kind: ReadKind<number> = { name: 'Shown', watched: [] };
  const ran: number[] = [];
  void t.poller.setOpen(pr(1));
  void t.poller.readCached(pr(1), kind, async () => {
    const run = ran.push(t.now());
    await new Promise((resolve) => setTimeout(resolve, 5000));
    return run;
  });
  const again = () => [{ name: kind.name, afresh: false }];
  /** A write that changes `changes`, after which the read is due. */
  const write = (changes: readonly AnyReadKind[]) =>
    t.finish(t.poller.writeChanging([pr(1)], taken, { changes, again }));
  await t.runUntil(10);
  await write([]);
  // What each run reads goes for nothing as a write ends: the next goes at once, then twice as long
  // after as the one before it took.
  for (const secs of [12, 14]) {
    await t.runUntil(secs);
    await write([kind]);
  }
  await t.runUntil(17);
  expect(ran).toEqual([0, 10, 12]);
  await t.runUntil(24);
  expect(ran).toEqual([0, 10, 12, 18]);
  expect(t.poller.cachedRead(pr(1), kind)?.value).toBe(4);
  // Once one is through, the next that's overtaken is asked again at once.
  await write([]);
  await t.runUntil(26);
  await write([kind]);
  await t.runUntil(27);
  expect(ran).toEqual([0, 10, 12, 18, 24, 26]);
  // Someone who waits on it doesn't wait that out.
  await write([kind]);
  await t.runUntil(28);
  expect(ran).toHaveLength(6);
  t.poller.readAfresh(pr(1), kind);
  await t.run();
  expect(ran).toEqual([0, 10, 12, 18, 24, 26, 28]);
  // Nor does a refresh.
  await t.runUntil(40);
  await write([]);
  for (const secs of [41, 43]) {
    await t.runUntil(secs);
    await write([kind]);
  }
  await t.runUntil(44);
  expect(ran.slice(7)).toEqual([40, 41]);
  void t.poller.refresh(pr(1));
  await t.run();
  expect(ran.slice(7)).toEqual([40, 41, 44]);
});

test('a read that waits for its place as writes end is none the later for them', async () => {
  const r = recorded();
  const pull = { head: 'one', title: 'Title' };
  const t = await Polling.start('overtaken_waiting', r, { there: living(r, pull) });
  const kind: ReadKind<number> = { name: 'Shown', watched: ['/headRefOid'] };
  const ran: number[] = [];
  void t.poller.setOpen(pr(1));
  void t.poller.readCached(pr(1), kind, async () => {
    const run = ran.push(t.now());
    await new Promise((resolve) => setTimeout(resolve, 2000));
    return run;
  });
  /** A write that changes it. */
  const write = () => t.finish(t.poller.writeChanging([pr(1)], taken, { changes: [kind] }));
  await t.runUntil(10);
  // Enough is under way that only what the screen waits on has a place, as a push has it read again.
  const release = await hold(t.poller, 4);
  pull.head = 'two';
  await t.runUntil(21);
  const rest = await hold(t.poller, READS - 4);
  await t.runUntil(22);
  await write();
  expect(ran).toEqual([0]);
  rest();
  release();
  await t.run();
  expect(ran).toEqual([0, 22]);
  // The first that ends while it's read has it asked again at once.
  await t.runUntil(23);
  await write();
  await t.run();
  expect(ran).toEqual([0, 22, 23]);
});

/** What the merges here go into. */
const INTO = { branch: 'main', known: 'default' } as const;

/** Each write that merges, or changes what a merge does, asked for on #1. */
const MERGES: Record<string, (t: Polling) => Promise<unknown>> = {
  merge: (t) => t.poller.mergeAsync(pr(1), mergeOf(directMerge('a'.repeat(40), INTO, 'SQUASH'))),
  enqueue: (t) => t.poller.enqueue(pr(1), 'PR_1', 'a'.repeat(40), false),
  dequeue: (t) => t.poller.dequeue(pr(1), 'PR_1', 'main', []),
  jump: (t) => t.poller.jump(pr(1), 'PR_1', 'a'.repeat(40)),
  'auto-merge': (t) => t.poller.disableAutoMerge(pr(1), 'PR_1'),
  retarget: (t) => t.poller.retarget(PLAYGROUND, { pr: 1, from: 'main', to: 'next' }),
  // Follows an async merge once GitHub says it ended.
  'end of a merge': (t) => t.poller.changed(pr(1)),
};

test.for(Object.keys(MERGES))(
  'what decides a merge, read before a write, isn’t put in place of what’s shown: %s',
  async (name) => {
    // GitHub's server fails at each: it may have been done.
    const failed = answer(at(recorded(), 0), 502, [], '{"message":"Server Error"}');
    const t = await Polling.start('write_over_facts', recorded(), {
      delay: 1000,
      there: (what) => (/stacks|Merge|Queue|^PATCH/.test(what) ? failed : undefined),
    });
    const kind: ReadKind<string> = { name: MERGE_FACTS.name, watched: [] };
    let there = 'first';
    void t.poller.setOpen(pr(1));
    void t.poller.readCached(pr(1), kind, async () => {
      const read = there;
      await new Promise((resolve) => setTimeout(resolve, 5000));
      return read;
    });
    await t.runUntil(8);
    there = 'before';
    t.poller.readAfresh(pr(1), kind);
    await t.runUntil(9);
    const write = outcome(MERGES[name]?.(t) ?? Promise.reject(new Error(name)));
    await t.finish(write);
    const ended = Date.now();
    there = 'after';
    const seen = new Set<string | undefined>();
    for (let secs = 10; secs < 25; secs += 1) {
      await t.runUntil(secs);
      const { value, fetchedAt } = t.poller.cachedRead(pr(1), kind) ?? {};
      // Dated from when it was sent, so nothing takes one from before the write for newer.
      seen.add(fetchedAt !== undefined && fetchedAt > ended ? `${value} since` : value);
    }
    expect([...seen]).toEqual(['first', 'after since']);
  },
);

test('what a first read read before a write that changed it is read again', async () => {
  const t = await Polling.start('write_over_first', recorded(), { delay: 1000 });
  const kind: ReadKind<string> = { name: 'Shown', watched: [] };
  let there = 'before';
  void t.poller.setOpen(pr(1));
  void t.poller.readCached(pr(1), kind, async () => {
    const read = there;
    await new Promise((resolve) => setTimeout(resolve, 5000));
    return read;
  });
  await t.runUntil(3);
  void commented(t, kind);
  there = 'after';
  // There's nothing else to show meanwhile.
  await t.runUntil(7);
  expect(t.poller.cachedRead(pr(1), kind)?.value).toBe('before');
  await t.runUntil(15);
  expect(t.poller.cachedRead(pr(1), kind)?.value).toBe('after');
});

test('what’s read between a write and its follow-up isn’t put in place of what’s shown', async () => {
  const t = await Polling.start('write_over_follow_up', recorded(), { delay: 200 });
  const kind: ReadKind<string> = { name: 'Shown', watched: [] };
  let there = 'without';
  void t.poller.setOpen(pr(1));
  void t.poller.readCached(pr(1), kind, async () => {
    const read = there;
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return read;
  });
  await t.runUntil(5);
  // What it made is there for the second before its follow-up takes it away.
  const write = t.poller.writeChanging([pr(1)], () => Promise.resolve((there = 'with')), {
    changes: [kind],
    followUp: () => () => Promise.resolve((there = 'without')),
  });
  await t.runUntil(5.5);
  t.poller.readAfresh(pr(1), kind);
  await t.finish(write);
  for (let secs = 6; secs < 12; secs += 0.25) {
    await t.runUntil(secs);
    expect(t.poller.cachedRead(pr(1), kind)?.value).toBe('without');
  }
});

test('a tab’s read of a pr from before a write leaves the poll after it to read it', async () => {
  const r = recorded();
  const t = await Polling.start('write_over_opening', r, {
    delay: 200,
    there: living(r, { head: 'one', title: 'after' }),
  });
  const before = readPullSummary(object(at(r, 0).response.body));
  // The poll has no place until the write has gone.
  const release = await hold(t.poller, READS);
  const reading = new Promise<PullSummary>((resolve) =>
    setTimeout(() => resolve({ ...before, title: 'before' }), 2000),
  );
  void t.poller.setOpen(pr(1), reading);
  await t.runUntil(1);
  void mark(t);
  await t.runUntil(3);
  release();
  await t.runUntil(5);
  expect(t.poller.summary(pr(1))?.title).toBe('after');
});

test('what GitHub is asked after a merge ended isn’t answered by a read sent before it', async () => {
  const user = structuredClone(at(recorded(), 0));
  user.request.url = 'https://api.github.com/user';
  const t = await Polling.start('read_after_changed', [user], { delay: 2000 });
  const read = () => t.poller.readOnce((client) => client.get('/user', () => t.now()));
  const before = read();
  await t.runUntil(1);
  await t.poller.changed(pr(1));
  const after = read();
  await t.runUntil(5);
  expect([await before, await after]).toEqual([2, 3]);
});

test('a write fetches what it changed again', async () => {
  const r = recorded();
  const t = await Polling.start('write_invalidates', [...recorded(), comment(r)]);
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(5);
  t.requests();
  await t.finish(postComment(t.poller));
  await t.run();
  // At once, and not its details, which a comment changes nothing of.
  expect(t.requests()).toEqual(
    log([5, 'POST /issues/1/comments'], [5, 'GET /pulls/1 (since)'], [5, 'PullRequestCheck']),
  );

  // A viewed mark changes those, though the check is the same.
  await t.finish(mark(t));
  await t.run();
  expect(t.requests()).toEqual(
    log([6, 'GET /pulls/1 (since)'], [6, 'PullRequestCheck'], [6, 'PullRequest']),
  );

  // Not watched, it's forgotten in the cache, so it's fetched in full when it's opened again.
  void t.poller.setOpen(undefined);
  t.poller.unwatch(pr(1));
  await t.finish(mark(t));
  expect(t.requests()).toEqual([]);
  void t.poller.setOpen(pr(1));
  await t.run();
  expect(t.requests().filter(([, what]) => what !== 'StackNeighbours')).toEqual(
    log([7, 'GET /pulls/1 (since)'], [7, 'PullRequestCheck'], [7, 'PullRequest']),
  );
});

/** `request`, which can't be a refusal for a full SHA. */
function mergeOf(request: MergeRequest | { refusal: string }): MergeRequest {
  if (isRefusal(request)) throw new Error(`refused: ${JSON.stringify(request)}`);
  return request;
}

/** GitHub's answer to making #1 and #2 a stack. */
function stacked(r: readonly Interaction[]): Interaction {
  return {
    request: {
      method: 'POST',
      url: 'https://api.github.com/repos/rozed-dev/playground/stacks',
      body: '{"pull_requests":[1,2]}',
    },
    response: answer(
      at(r, 0),
      201,
      [],
      `{"number":3,"node_id":"PRS_x","base":{"ref":"main"},"open":true,
        "pull_requests":[
          {"number":1,"state":"open","draft":false,"merged_at":null,
           "head":{"ref":"stack-a","sha":"a"}},
          {"number":2,"state":"open","draft":false,"merged_at":null,
           "head":{"ref":"stack-b","sha":"b"}}]}`,
    ).response,
  };
}

test('a write whose answer says it changed nothing yet has nothing read again, and one that failed does', async () => {
  const t = await Polling.start('write_taken', recorded());
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(5);
  t.requests();
  const changes = vi.fn<() => 'nothing'>(() => 'nothing');
  await t.finish(t.poller.writeChanging([pr(1)], taken, { changes }));
  await t.run();
  expect(changes).toHaveBeenCalledWith('taken');
  expect(t.requests()).toEqual([]);

  await t.runUntil(6);
  await t.finish(outcome(t.poller.writeChanging([pr(1)], neverAnswered, { changes })));
  await t.run();
  expect(t.requests()).toEqual(log([6, 'GET /pulls/1 (since)'], [6, 'PullRequestCheck']));
});

test('a stack write reads each pull request and their repository again', async () => {
  const r = recorded();
  const t = await Polling.start('stack_write_invalidates', [...recorded(), stacked(r)]);
  void t.poller.watch(pr(2));
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(5);
  t.requests();
  const write = t.poller.createStack(PLAYGROUND, [1, 2]);
  await t.run();
  const made = await t.finish(write);
  expect('number' in made ? made.number : made).toBe(3);
  await t.run();
  // At once, each pull request and the repository's open pull requests.
  expect(t.requests()).toEqual(
    log(
      [5, 'POST /stacks'],
      [5, 'GET /pulls/1 (since)'],
      [5, 'PullRequestCheck'],
      [5, 'GET /pulls/2 (since)'],
      [5, 'StackNeighbours'],
    ),
  );
});

test('a repository poll that read its list before a stack write doesnt keep it', async () => {
  const r = recorded();
  // The open pull requests as GitHub lists them once #1 and #2 are a stack.
  const after = withBody(at(r, 5), (body) => {
    object(body, 'data', 'repository', 'pullRequests', 'nodes', 0)['title'] = 'Stacked';
  });
  const t = await Polling.start(
    'stack_write_mid_poll',
    [at(r, 3), at(r, 8), at(r, 5), after, at(r, 10), stacked(r)],
    { delay: 1000 },
  );
  void t.poller.watch(pr(2));
  await t.run();
  // The repository's poll reads its open pull requests and its rulesets (1–3 s); the write goes while it does.
  await t.runUntil(1.5);
  const write = t.poller.createStack(PLAYGROUND, [1, 2]);
  await t.run();
  await t.finish(write);
  await t.runUntil(15);
  expect(t.requests()).toEqual(
    log(
      [0, 'GET /pulls/2'],
      [1, 'StackNeighbours'],
      [1, 'POST /stacks'],
      [2, 'TrunkRules'],
      [2, 'GET /pulls/2 (since)'],
      [3, 'StackNeighbours'],
    ),
  );
  // Only the list read after the write is kept and sent.
  expect(t.poller.openPullRequests(PLAYGROUND)?.value.pullRequests[0]?.title).toBe('Stacked');
  expect(t.events().filter((event) => event.startsWith('open PRs'))).toEqual([
    'open PRs of rozed-dev/playground: 1',
  ]);
});

test('a stack write while the cache loads has what it held read again', async () => {
  const r = recorded();
  const after = withBody(at(r, 5), (body) => {
    object(body, 'data', 'repository', 'pullRequests', 'nodes', 0)['title'] = 'Stacked';
  });
  const t = await Polling.start('stack_write_while_loading', [
    at(r, 3),
    at(r, 8),
    at(r, 5),
    after,
    at(r, 10),
    stacked(r),
  ]);
  void t.poller.watch(pr(2));
  await t.run();
  await t.runUntil(5);
  // Lo starts again, and the cache takes three seconds to answer with what it read at once.
  const get = t.cache.get.bind(t.cache);
  t.cache.get = async (login, target, name) => {
    const entry = await get(login, target, name);
    await new Promise((resolve) => setTimeout(resolve, 3000));
    return entry;
  };
  await t.restart();
  t.requests();
  void t.poller.watch(pr(2));
  await t.run();
  const write = t.poller.createStack(PLAYGROUND, [1, 2]);
  await t.run();
  await t.finish(write);
  await t.runUntil(15);
  expect(t.requests()).toEqual(
    log([5, 'POST /stacks'], [8, 'GET /pulls/2 (since)'], [8, 'StackNeighbours']),
  );
  expect(t.poller.openPullRequests(PLAYGROUND)?.value.pullRequests[0]?.title).toBe('Stacked');
});

test('what a write’s answer says while the cache loads is kept with the rest', async () => {
  const t = await Polling.start('laid_while_loading', recorded());
  const kind: ReadKind<string> = { name: 'Shown', watched: [] };
  let there = 'before';
  const show = () => t.poller.readCached(pr(1), kind, () => Promise.resolve(there));
  void t.poller.setOpen(pr(1));
  void show();
  await t.runUntil(5);
  // Lo starts again, and the cache takes three seconds to answer.
  const get = t.cache.get.bind(t.cache);
  const slow = vi.spyOn(t.cache, 'get').mockImplementation(async (login, target, name) => {
    const entry = await get(login, target, name);
    await new Promise((resolve) => setTimeout(resolve, 3000));
    return entry;
  });
  await t.restart();
  void t.poller.setOpen(pr(1));
  void show();
  await t.run();
  const write = t.poller.writeChanging([pr(1)], () => Promise.resolve((there = 'after')), {
    changes: [kind],
    took: () => [took(kind, () => 'after')],
  });
  await t.finish(write);
  await t.runUntil(30);
  expect(t.poller.cachedRead(pr(1), kind)?.value).toBe('after');
  slow.mockRestore();
  await t.restart();
  void t.poller.setOpen(pr(1));
  const shown = show();
  await t.run();
  expect((await shown)?.value).toBe('after');
});

test('a retarget reads the base first in its own turn', async () => {
  const r = recorded();
  // GitHub's answer to #2, `stack-b` on `stack-a`, then to moving it onto `main`.
  const read = at(r, 3);
  const moved: Interaction = {
    request: {
      method: 'PATCH',
      url: 'https://api.github.com/repos/rozed-dev/playground/pulls/2',
      body: '{"base":"main"}',
    },
    response: withBody(read, (body) => {
      object(body, 'base')['ref'] = 'main';
    }).response,
  };
  const t = await Polling.start('retarget', [read, moved]);

  let write = t.poller.retarget(PLAYGROUND, { pr: 2, from: 'stack-a', to: 'main' });
  await t.run();
  let moving = await t.finish(write);
  expect('base' in moving ? moving.base.ref : moving).toBe('main');
  expect(t.requests()).toEqual(log([0, 'GET /pulls/2'], [0, 'PATCH /pulls/2']));

  // Already on the branch it wants: read, and left as it is.
  write = t.poller.retarget(PLAYGROUND, { pr: 2, from: 'main', to: 'stack-a' });
  await t.run();
  await t.runUntil(2);
  moving = await t.finish(write);
  expect('base' in moving ? moving.base.ref : moving).toBe('stack-a');
  expect(t.requests()).toEqual(log([1, 'GET /pulls/2']));
});

test('a write finishes when its caller stops waiting', async () => {
  const r = recorded();
  const t = await Polling.start('write_dropped', [...recorded(), comment(r)], { delay: 1000 });
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(6);
  t.requests();
  // The tab that asked for it closes while it's in flight, and nothing waits for it any more.
  const write = outcome(postComment(t.poller));
  await t.run();
  expect(t.requests()).toEqual(log([6, 'POST /issues/1/comments']));
  await t.runUntil(11);
  // It finished: what it changed is asked about again.
  expect(t.requests()).toEqual(log([7, 'GET /pulls/1 (since)'], [7, 'PullRequestCheck']));
  expect((await write).ok).toBe(true);
});

/** A follow-up, or a follow-up's request, that throws. */
function thrown(): never {
  throw new Error('the follow-up failed');
}

test('a write answers what it did when its follow-up throws', async () => {
  const r = recorded();
  const t = await Polling.start('follow_up_throws', [comment(r)]);
  /** Comments on #1, followed by `followUp`. */
  const commenting = (followUp: () => (() => Promise<unknown>) | undefined) =>
    t.finish(
      t.poller.writeChanging(
        [pr(1)],
        (client) =>
          client.write(
            'POST',
            '/repos/rozed-dev/playground/issues/1/comments',
            JSON.stringify({ body: 'hi' }),
            (json: unknown) => json,
          ),
        { changes: [], followUp },
      ),
    );
  // The comment was sent: neither making the follow-up nor sending it turns that into a failure.
  expect(idOf(await commenting(thrown))).toBe(1);
  expect(idOf(await commenting(() => thrown))).toBe(1);
  expect(idOf(await commenting(() => () => Promise.reject(new Error('GitHub refused it'))))).toBe(
    1,
  );
  // And the account's queue goes on.
  expect(idOf(await t.finish(postComment(t.poller)))).toBe(1);
  expect(t.requests().map(([, what]) => what)).toEqual([
    'POST /issues/1/comments',
    'POST /issues/1/comments',
    'POST /issues/1/comments',
    'POST /issues/1/comments',
  ]);
  // Each failure is logged, though nobody waits on the follow-up.
  expect(t.logs).toEqual([
    "a write's follow-up failed: Error: the follow-up failed",
    "a write's follow-up failed: Error: the follow-up failed",
    "a write's follow-up failed: Error: GitHub refused it",
  ]);
});

test('a write answers what it did when what to read again after it can’t be told', async () => {
  const t = await Polling.start('again_throws', [comment(recorded())]);
  const sent = t.poller.writeChanging(
    [pr(1)],
    (client) =>
      client.write(
        'POST',
        '/repos/rozed-dev/playground/issues/1/comments',
        JSON.stringify({ body: 'hi' }),
        (json: unknown) => json,
      ),
    { changes: [], again: thrown },
  );

  expect(idOf(await t.finish(sent))).toBe(1);
  expect(t.logs).toEqual(['following what changed: Error: the follow-up failed']);
});

test('a write that hits a rate limit pauses polling', async () => {
  const r = recorded();
  const limited = comment(r);
  limited.response = answer(
    at(r, 0),
    403,
    [['retry-after', '60']],
    '{"message":"You have exceeded a secondary rate limit."}',
  ).response;
  const t = await Polling.start('write_rate_limited', [...recorded(), limited]);
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(5);
  const write = outcome(postComment(t.poller));
  await t.run();
  const written = await t.finish(write);
  const error = written.ok ? undefined : written.error;
  expect(error instanceof GithubError ? error.detail : error).toMatchObject({
    kind: 'rateLimited',
    secondary: true,
  });
  expect(t.status().rateLimit).toEqual({
    kind: 'paused',
    until: wall(65),
    reason: { kind: 'secondary' },
  });
});

/** `POST /issues/1/comments`, answered with GitHub's secondary rate limit, asking for a minute. */
function limitedComment(r: readonly Interaction[]): Interaction {
  const limited = comment(r);
  limited.response = answer(
    at(r, 0),
    403,
    [['retry-after', '60']],
    '{"message":"You have exceeded a secondary rate limit."}',
  ).response;
  return limited;
}

/** GitHub's answer to #2, `stack-b` on `stack-a`, then to moving it onto `main`. */
function retargeted(r: readonly Interaction[]): Interaction[] {
  const read = at(r, 3);
  const moved: Interaction = {
    request: {
      method: 'PATCH',
      url: 'https://api.github.com/repos/rozed-dev/playground/pulls/2',
      body: '{"base":"main"}',
    },
    response: withBody(read, (body) => {
      object(body, 'base')['ref'] = 'main';
    }).response,
  };
  return [read, moved];
}

const FULL_SHA = 'a'.repeat(40);

test('while github asks lo to hold off comments and merges are refused', async () => {
  const r = recorded();
  const t = await Polling.start('writes_refused_while_paused', [limitedComment(r)]);
  // The second waits for the first's turn, in which GitHub asks Lo to hold off.
  const first = outcome(postComment(t.poller));
  const second = t.poller.addConversationComment(pr(1), 'PR_1', 'hi');
  await t.run();
  expect((await first).ok).toBe(false);
  expect(await t.finish(second)).toEqual({ refusal: 'paused', until: wall(60) });
  expect(t.poller.writesHeldUntil()).toBe(wall(60));
  // Asked for during the pause, none is sent.
  await t.runUntil(30);
  const paused = { refusal: 'paused', until: wall(60) };
  expect(await t.poller.addConversationComment(pr(1), 'PR_1', 'hi')).toEqual(paused);
  expect(await t.poller.resolveThread(pr(1), 'PRRT_1', true)).toEqual(paused);
  expect(await t.poller.enqueue(pr(1), 'PR_1', FULL_SHA, false)).toEqual(paused);
  const merge = mergeOf(directMerge(FULL_SHA, INTO, 'SQUASH'));
  expect(await t.poller.mergeAsync(pr(1), merge)).toEqual(paused);
  expect(await t.poller.disableAutoMerge(pr(1), 'PR_1')).toEqual(paused);
  expect(t.requests()).toEqual(log([0, 'POST /issues/1/comments']));
  expect(t.poller.hasUnfinishedWrites()).toBe(false);
});

test('auto merge is off in the merge facts as github answers turning it off', async () => {
  const recordedOff = cassette('merge_writes_e2e_auto_merge').interactions.find(
    ({ interaction }) => interaction.request.operation === 'DisablePullRequestAutoMerge',
  );
  if (!recordedOff) throw new Error('the recording turns auto-merge off');
  const { interaction } = recordedOff;
  const t = await Polling.start('auto_merge_off', [...recorded(), interaction]);
  const autoMerge = { method: 'SQUASH', enabledBy: 'rozed-bot' };
  const on = unchecked<MergeFacts>({
    leftOut: [],
    pullRequest: { autoMerge, viewerCanDisableAutoMerge: true, viewerCanEnableAutoMerge: false },
  });
  let runs = 0;
  void t.poller.setOpen(pr(1));
  void t.poller.readCached(pr(1), MERGE_FACTS, () => {
    runs += 1;
    // Asked again, GitHub hasn't answered yet.
    return runs === 1 ? Promise.resolve(on) : new Promise(() => {});
  });
  await t.run();
  const facts = () => t.poller.cachedRead(pr(1), MERGE_FACTS)?.value.pullRequest;
  expect(facts()?.autoMerge).toEqual(autoMerge);

  const id = object(interaction.request.variables)['pullRequestId'];
  if (typeof id !== 'string') throw new Error('the recording names the pull request');
  // Given up on before its turn, neither turning it off nor on goes.
  const going = vi.fn<() => void>();
  const given = { signal: AbortSignal.abort(new Error('Lo is quitting.')), going };
  const turnOn = { expectedHead: FULL_SHA, into: INTO, method: 'SQUASH' as const };
  await expect(t.poller.disableAutoMerge(pr(1), id, given)).rejects.toThrow('quitting');
  await expect(t.poller.enableAutoMerge(pr(1), id, turnOn, given)).rejects.toThrow('quitting');
  expect(going).not.toHaveBeenCalled();
  const sending = { signal: new AbortController().signal, going };
  const answered = await t.finish(t.poller.disableAutoMerge(pr(1), id, sending));
  expect(going).toHaveBeenCalledOnce();
  expect(answered).toMatchObject({ autoMerge: undefined });
  expect(facts()).toMatchObject({
    autoMerge: undefined,
    viewerCanEnableAutoMerge: true,
    viewerCanDisableAutoMerge: false,
  });
});

/** Auto-merge as rozed-bot turned it on. */
const AUTO = { method: 'SQUASH', enabledBy: 'rozed-bot' };

/** The merge facts of a pull request with auto-merge as `autoMerge` has it, and `more` of it. */
function factsOf(
  autoMerge: MergeFacts['pullRequest']['autoMerge'],
  more: Partial<MergeFacts['pullRequest']> = {},
): MergeFacts {
  const can = { viewerCanEnableAutoMerge: !autoMerge, viewerCanDisableAutoMerge: !!autoMerge };
  const pullRequest = { state: 'OPEN', head: 'r1', inQueue: false, autoMerge, ...can, ...more };
  return unchecked<MergeFacts>({ leftOut: [], pullRequest });
}

/**
 * #1 open for 6 seconds with auto-merge on, then turned off, which GitHub answers as recorded, or as
 * `changed` makes of that. What its status says from then on is `github.says`; `reads` has the second
 * each read after that went in.
 */
async function turnedOff(name: string, changed?: (answered: Interaction['response']) => void) {
  const found = cassette('merge_writes_e2e_auto_merge').interactions.find(
    ({ interaction }) => interaction.request.operation === 'DisablePullRequestAutoMerge',
  );
  if (!found) throw new Error('the recording turns auto-merge off');
  const off = structuredClone(found.interaction);
  changed?.(off.response);
  // #2's check and details are #1's.
  const r = recorded();
  const second = [at(r, 1), at(r, 2)];
  for (const { request } of second) object(request.variables)['number'] = 2;
  const t = await Polling.start(name, [...r, ...second, off]);
  const github = { says: factsOf(AUTO) };
  const reads: number[] = [];
  const show = (pull: number) =>
    t.poller.readCached(pr(pull), MERGE_FACTS, () => {
      reads.push(t.now());
      return Promise.resolve(github.says);
    });
  const shown = (pull = 1) => t.poller.cachedRead(pr(pull), MERGE_FACTS)?.value.pullRequest;
  void t.poller.setOpen(pr(1));
  void show(1);
  await t.runUntil(6);
  expect(shown()?.autoMerge).toEqual(AUTO);
  reads.length = 0;
  const id = object(off.request.variables)['pullRequestId'];
  if (typeof id !== 'string') throw new Error('the recording names the pull request');
  /** Turns it off, and has what's ready then run. */
  const turnOff = async () => {
    const answered = await outcome(t.finish(t.poller.disableAutoMerge(pr(1), id)));
    await t.run();
    return answered;
  };
  return { t, github, reads, show, shown, turnOff };
}

test('a status from before auto-merge was turned off doesn’t bring it back, and has all else', async () => {
  const { t, github, reads, shown, turnOff } = await turnedOff('auto_off_late');
  const since = {
    head: 'r2',
    inQueue: true,
    queuePosition: 2,
    reviewDecision: 'APPROVED',
  } as const;
  github.says = factsOf(AUTO, since);
  expect(await turnOff()).toMatchObject({ ok: true });
  expect(reads).toEqual([6]);
  const can = { viewerCanEnableAutoMerge: true, viewerCanDisableAutoMerge: false };
  expect(shown()).toMatchObject({ ...since, ...can, autoMerge: undefined });
  // One made in those 5 seconds for something else says it too.
  github.says = factsOf(AUTO, { state: 'MERGED' });
  await t.runUntil(8);
  t.poller.readMergeFactsAgain(pr(1));
  await t.runUntil(10);
  expect(shown()).toMatchObject({ state: 'MERGED', autoMerge: undefined });
  // Read once more once every server has it, however many of them said that.
  github.says = factsOf(undefined);
  await t.runUntil(15);
  expect(reads).toEqual([6, 8, 11]);
  expect(shown()?.autoMerge).toBeUndefined();
});

test('auto-merge that a status still has 5 s after it was turned off is on', async () => {
  const { t, reads, shown, turnOff } = await turnedOff('auto_off_on_still');
  await turnOff();
  await t.runUntil(10);
  expect(shown()?.autoMerge).toBeUndefined();
  await t.runUntil(15);
  expect(shown()?.autoMerge).toEqual(AUTO);
  expect(reads).toEqual([6, 11]);
});

test('a status that has auto-merge off, as it was turned off, isn’t read once more', async () => {
  const { t, github, reads, turnOff } = await turnedOff('auto_off_in_time');
  github.says = factsOf(undefined);
  await turnOff();
  await t.runUntil(15);
  expect(reads).toEqual([6]);
});

test('auto-merge turned on by someone else, or another way, once it was turned off is on at once', async () => {
  for (const other of [
    { ...AUTO, enabledBy: 'jun-park' },
    { ...AUTO, method: 'REBASE' },
  ]) {
    const { t, github, reads, shown, turnOff } = await turnedOff('auto_off_others');
    github.says = factsOf(other);
    await turnOff();
    expect(shown()?.autoMerge).toEqual(other);
    await t.runUntil(15);
    expect(reads).toEqual([6]);
  }
});

test('auto-merge that Lo turned on again is on at once, whether or not GitHub’s answer came', async () => {
  for (const answered of [true, false]) {
    const { t, github, reads, shown, turnOff } = await turnedOff('auto_off_on_again');
    github.says = factsOf(undefined);
    await turnOff();
    await t.runUntil(8);
    github.says = factsOf(AUTO);
    const on = t.poller.writeChanging([pr(1)], taken, {
      changes: 'all',
      again: () => [{ name: MERGE_FACTS.name, afresh: false }],
      took: () => (answered ? [took(MERGE_FACTS, () => factsOf(AUTO))] : []),
    });
    await t.finish(on);
    await t.run();
    expect(shown()?.autoMerge).toEqual(AUTO);
    await t.runUntil(10);
    expect(shown()?.autoMerge).toEqual(AUTO);
    expect(reads).toEqual([6, 8]);
  }
});

/** What makes GitHub's answer a refusal. */
function refuses(answered: Interaction['response']): void {
  answered.body = { data: null, errors: [{ type: 'UNPROCESSABLE', message: 'No.' }] };
}

/** What makes it one where auto-merge is on all the same. */
function staysOn(answered: Interaction['response']): void {
  const { disablePullRequestAutoMerge: changed } = object(object(answered.body)['data']);
  const autoMergeRequest = { mergeMethod: AUTO.method, enabledBy: { login: AUTO.enabledBy } };
  Object.assign(object(object(changed)['pullRequest']), { autoMergeRequest });
}

/** What makes it one that doesn't say whether the write is in. */
function loses(answered: Interaction['response']): void {
  answered.status = 502;
}

test('auto-merge that GitHub didn’t turn off, or gave no answer about, is as its status has it', async () => {
  for (const changed of [refuses, staysOn, loses]) {
    const { t, shown, turnOff } = await turnedOff('auto_not_off', changed);
    await turnOff();
    expect(shown()?.autoMerge).toEqual(AUTO);
    await t.runUntil(15);
    expect(shown()?.autoMerge).toEqual(AUTO);
  }
});

test('turning auto-merge off says nothing of another pull request, nor to another account', async () => {
  const { t, show, shown, turnOff } = await turnedOff('auto_off_elsewhere');
  await turnOff();
  expect(shown(1)?.autoMerge).toBeUndefined();
  void t.poller.setOpen(pr(2));
  void show(2);
  await t.runUntil(7);
  expect(shown(2)?.autoMerge).toEqual(AUTO);
  // Each account's reads are a poller's of its own, which knows nothing of another's.
  await t.restart();
  void t.poller.setOpen(pr(1));
  void show(1);
  await t.run();
  t.poller.readMergeFactsAgain(pr(1));
  await t.runUntil(9);
  expect(shown(1)?.autoMerge).toEqual(AUTO);
});

test('while github asks lo to hold off a base branch change waits then goes', async () => {
  const r = recorded();
  const t = await Polling.start('retarget_waits_while_paused', [
    limitedComment(r),
    ...retargeted(r),
  ]);
  const first = outcome(postComment(t.poller));
  await t.run();
  expect((await first).ok).toBe(false);
  await t.runUntil(10);
  const write = t.poller.retarget(PLAYGROUND, { pr: 2, from: 'stack-a', to: 'main' });
  await t.runUntil(59);
  expect(t.poller.hasUnfinishedWrites()).toBe(true);
  const moving = await t.finish(write);
  expect('base' in moving ? moving.base.ref : moving).toBe('main');
  expect(t.requests()).toEqual(
    log([0, 'POST /issues/1/comments'], [60, 'GET /pulls/2'], [60, 'PATCH /pulls/2']),
  );
});

test('a step told right before it goes that it may not is read for and never sent', async () => {
  const t = await Polling.start('step_not_going', retargeted(recorded()));
  const move = { pr: 2, from: 'stack-a', to: 'main' };
  const why = new GithubError({ kind: 'notSent', message: 'Too late.' });
  const going = () => {
    throw why;
  };
  const step = { kind: 'retarget', retarget: move } as const;
  const write = outcome(t.poller.runConversionStep(PLAYGROUND, step, undefined, going));
  await t.run();
  expect(await write).toEqual({ ok: false, error: why });
  expect(t.requests()).toEqual(log([0, 'GET /pulls/2']));
});

test('a review told right before it goes that it may not is never sent, however long it waited', async () => {
  const t = await Polling.start('review_not_going', []);
  const under = t.poller.writeChanging(
    [pr(1)],
    () => new Promise((resolve) => setTimeout(resolve, 2000)),
    { changes: [] },
  );
  const why = new GithubError({ kind: 'notSent', message: 'Too late.' });
  const asked: number[] = [];
  const going = () => {
    asked.push(t.now());
    throw why;
  };
  const review: ReviewWrite = {
    kind: 'review',
    head: FULL_SHA,
    variables: {
      pullRequestId: 'PR_1',
      commitOID: FULL_SHA,
      event: 'APPROVE',
      body: undefined,
      threads: undefined,
    },
  };
  const sent = outcome(t.poller.sendReview(pr(1), review, { going }));
  await t.finish(under);
  expect(await t.finish(sent)).toEqual({ ok: false, error: why });
  // It's asked in its turn, once what went before it is over.
  expect(asked).toHaveLength(1);
  expect(asked[0]).toBeGreaterThanOrEqual(2);
  expect(t.requests()).toEqual([]);
});

test('a write waiting out a pause is never sent once polling stops', async () => {
  const r = recorded();
  const t = await Polling.start('write_waiting_stopped', [limitedComment(r), ...retargeted(r)]);
  const first = outcome(postComment(t.poller));
  await t.run();
  await first;
  const write = outcome(t.poller.retarget(PLAYGROUND, { pr: 2, from: 'stack-a', to: 'main' }));
  await t.runUntil(10);
  t.poller.stop();
  const stopped = await write;
  expect(stopped.ok).toBe(false);
  await t.runUntil(120);
  expect(t.requests()).toEqual(log([0, 'POST /issues/1/comments']));
  expect(t.poller.hasUnfinishedWrites()).toBe(false);
});

/** REST's file-level comment on #1, as `sendReview` sends it. */
const FILE_COMMENT = {
  commit_id: FULL_SHA,
  path: 'a.rs',
  body: 'Hm.',
  subject_type: 'file' as const,
};

/** GitHub's answers to {@link FILE_COMMENT}, in order: each `tooFast` or `posted`. */
function fileComments(r: readonly Interaction[], answers: readonly ('tooFast' | 'posted')[]) {
  return answers.map((answered): Interaction => ({
    request: {
      method: 'POST',
      url: 'https://api.github.com/repos/rozed-dev/playground/pulls/1/comments',
      body: JSON.stringify(FILE_COMMENT),
    },
    response:
      answered === 'tooFast'
        ? answer(
            at(r, 0),
            422,
            [],
            `{"message":"Validation Failed","errors":[{"resource":"PullRequestReviewComment",
                "code":"unprocessable","field":"data","message":"was submitted too quickly"}]}`,
          ).response
        : answer(at(r, 0), 201, [], '{"node_id":"PRRC_1"}').response,
  }));
}

test('content github finds too fast holds every write a minute doubling with each in a row', async () => {
  const r = recorded();
  const t = await Polling.start('too_fast_holds_writes', [
    ...fileComments(r, ['tooFast', 'tooFast', 'posted', 'tooFast']),
    ...retargeted(r),
  ]);
  const write: ReviewWrite = { kind: 'postFileComment', body: FILE_COMMENT, head: FULL_SHA };
  const send = () => t.finish(t.poller.sendReview(pr(1), write));
  const refused = { refusal: 'tooFast', message: 'was submitted too quickly' };

  expect(await send()).toEqual(refused);
  // Every write waits a minute: a comment is refused, a base branch change waits for it.
  expect(t.poller.writesHeldUntil()).toBe(wall(60));
  expect(await send()).toEqual({ refusal: 'paused', until: wall(60) });
  // Polls aren't held: reads aren't content.
  expect(t.status()).toEqual(QUIET);
  const moved = await t.finish(
    t.poller.retarget(PLAYGROUND, { pr: 2, from: 'stack-a', to: 'main' }),
  );
  expect('base' in moved ? moved.base.ref : moved).toBe('main');

  // A base branch change says nothing about GitHub's limit on content, so the next refusal is the
  // second in a row: two minutes.
  const second = t.now();
  expect(await send()).toEqual(refused);
  expect(t.poller.writesHeldUntil()).toBe(wall(second + 120));
  // A comment GitHub takes ends the run: the next refusal, a second later, holds writes a minute.
  await t.runUntil(second + 120);
  expect(await send()).toMatchObject({ comment: 'PRRC_1' });
  expect(await send()).toEqual(refused);
  expect(t.poller.writesHeldUntil()).toBe(wall(second + 121 + 60));
  expect(t.requests()).toEqual(
    log(
      [0, 'POST /pulls/1/comments'],
      [60, 'GET /pulls/2'],
      [60, 'PATCH /pulls/2'],
      [second, 'POST /pulls/1/comments'],
      [second + 120, 'POST /pulls/1/comments'],
      [second + 121, 'POST /pulls/1/comments'],
    ),
  );

  // Timed by the monotonic clock: the wall clock set back an hour, or the Mac asleep for one, holds
  // writes for the minute left, no more and no less.
  const left = (t.poller.writesHeldUntil() ?? 0) - Date.now();
  t.sleep(-3600);
  expect((t.poller.writesHeldUntil() ?? 0) - Date.now()).toBe(left);
  t.sleep(7200);
  expect((t.poller.writesHeldUntil() ?? 0) - Date.now()).toBe(left);
  expect(await t.poller.sendReview(pr(1), write)).toMatchObject({ refusal: 'paused' });
});

test('a poller that replaces another holds writes after content github found too fast', async () => {
  const r = recorded();
  const t = await Polling.start('too_fast_replaced', fileComments(r, ['tooFast', 'tooFast']));
  const write: ReviewWrite = { kind: 'postFileComment', body: FILE_COMMENT, head: FULL_SHA };
  const send = () => t.finish(t.poller.sendReview(pr(1), write));
  const refused = { refusal: 'tooFast', message: 'was submitted too quickly' };

  expect(await send()).toEqual(refused);
  // Half a minute later the poller is replaced, as when Lo starts it again: the new one holds
  // writes for the half minute left.
  await t.runUntil(30);
  await t.restart();
  expect(await send()).toEqual({ refusal: 'paused', until: wall(60) });
  expect(t.poller.writesHeldUntil()).toBe(wall(60));
  // And it counts on from the old one's run: the next refusal is the second in a row, two minutes.
  await t.runUntil(60);
  expect(await send()).toEqual(refused);
  expect(t.poller.writesHeldUntil()).toBe(wall(180));
  expect(t.requests()).toEqual(log([0, 'POST /pulls/1/comments'], [60, 'POST /pulls/1/comments']));
});

test('writes waiting behind a poll github answers with a secondary limit are held', async () => {
  const r = recorded();
  const limited = answer(
    at(r, 0),
    403,
    [['retry-after', '60']],
    '{"message":"You have exceeded a secondary rate limit."}',
  );
  const t = await Polling.start(
    'writes_behind_limited_poll',
    [limited, ...recorded(), comment(r)],
    {
      delay: 1000,
    },
  );
  void t.poller.setOpen(pr(1));
  await t.run();
  // While the open PR's poll is in flight (0–1 s) and a write of 2 s is, a comment Lo refuses while
  // paused and a write that waits out a pause are asked for. GitHub's answer to the poll asks for a
  // minute from 1 s.
  await t.runUntil(0.5);
  const under = t.poller.writeChanging(
    [pr(1)],
    () => new Promise((resolve) => setTimeout(resolve, 2000)),
    { changes: [] },
  );
  const conversation = t.poller.addConversationComment(pr(1), 'PR_1', 'hi');
  const plain = postComment(t.poller);
  await t.finish(under);
  expect(await t.finish(conversation)).toEqual({ refusal: 'paused', until: wall(61) });
  expect(t.poller.writesHeldUntil()).toBe(wall(61));
  await t.runUntil(60);
  expect(t.requests().map(([secs]) => secs)).toEqual([0, 0]);
  expect(idOf(await t.finish(plain))).toBe(1);
  // It waited for the pause to end, then went once, between the polls that came due with it.
  const posted = t.requests().filter(([, what]) => what.startsWith('POST'));
  expect(posted).toHaveLength(1);
  expect(posted[0]?.[0]).toBeGreaterThanOrEqual(61);
});

test('an unstack reads its stack first and refuses when it holds other layers', async () => {
  const r = recorded();
  /** GitHub's stacks holding #1: stack 3, of `layers`. */
  const holding = (layers: readonly number[]): Interaction => ({
    request: {
      method: 'GET',
      url: 'https://api.github.com/repos/rozed-dev/playground/stacks?pull_request=1',
    },
    response: answer(
      at(r, 3),
      200,
      [],
      JSON.stringify([
        {
          number: 3,
          node_id: 'PRS_x',
          base: { ref: 'main' },
          open: true,
          pull_requests: layers.map((number) => ({
            number,
            state: 'open',
            draft: false,
            merged_at: null,
            head: { ref: `stack-${number}`, sha: 'a' },
          })),
        },
      ]),
    ).response,
  });
  const unstacked: Interaction = {
    request: {
      method: 'POST',
      url: 'https://api.github.com/repos/rozed-dev/playground/stacks/3/unstack',
    },
    response: { status: 204, headers: {} },
  };
  const t = await Polling.start('unstack_reads_first', [
    holding([1, 2, 4]),
    holding([1, 2]),
    unstacked,
  ]);
  // #4 was added on top since Lo made the stack of #1 and #2: unstacking would take it out too.
  expect(await t.finish(t.poller.unstack(PLAYGROUND, 3, [1, 2]))).toEqual({
    refusal: 'stackChanged',
  });
  expect(await t.finish(t.poller.unstack(PLAYGROUND, 3, [1, 2]))).toEqual({ left: undefined });
  expect(t.requests().map(([, what]) => what)).toEqual([
    'GET /stacks?pull_request=1',
    'GET /stacks?pull_request=1',
    'POST /stacks/3/unstack',
  ]);
});

test('a stack write given up on is never sent, waiting out a pause or in its turn', async () => {
  const r = recorded();
  const t = await Polling.start('stack_write_given_up', [
    limitedComment(r),
    ...retargeted(r),
    comment(r),
  ]);
  const first = outcome(postComment(t.poller));
  await t.run();
  await first;
  // Waiting out the pause.
  const waiting = new AbortController();
  const held = outcome(
    t.poller.retarget(PLAYGROUND, { pr: 2, from: 'stack-a', to: 'main' }, waiting.signal),
  );
  await t.runUntil(10);
  waiting.abort();
  expect((await held).ok).toBe(false);
  // In its turn, through the second it waits after the write before it: it ends at once.
  await t.runUntil(60);
  const before = postComment(t.poller);
  const turn = new AbortController();
  let ended = false;
  const spaced = outcome(
    t.poller.retarget(PLAYGROUND, { pr: 2, from: 'stack-a', to: 'main' }, turn.signal),
  ).finally(() => {
    ended = true;
  });
  await t.run();
  await t.finish(before);
  await t.run();
  expect(ended).toBe(false);
  turn.abort();
  await t.run();
  expect(ended).toBe(true);
  expect((await spaced).ok).toBe(false);
  await t.runUntil(120);
  expect(t.requests()).toEqual(
    log([0, 'POST /issues/1/comments'], [60, 'POST /issues/1/comments']),
  );
  expect(t.poller.hasUnfinishedWrites()).toBe(false);
});

/** A {@link WriteGuard} that says what it was asked, and throws what it's told to. */
class Guarding implements WriteGuard {
  readonly asked: string[] = [];
  refuses: 'begin' | 'check' | undefined;

  began(login: string, repos: readonly RepoRef[]): () => void {
    const what = `${login} ${repos.join(' ')}`;
    this.asked.push(`began ${what}`);
    if (this.refuses === 'begin') throw notSent();
    return () => this.asked.push(`over ${what}`);
  }

  check(login: string, repos: readonly RepoRef[]): void {
    this.asked.push(`check ${login} ${repos.join(' ')}`);
    if (this.refuses === 'check') throw notSent();
  }
}

function notSent(): GithubError {
  return new GithubError({ kind: 'notSent', message: 'Not as this account.' });
}

test('a write its guard stops is never sent, as it begins or at its turn', async () => {
  const r = recorded();
  const guard = new Guarding();
  const t = await Polling.start('guarded', [...recorded(), comment(r), comment(r)], {
    delay: 1000,
    guard,
  });
  const about = `rozed-bot ${PLAYGROUND.toString()}`;
  expect(idOf(await t.finish(postComment(t.poller)))).toBe(1);
  expect(guard.asked).toEqual([`began ${about}`, `check ${about}`, `over ${about}`]);

  // Stopped as it begins: no request, and nothing is on its way.
  guard.asked.length = 0;
  guard.refuses = 'begin';
  const begun = await outcome(postComment(t.poller));
  expect(begun.ok ? undefined : begun.error).toMatchObject({ detail: { kind: 'notSent' } });
  expect(guard.asked).toEqual([`began ${about}`]);
  expect(t.poller.hasUnfinishedWrites()).toBe(false);

  // Waiting its turn behind another, it's asked about again at its turn.
  guard.asked.length = 0;
  guard.refuses = undefined;
  const first = postComment(t.poller);
  const second = outcome(postComment(t.poller));
  // Once the second after the write before them is over, the first is on its way.
  await t.runUntil(2);
  expect(guard.asked).toEqual([`began ${about}`, `began ${about}`, `check ${about}`]);
  guard.refuses = 'check';
  await t.finish(first);
  const stopped = await t.finish(second);
  expect(stopped.ok ? undefined : stopped.error).toMatchObject({ detail: { kind: 'notSent' } });
  expect(t.requests().filter(([, what]) => what.startsWith('POST'))).toHaveLength(2);
  // It wasn't sent, so it can't have posted.
  expect(!stopped.ok && stopped.error instanceof GithubError && stopped.error.mayHavePosted()).toBe(
    false,
  );
});

// Comments and reviews: what each write reads again, with the review threads, your pending review
// and the timeline kept by made-up reads that count their runs.

/**
 * How often each of PR #1's review reads ran, and, for the timeline, whether each run was given
 * what Lo had.
 */
class ReviewRuns {
  threads = 0;
  pending = 0;
  readonly #timeline: boolean[] = [];

  /** Notes a run of the timeline's read, and whether it was given what Lo had. */
  ranTimeline(given: boolean): void {
    this.#timeline.push(given);
  }

  /** Whether each timeline run since the last call was given what Lo had. */
  timeline(): boolean[] {
    return this.#timeline.splice(0);
  }
}

/** PR #1's review threads: `count` of them, `PRRT_0` onwards, each with one posted comment, `PRRC_0` onwards. */
function reviewThreads(count: number): ReviewThreadList {
  return pendingReviewThreads(count, 0);
}

/** {@link reviewThreads}, the first `pending` of them in your pending review. */
function pendingReviewThreads(count: number, pending: number): ReviewThreadList {
  const nodes: Json[] = [];
  for (let n = 0; n < count; n++) {
    nodes.push({
      id: `PRRT_${n}`,
      path: 'a.rs',
      subjectType: 'LINE',
      diffSide: 'RIGHT',
      startDiffSide: null,
      line: 1,
      startLine: null,
      originalLine: 1,
      originalStartLine: null,
      isOutdated: false,
      isResolved: false,
      viewerCanReply: true,
      viewerCanResolve: true,
      viewerCanUnresolve: false,
      comments: {
        totalCount: 1,
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes: [
          {
            id: `PRRC_${n}`,
            author: { __typename: 'User', login: 'rozed-bot' },
            body: 'Hm.',
            state: n < pending ? 'PENDING' : 'SUBMITTED',
            createdAt: '2026-11-06T12:00:00Z',
            url: 'https://github.com/rozed-dev/playground/pull/1',
            isMinimized: false,
            minimizedReason: null,
            viewerCanUpdate: true,
            viewerCanDelete: true,
            commit: { oid: 'a' },
            originalCommit: { oid: 'a' },
          },
        ],
      },
    });
  }
  return { nodes: unchecked<ReviewThread[]>(nodes), missing: 0 };
}

/** An empty timeline, as new as the check says PR #1's is. */
const EMPTY_TIMELINE: PullRequestTimeline = {
  description: {
    author: undefined,
    body: '',
    createdAt: '1970-01-01T00:00:00Z',
    lastEditedAt: undefined,
  },
  items: [],
  leftOut: 0,
  count: 0,
  shownUpdatedAt: '2026-11-06T08:15:21Z',
  readInFullAt: '1970-01-01T00:00:00Z',
};

/**
 * Keeps PR #1's review threads, holding `threads`, your pending review and its timeline, with
 * made-up requests that count their runs in `runs`.
 */
function keepReviewReads(t: Polling, runs: ReviewRuns, threads: ReviewThreadList): void {
  void t.poller.readCached(pr(1), REVIEW_THREADS, () => {
    runs.threads += 1;
    return Promise.resolve(structuredClone(threads));
  });
  void t.poller.readCached(pr(1), PENDING_REVIEW, () => {
    runs.pending += 1;
    return Promise.resolve({ kind: 'read', review: undefined });
  });
  void t.poller.readCached(pr(1), TIMELINE, (_client, known) => {
    runs.ranTimeline(known !== undefined);
    return Promise.resolve(structuredClone(EMPTY_TIMELINE));
  });
}

/**
 * A mutation `operation` with `variables`, answered with `answered`, or the errors in it, for the
 * GraphQL request `like` made.
 */
function mutation(
  like: Interaction,
  operation: string,
  variables: Json,
  answered: Json,
): Interaction {
  const interaction = structuredClone(like);
  interaction.request.operation = operation;
  interaction.request.variables = variables;
  delete interaction.request.query_sha256;
  interaction.response = { status: 200, headers: {}, body: answered };
  return interaction;
}

/** The recorded poll of PR #1 with its review reads kept, run until they've each run once. */
async function reviewing(
  name: string,
  answers: readonly Interaction[],
  threads: ReviewThreadList,
  options?: PollingOptions,
): Promise<{ t: Polling; runs: ReviewRuns }> {
  const t = await Polling.start(name, [...recorded(), ...answers], options);
  const runs = new ReviewRuns();
  void t.poller.setOpen(pr(1));
  // Once its check is in, however slow, which the made-up reads aren't as it says.
  await t.runUntil(9);
  keepReviewReads(t, runs, threads);
  await t.run();
  await t.runUntil(10);
  expect([runs.threads, runs.pending]).toEqual([1, 1]);
  expect(runs.timeline()).toEqual([false]);
  return { t, runs };
}

/** What each write is planned on: the head the pull request is at. */
const HEAD = 'a3';

test('an edit reads the threads again or the whole timeline', async () => {
  const r = recorded();
  const edited = (operation: string, id: string, field: string) => {
    const root = `${operation.slice(0, 1).toLowerCase()}${operation.slice(1)}`;
    return mutation(
      at(r, 1),
      operation,
      { id, body: 'Edited.' },
      { data: { [root]: { [field]: { id } } } },
    );
  };
  const answers = [
    edited('UpdatePullRequestReviewComment', 'PRRC_0', 'pullRequestReviewComment'),
    edited('UpdateIssueComment', 'IC_1', 'issueComment'),
  ];
  const { t, runs } = await reviewing('edits_read_again', answers, reviewThreads(1));

  // The check sees no edit of a comment, so an edit in a thread reads the threads again.
  const thread: CommentId = { kind: 'thread', id: 'PRRC_0' };
  let edit = t.poller.editComment(pr(1), thread, 'Edited.');
  await t.run();
  await t.runUntil(20);
  await t.finish(edit);
  expect([runs.threads, runs.pending]).toEqual([2, 1]);
  expect(runs.timeline()).toEqual([]);

  // One on the pull request itself reads the timeline again, in full: not given what Lo has, since
  // the comment may be older than its newest page.
  const conversation: CommentId = { kind: 'conversation', id: 'IC_1' };
  edit = t.poller.editComment(pr(1), conversation, 'Edited.');
  await t.run();
  await t.runUntil(30);
  await t.finish(edit);
  expect(runs.threads).toBe(2);
  expect(runs.timeline()).toEqual([false]);
  // Its next refresh reads only what's new again.
  await t.runUntil(340);
  expect(runs.timeline()).toEqual([true]);
});

test('a write to a thread the check doesnt read reads the threads again', async () => {
  const r = recorded();
  const answers = [
    mutation(
      at(r, 1),
      'ResolveReviewThread',
      { threadId: 'PRRT_100' },
      { data: { resolveReviewThread: { thread: { id: 'PRRT_100', isResolved: true } } } },
    ),
    mutation(
      at(r, 1),
      'DeletePullRequestReviewComment',
      { id: 'PRRC_100' },
      { data: { deletePullRequestReviewComment: { pullRequestReview: { id: 'PRR_1' } } } },
    ),
    mutation(
      at(r, 1),
      'AddPullRequestReviewThreadReply',
      { pullRequestReviewThreadId: 'PRRT_100', body: 'Agreed.' },
      {
        data: {
          addPullRequestReviewThreadReply: {
            comment: {
              id: 'PRRC_200',
              state: 'SUBMITTED',
              pullRequestReview: { id: 'PRR_2', state: 'COMMENTED' },
            },
          },
        },
      },
    ),
  ];
  const { t, runs } = await reviewing('threads_past_the_check', answers, reviewThreads(101));

  const resolve = t.poller.resolveThread(pr(1), 'PRRT_100', true);
  await t.run();
  await t.runUntil(30);
  await t.finish(resolve);
  expect(runs.threads).toBe(2);
  // So are they after deleting a comment there, with the timeline in full: it counts the comments
  // of the comment's review.
  const deleted = t.poller.deleteComment(pr(1), { kind: 'thread', id: 'PRRC_100' });
  await t.run();
  await t.runUntil(40);
  await t.finish(deleted);
  expect(runs.threads).toBe(3);
  expect(runs.timeline()).toEqual([false]);
  // And after a reply posted there at once.
  const reply: ReviewWrite = {
    kind: 'postReply',
    head: HEAD,
    variables: {
      pullRequestReviewThreadId: 'PRRT_100',
      body: 'Agreed.',
      pullRequestReviewId: undefined,
    },
  };
  const sent = t.poller.sendReview(pr(1), reply);
  await t.run();
  await t.runUntil(50);
  const answered = await t.finish(sent);
  expect('comment' in answered ? answered.comment : answered).toBe('PRRC_200');
  expect(runs.threads).toBe(4);
  expect(runs.pending).toBe(1);
});

/** GitHub's answer to resolving PRRT_0, to editing or deleting PRRC_0, and to a reply, whatever else is asked. */
const REVIEW_ANSWERS: Record<string, Json> = {
  ResolveReviewThread: { resolveReviewThread: { thread: { id: 'PRRT_0', isResolved: true } } },
  UpdatePullRequestReviewComment: {
    updatePullRequestReviewComment: { pullRequestReviewComment: { id: 'PRRC_0' } },
  },
  DeletePullRequestReviewComment: {
    deletePullRequestReviewComment: { pullRequestReview: { id: 'PRR_1' } },
  },
  AddPullRequestReviewThreadReply: {
    addPullRequestReviewThreadReply: {
      comment: {
        id: 'PRRC_200',
        state: 'SUBMITTED',
        pullRequestReview: { id: 'PRR_2', state: 'COMMENTED' },
      },
    },
  },
};

/**
 * PR #1 on screen with its threads kept as `there` has them when each run is sent, `takes` seconds
 * before it's in, and the seconds spent reading them so far.
 */
async function slowThreads(
  name: string,
  there: { threads: ReviewThreadList },
  takes: number,
): Promise<{ t: Polling; spent: () => number }> {
  const r = recorded();
  const live = living(r, { head: 'one', title: 'Title' });
  const t = await Polling.start(name, r, {
    there: (what) => {
      const data = REVIEW_ANSWERS[what];
      return data === undefined ? live(what) : mutation(at(r, 1), what, {}, { data });
    },
  });
  let spent = 0;
  void t.poller.setOpen(pr(1));
  // Once its check is in, which has none of its threads.
  await t.run();
  void t.poller.readCached(pr(1), REVIEW_THREADS, async () => {
    const read = structuredClone(there.threads);
    for (let secs = 0; secs < takes; secs++) {
      spent += 1;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    return read;
  });
  await t.runUntil(20);
  return { t, spent: () => spent };
}

test('someone else’s thread shows soon though one reply after another goes while they’re read', async () => {
  const there = { threads: reviewThreads(101) };
  const { t, spent } = await slowThreads('replies_over_threads', there, 13);
  // One the check doesn't read, so each reply has the threads read again.
  const variables = {
    pullRequestReviewThreadId: 'PRRT_100',
    body: 'Agreed.',
    pullRequestReviewId: undefined,
  };
  const before = spent();
  const writing = setInterval(
    () => void t.poller.sendReview(pr(1), { kind: 'postReply', head: HEAD, variables }),
    10_000,
  );
  await t.runUntil(31);
  there.threads = reviewThreads(102);
  await t.runUntil(60);
  expect(t.poller.cachedRead(pr(1), REVIEW_THREADS)?.value.nodes).toHaveLength(102);
  // And GitHub isn't kept reading them for all that time.
  await t.runUntil(140);
  clearInterval(writing);
  expect(spent() - before).toBeLessThan(60);
});

const FIRST = { kind: 'thread', id: 'PRRC_0' } as const;

test.for<[string, (t: Polling) => Promise<unknown>, boolean[]]>([
  ['resolved', (t) => t.poller.resolveThread(pr(1), 'PRRT_0', true), [false]],
  ['edited', (t) => t.poller.editComment(pr(1), FIRST, 'Edited.'), [false]],
  // Its one comment gone, so is the thread, until GitHub is read since.
  ['deleted', (t) => t.poller.deleteComment(pr(1), FIRST), []],
])(
  'of the threads read before a write, only the one it changed stays as it’s shown: %s',
  async ([, write, written]) => {
    const there = { threads: reviewThreads(2) };
    const { t } = await slowThreads('write_over_threads', there, 3);
    /** Whether each thread is outdated, as the poller has them. */
    const outdated = () =>
      t.poller.cachedRead(pr(1), REVIEW_THREADS)?.value.nodes.map((thread) => thread.isOutdated);
    const { nodes } = reviewThreads(3);
    there.threads = { nodes: nodes.map((thread) => ({ ...thread, isOutdated: true })), missing: 0 };
    t.poller.readAfresh(pr(1), REVIEW_THREADS);
    await t.runUntil(21);
    await t.finish(write(t));
    expect(outdated()).toEqual([...written, false]);
    await t.runUntil(23);
    expect(outdated()).toEqual([...written, true, true]);
    // Read again since, it's as GitHub has it.
    await t.runUntil(27);
    expect(outdated()).toEqual([true, true, true]);
  },
);

test('threads first read as a write is answered come with what it answered', async () => {
  const there = { threads: reviewThreads(2) };
  const { t } = await slowThreads('write_over_first_threads', there, 25);
  const threads = () =>
    t.poller.cachedRead(pr(1), REVIEW_THREADS)?.value.nodes.map((thread) => thread.id);
  await t.finish(t.poller.deleteComment(pr(1), FIRST));
  expect(threads()).toBeUndefined();
  await t.runUntil(30);
  expect(threads()).toEqual(['PRRT_1']);
});

test('a refused second pending review reads your pending review again', async () => {
  const r = recorded();
  const refused = mutation(
    at(r, 1),
    'AddPullRequestReview',
    { pullRequestId: 'PR_1', commitOID: 'a3' },
    {
      data: { addPullRequestReview: null },
      errors: [
        {
          type: 'UNPROCESSABLE',
          path: ['addPullRequestReview'],
          message: 'User can only have one pending review per pull request',
        },
      ],
    },
  );
  const { t, runs } = await reviewing('pending_elsewhere', [refused], reviewThreads(1));

  // Lo planned a new review: one was started elsewhere since it last read yours.
  const start: ReviewWrite = {
    kind: 'startReview',
    head: HEAD,
    variables: {
      pullRequestId: 'PR_1',
      commitOID: 'a3',
      event: undefined,
      body: undefined,
      threads: undefined,
    },
  };
  const sent = t.poller.sendReview(pr(1), start);
  await t.run();
  await t.runUntil(20);
  expect(await t.finish(sent)).toEqual({ refusal: 'pendingReviewExists' });
  expect([runs.threads, runs.pending]).toEqual([2, 2]);
  expect(runs.timeline()).toEqual([]);
});

test('a reply that joined a pending review lo didnt know reads it again', async () => {
  const r = recorded();
  const joined = mutation(
    at(r, 1),
    'AddPullRequestReviewThreadReply',
    { pullRequestReviewThreadId: 'PRRT_0', body: 'Agreed.' },
    {
      data: {
        addPullRequestReviewThreadReply: {
          comment: {
            id: 'PRRC_9',
            state: 'PENDING',
            pullRequestReview: { id: 'PRR_elsewhere', state: 'PENDING' },
          },
        },
      },
    },
  );
  const { t, runs } = await reviewing('joined_pending', [joined], reviewThreads(1));

  // Sent to be posted at once, it went into a pending review started elsewhere.
  const reply: ReviewWrite = {
    kind: 'postReply',
    head: HEAD,
    variables: {
      pullRequestReviewThreadId: 'PRRT_0',
      body: 'Agreed.',
      pullRequestReviewId: undefined,
    },
  };
  const sent = t.poller.sendReview(pr(1), reply);
  await t.run();
  await t.runUntil(20);
  const answered = await t.finish(sent);
  expect('joinedPending' in answered ? answered.joinedPending : answered).toBe('PRR_elsewhere');
  expect([runs.threads, runs.pending]).toEqual([2, 2]);
  expect(runs.timeline()).toEqual([]);
});

/** Your pending review on PR #1, `PRR_1`, once a comment joins the one it has. */
const REVIEW = {
  id: 'PRR_1',
  author: { __typename: 'User', login: 'rozed-bot' },
  body: '',
  state: 'PENDING',
  createdAt: '2026-11-06T12:00:00Z',
  submittedAt: null,
  lastEditedAt: null,
  url: 'https://github.com/rozed-dev/playground/pull/1',
  isMinimized: false,
  commit: { oid: HEAD },
  comments: { totalCount: 2 },
};

/** GitHub's answer to a reply `PRRC_9` in PR #1's first thread. */
function withReplyAnswered(like: Interaction): Interaction {
  const [thread] = pendingReviewThreads(1, 1).nodes;
  const [first] = thread?.comments.nodes ?? [];
  const now = { ...first, id: 'PRRC_9', body: 'Agreed.', review: REVIEW };
  return mutation(
    like,
    'AddPullRequestReviewThreadReply',
    { pullRequestReviewThreadId: 'PRRT_0', body: 'Agreed.', pullRequestReviewId: 'PRR_1' },
    {
      data: {
        addPullRequestReviewThreadReply: {
          comment: {
            id: 'PRRC_9',
            state: 'PENDING',
            pullRequestReview: { id: 'PRR_1', state: 'PENDING' },
          },
          now: unchecked<Json>(now),
        },
      },
    },
  );
}

/** What {@link withReplyAnswered} answers. */
const REPLY: ReviewWrite = {
  kind: 'addReply',
  head: HEAD,
  variables: {
    pullRequestReviewThreadId: 'PRRT_0',
    body: 'Agreed.',
    pullRequestReviewId: 'PRR_1',
  },
};

/** The thread `id` GitHub's answer says comment `started`, on a line, started, whole. */
function threadMade(id: string, started: string): Json {
  const [thread] = pendingReviewThreads(1, 1).nodes;
  const [first] = thread?.comments.nodes ?? [];
  const nodes = [{ ...first, id: started, review: REVIEW }];
  return unchecked<Json>({ ...thread, id, comments: { ...thread?.comments, nodes } });
}

/** GitHub's answer to a comment `PRRC_9` on a line, which starts a thread of its own. */
function withThreadAnswered(like: Interaction): Interaction {
  const made = { id: 'PRRC_9', commit: { oid: HEAD }, pullRequestReview: { id: 'PRR_1' } };
  return mutation(like, 'AddPullRequestReviewThread', added(1), {
    data: {
      addPullRequestReviewThread: {
        thread: { id: 'PRRT_9', comments: { nodes: [made] } },
        now: threadMade('PRRT_9', 'PRRC_9'),
      },
    },
  });
}

test.for<[string, () => ReviewWrite, (like: Interaction) => Interaction]>([
  ['a reply', () => REPLY, withReplyAnswered],
  ['a comment on a line', () => addThread(1), withThreadAnswered],
])(
  'what a write answers is in the reads with its answer, over one from before it, until the next: %s',
  async ([, write, answered]) => {
    const answers = [answered(at(recorded(), 1))];
    // The write's own check takes a while: until it's in, what's shown is what was answered.
    const { t, runs } = await reviewing('write_answers_reads', answers, reviewThreads(1), {
      delay: slowCheck,
    });
    const comments = () =>
      t.poller
        .cachedRead(pr(1), REVIEW_THREADS)
        ?.value.nodes.flatMap((thread) => (thread.comments.nodes ?? []).map((each) => each?.id));
    // The threads are read, slowly, as the reply goes.
    const reads = [1, 2].map(() => Promise.withResolvers<ReviewThreadList>());
    const waiting = [...reads];
    await t.poller.readCached(pr(1), REVIEW_THREADS, () => {
      runs.threads += 1;
      const next = waiting.shift();
      if (!next) throw new Error('read once more');
      return next.promise;
    });
    t.poller.readAfresh(pr(1), REVIEW_THREADS);
    await t.run();
    expect(runs.threads).toBe(2);

    t.events();
    // Which comment it made is said before the reads hold it, for whoever draws them.
    const heard: unknown[] = [];
    const sent = t.poller.sendReview(pr(1), write(), {
      made: (posted) => heard.push([posted.comment, comments()]),
    });
    expect(await t.finish(sent)).toMatchObject({ comment: 'PRRC_9' });
    expect(heard).toEqual([['PRRC_9', ['PRRC_0']]]);
    expect(comments()).toEqual(['PRRC_0', 'PRRC_9']);
    expect(t.poller.cachedRead(pr(1), PENDING_REVIEW)?.value).toEqual({
      kind: 'read',
      review: { id: 'PRR_1', commit: { oid: HEAD }, comments: { totalCount: 2 } },
    });
    // Said once for each, before anything was read again.
    const said = t.events().filter((event) => event.startsWith('read '));
    expect(said).toEqual(['read ReviewThreads #1', 'read PendingReview #1']);
    expect([runs.threads, runs.pending]).toEqual([2, 1]);

    // GitHub's answer to the read is from before the reply.
    reads[0]?.resolve(reviewThreads(1));
    await t.run();
    expect(comments()).toEqual(['PRRC_0', 'PRRC_9']);
    // What's read since the reply is believed: it was deleted on GitHub's page. Your pending review
    // is read too, though the check has it as it was before the reply.
    await t.runUntil(20);
    reads[1]?.resolve(reviewThreads(1));
    await t.run();
    expect(comments()).toEqual(['PRRC_0']);
    expect(t.poller.cachedRead(pr(1), PENDING_REVIEW)?.value).toEqual({
      kind: 'read',
      review: undefined,
    });
    expect([runs.threads, runs.pending]).toEqual([3, 2]);
  },
);

test('what a write answered is read again once, though the check after it says nothing changed', async () => {
  const [thread] = reviewThreads(1).nodes;
  const now = unchecked<Json>({ ...thread, isResolved: true });
  const resolved = mutation(
    at(recorded(), 1),
    'ResolveReviewThread',
    { threadId: 'PRRT_0' },
    { data: { resolveReviewThread: { thread: { id: 'PRRT_0', isResolved: true }, now } } },
  );
  const { t, runs } = await reviewing('resolve_undone', [resolved], reviewThreads(1), {
    delay: slowCheck,
  });
  const states = () =>
    t.poller.cachedRead(pr(1), REVIEW_THREADS)?.value.nodes.map(({ isResolved }) => isResolved);
  await t.finish(t.poller.resolveThread(pr(1), 'PRRT_0', true));
  expect(states()).toEqual([true]);
  expect(runs.threads).toBe(1);
  // Someone unresolved it on GitHub's page before the check, which has it as it was at first.
  await t.runUntil(20);
  expect(states()).toEqual([false]);
  await t.runUntil(100);
  expect([runs.threads, runs.pending]).toEqual([2, 1]);
});

test('a resolve github answers without its thread has it resolved, for the reader to take back', async () => {
  const path = ['resolveReviewThread', 'now'];
  const resolved = mutation(
    at(recorded(), 1),
    'ResolveReviewThread',
    { threadId: 'PRRT_0' },
    {
      data: { resolveReviewThread: { thread: { id: 'PRRT_0', isResolved: true }, now: null } },
      errors: [{ type: 'INTERNAL', path, message: 'Something went wrong.' }],
    },
  );
  const { t, runs } = await reviewing('resolve_unsaid', [resolved], reviewThreads(1), {
    delay: slowCheck,
  });
  expect(await t.finish(t.poller.resolveThread(pr(1), 'PRRT_0', true))).toBeUndefined();
  expect(t.poller.cachedRead(pr(1), REVIEW_THREADS)?.value.nodes).toMatchObject([
    { isResolved: true, viewerCanResolve: false, viewerCanUnresolve: true },
  ]);
  expect(runs.threads).toBe(1);
  // Read again since, it's as GitHub has it.
  await t.runUntil(20);
  expect(runs.threads).toBe(2);
});

/** What a listener throws for a view that's gone. */
function noView(): never {
  throw new Error('no such view');
}

test('a write github took answers as done though what hears of it throws', async () => {
  const answers = [withReplyAnswered(at(recorded(), 1))];
  const { t } = await reviewing('listener_throws', answers, reviewThreads(1));
  const heard: string[] = [];
  t.poller.onEvent(noView);
  t.poller.onChange(noView);
  t.poller.onEvent((event) => heard.push(event.kind));
  expect(await t.finish(t.poller.sendReview(pr(1), REPLY))).toMatchObject({ comment: 'PRRC_9' });
  // Whoever is told after it hears all the same.
  expect(heard).toContain('read');
  expect(t.logs).toContain('following what changed: Error: no such view');
});

test('a write github took answers as done though who sent it throws on hearing so', async () => {
  const { t } = await reviewing(
    'sender_throws',
    [withReplyAnswered(at(recorded(), 1))],
    reviewThreads(1),
  );
  expect(await t.finish(t.poller.sendReview(pr(1), REPLY, { made: noView }))).toMatchObject({
    comment: 'PRRC_9',
  });
});

test.for<[string, number, string, boolean]>([
  ['is gone with its last comment', 0, '', false],
  ['stays with another comment', 1, '', true],
  ['stays with its summary', 0, 'Nearly there.', true],
])('your pending review %s, as a delete’s answer says', async ([, totalCount, body, stays]) => {
  const now = { ...REVIEW, body, comments: { totalCount }, replies: { nodes: [] } };
  const deleted = mutation(
    at(recorded(), 1),
    'DeletePullRequestReviewComment',
    { id: 'PRRC_0' },
    { data: { deletePullRequestReviewComment: { pullRequestReview: { id: 'PRR_1' }, now } } },
  );
  const threads = pendingReviewThreads(2, 2);
  const { t } = await reviewing('delete_from_pending', [deleted], threads, { delay: slowCheck });
  await t.finish(t.poller.deleteComment(pr(1), FIRST));
  expect(t.poller.cachedRead(pr(1), PENDING_REVIEW)?.value).toEqual({
    kind: 'read',
    review: stays ? { id: 'PRR_1', commit: { oid: HEAD }, comments: { totalCount } } : undefined,
  });
});

test('a write github took is taken when only what it left can’t be said', async () => {
  const answered = withReplyAnswered(at(recorded(), 1));
  const { data } = object(answered.response.body);
  const reply = object(object(data)['addPullRequestReviewThreadReply']);
  reply['now'] = null;
  object(answered.response.body)['errors'] = [
    {
      message: 'Something went wrong while executing your query.',
      path: ['addPullRequestReviewThreadReply', 'now', 'review', 'comments'],
    },
  ];
  const { t, runs } = await reviewing('write_answers_partly', [answered], reviewThreads(1));
  expect(await t.finish(t.poller.sendReview(pr(1), REPLY))).toEqual({
    joinedPending: undefined,
    review: 'PRR_1',
    thread: 'PRRT_0',
    comment: 'PRRC_9',
    now: undefined,
  });
  expect([runs.threads, runs.pending]).toEqual([1, 1]);
});

/** What adding a thread on line `line` of `a.rs` to your pending review `PRR_1` sends. */
function added(line: number): Json {
  return {
    pullRequestReviewId: 'PRR_1',
    path: 'a.rs',
    body: 'Hm.',
    subjectType: 'LINE',
    line,
    side: 'RIGHT',
  };
}

/** A thread on line `line` of `a.rs`, added to your pending review `PRR_1`. */
function addThread(line: number): ReviewWrite {
  return {
    kind: 'addThread',
    head: HEAD,
    variables: {
      pullRequestReviewId: 'PRR_1',
      path: 'a.rs',
      body: 'Hm.',
      subjectType: 'LINE',
      line,
      side: 'RIGHT',
      startLine: undefined,
      startSide: undefined,
    },
  };
}

test('a write refused because its review changed elsewhere reads it again', async () => {
  const r = recorded();
  const answers = [
    // Deleted elsewhere: "not found".
    mutation(at(r, 1), 'AddPullRequestReviewThread', added(1), {
      data: { addPullRequestReviewThread: null },
      errors: [
        {
          type: 'NOT_FOUND',
          path: ['addPullRequestReviewThread'],
          message: "Could not resolve to a node with the global id of 'PRR_1'.",
        },
      ],
    }),
    // A line outside the diff, in a review still pending.
    mutation(at(r, 1), 'AddPullRequestReviewThread', added(9), {
      data: { addPullRequestReviewThread: { thread: null } },
    }),
    mutation(
      at(r, 1),
      'ReviewState',
      { id: 'PRR_1' },
      { data: { node: { __typename: 'PullRequestReview', state: 'PENDING' } } },
    ),
  ];
  const { t, runs } = await reviewing('review_changed', answers, reviewThreads(1));

  let sent = t.poller.sendReview(pr(1), addThread(1));
  await t.run();
  await t.runUntil(20);
  expect(await t.finish(sent)).toEqual({ refusal: 'gone' });
  expect([runs.threads, runs.pending]).toEqual([2, 2]);
  // Refused as outside the diff, it may still have started a review elsewhere: read again.
  sent = t.poller.sendReview(pr(1), addThread(9));
  await t.run();
  await t.runUntil(30);
  expect(await t.finish(sent)).toEqual({ refusal: 'notInDiff' });
  expect([runs.threads, runs.pending]).toEqual([3, 3]);
  expect(runs.timeline()).toEqual([]);
});

test('a thread github put on a newer head reads the threads and your pending review again', async () => {
  const r = recorded();
  const pushed = 'b'.repeat(40);
  /** GitHub's answer to adding a thread on `line`, with its comment `id`, on the newer head. */
  const onNewerHead = (line: number, id: string) =>
    mutation(at(r, 1), 'AddPullRequestReviewThread', added(line), {
      data: {
        addPullRequestReviewThread: {
          thread: {
            id: `PRRT_${line}`,
            comments: {
              nodes: [{ id, commit: { oid: pushed }, pullRequestReview: { id: 'PRR_1' } }],
            },
          },
          now: threadMade(`PRRT_${line}`, id),
        },
      },
    });
  const deleted = mutation(
    at(r, 1),
    'DeletePullRequestReviewComment',
    { id: 'PRRC_5' },
    { data: { deletePullRequestReviewComment: { pullRequestReview: { id: 'PRR_1' } } } },
  );
  // Answered without saying it was deleted.
  const notDeleted = mutation(
    at(r, 1),
    'DeletePullRequestReviewComment',
    { id: 'PRRC_6' },
    { data: { deletePullRequestReviewComment: null } },
  );
  const answers = [onNewerHead(5, 'PRRC_5'), deleted, onNewerHead(6, 'PRRC_6'), notDeleted];
  const { t, runs } = await reviewing('thread_on_newer_head', answers, reviewThreads(1));
  t.requests();
  /** Every thread there was to show, whenever anything was said. */
  const shown = new Set<string>();
  t.poller.onEvent(() => {
    const threads = t.poller.cachedRead(pr(1), REVIEW_THREADS)?.value.nodes ?? [];
    for (const { id } of threads) shown.add(id);
  });
  /** What was said to be made, before the reads were to hold it. */
  const heard: unknown[] = [];
  const made = (by: Sent) => heard.push(by.comment);

  // Taken back out and refused: the threads and your pending review are read again once the delete,
  // in the add's turn, is done.
  let sent = t.poller.sendReview(pr(1), addThread(5), { made });
  await t.run();
  await t.runUntil(20);
  expect(await t.finish(sent)).toEqual({ refusal: 'headMoved', head: pushed });
  expect([runs.threads, runs.pending]).toEqual([2, 2]);
  // One that may be left on the newer head: read again, so the UI shows it there if it is.
  sent = t.poller.sendReview(pr(1), addThread(6), { made });
  await t.run();
  await t.runUntil(30);
  expect(await t.finish(sent)).toMatchObject({
    comment: 'PRRC_6',
    landedOn: { head: pushed, unsure: true },
  });
  expect([runs.threads, runs.pending]).toEqual([3, 3]);
  // Neither showed where it wasn't meant to go, for a second or less.
  expect([...shown]).toEqual(['PRRT_0']);
  expect(heard).toEqual([]);
  const writes = t.requests().filter(([, what]) => /^(Add|Delete|Review)/.test(what));
  expect(writes.map(([, what]) => what)).toEqual([
    'AddPullRequestReviewThread',
    'DeletePullRequestReviewComment',
    'AddPullRequestReviewThread',
    'DeletePullRequestReviewComment',
  ]);
});

/**
 * A comment whose answer was lost may have posted, into your pending review or not: the threads
 * and your pending review are read again, so the UI can look for it there.
 */
test('a comment whose answer was lost reads the threads and your pending review again', async () => {
  const r = recorded();
  const lost = mutation(at(r, 1), 'AddPullRequestReviewThread', added(1), {
    message: 'Server Error',
  });
  lost.response.status = 502;
  const { t, runs } = await reviewing('lost_answer', [lost], reviewThreads(1));

  const sent = outcome(t.poller.sendReview(pr(1), addThread(1)));
  await t.run();
  await t.runUntil(20);
  const answered = await t.finish(sent);
  const error = answered.ok ? undefined : answered.error;
  expect(error instanceof GithubError && error.mayHavePosted()).toBe(true);
  expect([runs.threads, runs.pending]).toEqual([2, 2]);
  expect(runs.timeline()).toEqual([]);
});

/**
 * A comment whose answer never begins is given up once GitHub would have answered, so the queue
 * goes on, and counts as an answer lost: it may have posted, so it's never sent again, and the
 * threads and your pending review are read again for it.
 */
test('a comment whose answer never begins is given up as lost and never sent again', async () => {
  const r = recorded();
  const unanswered = mutation(at(r, 1), 'AddPullRequestReviewThread', added(1), {
    data: { addPullRequestReviewThread: null },
  });
  const { t, runs } = await reviewing('unanswered_comment', [unanswered], reviewThreads(1), {
    // GitHub never answers it, as over a connection that stalled.
    delay: (what) => (what === 'AddPullRequestReviewThread' ? 60 * 60_000 : undefined),
  });
  t.requests();

  const sent = outcome(t.poller.sendReview(pr(1), addThread(1)));
  const answered = await t.finish(sent);
  // Sent at 10 s, and given up 15 s later.
  expect(t.now()).toBe(25);
  const error = answered.ok ? undefined : answered.error;
  expect(error instanceof GithubError && error.detail).toMatchObject({
    kind: 'network',
    failure: 'lost',
  });
  expect(error instanceof GithubError && error.mayHavePosted()).toBe(true);
  await t.runUntil(40);
  expect([runs.threads, runs.pending]).toEqual([2, 2]);
  const writes = t.requests().filter(([, what]) => what === 'AddPullRequestReviewThread');
  expect(writes).toEqual([[10, 'AddPullRequestReviewThread']]);
});

test('deleting a pending comment leaves the timeline alone', async () => {
  const r = recorded();
  const deleted = (id: string) =>
    mutation(
      at(r, 1),
      'DeletePullRequestReviewComment',
      { id },
      { data: { deletePullRequestReviewComment: { pullRequestReview: { id: 'PRR_1' } } } },
    );
  const answers = [deleted('PRRC_0'), deleted('PRRC_1')];
  const { t, runs } = await reviewing('delete_pending', answers, pendingReviewThreads(2, 1));

  // Your pending review isn't in the timeline. The threads, which no longer have it, are read again.
  let deleting = t.poller.deleteComment(pr(1), { kind: 'thread', id: 'PRRC_0' });
  await t.run();
  await t.runUntil(20);
  await t.finish(deleting);
  expect(runs.timeline()).toEqual([]);
  expect(runs.threads).toBe(2);
  // A posted one's review is, and may be past the newest page.
  deleting = t.poller.deleteComment(pr(1), { kind: 'thread', id: 'PRRC_1' });
  await t.run();
  await t.runUntil(30);
  await t.finish(deleting);
  expect(runs.timeline()).toEqual([false]);
});
