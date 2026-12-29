// An excerpt: a range of a file's lines at one commit, read-only, as an inline diff from the
// base, as an overview's code block shows the code it points at. One CodeMirror editor holds the
// lines shown, a change's deleted lines before its added ones, each numbered on its sides as in the
// file, so the first is numbered as the range starts. It's a code view's own editor, as the diff's
// and the whole file's are (`editor.ts`, `keys.ts`): no key changes its text or enters insert or
// replace mode, its jumps go to the caller as places, its style elements carry the window's nonce,
// and its cursor doesn't blink. The cursor shows only while the excerpt has focus. Its review
// threads show as the diff's do, as its caller says (`ThreadsMode`): beside its lines, a mark in
// the threads' lane (`lanes.ts`) that opens a popover over the code (`beside.ts`), one shared by
// every excerpt in the scroll around it, so no excerpt clips it; or between them, each under its
// line in an element the caller draws it in, its bubble in the lane collapsing it or expanding it
// again, as the thread's own chevron does. Comment boxes open where its threads do: beside lines in
// the popover, a new comment's under its last line and a reply's or an edit's in its thread, with
// a draft's mark in the lane once it's closed; between lines under its line. Nothing on screen
// moves without the reader: threads that come, go or move on a line on screen, a thread that
// changes size there by itself, as an image loading, and the room a box left as it closed once its
// comment was sent wait until what they'd move is off screen, or the reader acts in the excerpt,
// or anywhere when no scroll can take them off. Whatever scrolls around it keeps the rest where it
// is as the excerpt changes height. A thread or a box opening on a line, as the cursor coming
// there, says so first (`askToShowLine`), so a block around the excerpt that cut the line off shows
// it whole before anything opens on it. By the pointer, a click on a line's number, or on the `+`
// that comes beside it, comments on that line, and a drag from there on the lines it crosses, as in
// the diff (`plus.ts`).
//
// Callers see none of this: they name the file by their own id, places by that id, a side and a
// line, and reach the excerpt only through `ExcerptView` (`api.ts`). Keys reach it through the
// registry, which runs Lo's commands and hands the rest to Vim, as for a whole file: the excerpt is
// the `file` scope's `KeySource`.

import { EditorState, type Range, StateEffect, StateField, type Text } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, gutter, GutterMarker } from '@codemirror/view';
import type { FileDiff } from '@lo/diff';

import {
  type Away,
  controlOf,
  type HeaderTarget,
  KEY_EVENT,
  type KeySource,
  type LineTarget,
  runControl,
  SCOPE_ATTRIBUTE,
  setScopeSource,
  type Target,
} from '../commands/index.ts';
import { UNSEARCHED_ATTRIBUTE } from '../find.ts';
import { handOffFocus } from '../focus.ts';
import { reveal, ROWS_ATTRIBUTE } from '../reveal.ts';
import { inSight } from '../sight.ts';
import {
  type BoxFrame,
  type ComposeOptions,
  type Composer,
  type ComposerEvents,
  type DraftMark,
  type ExcerptEvents,
  type ExcerptInit,
  type ExcerptView,
  type Mode,
  type Place,
  type RenderPopover,
  type RenderThread,
  type Side,
  type Span,
  type Spot,
  type ThreadsMode,
  type ThreadView,
  type VimKey,
  viewControls,
} from './api.ts';
import {
  type At,
  Beside,
  type BesideHost,
  isDraftKey,
  type LaneLines,
  type Pane,
} from './beside.ts';
import { CommentBox, placeKey } from './comments.ts';
import { boxDraftKey, handleEnd, HandleTips, handleTip, linesWords } from './handles.ts';
import { fileMarks } from './decorations.ts';
import { askToShowLine, codeEditor } from './editor.ts';
import { hearFind } from './find.ts';
import { type FileTokens, highlighting, lineStarts, tokensChanged } from './highlight.ts';
import {
  addCodeEditor,
  clearVim,
  handlingKey,
  installVim,
  onVimMode,
  passToVim,
  selectedLines,
  setVimKeys,
  vimCount,
  vimMode,
  vimOn,
  vimPending,
} from './keys.ts';
import { keepsFocus } from './keepfocus.ts';
import { landLine } from './landing.ts';
import { laneUpdate, setLane, threadLane } from './lanes.ts';
import { marking } from './marks.ts';
import { type Band, pickLines, restingEnd } from './pick.ts';
import { Plus, type PlusRow } from './plus.ts';
import { closeShared, type PopRoom, sharedPop } from './popover.ts';
import {
  type LaneUpdate,
  lightOf,
  type Lit,
  litOf,
  type LitRange,
  type LitRows,
  rangeUnder,
  sameKeys,
  sameLit,
  sameRange,
  setLit,
  UNLIT,
} from './ranges.ts';
import { cursorBox, lineInSight, lineOn, movesLine } from './sight.ts';
import { commentIn, named, newNames, rangeNamed, type ThreadHost, Threads } from './threads.ts';
import { type Tip, tips } from './tip.ts';
import { FileNoteWidget, ThreadSizes, ThreadWidget } from './widgets.ts';

/** Opens an excerpt of `init`'s file in `parent`, which tells `on` what happens in it. */
export function createExcerptView(
  parent: HTMLElement,
  init: ExcerptInit,
  on: ExcerptEvents,
): ExcerptView {
  return new Excerpt(parent, init, on);
}

/** What each of an excerpt's lines is: its line on each side, or 0 on a side it isn't on. */
export interface ExcerptLines {
  old: number[];
  new: number[];
  /**
   * The lines of a change the range ends that are left out, past the most an excerpt shows, and the
   * line, from 1, they'd follow.
   */
  more?: { after: number; count: number };
}

/** How many of a change's lines past a range's last line an excerpt shows. */
export const CHANGE_REST = 50;

/**
 * The most lines an excerpt draws whole: past what any overview names, 200, with the lines a change in
 * them deleted. A longer one draws those by the screen.
 */
const DRAWN_WHOLE = 500;

/**
 * Has `view` draw all its lines and measure them wherever on the page it is, so it's as tall far from
 * the screen as it is on it, and nothing under it moves as it's first seen. CodeMirror draws some of
 * the lines of an editor off the screen, and guesses how tall each is, except as it's printed.
 */
function drawWhole(view: EditorView): void {
  // It has no option for it: this is what it sets to print, and its types leave it out.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const { viewState } = view as unknown as { viewState: { printing: boolean } };
  viewState.printing = true;
}

/**
 * The lines an excerpt of `range` shows, in order: those of the rows from the range's first line
 * to its last, a change's deleted lines before its added ones, and where the range's last line ends
 * a change, the rest of the change's rows, `CHANGE_REST` at most. Without a diff, the range's lines
 * alone. The range stops at the file's ends, `count` lines on its side.
 */
export function excerptLines(
  diff: FileDiff | undefined,
  range: { side: Side; from: number; to: number },
  count: number,
): ExcerptLines {
  const { side } = range;
  const first = Math.max(1, Math.min(range.from, range.to));
  const last = Math.min(count, Math.max(range.from, range.to));
  const shown: ExcerptLines = { old: [], new: [] };
  const push = (old: number, added: number): void => {
    shown.old.push(old);
    shown.new.push(added);
  };
  if (first > last) return shown;
  const rows = diff && rowsOf(diff, side, first, last);
  if (!diff || !rows) {
    for (let line = first; line <= last; line++) {
      push(side === 'old' ? line : 0, side === 'new' ? line : 0);
    }
    return shown;
  }
  for (const block of diff.rows) {
    const from = Math.max(rows.first, block.row);
    const to = Math.min(rows.last, block.row + Math.max(block.oldCount, block.newCount) - 1);
    if (from > to) continue;
    if (!block.changed) {
      for (let row = from; row <= to; row++) {
        push(block.old + row - block.row, block.new + row - block.row);
      }
      continue;
    }
    for (let row = from; row <= to && row - block.row < block.oldCount; row++) {
      push(block.old + row - block.row, 0);
    }
    // The rest of a change past the range is the other side's lines: what's left out follows them.
    if (rows.more > 0 && block.row === rows.block && side === 'new') {
      shown.more = { after: shown.old.length, count: rows.more };
    }
    for (let row = from; row <= to && row - block.row < block.newCount; row++) {
      push(0, block.new + row - block.row);
    }
    if (rows.more > 0 && block.row === rows.block && side === 'old') {
      shown.more = { after: shown.old.length, count: rows.more };
    }
  }
  return shown;
}

/**
 * The diff's rows from line `first` of `side` to line `last`, and on through `CHANGE_REST` more of
 * a change that `last` ends: with how many of the change's rows are left out past them, and the
 * change's first row. None if the diff doesn't have both lines.
 */
function rowsOf(
  diff: FileDiff,
  side: Side,
  first: number,
  last: number,
): { first: number; last: number; more: number; block: number } | undefined {
  let firstRow = -1;
  let lastRow = -1;
  let more = 0;
  let changed = -1;
  for (const block of diff.rows) {
    const start = block[side];
    const count = side === 'old' ? block.oldCount : block.newCount;
    if (first >= start && first < start + count) firstRow = block.row + first - start;
    if (last >= start && last < start + count) {
      lastRow = block.row + last - start;
      if (block.changed && last === start + count - 1) {
        const end = block.row + Math.max(block.oldCount, block.newCount) - 1;
        more = Math.max(0, end - lastRow - CHANGE_REST);
        lastRow = end - more;
        changed = block.row;
      }
    }
  }
  if (firstRow < 0 || lastRow < 0) return undefined;
  return { first: firstRow, last: lastRow, more, block: changed };
}

/** The lines marked as changed since arrived: number them again. */
const staleChanged = StateEffect.define();

/** Replaces the blocks under lines: threads and comment boxes. */
const setBlocks = StateEffect.define<readonly Range<Decoration>[]>();

const blockField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(blocks, transaction) {
    let next = blocks.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (effect.is(setBlocks)) next = Decoration.set(effect.value, true);
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** A line's number on one side, marked when the line changed since. */
class NumberMarker extends GutterMarker {
  readonly number: string;
  readonly stale: boolean;
  override readonly elementClass: string;

  constructor(number: string, stale: boolean) {
    super();
    this.number = number;
    this.stale = stale;
    this.elementClass = stale ? 'is-stale' : '';
  }

  override eq(other: NumberMarker): boolean {
    return other.number === this.number && other.stale === this.stale;
  }

  override toDOM(): Node {
    return document.createTextNode(this.number);
  }
}

/** What may change now: what's off screen, or also what's on it that no scroll can take off it. */
type Letting = 'off' | 'stuck' | 'all';

/**
 * The reader's input in the page around the excerpt, which lets go of what no scroll can take off
 * screen: a pointer down, the wheel, and keys as the key listener's event says they're input, those
 * the registry takes among them, a sequence's only as it ends.
 */
const INPUT = [KEY_EVENT, 'pointerdown', 'wheel'] as const;

/** The reader's pointer or keys in the excerpt, which let go of what waits in it. */
const TOUCH = ['pointerdown', KEY_EVENT] as const;

/** An excerpt's one editor, with both sides' lines: its one pane. */
const PANES: readonly Pane[] = ['inline'];

/**
 * A drag that picks lines: the end at `anchor` stays and the one at `end` follows the pointer, on
 * one side, both lines of it the excerpt shows.
 */
interface Drag {
  readonly side: Side;
  readonly anchor: number;
  end: number;
  started: boolean;
  stop: (() => void) | undefined;
}

/** A drag from the `+`, which comments on the lines it picks. */
interface PlusDrag extends Drag {
  /** Where it started, and what a click there comments on, for a drag that ends on its own line. */
  readonly row: PlusRow;
  readonly target: Target;
}

/**
 * A drag from an end of an open box's bracket, a handle, on the box's side: `way` holds the end that
 * moves to its side of the other, or, on one line, lets it go either way.
 */
interface EndDrag extends Drag {
  readonly box: CommentBox;
  /** The lane's name for the box's lines, its handles' range. */
  readonly key: string;
  readonly way: -1 | 0 | 1;
  /** The box's last line as the drag began, and its first. */
  readonly place: At;
  readonly first: number;
  /** What had focus as it was pressed, which gets it back. */
  readonly had: Element | null;
}

/** The nearest box around `element` that scrolls up and down, or else its page's body. */
function scrollerOf(element: HTMLElement): HTMLElement {
  for (let at = element.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (overflowY === 'auto' || overflowY === 'scroll') return at;
  }
  return element.ownerDocument.body;
}

class Excerpt implements ExcerptView {
  readonly dom: HTMLElement;
  readonly #view: EditorView;
  readonly #on: ExcerptEvents;
  readonly #id: string;
  /** The range's side, which an unchanged line's place is on. */
  readonly #side: Side;
  readonly #shown: ExcerptLines;
  /** Each side's lines shown, by number: the first, and each one's document line from it. */
  readonly #docLines: Record<Side, { first: number; lines: number[] }>;
  readonly #diff: FileDiff | undefined;
  readonly #starts: Record<Side, Int32Array>;
  readonly #tokens: { old?: FileTokens | undefined; new?: FileTokens | undefined } = {};
  #stale: ReadonlySet<number>;
  /** What the events last said, so each says only what changed. */
  readonly #said: { cursor?: string; mode: Mode } = { mode: 'normal' };
  readonly #stops: (() => void)[] = [];
  readonly #nonce: string;
  /** Each thread's element, and what the caller drew in it. */
  readonly #hosts: Threads;
  /** How it shows threads now. */
  #mode: ThreadsMode;
  /** Its threads beside its lines: their marks, and the popover they open. */
  readonly #beside: Beside;
  /** The threads last given, which it shows again as the mode changes. */
  #given: readonly ThreadView[] = [];
  /** The threads drawn, by the document line they're under: between lines, under it. */
  #threads = new Map<number, ThreadView[]>();
  /** The threads drawn, by where they are (`side:line`), as their marks are worked out. */
  #byPlace = new Map<string, ThreadView[]>();
  /** The box that scrolls around it, once something has asked. */
  #scroller: HTMLElement | undefined;
  /** The comment boxes open, by the document line they're under. */
  readonly #boxes = new Map<number, CommentBox>();
  /** How tall what's drawn under lines is, made as the first thread or box comes. */
  #sizes: ThreadSizes | undefined;
  /**
   * The threads last given, by the document line they're under, while they wait for the lines
   * they'd change to leave the screen.
   */
  #waiting: Map<number, ThreadView[]> | undefined;
  /** Threads that changed size on screen by themselves, held at the height they were drawn at. */
  readonly #held = new Set<ThreadHost>();
  /**
   * The boxes closed once their comments were sent, by the line they're under, each still drawn as
   * it was, the comment it sent on it, as the room it took, until that comment's thread takes its
   * place.
   */
  readonly #rooms = new Map<number, CommentBox>();
  /** Whether it's been on the page a frame: until then, what it's given is how it comes. */
  #drawn = false;
  /** While the mode changes: its boxes close, focus going to a line only from one that had it. */
  #switching = false;
  /**
   * Between lines, each new comment's box open, by where it is: its last line, and its first where
   * it starts above.
   */
  readonly #boxPlaces = new Map<
    CommentBox,
    { place: At; from: { side: Side; line: number } | undefined }
  >();
  /** The control that follows the pointer down the gutter, with its `+`: a click on it comments. */
  readonly #plus: Plus;
  /** A drag from the `+` or an end of an open box's bracket, while one is on. */
  #drag: PlusDrag | EndDrag | undefined;
  /** Between lines, the box that stepped aside for a drag, and the document line it was under. */
  #aside: { box: CommentBox; line: number } | undefined;
  /** Where that box waits, unseen, until it's drawn again. */
  readonly #parked = document.createElement('div');
  /** The handles' tips, which wait after a drag from one. */
  readonly #handleTips: HandleTips;

  constructor(parent: HTMLElement, init: ExcerptInit, on: ExcerptEvents) {
    installVim();
    this.#on = on;
    this.#nonce = init.nonce;
    // What's drawn under its lines changed size: each thread takes its new height in the next
    // frame, which the editor measures. A change of size made now, as the page tells its observers
    // of sizes, would go untold to the editor's.
    // One on screen that changed by itself is held so until it's off screen, or the reader acts,
    // unless a sent box is still drawn right after it, as when the reply sent there comes: then it
    // takes the box's place. So does a thread first drawn under a sent box's line: the comment is
    // on screen in every frame, on the box and then in its thread, and what's under it moves once.
    this.#hosts = new Threads((entries) => {
      const changed = this.#hosts.resized(entries);
      if (changed.length === 0) return;
      const taking: ThreadHost[] = [];
      const landing = new Set<number>();
      for (const { host, fresh, reflowed } of changed) {
        host.hold();
        const room = this.#roomAfter(host);
        const line = fresh ? this.#lineUnder(host) : undefined;
        if (line !== undefined && this.#rooms.has(line)) landing.add(line);
        if (!fresh && host.takeInput()) taking.push(host);
        else if (!fresh && !reflowed && this.#onScreen(host.dom)) {
          if (room === undefined) this.#held.add(host);
          else taking.push(host);
        } else taking.push(host);
        if (!fresh && room !== undefined && !this.#held.has(host)) landing.add(room);
      }
      if (taking.length === 0) return;
      requestAnimationFrame(() => {
        for (const host of taking) if (!this.#held.has(host)) host.letGo();
        const gone = [...landing].flatMap((line) => this.#rooms.get(line) ?? []);
        for (const line of landing) this.#rooms.delete(line);
        if (gone.length > 0) this.#drawBlocks();
        for (const box of gone) box.destroy();
        this.#view.requestMeasure();
      });
    });
    this.#hosts.lands = (host) => {
      const line = this.#lineUnder(host);
      return line !== undefined && this.#rooms.has(line);
    };
    this.#id = init.id;
    this.#side = init.range.side;
    this.#diff = init.diff;
    this.#stale = new Set(init.stale);
    const { lines } = init;
    this.#shown = excerptLines(init.diff, init.range, lines[init.range.side].length);
    this.#docLines = { old: docLinesOf(this.#shown.old), new: docLinesOf(this.#shown.new) };
    this.#starts = { old: lineStarts(lines.old), new: lineStarts(lines.new) };
    for (const side of ['old', 'new'] as const) {
      const triples = init.tokens?.[side];
      if (triples) this.#tokens[side] = { tokens: triples, starts: this.#starts[side] };
    }
    const text = this.#shown.new.map((added, index) =>
      added > 0 ? (lines.new[added - 1] ?? '') : (lines.old[this.#shown.old[index]! - 1] ?? ''),
    );

    this.dom = document.createElement('div');
    this.dom.className = 'lo-excerpt';
    this.dom.setAttribute(SCOPE_ATTRIBUTE, 'file');
    parent.append(this.dom);
    this.#mode = init.threads ?? 'between';
    this.dom.classList.toggle('is-beside', this.#mode === 'beside');
    this.#beside = new Beside(this.#besideHost());
    // Both sides' numbers with a diff; the range's side's alone without one.
    const sides: readonly Side[] = init.diff ? ['old', 'new'] : [this.#side];
    const view = new EditorView({
      parent: this.dom,
      state: EditorState.create({
        doc: text.join('\n'),
        extensions: [
          codeEditor(init.nonce, () => this.#tell()),
          keepsFocus(this.#showBox),
          // Its lines, and the threads and boxes between them, are rows a block cuts between.
          EditorView.contentAttributes.of({ 'aria-label': init.path, [ROWS_ATTRIBUTE]: '' }),
          sides.map((side) => this.#numbers(side)),
          threadLane(),
          marking((doc, first, last) => this.#marks(doc, first, last)),
          moreRow(this.#shown.more),
          blockField,
          highlighting({
            lineAt: (line) => {
              const added = this.#shown.new[line - 1] ?? 0;
              if (added > 0) return { file: 0, side: 'new', line: added };
              const old = this.#shown.old[line - 1] ?? 0;
              return old > 0 ? { file: 0, side: 'old', line: old } : undefined;
            },
            tokens: (_file, side) => this.#tokens[side],
          }),
        ],
      }),
    });
    this.#view = view;
    if (text.length <= DRAWN_WHOLE) drawWhole(view);
    hearFind(view, on.find);
    addCodeEditor(view, {
      // Lo's motions stop at changes, files and threads, which an excerpt doesn't go between.
      jump: () => undefined,
      jumped: (from, to) => {
        const { doc } = view.state;
        const before = this.#spot(doc.lineAt(Math.min(from, doc.length)).number);
        const after = this.#spot(doc.lineAt(Math.min(to, doc.length)).number);
        if (JSON.stringify(before) !== JSON.stringify(after)) this.#on.jumped(before, after);
      },
      // What a key did is said once Vim is done with it, never what it passed through.
      settled: () => {
        if (view.hasFocus) this.#tell();
      },
    });
    this.#stops.push(
      onVimMode(view, (mode) => {
        if (view.hasFocus && !handlingKey(view)) this.#tellMode(mode);
      }),
      setScopeSource(this.dom, this),
      tips(this.dom, (control) => this.#tipOf(control)),
    );
    this.dom.addEventListener('contextmenu', (event) => this.#contextMenu(event));
    this.#plus = new Plus(
      {
        // In the editor, so what watches the page for what it draws doesn't hear of it.
        root: view.dom,
        // The page around it scrolls, with whatever it's in.
        scrolls: this.dom.ownerDocument,
        command: viewControls.commentOnBlock,
        editors: () => [view],
        targetAt: (_view, line) => {
          const target = this.#targetAt(line);
          return target.kind === 'line' ? target : undefined;
        },
        inset: () => 0,
        band: () => this.#visible(),
        held: () => this.#drag !== undefined,
      },
      this.#pressPlus,
    );
    // An end of an open box's bracket drags, and its click does nothing.
    this.dom.addEventListener('pointerdown', this.#pressHandle);
    this.#handleTips = new HandleTips(this.dom);
    this.#stops.push(() => this.#handleTips.destroy());
    this.dom.addEventListener('click', this.#clicked);
    // Across a lane's cell, the mark it's on is the stem nearest it, which a move can change.
    this.dom.addEventListener('pointerover', this.#hoverMark, { passive: true });
    this.dom.addEventListener('pointermove', this.#hoverMark, { passive: true });
    this.dom.addEventListener('pointerleave', this.#hoverMark, { passive: true });
    // What's under a still pointer changes as the view scrolls under it, which no move tells.
    this.dom.addEventListener('pointerover', this.#pointRange, { passive: true });
    this.dom.addEventListener('pointermove', this.#pointRange, { passive: true });
    this.dom.addEventListener('pointerleave', this.#pointRange, { passive: true });
    this.dom.addEventListener('focusin', this.#focusRelight);
    this.dom.addEventListener('focusout', this.#focusRelight);
    // The reader's pointer or key in the excerpt lets go of what waits in it; in a thread, what
    // becomes of the thread's size next is theirs.
    for (const type of TOUCH) this.dom.addEventListener(type, this.#touched, { capture: true });
    document.addEventListener('scroll', this.#scrolled, { capture: true, passive: true });
    for (const type of INPUT) {
      window.addEventListener(type, this.#elsewhere, { capture: true, passive: true });
    }
    requestAnimationFrame(() => {
      this.#drawn = true;
    });
    setVimKeys(init.vimKeys);
  }

  /** The gutter of `side`'s line numbers, the stale ones marked on the range's side. */
  #numbers(side: Side) {
    const numbers = this.#shown[side];
    const widest = numbers.reduce((most, number) => Math.max(most, number), 0);
    return gutter({
      class: `cm-lineNumbers lo-inlinenumbers lo-inlinenumbers--${side}`,
      lineMarker: (view, block) => {
        const number = numbers[view.state.doc.lineAt(block.from).number - 1] ?? 0;
        if (number === 0) return null;
        return new NumberMarker(String(number), side === this.#side && this.#stale.has(number));
      },
      lineMarkerChange: (update) =>
        update.transactions.some((transaction) =>
          transaction.effects.some((effect) => effect.is(staleChanged)),
        ),
      initialSpacer: () => new NumberMarker(String(Math.max(9, widest)), false),
    });
  }

  /** The changed lines and words on document lines `first` to `last`, on both sides. */
  #marks(doc: Text, first: number, last: number): Range<Decoration>[] {
    const diff = this.#diff;
    if (!diff) return [];
    const out: Range<Decoration>[] = [];
    for (const side of ['old', 'new'] as const) {
      const numbers = this.#shown[side];
      let low = Infinity;
      let high = -Infinity;
      for (let line = first; line <= last; line++) {
        const number = numbers[line - 1] ?? 0;
        if (number === 0) continue;
        low = Math.min(low, number);
        high = Math.max(high, number);
      }
      if (low > high) continue;
      const lineFrom = (number: number): number => doc.line(this.#docLine(side, number)!).from;
      out.push(...fileMarks({ index: 0, diff, moves: [], side, lineFrom }, low, high));
    }
    return out;
  }

  /**
   * What the threads' lane draws, as the diff's does (`Beside.lane`): a bubble beside each line
   * threads end on, and a bracket up each thread's range from its first line, or from the first
   * line shown where the excerpt starts after it. The excerpt runs its bubbles' clicks itself.
   */
  #lane(): LaneUpdate {
    const { ranges, bubbles, handles } = this.#beside.lane('inline', 0);
    const { doc } = this.#view.state;
    return laneUpdate(doc, { from: 0, to: doc.length }, ranges, bubbles, {
      command: false,
      beside: this.#mode === 'beside',
      lit: this.#lit.stems.threads,
      handles,
    });
  }

  // What's lit ---------------------------------------------------------------------------------

  /** What the excerpt lights now: one range's rows, and the stems in their lit colours. */
  #lit: Lit = UNLIT;
  /** The range the pointer is on in the excerpt: a mark, a stem, a card. */
  #pointed: LitRange | undefined;
  /** Between lines, the new comment's box that had focus last, while it's open. */
  #pickedBox: CommentBox | undefined;
  /** Between lines, the document lines each new comment's box is on, first to last. */
  readonly #boxSpans = new Map<CommentBox, { from: number; to: number }>();

  /**
   * Lights what should be lit now, as the diff does: a popover pinned or a comment box open on a
   * line, else what the pointer is on.
   */
  #relight(): void {
    for (const box of this.#boxSpans.keys()) if (box.hasFocus) this.#pickedBox = box;
    if (this.#pickedBox && !this.#boxSpans.has(this.#pickedBox)) this.#pickedBox = undefined;
    const between = this.#mode === 'between' && this.#pickedBox !== undefined;
    // The lines a drag picks are picked over everything else, and one from an end of a box's
    // bracket keeps the bracket lit.
    const dragged = this.#drag?.started === true ? this.#drag : undefined;
    const lit = lightOf({
      pinned: dragged
        ? { picked: 'box' in dragged ? { lane: 'threads', key: dragged.key } : undefined }
        : this.#mode === 'beside'
          ? this.#beside.pinnedLight()
          : between
            ? { picked: undefined }
            : undefined,
      focused: this.#beside.focusedCard(),
      pointed: this.#pointed ?? this.#beside.pointedCard,
    });
    const was = this.#lit;
    this.#lit = lit;
    const rows = this.#litRows(lit);
    if (!sameLit(litOf(this.#view.state), rows)) this.#view.dispatch({ effects: setLit.of(rows) });
    if (!sameKeys(was.stems.threads, lit.stems.threads)) {
      this.#view.dispatch({ effects: setLane.of([this.#lane()]) });
    }
  }

  /** The excerpt's rows what's lit covers, as runs of its document lines, or none. */
  #litRows(lit: Lit): LitRows | null {
    let lines:
      { from: { side: Side; line: number }; end: { side: Side; line: number } } | undefined;
    const drag = this.#drag;
    if (lit.picked && drag?.started) {
      const { side, anchor, end } = drag;
      lines = {
        from: { side, line: Math.min(anchor, end) },
        end: { side, line: Math.max(anchor, end) },
      };
    } else if (lit.picked) {
      if (this.#mode === 'beside') {
        const box = this.#beside.pickedBox();
        lines = box && { from: box.from ?? box.place, end: box.place };
      } else {
        const span = this.#pickedBox && this.#boxSpans.get(this.#pickedBox);
        return span ? { rows: [span], picked: true } : null;
      }
    } else if (lit.range?.lane === 'threads') {
      lines = this.#beside.linesOf(lit.range.key);
    }
    const covered = lines && this.#laneRange(lines.from, lines.end);
    if (!lines || !covered) return null;
    // A range on one side's lines leaves out the rows of the other side's between them.
    const side = lines.from.side === lines.end.side ? lines.from.side : undefined;
    const rows: { from: number; to: number }[] = [];
    for (let line = covered.from; line <= covered.to; line++) {
      if (side !== undefined && (this.#shown[side][line - 1] ?? 0) === 0) continue;
      const last = rows.at(-1);
      if (last && last.to === line - 1) last.to = line;
      else rows.push({ from: line, to: line });
    }
    return { rows, picked: lit.picked };
  }

  /** The pointer moved, or left the excerpt: the range it's on lights at once. */
  readonly #pointRange = (event: PointerEvent): void => {
    let next: LitRange | undefined;
    const { target } = event;
    if (event.type !== 'pointerleave' && target instanceof Element) {
      // A thread's stem or mark before a draft's in one cell, as the preview takes it.
      const under = rangeUnder(event, (key) => !isDraftKey(key)) ?? rangeUnder(event);
      const card = target.closest<HTMLElement>('.lo-diffthread [data-thread-id]')?.dataset.threadId;
      if (under) next = { lane: under.kind, key: under.key };
      else if (card !== undefined) next = { lane: 'threads', key: card };
    }
    if (sameRange(next, this.#pointed)) return;
    this.#pointed = next;
    this.#relight();
  };

  /** Focus moved in the excerpt or out of it: what it's in may light another range. */
  readonly #focusRelight = (): void =>
    queueMicrotask(() => {
      if (this.dom.isConnected) this.#relight();
    });

  /**
   * The document lines a range from `from` to `end` covers, as its bracket draws it: from the top
   * where it starts before the first line shown, with no tick there. None where the excerpt shows
   * neither end.
   */
  #laneRange(
    from: { side: Side; line: number },
    end: { side: Side; line: number },
  ): LaneLines | undefined {
    const last = this.#docLine(end.side, end.line);
    if (last === undefined) return undefined;
    const shown = this.#docLine(from.side, from.line);
    const start = shown ?? (from.line < this.#docLines[from.side].first ? 1 : undefined);
    if (start === undefined) return undefined;
    return {
      from: Math.min(start, last),
      to: Math.max(start, last),
      tick: shown !== undefined,
      foot: true,
    };
  }

  /** The line of the excerpt document line `line` shows, or, with none, the header's place. */
  #placeAt(line: number): At {
    const spot = this.#spot(line);
    return spot.kind === 'line'
      ? { file: 0, side: spot.at.side, line: spot.at.line }
      : { file: 0, side: this.#side, line: 0 };
  }

  /** The box that scrolls around it, as it's first asked for. */
  #scrollBox(): HTMLElement {
    this.#scroller ??= scrollerOf(this.dom);
    return this.#scroller;
  }

  /** What its threads beside lines ask of it: its one editor, and the scroll around it. */
  #besideHost(): BesideHost {
    const box = (): HTMLElement => this.#scrollBox();
    return {
      root: this.dom,
      get scroller() {
        return box();
      },
      nonce: this.#nonce,
      // One popover for every excerpt in the scroll, as an overview's code blocks have: out in
      // the scroll, where its own right-click doesn't reach, so the popover says what was clicked.
      popover: (pop) => sharedPop(pop),
      menu: (target, x, y) => this.#on.menu(target, x, y),
      mode: () => this.#mode,
      threadsIn: (file) => (file === 0 ? this.#byPlace : undefined),
      fileOf: (id) => (id === this.#id ? 0 : undefined),
      threadPlace: (id) => this.#threadPlace(id),
      threadOpen: (id) => this.#hosts.get(id)?.open ?? false,
      panes: () => PANES,
      lanePanes: () => PANES,
      activePane: () => 'inline',
      popPane: () => 'inline',
      viewOf: () => this.#view,
      hasLines: (_pane, file) => file === 0,
      drawsLine: (at) => at.line > 0,
      docLine: (_pane, at) => this.#docLine(at.side, at.line) ?? 1,
      placeAt: (_pane, line) => this.#placeAt(line),
      otherRow: () => undefined,
      laneRange: (_pane, _file, from, end) => this.#laneRange(from, end),
      room: (): PopRoom => {
        const scroller = box();
        return {
          scroll: scroller.scrollTop,
          height: scroller.clientHeight,
          width: scroller.clientWidth,
          edge: scroller.offsetWidth - scroller.clientLeft,
          end: scroller.scrollHeight,
          header: 0,
        };
      },
      scrollBy: (by) => {
        box().scrollTop += by;
      },
      putCursor: (_pane, line) => {
        this.#view.dispatch({ selection: { anchor: this.#view.state.doc.line(line).from } });
      },
      focusLine: (at) => this.#focusLine(this.#docLine(at.side, at.line) ?? 1),
      cursorCovered: () => this.#cursorCovered(),
      marksChanged: () => this.#view.dispatch({ effects: setLane.of([this.#lane()]) }),
      relight: () => this.#relight(),
      // It folds no line, so a box's line is always shown, and nothing holds the line a box left.
      keep: () => {},
      showLine: () => {},
      boxShown: () => {},
      moveBox: (moved, at) => this.#moveBox(moved, at),
      handles: true,
    };
  }

  /** Where thread `id` ends, if it's drawn. */
  #threadPlace(id: string): At | undefined {
    for (const threads of this.#byPlace.values()) {
      const at = threads.find((thread) => thread.id === id)?.at;
      if (at && 'line' in at) return { file: 0, side: at.side, line: at.line };
    }
    return undefined;
  }

  /**
   * A control's tip: what a click on it does. The `+` and a draft's own mark run a command, whose
   * label and key it says, or why it can't run, which also dims it. A thread's mark beside lines has
   * none: what the pointer resting on it shows is its thread.
   */
  #tipOf(control: HTMLElement): Tip | undefined {
    const end = handleEnd(control);
    if (end !== undefined) return this.#handleTips.quiet ? undefined : handleTip(end);
    const { tip, command } = control.dataset;
    if (control.dataset.beside !== undefined) return undefined;
    if (command === undefined) return tip === undefined ? undefined : { label: tip };
    const target = control === this.#plus.dom ? this.#plus.target : this.#markTarget(control);
    const shown = target ? controlOf(command, target) : undefined;
    if (!shown) return undefined;
    if (shown.off === undefined) control.removeAttribute('aria-disabled');
    else control.setAttribute('aria-disabled', 'true');
    if (shown.off !== undefined) return { label: shown.off };
    return { label: tip ?? shown.label, keys: shown.keys };
  }

  /** What a mark in the lane runs its command on: the line it's beside, by where it is. */
  #markTarget(control: HTMLElement): LineTarget | HeaderTarget | undefined {
    const cell = control.closest('.cm-gutterElement');
    if (!cell || !this.#view.dom.contains(cell)) return undefined;
    const view = this.#view;
    const height = cell.getBoundingClientRect().top + 1 - view.documentTop;
    return this.#targetAt(view.state.doc.lineAt(view.lineBlockAtHeight(height).from).number);
  }

  /**
   * A click on the `+`, or on its line's number, comments on that line, and with Shift on the lines
   * from the cursor's to it, while the cursor shows and both are on one side.
   */
  #clickedPlus(event: MouseEvent): void {
    event.preventDefault();
    // A drag from it ran Comment as it was let go, or dropped it: the click it ends in is none.
    if (!this.#plus.takesClick()) return;
    const { target, row } = this.#plus;
    if (!target || !row) return;
    const { state, hasFocus } = this.#view;
    const cursor = this.#placeAt(state.doc.lineAt(state.selection.main.head).number);
    const { side, line } = this.#placeAt(row.line);
    this.#plus.hide();
    const spans = event.shiftKey && hasFocus && cursor.side === side && cursor.line !== line;
    runControl(
      viewControls.commentOnBlock,
      spans ? { kind: 'line', at: this.#spanOf(side, cursor.line, line) } : target,
    );
  }

  /** The lines of `side` from `one` to `other`, whichever is first, as the caller names them. */
  #spanOf(side: Side, one: number, other: number): Span {
    return { file: this.#id, side, from: Math.min(one, other), to: Math.max(one, other) };
  }

  /**
   * A click on a thread's bubble collapses its thread, or expands it again. Beside lines, a click
   * on a thread's mark pins its popover and takes focus into it, or closes it, and one on a draft's
   * own opens its box again, as `⏎` on its line does.
   */
  readonly #clicked = (event: MouseEvent): void => {
    if (event.target instanceof Node && this.#plus.dom.contains(event.target)) {
      this.#clickedPlus(event);
      return;
    }
    if (this.#mode === 'beside') {
      const draft =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>('.lo-bubble[data-draft]')
          : null;
      const command = draft?.dataset.command;
      if (draft && command !== undefined && event.button === 0 && this.dom.contains(draft)) {
        const target = this.#markTarget(draft);
        if (!target) return;
        event.preventDefault();
        runControl(command, target);
        return;
      }
      const marked = this.#beside.markOf(event);
      if (!marked || event.button !== 0) return;
      event.preventDefault();
      this.#beside.clicked(marked.at);
      return;
    }
    const bubble =
      event.target instanceof Element ? event.target.closest<HTMLElement>('.lo-bubble') : null;
    const id = bubble?.dataset.thread;
    if (!bubble || id === undefined || !this.dom.contains(bubble)) return;
    event.preventDefault();
    this.openThread(id, 'toggle');
  };

  /** The pointer came over something, or left: a mark it rests on beside lines previews it. */
  readonly #hoverMark = (event: PointerEvent): void => this.#beside.hover(event);

  /** The document line that shows line `number` of `side`, if the excerpt shows it. */
  #docLine(side: Side, number: number): number | undefined {
    const { first, lines } = this.#docLines[side];
    return lines[number - first];
  }

  // Data -------------------------------------------------------------------------------------

  setTokens(side: Side, triples: Uint32Array): void {
    this.#tokens[side] = { tokens: triples, starts: this.#starts[side] };
    this.#view.dispatch({ effects: tokensChanged.of(null) });
  }

  setStale(lines: readonly number[]): void {
    this.#stale = new Set(lines);
    this.#view.dispatch({ effects: staleChanged.of(null) });
  }

  setThreads(
    threads: readonly ThreadView[],
    render: RenderThread,
    options: { readonly popover?: RenderPopover } = {},
  ): void {
    this.#hosts.render = render;
    this.#given = threads;
    if (options.popover) this.#beside.render = options.popover;
    this.#rename(threads);
    const next = this.#placed(threads);
    // A search of the page looks at its code, and not at what's said on it.
    if (next.size > 0) this.dom.setAttribute(UNSEARCHED_ATTRIBUTE, 'comments');
    else this.dom.removeAttribute(UNSEARCHED_ATTRIBUTE);
    if (this.#mode === 'beside') {
      this.#placeBeside(next);
      return;
    }
    for (const placed of next.values()) for (const thread of placed) this.#hosts.take(thread);
    // Threads that would come, go or move on a line on screen wait for it to leave the screen.
    // What comes under the line of a box, open or sent and still drawn, is what the reader sent:
    // it comes now.
    const changes = changedLines(this.#threads, next).filter(
      (line) => !this.#boxes.has(line) && !this.#rooms.has(line),
    );
    if (this.#drawn && changes.some((line) => this.#lineOnScreen(line))) {
      this.#waiting = next;
      this.#dropThreads();
      return;
    }
    this.#showThreads(next);
  }

  /**
   * The threads drawn that `threads` gives another id go by it from now on, as the diff view's do:
   * each stays the thread it was, its card, its mark and the pointer on it.
   */
  #rename(threads: readonly ThreadView[]): void {
    const names = newNames(
      threads,
      (id) =>
        this.#hosts.get(id) !== undefined ||
        [...this.#threads.values()].some((drawn) => drawn.some((thread) => thread.id === id)),
    );
    if (names.size === 0) return;
    this.#hosts.rename(names);
    this.#setDrawn(new Map([...this.#threads].map(([line, drawn]) => [line, named(drawn, names)])));
    this.#pointed = rangeNamed(this.#pointed, names);
    this.#beside.rename(names);
  }

  /** The threads on lines the excerpt shows, by the document line they're under. */
  #placed(threads: readonly ThreadView[]): Map<number, ThreadView[]> {
    const next = new Map<number, ThreadView[]>();
    const given = new Set<string>();
    for (const thread of threads) {
      const { at } = thread;
      const line = 'line' in at && at.file === this.#id && this.#docLine(at.side, at.line);
      if (!line || given.has(thread.id)) continue;
      given.add(thread.id);
      const there = next.get(line);
      if (there) there.push(thread);
      else next.set(line, [thread]);
    }
    return next;
  }

  /** Draws `next` as the threads under their lines, in place of those drawn. */
  #showThreads(next: Map<number, ThreadView[]>): void {
    this.#waiting = undefined;
    this.#setDrawn(next);
    this.#dropThreads();
    this.#drawBlocks();
  }

  /** `next` is what's drawn now, by the document line each is under, and by where each is. */
  #setDrawn(next: Map<number, ThreadView[]>): void {
    this.#threads = next;
    const byPlace = new Map<string, ThreadView[]>();
    for (const threads of next.values()) {
      for (const thread of threads) {
        if (!('line' in thread.at)) continue;
        const key = `${thread.at.side}:${thread.at.line}`;
        byPlace.set(key, [...(byPlace.get(key) ?? []), thread]);
      }
    }
    this.#byPlace = byPlace;
  }

  /**
   * Beside lines, `next` is what's drawn, at once, since nothing moves for it: marks of threads new
   * to a line fade in, once the excerpt is on the page, and the popover shows what changed. Not
   * yet drawn, as the mode changes, what it draws then is drawn.
   */
  #placeBeside(next: Map<number, ThreadView[]>, switching = false): void {
    const seen = this.#drawn && !switching;
    // A sent box in the popover goes as the threads at its line change, which bring what it sent.
    this.#beside.takeThreads(() => {
      const was = this.#byPlace;
      this.#setDrawn(next);
      if (!seen) return;
      for (const [key, threads] of this.#byPlace) {
        const before = new Set((was.get(key) ?? []).map(({ id }) => id));
        for (const { id } of threads) if (!before.has(id)) this.#beside.arrive(id);
      }
    });
    if (switching) return;
    this.#drawBlocks();
    this.#beside.refresh();
  }

  setThreadsMode(mode: ThreadsMode): void {
    if (mode === this.#mode) return;
    // A box open closes, keeping its draft, wherever it's drawn: in the popover, or under its line,
    // where what boxes sent and closed still show goes too. Between lines nothing opens the
    // popover. Focus in a box goes to its line.
    this.#beside.switching(mode);
    this.#switching = true;
    try {
      // Each one leaving takes it out of the map this goes through, which a `Map` allows.
      for (const box of this.#boxes.values()) box.composer.leave();
    } finally {
      this.#switching = false;
    }
    for (const box of this.#rooms.values()) box.destroy();
    this.#rooms.clear();
    this.#mode = mode;
    this.dom.classList.toggle('is-beside', mode === 'beside');
    // What waited or was held is drawn as threads show now.
    this.#waiting = undefined;
    this.#held.clear();
    const next = this.#placed(this.#given);
    if (mode === 'beside') {
      this.#hosts.drop(() => true);
      this.#placeBeside(next, true);
      this.#drawBlocks();
      return;
    }
    for (const placed of next.values()) for (const thread of placed) this.#hosts.take(thread);
    this.#showThreads(next);
  }

  pinThread(id: string, focus = false): boolean {
    if (this.#mode === 'beside') {
      const place = this.#threadPlace(id);
      const line = place && this.#docLine(place.side, place.line);
      if (line !== undefined) this.#show(line);
    }
    return this.#beside.pinThread(id, focus);
  }

  pinned(): readonly string[] {
    return this.#beside.pinned();
  }

  popoverPinned(): boolean {
    return this.#beside.popoverPinned();
  }

  closePopover(): boolean {
    return this.#beside.closePopover();
  }

  hasFocus(): boolean {
    return this.dom.contains(document.activeElement) || this.#beside.hasFocus();
  }

  /** Takes down the threads neither drawn nor waiting to be. */
  #dropThreads(): void {
    const kept = new Set<string>();
    for (const threads of this.#threads.values()) for (const { id } of threads) kept.add(id);
    for (const threads of this.#waiting?.values() ?? []) for (const { id } of threads) kept.add(id);
    this.#hosts.drop((host) => {
      if (kept.has(host.id)) return false;
      this.#held.delete(host);
      return true;
    });
  }

  openThread(id: string, open: boolean | 'toggle'): boolean {
    if (this.#mode === 'beside') return this.#beside.openThread(id, open);
    const host = this.#hosts.get(id);
    if (!host) return false;
    // The reader's doing: it takes its own height.
    this.#held.delete(host);
    host.letGo();
    host.setOpen(open === 'toggle' ? !host.open : open);
    // Its bubble says so.
    this.#view.dispatch({ effects: setLane.of([this.#lane()]) });
    const line = host.open ? this.#lineUnder(host) : undefined;
    if (line !== undefined) this.#show(line, host.dom);
    return true;
  }

  compose(
    at: Place | Span | { thread: string },
    draft: string,
    on: ComposerEvents,
    frame?: BoxFrame,
    options: ComposeOptions = {},
  ): Composer {
    if (this.#mode === 'beside') return this.#composeBeside(at, draft, on, frame, options);
    const line = this.#boxLine(at);
    if (line === undefined) throw new Error('A comment box goes under a line the excerpt shows.');
    const focus = options.focus !== false;
    const open = this.#boxes.get(line);
    if (open) {
      this.#show(line, open.dom);
      if (focus) open.focus();
      return open.composer;
    }
    const where = 'thread' in at ? this.#spot(line) : { kind: 'line' as const, at };
    if (where.kind !== 'line')
      throw new Error('A comment box goes under a line the excerpt shows.');
    const thread = 'thread' in at ? at.thread : this.#threadOn(line);
    const target: LineTarget =
      thread === undefined
        ? { kind: 'line', at: where.at }
        : { kind: 'line', at: where.at, thread };
    // A key in the box names it too, for the caller's commands on the box.
    if (options.name !== undefined) target.box = options.name;
    const box = new CommentBox({
      target,
      draft,
      on,
      frame,
      nonce: this.#nonce,
      hint: options.hint,
      escape: (closed) => {
        const keep = closed.text.trim() !== '';
        this.#closeBox(closed, this.#switching ? 'dismiss' : 'escape');
        on.close(keep);
      },
      // Held, the box stays, and focus goes back to its line: the one it's under now, where its
      // lines changed.
      leave: (left) => {
        if (!left.dom.contains(document.activeElement)) return;
        this.#focusLine(this.#lineOfBox(left) ?? line);
      },
      close: (closed, landed) => this.#closeBox(closed, landed ? 'landed' : 'sent'),
      dismiss: (closed) => this.#closeBox(closed, 'dismiss'),
      move: (moved, to) => this.#moveBox(moved, to),
      lines: (to) => on.lines?.(to),
    });
    // A box opened where one's room is kept takes its place.
    this.#rooms.get(line)?.destroy();
    this.#rooms.delete(line);
    this.#boxes.set(line, box);
    if (!('thread' in at)) this.#boxPlaces.set(box, this.#placesOf(at));
    // A new comment's lines are picked while it has focus, or had it last, from the top where they
    // start above the first line shown. A box on a thread's line is a reply.
    if (thread === undefined && !('thread' in at)) {
      const span =
        'line' in at
          ? undefined
          : this.#laneRange(
              { side: at.side, line: Math.min(at.from, at.to) },
              { side: at.side, line: Math.max(at.from, at.to) },
            );
      this.#boxSpans.set(box, { from: Math.min(span?.from ?? line, line), to: line });
    }
    this.#drawBlocks();
    this.#show(line, box.dom);
    if (focus) box.focus();
    return box.composer;
  }

  /**
   * Beside lines, a box in the popover (`Beside.compose`), pinned: a new comment's under the last
   * line it's on, a reply's or an edit's in its thread.
   */
  #composeBeside(
    at: Place | Span | { thread: string },
    draft: string,
    on: ComposerEvents,
    frame: BoxFrame | undefined,
    options: ComposeOptions,
  ): Composer {
    const written = 'thread' in at ? at.thread : undefined;
    const place = 'thread' in at ? this.#threadPlace(at.thread) : this.#boxPlace(at);
    const line = place && this.#docLine(place.side, place.line);
    if (!place || line === undefined) {
      throw new Error('A comment box goes under a line the excerpt shows.');
    }
    // A box the caller named is one of its own: a reply's beside a comment on the same line.
    const key = options.name === undefined ? placeKey(place) : `${placeKey(place)}|${options.name}`;
    const from =
      'from' in at && Math.min(at.from, at.to) !== place.line
        ? { side: at.side, line: Math.min(at.from, at.to) }
        : undefined;
    const spot = 'thread' in at ? this.#spot(line) : { kind: 'line' as const, at };
    if (spot.kind !== 'line') throw new Error('A comment box goes under a line the excerpt shows.');
    const thread = written ?? this.#threadOn(line);
    const target: LineTarget =
      thread === undefined ? { kind: 'line', at: spot.at } : { kind: 'line', at: spot.at, thread };
    // A key in the box names it too, for the caller's commands on the box.
    if (options.name !== undefined) target.box = options.name;
    this.#show(line);
    return this.#beside.compose({ key, place, from, target, written }, draft, on, frame, options);
  }

  /** Where a new comment's box on `at` is: its last line, and its first where it starts above. */
  #placesOf(at: Place | Span): { place: At; from: { side: Side; line: number } | undefined } {
    const last = 'line' in at ? at.line : Math.max(at.from, at.to);
    const first = 'line' in at ? at.line : Math.min(at.from, at.to);
    return {
      place: { file: 0, side: at.side, line: last },
      from: first < last ? { side: at.side, line: first } : undefined,
    };
  }

  /** Between lines, the document line box `box` is under, or was as it stepped aside. */
  #lineOfBox(box: CommentBox): number | undefined {
    for (const [line, open] of this.#boxes) if (open === box) return line;
    return this.#aside?.box === box ? this.#aside.line : undefined;
  }

  /**
   * Moves a new comment's box, `box`, to lines `at` the excerpt shows, as `Composer.move` says:
   * beside lines in the popover, placed again under the new last line; between lines from under its
   * last line to under the new one in one change, the box's element moved into the new block, so
   * the lines above both stay where they are. Then the scroll around it scrolls the least that shows
   * the box whole. Says whether it moved: not to a line another box is under.
   */
  #moveBox(box: CommentBox, at: Place | Span): boolean {
    if (box.thread !== undefined || at.file !== this.#id) return false;
    const line = this.#boxLine(at);
    if (line === undefined) return false;
    const { place, from } = this.#placesOf(at);
    const thread = this.#threadOn(line);
    const target: LineTarget =
      thread === undefined ? { kind: 'line', at } : { kind: 'line', at, thread };
    const was = box.target;
    const name = was.kind === 'line' ? was.box : undefined;
    if (name !== undefined) target.box = name;
    if (this.#mode === 'beside') {
      const open = this.#beside.boxPlace;
      if (!open || open.line === 0) return false;
      const key = name === undefined ? placeKey(place) : `${placeKey(place)}|${name}`;
      this.#show(line);
      return this.#beside.moveBox(box, { key, place, from, target, written: undefined });
    }
    const old = this.#lineOfBox(box);
    if (old === undefined || (line !== old && this.#boxes.has(line))) return false;
    const focused = box.hasFocus;
    box.retarget(target);
    this.#boxPlaces.set(box, { place, from });
    const span = from && this.#laneRange(from, place);
    this.#boxSpans.set(box, { from: Math.min(span?.from ?? line, line), to: line });
    // Stepped aside for a drag, it waits there, and comes back under the new line as that ends.
    if (this.#aside?.box === box) {
      this.#aside = { box, line };
      this.#relight();
      return true;
    }
    this.#boxes.delete(old);
    // A box moved where one's room is kept takes its place.
    if (line !== old) {
      this.#rooms.get(line)?.destroy();
      this.#rooms.delete(line);
    }
    this.#boxes.set(line, box);
    this.#drawBlocks();
    this.#show(line, box.dom);
    // Focus in it stays in it, which the block it left took out of the page.
    if (focused) box.focusShown();
    box.reveal();
    this.#relight();
    return true;
  }

  /** The line `at` names, or a span's last, as the popover places a box, if the excerpt has it. */
  #boxPlace(at: Place | Span): At | undefined {
    if (at.file !== this.#id) return undefined;
    return { file: 0, side: at.side, line: 'line' in at ? at.line : Math.max(at.from, at.to) };
  }

  setDrafts(drafts: readonly DraftMark[]): void {
    this.#beside.setDrafts(drafts);
  }

  lines(side: Side): readonly number[] {
    const lines: number[] = [];
    for (let line = 1; line <= this.#view.state.doc.lines; line++) {
      const at = this.#placeAt(line);
      if (at.line > 0 && at.side === side) lines.push(at.line);
    }
    return lines;
  }

  openDraft(at: Place | { readonly thread: string }): boolean {
    return this.#beside.openDraft(at);
  }

  /** The document line a box for `at` goes under: a line, a span's last line, or a thread's. */
  #boxLine(at: Place | Span | { thread: string }): number | undefined {
    if ('thread' in at) {
      for (const [line, threads] of this.#threads) {
        if (threads.some((thread) => thread.id === at.thread)) return line;
      }
      return undefined;
    }
    if (at.file !== this.#id) return undefined;
    return this.#docLine(at.side, 'line' in at ? at.line : Math.max(at.from, at.to));
  }

  /**
   * The thread a key on document line `line` acts on: the only one under it, or beside lines, of
   * those whose mark is on it, the first the popover lists, or else the shortest range over it.
   */
  #threadOn(line: number): string | undefined {
    if (this.#mode === 'beside') {
      const at = this.#placeAt(line);
      return at.line === 0 ? undefined : this.#beside.threadAt(at);
    }
    const threads = this.#threads.get(line);
    return threads?.length === 1 ? threads[0]!.id : undefined;
  }

  /**
   * Takes a box away: `Esc Esc`, the reader's, gives its line focus; once its comment was sent, or
   * as its draft goes elsewhere, focus goes to its line only if it was in the box. A box sent on
   * screen stays drawn as it is, as the room it took, until the thread that draws its comment takes
   * its place, or it goes with what waits there. `landed`, that thread is drawn or about to be: the
   * box goes with it if it's measured within two frames, and by itself then.
   */
  #closeBox(box: CommentBox, how: 'escape' | 'sent' | 'landed' | 'dismiss'): void {
    // A drag from an end of its bracket ends with it, the box back in its place first.
    const drag = this.#drag;
    if (drag && 'box' in drag && drag.box === box) {
      drag.stop?.();
      this.#endDrag(drag, false);
    }
    const found = [...this.#boxes].find(([, open]) => open === box);
    if (!found) return;
    const [line] = found;
    const focused = how === 'escape' || box.dom.contains(document.activeElement);
    this.#boxes.delete(line);
    this.#boxSpans.delete(box);
    this.#boxPlaces.delete(box);
    const kept = (how === 'sent' || how === 'landed') && this.#drawn && this.#lineOnScreen(line);
    if (kept) this.#rooms.set(line, box);
    if (kept && how === 'landed') {
      const go = (): void => {
        if (this.#rooms.get(line) !== box) return;
        this.#rooms.delete(line);
        this.#drawBlocks();
        box.destroy();
      };
      requestAnimationFrame(() => requestAnimationFrame(go));
    }
    this.#drawBlocks();
    if (focused) this.#focusLine(line);
    if (!kept) box.destroy();
    // Its lines are no longer picked.
    this.#relight();
  }

  /** Brings the box `field` is in back on screen, drawn, as the reader types in it out of sight. */
  readonly #showBox = (field: HTMLElement): void => {
    const found = [...this.#boxes].find(([, box]) => box.dom.contains(field));
    if (!found) return;
    const [line, box] = found;
    const { from } = this.#view.state.doc.line(line);
    this.#view.dispatch({ effects: EditorView.scrollIntoView(from, { y: 'center' }) });
    this.#view.lineBlockAtHeight(0);
    box.reveal();
  };

  /** Gives focus to document line `line`, the cursor on it. */
  #focusLine(line: number): void {
    this.#view.dispatch({ selection: { anchor: this.#view.state.doc.line(line).from } });
    this.#view.focus();
  }

  /** The document line thread `host` is drawn under. */
  #lineUnder(host: ThreadHost): number | undefined {
    for (const [line, threads] of this.#threads) {
      if (threads.some((thread) => thread.id === host.id)) return line;
    }
    return undefined;
  }

  // Picking lines ----------------------------------------------------------------------------

  /**
   * A press on the `+`: a move of 4 px or more starts picking lines from its line, whose far end
   * follows the pointer's row, held on the lines of its side the excerpt shows, and lets go into
   * Comment on them. A press let go with no move is the `+`'s click, on its line.
   */
  readonly #pressPlus = (event: PointerEvent): void => {
    const { target, row, dimmed } = this.#plus;
    // Dimmed, it comments on nothing: its click says why.
    if (!target || !row || dimmed || this.#drag) return;
    const { side, line } = this.#placeAt(row.line);
    const drag: PlusDrag = {
      row,
      target,
      side,
      anchor: line,
      end: line,
      started: false,
      stop: undefined,
    };
    const stop = pickLines(this.#plus.dom, event, {
      follow: (y) => this.#followPlus(drag, y),
      band: () => this.#paneBand(),
      scroll: (by) => this.#scrollPane(by),
      known: () => true,
      end: () => {
        this.#endPlus(drag);
        // Back on its own line, it's the `+`'s click there; else Comment on the lines it picked.
        const span = this.#spanOf(side, drag.anchor, drag.end);
        runControl(
          viewControls.commentOnBlock,
          span.from === span.to ? target : { kind: 'line', at: span },
        );
      },
      cancel: () => this.#endPlus(drag),
      click: () => {
        if (this.#drag === drag) this.#drag = undefined;
      },
    });
    if (!stop) return;
    drag.stop = stop;
    this.#drag = drag;
  };

  /**
   * The pointer at `y` in a drag from the `+`: its far end goes to the row there, the rows between
   * take the picked ground, and the `+` stays filled on its first line. The words its tip says.
   */
  #followPlus(drag: PlusDrag, y: number): string {
    if (!drag.started) {
      drag.started = true;
      this.#plus.drag();
    }
    drag.end = this.#endAt(drag, y, 0);
    this.#relight();
    this.#plus.hold(drag.row.view, drag.row.line);
    return linesWords(drag.side, drag.anchor, drag.end);
  }

  /** A drag from the `+` let go or dropped: what it drew goes. */
  #endPlus(drag: PlusDrag): void {
    if (this.#drag !== drag) return;
    this.#drag = undefined;
    this.#plus.release();
    this.#relight();
  }

  /**
   * Where `drag`'s far end rests with the pointer at `y`: the line of its side on the row there, or
   * the nearest toward the end that stays, never past that one the way `way` holds it to.
   */
  #endAt({ side, anchor }: Drag, y: number, way: -1 | 0 | 1): number {
    const view = this.#view;
    const start = this.#docLine(side, anchor);
    if (start === undefined) return anchor;
    const band = this.#visible();
    const at = Math.max(band.top + 1, Math.min(band.bottom - 1, y));
    const row = view.state.doc.lineAt(view.lineBlockAtHeight(at - view.documentTop).from).number;
    const toward = way < 0 ? Math.min(row, start) : way > 0 ? Math.max(row, start) : row;
    const onSide = (line: number): boolean => {
      const place = this.#placeAt(line);
      return place.line > 0 && place.side === side;
    };
    return this.#placeAt(restingEnd(start, toward, onSide)).line;
  }

  /**
   * A press on an end of an open box's bracket, a handle: a move of 4 px or more drags that end to
   * the pointer's row, to the nearest line the excerpt shows on the box's side, toward the other
   * end, never past it, and on one line either way. The box steps aside meanwhile, and once it's
   * let go goes under the new last line, as the caller moves it, or back where it was; focus goes
   * back where it was. `Esc` puts the lines back. A press let go with no move does nothing.
   */
  readonly #pressHandle = (event: PointerEvent): void => {
    const { target } = event;
    const handle = target instanceof Element ? target.closest<HTMLElement>('.lo-handle') : null;
    if (!handle || this.#drag || !this.#view.dom.contains(handle)) return;
    const end = handleEnd(handle);
    const key = handle.dataset.handleRange;
    const control = handle.closest<HTMLElement>('.cm-gutter');
    const open = key === undefined ? undefined : this.#handled(key);
    if (!open || !control || end === undefined || key === undefined) return;
    const { box, place, from } = open;
    const first = from?.line ?? place.line;
    const drag: EndDrag = {
      box,
      key,
      side: place.side,
      anchor: end === 'first' ? place.line : first,
      end: end === 'first' ? first : place.line,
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
      band: () => this.#paneBand(),
      scroll: (by) => this.#scrollPane(by),
      known: () => true,
      end: () => this.#endDrag(drag, true),
      cancel: () => this.#endDrag(drag, false),
      click: () => {
        if (this.#drag === drag) this.#drag = undefined;
      },
    });
    if (!stop) return;
    drag.stop = stop;
    this.#drag = drag;
  };

  /**
   * The new comment's box whose bracket in the lane is range `key`, with handles at its ends: the
   * popover's, beside lines, or one open under its line, between them.
   */
  #handled(
    key: string,
  ): { box: CommentBox; place: At; from: { side: Side; line: number } | undefined } | undefined {
    if (this.#mode === 'beside') {
      const picked = this.#beside.pickedBox();
      return picked && boxDraftKey(picked.place, picked.from) === key ? picked : undefined;
    }
    for (const [box, { place, from }] of this.#boxPlaces) {
      if (boxDraftKey(place, from) === key) return { box, place, from };
    }
    return undefined;
  }

  /**
   * The pointer at `y` in a drag from an end of an open box's bracket: that end goes to the row
   * there, or the nearest line toward the other end on the box's side, never past the other; the
   * bracket and the picked rows follow it. The box steps aside as the drag starts. The words its
   * tip says.
   */
  #followEnd(drag: EndDrag, y: number): string | undefined {
    if (this.#drag !== drag) return undefined;
    // Its box gone, or threads shown the other way, meanwhile: it's dropped.
    if (this.#handled(drag.key)?.box !== drag.box) {
      this.#endDrag(drag, false);
      drag.stop?.();
      return undefined;
    }
    if (!drag.started) {
      drag.started = true;
      this.#stepAside(drag.box, true);
    }
    drag.end = this.#endAt(drag, y, drag.way);
    const { key, side, anchor, end } = drag;
    this.#beside.drag({ key, file: 0, side, anchor, end });
    this.#relight();
    return linesWords(side, anchor, end);
  }

  /**
   * Where the scroll around the excerpt shows what it holds, on the page: a drag from a handle
   * scrolls it with the pointer near its top or its foot, not near the foot of the block the
   * excerpt is cut off in, which the end stops at.
   */
  #paneBand(): Band {
    const scroller = this.#scrollBox();
    const height = window.innerHeight;
    if (scroller === scroller.ownerDocument.body) return { top: 0, bottom: height };
    const { top, bottom } = scroller.getBoundingClientRect();
    return { top: Math.max(0, top), bottom: Math.min(height, bottom) };
  }

  /** A drag that picks lines scrolls the scroll around the excerpt `by` pixels: whether it moved. */
  #scrollPane(by: number): boolean {
    const scroller = this.#scrollBox();
    const before = scroller.scrollTop;
    scroller.scrollTop = before + by;
    return scroller.scrollTop !== before;
  }

  /**
   * A drag from an end of an open box's bracket let go, `letGo`, or dropped: the bracket is the
   * box's again, and the box comes back, under the lines picked where the caller moves it there
   * (`Composer.move`), else where it was. Focus goes back where it was.
   */
  #endDrag(drag: EndDrag, letGo: boolean): void {
    if (this.#drag !== drag) return;
    this.#handleTips.dragEnded(drag.started);
    this.#drag = undefined;
    this.#beside.drag(undefined);
    const { box } = drag;
    if (!drag.started) {
      this.#relight();
      return;
    }
    const from = Math.min(drag.anchor, drag.end);
    const to = Math.max(drag.anchor, drag.end);
    const changed = letGo && (from !== drag.first || to !== drag.place.line);
    const before = box.target;
    // Beside lines the popover comes back first, so it's placed by its size where it goes.
    this.#stepAside(box, false);
    if (changed) box.relines?.({ file: this.#id, side: drag.side, from, to });
    // Between lines, back where it was, as nothing moved it: the caller may move it soon.
    if (this.#mode === 'between' && box.target === before) this.#drawBlocks();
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
   * leaves; between lines its block leaves the flow, the lines above it staying where they are. Or
   * it's let back, `false`: beside lines the popover comes back where it's placed; between lines
   * it's under its line again as the blocks are next drawn, where it's moved or where it was.
   */
  #stepAside(box: CommentBox, aside: boolean): void {
    if (!aside) {
      // Whichever way threads show now, as they may have changed meanwhile.
      this.#beside.stepAside(false);
      const was = this.#aside;
      this.#aside = undefined;
      if (was && !this.#boxes.has(was.line)) this.#boxes.set(was.line, was.box);
      return;
    }
    if (this.#mode === 'beside') {
      this.#beside.stepAside(true);
      return;
    }
    const line = this.#lineOfBox(box);
    if (line === undefined) return;
    this.#aside = { box, line };
    // It waits on the page, unseen, so focus in it is let go, not caught by what's around it as if
    // the box had gone; its block then draws without it.
    this.#parked.hidden = true;
    if (!this.#parked.isConnected) this.dom.append(this.#parked);
    this.#parked.append(box.dom);
    this.#boxes.delete(line);
    this.#drawBlocks();
  }

  // Holding ---------------------------------------------------------------------------------

  /**
   * Where what's visible of the page is, top to bottom: the window, within every element around the
   * excerpt that clips what it holds.
   */
  #visible(): { top: number; bottom: number } {
    let top = 0;
    let bottom = window.innerHeight;
    for (let element = this.dom.parentElement; element; element = element.parentElement) {
      const { overflowY } = getComputedStyle(element);
      if (overflowY === 'visible') continue;
      const box = element.getBoundingClientRect();
      top = Math.max(top, box.top);
      bottom = Math.min(bottom, box.bottom);
    }
    return { top, bottom };
  }

  /** Whether anything from `top` to `bottom` on the page is on screen. */
  #spanOnScreen(top: number, bottom: number): boolean {
    if (bottom <= top) return false;
    const visible = this.#visible();
    return bottom > visible.top && top < visible.bottom;
  }

  #onScreen(element: Element): boolean {
    const { top, bottom } = element.getBoundingClientRect();
    return this.#spanOnScreen(top, bottom);
  }

  /** Where document line `line` is on the page, with what's drawn under it. */
  #lineSpan(line: number): { top: number; bottom: number } {
    const view = this.#view;
    const { doc } = view.state;
    const top = view.documentTop + view.lineBlockAt(doc.line(line).from).top;
    const bottom =
      view.documentTop +
      (line < doc.lines ? view.lineBlockAt(doc.line(line + 1).from).top : view.contentHeight);
    return { top, bottom };
  }

  #lineOnScreen(line: number): boolean {
    const { top, bottom } = this.#lineSpan(line);
    return this.#spanOnScreen(top, bottom);
  }

  /**
   * Says document line `line` is being shown, with `under`, what opens under it, if anything does:
   * a block around the excerpt that cut any of it off shows whole first (`askToShowLine`).
   */
  #show(line: number, under?: Element): void {
    askToShowLine(this.#view, line, under);
  }

  /**
   * Whether a scroll could take what's from `top` to `bottom` on the page off screen, in the
   * nearest element around the excerpt that scrolls.
   */
  #canLeave(top: number, bottom: number): boolean {
    let scroller: Element | null = this.dom.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) {
      scroller = scroller.parentElement;
    }
    scroller ??= document.scrollingElement;
    if (!scroller) return false;
    const box =
      scroller === document.scrollingElement ? { top: 0 } : scroller.getBoundingClientRect();
    const from = top - box.top + scroller.scrollTop;
    const to = bottom - box.top + scroller.scrollTop;
    return to <= scroller.scrollHeight - scroller.clientHeight || from >= scroller.clientHeight;
  }

  /** Whether what's from `top` to `bottom` on the page may change now, as `letting` says. */
  #mayGo(letting: Letting, span: { top: number; bottom: number }): boolean {
    if (letting === 'all') return true;
    const shown = this.#spanOnScreen(span.top, span.bottom);
    if (letting === 'off') return !shown;
    return !shown || !this.#canLeave(span.top, span.bottom);
  }

  /**
   * What waits takes what it has now, as `letting` says: threads held at the height they were
   * drawn at, threads waiting for their lines, and the rooms of boxes sent. Waiting threads come
   * all at once, once none of the lines they change is held back; a room goes with them.
   */
  #letGo(letting: Letting): void {
    const held = [...this.#held].filter((host) =>
      this.#mayGo(letting, host.dom.getBoundingClientRect()),
    );
    for (const host of held) {
      this.#held.delete(host);
      host.letGo();
    }
    const rooms = [...this.#rooms.keys()].filter((line) =>
      this.#mayGo(letting, this.#lineSpan(line)),
    );
    const gone = rooms.flatMap((line) => this.#rooms.get(line) ?? []);
    for (const line of rooms) this.#rooms.delete(line);
    const next = this.#waiting;
    const changes = next ? changedLines(this.#threads, next) : [];
    if (next && changes.every((line) => this.#mayGo(letting, this.#lineSpan(line)))) {
      this.#showThreads(next);
    } else if (rooms.length > 0) {
      this.#drawBlocks();
    }
    for (const box of gone) box.destroy();
    if (held.length > 0) this.#view.requestMeasure();
  }

  /** The line of the sent box still drawn right after thread `host`, the last under its line. */
  #roomAfter(host: ThreadHost): number | undefined {
    for (const [line, threads] of this.#threads) {
      if (threads.at(-1)?.id === host.id) return this.#rooms.has(line) ? line : undefined;
    }
    return undefined;
  }

  /** Whether anything waits. */
  get #holding(): boolean {
    return this.#held.size > 0 || this.#rooms.size > 0 || this.#waiting !== undefined;
  }

  /** A scroll anywhere: what waits off screen now changes. */
  readonly #scrolled = (): void => {
    if (this.#holding) this.#letGo('off');
  };

  /**
   * The reader's input in the page around the excerpt, as the overview, or with nothing focused:
   * what no scroll can take off screen changes. Input in a dialog or the palette over the page, or
   * in another panel, isn't the page's. A pointer or key in the excerpt is `#touched`'s; the wheel
   * over it is the page's.
   */
  readonly #elsewhere = (event: Event): void => {
    const { target } = event;
    if (!this.#holding || !(target instanceof Node)) return;
    if (event.type !== 'wheel' && this.dom.contains(target)) return;
    if (!this.#page().contains(target) && !this.#unfocused(target)) return;
    this.#letGo('stuck');
  };

  /** The page the excerpt is in: the scope around its own, as the overview, or else the document. */
  #page(): Node {
    return this.dom.parentElement?.closest(`[${SCOPE_ATTRIBUTE}]`) ?? this.dom.ownerDocument;
  }

  /** Whether input at `target` is for nothing in particular: the page itself, with nothing focused. */
  #unfocused(target: Node): boolean {
    const { ownerDocument } = this.dom;
    if (target !== ownerDocument && target !== ownerDocument.body) return false;
    const focused = ownerDocument.activeElement;
    return focused === null || focused === ownerDocument.body;
  }

  /** The reader's pointer or key in the excerpt: what waits in it changes. */
  readonly #touched = (event: Event): void => {
    const { target } = event;
    if (target instanceof Element) {
      const host = this.#hosts.around(target);
      host?.touched();
    }
    if (this.#holding) this.#letGo('all');
  };

  /** Draws the threads and boxes under their lines, in place of those drawn. */
  #drawBlocks(): void {
    const { doc } = this.#view.state;
    const draw = (host: ThreadHost): void => this.#hosts.draw(host);
    // Beside lines, no thread is drawn in the flow.
    const under = this.#mode === 'between' ? this.#threads : new Map<number, ThreadView[]>();
    const lines = [
      ...new Set([...under.keys(), ...this.#boxes.keys(), ...this.#rooms.keys()]),
    ].toSorted((a, b) => a - b);
    if (lines.length === 0) {
      this.#view.dispatch({ effects: [setBlocks.of([]), setLane.of([this.#lane()])] });
      return;
    }
    const sizes = (this.#sizes ??= new ThreadSizes(this.#view.contentDOM));
    const blocks = lines.map((line) => {
      const hosts = (under.get(line) ?? []).flatMap((thread) => {
        const host = this.#hosts.get(thread.id);
        return host ? [host] : [];
      });
      const box = this.#boxes.get(line) ?? this.#rooms.get(line);
      const widget = new ThreadWidget(`x:${line}`, hosts, sizes, draw, box ? [box] : []);
      return Decoration.widget({ widget, block: true, side: 2 }).range(doc.line(line).to);
    });
    this.#view.dispatch({ effects: [setBlocks.of(blocks), setLane.of([this.#lane()])] });
  }

  // Moving -----------------------------------------------------------------------------------

  reveal(at: Target): boolean {
    const found = this.#lineOf(at);
    if (!found) return false;
    const line = this.#view.state.doc.line(found.line);
    // What Vim was in the middle of, such as a count typed before `⌃o`, ends here.
    this.clearPending();
    this.#view.dispatch({
      selection: { anchor: line.from + Math.min(found.column, line.length) },
      scrollIntoView: true,
    });
    return true;
  }

  /** The document line `at` names, and the column on it, if the excerpt shows it. */
  #lineOf(at: Target): { line: number; column: number } | undefined {
    switch (at.kind) {
      case 'line':
      case 'draft':
      case 'note': {
        const place = at.at;
        if (place.file !== this.#id) return undefined;
        const number = 'line' in place ? place.line : Math.max(place.from, place.to);
        const line = this.#docLine(place.side, number);
        if (line === undefined) return undefined;
        return { line, column: 'line' in place ? (place.column ?? 0) : 0 };
      }
      case 'header':
      case 'file':
        return at.file === this.#id ? { line: 1, column: 0 } : undefined;
      case 'thread':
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
        throw new Error(`A target Lo doesn’t know: ${JSON.stringify(at satisfies never)}`);
    }
  }

  focus(): void {
    this.#view.focus();
    // Said now: CodeMirror hears of focus a little later.
    this.#tell();
  }

  height(): number {
    // Until it has measured them, as off screen in one too long to draw whole, CodeMirror sizes the
    // gutters by its guess at each line's height; the lines themselves are laid out as they'll be.
    const view = this.#view;
    const around = this.dom.getBoundingClientRect().height - view.scrollDOM.offsetHeight;
    return around + view.contentDOM.getBoundingClientRect().height;
  }

  linesOnly(): boolean {
    const threads = this.#mode === 'between' ? this.#threads.size : 0;
    return threads + this.#boxes.size === 0 && !this.#holding;
  }

  destroy(): void {
    // A drag under way is dropped, and nothing comes of it.
    const drag = this.#drag;
    drag?.stop?.();
    if (drag && 'box' in drag) this.#endDrag(drag, false);
    this.#plus.destroy();
    // Focus in its code or its popover goes to the scroll around it, as the overview, not to the
    // page, once they're gone: the scroll found now, while the excerpt is in it.
    const active = this.dom.ownerDocument.activeElement;
    if (active && this.hasFocus()) {
      const scroller = this.#scrollBox();
      handOffFocus([active], () => [scroller]);
    }
    // Its popover goes first, with what it held, while its lines are there to say so.
    this.#beside.destroy();
    this.dom.removeEventListener('click', this.#clicked);
    this.dom.removeEventListener('pointerover', this.#hoverMark);
    this.dom.removeEventListener('pointermove', this.#hoverMark);
    this.dom.removeEventListener('pointerleave', this.#hoverMark);
    this.dom.removeEventListener('pointerover', this.#pointRange);
    this.dom.removeEventListener('pointermove', this.#pointRange);
    this.dom.removeEventListener('pointerleave', this.#pointRange);
    this.dom.removeEventListener('focusin', this.#focusRelight);
    this.dom.removeEventListener('focusout', this.#focusRelight);
    for (const type of TOUCH) this.dom.removeEventListener(type, this.#touched, { capture: true });
    document.removeEventListener('scroll', this.#scrolled, { capture: true });
    for (const type of INPUT) {
      window.removeEventListener(type, this.#elsewhere, { capture: true });
    }
    this.#held.clear();
    for (const box of this.#rooms.values()) box.destroy();
    this.#rooms.clear();
    for (const stop of this.#stops) stop();
    for (const box of this.#boxes.values()) box.destroy();
    this.#boxes.clear();
    this.#boxSpans.clear();
    this.#boxPlaces.clear();
    this.#parked.remove();
    this.#hosts.destroy();
    this.#sizes?.destroy();
    this.#view.destroy();
    this.dom.remove();
  }

  // Keys -------------------------------------------------------------------------------------

  keyState(): ReturnType<KeySource['keyState']> {
    const view = this.#view;
    const target = this.#target();
    return {
      mode: vimMode(view),
      pending: vimPending(view),
      count: vimCount(view),
      target,
      away: this.#away(target),
      plain: !vimOn(),
    };
  }

  /**
   * What of `target`, what a key at the cursor acts on, is out of sight, as once the page around the
   * block is scrolled: its line, its thread, or both. Its file is the block's.
   */
  #away({ thread }: LineTarget | HeaderTarget): Away | undefined {
    if (!this.#showing()) return undefined;
    // One a key just moved comes on screen as the editor measures.
    this.#view.lineBlockAtHeight(0);
    const line = this.#lineInSight();
    const seen = thread === undefined || (this.#threadInSight(thread) ?? line);
    const hidden = seen ? undefined : thread;
    if (line && hidden === undefined) return undefined;
    return {
      line: line ? undefined : () => this.#showCursor(),
      thread: hidden === undefined ? undefined : () => this.#showThreadAgain(hidden),
    };
  }

  /** Whether thread `id`'s card can be seen; nothing where it's open in none, but a mark by its line. */
  #threadInSight(id: string): boolean | undefined {
    if (this.#mode === 'beside') return this.#beside.threadInSight(id);
    const card = this.#hosts.get(id)?.dom;
    return card && inSight(card, this.#visible(), this.#view.defaultLineHeight);
  }

  /**
   * Brings thread `id`, the one at the cursor, back in sight: its card, or the line of its mark. Says
   * whether that moved it, or showed more of the block.
   */
  #showThreadAgain(id: string): boolean {
    const popover = this.#beside.bringThread(id);
    if (popover !== undefined) return popover;
    const card = this.#mode === 'between' ? this.#hosts.get(id)?.dom : undefined;
    // With its line far off the screen, neither is on the page.
    if (!card?.isConnected) return this.#showCursor();
    const { doc, selection } = this.#view.state;
    this.#show(doc.lineAt(selection.main.head).number, card);
    return reveal(card) || this.#threadInSight(id) === true;
  }

  /** Whether the cursor's line can be seen: on screen, and not behind something over it. */
  #lineInSight(): boolean {
    const { doc, selection } = this.#view.state;
    return lineInSight(this.#view, doc.lineAt(selection.main.head).from, this.#visible());
  }

  /** Whether the cursor's line is on screen, but behind something over it. */
  #cursorCovered(): boolean {
    const { doc, selection } = this.#view.state;
    const { from } = doc.lineAt(selection.main.head);
    return lineOn(this.#view, from, this.#visible()) !== undefined && !this.#lineInSight();
  }

  /**
   * Brings the cursor's line back in sight, in the middle of the screen, with Land on it. A popover
   * over it, this block's or another's, closes, keeping what's written in it. Says whether any of
   * that moved the line, or took what was over it away.
   */
  #showCursor(): boolean {
    const view = this.#view;
    const { number, from } = view.state.doc.lineAt(view.state.selection.main.head);
    const closed = this.#cursorCovered() && closeShared(this.#scrollBox());
    this.#show(number);
    const moved = movesLine(view, from, () =>
      view.dispatch({ effects: EditorView.scrollIntoView(from, { y: 'center' }) }),
    );
    landLine(view, number);
    return closed || moved || this.#lineInSight();
  }

  /** Whether the block is laid out, not hidden with the view it's in. */
  #showing(): boolean {
    return this.dom.isConnected && this.dom.getClientRects().length > 0;
  }

  atCursor(): DOMRect | undefined {
    return cursorBox(this.#view);
  }

  passKeys(keys: readonly string[]): void {
    passToVim(this.#view, keys);
  }

  clearPending(): void {
    clearVim(this.#view);
  }

  setVimKeys(keys: readonly VimKey[]): void {
    setVimKeys(keys);
  }

  /**
   * What a key acts on: the cursor's line, or the lines `v` selected when they start and end on
   * one side; the header of an excerpt with no lines. As the diff's do, the lines a key takes as
   * they show are `across` where they're more than one run of one side's: those `v` selected, the
   * other side's between them too; and with a count, as `4yy` takes, that many from the cursor's.
   */
  #target(): LineTarget | HeaderTarget {
    const view = this.#view;
    const { doc, selection } = view.state;
    const { head } = selection.main;
    const lines = selectedLines(view);
    const line = doc.line(lines.head);
    const column = Math.max(0, Math.min(head - line.from, line.length));
    const target = this.#targetAt(line.number, column);
    if (vimMode(view) !== 'visual') {
      const count = vimCount(view);
      if (count === undefined || count < 2 || target.kind !== 'line') return target;
      const last = Math.min(doc.lines, line.number + count - 1);
      return { ...target, across: this.#spansIn(line.number, last) };
    }
    const anchorLine = lines.anchor;
    const from = this.#spot(anchorLine);
    const to = this.#spot(line.number);
    const across = this.#spansIn(anchorLine, line.number);
    if (from.kind === 'line' && to.kind === 'line' && from.at.side === to.at.side) {
      const span: Span = {
        file: this.#id,
        side: to.at.side,
        from: Math.min(from.at.line, to.at.line),
        to: Math.max(from.at.line, to.at.line),
      };
      return isOnly(across, span) ? { kind: 'line', at: span } : { kind: 'line', at: span, across };
    }
    return target.kind === 'line' && across.length > 0 ? { ...target, across } : target;
  }

  /** The lines document lines `from` to `to` show, either way round: a run of one side's each. */
  #spansIn(from: number, to: number): Span[] {
    const spans: Span[] = [];
    for (let line = Math.min(from, to); line <= Math.max(from, to); line++) {
      const spot = this.#spot(line);
      if (spot.kind !== 'line') continue;
      const { side, line: number } = spot.at;
      const last = spans.at(-1);
      if (last?.side === side && last.to === number - 1) last.to = number;
      else spans.push({ file: this.#id, side, from: number, to: number });
    }
    return spans;
  }

  /**
   * What a key or a click on document line `line` acts on: its line and thread, or the header.
   * Beside lines, a draft's own mark on a line with no thread is said too (`draft`).
   */
  #targetAt(line: number, column?: number): LineTarget | HeaderTarget {
    const spot = this.#spot(line, column);
    if (spot.kind !== 'line') return spot;
    const thread = this.#threadOn(line);
    if (thread !== undefined) return { kind: 'line', at: spot.at, thread };
    const target: LineTarget = { kind: 'line', at: spot.at };
    if (this.#beside.draftOn(this.#placeAt(line))) target.draft = true;
    return target;
  }

  // Events -----------------------------------------------------------------------------------

  /**
   * Where document line `line` is, as the caller sees it: a line on the side it's on, the range's
   * side for an unchanged line; or, in an excerpt with no lines, its header.
   */
  #spot(line: number, column?: number): Spot {
    const numbers = { old: this.#shown.old[line - 1] ?? 0, new: this.#shown.new[line - 1] ?? 0 };
    const other: Side = this.#side === 'old' ? 'new' : 'old';
    const side = numbers[this.#side] > 0 ? this.#side : other;
    if (numbers[side] === 0) return { kind: 'header', file: this.#id, side: this.#side };
    const place: Place = { file: this.#id, side, line: numbers[side] };
    if (column !== undefined) place.column = column;
    return { kind: 'line', at: place };
  }

  /** Says where the cursor is, and Vim's mode, if either changed. */
  #tell(): void {
    const { state } = this.#view;
    const head = state.selection.main.head;
    const line = state.doc.lineAt(head);
    if (this.#mode === 'beside') {
      this.#beside.cursorMoved('inline', line.number, this.#placeAt(line.number));
    }
    const spot = this.#spot(line.number, head - line.from);
    const said = JSON.stringify(spot);
    if (said !== this.#said.cursor) {
      this.#said.cursor = said;
      this.#on.cursor(spot);
    }
    this.#tellMode(vimMode(this.#view));
  }

  #tellMode(mode: Mode): void {
    if (mode === this.#said.mode) return;
    this.#said.mode = mode;
    this.#on.mode(mode);
  }

  /** A right-click on the code: the menu of the thread or the line under the pointer. */
  #contextMenu(event: MouseEvent): void {
    const { target } = event;
    if (event.defaultPrevented || !(target instanceof Element)) return;
    if (!this.#view.dom.contains(target)) return;
    // A comment box is text, which the system's own menu serves.
    if (target.closest('.lo-diffcomposer')) return;
    const thread = this.#hosts.around(target);
    if (thread) {
      event.preventDefault();
      // On a comment of it, the comment's own menu: what Edit and Delete act on.
      const comment = commentIn(thread.dom, target);
      this.#on.menu(
        {
          kind: 'thread',
          thread: thread.id,
          collapsed: !thread.open,
          ...(comment === undefined ? {} : { comment }),
        },
        event.clientX,
        event.clientY,
      );
      return;
    }
    // A mark beside lines: its thread's menu, as on its card.
    const marked = this.#beside.markOf(event);
    if (marked) {
      event.preventDefault();
      this.#on.menu({ kind: 'thread', thread: marked.thread }, event.clientX, event.clientY);
      return;
    }
    const pos = this.#view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (pos === null) return;
    event.preventDefault();
    const line = this.#view.state.doc.lineAt(pos).number;
    this.#on.menu(this.#targetAt(line), event.clientX, event.clientY);
  }
}

/** A row under the lines shown that says how many more lines the change has. */
function moreRow(more: ExcerptLines['more']) {
  if (!more || more.after < 1) return [];
  const text = `${more.count} more line${more.count === 1 ? '' : 's'} in this change`;
  return EditorView.decorations.compute([], (state) =>
    Decoration.set(
      Decoration.widget({
        widget: new FileNoteWidget(0, { text }, false, false),
        block: true,
        side: 1,
      }).range(state.doc.line(more.after).to),
    ),
  );
}

/** Where each of one side's numbers shown is, as document lines: they're shown in order. */
function docLinesOf(numbers: readonly number[]): { first: number; lines: number[] } {
  const lines: number[] = [];
  let first = 0;
  numbers.forEach((number, index) => {
    if (number === 0) return;
    if (first === 0) first = number;
    lines[number - first] = index + 1;
  });
  return { first, lines };
}

/** The ids of the threads under a line, as one string. */
function idsOf(threads: readonly ThreadView[] | undefined): string {
  return (threads ?? []).map(({ id }) => id).join('\n');
}

/** The lines whose threads differ between `drawn` and `next`, by their ids, in order. */
function changedLines(
  drawn: ReadonlyMap<number, readonly ThreadView[]>,
  next: ReadonlyMap<number, readonly ThreadView[]>,
): number[] {
  return [...new Set([...drawn.keys(), ...next.keys()])]
    .filter((line) => idsOf(drawn.get(line)) !== idsOf(next.get(line)))
    .toSorted((a, b) => a - b);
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
