// The pull requests opened lately, as the lists show them and hear of them, and what a search asks
// GitHub, as each account, and lists.

import {
  GithubClient,
  GithubError,
  Poller,
  PullRef,
  RepoRef,
  Token,
  type Remembered,
} from '@lo/github';
import { MemoryPollCache } from '@lo/testing';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { AccountState, OpenedPull } from '../../accounts/service.ts';
import type { Tabs } from '../../tab/contract.ts';
import type { RecentPull } from '../contract.ts';
import {
  CHANGES_WITHIN,
  followRecent,
  recentPulls,
  search,
  type RecentOptions,
  type SearchOptions,
} from './pulls.ts';

const log = (): void => {};

/** `repo`'s pull request `number`, opened as `login` at `number`. */
function opened(repo: string, number: number, more: Partial<OpenedPull> = {}): OpenedPull {
  const pull = new PullRef('rozed-dev', repo, number);
  return { pull, title: `Change ${number}`, login: 'ada', openedAt: number, ...more };
}

/**
 * What listing `lately` needs, with ada and bob signed in, and the tabs of each repository acting as
 * `acting` says, by its name.
 */
function listing(
  lately: OpenedPull[],
  acting: Readonly<Record<string, readonly string[]>> = {},
): RecentOptions {
  return {
    github: {
      accounts: () => Promise.resolve(['ada', 'bob'].map(stateOf)),
      remembered: () => Promise.resolve({}),
      recent: () => lately,
    },
    tabs: { acting: (repo) => [...(acting[repo.name] ?? [])] },
  };
}

describe('the pull requests opened lately', () => {
  it('say how each stands once GitHub has said, and leave out one it never gave a title', async () => {
    const stands = {
      state: 'OPEN',
      isDraft: true,
      author: 'octocat',
      viewed: 2,
      files: 7,
    } as const;
    const lately = [
      opened('e2e', 3, { stands }),
      opened('e2e', 2, { title: undefined }),
      opened('e2e', 1, { stands: { ...stands, author: undefined, viewed: 0, files: 0 } }),
      opened('e2e', 4),
    ];
    expect(await recentPulls(listing(lately))).toMatchObject([
      { number: 3, state: 'draft', author: 'octocat', viewed: { viewed: 2, files: 7 } },
      { number: 1, state: 'draft', author: null, viewed: null },
      { number: 4, state: null, author: null, viewed: null },
    ]);
  });

  it('name the account each opens as now: its repository’s open tabs’, or else its last', async () => {
    const lately = [opened('e2e', 3), opened('fd', 2), opened('fd', 1, { login: 'gone' })];
    const pulls = await recentPulls(listing(lately, { e2e: ['bob'] }));
    expect(pulls.map(({ login }) => login)).toEqual(['bob', 'ada', null]);
  });
});

/** The window's tabs, as they're said to have changed. */
const OPEN: Tabs = { tabs: [{ id: 'recent', kind: 'recent' }], active: 'recent' };

/** Follows `lately`, each of whose changes a test says by what changed. */
function following(lately: OpenedPull[], acting: Record<string, readonly string[]> = {}) {
  const { github, tabs } = listing(lately, acting);
  const sent: RecentPull[][] = [];
  const stopped: string[] = [];
  const heard = new Map<string, () => void>();
  const hear = (what: string) => (listener: () => void) => {
    heard.set(what, listener);
    return () => void stopped.push(what);
  };
  const stop = followRecent({
    github: { ...github, onRecent: hear('recent'), onChange: hear('accounts') },
    tabs: { ...tabs, onTabs: (listener) => hear('tabs')(() => listener(OPEN)) },
    send: (pulls) => sent.push(pulls),
    log,
  });
  /** Says each of `what` changed, and lets the wait for more pass. */
  const change = async (...what: string[]): Promise<void> => {
    for (const each of what) heard.get(each)?.();
    await vi.advanceTimersByTimeAsync(CHANGES_WITHIN);
  };
  return { sent, stopped, stop, change };
}

describe('following the pull requests opened lately', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends them once for what changes together, and nothing for what changes none', async () => {
    const lately = [opened('e2e', 3)];
    const { sent, change } = following(lately);
    lately.unshift(opened('e2e', 4));
    await change('recent', 'tabs', 'recent');
    expect(sent.map((pulls) => pulls.map(({ number }) => number))).toEqual([[4, 3]]);
    await change('recent', 'accounts', 'tabs');
    expect(sent).toHaveLength(1);
  });

  it('sends them as the tabs of one’s repository come to act as another account', async () => {
    const acting: Record<string, string[]> = {};
    const { sent, change } = following([opened('e2e', 3)], acting);
    await change('tabs');
    acting['e2e'] = ['bob'];
    await change('tabs');
    expect(sent.map(([pull]) => pull?.login)).toEqual(['ada', 'bob']);
  });

  it('sends nothing once it’s stopped', async () => {
    const { sent, stopped, stop, change } = following([opened('e2e', 3)]);
    const changing = change('recent');
    stop();
    await changing;
    expect(sent).toEqual([]);
    expect(stopped).toEqual(['recent', 'accounts', 'tabs']);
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

/** What Lo keeps for a search: what was opened lately, and the accounts its choices were for. */
interface Kept {
  readonly lately?: OpenedPull[];
  readonly remembered?: Remembered;
  /** Whom each repository's open tabs act as, by its name. */
  readonly acting?: Readonly<Record<string, readonly string[]>>;
}

/**
 * What searching needs, with `accounts`, each with its poller, answering a search as its function
 * does; what each was asked; and the reads each poller was asked for, by who waits on them.
 */
function searching(
  accounts: Readonly<Record<string, () => Response>>,
  { lately = [], remembered = {}, acting = {} }: Kept = {},
) {
  const queries: Record<string, unknown> = {};
  const queued: string[] = [];
  const pollers = new Map(
    Object.entries(accounts).map(([login, answer]) => {
      const client = new GithubClient({
        token: new Token(`gho_${login}`),
        fetch: async (input, init) => {
          const body: unknown = await new Request(input, init).json();
          const variables: unknown = Reflect.get(Object(body), 'variables');
          queries[login] = Reflect.get(Object(variables), 'query');
          return answer();
        },
      });
      const poller = new Poller({
        accounts: {
          client: () => Promise.resolve(client),
          account: () => ({}),
          isSignedOut: () => false,
          onChange: () => () => undefined,
        },
        login,
        cache: new MemoryPollCache(),
      });
      onTestFinished(() => poller.stop());
      const readOnce = poller.readOnce.bind(poller);
      vi.spyOn(poller, 'readOnce').mockImplementation(
        (request, signal, priority = 'foreground') => {
          queued.push(`${login} ${typeof priority === 'function' ? priority() : priority}`);
          return readOnce(request, signal, priority);
        },
      );
      return [login, poller] as const;
    }),
  );
  const github: SearchOptions['github'] = {
    accounts: () => Promise.resolve([...pollers.keys(), 'gone'].map(stateOf)),
    poller(login) {
      const poller = pollers.get(login);
      return poller
        ? Promise.resolve(poller)
        : Promise.reject(new GithubError({ kind: 'unauthorized', message: `No ${login}` }));
    },
    recent: () => lately,
    remembered: () => Promise.resolve(remembered),
  };
  const tabs: SearchOptions['tabs'] = { acting: ({ name }) => [...(acting[name] ?? [])] };
  return { options: { github, tabs, log }, queries, queued };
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
    const lately = [opened('e2e', 3), opened('fd', 2, { login: 'Bob' }), opened('e2e', 1)];
    const found = { ada: finds(5, 6), bob: finds(6, 7) };
    const { options, queries, queued } = searching(found, { lately });
    const { pulls, failed } = await search('retry', options);
    expect(pulls.map(({ number }) => number)).toEqual([5, 6, 7]);
    expect(pulls[0]).toEqual({
      owner: 'rozed-dev',
      repo: 'e2e',
      number: 5,
      title: 'Change 5',
      state: 'merged',
      author: null,
      login: 'ada',
    });
    expect(failed).toBeNull();
    expect(queries).toEqual({ ada: query('e2e'), bob: query('fd') });
    // Each in its account's queue, as someone waits on it.
    expect(queued).toEqual(['ada foreground', 'bob foreground']);
  });

  it('names the account each opens as: as its link would, or else the first that found it', async () => {
    const found = { ada: finds(5, 6), bob: finds(6, 7) };
    const logins = async (kept: Kept): Promise<string[]> => {
      const { pulls } = await search('retry', searching(found, kept).options);
      return pulls.map(({ login }) => login);
    };
    expect(await logins({})).toEqual(['ada', 'ada', 'bob']);
    expect(await logins({ remembered: { owner: 'bob' } })).toEqual(['bob', 'bob', 'bob']);
    const lately = [opened('e2e', 7)];
    expect(await logins({ lately })).toEqual(['ada', 'ada', 'ada']);
    expect(await logins({ lately, acting: { e2e: ['bob'] } })).toEqual(['bob', 'bob', 'bob']);
  });

  it('lists what one account finds though another’s search fails, and says why', async () => {
    const { options } = searching({ ada: refused, bob: finds(7) });
    const { pulls, failed } = await search('retry', options);
    expect(pulls.map(({ number }) => number)).toEqual([7]);
    expect(failed?.cause).toEqual({ kind: 'signedOut', login: 'ada' });
  });

  it('asks nothing for a text with no word in it, or with an address in it', async () => {
    const { options, queries } = searching({ ada: finds(5) });
    const addresses = ['see https://jira.example.com/browse/SEC-1', 'git@github.com:acme/x.git'];
    for (const text of ['" -', ...addresses]) {
      expect(await search(text, options)).toEqual({ pulls: [], failed: null });
    }
    expect(queries).toEqual({});
  });

  it('asks nothing more as an account GitHub’s rate limit holds, and says when it resets', async () => {
    let answers = 0;
    const { options, queries } = searching({
      ada: () => {
        answers += 1;
        return limited();
      },
      bob: finds(7),
    });
    const first = await search('retry', options);
    const second = await search('retry backoff', options);
    expect(answers).toBe(1);
    expect(queries['bob']).toContain('backoff');
    for (const { pulls, failed } of [first, second]) {
      expect(pulls.map(({ number }) => number)).toEqual([7]);
      expect(failed?.cause.kind).toBe('rateLimit');
    }
  });
});
