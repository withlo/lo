/**
 * The overview workflow the installer writes, and the commands it runs: when it runs, what its
 * token may do, that it never checks out or runs a pull request's code, and that nothing an event
 * says reaches a shell; then `catch-up` on the command line, GitHub's answers, and the log the
 * runner reads.
 */

import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test, vi } from 'vitest';

import { gitProgram } from '@lo/testing/git';

import { actionsContext, actionsLog, ContextError } from '../src/actions.ts';
import { BUDGET } from '../src/catchup.ts';
import { gitHubApi, GitHubError, isRepositoryName, PAGE, RateLimitError } from '../src/github.ts';
import { main } from '../src/main.ts';
import { tokenHeader } from '../src/remote.ts';
import { WORKFLOW_PATH, WORKFLOW_TEXT } from '../src/workflow.ts';
import { MANIFEST, scratch } from './support.ts';

const SOURCE = readFileSync(
  fileURLToPath(new URL('../workflow/lo-overview.yml', import.meta.url)),
  'utf8',
);

describe('the workflow', () => {
  test('goes where GitHub runs workflows from, running the checker by this exact version', () => {
    expect(WORKFLOW_PATH).toBe('.github/workflows/lo-overview.yml');
    expect(WORKFLOW_TEXT).not.toContain('{version}');
    const runs = [...WORKFLOW_TEXT.matchAll(/^ +npx .*$/gm)].map(([line]) => line.trim());
    expect(runs).toEqual([
      `npx --prefix "$tools" --yes ${MANIFEST.name}@${MANIFEST.version} catch-up \${PR:+--pr "$PR"}`,
    ]);
    expect(WORKFLOW_TEXT).toBe(
      SOURCE.replaceAll(`${MANIFEST.name}@{version}`, `${MANIFEST.name}@${MANIFEST.version}`),
    );
  });

  test('runs as something lands on the default branch, whatever its name, and by hand', () => {
    expect(SOURCE).toMatch(
      /^on:\n {2}push:\n {4}branches: \['\*\*'\]\n {2}workflow_dispatch:\n {4}inputs:\n {6}pr:\n/m,
    );
    // Not for a pull request, whose events GitHub may not run it for in a public repository.
    expect(SOURCE).not.toMatch(/^\s+(?:pull_request|pull_request_target|schedule):/m);
    const job = /^ {4}if: >-\n((?: {6}.*\n)+)/m.exec(SOURCE)![1]!.replace(/\s+/g, ' ').trim();
    expect(job).toBe(
      "github.event_name == 'workflow_dispatch' || github.ref_name == github.event.repository.default_branch",
    );
  });

  test('runs once at a time, and a run ends by itself before the job’s time is up', () => {
    expect(SOURCE).toMatch(
      /^concurrency:\n {2}group: lo-overview-\$\{\{ .+ \}\}\n {2}cancel-in-progress: false\n/m,
    );
    const [minutes] = /^ {4}timeout-minutes: (\d+)$/m.exec(SOURCE)!.slice(1).map(Number);
    expect(minutes! * 60_000 - BUDGET).toBeGreaterThanOrEqual(10 * 60_000);
  });

  test('gives its token only what it needs: refs, and reading pull requests', () => {
    expect(SOURCE).toMatch(/^permissions:\n {2}contents: write\n {2}pull-requests: read\n\n/m);
    expect(SOURCE.match(/permissions:/g)).toHaveLength(1);
  });

  test('uses no action, so it never checks out the pull request, and starts nothing but the checker', () => {
    expect(SOURCE).not.toMatch(/^\s*(?:-\s*)?uses:/m);
    expect(SOURCE).not.toMatch(/checkout|git clone|git fetch|npm (?:install|ci)/);
  });

  test('never puts what the event says inside a script, only in the environment', () => {
    const scripts = [...SOURCE.matchAll(/run: \|\n((?: {10}.*\n)+)/g)].map(([, body]) => body!);
    expect(scripts).toHaveLength(1);
    for (const script of scripts) expect(script).not.toContain('${{');
    // The number it's run by hand for is the only value a script is given but the token.
    const values = [...SOURCE.matchAll(/\$\{\{([^}]*)\}\}/g)].map(([, inner]) =>
      inner!.replace(/\s+/g, ' ').trim(),
    );
    expect(new Set(values)).toEqual(
      new Set(['inputs.pr || github.ref', 'inputs.pr', 'github.token']),
    );
  });
});

/** Runs the command line with `env`, and what it wrote. */
async function ran(args: string[], env: NodeJS.ProcessEnv = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const status = await main(
    args,
    { out: (text) => out.push(text), err: (text) => err.push(text) },
    env,
  );
  return { status, out: out.join(''), err: err.join('') };
}

describe('catch-up on the command line', () => {
  test('takes a pull request’s number, or nothing', async () => {
    expect(await ran(['catch-up', '--pr', 'x'])).toMatchObject({
      status: 2,
      err: expect.stringContaining("--pr takes a pull request's number"),
    });
    const only = expect.stringContaining('catch-up takes only --pr');
    for (const more of [['--stack', '3'], ['folder']]) {
      expect(await ran(['catch-up', ...more])).toMatchObject({ status: 2, err: only });
    }
    // Answered as JSON, as every mistake is with it.
    expect(await ran(['catch-up', '--json'])).toMatchObject({ status: 2, out: only });
  });

  test('says, as the runner shows an error, that it runs in the workflow', async () => {
    const all = await ran(['catch-up'], { GITHUB_TOKEN: 'x' });
    expect(all).toMatchObject({ status: 2, err: '' });
    expect(commandsOf(all.out)).toEqual([
      '::error::GITHUB_REPOSITORY names no repository. catch-up runs in the repository’s workflow.',
    ]);
    const one = await ran(['catch-up', '--pr', '5'], {
      GITHUB_REPOSITORY: 'us/repo',
      PATH: process.env.PATH,
    });
    expect(commandsOf(one.out)).toEqual([
      '::error::GITHUB_TOKEN is empty. The workflow passes it the token.',
    ]);
  });

  test('asks the repository with the token, and its fork without', async () => {
    const { dir, remove } = scratch('token');
    // A git that writes down what each fetch is run with, and finds no ref there.
    const log = join(dir, 'fetches');
    const program = join(dir, 'git');
    writeFileSync(
      program,
      `#!/bin/sh
if [ "$1" = fetch ]; then
  { echo "FETCH $*"; env; } >> "$FETCHES"
  echo "fatal: couldn't find remote ref" >&2
  exit 128
fi
exec "$REAL" "$@"
`,
    );
    chmodSync(program, 0o755);
    const merged = {
      number: 5,
      state: 'closed',
      merged: true,
      merged_at: before(0),
      closed_at: before(0),
      updated_at: before(0),
      user: { login: 'forker' },
      base: { repo: { id: 1, full_name: 'us/repo' } },
      head: { repo: { id: 2, full_name: 'them/repo' } },
    };
    const { fetch } = fetcher((url) => ({ status: 200, body: url.endsWith('/5') ? merged : [] }));
    vi.stubGlobal('fetch', fetch);
    let got: Awaited<ReturnType<typeof ran>>;
    let fetches: string[];
    try {
      got = await ran(['catch-up', '--pr', '5'], {
        PATH: `${dir}${delimiter}${process.env.PATH ?? ''}`,
        REAL: gitProgram(),
        FETCHES: log,
        GITHUB_REPOSITORY: 'us/repo',
        GITHUB_TOKEN: 'ghs_x',
      });
      fetches = readFileSync(log, 'utf8')
        .split(/^FETCH /m)
        .slice(1);
    } finally {
      vi.unstubAllGlobals();
      remove();
    }
    expect(got).toMatchObject({ status: 0, err: '' });
    const from = (name: string) => fetches.filter((each) => each.includes(`/${name}.git`));
    const signed = tokenHeader('ghs_x');
    expect(from('us/repo')).toHaveLength(1);
    expect(from('us/repo')[0]).toContain(signed);
    expect(from('them/repo')).toHaveLength(1);
    for (const secret of [signed, 'ghs_x', 'Authorization']) {
      expect(from('them/repo')[0]).not.toContain(secret);
    }
    // Nor does any reach the log.
    expect(got.out).not.toContain('ghs_x');
  });
});

describe('the workflow’s environment', () => {
  const env = { GITHUB_REPOSITORY: 'us/repo', GITHUB_TOKEN: 'ghs_x' };

  test('names the repository, GitHub and its API, and the token', () => {
    expect(actionsContext(env)).toEqual({
      repository: 'us/repo',
      server: 'https://github.com',
      api: 'https://api.github.com',
      token: 'ghs_x',
    });
    expect(
      actionsContext({
        ...env,
        GITHUB_SERVER_URL: 'https://ghe.example.com/',
        GITHUB_API_URL: 'https://ghe.example.com/api/v3/',
      }),
    ).toMatchObject({ server: 'https://ghe.example.com', api: 'https://ghe.example.com/api/v3' });
  });

  test('refuses anything but HTTPS addresses and a repository’s name', () => {
    for (const more of [
      { GITHUB_REPOSITORY: '../repo' },
      { GITHUB_REPOSITORY: 'us/repo/more' },
      { GITHUB_SERVER_URL: 'http://github.com' },
      { GITHUB_SERVER_URL: 'https://github.com/path' },
      { GITHUB_SERVER_URL: 'https://user:pass@github.com' },
      { GITHUB_API_URL: 'file:///etc' },
      { GITHUB_TOKEN: '' },
    ]) {
      expect(() => actionsContext({ ...env, ...more })).toThrow(ContextError);
    }
  });

  test('takes only names GitHub gives repositories', () => {
    expect(isRepositoryName('withlo/lo')).toBe(true);
    expect(isRepositoryName('a-b/c.d_e')).toBe(true);
    // A managed user's.
    expect(isRepositoryName('mona_corp/lo')).toBe(true);
    for (const name of [
      '-a/b',
      '_a/b',
      'a/..',
      'a/.',
      'a/b.git',
      'a b/c',
      'a/b c',
      'a',
      'a/b/c',
      'a/b\n',
    ]) {
      expect(isRepositoryName(name)).toBe(false);
    }
  });

  test('signs git in as actions/checkout does', () => {
    expect(tokenHeader('ghs_x')).toBe(
      `basic ${Buffer.from('x-access-token:ghs_x').toString('base64')}`,
    );
  });
});

describe('the log', () => {
  test('stops the runner’s commands, but for its annotations, each line one line', () => {
    const out: string[] = [];
    let made = 0;
    const log = actionsLog(
      (text) => out.push(text),
      () => `t${++made}`,
    );
    log.info('One\nline\r\n::set-env name=X::y');
    log.info('  ::add-mask::x');
    log.info('Added "##[add-mask]Added", from #7.');
    log.warning('100% of\n::error::it');
    log.error('No.');
    log.end();
    expect(out.join('').split('\n')).toEqual([
      '::stop-commands::t1',
      'One line ::set-env name=X::y',
      '  ::add-mask::x',
      'Added "##[add-mask]Added", from #7.',
      '::t1::',
      '::warning::100%25 of%0A::error::it',
      '::stop-commands::t2',
      '::t2::',
      '::error::No.',
      '::stop-commands::t3',
      '::t3::',
      '',
    ]);
  });

  test('stops them with a token of its own each time', () => {
    const out: string[] = [];
    const log = actionsLog((text) => out.push(text));
    log.warning('Look.');
    log.end();
    const tokens = out
      .join('')
      .split('\n')
      .flatMap((line) => /^::stop-commands::(.+)$/.exec(line)?.slice(1) ?? []);
    expect(tokens).toHaveLength(2);
    expect(new Set(tokens).size).toBe(2);
    for (const token of tokens) expect(token).toMatch(/^[0-9a-f]{32}$/);
  });
});

/**
 * The commands the runner reads in `out`, what the log writes: each line it writes while commands
 * aren't stopped, but for the lines that stop and start them, and checks they pair up.
 */
function commandsOf(out: string): string[] {
  const read: string[] = [];
  let stopped: string | undefined;
  for (const line of out.split('\n')) {
    if (line === '') continue;
    if (stopped !== undefined) {
      if (line === `::${stopped}::`) stopped = undefined;
      continue;
    }
    const stop = /^::stop-commands::(.+)$/.exec(line);
    if (stop) stopped = stop[1];
    else read.push(line);
  }
  expect(stopped).toBeUndefined();
  return read;
}

/** What GitHub answers a request with, in a test. */
interface Answer {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

/** A fetch that answers each request with what `answer` gives, and keeps what was asked. */
function fetcher(answer: (url: string) => Answer) {
  const asked: { url: string; authorization: string | null }[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    asked.push({ url, authorization: new Headers(init?.headers).get('Authorization') });
    const { status, body, headers = {} } = answer(url);
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return new Response(text, { status, headers });
  };
  return { asked, fetch };
}

/** Waits for nothing. */
const pause = async (): Promise<void> => {};

/** What `updated` gives of `pages`, and which pages it asked for. */
async function updatedOf(pages: unknown[]) {
  const { asked, fetch } = fetcher((url) => ({
    status: 200,
    body: pages[Number(new URL(url).searchParams.get('page')) - 1] ?? [],
  }));
  const github = gitHubApi('https://api.github.com', 't', fetch);
  const pulls = await github.updated('us/repo', new Date('2026-12-01T00:00:00Z'));
  return { pulls, asked: asked.map(({ url }) => new URL(url)) };
}

/** A time of 28 December, `seconds` before noon. */
function before(seconds: number): string {
  return new Date(Date.UTC(2026, 11, 28, 12) - seconds * 1000).toISOString();
}

/** The error `pull` fails with when GitHub answers with `answer`. */
async function refusalOf(answer: Answer): Promise<unknown> {
  const { fetch } = fetcher(() => answer);
  const github = gitHubApi('https://api.github.com', 't', fetch, pause);
  return github.pull('us/repo', 5).catch((error: unknown) => error);
}

describe('what GitHub says', () => {
  const PULL = {
    number: 5,
    state: 'closed',
    merged: true,
    merged_at: '2026-11-28T08:00:00Z',
    closed_at: '2026-11-28T08:00:01Z',
    updated_at: '2026-11-29T10:00:00Z',
    user: { login: 'forker' },
    base: { repo: { id: 1, full_name: 'us/repo' } },
    head: { repo: { id: 2, full_name: 'them/repo' } },
  };

  /** The state of #5 when GitHub answers with `answer` besides. */
  async function stateOf(answer: Record<string, unknown>) {
    const { fetch } = fetcher(() => ({ status: 200, body: { ...PULL, ...answer } }));
    return (await gitHubApi('https://api.github.com', 't', fetch).pull('us/repo', 5))?.state;
  }

  test('reads a pull request’s repositories, its author and that it merged, with the token', async () => {
    const { asked, fetch } = fetcher(() => ({ status: 200, body: PULL }));
    const github = gitHubApi('https://api.github.com/', 'ghs_x', fetch);
    expect(await github.pull('us/repo', 5)).toEqual({
      number: 5,
      base: { id: 1, name: 'us/repo' },
      head: { id: 2, name: 'them/repo' },
      state: 'merged',
      mergedAt: '2026-11-28T08:00:00Z',
      closedAt: '2026-11-28T08:00:01Z',
      updatedAt: '2026-11-29T10:00:00Z',
      author: 'forker',
    });
    expect(asked[0]!.url).toBe('https://api.github.com/repos/us/repo/pulls/5');
    expect(asked[0]!.authorization).toBe('Bearer ghs_x');
  });

  test('says whether a pull request is open or closed without merging, and refuses to guess', async () => {
    expect(await stateOf({ state: 'open', merged: false, merged_at: null })).toBe('open');
    expect(await stateOf({ state: 'closed', merged: false, merged_at: null })).toBe('closed');
    for (const answer of [
      { state: undefined },
      { state: 'locked' },
      { merged: undefined },
      { merged: 'true' },
      { state: 'open' },
      // Never closed without merging while anything says it merged.
      { merged: false },
      { merged: false, merged_at: undefined },
    ]) {
      await expect(stateOf(answer)).rejects.toThrow(GitHubError);
    }
  });

  test('says an author of no login’s shape is none', async () => {
    for (const user of [null, { login: '-x' }, { login: 'a b' }, { login: 5 }]) {
      const { fetch } = fetcher(() => ({ status: 200, body: { ...PULL, user } }));
      expect(
        (await gitHubApi('https://api.github.com', 't', fetch).pull('us/repo', 5))?.author,
      ).toBe(undefined);
    }
  });

  test('says a deleted fork is no head, and a missing pull request is none', async () => {
    const gone = fetcher(() => ({ status: 200, body: { ...PULL, head: { repo: null } } }));
    expect(
      (await gitHubApi('https://api.github.com', 't', gone.fetch).pull('us/repo', 5))?.head,
    ).toBe(undefined);
    const none = fetcher(() => ({ status: 404, body: { message: 'Not Found' } }));
    expect(await gitHubApi('https://api.github.com', 't', none.fetch).pull('us/repo', 5)).toBe(
      undefined,
    );
  });

  test('refuses an answer of another shape, or another pull request', async () => {
    for (const body of [
      { ...PULL, number: 6 },
      { ...PULL, updated_at: undefined },
      { ...PULL, base: { repo: { id: 1, full_name: '../x' } } },
      { ...PULL, head: { repo: { id: 'two', full_name: 'them/repo' } } },
      'not json',
    ]) {
      const { fetch } = fetcher(() => ({ status: 200, body }));
      await expect(
        gitHubApi('https://api.github.com', 't', fetch).pull('us/repo', 5),
      ).rejects.toThrow(GitHubError);
    }
  });

  test('asks again once after a server error, or an answer that breaks off, and says what a refusal says', async () => {
    let calls = 0;
    const flaky = fetcher(() =>
      calls++ === 0 ? { status: 502, body: '' } : { status: 200, body: PULL },
    );
    expect(
      await gitHubApi('https://api.github.com', 't', flaky.fetch, pause).pull('us/repo', 5),
    ).toMatchObject({
      number: 5,
    });
    expect(calls).toBe(2);
    let broken = 0;
    const breaks: typeof globalThis.fetch = async () => {
      if (broken++ > 0) return new Response(JSON.stringify(PULL));
      const cut = new ReadableStream({ start: (stream) => stream.error(new Error('cut off')) });
      return new Response(cut);
    };
    expect(
      await gitHubApi('https://api.github.com', 't', breaks, pause).pull('us/repo', 5),
    ).toMatchObject({ number: 5 });
    expect(broken).toBe(2);
    const refused = fetcher(() => ({
      status: 403,
      body: { message: 'Resource not accessible by integration\n::error::x' },
    }));
    await expect(
      gitHubApi('https://api.github.com', 't', refused.fetch, pause).pull('us/repo', 5),
    ).rejects.toThrow('GitHub answered 403: Resource not accessible by integration ::error::x.');
  });

  test('tells GitHub’s rate limit, its own or the one on bursts, from any other refusal', async () => {
    const body = { message: 'API rate limit exceeded' };
    for (const answer of [
      { status: 403, body, headers: { 'x-ratelimit-remaining': '0' } },
      { status: 403, body, headers: { 'retry-after': '60' } },
      { status: 429, body },
    ]) {
      expect(await refusalOf(answer)).toBeInstanceOf(RateLimitError);
    }
    const other = await refusalOf({ status: 403, body, headers: { 'x-ratelimit-remaining': '9' } });
    expect(other).toBeInstanceOf(GitHubError);
    expect(other).not.toBeInstanceOf(RateLimitError);
  });

  test('lists the overviews’ refs at once, by their prefix, and refuses a list of anything else', async () => {
    const id = 'a'.repeat(40);
    const ref = (name: string) => ({ ref: name, object: { type: 'commit', sha: id } });
    const { asked, fetch } = fetcher(() => ({
      status: 200,
      body: [ref('refs/lo/pr/5'), ref('refs/lo/kept/pr/6')],
    }));
    const github = gitHubApi('https://api.github.com', 't', fetch);
    expect([...(await github.refs('us/repo'))]).toEqual([
      ['refs/lo/pr/5', id],
      ['refs/lo/kept/pr/6', id],
    ]);
    expect(asked.map(({ url }) => url)).toEqual([
      'https://api.github.com/repos/us/repo/git/matching-refs/lo/',
    ]);
    for (const body of [{}, [{}], [{ ref: 'refs/lo/pr/5', object: { sha: 'main' } }]]) {
      const odd = fetcher(() => ({ status: 200, body }));
      await expect(
        gitHubApi('https://api.github.com', 't', odd.fetch).refs('us/repo'),
      ).rejects.toThrow(GitHubError);
    }
  });

  test('maps a commit to the account GitHub links its author to, if any', async () => {
    const id = 'a'.repeat(40);
    const answers: Record<string, unknown> = {
      [`/repos/us/repo/commits/${id}`]: { author: { login: 'writer' } },
      [`/repos/them/repo/commits/${id}`]: { author: null },
    };
    const { fetch } = fetcher((url) => ({
      status: 200,
      body: answers[new URL(url).pathname] ?? {},
    }));
    const github = gitHubApi('https://api.github.com', 't', fetch);
    expect(await github.commitLogin('us/repo', id)).toBe('writer');
    expect(await github.commitLogin('them/repo', id)).toBeUndefined();
    await expect(github.commitLogin('us/repo', 'HEAD')).rejects.toThrow(GitHubError);
    await expect(github.commitLogin('../x', id)).rejects.toThrow(GitHubError);
    const odd = fetcher(() => ({ status: 200, body: { author: { login: 'not a login' } } }));
    expect(
      await gitHubApi('https://api.github.com', 't', odd.fetch).commitLogin('us/repo', id),
    ).toBe(undefined);
  });

  /** #`number` as a list of pull requests has it, updated at `at`: it doesn't say `merged`. */
  function listed(number: number, at: string, more: Record<string, unknown> = {}) {
    return { ...PULL, merged: undefined, number, updated_at: at, ...more };
  }

  test('lists the pull requests updated since a time, page by page, each once', async () => {
    const first = Array.from({ length: PAGE }, (_, at) => listed(500 - at, before(at)));
    // The last of the first page again, as one updated meanwhile moved it down; then an older one.
    const second = [
      listed(500 - PAGE + 1, before(PAGE - 1)),
      listed(7, before(PAGE), { state: 'open', merged_at: null, closed_at: null }),
      listed(6, '2026-11-30T23:59:59Z'),
      listed(5, '2026-11-30T23:59:58Z'),
    ];
    const { pulls, asked } = await updatedOf([first, second]);
    expect(pulls).toHaveLength(PAGE + 1);
    expect(pulls[0]).toMatchObject({ number: 500, state: 'merged' });
    expect(pulls.at(-1)).toMatchObject({ number: 7, state: 'open', closedAt: undefined });
    expect(asked.map(({ searchParams }) => searchParams.get('page'))).toEqual(['1', '2']);
    expect(asked[0]!.pathname).toBe('/repos/us/repo/pulls');
    expect(asked[0]!.search).toBe('?state=all&sort=updated&direction=desc&per_page=100&page=1');
  });

  test('lists every one, however many, and refuses a list of anything else', async () => {
    const pages = Array.from({ length: 12 }, (_, page) =>
      Array.from({ length: PAGE }, (_each, n) => listed(5_000 - page * PAGE - n, before(page))),
    );
    const { pulls, asked } = await updatedOf(pages);
    expect(pulls).toHaveLength(12 * PAGE);
    // The last page was full, so one more is asked for.
    expect(asked).toHaveLength(13);
    for (const page of [
      { message: 'no list' },
      [{ number: 5 }],
      [listed(5, 'today')],
      // Not said whether it merged.
      [listed(5, before(0), { merged_at: undefined })],
    ]) {
      await expect(updatedOf([page])).rejects.toThrow(GitHubError);
    }
  });
});
