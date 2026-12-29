// Reads the poller keeps current and in its cache, on a fake clock: a made-up read whose requests
// send nothing, each counting itself and answering what the test set, and the stack trees' read
// of their layers, replaying `stacks_playground`'s answer.

import { cassette, type Interaction, type Json } from '@lo/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import {
  Polling,
  READS,
  answer,
  array,
  at,
  comment,
  commentOn,
  hold,
  living,
  log,
  object,
  postComment,
  postCommentOn,
  pr,
  recorded,
  repoAnswers,
  type Logged,
  type PullThere,
  useFakeClock,
  wall,
  withBody,
} from './support/polling.ts';
import type { GithubClient } from '../src/client.ts';
import { GithubError } from '../src/errors.ts';
import { filesHead, MAX_PAGES, readDiffEntries } from '../src/files.ts';
import type { ReadPriority } from '../src/poll/queue.ts';
import { PUSH_HISTORY_WATCHED } from '../src/push-history.ts';
import { readPullSummary, type PullSummary } from '../src/pulls.ts';
import {
  PULL_REQUEST_SIDEBAR,
  STACK_LAYERS,
  type ReadKind,
  type ReadMark,
} from '../src/poll/reads.ts';
import type { FilesAsker } from '../src/poll/shared-files.ts';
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
  // A monotonic clock with a fraction of a millisecond that grows from one call to the next.
  let calls = 0;
  const t = await Polling.start('cached_read_fails', recorded(), {
    config: { monotonic: () => performance.now() + calls++ * 0.0003 },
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
  await t.runUntil(21);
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

test('a write goes while a long cached read is under way', async () => {
  const r = recorded();
  const t = await Polling.start('read_and_write', [...recorded(), comment(r)], { delay: 1000 });
  void t.poller.setOpen(pr(1));
  // A read of three requests, a second each, once the open PR's check is in.
  void t.poller.readCached(pr(1), COUNTED, async (client) => {
    for (let request = 0; request < 3; request++) {
      await client.get(pr(1).restPath(), readPullSummary);
    }
    return 1;
  });
  await t.run();
  await t.runUntil(2.5);
  await t.finish(postComment(t.poller));
  await t.runUntil(5);
  const own = ['GET /pulls/1', 'POST /issues/1/comments'];
  expect(t.requests().filter(([secs, what]) => secs > 0 && own.includes(what))).toEqual(
    log(
      [1, 'GET /pulls/1'],
      [2, 'GET /pulls/1'],
      [2, 'POST /issues/1/comments'],
      [3, 'GET /pulls/1'],
    ),
  );
  expect(cachedCount(t)).toBe(1);
});

/** Another made-up read, named to come after {@link COUNTED}. */
const WAITED: ReadKind<number> = { name: 'Waited', watched: PUSH_HISTORY_WATCHED };

/**
 * Opening a pull request, its poll asks for it and its check at once, then its views' reads and its
 * details go together: none of them waits for another, whatever each is called.
 */
test('the reads and the details of a pr opened go together once its check is in', async () => {
  const t = await Polling.start('opened_together', recorded(), { delay: 1000 });
  const finished: Logged[] = [];
  const read = (name: string) => async (github: GithubClient) => {
    await github.get(pr(1).restPath(), readPullSummary);
    finished.push([t.now(), name]);
    return 1;
  };
  void t.poller.readCached(pr(1), WAITED, read('waited'), () => 'foreground');
  void t.poller.readCached(pr(1), COUNTED, read('counted'));
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(3);
  expect(log(...finished)).toEqual([
    [2, 'counted'],
    [2, 'waited'],
  ]);
  const requests = t.requests().filter(([, what]) => what.startsWith('PullRequest'));
  expect(requests).toEqual([
    [0, 'PullRequestCheck'],
    [1, 'PullRequest'],
  ]);
});

/**
 * A made-up read whose first run goes beside the first check: how many comments PR #1 has, which the
 * check says too. A write that comments changes it, as it does a timeline.
 */
const BESIDE: ReadKind<number> = {
  name: 'Timeline',
  watched: ['/comments', '/headRefOid'],
  agrees: (value, check) => value === check.comments.totalCount,
};

/** PR #1 as GitHub has it: how many comments, and when it last changed, in seconds from the start. */
interface Commented {
  comments: number;
  changed: number;
}

/** The same read, as one that goes early: its check dates a comment. */
const EARLY: ReadKind<number> = {
  ...BESIDE,
  watched: [...BESIDE.watched, '/updatedAt'],
  early: true,
  predates: (value, check) => value < check.comments.totalCount,
};

/** How GitHub answers {@link besideCheck}'s requests, and how Lo asks. */
interface Answering {
  /** How far GitHub's clock is ahead of this computer's, in seconds. */
  ahead?: number;
  /** How many comments each run of the read in turn finds, or how it fails, but for as it is. */
  finds?: readonly (number | 'fails' | undefined)[];
  /** How long it takes over the check, and over the read, in seconds. */
  taking?: { check: number; read: number };
  /** Until when it fails the check, in seconds from the start. */
  failsUntil?: number;
  /** Until when its checks are of before the last change, in seconds from the start. */
  behindUntil?: number;
  /** The kind of read. */
  kind?: ReadKind<number>;
  /** Whether Lo glances at the pull request too, every 3 seconds. */
  glances?: boolean;
}

/**
 * Opens PR #1, as GitHub has it in `there` whenever it's asked, with a read of it that takes a second,
 * half as long as its check. Notes when each run went, and whether each `read` event amends the first.
 * It's checked every 10 seconds.
 */
async function besideCheck(
  name: string,
  there: Commented,
  {
    ahead = 0,
    finds = [],
    taking = { check: 2, read: 1 },
    failsUntil = 0,
    behindUntil = 0,
    kind = BESIDE,
    glances = false,
  }: Answering = {},
) {
  const r = recorded();
  const first = { ...there };
  const dated = (now: Commented) => new Date(wall(now.changed + ahead)).toISOString();
  const failed = { ...at(r, 1), response: { status: 502, headers: {}, body: null } };
  // Not the poll's own read of the pull request, which it would share.
  const path = `/repos/${pr(1).repo.toString()}/issues/1`;
  const read = { ...at(r, 1), response: { status: 200, headers: {}, body: null } };
  const runs: number[] = [];
  let check: () => Interaction = () => failed;
  const t = await Polling.start(name, [...r, comment(r)], {
    ahead,
    config: { openInterval: 10_000, ...(glances ? { glanceInterval: 3000 } : {}) },
    delay(what) {
      if (what === 'PullRequestCheck') return taking.check * 1000;
      if (what.startsWith('POST')) return 500;
      return what === 'GET /issues/1' ? taking.read * 1000 : 1000;
    },
    there(what) {
      if (what === 'GET /issues/1') return finds[runs.length - 1] === 'fails' ? failed : read;
      if (/^GET \/pulls\/1( |$)/.test(what) && kind.early) {
        return withBody(at(r, 0), (body) => {
          object(body)['updated_at'] = dated(there);
        });
      }
      return what === 'PullRequestCheck' ? check() : undefined;
    },
  });
  check = () => {
    if (t.now() < failsUntil) return failed;
    const now = t.now() < behindUntil ? first : there;
    return checkWith(r, (pull) => {
      pull['comments'] = { totalCount: now.comments };
      pull['updatedAt'] = dated(now);
    });
  };
  const amends: boolean[] = [];
  t.poller.onEvent((event) => {
    if (event.kind === 'read') amends.push(event.amends === true);
  });
  const keep = () => {
    void t.poller.setOpen(pr(1));
    void t.poller.readCached(pr(1), kind, async (github) => {
      runs.push(t.now());
      const found = finds[runs.length - 1];
      const value = typeof found === 'number' ? found : there.comments;
      return github.get(path, () => value);
    });
  };
  keep();
  await t.run();
  return { t, runs, amends, keep, value: () => t.poller.cachedRead(pr(1), kind)?.value };
}

test('a first read goes beside the first check, and once where that says it’s current', async () => {
  const { t, runs, amends, keep, value } = await besideCheck('beside_check', {
    comments: 3,
    changed: -60,
  });
  // It shows as it comes, before the check does.
  await t.runUntil(1);
  expect([value(), t.poller.check(pr(1))]).toEqual([3, undefined]);
  await t.runUntil(100);
  expect([runs, amends]).toEqual([[0], [false]]);
  // The cache has what it was read at, so Lo started again doesn't read it again.
  await t.restart();
  keep();
  await t.runUntil(140);
  expect([runs, value()]).toEqual([[0], 3]);
});

test.for<[string, Commented]>([
  ['dates a change to after it was sent', { comments: 3, changed: 1 }],
  // GitHub's dates are cut to the second.
  ['dates a change to the second it was sent in', { comments: 3, changed: 0 }],
  ['has a change without a date', { comments: 4, changed: -60 }],
])('a first read is read again where the check %s', async ([, there]) => {
  const { t, runs, value } = await besideCheck('beside_check_old', there, { finds: [3] });
  // It shows meanwhile, and what's read since takes its place.
  await t.runUntil(1);
  expect([runs, value()]).toEqual([[0], 3]);
  await t.runUntil(100);
  expect([runs, value()]).toEqual([[0, 2], there.comments]);
});

test('what puts a first read right isn’t news, and what comes later is', async () => {
  const there = { comments: 4, changed: 0 };
  const { t, amends, value } = await besideCheck('beside_check_news', there, { finds: [3] });
  await t.runUntil(3);
  expect([amends, value()]).toEqual([[false, true], 4]);
  there.comments = 5;
  there.changed = 10;
  await t.runUntil(60);
  expect([amends, value()]).toEqual([[false, true, false], 5]);
});

test.for<[string, number, Commented, number[]]>([
  // Which is in half an hour by this computer's.
  ['it’s current as of an hour ago', 5400, { comments: 3, changed: -3600 }, [0]],
  // Which was an hour ago by this computer's.
  ['it changed as the read went', -3600, { comments: 3, changed: 0 }, [0, 2]],
])('a first read goes by github’s clock where %s by that', async ([, ahead, there, runs]) => {
  const beside = await besideCheck('beside_check_clock', there, { ahead });
  await beside.t.runUntil(100);
  expect(beside.runs).toEqual(runs);
});

test('a first read that went before this computer slept is read again for a change since', async () => {
  const { t, runs } = await besideCheck('beside_check_slept', { comments: 3, changed: 30 });
  // A minute, which the clock that times requests doesn't count.
  vi.setSystemTime(Date.now() + 60_000);
  await t.runUntil(10);
  expect(runs).toHaveLength(2);
});

test('a first read is read again once github dates a change to it late', async () => {
  const there = { comments: 3, changed: -60 };
  const { t, runs } = await besideCheck('beside_check_late', there);
  await t.runUntil(10);
  expect(runs).toEqual([0]);
  // The first check had the change, as a push has threads move, before it had its date.
  there.changed = 1;
  await t.runUntil(30);
  expect(runs).toHaveLength(2);
  // A date alone says nothing of it after that.
  there.changed = 40;
  await t.runUntil(100);
  expect(runs).toHaveLength(2);
});

test.for<[string, Commented, number[]]>([
  ['once where that says it’s current', { comments: 3, changed: -60 }, [0]],
  ['again where that has a change', { comments: 4, changed: -60 }, [0, 3]],
])('a first read that comes in after the check is read %s', async ([, there, runs]) => {
  const taking = { check: 1, read: 3 };
  const slow = await besideCheck('beside_check_slow', there, { finds: [3], taking });
  await slow.t.runUntil(100);
  expect(slow.runs).toEqual(runs);
});

test('what comes to a first read once a check has held it is news', async () => {
  const there = { comments: 3, changed: -60 };
  const { t, runs, amends } = await besideCheck('beside_check_held', there);
  await t.runUntil(5);
  // A change without a date, soon after.
  there.comments = 4;
  await t.runUntil(16);
  expect([runs, amends]).toEqual([
    [0, 14],
    [false, false],
  ]);
});

test('what comes to a first read while this computer sleeps is news', async () => {
  const there = { comments: 4, changed: 30 };
  const { t, runs, amends } = await besideCheck('beside_check_slept_on', there, { finds: [3] });
  await t.runUntil(1);
  vi.setSystemTime(Date.now() + 60_000);
  await t.runUntil(5);
  expect([runs, amends]).toEqual([
    [0, 2],
    [false, false],
  ]);
});

test('a first check that comes late has those after it looked at for a late date too', async () => {
  const there = { comments: 3, changed: -60 };
  const { t, runs } = await besideCheck('beside_check_late_check', there, { failsUntil: 35 });
  await t.runUntil(45);
  expect(runs).toEqual([0]);
  there.changed = 39;
  await t.runUntil(100);
  expect(runs).toHaveLength(2);
});

test('with no check coming in, a first read is read again as it gets old, and as it’s asked for', async () => {
  const there = { comments: 3, changed: -60 };
  const { t, runs, value } = await besideCheck('beside_check_none', there, {
    failsUntil: Infinity,
  });
  await t.runUntil(299);
  expect([runs, value()]).toEqual([[0], 3]);
  await t.runUntil(310);
  expect(runs).toEqual([0, 300]);
  there.comments = 4;
  const refreshed = t.poller.refresh(pr(1)).then(value);
  await t.runUntil(320);
  expect([await refreshed, runs.length]).toEqual([4, 3]);
});

test('a first read asked for again before the check is read again', async () => {
  const { t, runs } = await besideCheck('beside_check_again', { comments: 3, changed: -60 });
  await t.runUntil(1);
  void t.poller.refresh(pr(1));
  await t.runUntil(100);
  expect(runs).toHaveLength(2);
});

test('a write between a first read and the first check has it read again', async () => {
  const { t, runs, value } = await besideCheck('beside_check_write', { comments: 3, changed: -60 });
  await t.runUntil(1);
  expect(value()).toBe(3);
  // In before the check, which doesn't say what it changed.
  void postComment(t.poller);
  await t.runUntil(10);
  expect(runs).toHaveLength(2);
  await t.runUntil(100);
  expect(runs).toHaveLength(2);
});

test('a change a glance finds is read beside the check, and once more as it’s seconds old', async () => {
  const there = { comments: 3, changed: -60 };
  const glancing = { kind: EARLY, glances: true };
  const { t, runs, amends, value } = await besideCheck('early_glance', there, glancing);
  await t.runUntil(4);
  expect(runs).toEqual([0]);
  Object.assign(there, { comments: 4, changed: 4 });
  // The glance at 5 s hears of it at 6, and its check comes at 8.
  await t.runUntil(7.5);
  expect([runs, value()]).toEqual([[0, 6], 4]);
  await t.runUntil(30);
  expect([runs, amends]).toEqual([
    [0, 6, 8],
    [false, false],
  ]);
});

test('a change that isn’t in what goes early has it read no more than one that is', async () => {
  const there = { comments: 3, changed: -60 };
  const { t, runs } = await besideCheck('early_other', there, {
    kind: EARLY,
    glances: true,
    taking: { check: 5, read: 1 },
  });
  await t.runUntil(10);
  // A new title, which the check from before says nothing of.
  there.changed = 10;
  await t.runUntil(40);
  expect(runs).toEqual([0, 12, 17]);
});

test('a second change just after one a glance found is news too', async () => {
  const there = { comments: 3, changed: -60 };
  const glancing = { kind: EARLY, glances: true };
  const { t, amends, value } = await besideCheck('early_news', there, glancing);
  await t.runUntil(4);
  Object.assign(there, { comments: 4, changed: 4 });
  await t.runUntil(7.5);
  Object.assign(there, { comments: 5, changed: 7 });
  await t.runUntil(30);
  expect([amends, value()]).toEqual([[false, false, false], 5]);
});

test('a change from a while ago is read once, beside the check, as its tab comes back', async () => {
  const there = { comments: 3, changed: -60 };
  const { t, runs, value } = await besideCheck('early_back', there, { kind: EARLY });
  await t.runUntil(5);
  void t.poller.watch(pr(1));
  void t.poller.setOpen(undefined);
  Object.assign(there, { comments: 4, changed: 20 });
  await t.runUntil(60);
  expect(runs).toEqual([0]);
  void t.poller.setOpen(pr(1));
  await t.runUntil(62.5);
  expect([runs, value()]).toEqual([[0, 61], 4]);
  await t.runUntil(100);
  expect(runs).toHaveLength(2);
});

test('a change while lo was closed is read once, beside the check', async () => {
  const there = { comments: 3, changed: -60 };
  const { t, runs, keep, value } = await besideCheck('early_restart', there, { kind: EARLY });
  await t.runUntil(5);
  Object.assign(there, { comments: 4, changed: 10 });
  await t.runUntil(30);
  runs.length = 0;
  Object.assign(there, { comments: 5, changed: 32 });
  await t.restart();
  await t.runUntil(60);
  keep();
  await t.runUntil(62.5);
  expect([runs, value()]).toEqual([[61], 5]);
  await t.runUntil(100);
  expect(runs).toHaveLength(1);
});

test('what a comment of yours changed is read once, after its check', async () => {
  const there = { comments: 3, changed: -60 };
  const { t, runs } = await besideCheck('early_write', there, { kind: EARLY });
  await t.runUntil(5);
  Object.assign(there, { comments: 4, changed: 5 });
  void postComment(t.poller);
  await t.runUntil(100);
  // Posted by 5.5 s, and checked by 7.5.
  expect(runs).toEqual([0, 7]);
});

test('a check from before a change says nothing of what was read for it', async () => {
  const there = { comments: 3, changed: -60 };
  const { t, runs, value } = await besideCheck('early_behind', there, {
    kind: EARLY,
    glances: true,
    behindUntil: 10,
  });
  await t.runUntil(4);
  Object.assign(there, { comments: 4, changed: 4 });
  await t.runUntil(17);
  expect([runs, value()]).toEqual([[0, 6], 4]);
  await t.runUntil(40);
  // The next poll's says when it changed.
  expect(runs).toHaveLength(3);
});

test('what no check ever has the date of is read once for each change, and as it gets old', async () => {
  const there = { comments: 3, changed: -60 };
  const { t, runs, value } = await besideCheck('early_never', there, {
    kind: EARLY,
    glances: true,
    behindUntil: Infinity,
  });
  await t.runUntil(4);
  Object.assign(there, { comments: 4, changed: 4 });
  await t.runUntil(99);
  expect([runs, value()]).toEqual([[0, 6], 4]);
  Object.assign(there, { comments: 5, changed: 99 });
  await t.runUntil(110);
  expect([runs.length, value()]).toEqual([3, 5]);
  // Without a date of its own.
  there.comments = 6;
  await t.runUntil(390);
  expect([runs.length, value()]).toEqual([3, 5]);
  await t.runUntil(410);
  expect([runs.length, value()]).toEqual([4, 6]);
});

test.for<[string, (number | undefined)[], number]>([
  ['once, stays', [undefined, undefined, 3], 4],
  ['again, goes', [undefined, undefined, 3, 3], 3],
])('what a server that’s behind leaves out %s', async ([, finds, left]) => {
  const there = { comments: 3, changed: -60 };
  const lagging = { kind: EARLY, glances: true, finds };
  const { t, runs, amends, value } = await besideCheck('early_lagging', there, lagging);
  await t.runUntil(4);
  Object.assign(there, { comments: 4, changed: 4 });
  await t.runUntil(14.5);
  expect([runs, value()]).toEqual([[0, 6, 8, 14], 4]);
  await t.runUntil(100);
  expect([runs.length, value(), amends.length]).toEqual([4, left, left === 4 ? 2 : 3]);
});

test('a comment deleted just after it was read early goes as soon as github says so', async () => {
  const there = { comments: 3, changed: -60 };
  const glancing = { kind: EARLY, glances: true };
  const { t, runs, value } = await besideCheck('early_deleted', there, glancing);
  await t.runUntil(4);
  Object.assign(there, { comments: 4, changed: 4 });
  await t.runUntil(7.5);
  expect(value()).toBe(4);
  // The check that's under way still counts it.
  Object.assign(there, { comments: 3, changed: 7 });
  await t.runUntil(13.5);
  expect([runs, value()]).toEqual([[0, 6, 8, 12], 3]);
  await t.runUntil(100);
  expect(value()).toBe(3);
});

test('a refresh takes what a server that’s behind has', async () => {
  const there = { comments: 3, changed: -60 };
  const finds = [undefined, 3];
  const { t, runs, value } = await besideCheck('early_refresh', there, { kind: EARLY, finds });
  await t.runUntil(4);
  // Which has no date yet.
  there.comments = 4;
  const refreshed = t.poller.refresh(pr(1)).then(value);
  await t.runUntil(8);
  expect([await refreshed, runs]).toEqual([3, [0, 6]]);
});

test('a read that waits for a server that’s behind goes with a refresh', async () => {
  const there = { comments: 3, changed: -60 };
  const { t, runs } = await besideCheck('early_lagging_refresh', there, {
    kind: EARLY,
    glances: true,
    finds: [undefined, undefined, 3],
  });
  await t.runUntil(4);
  Object.assign(there, { comments: 4, changed: 4 });
  await t.runUntil(9.5);
  void t.poller.refresh(pr(1));
  await t.runUntil(100);
  expect(runs).toEqual([0, 6, 8, 11]);
});

test('an early read that fails is tried again after a wait, and what’s there stays', async () => {
  const there = { comments: 3, changed: -60 };
  const failing = { kind: EARLY, glances: true, finds: [undefined, 'fails'] as const };
  const { t, runs, value } = await besideCheck('early_fails', there, failing);
  await t.runUntil(4);
  Object.assign(there, { comments: 4, changed: 4 });
  await t.runUntil(16.5);
  expect([runs, value()]).toEqual([[0, 6], 3]);
  await t.runUntil(100);
  expect([runs, value()]).toEqual([[0, 6, 17], 4]);
});

test('a second change while what the first had read is on its way is read as soon as that’s in', async () => {
  const there = { comments: 3, changed: -60 };
  const { t, runs, value } = await besideCheck('early_second', there, {
    kind: EARLY,
    glances: true,
    taking: { check: 2, read: 9 },
  });
  await t.runUntil(10);
  Object.assign(there, { comments: 4, changed: 10 });
  await t.runUntil(17);
  Object.assign(there, { comments: 5, changed: 17 });
  // Heard of at 20 s, and checked by 22.
  await t.runUntil(21.5);
  expect([runs, value()]).toEqual([[0, 12, 21], 4]);
  await t.runUntil(100);
  expect(value()).toBe(5);
});

test('nothing goes beside the check of a pr github won’t answer for once that failed', async () => {
  const gone = withBody(at(recorded(), 1), (body) => {
    object(body, 'data')['repository'] = { pullRequest: null };
  });
  const t = await Polling.start('beside_check_gone', recorded(), {
    delay: 1000,
    there: (what) => (what === 'PullRequestCheck' ? gone : undefined),
  });
  let runs = 0;
  void t.poller.setOpen(pr(1));
  void t.poller.readCached(pr(1), BESIDE, () => {
    runs += 1;
    return Promise.reject(new GithubError({ kind: 'notFound', message: 'It isn’t there.' }));
  });
  await t.runUntil(300);
  expect(runs).toBe(1);
});

/**
 * A pull request's files, which the diff and the tree each list from GitHub as a tab opens, are
 * read once for both, and kept a little while for whoever asks next, by head.
 */
test('a pull requests files are read once for everyone who asks', async () => {
  const files = cassette('rest_pull_files').interactions.map(({ interaction }) => interaction);
  const head = String(filesHead(readDiffEntries(files[0]?.response.body)));
  const t = await Polling.start('pull_files_shared', [...recorded(), ...files], { delay: 1000 });
  const limits = { maxPages: MAX_PAGES, keepRequests: 0 };
  const asker = { wanted: () => true };
  const listed = Promise.all([
    t.poller.pullFiles(pr(2), head, limits, asker),
    t.poller.pullFiles(pr(2), head, limits, asker),
  ]);
  await t.run();
  await t.runUntil(3);
  const [diff, tree] = await listed;
  expect(diff.files.length).toBeGreaterThan(0);
  expect(tree).toBe(diff);
  const later = t.poller.pullFiles(pr(2), head, limits, asker);
  await t.run();
  expect(await later).toBe(diff);
  expect(t.requests().filter(([, what]) => what.includes('/files'))).toHaveLength(1);
});

test('every page of a prs files is asked for at once where its summary says how many it changes', async () => {
  const r = recorded();
  const pull = withBody(at(r, 0), (body) => {
    object(body)['changed_files'] = 150;
  });
  const page: Interaction = { ...pull, response: { status: 200, headers: {}, body: [] } };
  const t = await Polling.start('pull_files_counted', [pull, ...r.slice(1)], {
    delay: 1000,
    there: (what) => (what.includes('/files') ? page : undefined),
  });
  const files = () => t.requests().filter(([, what]) => what.includes('/files'));
  const limits = { maxPages: MAX_PAGES, keepRequests: 0 };
  const asker: FilesAsker = { wanted: () => true, priority: () => 'foreground' };
  const summary = readPullSummary(pull.response.body);
  const reading = Promise.withResolvers<PullSummary | undefined>();
  void t.poller.setOpen(pr(1), reading.promise);
  await t.run();
  // As a tab does, once its own read of it says the head, before the poller has taken that in.
  void t.poller.pullFiles(pr(1), summary.head.sha, limits, asker);
  reading.resolve(summary);
  await t.run();
  expect(files()).toEqual([
    [0, 'GET /pulls/1/files?per_page=100'],
    [0, 'GET /pulls/1/files?per_page=100&page=2'],
  ]);
  await t.runUntil(2);
  // It says nothing of another head's.
  void t.poller.pullFiles(pr(1), 'another head', limits, asker);
  await t.run();
  expect(files()).toEqual([[2, 'GET /pulls/1/files?per_page=100']]);
});

/**
 * A tab opened on its diff asks for the first page of files while it asks which head the pull
 * request is at: only the pages after it wait for that, unless a push came in between.
 */
test('a prs first page of files is asked for before its head is known, and used where it says that head', async () => {
  const r = recorded();
  const pull = withBody(at(r, 0), (body) => {
    object(body)['changed_files'] = 150;
  });
  const summary = readPullSummary(pull.response.body);
  const { sha } = summary.head;
  const listed = (head: string): Interaction => ({
    ...pull,
    response: {
      status: 200,
      headers: {},
      // The links of one deleted name its base, which says nothing of the head.
      body: (
        [
          ['gone.txt', 'removed', 'the base'],
          ['README.md', 'modified', head],
        ] as const
      ).map(([filename, status, ref]) => ({
        filename,
        status,
        additions: 1,
        deletions: 0,
        changes: 1,
        contents_url: `https://api.github.com/repos/octo/repo/contents/${filename}?ref=${ref}`,
      })),
    },
  });
  const limits = { maxPages: MAX_PAGES, keepRequests: 0 };
  const asker: FilesAsker = { wanted: () => true, priority: () => 'foreground' };
  for (const pushed of [false, true]) {
    let asked = 0;
    const t = await Polling.start(`pull_files_begun_${pushed}`, [pull, ...r.slice(1)], {
      delay: 1000,
      there: (what) => {
        if (!what.includes('/files')) return undefined;
        asked += 1;
        return listed(pushed && asked === 1 ? 'the head before' : sha);
      },
    });
    const files = () => t.requests().filter(([, what]) => what.includes('/files'));
    const reading = Promise.withResolvers<PullSummary | undefined>();
    void t.poller.setOpen(pr(1), reading.promise);
    t.poller.beginPullFiles(pr(1), limits, asker);
    t.poller.beginPullFiles(pr(1), limits, asker);
    await t.run();
    expect(files()).toEqual([[0, 'GET /pulls/1/files?per_page=100']]);
    await t.runUntil(1);
    const read = t.poller.pullFiles(pr(1), sha, limits, asker);
    reading.resolve(summary);
    await t.run();
    expect(files()).toEqual([
      ...(pushed ? [[1, 'GET /pulls/1/files?per_page=100']] : []),
      [1, 'GET /pulls/1/files?per_page=100&page=2'],
    ]);
    await t.runUntil(3);
    expect(await read).toMatchObject({ head: sha, files: [{}, {}, {}, {}] });
  }
});

/**
 * The links of a deleted file name its base, so a page of nothing else says no head. After a push,
 * it's of another than the one asked for, and than the pages that came before it.
 */
test('a prs files are of the head its at once theyre read where a page names none', async () => {
  const r = recorded();
  const pull = at(r, 0);
  const summary = readPullSummary(pull.response.body);
  const { sha } = summary.head;
  const moved = withBody(pull, (body) => {
    object(object(body)['head'])['sha'] = 'the next head';
  });
  const file = { filename: 'gone.txt', additions: 0, deletions: 1, changes: 1 };
  const contents = 'https://api.github.com/repos/octo/repo/contents/gone.txt?ref=';
  const removed = { ...file, status: 'removed', contents_url: `${contents}base` };
  const changed = { ...file, status: 'modified', contents_url: `${contents}${sha}` };
  const left = (remaining: number): [string, string][] => [
    ['x-ratelimit-resource', 'core'],
    ['x-ratelimit-limit', '5000'],
    ['x-ratelimit-remaining', String(remaining)],
    ['x-ratelimit-reset', String(wall(3600) / 1000)],
  ];
  const limits = { maxPages: MAX_PAGES, keepRequests: 100 };
  const asker: FilesAsker = { wanted: () => true, priority: () => 'foreground' };
  const next = `<${pr(1).restPath()}/files?per_page=100&page=2>; rel="next"`;
  for (const [name, pages, now, asked, head] of [
    ['the same', [[removed]], answer(pull, 304, [], ''), true, sha],
    ['none', [[]], answer(pull, 304, [], ''), true, sha],
    ['pushed', [[removed]], moved, true, 'the next head'],
    ['named', [[removed, changed]], moved, false, sha],
    ['named by each', [[changed], [changed]], moved, false, sha],
    ['pushed before the second', [[changed], [removed]], moved, true, 'the next head'],
    ['pushed, and shorter now', [[changed], []], moved, true, 'the next head'],
    ['the second as it was', [[changed], [removed]], answer(pull, 304, [], ''), true, sha],
    ['no requests to spare', [[removed]], moved, false, undefined],
    ['none to spare after the second', [[changed], [removed]], moved, false, sha],
  ] as const) {
    const spare = name.includes('to spare') ? pages.length - 1 : 1000;
    const page = (what: string) => {
      const at = what.includes('&page=2') ? 1 : 0;
      const headers = left(100 + spare - at);
      if (at + 1 < pages.length) headers.push(['link', next]);
      return answer(pull, 200, headers, JSON.stringify(pages[at]));
    };
    const t = await Polling.start(`pull_files_${name}`, r, {
      delay: 1000,
      there: (what) => (what.includes('/files') ? page(what) : now),
    });
    void t.poller.setOpen(pr(1), Promise.resolve(summary));
    const read = t.poller.pullFiles(pr(1), sha, limits, asker);
    await t.runUntil(3);
    const asks = t.requests().filter(([, what]) => what.startsWith('GET /pulls/1'));
    expect({ name, head: (await read).head, asks }).toEqual({
      name,
      head,
      asks: [
        [0, 'GET /pulls/1/files?per_page=100'],
        ...(pages.length > 1 ? [[1, 'GET /pulls/1/files?per_page=100&page=2']] : []),
        ...(asked ? [[pages.length, 'GET /pulls/1 (since)']] : []),
      ],
    });
  }
});

/** Nobody needs it yet, so it goes only as the account's queue and GitHub's limits let it. */
test('a prs first page of files asked for early waits its turn, and isnt asked for with none to spare', async () => {
  const r = recorded();
  const left: [string, string][] = [
    ['x-ratelimit-resource', 'core'],
    ['x-ratelimit-limit', '5000'],
    ['x-ratelimit-remaining', '4000'],
    ['x-ratelimit-reset', String(wall(3600) / 1000)],
  ];
  const listed = answer(at(r, 0), 200, left, '[]');
  const message = '{"message":"You have exceeded a secondary rate limit."}';
  const refused = answer(at(r, 0), 403, [['retry-after', '60']], message);
  let refuses = false;
  const t = await Polling.start('pull_files_begun_in_turn', r, {
    delay: 1000,
    there: (what) => {
      if (!what.includes('/files')) return undefined;
      return refuses ? refused : listed;
    },
  });
  const files = () => t.requests().filter(([, what]) => what.includes('/files'));
  const limits = { maxPages: MAX_PAGES, keepRequests: 0 };
  const asker: FilesAsker = { wanted: () => true, priority: () => 'foreground' };
  // All the places reads have are taken: it waits for one, and takes one the rest of a tab can't.
  const release = await hold(t.poller, READS);
  t.poller.beginPullFiles(pr(1), limits, asker);
  await t.run();
  expect(files()).toEqual([]);
  release();
  await t.run();
  expect(files()).toEqual([[0, 'GET /pulls/1/files?per_page=100']]);
  const some = await hold(t.poller, 5);
  t.poller.beginPullFiles(pr(2), limits, asker);
  await t.run();
  expect(files()).toEqual([[0, 'GET /pulls/2/files?per_page=100']]);
  some();
  await t.runUntil(1);
  // No request is left to spare for it.
  t.poller.beginPullFiles(pr(3), { ...limits, keepRequests: 4000 }, asker);
  await t.run();
  expect(files()).toEqual([]);
  // GitHub tells Lo to wait: no other is asked for until then.
  refuses = true;
  t.poller.beginPullFiles(pr(4), limits, asker);
  await t.runUntil(2);
  expect(t.status().rateLimit.kind).toBe('paused');
  expect(files()).toHaveLength(1);
  t.poller.beginPullFiles(pr(5), limits, asker);
  await t.run();
  expect(files()).toEqual([]);
  // Nor for the ten minutes after, when requests go one at a time.
  await t.runUntil(600);
  expect(t.status().rateLimit.kind).toBe('normal');
  t.poller.beginPullFiles(pr(5), limits, asker);
  await t.run();
  expect(files()).toEqual([]);
  await t.runUntil(700);
  t.poller.beginPullFiles(pr(5), limits, asker);
  await t.run();
  expect(files()).toHaveLength(1);
});

test('a prs files are asked for again by the ETag GitHub gave them, once Lo has read them', async () => {
  const r = recorded();
  const listed = answer(at(r, 0), 200, [['etag', '"files"']], '[]');
  const t = await Polling.start('pull_files_again', r, {
    there: (what) => (what.includes('/files') ? listed : undefined),
  });
  const files = () => t.requests().filter(([, what]) => what.includes('/files'));
  const limits = { maxPages: MAX_PAGES, keepRequests: 0 };
  const asker: FilesAsker = { wanted: () => true, priority: () => 'foreground' };
  t.poller.beginPullFiles(pr(1), limits, asker, true);
  await t.run();
  expect(files()).toEqual([]);
  await t.finish(t.poller.pullFiles(pr(1), 'a', limits, asker));
  expect(files()).toHaveLength(1);
  t.poller.beginPullFiles(pr(1), limits, asker, true);
  await t.run();
  expect(files()).toEqual([[0, 'GET /pulls/1/files?per_page=100 (etag)']]);
});

/** A made-up read named as a timeline is: a newest page, then `older` more, a request each. */
const PAGED: ReadKind<number> = { name: 'Timeline', watched: PUSH_HISTORY_WATCHED };

/** Opens PR #1 on a {@link PAGED} read, whose pages go in `finished` as they come. */
function pagedTimeline(t: Polling, finished: string[], older: number): void {
  const page = async (github: GithubClient, name: string) => {
    await github.get(pr(1).restPath(), readPullSummary);
    finished.push(name);
  };
  void t.poller.readCached(
    pr(1),
    PAGED,
    async (github) => {
      await page(github, 'newest');
      for (let made = 0; made < older; made++) await page(github, 'older');
      return 1;
    },
    () => 'foreground',
  );
  void t.poller.setOpen(pr(1));
}

/**
 * A tab that closes lets go of its reads: what's under way is cancelled, the pages after it never
 * go, and nothing says a read failed.
 */
test('a read let go of, or whose pull request is closed, stops where it is', async () => {
  for (const close of [
    (t: Polling) => t.poller.forgetRead(pr(1), PAGED),
    (t: Polling) => t.poller.unwatch(pr(1)),
  ]) {
    const t = await Polling.start('timeline_let_go', recorded(), { delay: 1000 });
    const finished: string[] = [];
    pagedTimeline(t, finished, 3);
    await t.run();
    // The open pull request's check until 1, the newest page until 2, the first older one until 3.
    await t.runUntil(2.5);
    expect(finished).toEqual(['newest']);
    close(t);
    await t.run();
    await t.runUntil(15);
    expect(finished).toEqual(['newest']);
    expect(t.events().filter((event) => event.includes('Timeline'))).toEqual([]);
    expect(t.logs.filter((line) => line.includes('Timeline'))).toEqual([]);
    // The places it had are free.
    const release = await hold(t.poller, READS);
    release();
  }
});

/**
 * A tab that closes and opens again asks for its timeline anew: a read the first one started is no
 * one's, and leaves the new read as it is, to its own run.
 */
test('a read let go of and asked for again isnt written by the run from before', async () => {
  const t = await Polling.start('timeline_again', recorded(), { delay: 1000 });
  const finished: string[] = [];
  pagedTimeline(t, finished, 0);
  await t.run();
  await t.runUntil(1.5);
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
  await t.runUntil(8);
  expect(finished).toEqual(['again']);
  expect(t.poller.cachedRead(pr(1), PAGED)?.value).toBe(2);
  await again;
});

test('a read once goes at once, or when nothing else waits for one nobody waits on', async () => {
  const t = await Polling.start('read_once', recorded(), { delay: 1000 });
  void t.poller.setOpen(pr(1));
  await t.runUntil(10);
  // Enough is under way that only what someone waits on has a place.
  const release = await hold(t.poller, 4);
  const read = async (github: GithubClient) => {
    await github.get(pr(1).restPath(), readPullSummary);
    return t.now();
  };
  const behind = t.poller.readOnce(read, undefined, 'background');
  const shown = t.poller.readOnce(read);
  await t.runUntil(15);
  release();
  expect(await t.finish(shown)).toBe(11);
  expect(await t.finish(behind)).toBe(16);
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
  // The open PR's poll takes the first second; PR #2's layer is read from 1 to 2.
  await t.runUntil(1);
  expect(stackLayerReads(t.requests())).toEqual([1]);
  void t.poller.stackLayers(pr(1), ids);
  await t.run();
  await t.runUntil(10);
  // The answer about PR #2 alone isn't taken as the answer about both.
  expect(stackLayerReads(t.requests())).toEqual([2]);
  expect(t.poller.cachedRead(pr(1), STACK_LAYERS)?.value.ids).toEqual(ids);
  await t.runUntil(60);
  expect(stackLayerReads(t.requests())).toEqual([]);
});

test('the layers another pr of the stack read since are as good there, whatever they don’t watch did', async () => {
  const { both, ids } = stackLayersAnswer();
  const pull: PullThere = { head: 'one', title: 'Title' };
  const t = await Polling.start('stack_layers_shared', [...recorded(), both], {
    there: living(recorded(), pull),
  });
  void t.poller.setOpen(pr(1));
  void t.poller.stackLayers(pr(1), ids);
  await t.runUntil(5);
  // Someone comments, which its poll at 20 s finds.
  pull.comments = 9;
  await t.runUntil(25);
  t.requests();
  void t.poller.setOpen(pr(2));
  void t.poller.stackLayers(pr(2), ids);
  await t.runUntil(30);
  expect(stackLayerReads(t.requests())).toEqual([25]);
  void t.poller.setOpen(pr(1));
  void t.poller.stackLayers(pr(1), ids);
  await t.runUntil(55);
  expect(stackLayerReads(t.requests())).toEqual([]);
  expect(t.poller.cachedRead(pr(1), STACK_LAYERS)?.fetchedAt).toBe(wall(25));
});

test('the layers a tab takes from another’s read are the ones it has after a restart', async () => {
  const { both, ids } = stackLayersAnswer();
  let there = 'first';
  const pull = living(recorded(), { head: 'one', title: 'Title' });
  const t = await Polling.start('stack_layers_taken', recorded(), {
    there: (what) =>
      what === 'StackLayers'
        ? withBody(both, (body) => {
            for (const node of array(body, 'data', 'nodes')) object(node)['headRefOid'] = there;
          })
        : pull(what),
  });
  const show = (shown: PullRef) => {
    void t.poller.setOpen(shown);
    return t.poller.stackLayers(shown, ids);
  };
  void show(pr(1));
  await t.runUntil(5);
  there = 'second';
  void show(pr(2));
  await t.runUntil(30);
  void show(pr(1));
  // Its own read, five minutes on, finds them as it took them.
  await t.runUntil(360);
  const read = stackLayerReads(t.requests()).at(-1) ?? 0;
  expect(read).toBeGreaterThan(300);
  await t.restart();
  const shown = show(pr(1));
  await t.run();
  const { value, fetchedAt } = (await shown) ?? {};
  expect([value?.layers[0]?.headRefOid, fetchedAt]).toEqual(['second', wall(read)]);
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

test('layers read before a write to one of them aren’t put in place of what’s shown', async () => {
  const r = recorded();
  const { both, ids } = stackLayersAnswer();
  const headed = (head: string) =>
    withBody(both, (body) => {
      for (const node of array(body, 'data', 'nodes')) object(node)['headRefOid'] = head;
    });
  let there = 'first';
  const t = await Polling.start('stack_layers_overtaken', recorded(), {
    delay: (what) => (what === 'StackLayers' ? 3000 : 200),
    there: (what) =>
      what === 'StackLayers'
        ? headed(there)
        : what.startsWith('POST')
          ? commentOn(r, 2)
          : undefined,
  });
  void t.poller.setOpen(pr(1));
  void t.poller.stackLayers(pr(1), ids);
  await t.runUntil(5);
  const head = () => t.poller.cachedRead(pr(1), STACK_LAYERS)?.value.layers[0]?.headRefOid;
  expect(head()).toBe('first');
  there = 'before';
  t.poller.readStackLayersAgain(pr(1));
  await t.runUntil(6);
  void t.poller.writeChanging([pr(2)], () => Promise.resolve(), { changes: 'all' });
  there = 'after';
  const seen = new Set<string | undefined>();
  for (let secs = 6; secs < 16; secs += 1) {
    await t.runUntil(secs);
    seen.add(head());
  }
  expect([...seen]).toEqual(['first', 'after']);
});

test('what’s read is dated from when it was asked for, not from when it came', async () => {
  const t = await Polling.start('dated_as_sent', recorded(), { delay: 2000 });
  void t.poller.setOpen(pr(1));
  void t.poller.readCached(pr(1), COUNTED, async () => {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    return 1;
  });
  const dates = () => [
    t.poller.pullRequest(pr(1))?.fetchedAt,
    t.poller.cachedRead(pr(1), COUNTED)?.fetchedAt,
  ];
  await t.runUntil(10);
  // Once the check is in, at 2 s.
  expect(dates()).toEqual([wall(2), wall(2)]);
  // A poll that finds nothing changed says the details are as they were when it was sent.
  const polled = t.requests().findLast(([, what]) => what === 'PullRequestCheck')?.[0] ?? 0;
  await t.runUntil(polled + 25);
  const again = t.requests().findLast(([, what]) => what === 'PullRequestCheck')?.[0] ?? 0;
  expect(again).toBeGreaterThan(polled);
  expect(dates()[0]).toBe(wall(again));
});

test('what a press waits on goes however much else is asked, and what nobody does waits', async () => {
  const interactions = [...recorded(), commentOn(recorded(), 2)];
  const t = await Polling.start('press_waits', interactions, { delay: 200 });
  const kind: ReadKind<number> = { name: 'Pressed', watched: [] };
  const ran: number[] = [];
  let fails = false;
  void t.poller.watch(pr(2));
  void t.poller.setOpen(pr(1));
  void t.poller.readCached(pr(1), kind, () => {
    ran.push(t.now());
    return fails
      ? Promise.reject(new GithubError({ kind: 'decode', message: 'left out' }))
      : Promise.resolve(1);
  });
  await t.runUntil(59);
  fails = true;
  ran.length = 0;
  // GraphQL has taken 40 s of the last minute, so only what someone waits on goes.
  const release = await hold(t.poller, 4, true);
  await t.runUntil(75);
  release();
  t.requests();
  // A press asks for the read afresh, and for the list, as a merge does.
  t.poller.readAfresh(pr(1), kind);
  t.poller.listAgain(pr(1).repo);
  await t.run();
  expect(ran).toEqual([75]);
  expect(t.requests().map(([, what]) => what)).toContain('StackNeighbours');
  // It failed: Lo says when it tries again, and does.
  const retryAt = t.poller.readRetryAt(pr(1), kind) ?? 0;
  await t.runUntil((retryAt - wall(0)) / 1000);
  expect(ran.map(wall)).toEqual([wall(75), retryAt]);
  // Once that's been a minute, a write to the pull request in the tab behind has it polled ahead of
  // what nobody waits on.
  await t.runUntil(140);
  const three = await hold(t.poller, 3);
  t.requests();
  await t.finish(postCommentOn(t.poller, 2));
  await t.run();
  expect(t.requests().map(([, what]) => what)).toContain('GET /pulls/2 (since)');
  three();
});

/** Keeps a read of `pull` that watches its head, and says when each run of it went. */
function ranFor(t: Polling, pull: PullRef): number[] {
  const ran: number[] = [];
  const kind: ReadKind<number> = { name: 'Waiting', watched: ['/headRefOid'] };
  void t.poller.readCached(pull, kind, () => Promise.resolve(ran.push(t.now())));
  return ran;
}
const WAITING = { name: 'Waiting', watched: [] };

test('a read that waits for its place goes at once when someone comes to wait on it', async () => {
  const r = recorded();
  const pull = { head: 'one', title: 'Title' };
  const t = await Polling.start('waited_on_later', r, { there: living(r, pull) });
  void t.poller.setOpen(pr(1));
  const ran = ranFor(t, pr(1));
  await t.runUntil(5);
  // Enough is under way that only what the screen waits on has a place.
  const release = await hold(t.poller, 4);
  pull.head = 'two';
  await t.runUntil(25);
  expect(ran).toEqual([0]);
  t.poller.readAfresh(pr(1), WAITING);
  await t.run();
  expect(ran).toEqual([0, 25]);
  release();
});

test('a first read nobody waits on goes at once when someone comes to, and never for a tab that was left', async () => {
  const t = await Polling.start('waited_on_first', recorded());
  const ran: string[] = [];
  let waited = false;
  const read = (name: string, first: () => ReadPriority) =>
    void t.poller.readCached(
      pr(1),
      { name, watched: [] },
      () => Promise.resolve(ran.push(name)),
      first,
    );
  void t.poller.setOpen(pr(1));
  // Enough is under way that nothing nobody waits on has a place.
  const release = await hold(t.poller, 3);
  read('Soon', () => (waited ? 'foreground' : 'background'));
  read('Later', () => 'background');
  await t.runUntil(1);
  expect(ran).toEqual([]);
  waited = true;
  t.poller.look();
  await t.run();
  expect(ran).toEqual(['Soon']);

  // The reader goes to another tab before there's a place for the other: it isn't asked for.
  void t.poller.setOpen(undefined);
  release();
  await t.runUntil(20);
  expect(ran).toEqual(['Soon']);
  void t.poller.setOpen(pr(1));
  await t.runUntil(21);
  expect(ran).toEqual(['Soon', 'Later']);
});

test('what a press waits on goes as soon, and once, though its tab is hidden', async () => {
  const r = recorded();
  const pull = { head: 'one', title: 'Title' };
  const t = await Polling.start('waited_on_hidden', r, { there: living(r, pull) });
  void t.poller.setOpen(pr(1));
  const ran = ranFor(t, pr(1));
  await t.runUntil(5);
  // Its details are due too, once a poll finds that they changed, and wait for their place.
  const release = await hold(t.poller, 4);
  pull.title = 'Another';
  await t.runUntil(25);
  // Hidden while it waits for its place.
  const rest = await hold(t.poller, READS - 4);
  t.poller.readAfresh(pr(1), WAITING);
  await t.run();
  void t.poller.setOpen(undefined);
  await t.runUntil(26);
  expect(ran).toEqual([0]);
  rest();
  await t.run();
  expect(ran).toEqual([0, 26]);
  // Asked for once it's hidden, as a merge asks again after its write.
  await t.runUntil(30);
  t.poller.readAfresh(pr(1), WAITING);
  await t.run();
  expect(ran).toEqual([0, 26, 30]);
  t.requests();
  release();
  // Nothing more of it once it's in, as nobody looks at it.
  await t.runUntil(700);
  expect(ran).toEqual([0, 26, 30]);
  expect(t.requests().map(([, what]) => what)).not.toContain('PullRequest');
});

test('the next try Lo says it makes while GitHub is out of reach goes however much else waits', async () => {
  const r = recorded();
  const t = await Polling.start('offline_try', r);
  t.http.offline = true;
  // Behind another tab, so nobody waits on its polls.
  void t.poller.watch(pr(2));
  await t.run();
  const retryAt = t.status().offline?.retryAt ?? 0;
  const release = await hold(t.poller, 4);
  t.requests();
  await t.runUntil((retryAt - wall(0)) / 1000);
  expect(t.requests()).toHaveLength(1);
  release();
});

/**
 * GitHub couldn't be reached, and a read someone waits on waits out the backoff. Another feature's
 * read gets an answer meanwhile, so GitHub can be reached again: the read goes at once, rather than
 * wait out the rest of the backoff.
 */
test('a read waiting out a backoff goes once another read gets an answer', async () => {
  const t = await Polling.start('offline_clear', recorded(), { delay: 1000 });
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(5);
  t.http.offline = true;
  // The open pull request's next poll fails.
  for (let secs = 6; secs < 60 && !t.status().offline; secs++) await t.runUntil(secs);
  expect(t.status().offline).toBeDefined();
  t.http.offline = false;
  const finished: number[] = [];
  void t.poller.readCached(
    pr(1),
    WAITED,
    async (github: GithubClient) => {
      await github.get(pr(1).restPath(), readPullSummary);
      finished.push(t.now());
      return 1;
    },
    () => 'foreground',
  );
  await t.run();
  await t.runUntil(24.5);
  expect(finished).toEqual([]);
  await t.finish(t.poller.readOnce((github) => github.get(pr(1).restPath(), readPullSummary)));
  await t.runUntil(27);
  expect(finished).toHaveLength(1);
});

test('threads past the first hundred are asked for as the first check counts them', async () => {
  const r = recorded();
  const check = withBody(at(r, 1), (body) => {
    object(body, 'data', 'repository', 'pullRequest', 'reviewThreads')['totalCount'] = 160;
  });
  const threads = withBody(at(r, 1), (body) => {
    const pageInfo = { hasNextPage: false, endCursor: null };
    const reviewThreads = { totalCount: 160, pageInfo, nodes: [], edges: [] };
    object(body, 'data')['repository'] = { pullRequest: { reviewThreads } };
  });
  const t = await Polling.start('many_threads', r.toSpliced(1, 1, check), {
    delay: (what) => (what === 'ReviewThreads' ? 5000 : 1000),
    there: (what) => (what.startsWith('ReviewThread') ? threads : undefined),
  });
  void t.poller.setOpen(pr(1));
  void t.poller.reviewThreads(pr(1));
  await t.runUntil(3);
  // The first hundred with the check itself, and where the others start before GitHub gives those.
  expect(t.requests().filter(([, what]) => what.startsWith('ReviewThread'))).toEqual([
    [0, 'ReviewThreads'],
    [1, 'ReviewThreadCursors'],
  ]);
});
