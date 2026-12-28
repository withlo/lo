// The glances between the open pull request's polls, on a fake clock: whether GitHub says anything
// about it changed, which costs nothing while nothing did, and has it polled at once when it did.

import type { Interaction, Json } from '@lo/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import {
  at,
  log,
  NOON,
  object,
  PLAYGROUND,
  Polling,
  pr,
  recorded,
  useFakeClock,
  withBody,
  type Logged,
  type There,
} from './support/polling.ts';

beforeEach(useFakeClock);

afterEach(() => {
  vi.useRealTimers();
});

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

  /** Has the pull request changed, or only its ETag. */
  change(now: Record<string, Json> = {}): void {
    this.#now = { ...this.#now, ...now };
    this.#version += 1;
  }

  readonly there: There = (what) => {
    if (!what.startsWith('GET /pulls/1')) return undefined;
    if (this.instead) return this.instead;
    const answer = withBody(at(this.#recorded, 0), (body) => {
      Object.assign(object(body), this.#now);
    });
    answer.response.headers['etag'] = `"${this.#version}"`;
    const updated = JSON.stringify(object(answer.response.body)['updated_at']);
    const same =
      (what.endsWith('(etag)') && this.#given.version === this.#version) ||
      (what.endsWith('(since)') && this.#given.updated === updated);
    this.#given = { version: this.#version, updated };
    if (!same) return answer;
    const { headers } = answer.response;
    return { request: answer.request, response: { status: 304, headers } };
  };
}

/** #1 open since the start, glanced at every 3 s and polled every 20 s, once its first poll is in. */
async function opened(): Promise<{ t: Polling; github: Living; asked: () => Logged[] }> {
  const github = new Living();
  const t = await Polling.start('glances', recorded(), {
    there: github.there,
    config: { glanceInterval: 3000, shownGlanceInterval: 10_000 },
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
  // One of GitHub's servers that's behind.
  github.change({ title: 'An older title', updated_at: '2026-01-01T00:00:00Z' });
  await t.runUntil(7);
  expect(asked()).toEqual(glances(6));
  expect(t.events()).toEqual([]);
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
