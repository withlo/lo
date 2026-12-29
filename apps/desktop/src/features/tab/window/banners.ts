// What a pull request's tab says of itself, in the design's words, and where each thing is said,
// once: a tab that can't show its pull request says why in place of its view; how it stands with
// GitHub is the header's chip and its details; its local copy is its status bar item and its
// details; and a change to the pull request, a newer push, is its banner. Nothing here draws
// anything.

import { clock as timeOfDay } from '@lo/ui';

import {
  chipLabel,
  explain,
  gitWords,
  offlineLabel,
  REMEDY_LABELS,
  remedyOf,
} from '../../../window/explain.ts';
import type { Connection, FetchFailure, LocalState, PullView } from '../contract.ts';

/** What a button the tab offers does. */
export type BannerDo =
  | { kind: 'retry' }
  | { kind: 'reload' }
  /** Draws all of the view again, where it's drawn without some of it. */
  | { kind: 'whole' }
  /** Clears Lo's cache of local copies, then tries again. */
  | { kind: 'clearCache' }
  | { kind: 'choose'; login: string }
  /** Opens the menu of the accounts the tab's repository may act as. */
  | { kind: 'accounts' }
  /**
   * Signs in with GitHub: for a pull request none can see, adding an account to those listed, or
   * `again`, for an account GitHub signed out.
   */
  | { kind: 'signIn'; again?: true }
  /** Closes the tab. */
  | { kind: 'close' }
  /** Opens a page on github.com: GitHub's own link to fix a problem. */
  | { kind: 'link'; url: string }
  /** Shows another layer of the tab's stack: the pull request the tab opened on. */
  | { kind: 'layer'; number: number };

/** Something the tab says, in one shape wherever it shows: a banner, a view, an item's details. */
export interface BannerSpec {
  /** Which it is, so it keeps its place as it changes. */
  readonly id: string;
  readonly tone: 'info' | 'warn' | 'danger';
  readonly title: string;
  readonly detail?: string | undefined;
  /**
   * What to run, after the line, each as code with Copy: the commands that install Git, and the
   * page that lists newer packages, which Lo shows to copy since it opens no page off GitHub.
   */
  readonly commands?: readonly string[] | undefined;
  /** When Lo tries again by itself, which the line counts down to after the detail. */
  readonly retryAt?: number | undefined;
  /** What GitHub or Git said, as it came, for Details: never in the title or the line. */
  readonly details?: string | undefined;
  /** The first is the one thing to do about it; a failed view offers the rest beside it. */
  readonly actions: readonly { readonly label: string; readonly do: BannerDo }[];
}

/** The pull request a tab shows: by its repository and number. */
export interface Shown {
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
}

/** How times read: the clock, and how long until or since. */
export interface Clock {
  readonly now: number;
  /** "14:02". */
  time(at: number): string;
}

/** A clock in the system's locale. */
export function systemClock(now: number): Clock {
  return { now, time: timeOfDay };
}

/** "abc1234": a commit by the start of its ID. */
export function short(oid: string): string {
  return oid.slice(0, 7);
}

const retry = { label: 'Try again', do: { kind: 'retry' } } as const;
const tryNow = { label: 'Try now', do: { kind: 'retry' } } as const;

/** What a remedy's button does: signs in, adding an account, or again, for one signed out. */
function signInOf(remedy: 'signIn' | 'addAccount' | 'signInAgain'): BannerDo {
  return remedy === 'signInAgain' ? { kind: 'signIn', again: true } : { kind: 'signIn' };
}

/**
 * Why a tab can't show its pull request, which takes the place of its view, or nothing while it
 * can: GitHub has no such pull request or won't show it, an organization blocks the account, or
 * reading it failed. `own` is the pull request the tab opened on, when the view on screen is
 * another layer of its stack, which a layer that can't be opened, such as one deleted since the tab
 * showed it, offers to go back to. `others`, another account may see what the one it acts as can't:
 * it offers to choose one, where it would add one. Several accounts that could see it are a choice,
 * not a failure: see {@link accountChoice}.
 */
export function failureOf(
  view: PullView | undefined,
  shown: Shown,
  own?: number,
  others = false,
): BannerSpec | undefined {
  const repository = `${shown.owner}/${shown.repo}`;
  const title = `Can’t open #${shown.number}`;
  const problem = view?.problem;
  switch (problem?.kind) {
    case 'notFound': {
      if (problem.issue === true) {
        const issue = `https://github.com/${repository}/issues/${shown.number}`;
        return {
          id: 'issue',
          tone: 'info',
          title: `#${shown.number} is an issue`,
          actions: [
            { label: 'Open on GitHub', do: { kind: 'link', url: issue } },
            { label: 'Close tab', do: { kind: 'close' } },
          ],
        };
      }
      // Missing, or hidden from whoever asked: signing in may show it, and GitHub's page says
      // which; or the tab can go.
      const remedy = remedyOf(problem.cause);
      const signIn =
        others && hiddenFrom(view) !== undefined
          ? [{ label: 'Choose account…', do: { kind: 'accounts' } as const }]
          : remedy === 'signIn' || remedy === 'addAccount' || remedy === 'signInAgain'
            ? [{ label: REMEDY_LABELS[remedy], do: signInOf(remedy) }]
            : [];
      const page = `https://github.com/${repository}/pull/${shown.number}`;
      return {
        id: 'notFound',
        tone: 'danger',
        title,
        detail: explain(problem.cause),
        details: problem.details,
        actions:
          own === undefined
            ? [
                ...signIn,
                { label: 'Open on GitHub', do: { kind: 'link', url: page } },
                { label: 'Close tab', do: { kind: 'close' } },
              ]
            : [{ label: `Show #${own}`, do: { kind: 'layer', number: own } }],
      };
    }
    case 'blocked':
      return {
        id: 'blocked',
        tone: 'danger',
        title,
        detail: explain(problem.cause),
        details: problem.details,
        actions: [
          ...problem.links.map((link) => ({
            label: link.label,
            do: { kind: 'link', url: link.url } as const,
          })),
          retry,
        ],
      };
    case 'failed': {
      // What it offers follows the cause: a sign-in, or nothing while the rate limit holds, whose
      // reset time the reason says, unless the tab reads as nobody, whom a sign-in reads past it;
      // else Try again, or Try now while Lo waits to.
      const limited = problem.cause.kind === 'rateLimit' && view?.acting?.kind === 'anonymous';
      const remedy = limited ? 'signIn' : remedyOf(problem.cause);
      const at = remedy === 'tryAgain' ? problem.retryAt : null;
      return {
        id: 'failed',
        tone: 'danger',
        title,
        detail: explain(problem.cause),
        retryAt: at ?? undefined,
        details: problem.details,
        actions:
          remedy === 'none'
            ? []
            : remedy === 'tryAgain'
              ? [at === null ? retry : tryNow]
              : [{ label: REMEDY_LABELS[remedy], do: signInOf(remedy) }],
      };
    }
    case 'ask':
    case undefined:
      return undefined;
    default:
      problem satisfies never;
      return undefined;
  }
}

/**
 * Why nothing of a pull request is drawn that could be: the window stopped on it each time it was.
 * `own` is the pull request the tab opened on, as {@link failureOf} has it.
 */
export function stoppedOn({ owner, repo, number }: Shown, own?: number): BannerSpec {
  const page = `https://github.com/${owner}/${repo}/pull/${number}`;
  return {
    id: 'stopped',
    tone: 'danger',
    title: `Can’t open #${number}`,
    detail: 'Lo’s window stopped on it three times in a row.',
    actions: [
      { label: 'Try again', do: { kind: 'whole' } },
      { label: 'Open on GitHub', do: { kind: 'link', url: page } },
      own === undefined
        ? { label: 'Close tab', do: { kind: 'close' } }
        : { label: `Show #${own}`, do: { kind: 'layer', number: own } },
    ],
  };
}

/** The banner of a view drawn without its posts' pictures and videos, since the window stopped on it. */
export const NO_PICTURES: BannerSpec = {
  id: 'pictures',
  tone: 'warn',
  title: 'Lo’s window stopped twice here, so pictures and videos are links',
  actions: [{ label: 'Show pictures', do: { kind: 'whole' } }],
};

/** The account a tab acts as, where it can't show its pull request since GitHub hides it from it. */
export function hiddenFrom(view: PullView | undefined): string | undefined {
  const problem = view?.problem;
  return problem?.kind === 'notFound' && problem.issue !== true && problem.cause.kind === 'hidden'
    ? problem.cause.login
    : undefined;
}

/**
 * Whether a tab can't show its pull request now, so why, or the account to open it as, takes its
 * view's place, and what's around the view has nothing to act on.
 */
export function blocked(view: PullView | undefined): boolean {
  const problem = view?.problem;
  if (problem === null || problem === undefined) return false;
  // A read that failed after the view was drawn leaves it as it was: the header's chip says why.
  return problem.kind !== 'failed' || view?.shown === null;
}

/** Which account to open a pull request as, when more than one can see it and none was chosen. */
export interface AccountChoice {
  readonly title: string;
  readonly line: string;
  readonly logins: readonly string[];
}

/** What the header's chip calls a read that failed, where its cause has no name of its own. */
export const GITHUB_ERROR = 'GitHub error';

/** The choice of account a tab waits on, which takes the place of its view, or nothing. */
export function accountChoice(view: PullView | undefined, shown: Shown): AccountChoice | undefined {
  if (view?.problem?.kind !== 'ask') return undefined;
  const { logins } = view.problem;
  return {
    title: `Choose an account for #${shown.number}`,
    line: `The choice is remembered for every ${shown.owner} repo.`,
    logins,
  };
}

/** How a tab stands with GitHub, when it isn't as usual: the header's chip, and its details. */
export interface ConnectionNote {
  /**
   * What's wrong, which picks the chip's icon: no connection to GitHub (`offline`), or one GitHub
   * didn't answer in time or answers with errors (`failed`), as for a read that failed.
   */
  readonly kind: 'signedOut' | 'rateLimited' | 'offline' | 'failed';
  readonly tone: 'warn' | 'danger';
  /** The chip's one or two words: "Offline". */
  readonly label: string;
  /**
   * Its details' line, from the guide's causes: "GitHub’s rate limit resets at 14:05." Nothing
   * where the cause isn't known.
   */
  readonly line: string | undefined;
  /** When Lo tries again by itself, which the line counts down to. */
  readonly retryAt?: number | undefined;
  /** What GitHub or the network said, as it came, for Details. */
  readonly details?: string | undefined;
  /** The one thing to do about it, if there's anything. */
  readonly action?: { readonly label: string; readonly do: BannerDo } | undefined;
}

/**
 * How the tab stands with GitHub, for the header's chip, or nothing while all is well. The rate
 * limit running low is the status bar's to say, since it changes nothing on screen.
 */
export function connectionNote(
  connection: Connection | undefined,
  clock: Clock,
): ConnectionNote | undefined {
  switch (connection?.kind) {
    case 'signedOut':
      return {
        kind: 'signedOut',
        tone: 'danger',
        label: 'Signed out',
        line: `${connection.login} is signed out.`,
        action: { label: 'Sign in again', do: { kind: 'signIn', again: true } },
      };
    case 'rateLimited':
      // One wording, whoever the limit is for, and whether GitHub asked Lo to slow down.
      return {
        kind: 'rateLimited',
        tone: 'warn',
        label: 'Rate limit reached',
        line: `GitHub’s rate limit resets at ${clock.time(connection.until)}.`,
      };
    case 'offline': {
      // GitHub gave no answer, worded by why: only what "Offline" names has its icon.
      const { cause } = connection;
      const label = offlineLabel(cause);
      return {
        kind: label === 'Offline' ? 'offline' : 'failed',
        tone: 'warn',
        label,
        line: explain(cause),
        retryAt: connection.retryAt ?? undefined,
        details: connection.error === '' ? undefined : connection.error,
        action: connection.retryAt === null ? retry : tryNow,
      };
    }
    case 'failing':
      return {
        kind: 'failed',
        tone: 'warn',
        label: chipLabel(connection.cause, GITHUB_ERROR),
        line: explain(connection.cause),
        details: connection.error === '' ? undefined : connection.error,
        action: retry,
      };
    case 'live':
    case 'limitLow':
    case undefined:
      return undefined;
    default:
      connection satisfies never;
      return undefined;
  }
}

/**
 * Why nothing is sent from a view now, in a few words, as a dimmed control's reason, or nothing
 * while it's as usual: GitHub gives it no answer, as the header's chip calls why ("Offline", "No
 * response"); or it isn't read yet as the account its repository was switched to: "Reading as
 * elle-kzn…", or, once that read failed, as the chip calls why.
 */
export function sendsOff(view: PullView | undefined): string | undefined {
  if (view?.connection.kind === 'offline') return offlineLabel(view.connection.cause);
  if (view?.reading !== true || view.acting?.kind !== 'account') return undefined;
  const { problem } = view;
  if (problem?.kind === 'failed') return chipLabel(problem.cause, GITHUB_ERROR);
  const note = connectionNote(view.connection, systemClock(0));
  return note?.label ?? `Reading as ${view.acting.login}…`;
}

/** The local copy, as its status bar item says it: its ball, its label and its details. */
/** What every state of the local copy's item has: its ball and its words. */
interface LocalNoteBase {
  readonly ball: 'off' | 'working' | 'ready' | 'warn' | 'failed';
  readonly label: string;
}

/** A copy that's there: the commit it's at, and where it is on this computer, to show or copy. */
interface ThereNote extends LocalNoteBase {
  readonly at: string;
  readonly folder: string;
  readonly line?: undefined;
  readonly said?: undefined;
  readonly problem?: undefined;
}

/**
 * A copy it fetches or waits to: the details' one line, what and how far, in Lo's words, and what
 * Git last said of how far it has got, as it came, for Details.
 */
interface FetchingNote extends LocalNoteBase {
  readonly at?: undefined;
  readonly folder?: undefined;
  readonly line: string;
  readonly said?: string | undefined;
  readonly problem?: undefined;
}

/** A copy it can't fetch: why, for its details, with what to do about it. */
interface ProblemNote extends LocalNoteBase {
  readonly at?: undefined;
  readonly folder?: undefined;
  readonly line?: undefined;
  readonly said?: undefined;
  readonly problem: BannerSpec;
}

/** The local copy's status bar item, with what its details say: always one of the three. */
export type LocalNote = ThereNote | FetchingNote | ProblemNote;

/** "62%": how far a fetch has got, from what git said of it, if it said. */
function percentOf(progress: string | null): string | undefined {
  return progress?.match(/(\d+)%/)?.[0];
}

/** The title of a local copy that can't be fetched, for as long as it can't. */
const CANT_FETCH = 'Can’t fetch the local copy';

/** The title of a local copy that can't be trusted and can't be made again yet. */
const CANT_USE = 'Can’t use the local copy';

/**
 * The local copy's item for the tab showing `shown`, as `view` stands, or nothing before the tab
 * has one. A fetch that stopped because GitHub can't be reached only waits: the header's chip says
 * the tab is offline, and the fetch tries again with it. Its ball is amber while it waits, red only
 * once it failed.
 */
export function localNote(
  local: LocalState | undefined,
  view: PullView | undefined,
  shown: Shown,
): LocalNote | undefined {
  const repository = `${shown.owner}/${shown.repo}`;
  const login = view?.acting?.kind === 'account' ? view.acting.login : undefined;
  switch (local?.kind) {
    case undefined:
      return undefined;
    case 'waiting':
      return { ball: 'off', label: 'Local copy', line: `Waiting to fetch ${repository}…` };
    case 'noGit': {
      const words = gitWords(local.git);
      return {
        ball: 'failed',
        label: words.title,
        problem: {
          id: 'noGit',
          tone: 'warn',
          title: words.title,
          detail: words.reason,
          commands: words.page === undefined ? words.commands : [...words.commands, words.page],
          details: words.details,
          actions: [{ label: 'Check again', do: { kind: 'retry' } }],
        },
      };
    }
    case 'fetching': {
      // Its details name what it fetches, in Lo's words, with Git's own line behind Details.
      const percent = percentOf(local.progress);
      const how = (what: string) => (percent === undefined ? `${what}…` : `${what} · ${percent}`);
      return {
        ball: 'working',
        label: how('Fetching local copy'),
        line: how(`Fetching ${repository}`),
        said: local.progress ?? undefined,
      };
    }
    case 'ready':
      // Offline, it's there all the same: the header's chip says the tab is offline.
      return { ball: 'ready', label: 'Local copy', at: short(local.head), folder: local.folder };
    case 'retrying': {
      // A fetch waiting for GitHub to be reached again: the chip says why.
      if (view?.connection.kind === 'offline' && local.failure === 'network') {
        return { ball: 'warn', label: 'Local copy', line: `Waiting to fetch ${repository}…` };
      }
      const held = heldBy(local.failure, repository);
      const title = held === undefined ? CANT_FETCH : CANT_USE;
      // A copy held for its tabs or servers is made again once they let go, whenever that is: it
      // says what it waits for, with no time and nothing to press. Either way it's a wait.
      return {
        ball: 'warn',
        label: title,
        problem: {
          id: 'local',
          tone: 'warn',
          title,
          detail: held ?? fetchReason(local.failure, repository, login),
          retryAt: held === undefined ? local.retryAt : undefined,
          details: local.details,
          actions: held === undefined ? [tryNow] : [],
        },
      };
    }
    case 'failed': {
      const held = heldBy(local.failure, repository);
      const title = held === undefined ? CANT_FETCH : CANT_USE;
      // One held for its tabs or servers waits for them, so it's a wait, not a failure.
      return {
        ball: held === undefined ? 'failed' : 'warn',
        label: title,
        problem: {
          id: 'local',
          tone: held === undefined ? 'danger' : 'warn',
          title,
          detail: held ?? fetchReason(local.failure, repository, login),
          details: local.details,
          actions:
            local.failure === 'diskFull'
              ? [{ label: 'Clear cache', do: { kind: 'clearCache' } }]
              : local.failure === 'auth'
                ? [
                    {
                      label: REMEDY_LABELS[login === undefined ? 'signIn' : 'addAccount'],
                      do: { kind: 'signIn' },
                    },
                  ]
                : held === undefined
                  ? [retry]
                  : [],
        },
      };
    }
    default:
      local satisfies never;
      return undefined;
  }
}

/**
 * Why a local copy that can't be trusted can't be made again yet: a tab of the repository has it
 * open, or a language server runs on it. Nothing for any other failure.
 */
function heldBy(failure: FetchFailure, repository: string): string | undefined {
  if (failure === 'heldByTabs') return `It’s made again once every tab of ${repository} closes.`;
  if (failure === 'heldByServers') return 'It’s made again once its language servers stop.';
  return undefined;
}

/**
 * Why fetching the local copy failed, as the guide's causes word it, for `repository`, asked as
 * `login` if as anyone: nothing where the cause isn't known, or where only the wait is worth
 * saying, as for a sign-in that's being renewed.
 */
function fetchReason(
  failure: FetchFailure,
  repository: string,
  login: string | undefined,
): string | undefined {
  switch (failure) {
    case 'network':
      return explain({ kind: 'offline' });
    case 'certificate':
      return explain({ kind: 'certificate' });
    case 'rateLimited':
      return explain({ kind: 'rateLimit', resets: null });
    case 'timedOut':
      return explain({ kind: 'timeout' });
    case 'diskFull':
      return explain({ kind: 'diskFull' });
    case 'auth':
      return `${repository} doesn’t exist, or it’s private.`;
    case 'repoNotFound':
      return login === undefined
        ? `${repository} doesn’t exist, or it’s private.`
        : `${repository} doesn’t exist, or ${login} can’t see it.`;
    case 'refNotFound':
    case 'unavailable':
      return 'This revision’s commit is no longer on GitHub.';
    case 'tooLarge':
      return 'The download is too large.';
    case 'other':
      return explain({ kind: 'github' });
    case 'heldByTabs':
    case 'heldByServers':
    case 'tokenRefused':
    case 'local':
      return undefined;
    default:
      failure satisfies never;
      return undefined;
  }
}

/** What the tab's banner says once the base branch changed and the diff starts elsewhere for it. */
const BASE_CHANGED = 'The base branch changed';

/** A revision as the tab's banner names it: its head, its number, and who pushed it. */
export interface Pushed {
  readonly head: string;
  readonly number: number | null;
  readonly pusher: string | null;
}

/** Push `newer` as `revisions` have it, once they do. */
export function pushedIn(
  newer: string,
  revisions: readonly Pushed[] | undefined,
): Pushed | undefined {
  return revisions?.find((each) => each.head.toLowerCase() === newer.toLowerCase());
}

/**
 * What a tab offers in place of the diff on screen, by its commit: the newer push, or, while there's
 * none, where the diff starts now that its base branch changed.
 */
export function newestOf(view: PullView | undefined): string | null {
  return view?.newer ?? view?.newStart ?? null;
}

/**
 * The tab's own banners, for a change to its pull request: a newer push than the one on screen, or
 * its base branch, once its diff starts elsewhere for it, until it's shown or the reader dismisses
 * it. `dismissed` is the one the reader dismissed, by its commit. Where `revisions` name the push and
 * who pushed it, the banner does too: "ravi-k pushed r5", with "Show r5". Otherwise it says the
 * revision shown is out of date, and "Show latest" where it has no number either.
 */
export function bannersFor(
  view: PullView | undefined,
  dismissed?: string | null,
  revisions?: readonly Pushed[],
): BannerSpec[] {
  if (!view?.shown) return [];
  const { newer, newStart } = view;
  const reload: BannerDo = { kind: 'reload' };
  const latest = { label: 'Show latest', do: reload };
  if (newer === null) {
    if (newStart === undefined || newStart === dismissed) return [];
    return [{ id: 'newer', tone: 'info', title: BASE_CHANGED, actions: [latest] }];
  }
  if (newer === dismissed) return [];
  const pushed = pushedIn(newer, revisions);
  const number = pushed?.number ?? null;
  const pusher = pushed?.pusher ?? null;
  if (number !== null && pusher !== null) {
    return [
      {
        id: 'newer',
        tone: 'info',
        title: `${pusher} pushed r${number}`,
        actions: [{ label: `Show r${number}`, do: reload }],
      },
    ];
  }
  return [
    {
      id: 'newer',
      tone: 'info',
      title: 'This revision is out of date',
      actions: [number === null ? latest : { label: `Show r${number}`, do: reload }],
    },
  ];
}
