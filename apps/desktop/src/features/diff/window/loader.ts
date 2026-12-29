// A tab's diff in the window, before and while it's drawn: main's versions, each file's texts asked
// for in batches, sent to the background process to diff and highlight, and what comes back kept,
// so the view can be drawn again as it was when the tab comes back. The files of the first screen
// come first, where the reader comes to, and the view is drawn once they're in; the rest go into it
// as they come, from where the reader is outward. A new head on screen starts again. When the local
// copy replaces GitHub's diff, each file is swapped in place as its diff arrives, unless the files
// themselves changed, in which case the view is drawn anew; so are files that come to show from
// where the reader left off. What was drawn before stays, with all it had, for the view on screen
// until the next takes its place. Nothing here touches the DOM: the view hears through a sink.

import { splitLines, type FileDiff, type MovedBlock } from '@lo/diff';
import { bytes } from '@lo/ui';
import type { ReadFailure } from '@lo/ui/code';

import { IpcError } from '../../../ipc/contract.ts';
import { type Changed, fileKey } from '../../tree/contract.ts';
import type {
  DiffProblem,
  DiffState,
  FileText,
  FileVersions,
  Listed,
  Source,
} from '../contract.ts';
import {
  HIGHLIGHTS_PER_JOB,
  JOB_LINES,
  patchReach,
  TAB_LINES,
  type ChangedRuns,
  type FileJob,
  type FileResult,
  type Gap,
} from '../jobs.ts';
import { changeOf, inOrder, sameSides, tooLargeReason } from './files.ts';
import { FileIds } from './ids.ts';

/** What the loader asks main and the background process for. */
export interface LoaderWork {
  texts(input: Listed & { files: number[] }): Promise<FileText[]>;
  /** The background process's jobs, each stopped once `signal` aborts. */
  files(
    input: { files: FileJob[]; whitespace: boolean; highlight: boolean; budget: number },
    signal: AbortSignal,
  ): Promise<FileResult[]>;
  moves(input: { files: ChangedRuns[] }, signal: AbortSignal): Promise<MovedBlock[]>;
  highlight(
    input: { files: { path: string; old: string | null; new: string | null }[] },
    signal: AbortSignal,
  ): Promise<{ old?: Uint32Array | undefined; new?: Uint32Array | undefined }[]>;
  /** The order the left panel lists these changed files in, by key, to load them in. */
  order(changes: readonly Changed[]): readonly string[];
  /** Whether a comment is being written in the diff, on screen or not. */
  writing(): boolean;
  log(message: string, error: unknown): void;
}

/** A file of the diff, as main listed it. */
export interface Entry {
  /** Its place in main's list. */
  readonly place: number;
  readonly versions: FileVersions;
  /** Its key, as the tree names it: its path's text, or a NUL and its bytes in hex. */
  readonly key: string;
  /** Its name in the view, the same for its path in every view of the tab. */
  readonly id: string;
}

/** A file as the view shows it, once its diff is in. */
export interface Shown {
  readonly from: Source;
  /** The file as main listed it as its lines were read, which are of its sides. */
  readonly versions: FileVersions;
  readonly lines: { readonly old: readonly string[]; readonly new: readonly string[] };
  readonly gaps: readonly Gap[];
  readonly diff: FileDiff;
  readonly tokens: {
    readonly old?: Uint32Array | undefined;
    readonly new?: Uint32Array | undefined;
  };
  readonly changes: ChangedRuns;
  /** Whether changes to whitespace alone showed when it was diffed. */
  readonly whitespace: boolean;
}

/** Moved code, its ends named by the view's ids. */
export interface Moved {
  from: { file: string; first: number; last: number };
  to: { file: string; first: number; last: number };
  words: MovedBlock['words'];
}

/** What the view, once it's drawn, hears of what arrives. */
export interface Sink {
  /** The file at the top of the screen, which the files still to come load outward from. */
  near(): string;
  /**
   * A file's lines, its diff and its highlighting are in: its first, or others to swap in place.
   */
  lines(id: string): void;
  /** A file's diff alone, its lines unchanged, as after whitespace is hidden or shown. */
  diff(id: string, diff: FileDiff): void;
  /** A file asked for couldn't be loaded, and why. */
  failed(id: string, failure: ReadFailure): void;
  moves(moves: readonly Moved[]): void;
  /** A file's highlighting, which comes after its diff. */
  tokens(id: string, tokens: Shown['tokens']): void;
}

/** The files to draw, once those of the first screen have their lines. */
export interface Ready {
  readonly at: string;
  /** The two revisions compared, by key, when it isn't the whole pull request. */
  readonly comparison: string | null;
  /** The commit a stack's layer is compared with, when it's that. */
  readonly compareFrom: string | null;
  /** The files that show from where the reader left off, as {@link Listed} names them. */
  readonly since: string | null;
  /**
   * Where its files' changes start, whose lines their older side's are, once the local copy has
   * said, as with those of its files that take the place of GitHub's: none for GitHub's.
   */
  readonly start: string | null;
  /**
   * Where they started as the files were first ready to draw, which another start draws anew: none
   * for GitHub's files, and so none for the local copy's that take their place.
   */
  readonly first: string | null;
  readonly from: Source;
  readonly entries: readonly Entry[];
  /** Whether GitHub listed only some of the files, as main said when they started loading. */
  readonly partial: boolean;
  /**
   * Whether the files are GitHub's, and GitHub couldn't compare the head with where a stack's layer,
   * or a run of its layers, starts, so they're the pull request's own, as main said when they
   * started loading.
   */
  readonly uncompared: boolean;
}

/** How the files to draw stand, for whoever draws them. */
export interface Snapshot {
  readonly state: DiffState | undefined;
  readonly ready: Ready | undefined;
  /**
   * What was ready before the loader started on what's next, until that's drawn: the view drawn of
   * it stays, held, meanwhile, on {@link Loader.held}.
   */
  readonly held: Ready | undefined;
  /** How many of the files that show their lines have them, of how many. */
  readonly progress: { readonly done: number; readonly of: number };
  /** Whether changes to whitespace alone show. */
  readonly whitespace: boolean;
}

/** The most one batch asks for: so many files, and so much text, as main's sizes say. */
interface Most {
  readonly files: number;
  readonly bytes: number;
}
const BATCH: Most = { files: 48, bytes: 1024 * 1024 };
/** The batch a view is drawn from: more files than a tall screen shows, and little else. */
const FIRST: Most = { files: 12, bytes: 512 * 1024 };
/** The batches being diffed at once. */
const IN_FLIGHT = 6;
/** The most text one batch highlights. */
const HIGHLIGHT_BYTES = 2 * 1024 * 1024;
/** How long a file's diff may take in a batch, and in one with a file the reader loaded. */
const BUDGET = 1000;
const LOADED_BUDGET = 5000;
/**
 * How long, at most, a diff that takes the place of one on screen waits for the colors of its first
 * files, in milliseconds.
 */
export const COLORS_LATE = 500;

/** What's behind Details when a read came back with nothing for a file. */
const NO_ANSWER = 'No answer came for it.';

/** Whether a file shows its lines from the start: not kept out, and with lines to show. */
export function showsLines(versions: FileVersions): boolean {
  return versions.start === 'shown' || versions.start === 'collapsed';
}

/** A file's key, as the tree names it, which is never long. */
export function keyOf(versions: FileVersions): string {
  return fileKey(versions.path);
}

/** What's being loaded: one list of files, as {@link Listed} names it. */
interface Run extends Readonly<Listed> {
  readonly entries: readonly Entry[];
  readonly partial: boolean;
  readonly uncompared: boolean;
  /**
   * Files the view shows the lines of, or is asked to, which it loads whether or not they start out
   * shown.
   */
  readonly shown: Set<string>;
  /** Stops its jobs in the background process, as a new run takes its place or the tab closes. */
  readonly controller: AbortController;
  readonly stopped: boolean;
}

/** A run of `entries`, the files of `listed`, loading `shown`'s lines too. */
function runOf(
  listed: Listed,
  entries: readonly Entry[],
  listing: Pick<Ready, 'partial' | 'uncompared'>,
  shown: Set<string>,
): Run {
  const controller = new AbortController();
  return {
    ...listed,
    entries,
    partial: listing.partial,
    uncompared: listing.uncompared,
    shown,
    controller,
    get stopped() {
      return controller.signal.aborted;
    },
  };
}

/** The list of files main last said, if it has one. */
function listedIn(state: DiffState): Listed | undefined {
  const { at, comparison, compareFrom, start, since, from } = state;
  if (at === null || from === null) return undefined;
  return { at, comparison, compareFrom, start, since, from };
}

/**
 * Whether `next` is of the same diff as `run`'s files, which its files then replace where they're
 * drawn. The local copy's files are of the diff GitHub's stood in for, since GitHub doesn't say
 * where they start; another start is another diff, as another head is.
 */
function followsOn(run: Run, next: Listed): boolean {
  return (
    run.at === next.at &&
    run.comparison === next.comparison &&
    run.compareFrom === next.compareFrom &&
    (run.start === next.start || run.from === 'github')
  );
}

/** What was ready before the loader started on what's next. */
interface Before {
  readonly ready: Ready;
  /** A loader of its own, which has what was worked out of it and loads the rest ({@link Loader.held}). */
  readonly copy: Loader;
}

/**
 * Which of `entries` the reader comes to, by id: the files they asked for, and, unless the view
 * they're in is `drawn`, which says where they are itself, those they come back to.
 */
export type ComesTo = (entries: readonly Entry[], drawn: boolean) => readonly string[];

export class Loader {
  readonly #work: LoaderWork;
  readonly ids: FileIds;
  #state: DiffState | undefined;
  #files: readonly FileVersions[] | undefined;
  #run: Run | undefined;
  #ready: Ready | undefined;
  #before: Before | undefined;
  /** On a loader of what was, whether some of its files are still to load ({@link Loader.#goOn}). */
  #unfinished = false;
  /** What's been worked out of each file at the head on screen, by id. */
  readonly #shown = new Map<string, Shown>();
  /** Files whose lines couldn't be read, and why. */
  readonly #failed = new Map<string, ReadFailure>();
  #moves: readonly Moved[] = [];
  /** Whether moved code is still looked for, as while files are on their way. */
  #findsMoves = false;
  #whitespace = true;
  /** Whether the view has said whether to show whitespace, which loading waits for. */
  #whitespaceKnown = false;
  #sink: Sink | undefined;
  /**
   * The files kept out that the reader loaded, by id, in it or in what was: they load in every diff
   * after it too.
   */
  #asked = new Set<string>();
  /** On a loader of what was, that of what's next. */
  #after: Loader | undefined;
  /** Which files the reader comes to, as the view is next drawn: see {@link comesTo}. */
  #comesTo: ComesTo = () => [];
  readonly #listeners = new Set<() => void>();
  #snapshot: Snapshot = {
    state: undefined,
    ready: undefined,
    held: undefined,
    progress: { done: 0, of: 0 },
    whitespace: true,
  };

  constructor(work: LoaderWork, ids = new FileIds()) {
    this.#work = work;
    this.ids = ids;
  }

  /**
   * What was ready before the loader started on what's next, as a loader of its own that has what was
   * worked out of it: for its view, which stays on screen, held, until the next takes its place, and
   * is drawn again of it as its tab comes back on screen meanwhile. That can take as long as a
   * comment written there does, so it loads what the reader asks for, and what was still on its way,
   * once the next has its first files. Nothing once the next is drawn, or is ready with no view
   * drawn of what was.
   */
  held(): Loader | undefined {
    return this.#before?.copy;
  }

  /** A loader of `ready`, what's drawn now, that has all this one worked out. */
  #copyOf(ready: Ready): Loader {
    const copy = new Loader(this.#work, this.ids);
    const run = this.#run;
    copy.#state = this.#state;
    copy.#ready = ready;
    copy.#run = runOf(ready, ready.entries, ready, new Set(run?.shown));
    // GitHub's files, with others of the local copy's about to take their place, are all in.
    copy.#unfinished = run !== undefined && this.#drawing(run);
    copy.#whitespace = this.#whitespace;
    for (const [id, shown] of this.#shown) copy.#shown.set(id, shown);
    for (const [id, failure] of this.#failed) copy.#failed.set(id, failure);
    copy.#asked = this.#asked;
    copy.#after = this;
    copy.#moves = this.#moves;
    copy.#changed();
    return copy;
  }

  /** Has a loader of what was load what was still on its way, unless it's at it already. */
  #goOn(): void {
    const run = this.#run;
    if (!run || !this.#unfinished) return;
    this.#unfinished = false;
    if (!run.entries.some((entry) => this.#left(run, entry))) return;
    this.#load(run).catch((error: unknown) => {
      if (!run.stopped) this.#work.log('Lo couldn’t load the diff on screen:', error);
    });
  }

  /** Has it stop, until it goes on again, for as long as the next's first files are on their way. */
  #pause(): void {
    const run = this.#run;
    if (!run) return;
    run.controller.abort();
    this.#run = runOf(run, run.entries, run, run.shown);
    this.#unfinished ||= run.entries.some((entry) => this.#left(run, entry));
  }

  /** Lets go of what was, once its view has given way to the next, or there's none. */
  #letGo(): void {
    this.#before?.copy.stop();
    this.#before = undefined;
  }

  /** The files main listed last: the last push's still, until it has listed those of the next. */
  files(): readonly FileVersions[] | undefined {
    return this.#files;
  }

  /** What there is to draw now. The same object until something changes. */
  snapshot(): Snapshot {
    return this.#snapshot;
  }

  /** Calls `listener` whenever the snapshot changes. Returns a function that stops it. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** What's been worked out of a file, by its id. */
  shown(id: string): Shown | undefined {
    return this.#shown.get(id);
  }

  /** Whether changes to whitespace alone show. */
  whitespaceShown(): boolean {
    return this.#whitespace;
  }

  /** Why file `id`'s lines couldn't be read, if they couldn't. */
  failure(id: string): ReadFailure | undefined {
    return this.#failed.get(id);
  }

  /**
   * Whether file `id`'s lines are on their way: it shows them, and they're neither in nor known not
   * to come.
   */
  awaits(id: string): boolean {
    const run = this.#run;
    const entry = run?.entries.find((each) => each.id === id);
    if (!run || !entry || !wants(run, entry)) return false;
    return !this.#shown.has(id) && !this.#failed.has(id);
  }

  /** The moves, once found. */
  moves(): readonly Moved[] {
    return this.#moves;
  }

  /** Whether there may be more: they're looked for again once the files on their way are in. */
  findsMoves(): boolean {
    return this.#findsMoves;
  }

  /**
   * Has the files `files` names come before the rest: in the first the view is drawn from, with the
   * ones around the first of them, and as each batch after it is chosen.
   */
  comesTo(files: ComesTo): void {
    this.#comesTo = files;
  }

  /**
   * Lets the drawn view hear what arrives, in place of the one drawn before it. Returns a function
   * that stops it, as it goes: by then, the next may be the one that hears.
   */
  attach(sink: Sink): () => void {
    this.#sink = sink;
    if (this.#before && this.#ready) {
      this.#letGo();
      this.#changed();
    }
    return () => {
      if (this.#sink === sink) this.#sink = undefined;
    };
  }

  /** Takes what main says of the diff. */
  take(state: DiffState): void {
    // With no files listed yet, whatever was is another diff's: main starts a head's again when its
    // changes start elsewhere than they did.
    const listed = listedIn(state);
    if (!listed || !this.#run || !followsOn(this.#run, listed)) this.#reset();
    this.#state = state;
    this.#files = state.files ?? this.#files;
    this.#startIfDue();
    // With none of the next's files listed yet, nothing of it waits for these.
    if (this.#before && !this.#run) this.#before.copy.#goOn();
    this.#changed();
  }

  /** Starts loading what main last said, unless it's under way, once whitespace is known. */
  #startIfDue(): void {
    const state = this.#state;
    if (!state || !this.#whitespaceKnown) return;
    const { files, partial, uncompared } = state;
    const listed = listedIn(state);
    if (!listed || files === null) return;
    const run = this.#run;
    if (run && run.from === listed.from && run.since === listed.since && followsOn(run, listed)) {
      return;
    }
    this.#start(listed, files, {
      partial,
      // Main keeps saying GitHub couldn't compare it once the local copy's files replace GitHub's.
      uncompared: uncompared && listed.from === 'github',
    });
  }

  /** Shows or hides changes to whitespace alone, diffing the files from the local copy again. */
  setWhitespace(shown: boolean): void {
    if (!this.#whitespaceKnown) {
      this.#whitespaceKnown = true;
      this.#whitespace = shown;
      this.#startIfDue();
      this.#changed();
      return;
    }
    if (this.#whitespace === shown) return;
    this.#whitespace = shown;
    this.#changed();
    const run = this.#run;
    if (!run || run.from !== 'local') return;
    // One whose lines are still on their way is diffed again as they come.
    const again = run.entries.filter(
      (entry) => this.#has(run, entry) && !this.#settled(run, entry),
    );
    void this.#rediff(run, again, shown).catch((error: unknown) =>
      this.#work.log('Lo couldn’t diff the files again:', error),
    );
  }

  /**
   * Highlights a file again, if what's been worked out of it came without: as for one the view
   * held while its highlighting was dropped.
   */
  recolor(id: string): void {
    const run = this.#run;
    const entry = run?.entries.find((each) => each.id === id);
    const shown = this.#shown.get(id);
    if (!run || !entry || shown?.from !== run.from || shown.tokens.old || shown.tokens.new) return;
    this.#highlightBatch(run, [entry]).catch((error: unknown) => {
      if (!run.stopped) this.#work.log('Lo couldn’t highlight a file:', error);
    });
  }

  /** Whether it has file `id`, too large to load unless it's asked for. */
  #keepsOut(id: string): boolean {
    const entry = this.#run?.entries.find((each) => each.id === id);
    return entry?.versions.start === 'large';
  }

  /** Whether the reader loaded file `id`, which was kept out as a large one is. */
  loaded(id: string): boolean {
    return this.#asked.has(id);
  }

  /**
   * Loads a file kept out, as `za` asks: its texts, then its diff, given to the view. Asked for in
   * what was, what's next loads its own too.
   */
  load(id: string): void {
    const run = this.#run;
    const entry = run?.entries.find((each) => each.id === id);
    const after = this.#after;
    if (after && after.#keepsOut(id)) after.load(id);
    if (!run || !entry) {
      this.#sink?.failed(id, { details: 'The diff on screen has no such file.' });
      return;
    }
    this.#failed.delete(id);
    this.#asked.add(id);
    // A new list of the same files, which stops this run, loads it still.
    run.shown.add(id);
    void this.#batch(run, [entry], true)
      .then(async () => {
        if (run.stopped) return;
        if (!this.#has(run, entry)) {
          // Why, as the batch said, if it did.
          const failure = this.#failed.get(id) ?? { details: 'Its lines didn’t come.' };
          this.#failed.set(id, failure);
          this.#sink?.failed(id, failure);
          return;
        }
        // Its changed lines may be code moved from or to another file.
        await this.#findMoves(run);
      })
      .catch((error: unknown) => {
        this.#work.log('Lo couldn’t load a file:', error);
        if (run.stopped) return;
        const failure = failureOf(error);
        this.#failed.set(id, failure);
        this.#sink?.failed(id, failure);
      });
  }

  /** Stops what's under way, as the tab closes. */
  stop(): void {
    this.#run?.controller.abort();
    this.#run = undefined;
    this.#letGo();
    this.#sink = undefined;
    this.#listeners.clear();
  }

  #reset(): void {
    this.#run?.controller.abort();
    // What was ready is kept until what's next is drawn, for its view to stay; what was kept of an
    // earlier one that never gave way stays.
    if (this.#ready && !this.#before) {
      this.#before = { ready: this.#ready, copy: this.#copyOf(this.#ready) };
    }
    this.#run = undefined;
    this.#ready = undefined;
    this.#shown.clear();
    this.#failed.clear();
    this.#moves = [];
    this.#findsMoves = false;
  }

  #start(
    listed: Listed,
    files: readonly FileVersions[],
    listing: Pick<Ready, 'partial' | 'uncompared'>,
  ): void {
    const { at, comparison, compareFrom, from } = listed;
    const previous = this.#run;
    previous?.controller.abort();
    if (this.#before) this.#before.copy.#pause();
    const all = files.map((versions, place) => {
      const key = keyOf(versions);
      return { place, versions, key, id: this.ids.of(key) };
    });
    const entries = (from === 'github' ? this.#bounded(all) : all).map((entry) => {
      // As its lines have it where nothing of it changed, which `#has` tells by.
      const was = this.#shown.get(entry.id)?.versions;
      const same = JSON.stringify(was) === JSON.stringify(entry.versions);
      return was && same ? { ...entry, versions: was } : entry;
    });
    const ready = this.#ready;
    // The view drawn from GitHub's files takes the local copy's in place when they're the same
    // files, however each starts out now: the view changes that where the reader isn't looking.
    // Other files are drawn anew.
    const drawn = new Set(ready?.entries.map((entry) => entry.id));
    const inPlace =
      ready !== undefined &&
      ready.at === at &&
      ready.comparison === comparison &&
      ready.compareFrom === compareFrom &&
      ready.entries.length === entries.length &&
      entries.every((entry) => drawn.has(entry.id));
    const shown = new Set<string>();
    if (inPlace) {
      // A file the view shows lines of, or is asked to, gets these, however it starts out now.
      for (const { id } of entries) {
        if (this.#shown.has(id) || previous?.shown.has(id)) shown.add(id);
      }
    } else {
      // Lines that aren't the ones listed now are on their way as its view is drawn.
      for (const { id, versions } of entries) {
        const was = this.#shown.get(id);
        if (was && !sameSides(was.versions, versions)) this.#shown.delete(id);
      }
    }
    for (const { id, versions } of entries) {
      if (versions.start === 'large' && this.loaded(id)) shown.add(id);
    }
    const run = runOf(listed, entries, listing, shown);
    this.#run = run;
    this.#failed.clear();
    if (inPlace) {
      this.#ready = {
        ...ready,
        start: listed.start,
        since: listed.since,
        from,
        entries,
        ...listing,
      };
    }
    void this.#load(run).catch((error: unknown) => {
      if (!run.stopped) this.#work.log('Lo couldn’t load the diff:', error);
    });
  }

  /**
   * Loads every file that shows its lines, but those in already as its list has them, as when only
   * which files show from where the reader left off changed. Before its view is drawn, the files of
   * the first screen come first, with the code they move, whose labels would move what's on screen
   * if they came after: the view is drawn from them. The rest go into it as they come, a batch at a
   * time, from where the reader is outward, and then the code moved between them.
   */
  async #load(run: Run): Promise<void> {
    this.#findsMoves = true;
    const order = this.#ordered(run.entries);
    const places = new Map(order.map(({ id }, place) => [id, place]));
    const left = order.filter((entry) => this.#left(run, entry));
    let colors: Promise<void> | undefined;
    const drawn = this.#drawing(run);
    if (!drawn) {
      // The diffs come first and the highlighting after, so it's drawn sooner.
      const first = this.#next(left, places, this.#comesTo(run.entries, false), FIRST);
      await this.#some(run, first, false);
      if (run.stopped) return;
      await this.#moved(run);
      if (run.stopped) return;
      if (this.#showsBefore()) {
        // What's on screen goes on meanwhile, and its code would lose its colors for a moment, and
        // its italics, which can take a wrapped line another row.
        colors = this.#highlight(run);
        await Promise.race([colors, new Promise((late) => setTimeout(late, COLORS_LATE))]);
        if (run.stopped) return;
      }
      this.#ready = {
        at: run.at,
        comparison: run.comparison,
        compareFrom: run.compareFrom,
        since: run.since,
        start: run.start,
        first: run.start,
        from: run.from,
        entries: run.entries,
        partial: run.partial,
        uncompared: run.uncompared,
      };
      // The view on screen, drawn of what was, may stay a while yet, as for a comment written in it,
      // and so may one off screen by now.
      const before = this.#before;
      if (before && this.#showsBefore()) before.copy.#goOn();
      else this.#letGo();
      this.#findsMoves = left.length > 0;
      this.#changed();
      colors ??= this.#highlight(run);
      if (left.length === 0) return colors;
    }
    const going = new Set<Promise<void>>();
    while (left.length > 0) {
      const near = this.#sink?.near();
      const asked = this.#comesTo(run.entries, near !== undefined);
      const ahead = near === undefined ? asked : [near, ...asked];
      const batch = this.#next(left, places, ahead, BATCH);
      // A view already drawn takes a file's diff and its highlighting at once, so what it shows
      // isn't left plain.
      const next = this.#some(run, batch, true).finally(() => going.delete(next));
      going.add(next);
      if (going.size >= IN_FLIGHT) await Promise.race(going);
      if (run.stopped) return;
    }
    await Promise.all(going);
    if (!run.stopped) await this.#moved(run);
    if (!run.stopped) this.#findsMoves = false;
    await colors;
    // Those that came without, as after a highlighter failed at one before them, once more.
    if (!run.stopped) await this.#highlight(run);
  }

  /**
   * Whether the view of what was ready before is on screen still, or one off it by now has a comment
   * being written.
   */
  #showsBefore(): boolean {
    const before = this.#before;
    if (!before) return false;
    return Boolean(this.#sink ?? before.copy.#sink) || this.#work.writing();
  }

  /**
   * Takes the next files to load out of `left`, as many as `most` allows: all those `ahead`, then
   * those with no lines yet before those that only swap theirs, each by how far it is from the
   * first of `ahead`, or from the first file, in the panel's order (`places`). What's above is
   * twice as far as what's below, since a reader goes down.
   */
  #next(
    left: Entry[],
    places: ReadonlyMap<string, number>,
    ahead: readonly string[],
    most: Most,
  ): Entry[] {
    const from = places.get(ahead[0] ?? '') ?? 0;
    const far = ({ id }: Entry): number => {
      if (ahead.includes(id)) return -1;
      const down = places.get(id)! - from;
      return (down < 0 ? -2 * down : down) + (this.#shown.has(id) ? 2 * places.size : 0);
    };
    left.sort((a, b) => far(a) - far(b));
    const asked = left.filter(({ id }) => ahead.includes(id)).length;
    return left.splice(0, Math.max(asked, fitting(left, 0, most)));
  }

  /** Loads a batch, or each of its files on its own if it can't be loaded whole. */
  async #some(run: Run, batch: readonly Entry[], highlight: boolean): Promise<void> {
    if (batch.length === 0) return;
    try {
      await this.#batch(run, batch, highlight);
    } catch (error) {
      await this.#oneByOne(run, batch, error);
    }
  }

  /** Finds the code the run's files move, or goes without, having said why. */
  async #moved(run: Run): Promise<void> {
    try {
      await this.#findMoves(run);
    } catch (error) {
      if (!run.stopped) this.#work.log('Lo couldn’t look for moved code:', error);
    }
  }

  /**
   * A batch failed as a whole, as when one file in it takes all the job's memory: each of its
   * files is tried on its own, so one can't keep the rest from showing.
   */
  async #oneByOne(run: Run, batch: readonly Entry[], error: unknown): Promise<void> {
    if (run.stopped) return;
    this.#work.log('Lo couldn’t load part of the diff, so it tries each file on its own:', error);
    for (const entry of batch) {
      if (run.stopped) return;
      if (batch.length === 1) {
        this.#fail(run, entry, failureOf(error));
        continue;
      }
      try {
        await this.#batch(run, [entry], true);
      } catch (alone) {
        if (!run.stopped) this.#fail(run, entry, failureOf(alone));
      }
    }
    this.#changed();
  }

  /** `entries` in the left panel's order, then any it doesn't list, in main's. */
  #ordered(entries: readonly Entry[]): Entry[] {
    return inOrder(entries, this.#work.order(entries.map(changeOf)), (key) => this.ids.find(key));
  }

  /**
   * GitHub's files, those past the first {@link TAB_LINES} lines its diffs draw between them, in
   * the panel's order, kept out to load from the local copy: the files the reader comes to first
   * get their lines.
   */
  #bounded(entries: readonly Entry[]): Entry[] {
    const out = new Set<string>();
    let drawn = 0;
    for (const { id, versions } of this.#ordered(entries)) {
      if (versions.start !== 'shown' && versions.start !== 'collapsed') continue;
      if (drawn + versions.reach <= TAB_LINES) drawn += versions.reach;
      else out.add(id);
    }
    return entries.map((entry) =>
      out.has(entry.id)
        ? {
            ...entry,
            versions: {
              ...entry.versions,
              start: 'large',
              large: `GitHub’s diffs of the files before it reach ${TAB_LINES.toLocaleString('en-US')} lines between them: it loads from the local copy`,
            },
          }
        : entry,
    );
  }

  /** How long the diff of each of `jobs` may take. */
  #budget(jobs: readonly { readonly entry: Entry }[]): number {
    return jobs.some(({ entry }) => this.loaded(entry.id)) ? LOADED_BUDGET : BUDGET;
  }

  /** Asks for a batch's texts, then diffs and highlights them, and keeps and gives what came. */
  async #batch(run: Run, batch: readonly Entry[], highlight: boolean): Promise<void> {
    const texts = await this.#texts(run, batch);
    if (run.stopped) return;
    const jobs: Job[] = [];
    batch.forEach((entry, index) => {
      const text = texts[index];
      const path = entry.versions.path.text;
      if (text?.kind === 'patch') {
        jobs.push({ entry, job: { kind: 'patch', path, patch: text.patch } });
      } else if (text?.kind === 'texts') {
        jobs.push({
          entry,
          job: { kind: 'texts', path, old: text.old, new: text.new },
          lines: { old: splitLines(text.old ?? ''), new: splitLines(text.new ?? '') },
        });
      } else {
        this.#fail(
          run,
          entry,
          text === undefined
            ? { details: NO_ANSWER }
            : text.tooLarge === undefined
              ? { reason: text.reason, details: text.why }
              : { reason: tooLargeReason(text.tooLarge) },
        );
      }
    });
    const whitespace = this.#whitespace;
    // GitHub's diffs draw their placeholders too: files reaching far between them go over several
    // jobs, so no one job holds more than so many lines.
    for (const part of byReach(jobs)) {
      if (run.stopped) return;
      const results = await this.#work.files(
        { files: part.map(({ job }) => job), whitespace, highlight, budget: this.#budget(part) },
        run.controller.signal,
      );
      if (run.stopped) return;
      this.#took(run, part, results, whitespace);
      // Whitespace hidden or shown meanwhile: only the files that were in by then were diffed
      // again.
      if (run.from === 'local' && whitespace !== this.#whitespace) {
        const entries = part.map(({ entry }) => entry).filter(({ id }) => this.#shown.has(id));
        await this.#rediff(run, entries, this.#whitespace);
      }
    }
    this.#changed();
  }

  /** The texts of `batch`, files of `run`, by their places in the list it's of. */
  #texts(run: Run, batch: readonly Entry[]): Promise<FileText[]> {
    const { at, comparison, compareFrom, start, since, from } = run;
    const files = batch.map((entry) => entry.place);
    return this.#work.texts({ at, comparison, compareFrom, start, since, from, files });
  }

  /** Keeps and gives what a job worked out of `jobs`' files, or says which it couldn't. */
  #took(
    run: Run,
    jobs: readonly Job[],
    results: readonly (FileResult | undefined)[],
    whitespace: boolean,
  ): void {
    jobs.forEach(({ entry, lines }, index) => {
      const result = results[index];
      if (!result?.ok) {
        this.#fail(run, entry, {
          details: result?.why ?? NO_ANSWER,
        });
        return;
      }
      const shownLines = result.lines ?? lines;
      if (!shownLines) {
        this.#fail(run, entry, { details: 'It came without its lines.' });
        return;
      }
      this.#shown.set(entry.id, {
        from: run.from,
        versions: entry.versions,
        lines: shownLines,
        gaps: result.gaps ?? [],
        diff: result.diff,
        tokens: result.tokens,
        changes: result.changes,
        whitespace: run.from === 'github' || whitespace,
      });
      this.#failed.delete(entry.id);
      if (this.#drawing(run)) this.#sink?.lines(entry.id);
    });
  }

  #fail(run: Run, entry: Entry, failure: ReadFailure): void {
    this.#work.log(
      `Lo couldn’t show ${entry.versions.path.text}:`,
      failure.details ?? failure.reason ?? '',
    );
    this.#failed.set(entry.id, failure);
    if (this.#drawing(run)) this.#sink?.failed(entry.id, failure);
  }

  /** Finds the code the run's files move, and gives it to the view. */
  async #findMoves(run: Run): Promise<void> {
    const none = { deleted: [], added: [] };
    const moves = await this.#work.moves(
      {
        // Generated files and lockfiles churn: code moved there isn't the author's.
        files: run.entries.map((entry) =>
          entry.versions.generated === null ? (this.#shown.get(entry.id)?.changes ?? none) : none,
        ),
      },
      run.controller.signal,
    );
    if (run.stopped) return;
    this.#moves = moves.flatMap((move) => {
      const from = run.entries[move.from.file];
      const to = run.entries[move.to.file];
      if (!from || !to) return [];
      return [
        {
          from: { file: from.id, first: move.from.first, last: move.from.last },
          to: { file: to.id, first: move.to.first, last: move.to.last },
          words: move.words,
        },
      ];
    });
    this.#sink?.moves(this.#moves);
    this.#changed();
  }

  /** Highlights the run's files that came without it, a batch at a time, first files first. */
  async #highlight(run: Run): Promise<void> {
    const plain = this.#ordered(run.entries).filter((entry) => {
      const shown = this.#shown.get(entry.id);
      return shown?.from === run.from && !shown.tokens.old && !shown.tokens.new;
    });
    const going = new Set<Promise<void>>();
    for (const batch of highlightBatches(plain, (entry) => this.#shown.get(entry.id))) {
      if (run.stopped) return;
      const next = this.#highlightBatch(run, batch)
        .catch((error: unknown) => {
          if (!run.stopped) this.#work.log('Lo couldn’t highlight part of the diff:', error);
        })
        .finally(() => going.delete(next));
      going.add(next);
      if (going.size >= IN_FLIGHT) await Promise.race(going);
    }
    await Promise.all(going);
  }

  async #highlightBatch(run: Run, batch: readonly Entry[]): Promise<void> {
    const files = batch.flatMap((entry) => {
      const shown = this.#shown.get(entry.id);
      if (!shown) return [];
      return [
        {
          entry,
          lines: shown.lines,
          path: entry.versions.path.text,
          old: joined(shown.lines.old),
          new: joined(shown.lines.new),
        },
      ];
    });
    if (files.length === 0) return;
    const tokens = await this.#work.highlight(
      { files: files.map(({ path, old, new: added }) => ({ path, old, new: added })) },
      run.controller.signal,
    );
    if (run.stopped) return;
    files.forEach(({ entry, lines }, index) => {
      const kept = this.#shown.get(entry.id);
      const found = tokens[index];
      // Unless other lines came for it meanwhile.
      if (kept?.lines !== lines || !found) return;
      this.#shown.set(entry.id, { ...kept, tokens: found });
      if (this.#drawing(run)) this.#sink?.tokens(entry.id, found);
    });
  }

  /** Diffs files again with whitespace shown or hidden, keeping their lines and highlighting. */
  async #rediff(run: Run, entries: readonly Entry[], whitespace: boolean): Promise<void> {
    for (const batch of batchesOf(this.#ordered(entries))) {
      if (run.stopped || this.#whitespace !== whitespace) return;
      const texts = await this.#texts(run, batch);
      const jobs = batch.flatMap((entry, index) => {
        const text = texts[index];
        if (text?.kind !== 'texts') return [];
        const job: FileJob = {
          kind: 'texts',
          path: entry.versions.path.text,
          old: text.old,
          new: text.new,
        };
        return [{ entry, job }];
      });
      if (jobs.length === 0) continue;
      const results = await this.#work.files(
        {
          files: jobs.map(({ job }) => job),
          whitespace,
          highlight: false,
          budget: this.#budget(jobs),
        },
        run.controller.signal,
      );
      if (run.stopped || this.#whitespace !== whitespace) return;
      jobs.forEach(({ entry }, index) => {
        const result = results[index];
        const kept = this.#shown.get(entry.id);
        if (!result?.ok || !kept) return;
        this.#shown.set(entry.id, {
          ...kept,
          diff: result.diff,
          changes: result.changes,
          whitespace,
        });
        if (this.#drawing(run)) this.#sink?.diff(entry.id, result.diff);
      });
    }
    if (!run.stopped) await this.#findMoves(run);
  }

  /** Whether what's drawn is `run`'s files: the same head, comparison, start and source. */
  #drawing(run: Run): boolean {
    const ready = this.#ready;
    return (
      ready?.at === run.at &&
      ready.comparison === run.comparison &&
      ready.compareFrom === run.compareFrom &&
      ready.from === run.from
    );
  }

  /** Whether `entry`'s lines are in as `run`, whose files it's of, lists it: read for its sides. */
  #has(run: Run, { id, versions }: Entry): boolean {
    const shown = this.#shown.get(id);
    return shown?.from === run.from && shown.versions === versions;
  }

  /** Whether `run` has nothing of `entry` left to load: it's in, diffed as whitespace shows now. */
  #settled(run: Run, entry: Entry): boolean {
    if (!this.#has(run, entry)) return false;
    return run.from === 'github' || this.#shown.get(entry.id)?.whitespace === this.#whitespace;
  }

  /** Whether `run` has `entry` still to load, for a view that shows its lines. */
  #left(run: Run, entry: Entry): boolean {
    return wants(run, entry) && !this.#settled(run, entry) && !this.#failed.has(entry.id);
  }

  #changed(): void {
    const run = this.#run;
    const counted = run ? run.entries.filter((entry) => wants(run, entry)) : [];
    const done = counted.filter(
      (entry) => (run && this.#has(run, entry)) || this.#failed.has(entry.id),
    ).length;
    const snapshot: Snapshot = {
      state: this.#state,
      ready: this.#ready,
      held: this.#before?.ready,
      progress: { done, of: counted.length },
      whitespace: this.#whitespace,
    };
    const before = this.#snapshot;
    if (
      before.state === snapshot.state &&
      before.ready === snapshot.ready &&
      before.held === snapshot.held &&
      before.progress.done === done &&
      before.progress.of === counted.length &&
      before.whitespace === snapshot.whitespace
    ) {
      return;
    }
    this.#snapshot = snapshot;
    for (const listener of this.#listeners) listener();
  }
}

/** Whether a run loads a file's lines: it shows them from the start, or the view shows them. */
function wants(run: Run, entry: Entry): boolean {
  return showsLines(entry.versions) || run.shown.has(entry.id);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Why a read that threw failed: main's own words for the window as the reason, or else what was
 * said, behind Details, with no reason, since its cause isn't known.
 */
function failureOf(error: unknown): ReadFailure {
  return error instanceof IpcError ? { reason: error.message } : { details: describe(error) };
}

/** Entries in batches of a few megabytes of lines to highlight, or as many files as a job takes. */
function highlightBatches(
  entries: readonly Entry[],
  shown: (entry: Entry) => Shown | undefined,
): Entry[][] {
  const batches: Entry[][] = [];
  let batch: Entry[] = [];
  let held = 0;
  for (const entry of entries) {
    const lines = shown(entry)?.lines;
    const size = lines ? sizeOf(lines.old) + sizeOf(lines.new) : 0;
    if (batch.length > 0 && (batch.length >= HIGHLIGHTS_PER_JOB || held + size > HIGHLIGHT_BYTES)) {
      batches.push(batch);
      batch = [];
      held = 0;
    }
    batch.push(entry);
    held += size;
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

/** Lines as the documents hold them, joined with `\n`; none for no lines. */
function joined(lines: readonly string[]): string | null {
  return lines.length === 0 ? null : lines.join('\n');
}

function sizeOf(lines: readonly string[]): number {
  let size = 0;
  for (const line of lines) size += line.length + 1;
  return size;
}

/** A file to work out, its lines when the window has them already. */
interface Job {
  readonly entry: Entry;
  readonly job: FileJob;
  readonly lines?: Shown['lines'];
}

/** `jobs` in runs whose patches draw {@link JOB_LINES} lines at most between them, if they can. */
function byReach(jobs: readonly Job[]): Job[][] {
  const parts: Job[][] = [];
  let part: Job[] = [];
  let lines = 0;
  for (const each of jobs) {
    const reach = each.job.kind === 'patch' ? patchReach(each.job.patch) : 0;
    if (part.length > 0 && lines + reach > JOB_LINES) {
      parts.push(part);
      part = [];
      lines = 0;
    }
    part.push(each);
    lines += reach;
  }
  if (part.length > 0) parts.push(part);
  return parts;
}

/** `entries` in batches, each as much as {@link BATCH} allows. */
function batchesOf(entries: readonly Entry[]): Entry[][] {
  const batches: Entry[][] = [];
  for (let at = 0; at < entries.length;) {
    const count = fitting(entries, at, BATCH);
    batches.push(entries.slice(at, at + count));
    at += count;
  }
  return batches;
}

/** How many of `entries` from `at` on one batch takes: at least one, if there is one. */
function fitting(entries: readonly Entry[], at: number, most: Most): number {
  let held = 0;
  let count = 0;
  for (; at + count < entries.length && count < most.files; count++) {
    const { old, new: added } = entries[at + count]!.versions;
    held += (old?.size ?? 0) + (added?.size ?? 0);
    if (count > 0 && held > most.bytes) break;
  }
  return count;
}

/** What couldn't be read, in words. */
export function problemSays(problem: DiffProblem): string {
  switch (problem.kind) {
    case 'local':
      return 'Couldn’t read the changes from the local copy';
    case 'compare':
      return 'Couldn’t compare the revisions';
    case 'github':
      return 'Couldn’t read the changed files';
    case 'tooLarge':
      return problem.fellBack
        ? `Changes over ${bytes(problem.limit)} · showing GitHub’s diff`
        : `The changes are over the ${bytes(problem.limit)} limit.`;
    default:
      throw new Error(`A problem Lo doesn’t know: ${JSON.stringify(problem satisfies never)}`);
  }
}
