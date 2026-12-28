// What the accounts feature offers the others in main: GitHub, as the accounts Lo is signed in to.

import type {
  Account,
  FilesAsker,
  GithubClient,
  GitHubUrls,
  Poller,
  PullFiles,
  PullRef,
  PullRequestState,
  ReadFiles,
  RecentPull,
  Remembered,
  RepoAccount,
  RepoRef,
  Sends,
  SignedOut,
  Token,
} from '@lo/github';

import { defineService } from '../../main/services.ts';

/** An account and how it is: why it's signed out, if it is. */
export interface AccountState {
  account: Account;
  signedOut: SignedOut | undefined;
  /**
   * Whether the keychain keeps refusing the account's renewed token, which Lo uses all the same,
   * but loses if it quits first.
   */
  cantSave: boolean;
  /**
   * Whether its token was last refused for want of a keychain to read or keep it with, such as a
   * Linux desktop where no keyring answers. It stays signed in, and its token is kept, but Lo can't
   * use it until a keyring answers.
   */
  needsKeyring: boolean;
}

/** A pull request opened lately, and how it stood when GitHub last said, once it has. */
export interface OpenedPull extends RecentPull {
  readonly stands?: PullStands | undefined;
}

/** How a pull request opened lately stood when GitHub last said, for its row in a list. */
export interface PullStands {
  readonly state: PullRequestState;
  readonly isDraft: boolean;
  /** `undefined` for a deleted account. */
  readonly author: string | undefined;
  /** How many of its `files` the account it was opened with had viewed. */
  readonly viewed: number;
  readonly files: number;
}

/** What happened to an account, or what its poller saw. */
export type GithubEvent =
  /** The account was signed out, once each time it is. */
  | { kind: 'signedOut'; login: string; why: SignedOut }
  /** The account was removed. Each feature forgets what it kept for it. */
  | { kind: 'removed'; login: string }
  /** The account was added, or signed in again: what no account could see may be seen now. */
  | { kind: 'added'; login: string }
  /** The keychain keeps refusing the account's renewed token (see {@link AccountState.cantSave}). */
  | { kind: 'cantSave'; login: string }
  /** What `cantSave` warned of is over. */
  | { kind: 'cantSaveOver'; login: string }
  /**
   * The account's poller saw these heads of a pull request, at `at`, in milliseconds since the
   * Unix epoch: once for each answer that brings them anew.
   */
  | { kind: 'seen'; login: string; pull: PullRef; heads: readonly string[]; at: number };

/** Why nothing was sent: the tab acts as another account than the one it was asked as. */
export const ACCOUNT_CHANGED = 'This tab’s account has changed.';

/**
 * GitHub, as Lo is signed in to it: each account's client and poller, the account to open a
 * repository with, a client for public repositories, and the pull requests opened lately. Tokens
 * stay in main: a client holds its account's, and nothing here hands one to the window.
 */
export interface GithubAccess {
  /** GitHub's addresses: github.com's, or a test server's. */
  readonly urls: GitHubUrls;
  /** A client signed in as nobody, for public repositories: not polled, and never recent. */
  readonly anonymous: GithubClient;
  /** What's being sent as each account, and who may send where. */
  readonly sends: Sends;
  /**
   * `pull`'s files at `head` as {@link anonymous} reads them, within `limits`, for `asker`: once for
   * everyone who asks, as a poller's are ({@link Poller.pullFiles}).
   */
  anonymousPullFiles(
    pull: PullRef,
    head: string,
    limits: ReadFiles,
    asker: FilesAsker,
  ): Promise<PullFiles>;
  /** Every account, oldest first, and how each is. */
  accounts(): Promise<AccountState[]>;
  /**
   * The account's client. Throws a `GithubError`: `unauthorized` for an account that's signed out
   * or unknown, `tokenUnavailable` when its token can't be read just now.
   */
  client(login: string): Promise<GithubClient>;
  /**
   * The account's poller, which polls only what it's asked to watch, faster while Lo is in the
   * foreground. Throws for an account Lo doesn't have.
   */
  poller(login: string): Promise<Poller>;
  /** Has every account's poller only finish what was pressed, as Lo quits ({@link Poller.finishing}). */
  finishing(): void;
  /**
   * The account to open `repo` with: the one that can see it, or the one remembered for it, or a
   * question for the user. Each account's check waits its turn in its poller's queue.
   */
  accountForRepo(repo: RepoRef): Promise<RepoAccount>;
  /**
   * `repo` as GitHub names it now, read as `login` in its poller's queue, as something someone waits
   * on. Throws GitHub's error for an account that can't see it, or was refused or signed out, and
   * `tokenUnavailable` for one whose token can't be read just now.
   */
  repoAs(login: string, repo: RepoRef): Promise<RepoRef>;
  /** The accounts remembered for `repo`, its own and its owner's, by the name asked about. */
  remembered(repo: RepoRef): Promise<Remembered>;
  /** Remembers the account to open an owner's repositories with. */
  rememberAccountForOwner(owner: string, login: string): Promise<void>;
  /**
   * Remembers the account to open one repository with, over its owner's, or, for `undefined`,
   * forgets the one remembered.
   */
  rememberAccountForRepo(repo: RepoRef, login: string | undefined): Promise<void>;
  /** The pull requests opened most recently, newest first, `limit` at most. */
  recent(limit?: number): OpenedPull[];
  /**
   * Reads from GitHub how the recent pull requests stand now, but those read moments ago, each
   * account's in its poller's queue, after what anyone waits on. An account whose read fails, or that
   * GitHub's rate limit still holds, keeps what it had.
   */
  refreshRecent(): Promise<void>;
  /**
   * Calls `listener` when the recent pull requests change: one opened, or how one stands. Until the
   * returned function is called.
   */
  onRecent(listener: () => void): () => void;
  /** Forgets a pull request opened under a name its repository no longer has. */
  forgetRecent(pull: PullRef): void;
  /** Forgets every answer the pollers kept, never the accounts or the recent pull requests. */
  clearAnswers(): void;
  /**
   * gh's token for `login`, for one upload GitHub took none of with Lo's own: read from gh afresh
   * each time it's asked, checked with GitHub to be the account's, and never kept or logged.
   * Nothing when gh has none for the account, as without gh. Throws when gh or GitHub couldn't be
   * asked.
   */
  ghToken(login: string): Promise<Token | undefined>;
  /** Calls `listener` with each {@link GithubEvent}, until the returned function is called. */
  onEvent(listener: (event: GithubEvent) => void): () => void;
  /**
   * Calls `listener` when an account is added, removed or signed out, or how one is changes, as
   * when it's signed in again, until the returned function is called.
   */
  onChange(listener: () => void): () => void;
}

export const github = defineService<GithubAccess>('accounts.github');
