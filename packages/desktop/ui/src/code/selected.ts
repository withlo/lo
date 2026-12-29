// What's selected in a diff, as another view of it can select it again: a push's, once the pull
// request's newest revision takes the place of the one on screen. It goes across where all it covers
// is there as it was: the same lines, in the same order, with none among them that weren't. Pure
// functions of the files, tested alone.

import type { FileDiff } from '@lo/diff';

import type { Span } from './api.ts';
import { inlineLines } from './inline.ts';
import type { Side } from './layout.ts';
import { type Gap, isGapLine } from './rows.ts';

/**
 * An end of what's selected: a column of a line, past its end where its line break is selected too,
 * or, with line 0, of its file's header.
 */
export interface SelectedEnd {
  readonly file: string;
  readonly side: Side;
  readonly line: number;
  readonly column: number;
}

/** What's selected in a diff. */
export interface Selected {
  /** The column of the layout it's in: one side, or both together. */
  readonly pane: Side | 'inline';
  /** Where it started, and the end that moves. */
  readonly anchor: SelectedEnd;
  readonly head: SelectedEnd;
  /** Whether it's Vim's, and how that has it: by characters, by whole lines, or as a block. */
  readonly vim?: 'characters' | 'lines' | 'block' | undefined;
  /** The lines it covers, in the order they show: a run of lines on one side of one file each. */
  readonly across: readonly Span[];
}

/** A diff's files, as a view of it shows them. */
export interface SelectedIn {
  /** The files' ids, in the order it shows them. */
  readonly order: readonly string[];
  /** File `id`'s lines and diff, once they're in. */
  file(id: string):
    | {
        readonly lines: Readonly<Record<Side, readonly string[]>>;
        readonly diff: FileDiff;
        readonly gaps: readonly Gap[];
      }
    | undefined;
}

/**
 * `selected`, as `was` shows it, in `now`, where all its lines are there as they were: nothing where
 * one isn't, or others are among them. `lineNow` says where a line of a file is in `now`.
 */
export function selectedIn(
  selected: Selected,
  was: SelectedIn,
  now: SelectedIn,
  lineNow: (file: string, side: Side, line: number) => number | undefined,
): Selected | undefined {
  const { pane, anchor, head } = selected;
  const across: Span[] = [];
  for (const span of selected.across) {
    const from = lineNow(span.file, span.side, span.from);
    if (from === undefined || !sameLines(span, from, was, now)) return undefined;
    across.push({ ...span, from, to: from + span.to - span.from });
  }
  const there = (end: SelectedEnd): SelectedEnd => {
    const at = selected.across.findIndex((span) => covers(span, end));
    if (at === -1) return end;
    return { ...end, line: end.line + across[at]!.from - selected.across[at]!.from };
  };
  const moved = { ...selected, anchor: there(anchor), head: there(head), across };
  // From the end that comes first, by the files' order, and then as the lines show.
  const [first, last] = inOrder(moved, now)
    ? [moved.anchor, moved.head]
    : [moved.head, moved.anchor];
  const files = between(first.file, last.file, now);
  const same =
    files !== undefined &&
    String(files) === String(between(first.file, last.file, was)) &&
    sameSpans(
      across,
      files.flatMap((file) =>
        spansOf(
          file,
          pane,
          now,
          file === first.file ? first : undefined,
          file === last.file ? last : undefined,
        ),
      ),
    );
  return same ? moved : undefined;
}

/** Whether two lists have the same runs of lines, in the same order. */
export function sameSpans(some: readonly Span[], others: readonly Span[]): boolean {
  return (
    some.length === others.length &&
    some.every(({ file, side, from, to }, at) => {
      const other = others[at]!;
      return file === other.file && side === other.side && from === other.from && to === other.to;
    })
  );
}

/** Whether `end` is on one of the lines of `span`. */
function covers({ file, side, from, to }: Span, end: SelectedEnd): boolean {
  return file === end.file && side === end.side && from <= end.line && end.line <= to;
}

/** Whether `span`'s lines, as `was` has them, are `now`'s from line `from`, each known in both. */
function sameLines(
  { file, side, from: first, to }: Span,
  from: number,
  was: SelectedIn,
  now: SelectedIn,
) {
  const before = was.file(file);
  const after = now.file(file);
  if (!before || !after) return false;
  for (let line = first; line <= to; line += 1) {
    const at = from + line - first;
    if (isGapLine(before.gaps, side, line) || isGapLine(after.gaps, side, at)) return false;
    if (before.lines[side][line - 1] !== after.lines[side][at - 1]) return false;
  }
  return true;
}

/** Whether what's `selected` goes down `now`, from its anchor to its head. */
function inOrder({ pane, anchor, head }: Selected, now: SelectedIn): boolean {
  const files = now.order.indexOf(head.file) - now.order.indexOf(anchor.file);
  if (files !== 0) return files > 0;
  return rowOf(head, pane, now) >= rowOf(anchor, pane, now);
}

/** Where `end`'s line comes among its file's, as `pane` shows them: 0 for its header. */
function rowOf({ file, side, line }: SelectedEnd, pane: Selected['pane'], now: SelectedIn): number {
  const diff = now.file(file)?.diff;
  if (line === 0 || pane !== 'inline' || !diff) return line;
  const { ofOld, ofNew } = inlineLines(diff);
  return (side === 'old' ? ofOld : ofNew)[line] ?? 0;
}

/** The files `shown` has from `first` to `last`, or nothing where it has no such run. */
function between(
  first: string,
  last: string,
  { order }: SelectedIn,
): readonly string[] | undefined {
  const [from, to] = [order.indexOf(first), order.indexOf(last)];
  return from === -1 || to < from ? undefined : order.slice(from, to + 1);
}

/** The runs of lines file `file` of `shown` has in `pane`, from end `from` to end `to`, or its own. */
function spansOf(
  file: string,
  pane: Selected['pane'],
  shown: SelectedIn,
  from: SelectedEnd | undefined,
  to: SelectedEnd | undefined,
): Span[] {
  const has = shown.file(file);
  if (!has) return [];
  const lines = pane === 'inline' ? inlineLines(has.diff) : undefined;
  const count = pane === 'inline' ? lines!.old.length : has.lines[pane].length;
  const first = Math.max(1, from ? rowOf(from, pane, shown) : 1);
  const last = to ? rowOf(to, pane, shown) : count;
  const spans: Span[] = [];
  for (let row = first; row <= last; row += 1) {
    const added = lines?.new[row - 1] ?? 0;
    const [side, line]: [Side, number] =
      pane !== 'inline' ? [pane, row] : added > 0 ? ['new', added] : ['old', lines!.old[row - 1]!];
    const before = spans.at(-1);
    if (before?.side === side && before.to === line - 1) before.to = line;
    else spans.push({ file, side, from: line, to: line });
  }
  return spans;
}
