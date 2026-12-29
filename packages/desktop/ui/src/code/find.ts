// Finding text in code: a pull request's diff and one document as they're searched, and how an
// editor draws the matches. The search itself, and its steps, are `../find.ts`'s.
//
// A diff is searched a file at a time, as it's read inline: an unchanged line once, whichever sides
// draw it, and a change's deleted lines before its added ones. So a search finds the same, in the
// same order, in either layout. What the diff shows counts, and what it has collapsed, a closed file
// among it, is counted apart, since most of a file is there and none of it changed.

import { type Range, StateEffect, StateField, type Text } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  type EditorView,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';
import type { FileDiff } from '@lo/diff';

import { barRoom, Finder, fold, inPieces, type Missed, type Part, type Sought } from '../find.ts';
import type { FindKey } from './api.ts';
import { lineStarts } from './highlight.ts';
import { type InlineLines, inlineLines, inlineText } from './inline.ts';
import { lastAtOrBefore, type Side } from './layout.ts';
import type { LineRange } from './rows.ts';

/** What an editor highlights: the matches of `sought`, if any, and of them the one at `at`. */
interface Finding {
  readonly sought: Sought | undefined;
  readonly at: number | undefined;
}

const setFinding = StateEffect.define<Finding>();

const finding = StateField.define<Finding>({
  create: () => ({ sought: undefined, at: undefined }),
  update(value, transaction) {
    let next = value;
    if (value.at !== undefined && transaction.docChanged) {
      next = { sought: value.sought, at: transaction.changes.mapPos(value.at) };
    }
    for (const effect of transaction.effects) if (effect.is(setFinding)) next = effect.value;
    return next;
  },
});

/**
 * Highlights the matches of `sought` in `view`, the one at `at` as the one the reader is at, or
 * nothing.
 */
export function highlightMatches(view: EditorView, sought: Sought | undefined, at?: number): void {
  const now = view.state.field(finding);
  if (now.sought === sought && now.at === at) return;
  view.dispatch({ effects: setFinding.of({ sought, at }) });
}

/**
 * The room the find bar takes over the top of a pane `width` px wide while `view`, which is in it,
 * has something highlighted.
 */
export function findRoom(view: EditorView, width: number): number {
  return view.state.field(finding).sought === undefined ? 0 : barRoom(width);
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
  const { sought, at } = view.state.field(finding);
  if (sought === undefined) return Decoration.none;
  const { doc } = view.state;
  const marks: Range<Decoration>[] = [];
  let done = 0;
  for (const { from, to } of view.visibleRanges) {
    const last = doc.lineAt(to).number;
    for (let number = Math.max(doc.lineAt(from).number, done + 1); number <= last; number++) {
      done = number;
      const line = doc.line(number);
      const text = fold(line.text);
      for (let start = sought.next(text, 0); start !== -1;) {
        const end = sought.end(text, start);
        const pos = line.from + start;
        marks.push((pos === at ? current : match).range(pos, line.from + end));
        start = sought.next(text, end);
      }
    }
  }
  return Decoration.set(marks);
}

/** A line of a side of a file, from 1, and how far into it, from 0. */
export interface LinePlace {
  readonly side: Side;
  readonly line: number;
  readonly column: number;
}

/** A file of a diff as it's searched: the same object for as long as nothing in it changes. */
export interface FileShown {
  readonly lines: { readonly old: readonly string[]; readonly new: readonly string[] };
  readonly diff: FileDiff;
  /** The runs of its lines that are collapsed, or will be once it's open, first to last. */
  readonly runs: readonly { readonly old: LineRange; readonly new: LineRange }[];
  /** Whether it's closed, none of its lines showing. */
  readonly closed: boolean;
}

/** A file read inline, as one text. */
interface Inline extends Pick<Part, 'pieces' | 'text'> {
  readonly of: FileShown['lines'];
  readonly lines: InlineLines;
  /** Where each line starts in it. */
  readonly starts: Int32Array;
}

/** Each file read inline lately, by its diff, which stays the same as its folds open and close. */
const inlines = new WeakMap<FileDiff, Inline>();

function inlineOf({ lines: of, diff }: FileShown): Inline {
  const made = inlines.get(diff);
  if (made?.of === of) return made;
  const lines = inlineLines(diff);
  const text = inlineText(lines, of.old, of.new);
  const starts = lineStarts(text);
  const length = (starts.at(-1) ?? 0) + (text.at(-1)?.length ?? 0);
  const inline = {
    of,
    lines,
    starts,
    ...inPieces(
      length,
      (at) => starts[lastAtOrBefore(starts, at - 1) + 1] ?? length,
      (from, to) =>
        text.slice(lastAtOrBefore(starts, from), lastAtOrBefore(starts, to) + 1).join('\n'),
    ),
  };
  inlines.set(diff, inline);
  return inline;
}

/** A stretch of a file's text that's collapsed: its lines `row` on, of run `run`. */
interface Stretch {
  readonly from: number;
  readonly to: number;
  readonly row: number;
  readonly run: LineRange;
}

/**
 * How many places open in a run of collapsed lines, at most: one with matches in more opens whole,
 * since most of it would show anyway.
 */
const PLACES = 300;

/** How many lines show around a match as its collapsed lines open. */
const AROUND = 3;

/** A file of a diff to search: its text, read inline, once it's asked for. */
export class FilePart implements Part {
  readonly #file: FileShown;
  #stretches: readonly Stretch[] | undefined;
  #collapsed: Part['collapsed'] | undefined;

  constructor(file: FileShown) {
    this.#file = file;
  }

  get pieces(): readonly number[] {
    return inlineOf(this.#file).pieces;
  }

  text(piece: number): string {
    return inlineOf(this.#file).text(piece);
  }

  get collapsed(): Part['collapsed'] {
    this.#collapsed ??= this.#file.closed ? [{ from: 0, to: Infinity }] : this.#runs();
    return this.#collapsed;
  }

  /** Which line is at `at` in its text, and how far into that: an unchanged one is the new side's. */
  placeAt(at: number): LinePlace {
    const { lines, starts } = inlineOf(this.#file);
    const row = lastAtOrBefore(starts, at);
    const column = at - starts[row]!;
    const added = lines.new[row]!;
    return added > 0
      ? { side: 'new', line: added, column }
      : { side: 'old', line: lines.old[row]!, column };
  }

  /** Where `place` is in its text: an unchanged line is one place, by either side. */
  at({ side, line, column }: LinePlace): number {
    const { lines, starts } = inlineOf(this.#file);
    const row = (side === 'old' ? lines.ofOld : lines.ofNew)[line];
    return row === undefined || row === 0 ? -1 : starts[row - 1]! + column;
  }

  /**
   * The lines to open, as old ones, for the collapsed matches that start at `found` to show, with a
   * few around each: first to last, none next to another. One that shows once the file's open needs
   * none.
   */
  opening(found: readonly number[]): LineRange[] {
    const { starts } = inlineOf(this.#file);
    const open: LineRange[] = [];
    let next = 0;
    for (const { from, to, row, run } of this.#runs()) {
      const own: LineRange[] = [];
      let at = row;
      while (next < found.length && found[next]! < from) next++;
      for (; next < found.length && found[next]! < to; next++) {
        while (at + 1 < starts.length && starts[at + 1]! <= found[next]!) at++;
        const line = run.first + at - row;
        const last = Math.min(run.last, line + AROUND);
        const before = own.at(-1);
        if (before && line - AROUND <= before.last + 1) before.last = last;
        else own.push({ first: Math.max(run.first, line - AROUND), last });
      }
      open.push(...(own.length > PLACES ? [run] : own));
    }
    return open;
  }

  /** Its collapsed runs, as stretches of its text. */
  #runs(): readonly Stretch[] {
    this.#stretches ??= this.#file.runs.map((run) => {
      const { lines, starts } = inlineOf(this.#file);
      const row = lines.ofNew[run.new.first]! - 1;
      const after = row + run.new.last - run.new.first + 1;
      return { from: starts[row]!, to: starts[after] ?? Infinity, row, run: run.old };
    });
    return this.#stretches;
  }
}

/** A place in a pull request's diff: in a file, by its index. */
export interface DiffPlace extends LinePlace {
  readonly file: number;
}

/** What the diff view says of itself to be searched. */
export interface DiffHost {
  /** How many files it has. */
  files(): number;
  /** A file as it's searched: nothing for one whose lines and diff aren't here. */
  file(file: number): FileShown | undefined;
  /** What it has that can't be searched. */
  missed(): Missed;
  /** Where the reader is: line 0 for a file's header, and column -1 for before all of a line. */
  reader(): DiffPlace;
  /** Keeps where the reader is, and what's on screen: what it returns goes back to it. */
  keep(): () => void;
  /** Puts the cursor there, and brings the line on screen. */
  go(at: DiffPlace): void;
  /** Highlights the matches of `sought`, if any, `at` as the one the reader is at. */
  draw(sought: Sought | undefined, at: DiffPlace | undefined): void;
  /** Opens each file, if it's closed, and shows its lines in `open` too, which are collapsed. */
  open(lines: ReadonlyMap<number, readonly LineRange[]>): void;
}

/** Finds text in a pull request's diff. */
export function diffFinder(host: DiffHost): Finder {
  const parts = new WeakMap<FileShown, FilePart>();
  const partOf = (file: number): FilePart | undefined => {
    const shown = host.file(file);
    if (shown === undefined) return undefined;
    const part = parts.get(shown) ?? new FilePart(shown);
    parts.set(shown, part);
    return part;
  };
  return new Finder(
    {
      parts: () => host.files(),
      part: partOf,
      missed: () => host.missed(),
      here() {
        const { file, ...place } = host.reader();
        const at = place.line === 0 ? -1 : (partOf(file)?.at(place) ?? -1);
        return { part: file, at };
      },
      follow: (place) => () => place,
      keep: () => host.keep(),
      draw(marks) {
        const on = marks?.current;
        const place = on && partOf(on.part)?.placeAt(on.at);
        host.draw(marks?.sought, on && place && { file: on.part, ...place });
      },
      go({ part: file, at }) {
        const place = partOf(file)?.placeAt(at);
        if (place) host.go({ file, ...place });
      },
      open(starts) {
        const lines = new Map<number, readonly LineRange[]>();
        for (const [file, found] of starts) lines.set(file, partOf(file)?.opening(found) ?? []);
        host.open(lines);
      },
    },
    'code',
  );
}

function piecesOf(doc: Text): Pick<Part, 'pieces' | 'text'> {
  const lineFrom = (at: number): number => {
    const line = doc.lineAt(at);
    return line.from === at ? at : line.to + 1;
  };
  return inPieces(doc.length, lineFrom, (from, to) => doc.sliceString(from, to));
}

/**
 * Finds text in `view`, whose one document is all there is: the reader is at `here`, `go` takes them
 * to a match, `follow` says where a position is by now, as the text changes, and `keep` keeps where
 * they are, for what it returns to go back to.
 */
export function docFinder(
  view: EditorView,
  {
    here,
    go,
    follow,
    keep,
  }: {
    readonly here: () => number;
    readonly go: (pos: number) => void;
    readonly follow: (pos: number) => () => number;
    readonly keep: () => () => void;
  },
): Finder {
  let made: { readonly of: Text; readonly part: Part } | undefined;
  return new Finder({
    parts: () => 1,
    part() {
      const { doc } = view.state;
      if (made?.of !== doc) made = { of: doc, part: { ...piecesOf(doc), collapsed: [] } };
      return made.part;
    },
    missed: () => [],
    here: () => ({ part: 0, at: here() }),
    follow({ part, at }) {
      const now = follow(at);
      return () => ({ part, at: now() });
    },
    keep,
    draw: (marks) => highlightMatches(view, marks?.sought, marks?.current?.at),
    go: ({ at }) => go(at),
    open: () => {},
  });
}
