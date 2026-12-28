// The auto-merge watch: auto-merge Lo turned on for a head you had approved, by the same press or
// before it, is kept in `merge_shipped`, a restart included. GitHub keeps auto-merge on when someone
// with write access pushes, and unless the base branch's rules want a new approval after a push, the
// push merges with the approvals already given, yours included. So while Lo runs, it reads each
// watched pull request's merge facts every 2 minutes, 5 while Lo is off screen, with a tab on it or
// without, as the account that turned it on, whoever the tabs act as since, and at once when a tab
// shows a push it hasn't read; and hands each read that came after auto-merge went on to
// `@lo/review`'s `afterPush`. On a push that would merge with your approval, Lo turns auto-merge off,
// in the pull request's turn among merge writes, and says so; when it can't tell, it says that and
// reads again; once there's nothing more to watch, the row goes. It watches only what Lo turned on so:
// auto-merge someone else turned on, before or after, or turned on again with another method, ends the
// watch, as does auto-merge GitHub refused to turn on. Once GitHub doesn't show the account the pull
// request any more, it reads no more until Lo starts again, and says so, unless the reader dismissed
// the same before. That's over once the pull request is merged or closed; what it said of a push
// isn't, since a push that merged with your approval may have no other word. Anything it said is over
// once another watch of the pull request starts, or auto-merge is off. Nothing here calls Electron.

import {
  causeOf,
  describeMergeRefusal,
  GithubError,
  isOnScreen,
  MERGE_FACTS,
  pullIdentity,
  PullRef,
  type MergeFacts,
  type Poller,
  type ReadMark,
} from '@lo/github';
import { afterPush, mergeSnapshot, type ShippedAutoMerge } from '@lo/review';

import { githubCause, type Cause } from '../../../ipc/cause.ts';
import type { Database } from '../../../main/database.ts';
import type { Method, Watched, Went } from '../contract.ts';
import { REFUSALS } from '../service.ts';
import { readsHeldUntil, type AutoAnswer, type MergingPoller, type WatchRead } from './merging.ts';

/**
 * How long between reads of a watched pull request, in milliseconds: 2 minutes while Lo is on
 * screen, in front or behind another window, and 5 while it's off screen.
 */
export const EVERY = { front: 2 * 60_000, back: 5 * 60_000 } as const;

const METHODS: readonly string[] = ['MERGE', 'SQUASH', 'REBASE'];

function isMethod(value: unknown): value is Method {
  return typeof value === 'string' && METHODS.includes(value);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** What's kept of auto-merge turned on for a head you approved: as {@link ShipWatch.keep} takes it. */
export interface Shipped {
  readonly login: string;
  readonly pull: PullRef;
  /** The head you approved, which auto-merge expects. */
  readonly head: string;
  /** The branch it merges into. */
  readonly base: string;
  /**
   * The method sent, or nothing on a branch with a merge queue, where GitHub reports a merge
   * commit whatever was asked, so the watch doesn't compare it.
   */
  readonly method: Method | null;
}

/** Auto-merge Lo turned on for a head you approved, as `merge_shipped` keeps it. */
export interface ShippedRow extends Shipped {
  /** Who turned it on, as GitHub spells the account once it answered. */
  readonly enabledBy: string;
  /** When, in milliseconds since the Unix epoch. */
  readonly at: number;
  /** Why it couldn't be watched, as the reader last dismissed it, until it can: none, if they didn't. */
  readonly dismissed: string | null;
}

/** `merge_shipped`: what the watch keeps, for a Lo started again. */
export class ShippedStore {
  readonly #database: Database;

  constructor(database: Database) {
    this.#database = database;
  }

  /** Every row, oldest first. */
  list(): ShippedRow[] {
    return this.#database
      .prepare(
        'SELECT login, owner, repo, number, head, enabled_by, method, base, shipped_at, dismissed FROM merge_shipped ORDER BY shipped_at',
      )
      .all()
      .flatMap((row): ShippedRow[] => {
        const { login, owner, repo, number, head, enabled_by, method, base, shipped_at } = row;
        const { dismissed } = row;
        if (
          typeof login !== 'string' ||
          typeof owner !== 'string' ||
          typeof repo !== 'string' ||
          typeof number !== 'number' ||
          typeof head !== 'string' ||
          typeof enabled_by !== 'string' ||
          typeof base !== 'string' ||
          typeof shipped_at !== 'number'
        ) {
          return [];
        }
        return [
          {
            login,
            pull: new PullRef(owner, repo, number),
            head,
            enabledBy: enabled_by,
            method: isMethod(method) ? method : null,
            base,
            at: shipped_at,
            dismissed: typeof dismissed === 'string' ? dismissed : null,
          },
        ];
      });
  }

  /** Keeps `row`, in place of the one for its account and pull request. */
  put(row: ShippedRow): void {
    const { pull } = row;
    this.#database
      .prepare(
        `INSERT INTO merge_shipped
           (login, owner, repo, number, head, enabled_by, method, base, shipped_at, dismissed)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (login, owner, repo, number) DO UPDATE SET
           head = excluded.head, enabled_by = excluded.enabled_by, method = excluded.method,
           base = excluded.base, shipped_at = excluded.shipped_at, dismissed = excluded.dismissed`,
      )
      .run(
        row.login,
        pull.repo.owner,
        pull.repo.name,
        pull.number,
        row.head,
        row.enabledBy,
        row.method,
        row.base,
        Math.round(row.at),
        row.dismissed,
      );
  }

  /** Keeps that the reader dismissed `why` the row for `login` on `pull` couldn't be watched, if it's kept. */
  dismiss(login: string, pull: PullRef, why: string): void {
    this.#database
      .prepare(
        'UPDATE merge_shipped SET dismissed = ? WHERE login = ? AND owner = ? AND repo = ? AND number = ?',
      )
      .run(why, login, pull.repo.owner, pull.repo.name, pull.number);
  }

  /** Forgets the row for `login` on `pull`. */
  remove(login: string, pull: PullRef): void {
    this.#database
      .prepare(
        'DELETE FROM merge_shipped WHERE login = ? AND owner = ? AND repo = ? AND number = ?',
      )
      .run(login, pull.repo.owner, pull.repo.name, pull.number);
  }
}

/** What the watch uses of an account's poller: what merging does, and where Lo is. */
export type WatchPoller = MergingPoller & Pick<Poller, 'presence' | 'open'>;

export interface WatchOptions {
  readonly store: ShippedStore;
  /** An account's poller. Throws for an account Lo doesn't have. */
  readonly poller: (login: string) => Promise<WatchPoller>;
  /** Turns auto-merge off for `pull` as `login`, by itself, as `Merging.turnOffWatched` does. */
  readonly turnOff: (
    pull: PullRef,
    login: string,
    poller: WatchPoller,
    heard: (answer: AutoAnswer) => void,
    read: WatchRead,
  ) => Went;
  /** Says what the watch did about a push. */
  readonly publish: (watched: Watched) => void;
  /** Says that what it last said of `pull` is over. */
  readonly over: (pull: PullRef) => void;
  readonly log: (line: string) => void;
  readonly now?: () => number;
  readonly newKey?: () => string;
  /** How long between reads, in milliseconds, on screen and off it. */
  readonly every?: { readonly front: number; readonly back: number };
}

/** Turning auto-merge off, as it was sent for the push `head`. */
interface Turning {
  readonly head: string;
  /** Whether GitHub's answer was lost: a read that finds it off settles it. */
  lost: boolean;
  /** Whether a read found it off before GitHub's answer said whether Lo turned it off. */
  off: boolean;
  /** Whether that read found it in the merge queue, which merges it. */
  queued: boolean;
}

/** A pull request the watch follows. */
interface Watching {
  row: ShippedRow;
  poller: WatchPoller | undefined;
  /** What a read a tab keeps must come after to be decided on: one made once auto-merge went on. */
  mark: ReadMark | undefined;
  /** What was last read of it, whose rules the next read needn't be given again. */
  facts: MergeFacts | undefined;
  /** The read under way that no tab keeps, until it's answered or given up. */
  asking: AbortController | undefined;
  /** Whether it's to be read again once that's answered, as a push shown meanwhile asks. */
  again: boolean;
  /** The pull request's node ID, once it's known. */
  pullRequestId: string | undefined;
  /** The head last read of it, or last shown by a tab: each is read once for being new. */
  head: string;
  /** Whether GitHub's answer to turning it on came, or was lost: until then, nothing is read. */
  answered: boolean;
  /** When the read last decided on was confirmed, so each is decided once. */
  decided: number | undefined;
  /** The push Lo sent turning auto-merge off for, while it waits to hear that it's off. */
  turning: Turning | undefined;
  /** The turn it's on, which each read that comes by itself in a while starts. */
  turn: number;
  /** How many turns in a row GitHub refused the account, and the last of them. */
  refusals: number;
  refused: number | undefined;
  /** The push Lo last said it can't tell about, or couldn't turn auto-merge off for. */
  told: string | undefined;
  timer: ReturnType<typeof setTimeout> | undefined;
  unlisten: (() => void) | undefined;
  gone: boolean;
}

/** What names a row: its account and pull request, ignoring case. */
function keyOf(login: string, pull: PullRef): string {
  return `${login.toLowerCase()}|${pull.key}`;
}

export class ShipWatch {
  readonly #options: WatchOptions;
  readonly #now: () => number;
  readonly #newKey: () => string;
  readonly #watching = new Map<string, Watching>();
  /** What was last said of each pull request, by its key, until it's over or dismissed. */
  readonly #told = new Map<string, { readonly row: ShippedRow; readonly watched: Watched }>();
  /** The pull requests a tab showed merged or closed, by their keys. */
  readonly #done = new Set<string>();
  #stopped = false;

  constructor(options: WatchOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#newKey = options.newKey ?? (() => crypto.randomUUID());
  }

  /** Watches every row kept, as after a restart: each read from now on came after it went on. */
  start(): void {
    for (const row of this.#options.store.list()) this.#follow(row, true);
  }

  /**
   * Keeps `shipped`, auto-merge Lo is about to turn on for a head you approved, and returns what
   * hears GitHub's answer: on, and the watch starts, with the method GitHub reports,
   * unless another account turned it on, and the row goes; refused, and the row goes; lost, and
   * the watch starts, for its reads to settle it.
   */
  keep(shipped: Shipped): (answer: AutoAnswer) => void {
    const row: ShippedRow = {
      ...shipped,
      enabledBy: shipped.login,
      at: this.#now(),
      dismissed: null,
    };
    this.#options.store.put(row);
    this.#over(row.pull);
    const watching = this.#follow(row, false);
    return (answer) => {
      if (watching.gone || this.#stopped) return;
      if (answer === 'lost') {
        this.#answered(watching);
        return;
      }
      if ('refused' in answer) {
        this.#end(watching);
        return;
      }
      const on = answer.autoMerge;
      if (on) {
        // Another account's auto-merge isn't the one Lo turned on.
        if (
          on.enabledBy !== undefined &&
          on.enabledBy.toLowerCase() !== watching.row.login.toLowerCase()
        ) {
          this.#end(watching);
          return;
        }
        // As GitHub reports it, but on a branch with a merge queue, where it reports a merge
        // commit whatever was asked.
        watching.row = {
          ...watching.row,
          enabledBy: on.enabledBy ?? watching.row.enabledBy,
          method:
            watching.row.method === null || !isMethod(on.method) ? watching.row.method : on.method,
        };
      }
      // First, as it's watched whether or not that can be kept.
      this.#answered(watching);
      if (on) this.#options.store.put(watching.row);
    };
  }

  /**
   * A tab shows `pull` at `head`, whichever account it acts as: a push not read yet is read now,
   * rather than at the next turn. Where it shows it merged or closed (`done`), that it couldn't be
   * watched is over, and what's kept of it for a Lo started again goes.
   */
  shown(pull: PullRef, head: string, done = false): void {
    if (!done) this.#done.delete(pull.key);
    else if (!this.#done.has(pull.key)) {
      this.#done.add(pull.key);
      this.#over(pull, 'cantWatch');
      for (const row of this.#options.store.list()) {
        if (!row.pull.equals(pull) || this.#watching.has(keyOf(row.login, row.pull))) continue;
        this.#options.store.remove(row.login, row.pull);
      }
    }
    const lower = head.toLowerCase();
    for (const watching of this.#watching.values()) {
      if (!watching.row.pull.equals(pull) || !watching.answered || watching.head === lower)
        continue;
      watching.head = lower;
      void this.#read(watching);
    }
  }

  /**
   * The reader dismissed what was said by `key`: why a pull request couldn't be watched isn't said
   * again by a Lo started again, until it can be.
   */
  dismiss(key: string): void {
    for (const [pull, { row, watched }] of this.#told) {
      if (watched.key !== key) continue;
      this.#told.delete(pull);
      if (watched.kind !== 'cantWatch' || watched.cause === null) return;
      this.#options.store.dismiss(row.login, row.pull, JSON.stringify(watched.cause));
      return;
    }
  }

  /** Reads nothing more and sends nothing more. */
  stop(): void {
    this.#stopped = true;
    for (const watching of this.#watching.values()) this.#quiet(watching);
    this.#watching.clear();
  }

  /** Follows `row`, reading it once GitHub's answer to turning it on came (`answered`). */
  #follow(row: ShippedRow, answered: boolean): Watching {
    const key = keyOf(row.login, row.pull);
    const before = this.#watching.get(key);
    if (before) {
      before.gone = true;
      this.#quiet(before);
    }
    const watching: Watching = {
      row,
      poller: undefined,
      mark: undefined,
      facts: undefined,
      asking: undefined,
      again: false,
      pullRequestId: undefined,
      head: row.head.toLowerCase(),
      answered,
      decided: undefined,
      turning: undefined,
      turn: 0,
      refusals: 0,
      refused: undefined,
      told: undefined,
      timer: undefined,
      unlisten: undefined,
      gone: false,
    };
    this.#watching.set(key, watching);
    this.#options
      .poller(row.login)
      .then((poller) => {
        if (watching.gone || this.#stopped) return;
        watching.poller = poller;
        watching.unlisten = poller.onEvent((event) => {
          if (event.kind !== 'read' && event.kind !== 'confirmed') return;
          if (event.pull.equals(row.pull) && event.name === MERGE_FACTS.name)
            this.#decide(watching);
        });
        if (watching.answered) void this.#read(watching);
      })
      .catch((error: unknown) => {
        // The account is gone, or not yet back: the row stays for a Lo that has it.
        this.#options.log(`watching ${row.pull.toString()}: ${describe(error)}`);
      });
    return watching;
  }

  /** GitHub's answer to turning it on came, or was lost: what's read from now on is decided on. */
  #answered(watching: Watching): void {
    watching.answered = true;
    if (watching.poller) void this.#read(watching);
  }

  /**
   * Reads `watching`'s pull request afresh now, then again in a while. The account's poller reads it
   * itself while that account has it on screen, which the tab shows too; any other, such as one
   * whose repository's account was switched, or with no tab, is read here.
   */
  async #read(watching: Watching): Promise<void> {
    const { poller, row } = watching;
    if (!poller || watching.gone || this.#stopped) return;
    clearTimeout(watching.timer);
    const every = this.#options.every ?? EVERY;
    watching.timer = setTimeout(
      () => {
        watching.turn += 1;
        void this.#read(watching);
      },
      isOnScreen(poller.presence) ? every.front : every.back,
    );
    // Any mark taken once it was answered will do: what's read after it came after that.
    watching.mark = poller.open?.equals(row.pull)
      ? poller.readAfresh(row.pull, MERGE_FACTS)
      : undefined;
    if (!watching.mark) await this.#ask(watching, poller);
  }

  /** Reads `watching`'s pull request here, as no tab of its account's does, and decides on it. */
  async #ask(watching: Watching, poller: WatchPoller): Promise<void> {
    // None while GitHub's rate limit holds reads, which the next turn's is for, and one at a time.
    if (readsHeldUntil(poller) !== undefined) return;
    if (watching.asking) {
      watching.again = true;
      return;
    }
    const { row } = watching;
    const asking = new AbortController();
    watching.asking = asking;
    try {
      // Before the facts: nothing is waited for between reading them and turning it off by them.
      watching.pullRequestId ??=
        poller.pullRequest(row.pull)?.details.id ??
        (await poller.readOnce((client) => pullIdentity(client, row.pull), asking.signal)).id;
      const facts = await poller.mergeFactsOnce(row.pull, watching.facts, asking.signal);
      if (watching.gone || this.#stopped) return;
      this.#decideOn(watching, poller, facts);
    } catch (error) {
      if (!asking.signal.aborted) this.#failed(watching, error);
    } finally {
      watching.asking = undefined;
    }
    if (!watching.again) return;
    watching.again = false;
    await this.#read(watching);
  }

  /**
   * A read here failed: the next turn's tries again, unless GitHub doesn't show the account the pull
   * request any more, two turns in a row, however many reads each made. Then it reads no more, and
   * says so, unless the reader dismissed the same before, and what's kept of it is for a Lo started
   * again, as once the account is let in. A signed-out account's reads ask GitHub nothing, and go on
   * once it's signed in.
   */
  #failed(watching: Watching, error: unknown): void {
    const { row } = watching;
    this.#options.log(`watching ${row.pull.toString()}: ${describe(error)}`);
    if (!(error instanceof GithubError) || !error.refusesAccess()) {
      watching.refusals = 0;
      watching.refused = undefined;
      return;
    }
    if (watching.refused === watching.turn) return;
    watching.refused = watching.turn;
    watching.refusals += 1;
    if (watching.refusals < REFUSALS) return;
    const { owner } = row.pull.repo;
    const cause = githubCause(causeOf(error, { owner, login: row.login }));
    const done = this.#done.has(row.pull.key);
    if (!done && row.dismissed !== JSON.stringify(cause)) {
      this.#say(watching, 'cantWatch', row.head, { cause });
    }
    this.#end(watching, !done);
  }

  /** Decides on the last read a tab keeps of `watching`'s pull request, once, if it came after the mark. */
  #decide(watching: Watching): void {
    const { poller, mark, row } = watching;
    if (!poller || !mark || !watching.answered || watching.gone || this.#stopped) return;
    const since = poller.readSince(row.pull, MERGE_FACTS, mark);
    if (since.kind === 'stale') {
      // Let go of, as when its tab closed, or its repository's account was switched: read here.
      watching.mark = undefined;
      return;
    }
    if (since.kind !== 'read') return;
    const read = since.read;
    if (watching.decided === read.fetchedAt) return;
    watching.decided = read.fetchedAt;
    this.#decideOn(watching, poller, read.value);
  }

  #decideOn(watching: Watching, poller: WatchPoller, facts: MergeFacts): void {
    watching.refusals = 0;
    watching.refused = undefined;
    if (watching.row.dismissed !== null) {
      // Once it can be watched, why it couldn't is said again if it comes back.
      watching.row = { ...watching.row, dismissed: null };
      this.#options.store.put(watching.row);
    }
    const { row } = watching;
    watching.facts = facts;
    watching.head = facts.pullRequest.head.toLowerCase();
    const snapshot = mergeSnapshot(facts, {
      headOnScreen: row.head,
      preferredMethod: undefined,
      headContainsBase: undefined,
    });
    const shipped: ShippedAutoMerge = {
      head: row.head,
      enabledBy: row.enabledBy,
      // Not compared on a branch with a merge queue: GitHub reports a merge commit whatever.
      method: row.method ?? snapshot.autoMerge?.method ?? 'MERGE',
    };
    const after = afterPush(snapshot, shipped);
    switch (after.kind) {
      case 'watch':
        return;
      case 'incomplete':
        poller.readMergeFactsAgain(row.pull);
        return;
      case 'cantTell':
        if (watching.told !== after.head) {
          watching.told = after.head;
          this.#say(watching, 'cantTell', after.head);
        }
        poller.readMergeFactsAgain(row.pull);
        return;
      case 'youApproved':
        watching.row = { ...row, head: after.head };
        watching.told = undefined;
        this.#options.store.put(watching.row);
        return;
      case 'ended': {
        const { turning } = watching;
        if (after.ended.kind === 'autoMergeOff' && turning !== undefined) {
          // Whether Lo turned it off, or someone else just before, GitHub's answer says, once it's in.
          turning.off = true;
          turning.queued = snapshot.queue.inQueue;
          if (!turning.lost) return;
          this.#say(watching, 'turnedOff', turning.head);
        } else if (after.ended.kind === 'autoMergeOff' && !snapshot.queue.inQueue) {
          // Nothing merges a push by itself any more.
          this.#over(row.pull);
        } else {
          this.#over(row.pull, 'cantWatch');
        }
        this.#end(watching);
        return;
      }
      case 'turnOffAutoMerge':
        this.#turnOff(watching, poller, facts, after.head);
        return;
      default:
        after satisfies never;
    }
  }

  /** Turns auto-merge off for the push `head`, as `facts` have it, unless that's under way already. */
  #turnOff(watching: Watching, poller: WatchPoller, facts: MergeFacts, head: string): void {
    if (watching.turning !== undefined) return;
    const { row } = watching;
    watching.pullRequestId ??= poller.pullRequest(row.pull)?.details.id;
    const { pullRequestId } = watching;
    if (pullRequestId === undefined) {
      // A tab's read, with no details kept beside it: asked for, and decided on what's read after.
      void this.#ask(watching, poller);
      return;
    }
    const turning: Turning = { head, lost: false, off: false, queued: false };
    const hears = (answer: AutoAnswer) => {
      if (watching.gone || this.#stopped || watching.turning !== turning) return;
      if (answer === 'lost') {
        turning.lost = true;
        if (!turning.off) return;
        this.#say(watching, 'turnedOff', head);
        this.#end(watching);
        return;
      }
      if ('refused' in answer) {
        watching.turning = undefined;
        if (turning.off) {
          // Someone else turned it off first, or GitHub did, as it joined the merge queue: there's
          // nothing of Lo's to say.
          if (!turning.queued) this.#over(row.pull);
          this.#end(watching);
          return;
        }
        // Said once a push: the next read tries again.
        if (watching.told === head) return;
        watching.told = head;
        const why = answer.refused ? `${describeMergeRefusal(answer.refused)}.` : null;
        this.#say(watching, 'notTurnedOff', head, { why });
        return;
      }
      if (answer.autoMerge === undefined) {
        this.#say(watching, 'turnedOff', head);
        this.#end(watching);
        return;
      }
      // Still on, as GitHub answered: the next read decides again.
      watching.turning = undefined;
    };
    watching.turning = turning;
    const sent = this.#options.turnOff(row.pull, row.login, poller, hears, {
      facts,
      pullRequestId,
    });
    if (sent.kind === 'sent') return;
    watching.turning = undefined;
    // Another merge write to it, or one unsettled, or GitHub out of reach: the next read tries again.
    const waits = ['busy', 'unsettled', 'offline', 'paused', 'unread', 'stopped'];
    if (waits.includes(sent.refusal.kind)) return;
    if (watching.told === head) return;
    watching.told = head;
    this.#say(watching, 'notTurnedOff', head, { why: sent.refusal.text });
  }

  /** Says what the watch did about `head`, a push after the approval it watches, and why. */
  #say(
    watching: Watching,
    kind: Watched['kind'],
    head: string,
    { why = null, cause = null }: { why?: string | null; cause?: Cause | null } = {},
  ): void {
    const { row } = watching;
    const watched: Watched = {
      key: this.#newKey(),
      owner: row.pull.repo.owner,
      repo: row.pull.repo.name,
      number: row.pull.number,
      login: row.login,
      kind,
      approved: row.head.toLowerCase(),
      head: head.toLowerCase(),
      why,
      cause,
    };
    this.#told.set(row.pull.key, { row, watched });
    try {
      this.#options.publish(watched);
    } catch (error) {
      this.#options.log(`watching ${row.pull.toString()}: ${describe(error)}`);
    }
  }

  /** Says that what was last said of `pull`, if anything, is over: where `only` is given, if it's that. */
  #over(pull: PullRef, only?: Watched['kind']): void {
    const told = this.#told.get(pull.key);
    if (!told || (only !== undefined && told.watched.kind !== only)) return;
    this.#told.delete(pull.key);
    this.#options.over(pull);
  }

  /** Watches `watching` no more, and forgets its row, unless a Lo started again may watch it. */
  #end(watching: Watching, keep = false): void {
    if (watching.gone) return;
    watching.gone = true;
    this.#quiet(watching);
    const key = keyOf(watching.row.login, watching.row.pull);
    if (this.#watching.get(key) === watching) this.#watching.delete(key);
    if (!keep) this.#options.store.remove(watching.row.login, watching.row.pull);
  }

  #quiet(watching: Watching): void {
    clearTimeout(watching.timer);
    watching.timer = undefined;
    watching.asking?.abort();
    watching.unlisten?.();
    watching.unlisten = undefined;
  }
}
