// A pull request's tab's revisions in main: built from GitHub's push history, as the account's
// poller keeps it, and the heads Lo's pollers saw; each head fetched into the local copy, so a
// revision GitHub no longer has, and Lo never fetched, shows as no longer available; and what the
// tab compares. When it opens, that's the more recent of two markers (the account's last review,
// and the newest revision on screen when it last left the pull request here) against the head on
// screen, or the whole pull request; then whatever the reader picks. After a restart it's what the
// tab compared, unless there's a push the reader hasn't seen. A comparison of revisions is made in
// the local copy, across a rebase, once it has both. Once anything is drawn, what's compared changes
// only when the reader asks: a comparison the markers ask for that comes too late to be drawn first
// is offered instead. It marks files viewed on GitHub through the account's poller, notes the head
// each was marked at, and follows marks set elsewhere, so a file a later push changed shows only what
// changed since the reader viewed it. Nothing here calls Electron.

import { GitError, type Oid, parseOid, type Repo } from '@lo/git';
import {
  activityEntries,
  causeOf,
  type Cached,
  GithubError,
  lastReview,
  markFileAsViewed,
  PullRef,
  PUSH_HISTORY,
  type Poller,
  type PollEvent,
  type PullRequest,
  type PushHistory,
  readPullSummary,
  saidBy,
  unavailableHeads,
  unmarkFileAsViewed,
} from '@lo/github';
import {
  baseHistory,
  baseTipAt,
  type BaseTip,
  buildRevisions,
  defaultComparison,
  type PushRecord,
  pushRecords,
  type Revision,
  Revisions,
  viewedFileComparison,
  writeFailed,
} from '@lo/review';
import { z } from 'zod';

import { detailsOf, githubCause } from '../../../ipc/cause.ts';
import { IpcError } from '../../../ipc/contract.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import { PATH_LIMIT, pathBytes } from '../../tree/contract.ts';
import {
  comparison,
  HOLD_LIMIT,
  SETTLE_LIMIT,
  type Compared,
  type CompareWhy,
  type ComparisonView,
  type Marked,
  type Replay,
  type RevisionRow,
  type RevisionsProblem,
} from '../contract.ts';
import type { Comparing, OnScreen, Side, Since, SinceGroup } from '../service.ts';
import type { Marks, ViewedRecord } from './marks.ts';

/** What a tab compares, as it's kept: `failed` once it couldn't be compared at the last start. */
const keptComparison = comparison.extend({ failed: z.literal(true).optional() });

/** Why two revisions can't be compared, with what Git or the system said, if anything. */
class Uncompared extends Error {
  readonly why: CompareWhy;

  constructor(why: CompareWhy, message: string) {
    super(message);
    this.name = 'Uncompared';
    this.why = why;
  }
}

/**
 * What the revisions use of an account's poller: the push history it keeps, and its events; the
 * pull request's details, with GitHub's viewed marks; and its writes, which mark files viewed.
 */
export interface HistoryPoller extends Pick<
  Poller,
  'pushHistory' | 'onEvent' | 'pullRequest' | 'writeChanging'
> {
  cachedRead(pull: PullRef, kind: typeof PUSH_HISTORY): Cached<PushHistory> | undefined;
}

export interface RevisionsTabOptions {
  readonly id: string;
  /** The poller of each account, as the accounts feature provides it. */
  readonly github: { poller(login: string): Promise<HistoryPoller> };
  /** The tab's local copy's clone, once it's opened. */
  readonly clone: () => Promise<Repo> | undefined;
  readonly marks: Marks;
  /** What the tab compared last, as JSON, kept across restarts: nothing for the whole pull request. */
  readonly kept: {
    get(): string | undefined;
    set(kept: string | undefined): void;
  };
  /** Sends the revisions to the window, each time they change. */
  readonly publish: (view: ComparisonView) => void;
  /** Says what the tab compares may have changed. */
  readonly changed: () => void;
  readonly log: (line: string) => void;
  readonly now?: (() => number) | undefined;
  /** How long the diff waits for the comparison "last seen here" asks for: {@link HOLD_LIMIT}. */
  readonly holdLimit?: number | undefined;
  /**
   * How long revisions built without the local copy's commits wait for them before they're
   * settled: {@link SETTLE_LIMIT}.
   */
  readonly settleLimit?: number | undefined;
}

/** A comparison that's ready to show: what was asked, and its sides in the local copy. */
interface Ready {
  readonly chosen: Compared;
  readonly comparing: Comparing;
}

/** What's known of each revision's base, by head. */
interface BaseOf {
  readonly base: Oid;
  /** Whether the tip it was worked out from may be wrong. */
  readonly uncertain: boolean;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Whether `info`'s newest head is GitHub's, rather than only what Lo saved, which a push may have passed. */
function saysNewest(info: PullTabInfo): boolean {
  return info.saved !== true && !info.provisional;
}

function same(a: Compared | undefined, b: Compared | undefined): boolean {
  return a?.from === b?.from && a?.to === b?.to;
}

export class RevisionsTab {
  readonly id: string;
  readonly #options: RevisionsTabOptions;
  #info: PullTabInfo | undefined;
  #pull: PullRef | undefined;
  #login: string | undefined;
  #poller: HistoryPoller | undefined;
  #unsubscribe: (() => void) | undefined;
  /** The push history the revisions are built from: one whose head is GitHub's newest. */
  #history: PushHistory | undefined;
  /** The newest push history read, kept until GitHub's newest head is its head. */
  #candidate: PushHistory | undefined;
  #status: ComparisonView['status'] = 'loading';
  #revisions: Revisions | undefined;
  /** Counts builds, so a build that finishes after a newer one started is dropped. */
  #build = 0;
  /** Whether a build is under way, which says what it comes to once it ends. */
  #building = false;
  /** The head the revisions are built to end at, or being built to: GitHub's newest then. */
  #builtTo: string | undefined;
  /** Whether the revisions were built with the pull request's commits from the local copy. */
  #withCommits = false;
  /** Whether revisions built without the commits have waited for them as long as they may. */
  #waitedForCommits = false;
  #settleTimer: ReturnType<typeof setTimeout> | undefined;
  /** Heads GitHub no longer has, which the local copy lacks. */
  readonly #lost = new Set<string>();
  /** Heads the local copy has, as the last fetch of the revisions found. */
  readonly #present = new Set<string>();
  /** The first line of each head's commit, by head, once the local copy has it. */
  readonly #subjects = new Map<string, string>();
  /** The revisions' heads, and their bases' tips, fetched into the local copy, by the heads. */
  #fetched: string | undefined;
  #fetching: Promise<void> | undefined;
  /** Each revision's base tip, and base, by head, once worked out. */
  readonly #tips = new Map<string, BaseTip>();
  readonly #bases = new Map<string, BaseOf>();
  /**
   * The base branch's tip taken for each revision pushed since the push history was read, by head,
   * until a history that has it says which it was.
   */
  readonly #assumed = new Map<string, string>();
  /** Counts the times more was known of the tips, so a base worked out from less isn't kept. */
  #tipsVersion = 0;
  /** "Last seen here", as it was when the tab first showed. */
  #lastSeen: string | undefined;
  /** The heads the reader has seen in the tab, the newer side of each diff drawn. */
  readonly #drawn = new Set<string>();
  /** The head on screen when the tab was last updated. */
  #shownBefore: string | undefined;
  /** The head Lo had saved, if the tab opened at it, until GitHub's newest is on screen. */
  #openedAt: string | undefined;
  #started = false;
  /** What to compare, when it isn't the whole pull request at the head on screen. */
  #chosen: Compared | undefined;
  /** What the tab compared as Lo last quit, if it was revisions. */
  #was: Compared | undefined;
  /** What's kept now: that, or what it compares since. */
  #kept: Compared | undefined;
  /** What's kept now, as it's stored. */
  #keptAs: string | undefined;
  /**
   * Whether what's kept stays though it isn't compared: it came too late to be drawn first, so it's
   * offered, or couldn't be compared this once.
   */
  #staysKept = false;
  /** Whether what's kept couldn't be compared at the last start that tried, and at this one. */
  #failedBefore = false;
  #failedNow = false;
  /** Whether the reader has picked what to compare, which the default never replaces. */
  #picked = false;
  /** Whether the default comparison has been decided. */
  #defaulted = false;
  /**
   * Whether nothing should be drawn until the default comparison is ready. Only while it holds is
   * the default put on screen by itself: once anything may be drawn, it's offered instead.
   */
  #holding = false;
  /** A comparison the markers ask for, offered once it came too late to be drawn first. */
  #offered: Compared | undefined;
  #holdTimer: ReturnType<typeof setTimeout> | undefined;
  #ready: Ready | undefined;
  /** The comparison being made ready. */
  #preparing: Compared | undefined;
  #replay: Replay | undefined;
  #conflicted = 0;
  #uncertain = false;
  #problem: RevisionsProblem | undefined;
  #closed = false;
  #said: string | undefined;
  /** The local copy's clone, once a fetch of the revisions has opened it. */
  #repo: Repo | undefined;
  /** Where the account marked each file viewed, by path, as read from the database: once, then kept. */
  #records: Map<string, string> | undefined;
  /** What's on screen that files are shown from where they left off in: `from..to`. */
  #sinceFor: string | undefined;
  /**
   * The files shown from where they left off, for what's on screen, by path, and where from. A file
   * only ever joins, so one the reader marks viewed again doesn't show its whole change again.
   */
  readonly #sinceFiles = new Map<string, { from: string; why: SinceGroup['why'] }>();
  /** Each revision the files are shown from, compared once with the newer side on screen. */
  readonly #sinceComparing = new Map<string, Comparing>();
  #since: Since | undefined;
  /** What {@link RevisionsTab.#since} holds, to tell when it changes. */
  #sinceSaid: string | undefined;
  /** Counts the changes to {@link RevisionsTab.#since}, which name it. */
  #sinceVersion = 0;

  constructor(options: RevisionsTabOptions) {
    this.#options = options;
    this.id = options.id;
  }

  /** What the tab compares now, for the diff and the tree. */
  onScreen(): OnScreen {
    const target = this.#sinceTarget();
    const since =
      target !== undefined && this.#sinceFor === targetKey(target) ? this.#since : undefined;
    if (this.#ready) return { kind: 'revisions', comparing: this.#ready.comparing, since };
    if (this.#holding) {
      return { kind: 'waiting', why: this.#waitingWhy() };
    }
    return { kind: 'head', since };
  }

  /** The revisions and what's compared, as the window gets them. */
  view(): ComparisonView {
    const info = this.#info;
    const shown = info?.shown;
    const history = this.#history;
    const revisions = this.#revisions;
    const local = info?.local;
    const onScreen =
      this.#ready?.chosen ??
      (this.#holding || shown === undefined ? undefined : { from: null, to: shown });
    const wanted = this.#chosen ?? (shown === undefined ? undefined : { from: null, to: shown });
    const review = history ? lastReview(history) : undefined;
    return {
      id: this.id,
      status: this.#status,
      revisions: revisions ? this.#rows(revisions, history) : [],
      base: history
        ? { branch: history.baseBranch, commit: local?.kind === 'ready' ? local.base : null }
        : null,
      markers: {
        review: review !== undefined && revisions?.find(review) ? review : null,
        lastSeen:
          this.#lastSeen !== undefined && revisions?.find(this.#lastSeen) ? this.#lastSeen : null,
      },
      shown: shown ?? null,
      comparison: onScreen ?? null,
      pending: wanted !== undefined && !same(wanted, onScreen) ? wanted : null,
      offered: this.#offered && !same(this.#offered, onScreen) ? this.#offered : null,
      waitingFor: local?.kind === 'noGit' ? 'git' : local?.kind === 'ready' ? null : 'local',
      settled:
        revisions !== undefined &&
        (this.#withCommits ||
          this.#waitedForCommits ||
          local?.kind === 'noGit' ||
          local?.kind === 'failed' ||
          local?.kind === 'retrying'),
      replay: this.#ready ? (this.#replay ?? null) : null,
      conflicted: this.#ready ? this.#conflicted : 0,
      uncertain: this.#ready ? this.#uncertain : false,
      start: this.#older(),
      problem: this.#problem ?? null,
    };
  }

  /** The commit whose lines the comparison made ready has on its older side, if they're one's. */
  #older(): Oid | undefined {
    if (!this.#ready) return undefined;
    const { old, new: now } = this.#ready.comparing;
    // The heads themselves are compared where the replay conflicted.
    return old.base === now.base || this.#replay === 'conflicted' ? old.head : undefined;
  }

  /** Follows the tab as it is now. */
  update(info: PullTabInfo): void {
    if (this.#closed) return;
    this.#info = info;
    const pull = new PullRef(info.repository.owner, info.repository.name, info.number);
    const login = info.acting?.kind === 'account' ? info.acting.login : undefined;
    if (this.#pull?.key !== pull.key || this.#login?.toLowerCase() !== login?.toLowerCase()) {
      const built = this.#pull?.key === pull.key && this.#revisions !== undefined;
      if (built && !this.#holding && this.#login !== undefined && login !== undefined) {
        this.#switchTo(pull, login);
      } else this.#reset();
      this.#pull = pull;
      this.#login = login;
    }
    if (info.acting?.kind === 'anonymous') this.#status = 'signIn';
    if (login === undefined || info.shown === undefined) {
      this.#publish();
      return;
    }
    if (!this.#started) this.#start(pull, login, info.shown);
    const before = this.#shownBefore;
    if (before !== undefined && before !== info.shown) {
      if (before === this.#openedAt && !this.#picked) this.#openAgain(info.shown);
      else this.#shownMoved(before, info.shown);
    }
    this.#shownBefore = info.shown;
    if (info.saved !== true && info.latest === info.shown) this.#openedAt = undefined;
    // A history kept until GitHub's newest head was its own may be the one now.
    if (this.#candidate && this.#candidate !== this.#history) this.#takeHistory(this.#candidate);
    const pushed = this.#newest() !== this.#builtTo;
    if (this.#revisions && (pushed || (info.local.kind === 'ready' && !this.#withCommits))) {
      void this.#rebuild();
    }
    const { local } = info;
    if (local.kind === 'ready') {
      this.#forgetAssumed((head, tip) => head === local.head && tip !== local.base);
    }
    this.#advance();
    this.#refreshSince();
    this.#publish();
  }

  /**
   * GitHub's newest head, as the tab knows it, which the newest revision has: a push shows as one at
   * once, though the push history that names it is read after.
   */
  #newest(): string | undefined {
    return this.#info?.latest ?? this.#history?.head;
  }

  /** Heads a poller saw on the pull request: those no revision has yet make them again. */
  heard(pull: PullRef, heads: readonly string[]): void {
    if (this.#closed || this.#pull?.key !== pull.key || !this.#history) return;
    if (!heads.some((head) => this.#revisions?.get(head) === undefined)) return;
    // Once the tab has heard of them too, from the same poll: which of them is the newest.
    queueMicrotask(() => {
      if (!this.#closed) void this.#rebuild();
    });
  }

  /**
   * Compares revision `from`, or the base, with revision `to`, as the reader asked: at once if the
   * local copy has both, or once it has.
   */
  compare(from: string | null, to: string): void {
    if (this.#closed) return;
    const revisions = this.#revisions;
    if (this.#login === undefined) {
      throw new IpcError('refused', 'Revisions show only for a signed-in account.');
    }
    if (!revisions) throw new IpcError('unavailable', 'The revisions aren’t read yet.');
    if (this.#info?.local.kind === 'noGit') {
      throw new IpcError('unavailable', 'Git wasn’t found');
    }
    const end = revisions.position(to);
    // A newer push the reader loaded is a revision once its push history is read.
    const loaded = end === undefined && to === this.#info?.shown;
    if (end === undefined && !loaded) {
      throw new IpcError('invalid', `${to} isn’t one of the revisions.`);
    }
    if (from !== null) {
      const start = revisions.position(from);
      if (start === undefined) throw new IpcError('invalid', `${from} isn’t one of the revisions.`);
      if (end !== undefined && start >= end) {
        throw new IpcError('invalid', 'A comparison goes from an older revision to a newer one.');
      }
    }
    for (const head of from === null ? [to] : [from, to]) {
      if (!revisions.get(head)?.available && !(loaded && head === to)) {
        throw new IpcError('unavailable', `${this.#label(head)} is no longer available.`);
      }
    }
    this.#picked = true;
    this.#staysKept = false;
    this.#release();
    this.#offered = undefined;
    this.#chosen = from === null && to === this.#info?.shown ? undefined : { from, to };
    this.#problem = undefined;
    this.#advance();
    this.#publish();
  }

  /** The diff was drawn with `head` as its newer side: the reader has seen it. */
  drawn(head: string): void {
    if (!this.#closed) this.#drawn.add(head);
  }

  /**
   * The newest revision the reader has seen, now or before: "last seen here" once they leave, which
   * never goes back to an older one. Nothing while no diff has been drawn.
   */
  #newestSeen(): string | undefined {
    if (this.#drawn.size === 0) return undefined;
    let seen = this.#lastSeen;
    for (const head of this.#drawn) {
      if (seen === undefined || this.#isNewer(head, seen)) seen = head;
    }
    return seen;
  }

  /**
   * Whether `head` is known to be a newer revision than `other`: by the revisions read, and before
   * they're read, or have both, only where GitHub says it's the newest.
   */
  #isNewer(head: string, other: string): boolean {
    const info = this.#info;
    if (info && saysNewest(info) && info.latest === head) return true;
    const at = this.#revisions?.position(head);
    const from = this.#revisions?.position(other);
    return at !== undefined && from !== undefined && at > from;
  }

  /** The reader left the pull request: the newest revision they've seen is "last seen here". */
  left(): void {
    const login = this.#login;
    const pull = this.#pull;
    const seen = this.#newestSeen();
    if (login === undefined || pull === undefined || seen === undefined) return;
    try {
      this.#options.marks.setLastSeen(login, pull, seen, this.#now());
    } catch (error) {
      this.#options.log(`noting where the reader left off: ${describe(error)}`);
    }
  }

  /**
   * Marks the file GitHub lists at `path` viewed, or clears its mark, as the tab's account, through
   * its poller: `at` is the head of what the diff shows. GitHub marks a file as of its newest head
   * (`markFileAsViewed` takes no commit), so marking refuses as `moved` unless that's `at`: GitHub is
   * asked first while the tab knows only the head Lo saved, which a push may have passed. Clearing
   * goes whatever the head. Both refuse as `paused` while GitHub has asked Lo to hold off, rather
   * than land minutes after the key, and say why as `failed` when GitHub doesn't take them. A file
   * marked is noted at `at`, and its note forgotten once its mark is cleared, even if the tab has
   * moved on by then: the mark is the pull request's.
   */
  async markViewed(path: string, viewed: boolean, at: string): Promise<Marked> {
    const login = this.#login;
    const pull = this.#pull;
    const info = this.#info;
    if (this.#closed || pull === undefined || info === undefined) {
      throw new IpcError('missing', 'The pull request’s tab closed.');
    }
    if (login === undefined) {
      throw new IpcError('refused', 'Sign in to mark files viewed');
    }
    if (viewed && info.latest !== at) return { kind: 'moved', latest: info.latest ?? null };
    const poller = this.#poller ?? (await this.#options.github.poller(login));
    const details = poller.pullRequest(pull)?.details;
    if (!details) {
      throw new IpcError(
        'unavailable',
        'GitHub hasn’t sent this pull request’s details yet. Try again in a moment.',
      );
    }
    const id = details.id;
    let marked: Marked;
    try {
      marked = await poller.writeChanging(
        [pull],
        async (client): Promise<Marked> => {
          if (!viewed) {
            await unmarkFileAsViewed(client, id, path);
            return { kind: 'done' };
          }
          const now = this.#info ?? info;
          const latest = saysNewest(now)
            ? now.latest
            : (await client.get(pull.restPath(), readPullSummary)).head.sha;
          if (latest !== at) return { kind: 'moved', latest: latest ?? null };
          await markFileAsViewed(client, id, path);
          return { kind: 'done' };
        },
        {
          // The files' marks come with the details.
          changes: ['details'],
          whilePaused: (until): Marked => ({
            kind: 'paused',
            until: Math.max(0, Math.round(until)),
          }),
        },
      );
    } catch (error) {
      // Why, in the words the window shows under its title for the failure, with what GitHub or
      // the system said behind Details.
      const said = saidBy(error);
      const who = {
        login,
        owner: pull.repo.owner,
        keychain: process.platform === 'darwin' ? 'the Keychain' : 'the keyring',
      };
      const reason =
        error instanceof GithubError
          ? writeFailed({ path, mark: viewed, id: 0 }, who, error)
          : undefined;
      this.#options.log(`Couldn’t ${viewed ? `mark ${path} viewed` : `unmark ${path}`}: ${said}`);
      return { kind: 'failed', reason: reason ?? null, details: said };
    }
    if (marked.kind !== 'done') return marked;
    try {
      if (viewed) this.#options.marks.noteViewed(login, pull, path, at, this.#now());
      else this.#options.marks.forgetViewed(login, pull, path);
    } catch (error) {
      this.#options.log(`noting where a file was marked viewed: ${describe(error)}`);
    }
    if (!this.#closed && this.#login === login && this.#pull?.key === pull.key) {
      this.#records = undefined;
      this.#refreshSince();
    }
    return marked;
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    clearTimeout(this.#holdTimer);
    clearTimeout(this.#settleTimer);
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
  }

  #now(): number {
    return (this.#options.now ?? Date.now)();
  }

  /**
   * Switched to another account, `login`, with the revisions read: what's compared stays on screen,
   * and only what was the old account's own goes: "last seen here", its last review, what they
   * offered, and where files are shown from. The new one's are read, and nothing is put on screen
   * for them.
   */
  #switchTo(pull: PullRef, login: string): void {
    this.left();
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    this.#poller = undefined;
    this.#candidate = undefined;
    this.#history = this.#history && { ...this.#history, viewerLastReview: undefined };
    this.#defaulted = true;
    this.#offered = undefined;
    this.#records = undefined;
    this.#sinceFor = undefined;
    this.#sinceFiles.clear();
    this.#sinceComparing.clear();
    this.#since = undefined;
    this.#sinceSaid = undefined;
    this.#login = login;
    this.#lastSeen = this.#leftOff(pull, login);
    this.#options.changed();
    void this.#watch(pull, login);
  }

  /** "Last seen here" for `login` on `pull`, if it's known. */
  #leftOff(pull: PullRef, login: string): string | undefined {
    try {
      return this.#options.marks.lastSeen(login, pull);
    } catch (error) {
      this.#options.log(`reading where the reader left off: ${describe(error)}`);
      return undefined;
    }
  }

  /** Forgets everything, for another pull request or account. */
  #reset(): void {
    const hadComparison = this.#ready !== undefined || this.#holding;
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    this.#poller = undefined;
    this.#history = undefined;
    this.#candidate = undefined;
    this.#status = 'loading';
    this.#revisions = undefined;
    this.#build++;
    this.#building = false;
    this.#builtTo = undefined;
    this.#withCommits = false;
    this.#waitedForCommits = false;
    clearTimeout(this.#settleTimer);
    this.#settleTimer = undefined;
    this.#lost.clear();
    this.#present.clear();
    this.#fetched = undefined;
    this.#fetching = undefined;
    this.#tips.clear();
    this.#bases.clear();
    this.#assumed.clear();
    this.#tipsVersion += 1;
    this.#lastSeen = undefined;
    this.#drawn.clear();
    this.#shownBefore = undefined;
    this.#openedAt = undefined;
    this.#started = false;
    this.#chosen = undefined;
    this.#picked = false;
    this.#defaulted = false;
    this.#holding = false;
    this.#offered = undefined;
    clearTimeout(this.#holdTimer);
    this.#ready = undefined;
    this.#preparing = undefined;
    this.#problem = undefined;
    this.#repo = undefined;
    this.#records = undefined;
    this.#sinceFor = undefined;
    this.#sinceFiles.clear();
    this.#sinceComparing.clear();
    const hadSince = this.#since !== undefined;
    this.#since = undefined;
    this.#sinceSaid = undefined;
    if (hadComparison || hadSince) this.#options.changed();
  }

  /**
   * The tab is shown for the first time as `login`: "last seen here" is read, and if it's on an
   * older head than the one on screen, the diff waits for the comparison from there rather than
   * showing the whole pull request and then moving; and so it does for the revisions the tab
   * compared as Lo quit. The push history is read.
   */
  #start(pull: PullRef, login: string, shown: string): void {
    this.#started = true;
    this.#openedAt = this.#info?.saved === true ? shown : undefined;
    this.#lastSeen = this.#leftOff(pull, login);
    const kept = this.#keptComparison();
    this.#was = kept && { from: kept.from, to: kept.to };
    this.#kept = this.#was;
    this.#keptAs = kept && JSON.stringify(kept);
    this.#staysKept = false;
    this.#failedBefore = kept?.failed === true;
    this.#failedNow = false;
    if (this.#hold(shown)) this.#options.changed();
    void this.#watch(pull, login);
  }

  /** The comparison kept of the tab, if it reads. */
  #keptComparison(): z.output<typeof keptComparison> | undefined {
    try {
      const kept = this.#options.kept.get();
      return kept === undefined ? undefined : keptComparison.safeParse(JSON.parse(kept)).data;
    } catch (error) {
      this.#options.log(`reading what the tab compared: ${describe(error)}`);
      return undefined;
    }
  }

  /**
   * Keeps what's compared for the next time Lo starts, once it's decided and nothing waits for it. One
   * that's only offered, or that couldn't be compared this once, stays kept until the reader picks
   * another; one that couldn't be at two starts in a row is forgotten. A failure counts once GitHub
   * has answered: before, it may be for want of a connection.
   */
  #keep(): void {
    if (!this.#defaulted || this.#holding) return;
    const counts = this.#failedNow && this.#info?.saved !== true;
    if (counts && this.#failedBefore) this.#staysKept = false;
    const now = this.#chosen ?? (this.#staysKept ? (this.#offered ?? this.#kept) : undefined);
    let failed = counts || this.#failedBefore;
    if (!same(now, this.#kept)) {
      this.#failedBefore = false;
      this.#failedNow = false;
      failed = false;
    }
    this.#kept = now;
    const as = now && JSON.stringify(failed ? { ...now, failed: true } : now);
    if (as === this.#keptAs) return;
    this.#keptAs = as;
    try {
      this.#options.kept.set(as);
    } catch (error) {
      this.#options.log(`keeping what the tab compares: ${describe(error)}`);
    }
  }

  /**
   * What the tab compared as Lo quit, to open on again at `shown`: nothing when the reader hasn't
   * seen `shown`, which they then see from what they saw last.
   */
  #wasComparing(shown: string | undefined): Compared | undefined {
    const seen = this.#was?.to === shown || this.#lastSeen === shown;
    return seen ? this.#was : undefined;
  }

  /**
   * Holds the diff for the comparison it's to open on, up to {@link HOLD_LIMIT}: the one "last seen
   * here" asks for, if it's on an older head than `shown`, or the one the tab had as Lo quit. Returns
   * whether it does.
   */
  #hold(shown: string): boolean {
    const lastSeen = this.#lastSeen;
    const seen = lastSeen === undefined || lastSeen === shown;
    if ((seen && !this.#wasComparing(shown)) || this.#info?.local.kind === 'noGit') return false;
    this.#holding = true;
    clearTimeout(this.#holdTimer);
    this.#holdTimer = setTimeout(() => this.#holdExpired(), this.#options.holdLimit ?? HOLD_LIMIT);
    return true;
  }

  /**
   * GitHub's newest head, `shown`, took the place of the one Lo had saved, which the tab opened at:
   * what it opens on is decided again, up to that head, as if it had opened there.
   */
  #openAgain(shown: string): void {
    this.#openedAt = undefined;
    this.#defaulted = false;
    this.#offered = undefined;
    this.#staysKept = false;
    this.#chosen = undefined;
    this.#preparing = undefined;
    const compared = this.#ready !== undefined;
    this.#ready = undefined;
    this.#replay = undefined;
    if (this.#hold(shown) || compared) this.#options.changed();
    void this.#rebuild();
  }

  /**
   * The comparison "last seen here" asks for isn't ready in time: the whole pull request is drawn,
   * and the comparison, once the markers say which, is offered rather than put in its place.
   */
  #holdExpired(): void {
    if (!this.#holding) return;
    const chosen = this.#chosen;
    if (chosen && !this.#picked && !this.#ready) {
      this.#offer(chosen);
      this.#chosen = undefined;
      this.#preparing = undefined;
    }
    this.#release();
    this.#publish();
  }

  /** Offers `chosen`, which came too late to be drawn first. */
  #offer(chosen: Compared): void {
    this.#offered = chosen;
    this.#staysKept = same(chosen, this.#kept);
  }

  /** Stops holding the diff back: what's on screen shows. */
  #release(): void {
    clearTimeout(this.#holdTimer);
    if (!this.#holding) return;
    this.#holding = false;
    this.#refreshSince();
    this.#options.changed();
  }

  async #watch(pull: PullRef, login: string): Promise<void> {
    let poller: HistoryPoller;
    try {
      poller = await this.#options.github.poller(login);
    } catch (error) {
      if (this.#login !== login || this.#closed) return;
      this.#fail(error);
      return;
    }
    if (this.#login !== login || this.#pull?.key !== pull.key || this.#closed) return;
    this.#poller = poller;
    const stop = poller.onEvent((event) => this.#heardPoll(poller, pull, event));
    this.#unsubscribe = stop;
    try {
      const cached = await poller.pushHistory(pull);
      if (this.#poller !== poller || this.#closed) return;
      if (cached) this.#takeHistory(cached.value);
    } catch (error) {
      if (this.#poller !== poller || this.#closed) return;
      this.#fail(error);
    }
  }

  #heardPoll(poller: HistoryPoller, pull: PullRef, event: PollEvent): void {
    if (this.#poller !== poller || this.#closed) return;
    switch (event.kind) {
      case 'read':
      case 'confirmed': {
        if (event.name !== PUSH_HISTORY.name || !event.pull.equals(pull)) return;
        const cached = poller.cachedRead(pull, PUSH_HISTORY);
        if (cached) this.#takeHistory(cached.value);
        return;
      }
      case 'readFailed':
        if (event.name !== PUSH_HISTORY.name || !event.pull.equals(pull)) return;
        if (!this.#history) this.#fail(new GithubError(event.error));
        return;
      case 'details':
        if (!event.pull.equals(pull)) return;
        this.#followMarks(event.details);
        this.#refreshSince();
        return;
      case 'summary':
      case 'check':
      case 'openPullRequests':
      case 'trunkRules':
      case 'failed':
      case 'recovered':
        return;
      default:
        event satisfies never;
    }
  }

  /**
   * Reading the revisions failed, with nothing read before: the whole pull request shows. Those read
   * as the account the tab acted as before stay.
   */
  #fail(error: unknown): void {
    if (this.#history) {
      this.#options.log(
        `Can’t read the revisions as ${this.#login ?? 'nobody'}: ${describe(error)}`,
      );
      return;
    }
    this.#status = 'failed';
    // Why, by GitHub's cause, with what GitHub or the system said behind Details.
    const cause = githubCause(
      causeOf(error, { login: this.#login, owner: this.#pull?.repo.owner }),
    );
    this.#problem = { kind: 'read', cause, details: detailsOf(saidBy(error)) };
    this.#options.log(`Can’t read the revisions as ${this.#login ?? 'nobody'}: ${describe(error)}`);
    this.#release();
    this.#publish();
  }

  /** Where the account marked each file viewed, by path, read from the database the first time. */
  #viewedAt(): Map<string, string> {
    if (this.#records) return this.#records;
    const login = this.#login;
    const pull = this.#pull;
    let rows: ViewedRecord[] = [];
    if (login !== undefined && pull !== undefined) {
      try {
        rows = this.#options.marks.viewed(login, pull);
      } catch (error) {
        this.#options.log(`reading where files were marked viewed: ${describe(error)}`);
      }
    }
    this.#records = new Map(rows.map(({ path, head }) => [path, head]));
    return this.#records;
  }

  /**
   * Follows GitHub's marks, as a poll just read them at their head: a file marked viewed elsewhere
   * is noted at that head, as is one that stayed viewed through a push, and a file GitHub says
   * isn't viewed is forgotten. One changed since it was viewed keeps its note: that's where it
   * shows from.
   */
  #followMarks(details: PullRequest): void {
    const login = this.#login;
    const pull = this.#pull;
    if (login === undefined || pull === undefined) return;
    const records = this.#viewedAt();
    const head = details.headRefOid;
    const marked: ViewedRecord[] = [];
    const cleared: string[] = [];
    for (const node of details.files?.nodes ?? []) {
      if (!node || pathBytes({ text: node.path }) > PATH_LIMIT) continue;
      const recorded = records.get(node.path);
      switch (node.viewerViewedState) {
        case 'VIEWED':
          if (recorded !== head) marked.push({ path: node.path, head });
          break;
        case 'UNVIEWED':
          if (recorded !== undefined) cleared.push(node.path);
          break;
        case 'DISMISSED':
          break;
        default:
          // A mark GitHub adds later says nothing of where the file was viewed.
          node.viewerViewedState satisfies never;
      }
    }
    try {
      this.#options.marks.followViewed(login, pull, marked, cleared, this.#now());
    } catch (error) {
      this.#options.log(`following GitHub's viewed marks: ${describe(error)}`);
      return;
    }
    for (const { path, head: at } of marked) records.set(path, at);
    for (const path of cleared) records.delete(path);
  }

  /**
   * What files are shown from where they left off in: the comparison of revisions on screen, or
   * the whole pull request at the head on screen. Nothing while the diff waits.
   */
  #sinceTarget(): Compared | undefined {
    if (this.#ready) return this.#ready.chosen;
    if (this.#holding) return undefined;
    const shown = this.#info?.shown;
    return shown === undefined ? undefined : { from: null, to: shown };
  }

  /**
   * Works out again which files show from where they left off. A file GitHub says changed since
   * it was viewed shows from the revision it was viewed in here, or for one viewed elsewhere, the
   * reader's last review (`viewedFileComparison`), when that's on a revision after where what's on
   * screen starts: it only ever narrows. Only while GitHub's newest head is the newer side on
   * screen, which GitHub's marks are of, and once the local copy has both sides' bases. A file
   * shown from somewhere keeps showing from there for as long as the same comparison is on screen.
   */
  #refreshSince(): void {
    if (this.#closed) return;
    const target = this.#sinceTarget();
    const key = target === undefined ? undefined : targetKey(target);
    if (key !== this.#sinceFor) {
      this.#sinceFor = key;
      this.#sinceFiles.clear();
      this.#sinceComparing.clear();
    }
    const revisions = this.#revisions;
    const history = this.#history;
    const pull = this.#pull;
    const details = pull === undefined ? undefined : this.#poller?.pullRequest(pull)?.details;
    if (
      target !== undefined &&
      revisions !== undefined &&
      history !== undefined &&
      details?.headRefOid === target.to &&
      this.#info?.latest === target.to &&
      this.#bases.has(target.to)
    ) {
      // Only revisions up to the newer side on screen: GitHub's marks are of that head.
      const upTo = new Revisions(
        revisions.list().slice(0, (revisions.position(target.to) ?? -1) + 1),
      );
      const start = target.from === null ? -1 : (revisions.position(target.from) ?? -1);
      const review = lastReview(history);
      const records = this.#viewedAt();
      for (const node of details.files?.nodes ?? []) {
        if (
          !node ||
          node.viewerViewedState !== 'DISMISSED' ||
          this.#sinceFiles.has(node.path) ||
          pathBytes({ text: node.path }) > PATH_LIMIT
        ) {
          continue;
        }
        const shows = viewedFileComparison(upTo, 'DISMISSED', records.get(node.path), review);
        if (shows?.kind !== 'sinceViewed' && shows?.kind !== 'sinceLastReview') continue;
        const from = upTo.position(shows.from);
        if (from === undefined || from <= start || !this.#bases.has(shows.from)) continue;
        this.#sinceFiles.set(node.path, {
          from: shows.from,
          why: shows.kind === 'sinceViewed' ? 'viewed' : 'review',
        });
      }
    }
    const since = this.#sinceOf(target);
    if (sameSince(since, this.#since)) return;
    this.#since = since;
    this.#options.changed();
  }

  /** The files shown from where they left off, grouped by where from, for `target`. */
  #sinceOf(target: Compared | undefined): Since | undefined {
    const repo = this.#repo;
    const newer = target === undefined ? undefined : this.#bases.get(target.to);
    if (target === undefined || repo === undefined || newer === undefined) return undefined;
    const groups = new Map<string, { from: string; why: SinceGroup['why']; paths: string[] }>();
    for (const [path, { from, why }] of this.#sinceFiles) {
      const group = groups.get(`${why}:${from}`);
      if (group) group.paths.push(path);
      else groups.set(`${why}:${from}`, { from, why, paths: [path] });
    }
    const made: SinceGroup[] = [];
    for (const { from, why, paths } of groups.values()) {
      const older = this.#bases.get(from);
      if (older === undefined) continue;
      let comparing = this.#sinceComparing.get(from);
      if (!comparing) {
        comparing = comparingOf(
          repo,
          { head: parseOid(from), base: older.base },
          { head: parseOid(target.to), base: newer.base },
        );
        this.#sinceComparing.set(from, comparing);
      }
      made.push({ comparing, label: this.#label(from), why, paths: paths.toSorted() });
    }
    if (made.length === 0) return undefined;
    const said = JSON.stringify(
      made.map(({ comparing, why, paths }) => [comparing.key, why, paths]),
    );
    if (this.#since && this.#sinceSaid === said) return this.#since;
    this.#sinceSaid = said;
    this.#sinceVersion += 1;
    return { key: `${targetKey(target)}#${this.#sinceVersion}`, groups: made };
  }

  /**
   * Takes a push history, once its head is GitHub's newest as the tab knows it: one from before a
   * push, or from after one the tab hasn't heard of, waits for the tab to catch up.
   */
  #takeHistory(history: PushHistory): void {
    this.#candidate = history;
    const latest = this.#info?.latest;
    if (latest === undefined || history.head !== latest) return;
    if (this.#history === history) return;
    if (this.#history?.head !== history.head) {
      // It says where the base branch was as each was pushed.
      this.#fetched = undefined;
      this.#tipsVersion += 1;
      this.#forgetAssumed(() => true);
    }
    this.#history = history;
    const pull = this.#pull;
    if (pull) {
      try {
        this.#options.marks.noteClosed(
          pull,
          history.closedAt === undefined ? undefined : Date.parse(history.closedAt),
        );
      } catch (error) {
        this.#options.log(`noting whether the pull request is closed: ${describe(error)}`);
      }
    }
    void this.#rebuild();
  }

  /**
   * Builds the revisions from the push history, the heads Lo's pollers saw and the head on screen,
   * with the pull request's commits once the local copy has them.
   */
  async #rebuild(): Promise<void> {
    const history = this.#history;
    const pull = this.#pull;
    const info = this.#info;
    if (!history || !pull || !info) return;
    const build = ++this.#build;
    this.#building = true;
    this.#builtTo = this.#newest();
    let seen: ReturnType<Marks['seen']> = [];
    try {
      seen = this.#options.marks.seen(pull);
    } catch (error) {
      this.#options.log(`reading the heads Lo saw: ${describe(error)}`);
    }
    const records: PushRecord[] = pushRecords(history, seen);
    // The head on screen is a revision, though no source has said so yet.
    const shown = info.shown;
    if (shown !== undefined && !seen.some((each) => each.head === shown)) {
      records.push({ kind: 'polled', head: shown, at: this.#now() });
    }
    const local = info.local;
    let commits: Oid[] = [];
    const withCommits = local.kind === 'ready';
    if (withCommits) {
      try {
        const repo = await this.#options.clone();
        const head = parseOid(history.head);
        const tip = parseOid(local.base);
        if (repo && (await repo.hasCommit(head)) && (await repo.hasCommit(tip))) {
          commits = await repo.pullCommits(tip, head);
        }
      } catch (error) {
        this.#options.log(`listing the pull request's commits: ${describe(error)}`);
      }
    }
    if (build !== this.#build || this.#closed) return;
    const newest = this.#newest() ?? history.head;
    const revisions = this.#available(
      buildRevisions(records, commits, newest, Date.parse(history.openedAt)),
      history,
    );
    this.#building = false;
    this.#revisions = revisions;
    this.#builtTo = newest;
    this.#withCommits = withCommits;
    if (withCommits) {
      clearTimeout(this.#settleTimer);
      this.#settleTimer = undefined;
    } else if (this.#settleTimer === undefined && !this.#waitedForCommits) {
      // The local copy's commits may be late: past the limit, the revisions stand without them.
      this.#settleTimer = setTimeout(() => {
        this.#settleTimer = undefined;
        this.#waitedForCommits = true;
        this.#publish();
      }, this.#options.settleLimit ?? SETTLE_LIMIT);
    }
    this.#status = 'ready';
    if (this.#problem?.kind === 'read') this.#problem = undefined;
    // What was fetched was for other revisions.
    if (this.#fetched !== this.#headsKey(revisions)) this.#fetched = undefined;
    if (!this.#defaulted) this.#decideDefault(revisions, history);
    this.#advance();
    this.#refreshSince();
    this.#publish();
  }

  /**
   * `revisions`, each flagged no longer available when GitHub no longer has its head and the local
   * copy lacks it: one a fetch found GitHub lacked, or one GitHub's timeline names as lost, until a
   * fetch finds the local copy has it.
   */
  #available(revisions: Revisions, history: PushHistory): Revisions {
    const lost = new Set([
      ...this.#lost,
      ...unavailableHeads(history).filter((head) => !this.#present.has(head)),
    ]);
    return new Revisions(
      revisions.list().map((revision) => ({ ...revision, available: !lost.has(revision.head) })),
    );
  }

  /**
   * What the tab opens on, decided once: what it compared as Lo quit; else the more recent marker's
   * revision against the head on screen, or the whole pull request, as when that marker is on the
   * head.
   */
  #decideDefault(revisions: Revisions, history: PushHistory): void {
    this.#defaulted = true;
    const shown = this.#info?.shown;
    const at = shown === undefined ? undefined : revisions.position(shown);
    // Only revisions up to the head on screen: a newer push waits for the reader to load it.
    const upTo = at === undefined ? revisions : new Revisions(revisions.list().slice(0, at + 1));
    const was = this.#wasComparing(shown);
    const has = (head: string | null) => head === null || upTo.get(head)?.available === true;
    const kept = was && has(was.from) && has(was.to) ? was : undefined;
    const chosen = defaultComparison(upTo, lastReview(history), this.#lastSeen);
    const between =
      kept ?? (chosen.kind === 'full' ? undefined : { from: chosen.from, to: chosen.to });
    if (!between || this.#picked) {
      this.#release();
      return;
    }
    // Put on screen only while nothing has been drawn: a comparison the tab didn't hold the diff
    // for, as one due from the reader's last review, which only the push history says, is offered.
    if (this.#holding && this.#info?.local.kind !== 'noGit') {
      this.#chosen = between;
    } else {
      this.#offer(between);
      this.#release();
    }
  }

  /** The head on screen moved, to a newer push the reader loaded: a comparison up to it follows. */
  #shownMoved(before: string, after: string): void {
    const offered = this.#offered;
    // One that couldn't be compared was up to the head before.
    if (!offered) this.#staysKept = false;
    if (offered?.to === before) {
      this.#offered = offered.from === after ? undefined : { from: offered.from, to: after };
    }
    const chosen = this.#chosen;
    if (!chosen || chosen.to !== before) return;
    this.#chosen =
      chosen.from === null || chosen.from === after ? undefined : { from: chosen.from, to: after };
  }

  /** Makes what's to be compared ready, if it isn't, once the local copy is. */
  #advance(): void {
    if (this.#closed) return;
    const info = this.#info;
    const chosen = this.#chosen;
    const revisions = this.#revisions;
    if (!info || !revisions) return;
    const local = info.local;
    // Every revision's head fetched, whatever's compared.
    if (local.kind === 'ready') void this.#fetchRevisions();
    if (!chosen) {
      if (this.#ready) {
        this.#ready = undefined;
        this.#replay = undefined;
        this.#refreshSince();
        this.#options.changed();
      }
      // Until it's decided what the tab opens on, the diff waits for it.
      if (this.#defaulted) this.#release();
      return;
    }
    if (same(this.#ready?.chosen, chosen) || same(this.#preparing, chosen)) return;
    // A newer push the reader loaded is a revision once its push history is read.
    const known = (head: string | null) => head === null || revisions.get(head) !== undefined;
    if (!known(chosen.from) || !known(chosen.to)) return;
    if (local.kind === 'noGit') {
      this.#release();
      return;
    }
    if (local.kind !== 'ready') return;
    this.#preparing = chosen;
    void this.#prepare(chosen);
  }

  /** The revisions' heads, sorted, to tell when they change. */
  #headsKey(revisions: Revisions): string {
    return revisions
      .list()
      .map((revision) => revision.head)
      .toSorted()
      .join(',');
  }

  /**
   * Fetches every revision's head into the local copy, and the tips of the base branch they were
   * pushed on, and works out where each branched. A head GitHub no longer has is no longer
   * available. Once for each set of revisions.
   */
  #fetchRevisions(): Promise<void> {
    const revisions = this.#revisions;
    const history = this.#history;
    const pull = this.#pull;
    if (!revisions || !history || !pull) return Promise.resolve();
    const key = this.#headsKey(revisions);
    if (this.#fetched === key && this.#fetching) return this.#fetching;
    const opening = this.#options.clone();
    // Once the clone is open: a fetch can't start before.
    if (!opening) return Promise.resolve();
    this.#fetched = key;
    const heads = revisions.list().map((revision) => parseOid(revision.head));
    const fetching = this.#fetchNow(opening, heads, pull.number).catch((error: unknown) => {
      this.#options.log(`fetching the revisions: ${describe(error)}`);
      // Tried again the next time something asks.
      if (this.#fetched === key) this.#fetched = undefined;
    });
    this.#fetching = fetching;
    return fetching;
  }

  /**
   * Fetches `heads` into the clone, notes which GitHub no longer has, then works out each available
   * revision's base. What it finds is kept by head, so revisions built again meanwhile take it too.
   */
  async #fetchNow(opening: Promise<Repo>, heads: readonly Oid[], number: number): Promise<void> {
    const repo = await opening;
    if (this.#closed) return;
    this.#repo = repo;
    // What each is about, at once for those the local copy has already.
    await this.#readSubjects(repo, heads);
    let lost: Oid[] = [];
    if (repo.offline) {
      lost = await repo.unavailableRevisions(number);
    } else {
      try {
        lost = await repo.fetchCommits(number, heads);
      } catch (error) {
        // A failure that isn't GitHub lacking a head leaves every revision as it was.
        this.#options.log(`fetching the revisions' heads: ${describe(error)}`);
      }
    }
    for (const head of heads) {
      if (await repo.hasCommit(head)) {
        this.#present.add(head);
        this.#lost.delete(head);
      } else if (lost.includes(head)) {
        this.#lost.add(head);
      }
    }
    await this.#readSubjects(repo, heads);
    if (this.#closed) return;
    const history = this.#history;
    const current = this.#revisions;
    if (!history || !current) return;
    const revisions = this.#available(current, history);
    this.#revisions = revisions;
    // Where each revision's base branch was when it was pushed.
    const info = this.#info;
    const tip = info?.local.kind === 'ready' ? info.local.base : undefined;
    const bases = baseHistory(history, tip);
    const tips = new Map<string, BaseTip>();
    for (const revision of revisions) {
      if (!revision.available || this.#sinceRead(revision.head)) continue;
      const found = baseTipAt(bases, revision.pushedAt, revision.head, () => false);
      if (found) tips.set(revision.head, found);
    }
    // The one on screen's too, if it was pushed since the history was read.
    const local = info?.local;
    const shown = local?.kind === 'ready' && this.#sinceRead(local.head) ? local.head : undefined;
    const wanted = [...new Set([...tips.values()].map((each) => parseOid(each.commit)))];
    if (!repo.offline && wanted.length > 0) {
      try {
        await repo.fetchRevisionBases(number, wanted);
      } catch (error) {
        this.#options.log(`fetching the revisions' bases: ${describe(error)}`);
      }
    }
    for (const [head, found] of tips) this.#tips.set(head, found);
    for (const head of [...tips.keys(), ...(shown === undefined ? [] : [shown])]) {
      await this.#baseOf(repo, head).catch((error: unknown) => {
        this.#options.log(`finding where ${this.#label(head)} branched off: ${describe(error)}`);
      });
    }
    if (this.#closed) return;
    this.#publish();
    // A comparison that waited for the revisions' heads may go now.
    this.#advance();
    // And files can show from where they left off, now their revisions' bases are known.
    this.#refreshSince();
  }

  /** Reads the first line of each of `heads`' commits that isn't known yet, where `repo` has it. */
  async #readSubjects(repo: Repo, heads: readonly Oid[]): Promise<void> {
    try {
      const read = await repo.subjects(heads.filter((head) => !this.#subjects.has(head)));
      for (const [head, subject] of read) this.#subjects.set(head, subject);
      if (read.size > 0) this.#publish();
    } catch (error) {
      this.#options.log(`reading what the revisions' commits say: ${describe(error)}`);
    }
  }

  /** Where `head`'s revision branched off its base branch, worked out once. */
  async #baseOf(repo: Repo, head: string): Promise<BaseOf> {
    const known = this.#bases.get(head);
    if (known) return known;
    const version = this.#tipsVersion;
    const label = this.#label(head);
    const oid = parseOid(head);
    if (!(await repo.hasCommit(oid))) {
      throw new Uncompared({ kind: 'notFetched' }, `the local copy doesn’t have ${label}`);
    }
    const tip = this.#tips.get(head) ?? (await this.#assumeTip(repo, head));
    if (!tip) {
      throw new Uncompared(
        { kind: 'noBase', head },
        `Where ${label}’s base branch was isn’t known`,
      );
    }
    const tipOid = parseOid(tip.commit);
    if (!(await repo.hasCommit(tipOid))) {
      throw new Uncompared(
        { kind: 'notFetched' },
        `the local copy doesn’t have the base ${label} was pushed on`,
      );
    }
    // A tip that holds the revision is no base for it.
    const holds = await repo.isAncestor(oid, tipOid);
    const base = await repo.mergeBase(oid, tipOid);
    if (base === undefined) {
      throw new Uncompared(
        { kind: 'unrelated', head },
        `${label} shares no history with its base branch`,
      );
    }
    const found = { base, uncertain: holds || tip.source === 'uncertain' };
    // Not kept once more is known of the tips than it was worked out from.
    if (version === this.#tipsVersion) this.#bases.set(head, found);
    return found;
  }

  /** Whether `head`'s revision was pushed since the push history was read, which says nothing of it. */
  #sinceRead(head: string): boolean {
    const at = this.#revisions?.position(head);
    const read = this.#history && this.#revisions?.position(this.#history.head);
    return at !== undefined && read !== undefined && at > read;
  }

  /**
   * The base branch's tip for `head`'s revision, pushed since the push history was read: the commit
   * GitHub has the newest on. For one before it, or where the clone can't get that, where the branch
   * is now, as the local copy last fetched it, which meets the head where the tip then did unless
   * the branch was force-pushed since.
   */
  async #assumeTip(repo: Repo, head: string): Promise<BaseTip | undefined> {
    const history = this.#history;
    const pull = this.#pull;
    if (!history || !pull || !this.#sinceRead(head)) return undefined;
    const { local, latest, base } = this.#info ?? {};
    const commit =
      local?.kind === 'ready' && local.head === head
        ? local.base
        : head === latest && base !== undefined && (await this.#get(repo, parseOid(base)))
          ? base
          : await repo.branchBase(pull.number, history.baseBranch);
    if (commit === undefined) return undefined;
    this.#assumed.set(head, commit);
    return { commit, source: 'now' };
  }

  /** Whether `repo` has commit `oid`, fetched by its ID if it lacked it. */
  async #get(repo: Repo, oid: Oid): Promise<boolean> {
    if (await repo.hasCommit(oid)) return true;
    if (repo.offline) return false;
    await repo.fetchCommit(oid).catch(() => undefined);
    return repo.hasCommit(oid);
  }

  /**
   * Forgets the bases worked out from the assumed tips that are `wrong`, or may be, now more is
   * known. A comparison on screen that has one is made again from what's known now.
   */
  #forgetAssumed(wrong: (head: string, tip: string) => boolean): void {
    const forgotten = [...this.#assumed].filter(([head, tip]) => wrong(head, tip));
    if (forgotten.length === 0) return;
    this.#tipsVersion += 1;
    // Theirs are worked out again with the revisions'.
    this.#fetched = undefined;
    for (const [head] of forgotten) {
      this.#assumed.delete(head);
      this.#bases.delete(head);
    }
    const chosen = this.#ready?.chosen;
    if (!chosen || this.#preparing || !forgotten.some(([head]) => head === chosen.to)) return;
    this.#preparing = chosen;
    // Once the history that's being taken is the one known.
    queueMicrotask(() => void this.#prepare(chosen));
  }

  /** Makes `chosen` ready to show: both sides fetched, their bases found. */
  async #prepare(chosen: Compared): Promise<void> {
    const current = () => !this.#closed && same(this.#preparing, chosen);
    // Whether more is known of the tips now than its bases are worked out from: it's made again.
    const version = this.#tipsVersion;
    const outdated = () => version !== this.#tipsVersion;
    try {
      const opening = this.#options.clone();
      if (!opening) throw new Uncompared({ kind: 'local' }, 'the local copy isn’t open');
      const repo = await opening;
      await this.#fetchRevisions();
      if (!current()) return;
      const unavailable = [chosen.from, chosen.to].find(
        (head) => head !== null && !this.#revisions?.get(head)?.available,
      );
      if (unavailable) {
        throw new Uncompared(
          { kind: 'gone', head: unavailable },
          `${this.#label(unavailable)} is no longer available`,
        );
      }
      const newer = await this.#baseOf(repo, chosen.to);
      const older: BaseOf | undefined =
        chosen.from === null ? undefined : await this.#baseOf(repo, chosen.from);
      if (!current()) return;
      if (outdated()) {
        await this.#prepare(chosen);
        return;
      }
      const sides = {
        old: {
          head: older ? parseOid(chosen.from ?? '') : newer.base,
          base: older?.base ?? newer.base,
        },
        new: { head: parseOid(chosen.to), base: newer.base },
      };
      const comparing = comparingOf(repo, sides.old, sides.new);
      this.#preparing = undefined;
      // Made again, it came to the same.
      if (this.#ready?.comparing.key === comparing.key) return;
      this.#ready = { chosen, comparing };
      this.#replay = undefined;
      this.#conflicted = 0;
      this.#uncertain = newer.uncertain || (older?.uncertain ?? false);
      this.#problem = undefined;
      this.#release();
      // What files show from where they left off in this comparison, with it.
      this.#refreshSince();
      this.#options.changed();
      this.#publish();
      await this.#describe(chosen, comparing);
    } catch (error) {
      if (!current()) return;
      if (outdated()) {
        await this.#prepare(chosen);
        return;
      }
      this.#preparing = undefined;
      this.#couldnt(chosen, error);
    }
  }

  /** Says how a comparison went, once it's made: across a rebase or not, and what conflicted. */
  async #describe(chosen: Compared, comparing: Comparing): Promise<void> {
    try {
      const compared = await comparing.compared();
      if (this.#ready?.comparing !== comparing) return;
      if ('refused' in compared) {
        this.#couldnt(
          chosen,
          new Uncompared(
            { kind: 'tooLarge', limit: compared.limit },
            `it would read more than ${compared.limit} bytes of files`,
          ),
        );
        return;
      }
      if (same(chosen, this.#kept)) {
        this.#failedBefore = false;
        this.#failedNow = false;
      }
      this.#replay = compared.replay.kind;
      this.#conflicted = compared.files.filter((file) => file.resolution !== undefined).length;
      this.#publish();
    } catch (error) {
      if (this.#ready?.comparing !== comparing) return;
      this.#couldnt(chosen, error);
    }
  }

  /** `chosen` can't be compared: it says why, and the whole pull request shows. */
  #couldnt(chosen: Compared, error: unknown): void {
    let why: CompareWhy = { kind: 'unknown' };
    if (error instanceof Uncompared) why = error.why;
    else if (error instanceof GitError && error.detail.kind === 'unavailable') {
      why = { kind: 'gone', head: null };
    }
    // Lo's own account of why goes to the log; what Git or the system said, behind Details.
    const said = error instanceof GitError ? error.said() : saidBy(error);
    const details = error instanceof Uncompared ? undefined : detailsOf(said);
    this.#problem = { kind: 'compare', from: chosen.from, to: chosen.to, why, details };
    const from = chosen.from === null ? 'the base' : this.#label(chosen.from);
    this.#options.log(
      `Lo couldn’t compare ${from} with ${this.#label(chosen.to)}: ${describe(error)}.`,
    );
    // What may work the next time stays kept for it.
    const passing = why.kind === 'local' || why.kind === 'notFetched' || why.kind === 'unknown';
    if (passing && same(chosen, this.#kept)) {
      this.#staysKept = true;
      this.#failedNow = why.kind !== 'local';
    }
    if (same(this.#chosen, chosen)) this.#chosen = undefined;
    const hadReady = this.#ready !== undefined;
    this.#ready = undefined;
    this.#replay = undefined;
    this.#release();
    this.#refreshSince();
    if (hadReady) this.#options.changed();
    this.#advance();
    this.#publish();
  }

  /** What the diff says while it waits for the comparison the markers ask for. */
  #waitingWhy(): string {
    const chosen = this.#chosen;
    if (!chosen || !this.#revisions) return 'Reading revisions…';
    const from = chosen.from === null ? 'the base' : this.#label(chosen.from);
    return `Comparing ${from} with ${this.#label(chosen.to)} once the local copy has both…`;
  }

  /** A revision's label, `r3`, or its head cut short when it has none. */
  #label(head: string): string {
    return this.#revisions?.label(head) ?? head.slice(0, 7);
  }

  /** The revisions as the picker lists them. */
  #rows(revisions: Revisions, history: PushHistory | undefined): RevisionRow[] {
    const pushers = new Map<string, string>();
    if (history) {
      for (const entry of activityEntries(history.headActivity)) {
        if (entry.actor) pushers.set(entry.after, entry.actor.login);
      }
    }
    let before: Revision | undefined;
    return revisions.list().map((revision) => {
      const base = this.#bases.get(revision.head)?.base;
      const previous = before === undefined ? undefined : this.#bases.get(before.head)?.base;
      before = revision;
      const { pushedAt } = revision;
      return {
        head: revision.head,
        number: revisions.number(revision.head) ?? null,
        pushedAt:
          pushedAt.kind === 'unknown'
            ? { kind: 'unknown' }
            : { kind: pushedAt.kind, at: Math.max(0, Math.round(pushedAt.at)) },
        forced: revision.forced ?? null,
        pusher: pushers.get(revision.head) ?? null,
        subject: this.#subjects.get(revision.head),
        rebased: base !== undefined && previous !== undefined && base !== previous,
        available: revision.available,
      };
    });
  }

  #publish(): void {
    if (this.#closed) return;
    this.#keep();
    // A push just put on screen is said once it has its number, rather than by its commit and then so.
    const shown = this.#info?.shown;
    if (this.#building && shown !== undefined && this.#revisions?.get(shown) === undefined) return;
    const view = this.view();
    const said = JSON.stringify(view);
    if (said === this.#said) return;
    this.#said = said;
    this.#options.publish(view);
  }
}

/** A comparison of `old` with `now` in `repo`, made once, whoever asks. */
function comparingOf(repo: Repo, old: Side, now: Side): Comparing {
  let made: ReturnType<Comparing['compared']> | undefined;
  return {
    key: `${old.base}:${old.head}..${now.base}:${now.head}`,
    old,
    new: now,
    compared: () => (made ??= repo.compareRevisions(old, now)),
  };
}

/** What a comparison is named by, for the files shown from where they left off in it. */
function targetKey(target: Compared): string {
  return `${target.from ?? 'base'}..${target.to}`;
}

/** Whether two sets of files shown from where they left off are the same. */
function sameSince(a: Since | undefined, b: Since | undefined): boolean {
  return a?.key === b?.key;
}
