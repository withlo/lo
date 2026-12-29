// The rows the two sides of the diff line up on. Each file starts with its header, on both sides.
// Unchanged lines pair one for one, and a change's lines by index, with the rest of its longer side
// as one row: an added file is its header and one row, however long. A run of collapsed lines is one
// row on both sides. A file drawn as one block has it as its second row, or as part of its header's
// where one side has none of its lines. A row has its lines on each side as a range of document
// lines, or none on a side with nothing there.

import type { FileDiff } from '@lo/diff';

/** A range of document lines on one side, first and last included. */
export interface LineRange {
  first: number;
  last: number;
}

/** What a file's document lines show. */
export type FileState =
  /**
   * Its diff, with unchanged code outside its hunks collapsed, except the lines in `keep` and in
   * `open`.
   */
  | {
      kind: 'diff';
      diff: FileDiff;
      keep?: Keep | undefined;
      open?: Open | undefined;
      gaps?: readonly Gap[] | undefined;
    }
  /** One collapsed block: the diff isn't ready, or the file isn't shown as a diff. */
  | { kind: 'collapsed' };

/** Where a file is in each side's document, in document lines. */
export interface FileLines {
  /** The header's line, which the header replaces. */
  header: number;
  /** How many of the file's own lines follow it. */
  count: number;
}

/** A file's rows, as parallel arrays: document lines on each side, -1 where a side has none. */
export interface FileRows {
  oldFirst: Int32Array;
  oldLast: Int32Array;
  newFirst: Int32Array;
  newLast: Int32Array;
  /** Whether each row is collapsed lines, replaced by one block on each side. */
  collapsed: Uint8Array;
}

/**
 * `rows` moved down by `old` document lines on the old side and `added` on the new: a file's rows
 * once the lines of a file before it change in number, which moves it and nothing else.
 */
export function shiftRows(rows: FileRows, old: number, added: number): FileRows {
  return {
    oldFirst: shift(rows.oldFirst, old),
    oldLast: shift(rows.oldLast, old),
    newFirst: shift(rows.newFirst, added),
    newLast: shift(rows.newLast, added),
    collapsed: rows.collapsed,
  };
}

/** A column of document lines moved down by `by`, its -1s, for no line, kept. */
function shift(column: Int32Array, by: number): Int32Array {
  return by === 0 ? column : column.map((line) => (line < 0 ? line : line + by));
}

/**
 * The first row whose line in `firsts`, one side's column, is document line `line` or after it, or
 * how many rows there are when none is. Rows with nothing on the side may come before it.
 */
export function rowFrom(firsts: Int32Array, line: number): number {
  let low = 0;
  let high = firsts.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    // A row with nothing there says nothing of where it is: the next that has a line does.
    let at = middle;
    while (at < high && firsts[at] === -1) at++;
    if (at < high && firsts[at]! < line) low = at + 1;
    else high = middle;
  }
  return low;
}

/** A collapsed run of a file's lines, by its lines on each side. Either side may be empty. */
export interface Collapsed {
  old?: LineRange;
  new?: LineRange;
}

/** File lines on each side that stay shown, such as the lines threads are on. */
export interface Keep {
  old: ReadonlySet<number>;
  new: ReadonlySet<number>;
}

/** The lines the reader opened out of the collapsed runs, as old lines: ranges in order, apart. */
export type Open = readonly LineRange[];

/** `open` with `ranges`' lines too: a file may have thousands of either. */
export function opening(open: Open, ranges: readonly LineRange[]): Open {
  const joined: LineRange[] = [];
  for (const { first, last } of [...open, ...ranges].toSorted((a, b) => a.first - b.first)) {
    const before = joined.at(-1);
    if (before && first <= before.last + 1) before.last = Math.max(before.last, last);
    else joined.push({ first, last });
  }
  return joined;
}

/** `open` without `range`'s lines. */
export function closing(open: Open, range: LineRange): Open {
  return open.flatMap(({ first, last }) =>
    [
      { first, last: Math.min(last, range.first - 1) },
      { first: Math.max(first, range.last + 1), last },
    ].filter((left) => left.first <= left.last),
  );
}

/** Lines, first to last, on one side, that a file holds only as placeholders. */
export interface Gap {
  side: 'old' | 'new';
  from: number;
  to: number;
}

/**
 * The unchanged runs a file's diff collapses: everything outside its hunks, in file lines, around
 * the lines in `keep`. A single line stays shown, since the block that would replace it takes as
 * much room. Lines in `gaps` collapse wherever they are, a single one, or one a hunk's context
 * would show, too: they're placeholders, with nothing to show. A run holds placeholders or real
 * lines, never both, so real lines beside a gap collapse and open as any others do.
 */
export function collapsedRuns(
  diff: FileDiff,
  keep?: Keep,
  least = 2,
  gaps: readonly Gap[] = [],
): { old: LineRange; new: LineRange }[] {
  const runs: { old: LineRange; new: LineRange }[] = [];
  let hunk = 0;
  /** Whether old line `line` is outside every hunk. Asked in order. */
  const outside = (line: number): boolean => {
    while (hunk < diff.hunks.length && diff.hunks[hunk]!.old.end <= line) hunk++;
    const next = diff.hunks[hunk];
    return !next || line < next.old.start;
  };
  for (const block of diff.rows) {
    if (block.changed) continue;
    const offset = block.new - block.old;
    let start: number | undefined;
    let gapped = false;
    const end = (line: number): void => {
      if (start !== undefined && (line - start >= least || gapped)) {
        runs.push({
          old: { first: start, last: line - 1 },
          new: { first: start + offset, last: line - 1 + offset },
        });
      }
      start = undefined;
      gapped = false;
    };
    for (let line = block.old; line < block.old + block.oldCount; line++) {
      const gap = isGapLine(gaps, 'old', line) || isGapLine(gaps, 'new', line + offset);
      const kept = keep?.old.has(line) || keep?.new.has(line + offset);
      if (gap || (outside(line) && !kept)) {
        if (start !== undefined && gap !== gapped) end(line);
        start ??= line;
        gapped = gap;
      } else {
        end(line);
      }
    }
    end(block.old + block.oldCount);
  }
  return runs;
}

/** Whether line `line` on `side` is one of `gaps`' placeholders. */
export function isGapLine(gaps: readonly Gap[], side: 'old' | 'new', line: number): boolean {
  return gaps.some((gap) => gap.side === side && gap.from <= line && line <= gap.to);
}

/** Whether `run` takes in any of `gaps`' lines, on either side. */
export function inGap(run: { old: LineRange; new: LineRange }, gaps: readonly Gap[]): boolean {
  return gaps.some((gap) => run[gap.side].first <= gap.to && run[gap.side].last >= gap.from);
}

/**
 * What stays collapsed of the runs `collapsedRuns` gives once the lines in `open` are shown: a
 * single line left of one is shown too, and a gap's run is whole, whatever's open.
 */
export function shownRuns(
  diff: FileDiff,
  keep?: Keep,
  open: Open = [],
  gaps: readonly Gap[] = [],
): { old: LineRange; new: LineRange }[] {
  const runs = collapsedRuns(diff, keep, 2, gaps);
  if (open.length === 0) return runs;
  // Both are in order, so each open range is passed once, however many there are.
  let next = 0;
  return runs.flatMap((run) => {
    if (inGap(run, gaps)) return [run];
    const offset = run.new.first - run.old.first;
    const left: { old: LineRange; new: LineRange }[] = [];
    let first = run.old.first;
    const leave = (last: number): void => {
      if (last <= first) return;
      left.push({ old: { first, last }, new: { first: first + offset, last: last + offset } });
    };
    while (next < open.length && open[next]!.last < first) next++;
    for (let at = next; at < open.length && open[at]!.first <= run.old.last; at++) {
      leave(open[at]!.first - 1);
      first = open[at]!.last + 1;
    }
    leave(run.old.last);
    return left;
  });
}

/** How many of a run's collapsed lines show at a time. */
export const FOLD_STEP = 20;

/**
 * The ends `run` of `diff`'s collapsed lines opens from, some at a time: its `first` lines, which
 * follow what's above it, and its `last`, which lead to what's below. A file's first lines lead only
 * to its first change, and its last ones follow only its last.
 */
export function openEnds(
  run: { old: LineRange; new: LineRange },
  diff: FileDiff,
): { first: boolean; last: boolean } {
  const ends = run.old.last === diff.oldLineCount && run.new.last === diff.newLineCount;
  const starts = run.old.first === 1 && run.new.first === 1;
  return { first: ends || !starts, last: !ends };
}

/** The run of `runs` with file line `line` on `side`, if there is one. */
export function runAt<T extends { old: LineRange; new: LineRange }>(
  runs: readonly T[],
  side: 'old' | 'new',
  line: number,
): T | undefined {
  return runs.find((run) => run[side].first <= line && line <= run[side].last);
}

/** A file's rows, header first, from where its lines are and what they show. */
export function fileRows(old: FileLines, added: FileLines, state: FileState): FileRows {
  const rows = new RowList();
  const oldLine = (line: number): number => old.header + line;
  const newLine = (line: number): number => added.header + line;
  if (state.kind === 'collapsed') {
    // One block on each side with lines, the row under the header. A side with none of the
    // file's lines draws that row in its header, so the other side's block is part of the
    // header's row there, and the two line up with no space between.
    if (old.count > 0 && added.count > 0) {
      rows.push(old.header, old.header, added.header, added.header, false);
      rows.push(oldLine(1), oldLine(old.count), newLine(1), newLine(added.count), true);
    } else {
      rows.push(
        old.header,
        old.count > 0 ? oldLine(old.count) : old.header,
        added.header,
        added.count > 0 ? newLine(added.count) : added.header,
        false,
      );
    }
    return rows.done();
  }
  rows.push(old.header, old.header, added.header, added.header, false);
  const runs = shownRuns(state.diff, state.keep, state.open, state.gaps);
  let run = 0;
  for (const block of state.diff.rows) {
    if (block.changed) {
      const { old: oldStart, oldCount, new: newStart, newCount } = block;
      const paired = Math.min(oldCount, newCount);
      for (let index = 0; index < paired; index++) {
        const [o, n] = [oldLine(oldStart + index), newLine(newStart + index)];
        rows.push(o, o, n, n, false);
      }
      if (oldCount > paired) {
        rows.push(oldLine(oldStart + paired), oldLine(oldStart + oldCount - 1), -1, -1, false);
      } else if (newCount > paired) {
        rows.push(-1, -1, newLine(newStart + paired), newLine(newStart + newCount - 1), false);
      }
      continue;
    }
    // Unchanged lines: the collapsed runs inside the block are one row each, the rest pair up.
    let line = 0;
    while (line < block.oldCount) {
      const at = block.old + line;
      while (run < runs.length && runs[run]!.old.last < at) run++;
      const collapsed = runs[run];
      if (collapsed && collapsed.old.first <= at) {
        rows.push(
          oldLine(collapsed.old.first),
          oldLine(collapsed.old.last),
          newLine(collapsed.new.first),
          newLine(collapsed.new.last),
          true,
        );
        line += collapsed.old.last - at + 1;
        continue;
      }
      const offset = block.new - block.old;
      rows.push(oldLine(at), oldLine(at), newLine(at + offset), newLine(at + offset), false);
      line++;
    }
  }
  return rows.done();
}

class RowList {
  #length = 0;
  #oldFirst = new Int32Array(64);
  #oldLast = new Int32Array(64);
  #newFirst = new Int32Array(64);
  #newLast = new Int32Array(64);
  #collapsed = new Uint8Array(64);

  push(
    oldFirst: number,
    oldLast: number,
    newFirst: number,
    newLast: number,
    collapsed: boolean,
  ): void {
    if (this.#length === this.#collapsed.length) {
      this.#oldFirst = grow(this.#oldFirst);
      this.#oldLast = grow(this.#oldLast);
      this.#newFirst = grow(this.#newFirst);
      this.#newLast = grow(this.#newLast);
      const grown = new Uint8Array(this.#collapsed.length * 2);
      grown.set(this.#collapsed);
      this.#collapsed = grown;
    }
    const at = this.#length++;
    this.#oldFirst[at] = oldFirst;
    this.#oldLast[at] = oldLast;
    this.#newFirst[at] = newFirst;
    this.#newLast[at] = newLast;
    this.#collapsed[at] = collapsed ? 1 : 0;
  }

  done(): FileRows {
    return {
      oldFirst: this.#oldFirst.slice(0, this.#length),
      oldLast: this.#oldLast.slice(0, this.#length),
      newFirst: this.#newFirst.slice(0, this.#length),
      newLast: this.#newLast.slice(0, this.#length),
      collapsed: this.#collapsed.slice(0, this.#length),
    };
  }
}

/** `column` at twice its length, with what it held. */
function grow(column: Int32Array<ArrayBuffer>): Int32Array<ArrayBuffer> {
  const grown = new Int32Array(column.length * 2);
  grown.set(column);
  return grown;
}
