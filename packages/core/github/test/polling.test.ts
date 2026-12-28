// The poller's schedule on a fake clock: what each poll asks, and what it fetches again, replaying
// `poll_playground` and edited copies of its answers.

import type { Interaction } from '@lo/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import {
  answer,
  askedSince,
  at,
  answering,
  detailsTitled,
  etag,
  forPull,
  lastModified,
  hold,
  living,
  log,
  NOON,
  object,
  PLAYGROUND,
  Polling,
  pr,
  QUIET,
  recorded,
  repoAnswers,
  updated,
  useFakeClock,
  wall,
  withBody,
  type Logged,
  type PullThere,
} from './support/polling.ts';
import { MERGE_FACTS } from '../src/poll/reads.ts';
import { took } from '../src/poll/took.ts';
import { pullMerged, readPullSummary, type PullSummary } from '../src/pulls.ts';
import { unresolvedThreads } from '../src/queries.ts';

beforeEach(useFakeClock);

afterEach(() => {
  vi.useRealTimers();
});

test('the first poll fetches everything and later ones only ask', async () => {
  const t = await Polling.start('first_poll', recorded());
  void t.poller.watch(pr(2));
  const cached = t.poller.setOpen(pr(1));
  await t.run();
  expect(await cached).toBeUndefined();
  expect(t.requests()).toEqual(
    log(
      [0, 'GET /pulls/1'],
      [0, 'PullRequestCheck'],
      [0, 'PullRequest'],
      [0, 'GET /pulls/2'],
      [0, 'GET /pulls?state=open&per_page=100'],
      [0, 'OpenPullRequests'],
      [0, 'TrunkRules'],
    ),
  );
  expect(t.events().toSorted()).toEqual([
    'check #1',
    'details #1: feat: stack layer A',
    'open PRs of rozed-dev/playground: 2',
    'rulesets of rozed-dev/playground',
    'summary #1: feat: stack layer A',
    'summary #2: feat: stack layer B',
  ]);

  // The open PR every 20 s: a free conditional GET and the 1-point check. Everything else every
  // 2 minutes: free conditional GETs.
  await t.runUntil(120);
  const expected: Logged[] = [];
  for (const secs of [20, 40, 60, 80, 100, 120]) {
    expected.push([secs, 'GET /pulls/1 (since)'], [secs, 'PullRequestCheck']);
  }
  expected.push([120, 'GET /pulls/2 (since)'], [120, 'GET /pulls?state=open&per_page=100 (etag)']);
  expect(t.requests()).toEqual(log(...expected));
  expect(t.events()).toEqual([]);

  // The open PR is asked about changes since GitHub last updated it.
  const since = lastModified(at(recorded(), 0));
  expect(t.http.seen[7]?.headers.get('if-modified-since')).toBe(since);
  expect(t.status()).toEqual(QUIET);

  const answered = t.poller.pullRequest(pr(1));
  expect(answered?.details.title).toBe('feat: stack layer A');
  expect(answered?.fetchedAt).toBe(wall(120));
  expect(answered?.offlineAge).toBeUndefined();
  expect(t.poller.summary(pr(2))?.head.ref).toBe('stack-b');
  const open = t.poller.openPullRequests(PLAYGROUND);
  expect(open?.value.pullRequests).toHaveLength(2);
  expect(open?.fetchedAt).toBe(wall(120));
});

test('details are fetched again only when something changed', async () => {
  const r = recorded();
  const changedRest = updated(askedSince(at(r, 0), lastModified(at(r, 0))), (body) => {
    body['title'] = 'retitled again';
  });
  const movedTimeline = withBody(at(r, 1), (body) => {
    object(body, 'data', 'repository', 'pullRequest', 'timelineItems')['updatedAt'] =
      '2026-11-06T12:00:00Z';
  });
  const interactions = [
    // GET /pulls/1: 200, two 304s, a 200 for a retitle, then 304s since it.
    at(r, 0),
    at(r, 6),
    at(r, 6),
    changedRest,
    askedSince(at(r, 6), NOON[1]),
    // The check: the same twice, then the timeline moves.
    at(r, 1),
    at(r, 1),
    movedTimeline,
    // The details, as they change.
    at(r, 2),
    detailsTitled(r, 'retitled'),
    detailsTitled(r, 'retitled again'),
    ...repoAnswers(r),
  ];
  const t = await Polling.start('change_detection', interactions);
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(80);
  const pullOne = t
    .requests()
    .filter(
      ([, what]) =>
        !what.includes('/pulls?') && what !== 'OpenPullRequests' && what !== 'TrunkRules',
    );
  expect(pullOne).toEqual(
    log(
      [0, 'GET /pulls/1'],
      [0, 'PullRequestCheck'],
      [0, 'PullRequest'],
      // Nothing changed.
      [20, 'GET /pulls/1 (since)'],
      [20, 'PullRequestCheck'],
      // The check changed.
      [40, 'GET /pulls/1 (since)'],
      [40, 'PullRequestCheck'],
      [40, 'PullRequest'],
      // The REST answer changed.
      [60, 'GET /pulls/1 (since)'],
      [60, 'PullRequestCheck'],
      [60, 'PullRequest'],
      [80, 'GET /pulls/1 (since)'],
      [80, 'PullRequestCheck'],
    ),
  );
  expect(t.events()).toEqual([
    'summary #1: feat: stack layer A',
    'check #1',
    'details #1: feat: stack layer A',
    'rulesets of rozed-dev/playground',
    'open PRs of rozed-dev/playground: 2',
    'check #1',
    'details #1: retitled',
    'summary #1: retitled again',
    'details #1: retitled again',
  ]);
  // The next poll asks about changes since the retitle.
  const last = t.http.seen.at(-2);
  expect(last?.headers.get('if-modified-since')).toBe(NOON[1]);
});

test('a watched pr that changed is fetched in full when opened again', async () => {
  const r = recorded();
  const pushed = updated(askedSince(at(r, 3), lastModified(at(r, 3))), (body) => {
    object(body, 'head')['sha'] = '0123456789abcdef0123456789abcdef01234567';
  });
  const interactions = [
    at(r, 0),
    at(r, 1),
    at(r, 2),
    at(r, 6),
    // GET /pulls/2: 200, then a push, then 304s since it.
    at(r, 3),
    pushed,
    askedSince(at(r, 8), NOON[1]),
    // PR #2's check never changes; its details do.
    forPull(at(r, 1), 2),
    forPull(detailsTitled(r, 'layer B'), 2),
    forPull(detailsTitled(r, 'layer B, pushed'), 2),
    ...repoAnswers(r),
  ];
  const t = await Polling.start('watched_then_opened', interactions);
  void t.poller.setOpen(pr(2));
  await t.run();
  await t.runUntil(10);
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(120);
  t.events();
  t.requests();
  // At 120 s, #2 is watched: only its conditional GET, which shows the push.
  expect(t.poller.summary(pr(2))?.head.sha).toBe('0123456789abcdef0123456789abcdef01234567');

  await t.runUntil(130);
  t.requests();
  void t.poller.setOpen(pr(2));
  await t.run();
  expect(t.requests()).toEqual(
    log(
      [130, 'GET /pulls/2 (since)'],
      [130, 'PullRequestCheck'],
      // The check is the same, but the push means the details are stale.
      [130, 'PullRequest'],
    ),
  );
  // The check is the same, so no check event.
  expect(t.events()).toEqual(['details #2: layer B, pushed']);
});

/**
 * GitHub's REST view of a pull request, as it would answer after a push to another branch in the
 * repository: only the embedded repositories changed.
 */
function afterAPushElsewhere(interaction: Interaction): Interaction {
  return withBody(interaction, (body) => {
    const pushedAt = '2026-11-06T12:49:58Z';
    const pulls = Array.isArray(body) ? body : [body];
    for (const pull of pulls) {
      object(pull, 'base', 'repo')['pushed_at'] = pushedAt;
      object(pull, 'head', 'repo')['pushed_at'] = pushedAt;
    }
  });
}

test('a pull request that answers 200 unchanged isnt fetched again', async () => {
  const r = recorded();
  const since = lastModified(at(r, 0));
  const interactions = [
    at(r, 0),
    // GitHub answers 200 although the pull request is the same.
    afterAPushElsewhere(askedSince(at(r, 0), since)),
    askedSince(at(r, 6), since),
    at(r, 1),
    at(r, 2),
    // PR #2, watched: the same.
    at(r, 3),
    afterAPushElsewhere(askedSince(at(r, 3), lastModified(at(r, 3)))),
    askedSince(at(r, 8), lastModified(at(r, 3))),
    forPull(at(r, 1), 2),
    forPull(detailsTitled(r, 'layer B'), 2),
    ...repoAnswers(r),
  ];
  const t = await Polling.start('unchanged_200', interactions);
  void t.poller.watch(pr(2));
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(5);
  t.requests();
  t.events();
  await t.runUntil(130);
  const pulls = t
    .requests()
    .filter(([, what]) => !what.includes('/pulls?'))
    .slice(0, 4);
  expect(pulls).toEqual(
    log(
      // A 200, but the same pull request: no details.
      [20, 'GET /pulls/1 (since)'],
      [20, 'PullRequestCheck'],
      [40, 'GET /pulls/1 (since)'],
      [40, 'PullRequestCheck'],
    ),
  );
  expect(t.events()).toEqual([]);

  // PR #2 answered 200 unchanged at 120 s: its check stands, so opening it fetches its details
  // only because they were never fetched, and sends no summary.
  void t.poller.setOpen(pr(2));
  await t.run();
  expect(t.events()).toEqual(['check #2', 'details #2: layer B']);
});

test('a check that changes is sent', async () => {
  const r = recorded();
  // Checks start running and a review thread is opened; nothing else moves.
  const moved = withBody(at(r, 1), (body) => {
    const pull = object(body, 'data', 'repository', 'pullRequest');
    pull['statusCheckRollup'] = { state: 'PENDING' };
    pull['reviewThreads'] = {
      totalCount: 1,
      nodes: [{ isResolved: false, comments: { totalCount: 1 } }],
    };
  });
  const interactions = [at(r, 0), at(r, 6), at(r, 1), moved, at(r, 2), ...repoAnswers(r)];
  const t = await Polling.start('check_changes', interactions);
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(5);
  t.events();
  await t.runUntil(20);
  expect(t.events()).toEqual(['check #1']);
  const check = t.poller.check(pr(1));
  expect(check && unresolvedThreads(check)).toBe(1);
  expect(check?.statusCheckRollup?.state).toBe('PENDING');
});

test('a list that answers 200 unchanged isnt fetched again', async () => {
  const r = recorded();
  const moved = afterAPushElsewhere(answering(at(r, 4), etag(at(r, 4)), '"moved"'));
  moved.response.status = 200;
  const interactions = [
    at(r, 4),
    at(r, 5),
    moved,
    answering(at(r, 9), '"moved"', '"moved"'),
    at(r, 3),
    at(r, 8),
    at(r, 10),
  ];
  const t = await Polling.start('unchanged_list', interactions);
  void t.poller.watch(pr(2));
  await t.run();
  await t.runUntil(5);
  t.requests();
  t.events();
  await t.runUntil(250);
  expect(t.requests().filter(([, what]) => !what.includes('/pulls/2'))).toEqual(
    log(
      // A new ETag, but the same open PRs: no OpenPullRequests.
      [120, 'GET /pulls?state=open&per_page=100 (etag)'],
      [240, 'GET /pulls?state=open&per_page=100 (etag)'],
    ),
  );
  expect(t.events()).toEqual([]);
  // The new ETag is the one sent next.
  const last = t.http.seen.findLast((seen) => seen.url.includes('/pulls?'));
  expect(last?.headers.get('if-none-match')).toBe('"moved"');
});

/** A page of the playground's open PRs: copies of the recorded first one, numbered `from` to `to`, newest first. */
function pageOf(
  r: readonly Interaction[],
  page: number,
  [from, to]: [number, number],
  tag: string,
): Interaction {
  const interaction = at(r, 4);
  if (page > 1) interaction.request.url = `${interaction.request.url}&page=${page}`;
  const first = object(interaction.response.body, 0);
  const pulls = [];
  for (let number = to - 1; number >= from; number--) {
    pulls.push({ ...structuredClone(first), number });
  }
  interaction.response.body = pulls;
  interaction.response.headers['etag'] = tag;
  return interaction;
}

test('every page of open prs is watched', async () => {
  const r = recorded();
  const pageTwo = pageOf(r, 2, [1, 3], '"two"');
  const closed = pageOf(r, 2, [1, 2], '"two, one closed"');
  closed.request.if_none_match = '"two"';
  const unchangedOne = at(r, 9);
  unchangedOne.request.if_none_match = '"one"';
  const interactions = [
    pageOf(r, 1, [3, 103], '"one"'),
    pageTwo,
    at(r, 5),
    unchangedOne,
    closed,
    at(r, 3),
    at(r, 8),
    at(r, 10),
  ];
  const t = await Polling.start('pages', interactions);
  void t.poller.watch(pr(2));
  await t.run();
  await t.runUntil(130);
  const repo = t.requests().filter(([, what]) => !what.includes('/pulls/2'));
  expect(repo).toEqual(
    log(
      [0, 'GET /pulls?state=open&per_page=100'],
      [0, 'GET /pulls?state=open&per_page=100&page=2'],
      [0, 'OpenPullRequests'],
      [0, 'TrunkRules'],
      // The first page is the same, but an older PR on the second closed.
      [120, 'GET /pulls?state=open&per_page=100 (etag)'],
      [120, 'GET /pulls?state=open&per_page=100&page=2 (etag)'],
      [120, 'OpenPullRequests'],
    ),
  );
});

test('opening a pr while its watched poll is in flight polls it at once', async () => {
  const r = recorded();
  const interactions = [
    at(r, 0),
    at(r, 1),
    at(r, 2),
    at(r, 6),
    at(r, 3),
    at(r, 8),
    forPull(at(r, 1), 2),
    forPull(detailsTitled(r, 'layer B'), 2),
    ...repoAnswers(r),
  ];
  const t = await Polling.start('open_in_flight', interactions, { delay: 1000 });
  void t.poller.watch(pr(2));
  void t.poller.setOpen(pr(1));
  await t.run();
  // Step until PR #2's second watched GET is in flight, then open it.
  while (!t.http.log.some(([, what]) => what === 'GET /pulls/2 (since)')) {
    await t.runUntil(t.now() + 1);
  }
  const openedAt = t.now();
  t.requests();
  t.events();
  void t.poller.setOpen(pr(2));
  await t.run();
  await t.runUntil(openedAt + 5);
  // The open PR's poll asks for its check now, and its GET is the watched one under way; then its
  // details.
  expect(t.requests().filter(([, what]) => !what.includes('/pulls?'))).toEqual(
    log([openedAt, 'PullRequestCheck'], [openedAt + 1, 'PullRequest']),
  );
  expect(t.events()).toEqual(['check #2', 'details #2: layer B']);
});

/**
 * A tab opening a pull request reads it itself, for what its local copy is fetched by: its first
 * poll takes the summary from that read, so the pull request is read once, and asks for its check
 * meanwhile. The next poll asks again as ever.
 */
test('the summary a tab read as it opened a pr is its first polls', async () => {
  const t = await Polling.start('opened_read', recorded(), { delay: 1000 });
  /** What was asked about PR #1, in order. */
  const asked = () =>
    t
      .requests()
      .map(([, what]) => what)
      .filter((what) => /^(GET \/pulls\/1\b|PullRequestCheck$|PullRequest$)/.test(what));
  const reading = Promise.withResolvers<PullSummary | undefined>();
  void t.poller.setOpen(pr(1), reading.promise);
  await t.run();
  await t.runUntil(4);
  expect(asked()).toEqual(['PullRequestCheck']);
  reading.resolve(readPullSummary(at(recorded(), 0).response.body));
  await t.run();
  await t.runUntil(8);
  expect(asked()).toEqual(['PullRequest']);
  expect(t.events().filter((event) => event.endsWith('#1') || event.includes('#1:'))).toEqual([
    'summary #1: feat: stack layer A',
    'check #1',
    'details #1: feat: stack layer A',
  ]);
  // The next poll asks again, as ever.
  await t.runUntil(30);
  expect(asked()).toContain('GET /pulls/1 (since)');
});

/** A tab's read that failed leaves its first poll to read the pull request itself. */
test('a tabs read of a pr opened that failed leaves the first poll to read it', async () => {
  const t = await Polling.start('opened_read_failed', recorded(), { delay: 1000 });
  const asked = () =>
    t
      .requests()
      .map(([, what]) => what)
      .filter((what) => /^(GET \/pulls\/1\b|PullRequestCheck$|PullRequest$)/.test(what));
  const reading = Promise.withResolvers<PullSummary | undefined>();
  void t.poller.setOpen(pr(1), reading.promise);
  await t.run();
  await t.runUntil(2);
  expect(asked()).toEqual(['PullRequestCheck']);
  reading.resolve(undefined);
  await t.run();
  await t.runUntil(8);
  expect(asked()).toEqual(['GET /pulls/1', 'PullRequest']);
});

/**
 * The summary a tab read stands in for a poll's GET only within a few seconds of it: a poll that
 * comes later, as the next one does for a tab that read its pull request again, asks GitHub.
 */
test('the summary a tab read stands in for a polls GET only for a few seconds', async () => {
  const t = await Polling.start('opened_read_late', recorded(), { delay: 1000 });
  /** What was asked about PR #1 since last asked, in order. */
  const asked = () =>
    t
      .requests()
      .map(([, what]) => what)
      .filter((what) => /^(GET \/pulls\/1\b|PullRequestCheck$|PullRequest$)/.test(what));
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(4);
  expect(asked()).toEqual(['GET /pulls/1', 'PullRequestCheck', 'PullRequest']);
  void t.poller.setOpen(pr(1), Promise.resolve(readPullSummary(at(recorded(), 0).response.body)));
  await t.run();
  await t.runUntil(30);
  expect(asked()).toEqual(['GET /pulls/1 (since)', 'PullRequestCheck']);
});

/** One poll of everything at `secs`: the open PR, the other PR and the repository. */
function everything(secs: number): Logged[] {
  return log(
    [secs, 'GET /pulls/1 (since)'],
    [secs, 'PullRequestCheck'],
    [secs, 'GET /pulls/2 (since)'],
    [secs, 'GET /pulls?state=open&per_page=100 (etag)'],
  );
}

test('in the background everything polls every five minutes', async () => {
  const t = await Polling.start('background', recorded());
  void t.poller.watch(pr(2));
  await t.run();
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(5);
  t.requests();
  t.poller.setPresence('away');
  await t.run();
  await t.runUntil(610);
  expect(t.requests()).toEqual([...everything(300), ...everything(600)]);

  // Coming back polls the open PR at once, with its details, older than 5 minutes, then every
  // 20 s.
  t.poller.setPresence('front');
  await t.run();
  await t.runUntil(630);
  expect(t.requests()).toEqual(
    log(
      [610, 'GET /pulls/1 (since)'],
      [610, 'PullRequestCheck'],
      [610, 'PullRequest'],
      [630, 'GET /pulls/1 (since)'],
      [630, 'PullRequestCheck'],
    ),
  );
});

/** The open pull request's quiet polls at each of `secs`: a free conditional GET and the check. */
function openPolls(...secs: number[]): Logged[] {
  return secs.flatMap((when): Logged[] => [
    [when, 'GET /pulls/1 (since)'],
    [when, 'PullRequestCheck'],
  ]);
}

test('the open pr polls most often in front and less often behind another window', async () => {
  const t = await Polling.start('presence', recorded(), { config: { openInterval: 10_000 } });
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(5);
  t.requests();
  // In front, every 10 s.
  await t.runUntil(30);
  expect(t.requests()).toEqual(openPolls(10, 20, 30));

  // On screen behind another window, every 20 s.
  t.poller.setPresence('shown');
  await t.run();
  await t.runUntil(70);
  expect(t.requests()).toEqual(openPolls(50, 70));

  // Back in front it's due 10 s after the last poll, and not polled again at once.
  await t.runUntil(75);
  t.poller.setPresence('front');
  await t.run();
  expect(t.requests()).toEqual([]);
  await t.runUntil(80);
  expect(t.requests()).toEqual(openPolls(80));

  // Off screen, every 5 minutes; back on screen, even behind another window, polled at once, and
  // the repository's list, 2 minutes old by then.
  t.poller.setPresence('away');
  await t.run();
  await t.runUntil(200);
  expect(t.requests()).toEqual([]);
  t.poller.setPresence('shown');
  await t.run();
  await t.runUntil(220);
  expect(t.requests()).toEqual(
    log(...openPolls(200, 220), [200, 'GET /pulls?state=open&per_page=100 (etag)']),
  );
});

test('a poll that comes due as Lo works out how long to wait for it isn’t missed', async () => {
  // A clock that's further on each time it's looked at, as it is while Lo works.
  let looks = 0;
  const t = await Polling.start('clock_moves_on', recorded(), {
    config: { openInterval: 10_000, monotonic: () => performance.now() + looks++ * 0.37 },
  });
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(300);
  const polled = t
    .requests()
    .flatMap(([secs, what]) => (what === 'PullRequestCheck' ? [secs] : []));
  const waits = polled.slice(1).map((secs, index) => secs - polled[index]!);
  expect(waits.length).toBeGreaterThanOrEqual(29);
  expect(Math.max(...waits)).toBeLessThanOrEqual(11);
});

test('reopening shows the cache at once and its first poll is free', async () => {
  const t = await Polling.start('reopen', recorded());
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(5);
  t.requests();
  t.events();

  await t.restart();
  const opened = t.poller.setOpen(pr(1));
  const answered = await opened;
  // Before any request, the cached copy and the repository's open PRs are there.
  expect(t.poller.openPullRequests(PLAYGROUND)).toBeDefined();
  await t.run();
  expect(answered?.details.title).toBe('feat: stack layer A');
  expect(answered?.fetchedAt).toBe(wall(0));
  // Its first poll sends the cached ETags, so it costs one GraphQL point and no details.
  expect(t.requests()).toEqual(
    log(
      [5, 'GET /pulls/1 (since)'],
      [5, 'PullRequestCheck'],
      [5, 'GET /pulls?state=open&per_page=100 (etag)'],
    ),
  );
  expect(t.events()).toEqual([]);
  const recent = t.cache.recent.slice(0, 10);
  expect(recent).toHaveLength(1);
  expect([recent[0]?.pull, recent[0]?.title]).toEqual([pr(1), 'feat: stack layer A']);
  expect(recent[0]?.openedAt).toBe(wall(5));
});

test('the open prs details are fetched in full every five minutes', async () => {
  const t = await Polling.start('details_refresh', recorded());
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(5);
  t.requests();
  await t.runUntil(620);
  const details = t
    .requests()
    .filter(([, what]) => what === 'PullRequest')
    .map(([secs]) => secs);
  // Viewed marks set on github.com move nothing the check sees.
  expect(details).toEqual([300, 600]);

  // Not in the background.
  t.poller.setPresence('away');
  await t.run();
  await t.runUntil(1300);
  expect(t.requests().some(([, what]) => what === 'PullRequest')).toBe(false);
  // Back in the foreground, details older than 5 minutes are fetched at once.
  t.poller.setPresence('front');
  await t.run();
  expect(t.requests()).toEqual(
    log([1300, 'GET /pulls/1 (since)'], [1300, 'PullRequestCheck'], [1300, 'PullRequest']),
  );
});

test('a failed poll is reported and tried again at its interval', async () => {
  const r = recorded();
  const missing = answer(
    at(r, 3),
    404,
    [],
    '{"message":"Not Found","documentation_url":"https://docs.github.com/rest","status":"404"}',
  );
  missing.request.url = 'https://api.github.com/repos/rozed-dev/playground/pulls/99';
  const t = await Polling.start('failed', [...repoAnswers(r), missing]);
  void t.poller.watch(pr(99));
  await t.run();
  await t.runUntil(120);
  expect(t.requests()).toEqual(
    log(
      [0, 'GET /pulls/99'],
      [0, 'GET /pulls?state=open&per_page=100'],
      [0, 'OpenPullRequests'],
      [0, 'TrunkRules'],
      [120, 'GET /pulls/99'],
      [120, 'GET /pulls?state=open&per_page=100 (etag)'],
    ),
  );
  const failed = t.events().filter((event) => event.startsWith('failed'));
  expect(failed).toHaveLength(2);
  expect(t.status()).toEqual(QUIET);
});

test('a poll that fails after its pr is unwatched isnt reported', async () => {
  const r = recorded();
  const missing = answer(at(r, 3), 404, [], '{"message":"Not Found"}');
  missing.request.url = 'https://api.github.com/repos/rozed-dev/playground/pulls/99';
  const t = await Polling.start('failed_unwatched', [missing], { delay: 1000 });
  void t.poller.watch(pr(99));
  // Its repository isn't polled in this test.
  void t.poller.setOpen(undefined);
  await t.run();
  expect(t.requests()).toEqual(log([0, 'GET /pulls/99']));
  t.poller.unwatch(pr(99));
  await t.run();
  await t.runUntil(5);
  expect(t.events()).toEqual([]);
});

test('unwatching stops polling', async () => {
  const t = await Polling.start('unwatching', recorded());
  void t.poller.watch(pr(2));
  await t.run();
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(5);
  t.poller.unwatch(pr(2));
  await t.run();
  t.requests();
  await t.runUntil(120);
  // #1 and the repository are still watched.
  expect(t.requests().filter(([, what]) => what.includes('/pulls/2'))).toHaveLength(0);
  void t.poller.setOpen(undefined);
  t.poller.unwatch(pr(1));
  await t.run();
  await t.runUntil(1000);
  expect(t.requests()).toEqual([]);
  expect(t.poller.openPullRequests(PLAYGROUND)).toBeUndefined();
});

test('the poller notes every head it sees', async () => {
  const r = recorded();
  const pushed = '1111111111111111111111111111111111111111';
  const moved = updated(askedSince(at(r, 3), lastModified(at(r, 3))), (body) => {
    object(body, 'head')['sha'] = pushed;
  });
  const interactions = recorded();
  // Ahead of the recorded 304, so it's the answer to the second poll.
  interactions.splice(8, 0, moved);
  const t = await Polling.start('seen_heads', interactions);
  void t.poller.watch(pr(2));
  void t.poller.setOpen(pr(1));
  await t.run();
  const seen = (number: number) => t.heads.get(pr(number).key);
  // The open PR's head from its summary, check and details, which agree; the other PR's from its
  // summary.
  const head1 = t.poller.summary(pr(1))?.head.sha;
  expect(seen(1)).toEqual([[head1, wall(0)]]);
  const head2 = t.poller.summary(pr(2))?.head.sha;
  expect(seen(2)).toEqual([[head2, wall(0)]]);

  // A push to PR #2, seen at its next poll.
  await t.runUntil(120);
  expect(t.poller.summary(pr(2))?.head.sha).toBe(pushed);
  expect(seen(2)).toEqual([
    [head2, wall(0)],
    [pushed, wall(120)],
  ]);
  expect(seen(1)).toEqual([[head1, wall(0)]]);
});

test('rulesets are read with the repository and again every half hour', async () => {
  const t = await Polling.start('trunk_rules', recorded());
  expect(t.poller.trunkRules(PLAYGROUND)).toBeUndefined();
  void t.poller.setOpen(pr(1));
  await t.run();
  const reads = () =>
    t
      .requests()
      .filter(([, what]) => what === 'TrunkRules')
      .map(([secs]) => secs);
  expect(reads()).toEqual([0]);
  expect(t.events()).toContain('rulesets of rozed-dev/playground');
  const rules = t.poller.trunkRules(PLAYGROUND);
  expect(rules?.value.unavailable).toBeUndefined();
  // Every PR in the repository has them, not only the open one.
  void t.poller.watch(pr(2));
  await t.run();
  expect(t.poller.trunkRules(PLAYGROUND)).toBeDefined();
  await t.runUntil(1799);
  expect(reads()).toEqual([]);
  await t.runUntil(1920);
  expect(reads()).toEqual([1800]);

  // After a restart, they're there at once.
  await t.restart();
  const watched = t.poller.watch(pr(1));
  await t.run();
  await watched;
  expect(t.poller.trunkRules(PLAYGROUND)).toBeDefined();
});

test("a repository's open pull requests are stamped when their read starts", async () => {
  const t = await Polling.start('first_poll', recorded(), {
    delay: (what) =>
      what === 'OpenPullRequests' ? 2_000 : what === 'TrunkRules' ? 5_000 : undefined,
  });
  void t.poller.watch(pr(2));
  void t.poller.setOpen(pr(1));
  await t.runUntil(10);
  expect(t.requests()).toEqual(
    expect.arrayContaining(
      log([0, 'GET /pulls?state=open&per_page=100'], [0, 'OpenPullRequests'], [2, 'TrunkRules']),
    ),
  );
  // Their pages took 2 s and the rulesets 5 s more: the list is as old as the start of its read.
  expect(t.poller.openPullRequests(PLAYGROUND)?.fetchedAt).toBe(wall(0));
  expect(t.poller.trunkRules(PLAYGROUND)?.fetchedAt).toBe(wall(7));
});

/**
 * Every head the poller gave of #1 as it went to `until`, `merged` where it said so, each time that
 * changed: its check's, summary's and details'.
 */
async function headsUntil(t: Polling, until: number): Promise<string[]> {
  const heads: string[] = [];
  const add = (head: string, merged: boolean) => heads.push(merged ? `${head}, merged` : head);
  const stop = t.poller.onEvent((event) => {
    if (event.kind === 'summary') add(event.summary.head.sha, pullMerged(event.summary));
    if (event.kind === 'check') add(event.check.headRefOid, event.check.state === 'MERGED');
    if (event.kind === 'details') add(event.details.headRefOid, event.details.state === 'MERGED');
  });
  await t.runUntil(until);
  stop();
  return heads.filter((head, index) => head !== heads[index - 1]);
}

test('the details of a pr that has none go ahead of the rest of its tab, and later with it', async () => {
  const r = recorded();
  const pull = { head: 'one', title: 'Title' };
  const t = await Polling.start('first_details', r, { there: living(r, pull) });
  // Enough is under way that only what the screen waits on has a place.
  const release = await hold(t.poller, 4);
  void t.poller.setOpen(pr(1));
  await t.run();
  expect(t.requests()).toContainEqual([0, 'PullRequest']);
  pull.title = 'Another';
  await t.runUntil(25);
  expect(t.requests().map(([, what]) => what)).not.toContain('PullRequest');
  release();
  await t.runUntil(26);
  expect(t.poller.pullRequest(pr(1))?.details.title).toBe('Another');
});

test('the poll of the pr on screen goes ahead of the rest of its tab', async () => {
  const r = recorded();
  const there = living(r, { head: 'one', title: 'Title' });
  const t = await Polling.start('poll_on_screen', r, { there });
  void t.poller.setOpen(pr(1));
  await t.runUntil(5);
  t.requests();
  // Enough is under way that only what the screen waits on has a place.
  const release = await hold(t.poller, 4);
  await t.runUntil(20);
  expect(t.requests()).toEqual(log([20, 'GET /pulls/1 (since)'], [20, 'PullRequestCheck']));
  release();
});

/** What someone else does to #1 that nothing undoes, and how {@link headsUntil} says it. */
const FOR_GOOD = [
  { what: 'a push', done: { head: 'two' }, says: 'two' },
  { what: 'a merge', done: { merged: true }, says: 'one, merged' },
];

test.for(FOR_GOOD)('details asked for before $what don’t undo it', async ({ done, says }) => {
  const pull = { head: 'one', title: 'Title' };
  const t = await Polling.start('push_over_details', recorded(), {
    delay: (what) => (what === 'PullRequest' ? 4000 : 500),
    there: living(recorded(), pull),
  });
  void t.poller.setOpen(pr(1));
  await t.runUntil(5);
  // Its details are asked for at 5.5 s, before it's done at 6, and come at 9.5.
  pull.title = 'Another';
  void t.poller.refresh(pr(1));
  await t.runUntil(6);
  Object.assign(pull, done);
  const comes = headsUntil(t, 20);
  t.poller.setPresence('away');
  t.poller.setPresence('front');
  expect(await comes).toEqual([says]);
  expect(t.poller.pullRequest(pr(1))?.details.title).toBe('Another');
});

test('a check asked for before Lo’s own merge ended is asked for again at once', async () => {
  const pull = { head: 'one', title: 'Title', merged: false };
  const t = await Polling.start('own_merge_over_check', recorded(), {
    delay: (what) => (what === 'PullRequestCheck' ? 3000 : 500),
    there: living(recorded(), pull),
  });
  void t.poller.setOpen(pr(1));
  await t.runUntil(5);
  void t.poller.refresh(pr(1));
  await t.runUntil(6);
  // GitHub says how the merge Lo sent ended while the check from before it is under way.
  pull.merged = true;
  t.poller.took(pr(1), [{ ...took(MERGE_FACTS, (facts) => facts), merged: true }]);
  t.requests();
  const heads = await headsUntil(t, 14);
  expect(heads).toEqual(['one, merged']);
  expect(t.requests().filter(([, what]) => what === 'PullRequestCheck')).toEqual([
    [8, 'PullRequestCheck'],
  ]);
});

/** #1 as a tab's own read of it finds it while GitHub has it as `pull`. */
function readAs(r: readonly Interaction[], pull: PullThere): PullSummary {
  return readPullSummary(living(r, pull)('GET /pulls/1')?.response.body);
}

/** The same, at `head`. */
const readAt = (r: readonly Interaction[], head: string) => readAs(r, { head, title: 'Title' });

test('details from before a push the tab’s read brought are asked for again at once', async () => {
  const r = recorded();
  const pull = { head: 'one', title: 'Title' };
  let checked = 500;
  const t = await Polling.start('push_over_first_details', r, {
    delay: (what) => (what === 'PullRequest' ? 4000 : what === 'PullRequestCheck' ? checked : 500),
    there: living(r, pull),
  });
  // Its details are asked for at 0.5 s, and come at 4.5.
  void t.poller.setOpen(pr(1));
  await t.runUntil(1);
  // Left and opened again after a push, which the tab's own read has at once, and the check, slow by
  // now, only at 11 s.
  pull.head = 'two';
  checked = 10_000;
  void t.poller.setOpen(undefined);
  void t.poller.setOpen(pr(1), Promise.resolve(readAt(r, 'two')));
  t.requests();
  await t.runUntil(10);
  expect(t.requests().filter(([, what]) => what === 'PullRequest')).toEqual([[4, 'PullRequest']]);
  expect(t.poller.pullRequest(pr(1))?.details.headRefOid).toBe('two');
});

test.for(FOR_GOOD)(
  'a check asked for before $what the tab’s read brought doesn’t undo it',
  async (each) => {
    const r = recorded();
    const pull = { head: 'one', title: 'Title' };
    const t = await Polling.start('push_over_check', r, {
      delay: (what) => (what === 'PullRequestCheck' ? 3000 : 500),
      there: living(r, pull),
    });
    const reading = new Promise<PullSummary>((resolve) =>
      setTimeout(() => resolve(readAs(r, pull)), 1000),
    );
    void t.poller.setOpen(pr(1), reading);
    await t.run();
    Object.assign(pull, each.done);
    expect(await headsUntil(t, 20)).toEqual([each.says]);
    expect(t.poller.check(pr(1))?.headRefOid).toBe(pull.head);
  },
);

test('a tab’s read from before a push a poll brought is put right, as the tab took it', async () => {
  const r = recorded();
  const t = await Polling.start('push_over_reading', r, {
    delay: 3000,
    there: living(r, { head: 'two', title: 'Title' }),
  });
  void t.poller.setOpen(pr(1));
  await t.runUntil(1);
  // Left and opened again while its first poll is under way, which has the push at 3 s. The tab's
  // own read, which hasn't, comes at 5.
  void t.poller.setOpen(undefined);
  const reading = new Promise<PullSummary>((resolve) =>
    setTimeout(() => resolve(readAt(r, 'one')), 4000),
  );
  void t.poller.setOpen(pr(1), reading);
  await t.runUntil(4.5);
  expect(t.poller.summary(pr(1))?.head.sha).toBe('two');
  t.events();
  expect(await headsUntil(t, 5)).toEqual(['two']);
  expect(await headsUntil(t, 20)).not.toContain('one');
  expect(t.poller.summary(pr(1))?.head.sha).toBe('two');
});

test.for(FOR_GOOD)(
  'a poll of a pr behind from before $what its tab showed doesn’t undo it',
  async (each) => {
    const r = recorded();
    const pull = { head: 'one', title: 'Title' };
    const t = await Polling.start('push_over_watched', r, {
      delay: (what) => (what === 'GET /pulls/1' ? 5000 : 500),
      there: living(r, pull),
    });
    void t.poller.watch(pr(1));
    await t.runUntil(1);
    // Opened and left again while that's under way, its own read had it.
    Object.assign(pull, each.done);
    void t.poller.setOpen(pr(1), Promise.resolve(readAs(r, pull)));
    await t.runUntil(3);
    void t.poller.setOpen(undefined);
    t.requests();
    expect(await headsUntil(t, 20)).not.toContain('one');
    const summary = t.poller.summary(pr(1));
    expect(summary && [summary.head.sha, pullMerged(summary)]).toEqual([
      pull.head,
      'merged' in each.done,
    ]);
    // It's polled again at once, rather than two minutes later.
    expect(t.requests()).toContainEqual([5, 'GET /pulls/1 (since)']);
  },
);
