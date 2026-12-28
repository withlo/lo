// A view's timeline in main: read through the account's poller the first time the window asks for
// it, as its tab comes on screen, with what goes beside its description, and kept current from then
// on, as the poller reads them again after the pull request changes. Until the reader waits on it,
// as they do once it's on screen, the first reads go behind what is, and from then on ahead of
// polls. A long timeline's newest page is drawn while its older pages are read: the push history its
// rows split pushes by goes right after that page, ahead of the older ones. Switched to another
// account, a tab keeps the timeline it has until that account's is read. A tab that acts as nobody,
// or a run of a stack's layers, reads neither. Nothing here calls Electron.

import {
  causeOf,
  GithubError,
  PULL_REQUEST_SIDEBAR,
  PullRef,
  saidBy,
  TIMELINE,
  type Cached,
  type Poller,
  type PollEvent,
  type PollStatus,
  type PullRequestSidebar,
  type PullRequestTimeline,
  type ReadPriority,
} from '@lo/github';

import { detailsOf, githubCause, type Cause } from '../../../ipc/cause.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import type { SidebarView, TimelineView } from '../contract.ts';

/**
 * What the timeline uses of an account's poller: its two reads, its events, reading again and when,
 * and how polling is going.
 */
export interface TimelinePoller extends Pick<
  Poller,
  'timeline' | 'pullRequestSidebar' | 'pushHistory' | 'look' | 'onEvent' | 'onChange' | 'status'
> {
  readAfresh(pull: PullRef, kind: { readonly name: string }): unknown;
  readRetryAt(pull: PullRef, kind: { readonly name: string }): number | undefined;
  cachedRead(pull: PullRef, kind: typeof TIMELINE): Cached<PullRequestTimeline> | undefined;
  cachedRead(
    pull: PullRef,
    kind: typeof PULL_REQUEST_SIDEBAR,
  ): Cached<PullRequestSidebar> | undefined;
}

export interface TimelineTabOptions {
  readonly id: string;
  /** The poller of each account, as the accounts feature provides it. */
  readonly github: { poller(login: string): Promise<TimelinePoller> };
  /** The view on screen, as the tab feature has it: the reader waits on its first read. */
  readonly onScreen: () => string | undefined;
  /** Reads the description's HTML, for the timeline to draw it from as it comes. */
  readonly describe: () => Promise<void>;
  /** Sends the timeline and what goes beside it to the window, each time they change. */
  readonly publish: {
    timeline(view: TimelineView): void;
    sidebar(view: SidebarView): void;
  };
  readonly log: (line: string) => void;
  /** How long Try again waits for the read it asked for to answer, in ms: 20 s by default. */
  readonly readWait?: number | undefined;
}

/** How long Try again waits for its read, by default: as long as a merge waits for its facts. */
const READ_WAIT = 20_000;

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Why reading the timeline failed, and what GitHub or the system said, for Details. */
interface Problem {
  readonly cause: Cause;
  readonly details: string | undefined;
}

/**
 * Why reading `pull`'s timeline as `login` failed: GitHub's cause, which the window words, and what
 * GitHub or the system said.
 */
function problemOf(error: unknown, pull: PullRef, login: string | undefined): Problem {
  return {
    cause: githubCause(causeOf(error, { login, owner: pull.repo.owner })),
    details: detailsOf(saidBy(error)),
  };
}

/**
 * Whether the poller reads nothing now: GitHub can't be reached, the rate limit holds every read,
 * or the account is signed out. A read asked for then gets no answer until that's over.
 */
function stalled(status: PollStatus): boolean {
  return status.signedOut || status.offline !== undefined || status.rateLimit.kind === 'paused';
}

/** Why a timeline that was never read can't be, and when the poller tries again, if it says. */
interface Failure extends Problem {
  readonly retryAt: number | undefined;
  /** Whether the poller reads nothing now, so nothing here can try again. */
  readonly stalled: boolean;
}

/**
 * `timeline` without what was the account's own that read it: its pending review, and what it
 * could do to its comments.
 */
function withoutYours(timeline: PullRequestTimeline): PullRequestTimeline {
  const items = timeline.items.flatMap((entry) => {
    const { item } = entry;
    if (item.kind === 'review' && item.review.state === 'PENDING') return [];
    if (item.kind !== 'comment') return [entry];
    const comment = { ...item.comment, viewerCanUpdate: false, viewerCanDelete: false };
    return [{ ...entry, item: { ...item, comment } }];
  });
  return { ...timeline, items };
}

export class TimelineTab {
  readonly id: string;
  readonly #options: TimelineTabOptions;
  #info: PullTabInfo | undefined;
  #pull: PullRef | undefined;
  #login: string | undefined;
  /** Whether the window has asked for the timeline, which reads it. */
  #asked = false;
  /** Whether the reader waits on it while the tab is on screen: not while another view is. */
  #waited = false;
  /** Whether it has been on screen: until then the reader may never come to it. */
  #shown = false;
  /** Whether the description's HTML has been asked for ahead of the timeline. */
  #described = false;
  #poller: TimelinePoller | undefined;
  #unsubscribe: (() => void) | undefined;
  #timeline: PullRequestTimeline | undefined;
  /** Whether it puts right the first one read, so nothing it adds to that is news. */
  #amends = false;
  /**
   * What has come of a first read of more than a page, while its older pages are read: its newest
   * page, which the window draws until the whole timeline replaces it.
   */
  #newest: PullRequestTimeline | undefined;
  #sidebar: PullRequestSidebar | undefined;
  /** What another account read, which the tab acted as before, until this one's reads answer. */
  #carried: { timeline?: PullRequestTimeline; sidebar?: PullRequestSidebar } = {};
  #problem: Problem | undefined;
  /** What waits for the timeline's next read to answer, as Try again does. */
  #waiting: (() => void)[] = [];
  /** What the window was last told of a failure, so a change in polling says only what's new. */
  #told = '';
  /** Whether the first read has answered, from the cache or GitHub: a failure counts after it. */
  #landed = false;
  #closed = false;

  constructor(options: TimelineTabOptions) {
    this.id = options.id;
    this.#options = options;
  }

  /** The timeline as main has it now, as the window gets it. */
  timeline(): TimelineView {
    const failure = this.#failure();
    const status = this.#status(failure);
    return {
      id: this.id,
      status,
      timeline:
        this.#timeline ??
        this.#carried.timeline ??
        (status === 'loading' ? this.#newest : undefined) ??
        null,
      cause: failure?.cause ?? null,
      details: failure?.details ?? null,
      retryAt: failure?.retryAt ?? null,
      stalled: failure?.stalled ?? false,
      ...(this.#amends && { amends: true }),
    };
  }

  /**
   * Why the timeline can't be read, while nothing has been: GitHub can't be reached now, as the
   * poller says, or the read failed; with when the poller tries again, where it says. While the
   * poller is stalled, the tab's banner says the wait and has its own Try again, so this says
   * neither: it's `stalled`, with no time.
   */
  #failure(): Failure | undefined {
    if (
      this.#timeline ||
      this.#carried.timeline ||
      this.#info?.run ||
      this.#info?.acting?.kind === 'anonymous'
    ) {
      return undefined;
    }
    const poller = this.#poller;
    const status = poller?.status();
    const pull = this.#pull;
    const stall = status !== undefined && stalled(status);
    // A tab that opens offline shows what it saved, once it's read that: nothing fails before.
    if (status?.offline && this.#landed) {
      return {
        cause: githubCause(status.offline.cause),
        details: detailsOf(status.offline.error),
        retryAt: undefined,
        stalled: true,
      };
    }
    if (!this.#problem) return undefined;
    const at = stall || !pull ? undefined : poller?.readRetryAt(pull, TIMELINE);
    return { ...this.#problem, retryAt: at, stalled: stall };
  }

  /** What goes beside the description, as main has it now. */
  sidebar(): SidebarView {
    return { id: this.id, sidebar: this.#sidebar ?? this.#carried.sidebar ?? null };
  }

  /**
   * Follows the tab as it is now: another pull request or account reads anew, once shown, keeping
   * what it has when the tab is switched to another account.
   */
  update(info: PullTabInfo): void {
    if (this.#closed) return;
    const before = this.#info;
    this.#info = info;
    const pull = new PullRef(info.repository.owner, info.repository.name, info.number);
    const login = info.acting?.kind === 'account' && !info.run ? info.acting.login : undefined;
    const moved =
      this.#pull?.key !== pull.key || this.#login?.toLowerCase() !== login?.toLowerCase();
    if (moved) {
      const same = this.#pull?.key === pull.key;
      const switched = same && this.#login !== undefined && login !== undefined;
      const carried = switched ? this.#carries() : {};
      this.#reset();
      this.#carried = carried;
      this.#pull = pull;
      this.#login = login;
      if (this.#asked && login !== undefined) void this.#watch(pull, login);
    }
    if (moved || before?.acting?.kind !== info.acting?.kind || before?.run !== info.run) {
      this.#publish();
    }
    this.#describe();
  }

  /**
   * The window asks for the timeline: it's read, the first time, and what main has now is the
   * answer. Once the reader waits on it (`waited`), what's still to be read goes sooner, and what
   * failed is read again at once.
   */
  show(waited: boolean): { timeline: TimelineView; sidebar: SidebarView } {
    const pull = this.#pull;
    const login = this.#login;
    const sooner = waited && !this.#waited;
    this.#waited ||= waited;
    if (!this.#closed && pull && login !== undefined) {
      if (!this.#asked) void this.#watch(pull, login);
      else if (waited) {
        this.#readFailed(pull, login);
        if (sooner && this.#poller) this.#hasten(this.#poller, pull, login);
      }
    }
    this.#asked = true;
    return { timeline: this.timeline(), sidebar: this.sidebar() };
  }

  /** The timeline is on screen, asked for before: its description's HTML is read beside it. */
  shown(): void {
    this.#shown = true;
    this.#describe();
  }

  /**
   * Has the description's HTML read beside a first timeline, while nothing of that is in, once it's
   * on screen and GitHub has said that the pull request is there.
   */
  #describe(): void {
    if (this.#described || !this.#shown || !this.#poller) return;
    if (this.#timeline ?? this.#newest ?? this.#carried.timeline) return;
    if (this.#info?.state === undefined) return;
    this.#described = true;
    this.#options.describe().catch((error: unknown) => {
      this.#options.log(`reading the description's HTML: ${describe(error)}`);
    });
  }

  /**
   * Reads again at once what failed before the reader came to it, whatever wait its failures set, so
   * it loads as they come rather than say why it failed. While the poller is stalled nothing would
   * come of it, and what's said of that stays.
   */
  #readFailed(pull: PullRef, login: string): void {
    const poller = this.#poller;
    if (poller) {
      if (stalled(poller.status())) return;
      if (poller.readRetryAt(pull, PULL_REQUEST_SIDEBAR) !== undefined) {
        poller.readAfresh(pull, PULL_REQUEST_SIDEBAR);
      }
      if (!this.#problem || poller.readAfresh(pull, TIMELINE) === undefined) return;
    } else {
      // The account's poller couldn't be had: it's asked for again. One on its way reads it all.
      if (!this.#problem) return;
      void this.#watch(pull, login);
    }
    this.#problem = undefined;
    this.#publishTimeline();
  }

  close(): void {
    this.#closed = true;
    this.#reset();
  }

  /**
   * Reads the timeline again at once, after it failed, whatever wait its failures set, and settles
   * once that read has answered, however it went. A failure of the network, the token or the rate
   * limit sends no answer, and nothing is read while the poller is stalled, so it also settles once
   * the poller stalls, and after `readWait` at most: what the view says of the failure then stays.
   */
  async retry(): Promise<void> {
    const pull = this.#pull;
    const login = this.#login;
    if (this.#closed || !this.#asked || !pull || login === undefined) return;
    const poller = this.#poller;
    // The account's poller couldn't be had: it's asked for again.
    if (!poller) {
      await this.#watch(pull, login);
      return;
    }
    if (stalled(poller.status())) return;
    await new Promise<void>((resolve) => {
      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        stop();
        this.#waiting = this.#waiting.filter((each) => each !== settle);
        resolve();
      };
      const timer = setTimeout(settle, this.#options.readWait ?? READ_WAIT);
      const stop = poller.onChange(() => {
        if (stalled(poller.status())) settle();
      });
      this.#waiting.push(settle);
      if (poller.readAfresh(pull, TIMELINE) === undefined) settle();
    });
  }

  /** The timeline's read has answered: what waited on it hears. */
  #answered(): void {
    for (const settle of this.#waiting.splice(0)) settle();
  }

  /**
   * Tells the window of a change in how polling goes, such as GitHub becoming unreachable, or the
   * time a failed read is tried again, while nothing has been read: nothing when its failure says
   * the same.
   */
  #restate(): void {
    if (this.#closed || this.#timeline) return;
    const view = this.timeline();
    const told = JSON.stringify([
      view.status,
      view.cause,
      view.details,
      view.retryAt,
      view.stalled,
    ]);
    if (told === this.#told) return;
    this.#publishTimeline();
  }

  #status(failure: Failure | undefined): TimelineView['status'] {
    const info = this.#info;
    if (info?.run) return 'run';
    if (info?.acting?.kind === 'anonymous') return 'signIn';
    if (this.#timeline || this.#carried.timeline) return 'ready';
    return failure === undefined ? 'loading' : 'failed';
  }

  #reset(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    this.#poller = undefined;
    this.#described = false;
    this.#timeline = undefined;
    this.#amends = false;
    this.#newest = undefined;
    this.#sidebar = undefined;
    this.#carried = {};
    this.#problem = undefined;
    this.#landed = false;
    this.#answered();
  }

  /** What a tab switched to another account keeps until that account's reads answer. */
  #carries(): { timeline?: PullRequestTimeline; sidebar?: PullRequestSidebar } {
    const timeline = this.#timeline ?? this.#carried.timeline;
    const sidebar = this.#sidebar ?? this.#carried.sidebar;
    return {
      ...(timeline && { timeline: withoutYours(timeline) }),
      ...(sidebar && { sidebar }),
    };
  }

  async #watch(pull: PullRef, login: string): Promise<void> {
    let poller: TimelinePoller;
    try {
      poller = await this.#options.github.poller(login);
    } catch (error) {
      if (!this.#current(pull, login)) return;
      this.#options.log(`reading the timeline as ${login}: ${describe(error)}`);
      this.#fail(problemOf(error, pull, login));
      return;
    }
    if (!this.#current(pull, login) || this.#poller) return;
    this.#poller = poller;
    const events = poller.onEvent((event) => this.#heard(poller, pull, event));
    const changes = poller.onChange(() => this.#restate());
    this.#unsubscribe = () => {
      events();
      changes();
    };
    this.#restate();
    // While the reader waits on the first reads, with the tab on screen, they go ahead of the rest in
    // the account's queue.
    const waiting = (): ReadPriority =>
      this.#waited && this.#onScreen(pull, login) ? 'foreground' : 'background';
    if (this.#waited) this.#hasten(poller, pull, login);
    const reading = Promise.allSettled([
      poller.timeline(pull, waiting, (newest) => this.#took(poller, pull, login, newest)),
      poller.pullRequestSidebar(pull, waiting),
    ]);
    this.#describe();
    const reads = await reading;
    if (this.#poller !== poller || !this.#current(pull, login)) return;
    this.#landed = true;
    const [timeline, sidebar] = reads;
    if (timeline.status === 'rejected') {
      this.#options.log(`reading the timeline: ${describe(timeline.reason)}`);
      if (!this.#timeline) this.#fail(problemOf(timeline.reason, pull, login));
    } else if (timeline.value && !this.#timeline) {
      this.#timeline = timeline.value.value;
      this.#newest = undefined;
      this.#publishTimeline();
    }
    if (sidebar.status === 'rejected') {
      this.#options.log(`reading what goes beside the description: ${describe(sidebar.reason)}`);
    } else if (sidebar.value && !this.#sidebar) {
      this.#sidebar = sidebar.value.value;
      this.#publishSidebar();
    }
    // With nothing saved to show, what polling says now counts.
    this.#restate();
  }

  /**
   * The reader waits on the timeline: the first reads go now if they may. The rows split pushes
   * where a revision ends, so the push history the revisions feature reads goes sooner too once the
   * rows can draw: as soon as the timeline's newest page is in, ahead of its older pages. Before the
   * reader waits, it goes as that feature reads it, for what's on screen.
   */
  #hasten(poller: TimelinePoller, pull: PullRef, login: string): void {
    const after = (): ReadPriority => {
      if (!this.#onScreen(pull, login)) return 'background';
      return (this.#timeline ?? this.#newest) ? 'foreground' : 'next';
    };
    poller.pushHistory(pull, after).catch((error: unknown) => {
      this.#options.log(`reading the push history: ${describe(error)}`);
    });
    poller.look();
  }

  /**
   * The newest page of a first read of more than a page came, ahead of the older ones: it's drawn
   * while they're read, unless the timeline is already in.
   */
  #took(poller: TimelinePoller, pull: PullRef, login: string, newest: PullRequestTimeline): void {
    if (this.#poller !== poller || !this.#current(pull, login) || this.#timeline) return;
    this.#newest = newest;
    this.#publishTimeline();
  }

  /** Whether the tab still shows `pull` as `login`. */
  #current(pull: PullRef, login: string): boolean {
    return !this.#closed && this.#pull?.key === pull.key && this.#login === login;
  }

  /** Whether the tab is on screen, still showing `pull` as `login`. */
  #onScreen(pull: PullRef, login: string): boolean {
    return this.#current(pull, login) && this.#options.onScreen() === this.id;
  }

  #heard(poller: TimelinePoller, pull: PullRef, event: PollEvent): void {
    if (this.#poller !== poller || this.#closed) return;
    switch (event.kind) {
      case 'read':
      case 'confirmed':
        if (!event.pull.equals(pull)) return;
        if (event.name === TIMELINE.name) {
          const cached = poller.cachedRead(pull, TIMELINE);
          // GitHub giving the same timeline again changes nothing, unless a failure showed.
          if (cached && (cached.value !== this.#timeline || this.#problem !== undefined)) {
            this.#timeline = cached.value;
            this.#amends = event.kind === 'read' && event.amends === true;
            this.#newest = undefined;
            this.#problem = undefined;
            this.#publishTimeline();
          }
          this.#answered();
        } else if (event.name === PULL_REQUEST_SIDEBAR.name) {
          const cached = poller.cachedRead(pull, PULL_REQUEST_SIDEBAR);
          if (!cached || cached.value === this.#sidebar) return;
          this.#sidebar = cached.value;
          this.#publishSidebar();
        }
        return;
      case 'readFailed':
        if (!event.pull.equals(pull)) return;
        if (event.name === TIMELINE.name) {
          const error = new GithubError(event.error);
          this.#options.log(`reading the timeline: ${error.message}`);
          if (!this.#timeline) this.#fail(problemOf(error, pull, this.#login));
          this.#answered();
        } else if (event.name === PULL_REQUEST_SIDEBAR.name) {
          this.#options.log(
            `reading what goes beside the description: ${new GithubError(event.error).message}`,
          );
        }
        return;
      case 'summary':
      case 'check':
      case 'details':
      case 'openPullRequests':
      case 'trunkRules':
      case 'failed':
      case 'recovered':
        return;
      default:
        event satisfies never;
    }
  }

  /** Reading the timeline failed, with nothing read before, as `problem` says. */
  #fail(problem: Problem): void {
    this.#problem = problem;
    this.#publishTimeline();
  }

  #publish(): void {
    this.#publishTimeline();
    this.#publishSidebar();
  }

  #publishTimeline(): void {
    const view = this.timeline();
    this.#told = JSON.stringify([
      view.status,
      view.cause,
      view.details,
      view.retryAt,
      view.stalled,
    ]);
    this.#options.publish.timeline(view);
  }

  #publishSidebar(): void {
    this.#options.publish.sidebar(this.sidebar());
  }
}
