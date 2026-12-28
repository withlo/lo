import { diffText } from '@lo/diff';
import { expect, test } from 'vitest';

import { hunksShown } from './hunks.ts';

const line = (at: number) => `line ${at}`;
const OLD = Array.from({ length: 30 }, (_, at) => line(at + 1));

test('a file’s hunks are its changes with three lines around each, as a patch has them', () => {
  const now = OLD.toSpliced(9, 1, 'ten', 'and a half').toSpliced(26, 1);
  const diff = diffText(`${OLD.join('\n')}\n`, `${now.join('\n')}\n`);
  expect(hunksShown(diff, false)).toEqual([
    { old: 6, new: 6, kinds: '   -++   ' },
    { old: 22, new: 23, kinds: '   -   ' },
  ]);
  expect(hunksShown(diff, true)).toEqual([
    { old: 0, new: 0, kinds: `${' '.repeat(9)}-++${' '.repeat(15)}-${' '.repeat(4)}` },
  ]);
});

test('a file added or left alone', () => {
  const added = diffText('', 'one\ntwo\n');
  expect(hunksShown(added, false)).toEqual([{ old: 0, new: 0, kinds: '++' }]);
  const same = diffText('one\n', 'one\n');
  expect(hunksShown(same, false)).toEqual([]);
  expect(hunksShown(same, true)).toEqual([{ old: 0, new: 0, kinds: ' ' }]);
});
