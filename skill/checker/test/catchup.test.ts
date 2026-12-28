/**
 * `catch-up`: which pull requests a run of the workflow finds something to do for, in what order,
 * and what it does when one of them can't be caught up. The terms that wait come first, however long
 * ago their pull request ended; then what was updated since the last run that went through, those of
 * the repository's own branches before forks'. Local bare repositories stand in for the base
 * repository and the fork, and a fake GitHub for GitHub's answers.
 */

import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { parseStore, type Store } from '@lo/artifact';
import { git } from '@lo/testing/git';

import { BUDGET, catchUp, FIRST, OVERLAP, type CatchUpOptions } from '../src/catchup.ts';
import { GitHubError, type GitHub, type PullRequest } from '../src/github.ts';
import { WorkflowError } from '../src/keep.ts';
import type { Remote } from '../src/remote.ts';
import {
  BASE_ID,
  fakeGitHub,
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

/** #`number`, from a branch of the base repository, with `more`. */
function own(number: number, more: Partial<PullRequest> = {}): PullRequest {
  return fromFork(number, { head: { id: BASE_ID, name: 'us/repo' }, ...more });
}

/** #`number`, merged, from a fork of its own named `name`. */
function mergedFrom(number: number, name: string): PullRequest {
  return fromFork(number, { head: { id: 100 + number, name }, ...mergedAt() });
}

/** What GitHub says of a pull request that merged at `at`. */
function mergedAt(at = '2026-12-28T11:30:00Z'): Partial<PullRequest> {
  return { state: 'merged', mergedAt: at, closedAt: at };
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
    const github = fakeGitHub(pulls);
    let failed: string | undefined;
    try {
      await catchUp({
        base: { name: 'us/repo', remote: { url: base } },
        fork: () => ({ url: fork }),
        github: { ...github, ...says },
        log,
        workspace,
        workflow: { file: 'lo-overview.yml', branch: 'main' },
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
  /** The other definitions of `token` suggested there. */
  const suggested = () =>
    definitions()
      .terms.get('token')!
      .suggestions.map(({ definition }) => definition)
      .toSorted();
  /** The pull requests whose overview the base repository has a copy of. */
  const kept = () =>
    git(base, 'for-each-ref', '--format=%(refname)', 'refs/lo/kept/pr')
      .split('\n')
      .flatMap((ref) => (ref === '' ? [] : [Number(ref.split('/').at(-1))]))
      .toSorted((a, b) => a - b);
  return { base, fork, run, definitions, suggested, kept };
}

/** GitHub refusing what's asked. */
async function refuses(): Promise<never> {
  throw new GitHubError('GitHub answered 403: Resource not accessible by integration.');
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
    const { base, fork, run, kept, suggested } = setUp(storeJson());
    repos.push(base, changing(7, 'Ours.'), 'refs/lo/pr/7');
    repos.push(fork, changing(6, 'Theirs.'), 'refs/lo/pr/6');
    repos.push(fork, changing(8, 'Not yet.'), 'refs/lo/pr/8');
    const { failed, lines } = await run([
      fromFork(8),
      own(5, mergedAt()),
      fromFork(6, mergedAt()),
      own(7, mergedAt()),
    ]);
    expect(failed).toBeUndefined();
    expect(kept()).toEqual([6, 8]);
    expect(suggested()).toEqual(['Ours.', 'Theirs.']);
    const at = (what: RegExp) => lines.findIndex((line) => what.test(line));
    expect(at(/Read #7's overview/)).toBeGreaterThan(-1);
    expect(at(/Read #7's overview/)).toBeLessThan(at(/#8 is from them\/repo/));
    // One of the repository's own with no overview takes no more of the run.
    expect(at(/#5/)).toBe(-1);
  });

  test('is looked for from before that run began, and what ended before then is done', async () => {
    const { base, run, suggested } = setUp(storeJson());
    repos.push(base, changing(6, 'Missed.'), 'refs/lo/pr/6');
    repos.push(base, changing(7, 'Done before.'), 'refs/lo/pr/7');
    const last = new Date('2026-12-28T09:00:00Z');
    const since = new Date(last.getTime() - OVERLAP);
    const pulls = [
      own(6, mergedAt(since.toISOString())),
      own(7, mergedAt(new Date(since.getTime() - 1000).toISOString())),
    ];
    const { asked } = await run(pulls, { says: { lastRun: async () => last } });
    expect(asked).toContain(`updated us/repo ${since.toISOString()}`);
    expect(suggested()).toEqual(['Missed.']);
  });

  test('is looked for ninety days back where no run went through, or GitHub doesn’t say', async () => {
    const first = new Date(NOW.getTime() - FIRST * 24 * 60 * 60_000);
    const { run } = setUp();
    const last = new Date(first.getTime() - 1000);
    const each: RunOptions[] = [
      {},
      { workflow: undefined },
      { says: { lastRun: refuses } },
      { says: { lastRun: async () => last } },
    ];
    for (const options of each) {
      const { asked, failed } = await run([], options);
      expect(asked).toContain(`updated us/repo ${first.toISOString()}`);
      expect(failed).toBeUndefined();
    }
  });

  test('is left past the run’s time, which says how many', async () => {
    const { fork, run, kept } = setUp();
    repos.push(fork, changing(6, 'Theirs.'), 'refs/lo/pr/6');
    let asked = 0;
    const { failed, lines } = await run([fromFork(6), fromFork(8)], {
      now: () => new Date(NOW.getTime() + (asked++ === 0 ? 0 : BUDGET + 1)),
    });
    expect(failed).toBeUndefined();
    expect(kept()).toEqual([]);
    expect(lines.at(-1)).toMatch(
      /^warning: This run has taken 6 minutes, .* other 2 pull requests\./,
    );
  });

  test('has overviews copied where there are no definitions, or none Lo can read', async () => {
    const none = setUp();
    repos.push(none.fork, changing(6, 'Theirs.'), 'refs/lo/pr/6');
    expect((await none.run([fromFork(6, mergedAt())])).failed).toBeUndefined();
    expect(none.kept()).toEqual([6]);

    const broken = setUp('{');
    repos.push(broken.fork, changing(6, 'Theirs.'), 'refs/lo/pr/6');
    const { failed, lines } = await broken.run([fromFork(6, mergedAt())]);
    expect(failed).toMatch(/^Not everything could be caught up/);
    expect(lines).toContainEqual(
      expect.stringMatching(/^error: The definitions couldn't be caught up\./),
    );
    expect(broken.kept()).toEqual([6]);
  });
});

describe('a pull request that can’t be caught up', () => {
  test('holds back no other, and fails the run at its end, so the next looks as far back', async () => {
    const { fork, run, definitions, kept } = setUp(storeJson({ '#3': 'lease', '#4': 'burst' }));
    repos.push(fork, changing(6, 'Theirs.'), 'refs/lo/pr/6');
    const pulls = [own(4, mergedAt()), fromFork(6)];
    const github = fakeGitHub(pulls);
    const { failed, lines } = await run(pulls, {
      says: { pull: async (repo, pr) => (pr === 3 ? refuses() : github.pull(repo, pr)) },
    });
    expect(failed).toMatch(/^Not everything could be caught up/);
    expect(lines).toContain(
      "error: #3 couldn't be caught up. GitHub answered 403: Resource not accessible by integration.",
    );
    expect(definitions().terms.has('burst')).toBe(true);
    expect([...definitions().waiting.keys()]).toEqual([3]);
    expect(kept()).toEqual([6]);
  });

  test('never fails the run for what its fork does', async () => {
    const { fork, run, kept } = setUp(storeJson());
    repos.push(fork, changing(6, 'Theirs.'), 'refs/lo/pr/6');
    const forks: Record<string, Remote> = {
      'gone/repo': { url: join(root.dir, 'no-such-fork.git') },
      'slow/repo': { url: fork, limit: 0 },
    };
    const pulls = [mergedFrom(8, 'gone/repo'), mergedFrom(7, 'slow/repo'), fromFork(6, mergedAt())];
    const { failed, lines } = await run(pulls, { fork: (name) => forks[name] ?? { url: fork } });
    expect(failed).toBeUndefined();
    expect(lines.filter((line) => line.startsWith('warning: '))).toEqual([
      expect.stringMatching(/^warning: gone\/repo couldn't be read/),
      expect.stringMatching(/^warning: slow\/repo couldn't be read/),
    ]);
    expect(kept()).toEqual([6]);
  });

  test('fails it where GitHub refuses the definitions, but not for a fork’s suggestions', async () => {
    const { base, fork, run, suggested } = setUp(storeJson());
    repos.push(fork, changing(6, 'Theirs.'), 'refs/lo/pr/6');
    git(base, 'config', 'receive.hideRefs', 'refs/lo/terms');
    const theirs = await run([fromFork(6, mergedAt())]);
    expect(theirs.failed).toBeUndefined();
    expect(theirs.lines.at(-1)).toMatch(/^warning: /);
    repos.push(base, changing(7, 'Ours.'), 'refs/lo/pr/7');
    const ours = await run([own(7, mergedAt())]);
    expect(ours.failed).toMatch(/^Not everything could be caught up/);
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
    expect(asked.filter((each) => !each.startsWith('commit '))).toEqual(['pull us/repo 6']);
  });

  test('fails where GitHub has no such pull request', async () => {
    const { run } = setUp(storeJson());
    expect((await run([], { pr: 9 })).failed).toBe('us/repo has no pull request #9.');
  });
});
