// The glances between the open pull request's polls, on a fake clock: whether GitHub says anything
// about it changed, which costs nothing while nothing did, and has it polled at once when it did.

import type { Interaction, Json } from '@lo/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import {
  answer,
  at,
  comment,
  log,
  LOGIN,
  NOON,
  object,
  PLAYGROUND,
  Polling,
  postComment,
  pr,
  QUIET,
  recorded,
  useFakeClock,
  withBody,
  type Logged,
  type PollingOptions,
  type There,
} from './support/polling.ts';
import { pollConfig, type Presence } from '../src/poll/governor.ts';
import { readPullSummary, type PullSummary } from '../src/pulls.ts';

beforeEach(useFakeClock);

afterEach(() => {
  vi.useRealTimers();
});

/** Where GitHub sends a request for #1 once its repository was renamed. */
const MOVED = '/repositories/7/pulls/1';

/**
 * GitHub's answers for PR #1 as `now` changes it, with an ETag that moves with anything of it, and
 * its `updated_at` only when that's changed. Anything else is answered as it was recorded.
 */
class Living {
  readonly #recorded = recorded();
  #version = 1;
  #now: Record<string, Json> = {};
  /** What the last answer was of, for a request that asks only what changed since. */
  #given = { version: 0, updated: '' };
  /** What GitHub answers instead, as while it's in trouble. */
  instead: Interaction | undefined;
  /** What it answers a glance alone instead. */
  glanced: Interaction | undefined;
  /** Whether its repository was renamed. */
  renamed = false;
  /** Whether it changes again with every answer, as one two of GitHub's servers disagree on. */
  restless = false;
  /** Whether an answer has its ETag, which a proxy may drop. */
  tagged = true;

  /** Has the pull request changed, or only its ETag. */
  change(now: Record<string, Json> = {}): void {
    this.#now = { ...this.#now, ...now };
    this.#version += 1;
  }

  readonly there: There = (asked) => {
    if (this.renamed && asked.startsWith('GET /pulls/1')) {
      const headers: [string, string][] = [['location', `https://api.github.com${MOVED}`]];
      return answer(at(this.#recorded, 0), 301, headers, '{}');
    }
    const what = asked.replace(MOVED, '/pulls/1');
    if (!what.startsWith('GET /pulls/1')) return undefined;
    if (this.instead) return this.instead;
    if (this.glanced && what.endsWith('(etag)')) return this.glanced;
    if (this.restless) this.change({ review_comments: 100 + this.#version });
    const current = withBody(at(this.#recorded, 0), (body) => {
      Object.assign(object(body), this.#now);
    });
    current.response.headers['etag'] = `"${this.#version}"`;
    if (!this.tagged) delete current.response.headers['etag'];
    const updated = JSON.stringify(object(current.response.body)['updated_at']);
    const same =
      (what.endsWith('(etag)') && this.#given.version === this.#version) ||
      (what.endsWith('(since)') && this.#given.updated === updated);
    this.#given = { version: this.#version, updated };
    if (!same) return current;
    const { headers } = current.response;
    return { request: current.request, response: { status: 304, headers } };
  };
}

/** #1 open since the start, glanced at every 3 s and polled every 20 s, once its first poll is in. */
async function opened({ config, delay }: Pick<PollingOptions, 'config' | 'delay'> = {}): Promise<{
  t: Polling;
  github: Living;
  asked: () => Logged[];
}> {
  const github = new Living();
  const r = recorded();
  const t = await Polling.start('glances', [...r, comment(r)], {
    there: github.there,
    delay,
    config: { glanceInterval: 3000, shownGlanceInterval: 10_000, ...config },
  });
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(1);
  t.requests();
  t.events();
  /** What was asked of #1 since the last call. */
  const asked = () =>
    t.requests().filter(([, what]) => !['StackNeighbours', 'TrunkRules'].includes(what));
  return { t, github, asked };
}

/** A glance at each of `secs`. */
const glances = (...secs: number[]): Logged[] => secs.map((when) => [when, 'GET /pulls/1 (etag)']);
/** The glances at #1 where GitHub sent Lo on to, at `secs`. */
const glancesOn = (...secs: number[]): Logged[] =>
  secs.map((when) => [when, `GET ${MOVED} (etag)`]);

/** A poll at `when`, a glance having said just then what a poll asks first, or not. */
const poll = (when: number, glanced = false): Logged[] => [
  ...(glanced ? [] : [[when, 'GET /pulls/1 (since)'] satisfies Logged]),
  [when, 'PullRequestCheck'],
];

test('the open pull request is glanced at between its polls, which nothing changed asks nothing more', async () => {
  const { t, asked } = await opened();
  await t.runUntil(27);
  expect(asked()).toEqual(log(...glances(3, 6, 9, 12, 15, 18), ...poll(20), ...glances(23, 26)));
  expect(t.events()).toEqual([]);
});

test('what a glance finds changed is polled at once', async () => {
  const { t, github, asked } = await opened();
  await t.runUntil(4);
  asked();
  // A comment on a line moves neither when it was updated nor anything Lo keeps of the answer.
  github.change({ review_comments: 7 });
  await t.runUntil(8);
  expect(asked()).toEqual(log(...glances(6), ...poll(6, true)));
  expect(t.events()).toEqual([]);
  // Its polls and its glances go on from there.
  await t.runUntil(27);
  expect(asked()).toEqual(log(...glances(9, 12, 15, 18, 21, 24), ...poll(26)));
  // A new title shows with the glance, and the details are fetched again.
  github.change({ title: 'Another title', updated_at: NOON[0] });
  await t.runUntil(30);
  expect(asked()).toEqual(log(...glances(29), ...poll(29, true), [29, 'PullRequest']));
  expect(t.events()[0]).toBe('summary #1: Another title');
});

test('an ETag that moved for nothing Lo asks about, or an answer from before, polls nothing', async () => {
  const { t, github, asked } = await opened();
  github.change();
  await t.runUntil(4);
  expect(asked()).toEqual(glances(3));
  // One without an ETag says no more than it holds.
  github.tagged = false;
  github.change();
  await t.runUntil(7);
  expect(asked()).toEqual(glances(6));
  github.tagged = true;
  // One of GitHub's servers that's behind.
  github.change({ title: 'An older title', updated_at: '2026-01-01T00:00:00Z' });
  await t.runUntil(10);
  expect(asked()).toEqual(glances(9));
  expect(t.events()).toEqual([]);
});

test('how many comments there were is known past a poll that says only that nothing changed', async () => {
  const { t, github, asked } = await opened();
  await t.runUntil(19);
  // The poll at 20 s hears of another ETag, and nothing of what it moved for.
  github.change();
  await t.runUntil(21);
  asked();
  github.change();
  await t.runUntil(24);
  expect(asked()).toEqual(glances(23));
  github.change({ comments: 40 });
  await t.runUntil(27);
  expect(asked()).toEqual(log(...glances(26), ...poll(26, true)));
});

test('one GitHub says changed every time is polled once for each glance, and glanced at no more often', async () => {
  const { t, github, asked } = await opened();
  github.restless = true;
  await t.runUntil(61);
  const each = Array.from({ length: 20 }, (_, index) => 3 * (index + 1));
  expect(asked()).toEqual(log(...each.flatMap((secs) => [...glances(secs), ...poll(secs, true)])));
});

/** #1 on GitHub while its CI runs: what the check says of its head's check runs, and REST's look. */
class Building {
  readonly pull = new Living();
  readonly #check = recorded().find(({ request }) => request.operation === 'PullRequestCheck')!;
  head = 'a'.repeat(40);
  finished = 1;
  going = 2;
  /** How many more REST counts as finished than the check does, as GitHub can for good. */
  apart = 0;
  /** What moves the look's ETag, and nothing it says. */
  version = 0;
  /** Whether the look's answer has its ETag. */
  tagged = true;
  /** What GitHub answers the look instead. */
  refused: Interaction | undefined;
  /** The ETag the look's last answer had. */
  #given = '';

  /** One of them finishes. */
  finish(): void {
    this.finished += 1;
    this.going -= 1;
  }

  readonly there: There = (asked) => {
    const check = this.#check;
    if (asked === 'PullRequestCheck') {
      return withBody(check, (body) => {
        const states = { SUCCESS: this.finished, IN_PROGRESS: this.going };
        const counts = Object.entries(states).map(([state, count]) => ({ state, count }));
        Object.assign(object(body, 'data', 'repository', 'pullRequest'), {
          headRefOid: this.head,
          checkCounts: {
            contexts: { checkRunCountsByState: counts, statusContextCountsByState: [] },
          },
        });
      });
    }
    if (!LOOK.test(asked)) return this.pull.there(asked);
    if (this.refused) return this.refused;
    const total = this.finished + this.apart;
    const etag = `"${total} ${this.version}"`;
    const same = asked.endsWith('(etag)') && etag === this.#given;
    this.#given = etag;
    const headers: [string, string][] = this.tagged ? [['etag', etag]] : [];
    if (same) return { request: check.request, response: { status: 304, headers: { etag } } };
    return answer(check, 200, headers, JSON.stringify({ total_count: total, check_runs: [] }));
  };
}

/** REST's count of a commit's check runs that have finished, with one of them, asked by ETag or not. */
const LOOK = /^GET \/commits\/\w+\/check-runs\?status=completed&per_page=1( \(etag\))?$/;

/** #1 open since the start as `github` has it, glanced at every 3 s and polled every 20 s. */
async function building(options: Pick<PollingOptions, 'delay'> = {}) {
  const github = new Building();
  const r = recorded();
  const t = await Polling.start('building', [...r, comment(r)], {
    ...options,
    there: github.there,
    config: { glanceInterval: 3000, shownGlanceInterval: 10_000 },
  });
  void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(1);
  /** When its check runs were looked at since the last call, up to `secs`, and when it was polled. */
  const until = async (secs: number) => {
    await t.runUntil(secs);
    const asked = t.requests();
    const looks = asked.filter(([, what]) => LOOK.test(what));
    return {
      looks: looks.map(([when]) => when),
      free: looks.flatMap(([when, what]) => (what.endsWith('(etag)') ? [when] : [])),
      polls: asked.flatMap(([when, what]) => (what === 'PullRequestCheck' ? [when] : [])),
    };
  };
  await until(1);
  t.events();
  return { t, github, until };
}

test('while its check runs are going, each glance looks whether another has finished, and it’s polled at once as one does', async () => {
  const { t, github, until } = await building();
  expect(await until(8)).toEqual({ looks: [3, 6], free: [6], polls: [] });
  github.finish();
  // The next glances go on from that poll, and the check has what the look found.
  expect(await until(19)).toEqual({ looks: [9, 12, 15, 18], free: [9, 12, 15, 18], polls: [9] });
  // A poll that finds one before a look does leaves nothing for that.
  await until(28);
  github.finish();
  expect(await until(33)).toEqual({ looks: [], free: [], polls: [29] });
  // All have finished: nothing more is looked at.
  expect(await until(60)).toEqual({ looks: [], free: [], polls: [49] });
  expect([t.logs, t.status()]).toEqual([[], QUIET]);
});

test('where GitHub counts one apart for good, it’s polled once for that, and then as one finishes', async () => {
  const { github, until } = await building();
  github.apart = 1;
  expect(await until(19)).toEqual({
    looks: [3, 6, 9, 12, 15, 18],
    free: [6, 9, 12, 15, 18],
    polls: [3],
  });
  // Another ETag alone says nothing.
  github.version += 1;
  expect((await until(22)).polls).toEqual([]);
  // Whichever finds one first, a poll or a look, it's polled once for it.
  github.finish();
  expect((await until(30)).polls).toEqual([23]);
  github.finish();
  expect((await until(33)).polls).toEqual([32]);
});

test('a look from before what a poll sent later found says nothing', async () => {
  const { t, github, until } = await building({
    delay: (what) => (LOOK.test(what) ? 2500 : undefined),
  });
  // The one at 6 s is answered at 8.5 s, with what it saw as it was sent.
  await until(7);
  github.finish();
  void postComment(t.poller);
  expect((await until(8)).polls).toEqual([7]);
  expect((await until(20)).polls).toEqual([]);
});

test('the check runs of a push are looked at afresh', async () => {
  const { github, until } = await building();
  await until(8);
  github.head = 'f'.repeat(40);
  expect(await until(28)).toEqual({
    looks: [9, 12, 15, 18, 23, 26],
    free: [9, 12, 15, 18, 26],
    polls: [20],
  });
});

for (const [what, refuse] of [
  ['refuses', (github: Building) => (github.refused = refused(403, 'Resource not accessible'))],
  ['gives no ETag', (github: Building) => (github.tagged = false)],
] as const) {
  test(`a look GitHub ${what} isn’t made again of the same commit, as it would cost a point each time`, async () => {
    const { t, github, until } = await building();
    refuse(github);
    expect(await until(19)).toEqual({ looks: [3], free: [], polls: [] });
    expect([t.events(), t.logs, t.status()]).toEqual([[], [], QUIET]);
    // Another push may be another matter.
    github.head = 'f'.repeat(40);
    expect((await until(30)).looks).toEqual([23]);
  });
}

for (const status of [404, 422]) {
  test(`a look at a commit GitHub answers ${status} for, as one of its servers can just after a push, is made once more`, async () => {
    const { github, until } = await building();
    github.refused = refused(status, 'No commit found for SHA');
    expect((await until(4)).looks).toEqual([3]);
    github.refused = undefined;
    expect((await until(19)).looks).toEqual([6, 9, 12, 15, 18]);
    // Unknown twice, it isn't there to ask about.
    github.head = 'f'.repeat(40);
    await until(21);
    github.refused = refused(status, 'No commit found for SHA');
    expect((await until(38)).looks).toEqual([23, 26]);
  });
}

test('a look GitHub fails while it’s in trouble is made again with the next glance', async () => {
  const { t, github, until } = await building();
  github.refused = refused(502, 'Bad gateway');
  expect((await until(8)).looks).toEqual([3, 6]);
  github.refused = undefined;
  github.finish();
  expect(await until(10)).toEqual({ looks: [9], free: [], polls: [9] });
  expect([t.logs, t.status()]).toEqual([[], QUIET]);
});

/** The titles #1's summary was said to have since the last call. */
const titles = (t: Polling): string[] =>
  t.events().filter((event) => event.startsWith('summary') || event.startsWith('failed'));

/** Glances take 2.5 s, and everything else no time. */
const slowGlances = (what: string): number | undefined =>
  what === 'GET /pulls/1 (etag)' ? 2500 : undefined;

test('a glance answered after a write ended, or after a poll sent later, shows nothing from before', async () => {
  /** How long a poll's check takes: no time at first. */
  let check: number | undefined;
  const { t, github, asked } = await opened({
    delay: (what) => (what === 'PullRequestCheck' ? check : slowGlances(what)),
  });
  // The glance at 3 s is answered at 5.5 s, with what it saw as it was sent, and the poll the write
  // asks for at 4 s only at 7 s.
  github.change({ title: 'First', updated_at: '2026-11-06T12:00:01Z' });
  await t.runUntil(4);
  github.change({ title: 'Second', updated_at: '2026-11-06T12:00:02Z' });
  check = 3000;
  const posted = postComment(t.poller);
  await t.runUntil(5);
  expect(asked().slice(0, 2)).toEqual([
    [3, 'GET /pulls/1 (etag)'],
    [4, 'GET /pulls/1 (since)'],
  ]);
  await posted;
  // The poll's own answer shows before its check is in.
  await t.runUntil(5);
  expect(titles(t)).toEqual(['summary #1: Second']);
  await t.runUntil(8);
  expect(titles(t)).toEqual([]);
  // The one at 25 s is answered at 27.5 s, after the poll at 27 s.
  check = undefined;
  await t.runUntil(24);
  github.change({ title: 'Third', updated_at: '2026-11-06T12:00:03Z' });
  await t.runUntil(26);
  github.change({ title: 'Fourth', updated_at: '2026-11-06T12:00:04Z' });
  await t.runUntil(28);
  expect(
    asked()
      .slice(-3)
      .map(([when]) => when),
  ).toEqual([27, 27, 27]);
  expect(titles(t)).toEqual(['summary #1: Fourth']);
});

for (const clock of ['goes on', 'stops'] as const) {
  test(`after a night asleep each is asked once, on a computer whose clock ${clock} meanwhile`, async () => {
    const night = 8 * 3600;
    let slept = 0;
    const { t, asked } = await opened({
      config: { monotonic: () => performance.now() + slept * 1000, watchedInterval: 30_000 },
    });
    void t.poller.watch(pr(2));
    await t.runUntil(4);
    asked();
    t.sleep(night);
    if (clock === 'goes on') slept = night;
    await t.runUntil(32);
    const all = asked().map(([, what]) => what);
    const often = (what: string) => all.filter((each) => each === what).length;
    expect(often('GET /pulls/2 (since)')).toBe(1);
    // Every 20 s, and the details, which are a night old.
    expect(often('PullRequestCheck')).toBeLessThanOrEqual(2);
    expect(often('PullRequest')).toBe(1);
    expect(often('GET /pulls/1 (etag)')).toBeLessThanOrEqual(9);
  });
}

/** GitHub's answer `status` with `message`, and `headers`. */
function refused(status: number, message: string, headers: [string, string][] = []): Interaction {
  return answer(at(recorded(), 0), status, headers, JSON.stringify({ message }));
}

for (const [what, said] of [
  ['that Lo may not see it', refused(403, 'Resource not accessible')],
  ['that it’s in trouble', refused(502, 'Bad gateway')],
  ['nothing', undefined],
] as const) {
  test(`a glance GitHub answers ${what} says nothing, and leaves it to the poll`, async () => {
    // One GitHub never answers is given up on after ten seconds.
    const lost = (asked: string) =>
      said === undefined && asked.endsWith('(etag)') ? 60_000 : undefined;
    const { t, github, asked } = await opened({ delay: lost });
    github.glanced = said;
    await t.runUntil(19);
    expect(asked()).toEqual(said ? glances(3, 6, 9, 12, 15, 18) : glances(3, 13));
    expect([t.events(), t.status(), t.logs]).toEqual([[], QUIET, []]);
    // Its polls are answered as ever, before a glance that hangs is given up on and after.
    await t.runUntil(27);
    expect(asked()).toEqual(log(...poll(20), ...(said ? glances(23, 26) : glances(23))));
    expect([t.events(), t.status()]).toEqual([[], QUIET]);
  });
}

test('one GitHub refuses for asking too much holds everything until it says', async () => {
  const { t, github, asked } = await opened();
  github.glanced = refused(429, 'You have exceeded a secondary rate limit', [
    ['retry-after', '30'],
  ]);
  await t.runUntil(32);
  expect(asked()).toEqual(glances(3));
  expect(t.status().rateLimit.kind).toBe('paused');
  github.glanced = undefined;
  await t.runUntil(34);
  expect(asked()).toEqual(poll(33));
});

test('one GitHub refuses the token for signs the account out', async () => {
  const { t, github, asked } = await opened();
  github.glanced = refused(401, 'Bad credentials');
  await t.runUntil(60);
  expect(asked()).toEqual(glances(3));
  expect([t.status().signedOut, t.accounts.isSignedOut(LOGIN)]).toEqual([true, true]);
  expect(titles(t)).toEqual([]);
});

test('once its repository is renamed, a glance asks where GitHub sent the last one', async () => {
  const { t, github, asked } = await opened();
  await t.runUntil(4);
  asked();
  github.renamed = true;
  await t.runUntil(13);
  expect(asked()).toEqual(log(...glances(6), ...glancesOn(6, 9, 12)));
  // A poll asks by its name, and says where it is now.
  await t.runUntil(24);
  expect(asked()).toEqual(
    log(...glancesOn(15, 18), ...poll(20), [20, `GET ${MOVED} (since)`], ...glancesOn(23)),
  );
  expect(t.events()).toEqual([]);
});

test('nothing is glanced at while its poll is under way, or its tab reads it', async () => {
  const { t, asked } = await opened({
    delay: (what) => (what === 'PullRequestCheck' ? 12_000 : undefined),
    config: { shownInterval: 60_000 },
  });
  // Its first poll ends at 12 s, and the next goes 20 s after. Behind another window by then, that
  // one isn't due.
  await t.runUntil(33);
  asked();
  t.poller.setPresence('shown');
  await t.runUntil(53);
  expect(asked()).toEqual([]);
  await t.runUntil(55);
  expect(asked()).toEqual(glances(54));

  const { t: other, asked: askedOf } = await opened();
  await other.runUntil(4);
  askedOf();
  const reading = Promise.withResolvers<PullSummary | undefined>();
  void other.poller.setOpen(pr(1), reading.promise);
  await other.runUntil(11);
  expect(askedOf()).toEqual([]);
  reading.resolve(undefined);
  await other.run();
  await other.runUntil(12);
  expect(askedOf()).toEqual(glances(11));
});

test('a glance from before a push the tab read since doesn’t undo it', async () => {
  const { t, github } = await opened({ delay: slowGlances });
  const body = at(recorded(), 0).response.body;
  const head = (sha: string) => ({ head: { ...object(body, 'head'), sha } });
  // The one at 3 s is answered at 5.5 s, before the push, and the tab's own read has it at 4 s.
  github.change({ ...head('one'), title: 'Before' });
  await t.runUntil(4);
  const pushed = readPullSummary({ ...object(body), ...head('two'), title: 'After' });
  void t.poller.setOpen(pr(1), Promise.resolve(pushed));
  await t.runUntil(6);
  expect(titles(t)).toEqual(['summary #1: After']);
  expect(t.poller.summary(pr(1))?.head.sha).toBe('two');
});

for (const how of ['signed out', 'removed'] as const) {
  test(`nothing more is asked for an account ${how} while a glance is under way`, async () => {
    const { t, github, asked } = await opened({ delay: slowGlances });
    github.change({ title: 'Another title', updated_at: NOON[0] });
    await t.runUntil(4);
    expect(asked()).toEqual(glances(3));
    if (how === 'signed out') t.accounts.markSignedOut(LOGIN, 'refused');
    else {
      await t.finish(t.accounts.remove(LOGIN));
      t.poller.stop();
    }
    await t.runUntil(60);
    expect(asked()).toEqual([]);
    // GitHub answered it before the account was signed out, so what it says still shows.
    expect(titles(t)).toEqual(how === 'signed out' ? ['summary #1: Another title'] : []);
  });
}

/**
 * How many requests ten minutes take with `tabs` tabs of a repository open and nothing changing, #1
 * on screen, or none as when it's another account's: those GitHub counts nothing for, and those that
 * cost a point each.
 */
async function tenMinutes(presence: Presence, tabs: number, onScreen = true) {
  const r = recorded();
  const pull = at(r, 0);
  const { headers } = pull.response;
  const same = { request: pull.request, response: { status: 304, headers } };
  const t = await Polling.start('ten_minutes', r, {
    config: pollConfig({ jitter: 0 }),
    there: (what) => {
      const [, number, conditional] = /^GET \/pulls\/(\d+)( \(\w+\))?$/.exec(what) ?? [];
      if (number === undefined) return undefined;
      if (conditional !== undefined) return same;
      return withBody(pull, (body) => {
        object(body)['number'] = Number(number);
      });
    },
  });
  t.poller.setPresence(presence);
  for (let number = 1; number <= tabs; number += 1) void t.poller.watch(pr(number));
  if (onScreen) void t.poller.setOpen(pr(1));
  await t.run();
  await t.runUntil(1);
  t.requests();
  await t.runUntil(601);
  const asked = t.requests().map(([, what]) => what);
  const count = (kind: RegExp) => asked.filter((what) => kind.test(what)).length;
  return {
    free: count(/ \((?:etag|since)\)$/),
    checks: count(/^PullRequestCheck$/),
    details: count(/^PullRequest$/),
    stacks: count(/^StackNeighbours$/),
  };
}

test.each([
  // In front, a poll every 10 s, three glances between, and each other tab every 30 s.
  ['in front with a tab', 'front', 1, { free: 240, checks: 60, details: 2, stacks: 5 }],
  ['in front with ten tabs', 'front', 10, { free: 420, checks: 60, details: 2, stacks: 5 }],
  // Behind another window, a poll every 20 s and a glance between.
  ['behind another window with a tab', 'shown', 1, { free: 60, checks: 30, details: 2, stacks: 5 }],
  [
    'behind another window with ten tabs',
    'shown',
    10,
    { free: 240, checks: 30, details: 2, stacks: 5 },
  ],
  // Off screen, everything every 5 minutes.
  ['off screen with a tab', 'away', 1, { free: 2, checks: 2, details: 0, stacks: 2 }],
  ['off screen with ten tabs', 'away', 10, { free: 20, checks: 2, details: 0, stacks: 2 }],
] as const)(
  'what ten minutes ask of GitHub while nothing changes, %s',
  async (_, presence, tabs, asked) => {
    expect(await tenMinutes(presence, tabs)).toEqual(asked);
  },
);

test('what ten minutes ask of GitHub while nothing changes, with no tab of the account on screen', async () => {
  const asked = await tenMinutes('front', 10, false);
  expect(asked).toEqual({ free: 200, checks: 0, details: 0, stacks: 0 });
});

test('it’s glanced at less behind another window, never off screen, nor while its polls fail', async () => {
  const { t, github, asked } = await opened();
  t.poller.setPresence('shown');
  await t.runUntil(29);
  expect(asked()).toEqual(log(...glances(10), ...poll(20)));
  t.poller.setPresence('away');
  await t.runUntil(40);
  expect(asked()).toEqual([]);
  const [like] = recorded();
  if (!like) throw new Error('nothing was recorded');
  const trouble = { status: 404, headers: {}, body: { message: 'Not Found' } };
  github.instead = { request: like.request, response: trouble };
  t.poller.setPresence('front');
  await t.run();
  await t.runUntil(61);
  // The poll says it failed: a glance would only fail as it does.
  expect(asked()).toEqual(log(...poll(40), ...poll(60)));
  expect(t.events()).toHaveLength(2);
});

test('a repository’s stacks are kept current while a pull request of it is on screen, and for ten minutes after', async () => {
  const t = await Polling.start('stacks_on_screen', recorded());
  /** When its stacks were read since the last call, up to `secs`. */
  const reads = async (secs: number) => {
    await t.runUntil(secs);
    const read = t.requests().filter(([, what]) => what === 'StackNeighbours');
    return [...new Set(read.map(([when]) => when))];
  };
  // One in a tab nobody has looked at is read around once.
  void t.poller.watch(pr(2));
  expect(await reads(500)).toEqual([0]);
  expect(t.poller.openPullRequests(PLAYGROUND)?.value.around).toEqual([2]);
  void t.poller.setOpen(pr(1));
  expect(await reads(750)).toEqual([500, 620, 740]);
  void t.poller.setOpen(undefined);
  expect(await reads(2000)).toEqual([860, 980, 1100, 1220, 1340]);
  void t.poller.setOpen(pr(1));
  expect(await reads(2001)).toEqual([2000]);
});

test('stacks nobody looked at for a while are read again as someone does, ahead of what nobody waits on', async () => {
  const t = await Polling.start('stacks_shown_again', recorded());
  void t.poller.setOpen(pr(1));
  await t.runUntil(1);
  void t.poller.setOpen(undefined);
  await t.runUntil(3600);
  // Something nobody waits on is under way, and nothing else like it goes meanwhile.
  const release = await t.poller.gate('background')(false);
  t.requests();
  void t.poller.setOpen(pr(1));
  await t.runUntil(3601);
  expect(t.requests().map(([, what]) => what)).toContain('StackNeighbours');
  release();
});
