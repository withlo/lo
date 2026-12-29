import { diffText } from '@lo/diff';
import type { Selected } from '@lo/ui/code';
import { expect, test, vi } from 'vitest';

import { selectedNext, type SelectsIn } from './selection.ts';

const LINES = ['one', 'two', 'three', 'four'];

/** A file that has `now` for its newer side, and what hears of that being read. */
function fileOf(now: readonly string[]) {
  const read = vi.fn<() => void>();
  const shown = {
    get lines() {
      read();
      return { old: [], new: now };
    },
    diff: diffText('', now.map((line) => `${line}\n`).join('')),
    gaps: [],
  };
  return { shown, read };
}

/** Lines `from` to `to` of file `f`, selected. */
function lines(from: number, to: number): Selected {
  const end = { file: 'f', side: 'new' } as const;
  return {
    pane: 'new',
    anchor: { ...end, line: from, column: 0 },
    head: { ...end, line: to, column: 1 },
    across: [{ ...end, from, to }],
  };
}

test('what’s selected over more lines, or more files inline, than are looked at again is gone', () => {
  const many = Array.from({ length: 600 }, (_, at) => `line ${at + 1}`);
  const { shown } = fileOf(many);
  const entries = [{ id: 'f' }, { id: 'g' }];
  const next = (selected: Selected) =>
    selectedNext(
      { view: { selected: () => selected }, order: ['f', 'g'], linesOf: () => shown },
      entries,
      { shown: () => shown, awaits: () => false },
    );
  expect(next(lines(1, 500))).toMatchObject({ across: [{ from: 1, to: 500 }] });
  expect(next(lines(1, 501))).toBe('gone');
  const last = lines(599, 600);
  const over: Selected = {
    ...last,
    head: { file: 'g', side: 'new', line: 1, column: 1 },
    across: [...last.across, { file: 'g', side: 'new', from: 1, to: 1 }],
  };
  expect(next(over)).toMatchObject({ across: over.across });
  expect(next({ ...over, pane: 'inline' })).toBe('gone');
});

test('looks at the lines again only once something else is selected, or they’re others', () => {
  let selected: Selected | undefined = lines(2, 3);
  const was = fileOf(LINES);
  let now: ReturnType<typeof fileOf> | undefined;
  let coming = true;
  const from: SelectsIn = {
    view: { selected: () => selected },
    order: ['f'],
    linesOf: () => was.shown,
  };
  const entries = [{ id: 'f' }];
  const loader = { shown: () => now?.shown, awaits: () => coming };
  const next = () => selectedNext(from, entries, loader);

  expect(next()).toBe('coming');
  // It can't be read.
  coming = false;
  expect(next()).toBe('gone');
  now = fileOf(['new', ...LINES]);
  const moved = next();
  expect(moved).toMatchObject({ across: [{ from: 3, to: 4 }] });
  now.read.mockClear();
  was.read.mockClear();
  expect(next()).toBe(moved);
  expect(now.read).not.toHaveBeenCalled();
  expect(was.read).not.toHaveBeenCalled();
  now = fileOf(LINES.with(2, 'changed'));
  expect(next()).toBe('gone');
  selected = lines(1, 2);
  expect(next()).toMatchObject({ across: [{ from: 1, to: 2 }] });
  selected = undefined;
  expect(next()).toBe('none');
});
