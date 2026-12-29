// What finding a repository's stacks takes of the poller, and what the poller makes of what it
// finds: `@lo/stacks` has the search, which a made-up one stands in for here.

import { cassette } from '@lo/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import {
  at,
  detailsTitled,
  forPull,
  living,
  PLAYGROUND,
  Polling,
  pr,
  readSeeds,
  recorded,
  useFakeClock,
  wall,
} from './support/polling.ts';
import { GithubError } from '../src/errors.ts';
import type { Neighbours } from '../src/neighbours.ts';
import { PullRef } from '../src/refs.ts';
import { noTrunkRules } from '../src/trunk-rules.ts';

beforeEach(useFakeClock);

afterEach(() => {
  vi.useRealTimers();
});

/** The seconds at which `t` asked for the pull requests around its tabs', since last asked. */
function reads(t: Polling): number[] {
  return t.requests().flatMap(([secs, what]) => (what === 'StackNeighbours' ? [secs] : []));
}

/** The lists `t` told of since last asked. */
function listsTold(t: Polling): string[] {
  return t.events().filter((event) => event.startsWith('open PRs'));
}

test('a stack that couldn’t be read is read again soon, and each time later', async () => {
  const down = cassette('poll_playground').interactions[5]?.interaction;
  if (!down) throw new Error('the recording has the open pull requests');
  const failed = { ...down, response: { status: 502, headers: {}, body: '<html>' } };
  const t = await Polling.start('stack_retried', recorded(), {
    there: (what) => (what === 'StackNeighbours' && Date.now() < wall(150) ? failed : undefined),
  });
  void t.poller.setOpen(pr(1));
  // Twenty seconds on, as the open pull request itself is, not the two minutes a list waits.
  await t.runUntil(400);
  expect(reads(t)).toEqual([0, 20, 60, 140, 260, 380]);
});

test('one too old to go by is read again soon after a read that failed, though GitHub gives it as it was', async () => {
  const down = cassette('poll_playground').interactions[5]?.interaction;
  if (!down) throw new Error('the recording has the open pull requests');
  const failed = { ...down, response: { status: 502, headers: {}, body: '<html>' } };
  const t = await Polling.start('stack_old', recorded(), {
    there(what) {
      const trouble = Date.now() >= wall(3600) && Date.now() < wall(3650);
      return what === 'StackNeighbours' && trouble ? failed : undefined;
    },
  });
  void t.poller.setOpen(pr(1));
  await t.runUntil(1);
  void t.poller.setOpen(undefined);
  await t.runUntil(3599);
  reads(t);
  // Back an hour later, with nothing asking for it.
  await t.runUntil(3600);
  void t.poller.setOpen(pr(1));
  await t.runUntil(3700);
  expect(reads(t)).toEqual([3600, 3620, 3660]);
  expect(t.poller.openPullRequests(PLAYGROUND)?.fetchedAt).toBe(wall(3660));
});

/**
 * #1 open, which a push moves, and where a stack holds it at: as Lo has heard of it, or as GitHub's
 * servers still give it.
 */
async function pushed(name: string) {
  const pull = { head: 'one', title: 'Title' };
  const github: { behind: string | undefined } = { behind: undefined };
  const t = await Polling.start(name, recorded(), {
    there: living(recorded(), pull),
    readNeighbours: async (client, repo, ask) => {
      const read = await readSeeds(client, repo, ask);
      const pullRequests = read.list.pullRequests.map((listed) => ({
        ...listed,
        headRefOid: github.behind ?? listed.headRefOid,
      }));
      return { ...read, list: { ...read.list, pullRequests } };
    },
  });
  void t.poller.setOpen(pr(1));
  const head = () => t.poller.openPullRequests(PLAYGROUND)?.value.pullRequests[0]?.headRefOid;
  return { t, pull, github, head };
}

test('a push has the stack read again at once, and soon again while GitHub gives it as it was', async () => {
  const { t, pull, github, head } = await pushed('stack_pushed');
  await t.runUntil(15);
  expect([reads(t), head()]).toEqual([[0], 'one']);
  github.behind = 'one';
  pull.head = 'two';
  // Lo hears of it at 20 s, then waits two seconds, and four.
  await t.runUntil(25);
  expect([reads(t), head()]).toEqual([[20, 22], 'one']);
  github.behind = undefined;
  await t.runUntil(140);
  expect([reads(t), head()]).toEqual([[26], 'two']);
});

test('one GitHub gave as it was before a push to another tab is read again as that tab is shown', async () => {
  const { t, pull, github, head } = await pushed('stack_pushed_elsewhere');
  await t.runUntil(15);
  void t.poller.setOpen(undefined);
  github.behind = 'one';
  pull.head = 'two';
  // Lo hears of it at 120 s, and reads its stack, which nobody waits on.
  await t.runUntil(130);
  reads(t);
  expect(head()).toBe('one');
  void t.poller.setOpen(pr(1));
  await t.runUntil(131);
  expect([reads(t), head()]).toEqual([[130], 'one']);
  // Still behind, it waits two seconds, as after any push.
  github.behind = undefined;
  await t.runUntil(240);
  expect([reads(t), head()]).toEqual([[132], 'two']);
});

test('a push has the stack read again in a tab nobody has looked at for ten minutes, once', async () => {
  const { t, pull, head } = await pushed('stack_pushed_later');
  await t.runUntil(1);
  void t.poller.setOpen(undefined);
  await t.runUntil(750);
  expect(reads(t).at(-1)).toBe(600);
  pull.head = 'two';
  await t.runUntil(1500);
  expect([reads(t), head()]).toEqual([[840], 'two']);
});

test('a list read again unchanged stays the same one, and isn’t told of again', async () => {
  const t = await Polling.start('stack_unchanged', recorded());
  void t.poller.setOpen(pr(1));
  await t.run();
  expect(listsTold(t)).toHaveLength(1);
  const list = t.poller.openPullRequests(PLAYGROUND);
  await t.runUntil(121);
  const again = t.poller.openPullRequests(PLAYGROUND);
  expect(again?.value).toBe(list?.value);
  expect(again?.fetchedAt).toBe(wall(120));
  expect(listsTold(t)).toEqual([]);
});

test('what’s found so far shows before the rest is, and only the whole is kept', async () => {
  const rest = Promise.withResolvers<void>();
  const t = await Polling.start('stack_so_far', recorded(), {
    readNeighbours: async (client, repo, ask) => {
      const read = await readSeeds(client, repo, ask);
      ask.part?.({ ...read.list, partial: true }, read.rules ?? noTrunkRules());
      await rest.promise;
      return read;
    },
  });
  void t.poller.setOpen(pr(1));
  await t.run();
  const listed = () => t.poller.openPullRequests(PLAYGROUND)?.value;
  expect(listsTold(t)).toHaveLength(1);
  expect(listed()?.partial).toBe(true);
  expect(t.poller.trunkRules(PLAYGROUND)).toBeDefined();
  const kept = () => [...t.cache.entries.keys()].filter((key) => key.endsWith('StackNeighbours'));
  expect(kept()).toEqual([]);
  rest.resolve();
  await t.run();
  expect(listsTold(t)).toHaveLength(1);
  expect(listed()?.partial).toBe(false);
  expect(kept()).toHaveLength(1);
});

test('a repository’s rules are read again when they’re due after a restart, whatever was checked since', async () => {
  const due: number[] = [];
  const t = await Polling.start('rules_due', recorded(), {
    readNeighbours: async (client, repo, ask) => {
      if (ask.readRules) due.push(t.now() / 60);
      // A branch more is checked each time, as that of a layer opened since.
      return { ...(await readSeeds(client, repo, ask)), rules: ask.rules ?? noTrunkRules() };
    },
  });
  void t.poller.setOpen(pr(1));
  await t.runUntil(29 * 60);
  expect(due).toEqual([0]);
  await t.restart();
  void t.poller.setOpen(pr(1));
  await t.runUntil(40 * 60);
  expect(due).toHaveLength(2);
  expect(due.at(-1)).toBeLessThan(33);
});

test('the stack on screen is found ahead of what nobody waits on, up to who holds its commits', async () => {
  const held = Promise.withResolvers<() => void>();
  const t = await Polling.start('stack_priority', recorded(), {
    readNeighbours: async (client, repo, ask) => {
      const read = await readSeeds(client, repo, ask);
      const rules = read.rules ?? noTrunkRules();
      // Something nobody waits on is under way from now on, and nothing else like it goes meanwhile.
      held.resolve(await t.poller.gate('background')(false));
      const list = { ...read.list, partial: true };
      ask.part?.({ ...list, commits: { reading: [1], unread: [] } }, rules);
      await readSeeds(client, repo, { ...ask, readRules: false });
      ask.part?.(list, rules);
      return readSeeds(client, repo, { ...ask, readRules: false });
    },
  });
  void t.poller.setOpen(pr(1));
  await t.runUntil(5);
  expect(reads(t)).toEqual([0, 0]);
  const release = await held.promise;
  release();
  await t.runUntil(6);
  expect(reads(t)).toHaveLength(1);
});

test('a stack someone’s merge waits on is found ahead of the rest of the screen, and no more often', async () => {
  let searches = 0;
  const t = await Polling.start('stack_waited_on', recorded(), {
    readNeighbours: (client, repo, ask) => {
      searches += 1;
      return readSeeds(client, repo, ask);
    },
  });
  // The rest of the screen has every place but those kept for what someone waits on.
  const rest = t.poller.gate('next');
  const releases = await Promise.all([rest(false), rest(false), rest(false), rest(false)]);
  void t.poller.setOpen(pr(1));
  await t.runUntil(5);
  expect(searches).toBe(0);
  const over = t.poller.waitOn(pr(1));
  const overToo = t.poller.waitOn(pr(1));
  await t.runUntil(6);
  expect(searches).toBe(1);
  // Known, it goes no sooner for a wait.
  await t.runUntil(20);
  expect(searches).toBe(1);
  // It's waited on until the last who does is done.
  over();
  over();
  expect(t.poller.waitedOn(pr(1))).toBe(true);
  overToo();
  expect(t.poller.waitedOn(pr(1))).toBe(false);
  for (const release of releases) release();
});

test('after a push, a stack someone’s merge waits on is found ahead of the rest again', async () => {
  const pull = { head: 'one', title: 'Title' };
  const t = await Polling.start('stack_waited_on_pushed', recorded(), {
    there: living(recorded(), pull),
  });
  void t.poller.setOpen(pr(1));
  await t.runUntil(15);
  expect(reads(t)).toEqual([0]);
  const rest = t.poller.gate('next');
  const releases = await Promise.all([rest(false), rest(false), rest(false), rest(false)]);
  const over = t.poller.waitOn(pr(1));
  pull.head = 'two';
  // Lo hears of it at 20 s: what the list has is of the head before.
  await t.runUntil(25);
  expect(reads(t)).toEqual([20]);
  over();
  for (const release of releases) release();
});

/** What a search says it found around the pull requests numbered `around`, without asking GitHub. */
function found(around: number[], short: number[] = []): Neighbours {
  const none = { pullRequests: [], leftOut: [], merged: [], lookups: [] };
  const list = {
    ...none,
    around,
    partial: false,
    truncated: false,
    commits: { reading: [], unread: [] },
    defaultBranch: 'main',
    mergedTruncated: false,
  };
  return { list, rules: noTrunkRules(), kept: undefined, short };
}

test('finding stacks takes so much of an hour’s points at most, a repository’s and an account’s', async () => {
  const one = cassette('poll_playground').interactions.find(({ interaction }) =>
    interaction.request.url.endsWith('/pulls/1'),
  )?.interaction;
  /** How many points each read of a repository could take, by its name. */
  const rooms = new Map<string, number[]>();
  const t = await Polling.start('stack_points', recorded(), {
    // Every repository's #1 is the playground's.
    there: (what) => (/^GET \/repos\/.*\/pulls\/1( |$)/.test(what) ? one : undefined),
    readNeighbours: (_client, repo, ask) => {
      rooms.set(repo.name, [...(rooms.get(repo.name) ?? []), ask.room()]);
      // It's about to take all there is, and takes two hundred of it.
      const most = Math.max(0, ask.room());
      ask.pay(most)(Math.min(200, most));
      return Promise.resolve(found([1]));
    },
  });
  void t.poller.setOpen(pr(1));
  await t.runUntil(3599);
  const playground = rooms.get('playground') ?? [];
  expect(playground.slice(0, 5)).toEqual([500, 300, 100, 0, 0]);
  expect(Math.max(...playground.slice(3))).toBe(0);
  // What the first took was an hour ago.
  await t.runUntil(3601);
  expect(playground.length).toBeLessThan(rooms.get('playground')?.length ?? 0);
  expect(rooms.get('playground')?.at(-1)).toBe(200);

  // Two more repositories share what's left for the account.
  const others = ['one', 'two'].map((name) => new PullRef('rozed-dev', name, 1));
  for (const other of others) void t.poller.watch(other);
  await t.runUntil(3840);
  expect(rooms.get('one')?.[0]).toBe(500);
  // The playground took five hundred of the account's thousand, and the first of these two hundred.
  expect(rooms.get('two')?.[0]).toBe(300);
  // Closed and opened again, a repository has no more than it had.
  const [first] = others;
  if (!first) throw new Error('there are two');
  const before = rooms.get('one')?.at(-1) ?? 0;
  t.poller.unwatch(first);
  void t.poller.watch(first);
  await t.runUntil(3842);
  expect(rooms.get('one')?.at(-1)).toBeLessThanOrEqual(before);
});

test('a read of the stacks that fails has taken its points', async () => {
  const rooms: number[] = [];
  const t = await Polling.start('stack_points_failed', recorded(), {
    readNeighbours: (_client, _repo, ask) => {
      rooms.push(ask.room());
      ask.pay(100);
      return Promise.reject(new GithubError({ kind: 'network', failure: 'lost', message: 'lost' }));
    },
  });
  void t.poller.setOpen(pr(1));
  await t.runUntil(100);
  expect(rooms).toEqual([500, 400, 300]);
});

test('one there were no points to read whole is read as it’s opened, and not before', async () => {
  const r = recorded();
  const second = [forPull(at(r, 1), 2), forPull(detailsTitled(r, 'layer B'), 2)];
  const t = await Polling.start('stack_short', [...r, ...second], {
    readNeighbours: async (client, repo, ask) => {
      await readSeeds(client, repo, ask);
      const numbers = ask.seeds.map(({ number }) => number);
      return found(
        numbers,
        numbers.filter((number) => number !== ask.front),
      );
    },
  });
  void t.poller.watch(pr(2));
  void t.poller.setOpen(pr(1));
  await t.runUntil(60);
  // Both are read as they come, and not again while nobody looks at #2.
  const before = reads(t);
  expect(Math.max(...before)).toBeLessThan(5);
  void t.poller.setOpen(pr(2));
  await t.runUntil(110);
  expect(reads(t)).toEqual([60]);
});
