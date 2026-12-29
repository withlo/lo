// A chain that can't be a GitHub stack, merged a layer at a time, as it runs: its bottom layer moves
// onto the root first when it isn't there, then merges, through the app's jobs; once GitHub says it
// merged, each layer on it moves onto the root, in order. After a queue entry Lo reads the pull
// request until it merges, for 6 hours at most, or leaves the queue; after a lost answer, for 15
// minutes from the last one. Each move reads the base branch first and refuses one someone else
// moved since, and the first that doesn't go stops the rest: nothing is put back, and a merge isn't
// undone. The reader can have the rest moved again. A run lasts only while Lo is open: taken up by a
// Lo started again, it moves nothing by itself, and says which layers are still where they were.
// Nothing here calls Electron or GitHub.

import {
  describeMergeRefusal,
  GithubError,
  isRefusal,
  type ConversionStep,
  type MergeRefusal,
  type RepoRef,
  type StepDone,
} from '@lo/github';

import type { BaseMove, Method, Moved, MoveStatus, Progress, Together } from '../contract.ts';
import { causeOf } from './causes.ts';

/** Where the merged pull request stands, as a read of it says. */
export type Looked = 'merged' | 'queued' | 'open' | 'closed';

/** A pull request's base branch now, and whether it's still open. */
export interface Based {
  readonly base: string;
  readonly open: boolean;
}

export interface ChainOptions {
  readonly repo: RepoRef;
  /** The account it merges and moves the layers as. */
  readonly login: string;
  /** The bottom layer, which merges. */
  readonly number: number;
  readonly together: Extract<Together, { kind: 'chain' }>;
  /**
   * The method it merges with, which says whether the layers on it need a rebase once they've
   * moved: `null` into a merge queue whose method the account may not read, when they may.
   */
  readonly method: Method | null;
  /** Moves a pull request's base branch, as a conversion's step does, checking it first. */
  readonly retarget: (
    repo: RepoRef,
    step: ConversionStep,
    signal: AbortSignal,
  ) => Promise<StepDone | MergeRefusal>;
  /** Reads where the bottom layer stands now. */
  readonly look: (signal: AbortSignal) => Promise<Looked>;
  /** Reads the base branch pull request `pr` has now, and whether it's still open. */
  readonly based: (pr: number, signal: AbortSignal) => Promise<Based>;
  /**
   * How the run stood when Lo last quit, for one a Lo started again takes up: it only looks, until
   * the reader has the layers moved ({@link ChainRun.move}).
   */
  readonly was?: Extract<Progress, { kind: 'chain' }> | undefined;
  /** Says the run changed, for the window. */
  readonly changed: () => void;
  /** Called once, as the run ends, done or stopped. */
  readonly ended: () => void;
  readonly log: (line: string) => void;
  /** How long between reads while it waits for the merge, in milliseconds: a minute. */
  readonly every?: number;
  /** How long it waits for a merge from the queue, in milliseconds: 6 hours. */
  readonly queueFor?: number;
  /** How long it waits for a merge whose answer was lost, in milliseconds: 15 minutes. */
  readonly lostFor?: number;
  /** A clock that only moves forward. */
  readonly monotonic?: () => number;
}

/** A base branch change, as the run has it. */
interface Move {
  readonly move: BaseMove;
  readonly before: boolean;
  status: MoveStatus;
  detail: string | null;
  /** Why it didn't go, once it failed: nothing where that isn't known. */
  cause?: string | null;
}

type Phase = Extract<Progress, { kind: 'chain' }>['phase'];

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Why a chain's merge stopped, where whether its bottom layer moved onto the root isn't known. */
const FIRST_UNKNOWN = 'Its base branch move isn’t confirmed.';

/** What a move Lo can't tell the end of says. */
const NOT_CONFIRMED = 'Not confirmed';

/** What's said once the layers `prs` moved, asked for again: "Moved #46 onto main". */
function movedLine(prs: readonly number[], onto: string): string {
  return `Moved ${prs.length === 1 ? `#${prs[0]}` : `${prs.length} layers`} onto ${onto}`;
}

/** Whether `move`'s layer is where the plan wants it. */
function placed(move: Move): boolean {
  return move.status === 'done' || move.status === 'unchanged';
}

/** How the move before the merge stands in a run that stood as `was` when Lo quit, if it did. */
function beforeAgain(was: ChainOptions['was']): MoveStatus {
  const status = was?.moves.find((move) => move.before)?.status ?? 'todo';
  // Lo quit before it heard.
  return status === 'now' ? 'unknown' : status;
}

/** One chain's merge, a layer at a time. */
export class ChainRun {
  readonly #options: ChainOptions;
  readonly #moves: Move[];
  #stopping = new AbortController();
  readonly #monotonic: () => number;
  #phase: Phase;
  #text: string | null = null;
  #over = false;
  /** Its first move, while GitHub has it and after, where the bottom layer moves onto the root first. */
  #first: Promise<boolean> | undefined;
  /** It moves nothing by itself, but looks which layers have moved: Lo quit since it was confirmed. */
  #looks: boolean;
  /** The layers it moves again, as the reader asked once it had stopped without them. */
  #again: readonly number[] = [];
  /**
   * Whether the layers on it began to move, which happens once: whichever hears first that it
   * merged, GitHub's answer or a read of the pull request, starts it, and nothing after can.
   */
  #moving = false;
  /** While a wait reads the pull request, what it waits for, and how to make it wait for more. */
  #waiting:
    { readonly why: 'queue' | 'lost'; readonly to: (why: 'queue' | 'lost') => void } | undefined;

  constructor(options: ChainOptions) {
    this.#options = options;
    this.#monotonic = options.monotonic ?? (() => performance.now());
    const { was } = options;
    const { before, after } = options.together;
    this.#moves = [
      ...(before ? [{ move: before, before: true, status: beforeAgain(was), detail: null }] : []),
      ...after.map((move) => ({ move, before: false, status: 'todo' as const, detail: null })),
    ];
    this.#looks = was !== undefined;
    this.#phase = before && !was ? 'before' : 'merging';
  }

  /** Whether it's over, done or stopped. */
  get over(): boolean {
    return this.#over;
  }

  /** Whether it sends, or is about to, rather than wait for the merge or look what has moved. */
  get sending(): boolean {
    return !this.#over && !this.#looks && this.#phase !== 'waiting';
  }

  /** Whether it's still looking which layers have moved since Lo quit: nothing is known of it yet. */
  get looking(): boolean {
    return this.#looks && this.#moving && !this.#over;
  }

  /** How it goes, for the window. */
  view(): Progress {
    return {
      kind: 'chain',
      phase: this.#phase,
      moves: this.#moves.map((move) => ({
        move: { ...move.move },
        before: move.before,
        status: move.status,
        detail: move.detail,
      })),
      needsRebase: [...this.#options.together.needsRebase],
      text: this.#text,
    };
  }

  /**
   * Moves the bottom layer onto the root, when the plan says to, before it merges: whether the
   * merge may go now. When it may not, the run has stopped, saying why.
   */
  async moveFirst(): Promise<boolean> {
    const first = this.#moves.find((move) => move.before);
    if (!first) return true;
    this.#first = this.#run(first);
    const went = await this.#first;
    if (this.#over) return false;
    if (!went) {
      this.#skipRest();
      this.#stop(first.status === 'unknown' ? FIRST_UNKNOWN : 'Its base branch didn’t move.');
      return false;
    }
    this.#phase = 'merging';
    this.#changed();
    return true;
  }

  /**
   * The bottom layer, and the root it moved onto before the merge, or may have, where nobody can tell;
   * `moving` until GitHub has answered that; or nothing where it stays where it was, or was there already.
   */
  get first(): Moved | 'moving' | undefined {
    const first = this.#moves.find((move) => move.before);
    if (first?.status === 'now') return 'moving';
    if (first?.status !== 'done' && first?.status !== 'unknown') return undefined;
    const { pr, to } = first.move;
    return { pr, to, sure: first.status === 'done' };
  }

  /** {@link first}, once GitHub has answered. */
  async movedFirst(): Promise<Moved | undefined> {
    await this.#first;
    const { first } = this;
    return first === 'moving' ? undefined : first;
  }

  /**
   * GitHub says the bottom layer merged, or a read shows it: the layers on it move onto the root,
   * once, however many times it's heard. Heard once Lo had stopped waiting for it, they stay until the
   * reader asks ({@link ChainRun.move}).
   */
  merged(): void {
    if (this.#moving) return;
    this.#moving = true;
    if (this.#over) {
      this.#text = `#${this.#options.number} merged.`;
      this.#changed();
      return;
    }
    void (this.#looks ? this.#lookAfter() : this.#moveAfter());
  }

  /**
   * Moves the layers on the merged one that aren't on the root, as the reader asks once it stopped
   * without them. Answers whether it does.
   */
  move(): boolean {
    if (!this.#moving || this.#phase !== 'stopped') return false;
    const left = this.#moves.filter((move) => !move.before && !placed(move));
    for (const move of left) {
      move.status = 'todo';
      move.detail = null;
    }
    this.#again = left.map((move) => move.move.pr);
    this.#stopping = new AbortController();
    this.#over = false;
    this.#looks = false;
    void this.#moveAfter();
    return true;
  }

  /** Reads whether the bottom layer moved onto the root, where Lo quit before it heard. */
  async lookFirst(): Promise<void> {
    const first = this.#moves.find((move) => move.before);
    if (first?.status !== 'unknown') return;
    const now = await this.#based(this.#options.number);
    if (now) first.status = now.base === first.move.to ? 'done' : 'failed';
  }

  /** It joined the merge queue: the layers on it move once it merges. */
  enqueued(): void {
    if (this.#over || this.#moving) return;
    this.#waitFor('queue');
  }

  /** Lo can't tell whether it merged: it reads the pull request for a while to find out. */
  unsure(): void {
    if (this.#over || this.#moving) return;
    this.#waitFor('lost');
  }

  /**
   * GitHub refused the merge, or it failed: nothing more is done, and nothing is put back. Once a
   * read showed it merged, the layers on it go on moving.
   */
  failed(): void {
    if (this.#over || this.#moving) return;
    this.#skipRest();
    // The steps show nothing moved; one moved before it stays where it went.
    const first = this.#moves.find((move) => move.before);
    if (first?.status === 'unknown') this.#stop(FIRST_UNKNOWN);
    else if (first?.status !== 'done') this.#stop(null);
    else this.#stop(`#${this.#options.number}’s base branch is now ${first.move.to}.`);
  }

  /**
   * Lo is quitting, or the account that merges it was removed: nothing more is sent, and the steps
   * show where it stopped.
   */
  stop(): void {
    if (this.#over) return;
    this.#stopping.abort(new Error('It was stopped.'));
    this.#skipRest();
    this.#stop(null);
  }

  /**
   * Reads the pull request every so often until it merges: while it's in the merge queue, for 6
   * hours at most, and after a lost answer, for 15 minutes from the last one, or 6 hours once it
   * shows in the queue.
   */
  #waitFor(first: 'queue' | 'lost'): void {
    // One wait at a time. One already reading after a lost answer waits from now: for the queue,
    // when it's asked to, and for 15 minutes again after another lost answer, as GitHub, asked
    // again, may still be merging it.
    if (this.#waiting) {
      if (this.#waiting.why === 'lost') this.#waiting.to(first);
      return;
    }
    const { number } = this.#options;
    let why = first;
    let deadline = 0;
    const waiting = (now: 'queue' | 'lost') => {
      why = now;
      this.#waiting = { why: now, to: waiting };
      deadline =
        this.#monotonic() +
        (now === 'queue'
          ? (this.#options.queueFor ?? 6 * 60 * 60_000)
          : (this.#options.lostFor ?? 15 * 60_000));
      this.#phase = 'waiting';
      // After a lost answer, the window says Lo keeps checking.
      this.#text =
        now === 'queue' && !this.#looks
          ? 'The layers above move once it has merged, while Lo is open.'
          : null;
      this.#changed();
    };
    waiting(first);
    const every = this.#options.every ?? 60_000;
    const { signal } = this.#stopping;
    const look = async (): Promise<void> => {
      for (;;) {
        if (this.#over || this.#moving) return;
        if (this.#monotonic() >= deadline) {
          this.#skipRest();
          this.#stop(
            why === 'queue'
              ? `#${number} was still in the merge queue after 6 h.`
              : 'GitHub didn’t respond.',
          );
          return;
        }
        await pause(Math.min(every, Math.max(0, deadline - this.#monotonic())), signal);
        if (this.#over || this.#moving) return;
        let looked: Looked;
        try {
          looked = await this.#options.look(signal);
        } catch (error) {
          if (signal.aborted) return;
          this.#options.log(`reading #${number}: ${describe(error)}`);
          continue;
        }
        if (this.#over || this.#moving) return;
        switch (looked) {
          case 'merged':
            this.merged();
            return;
          case 'queued':
            if (why === 'lost') waiting('queue');
            continue;
          case 'open':
            // Out of the queue without merging. After a lost answer, it may merge yet.
            if (why === 'queue') {
              this.#skipRest();
              this.#stop('It left the merge queue.');
              return;
            }
            continue;
          case 'closed':
            this.#skipRest();
            this.#stop('It was closed.');
            return;
          default:
            looked satisfies never;
            continue;
        }
      }
    };
    void look().finally(() => {
      this.#waiting = undefined;
    });
  }

  /** The base branch pull request `pr` has now, or nothing where it can't be read. */
  async #based(pr: number): Promise<Based | undefined> {
    const { signal } = this.#stopping;
    try {
      return await this.#options.based(pr, signal);
    } catch (error) {
      if (!signal.aborted) this.#options.log(`reading #${pr}: ${describe(error)}`);
      return undefined;
    }
  }

  /**
   * Looks which layers are still on the merged one's branch since Lo quit, as GitHub moves them
   * itself where it deletes that branch, and stops where any is, or where that can't be read: it
   * moves none by itself. One closed since, or moved elsewhere by someone else, needs no move.
   */
  async #lookAfter(): Promise<void> {
    let unread = false;
    for (const move of this.#moves) {
      if (move.before) continue;
      const now = await this.#based(move.move.pr);
      if (this.#over) return;
      if (now) move.status = now.open && now.base === move.move.from ? 'skipped' : 'unchanged';
      else {
        move.status = 'unknown';
        move.detail = NOT_CONFIRMED;
        unread = true;
      }
    }
    if (this.#moves.every((move) => move.before || placed(move))) {
      this.#phase = 'done';
      this.#end();
      return;
    }
    const merged = `#${this.#options.number} merged.`;
    this.#stop(unread ? `${merged} GitHub didn’t respond.` : merged);
  }

  /**
   * Moves each layer on the merged one onto the root, in order, stopping at the first that fails.
   * Only {@link ChainRun.merged} starts it, once, and the reader after that.
   */
  async #moveAfter(): Promise<void> {
    if (this.#over) return;
    this.#phase = 'moving';
    this.#text = null;
    this.#changed();
    for (const move of this.#moves) {
      if (move.before || move.status !== 'todo') continue;
      const went = await this.#run(move);
      if (this.#over) return;
      // The steps show which moved: the reason is why this one didn't.
      if (!went) {
        this.#skipRest();
        this.#stop(move.cause ?? null);
        return;
      }
    }
    // The toast says it merged, and the stack shows the layers that need a rebase. That was said
    // already where the reader had the layers moved after.
    const [onto] = this.#options.together.after;
    this.#phase = 'done';
    this.#text = this.#again.length > 0 && onto ? movedLine(this.#again, onto.to) : null;
    this.#end();
  }

  /** Sends one move, saying how it went: whether it's where the plan wants it now. */
  async #run(move: Move): Promise<boolean> {
    move.status = 'now';
    this.#changed();
    const { signal } = this.#stopping;
    let done: StepDone | MergeRefusal;
    try {
      done = await this.#options.retarget(
        this.#options.repo,
        { kind: 'retarget', retarget: move.move },
        signal,
      );
    } catch (error) {
      if (signal.aborted) {
        move.status = 'skipped';
        return false;
      }
      const lost = error instanceof GithubError && error.mayHavePosted();
      move.status = lost ? 'unknown' : 'failed';
      move.detail = lost ? NOT_CONFIRMED : describe(error);
      const cause = causeOf(error, { login: this.#options.login, owner: this.#options.repo.owner });
      move.cause = cause === '' ? null : cause;
      this.#changed();
      return false;
    }
    if (isRefusal(done)) {
      move.status = 'failed';
      move.detail =
        done.refusal === 'baseChanged'
          ? `Already on ${done.now}.`
          : `${describeMergeRefusal(done)}.`;
      this.#changed();
      return false;
    }
    move.status = done.kind === 'alreadyThere' ? 'unchanged' : 'done';
    this.#changed();
    return true;
  }

  /** Marks every move not sent as never to be. */
  #skipRest(): void {
    for (const move of this.#moves) if (move.status === 'todo') move.status = 'skipped';
  }

  #stop(text: string | null): void {
    this.#phase = 'stopped';
    this.#text = text;
    this.#end();
  }

  #end(): void {
    if (this.#over) return;
    this.#over = true;
    this.#stopping.abort(new Error('The run is over.'));
    this.#changed();
    this.#options.ended();
  }

  #changed(): void {
    try {
      this.#options.changed();
    } catch (error) {
      this.#options.log(`a chain's merge: ${describe(error)}`);
    }
  }
}

/** Waits `wait` milliseconds, or until `signal` gives up. */
function pause(wait: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, wait);
    signal.addEventListener('abort', done, { once: true });
  });
}
