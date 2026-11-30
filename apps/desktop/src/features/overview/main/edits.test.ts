// Editing a term of a repository's definitions in main: one commit of `terms.json` on the one the
// ref holds and the ref moved to it, only by an account with push access; read again and made
// again where the ref moved meanwhile, three times at most, and never over a term changed since;
// one edit of a repository at a time; and an answer lost settled by reading the ref.

import { parseStore } from '@lo/artifact';
import { RepoRef, Sends, type GithubClient } from '@lo/github';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_CHANGED } from '../../accounts/service.ts';
import type { Acting } from '../../tab/contract.ts';
import { TabSends } from '../../tab/main/sends.ts';
import { makeChange, makeEdit, makeRemoval } from '../background/index.ts';
import type { StoreState, TermChange, TermEdit } from '../contract.ts';
import { EDIT_AGAIN, Edits, githubTime } from './edits.ts';
import { KeptStores, Stores, TabStore } from './terms.ts';
import { database, FakeGithub, idOf, overview, WENT_WRONG } from './test/support.ts';

const ROZED: Acting = { kind: 'account', login: 'rozed-bot' };
const E2E = new RepoRef('rozed-dev', 'e2e');
const TERMS = 'refs/lo/terms';
const NOW = Date.parse('2026-11-28T12:00:00Z');

/** A term of `terms.json`, as an agent wrote it. */
function termOf(name: string, definition: string, aliases: string[] = []) {
  return {
    term: name,
    definition,
    ...(aliases.length > 0 ? { aliases } : {}),
    written: 'agent',
    by: { login: 'elle-kzn' },
    from: '#80',
    at: '2026-11-11T09:30:00Z',
  };
}

/** `terms.json` holding `terms`, by key. */
function storeOf(terms: Record<string, ReturnType<typeof termOf>>): string {
  return `${JSON.stringify({ format: 1, terms }, null, 2)}\n`;
}

const FIRST = storeOf({
  bucket: termOf('bucket', 'The tokens a tenant has.'),
  tenant: termOf('tenant', 'Who pays.'),
});

/** An edit of `bucket` from its first definition. */
function bucketEdit(definition: string, more: Partial<TermEdit> = {}): TermEdit {
  return {
    key: 'bucket',
    term: 'bucket',
    base: { definition: 'The tokens a tenant has.', aliases: [] },
    definition,
    aliases: [],
    waits: null,
    ...more,
  };
}

/** The definitions in `github`, read and written through `Edits`, with a tab following them. */
function editsWith(github: FakeGithub, options: { pausedUntil?: number; guard?: Sends } = {}) {
  const lines: string[] = [];
  const turns: string[] = [];
  const turn = async <T>(request: () => Promise<T>): Promise<T> => {
    const before = github.asked.length;
    try {
      return await request();
    } finally {
      turns.push(github.paths().slice(before).join(' '));
    }
  };
  const stores = new Stores({
    github: (_acting, request) => turn(() => request(github.client)),
    kept: new KeptStores(database()),
    log: (line) => lines.push(line),
  });
  const { pausedUntil, guard } = options;
  const edits = new Edits({
    async write<T>(
      login: string,
      repository: RepoRef,
      request: (client: GithubClient, spacing: number) => Promise<T>,
      paused: (until: number) => T,
    ): Promise<T> {
      if (pausedUntil !== undefined) return paused(pausedUntil);
      const over = guard?.began(login, [repository]);
      try {
        return await turn(() => {
          guard?.check(login, [repository]);
          return request(github.client, 0);
        });
      } finally {
        over?.();
      }
    },
    read: <T>(_login: string, request: (client: GithubClient) => Promise<T>): Promise<T> =>
      turn(() => request(github.client)),
    make: async (input) => makeEdit(input),
    change: async (input) => makeChange(input),
    remove: async (input) => makeRemoval(input),
    stores,
    log: (line) => lines.push(line),
    now: () => NOW,
    sleep: () => Promise.resolve(),
  });
  const sent: StoreState[] = [];
  const tab = new TabStore({ id: 't1', stores, publish: (state) => sent.push(state) });
  tab.update(ROZED, E2E);
  return { edits, stores, tab, turns, lines, last: () => sent.at(-1) };
}

/** The definitions the ref holds now in `github`, read as the store. */
function heldIn(github: FakeGithub) {
  const commit = github.held('rozed-dev/e2e', TERMS) ?? '';
  const tree = github.trees.get(github.commits.get(commit)?.tree ?? '');
  const id = tree?.items.find(({ path }) => path === 'terms.json')?.sha ?? '';
  const read = parseStore(github.blobs.get(id) ?? new Uint8Array());
  if (!read.ok) throw new Error(read.problem.message);
  return { commit, store: read.store };
}

/** A GitHub whose definitions are {@link FIRST}, at commit `one`. */
function githubWithFirst(): { github: FakeGithub; first: string } {
  const github = new FakeGithub();
  const made = overview('one', { 'terms.json': FIRST });
  github.push('rozed-dev/e2e', TERMS, made);
  return { github, first: made.commit };
}

/** The `sha` of an answer of GitHub's. */
function shaOf(json: unknown): string {
  const sha = typeof json === 'object' && json !== null && 'sha' in json ? json.sha : undefined;
  if (typeof sha !== 'string') throw new Error('GitHub named nothing.');
  return sha;
}

/**
 * Another writer's definitions, `terms`, written on what the ref holds through GitHub's API, and
 * the ref moved to them: their commit.
 */
async function theirs(
  github: FakeGithub,
  terms: Record<string, ReturnType<typeof termOf>>,
): Promise<string> {
  const parent = github.held('rozed-dev/e2e', TERMS);
  const content = storeOf(terms);
  const tree = await github.client.write(
    'POST',
    '/repos/rozed-dev/e2e/git/trees',
    JSON.stringify({ tree: [{ path: 'terms.json', mode: '100644', type: 'blob', content }] }),
    shaOf,
  );
  const commit = await github.client.write(
    'POST',
    '/repos/rozed-dev/e2e/git/commits',
    JSON.stringify({ message: 'Theirs', tree, parents: parent === undefined ? [] : [parent] }),
    shaOf,
  );
  github.point('rozed-dev/e2e', TERMS, commit, 'commit');
  return commit;
}

describe('an edit of a term', () => {
  it('is one commit of terms.json on the ref’s, by a person, from Lo, with the ref moved to it', async () => {
    const { github, first } = githubWithFirst();
    const { edits, tab, turns, last } = editsWith(github);
    tab.read('foreground', true);
    await tab.retry();
    turns.length = 0;

    expect(
      await edits.edit(
        'rozed-bot',
        E2E,
        bucketEdit('What a tenant spends from.', { aliases: ['buckets'] }),
      ),
    ).toEqual({ kind: 'saved' });
    // The file kept from the read: not read again.
    expect(turns).toEqual([
      [
        'graphql TermsAccess',
        'rozed-dev/e2e/git/matching-refs/lo/terms',
        `rozed-dev/e2e/git/trees/${first}`,
        'rozed-dev/e2e/git/trees',
        'rozed-dev/e2e/git/commits',
        'graphql MoveTerms',
      ].join(' '),
    ]);
    expect(github.written).toEqual([
      { sha: expect.any(String), message: 'Edit "bucket"', parents: [first] },
    ]);
    const { commit, store } = heldIn(github);
    expect(commit).toBe(github.written[0]?.sha);
    expect(store.terms.get('bucket')).toMatchObject({
      definition: 'What a tenant spends from.',
      aliases: ['buckets'],
      written: 'human',
      by: { login: 'rozed-bot' },
      from: 'lo',
      at: '2026-11-28T12:00:00Z',
      changes: [{ definition: 'The tokens a tenant has.', written: 'agent', from: 80 }],
    });
    expect(store.terms.get('tenant')?.definition).toBe('Who pays.');
    // Taken as read: the tab has it at once.
    expect(last()).toMatchObject({ found: { kind: 'file', commit }, push: true });
    tab.close();
  });

  it('is made again on the definitions as they are when another edit moved them meanwhile', async () => {
    const { github } = githubWithFirst();
    const { edits, turns } = editsWith(github);
    // Theirs goes in as Lo's first move is asked, before it's answered.
    let once = true;
    github.before.set('graphql MoveTerms', async () => {
      if (!once) return;
      once = false;
      await theirs(github, {
        bucket: termOf('bucket', 'The tokens a tenant has.'),
        tenant: termOf('tenant', 'Who pays, monthly.'),
      });
    });

    expect(await edits.edit('rozed-bot', E2E, bucketEdit('What a tenant spends from.'))).toEqual({
      kind: 'saved',
    });
    const { store } = heldIn(github);
    // Both: theirs of another term, and this edit, made again on it.
    expect(store.terms.get('tenant')?.definition).toBe('Who pays, monthly.');
    expect(store.terms.get('bucket')?.definition).toBe('What a tenant spends from.');
    expect(turns.filter((each) => each.includes('graphql MoveTerms'))).toHaveLength(2);
    expect(github.written.map(({ message }) => message)).toEqual([
      'Edit "bucket"',
      'Theirs',
      'Edit "bucket"',
    ]);
  });

  it('never writes over a term changed since it started: it comes back as it is now', async () => {
    const { github } = githubWithFirst();
    const { edits, last, tab } = editsWith(github);
    const changed = await theirs(github, {
      bucket: termOf('bucket', 'Theirs.', ['pail']),
      tenant: termOf('tenant', 'Who pays.'),
    });
    expect(await edits.edit('rozed-bot', E2E, bucketEdit('Mine.'))).toEqual({
      kind: 'changed',
      term: {
        term: 'bucket',
        definition: 'Theirs.',
        aliases: ['pail'],
        written: 'agent',
        by: { login: 'elle-kzn' },
        from: 80,
        at: '2026-11-11T09:30:00Z',
      },
    });
    expect(github.held('rozed-dev/e2e', TERMS)).toBe(changed);
    // The newer definitions, as read for the edit, are the tab's at once.
    expect(last()).toMatchObject({ found: { kind: 'file', commit: changed } });

    // "Save mine": from theirs, it's written, and theirs goes to its changes.
    expect(
      await edits.edit(
        'rozed-bot',
        E2E,
        bucketEdit('Mine.', { base: { definition: 'Theirs.', aliases: ['pail'] } }),
      ),
    ).toEqual({ kind: 'saved' });
    const { store } = heldIn(github);
    expect(store.terms.get('bucket')).toMatchObject({
      definition: 'Mine.',
      aliases: [],
      // Theirs was written whole, with no changes of its own.
      changes: [{ definition: 'Theirs.', written: 'agent', by: { login: 'elle-kzn' } }],
    });
    tab.close();
  });

  it('adds back a term deleted since, once asked to', async () => {
    const { github } = githubWithFirst();
    const { edits } = editsWith(github);
    await theirs(github, { tenant: termOf('tenant', 'Who pays.') });
    expect(await edits.edit('rozed-bot', E2E, bucketEdit('Mine.'))).toEqual({
      kind: 'changed',
      term: null,
    });
    expect(await edits.edit('rozed-bot', E2E, bucketEdit('Mine.', { base: null }))).toEqual({
      kind: 'saved',
    });
    expect(github.written.at(-1)?.message).toBe('Add "bucket"');
    expect(heldIn(github).store.terms.get('bucket')).toMatchObject({
      definition: 'Mine.',
      written: 'human',
    });
  });

  it('settles as saved, writing nothing, where the definitions hold it already', async () => {
    const { github } = githubWithFirst();
    const { edits } = editsWith(github);
    await theirs(github, {
      bucket: termOf('bucket', 'Mine.'),
      tenant: termOf('tenant', 'Who pays.'),
    });
    const written = github.written.length;
    expect(await edits.edit('rozed-bot', E2E, bucketEdit('Mine.'))).toEqual({ kind: 'saved' });
    expect(github.written).toHaveLength(written);
  });

  it('writes one edit of a repository at a time: the second waits, and finds the first', async () => {
    const { github } = githubWithFirst();
    const { edits, turns } = editsWith(github);
    const [one, two] = await Promise.all([
      edits.edit('rozed-bot', E2E, bucketEdit('Mine.')),
      edits.edit('elle-kzn', E2E, bucketEdit('Hers.')),
    ]);
    expect(one).toEqual({ kind: 'saved' });
    expect(two).toMatchObject({ kind: 'changed', term: { definition: 'Mine.' } });
    // Each in a turn of its own, the second after the first.
    expect(turns).toHaveLength(2);
    expect(turns[0]).toMatch(/graphql MoveTerms$/);
    expect(turns[1]).not.toMatch(/MoveTerms/);
  });

  it('gives up once the ref has moved each time, made again three times', async () => {
    const { github } = githubWithFirst();
    const { edits, turns } = editsWith(github);
    github.answer.set('graphql MoveTerms', () =>
      Response.json({
        data: { updateRefs: null },
        errors: [{ type: 'UNPROCESSABLE', path: [], message: 'rejecting non-fast forward update' }],
      }),
    );
    expect(await edits.edit('rozed-bot', E2E, bucketEdit('Mine.'))).toEqual({
      kind: 'refused',
      why: 'changing',
      details: null,
    });
    expect(turns.filter((each) => each.includes('graphql MoveTerms'))).toHaveLength(1 + EDIT_AGAIN);
  });

  it('writes nothing without push access, and says so', async () => {
    const { github, first } = githubWithFirst();
    github.permissions.set('rozed-dev/e2e', 'READ');
    const { edits, last, tab, turns } = editsWith(github);
    expect(await edits.edit('rozed-bot', E2E, bucketEdit('Mine.'))).toEqual({
      kind: 'refused',
      why: 'push',
      details: null,
    });
    expect(turns).toEqual(['graphql TermsAccess']);
    expect(github.written).toEqual([]);
    expect(github.held('rozed-dev/e2e', TERMS)).toBe(first);
    expect(last()).toMatchObject({ push: false });
    tab.close();
  });

  it('fails with the push-access reason when access went after it was asked', async () => {
    const { github, first } = githubWithFirst();
    const { edits, last, tab } = editsWith(github);
    github.before.set('rozed-dev/e2e/git/trees', () => {
      github.permissions.set('rozed-dev/e2e', 'READ');
    });
    expect(await edits.edit('rozed-bot', E2E, bucketEdit('Mine.'))).toMatchObject({
      kind: 'refused',
      why: 'push',
    });
    expect(github.held('rozed-dev/e2e', TERMS)).toBe(first);
    expect(last()).toMatchObject({ push: false });
    tab.close();
  });

  it('fails, with push access as it was, where a read of the definitions is refused', async () => {
    const { github, first } = githubWithFirst();
    const { edits, last, tab } = editsWith(github);
    github.answer.set('rozed-dev/e2e/git/matching-refs/lo/terms', () =>
      Response.json({ message: 'Resource not accessible by integration' }, { status: 403 }),
    );
    expect(await edits.edit('rozed-bot', E2E, bucketEdit('Mine.'))).toMatchObject({
      kind: 'failed',
    });
    expect(github.written).toEqual([]);
    expect(github.held('rozed-dev/e2e', TERMS)).toBe(first);
    expect(last()).toMatchObject({ push: true });
    tab.close();
  });

  it('says a rule of the repository’s blocks it, in GitHub’s words behind Details', async () => {
    const { github } = githubWithFirst();
    const { edits } = editsWith(github);
    github.answer.set('rozed-dev/e2e/git/commits', () =>
      Response.json({ message: 'Repository rule violations found' }, { status: 422 }),
    );
    expect(await edits.edit('rozed-bot', E2E, bucketEdit('Mine.'))).toEqual({
      kind: 'refused',
      why: 'rule',
      details: expect.stringMatching(/rule violations/),
    });
  });

  it('settles a move whose answer was lost by reading the ref: saved where it moved', async () => {
    const { github } = githubWithFirst();
    const { edits } = editsWith(github);
    github.answer.set('graphql MoveTerms', () => {
      github.point('rozed-dev/e2e', TERMS, github.written.at(-1)?.sha ?? '', 'commit');
      throw new TypeError('fetch failed');
    });
    expect(await edits.edit('rozed-bot', E2E, bucketEdit('Mine.'))).toEqual({ kind: 'saved' });
    // Never sent again.
    expect(github.paths().filter((path) => path === 'graphql MoveTerms')).toHaveLength(1);
    expect(heldIn(github).store.terms.get('bucket')?.definition).toBe('Mine.');
  });

  it('fails, unsent again, where the ref says a move whose answer was lost wasn’t made', async () => {
    const { github, first } = githubWithFirst();
    const { edits } = editsWith(github);
    github.answer.set('graphql MoveTerms', () => {
      throw new TypeError('fetch failed');
    });
    expect(await edits.edit('rozed-bot', E2E, bucketEdit('Mine.'))).toMatchObject({
      kind: 'failed',
      cause: { kind: 'timeout' },
    });
    expect(github.paths().filter((path) => path === 'graphql MoveTerms')).toHaveLength(1);
    expect(github.held('rozed-dev/e2e', TERMS)).toBe(first);
  });

  it('is unconfirmed where the ref can’t be read after a lost answer, which Check again settles', async () => {
    const { github } = githubWithFirst();
    const { edits } = editsWith(github);
    const refs = 'rozed-dev/e2e/git/matching-refs/lo/terms';
    github.answer.set('graphql MoveTerms', () => {
      github.point('rozed-dev/e2e', TERMS, github.written.at(-1)?.sha ?? '', 'commit');
      github.answer.set(refs, () => {
        throw new TypeError('fetch failed');
      });
      throw new TypeError('fetch failed');
    });
    const outcome = await edits.edit('rozed-bot', E2E, bucketEdit('Mine.'));
    const commit = github.written.at(-1)?.sha ?? '';
    expect(outcome).toEqual({ kind: 'unconfirmed', commit, details: expect.any(String) });

    // Still unread: unconfirmed again.
    expect(await edits.check('rozed-bot', E2E, commit)).toMatchObject({ kind: 'unconfirmed' });
    github.answer.delete(refs);
    expect(await edits.check('rozed-bot', E2E, commit)).toEqual({ kind: 'saved' });
    // And past it, someone else's after it: saved too.
    await theirs(github, { bucket: termOf('bucket', 'Later.') });
    expect(await edits.check('rozed-bot', E2E, commit)).toEqual({ kind: 'saved' });
  });

  it('Check again says it wasn’t saved where the ref doesn’t hold it', async () => {
    const { github, first } = githubWithFirst();
    const { edits } = editsWith(github);
    // A commit the ref held, and then didn't.
    const gone = await theirs(github, { bucket: termOf('bucket', 'Theirs.') });
    github.point('rozed-dev/e2e', TERMS, first, 'commit');
    expect(await edits.check('rozed-bot', E2E, gone)).toEqual({
      kind: 'failed',
      cause: { kind: 'timeout' },
      details: null,
    });
  });

  it('is saved where GitHub says only that something went wrong, and the ref holds a commit after it', async () => {
    const { github } = githubWithFirst();
    const { edits } = editsWith(github);
    github.answer.set('graphql MoveTerms', async () => {
      // It moved, and someone else's edit of it came on it, before GitHub answered.
      github.point('rozed-dev/e2e', TERMS, github.written.at(-1)?.sha ?? '', 'commit');
      await theirs(github, { bucket: termOf('bucket', 'Later.') });
      return Response.json({ data: { updateRefs: null }, errors: [{ message: WENT_WRONG }] });
    });
    expect(await edits.edit('rozed-bot', E2E, bucketEdit('Mine.'))).toEqual({ kind: 'saved' });
    expect(github.paths().filter((path) => path === 'graphql MoveTerms')).toHaveLength(1);
  });

  it('fails where GitHub says only that something went wrong, and the ref stayed', async () => {
    const { github, first } = githubWithFirst();
    const { edits } = editsWith(github);
    github.answer.set('graphql MoveTerms', () =>
      Response.json({ data: { updateRefs: null }, errors: [{ message: WENT_WRONG }] }),
    );
    expect(await edits.edit('rozed-bot', E2E, bucketEdit('Mine.'))).toEqual({
      kind: 'failed',
      cause: { kind: 'github' },
      details: expect.stringMatching(/Something went wrong/),
    });
    expect(github.held('rozed-dev/e2e', TERMS)).toBe(first);
  });

  it('fails, unsent, while GitHub has asked Lo to hold off', async () => {
    const { github } = githubWithFirst();
    const { edits } = editsWith(github, { pausedUntil: NOW + 60_000 });
    expect(await edits.edit('rozed-bot', E2E, bucketEdit('Mine.'))).toEqual({
      kind: 'failed',
      cause: { kind: 'rateLimit', resets: NOW + 60_000 },
      details: null,
    });
    expect(github.asked).toEqual([]);
  });

  it('refuses what the definitions can’t hold, writing nothing', async () => {
    const { github } = githubWithFirst();
    const { edits } = editsWith(github);
    expect(
      await edits.edit('rozed-bot', E2E, bucketEdit('Mine.', { aliases: ['Tenant'] })),
    ).toMatchObject({ kind: 'invalid', message: expect.stringMatching(/another term/) });
    expect(github.written).toEqual([]);
  });

  it('makes the definitions where there are none', async () => {
    const github = new FakeGithub();
    const { edits } = editsWith(github);
    expect(await edits.edit('rozed-bot', E2E, bucketEdit('Mine.', { base: null }))).toEqual({
      kind: 'saved',
    });
    expect(github.written[0]?.parents).toEqual([]);
    expect(heldIn(github).store.terms.get('bucket')?.definition).toBe('Mine.');
  });

  it('changes nothing where the ref holds nothing an edit can change', async () => {
    const github = new FakeGithub();
    github.push('rozed-dev/e2e', TERMS, overview('odd', { 'other.json': '{}' }));
    const { edits } = editsWith(github);
    expect(await edits.edit('rozed-bot', E2E, bucketEdit('Mine.'))).toEqual({
      kind: 'unreadable',
      why: { kind: 'notStore', why: 'missing' },
    });
    expect(github.written).toEqual([]);
  });
});

/** A suggestion for a term from #70, as `terms.json` holds it. */
function offer(definition: string, at: string) {
  return { definition, written: 'agent', by: { login: 'elle-kzn' }, from: '#70', at };
}

describe('a change to a term', () => {
  /** Definitions with suggestions for Bucket from #70, of two times, read by whoever changes them. */
  function githubWithOffers() {
    const github = new FakeGithub();
    const terms = {
      bucket: {
        ...termOf('bucket', 'The tokens a tenant has.'),
        suggestions: [offer('The newer.', AT), offer('The older.', EARLIER)],
      },
    };
    const made = overview('one', { 'terms.json': storeOf(terms) });
    github.push('rozed-dev/e2e', TERMS, made);
    return { github, first: made.commit };
  }
  const AT = '2026-11-12T09:30:00Z';
  const EARLIER = '2026-11-11T09:30:00Z';

  it('is written as an edit is: the suggestion named, of two from one pull request, dismissed, then one accepted', async () => {
    const { github, first } = githubWithOffers();
    const { edits } = editsWith(github);
    const change = (asked: TermChange) => edits.change('rozed-bot', E2E, 'bucket', 'bucket', asked);
    expect(await change({ kind: 'dismiss', suggestion: { from: 70, at: EARLIER } })).toEqual({
      kind: 'saved',
    });
    expect(github.written).toEqual([
      { sha: expect.any(String), message: 'Dismiss a suggestion for "bucket"', parents: [first] },
    ]);
    expect(
      heldIn(github)
        .store.terms.get('bucket')
        ?.suggestions.map((each) => each.definition),
    ).toEqual(['The newer.']);
    expect(
      await change({
        kind: 'accept',
        suggestion: { from: 70, at: AT },
        base: 'The tokens a tenant has.',
      }),
    ).toEqual({ kind: 'saved' });
    expect(github.written[1]?.message).toBe('Accept a suggestion for "bucket"');
    expect(heldIn(github).store.terms.get('bucket')).toMatchObject({
      definition: 'The newer.',
      suggestions: [],
    });
  });

  it('comes back changed, writing nothing, where there’s no term to change', async () => {
    const { github } = githubWithFirst();
    const { edits } = editsWith(github);
    const dismiss = { kind: 'dismiss', suggestion: { from: 70, at: AT } } as const;
    expect(await edits.change('rozed-bot', E2E, 'quota', 'quota', dismiss)).toEqual({
      kind: 'changed',
      term: null,
    });
    const none = new FakeGithub();
    expect(
      await editsWith(none).edits.change('rozed-bot', E2E, 'bucket', 'bucket', dismiss),
    ).toEqual({ kind: 'changed', term: null });
    expect([...github.written, ...none.written]).toEqual([]);
  });
});

/** Deleting `key`, from where it started: `definition`, its first, and `aliases`. */
function removal(key = 'bucket', definition = 'The tokens a tenant has.', aliases: string[] = []) {
  return { key, term: key, base: { definition, aliases }, waits: null };
}

describe('deleting a term', () => {
  it('is one commit of terms.json without it, its other names and its history, the ref moved to it', async () => {
    const { github, first } = githubWithFirst();
    const { edits, last, tab } = editsWith(github);
    expect(await edits.edit('rozed-bot', E2E, bucketEdit('Mine.', { aliases: ['pail'] }))).toEqual({
      kind: 'saved',
    });
    const edited = heldIn(github).commit;
    expect(await edits.remove('rozed-bot', E2E, removal('bucket', 'Mine.', ['pail']))).toEqual({
      kind: 'saved',
    });
    expect(github.written.map(({ message, parents }) => ({ message, parents }))).toEqual([
      { message: 'Edit "bucket"', parents: [first] },
      { message: 'Delete "bucket"', parents: [edited] },
    ]);
    const { commit, store } = heldIn(github);
    expect([...store.terms.keys()]).toEqual(['tenant']);
    expect(store.names.has('pail')).toBe(false);
    // Taken as read: the tab has it at once.
    expect(last()).toMatchObject({ found: { kind: 'file', commit } });
    tab.close();
  });

  it('never deletes a term changed since it started, nor one changed as it’s written: it comes back as it is now', async () => {
    const { github } = githubWithFirst();
    const { edits } = editsWith(github);
    const now = {
      kind: 'changed',
      term: {
        term: 'bucket',
        definition: 'Theirs.',
        aliases: [],
        written: 'agent',
        by: { login: 'elle-kzn' },
        from: 80,
        at: '2026-11-11T09:30:00Z',
      },
    };
    // Theirs goes in as the first move is asked, before it's answered: read again, it's changed.
    github.before.set('graphql MoveTerms', async () => {
      github.before.delete('graphql MoveTerms');
      await theirs(github, {
        bucket: termOf('bucket', 'Theirs.'),
        tenant: termOf('tenant', 'Who pays.'),
      });
    });
    expect(await edits.remove('rozed-bot', E2E, removal())).toEqual(now);
    expect(github.written.map(({ message }) => message)).toEqual(['Delete "bucket"', 'Theirs']);
    expect(heldIn(github).store.terms.get('bucket')?.definition).toBe('Theirs.');
    // Asked again, as it opened: the same. From theirs, it's deleted.
    expect(await edits.remove('rozed-bot', E2E, removal())).toEqual(now);
    expect(await edits.remove('rozed-bot', E2E, removal('bucket', 'Theirs.'))).toEqual({
      kind: 'saved',
    });
    expect([...heldIn(github).store.terms.keys()]).toEqual(['tenant']);
  });

  it('settles as saved, writing nothing, where it’s gone already or there are no definitions', async () => {
    const { github } = githubWithFirst();
    const { edits } = editsWith(github);
    expect(await edits.remove('rozed-bot', E2E, removal('quota'))).toEqual({ kind: 'saved' });
    expect(
      await edits.remove('rozed-bot', new RepoRef('rozed-dev', 'none'), removal('quota')),
    ).toEqual({ kind: 'saved' });
    expect(github.written).toEqual([]);
  });

  it('writes nothing without push access, and says so', async () => {
    const { github } = githubWithFirst();
    github.permissions.set('rozed-dev/e2e', 'READ');
    const { edits } = editsWith(github);
    expect(await edits.remove('rozed-bot', E2E, removal())).toEqual({
      kind: 'refused',
      why: 'push',
      details: null,
    });
    expect(github.written).toEqual([]);
  });
});

/** An edit of `lease`, added to wait for #264, or with `more`. */
function leaseEdit(definition: string, more: Partial<TermEdit> = {}): TermEdit {
  return bucketEdit(definition, {
    key: 'lease',
    term: 'Lease',
    base: null,
    waits: { pull: 264, join: 'merge' },
    ...more,
  });
}

/** The terms that wait for #264 in `github`, as an object. */
function waiting(github: FakeGithub) {
  return Object.fromEntries(heldIn(github).store.waiting.get(264) ?? []);
}

describe('a term that waits for a pull request', () => {
  it('is added in one commit on the ref’s, once GitHub says its pull request is open', async () => {
    const { github, first } = githubWithFirst();
    const { edits, last, tab, turns } = editsWith(github);
    expect(await edits.edit('rozed-bot', E2E, leaseEdit('How long a bucket is held.'))).toEqual({
      kind: 'saved',
    });
    expect(turns).toEqual([
      [
        'graphql TermsAccess',
        'graphql TermsPull',
        'rozed-dev/e2e/git/matching-refs/lo/terms',
        `rozed-dev/e2e/git/trees/${first}`,
        `rozed-dev/e2e/git/blobs/${idOf(new TextEncoder().encode(FIRST))}`,
        'rozed-dev/e2e/git/trees',
        'rozed-dev/e2e/git/commits',
        'graphql MoveTerms',
      ].join(' '),
    ]);
    expect(github.written).toEqual([
      { sha: expect.any(String), message: 'Add "Lease", which waits for #264', parents: [first] },
    ]);
    expect(waiting(github)).toEqual({
      lease: {
        key: 'lease',
        term: 'Lease',
        definition: 'How long a bucket is held.',
        aliases: [],
        written: 'human',
        by: { login: 'rozed-bot' },
        at: '2026-11-28T12:00:00Z',
      },
    });
    expect([...heldIn(github).store.terms.keys()]).toEqual(['bucket', 'tenant']);
    expect(last()).toMatchObject({ found: { kind: 'file', commit: heldIn(github).commit } });
    tab.close();
  });

  it('makes the ref as the first definitions, and another’s first made meanwhile is kept', async () => {
    const none = new FakeGithub();
    const { edits } = editsWith(none);
    expect(await edits.edit('rozed-bot', E2E, leaseEdit('Mine.'))).toEqual({ kind: 'saved' });
    expect(none.written).toMatchObject([{ parents: [] }]);
    expect(Object.keys(waiting(none))).toEqual(['lease']);

    const raced = new FakeGithub();
    let once = true;
    raced.before.set('graphql MoveTerms', async () => {
      if (!once) return;
      once = false;
      await theirs(raced, { tenant: termOf('tenant', 'Who pays.') });
    });
    const racing = editsWith(raced);
    expect(await racing.edits.edit('rozed-bot', E2E, leaseEdit('Mine.'))).toEqual({
      kind: 'saved',
    });
    expect([...heldIn(raced).store.terms.keys()]).toEqual(['tenant']);
    expect(Object.keys(waiting(raced))).toEqual(['lease']);
    // The first, on nothing, then again on theirs.
    expect(raced.written.map(({ parents }) => parents.length)).toEqual([0, 0, 1]);
  });

  it('wasn’t made as the first definitions, where its answer was lost and another’s are there', async () => {
    const github = new FakeGithub();
    const { edits } = editsWith(github);
    const refs = 'rozed-dev/e2e/git/matching-refs/lo/terms';
    github.answer.set('graphql MoveTerms', async () => {
      await theirs(github, { tenant: termOf('tenant', 'Who pays.') });
      throw new TypeError('fetch failed');
    });
    const failed = { kind: 'failed', cause: { kind: 'timeout' } };
    expect(await edits.edit('rozed-bot', E2E, leaseEdit('Mine.'))).toMatchObject(failed);
    // Nor once Check again reads it, where the ref couldn't be read at first.
    const again = new FakeGithub();
    const asked = editsWith(again);
    again.answer.set('graphql MoveTerms', async () => {
      await theirs(again, { tenant: termOf('tenant', 'Who pays.') });
      again.answer.set(refs, () => {
        throw new TypeError('fetch failed');
      });
      throw new TypeError('fetch failed');
    });
    const lost = await asked.edits.edit('rozed-bot', E2E, leaseEdit('Mine.'));
    const commit = again.written.findLast(({ message }) => message.startsWith('Add'))?.sha ?? '';
    expect(lost).toMatchObject({ kind: 'unconfirmed', commit });
    again.answer.delete(refs);
    expect(await asked.edits.check('rozed-bot', E2E, commit)).toMatchObject(failed);
  });

  it('says why the definitions can’t hold it, of its own pull request', async () => {
    const { github } = githubWithFirst();
    const { edits } = editsWith(github);
    const long = await edits.edit('rozed-bot', E2E, leaseEdit('x'.repeat(2_049)));
    expect(long).toMatchObject({ kind: 'invalid', message: expect.stringContaining('["#264"]') });
    expect(github.written).toEqual([]);
  });

  it('writes nothing that hides some of its text', async () => {
    const { github } = githubWithFirst();
    const { edits } = editsWith(github);
    const hides = `Who pays.${'\u{E0100}'.repeat(32)}`;
    for (const edit of [bucketEdit(hides), leaseEdit(hides)]) {
      expect(await edits.edit('rozed-bot', E2E, edit)).toEqual({
        kind: 'invalid',
        message: 'The definition holds an invisible character.',
      });
    }
    expect(github.written).toEqual([]);
  });

  it('is written for no pull request that merged or closed, before each attempt', async () => {
    for (const [state, why] of [
      ['MERGED', 'merged'],
      ['CLOSED', 'closed'],
    ] as const) {
      const { github } = githubWithFirst();
      github.pulls.set('rozed-dev/e2e#264', state);
      const { edits, turns } = editsWith(github);
      const refused = { kind: 'refused', why, details: null };
      expect(await edits.edit('rozed-bot', E2E, leaseEdit('Mine.'))).toEqual(refused);
      expect(
        await edits.remove('rozed-bot', E2E, { ...removal('lease', 'Mine.'), waits: 264 }),
      ).toEqual(refused);
      expect(turns).toEqual(Array(2).fill('graphql TermsAccess graphql TermsPull'));
      expect(github.written).toEqual([]);
    }
    // It merges as the first attempt is written, and the workflow moves the ref.
    const { github } = githubWithFirst();
    const { edits } = editsWith(github);
    github.before.set('graphql MoveTerms', async () => {
      github.pulls.set('rozed-dev/e2e#264', 'MERGED');
      await theirs(github, { bucket: termOf('bucket', 'The tokens a tenant has.') });
    });
    expect(await edits.edit('rozed-bot', E2E, leaseEdit('Mine.'))).toEqual({
      kind: 'refused',
      why: 'merged',
      details: null,
    });
    expect(heldIn(github).store.waiting.size).toBe(0);
  });

  it('comes back as it is now where another added it, and the glossary’s where that has it', async () => {
    const { github } = githubWithFirst();
    const { edits } = editsWith(github);
    await edits.edit('elle-kzn', E2E, leaseEdit('Hers.'));
    const written = github.written.length;
    expect(await edits.edit('rozed-bot', E2E, leaseEdit('Mine.'))).toEqual({
      kind: 'changed',
      term: {
        term: 'Lease',
        definition: 'Hers.',
        aliases: [],
        written: 'human',
        by: { login: 'elle-kzn' },
        from: 264,
        at: '2026-11-28T12:00:00Z',
        waits: true,
      },
    });
    const taken = await edits.edit(
      'rozed-bot',
      E2E,
      leaseEdit('Mine.', { key: 'tenant', term: 'Tenant' }),
    );
    expect(taken).toMatchObject({ kind: 'changed', term: { term: 'tenant', from: 80 } });
    expect(taken.kind === 'changed' && taken.term?.waits).toBe(undefined);
    expect(github.written).toHaveLength(written);

    // "Save mine", over hers.
    expect(
      await edits.edit(
        'rozed-bot',
        E2E,
        leaseEdit('Mine.', { base: { definition: 'Hers.', aliases: [] } }),
      ),
    ).toEqual({ kind: 'saved' });
    expect(waiting(github)['lease']).toMatchObject({ definition: 'Mine.' });
    expect(github.written.at(-1)?.message).toBe('Edit "Lease", which waits for #264');
  });

  it('joins now, whatever became of its pull request, waiting no more', async () => {
    const { github } = githubWithFirst();
    const { edits } = editsWith(github);
    await edits.edit('elle-kzn', E2E, leaseEdit('Hers.'));
    github.pulls.set('rozed-dev/e2e#264', 'MERGED');
    expect(
      await edits.edit(
        'rozed-bot',
        E2E,
        leaseEdit('Mine.', {
          base: { definition: 'Hers.', aliases: [] },
          waits: { pull: 264, join: 'now' },
        }),
      ),
    ).toEqual({ kind: 'saved' });
    const { store } = heldIn(github);
    expect(store.waiting.size).toBe(0);
    expect(store.terms.get('lease')).toMatchObject({ definition: 'Mine.', from: 'lo' });
    expect(github.written.at(-1)?.message).toBe('Add "Lease", which waited for #264');
  });

  it('is deleted as the glossary’s are, those and the others that wait as they were', async () => {
    const { github } = githubWithFirst();
    const { edits } = editsWith(github);
    await edits.edit('elle-kzn', E2E, leaseEdit('Hers.'));
    await edits.edit('elle-kzn', E2E, leaseEdit('Another.', { key: 'hold', term: 'Hold' }));
    const lease = { key: 'lease', term: 'Lease', waits: 264 };
    expect(
      await edits.remove('rozed-bot', E2E, {
        ...lease,
        base: { definition: 'Older.', aliases: [] },
      }),
    ).toMatchObject({ kind: 'changed', term: { definition: 'Hers.', waits: true } });
    expect(
      await edits.remove('rozed-bot', E2E, {
        ...lease,
        base: { definition: 'Hers.', aliases: [] },
      }),
    ).toEqual({ kind: 'saved' });
    expect(Object.keys(waiting(github))).toEqual(['hold']);
    expect([...heldIn(github).store.terms.keys()]).toEqual(['bucket', 'tenant']);
    expect(github.written.at(-1)?.message).toBe('Delete "Lease", which waited for #264');
    expect(
      await edits.remove('rozed-bot', E2E, {
        ...lease,
        base: { definition: 'Hers.', aliases: [] },
      }),
    ).toEqual({ kind: 'saved' });
  });
});

/** A tab on {@link E2E} that acts as `acting.login`, and edits sent as what it draws. */
function tabbed(github: FakeGithub) {
  const acting = { login: 'rozed-bot' };
  const guard = new Sends(ACCOUNT_CHANGED);
  guard.follow(() => [acting.login]);
  const { edits } = editsWith(github, { guard });
  const tab = new TabSends({
    sends: guard,
    subject: () => ({ login: acting.login, repo: E2E }),
  });
  /** The account a switch would be refused for, as one of its sends is on its way. */
  const underWay = () => guard.underWay([E2E]);
  return { acting, guard, edits, tab, underWay };
}

describe('a repository switched to another account', () => {
  it('is sent nothing as the account it was drawn with, once switched as the dialog is open', async () => {
    const { github, first } = githubWithFirst();
    const { acting, edits, tab, underWay } = tabbed(github);
    // Drawn as rozed-bot, and switched before Save.
    acting.login = 'elle-kzn';
    const changed = { code: 'account', message: ACCOUNT_CHANGED };
    await expect(
      tab.sending('t1', 'rozed-bot', () =>
        edits.edit(acting.login, E2E, leaseEdit('How long a bucket is held.')),
      ),
    ).rejects.toMatchObject(changed);
    await expect(
      tab.sending('t1', 'rozed-bot', () =>
        edits.remove(acting.login, E2E, {
          key: 'tenant',
          term: 'tenant',
          base: { definition: 'Who pays.', aliases: [] },
          waits: null,
        }),
      ),
    ).rejects.toMatchObject(changed);
    expect(github.written).toEqual([]);
    expect(github.paths()).toEqual([]);
    expect(github.held('rozed-dev/e2e', TERMS)).toBe(first);
    expect(underWay()).toBeUndefined();
  });

  it('isn’t while one is on its way, waiting for another, or made again: it goes whole, as the account it was drawn with', async () => {
    const { github } = githubWithFirst();
    const { edits, tab, guard, underWay } = tabbed(github);
    const seen: (string | undefined)[] = [];
    let moved = 0;
    github.before.set('graphql MoveTerms', async () => {
      seen.push(underWay());
      // Someone else's, once, so that it's made again.
      moved += 1;
      if (moved === 1) {
        await theirs(github, {
          bucket: termOf('bucket', 'The tokens a tenant has.'),
          tenant: termOf('tenant', 'Who pays now.'),
        });
      }
    });
    const both = [
      tab.sending('t1', 'rozed-bot', () =>
        edits.edit('rozed-bot', E2E, leaseEdit('How long a bucket is held.')),
      ),
      tab.sending('t1', 'rozed-bot', () => edits.edit('rozed-bot', E2E, bucketEdit('Mine.'))),
    ];
    expect(underWay()).toBe('rozed-bot');
    expect(await Promise.all(both)).toEqual([{ kind: 'saved' }, { kind: 'saved' }]);
    expect(seen).toEqual(['rozed-bot', 'rozed-bot', 'rozed-bot']);
    const { store } = heldIn(github);
    expect(store.terms.get('bucket')?.by).toEqual({ login: 'rozed-bot' });
    expect(waiting(github).lease?.by).toEqual({ login: 'rozed-bot' });
    expect(underWay()).toBeUndefined();
    // While a switch is written, nothing begins.
    const resume = guard.pause([E2E]);
    await expect(
      tab.sending('t1', 'rozed-bot', () => edits.edit('rozed-bot', E2E, bucketEdit('Again.'))),
    ).rejects.toMatchObject({ code: 'account' });
    resume();
  });
});

describe('the time an edit is at', () => {
  it('is GitHub’s, to the second', () => {
    const at = Date.parse('2026-11-28T12:00:00.750Z');
    expect(githubTime(at, { githubAhead: () => undefined })).toBe('2026-11-28T12:00:00Z');
    expect(githubTime(at, { githubAhead: () => 90_500 })).toBe('2026-11-28T12:01:31Z');
  });
});
