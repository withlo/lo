import { parseOid, type Oid } from '@lo/git';
import { describe, expect, test } from 'vitest';

import type { Side } from '../../revisions/service.ts';
import type { LocalState } from '../../tab/contract.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import type { ThreadPlaceRow } from '../contract.ts';
import { Landing } from './landing.ts';

const oid = (digit: string): Oid => parseOid(digit.repeat(40));
/** The head a comment is written at, and the one a push brings. */
const [WAS, NOW] = [oid('a'), oid('b')];
/** Where they branched off, and the tip of the base branch. */
const [START, LATER, TIP] = [oid('1'), oid('2'), oid('3')];

const on = (side: 'LEFT' | 'RIGHT', number = 5) => ({ side, number });
const place = (lines: ThreadPlaceRow['lines']): ThreadPlaceRow => ({
  kind: 'thread',
  commit: WAS,
  path: 'src/a.ts',
  lines,
});
const LEFT = place({ start: null, end: on('LEFT') });
const RIGHT = place({ start: null, end: on('RIGHT') });

function ready(head: Oid, mergeBase: Oid): LocalState {
  return { kind: 'ready', head, base: TIP, mergeBase, offline: false, folder: '/cache/e2e.git' };
}

/**
 * A pull request whose head goes from {@link WAS} to {@link NOW}, rebased from {@link START} onto
 * {@link LATER}, with what `src/a.ts` holds at each, or nothing where there's no such file.
 */
function rebased(files: Partial<Record<Oid, string>>) {
  const view = {
    id: 't1',
    repository: { owner: 'rozed-dev', name: 'e2e' },
    number: 94,
    shown: WAS,
    local: ready(WAS, START),
  };
  const comparing: { now?: Side } = {};
  const bases: Record<Oid, Oid> = { [WAS]: START, [NOW]: LATER };
  const landing = new Landing({
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only these are read.
    view: () => view as unknown as PullTabInfo,
    clone: () =>
      Promise.resolve({
        fileVersion(rev, path) {
          const text = files[rev];
          return Promise.resolve(
            text === undefined
              ? undefined
              : { path: Buffer.from(path), oid: oid(text), mode: 'regular' as const },
          );
        },
        mergeBase: (rev) => Promise.resolve(bases[rev]),
      }),
    comparing: () => comparing.now,
  });
  landing.shown('t1');
  /** The push comes on screen, and into the local copy unless `late`. */
  const load = (late = false) => {
    Object.assign(view, { shown: NOW, local: late ? { kind: 'waiting' } : ready(NOW, LATER) });
    landing.shown('t1');
  };
  return { landing, view, comparing, bases, load };
}

describe('a comment’s lines on a later revision', () => {
  test('a deleted file’s old lines go only where the base branch’s file is the same', async () => {
    // Deleted on both, but the base branch changed it: its line 5 is another line now.
    const moved = rebased({ [START]: '4', [LATER]: '5' });
    moved.load();
    expect(await moved.landing.same('t1', LEFT, NOW)).toBe(false);
    const still = rebased({ [START]: '4', [LATER]: '4' });
    still.load();
    expect(await still.landing.same('t1', LEFT, NOW)).toBe(true);
  });

  test('each side it’s on has to be the same there, and only those', async () => {
    const across = place({ start: on('LEFT'), end: on('RIGHT', 6) });
    const base = rebased({ [WAS]: '7', [NOW]: '7', [START]: '4', [LATER]: '5' });
    base.load();
    expect(await base.landing.same('t1', RIGHT, NOW)).toBe(true);
    expect(await base.landing.same('t1', across, NOW)).toBe(false);
    const head = rebased({ [WAS]: '7', [NOW]: '8', [START]: '4', [LATER]: '4' });
    head.load();
    expect(await head.landing.same('t1', LEFT, NOW)).toBe(true);
    expect(await head.landing.same('t1', across, NOW)).toBe(false);
    expect(await head.landing.same('t1', place(null), NOW)).toBe(false);
  });

  test('a file by another path there isn’t the same, whatever it holds', async () => {
    const renamed = rebased({});
    renamed.load();
    expect(await renamed.landing.same('t1', LEFT, NOW)).toBe(false);
    expect(await renamed.landing.same('t1', RIGHT, NOW)).toBe(false);
  });

  test('it can’t tell until the local copy has the later one', async () => {
    const { landing, view, load } = rebased({ [START]: '4', [LATER]: '4' });
    load(true);
    expect(await landing.same('t1', LEFT, NOW)).toBeUndefined();
    Object.assign(view, { local: ready(NOW, LATER) });
    expect(await landing.same('t1', LEFT, NOW)).toBe(true);
  });

  test('old lines never shown, or shown from two places, stay where they are', async () => {
    const unseen = rebased({ [START]: '4', [LATER]: '4' });
    unseen.load();
    expect(await unseen.landing.same('t1', { ...LEFT, commit: oid('c') }, NOW)).toBe(false);
    // Its base branch was changed under the same head.
    const twice = rebased({ [START]: '4', [LATER]: '4' });
    Object.assign(twice.view, { local: ready(WAS, TIP) });
    twice.landing.shown('t1');
    twice.load();
    expect(await twice.landing.same('t1', LEFT, NOW)).toBe(false);
  });

  test('on its own revision they’re the same until GitHub numbers its base otherwise', async () => {
    const { landing, view, bases, comparing } = rebased({ [START]: '4', [LATER]: '5' });
    expect(await landing.same('t1', RIGHT, WAS)).toBe(true);
    expect(await landing.same('t1', LEFT, WAS)).toBe(true);
    // The newer head is out, and the base branch was rewritten under the older one.
    Object.assign(view, { local: ready(NOW, LATER) });
    bases[WAS] = LATER;
    expect(await landing.same('t1', LEFT, WAS)).toBe(false);
    // An older revision shown from where it branched off.
    comparing.now = { head: oid('d'), base: LATER };
    landing.shown('t1');
    bases[oid('d')] = LATER;
    expect(await landing.same('t1', { ...LEFT, commit: oid('d') }, oid('d'))).toBe(true);
  });
});
