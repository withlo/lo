/**
 * The overview workflow the installer writes, and the commands it runs: when it runs, what its
 * token may do, that it never checks out or runs a pull request's code, and that nothing a pull
 * request says reaches a shell; then `keep` and `fold` on the command line, GitHub's answers, and
 * the log the runner reads.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

import { actionsContext, actionsLog, ContextError } from '../src/actions.ts';
import { gitHubApi, GitHubError, isRepositoryName } from '../src/github.ts';
import { main } from '../src/main.ts';
import { tokenHeader } from '../src/remote.ts';
import { WORKFLOW_PATH, WORKFLOW_TEXT } from '../src/workflow.ts';
import { MANIFEST } from './support.ts';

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
      `npx --prefix "$tools" --yes ${MANIFEST.name}@${MANIFEST.version} keep --pr "$PR"`,
      `npx --prefix "$tools" --yes ${MANIFEST.name}@${MANIFEST.version} fold --pr "$PR"`,
    ]);
    expect(WORKFLOW_TEXT).toBe(
      SOURCE.replaceAll(`${MANIFEST.name}@{version}`, `${MANIFEST.name}@${MANIFEST.version}`),
    );
  });

  test('runs on a pull request’s events from the base branch, and by hand for one', () => {
    expect(SOURCE).toMatch(
      /^on:\n {2}pull_request_target:\n {4}types: \[opened, synchronize, reopened, closed\]\n {2}workflow_dispatch:\n/m,
    );
    expect(SOURCE).not.toMatch(/^\s+pull_request:/m);
  });

  test('runs for a pull request of the repository’s own only as it closes, merged or not', () => {
    const job = /^ {4}if: >-\n((?: {6}.*\n)+)/m.exec(SOURCE)![1]!.replace(/\s+/g, ' ').trim();
    expect(job).toBe(
      "github.event_name == 'workflow_dispatch' || github.event.action == 'closed' || github.event.pull_request.head.repo.full_name != github.repository",
    );
  });

  test('leaves a fork no way to take the time the definitions need', () => {
    const [job] = /^ {4}timeout-minutes: (\d+)$/m.exec(SOURCE)!.slice(1).map(Number);
    const [keep, fold] = SOURCE.split(/^ {6}- name: /m).slice(1);
    const [step] = /^ {8}timeout-minutes: (\d+)$/m.exec(keep!)!.slice(1).map(Number);
    expect(keep).toContain(' keep --pr ');
    expect(job! - step!).toBeGreaterThanOrEqual(5);
    // A step past its time fails, and the job isn't cancelled, so the next one runs.
    expect(fold).toContain(' fold --pr ');
    expect(fold).toContain('if:\n          ${{ !cancelled() && (');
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
    expect(scripts).toHaveLength(2);
    for (const script of scripts) expect(script).not.toContain('${{');
    // The pull request's number is the only value taken from the event.
    const values = [...SOURCE.matchAll(/\$\{\{([^}]*)\}\}/g)].map(([, inner]) =>
      inner!.replace(/\s+/g, ' ').trim(),
    );
    expect(new Set(values)).toEqual(
      new Set([
        'github.event.pull_request.number || inputs.pr',
        'github.token',
        "!cancelled() && (github.event_name == 'workflow_dispatch' || github.event.action == 'closed')",
      ]),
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

describe('keep and fold on the command line', () => {
  test('take a pull request’s number, and nothing else', async () => {
    for (const command of ['keep', 'fold']) {
      expect(await ran([command])).toMatchObject({ status: 2 });
      expect((await ran([command])).err).toContain(`${command} needs --pr`);
      expect((await ran([command, '--pr', 'x'])).err).toContain(
        "--pr takes a pull request's number",
      );
      expect((await ran([command, '--pr', '5', '--stack', '3'])).err).toContain(
        `${command} takes only --pr`,
      );
      expect((await ran([command, '--pr', '5', 'folder'])).err).toContain(
        `${command} takes only --pr`,
      );
    }
  });

  test('say, as the runner shows an error, that they run in the workflow', async () => {
    const keeping = await ran(['keep', '--pr', '5'], { GITHUB_TOKEN: 'x' });
    expect(keeping).toMatchObject({ status: 2, err: '' });
    expect(commandsOf(keeping.out)).toEqual([
      '::error::GITHUB_REPOSITORY names no repository. keep and fold run in the repository’s workflow.',
    ]);
    const folding = await ran(['fold', '--pr', '5'], {
      GITHUB_REPOSITORY: 'us/repo',
      PATH: process.env.PATH,
    });
    expect(commandsOf(folding.out)).toEqual([
      '::error::GITHUB_TOKEN is empty. The workflow passes it the token.',
    ]);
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
    for (const name of [
      '-a/b',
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

/** A fetch that answers each request with what `answer` gives, and keeps what was asked. */
function fetcher(answer: (url: string) => { status: number; body: unknown }) {
  const asked: { url: string; authorization: string | null }[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    asked.push({ url, authorization: new Headers(init?.headers).get('Authorization') });
    const { status, body } = answer(url);
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
  return { asked, fetch };
}

/** Waits for nothing. */
const pause = async (): Promise<void> => {};

describe('what GitHub says', () => {
  const PULL = {
    number: 5,
    state: 'closed',
    merged: true,
    merged_at: '2026-11-28T08:00:00Z',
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

  test('asks again once after a server error, and says what a refusal says', async () => {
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
    const refused = fetcher(() => ({
      status: 403,
      body: { message: 'Resource not accessible by integration\n::error::x' },
    }));
    await expect(
      gitHubApi('https://api.github.com', 't', refused.fetch, pause).pull('us/repo', 5),
    ).rejects.toThrow('GitHub answered 403: Resource not accessible by integration ::error::x.');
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
});
