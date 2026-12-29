// The diff view: a whole pull request in one scroll. Side by side, the old side and the new side
// are each one CodeMirror document holding every file, kept level by the spacer pass; inline, one
// document holds both, a change's deleted lines before its added ones. What each file shows comes
// from decorations, replaced as its diff, its highlighting and the moves arrive, as runs open and
// close, and as threads, comment boxes and overview markers' notes come and go. Threads' marks and
// overview markers are drawn in lanes of their own, after the line numbers and against the code
// (`lanes.ts`, `markers.ts`), and beside lines a thread's mark opens it in a popover over the code
// (`beside.ts`). A file kept out joins the documents when it's loaded, and the inline document
// takes a file's lines once its diff decides their order.
//
// Callers see none of this: they name files by their own ids, places by file, side and line, and
// reach the view only through `DiffView` (`api.ts`). Keys reach it through the registry, which runs
// Lo's commands and hands the rest to Vim (`keys.ts`); the view is the `diff` scope's `KeySource`.

import {
  EditorState,
  type Extension,
  Prec,
  type Range,
  StateEffect,
  StateField,
  type Text,
  type Transaction,
} from '@codemirror/state';
import {
  type BlockInfo,
  BlockType,
  Decoration,
  type DecorationSet,
  EditorView,
  gutter,
  GutterMarker,
  ViewPlugin,
} from '@codemirror/view';
import type { FileDiff, MovedBlock } from '@lo/diff';

import {
  type Away,
  controlOf,
  type HeaderTarget,
  KEY_EVENT,
  type KeySource,
  type LineTarget,
  type NoteTarget,
  runControl,
  SCOPE_ATTRIBUTE,
  setScopeSource,
  type Target,
} from '../commands/index.ts';
import { keepClearOfLines } from '../clear.ts';
import { cutShort } from '../cut.ts';
import { dragEdge, limitOf, onceLetGo, resizing } from '../drag.ts';
import { EDIT_SLOT_EVENT } from '../edits.ts';
import { keepEnd } from '../ends.ts';
import type { Missed, Sought } from '../find.ts';
import { fitSides, shareOf, sideRoom, type SideRoom } from '../fit.ts';
import { openingFrom } from '../opener.ts';
import { inSight, uncovered, type Down } from '../sight.ts';
import {
  diffFinder,
  type DiffPlace,
  type FileShown,
  findRoom,
  hearFind,
  highlightMatches,
} from './find.ts';
import { boxDraftKey, handleEnd, HandleTips, handleTip } from './handles.ts';
import { type Tip, TIPPED, tips } from './tip.ts';
import type {
  Anchor,
  BoxFrame,
  BroughtFile,
  CommentLines,
  ComposeOptions,
  Composer,
  ComposerEvents,
  CursorReading,
  DiffEvents,
  DiffFile,
  DiffInit,
  DiffLayout,
  DiffView,
  DraftMark,
  DrawNote,
  FileFold,
  FileHeader,
  FileProblem,
  Fold,
  JumpTo,
  Left,
  Mark,
  Misalignment,
  Mode,
  MovedCode,
  Movement,
  NoteView,
  OnFile,
  Opened,
  PassStats,
  PeekFrame,
  PeekView,
  Place,
  Probe,
  ProblemContent,
  ReadFailure,
  RenderNotes,
  RenderPopover,
  RenderProblem,
  RenderThread,
  Side,
  SideEdge,
  Span,
  Spot,
  Strayed,
  ThreadsMode,
  ThreadView,
  Viewport,
  VimKey,
  InHand,
} from './api.ts';
import { viewControls } from './api.ts';
import {
  Aligner,
  alignerFields,
  drawnBottom,
  drawnTop,
  lineOnScreen,
  ownTop,
  partlyOnScreen,
} from './aligner.ts';
import {
  type At,
  Beside,
  type BesideHost,
  draftKey,
  isDraftKey,
  type LaneLines,
  listed,
  notesPlace,
  type Pane,
  placeOf,
  sameIds,
  splitKey,
  waitKey,
} from './beside.ts';
import { CommentBox, placeKey } from './comments.ts';
import {
  coveredBy,
  type CoveredThreads,
  type FileNote,
  fileBlocks,
  fileMarks,
  inlineBlocks,
  type ViewFile,
  type ViewThread,
} from './decorations.ts';
import { codeEditor } from './editor.ts';
import { nextInHand } from './hand.ts';
import { gutterReach, HEADER_HEIGHT, Pin } from './heads.ts';
import { type FileTokens, highlighting, lineStarts, tokensChanged } from './highlight.ts';
import { columnAt, type FileHints, hintRanges, hintsOf, sameHints } from './hints.ts';
import { isDrawn, keepsFocus } from './keepfocus.ts';
import { LAND_AT, LAND_ROOM, landLine } from './landing.ts';
import { InlineLayout, inlineLines, inlineText } from './inline.ts';
import {
  addCodeEditor,
  clearVim,
  type Copied,
  endSelection,
  handlingKey,
  idle,
  installVim,
  linesTaken,
  onVim,
  onVimMode,
  ownChange,
  passToVim,
  readsAround,
  selectAgain,
  hasSelected,
  selectedLines,
  selectionOf,
  setVimKeys,
  vimCount,
  vimMode,
  vimOn,
  vimPending,
  plainSelects,
} from './keys.ts';
import { laneUpdate, setLane, threadLane } from './lanes.ts';
import { Layout } from './layout.ts';
import { swapping } from './lines.ts';
import {
  markerGutter,
  type NoteEnds,
  notesLaneUpdate,
  notesName,
  setNotesLane,
} from './markers.ts';
import { lineKey, marking, marksChanged, rowKey } from './marks.ts';
import { otherLine } from './moves.ts';
import { NoteCard } from './notecards.ts';
import { PeekBlock, peekShownAt } from './peek.ts';
import { pickLines, restingEnd } from './pick.ts';
import { Plus, type PlusHost } from './plus.ts';
import { type PopRoom, ThreadPop } from './popover.ts';
import {
  type LaneRange,
  lineBeside,
  type Lights,
  type Lit,
  litOf,
  lightOf,
  type LitRange,
  type LitRows,
  rangeUnder,
  sameLit,
  sameRange,
  selectedFolds,
  setLit,
  UNLIT,
} from './ranges.ts';
import {
  closing,
  collapsedRuns,
  type FileRows,
  fileRows,
  FOLD_STEP,
  type Gap,
  inGap,
  isGapLine,
  type Keep,
  type LineRange,
  type Open,
  openEnds,
  opening,
  rowFrom,
  runAt,
  shiftRows,
  shownRuns,
} from './rows.ts';
import { heldByScreenKey } from './screen.ts';
import { searchesWait, type Waiting } from './search.ts';
import { sameSpans, type Selected, type SelectedEnd } from './selected.ts';
import { cursorBox, lineInSight, lineOn, movesLine } from './sight.ts';
import { endWords, type SelectedWords, wordsIn } from './single.ts';
import { commentIn, named, newNames, rangeNamed, type ThreadHost, Threads } from './threads.ts';
import { cover, covering, uncover } from './unseen.ts';
import {
  type BoxHost,
  CollapsedWidget,
  editSlot,
  type FoldEnd,
  type HeaderProblem,
  headerRow,
  type HeadersShared,
  markHeader,
  MOVED_ATTRIBUTE,
  movedTo,
  reachHeader,
  setFoldEnd,
  ThreadSizes,
} from './widgets.ts';
import { watchRests, type Word, wordAnchor, wordUnder } from './words.ts';

/** Opens a diff view of `init`'s files in `parent`, which tells `on` what happens in it. */
export function createDiffView(parent: HTMLElement, init: DiffInit, on: DiffEvents): DiffView {
  return new View(parent, init, on);
}

/** A file's `Problem`: the element the caller draws it in, and what it drew. */
interface ProblemHost {
  readonly dom: HTMLElement;
  readonly content: ProblemContent;
  problem: FileProblem;
}

/** Whether two problems draw the same. */
function sameProblem(a: FileProblem, b: FileProblem): boolean {
  return (
    a.title === b.title &&
    a.reason === b.reason &&
    a.details === b.details &&
    a.command === b.command
  );
}

/**
 * `open`, with every run of lines `diff` collapses around `keep`, which `zR` opens: all but those
 * of placeholders, which have nothing to show until their lines come.
 */
function wholeOpen(open: Open, diff: FileDiff, keep: Keep, gaps: readonly Gap[]): Open {
  const real = collapsedRuns(diff, keep, 2, gaps).filter((run) => !inGap(run, gaps));
  return opening(
    open,
    real.map((run) => run.old),
  );
}

/** A run of collapsed lines, by its file's lines on each side. */
type Run = { old: LineRange; new: LineRange };

/** Whether `a` and `b` are the same runs of a file's lines. */
function sameRuns(a: FileShown['runs'], b: readonly Run[]): boolean {
  return (
    a.length === b.length &&
    a.every(({ old }, at) => old.first === b[at]!.old.first && old.last === b[at]!.old.last)
  );
}

/** How a jump to `to` lands: on a file at the top of the screen, and on a change to show it whole. */
function landing(to: JumpTo): Landing {
  return { top: to === 'file', change: to === 'change' };
}

/** What a jump shows of where it goes, as the view's `#bring` says. */
interface Landing {
  readonly top?: boolean;
  readonly change?: boolean;
  readonly edge?: boolean;
  readonly anew?: boolean;
}

/** Whether the lines of `run` are all among those of `whole`. */
function isWithin(run: Run, whole: Run): boolean {
  return whole.old.first <= run.old.first && run.old.last <= whole.old.last;
}

/** Whether two sets of lines are the same. */
function sameLines(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
  return a.size === b.size && [...a].every((line) => b.has(line));
}

/** Whether two files' kept lines are the same. */
function sameKept(
  a: { old: ReadonlySet<number>; new: ReadonlySet<number> },
  b: { old: ReadonlySet<number>; new: ReadonlySet<number> },
): boolean {
  return sameLines(a.old, b.old) && sameLines(a.new, b.new);
}

/** What a file's note says while its lines are still coming. */
const COMING: ReadonlySet<FileNote> = new Set(['loading', 'showing', 'pending']);

/** What it says while its lines come only when the reader asks for them. */
const LOADS: ReadonlySet<FileNote> = new Set(['too-large', 'failed']);

/**
 * How many frames in a row a view's box must be where it was before the view, first seen while the
 * box moved, keeps its place against the next move.
 */
const STILL_FRAMES = 2;
/** How far a box may be from where it was the frame before and count as still, in pixels. */
const STILL_WITHIN = 0.01;

/**
 * The reader's input: the wheel, a pointer down, and keys as the key listener's event says they're
 * input, a sequence's only as it ends. In the view it lets go of the line held at the top, and
 * anywhere in the window it drops the jump or the search that waits for a file.
 */
const INPUT = ['wheel', KEY_EVENT, 'pointerdown'] as const;

/** Whether document line `line` of `view` is drawn as a line: not in a fold, a header or a note. */
function drawnAsLine(view: EditorView, line: number): boolean {
  const at = view.state.doc.line(line).from;
  const whole = view.lineBlockAt(at);
  const blocks = Array.isArray(whole.type) ? (whole.type as readonly BlockInfo[]) : [whole];
  return blocks.some((each) => each.type === BlockType.Text && each.from <= at && at <= each.to);
}

/**
 * Lines picked with the pointer, in one pane, of one file, on one side: from the line where it
 * started, which stays, to its far end, which goes where the pointer does. What a drag from the
 * `+` picks, and a click with Shift from the cursor's line.
 */
interface Pick {
  readonly pane: Pane;
  readonly file: number;
  readonly side: Side;
  /** The line it started on, on its side. */
  readonly anchor: number;
  /** The line its far end rests on now, on its side. */
  end: number;
  /** Which of the file's lines take a comment, once the caller says. */
  lines: CommentLines | undefined;
}

/** A drag from the `+` that picks lines: whether it has moved far enough to, and what stops it. */
interface PlusDrag extends Pick {
  /** What a click on the `+` would have acted on, for a drag that ends on its own line. */
  readonly target: LineTarget;
  started: boolean;
  stop: (() => void) | undefined;
}

/**
 * A drag from an end of a new comment's box's bracket, a handle, which moves that end: from the
 * other end, which stays (`anchor`), to where the pointer's row has it (`end`).
 */
interface EndDrag extends Pick {
  readonly box: CommentBox;
  /** The draft's range in the lane as the drag started. */
  readonly key: string;
  /**
   * Up for the first line's handle and down for the last's, never past the other end; either way
   * on one line.
   */
  readonly way: -1 | 0 | 1;
  /** Where the box is as the drag starts, under its last line, and its first line. */
  readonly place: At;
  readonly first: number;
  /** What had focus as it was pressed, as the box or the popover it's in, which gets it back. */
  readonly had: Element | null;
  started: boolean;
  stop: (() => void) | undefined;
}

/** Replaces one file's decorations. */
/** How long a line put back at the top stays there once it's settled, in milliseconds. */
const HOLD_AFTER = 2_000;

/** How long the window keeps its width before it's no longer being resized, in milliseconds. */
const WINDOW_STILL = 150;

/** The room a box can have for two sides, the least first. */
const ROOMS: readonly SideRoom[] = ['none', 'tight', 'full'];

/** How far the card `]t` landed on keeps clear of its pane's foot, in pixels (`lo-sp-8`). */
const CARD_CLEAR = 8;

/**
 * How far over the top of the screen, in pixels, a file's header is before it's pinned there. A jump
 * leaves one up to that far over, where the scroll rounds, and it's still seen where it's drawn.
 */
const OVER_TOP = 0.5;

/**
 * How narrow a comment box may be, in pixels: side by side, one whose side is narrower takes both
 * sides. Its head and its foot fit on a line each from this width.
 */
const BOX_FLOOR = 256;
/** The space each side of what's under a line (`.lo-diffthread`), in pixels. */
const UNDER_INSET = 12;

/**
 * What the edge between the sides takes the pointer over, besides code's own lines: the editors
 * around them, their line numbers, and the room that lines the rows up.
 */
const UNDER_CODE = [
  '.lo-diffview',
  '.cm-editor',
  '.cm-scroller',
  '.cm-content',
  '.cm-gutters',
  '.cm-lineNumbers',
  '.cm-lineNumbers > .cm-gutterElement',
  '.lo-spacer:not(.is-under)',
].join(', ');

const setFile = StateEffect.define<{
  file: number;
  from: number;
  to: number;
  decorations: readonly Range<Decoration>[];
}>();

const fileField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, transaction) {
    let next = decorations.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (!effect.is(setFile)) continue;
      const { file, from, to } = effect.value;
      next = next.update({
        filterFrom: from,
        filterTo: to,
        filter: (_from, _to, decoration) => decoration.spec.file !== file,
        add: effect.value.decorations,
        sort: true,
      });
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** A line number in the gutters. */
class NumberMarker extends GutterMarker {
  readonly number: string;

  constructor(number: string) {
    super();
    this.number = number;
  }

  override eq(other: NumberMarker): boolean {
    return other.number === this.number;
  }

  override toDOM(): Node {
    return document.createTextNode(this.number);
  }
}

/**
 * A column of line numbers, of class `name`: `numberOf` says what a line of the document has there, or
 * nothing where it has none. It's as wide as five digits from the first frame, whatever lines are in, so
 * no code moves across, or wraps anew, as those of longer files come.
 */
function numbersGutter(name: string, numberOf: (line: number) => string | undefined): Extension {
  return gutter({
    class: name,
    lineMarker: (view, block) => {
      const number = numberOf(view.state.doc.lineAt(block.from).number);
      return number === undefined ? null : new NumberMarker(number);
    },
    initialSpacer: () => new NumberMarker('99999'),
  });
}

/** A comment box open in the view, and the line it's under. */
interface OpenBox {
  box: CommentBox;
  place: At;
  /** Its span's first line, where it's on more than one. */
  from?: { readonly side: Side; readonly line: number } | undefined;
}

/** What the reader reads, kept in place as what was held for their input comes. */
interface Reading {
  pane: Pane;
  /** Its line's start. */
  pos: number;
  /** A comment box or thread under the line, kept in place itself. */
  element?: HTMLElement;
}

/**
 * Inline, the line the reader was at as the view last settled, or what was at the top of the screen
 * where that wasn't on it, how wide the editor's text was then, the scroll then, and how much of all
 * it had scrolled the view had made itself.
 */
interface InlineTop {
  at: Viewport;
  width: number;
  scroll: number;
  own: number;
}

/**
 * The room a comment box took where it was, under its line, and how tall it is now: the box itself,
 * closed, still drawn there as it was, the comment it sent on it.
 */
interface KeptRoom {
  place: At;
  room: BoxHost;
  height: number;
  /** The box, to take down as its room goes. */
  box: CommentBox;
}

/** The view's threads in one file, by where they are (`side:line`). */
type FileThreads = Map<string, ThreadView[]>;

/** The line of file `file` at `key` (`side:line`). */
function lineAt(file: number, key: string): At {
  const colon = key.indexOf(':');
  return {
    file,
    side: key.slice(0, colon) === 'old' ? 'old' : 'new',
    line: Number(key.slice(colon + 1)),
  };
}

/** Which changes held on screen the view lets go: those off it, or all, as on the reader's input. */
type Letting = 'off' | 'all';

/** An overview mark, on one side of a file by its index, as the view keeps it. */
interface OverviewAt {
  /** Its name, by its file, side, lines and block. */
  key: string;
  from: number;
  to: number;
  /** Where it comes in the overview's order, among the marks the view was given. */
  order: number;
  file: number;
  side: Side;
  block: string;
  label: string;
  text: string;
  draw: DrawNote | undefined;
  /** What a screen reader hears of its lines: `lines 2–15`. */
  words: string;
}

/**
 * What a note shows, and where: under its last line, `line`, of one side of a file, by its index,
 * from its first, `from`.
 */
interface NoteShown {
  file: number;
  side: Side;
  from: number;
  line: number;
  words: string;
  block: string;
  label: string;
  text: string;
  /** What draws the text in its place, which a note with the same text keeps as it was drawn. */
  draw: DrawNote | undefined;
}

/**
 * A note open: the mark it's for and what it shows. While it's on screen, a change to its mark
 * waits in `next` (another mark, or `null` when its mark went), until it's off screen.
 */
interface OpenNote {
  key: string;
  shown: NoteShown;
  next?: { key: string; shown: NoteShown } | null;
}

class View implements DiffView {
  readonly dom: HTMLElement;
  readonly views: { old: EditorView; new: EditorView };
  readonly probe: Probe;
  readonly finder = diffFinder({
    files: () => this.#ids.length,
    file: (file) => this.#searchedAt(file),
    missed: () => this.#unsearched(),
    reader: () => this.#readerAt(),
    keep: () => {
      const { column, ...place } = this.#cursorPlace();
      const cursor = this.#spot(place, column);
      const top = this.viewport();
      return () => {
        // Its file can be gone since, or in another place.
        const found = this.#atOf(cursor);
        if (found) this.#moveCursor(found, 'still');
        if (this.scrollTo(top)) this.#putBack(top);
      };
    },
    go: ({ file, side, line, column }) => {
      this.#stray('jump');
      this.#moveCursor({ place: { file, side, line }, column });
    },
    draw: (sought, at) => this.#drawMatches(sought, at),
    open: (lines) => {
      this.#keepTop(
        () => {
          const inline: Transaction[] = [];
          // From the last file up, so where each starts in the text is where the layout has it still.
          for (const [file, open] of [...lines].toSorted(([one], [other]) => other - one)) {
            this.#open[file] = opening(this.#open[file]!, open);
            if (this.#closed.delete(file) && this.#inline) {
              inline.push(...this.#addInline(file, inline.at(-1)?.state));
            }
          }
          this.#refreshAll([...lines.keys()], [], { inline });
        },
        true,
        true,
      );
    },
  });
  /** Whether the search under way has its matches to find again, once what draws anew is done. */
  #findingAgain = false;
  /** Each file as it was last searched ({@link View.#searchedAt}). */
  readonly #searched: (FileShown | undefined)[] = [];
  /** The collapsed runs of each file searched, until its rows are drawn anew. */
  readonly #folds: (readonly Run[] | undefined)[] = [];
  readonly #on: DiffEvents;
  readonly #nonce: string;
  readonly #ids: readonly string[];
  readonly #index: ReadonlyMap<string, number>;
  readonly #files: ViewFile[];
  readonly #lines: { old: readonly string[]; new: readonly string[] }[];
  readonly #layout: Layout;
  readonly #diffs: (FileDiff | undefined)[];
  readonly #rows: FileRows[];
  /** The threads drawn in each file. */
  readonly #threads: FileThreads[];
  /** The threads the caller gave last, which lines waiting for theirs take once they're free to. */
  #wanted: FileThreads[];
  /** Each thread's element, and what the caller drew in it. */
  readonly #hosts: Threads;
  /** Each file's `Problem`, in the element the caller draws it in, while its header has one. */
  readonly #problems = new Map<number, ProblemHost>();
  readonly #renderProblem: RenderProblem | undefined;
  /**
   * Threads held at the height they were drawn at while they're on screen, until the reader's next
   * input.
   */
  readonly #held = new Set<ThreadHost>();
  /**
   * Lines whose threads changed while they were on screen, which wait until they're off it, or
   * until the reader's next input.
   */
  readonly #waiting = new Set<string>();
  /**
   * Those of `#waiting` where a thread that wasn't drawn anywhere waits: someone else's new
   * comment, which its line says has come (`ArrivedWidget`).
   */
  readonly #arrived = new Set<string>();
  /**
   * The lines, by `waitKey`, of threads that came inside a fold on screen. It stays closed, its row
   * saying so, until the reader opens it there or goes to one: only then do they show as any other
   * thread's line does (`#keepAt`).
   */
  readonly #covered = new Set<string>();
  /** File lines on each side that stay shown: those under threads and comment boxes. */
  readonly #keep: { old: Set<number>; new: Set<number> }[];
  /** Lines comment boxes were opened under, which stay shown once they close. */
  readonly #boxLines: { old: Set<number>; new: Set<number> }[];
  /** Each file's overview marks, by its index, on each side, first line first. */
  #marked = new Map<number, { old: OverviewAt[]; new: OverviewAt[] }>();
  /** The same marks, by their keys. */
  #markKeys = new Map<string, OverviewAt>();
  /** Between lines, the notes open, in the order they opened. */
  #notes: OpenNote[] = [];
  /** What draws overview notes, as the caller gave it: without it, none opens. */
  readonly #renderNotes: RenderNotes | undefined;
  /** Between lines, each open note's card, by the note's key. */
  readonly #cards = new Map<string, NoteCard>();
  /** The card the keyboard is on, between lines: its key chips show. */
  #keyedCard: NoteCard | undefined;
  /** Lines notes were opened under, which stay shown once they close, as a box's do. */
  readonly #noteLines: { old: Set<number>; new: Set<number> }[];
  /** The peek open, under a line of one side of a file, by its index. */
  #peek: { place: At; block: PeekBlock } | undefined;
  /** Lines peeks were opened under, which stay shown once they close, as a note's do. */
  readonly #peekLines: { old: Set<number>; new: Set<number> }[];
  /** Each file's hints drawn, by its index. */
  #hints = new Map<number, FileHints>();
  /** The hints given last, while they wait for the reader's next input. */
  #wantedHints: Map<number, FileHints> | undefined;
  /** The lines each file's collapsed runs opened. */
  readonly #open: Open[];
  /**
   * Files the reader opened whole with `zR` and hasn't closed a run of since: every run of lines
   * each comes to have opens too, as its lines, its diff or the lines it keeps shown change.
   */
  readonly #whole = new Set<number>();
  /** Lines each file holds only as placeholders, until the whole file comes. */
  readonly #gaps: (readonly Gap[])[];
  /** The whole lines and the diff of files that don't show them yet ({@link DiffView.setWaiting}). */
  readonly #later = new Map<number, { lines: BroughtFile['lines']; diff: FileDiff }>();
  /** Files closed with `za`, and files kept out being loaded or loaded. */
  readonly #closed = new Set<number>();
  readonly #loading = new Set<number>();
  /** Files whose lines are on their way, with nobody asking. */
  readonly #coming = new Set<number>();
  /** Whether more files are to come than it has ({@link DiffView.setPartial}). */
  #partial = false;
  /** Of the files loading, those read again after a read that failed, not asked to show. */
  readonly #rereading = new Set<number>();
  /** Files kept out whose lines couldn't be loaded, and why, which `za` tries again. */
  readonly #failed = new Map<number, ReadFailure>();
  readonly #loaded = new Set<number>();
  /** Each side's highlighting triples, and the same with where each line starts. */
  readonly #triples: { old?: Uint32Array | undefined; new?: Uint32Array | undefined }[];
  readonly #tokens: { old?: FileTokens | undefined; new?: FileTokens | undefined }[];
  readonly #boxes = new Map<string, OpenBox>();
  #moves: readonly MovedBlock[] = [];
  /** Counts the layout's switches, so the comment boxes' threads are drawn again after one. */
  #drawing = 0;
  readonly #aligner: Aligner;
  #inline: { view: EditorView; layout: InlineLayout; sizes: ThreadSizes } | undefined;
  /** The sizes of the threads each side's editor draws. */
  readonly #sizes: Record<Side, ThreadSizes>;
  #pane: DiffLayout = 'split';
  /** The layout asked for where the box has room for two sides, and where they're tight. */
  #chosen: DiffLayout = 'split';
  #tight: DiffLayout = 'split';
  /** The box's room for two sides, as last measured: with none, the diff is inline. */
  #room: SideRoom = 'full';
  /** The window's width as the box was last measured. */
  #window = window.innerWidth;
  /** The wait for the window to keep its width, while it's changing it. */
  #windowWait: ReturnType<typeof setTimeout> | undefined;
  /** Stops waiting for the edge being dragged to be let go, while more room waits for that. */
  #edgeWait: (() => void) | undefined;
  /** The numbers of what was last selected in it, and of the peek and the note last opened. */
  #selection = 0;
  #peeked = 0;
  #opened = 0;
  /** The editor that last had focus, or the cursor was last revealed in. */
  #lastPane: Pane = 'new';
  /** The side that last had the cursor, which a header in the inline layout, on both, keeps. */
  #lastSide: Side = 'new';
  /**
   * The thread `]t` last landed on, while the cursor stays on its line, with the key of the line or
   * header it was drawn under then.
   */
  #landed: (At & { thread: string; drawn: string }) | undefined;
  /**
   * The thread `]t` last went to and where it was, which the next goes on from, while the reader
   * stays in its file: moving about there to read it doesn't lose the place.
   */
  #walk: (At & { thread: string }) | undefined;
  /** The file the cursor was in as it was last said. */
  #cursorIn: number | undefined;
  /**
   * A jump into file `file`, whose lines are on their way, which went as far as its header: `go`
   * takes it on to its line once they're in, unless the reader does something else first.
   */
  #aimed: { readonly file: number; readonly go: () => void } | undefined;
  /**
   * The jump by `]c`, `]t` or `] o`, or back by one, that came as far as the header of file `file`,
   * whose lines were on their way, until the cursor leaves it: made again from there, it goes into
   * the file, from its first line, or back from its last, since the reader who came from below has
   * yet to see its lines. While those are still coming it waits for them, `count` stops to go.
   */
  #short:
    | {
        readonly file: number;
        readonly target: JumpTo;
        readonly forward: boolean;
        readonly count: number;
      }
    | undefined;
  /**
   * The search in `pane` that found nothing in the lines that are in, which goes on as more come,
   * unless the reader does something else first.
   */
  #sought: { readonly pane: Pane; readonly waiting: Waiting } | undefined;
  /** The document line one of Lo's motions is taking Vim's cursor to, and how the jump lands. */
  #going: { line: number; from: At; how: Landing } | undefined;
  /**
   * What {@link selected} said last: of the editor's `state`, with `own` selected in it, which with
   * the collapsed lines it takes whole is `key`.
   */
  #picked:
    | {
        readonly own: string;
        readonly key: string;
        readonly state: EditorState;
        readonly selected: Selected;
      }
    | undefined;
  /** Above 0 while the view changes its own documents, which says nothing until it's done. */
  #quiet = 0;
  /** What the events last said, so each says only what changed. */
  #said: { cursor?: string; mode: Mode; file: number } = { mode: 'normal', file: -1 };
  readonly #stops: (() => void)[] = [];
  /** Aborts as the view goes, for what listens to its box. */
  readonly #gone = new AbortController();
  /** The control that follows the pointer down the gutter, with its `+`: a click on it comments. */
  readonly #plus: Plus;
  /** The lines a drag from the `+` or an end of an open box's bracket picks, while one is on. */
  #pick: PlusDrag | EndDrag | undefined;
  /** Between lines, the box whose bracket's end is dragged, out of the flow meanwhile. */
  #aside: CommentBox | undefined;
  /** Where that box waits, unseen, until it's drawn again. */
  readonly #parked = document.createElement('div');
  /** The handles' tips, which wait after a drag from one. */
  readonly #handleTips: HandleTips;
  /** The file the `+` last came to, whose lines that take a comment the caller was asked for. */
  #askedLines: number | undefined;
  /** What every file's header reads as it's drawn. */
  readonly #headers: HeadersShared = { file: undefined, ringed: false, reach: 0 };
  /** Whether what the reader last did in the code, since focus came to it, was a key. */
  #byKey = false;
  /** The header of the file at the top of the scroll, pinned over it. */
  readonly #pin = new Pin();
  /** The row under the pointer that reads as one across both sides, by its key. */
  #hovered: string | undefined;
  /**
   * The scroll the input asked for since `movement()` was last called: the wheel's, and the
   * scroll CodeMirror makes to bring a cursor into view.
   */
  #asked = 0;
  /** What `movement()` follows on each side, and where it was on screen. */
  readonly #followed: {
    old?: { selector: string; top: number } | undefined;
    new?: { selector: string; top: number } | undefined;
  } = {};
  /**
   * The files whose threads' lanes draw something else now, as their threads or what those say of
   * themselves changed: each editor's lane takes the file's marks again as the file is drawn next.
   */
  readonly #laneDirty = new Set<number>();
  /** How the view shows threads: beside lines, in a popover, or between them, in the flow. */
  #mode: ThreadsMode;
  /** The threads' marks and their popover, beside lines, and the lanes' marks in either mode. */
  readonly #beside: Beside;
  /** The threads the caller gave last, and what draws them, to draw them again as the mode changes. */
  #given: { threads: readonly ThreadView[]; render: RenderThread } | undefined;
  /** The old side's share of the width side by side, as the reader keeps it: half with none. */
  #sides: number | undefined;
  /** The share drawn now: the kept one, or a drag's under way. */
  #shownSides: number | undefined;
  /**
   * The edge between the sides: a row pinned to the top of the scroll, and in it the edge's grip,
   * a `splitter` as every edge is.
   */
  readonly #seam = document.createElement('div');
  readonly #grip = document.createElement('div');
  /** Stops the drag of the edge between the sides under way, if one: it then cancels. */
  #seamDrag: (() => void) | undefined;
  /** Whether the last press in the view was on the edge between the sides: its clicks are the edge's. */
  #seamPressed = false;
  /** Half the width of the edge's grip, `lo-splitter-w`, once read. */
  #gripHalf: number | undefined;
  /**
   * Where the pointer last was over the view, and the buttons held then, to see what's under the
   * edge as the code scrolls or the view draws anew under it.
   */
  #pointer: { x: number; y: number; buttons: number } | undefined;
  /** Stops drawing the edge between the sides pressed, as a key that moved it does, while it is. */
  #unpress: (() => void) | undefined;

  constructor(parent: HTMLElement, init: DiffInit, on: DiffEvents) {
    installVim();
    this.#on = on;
    this.#nonce = init.nonce;
    this.#ids = init.files.map((file) => file.id);
    this.#index = new Map(this.#ids.map((id, index) => [id, index]));
    if (this.#index.size !== this.#ids.length) throw new Error('Two files have the same id.');
    this.#files = init.files.map(viewFile);
    this.#renderProblem = init.renderProblem;
    this.#renderNotes = init.renderNotes;
    this.#files.forEach((_, file) => this.#takeProblem(file));
    this.#lines = init.files.map((file, index) => {
      if (file.coming) this.#coming.add(index);
      if (keptOut(file) || !file.lines) return { old: [], new: [] };
      this.#loaded.add(index);
      return file.lines;
    });
    init.files.forEach((file, index) => {
      if (file.collapsed || file.skip === 'generated') this.#closed.add(index);
    });
    this.#layout = new Layout(
      init.files.map((file, index) => ({ path: file.path, ...this.#lines[index]! })),
    );
    // Diffs and highlighting known already are drawn with the rest, not a file at a time after.
    this.#diffs = init.files.map((file, index) =>
      this.#loaded.has(index) ? file.diff : undefined,
    );
    this.#triples = init.files.map((file, index) =>
      this.#loaded.has(index) ? { ...file.tokens } : {},
    );
    this.#tokens = init.files.map((_, index) => {
      const lines = this.#lines[index]!;
      const triples = this.#triples[index]!;
      return {
        old: triples.old && { tokens: triples.old, starts: lineStarts(lines.old) },
        new: triples.new && { tokens: triples.new, starts: lineStarts(lines.new) },
      };
    });
    this.#open = init.files.map(({ opened }) => opened?.lines ?? []);
    for (const [index, { opened }] of init.files.entries()) {
      if (opened?.whole) this.#whole.add(index);
    }
    this.#gaps = init.files.map((file) => file.gaps ?? []);
    this.#threads = init.files.map(() => new Map());
    this.#wanted = init.files.map(() => new Map());
    // Its observer comes before the spacer pass's, so a thread's change is set up for the pass.
    this.#hosts = new Threads((entries) => this.#resized(entries));
    this.#hosts.lands = (host) => this.#lands(host);
    this.#keep = init.files.map(() => ({ old: new Set<number>(), new: new Set<number>() }));
    this.#boxLines = init.files.map(() => ({ old: new Set<number>(), new: new Set<number>() }));
    this.#noteLines = init.files.map(() => ({ old: new Set<number>(), new: new Set<number>() }));
    this.#peekLines = init.files.map(() => ({ old: new Set<number>(), new: new Set<number>() }));
    this.#rows = init.files.map((_, index) => this.#rowsOf(index));

    this.dom = document.createElement('div');
    this.dom.className = 'lo-diffview';
    this.dom.setAttribute(SCOPE_ATTRIBUTE, 'diff');
    this.#mode = init.threads ?? 'between';
    this.dom.classList.toggle('is-beside', this.#mode === 'beside');
    if (init.note) {
      const tone = init.note.tone === 'plain' ? '' : ` lo-diffnote--${init.note.tone}`;
      const note = document.createElement('div');
      note.className = `lo-diffnote${tone}`;
      note.textContent = init.note.text;
      this.dom.append(note);
    }
    // The edge between the sides, first, so the row it's pinned in starts at the scroll's top.
    this.#seam.className = 'lo-diffseam';
    this.#seam.hidden = true;
    this.#grip.className = 'splitter';
    this.#grip.setAttribute('role', 'separator');
    this.#grip.setAttribute('aria-orientation', 'vertical');
    this.#grip.setAttribute('aria-label', 'Resize sides');
    this.#grip.dataset.loSplitter = 'edge';
    this.#grip.dataset.grows = 'end';
    this.#seam.append(this.#grip);
    this.dom.prepend(this.#seam);
    const sides = init.sides !== undefined && Number.isFinite(init.sides) ? init.sides : undefined;
    this.#sides = sides;
    this.#shownSides = sides;
    if (sides !== undefined) this.dom.style.setProperty('--lo-sides', String(sides));
    parent.append(this.dom);
    // Before the editors, whose first drawing reads what the lanes' and headers' marks show.
    this.#beside = new Beside(this.#besideHost());
    const make = (side: Side): EditorView =>
      new EditorView({
        parent: this.dom,
        state: EditorState.create({
          doc: this.#layout.text[side],
          extensions: this.#extensions(side),
        }),
      });
    this.views = { old: make('old'), new: make('new') };
    this.dom.insertBefore(this.#pin.dom, this.views.old.dom);
    this.#sizes = {
      old: new ThreadSizes(this.views.old.contentDOM),
      new: new ThreadSizes(this.views.new.contentDOM),
    };
    this.#aligner = new Aligner(
      this.views,
      this.#layout,
      (file) => this.#rows[file]!,
      this.dom,
      () => {
        const read = this.#reading(null);
        return read && read.pane !== 'inline' ? { side: read.pane, pos: read.pos } : undefined;
      },
      () => this.#ownScroll,
    );
    // What the wheel asks the scroll to do, for `movement()`.
    this.dom.addEventListener(
      'wheel',
      (event) => {
        const line = this.views.new.defaultLineHeight;
        const page = this.dom.clientHeight;
        const scale = event.deltaMode === 1 ? line : event.deltaMode === 2 ? page : 1;
        const room = this.dom.scrollHeight - this.dom.clientHeight;
        const top = this.dom.scrollTop;
        // The scroll can't go past either end.
        this.#asked += Math.max(-top, Math.min(room - top, event.deltaY * scale));
      },
      { passive: true },
    );
    // A scroll of the box as the view goes is heard once its editors have: these all stop first.
    const scrolls = { passive: true, signal: this.#gone.signal } as const;
    this.dom.addEventListener('scroll', this.#watchFile, scrolls);
    // When the box moves on the page, as a banner over it comes or goes, what's on screen stays
    // put: the scroll takes the move, as far as it can. At the very top it can't, and the first
    // file follows the box: it takes the room a banner leaves. That's from the first frame it's
    // seen in: until then, its place is wherever it's laid out.
    this.#placed = this.#contentTop();
    this.#scrolled = this.dom.scrollTop;
    this.#boxHeight = this.dom.clientHeight;
    if (!init.hidden) this.#holdFirst();
    this.dom.addEventListener('scroll', this.#placeChosen, scrolls);
    this.dom.addEventListener('scroll', this.#trimRoom, scrolls);
    for (const type of INPUT) {
      this.dom.addEventListener(type, this.#letGo, { passive: true, capture: true });
    }
    this.#boxWatch = new ResizeObserver(this.#keepPlace);
    // The box itself, not what's inside its padding, which is the room after the last file.
    this.#boxWatch.observe(this.dom, { box: 'border-box' });
    // What the end loses on screen, as a box or a thread under the last lines shrinks or closes,
    // stays as room there, which goes as it leaves the screen, as the room a jump makes does.
    this.#stops.push(keepEnd(this.dom));
    this.dom.addEventListener('contextmenu', (event) => this.#contextMenu(event));
    // The edge between the sides never takes the pointer itself: the view finds a press, a
    // double-click or the pointer on its grip, over code, before anything under it hears them, and
    // whatever else is drawn there gets them as if it weren't.
    this.dom.addEventListener('pointerdown', this.#pressSeam, { capture: true });
    this.dom.addEventListener('click', this.#clickSeam, { capture: true });
    this.dom.addEventListener('dblclick', this.#resetSeam, { capture: true });
    this.dom.addEventListener('pointermove', this.#followSeam, { passive: true, capture: true });
    this.dom.addEventListener('pointerup', this.#followSeam, { passive: true, capture: true });
    this.dom.addEventListener('pointerleave', this.#leaveSeam, { passive: true });
    this.dom.addEventListener('scroll', this.#seamScrolled, scrolls);
    // The view's own controls: the viewed ball in a file's header, and a line's gutter, which the
    // `+` is in.
    this.#plus = new Plus(this.#plusHost(), this.#pressPlus);
    // An end of an open box's bracket drags, and its click does nothing.
    this.dom.addEventListener('pointerdown', this.#pressHandle);
    this.#handleTips = new HandleTips(this.dom);
    this.#stops.push(() => this.#handleTips.destroy());
    this.dom.addEventListener('click', this.#runControl);
    this.dom.addEventListener('click', this.#openMore);
    // Beside lines, a thread's mark previews its popover as the pointer rests on it, and pins it.
    // Across a lane's cell, the mark it's on is the stem nearest it, which a move can change.
    this.dom.addEventListener('pointerover', this.#hoverMark, { passive: true });
    this.dom.addEventListener('pointermove', this.#hoverMark, { passive: true });
    this.dom.addEventListener('pointerleave', this.#hoverMark, { passive: true });
    this.dom.addEventListener('click', this.#clickMark);
    // The range the pointer is on lights at once, and focus going into a popover's card or a box,
    // or out, changes what's lit.
    // What's under a still pointer changes as the view scrolls under it, which no move tells.
    this.dom.addEventListener('pointerover', this.#pointRange, { passive: true });
    this.dom.addEventListener('pointermove', this.#pointRange, { passive: true });
    this.dom.addEventListener('pointerleave', this.#pointRange, { passive: true });
    this.dom.addEventListener('focusin', this.#focusRelight);
    this.dom.addEventListener('focusout', this.#focusRelight);
    this.dom.addEventListener('mouseover', this.#hoverRow, { passive: true });
    this.dom.addEventListener('mouseleave', this.#hoverRow, { passive: true });
    this.dom.addEventListener('mousemove', this.#halveFold, { passive: true });
    // A box editing a comment goes in its place in the card, once the card has drawn the slot.
    this.dom.addEventListener(EDIT_SLOT_EVENT, this.#placeEdits);
    // Focus coming to the code, or leaving it, changes whose the keys are.
    const refocused = (): void =>
      queueMicrotask(() => {
        if (this.dom.isConnected) this.#markKeyed();
      });
    this.dom.addEventListener('focusin', refocused);
    this.dom.addEventListener('focusout', refocused);
    const win = this.dom.ownerDocument.defaultView;
    // Anywhere in the window: a jump that goes on moves more than this view, as the threads panel,
    // whose keys act on the thread the reader went to there since.
    const moves = { passive: true, capture: true, signal: this.#gone.signal } as const;
    // VoiceOver's press makes a mouse down, and no pointer down.
    for (const type of [...INPUT, 'mousedown']) win?.addEventListener(type, this.#moveOn, moves);
    this.#stops.push(tips(this.dom, (control) => this.#tipOf(control)));
    this.dom.addEventListener('keydown', this.#escape, { capture: true });
    this.dom.addEventListener('scroll', this.#letNotesGo, scrolls);
    this.dom.addEventListener('scroll', this.#noteInlineTop, scrolls);
    // `KEY_EVENT` comes before `#escape` hears the key, and `#afterInput` waits for the input to be
    // handled, so `Esc` closes the note the reader sees.
    for (const type of ['wheel', KEY_EVENT, 'click'] as const) {
      this.dom.addEventListener(type, this.#afterInput, { passive: true, capture: true });
    }
    this.dom.addEventListener('mousedown', this.#followMove);
    this.dom.addEventListener('click', this.#followMove);
    const { rested } = on;
    if (rested) this.#stops.push(watchRests(this.dom, (event) => this.#wordAt(event), rested));
    for (const type of ['pointerdown', KEY_EVENT] as const) {
      this.dom.addEventListener(type, this.#touched, { capture: true });
    }
    for (const side of ['old', 'new'] as const) {
      const view = this.views[side];
      this.#addEditor(side, view);
      view.dispatch({ effects: StateEffect.appendConfig.of(this.#aligner.plugin()) });
      const ranges = init.files.flatMap((_, index) => this.#blocks(side, index));
      view.dispatch({ effects: setFile.of({ file: -1, from: 0, to: 0, decorations: ranges }) });
    }
    this.#stops.push(setScopeSource(this.dom, this));
    setVimKeys(init.vimKeys);
    // A face that loads later, such as a script's subset when its first character shows, changes
    // the width of text, and so where lines wrap: measure again.
    document.fonts.addEventListener('loadingdone', this.#measure);
    // Drawn inline from the start, as asked or with too little room, it takes no focus: only a
    // reader's change of layout does.
    this.#chosen = init.layout;
    this.#tight = init.tight ?? init.layout;
    this.#takeRoom(true);
    if (this.#fitted() === 'inline') this.#drawLayout('inline');
    this.#watchFile();

    this.probe = new ViewProbe({
      misalignment: () => this.#misalignment(),
      movement: () => this.#movement(),
      passStats: () => this.#aligner.stats,
      spacers: () => this.#aligner.spacers,
      layout: () => this.#pane,
      cursor: () => this.#cursorReading(),
      spotAt: (y) => this.#spotAt(y),
      spotTop: (spot) => this.#spotTop(spot),
      spotBottom: (spot) => this.#spotBottom(spot),
    });
  }

  /**
   * The line `scrollTo` or `keepStill` is putting back where it goes, until it's there or the
   * reader moves.
   */
  #holding: Viewport | undefined;
  /**
   * Where on the page the line `#holding` names goes, which stays put as the box moves, as when a
   * banner over it comes or goes.
   */
  #holdingAt = 0;
  /**
   * The line a jump put at the top of the screen, where on the page it is to be, and how far above
   * the screen's top the jump put it, until the reader moves on. Held, it gets room after the last
   * file when it's too near the end to come there otherwise. As the box moves down, as when a
   * banner comes over it, the line goes down with it, never under the banner; as the box moves
   * back up, the line stays where it is on the page, as everything does. The room is `most` pixels
   * at most.
   */
  #jumped: { at: Spot; page: number; offset: number; most: number } | undefined;
  /** Whether a jump's line has yet to come on screen, as it does as the editor next measures. */
  #bringing = false;
  /** Counts the lines put back, so only the latest is held. */
  #holds = 0;
  /**
   * Until when a line put back stays the one at the top, though it's settled: the next change
   * then holds it where it was put, not where rounding the scroll left it, so many changes in a
   * row don't walk it away a fraction of a pixel at a time.
   */
  #holdEnds = 0;
  /** The scroll, and the view's own, as the line held was last put back, to tell the reader's since. */
  #heldFrom = { scroll: 0, own: 0 };
  /** The scroll when the line held last settled, to tell a scroll since that the view didn't make. */
  #heldScroll = 0;
  /**
   * Inline, what the view puts back where it was once the editor's text changes width and its lines
   * wrap anew, as the spacer pass does side by side: a jump's line, or else the line the reader was
   * at, or else the first line that starts on screen, as the view last settled.
   */
  #inlineTop: InlineTop | undefined;
  /**
   * How far the view has scrolled the box itself in all, and the editor as it measured, to keep
   * what's on screen in place: the rest of what the scroll moved is the reader's, or a script's.
   */
  #ownScroll = 0;
  /** The scroll as an editor started taking what it measured, until it's done. */
  #editorScroll: number | undefined;
  /** The scroll as an editor started to bring a range on screen, until it's done. */
  #intoViewFrom: number | undefined;
  /** Whether `#noteInlineTop` is to run once the editor's update is done. */
  #noting = false;

  /** The reader moves: what's at the top is theirs to choose again. */
  readonly #letGo = (event: Event): void => {
    // The input acts on what they see: what the text changing width moved goes back first, and so
    // does a line the view has yet to put back, as in the frame a file's lines land over it.
    this.#unwrap();
    this.#settleHeld(event.type === 'wheel');
    // What they act on is where it is now, wherever its box was going.
    if (this.#seen === 'next' || this.#seen === 'settling') {
      this.#seen = 'yes';
      this.#takePlace();
    }
    this.#holding = undefined;
    this.#jumped = undefined;
    // What changes while the input is handled is the reader's doing.
    this.#hearing = true;
    setTimeout(() => {
      this.#hearing = false;
    });
  };

  /**
   * The reader's input, here or elsewhere in the window: what waits for lines on their way doesn't
   * now. The key again adds to the jumps that waited, with a count typed before it or not, and any
   * other input drops them.
   */
  readonly #moveOn = (): void => {
    const short = this.#short;
    if (short && !this.#aimed && vimCount(this.#viewOf(this.#activePane())) === undefined) {
      this.#short = { ...short, count: 0 };
    }
    this.#dropWaits();
  };

  /** The reader's key, click or wheel is being handled. */
  #hearing = false;

  /**
   * Room after the last file, as the box's padding, which a jump makes so a line near the end
   * comes to the top as it would anywhere else. It goes as it leaves the screen, which moves
   * nothing on it. Padding, not an element, so the editors stay the box's last children.
   */
  #roomHeight = 0;
  /** Where the content's top was on the page when the reader last put it there. */
  #placed = 0;
  /** The scroll `#placed` counts, to take only what the scroll moved since. */
  #scrolled = 0;
  /** The box's height when its place was last kept, to tell a box that grew. */
  #boxHeight = 0;
  readonly #boxWatch: ResizeObserver;

  /**
   * Whether the view has been seen, from the first frame it's on screen in, or that frame is to
   * come: until then a box that moves, as a banner over it goes, moves nothing anyone saw. First
   * seen while its box is on the move, as under a banner still opening, it's `settling` until the
   * box is still or the reader does something: its place is where the move ends, not where one
   * frame of it showed it, which a scroll of a pixel or two would otherwise hold it to.
   */
  #seen: 'no' | 'next' | 'settling' | 'yes' = 'no';
  #seenFrame = 0;

  seen(): void {
    // The window changed width while it was out of sight, not under the reader's hand.
    if (window.innerWidth !== this.#window) this.#fitLayout(true, () => this.#refitLayout());
    this.#holdFirst();
  }

  /** Its place on the page is where it is in the next frame, the first it's seen in. */
  #holdFirst(): void {
    if (this.#seen !== 'no') return;
    this.#seen = 'next';
    // Where the content is in that frame is its place, taken before the frame's resizes are told,
    // so a box that moved before then isn't made up for.
    this.#seenFrame = requestAnimationFrame(() => {
      if (this.#seen !== 'next') return;
      this.#seen = 'settling';
      this.#takePlace();
      this.#followBox(this.dom.getBoundingClientRect(), 0);
    });
  }

  /** The content's place is where it is now. */
  #takePlace(): void {
    this.#placed = this.#contentTop();
    this.#scrolled = this.dom.scrollTop;
    this.#boxHeight = this.dom.clientHeight;
  }

  /**
   * Follows the box frame by frame from where it was `last`, until it's been where it is for
   * {@link STILL_FRAMES} frames: from then its place is kept.
   */
  #followBox(last: DOMRect, still: number): void {
    this.#seenFrame = requestAnimationFrame(() => {
      if (this.#seen !== 'settling') return;
      const now = this.dom.getBoundingClientRect();
      const same =
        Math.abs(now.top - last.top) < STILL_WITHIN &&
        Math.abs(now.height - last.height) < STILL_WITHIN;
      this.#takePlace();
      if (same && still + 1 >= STILL_FRAMES) this.#seen = 'yes';
      else this.#followBox(now, same ? still + 1 : 0);
    });
  }

  /** Where the content's top is on the page now. */
  #contentTop(): number {
    return this.dom.getBoundingClientRect().top - this.dom.scrollTop;
  }

  /**
   * The scroll moved, by the reader or the view: the content is meant to be as far from where it
   * was. Only the scroll counts, not where the box is: a box that moved in the same frame, before
   * it could be made up for, would otherwise be taken as where the content belongs.
   */
  readonly #placeChosen = (): void => {
    const now = this.dom.scrollTop;
    const end = this.dom.scrollHeight - this.dom.clientHeight;
    // Pulled back to the end as the box grew and left less to scroll: the browser's doing, which
    // the content's place doesn't follow, so the box's move puts it back if there's room. A pull
    // as the content shrank, as files above close, is where the content is now, as any scroll.
    const pulled =
      this.dom.clientHeight > this.#boxHeight + 0.5 && now < this.#scrolled && now >= end - 0.5;
    if (!pulled) this.#placed -= now - this.#scrolled;
    this.#scrolled = now;
  };

  /**
   * The box moved or changed size, as when a banner over it comes or goes: the content goes back
   * where it was on the page, by scrolling. A box that moved up further than the scroll can go
   * back, as a banner that leaves while the diff is at its top, takes the content with it: the
   * first file takes the room, and no blank band is left over it. A box that moved down, as a
   * banner comes, takes the content with it where keeping it still would put the cursor's row
   * out of the box's top, as the first file's header at the top would go: the scroll stays.
   */
  readonly #keepPlace = (): void => {
    this.#fitLayout(false, () => this.#refitLayout());
    this.#reach();
    this.#drawSeam();
    // A scroll whose event hasn't come yet is the reader's, or the view's, not the box's.
    this.#placeChosen();
    this.#boxHeight = this.dom.clientHeight;
    // Not seen yet, or seen on a box still on the move, it's where it's laid out.
    if (this.#seen !== 'yes') this.#placed = this.#contentTop();
    const moved = this.#contentTop() - this.#placed;
    const follows = this.#hidesCursor(moved);
    // Gone down with the box, its place is there: the box's next move makes up for its own alone.
    if (follows) this.#placed = this.#contentTop();
    const kept = Math.abs(moved) >= 0.5 && !follows;
    // The scroll stops at the top: what it can't take of a move up, the content goes up with.
    if (kept) this.#scrollBy(Math.max(moved, -this.dom.scrollTop));
    // A jump's line goes where it belongs after, as after the browser pulled the scroll back to
    // the end as the box grew, which leaves the content where it was.
    const jumped = this.#keepJumped();
    // Inline, a box that changed width has wrapped the lines anew: the line at the top goes back.
    this.#noteInlineTop();
    if (!jumped && !kept) return;
    this.#scrolled = this.dom.scrollTop;
    // The scroll goes by whole pixels, or halves, which can leave the content a fraction from where
    // it's meant to be: that place stays, so the next move makes up for it rather than adding to
    // it. A scroll that couldn't go as far, at either end, leaves the content where it is now.
    if (Math.abs(this.#contentTop() - this.#placed) >= 1) this.#placed = this.#contentTop();
    // What's on screen is where it is now, for the pass that lines the columns up.
    this.#aligner.anchorHere();
    this.#trimRoom();
  };

  /**
   * Whether scrolling down by `by` pixels would take the cursor's row, on screen now, up out of the
   * box's top.
   */
  #hidesCursor(by: number): boolean {
    if (by <= 0) return false;
    const pane = this.#panes().includes(this.#lastPane) ? this.#lastPane : this.#activePane();
    const view = this.#viewOf(pane);
    const top = view.documentTop + view.lineBlockAt(view.state.selection.main.head).top;
    const box = this.dom.getBoundingClientRect();
    return top >= box.top && top < box.bottom && top - by < box.top;
  }

  /** Scrolls the box by `by` pixels, a scroll of the view's own. */
  #scrollBy(by: number): void {
    const before = this.dom.scrollTop;
    this.dom.scrollTop = before + by;
    this.#ownScroll += this.dom.scrollTop - before;
  }

  /**
   * Scrolls the box by `by` pixels to show what opened under a line, as a thread's popover: what's
   * on screen moves with it, and a line the view holds where a jump put it goes along.
   */
  #scrollOn(by: number): void {
    const held = this.#heldTop();
    const jumped = this.#jumped !== undefined;
    this.dom.scrollTop += by;
    if (held) this.#hold({ at: held.at, offset: held.offset + by }, jumped);
  }

  #setRoom(height: number): void {
    this.#roomHeight = Math.max(0, height);
    this.dom.style.paddingBottom = this.#roomHeight > 0 ? `${this.#roomHeight}px` : '';
  }

  /**
   * Makes room after the last file for the scroll to go `by` pixels further down, if it needs it,
   * as far as what `#jumped` says allows.
   */
  #makeRoom(by: number): void {
    const short = this.dom.scrollTop + by - (this.dom.scrollHeight - this.dom.clientHeight);
    const most = this.#jumped?.most ?? Infinity;
    if (short > 0) this.#setRoom(Math.min(most, this.#roomHeight + Math.ceil(short)));
  }

  /** Takes away the room after the last file that's below the screen, as the reader leaves it. */
  readonly #trimRoom = (): void => {
    if (this.#roomHeight === 0) return;
    // The scroll's end is the room's, this far below the screen.
    const below = this.dom.scrollHeight - this.dom.clientHeight - this.dom.scrollTop;
    const shown = Math.ceil(Math.max(0, this.#roomHeight - below));
    if (shown < this.#roomHeight) this.#setRoom(shown);
  };

  readonly #measure = (): void => {
    for (const view of this.#editors()) view.requestMeasure();
  };

  // Data -------------------------------------------------------------------------------------

  setDiff(id: string, diff: FileDiff): void {
    const file = this.#fileOf(id);
    this.#diffs[file] = diff;
    const inline = this.#inline ? this.#replaceInline(file) : [];
    // A range across the sides lines up by the diff's rows, and inline, the file has new lines.
    if (this.#hasMarks(file)) this.#laneDirty.add(file);
    this.#refresh(file, [tokensChanged.of(null)], { inline });
  }

  setPartial(partial: boolean): void {
    if (this.#partial === partial) return;
    this.#partial = partial;
    this.#findAgain();
  }

  setMoves(moves: readonly MovedCode[]): void {
    const before = movesByFile(this.#moves);
    this.#moves = moves.flatMap((move) => this.#movedBlock(move) ?? []);
    const after = movesByFile(this.#moves);
    // Only the files whose moves changed are drawn again: a pull request's moves come all at once.
    const files = new Set([...before.keys(), ...after.keys()]);
    this.#refreshAll([...files].filter((file) => before.get(file) !== after.get(file)));
  }

  setTokens(id: string, side: Side, triples: Uint32Array): void {
    const file = this.#fileOf(id);
    this.#triples[file]![side] = triples;
    this.#tokens[file]![side] = { tokens: triples, starts: lineStarts(this.#lines[file]![side]) };
    // A file not drawn yet, or off screen, takes its highlighting when it's drawn.
    if (this.#noteOf(file)) return;
    for (const pane of this.#lanePanes()) {
      const view = this.#viewOf(pane);
      const { from, to } = this.#fileSpan(pane, file, view.state.doc);
      const { viewport } = view;
      if (from > viewport.to || to < viewport.from) continue;
      view.dispatch({ effects: tokensChanged.of(null) });
    }
  }

  keepsShape(
    id: string,
    lines: { old: readonly string[]; new: readonly string[] },
    diff: FileDiff,
  ): boolean {
    const file = this.#fileOf(id);
    const note = this.#noteOf(file);
    // Closed, it stays one block, whatever its lines.
    if (note === 'closed') return true;
    if (note || !this.#loaded.has(file)) return false;
    const keep = this.#keep[file]!;
    const open = this.#whole.has(file)
      ? wholeOpen(this.#open[file]!, diff, keep, [])
      : this.#open[file];
    const next = fileRows(
      { header: 0, count: lines.old.length },
      { header: 0, count: lines.new.length },
      { kind: 'diff', diff, keep, open, gaps: [] },
    );
    return sameShape(this.#rows[file]!, next);
  }

  setWaiting(
    id: string,
    lines: { old: readonly string[]; new: readonly string[] },
    diff: FileDiff,
  ): void {
    const file = this.#fileOf(id);
    this.#later.set(file, { lines, diff });
    if (this.#gaps[file]!.length > 0) this.#refresh(file);
  }

  setSkip(id: string, skip: 'binary' | 'large' | 'empty'): void {
    const file = this.#fileOf(id);
    if (!this.#coming.delete(file)) return;
    this.#closed.delete(file);
    this.#files[file] = {
      ...this.#files[file]!,
      skipped: skip === 'large' ? 'too-large' : skip,
    };
    this.#refresh(file);
    this.#goAimed([file]);
    this.#searchOn([file]);
  }

  loadFailed(id: string, failure: ReadFailure = {}): void {
    const file = this.#fileOf(id);
    if (!this.#loading.delete(file) && !this.#coming.delete(file)) return;
    this.#rereading.delete(file);
    this.#failed.set(file, failure);
    this.#takeProblem(file);
    this.#refresh(file);
    // A jump that waited at its header stays there, where it says so.
    if (this.#short?.file === file) this.#short = undefined;
    if (this.#aimed?.file === file) this.#aimed = undefined;
    this.#searchOn([file]);
  }

  foldOf(id: string): FileFold | undefined {
    const file = this.#fileOf(id);
    switch (this.#noteOf(file)) {
      case undefined:
        return 'collapse';
      case 'closed':
        return 'expand';
      case 'too-large':
      case 'failed':
        return 'show';
      case 'loading':
        // One on its way closes, and opens once it's in, as any other.
        return this.#coming.has(file) ? 'collapse' : undefined;
      case 'binary':
      case 'empty':
      case 'pending':
      case 'showing':
        return undefined;
      default:
        throw new Error('A note Lo doesn’t know.');
    }
  }

  setHeader(id: string, header: FileHeader): void {
    const file = this.#fileOf(id);
    this.#files[file] = { ...this.#files[file]!, header };
    this.#takeProblem(file);
    this.#refresh(file);
    this.#watchFile();
  }

  setLayout(
    layout: DiffLayout,
    options: { readonly focus?: boolean; readonly tight?: DiffLayout | undefined } = {},
  ): void {
    const tight = options.tight ?? layout;
    // Measured again only for something else to draw: it's asked for as it's first drawn, too.
    if (layout === this.#chosen && tight === this.#tight) return;
    this.#chosen = layout;
    this.#tight = tight;
    this.#fitLayout(true, () => {
      // A cursor a key just moved comes on screen first: that's where the reader is.
      this.#measured();
      this.#refitLayout();
      if ((options.focus ?? true) && !this.#hasFocus()) this.#focusPane();
    });
  }

  get room(): SideRoom {
    return this.#room;
  }

  /** The layout to draw: the one asked for in the room the box has, inline with room for none. */
  #fitted(): DiffLayout {
    if (this.#room === 'none') return 'inline';
    return this.#room === 'tight' ? this.#tight : this.#chosen;
  }

  /**
   * The box's room for two sides. Its whole width counts, a scrollbar's too, so one coming or going
   * as the layout changes can't change it back. Nothing while it's out of sight.
   */
  #roomNow(): SideRoom | undefined {
    const width = this.dom.offsetWidth;
    return width > 0 ? sideRoom(width) : undefined;
  }

  /**
   * Measures the box's room. Less counts at once. More, while an edge is dragged or the window is
   * changing width, waits until that's let go, or the window has kept its width for a while: dragged
   * back and forth over a width the layout changes at, it would change each time. `anew`, nothing
   * waits.
   */
  #takeRoom(anew: boolean): void {
    const room = this.#roomNow();
    if (room === undefined) return;
    const resized = window.innerWidth !== this.#window;
    this.#window = window.innerWidth;
    if (anew || resized) {
      clearTimeout(this.#windowWait);
      this.#windowWait = undefined;
    }
    if (resized && !anew) {
      this.#windowWait = setTimeout(() => {
        this.#windowWait = undefined;
        this.#keepPlace();
      }, WINDOW_STILL);
    }
    if (!anew && ROOMS.indexOf(room) > ROOMS.indexOf(this.#room)) {
      if (this.#windowWait !== undefined) return;
      if (resizing(this.dom.ownerDocument)) {
        this.#edgeWait ??= onceLetGo(() => {
          this.#edgeWait = undefined;
          this.#keepPlace();
        });
        return;
      }
    }
    this.#room = room;
  }

  /**
   * As the box changes width, or the reader another layout: `draw` draws the one asked for in the
   * room the box has (`#takeRoom`), if that's another, which `roomed` tells the caller. What was
   * asked for in the others stays.
   */
  #fitLayout(anew: boolean, draw: () => void): void {
    const was = this.#room;
    this.#takeRoom(anew);
    const fits = this.#fitted() === this.#pane;
    if (!fits) draw();
    if (!fits || this.#room !== was) this.#on.roomed?.(this.#room);
  }

  setSides(given: number | undefined): void {
    // A share that isn't a number is none.
    const share = given !== undefined && Number.isFinite(given) ? given : undefined;
    if (share === this.#sides) return;
    this.#sides = share;
    // A drag under way draws its own until it ends, and then what's kept.
    if (this.#seamDrag) return;
    this.#resizeSides(() => this.#drawSides(share));
  }

  sideEdge(): SideEdge | undefined {
    if (this.#pane !== 'split') return undefined;
    const room = this.dom.clientWidth;
    const { old, edge } = fitSides(this.#sides, room);
    if (!edge) return undefined;
    const side = this.#activePane() === 'old' ? 'old' : 'new';
    const width = side === 'old' ? old : room - old;
    return { side, width, min: edge.min, max: edge.max, room };
  }

  pressSides(): void {
    if (this.#unpress) return;
    const grip = this.#grip;
    grip.setAttribute('data-stepped', '');
    const ends = ['keyup', 'pointermove', 'blur'] as const;
    const end = (): void => {
      grip.removeAttribute('data-stepped');
      for (const type of ends) window.removeEventListener(type, end, true);
      this.#unpress = undefined;
    };
    for (const type of ends) window.addEventListener(type, end, true);
    this.#unpress = end;
  }

  setThreads(
    threads: readonly ThreadView[],
    render: RenderThread,
    options: { readonly now?: boolean; readonly popover?: RenderPopover } = {},
  ): void {
    this.#hosts.render = render;
    this.#given = { threads, render };
    if (options.popover) this.#beside.render = options.popover;
    const renamed = this.#rename(threads);
    if (this.#mode === 'beside') {
      this.#placeBeside(threads, options.now, false, renamed);
      return;
    }
    // What comes under the line of a comment box, open or closed since, is the reader's doing,
    // as when they sent it: it comes now, and grows. It came with no input, though, so what's on
    // screen stays where it is.
    const theirs = this.#readerLines();
    const changed = new Set<string>();
    const marked = new Set<number>(renamed);
    const next: FileThreads[] = this.#ids.map(() => new Map());
    const given = new Set<string>();
    for (const thread of threads) {
      const file = this.#index.get(thread.at.file);
      const { side, line } = placeOf(thread.at);
      if (file === undefined || ('line' in thread.at && line < 1) || given.has(thread.id)) continue;
      given.add(thread.id);
      const key = `${side}:${line}`;
      if (this.#hosts.take(thread, theirs.has(waitKey(file, key)))) changed.add(waitKey(file, key));
      const there = next[file]!.get(key);
      if (there) there.push(thread);
      else next[file]!.set(key, [thread]);
    }
    this.#wanted = next;
    /** Whether one came inside a fold on screen. */
    let come = false;
    // A line whose threads are others waits for them; one off screen takes them now, and so does one
    // inside a fold, whose row says so.
    next.forEach((byPlace, file) => {
      const drawn = this.#threads[file]!;
      for (const key of new Set([...drawn.keys(), ...byPlace.keys()])) {
        const wanted = byPlace.get(key);
        const each = waitKey(file, key);
        if (!sameIds(drawn.get(key), wanted)) {
          changed.add(each);
          if (this.#comesCovered(file, key, wanted, options.now)) {
            come ||= wanted !== undefined;
            this.#waiting.delete(each);
            if (wanted) drawn.set(key, wanted);
            else drawn.delete(key);
            marked.add(file);
          } else this.#waiting.add(each);
          continue;
        }
        this.#waiting.delete(each);
        if (!wanted) continue;
        // The same threads, saying something else of themselves: their marks change, and a
        // file's own, its header's bubble.
        if (!sameMarks(drawn.get(key), wanted)) {
          this.#laneDirty.add(file);
          if (key === 'new:0' || this.#covered.has(each)) marked.add(file);
        }
        drawn.set(key, wanted);
      }
    });
    // A closed box's line, or a thread's the reader wrote to, is theirs until what they sent comes.
    for (const each of changed) {
      this.#boxClosed.delete(each);
      this.#claimed.delete(each);
    }
    const now = this.#freeLines((file, key) => theirs.has(waitKey(file, key)));
    if (now[0]) this.#keepUnasked(() => this.#showLines(now));
    this.#letThreadsGo(options.now ? 'all' : 'off', true);
    this.#markArrived(come);
    this.#dropThreads();
    this.#markKeyed();
    // Their marks, with what the threads say of themselves now: no line moves.
    this.#refreshAll([...marked]);
    this.#redrawLanes([...this.#laneDirty]);
    this.#relight();
  }

  /**
   * The threads drawn that `threads` gives another id go by it from now on, wherever the view tells
   * one by its id: each stays the thread it was, its card, its mark and the keyboard on it. Hands
   * back the files one of whose own threads did, whose headers draw them.
   */
  #rename(threads: readonly ThreadView[]): ReadonlySet<number> {
    const files = new Set<number>();
    const names = newNames(
      threads,
      (id) =>
        this.#hosts.get(id) !== undefined ||
        this.#threads.some((_, file) => this.#drawnKey(file, id) !== undefined),
    );
    if (names.size === 0) return files;
    this.#hosts.rename(names);
    this.#threads.forEach((byPlace, file) => {
      for (const [key, drawn] of byPlace) {
        if (!drawn.some((thread) => names.has(thread.id))) continue;
        byPlace.set(key, named(drawn, names));
        // Its marks are drawn again, as they were but for the id.
        this.#laneDirty.add(file);
        if (key === 'new:0') files.add(file);
      }
    });
    const landed = this.#landed;
    if (landed) this.#landed = { ...landed, thread: names.get(landed.thread) ?? landed.thread };
    const walk = this.#walk;
    if (walk) this.#walk = { ...walk, thread: names.get(walk.thread) ?? walk.thread };
    if (this.#keyed !== undefined) this.#keyed = names.get(this.#keyed) ?? this.#keyed;
    this.#keyLit = rangeNamed(this.#keyLit, names);
    this.#pointed = rangeNamed(this.#pointed, names);
    this.#beside.rename(names);
    return files;
  }

  /**
   * Beside lines, each line takes its threads at once, as nothing in the flow moves for them: their
   * marks change, and fade in where they're new. A line that comes out of a fold as a thread comes
   * to it leaves what's on screen where it is: a fold on screen stays closed, unless they come all
   * at once, `now`. `switching` to this mode, the caller draws every file again, and nothing fades
   * in. The headers of files `renamed` draw their threads by other ids.
   */
  #placeBeside(
    threads: readonly ThreadView[],
    now = false,
    switching = false,
    renamed: ReadonlySet<number> = new Set(),
  ): void {
    const next: FileThreads[] = this.#ids.map(() => new Map());
    const given = new Set<string>();
    for (const thread of threads) {
      const file = this.#index.get(thread.at.file);
      const { side, line } = placeOf(thread.at);
      if (file === undefined || ('line' in thread.at && line < 1) || given.has(thread.id)) continue;
      given.add(thread.id);
      const key = `${side}:${line}`;
      const there = next[file]!.get(key);
      if (there) there.push(thread);
      else next[file]!.set(key, [thread]);
    }
    this.#wanted = next;
    const seen = !switching && (this.#seen === 'settling' || this.#seen === 'yes');
    const redraw = new Set<number>(renamed);
    // A sent box in the popover goes as the threads at its line change, which bring what it sent,
    // in the same drawing.
    this.#beside.takeThreads(() => {
      next.forEach((byPlace, file) => {
        const drawn = this.#threads[file]!;
        for (const key of new Set([...drawn.keys(), ...byPlace.keys()])) {
          const was = drawn.get(key);
          const wanted = byPlace.get(key);
          if (wanted && sameIds(was, wanted) && sameMarks(was, wanted)) continue;
          this.#laneDirty.add(file);
          if (this.#comesCovered(file, key, wanted, now)) redraw.add(file);
          // A file's own threads' bubble is in its header, and so are drafts in those of its lines
          // while it shows none.
          if (key === 'new:0' || (this.#noteOf(file) && this.#beside.hasDrafts(file))) {
            redraw.add(file);
          }
          if (!seen) continue;
          const before = new Set((was ?? []).map((thread) => thread.id));
          for (const { id } of wanted ?? []) if (!before.has(id)) this.#beside.arrive(id);
        }
        this.#threads[file] = byPlace;
        const kept = this.#keep[file]!;
        this.#keepAt(file);
        if (!sameKept(kept, this.#keep[file]!)) redraw.add(file);
      });
    });
    if (switching) return;
    if (redraw.size > 0) {
      this.#keepTop(() => this.#refreshAll([...redraw]));
    }
    this.#redrawLanes([...this.#laneDirty]);
    this.#markKeyed();
    this.#beside.refresh();
    this.#relight();
  }

  setThreadsMode(mode: ThreadsMode): void {
    if (mode === this.#mode) return;
    // A box open closes, keeping its draft, wherever it's drawn: in the popover, or in the flow,
    // where what boxes sent and closed still show goes too. Between lines nothing opens the
    // popover, so what it built ahead goes with it.
    this.#beside.switching(mode);
    for (const { box } of this.#boxes.values()) box.composer.leave();
    if (this.#rooms.size > 0) this.#dropRooms(new Set(this.#rooms.keys()));
    const pane = this.#activePane();
    const view = this.#viewOf(pane);
    const cursor = this.#placeAt(
      pane,
      view.state.doc.lineAt(view.state.selection.main.head).number,
    );
    // The cursor's row stays where it is, and what's at the top goes where that takes it: a line
    // held there, as when a file's lines land, or put there by a jump, is held no longer, or it
    // would be put back over the next frames, taking the cursor's row away.
    this.#holding = undefined;
    this.#jumped = undefined;
    this.#keepLine(cursor, () => {
      this.#mode = mode;
      this.dom.classList.toggle('is-beside', mode === 'beside');
      if (mode === 'beside') {
        // Nothing is drawn in the flow for a note: those open go, as they'd open in the popover.
        this.#notes = [];
        this.#dropCards();
        // Nothing is drawn in the flow for a thread: what waited, or was held, takes its threads.
        this.#held.clear();
        this.#waiting.clear();
        this.#arrived.clear();
        this.#covered.clear();
        this.#hosts.drop(() => true);
        this.#placeBeside(this.#given?.threads ?? [], true, true);
      } else if (this.#given) {
        this.setThreads(this.#given.threads, this.#given.render, { now: true });
      }
      const files = [...this.#ids.keys()];
      for (const file of files) this.#laneDirty.add(file);
      this.#refreshAll(files);
    });
    this.#drawnForInput = true;
    this.#markKeyed();
    this.#relight();
  }

  /**
   * Marks the lines on screen where someone else's new comment waits, a thread drawn nowhere yet,
   * so the reader knows it's there before their next input lets it in, and tells the caller of
   * those, or that one has `come` inside a fold.
   */
  #markArrived(come = false): void {
    const drawn = new Set<string>();
    for (const byPlace of this.#threads) {
      for (const threads of byPlace.values()) for (const thread of threads) drawn.add(thread.id);
    }
    const files = new Set<number>();
    for (const each of this.#arrived) {
      if (this.#waiting.has(each)) continue;
      this.#arrived.delete(each);
      files.add(splitKey(each).file);
    }
    for (const each of this.#waiting) {
      const { file, key } = splitKey(each);
      const arrived = (this.#wanted[file]?.get(key) ?? []).some((thread) => !drawn.has(thread.id));
      if (arrived === this.#arrived.has(each)) continue;
      if (arrived) this.#arrived.add(each);
      else this.#arrived.delete(each);
      come ||= arrived;
      files.add(file);
    }
    this.#refreshAll([...files]);
    if (come) this.#on.arrived?.();
  }

  /**
   * Whether line `key` of file `file` is inside a fold that stays closed as its threads become
   * `threads`: the first came there while it was on screen, unless they come all at once, `now`.
   */
  #comesCovered(
    file: number,
    key: string,
    threads: readonly ThreadView[] | undefined,
    now = false,
  ): boolean {
    const each = waitKey(file, key);
    if (this.#covered.has(each)) {
      if (!threads) this.#covered.delete(each);
      return true;
    }
    const at = lineAt(file, key);
    if (now || !threads || at.line === 0 || this.#threads[file]!.has(key)) return false;
    const span = this.#collapsedAt(at) ? this.#lineSpan(file, key) : undefined;
    if (!span || !this.#spanOnScreen(span.top, span.bottom)) return false;
    this.#covered.add(each);
    return true;
  }

  /** The threads of file `file` inside its folds, by their lines. */
  #coveredIn(file: number): CoveredThreads[] {
    return [...this.#covered].flatMap((each) => {
      const { file: of, key } = splitKey(each);
      const threads = of === file ? this.#threads[file]!.get(key) : undefined;
      return threads ? [{ ...lineAt(file, key), threads }] : [];
    });
  }

  /** Those of file `file` whose fold has opened over them are as any other thread from then on. */
  #uncoverShown(file: number): void {
    if (this.#noteOf(file)) return;
    const shown = [...this.#covered].filter((each) => {
      const { file: of, key } = splitKey(each);
      return of === file && !this.#collapsedAt(lineAt(file, key));
    });
    if (shown.length === 0) return;
    for (const each of shown) this.#covered.delete(each);
    this.#laneDirty.add(file);
    this.#keepAt(file);
  }

  /** Opens the fold thread `id` came inside of, if it did, as the reader goes to it. */
  #uncoverThread(id: string): void {
    const at = this.#threadPlace(id);
    if (!at || !this.#covered.delete(waitKey(at.file, `${at.side}:${at.line}`))) return;
    this.#laneDirty.add(at.file);
    this.#keepAt(at.file);
    this.#keepTop(() => this.#refresh(at.file));
  }

  /** The lines of file `file`, by `side:line`, where someone else's new comment waits. */
  #arrivedIn(file: number): Set<string> {
    const lines = new Set<string>();
    for (const each of this.#arrived) {
      const at = splitKey(each);
      if (at.file === file) lines.add(at.key);
    }
    return lines;
  }

  /**
   * The lines comment boxes are under, by `waitKey`: those open, and those closed since the
   * threads under them last changed, while they're on screen; and the lines of threads the reader
   * wrote to since.
   */
  #readerLines(): Set<string> {
    const lines = new Set([...this.#boxClosed, ...this.#claimed.keys()]);
    for (const { place } of [...this.#boxes.values(), ...this.#rooms.values()]) {
      lines.add(waitKey(place.file, `${place.side}:${place.line}`));
    }
    return lines;
  }

  /**
   * Lines whose comment boxes were sent and closed before anything came under them, by `waitKey`:
   * what comes there next is what the reader sent.
   */
  readonly #boxClosed = new Set<string>();

  /**
   * The lines of threads the reader wrote to, by `waitKey`, each with its claims: what comes there
   * next is what they did.
   */
  readonly #claimed = new Map<string, Set<symbol>>();

  /**
   * The room comment boxes took on screen, by their keys, with how tall each is: boxes their
   * callers closed with no input of the reader's, as their answers came, each still drawn as it
   * was, the comment it sent on it, so the comment never leaves the screen. What that comment's
   * thread draws takes the box's place in one step, as it comes: a new thread under its line, or
   * the thread a reply was written in, grown. Until then what's on screen stays as it was, until
   * the reader's next input, or until it's off screen.
   */
  readonly #rooms = new Map<string, KeptRoom>();

  /** The room the box of a reply to thread `host` left right after it, while it's kept. */
  #roomAfter(host: ThreadHost): KeptRoom | undefined {
    for (const room of this.#rooms.values()) if (room.room.thread === host.id) return room;
    return undefined;
  }

  claimThread(id: string, at?: ThreadView['at']): () => void {
    const file = at && this.#index.get(at.file);
    const place =
      this.#threadPlace(id) ?? (at && file !== undefined ? { file, ...placeOf(at) } : undefined);
    if (!place) return () => {};
    const key = waitKey(place.file, `${place.side}:${place.line}`);
    const claim = Symbol(id);
    let claims = this.#claimed.get(key);
    if (!claims) {
      claims = new Set();
      this.#claimed.set(key, claims);
    }
    claims.add(claim);
    return () => {
      const held = this.#claimed.get(key);
      if (!held?.delete(claim) || held.size > 0) return;
      this.#claimed.delete(key);
    };
  }

  /** Whether the reader wrote to a thread under `host`'s line, so what it does next is theirs. */
  #claimedAt(host: ThreadHost): boolean {
    const place = this.#threadPlace(host.id);
    return (
      place !== undefined && this.#claimed.has(waitKey(place.file, `${place.side}:${place.line}`))
    );
  }

  threadsDrawn(at: Place | OnFile): readonly string[] {
    const file = this.#index.get(at.file);
    if (file === undefined) return [];
    const key = 'line' in at ? `${at.side}:${at.line}` : 'new:0';
    return (this.#threads[file]?.get(key) ?? []).map((thread) => thread.id);
  }

  openThread(id: string, open: boolean | 'toggle'): boolean {
    // Beside lines a thread opens in the popover, which this closes, and nothing else.
    if (this.#mode === 'beside') return this.#beside.openThread(id, open);
    return this.#openThread(id, open, true);
  }

  /** Opens or closes thread `id` between lines, as the reader `asked`, or had it in another view. */
  #openThread(id: string, open: boolean | 'toggle', asked: boolean): boolean {
    const host = this.#hosts.get(id);
    if (!host) return false;
    const next = open === 'toggle' ? !host.open : open;
    if (next === host.open) return true;
    this.#release(host);
    host.setOpen(next, asked);
    // Its bubble says so: a file's thread's, in the file's header.
    const file = this.#index.get(host.thread.at.file);
    if (file !== undefined) {
      this.#laneDirty.add(file);
      if ('line' in host.thread.at) this.#redrawLanes([file]);
      else this.#refresh(file);
    }
    return true;
  }

  /**
   * Lines waiting for their threads, and threads held at the height they were drawn at, take what
   * they have now, as `letting` says. What's at the top of the screen stays where it is, and with
   * `hold`, is held there as the change is measured.
   */
  #letThreadsGo(letting: Letting, hold: boolean): void {
    if (this.#held.size === 0 && this.#waiting.size === 0) return;
    const held = [...this.#held].filter((host) => this.#mayGo(letting, this.#spanOf(host.dom)));
    const lines = this.#freeLines((file, key) => this.#mayGo(letting, this.#lineSpan(file, key)));
    if (held.length === 0 && lines.length === 0) return;
    this.#keepTop(() => {
      for (const host of held) {
        this.#held.delete(host);
        host.letGo();
      }
      this.#showLines(lines);
    }, hold);
    this.#dropThreads();
  }

  /** Draws `lines` with the threads they take, and has the spacer pass line up after. */
  #showLines(lines: readonly { file: number; key: string; threads: ThreadView[] }[]): void {
    const seen = this.#seen === 'settling' || this.#seen === 'yes';
    for (const { file, key, threads } of lines) {
      // A thread that comes to a line, once the view's been seen, fades its mark in.
      const were = new Set((this.#threads[file]!.get(key) ?? []).map((thread) => thread.id));
      for (const { id } of threads) if (seen && !were.has(id)) this.#beside.arrive(id);
      if (threads.length > 0) this.#threads[file]!.set(key, threads);
      else this.#threads[file]!.delete(key);
      this.#laneDirty.add(file);
    }
    const files = [...new Set(lines.map((line) => line.file))];
    for (const file of files) this.#keepAt(file);
    this.#refreshAll(files);
  }

  /**
   * Whether what's drawn from `span.top` to `span.bottom` on the page may change now, as `letting`
   * says: with `off`, only what isn't drawn on screen.
   */
  #mayGo(letting: Letting, span: { top: number; bottom: number } | undefined): boolean {
    return letting === 'all' || span === undefined || !this.#spanOnScreen(span.top, span.bottom);
  }

  /**
   * The lines waiting for their threads that `free` lets go, with the threads the caller gave last
   * for each, no longer waiting. A line one of whose threads is still drawn under a line that waits
   * waits too: a thread's element is in one place at a time.
   */
  #freeLines(
    free: (file: number, key: string) => boolean,
  ): { file: number; key: string; threads: ThreadView[] }[] {
    const going = new Set(
      [...this.#waiting].filter((each) => {
        const { file, key } = splitKey(each);
        return free(file, key);
      }),
    );
    const drawnAt = new Map<string, string>();
    this.#threads.forEach((byPlace, file) => {
      for (const [key, threads] of byPlace) {
        for (const thread of threads) drawnAt.set(thread.id, waitKey(file, key));
      }
    });
    const wanted = (each: string): ThreadView[] => {
      const { file, key } = splitKey(each);
      return this.#wanted[file]?.get(key) ?? [];
    };
    for (let changed = true; changed;) {
      changed = false;
      for (const each of going) {
        const stuck = wanted(each).some((thread) => {
          const at = drawnAt.get(thread.id);
          return at !== undefined && at !== each && !going.has(at);
        });
        if (!stuck) continue;
        going.delete(each);
        changed = true;
      }
    }
    return [...going].map((each) => {
      this.#waiting.delete(each);
      this.#arrived.delete(each);
      return { ...splitKey(each), threads: wanted(each) };
    });
  }

  /** Takes down the threads neither drawn nor given. */
  #dropThreads(): void {
    const kept = new Set<string>();
    for (const files of [this.#threads, this.#wanted]) {
      for (const byPlace of files) {
        for (const threads of byPlace.values()) {
          for (const thread of threads) kept.add(thread.id);
        }
      }
    }
    this.#hosts.drop((host) => {
      if (kept.has(host.id)) return false;
      this.#held.delete(host);
      return true;
    });
  }

  /** Lets a thread held at the height it was drawn at take its own, as the reader acts on it. */
  #release(host: ThreadHost): void {
    if (!this.#held.delete(host)) return;
    const place = this.#threadPlace(host.id);
    if (place) this.#keepLine(place, () => host.letGo());
    else host.letGo();
  }

  /** The reader's pointer or key: in a thread, what becomes of its size next is their doing. */
  readonly #touched = (event: Event): void => {
    this.#byKey = event.type === KEY_EVENT;
    const { target } = event;
    const host = target instanceof Element ? this.#hosts.around(target) : undefined;
    if (!host) return;
    host.touched();
    this.#release(host);
  };

  /**
   * What the caller drew in threads changed size. Each is still the height it was drawn at, what
   * changed in it cut off. One whose change no input asked for, drawn on screen, is held so until
   * it's off screen or the reader's next input, unless the box of a reply sent in it is still drawn
   * right after it: then it's the reply come, and it takes the box's place (`#take`). The rest take
   * theirs in the next frame, what's at the top of the screen staying where it is, or for what the
   * reader did, as when they opened a thread, the line it's under: a change of size made now, as
   * the page tells its observers of sizes, would go untold to those watching the editors.
   */
  #resized(entries: readonly ResizeObserverEntry[]): void {
    const threads = this.#hosts.resized(entries);
    if (threads.length === 0) return;
    const taking = this.#taking ?? {
      hosts: new Set<ThreadHost>(),
      kept: undefined,
      fresh: new Set<ThreadHost>(),
    };
    for (const { host, fresh, reflowed } of threads) {
      host.hold();
      if (fresh) taking.fresh.add(host);
      if (!fresh && (host.takeInput() || this.#claimedAt(host))) {
        taking.kept ??= this.#threadPlace(host.id);
        taking.hosts.add(host);
      } else if (!fresh && !reflowed && this.#onScreen(host.dom)) {
        // Grown where the box of a reply sent in it still shows the reply: it's the reply come.
        if (this.#roomAfter(host)) taking.hosts.add(host);
        else this.#held.add(host);
      } else {
        taking.hosts.add(host);
      }
    }
    if (taking.hosts.size === 0 || this.#taking) return;
    this.#taking = taking;
    this.#takeFrame = requestAnimationFrame(this.#take);
  }

  /**
   * Threads whose change of size the next frame takes, the line to keep while it does, and those
   * first drawn.
   */
  #taking: { hosts: Set<ThreadHost>; kept: At | undefined; fresh: Set<ThreadHost> } | undefined;
  #takeFrame = 0;
  /**
   * Whether threads first drawn since the reader's last input come of it: shown another way, or
   * waiting for it. What the caller draws in one a moment after it's asked comes of it too, and
   * leaves what they read where it is.
   */
  #drawnForInput = false;

  /**
   * The threads `#resized` left for this frame take their content's height. The room of a box sent
   * goes in the same step as the thread that draws its comment takes its height: the thread a reply
   * was written in, grown, or a thread first drawn under the box's line. So the comment is on
   * screen in every frame, on the box and then in its thread, and what's under it moves once.
   */
  readonly #take = (): void => {
    const taking = this.#taking;
    this.#taking = undefined;
    if (!taking) return;
    const hosts = [...taking.hosts].filter((host) => host.held && !this.#held.has(host));
    if (hosts.length === 0) return;
    const going = new Set<string>();
    for (const host of hosts) {
      const place = taking.fresh.has(host) ? this.#threadPlace(host.id) : undefined;
      for (const [key, { room, place: at }] of this.#rooms) {
        const landed =
          room.thread === undefined
            ? place?.file === at.file && place.side === at.side && place.line === at.line
            : room.thread === host.id;
        if (landed) going.add(key);
      }
    }
    const change = (): void => {
      for (const host of hosts) host.letGo();
      this.#dropRooms(going);
      this.#aligner.schedule();
    };
    if (taking.kept) this.#keepLine(taking.kept, change);
    else if (this.#drawnForInput && taking.fresh.size > 0) this.#keepReading(null, change);
    else this.#keepTop(change);
  };

  /** Takes down the rooms with keys `keys`, and the boxes drawn in them. */
  #dropRooms(keys: ReadonlySet<string>): void {
    const gone = [...keys].flatMap((key) => this.#rooms.get(key) ?? []);
    for (const key of keys) this.#rooms.delete(key);
    for (const file of new Set(gone.map(({ place }) => place.file))) this.#refresh(file);
    for (const { box } of gone) box.destroy();
  }

  /**
   * Whether thread `host`, first drawn, comes where the room of a box sent on its line is: it's
   * that box's comment, and takes the box's place in the next frame.
   */
  #lands(host: ThreadHost): boolean {
    const place = this.#threadPlace(host.id);
    if (!place) return false;
    return [...this.#rooms.values()].some(
      ({ room, place: at }) =>
        room.thread === undefined &&
        at.file === place.file &&
        at.side === place.side &&
        at.line === place.line,
    );
  }

  /**
   * Where on the page line `key` (`side:line`) of file `file` is drawn, which a change under it
   * would move what's below of: the line, with what's drawn under it. Nowhere while the view is
   * hidden or has no room, nor in a file that draws no lines.
   */
  #lineSpan(file: number, key: string): { top: number; bottom: number } | undefined {
    const { side, line } = lineAt(file, key);
    if (!this.#showing()) return undefined;
    const pane: Pane = this.#pane === 'inline' ? 'inline' : side;
    // A file's header, with its threads under it, is drawn whatever its lines show.
    if (line !== 0) {
      if (this.#noteOf(file)) return undefined;
      if (line < 1 || line > this.#lines[file]![side].length) return undefined;
      if (pane === 'inline' && !this.#inline?.layout.lines[file]) return undefined;
    }
    const view = this.#viewOf(pane);
    const pos = view.state.doc.line(this.#docLine(pane, { file, side, line })).from;
    const block = view.lineBlockAt(pos);
    return { top: view.documentTop + block.top, bottom: view.documentTop + block.bottom };
  }

  /** Where on the page `element` is drawn, while the view shows it. */
  #spanOf(element: HTMLElement): { top: number; bottom: number } | undefined {
    if (!this.#showing() || !element.isConnected || element.getClientRects().length === 0) {
      return undefined;
    }
    const { top, bottom } = element.getBoundingClientRect();
    return { top, bottom };
  }

  /** Whether any of `element` is drawn on screen. */
  #onScreen(element: HTMLElement): boolean {
    const span = this.#spanOf(element);
    return span !== undefined && this.#spanOnScreen(span.top, span.bottom);
  }

  /**
   * Whether some scroll would take the page from `top` to `bottom` off screen: the box scrolls
   * past it, or back above it.
   */
  #canLeave(top: number, bottom: number): boolean {
    const screen = this.dom.getBoundingClientRect().top;
    const scrolled = this.dom.scrollTop;
    const most = this.dom.scrollHeight - this.dom.clientHeight;
    return bottom - screen + scrolled < most || top - screen + scrolled > this.dom.clientHeight;
  }

  /** Whether any of the page from `top` to `bottom` is on screen, edges included. */
  #spanOnScreen(top: number, bottom: number): boolean {
    const screen = this.dom.getBoundingClientRect().top;
    return bottom >= screen && top <= screen + this.dom.clientHeight;
  }

  /** Whether the view shows anything: it isn't hidden, and it has room. */
  #showing(): boolean {
    return this.dom.clientHeight > 0 && visible(this.dom);
  }

  setMarks(marks: readonly Mark[]): void {
    const next = new Map<number, { old: OverviewAt[]; new: OverviewAt[] }>();
    const keys = new Map<string, OverviewAt>();
    for (const mark of marks) {
      // An overview marks new lines only: the older side has no lane for it.
      if (mark.kind !== 'overview' || mark.at.side !== 'new') continue;
      const file = this.#index.get(mark.at.file);
      const to = Math.max(mark.at.from, mark.at.to);
      if (file === undefined || to < 1) continue;
      const { side } = mark.at;
      const from = Math.max(1, Math.min(mark.at.from, mark.at.to));
      const key = `${file}:${side}:${from}:${to}:${mark.block}`;
      if (keys.has(key)) continue;
      const { label, text, draw } = mark.note;
      const order = keys.size;
      const at: OverviewAt = {
        key,
        file,
        side,
        from,
        to,
        order,
        block: mark.block,
        label,
        text,
        draw,
        words: mark.words ?? '',
      };
      keys.set(key, at);
      let byFile = next.get(file);
      if (!byFile) {
        byFile = { old: [], new: [] };
        next.set(file, byFile);
      }
      byFile[side].push(at);
    }
    for (const byFile of next.values()) {
      byFile.old.sort((a, b) => a.from - b.from);
      byFile.new.sort((a, b) => a.from - b.from);
    }
    // Open notes stay open while their marks do, or another mark from the same block on the same
    // side of the file. One on screen stays as it is until it's off screen; the rest change now.
    const claimed = new Set<string>();
    const wanted = this.#notes.map((note) => {
      const key = note.next === undefined ? note.key : note.next?.key;
      let mark = key === undefined ? undefined : keys.get(key);
      if (!mark || claimed.has(mark.key)) {
        const { file, side, block } = note.shown;
        mark = next
          .get(file)
          ?.[side].find((each) => each.block === block && !claimed.has(each.key));
      }
      if (mark) claimed.add(mark.key);
      return mark ? { key: mark.key, shown: this.#shownOf(mark) } : null;
    });
    // Their marks are in the lanes, which change where they had any or have any now.
    for (const file of [...this.#marked.keys(), ...next.keys()]) this.#laneDirty.add(file);
    this.#marked = next;
    this.#markKeys = keys;
    const changed = new Set<number>();
    const kept: OpenNote[] = [];
    this.#notes.forEach((note, index) => {
      const want = wanted[index]!;
      if (want && want.key === note.key && sameShown(want.shown, note.shown)) {
        kept.push({ key: note.key, shown: note.shown });
      } else if (this.#noteOnScreen(note)) {
        kept.push({ ...note, next: want });
      } else {
        changed.add(note.shown.file);
        if (!want) return;
        kept.push(want);
        this.#noteLines[want.shown.file]![want.shown.side].add(want.shown.line);
        changed.add(want.shown.file);
      }
    });
    this.#notes = kept;
    if (changed.size > 0) {
      this.#keepTop(() => {
        for (const file of changed) this.#keepAt(file);
        this.#refreshAll([...changed]);
      });
    }
    // The marks are in the lanes: no line changes height.
    this.#redrawLanes([...this.#laneDirty]);
    // Beside lines, the popover shows what ends on its line now, or closes with none.
    this.#beside.refresh();
    this.#relight();
    this.#takeHints(marks);
  }

  /**
   * Takes the hints among `marks`, which can make lines wrap anew: on the reader's next input, as
   * `#afterInput` has it, or at once while the view isn't shown.
   */
  #takeHints(marks: readonly Mark[]): void {
    const next = new Map<number, FileHints>();
    for (const [id, hints] of hintsOf(marks)) {
      const file = this.#index.get(id);
      if (file !== undefined) next.set(file, hints);
    }
    this.#wantedHints = sameHints(next, this.#hints) ? undefined : next;
    if (!this.#showing()) this.#letHintsGo();
  }

  /** The hints waiting for the reader's input are drawn. */
  #letHintsGo(): void {
    const wanted = this.#wantedHints;
    if (!wanted) return;
    this.#wantedHints = undefined;
    this.#hints = wanted;
    for (const view of this.#editors()) view.dispatch({ effects: marksChanged.of(null) });
    if (this.#pane === 'split') this.#aligner.schedule();
  }

  hasNote(at: Place): boolean {
    return this.#noteKeys(at).length > 0;
  }

  hasNotes(): boolean {
    if (!this.#renderNotes) return false;
    for (const byFile of this.#marked.values()) {
      if (byFile.new.some((mark) => this.#drawable(this.#shownOf(mark)))) return true;
    }
    return false;
  }

  openNote(at: Place): boolean {
    const marks = this.#notesFor(at);
    const [first] = marks;
    if (!first) return false;
    if (this.#mode === 'beside') {
      const { file, side, line } = this.#shownOf(first);
      return this.#beside.pinNotes({ file, side, line }, true);
    }
    this.#openNotes(marks.map((mark) => mark.key));
    return true;
  }

  noteOpenAt(at: Place): boolean {
    return this.#openNoteAt(at) !== undefined;
  }

  showInOverview(at: Place, note?: string): boolean {
    if (!this.#on.explained) return false;
    if (this.#mode === 'beside') {
      const open = this.#beside.notesOpen;
      const marks = open ? this.#endingAt(open) : [];
      const key = note ?? this.#openNoteAt(at)?.key;
      const mark = marks.find((each) => each.key === key);
      if (!mark) return false;
      const { file, side, line } = this.#shownOf(mark);
      this.#on.explained(mark.block, { file: this.#ids[file]!, side, line });
      return true;
    }
    const key = note ?? this.#openNoteAt(at)?.key;
    const open = this.#notes.find((each) => each.key === key);
    if (!open) return false;
    // Held as it was on screen, its mark changed since, it takes the change first: one whose mark
    // went closes, and shows nothing, since the overview no longer says it.
    const { next } = open;
    if (next !== undefined) this.#letHeldGo((each) => each === open);
    const shown = next === undefined ? open.shown : next?.shown;
    if (!shown) return false;
    const { file, side, line, block } = shown;
    this.#on.explained(block, { file: this.#ids[file]!, side, line });
    return true;
  }

  /**
   * The notes `⏎` on `at`'s line opens: those that end on it, which share its ball, in the
   * overview's order, or else the one with the shortest range over it.
   */
  #notesFor(at: Place): OverviewAt[] {
    const file = this.#index.get(at.file);
    if (file === undefined || !this.#renderNotes) return [];
    const marks = (this.#marked.get(file)?.[at.side] ?? []).filter((mark) =>
      this.#drawable(this.#shownOf(mark)),
    );
    const end = (mark: OverviewAt): number => this.#shownOf(mark).line;
    const ending = marks.filter((mark) => end(mark) === at.line).toSorted(byOrder);
    if (ending.length > 0) return ending;
    let best: OverviewAt | undefined;
    for (const mark of marks.toSorted(byOrder)) {
      if (mark.from > at.line || end(mark) < at.line) continue;
      if (!best || end(mark) - mark.from < end(best) - best.from) best = mark;
    }
    return best ? [best] : [];
  }

  /** The notes that end on line `at`, which share its ball, in the overview's order. */
  #endingAt(at: At): OverviewAt[] {
    if (!this.#renderNotes) return [];
    return (this.#marked.get(at.file)?.[at.side] ?? [])
      .filter((mark) => {
        const shown = this.#shownOf(mark);
        return shown.line === at.line && this.#drawable(shown);
      })
      .toSorted(byOrder);
  }

  /**
   * The open note on `at`'s line that "Show in overview" acts on: of those open in the popover,
   * beside lines, or under their lines, between them, the first in the overview's order whose lines
   * take in `at`'s.
   */
  #openNoteAt(at: Place): { key: string; block: string } | undefined {
    const file = this.#index.get(at.file);
    if (file === undefined) return undefined;
    const covers = (shown: { file: number; side: Side; from: number; line: number }): boolean =>
      shown.file === file &&
      shown.side === at.side &&
      shown.from <= at.line &&
      at.line <= shown.line;
    if (this.#mode === 'beside') {
      const open = this.#beside.notesOpen;
      return (open ? this.#endingAt(open) : []).find((mark) => covers(this.#shownOf(mark)));
    }
    return this.#openInOrder()
      .filter(({ shown }) => this.#drawable(shown) && covers(shown))
      .map(({ key, shown }) => ({ key, block: shown.block }))[0];
  }

  /**
   * The open notes in the overview's order, as their cards stand under a line and as `g o` takes
   * the first: one whose mark has gone, held as it was on screen, after the rest.
   */
  #openInOrder(): OpenNote[] {
    const order = (key: string): number => this.#markKeys.get(key)?.order ?? Infinity;
    return this.#notes.toSorted((a, b) => order(a.key) - order(b.key));
  }

  closeNote(): boolean {
    // The note opened last that's drawn: one that isn't, as on a file closed since, waits.
    const note = this.#notes.findLast(({ shown }) => this.#drawable(shown));
    if (!note) return false;
    this.#closeNotes([note]);
    return true;
  }

  /** Where a peek is open in the code: one in a closed file is drawn only as that opens. */
  #peekedAt(): At | undefined {
    const place = this.#peek?.place;
    return place && this.#drawable(place) ? place : undefined;
  }

  hasOpenNote(): boolean {
    return this.#notes.some(({ shown }) => this.#drawable(shown));
  }

  /** The marks on `at`'s line whose notes would be drawn, by their keys. */
  #noteKeys(at: Place): string[] {
    const file = this.#index.get(at.file);
    if (!this.#renderNotes) return [];
    const marks = file === undefined ? undefined : this.#marked.get(file)?.[at.side];
    return (marks ?? [])
      .filter((mark) => mark.from <= at.line && at.line <= mark.to)
      .filter((mark) => this.#drawable(this.#shownOf(mark)))
      .map(({ key }) => key);
  }

  /**
   * Whether a note would be drawn now: under a line of a file shown as a diff, which the view has,
   * not one GitHub's diff left out.
   */
  #drawable({ file, side, line }: { file: number; side: Side; line: number }): boolean {
    if (this.#noteOf(file)) return false;
    if (line < 1 || line > this.#lines[file]![side].length) return false;
    return !isGapLine(this.#gaps[file]!, side, line);
  }

  /** The open note for the mark `key`, or the one waiting to show it. */
  #noteFor(key: string): OpenNote | undefined {
    return this.#notes.find((note) => note.key === key || (note.next && note.next.key === key));
  }

  /** Opens the notes of the marks `keys` names, under each mark's last line, if they're drawn. */
  #openNotes(keys: readonly string[]): void {
    if (!this.#renderNotes) return;
    const files = new Set<number>();
    for (const key of keys) {
      const mark = this.#markKeys.get(key);
      if (!mark || this.#noteFor(key) || !this.#drawable(this.#shownOf(mark))) continue;
      this.#notes.push({ key, shown: this.#shownOf(mark) });
      this.#opened = nextInHand();
      this.#noteLines[mark.file]![mark.side].add(this.#shownOf(mark).line);
      files.add(mark.file);
      // Its ball says it's open.
      this.#laneDirty.add(mark.file);
    }
    if (files.size === 0) return;
    this.#keepTop(() => {
      for (const file of files) {
        this.#keepAt(file);
        this.#refresh(file);
      }
    });
  }

  /** Closes `notes`. */
  #closeNotes(notes: readonly OpenNote[]): void {
    const gone = new Set(notes);
    this.#notes = this.#notes.filter((note) => !gone.has(note));
    const files = new Set(notes.map(({ shown }) => shown.file));
    if (files.size === 0) return;
    for (const file of files) this.#laneDirty.add(file);
    this.#keepTop(() => {
      for (const file of files) this.#refresh(file);
    });
  }

  /**
   * Whether any of an open note is drawn on screen: none is while the view is hidden, as behind
   * another view.
   */
  #noteOnScreen(note: OpenNote): boolean {
    if (!visible(this.dom)) return false;
    const screen = this.dom.getBoundingClientRect();
    const element = this.#cards.get(note.key)?.dom;
    if (element?.isConnected) {
      for (const rect of element.getClientRects()) {
        if (rect.height > 0 && rect.bottom > screen.top && rect.top < screen.bottom) return true;
      }
    }
    return false;
  }

  /**
   * The scroll moved: notes held as they were on screen, and lines and threads that waited there,
   * off it now, change as they wait to.
   */
  readonly #letNotesGo = (): void => {
    this.#letRoomsGo((room) => !this.#onScreen(room));
    this.#letHeldGo((note) => !this.#noteOnScreen(note));
    this.#letThreadsGo('off', false);
    // A closed box's line, or a thread's the reader wrote to, scrolled off screen: what comes there
    // now is no longer the reader's.
    for (const lines of [this.#boxClosed, this.#claimed]) {
      for (const each of lines.keys()) {
        const { file, key } = splitKey(each);
        if (!this.#mayGo('off', this.#lineSpan(file, key))) continue;
        lines.delete(each);
      }
    }
  };

  /** A pass of `#letHeldGo` waiting for the input that asked for it to be handled. */
  #settling: ReturnType<typeof setTimeout> | undefined;

  /**
   * The reader's wheel, key or click, a key the registry took among them. Threads and lines held on
   * screen, the rooms of boxes and hints, take what they have now, once the input is handled, so it
   * acts on what the reader saw. So do notes held where no scroll can take them off screen, as in a
   * diff too short to scroll or near its ends, which would never leave it.
   */
  readonly #afterInput = (event: Event): void => {
    this.#drawnForInput = false;
    if (this.#settling !== undefined) return;
    const notes = this.#notes.some((note) => note.next !== undefined);
    const waiting = this.#held.size + this.#waiting.size + this.#rooms.size > 0;
    if (!notes && !waiting && this.#wantedHints === undefined) return;
    const clicked = event.type === 'click' ? event.target : null;
    this.#settling = setTimeout(() => {
      this.#settling = undefined;
      this.#settle(clicked);
    });
  };

  /**
   * What's held on screen for the reader's input takes what it has now, as `#afterInput` has it,
   * what they read staying where it is: the thread they clicked, if `clicked` is in one.
   */
  #settle(clicked: EventTarget | null): void {
    this.#keepReading(clicked, () => {
      this.#letRoomsGo(() => true);
      this.#letHeldGo((note) => this.#noteOnScreen(note) && this.#noteStuck(note));
      this.#letThreadsGo('all', false);
      this.#letHintsGo();
    });
    this.#drawnForInput = true;
    this.#markKeyed();
  }

  /**
   * Makes a change that comes with the reader's input, keeping what they read where it is on
   * screen, as the timeline does: the comment box they write in, or the thread they're in or
   * clicked (`clicked`); or else the cursor's line, while it's on screen; or else the line at the
   * top of the screen. What's above it or below it moves instead.
   */
  #keepReading(clicked: EventTarget | null, change: () => void): void {
    // The input's own scroll comes first, as `j`'s bringing the cursor on screen, which the editor
    // makes as it next measures: what the reader reads is where that leaves it.
    for (const pane of this.#panes()) this.#viewOf(pane).lineBlockAtHeight(0);
    const reading = this.#reading(clicked);
    const kept = (): void => {
      this.#keptForReader = true;
      try {
        change();
      } finally {
        this.#keptForReader = false;
      }
    };
    if (reading) this.#keepPos(reading.pane, reading.pos, kept, reading.element);
    else this.#keepTop(kept, false);
  }

  /** Whether `#keepReading` keeps the screen through the change being made. */
  #keptForReader = false;

  /**
   * What `#keepReading` keeps in place, of what's on screen: the thread `clicked` is in; or else the
   * comment box focus is in, or the thread, or the peek; or else the cursor's line.
   */
  #reading(clicked: EventTarget | null): Reading | undefined {
    const peek = this.#peek;
    const read =
      this.#readingAt(this.#threadAround(clicked)) ??
      this.#writing() ??
      this.#readingAt(this.#threadAround(this.dom.ownerDocument.activeElement)) ??
      this.#readingAt(peek?.block.hasFocus ? { ...peek, element: peek.block.dom } : undefined);
    if (read) return read;
    const pane = this.#activePane();
    const view = this.#viewOf(pane);
    const pos = view.lineBlockAt(view.state.selection.main.head).from;
    const top = drawnTop(view, pos);
    const screen = this.dom.getBoundingClientRect();
    if (top !== undefined && top >= screen.top && top < screen.bottom) return { pane, pos };
    return undefined;
  }

  /** The comment box the reader writes in, if it's on screen, or its line, beside lines. */
  #writing(): Reading | undefined {
    const place = this.#beside.written();
    if (place) {
      if (!this.#lineOnScreen(place)) return undefined;
      const pane: Pane = this.#pane === 'inline' ? 'inline' : place.side;
      return { pane, pos: this.#viewOf(pane).state.doc.line(this.#docLine(pane, place)).from };
    }
    const open = [...this.#boxes.values()].find(({ box }) => box.hasFocus);
    return this.#readingAt(open && { place: open.place, element: open.box.dom });
  }

  /** What's drawn under a line, a thread or a comment box, as what the reader reads, on screen. */
  #readingAt(what: { place: At; element: HTMLElement } | undefined): Reading | undefined {
    if (!what || !this.#onScreen(what.element)) return undefined;
    const { place, element } = what;
    const pane: Pane = this.#pane === 'inline' ? 'inline' : place.side;
    const line = this.#viewOf(pane).state.doc.line(this.#docLine(pane, place));
    return { pane, pos: line.from, element };
  }

  /** The thread `target` is in, and the line it's under. */
  #threadAround(target: EventTarget | null): { place: At; element: HTMLElement } | undefined {
    const host = target instanceof Element ? this.#hosts.around(target) : undefined;
    const place = host && this.#threadPlace(host.id);
    return host && place && { place, element: host.dom };
  }

  /**
   * The room kept where boxes were, for those `free` lets go, goes, and what came under their lines
   * comes, what's at the top of the screen staying where it is.
   */
  #letRoomsGo(free: (room: HTMLElement) => boolean): void {
    const going = [...this.#rooms].filter(([, { room }]) => free(room.dom));
    if (going.length === 0) return;
    const keys = new Set<string>();
    for (const [, { place }] of going) keys.add(waitKey(place.file, `${place.side}:${place.line}`));
    const lines = this.#freeLines((file, key) => keys.has(waitKey(file, key)));
    this.#keepUnasked(() => {
      this.#dropRooms(new Set(going.map(([key]) => key)));
      this.#showLines(lines);
    });
    this.#dropThreads();
  }

  /** Whether no scroll can take note `note` off screen. */
  #noteStuck(note: OpenNote): boolean {
    const element = this.#cards.get(note.key)?.dom;
    if (element?.isConnected) {
      for (const rect of element.getClientRects()) {
        if (rect.height > 0 && this.#canLeave(rect.top, rect.bottom)) return false;
      }
    }
    return true;
  }

  /**
   * Notes held as they were on screen, whose marks changed since, take what their marks say now:
   * those `free` lets go, as the reader moves. What's at the top of the screen stays where it is
   * now, and isn't held after.
   */
  #letHeldGo(free: (note: OpenNote) => boolean): void {
    if (!this.#notes.some((note) => note.next !== undefined)) return;
    const changed = new Set<number>();
    const kept: OpenNote[] = [];
    for (const note of this.#notes) {
      if (note.next === undefined || !free(note)) {
        kept.push(note);
        continue;
      }
      changed.add(note.shown.file);
      if (!note.next) continue;
      kept.push(note.next);
      const { shown } = note.next;
      this.#noteLines[shown.file]![shown.side].add(shown.line);
      changed.add(shown.file);
    }
    this.#notes = kept;
    if (changed.size === 0) return;
    // Their balls say which are open.
    for (const file of changed) this.#laneDirty.add(file);
    this.#keepTop(() => {
      for (const file of changed) {
        this.#keepAt(file);
        this.#refresh(file);
      }
    }, false);
  }

  /**
   * Held notes in file `file` that aren't drawn now, as in a file closed with `za`, take what their
   * marks say at once: nothing on screen shows them, and no scroll may come to let them go.
   */
  #settleUndrawn(file: number): void {
    let changed = false;
    this.#notes = this.#notes.flatMap((note) => {
      const { next, shown } = note;
      if (next === undefined || shown.file !== file || this.#drawable(shown)) return [note];
      changed = true;
      if (!next) return [];
      // Another mark of the same block, in the same file.
      this.#noteLines[next.shown.file]![next.shown.side].add(next.shown.line);
      return [next];
    });
    if (changed) this.#keepAt(file);
  }

  /**
   * Makes a change to what the view draws, as when a note opens or closes, keeping the line at the
   * top of the screen where it is, and so everything above the change. Side by side, the spacer
   * pass holds it. Inline, the view puts it back at once, and with `hold`, holds it there as
   * `keepStill` does while the editor measures. A `fold`, which can leave less below the line than
   * the screen, does both in either layout, with the room after the last file that it needs.
   * Inline, once the editor's text has changed width since the view last settled, what's drawn has
   * moved as its lines wrapped anew: the line that was at the top goes back where it was, and is
   * held there. A comment box the reader writes in is what stays instead, whatever comes or goes
   * above it, unless they asked for a `fold`, which can name another line that `stays` where it is,
   * while it's on screen.
   */
  #keepTop(change: () => void, hold = true, fold = false, stays?: At): void {
    // What the reader reads is kept instead.
    if (this.#keptForReader) {
      change();
      return;
    }
    const writing = fold || this.#rewrappedTop() ? undefined : this.#writing();
    if (writing) {
      this.#keepPos(writing.pane, writing.pos, change, writing.element);
      return;
    }
    const split = this.#pane === 'split';
    const rewrapped = this.#rewrappedTop();
    const kept = stays && !rewrapped && this.#lineOnScreen(stays) ? stays : undefined;
    if (split && kept) {
      const view = this.#viewOf(kept.side);
      const line = view.state.doc.line(this.#docLine(kept.side, kept));
      this.#aligner.anchorAt(kept.side, line.from);
    } else if (split) this.#aligner.anchorTop();
    if (split && !fold) {
      change();
      return;
    }
    const top = rewrapped ?? (kept && this.#viewportAt(kept)) ?? this.viewport();
    const topOf = (): number | undefined => {
      const found = this.#atOf(top.at);
      if (!found) return undefined;
      const pane: Pane = split ? found.place.side : 'inline';
      const view = this.#viewOf(pane);
      return drawnTop(view, view.state.doc.line(this.#docLine(pane, found.place)).from);
    };
    // Where it is on the page now, or for a line the new width moved, where it was.
    const before = rewrapped ? this.dom.getBoundingClientRect().top - rewrapped.offset : topOf();
    change();
    const view = split ? undefined : this.#inline?.view;
    if (view) {
      // The editor measures what it drew now, as the spacer pass has it do, and anchors the scroll
      // as it does: from its estimates, which the line's place as drawn then puts right.
      view.requestMeasure();
      view.lineBlockAtHeight(0);
    }
    // The editor brought a cursor it was moving on screen as it measured, at the new width: where
    // it put it stands, as `#broughtIntoView` has it.
    if (rewrapped && !this.#rewrappedTop()) return;
    // Read after the change is laid out, which has pulled the scroll back if less is left below.
    const after = topOf();
    if (before !== undefined && after !== undefined && Math.abs(after - before) >= 0.5) {
      if (fold) this.#makeRoom(after - before);
      this.#scrollBy(after - before);
    }
    if (hold || rewrapped) this.#hold(top, false, fold);
    if (rewrapped) this.#inlineTop = this.#noted(rewrapped);
  }

  /** Where the line the reader is at is, as `viewport()` says, while it starts on screen. */
  #readerNow(): Viewport | undefined {
    const reading = this.#reading(null);
    if (!reading) return undefined;
    const line = this.#viewOf(reading.pane).state.doc.lineAt(reading.pos).number;
    const found = this.#viewportAt(this.#placeAt(reading.pane, line));
    return found && found.offset <= 0 && -found.offset < this.dom.clientHeight ? found : undefined;
  }

  /** Where `place` is on screen, as `viewport()` says where what's at the top is, if it's drawn. */
  #viewportAt(place: At): Viewport | undefined {
    const at = this.#spot(place);
    const top = this.#spotTop(at);
    return top === undefined
      ? undefined
      : { at, offset: this.dom.getBoundingClientRect().top - top };
  }

  /** `at`, where it is now, as `#inlineTop` notes it. */
  #noted(at: Viewport): InlineTop | undefined {
    const width = this.#inlineWidth();
    if (width === undefined) return undefined;
    return { at, width, scroll: this.dom.scrollTop, own: this.#ownScroll };
  }

  /** How wide the inline editor's text is, while it's the layout shown and drawn. */
  #inlineWidth(): number | undefined {
    if (this.#pane !== 'inline' || !this.#inline) return undefined;
    const { width } = this.#inline.view.contentDOM.getBoundingClientRect();
    return width > 0 ? width : undefined;
  }

  /**
   * Inline, where what was at the top of the screen as the view last settled belongs, if the
   * editor's text has changed width since: its lines have wrapped anew, which has moved what's
   * drawn from where the reader saw it, though the editor may not have measured them yet. Only that
   * is put back. Whatever else scrolled since, the reader's wheel or key or a script, took what
   * they read with it, so the line goes where that scroll took it. A jump's line, until the reader
   * moves on, goes where the jump put it.
   */
  #rewrappedTop(): Viewport | undefined {
    const noted = this.#inlineTop;
    const width = this.#inlineWidth();
    if (!noted || width === undefined || Math.abs(width - noted.width) < 0.5) return undefined;
    const jumped = this.#jumped;
    if (jumped && this.#atOf(jumped.at)) {
      return {
        at: jumped.at,
        offset: this.dom.getBoundingClientRect().top - this.#jumpedAt(jumped),
      };
    }
    const scrolled = this.dom.scrollTop - noted.scroll - (this.#ownScroll - noted.own);
    return { at: noted.at.at, offset: noted.at.offset + scrolled };
  }

  /**
   * Inline, notes what's at the top of the screen as the view settles, after a scroll, a change of
   * the box or the editor measuring: what to put back once the text changes width. If it has
   * changed since the last note, what that noted goes back first, where any scroll since took it.
   */
  readonly #noteInlineTop = (): void => {
    if (this.#unwrap()) return;
    const at = this.#inlineWidth() === undefined ? undefined : this.#inlineTopNow();
    this.#inlineTop = at && this.#noted(at);
  };

  /**
   * Inline, once the editor's text has changed width since the view last settled, puts back what
   * its lines wrapping anew moved, as `#rewrappedTop` says. Says whether it had.
   */
  #unwrap(): boolean {
    if (!this.#rewrappedTop()) return false;
    this.#keepTop(() => {});
    return true;
  }

  /**
   * An editor is about to bring a range on screen as it measures, as a cursor a key or
   * `reveal` moved: that scroll is the reader's, or Lo's, not one that keeps what's on screen in
   * place. What the editor scrolled before it counts as the view's own; what it scrolls from here
   * doesn't, until it measures again.
   */
  #intoView(): void {
    this.#tookEditorScroll();
    this.#intoViewFrom = this.dom.scrollTop;
  }

  /**
   * Inline, the editor has brought a range on screen. If it scrolled there once the text had
   * changed width since the view last settled, it brought it to where the lines wrapped anew put
   * it, and putting them back would take it off screen again: the place it chose stands, and
   * what's at the top is noted afresh from there.
   */
  #broughtIntoView(): void {
    const from = this.#intoViewFrom;
    this.#intoViewFrom = undefined;
    if (from === undefined || Math.abs(this.dom.scrollTop - from) < 0.5) return;
    if (!this.#rewrappedTop()) return;
    this.#inlineTop = undefined;
    if (!this.#jumped) this.#holding = undefined;
  }

  /** Counts what an editor scrolled as it measured, since it started, as the view's own. */
  #tookEditorScroll(): void {
    const scroll = this.#editorScroll;
    this.#editorScroll = undefined;
    if (scroll !== undefined) this.#ownScroll += this.dom.scrollTop - scroll;
  }

  /** Notes what's at the top inline once the editor's update is done, as the spacer pass runs. */
  #noteAfterUpdate(): void {
    if (this.#noting) return;
    this.#noting = true;
    queueMicrotask(() => {
      this.#noting = false;
      this.#noteInlineTop();
    });
  }

  /**
   * What to put back inline as the text changes width: a jump's line; or else the line the reader is
   * at, while it's on screen; or else the first line that starts there, as the spacer pass keeps
   * side by side, so a line that runs on above the screen, which wraps onto more or fewer rows,
   * moves nothing below it. While the view holds a line, it's where that is once the line held is
   * back where it belongs.
   */
  #inlineTopNow(): Viewport | undefined {
    const screen = this.dom.getBoundingClientRect();
    const jumped = this.#jumped;
    if (jumped && this.#atOf(jumped.at)) {
      return { at: jumped.at, offset: screen.top - this.#jumpedAt(jumped) };
    }
    const held = this.#holding;
    const holding = held && performance.now() < this.#holdEnds && !this.#scrolledAway(held);
    const drawn = holding ? this.#spotTop(held.at) : undefined;
    // How far everything is to move for the line held to be back: the screen as it shows then.
    const shift = held && drawn !== undefined ? drawn - this.#heldAt(held.at) : 0;
    const reader = this.#readerNow();
    if (reader) return { at: reader.at, offset: reader.offset + shift };
    return this.#firstNow(shift);
  }

  /**
   * The first line that starts on screen, the new side's of two in a row, and where it is, as
   * `viewport()` says: with `shift`, once everything has moved up by that many pixels.
   */
  #firstNow(shift = 0): Viewport | undefined {
    const { x, y, width, height } = this.dom.getBoundingClientRect();
    const screen = new DOMRect(x, y + shift, width, height);
    const drawn = this.#panes().flatMap((pane) => {
      const view = this.#viewOf(pane);
      const found = lineOnScreen(view, screen);
      if (!found) return [];
      const line = view.state.doc.lineAt(found.pos).number;
      return [{ at: this.#spot(this.#placeAt(pane, line)), offset: screen.top - found.top }];
    });
    return drawn.toReversed().toSorted((a, b) => b.offset - a.offset)[0];
  }

  /**
   * What a change of layout keeps where it is, as `viewport()` says: the line the reader's at, while
   * it's on screen, or else the first that starts there, so one that runs on above the screen moves
   * nothing below it as it wraps onto more or fewer rows; or else what's at the top.
   */
  #keptNow(): Viewport {
    return this.#readerNow() ?? this.#firstNow() ?? this.viewport();
  }

  /**
   * Makes a change the reader asked for under line `place`, as a comment box opening, or growing as
   * they type, or a thread they opened: the line stays where it is on screen, and so does all above
   * it. Side by side, the spacer pass holds it; inline, the view puts it back at once.
   */
  #keepLine(place: At, change: () => void): void {
    const pane: Pane = this.#pane === 'inline' ? 'inline' : place.side;
    const view = this.#viewOf(pane);
    this.#keepPos(pane, view.state.doc.line(this.#docLine(pane, place)).from, change);
  }

  /**
   * Makes a change, keeping line `pos` of `pane` where it is on screen, and all above it, or
   * `element`, drawn among its blocks, while it's drawn. Side by side, the spacer pass holds it;
   * inline, the view puts it back at once. Once the text has changed width since the view last
   * settled, where those are drawn now is where the lines wrapping anew put them, not where the
   * reader saw them: what was at the top of the screen goes back instead, as the pass's anchor
   * does side by side.
   */
  #keepPos(pane: Pane, pos: number, change: () => void, element?: HTMLElement): void {
    const view = this.#viewOf(pane);
    if (pane !== 'inline') {
      this.#aligner.anchorAt(pane, pos, element);
      change();
      this.#aligner.schedule();
      return;
    }
    if (this.#rewrappedTop()) {
      this.#keepTop(change);
      return;
    }
    const top = (): number | undefined => {
      if (!element) return drawnTop(view, pos);
      return isDrawn(element) ? element.getBoundingClientRect().top : undefined;
    };
    const before = top();
    change();
    view.requestMeasure();
    view.lineBlockAtHeight(0);
    const after = top();
    if (before !== undefined && after !== undefined && Math.abs(after - before) >= 0.5) {
      this.#scrollBy(after - before);
    }
  }

  /** The keys of the notes whose last line is among document lines `first` to `last` of `pane`. */
  #notesEnding(pane: Pane, first: number, last: number): string[] {
    const file = this.#fileAt(pane, first);
    const marks = this.#marked.get(file)?.new ?? [];
    return marks
      .filter((mark) => {
        const lines = this.#noteRange(pane, mark);
        return lines !== undefined && lines.to >= first && lines.to <= last;
      })
      .toSorted((a, b) => a.order - b.order)
      .map((mark) => mark.key);
  }

  /**
   * A press on the ball beside document lines `first` to `last`: its notes open, or close. Beside
   * lines their popover pins, or closes, as a bubble's does.
   */
  #clickedBall(pane: Pane, first: number, last: number): void {
    const keys = this.#notesEnding(pane, first, last);
    if (this.#mode === 'beside') this.#clickedNotes(keys[0]);
    else this.#toggleNotes(keys);
  }

  /** A press on the stem of note `key`: it opens, or closes, as its ball's press does. */
  #clickedStem(key: string): void {
    if (this.#mode === 'beside') this.#clickedNotes(key);
    else this.#toggleNotes([key]);
  }

  /** Beside lines, a press on note `key`'s mark: the popover of its ball's line pins, or closes. */
  #clickedNotes(key: string | undefined): void {
    const mark = key === undefined ? undefined : this.#markKeys.get(key);
    if (!mark || !this.#renderNotes) return;
    this.#plus.hide();
    const { file, side, line } = this.#shownOf(mark);
    this.#beside.clicked(notesPlace({ file, side, line }));
  }

  /** The notes of `keys` open, or close where one of them is open. */
  #toggleNotes(keys: readonly string[]): void {
    const open = keys.flatMap((key) => this.#noteFor(key) ?? []);
    if (open.length > 0) this.#closeNotes(open);
    else this.#openNotes(keys);
  }

  /** The document lines of `pane` an overview mark covers, if `pane` draws its lines. */
  #noteRange(pane: Pane, mark: OverviewAt): LaneLines | undefined {
    if (pane === 'old' || (pane === 'inline' && !this.#inline?.layout.lines[mark.file])) {
      return undefined;
    }
    const lines = this.#noteSpan(mark);
    return lines && this.#laneRange(pane, mark.file, lines.from, lines.end);
  }

  /**
   * The file lines an overview mark covers, first and last, those past its side's last line left
   * out: none where it starts past it.
   */
  #noteSpan(
    mark: OverviewAt,
  ): { from: { side: Side; line: number }; end: { side: Side; line: number } } | undefined {
    const count = this.#layout.files[mark.file]![mark.side].count;
    if (mark.from > count) return undefined;
    return {
      from: { side: mark.side, line: mark.from },
      end: { side: mark.side, line: Math.min(mark.to, count) },
    };
  }

  // Lanes --------------------------------------------------------------------------------------

  /**
   * Each editor's lanes take files' marks again, as their threads or notes, or what those say of
   * themselves, changed: one update of each editor.
   */
  #redrawLanes(files: readonly number[]): void {
    if (files.length === 0) return;
    for (const file of files) this.#laneDirty.delete(file);
    for (const pane of this.#lanePanes()) {
      const view = this.#viewOf(pane);
      const { doc } = view.state;
      view.dispatch({ effects: this.#lanesOf(pane, files, doc) });
    }
  }

  /** The panes with an editor, each with a lane. */
  #lanePanes(): Pane[] {
    return this.#inline ? ['old', 'new', 'inline'] : ['old', 'new'];
  }

  /** Whether file `file` has marks for a lane: threads, drafts or an overview's. */
  #hasMarks(file: number): boolean {
    return this.#threads[file]!.size > 0 || this.#marked.has(file) || this.#beside.hasDrafts(file);
  }

  /**
   * Files `files`'s marks in the lanes of `pane`, whose text is `doc`, from each file's header to
   * its end: their threads' and drafts', and their notes' on a pane that shows new lines.
   */
  #lanesOf(pane: Pane, files: readonly number[], doc: Text): StateEffect<unknown>[] {
    const effects: StateEffect<unknown>[] = [
      setLane.of(files.map((file) => this.#laneOf(pane, file, doc))),
    ];
    if (pane !== 'old') {
      effects.push(setNotesLane.of(files.map((file) => this.#notesLaneOf(pane, file, doc))));
    }
    return effects;
  }

  /** Where file `file` is in the text of `pane`, `doc`: its header's start to its last line's end. */
  #fileSpan(pane: Pane, file: number, doc: Text): { from: number; to: number } {
    const lines =
      pane === 'inline' ? this.#inline!.layout.files[file]! : this.#layout.files[file]![pane];
    return { from: doc.line(lines.header).from, to: doc.line(lines.header + lines.count).to };
  }

  /** File `file`'s threads' marks in the lane of `pane`, whose text is `doc`. */
  #laneOf(pane: Pane, file: number, doc: Text) {
    const { ranges, bubbles, handles } = this.#beside.lane(pane, file);
    return laneUpdate(doc, this.#fileSpan(pane, file, doc), ranges, bubbles, {
      beside: this.#mode === 'beside',
      lit: this.#lit.stems.threads,
      handles,
    });
  }

  /** File `file`'s notes' marks in the overview's lane of `pane`, whose text is `doc`. */
  #notesLaneOf(pane: Pane, file: number, doc: Text) {
    const ranges: LaneRange[] = [];
    const ends = new Map<number, NoteEnds>();
    const starts = new Map<number, { from: number; words: string }>();
    const marks = (this.#marked.get(file)?.new ?? []).toSorted(byOrder);
    for (const mark of marks) {
      const lines = this.#noteRange(pane, mark);
      if (!lines) continue;
      ranges.push({ ...lines, key: mark.key, tone: 'note' });
      const end = ends.get(lines.to);
      const open =
        this.#mode === 'beside'
          ? this.#beside.noteShown(mark.key)
          : this.#noteFor(mark.key) !== undefined;
      // Named by the lines of the one that starts first, which take in the others'.
      const first = starts.get(lines.to);
      const earlier = first === undefined || mark.from < first.from;
      if (earlier) starts.set(lines.to, { from: mark.from, words: mark.words });
      ends.set(lines.to, {
        keys: [...(end?.keys ?? []), mark.key],
        open: (end?.open ?? false) || open,
        words: earlier ? mark.words : first.words,
        between: this.#mode === 'between',
      });
    }
    return notesLaneUpdate(
      doc,
      this.#fileSpan(pane, file, doc),
      ranges,
      ends,
      this.#lit.stems.notes,
    );
  }

  /**
   * The document lines of `pane` a range of file `file`'s lines covers, from `from` to `end`. A
   * range from one side's lines to the other's covers, in each side's column, that side's lines
   * from the row it starts in to the row it ends in, and starts at the top of its first line where
   * it runs on from the other side's, and ends at the foot of its last where it runs on into them:
   * only its own first line takes the tick, and its own last line the mark.
   */
  #laneRange(
    pane: Pane,
    file: number,
    from: { side: Side; line: number },
    end: { side: Side; line: number },
  ): LaneLines | undefined {
    const first = this.#docLine(pane, { file, ...from });
    const last = this.#docLine(pane, { file, ...end });
    if (pane === 'inline' || from.side === end.side) {
      if (pane !== 'inline' && pane !== end.side) return undefined;
      return { from: Math.min(first, last), to: Math.max(first, last), tick: true, foot: true };
    }
    if (pane === from.side) {
      return last > first ? { from: first, to: last, tick: true, foot: false } : undefined;
    }
    return first < last ? { from: first, to: last, tick: false, foot: true } : undefined;
  }

  // What's lit ---------------------------------------------------------------------------------

  /** What the view lights now: one range's rows, and the stems in their lit colours. */
  #lit: Lit = UNLIT;
  /** The range the pointer is on: a mark, a stem, a card. */
  #pointed: LitRange | undefined;
  /** The thread a key landed on, between lines, while the cursor stays on its lines. */
  #keyLit: LitRange | undefined;
  /** Between lines, the new comment's box that had focus last, while it's open, by its key. */
  #pickedKey: string | undefined;

  /**
   * Lights what should be lit now, one range at a time: a popover pinned or a comment box open on
   * lines, else where a key landed, else what the pointer is on. Its rows are lit in each editor,
   * and the stems whose colour changed are drawn again.
   */
  #relight(): void {
    const lights: Lights = {
      // Lines a drag picks are picked over everything else, like a box's: a drag from an end of a
      // box's bracket keeps the bracket lit.
      pinned: this.#pick?.started
        ? { picked: 'box' in this.#pick ? { lane: 'threads', key: this.#pick.key } : undefined }
        : this.#mode === 'beside'
          ? this.#beside.pinnedLight()
          : this.#pickedBetween(),
      focused: this.#beside.focusedCard(),
      keyed: this.#mode === 'between' ? this.#keyLit : undefined,
      pointed: this.#pointed ?? this.#beside.pointedCard,
    };
    const lit = lightOf(lights);
    const was = this.#lit;
    this.#lit = lit;
    for (const pane of this.#lanePanes()) {
      const view = this.#viewOf(pane);
      const rows = this.#litRowsIn(pane, lit);
      if (!sameLit(litOf(view.state), rows)) view.dispatch({ effects: setLit.of(rows) });
    }
    const files = new Set<number>();
    for (const lane of ['threads', 'notes'] as const) {
      const before = was.stems[lane];
      const after = lit.stems[lane];
      for (const key of before) if (!after.has(key)) this.#fileOfRange(lane, key, files);
      for (const key of after) if (!before.has(key)) this.#fileOfRange(lane, key, files);
    }
    if (files.size === 0) return;
    for (const file of files) this.#laneDirty.add(file);
    this.#redrawLanes([...this.#laneDirty]);
  }

  /** Adds the file of range `key` in `lane` to `files`, if the view has it. */
  #fileOfRange(lane: LitRange['lane'], key: string, files: Set<number>): void {
    const file = lane === 'notes' ? this.#markKeys.get(key)?.file : this.#beside.linesOf(key)?.file;
    if (file !== undefined) files.add(file);
  }

  /**
   * Between lines, the new comment's box on lines open in the flow that has focus, or had it last,
   * whose lines count as pinned.
   */
  #pickedBetween(): Lights['pinned'] {
    for (const [key, open] of this.#boxes) {
      if (open.box.hasFocus && open.box.thread === undefined) this.#pickedKey = key;
    }
    const open = this.#pickedKey === undefined ? undefined : this.#boxes.get(this.#pickedKey);
    if (!open || open.box.thread !== undefined || open.place.line === 0) return undefined;
    const { place } = open;
    const first = open.from?.line ?? place.line;
    return {
      picked: { lane: 'threads', key: draftKey(place.file, place.side, first, place.line) },
    };
  }

  /**
   * The lines picked: a drag's from the `+` under way, else those of the comment box being written
   * whose lines are picked, as `lightOf` found it.
   */
  #pickedLines(): { file: number; from: { side: Side; line: number }; end: At } | undefined {
    const pick = this.#pick;
    if (pick?.started) {
      const { file, side } = pick;
      const from = Math.min(pick.anchor, pick.end);
      return {
        file,
        from: { side, line: from },
        end: { file, side, line: Math.max(pick.anchor, pick.end) },
      };
    }
    if (this.#mode === 'beside') {
      const box = this.#beside.pickedBox();
      return box && { file: box.place.file, from: box.from ?? box.place, end: box.place };
    }
    const open = this.#pickedKey === undefined ? undefined : this.#boxes.get(this.#pickedKey);
    return open && { file: open.place.file, from: open.from ?? open.place, end: open.place };
  }

  /** The rows of `pane` what's lit covers, as runs of document lines, or none. */
  #litRowsIn(pane: Pane, lit: Lit): LitRows | null {
    const range = lit.range;
    if (!range && !lit.picked) return null;
    let lines:
      | { file: number; from: { side: Side; line: number }; end: { side: Side; line: number } }
      | undefined;
    if (lit.picked) lines = this.#pickedLines();
    else if (range?.lane === 'notes') {
      const mark = this.#markKeys.get(range.key);
      const covered = mark && this.#noteSpan(mark);
      lines = mark && covered && { file: mark.file, ...covered };
    } else if (range) lines = this.#beside.linesOf(range.key);
    if (!lines || lines.end.line < 1) return null;
    if (pane === 'inline' ? !this.#inline?.layout.lines[lines.file] : this.#noteOf(lines.file)) {
      return null;
    }
    const covered = this.#laneRange(pane, lines.file, lines.from, lines.end);
    if (!covered) return null;
    const rows: { from: number; to: number }[] = [];
    // Inline, a range on one side's lines leaves out the rows of the other side's between them.
    const side = lines.from.side === lines.end.side ? lines.from.side : undefined;
    if (pane !== 'inline' || side === undefined) rows.push({ from: covered.from, to: covered.to });
    else {
      const layout = this.#inline!.layout;
      for (let line = covered.from; line <= covered.to; line++) {
        if (layout.lineAt(line)[side] === 0) continue;
        const last = rows.at(-1);
        if (last && last.to === line - 1) last.to = line;
        else rows.push({ from: line, to: line });
      }
    }
    return { rows, picked: lit.picked };
  }

  /**
   * The range the pointer `event` is on: the mark or the stem nearest it in a lane, a card in the
   * popover, a thread's card between lines, or a note.
   */
  #rangeAt(event: PointerEvent): LitRange | undefined {
    const { target } = event;
    // The popover's cards are its own to follow.
    if (!(target instanceof Element) || this.#beside.cardUnder(target) !== null) return undefined;
    // A thread's stem or mark before a draft's in one cell, as the preview takes it; a draft's
    // alone lights the draft.
    const under = rangeUnder(event, (key) => !isDraftKey(key)) ?? rangeUnder(event);
    if (under) return { lane: under.kind, key: under.key };
    const thread = target.closest<HTMLElement>('.lo-diffthread [data-thread-id]')?.dataset.threadId;
    if (thread !== undefined) return { lane: 'threads', key: thread };
    const note = target.closest<HTMLElement>('.lo-diffthread__note')?.dataset.note;
    if (note !== undefined) return { lane: 'notes', key: note };
    return undefined;
  }

  /** The pointer moved, or left the view: the range it's on lights at once. */
  readonly #pointRange = (event: PointerEvent): void => {
    const next = event.type === 'pointerleave' ? undefined : this.#rangeAt(event);
    if (sameRange(next, this.#pointed)) return;
    this.#pointed = next;
    this.#relight();
  };

  /**
   * The cursor came to document line `line` of `pane`: where a key landed lights while the cursor
   * stays on its lines, in its column or, side by side, on their rows in the other.
   */
  #keepKeyLit(pane: Pane, line: number): void {
    const keyed = this.#keyLit;
    if (!keyed) return;
    const on = (where: Pane, at: number): boolean =>
      this.#litRowsIn(where, { ...UNLIT, range: keyed })?.rows.some(
        (run) => at >= run.from && at <= run.to,
      ) ?? false;
    if (on(pane, line)) return;
    if (pane !== 'inline' && on(pane === 'old' ? 'new' : 'old', this.#otherSideLine(pane, line))) {
      return;
    }
    this.#keyLit = undefined;
    this.#relight();
  }

  // The threads' popover, beside lines --------------------------------------------------------

  pinThread(id: string, focus = false): boolean {
    this.#uncoverThread(id);
    return this.#beside.pinThread(id, focus);
  }

  showThread(id: string): boolean {
    this.#uncoverThread(id);
    const between = this.#mode === 'between';
    if (between && !this.openThread(id, true)) return false;
    const found = this.#atOf({ kind: 'thread', thread: id });
    if (!found) return false;
    const { file, line } = found.place;
    if (line > 0) this.#enterFor(file);
    this.#walk = { ...found.place, thread: id };
    this.#moveCursor(found);
    this.#aim(found.place, () => this.showThread(id));
    // Its line isn't in to show it on, nor for the popover to open at.
    if (this.#aimed) return true;
    // The thread the keys act on, as one `]t` lands on is, and the next is counted from.
    const pane: Pane = this.#pane === 'inline' ? 'inline' : found.place.side;
    const at = this.#placeAt(pane, this.#docLine(pane, found.place));
    const drawn = this.#drawnKey(found.place.file, id);
    const landed = this.#landed?.thread === id;
    if (drawn !== undefined) this.#land({ ...at, thread: id, drawn });
    if (drawn !== undefined && !landed) return true;
    if (between) this.#showCard(id);
    else this.#beside.pinAfterScroll(id, false);
    return true;
  }

  walkFrom(id: string): void {
    const found = this.#atOf({ kind: 'thread', thread: id });
    const pane = this.#activePane();
    const { doc, selection } = this.#viewOf(pane).state;
    const { file } = this.#placeAt(pane, doc.lineAt(selection.main.head).number);
    if (found?.place.file === file) this.#walk = { ...found.place, thread: id };
  }

  pinned(): readonly string[] {
    return this.#beside.pinned();
  }

  popoverPinned(): boolean {
    return this.#beside.popoverPinned();
  }

  inHand(): InHand {
    const selects = this.#panes().some((pane) => hasSelected(this.#viewOf(pane)));
    const words = wordsIn(this.dom);
    return {
      selected: selects ? this.#selection : undefined,
      words: words && this.#wordsSeen(words) ? words.number : undefined,
      threads: this.#beside.pinning(),
      peek: this.#peekedAt() ? this.#peeked : undefined,
      note: this.hasOpenNote() ? this.#opened : this.#beside.notesPinned(),
    };
  }

  /** Whether any of the words selected in `own`, a card or a part of one, over `area`, can be seen. */
  #wordsSeen({ own, area }: SelectedWords): boolean {
    const pane = this.dom.getBoundingClientRect();
    const popover = own.closest('.lo-threadpop')?.getBoundingClientRect() ?? pane;
    const screen = {
      top: Math.max(pane.top, popover.top),
      bottom: Math.min(pane.bottom, popover.bottom),
    };
    return uncovered(area, own, screen);
  }

  backTo(what: keyof InHand): void {
    // Seen while they're in hand, and focus going elsewhere would end them.
    if (what === 'words') return;
    if (what === 'selected') this.keyState().away?.line?.();
    const place =
      what === 'peek'
        ? this.#peekedAt()
        : what === 'note'
          ? this.#notes.findLast(({ shown }) => this.#drawable(shown))?.shown
          : undefined;
    if (place) this.reveal(this.#lineTarget(place, 0));
    else if (what !== 'selected' && this.#beside.backToPinned()) return;
    if (what === 'peek' && this.#peek) this.#peek.block.focus();
    else this.focus();
  }

  endWords(): void {
    endWords(this.dom);
  }

  closePopover(): boolean {
    return this.#beside.closePopover();
  }

  setDrafts(drafts: readonly DraftMark[]): void {
    this.#beside.setDrafts(drafts);
    // A draft's line shows among collapsed ones from then on, as one a comment box opened on does.
    const redraw = new Set<number>();
    for (const { file, side, line } of this.#beside.draftEnds()) {
      const kept = this.#keep[file]!;
      this.#boxLines[file]![side].add(line);
      this.#keepAt(file);
      if (!sameKept(kept, this.#keep[file]!)) redraw.add(file);
    }
    if (redraw.size > 0) this.#keepTop(() => this.#refreshAll([...redraw]));
  }

  openDraft(at: Place | { readonly thread: string }): boolean {
    return this.#beside.openDraft(at);
  }

  /** Places the popover again by its lines, once the editor has measured what it drew. */
  readonly #placePop = { read: (): void => {}, write: (): void => this.#beside.place() };

  /**
   * What the threads beside lines ask of the view: its threads, where its lines are drawn, and the
   * changes they make to it.
   */
  #besideHost(): BesideHost {
    return {
      root: this.dom,
      scroller: this.dom,
      nonce: this.#nonce,
      // Its own, made as a thread first shows, first in the scroll: before the edge between the
      // sides.
      popover: (pop) => new ThreadPop(pop),
      notes: {
        ending: (at) =>
          this.#endingAt(at).map((mark) => this.#noteView(mark.key, this.#shownOf(mark))),
        end: (key) => {
          const mark = this.#markKeys.get(key);
          const shown = mark && this.#shownOf(mark);
          return shown && { file: shown.file, side: shown.side, line: shown.line };
        },
        range: (pane, key) => {
          const mark = this.#markKeys.get(key);
          return mark && this.#noteRange(pane, mark);
        },
        name: (notes) => this.#notesName(notes.map((note) => note.key)),
        target: (at, note) => {
          const target: NoteTarget = { kind: 'note', at: this.#outward(at) };
          if (note !== undefined) target.note = note;
          return target;
        },
        render: () => this.#renderNotes,
      },
      spot: (at) => this.#spot(at),
      mode: () => this.#mode,
      threadsIn: (file) => this.#threads[file],
      fileOf: (id) => this.#index.get(id),
      threadPlace: (id) => this.#threadPlace(id),
      threadOpen: (id) => this.#hosts.get(id)?.open ?? false,
      panes: () => this.#panes(),
      lanePanes: () => this.#lanePanes(),
      activePane: () => this.#activePane(),
      // A file's own threads' bubble is in the left column's header.
      popPane: (at) => {
        if (this.#pane === 'inline') return 'inline';
        return at.line === 0 ? 'old' : at.side;
      },
      viewOf: (pane) => this.#viewOf(pane),
      hasLines: (pane, file) => pane !== 'inline' || Boolean(this.#inline?.layout.lines[file]),
      drawsLine: (at) => at.line === 0 || this.#noteOf(at.file) === undefined,
      hides: (file) => {
        const note = this.#noteOf(file);
        return note !== undefined && !COMING.has(note);
      },
      enter: (file) => this.#enterFor(file),
      docLine: (pane, at) => this.#docLine(pane, at),
      placeAt: (pane, line) => this.#placeAt(pane, line),
      otherRow: (pane, line) => {
        if (pane === 'inline') return undefined;
        return { pane: pane === 'old' ? 'new' : 'old', line: this.#otherSideLine(pane, line) };
      },
      laneRange: (pane, file, from, end) => this.#laneRange(pane, file, from, end),
      room: (): PopRoom => ({
        scroll: this.dom.scrollTop,
        height: this.dom.clientHeight,
        width: this.dom.clientWidth,
        edge: this.dom.offsetWidth - this.dom.clientLeft,
        end: this.dom.scrollHeight,
        header: HEADER_HEIGHT,
      }),
      scrollBy: (by) => this.#scrollOn(by),
      putCursor: (pane, line) => {
        const view = this.#viewOf(pane);
        this.#aligner.unfollow();
        view.dispatch({ selection: { anchor: view.state.doc.line(line).from } });
        this.#lastPane = pane;
      },
      focusLine: (at) => this.#focusLine(at),
      cursorCovered: () => this.#cursorCovered(),
      marksChanged: (files, headers) => {
        for (const file of files) this.#laneDirty.add(file);
        for (const file of headers) this.#refresh(file);
        this.#redrawLanes([...this.#laneDirty]);
      },
      relight: () => this.#relight(),
      keep: (file) => this.#keepAt(file),
      showLine: (place) => {
        const before = this.#keep[place.file]!;
        this.#keepAt(place.file);
        if (!sameKept(before, this.#keep[place.file]!)) {
          this.#keepLine(place, () => this.#refresh(place.file));
        }
      },
      boxShown: () => {
        this.#holding = undefined;
        this.#jumped = undefined;
        this.#aligner.anchorHere();
      },
      moveBox: (box, at) => this.#moveBox(box, at),
      handles: true,
    };
  }

  /** The pointer came over something, or left the view: a mark it rests on previews its popover. */
  readonly #hoverMark = (event: PointerEvent): void => this.#beside.hover(event);

  /** Focus moved in the view or out of it: what it's in may light another range, once it's there. */
  readonly #focusRelight = (): void =>
    queueMicrotask(() => {
      if (this.dom.isConnected) this.#relight();
    });

  /** A click on a mark beside lines pins its popover, and takes focus into it, or closes it. */
  readonly #clickMark = (event: MouseEvent): void => {
    const marked = this.#beside.markOf(event);
    if (!marked || event.button !== 0) return;
    event.preventDefault();
    this.#plus.hide();
    // Another line's thread than the one `]t` is on: the cursor goes there.
    if (marked.thread !== this.#walk?.thread) this.#stray('moved');
    this.#beside.clicked(marked.at);
  };

  /** `Esc` in the diff's code, with Vim waiting on nothing: the note opened last closes. */
  readonly #escape = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.metaKey || event.ctrlKey || event.altKey) return;
    const { target } = event;
    if (this.#notes.length === 0 || event.shiftKey || !(target instanceof Element)) return;
    // Not in a comment box, which is a scope of its own, nor in Vim's prompt.
    if (target.closest(`[${SCOPE_ATTRIBUTE}]`) !== this.dom) return;
    const view = this.#viewOf(this.#activePane());
    if (!view.contentDOM.contains(target) || !idle(view)) return;
    this.closeNote();
  };

  // Moving -----------------------------------------------------------------------------------

  reveal(at: Target): boolean {
    const found = this.#atOf(at);
    if (!found) return false;
    this.#stray('jump');
    this.#moveCursor(found);
    this.#aim(found.place, () => {
      const now = this.#atOf(at);
      if (now) this.#moveCursor(now);
    });
    return true;
  }

  /**
   * After a jump to `place`: if that's a line of a file whose lines are on their way, its header is
   * as far as it got, and `go` takes it there once they're in.
   */
  #aim({ file, line }: At, go: () => void): void {
    const comes = this.#coming.has(file) || this.#loading.has(file);
    this.#aimed = line > 0 && comes ? { file, go } : undefined;
  }

  revealAtTop(at: Target): boolean {
    const found = this.#atOf(at);
    if (!found) return false;
    this.#stray('jump');
    this.#moveCursor(found, { top: true });
    return true;
  }

  /** The reader went somewhere by another way than `]t`, which goes on from the cursor then. */
  #stray(by: Strayed): void {
    this.#walk = undefined;
    this.#on.strayed?.(by);
  }

  land(at: Target): void {
    const found = this.#atOf(at);
    if (!found) return;
    const aimed = this.#aimed;
    if (aimed?.file === found.place.file) {
      const go = (): void => {
        aimed.go();
        this.land(at);
      };
      this.#aimed = { ...aimed, go };
    }
    const pane: Pane = this.#pane === 'inline' ? 'inline' : found.place.side;
    const view = this.#viewOf(pane);
    landLine(view, this.#docLine(pane, found.place));
  }

  /**
   * A jump that got as far as the header of one of `files`, whose lines have come, or won't, goes
   * on, once the caller is done keeping what's on screen in place, unless the reader is quicker.
   */
  #goAimed(files: readonly number[]): void {
    const aimed = this.#aimed;
    if (!aimed || !files.includes(aimed.file)) return;
    queueMicrotask(() => {
      if (this.#aimed !== aimed || this.#gone.signal.aborted) return;
      this.#aimed = undefined;
      aimed.go();
    });
  }

  /**
   * The search that waits for files still to come hears that `files` have, or won't: with a match in
   * one, or none left to come, it searches again, as a jump that waited goes on.
   */
  #searchOn(files: readonly number[]): void {
    const sought = this.#sought;
    if (!sought) return;
    const { pane, waiting } = sought;
    const sides: readonly Side[] = pane === 'inline' ? ['old', 'new'] : [pane];
    const found = files.some((file) =>
      sides.some((side) => this.#lines[file]![side].some((line) => waiting.matches(line))),
    );
    if (!found && this.#coming.size > 0) {
      waiting.still(this.#coming.size);
      return;
    }
    queueMicrotask(() => {
      if (this.#sought !== sought || this.#gone.signal.aborted) return;
      this.#sought = undefined;
      waiting.again();
    });
  }

  /** The reader, or another jump, goes elsewhere: what waits for lines on their way doesn't now. */
  #dropWaits(): void {
    this.#aimed = undefined;
    const sought = this.#sought;
    this.#sought = undefined;
    sought?.waiting.drop();
  }

  /**
   * Moves the cursor to `found`, and brings its line on screen, as `how` says (`#bring`), or with
   * `still`, leaves the scroll to what comes right after.
   */
  #moveCursor({ place, column }: { place: At; column: number }, how: Landing | 'still' = {}): void {
    // The move starts from what the reader sees: what the text changing width moved goes back.
    this.#unwrap();
    // What's at the top is wherever this puts it now.
    this.#holding = undefined;
    this.#jumped = undefined;
    this.#dropWaits();
    this.#short = undefined;
    this.#measured();
    const pane: Pane = this.#pane === 'inline' ? 'inline' : place.side;
    const view = this.#viewOf(pane);
    const line = view.state.doc.line(this.#docLine(pane, place));
    // What Vim was in the middle of, such as a count typed before `⌃o`, ends here.
    this.clearPending();
    this.#lastPane = pane;
    this.#lastSide = place.side;
    this.#aligner.follow(pane === 'inline' ? undefined : pane);
    view.dispatch({ selection: { anchor: line.from + Math.min(column, line.length) } });
    // With focus in the popover, the editor says nothing of it, and a cursor off the popover's lines
    // takes focus with it.
    if (this.#beside.hasFocus()) this.#tell(pane);
    if (how !== 'still') this.#bring(pane, line.number, how);
    // The ring goes onto a header the cursor moves to, or off one, with focus here or elsewhere.
    this.#markKeyed(place);
    this.#watchFile();
  }

  /**
   * Brings document line `line` of `pane`, where the cursor just came, to where what the reader went
   * there for can be read. A `change` that starts there is all of its lines, on both sides.
   * Whatever is on screen whole stays where it is, with a few lines under it, or any with `edge`,
   * for a move that can end on the screen's last line. The rest goes a quarter of the way down, or
   * a file's header to the top, as anything does with `top`, however near the end it is; and with
   * `anew`, so does what's on screen, for where something is over it. The editor scrolls as it next
   * measures, and draws the line where it lands, never anywhere on the way; the view then holds it
   * there while what's around it is measured, too.
   */
  #bring(
    pane: Pane,
    line: number,
    { top = false, change = false, edge = false, anew = false }: Landing,
  ): void {
    const place = this.#placeAt(pane, line);
    const shows = (change ? this.#changeAt(pane, line) : undefined) ?? [place, place];
    const view = this.#viewOf(pane);
    const height = this.dom.clientHeight;
    if (height === 0) {
      view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head) });
      return;
    }
    if (!top && !anew && this.#readable(shows, edge ? 0 : LAND_ROOM)) return;
    const [first] = shows;
    const down =
      top || first.line === 0
        ? 0
        : Math.max(
            HEADER_HEIGHT + findRoom(view, this.dom.clientWidth),
            Math.round(height * LAND_AT),
          );
    // Room for it to come to the top, there before the editor scrolls: what's left below the screen
    // goes as the scroll comes.
    if (down === 0) this.#setRoom(Math.max(this.#roomHeight, height));
    const shown: Pane = this.#pane === 'inline' ? 'inline' : first.side;
    const { state } = this.#viewOf(shown);
    this.#viewOf(shown).dispatch({
      effects: EditorView.scrollIntoView(state.doc.line(this.#docLine(shown, first)).from, {
        y: 'start',
        yMargin: Math.max(0, down - HEADER_HEIGHT),
      }),
    });
    this.#bringing = true;
    // After the editor has measured, which it was asked to first.
    requestAnimationFrame(() => {
      this.#bringing = false;
    });
    this.#hold({ at: this.#spot(first), offset: -down }, down === 0);
    // Where it leaves the cursor is where it stays: brought back on screen, it would take the line
    // away again each frame the hold puts it back.
    this.#aligner.unfollow();
  }

  /** Brings document line `line` of `pane` back, where the cursor is still, as a jump to it does. */
  #bringAgain(pane: Pane, line: number): void {
    const { dom, state } = this.#viewOf(pane);
    if (!dom.isConnected || state.doc.lineAt(state.selection.main.head).number !== line) return;
    this.#holding = undefined;
    this.#jumped = undefined;
    this.#bring(pane, line, {});
  }

  /** The first and last lines of the change `]c` stops at on document line `line` of `pane`. */
  #changeAt(pane: Pane, line: number): readonly [first: At, last: At] | undefined {
    const file = this.#fileAt(pane, line);
    const change = this.#diffs[file]?.changes[this.#stopsIn(pane, 'change', file).indexOf(line)];
    if (!change) return undefined;
    const count = (side: Side): number => change[side].end - change[side].start;
    const longer: Side = count('old') > count('new') ? 'old' : 'new';
    if (count(longer) === 0) return undefined;
    // Side by side, the longer side's lines are all its rows. Inline, the removed lines come first.
    const inline = this.#pane === 'inline';
    const from = inline && count('old') > 0 ? 'old' : longer;
    const to = inline && count('new') > 0 ? 'new' : longer;
    return [
      { file, side: from, line: change[from].start },
      { file, side: to, line: change[to].end - 1 },
    ];
  }

  /**
   * Whether the lines from `first` to `last` are on screen whole as it shows now, clear of the
   * header pinned over its top and of the find bar, with `room` lines more under them.
   */
  #readable([first, last]: readonly [first: At, last: At], room: number): boolean {
    const top = this.#spotTop(this.#spot(first));
    const bottom = this.#spotBottom(this.#spot(last));
    if (top === undefined || bottom === undefined) return false;
    const screen = this.dom.getBoundingClientRect().top;
    const under = room * this.views.new.defaultLineHeight;
    const over =
      first.line === 0 ? 0 : HEADER_HEIGHT + findRoom(this.views.new, this.dom.clientWidth);
    return top >= screen + over - 1 && bottom + under <= screen + this.dom.clientHeight + 1;
  }

  /** The place `at` names, and the column on it, if the view has it. */
  #atOf(at: Target): { place: At; column: number } | undefined {
    const fileOf = (id: string): number | undefined => this.#index.get(id);
    switch (at.kind) {
      case 'line':
      case 'draft':
      case 'note': {
        const file = fileOf(at.at.file);
        if (file === undefined) return undefined;
        const line = 'line' in at.at ? at.at.line : Math.max(at.at.from, at.at.to);
        const column = 'line' in at.at ? (at.at.column ?? 0) : 0;
        return { place: { file, side: at.at.side, line }, column };
      }
      case 'header': {
        const file = fileOf(at.file);
        return file === undefined
          ? undefined
          : { place: { file, side: at.side, line: 0 }, column: 0 };
      }
      case 'file': {
        const file = fileOf(at.file);
        return file === undefined ? undefined : { place: this.#headerOf(file), column: 0 };
      }
      case 'thread': {
        const place = this.#threadPlace(at.thread);
        return place && { place, column: 0 };
      }
      case 'layer':
      case 'block':
      case 'term':
      case 'selection':
      case 'tab':
      case 'row':
      case 'box':
      case 'lines':
      case 'notice':
      case 'link':
      case 'none':
        return undefined;
      default:
        at satisfies never;
        return undefined;
    }
  }

  setCollapsed(id: string, collapsed: boolean): void {
    const file = this.#fileOf(id);
    const drawn = this.#loaded.has(file) || this.#coming.has(file);
    if (!drawn || this.#closed.has(file) === collapsed) return;
    if (collapsed) this.#close(file);
    else this.#closed.delete(file);
    this.#refresh(file, [], { inline: this.#inline && !collapsed ? this.#addInline(file) : [] });
  }

  keysFile(): string {
    this.#measured();
    return this.#ids[this.#cursorFile() ?? this.#fileDown(0)]!;
  }

  filesOnScreen(): readonly string[] {
    this.#measured();
    const last = this.#fileDown(Math.max(0, this.dom.clientHeight - 2));
    return this.#ids.slice(this.#fileDown(0), last + 1);
  }

  /**
   * The file whose rows are `down` pixels under the screen's top edge: the one place that says which
   * file is at the top. Side by side, the room beside a file's last removed lines is drawn as part of
   * the header after it, and is the file's above.
   */
  #fileDown(down: number): number {
    const pane: Pane = this.#pane === 'inline' ? 'inline' : 'new';
    const view = this.#viewOf(pane);
    const at = this.dom.getBoundingClientRect().top - view.documentTop + down;
    const block = view.lineBlockAtHeight(Math.max(0, at + 1));
    const file = this.#fileAt(pane, view.state.doc.lineAt(block.from).number);
    return file > 0 && this.#headerTop(pane, view, file) > at + 0.5 ? file - 1 : file;
  }

  /**
   * How far down `pane`'s editor `view` the header of file `file` starts: its own top, not that of
   * what the editor draws before it, such as the room that lines up the file above.
   */
  #headerTop(pane: Pane, view: EditorView, file: number): number {
    const header = this.#docLine(pane, { file, side: 'new', line: 0 });
    return ownTop(view.lineBlockAt(view.state.doc.line(header).from));
  }

  viewport(): Viewport {
    const held = this.#heldTop();
    if (held) return held;
    this.#holding = undefined;
    this.#measured();
    const pane: Pane = this.#pane === 'inline' ? 'inline' : 'new';
    const view = this.#viewOf(pane);
    const top = this.dom.getBoundingClientRect().top - view.documentTop;
    // A line of text or a file's header, which every version of the file has: not collapsed
    // lines, a note or a spacer, whose size can change when the file's lines do. Past them, the
    // next line down, below the screen's top.
    let block = view.elementAtHeight(Math.max(0, top));
    for (let step = 0; step < 50 && !this.#steadyBlock(pane, view, block); step++) {
      if (block.bottom >= view.contentHeight) break;
      block = view.elementAtHeight(block.bottom + 0.5);
    }
    const line = view.state.doc.lineAt(block.from).number;
    // Where it's drawn, which the height map can be off from by a line it has only estimated.
    const drawn = drawnTop(view, block.from);
    const offset =
      drawn === undefined ? top - block.top : this.dom.getBoundingClientRect().top - drawn;
    return { at: this.#spot(this.#placeAt(pane, line)), offset };
  }

  writing(): Viewport | undefined {
    const writing = this.#writing();
    return writing && this.#lineKept(writing);
  }

  left(): Left {
    const files: [string, { closed: boolean; opened: Opened }][] = [];
    for (const file of this.#files.keys()) {
      if (!(this.#loaded.has(file) || this.#coming.has(file))) continue;
      const opened = { lines: this.#open[file]!, whole: this.#whole.has(file) };
      files.push([this.#ids[file]!, { closed: this.#closed.has(file), opened }]);
    }
    const threads: [string, boolean][] = [];
    for (const host of this.#hosts.values()) if (host.moved) threads.push([host.id, host.open]);
    return {
      files: new Map(files),
      threads: new Map(threads),
      pinned: this.#beside.reading(),
    };
  }

  goOn({ threads, pinned }: Omit<Left, 'files'>): void {
    if (this.#mode === 'between') {
      for (const [id, open] of threads) this.#openThread(id, open, false);
    }
    if (pinned) this.#beside.goOn(pinned);
  }

  selected(): Selected | undefined {
    for (const pane of this.#panes()) {
      const view = this.#viewOf(pane);
      const selection = selectionOf(view);
      if (!selection) continue;
      // It's asked after each key while a push waits, and may be over every line there is.
      const { state } = view;
      const { doc } = state;
      const own = JSON.stringify([pane, selection]);
      if (this.#picked?.own === own && this.#picked.state === state) return this.#picked.selected;
      const lines = this.#wholeFolds(pane, selectedLines(view));
      const key = `${own} ${lines.anchor} ${lines.head}`;
      if (this.#picked?.key === key && this.#picked.state.doc === doc) {
        this.#picked = { ...this.#picked, state };
        return this.#picked.selected;
      }
      const end = (which: 'anchor' | 'head'): SelectedEnd => {
        const at = selection[which];
        const line = lines[which];
        const place = this.#placeAt(pane, line);
        // Collapsed lines at an end are taken whole, whichever of them it's on, and so is the last
        // line, where the selection goes on to the start of the next: its line break too.
        const up = selection.head.line < selection.anchor.line;
        const top = which === (up ? 'head' : 'anchor');
        const edge = top ? 0 : doc.line(line).length + (at.line > line ? 1 : 0);
        const cut = line === at.line && !this.#foldOver(pane, line);
        return {
          file: this.#ids[place.file]!,
          side: place.side,
          line: place.line,
          column: cut ? at.column : edge,
        };
      };
      const selected: Selected = {
        pane,
        anchor: end('anchor'),
        head: end('head'),
        vim: selection.vim,
        across: this.#spansIn(pane, lines.anchor, lines.head),
      };
      this.#picked = { own, key, state, selected };
      return selected;
    }
    return undefined;
  }

  select({ pane, anchor, head, vim, across }: Selected): boolean {
    if (!this.#panes().includes(pane)) return false;
    const lineOf = ({ file, side, line }: SelectedEnd): number | undefined => {
      const at = this.#index.get(file);
      return at === undefined ? undefined : this.#docLine(pane, { file: at, side, line });
    };
    const [from, to] = [lineOf(anchor), lineOf(head)];
    if (from === undefined || to === undefined) return false;
    if (!sameSpans(this.#spansIn(pane, from, to), across)) return false;
    const view = this.#viewOf(pane);
    const down = from === to ? head.column >= anchor.column : to > from;
    const [first, last] = down ? [anchor, head] : [head, anchor];
    const short = last.column < view.state.doc.line(down ? to : from).length;
    const cut = [...(first.column > 0 ? [first] : []), ...(short ? [last] : [])];
    this.#openPicked(across, vim === 'lines' ? [] : cut);
    selectAgain(view, {
      anchor: { line: from, column: anchor.column },
      head: { line: to, column: head.column },
      vim,
    });
    return true;
  }

  /**
   * Opens the lines of `across` that are among collapsed ones it has only some of, or that one of the
   * ends `cut` is within a line of: to select those would take the others with them, and the whole of
   * that line.
   */
  #openPicked(across: readonly Span[], cut: readonly SelectedEnd[]): void {
    const files = new Set<number>();
    for (const { file: id, side, from, to } of across) {
      const file = this.#fileOf(id);
      const diff = this.#diffs[file];
      const gaps = this.#gaps[file]!;
      if (!diff || this.#noteOf(file)) continue;
      const lines = shownRuns(diff, this.#keep[file], this.#open[file], gaps)
        .filter((run) => !inGap(run, gaps))
        .flatMap(({ old, [side]: { first, last } }) => {
          const cuts = cut.some(
            ({ file: of, side: on, line }) =>
              of === id && on === side && first <= line && line <= last,
          );
          const some = first <= to && last >= from && (first < from || last > to || cuts);
          if (!some) return [];
          const at = old.first - first;
          return [{ first: at + Math.max(first, from), last: at + Math.min(last, to) }];
        });
      if (lines.length === 0) continue;
      this.#open[file] = opening(this.#open[file]!, lines);
      files.add(file);
    }
    if (files.size > 0) this.#keepTop(() => this.#refreshAll([...files]), true, true);
  }

  /**
   * Has the editors on screen do the measuring they have waiting, as the next frame would, so what
   * a reading finds on screen is what that frame shows. A cursor a key or `reveal` moves comes on
   * screen as its editor measures: until then the screen still shows where the reader was before,
   * and a reading would take that as where they are. Side by side, the spacer pass has the editors
   * measure in the task that moved the cursor; inline, nothing does before the next frame.
   */
  #measured(): void {
    for (const pane of this.#panes()) this.#viewOf(pane).lineBlockAtHeight(0);
  }

  /** The line or header drawn at height `y` on the page, on the side that follows the screen. */
  #spotAt(y: number): Spot | undefined {
    const pane: Pane = this.#pane === 'inline' ? 'inline' : 'new';
    const view = this.#viewOf(pane);
    const block = view.elementAtHeight(y - view.documentTop);
    if (!this.#steadyBlock(pane, view, block)) return undefined;
    return this.#spot(this.#placeAt(pane, view.state.doc.lineAt(block.from).number));
  }

  /** How far down the page `spot` is drawn, if it is. */
  #spotTop(spot: Spot): number | undefined {
    const found = this.#spotLine(spot);
    return found && drawnTop(found.view, found.pos);
  }

  /** How far down the page `spot` ends, if it's drawn. */
  #spotBottom(spot: Spot): number | undefined {
    const found = this.#spotLine(spot);
    return found && drawnBottom(found.view, found.pos);
  }

  /** The editor `spot` is in, and where its line starts in it. */
  #spotLine(spot: Spot): { view: EditorView; pos: number } | undefined {
    const found = this.#atOf(spot);
    if (!found) return undefined;
    const pane: Pane = this.#pane === 'inline' ? 'inline' : found.place.side;
    const view = this.#viewOf(pane);
    return { view, pos: view.state.doc.line(this.#docLine(pane, found.place)).from };
  }

  /** Whether a block keeps its place and size as its file's lines change: a line, or a header. */
  #steadyBlock(pane: Pane, view: EditorView, block: BlockInfo): boolean {
    if (block.type === BlockType.Text) return true;
    if (block.type !== BlockType.WidgetRange) return false;
    // A header replaces its own line, and nothing else.
    const line = view.state.doc.lineAt(block.from);
    return block.to === line.to && this.#placeAt(pane, line.number).line === 0;
  }

  emptyUnder(): number {
    const ends = this.#panes().map((pane) => this.#viewOf(pane).dom.getBoundingClientRect().bottom);
    return Math.max(0, this.dom.getBoundingClientRect().bottom - Math.max(...ends));
  }

  scrollTo(viewport: Viewport, empty = Infinity): boolean {
    if (!this.#hold(viewport, true)) return false;
    // The scroll goes by whole pixels: a pixel more than there was is no less than there was.
    const most = Math.ceil(empty) + 1;
    this.#jumped!.most = most;
    if (this.#roomHeight > most) this.#setRoom(most);
    // This is what's at the top now. A cursor a key or `reveal` just moved stays where it leaves
    // it: brought back on screen, it would take the line away again each frame the hold puts it
    // back.
    this.#aligner.unfollow();
    // It's there at once: what comes before the next frame finds it there, as a comment box opened
    // under a line, whose popover goes over the line or under it by where that is.
    if (this.#showing()) this.#putBack(viewport);
    this.#heldFrom = this.#scrollNow();
    return true;
  }

  keepStill(change: () => void): void {
    // As the text changes width, what was at the top goes back first, whoever writes.
    const writing = this.#rewrappedTop() ? undefined : this.#writing();
    const kept = writing ? this.#lineKept(writing) : this.viewport();
    if (writing?.element && writing.pane !== 'inline') {
      this.#aligner.anchorAt(writing.pane, writing.pos, writing.element);
    }
    change();
    // Now, not in the next frame: a press or a letter that comes first finds the page as it was.
    if (this.#hold(kept, false) && this.#showing()) this.#putBack(kept);
  }

  /**
   * Where the line `reading` is on goes, as `viewport()` says it of the line at the top: where it's
   * drawn, or, while the view still puts another line back, where it's drawn once that one is.
   */
  #lineKept({ pane, pos }: Reading): Viewport {
    const view = this.#viewOf(pane);
    const place = this.#placeAt(pane, view.state.doc.lineAt(pos).number);
    const held = this.#heldTop();
    const drawn = held && this.#spotTop(held.at);
    const top =
      held && drawn !== undefined ? drawn + held.offset : this.dom.getBoundingClientRect().top;
    return { at: this.#spot(place), offset: top - this.#lineTop(pane, view, place) };
  }

  /** Where line `place` of `pane`'s editor `view` is on the page, drawn or not. */
  #lineTop(pane: Pane, view: EditorView, place: At): number {
    const pos = view.state.doc.line(this.#docLine(pane, place)).from;
    return drawnTop(view, pos) ?? view.documentTop + ownTop(view.lineBlockAt(pos));
  }

  /** Whether `a` and `b` are the same line or header on screen, in the layout shown. */
  #samePlace(a: Spot, b: Spot): boolean {
    const first = this.#atOf(a)?.place;
    const second = this.#atOf(b)?.place;
    if (!first || !second) return false;
    const pane = (place: At): Pane => (this.#pane === 'inline' ? 'inline' : place.side);
    return (
      first.file === second.file &&
      pane(first) === pane(second) &&
      this.#docLine(pane(first), first) === this.#docLine(pane(second), second)
    );
  }

  /**
   * Where on the page the line the view holds, `at`, goes now: where it was put, or a jump's line
   * where `#jumpedAt` says, though a change since held it again.
   */
  #heldAt(at: Spot): number {
    const jumped = this.#jumped;
    return jumped && this.#samePlace(jumped.at, at) ? this.#jumpedAt(jumped) : this.#holdingAt;
  }

  /**
   * Whether the screen has scrolled since `held`, a line the view put back, settled, and taken the
   * line from where it was put: a scroll the view didn't make, and that no wheel, key or pointer
   * let go of, as a script's. What's at the top is then what that scroll put there. The view's own
   * scrolls keep the line where it is, and until the line settles, it's the top whatever moves.
   */
  #scrolledAway(held: Viewport): boolean {
    if (this.#holdEnds === Infinity || this.dom.scrollTop === this.#heldScroll) return false;
    const found = this.#atOf(held.at);
    if (!found) return true;
    const pane: Pane = this.#pane === 'inline' ? 'inline' : found.place.side;
    const moved = this.#lineTop(pane, this.#viewOf(pane), found.place) - this.#heldAt(held.at);
    return Math.abs(moved) >= 1;
  }

  /**
   * Where on the page a jump's line goes now: where it was, or lower, as far below the box's top as
   * the jump put it, as the box moves down. It stays there as the box moves back up.
   */
  #jumpedAt(jumped: { page: number; offset: number }): number {
    jumped.page = Math.max(jumped.page, this.dom.getBoundingClientRect().top - jumped.offset);
    return jumped.page;
  }

  /**
   * After the box moved: the line a jump put at the top goes no higher than where it was against
   * the box's top, as `#jumped` says, which a box moving down, as a banner comes, takes it to. Says
   * whether it scrolled.
   */
  #keepJumped(): boolean {
    const jumped = this.#jumped;
    const found = jumped && this.#atOf(jumped.at);
    if (!jumped || !found) return false;
    const pane: Pane = this.#pane === 'inline' ? 'inline' : found.place.side;
    const moved = this.#lineTop(pane, this.#viewOf(pane), found.place) - this.#jumpedAt(jumped);
    if (Math.abs(moved) < 0.5) return false;
    this.#makeRoom(moved);
    this.#scrollBy(moved);
    return true;
  }

  /**
   * Puts `viewport`'s line back at the top of the screen, and holds it there. A `jump`, or a hold
   * with `room`, puts it there however near the end it is, with room after the last file.
   */
  #hold(viewport: Viewport, jump: boolean, room = false): boolean {
    const found = this.#atOf(viewport.at);
    if (!found) return false;
    const { place } = found;
    const pane: Pane = this.#pane === 'inline' ? 'inline' : place.side;
    const view = this.#viewOf(pane);
    // Checked each frame, after the editors have measured and the sides are levelled, until it
    // holds still. Until then, what's at the top is this, whatever else changes.
    this.#holding = viewport;
    this.#holdingAt = this.dom.getBoundingClientRect().top - viewport.offset;
    // A change held through keeps a jump's line where the jump put it; another line ends it.
    if (jump) {
      const { at, offset } = viewport;
      this.#jumped = { at, page: this.#holdingAt, offset, most: Infinity };
    } else if (this.#jumped && !this.#samePlace(this.#jumped.at, viewport.at)) {
      this.#jumped = undefined;
    }
    const roomy = room || this.#jumped !== undefined;
    this.#holdEnds = Infinity;
    this.#heldFrom = this.#scrollNow();
    const run = ++this.#holds;
    let still = 0;
    let frames = 0;
    const check = (): void => {
      // A later call, or the reader, takes over.
      if (this.#holds !== run || this.#holding !== viewport) return;
      const moved = this.#lineTop(pane, view, place) - this.#heldAt(viewport.at);
      if (Math.abs(moved) >= 0.5) {
        if (roomy) this.#makeRoom(moved);
        this.#scrollBy(moved);
        still = 0;
      } else {
        still += 1;
      }
      this.#heldFrom = this.#scrollNow();
      frames += 1;
      // Put back, it stays for a while; one that can't be, as past the end, is let go.
      if (still >= 2) {
        this.#holdEnds = performance.now() + HOLD_AFTER;
        this.#heldScroll = this.dom.scrollTop;
        // Room a jump made that the scroll didn't need, below the screen, goes now.
        this.#trimRoom();
      } else if (frames > 30) {
        this.#holding = undefined;
        this.#jumped = undefined;
      } else requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
    return true;
  }

  jump(to: JumpTo, count: number, file?: string): void {
    if (count === 0) return;
    const pane = this.#activePane();
    const view = this.#viewOf(pane);
    const cursor = (): number => view.state.doc.lineAt(view.state.selection.main.head).number;
    const from = this.#jumpsFrom(pane, cursor(), file, count > 0);
    const line = this.#jump(pane, to, count > 0, from, Math.abs(count));
    if (line === undefined) return;
    this.#measured();
    const aimed = this.#aimed;
    // It waits at the header it came to before.
    if (aimed && line === cursor()) view.focus();
    else {
      const short = this.#short;
      // Read again: a file that opened on the way can have moved it.
      this.#moveTo(pane, line, cursor());
      this.#short = short;
      this.#aimed = aimed;
    }
    this.#bring(pane, line, landing(to));
  }

  /**
   * The document line of `pane` a jump `forward` or back from the header of the file the caller calls
   * `id` goes on from: `cursor`, the cursor's, in that file or with no `id`, and past that file, as
   * the presses before took it, while it's on screen.
   */
  #jumpsFrom(pane: Pane, cursor: number, id: string | undefined, forward: boolean): number {
    const file = id === undefined ? undefined : this.#index.get(id);
    const at = this.#fileAt(pane, cursor);
    if (file === undefined || file === at) return cursor;
    const past = at > file === forward;
    if (past && (this.#bringing || this.#cursorFile() !== undefined)) return cursor;
    const top = this.#fileDown(0) === file ? this.#atOf(this.#topSpot())?.place : undefined;
    return this.#docLine(pane, top ?? this.#headerOf(file));
  }

  otherSide(): void {
    const pane = this.#activePane();
    if (pane === 'inline') return;
    const view = this.#viewOf(pane);
    const from = view.state.doc.lineAt(view.state.selection.main.head).number;
    this.#moveTo(pane === 'old' ? 'new' : 'old', this.#otherSideLine(pane, from), from, pane);
  }

  fold(at: Target, how: Fold): void {
    const found = this.#atOf(at);
    if (!found) return;
    if (how === 'open' || how === 'all' || how === 'close') {
      this.#foldLines(found.place, how);
      return;
    }
    // What's at the top of the screen stays where it is, as does the header of a file there.
    this.#keepTop(() => this.#fold(found.place, how), true, true);
  }

  uncover(at: Place): void {
    const file = this.#fileOf(at.file);
    const diff = this.#diffs[file];
    const gaps = this.#gaps[file]!;
    if (!diff || this.#noteOf(file)) return;
    const runs = shownRuns(diff, this.#keep[file], this.#open[file], gaps);
    const run = runAt(runs, at.side, at.line);
    if (!run || inGap(run, gaps)) return;
    const line = run.old.first + at.line - run[at.side].first;
    this.#open[file] = opening(this.#open[file]!, [{ first: line, last: line }]);
    this.#refresh(file);
  }

  canFold(at: Target, how: 'open' | 'all' | 'close' | 'file'): boolean {
    const found = this.#atOf(at);
    if (found === undefined) return false;
    const { file } = found.place;
    const waits = this.#later.get(file)?.diff;
    const diff = waits ?? this.#diffs[file];
    const gaps = waits ? [] : this.#gaps[file]!;
    if (how !== 'file') return this.#foldsAt(found.place, how, diff, gaps).lines.length > 0;
    const note = this.#noteOf(file);
    // A file on its way opens whole once it's in.
    if (note !== undefined) return note === 'pending' || note === 'loading';
    const runs = shownRuns(diff!, this.#keep[file], this.#open[file], gaps);
    return runs.length > 0;
  }

  #fold(place: At, how: 'file' | 'toggle'): void {
    const { file } = place;
    switch (how) {
      case 'file': {
        // A file whose lines or diff are on their way opens whole once they come, as do its runs
        // of placeholders once their lines do.
        const note = this.#noteOf(file);
        if (note !== undefined && note !== 'pending' && note !== 'loading') return;
        this.#whole.add(file);
        if (note === undefined) this.#refresh(file);
        return;
      }
      case 'toggle':
        this.#toggleFile(file);
        return;
      default:
        throw new Error(`A fold Lo doesn’t know: ${JSON.stringify(how satisfies never)}`);
    }
  }

  lines(span: Span): readonly string[] {
    const lines = this.#lines[this.#fileOf(span.file)]![span.side];
    return lines.slice(Math.max(0, Math.min(span.from, span.to) - 1), Math.max(span.from, span.to));
  }

  loaded(spans: readonly Span[]): { lines: string[]; without: number } {
    const lines: string[] = [];
    let without = 0;
    for (const span of spans) {
      const file = this.#fileOf(span.file);
      const gaps = this.#gaps[file]!;
      const whole = this.#later.get(file)?.lines[span.side];
      const first = Math.max(1, Math.min(span.from, span.to));
      this.lines(span).forEach((shown, index) => {
        const line = first + index;
        const text = isGapLine(gaps, span.side, line) ? whole?.[line - 1] : shown;
        if (text === undefined) without++;
        else lines.push(text);
      });
    }
    return { lines, without };
  }

  /**
   * What `⌘C`, or a yank of Vim's, takes of what's selected in `pane`: the code alone, cut where the
   * selection starts and ends, and with collapsed lines at either end whole, as they show. A file's
   * header is no code, nor is a line that isn't loaded, so each goes whole, its line break too. Where
   * there's nothing but `headers`, or nothing selected, there's no `text`, and on `⌘C` the editor
   * copies the headers' paths, or the cursor's line.
   */
  #copied(pane: Pane, { doc, selection }: EditorState): Copied {
    const texts: string[] = [];
    const without = { lines: 0, files: 0 };
    let headers = false;
    /** Whether document line `line` shows as code, so what's selected of it can be cut. */
    const shows = (line: number): boolean =>
      this.#placeAt(pane, line).line > 0 && !this.#foldOver(pane, line);
    const visual = vimMode(this.#viewOf(pane)) === 'visual';
    for (const { from, to, empty } of selection.ranges) {
      const taken = linesTaken(doc, { from, to });
      // The cursor alone: its line, which the editor copies, unless that isn't loaded. So it is in
      // Vim's visual mode on a blank line, with nothing to select, but in a fold, which is whole.
      const alone = empty && !(visual && this.#foldOver(pane, taken.first));
      if (alone && !this.#leftOut(pane, taken.first)) continue;
      const first = doc.line(taken.first);
      const end = doc.line(taken.last);
      // Up to a header isn't onto it.
      const short = to === end.from && !empty && this.#placeAt(pane, end.number).line === 0;
      const last = short ? doc.line(end.number - 1) : end;
      // With its last line's break, where it goes on past that.
      const whole = to > last.to;
      const { anchor: top, head: bottom } = this.#wholeFolds(pane, {
        anchor: first.number,
        head: last.number,
      });
      const { lines, without: missing } = this.loaded(this.#spansIn(pane, top, bottom));
      without.lines += missing;
      without.files += this.#unloadedIn(pane, top, bottom);
      if (lines.length === 0) {
        headers ||= missing === 0;
        continue;
      }
      // The last line's end goes first: it can be the first line too.
      if (!whole && shows(last.number)) lines.push(lines.pop()!.slice(0, to - last.from));
      if (shows(first.number)) lines[0] = lines[0]!.slice(from - first.from);
      if (whole) lines.push('');
      texts.push(lines.join('\n'));
    }
    if (texts.length > 0) return { text: texts.join('\n'), without, headers: false };
    return { text: undefined, without, headers };
  }

  /** Says what `⌘C` in `pane` leaves out, where that's some. Returns whether it takes nothing. */
  #copies(pane: Pane, state: EditorState): boolean {
    const { text, without } = this.#copied(pane, state);
    const none = text === '' || (text === undefined && without.lines > 0);
    if ((none || text !== undefined) && without.lines + without.files > 0) {
      this.#on.copied?.(without, none);
    }
    return none;
  }

  focus(): void {
    this.#focusPane();
  }

  /**
   * Where the reader is, for a search to go on from: at the cursor, or the start of what's selected,
   * or, once they've scrolled away from its line, at the top of the screen.
   */
  #readerAt(): DiffPlace {
    if (this.#showing() && !this.#bringing) {
      // One a key just moved comes on screen as its editor measures.
      if (this.#cursorFile() === undefined) this.#measured();
      if (this.#cursorFile() === undefined) {
        const spot = this.#topSpot();
        if (spot.kind === 'header')
          return { ...this.#headerOf(this.#fileOf(spot.file)), column: -1 };
        const { file, side, line } = spot.at;
        return { file: this.#fileOf(file), side, line, column: -1 };
      }
    }
    return this.#cursorPlace();
  }

  /** The cursor, or the start of what's selected, in the pane the keys go to. */
  #cursorPlace(): DiffPlace {
    const pane = this.#activePane();
    const { doc, selection } = this.#viewOf(pane).state;
    const { from } = selection.main;
    const line = doc.lineAt(from);
    return { ...this.#placeAt(pane, line.number), column: from - line.from };
  }

  /**
   * File `file` as a search has it, the same object until its lines, its diff or what it has
   * collapsed change, however often it's drawn again: nothing for one whose lines or diff aren't
   * here.
   */
  #searchedAt(file: number): FileShown | undefined {
    const diff = this.#diffs[file];
    const note = this.#noteOf(file);
    const closed = note === 'closed';
    if (!diff || (note !== undefined && !closed)) return undefined;
    const lines = this.#lines[file]!;
    const runs = (this.#folds[file] ??= shownRuns(
      diff,
      this.#keep[file],
      this.#open[file],
      this.#gaps[file],
    ));
    const was = this.#searched[file];
    if (was?.lines === lines && was.diff === diff && was.closed === closed) {
      if (was.runs === runs || sameRuns(was.runs, runs)) return was;
    }
    const shown = { lines, diff, runs, closed };
    this.#searched[file] = shown;
    return shown;
  }

  /** What the diff has that a search can't look in, by what keeps each file's lines from it. */
  #unsearched(): Missed {
    const counts = { reading: 0, leftOut: 0, large: 0, failed: 0, unchanged: 0 };
    for (const file of this.#files.keys()) {
      // One on its way is still to come closed, too.
      const note = this.#coming.has(file) ? 'loading' : this.#noteOf(file);
      switch (note) {
        case 'pending':
        case 'loading':
        case 'showing':
          counts.reading++;
          break;
        case 'too-large':
          counts.large++;
          break;
        case 'failed':
          counts.failed++;
          break;
        case 'closed':
        case undefined:
          if (this.#gaps[file]!.length > 0) counts.unchanged++;
          break;
        case 'binary':
        case 'empty':
          break;
        default:
          note satisfies never;
      }
    }
    // Those it knows of already say that more is to come.
    if (this.#partial && counts.reading === 0) counts.leftOut = 1;
    return (['reading', 'leftOut', 'large', 'failed', 'unchanged'] as const).flatMap((what) =>
      counts[what] === 0 ? [] : [{ what, count: counts[what] }],
    );
  }

  /** Highlights the matches of `sought` in every editor, the one at `at` as where the reader is. */
  #drawMatches(sought: Sought | undefined, at: DiffPlace | undefined): void {
    for (const pane of ['old', 'new', 'inline'] as const) {
      if (pane === 'inline' && !this.#inline) continue;
      const view = this.#viewOf(pane);
      const on =
        at !== undefined && this.#panes().includes(pane) && (pane === 'inline' || pane === at.side);
      const pos = on ? view.state.doc.line(this.#docLine(pane, at)).from + at.column : undefined;
      highlightMatches(view, sought, pos);
    }
  }

  /** The view draws something else: a search under way finds its matches again, once it's done. */
  #findAgain(): void {
    if (this.#findingAgain) return;
    this.#findingAgain = true;
    queueMicrotask(() => {
      this.#findingAgain = false;
      if (!this.#gone.signal.aborted) this.finder.changed();
    });
  }

  /**
   * Whether focus is in the view, or in the popover beside its lines, or on its way back to a
   * comment box or the peek, moved from one editor to another.
   */
  #hasFocus(): boolean {
    return (
      this.dom.contains(this.dom.ownerDocument.activeElement) ||
      this.#beside.hasFocus() ||
      this.#peek?.block.hasFocus === true ||
      [...this.#boxes.values()].some(({ box }) => box.hasFocus)
    );
  }

  /** Focuses the editor where `reveal` last put the cursor, or the one that had focus last. */
  #focusPane(): EditorView {
    const pane = this.#panes().includes(this.#lastPane) ? this.#lastPane : this.#activePane();
    const view = this.#viewOf(pane);
    view.focus();
    // Said now: CodeMirror hears of focus a little later.
    this.#tell(pane);
    return view;
  }

  destroy(): void {
    // A drag of the edge between the sides under way is over, and puts nothing back.
    const drag = this.#seamDrag;
    this.#seamDrag = undefined;
    drag?.();
    this.#unpress?.();
    // A hold's check still to come finds it over.
    this.#holding = undefined;
    cancelAnimationFrame(this.#seenFrame);
    clearTimeout(this.#windowWait);
    this.#edgeWait?.();
    this.#boxWatch.disconnect();
    this.#gone.abort();
    for (const type of INPUT) {
      this.dom.removeEventListener(type, this.#letGo, { capture: true });
    }
    clearTimeout(this.#settling);
    document.fonts.removeEventListener('loadingdone', this.#measure);
    for (const stop of this.#stops) stop();
    this.#aligner.destroy();
    for (const { box } of [...this.#boxes.values(), ...this.#rooms.values()]) box.destroy();
    // A room about to go finds nothing to take down.
    this.#rooms.clear();
    this.#peek?.block.destroy();
    cancelAnimationFrame(this.#takeFrame);
    this.#plus.destroy();
    // A drag under way stops with nothing to show it.
    const pick = this.#pick;
    this.#pick = undefined;
    pick?.stop?.();
    this.#beside.destroy();
    this.#hosts.destroy();
    for (const card of this.#cards.values()) card.destroy();
    this.#cards.clear();
    for (const problem of this.#problems.values()) problem.content.destroy();
    this.#problems.clear();
    for (const sizes of [this.#sizes.old, this.#sizes.new, this.#inline?.sizes]) sizes?.destroy();
    this.#pin.destroy();
    for (const view of this.#editors()) view.destroy();
    this.dom.remove();
  }

  // Keys -------------------------------------------------------------------------------------

  keyState(): ReturnType<KeySource['keyState']> {
    const pane = this.#activePane();
    const view = this.#viewOf(pane);
    const target = this.#targetOf(pane);
    if (this.#mode === 'between' && target.kind === 'line' && target.thread !== undefined) {
      target.card = true;
    }
    return {
      mode: vimMode(view),
      pending: vimPending(view),
      count: vimCount(view),
      target,
      away: this.#away(target),
      plain: !vimOn(),
      selects: plainSelects(view),
    };
  }

  atCursor(): DOMRect | undefined {
    return cursorBox(this.#viewOf(this.#activePane()));
  }

  passKeys(keys: readonly string[]): void {
    passToVim(this.#viewOf(this.#activePane()), keys);
  }

  clearPending(): void {
    for (const view of this.#editors()) clearVim(view);
  }

  setVimKeys(keys: readonly VimKey[]): void {
    setVimKeys(keys);
  }

  /**
   * What a key acts on in `pane`: the cursor's line, or the lines `v` selected (with Vim keys off,
   * the lines a selection over more than one covers), and a thread; or the header the cursor is
   * on. The lines a key takes as they show are `across` where they're more than one run of one
   * file's lines on one side: those selected, the other side's between them too, inline; and with
   * a count, as `4yy` takes, that many from the cursor's. Collapsed lines at either end of those
   * selected are selected whole, as they show.
   * Selected across files or sides, they're the cursor's line, for what acts on one.
   */
  #targetOf(pane: Pane): LineTarget | HeaderTarget {
    const view = this.#viewOf(pane);
    const { doc, selection } = view.state;
    const { head } = selection.main;
    const lines = selectedLines(view);
    const headLine = doc.line(lines.head);
    const at = this.#asSeen(this.#placeAt(pane, headLine.number));
    const column = Math.max(0, Math.min(head - headLine.from, headLine.length));
    const target = this.#lineTarget(at, column);
    if (vimMode(view) !== 'visual') {
      const count = vimCount(view);
      if (count === undefined || count < 2 || target.kind !== 'line') return target;
      const last = Math.min(doc.lines, headLine.number + count - 1);
      return { ...target, ...this.#takes(pane, headLine.number, last) };
    }
    const { anchor: anchorLine, head: end } = this.#wholeFolds(pane, lines);
    const last = this.#placeAt(pane, end);
    const other = this.#placeAt(pane, anchorLine);
    const taken = this.#takes(pane, anchorLine, end);
    const { across, ...missing } = taken;
    const [top] = across;
    const bottom = across.at(-1);
    // Only headers: the cursor's, as with nothing selected.
    if (!top || !bottom) return target;
    if (other.file === last.file && other.side === last.side) {
      const from = Math.max(1, Math.min(last.line, other.line));
      const to = Math.max(1, last.line, other.line);
      const span: Span = { file: this.#ids[last.file]!, side: last.side, from, to };
      return isOnly(across, span)
        ? { kind: 'line', at: span, ...missing }
        : { kind: 'line', at: span, ...taken };
    }
    // From a line to a header: the lines of one file on one side after all.
    if (across.length === 1) return { kind: 'line', at: top, ...missing };
    if (target.kind === 'line') return { ...target, ...taken };
    // The cursor on a header: the line it's beside.
    const down = end >= anchorLine;
    const beside = down ? bottom : top;
    const line = down ? beside.to : beside.from;
    return { kind: 'line', at: { file: beside.file, side: beside.side, line }, ...taken };
  }

  /** What a key takes of document lines `from` to `to` of `pane`, either way round. */
  #takes(pane: Pane, from: number, to: number): { across: Span[]; unloaded?: number } {
    const across = this.#spansIn(pane, from, to);
    const unloaded = this.#unloadedIn(pane, from, to);
    return unloaded > 0 ? { across, unloaded } : { across };
  }

  /** `lines` selected in `pane`, with collapsed lines at either end of them taken whole. */
  #wholeFolds(
    pane: Pane,
    { anchor, head }: { anchor: number; head: number },
  ): { anchor: number; head: number } {
    const top = this.#foldEnd(pane, Math.min(anchor, head), 'first');
    const bottom = this.#foldEnd(pane, Math.max(anchor, head), 'last');
    return head >= anchor ? { anchor: top, head: bottom } : { anchor: bottom, head: top };
  }

  /** The `end` of the collapsed lines document line `line` of `pane` is among, or the line itself. */
  #foldEnd(pane: Pane, line: number, end: 'first' | 'last'): number {
    const { file, side } = this.#placeAt(pane, line);
    const run = this.#foldOver(pane, line);
    return run ? this.#docLine(pane, { file, side, line: run[side][end] }) : line;
  }

  /** The collapsed lines document line `line` of `pane` is among, if it is. */
  #foldOver(pane: Pane, line: number): Run | undefined {
    const { file, side, line: at } = this.#placeAt(pane, line);
    const diff = this.#diffs[file];
    if (at === 0 || !diff || this.#noteOf(file)) return undefined;
    const runs = shownRuns(diff, this.#keep[file], this.#open[file], this.#gaps[file]);
    return runAt(runs, side, at);
  }

  /** Whether document line `line` of `pane` stands for one GitHub's diff leaves out. */
  #leftOut(pane: Pane, line: number): boolean {
    const { file, side, line: at } = this.#placeAt(pane, line);
    return isGapLine(this.#gaps[file]!, side, at);
  }

  /**
   * How many files with none of their lines in `pane`, because they aren't loaded, have their header
   * among its document lines `from` to `to`, either way round.
   */
  #unloadedIn(pane: Pane, from: number, to: number): number {
    const first = this.#placeAt(pane, Math.min(from, to));
    const last = this.#fileAt(pane, Math.max(from, to));
    let files = 0;
    for (let file = first.line === 0 ? first.file : first.file + 1; file <= last; file++) {
      const { skipped } = this.#files[file]!;
      if (skipped === 'binary' || skipped === 'empty') continue;
      if (pane === 'inline' ? !this.#inline!.layout.lines[file] : !this.#loaded.has(file)) files++;
    }
    return files;
  }

  /**
   * The file lines document lines `from` to `to` of `pane` show, either way round, in the order
   * they show: a run of lines of one file on one side each, past headers.
   */
  #spansIn(pane: Pane, from: number, to: number): Span[] {
    const spans: Span[] = [];
    for (let line = Math.min(from, to); line <= Math.max(from, to); line++) {
      const at = this.#placeAt(pane, line);
      if (at.line === 0) continue;
      const file = this.#ids[at.file]!;
      const last = spans.at(-1);
      if (last?.file === file && last.side === at.side && last.to === at.line - 1) {
        last.to = at.line;
      } else {
        spans.push({ file, side: at.side, from: at.line, to: at.line });
      }
    }
    return spans;
  }

  /**
   * Where the reader sees the cursor that's at `at`: on the header, in a file that shows none of its
   * lines.
   */
  #asSeen(at: At): At {
    return this.#noteOf(at.file) === undefined ? at : { ...at, line: 0 };
  }

  /** What a key or a click at `at` acts on: the line and its thread, or the header. */
  #lineTarget(at: At, column?: number): LineTarget | HeaderTarget {
    const thread = this.#threadAt(at);
    if (at.line === 0) {
      const header: HeaderTarget = { kind: 'header', file: this.#ids[at.file]!, side: at.side };
      if (thread !== undefined) header.thread = thread;
      const { own, within } = this.#beside.headerDrafts(at.file);
      if (own.length + within.length > 0) header.draft = true;
      return header;
    }
    const line: LineTarget = { kind: 'line', at: this.#outward(at, column) };
    if (thread !== undefined) line.thread = thread;
    // A draft's mark on it: what `⏎` there, and a click on the mark, open.
    if (this.#beside.opensDraft(at, thread)) line.draft = true;
    // An overview note over it, which `⏎` opens where neither takes it.
    else if (thread === undefined && this.#noteKeys(this.#outward(at)).length > 0) line.note = true;
    return line;
  }

  /**
   * The thread a key at `at` acts on: the one `]t` landed on there, under the line or beside it,
   * else the only one under the line.
   */
  #threadAt(at: At): string | undefined {
    const landed = this.#landed;
    // A file's threads are under its header, whichever side the cursor is on. The one landed on
    // counts while it's drawn where it was: one taken away since is no key's.
    if (
      landed &&
      landed.file === at.file &&
      landed.line === at.line &&
      (at.line === 0 || landed.side === at.side) &&
      this.#drawnKey(at.file, landed.thread) === landed.drawn
    ) {
      return landed.thread;
    }
    if (this.#mode === 'beside') return this.#beside.threadAt(at);
    const threads = this.#threads[at.file]?.get(at.line === 0 ? 'new:0' : `${at.side}:${at.line}`);
    return threads?.length === 1 ? threads[0]!.id : undefined;
  }

  /** The key of the line or header thread `id` is drawn under in file `file`, while it's drawn. */
  #drawnKey(file: number, id: string): string | undefined {
    for (const [key, threads] of this.#threads[file] ?? []) {
      if (threads.some((thread) => thread.id === id)) return key;
    }
    return undefined;
  }

  // Comments ---------------------------------------------------------------------------------

  compose(
    at: Place | Span | { thread: string } | OnFile,
    draft: string,
    on: ComposerEvents,
    frame?: BoxFrame,
    options: ComposeOptions = {},
  ): Composer {
    const asked = this.#boxPlace(at);
    const { kept } = options;
    // A box on the file goes under its header, which every file draws; one on a line, only under a
    // line drawn. One opened as it was before the view was drawn anew goes under its file's header
    // where the file is drawn without its lines, as one closed is, not while they're still coming.
    const note = asked.line > 0 ? this.#noteOf(asked.file) : undefined;
    const header = kept !== undefined && note !== undefined && !COMING.has(note);
    const place: At = header ? { file: asked.file, side: 'new', line: 0 } : asked;
    if (!header && (place.line === 0 ? 'line' in at : place.line < 1 || note !== undefined)) {
      throw new Error('A comment box goes under a line of a file that is shown.');
    }
    // A box the caller named is one of its own: a reply's beside a comment on the same line.
    const key = options.name === undefined ? placeKey(place) : `${placeKey(place)}|${options.name}`;
    const thread = 'thread' in at && !header ? at.thread : this.#threadAt(place);
    let target: LineTarget | HeaderTarget;
    if (place.line === 0) {
      target = { kind: 'header', file: this.#ids[place.file]!, side: place.side };
    } else {
      const where = 'line' in at || 'from' in at ? at : this.#outward(place);
      target =
        thread === undefined ? { kind: 'line', at: where } : { kind: 'line', at: where, thread };
    }
    // A key in the box names it too, for the caller's commands on the box.
    if (options.name !== undefined) target.box = options.name;
    if (this.#mode === 'beside') {
      const from =
        'from' in at && !header && Math.min(at.from, at.to) !== place.line
          ? { side: at.side, line: Math.min(at.from, at.to) }
          : undefined;
      const written = 'thread' in at && !header ? at.thread : undefined;
      return this.#beside.compose({ key, place, from, target, written }, draft, on, frame, options);
    }
    const open = this.#boxes.get(key);
    if (open) {
      if (options.focus !== false) open.box.focus();
      return open.box.composer;
    }
    // A box opened where one's room is kept: the room, and what waited under its line, go first.
    if (this.#rooms.has(key)) this.#letRoomsGo((room) => room === this.#rooms.get(key)?.room.dom);
    const box = new CommentBox({
      target,
      thread: 'thread' in at && !header ? at.thread : undefined,
      edits: 'thread' in at && !header ? options.edits : undefined,
      draft,
      on,
      frame,
      nonce: this.#nonce,
      hint: options.hint,
      kept,
      escape: (closed) => {
        const keep = closed.text.trim() !== '';
        this.#closeBox(closed, false);
        on.close(keep);
      },
      // Its text taken, to be sent, the box stays, and focus goes back to its line.
      leave: (left) => {
        if (left.hasFocus) this.#focusLine(this.#openBoxOf(left)?.place ?? place);
      },
      close: (closed, landed) => this.#closeBox(closed, landed ? 'landed' : 'sent'),
      dismiss: (closed) => this.#closeBox(closed, false),
      resized: (grown) => this.#boxResized(grown, this.#openBoxOf(grown)?.place ?? place),
      // Where the box put itself is where things belong: nothing holds the line it left.
      shown: () => {
        this.#holding = undefined;
        this.#jumped = undefined;
        this.#aligner.anchorHere();
      },
      move: (moved, to) => this.#moveBox(moved, to),
      lines: (to) => on.lines?.(to),
    });
    if (box.thread === undefined) keepClearOfLines(box.dom, this.dom);
    const first = 'from' in at ? Math.min(at.from, at.to) : place.line;
    const from = first < place.line ? { side: place.side, line: first } : undefined;
    this.#boxes.set(key, { box, place, from });
    const focus = options.focus !== false;
    const opened = () => {
      if (place.line > 0) this.#boxLines[place.file]![place.side].add(place.line);
      this.#keepAt(place.file);
      this.#refresh(place.file);
    };
    // A box the reader opened keeps its line where it is; one opened for them, as a draft restored
    // or a box opened as it was as the view was drawn anew, is a change no input asked for, and
    // keeps what's on screen where it is. One opened as it was takes focus as it had it.
    if (focus && !kept) this.#keepLine(place, opened);
    else this.#keepUnasked(opened);
    if (focus && kept) box.focusShown();
    else if (focus) box.focus();
    return box.composer;
  }

  /** Box `box` as it's open in the flow, between lines, where it is. */
  #openBoxOf(box: CommentBox): OpenBox | undefined {
    for (const open of this.#boxes.values()) if (open.box === box) return open;
    return undefined;
  }

  /**
   * Moves a new comment's box, `box`, to lines `at` of its file, as `Composer.move` says: beside
   * lines in the popover, placed again under the new last line; between lines its block, with the
   * room the other side keeps for it, from under its last line to under the new one, in one change
   * of both sides, the box's element moved into the new block. Side by side, a last line on the
   * other side takes it to the other column. The line at the top of the screen stays where it is,
   * and then the pane scrolls the least that shows the box whole. Says whether it moved.
   */
  #moveBox(box: CommentBox, at: Place | Span): boolean {
    if (box.thread !== undefined) return false;
    let place: At;
    try {
      place = this.#boxPlace(at);
    } catch {
      return false;
    }
    if (!this.#drawable(place)) return false;
    const first = 'from' in at ? Math.min(at.from, at.to) : place.line;
    const from = first < place.line ? { side: place.side, line: first } : undefined;
    const { target: was } = box;
    const name = was.kind === 'line' || was.kind === 'header' ? was.box : undefined;
    const key = name === undefined ? placeKey(place) : `${placeKey(place)}|${name}`;
    const where: Place | Span =
      from === undefined
        ? this.#outward(place)
        : { file: this.#ids[place.file]!, side: place.side, from: first, to: place.line };
    const thread = this.#threadAt(place);
    const target: LineTarget =
      thread === undefined ? { kind: 'line', at: where } : { kind: 'line', at: where, thread };
    if (name !== undefined) target.box = name;
    if (this.#mode === 'beside') {
      const open = this.#beside.boxPlace;
      if (!open || open.file !== place.file || open.line === 0) return false;
      return this.#beside.moveBox(box, { key, place, from, target, written: undefined });
    }
    const found = [...this.#boxes].find(([, open]) => open.box === box);
    if (!found) return false;
    const [old, open] = found;
    if (open.place.line === 0 || open.place.file !== place.file) return false;
    if (old !== key && this.#boxes.has(key)) return false;
    const focused = box.hasFocus;
    box.retarget(target);
    this.#keepUnasked(() => {
      this.#boxes.delete(old);
      this.#boxes.set(key, { box, place, from });
      if (this.#pickedKey === old) this.#pickedKey = key;
      this.#boxLines[place.file]![place.side].add(place.line);
      this.#keepAt(place.file);
      this.#refresh(place.file);
    });
    // Focus in it stays in it, which the block it left, or the column, took out of the page.
    if (focused) box.focusShown();
    box.reveal();
    return true;
  }

  /**
   * A box changed size. Typed in, or acted on otherwise, with focus in it, its line stays where it
   * is. Changed with no input of the reader's, as when its text is put in for them, it's a change
   * no input asked for, and what's on screen stays where it is.
   */
  #boxResized(box: CommentBox, place: At): void {
    if (box.hasFocus) this.#keepLine(place, () => {});
    else this.#keepUnasked(() => {});
  }

  /**
   * Makes a change to a comment box that no input asked for, as one opening for a draft restored:
   * the line at the top of the screen stays where it is, and so does everything on screen above
   * the box.
   */
  #keepUnasked(change: () => void): void {
    this.#keepTop(change);
    if (this.#pane === 'split') this.#aligner.schedule();
  }

  /**
   * Where a box for `at` goes: under a line, a span's last line, a thread's line or header, or a
   * file's header, as its threads go.
   */
  #boxPlace(at: Place | Span | { thread: string } | OnFile): At {
    if ('thread' in at) {
      const place = this.#threadPlace(at.thread);
      if (!place) throw new Error(`There’s no thread ${at.thread} in the view.`);
      return place;
    }
    const file = this.#fileOf(at.file);
    if ('from' in at) return { file, side: at.side, line: Math.max(at.from, at.to) };
    return { file, ...placeOf(at) };
  }

  /** The line thread `id` is under, or line 0 for its file's header, if the view has it. */
  #threadPlace(id: string): At | undefined {
    for (const [file, byPlace] of this.#threads.entries()) {
      for (const threads of byPlace.values()) {
        const thread = threads.find((each) => each.id === id);
        if (thread) return { file, ...placeOf(thread.at) };
      }
    }
    return undefined;
  }

  /**
   * Closes `box`. One the caller closed, as its comment is sent, leaves its line the reader's until
   * what was sent comes there; one closed with `Esc Esc`, or dismissed, sent nothing, and leaves no
   * claim. The caller closes it with no input of the reader's since: what's on screen stays where it
   * is, and focus too, unless it was in the box. Closed by the reader, its
   * line stays where it is. Focus in the box goes to its line, as does focus nowhere after the
   * reader closed it, as from its menu.
   *
   * One sent and closed on screen stays drawn as it is, as the room it took (`#rooms`), until the
   * thread that draws its comment takes its place. `landed`, that thread is drawn or about to be:
   * the box goes with it if it's measured within two frames, and by itself then.
   */
  #closeBox(box: CommentBox, how: false | 'sent' | 'landed'): void {
    const found = [...this.#boxes].find(([, open]) => open.box === box);
    if (!found) return;
    const [key, { place }] = found;
    const sent = how !== false;
    this.#boxes.delete(key);
    if (sent) this.#boxClosed.add(waitKey(place.file, `${place.side}:${place.line}`));
    const document = box.dom.ownerDocument;
    const active = document.activeElement;
    const inBox = box.hasFocus;
    const nowhere = active === null || active === document.body;
    const kept = sent && !this.#hearing && this.#onScreen(box.dom);
    if (kept) {
      const { height } = box.dom.getBoundingClientRect();
      this.#boxClosed.delete(waitKey(place.file, `${place.side}:${place.line}`));
      const room: KeptRoom = { place, room: box, height, box };
      this.#rooms.set(key, room);
      this.#refresh(place.file);
      if (how === 'landed') {
        const go = (): void => {
          if (this.#rooms.get(key) !== room) return;
          this.#keepUnasked(() => this.#dropRooms(new Set([key])));
        };
        requestAnimationFrame(() => requestAnimationFrame(go));
      }
    } else if (sent) this.#keepUnasked(() => this.#refresh(place.file));
    else this.#keepLine(place, () => this.#refresh(place.file));
    // The key that closed the box didn't move the cursor: its line isn't brought on screen.
    if (inBox || (!sent && nowhere)) this.#focusLine(place);
    if (!kept) box.destroy();
    // Its lines were picked.
    if (this.#pickedKey === key) this.#pickedKey = undefined;
    this.#relight();
  }

  /** Brings the box `field` is in back on screen, drawn, as the reader types in it out of sight. */
  readonly #showBox = (field: HTMLElement): void => {
    const open = [...this.#boxes.values()].find(({ box }) => box.dom.contains(field));
    if (!open) return;
    const pane: Pane = this.#pane === 'inline' ? 'inline' : open.place.side;
    this.#holding = undefined;
    this.#jumped = undefined;
    this.#bring(pane, this.#docLine(pane, open.place), { anew: true });
    this.#measured();
    open.box.reveal();
  };

  /** Gives focus to the line a box is under, the cursor on it, bringing nothing on screen. */
  #focusLine(place: At): void {
    const pane: Pane = this.#pane === 'inline' ? 'inline' : place.side;
    const view = this.#viewOf(pane);
    const line = this.#docLine(pane, place);
    this.#aligner.unfollow();
    view.dispatch({ selection: { anchor: view.state.doc.line(line).from } });
    view.focus();
  }

  // Peeks and words ---------------------------------------------------------------------------

  peek(at: Place, peek: PeekView | undefined, frame?: PeekFrame): boolean {
    const file = this.#index.get(at.file);
    const place: At | undefined =
      file === undefined ? undefined : { file, side: at.side, line: at.line };
    const open = this.#peek;
    const here =
      open !== undefined &&
      place !== undefined &&
      open.place.file === place.file &&
      open.place.side === place.side &&
      open.place.line === place.line;
    if (!peek) {
      if (!here) return false;
      this.#closePeek();
      return true;
    }
    // A line among collapsed lines isn't drawn, as the cursor never is there: the reader opens
    // the run first.
    if (!place || !this.#drawable(place) || this.#collapsedAt(place)) return false;
    if (here) {
      const { block } = open;
      this.#keepPeek(place, () => block.update(peek));
      return true;
    }
    // Focus in the view's code, or in the peek this one takes the place of, goes into it.
    const focused = this.#editors().some((view) => view.hasFocus) || open?.block.hasFocus === true;
    const block = new PeekBlock(at, peek, frame);
    const opened = { place, block };
    const shown = this.#keepPeek(place, () => {
      if (open) {
        open.block.destroy();
        if (open.place.file !== place.file) this.#refresh(open.place.file);
      }
      this.#peek = opened;
      this.#peeked = nextInHand();
      this.#peekLines[place.file]![place.side].add(place.line);
      this.#keepAt(place.file);
      this.#refresh(place.file);
    });
    if (focused) block.focus();
    if (shown) this.#showPeek(opened);
    return true;
  }

  /**
   * Makes a change to the peek under `place`, which the reader asked for: while some of the line is
   * on screen, it stays where it is, and so does all above it; off screen, above it or below,
   * what's at the top of the screen does, so a peek opening or closing out of sight moves nothing.
   * Says whether the line was on screen.
   */
  #keepPeek(place: At, change: () => void): boolean {
    const shown = this.#lineOnScreen(place);
    if (shown) this.#keepLine(place, change);
    else this.#keepTop(change);
    return shown;
  }

  /**
   * Brings `opened`, under a line on screen, on screen whole, once what it moved is lined up: the
   * least scroll that ends it at the screen's foot, its line going no higher than under the header
   * pinned over the top, where a peek taller than the room under it puts it. It's a jump the reader
   * asked for, as `reveal`'s: the editor scrolls to the line, the cursor on it where the peek has
   * it. A peek on screen whole moves nothing.
   */
  #showPeek(opened: { place: At; block: PeekBlock }): void {
    // After the pass that keeps the line where it is, which the change scheduled first.
    queueMicrotask(() => {
      if (this.#peek !== opened) return;
      const { place, block } = opened;
      const pane: Pane = this.#pane === 'inline' ? 'inline' : place.side;
      const view = this.#viewOf(pane);
      view.lineBlockAtHeight(0);
      const line = view.state.doc.line(this.#docLine(pane, place));
      // The line's box, which goes where the peek wants it, and its text, which the editor scrolls
      // to, a little under the box's top.
      const top = drawnTop(view, line.from);
      const text = view.coordsAtPos(line.from, 1);
      const span = this.#spanOf(block.dom);
      if (top === undefined || !text || !span) return;
      const screen = this.dom.getBoundingClientRect().top;
      const shown = peekShownAt(top - screen, span.bottom - top, this.dom.clientHeight);
      if (shown === undefined) return;
      // The editor scrolls the line clear of the header pinned over the top, so it goes no higher
      // than under it.
      const to = Math.max(shown, HEADER_HEIGHT);
      this.#holding = undefined;
      this.#jumped = undefined;
      this.#lastPane = pane;
      this.#lastSide = place.side;
      this.#aligner.follow(pane === 'inline' ? undefined : pane);
      view.dispatch({
        selection: { anchor: line.from + Math.min(block.at.column ?? 0, line.length) },
        effects: EditorView.scrollIntoView(line.from, {
          y: 'start',
          yMargin: to - HEADER_HEIGHT + text.top - top,
        }),
      });
    });
  }

  /** Whether some of line `place` is drawn on screen, as one partly above its top. */
  #lineOnScreen(place: At): boolean {
    const pane: Pane = this.#pane === 'inline' ? 'inline' : place.side;
    const view = this.#viewOf(pane);
    // Where it's drawn once what's waiting is measured, as a scroll the editor has yet to make.
    view.lineBlockAtHeight(0);
    const pos = view.state.doc.line(this.#docLine(pane, place)).from;
    return partlyOnScreen(view, pos, this.dom.getBoundingClientRect());
  }

  /** Whether line `place` is among the collapsed lines its file shows now. */
  #collapsedAt(place: At): boolean {
    const diff = this.#diffs[place.file];
    if (!diff) return false;
    const { file } = place;
    const runs = shownRuns(diff, this.#keep[file], this.#open[file], this.#gaps[file]);
    return runAt(runs, place.side, place.line) !== undefined;
  }

  /**
   * Closes the peek, its line staying where it is while it's on screen, and puts focus back on its
   * line if it was in it: the cursor where it was as the peek opened.
   */
  #closePeek(): void {
    const open = this.#peek;
    if (!open) return;
    const { place, block } = open;
    const focused = block.hasFocus;
    this.#keepPeek(place, () => {
      this.#peek = undefined;
      block.destroy();
      this.#refresh(place.file);
    });
    if (!focused) return;
    const pane: Pane = this.#pane === 'inline' ? 'inline' : place.side;
    const view = this.#viewOf(pane);
    const line = view.state.doc.line(this.#docLine(pane, place));
    // It's on its line already, or near: what's on screen stays as it is.
    this.#aligner.unfollow();
    view.dispatch({
      selection: { anchor: line.from + Math.min(block.at.column ?? 0, line.length) },
    });
    view.focus();
  }

  anchor(at: Place): Anchor | undefined {
    const file = this.#index.get(at.file);
    if (file === undefined || !this.#showing()) return undefined;
    const place: At = { file, side: at.side, line: at.line };
    if (!this.#drawable(place)) return undefined;
    const pane: Pane = this.#pane === 'inline' ? 'inline' : at.side;
    const view = this.#viewOf(pane);
    const line = view.state.doc.line(this.#docLine(pane, place));
    const pos = line.from + Math.min(Math.max(0, at.column ?? 0), line.length);
    return wordAnchor(view, pos, this.dom.getBoundingClientRect());
  }

  otherEnd(at: Place): Place | undefined {
    const file = this.#index.get(at.file);
    if (file === undefined) return undefined;
    const side = at.side;
    const other: Side = side === 'old' ? 'new' : 'old';
    for (const move of this.#moves) {
      const [here, there] = side === 'old' ? [move.from, move.to] : [move.to, move.from];
      if (here.file !== file || at.line < here.first || at.line > here.last) continue;
      // Without the lines of both ends, nothing pairs them: the block's first line stands in.
      if (!this.#loaded.has(here.file) || !this.#loaded.has(there.file)) {
        return { file: this.#ids[there.file]!, side: other, line: there.first };
      }
      // Line for line, blank lines left out, as the move was found.
      const line = otherLine(
        { lines: this.#lines[here.file]![side], first: here.first, last: here.last },
        at.line,
        { lines: this.#lines[there.file]![other], first: there.first, last: there.last },
      );
      return { file: this.#ids[there.file]!, side: other, line };
    }
    return undefined;
  }

  /**
   * A press on the button of a moved label leaves focus where it is; a click says where the label
   * goes.
   */
  readonly #followMove = (event: MouseEvent): void => {
    const { target } = event;
    const button = target instanceof Element ? target.closest(`[${MOVED_ATTRIBUTE}]`) : null;
    if (!button || !this.dom.contains(button)) return;
    if (event.type === 'mousedown') {
      event.preventDefault();
      return;
    }
    const to = movedTo(button.getAttribute(MOVED_ATTRIBUTE));
    const id = to && this.#ids[to.file];
    if (to && id !== undefined) this.#on.moved?.({ file: id, side: to.side, line: to.line });
  };

  /**
   * The word under the pointer, if it's on one in a line of code: not in a header, or anything else
   * drawn between lines, such as a thread or a peek.
   */
  #wordAt(event: PointerEvent): Word | undefined {
    const { target } = event;
    const line = target instanceof Element ? target.closest('.cm-line') : null;
    const pane = this.#panes().find(
      (each) => line !== null && line.parentElement === this.#viewOf(each).contentDOM,
    );
    if (!pane) return undefined;
    const view = this.#viewOf(pane);
    const word = wordUnder(view, event.clientX, event.clientY);
    if (!word) return undefined;
    const text = view.state.doc.lineAt(word.from);
    const place = this.#placeAt(pane, text.number);
    if (place.line === 0) return undefined;
    return {
      key: `${pane}:${word.from}:${word.to}`,
      at: this.#outward(place, word.from - text.from),
    };
  }

  // Readings ---------------------------------------------------------------------------------

  /**
   * How level the rows on screen are now, as drawn: every row with something on both sides whose
   * start is on screen on either side, its first line or the header, collapsed block or note it
   * starts with, found by the key each carries.
   */
  #misalignment(): Misalignment {
    if (this.#pane !== 'split') return { rows: 0, worst: 0, blank: 0 };
    const screen = this.dom.getBoundingClientRect();
    const drawn = { old: drawnRows(this.views.old), new: drawnRows(this.views.new) };
    const onScreen = (top: number | undefined): boolean =>
      top !== undefined && top >= screen.top && top < screen.bottom;
    let rows = 0;
    let worst = 0;
    let blank = 0;
    let at: string | undefined;
    for (const key of new Set([...drawn.old.keys(), ...drawn.new.keys()])) {
      const old = drawn.old.get(key);
      const added = drawn.new.get(key);
      if (!onScreen(old) && !onScreen(added)) continue;
      rows++;
      if (old === undefined || added === undefined) {
        blank++;
        continue;
      }
      if (Math.abs(old - added) > worst) {
        worst = Math.abs(old - added);
        at = key;
      }
    }
    return at ? { rows, worst, blank, at } : { rows, worst, blank };
  }

  /**
   * How far what's on screen moved since the last call, against what the input asked: the wheel's
   * distance, and the scroll CodeMirror makes to bring a cursor into view, as it makes it. Follows,
   * on each side, what it draws on screen nearest the middle of the screen, a line or the header
   * or collapsed block a row starts with. A side's is undefined when it had nothing on screen, or
   * what it followed isn't drawn now.
   */
  #movement(): Movement {
    const asked = this.#asked;
    this.#asked = 0;
    const screen = this.dom.getBoundingClientRect();
    const middle = (screen.top + screen.bottom) / 2;
    const result: Movement = { asked };
    for (const side of ['old', 'new'] as const) {
      const followed = this.#followed[side];
      if (followed) {
        const element = this.views[side].contentDOM.querySelector(followed.selector);
        if (element) result[side] = followed.top - element.getBoundingClientRect().top;
      }
      // Follow, next, what's on screen nearest its middle.
      let nearest: { selector: string; top: number } | undefined;
      for (const element of this.views[side].contentDOM.querySelectorAll<HTMLElement>(
        '[data-line], [data-row]',
      )) {
        const top = element.getBoundingClientRect().top;
        if (top < screen.top || top >= screen.bottom) continue;
        if (nearest && Math.abs(top - middle) >= Math.abs(nearest.top - middle)) continue;
        const { line, row } = element.dataset;
        const selector = line === undefined ? `[data-row="${row}"]` : `[data-line="${line}"]`;
        nearest = { selector, top };
      }
      this.#followed[side] = nearest;
    }
    return result;
  }

  #cursorReading(): CursorReading {
    const pane = this.#activePane();
    const view = this.#viewOf(pane);
    const head = view.state.selection.main.head;
    const line = view.state.doc.lineAt(head);
    const at = this.#spot(this.#placeAt(pane, line.number), head - line.from);
    const drawn = view.coordsAtPos(head, 1);
    const block = view.lineBlockAt(head);
    const top = drawn?.top ?? block.top + view.documentTop;
    const bottom = drawn?.bottom ?? block.bottom + view.documentTop;
    const screen = this.dom.getBoundingClientRect();
    const end = screen.top + this.dom.clientHeight;
    const onScreen = drawn !== null && top >= screen.top - 1 && bottom <= end + 1;
    return { at, pane, top, bottom, onScreen };
  }

  // Events -----------------------------------------------------------------------------------

  /** Says where the cursor is in `pane`, and Vim's mode there, if either changed. */
  #tell(pane: Pane): void {
    this.#lastPane = pane;
    if (pane !== 'inline') this.#lastSide = pane;
    const view = this.#viewOf(pane);
    const head = view.state.selection.main.head;
    const line = view.state.doc.lineAt(head);
    const at = this.#placeAt(pane, line.number);
    // First: focus may come here from the popover with the cursor, and what's marked goes by focus.
    if (this.#mode === 'beside') this.#beside.cursorMoved(pane, line.number, at);
    const landed = this.#landed;
    if (landed && (landed.file !== at.file || landed.side !== at.side || landed.line !== at.line)) {
      this.#land(undefined);
    }
    const short = this.#short;
    const off = short !== undefined && (short.file !== at.file || at.line !== 0);
    if (off) this.#short = undefined;
    // Into another file than the one `]t` brought them to, or they were in, or off the header it
    // stopped short at.
    const was = this.#walk?.file ?? this.#cursorIn;
    this.#cursorIn = at.file;
    const waited = off && short.target === 'thread' && this.#walk === undefined;
    if (waited || (was !== undefined && was !== at.file)) this.#stray('moved');
    this.#keepKeyLit(pane, line.number);
    this.#markKeyed(at);
    this.#watchFile();
    const spot = this.#spot(at, head - line.from);
    const said = JSON.stringify(spot);
    if (said !== this.#said.cursor) {
      this.#said.cursor = said;
      this.#on.cursor(spot);
    }
    this.#tellMode(vimMode(view));
  }

  #tellMode(mode: Mode): void {
    if (mode === this.#said.mode) return;
    this.#said.mode = mode;
    this.#on.mode(mode);
  }

  /**
   * Pins the header of the file at the top of the screen, and says which file the keys act on when
   * it changes: the one the cursor is in while it's on screen, or else the one at the top. Read as
   * the editor next reads the layout, with what else it reads, once a frame at most. It's asked
   * after every scroll, the reader's or one set from code, as the cursor moves, and whenever what an
   * editor drew moves, which no scroll event follows. Asked of an editor that no longer shows when
   * it's read, as the two sides are where a view is drawn inline from the start, it says nothing.
   */
  readonly #watchFile = (): void => {
    const pane: Pane = this.#pane === 'inline' ? 'inline' : 'new';
    // Asked by an editor's update while the inline one is still being made.
    if (pane === 'inline' && !this.#inline) return;
    const view = this.#viewOf(pane);
    view.requestMeasure({
      key: this.#watchFile,
      read: () => {
        if (view.dom.hidden) return undefined;
        const { file, pinned, shift } = this.#atTop(pane, view);
        // The path starts where the left column's code does.
        const start = (pane === 'inline' ? view : this.views.old).contentDOM.offsetLeft;
        return { file, pinned, shift, start, on: this.#cursorFile() ?? file };
      },
      write: (read) => {
        if (!read) return;
        const { file, pinned, shift, start, on } = read;
        this.#pin.show(pinned ? { file, info: this.#files[file]!, shift } : undefined, start);
        if (on === this.#said.file) return;
        this.#said.file = on;
        this.#on.file(this.#ids[on]!);
      },
    });
  };

  /**
   * The file at the top of the screen, as `pane`'s editor `view` draws it, whether its header is
   * pinned there, and how far up the header after it pushes that.
   */
  #atTop(pane: Pane, view: EditorView): { file: number; pinned: boolean; shift: number } {
    const top = this.dom.getBoundingClientRect().top - view.documentTop;
    // A file's header's top, below the top edge or above it.
    const headerTop = (file: number): number => this.#headerTop(pane, view, file) - top;
    const file = this.#fileDown(0);
    // Its header is pinned while it's above the top edge: scrolled into the file.
    const pinned = headerTop(file) < -OVER_TOP;
    // The next file's header pushes it up as it comes under it.
    const next = file + 1 < this.#files.length ? headerTop(file + 1) : Infinity;
    return { file, pinned, shift: Math.min(0, next - HEADER_HEIGHT) };
  }

  /** The file the cursor is in, while its line is on screen. */
  #cursorFile(): number | undefined {
    const pane = this.#activePane();
    const view = this.#viewOf(pane);
    const line = view.state.doc.lineAt(view.state.selection.main.head);
    const file = this.#fileAt(pane, line.number);
    // A header scrolled off the top shows still, pinned over it, as its file's lines go by.
    if (this.#onHeaderOff()) return this.#fileDown(0) === file ? file : undefined;
    return lineOn(view, line.from, this.#screen()) ? file : undefined;
  }

  /** Whether the cursor is on a file's header that isn't on screen where it's drawn. */
  #onHeaderOff(): boolean {
    const pane = this.#activePane();
    const view = this.#viewOf(pane);
    const { from, number } = view.state.doc.lineAt(view.state.selection.main.head);
    if (this.#placeAt(pane, number).line !== 0) return false;
    const top = drawnTop(view, from);
    return top === undefined || top < this.dom.getBoundingClientRect().top - OVER_TOP;
  }

  /** The part of the page the view shows code in: its box, under the header pinned over the top. */
  #screen(): Down {
    const { top } = this.dom.getBoundingClientRect();
    const pane: Pane = this.#pane === 'inline' ? 'inline' : 'new';
    const { pinned, shift } = this.#atTop(pane, this.#viewOf(pane));
    return {
      top: top + (pinned ? HEADER_HEIGHT + shift : 0),
      bottom: top + this.dom.clientHeight,
    };
  }

  /**
   * What of `target`, what a key at the cursor acts on, is out of sight, as once the reader has
   * scrolled away from it: its line, its thread, or both. And with the line off the screen, what a
   * key on a file acts on instead, the file on screen, by what's at its top.
   */
  #away({ thread }: LineTarget | HeaderTarget): Away | undefined {
    // One a jump takes the cursor to is on its way: asked now, it'd come before the frame it's due in.
    if (!this.#showing() || this.#bringing) return undefined;
    const seen = (): boolean =>
      this.#lineInSight() && (thread === undefined || this.#threadInSight(thread));
    if (seen()) return undefined;
    // One a key just moved comes on screen as its editor measures.
    this.#measured();
    if (seen()) return undefined;
    return {
      file: this.#cursorFile() === undefined ? this.#topSpot() : undefined,
      line: this.#lineInSight() ? undefined : () => this.#showCursor(),
      thread:
        thread === undefined || this.#threadInSight(thread)
          ? undefined
          : () => this.#showThreadAgain(thread),
    };
  }

  /** The file on screen, by what's at its top: the line there, or its header. */
  #topSpot(): Spot {
    const file = this.#fileDown(0);
    const { at } = this.viewport();
    const top = this.#index.get(at.kind === 'header' ? at.file : at.at.file);
    return top === file ? at : this.#spot(this.#headerOf(file));
  }

  /**
   * Whether the cursor's line can be seen: on screen, and not behind something over it, as a popover
   * is over code. A header scrolled off the top is seen pinned there.
   */
  #lineInSight(): boolean {
    if (this.#cursorFile() === undefined) return false;
    const { dom } = this.#pin;
    if (this.#onHeaderOff()) return uncovered(dom.getBoundingClientRect(), dom);
    const view = this.#viewOf(this.#activePane());
    const { from } = view.state.doc.lineAt(view.state.selection.main.head);
    return lineInSight(view, from, this.#screen());
  }

  /** Whether the cursor's line is on screen, but behind something over it. */
  #cursorCovered(): boolean {
    return this.#cursorFile() !== undefined && !this.#lineInSight();
  }

  /**
   * Whether thread `id`, the one at the cursor, can be seen: its card, or beside lines the popover
   * it's pinned in, which can be on screen where its line isn't, and the other way round. Not open
   * beside its line, it's its mark there.
   */
  #threadInSight(id: string): boolean {
    if (this.#mode === 'beside') return this.#beside.threadInSight(id) ?? this.#lineInSight();
    const card = this.#hosts.get(id)?.dom;
    if (!card) return this.#lineInSight();
    return inSight(card, this.#screen(), this.#viewOf(this.#activePane()).defaultLineHeight);
  }

  /**
   * Brings the cursor's line back in sight, where a jump lands, with Land on it. Where a popover
   * hides it, on screen as it is, the popover closes, keeping what's written in it. Says whether
   * any of that moved the line, or took what was over it away.
   */
  #showCursor(): boolean {
    const pane = this.#activePane();
    const view = this.#viewOf(pane);
    const { from, number } = view.state.doc.lineAt(view.state.selection.main.head);
    this.#holding = undefined;
    this.#jumped = undefined;
    const covered = this.#beside.popoverPinned() && this.#cursorCovered();
    if (covered) this.#beside.close();
    const moved = covered || movesLine(view, from, () => this.#bring(pane, number, { anew: true }));
    landLine(view, number);
    return moved;
  }

  /**
   * Brings thread `id`, the one at the cursor, back in sight: the popover it's pinned in, or its line
   * and then its card. Says whether any of them moved.
   */
  #showThreadAgain(id: string): boolean {
    const popover = this.#beside.bringThread(id);
    if (popover !== undefined) return popover;
    // A file's own thread is under its header, not under the one pinned.
    const moved = (!this.#lineInSight() || this.#onHeaderOff()) && this.#showCursor();
    if (this.#mode === 'beside') {
      this.#beside.pinAfterScroll(id, false);
      return true;
    }
    if (moved) {
      this.#showCard(id, true);
      return true;
    }
    // Its line stays where it is, so there's nothing for the card to wait for.
    const from = this.dom.scrollTop;
    this.#showOnScreen(() => this.#hosts.get(id)?.dom, true);
    return Math.abs(this.dom.scrollTop - from) >= 1;
  }

  /**
   * A press on a header's `⋯`, or the pinned row's: its file's menu, under it, as a right-click
   * on the header opens it.
   */
  readonly #openMore = (event: MouseEvent): void => {
    const more =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('.lo-diffhead__more')
        : null;
    if (!more || !this.dom.contains(more)) return;
    const target = this.#controlTarget(more);
    if (!target) return;
    event.preventDefault();
    const at = more.getBoundingClientRect();
    // It says it's expanded while its menu is open, so it stays in sight once the pointer leaves.
    openingFrom(more, false, () => this.#on.menu(target, at.left, at.bottom));
  };

  /**
   * The pointer over a row that reads as one across both sides, a file's header, the button under
   * it or collapsed lines: both columns' halves take its hover, as one target, so a header's `⋯`
   * shows with the pointer on either half.
   */
  readonly #hoverRow = (event: MouseEvent): void => {
    const row =
      event.type === 'mouseover' && event.target instanceof Element
        ? event.target.closest<HTMLElement>(
            '.lo-diffhead[data-row], .lo-filerow[data-row], .lo-collapsed[data-row]',
          )
        : null;
    const key = row && this.dom.contains(row) ? row.dataset.row : undefined;
    if (key === this.#hovered) return;
    if (this.#hovered !== undefined) {
      for (const each of this.dom.querySelectorAll(`[data-row="${this.#hovered}"]`)) {
        each.classList.remove('is-hover');
      }
    }
    this.#hovered = key;
    if (key === undefined) return;
    for (const each of this.dom.querySelectorAll(`[data-row="${key}"]`)) {
      each.classList.add('is-hover');
    }
  };

  /**
   * The pointer over a fold that opens from either end: a click opens the end it's nearer, by the
   * half of the row it's on, or the one whose word it's on, which the row shows.
   */
  readonly #halveFold = (event: MouseEvent): void => {
    if (!(event.target instanceof Element)) return;
    const row = event.target.closest<HTMLElement>('.lo-collapsed[data-ends]');
    if (row?.dataset.row === undefined) return;
    const word = event.target.closest<HTMLElement>('[data-end]')?.dataset.end;
    const own = event.target.closest('button') && (word === 'first' || word === 'last');
    const { top, height } = row.getBoundingClientRect();
    const half = event.clientY < top + height / 2 ? 'first' : 'last';
    this.#endFold(row.dataset.row, own ? word : half);
  };

  /** Has the fold of row `key`, in every column that draws it, open its lines from `end`. */
  #endFold(key: string, end: FoldEnd): void {
    for (const row of this.dom.querySelectorAll<HTMLElement>(`.lo-collapsed[data-row="${key}"]`)) {
      if (row.dataset.end !== end) setFoldEnd(row, end);
    }
  }

  /**
   * Puts each box editing a comment in the slot its thread's card draws in the comment's place, as
   * the card draws it: until then, the box is under the card.
   */
  readonly #placeEdits = (): void => {
    // Beside lines, the popover's box goes in the slot drawn for it.
    this.#beside.placeBox();
    for (const { box } of this.#boxes.values()) {
      if (box.edits === undefined || box.thread === undefined) continue;
      const host = this.#hosts.get(box.thread);
      const slot = host && editSlot(host.dom, box);
      if (slot && box.dom.parentElement !== slot) box.attach(slot);
    }
  };

  /**
   * What a control the view draws runs its command on: the `+`'s line, or the file whose header
   * the control is in.
   */
  #controlTarget(control: HTMLElement): Target | undefined {
    if (control === this.#plus.dom) return this.#plus.target;
    // A thread's bubble: its thread, by which it would do.
    const { thread } = control.dataset;
    if (thread !== undefined) {
      return { kind: 'thread', thread, collapsed: this.#hosts.get(thread)?.open === false };
    }
    if (this.#pin.dom.contains(control)) {
      const file = this.#pin.file;
      return file === undefined
        ? undefined
        : { kind: 'header', file: this.#ids[file]!, side: 'new' };
    }
    const pane = this.#panes().find((each) => this.#viewOf(each).dom.contains(control));
    if (!pane) return undefined;
    const view = this.#viewOf(pane);
    // A mark in a lane, as a draft's bubble: the line it's beside, by where it is.
    const cell = control.closest('.cm-gutterElement');
    const line = cell
      ? view.state.doc.lineAt(
          view.lineBlockAtHeight(cell.getBoundingClientRect().top + 1 - view.documentTop).from,
        ).number
      : view.state.doc.lineAt(this.#controlPos(view, control)).number;
    return this.#lineTarget(this.#placeAt(pane, line));
  }

  /** Where `control` is in `view`: in a fold, on the end of its lines it opens. */
  #controlPos(view: EditorView, control: HTMLElement): number {
    const pos = view.posAtDOM(control);
    const fold = control.closest<HTMLElement>('.lo-collapsed');
    const end = control.dataset.end ?? fold?.dataset.end;
    return end === 'last' ? view.lineBlockAt(pos).to : pos;
  }

  /**
   * What a control's tooltip says: its command's label and key, or why the command can't run on
   * its target now, which also dims it. A control names its own words in `data-tip` where its
   * state changes what a click does, as the viewed ball's "Unmark viewed" does. One with no command,
   * as the marker of a new thread, whose click is the line's, has its words alone.
   */
  #tipOf(control: HTMLElement): Tip | undefined {
    // A mark beside lines has none: what the pointer resting on it shows is its thread.
    if (control.dataset.beside !== undefined) return undefined;
    const handle = handleEnd(control);
    if (handle !== undefined) return this.#handleTips.quiet ? undefined : handleTip(handle);
    const id = control.dataset.command;
    // A mark, or a name cut short, which says what it is, and no key.
    if (id === undefined) {
      const tip = control.dataset.tip;
      if (tip === undefined || (control.dataset.tipCut !== undefined && !cutShort(control))) {
        return undefined;
      }
      return { label: tip };
    }
    const target = this.#controlTarget(control);
    const shown = target ? controlOf(id, target) : undefined;
    if (!shown) return undefined;
    if (shown.off === undefined) control.removeAttribute('aria-disabled');
    else control.setAttribute('aria-disabled', 'true');
    if (shown.off !== undefined) return { label: shown.off };
    return { label: control.dataset.tip ?? shown.label, keys: shown.keys };
  }

  /** A click on one of the view's own controls runs its command, as its key would. */
  #runControl = (event: MouseEvent): void => {
    const control =
      event.target instanceof Element ? event.target.closest<HTMLElement>(TIPPED) : null;
    const id = control?.dataset.command;
    if (!control || id === undefined || !this.dom.contains(control)) return;
    // A mark beside lines pins its popover (`#clickMark`).
    if (control.dataset.beside !== undefined) return;
    let target = this.#controlTarget(control);
    if (control === this.#plus.dom) {
      // A drag from it ran Comment as it was let go, or dropped it: the click it ends in is none.
      if (!this.#plus.takesClick()) {
        event.preventDefault();
        return;
      }
      // With Shift, on the lines from the cursor's to its own.
      if (event.shiftKey) target = this.#fromCursor() ?? target;
    }
    if (!target) return;
    event.preventDefault();
    this.#plus.hide();
    // With Shift, a fold shows all its lines.
    runControl(id === viewControls.open && event.shiftKey ? viewControls.openAll : id, target);
  };

  /**
   * A press on the `+`: a move of 4 px or more starts picking lines from its line, whose far end
   * follows the pointer's row, held on lines that take a comment (`#endOf`), and lets go into
   * Comment on them. A press let go with no move is the `+`'s click, on its line.
   */
  readonly #pressPlus = (event: PointerEvent): void => {
    const { target } = this.#plus;
    const row = this.#plusRow();
    if (target?.kind !== 'line' || !('line' in target.at) || !row || this.#pick) return;
    // Dimmed, it comments on nothing: its click says why.
    if (this.#plus.dimmed) return;
    const at = this.#placeAt(row.pane, row.line);
    if (at.line === 0) return;
    const drag: PlusDrag = {
      pane: row.pane,
      file: at.file,
      side: at.side,
      anchor: at.line,
      end: at.line,
      lines: this.#linesOf(at.file),
      target,
      started: false,
      stop: undefined,
    };
    const stop = pickLines(this.#plus.dom, event, {
      follow: (y) => this.#followPick(drag, y),
      band: () => this.#pickBand(),
      scroll: (by) => this.#pickScroll(by),
      // Without a caller to say, a drag keeps to the lines drawn on its side.
      known: () => drag.lines !== undefined || !this.#on.commentLines,
      end: () => {
        // Dropped as it was let go, as its file closed: nothing to comment on.
        if (this.#pick !== drag) return;
        this.#endPick(drag);
        // Back on its own line, it's the `+`'s click there; else Comment on the lines it picked.
        const span = this.#pickSpan(drag);
        runControl(
          viewControls.comment,
          span.from === span.to ? drag.target : { kind: 'line', at: span },
        );
      },
      cancel: () => this.#endPick(drag),
      click: () => {
        if (this.#pick === drag) this.#pick = undefined;
      },
    });
    if (!stop) return;
    drag.stop = stop;
    this.#pick = drag;
  };

  /**
   * The pointer at `y` in a drag from the `+`: its far end goes to the row there (`#endOf`), its
   * rows take the picked ground, and the `+` stays filled on its first line. The words its tip
   * says, once the caller has said which lines take a comment.
   */
  #followPick(drag: PlusDrag, y: number): string | undefined {
    if (this.#pick !== drag) return undefined;
    // Drawn anew another way meanwhile, as inline, or without its file's lines: it's dropped.
    const sizes =
      drag.pane === 'inline'
        ? this.#inline?.layout.files[drag.file]
        : this.#layout.files[drag.file]?.[drag.pane];
    if (!this.#panes().includes(drag.pane) || !sizes || this.#noteOf(drag.file)) {
      this.#endPick(drag);
      drag.stop?.();
      return undefined;
    }
    if (!drag.started) {
      drag.started = true;
      this.#plus.drag();
    }
    drag.lines ??= this.#linesOf(drag.file);
    const view = this.#viewOf(drag.pane);
    const band = this.#pickBand();
    // A pointer past the pane's top or foot means the row at that edge.
    const at = Math.max(band.top + 1, Math.min(band.bottom - 1, y));
    const start = this.#docLine(drag.pane, { file: drag.file, side: drag.side, line: drag.anchor });
    const end = this.#endOf(drag, this.#rowToward(view, at, start));
    if (end !== drag.end) drag.end = end;
    this.#relight();
    this.#plus.hold(view, start);
    return drag.lines?.on(this.#pickSpan(drag));
  }

  /** A drag from the `+` let go or dropped: what it drew goes. */
  #endPick(drag: PlusDrag): void {
    if (this.#pick !== drag) return;
    this.#pick = undefined;
    this.#plus.release();
    this.#relight();
  }

  /** A drag that picks lines scrolls the pane `by` pixels, held near its edge: whether it moved. */
  #pickScroll(by: number): boolean {
    const before = this.dom.scrollTop;
    this.dom.scrollTop = before + by;
    // The reader's own scroll, made by holding the pointer there.
    const moved = this.dom.scrollTop - before;
    this.#asked += moved;
    return moved !== 0;
  }

  /**
   * A press on an end of an open box's bracket, a handle: a move of 4 px or more drags that end to
   * the pointer's row, by a drag from the `+`'s edges (`#endOf`), never past the other end, and on
   * one line either way. The box steps aside meanwhile, and once it's let go goes under the new
   * last line, as the caller moves it, or back where it was; focus goes back where it was. `Esc`
   * puts the lines back. A press let go with no move does nothing.
   */
  readonly #pressHandle = (event: PointerEvent): void => {
    const { target } = event;
    const handle = target instanceof Element ? target.closest<HTMLElement>('.lo-handle') : null;
    if (!handle || this.#pick || !this.dom.contains(handle)) return;
    const end = handle.dataset.handle;
    const key = handle.dataset.handleRange;
    const pane = this.#panes().find((each) => this.#viewOf(each).dom.contains(handle));
    const control = handle.closest<HTMLElement>('.cm-gutter');
    const open = key === undefined ? undefined : this.#handled(key);
    if (!open || !pane || !control || (end !== 'first' && end !== 'last' && end !== 'both')) {
      return;
    }
    const { box, place } = open;
    const first = open.from?.line ?? place.line;
    const drag: EndDrag = {
      pane,
      file: place.file,
      side: place.side,
      anchor: end === 'first' ? place.line : first,
      end: end === 'first' ? first : place.line,
      lines: this.#linesOf(place.file),
      box,
      key: key!,
      way: end === 'first' ? -1 : end === 'last' ? 1 : 0,
      place,
      first,
      had: this.dom.ownerDocument.activeElement,
      started: false,
      stop: undefined,
    };
    this.#plus.hide();
    const stop = pickLines(control, event, {
      follow: (y) => this.#followEnd(drag, y),
      band: () => this.#pickBand(),
      scroll: (by) => this.#pickScroll(by),
      known: () => drag.lines !== undefined || !this.#on.commentLines,
      end: () => this.#endDrag(drag, true),
      cancel: () => this.#endDrag(drag, false),
      click: () => {
        if (this.#pick === drag) this.#pick = undefined;
      },
    });
    if (!stop) return;
    drag.stop = stop;
    this.#pick = drag;
  };

  /**
   * The new comment's box whose bracket in the lane is range `key`, with handles at its ends: the
   * popover's, beside lines, or one open in the flow, between them.
   */
  #handled(
    key: string,
  ): { box: CommentBox; place: At; from: { side: Side; line: number } | undefined } | undefined {
    if (this.#mode === 'beside') {
      const picked = this.#beside.pickedBox();
      return picked && boxDraftKey(picked.place, picked.from) === key ? picked : undefined;
    }
    for (const { box, place, from } of this.#boxes.values()) {
      if (box.thread !== undefined || place.line === 0) continue;
      if (boxDraftKey(place, from) === key) return { box, place, from };
    }
    return undefined;
  }

  /**
   * The pointer at `y` in a drag from an end of an open box's bracket: that end goes to the row
   * there, held as a drag from the `+`'s is, never past the other; the bracket and the picked rows
   * follow it. The box steps aside as the drag starts. The words its tip says.
   */
  #followEnd(drag: EndDrag, y: number): string | undefined {
    if (this.#pick !== drag) return undefined;
    const sizes =
      drag.pane === 'inline'
        ? this.#inline?.layout.files[drag.file]
        : this.#layout.files[drag.file]?.[drag.pane];
    // Drawn anew another way meanwhile, without its file's lines, or its box gone: it's dropped.
    if (
      !this.#panes().includes(drag.pane) ||
      !sizes ||
      this.#noteOf(drag.file) ||
      this.#handled(drag.key)?.box !== drag.box
    ) {
      this.#endDrag(drag, false);
      drag.stop?.();
      return undefined;
    }
    if (!drag.started) {
      drag.started = true;
      this.#stepAside(drag.box, true);
    }
    drag.lines ??= this.#linesOf(drag.file);
    const view = this.#viewOf(drag.pane);
    const band = this.#pickBand();
    const at = Math.max(band.top + 1, Math.min(band.bottom - 1, y));
    const start = this.#docLine(drag.pane, { file: drag.file, side: drag.side, line: drag.anchor });
    const row = this.#rowToward(view, at, start);
    const toward = drag.way < 0 ? Math.min(row, start) : drag.way > 0 ? Math.max(row, start) : row;
    drag.end = this.#endOf(drag, toward);
    const { key, file, side, anchor, end } = drag;
    this.#beside.drag({ key, file, side, anchor, end });
    this.#relight();
    return drag.lines?.on(this.#pickSpan(drag));
  }

  /**
   * A drag from an end of an open box's bracket let go, `letGo`, or dropped: the bracket is the
   * box's again, and the box comes back, under the lines picked where the caller moves it there
   * (`Composer.move`), else where it was. Focus goes back where it was.
   */
  #endDrag(drag: EndDrag, letGo: boolean): void {
    if (this.#pick !== drag) return;
    // Let go on the end it moved, as it's drawn still, its tip waits for the pointer to come to it
    // again.
    this.#handleTips.dragEnded(drag.started);
    this.#pick = undefined;
    this.#beside.drag(undefined);
    const { box } = drag;
    if (!drag.started) {
      this.#relight();
      return;
    }
    const span = this.#pickSpan(drag);
    const changed = letGo && (span.from !== drag.first || span.to !== drag.place.line);
    const before = box.target;
    // Beside lines the popover comes back first, so it's placed by its size where it goes.
    this.#stepAside(box, false);
    if (changed) box.relines?.(span);
    // Between lines, back where it was, as nothing moved it.
    if (this.#mode === 'between' && box.target === before) {
      const open = this.#openBoxOf(box);
      if (open) this.#keepLine(open.place, () => this.#refresh(open.place.file));
    }
    // Focus goes back where it was, which stepping aside took it from.
    const { had } = drag;
    if (had && box.dom.contains(had)) {
      if (!box.hasFocus) box.focusShown();
    } else if (
      had instanceof HTMLElement &&
      had.isConnected &&
      !had.contains(document.activeElement)
    ) {
      had.focus({ preventScroll: true });
    }
    this.#relight();
  }

  /**
   * Box `box` steps aside while an end of its bracket is dragged, `true`: beside lines the popover
   * leaves; between lines its block and its room leave the flow, its last line staying where it
   * is. Or it's let back, `false`: beside lines the popover comes back where it's placed; between
   * lines it goes back into the flow as its file is next drawn, where it's moved or where it was.
   */
  #stepAside(box: CommentBox, aside: boolean): void {
    if (!aside) {
      // Whichever way threads show now, as they may have changed meanwhile.
      this.#beside.stepAside(false);
      this.#aside = undefined;
      return;
    }
    if (this.#mode === 'beside') {
      this.#beside.stepAside(true);
      return;
    }
    this.#aside = box;
    // It waits on the page, unseen, so focus in it is let go, not caught by what's around it as if
    // the box had gone; its block then draws without it.
    this.#parked.hidden = true;
    if (!this.#parked.isConnected) this.dom.append(this.#parked);
    this.#parked.append(box.dom);
    const open = this.#openBoxOf(box);
    if (open) this.#keepLine(open.place, () => this.#refresh(open.place.file));
  }

  /** Where the view shows lines: from under the pinned file header to the foot of its box. */
  #pickBand(): { top: number; bottom: number } {
    const box = this.dom.getBoundingClientRect();
    const top = box.top + this.dom.clientTop;
    return { top: top + this.#pinBelow(), bottom: top + this.dom.clientHeight };
  }

  /** The lines `pick` covers, as the caller names them. */
  #pickSpan(pick: Pick, end = pick.end): Span {
    return {
      file: this.#ids[pick.file]!,
      side: pick.side,
      from: Math.min(pick.anchor, end),
      to: Math.max(pick.anchor, end),
    };
  }

  /** Which lines of file `file` take a comment, as the caller says: nothing until it knows. */
  #linesOf(file: number): CommentLines | undefined {
    return this.#on.commentLines?.(this.#ids[file]!);
  }

  /**
   * The document line of `view` the row at `y` in the window means, for a range starting on
   * document line `start`: that row's line, or past what's drawn there between lines, as a fold, a
   * header, a thread's card, a box or the room a side keeps for the other's, the nearest line on
   * the range's side of it.
   */
  #rowToward(view: EditorView, y: number, start: number): number {
    const height = y - view.documentTop;
    const whole = view.lineBlockAtHeight(height);
    const block = Array.isArray(whole.type)
      ? (whole.type.find((each) => height < each.bottom) ?? whole.type.at(-1)!)
      : whole;
    const { doc } = view.state;
    if (block.type === BlockType.Text) return doc.lineAt(block.from).number;
    // Lines a block stands in for, as a fold or a header.
    if (block.to > block.from) {
      const first = doc.lineAt(block.from).number;
      const last = doc.lineAt(block.to).number;
      return start < first ? first - 1 : start > last ? last + 1 : start;
    }
    const { line, after } = lineBeside(view, block);
    const above = after ? line : line - 1;
    return start <= above ? above : above + 1;
  }

  /**
   * Where `pick`'s far end rests that would be at document line `toward`: in its file, on its side,
   * on a line drawn as a line (no fold, header or note), which takes a comment from `pick`'s first
   * line as the caller says, the nearest such toward the first. Its line on its side.
   */
  #endOf(pick: Pick, toward: number): number {
    const view = this.#viewOf(pick.pane);
    const { doc } = view.state;
    const sizes =
      pick.pane === 'inline'
        ? this.#inline!.layout.files[pick.file]!
        : this.#layout.files[pick.file]![pick.pane];
    const start = this.#docLine(pick.pane, { file: pick.file, side: pick.side, line: pick.anchor });
    // A drag toward another file stops at its own's last line, or first.
    const clamped = Math.max(sizes.header + 1, Math.min(sizes.header + sizes.count, toward));
    const end = restingEnd(start, Math.min(doc.lines, clamped), (each) => {
      const line = this.#sideLine(pick, each);
      if (line === 0 || !drawnAsLine(view, each)) return false;
      return pick.lines === undefined || pick.lines.on(this.#pickSpan(pick, line)) !== undefined;
    });
    return this.#sideLine(pick, end) || pick.anchor;
  }

  /**
   * The line on `pick`'s side of its file that document line `line` of its pane shows, or 0 where
   * it shows none, as a header, another file's line, or inline, a line of the other side alone.
   */
  #sideLine(pick: Pick, line: number): number {
    if (pick.pane !== 'inline') {
      const at = this.#placeAt(pick.pane, line);
      return at.file === pick.file ? at.line : 0;
    }
    const shown = this.#inline!.layout.lineAt(line);
    return shown.file === pick.file ? shown[pick.side] : 0;
  }

  /**
   * A click with Shift on the `+`: the lines from the cursor's line to the `+`'s, by a drag's
   * edges, when the cursor is in the same file and column, on a line that takes a comment; else
   * nothing, and the click is the `+`'s own line's.
   */
  #fromCursor(): LineTarget | undefined {
    const row = this.#plusRow();
    if (!row || row.pane !== this.#activePane()) return undefined;
    const view = this.#viewOf(row.pane);
    const head = view.state.doc.lineAt(view.state.selection.main.head).number;
    const cursor = this.#placeAt(row.pane, head);
    const clicked = this.#placeAt(row.pane, row.line);
    if (cursor.line === 0 || clicked.line === 0 || cursor.file !== clicked.file) return undefined;
    const pick: Pick = {
      pane: row.pane,
      file: cursor.file,
      side: cursor.side,
      anchor: cursor.line,
      end: cursor.line,
      lines: this.#linesOf(cursor.file),
    };
    if (pick.lines && pick.lines.on(this.#pickSpan(pick)) === undefined) return undefined;
    pick.end = this.#endOf(pick, row.line);
    // No line toward the clicked one takes the range's end: the click is its own line's.
    if (pick.end === pick.anchor) return undefined;
    return { kind: 'line', at: this.#pickSpan(pick) };
  }

  /** What the `+` asks of the view: its panes, and what a comment there is on. */
  #plusHost(): PlusHost {
    return {
      root: this.dom,
      scrolls: this.dom,
      command: viewControls.comment,
      editors: () => this.#panes().map((pane) => this.#viewOf(pane)),
      targetAt: (view, line) => {
        const pane = this.#paneOf(view);
        const at = pane && this.#placeAt(pane, line);
        if (!at || at.line === 0) return undefined;
        // Which of the file's lines take a comment, asked of the caller before a drag needs it.
        if (this.#askedLines !== at.file) {
          this.#askedLines = at.file;
          this.#linesOf(at.file);
        }
        return this.#lineTarget(at);
      },
      // From the sheet's edge, clear of the edge between the sides.
      inset: (view) => (this.#paneOf(view) === 'new' ? this.#seamReach() : 0),
      band: () => this.#pickBand(),
      held: () => this.#pick !== undefined,
    };
  }

  /** The pane drawn now that editor `view` shows. */
  #paneOf(view: EditorView): Pane | undefined {
    return this.#panes().find((pane) => this.#viewOf(pane) === view);
  }

  /** The line the `+` is beside: its pane, while that's drawn, and its document line there. */
  #plusRow(): { pane: Pane; line: number } | undefined {
    const { row } = this.#plus;
    const pane = row && this.#paneOf(row.view);
    return pane && { pane, line: row.line };
  }

  /** A right-click: the menu of the thread or the line under the pointer. */
  #contextMenu(event: MouseEvent): void {
    const { target } = event;
    if (event.defaultPrevented || !(target instanceof Element)) return;
    // A comment box is text, which the system's own menu serves.
    if (target.closest('.lo-diffcomposer')) return;
    const card = target.closest<HTMLElement>('[data-thread-id]');
    const marked = this.#beside.markOf(event);
    let clicked: Target | undefined;
    if (card?.dataset.threadId) {
      const id = card.dataset.threadId;
      // On a comment of it, the comment's own menu: what Edit and Delete act on.
      const comment = commentIn(card, target);
      clicked = {
        kind: 'thread',
        thread: id,
        collapsed: this.#hosts.get(id)?.open === false,
        ...(comment === undefined ? {} : { comment }),
      };
    } else if (marked) {
      // A mark beside lines: its thread's menu, as on its card.
      clicked = { kind: 'thread', thread: marked.thread };
    } else if (this.#pin.dom.contains(target)) {
      clicked = this.#controlTarget(this.#pin.dom);
      if (!clicked) return;
    } else {
      const pane = this.#panes().find((each) => this.#viewOf(each).dom.contains(target));
      if (!pane) return;
      const view = this.#viewOf(pane);
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (pos === null) return;
      // At the column clicked, so what acts on a word, as `gd` does, acts on the one clicked.
      const line = view.state.doc.lineAt(pos);
      clicked = this.#lineTarget(this.#placeAt(pane, line.number), pos - line.from);
      const selected = this.#selectionAt(pane, line.number);
      if (selected && clicked.kind === 'line') clicked.selected = selected;
    }
    event.preventDefault();
    this.#on.menu(clicked, event.clientX, event.clientY);
  }

  /**
   * The lines selected in `pane`, more than one of one file on one side, where document line `line`
   * is one of them: what a right-click there gives the commands that comment, as a key would.
   */
  #selectionAt(pane: Pane, line: number): Span | undefined {
    const lines = this.#wholeFolds(pane, selectedLines(this.#viewOf(pane)));
    if (lines.anchor === lines.head) return undefined;
    if (line < Math.min(lines.anchor, lines.head) || line > Math.max(lines.anchor, lines.head)) {
      return undefined;
    }
    const target = this.#targetOf(pane);
    return target.kind === 'line' && 'from' in target.at && target.at.from < target.at.to
      ? target.at
      : undefined;
  }

  // Panes ------------------------------------------------------------------------------------

  #editors(): EditorView[] {
    return [this.views.old, this.views.new, ...(this.#inline ? [this.#inline.view] : [])];
  }

  /** The panes the layout shows. */
  #panes(): Pane[] {
    return this.#pane === 'split' ? ['old', 'new'] : ['inline'];
  }

  /** The pane keys go to: the one with focus, or the one that had it last. */
  #activePane(): Pane {
    const panes = this.#panes();
    return (
      panes.find((pane) => this.#viewOf(pane).hasFocus) ??
      (panes.includes(this.#lastPane) ? this.#lastPane : panes.at(-1)!)
    );
  }

  /** Makes `view` one of the view's own editors, showing `pane`. */
  #addEditor(pane: Pane, view: EditorView): void {
    hearFind(view, this.#on.find);
    addCodeEditor(view, {
      jump: (to, forward, line, count) => {
        // Read first: a file that opens on the way can move the line it goes from.
        const from = this.#placeAt(pane, line);
        const found = this.#jump(pane, to, forward, line, count);
        // Already on its line, Vim moves nothing, though the reader may have scrolled away from it.
        const stays = found === line;
        this.#going =
          found === undefined || stays ? undefined : { line: found, from, how: landing(to) };
        if (stays) queueMicrotask(() => this.#bringAgain(pane, line));
        return found;
      },
      jumped: (from, to) => {
        const { doc } = view.state;
        const { number } = doc.lineAt(Math.min(to, doc.length));
        const after = this.#placeAt(pane, number);
        const going = this.#going?.line === number ? this.#going : undefined;
        this.#going = undefined;
        const before =
          going?.from ?? this.#placeAt(pane, doc.lineAt(Math.min(from, doc.length)).number);
        if (
          before.file === after.file &&
          before.side === after.side &&
          before.line === after.line
        ) {
          return;
        }
        // A search or `G` goes elsewhere in the file. `{`, `}`, `%` and their like read about it.
        if (!going && !readsAround(view)) this.#stray('moved');
        // Vim says where it goes before it's there: what an earlier jump has yet to scroll comes
        // first, so what's on screen is what the reader sees.
        if (handlingKey(view)) this.#measured();
        queueMicrotask(() => {
          const { state } = view;
          // One of Vim's keys that go by the screen, as `H`, leaves the screen where it is.
          if (
            !view.dom.isConnected ||
            heldByScreenKey(view) ||
            state.doc.lineAt(state.selection.main.head).number !== number
          ) {
            return;
          }
          this.#holding = undefined;
          this.#jumped = undefined;
          this.#bring(pane, number, going?.how ?? { edge: true });
        });
        this.#on.jumped(this.#spot(before), this.#spot(after));
      },
      // What a key did is said once Vim is done with it, never what it passed through.
      settled: () => {
        if (view.hasFocus) this.#tell(pane);
      },
      copied: (state) => this.#copied(pane, state),
    });
    this.#stops.push(
      onVimMode(view, (mode) => {
        if (view.hasFocus && !handlingKey(view)) this.#tellMode(mode);
      }),
      // The keys a search was made with are gone.
      onVim(() => this.#dropWaits()),
    );
    searchesWait(view, {
      coming: () => this.#coming.size,
      wait: (waiting) => {
        this.#dropWaits();
        this.#sought = { pane, waiting };
      },
    });
  }

  /** What every diff editor has: what any code view's has (`editor.ts`), and the decorations. */
  #common(pane: Pane): Extension[] {
    const moved = (): void => {
      if (this.#quiet === 0) this.#tell(pane);
    };
    return [
      codeEditor(this.#nonce, moved),
      covering(),
      keepsFocus(this.#showBox),
      // The scroll as the editor starts to take what it measured, which it then scrolls to keep
      // what's at the top of its screen where it was, as the lines above change height: it counts
      // as the view's own.
      ViewPlugin.define(() => ({
        update: (update) => {
          if (update.transactions.length !== 0) return;
          this.#broughtIntoView();
          this.#editorScroll ??= this.dom.scrollTop;
        },
      })),
      // As the editor brings the cursor, or what else it was asked for, on screen. What's at the top
      // then is read once it has, in the same frame: the scroll itself is heard only in the next.
      Prec.high(
        EditorView.scrollHandler.of(() => {
          this.#intoView();
          this.#watchFile();
          return false;
        }),
      ),
      EditorView.updateListener.of(() => {
        this.#broughtIntoView();
        this.#tookEditorScroll();
      }),
      EditorView.updateListener.of(({ selectionSet, startState, state }) => {
        if (selectionSet && !state.selection.eq(startState.selection)) {
          this.#selection = nextInHand();
        }
      }),
      // A click in the code.
      EditorView.updateListener.of((update) => {
        if (update.transactions.some((each) => each.isUserEvent('select.pointer'))) {
          this.#stray('moved');
        }
      }),
      // As what the editor draws changes size, the threads' popover is placed again, and headers
      // reach as far as the line numbers leave them.
      EditorView.updateListener.of((update) => {
        if (!update.geometryChanged) return;
        update.view.requestMeasure(this.#placePop);
        update.view.requestMeasure(this.#reachHeads);
      }),
      // What's copied of the code, or dragged out of it, is its lines alone.
      EditorView.clipboardOutputFilter.of((text, state) => this.#copied(pane, state).text ?? text),
      EditorView.domEventHandlers({
        copy: (_, view) => this.#copies(pane, view.state),
        cut: (_, view) => this.#copies(pane, view.state),
      }),
      // The folds in it, which hide its paint, take its ground.
      selectedFolds(),
      fileField,
      // A file's header, and the row under it, draw a band through the gutters.
      gutterReach(),
      // The cursor on a file's header, or the row under it, shows as the mark on the band: the
      // cursor itself shows none there.
      EditorView.editorAttributes.of((view) =>
        this.#onHeader(pane, view) ? { class: 'lo-onheader' } : null,
      ),
      // Nothing lands under the header pinned over the top of the scroll: what's brought into
      // view comes clear of it. A header brought to the top is itself what's there, and none is
      // pinned over it.
      EditorView.scrollMargins.of((view) =>
        this.#onHeader(pane, view) ? null : { top: HEADER_HEIGHT },
      ),
      // What's at the top of the screen moves with what the editor drew, as the room the spacer
      // pass adds, or the lines it measures once a scroll set from code brings them in.
      EditorView.updateListener.of((update) => {
        if (update.heightChanged || update.viewportChanged || update.geometryChanged) {
          this.#watchFile();
        }
      }),
    ];
  }

  /** Whether editor `view`, of `pane`, has its cursor on a file's header or the row under it. */
  #onHeader(pane: Pane, view: EditorView): boolean {
    // The inline editor is asked as it's made, before the view has its layout.
    if (pane === 'inline' && this.#inline?.view !== view) return false;
    const line = view.state.doc.lineAt(view.state.selection.main.head).number;
    const place = this.#placeAt(pane, line);
    return place.line === 0 || this.#noteOf(place.file) !== undefined;
  }

  #extensions(side: Side): Extension[] {
    const layout = this.#layout;
    return [
      this.#common(side),
      EditorView.contentAttributes.of({ 'aria-label': side === 'old' ? 'Before' : 'After' }),
      // Which side it is, for the stylesheet: a box that spans both sides reaches over the other.
      EditorView.editorAttributes.of({ 'data-side': side }),
      // From the sheet's edge in: the line numbers, the threads' lane, and on the newer side,
      // whose lines an overview marks, the overview's lane, each mark against the code it's about.
      numbersGutter('cm-lineNumbers', (line) => {
        const number = layout.fileLine(side, line);
        return number === 0 ? '' : String(number);
      }),
      threadLane(),
      side === 'new'
        ? markerGutter({
            clicked: (first, last) => this.#clickedBall(side, first, last),
            stem: (key) => this.#clickedStem(key),
          })
        : [],
      alignerFields(),
      marking((doc, first, last) => this.#marks(side, doc, first, last)),
      highlighting({
        lineAt: (line) => {
          const file = layout.fileAt(side, line);
          const number = line - layout.files[file]![side].header;
          return number > 0 ? { file, side, line: number } : undefined;
        },
        tokens: (file, tokenSide) => this.#tokens[file]?.[tokenSide],
      }),
      EditorView.scrollHandler.of((view) => this.#scrollAsked(view)),
    ];
  }

  /**
   * Counts the scroll CodeMirror makes to bring a cursor into view, for `movement()`: from where
   * the scroll is as it starts to where it is when the editor next reads the layout, right after.
   * Lets CodeMirror scroll as it would.
   */
  #scrollAsked(view: EditorView): boolean {
    const before = this.dom.scrollTop;
    view.requestMeasure({
      read: () => {
        this.#asked += this.dom.scrollTop - before;
        return null;
      },
    });
    return false;
  }

  #makeInline(): { view: EditorView; layout: InlineLayout } {
    const layout = new InlineLayout(
      this.#files.map((file, index) => {
        const diff = this.#diffs[index];
        if (!diff || this.#noteOf(index)) return { path: file.path };
        const lines = inlineLines(diff);
        const text = inlineText(lines, this.#lines[index]!.old, this.#lines[index]!.new);
        return { path: file.path, lines, text };
      }),
    );
    const numbers = (side: Side): Extension =>
      numbersGutter(`cm-lineNumbers lo-inlinenumbers lo-inlinenumbers--${side}`, (line) => {
        const number = layout.lineAt(line)[side];
        return number > 0 ? String(number) : undefined;
      });
    const view = new EditorView({
      parent: this.dom,
      state: EditorState.create({
        doc: layout.text,
        extensions: [
          this.#common('inline'),
          EditorView.contentAttributes.of({ 'aria-label': 'Changes' }),
          numbers('old'),
          numbers('new'),
          threadLane(),
          markerGutter({
            clicked: (first, last) => this.#clickedBall('inline', first, last),
            stem: (key) => this.#clickedStem(key),
          }),
          marking((doc, first, last) => this.#inlineMarks(doc, first, last)),
          highlighting({
            lineAt: (line) => {
              const shown = layout.lineAt(line);
              if (shown.new > 0) return { file: shown.file, side: 'new', line: shown.new };
              if (shown.old > 0) return { file: shown.file, side: 'old', line: shown.old };
              return undefined;
            },
            tokens: (file, side) => this.#tokens[file]?.[side],
          }),
          // What it drew moved or changed size, as it measured: what's at the top is noted again,
          // or put back once the text has changed width.
          EditorView.updateListener.of((update) => {
            if (update.heightChanged || update.viewportChanged || update.geometryChanged) {
              this.#noteAfterUpdate();
            }
          }),
        ],
      }),
    });
    view.dom.classList.add('lo-diffinline');
    this.#inline = { view, layout, sizes: new ThreadSizes(view.contentDOM) };
    this.#addEditor('inline', view);
    const ranges = this.#files.flatMap((_, index) => this.#inlineBlocks(index));
    const marked = this.#ids.flatMap((_, index) => (this.#hasMarks(index) ? [index] : []));
    view.dispatch({
      effects: [
        setFile.of({ file: -1, from: 0, to: 0, decorations: ranges }),
        ...this.#lanesOf('inline', marked, view.state.doc),
        setLit.of(this.#litRowsIn('inline', this.#lit)),
      ],
    });
    return this.#inline;
  }

  /**
   * The change that gives the inline document, as `state` has it, a file's lines, once its diff is
   * in, for {@link View.#refreshAll} to draw: the inline layout has them at once.
   */
  #addInline(file: number, state: EditorState = this.#inline!.view.state): Transaction[] {
    const inline = this.#inline!;
    const diff = this.#diffs[file];
    if (!diff || inline.layout.lines[file] || !this.#loaded.has(file)) return [];
    const lines = inlineLines(diff);
    const text = inlineText(lines, this.#lines[file]!.old, this.#lines[file]!.new);
    const header = state.doc.line(inline.layout.files[file]!.header);
    inline.layout.setLines(file, lines);
    if (text.length === 0) return [];
    return [
      state.update({
        changes: { from: header.to, insert: `\n${text.join('\n')}` },
        annotations: ownChange.of(true),
      }),
    ];
  }

  /**
   * Draws the layout asked for in the room the box has, as either changes, keeping what the reader
   * reads where it is: the line they're at while it's on screen, or else the line at the top as they
   * saw it, or the line the view holds, stays, or goes as near to there as the scroll does by either
   * end, and from there back as the layout changes again. It's held there as the new layout settles,
   * the rows level side by side; a jump's line stays a jump's. The cursor keeps its line and column,
   * off screen or on, and focus stays where it was: in the code, it's in the code drawn now. Lines,
   * threads and hints waiting to change on screen change with it. What's pinned beside lines stays,
   * by its lines.
   */
  #refitLayout(): void {
    // Where the reader saw it, before the new width wrapped the lines anew.
    const seen = this.#seenAt();
    const top =
      this.#refitted && this.#sameSpot(seen, this.#refitted.left) ? this.#refitted.top : seen;
    const jumped = this.#jumped !== undefined && this.#samePlace(this.#jumped.at, top.at);
    this.#beside.relaying();
    this.#letThreadsGo('all', false);
    this.#letHintsGo();
    this.#inlineTop = undefined;
    const pane = this.#activePane();
    const view = this.#viewOf(pane);
    const focused = view.hasFocus;
    const { head } = view.state.selection.main;
    const from = view.state.doc.lineAt(head);
    const cursor = this.#placeAt(pane, from.number);
    // The cursor moves with the layout, not the reader: a key just pressed, as one that opened a
    // panel and narrowed the box, doesn't bring it on screen.
    this.#aligner.unfollow();
    this.#drawLayout(this.#fitted());
    const shown: Pane = this.#pane === 'inline' ? 'inline' : cursor.side;
    const next = this.#viewOf(shown);
    const line = next.state.doc.line(this.#docLine(shown, cursor));
    next.dispatch({ selection: { anchor: line.from + Math.min(head - from.from, line.length) } });
    if (focused) next.focus();
    this.#lastPane = shown;
    this.#hold(top, jumped);
    this.#putBack(top);
    this.#refitted = { top, left: this.#keptNow() };
    this.#beside.place();
  }

  /** What the last change of layout kept, `top`, and what's there since, which another would keep. */
  #refitted: { readonly top: Viewport; readonly left: Viewport } | undefined;

  /** Whether `a` and `b` are the same line or header at the same place on screen. */
  #sameSpot(a: Viewport, b: Viewport): boolean {
    return this.#samePlace(a.at, b.at) && Math.abs(a.offset - b.offset) < 1;
  }

  /**
   * While the view is putting a line back at the top, or has just, the line: that's where it
   * belongs, unless the screen has since scrolled away from it.
   */
  #heldTop(): Viewport | undefined {
    const held = this.#holding;
    if (!held || performance.now() >= this.#holdEnds || this.#scrolledAway(held)) return undefined;
    return { at: held.at, offset: this.dom.getBoundingClientRect().top - this.#heldAt(held.at) };
  }

  /**
   * Where the reader saw what a change of layout keeps in place, though the lines may have wrapped
   * anew at the box's new width since: a jump's line, where the jump put it; a line the view holds;
   * or, if they've wrapped anew, the line they were at as the layout shown last noted it on screen,
   * or else the first there; or what `#keptNow` finds.
   */
  #seenAt(): Viewport {
    const jumped = this.#jumped;
    if (jumped && this.#atOf(jumped.at)) {
      return {
        at: jumped.at,
        offset: this.dom.getBoundingClientRect().top - this.#jumpedAt(jumped),
      };
    }
    const held = this.#heldTop();
    if (held) return held;
    if (this.#pane === 'inline') return this.#rewrappedTop() ?? this.#keptNow();
    const kept = this.#aligner.seenAt();
    if (!kept) return this.#keptNow();
    // Noted before any change to the file since, so no further than its end.
    const { doc } = this.#viewOf(kept.side).state;
    const line = doc.lineAt(Math.min(kept.pos, doc.length)).number;
    return { at: this.#spot(this.#placeAt(kept.side, line)), offset: -kept.offset };
  }

  /** The scroll now, and how much of it the view, its editors and the spacer pass made themselves. */
  #scrollNow(): { scroll: number; own: number } {
    return { scroll: this.dom.scrollTop, own: this.#ownScroll + this.#aligner.kept };
  }

  /**
   * Puts the line the view holds where it goes now, if it isn't settled there yet, as input comes.
   * A `wheel` may have scrolled the box before the view hears of it: the line goes as far from its
   * place as that took it.
   */
  #settleHeld(wheel: boolean): void {
    const held = this.#holding;
    if (!held || this.#holdEnds !== Infinity) return;
    const now = this.#scrollNow();
    const { scroll, own } = this.#heldFrom;
    const scrolled = wheel ? now.scroll - scroll - (now.own - own) : 0;
    this.#putBack(held);
    if (scrolled !== 0) this.dom.scrollTop += scrolled;
  }

  /**
   * Puts the line `#hold` holds, `top`, where it goes before the frame is drawn, as after a change
   * of layout, or from far away: the editors measure what they now draw, the sides line up, and the
   * scroll takes what the line moved, again as what comes on screen is measured. The hold keeps it
   * there after.
   */
  #putBack(top: Viewport): void {
    const found = this.#atOf(top.at);
    if (!found) return;
    const split = this.#pane === 'split';
    const pane: Pane = split ? found.place.side : 'inline';
    const view = this.#viewOf(pane);
    for (let tries = 0; tries < 3; tries += 1) {
      for (const each of this.#panes()) {
        this.#viewOf(each).requestMeasure();
        this.#viewOf(each).lineBlockAtHeight(0);
      }
      if (split) this.#aligner.run();
      const moved = this.#lineTop(pane, view, found.place) - this.#heldAt(top.at);
      if (Math.abs(moved) < 0.5) return;
      if (this.#jumped) this.#makeRoom(moved);
      this.#scrollBy(moved);
    }
  }

  /** Draws `layout`'s editors, and hides the other's, with the edge and the boxes as it has them. */
  #drawLayout(layout: DiffLayout): void {
    if (layout === 'inline' && !this.#inline) this.#makeInline();
    this.#pane = layout;
    if (layout === 'inline') this.#aligner.paused = true;
    const showing = this.#panes().map((pane) => this.#viewOf(pane));
    const hidden = this.#editors().filter((view) => !showing.includes(view));
    for (const view of hidden) view.dom.hidden = true;
    for (const view of showing) view.dom.hidden = false;
    // A box or a thread is one element: it leaves the editor out of sight before one shown draws it,
    // which gives it back the focus it had.
    for (const view of hidden) cover(view);
    uncover(showing);
    if (layout === 'split') this.#aligner.paused = false;
    this.#reach();
    this.#drawSeam();
    this.#moveBoxes();
    this.#findAgain();
  }

  /**
   * How far over the old side the new one's headers reach, for what they say to start where the old
   * side's code does. It's set on each header, not on the view, whose every line would take it on.
   */
  readonly #reachHeads = {
    read: (): number | undefined => {
      if (this.#pane !== 'split' || this.dom.clientWidth === 0) return undefined;
      const [from, to] = [this.views.old, this.views.new].map(
        ({ contentDOM }) => contentDOM.getBoundingClientRect().left,
      );
      return to! - from!;
    },
    write: (reach: number | undefined): void => {
      if (reach === undefined || reach === this.#headers.reach) return;
      this.#headers.reach = reach;
      for (const head of this.views.new.contentDOM.querySelectorAll('.lo-diffhead')) {
        reachHeader(head, reach);
      }
    },
  };

  /**
   * Side by side, where a side is narrower than a comment box may be (`BOX_FLOOR`), every box on
   * that side takes both sides: it reaches over the other side, where the room kept for it is, and
   * over the gutters between (`view.css`). Each side is measured by its own width, as the edge
   * between them leaves it, and how far a box reaches each way as the view changes width or layout,
   * or the edge moves. A view out of sight keeps what it had.
   */
  #reach(): void {
    if (this.dom.clientWidth === 0) return;
    this.#reachHeads.write(this.#reachHeads.read());
    const old = this.views.old.contentDOM.getBoundingClientRect();
    const now = this.views.new.contentDOM.getBoundingClientRect();
    const narrow = (side: DOMRect): boolean =>
      this.#pane === 'split' && side.width - 2 * UNDER_INSET < BOX_FLOOR;
    this.dom.classList.toggle('is-spanned-old', narrow(old));
    this.dom.classList.toggle('is-spanned-new', narrow(now));
    if (!narrow(old) && !narrow(now)) return;
    const start = this.dom.getBoundingClientRect().left + this.dom.clientLeft;
    const end = start + this.dom.clientWidth;
    this.dom.style.setProperty('--lo-reach-new', `${Math.max(0, now.left - start)}px`);
    this.dom.style.setProperty('--lo-reach-old', `${Math.max(0, end - old.right)}px`);
  }

  // The edge between the sides -----------------------------------------------------------------

  /**
   * Draws the old side at `share` of the width, or half with none, as a drag or what's kept has it:
   * the stylesheet sizes both sides from it (`--lo-side-old`), and the boxes and the edge follow.
   * The `+` goes, as on a scroll: the gutter it's over moves.
   */
  #drawSides(share: number | undefined): void {
    this.#plus.hide();
    this.#shownSides = share;
    if (share === undefined) this.dom.style.removeProperty('--lo-sides');
    else this.dom.style.setProperty('--lo-sides', String(share));
    this.#reach();
    this.#drawSeam();
  }

  /**
   * Changes the sides' widths with `change`, side by side and in sight, holding the first line
   * under the pinned header where it is while they wrap anew: the spacer pass keeps it there as it
   * lines the rows up, before the frame is drawn, and lets go once that frame is drawn.
   */
  #resizeSides(change: () => void): void {
    if (this.#pane !== 'split' || this.dom.clientWidth === 0) {
      change();
      return;
    }
    this.#aligner.holdUnder(this.#pinBelow());
    change();
    this.#releaseHold();
  }

  /**
   * Lets go of a hold on the line under the pinned header once the frame to come is drawn: its
   * pass, and whatever grows or shrinks as it wraps anew, as a comment box, keep the line where it
   * is. A frame's own callbacks run before its pass, so letting go in the first would be too soon.
   */
  #releaseHold(): void {
    requestAnimationFrame(() => requestAnimationFrame(() => this.#aligner.release()));
  }

  /** How far under the top of the screen the code starts: under the pinned header, while one is. */
  #pinBelow(): number {
    return this.#pin.dom.hidden ? 0 : HEADER_HEIGHT;
  }

  /**
   * Shows the edge between the sides where they have one: side by side and in sight, at least
   * twice the narrowest a side is drawn. It reaches the view's foot, and says where it is to a
   * screen reader, and at a limit, by its cursor, which way it can go.
   */
  #drawSeam(): void {
    const room = this.dom.clientWidth;
    const shown = this.#pane === 'split' && room > 0 ? fitSides(this.#shownSides, room) : undefined;
    const edge = shown?.edge;
    this.#seam.hidden = edge === undefined;
    if (shown && edge) {
      const grip = this.#grip;
      grip.style.setProperty('--lo-seam-h', `${this.dom.clientHeight}px`);
      grip.setAttribute('aria-valuenow', String(Math.round(shown.old)));
      grip.setAttribute('aria-valuemin', String(Math.round(edge.min)));
      grip.setAttribute('aria-valuemax', String(Math.round(edge.max)));
      const at = limitOf(shown.old, edge);
      if (at === undefined) delete grip.dataset.at;
      else grip.dataset.at = at;
    }
    // The edge moved, or went, under a pointer at rest.
    this.#hoverSeam();
  }

  /**
   * A press in the view, heard before anything under it hears it: on the edge between the sides,
   * over code, it's the edge's, and drags it, as every edge does (`dragEdge`), the old side
   * following the pointer in each frame within its limits, the first line under the pinned header
   * held where it is throughout. Let go somewhere new, the share is kept; anything else puts back
   * what was there. Anywhere else, what's drawn there gets the press, as if the edge weren't there,
   * so nothing that arrived under a pointer at rest ever loses one to it.
   */
  readonly #pressSeam = (event: PointerEvent): void => {
    this.#pointer = { x: event.clientX, y: event.clientY, buttons: event.buttons };
    const on =
      event.button === 0 &&
      !this.#seamDrag &&
      this.#pane === 'split' &&
      this.#onSeam(event.clientX, event.clientY);
    this.#seamPressed = on;
    // The width at the press, which the drag's shares are of: a view hidden during it is 0 wide.
    const room = this.dom.clientWidth;
    const start = fitSides(this.#sides, room);
    const range = start.edge;
    if (!on || !range) return;
    event.stopPropagation();
    this.#aligner.holdUnder(this.#pinBelow());
    const done = (): void => {
      this.#seamDrag = undefined;
      this.#releaseHold();
      this.#hoverSeam();
    };
    this.#seamDrag = dragEdge(this.#grip, event, {
      from: start.old,
      range: () => range,
      grows: 'end',
      onDrag: (width) => this.#drawSides(width / room),
      onEnd: (width) => {
        done();
        const share = shareOf(width, room);
        this.#sides = share;
        this.#drawSides(share);
        this.#on.sides?.(share);
      },
      onCancel: () => {
        done();
        this.#drawSides(this.#sides);
      },
    });
    if (!this.#seamDrag) this.#aligner.release();
  };

  /**
   * A click whose press was the edge's: nothing under it hears it. A key's click, or a script's,
   * had no press, and goes where it's sent: on a focused button in a thread or a box.
   */
  readonly #clickSeam = (event: MouseEvent): void => {
    if (this.#seamPressed && event.detail > 0) event.stopPropagation();
  };

  /** A double-click on the edge between the sides: even again, kept so. Nothing under it hears it. */
  readonly #resetSeam = (event: MouseEvent): void => {
    if (!this.#seamPressed) return;
    event.stopPropagation();
    event.preventDefault();
    if (this.#sides === undefined && this.#shownSides === undefined) return;
    this.#sides = undefined;
    this.#resizeSides(() => this.#drawSides(undefined));
    this.#on.sides?.(undefined);
  };

  /** The pointer moved over the view, or let go of a button there. */
  readonly #followSeam = (event: PointerEvent): void => {
    this.#pointer = { x: event.clientX, y: event.clientY, buttons: event.buttons };
    this.#hoverSeam();
  };

  readonly #leaveSeam = (): void => {
    this.#pointer = undefined;
    this.#hoverSeam();
  };

  /** The code scrolled under a pointer at rest: the edge may be under it now, or not. */
  readonly #seamScrolled = (): void => {
    if (this.#pointer) this.#hoverSeam();
  };

  /**
   * Draws the edge between the sides under the pointer, and its cursor over whatever is under it,
   * while the pointer is on it over code, no button held; or neither. A drag under way draws its
   * own, and a button held for anything else, as a text selection is dragged across, keeps it from
   * the edge.
   */
  #hoverSeam(): void {
    if (resizing(this.dom.ownerDocument)) return;
    const at = this.#pointer;
    const near = at !== undefined && at.buttons === 0 && this.#onSeam(at.x, at.y);
    this.#grip.classList.toggle('is-near', near);
    const limit = this.#grip.dataset.at;
    if (!near) delete this.dom.dataset.loSeam;
    else this.dom.dataset.loSeam = limit === 'min' ? 'e' : limit === 'max' ? 'w' : 'col';
  }

  /**
   * Whether `x`, `y` is on the edge between the sides, where it's shown: within its grip, centred
   * on it, from under the pinned header to the view's foot, and over code, its line numbers or the
   * room between rows, and nothing else drawn there.
   */
  #onSeam(x: number, y: number): boolean {
    if (this.#seam.hidden || this.#pane !== 'split') return false;
    const grip = this.#grip.getBoundingClientRect();
    const half = this.#seamReach();
    if (x < grip.left - half || x >= grip.left + half || y < grip.top || y >= grip.bottom) {
      return false;
    }
    return this.#keeperUnder(x, y) === undefined;
  }

  /** How far either side of the edge between the sides its grip reaches, in pixels. */
  #seamReach(): number {
    this.#gripHalf ??=
      parseFloat(getComputedStyle(this.#grip).getPropertyValue('--lo-splitter-w')) / 2 || 4;
    return this.#gripHalf;
  }

  /**
   * What keeps the pointer from the edge between the sides at `x`, `y`, drawn under it: a control,
   * or the block it's in, as a file's header, the row under it, a fold, a note, a thread, a box or a
   * lane's mark; none over code, its line numbers or the room between rows.
   */
  #keeperUnder(x: number, y: number): Element | undefined {
    const under = this.dom.ownerDocument
      .elementsFromPoint(x, y)
      .find((each) => each !== this.#grip);
    if (!under) return undefined;
    const control = under.closest('button, a[href], [role="button"]');
    if (control && this.dom.contains(control)) return control;
    if (under.closest('.cm-line') || under.matches(UNDER_CODE)) return undefined;
    return under.closest('.cm-content > *, .cm-gutter, .lo-diffview > *') ?? under;
  }

  /**
   * Moves the cursor in `pane` to document line `line`, gives it focus and brings it on screen, by
   * the least scroll, as a jump from line `from` of `start`.
   */
  #moveTo(pane: Pane, line: number, from: number, start: Pane = pane): void {
    // A jump of its own: what was held at the top, or put there by a jump before, isn't any more.
    this.#holding = undefined;
    this.#jumped = undefined;
    this.#dropWaits();
    this.#short = undefined;
    const view = this.#viewOf(pane);
    const before = this.#placeAt(start, from);
    this.#aligner.follow();
    view.focus();
    view.dispatch({ selection: { anchor: view.state.doc.line(line).from }, scrollIntoView: true });
    this.#on.jumped(this.#spot(before), this.#spot(this.#placeAt(pane, line)));
  }

  // Files ------------------------------------------------------------------------------------

  /** The index of the file the caller calls `id`. */
  #fileOf(id: string): number {
    const file = this.#index.get(id);
    if (file === undefined) throw new Error(`There’s no file ${id} in the view.`);
    return file;
  }

  /** A line as the caller sees it. */
  #outward(at: At, column?: number): Place {
    const place: Place = { file: this.#ids[at.file]!, side: at.side, line: at.line };
    if (column !== undefined) place.column = column;
    return place;
  }

  /** Where the cursor is, as the caller sees it: a line, or a header. */
  #spot(at: At, column?: number): Spot {
    if (at.line === 0) return { kind: 'header', file: this.#ids[at.file]!, side: at.side };
    return { kind: 'line', at: this.#outward(at, column) };
  }

  /** A file's header, on the side the cursor was last on. */
  #headerOf(file: number): At {
    return { file, side: this.#lastSide, line: 0 };
  }

  #noteOf(file: number): FileNote | undefined {
    const { skipped } = this.#files[file]!;
    if (this.#coming.has(file)) return this.#closed.has(file) ? 'closed' : 'loading';
    if (this.#loading.has(file)) return this.#rereading.has(file) ? 'loading' : 'showing';
    if (this.#failed.has(file)) return 'failed';
    if (skipped === 'binary') return 'binary';
    if (skipped === 'empty') return 'empty';
    if (!this.#loaded.has(file)) return 'too-large';
    if (!this.#diffs[file]) return 'pending';
    if (this.#closed.has(file)) return 'closed';
    return undefined;
  }

  #rowsOf(file: number): FileRows {
    this.#folds[file] = undefined;
    this.#uncoverShown(file);
    const lines = this.#layout.files[file]!;
    const diff = this.#diffs[file];
    // A file opened whole opens the runs it comes to have.
    if (diff && this.#whole.has(file)) {
      const keep = this.#keep[file]!;
      this.#open[file] = wholeOpen(this.#open[file]!, diff, keep, this.#gaps[file]!);
    }
    return fileRows(
      lines.old,
      lines.new,
      diff && !this.#noteOf(file)
        ? {
            kind: 'diff',
            diff,
            keep: this.#keep[file],
            open: this.#open[file],
            gaps: this.#gaps[file],
          }
        : { kind: 'collapsed' },
    );
  }

  /**
   * Keeps shown the lines a file's threads, comment boxes, notes and peeks are under, but for
   * threads in a fold that stays closed (`#covered`).
   */
  #keepAt(file: number): void {
    const keep = {
      old: new Set([
        ...this.#boxLines[file]!.old,
        ...this.#noteLines[file]!.old,
        ...this.#peekLines[file]!.old,
      ]),
      new: new Set([
        ...this.#boxLines[file]!.new,
        ...this.#noteLines[file]!.new,
        ...this.#peekLines[file]!.new,
      ]),
    };
    for (const [key, threads] of this.#threads[file]!) {
      const { side, line } = placeOf(threads[0]!.at);
      if (line > 0 && !this.#covered.has(waitKey(file, key))) keep[side].add(line);
    }
    // Beside lines, the popover's comment box's line, as a box's in the flow.
    const popped = this.#beside.boxPlace;
    if (popped?.file === file && popped.line > 0) keep[popped.side].add(popped.line);
    this.#keep[file] = keep;
  }

  /**
   * The file's threads, and the comment boxes, notes and peek shown in it, by the line they're
   * under.
   */
  #viewThreads(file: number): ViewThread[] {
    const byPlace = new Map<string, ViewThread>();
    // Beside lines, no thread is drawn in the flow.
    const drawn = this.#mode === 'between' ? this.#threads[file]! : [];
    for (const [key, threads] of drawn) {
      if (this.#covered.has(waitKey(file, key))) continue;
      const { side, line } = placeOf(threads[0]!.at);
      const hosts = threads.flatMap((thread) => this.#hosts.get(thread.id) ?? []);
      const id = placeKey({ file, side, line });
      byPlace.set(key, { id, side, line, threads: hosts, drawing: this.#drawing });
    }
    const boxes = [
      ...[...this.#rooms.values()].map(({ place, room }) => ({ place, box: room })),
      ...this.#boxes.values(),
    ];
    for (const { box, place } of boxes) {
      // One whose bracket's end is dragged steps aside meanwhile, its room with it.
      if (place.file !== file || box === this.#aside) continue;
      const { side, line } = place;
      const key = `${side}:${line}`;
      const shown = byPlace.get(key) ?? { id: placeKey(place), side, line, threads: [] };
      const under = [...(shown.boxes ?? []), box];
      byPlace.set(key, { ...shown, boxes: under, drawing: this.#drawing });
    }
    // Between lines, each open note's card, after the line's threads.
    this.#dropCards();
    for (const note of this.#mode === 'between' ? this.#openInOrder() : []) {
      const { shown: mark } = note;
      const { side, line } = mark;
      if (mark.file !== file || !this.#drawable(mark)) continue;
      const card = this.#cardOf(note);
      if (!card) continue;
      const key = `${side}:${line}`;
      const shown = byPlace.get(key) ?? {
        id: placeKey({ file, side, line }),
        side,
        line,
        threads: [],
      };
      const notes = [...(shown.notes ?? []), card];
      byPlace.set(key, { ...shown, notes, drawing: this.#drawing });
    }
    const peek = this.#peek;
    if (peek?.place.file === file && this.#drawable(peek.place)) {
      const { side, line } = peek.place;
      const key = `${side}:${line}`;
      const shown = byPlace.get(key) ?? { id: placeKey(peek.place), side, line, threads: [] };
      byPlace.set(key, { ...shown, peek: peek.block, drawing: this.#drawing });
    }
    return [...byPlace.values()];
  }

  /**
   * What the note of overview mark `mark` shows, and where: under its last line, or its side's last
   * where it runs past it, as its ball is.
   */
  #shownOf(mark: OverviewAt): NoteShown {
    const { file, side, from, to, words, block, label, text, draw } = mark;
    const line = this.#noteSpan(mark)?.end.line ?? to;
    return { file, side, from, line, words, block, label, text, draw };
  }

  /** A note as the caller draws it, by its key: what `shown` shows. */
  #noteView(key: string, shown: NoteShown): NoteView {
    const { file, side, from, line: to, block, label, text, draw } = shown;
    return { key, at: { file: this.#ids[file]!, side, from, to }, block, label, text, draw };
  }

  /**
   * What a screen reader calls the notes `keys` names, which end on one line: by the lines of the
   * one that starts first, which take in the others'.
   */
  #notesName(keys: readonly string[]): string {
    let first: OverviewAt | undefined;
    for (const key of keys) {
      const mark = this.#markKeys.get(key);
      if (mark && (!first || mark.from < first.from)) first = mark;
    }
    return notesName(keys.length, first?.words ?? '');
  }

  /**
   * Between lines, the card of the open note `note`: made as it's first drawn, and given what it
   * shows now after that. Its collapse closes it, focus going to its line if it was in it.
   */
  #cardOf(note: OpenNote): NoteCard | undefined {
    const render = this.#renderNotes;
    if (!render) return undefined;
    const { key, shown } = note;
    const view = this.#noteView(key, shown);
    const label = notesName(1, shown.words);
    let card = this.#cards.get(key);
    if (card) {
      card.give(view, label);
      return card;
    }
    card = new NoteCard(view, label, render, () => {
      const open = this.#notes.find((each) => each.key === key);
      if (!open) return;
      const had = this.#cards.get(key)?.dom.contains(this.dom.ownerDocument.activeElement);
      this.#closeNotes([open]);
      if (had)
        this.#focusLine({ file: open.shown.file, side: open.shown.side, line: open.shown.line });
    });
    this.#cards.set(key, card);
    return card;
  }

  /** The cards of notes no longer open go. */
  #dropCards(): void {
    for (const [key, card] of this.#cards) {
      if (this.#mode === 'between' && this.#notes.some((note) => note.key === key)) continue;
      card.destroy();
      this.#cards.delete(key);
      if (this.#keyedCard === card) this.#keyedCard = undefined;
    }
  }

  /** The moved code with an end in file `file`. */
  #movesIn(file: number): MovedBlock[] {
    return this.#moves.filter((move) => move.from.file === file || move.to.file === file);
  }

  /** What a file's decorations need in any document. */
  #base(file: number) {
    return {
      index: file,
      file: this.#files[file]!,
      diff: this.#diffs[file],
      moves: this.#movesIn(file),
      threads: this.#viewThreads(file),
      arrived: this.#arrivedIn(file),
      covered: { threads: this.#coveredIn(file), waits: this.#mode === 'between' },
      keep: this.#keep[file]!,
      open: this.#open[file]!,
      gaps: this.#gaps[file]!,
      filled: this.#later.has(file),
      note: this.#noteOf(file),
      draw: this.#draw,
      headers: this.#headers,
      problem: this.#problemOf(file),
      tones: this.#beside.tones,
      fileThreads: this.#beside.headerThreads(file),
    };
  }

  /**
   * File `file`'s `Problem` as its header draws it: the element the caller drew it in, and when it
   * must be drawn again, to move it into the editor showing.
   */
  #problemOf(file: number): HeaderProblem | undefined {
    const held = this.#problems.get(file);
    return held && { dom: held.dom, drawing: this.#drawing };
  }

  /**
   * File `file`'s `Problem`: its lines that couldn't be read, or else what its header has, such as
   * a refused "Mark viewed".
   */
  #problemFor(file: number): FileProblem | undefined {
    const { path, header } = this.#files[file]!;
    const failed = this.#failed.get(file);
    if (!failed) return header.problem;
    const name = path.slice(path.lastIndexOf('/') + 1);
    // What was said goes behind Details, unless it's the reason itself.
    const { reason, details } = failed;
    return {
      title: `Couldn’t read ${name}`,
      reason,
      details: details === reason ? undefined : details,
      command: viewControls.toggle,
    };
  }

  /**
   * Has the caller draw file `file`'s `Problem` as it now is, in an element made the first time
   * and kept until the file has none, or takes it down then.
   */
  #takeProblem(file: number): void {
    const problem = this.#problemFor(file);
    const held = this.#problems.get(file);
    const render = this.#renderProblem;
    if (!problem || !render) {
      if (!held) return;
      this.#problems.delete(file);
      held.dom.remove();
      held.content.destroy();
      return;
    }
    if (held) {
      if (sameProblem(held.problem, problem)) return;
      held.problem = problem;
      held.content.update(problem);
      return;
    }
    const dom = document.createElement('div');
    dom.className = 'lo-filerow lo-fileproblem';
    const content = render(dom, problem, this.#ids[file]!);
    this.#problems.set(file, { dom, content, problem });
  }

  /** Has the caller draw a thread, the first time it's drawn. */
  readonly #draw = (host: ThreadHost): void => this.#hosts.draw(host);

  #blocks(side: Side, file: number, doc = this.views[side].state.doc): Range<Decoration>[] {
    const lines = this.#layout.files[file]!;
    return fileBlocks({
      ...this.#base(file),
      side,
      lines: lines[side],
      doc,
      sizes: this.#sizes[side],
    });
  }

  #inlineBlocks(file: number, doc = this.#inline!.view.state.doc): Range<Decoration>[] {
    const inline = this.#inline!;
    return inlineBlocks({
      ...this.#base(file),
      lines: inline.layout.files[file]!,
      inline: inline.layout.lines[file],
      doc,
      sizes: inline.sizes,
    });
  }

  /** The marks on document lines `first` to `last` of `side`, their numbers, and each row's key. */
  #marks(side: Side, doc: Text, first: number, last: number): Range<Decoration>[] {
    const out: Range<Decoration>[] = [];
    for (let line = first; line <= last; line++) out.push(lineKey(line).range(doc.line(line).from));
    const layout = this.#layout;
    for (let file = layout.fileAt(side, first); file < layout.files.length; file++) {
      const lines = layout.files[file]![side];
      if (lines.header > last) break;
      if (lines.count === 0 || this.#noteOf(file)) continue;
      const from = Math.max(1, first - lines.header);
      const to = Math.min(lines.count, last - lines.header);
      if (from > to) continue;
      const marks = fileMarks(
        {
          index: file,
          diff: this.#diffs[file],
          moves: this.#movesIn(file),
          side,
          lineFrom: (number) => doc.line(lines.header + number).from,
        },
        from,
        to,
      );
      // One by one: an editor out of sight can take all of a long file as drawn, more lines than a
      // call takes arguments.
      for (const mark of marks) out.push(mark);
      const hints = hintRanges(this.#hints.get(file)?.[side], from, to, (number, column) =>
        columnAt(doc, lines.header + number, column),
      );
      for (const hint of hints) out.push(hint);
      const rows = this.#rows[file]!;
      const firsts = side === 'old' ? rows.oldFirst : rows.newFirst;
      const others = side === 'old' ? rows.newFirst : rows.oldFirst;
      for (let row = rowFrom(firsts, lines.header + from); row < firsts.length; row++) {
        const line = firsts[row]!;
        if (line > lines.header + to) break;
        if (line === -1 || others[row] === -1 || rows.collapsed[row]) continue;
        out.push(rowKey(`p:${file}:${row}`).range(doc.line(line).from));
      }
    }
    return out;
  }

  /** The marks on lines `first` to `last` of the inline document, both sides' lines in turn. */
  #inlineMarks(doc: Text, first: number, last: number): Range<Decoration>[] {
    const out: Range<Decoration>[] = [];
    const layout = this.#inline?.layout;
    if (!layout) return out;
    for (let file = layout.fileAt(first); file < layout.files.length; file++) {
      const { header, count } = layout.files[file]!;
      if (header > last) break;
      const lines = layout.lines[file];
      if (!lines || count === 0 || this.#noteOf(file)) continue;
      const from = Math.max(1, first - header);
      const to = Math.min(count, last - header);
      for (const side of ['old', 'new'] as const) {
        const numbers = side === 'old' ? lines.old : lines.new;
        const at = side === 'old' ? lines.ofOld : lines.ofNew;
        let low = Infinity;
        let high = -Infinity;
        for (let index = from; index <= to; index++) {
          const number = numbers[index - 1]!;
          if (number === 0) continue;
          low = Math.min(low, number);
          high = Math.max(high, number);
        }
        if (low > high) continue;
        const marks = fileMarks(
          {
            index: file,
            diff: this.#diffs[file],
            moves: this.#movesIn(file),
            side,
            lineFrom: (number) => doc.line(header + at[number]!).from,
          },
          low,
          high,
        );
        // One by one, as for a side alone.
        for (const mark of marks) out.push(mark);
        const hints = hintRanges(this.#hints.get(file)?.[side], low, high, (number, column) =>
          columnAt(doc, header + at[number]!, column),
        );
        for (const hint of hints) out.push(hint);
      }
    }
    return out;
  }

  /** Draws a file again, as {@link #refreshAll} does several. */
  #refresh(
    file: number,
    more: StateEffect<unknown>[] = [],
    swaps: Partial<Record<Pane, readonly Transaction[]>> = {},
  ): void {
    this.#refreshAll([file], more, swaps);
  }

  /**
   * Draws files again in every document, all in one update of each editor, however many they are,
   * with the effects `more` alongside. `swaps`, each editor's changes to the files' lines, if they
   * changed, is drawn in the same update of that editor. Their notes held as they were, which they
   * no longer draw, change first.
   */
  #refreshAll(
    files: readonly number[],
    more: StateEffect<unknown>[] = [],
    swaps: Partial<Record<Pane, readonly Transaction[]>> = {},
  ): void {
    if (files.length === 0) return;
    for (const file of files) this.#settleUndrawn(file);
    const marker = this.#markerWithFocus();
    for (const file of files) this.#rows[file] = this.#rowsOf(file);
    // Their threads' marks, where they changed or their lines did, in each editor's lane.
    const swapped = Object.values(swaps).some((swap) => swap?.length);
    const lanes = files.filter(
      (file) => this.#laneDirty.delete(file) || (swapped && this.#hasMarks(file)),
    );
    // A comment box is one element, which the last editor to draw it takes: the one showing.
    const showing = this.#panes();
    const panes = this.#lanePanes().filter((pane) => !showing.includes(pane));
    for (const pane of [...panes, ...showing]) {
      const view = this.#viewOf(pane);
      const swap = swaps[pane] ?? [];
      const state = swap.at(-1)?.state ?? view.state;
      const { doc } = state;
      const drawn = state.update({
        effects: [
          ...files.map((file) =>
            setFile.of({
              file,
              ...this.#fileSpan(pane, file, doc),
              decorations:
                pane === 'inline' ? this.#inlineBlocks(file, doc) : this.#blocks(pane, file, doc),
            }),
          ),
          ...more,
          marksChanged.of(null),
          ...(lanes.length > 0 ? this.#lanesOf(pane, lanes, doc) : []),
        ],
      });
      view.dispatch([...swap, drawn]);
    }
    // A new thread's marker that had focus went as its thread came: the cursor goes to its line,
    // with focus, so focus doesn't fall to the page.
    if (marker && !marker.dom.isConnected) {
      const { doc } = marker.view.state;
      marker.view.dispatch({
        selection: { anchor: doc.line(Math.min(marker.line, doc.lines)).from },
      });
      marker.view.focus();
    }
    // Its lines may have changed under what's lit, whose rows are lit again where they are now.
    this.#relight();
    // Closed over the cursor, or opened again, its header is where the cursor shows, or no longer. With
    // focus in the popover, that's said once it's back in the code.
    if (files.includes(this.#cursorAt().file) && !this.#beside.hasFocus()) this.#markKeyed();
    this.#findAgain();
    this.#aligner.schedule();
  }

  /** A new thread's marker in one of the editors, if it has focus, with its editor and its line. */
  #markerWithFocus(): { dom: HTMLElement; view: EditorView; line: number } | undefined {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !active.classList.contains('lo-arrived')) {
      return undefined;
    }
    const view = this.#editors().find((each) => each.dom.contains(active));
    if (!view) return undefined;
    return { dom: active, view, line: view.state.doc.lineAt(view.posAtDOM(active)).number };
  }

  /**
   * Draws the files with threads, comment boxes, a peek, a note's card or a `Problem` again, so
   * the editors showing take them.
   */
  #moveBoxes(): void {
    this.#drawing++;
    const files = new Set(
      [...this.#boxes.values(), ...this.#rooms.values(), ...(this.#peek ? [this.#peek] : [])].map(
        ({ place }) => place.file,
      ),
    );
    this.#threads.forEach((byPlace, file) => {
      if (byPlace.size > 0) files.add(file);
    });
    for (const file of this.#problems.keys()) files.add(file);
    // A note's card between lines, alone under its line or not.
    for (const note of this.#notes) files.add(note.shown.file);
    this.#refreshAll([...files]);
  }

  /**
   * Puts files' lines in the documents, all in one update of each editor: a file on its way or kept
   * out, or the whole of one in place of what it showed, at the same place. When a file's new lines
   * have every old one at the same place, gaps aside, with any more after them, only the lines that
   * differ change, so the cursor keeps its line and the scroll its anchor; otherwise they're all
   * replaced, and the cursor goes to the line with the text it was on. A file's `diff`, when given,
   * is shown with its new lines at once; without it, a shown file keeps its diff only while its
   * lines outside its gaps stay as they were, and as many. Highlighting not given comes again.
   */
  setLines(given: readonly BroughtFile[]): void {
    // From the last file up, so where each starts in the documents is where the layout has it
    // still.
    const files = given
      .map((each) => ({ ...each, file: this.#fileOf(each.id) }))
      .toSorted((a, b) => b.file - a.file);
    if (files.length === 0) return;
    const grew = new Map<number, { old: number; new: number }>();
    // The lines change under the editors: what the cursor is on is said once they settle.
    this.#quiet++;
    try {
      // Each editor takes its new lines with their decorations in one update, which draws once.
      const swaps: Record<Pane, Transaction[]> = { old: [], new: [], inline: [] };
      /** What editor `pane` holds once it has the files brought in so far. */
      const stateOf = (pane: Pane): EditorState =>
        swaps[pane].at(-1)?.state ?? this.#viewOf(pane).state;
      for (const { file, lines, diff, tokens, gaps = [] } of files) {
        const shown = this.#loaded.has(file);
        const before = this.#lines[file]!;
        const had = this.#gaps[file]!;
        const fits = {
          old: fitsInPlace(before.old, lines.old, (index) => isGapLine(had, 'old', index + 1)),
          new: fitsInPlace(before.new, lines.new, (index) => isGapLine(had, 'new', index + 1)),
        };
        this.#loaded.add(file);
        this.#coming.delete(file);
        this.#loading.delete(file);
        this.#rereading.delete(file);
        this.#failed.delete(file);
        this.#takeProblem(file);
        this.#gaps[file] = gaps;
        this.#later.delete(file);
        this.#lines[file] = lines;
        if (diff) this.#diffs[file] = diff;
        // Its diff is of other lines, or of fewer: the file waits for its new one.
        else if (shown && !(fits.old && fits.new && sameCounts(before, lines))) {
          this.#diffs[file] = undefined;
        }
        // Offsets into the old text are none of the new's, which comes with its own, or takes them
        // with `setTokens`. Those that came before a kept-out file's lines are of these.
        const triples = tokens ?? (shown ? {} : this.#triples[file]!);
        this.#triples[file] = { ...triples };
        this.#tokens[file] = {
          old: triples.old && { tokens: triples.old, starts: lineStarts(lines.old) },
          new: triples.new && { tokens: triples.new, starts: lineStarts(lines.new) },
        };
        for (const side of ['old', 'new'] as const) {
          const { header } = this.#layout.files[file]![side];
          swaps[side].push(
            ...swapping(stateOf(side), header, before[side], lines[side], fits[side]),
          );
        }
        if (this.#inline) {
          swaps.inline.push(...this.#replaceInline(file, stateOf('inline'), had));
        }
        grew.set(file, {
          old: lines.old.length - before.old.length,
          new: lines.new.length - before.new.length,
        });
      }
      this.#layout.setCounts(
        files.map(({ file, lines }) => ({
          file,
          old: lines.old.length,
          new: lines.new.length,
        })),
      );
      // Every file after one has moved by as many lines as it grew.
      let old = 0;
      let added = 0;
      for (let index = files.at(-1)!.file; index < this.#rows.length; index++) {
        const by = grew.get(index);
        if (by) {
          old += by.old;
          added += by.new;
        } else if (old !== 0 || added !== 0) {
          this.#rows[index] = shiftRows(this.#rows[index]!, old, added);
        }
      }
      this.#refreshAll(
        files.map(({ file }) => file),
        [tokensChanged.of(null)],
        swaps,
      );
    } finally {
      this.#quiet--;
    }
    this.#goAimed([...grew.keys()]);
    this.#searchOn([...grew.keys()]);
    const pane = this.#activePane();
    if (this.#viewOf(pane).hasFocus) this.#tell(pane);
  }

  /**
   * The change that gives the inline document, as `state` has it, file `file`'s lines from its diff
   * now, in place of those it had, whose placeholders were `gaps`' lines, for
   * {@link View.#refreshAll} to draw: the inline layout has them at once. A closed file that had
   * none gets them as it opens: until then a key that goes to its end stops at its header, not on a
   * line nobody sees.
   */
  #replaceInline(
    file: number,
    state: EditorState = this.#inline!.view.state,
    gaps: readonly Gap[] = this.#gaps[file]!,
  ): Transaction[] {
    const inline = this.#inline!;
    const had = inline.layout.lines[file];
    if (!had) return this.#closed.has(file) ? [] : this.#addInline(file, state);
    const diff = this.#diffs[file];
    const lines = this.#lines[file]!;
    const { header, count } = inline.layout.files[file]!;
    const was = state.doc.sliceString(state.doc.line(header).to, state.doc.line(header + count).to);
    const before = was === '' ? [] : was.slice(1).split('\n');
    if (diff && this.#loaded.has(file)) {
      const now = inlineLines(diff);
      const text = inlineText(now, lines.old, lines.new);
      // A row showed a placeholder if either of its lines was one.
      const placeholder = (row: number): boolean =>
        isGapLine(gaps, 'old', had.old[row]!) || isGapLine(gaps, 'new', had.new[row]!);
      const swap = swapping(state, header, before, text, fitsInPlace(before, text, placeholder));
      inline.layout.setLines(file, now);
      return swap;
    }
    // No diff to order them by: the file's inline lines go until it comes, the cursor kept on the
    // same file line if it was in the file.
    const head = state.selection.main.head;
    const line = state.doc.lineAt(head).number;
    const at = this.#fileAt('inline', line) === file ? this.#placeAt('inline', line) : undefined;
    const swap = swapping(state, header, before, [], true);
    inline.layout.clearLines(file);
    if (!at) return swap;
    const next = swap.at(-1)?.state ?? state;
    const anchor = next.doc.line(this.#docLine('inline', at)).from;
    return [...swap, next.update({ selection: { anchor } })];
  }

  // Jumps and folds --------------------------------------------------------------------------

  /** The file whose document line `line` in `pane` is in. */
  #fileAt(pane: Pane, line: number): number {
    return pane === 'inline' ? this.#inline!.layout.fileAt(line) : this.#layout.fileAt(pane, line);
  }

  /** The file line at document line `line` of `pane`, or the header's place (line 0). */
  #placeAt(pane: Pane, line: number): At {
    const file = this.#fileAt(pane, line);
    if (pane !== 'inline') return { file, side: pane, line: this.#layout.fileLine(pane, line) };
    const shown = this.#inline!.layout.lineAt(line);
    if (shown.new > 0) return { file, side: 'new', line: shown.new };
    if (shown.old > 0) return { file, side: 'old', line: shown.old };
    // A header, on both sides at once: the side the cursor was last on.
    return { file, side: this.#lastSide, line: 0 };
  }

  /** The document line of `place` in `pane`. */
  #docLine(pane: Pane, place: At): number {
    if (pane === 'inline') return this.#inline!.layout.docLine(place.file, place.side, place.line);
    const lines = this.#layout.files[place.file]!;
    const line = Math.min(place.line, lines[place.side].count);
    if (pane === place.side) return lines[pane].header + line;
    return this.#otherSideLine(place.side, lines[place.side].header + line);
  }

  #viewOf(pane: Pane): EditorView {
    return pane === 'inline' ? this.#inline!.view : this.views[pane];
  }

  /** The document line of file `file`'s header in `pane`. */
  #headerIn(pane: Pane, file: number): number {
    const { files } = this.#layout;
    return pane === 'inline' ? this.#inline!.layout.files[file]!.header : files[file]![pane].header;
  }

  /** The document lines `target` stops at in file `file` of `pane`, in order. */
  #stopsIn(pane: Pane, target: JumpTo, file: number): number[] {
    const header = this.#headerIn(pane, file);
    if (target === 'file') return [header];
    const diff = this.#diffs[file];
    if (!diff || this.#noteOf(file)) return [];
    const at = (side: Side, line: number): number => this.#docLine(pane, { file, side, line });
    if (target === 'change') {
      return diff.changes.map((change) => {
        if (pane === 'inline') {
          return change.old.end > change.old.start
            ? at('old', change.old.start)
            : at('new', change.new.start);
        }
        const count = pane === 'old' ? diff.oldLineCount : diff.newLineCount;
        const { start } = change[pane];
        return count === 0 ? header : at(pane, Math.min(start, count));
      });
    }
    return [];
  }

  /**
   * Goes into file `file`, which shows none of its lines, for a thread on one: the caller brings in
   * lines it kept out, and it opens if it's closed.
   */
  #enter(file: number): void {
    const id = this.#ids[file]!;
    this.#on.entering?.(id);
    this.setCollapsed(id, false);
  }

  /**
   * Goes into file `file` for a line of it the reader asked for: if it shows none, it opens, or, as
   * one too large to show unasked or that couldn't be read, loads, as `za` on it does.
   */
  #enterFor(file: number): void {
    const note = this.#noteOf(file);
    if (note === undefined) return;
    if (LOADS.has(note)) this.#toggleFile(file);
    else this.#enter(file);
  }

  /** Whether `]t` stops at a thread, as the caller says. */
  readonly #wantsStop = ({ id }: ThreadView): boolean => this.#on.stopsAt?.(id) ?? true;

  /** How many threads `]t` stops at are on lines of file `file`, drawn or not. */
  #stopsOnLines(file: number): number {
    let count = 0;
    for (const [key, threads] of this.#threads[file] ?? []) {
      if (key !== 'new:0') count += threads.filter(this.#wantsStop).length;
    }
    return count;
  }

  /**
   * Whether `]t` stops at a thread on a line of file `file`, drawn or not: with `from`, one after
   * that place in it, or before it going back, or any while its lines aren't in to tell.
   */
  #stopsPast(pane: Pane, file: number, forward: boolean, from?: At): boolean {
    if (from?.line === 0 && !forward) return false;
    // Inline, lines that aren't in the document yet are in the order they have side by side.
    const by = pane === 'inline' && !this.#inline?.layout.lines[file] ? 'new' : pane;
    const placed = from && from.line > 0 && this.#loaded.has(file);
    const line = placed ? this.#docLine(by, from) : undefined;
    for (const [key, threads] of this.#threads[file] ?? []) {
      if (key === 'new:0' || !threads.some(this.#wantsStop)) continue;
      if (line === undefined) return true;
      const past = this.#docLine(by, { file, ...placeOf(threads[0]!.at) }) - line;
      if (forward ? past > 0 : past < 0) return true;
      // Between lines, each of a line's threads is a stop.
      if (past === 0 && this.#mode === 'between' && threads.length > 1) return true;
    }
    return false;
  }

  /**
   * Each drawn thread of file `file` as a stop of `]t` in `pane`, in order: the file's threads at
   * its header, then each line's at its document line. Side by side, a thread under the other
   * column's line stops at the line beside it, after the line's own, so `]t` walks both columns'
   * threads in the file's order. Those the caller has it go `passed` are here too, so a thread that
   * becomes one while the cursor is on it is still where the next is counted from. A file that shows
   * none of its lines has only its own.
   */
  #threadStops(pane: Pane, file: number): { line: number; thread: string; passed: boolean }[] {
    const header = this.#headerIn(pane, file);
    const stops: { line: number; beside: boolean; thread: string; passed: boolean }[] = [];
    const wanted = this.#wantsStop;
    for (const [key, threads] of this.#threads[file] ?? []) {
      const { side, line } = placeOf(threads[0]!.at);
      // A file's threads are under its header, on either side, whatever its lines show.
      // Beside lines, a line's threads are one stop, as they open in one popover.
      const inOrder = listed(threads);
      const each = this.#mode === 'beside' ? [inOrder.find(wanted) ?? inOrder[0]!] : threads;
      if (key === 'new:0') {
        for (const thread of each) {
          stops.push({ line: header, beside: false, thread: thread.id, passed: !wanted(thread) });
        }
        continue;
      }
      if (line === 0 || !this.#diffs[file] || this.#noteOf(file)) continue;
      const at = this.#docLine(pane, { file, side, line });
      const beside = pane !== 'inline' && side !== pane;
      for (const thread of each) {
        stops.push({ line: at, beside, thread: thread.id, passed: !wanted(thread) });
      }
    }
    return stops.toSorted((a, b) => a.line - b.line || Number(a.beside) - Number(b.beside));
  }

  /**
   * The document line `count` drawn threads after (or before) the one `]t` last went to, or with none,
   * line `line` of `pane`, the cursor's: each thread a stop of its own, which it lands on. Where a
   * line has more than one, the cursor stays there for the next of them. The cursor is at the thread
   * it landed on, or, on a line it didn't land on, at the line's first. Threads waiting on screen for
   * the reader's input come first, as this is it, so they count. A file closed on the way opens for
   * the threads in it, as the caller goes into it. One whose lines, with threads on them, are still
   * coming is as far as it goes, whatever's left of `count` (`#stopShort`), its own threads, at its
   * header, coming first on the way on. From `below`, all of the cursor's file is still to come.
   */
  #jumpThread(
    pane: Pane,
    forward: boolean,
    line: number,
    count: number,
    below: boolean,
  ): number | undefined {
    if (this.#waiting.size > 0) this.#settle(null);
    const files = this.#ids.length;
    const here = this.#walk ?? this.#cursorStop(pane, line);
    const under = below && this.#walk === undefined;
    let left = count;
    let found: { line: number; thread: string } | undefined;
    for (let file = here.file; file >= 0 && file < files; file += forward ? 1 : -1) {
      const elsewhere = under || file !== here.file;
      const enters =
        this.#noteOf(file) !== undefined &&
        this.#stopsPast(pane, file, forward, elsewhere ? undefined : here);
      if (enters) this.#enter(file);
      const coming = enters && this.#noteOf(file) === 'loading';
      if (coming && !forward) {
        this.#land(undefined);
        this.#walk = undefined;
        return this.#stopShort(pane, 'thread', forward, file, left, file === here.file);
      }
      const stops = this.#threadStops(pane, file);
      // Where it goes on from: the thread, or its line, where any others come again between lines,
      // either way, once it's gone.
      const own = elsewhere ? undefined : stops.find((stop) => stop.thread === here.thread);
      const at = own?.line ?? this.#docLine(pane, here);
      const onHere = stops.filter((stop) => stop.line === at);
      const gone = here.thread !== undefined && this.#mode === 'between';
      const all = forward ? -1 : onHere.length;
      const rank = own ? onHere.indexOf(own) : gone ? all : 0;
      if (!forward) stops.reverse();
      for (const stop of stops) {
        // Of the cursor's line's threads, those after the one it's at, or before it.
        const index =
          !elsewhere && stop.line === at
            ? onHere.findIndex((each) => each.thread === stop.thread)
            : -1;
        const past =
          elsewhere ||
          (index >= 0
            ? forward
              ? index > rank
              : index < rank
            : forward
              ? stop.line > at
              : stop.line < at);
        if (!past || stop.passed) continue;
        found = stop;
        if (--left === 0) break;
      }
      if (left === 0) break;
      if (!coming) continue;
      const header = this.#stopShort(pane, 'thread', forward, file, left, !elsewhere);
      // It lands on the last of the file's own threads it came to, or stays on the one it's on.
      if (found?.line === header) break;
      if (!elsewhere) return header;
      this.#land(undefined);
      this.#walk = undefined;
      return header;
    }
    if (found === undefined) return undefined;
    this.#uncoverThread(found.thread);
    const place = this.#placeAt(pane, found.line);
    const drawn = this.#drawnKey(place.file, found.thread);
    this.#land(drawn === undefined ? undefined : { ...place, thread: found.thread, drawn });
    this.#walk = { ...place, thread: found.thread };
    return found.line;
  }

  /** Where the cursor is as a stop of `]t`, on line `line` of `pane`, with the thread landed on there. */
  #cursorStop(pane: Pane, line: number): At & { thread?: string } {
    const here = this.#asSeen(this.#placeAt(pane, line));
    const landed = this.#landed;
    if (landed?.file !== here.file || landed.line !== here.line) return here;
    return here.line === 0 || landed.side === here.side ? { ...here, thread: landed.thread } : here;
  }

  /**
   * Each ball of file `file` as a stop of `] o` in `pane`, in order: its document line there, and
   * the last line of the notes that share it. Side by side, the older column stops at the row
   * beside it.
   */
  #noteStops(pane: Pane, file: number): { line: number; end: At }[] {
    const stops = new Map<number, At>();
    if (pane === 'inline' && !this.#inline?.layout.lines[file]) return [];
    for (const mark of this.#marked.get(file)?.new ?? []) {
      if (!this.#renderNotes || !this.#drawable(this.#shownOf(mark))) continue;
      const end = { file, side: mark.side, line: this.#shownOf(mark).line };
      const line = this.#docLine(pane, end);
      if (!stops.has(line)) stops.set(line, end);
    }
    return [...stops].map(([line, end]) => ({ line, end })).toSorted((a, b) => a.line - b.line);
  }

  /**
   * The document line `count` balls after (or before) line `line` of `pane`, or from `below` all of
   * its file, which it lands on, opening their notes; or the header of the first file on the way
   * that has some in lines that are still coming (`#stopShort`).
   */
  #jumpNote(
    pane: Pane,
    forward: boolean,
    line: number,
    count: number,
    below: boolean,
  ): number | undefined {
    const files = this.#ids.length;
    const from = this.#fileAt(pane, line);
    let left = count;
    let found: { line: number; end: At } | undefined;
    for (let file = from; file >= 0 && file < files; file += forward ? 1 : -1) {
      const here = file === from;
      const marks = this.#marked.get(file)?.new.length ?? 0;
      if (marks > 0 && (!here || forward || below) && this.#noteOf(file) === 'loading') {
        return this.#stopShort(pane, 'note', forward, file, left, here);
      }
      const stops = this.#noteStops(pane, file);
      if (!forward) stops.reverse();
      for (const stop of stops) {
        if (here && !below && (forward ? stop.line <= line : stop.line >= line)) continue;
        found = stop;
        if (--left === 0) break;
      }
      if (left === 0) break;
    }
    if (found === undefined) return undefined;
    this.#landNotes(pane, found.line, found.end);
    return found.line;
  }

  /**
   * Lands on the notes that end on line `end`, at document line `line` of `pane`, as `] o` does:
   * the line takes Land's tint and their range is lit while the cursor stays on their lines. Beside
   * lines their popover is pinned, focus staying where it was; between them each opens under the
   * line, and the first's card comes on screen whole.
   */
  #landNotes(pane: Pane, line: number, end: At): void {
    const keys = this.#endingAt(end).map((mark) => mark.key);
    const [first] = keys;
    if (first === undefined) return;
    this.#land(undefined);
    if (this.#mode === 'beside') {
      this.#beside.landNotes(end);
      return;
    }
    this.#openNotes(keys);
    // Lit once they're open, as what opening them draws tells where the cursor is.
    this.#keyLit = { lane: 'notes', key: first };
    this.#relight();
    const view = this.#viewOf(pane);
    // The frame after the one the editor brings the cursor's line on screen in.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (view.state.doc.lines >= line) landLine(view, line);
        this.#showOnScreen(() => this.#cards.get(first)?.dom);
      }),
    );
  }

  /**
   * Lands on a thread, as `]t` does, or on none: of the threads under its line, it's the one the
   * line's keys act on, and its card comes on screen whole.
   */
  #land(next: (At & { thread: string; drawn: string }) | undefined): void {
    const was = this.#landed;
    this.#landed = next;
    if (was?.thread === next?.thread) return;
    this.#on.landed?.(next?.thread);
    this.#markKeyed();
    if (!next) return;
    // Its range is lit while the cursor stays on its lines.
    this.#keyLit = { lane: 'threads', key: next.thread };
    this.#relight();
    // Beside lines its popover is pinned, focus staying where it was: in a popover, it's in the
    // one pinned next.
    if (this.#mode === 'beside') this.#beside.land(next.thread);
    else this.#showCard(next.thread);
  }

  /** The thread whose card shows the keyboard is on it. */
  #keyed: string | undefined;

  /** Where the cursor is, in the editor the keys go to. */
  #cursorAt(): At {
    const pane = this.#activePane();
    const { doc, selection } = this.#viewOf(pane).state;
    return this.#placeAt(pane, doc.lineAt(selection.main.head).number);
  }

  /**
   * Shows which thread a key on the cursor's line `at` acts on, if any (`#threadAt`), on its card:
   * the card's keys show there, wherever the cursor came from.
   */
  #markKeyed(at?: At): void {
    const place = at ?? this.#cursorAt();
    // Only while the keys are the code's: with focus elsewhere, as in a box, no card's keys work.
    const focused = this.#panes().some((pane) => this.#viewOf(pane).hasFocus);
    // In the popover they go on from the code's, and may take the cursor to a header.
    if (!focused && !this.#beside.hasFocus()) this.#byKey = false;
    // On a file's header, or the row under it, the header's band is marked, and stays so while focus
    // is elsewhere, as in the tree, as where the keys go back to.
    const header = place.line === 0 || this.#noteOf(place.file) !== undefined;
    this.#markHeader(header ? place.file : undefined, focused);
    this.#markFold(focused);
    const next = focused ? this.#threadAt(place) : undefined;
    if (this.#keyed !== undefined && this.#keyed !== next) {
      this.#hosts.get(this.#keyed)?.setFocused(false);
    }
    this.#keyed = next;
    if (next !== undefined) this.#hosts.get(next)?.setFocused(true);
    // Between lines, the card of the open note `g o` acts on, the cursor on its lines.
    const open =
      focused && this.#mode === 'between' ? this.#openNoteAt(this.#outward(place)) : undefined;
    const card = open && this.#cards.get(open.key);
    if (card !== this.#keyedCard) {
      this.#keyedCard?.setFocused(false);
      this.#keyedCard = card;
      card?.setFocused(true);
    }
  }

  /** The fold of unchanged lines the cursor is on, which takes the active line's ground. */
  #cursorFold: HTMLElement | undefined;

  /** Marks the fold the cursor is on, in the column it's in, while the keys are the code's. */
  #markFold(focused: boolean): void {
    let fold: HTMLElement | undefined;
    if (focused) {
      const view = this.#viewOf(this.#activePane());
      const head = view.state.selection.main.head;
      const line = view.lineBlockAt(head);
      const blocks = Array.isArray(line.type) ? (line.type as readonly BlockInfo[]) : [line];
      const widget = blocks.find(
        (each) => each.from <= head && head <= each.to && each.widget instanceof CollapsedWidget,
      )?.widget;
      const row = widget instanceof CollapsedWidget ? widget.row : undefined;
      if (row !== undefined) {
        fold =
          view.contentDOM.querySelector<HTMLElement>(`.lo-collapsed[data-row="${row}"]`) ??
          undefined;
      }
      // The end `zo` opens: the one the cursor came to it from.
      if (row !== undefined && fold?.dataset.ends !== undefined) {
        this.#endFold(row, head - line.from < line.to - head ? 'first' : 'last');
      }
    }
    if (fold === this.#cursorFold) return;
    this.#cursorFold?.classList.remove('is-cursor');
    fold?.classList.add('is-cursor');
    this.#cursorFold = fold;
  }

  /**
   * Marks file `file`'s header as the one the cursor is on, in every column that draws it, and no
   * other. It's ringed too once a key brought the cursor there, until focus leaves the code: not for
   * a header the diff opened at, or a click or the tree went to. Headers drawn later read it as
   * they're drawn.
   */
  #markHeader(file: number | undefined, focused: boolean): void {
    const headers = this.#headers;
    const was = headers.file;
    const ringed = focused && (file === was ? headers.ringed : this.#byKey);
    if (file === was && ringed === headers.ringed) return;
    headers.file = file;
    headers.ringed = ringed;
    for (const { contentDOM } of this.#editors()) {
      for (const at of new Set([was, file])) {
        if (at === undefined) continue;
        for (const head of contentDOM.querySelectorAll(`[data-row="${headerRow(at)}"]`)) {
          markHeader(head, at, headers);
        }
      }
    }
  }

  /**
   * Brings the card of thread `id`, which the cursor just came to, on screen whole, once its line
   * is: by the least scroll that shows its foot, clear of the pane's, and never so far that its
   * line leaves the screen, but where a key asks for the `card` itself, under others there.
   */
  #showCard(id: string, card = false): void {
    // Only while the cursor stays there: a key pressed since goes somewhere else.
    const there = (): boolean => {
      const pane = this.#activePane();
      const { state } = this.#viewOf(pane);
      const at = this.#threadPlace(id);
      const line = state.doc.lineAt(state.selection.main.head).number;
      return at !== undefined && this.#docLine(pane, at) === line;
    };
    // The frame after the one the editor brings the cursor's line on screen in.
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        this.#showOnScreen(() => (there() ? this.#hosts.get(id)?.dom : undefined), card),
      ),
    );
  }

  /**
   * Brings the card `find` finds whole on screen, now: by the least scroll that shows its foot,
   * clear of the pane's, and never so far that the cursor's line leaves the screen, or with `alone`,
   * that its own top does.
   */
  #showOnScreen(find: () => HTMLElement | undefined, alone = false): void {
    const card = find();
    if (!card?.isConnected) return;
    const pane = this.dom.getBoundingClientRect();
    const drawn = card.getBoundingClientRect();
    const under = drawn.bottom + CARD_CLEAR - (pane.top + this.dom.clientHeight);
    if (under <= 0) return;
    const { top } = alone ? drawn : this.#cursorReading();
    // The header pinned at the top of the pane stays over what scrolls under it.
    const by = Math.min(under, top - pane.top - HEADER_HEIGHT);
    if (by > 0) this.#scrollOn(by);
  }

  /**
   * The document line `count` stops of `target` after (or before) line `line` of `pane`, or the
   * last there is that way: with none, it says so. A file on the way whose lines are still coming
   * is as far as it goes, so it passes nothing unseen: it stops at its header, and waits there for
   * them once it's made from there (`#stopShort`).
   */
  #jump(
    pane: Pane,
    target: JumpTo,
    forward: boolean,
    line: number,
    count: number,
  ): number | undefined {
    const was = this.#short;
    const again =
      was?.target === target && was.forward === forward && this.#headerIn(pane, was.file) === line;
    this.#dropWaits();
    this.#short = undefined;
    const by = again ? count + was.count : count;
    const found = this.#stopAfter(pane, target, forward, line, by, again && !forward);
    if (found !== undefined && target !== 'thread') this.#stray('jump');
    if (found === undefined) {
      this.#on.spent?.(
        target,
        forward,
        this.#passedOver(target, forward, this.#fileAt(pane, line)),
      );
    }
    return found;
  }

  /**
   * How many stops of `target` a jump from file `from` can't get to, since their files show none of
   * their lines: every thread in one that doesn't open, whichever way it is, and otherwise the files
   * that way, closed or not drawn yet.
   */
  #passedOver(target: JumpTo, forward: boolean, from: number): number {
    if (target === 'file') return 0;
    let count = 0;
    for (const file of this.#ids.keys()) {
      const note = this.#noteOf(file);
      if (note === undefined || note === 'binary' || note === 'empty') continue;
      if (target === 'thread') {
        if (note !== 'closed') count += this.#stopsOnLines(file);
        continue;
      }
      // The lines of a file the cursor is in are after its header.
      if (forward ? file < from : file >= from) continue;
      if (target === 'change' || (this.#marked.get(file)?.new.length ?? 0) > 0) count++;
    }
    return count;
  }

  /**
   * A jump that comes to file `file`, whose lines, with stops of `target` on them, are still
   * coming, goes as far as its header. From there (`here`) it waits for them, with `count` stops to
   * go, and goes on once they're in (`#goOn`), unless the reader does something else first; but not
   * in Vim's visual mode, which moving the cursor then would end.
   */
  #stopShort(
    pane: Pane,
    target: JumpTo,
    forward: boolean,
    file: number,
    count: number,
    here: boolean,
  ): number {
    this.#short = { file, target, forward, count: here ? count : 0 };
    if (target === 'thread' && !here) {
      this.#cursorIn = file;
      this.#stray('short');
    }
    if (here && vimMode(this.#viewOf(pane)) === 'normal') {
      this.#aimed = { file, go: () => this.#goOn() };
    }
    return this.#headerIn(pane, file);
  }

  /**
   * The jump that waited at a file's header goes on, now that its lines are in, or none come: into
   * them, or past them, where it has no stop there. A jump of its own, as the key's would be, but
   * focus stays where it is.
   */
  #goOn(): void {
    const short = this.#short;
    if (!short) return;
    const pane = this.#activePane();
    const { file, target, forward } = short;
    const header = this.#headerIn(pane, file);
    const from = this.#spot(this.#placeAt(pane, header));
    const line = this.#jump(pane, target, forward, header, 0);
    // Nowhere, or to the file's own thread, on its header, which a file that opened may have moved.
    if (line === undefined || line === this.#headerIn(pane, file)) return;
    const place = this.#placeAt(pane, line);
    // As far as the next file on its way.
    const next = this.#short;
    this.#moveCursor({ place, column: 0 }, landing(target));
    this.#short = next;
    this.#on.jumped(from, this.#spot(place));
  }

  /** The document line `#jump` goes to: from `below`, all of the cursor's file is still ahead. */
  #stopAfter(
    pane: Pane,
    target: JumpTo,
    forward: boolean,
    line: number,
    count: number,
    below: boolean,
  ): number | undefined {
    if (target === 'thread') return this.#jumpThread(pane, forward, line, count, below);
    if (target === 'note') return this.#jumpNote(pane, forward, line, count, below);
    const files = this.#ids.length;
    const from = this.#fileAt(pane, line);
    let left = count;
    let found: number | undefined;
    for (let file = from; file >= 0 && file < files; file += forward ? 1 : -1) {
      const here = file === from;
      const ahead = !here || forward || below;
      if (target === 'change' && ahead && this.#noteOf(file) === 'loading') {
        return this.#stopShort(pane, 'change', forward, file, left, here);
      }
      const stops = this.#stopsIn(pane, target, file);
      if (!forward) stops.reverse();
      for (const stop of stops) {
        if (here && !below && (forward ? stop <= line : stop >= line)) continue;
        found = stop;
        if (--left === 0) break;
      }
      if (left === 0) break;
    }
    return found;
  }

  /**
   * What `zo`, `zO` and `zc` do at `place`, as `how` says: the lines each opens or closes, and the
   * line that stays where it is on screen. On collapsed lines, or among those opened out of them,
   * it's them: `open` takes the 20 at the end `place` is nearer, and the line beyond that end
   * stays. Anywhere else, it's the ones above and below what's shown there, from the ends that
   * face it, and `place` stays: the change the cursor is in shows more lines around it, or as few
   * as it had. Lines the view has only as placeholders stay collapsed. A fold threads came inside
   * of opens at them. It goes by the file's `diff` and `gaps`, those it has unless given.
   */
  #foldsAt(
    place: At,
    how: 'open' | 'all' | 'close',
    diff = this.#diffs[place.file],
    gaps = this.#gaps[place.file]!,
  ): { lines: LineRange[]; stays: At } {
    const { file, side, line } = place;
    if (!diff || line === 0 || this.#noteOf(file)) return { lines: [], stays: place };
    const keep = this.#keep[file];
    const open = this.#open[file]!;
    const real = (run: Run): boolean => !inGap(run, gaps);
    const whole = collapsedRuns(diff, keep, 2, gaps).filter(real);
    const shown = shownRuns(diff, keep, open, gaps).filter(real);
    const own = runAt(whole, side, line);
    const on = runAt(shown, side, line);
    const around = (runs: readonly Run[]): Run[] =>
      [
        runs.findLast((run) => run[side].last < line),
        runs.find((run) => run[side].first > line),
      ].filter((run) => run !== undefined);
    /** Whether `run` opens down from its first line, rather than up from its last. */
    const down = (run: Run): boolean => {
      const ends = openEnds(run, diff);
      const { first, last } = run[side];
      return ends.first && (!ends.last || 2 * (line - first) < last - first);
    };
    /** The line next to `run`, past the end `down` says. */
    const beyond = (run: Run): At => {
      if (!down(run)) {
        return run.new.last < diff.newLineCount
          ? { file, side: 'new', line: run.new.last + 1 }
          : { file, side: 'old', line: run.old.last + 1 };
      }
      return run.old.first > 1
        ? { file, side: 'old', line: run.old.first - 1 }
        : { file, side: 'new', line: run.new.first - 1 };
    };
    if (how === 'close') {
      const opened = (run: Run): boolean =>
        open.some(({ first, last }) => first <= run.old.last && last >= run.old.first);
      const runs = (own ? [own] : around(whole)).filter(opened);
      return { lines: runs.map((run) => run.old), stays: own ? beyond(own) : place };
    }
    const came = on && how === 'open' ? coveredBy(on, this.#coveredIn(file)) : [];
    if (on && came.length > 0) {
      const lines = came.map((at) => on.old.first + at.line - on[at.side].first);
      return { lines: lines.map((first) => ({ first, last: first })), stays: beyond(on) };
    }
    const near = around(shown);
    const runs = on ? [on] : own ? near.filter((run) => isWithin(run, own)) : near;
    const lines = runs.map((run) => {
      const { first, last } = run.old;
      if (how === 'all' || last - first < FOLD_STEP) return run.old;
      return down(run)
        ? { first, last: first + FOLD_STEP - 1 }
        : { first: last - FOLD_STEP + 1, last };
    });
    return { lines, stays: on ? beyond(on) : place };
  }

  /**
   * With `place` on collapsed lines, puts the cursor there, as a click on a line does: on the first
   * of them, or the last, in the column the keys go to, so what's typed next is about them.
   */
  #cursorOnFold({ file, side, line }: At): void {
    const diff = this.#diffs[file]!;
    const runs = shownRuns(diff, this.#keep[file], this.#open[file], this.#gaps[file]);
    const run = runAt(runs, side, line);
    if (!run) return;
    const pane = this.#activePane();
    const { state } = this.#viewOf(pane);
    const on = pane === 'inline' ? side : pane;
    const at = 2 * (line - run[side].first) < run[side].last - run[side].first ? 'first' : 'last';
    const anchor = state.doc.line(this.#docLine(pane, { file, side: on, line: run[on][at] })).from;
    if (state.doc.lineAt(state.selection.main.head).from === anchor) return;
    this.#aligner.unfollow();
    this.#viewOf(pane).dispatch({ selection: { anchor } });
  }

  /** `zo`, `zO` and `zc` at `place`, as {@link #foldsAt} says. */
  #foldLines(place: At, how: 'open' | 'all' | 'close'): void {
    const { file } = place;
    const { lines, stays } = this.#foldsAt(place, how);
    if (lines.length === 0) return;
    this.#cursorOnFold(place);
    this.#keepTop(
      () => {
        const open = this.#open[file]!;
        this.#open[file] = how === 'close' ? lines.reduce(closing, open) : opening(open, lines);
        // What's closed stays closed as the file's lines or diff change: the file isn't opened
        // whole anymore.
        if (how === 'close') this.#whole.delete(file);
        this.#refresh(file);
      },
      true,
      true,
      stays,
    );
  }

  /** Moved code as the decorations take it, by the files' places in the view, if it has both. */
  #movedBlock(move: MovedCode): MovedBlock | undefined {
    const from = this.#index.get(move.from.file);
    const to = this.#index.get(move.to.file);
    if (from === undefined || to === undefined) return undefined;
    const fromFile = this.#files[from]!;
    return {
      from: { ...move.from, file: from, path: fromFile.previousPath ?? fromFile.path },
      to: { ...move.to, file: to, path: this.#files[to]!.path },
      edits: [],
      words: { old: [...move.words.old], new: [...move.words.new] },
    };
  }

  /** Closes file `file`, and ends what's selected in it alone, which nothing would show. */
  #close(file: number): void {
    this.#closed.add(file);
    for (const pane of this.#panes()) {
      const view = this.#viewOf(pane);
      if (!hasSelected(view)) continue;
      const { anchor, head } = selectedLines(view);
      if ([anchor, head].every((line) => this.#fileAt(pane, line) === file)) endSelection(view);
    }
  }

  /** `za`: loads a file kept out, or closes a file into one block, or opens it again. */
  #toggleFile(file: number): void {
    const note = this.#noteOf(file);
    if (note && LOADS.has(note)) {
      this.#failed.delete(file);
      this.#closed.delete(file);
      if (note === 'failed') this.#rereading.add(file);
      this.#loading.add(file);
      this.#takeProblem(file);
      this.#refresh(file);
      this.#on.load(this.#ids[file]!);
      return;
    }
    if (note && note !== 'closed' && !this.#coming.has(file)) return;
    if (this.#closed.has(file)) this.#closed.delete(file);
    else this.#close(file);
    const opened = this.#inline && !this.#closed.has(file);
    this.#refresh(file, [], { inline: opened ? this.#addInline(file) : [] });
  }

  /** The line on the other side in the row of line `line` of `side`, or the nearest before it. */
  #otherSideLine(side: Side, line: number): number {
    const other: Side = side === 'old' ? 'new' : 'old';
    const file = this.#layout.fileAt(side, line);
    const rows = this.#rows[file]!;
    const first = side === 'old' ? rows.oldFirst : rows.newFirst;
    const last = side === 'old' ? rows.oldLast : rows.newLast;
    const otherFirst = other === 'old' ? rows.oldFirst : rows.newFirst;
    const otherLast = other === 'old' ? rows.oldLast : rows.newLast;
    let row = 0;
    for (let index = 0; index < first.length; index++) {
      if (first[index] !== -1 && first[index]! <= line) row = index;
      if (first[index] !== -1 && last[index]! >= line) break;
    }
    if (otherFirst[row] !== -1) return otherFirst[row]!;
    for (let index = row - 1; index >= 0; index--) {
      if (otherLast[index] !== -1) return otherLast[index]!;
    }
    return this.#layout.files[file]![other].header;
  }
}

/** How the probe reads each of its readings. */
type Readings = {
  [K in keyof Probe]: Probe[K] extends (...args: never[]) => unknown ? Probe[K] : () => Probe[K];
};

/** The view's readings, each read when it's asked for. */
class ViewProbe implements Probe {
  readonly #read: Readings;

  constructor(read: Readings) {
    this.#read = read;
  }

  misalignment(): Misalignment {
    return this.#read.misalignment();
  }

  movement(): Movement {
    return this.#read.movement();
  }

  get passStats(): PassStats {
    return this.#read.passStats();
  }

  get spacers(): { old: number; new: number } {
    return this.#read.spacers();
  }

  get layout(): DiffLayout {
    return this.#read.layout();
  }

  cursor(): CursorReading | undefined {
    return this.#read.cursor();
  }

  spotAt(y: number): Spot | undefined {
    return this.#read.spotAt(y);
  }

  spotTop(spot: Spot): number | undefined {
    return this.#read.spotTop(spot);
  }

  spotBottom(spot: Spot): number | undefined {
    return this.#read.spotBottom(spot);
  }
}

/**
 * Whether `after` can take the place of `before` line for line: each of `before`'s lines the same
 * at the same place, except the placeholders `placeholder` names by index, and any more lines
 * after them, as when the whole file follows a diff that stopped short of its end.
 */
function fitsInPlace(
  before: readonly string[],
  after: readonly string[],
  placeholder: (index: number) => boolean,
): boolean {
  if (after.length < before.length) return false;
  return before.every((line, index) => line === after[index] || placeholder(index));
}

/** Whether each side has as many lines in `after` as in `before`. */
function sameCounts(
  before: { old: readonly string[]; new: readonly string[] },
  after: { old: readonly string[]; new: readonly string[] },
): boolean {
  return before.old.length === after.old.length && before.new.length === after.new.length;
}

/**
 * Whether two files' rows draw alike: as many, each collapsed or not, with the same sides, and as
 * many lines where only one side has any.
 */
function sameShape(a: FileRows, b: FileRows): boolean {
  if (a.collapsed.length !== b.collapsed.length) return false;
  for (let row = 0; row < a.collapsed.length; row++) {
    if (a.collapsed[row] !== b.collapsed[row]) return false;
    if (a.oldFirst[row]! < 0 !== b.oldFirst[row]! < 0) return false;
    if (a.newFirst[row]! < 0 !== b.newFirst[row]! < 0) return false;
    const paired = a.oldFirst[row]! >= 0 && a.newFirst[row]! >= 0;
    if (!paired && linesIn(a, row) !== linesIn(b, row)) return false;
  }
  return true;
}

/** How many lines row `row` has, both sides' together: a side with none is -1 at both ends. */
function linesIn(rows: FileRows, row: number): number {
  const old = rows.oldLast[row]! - rows.oldFirst[row]!;
  return old + rows.newLast[row]! - rows.newFirst[row]! + 1;
}

/** The moves at each file's ends, by file, written out to compare. */
function movesByFile(moves: readonly MovedBlock[]): Map<number, string> {
  const byFile = new Map<number, string[]>();
  for (const move of moves) {
    const written = JSON.stringify(move);
    for (const file of new Set([move.from.file, move.to.file])) {
      const list = byFile.get(file);
      if (list) list.push(written);
      else byFile.set(file, [written]);
    }
  }
  return new Map([...byFile].map(([file, list]) => [file, list.join('\n')]));
}

/** Whether the same threads say the same of themselves for their marks. */
function sameMarks(
  before: readonly ThreadView[] | undefined,
  after: readonly ThreadView[],
): boolean {
  return (
    before?.length === after.length &&
    before.every(
      (thread, index) => JSON.stringify(thread.mark) === JSON.stringify(after[index]!.mark),
    )
  );
}

/** A file as the view's decorations show it. */
function viewFile(file: DiffFile): ViewFile {
  const shown: ViewFile = { path: file.path, previousPath: file.previousPath, header: file.header };
  if (file.skip === 'binary' || file.skip === 'empty') shown.skipped = file.skip;
  else if (keptOut(file)) shown.skipped = 'too-large';
  return shown;
}

/** Overview marks in the overview's order. */
function byOrder(a: OverviewAt, b: OverviewAt): number {
  return a.order - b.order;
}

function sameShown(a: NoteShown, b: NoteShown): boolean {
  return (
    a.file === b.file &&
    a.side === b.side &&
    a.from === b.from &&
    a.line === b.line &&
    a.words === b.words &&
    a.block === b.block &&
    a.label === b.label &&
    a.text === b.text
  );
}

/**
 * Whether `element` shows: not hidden, itself or by what it's in, as a middle view behind another
 * is. A page with no way to tell, as in tests without a browser, shows everything.
 */
function visible(element: HTMLElement): boolean {
  return !('checkVisibility' in element) || element.checkVisibility({ visibilityProperty: true });
}

/** Whether a file's lines stay out of the documents until the reader asks for them. */
function keptOut(file: DiffFile): boolean {
  if (file.skip === 'binary' || file.skip === 'empty' || file.coming) return false;
  return file.skip === 'large' || file.lines === undefined;
}

/** Where the rows `view` draws start on screen, by their keys. */
function drawnRows(view: EditorView): Map<string, number> {
  const tops = new Map<string, number>();
  for (const element of view.contentDOM.querySelectorAll<HTMLElement>('[data-row]')) {
    const key = element.dataset.row;
    if (key) tops.set(key, element.getBoundingClientRect().top);
  }
  return tops;
}

/** Whether `spans` are `span` alone. */
function isOnly(spans: readonly Span[], span: Span): boolean {
  const [only] = spans;
  return (
    spans.length === 1 &&
    only?.file === span.file &&
    only.side === span.side &&
    only.from === span.from &&
    only.to === span.to
  );
}
