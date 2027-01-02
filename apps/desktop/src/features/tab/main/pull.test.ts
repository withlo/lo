import { cpSync, renameSync } from 'node:fs';
import { join } from 'node:path';

import { parseOid } from '@lo/git';
import {
  GithubClient,
  GithubError,
  MERGE_FACTS,
  Poller,
  RepoRef,
  Token,
  took,
  type GitHubUrls,
  type MergeFacts,
  type PullSummary,
  type RepoAccount,
} from '@lo/github';
import { MemoryPollCache, replayFetch } from '@lo/testing';
import { APP_PULL, writeAppRemote } from '@lo/testing/git';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { LocalGit, MainGit } from '../../../main/git.ts';
import { PullTab, type Kept, type PullTabOptions, type TabGithub } from './pull.ts';
import type { Start } from './starts.ts';
import { folder, published, replayGithub, testGit, TOKEN } from './test/support.ts';

const E2E = { owner: 'rozed-dev', repo: 'e2e', number: APP_PULL.number };
/** Where the e2e repository's clone is, in the cache a test makes. */
const CLONE = expect.stringMatching(/\/repos\/github\.com\/rozed-dev\/e2e\.git$/);
const TITLE = "App: the pull request Lo's end-to-end tests open";

/** GitHub's own addresses, which the cassettes were recorded from. */
const GITHUB: GitHubUrls = {
  api: 'https://api.github.com',
  web: 'https://github.com',
  uploads: 'https://uploads.github.com',
};

/** A tab for `link`, as the watcher makes one, with what it keeps and sends collected. */
function tabFor(options: {
  link?: { owner: string; repo: string; number: number };
  github: TabGithub;
  git: Awaited<ReturnType<typeof testGit>>;
  login?: string;
  repository?: string;
  offlineAfter?: number;
  acting?: () => string[];
  starts?: PullTabOptions['starts'];
}) {
  const sent = published();
  const kept: Kept[] = [];
  const lines: string[] = [];
  const tab = new PullTab({
    id: 't1',
    link: options.link ?? E2E,
    login: options.login,
    repository: options.repository,
    github: options.github,
    git: options.git,
    publish: sent.publish,
    keep: (change) => kept.push(change),
    acting: options.acting ?? (() => []),
    starts: options.starts,
    log: (line) => lines.push(line),
    offlineAfter: options.offlineAfter,
  });
  return { tab, sent, kept, lines };
}

/** Points every head and base a poller kept in `cache` at the first push's, as before the second. */
function keptFromTheFirstPush(cache: MemoryPollCache): number {
  return keptAs(cache, APP_PULL.firstHead);
}

/** The same, with `head` as its head, on the base of its first push. */
function keptAs(cache: MemoryPollCache, head: string): number {
  let changed = 0;
  for (const entry of cache.entries.values()) {
    const value: unknown = entry.value;
    if (typeof value !== 'object' || value === null) continue;
    if ('headRefOid' in value && 'baseRefOid' in value) {
      Object.assign(value, { headRefOid: head, baseRefOid: APP_PULL.firstBase });
      changed += 1;
    }
    if ('head' in value && 'base' in value) {
      Object.assign(value, {
        head: { ref: 'app/feature', sha: head },
        base: { ref: 'app/base', sha: APP_PULL.firstBase },
      });
      changed += 1;
    }
  }
  return changed;
}

/**
 * A cache from a run that opened the pull request, as before the last push when `stale`, and
 * git, a new one unless `on` is given, with the clone that run fetched.
 */
async function saved(stale: boolean, on?: MainGit) {
  const cache = new MemoryPollCache();
  const first = replayGithub('app_e2e', { cache });
  const git = on ?? (await testGit());
  const before = tabFor({ github: first.github, git });
  before.tab.show();
  await expect.poll(() => before.sent.local, { timeout: 40_000 }).toMatchObject({ kind: 'ready' });
  before.tab.close();
  for (const poller of first.pollers.values()) poller.stop();
  if (stale) keptFromTheFirstPush(cache);
  // The repository's list would be asked about with its ETag, which the cassette never was.
  for (const key of cache.entries.keys()) {
    if (!key.split(' ')[1]?.includes('#')) cache.entries.delete(key);
  }
  return { cache, git };
}

/** A tab restored on `cache`, whose first read of the pull request fails with `error`. */
function restored(cache: MemoryPollCache, git: Awaited<ReturnType<typeof testGit>>, error: Error) {
  let calls = 0;
  const beforeRead = () => {
    calls += 1;
    return calls === 1 ? Promise.reject(error) : Promise.resolve();
  };
  const { github } = replayGithub('app_e2e', { cache, beforeRead });
  const opened = tabFor({ github, git, login: 'rozed-bot', repository: 'rozed-dev/e2e' });
  opened.tab.show();
  return opened;
}

/** The pull request's first commit, as if it were the head of a layer the rest of it sits on. */
const LAYER_BELOW = '0d64a8db0e7c0bd2a1ff238ed43b220c7fea79b3';

/** Where the diff on screen starts, kept in memory, as last kept or `kept` before. */
function startsKept(kept?: Start) {
  let last = kept;
  return {
    get: () => last,
    keep: (_login: string, _pull: unknown, start: Start) => {
      last = start;
    },
    last: () => last,
  };
}

/**
 * A tab restored on the pull request as Lo saved it while its base branch was where it was at the
 * first push, ready from there, or from where `starts` has it. GitHub says nothing until `answer`,
 * or can't be reached at first, when `offline`.
 */
async function savedOnItsFirstBase({
  offline = false,
  starts,
}: { offline?: boolean; starts?: ReturnType<typeof startsKept> } = {}) {
  const { cache, git } = await saved(false);
  keptAs(cache, APP_PULL.head);
  const gate = gated('app_e2e');
  let reads = 0;
  const beforeRead = () => {
    reads += 1;
    return offline && reads === 1 ? Promise.reject(unanswered()) : Promise.resolve();
  };
  const { github } = replayGithub('app_e2e', { cache, fetch: gate.fetch, beforeRead });
  const opened = tabFor({ github, git, login: 'rozed-bot', repository: 'rozed-dev/e2e', starts });
  opened.tab.show();
  await expect
    .poll(() => opened.sent.local, { timeout: 40_000 })
    .toMatchObject({ kind: 'ready', mergeBase: starts?.last()?.from ?? APP_PULL.firstBase });
  await expect.poll(() => reads).toBe(1);
  return { ...opened, answer: () => gate.open() };
}

/** Takes where `tab`'s diff starts anew each time it says so, as the window does. */
function takesStarts(tab: PullTab, sent: ReturnType<typeof published>): void {
  const timer = setInterval(() => {
    if (sent.pull?.moved) tab.takeStart();
  }, 20);
  onTestFinished(() => clearInterval(timer));
}

/** Each commit the diff has started from, in turn, as `sent` said. */
function startsIn({ locals }: ReturnType<typeof published>): (string | null)[] {
  const starts: (string | null)[] = [];
  for (const { state } of locals) {
    if (state.kind === 'ready' && state.mergeBase !== starts.at(-1)) starts.push(state.mergeBase);
  }
  return starts;
}

/** `text`, asked by the name the e2e repository's owner had before, as GitHub answers it now. */
function byItsNewName(text: string): string {
  return text.replaceAll('old-org', 'rozed-dev');
}

/** GitHub's answer to a token it refuses. */
function badCredentials(): Response {
  return new Response(JSON.stringify({ message: 'Bad credentials' }), {
    status: 401,
    headers: { 'content-type': 'application/json' },
  });
}

/** A replay of `cassette` that answers nothing until it's opened. */
function gated(cassette: string) {
  const replay = replayFetch(cassette);
  let opened = false;
  const waiting: (() => void)[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (!opened) await new Promise<void>((resolve) => waiting.push(resolve));
    return replay(input, init);
  };
  return {
    fetch,
    open() {
      opened = true;
      for (const resume of waiting.splice(0)) resume();
    },
  };
}

/** GitHub's answer to nobody's read of a private repository's: it has no such pull request. */
function hidden(): Promise<Response> {
  return Promise.resolve(Response.json({ message: 'Not Found' }, { status: 404 }));
}

/** GitHub's answer to nobody's read once the rate limit for nobody is used up, until `reset`. */
function limited(reset: number): Promise<Response> {
  return Promise.resolve(
    Response.json(
      { message: 'API rate limit exceeded for 127.0.0.1.' },
      {
        status: 403,
        headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) },
      },
    ),
  );
}

/**
 * The tab's GitHub, with rozed-bot signed out until `signIn`, so a repository is read as nobody,
 * whose reads GitHub answers with `refusal`.
 */
function signedOutAccount(refusal: () => Promise<Response>) {
  const replay = replayGithub('app_e2e');
  let out = true;
  const github: TabGithub = {
    ...replay.github,
    anonymous: new GithubClient({ fetch: refusal, urls: GITHUB }),
    accounts: async () =>
      (await replay.github.accounts()).map((each) => ({
        ...each,
        signedOut: out ? ('refused' as const) : undefined,
      })),
    accountForRepo: (repo) =>
      out
        ? Promise.resolve({
            repo,
            choice: { kind: 'none' },
            visible: [],
            remembered: {},
            problems: [],
          })
        : replay.github.accountForRepo(repo),
  };
  return {
    github,
    signIn: () => {
      out = false;
    },
  };
}

/** The tab's GitHub, with no account until `add`, and a tab that reads on it as nobody. */
async function readAsNobody(logins?: Parameters<typeof replayGithub>[1]) {
  const { github } = replayGithub('app_e2e', logins);
  let added = false;
  const accounts = () => (added ? github.accounts() : Promise.resolve([]));
  const opened = tabFor({ github: { ...github, accounts }, git: await testGit() });
  const { tab, sent } = opened;
  tab.show();
  await expect.poll(() => sent.pull?.header?.title, { timeout: 20_000 }).toBe(TITLE);
  expect(sent.pull?.acting).toEqual({ kind: 'anonymous' });
  const add = (login: string) => {
    added = true;
    tab.accountAdded(login);
  };
  return { ...opened, add };
}

/**
 * The tab's GitHub, with no account until `add`, and a GitHub that answers nobody's reads as
 * a private repository's: it has no such pull request.
 */
function unseen() {
  const replay = replayGithub('app_e2e');
  let added = false;
  const github: TabGithub = {
    ...replay.github,
    anonymous: new GithubClient({ fetch: hidden, urls: GITHUB }),
    accounts: () => (added ? replay.github.accounts() : Promise.resolve([])),
  };
  return {
    github,
    add: () => {
      added = true;
    },
  };
}

/** The merge status of a pull request in `state`, of which a tab reads nothing else. */
function factsSaying(state: string): MergeFacts {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only its state is read.
  return { pullRequest: { state }, leftOut: [] } as unknown as MergeFacts;
}

describe('a pull request’s tab', { timeout: 60_000 }, () => {
  it('opens as the account that can see it, with its header, files and local copy at the head it opened at', async () => {
    const { github } = replayGithub('app_e2e');
    const git = await testGit();
    const { tab, sent, kept } = tabFor({ github, git });

    // Nothing is read until it's shown.
    await tab.watch();
    expect(sent.pulls).toEqual([]);
    expect(tab.info().head).toBeUndefined();
    tab.show();
    expect(sent.pull?.loading).toBe(true);

    await expect.poll(() => sent.local, { timeout: 40_000 }).toMatchObject({ kind: 'ready' });
    expect(sent.local).toEqual({
      kind: 'ready',
      head: APP_PULL.head,
      base: APP_PULL.base,
      // The second push merged the moved base in.
      mergeBase: APP_PULL.base,
      offline: false,
      folder: CLONE,
    });
    await expect.poll(() => sent.pull?.header?.author).toBe('rozed-bot');
    expect(sent.pull).toEqual({
      id: 't1',
      loading: false,
      acting: { kind: 'account', login: 'rozed-bot' },
      header: {
        title: TITLE,
        state: 'open',
        author: 'rozed-bot',
        head: { branch: 'app/feature', fork: null },
        base: { branch: 'app/base' },
      },
      connection: { kind: 'live' },
      problem: null,
      shown: APP_PULL.head,
      newer: null,
    });
    // Its head isn't in a fork, as GitHub says, and it's open.
    expect(tab.info().head).toEqual({ fork: null, forked: false });
    expect(tab.info().state).toBe('open');
    expect(tab.info().base).toBe(APP_PULL.base);
    // What it fetched with is kept with the tab, as is what the strip shows.
    expect(kept).toContainEqual({ login: 'rozed-bot' });
    expect(kept).toContainEqual({ repository: 'rozed-dev/e2e' });
    expect(kept).toContainEqual({ title: TITLE, state: 'open' });
    await expect.poll(() => sent.files.at(-1)?.total).toBe(7);
    expect(
      sent.files
        .at(-1)
        ?.files.map(({ path }) => path)
        .toSorted(),
    ).toEqual([
      'assets/mark.png',
      'data/numbers.txt',
      'pnpm-lock.yaml',
      'src/format.ts',
      'src/legacy.ts',
      'src/parser.ts',
      'src/text/wrap.ts',
    ]);
    // Each is sent once for each change, and never with the token.
    expect(new Set(sent.pulls.map((view) => JSON.stringify(view))).size).toBe(sent.pulls.length);
    expect(JSON.stringify([sent.pulls, sent.files, sent.locals, kept])).not.toContain(TOKEN);
    tab.close();
  });

  it('reads the pull request once as it opens on screen: its poll takes that read for its own', async () => {
    const replayed = replayFetch('app_e2e');
    const asked: string[] = [];
    const fetch: typeof globalThis.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname.endsWith(`/pulls/${APP_PULL.number}`)) asked.push(url.pathname);
      return replayed(input, init);
    };
    const { github } = replayGithub('app_e2e', { fetch });
    const git = await testGit();
    const { tab, sent } = tabFor({ github, git });
    tab.show();
    await expect.poll(() => sent.local, { timeout: 40_000 }).toMatchObject({ kind: 'ready' });
    await expect.poll(() => sent.pull?.header?.author).toBe('rozed-bot');
    // Its first poll is over: the details it read are in.
    const poller = await github.poller('rozed-bot');
    await expect.poll(() => poller.pullRequest(tab.pull), { timeout: 20_000 }).toBeDefined();
    expect(asked).toHaveLength(1);
    tab.close();
  });

  it('gives up its read of the pull request as it closes', async () => {
    const replayed = replayFetch('app_e2e');
    let reading: AbortSignal | undefined;
    const fetch: typeof globalThis.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (!url.pathname.endsWith(`/pulls/${APP_PULL.number}`)) return replayed(input, init);
      const signal = init?.signal ?? undefined;
      reading = signal;
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('cancelled')));
      });
    };
    const { github } = replayGithub('app_e2e', { fetch });
    const { tab } = tabFor({ github, git: await testGit() });
    tab.show();
    await expect.poll(() => reading?.aborted).toBe(false);
    tab.close();
    await expect.poll(() => reading?.aborted).toBe(true);
  });

  it("says a pull request GitHub doesn't have can't be opened, and fetches nothing", async () => {
    const { github } = replayGithub('app_e2e');
    const git = await testGit();
    const { tab, sent } = tabFor({ github, git, link: { ...E2E, number: 9999 } });
    tab.show();
    await expect
      .poll(() => sent.pull?.problem)
      .toMatchObject({ kind: 'notFound', cause: { kind: 'hidden', login: 'rozed-bot' } });
    expect(sent.pull?.loading).toBe(false);
    expect(sent.pull?.header).toBe(null);
    expect(sent.local).toEqual({ kind: 'waiting' });
    tab.close();
  });

  it('says a number is an issue’s, and still does as the poller finds no such pull request', async () => {
    const replayed = replayFetch('app_e2e');
    let asked = 0;
    const replay = replayGithub('app_e2e', {
      fetch: (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        if (!url.pathname.endsWith('/issues/9999')) return replayed(input, init);
        asked += 1;
        return Promise.resolve(Response.json({ number: 9999, title: 'It hangs' }));
      },
    });
    const git = await testGit();
    const { tab, sent } = tabFor({
      github: replay.github,
      git,
      link: { ...E2E, number: 9999 },
    });
    tab.show();
    await expect.poll(() => sent.pull?.problem).toMatchObject({ kind: 'notFound', issue: true });
    replay.pollEvent('rozed-bot', {
      kind: 'failed',
      target: tab.pull,
      error: { kind: 'notFound', message: 'Not Found' },
    });
    expect(sent.pull?.problem).toMatchObject({ kind: 'notFound', issue: true });
    expect(asked).toBe(1);
    tab.close();
  });

  it('reads a repository no account can see without signing in, and says when GitHub has no such pull request', async () => {
    const { github } = replayGithub('app_e2e');
    const git = await testGit();
    const { tab, sent, kept } = tabFor({
      github,
      git,
      link: { owner: 'rozed-dev', repo: 'gone', number: 1 },
    });
    tab.show();
    await expect.poll(() => sent.pull?.problem?.kind).toBe('notFound');
    expect(sent.pull?.acting).toEqual({ kind: 'anonymous' });
    // The account can't see it either, which the reason says.
    expect(sent.pull?.problem).toMatchObject({ cause: { kind: 'private', signedIn: true } });
    // Nobody is kept for it.
    expect(kept.findLast((change) => change.login !== undefined)?.login).toBe(null);
    tab.close();
  });

  it('asks which account to use when several can see the repository, and opens as the one chosen', async () => {
    const { github, remembered } = replayGithub('app_e2e', { logins: ['rozed-bot', 'other-bot'] });
    const git = await testGit();
    const { tab, sent, kept } = tabFor({ github, git });
    // Before it asks, nothing is chosen.
    await expect(tab.choose('rozed-bot')).rejects.toThrow('isn’t asking');
    tab.show();
    await expect
      .poll(() => sent.pull?.problem)
      .toEqual({
        kind: 'ask',
        logins: ['rozed-bot', 'other-bot'],
      });
    // Only an account it asked about.
    await expect(tab.choose('someone-else')).rejects.toThrow('isn’t asking');
    expect(remembered.size).toBe(0);

    await tab.choose('rozed-bot');

    expect(remembered.get('rozed-dev')).toBe('rozed-bot');
    expect(kept).toContainEqual({ login: 'rozed-bot' });
    await expect.poll(() => sent.pull?.header?.title).toBe(TITLE);
    expect(sent.pull?.problem).toBe(null);
    expect(sent.pull?.acting).toEqual({ kind: 'account', login: 'rozed-bot' });
    tab.close();
  });

  it('opens as the account Lo’s own keeping says, asking GitHub nothing about its repository', async () => {
    const replayed = replayFetch('app_e2e');
    const asked: string[] = [];
    const fetch: typeof globalThis.fetch = (input, init) => {
      asked.push(new URL(input instanceof Request ? input.url : String(input)).pathname);
      return replayed(input, init);
    };
    const { github, remembered } = replayGithub('app_e2e', {
      fetch,
      logins: ['other-bot', 'rozed-bot'],
    });
    remembered.set('rozed-dev', 'rozed-bot');
    const { tab, sent, kept } = tabFor({ github, git: await testGit() });
    tab.show();
    await expect.poll(() => sent.pull?.header?.title, { timeout: 20_000 }).toBe(TITLE);
    expect(sent.pull?.acting).toEqual({ kind: 'account', login: 'rozed-bot' });
    expect(kept).toContainEqual({ login: 'rozed-bot' });
    expect(asked).not.toContain('/repos/rozed-dev/e2e');
    tab.close();
  });

  it('asks GitHub which account can see it once the one it took can’t, and goes on waiting meanwhile', async () => {
    const { github } = replayGithub('app_e2e', {
      logins: ['other-bot', 'rozed-bot'],
      fetches: { 'other-bot': hidden },
    });
    const { tab, sent, kept } = tabFor({ github, git: await testGit(), login: 'other-bot' });
    tab.show();
    await expect.poll(() => sent.pull?.header?.title, { timeout: 20_000 }).toBe(TITLE);
    expect(sent.pull?.acting).toEqual({ kind: 'account', login: 'rozed-bot' });
    expect(sent.pulls.filter(({ problem }) => problem !== null)).toEqual([]);
    expect(sent.pulls.every(({ loading, header }) => loading || header !== null)).toBe(true);
    expect(kept.findLast(({ login }) => login !== undefined)?.login).toBe('rozed-bot');
    // What was typed as the first may yet be kept.
    expect(tab.info().acted).toEqual(['other-bot']);
    tab.close();
  });

  it('opened by its repository’s old name, goes over to the account remembered for it by its new one', async () => {
    const replayed = replayFetch('app_e2e');
    const fetch: typeof globalThis.fetch = (input, init) =>
      replayed(byItsNewName(input instanceof Request ? input.url : String(input)), {
        ...init,
        ...(typeof init?.body === 'string' ? { body: byItsNewName(init.body) } : {}),
      });
    const { github, remembered } = replayGithub('app_e2e', {
      fetch,
      logins: ['other-bot', 'rozed-bot'],
    });
    remembered.set('old-org', 'other-bot');
    remembered.set('rozed-dev', 'rozed-bot');
    const { tab, sent } = tabFor({
      github,
      git: await testGit(),
      link: { ...E2E, owner: 'old-org' },
    });
    tab.show();
    await expect.poll(() => sent.pull?.header?.title, { timeout: 20_000 }).toBe(TITLE);
    await expect.poll(() => sent.pull?.acting).toEqual({ kind: 'account', login: 'rozed-bot' });
    expect(tab.info().acted).toEqual(['other-bot']);
    tab.close();
  });

  it('opens as the account its repository’s other tabs act as, rather than ask, while it can see it', async () => {
    const { github, remembered } = replayGithub('app_e2e', {
      logins: ['rozed-bot', 'elle-kzn', 'other-bot'],
      fetches: { 'other-bot': hidden },
    });
    const git = await testGit();
    const { tab, sent, kept } = tabFor({
      github,
      git,
      acting: () => ['other-bot', 'elle-kzn'],
    });
    tab.show();
    await expect.poll(() => sent.pull?.header?.title, { timeout: 20_000 }).toBe(TITLE);
    expect(sent.pull?.acting).toEqual({ kind: 'account', login: 'elle-kzn' });
    expect(sent.pulls.some(({ problem }) => problem !== null)).toBe(false);
    expect(kept).toContainEqual({ login: 'elle-kzn' });
    expect(remembered.size).toBe(0);
    tab.close();
  });

  it('opens as the account its repository’s other tabs came to act as while it was worked out', async () => {
    const { github } = replayGithub('app_e2e', { logins: ['rozed-bot', 'elle-kzn'] });
    const acting: string[] = [];
    const { tab, sent } = tabFor({
      github: {
        ...github,
        accountForRepo: async (repo) => {
          const found = await github.accountForRepo(repo);
          acting.push('elle-kzn');
          return { ...found, visible: ['rozed-bot'] };
        },
      },
      git: await testGit(),
      acting: () => [...acting],
    });
    tab.show();
    await expect.poll(() => sent.pull?.acting).toEqual({ kind: 'account', login: 'elle-kzn' });
    tab.close();
  });

  it('asks again, of the account another of its repository’s tabs was answered with, rather than open as another', async () => {
    const { github, remembered } = replayGithub('app_e2e', { logins: ['rozed-bot', 'elle-kzn'] });
    const acting: string[] = [];
    const { tab, sent } = tabFor({ github, git: await testGit(), acting: () => [...acting] });
    tab.show();
    await expect.poll(() => sent.pull?.problem?.kind).toBe('ask');
    acting.push('elle-kzn');
    await tab.choose('rozed-bot');
    expect(sent.pull?.problem).toEqual({ kind: 'ask', logins: ['elle-kzn'] });
    expect(sent.pull?.acting).toBe(null);
    expect(remembered.size).toBe(0);
    await expect(tab.choose('rozed-bot')).rejects.toThrow('isn’t asking');

    await tab.choose('elle-kzn');
    expect(sent.pull?.acting).toEqual({ kind: 'account', login: 'elle-kzn' });
    expect(sent.pull?.problem).toBe(null);
    expect(remembered.get('rozed-dev')).toBe('elle-kzn');
    tab.close();
  });

  it('asks again too when another of its repository’s tabs is answered as its own answer is kept', async () => {
    const { github } = replayGithub('app_e2e', { logins: ['rozed-bot', 'elle-kzn'] });
    const acting: string[] = [];
    const { tab, sent } = tabFor({
      github: {
        ...github,
        async rememberAccountForOwner(owner, login) {
          await github.rememberAccountForOwner(owner, login);
          acting.push('elle-kzn');
        },
      },
      git: await testGit(),
      acting: () => [...acting],
    });
    tab.show();
    await expect.poll(() => sent.pull?.problem?.kind).toBe('ask');
    await tab.choose('rozed-bot');
    expect(sent.pull?.problem).toEqual({ kind: 'ask', logins: ['elle-kzn'] });
    expect(sent.pull?.acting).toBe(null);
    tab.close();
  });

  it('opens offline as it was: what the poller saved, and what the local copy fetched before', async () => {
    const root = join(folder(), 'cache');
    const cache = new MemoryPollCache();
    const first = replayGithub('app_e2e', { cache });
    const remote = folder();
    const remoteUrl = writeAppRemote(remote);
    const git = await testGit(remoteUrl, root);
    const before = tabFor({ github: first.github, git });
    before.tab.show();
    await expect
      .poll(() => before.sent.local, { timeout: 40_000 })
      .toMatchObject({ kind: 'ready' });
    await expect.poll(() => before.sent.pull?.header?.author).toBe('rozed-bot');
    before.tab.close();
    for (const poller of first.pollers.values()) poller.stop();
    await git.stop();

    // GitHub can't be reached, nor the remote.
    const offline = replayGithub('app_e2e', {
      cache,
      fetch: () => Promise.reject(new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } })),
    });
    renameSync(join(remote, 'rozed-dev'), join(remote, 'away'));
    const gone = await testGit(remoteUrl, root);
    const after = tabFor({
      github: offline.github,
      git: gone,
      login: 'rozed-bot',
      repository: 'rozed-dev/e2e',
    });
    after.tab.show();
    // Not at once: one failed poll in a blip says nothing.
    await expect.poll(() => offline.pollers.get('rozed-bot')?.status().offline).toBeDefined();
    expect(after.sent.pull?.connection.kind).toBe('live');

    await expect
      .poll(() => after.sent.local, { timeout: 40_000 })
      .toEqual({
        kind: 'ready',
        head: APP_PULL.head,
        base: APP_PULL.base,
        mergeBase: APP_PULL.base,
        // It has the head and base GitHub named last, so there's nothing it couldn't fetch.
        offline: false,
        folder: CLONE,
      });
    expect(after.sent.pull?.header?.title).toBe(TITLE);
    expect(after.sent.pull?.shown).toBe(APP_PULL.head);
    expect(after.sent.pull?.connection.kind).toBe('live');
    // At once, where the reader asks for what's new.
    await after.tab.refresh();
    expect(after.sent.pull?.connection.kind).toBe('offline');
    expect(after.sent.pull?.checked).toEqual(expect.any(Number));
    expect(after.sent.pull?.problem).toBe(null);
    after.tab.close();
  });

  it('draws what it saved while GitHub says nothing, and fetches nothing', async () => {
    const { cache, git } = await saved(false);
    const silent = replayGithub('app_e2e', { cache, fetch: gated('app_e2e').fetch });
    const { tab, sent, kept } = tabFor({
      github: silent.github,
      git,
      login: 'rozed-bot',
      repository: 'rozed-dev/e2e',
    });
    tab.show();

    await expect
      .poll(() => sent.local, { timeout: 40_000 })
      .toMatchObject({ kind: 'ready', head: APP_PULL.head, offline: false });
    // The tab keeps its title as only what Lo saved, so it takes no newer one's place.
    expect(kept).toContainEqual({ title: TITLE, state: 'open', saved: true });
    expect(kept.filter((each) => each.title !== undefined && each.saved !== true)).toEqual([]);
    expect(sent.locals.filter(({ state }) => state.kind === 'fetching')).toEqual([]);
    expect(sent.pull).toMatchObject({ shown: APP_PULL.head, newer: null, problem: null });
    expect(sent.pull?.header?.title).toBe(TITLE);
    // Its newest head is only the one Lo saved.
    expect(tab.info()).toMatchObject({ latest: APP_PULL.head, provisional: true, saved: true });
    tab.close();
  });

  it('draws what it saved by its repository’s old name, then goes over to the clone by its new one', async () => {
    const remote = folder();
    const remoteUrl = writeAppRemote(remote);
    cpSync(join(remote, 'rozed-dev'), join(remote, 'old-org'), { recursive: true });
    const { cache, git } = await saved(false, await testGit(remoteUrl));
    // As saved before the repository was renamed: its clone, and what the poller kept.
    const old = await git.cache!.open('old-org', 'e2e', {});
    await old.fetchPull({
      number: APP_PULL.number,
      head: parseOid(APP_PULL.head),
      baseBranch: 'app/base',
      base: parseOid(APP_PULL.base),
    });
    old.close();
    for (const [key, entry] of cache.entries) {
      cache.entries.set(key.replace('rozed-dev/', 'old-org/'), entry);
    }
    const gate = gated('app_e2e');
    const { github } = replayGithub('app_e2e', {
      cache,
      fetch: (input, init) =>
        gate.fetch(byItsNewName(input instanceof Request ? input.url : String(input)), {
          ...init,
          ...(typeof init?.body === 'string' ? { body: byItsNewName(init.body) } : {}),
        }),
    });
    const { tab, sent } = tabFor({
      github,
      git,
      login: 'rozed-bot',
      link: { ...E2E, owner: 'old-org' },
    });
    tab.show();
    await expect
      .poll(() => sent.local, { timeout: 40_000 })
      .toMatchObject({ kind: 'ready', folder: expect.stringMatching(/old-org\/e2e\.git$/) });

    // What's read as it goes over ends as it would have.
    const reading = await tab.clone()!;
    gate.open();
    await expect
      .poll(() => sent.local, { timeout: 40_000 })
      .toMatchObject({ kind: 'ready', head: APP_PULL.head, folder: CLONE });
    // It says nothing else meanwhile: the diff drawn stays.
    const kinds = sent.locals.map(({ state }) => state.kind);
    expect(kinds.slice(kinds.indexOf('ready')).every((kind) => kind === 'ready')).toBe(true);
    const cloneNow = await tab.clone();
    expect(cloneNow?.folder).toBe(git.cache?.repoFolder('rozed-dev', 'e2e'));
    const [head, path] = [parseOid(APP_PULL.head), new TextEncoder().encode('README.md')];
    expect(await reading.fileVersion(head, path)).toEqual(await cloneNow?.fileVersion(head, path));
    tab.close();
  });

  it.each(['takeStart', 'hide'] as const)(
    'goes on starting where Lo saved it did, and where GitHub has it start from %s on',
    async (how) => {
      const { tab, sent, answer } = await savedOnItsFirstBase();
      expect(tab.info()).toMatchObject({ base: undefined, start: { kind: 'saved' } });
      answer();
      await expect.poll(() => tab.info().base, { timeout: 40_000 }).toBe(APP_PULL.base);
      // Where its stack has it start is asked with that: here, at its base branch.
      expect(tab.info().start).toEqual({
        kind: 'again',
        base: 'app/base',
        at: expect.any(Number),
      });
      tab.compareFrom(undefined);
      await expect.poll(() => sent.pull?.moved, { timeout: 40_000 }).toBe(true);
      expect(sent.local).toMatchObject({ mergeBase: APP_PULL.firstBase });
      tab[how]();
      expect(sent.local).toMatchObject({ kind: 'ready', mergeBase: APP_PULL.base });
      expect(sent.pull?.moved).toBeUndefined();
      expect(tab.info().start).toBeUndefined();
      tab.close();
    },
  );

  it('of a stack’s layer, starts anew once, for GitHub’s base and for where its stack has it start', async () => {
    const { tab, sent, answer } = await savedOnItsFirstBase();
    takesStarts(tab, sent);
    tab.drawn(APP_PULL.head);
    const looks = vi.spyOn(await tab.clone()!, 'hasPull');
    answer();
    // GitHub has it on another commit of its base branch, and which layers it sits on isn't known
    // yet: what's drawn stays.
    await expect.poll(() => looks.mock.settledResults[0]?.value, { timeout: 40_000 }).toBe(true);
    expect(tab.info().base).toBe(APP_PULL.base);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(startsIn(sent)).toEqual([APP_PULL.firstBase]);

    // It sits on one, which its changes start after: it goes there, and nowhere else first.
    tab.compareFrom(LAYER_BELOW);
    await expect
      .poll(() => sent.local, { timeout: 40_000 })
      .toMatchObject({ mergeBase: LAYER_BELOW });
    expect(startsIn(sent)).toEqual([APP_PULL.firstBase, LAYER_BELOW]);
    expect(tab.info()).toMatchObject({ compareFrom: LAYER_BELOW, drawn: false });
    tab.close();
  });

  it('starts anew once GitHub answers, though it couldn’t be reached as it opened', async () => {
    const { tab, sent, answer } = await savedOnItsFirstBase({ offline: true });
    takesStarts(tab, sent);
    expect(tab.info()).toMatchObject({ base: undefined, saved: true });
    answer();
    await expect.poll(() => tab.info().base, { timeout: 20_000 }).toBe(APP_PULL.base);
    // It's no layer: it starts at its base branch.
    tab.compareFrom(undefined);
    await expect
      .poll(() => startsIn(sent), { timeout: 20_000 })
      .toEqual([APP_PULL.firstBase, APP_PULL.base]);
    expect(tab.info().saved).toBeUndefined();
    tab.close();
  });

  it('starts where it did as its account last had that head on screen, and keeps where it goes on to', async () => {
    // As a layer, at its own first change.
    const starts = startsKept({
      head: APP_PULL.head,
      base: { branch: 'app/base', sha: APP_PULL.firstBase },
      from: LAYER_BELOW,
    });
    const { tab, sent, answer } = await savedOnItsFirstBase({ starts });
    takesStarts(tab, sent);
    tab.drawn(APP_PULL.head);
    expect(tab.info()).toMatchObject({ compareFrom: LAYER_BELOW });
    answer();
    await expect.poll(() => tab.info().base, { timeout: 40_000 }).toBe(APP_PULL.base);
    // Its stack has it start there still, on GitHub's base too: what's drawn stays as it is.
    tab.compareFrom(LAYER_BELOW);
    await expect.poll(() => tab.info().start, { timeout: 40_000 }).toBeUndefined();
    expect(startsIn(sent)).toEqual([LAYER_BELOW]);
    expect(tab.info()).toMatchObject({ compareFrom: LAYER_BELOW, drawn: true });
    expect(starts.last()).toMatchObject({
      head: APP_PULL.head,
      base: { branch: 'app/base', sha: APP_PULL.base },
      from: LAYER_BELOW,
    });
    tab.close();
  });

  it.each([
    ['the same head', APP_PULL.head],
    ['a head pushed since', APP_PULL.firstHead],
  ])(
    'starts where it did though GitHub answers before anything Lo saved, with %s, and its stack last',
    async (_what, head) => {
      // As after an update of Lo, which keeps none of what GitHub said before.
      const { git } = await saved(false);
      const starts = startsKept({
        head,
        base: { branch: 'app/base', sha: APP_PULL.firstBase },
        from: LAYER_BELOW,
      });
      const { github } = replayGithub('app_e2e');
      const opened = { github, git, login: 'rozed-bot', repository: 'rozed-dev/e2e', starts };
      const { tab, sent } = tabFor(opened);
      takesStarts(tab, sent);
      tab.show();
      await expect
        .poll(() => sent.local, { timeout: 40_000 })
        .toMatchObject({ kind: 'ready', head: APP_PULL.head, mergeBase: LAYER_BELOW });
      expect(tab.info()).toMatchObject({ base: APP_PULL.base, compareFrom: LAYER_BELOW });
      tab.drawn(APP_PULL.head);

      tab.compareFrom(LAYER_BELOW);
      await expect.poll(() => tab.info().start, { timeout: 40_000 }).toBeUndefined();
      expect(startsIn(sent)).toEqual([LAYER_BELOW]);
      await expect
        .poll(() => starts.last())
        .toMatchObject({
          head: APP_PULL.head,
          base: { sha: APP_PULL.base },
          from: LAYER_BELOW,
        });
      tab.close();
    },
  );

  it('starts at its saved base where its account last had another head on screen', async () => {
    const starts = startsKept({
      head: APP_PULL.firstHead,
      base: { branch: 'app/other', sha: APP_PULL.base },
      from: undefined,
    });
    const { tab } = await savedOnItsFirstBase({ starts });
    expect(tab.info()).toMatchObject({ compareFrom: undefined, start: { kind: 'saved' } });
    tab.close();
  });

  it("opens at the head it saved, then at GitHub's once it answers, without a newer push", async () => {
    const cache = new MemoryPollCache();
    const first = replayGithub('app_e2e', { cache });
    const git = await testGit();
    const before = tabFor({ github: first.github, git });
    before.tab.show();
    await expect.poll(() => before.sent.pull?.header?.author).toBe('rozed-bot');
    before.tab.close();
    for (const poller of first.pollers.values()) poller.stop();
    expect(keptFromTheFirstPush(cache)).toBeGreaterThan(0);
    // The repository's list too would be asked about with its ETag, which the cassette never was.
    for (const key of cache.entries.keys()) {
      if (!key.split(' ')[1]?.includes('#')) cache.entries.delete(key);
    }

    const again = replayGithub('app_e2e', { cache });
    const after = tabFor({
      github: again.github,
      git,
      login: 'rozed-bot',
      repository: 'rozed-dev/e2e',
    });
    after.tab.show();

    await expect
      .poll(() => after.sent.local, { timeout: 40_000 })
      .toMatchObject({
        kind: 'ready',
        head: APP_PULL.head,
      });
    expect(after.sent.pull?.shown).toBe(APP_PULL.head);
    expect(after.sent.pulls.some(({ shown }) => shown === APP_PULL.firstHead)).toBe(true);
    expect(after.sent.pulls.filter(({ newer }) => newer !== null)).toEqual([]);
    expect(after.tab.info()).toMatchObject({ provisional: false });
    expect(after.tab.info().saved).toBeUndefined();
    expect(after.sent.pull?.header?.title).toBe(TITLE);
    // What GitHub says is kept as its own though Lo had saved the same, and its poll changes nothing.
    const titled = after.kept.filter((each) => each.title !== undefined);
    expect(titled[0]).toEqual({ title: TITLE, state: 'open', saved: true });
    expect(titled.at(-1)).toEqual({ title: TITLE, state: 'open' });
    after.tab.close();
  });

  describe('when the first read of it fails', () => {
    it('shows what it fetched before when the token is refused', async () => {
      const { cache, git } = await saved(false);
      const refused = new GithubError({ kind: 'unauthorized', message: 'Bad credentials' });
      const { tab, sent } = restored(cache, git, refused);

      await expect.poll(() => sent.pull?.shown, { timeout: 10_000 }).toBe(APP_PULL.head);
      await expect
        .poll(() => sent.local, { timeout: 40_000 })
        .toMatchObject({ kind: 'ready', head: APP_PULL.head });
      await expect.poll(() => sent.pull?.header?.author, { timeout: 10_000 }).toBe('rozed-bot');
      expect(sent.pull).toMatchObject({ shown: APP_PULL.head, newer: null, problem: null });
      tab.close();
    });

    for (const [why, error] of [
      [
        'a rate limit',
        new GithubError({
          kind: 'rateLimited',
          message: 'slow down',
          secondary: true,
          retryAfter: 1,
        }),
      ],
      [
        'GitHub out of reach',
        new GithubError({ kind: 'network', failure: 'offline', message: 'offline' }),
      ],
    ] as const) {
      it(`shows the cache's older head through ${why}, then GitHub's once it answers, without a newer push`, async () => {
        const { cache, git } = await saved(true);
        const { tab, sent } = restored(cache, git, error);

        await expect.poll(() => sent.pull?.shown, { timeout: 20_000 }).toBe(APP_PULL.head);
        await expect
          .poll(() => sent.local, { timeout: 40_000 })
          .toMatchObject({ kind: 'ready', head: APP_PULL.head });
        // The older head stood in while GitHub couldn't be asked, and went quietly.
        expect(sent.pulls.some(({ shown }) => shown === APP_PULL.firstHead)).toBe(true);
        expect(sent.pulls.filter(({ newer }) => newer !== null)).toEqual([]);
        tab.close();
      });
    }
  });

  it('keeps the head it opened at on screen when GitHub says another, until that one is loaded', async () => {
    const replay = replayGithub('app_e2e');
    const git = await testGit();
    const { tab, sent } = tabFor({ github: replay.github, git });
    tab.show();
    await expect.poll(() => sent.local, { timeout: 40_000 }).toMatchObject({ kind: 'ready' });

    // A poll that brings another head: here, the first push's.
    const poller = replay.pollers.get('rozed-bot');
    const summary: PullSummary = {
      id: 'PR_80',
      number: APP_PULL.number,
      title: TITLE,
      state: 'open',
      draft: false,
      updated_at: '2026-11-11T14:00:00Z',
      head: { ref: 'app/feature', sha: APP_PULL.firstHead },
      base: { ref: 'app/base', sha: APP_PULL.firstBase },
      fromFork: false,
      defaultBranch: 'main',
    };
    expect(poller?.watches(tab.pull)).toBe(true);
    replay.pollEvent('rozed-bot', { kind: 'summary', pull: tab.pull, summary });

    await expect.poll(() => sent.pull?.newer).toBe(APP_PULL.firstHead);
    expect(sent.pull?.shown).toBe(APP_PULL.head);
    expect(sent.local).toMatchObject({ kind: 'ready', head: APP_PULL.head });

    await tab.reload();

    await expect
      .poll(() => sent.local)
      .toEqual({
        kind: 'ready',
        head: APP_PULL.firstHead,
        base: expect.any(String),
        mergeBase: APP_PULL.firstBase,
        offline: false,
        folder: CLONE,
      });
    expect(sent.pull?.shown).toBe(APP_PULL.firstHead);
    expect(sent.pull?.newer).toBe(null);
    tab.close();
  });

  it('is merged from GitHub’s own word on, whatever a server that’s behind says after it', async () => {
    const replay = replayGithub('app_e2e');
    const { tab, sent, kept } = tabFor({ github: replay.github, git: await testGit() });
    tab.show();
    await expect.poll(() => sent.pull?.header?.state).toBe('open');
    const poller = replay.pollers.get('rozed-bot');
    if (!poller) throw new Error('rozed-bot has no poller.');
    const { pull } = tab;
    let says = factsSaying('OPEN');
    void poller.readCached(pull, MERGE_FACTS, () => Promise.resolve(says));
    await expect.poll(() => poller.cachedRead(pull, MERGE_FACTS)?.value).toEqual(says);
    // Open still, as while a merge runs, or once its answer was lost.
    expect(sent.pull?.header?.state).toBe('open');
    // Its own answer says it merged, before anything of it is read again.
    says = factsSaying('MERGED');
    poller.took(pull, [took(MERGE_FACTS, () => says)]);
    expect(sent.pull?.header).toMatchObject({ title: TITLE, state: 'merged' });
    expect([tab.info().state, kept.at(-1)]).toEqual(['merged', { title: TITLE, state: 'merged' }]);
    // A read by one of GitHub's servers that hasn't heard.
    const summary: PullSummary = {
      id: 'PR_80',
      number: APP_PULL.number,
      title: 'A new title',
      state: 'open',
      draft: false,
      updated_at: '2026-11-11T14:00:00Z',
      head: { ref: 'app/feature', sha: APP_PULL.head },
      base: { ref: 'app/base', sha: APP_PULL.base },
      fromFork: false,
      defaultBranch: 'main',
    };
    replay.pollEvent('rozed-bot', { kind: 'summary', pull, summary });
    expect(sent.pull?.header).toMatchObject({ title: 'A new title', state: 'merged' });
    tab.close();
  });

  it('stays merged, as Lo saved it, when what opens it is from a server that’s behind', async () => {
    const { cache, git } = await saved(false);
    for (const { value } of cache.entries.values()) {
      if (typeof value !== 'object' || value === null || !('fromFork' in value)) continue;
      Object.assign(value, { state: 'closed', merged_at: '2026-11-11T14:00:00Z' });
    }
    const { github } = replayGithub('app_e2e', { cache });
    const opened = tabFor({ github, git, login: 'rozed-bot', repository: 'rozed-dev/e2e' });
    opened.tab.show();
    // Its saved details, what opens it, and the first poll after that all say that it's open.
    await expect.poll(() => opened.kept.filter(({ saved: old }) => old !== true).length).toBe(2);
    expect(new Set(opened.kept.map(({ state }) => state))).toEqual(new Set(['merged']));
    expect(opened.sent.pull?.header?.state).toBe('merged');
    opened.tab.close();
  });

  it('offers where its diff starts once its base branch changes, unless its own changes start where it does', async () => {
    const replay = replayGithub('app_e2e');
    const git = await testGit();
    const { tab, sent } = tabFor({ github: replay.github, git });
    tab.show();
    await expect.poll(() => sent.local, { timeout: 40_000 }).toMatchObject({ kind: 'ready' });
    tab.drawn(APP_PULL.head);
    // The first push's base, which the head's sits on.
    const summary: PullSummary = {
      id: 'PR_80',
      number: APP_PULL.number,
      title: TITLE,
      state: 'open',
      draft: false,
      updated_at: '2026-11-11T14:00:00Z',
      head: { ref: 'app/feature', sha: APP_PULL.head },
      base: { ref: 'app/first', sha: APP_PULL.firstBase },
      fromFork: false,
      defaultBranch: 'main',
    };
    replay.pollEvent('rozed-bot', { kind: 'summary', pull: tab.pull, summary });
    await expect.poll(() => sent.pull?.newStart).toBe(APP_PULL.firstBase);
    expect(sent.pull).toMatchObject({ shown: APP_PULL.head, newer: null });
    expect(sent.local).toMatchObject({ mergeBase: APP_PULL.base, newStart: APP_PULL.firstBase });

    // A stack's layer whose own changes start where the diff does has nothing better to show.
    tab.ownStart(APP_PULL.base);
    expect(sent.pull).not.toHaveProperty('newStart');
    expect(tab.info().local).not.toHaveProperty('newStart');
    await tab.reload();
    expect(sent.local).toMatchObject({ mergeBase: APP_PULL.base });
    tab.ownStart(undefined);
    expect(sent.pull?.newStart).toBe(APP_PULL.firstBase);
    // Asked for a push that's on screen already, its diff stays where it starts.
    expect(await tab.reload(APP_PULL.head)).toBe(APP_PULL.head);
    expect(sent.local).toMatchObject({ mergeBase: APP_PULL.base, newStart: APP_PULL.firstBase });

    expect(tab.info().drawn).toBe(true);
    expect(await tab.reload()).toBe(APP_PULL.head);
    expect(sent.local).toMatchObject({ mergeBase: APP_PULL.firstBase });
    expect(sent.pull).not.toHaveProperty('newStart');
    // The diff is drawn anew.
    expect(tab.info().drawn).toBe(false);
    tab.close();
  });

  it('reads its pull request again at once as the reader asks, and leaves the head on screen', async () => {
    const replayed = replayFetch('app_e2e');
    const asked: string[] = [];
    // Each request, by its GraphQL operation's name or its method and path.
    const fetch: typeof globalThis.fetch = (input, init) => {
      const request = new Request(input, init);
      const { pathname } = new URL(request.url);
      const body: unknown =
        pathname.endsWith('/graphql') && typeof init?.body === 'string'
          ? JSON.parse(init.body)
          : undefined;
      const operation =
        typeof body === 'object' && body !== null ? Reflect.get(body, 'operationName') : undefined;
      asked.push(typeof operation === 'string' ? operation : `${request.method} ${pathname}`);
      return replayed(input, init);
    };
    const replay = replayGithub('app_e2e', { fetch });
    const git = await testGit();
    const { tab, sent } = tabFor({ github: replay.github, git });
    tab.show();
    await expect.poll(() => sent.local, { timeout: 40_000 }).toMatchObject({ kind: 'ready' });
    // Its first poll is over: the details it read are in.
    const poller = await replay.github.poller('rozed-bot');
    await expect.poll(() => poller.pullRequest(tab.pull), { timeout: 20_000 }).toBeDefined();

    // A newer push heard, here the first push's: it's offered, not shown.
    const summary: PullSummary = {
      id: 'PR_80',
      number: APP_PULL.number,
      title: TITLE,
      state: 'open',
      draft: false,
      updated_at: '2026-11-11T14:00:00Z',
      head: { ref: 'app/feature', sha: APP_PULL.firstHead },
      base: { ref: 'app/base', sha: APP_PULL.firstBase },
      fromFork: false,
      defaultBranch: 'main',
    };
    replay.pollEvent('rozed-bot', { kind: 'summary', pull: tab.pull, summary });
    await expect.poll(() => sent.pull?.newer).toBe(APP_PULL.firstHead);

    asked.length = 0;
    await tab.refresh();
    // Its poll, then its details whatever its check says.
    expect(asked).toEqual(
      expect.arrayContaining([
        `GET /repos/rozed-dev/e2e/pulls/${APP_PULL.number}`,
        'PullRequestCheck',
        'PullRequest',
      ]),
    );
    expect(sent.pull?.shown).toBe(APP_PULL.head);
    tab.close();
  });

  it('loads a push the reader was told of before the tab heard, as soon as it has', async () => {
    const replay = replayGithub('app_e2e');
    const { tab, sent } = tabFor({ github: replay.github, git: await testGit() });
    tab.show();
    await expect.poll(() => sent.local, { timeout: 40_000 }).toMatchObject({ kind: 'ready' });
    // What's on screen already asks for nothing.
    expect(await tab.reload(APP_PULL.head)).toBe(APP_PULL.head);
    expect(sent.pull?.shown).toBe(APP_PULL.head);

    const loaded = tab.reload(APP_PULL.firstHead);
    const summary: PullSummary = {
      id: 'PR_80',
      number: APP_PULL.number,
      title: TITLE,
      state: 'open',
      draft: false,
      updated_at: '2026-11-11T14:00:00Z',
      head: { ref: 'app/feature', sha: APP_PULL.firstHead },
      base: { ref: 'app/base', sha: APP_PULL.firstBase },
      fromFork: false,
      defaultBranch: 'main',
    };
    replay.pollEvent('rozed-bot', { kind: 'summary', pull: tab.pull, summary });
    expect(await loaded).toBe(APP_PULL.firstHead);
    expect(sent.pull).toMatchObject({ shown: APP_PULL.firstHead, newer: null });
    tab.close();
  });

  it('says so where GitHub has no newer push to load', async () => {
    const replay = replayGithub('app_e2e');
    const { tab, sent } = tabFor({ github: replay.github, git: await testGit() });
    tab.show();
    await expect.poll(() => sent.local, { timeout: 40_000 }).toMatchObject({ kind: 'ready' });
    await expect(tab.reload(APP_PULL.firstHead)).rejects.toMatchObject({ code: 'unavailable' });
    expect(sent.pull?.shown).toBe(APP_PULL.head);
    tab.close();
  });

  it.each([
    ['its diff is drawn', 'drawn', APP_PULL.firstHead],
    ['a comparison that ends at an earlier revision is drawn', 'drawn', APP_PULL.firstBase],
    ['a review box names it', 'stay', APP_PULL.firstHead],
  ] as const)(
    'keeps a head from the cache on screen once %s, and offers GitHub’s as a newer push',
    async (_, how, head) => {
      const { cache, git } = await saved(true);
      const gate = gated('app_e2e');
      let calls = 0;
      const beforeRead = () => {
        calls += 1;
        return calls === 1 ? Promise.reject(unanswered()) : Promise.resolve();
      };
      const { github } = replayGithub('app_e2e', { cache, fetch: gate.fetch, beforeRead });
      const { tab, sent } = tabFor({
        github,
        git,
        login: 'rozed-bot',
        repository: 'rozed-dev/e2e',
      });
      tab.show();

      // GitHub can't be asked yet: the cache's older head stands in, and the reader has it in front
      // of them.
      await expect.poll(() => sent.pull?.shown, { timeout: 20_000 }).toBe(APP_PULL.firstHead);
      tab[how](head);
      gate.open();

      // GitHub's answer no longer replaces it: it's a newer push to load.
      await expect.poll(() => sent.pull?.newer, { timeout: 40_000 }).toBe(APP_PULL.head);
      expect(sent.pull?.shown).toBe(APP_PULL.firstHead);
      expect(sent.pulls.some(({ shown }) => shown === APP_PULL.head)).toBe(false);
      // The base GitHub gave is the newer push's: this one goes on starting where it did.
      expect(tab.info().start).toEqual({ kind: 'saved' });
      tab.close();
    },
  );

  it('shows the head a poll brought before it was shown, when it opens while GitHub can’t be reached', async () => {
    // GitHub never answers this test: the poll below is the only head it hears of.
    const replay = replayGithub('app_e2e', {
      fetch: gated('app_e2e').fetch,
      beforeRead: () => Promise.reject(unanswered()),
    });
    const { github } = replay;
    const git = await testGit();
    const { tab, sent } = tabFor({ github, git, login: 'rozed-bot', repository: 'rozed-dev/e2e' });
    await tab.watch();
    replay.pollEvent('rozed-bot', {
      kind: 'summary',
      pull: tab.pull,
      summary: {
        id: 'PR_80',
        number: APP_PULL.number,
        title: TITLE,
        state: 'open',
        draft: false,
        updated_at: '2026-11-11T14:00:00Z',
        head: { ref: 'app/feature', sha: APP_PULL.firstHead },
        base: { ref: 'app/base', sha: APP_PULL.firstBase },
        fromFork: false,
        defaultBranch: 'main',
      },
    });

    tab.show();

    await expect.poll(() => sent.pull?.shown, { timeout: 10_000 }).toBe(APP_PULL.firstHead);
    // A push may have passed it since: GitHub hasn't said since the tab was shown.
    expect(tab.info()).toMatchObject({
      latest: APP_PULL.firstHead,
      provisional: true,
      saved: true,
    });
    tab.close();
  });

  it('says Lo has nothing of a pull request it never opened, until GitHub says its head', async () => {
    const read = Promise.withResolvers<void>();
    const { github } = replayGithub('app_e2e', { beforeRead: () => read.promise });
    const { tab } = tabFor({ github, git: await testGit() });
    expect(tab.info().fresh).toBeUndefined();
    tab.show();
    await expect.poll(() => tab.info().fresh, { timeout: 10_000 }).toBe(true);
    expect(tab.info()).toMatchObject({ acting: { kind: 'account', login: 'rozed-bot' } });
    read.resolve();
    await expect.poll(() => tab.info().shown, { timeout: 10_000 }).toBe(APP_PULL.head);
    expect(tab.info().fresh).toBeUndefined();
    tab.close();
  });

  it('reads again once its poller is signed in again after GitHub refuses the token, not on a timer of its own', async () => {
    const replay = replayFetch('app_e2e');
    let answering = false;
    let signedOut = true;
    const fetch: typeof globalThis.fetch = (input, init) =>
      answering ? replay(input, init) : Promise.resolve(badCredentials());
    const client = new GithubClient({
      fetch,
      urls: {
        api: 'https://api.github.com',
        web: 'https://github.com',
        uploads: 'https://uploads.github.com',
      },
      token: new Token(TOKEN),
    });
    const listeners = new Set<() => void>();
    const poller = new Poller({
      accounts: {
        client: () => Promise.resolve(client),
        account: () => ({}),
        isSignedOut: () => signedOut,
        onChange: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      login: 'rozed-bot',
      cache: new MemoryPollCache(),
    });
    onTestFinished(() => poller.stop());
    const readOnce = vi.spyOn(poller, 'readOnce');
    const github: TabGithub = {
      ...replayGithub('app_e2e').github,
      poller: () => Promise.resolve(poller),
    };
    const git = await testGit();
    const { tab, sent } = tabFor({ github, git, login: 'rozed-bot', repository: 'rozed-dev/e2e' });
    tab.show();

    await expect.poll(() => readOnce, { timeout: 10_000 }).toHaveBeenCalledTimes(1);
    await expect.poll(() => poller.status().signedOut, { timeout: 10_000 }).toBe(true);
    // With nothing kept to show, it can't open, and says why in its view's place.
    await expect
      .poll(() => sent.pull?.problem)
      .toMatchObject({
        kind: 'failed',
        cause: { kind: 'signedOut', login: 'rozed-bot' },
        details: 'Bad credentials',
        retryAt: null,
      });
    expect(sent.pull?.loading).toBe(false);
    // Past the first wait a read of its own would have taken, nothing more is asked.
    await new Promise((resolve) => setTimeout(resolve, 6_500));
    expect(readOnce).toHaveBeenCalledTimes(1);

    // Signed in again: the tab reads at once, and again as the poller hears the pull request.
    answering = true;
    signedOut = false;
    for (const listener of listeners) listener();
    await expect.poll(() => readOnce.mock.calls.length, { timeout: 10_000 }).toBeGreaterThan(1);
    await expect.poll(() => sent.pull?.header?.author, { timeout: 20_000 }).toBe('rozed-bot');
    expect(sent.pull?.problem).toBe(null);
    tab.close();
  });

  it('says why in place of its view when nobody can read it for the rate limit, and reads again at its reset', async () => {
    const git = await testGit();
    // The clock held on a whole second, with the reset a second on, past which GitHub answers
    // again: the tab's first read is refused however long it takes to come, and only the clock
    // moved on to the reset lets the read due then through.
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const start = Math.ceil(Date.now() / 1000) * 1000;
    vi.setSystemTime(start);
    const reset = start / 1000 + 1;
    const answer = replayFetch('app_e2e');
    const github: TabGithub = {
      ...replayGithub('app_e2e').github,
      anonymous: new GithubClient({
        fetch: (input, init) => (Date.now() < reset * 1000 ? limited(reset) : answer(input, init)),
        urls: GITHUB,
      }),
      accounts: () => Promise.resolve([]),
    };
    const { tab, sent } = tabFor({ github, git });
    tab.show();
    // With nothing kept to show, the tab can't open: it fails with the limit, not a wait for good.
    await expect
      .poll(() => sent.pull?.problem)
      .toMatchObject({
        kind: 'failed',
        cause: { kind: 'rateLimit', resets: reset * 1000 },
        details: 'API rate limit exceeded for 127.0.0.1.',
        retryAt: reset * 1000,
      });
    expect(sent.pull).toMatchObject({
      loading: false,
      shown: null,
      connection: { kind: 'rateLimited', login: null, until: reset * 1000 },
    });
    // The read due at the reset opens it.
    vi.setSystemTime(reset * 1000);
    await expect.poll(() => sent.pull?.header?.title, { timeout: 10_000 }).toBe(TITLE);
    expect(sent.pull).toMatchObject({ problem: null, connection: { kind: 'live' } });
    tab.close();
  });

  it('works out its account again once one signs in, while the rate limit holds nobody’s reads', async () => {
    const reset = Math.floor(Date.now() / 1000) + 3600;
    const { github, signIn } = signedOutAccount(() => limited(reset));
    const git = await testGit();
    const { tab, sent } = tabFor({ github, git });
    tab.show();
    await expect
      .poll(() => sent.pull?.problem)
      .toMatchObject({ kind: 'failed', cause: { kind: 'rateLimit', resets: reset * 1000 } });
    // Signed in, the account's own limit reads it, long before nobody's resets.
    signIn();
    tab.accountAdded('rozed-bot');
    await expect.poll(() => sent.pull?.acting).toEqual({ kind: 'account', login: 'rozed-bot' });
    await expect.poll(() => sent.pull?.header?.title).toBe(TITLE);
    expect(sent.pull?.problem).toBe(null);
    tab.close();
  });

  it('waits on its loading view while nobody can reach GitHub, says so once that lasts, and opens once GitHub answers', async () => {
    const answer = replayFetch('app_e2e');
    let reachable = false;
    const github: TabGithub = {
      ...replayGithub('app_e2e').github,
      anonymous: new GithubClient({
        fetch: (input, init) =>
          reachable
            ? answer(input, init)
            : Promise.reject(new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } })),
        urls: GITHUB,
      }),
      accounts: () => Promise.resolve([]),
    };
    const git = await testGit();
    const { tab, sent, lines } = tabFor({ github, git, offlineAfter: 1_500 });
    tab.show();
    // A blip says nothing: the read failed, and the tab stays on its loading view, still loading
    // until the next read.
    await expect.poll(() => lines.some((line) => line.startsWith('reading'))).toBe(true);
    expect(sent.pull).toMatchObject({
      loading: true,
      problem: null,
      header: null,
      connection: { kind: 'live' },
    });
    // Once it lasts, it says why in its view's place, as its chip does.
    await expect
      .poll(() => sent.pull?.problem, { timeout: 5_000 })
      .toMatchObject({ kind: 'failed', cause: { kind: 'offline' } });
    expect(sent.pull?.connection).toMatchObject({ kind: 'offline', cause: { kind: 'offline' } });
    // The read due next opens it.
    reachable = true;
    await expect.poll(() => sent.pull?.header?.title, { timeout: 10_000 }).toBe(TITLE);
    expect(sent.pull).toMatchObject({ problem: null, connection: { kind: 'live' } });
    tab.close();
  });

  it('says at once that GitHub is out of reach where the reader asks for what’s new', async () => {
    const github: TabGithub = {
      ...replayGithub('app_e2e').github,
      anonymous: new GithubClient({
        fetch: () =>
          Promise.reject(new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } })),
        urls: GITHUB,
      }),
      accounts: () => Promise.resolve([]),
    };
    const { tab, sent, lines } = tabFor({ github, git: await testGit() });
    tab.show();
    await expect.poll(() => lines.some((line) => line.startsWith('reading'))).toBe(true);
    expect(sent.pull).toMatchObject({ problem: null, connection: { kind: 'live' } });
    await tab.refresh();
    expect(sent.pull).toMatchObject({
      problem: { kind: 'failed', cause: { kind: 'offline' } },
      connection: { kind: 'offline' },
    });
    tab.close();
  });

  it('says the account GitHub signed out, where nobody’s read is refused, and opens as it once signed in again', async () => {
    const { github, signIn } = signedOutAccount(() => Promise.resolve(badCredentials()));
    const git = await testGit();
    const { tab, sent } = tabFor({ github, git });
    tab.show();
    await expect
      .poll(() => sent.pull?.problem)
      .toMatchObject({ kind: 'failed', cause: { kind: 'signedOut', login: 'rozed-bot' } });
    expect(sent.pull?.acting).toEqual({ kind: 'anonymous' });
    expect(sent.pull?.loading).toBe(false);

    // Signed in again: the tab works out its account again, which sees it.
    signIn();
    tab.accountAdded('rozed-bot');
    await expect.poll(() => sent.pull?.acting).toEqual({ kind: 'account', login: 'rozed-bot' });
    await expect.poll(() => sent.pull?.header?.title).toBe(TITLE);
    expect(sent.pull?.problem).toBe(null);
    tab.close();
  });

  it('says the account GitHub signed out, not that none can see it, where nobody finds no such pull request', async () => {
    const { github } = signedOutAccount(hidden);
    const git = await testGit();
    const { tab, sent } = tabFor({ github, git });
    tab.show();
    await expect
      .poll(() => sent.pull?.problem)
      .toMatchObject({ kind: 'notFound', cause: { kind: 'signedOut', login: 'rozed-bot' } });
    tab.close();
  });

  it('works out its account again when the one it acted as is removed', async () => {
    const replay = replayGithub('app_e2e');
    const git = await testGit();
    const { tab, sent, kept } = tabFor({ github: replay.github, git });
    tab.show();
    await expect.poll(() => sent.pull?.header?.title).toBe(TITLE);

    const poller = replay.pollers.get('rozed-bot');
    replay.removeAccount('rozed-bot');
    tab.accountGone('ROZED-BOT');

    expect(kept).toContainEqual({ login: null });
    expect(poller?.watches(tab.pull)).toBe(false);
    // What was typed as it went with it.
    expect(tab.info().acted).toBeUndefined();
    // It opens again: with no account left, without signing in, as a public repository.
    await expect.poll(() => sent.pull?.acting).toEqual({ kind: 'anonymous' });
    await expect.poll(() => sent.pull?.header?.title).toBe(TITLE);
    tab.close();
  });

  describe('given another account', () => {
    const LOGINS = ['rozed-bot', 'elle-kzn'];

    /** GitHub with two accounts that can see the pull request, and a tab opened as the first. */
    async function opened(fetches: Readonly<Record<string, typeof globalThis.fetch>> = {}) {
      const replay = replayGithub('app_e2e', { logins: LOGINS, fetches });
      const { github } = replay;
      const git = await testGit();
      const made = tabFor({ github, git, login: 'rozed-bot', repository: 'rozed-dev/e2e' });
      const elle = replay.pollers.get('elle-kzn');
      const bot = replay.pollers.get('rozed-bot');
      if (!elle || !bot) throw new Error('both accounts have pollers');
      return { ...made, elle, bot, replay };
    }

    it('acts as it at once, keeping what isn’t the account’s, and reads it again', async () => {
      const { tab, sent, kept, elle, bot } = await opened();
      tab.show();
      await expect.poll(() => sent.local, { timeout: 40_000 }).toMatchObject({ kind: 'ready' });
      await expect.poll(() => sent.files.at(-1)?.total).toBe(7);
      await expect.poll(() => sent.pull?.header?.author).toBe('rozed-bot');
      const before = sent.pull;
      const locals = sent.locals.length;
      const files = sent.files.at(-1);

      tab.actAs(elle);

      // In the same breath: nothing else of it changed.
      expect(sent.pull).toEqual({
        ...before,
        acting: { kind: 'account', login: 'elle-kzn' },
        reading: true,
      });
      expect(tab.info().acting).toEqual({ kind: 'account', login: 'elle-kzn' });
      expect(kept).toContainEqual({ login: 'elle-kzn' });
      expect(bot.watches(tab.pull)).toBe(false);
      expect(sent.files.at(-1)?.files.map(({ path }) => path)).toEqual(
        files?.files.map(({ path }) => path),
      );
      expect(sent.files.at(-1)?.files.every(({ viewed }) => viewed === 'unviewed')).toBe(true);

      await expect.poll(() => sent.pull?.reading, { timeout: 20_000 }).toBeUndefined();
      expect(sent.pull).toEqual({ ...before, acting: { kind: 'account', login: 'elle-kzn' } });
      expect(elle.watches(tab.pull)).toBe(true);
      expect(elle.open?.equals(tab.pull)).toBe(true);
      // The copy wasn't fetched or opened again.
      expect(sent.locals).toHaveLength(locals);

      // The same account again changes nothing.
      const said = sent.pulls.length;
      tab.actAs(elle);
      expect(sent.pulls).toHaveLength(said);
      tab.close();
    });

    it('takes in nothing begun as the account before, however late it comes', async () => {
      const answer = Promise.withResolvers<Response>();
      const asked = Promise.withResolvers<void>();
      const { tab, sent, elle } = await opened({
        'rozed-bot': async () => {
          asked.resolve();
          return (await answer.promise).clone();
        },
      });
      tab.show();
      await asked.promise;

      tab.actAs(elle);
      await expect.poll(() => sent.pull?.header?.title, { timeout: 20_000 }).toBe(TITLE);
      const said = sent.pulls.length;
      // What the account before ran into would say the pull request can't be seen.
      answer.resolve(Response.json({ message: 'Not Found' }, { status: 404 }));
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(sent.pulls).toHaveLength(said);
      expect(sent.pull).toMatchObject({
        acting: { kind: 'account', login: 'elle-kzn' },
        problem: null,
      });
      tab.close();
    });

    it('keeps the account it was given when working one out comes after it', async () => {
      const found = Promise.withResolvers<RepoAccount>();
      const replay = replayGithub('app_e2e', { logins: LOGINS });
      const github: TabGithub = { ...replay.github, accountForRepo: () => found.promise };
      const { tab, sent, kept } = tabFor({ github, git: await testGit() });
      tab.show();
      await new Promise((resolve) => setImmediate(resolve));
      const elle = replay.pollers.get('elle-kzn');
      if (!elle) throw new Error('elle-kzn has a poller');

      tab.actAs(elle);
      found.resolve({
        repo: new RepoRef('rozed-dev', 'e2e'),
        choice: { kind: 'account', login: 'rozed-bot' },
        visible: ['rozed-bot'],
        remembered: {},
        problems: [],
      });

      await expect.poll(() => sent.pull?.header?.title, { timeout: 20_000 }).toBe(TITLE);
      expect(sent.pull?.acting).toEqual({ kind: 'account', login: 'elle-kzn' });
      expect(kept.map(({ login }) => login).filter((login) => login !== undefined)).toEqual([
        'elle-kzn',
      ]);
      tab.close();
    });

    it('isn’t the account of a question answered meanwhile', async () => {
      const writing = Promise.withResolvers<void>();
      const replay = replayGithub('app_e2e', { logins: LOGINS });
      const github: TabGithub = {
        ...replay.github,
        rememberAccountForOwner: () => writing.promise,
      };
      const { tab, sent } = tabFor({ github, git: await testGit() });
      tab.show();
      await expect.poll(() => sent.pull?.problem?.kind).toBe('ask');
      const chosen = tab.choose('rozed-bot');
      const elle = replay.pollers.get('elle-kzn');
      if (!elle) throw new Error('elle-kzn has a poller');
      tab.actAs(elle);
      writing.resolve();
      await chosen;
      expect(sent.pull?.acting).toEqual({ kind: 'account', login: 'elle-kzn' });
      tab.close();
    });

    it('is read as it’s next shown, while it isn’t on screen', async () => {
      const { tab, sent, elle } = await opened();
      tab.show();
      await expect.poll(() => sent.pull?.header?.title, { timeout: 20_000 }).toBe(TITLE);
      tab.hide();
      tab.actAs(elle);
      expect(sent.pull).toMatchObject({
        acting: { kind: 'account', login: 'elle-kzn' },
        reading: true,
      });
      await expect.poll(() => elle.watches(tab.pull)).toBe(true);
      expect(elle.open).toBeUndefined();
      tab.show();
      await expect.poll(() => elle.open?.equals(tab.pull)).toBe(true);
      await expect.poll(() => sent.pull?.reading, { timeout: 20_000 }).toBeUndefined();
      tab.close();
    });

    it('says why, as any read that fails does, when the account turns out not to see it', async () => {
      const { tab, sent, elle } = await opened({ 'elle-kzn': hidden });
      tab.show();
      await expect.poll(() => sent.pull?.header?.title, { timeout: 20_000 }).toBe(TITLE);
      tab.actAs(elle);
      await expect
        .poll(() => sent.pull?.problem, { timeout: 20_000 })
        .toMatchObject({ kind: 'notFound', cause: { kind: 'hidden', login: 'elle-kzn' } });
      // Nothing it shows is the account's own.
      expect(sent.pull?.reading).toBe(true);
      tab.close();
    });
  });

  describe('opened as nobody, of a public pull request', () => {
    it('goes on as the account added, with what it shows in place', async () => {
      const { tab, sent, kept, add } = await readAsNobody();
      const before = sent.pulls.length;
      add('rozed-bot');
      await expect.poll(() => sent.pull?.acting).toEqual({ kind: 'account', login: 'rozed-bot' });
      await expect.poll(() => sent.pull?.reading, { timeout: 20_000 }).toBeUndefined();
      // Its header was never away, as it would be in a tab that opened again.
      const since = sent.pulls.slice(before);
      expect(since.every((each) => each.header?.title === TITLE && each.problem === null)).toBe(
        true,
      );
      expect(kept.findLast((each) => 'login' in each)).toEqual({ login: 'rozed-bot' });
      tab.close();
    });

    it('stays nobody’s where the account added can’t see it', async () => {
      const { tab, sent, add } = await readAsNobody({ fetches: { 'rozed-bot': hidden } });
      const said = sent.pulls.length;
      add('rozed-bot');
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(sent.pulls).toHaveLength(said);
      expect(sent.pull).toMatchObject({ acting: { kind: 'anonymous' }, problem: null });
      tab.close();
    });
  });

  describe('opened as nobody, of a pull request nobody can see without signing in', () => {
    it('opens again as the account added, which may see it', async () => {
      const { github, add } = unseen();
      const git = await testGit();
      const { tab, sent } = tabFor({ github, git });
      tab.show();
      await expect
        .poll(() => sent.pull?.problem)
        .toMatchObject({ kind: 'notFound', cause: { kind: 'private', signedIn: false } });
      expect(sent.pull?.acting).toEqual({ kind: 'anonymous' });

      // Signed in: the tab works out its account again, and the account sees it.
      add();
      tab.accountAdded('rozed-bot');
      await expect.poll(() => sent.pull?.acting).toEqual({ kind: 'account', login: 'rozed-bot' });
      await expect.poll(() => sent.pull?.header?.title).toBe(TITLE);
      expect(sent.pull?.problem).toBe(null);
      tab.close();
    });

    it('works out its account again on Try again, and opens nothing else again on a sign-in', async () => {
      const { github, add } = unseen();
      const git = await testGit();
      const { tab, sent } = tabFor({ github, git });
      tab.show();
      await expect.poll(() => sent.pull?.problem?.kind).toBe('notFound');
      add();
      tab.retry();
      await expect.poll(() => sent.pull?.acting).toEqual({ kind: 'account', login: 'rozed-bot' });
      await expect.poll(() => sent.pull?.header?.title).toBe(TITLE);
      // Open as the account, a tab has nothing to look for again: another sign-in leaves it be.
      const before = sent.pulls.length;
      tab.accountAdded('rozed-bot');
      expect(sent.pulls.length).toBe(before);
      expect(sent.pull?.acting).toEqual({ kind: 'account', login: 'rozed-bot' });
      tab.close();
    });
  });

  it('says GitHub has answered its checks with an error for a minute, until one comes in, and checks again as asked', async () => {
    const replay = replayGithub('app_e2e');
    const git = await testGit();
    const { tab, sent } = tabFor({ github: replay.github, git });
    tab.show();
    await expect.poll(() => sent.pull?.header?.title).toBe(TITLE);
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const start = Date.now();
    /** A check GitHub answers with an error, `after` the first that did. */
    const fails = (after: number) => {
      vi.setSystemTime(start + after);
      const error = { kind: 'api' as const, status: 502, message: 'Bad Gateway', errors: [] };
      replay.pollEvent('rozed-bot', { kind: 'failed', target: tab.pull, error });
    };
    const checkComesIn = () =>
      replay.pollEvent('rozed-bot', { kind: 'recovered', target: tab.pull });
    fails(0);
    fails(50_000);
    expect(sent.pull?.connection).toEqual({ kind: 'live' });
    // One that comes in starts it over, and one that fails says nothing however long ago it was.
    checkComesIn();
    fails(55_000);
    vi.setSystemTime(start + 200_000);
    tab.show();
    expect(sent.pull?.connection).toEqual({ kind: 'live' });
    fails(200_000);
    const failing = {
      connection: {
        kind: 'failing',
        cause: { kind: 'github' },
        error: expect.stringMatching('502'),
      },
      // What's on screen stays, with when it was last checked.
      header: { title: TITLE },
      problem: null,
      checked: expect.any(Number),
    };
    expect(sent.pull).toMatchObject(failing);
    // Trying again has it checked now, and goes on saying so until a check comes in.
    const refresh = vi.spyOn(replay.pollers.get('rozed-bot')!, 'refresh').mockResolvedValue();
    tab.retry();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(sent.pull).toMatchObject(failing);
    checkComesIn();
    expect(sent.pull?.connection).toEqual({ kind: 'live' });
    expect(sent.pull).not.toHaveProperty('checked');
    tab.close();
  });

  it('says what reading it ran into, and an organization’s link to fix it, until it can be read', async () => {
    const replay = replayGithub('app_e2e');
    const git = await testGit();
    const { tab, sent } = tabFor({ github: replay.github, git });
    tab.show();
    await expect.poll(() => sent.pull?.header?.title).toBe(TITLE);

    replay.pollEvent('rozed-bot', {
      kind: 'failed',
      target: tab.pull,
      error: new GithubError({
        kind: 'ssoRequired',
        message: 'Resource protected by organization SAML enforcement.',
        url: 'https://github.com/orgs/rozed-dev/sso?authorization_request=x',
      }).detail,
    });

    await expect
      .poll(() => sent.pull?.problem)
      .toEqual({
        kind: 'blocked',
        cause: { kind: 'sso', org: 'rozed-dev' },
        details: expect.stringContaining('SAML'),
        links: [
          {
            label: 'Authorize on GitHub',
            url: 'https://github.com/orgs/rozed-dev/sso?authorization_request=x',
          },
        ],
      });
    // Nothing about it changed meanwhile, so nothing else says so.
    replay.pollEvent('rozed-bot', { kind: 'recovered', target: tab.pull });
    await expect.poll(() => sent.pull?.problem).toBeNull();
    tab.close();
  });
});

/** What a request GitHub never answered fails with. */
function unanswered(): GithubError {
  return new GithubError({
    kind: 'network',
    failure: 'offline',
    message: 'GitHub can’t be reached',
  });
}

/** Does nothing: what a promise not yet settled is settled with. */
function nothing(): void {
  // Replaced once the promise exists.
}

describe('working out the account while GitHub doesn’t answer', () => {
  const URLS: GitHubUrls = {
    api: 'https://api.github.com',
    web: 'https://github.com',
    uploads: 'https://uploads.github.com',
  };
  const status = { status: 'missing', install: { commands: ['xcode-select --install'] } } as const;
  const noGit: LocalGit = {
    status,
    cache: undefined,
    onStatus: () => undefined,
    onCache: () => () => undefined,
    check: () => Promise.resolve(status),
    setCap: () => Promise.resolve(),
  };

  /**
   * GitHub with two accounts, neither remembered, so it's asked which can see the repository, which
   * `check` answers, counting calls.
   */
  function lookingUp(check: () => Promise<RepoAccount>) {
    const asked = { count: 0 };
    const github: TabGithub = {
      anonymous: new GithubClient({ fetch: () => Promise.reject(unanswered()), urls: URLS }),
      accounts: () =>
        Promise.resolve(
          ['rozed-bot', 'other-bot'].map((login, index) => ({
            account: {
              login,
              userId: index + 1,
              source: 'deviceFlow',
              scopes: [],
              addedAt: 0,
            },
            signedOut: undefined,
            cantSave: false,
            needsKeyring: false,
          })),
        ),
      client: () => Promise.reject(unanswered()),
      poller: () => Promise.reject(new Error('no poller in this test')),
      accountForRepo: () => {
        asked.count += 1;
        return check();
      },
      remembered: () => Promise.resolve({}),
      recent: () => [],
      rememberAccountForOwner: () => Promise.resolve(),
    };
    return { github, asked };
  }

  /** A tab of the e2e pull request on `github`, with no git. */
  function tabOn(github: TabGithub) {
    const sent = published();
    const tab = new PullTab({
      id: 't1',
      link: E2E,
      github,
      git: noGit,
      publish: sent.publish,
      keep: () => undefined,
      acting: () => [],
      log: () => undefined,
    });
    return { tab, sent };
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks again after 5 s, doubling each time it gets no answer', async () => {
    vi.useFakeTimers();
    const { github, asked } = lookingUp(() => Promise.reject(unanswered()));
    const { tab, sent } = tabOn(github);
    tab.show();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked.count).toBe(1);
    expect(sent.pull?.problem).toMatchObject({ kind: 'failed', retryAt: Date.now() + 5_000 });

    const counts: number[] = [];
    for (const wait of [5_000, 10_000, 20_000, 40_000]) {
      await vi.advanceTimersByTimeAsync(wait - 1);
      counts.push(asked.count);
      await vi.advanceTimersByTimeAsync(1);
      counts.push(asked.count);
    }
    expect(counts).toEqual([1, 2, 2, 3, 3, 4, 4, 5]);
    tab.close();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(asked.count).toBe(5);
  });

  it('asks nothing more once the tab closes while it waits for an answer', async () => {
    vi.useFakeTimers();
    let fail: (error: unknown) => void = nothing;
    const { github, asked } = lookingUp(
      () =>
        new Promise<RepoAccount>((_resolve, reject) => {
          fail = reject;
        }),
    );
    const { tab } = tabOn(github);
    tab.show();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked.count).toBe(1);

    tab.close();
    fail(unanswered());
    await vi.advanceTimersByTimeAsync(10 * 60_000);

    expect(asked.count).toBe(1);
  });
});
