// Finding text in a diff's files: in what order each is read, where a place in it is on either side,
// and which collapsed lines open for the matches in them.

import { diffText } from '@lo/diff';
import { expect, test } from 'vitest';

import { Sought } from '../find.ts';
import { FilePart, type FileShown } from './find.ts';
import type { LineRange } from './rows.ts';

const lines = {
  old: ['keep retry', 'old retry, retry', 'gone', 'last retry'],
  new: ['keep retry', 'new retry', 'last retry'],
};
const diff = diffText(`${lines.old.join('\n')}\n`, `${lines.new.join('\n')}\n`);

/** Where each match of `text` in `part` starts, a piece at a time. */
function startsOf(part: FilePart, text: string): number[] {
  const sought = new Sought(text);
  return part.pieces.flatMap((from, piece) => {
    const within = part.text(piece);
    const starts: number[] = [];
    for (let at = sought.next(within, 0); at !== -1;) {
      starts.push(from + at);
      at = sought.next(within, sought.end(within, at));
    }
    return starts;
  });
}

/** A file of `count` lines, none of them changed, with a match on each of `at`, all collapsed. */
function longFile(count: number, at: readonly number[]): FilePart {
  const text = Array.from({ length: count }, (_line, index) => `line ${index + 1}`);
  for (const line of at) text[line - 1] = 'retry';
  const all = { first: 1, last: count };
  const file: FileShown = {
    lines: { old: text, new: text },
    diff: diffText(`${text.join('\n')}\n`, `${text.join('\n')}\n`),
    runs: [{ old: all, new: all }],
    closed: false,
  };
  return new FilePart(file);
}

/** Each `step`th line of 60,000. */
function every(step: number): number[] {
  return Array.from({ length: 60_000 / step }, (_line, index) => (index + 1) * step);
}

function openingIn(part: FilePart): LineRange[] {
  return part.opening(startsOf(part, 'retry'));
}

test('a file is read inline: an unchanged line once, and a change’s old lines before its new ones', () => {
  const part = new FilePart({ lines, diff, runs: [], closed: false });
  const starts = startsOf(part, 'retry');
  const places = starts.map((at) => part.placeAt(at));
  expect(places.map(({ side, line, column }) => `${side} ${line}:${column}`)).toEqual([
    'new 1:5',
    'old 2:4',
    'old 2:11',
    'new 2:4',
    'new 3:5',
  ]);
  // A cursor on a match's line is there, on either side of an unchanged one.
  expect(places.map((place) => part.at(place))).toEqual(starts);
  expect(part.at({ side: 'old', line: 4, column: 5 })).toBe(starts.at(-1));
  expect(part.at({ side: 'new', line: 0, column: 0 })).toBe(-1);
  // No match goes past its line.
  expect(startsOf(part, 'retry old')).toEqual([]);
});

test('all of a closed file is collapsed', () => {
  const part = new FilePart({ lines, diff, runs: [], closed: true });
  expect(part.collapsed).toEqual([{ from: 0, to: Infinity }]);
  expect(openingIn(part)).toEqual([]);
});

test('collapsed lines with a match open, with a few around each', () => {
  expect(openingIn(longFile(40, [2, 12, 18, 30]))).toEqual([
    { first: 1, last: 5 },
    { first: 9, last: 21 },
    { first: 27, last: 33 },
  ]);
});

test('a run with matches all over it opens whole, and a long file is searched in pieces', () => {
  const long = longFile(60_000, every(250));
  expect(long.pieces.length).toBeGreaterThan(1);
  expect(startsOf(long, 'retry').map((at) => long.placeAt(at).line)).toEqual(every(250));
  expect(openingIn(long)).toHaveLength(240);
  expect(openingIn(longFile(60_000, every(20)))).toEqual([{ first: 1, last: 60_000 }]);
});
