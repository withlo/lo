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
import { detailsState } from '../../tab/service.ts';
import type { Found, FoundPull, RecentPull } from '../contract.ts';

/**
 * The pull requests opened lately, `opened`, as the lists show them, in their order. One GitHub never
 * gave a title is left out: it may be no pull request, or nobody's to see.
 */
export function recentPulls(opened: readonly OpenedPull[]): RecentPull[] {
  return opened.flatMap(({ pull, title, login, openedAt, stands }) => {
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
        login,
        openedAt,
      },
    ];
  });
}

/** What searching needs of GitHub. */
export type SearchGithub = Pick<GithubAccess, 'accounts' | 'client' | 'recent'>;

/**
 * The pull requests whose titles have every word of `text`, among the repositories each account
 * opened one of lately and wherever it has a part in one: one request an account, side by side, and
 * none for one GitHub's rate limit still holds, whose search says so.
 */
export async function search(
  text: string,
  github: SearchGithub,
  log: (line: string) => void,
): Promise<Found> {
  const accounts = await github.accounts();
  const opened = github.recent();
  const answers = await Promise.all(
    accounts.flatMap(({ account: { login }, signedOut }) => {
      const query = pullRequestSearch(text, reposOf(opened, login));
      return signedOut === undefined && query !== undefined ? [searchAs(login, query)] : [];
    }),
  );

  async function searchAs(login: string, query: string): Promise<Found> {
    try {
      const client = await github.client(login);
      const held = limitHolding(client);
      if (held) return failure(new GithubError(held.detail), login, held.at);
      const pulls = await searchPullRequests(client, query);
      return { pulls: pulls.map(shown), failed: null };
    } catch (error) {
      log(`searching as ${login}: ${String(error)}`);
      return failure(error, login);
    }
  }

  const pulls = new Map<string, FoundPull>();
  for (const pull of answers.flatMap((answer) => answer.pulls)) {
    const key = `${pull.owner}/${pull.repo}#${pull.number}`.toLowerCase();
    if (!pulls.has(key)) pulls.set(key, pull);
  }
  return {
    pulls: [...pulls.values()],
    failed: answers.find((answer) => answer.failed !== null)?.failed ?? null,
  };
}

/** A search as `login` that found nothing for `error`, which GitHub gave at `now`. */
function failure(error: unknown, login: string, now?: number): Found {
  const said = detailsOf(saidBy(error));
  const cause = githubCause(causeOf(error, { login, now }));
  return { pulls: [], failed: { cause, ...(said === undefined ? {} : { details: said }) } };
}

/** The repositories `login` opened pull requests of, the latest first. */
function reposOf(opened: readonly OpenedPull[], login: string): RepoRef[] {
  const repos = new Map<string, RepoRef>();
  for (const { pull, login: by } of opened) {
    if (sameLogin(by, login) && !repos.has(pull.repo.key)) repos.set(pull.repo.key, pull.repo);
  }
  return [...repos.values()];
}

/** A pull request a search found, as the box shows it. */
function shown({ pull, title, state, isDraft, author }: FoundPullRequest): FoundPull {
  return {
    owner: pull.repo.owner,
    repo: pull.repo.name,
    number: pull.number,
    title,
    state: detailsState({ state, isDraft }),
    author: author ?? null,
  };
}
