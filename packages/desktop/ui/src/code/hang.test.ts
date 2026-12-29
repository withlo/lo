// @vitest-environment jsdom
import { EditorState } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { hang, indentOf, longFirst } from './hang.ts';

describe('the hang of a wrapped line', () => {
  it('is past the line’s own indent, in columns, a tab to its next stop', () => {
    expect(indentOf('return x;', 4)).toBe(0);
    expect(indentOf('    if (a) {', 4)).toBe(4);
    expect(indentOf('\tif (a) {', 4)).toBe(4);
    expect(indentOf('  \tx', 4)).toBe(4);
    expect(indentOf('\t\t', 2)).toBe(4);
    expect(indentOf('', 4)).toBe(0);
  });

  it('is on every line the editor draws, as --ind', () => {
    const parent = document.createElement('div');
    const view = new EditorView({
      parent,
      state: EditorState.create({ doc: 'a\n    b\n\tc', extensions: hang() }),
    });
    const lines = [...view.contentDOM.querySelectorAll<HTMLElement>('.cm-line')];
    expect(lines.map((line) => line.classList.contains('lo-hang'))).toEqual([true, true, true]);
    expect(lines.map((line) => line.style.getPropertyValue('--ind'))).toEqual(['0', '4', '4']);
    view.destroy();
  });

  it('marks a first word that may be too long for its row, in one piece whatever its colors', () => {
    const long = 'x'.repeat(13);
    const colors = EditorView.decorations.of(
      Decoration.set(Decoration.mark({ class: 'name' }).range(6, 8)),
    );
    const parent = document.createElement('div');
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: `    ${long} on\n    short on`,
        extensions: [colors, hang()],
      }),
    });
    const marked = [...view.contentDOM.querySelectorAll('.lo-first')].map(
      (each) => each.textContent,
    );
    expect(marked).toEqual([long]);
    view.destroy();
  });

  it('is on the lines around one that’s collapsed by itself, whose first word may be too long', () => {
    const long = `    ${'x'.repeat(20)}`;
    const parent = document.createElement('div');
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: `  a\n${long}\n  b`,
        extensions: [
          EditorView.decorations.of(
            Decoration.set(Decoration.replace({ block: true }).range(4, 4 + long.length)),
          ),
          hang(),
        ],
      }),
    });
    // The text before the collapsed line and the text after it both reach it.
    expect(view.visibleRanges).toEqual([
      { from: 0, to: 4 },
      { from: 4 + long.length, to: view.state.doc.length },
    ]);
    const lines = [...view.contentDOM.querySelectorAll<HTMLElement>('.cm-line')];
    expect(lines.map((line) => [line.textContent, line.style.getPropertyValue('--ind')])).toEqual([
      ['  a', '2'],
      ['  b', '2'],
    ]);
    view.destroy();
  });

  it.each([
    ['long', 'x'.repeat(20), 1],
    ['short', 'x', 0],
  ])(
    'is once on a line the editor draws only parts of, whose first word is %s',
    (_, word, marked) => {
      const parts = vi.spyOn(EditorView.prototype, 'visibleRanges', 'get').mockReturnValue([
        { from: 0, to: 5_000 },
        { from: 9_000, to: 14_000 },
      ]);
      onTestFinished(() => parts.mockRestore());
      const view = new EditorView({
        state: EditorState.create({ doc: `  ${word}${' y'.repeat(8_000)}`, extensions: hang() }),
      });
      onTestFinished(() => view.destroy());
      const drawn: string[] = [];
      for (const each of view.state.facet(EditorView.decorations)) {
        const set = typeof each === 'function' ? each(view) : each;
        set.between(
          0,
          view.state.doc.length,
          (_from, _to, { spec }) => void drawn.push(spec.class),
        );
      }
      expect(drawn).toEqual(['lo-hang', ...Array<string>(marked).fill('lo-first')]);
    },
  );

  it('marks none that fits the narrowest side with its indent, which takes 16 columns', () => {
    expect(longFirst(`    ${'x'.repeat(12)}`, 4)).toBeUndefined();
    expect(longFirst(`    ${'x'.repeat(13)} y`, 4)).toEqual({ from: 4, to: 17 });
    expect(longFirst(`\t\t${'x'.repeat(9)}`, 4)).toEqual({ from: 2, to: 11 });
    expect(longFirst('x'.repeat(16), 4)).toBeUndefined();
    expect(longFirst('    return aLongerWordThanARowHasRoomFor;', 4)).toBeUndefined();
    expect(longFirst(' '.repeat(40), 4)).toBeUndefined();
  });

  it('marks none that goes whole on the next row: 7 columns, or after a deep indent', () => {
    expect(longFirst(`${' '.repeat(16)}xxxxxxx`, 4)).toBeUndefined();
    expect(longFirst(`${' '.repeat(16)}xxxxxxxx`, 4)).toEqual({ from: 16, to: 24 });
    expect(longFirst(`${' '.repeat(24)}${'x'.repeat(30)}`, 4)).toEqual({ from: 24, to: 54 });
    expect(longFirst(`${' '.repeat(25)}${'x'.repeat(30)}`, 4)).toBeUndefined();
  });

  it('marks a word up to its first hyphen, after which a line breaks', () => {
    expect(longFirst(`  a-${'x'.repeat(30)}`, 4)).toBeUndefined();
    expect(longFirst(`--${'x'.repeat(30)}-y`, 4)).toEqual({ from: 0, to: 32 });
    expect(longFirst('-'.repeat(40), 4)).toBeUndefined();
  });
});
