// @vitest-environment jsdom
import { EditorState } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import { expect, onTestFinished, test } from 'vitest';

import { lineKey, marking } from './marks.ts';

/** The lines each call for marks was for, of a document of `lines`, with those in `fold` folded. */
function marked(lines: number, fold?: readonly [number, number]): [number, number][] {
  const asked: [number, number][] = [];
  const doc = EditorState.create({
    doc: Array.from({ length: lines }, () => 'code').join('\n'),
  }).doc;
  const folded = fold
    ? EditorView.decorations.of(
        Decoration.set(
          Decoration.replace({ block: true }).range(doc.line(fold[0]).from, doc.line(fold[1]).to),
        ),
      )
    : [];
  const view = new EditorView({
    doc,
    extensions: [
      folded,
      marking((_doc, first, last) => {
        asked.push([first, last]);
        return [lineKey(first).range(doc.line(first).from)];
      }),
    ],
  });
  onTestFinished(() => view.destroy());
  return asked;
}

test('the lines in a fold aren’t marked, however many there are', () => {
  const [above, below] = marked(60_010, [6, 60_000]);
  expect(above).toEqual([1, 6]);
  expect(below).toEqual([60_000, 60_010]);
});

test('an empty document has its line marked', () => {
  expect(marked(0)).toEqual([[1, 1]]);
});
