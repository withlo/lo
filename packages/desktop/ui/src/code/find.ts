// Finding text in code: where its matches are, in a pull request's diff and in one document, and how
// an editor draws them. The search itself, and its steps, are `../find.ts`'s.
//
// A diff is searched as it's read inline: an unchanged line once, whichever sides draw it, and a
// change's deleted lines before its added ones. So a search finds the same, in the same order, in
// either layout. What the diff shows counts, and what it has collapsed is counted apart, since most
// of a file is there and none of it changed.

import { type Range, StateEffect, StateField, type Text } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  type EditorView,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';
import type { FileDiff } from '@lo/diff';

import { FIND_LIMIT, FIND_ROOM, Finder, fold, type Matches, startsIn } from '../find.ts';
import type { FindKey } from './api.ts';
import { lineStarts } from './highlight.ts';
import type { Side } from './layout.ts';
import { type LineRange, opening, type Open, runAt } from './rows.ts';

/** What an editor highlights: the matches of `text`, folded, and of them the one at `at`. */
interface Finding {
  readonly text: string;
  /** Not `undefined`: mapping an effect drops one whose value is. */
  readonly at: number | null;
}

const setFinding = StateEffect.define<Finding>();

const finding = StateField.define<Finding>({
  create: () => ({ text: '', at: null }),
  update(value, transaction) {
    let next = value;
    if (value.at !== null && transaction.docChanged) {
      next = { text: value.text, at: transaction.changes.mapPos(value.at) };
    }
    for (const effect of transaction.effects) if (effect.is(setFinding)) next = effect.value;
    return next;
  },
});

/** Highlights the matches of `text` in `view`, the one at `at` as the one the reader is at. */
export function highlightMatches(view: EditorView, text: string, at: number | null): void {
  const now = view.state.field(finding);
  if (now.text === text && now.at === at) return;
  view.dispatch({ effects: setFinding.of({ text, at }) });
}

/** The room the find bar takes over the top of the code while `view` has something highlighted. */
export function findRoom(view: EditorView): number {
  return view.state.field(finding).text === '' ? 0 : FIND_ROOM;
}

/** Where each editor's own keys that search, `/`, `n` and `N` with Vim keys off, are heard. */
const hearing = new WeakMap<EditorView, (key: FindKey) => void>();

/** Has `hear` hear the keys that search in `view`. */
export function hearFind(view: EditorView, hear: ((key: FindKey) => void) | undefined): void {
  if (hear) hearing.set(view, hear);
}

/** Says a key that searches was pressed in `view`. */
export function sayFind(view: EditorView, key: FindKey): boolean {
  hearing.get(view)?.(key);
  return true;
}

const match = Decoration.mark({ class: 'lo-match' });
const current = Decoration.mark({ class: 'lo-match is-current' });

/** What draws an editor's matches, on the lines it draws alone. */
export const matchMarks = [
  finding,
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = draw(view);
      }

      update(update: ViewUpdate): void {
        const changed = update.startState.field(finding) !== update.state.field(finding);
        if (update.viewportChanged || update.docChanged || changed) {
          this.decorations = draw(update.view);
        }
      }
    },
    { decorations: (plugin) => plugin.decorations },
  ),
];

function draw(view: EditorView): DecorationSet {
  const { text, at } = view.state.field(finding);
  if (text === '') return Decoration.none;
  const { doc } = view.state;
  const marks: Range<Decoration>[] = [];
  let done = 0;
  for (const { from, to } of view.visibleRanges) {
    const last = doc.lineAt(to).number;
    for (let number = Math.max(doc.lineAt(from).number, done + 1); number <= last; number++) {
      done = number;
      const line = doc.line(number);
      for (const start of startsIn(fold(line.text), text)) {
        const pos = line.from + start;
        marks.push((pos === at ? current : match).range(pos, pos + text.length));
      }
    }
  }
  return Decoration.set(marks);
}

/** A file's lines on one side as one text to search, folded, and where each starts in it. */
interface Searched {
  readonly text: string;
  readonly starts: Int32Array;
}

/** The text of each list of lines searched lately, which stays the same as long as the list does. */
const texts = new WeakMap<readonly string[], Searched>();

function searched(lines: readonly string[]): Searched {
  let made = texts.get(lines);
  if (made === undefined) {
    made = { text: fold(lines.join('\n')), starts: lineStarts(lines) };
    texts.set(lines, made);
  }
  return made;
}

/** A place in a file: a line of a side, from 1, and how far into it, from 0. */
export interface LinePlace {
  readonly side: Side;
  readonly line: number;
  readonly column: number;
}

/** Where a match starts, and how its line comes in the file read inline ({@link lineOrder}). */
export interface LineMatch extends LinePlace {
  readonly order: number;
}

/** Each match of `text` on one side of a file, first line first. */
function* matchesOn(side: Side, lines: readonly string[], text: string): Generator<LinePlace> {
  const { text: all, starts } = searched(lines);
  let line = 1;
  for (const start of startsIn(all, text)) {
    while (line < starts.length && starts[line]! <= start) line++;
    yield { side, line, column: start - starts[line - 1]! };
  }
}

/** How a line of a file comes in it read inline: a deleted one before those added in its place. */
export function lineOrder(diff: FileDiff, side: Side, line: number): number {
  let before = 0;
  for (const block of diff.rows) {
    const deleted = block.changed ? block.oldCount : 0;
    const within = line - block[side];
    if (within < (side === 'old' ? block.oldCount : block.newCount)) {
      return before + within + (side === 'new' ? deleted : 0);
    }
    before += deleted + block.newCount;
  }
  return before;
}

/** The matches of `text`, folded, in a file's diff, in the order it's read inline. */
export function diffMatches(
  lines: { readonly old: readonly string[]; readonly new: readonly string[] },
  diff: FileDiff,
  text: string,
): LineMatch[] {
  const olds = [...matchesOn('old', lines.old, text)];
  const news = [...matchesOn('new', lines.new, text)];
  if (olds.length === 0 && news.length === 0) return [];
  const found: LineMatch[] = [];
  let before = 0;
  let old = 0;
  let added = 0;
  for (const block of diff.rows) {
    for (; old < olds.length && olds[old]!.line < block.old + block.oldCount; old++) {
      const each = olds[old]!;
      // An unchanged line's are its new side's.
      if (block.changed) found.push({ ...each, order: before + each.line - block.old });
    }
    const first = before + (block.changed ? block.oldCount : 0);
    for (; added < news.length && news[added]!.line < block.new + block.newCount; added++) {
      const each = news[added]!;
      found.push({ ...each, order: first + each.line - block.new });
    }
    before = first + block.newCount;
  }
  return found;
}

/** A place in a pull request's diff: in a file, by its index. */
export interface DiffPlace extends LinePlace {
  readonly file: number;
}

/** A match in a pull request's diff. */
export interface DiffMatch extends LineMatch {
  readonly file: number;
}

/** What the diff view says of itself to be searched. */
export interface DiffHost {
  /** How many files it has. */
  files(): number;
  /**
   * A file's lines and diff, and the runs of its lines collapsed now: nothing for one whose lines
   * aren't shown, as one closed.
   */
  shown(file: number):
    | {
        readonly lines: { readonly old: readonly string[]; readonly new: readonly string[] };
        readonly diff: FileDiff;
        readonly runs: readonly { readonly old: LineRange; readonly new: LineRange }[];
      }
    | undefined;
  /** Where the reader is: line 0 for a file's header, and column -1 for before all of a line. */
  reader(): DiffPlace;
  /** Puts the cursor there, and brings the line on screen. */
  go(at: DiffPlace): void;
  /** Highlights the matches of `text`, `at` as the one the reader is at. */
  draw(text: string, at: DiffPlace | undefined): void;
  /** Shows each file's lines in `open` too, which are collapsed. */
  open(lines: ReadonlyMap<number, Open>): void;
}

/** How many lines show around a match as its collapsed lines open. */
const AROUND = 3;

/** Finds text in a pull request's diff. */
export function diffFinder(host: DiffHost): Finder<DiffMatch, DiffMatch> {
  /** Each match in the lines files show and in those they've collapsed, with the run it's in then. */
  function* all(text: string) {
    for (let file = 0; file < host.files(); file++) {
      const shown = host.shown(file);
      if (shown === undefined) continue;
      for (const found of diffMatches(shown.lines, shown.diff, text)) {
        yield { found: { file, ...found }, run: runAt(shown.runs, found.side, found.line) };
      }
    }
  }
  return new Finder<DiffMatch, DiffMatch>({
    here() {
      const at = host.reader();
      const diff = at.line === 0 ? undefined : host.shown(at.file)?.diff;
      return { ...at, order: diff === undefined ? -1 : lineOrder(diff, at.side, at.line) };
    },
    compare: (found, place) =>
      found.file - place.file || found.order - place.order || found.column - place.column,
    matches(text): Matches<DiffMatch> {
      const shown: DiffMatch[] = [];
      let more = 0;
      for (const { found, run } of all(text)) {
        if (run) more++;
        else if (shown.length === FIND_LIMIT) return { shown, over: true, more };
        else shown.push(found);
      }
      return { shown, over: false, more };
    },
    draw: (text, _shown, at) => host.draw(text, at),
    go: (found) => host.go(found),
    open(text) {
      const lines = new Map<number, Open>();
      for (const { found, run } of all(text)) {
        if (!run) continue;
        const line = run.old.first + found.line - run[found.side].first;
        const range = {
          first: Math.max(run.old.first, line - AROUND),
          last: Math.min(run.old.last, line + AROUND),
        };
        lines.set(found.file, opening(lines.get(found.file) ?? [], range));
      }
      host.open(lines);
    },
  });
}

/**
 * Finds text in `view`, whose one document is all there is: the reader is at `here`, and `go` takes
 * them to a match.
 */
export function docFinder(
  view: EditorView,
  { here, go }: { readonly here: () => number; readonly go: (pos: number) => void },
): Finder<number, number> {
  let made: { readonly of: Text; readonly text: string } | undefined;
  return new Finder<number, number>({
    here,
    compare: (found, place) => found - place,
    matches(text): Matches<number> {
      const { doc } = view.state;
      if (made?.of !== doc) made = { of: doc, text: fold(doc.toString()) };
      const shown: number[] = [];
      for (const start of startsIn(made.text, text)) {
        if (shown.length === FIND_LIMIT) return { shown, over: true, more: 0 };
        shown.push(start);
      }
      return { shown, over: false, more: 0 };
    },
    draw: (text, _shown, at) => highlightMatches(view, text, at ?? null),
    go,
    open: () => {},
  });
}
