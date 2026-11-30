/**
 * What layers sat on once they merged or closed, from what GitHub keeps of them, and the whole tree
 * of a stack among the open layers the forest has. Each pull request merges a minute after the one
 * below it, as a chain merged from the bottom does.
 */

import type { RecordedPull } from '@lo/github';
import { expect, test } from 'vitest';

import { holds, recordedLinks, updatesAlong, wholeStack, type KeptLayer } from '../src/landed.ts';
import { findStacks, type Stacks } from '../src/stacks.ts';
import { NO_TRUNKS, type Trunks } from '../src/trunks.ts';
import { pr } from './support.ts';

const MINUTE = 60_000;
/** Far enough apart that nothing was open at once. */
const YEAR = 365 * 24 * 60 * MINUTE;
const MAIN: Trunks = { ...NO_TRUNKS, defaultBranch: 'main' };

/** Pull request `number` from `head` into `base`, made at its number's minute, and open since. */
function pull(number: number, base: string, head: string, more: Partial<RecordedPull> = {}) {
  const made: RecordedPull = {
    number,
    id: `PR_${number}`,
    state: 'open',
    title: `#${number}`,
    author: 'rozed-bot',
    authorType: 'User',
    createdAt: number * MINUTE,
    endedAt: null,
    base,
    baseOid: `${base}-tip`,
    baseRule: null,
    head,
    headOid: `${head}-head`,
    headInBaseRepo: true,
    headInBase: false,
    commits: [`${head}-head`],
    moves: [],
    headDeletedAt: null,
    nativeStack: null,
    ...more,
  };
  return made;
}

/** Its place in GitHub stack 9. */
function entry(position: number): Partial<RecordedPull> {
  return { nativeStack: { stack: 9, position } };
}

/** `made`, merged at `at` minutes. */
function merged(made: RecordedPull, at: number, more: Partial<RecordedPull> = {}): RecordedPull {
  return { ...made, state: 'merged', endedAt: at * MINUTE, ...more };
}

/** `made`, moved from `branch` to the branch it's on, at `at` minutes: by GitHub, or by hand. */
function moved(made: RecordedPull, branch: string, at: number, automatic = true): RecordedPull {
  return { ...made, moves: [...made.moves, { branch, at: at * MINUTE, automatic }] };
}

/** What each of `pulls` sits on: "3←2". */
function links(pulls: readonly RecordedPull[], trunks = MAIN): string[] {
  return [...recordedLinks(pulls, trunks)]
    .map(([above, below]) => `${above}←${below}`)
    .toSorted((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10));
}

test('a GitHub stack keeps its order, open, merged and closed', () => {
  const pulls = [
    merged(pull(1, 'main', 'a', entry(1)), 10),
    { ...pull(2, 'a', 'b', entry(2)), state: 'closed' as const, endedAt: 11 * MINUTE },
    pull(3, 'main', 'c', entry(3)),
    // In another stack.
    merged(pull(4, 'main', 'd', { nativeStack: { stack: 12, position: 1 } }), 10),
  ];
  expect(links(pulls)).toEqual(['2←1', '3←2']);
});

test('a layer GitHub moved sat on the one whose branch was deleted as it merged', () => {
  // Each merged from the bottom up, GitHub moving the next one to `main`.
  const a = merged(pull(1, 'main', 'a'), 10);
  const b = merged(moved(pull(2, 'main', 'b'), 'a', 10), 11);
  const c = merged(moved(moved(pull(3, 'main', 'c'), 'b', 11), 'a', 10), 12);
  expect(
    links([a, b, { ...c, moves: [{ branch: 'b', at: 11 * MINUTE, automatic: true }] }]),
  ).toEqual(['2←1', '3←2']);
  // Moved twice, as when #2 was squashed into `a` first, it sat on the first.
  const twice = {
    ...c,
    moves: [
      { branch: 'b', at: 8 * MINUTE, automatic: true },
      { branch: 'a', at: 10 * MINUTE, automatic: true },
    ],
  };
  expect(links([a, merged(pull(2, 'a', 'b'), 8), twice])).toEqual(['2←1', '3←2']);
});

test('a layer on a branch still there sits on the pull request from it', () => {
  const a = merged(pull(1, 'main', 'a'), 10);
  // Open, merged and closed ones, the branch never deleted.
  expect(links([a, pull(2, 'a', 'b')])).toEqual(['2←1']);
  expect(links([a, merged(pull(2, 'a', 'b'), 9)])).toEqual(['2←1']);
  expect(
    links([{ ...pull(1, 'main', 'a'), state: 'closed', endedAt: 5 * MINUTE }, pull(2, 'a', 'b')]),
  ).toEqual(['2←1']);
  // Not one from a fork's branch of that name.
  expect(links([{ ...a, headInBaseRepo: false }, pull(2, 'a', 'b')])).toEqual([]);
});

test('a branch name used again links only pull requests open at the same time', () => {
  const old = merged(pull(1, 'main', 'a'), 10);
  const again = { ...pull(2, 'main', 'a'), createdAt: YEAR };
  const on = { ...pull(3, 'a', 'b'), createdAt: YEAR + MINUTE };
  expect(links([old, again, on])).toEqual(['3←2']);
  expect(links([old, on])).toEqual([]);
});

test('a layer moved by hand counts where it was only once that one was over', () => {
  const b = moved(pull(2, 'main', 'b'), 'a', 5, false);
  // Opened on the wrong branch, and moved while #1 was open.
  expect(links([merged(pull(1, 'main', 'a'), 10), b])).toEqual([]);
  // Moved once #1 merged.
  expect(links([merged(pull(1, 'main', 'a'), 4), b])).toEqual(['2←1']);
  // Moved since, onto another.
  expect(
    links([merged(pull(1, 'main', 'a'), 10), { ...b, base: 'x' }, pull(3, 'main', 'x')]),
  ).toEqual(['2←3']);
});

test('a layer moved as a branch was deleted unmerged counts another it was on', () => {
  const closed = { ...pull(1, 'main', 'a'), state: 'closed' as const, endedAt: 5 * MINUTE };
  expect(links([closed, moved(pull(2, 'main', 'b'), 'a', 5)])).toEqual([]);
});

test('nothing sits on a pull request from a trunk', () => {
  // A release, and a pull request into the branch it's from.
  const release = merged(pull(1, 'main', 'develop'), 10);
  const into = merged(pull(2, 'develop', 'b'), 9);
  expect(links([release, into])).toEqual(['2←1']);
  expect(links([release, { ...into, baseRule: 'develop' }])).toEqual([]);
  expect(links([release, into], { ...MAIN, protected: ['dev*'] })).toEqual([]);
  // A back-merge, from the default branch.
  expect(links([merged(pull(1, 'develop', 'main'), 10), merged(pull(2, 'main', 'b'), 9)])).toEqual(
    [],
  );
});

test('a layer with the last commit of a merged one sits on it, on the same root', () => {
  const a = merged(pull(1, 'main', 'a'), 10);
  const b = pull(2, 'main', 'b', { commits: ['a-1', 'a-head', 'b-head'] });
  expect(links([a, b])).toEqual(['2←1']);
  expect(links([a, merged(b, 12)])).toEqual(['2←1']);
  // One rebased since no longer holds it.
  expect(links([a, { ...b, commits: ['b-head'] }])).toEqual([]);
  // A backport, into another branch, holds history.
  expect(links([a, { ...b, base: 'release' }])).toEqual([]);
  // A merge commit puts its head in the branch, where one made later finds it.
  expect(links([merged(a, 10, { headInBase: true }), b])).toEqual(['2←1']);
  expect(links([merged(a, 1, { headInBase: true }), { ...b, createdAt: 20 * MINUTE }])).toEqual([]);
  // Two at one commit aren't on each other.
  expect(links([a, { ...b, headOid: 'a-head', commits: ['a-head'] }])).toEqual([]);
});

test('pull requests on each other never sit on themselves', () => {
  expect(links([pull(1, 'b', 'a'), pull(2, 'a', 'b')])).toHaveLength(1);
});

/** `stack`'s layers in order, each with what it sits on: "2←1". */
function drawn(
  number: number,
  pulls: readonly RecordedPull[],
  forest?: Stacks,
  kept: readonly KeptLayer[] = [],
): string[] {
  const { layers, root } = wholeStack(number, {
    forest,
    createdAt: () => undefined,
    pulls,
    links: recordedLinks(pulls, MAIN),
    kept,
  });
  return [
    root ?? '',
    ...layers.map((layer) =>
      layer.parent === undefined ? `${layer.number}` : `${layer.number}←${layer.parent}`,
    ),
  ];
}

test('a stack whose every layer landed is whole without the forest', () => {
  const pulls = [
    merged(pull(1, 'main', 'a'), 10),
    merged(moved(pull(2, 'main', 'b'), 'a', 10), 11),
    merged(moved(pull(4, 'main', 'd'), 'a', 10), 12),
    merged(moved(pull(3, 'main', 'c'), 'b', 11), 12),
    // Alone.
    merged(pull(5, 'main', 'e'), 12),
  ];
  for (const number of [1, 2, 3, 4]) {
    expect(drawn(number, pulls)).toEqual(['main', '1', '2←1', '3←2', '4←1']);
  }
  expect(drawn(5, pulls)).toEqual(['main', '5']);
});

test('layers that landed keep their place among the open ones', () => {
  // #1 merged, and GitHub moved #2 to `main`; #3 is on #2.
  const forest = findStacks([pr(2, 'main', 'b'), pr(3, 'b', 'c')], ['main']);
  const a = merged(pull(1, 'main', 'a'), 10);
  const b = moved(pull(2, 'main', 'b'), 'a', 10);
  expect(drawn(3, [a, b], forest)).toEqual(['main', '1', '2←1', '3←2']);
  expect(drawn(1, [a, b], forest)).toEqual(['main', '1', '2←1', '3←2']);
  // Without a record, only the open ones are known.
  expect(drawn(3, [], forest)).toEqual(['main', '2', '3←2']);
});

test('a layer that landed between two open ones stays between them', () => {
  const forest = findStacks(
    [pr(1, 'main', 'a').native(9, 1), pr(3, 'b', 'c').native(9, 3)],
    ['main'],
  );
  const pulls = [
    pull(1, 'main', 'a', entry(1)),
    { ...pull(2, 'a', 'b', entry(2)), state: 'closed' as const, endedAt: MINUTE },
    pull(3, 'b', 'c', entry(3)),
  ];
  expect(drawn(3, pulls, forest)).toEqual(['main', '1', '2←1', '3←2']);
  // Moved off it since, onto #1 by its base branch, as the forest says: the record's older.
  const onto = findStacks([pr(1, 'main', 'a'), pr(3, 'a', 'c')], ['main']);
  const apart = [pulls[0], merged(pull(2, 'main', 'b'), 10), moved(pull(3, 'a', 'c'), 'b', 10)];
  expect(
    drawn(
      3,
      apart.filter((each) => each !== undefined),
      onto,
    ),
  ).toEqual(['main', '1', '3←1']);
});

test('a layer the forest says needs a rebase sits on the merged one it carries', () => {
  const forest = findStacks(
    [pr(1, 'main', 'a').merged(false), pr(2, 'main', 'b').withCommits(['a.1', 'b.1'])],
    ['main'],
  );
  const a = merged(pull(1, 'main', 'a'), 10);
  expect(drawn(2, [a], forest)).toEqual(['main', '1', '2←1']);
});

test('a layer shown before keeps its place until a read says otherwise', () => {
  // #1 left the open pull requests, and no read has it yet.
  const forest = findStacks([pr(2, 'a', 'b')], ['main']);
  const kept = [
    { number: 1, parent: undefined, createdAt: MINUTE },
    { number: 2, parent: 1, createdAt: 2 * MINUTE },
  ];
  expect(drawn(2, [], forest, kept)).toEqual(['', '1', '2←1']);
  expect(drawn(2, [], forest)).toEqual(['a', '2']);
});

test('one diff can show a layer that holds one of the commits of the one below', () => {
  const a = merged(pull(1, 'main', 'a', { commits: ['a-1', 'a-head'] }), 10);
  // By base branch, starting at its head; by commits; and neither, rebased since.
  expect(holds(pull(2, 'a', 'b', { baseOid: 'a-head' }), a)).toBe(true);
  expect(holds(pull(2, 'main', 'b', { commits: ['a-1', 'b-head'] }), a)).toBe(true);
  expect(holds(pull(2, 'main', 'b'), a)).toBe(false);
  // GitHub listed only the newest of its commits.
  const many = Array.from({ length: 20 }, (_, index) => `b-${index}`);
  expect(holds(pull(2, 'main', 'b', { commits: many }), a)).toBe(true);
});

test('one over a layer whose head is in its base branch holds it, unless it was rebased since', () => {
  const a = merged(pull(1, 'main', 'a', { headInBase: true }), 10);
  // What its commits sit on isn't known.
  expect(holds(pull(2, 'main', 'b'), a)).toBe(true);
  expect(holds(pull(2, 'main', 'b', { roots: ['a-head'] }), a)).toBe(true);
  expect(holds(pull(2, 'main', 'b', { roots: ['main-later'] }), a)).toBe(false);
});

/** Which of `layers`, bottom first, were brought up to date. */
function updates(...layers: RecordedPull[]): boolean[] {
  return layers.map(updatesAlong());
}

test('a layer brought up to date from its base branch has what no layer below it does', () => {
  const a = merged(pull(1, 'main', 'a', { roots: ['main-tip'] }), 10);
  const b = pull(2, 'main', 'b', { commits: ['a-head', 'b-head'], roots: ['main-tip'] });
  expect(updates(a, b)).toEqual([false, false]);
  expect(updates(a, { ...b, roots: ['main-tip', 'main-later'] })).toEqual([false, true]);
  // The layer below was too, before it merged.
  const later = { ...a, roots: ['main-tip', 'main-later'] };
  expect(updates(later, { ...b, roots: ['main-tip', 'main-later'] })).toEqual([false, false]);
  // One on two layers, the upper of which lists only its own commits.
  const c = pull(3, 'b', 'c', { roots: ['main-tip'], commits: ['a-head', 'b-head', 'c-head'] });
  expect(updates(a, pull(2, 'a', 'b', { roots: ['a-head'] }), c)).toEqual([false, false, false]);
  // It isn't known of a layer whose commits weren't all read.
  expect(updates(pull(1, 'main', 'a'), { ...b, roots: ['main-later'] })).toEqual([false, false]);
  expect(updates(a, pull(2, 'main', 'b'))).toEqual([false, false]);
});
