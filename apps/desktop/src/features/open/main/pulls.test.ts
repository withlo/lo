// The pull requests opened lately, as the lists show them, and what a search asks GitHub, as each
// account, and lists.

import { GithubClient, PullRef, RepoRef, Token } from '@lo/github';
import { describe, expect, it } from 'vitest';

import type { AccountState, OpenedPull } from '../../accounts/service.ts';
import { recentPulls, search, type SearchGithub } from './pulls.ts';

const log = (): void => {};

/** `repo`'s pull request `number`, opened as `login` at `number`. */
function opened(repo: string, number: number, more: Partial<OpenedPull> = {}): OpenedPull {
  const pull = new PullRef('rozed-dev', repo, number);
  return { pull, title: `Change ${number}`, login: 'ada', openedAt: number, ...more };
}

describe('the pull requests opened lately', () => {
  it('say how each stands once GitHub has said, and leave out one it never gave a title', () => {
    const stands = {
      state: 'OPEN',
      isDraft: true,
      author: 'octocat',
      viewed: 2,
      files: 7,
    } as const;
    expect(
      recentPulls([
        opened('e2e', 3, { stands }),
        opened('e2e', 2, { title: undefined }),
        opened('e2e', 1, { stands: { ...stands, author: undefined, viewed: 0, files: 0 } }),
        opened('e2e', 4),
      ]),
    ).toMatchObject([
      { number: 3, state: 'draft', author: 'octocat', viewed: { viewed: 2, files: 7 } },
      { number: 1, state: 'draft', author: null, viewed: null },
      { number: 4, state: null, author: null, viewed: null },
    ]);
  });
});

/** Account `login`, signed out where it's `gone`. */
function stateOf(login: string): AccountState {
  return {
    account: { login, userId: 1, scopes: [], source: 'deviceFlow', addedAt: 0 },
    signedOut: login === 'gone' ? 'refused' : undefined,
    cantSave: false,
    needsKeyring: false,
  };
}

/** GitHub with `accounts`, each answering a search as its function does, and what each was asked. */
function githubOf(accounts: Readonly<Record<string, () => Response>>, lately: OpenedPull[] = []) {
  const queries: Record<string, unknown> = {};
  const github: SearchGithub = {
    accounts: () => Promise.resolve([...Object.keys(accounts), 'gone'].map(stateOf)),
    client: (login) =>
      Promise.resolve(
        new GithubClient({
          token: new Token(`gho_${login}`),
          fetch: async (input, init) => {
            const body: unknown = await new Request(input, init).json();
            const variables: unknown = Reflect.get(Object(body), 'variables');
            queries[login] = Reflect.get(Object(variables), 'query');
            return accounts[login]!();
          },
        }),
      ),
    recent: () => lately,
  };
  return { github, queries };
}

/** What GitHub replies to a search that found rozed-dev/e2e's pull requests `numbers`. */
function finds(...numbers: number[]): () => Response {
  const nodes = numbers.map((number) => ({
    __typename: 'PullRequest',
    number,
    title: `Change ${number}`,
    state: 'MERGED',
    isDraft: false,
    author: null,
    repository: { nameWithOwner: 'rozed-dev/e2e' },
  }));
  return () => Response.json({ data: { rateLimit: null, search: { nodes } } });
}

/** What GitHub replies to a token it no longer takes. */
function refused(): Response {
  return Response.json({ message: 'Bad credentials' }, { status: 401 });
}

/** What GitHub replies to an account that asked too much of it lately. */
function limited(): Response {
  return Response.json(
    { message: 'You have exceeded a secondary rate limit.' },
    { status: 403, headers: { 'retry-after': '60' } },
  );
}

/** What an account that opened one of rozed-dev/`repo`'s lately asks for "retry". */
function query(repo: string): string {
  const named = new RepoRef('rozed-dev', repo).toString();
  return `is:pr in:title "retry" (repo:${named} OR involves:@me) sort:updated-desc`;
}

describe('searching for a pull request', () => {
  it('asks as each account signed in, where it opened one lately, and lists each it finds once', async () => {
    const { github, queries } = githubOf({ ada: finds(5, 6), bob: finds(6, 7) }, [
      opened('e2e', 3),
      opened('fd', 2, { login: 'Bob' }),
      opened('e2e', 1),
    ]);
    const { pulls, failed } = await search('retry', github, log);
    expect(pulls.map(({ number }) => number)).toEqual([5, 6, 7]);
    expect(pulls[0]).toEqual({
      owner: 'rozed-dev',
      repo: 'e2e',
      number: 5,
      title: 'Change 5',
      state: 'merged',
      author: null,
    });
    expect(failed).toBeNull();
    expect(queries).toEqual({ ada: query('e2e'), bob: query('fd') });
  });

  it('lists what one account finds though another’s search fails, and says why', async () => {
    const { github } = githubOf({ ada: refused, bob: finds(7) });
    const { pulls, failed } = await search('retry', github, log);
    expect(pulls.map(({ number }) => number)).toEqual([7]);
    expect(failed?.cause).toEqual({ kind: 'signedOut', login: 'ada' });
  });

  it('asks nothing for a text with no word in it, or with a link in it', async () => {
    const { github, queries } = githubOf({ ada: finds(5) });
    for (const text of ['" -', 'see https://jira.example.com/browse/SEC-1']) {
      expect(await search(text, github, log)).toEqual({ pulls: [], failed: null });
    }
    expect(queries).toEqual({});
  });

  it('asks nothing more as an account GitHub’s rate limit holds, and says when it resets', async () => {
    let answers = 0;
    const { github, queries } = githubOf({
      ada: () => {
        answers += 1;
        return limited();
      },
      bob: finds(7),
    });
    // One client for the account, as Lo has, which hears what GitHub says of it.
    const ada = await github.client('ada');
    const lasting: SearchGithub = {
      ...github,
      client: (login) => (login === 'ada' ? Promise.resolve(ada) : github.client(login)),
    };
    const first = await search('retry', lasting, log);
    const second = await search('retry backoff', lasting, log);
    expect(answers).toBe(1);
    expect(queries['bob']).toContain('backoff');
    for (const { pulls, failed } of [first, second]) {
      expect(pulls.map(({ number }) => number)).toEqual([7]);
      expect(failed?.cause.kind).toBe('rateLimit');
    }
  });
});
