// The pull requests the open box and the Recent list show: those opened lately, and those GitHub's
// search finds by the words of a title. Nothing here calls Electron.

import {
  causeOf,
  GithubError,
  limitHolding,
  pullRequestSearch,
  sameLogin,
  saidBy,
  searchPullRequests,
  type FoundPullRequest,
  type RepoRef,
} from '@lo/github';

import { detailsOf, githubCause } from '../../../ipc/cause.ts';
import type { GithubAccess, OpenedPull } from '../../accounts/service.ts';
import { accountsToOpen, accountToOpen, detailsState, type TabService } from '../../tab/service.ts';
import { recentPull, type Found, type FoundPull, type RecentPull } from '../contract.ts';

/** How many of the pull requests opened lately the lists show: all Lo keeps. */
const RECENT = 100;

/** How long to wait for what else changes with the pull requests opened lately, in milliseconds. */
export const CHANGES_WITHIN = 50;

/** What listing the pull requests opened lately needs: them, and whom each opens as. */
export interface RecentOptions {
  readonly github: Pick<GithubAccess, 'accounts' | 'remembered' | 'recent'>;
  readonly tabs: Pick<TabService, 'acting'>;
}

/**
 * The pull requests opened lately as the lists show them, newest first, each with the account it opens
 * as now, which may not be the one it was opened with last. One GitHub never gave a title is left
 * out: it may be no pull request, or nobody's to see.
 */
export async function recentPulls({ github, tabs }: RecentOptions): Promise<RecentPull[]> {
  const opened = github.recent(RECENT);
  const logins = await accountsToOpen(opened, github, tabs.acting);
  const pulls = opened.flatMap(({ pull, title, openedAt, stands }, at) => {
    if (title === undefined) return [];
    const { viewed = 0, files = 0 } = stands ?? {};
    return [
      {
        owner: pull.repo.owner,
        repo: pull.repo.name,
        number: pull.number,
        title,
        state: stands ? detailsState(stands) : null,
        author: stands?.author ?? null,
        viewed: files > 0 ? { viewed, files } : null,
        login: logins[at] ?? null,
        openedAt,
      },
    ];
  });
  return pulls.filter((pull) => recentPull.safeParse(pull).success);
}

/**
 * Sends the pull requests opened lately each time they change, or whom one opens as does, until the
 * returned function is called. Changes that come together send them once, and one that changes
 * nothing the lists show sends nothing.
 */
export function followRecent(
  options: RecentOptions & {
    readonly github: Pick<GithubAccess, 'onRecent' | 'onChange'>;
    readonly tabs: Pick<TabService, 'onTabs'>;
    readonly send: (pulls: RecentPull[]) => void;
    readonly log: (line: string) => void;
  },
): () => void {
  const { github, tabs, send, log } = options;
  let sent: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const list = async (): Promise<void> => {
    const pulls = await recentPulls(options);
    const now = JSON.stringify(pulls);
    if (now === sent) return;
    sent = now;
    send(pulls);
  };
  const changed = (): void => {
    timer ??= setTimeout(() => {
      timer = undefined;
      list().catch((error: unknown) => log(`listing the recent ones: ${String(error)}`));
    }, CHANGES_WITHIN);
  };
  const stops = [github.onRecent(changed), github.onChange(changed), tabs.onTabs(changed)];
  return () => {
    clearTimeout(timer);
    for (const stop of stops) stop();
  };
}

/** What searching needs: GitHub, and whom each repository's open tabs act as. */
export interface SearchOptions {
  readonly github: Pick<GithubAccess, 'accounts' | 'poller' | 'recent' | 'remembered'>;
  readonly tabs: Pick<TabService, 'acting'>;
  readonly log: (line: string) => void;
}

/** What one account's search found, or why it couldn't. */
interface Answer {
  readonly login: string;
  readonly pulls: readonly FoundPullRequest[];
  readonly failed: Found['failed'];
}

/**
 * The pull requests whose titles have every word of `text`, among the repositories each account
 * opened one of lately and wherever it has a part in one: one request an account, side by side, each
 * in its poller's queue as someone waits on it, and none for one GitHub's rate limit still holds,
 * whose search says so.
 */
export async function search(text: string, options: SearchOptions): Promise<Found> {
  const { github, tabs, log } = options;
  const accounts = await github.accounts();
  const signedIn = accounts.flatMap(({ account, signedOut }) =>
    signedOut === undefined ? [account.login] : [],
  );
  const opened = github.recent();
  const answers = await Promise.all(
    signedIn.flatMap((login) => {
      const query = pullRequestSearch(text, reposOf(opened, login));
      return query === undefined ? [] : [searchAs(login, query)];
    }),
  );

  async function searchAs(login: string, query: string): Promise<Answer> {
    try {
      const poller = await github.poller(login);
      const found = await poller.readOnce(
        async (client) => limitHolding(client) ?? searchPullRequests(client, query),
      );
      if ('detail' in found) return failure(new GithubError(found.detail), login, found.at);
      return { login, pulls: found, failed: null };
    } catch (error) {
      log(`searching as ${login}: ${String(error)}`);
      return failure(error, login);
    }
  }

  /** `found`, with the account it opens as: the one its link would, or else `finder`, who found it. */
  async function listed(found: FoundPullRequest, finder: string): Promise<FoundPull> {
    const { pull } = found;
    const last = opened.find((each) => each.pull.equals(pull))?.login;
    const kept = { signedIn, remembered: await github.remembered(pull.repo), last };
    return shown(found, accountToOpen(tabs.acting(pull.repo), kept) ?? finder);
  }

  const pulls = new Map<string, Promise<FoundPull>>();
  for (const { login, pulls: theirs } of answers) {
    for (const pull of theirs) {
      const { key } = pull.pull;
      if (!pulls.has(key)) pulls.set(key, listed(pull, login));
    }
  }
  return {
    pulls: await Promise.all(pulls.values()),
    failed: answers.find((answer) => answer.failed !== null)?.failed ?? null,
  };
}

/** A search as `login` that found nothing for `error`, which GitHub gave at `now`. */
function failure(error: unknown, login: string, now?: number): Answer {
  const said = detailsOf(saidBy(error));
  const cause = githubCause(causeOf(error, { login, now }));
  return { login, pulls: [], failed: { cause, ...(said === undefined ? {} : { details: said }) } };
}

/** The repositories `login` opened pull requests of, the latest first. */
function reposOf(opened: readonly OpenedPull[], login: string): RepoRef[] {
  const repos = new Map<string, RepoRef>();
  for (const { pull, login: by } of opened) {
    if (sameLogin(by, login) && !repos.has(pull.repo.key)) repos.set(pull.repo.key, pull.repo);
  }
  return [...repos.values()];
}

/** A pull request a search found, as the box shows it, which opens as `login`. */
function shown(
  { pull, title, state, isDraft, author }: FoundPullRequest,
  login: string,
): FoundPull {
  return {
    owner: pull.repo.owner,
    repo: pull.repo.name,
    number: pull.number,
    title,
    state: detailsState({ state, isDraft }),
    author: author ?? null,
    login,
  };
}
