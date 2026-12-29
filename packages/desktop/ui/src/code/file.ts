// The whole-file view: one file, read-only, in one CodeMirror editor as tall as the file, inside a
// box that scrolls, as the diff view's sides are, so Lo's screen keys go by the box (`screen.ts`).
// Its editor is a code view's own, as the diff's are (`editor.ts`, `keys.ts`): no key changes its
// text or enters insert or replace mode, its jumps go to the caller as places, and its cursor
// doesn't blink. A peek opens under a line as a block of its own (`peek.ts`), and hints come into
// lines with the reader's next input, as in the diff. As a push changes the file, its lines change in
// place (`lines.ts`), so what the reader's in the middle of goes on.
//
// Callers see none of this: they name the file by their own id, places by that id, the file's side
// and a line, and reach the view only through `FileView` (`api.ts`). Keys reach it through the
// registry, which runs Lo's commands and hands the rest to Vim; the view is the `file` scope's
// `KeySource`.

import {
  type ChangeSet,
  EditorState,
  Prec,
  type Range,
  type SelectionRange,
  StateEffect,
  StateField,
  type Text,
} from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, lineNumbers } from '@codemirror/view';

import {
  type Away,
  type HeaderTarget,
  KEY_EVENT,
  type KeySource,
  type LineTarget,
  SCOPE_ATTRIBUTE,
  setScopeSource,
  type Target,
} from '../commands/index.ts';
import type { Finder } from '../find.ts';
import type {
  Anchor,
  FileEvents,
  FileInit,
  FileNow,
  FileView,
  FileViewport,
  InHand,
  LineChange,
  Mark,
  Mode,
  PeekFrame,
  PeekView,
  Place,
  Side,
  Spot,
  VimKey,
} from './api.ts';
import { lineAfter, linesStay } from './after.ts';
import { drawnBottom, drawnTop, lineOnScreen, partlyOnScreen } from './aligner.ts';
import { BoxPlace, hidesCursor } from './boxplace.ts';
import { codeEditor } from './editor.ts';
import { docFinder, findRoom, hearFind } from './find.ts';
import { type FileTokens, highlighting, lineStarts, tokensChanged } from './highlight.ts';
import { nextInHand } from './hand.ts';
import { columnAt, type HintAt, hintRanges, hintsOf, sameHintList } from './hints.ts';
import { keepsFocus } from './keepfocus.ts';
import { LAND_AT, LAND_ROOM, landLine } from './landing.ts';
import {
  addCodeEditor,
  clearVim,
  endSelection,
  handlingKey,
  hasSelected,
  installVim,
  onVimMode,
  ownChange,
  passToVim,
  selectedLines,
  setVimKeys,
  vimCount,
  vimMode,
  vimOn,
  vimPending,
  plainSelects,
} from './keys.ts';
import { editsOf } from './lines.ts';
import { marking, marksChanged } from './marks.ts';
import { PeekBlock, PeekWidget, peekShownAt } from './peek.ts';
import { heldByScreenKey } from './screen.ts';
import { cursorBox, lineInSight, lineOn, movesLine } from './sight.ts';
import { watchRests, type Word, wordAnchor, wordUnder } from './words.ts';

/** Opens a whole-file view of `init`'s file in `parent`, which tells `on` what happens in it. */
export function createFileView(parent: HTMLElement, init: FileInit, on: FileEvents): FileView {
  return new WholeFile(parent, init, on);
}

/** A line a mark picks out. */
const markedLine = Decoration.line({ class: 'lo-line-marked' });

/**
 * Shows a peek under a document line, or with `null` none. Not `undefined`: the editor's change
 * filter (`readOnly`) rejects every transaction the view didn't mark, which CodeMirror rebuilds
 * with the effects mapped, and mapping drops an effect whose value is undefined. A peek that closed
 * would then leave its block drawn, an empty band under the line.
 */
const setPeek = StateEffect.define<{ line: number; block: PeekBlock } | null>();

/** The peek open, as a block under its line. */
const peekField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(peeks, transaction) {
    for (const effect of transaction.effects) {
      if (!effect.is(setPeek)) continue;
      const open = effect.value;
      if (open === null) return Decoration.none;
      const widget = new PeekWidget(open.block);
      const at = transaction.state.doc.line(open.line).to;
      return Decoration.set(Decoration.widget({ widget, block: true, side: 1 }).range(at));
    }
    return peeks.map(transaction.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** The reader's input in the view, after which hints waiting for it come. */
const INPUT = ['wheel', KEY_EVENT, 'click'] as const;

/** Where a line of a text a push changes is in the one it makes: always one of its lines. */
type LineInto = (line: number) => number;

/**
 * Where each line of a file of `count` lines is once `changes` make it one of `lines`, as the editor
 * counts them: what's in its place where it's gone, or the last line where nothing is. The one line
 * drawn of a file that had none is where the first is.
 */
function lineInto(changes: readonly LineChange[], count: number, lines: number): LineInto {
  if (count === 0) return () => 1;
  return (line) => Math.min(lineAfter(changes, line).line, lines);
}

class WholeFile implements FileView {
  readonly dom: HTMLElement;
  readonly finder: Finder;
  readonly #view: EditorView;
  readonly #on: FileEvents;
  readonly #id: string;
  readonly #side: Side;
  /** Where each push put the lines there were before it, first to last, for places kept since. */
  readonly #pushes: LineInto[] = [];
  /** How many lines the file has. A file with none shows one empty line, which is its header. */
  #count: number;
  #starts: Int32Array;
  #tokens: FileTokens | undefined;
  /** The lines the marks pick out, as ranges of lines, first to last. */
  #marked: readonly { from: number; to: number }[];
  /** The hints drawn, and those given last while they wait for the reader's next input. */
  #hints: readonly HintAt[];
  #wantedHints: readonly HintAt[] | undefined;
  /** Hints waiting for the input that let them go to be handled. */
  #settling: ReturnType<typeof setTimeout> | undefined;
  /** The peek open, under a line. */
  #peek: { line: number; block: PeekBlock } | undefined;
  /** The numbers of what was last selected in it, and of the peek last opened. */
  #selection = 0;
  #peeked = 0;
  /** What the events last said, so each says only what changed. */
  readonly #said: { cursor?: string; mode: Mode } = { mode: 'normal' };
  readonly #stops: (() => void)[] = [];
  /** Where the box has the lines on the page. */
  readonly #place: BoxPlace;
  /**
   * The scroll the view asked the editor for, to where a line starts, and how far under the box's
   * top that line goes: only the box takes it.
   */
  #ownScroll: { readonly pos: number; readonly down: number } | undefined;

  constructor(parent: HTMLElement, init: FileInit, on: FileEvents) {
    installVim();
    this.#on = on;
    this.#id = init.id;
    this.#side = init.side ?? 'new';
    this.#count = init.lines.length;
    this.#starts = lineStarts(init.lines);
    if (init.tokens) this.#tokens = { tokens: init.tokens, starts: this.#starts };
    this.#marked = this.#ownMarks(init.marks ?? []);
    // Drawn with the rest, as the view comes.
    this.#hints = this.#ownHints(init.marks ?? []);

    this.dom = document.createElement('div');
    this.dom.className = 'lo-fileview';
    this.dom.setAttribute(SCOPE_ATTRIBUTE, 'file');
    parent.append(this.dom);
    const side = this.#side;
    const view = new EditorView({
      parent: this.dom,
      state: EditorState.create({
        doc: init.lines.join('\n'),
        extensions: [
          Prec.highest(
            EditorView.scrollHandler.of((editor, range) => this.#scrollOwn(editor, range)),
          ),
          codeEditor(init.nonce, () => this.#tell()),
          keepsFocus(),
          EditorView.contentAttributes.of({ 'aria-label': init.path }),
          lineNumbers({ formatNumber: (line) => (this.#count === 0 ? '' : String(line)) }),
          marking((doc, first, last) => this.#marks(doc, first, last)),
          highlighting({
            lineAt: (line) => (line <= this.#count ? { file: 0, side, line } : undefined),
            tokens: () => this.#tokens,
          }),
          peekField,
          EditorView.updateListener.of(({ selectionSet, startState, state }) => {
            if (selectionSet && !state.selection.eq(startState.selection)) {
              this.#selection = nextInHand();
            }
          }),
        ],
      }),
    });
    this.#view = view;
    addCodeEditor(view, {
      // Lo's motions stop at changes, files and threads, which a whole file hasn't.
      jump: () => undefined,
      jumped: (from, to) => {
        const { doc } = view.state;
        const before = doc.lineAt(Math.min(from, doc.length)).number;
        const after = doc.lineAt(Math.min(to, doc.length)).number;
        if (before === after) return;
        // Vim says where it goes before it's there: what an earlier jump has yet to scroll comes
        // first, so what's on screen is what the reader sees.
        if (handlingKey(view)) view.lineBlockAtHeight(0);
        queueMicrotask(() => {
          const { state } = view;
          // One of Vim's keys that go by the screen, as `H`, leaves the screen where it is.
          if (!view.dom.isConnected || heldByScreenKey(view)) return;
          if (state.doc.lineAt(state.selection.main.head).number === after) this.#bring(after, 0);
        });
        this.#on.jumped(this.#spot(before), this.#spot(after));
      },
      // What a key did is said once Vim is done with it, never what it passed through.
      settled: () => {
        if (view.hasFocus) this.#tell();
      },
    });
    hearFind(view, on.find);
    const go = (pos: number) => {
      const line = view.state.doc.lineAt(pos);
      this.#goTo(line.number, pos - line.from);
    };
    this.finder = docFinder(view, {
      here: () => this.#readerAt(),
      go,
      follow: (pos) => this.#follow(pos),
      keep: () => {
        const cursor = this.#follow(view.state.selection.main.from);
        const { line, offset } = this.viewport();
        const top = this.#follow(view.state.doc.line(line).from);
        return () => {
          go(cursor());
          this.scrollTo({ line: view.state.doc.lineAt(top()).number, offset });
        };
      },
    });
    this.#stops.push(
      onVimMode(view, (mode) => {
        if (view.hasFocus && !handlingKey(view)) this.#tellMode(mode);
      }),
      setScopeSource(this.dom, this),
    );
    this.#place = new BoxPlace(this.dom);
    this.dom.addEventListener('scroll', this.#place.scrolled, { passive: true });
    const box = new ResizeObserver(this.#keepPlace);
    box.observe(this.dom);
    this.#stops.push(() => box.disconnect());
    this.dom.addEventListener('contextmenu', (event) => this.#contextMenu(event));
    for (const type of INPUT) {
      this.dom.addEventListener(type, this.#afterInput, { passive: true, capture: true });
    }
    const { rested } = on;
    if (rested) this.#stops.push(watchRests(this.dom, (event) => this.#wordAt(event), rested));
    setVimKeys(init.vimKeys);
  }

  // Data -------------------------------------------------------------------------------------

  setTokens(triples: Uint32Array): void {
    this.#tokens = { tokens: triples, starts: this.#starts };
    this.#view.dispatch({ effects: tokensChanged.of(null) });
  }

  setMarks(marks: readonly Mark[]): void {
    this.#marked = this.#ownMarks(marks);
    this.#view.dispatch({ effects: marksChanged.of(null) });
    // Hints can make lines wrap anew: they wait for the reader's next input, unless the view isn't
    // shown.
    const hints = this.#ownHints(marks);
    this.#wantedHints = sameHintList(hints, this.#hints) ? undefined : hints;
    if (!this.#showing()) this.#letHintsGo();
  }

  setFile({ lines, changes, tokens, marks }: FileNow): void {
    const view = this.#view;
    const peek = this.#peek;
    const focused = peek?.block.hasFocus === true;
    // What's selected on lines that don't stay as they are is selected no more.
    if (!this.keepsSelected(changes)) endSelection(view);
    // What an earlier jump has yet to scroll comes first.
    view.lineBlockAtHeight(0);
    const edits = view.state.changes(editsOf(view.state.doc, this.#count, changes, lines));
    const doc = edits.apply(view.state.doc);
    const lineIn = lineInto(changes, this.#count, doc.lines);
    this.#pushes.push(lineIn);
    const read = this.#readAcross(changes, lineIn);
    const cursor = this.#cursorAcross(lineIn, edits, doc);
    this.#count = lines.length;
    this.#starts = lineStarts(lines);
    this.#tokens = tokens && { tokens, starts: this.#starts };
    this.#marked = this.#ownMarks(marks);
    // Hints given last come with the lines they're on.
    this.#wantedHints = undefined;
    this.#hints = this.#ownHints(marks);
    this.#peek = undefined;
    view.dispatch({
      changes: edits,
      selection: cursor,
      annotations: ownChange.of(true),
      effects: setPeek.of(null),
    });
    // On its own: a scroll asked for with a change goes no further than the text before it did.
    if (read) this.#showAt(read.line, read.down);
    peek?.block.destroy();
    if (focused) view.focus();
    // It's there at once, as the editor measures now, so the frame it's drawn in has it in place.
    if (this.#showing()) {
      view.lineBlockAtHeight(0);
      // It scrolls once more as it measures long lines above, whose height it only guessed.
      const top = read && drawnTop(view, view.state.doc.line(read.line).from);
      if (read && top !== undefined) {
        this.dom.scrollTop += top - this.dom.getBoundingClientRect().top - read.down;
      }
    }
    this.finder.changed();
  }

  keepsSelected(changes: readonly LineChange[] | undefined): boolean {
    const { doc, selection } = this.#view.state;
    const picked = vimMode(this.#view) === 'visual';
    return selection.ranges.every(
      ({ from, to, empty }) =>
        (empty && !picked) ||
        (changes !== undefined &&
          linesStay(changes, doc.lineAt(from).number, doc.lineAt(to).number)),
    );
  }

  selectedLines(): number {
    const { anchor, head } = selectedLines(this.#view);
    return Math.abs(head - anchor) + 1;
  }

  inHand(): InHand {
    return {
      selected: hasSelected(this.#view) ? this.#selection : undefined,
      peek: this.#peek ? this.#peeked : undefined,
    };
  }

  backTo(what: keyof InHand): void {
    if (what === 'selected') this.keyState().away?.line?.();
    const peek = what === 'peek' ? this.#peek : undefined;
    if (peek) this.reveal(this.#spot(peek.line));
    (peek?.block ?? this).focus();
  }

  /**
   * Where position `pos` of the text is by the time that's asked, whatever pushes did to the text:
   * on the line it was on, at its column, or on what's in that line's place.
   */
  #follow(pos: number): () => number {
    const { number, from } = this.#view.state.doc.lineAt(Math.max(0, pos));
    const since = this.#pushes.length;
    return () => {
      const line = this.#pushes.slice(since).reduce((at, lineIn) => lineIn(at), number);
      const now = this.#view.state.doc.line(line);
      return now.from + Math.min(pos - from, now.length);
    };
  }

  /**
   * The line that stays where it is on screen as `changes` are made: the one it is then, which
   * `lineIn` says of each, and how far under the top of the box. It's the cursor's, while that's on
   * screen, or else the first there, of those `changes` leave as they are; or where there's none,
   * what's in the first one's place.
   */
  #readAcross(
    changes: readonly LineChange[],
    lineIn: LineInto,
  ): { line: number; down: number } | undefined {
    const view = this.#view;
    const { doc, selection } = view.state;
    const screen = this.dom.getBoundingClientRect();
    const first = lineOnScreen(view, screen);
    if (!first) return undefined;
    const at = (number: number) => {
      const top = drawnTop(view, doc.line(number).from);
      return top !== undefined && top < screen.bottom ? top - screen.top : undefined;
    };
    const top = doc.lineAt(first.pos).number;
    const { from, number: cursor } = doc.lineAt(selection.main.head);
    const own = partlyOnScreen(view, from, screen) ? at(cursor) : undefined;
    if (own !== undefined && linesStay(changes, cursor, cursor)) {
      return { line: lineIn(cursor), down: own };
    }
    for (let line = top; line <= doc.lines; line += 1) {
      const down = at(line);
      if (down === undefined) break;
      if (linesStay(changes, line, line)) return { line: lineIn(line), down };
    }
    return { line: lineIn(top), down: first.top - screen.top };
  }

  /**
   * The cursor as `edits` of the text, which make it `doc`, are made: on its line, which `lineIn` says
   * where is, at its column, or on what's in its line's place. Nothing where the editor takes it
   * there itself, as it does what's selected.
   */
  #cursorAcross(lineIn: LineInto, edits: ChangeSet, doc: Text): { anchor: number } | undefined {
    const { state } = this.#view;
    const { head, empty } = state.selection.main;
    if (!empty) return undefined;
    const was = state.doc.lineAt(head);
    const line = doc.line(lineIn(was.number));
    const anchor = line.from + Math.min(head - was.from, line.length);
    return edits.mapPos(head, -1) === anchor ? undefined : { anchor };
  }

  /** The hints among `marks` on this file and side. */
  #ownHints(marks: readonly Mark[]): HintAt[] {
    return hintsOf(marks).get(this.#id)?.[this.#side] ?? [];
  }

  /** The reader's wheel, key or click: once it's handled, hints waiting for it come. */
  readonly #afterInput = (): void => {
    if (this.#wantedHints === undefined || this.#settling !== undefined) return;
    this.#settling = setTimeout(() => {
      this.#settling = undefined;
      this.#keepReading(() => this.#letHintsGo());
    });
  };

  /** The hints waiting for the reader's input are drawn. */
  #letHintsGo(): void {
    const wanted = this.#wantedHints;
    if (!wanted) return;
    this.#wantedHints = undefined;
    this.#hints = wanted;
    this.#view.dispatch({ effects: marksChanged.of(null) });
  }

  /** Whether the view shows anything: it isn't hidden, and it has room. */
  #showing(): boolean {
    const { dom } = this;
    const visible =
      !('checkVisibility' in dom) || dom.checkVisibility({ visibilityProperty: true });
    return visible && dom.clientHeight > 0;
  }

  /**
   * The lines `marks` pick out in this file and side, each range first to last. Overview markers
   * are the diff's, and hints are taken apart: they're left out.
   */
  #ownMarks(marks: readonly Mark[]): { from: number; to: number }[] {
    return marks.flatMap((mark) => {
      if (mark.kind !== 'lines' || mark.at.file !== this.#id || mark.at.side !== this.#side) {
        return [];
      }
      const { from, to } = mark.at;
      return [{ from: Math.min(from, to), to: Math.max(from, to) }];
    });
  }

  /** The marks on document lines `first` to `last`: lines picked out, and hints. */
  #marks(doc: Text, first: number, last: number): Range<Decoration>[] {
    const out: Range<Decoration>[] = [];
    const end = Math.min(last, this.#count);
    for (let line = first; line <= end; line++) {
      if (this.#marked.some(({ from, to }) => from <= line && line <= to)) {
        out.push(markedLine.range(doc.line(line).from));
      }
    }
    out.push(...hintRanges(this.#hints, first, end, (line, column) => columnAt(doc, line, column)));
    return out;
  }

  // Moving -----------------------------------------------------------------------------------

  reveal(at: Target): boolean {
    const found = this.#lineOf(at);
    if (!found) return false;
    this.#goTo(found.line, found.column);
    return true;
  }

  /**
   * Where the reader is, for a search to go on from: at the cursor, or the start of what's selected,
   * or, once they've scrolled away from its line, before the first line on screen.
   */
  #readerAt(): number {
    const view = this.#view;
    const { head, from } = view.state.selection.main;
    if (!this.#showing()) return from;
    // One a key just moved comes on screen as the editor measures.
    view.lineBlockAtHeight(0);
    const screen = this.dom.getBoundingClientRect();
    if (lineOn(view, view.state.doc.lineAt(head).from, screen)) return from;
    const top = lineOnScreen(view, screen);
    return top === undefined ? from : top.pos - 1;
  }

  /** Moves the cursor to line `number`, at `column`, and brings it on screen. */
  #goTo(number: number, column: number): void {
    const line = this.#view.state.doc.line(number);
    // What Vim was in the middle of, such as a count typed before `⌃o`, ends here.
    this.clearPending();
    // What an earlier jump has yet to scroll comes first.
    this.#view.lineBlockAtHeight(0);
    this.#view.dispatch({
      selection: { anchor: line.from + Math.min(column, line.length) },
    });
    this.#bring(number, LAND_ROOM);
  }

  /**
   * Brings line `number`, where the cursor just came, to where the code around it can be read, as
   * a jump in the diff lands: where it is, if it's on screen whole with `room` lines under it, or
   * else a quarter of the way down.
   */
  #bring(number: number, room: number): void {
    const view = this.#view;
    const { from } = view.state.doc.line(number);
    const { top: screen } = this.dom.getBoundingClientRect();
    const height = this.dom.clientHeight;
    const top = drawnTop(view, from);
    const bottom = drawnBottom(view, from);
    const under = room * view.defaultLineHeight;
    if (
      top !== undefined &&
      bottom !== undefined &&
      top >= screen + findRoom(view, this.dom.clientWidth) - 1 &&
      bottom + under <= screen + height + 1
    ) {
      return;
    }
    this.#showAt(number, height * LAND_AT);
  }

  land(at: Target): void {
    const found = this.#lineOf(at);
    if (!found) return;
    landLine(this.#view, found.line);
  }

  /** The document line `at` names, and the column on it, if it's in this file and side. */
  #lineOf(at: Target): { line: number; column: number } | undefined {
    switch (at.kind) {
      case 'line':
      case 'draft':
      case 'note': {
        const place = at.at;
        if (place.file !== this.#id || place.side !== this.#side) return undefined;
        if ('line' in place) return { line: this.#docLine(place.line), column: place.column ?? 0 };
        return { line: this.#docLine(Math.max(place.from, place.to)), column: 0 };
      }
      case 'header':
        return at.file === this.#id && at.side === this.#side ? { line: 1, column: 0 } : undefined;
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

  /** The document line of file line `line`, which is the file's last if it runs past it. */
  #docLine(line: number): number {
    return Math.min(Math.max(1, line), Math.max(1, this.#count));
  }

  showLine(line: number): void {
    this.#showAt(this.#docLine(line), 2 * this.#view.defaultLineHeight);
  }

  viewport(): FileViewport {
    const view = this.#view;
    // What a key or `reveal` moved comes on screen as the editor measures.
    view.lineBlockAtHeight(0);
    const top = this.dom.getBoundingClientRect().top - view.documentTop;
    const block = view.lineBlockAtHeight(Math.max(0, top));
    return { line: view.state.doc.lineAt(block.from).number, offset: top - block.top };
  }

  scrollTo({ line, offset }: FileViewport): void {
    this.#showAt(this.#docLine(line), -offset);
    // It's there at once, as the editor measures now, so what the reader does before the next frame
    // starts from there.
    if (this.#showing()) this.#view.lineBlockAtHeight(0);
  }

  /** Scrolls the box, and nothing around it, to put line `number` `down` pixels under its top. */
  #showAt(number: number, down: number): void {
    const pos = this.#view.state.doc.line(number).from;
    this.#ownScroll = { pos, down };
    this.#view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'start' }) });
  }

  /**
   * Takes the scroll `#showAt` asked for, once the editor has laid the line out. A move of the
   * cursor since, as `j` makes, scrolls as the editor does.
   */
  #scrollOwn(view: EditorView, range: SelectionRange): boolean {
    const own = this.#ownScroll;
    this.#ownScroll = undefined;
    if (own?.pos !== range.head) return false;
    const box = this.dom.getBoundingClientRect();
    const top = view.documentTop + view.lineBlockAt(range.head).top;
    this.dom.scrollTop += top - box.top - own.down;
    return true;
  }

  /**
   * The box moved or changed size, as when a banner over it comes or goes: its lines go back where
   * they were on the page, by scrolling, as the diff's do. As there, they go up with a box that moves
   * further than the scroll can go back, and down with one that would hide the cursor's row.
   */
  readonly #keepPlace = (): void => {
    const moved = this.#place.moved();
    if (moved === 0 || hidesCursor(this.#view, this.dom, moved)) {
      this.#place.take();
      return;
    }
    this.dom.scrollTop += moved;
    this.#place.madeUp();
  };

  peek(at: Place, peek: PeekView | undefined, frame?: PeekFrame): boolean {
    if (at.file !== this.#id || at.side !== this.#side) return false;
    if (at.line < 1 || at.line > this.#count) return false;
    const open = this.#peek;
    const view = this.#view;
    if (open?.line === at.line) {
      const { block } = open;
      if (peek) {
        this.#keepPeek(at.line, () => block.update(peek));
        return true;
      }
      const focused = block.hasFocus;
      this.#keepPeek(at.line, () => {
        this.#peek = undefined;
        block.destroy();
        view.dispatch({ effects: setPeek.of(null) });
      });
      if (focused) {
        // The cursor where it was as the peek opened.
        const line = view.state.doc.line(at.line);
        const column = Math.min(block.at.column ?? 0, line.length);
        view.dispatch({ selection: { anchor: line.from + column } });
        view.focus();
      }
      return true;
    }
    if (!peek) return false;
    // Focus in the code, or in the peek this one takes the place of, goes into it.
    const focused = view.hasFocus || open?.block.hasFocus === true;
    const block = new PeekBlock(at, peek, frame);
    const opened = { line: at.line, block };
    const shown = this.#keepPeek(at.line, () => {
      open?.block.destroy();
      this.#peek = opened;
      this.#peeked = nextInHand();
      view.dispatch({ effects: setPeek.of(opened) });
    });
    if (focused) block.focus();
    if (shown) this.#showPeek(opened);
    return true;
  }

  anchor(at: Place): Anchor | undefined {
    if (at.file !== this.#id || at.side !== this.#side) return undefined;
    if (at.line < 1 || at.line > this.#count || !this.#showing()) return undefined;
    const line = this.#view.state.doc.line(at.line);
    const pos = line.from + Math.min(Math.max(0, at.column ?? 0), line.length);
    return wordAnchor(this.#view, pos, this.dom.getBoundingClientRect());
  }

  /** The word under the pointer, if it's on one in a line of code, not in the peek. */
  #wordAt(event: PointerEvent): Word | undefined {
    const view = this.#view;
    const { target } = event;
    const line = target instanceof Element ? target.closest('.cm-line') : null;
    if (line?.parentElement !== view.contentDOM || this.#count === 0) return undefined;
    const word = wordUnder(view, event.clientX, event.clientY);
    if (!word) return undefined;
    const text = view.state.doc.lineAt(word.from);
    const at = {
      file: this.#id,
      side: this.#side,
      line: text.number,
      column: word.from - text.from,
    };
    return { key: `${word.from}:${word.to}`, at };
  }

  /**
   * Makes a change under line `line`, as a peek opening there: while some of the line is on screen,
   * it stays where it is, and so does all above it; off screen, above it or below, the first line
   * on screen does, so a peek opening or closing out of sight moves nothing in it. Says whether the
   * line was on screen.
   */
  #keepPeek(line: number, change: () => void): boolean {
    const view = this.#view;
    view.lineBlockAtHeight(0);
    const screen = this.dom.getBoundingClientRect();
    const pos = view.state.doc.line(line).from;
    const shown = partlyOnScreen(view, pos, screen);
    const kept = shown ? pos : lineOnScreen(view, screen)?.pos;
    if (kept === undefined) change();
    else this.#keepPos(kept, change);
    return shown;
  }

  /**
   * Brings `opened`, under a line on screen, on screen whole, once it's drawn: the least scroll
   * that ends it at the screen's foot, its line going no higher than the top, where a peek taller
   * than the room under it puts it. It's a jump the reader asked for, as `reveal`'s: the editor
   * scrolls to the line, the cursor on it where the peek has it. A peek on screen whole moves
   * nothing.
   */
  #showPeek(opened: { line: number; block: PeekBlock }): void {
    queueMicrotask(() => {
      if (this.#peek !== opened) return;
      const view = this.#view;
      view.lineBlockAtHeight(0);
      const line = view.state.doc.line(opened.line);
      // The line's box, which goes where the peek wants it, and its text, which the editor scrolls
      // to, a little under the box's top.
      const top = drawnTop(view, line.from);
      const text = view.coordsAtPos(line.from, 1);
      const { block } = opened;
      if (top === undefined || !text || !this.#showing() || !block.dom.isConnected) return;
      const bottom = block.dom.getBoundingClientRect().bottom;
      const screen = this.dom.getBoundingClientRect().top;
      const to = peekShownAt(top - screen, bottom - top, this.dom.clientHeight);
      if (to === undefined) return;
      // Its scroll is the editor's own, whatever the view asked for before it.
      this.#ownScroll = undefined;
      view.dispatch({
        selection: { anchor: line.from + Math.min(block.at.column ?? 0, line.length) },
        effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: to + text.top - top }),
      });
    });
  }

  /**
   * Makes a change that comes with the reader's input, keeping what they read where it is: the
   * cursor's line, while it's on screen, or else the first line on screen.
   */
  #keepReading(change: () => void): void {
    const view = this.#view;
    // The input's own scroll comes first, as `j`'s bringing the cursor on screen.
    view.lineBlockAtHeight(0);
    const screen = this.dom.getBoundingClientRect();
    const cursor = view.lineBlockAt(view.state.selection.main.head).from;
    const top = drawnTop(view, cursor);
    const onScreen = top !== undefined && top >= screen.top && top < screen.bottom;
    const pos = onScreen ? cursor : lineOnScreen(view, screen)?.pos;
    if (pos === undefined) change();
    else this.#keepPos(pos, change);
  }

  /** Makes a change, keeping the line at `pos` where it is on screen, and all above it. */
  #keepPos(pos: number, change: () => void): void {
    const view = this.#view;
    const before = drawnTop(view, pos);
    change();
    // The editor measures what changed now, as the box's scroll is put right.
    view.requestMeasure();
    view.lineBlockAtHeight(0);
    const after = drawnTop(view, pos);
    if (before !== undefined && after !== undefined && Math.abs(after - before) >= 0.5) {
      this.dom.scrollTop += after - before;
    }
  }

  focus(): void {
    this.#view.focus();
    // Said now: CodeMirror hears of focus a little later.
    this.#tell();
  }

  destroy(): void {
    clearTimeout(this.#settling);
    for (const stop of this.#stops) stop();
    this.#peek?.block.destroy();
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
      away: this.#away(),
      plain: !vimOn(),
      selects: plainSelects(view),
    };
  }

  /** While the cursor's line is out of sight, what brings it back. Its file is the one there is. */
  #away(): Away | undefined {
    const view = this.#view;
    if (!this.#showing()) return undefined;
    // One a key just moved comes on screen as the editor measures.
    view.lineBlockAtHeight(0);
    const { number, from } = view.state.doc.lineAt(view.state.selection.main.head);
    if (lineInSight(view, from, this.dom.getBoundingClientRect())) return undefined;
    return {
      line: () => {
        const down = this.dom.clientHeight * LAND_AT;
        const moved = movesLine(view, from, () => this.#showAt(number, down));
        landLine(view, number);
        return moved;
      },
    };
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

  /** What a key acts on: the cursor's line, or the lines `v` selected; the header of no lines. */
  #target(): LineTarget | HeaderTarget {
    const { doc, selection } = this.#view.state;
    const { head } = selection.main;
    const line = doc.lineAt(head);
    if (this.#count > 0 && vimMode(this.#view) === 'visual') {
      const lines = selectedLines(this.#view);
      const from = Math.min(lines.head, lines.anchor);
      const to = Math.max(lines.head, lines.anchor);
      return { kind: 'line', at: { file: this.#id, side: this.#side, from, to } };
    }
    return this.#targetAt(line.number, head - line.from);
  }

  /** What a key or a click on document line `line` acts on: the line, or the header. */
  #targetAt(line: number, column?: number): LineTarget | HeaderTarget {
    const spot = this.#spot(line, column);
    if (spot.kind !== 'line') return spot;
    const thread = this.#on.threadAt?.(line);
    return { kind: 'line', at: spot.at, ...(thread !== undefined && { thread }) };
  }

  // Events -----------------------------------------------------------------------------------

  /** Where document line `line` is, as the caller sees it: the file's line, or its header. */
  #spot(line: number, column?: number): Spot {
    if (this.#count === 0) return { kind: 'header', file: this.#id, side: this.#side };
    const place: Place = { file: this.#id, side: this.#side, line };
    if (column !== undefined) place.column = column;
    return { kind: 'line', at: place };
  }

  /** Says where the cursor is, and Vim's mode, if either changed. */
  #tell(): void {
    const { state } = this.#view;
    const head = state.selection.main.head;
    const line = state.doc.lineAt(head);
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

  /** A right-click on the code: the menu of the line under the pointer. */
  #contextMenu(event: MouseEvent): void {
    const { target } = event;
    if (event.defaultPrevented || !(target instanceof Node)) return;
    if (!this.#view.dom.contains(target)) return;
    const pos = this.#view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (pos === null) return;
    event.preventDefault();
    // At the column clicked, so what acts on a word, as `gd` does, acts on the one clicked.
    const line = this.#view.state.doc.lineAt(pos);
    this.#on.menu(this.#targetAt(line.number, pos - line.from), event.clientX, event.clientY);
  }
}
