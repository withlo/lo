// A file's decorations in one document, in two kinds. Its blocks, which change the document's
// heights: its header, with the row under it in it where the side has none of the file's lines,
// that row where its lines aren't shown, its collapsed code, the labels on its moved code, and its
// threads, comment boxes, overview markers' notes and peek; each carries the file's index, so a
// file's can be replaced alone when its diff or the moves arrive, a run opens, a comment is written
// or a note opens. And its marks: changed lines and words, and moved lines and their edits, which
// the view makes only for the lines it draws, so a transaction's cost doesn't grow with the pull
// request. A side's document and the inline one draw the same things; the inline one has both
// sides' lines, one after the other.

import type { Range, Text } from '@codemirror/state';
import { Decoration } from '@codemirror/view';
import type { FileDiff, MovedBlock } from '@lo/diff';

import type { ThreadView } from './api.ts';
import { bubbleOf, type DraftSaid, type Tones } from './bubbles.ts';
import type { InlineLines } from './inline.ts';
import type { Side } from './layout.ts';
import {
  type FileLines,
  FOLD_STEP,
  type Gap,
  inGap,
  type Keep,
  type LineRange,
  type Open,
  openEnds,
  shownRuns,
} from './rows.ts';
import {
  ArrivedWidget,
  type BoxHost,
  CollapsedWidget,
  type FileRow,
  FileNoteWidget,
  type FoldSign,
  type HeaderInfo,
  type HeaderPart,
  type HeaderProblem,
  type HeadersShared,
  HeaderWidget,
  MovedLabelWidget,
  type PeekHost,
  type ThreadSizes,
  ThreadWidget,
} from './widgets.ts';
import type { NoteCard } from './notecards.ts';
import type { ThreadHost } from './threads.ts';

/** A file as the view shows it. */
export interface ViewFile extends HeaderInfo {
  /** Why the file isn't shown as a diff, if it isn't. */
  skipped?: 'too-large' | 'binary' | 'empty' | undefined;
}

/**
 * What's under one of a file's lines: the threads there, comment boxes, the notes of overview
 * markers that end there, a peek, or any of them together. Line 0 is the file's header, under which
 * go the threads and comment boxes on the file.
 */
export interface ViewThread {
  id: string;
  side: Side;
  line: number;
  threads: readonly ThreadHost[];
  /** The comment boxes under the line: on it, or written in one of its threads. */
  boxes?: readonly BoxHost[] | undefined;
  /**
   * Changes when the threads and the boxes must be drawn again, to move them into the editor
   * showing.
   */
  drawing?: number | undefined;
  /** The cards of the overview notes open that end on the line. */
  notes?: readonly NoteCard[] | undefined;
  /** A peek open under the line. */
  peek?: PeekHost | undefined;
}

/** A file's own threads, which its header's bubble draws. */
export interface HeaderThreads {
  readonly threads: readonly ThreadView[];
  /** Whether they're open: under the header, or in their popover. */
  readonly open: boolean;
  /** Whether threads show beside lines, where the bubble opens their popover. */
  readonly beside: boolean;
  /**
   * A draft on the file, or in one of its threads, or, while none of its lines show, on them: the
   * dot on their bubble, or the draft's own where it has none.
   */
  readonly draft?: DraftSaid | undefined;
}

/**
 * What a file shows where its lines would be, when they aren't shown as a diff: `showing` is a
 * file too large to draw unasked whose lines were asked for, and `loading` one read again after
 * it failed.
 */
export type FileNote =
  'pending' | 'too-large' | 'showing' | 'loading' | 'failed' | 'binary' | 'empty' | 'closed';

export interface Common {
  index: number;
  file: ViewFile;
  doc: Text;
  /** The sizes of notes drawn in the document's editor. */
  sizes: ThreadSizes;
  /** Has the caller draw a thread, the first time it's drawn. */
  draw: (thread: ThreadHost) => void;
  diff?: FileDiff | undefined;
  /** The moves with an end in this file. */
  moves: readonly MovedBlock[];
  threads: readonly ViewThread[];
  /**
   * The lines, by `side:line`, where someone else's new comment waits until the reader's next
   * input, as it came while they were on screen.
   */
  arrived: ReadonlySet<string>;
  /**
   * The threads that came inside the file's folds on screen, which stay closed over them: their rows
   * say so, as a line does where one `waits`, and otherwise with how many there are.
   */
  covered: { readonly threads: readonly CoveredThreads[]; readonly waits: boolean };
  keep: Keep;
  open: Open;
  /** Lines the file holds only as placeholders, until the whole file comes. */
  gaps: readonly Gap[];
  /** Whether what they stand for has come ({@link DiffView.setWaiting}), so their folds open. */
  filled: boolean;
  /** Why the file's lines aren't drawn as a diff, when they aren't. */
  note?: FileNote | undefined;
  /** What every header reads as it's drawn. */
  headers: HeadersShared;
  /** The file's `Problem`, as the caller drew it, first under its header. */
  problem?: HeaderProblem | undefined;
  /** The colour each bubble was drawn in last: the file's threads' bubble tints as it changes. */
  tones?: Tones | undefined;
  /**
   * The file's own threads, whose bubble its header draws, whether they're open, and whether they
   * show beside lines, where it opens their popover. None draws no bubble.
   */
  fileThreads?: HeaderThreads | undefined;
}

/**
 * The row under a file's header in place of its lines: a button that shows them, or a wait. A
 * binary file, or one with no text changes, has none: its header's tag says so. Nor has a file
 * whose lines couldn't be read: its `Problem` is drawn with its header.
 */
export function fileRow(file: ViewFile, note: FileNote): FileRow | undefined {
  switch (note) {
    case 'too-large': {
      const { additions, deletions } = file.header;
      return { text: `Show ${(additions + deletions).toLocaleString('en-US')} lines`, act: true };
    }
    case 'closed':
      return { text: 'Expand file', act: true };
    case 'showing':
      return { text: 'Showing…', busy: true };
    case 'loading':
      return { text: 'Reading file…', busy: true };
    case 'pending':
      return { text: 'Comparing…', busy: true };
    case 'failed':
    case 'binary':
    case 'empty':
      return undefined;
    default:
      note satisfies never;
      throw new Error(`A note Lo doesn’t know: ${JSON.stringify(note)}.`);
  }
}

/** The threads inside a fold, on one of its lines. */
export interface CoveredThreads {
  readonly side: Side;
  readonly line: number;
  readonly threads: readonly ThreadView[];
}

/** Those of `threads` on lines of `run`. */
export function coveredBy(
  run: { old: LineRange; new: LineRange },
  threads: readonly CoveredThreads[],
): CoveredThreads[] {
  return threads.filter(({ side, line }) => run[side].first <= line && line <= run[side].last);
}

/** What the row of fold `run` says of the threads that came inside it, if any did. */
function signOf(
  { covered }: Common,
  run: { old: LineRange; new: LineRange },
): FoldSign | undefined {
  const inside = coveredBy(run, covered.threads).flatMap(({ threads }) => threads);
  if (inside.length === 0) return undefined;
  const unresolved = inside.filter(({ mark }) => mark?.resolved !== true).length;
  return { total: inside.length, unresolved, waits: covered.waits };
}

/** The file's blocks in one side's document, in no particular order. */
export function fileBlocks(
  input: Common & {
    side: Side;
    lines: FileLines;
  },
): Range<Decoration>[] {
  const { side, index, file, lines, doc, diff, threads, keep, open, gaps } = input;
  const tag = { file: index };
  const line = (number: number): { from: number; to: number } => doc.line(lines.header + number);
  const headerLine = doc.line(lines.header);
  const row = input.note && fileRow(file, input.note);
  // The header reads once across both sides: the right column draws what it says, over the left
  // one's ground. The row under it is the left's, over the right's.
  const part: HeaderPart = side === 'old' ? 'start' : 'end';
  const quiet = side === 'new';
  const onFile = threads.find((thread) => thread.line === 0 && thread.side === side);
  // A side with none of the file's lines draws the row under the header in the header.
  const out = [header(input, headerLine, part, lines.count === 0 ? row : undefined, onFile)];
  if (input.note) {
    if (row && lines.count > 0) {
      const widget = new FileNoteWidget(index, row, quiet, true);
      out.push(
        Decoration.replace({ widget, block: true, ...tag }).range(
          line(1).from,
          line(lines.count).to,
        ),
      );
    }
    return out;
  }
  if (!diff || lines.count === 0) return out;

  for (const run of shownRuns(diff, keep, open, gaps)) {
    const { first, last } = run[side];
    const missing = !input.filled && inGap(run, gaps);
    const widget = collapsed(index, run, diff, missing, signOf(input, run), quiet);
    out.push(
      Decoration.replace({ widget, block: true, ...tag }).range(line(first).from, line(last).to),
    );
  }
  movedLabels(input, side, (number) => line(number).from, out);
  for (const thread of threads) {
    if (thread.side !== side || thread.line === 0) continue;
    out.push(threadAt(thread, input, tag, line(thread.line).to));
  }
  for (const key of input.arrived) {
    const [where, number] = key.split(':');
    if (where === side && Number(number) > 0) out.push(arrivedAt(line(Number(number)).to, tag));
  }
  return out;
}

/** The marker of someone else's new comment waiting on a line, at the line's end. */
function arrivedAt(to: number, tag: { file: number }): Range<Decoration> {
  return Decoration.widget({ widget: new ArrivedWidget(), side: 1, ...tag }).range(to);
}

/** The file's blocks in the inline document, in no particular order. */
export function inlineBlocks(
  input: Common & { lines: { header: number; count: number }; inline: InlineLines | undefined },
): Range<Decoration>[] {
  const { index, file, lines, inline, doc, diff, threads, keep, open, gaps } = input;
  const tag = { file: index };
  const headerLine = doc.line(lines.header);
  const note = input.note ?? (diff && inline ? undefined : 'pending');
  const row = note && fileRow(file, note);
  const onFile = threads.find((thread) => thread.line === 0);
  const out = [header(input, headerLine, 'both', lines.count === 0 ? row : undefined, onFile)];
  if (note) {
    if (row && lines.count > 0) {
      const widget = new FileNoteWidget(index, row, false, true);
      out.push(
        Decoration.replace({ widget, block: true, ...tag }).range(
          doc.line(lines.header + 1).from,
          doc.line(lines.header + lines.count).to,
        ),
      );
    }
    return out;
  }
  if (!diff || !inline || lines.count === 0) return out;
  const at = (side: Side, number: number): { from: number; to: number } =>
    doc.line(lines.header + (side === 'old' ? inline.ofOld : inline.ofNew)[number]!);

  for (const run of shownRuns(diff, keep, open, gaps)) {
    // An unchanged run's lines are both sides' lines at once.
    const missing = !input.filled && inGap(run, gaps);
    const widget = collapsed(index, run, diff, missing, signOf(input, run));
    out.push(
      Decoration.replace({ widget, block: true, ...tag }).range(
        at('new', run.new.first).from,
        at('new', run.new.last).to,
      ),
    );
  }
  for (const side of ['old', 'new'] as const) {
    movedLabels(input, side, (number) => at(side, number).from, out);
  }
  for (const thread of threads) {
    if (thread.line > 0) out.push(threadAt(thread, input, tag, at(thread.side, thread.line).to));
  }
  for (const key of input.arrived) {
    const [where, number] = key.split(':');
    if ((where === 'old' || where === 'new') && Number(number) > 0) {
      out.push(arrivedAt(at(where, Number(number)).to, tag));
    }
  }
  return out;
}

/**
 * The file's header, the part of it a column draws, with `row` in it, where the side has none of
 * the file's lines, and `onFile`, the threads and comment boxes on the file: as blocks of their own
 * after the header, CodeMirror can draw them above the lines it draws (see `HeaderWidget`).
 */
function header(
  input: Common,
  line: { from: number; to: number },
  part: HeaderPart,
  row?: FileRow,
  onFile?: ViewThread,
): Range<Decoration> {
  const under = onFile && {
    threads: onFile.threads,
    boxes: onFile.boxes ?? [],
    drawing: onFile.drawing ?? 0,
    draw: input.draw,
  };
  // The left column draws the problem, and the bubble of the file's threads in its lane, whichever
  // column they're under; the right lines up beside it.
  const problem = part === 'end' ? undefined : input.problem;
  const marked = part === 'end' ? undefined : input.fileThreads;
  const drawn =
    marked && (marked.threads.length > 0 || marked.draft)
      ? bubbleOf(marked.threads, marked.draft)
      : undefined;
  const bubble = drawn && {
    bubble: drawn,
    open: marked!.open,
    beside: marked!.beside,
    was: input.tones?.was(`head:${part}:${drawn.thread || 'draft'}`, drawn.tone),
  };
  const widget = new HeaderWidget(
    input.index,
    input.file,
    part,
    input.headers,
    row,
    under,
    problem,
    bubble,
  );
  return Decoration.replace({ widget, block: true, file: input.index }).range(line.from, line.to);
}

/**
 * Unchanged lines collapsed, `run` of `diff`'s: `missing` when the view has them only as
 * placeholders; `quiet` on the side that draws the row's ground alone.
 */
function collapsed(
  file: number,
  run: { old: LineRange; new: LineRange },
  diff: FileDiff,
  missing: boolean,
  sign: FoldSign | undefined,
  quiet = false,
): CollapsedWidget {
  const key = run.old.first;
  const count = run.old.last - key + 1;
  return new CollapsedWidget(
    `${file}:${key}${missing ? ':missing' : ''}`,
    `${count.toLocaleString('en-US')} unchanged line${count === 1 ? '' : 's'}`,
    `c:${file}:${key}`,
    quiet,
    missing,
    // With threads inside it, it opens at them.
    missing || sign || count <= FOLD_STEP ? undefined : openEnds(run, diff),
    sign,
  );
}

/** The labels at each end of the file's moved code on one side. */
function movedLabels(
  input: Common,
  side: Side,
  lineFrom: (number: number) => number,
  out: Range<Decoration>[],
): void {
  for (const move of input.moves) {
    const end = side === 'old' ? move.from : move.to;
    if (end.file !== input.index) continue;
    const other = side === 'old' ? move.to : move.from;
    const label = new MovedLabelWidget(
      side === 'old' ? 'Moved to' : 'Moved from',
      `${other.path}:${other.first}`,
      { file: other.file, side: side === 'old' ? 'new' : 'old', line: other.first },
    );
    out.push(
      Decoration.widget({ widget: label, block: true, side: -2, file: input.index }).range(
        lineFrom(end.first),
      ),
    );
  }
}

function threadAt(
  thread: ViewThread,
  { sizes, draw }: Pick<Common, 'sizes' | 'draw'>,
  tag: { file: number },
  at: number,
): Range<Decoration> {
  const widget = new ThreadWidget(
    thread.id,
    thread.threads,
    sizes,
    draw,
    thread.boxes,
    thread.drawing,
    thread.notes,
    thread.peek,
  );
  return Decoration.widget({ widget, block: true, side: 1, ...tag }).range(at);
}

const lineMarks = {
  old: Decoration.line({ class: 'lo-line-del' }),
  new: Decoration.line({ class: 'lo-line-add' }),
  moved: Decoration.line({ class: 'lo-moved' }),
};
const wordMarks = {
  old: Decoration.mark({ class: 'lo-word-del' }),
  new: Decoration.mark({ class: 'lo-word-add' }),
  moved: Decoration.mark({ class: 'lo-moved-edit' }),
};

/**
 * The file's marks on one side on its lines `first` to `last`, wherever `lineFrom` puts them:
 * moved lines show as moved, with only their edits marked, in place of their changes.
 */
export function fileMarks(
  input: Pick<Common, 'index' | 'diff' | 'moves'> & {
    side: Side;
    lineFrom: (number: number) => number;
  },
  first: number,
  last: number,
): Range<Decoration>[] {
  const { side, index, diff, moves, lineFrom } = input;
  const out: Range<Decoration>[] = [];
  if (!diff || first > last) return out;
  const inside = (number: number): boolean => number >= first && number <= last;

  const moved = new Set<number>();
  for (const move of moves) {
    const end = side === 'old' ? move.from : move.to;
    if (end.file !== index) continue;
    for (let number = Math.max(end.first, first); number <= Math.min(end.last, last); number++) {
      moved.add(number);
      out.push(lineMarks.moved.range(lineFrom(number)));
    }
    for (const word of move.words[side]) {
      if (!inside(word.line)) continue;
      const from = lineFrom(word.line);
      out.push(wordMarks.moved.range(from + word.from, from + word.to));
    }
  }

  const { changes } = diff;
  // The first change that ends after `first`: changes are in order on both sides.
  let low = 0;
  let high = changes.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (changes[middle]![side].end <= first) low = middle + 1;
    else high = middle;
  }
  for (let at = low; at < changes.length; at++) {
    const change = changes[at]!;
    const { start, end } = change[side];
    if (start > last) break;
    for (let number = Math.max(start, first); number < Math.min(end, last + 1); number++) {
      if (!moved.has(number)) out.push(lineMarks[side].range(lineFrom(number)));
    }
    for (const word of side === 'old' ? change.oldWords : change.newWords) {
      if (!inside(word.line) || moved.has(word.line)) continue;
      const from = lineFrom(word.line);
      out.push(wordMarks[side].range(from + word.from, from + word.to));
    }
  }
  return out;
}
