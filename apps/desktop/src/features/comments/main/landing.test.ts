import { parseOid, type Oid } from '@lo/git';
import { describe, expect, test } from 'vitest';

import type { Side } from '../../revisions/service.ts';
import type { LocalState } from '../../tab/contract.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import type { ThreadPlaceRow } from '../contract.ts';
import { Landing, type OldSide } from './landing.ts';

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

function ready(head: Oid, mergeBase: Oid, base = mergeBase): LocalState {
  return { kind: 'ready', head, base, mergeBase, offline: false, folder: '/cache/e2e.git' };
}

/**
 * A pull request whose head is {@link WAS}, on {@link ONE}, and a push that rebases it, {@link NOW}
 * on {@link TWO}, with what `src/a.ts` holds at each commit, or nothing where there's no such file.
 */
function pull(files: Partial<Record<Oid, string>>) {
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
    local: ready(WAS, ONE),
  };
  const comparing: { now?: Side } = {};
  const landing = new Landing({
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only these are read.
    view: (id) => (id === 't1' ? (view as unknown as PullTabInfo) : undefined),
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
    expect(written()).toEqual({ at: null, base: null });
    // Fetched since, the copy says.
    said({ local: ready(WAS, TWO) });
    expect(await same(LEFT, old, WAS, TWO)).toBe(true);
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

  test('where the base branch’s tip says otherwise than GitHub’s base, it can’t tell', async () => {
    // The branch was rewritten since GitHub last looked: which it numbers from isn't known.
    const { said, written, same } = pull({ [ONE]: '4', [TWO]: '5' });
    said({ shown: NOW, ...pushed(true) });
    const old = { ...written(), at: TWO };
    const at = place(LEFT.lines, NOW);
    said({ local: ready(NOW, ONE) });
    expect(await same(at, old, NOW, TWO)).toBe(false);
    // Merged, the tip holds the head, and says nothing of where it branched off.
    said({ local: ready(NOW, TWO, NOW) });
    expect(await same(at, old, NOW, TWO)).toBe(true);
  });

  test('a base the local copy lacks is asked for once, and it can’t tell without it', async () => {
    const { has, fetched, written, same } = pull({ [ONE]: '4', [TWO]: '4' });
    has.delete(TWO);
    expect(await same(LEFT, written(), WAS, TWO)).toBeUndefined();
    expect(fetched).toEqual([TWO]);
  });
});

test('what the old side is numbered in is where the revision on screen branched off', () => {
  const { landing, comparing, said } = pull({});
  expect(landing.oldSide('t1', WAS)).toEqual({ at: ONE, base: ONE });
  // Not a revision that isn't shown, but one that's compared.
  expect(landing.oldSide('t1', NOW)).toBeUndefined();
  comparing.now = { head: NOW, base: TWO };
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
