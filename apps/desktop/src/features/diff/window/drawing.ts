// A tab's diff view, while it's drawn: what's been worked out of each file goes in as it arrives, a
// frame's worth at a time, so the page never stalls. It's drawn once the files of its first screen
// have their lines: the rest draw their headers, and take their lines as those come, on screen or
// off, with what's at the top of the screen staying where it is. When the local copy's files take
// the place of GitHub's and some start out otherwise (generated, large, or no longer either), or a
// file's viewed mark changes elsewhere, a file off screen changes at once; one the reader is
// looking at stays as it is until it's off screen once the reader stops scrolling, or until the
// reader moves the cursor, opens or closes it. `e` closes a file the reader marks viewed at once,
// and puts the next file's header where the reader expects it. Review threads go under their lines
// as the threader places them, now and each time they change, and each file's header counts what
// its hold. While the loader is on what's next, the view goes on as it is, on what the loader kept
// of its files (`hold`): it takes every key, click and scroll until the next takes its place.

import {
  createDiffView,
  type DiffFile,
  type DiffView,
  type Left,
  type Mark,
  type Opened,
  type Place as Line,
  type Probe,
  type ReadFailure,
  type RenderPopover,
  type RenderThread,
  type Selected,
  type Spot,
  type Strayed,
  type Target,
  type ThreadView,
  type Viewport,
} from '@lo/ui/code';
import { commandsChanged, plainTarget, type Entry as HistoryEntry } from '@lo/ui/commands';

import { openMenu } from '../../../window/commands/menus.tsx';
import { announce, refuse } from '../../../window/commands/notices.tsx';
import { focusAgain, inCodeOf, registry, setMiddle } from '../../../window/commands/registry.ts';
import { findKey } from '../../find/window/shared.ts';
import {
  comparisonHere,
  type ShownMarks,
  showsRevision,
  viewedFailureOf,
  viewedMarkOf,
} from '../../revisions/window/shared.ts';
import {
  besideNow,
  focusNowhereFor,
  keepSides,
  sidesKept,
  viewsShown,
  type PullTab,
} from '../../tab/window/shared.ts';
import { followFile } from '../../tree/window/shared.ts';
import type { Start } from '../contract.ts';
import { type Nearby, nearbyShown } from './carried.ts';
import { hintsShown, restedIn } from './code.ts';
import { copiedWithout, NOT_LOADED } from './copied.ts';
import { explainer, marksOf, onExplained, sameMarks } from './explained.ts';
import { diffFileOf, drawnFrom, headerOf, sameSides, skipOf, startWith } from './files.ts';
import type { Entry, Loader, Moved, Ready, Shown, Sink } from './loader.ts';
import { main } from './main.ts';
import { followLabel } from './moved.ts';
import { renderNotes } from './notes.ts';
import { problemsOf } from './problems.tsx';
import { noMore, STOPS } from './spent.ts';
import { linesCame, setDrawn, takeReveal } from './tabs.ts';
import { drawnName, shown as shownWanted, type Wanted, wantedIn } from './wanted.ts';
import {
  type DiffThreads,
  type DrawnDiff,
  NO_THREADS,
  onThreads,
  sameCounts,
  sameThreads,
  type ThreadedFile,
  threader,
} from './threads.ts';

declare global {
  interface Window {
    /**
     * The diff on screen, for the smoke test, in a build run from source: its readings, its
     * files' ids and paths, in the order it shows them, what's at the top of the screen, and how
     * many views the page has drawn.
     */
    loDiff?:
      | {
          probe: Probe;
          draws: number;
          files: { id: string; path: string }[];
          viewport(): Viewport;
          scrollTo(viewport: Viewport): boolean;
          filesOnScreen(): readonly string[];
          /** Closes a file as the local copy's say would, keeping what's on screen in place. */
          close(file: string): void;
          /** Gives the diff an overview's markers. */
          setMarks(marks: readonly Mark[]): void;
          /** Opens the note of the marker on a line, as its menu item does. */
          openNote(at: Line): boolean;
          /** The marks on the lines the overview explains, as the diff last gave them. */
          explained(): readonly Mark[];
          /** The review threads under the lines, as the diff last gave them. */
          threads(): readonly ThreadView[];
        }
      | undefined;
  }
}

/**
 * Where a tab's view was when it went: its cursor, what was at the top of the screen, and where
 * the cursor's line was, if it was on screen, which a view of the files in a new order puts back.
 * While a comment box was being written in, `written` is where the line it's under was, which is put
 * back instead, wherever the cursor is. `near` has what's around each of those lines, for a view of a
 * newer revision to find them by (`carried.ts`).
 */
export interface Place {
  readonly cursor: Target;
  readonly viewport: Viewport;
  readonly cursorAt?: Viewport | undefined;
  readonly written?: Viewport | undefined;
  readonly near?:
    | {
        readonly cursor: { readonly spot: Spot; readonly lines: Nearby | undefined } | undefined;
        readonly top: Nearby | undefined;
        readonly written?: Nearby | undefined;
      }
    | undefined;
}

/** The line or header `target` is on, if it's on one. */
export function spotOf(target: Target): Spot | undefined {
  if (target.kind === 'line') {
    const { at } = target;
    // A span of lines is on the line its cursor is on, its end.
    if ('line' in at) return { kind: 'line', at };
    return { kind: 'line', at: { file: at.file, side: at.side, line: Math.max(at.from, at.to) } };
  }
  return target.kind === 'header' ? target : undefined;
}

/** What the reader has open in the view, with each file they opened or closed themselves. */
export interface LeftOpen extends Pick<Left, 'threads' | 'pinned'> {
  /** What's open of each file, and whether it's closed, where that's their doing. */
  readonly files: ReadonlyMap<string, { readonly closed?: boolean; readonly opened: Opened }>;
}

/** A view drawn, and what's done with it while it's drawn. */
export interface Drawing {
  readonly view: DiffView;
  /** Its files' ids, in the order it shows them. */
  readonly order: readonly string[];
  /** What file `id` is drawn from, while it shows its lines. */
  shownAs(id: string): Shown | undefined;
  /** Its lines, to find them in another diff by ({@link Drawn.linesOf}). */
  linesOf(id: string): Shown | undefined;
  /** File `id` as it has it now. */
  entryOf(id: string): Entry | undefined;
  /** What the reader has open in it, for the view that takes its place. */
  left(): LeftOpen;
  /** Takes the files as they are now: their headers, and how each starts out. */
  update(entries: readonly Entry[]): void;
  /** Takes the viewed marks as they show now: the headers' balls, and the files viewed closed. */
  setMarks(marks: ShownMarks): void;
  /** Where the view is, to come back to in another. */
  place(): Place;
  /**
   * The loader is on what's next: the view goes on as it is, of `copy`, what the loader kept of its
   * files, until it's stopped.
   */
  hold(copy: Loader): void;
  /**
   * The large files the reader asked to load, for the next view to: those whose lines aren't in, and
   * of a view held, those that came since, unless the reader closed them.
   */
  asks(): readonly string[];
  /**
   * Says whether the diff is the middle view on screen: while it's hidden, its keys and its place
   * in the window's history are another view's, and once it's shown again it takes them back,
   * shows a place asked for meanwhile, and takes focus that's nowhere in particular.
   */
  setShown(shown: boolean): void;
  /** Unhooks it, before it's destroyed. */
  stop(): void;
}

/** How a file is drawn: its lines, open or closed; kept out until it's loaded; or not a diff. */
type Drawn = 'shown' | 'collapsed' | 'out' | 'skipped';

/** How a file that shows no lines is drawn, by why it has none. */
function undrawn(skip: NonNullable<DiffFile['skip']>): Drawn {
  return skip === 'large' ? 'out' : 'skipped';
}

/** What a file drawn one way needs to start out as `start`, if anything. */
type Change = 'close' | 'open' | 'bring';

function changeFor(drawn: Drawn, start: Start): Change | undefined {
  switch (start) {
    case 'shown':
      return drawn === 'collapsed' ? 'open' : drawn === 'out' ? 'bring' : undefined;
    case 'collapsed':
      return drawn === 'shown' ? 'close' : drawn === 'out' ? 'bring' : undefined;
    case 'large':
    case 'binary':
    case 'unchanged':
      // Lines already drawn stay in, closed; a file kept out stays out.
      return drawn === 'shown' ? 'close' : undefined;
    default:
      start satisfies never;
      throw new Error(`A start Lo doesn’t know: ${JSON.stringify(start)}.`);
  }
}

/** How the pacer runs a task: after those before it, or with a frame's share to itself. */
type Pace = 'run' | 'alone';

/**
 * Runs work a few milliseconds a frame, so a lot of it never holds a frame up. Each frame's share
 * runs in a task of its own just after the frame is painted, not in its callbacks, so the view
 * measures what it changed before the next one is.
 */
export class Pacer {
  readonly #tasks: { readonly task: () => void; readonly pace: Pace }[] = [];
  #frame: number | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #stopped = false;
  #waiting = false;

  /** Holds what's to run until {@link goOn}. */
  wait(): void {
    this.#waiting = true;
    this.#cancel();
  }

  goOn(): void {
    this.#waiting = false;
    if (this.#tasks.length > 0) this.#next();
  }

  /** Runs `task` soon, after those before it. */
  run(task: () => void): void {
    this.#add(task, 'run');
  }

  /**
   * Runs `task` soon, after those before it, with a frame's share to itself: for work that changes
   * much of what's drawn, so the page it reads as it starts is laid out already, and its frame lays
   * out only its own change.
   */
  alone(task: () => void): void {
    this.#add(task, 'alone');
  }

  #add(task: () => void, pace: Pace): void {
    if (this.#stopped) return;
    this.#tasks.push({ task, pace });
    this.#next();
  }

  stop(): void {
    this.#stopped = true;
    this.#tasks.length = 0;
    this.#cancel();
  }

  #cancel(): void {
    if (this.#frame !== undefined) cancelAnimationFrame(this.#frame);
    clearTimeout(this.#timer);
    this.#frame = undefined;
    this.#timer = undefined;
  }

  /** Runs the next share once the next frame is painted. */
  #next(): void {
    if (this.#waiting || this.#frame !== undefined || this.#timer !== undefined) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = undefined;
      this.#timer = setTimeout(this.#pump, 0);
    });
  }

  readonly #pump = (): void => {
    this.#timer = undefined;
    const until = performance.now() + 4;
    for (let ran = 0; this.#tasks.length > 0 && performance.now() < until; ran++) {
      const { task, pace } = this.#tasks[0]!;
      if (pace === 'alone' && ran > 0) break;
      this.#tasks.shift();
      task();
      if (pace === 'alone') break;
    }
    if (this.#tasks.length > 0) this.#next();
  };
}

/** The most lines one turn brings in, on both sides together, past those of its first file. */
const LINES_A_TURN = 10_000;

/** How long the scroll stays still before the reader counts as having stopped, in milliseconds. */
const STILL_AFTER = 150;

/** How tall the line under the diff is once every file is viewed, in pixels (`AllViewed.tsx`). */
function endHeight(): number {
  const style = getComputedStyle(document.documentElement);
  return parseFloat(style.getPropertyValue('--lo-diffnote-h')) || 0;
}

/** Whether Lo runs as it ships, which keeps the smoke test's readings out of the page. */
export interface DrawOptions {
  parent: HTMLElement;
  tab: PullTab;
  loader: Loader;
  entries: readonly Entry[];
  at: string;
  /** The comparison of revisions it shows, by its key, or none for the whole pull request. */
  comparison: string | null;
  /** The commit a stack's layer is compared with, when it's that. */
  compareFrom: string | null;
  layout: 'split' | 'inline';
  /** How it's laid out where two sides are tight. */
  tight: 'split' | 'inline';
  nonce: string;
  packaged: boolean;
  /** Whether it's the middle view on screen as it's drawn. */
  shown: boolean;
  /** Where the tab's last view was, to come back to. */
  before: Place | undefined;
  /**
   * A file to put at the top of the screen, with the cursor on its header, in place of `before`: as
   * when the reader compares other revisions. Nothing happens when the view hasn't it.
   */
  onTop?: string | undefined;
  /** What was selected in the view it takes the place of, as this one has it. */
  selected?: Selected | undefined;
  /** What was open in the view it takes the place of, as this one has it. */
  left?: LeftOpen | undefined;
  /** The viewed marks as they show: viewed files start closed. */
  marks: ShownMarks;
  /**
   * Told where the reader is, each time they've been still for a moment after a scroll or a move of
   * the cursor, also when they went on to another middle view at once.
   */
  rested?: ((place: Place) => void) | undefined;
  /**
   * A view drawn again, held while the next one loads, from what `loader` kept of it: it tells main
   * nothing of what's on screen, which is what's next.
   */
  held?: boolean | undefined;
  /** Large files to load, as the reader asked for them in the view this takes the place of. */
  asked?: readonly string[] | undefined;
}

/** How many views the page has drawn, for the smoke test. */
let draws = 0;

/** Draws the view of `entries`, fills in what's been worked out, and hooks it up. */
export function draw(options: DrawOptions): Drawing {
  draws += 1;
  const { parent, tab, entries, at, comparison, compareFrom } = options;
  /** What the files are of: the tab's loader, or once the view is held, what that kept of them. */
  let { loader } = options;
  let heldNow = options.held === true;
  /** A place in this view, as the tab's history keeps it: with the comparison it's in. */
  const entryAt = (target: Target): HistoryEntry => ({
    view: 'diff',
    at: target,
    within: comparisonHere(tab.id),
  });
  const keys = registry();
  let marks = options.marks;
  /** The files as they are now, as `update` last gave them. */
  let latest: readonly Entry[] = entries;
  const entryOf = (id: string) => latest.find((each) => each.id === id);
  const markOf = (entry: Entry) =>
    viewedMarkOf(marks, entry.versions.path, entry.versions.previous);
  /** The review threads under the lines, and what each file's hold, as the threader last said. */
  let placed: DiffThreads = NO_THREADS;
  /**
   * A file's header: its counts and tags, of the lines under it, its viewed mark, its threads
   * counted, and a viewed mark GitHub didn't take, with "Try again", which marks it again as `e`
   * does.
   */
  const headerFor = (entry: Entry) => {
    const from = drawnFrom(entry.versions, shownAs.get(entry.id));
    const header = headerOf(from, markOf(entry), placed.counts.get(entry.id));
    const failed = viewedFailureOf(marks, entry.versions.path, entry.versions.previous);
    if (failed) header.problem = { ...failed, command: 'diff.markViewed' };
    return header;
  };
  /**
   * Files the reader marked viewed, or cleared, here: how they show is theirs to say now, so a
   * mark that changes again, as when GitHub didn't take it, doesn't open or close them.
   */
  const own = new Set<string>();
  const files = entries.map((entry) => diffFileOf(entry, loader.shown(entry.id), markOf(entry)));
  const order = files.map(({ id }) => id);
  const drawn = new Map<string, Drawn>(
    files.map(({ id, skip, collapsed }) => [
      id,
      skip ? undrawn(skip) : collapsed ? 'collapsed' : 'shown',
    ]),
  );
  /** Files drawn before their lines came, which take them wherever they are as they come. */
  const awaited = new Set(files.flatMap((file) => (file.coming ? [file.id] : [])));
  /** What each file is drawn from, as the view shows it: GitHub's patch still, for one held. */
  const shownAs = new Map(
    files.flatMap(({ id, lines }) => {
      const shown = lines && loader.shown(id);
      return shown ? [[id, shown] as const] : [];
    }),
  );
  /** What each file's header says, as the view has it. */
  const headers = new Map(files.map((file) => [file.id, JSON.stringify(file.header)]));
  /** Gives the view file `id`'s header as it is now, if it says something else. */
  const sayHeader = (id: string) => {
    const entry = entryOf(id);
    if (!entry) return;
    const header = headerFor(entry);
    const said = JSON.stringify(header);
    if (headers.get(id) === said) return;
    headers.set(id, said);
    view.setHeader(id, header);
  };
  /** Whether the lines a file shows are from a revision of its own, as its threads are placed by. */
  const showsSince = (entry: Entry | undefined): boolean =>
    entry !== undefined && drawnFrom(entry.versions, shownAs.get(entry.id)).since !== null;
  /** What's around the line `spot` is on, as the view shows it. */
  const around = (spot: Spot): Nearby | undefined =>
    spot.kind === 'line'
      ? nearbyShown(shownAs.get(spot.at.file), spot.at.side, spot.at.line)
      : undefined;
  /** Files to change once the reader isn't looking at them, and how. */
  const pending = new Map<string, { change: Change; start: Start }>();
  /**
   * Files on screen whose local copy's lines have come: they stay as they were, lines, diff and
   * colors, so nothing on screen moves, until they're off screen once the reader stops scrolling,
   * or the reader opens or closes them, and then take the loader's latest, whatever whitespace was
   * hidden or shown meanwhile.
   */
  const held = new Set<string>();
  /**
   * The moved code the view shows, and the latest found: a move at a file on screen, or held,
   * waits as the file does, since its labels change the file's height; or at one on screen, for the
   * reader's next scroll, which hides that: until what's at the top is no longer what it was as
   * they began to wait, `movesWait`.
   */
  let shownMoves: readonly Moved[] = loader.moves();
  let latestMoves = shownMoves;
  let movesWait: Viewport | undefined;

  /**
   * Gives a held file the loader's latest lines, diff and colors, asking for colors it lacks: one
   * the reader acted on, or one that left the screen.
   */
  const release = (id: string) => {
    if (!held.delete(id)) return;
    setLines([id]);
    const tokens = loader.shown(id)?.tokens;
    if (tokens && !tokens.old && !tokens.new) loader.recolor(id);
  };
  /** Files the reader asked to load, which come in as soon as they arrive. */
  const asked = new Set<string>();
  /** Those they asked for while the view was held, which the next one shows too. */
  const askedHeld = new Set<string>();
  /** Files whose lines came and wait their turn to go in, as the loader has them by then. */
  const coming = new Set<string>();
  const pacer = new Pacer();
  /** `file` as it was left open or closed in the view this one takes the place of. */
  const asLeft = (file: DiffFile): DiffFile => {
    const was = options.left?.files.get(file.id);
    if (!was) return file;
    return { ...file, collapsed: was.closed ?? file.collapsed ?? false, opened: was.opened };
  };
  /** What the reader left open and closed: a file `e` closed is as its mark says. */
  const leftOpen = (): LeftOpen => {
    const { files: has, ...left } = view.left();
    const open = [...has].map(([id, { closed, opened }]) => {
      const theirs = closed !== (drawn.get(id) === 'collapsed') || (own.has(id) && !closed);
      return [id, theirs ? { closed, opened } : { opened }] as const;
    });
    return { ...left, files: new Map(open) };
  };

  /**
   * Changes the view while what the reader is at stays where it is: a comment box they write in, or
   * what's at the top of the screen. It only keeps the page: a cursor a key just moved stays where
   * the key took the screen.
   */
  const steady = (change: () => void) => {
    const top = view.viewport();
    view.keepStill(() => {
      change();
      // A line that was on screen stays drawn, though the new diff collapses the lines around it:
      // that one line, as the reader opened nothing.
      if (top.at.kind === 'line') view.uncover(top.at.at);
    });
  };

  const setTokens = (id: string, tokens: Shown['tokens']) => {
    for (const side of ['old', 'new'] as const) {
      const triples = tokens[side];
      if (triples) view.setTokens(id, side, triples);
    }
  };

  /**
   * Gives files the lines, diffs and colors the loader has of them, in one change of the view, with
   * their headers, where those said something else of the lines before.
   */
  const setLines = (ids: readonly string[]) => {
    const given = ids.flatMap((id) => {
      const shown = loader.shown(id);
      return shown ? [{ id, shown, since: showsSince(entryOf(id)) }] : [];
    });
    if (given.length === 0) return;
    for (const { id, shown } of given) {
      shownAs.set(id, shown);
      awaited.delete(id);
      asked.delete(id);
      coming.delete(id);
    }
    steady(() => {
      view.setLines(
        given.map(({ id, shown: { lines, diff, tokens, gaps } }) => ({
          id,
          lines,
          diff,
          tokens,
          gaps,
        })),
      );
      for (const { id } of given) sayHeader(id);
    });
    if (given.some(({ id, since }) => showsSince(entryOf(id)) !== since)) showThreads();
    linesCame(tab.id);
  };

  /**
   * Brings a file the reader acts on up to the lines that came for it, held or still waiting their
   * turn, so the key acts on them, not on lines about to go. A file kept out comes in as asked.
   */
  const catchUp = (id: string) => {
    if (drawn.get(id) === 'out') return;
    if (held.has(id)) release(id);
    else if (coming.has(id)) setLines([id]);
  };

  /** The reader opened or closed a file: how it starts out is theirs to say now. */
  const acted = (id: string) => {
    pending.delete(id);
    catchUp(id);
    // One that opens draws its lines.
    linesCame(tab.id);
  };

  /**
   * The reader goes into a file, as from moved code: acted on, and kept out with its lines come, as
   * the local copy's do, brought in now as it starts out, as `za` brings it: whether it waits to
   * come in, while it's on screen, or stays out, as one the reader marked viewed here does. One
   * that starts closed opens as the reader goes to its line, as a file `za` opens, so a new list
   * that says the same doesn't close it again.
   */
  const enter = (id: string) => {
    acted(id);
    if (drawn.get(id) !== 'out' || !loader.shown(id)) return;
    const entry = entryOf(id);
    apply(id, 'bring', entry ? startWith(entry.versions, markOf(entry)) : 'shown');
  };

  /** Makes a change to a file now. Returns whether it could. */
  const apply = (id: string, change: Change, start: Start): boolean => {
    switch (change) {
      case 'close':
        steady(() => view.setCollapsed(id, true));
        drawn.set(id, 'collapsed');
        return true;
      case 'open':
        steady(() => view.setCollapsed(id, false));
        drawn.set(id, 'shown');
        linesCame(tab.id);
        return true;
      case 'bring': {
        if (!loader.shown(id)) return false;
        setLines([id]);
        if (start === 'collapsed') steady(() => view.setCollapsed(id, true));
        drawn.set(id, start === 'collapsed' ? 'collapsed' : 'shown');
        return true;
      }
      default:
        change satisfies never;
        throw new Error(`A change Lo doesn’t know: ${JSON.stringify(change)}.`);
    }
  };

  /**
   * Shows the latest moves, but those at files held, which keep what they had, and at those on
   * screen, unless the reader is `scrolling`.
   */
  const showMoves = (scrolling = false) => {
    const looked = new Set(scrolling ? [] : view.filesOnScreen());
    const waits = (move: Moved) =>
      [move.from.file, move.to.file].some((file) => looked.has(file) || held.has(file));
    const next = [...latestMoves.filter((move) => !waits(move)), ...shownMoves.filter(waits)];
    // Those at files held come with the files.
    const wait = !scrolling && !sameMoves(next, latestMoves);
    movesWait = wait ? (movesWait ?? view.viewport()) : undefined;
    if (sameMoves(next, shownMoves)) return;
    shownMoves = next;
    steady(() => view.setMoves(next));
  };

  /**
   * Shows the moved code found on line `on`, whose labels wait, as the reader asks for it there:
   * its ends' files take the lines held for them, which it was found in.
   */
  const showMovesOn = (on: Line) => {
    for (const { from, to } of latestMoves.filter((move) => isOnMove(move, on))) {
      catchUp(from.file);
      catchUp(to.file);
    }
    showMoves(true);
  };

  const linesOf = (id: string): Shown | undefined => {
    const [on, latest] = [shownAs.get(id), loader.shown(id)];
    const isWhole = on && latest?.gaps.length === 0 && sameSides(on.versions, latest.versions);
    return isWhole ? latest : on;
  };

  /** Whether a pass of `settleOne` is waiting its turn. */
  let settling = false;

  /** Makes the changes waiting on files the reader isn't looking at now, a file a task. */
  const settle = () => {
    const waiting = pending.size > 0 || held.size > 0 || !sameMoves(shownMoves, latestMoves);
    if (settling || !waiting) return;
    settling = true;
    pacer.alone(settleOne);
  };

  const settleOne = () => {
    settling = false;
    const looked = new Set(view.filesOnScreen());
    const made = (): boolean => {
      for (const id of held) {
        if (looked.has(id)) continue;
        release(id);
        return true;
      }
      for (const [id, { change, start }] of pending) {
        if (looked.has(id) || held.has(id) || !apply(id, change, start)) continue;
        pending.delete(id);
        return true;
      }
      return false;
    };
    if (made()) settle();
    else showMoves();
  };

  /** Whether a turn of `bring` is waiting. */
  let bringing = false;

  /** Brings the files whose lines came in, as many a turn as it takes in a frame's share. */
  const bringSoon = () => {
    if (bringing || coming.size === 0) return;
    bringing = true;
    pacer.alone(bring);
  };

  const bring = () => {
    bringing = false;
    const looked = new Set(view.filesOnScreen());
    const taken: string[] = [];
    let lines = 0;
    let waits = false;
    for (const id of coming) {
      const shown = loader.shown(id);
      const size = shown ? shown.lines.old.length + shown.lines.new.length : 0;
      if (taken.length > 0 && lines + size > LINES_A_TURN) break;
      coming.delete(id);
      if (!shown) continue;
      const out = drawn.get(id) === 'out';
      if (!awaited.has(id) && !asked.delete(id)) {
        // A file kept out that now starts out with its lines comes in once it's off screen.
        if (out) {
          waits = true;
          continue;
        }
        // One the reader is looking at stays as it is, unless its new lines draw in the rows it
        // has, so nothing on screen moves.
        if (looked.has(id) && !view.keepsShape(id, shown.lines, shown.diff)) {
          held.add(id);
          // Its folds copy and open as they will, though they stay as they are for now.
          if (shown.gaps.length === 0) view.setWaiting(id, shown.lines, shown.diff);
          continue;
        }
      }
      if (out) drawn.set(id, 'shown');
      taken.push(id);
      lines += size;
    }
    setLines(taken);
    if (waits) settle();
    bringSoon();
  };

  /** A file's lines couldn't be read: its header says why, unless it's held as it was. */
  const fail = (id: string, failure: ReadFailure) => {
    if (held.has(id)) return;
    asked.delete(id);
    if (awaited.delete(id)) drawn.set(id, 'out');
    view.loadFailed(id, failure);
    linesCame(tab.id);
  };

  /** What the view registers while it's on screen, to take back as it's hidden. */
  let showing: (() => void)[] | undefined;
  /** Where the view is now. */
  const placeNow = (): Place => {
    const cursor = view.keyState().target;
    const spot = spotOf(cursor);
    const top = spot && view.probe.spotTop(spot);
    const box = parent.getBoundingClientRect();
    const shown = top !== undefined && top >= box.top && top < box.bottom;
    const viewport = view.viewport();
    const written = view.writing();
    return {
      cursor,
      viewport,
      cursorAt: spot && shown ? { at: spot, offset: box.top - top } : undefined,
      written,
      near: {
        cursor: spot && { spot, lines: around(spot) },
        top: around(viewport.at),
        written: written && around(written.at),
      },
    };
  };
  // Once the reader stops scrolling, what's waiting on files that left the screen is done; and once
  // they rest, by a scroll or a key, where they are is told.
  let still: ReturnType<typeof setTimeout> | undefined;
  const rest = () => {
    clearTimeout(still);
    still = setTimeout(() => {
      settle();
      options.rested?.(placeNow());
    }, STILL_AFTER);
  };
  /** Whether the view is drawn, and what moves its cursor is the reader. */
  let made = false;
  /** The reader went somewhere in the diff by another way than `]t`: by a jump, unless it says. */
  const strayed = (by: Strayed = 'jump'): void => threader()?.strayed?.(tab.id, by);
  /**
   * Puts file `id`'s header at the top of the screen with the cursor on it, on the side the cursor
   * goes to: the reader's jump, so it lands there however near the end it is. Says whether the view
   * has the file.
   */
  const toTop = (id: string): boolean => view.revealAtTop({ kind: 'file', file: id });
  const view = createDiffView(
    parent,
    {
      files: files.map(asLeft),
      layout: options.layout,
      tight: options.tight,
      vimKeys: keys.vimKeys(),
      nonce: options.nonce,
      // Drawn behind another middle view, its place is held once it's first shown.
      hidden: !options.shown,
      renderProblem: problemsOf(tab.id),
      renderNotes,
      threads: threader()?.mode?.() ?? 'between',
      // The sides as the window's layout has them for every side-by-side diff, from the first frame.
      sides: sidesKept(),
    },
    {
      cursor() {
        settle();
        rest();
      },
      mode() {},
      file(id) {
        // Only while the diff is on screen: hidden behind another middle view, it still lays out,
        // and the tree marks that view's file.
        if (showing) followFile(tab.id, loader.ids.keyOf(id));
        settle();
      },
      jumped: (from) => keys.history.record(entryAt(from)),
      load(id) {
        // `za` on a file kept out: the reader's to have now.
        const waiting = pending.get(id);
        pending.delete(id);
        if (waiting?.change === 'bring' && apply(id, 'bring', waiting.start)) return;
        asked.add(id);
        if (heldNow) askedHeld.add(id);
        loader.load(id);
      },
      copied: (without, none) => {
        if (none) refuse(NOT_LOADED);
        else announce(copiedWithout(without));
      },
      menu: (target, x, y) => {
        openMenu(target, { x, y });
      },
      find: findKey,
      // The edge between the sides, let go somewhere new or put back: for every side-by-side diff.
      sides: keepSides,
      // Another layout, or another room for two sides: the menu checks the one it's in, or dims both.
      roomed: commandsChanged,
      arrived() {
        threader()?.arrived?.(tab.id);
      },
      // Which lines take a comment, for a drag from the `+`: the comments' to say.
      commentLines: (file) => threader()?.commentLines?.(tab.id, file),
      stopsAt: (thread) => threader()?.stopsAt?.(tab.id, thread) ?? true,
      landed: (thread) => threader()?.landed?.(tab.id, thread),
      // Not as it's drawn, when the cursor goes back where it was.
      strayed: (by) => made && strayed(by),
      entering: (id) => enter(id),
      spent(of, forward, out) {
        const given = threader();
        if (of === 'thread' && given?.spent) given.spent(tab.id, forward, out);
        else refuse(noMore(STOPS[of], forward, out > 0));
      },
      // "Show in overview": a jump, from the line the note is under.
      explained(block, line) {
        // Beside a reading view, the overview takes its place, and `⌃o` back to the line puts
        // the view it took the place of back.
        const beside = besideNow() ? viewsShown(tab.id)[0] : undefined;
        if (explainer()?.read(tab.id, block)) {
          keys.history.record({ ...entryAt({ kind: 'line', at: line }), beside });
        }
      },
      // For a type hover, while the diff is on screen.
      rested(line) {
        if (showing || line === undefined) restedIn(tab.id, 'diff', line);
      },
      // A moved label's click: a jump, from the line the label is over, to the other end.
      moved(to) {
        followLabel({ view, enter }, to, (left) => keys.history.record(entryAt(left)));
      },
    },
  );
  // The lines another feature explains, marked as it says, now and each time that changes. By each
  // file's whole path: a header shortens a long one.
  const whole = entries.map(({ id, versions }) => ({
    id,
    path: versions.path.text,
    change: versions.change,
  }));
  let explained: readonly Mark[] = [];
  // Code features' inline hints, drawn with them.
  let hints = hintsShown.get(tab.id).diff;
  const explain = () => {
    const next = marksOf(explainer()?.linesAt(tab.id, at) ?? [], whole);
    if (sameMarks(next, explained)) return;
    explained = next;
    view.setMarks([...next, ...hints]);
  };
  explain();
  if (hints.length > 0) view.setMarks([...explained, ...hints]);
  const hint = () => {
    const next = hintsShown.get(tab.id).diff;
    if (next === hints) return;
    hints = next;
    view.setMarks([...explained, ...hints]);
  };
  const drawnAs = loader.snapshot().ready;
  let startsAt = drawnAs?.start ?? null;
  /** The files the loader has ready, while they're this diff's: what it has ready next isn't. */
  const readyNow = (): Ready | undefined => {
    const { ready } = loader.snapshot();
    const same =
      ready?.at === at &&
      ready.comparison === comparison &&
      ready.compareFrom === compareFrom &&
      ready.first === drawnAs?.first;
    return same ? ready : undefined;
  };
  /**
   * The commit its older side's lines are of, once that's known: the local copy's files say, as they
   * take the place of GitHub's.
   */
  const startNow = (): string | null => {
    const ready = readyNow();
    if (ready) startsAt = ready.start;
    return startsAt;
  };
  /** GitHub lists only so many files of a diff: the rest come with the local copy's. */
  const showPartial = () => {
    const ready = readyNow();
    if (ready) view.setPartial(ready.partial);
  };
  showPartial();
  // The review threads under the lines, placed as the threader says for what each column shows, and
  // drawn by it, now and each time they change. The headers count what each file's hold.
  const threaded = (): DrawnDiff => {
    const start = startNow();
    // A file may show GitHub's lines still, longer than the others while it's on screen, though the
    // local copy's have come: where those start isn't known.
    const all = [...shownAs.values()].every(({ from }) => from === 'local');
    const listed = latest.map((entry) => threadFile(entry, showsSince(entry)));
    return { at, comparison, compareFrom, start: all ? start : null, files: listed };
  };
  const toggle = (thread: string) => view.openThread(thread, 'toggle');
  let rendering:
    | {
        readonly from: object;
        readonly render: RenderThread;
        readonly popover: RenderPopover | undefined;
      }
    | undefined;
  /** With `now`, as the view is made, before the reader has seen it, they all come at once. */
  const showThreads = (now = false) => {
    const given = threader();
    const next = given?.threadsIn(tab.id, threaded()) ?? NO_THREADS;
    // What draws the threads, and the popover's, goes to the view as it's made, threads or none: a
    // pull request with no threads yet still takes a new comment's box in the popover.
    const drawer = given !== undefined && rendering?.from !== given;
    if (drawer) {
      rendering = { from: given, render: given.render(tab, toggle), popover: given.popover?.(tab) };
    }
    // Beside lines or between them, as the threader says now.
    view.setThreadsMode(given?.mode?.() ?? 'between');
    const before = placed;
    placed = next;
    if ((drawer || !sameThreads(before.threads, next.threads)) && rendering) {
      view.setThreads(next.threads, rendering.render, { now, popover: rendering.popover });
    }
    const counted = new Set([...before.counts.keys(), ...next.counts.keys()]);
    if ([...counted].some((id) => !sameCounts(before.counts.get(id), next.counts.get(id)))) {
      take(latest);
    }
    showWanted();
  };
  /**
   * What the diff waits to show, once this view is on screen and can: a thread another feature
   * asked for, once it has it, shown as a jump to it shows it, with focus staying where it is, or in
   * the code where a link from a view asked for it; or a place asked for in front of another diff
   * than this one, as one in the tab's history, in another comparison, with the cursor on it, and
   * focus in it where that was asked for. With code beside a reading view, the line Lands. A thread
   * shown in a view held is shown in the next too.
   */
  let shownHeld: Wanted | undefined;
  const showWanted = () => {
    const wanted = wantedIn(tab.id);
    if (showing === undefined || wanted === undefined || wanted === shownHeld) return;
    if (wanted.kind === 'thread') {
      if (!view.openThread(wanted.thread, true)) return;
      if (heldNow) shownHeld = wanted;
      else shownWanted(tab.id);
      view.showThread(wanted.thread);
      if (besideNow()) view.land({ kind: 'thread', thread: wanted.thread });
      if (wanted.focus) view.focus();
      // Once the diff has its threads, and what draws a box over the code.
      if (wanted.asked) queueMicrotask(wanted.asked.shown);
      return;
    }
    if (wanted.left === drawnName(at, comparison)) return;
    shownWanted(tab.id);
    strayed();
    if (wanted.target.kind === 'file') toTop(wanted.target.file);
    else view.reveal(wanted.target);
    if (besideNow()) view.land(wanted.target);
    if (!wanted.follows) view.focus();
  };
  // Each file's diff and highlighting came with it, or its failure.
  view.setMoves(shownMoves);
  for (const id of awaited) {
    const failure = loader.failure(id);
    if (failure) fail(id, failure);
  }
  const sink: Sink = {
    near: () => view.keysFile(),
    lines(id) {
      coming.add(id);
      bringSoon();
    },
    // A file held, or waiting its turn, shows its lines from before still, or none: what's worked
    // out of the new ones comes with them.
    diff: (id, diff) =>
      pacer.run(() => {
        // Or they came with lines that went in while they waited their turn, as colors may too.
        if (held.has(id) || coming.has(id) || shownAs.get(id)?.diff === diff) return;
        steady(() => view.setDiff(id, diff));
        const shown = loader.shown(id);
        if (shown?.diff === diff && shownAs.has(id)) shownAs.set(id, shown);
      }),
    failed: (id, failure) => pacer.run(() => steady(() => fail(id, failure))),
    // Labels at moves' ends change the height of files above the screen too: `steady` keeps what's
    // on screen in place.
    moves: (moves) =>
      pacer.run(() => {
        latestMoves = moves;
        showMoves();
      }),
    tokens: (id, tokens) =>
      pacer.run(() => {
        if (held.has(id) || coming.has(id) || shownAs.get(id)?.tokens === tokens) return;
        setTokens(id, tokens);
      }),
  };
  /** Hears the loader, as it is now. Returns a function that stops it. */
  const hear = () => {
    const each = [loader.attach(sink), loader.subscribe(startNow), loader.subscribe(showPartial)];
    return () => {
      for (const stop of each) stop();
    };
  };
  let deaf = hear();
  const scrolled = () => {
    rest();
    // The reader moves, by the wheel, a key or a jump: labels that waited come unseen with it. A
    // scroll that keeps the screen as it is, as lines come in above it, isn't theirs.
    if (!movesWait || sameTop(movesWait, view.viewport())) return;
    movesWait = undefined;
    pacer.run(() => showMoves(true));
  };
  parent.addEventListener('scroll', scrolled, { capture: true, passive: true });
  // What comes in can take a box between lines out of the page and put it back, which breaks off a
  // word an input method has half written in it: it waits until the word is in. The next can start in
  // the keystroke that ended it.
  let written: ReturnType<typeof setTimeout> | undefined;
  const composes = ({ type }: Event) => {
    clearTimeout(written);
    if (type === 'compositionstart') pacer.wait();
    else written = setTimeout(() => pacer.goOn());
  };
  const composing = ['compositionstart', 'compositionend', 'focusout'] as const;
  for (const type of composing) parent.addEventListener(type, composes);
  const stops = [
    () => {
      parent.removeEventListener('scroll', scrolled, { capture: true });
      clearTimeout(still);
      for (const type of composing) parent.removeEventListener(type, composes);
      clearTimeout(written);
    },
    keys.subscribe(() => view.setVimKeys(keys.vimKeys())),
    onExplained(tab.id, explain),
    onThreads(tab.id, () => showThreads()),
    hintsShown.subscribe(hint),
  ];
  const setShown = (shown: boolean) => {
    if (shown === (showing !== undefined)) return;
    if (!shown) {
      for (const stop of showing ?? []) stop();
      showing = undefined;
      return;
    }
    showing = [
      showsRevision(tab.id, at, comparison),
      setDrawn(tab.id, {
        view,
        get loader() {
          return loader;
        },
        get held() {
          return heldNow;
        },
        tab: tab.id,
        pull: { owner: tab.owner, repo: tab.repo, number: tab.number },
        order,
        threaded,
        shownAs: (id) => shownAs.get(id),
        linesOf,
        awaits: (id) => awaited.has(id) || asked.has(id),
        acted,
        enter,
        movesOn(on) {
          if (latestMoves.some((move) => isOnMove(move, on))) return 'found';
          return loader.findsMoves() ? 'looking' : undefined;
        },
        showMovesOn,
        toTop,
        viewedHere(id, viewed, next) {
          // The next file's header stays where it is on screen, if it's there, and otherwise
          // comes to the top, as the next thing to read; with no file left to read, this one's, over
          // the line that then comes under the diff.
          // One the foot of the screen cuts off comes up just far enough to show whole, since the
          // cursor goes to it. Where it is is where the reader sees it now, before anything of
          // this file changes: the lines it takes in below, held back while the reader looked at
          // it, move it.
          const to = next ?? id;
          const cursor = spotOf(view.keyState().target);
          const side = cursor?.kind === 'header' ? cursor.side : (cursor?.at.side ?? 'new');
          const header: Spot = { kind: 'header', file: to, side };
          const box = parent.getBoundingClientRect();
          const top = viewed ? view.probe.spotTop(header) : undefined;
          const bottom = viewed ? view.probe.spotBottom(header) : undefined;
          own.add(id);
          pending.delete(id);
          catchUp(id);
          // However the reader left it with `za`, as a file with lines to show is.
          const lines = drawn.get(id) === 'shown' || drawn.get(id) === 'collapsed';
          if (!viewed) {
            // Its lines come back under its header, and what's at the top of the screen stays.
            if (lines) {
              steady(() => view.setCollapsed(id, false));
              drawn.set(id, 'shown');
              linesCame(tab.id);
            }
            return;
          }
          const onScreen = top !== undefined && top >= box.top && top < box.bottom;
          if (lines) {
            view.setCollapsed(id, true);
            drawn.set(id, 'collapsed');
          }
          const height = top !== undefined && bottom !== undefined ? bottom - top : 0;
          const foot = box.bottom - (next === undefined ? endHeight() : 0);
          const place = onScreen ? Math.max(box.top, Math.min(top, foot - height)) : box.top;
          view.reveal({ kind: 'file', file: to });
          view.scrollTo({ at: header, offset: box.top - place });
        },
        hasFocus: () => parent.contains(document.activeElement),
        seen: () =>
          // Unseen by its opacity: its own layer's, or its middle view's.
          typeof parent.checkVisibility !== 'function' ||
          parent.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
      }),
      setMiddle({
        focus: () => view.focus(),
        root: () => parent,
        holds: (element) => parent.contains(element) && inCodeOf(element, 'diff'),
        here: () => entryAt(view.keyState().target),
        // `Esc` in the diff ends what's selected of a thread's words, then closes a thread's popover
        // pinned over it, or a new comment's, and then an overview's note open in it.
        escape: (focused) => {
          if (!parent.contains(focused)) return undefined;
          if (view.inHand().words !== undefined) return () => view.endWords();
          if (view.popoverPinned()) return () => void view.closePopover();
          return view.hasOpenNote() ? () => view.closeNote() : undefined;
        },
      }),
    ];
    // The tree marks the file the keys act on again.
    followFile(tab.id, loader.ids.keyOf(view.keysFile()));
    // A place asked for while another middle view was on screen, as `⌃o` back from a whole file
    // asks for the place it left. The cursor already there stays as it is: revealing it again
    // would scroll it to the screen's edge, moving what's on screen. A file the tree or a link asked
    // for comes to the top, wherever the cursor is. With code beside a reading view, where the diff
    // came in the code's place to show it, the place Lands.
    const waiting = takeReveal(tab.id);
    if (waiting?.top && waiting.target.kind === 'file') {
      strayed();
      toTop(waiting.target.file);
    } else if (waiting && !samePlace(waiting.target, view.keyState().target)) {
      strayed();
      view.reveal(waiting.target);
    }
    if (waiting && besideNow()) view.land(waiting.target);
    showWanted();
    // Focus that's nowhere in particular, or left behind in a middle view now hidden, comes to the
    // diff, as it does to any middle view: beside a reading view, only while the code has focus.
    // Back where it was in it, unless a place was asked for.
    if (waiting?.focus) view.focus();
    else if (focusNowhereFor(parent)) {
      if (waiting) view.focus();
      else focusAgain(parent, () => view.focus());
    }
  };
  const testing = options.packaged
    ? undefined
    : {
        probe: view.probe,
        draws,
        files: files.map(({ id, path }) => ({ id, path })),
        viewport: () => view.viewport(),
        scrollTo: (viewport: Viewport) => view.scrollTo(viewport),
        close: (id: string) => steady(() => view.setCollapsed(id, true)),
        filesOnScreen: () => view.filesOnScreen(),
        setMarks: (given: readonly Mark[]) => view.setMarks(given),
        openNote: (line: Line) => view.openNote(line),
        explained: () => explained,
        threads: () => placed.threads,
      };
  if (testing) window.loDiff = testing;
  // Back where the tab's last view was: its cursor, and what was at the top of the screen. Or, for
  // another comparison, the cursor's file at the top, if this one has it.
  const { before, onTop } = options;
  if (onTop !== undefined && files.some((file) => file.id === onTop)) {
    toTop(onTop);
  } else if (before) {
    view.reveal(before.cursor);
    // The line of the comment box being written in where it was on the page, or the cursor's, as when
    // the reader changes the files' order; or what was at the top of the screen.
    const stays = before.written ?? before.cursorAt;
    if (options.selected) view.select(options.selected);
    if (!(stays && view.scrollTo(stays))) view.scrollTo(before.viewport);
  }
  setShown(options.shown);
  // The diff at this head is on screen: it stays, until the reader loads a newer push, and so does
  // where it starts, until the reader asks for another start.
  if (!options.held) {
    main()
      .drawn({ id: tab.id, at, compareFrom })
      .catch((error: unknown) => console.error("Lo couldn't say the diff was drawn:", error));
  }
  /** Takes the files as they are now, with their marks: headers, and how each starts out. */
  const take = (next: readonly Entry[]) => {
    latest = next;
    for (const entry of next) {
      const mark = markOf(entry);
      if (headers.has(entry.id) && headers.get(entry.id) !== JSON.stringify(headerFor(entry))) {
        // A header at a time, as a new list can change every file's.
        pacer.run(() => steady(() => sayHeader(entry.id)));
      }
      const skip = skipOf(entry.versions.start);
      if (skip && awaited.delete(entry.id)) {
        // As the local copy has it, none of its lines are to show after all.
        steady(() => view.setSkip(entry.id, skip));
        drawn.set(entry.id, undrawn(skip));
        linesCame(tab.id);
      }
      if (own.has(entry.id)) continue;
      const start = startWith(entry.versions, mark);
      const now = drawn.get(entry.id);
      const change = now === undefined ? undefined : changeFor(now, start);
      if (change) pending.set(entry.id, { change, start });
      else pending.delete(entry.id);
    }
    settle();
  };
  // Drawn anew, its cursor is on no thread `]t` took the last one's to.
  threader()?.landed?.(tab.id, undefined);
  showThreads(true);
  if (options.left) view.goOn(options.left);
  const last = threader()?.lastStop?.(tab.id);
  if (last !== undefined) view.walkFrom(last);
  // Asked for in the view before, a file still kept out here loads, as `za` on it does.
  for (const id of options.asked ?? []) {
    if (drawn.get(id) === 'out') view.fold({ kind: 'header', file: id, side: 'new' }, 'toggle');
  }
  made = true;
  return {
    view,
    order,
    shownAs: (id) => shownAs.get(id),
    linesOf,
    entryOf,
    left: leftOpen,
    update(next) {
      take(next);
      // A file's local copy may show it from where it was viewed, which places its threads anew.
      showThreads();
    },
    setMarks(next) {
      if (next === marks) return;
      marks = next;
      take(latest);
    },
    place: placeNow,
    setShown,
    hold(copy) {
      if (heldNow) return;
      heldNow = true;
      deaf();
      loader = copy;
      deaf = hear();
    },
    asks: () => [
      ...new Set([...asked, ...askedHeld].filter((id) => drawn.get(id) !== 'collapsed')),
    ],
    stop() {
      setShown(false);
      pacer.stop();
      if (testing && window.loDiff === testing) window.loDiff = undefined;
      deaf();
      for (const stop of stops) stop();
    },
  };
}

/** A file of a diff as its threads are looked up on it, `since` as {@link ThreadedFile} has it. */
function threadFile({ id, key, versions }: Entry, since: boolean): ThreadedFile {
  return {
    id,
    key,
    path: versions.change === 'deleted' ? null : versions.path.text,
    old: versions.change === 'added' ? null : (versions.previous ?? versions.path).text,
    since,
    blobs: { old: versions.old?.blob, new: versions.new?.blob },
  };
}

/**
 * The diff a view of `entries`, the files `ready` in `loader`, would draw now, as threads and
 * comment boxes are placed on it.
 */
export function diffOf(ready: Ready, entries: readonly Entry[], loader: Loader): DrawnDiff {
  const files = entries.map((entry) => {
    const { since } = drawnFrom(entry.versions, loader.shown(entry.id));
    return threadFile(entry, since !== null);
  });
  const { at, comparison, compareFrom, start } = ready;
  return { at, comparison, compareFrom, start, files };
}

/** Whether line `at` is in moved code `move`, at either end. */
function isOnMove({ from, to }: Moved, { file, side, line }: Line): boolean {
  const end = side === 'old' ? from : to;
  return end.file === file && end.first <= line && line <= end.last;
}

/** Whether the same line is at the same place at the top of the screen. */
function sameTop(a: Viewport, b: Viewport): boolean {
  return Math.abs(a.offset - b.offset) < 1 && JSON.stringify(a.at) === JSON.stringify(b.at);
}

/** Whether two lists hold the same moves, in any order. */
function sameMoves(a: readonly Moved[], b: readonly Moved[]): boolean {
  if (a.length !== b.length) return false;
  const seen = new Set(a.map((move) => JSON.stringify(move)));
  return b.every((move) => seen.has(JSON.stringify(move)));
}

/** The line a target's cursor is on, or for a header or a file, the target itself. */
function cursorOf(target: Target): string {
  if (target.kind !== 'line') return JSON.stringify(plainTarget(target));
  const { at } = target;
  const line = 'line' in at ? at.line : Math.max(at.from, at.to);
  return JSON.stringify({ file: at.file, side: at.side, line });
}

/** Whether two targets put the cursor in one place: on one line of one side of one file. */
export function samePlace(a: Target, b: Target): boolean {
  return cursorOf(a) === cursorOf(b);
}
