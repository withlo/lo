/**
 * `fold`: what a pull request's merge or closing does to the store at `refs/lo/terms` in the base
 * repository. The terms that wait for it are added or dropped, and its overview's Changed terms are
 * suggested: the base repository's overview, else the fork's, else the copy. Local bare repositories
 * stand in for both, and a fake GitHub for GitHub's answers.
 */

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { parseStore, STORE_LIMITS, type Store, type Suggestion } from '@lo/artifact';
import { git } from '@lo/testing/git';

import { ATTEMPTS, fold, gitName, type FoldOptions } from '../src/fold.ts';
import type { PullRequest } from '../src/github.ts';
import { fakeGitHub, fromFork, keptLog, openWorkspace, overviewText, Repos } from './remotes.ts';
import { scratch } from './support.ts';

let root: ReturnType<typeof scratch>;
let repos: Repos;

beforeAll(() => {
  root = scratch('fold');
  repos = new Repos(root.dir);
});

afterAll(() => root.remove());

const PR = 7;
const MERGED = '2026-11-28T08:00:00Z';
const NOW = new Date('2026-11-28T09:30:00.250Z');

/** #7, merged, from the fork. */
const merged = (more: Partial<PullRequest> = {}) =>
  fromFork(PR, { state: 'merged', mergedAt: MERGED, ...more });

/** #7, closed without merging. */
const closed = () => fromFork(PR, { state: 'closed' });

/** An overview of #7 whose glossary holds `entries`, each a line, all linked from its tl;dr. */
function withGlossary(...entries: string[]): string {
  const keys = entries.map((line) => /\*\*(.+?)\*\*/.exec(line)![1]!);
  const links = keys.map((key) => `[${key}](<term:${key}>)`).join(', ');
  return overviewText(PR, `It uses ${links}.`, `## Glossary\n\n${entries.join('\n')}\n`);
}

const BUCKET = '- **bucket** (new): The tokens a tenant has to spend.';
const TOKEN = '- **token** (changed): What a request spends to go through.';
const TENANT = '- **tenant**: An account the quota is counted for.';

/** `terms.json` holding `terms`, each a term's entry by its key, and `waiting` for #7. */
function storeJson(
  terms: Record<string, Record<string, unknown>>,
  waiting?: Record<string, Record<string, unknown>>,
): string {
  return JSON.stringify({ format: 1, terms, ...(waiting ? { waiting: { '#7': waiting } } : {}) });
}

/** A term's entry, by octocat, from #2, with `more`. */
function entry(term: string, definition: string, more: Record<string, unknown> = {}) {
  return {
    term,
    definition,
    written: 'agent',
    by: { login: 'octocat' },
    from: '#2',
    at: '2026-11-20T10:00:00Z',
    ...more,
  };
}

/** A waiting term's entry, added by mona, with `more`. */
function waits(term: string, definition: string, more: Record<string, unknown> = {}) {
  return {
    term,
    definition,
    written: 'human',
    by: { login: 'mona' },
    at: '2026-11-26T10:00:00Z',
    ...more,
  };
}

/** The token the glossaries below change. */
const STORED_TOKEN = { token: entry('token', 'What a request spends.') };

/** A base repository and a fork, and a way to run `fold` for them with what GitHub says. */
function setUp() {
  const base = repos.bare('base');
  const fork = repos.bare('fork');
  const logins: Record<string, string> = {};
  const run = async (
    pulls: readonly PullRequest[] = [merged()],
    more: Partial<FoldOptions> = {},
  ) => {
    const log = keptLog();
    const workspace = await openWorkspace();
    try {
      await fold({
        pr: PR,
        base: { name: 'us/repo', remote: { url: base } },
        fork: () => ({ url: fork }),
        github: fakeGitHub(pulls, logins),
        log,
        workspace,
        now: () => NOW,
        pause: async () => {},
        ...more,
      });
    } finally {
      workspace.close();
    }
    return log.lines;
  };
  /** The store `refs/lo/terms` holds in the base repository, read as Lo reads it. */
  const store = (): Store => {
    const text = git(base, 'cat-file', 'blob', 'refs/lo/terms:terms.json');
    const read = parseStore(text);
    if (!read.ok) throw new Error(read.problem.message);
    return read.store;
  };
  /** Sets the base repository's store to `text`, and returns its commit. */
  const setStore = (text: string, parents: string[] = []): string => {
    const id = repos.commit({ 'terms.json': text }, parents);
    repos.push(base, id, 'refs/lo/terms');
    return id;
  };
  /** Puts an overview of #7 whose glossary holds `entries` on the fork's ref. */
  const overview = (...entries: string[]): string => {
    const id = repos.commit({ 'artifact.md': withGlossary(...entries) });
    repos.push(fork, id, `refs/lo/pr/${PR}`);
    return id;
  };
  return { base, fork, logins, run, store, setStore, overview };
}

/** What each term in `store` is defined as, by its key. */
function definitions(store: Store): Record<string, string> {
  return Object.fromEntries([...store.terms].map(([key, term]) => [key, term.definition]));
}

/** The suggestions each term in `store` has, by its key, for those that have some. */
function suggestions(store: Store): Record<string, string[]> {
  return Object.fromEntries(
    [...store.terms].flatMap(([key, term]) =>
      term.suggestions.length > 0 ? [[key, term.suggestions.map((each) => each.definition)]] : [],
    ),
  );
}

describe('the terms that waited for a pull request', () => {
  const LEASE = waits('lease', 'How long a bucket is held.', { aliases: ['leases'] });

  test('are added as it merges, by whoever added them, in one commit, with or without an overview', async () => {
    const { base, run, store, setStore } = setUp();
    const before = setStore(storeJson(STORED_TOKEN, { lease: LEASE }));
    expect(await run()).toEqual([
      'info: Added "lease", which waited for #7.',
      expect.stringMatching(/^info: Pushed [0-9a-f]{40} to refs\/lo\/terms, after [0-9a-f]{40}\.$/),
      'info: #7 has no overview, so it suggests no definitions.',
    ]);
    expect(store().terms.get('lease')).toEqual({
      key: 'lease',
      term: 'lease',
      definition: 'How long a bucket is held.',
      aliases: ['leases'],
      written: 'human',
      by: { login: 'mona' },
      from: PR,
      at: '2026-11-26T10:00:00Z',
      suggestions: [],
      changes: [],
    });
    expect(store().waiting.size).toBe(0);
    expect(store().terms.has('token')).toBe(true);
    // One commit, of one file, by the workflow's account.
    expect(git(base, 'rev-parse', 'refs/lo/terms^')).toBe(before);
    expect(git(base, 'ls-tree', '--name-only', 'refs/lo/terms')).toBe('terms.json');
    expect(git(base, 'log', '-1', '--format=%an <%ae> %at %s', 'refs/lo/terms')).toBe(
      `github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com> ${Math.floor(NOW.getTime() / 1000)} Add the terms that waited for pull request #7`,
    );
  });

  test('become a suggestion where the glossary has another definition by then', async () => {
    const { run, store, setStore } = setUp();
    setStore(storeJson({ lease: entry('lease', 'A hold on a bucket.') }, { lease: LEASE }));
    expect(await run()).toContain(
      'info: The definitions have "lease" by now, with another definition, so the one that waited for #7 is a suggestion.',
    );
    expect(definitions(store())).toEqual({ lease: 'A hold on a bucket.' });
    expect(store().terms.get('lease')!.suggestions).toEqual<Suggestion[]>([
      {
        definition: 'How long a bucket is held.',
        written: 'human',
        by: { login: 'mona' },
        from: PR,
        at: '2026-11-26T10:00:00Z',
      },
    ]);
    expect(store().waiting.size).toBe(0);
  });

  test('change nothing where it has the same one by then, and wait no more', async () => {
    const { run, store, setStore } = setUp();
    const has = entry('lease', 'How long  a bucket is held.', { written: 'human', from: 'lo' });
    setStore(storeJson({ lease: has }, { lease: LEASE }));
    expect(await run()).toContain(
      'info: The definitions have "lease" already, with the definition that waited for #7.',
    );
    expect(store().terms.get('lease')).toMatchObject({ from: 'lo', aliases: [], suggestions: [] });
    expect(store().waiting.size).toBe(0);
  });

  test('are dropped as it closes without merging, whatever its overview holds', async () => {
    const { base, overview, run, store, setStore } = setUp();
    setStore(
      JSON.stringify({
        format: 1,
        terms: STORED_TOKEN,
        waiting: { '#7': { lease: LEASE }, '#8': { lease: LEASE } },
      }),
    );
    overview(TOKEN, BUCKET);
    expect((await run([closed()]))[0]).toBe(
      'info: Dropped "lease", which waited for #7: it closed without merging.',
    );
    expect(definitions(store())).toEqual({ token: 'What a request spends.' });
    expect(suggestions(store())).toEqual({});
    expect([...store().waiting.keys()]).toEqual([8]);
    expect(git(base, 'log', '-1', '--format=%s', 'refs/lo/terms')).toBe(
      'Drop the terms waiting for pull request #7',
    );
  });

  test('stay when it opens again as they’re dropped, with one added since', async () => {
    const { base, run, store, setStore } = setUp();
    const first = setStore(storeJson(STORED_TOKEN, { lease: LEASE }));
    const pulls = [closed()];
    const quota = waits('quota', 'How much a tenant may take.');
    let added: string | undefined;
    const lines = await run(pulls, {
      beforePush: async () => {
        if (added !== undefined) return;
        pulls[0] = fromFork(PR);
        added = setStore(storeJson(STORED_TOKEN, { lease: LEASE, quota }), [first]);
      },
    });
    expect(lines.at(-1)).toBe('info: #7 is open now, so the terms waiting for it stay.');
    expect(repos.ref(base, 'refs/lo/terms')).toBe(added);
    expect([...store().waiting.get(PR)!.keys()]).toEqual(['lease', 'quota']);
  });

  test('wait on while it’s open, and while another merges or closes', async () => {
    const { base, run, setStore } = setUp();
    const held = setStore(storeJson(STORED_TOKEN, { lease: LEASE }));
    expect(await run([fromFork(PR)])).toEqual([
      "info: #7 is open, so it changes nothing in the repository's definitions.",
    ]);
    const other = { pr: 8 };
    await run([fromFork(8, { state: 'merged', mergedAt: MERGED })], other);
    expect((await run([fromFork(8, { state: 'closed' })], other)).at(-1)).toBe(
      'info: #8 closed without merging, and no term waits for it.',
    );
    expect(repos.ref(base, 'refs/lo/terms')).toBe(held);
  });

  test('added after the workflow ran are added when it runs again', async () => {
    const { base, overview, run, store, setStore } = setUp();
    setStore(storeJson(STORED_TOKEN));
    overview(TOKEN);
    await run();
    git(repos.maker, 'fetch', '-q', base, 'refs/lo/terms');
    const folded = repos.ref(base, 'refs/lo/terms')!;
    setStore(storeJson(STORED_TOKEN, { lease: LEASE }), [folded]);
    expect(await run()).toContain('info: Added "lease", which waited for #7.');
    expect(Object.keys(definitions(store()))).toEqual(['lease', 'token']);
    // What was suggested, and dismissed since, isn't suggested again.
    expect(suggestions(store())).toEqual({});
  });

  test('are added before the overview is read, so none of what’s wrong with it keeps them', async () => {
    const { fork, run, store, setStore } = setUp();
    setStore(storeJson(STORED_TOKEN, { lease: LEASE }));
    repos.push(
      fork,
      repos.commit({ 'artifact.md': withGlossary(TOKEN), 'extra.txt': 'x' }),
      `refs/lo/pr/${PR}`,
    );
    expect((await run()).at(-1)).toMatch(/^warning: #7's overview, .* isn't one Lo shows/);
    expect(store().terms.has('lease')).toBe(true);

    const gone = setUp();
    gone.setStore(storeJson(STORED_TOKEN, { lease: LEASE }));
    const github = fakeGitHub([merged()]);
    github.commitLogin = () => Promise.reject(new Error('GitHub can’t be reached.'));
    gone.overview(TOKEN);
    await expect(gone.run([merged()], { github })).rejects.toThrow('can’t be reached');
    expect(gone.store().terms.has('lease')).toBe(true);
  });

  test('take the place of what its overview suggested, when they’re added after it did', async () => {
    const { base, overview, run, store, setStore } = setUp();
    setStore(storeJson(STORED_TOKEN));
    overview(TOKEN);
    await run();
    expect(suggestions(store())).toEqual({ token: ['What a request spends to go through.'] });
    git(repos.maker, 'fetch', '-q', base, 'refs/lo/terms');
    const held = JSON.parse(git(base, 'cat-file', 'blob', 'refs/lo/terms:terms.json'));
    const waiting = { '#7': { token: waits('token', 'One request’s worth.') } };
    setStore(JSON.stringify({ ...held, waiting }), [repos.ref(base, 'refs/lo/terms')!]);
    expect(await run()).toContain(
      'info: The definitions have "token" by now, with another definition, so the one that waited for #7 is a suggestion, in place of its overview\'s.',
    );
    expect(store().terms.get('token')!.suggestions).toMatchObject([
      { definition: 'One request’s worth.', written: 'human', by: { login: 'mona' }, from: PR },
    ]);
    expect(store().waiting.size).toBe(0);
  });

  test('are each suggested when two name one term', async () => {
    const { run, store, setStore } = setUp();
    const aliases = ['tokens'];
    setStore(
      storeJson(
        { token: entry('token', 'What a request spends.', { aliases }) },
        {
          token: waits('token', 'One request’s worth.'),
          tokens: waits('tokens', 'What requests spend.', { at: '2026-11-26T10:00:01Z' }),
        },
      ),
    );
    await run();
    expect(suggestions(store())).toEqual({
      token: ['What requests spend.', 'One request’s worth.'],
    });
    expect(store().waiting.size).toBe(0);
  });

  test('wait on where its term can’t take them, which it says, until the workflow runs again', async () => {
    const { base, run, store, setStore } = setUp();
    const given = {
      definition: 'One of many.',
      written: 'human',
      by: { login: 'mona' },
      at: '2026-11-26T10:00:00Z',
    };
    const most = Array.from({ length: STORE_LIMITS.suggestions }, (_, n) => ({
      ...given,
      from: `#${n + 100}`,
    }));
    const token = entry('token', 'What a request spends.', { suggestions: most });
    const full = setStore(storeJson({ token }, { token: waits('token', 'One request’s worth.') }));
    expect((await run())[0]).toMatch(/^warning: .*"token".* so it waits on\. /);
    expect(repos.ref(base, 'refs/lo/terms')).toBe(full);
    const settled = entry('token', 'What a request spends.', { suggestions: most.slice(1) });
    setStore(storeJson({ token: settled }, { token: waits('token', 'One request’s worth.') }), [
      full,
    ]);
    await run();
    expect(suggestions(store())['token']![0]).toBe('One request’s worth.');
    expect(store().waiting.size).toBe(0);
  });

  test('leave a person’s definition as the suggestion, over the overview’s of the same term', async () => {
    const { overview, run, store, setStore } = setUp();
    setStore(storeJson(STORED_TOKEN, { token: waits('token', 'One request’s worth.') }));
    overview(TOKEN);
    expect(await run()).toContain(
      'info: "token" has a definition from #7 already, suggested or its own.',
    );
    expect(suggestions(store())).toEqual({ token: ['One request’s worth.'] });
  });
});

describe('a merged pull request’s overview', () => {
  test('suggests its Changed terms, by the account its commit maps to, and changes none', async () => {
    const { base, logins, overview, run, store, setStore } = setUp();
    const before = setStore(storeJson(STORED_TOKEN));
    const id = overview(TOKEN, TENANT);
    logins[`us/repo ${id}`] = 'writer';

    expect(await run()).toContain(`info: Suggested #7's definition of "token".`);
    expect(store().terms.get('token')).toMatchObject({
      definition: 'What a request spends.',
      from: 2,
      changes: [],
    });
    expect(store().terms.get('token')!.suggestions).toEqual<Suggestion[]>([
      {
        definition: 'What a request spends to go through.',
        written: 'agent',
        by: { login: 'writer' },
        from: PR,
        at: MERGED,
      },
    ]);
    expect(git(base, 'rev-parse', 'refs/lo/terms^')).toBe(before);
    expect(git(base, 'log', '-1', '--format=%s', 'refs/lo/terms')).toBe(
      'Definitions from pull request #7',
    );
  });

  test('suggests a change to a term it names by one of its aliases, once', async () => {
    const { overview, run, store, setStore } = setUp();
    setStore(
      storeJson({ token: entry('token', 'What a request spends.', { aliases: ['tokens'] }) }),
    );
    overview('- **tokens** (changed): What requests spend.', TOKEN);
    await run();
    expect(suggestions(store())).toEqual({ token: ['What requests spend.'] });
  });

  test('writes its commit’s git name, not verified, when GitHub maps it to no account', async () => {
    const { fork, run, store, setStore } = setUp();
    setStore(storeJson(STORED_TOKEN));
    repos.push(
      fork,
      repos.commit({ 'artifact.md': withGlossary(TOKEN) }, [], {
        name: ' A.\u202e Writer\n ',
        email: 'writer@example.invalid',
      }),
      `refs/lo/pr/${PR}`,
    );
    await run();
    expect(byOf(store())).toEqual({ name: 'A. Writer' });
  });

  test('asks the fork for the account when the base repository doesn’t have the commit', async () => {
    const { logins, overview, run, store, setStore } = setUp();
    setStore(storeJson(STORED_TOKEN));
    logins[`them/repo ${overview(TOKEN)}`] = 'forker';
    await run([merged({ author: 'Forker' })]);
    expect(byOf(store())).toEqual({ login: 'forker' });
  });

  test('leaves a store’s locks out of what’s written, and they keep nothing from being suggested', async () => {
    const { base, overview, run, store, setStore } = setUp();
    const locked = { by: { login: 'mona' }, at: '2026-11-21T00:00:00Z' };
    const old = {
      definition: 'A request’s.',
      by: { login: 'octocat' },
      from: '#3',
      at: '2026-11-21T09:00:00Z',
    };
    setStore(
      storeJson({
        token: entry('token', 'What a request spends.', { locked, suggestions: [old] }),
        tenant: entry('tenant', 'An account.', { locked }),
      }),
    );
    overview(TOKEN);
    await run();
    expect([...store().terms.keys()]).toEqual(['tenant', 'token']);
    expect(git(base, 'cat-file', 'blob', 'refs/lo/terms:terms.json')).not.toContain('locked');
    expect(suggestions(store())).toEqual({
      token: ['What a request spends to go through.', 'A request’s.'],
    });
  });
});

/** Who the suggestion of Token in `store` is by. */
function byOf(store: Store): Suggestion['by'] {
  return store.terms.get('token')!.suggestions[0]!.by;
}

describe('a fork, which may change its overview after the merge', () => {
  test('can only suggest: it adds no term, changes none and adds nothing that waits', async () => {
    const { overview, run, store, setStore } = setUp();
    const LEASE = { lease: waits('lease', 'How long a bucket is held.') };
    setStore(
      JSON.stringify({
        format: 1,
        terms: STORED_TOKEN,
        waiting: { '#8': LEASE },
      }),
    );
    overview('- **kept out** (new): At the merge.');
    // What's read is the fork's as it is when the workflow runs.
    overview(
      TOKEN,
      BUCKET,
      TENANT,
      '- **lease** (new): Swapped.',
      '- **quota** (changed): Swapped.',
    );
    const lines = await run();
    expect(lines).toContain(
      `info: The definitions don't have "quota", so #7's definition of it isn't suggested.`,
    );
    expect(definitions(store())).toEqual({ token: 'What a request spends.' });
    expect(suggestions(store())).toEqual({ token: ['What a request spends to go through.'] });
    expect([...store().waiting]).toEqual([
      [8, new Map([['lease', expect.objectContaining({ definition: LEASE.lease.definition })]])],
    ]);
  });

  test('makes no store where the repository has none', async () => {
    const { base, overview, run } = setUp();
    overview(TOKEN, BUCKET);
    expect(await run()).toEqual([
      'info: us/repo has no definitions, at refs/lo/terms, so #7 changes nothing there.',
    ]);
    expect(repos.ref(base, 'refs/lo/terms')).toBeUndefined();
  });

  const AUTHOR = { name: 'A. Forker', email: '1+someone@users.noreply.github.com' };

  test('suggests as its commit’s git name, not verified, when the account didn’t open the pull request', async () => {
    const { fork, logins, run, store, setStore } = setUp();
    setStore(storeJson(STORED_TOKEN));
    const overview = repos.commit({ 'artifact.md': withGlossary(TOKEN) }, [], AUTHOR);
    repos.push(fork, overview, `refs/lo/pr/${PR}`);
    logins[`us/repo ${overview}`] = 'someone';
    expect(await run()).toContain(
      `info: #7's overview's commit, from its fork, maps to someone, who didn't open #7, so its suggestions are by the commit's git name, "A. Forker", which isn't verified.`,
    );
    expect(byOf(store())).toEqual({ name: 'A. Forker' });
  });

  test('the same for the copy of a deleted fork’s overview', async () => {
    const { base, logins, run, store, setStore } = setUp();
    setStore(storeJson(STORED_TOKEN));
    const overview = repos.commit({ 'artifact.md': withGlossary(TOKEN) }, [], AUTHOR);
    repos.push(base, overview, `refs/lo/kept/pr/${PR}`);
    logins[`us/repo ${overview}`] = 'someone';
    await run([merged({ head: undefined })]);
    expect(byOf(store())).toEqual({ name: 'A. Forker' });

    const opened = setUp();
    opened.setStore(storeJson(STORED_TOKEN));
    repos.push(opened.base, overview, `refs/lo/kept/pr/${PR}`);
    opened.logins[`us/repo ${overview}`] = 'someone';
    await opened.run([merged({ head: undefined, author: 'someone' })]);
    expect(byOf(opened.store())).toEqual({ login: 'someone' });
  });

  test('but the account, for an overview in the base repository, which only its writers push', async () => {
    const { base, logins, run, store, setStore } = setUp();
    setStore(storeJson(STORED_TOKEN));
    const overview = repos.commit({ 'artifact.md': withGlossary(TOKEN) }, [], AUTHOR);
    repos.push(base, overview, `refs/lo/pr/${PR}`);
    logins[`us/repo ${overview}`] = 'someone';
    await run();
    expect(byOf(store())).toEqual({ login: 'someone' });
  });
});

describe('what folding leaves as it was', () => {
  test('a definition the store has already, but for runs of spaces: no commit', async () => {
    const { base, overview, run, setStore } = setUp();
    const before = setStore(
      storeJson({ token: entry('token', 'What  a request spends to go through.') }),
    );
    overview(TOKEN);
    expect(await run()).toContain(`info: "token" has #7's definition already.`);
    expect(repos.ref(base, 'refs/lo/terms')).toBe(before);
  });

  test('a pull request folded once, whose suggestion was accepted or dismissed since', async () => {
    const { base, overview, run, setStore } = setUp();
    const first = setStore(storeJson(STORED_TOKEN));
    overview(TOKEN);
    await run();
    const folded = repos.ref(base, 'refs/lo/terms')!;
    expect(git(base, 'rev-parse', `${folded}^`)).toBe(first);
    // Dismissed, in Lo, then other changes after.
    git(repos.maker, 'fetch', '-q', base, 'refs/lo/terms');
    let tip = setStore(storeJson(STORED_TOKEN), [folded]);
    for (let n = 0; n < 3; n++) {
      tip = setStore(storeJson({ token: entry('token', `What a request spends, ${n}.`) }), [tip]);
    }
    expect((await run()).at(-1)).toBe(
      `info: refs/lo/terms has #7's suggestions already, from ${folded}, so they aren't made again.`,
    );
    expect(repos.ref(base, 'refs/lo/terms')).toBe(tip);
  });

  test('a term that had the pull request’s definition, when it’s folded again', async () => {
    const { base, overview, run, setStore } = setUp();
    const before = setStore(
      storeJson({
        token: entry('token', 'Tokens, refilled.', {
          from: '#9',
          changes: [
            {
              definition: 'What a request spends to go through.',
              written: 'agent',
              by: { login: 'octocat' },
              from: '#7',
              at: '2026-11-20T10:00:00Z',
            },
          ],
        }),
      }),
    );
    overview(TOKEN);
    await run();
    expect(repos.ref(base, 'refs/lo/terms')).toBe(before);
  });

  test('unmarked terms, those an earlier version marked (new), and an overview that marks none', async () => {
    const { base, overview, run, setStore } = setUp();
    const before = setStore(storeJson(STORED_TOKEN));
    overview(TENANT, BUCKET, '- **token** (new): Another definition.');
    expect((await run()).at(-1)).toBe(
      "info: #7's overview marks no term (changed), so it suggests no definitions.",
    );
    expect(repos.ref(base, 'refs/lo/terms')).toBe(before);
  });

  test('a definition the store can’t hold, which it says', async () => {
    const { base, overview, run, setStore } = setUp();
    const before = setStore(storeJson(STORED_TOKEN));
    overview('- **token** (changed): What a *request* spends.');
    expect(await run()).toContain(
      'warning: "token" is marked (changed), and its definition holds emphasis, so it isn\'t suggested.',
    );
    expect(repos.ref(base, 'refs/lo/terms')).toBe(before);
  });

  test('a definition that hides some of its text from whoever would accept it, which it says', async () => {
    const { overview, run, store, setStore } = setUp();
    setStore(storeJson(STORED_TOKEN));
    overview(`- **token** (changed): What a request spends.${'\u{E0100}'.repeat(32)}`);
    expect(await run()).toContain(
      'warning: "token" is marked (changed), and its definition holds a control or invisible character, so it isn\'t suggested.',
    );
    expect(suggestions(store())).toEqual({});
  });

  test('a store Lo can’t read: nothing changes in it', async () => {
    for (const text of ['{ "format": 1, "terms": ', '{ "format": 2, "terms": {} }']) {
      const { base, overview, run, setStore } = setUp();
      const before = setStore(text);
      overview(TOKEN);
      for (const pull of [merged(), closed()]) {
        await expect(run([pull])).rejects.toThrow(/can't be read, so nothing changes in them/);
      }
      expect(repos.ref(base, 'refs/lo/terms')).toBe(before);
    }
  });
});

/** What folding `pull` suggests, with an overview at each of `kinds` of its own. */
async function suggestedFrom(
  kinds: readonly ('copy' | 'fork' | 'base')[],
  pull: PullRequest,
): Promise<Record<string, string[]>> {
  const { base, fork, run, store, setStore } = setUp();
  setStore(storeJson(STORED_TOKEN));
  for (const kind of kinds) {
    const text = withGlossary(`- **token** (changed): The ${kind}’s.`);
    const ref = kind === 'copy' ? `refs/lo/kept/pr/${PR}` : `refs/lo/pr/${PR}`;
    repos.push(kind === 'fork' ? fork : base, repos.commit({ 'artifact.md': text }), ref);
  }
  await run([pull]);
  return suggestions(store());
}

describe('where the overview is read from', () => {
  test('the base repository’s first, then the fork’s, then the copy', async () => {
    const all = await suggestedFrom(['copy', 'fork', 'base'], merged());
    expect(all).toEqual({ token: ['The base’s.'] });
    const forked = await suggestedFrom(['copy', 'fork'], merged());
    expect(forked).toEqual({ token: ['The fork’s.'] });
    const gone = await suggestedFrom(['copy', 'fork'], merged({ head: undefined }));
    expect(gone).toEqual({ token: ['The copy’s.'] });
  });
});

describe('a store that moves as it’s pushed', () => {
  test('is read again, and each change made again', async () => {
    const { overview, run, store, setStore } = setUp();
    const lease = { lease: waits('lease', 'How long a bucket is held.') };
    const first = setStore(storeJson(STORED_TOKEN, lease));
    overview(TOKEN);
    let pushes = 0;
    const lines = await run([merged()], {
      // Someone else's change lands first, once.
      beforePush: async () => {
        if (pushes++ > 0) return;
        setStore(storeJson({ ...STORED_TOKEN, tenant: entry('tenant', 'An account.') }, lease), [
          first,
        ]);
      },
    });
    expect(lines.some((line) => /refs\/lo\/terms moved as #7's change was made/.test(line))).toBe(
      true,
    );
    expect(definitions(store())).toEqual({
      lease: 'How long a bucket is held.',
      tenant: 'An account.',
      token: 'What a request spends.',
    });
    expect(suggestions(store())).toEqual({ token: ['What a request spends to go through.'] });
  });

  test('gives up after moving each time', async () => {
    const { base, overview, run, setStore } = setUp();
    let parent = setStore(storeJson(STORED_TOKEN));
    overview(TOKEN);
    let pushes = 0;
    await expect(
      run([merged()], {
        beforePush: async () => {
          pushes++;
          const more = { [`t${pushes}`]: entry(`t${pushes}`, 'A term.') };
          parent = setStore(storeJson({ ...STORED_TOKEN, ...more }), [parent]);
        },
      }),
    ).rejects.toThrow(`moved each of the ${ATTEMPTS} times`);
    expect(pushes).toBe(ATTEMPTS);
    expect(repos.ref(base, 'refs/lo/terms')).toBe(parent);
  });
});

test('a git name as the store holds one', () => {
  expect(gitName('  Mona\u0000 Lisa\u200b ')).toBe('Mona Lisa');
  expect(gitName('\u202e')).toBe('unknown');
  expect(Buffer.byteLength(gitName('é'.repeat(300)))).toBeLessThanOrEqual(256);
});
