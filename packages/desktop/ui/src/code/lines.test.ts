import { EditorState } from '@codemirror/state';
import { diffText } from '@lo/diff';
import { describe, expect, test } from 'vitest';

import { lineAfter, type LineChange, linesStay } from './after.ts';
import { editsOf } from './lines.ts';

/** A file's text, its last line with a line break too, as the diff takes it. */
const textOf = (lines: readonly string[]) => lines.map((line) => `${line}\n`).join('');

/** Random numbers under `below` that are the same each run. */
function random(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = Math.imul(state ^ (state >>> 15), 2246822519) + 1640531527;
    return ((state ^ (state >>> 13)) >>> 0) % below;
  };
}

/** `lines` as an edit or two leave them, each a run taken out, put in or rewritten. */
function edited(lines: readonly string[], pick: (below: number) => number): string[] {
  const now = [...lines];
  for (let edit = pick(3); edit >= 0; edit -= 1) {
    const at = pick(now.length + 1);
    const added = Array.from({ length: pick(3) }, () => ['', 'x', 'y', 'z'][pick(4)]!);
    now.splice(at, pick(3), ...added);
  }
  return now;
}

describe('a file’s lines as a push changes them', () => {
  test('the edits make the text what it is now, and each line that stays is found where it is', () => {
    for (let seed = 1; seed <= 400; seed += 1) {
      const pick = random(seed);
      const was = Array.from({ length: pick(7) }, () => ['', 'x', 'a', 'b'][pick(4)]!);
      const now = edited(was, pick);
      const { changes } = diffText(textOf(was), textOf(now));
      const state = EditorState.create({ doc: was.join('\n') });
      const { doc } = state.update({ changes: editsOf(state.doc, was.length, changes, now) }).state;
      const kept = was.map((line, index) => {
        const after = lineAfter(changes, index + 1);
        return { stays: after.same, is: after.same ? now[after.line - 1] : line };
      });
      expect({ was, now, text: doc.toString(), kept }).toEqual({
        was,
        now,
        text: now.join('\n'),
        kept: was.map((is, index) => ({ stays: linesStay(changes, index + 1, index + 1), is })),
      });
    }
  });

  test('a line rewritten is at the one in its place, and one taken out at the next that stays', () => {
    const changes: LineChange[] = [
      { old: { start: 2, end: 5 }, new: { start: 2, end: 4 } },
      { old: { start: 7, end: 9 }, new: { start: 6, end: 6 } },
    ];
    const at = (line: number) => lineAfter(changes, line);
    expect([1, 2, 3, 4, 5, 6].map((line) => at(line).line)).toEqual([1, 2, 3, 3, 4, 5]);
    expect([7, 8, 9].map(at)).toEqual([
      { line: 6, same: false },
      { line: 6, same: false },
      { line: 6, same: true },
    ]);
    expect(linesStay(changes, 5, 6)).toBe(true);
    expect(linesStay(changes, 5, 7)).toBe(false);
    // One comes between them.
    const added = [{ old: { start: 4, end: 4 }, new: { start: 4, end: 5 } }];
    expect([linesStay(added, 1, 3), linesStay(added, 3, 4), linesStay(added, 4, 9)]).toEqual([
      true,
      false,
      true,
    ]);
  });
});
