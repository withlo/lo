// Code is drawn as written: a line too long for the view wraps, and what wraps continues four
// columns past the line's own indent, so the wrap reads as the same line and never as a new one at
// the line's edge. Each line the editor draws carries its indent as `--ind`, in columns, which the
// hang rule in `design/css/code.css` (`.lo-hang`) reads. No line breaks between its indent and a word
// too long for the row, which would leave its first row empty and gain nothing, since no row after the
// first is wider: the word starts on the first row and breaks inside instead (`.lo-first`).

import { type Extension, Prec, RangeSetBuilder } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  type EditorView,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';

/** The columns a line's leading spaces and tabs take, a tab to the next of `tabSize`'s stops. */
export function indentOf(text: string, tabSize: number): number {
  let columns = 0;
  for (const char of text) {
    if (char === ' ') columns += 1;
    else if (char === '\t') columns += tabSize - (columns % tabSize);
    else break;
  }
  return columns;
}

/**
 * The columns of code the narrowest side of a diff has room for: `--lo-side-min-w`, 240 px, less line
 * numbers of five digits, the threads' lane and the text's padding, at `--lo-code-size` in a wide
 * typeface.
 */
const NARROWEST = 16;

/**
 * Where the first word of line `text` is, up to the first place a line breaks in one, after a hyphen,
 * if it may be too long for the row it starts on: with its indent, it's more than the narrowest side
 * has room for. Nothing for any other, which never breaks anywhere new.
 */
export function longFirst(
  text: string,
  tabSize: number,
): { readonly from: number; readonly to: number } | undefined {
  const [, indent, word] = /^([ \t]*)(-*[^\s-]+)/.exec(text) ?? [];
  if (indent === undefined || word === undefined) return undefined;
  if (indentOf(indent, tabSize) + word.length <= NARROWEST) return undefined;
  return { from: indent.length, to: indent.length + word.length };
}

/** One decoration per indent, shared by every line that has it. */
const marks = new Map<number, Decoration>();

function markOf(indent: number): Decoration {
  let mark = marks.get(indent);
  if (!mark) {
    mark = Decoration.line({ class: 'lo-hang', attributes: { style: `--ind: ${indent}` } });
    marks.set(indent, mark);
  }
  return mark;
}

/** A long first word, which breaks wherever its row ends. */
const first = Decoration.mark({ class: 'lo-first' });

/** The hang on each line `view` draws, and its first word where that's long. */
function hangs(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const { doc, tabSize } = view.state;
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = doc.lineAt(pos);
      builder.add(line.from, line.from, markOf(indentOf(line.text, tabSize)));
      const word = longFirst(line.text, tabSize);
      if (word) builder.add(line.from + word.from, line.from + word.to, first);
      pos = line.to + 1;
    }
  }
  return builder.finish();
}

/** Wrapped lines continue four columns past their own indent, in a code view's editor. */
export function hang(): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = hangs(view);
      }

      update(update: ViewUpdate): void {
        if (update.docChanged || update.viewportChanged) this.decorations = hangs(update.view);
      }
    },
    { decorations: (each) => each.decorations },
  );
  // Around the marks in the word, as its colors, so it's one element whatever those are.
  return Prec.lowest(plugin);
}
