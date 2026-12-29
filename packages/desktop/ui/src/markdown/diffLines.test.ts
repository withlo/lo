import { expect, test } from 'vitest';

import { diffLines } from './diffLines.ts';

const SIGNS = { added: '+', removed: '-', about: '#', same: ' ' } as const;

/**
 * What each of `patch`'s lines is, before it: `+` added, `-` removed, `#` about the others, or a
 * space. Each comes with what it should be before it, which is no part of what's read.
 */
function read(patch: readonly string[]): string[] {
  const lines = patch.map((line) => line.slice(2));
  return diffLines(lines).map((kind, at) => `${SIGNS[kind]}|${lines[at]}`);
}

test('a hunk’s lines go by their sign as far as its header says, whatever they start with', () => {
  const patch = [
    '#|diff --git a/x b/y',
    '#|similarity index 90%',
    '#|rename from x',
    '#|rename to y',
    '#|index 0123abc..4567def 100644',
    '#|--- a/x',
    '#|+++ b/y',
    '#|@@ -1,4 +1,4 @@ title',
    ' | kept',
    ' |',
    // A line that was `-- gone`, one that was `--`, and one that's `++ here` now.
    '-|--- gone',
    '-|---',
    '+|+++ here',
    '+|+',
    ' |\\ No newline at end of file',
    '#|diff --git a/z b/z',
    '#|new file mode 100644',
    '#|Binary files /dev/null and b/z differ',
  ];
  expect(read(patch)).toEqual(patch);
});

test('a combined diff’s heads are its own, and so are those of a hunk cut short', () => {
  const patch = [
    '#|diff --cc x',
    '#|index 0123abc,4567def..89abcde',
    '#|@@@ -1,2 -1,2 +1,2 @@@',
    '-|- one',
    '+|++two',
    '#|@@ -1,9 +1,9 @@',
    '-|-one',
    '#|diff --git a/y b/y',
    '#|deleted file mode 100644',
  ];
  expect(read(patch)).toEqual(patch);
});

test('a patch from `git format-patch` starts with a message, and its rules are no removed lines', () => {
  const patch = [
    ` |From ${'0'.repeat(40)} Mon Sep 17 00:00:00 2001`,
    ' |Subject: [PATCH] Wait',
    ' |- A point of the message.',
    '#|---',
    ' | a.ts | 2 +-',
    '#|diff --git a/a.ts b/a.ts',
    '#|@@ -1 +1 @@',
    '-|-one',
    '+|+two',
    '#|-- ',
    ' |2.43.0',
  ];
  expect(read(patch)).toEqual(patch);
});

test('lines written by hand, with no header, go by their first character', () => {
  const patch = ['-|- old', '-|--- older', '+|+ new', ' |  kept', '#|@@ … @@'];
  expect(read(patch)).toEqual(patch);
});
