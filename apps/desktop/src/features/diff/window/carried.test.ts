import { describe, expect, it } from 'vitest';

import { carried, lineNow, lineStill, nearby, nearbyShown } from './carried.ts';
import type { Place } from './drawing.ts';

const WAS = [
  'import { a } from "a";', // 1
  '', // 2
  'function one() {', // 3
  '  return 1;', // 4
  '}', // 5
  '', // 6
  'function two() {', // 7
  '  return 2;', // 8
  '}', // 9
];

/** Where line `line` of `WAS` is in `lines`. */
function now(line: number, lines: readonly string[]): number | undefined {
  const near = nearby(WAS, line);
  if (!near) throw new Error(`no line ${line}`);
  return lineNow(near, lines);
}

describe('a line a push may have moved', () => {
  it('is the same line in a file the push left alone', () => {
    for (let line = 1; line <= WAS.length; line += 1) expect(now(line, WAS)).toBe(line);
  });

  it('moves with the lines above it that came or went', () => {
    expect(now(8, ['// new', '// header', ...WAS])).toBe(10);
    expect(now(8, WAS.slice(2))).toBe(6);
  });

  it('is told from others with its text by the lines around it', () => {
    // A brace alone: the one that closes `two`, though another is nearer.
    const lines = [
      ...WAS.slice(0, 6),
      'function three() {',
      '  return 3;',
      '}',
      '',
      ...WAS.slice(6),
    ];
    expect(now(9, lines)).toBe(13);
    expect(now(5, lines)).toBe(5);
  });

  it('is by its nearest neighbour where the push rewrote it, or keeps its number', () => {
    const rewritten = ['// new', ...WAS.with(7, '  return 1 + 1;')];
    expect(now(8, rewritten)).toBe(9);
    expect(now(8, ['x', 'y'])).toBe(2);
    expect(now(8, [])).toBeUndefined();
    // Cut short: the blank lines it ended with say nothing of a file that ends before them.
    const blank = nearby(['a', '', ''], 3)!;
    expect(lineNow(blank, ['a'])).toBe(1);
  });

  it('has nothing around it that the file lacks', () => {
    expect(nearby(WAS, 10)).toBeUndefined();
    expect(nearby(undefined, 1)).toBeUndefined();
    expect(nearby(WAS, 1)).toMatchObject({ line: 1, at: 0 });
    expect(nearby(WAS, 1)?.lines).toHaveLength(4);
  });

  it('has nothing around it that GitHub’s diff leaves out, whose text isn’t known', () => {
    const shown = {
      lines: { old: WAS, new: ['', '', '', ...WAS.slice(3, 6), ''] },
      gaps: [
        { side: 'new', from: 1, to: 3 },
        { side: 'new', from: 7, to: 7 },
      ] as const,
    };
    expect(nearbyShown(shown, 'new', 4)).toEqual({ ...nearby(WAS.slice(3, 6), 1), line: 4 });
    expect(nearbyShown(shown, 'new', 6)).toEqual({ ...nearby(WAS.slice(3, 6), 3), line: 6 });
    expect(nearbyShown(shown, 'new', 2)).toBeUndefined();
    expect(nearbyShown(shown, 'old', 4)).toEqual(nearby(WAS, 4));
    expect(nearbyShown(undefined, 'old', 4)).toBeUndefined();
  });

  it('is known by none of its text', () => {
    const { lines } = nearby(['const token = "abc";', '', '}'], 2)!;
    expect(lines.every(Number.isInteger)).toBe(true);
    // The same line is the same everywhere, and another isn't.
    expect(nearby(['', 'const token = "abc";'], 1)?.lines).toEqual([lines[1], lines[0]]);
    expect(new Set(lines).size).toBe(3);
  });
});

/** Line `line` of the file, on its new side. */
function at(line: number) {
  return { kind: 'line', at: { file: 'f', side: 'new', line } } as const;
}

/** Line `line` of `WAS`, as `lines` have it, if they do. */
function still(line: number, lines: readonly string[]): number | undefined {
  return lineStill(nearby(WAS, line)!, lines);
}

describe('a line another revision may have', () => {
  it('is there with some of what was around it', () => {
    expect(still(8, WAS)).toBe(8);
    expect(still(8, ['// new', ...WAS.slice(0, 8)])).toBe(9);
  });

  it('isn’t where it was rewritten, or alone among other code', () => {
    expect(still(8, WAS.with(7, '  return 3;'))).toBeUndefined();
    expect(still(8, ['if (x) {', '  return 2;', '} else {'])).toBeUndefined();
    expect(still(8, [])).toBeUndefined();
  });
});

describe('where the reader was, in a newer revision', () => {
  const place: Place = {
    cursor: at(8),
    viewport: { at: at(3), offset: 6 },
    cursorAt: { at: at(8), offset: -90 },
    written: { at: at(5), offset: -40 },
    near: {
      cursor: { spot: at(8), lines: nearby(WAS, 8) },
      top: nearby(WAS, 3),
      written: nearby(WAS, 5),
    },
  };

  it('is on the same lines, as far from the screen’s top', () => {
    const lines = { f: { old: [], new: ['// new', ...WAS] } };
    expect(carried(place, (file, side) => (file === 'f' ? lines.f[side] : undefined))).toEqual({
      cursor: at(9),
      viewport: { at: at(4), offset: 6 },
      cursorAt: { at: at(9), offset: -90 },
      written: { at: at(6), offset: -40 },
    });
  });

  it('is on the header of a file that shows no lines now, and stays on one', () => {
    const header = { kind: 'header', file: 'f', side: 'new' } as const;
    expect(carried(place, () => undefined).cursor).toEqual(header);
    const onHeader: Place = {
      cursor: header,
      viewport: { at: header, offset: 0 },
      near: { cursor: { spot: header, lines: undefined }, top: undefined },
    };
    expect(carried(onHeader, () => WAS)).toMatchObject({
      cursor: header,
      viewport: { at: header, offset: 0 },
    });
  });
});
