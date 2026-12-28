// What finding a repository's stacks takes of the poller, and what the poller makes of what it
// finds: `@lo/stacks` has the search, which a made-up one stands in for here.

import { cassette } from '@lo/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import {
  PLAYGROUND,
  Polling,
  pr,
  readSeeds,
  recorded,
  useFakeClock,
  wall,
} from './support/polling.ts';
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
      const found = await readSeeds(client, repo, ask);
      ask.part?.({ ...found.list, partial: true }, found.rules ?? noTrunkRules());
      await rest.promise;
      return found;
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

test('the stack on screen is found ahead of what nobody waits on, up to who holds its commits', async () => {
  const held = Promise.withResolvers<() => void>();
  const t = await Polling.start('stack_priority', recorded(), {
    readNeighbours: async (client, repo, ask) => {
      const found = await readSeeds(client, repo, ask);
      const rules = found.rules ?? noTrunkRules();
      // Something nobody waits on is under way from now on, and nothing else like it goes meanwhile.
      held.resolve(await t.poller.gate('background')(false));
      const list = { ...found.list, partial: true };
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

test('finding a repository’s stacks takes a tenth of an hour’s points at most', async () => {
  const rooms: number[] = [];
  const t = await Polling.start('stack_points', recorded(), {
    readNeighbours: (client, repo, ask) => {
      rooms.push(ask.room);
      ask.spend(Math.max(0, Math.min(200, ask.room)));
      return readSeeds(client, repo, { ...ask, spend: () => {} });
    },
  });
  void t.poller.setOpen(pr(1));
  await t.runUntil(3599);
  expect(rooms.slice(0, 5)).toEqual([500, 300, 100, 0, 0]);
  expect(Math.max(...rooms.slice(3))).toBe(0);
  // What the first took was an hour ago.
  await t.runUntil(3601);
  expect(rooms.at(-1)).toBe(200);
});
