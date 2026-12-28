import { renameSync } from 'node:fs';
import { join } from 'node:path';

import {
  type Activity,
  type FetchedPull,
  GitError,
  type GitStatus,
  type Oid,
  type OpenOptions,
  parseOid,
  type PullRequestRefs,
} from '@lo/git';
import { APP_PULL, git, STACK_PULLS, writeAppRemote, writeStackRemote } from '@lo/testing/git';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LocalGit } from '../../../main/git.ts';
import type { LocalState } from '../contract.ts';
import {
  type Clone,
  type CopyGit,
  gitSaid,
  failureOf,
  folderToShow,
  LocalCopy,
  paced,
  PROGRESS_EVERY,
  retryWait,
} from './local.ts';
import { appRemote, folder, testGit } from './test/support.ts';

/** Where the e2e repository's clone is, in the cache a test makes. */
const CLONE = expect.stringMatching(/\/repos\/github\.com\/rozed-dev\/e2e\.git$/);

const REFS: PullRequestRefs = {
  number: APP_PULL.number,
  head: parseOid(APP_PULL.head),
  baseBranch: 'app/base',
  base: parseOid(APP_PULL.base),
};

/** `refs`' head on screen, on its base, as GitHub said unless not `said`, or with `more`. */
function on(
  refs: PullRequestRefs,
  more: { head?: string; from?: string | undefined; said?: boolean } = {},
) {
  const { head = refs.head, from, said = true } = more;
  if (head === undefined || refs.base === undefined) throw new Error('No head, or no base.');
  return { head, base: { branch: refs.baseBranch, sha: refs.base, said }, from };
}

/**
 * A local copy of the e2e pull request, or the pull request numbered `number`, in `git`'s cache,
 * with what it says collected.
 */
function copyIn<R extends Clone>(
  localGit: CopyGit<R>,
  token?: () => Promise<string | undefined>,
  number: number = APP_PULL.number,
  held?: () => boolean,
) {
  const states: LocalState[] = [];
  const lines: string[] = [];
  const local = new LocalCopy({
    git: localGit,
    repository: { owner: 'rozed-dev', name: 'e2e' },
    number,
    token,
    held,
    changed: (state) => states.push(state),
    log: (line) => lines.push(line),
  });
  return { local, states, lines, last: () => states.at(-1) };
}

/**
 * Git with a clone that stands in for one: it hands the copy what git is doing as `tell` says,
 * ends its fetch once `fetched` is resolved, and finds where the head branched once `branched` is.
 */
function fakeGit() {
  const fetched = Promise.withResolvers<FetchedPull>();
  const branched = Promise.withResolvers<Oid | undefined>();
  let progress: OpenOptions['progress'];
  const clone: Clone = {
    offline: false,
    folder: '/cache/e2e.git',
    hasPull: () => Promise.resolve(false),
    fetchPull: () => fetched.promise,
    fetchCommit: () => Promise.resolve(),
    fetchCommits: () => Promise.resolve([]),
    branchBase: () => Promise.resolve(undefined),
    hasCommit: () => Promise.resolve(true),
    mergeBase: () => branched.promise,
    isAncestor: () => Promise.resolve(false),
    compareRevisions: () => Promise.reject(new Error('It compares nothing.')),
    close: () => undefined,
  };
  const localGit: CopyGit<Clone> = {
    status: undefined,
    cache: {
      open: (_owner, _name, options) => {
        progress = options.progress;
        return Promise.resolve(clone);
      },
    },
  };
  const tell = (...activities: Activity[]): void => {
    for (const activity of activities) progress?.(activity);
  };
  return { localGit, fetched, branched, tell };
}

const connecting: Activity = { kind: 'connecting', elapsed: 10 };

/** Git receiving objects, `percent` of the way. */
const receiving = (percent: number): Activity => ({
  kind: 'transferring',
  elapsed: 10,
  progress: { stage: 'Receiving objects', done: percent, total: 100 },
});

/** How far git had got, as each state said while fetching said it. */
const progressIn = (states: readonly LocalState[]): (string | null)[] =>
  states.flatMap((state) => (state.kind === 'fetching' ? [state.progress] : []));

/** Where `states` had the changes start, in turn. */
const startsIn = (states: readonly LocalState[]) =>
  states
    .flatMap((state) => (state.kind === 'ready' ? [state.mergeBase] : []))
    .filter((start, at, all) => start !== all[at - 1]);

describe('retryWait', () => {
  it('waits 5 s after the first failure, doubling to 5 minutes', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 20].map(retryWait)).toEqual([
      5_000, 10_000, 20_000, 40_000, 80_000, 160_000, 300_000, 300_000, 300_000,
    ]);
  });
});

/** A fetch that failed as @lo/git says. */
const fetchFailing = (failure: 'network' | 'auth' | 'refNotFound' | 'timedOut') =>
  new GitError({ kind: 'fetch', what: 'pull request #1', failure, message: 'fatal: …' });

describe('failureOf', () => {
  it('tries again when waiting may help, as @lo/git says', () => {
    expect(failureOf(fetchFailing('network'))).toMatchObject({ failure: 'network', retry: true });
    expect(failureOf(fetchFailing('timedOut'))).toMatchObject({ failure: 'timedOut', retry: true });
    // A failure on this computer is the copy's own, not GitHub's.
    expect(failureOf(new GitError({ kind: 'busy', message: 'held' }))).toMatchObject({
      failure: 'local',
      retry: true,
    });
    // A copy that can't be trusted, held open, says by what, with why it can't be trusted.
    expect(
      failureOf(new GitError({ kind: 'busy', message: 'it was changed', held: 'servers' })),
    ).toMatchObject({ failure: 'heldByServers', said: 'it was changed', retry: true });
    // Git's own words are what Details holds.
    expect(failureOf(fetchFailing('network')).said).toBe('fatal: …');
    expect(failureOf(new Error('something else'))).toEqual({
      failure: 'local',
      said: 'something else',
      message: 'something else',
      retry: true,
    });
  });

  it("doesn't when it can't: an account that can't see it, a missing ref, a full disk, a lost commit", () => {
    expect(failureOf(fetchFailing('auth'))).toMatchObject({ failure: 'auth', retry: false });
    expect(failureOf(fetchFailing('refNotFound'))).toMatchObject({ retry: false });
    expect(failureOf(new GitError({ kind: 'diskFull' }))).toMatchObject({
      failure: 'diskFull',
      retry: false,
    });
    expect(failureOf(new GitError({ kind: 'unavailable', oid: APP_PULL.head }))).toMatchObject({
      failure: 'unavailable',
      retry: false,
    });
  });
});

describe('gitSaid', () => {
  it('says how far git has got in its own form, and nothing while it waits or connects', () => {
    expect(gitSaid({ kind: 'connecting', elapsed: 10 })).toBe(undefined);
    expect(gitSaid({ kind: 'preparing', elapsed: 10 })).toBe(undefined);
    expect(gitSaid({ kind: 'waitingForLock', waited: 10, holder: 'repacking' })).toBe(undefined);
    expect(
      gitSaid({
        kind: 'transferring',
        elapsed: 10,
        progress: { stage: 'Receiving objects', done: 555, total: 1234 },
      }),
    ).toBe('Receiving objects: 44% (555/1234)');
    expect(
      gitSaid({
        kind: 'preparing',
        elapsed: 10,
        progress: { stage: 'Enumerating objects', done: 12 },
      }),
    ).toBe('Enumerating objects: 12');
  });
});

describe('paced', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('says calls made together once, with the last, and calls within the wait once it’s up', async () => {
    vi.useFakeTimers();
    let line = '';
    const said: string[] = [];
    const say = paced(100, () => said.push(line));
    for (line of ['a', 'b', 'c']) say();
    expect(said).toEqual([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(said).toEqual(['c']);

    line = 'd';
    say();
    await vi.advanceTimersByTimeAsync(40);
    line = 'e';
    say();
    await vi.advanceTimersByTimeAsync(59);
    expect(said).toEqual(['c']);
    await vi.advanceTimersByTimeAsync(1);
    expect(said).toEqual(['c', 'e']);

    // Longer than the wait after the last said, a call is said once the code making it is done.
    await vi.advanceTimersByTimeAsync(100);
    line = 'f';
    say();
    await vi.advanceTimersByTimeAsync(0);
    expect(said).toEqual(['c', 'e', 'f']);
  });

  it('keeps time as the wall clock steps back', async () => {
    vi.useFakeTimers();
    let said = 0;
    const say = paced(100, () => (said += 1));
    say();
    await vi.advanceTimersByTimeAsync(0);
    vi.setSystemTime(Date.now() - 60 * 60_000);
    await vi.advanceTimersByTimeAsync(100);
    say();
    await vi.advanceTimersByTimeAsync(0);
    expect(said).toBe(2);
  });
});

/** A local copy fetching from a stand-in clone, on fake timers, with what it has said settled. */
async function fetching() {
  vi.useFakeTimers();
  const fake = fakeGit();
  const copy = copyIn(fake.localGit);
  copy.local.want(REFS);
  copy.local.show(on(REFS));
  await vi.advanceTimersByTimeAsync(0);
  expect(copy.states).toEqual([{ kind: 'fetching', progress: null, attempt: 1 }]);
  return { ...fake, ...copy };
}

describe('a local copy saying what git is doing', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it(`says it at most every ${PROGRESS_EVERY} ms, with the latest`, async () => {
    const { tell, states } = await fetching();
    // What git did since the copy last heard comes together: the latest is said.
    tell(connecting, receiving(10), receiving(20));
    await vi.advanceTimersByTimeAsync(0);
    expect(progressIn(states)).toEqual([null, 'Receiving objects: 20% (20/100)']);

    tell(receiving(30));
    await vi.advanceTimersByTimeAsync(40);
    tell(receiving(40));
    await vi.advanceTimersByTimeAsync(PROGRESS_EVERY - 41);
    expect(progressIn(states)).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(progressIn(states)).toEqual([
      null,
      'Receiving objects: 20% (20/100)',
      'Receiving objects: 40% (40/100)',
    ]);
  });

  it('gives the tab what it last said, not what’s waiting to be said', async () => {
    const { tell, local, last } = await fetching();
    tell(connecting);
    await vi.advanceTimersByTimeAsync(0);
    tell(receiving(10));
    // The tab, sending the copy's state for reasons of its own, sends what the window has.
    expect(local.state).toEqual(last());
    tell(connecting);
    await vi.advanceTimersByTimeAsync(PROGRESS_EVERY);
    expect(local.state).toEqual(last());
    // Connecting again, git says nothing of how far it has got.
    expect(last()).toMatchObject({ kind: 'fetching', progress: null });
  });

  it('says nothing between the fetch ending and the head on screen being ready', async () => {
    const { tell, fetched, branched, states, last } = await fetching();
    tell(receiving(10));
    await vi.advanceTimersByTimeAsync(0);
    // A line still waiting to be said as the fetch ends, and working out where the head branched
    // taking longer than the wait.
    tell(receiving(50));
    fetched.resolve({
      head: parseOid(APP_PULL.head),
      headSource: { kind: 'pullRef' },
      baseTip: parseOid(APP_PULL.base),
      baseSource: 'branch',
    });
    await vi.advanceTimersByTimeAsync(PROGRESS_EVERY * 3);
    expect(states.map((state) => state.kind)).toEqual(['fetching', 'fetching']);

    branched.resolve(parseOid(APP_PULL.base));
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toEqual({
      kind: 'ready',
      head: APP_PULL.head,
      base: APP_PULL.base,
      mergeBase: APP_PULL.base,
      offline: false,
      folder: '/cache/e2e.git',
    });
  });
});

/** What `act` threw, if it threw. */
function thrownBy(act: () => unknown): unknown {
  try {
    act();
  } catch (error) {
    return error;
  }
  return undefined;
}

/** Whether a folder is on the disk, where only the e2e repository's clone is. */
const there = (path: string) => path === '/cache/e2e.git';

describe('where a local copy is', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('says its folder with ~ for the home folder, and keeps it whole to show and copy', async () => {
    vi.useFakeTimers();
    const { localGit, fetched, branched } = fakeGit();
    const states: LocalState[] = [];
    const local = new LocalCopy({
      git: localGit,
      repository: { owner: 'rozed-dev', name: 'e2e' },
      number: APP_PULL.number,
      changed: (state) => states.push(state),
      log: () => undefined,
      home: '/cache',
    });
    local.want(REFS);
    local.show(on(REFS));
    await vi.advanceTimersByTimeAsync(0);
    expect(local.folder).toBe(undefined);
    fetched.resolve({
      head: parseOid(APP_PULL.head),
      headSource: { kind: 'pullRef' },
      baseTip: parseOid(APP_PULL.base),
      baseSource: 'branch',
    });
    branched.resolve(parseOid(APP_PULL.base));
    await vi.advanceTimersByTimeAsync(0);
    expect(states.at(-1)).toMatchObject({ kind: 'ready', folder: '~/e2e.git' });
    expect(local.folder).toBe('/cache/e2e.git');
  });

  it('is shown once it’s ready, and refused once its folder is gone', () => {
    expect(folderToShow('/cache/e2e.git', there)).toBe('/cache/e2e.git');
    expect(thrownBy(() => folderToShow(undefined, there))).toMatchObject({
      code: 'notReady',
      message: 'The local copy isn’t ready.',
    });
    // Deleted outside Lo: Finder would show nothing, so it says why.
    expect(thrownBy(() => folderToShow('/cache/gone.git', there))).toMatchObject({
      code: 'gone',
      message: 'Its folder was moved or deleted.',
    });
  });
});

/** A commit no clone has. */
const LACKING = parseOid('f'.repeat(40));

describe('a local copy', { timeout: 60_000 }, () => {
  it('fetches the pull request and says the head on screen is ready, with its base', async () => {
    const localGit = await testGit();
    const asked: string[] = [];
    const { local, states, last } = copyIn(localGit, () => {
      asked.push('token');
      return Promise.resolve('gho_FAKE_TOKEN');
    });
    local.want(REFS);
    local.show(on(REFS));

    await expect.poll(last, { timeout: 40_000 }).toEqual({
      kind: 'ready',
      head: APP_PULL.head,
      base: APP_PULL.base,
      mergeBase: APP_PULL.base,
      offline: false,
      folder: CLONE,
    });
    expect(states[0]).toEqual({ kind: 'fetching', progress: null, attempt: 1 });
    // The token is read as the fetch starts, and only for it.
    expect(asked).toEqual(['token']);
    const clone = localGit.cache?.repoFolder('rozed-dev', 'e2e') ?? '';
    expect(git(clone, 'rev-parse', `refs/lo/pull/${APP_PULL.number}/head`)).toBe(APP_PULL.head);

    // Asked again for what it has, it fetches nothing more.
    const said = states.length;
    local.want(REFS);
    expect(states.length).toBe(said);
    local.close();
  });

  it('finds where a merged pull request branched from GitHub’s base, not the branch it merged into', async () => {
    // The base branch fast-forwarded to the head, as a merge can leave it.
    const remote = writeAppRemote(folder());
    git(
      join(new URL(remote).pathname, 'rozed-dev', 'e2e.git'),
      'update-ref',
      'refs/heads/app/base',
      APP_PULL.head,
    );
    const localGit = await testGit(remote);
    const { local, last } = copyIn(localGit);
    local.want(REFS);
    local.show(on(REFS));

    await expect.poll(last, { timeout: 40_000 }).toEqual({
      kind: 'ready',
      head: APP_PULL.head,
      base: APP_PULL.base,
      mergeBase: APP_PULL.base,
      offline: false,
      folder: CLONE,
    });
    local.close();
  });

  it('starts where the head meets GitHub’s base, whatever became of the branch since', async () => {
    // The base branch put back to an older commit, as a lower layer's is once it's amended: GitHub
    // still compares the head with the commit it had.
    const remote = writeAppRemote(folder());
    git(
      join(new URL(remote).pathname, 'rozed-dev', 'e2e.git'),
      'update-ref',
      'refs/heads/app/base',
      APP_PULL.firstBase,
    );
    const { local, last } = copyIn(await testGit(remote));
    local.want(REFS);
    local.show(on(REFS));
    await expect.poll(last, { timeout: 40_000 }).toMatchObject({
      kind: 'ready',
      base: APP_PULL.base,
      mergeBase: APP_PULL.base,
    });
    local.close();
  });

  it('starts from the base branch as it is where the clone can’t get GitHub’s base', async () => {
    const { local, last, lines } = copyIn(await testGit());
    const gone = { ...REFS, base: parseOid('f'.repeat(40)) };
    local.want(gone);
    local.show(on(gone));
    await expect.poll(last, { timeout: 40_000 }).toMatchObject({
      kind: 'ready',
      base: APP_PULL.base,
      mergeBase: APP_PULL.base,
    });
    expect(lines.join('\n')).toContain('fetching the base GitHub has it on, ffff');
    local.close();
  });

  it('says where GitHub’s base has it start once another fetch brings that', async () => {
    // GitHub's base, the head's own first commit, which nothing serves yet.
    const remote = writeAppRemote(folder());
    const bare = join(new URL(remote).pathname, 'rozed-dev', 'e2e.git');
    const other = join(new URL(writeAppRemote(folder())).pathname, 'rozed-dev', 'e2e.git');
    const onto = git(
      other,
      'commit-tree',
      `${APP_PULL.head}^{tree}`,
      '-p',
      APP_PULL.head,
      '-m',
      'on',
    );
    const { local, last } = copyIn(await testGit(remote));
    const refs = { ...REFS, base: parseOid(onto) };
    local.want(refs);
    local.show(on(refs));
    await expect
      .poll(last, { timeout: 40_000 })
      .toMatchObject({ kind: 'ready', base: APP_PULL.base, mergeBase: APP_PULL.base });
    git(bare, 'fetch', other, onto);
    git(bare, 'update-ref', 'refs/kept/base', onto);
    await (await local.clone)!.fetchCommit(parseOid(onto));
    expect(last()).not.toHaveProperty('newStart');
    local.want(refs);
    await expect.poll(last).toMatchObject({ mergeBase: APP_PULL.base, newStart: APP_PULL.head });
    local.close();
  });

  it('fetches a merged pull request’s base by its ID when its branch no longer holds it', async () => {
    // The base branch fast-forwarded to the head, and GitHub's base, a commit after the one the
    // pull request branched from, kept only by a ref no fetch of the branch brings.
    const remote = writeAppRemote(folder());
    const bare = join(new URL(remote).pathname, 'rozed-dev', 'e2e.git');
    const tree = git(bare, 'rev-parse', `${APP_PULL.base}^{tree}`);
    const githubBase = git(
      bare,
      'commit-tree',
      tree,
      '-p',
      APP_PULL.base,
      '-m',
      'later on the base',
    );
    git(bare, 'update-ref', 'refs/kept/base', githubBase);
    git(bare, 'update-ref', 'refs/heads/app/base', APP_PULL.head);
    const localGit = await testGit(remote);
    const { local, last } = copyIn(localGit);
    const refs = { ...REFS, base: parseOid(githubBase) };
    local.want(refs);
    local.show(on(refs));

    await expect.poll(last, { timeout: 40_000 }).toEqual({
      kind: 'ready',
      head: APP_PULL.head,
      base: githubBase,
      mergeBase: APP_PULL.base,
      offline: false,
      folder: CLONE,
    });
    local.close();
  });

  it('fetches a head GitHub has moved on from by its ID, and shows it once asked', async () => {
    const localGit = await testGit();
    const { local, last } = copyIn(localGit);
    local.want(REFS);
    local.show(on(REFS, { head: APP_PULL.firstHead }));

    await expect.poll(last, { timeout: 40_000 }).toEqual({
      kind: 'ready',
      head: APP_PULL.firstHead,
      base: APP_PULL.base,
      mergeBase: APP_PULL.firstBase,
      offline: false,
      folder: CLONE,
    });
    local.show(on(REFS));
    await expect.poll(last).toMatchObject({ kind: 'ready', head: APP_PULL.head });
    local.close();
  });

  it("waits for git, and says when there's none to fetch with", () => {
    const status: GitStatus = {
      status: 'missing',
      install: { commands: ['xcode-select --install'] },
    };
    const noGit: LocalGit = {
      status,
      cache: undefined,
      onStatus: () => undefined,
      onCache: () => () => undefined,
      check: () => Promise.resolve(status),
      setCap: () => Promise.resolve(),
    };
    const { local, last } = copyIn(noGit);
    local.want(REFS);
    local.show(on(REFS));
    expect(local.state).toEqual({
      kind: 'noGit',
      git: { status: 'missing', install: { commands: ['xcode-select --install'], page: null } },
    });
    expect(last()).toEqual(local.state);
    local.close();
  });

  it("says a pull request the remote doesn't have failed, and tries again only when asked", async () => {
    // A remote with the base branch, and no pull request.
    const remote = folder();
    const url = writeAppRemote(remote);
    git(join(remote, 'rozed-dev', 'e2e.git'), 'update-ref', '-d', 'refs/pull/80/head');
    const localGit = await testGit(url);
    const { local, last, states } = copyIn(localGit);
    local.want(REFS);
    local.show(on(REFS));

    await expect.poll(() => last()?.kind, { timeout: 40_000 }).toBe('failed');
    expect(last()).toEqual({
      kind: 'failed',
      failure: 'refNotFound',
      details: expect.stringContaining('refs/pull/80/head'),
    });
    const said = states.length;
    local.retry();
    await expect.poll(() => states.length).toBeGreaterThan(said);
    expect(states[said]).toEqual({ kind: 'fetching', progress: null, attempt: 1 });
    await expect.poll(() => last()?.kind, { timeout: 40_000 }).toBe('failed');
    local.close();
  });

  it('tries again after a failure waiting may fix, and reads what it fetched before meanwhile', async () => {
    const remote = folder();
    const url = writeAppRemote(remote);
    const localGit = await testGit(url);
    const first = copyIn(localGit);
    first.local.want(REFS);
    first.local.show(on(REFS));
    await expect.poll(first.last, { timeout: 40_000 }).toMatchObject({ kind: 'ready' });
    first.local.close();

    // The remote's gone; a fetch then fails as git's own does, which waiting may fix.
    renameSync(join(remote, 'rozed-dev'), join(remote, 'away'));
    const failing = copyIn(localGit, () =>
      Promise.reject(
        new GitError({ kind: 'fetch', what: 'x', failure: 'network', message: 'down' }),
      ),
    );
    const before = Date.now();
    // GitHub has it on a base the clone lacks, so there's something to fetch.
    const later = { ...REFS, base: LACKING };
    failing.local.want(later);
    failing.local.show(on(later));

    await expect.poll(failing.last, { timeout: 40_000 }).toEqual({
      kind: 'ready',
      head: APP_PULL.head,
      base: APP_PULL.base,
      mergeBase: APP_PULL.base,
      offline: true,
      folder: CLONE,
    });
    expect(failing.states).toContainEqual({ kind: 'fetching', progress: null, attempt: 1 });
    expect(failing.lines.join('\n')).toContain('down');
    expect(Date.now() - before).toBeLessThan(5_000);
    failing.local.close();
  });

  it('fetches nothing when the clone has the head and base GitHub names', async () => {
    const remote = folder();
    const localGit = await testGit(writeAppRemote(remote));
    const first = copyIn(localGit);
    first.local.want(REFS);
    first.local.show(on(REFS));
    await expect.poll(first.last, { timeout: 40_000 }).toMatchObject({ kind: 'ready' });
    first.local.close();

    // With the remote gone, a fetch would fail, and the copy would say it's an earlier one's.
    renameSync(join(remote, 'rozed-dev'), join(remote, 'away'));
    const again = copyIn(localGit);
    again.local.want(REFS);
    again.local.show(on(REFS));
    await expect.poll(again.last, { timeout: 40_000 }).toEqual({
      kind: 'ready',
      head: APP_PULL.head,
      base: APP_PULL.base,
      mergeBase: APP_PULL.base,
      offline: false,
      folder: CLONE,
    });
    expect(again.lines).toEqual([]);
    again.local.close();
  });

  it('reads a head Lo only saved from what it fetched before, and fetches what GitHub names that it lacks', async () => {
    const localGit = await testGit();
    const first = copyIn(localGit);
    first.local.want(REFS);
    first.local.show(on(REFS));
    await expect.poll(first.last, { timeout: 40_000 }).toMatchObject({ kind: 'ready' });
    first.local.close();

    const again = copyIn(localGit);
    again.local.want(REFS, { fetch: false });
    again.local.show(on(REFS, { said: false }));
    await expect.poll(again.last, { timeout: 40_000 }).toMatchObject({
      kind: 'ready',
      head: APP_PULL.head,
      base: APP_PULL.base,
      mergeBase: APP_PULL.base,
    });
    expect(again.states.filter(({ kind }) => kind === 'fetching')).toEqual([]);
    const fetches = vi.spyOn(await again.local.clone!, 'fetchPull');
    again.local.want(REFS);
    const later = { ...REFS, base: LACKING };
    again.local.want(later);
    await expect.poll(() => fetches.mock.calls).toEqual([[later]]);
    again.local.close();
  });

  it('closes without a word, and fetches nothing after', async () => {
    const localGit = await testGit(appRemote());
    const { local, states } = copyIn(localGit);
    local.close();
    local.want(REFS);
    local.show(on(REFS));
    local.retry();
    expect(states).toEqual([]);
  });
});

describe("a stack's layer's local copy", { timeout: 60_000 }, () => {
  /** #C, on #B by the commits they share, into `stack/root`. */
  const C: PullRequestRefs = {
    number: STACK_PULLS.c.number,
    head: parseOid(STACK_PULLS.c.head),
    baseBranch: 'stack/root',
    base: parseOid(STACK_PULLS.root),
  };

  /** #C once its base branch is #A's. */
  const ON_A: PullRequestRefs = {
    ...C,
    baseBranch: 'stack/a',
    base: parseOid(STACK_PULLS.a.head),
  };

  /** A local copy of #C fetched from the stacks' remote, `remote`, ready at its head. */
  async function readyC(remote = writeStackRemote(folder())) {
    const made = copyIn(await testGit(remote), undefined, C.number);
    made.local.want(C);
    made.local.show(on(C));
    await expect.poll(made.last, { timeout: 40_000 }).toMatchObject({
      kind: 'ready',
      mergeBase: STACK_PULLS.root,
    });
    return made;
  }

  /**
   * Opens #C again as Lo saved it, on `saved`, starting from `from`, `held` while on screen, in a
   * clone an earlier copy fetched it into.
   */
  async function savedC(
    held: () => boolean,
    { saved = C, from }: { saved?: PullRequestRefs; from?: string | undefined } = {},
  ) {
    const localGit = await testGit(writeStackRemote(folder()));
    const first = copyIn(localGit, undefined, C.number);
    first.local.want(C);
    first.local.show(on(C));
    await expect.poll(first.last, { timeout: 40_000 }).toMatchObject({ kind: 'ready' });
    first.local.close();

    const made = copyIn(localGit, undefined, C.number, held);
    made.local.want(saved, { fetch: false });
    made.local.show(on(saved, { from, said: false }));
    await expect.poll(made.last, { timeout: 40_000 }).toMatchObject({ kind: 'ready' });
    return made;
  }

  it('starts at the commit it’s compared with, which its head holds, and back at its base branch', async () => {
    const { local, last } = await readyC();
    local.show(on(C, { from: STACK_PULLS.b.head }));
    await expect.poll(last).toEqual({
      kind: 'ready',
      head: STACK_PULLS.c.head,
      base: STACK_PULLS.root,
      mergeBase: STACK_PULLS.b.head,
      from: { commit: STACK_PULLS.b.head, missing: false },
      offline: false,
      folder: CLONE,
    });
    local.show(on(C));
    await expect.poll(last).toEqual({
      kind: 'ready',
      head: STACK_PULLS.c.head,
      base: STACK_PULLS.root,
      mergeBase: STACK_PULLS.root,
      offline: false,
      folder: CLONE,
    });
    local.close();
  });

  it('keeps starting where its diff was drawn from once its base branch changes, until it’s shown anew', async () => {
    const { local, last } = await readyC();
    local.want(ON_A);
    local.show(on(ON_A));
    await expect.poll(last).toMatchObject({ kind: 'ready', base: STACK_PULLS.a.head });
    expect(last()).toMatchObject({ mergeBase: STACK_PULLS.root });
    local.show(on(ON_A, { head: STACK_PULLS.b.head }));
    local.show(on(ON_A));
    await expect.poll(last).toMatchObject({ kind: 'ready', mergeBase: STACK_PULLS.a.head });
    expect(last()).not.toHaveProperty('newStart');
    local.close();
  });

  it('says where it would start once its base branch changes, and starts there once asked', async () => {
    const { local, last } = await readyC();
    // Nothing to take yet.
    local.take();
    expect(last()).toMatchObject({ mergeBase: STACK_PULLS.root });
    local.want(ON_A);
    local.show(on(ON_A));
    await local.caughtUp();
    expect(last()).toMatchObject({
      mergeBase: STACK_PULLS.root,
      newStart: STACK_PULLS.a.head,
    });
    // Put back on the branch it was on, it starts where it does.
    local.want(C);
    local.show(on(C));
    await local.caughtUp();
    expect(last()).toMatchObject({ mergeBase: STACK_PULLS.root });
    expect(last()).not.toHaveProperty('newStart');

    local.want(ON_A);
    local.show(on(ON_A));
    await local.caughtUp();
    local.take();
    expect(last()).toEqual({
      kind: 'ready',
      head: STACK_PULLS.c.head,
      base: STACK_PULLS.a.head,
      mergeBase: STACK_PULLS.a.head,
      offline: false,
      folder: CLONE,
    });
    local.close();
  });

  it('saved, starts where GitHub first has it start, once it isn’t held or that’s taken, and stays there', async () => {
    const free = await savedC(() => false);
    expect(free.last()).toMatchObject({ mergeBase: STACK_PULLS.root });
    expect(free.local.said).toBe(false);
    free.local.want(ON_A);
    free.local.show(on(ON_A));
    await expect.poll(free.last).toMatchObject({ mergeBase: STACK_PULLS.a.head });
    expect(free.local).toMatchObject({ moved: false, said: true });
    free.local.close();

    const { local, last } = await savedC(() => true);
    const compares = vi.spyOn(await local.clone!, 'compareRevisions');
    local.want(ON_A);
    local.show(on(ON_A));
    await expect.poll(() => local.moved).toBe(true);
    // What its changes from there need is in the clone by then.
    const [from, to] = [STACK_PULLS.a.head, STACK_PULLS.c.head];
    expect(compares).toHaveBeenCalledWith({ base: from, head: from }, { base: from, head: to });
    expect(compares.mock.settledResults).toMatchObject([{ type: 'fulfilled' }]);
    expect(last()).toMatchObject({ base: STACK_PULLS.root, mergeBase: STACK_PULLS.root });
    expect(local).toMatchObject({ answered: true, said: false });
    local.take();
    expect(local).toMatchObject({ moved: false, said: true });
    expect(last()).toMatchObject({ base: STACK_PULLS.a.head, mergeBase: STACK_PULLS.a.head });
    // GitHub has said now: another base branch changes nothing of where it starts.
    local.want(C);
    local.show(on(C));
    await expect.poll(last).toMatchObject({ base: STACK_PULLS.root });
    expect(last()).toMatchObject({ mergeBase: STACK_PULLS.a.head });
    expect(local.moved).toBe(false);
    local.close();
  });

  it('saved, starts anew once, on its new base and where its layer starts, in one', async () => {
    // Saved as it sat on #B's branch, with its own changes alone; then moved to the stack's root,
    // under all three layers' changes.
    const onB = { ...C, baseBranch: 'stack/b', base: parseOid(STACK_PULLS.b.head) };
    const { local, last, states } = await savedC(() => true, { saved: onB });
    expect(last()).toMatchObject({ mergeBase: STACK_PULLS.b.head });
    local.want(C);
    local.show(on(C, { from: STACK_PULLS.b.head }));
    await expect.poll(() => local.answered).toBe(true);
    local.take();
    expect(last()).toMatchObject({
      base: STACK_PULLS.root,
      from: { commit: STACK_PULLS.b.head, missing: false },
    });
    expect(startsIn(states)).toEqual([STACK_PULLS.b.head]);
    local.close();
  });

  it('goes on starting where GitHub had its own head start, whatever base a newer one is on', async () => {
    const { local, last, states } = await savedC(() => false);
    // A push, on #A's branch: here, #B's head, which the clone has too.
    const fetches = vi.spyOn(await local.clone!, 'fetchPull');
    local.want({ ...ON_A, head: parseOid(STACK_PULLS.b.head) });
    await expect.poll(() => fetches.mock.settledResults[0]?.type).toBe('fulfilled');
    local.show(on(C, { said: false }));
    local.show(on(ON_A, { head: STACK_PULLS.b.head }));
    await expect.poll(last).toMatchObject({ kind: 'ready', head: STACK_PULLS.b.head });
    const saved = states.filter(
      (state) => state.kind === 'ready' && state.head === STACK_PULLS.c.head,
    );
    expect(startsIn(saved)).toEqual([STACK_PULLS.root]);
    local.close();
  });

  it('saved, asks GitHub for nothing it lacks before a fetch has worked', async () => {
    const gone = 'f'.repeat(40);
    const { local, last } = await savedC(() => true, { from: gone });
    expect(last()).toMatchObject({
      mergeBase: STACK_PULLS.root,
      from: { commit: gone, missing: true },
    });
    const asks = vi.spyOn(await local.clone!, 'fetchCommit');
    local.want(C, { fetch: false });
    expect(asks).not.toHaveBeenCalled();
    local.close();
  });

  it('says it has nothing to show once it has looked in what was fetched before', async () => {
    const { local } = copyIn(await testGit(writeStackRemote(folder())), undefined, C.number);
    local.want(C, { fetch: false });
    local.show(on(C, { said: false }));
    expect(local.empty).toBe(false);
    await expect.poll(() => local.empty).toBe(true);
    local.want(C);
    await expect.poll(() => local.empty, { timeout: 40_000 }).toBe(false);
    local.close();
  });

  it('fetches the commit by its ID when the copy lacks it, and starts where the head meets it', async () => {
    // A commit on #A's head that no branch or pull request holds, which no fetch of #C brings.
    const remote = writeStackRemote(folder());
    const bare = join(new URL(remote).pathname, 'rozed-dev', 'e2e.git');
    const tree = git(bare, 'rev-parse', `${STACK_PULLS.a.head}^{tree}`);
    const later = git(bare, 'commit-tree', tree, '-p', STACK_PULLS.a.head, '-m', 'later on #A');
    git(bare, 'update-ref', 'refs/kept/a', later);
    const { local, last } = await readyC(remote);
    local.show(on(C, { from: later }));
    await expect.poll(last, { timeout: 40_000 }).toMatchObject({
      mergeBase: STACK_PULLS.a.head,
      from: { commit: later, missing: false },
    });
    local.close();
  });

  it('starts at its base branch when GitHub no longer has the commit, and says so', async () => {
    const { local, last, lines } = await readyC();
    const gone = 'f'.repeat(40);
    local.show(on(C, { from: gone }));
    await expect.poll(last, { timeout: 40_000 }).toMatchObject({
      mergeBase: STACK_PULLS.root,
      from: { commit: gone, missing: true },
    });
    expect(lines.join('\n')).toContain(gone);
    local.close();
  });

  it('starts a run where its bottom layer does, below the branch its top layer is on', async () => {
    const localGit = await testGit(writeStackRemote(folder()));
    const states: LocalState[] = [];
    // #B, whose base branch is #A's, with #A.
    const local = new LocalCopy({
      git: localGit,
      repository: { owner: 'rozed-dev', name: 'e2e' },
      number: STACK_PULLS.b.number,
      run: true,
      changed: (state) => states.push(state),
      log: () => undefined,
    });
    const refs = {
      number: STACK_PULLS.b.number,
      head: parseOid(STACK_PULLS.b.head),
      baseBranch: 'stack/a',
      base: parseOid(STACK_PULLS.a.head),
    };
    local.want(refs);
    local.show(on(refs, { from: STACK_PULLS.root }));
    await expect.poll(() => states.at(-1)?.kind, { timeout: 40_000 }).toBe('ready');
    expect(states.at(-1)).toMatchObject({
      base: STACK_PULLS.a.head,
      mergeBase: STACK_PULLS.root,
    });
    local.close();
  });

  it('is compared with the commit it’s first shown with from its first ready', async () => {
    const localGit = await testGit(writeStackRemote(folder()));
    const states: LocalState[] = [];
    const local = new LocalCopy({
      git: localGit,
      repository: { owner: 'rozed-dev', name: 'e2e' },
      number: C.number,
      changed: (state) => states.push(state),
      log: () => undefined,
    });
    local.want(C);
    local.show(on(C, { from: STACK_PULLS.b.head }));
    await expect.poll(() => states.at(-1)?.kind, { timeout: 40_000 }).toBe('ready');
    expect(states.filter((state) => state.kind === 'ready')).toEqual([
      expect.objectContaining({ mergeBase: STACK_PULLS.b.head }),
    ]);
    local.close();
  });
});
