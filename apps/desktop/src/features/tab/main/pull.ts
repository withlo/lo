// A pull request's tab in main, or a view of one, which a tab has for each layer of a stack it
// shows: which account it acts as, what GitHub says of the pull request, how that stands, and its
// local copy. The account's poller watches the pull request from the moment the tab knows its
// account, so the strip has its title; the rest starts the first time the tab is shown. What's on
// screen stays on the head the tab opened at until the newer push is loaded. Nothing here calls
// Electron.

import { type PullRequestRefs, parseOid, type Repo } from '@lo/git';
import {
  causeOf,
  decideAccount,
  GithubError,
  isIssue,
  MERGE_FACTS,
  PENDING_REVIEW,
  PULL_REQUEST_SIDEBAR,
  PUSH_HISTORY,
  REVIEW_THREADS,
  refusalCause,
  saidBy,
  sameLogin,
  PullRef,
  RepoRef,
  TIMELINE,
  type AccountDecision,
  type GithubClient,
  type Poller,
  type PollEvent,
  type PullRequest,
  type PullSummary,
  type ReadPriority,
  type RepoAccount,
} from '@lo/github';

import { detailsOf, githubCause } from '../../../ipc/cause.ts';
import { IpcError } from '../../../ipc/contract.ts';
import { troubleOf, type LocalGit } from '../../../main/git.ts';
import type { GithubAccess } from '../../accounts/service.ts';
import { accountOfTabs, accountToOpen, keptAccounts, type PullTabInfo } from '../service.ts';
import type {
  Acting,
  Connection,
  Files,
  FrontView,
  Header,
  Local,
  LocalState,
  Problem,
  PullState,
  PullView,
} from '../contract.ts';
import { LocalCopy, retryWait, type Base } from './local.ts';
import {
  connectionOf,
  filesFromDetails,
  headerFromDetails,
  headerFromOpened,
  isForked,
  isUnreached,
  nextHeader,
  problemOf,
  rateLimitedUntil,
  readPull,
  signedOutOf,
  summaryMergedAt,
  withSummary,
  type Opened,
  type ReadAs,
} from './reads.ts';
import type { Start, Starts } from './starts.ts';

/** The parts of GitHub a pull request's tab uses. */
export type TabGithub = Pick<
  GithubAccess,
  | 'anonymous'
  | 'accounts'
  | 'client'
  | 'poller'
  | 'accountForRepo'
  | 'remembered'
  | 'recent'
  | 'rememberAccountForOwner'
>;

/** What a tab keeps of its pull request, with the tab, so the strip and the next start have it. */
export interface Kept {
  readonly title?: string | undefined;
  readonly state?: PullState | undefined;
  /** Whether that title and state are only as Lo saved them, with GitHub yet to say. */
  readonly saved?: true | undefined;
  /** The account it acts as, or `null` once it should be worked out again. */
  readonly login?: string | null | undefined;
  /** The repository by the name GitHub gives it now: `owner/name`. */
  readonly repository?: string | undefined;
}

/** Where a pull request's tab sends what changed: to the window, on the feature's topics. */
export interface TabPublish {
  pull(view: PullView): void;
  files(files: Files): void;
  local(local: Local): void;
}

export interface PullTabOptions {
  readonly id: string;
  /** The pull request as the tab was opened on it. */
  readonly link: { readonly owner: string; readonly repo: string; readonly number: number };
  /** The account it opens as, or acted as when Lo last ran, if any. */
  readonly login?: string | undefined;
  /** The repository's name as GitHub last gave it, if known. */
  readonly repository?: string | undefined;
  readonly github: TabGithub;
  readonly git: LocalGit;
  readonly publish: TabPublish;
  /** Keeps what changed of the pull request with the tab. */
  readonly keep: (kept: Kept) => void;
  /** The accounts the open tabs of `repo` act as, as `TabService.acting` gives them. */
  readonly acting: (repo: RepoRef) => string[];
  /** Hears that what {@link PullTab.info} says may have changed. */
  readonly changed?: (() => void) | undefined;
  /**
   * Whether other views watch `pull` with `poller`, as a layer of one tab and the pull request
   * another tab opened on can, and whether one of them is on screen: the tab then leaves the poller
   * watching it as it stops, and keeps it the open one while that view is on screen.
   */
  readonly sharing?:
    ((pull: PullRef, poller: Poller) => { watched: boolean; shown: boolean }) | undefined;
  /** Where its diff started as an account last had it on screen, to start there as it opens. */
  readonly starts?: Pick<Starts, 'get' | 'keep'> | undefined;
  readonly log: (line: string) => void;
  /** How long GitHub must be out of reach before the tab says so: {@link OFFLINE_AFTER}. */
  readonly offlineAfter?: number | undefined;
  /**
   * For a view of a run of a stack's layers as one diff, its layers, bottom first, of which the pull
   * request is the top, and where its diff starts: where the bottom layer's own changes start. It
   * has no viewed marks, so its files aren't sent.
   */
  readonly run?: { readonly layers: readonly number[]; readonly start: string } | undefined;
}

/**
 * How long GitHub must be out of reach before a tab says it's offline, in milliseconds: past the
 * poller's first try again, 20 s at most, so one failed poll in a blip says nothing.
 */
export const OFFLINE_AFTER = 25_000;

/**
 * How long GitHub must have answered every check of the pull request with an error before its tab says
 * so, in milliseconds: past several, on screen, so one or two that fail say nothing.
 */
const FAILING_AFTER = 60_000;

/**
 * How long a local copy by a name the repository no longer has stays open once another takes its
 * place, in milliseconds: well past what's being read from it.
 */
const LEAVING = 30_000;

/** What a pull request's tab sends the window when it asks. */
export interface Snapshot {
  pull: PullView;
  files: Files | undefined;
  local: Local;
}

/** What a refresh of a pull request's tab reads first, and whether it reads its stack's list. */
export interface PullRefresh {
  /** The middle views on screen, left to right, whose reads go first. */
  readonly front?: readonly FrontView[] | undefined;
  /** Whether its stack's tree is drawn, from its repository's open pull requests. */
  readonly list?: boolean | undefined;
}

/**
 * The reads each middle view draws, as a refresh reads them first while it's on screen: the
 * timeline its events, what goes beside its description, its pushes and the threads under its
 * reviews; the diff its review threads and the pending review's. The overview reads nothing of the poller's.
 */
const FRONT_READS: Readonly<Record<FrontView, readonly string[]>> = {
  timeline: [TIMELINE.name, PULL_REQUEST_SIDEBAR.name, PUSH_HISTORY.name, REVIEW_THREADS.name],
  diff: [REVIEW_THREADS.name, PENDING_REVIEW.name],
  overview: [],
};

/** A head, and the base branch and its commit GitHub had it on. */
interface Revision {
  readonly head: string;
  readonly base: { readonly branch: string; readonly sha: string };
}

/**
 * What GitHub said of the head on screen, which came from what Lo saved: its diff starts anew for
 * it once, with where its stack has it start, once that's `chosen`.
 */
interface Answer {
  readonly base: Base;
  readonly chosen: boolean;
  /** The commit to compare it with, once that's chosen: nothing for its base branch. */
  readonly from: string | undefined;
  /** When GitHub first said so of that base branch, in milliseconds since the Unix epoch. */
  readonly at: number;
}

export class PullTab {
  readonly id: string;
  readonly pull: PullRef;
  readonly #options: PullTabOptions;
  #acting: Acting | undefined;
  #poller: Poller | undefined;
  readonly #unsubscribe: (() => void)[] = [];
  #header: Header | undefined;
  /** When it merged, as the last REST view of it said: its GraphQL details don't. */
  #mergedAt: number | undefined;
  /**
   * The fork the head is in, `null` when it's in the repository itself, once a read that names it
   * has said: a poll's summary doesn't, so the header's guess from one isn't taken.
   */
  #fork: RepoRef | null | undefined;
  /** Whether the head is in a fork, one GitHub no longer has included, once a read has said. */
  #forked = false;
  /** When GitHub last confirmed what the header shows, for "Checked 5 min ago" while it's stale. */
  #savedAt: number | undefined;
  #problem: Problem | undefined;
  /**
   * Whether GitHub said its number is an issue's, to the account it acts as: every "not found" for
   * the number says so from then on, the poller's too, which asks for a pull request alone.
   */
  #issue = false;
  /** Whether any account is signed in, as the last choice of account found. */
  #signedIn = false;
  /**
   * An account GitHub signed out, as the last choice of account found: a read as nobody that GitHub
   * refuses names it, since signing in to it again may open the pull request.
   */
  #signedOut: string | undefined;
  /** What the last choice of account found: who's remembered for it, and what GitHub refused. */
  #found: RepoAccount | undefined;
  /**
   * Whether GitHub has said its account can see the pull request: until then it's the one Lo's own
   * keeping says ({@link accountToOpen}), so the tab waits on nothing to open.
   */
  #settled = false;
  /**
   * The failure a read that found GitHub out of reach left, with nothing kept to show: the tab stays
   * on its loading view until being out of reach has lasted, as its chip does, so a blip says
   * nothing.
   */
  #outOfReach: Problem | undefined;
  /** How the tab stands with GitHub while it acts as nobody, which no poller says. */
  #anonymousConnection: Connection = { kind: 'live' };
  /** Since when reading as nobody has found GitHub out of reach. */
  #anonymousOfflineSince: number | undefined;
  /** Says the connection again once being offline has lasted. */
  #offlineTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Since when GitHub has answered each check with an error, while it does, and what the tab says of
   * it, once it has for long enough.
   */
  #failing: { readonly since: number; readonly said: Connection | undefined } | undefined;
  /** When a refresh the reader asked for last found GitHub out of reach, which it says at once. */
  #foundOut = -Infinity;
  /**
   * The head and base the poller's cache had, from before Lo started: what the tab shows until
   * GitHub answers, since a push since would make it an old head.
   */
  #saved: Revision | undefined;
  /**
   * The head and base GitHub last gave a poll before the tab was first shown: they stand in too,
   * ahead of the cache's, which are older. A push since would make it an old head as well.
   */
  #polled: Revision | undefined;
  /** The head on screen: GitHub's when the tab opened, until the newer push is loaded. */
  #shown: string | undefined;
  /**
   * The base GitHub gave the head on screen with, or only what Lo saved of one: a newer push's is its
   * own, not this one's.
   */
  #shownBase: Base | undefined;
  /** The commit its diff starts from, for a stack's layer the stacks feature compares with another. */
  #compareFrom: string | undefined;
  /** Where a stack's layer's own changes start, as the stacks feature works it out. */
  #ownStart: string | undefined;
  #answer: Answer | undefined;
  /** The head on screen the diff was drawn at, since what it starts from last changed. */
  #drawnAt: string | undefined;
  /**
   * Whether the head on screen came only from the cache, before GitHub answered: the first head
   * GitHub gives replaces it, without saying there's a newer push.
   */
  #provisional = false;
  /** Whether nothing Lo had stood in for GitHub's answer as the tab came on screen. */
  #fresh = false;
  /** GitHub's newest head, as it has said since the tab was shown, or until it has, as Lo had it. */
  #latest: string | undefined;
  /** Told once GitHub's newest head is another than the one on screen. */
  #hears: (() => void) | undefined;
  /** The base branch and its tip GitHub last gave that head with, or what Lo had of them. */
  #base: Base | undefined;
  #repository: RepoRef | undefined;
  /** How many layers the GitHub stack it's in has, as GitHub answered last. */
  #stackSize: number | undefined;
  #local: LocalCopy | undefined;
  /** The repository its local copy is of, by the name the tab knew it by then. */
  #localOf: RepoRef | undefined;
  /**
   * The local copy by the name the repository had, once GitHub has named it anew: the one read,
   * until the one by its name now can take its place with nothing on screen changing, or the window
   * {@link PullTab.takeStart takes} what does.
   */
  #before: LocalCopy | undefined;
  /** What closes each local copy by a name the repository no longer has, until it's closed. */
  readonly #leaving = new Set<() => void>();
  #files: Files | undefined;
  /** Whether it has been shown, which starts reading it and its local copy. */
  #started = false;
  #active = false;
  #closed = false;
  /** The open under way: deciding the account, then reading the pull request. */
  #opening: Promise<void> | undefined;
  /**
   * Counts the accounts the tab was given or lost ({@link actAs}, {@link #forgetAccount}): what was
   * begun at another count takes nothing in, however late it comes.
   */
  #turn = 0;
  /** Gives up its read of the pull request with its poller, as it lets go of that ({@link #detach}). */
  #reads = new AbortController();
  /** The accounts it acted as before it was given another ({@link actAs}), or worked out another. */
  #acted: readonly string[] = [];
  /** Whether it shows what it read as another account, until it's read as the one it acts as now. */
  #reading = false;
  /** Whether it was given its account while it wasn't on screen: read as it's next shown. */
  #unread = false;
  #readFailures = 0;
  #readTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Set after GitHub refused the account's token while reading the pull request: it's read again
   * once the account's poller is signed in again, or hears the pull request, rather than on a
   * timer of the tab's own. `signedOut` once the poller has said it's signed out.
   */
  #waitingForSignIn: { signedOut: boolean } | undefined;
  /** What was last sent, so nothing is sent twice. */
  #saidPull: string | undefined;
  #saidFiles: string | undefined;
  #saidLocal: string | undefined;
  #saidInfo: string | undefined;
  /** Where its diff starts as last kept, and by whom, so the same isn't kept twice. */
  #keptStart: string | undefined;

  constructor(options: PullTabOptions) {
    this.#options = options;
    this.id = options.id;
    const { owner, repo, number } = options.link;
    this.pull = new PullRef(owner, repo, number);
    if (options.login !== undefined) this.#acting = { kind: 'account', login: options.login };
    if (options.repository !== undefined) this.#repository = RepoRef.parse(options.repository);
    this.#compareFrom = options.run?.start;
  }

  /**
   * Starts watching the pull request with the account the tab last acted as, so the strip gets its
   * title and state while the tab isn't shown. A tab that has no account yet waits to be shown.
   */
  async watch(): Promise<void> {
    const acting = this.#acting;
    if (acting?.kind !== 'account') return;
    try {
      await this.#attach(acting.login, this.#turn);
    } catch (error) {
      this.#options.log(`watching ${this.pull.toString()}: ${describe(error)}`);
    }
  }

  /** The tab is on screen: its poller polls it most often, and it opens if it hasn't. */
  show(): void {
    if (this.#closed) return;
    this.#active = true;
    if (!this.#started || this.#unread) {
      this.#started = true;
      this.#unread = false;
      void this.#open();
    } else if (this.#poller) {
      void this.#setOpen(this.#poller);
    }
    this.#publish();
  }

  /** Another tab is on screen. */
  hide(): void {
    this.#active = false;
    // Nobody's looking: what waited for the window needn't any more.
    this.takeStart();
    const poller = this.#poller;
    if (poller?.open?.equals(this.pull)) {
      poller.setOpen(undefined).catch((error: unknown) => this.#options.log(describe(error)));
    }
  }

  /** Tries again now: working out the account, reading the pull request, and its local copy. */
  retry(): void {
    if (this.#closed) return;
    // It's open, and only its checks fail: they go again.
    if (this.#problem === undefined && this.#connection().kind === 'failing') {
      this.refresh().catch((error: unknown) => this.#options.log(describe(error)));
      return;
    }
    this.#readFailures = 0;
    clearTimeout(this.#readTimer);
    this.#readTimer = undefined;
    this.#waitingForSignIn = undefined;
    this.#started = true;
    // What its account couldn't see, another may: the account is worked out again.
    if (this.#unseen()) this.#forgetAccount();
    void this.#open();
    this.#local?.retry();
    // Without git, trying again is looking for it again, as "Check again" does.
    const { git } = this.#options;
    if (git.cache === undefined && git.status !== undefined && git.status.status !== 'found') {
      git
        .check()
        .catch((error: unknown) => this.#options.log(`looking for git: ${describe(error)}`));
    }
    // Asking the poller about it again polls it at once.
    const poller = this.#poller;
    if (poller && this.#active) {
      void poller
        .setOpen(undefined)
        .then(() => this.#setOpen(poller))
        .catch((error: unknown) => this.#options.log(describe(error)));
    }
  }

  /**
   * Reads the pull request again now, as the reader asks: its details and checks and every read
   * its views keep, at once, those of the middle views on screen first, and with `list`, the open
   * pull requests its stack's tree is drawn from. The head on screen stays, and so does where its
   * diff starts: a newer push shows as one, and a changed base branch too, for the window to load.
   * What failed is tried again, as Try again does, and a tab still opening goes on opening. Settles
   * once that's all in, or can't be read now: with GitHub out of reach, the tab says so at once.
   */
  async refresh(options: PullRefresh = {}): Promise<void> {
    if (this.#closed) return;
    await this.#readAgain(options);
    const out = this.#anonymousOfflineSince ?? this.#poller?.status().offline?.since;
    if (out === undefined) return;
    this.#foundOut = Date.now();
    this.#publish();
  }

  async #readAgain({ front = [], list = false }: PullRefresh): Promise<void> {
    if (this.#problem !== undefined || this.#acting === undefined) {
      this.retry();
      await this.#opening;
      return;
    }
    // Opening reads it at once.
    if (this.#opening) {
      await this.#opening;
      return;
    }
    const poller = this.#poller;
    if (this.#acting.kind === 'anonymous' || !poller) {
      await this.#read(this.#turn);
    } else {
      if (this.#active && !poller.open?.equals(this.pull)) await this.#setOpen(poller);
      const base = this.#base?.sha;
      await poller.refresh(this.pull, { first: front.flatMap((view) => FRONT_READS[view]), list });
      // Where the diff starts on another base, the local copy says.
      if (this.#base?.sha !== base) await this.#local?.caughtUp();
    }
  }

  /**
   * Puts GitHub's newest head on screen, and the local copy at it; or, once that's there, starts its
   * diff where its base branch has it start now. With `head`, a push the reader was told of, which
   * another read may have found first, it's only a push that's shown: where the tab hasn't heard of
   * any, it's read. Answers the head on screen after it, or nothing once the tab has closed.
   */
  async reload(head?: string): Promise<string | undefined> {
    const unheard = () =>
      head !== undefined && head !== this.#shown && this.#latest === this.#shown;
    if (unheard()) {
      // As soon as it's heard, whatever else is still being read again.
      const heard = new Promise<void>((resolve) => {
        this.#hears = resolve;
      });
      await Promise.race([heard, this.refresh()]);
      if (!this.#closed && unheard()) {
        throw new IpcError('unavailable', 'GitHub hasn’t given that revision yet.');
      }
    }
    if (this.#closed) return undefined;
    const latest = this.#latest;
    if (latest === undefined || latest === this.#shown) {
      if (head === undefined && this.#newStart() !== undefined) {
        // The diff is drawn anew, and starts there as the pull request is next opened.
        this.#drawnAt = undefined;
        this.#keptStart = undefined;
        (this.#before ?? this.#local)?.take();
      }
      return this.#shown;
    }
    this.#shown = latest;
    this.#shownBase = this.#base;
    this.#answer = undefined;
    this.#provisional = false;
    this.#dropBefore();
    this.#showLocal();
    this.#publish();
    return latest;
  }

  /** Where the diff on screen would start now that its base branch changed, if elsewhere. */
  #newStart(): string | undefined {
    const local = this.#localState();
    return local.kind === 'ready' && local.head === this.#shown ? local.newStart : undefined;
  }

  /** The stacks feature says where the layer's own changes start: `commit`, or at its base branch. */
  ownStart(commit: string | undefined): void {
    if (this.#closed || commit === this.#ownStart) return;
    this.#ownStart = commit;
    this.#publish();
  }

  /**
   * The diff is drawn at `head`: the head on screen, or an earlier revision, which what's compared
   * ends at. The head on screen stays either way.
   */
  drawn(head: string): void {
    const shown = this.#shown;
    if (this.#closed || shown === undefined) return;
    if (head === shown) this.#drawnAt = head;
    if (this.#provisional) this.stay(shown);
    else if (head === shown) this.#tellInfo();
  }

  /**
   * The reader has `head` in front of them. If that's the head on screen, it stays: a head taken
   * only from the cache is no longer replaced by GitHub's first answer, which shows as a newer push
   * instead.
   */
  stay(head: string): void {
    if (this.#closed || head !== this.#shown || !this.#provisional) return;
    this.#provisional = false;
    this.#publish();
  }

  /**
   * The diff starts where GitHub has it start, where it was held where Lo saved it did: once where
   * its stack has it start is known too, so it starts anew once. Where GitHub had said, and its base
   * branch changed since, only the reader's {@link PullTab.reload} moves it.
   */
  takeStart(): void {
    const local = this.#local;
    if (this.#closed || !local || (this.#answer && !(this.#answer.chosen && local.answered)))
      return;
    const replaces = this.#before !== undefined && local.state.kind === 'ready';
    if (replaces) this.#dropBefore();
    if (replaces || !local.said) local.take();
    this.#takeAnswer();
    this.#publish();
  }

  /**
   * GitHub's answer for the head on screen takes the place of what Lo saved, once the diff starts
   * where that and its stack say, or once there's nothing saved to show meanwhile.
   */
  #takeAnswer(): void {
    const answer = this.#answer;
    const copy = this.#before ?? this.#local;
    if (!answer) return;
    if (copy && !copy.empty && !(answer.chosen && copy.said)) return;
    this.#answer = undefined;
    this.#shownBase = answer.base;
    if (answer.chosen && answer.from !== this.#compareFrom) {
      this.#compareFrom = answer.from;
      this.#drawnAt = undefined;
    }
    this.#showLocal();
  }

  /** Has the local copy show the head on screen, and start its changes where they start by now. */
  #showLocal(): void {
    const head = this.#shown;
    const { base, from } = this.#answer?.chosen
      ? this.#answer
      : { base: this.#shownBase, from: this.#compareFrom };
    if (head !== undefined && base) this.#local?.show({ head, base, from });
  }

  /** The local copy by the name the repository had goes, and the one by its name now is read. */
  #dropBefore(): void {
    if (this.#before) this.#leave(this.#before);
    this.#before = undefined;
  }

  /**
   * Closes `was`, a local copy by a name the repository no longer has, once what's being read from
   * it has had time to end.
   */
  #leave(was: LocalCopy): void {
    const close = () => {
      clearTimeout(timer);
      this.#leaving.delete(close);
      was.close();
    };
    const timer = setTimeout(close, LEAVING);
    timer.unref();
    this.#leaving.add(close);
  }

  /** Lets go of every local copy, now. */
  #closeLocal(): void {
    this.#dropBefore();
    for (const close of this.#leaving) close();
    this.#local?.close();
  }

  /** A local copy changed: the one by the repository's name now takes over once nothing moves. */
  #localChanged(): void {
    const was = this.#before?.state;
    const now = this.#local?.state;
    if (was?.kind === 'ready' && now?.kind === 'ready') {
      const same = now.mergeBase === was.mergeBase && now.from?.commit === was.from?.commit;
      if (same || !this.#active) this.#dropBefore();
    }
    this.#takeAnswer();
    this.#publish();
  }

  /**
   * Compares the pull request with `commit`, where a stack's layer's own changes start, or, for
   * nothing, with its base branch, as GitHub does: the local copy's merge base is then where the
   * head meets the commit. The diff starts again from there, and is drawn anew: at once, or where it
   * starts as Lo saved it, once with what GitHub said of its base ({@link PullTabInfo.start}).
   */
  compareFrom(commit: string | undefined): void {
    if (this.#closed) return;
    const answer = this.#answer;
    if (answer) {
      if (answer.chosen && commit === answer.from) return;
      this.#answer = { ...answer, chosen: true, from: commit };
    } else {
      if (commit === this.#compareFrom) return;
      this.#compareFrom = commit;
      this.#drawnAt = undefined;
      this.#dropBefore();
    }
    this.#showLocal();
    this.#takeAnswer();
    this.#publish();
  }

  /**
   * Opens the tab as `login`, one of the accounts that can see its repository, and remembers it
   * for the repository's owner; or, where another of the repository's tabs acts as another by now,
   * as they all do, asks again, of that one.
   */
  async choose(login: string): Promise<void> {
    if (this.#closed) return;
    const problem = this.#problem;
    const asked = problem?.kind === 'ask' && problem.logins.some((each) => sameLogin(each, login));
    if (!asked) {
      throw new IpcError('refused', `This tab isn’t asking which account to open it with.`);
    }
    const { acting } = this.#options;
    const { repo } = this.pull;
    const asking = { repo: this.#found?.repo ?? repo, visible: problem.logins };
    /** Asks again, of the account the repository's other tabs act as, if it isn't this one. */
    const asksAgain = () => {
      const theirs = accountOfTabs(acting, repo, acting(repo), asking);
      if (theirs === undefined || sameLogin(theirs, login)) return false;
      this.#problem = { kind: 'ask', logins: [theirs] };
      this.#publish();
      return true;
    };
    if (asksAgain()) return;
    const turn = this.#turn;
    await this.#options.github.rememberAccountForOwner(this.pull.repo.owner, login);
    // Its repository's account was switched meanwhile, which answered it.
    if (this.#closed || turn !== this.#turn) return;
    // Another of its tabs may have been answered meanwhile.
    if (asksAgain()) return;
    this.#acting = { kind: 'account', login };
    this.#options.keep({ login });
    this.#problem = undefined;
    this.#started = true;
    await this.#open();
  }

  /**
   * Acts as `poller`'s account from now on, which the reader switched its repository to: whatever was
   * begun as another takes nothing in. What isn't the account's stays as it is, the header, the head
   * on screen and the local copy; its viewed marks go, until they're read. It's read as the account
   * at once on screen, and as it's next shown elsewhere.
   */
  actAs(poller: Poller): void {
    if (this.#closed) return;
    const { login } = poller;
    if (this.#acting?.kind === 'account' && sameLogin(this.#acting.login, login)) return;
    this.#turn += 1;
    this.#opening = undefined;
    if (this.#acting?.kind === 'account') this.#keepActed(this.#acting.login);
    this.#detach();
    clearTimeout(this.#readTimer);
    this.#readTimer = undefined;
    this.#readFailures = 0;
    this.#waitingForSignIn = undefined;
    this.#problem = undefined;
    this.#issue = false;
    this.#outOfReach = undefined;
    this.#found = undefined;
    this.#signedOut = undefined;
    this.#signedIn = true;
    this.#answered();
    this.#acting = { kind: 'account', login };
    this.#options.keep({ login });
    this.#reading = this.#header !== undefined;
    this.#follow(poller);
    this.#publish();
    this.#forgetViewed();
    const { kind } = this.#local?.state ?? { kind: 'waiting' };
    // What it couldn't be fetched as may be just what the account was switched for.
    if (kind === 'failed' || kind === 'retrying') this.#local?.retry();
    if (this.#active) {
      void this.#open();
    } else {
      this.#unread = this.#started;
      const turn = this.#turn;
      this.#watch(poller, turn).catch((error: unknown) => {
        this.#options.log(`watching ${this.pull.toString()}: ${describe(error)}`);
      });
    }
  }

  #keepActed(login: string): void {
    this.#acted = [...this.#acted.filter((each) => !sameLogin(each, login)), login];
  }

  /** Says no file is marked viewed, until GitHub says which the account marked. */
  #forgetViewed(): void {
    const files = this.#files;
    if (!files) return;
    this.#sayFiles({
      ...files,
      files: files.files.map(({ path }) => ({ path, viewed: 'unviewed' })),
    });
  }

  #sayFiles(files: Files): void {
    this.#files = files;
    const said = JSON.stringify(files);
    if (said === this.#saidFiles) return;
    this.#saidFiles = said;
    this.#options.publish.files(files);
  }

  /** An account was removed: a tab acting as it works out its account again. */
  accountGone(login: string): void {
    const forget = () => {
      this.#acted = this.#acted.filter((each) => !sameLogin(each, login));
    };
    forget();
    const acting = this.#acting;
    if (acting?.kind !== 'account' || acting.login.toLowerCase() !== login.toLowerCase()) return;
    this.#forgetAccount();
    // What was typed as it went with it.
    forget();
    if (this.#started) void this.#open();
    this.#publish();
  }

  /**
   * Account `login` was added, or signed in again: a tab whose pull request its account, or nobody,
   * couldn't see works out its account again, which may be the new one, and so does one that reads
   * as nobody under the rate limit, which an account's own limit may lift. Any other that reads as
   * nobody goes on as the account ({@link #goOnAs}).
   */
  accountAdded(login: string): void {
    if (this.#closed) return;
    if (this.#unseen() || this.#limitedAsNobody()) {
      this.#forgetAccount();
      this.#started = true;
      void this.#open();
      this.#publish();
      return;
    }
    if (this.#acting?.kind === 'anonymous') void this.#goOnAs(login);
  }

  /**
   * Has the tab, which reads as nobody, act as `login`, just signed in, if that sees its repository:
   * it reads as nobody only for want of an account that does, never because the reader chose it. One
   * that stays nobody's works out again which signed-out account its failures name.
   */
  async #goOnAs(login: string): Promise<void> {
    const { github } = this.#options;
    const turn = this.#turn;
    try {
      const { visible } = await github.accountForRepo(this.pull.repo);
      if (visible.some((each) => sameLogin(each, login))) {
        const poller = await github.poller(login);
        if (!this.#stale(turn)) this.actAs(poller);
        return;
      }
    } catch (error) {
      this.#options.log(`reading ${this.pull.toString()} as ${login}: ${describe(error)}`);
    }
    await this.#nameSignedOut();
  }

  /** Whether the tab reads as nobody and GitHub's rate limit for nobody holds its reads back. */
  #limitedAsNobody(): boolean {
    return this.#acting?.kind === 'anonymous' && this.#anonymousConnection.kind === 'rateLimited';
  }

  /** Works out again which signed-out account a read as nobody names, as the accounts now are. */
  async #nameSignedOut(): Promise<void> {
    try {
      const accounts = await this.#options.github.accounts();
      if (!this.#closed) this.#signedOut = signedOutOf(accounts, this.#found);
    } catch (error) {
      this.#options.log(`listing the accounts: ${describe(error)}`);
    }
  }

  /**
   * Whether the tab can't show its pull request because the account it acts as, or nobody, can't
   * see it: GitHub says it doesn't exist, or that it's private, or refuses nobody's read while an
   * account is signed out, which may see it once signed in again.
   */
  #unseen(): boolean {
    const problem = this.#problem;
    const acting = this.#acting;
    if (acting === undefined || problem === undefined) return false;
    if (problem.kind === 'notFound') return true;
    if (problem.kind !== 'failed') return false;
    const { cause } = problem;
    return cause.kind === 'private' || (cause.kind === 'signedOut' && acting.kind === 'anonymous');
  }

  /** The tab acts as no one it chose: what it watched with the account, and its local copy, go. */
  #forgetAccount(): void {
    this.#turn += 1;
    this.#opening = undefined;
    this.#reading = false;
    this.#unread = false;
    this.#detach();
    if (this.#acting?.kind === 'account') this.#keepActed(this.#acting.login);
    this.#acting = undefined;
    this.#issue = false;
    this.#options.keep({ login: null });
    this.#closeLocal();
    this.#local = undefined;
  }

  /** Git changed: Lo found it, or opened its cache. */
  gitChanged(): void {
    this.#local?.gitChanged();
    this.#publishLocal();
  }

  /** Stops everything the tab started, as it closes or Lo quits. */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    clearTimeout(this.#readTimer);
    clearTimeout(this.#offlineTimer);
    this.#detach();
    this.#closeLocal();
  }

  /** Whether the tab watches `pull` with `poller`, until it closes. */
  watches(pull: PullRef, poller: Poller): boolean {
    return !this.#closed && this.#poller === poller && this.pull.equals(pull);
  }

  /** Whether its repository is one of those named by `keys`, as it was opened or as GitHub names it. */
  namedIn(keys: ReadonlySet<string>): boolean {
    const named = this.#repository;
    return keys.has(this.pull.repo.key) || (named !== undefined && keys.has(named.key));
  }

  /** What other features in main follow of the tab. */
  info(): PullTabInfo {
    const repository = this.#repository ?? this.pull.repo;
    return {
      id: this.id,
      repository: { owner: repository.owner, name: repository.name },
      number: this.pull.number,
      acting: this.#acting,
      ...(this.#acted.length === 0 ? {} : { acted: this.#acted }),
      head: this.#fork === undefined ? undefined : { fork: this.#forkName(), forked: this.#forked },
      state: this.#header?.state,
      mergedAt: this.#mergedAt,
      stackSize: this.#stackSize,
      shown: this.#started ? this.#shown : undefined,
      ...(this.#fresh && this.#shown === undefined ? { fresh: true } : {}),
      latest: this.#latest,
      // GitHub's, once it has said: one Lo saved may be another by now.
      base: this.#base?.said ? this.#base.sha : undefined,
      provisional: this.#provisional,
      ...(this.#base?.said === false ? { saved: true } : {}),
      local: this.#localState(),
      compareFrom: this.#compareFrom,
      ...this.#savedStart(),
      drawn: this.#started && this.#drawnAt !== undefined && this.#drawnAt === this.#shown,
      run: this.#options.run?.layers,
    };
  }

  /** Where its diff's start stands while it's where Lo saved it was: {@link PullTabInfo.start}. */
  #savedStart(): Pick<PullTabInfo, 'start'> {
    if (this.#answer) {
      return { start: { kind: 'again', base: this.#answer.base.branch, at: this.#answer.at } };
    }
    return this.#shownBase?.said === false ? { start: { kind: 'saved' } } : {};
  }

  /** Keeps where its diff starts, once GitHub has said, as it comes to start there. */
  #keepStart(): void {
    const { starts, run } = this.#options;
    const head = this.#shown;
    const base = this.#shownBase;
    if (!starts || run || this.#acting?.kind !== 'account' || this.#answer) return;
    if (head === undefined || !base?.said) return;
    const { login } = this.#acting;
    const from = this.#compareFrom;
    // While its base branch changes under it, it goes on starting where it did.
    const said = JSON.stringify([login, head, from]);
    if (said === this.#keptStart) return;
    this.#keptStart = said;
    try {
      starts.keep(login, this.pull, { head, base, from }, Date.now());
    } catch (error) {
      this.#options.log(`keeping where its diff starts: ${describe(error)}`);
    }
  }

  #forkName(): { owner: string; name: string } | null {
    const fork = this.#fork;
    return fork ? { owner: fork.owner, name: fork.name } : null;
  }

  /**
   * Keeps the fork the header names, from a read that names it, and whether the head is in a fork,
   * which it says even of one GitHub no longer has.
   */
  #learnFork(header: Header, forked: boolean): void {
    const named = header.head.fork;
    this.#fork = named === null ? null : (RepoRef.parse(named) ?? null);
    this.#forked = forked || this.#fork !== null;
  }

  /** Tells the features that follow the tab, if what {@link PullTab.info} says changed. */
  #tellInfo(): void {
    if (this.#closed) return;
    this.#keepStart();
    const said = JSON.stringify(this.info());
    if (said === this.#saidInfo) return;
    this.#saidInfo = said;
    this.#options.changed?.();
  }

  /** The local copy's clone, once it's opened, to read from. It closes with the tab. */
  clone(): Promise<Repo> | undefined {
    return (this.#before ?? this.#local)?.clone;
  }

  /** Where the local copy's clone is, whole, once the head on screen is ready. */
  localFolder(): string | undefined {
    return (this.#before ?? this.#local)?.folder;
  }

  snapshot(): Snapshot {
    return {
      pull: this.#view(),
      files: this.#files,
      local: { id: this.id, state: this.#localState() },
    };
  }

  #open(): Promise<void> {
    if (this.#opening) return this.#opening;
    const opening = this.#openNow(this.#turn).finally(() => {
      // Unless the tab's account changed meanwhile, which opens it again.
      if (this.#opening === opening) this.#opening = undefined;
      this.#publish();
    });
    this.#opening = opening;
    this.#publish();
    return opening;
  }

  async #openNow(turn: number): Promise<void> {
    if (this.#acting === undefined && !this.#settled) await this.#take(turn);
    if (this.#acting === undefined && !(await this.#decide(turn))) return;
    const acting = this.#acting;
    if (this.#stale(turn) || acting === undefined) return;
    if (acting.kind === 'account') {
      try {
        // Whether the tab is on screen is decided once the poller's had: the tab may be hidden
        // meanwhile.
        const poller = await this.#attach(acting.login, turn, false);
        if (!this.#active) {
          await this.#watch(poller, turn);
        } else {
          // The tab's read of the pull request is its first poll's too: the poll waits for it, and
          // asks GitHub only for the rest. The read goes at once, and what it says is taken after
          // what the cache had.
          const reading = Promise.withResolvers<PullSummary | undefined>();
          const opened = this.#setOpen(poller, reading.promise);
          try {
            reading.resolve(await this.#read(turn, opened));
          } finally {
            reading.resolve(undefined);
          }
          await opened;
          return;
        }
      } catch (error) {
        if (this.#stale(turn)) return;
        // The account is gone: work it out again.
        this.#options.log(`opening ${this.pull.toString()} as ${acting.login}: ${describe(error)}`);
        this.#acting = undefined;
        this.#options.keep({ login: null });
        if (!(await this.#decide(turn))) return;
      }
    }
    await this.#read(turn);
  }

  /** Whether what was begun at `turn` takes nothing in any more: the tab closed, or its account changed. */
  #stale(turn: number): boolean {
    return this.#closed || turn !== this.#turn;
  }

  /** Takes the account that what Lo keeps says opens it, if it says one, asking GitHub nothing. */
  async #take(turn: number): Promise<void> {
    try {
      const kept = await keptAccounts(this.#options.github, this.pull);
      if (this.#stale(turn)) return;
      const login = accountToOpen(this.#options.acting(this.pull.repo), kept);
      if (login === undefined) return;
      this.#acting = { kind: 'account', login };
      this.#options.keep({ login });
      this.#publish();
    } catch (error) {
      this.#options.log(`reading the accounts for ${this.pull.toString()}: ${describe(error)}`);
    }
  }

  /**
   * The link that opened it named its repository as it was before it was renamed or transferred, and
   * GitHub names it `repo`: the account its open tabs act as by that name, or the one remembered for
   * it, takes it over, where it's another.
   */
  async #takeOver(repo: RepoRef, login: string, turn: number): Promise<void> {
    const { github, acting } = this.#options;
    try {
      const kept = await keptAccounts(github, new PullRef(repo.owner, repo.name, this.pull.number));
      // This tab is one of them by now.
      const others = acting(repo).filter((each) => !sameLogin(each, login));
      const theirs = accountToOpen(others, { ...kept, last: undefined });
      if (theirs === undefined || sameLogin(theirs, login)) return;
      const poller = await github.poller(theirs);
      if (!this.#stale(turn)) this.actAs(poller);
    } catch (error) {
      this.#options.log(`choosing the account for ${repo.toString()}: ${describe(error)}`);
    }
  }

  /**
   * Asks GitHub which account the tab acts as: the one its repository's other tabs act as, if it can
   * see the repository ({@link accountOfTabs}); else the one that can, else the one remembered for
   * it, else nobody for a public repository, else asks the reader. Says why, and returns false, when
   * it can't.
   */
  async #decide(turn: number): Promise<boolean> {
    const { github } = this.#options;
    const before = this.#options.acting(this.pull.repo);
    try {
      const accounts = await github.accounts();
      if (this.#stale(turn)) return false;
      this.#signedIn = accounts.length > 0;
      const found = accounts.length === 0 ? undefined : await github.accountForRepo(this.pull.repo);
      // As the check left them: a token GitHub refused there has signed its account out.
      const after = found === undefined ? accounts : await github.accounts();
      if (this.#stale(turn)) return false;
      this.#found = found;
      this.#signedOut = signedOutOf(after, found);
      const theirs = found && accountOfTabs(this.#options.acting, this.pull.repo, before, found);
      const decision: AccountDecision =
        theirs === undefined
          ? decideAccount(found)
          : { kind: 'open', acting: { kind: 'account', login: theirs } };
      switch (decision.kind) {
        case 'open': {
          this.#acting = decision.acting;
          this.#settled = true;
          this.#problem = undefined;
          if (found) this.#learnRepository(found.repo);
          if (decision.acting.kind === 'account')
            this.#options.keep({ login: decision.acting.login });
          return true;
        }
        case 'ask':
          this.#problem = { kind: 'ask', logins: decision.logins };
          return false;
        case 'refuse': {
          const { refusal } = decision;
          if (refusal.waitable) this.#readFailures += 1;
          const retryAt = refusal.waitable ? this.#scheduleRead() : undefined;
          const refused = refusalCause(refusal, this.pull.repo.owner);
          const cause = githubCause(refused.cause);
          const details = detailsOf(refused.details);
          this.#problem =
            refusal.links.length > 0
              ? { kind: 'blocked', cause, links: refusal.links, details }
              : { kind: 'failed', cause, details, retryAt: retryAt ?? null };
          return false;
        }
        default:
          decision satisfies never;
          throw new Error(`A decision Lo doesn’t know: ${JSON.stringify(decision)}.`);
      }
    } catch (error) {
      if (this.#stale(turn)) return false;
      // GitHub didn't answer, so which account can see the repository isn't known yet.
      this.#readFailures += 1;
      const retryAt = this.#scheduleRead();
      this.#options.log(`choosing the account for ${this.pull.toString()}: ${describe(error)}`);
      this.#problem = {
        kind: 'failed',
        cause: githubCause(causeOf(error, { owner: this.pull.repo.owner })),
        details: detailsOf(saidBy(error)),
        retryAt,
      };
      return false;
    } finally {
      this.#publish();
    }
  }

  /**
   * Watches the pull request with `login`'s poller, from now on, unless not to `watch` it yet: a tab
   * opening on screen makes it the poller's open one itself, which watches it too, rather than have
   * it polled as a watched one first.
   */
  async #attach(login: string, turn: number, watch = true): Promise<Poller> {
    const current = this.#poller;
    if (current && current.login.toLowerCase() === login.toLowerCase()) return current;
    this.#detach();
    const poller = await this.#options.github.poller(login);
    if (this.#closed) throw new Error('the tab closed');
    if (turn !== this.#turn) throw new Error('the tab acts as another account');
    this.#follow(poller);
    if (watch) await this.#watch(poller, turn);
    return poller;
  }

  /** Follows what `poller` says of the pull request. */
  #follow(poller: Poller): void {
    this.#poller = poller;
    this.#unsubscribe.push(
      poller.onEvent((event) => this.#heard(event)),
      poller.onChange(() => {
        this.#signInChanged(poller);
        this.#publish();
      }),
    );
  }

  /** Watches the pull request with `poller`, and takes what its cache had. */
  async #watch(poller: Poller, turn: number): Promise<void> {
    await poller.watch(this.pull);
    if (this.#stale(turn) || poller !== this.#poller) return;
    this.#takeSaved(poller);
  }

  /** What `poller`'s cache had of the pull request, from before: its header, and the head it was at. */
  #takeSaved(poller: Poller): void {
    const summary = poller.summary(this.pull);
    if (summary && this.#header === undefined) {
      this.#header = withSummary(undefined, summary);
      this.#keepHeader({ saved: true });
    }
    if (summary) {
      this.#mergedAt = summaryMergedAt(summary);
      this.#saved ??= revisionOf(summary);
    }
  }

  #detach(): void {
    for (const unsubscribe of this.#unsubscribe.splice(0)) unsubscribe();
    this.#reads.abort(new Error('the tab closed, or acts as another account'));
    this.#reads = new AbortController();
    const poller = this.#poller;
    this.#poller = undefined;
    this.#failing = undefined;
    if (poller) {
      const others = this.#options.sharing?.(this.pull, poller);
      if (poller.open?.equals(this.pull) && others?.shown !== true) {
        poller.setOpen(undefined).catch((error: unknown) => this.#options.log(describe(error)));
      }
      if (others?.watched !== true) poller.unwatch(this.pull);
    }
  }

  /**
   * Makes the pull request `poller`'s open one, and takes what its cache has of it. With `reading`,
   * the tab's read of it, the poll waits for that and takes its summary.
   */
  async #setOpen(poller: Poller, reading?: Promise<PullSummary | undefined>): Promise<void> {
    const turn = this.#turn;
    const cached = await poller.setOpen(this.pull, reading);
    if (this.#stale(turn) || poller !== this.#poller) return;
    this.#takeSaved(poller);
    if (cached && this.#savedAt === undefined) {
      this.#takeDetails(cached.details, cached.fetchedAt, { live: false });
    }
    // What Lo knows of it shows at once, whatever GitHub does, until GitHub says how it is now.
    if (this.#shown === undefined) {
      this.#useSaved();
      this.#startLocal({ fetch: false });
      this.#fresh = this.#shown === undefined;
    }
    this.#publish();
  }

  /**
   * Reads the pull request to open it: what its local copy is fetched by. While the tab is on
   * screen, someone waits on it. What it read is taken once `after` has settled. Resolves with the
   * summary it read, if it did.
   */
  async #read(turn: number, after?: Promise<unknown>): Promise<PullSummary | undefined> {
    const acting = this.#acting;
    if (acting === undefined || this.#stale(turn)) return undefined;
    const { github } = this.#options;
    try {
      let opened: Opened;
      if (acting.kind === 'account') {
        const waited = (): ReadPriority => (this.#active ? 'foreground' : 'background');
        opened = this.#poller
          ? await this.#poller.readOnce(
              (client) => readPull(client, this.pull),
              this.#reads.signal,
              waited,
            )
          : await readPull(await github.client(acting.login), this.pull);
      } else {
        opened = await readPull(github.anonymous, this.pull);
      }
      await settled(after);
      if (this.#stale(turn)) return undefined;
      this.#readFailures = 0;
      this.#reading = false;
      this.#problem = undefined;
      this.#issue = false;
      this.#outOfReach = undefined;
      this.#anonymousConnection = { kind: 'live' };
      this.#anonymousOfflineSince = undefined;
      const named = RepoRef.parse(opened.toOpen.base.repo.full_name);
      // As a tab restored has it named already, only one just opened by an old name is taken over.
      const renamed = this.#repository === undefined && named && !named.equals(this.pull.repo);
      if (!this.#settled && renamed && acting.kind === 'account') {
        void this.#takeOver(named, acting.login, turn);
      }
      this.#settled = true;
      this.#learnRepository(named);
      this.#header = nextHeader(this.#header, headerFromOpened(opened));
      this.#mergedAt = summaryMergedAt(opened.summary);
      this.#learnFork(this.#header, isForked(opened));
      this.#stackSize = opened.toOpen.stack?.size;
      this.#savedAt = Date.now();
      this.#keepHeader();
      const { summary } = opened;
      this.#adopt(revisionOf(summary));
      this.#startLocal();
      return summary;
    } catch (error) {
      await settled(after);
      if (this.#stale(turn)) return undefined;
      this.#readFailures += 1;
      const now = Date.now();
      const until = rateLimitedUntil(error, now);
      const login = acting.kind === 'account' ? acting.login : this.#signedOut;
      const cause = githubCause(causeOf(error, { owner: this.pull.repo.owner, login }));
      let retryAt: number | null;
      if (isUnreached(error)) {
        retryAt = this.#scheduleRead();
        this.#anonymousOfflineSince ??= now;
        this.#anonymousConnection = { kind: 'offline', retryAt, cause, error: saidBy(error) };
      } else if (until !== undefined) {
        retryAt = this.#scheduleRead(Math.max(0, until - now));
        this.#anonymousConnection = {
          kind: 'rateLimited',
          login: null,
          until: Math.round(until),
          secondary: false,
        };
      } else if (error instanceof GithubError && error.isUnauthorized()) {
        // The account is signed out, which its poller says, and it's read again once the poller is
        // signed in again.
        this.#answered();
        retryAt = this.#waitForSignIn();
      } else {
        this.#answered();
        const problem = problemOf(error, this.pull, this.#actingFor(acting), undefined);
        if (problem.kind === 'notFound' && !this.#settled) {
          // Lo took the account without asking who can see the repository: it's asked now, and the
          // tab goes on waiting meanwhile.
          this.#settled = true;
          this.#forgetAccount();
          void this.#open();
          return undefined;
        }
        if (problem.kind === 'notFound' && acting.kind === 'account') {
          const issue = this.#issue || (await this.#isIssue(acting.login));
          if (this.#stale(turn)) return undefined;
          this.#issue = issue;
        }
        const again = problem.kind === 'failed' ? this.#scheduleRead() : undefined;
        this.#problem =
          problem.kind === 'failed'
            ? { ...problem, retryAt: again ?? null }
            : this.#ofIssue(problem);
        this.#options.log(`reading ${this.pull.toString()}: ${describe(error)}`);
        return undefined;
      }
      // GitHub can't be asked now, which the header's chip says: what the poller kept shows, and
      // the local copy reads what it fetched before. With nothing kept to show, the tab can't open
      // its pull request, and says why in its view's place until the read that's due opens it.
      this.#problem = undefined;
      this.#useSaved();
      this.#startLocal();
      if (this.#shown === undefined) {
        this.#problem = { kind: 'failed', cause, details: detailsOf(saidBy(error)), retryAt };
        this.#outOfReach = isUnreached(error) ? this.#problem : undefined;
        this.#options.log(`reading ${this.pull.toString()}: ${describe(error)}`);
      }
      return undefined;
    }
  }

  /** `problem`, saying that the tab's number is an issue's where GitHub has said it is. */
  #ofIssue(problem: Problem): Problem {
    return problem.kind === 'notFound' && this.#issue ? { ...problem, issue: true } : problem;
  }

  /** Whether the tab's number is an issue's, as account `login` sees it. */
  async #isIssue(login: string): Promise<boolean> {
    const asked = (client: GithubClient) => isIssue(client, this.pull);
    try {
      if (!this.#poller) return await asked(await this.#options.github.client(login));
      const waited = (): ReadPriority => (this.#active ? 'foreground' : 'background');
      return await this.#poller.readOnce(asked, this.#reads.signal, waited);
    } catch {
      return false;
    }
  }

  /**
   * Reads the pull request again once the account's poller is signed in again, or hears it, so
   * the read waits for the account rather than asking GitHub on a timer of its own. Without a
   * poller, as for nobody, it reads again after a wait. Returns when it reads again on a timer.
   */
  #waitForSignIn(): number | null {
    const poller = this.#poller;
    if (!poller) return this.#scheduleRead();
    clearTimeout(this.#readTimer);
    this.#readTimer = undefined;
    this.#waitingForSignIn = { signedOut: poller.status().signedOut };
    return null;
  }

  /** The poller's status changed: once it's signed in again after being signed out, read. */
  #signInChanged(poller: Poller): void {
    const waiting = this.#waitingForSignIn;
    if (!waiting || poller !== this.#poller || this.#closed) return;
    if (poller.status().signedOut) {
      waiting.signedOut = true;
    } else if (waiting.signedOut) {
      this.#signedInAgain();
    }
  }

  /** The account works again: the read that GitHub refused is made again. */
  #signedInAgain(): void {
    if (!this.#waitingForSignIn) return;
    this.#waitingForSignIn = undefined;
    void this.#open();
  }

  #actingFor(acting: Acting): ReadAs {
    return acting.kind === 'account'
      ? acting
      : { kind: 'anonymous', signedIn: this.#signedIn, signedOut: this.#signedOut };
  }

  /** Reads the pull request again after a wait, 5 s doubling to 5 minutes. Returns when. */
  #scheduleRead(wait = retryWait(Math.max(1, this.#readFailures))): number {
    clearTimeout(this.#readTimer);
    this.#readTimer = setTimeout(() => {
      this.#readTimer = undefined;
      void this.#open();
    }, wait);
    return Math.round(Date.now() + wait);
  }

  #learnRepository(repo: RepoRef | undefined): void {
    if (!repo) return;
    if (this.#repository?.toString() !== repo.toString()) {
      this.#repository = repo;
      this.#options.keep({ repository: repo.toString() });
      this.#tellInfo();
    }
  }

  #heard(event: PollEvent): void {
    if (this.#closed) return;
    switch (event.kind) {
      case 'summary':
        if (!event.pull.equals(this.pull)) return;
        this.#problem = undefined;
        this.#issue = false;
        this.#reading = false;
        this.#takeSummary(event.summary);
        // The poller read it with the account's token, so the token works again.
        this.#signedInAgain();
        break;
      case 'details':
        if (!event.pull.equals(this.pull)) return;
        this.#problem = undefined;
        this.#issue = false;
        this.#reading = false;
        this.#takeDetails(event.details, Date.now(), { live: true });
        this.#signedInAgain();
        break;
      case 'failed': {
        if (!(event.target instanceof PullRef) || !event.target.equals(this.pull)) return;
        const acting = this.#acting;
        if (acting === undefined) return;
        const problem = problemOf(
          new GithubError(event.error),
          this.pull,
          this.#actingFor(acting),
          undefined,
        );
        // Only what lasts: a pull request that's gone, or an organization that blocks the account.
        // Anything else the poller tries again at its next interval, and what's shown stays, with a
        // word that it may be out of date once that has gone on for a while.
        if (problem.kind === 'failed') {
          this.#options.log(`polling ${this.pull.toString()}: ${problem.details ?? ''}`);
          const { cause, details: error = '' } = problem;
          const since = this.#failing?.since ?? Date.now();
          const lasted = Date.now() - since >= FAILING_AFTER;
          this.#failing = { since, said: lasted ? { kind: 'failing', cause, error } : undefined };
          break;
        }
        this.#problem = this.#ofIssue(problem);
        break;
      }
      case 'recovered':
        if (!(event.target instanceof PullRef) || !event.target.equals(this.pull)) return;
        this.#problem = undefined;
        this.#failing = undefined;
        this.#issue = false;
        this.#reading = false;
        this.#signedInAgain();
        break;
      case 'read':
        if (!event.pull.equals(this.pull) || !this.#takeMerge(event.name)) return;
        break;
      case 'check':
      case 'openPullRequests':
      case 'trunkRules':
      case 'confirmed':
      case 'readFailed':
        return;
      default:
        event satisfies never;
        return;
    }
    this.#publish();
  }

  /**
   * Takes GitHub's word that it merged from the read `name`, where that's news: a merge's own answer
   * says so there, before its summary and its details are read again. Whether it did.
   */
  #takeMerge(name: string): boolean {
    const header = this.#header;
    if (name !== MERGE_FACTS.name || !header || header.state === 'merged') return false;
    const facts = this.#poller?.cachedRead(this.pull, MERGE_FACTS)?.value;
    if (facts?.pullRequest.state !== 'MERGED') return false;
    this.#header = { ...header, state: 'merged' };
    this.#keepHeader();
    return true;
  }

  #takeSummary(summary: PullSummary): void {
    this.#header = nextHeader(this.#header, withSummary(this.#header, summary));
    this.#mergedAt = summaryMergedAt(summary);
    this.#keepHeader();
    // Only once the tab is shown is the head on screen chosen, and the local copy fetched.
    if (this.#started) {
      this.#adopt(revisionOf(summary));
      this.#startLocal();
    } else this.#polled = revisionOf(summary);
  }

  /**
   * Takes GitHub's details: the header and files, and the heads only from a poll just now. The
   * cache's, `live: false`, may be from before a push, so they're kept for until GitHub answers.
   */
  #takeDetails(details: PullRequest, fetchedAt: number, { live }: { live: boolean }): void {
    this.#header = nextHeader(this.#header, headerFromDetails(details));
    this.#learnFork(this.#header, details.isCrossRepository);
    this.#savedAt = fetchedAt;
    this.#keepHeader({ saved: !live });
    const said = {
      head: details.headRefOid,
      base: { branch: details.baseRefName, sha: details.baseRefOid },
    };
    if (!live) this.#saved = said;
    else if (this.#started) this.#adopt(said);
    else this.#polled = said;
    // A run of layers has no viewed marks: the top layer's files, with its marks, aren't the run's.
    const files = this.#options.run ? undefined : filesFromDetails(this.id, details);
    if (files) this.#sayFiles(files);
    this.#startLocal();
  }

  /**
   * GitHub hasn't answered yet, or can't be reached: the head and base it last gave, to a poll
   * before the tab was shown or else in the cache, stand in for its answer, so the tab shows what
   * it fetched before. Its diff starts where it did as the reader last had that head on screen.
   */
  #useSaved(): void {
    const had = this.#polled ?? this.#saved;
    if (had && (this.#latest === undefined || this.#base?.said === false)) {
      this.#latest = had.head;
      this.#base = { ...had.base, said: false };
    }
    // It's GitHub's head only as it was, so the first answer now replaces it.
    if (this.#shown !== undefined || this.#latest === undefined) return;
    this.#provisional = true;
    this.#putUp(this.#latest);
    this.#shownBase ??= this.#base;
  }

  /**
   * Puts `head` on screen, in place of none or of one Lo saved. Its diff starts where it did as the
   * reader last had that head there, whichever answers first, GitHub or its stack. Another head's
   * base is its own, but a layer's own start holds for it too, until its stack is known to say
   * otherwise: a push seldom moves that, and without it the diff would grow by the layers below.
   */
  #putUp(head: string): void {
    this.#shown = head;
    this.#shownBase = undefined;
    const kept = this.#startKept();
    if (kept?.head === head) this.#shownBase = { ...kept.base, said: false };
    else if (this.#compareFrom !== undefined) return;
    if (!kept) return;
    this.#compareFrom = kept.from;
  }

  /** Where the pull request's diff started as the reader last had it on screen, if they did. */
  #startKept(): Start | undefined {
    const { starts, run } = this.#options;
    if (!starts || run || this.#acting?.kind !== 'account') return undefined;
    try {
      return starts.get(this.#acting.login, this.pull);
    } catch (error) {
      this.#options.log(`reading where its diff started: ${describe(error)}`);
      return undefined;
    }
  }

  /**
   * GitHub gave `head` as the pull request's, on `base`: the newest head, and the one on screen if
   * none is yet, or if the one on screen came only from the cache, which it replaces without
   * saying there's a newer push. A head the tab showed from GitHub stays until it's reloaded, on the
   * base GitHub gave it with. One Lo saved stays where it starts too, until what GitHub says of its
   * base, and its stack of where it starts, can take that place together.
   */
  #adopt({ head, base }: Revision): void {
    const said = { ...base, said: true };
    this.#latest = head;
    this.#base = said;
    if (this.#shown !== head) {
      if (this.#shown !== undefined && !this.#provisional) {
        this.#hears?.();
        return;
      }
      this.#putUp(head);
    }
    if (this.#shownBase?.said === false) {
      const before = this.#answer;
      this.#answer =
        before?.base.branch === base.branch
          ? { ...before, base: said }
          : {
              base: said,
              // A run of layers starts where it was made to, and nobody has no stack to ask.
              chosen: this.#options.run !== undefined || this.#acting?.kind !== 'account',
              from: this.#compareFrom,
              at: Date.now(),
            };
    }
    this.#provisional = false;
    if (!this.#answer) this.#shownBase = said;
  }

  /** Keeps the header's title and state with the tab: as GitHub said them, or only as `saved`. */
  #keepHeader({ saved = false } = {}): void {
    const header = this.#header;
    if (!header) return;
    const { title, state } = header;
    this.#options.keep({ title, state, ...(saved ? { saved } : {}) });
  }

  /**
   * Fetches the local copy at GitHub's newest head, keeping the head on screen, once the tab has
   * been shown and knows its repository, head and base; or, without `fetch`, only opens it, as while
   * GitHub has yet to answer. Until GitHub has named the repository, what Lo saved is looked for by
   * the name its link gave.
   */
  #startLocal({ fetch = true }: { fetch?: boolean } = {}): void {
    const base = this.#base;
    const repository = this.#repository ?? (base?.said ? undefined : this.pull.repo);
    const latest = this.#latest;
    const acting = this.#acting;
    if (!this.#started || this.#closed) return;
    if (!repository || !base || latest === undefined || this.#shown === undefined || !acting)
      return;
    let refs: PullRequestRefs;
    try {
      refs = {
        number: this.pull.number,
        head: parseOid(latest),
        baseBranch: base.branch,
        base: parseOid(base.sha),
      };
    } catch (error) {
      this.#options.log(`GitHub named a commit Lo can't use: ${describe(error)}`);
      return;
    }
    // Git follows no redirect from a name the repository had before: a clone by it fetches nothing.
    if (this.#localOf?.key !== repository.key) {
      // What it already has is read meanwhile.
      if (this.#before === undefined && this.#local?.state.kind === 'ready') {
        this.#before = this.#local;
      } else if (this.#local) this.#leave(this.#local);
      this.#local = undefined;
    }
    if (!this.#local) {
      const { github, git, log } = this.#options;
      this.#localOf = repository;
      this.#local = new LocalCopy({
        git,
        repository: { owner: repository.owner, name: repository.name },
        number: this.pull.number,
        run: this.#options.run !== undefined,
        // Read as each fetch starts, so it's the account's the tab acts as then, and a renewed token
        // is the one git signs in with.
        token: async () => {
          const now = this.#acting;
          if (now?.kind !== 'account') return undefined;
          return (await github.client(now.login)).token?.expose();
        },
        held: () => this.#active,
        changed: () => this.#localChanged(),
        log,
      });
    }
    this.#local.want(refs, { fetch });
    this.#showLocal();
    this.#takeAnswer();
  }

  /**
   * The local copy as the tab shows it. A stack's layer whose own changes start where its diff does
   * isn't offered another start as its base branch changes, as when the layer below was squashed
   * into the branch it's on now.
   */
  #localState(): LocalState {
    const state = this.#copyState();
    if (state.kind !== 'ready' || state.mergeBase !== this.#ownStart) return state;
    const { newStart: _, ...started } = state;
    return started;
  }

  /** The state of the local copy read now. */
  #copyState(): LocalState {
    const was = this.#before?.state;
    if (was?.kind === 'ready') {
      const { kind } = this.#local?.state ?? { kind: 'waiting' };
      return { ...was, offline: was.offline || kind === 'retrying' || kind === 'failed' };
    }
    if (this.#local) return this.#local.state;
    const { status } = this.#options.git;
    if (status !== undefined && status.status !== 'found') {
      return { kind: 'noGit', git: troubleOf(status) };
    }
    return { kind: 'waiting' };
  }

  #connection(): Connection {
    const acting = this.#acting;
    const poller = this.#poller;
    if (acting?.kind === 'account' && poller) {
      const status = poller.status();
      const since = status.offline?.since;
      const blip = since !== undefined && !this.#lasted(since);
      const connection = connectionOf(
        acting.login,
        blip ? { ...status, offline: undefined } : status,
      );
      const failing = this.#failing?.said;
      const worse = connection.kind !== 'live' && connection.kind !== 'limitLow';
      return failing && !worse ? failing : connection;
    }
    const since = this.#anonymousOfflineSince;
    if (this.#anonymousConnection.kind === 'offline' && since !== undefined) {
      if (!this.#lasted(since)) return { kind: 'live' };
    }
    return this.#anonymousConnection;
  }

  /** GitHub answered a read, if not with the pull request: it's in reach. */
  #answered(): void {
    this.#anonymousConnection = { kind: 'live' };
    this.#anonymousOfflineSince = undefined;
  }

  /**
   * Whether the tab's failure is GitHub out of reach, with nothing kept to show, for less time than
   * its chip waits to say so: until then the tab stays on its loading view.
   */
  #blip(): boolean {
    const since = this.#anonymousOfflineSince;
    if (this.#outOfReach === undefined || this.#problem !== this.#outOfReach) return false;
    return since !== undefined && !this.#lasted(since);
  }

  /**
   * Whether GitHub has been out of reach long enough, since `since`, to say so, or a refresh the
   * reader asked for has found it so since. Until it has, the tab says it again once it has.
   */
  #lasted(since: number): boolean {
    if (since <= this.#foundOut) return true;
    const after = this.#options.offlineAfter ?? OFFLINE_AFTER;
    const left = since + after - Date.now();
    if (left <= 0) return true;
    if (this.#offlineTimer === undefined && !this.#closed) {
      this.#offlineTimer = setTimeout(() => {
        this.#offlineTimer = undefined;
        this.#publish();
      }, left + 1);
    }
    return false;
  }

  /** Whether GitHub has the diff start elsewhere than it does, until the window takes that. */
  #moved(): boolean {
    const local = this.#local;
    if (!local || (this.#answer && !(this.#answer.chosen && local.answered))) return false;
    return local.moved || (this.#before !== undefined && local.state.kind === 'ready');
  }

  #view(): PullView {
    const latest = this.#latest;
    const shown = this.#shown;
    const connection = this.#connection();
    // Out of reach for less time than the chip waits, the tab is still loading, between reads too.
    const blip = this.#blip();
    const problem = blip ? null : (this.#problem ?? null);
    // Only while what's shown may be out of date, so a read that confirms it changes nothing sent.
    const stale = connection.kind !== 'live' && connection.kind !== 'limitLow';
    const checked = this.#savedAt;
    const newStart = this.#newStart();
    return {
      id: this.id,
      loading:
        (this.#opening !== undefined || blip) && this.#header === undefined && problem === null,
      acting: this.#acting ?? null,
      ...(this.#reading ? { reading: true as const } : {}),
      header: this.#header ?? null,
      connection,
      problem,
      shown: shown ?? null,
      newer: latest !== undefined && shown !== undefined && latest !== shown ? latest : null,
      ...(newStart === undefined ? {} : { newStart }),
      ...(this.#moved() ? { moved: true as const } : {}),
      ...((stale || problem?.kind === 'failed') && checked !== undefined
        ? { checked: Math.round(checked) }
        : {}),
    };
  }

  #publish(): void {
    if (this.#closed) return;
    const view = this.#view();
    const said = JSON.stringify(view);
    if (said !== this.#saidPull) {
      this.#saidPull = said;
      this.#options.publish.pull(view);
    }
    this.#publishLocal();
  }

  #publishLocal(): void {
    if (this.#closed) return;
    const local = { id: this.id, state: this.#localState() };
    const said = JSON.stringify(local);
    if (said !== this.#saidLocal) {
      this.#saidLocal = said;
      this.#options.publish.local(local);
    }
    this.#tellInfo();
  }
}

/** The head `summary` has, and its base. */
function revisionOf({ head, base }: PullSummary): Revision {
  return { head: head.sha, base: { branch: base.ref, sha: base.sha } };
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Waits for `promise`, if any, to settle, whichever way. */
async function settled(promise: Promise<unknown> | undefined): Promise<void> {
  await promise?.then(
    () => undefined,
    () => undefined,
  );
}
