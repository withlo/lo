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
});
