import { expect, test } from 'vitest';

import type { Entry, Loader } from './loader.ts';
import { leftNext } from './left.ts';

const LINES = Array.from({ length: 20 }, (_, at) => `line ${at + 1}`);

/** What `opened` of a file's unchanged lines is in the next diff, whose older side says `old`. */
function openedNext(opened: { first: number; last: number }[], old = LINES, blob = 'moved') {
  const entry = (of: string) => ({ id: 'f', versions: { old: { blob: of } } }) as Entry;
  const shown = (lines: readonly string[]) =>
    ({ lines: { old: lines, new: lines } }) as ReturnType<Loader['shown']>;
  const from = {
    left: () => ({
      files: new Map([['f', { closed: false, opened: { lines: opened, whole: false } }]]),
      threads: new Map(),
      pinned: undefined,
    }),
    entryOf: () => entry('was'),
    shownAs: () => shown(LINES),
  };
  const { files } = leftNext(from, [entry(blob)], { shown: () => shown(old) } as unknown as Loader);
  return files.get('f')!.opened.lines;
}

test('unchanged lines opened are open wherever the older side has them, each run whole or not at all', () => {
  const opened = [
    { first: 3, last: 6 },
    { first: 12, last: 15 },
  ];
  expect(openedNext(opened)).toEqual(opened);
  // The base moved: two lines come before them, and one of the second run is rewritten.
  const moved = ['new', 'newer', ...LINES.with(12, 'rewritten')];
  expect(openedNext(opened, moved)).toEqual([{ first: 5, last: 8 }]);
});

test('with the older side as it was, they needn’t be in yet to stay open', () => {
  const opened = [{ first: 3, last: 6 }];
  expect(openedNext(opened, [], 'was')).toEqual(opened);
});
