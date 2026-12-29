// The review threads on an overview's code blocks, which another feature, such as the comments,
// places and draws, and the comments written on a block, where its threads show, with the marks of
// drafts not sent. A block asks for its threads as it's drawn, and again each time they change or
// how they show does, and gives them to its code view, which shows them as the diff does: beside
// its lines, in a popover the threader draws, one for every block in the overview, or between them,
// each in an element of its own; what would move a line on screen waits in the view. Between lines, a
// block waits a moment for its tab's threads before it's first drawn, so those on its lines come with
// it. Each block drawn is kept here while it is, as the keys and menus find it.

import type {
  BoxFrame,
  ComposeOptions,
  Composer,
  ComposerEvents,
  DraftMark,
  ExcerptView,
  Place,
  RenderPopover,
  RenderThread,
  Side,
  Span,
  ThreadsMode,
  ThreadView,
} from '@lo/ui/code';
import type { Target } from '@lo/ui/commands';
import { BLOCK_ATTRIBUTE, blockNumber } from '@lo/ui/overview';

import { waitLeft, type PullTab } from '../../tab/window/shared.ts';
import { blockId } from './blocks.ts';

/** A code block as drawn, as its threads are placed on it and comments are written on it. */
export interface DrawnBlock {
  /** The pull request's tab, by its view's id. */
  readonly tab: string;
  /**
   * What the block is known by, a restart included: the commit the overview describes and the file
   * and lines it points at ({@link blockKey}).
   */
  readonly key: string;
  /** Its id, as the block keys and menus name it. */
  readonly block: string;
  /** Its code view's id for its file, which the places of its threads and boxes name. */
  readonly file: string;
  /** The file's path at `commit`. */
  readonly path: string;
  /** The commit the overview describes, whose lines it shows. */
  readonly commit: string;
  /** The commit its older side starts from, for a stack's layer; none for the pull request's base. */
  readonly from: string | null;
  /**
   * The commit its older side's lines are of, where the pull request's changes start, as the local
   * copy last said while `commit` was the head on screen; none where it hasn't.
   */
  readonly start: string | null;
  /** The lines it points at, at `commit`, within the file. */
  readonly lines: { readonly start: number; readonly end: number };
  /** The lines its `:::code` names, as its key has them, past the file's end or not. */
  readonly named: { readonly start: number; readonly end: number };
}

/** A code block on screen, where a comment is written on its lines or in a thread on them. */
export interface WritingBlock {
  readonly block: DrawnBlock;
  /**
   * Opens a comment box with `draft` in it, on a line the block shows or the last line of a span,
   * or, beside lines, in a thread on its lines, a reply's or an edit's, with `frame` drawn around
   * its editor, focused unless `options.focus` is false: beside lines in its popover, between them
   * under the line. A box already open there is the one it gives. It throws for a line the block
   * doesn't show.
   */
  compose(
    at: Place | Span | { readonly thread: string },
    draft: string,
    on: ComposerEvents,
    frame?: BoxFrame,
    options?: ComposeOptions,
  ): Composer;
  /** Replaces the drafts its marks show beside lines, those whose boxes open in it. */
  setDrafts(drafts: readonly DraftMark[]): void;
  /** The lines of `side` it shows, in order, as a new comment's lines change within them. */
  lines(side: Side): readonly number[];
  /**
   * Beside lines, opens the box of the draft whose mark is on line `at`, or on thread `thread`'s
   * line, as a click on the mark does. Says whether there was one.
   */
  openDraft(at: Place | { readonly thread: string }): boolean;
  /** The threads of its popover pinned, by their ids: none while it's closed or a preview. */
  pinned(): readonly string[];
}

/** What places and draws the review threads on overview blocks, and opens the boxes there. */
export interface BlockThreads {
  /** The threads on `block`'s lines, placed on its code view's lines. */
  threadsOn(block: DrawnBlock): readonly ThreadView[];
  /**
   * Whether tab `tab`'s blocks wait for its threads no longer: beside lines they never do, and between
   * them until their first read ends, or there are none to read.
   */
  settled(tab: string): boolean;
  /**
   * What draws the threads of `tab`'s blocks in the elements a code view makes for them. A
   * thread's own button that opens or collapses it calls `toggle` with its id.
   */
  render(tab: PullTab, toggle: (thread: string) => void): RenderThread;
  /** How threads show in code now: between lines unless it says. */
  mode?(): ThreadsMode;
  /** What draws the threads of `tab`'s blocks in their popover, beside lines. */
  popover?(tab: PullTab): RenderPopover;
  /**
   * `block` was drawn: the boxes open on its lines open again there, between lines under them,
   * unfocused; beside lines only one the reader asked for opens, in its popover, and the rest are
   * the marks of their drafts.
   */
  drawn(block: WritingBlock): void;
}

/** A code block's threads' popover, beside lines, as the keys in it and on its lines act on it. */
export interface BlockPopover {
  /**
   * Pins the popover of the line thread `id` is on, the cursor on the line; with `focus`, focus
   * goes into it. Says whether there was one to pin.
   */
  pinThread(id: string, focus?: boolean): boolean;
  /**
   * Opens the box of the draft whose mark is on thread `thread`'s line, as a click on the mark
   * does. Says whether there was one.
   */
  openDraft(at: { readonly thread: string }): boolean;
  /** The threads of its popover pinned, by their ids. */
  pinned(): readonly string[];
  /** Whether its popover is pinned. */
  popoverPinned(): boolean;
  /** Closes its popover, focus in it going to its line. Says whether one was open. */
  closePopover(): boolean;
}

/**
 * How long, in milliseconds, a view's threads' first read has, from the view's first coming on
 * screen, before a block whose code is ready is drawn without them.
 */
const WAIT_FOR_THREADS = 1_000;

let current: BlockThreads | undefined;

/** Each tab's listeners, which ask for its blocks' threads again. */
const listeners = new Map<string, Set<() => void>>();

/** Takes `given` as what places and draws the blocks' threads. Returns a function that lets it go. */
export function blockThreadsWith(given: BlockThreads): () => void {
  current = given;
  for (const tab of listeners.keys()) changed(tab);
  return () => {
    if (current !== given) return;
    current = undefined;
    for (const tab of listeners.keys()) changed(tab);
  };
}

/** What places and draws the blocks' threads now, if anything does. */
export function blockThreader(): BlockThreads | undefined {
  return current;
}

/** Says tab `tab`'s threads changed, so its blocks drawn ask for them again. */
export function changed(tab: string): void {
  for (const listener of listeners.get(tab) ?? []) listener();
}

/** Says every tab's blocks' threads changed, as how they show did: they ask for them again. */
export function changedEverywhere(): void {
  for (const tab of listeners.keys()) changed(tab);
}

/** Calls `listener` each time tab `tab`'s threads change. Returns a function that stops it. */
export function onBlockThreads(tab: string, listener: () => void): () => void {
  let each = listeners.get(tab);
  if (!each) {
    each = new Set();
    listeners.set(tab, each);
  }
  each.add(listener);
  return () => {
    const kept = listeners.get(tab);
    kept?.delete(listener);
    if (kept?.size === 0) listeners.delete(tab);
  };
}

/**
 * The threads drawn between the lines of `block`'s file, and where, in words that change as one
 * comes, goes or moves. Beside its lines, a thread takes no room there, so it's in none.
 */
export function threadsBetween(block: DrawnBlock): string {
  if (!current || current.mode?.() === 'beside') return '';
  // By side and line alone: the code view's id for the file is another each time it's drawn.
  return current
    .threadsOn(block)
    .map(({ id, at }) => ('line' in at ? `${id} ${at.side} ${at.line}` : id))
    .join();
}

/**
 * Resolves once a block of tab `tab` waits for its threads no longer ({@link BlockThreads.settled}):
 * at the latest once their first read has had {@link WAIT_FOR_THREADS} ({@link waitLeft}), and at
 * once with nothing to place them.
 */
export function threadsSettled(tab: string): Promise<void> {
  return new Promise((resolve) => {
    if (current?.settled(tab) !== false) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      stop();
      resolve();
    };
    const timer = setTimeout(done, waitLeft(tab, WAIT_FOR_THREADS));
    const stop = onBlockThreads(tab, () => {
      if (current?.settled(tab) !== false) done();
    });
  });
}

/**
 * The key of a code block that points at `path`'s lines `start` to `end`, of an overview that
 * describes `commit`.
 */
export function blockKey(commit: string, path: string, start: number, end: number): string {
  return JSON.stringify([commit.toLowerCase(), path, start, end]);
}

/** A block drawn, and its code view. */
interface Drawn {
  readonly writing: WritingBlock;
  readonly view: ExcerptView;
  /** The element around its code view, in the overview's article. */
  readonly element: HTMLElement;
}

/** The blocks drawn, by their code views' ids for their files. */
const drawnBlocks = new Map<string, Drawn>();

/**
 * The id of the article's block that `element` is in, by tree `tree`, if it's in one.
 */
export function blockIdOf(element: Element, tree: number): string | undefined {
  const block = element.closest(`[${BLOCK_ATTRIBUTE}]`);
  const index = block ? blockNumber(block) : undefined;
  return index === undefined ? undefined : blockId(tree, index);
}

/**
 * Keeps `block`, drawn in `view` in `element`, as the keys and menus find it, and tells the
 * threader, which opens its boxes again. Returns a function that forgets it.
 */
export function drawBlock(block: DrawnBlock, view: ExcerptView, element: HTMLElement): () => void {
  const writing: WritingBlock = {
    block,
    compose: (at, draft, on, frame, options) => view.compose(at, draft, on, frame, options),
    setDrafts: (drafts) => view.setDrafts(drafts),
    lines: (side) => view.lines(side),
    openDraft: (at) => view.openDraft(at),
    pinned: () => view.pinned(),
  };
  const entry: Drawn = { writing, view, element };
  drawnBlocks.set(block.file, entry);
  current?.drawn(writing);
  return () => {
    if (drawnBlocks.get(block.file) === entry) drawnBlocks.delete(block.file);
  };
}

/**
 * Tab `tab`'s block drawn with focus in its code or its threads' popover, if one has: what a key
 * there acts on.
 */
export function blockWithFocus(tab: string): BlockPopover | undefined {
  for (const { writing, view } of drawnBlocks.values()) {
    if (writing.block.tab === tab && view.hasFocus()) return view;
  }
  return undefined;
}

/** Tab `tab`'s block drawn with focus in its code or its threads' popover, as comments are written. */
export function writingWithFocus(tab: string): WritingBlock | undefined {
  for (const { writing, view } of drawnBlocks.values()) {
    if (writing.block.tab === tab && view.hasFocus()) return writing;
  }
  return undefined;
}

/** Tab `tab`'s block drawn whose threads' popover is pinned with thread `thread` in it, if one is. */
export function writingPinnedWith(tab: string, thread: string): WritingBlock | undefined {
  for (const { writing, view } of drawnBlocks.values()) {
    if (writing.block.tab === tab && view.pinned().includes(thread)) return writing;
  }
  return undefined;
}

/** Tab `tab`'s blocks drawn, as comments are written on them. */
export function writingBlocksOf(tab: string): WritingBlock[] {
  return [...drawnBlocks.values()].flatMap(({ writing }) =>
    writing.block.tab === tab ? [writing] : [],
  );
}

/** Tab `tab`'s block drawn whose code view names its file `file`, if one is. */
export function writingBlockOf(tab: string, file: string): WritingBlock | undefined {
  const drawn = drawnBlocks.get(file);
  return drawn?.writing.block.tab === tab ? drawn.writing : undefined;
}

/** Tab `tab`'s block drawn whose threads' popover is pinned, if one is: one at most. */
export function blockPinned(tab: string): BlockPopover | undefined {
  for (const { writing, view } of drawnBlocks.values()) {
    if (writing.block.tab === tab && view.popoverPinned()) return view;
  }
  return undefined;
}

/** Tab `tab`'s block with key `key`, while it's drawn. */
export function writingBlockKeyed(tab: string, key: string): WritingBlock | undefined {
  for (const { writing } of drawnBlocks.values()) {
    if (writing.block.tab === tab && writing.block.key === key) return writing;
  }
  return undefined;
}

/** What a comment on a block goes under: the block, and the line or lines of it. */
export interface BlockLines {
  readonly writing: WritingBlock;
  readonly at: Place | Span;
}

/**
 * The code block `target` names in tab `tab`, and its lines a comment is on: for a line in a
 * block's code, as a key there names it, that line or the lines `v` selected; for a block, as a
 * key on it or its menu names it, the lines it points at. Or why there's none.
 */
export function blockLinesOf(tab: string, target: Target): BlockLines | string {
  if (target.kind === 'line') {
    const drawn = drawnBlocks.get(target.at.file);
    if (drawn?.writing.block.tab !== tab) return 'Comment in the diff or on a code block';
    return { writing: drawn.writing, at: target.at };
  }
  if (target.kind !== 'block') return 'Go to a code block first';
  for (const { writing } of drawnBlocks.values()) {
    const { block } = writing;
    if (block.tab !== tab || block.block !== target.block) continue;
    const { file, lines } = block;
    return { writing, at: { file, side: 'new', from: lines.start, to: lines.end } };
  }
  return 'No code in this block';
}
