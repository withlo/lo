// Where `]s` and `[s` go from a layer, and the layer the keyboard is on in the stack's tree, from
// the rows main sends, in the order its tree lists them.

import { describe, expect, it } from 'vitest';

import type { Row, StackView } from '../contract.ts';
import {
  keyboardLayer,
  limitedText,
  OTHERS_LOST,
  rowsOf,
  sameTab,
  stepFrom,
  treeFrom,
} from './layers.ts';

/** A row of layer `number`, sitting on the layers before it in `path`, open, with nothing read. */
function row(number: number, path: number[], current = false): Row {
  return {
    number,
    title: `#${number}`,
    author: 'rozed-bot',
    authorType: 'User',
    head: `stack/${number}`,
    state: 'open',
    endedAt: null,
    current,
    branch: false,
    on: null,
    path: [...path, number],
    review: null,
    checks: null,
    queue: null,
    needsRebase: false,
    overview: null,
    viewed: null,
    threads: null,
  };
}

/** #82, #83, #84 and #85, a second layer on #82, as main sends them, with #84 on screen. */
const STACK: Extract<StackView, { kind: 'stack' }> = {
  kind: 'stack',
  root: 'stack/root',
  start: null,
  githubStack: false,
  rows: [
    row(82, []),
    row(83, [82]),
    row(84, [82, 83], true),
    { ...row(85, [82]), branch: true, on: 82 },
  ],
  notes: [],
  offered: true,
  callout: null,
};

describe(']s and [s', () => {
  it('go to the next and previous layer in the order the tree lists them, into a branch too', () => {
    expect(stepFrom(STACK, 84, 1)).toEqual({ layer: 85 });
    expect(stepFrom(STACK, 85, -1)).toEqual({ layer: 84 });
    expect(stepFrom(STACK, 83, -1)).toEqual({ layer: 82 });
  });

  it("don't go round, and say why at either end", () => {
    expect(stepFrom(STACK, 85, 1)).toEqual({ why: '#85 is the top layer' });
    expect(stepFrom(STACK, 82, -1)).toEqual({ why: '#82 is the bottom layer' });
  });

  it("say why there's nowhere to go without a stack", () => {
    expect(stepFrom({ kind: 'none', lone: null }, 87, 1)).toEqual({ why: '#87 isn’t in a stack' });
    expect(stepFrom({ kind: 'unknown', layers: null }, 84, 1)).toEqual({ why: 'Checking stack…' });
    expect(stepFrom(undefined, 84, -1)).toEqual({ why: 'Checking stack…' });
    expect(stepFrom(STACK, 90, 1)).toEqual({ why: 'The stack has changed' });
  });
});

/** A pull request in no stack that can be found, whose own row is all there is. */
const LONE: StackView = {
  kind: 'none',
  lone: { root: 'main', start: null, layers: null, row: row(90, []), notes: [{ kind: 'lost' }] },
};

describe('a layer whose others can’t be found', () => {
  it('is all there is to step through, and says so where its overview names a stack', () => {
    expect(rowsOf(LONE).map((each) => each.number)).toEqual([90]);
    expect(stepFrom(LONE, 90, 1, true)).toEqual({ why: OTHERS_LOST });
    expect(stepFrom(LONE, 90, 1)).toEqual({ why: '#90 isn’t in a stack' });
    expect(rowsOf({ kind: 'unknown', layers: 3 })).toEqual([]);
  });

  it('says how many pull requests were searched', () => {
    expect(limitedText(300)).toBe('Only 300 pull requests were searched. Layers may be missing.');
  });
});

describe('the tree another layer’s view starts with', () => {
  it('is the one on screen, with its own layer marked, less what’s said of the other’s diff', () => {
    const before = { ...STACK, notes: [{ kind: 'start' as const, text: 'Compared with #83' }] };
    const view = treeFrom(before, 83);
    expect(view).toMatchObject({ kind: 'stack', root: 'stack/root', notes: [] });
    expect(rowsOf(view).flatMap((each) => (each.current ? each.number : []))).toEqual([83]);
    expect(treeFrom(before, 90)).toBeUndefined();
  });

  it('is only for a view of the same tab', () => {
    expect(sameTab('t1', 't1:83')).toBe(true);
    expect(sameTab('t1:84', 't1:83')).toBe(true);
    expect(sameTab('t1:83', 't1:83')).toBe(false);
    expect(sameTab('t2:83', 't1:83')).toBe(false);
  });
});

describe('the layer the keyboard is on', () => {
  it('is the one it was put on, or else the one on screen, or the first', () => {
    expect(keyboardLayer(STACK, 83, 84)).toBe(83);
    expect(keyboardLayer(STACK, undefined, 84)).toBe(84);
    // One that's no longer a layer.
    expect(keyboardLayer(STACK, 90, 84)).toBe(84);
    expect(keyboardLayer(STACK, undefined, 86)).toBe(82);
    expect(keyboardLayer({ kind: 'none', lone: null }, 83, 84)).toBeUndefined();
  });
});
