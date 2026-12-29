// The pull requests in tabs behind, on a fake clock: once a look at one says that it changed, what
// did is read again in the background, so it's up to date by the time it's shown.

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import {
  answer,
  at,
  object,
  Polling,
  pr,
  rateLimit,
  recorded,
  useFakeClock,
  wall,
  withBody,
  type Logged,
  type PollingOptions,
  type There,
} from './support/polling.ts';
import type { ReadKind } from '../src/poll/reads.ts';

beforeEach(useFakeClock);

afterEach(() => {
  vi.useRealTimers();
});

/** The reads each tab keeps: one that watches the commit, one the date, and one what never changes here. */
const HEAD: ReadKind<number> = { name: 'Head', watched: ['/headRefOid'] };
const DATE: ReadKind<number> = { name: 'Date', watched: ['/updatedAt'] };
const DRAFT: ReadKind<number> = { name: 'Draft', watched: ['/isDraft'] };

/** What a look asks that finds something changed, then what that has read. */
const look = (number: number) => `GET #${number}`;
const check = (number: number) => [`GET #${number}`, `PullRequestCheck #${number}`];

/** Tabs of pull requests that GitHub changes, and what Lo asks about each, and when. */
class Tabs {
  t!: Polling;
  readonly #recorded = recorded();
  /** Each pull request's commit, and when it last changed. */
  readonly #pulls = new Map<number, { head: string; changedAt: number }>();
  #log: Logged[] = [];
  /** The pull request each request under way is about. */
  readonly #under: number[] = [];
  /** The most there were under way at once about pull requests in tabs behind. */
  most = 0;
  /** How many of those went while one about the pull request on screen was under way. */
  beside = 0;
  /** What GitHub refuses, or a read fails, by what the log says. */
  readonly refused = new Set<string>();
  /** How many of the hour's points are left, once GitHub says. */
  left: number | undefined;
  /** How long each request takes, in milliseconds. */
  delay = 0;

  /** Tabs `numbers`, each on screen in turn long enough to be read, the last of them on screen now. */
  static async open(numbers: number[], config: PollingOptions['config'] = {}): Promise<Tabs> {
    const tabs = new Tabs();
    tabs.t = await Polling.start('tabs_behind', recorded(), {
      there: tabs.#there,
      delay: () => tabs.delay,
      config: { openInterval: 10_000, watchedInterval: 30_000, ...config },
    });
    for (const number of numbers) {
      void tabs.t.poller.setOpen(pr(number));
      for (const kind of [HEAD, DATE, DRAFT]) {
        void tabs.t.poller.readCached(pr(number), kind, () => tabs.#read(kind.name, number));
      }
      await tabs.t.runUntil(tabs.t.now() + 1);
    }
    tabs.asked();
    return tabs;
  }

  /** Someone changes `number`, by a push when it's to `head`. */
  change(number: number, head = this.#pull(number).head): void {
    this.#pulls.set(number, { head, changedAt: this.t.now() + 1 });
  }

  /** What was asked since the last call of `number`, or of all. */
  asked(number?: number): Logged[] {
    const log = this.#log;
    this.#log = [];
    return log.filter(([, what]) => number === undefined || what.endsWith(`#${number}`));
  }

  #pull(number: number): { head: string; changedAt: number } {
    return this.#pulls.get(number) ?? { head: `one of ${number}`, changedAt: 0 };
  }

  /** Notes that `what` is asked of `number` now, and is under way until it's answered. */
  #ask(what: string, number: number): string {
    const said = `${what} #${number}`;
    this.#log.push([this.t.now(), said]);
    this.#under.push(number);
    const shown = this.t.poller.open?.number;
    const behind = this.#under.filter((each) => each !== shown);
    this.most = Math.max(this.most, behind.length);
    if (number !== shown && behind.length < this.#under.length) this.beside += 1;
    setTimeout(() => this.#under.splice(this.#under.indexOf(number), 1), this.delay);
    return said;
  }

  async #read(name: string, number: number): Promise<number> {
    const said = this.#ask(name, number);
    await new Promise((resolve) => setTimeout(resolve, this.delay));
    if (this.refused.has(said)) throw new Error('it can’t be read');
    return this.#pull(number).changedAt;
  }

  readonly #there: There = (asked, number) => {
    const [name = ''] = asked.split(' ');
    const index = { GET: 0, PullRequestCheck: 1, PullRequest: 2 }[name];
    if (index === undefined || number === undefined) return undefined;
    const said = this.#ask(name, number);
    const like = at(this.#recorded, index);
    if (this.refused.has(said)) return answer(like, 500, [], '{"message":"Server Error"}');
    const { head, changedAt } = this.#pull(number);
    const date = new Date(wall(changedAt)).toISOString();
    const found = withBody(like, (body) => {
      if (name === 'GET') {
        Object.assign(object(body), { number, updated_at: date, node_id: `PR_${number}` });
        object(body, 'head')['sha'] = head;
        return;
      }
      const pull = object(body, 'data', 'repository', 'pullRequest');
      Object.assign(pull, { number, updatedAt: date, headRefOid: head, id: `PR_${number}` });
    });
    const limit = this.left === undefined ? [] : rateLimit('graphql', this.left, 100);
    for (const [header, value] of limit) found.response.headers[header] = value;
    return found;
  };
}

test('a push to a pull request in a tab behind has it read again, so it’s up to date once shown', async () => {
  const tabs = await Tabs.open([1, 2]);
  tabs.change(1, 'two of 1');
  await tabs.t.runUntil(45);
  // The look every 30 seconds finds it, and 5 seconds later each of GitHub's servers has it.
  expect(tabs.asked(1)).toEqual([
    [30, look(1)],
    ...[...check(1), 'PullRequest #1', 'Head #1', 'Date #1'].map((what): Logged => [35, what]),
  ]);
  expect(tabs.t.poller.pullRequest(pr(1))?.details.headRefOid).toBe('two of 1');
  // Once shown, nothing it holds is out of date.
  void tabs.t.poller.setOpen(pr(1));
  await tabs.t.run();
  expect(tabs.asked(1)).toEqual(check(1).map((what) => [45, what]));
});

test('only what changed is read again', async () => {
  const tabs = await Tabs.open([1, 2]);
  tabs.change(1);
  await tabs.t.runUntil(300);
  const read = tabs.asked(1).filter(([, what]) => what !== look(1));
  expect(read).toEqual([
    [35, 'PullRequestCheck #1'],
    [35, 'Date #1'],
  ]);
});

test('tabs behind are read one request at a time, whatever is asked for the tab on screen', async () => {
  const tabs = await Tabs.open([1, 2, 3]);
  tabs.delay = 900;
  tabs.change(1, 'two of 1');
  tabs.change(2, 'two of 2');
  await tabs.t.runUntil(29);
  tabs.most = 0;
  tabs.asked();
  await tabs.t.runUntil(60);
  expect(tabs.most).toBe(1);
  const asked = tabs.asked();
  const of = (number: number) =>
    asked.filter(([, what]) => what.endsWith(`#${number}`)).map(([, what]) => what);
  for (const number of [1, 2]) {
    expect(of(number)).toEqual([
      look(number),
      ...check(number),
      ...[`PullRequest`, 'Head', 'Date'].map((what) => `${what} #${number}`),
    ]);
  }
  // The one on screen is polled as often as ever.
  const polled = asked.filter(([, what]) => what === 'PullRequestCheck #3').map(([when]) => when);
  expect(polled).toHaveLength(3);
});

test('a tab behind isn’t read while less than half of the hour’s points are left', async () => {
  const tabs = await Tabs.open([1, 2]);
  tabs.left = 2499;
  tabs.change(1, 'two of 1');
  await tabs.t.runUntil(99);
  expect(tabs.asked(1)).toEqual([30, 60, 90].map((when) => [when, look(1)]));
  // They're all back at 100 seconds.
  tabs.left = undefined;
  await tabs.t.runUntil(119);
  expect(tabs.asked(1).map(([, what]) => what)).toEqual([
    ...check(1),
    'PullRequest #1',
    'Head #1',
    'Date #1',
  ]);
});

test('a tab behind is read for three minutes after Lo left the front, then once it’s back', async () => {
  const tabs = await Tabs.open([1, 2]);
  tabs.t.poller.setPresence('shown');
  tabs.change(1);
  await tabs.t.runUntil(170);
  expect(tabs.asked(1)).toContainEqual([35, 'Date #1']);
  tabs.change(1);
  await tabs.t.runUntil(600);
  expect(tabs.asked(1).filter(([, what]) => what !== look(1))).toEqual([]);
  tabs.delay = 100;
  tabs.beside = 0;
  tabs.t.poller.setPresence('front');
  await tabs.t.runUntil(603);
  expect(tabs.beside).toBe(0);
  const asked = tabs.asked().map(([, what]) => what);
  // After the one on screen, which is read again as Lo comes back.
  expect(asked.slice(0, 3)).toEqual([...check(2), 'PullRequest #2']);
  expect(asked.filter((what) => what.endsWith('#1'))).toEqual([...check(1), 'Date #1']);
});

test.each(['Head #1', 'PullRequestCheck #1'])(
  '%s failing in a tab behind isn’t asked again until something else changes',
  async (what) => {
    const tabs = await Tabs.open([1, 2]);
    tabs.refused.add(what);
    tabs.change(1, 'two of 1');
    await tabs.t.runUntil(300);
    expect(tabs.asked(1).filter(([, asked]) => asked === what)).toEqual([[35, what]]);
    tabs.refused.clear();
    tabs.change(1);
    await tabs.t.runUntil(340);
    expect(tabs.asked(1).map(([, asked]) => asked)).toEqual(
      expect.arrayContaining(['PullRequestCheck #1', 'Head #1', 'Date #1']),
    );
  },
);

test('a pull request whose tab hasn’t been on screen isn’t read again as it changes', async () => {
  const tabs = await Tabs.open([2]);
  void tabs.t.poller.watch(pr(1));
  await tabs.t.runUntil(1);
  tabs.change(1, 'two of 1');
  await tabs.t.runUntil(100);
  expect(new Set(tabs.asked(1).map(([, what]) => what))).toEqual(new Set([look(1)]));
});

test('a read nothing needs any more isn’t made in a tab behind', async () => {
  const tabs = await Tabs.open([1, 2]);
  tabs.delay = 500;
  tabs.change(1, 'two of 1');
  // Its details are being read, and its reads come next.
  await tabs.t.runUntil(36.7);
  expect(tabs.asked(1).at(-1)).toEqual([36, 'PullRequest #1']);
  tabs.t.poller.forgetRead(pr(1), HEAD);
  await tabs.t.runUntil(100);
  const asked = tabs.asked(1).map(([, what]) => what);
  expect(asked).toContain('Date #1');
  expect(asked).not.toContain('Head #1');
});

test('a tab left before its poll says what changed is read behind', async () => {
  const tabs = await Tabs.open([1, 2]);
  tabs.delay = 500;
  tabs.change(1, 'two of 1');
  await tabs.t.runUntil(5);
  tabs.asked();
  void tabs.t.poller.setOpen(pr(1));
  await tabs.t.run();
  void tabs.t.poller.setOpen(pr(2));
  await tabs.t.runUntil(29);
  expect(tabs.asked(1).map(([, what]) => what)).toEqual([
    ...check(1),
    'PullRequest #1',
    'Head #1',
    'Date #1',
  ]);
});
