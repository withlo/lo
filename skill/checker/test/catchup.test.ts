/**
 * `catch-up`: which pull requests a run of the workflow finds something to do for, in what order,
 * what it leaves to the next, and what it does when one of them can't be caught up. The terms that
 * wait come first, however long ago their pull request ended; then what was updated since the last
 * run began, and what the runs before left. Local bare repositories stand in for the base
 * repository and the fork, and a fake GitHub for GitHub's answers.
 */

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { parseStore, type Store } from '@lo/artifact';
import { git } from '@lo/testing/git';

import { BUDGET, catchUp, FIRST, OVERLAP, type CatchUpOptions } from '../src/catchup.ts';
import { GitHubError, RateLimitError, type GitHub, type PullRequest } from '../src/github.ts';
import { WorkflowError } from '../src/keep.ts';
import { inOrder, LEFT_REF, type LeftPull } from '../src/left.ts';
import {
  BASE_ID,
  fakeGitHub,
  FORK_ID,
  fromFork,
  keptLog,
  openWorkspace,
  overviewText,
  Repos,
} from './remotes.ts';
import { scratch } from './support.ts';

let root: ReturnType<typeof scratch>;
let repos: Repos;

beforeAll(() => {
  root = scratch('catchup');
  repos = new Repos(root.dir);
});

afterAll(() => root.remove());

const NOW = new Date('2026-12-28T12:00:00Z');
const HOUR = 60 * 60_000;

/** Where there's no repository, as for a fork that can't be read. */
const NOWHERE = '/no-such-folder/fork.git';

/** #`number`, from a branch of the base repository, with `more`. */
function own(number: number, more: Partial<PullRequest> = {}): PullRequest {
  return fromFork(number, { head: { id: BASE_ID, name: 'us/repo' }, ...more });
}

/** `hours` after {@link NOW}, or before it, as GitHub writes a time. */
function at(hours: number): string {
  return new Date(NOW.getTime() + hours * HOUR).toISOString().replace('.000Z', 'Z');
}

/** What GitHub says of a pull request that merged at `when`. */
function mergedAt(when = at(-0.5)): Partial<PullRequest> {
  return { state: 'merged', mergedAt: when, closedAt: when };
}

/** A definition of `term`, by mona. */
function entry(term: string, definition = `What ${term} means.`) {
  const by = { login: 'mona' };
  return { term, definition, written: 'human', by, at: '2025-02-01T10:00:00Z' };
}

/** The definitions of `token`, and those that wait, each by the pull request it waits for. */
function storeJson(waiting: Readonly<Record<string, string>> = {}): string {
  const entries = Object.entries(waiting).map(([pr, term]) => [pr, { [term]: entry(term) }]);
  return JSON.stringify({
    format: 1,
    terms: { token: { ...entry('token'), from: '#2' } },
    waiting: Object.fromEntries(entries),
  });
}

/** An overview of #`pr` that has another definition of `token`: `definition`. */
function changing(pr: number, definition: string): string {
  const glossary = `## Glossary\n\n- **token** (changed): ${definition}\n`;
  const text = overviewText(pr, 'It uses a [token](<term:token>).', glossary);
  return repos.commit({ 'artifact.md': text });
}

/** How a run is set up besides, and what GitHub says otherwise than {@link fakeGitHub} does. */
type RunOptions = Partial<CatchUpOptions> & { says?: Partial<GitHub> };

/** A base repository and a fork, and a way to catch them up with what GitHub says of `pulls`. */
function setUp(store?: string) {
  const base = repos.bare('base');
  const fork = repos.bare('fork');
  if (store !== undefined) {
    repos.push(base, repos.commit({ 'terms.json': store }), 'refs/lo/terms');
  }
  const run = async (pulls: readonly PullRequest[], { says, ...more }: RunOptions = {}) => {
    const log = keptLog();
    const workspace = await openWorkspace();
    const github = fakeGitHub(pulls, {}, base);
    let failed: string | undefined;
    try {
      await catchUp({
        base: { name: 'us/repo', remote: { url: base } },
        fork: () => ({ url: fork }),
        github: { ...github, ...says },
        log,
        workspace,
        now: () => NOW,
        pause: async () => {},
        ...more,
      });
    } catch (error) {
      if (!(error instanceof WorkflowError)) throw error;
      failed = error.message;
    } finally {
      workspace.close();
    }
    return { lines: log.lines, asked: github.asked, failed };
  };
  /** The definitions in the base repository, as Lo reads them. */
  const definitions = (): Store => {
    const read = parseStore(git(base, 'cat-file', 'blob', 'refs/lo/terms:terms.json'));
    if (!read.ok) throw new Error(read.problem.message);
    return read.store;
  };
  /** The other definitions of `token` suggested there, the first first. */
  const suggested = () =>
    definitions()
      .terms.get('token')!
      .suggestions.map(({ definition }) => definition);
  /** The pull requests whose overview the base repository has a copy of. */
  const kept = () =>
    git(base, 'for-each-ref', '--format=%(refname)', 'refs/lo/kept/pr')
      .split('\n')
      .flatMap((ref) => (ref === '' ? [] : [Number(ref.split('/').at(-1))]))
      .toSorted((a, b) => a - b);
  /** What the last run left, by number, and when the next one looks from. */
  const left = () => {
    const said: { since: string; left: LeftPull[] } = JSON.parse(
      git(base, 'cat-file', 'blob', `${LEFT_REF}:left.json`),
    );
    const pulls = said.left.map(({ pr }) => pr).toSorted((a, b) => a - b);
    return { since: new Date(said.since), pulls };
  };
  return { base, fork, run, definitions, suggested, kept, left };
}

/** GitHub refusing what's asked. */
async function refuses(): Promise<never> {
  throw new GitHubError('GitHub answered 403: Resource not accessible by integration.');
}

/** GitHub taking no more requests. */
async function limits(): Promise<never> {
  throw new RateLimitError('GitHub answered 403: API rate limit exceeded.');
}

/** A clock from `began` that looking at a pull request from `fork` takes `minutes` of. */
function slow(fork: string, minutes: number, began = NOW.getTime()) {
  let time = began;
  return {
    now: () => new Date(time),
    fork: () => {
      time += minutes * 60_000;
      return { url: fork };
    },
  };
}

/** #`pr`, which some run left, updated `hours` after {@link NOW}, not merged nor tried yet. */
function waits(pr: number, hours: number, more: Partial<LeftPull> = {}): LeftPull {
  return { pr, at: at(hours), merged: false, ...more };
}

/** That runs have tried a pull request `times` times, the first an hour ago. */
function after(times: number): Pick<LeftPull, 'tried'> {
  return { tried: { times, first: at(-1) } };
}

/** The pull requests from forks a run looked at, by what it said, in order. */
function lookedAt(lines: readonly string[]): number[] {
  return lines.flatMap((line) => (/^info: #(\d+) is from /.exec(line)?.slice(1) ?? []).map(Number));
}

describe('the terms that wait', () => {
  test('are added or dropped however long ago their pull request ended, and wait while it’s open', async () => {
    const { run, definitions } = setUp(storeJson({ '#3': 'lease', '#4': 'burst', '#5': 'tenant' }));
    const long = '2025-02-01T12:00:00Z';
    const pulls = [
      own(3, mergedAt(long)),
      fromFork(4, { head: undefined, state: 'closed', closedAt: long }),
      fromFork(5),
    ];
    // None was updated since the last run.
    const { failed } = await run(pulls, { says: { updated: async () => [] } });
    expect(failed).toBeUndefined();
    expect([...definitions().terms.keys()].toSorted()).toEqual(['lease', 'token']);
    expect([...definitions().waiting.keys()]).toEqual([5]);
  });

  test('stay, and it’s said, where GitHub has no such pull request', async () => {
    const { run, definitions } = setUp(storeJson({ '#9': 'lease' }));
    const { failed, lines } = await run([]);
    expect(failed).toBeUndefined();
    expect(lines).toContain(
      'warning: us/repo has no pull request #9, so the terms waiting for it stay.',
    );
    expect([...definitions().waiting.keys()]).toEqual([9]);
  });
});

describe('what was updated since the last run', () => {
  test('has forks’ overviews copied, while open too, after what the repository’s own suggest', async () => {
    const { base, fork, run, kept, suggested, left } = setUp(storeJson());
    repos.push(base, changing(7, 'Ours.'), 'refs/lo/pr/7');
    repos.push(fork, changing(6, 'Theirs.'), 'refs/lo/pr/6');
    repos.push(fork, changing(8, 'Not yet.'), 'refs/lo/pr/8');
    const { asked, failed, lines } = await run([
      fromFork(8),
      own(5, mergedAt()),
      fromFork(6, mergedAt()),
      own(7, mergedAt()),
    ]);
    expect(failed).toBeUndefined();
    expect(kept()).toEqual([6, 8]);
    expect(suggested().toSorted()).toEqual(['Ours.', 'Theirs.']);
    const line = (what: RegExp) => lines.findIndex((each) => what.test(each));
    expect(line(/Read #7's overview/)).toBeGreaterThan(-1);
    expect(line(/Read #7's overview/)).toBeLessThan(line(/#8 is from them\/repo/));
    // One of the repository's own with no overview takes no more of the run.
    expect(line(/#5/)).toBe(-1);
    expect(asked.filter((each) => each.startsWith('refs '))).toHaveLength(1);
    expect(left()).toEqual({ since: new Date(at(-1)), pulls: [] });
  });

  test('is looked for from an hour before that run began, and what ended before then is done', async () => {
    const { base, run, suggested } = setUp(storeJson());
    await run([], { now: () => new Date(at(-3)) });
    repos.push(base, changing(6, 'Missed.'), 'refs/lo/pr/6');
    repos.push(base, changing(7, 'Done before.'), 'refs/lo/pr/7');
    const since = -3 - OVERLAP / HOUR;
    const pulls = [own(6, mergedAt(at(since))), own(7, mergedAt(at(since - 0.25)))];
    const { asked } = await run(pulls);
    expect(asked).toContain(`updated us/repo ${new Date(at(since)).toISOString()}`);
    expect(suggested()).toEqual(['Missed.']);
  });

  test('is looked for ninety days back the first time, or where what’s left can’t be read', async () => {
    const first = `updated us/repo ${new Date(at(-24 * FIRST)).toISOString()}`;
    const { base, run, left } = setUp();
    expect((await run([])).asked).toContain(first);
    const unread: Record<string, string>[] = [
      { 'left.json': '{' },
      { 'left.json': JSON.stringify({ format: 2, since: at(-1), left: [] }) },
      { 'left.json': JSON.stringify({ format: 1, since: at(-1), left: [{ pr: 'x' }] }) },
      {
        'left.json': JSON.stringify({
          format: 1,
          since: at(-1),
          left: [{ ...waits(6, -1), tried: 2 }],
        }),
      },
      { 'README.md': 'Mine.\n' },
    ];
    for (const files of unread) {
      repos.push(base, repos.commit(files), LEFT_REF);
      const { asked, failed, lines } = await run([]);
      expect(asked).toContain(first);
      expect(failed).toBeUndefined();
      expect(lines).toContainEqual(
        expect.stringMatching(/^warning: refs\/lo\/left can't be read, so /),
      );
      // It's written over, by a commit after it.
      expect(left()).toEqual({ since: new Date(at(-1)), pulls: [] });
      expect(git(base, 'rev-list', '--count', LEFT_REF)).toBe('2');
    }
  });

  test('has overviews copied where there are no definitions, or none Lo can read', async () => {
    const none = setUp();
    repos.push(none.fork, changing(6, 'Theirs.'), 'refs/lo/pr/6');
    expect((await none.run([fromFork(6, mergedAt())])).failed).toBeUndefined();
    expect(none.kept()).toEqual([6]);
    expect(none.left().pulls).toEqual([]);

    const broken = setUp('{');
    repos.push(broken.fork, changing(6, 'Theirs.'), 'refs/lo/pr/6');
    const { failed, lines } = await broken.run([fromFork(6, mergedAt())]);
    expect(failed).toMatch(/^Not everything could be caught up/);
    expect(lines).toContainEqual(
      expect.stringMatching(/^error: The definitions couldn't be caught up\./),
    );
    expect(broken.kept()).toEqual([6]);
    // It suggests once Lo can read them, though nothing updates the pull request again.
    repos.push(broken.base, repos.commit({ 'terms.json': storeJson() }), 'refs/lo/terms');
    const later = { now: () => new Date(at(5)) };
    expect((await broken.run([fromFork(6, mergedAt())], later)).failed).toBeUndefined();
    expect(broken.suggested()).toEqual(['Theirs.']);
    expect(broken.left().pulls).toEqual([]);
  });

  test('suggests in the order pull requests merged, however they were updated since', async () => {
    const { base, run, suggested } = setUp(storeJson());
    for (const pr of [5, 6, 7]) repos.push(base, changing(pr, `Number ${pr}.`), `refs/lo/pr/${pr}`);
    await run([
      own(5, { ...mergedAt(at(-4)), updatedAt: at(-1) }),
      own(6, { ...mergedAt(at(-2)), updatedAt: at(-2) }),
      own(7, { ...mergedAt(at(-3)), updatedAt: at(-3) }),
    ]);
    // The newest merge first.
    expect(suggested()).toEqual(['Number 6.', 'Number 7.', 'Number 5.']);
  });
});

describe('what a run leaves', () => {
  test('is said, and the next run does it, though nothing updates it again', async () => {
    const { fork, run, kept, left } = setUp();
    for (const pr of [6, 7, 8]) repos.push(fork, changing(pr, 'Theirs.'), `refs/lo/pr/${pr}`);
    const pulls = [6, 7, 8].map((pr) => fromFork(pr, { updatedAt: at(-pr) }));
    const { failed, lines } = await run(pulls, slow(fork, BUDGET / 60_000 + 1));
    expect(failed).toBeUndefined();
    // The one that has waited longest.
    expect(kept()).toEqual([8]);
    expect(left()).toEqual({ since: new Date(at(-1)), pulls: [6, 7] });
    expect(lines.at(-1)).toBe(
      'warning: This run has taken 6 minutes. It leaves 2 pull requests to the next run, which goes on from there. Run the workflow by hand to go on now.',
    );
    const next = await run(pulls, { now: () => new Date(at(1)) });
    expect(next.failed).toBeUndefined();
    expect(kept()).toEqual([6, 7, 8]);
    expect(left()).toEqual({ since: NOW, pulls: [] });
  });

  test('has some done by each run that none did before it, whatever a fork does, and one that fails each time holds back no other', async () => {
    const { fork, run, kept, left, suggested } = setUp(storeJson());
    const stranger = { head: { id: 50, name: 'stranger/repo' } };
    const pulls = (hour: number) => [
      fromFork(30, { ...mergedAt(at(-3)), updatedAt: at(-3) }),
      fromFork(20, { updatedAt: at(-2) }),
      fromFork(21, { updatedAt: at(-2) }),
      // The stranger comments on each of theirs before every run.
      ...[10, 11, 12, 13].map((pr) => fromFork(pr, { ...stranger, updatedAt: at(hour - 0.25) })),
    ];
    const all = [10, 11, 12, 13, 20, 21, 30];
    for (const pr of all) repos.push(fork, changing(pr, 'Theirs.'), `refs/lo/pr/${pr}`);
    const seen = new Set<number>();
    const failures: boolean[] = [];
    for (let hour = 0; seen.size < all.length; hour++) {
      // GitHub fails for #30, the only one that merged.
      const says = { commitLogin: refuses };
      const clock = slow(fork, 4, NOW.getTime() + hour * HOUR);
      const { failed, lines } = await run(pulls(hour), { ...clock, says });
      failures.push(failed !== undefined);
      const looked = lookedAt(lines);
      // Each run has time for two, and one of them is new.
      expect(looked).toHaveLength(2);
      expect(looked.some((pr) => !seen.has(pr))).toBe(true);
      for (const pr of looked) seen.add(pr);
    }
    // #30 fails the first run alone, though each tries it.
    expect(failures).toEqual([true, false, false, false, false, false]);
    expect(kept()).toEqual(all);
    expect(suggested()).toEqual([]);
    expect(left().pulls).toContain(30);
    // Once GitHub answers, it goes through.
    await run(pulls(9), { now: () => new Date(at(9)) });
    expect(suggested()).toEqual(['Theirs.']);
    expect(left().pulls).toEqual([]);
  });

  test('is the rest where GitHub takes no more requests, which fails nothing', async () => {
    const { base, run, suggested, left } = setUp(storeJson());
    for (const pr of [6, 7]) repos.push(base, changing(pr, `Number ${pr}.`), `refs/lo/pr/${pr}`);
    const pulls = [own(6, mergedAt(at(-1))), own(7, mergedAt(at(-2)))];
    const { failed, lines } = await run(pulls, { says: { commitLogin: limits } });
    expect(failed).toBeUndefined();
    expect(lines.at(-1)).toMatch(
      /^warning: GitHub answered 403: API rate limit exceeded\. It leaves 2 pull requests /,
    );
    expect(left().pulls).toEqual([6, 7]);
    await run(pulls);
    expect(suggested()).toEqual(['Number 6.', 'Number 7.']);
  });

  test('stays as another run wrote it meanwhile, and fails the run where GitHub refuses it', async () => {
    const { base, run } = setUp();
    await run([]);
    const other = repos.commit({ 'left.json': '{}' });
    const moved = await run([], {
      says: {
        refs: async () => {
          repos.push(base, other, LEFT_REF);
          return new Set();
        },
      },
    });
    expect(moved.failed).toBeUndefined();
    expect(moved.lines.at(-1)).toMatch(/^warning: refs\/lo\/left stays as it was/);
    expect(repos.ref(base, LEFT_REF)).toBe(other);
    git(base, 'config', 'receive.hideRefs', LEFT_REF);
    expect((await run([])).failed).toMatch(/^us\/repo refused refs\/lo\/left, /);
  });
});

test('the order: the repository’s own, the fork’s that has waited longest, then forks in turn, merged first, with those tried before between them, in turn too', () => {
  const pulls = [
    waits(1, 0, { merged: true }),
    waits(2, -1, { merged: true }),
    waits(3, -20, { merged: true, ...after(4) }),
    waits(4, -30, { fork: 50, merged: true, ...after(1) }),
    waits(12, -25, { fork: 50, ...after(1) }),
    waits(13, -10, { fork: 60, ...after(2) }),
    waits(5, -9, { fork: 50 }),
    waits(6, -8, { fork: 50 }),
    waits(7, -7, { fork: 50 }),
    waits(8, -2, { fork: 60 }),
    waits(9, -5, { fork: 50, merged: true }),
    waits(10, -4, { fork: 50, merged: true }),
    waits(11, -3, { fork: 60, merged: true }),
  ];
  expect(inOrder(pulls).map(({ pr }) => pr)).toEqual([2, 1, 5, 3, 9, 4, 11, 13, 10, 12, 6, 8, 7]);
});

describe('a pull request that can’t be caught up', () => {
  test('holds back no other, and fails the run at its end', async () => {
    const { base, fork, run, definitions, kept, left } = setUp(
      storeJson({ '#3': 'lease', '#4': 'burst' }),
    );
    repos.push(fork, changing(6, 'Theirs.'), 'refs/lo/pr/6');
    repos.push(base, changing(7, 'Ours.'), 'refs/lo/pr/7');
    const pulls = [own(4, mergedAt()), fromFork(6), own(7, mergedAt())];
    const github = fakeGitHub(pulls);
    const { failed, lines } = await run(pulls, {
      says: {
        pull: async (repo, pr) => (pr === 3 ? refuses() : github.pull(repo, pr)),
        // An error the workflow doesn't know.
        commitLogin: async () => {
          throw new TypeError('login is\nnot a function');
        },
      },
    });
    expect(failed).toMatch(/^Not everything could be caught up/);
    expect(lines).toContain(
      "error: #3 couldn't be caught up. GitHub answered 403: Resource not accessible by integration.",
    );
    expect(lines).toContain("error: #7 couldn't be caught up. login is not a function");
    expect(definitions().terms.has('burst')).toBe(true);
    expect([...definitions().waiting.keys()]).toEqual([3]);
    expect(kept()).toEqual([6]);
    expect(left().pulls).toEqual([7]);
  });

  test('is left to the next run where its fork can’t be read, which fails nothing', async () => {
    const { fork, run, kept, left, suggested } = setUp(storeJson());
    repos.push(fork, changing(6, 'Theirs.'), 'refs/lo/pr/6');
    repos.push(fork, changing(8, 'Late.'), 'refs/lo/pr/8');
    const pulls = [
      fromFork(8, { head: { id: 108, name: 'gone/repo' }, ...mergedAt(at(-1)) }),
      fromFork(6, mergedAt()),
    ];
    const { failed, lines } = await run(pulls, {
      fork: (name) => ({ url: name === 'gone/repo' ? NOWHERE : fork }),
    });
    expect(failed).toBeUndefined();
    expect(lines.filter((line) => line.startsWith('warning: '))).toEqual([
      expect.stringMatching(/^warning: gone\/repo couldn't be read/),
    ]);
    expect(lines).toContain("info: The next run tries #8's fork again.");
    expect(kept()).toEqual([6]);
    expect(left().pulls).toEqual([8]);
    await run(pulls, { now: () => new Date(at(5)) });
    expect(kept()).toEqual([6, 8]);
    expect(suggested()).toEqual(['Theirs.', 'Late.']);
    expect(left().pulls).toEqual([]);
  });

  test('is given up, and that’s said, once its fork was tried three times and for a day', async () => {
    for (const hours of [
      [0, 0.25, 0.5, 23, 24],
      [0, 48, 49],
    ]) {
      const { run, left } = setUp();
      const pulls = [fromFork(8, { updatedAt: at(-1) })];
      const said: string[] = [];
      for (const hour of hours) {
        const more = { fork: () => ({ url: NOWHERE }), now: () => new Date(at(hour)) };
        said.push((await run(pulls, more)).lines.at(-1)!);
        expect(left().pulls).toEqual(hour === hours.at(-1) ? [] : [8]);
      }
      expect(said).toEqual([
        ...hours.slice(1).map(() => "info: The next run tries #8's fork again."),
        `warning: #8 has been tried ${hours.length} times since ${NOW.toISOString()}, so its fork isn't tried again until #8 is updated.`,
      ]);
    }
  });

  test('is done with once its fork’s time is up while it’s open, until it’s updated, and is left to the next run once it merged', async () => {
    const { fork, run, kept, left } = setUp();
    for (const pr of [6, 8]) repos.push(fork, changing(pr, 'Theirs.'), `refs/lo/pr/${pr}`);
    const merged = fromFork(6, { ...mergedAt(at(-2)), updatedAt: at(-2) });
    const late = await run([merged, fromFork(8, { updatedAt: at(-2) })], { forkLimit: 0 });
    expect(late.failed).toBeUndefined();
    expect(late.lines).toContainEqual(expect.stringMatching(/^warning: .* took more than 0 s/));
    expect(kept()).toEqual([]);
    expect(left().pulls).toEqual([6]);
    const updated = fromFork(8, { ...mergedAt(at(6)), updatedAt: at(6) });
    await run([merged, fromFork(8, { updatedAt: at(-2) })], { now: () => new Date(at(5)) });
    expect(kept()).toEqual([6]);
    await run([merged, updated], { now: () => new Date(at(7)) });
    expect(kept()).toEqual([6, 8]);
    expect(left().pulls).toEqual([]);
  });

  test('has its second try after the repository’s own, and after one from each other fork', async () => {
    const { base, fork, run, suggested, left } = setUp(storeJson());
    repos.push(base, changing(7, 'Ours.'), 'refs/lo/pr/7');
    const stranger = [10, 11, 12, 13];
    const earlier = [
      waits(7, -2, { merged: true, ...after(2) }),
      waits(9, -3, { fork: FORK_ID, ...after(3) }),
      ...stranger.map((pr) => waits(pr, -8, { fork: 50, ...after(1) })),
    ];
    const json = JSON.stringify({ format: 1, since: at(-1), left: earlier });
    repos.push(base, repos.commit({ 'left.json': json }), LEFT_REF);
    const updatedAt = at(-8);
    const pulls = [
      own(7, { ...mergedAt(at(-2)), updatedAt }),
      fromFork(9, { updatedAt }),
      ...stranger.map((pr) => fromFork(pr, { head: { id: 50, name: 'stranger/repo' }, updatedAt })),
    ];
    // Time for two from forks.
    const { lines } = await run(pulls, slow(fork, 4));
    expect(suggested()).toEqual(['Ours.']);
    expect(lookedAt(lines)).toEqual([10, 9]);
    expect(left().pulls).toEqual([11, 12, 13]);
  });

  test('fails the run the first time it’s tried, where its overview was pushed after it merged', async () => {
    const { base, run, suggested } = setUp(storeJson());
    const pulls = [own(7, mergedAt())];
    await run(pulls);
    repos.push(base, changing(7, 'Ours.'), 'refs/lo/pr/7');
    const failures: boolean[] = [];
    for (const hours of [0.25, 0.5]) {
      const more = { now: () => new Date(at(hours)), says: { commitLogin: refuses } };
      failures.push((await run(pulls, more)).failed !== undefined);
    }
    expect(failures).toEqual([true, false]);
    await run(pulls, { now: () => new Date(at(0.75)) });
    expect(suggested()).toEqual(['Ours.']);
  });

  test('goes after everything else where the last run may have done it, and is left like any other', async () => {
    const { base, fork, run, kept, left, suggested } = setUp(storeJson());
    const pulls = [own(7, mergedAt()), fromFork(8, { updatedAt: at(0.25) })];
    await run(pulls.slice(0, 1));
    repos.push(base, changing(7, 'Ours.'), 'refs/lo/pr/7');
    repos.push(fork, changing(8, 'Theirs.'), 'refs/lo/pr/8');
    await run(pulls, slow(fork, BUDGET / 60_000 + 1, Date.parse(at(0.5))));
    expect(kept()).toEqual([8]);
    expect(left().pulls).toEqual([7]);
    await run(pulls, { now: () => new Date(at(1)) });
    expect(suggested()).toEqual(['Ours.']);
  });

  test('fails it where GitHub refuses the definitions, but not for a fork’s suggestions', async () => {
    const { base, fork, run, suggested, left } = setUp(storeJson());
    repos.push(fork, changing(6, 'Theirs.'), 'refs/lo/pr/6');
    git(base, 'config', 'receive.hideRefs', 'refs/lo/terms');
    const theirs = await run([fromFork(6, mergedAt())]);
    expect(theirs.failed).toBeUndefined();
    expect(theirs.lines.at(-1)).toMatch(/^warning: us\/repo refused #6's change: /);
    expect(left().pulls).toEqual([]);
    repos.push(base, changing(7, 'Ours.'), 'refs/lo/pr/7');
    const later = { now: () => new Date(at(2)) };
    const ours = await run([own(7, { ...mergedAt(at(1)), updatedAt: at(1) })], later);
    expect(ours.failed).toMatch(/^Not everything could be caught up/);
    expect(left().pulls).toEqual([7]);
    expect(suggested()).toEqual([]);
  });
});

describe('by hand, for one pull request', () => {
  test('does all there is to do for it, however old, and looks at no other', async () => {
    const { base, fork, run, definitions, kept, suggested } = setUp(
      storeJson({ '#6': 'lease', '#4': 'burst' }),
    );
    repos.push(fork, changing(6, 'Theirs.'), 'refs/lo/pr/6');
    repos.push(base, changing(7, 'Ours.'), 'refs/lo/pr/7');
    const pulls = [fromFork(6, mergedAt('2025-02-01T12:00:00Z')), own(4, mergedAt()), own(7)];
    const { asked, failed } = await run(pulls, { pr: 6 });
    expect(failed).toBeUndefined();
    expect(kept()).toEqual([6]);
    expect(definitions().terms.has('lease')).toBe(true);
    expect([...definitions().waiting.keys()]).toEqual([4]);
    expect(suggested()).toEqual(['Theirs.']);
    expect(asked.filter((each) => !each.startsWith('commit '))).toEqual([
      'pull us/repo 6',
      'refs us/repo',
    ]);
    // Nor does it change what's left for the others.
    expect(repos.ref(base, LEFT_REF)).toBeUndefined();
  });

  test('fails where GitHub has no such pull request', async () => {
    const { run } = setUp(storeJson());
    expect((await run([], { pr: 9 })).failed).toBe('us/repo has no pull request #9.');
  });
});
