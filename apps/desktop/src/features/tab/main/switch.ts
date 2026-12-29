// Switching the account a repository's tabs act as: which accounts can be switched to, as GitHub
// says of each in its own queue, and the switch itself. A switch is checked with GitHub again, waits
// for nothing on its way, and is remembered for the repository before any of its tabs is told, all
// of them at once. Nothing here calls Electron.

import { causeOf, githubErrorIn, saidBy, sameLogin, type Poller, type RepoRef } from '@lo/github';

import { detailsOf, githubCause, type Cause } from '../../../ipc/cause.ts';
import { IpcError } from '../../../ipc/contract.ts';
import type { AccountState, GithubAccess } from '../../accounts/service.ts';
import type { AccountStanding, Switched, TabAccounts } from '../contract.ts';
import type { TabSubject } from './sends.ts';

/** How long what GitHub said of whether an account can see a repository is taken as it was. */
export const CHECKED_FOR = 60_000;

/** The parts of GitHub a switch uses. */
export type SwitchGithub = Pick<
  GithubAccess,
  'accounts' | 'poller' | 'repoAs' | 'remembered' | 'rememberAccountForRepo' | 'sends' | 'onChange'
>;

/** The tabs, as a switch changes them. */
export interface SwitchTabs {
  /** What tab `id`, or view `id`, is of now. */
  subject(id: string): TabSubject | undefined;
  /** Every name tab `id`'s repository is known by among the open tabs, and by `also`. */
  names(id: string, also?: readonly RepoRef[]): RepoRef[];
  /** The pull request in one of `repos` whose review waits for a comment before it goes, if any does. */
  waiting(repos: readonly RepoRef[]): number | undefined;
  /**
   * Has every tab of the repository known by `names` act as `poller`'s account, at once. Throws, and
   * changes none of them, where they can't be written.
   */
  actAs(poller: Poller, names: readonly RepoRef[]): void;
}

export interface SwitcherOptions {
  readonly github: SwitchGithub;
  readonly tabs: SwitchTabs;
  /** Hears the accounts of the tab last asked about, each time they change. */
  readonly publish: (accounts: TabAccounts) => void;
  readonly log: (line: string) => void;
  readonly now?: (() => number) | undefined;
}

/** A tab's accounts, before it's known which of two it's newer than. */
type Accounts = Omit<TabAccounts, 'order'>;

/** What's on its way, which keeps a repository's account as it is. */
type Under = Extract<Switched, { kind: 'sending' }>;

/** What asking whether an account can see a repository came to. */
type Found = { readonly can: true } | { readonly can: false; readonly why: Refusal };

interface Refusal {
  readonly cause: Cause;
  readonly link: { readonly label: string; readonly url: string } | null;
  readonly details: string | undefined;
}

interface Checked {
  found: Found | undefined;
  /** When `found` was. */
  at: number;
  asking: boolean;
}

/** An account's checks: `undefined` while none was made. */
type Checks = Map<string, Checked>;

export class Switcher {
  readonly #options: SwitcherOptions;
  readonly #now: () => number;
  /** What GitHub said of each account, by repository, then by lowercased login. */
  readonly #checks = new Map<string, Checks>();
  /** The tab last asked about, whose accounts are said as they change. */
  #asked: string | undefined;
  #said: string | undefined;
  /** How many times a tab's accounts were worked out: which of two is the newer. */
  #order = 0;
  #scheduled = false;
  readonly #stop: (() => void)[] = [];
  /** The pollers whose being out of reach is followed, for the tab asked about. */
  #following: { readonly poller: Poller; readonly stop: () => void } | undefined;
  #stopped = false;

  constructor(options: SwitcherOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    const { github } = options;
    this.#stop.push(
      github.onChange(() => this.#schedule()),
      github.sends.onChange(() => this.#schedule()),
    );
  }

  /**
   * The accounts tab `id` may act as, as they're known now, which are said from then on as they
   * change: GitHub is asked about each it wasn't asked about lately. Nothing for no such tab.
   */
  async accounts(id: string): Promise<TabAccounts | undefined> {
    const subject = this.#options.tabs.subject(id);
    if (!subject) return undefined;
    const accounts = await this.#options.github.accounts();
    if (this.#stopped) return undefined;
    this.#asked = id;
    for (const { account, signedOut } of accounts) {
      if (signedOut === undefined) void this.#check(account.login, subject.repo);
    }
    const view = await this.#view(id, accounts);
    if (!view) return undefined;
    this.#said = JSON.stringify(view);
    return this.#ordered(view);
  }

  /**
   * Switches tab `id`'s repository to `login`, once GitHub says it can see it, unless something is
   * on its way there: it's remembered, and then each of its tabs acts as it. Where they can't, none
   * does, and what was remembered before is again.
   */
  async switch(id: string, login: string): Promise<Switched> {
    const { github, tabs } = this.#options;
    const subject = tabs.subject(id);
    if (!subject) throw new IpcError('missing', 'There’s no tab with that id.');
    const account = (await github.accounts()).find((each) => sameLogin(each.account.login, login));
    if (!account) throw new IpcError('missing', `${login} isn’t one of your accounts.`);
    const as = account.account.login;
    if (subject.login !== undefined && sameLogin(subject.login, as)) {
      return { kind: 'switched', login: as };
    }
    const sending = this.#sending(tabs.names(id, [subject.repo]));
    if (sending) return sending;

    let repo: RepoRef;
    let poller: Poller;
    try {
      repo = await github.repoAs(as, subject.repo);
      poller = await github.poller(as);
      this.#keep(as, subject.repo, { can: true });
    } catch (error) {
      const why = this.#refusal(error, as, subject.repo);
      this.#keep(as, subject.repo, { can: false, why });
      return { kind: 'refused', ...why };
    }

    // As the tabs are now: nothing may begin from here until every tab acts as the account, and
    // what began meanwhile stops the switch.
    if (!tabs.subject(id)) throw new IpcError('missing', 'The tab closed.');
    const names = tabs.names(id, [subject.repo, repo]);
    const begun = this.#sending(names);
    if (begun) return begun;
    const resume = github.sends.pause(names);
    try {
      const before = (await github.remembered(repo)).repo;
      await github.rememberAccountForRepo(repo, as);
      try {
        // A tab opened meanwhile may know it by another name.
        tabs.actAs(poller, tabs.names(id, names));
      } catch (error) {
        await this.#putBack(repo, before);
        throw error;
      }
    } finally {
      resume();
    }
    this.#schedule();
    return { kind: 'switched', login: as };
  }

  /** The tabs changed, or who one acts as. */
  changed(): void {
    this.#schedule();
  }

  stop(): void {
    this.#stopped = true;
    for (const stop of this.#stop.splice(0)) stop();
    this.#following?.stop();
    this.#following = undefined;
  }

  /** Remembers `login` for `repo` again, or nobody, as before a switch its tabs couldn't make. */
  async #putBack(repo: RepoRef, login: string | undefined): Promise<void> {
    try {
      await this.#options.github.rememberAccountForRepo(repo, login);
    } catch (error) {
      // Why its tabs couldn't is what's said.
      this.#options.log(`remembering ${repo.toString()}’s account as before: ${String(error)}`);
    }
  }

  /** Asks GitHub whether `login` can see `repo`, unless it's being asked, or was lately. */
  async #check(login: string, repo: RepoRef): Promise<void> {
    const checked = this.#checked(login, repo);
    if (checked.asking) return;
    // Why it couldn't, such as single sign-on, may have been put right meanwhile: it's asked again.
    const { found: known } = checked;
    const lasts = known?.can === true || known?.why.cause.kind === 'hidden';
    if (lasts && this.#now() - checked.at < CHECKED_FOR) return;
    checked.asking = true;
    let found: Found;
    try {
      await this.#options.github.repoAs(login, repo);
      found = { can: true };
    } catch (error) {
      found = { can: false, why: this.#refusal(error, login, repo) };
    } finally {
      checked.asking = false;
    }
    this.#keep(login, repo, found);
    this.#schedule();
  }

  #keep(login: string, repo: RepoRef, found: Found): void {
    const checked = this.#checked(login, repo);
    checked.found = found;
    checked.at = this.#now();
  }

  #checked(login: string, repo: RepoRef): Checked {
    const checks: Checks = this.#checks.get(repo.key) ?? new Map<string, Checked>();
    this.#checks.set(repo.key, checks);
    const lower = login.toLowerCase();
    const checked = checks.get(lower) ?? { found: undefined, at: 0, asking: false };
    checks.set(lower, checked);
    return checked;
  }

  #refusal(error: unknown, login: string, repo: RepoRef): Refusal {
    this.#options.log(`${repo.toString()} as ${login}: ${String(error)}`);
    return {
      cause: githubCause(causeOf(error, { owner: repo.owner, login })),
      link: githubErrorIn(error)?.helpLink() ?? null,
      details: detailsOf(saidBy(error)),
    };
  }

  async #view(id: string, accounts: readonly AccountState[]): Promise<Accounts | undefined> {
    const { github, tabs } = this.#options;
    const before = tabs.subject(id);
    const poller =
      before?.login === undefined
        ? undefined
        : await github.poller(before.login).catch(() => undefined);
    const subject = tabs.subject(id);
    if (!subject) return undefined;
    this.#followReach(poller);
    // No connection, or a proxy in the way, is every account's: each other one can't be asked.
    const reach = poller?.status().offline?.cause;
    const offline =
      reach?.kind === 'offline' || reach?.kind === 'proxy' ? githubCause(reach) : undefined;
    const sending = this.#sending(tabs.names(id, [subject.repo]));
    const { login: using } = subject;
    return {
      id,
      owner: subject.repo.owner,
      repo: subject.repo.name,
      using: using ?? null,
      accounts: accounts.map((state) => {
        const { login } = state.account;
        const own = using !== undefined && sameLogin(using, login);
        return {
          login,
          standing: own
            ? this.#standing(state, subject.repo, undefined, undefined)
            : this.#standing(state, subject.repo, sending, offline),
        };
      }),
    };
  }

  /** What's on its way to one of `repos`, which keeps their account as it is, or nothing. */
  #sending(repos: readonly RepoRef[]): Under | undefined {
    const { github, tabs } = this.#options;
    const login = github.sends.underWay(repos);
    if (login === undefined) return undefined;
    const review = tabs.waiting(repos);
    return { kind: 'sending', login, ...(review !== undefined && { review }) };
  }

  #standing(
    { account: { login }, signedOut }: AccountState,
    repo: RepoRef,
    sending: Under | undefined,
    offline: Cause | undefined,
  ): AccountStanding {
    if (signedOut !== undefined) {
      return { kind: 'cant', cause: { kind: 'signedOut', login }, link: null };
    }
    if (offline) return { kind: 'cant', cause: offline, link: null };
    const { found } = this.#checked(login, repo);
    // Signed in again since it was asked: asked again as the menu next opens.
    if (found?.can === false && found.why.cause.kind === 'signedOut') return { kind: 'can' };
    if (found?.can === false) return { kind: 'cant', cause: found.why.cause, link: found.why.link };
    if (sending) return sending;
    return found ? { kind: 'can' } : { kind: 'checking' };
  }

  /** Follows `poller`, the tab's account's, whose being out of reach the other accounts share. */
  #followReach(poller: Poller | undefined): void {
    if (this.#following?.poller === poller) return;
    this.#following?.stop();
    this.#following = poller && {
      poller,
      stop: poller.onChange(() => this.#schedule()),
    };
  }

  /** Says the accounts of the tab last asked about again soon, if they changed. */
  #schedule(): void {
    if (this.#scheduled || this.#stopped || this.#asked === undefined) return;
    this.#scheduled = true;
    queueMicrotask(() => {
      this.#scheduled = false;
      this.#say().catch((error: unknown) => {
        this.#options.log(`listing a tab’s accounts: ${String(error)}`);
      });
    });
  }

  async #say(): Promise<void> {
    const id = this.#asked;
    if (this.#stopped || id === undefined) return;
    const accounts = await this.#options.github.accounts();
    const view = await this.#view(id, accounts);
    // Another tab was asked about meanwhile.
    if (this.#stopped || this.#asked !== id) return;
    if (!view) {
      this.#asked = undefined;
      return;
    }
    const said = JSON.stringify(view);
    if (said === this.#said) return;
    this.#said = said;
    this.#options.publish(this.#ordered(view));
  }

  #ordered(view: Accounts): TabAccounts {
    this.#order += 1;
    return { ...view, order: this.#order };
  }
}
