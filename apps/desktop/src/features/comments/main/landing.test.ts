import { parseOid, type Oid } from '@lo/git';
import { parsePatch } from '@lo/github';
import { describe, expect, test } from 'vitest';

import type { Side } from '../../revisions/service.ts';
import type { LocalState } from '../../tab/contract.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import type { Numbering, OldSide, ThreadPlaceRow } from '../contract.ts';
import { Landing, lineAfter, sameOldSide } from './landing.ts';

const oid = (digit: string): Oid => parseOid(digit.repeat(40));
/** The head a comment is written at, and the one a push brings. */
const [WAS, NOW] = [oid('a'), oid('b')];
/** The base branch's commits, each on the one before it. */
const [ONE, TWO, THREE] = [oid('1'), oid('2'), oid('3')];

const on = (side: 'LEFT' | 'RIGHT', number = 5) => ({ side, number });
const place = (lines: ThreadPlaceRow['lines'], commit = WAS): ThreadPlaceRow => ({
  kind: 'thread',
  commit,
  path: 'src/a.ts',
  lines,
});
const LEFT = place({ start: null, end: on('LEFT') });
const RIGHT = place({ start: null, end: on('RIGHT') });
const ACROSS = place({ start: on('LEFT'), end: on('RIGHT', 6) });
const FILE = place(null);

function ready(
  head: Oid,
  mergeBase: Oid,
  base = mergeBase,
): Extract<LocalState, { kind: 'ready' }> {
  return { kind: 'ready', head, base, mergeBase, offline: false, folder: '/cache/e2e.git' };
}

/**
 * A pull request whose head is {@link WAS}, on {@link ONE}, and a push that rebases it, {@link NOW}
 * on {@link TWO}, with what `src/a.ts` holds at each commit, or nothing where there's no such file,
 * and git's patch between any two that differ.
 */
function pull(files: Partial<Record<Oid, string>>, patch = '') {
  const parents: Record<Oid, Oid> = { [TWO]: ONE, [THREE]: TWO, [WAS]: ONE, [NOW]: TWO };
  const line = (from: Oid): Oid[] => (parents[from] ? [from, ...line(parents[from])] : [from]);
  const has = new Set<Oid>([ONE, TWO, THREE, WAS, NOW]);
  const fetched: Oid[] = [];
  const view = {
    id: 't1',
    repository: { owner: 'rozed-dev', name: 'e2e' },
    number: 94,
    shown: WAS,
    latest: WAS,
    base: ONE,
    provisional: false,
    local: ready(WAS, ONE) as LocalState,
  };
  const comparing: { now?: { key: string; new: Side } } = {};
  const landing = new Landing({
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only these are read.
    view: (id) => (id === view.id ? (view as unknown as PullTabInfo) : undefined),
    clone: (id) =>
      id === 't1'
        ? Promise.resolve({
            fileVersion(rev, path) {
              const text = files[rev];
              return Promise.resolve(
                text === undefined
                  ? undefined
                  : { path: Buffer.from(path), oid: oid(text), mode: 'regular' as const },
              );
            },
            mergeBase: (a, b) => Promise.resolve(line(a).find((each) => line(b).includes(each))),
            hasCommit: (each) => Promise.resolve(has.has(each)),
            fetchCommit(each) {
              fetched.push(each);
              return Promise.reject(new Error('GitHub no longer has it.'));
            },
            download: () => Promise.resolve([]),
            patch: () => Promise.resolve({ hunks: Buffer.from(patch), binary: patch === 'binary' }),
          })
        : undefined,
    comparing: () => comparing.now,
  });
  landing.heard('t1');
  const said = (changed: Partial<typeof view>) => {
    Object.assign(view, changed);
    landing.heard('t1');
  };
  /** What a comment written on {@link WAS} now has its old side numbered in. */
  const written = () => landing.oldSide('t1', WAS)!;
  const same = (at: ThreadPlaceRow, old: OldSide | null, head: Oid, base: Oid) =>
    landing.same('t1', at, old, { head, base });
  return { landing, view, comparing, parents, has, fetched, said, written, same };
}

/** The push is out, and in the local copy; on screen too where it's `loaded`. */
const pushed = (loaded: boolean) => ({
  latest: NOW,
  base: TWO,
  ...(loaded ? { shown: NOW, local: ready(NOW, TWO) } : {}),
});

describe('a comment’s lines on a newer push', () => {
  test('a deleted file’s old lines go only where the base branch’s file is the same', async () => {
    // Deleted on both, but the base branch changed it: its line 5 is another line now.
    for (const [then, goes] of [
      ['4', true],
      ['5', false],
    ] as const) {
      const { said, written, same } = pull({ [ONE]: '4', [TWO]: then });
      const old = written();
      said(pushed(true));
      expect(await same(LEFT, old, NOW, TWO)).toBe(goes);
    }
  });

  test('each side it’s on has to be the same there, and only those', async () => {
    const base = pull({ [WAS]: '7', [NOW]: '7', [ONE]: '4', [TWO]: '5' });
    const old = base.written();
    base.said(pushed(true));
    expect(await base.same(RIGHT, null, NOW, TWO)).toBe(true);
    expect(await base.same(ACROSS, old, NOW, TWO)).toBe(false);
    const head = pull({ [WAS]: '7', [NOW]: '8', [ONE]: '4', [TWO]: '4' });
    head.said(pushed(true));
    expect(await head.same(LEFT, old, NOW, TWO)).toBe(true);
    expect(await head.same(ACROSS, old, NOW, TWO)).toBe(false);
    expect(await head.same(FILE, null, NOW, TWO)).toBe(false);
  });

  test('a file by another path there isn’t the same, whatever it holds', async () => {
    const { said, written, same } = pull({});
    const old = written();
    said(pushed(true));
    expect(await same(LEFT, old, NOW, TWO)).toBe(false);
    expect(await same(RIGHT, null, NOW, TWO)).toBe(false);
  });

  test('it can’t tell until the local copy has the push', async () => {
    const { said, written, has, same } = pull({ [ONE]: '4', [TWO]: '4' });
    const old = written();
    has.delete(NOW);
    said({ ...pushed(true), local: { kind: 'waiting' } });
    expect(await same(LEFT, old, NOW, TWO)).toBeUndefined();
    said({ local: ready(WAS, ONE) });
    expect(await same(LEFT, old, NOW, TWO)).toBeUndefined();
    has.add(NOW);
    said({ local: ready(NOW, TWO) });
    expect(await same(LEFT, old, NOW, TWO)).toBe(true);
  });

  test('not loaded, it’s for where it was written, which GitHub still numbers from there', async () => {
    const { said, written, same } = pull({ [ONE]: '4', [TWO]: '5' });
    const old = written();
    said(pushed(false));
    expect(await same(LEFT, old, WAS, TWO)).toBe(true);
    expect(await same(RIGHT, null, WAS, TWO)).toBe(true);
  });
});

describe('a comment’s old lines on another base, under the same head', () => {
  test('they’re the same only where the file is where it branches off now', async () => {
    // The layer below merged, and GitHub put it on the branch that one was on.
    const { said, written, parents, view, same } = pull({ [THREE]: '4', [ONE]: '5', [TWO]: '4' });
    parents[WAS] = THREE;
    said({ base: THREE, local: ready(WAS, THREE) });
    const old = written();
    expect(await same(LEFT, old, WAS, THREE)).toBe(true);
    said({ base: ONE });
    expect(await same(LEFT, old, WAS, ONE)).toBe(false);
    expect(await same(RIGHT, null, WAS, ONE)).toBe(true);
    // Shown again from there, a comment is written on the lines as they are there.
    view.local = ready(WAS, ONE);
    expect(await same(LEFT, written(), WAS, ONE)).toBe(true);
    said({ base: TWO, local: ready(WAS, TWO) });
    expect(await same(LEFT, old, WAS, TWO)).toBe(true);
  });

  test('without the local copy, only the base GitHub had it on says they’re the same', async () => {
    const { said, written, same } = pull({ [ONE]: '4', [TWO]: '4' });
    said({ local: { kind: 'waiting' } });
    const old = written();
    expect(old).toEqual({ at: null, base: ONE });
    expect(await same(LEFT, old, WAS, ONE)).toBe(true);
    expect(await same(LEFT, old, WAS, TWO)).toBeUndefined();
    expect(await same(LEFT, null, WAS, ONE)).toBeUndefined();
    // Nor of another head, whose own base may be the same while its file isn't.
    expect(await same(LEFT, old, NOW, ONE)).toBeUndefined();
    // GitHub's own diff may be from either, once it has said both.
    said({ base: TWO });
    expect(written()).toEqual({ at: null, base: null, unsure: true });
    // Fetched since, the copy says.
    said({ local: ready(WAS, TWO) });
    expect(await same(LEFT, old, WAS, TWO)).toBe(true);
  });

  test('its tab opened again without the local copy, it’s numbered as GitHub’s diff is by then', async () => {
    const { landing, view, said, written, same } = pull({});
    const waiting = { local: { kind: 'waiting' } as const };
    said({ ...waiting, base: TWO });
    expect(written()).toEqual({ at: null, base: null, unsure: true });
    // Closed, it's of no view; opened again, GitHub's diff is read from where it is now.
    const shown = view.id;
    view.id = 'closed';
    landing.closed();
    view.id = shown;
    said(waiting);
    expect(written()).toEqual({ at: null, base: TWO });
    expect(await same(LEFT, written(), WAS, TWO)).toBe(true);
  });

  test('written by a diff from the local copy, it’s as that numbers it, whatever GitHub had', async () => {
    const { parents, said, same } = pull({ [ONE]: '4', [TWO]: '5' });
    parents[WAS] = TWO;
    said({ local: ready(WAS, TWO) });
    expect(await same(LEFT, { at: TWO, base: ONE }, WAS, TWO)).toBe(true);
    expect(await same(LEFT, { at: ONE, base: TWO }, WAS, TWO)).toBe(false);
  });

  test('its tab closed, it goes while GitHub has it on the base it was written on', async () => {
    const { landing, written } = pull({ [ONE]: '4', [TWO]: '4' });
    const old = written();
    const closed = (base: Oid) => landing.same('t2', LEFT, old, { head: WAS, base });
    expect(await closed(ONE)).toBe(true);
    expect(await closed(TWO)).toBeUndefined();
  });

  test('where the base branch is by now says nothing: GitHub numbers from the commit it has it on', async () => {
    // The layer below was amended, and its branch no longer holds that commit.
    const { landing, said, same } = pull({ [ONE]: '4', [TWO]: '5' });
    said(pushed(true));
    said({ local: ready(NOW, TWO, ONE) });
    const old = landing.oldSide('t1', NOW)!;
    expect(await same(place(LEFT.lines, NOW), old, NOW, TWO)).toBe(true);
  });

  test('once its base branch changed, a diff that starts there is GitHub’s own again', async () => {
    const { landing, said } = pull({ [ONE]: '4', [TWO]: '5' });
    const base = () => landing.oldSide('t1', WAS)?.base;
    said({ base: TWO, local: { ...ready(WAS, ONE, TWO), newStart: TWO } });
    expect(base()).toBeNull();
    said({ local: ready(WAS, TWO) });
    expect(base()).toBe(TWO);
  });

  test('a diff that starts where Lo saved isn’t GitHub’s, whose own files are, until it takes GitHub’s start', () => {
    const { landing, said } = pull({});
    const fromGithub = { commit: NOW, comparison: null, compareFrom: null, start: null };
    const github = { at: null, base: TWO };
    said({ ...pushed(true), local: ready(NOW, ONE) });
    expect(landing.oldSide('t1', NOW)).toEqual({ at: ONE, base: null });
    expect(landing.asWritten('t1', NOW, fromGithub)).toEqual(github);
    said({ local: ready(NOW, TWO) });
    expect(landing.oldSide('t1', NOW)).toEqual({ at: TWO, base: TWO });
    expect(landing.asWritten('t1', NOW, fromGithub)).toEqual(github);
  });

  test('a stack’s layer compared with the layer below keeps GitHub’s numbers, unless the copy lacks that one', () => {
    const { said, written } = pull({});
    const layer = (missing: boolean) => ({
      ...ready(WAS, TWO, ONE),
      from: { commit: TWO, missing },
    });
    said({ local: layer(false) });
    expect(written()).toEqual({ at: null, base: ONE });
    said({ local: layer(true) });
    expect(written()).toEqual({ at: TWO, base: ONE });
  });

  test('one an earlier Lo kept is numbered from the base branch as it is, once a push is out, and can’t be told of before', async () => {
    const { said, same } = pull({ [ONE]: '4', [TWO]: '4' });
    expect(await same(LEFT, null, WAS, ONE)).toBeUndefined();
    said(pushed(true));
    expect(await same(LEFT, null, NOW, TWO)).toBe(true);
    const changed = pull({ [ONE]: '4', [TWO]: '5' });
    changed.said(pushed(true));
    expect(await changed.same(LEFT, null, NOW, TWO)).toBe(false);
  });

  test('a base the local copy lacks is asked for once, and it can’t tell without it', async () => {
    const { has, fetched, written, same } = pull({ [ONE]: '4', [TWO]: '4' });
    has.delete(TWO);
    expect(await same(LEFT, written(), WAS, TWO)).toBeUndefined();
    expect(fetched).toEqual([TWO]);
  });
});

describe('where a draft’s old lines are once the diff starts elsewhere', () => {
  /** Lines 1 and 2 are new, line 7 is out, and the rest are as they were. */
  const PATCH = [
    '@@ -1,2 +1,4 @@',
    '+use a;',
    '+use b;',
    ' fn main() {',
    '   start();',
    '@@ -6,3 +8,2 @@',
    '   work();',
    '-  rest();',
    '   stop();',
  ].join('\n');
  const [WROTE, SHOWN] = [
    { at: ONE, base: ONE },
    { at: TWO, base: null },
  ];
  /** The pull request on `TWO`, where its file has changed from `ONE`'s as {@link PATCH} says. */
  const moved = (patch = PATCH) => {
    const made = pull({ [ONE]: '4', [TWO]: '5' }, patch);
    made.parents[WAS] = TWO;
    return (at: ThreadPlaceRow, old: OldSide = WROTE, now: OldSide = SHOWN) =>
      made.landing.renumbered('t1', at, old, now);
  };

  test('a line follows the lines added and removed above it, and one that was removed is gone', () => {
    const { hunks } = parsePatch(PATCH);
    const after = [1, 2, 3, 5, 6, 7, 8, 9, 40].map((line) => lineAfter(hunks, line));
    expect(after).toEqual([3, 4, 5, 7, 8, undefined, 9, 10, 41]);
    expect(lineAfter([], 5)).toBe(5);
  });

  test('its lines go together, and are gone once any of them is, or something is between them', async () => {
    const goes = moved();
    const at = (from: number, to: number) =>
      place({ start: on('LEFT', from), end: on('LEFT', to) });
    expect(await goes(LEFT)).toEqual(place({ start: null, end: on('LEFT', 7) }));
    expect(await goes(at(3, 6))).toEqual(at(5, 8));
    expect(await goes(at(6, 8))).toBe('gone');
    expect(await goes(place({ start: null, end: on('LEFT', 7) }))).toBe('gone');
    // Only the old side's line moves of a range across both.
    const across = place({ start: on('LEFT', 5), end: on('RIGHT', 9) });
    expect(await goes(across)).toEqual(place({ start: on('LEFT', 7), end: on('RIGHT', 9) }));
    const added = moved('@@ -5,2 +5,3 @@\n   work();\n+  more();\n   stop();');
    expect(await added(at(5, 6))).toBe('gone');
  });

  test('it stays where the file is the same, and is gone with its file', async () => {
    const same = pull({ [ONE]: '4', [TWO]: '4' });
    same.parents[WAS] = TWO;
    expect(await same.landing.renumbered('t1', LEFT, WROTE, SHOWN)).toEqual(LEFT);
    const deleted = pull({ [ONE]: '4' });
    deleted.parents[WAS] = TWO;
    expect(await deleted.landing.renumbered('t1', LEFT, WROTE, SHOWN)).toBe('gone');
  });

  test('it can’t tell without the local copy, a start it knows or a patch of lines', async () => {
    const goes = moved();
    expect(await goes(LEFT, { at: null, base: null })).toBeUndefined();
    expect(await goes(LEFT, WROTE, { at: null, base: null })).toBeUndefined();
    expect(await moved('binary')(LEFT)).toBeUndefined();
    const { landing } = pull({ [ONE]: '4', [TWO]: '5' });
    expect(await landing.renumbered('t2', LEFT, WROTE, SHOWN)).toBeUndefined();
    // Nor where the file had another name.
    const renamed = pull({ [TWO]: '5' });
    renamed.parents[WAS] = TWO;
    expect(await renamed.landing.renumbered('t1', LEFT, WROTE, SHOWN)).toBeUndefined();
  });
});

/** What the window says numbered lines it drew at `WAS`, its changes starting at `start`. */
function drawn(start: Oid | null, more: Partial<Numbering> = {}): Numbering {
  return { commit: WAS, comparison: null, compareFrom: null, start, ...more };
}

describe('what a comment’s old lines are numbered in, by what the window drew them from', () => {
  const UNSURE = { at: null, base: null, unsure: true };

  test('is where that started, wherever the view does by now', () => {
    const { landing, said } = pull({});
    expect(landing.asWritten('t1', WAS, drawn(ONE))).toEqual({ at: ONE, base: ONE });
    said({ base: TWO, local: ready(WAS, TWO) });
    expect(landing.asWritten('t1', WAS, drawn(ONE))).toEqual({ at: ONE, base: null });
    expect(landing.asWritten('t1', WAS, drawn(TWO))).toEqual({ at: TWO, base: TWO });
    // Once the tab has closed too.
    expect(landing.asWritten('t2', WAS, drawn(ONE))).toEqual({ at: ONE, base: null });
  });

  test('from GitHub’s files, is where GitHub had it then, which nobody can say once it has it elsewhere', () => {
    const { landing, view, said } = pull({});
    said({ local: { kind: 'waiting' } });
    expect(landing.asWritten('t1', WAS, drawn(null))).toEqual({ at: null, base: ONE });
    view.id = 'closed';
    landing.closed();
    expect(landing.asWritten('t1', WAS, drawn(null))).toEqual({ at: null, base: ONE });
    view.id = 't1';
    said({ base: TWO });
    expect(landing.asWritten('t1', WAS, drawn(null))).toEqual({ at: null, base: TWO });
    said({ base: THREE });
    expect(landing.asWritten('t1', WAS, drawn(null))).toEqual(UNSURE);
    // Nor once the copy is in, which starts where GitHub has it now.
    said({ local: ready(WAS, THREE) });
    expect(landing.asWritten('t1', WAS, drawn(null))).toEqual(UNSURE);
  });

  test('is what main last said of its draft, and unsure where the window says nothing', () => {
    const { landing, comparing } = pull({});
    const old = { at: THREE, base: null };
    expect(landing.asWritten('t1', WAS, old)).toBe(old);
    expect(landing.asWritten('t1', WAS, undefined)).toEqual(UNSURE);
    // Two revisions start where they're compared from, while they are.
    const compared = drawn(null, { commit: NOW, comparison: 'r1..r2' });
    expect(landing.asWritten('t1', NOW, compared)).toEqual(UNSURE);
    comparing.now = { key: 'r1..r2', new: { head: NOW, base: TWO } };
    expect(landing.asWritten('t1', NOW, compared)).toEqual({ at: TWO, base: null });
    comparing.now = { key: 'r0..r2', new: { head: NOW, base: THREE } };
    expect(landing.asWritten('t1', NOW, compared)).toEqual(UNSURE);
  });

  test('two are the same from one start, or from one commit of the base branch where a start isn’t known', () => {
    expect(sameOldSide({ at: ONE, base: TWO }, { at: ONE, base: null })).toBe(true);
    expect(sameOldSide({ at: ONE, base: TWO }, { at: TWO, base: TWO })).toBe(false);
    expect(sameOldSide({ at: ONE, base: TWO }, { at: null, base: TWO })).toBe(true);
    expect(sameOldSide({ at: ONE, base: null }, { at: null, base: ONE })).toBe(false);
    expect(sameOldSide({ at: null, base: null }, { at: null, base: null })).toBe(false);
    expect(sameOldSide(null, null)).toBe(false);
  });
});

test('what the old side is numbered in is where the revision on screen branched off', () => {
  const { landing, comparing, said } = pull({});
  expect(landing.oldSide('t1', WAS)).toEqual({ at: ONE, base: ONE });
  // Not a revision that isn't shown, but one that's compared.
  expect(landing.oldSide('t1', NOW)).toBeUndefined();
  comparing.now = { key: 'r1..r2', new: { head: NOW, base: TWO } };
  expect(landing.oldSide('t1', NOW)).toEqual({ at: TWO, base: null });
  // The copy still on the head before says nothing of the one on screen.
  const behind = pull({});
  behind.said({ ...pushed(false), shown: NOW });
  expect(behind.landing.oldSide('t1', NOW)).toEqual({ at: null, base: TWO });
  // What GitHub has it on, only as it says so itself.
  const saved = pull({});
  saved.said({ latest: NOW, shown: NOW, base: TWO, provisional: true, local: { kind: 'waiting' } });
  expect(saved.landing.oldSide('t1', NOW)).toEqual({ at: null, base: null });
  said({ base: TWO });
  expect(landing.oldSide('t1', WAS)).toEqual({ at: ONE, base: null });
});
