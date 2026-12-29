import { diffLines, diffText } from '@lo/diff';
import { expect, test } from 'vitest';

import { lineAfter, linesStay } from './after.ts';
import type { Side } from './layout.ts';
import type { Gap } from './rows.ts';
import { type Selected, type SelectedEnd, selectedIn, type SelectedIn } from './selected.ts';

type Lines = Record<Side, readonly string[]>;

const text = (lines: readonly string[]): string => lines.map((line) => `${line}\n`).join('');

/** A diff of `files`, in their order, with `gaps` in their lines. */
function diffOf(files: Readonly<Record<string, Lines>>, gaps: readonly Gap[] = []): SelectedIn {
  return {
    order: Object.keys(files),
    file(id) {
      const lines = files[id];
      return lines && { lines, diff: diffText(text(lines.old), text(lines.new)), gaps };
    },
  };
}

const end = (file: string, line: number, side: Side = 'new', column = 0): SelectedEnd => ({
  file,
  side,
  line,
  column,
});

/** `selected` of `was`, in `now`, each run of its lines found again by the diff of the two. */
function there(selected: Selected, was: SelectedIn, now: SelectedIn): Selected | undefined {
  return selectedIn(selected, was, now, ({ file, side, from, to }) => {
    const [before, after] = [was.file(file)!.lines[side], now.file(file)?.lines[side] ?? []];
    const { changes } = diffLines(before, after);
    return linesStay(changes, from, to) ? lineAfter(changes, from).line : undefined;
  });
}

const A: Lines = { old: ['a', 'b', 'c', 'd', 'e'], new: ['a', 'B', 'c', 'd', 'e'] };
const C: Lines = { old: ['x', 'y'], new: ['x', 'y', 'z'] };

test('goes along with its lines, the way it was selected', () => {
  const selected: Selected = {
    pane: 'new',
    anchor: end('a', 3, 'new', 1),
    head: end('a', 2),
    across: [{ file: 'a', side: 'new', from: 2, to: 3 }],
  };
  const pushed = diffOf({ a: { ...A, new: ['one', 'two', ...A.new, 'three'] } });
  expect(there(selected, diffOf({ a: A }), pushed)).toEqual({
    ...selected,
    anchor: end('a', 5, 'new', 1),
    head: end('a', 4),
    across: [{ file: 'a', side: 'new', from: 4, to: 5 }],
  });
});

test.each([
  ['a line of it rewritten', { a: { ...A, new: ['a', 'B', 'C', 'd', 'e'] } }, []],
  ['a line added among them', { a: { ...A, new: ['a', 'B', 'and', 'c', 'd', 'e'] } }, []],
  ['its file gone', { c: C }, []],
  ['lines of its file not loaded', { a: A }, [{ side: 'new', from: 5, to: 5 } as const]],
])('isn’t there with %s', (_, files, gaps) => {
  const selected: Selected = {
    pane: 'new',
    anchor: end('a', 2),
    head: end('a', 3),
    across: [{ file: 'a', side: 'new', from: 2, to: 3 }],
  };
  expect(there(selected, diffOf({ a: A }), diffOf(files, gaps))).toBeUndefined();
});

test('inline, it takes the lines deleted among them, so it’s there only with those alone', () => {
  const selected: Selected = {
    pane: 'inline',
    anchor: end('a', 1),
    head: end('a', 3),
    across: [
      { file: 'a', side: 'new', from: 1, to: 1 },
      { file: 'a', side: 'old', from: 2, to: 2 },
      { file: 'a', side: 'new', from: 2, to: 3 },
    ],
  };
  const was = diffOf({ a: A });
  // The push changes a line after them, and their old side is as it was.
  const after = diffOf({ a: { ...A, new: ['a', 'B', 'c', 'd', 'E'] } });
  expect(there(selected, was, after)).toEqual(selected);
  // The base moved: another line is deleted among them, and the new side is as it was.
  const among = diffOf({ a: { ...A, old: ['a', 'b', 'b2', 'c', 'd', 'e'] } });
  expect(there(selected, was, among)).toBeUndefined();
});

test('across files, it’s there with the same files between, each to its end', () => {
  const selected: Selected = {
    pane: 'new',
    anchor: end('a', 5),
    head: end('c', 1, 'new', 1),
    across: [
      { file: 'a', side: 'new', from: 5, to: 5 },
      { file: 'c', side: 'new', from: 1, to: 1 },
    ],
  };
  const was = diffOf({ a: A, c: C });
  expect(there(selected, was, diffOf({ b: C, a: A, c: C, d: A }))).toEqual(selected);
  const others: Record<string, Lines>[] = [
    { c: C, a: A },
    { a: A, b: C, c: C },
    { a: A, b: { old: ['gone'], new: [] }, c: C },
    { a: { ...A, new: [...A.new, 'f'] }, c: C },
    { a: A, c: { ...C, new: ['w', ...C.new] } },
  ];
  for (const files of others) {
    expect(there(selected, was, diffOf(files))).toBeUndefined();
  }
});

test('on headers alone, it’s there with its files', () => {
  const selected: Selected = {
    pane: 'new',
    anchor: end('a', 0),
    head: end('a', 0),
    vim: 'lines',
    across: [],
  };
  const was = diffOf({ a: A });
  expect(there(selected, was, diffOf({ a: C, b: C }))).toEqual(selected);
  expect(there(selected, was, diffOf({ b: C }))).toBeUndefined();
});
