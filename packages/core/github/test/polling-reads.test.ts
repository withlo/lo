// Reads the poller keeps current and in its cache, on a fake clock: a made-up read whose requests
// send nothing, each counting itself and answering what the test set, and the stack trees' read
// of their layers, replaying `stacks_playground`'s answer.

import { cassette, type Interaction, type Json } from '@lo/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import {
  answer,
  array,
  at,
  comment,
  commentOn,
  LOGIN,
  object,
  log,
  Polling,
  postComment,
  postCommentOn,
  pr,
  recorded,
  repoAnswers,
  useFakeClock,
  wall,
  withBody,
  type Logged,
} from './support/polling.ts';
import type { GithubClient } from '../src/client.ts';
import { GithubError } from '../src/errors.ts';
import { MAX_PAGES } from '../src/files.ts';
import { PUSH_HISTORY_WATCHED } from '../src/push-history.ts';
import { readPullSummary, type PullSummary } from '../src/pulls.ts';
import {
  PULL_REQUEST_SIDEBAR,
  STACK_LAYERS,
  type ReadKind,
  type ReadMark,
} from '../src/poll/reads.ts';
import type { ReadPriorityNow } from '../src/poll/queue.ts';
import { took } from '../src/poll/took.ts';
import type { PullRef } from '../src/refs.ts';

beforeEach(useFakeClock);

afterEach(() => {
  vi.useRealTimers();
});

/**
 * What the made-up read reads: the value the test set. It watches what a push history watches, and
 * zero stands for a value one of whose parts couldn't be read.
 */
const COUNTED: ReadKind<number> = {
  name: 'Counted',
  watched: PUSH_HISTORY_WATCHED,
  complete: (value) => value !== 0,
};

/** How many times the read ran, and what it answers next: a value, or an error. */
class Answers {
  runs = 0;
  #next: { ok: true; value: number } | { ok: false; message: string } = { ok: true, value: 1 };

  answer(next: number | { error: string }): void {
    this.#next =
      typeof next === 'number' ? { ok: true, value: next } : { ok: false, message: next.error };
  }

  /** The read's request: counts itself and answers what was set. */
  readonly request = (): Promise<number> => {
    this.runs += 1;
    const next = this.#next;
    return next.ok
      ? Promise.resolve(next.value)
      : Promise.reject(new GithubError({ kind: 'decode', message: next.message }));
  };
}

/** Keeps a {@link COUNTED} read for `pull`: resolves with what the poller has once the cache answers. */
async function counted(t: Polling, pull: PullRef, answers: Answers): Promise<number | undefined> {
  return (await t.poller.readCached(pull, COUNTED, answers.request))?.value;
}

function cachedCount(t: Polling): number | undefined {
  return t.poller.cachedRead(pr(1), COUNTED)?.value;
}

/** PR #1's recorded check with `edit` made to it. */
function checkWith(
  r: readonly Interaction[],
  edit: (pull: Record<string, Json>) => void,
): Interaction {
  return withBody(at(r, 1), (body) => {
    edit(object(body, 'data', 'repository', 'pullRequest'));
  });
}

test('a cached read runs after the open prs poll and again when a field it watches changes', async () => {
  const r = recorded();
  const rollup = checkWith(r, (pull) => {
    pull['statusCheckRollup'] = { state: 'PENDING' };
  });
  const commented = checkWith(r, (pull) => {
    pull['statusCheckRollup'] = { state: 'PENDING' };
    object(pull, 'timelineItems')['updatedAt'] = '2026-11-06T12:00:00Z';
    object(pull, 'comments')['totalCount'] = 1;
  });
  const forcePushed = checkWith(r, (pull) => {
    pull['statusCheckRollup'] = { state: 'PENDING' };
    object(pull, 'timelineItems')['updatedAt'] = '2026-11-06T12:01:00Z';
    object(pull, 'comments')['totalCount'] = 1;
    object(pull, 'revisionEvents')['filteredCount'] = 1;
  });
  // You submit the review you had pending: the count of every review, which held it already, stays
  // as it was.
  const submitted = checkWith(r, (pull) => {
    pull['statusCheckRollup'] = { state: 'PENDING' };
    object(pull, 'timelineItems')['updatedAt'] = '2026-11-06T12:02:00Z';
    object(pull, 'comments')['totalCount'] = 1;
    object(pull, 'revisionEvents')['filteredCount'] = 1;
    const reviews = object(pull, 'submittedReviews');
    reviews['totalCount'] = Number(reviews['totalCount']) + 1;
  });
  const interactions = [
    at(r, 0),
    at(r, 6),
    at(r, 1),
    at(r, 1),
    rollup,
    commented,
    forcePushed,
    submitted,
    at(r, 2),
    ...repoAnswers(r),
  ];
  const t = await Polling.start('cached_read', interactions);
  const answers = new Answers();
  answers.answer(1);
  void t.poller.setOpen(pr(1));
  const atOnce = counted(t, pr(1), answers);
  await t.run();
  expect(await atOnce).toBeUndefined();
  expect(answers.runs).toBe(1);
  expect(cachedCount(t)).toBe(1);
  expect(t.events()).toContain('read Counted #1');

  // The checks' state isn't a field it watches, and a comment, which moves the timeline, changes
  // none.
  await t.runUntil(40);
  expect(answers.runs).toBe(1);
  expect(t.events()).toEqual(['check #1']);
  await t.runUntil(60);
  expect(answers.runs).toBe(1);
  expect(t.events()).toEqual(['check #1']);

  // A force-push: it's read again, after the poll. An unchanged answer says only that it was
  // confirmed.
  await t.runUntil(80);
  expect(answers.runs).toBe(2);
  expect(t.events()).toEqual(['check #1', 'confirmed Counted #1']);
  expect(cachedCount(t)).toBe(1);
  // A submitted review: it's read again.
  await t.runUntil(100);
  expect(answers.runs).toBe(3);
  await t.runUntil(120);
  expect(answers.runs).toBe(3);

  // The cache took the new stamp, so after a restart it isn't read again.
  await t.restart();
  void t.poller.setOpen(pr(1));
  void counted(t, pr(1), answers);
  await t.run();
  await t.runUntil(125);
  expect(answers.runs).toBe(3);
});

/**
 * PR #1's labels, reviewers, assignees and draft state as GitHub answers `PullRequestSidebar`, for
 * the GraphQL request `like` made: rozed-bot's latest review as `state`, and `labels`.
 */
function sidebarRead(like: Interaction, state: string, labels: Json[]): Interaction {
  const interaction = structuredClone(like);
  interaction.request.operation = 'PullRequestSidebar';
  interaction.request.variables = { owner: 'rozed-dev', name: 'playground', number: 1 };
  delete interaction.request.query_sha256;
  interaction.response = {
    status: 200,
    headers: {},
    body: {
      data: {
        rateLimit: null,
        repository: {
          pullRequest: {
            isDraft: false,
            labels: { nodes: labels },
            reviewRequests: { nodes: [] },
            latestReviews: {
              nodes: [{ author: { __typename: 'User', login: 'rozed-bot' }, state }],
            },
            assignees: { nodes: [] },
          },
        },
      },
    },
  };
  return interaction;
}

/**
 * Labels, review requests and dismissals don't always move the pull request's own `updatedAt`, and
 * the count of submitted reviews counts dismissed ones, so the sidebar also follows the timeline the
 * check counts.
 */
test('the sidebar is read again when the timeline or the pull request moves', async () => {
  const r = recorded();
  const rollup = checkWith(r, (pull) => {
    pull['statusCheckRollup'] = { state: 'PENDING' };
  });
  // A review dismissed: a new item of the timeline, and nothing else the check holds.
  const dismissed = checkWith(r, (pull) => {
    pull['statusCheckRollup'] = { state: 'PENDING' };
    const events = object(pull, 'timelineEvents');
    events['filteredCount'] = Number(events['filteredCount']) + 1;
    events['updatedAt'] = '2026-11-06T12:00:00Z';
  });
  // A label added: another item, and the pull request's own time.
  const labeled = checkWith(r, (pull) => {
    pull['statusCheckRollup'] = { state: 'PENDING' };
    const events = object(pull, 'timelineEvents');
    events['filteredCount'] = Number(events['filteredCount']) + 2;
    events['updatedAt'] = '2026-11-06T12:01:00Z';
    pull['updatedAt'] = '2026-11-06T12:01:00Z';
  });
  const api = { name: 'api', color: '2700AF' };
  const interactions = [
    at(r, 0),
    at(r, 6),
    at(r, 1),
    at(r, 1),
    rollup,
    dismissed,
    labeled,
    at(r, 2),
    sidebarRead(at(r, 1), 'CHANGES_REQUESTED', []),
    sidebarRead(at(r, 1), 'DISMISSED', []),
    sidebarRead(at(r, 1), 'DISMISSED', [api]),
    ...repoAnswers(r),
  ];
  const t = await Polling.start('sidebar_read', interactions);
  const reads = () => t.requests().filter(([, what]) => what === 'PullRequestSidebar').length;
  const sidebar = () => t.poller.cachedRead(pr(1), PULL_REQUEST_SIDEBAR)?.value;
  void t.poller.setOpen(pr(1));
  expect(await t.finish(t.poller.pullRequestSidebar(pr(1)))).toBeUndefined();
  await t.run();
  expect(reads()).toBe(1);
  expect(t.events()).toContain('read PullRequestSidebar #1');
  expect(sidebar()?.reviews).toEqual([
    { author: { login: 'rozed-bot', type: 'User' }, state: 'CHANGES_REQUESTED' },
  ]);

  // The checks' state isn't a field it watches.
  await t.runUntil(40);
  expect(reads()).toBe(0);
  expect(t.events()).toEqual(['check #1']);

  // The dismissal moves only the timeline.
  await t.runUntil(60);
  expect(reads()).toBe(1);
  expect(t.events()).toEqual(['check #1', 'read PullRequestSidebar #1']);
  expect(sidebar()?.reviews.map((review) => review.state)).toEqual(['DISMISSED']);

  await t.runUntil(80);
  expect(reads()).toBe(1);
  expect(sidebar()?.labels).toEqual([{ name: 'api', color: '2700af' }]);
  await t.runUntil(120);
  expect(reads()).toBe(0);
});

test('a cached read is refreshed every five minutes and kept across restarts', async () => {
  const t = await Polling.start('cached_read_refresh', recorded());
  const answers = new Answers();
  answers.answer(1);
  void t.poller.setOpen(pr(1));
  void counted(t, pr(1), answers);
  await t.run();
  t.events();

  // Like the details, every 5 minutes in the foreground. A new answer is sent.
  answers.answer(2);
  await t.runUntil(299);
  expect(answers.runs).toBe(1);
  await t.runUntil(300);
  expect(answers.runs).toBe(2);
  expect(t.events()).toEqual(['read Counted #1']);
  const refreshed = t.poller.cachedRead(pr(1), COUNTED);
  expect([refreshed?.value, refreshed?.fetchedAt]).toEqual([2, wall(300)]);
  // Not in the background.
  t.poller.setPresence('away');
  await t.run();
  await t.runUntil(1000);
  expect(answers.runs).toBe(2);
  t.poller.setPresence('front');
  await t.run();
  await t.runUntil(1001);
  expect(answers.runs).toBe(3);

  // After a restart, it's there at once, and since the check hasn't moved, it isn't read again.
  await t.restart();
  void t.poller.setOpen(pr(1));
  const atOnce = counted(t, pr(1), answers);
  await t.run();
  expect(await atOnce).toBe(2);
  await t.runUntil(1010);
  expect(answers.runs).toBe(3);
});

test('a cached read that settled isnt refreshed, only read again when it is asked for', async () => {
  const kind: ReadKind<number> = {
    ...COUNTED,
    settled: (value, fetchedAt) => value === 2 && fetchedAt === wall(300),
  };
  const t = await Polling.start('cached_read_refresh', recorded());
  const answers = new Answers();
  void t.poller.setOpen(pr(1));
  void t.poller.readCached(pr(1), kind, answers.request);
  await t.run();
  answers.answer(2);
  await t.runUntil(300);
  expect(answers.runs).toBe(2);
  await t.runUntil(1000);
  expect(answers.runs).toBe(2);
  t.poller.readAfresh(pr(1), kind);
  await t.run();
  expect(answers.runs).toBe(3);
});

test('a cached read nothing needs any more is made no more, and its cache stays', async () => {
  const t = await Polling.start('cached_read_refresh', recorded());
  const answers = new Answers();
  answers.answer(1);
  void t.poller.setOpen(pr(1));
  void counted(t, pr(1), answers);
  await t.run();
  expect(answers.runs).toBe(1);
  t.events();

  t.poller.forgetRead(pr(1), COUNTED);
  expect(cachedCount(t)).toBeUndefined();
  // Not on the 5-minute refresh, nor after it.
  answers.answer(2);
  await t.runUntil(301);
  expect(answers.runs).toBe(1);
  expect(t.events()).not.toContain('read Counted #1');
  // Asked for again, it starts from what the cache kept.
  const again = counted(t, pr(1), answers);
  await t.run();
  expect(await again).toBe(1);
});

/**
 * A read let go of while GitHub answers it, as a stack's overviews are once its tab closes: what
 * that run reads goes nowhere when it ends, not even to the read asked for since, which reads
 * afresh.
 */
test('a cached read let go of while it runs keeps nothing of that run', async () => {
  const t = await Polling.start('cached_read_let_go', recorded());
  const first = Promise.withResolvers<number>();
  const again = Promise.withResolvers<number>();
  const ran: string[] = [];
  void t.poller.setOpen(pr(1));
  void t.poller.readCached(pr(1), COUNTED, () => {
    ran.push('first');
    return first.promise;
  });
  await t.run();
  expect(ran).toEqual(['first']);
  t.events();

  t.poller.forgetRead(pr(1), COUNTED);
  void t.poller.readCached(pr(1), COUNTED, () => {
    ran.push('again');
    return again.promise;
  });
  first.resolve(1);
  await t.run();
  expect(ran).toEqual(['first', 'again']);
  expect(cachedCount(t)).toBeUndefined();
  expect(t.events()).not.toContain('read Counted #1');
  again.resolve(2);
  await t.run();
  expect(cachedCount(t)).toBe(2);
  expect(t.events()).toEqual(['read Counted #1']);
});

/**
 * A refresh that gives the same value says so, with when GitHub confirmed it: so does a read that
 * works again after one failed, though its value hasn't changed.
 */
test('a cached read that gives the same value says it was confirmed', async () => {
  const t = await Polling.start('cached_read_confirmed', recorded());
  const answers = new Answers();
  answers.answer(1);
  void t.poller.setOpen(pr(1));
  void counted(t, pr(1), answers);
  await t.run();
  expect(t.events()).toContain('read Counted #1');

  // The 5-minute refresh gives the same value.
  await t.runUntil(300);
  expect(answers.runs).toBe(2);
  expect(t.events()).toEqual(['confirmed Counted #1']);
  let confirmed = t.poller.cachedRead(pr(1), COUNTED);
  expect([confirmed?.value, confirmed?.fetchedAt]).toEqual([1, wall(300)]);

  // The next refresh fails, and the one after it gives the same value again.
  answers.answer({ error: 'bad gateway' });
  await t.runUntil(600);
  expect(answers.runs).toBe(3);
  expect(t.events()).toEqual([
    "failed to read Counted #1: couldn't read GitHub's answer: bad gateway",
  ]);
  answers.answer(1);
  await t.runUntil(620);
  expect(answers.runs).toBe(4);
  expect(t.events()).toEqual(['confirmed Counted #1']);
  confirmed = t.poller.cachedRead(pr(1), COUNTED);
  expect([confirmed?.value, confirmed?.fetchedAt]).toEqual([1, wall(620)]);
});

/**
 * A read loads what the cache holds without holding anything up: it has nothing at once, then the
 * cached value arrives with an event, and GitHub isn't asked meanwhile, nor after while the check
 * hasn't moved.
 */
test('a cached read can load the cache in the background', async () => {
  const t = await Polling.start('cached_read_background', recorded());
  const answers = new Answers();
  answers.answer(2);
  void t.poller.setOpen(pr(1));
  void counted(t, pr(1), answers);
  await t.run();
  expect(answers.runs).toBe(1);
  t.events();

  await t.restart();
  void t.poller.setOpen(pr(1));
  void t.poller.readCached(pr(1), COUNTED, answers.request);
  expect(cachedCount(t)).toBeUndefined();
  await t.run();
  await t.runUntil(10);
  expect(cachedCount(t)).toBe(2);
  expect(t.events(), 'the cached value arrives with an event').toContain('read Counted #1');
  expect(answers.runs).toBe(1);
});

/**
 * What a read that started after a mark finishes with is past the mark; what one that was under
 * way when it was taken reads isn't, as after a write whose answer was lost: that one may have read
 * before the write was done. The mark makes the read run again at once.
 */
test('only a read that started after a mark is past it', async () => {
  const t = await Polling.start('read_after_mark', recorded());
  let runs = 0;
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const held = [second.promise, first.promise];
  void t.poller.setOpen(pr(1));
  void t.poller.readCached(pr(1), COUNTED, async () => {
    runs += 1;
    const run = runs;
    await held.pop();
    return run;
  });
  await t.run();
  expect(runs, 'the first run is under way').toBe(1);

  const mark = t.poller.readAfresh(pr(1), COUNTED);
  await t.run();
  if (!mark) throw new Error('the read is kept');
  const after = (taken: ReadMark) => t.poller.readAfter(pr(1), COUNTED, taken)?.value;
  expect(after(mark)).toBeUndefined();
  first.resolve();
  await t.run();
  expect(cachedCount(t), "the first run's value is kept").toBe(1);
  expect(after(mark), 'but it started before the mark').toBeUndefined();
  expect(runs, 'the mark made it run again').toBe(2);

  second.resolve();
  await t.run();
  expect(after(mark)).toBe(2);
  // A mark before nothing runs: the next run is past it.
  const next = t.poller.readAfresh(pr(1), COUNTED);
  await t.run();
  if (!next) throw new Error('the read is kept');
  expect(after(next)).toBe(3);
});

/**
 * What a write's answer says of a read shows at once, before the read runs again. A run that started
 * before the answer may bring what was there before the write, so it doesn't undo it; one that
 * started after says what's there now.
 */
test("a read shows what a write's answer says of it until it's read again", async () => {
  const t = await Polling.start('took', recorded());
  const held: (() => void)[] = [];
  void t.poller.setOpen(pr(1));
  void t.poller.readCached(pr(1), COUNTED, async () => {
    const run = held.length + 1;
    await new Promise<void>((resolve) => held.push(resolve));
    return run;
  });
  await t.run();
  held[0]?.();
  await t.run();
  expect(cachedCount(t)).toBe(1);
  t.events();

  // Being read again as the write answers.
  t.poller.readAfresh(pr(1), COUNTED);
  await t.run();
  expect(held).toHaveLength(2);
  await t.runUntil(1);
  t.poller.took(pr(1), [took(COUNTED, () => 50)]);
  expect(cachedCount(t)).toBe(50);
  expect(t.events()).toContain('read Counted #1');
  await t.runUntil(2);
  held[1]?.();
  await t.run();
  expect(cachedCount(t), 'that run started before the answer').toBe(50);
  expect(held, 'so it runs again').toHaveLength(3);
  held[2]?.();
  await t.run();
  expect(cachedCount(t)).toBe(3);
});

/**
 * A mark makes a read that failed run at once, not after the wait its failure set: what waits on
 * it, such as a comment whose answer was lost, waits no longer than the read takes.
 */
test('a mark reads at once whatever wait a failure set', async () => {
  const t = await Polling.start('read_after_mark_failed', recorded());
  const answers = new Answers();
  answers.answer({ error: 'bad gateway' });
  void t.poller.setOpen(pr(1));
  void counted(t, pr(1), answers);
  await t.run();
  expect(answers.runs).toBe(1);

  // Its failure waits the open pull request's 20 s.
  answers.answer(5);
  const mark = t.poller.readAfresh(pr(1), COUNTED);
  await t.run();
  if (!mark) throw new Error('the read is kept');
  expect(answers.runs, 'the mark reads at once').toBe(2);
  expect(t.poller.readAfter(pr(1), COUNTED, mark)?.value).toBe(5);
});

/**
 * A run after a mark that brings only part of the value says so, and the mark passes once a later
 * run brings all of it. A mark is its read's only: a poller made again, whose runs count from the
 * start, or another pull request's read, call it stale rather than wait on it.
 */
test('a mark hears of a partial read and is stale on another read', async () => {
  const t = await Polling.start('read_since_mark', recorded());
  const answers = new Answers();
  answers.answer(1);
  void t.poller.setOpen(pr(1));
  void counted(t, pr(1), answers);
  await t.run();
  const since = (pull: PullRef, taken: ReadMark) => {
    const where = t.poller.readSince(pull, COUNTED, taken);
    return where.kind === 'read' ? { kind: 'read', read: where.read.value } : where;
  };

  // Zero is a value one of whose parts couldn't be read. The mark's run starts at once.
  answers.answer(0);
  const mark = t.poller.readAfresh(pr(1), COUNTED);
  await t.run();
  if (!mark) throw new Error('the read is kept');
  expect(since(pr(1), mark)).toEqual({ kind: 'partial' });
  expect(t.poller.readAfter(pr(1), COUNTED, mark)).toBeUndefined();
  // It's read again after the open pull request's wait, whole.
  answers.answer(7);
  await t.runUntil(30);
  expect(since(pr(1), mark)).toEqual({ kind: 'read', read: 7 });

  expect(since(pr(2), mark), "another's read").toEqual({ kind: 'stale' });
  await t.restart();
  void t.poller.setOpen(pr(1));
  void counted(t, pr(1), answers);
  await t.run();
  expect(since(pr(1), mark), 'a poller made again').toEqual({ kind: 'stale' });
});

test('a cached read that fails says so and is tried again at the open prs interval', async () => {
  const t = await Polling.start('cached_read_fails', recorded());
  const answers = new Answers();
  answers.answer({ error: 'no good' });
  void t.poller.setOpen(pr(1));
  void counted(t, pr(1), answers);
  await t.run();
  expect(answers.runs).toBe(1);
  expect(t.events()).toContain("failed to read Counted #1: couldn't read GitHub's answer: no good");
  // The pull request itself is fine, and polled as ever.
  expect(t.poller.check(pr(1))).toBeDefined();

  answers.answer(7);
  await t.runUntil(19);
  expect(answers.runs).toBe(1);
  await t.runUntil(20);
  expect(answers.runs).toBe(2);
  expect(t.events()).toEqual(['read Counted #1']);
  expect(cachedCount(t)).toBe(7);
});

/**
 * When a failed read is tried again is worked out once, by the wall clock, as it fails: asked again
 * while polls go on, with a monotonic clock that isn't in whole milliseconds, it's the same, so
 * what counts it down isn't told of a new time with each poll.
 */
test('a failed read says when it is tried again, the same each time it is asked', async () => {
  // A monotonic clock with a fraction of a millisecond that differs from one call to the next.
  let calls = 0;
  const t = await Polling.start('cached_read_fails', recorded(), {
    config: { monotonic: () => performance.now() + (calls++ % 3) * 0.3 },
  });
  const answers = new Answers();
  answers.answer({ error: 'no good' });
  void t.poller.setOpen(pr(1));
  void counted(t, pr(1), answers);
  await t.run();
  expect(answers.runs).toBe(1);
  const retryAt = t.poller.readRetryAt(pr(1), COUNTED);
  expect(retryAt, 'whole milliseconds').toSatisfy(Number.isInteger);
  expect((retryAt ?? 0) - Date.now()).toBeGreaterThan(19_000);
  expect((retryAt ?? 0) - Date.now()).toBeLessThanOrEqual(20_000);
  // Asked as each change the poller makes is heard, and as time goes on, the time stays.
  const asked: (number | undefined)[] = [];
  const stop = t.poller.onChange(() => asked.push(t.poller.readRetryAt(pr(1), COUNTED)));
  for (let second = 1; second < 20; second++) {
    await t.runUntil(second);
    asked.push(t.poller.readRetryAt(pr(1), COUNTED));
  }
  stop();
  expect(new Set(asked)).toEqual(new Set([retryAt]));

  answers.answer(7);
  await t.runUntil(20);
  expect(answers.runs).toBe(2);
  expect(t.poller.readRetryAt(pr(1), COUNTED), 'read, it waits on nothing').toBeUndefined();
});

test('a cached read whose refresh keeps failing waits longer each time', async () => {
  const t = await Polling.start('cached_read_refresh_fails', recorded());
  const answers = new Answers();
  void t.poller.setOpen(pr(1));
  void counted(t, pr(1), answers);
  await t.run();
  expect(answers.runs).toBe(1);

  // GitHub starts failing it, from its 5-minute refresh on.
  answers.answer({ error: 'bad gateway' });
  await t.runUntil(300);
  expect(answers.runs).toBe(2);
  await t.runUntil(319);
  expect(answers.runs).toBe(2);
  // It waits the open PR's 20 s, then 40, 80 and 160, then the 5-minute refresh's 300 each time:
  // tries at 320, 360, 440, 600, 900, 1200, 1500, 1800 and 2100 s.
  await t.runUntil(300 + 30 * 60);
  expect(answers.runs).toBe(11);
  expect(cachedCount(t)).toBe(1);

  // One that works again is read as before.
  answers.answer(5);
  await t.runUntil(2400);
  expect(answers.runs).toBe(12);
  expect(cachedCount(t)).toBe(5);
  await t.runUntil(2690);
  expect(answers.runs).toBe(12);
});

test('a cached read that isnt complete is kept and read again after a wait', async () => {
  const t = await Polling.start('cached_read_incomplete', recorded());
  const answers = new Answers();
  answers.answer(0);
  void t.poller.setOpen(pr(1));
  void counted(t, pr(1), answers);
  await t.run();
  expect(answers.runs).toBe(1);
  expect(cachedCount(t)).toBe(0);
  expect(t.events()).toContain('read Counted #1');

  // Nothing it watches changed, but it's read again after the open PR's interval, then waiting
  // longer each time, as a read that failed is.
  await t.runUntil(19);
  expect(answers.runs).toBe(1);
  await t.runUntil(20);
  expect(answers.runs).toBe(2);
  await t.runUntil(59);
  expect(answers.runs).toBe(2);
  answers.answer(4);
  await t.runUntil(60);
  expect(answers.runs).toBe(3);
  expect(cachedCount(t)).toBe(4);
  // Complete, it waits for its watched fields or the 5-minute refresh.
  await t.runUntil(359);
  expect(answers.runs).toBe(3);
});

test('a cached read waits while its pull request isnt open', async () => {
  const t = await Polling.start('cached_read_watched', recorded());
  const answers = new Answers();
  answers.answer(1);
  void counted(t, pr(1), answers);
  await t.run();
  await t.runUntil(200);
  expect(answers.runs).toBe(0);

  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(201);
  expect(answers.runs).toBe(1);
});

test('a write goes between the requests of a long cached read', async () => {
  const r = recorded();
  const t = await Polling.start('read_yields', [...recorded(), comment(r)], { delay: 1000 });
  let runs = 0;
  void t.poller.setOpen(pr(1));
  // A read of three requests, a second each.
  void t.poller.readCached(pr(1), COUNTED, async (client) => {
    runs += 1;
    for (let request = 0; request < 3; request++) {
      await client.get(pr(1).restPath(), readPullSummary);
    }
    return 1;
  });
  await t.run();
  // The open PR's poll and the repository's, with its rulesets, take the first six seconds; the
  // read starts at 6.
  await t.runUntil(7);
  expect(runs).toBe(1);
  const write = postComment(t.poller);
  await t.run();
  await t.runUntil(13);
  await t.finish(write);

  const requests = t.requests().filter(([secs]) => secs >= 6 && secs <= 9);
  expect(requests).toEqual(
    log(
      [6, 'GET /pulls/1'],
      [7, 'GET /pulls/1'],
      [8, 'POST /issues/1/comments'],
      [9, 'GET /pulls/1'],
    ),
  );
});

/** Another made-up read, named to come after {@link COUNTED}. */
const WAITED: ReadKind<number> = { name: 'Waited', watched: PUSH_HISTORY_WATCHED };

/**
 * A read someone on screen waits on for its first value, as a diff drawing its review threads does,
 * goes ahead of everything else due once the open pull request's check is in, and its requests go
 * ahead of the reads waiting in the account's queue, as an opening tab's overview reads do. The
 * reads waiting give way from the end of the open pull request's poll, so none takes the turn
 * before it. Only that run: once it has a value, it waits its turn as any poll does.
 */
test('the first run of a read someone waits on goes ahead of polls and waiting reads', async () => {
  const t = await Polling.start('read_first', recorded(), { delay: 1000 });
  const client = await t.accounts.client(LOGIN);
  const finished: string[] = [];
  const read = (name: string) => async (github: GithubClient) => {
    await github.get(pr(1).restPath(), readPullSummary);
    finished.push(name);
    return 1;
  };
  const waiting = (name: string) => void t.poller.queue.read(() => read(name)(client));
  void t.poller.setOpen(pr(1));
  await t.run();
  // While the open pull request's poll holds the queue, a tab's reads wait in it.
  waiting('tree');
  waiting('files');
  void t.poller.readCached(pr(1), WAITED, read('waited'), () => 'foreground');
  void t.poller.readCached(pr(1), COUNTED, read('counted'));
  await t.run();
  await t.runUntil(12);
  // The poll ends at 3, and the read waited on goes next, then the reads waiting, then the
  // repository's poll, from 6 to 9, then the other read.
  expect(finished).toEqual(['waited', 'tree', 'files', 'counted']);
  expect(t.requests().map(([secs]) => secs)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

  finished.length = 0;
  waiting('tree');
  waiting('files');
  t.poller.readAfresh(pr(1), WAITED);
  await t.run();
  await t.runUntil(16);
  expect(finished).toEqual(['tree', 'files', 'waited']);
});

/**
 * The reads someone on screen waits on keep the account's queue between them, and between the
 * requests of each, as a timeline's pages: a tab's reads waiting in it, as the diff's and the
 * tree's, go after them, rather than in a gap between two of their requests.
 */
test('reads waiting give way to the reads someone waits on, between them and their requests', async () => {
  const t = await Polling.start('read_first_kept', recorded(), { delay: 1000 });
  const client = await t.accounts.client(LOGIN);
  const finished: string[] = [];
  const read = (name: string, requests: number) => async (github: GithubClient) => {
    for (let made = 0; made < requests; made++) await github.get(pr(1).restPath(), readPullSummary);
    finished.push(name);
    return 1;
  };
  void t.poller.setOpen(pr(1));
  await t.run();
  void t.poller.queue.read(() => read('tree', 1)(client));
  void t.poller.readCached(pr(1), COUNTED, read('counted', 2), () => 'foreground');
  void t.poller.readCached(pr(1), WAITED, read('waited', 1), () => 'foreground');
  await t.run();
  await t.runUntil(8);
  // The poll, to 3, then the reads waited on, by name, two requests and one, then the tree's.
  expect(finished).toEqual(['counted', 'waited', 'tree']);
});

/**
 * Opening a pull request whose reads someone waits on for their first values, as a tab opening on
 * its timeline does, its poll asks the check, then those reads go, then its details, which nothing
 * on screen waits on.
 */
test('the details of a pr opened go after the reads someone waits on', async () => {
  const t = await Polling.start('details_after', recorded(), { delay: 1000 });
  const finished: string[] = [];
  const read = (name: string) => async (github: GithubClient) => {
    await github.get(pr(1).restPath(), readPullSummary);
    finished.push(name);
    return 1;
  };
  void t.poller.readCached(pr(1), WAITED, read('waited'), () => 'foreground');
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(6);
  expect(finished).toEqual(['waited']);
  expect(
    t
      .requests()
      .map(([, what]) => what)
      .filter((what) => what.startsWith('GET /pulls/1') || what.startsWith('PullRequest')),
  ).toEqual(['GET /pulls/1', 'PullRequestCheck', 'GET /pulls/1', 'PullRequest']);
  expect(t.events().filter((event) => event.includes('#1'))).toEqual([
    'summary #1: feat: stack layer A',
    'check #1',
    'read Waited #1',
    'details #1: feat: stack layer A',
  ]);
  expect(t.poller.pullRequest(pr(1))?.details.title).toBe('feat: stack layer A');
});

/**
 * Two views of one pull request, as a stack's layer in a tab and in a run's view: one waits on a
 * read of it for its first value while the other's read of it as its tab opened, which the open
 * poll waits for, is in the queue as a background read. That read goes, rather than give way to a
 * poll that waits for it.
 */
test('a tabs read of a pr opened goes while another view waits on a read of it', async () => {
  const t = await Polling.start('opened_read_waited', recorded(), { delay: 1000 });
  const client = await t.accounts.client(LOGIN);
  const finished: string[] = [];
  const read = (name: string) => async (github: GithubClient) => {
    await github.get(pr(1).restPath(), readPullSummary);
    finished.push(name);
    return 1;
  };
  void t.poller.readCached(pr(1), WAITED, read('waited'), () => 'foreground');
  const reading = Promise.withResolvers<PullSummary | undefined>();
  void t.poller.setOpen(pr(1), reading.promise);
  const opened = t.poller.queue.read(
    () => client.get(pr(1).restPath(), readPullSummary),
    undefined,
    () => 'background',
  );
  opened.then(reading.resolve, () => reading.resolve(undefined));
  await t.run();
  await t.runUntil(6);
  expect(finished).toEqual(['waited']);
  expect(await opened).toMatchObject({ number: 1 });
  expect(t.events().filter((event) => event.endsWith('#1') || event.includes('#1:'))).toEqual([
    'summary #1: feat: stack layer A',
    'check #1',
    'read Waited #1',
    'details #1: feat: stack layer A',
  ]);
});

/**
 * A pull request's files, which the diff and the tree each list from GitHub as a tab opens, are
 * read once for both, and kept a little while for whoever asks next, by head.
 */
test('a pull requests files are read once for everyone who asks', async () => {
  const files = cassette('rest_pull_files').interactions.map(({ interaction }) => interaction);
  const t = await Polling.start('pull_files_shared', [...recorded(), ...files], { delay: 1000 });
  const limits = { maxPages: MAX_PAGES, keepRequests: 0 };
  const asker = { wanted: () => true };
  const listed = Promise.all([
    t.poller.pullFiles(pr(2), 'head', limits, asker),
    t.poller.pullFiles(pr(2), 'head', limits, asker),
  ]);
  await t.run();
  await t.runUntil(3);
  const [diff, tree] = await listed;
  expect(diff.files.length).toBeGreaterThan(0);
  expect(tree).toBe(diff);
  const later = t.poller.pullFiles(pr(2), 'head', limits, asker);
  await t.run();
  expect(await later).toBe(diff);
  expect(t.requests().filter(([, what]) => what.includes('/files'))).toHaveLength(1);
});

/**
 * A pull request's files go as soon as who asks for them wants them. A tab opening on its timeline
 * waits on the timeline's first read first: the Files panel's list goes right after it (`next`),
 * still ahead of the repository's poll. A tab opening on its diff waits on the files: they go
 * first (`foreground`). One whose view changes to the diff while its files wait has them go first
 * from then on.
 */
test('a pull requests files go after the first read of the view on screen, or first for the diff', async () => {
  const files = cassette('rest_pull_files').interactions.map(({ interaction }) => interaction);
  const limits = { maxPages: MAX_PAGES, keepRequests: 0 };
  /** What finished, in order, with the files asked for as `priority` says when the tab opens. */
  const opening = async (priority: ReadPriorityNow, change?: () => void) => {
    const t = await Polling.start('pull_files_order', [...recorded(), ...files], { delay: 1000 });
    const finished: string[] = [];
    const timeline = async (github: GithubClient) => {
      await github.get(pr(1).restPath(), readPullSummary);
      finished.push('timeline');
      return 1;
    };
    void t.poller.readCached(pr(1), WAITED, timeline, () => 'foreground');
    void t.poller.setOpen(pr(1));
    void t.poller
      .pullFiles(pr(2), 'head', limits, { wanted: () => true, priority })
      .then(() => finished.push('files'));
    await t.run();
    change?.();
    await t.runUntil(12);
    const requests = t.requests().map(([, what]) => what);
    const place = (what: string) => requests.findIndex((each) => each.includes(what));
    return { finished, filesBeforeRepo: place('/files') < place('/pulls?state=open') };
  };
  const timelineOpen = await opening('next');
  expect(timelineOpen.finished).toEqual(['timeline', 'files']);
  expect(timelineOpen.filesBeforeRepo).toBe(true);
  expect((await opening('foreground')).finished).toEqual(['files', 'timeline']);
  let diffShown = false;
  const changed = await opening(
    () => (diffShown ? 'foreground' : 'next'),
    () => {
      diffShown = true;
    },
  );
  expect(changed.finished).toEqual(['files', 'timeline']);
});

/** Page `number` of PR #2's files, as GitHub links to it. */
function pageAt(number: number): string {
  return `https://api.github.com/repositories/1/pulls/2/files?per_page=100&page=${number}`;
}

/** PR #2's files in three pages, each linking to the next. */
function pagedFiles(): Interaction[] {
  const [page] = cassette('rest_pull_files').interactions.map(({ interaction }) => interaction);
  if (!page) throw new Error('the cassette has no page');
  /** `page` at `url`, linking to page `next`, if any. */
  const paged = (url: string, next?: number): Interaction => ({
    ...page,
    request: { ...page.request, url },
    response: {
      ...page.response,
      headers: {
        ...page.response.headers,
        ...(next === undefined ? {} : { link: `<${pageAt(next)}>; rel="next"` }),
      },
    },
  });
  return [paged(page.request.url, 2), paged(pageAt(2), 3), paged(pageAt(3))];
}

/** What a poller's requests were, in order, as what they read: polls and pages by kind. */
function kindsOf(t: Polling): string[] {
  return t
    .requests()
    .map(([, what]) => what)
    .flatMap((what) => {
      if (what.includes('/files')) return ['files'];
      if (what.includes('state=open')) return ['repo'];
      if (what.startsWith('GET /pulls/1')) return ['pull'];
      if (what.startsWith('PullRequestCheck')) return ['check'];
      if (what.startsWith('PullRequest')) return ['details'];
      return [];
    });
}

/**
 * A poll holds the queue for all its requests, so one that came between a pull request's pages of
 * files someone wants soon would hold them up: it waits for them instead, but for a poll tried at
 * once, as opening a pull request does.
 */
test('a poll waits for a pull requests files someone wants soon, rather than go between their pages', async () => {
  const t = await Polling.start('pull_files_pages', [...recorded(), ...pagedFiles()], {
    delay: 1000,
  });
  void t.poller.setOpen(pr(1));
  const limits = { maxPages: MAX_PAGES, keepRequests: 0 };
  const listed = t.poller.pullFiles(pr(2), 'head', limits, {
    wanted: () => true,
    priority: 'next',
  });
  await t.run();
  await t.runUntil(12);
  expect((await listed).files.length).toBeGreaterThan(0);
  const order = kindsOf(t).filter((kind) => kind === 'files' || kind === 'repo');
  expect(order.slice(0, 4)).toEqual(['files', 'files', 'files', 'repo']);
});

/** A made-up read named as a timeline is, read as a newest page and older ones. */
const PAGED: ReadKind<number> = { name: 'Timeline', watched: PUSH_HISTORY_WATCHED };

/**
 * A tab opening on its timeline draws the rows from its newest page, and splits pushes by the push
 * history. Once that page is in, the rest of the read goes aside: the push history goes, then the
 * pull request's files, all their pages, for the Files panel on screen beside it, then the older
 * pages, which are off screen until the reader scrolls back, then polls.
 */
test('a timelines older pages go after the push history and a pull requests files, ahead of polls', async () => {
  const t = await Polling.start('timeline_aside', [...recorded(), ...pagedFiles()], {
    delay: 1000,
  });
  const finished: string[] = [];
  let drawn = false;
  const page = async (github: GithubClient, name: string) => {
    await github.get(pr(1).restPath(), readPullSummary);
    finished.push(name);
  };
  void t.poller.readCached(
    pr(1),
    PAGED,
    async (github, _known, aside) => {
      await page(github, 'newest');
      drawn = true;
      aside();
      await page(github, 'older');
      await page(github, 'older');
      return 1;
    },
    () => 'foreground',
  );
  void t.poller.readCached(
    pr(1),
    WAITED,
    async (github) => {
      await page(github, 'pushes');
      return 1;
    },
    () => (drawn ? 'foreground' : 'background'),
  );
  void t.poller.setOpen(pr(1));
  const limits = { maxPages: MAX_PAGES, keepRequests: 0 };
  void t.poller
    .pullFiles(pr(2), 'head', limits, { wanted: () => true, priority: 'next' })
    .then(() => finished.push('files'));
  await t.run();
  await t.runUntil(20);
  expect(finished).toEqual(['newest', 'pushes', 'files', 'older', 'older']);
  // The open pull request's poll, then the newest page, the push history and the files; the
  // details the poll left for later wait for the files, not the older pages, which are off screen;
  // the repository's poll waits for them all.
  const kinds = kindsOf(t);
  expect(kinds.slice(0, 7)).toEqual(['pull', 'check', 'pull', 'pull', 'files', 'files', 'files']);
  expect(kinds.slice(7, 10)).toEqual(['pull', 'details', 'pull']);
  expect(kinds.indexOf('repo')).toBeGreaterThan(9);
  expect(t.events()).toContain('read Timeline #1');
});

/**
 * A stack's search starts with a request someone may wait on, then goes on for as many as 60 that
 * nobody does, each of them slow in a large repository.
 */
test('a search that goes on in the background has the polls due go between its pages', async () => {
  const t = await Polling.start('search_aside', recorded(), { delay: 1000 });
  const order: string[] = [];
  const page = async (github: GithubClient, name: string) => {
    await github.get(pr(1).restPath(), readPullSummary);
    order.push(name);
  };
  const pages = () => order.filter((each) => each === 'page').length;
  void t.poller.readCached(
    pr(1),
    PAGED,
    async (github, _known, aside) => {
      await page(github, 'first');
      aside('background');
      for (let made = 0; made < 30; made++) await page(github, 'page');
      return 1;
    },
    () => 'foreground',
  );
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(16);
  // The repository's poll and the details were due as it began.
  expect(kindsOf(t)).toEqual(expect.arrayContaining(['details', 'repo']));
  expect(pages()).toBeGreaterThan(0);
  // The open pull request's next poll comes due meanwhile, and goes between two pages.
  await t.runUntil(25);
  const meanwhile = t.requests().map(([, what]) => what);
  const check = meanwhile.indexOf('PullRequestCheck');
  expect(meanwhile[check - 1]).toBe('GET /pulls/1 (since)');
  expect(meanwhile[check - 2]).toBe('GET /pulls/1');
  expect(meanwhile[check + 1]).toBe('GET /pulls/1');
  expect(pages()).toBeLessThan(25);
  // A read someone waits on makes all its requests before the next page.
  void t.poller.readCached(
    pr(1),
    WAITED,
    async (github) => {
      await page(github, 'waited');
      await page(github, 'waited');
      return 1;
    },
    () => 'foreground',
  );
  await t.runUntil(30);
  const waited = order.indexOf('waited');
  expect(order.slice(waited, waited + 2)).toEqual(['waited', 'waited']);
  expect(pages()).toBeLessThan(30);
  await t.runUntil(80);
  expect(pages()).toBe(30);
  expect(t.events()).toContain('read Timeline #1');
});

/**
 * Starts a timeline-like read of PR #1 as a tab opening on its timeline does, its newest page then
 * `older` more, each request a second, its first run waited on; with the open pull request's poll.
 * `rest` stands in for the older pages, when given. What finished goes in `finished`.
 */
function pagedTimeline(
  t: Polling,
  finished: string[],
  older: number,
  rest?: (github: GithubClient) => Promise<number>,
): void {
  const page = async (github: GithubClient, name: string) => {
    await github.get(pr(1).restPath(), readPullSummary);
    finished.push(name);
  };
  void t.poller.readCached(
    pr(1),
    PAGED,
    async (github, _known, aside) => {
      await page(github, 'newest');
      aside();
      if (rest) return rest(github);
      for (let made = 0; made < older; made++) await page(github, 'older');
      return 1;
    },
    () => 'foreground',
  );
  void t.poller.setOpen(pr(1));
}

/** Whether `t` has yet to ask for a pull request's files. */
function beforeFiles(t: Polling): boolean {
  return !t.http.log.some(([, what]) => what.includes('/files'));
}

/**
 * The older pages of a timeline and the polls wait for a pull request's files someone wants soon,
 * but no longer than the files are read: once their read fails, or nobody wants them any more,
 * the older pages go, then the polls.
 */
test('the older pages and polls waiting on a pull requests files go once the files fail or nobody wants them', async () => {
  const limits = { maxPages: MAX_PAGES, keepRequests: 0 };
  /** What finished, and what was read, with `files` answering and the files wanted as `wanted` says. */
  const opening = async (files: Interaction[], wanted: (t: Polling) => boolean) => {
    const t = await Polling.start('timeline_files_end', [...recorded(), ...files], {
      delay: 1000,
    });
    const finished: string[] = [];
    pagedTimeline(t, finished, 2);
    void t.poller
      .pullFiles(pr(2), 'head', limits, { wanted: () => wanted(t), priority: 'next' })
      .then(
        () => finished.push('files'),
        () => finished.push('no files'),
      );
    await t.run();
    await t.runUntil(20);
    return { finished, kinds: kindsOf(t) };
  };
  const [first] = pagedFiles();
  if (!first) throw new Error('no page');
  const notFound = answer(
    first,
    404,
    [['content-type', 'application/json']],
    '{"message":"Not Found"}',
  );
  const failed = await opening([notFound], () => true);
  expect(failed.finished.toSorted()).toEqual(['newest', 'no files', 'older', 'older']);
  expect(failed.kinds.filter((kind) => kind === 'files')).toHaveLength(1);
  expect(failed.kinds).toContain('repo');
  // Nobody wants them once their first page is read.
  const unwanted = await opening(pagedFiles(), beforeFiles);
  expect(unwanted.finished.toSorted()).toEqual(['newest', 'no files', 'older', 'older']);
  expect(unwanted.kinds.filter((kind) => kind === 'files')).toHaveLength(1);
  expect(unwanted.kinds).toContain('repo');
});

/**
 * The rest of a timeline read that fails partway, beside the poll loop, fails as a read does: the
 * view hears why, the read waits before it's tried again, and the polls that waited for it go.
 */
test('a timeline read that fails after its newest page says so and frees the polls', async () => {
  const t = await Polling.start('timeline_fails', recorded(), { delay: 1000 });
  const finished: string[] = [];
  pagedTimeline(t, finished, 0, async (github) => {
    await github.get(pr(1).restPath(), readPullSummary);
    throw new GithubError({ kind: 'decode', message: 'a page that makes no sense' });
  });
  await t.run();
  await t.runUntil(15);
  expect(finished).toEqual(['newest']);
  expect(t.events()).toContain(
    "failed to read Timeline #1: couldn't read GitHub's answer: a page that makes no sense",
  );
  expect(t.poller.readRetryAt(pr(1), PAGED)).toBeDefined();
  expect(kindsOf(t)).toContain('repo');
});

/**
 * A tab that closes lets go of its timeline's read: the older pages beside the poll loop stop at
 * the next one's turn, as a pull request's files nobody wants do, and nothing says it failed.
 */
test('a timelines older pages stop once its read is let go of', async () => {
  const t = await Polling.start('timeline_let_go', recorded(), { delay: 1000 });
  const finished: string[] = [];
  pagedTimeline(t, finished, 3);
  await t.run();
  // The open pull request's poll from 0 to 2, the newest page to 3, the first older page to 4.
  await t.runUntil(3.5);
  expect(finished).toEqual(['newest']);
  t.poller.forgetRead(pr(1), PAGED);
  await t.run();
  await t.runUntil(15);
  expect(finished).toEqual(['newest', 'older']);
  expect(t.events().filter((event) => event.includes('Timeline'))).toEqual([]);
  expect(t.logs.filter((line) => line.includes('Timeline'))).toEqual([]);
  expect(kindsOf(t)).toContain('repo');
});

/**
 * A tab that closes and opens again asks for its timeline anew: a read the first one started,
 * which ends after that, is no one's, and leaves the new read as it is, to its own run.
 */
test('a read let go of and asked for again isnt written by the run from before', async () => {
  const t = await Polling.start('timeline_again', recorded(), { delay: 1000 });
  const finished: string[] = [];
  pagedTimeline(t, finished, 1);
  await t.run();
  await t.runUntil(3.5);
  t.poller.forgetRead(pr(1), PAGED);
  const again = t.poller.readCached(
    pr(1),
    PAGED,
    async (github) => {
      await github.get(pr(1).restPath(), readPullSummary);
      finished.push('again');
      return 2;
    },
    () => 'foreground',
  );
  await t.run();
  // The run from before ends at 4: nothing of it is kept.
  await t.runUntil(4.5);
  expect(finished).toEqual(['newest', 'older']);
  expect(t.poller.cachedRead(pr(1), PAGED)).toBeUndefined();
  await t.runUntil(8);
  expect(finished).toEqual(['newest', 'older', 'again']);
  expect(t.poller.cachedRead(pr(1), PAGED)?.value).toBe(2);
  await again;
});

/**
 * Overdue polls bunch up, as after an offline spell or a rate-limit pause. Opening a pull request
 * forces its poll, which the reads waiting give way to, the Files panel's files among them: it goes
 * ahead of the overdue ones, which wait for the files, rather than behind them, which would wait
 * forever.
 */
test('a forced open poll goes ahead of overdue polls, which wait for the files someone wants soon', async () => {
  const t = await Polling.start('forced_ahead', [...recorded(), ...pagedFiles()], { delay: 1000 });
  void t.poller.watch(pr(2));
  await t.run();
  await t.runUntil(120);
  // The tab opens PR #1 and reads it itself, until 125, while PR #2's poll and its repository's
  // come due.
  const reading = Promise.withResolvers<PullSummary | undefined>();
  void t.poller.setOpen(pr(1), reading.promise);
  const finished: string[] = [];
  void t.poller.readCached(
    pr(1),
    WAITED,
    async (github: GithubClient) => {
      await github.get(pr(1).restPath(), readPullSummary);
      finished.push('waited');
      return 1;
    },
    () => 'foreground',
  );
  await t.run();
  await t.runUntil(125);
  reading.resolve(undefined);
  await t.run();
  // The tree asks for the files once it knows the head, a moment later.
  await t.runUntil(125.2);
  const limits = { maxPages: MAX_PAGES, keepRequests: 0 };
  void t.poller
    .pullFiles(pr(2), 'head', limits, { wanted: () => true, priority: 'next' })
    .then(() => finished.push('files'));
  await t.run();
  await t.runUntil(160);
  expect(finished).toEqual(['waited', 'files']);
});

/**
 * A single read someone at the screen waits on, as asking whether to trust a repo does, goes ahead
 * of the reads waiting in the account's queue, once the request in flight is done. Without saying
 * so, it waits its turn behind them.
 */
test('a read once someone waits on goes ahead of waiting reads', async () => {
  for (const [priority, answered] of [
    ['foreground', 4],
    ['background', 6],
  ] as const) {
    const t = await Polling.start(`read_once_${priority}`, recorded(), { delay: 1000 });
    const client = await t.accounts.client(LOGIN);
    const waiting = () =>
      void t.poller.queue.read(() => client.get(pr(1).restPath(), readPullSummary));
    void t.poller.setOpen(pr(1));
    await t.run();
    // While the open pull request's poll holds the queue, from 0 to 3, a tab's two reads wait.
    waiting();
    waiting();
    await t.runUntil(1);
    const read = t.poller.readOnce(
      async (github) => {
        await github.get(pr(1).restPath(), readPullSummary);
        return t.now();
      },
      undefined,
      priority,
    );
    expect(await t.finish(read)).toBe(answered);
  }
});

/** `stacks_playground`'s recorded StackLayers answer, for PR #1 and #2, and the IDs it asked for. */
function stackLayersAnswer(): { both: Interaction; ids: string[] } {
  const found = cassette('stacks_playground').interactions.find(
    ({ interaction }) => interaction.request.operation === 'StackLayers',
  );
  if (!found) throw new Error('no StackLayers answer');
  const ids = array(found.interaction.request.variables, 'ids').map(String);
  return { both: found.interaction, ids };
}

/** The recorded `StackLayers` answer about PR #2 alone, and the one about both, with their IDs. */
function topAndBoth(): { top: Interaction; both: Interaction; ids: string[] } {
  const { both, ids } = stackLayersAnswer();
  const top = withBody(both, (body) => {
    array(body, 'data', 'nodes').splice(0, 1);
  });
  object(top.request.variables)['ids'] = [ids[1] ?? ''];
  return { top, both, ids };
}

/** When each `StackLayers` request in `requests` was sent. */
function stackLayerReads(requests: readonly Logged[]): number[] {
  return requests.filter(([, what]) => what === 'StackLayers').map(([secs]) => secs);
}

function layerNumbers(t: Polling): number[] | undefined {
  return t.poller.cachedRead(pr(1), STACK_LAYERS)?.value.layers.map((layer) => layer.number);
}

test('stack layers are read after the open prs poll and at once for other layers', async () => {
  const r = recorded();
  const { top, both, ids } = topAndBoth();
  const [, second = ''] = ids;
  const interactions = [at(r, 0), at(r, 6), at(r, 1), at(r, 2), both, top, ...repoAnswers(r)];
  const t = await Polling.start('stack_layers', interactions);
  void t.poller.setOpen(pr(1));
  const atOnce = t.poller.stackLayers(pr(1), [second]);
  await t.run();
  expect(await atOnce).toBeUndefined();
  expect(stackLayerReads(t.requests())).toEqual([0]);
  expect(t.events()).toContain('read StackLayers #1');
  expect(layerNumbers(t)).toEqual([2]);

  // Asking about the same layer again reads nothing new, while the open PR's check doesn't change.
  let held = t.poller.stackLayers(pr(1), [second]);
  await t.run();
  expect((await held)?.value.layers.map((layer) => layer.number)).toEqual([2]);
  await t.runUntil(60);
  expect(stackLayerReads(t.requests())).toEqual([]);

  // Asking about a layer it doesn't read gives what it holds, and reads both at once.
  held = t.poller.stackLayers(pr(1), ids);
  await t.run();
  expect((await held)?.value.ids).toEqual(ids.slice(1));
  expect(stackLayerReads(t.requests())).toEqual([60]);
  const layers = t.poller.cachedRead(pr(1), STACK_LAYERS)?.value;
  expect([layers?.ids, layerNumbers(t)]).toEqual([ids, [1, 2]]);

  // Another tree asking about one of them, or both in another order, shares that read.
  void t.poller.stackLayers(pr(1), [second]);
  await t.run();
  void t.poller.stackLayers(pr(1), ids.toReversed());
  await t.run();
  await t.runUntil(120);
  expect(stackLayerReads(t.requests())).toEqual([]);
});

test('asking about other layers while they are read reads them again', async () => {
  const { top, both, ids } = topAndBoth();
  const [, second = ''] = ids;
  const t = await Polling.start('stack_layers_in_flight', [...recorded(), both, top], {
    delay: 1000,
  });
  void t.poller.setOpen(pr(1));
  void t.poller.stackLayers(pr(1), [second]);
  await t.run();
  // The open PR's poll and the repository's, with its rulesets, take the first six seconds; PR
  // #2's layer is read from 6 to 7.
  await t.runUntil(6);
  expect(stackLayerReads(t.requests())).toEqual([6]);
  void t.poller.stackLayers(pr(1), ids);
  await t.run();
  await t.runUntil(10);
  // The answer about PR #2 alone isn't taken as the answer about both.
  expect(stackLayerReads(t.requests())).toEqual([7]);
  expect(t.poller.cachedRead(pr(1), STACK_LAYERS)?.value.ids).toEqual(ids);
  await t.runUntil(60);
  expect(stackLayerReads(t.requests())).toEqual([]);
});

test('writes to another layer read the layers again once a burst is over', async () => {
  const r = recorded();
  const { both, ids } = stackLayersAnswer();
  const t = await Polling.start('stack_layers_written', [
    ...recorded(),
    both,
    comment(r),
    commentOn(r, 2),
  ]);
  void t.poller.setOpen(pr(1));
  void t.poller.stackLayers(pr(1), ids);
  await t.run();
  await t.runUntil(30);
  expect(stackLayerReads(t.requests())).toEqual([0]);

  // Writes to the open PR, such as viewed marks, aren't read back: its tab holds them.
  const write = postComment(t.poller);
  await t.run();
  await t.runUntil(40);
  await t.finish(write);
  expect(stackLayerReads(t.requests())).toEqual([]);

  // Three comments on PR #2, the layer above, a second apart: one read, two seconds after the
  // last.
  for (let n = 0; n < 3; n++) {
    const onTwo = postCommentOn(t.poller, 2);
    await t.run();
    await t.runUntil(t.now() + 1);
    await t.finish(onTwo);
  }
  await t.runUntil(50);
  expect(stackLayerReads(t.requests())).toEqual([44]);
});

/** A made-up read named as the review threads are, which a view waits on. */
const THREADS: ReadKind<number> = { name: 'ReviewThreads', watched: PUSH_HISTORY_WATCHED };

/**
 * A read someone waits on failed and waits out its backoff, and the reader tries again, as the
 * Threads panel does, while the Files panel's files are read at `next` and the loop sleeps until
 * they're in. The backoff ends between the files' pages, and they give way to the read from then:
 * the loop wakes to run it, rather than leave both waiting until it next looks of itself.
 */
test('a read someone waits on whose backoff ends while polls wait for the files goes at once', async () => {
  const t = await Polling.start('retry_due', [...recorded(), ...pagedFiles()], { delay: 1000 });
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(5);
  let fail = true;
  const finished: [string, number][] = [];
  const request = async (github: GithubClient) => {
    await github.get(pr(1).restPath(), readPullSummary);
    if (fail) {
      fail = false;
      throw new GithubError({ kind: 'decode', message: 'GitHub had a problem' });
    }
    finished.push(['threads', t.now()]);
    return 1;
  };
  void t.poller.readCached(pr(1), THREADS, request, () => 'foreground');
  await t.run();
  await t.runUntil(8);
  const retryWall = t.poller.readRetryAt(pr(1), THREADS);
  if (retryWall === undefined) throw new Error('the read waits for nothing');
  const retrySecs = (retryWall - wall(0)) / 1000;
  // Just before the backoff ends, the panel's files start, and the reader tries again.
  await t.runUntil(retrySecs - 1.5);
  const limits = { maxPages: MAX_PAGES, keepRequests: 0 };
  void t.poller
    .pullFiles(pr(2), 'head', limits, { wanted: () => true, priority: 'next' })
    .then(() => finished.push(['files', t.now()]));
  void t.poller.readCached(pr(1), THREADS, request, () => 'foreground');
  await t.run();
  await t.runUntil(retrySecs + 20);
  expect(finished.map(([what]) => what).toSorted()).toEqual(['files', 'threads']);
  expect(Math.max(...finished.map(([, when]) => when))).toBeLessThan(retrySecs + 10);
});

/**
 * GitHub couldn't be reached, and the loop waits out the backoff for a read someone waits on.
 * Another feature's read gets an answer meanwhile, so GitHub can be reached again: the loop wakes
 * to run the read at once, rather than wait out the rest of the backoff, and the Files panel's
 * files asked for after go once it's in.
 */
test('a read waiting out a backoff goes once another read gets an answer, then the files', async () => {
  const t = await Polling.start('offline_clear', [...recorded(), ...pagedFiles()], {
    delay: 1000,
  });
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(5);
  t.http.offline = true;
  // The open pull request's next poll fails.
  for (let secs = 6; secs < 60 && !t.status().offline; secs++) await t.runUntil(secs);
  expect(t.status().offline).toBeDefined();
  t.http.offline = false;
  const finished: [string, number][] = [];
  void t.poller.readCached(
    pr(1),
    THREADS,
    async (github: GithubClient) => {
      await github.get(pr(1).restPath(), readPullSummary);
      finished.push(['threads', t.now()]);
      return 1;
    },
    () => 'foreground',
  );
  await t.run();
  await t.runUntil(24.5);
  await t.finish(t.poller.readOnce((github) => github.get(pr(1).restPath(), readPullSummary)));
  // The answer ends the backoff, and the read waited on goes at once, before anything else wakes
  // the loop.
  await t.runUntil(27);
  expect(finished.map(([what]) => what)).toEqual(['threads']);
  const limits = { maxPages: MAX_PAGES, keepRequests: 0 };
  void t.poller
    .pullFiles(pr(2), 'head', limits, { wanted: () => true, priority: 'next' })
    .then(() => finished.push(['files', t.now()]));
  await t.run();
  await t.runUntil(70);
  expect(finished.map(([what]) => what)).toEqual(['threads', 'files']);
  expect(finished.find(([what]) => what === 'files')?.[1]).toBeLessThan(35);
});
