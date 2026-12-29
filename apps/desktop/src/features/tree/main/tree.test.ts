import { type ChangedEntry, parseOid, type Repo } from '@lo/git';
import { GithubClient, GithubError, type PullFile, Token } from '@lo/github';
import { replayFetch } from '@lo/testing';
import { APP_PULL, RepoServer } from '@lo/testing/git';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { Comparing } from '../../revisions/service.ts';
import type { LocalState } from '../../tab/contract.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import type { Changed, TreeState } from '../contract.ts';
import { cloneOf, e2eClone, e2eInfo, READY, replayClient, treeTab } from './test/support.ts';

/** The paths of a whole listing, or of the root's entries. */
function listed(state: TreeState): string[] {
  const { listing } = state;
  if (listing.kind === 'whole') return listing.entries.map((entry) => entry.path.text);
  if (listing.kind === 'folders')
    return listing.root.map((entry) => `${entry.kind} ${entry.path.text}`);
  return [];
}

/** The changes as a line each: how, the path, a rename's old path, why it's generated. */
function changes(state: TreeState): string[] {
  return (state.changes ?? [])
    .map(
      (change: Changed) =>
        `${change.change} ${change.path.text}${change.previous ? ` ← ${change.previous.text}` : ''}${change.generated ? ` (${change.generated})` : ''}`,
    )
    .toSorted();
}

/** A path of `bytes` bytes, many folders deep under src, to `evil.ts`. */
const longPath = (bytes: number) =>
  `src/${'deep/'.repeat(Math.ceil(bytes / 5)).slice(0, bytes - 11)}evil.ts`;

/** #80's changes, as the local copy and GitHub both list them. */
const E2E_CHANGES = [
  'added data/numbers.txt',
  'added src/text/wrap.ts',
  'deleted src/legacy.ts',
  'modified assets/mark.png',
  'modified pnpm-lock.yaml (lockfile)',
  'modified src/format.ts',
  'renamed src/parser.ts ← src/parse.ts',
];

const E2E_FILES = [
  'README.md',
  'assets/mark.png',
  'data/numbers.txt',
  'pnpm-lock.yaml',
  'src/format.ts',
  'src/parser.ts',
  'src/text/wrap.ts',
];

/** GitHub as rozed-bot sees it in `cassette`, counting the requests made. */
function githubFrom(cassette: string) {
  const client = replayClient(cassette);
  let requests = 0;
  return {
    get requests() {
      return requests;
    },
    github: <T>(_acting: unknown, request: (client: GithubClient) => Promise<T>) => {
      requests++;
      return request(client);
    },
  };
}

/** `repo`, with `method` in place of its own `name`. */
function withMethod<K extends keyof Repo>(repo: Repo, name: K, method: Repo[K]): Repo {
  return new Proxy(repo, {
    get(target, property) {
      if (property === name) return method;
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/** `repo`, which can't say what changed. */
function saysNoChanges(repo: Repo): Repo {
  return withMethod(repo, 'changedEntries', () => Promise.reject(new Error('the clone is busy')));
}

/** A file git says was `A`dded or `D`eleted, at `path`. */
function rawEntry(status: 'A' | 'D', path: string): ChangedEntry {
  const oid = parseOid('1'.repeat(40));
  const none = parseOid('0'.repeat(40));
  const added = status === 'A';
  return {
    path: Buffer.from(path),
    status,
    oldMode: added ? undefined : 'regular',
    newMode: added ? 'regular' : undefined,
    oldOid: added ? none : oid,
    newOid: added ? oid : none,
  };
}

describe('TreeTab', () => {
  it('reads the files and what changed from the local copy once it’s ready at the head on screen', async () => {
    const repo = await e2eClone();
    const { tree, sent: states, settled } = treeTab({ clone: () => Promise.resolve(repo) });
    tree.update(e2eInfo(READY));
    const state = await settled((sent) => sent.changes !== null);
    // The files come with what changed, whose folders start open, never before it.
    expect(states.map((each) => each.listing.kind)).toEqual(['loading', 'whole']);
    expect(state).toMatchObject({
      id: 't1',
      at: APP_PULL.head,
      from: 'local',
      changesFrom: 'local',
      partial: false,
      problem: null,
      listing: { kind: 'whole' },
    });
    expect(listed(state)).toEqual(E2E_FILES);
    expect(changes(state)).toEqual(E2E_CHANGES);
  });

  it('reads them from GitHub until the local copy is ready, then from the copy', async () => {
    const repo = await e2eClone();
    const github = githubFrom('rest_tree_e2e');
    const { tree, sent, settled } = treeTab({
      clone: () => Promise.resolve(repo),
      github: github.github,
    });
    tree.update(e2eInfo());
    const fromGithub = await settled((state) => state.changes !== null);
    expect(fromGithub).toMatchObject({ from: 'github', changesFrom: 'github', partial: false });
    expect(listed(fromGithub)).toEqual(E2E_FILES);
    expect(changes(fromGithub)).toEqual(E2E_CHANGES);
    // The first thing it said: nothing yet, at the head on screen.
    expect(sent[0]).toMatchObject({
      at: APP_PULL.head,
      listing: { kind: 'loading' },
      changes: null,
    });

    tree.update(e2eInfo(READY));
    const fromLocal = await settled((state) => state.changesFrom === 'local');
    expect(fromLocal).toMatchObject({ from: 'local', changesFrom: 'local' });
    expect(changes(fromLocal)).toEqual(E2E_CHANGES);
    // GitHub was asked once for the tree and once for the files, and not again.
    expect(github.requests).toBe(2);
  });

  it('asks GitHub for no list of the files once the local copy has them, though its turn comes later', async () => {
    const repo = await e2eClone();
    let asked = 0;
    const client = new GithubClient({
      token: new Token('gho_FAKE'),
      fetch: () => {
        asked += 1;
        return Promise.reject(new Error('GitHub is down'));
      },
    });
    const turn = Promise.withResolvers<void>();
    let turns = 0;
    const { tree, settled } = treeTab({
      clone: () => Promise.resolve(repo),
      github: async (_acting, request) => {
        await turn.promise;
        return request(client).finally(() => (turns += 1));
      },
      // What it changes, the diff asks for too.
      pullFiles: () => Promise.reject(new Error('this test reads no changed files from GitHub')),
    });
    tree.update(e2eInfo());
    tree.update(e2eInfo(READY));
    await settled((state) => state.changesFrom === 'local');
    turn.resolve();
    await expect.poll(() => turns).toBe(1);
    expect(asked).toBe(0);
  });

  it('asks GitHub nothing when the local copy is ready from the start', async () => {
    const repo = await e2eClone();
    const github = githubFrom('rest_tree_e2e');
    const { tree, settled } = treeTab({
      clone: () => Promise.resolve(repo),
      github: github.github,
    });
    tree.update(e2eInfo(READY));
    await settled((state) => state.changes !== null);
    expect(github.requests).toBe(0);
  });

  it('reads what changed again where the head meets another base than it did', async () => {
    const repo = await e2eClone();
    const { tree, settled } = treeTab({ clone: () => Promise.resolve(repo) });
    // The local copy as Lo last left it, on the base the first push was on.
    tree.update(e2eInfo({ ...READY, mergeBase: APP_PULL.firstBase }));
    const before = await settled((state) => state.changes !== null);
    expect(changes(before)).toContain('modified README.md');

    tree.update(e2eInfo(READY));
    const after = await settled((state) => state.changes?.length === E2E_CHANGES.length);
    expect(changes(after)).toEqual(E2E_CHANGES);
    expect(listed(after)).toEqual(E2E_FILES);
  });

  it('asks GitHub nothing about a head Lo saved until GitHub says it’s still the head', async () => {
    const github = githubFrom('rest_tree_e2e');
    const { tree, settled } = treeTab({ github: github.github });
    tree.update({ ...e2eInfo(), provisional: true });
    // Nor while where its changes start is yet to be chosen for what GitHub said.
    tree.update({ ...e2eInfo(), start: { kind: 'again', base: 'app/base', at: 1 } });
    expect(github.requests).toBe(0);
    tree.update(e2eInfo());
    await settled((state) => state.changes !== null);
    expect(github.requests).toBe(2);
  });

  it('shows only the changed files while GitHub lists the repository’s files only in part', async () => {
    // GitHub's answer for a tree it cut short, standing in for #80's.
    const truncated = replayFetch('rest_tree_truncated');
    const files = replayFetch('rest_tree_e2e');
    const client = new GithubClient({
      token: new Token('gho_FAKE'),
      fetch: (input, init) =>
        (input instanceof Request ? input.url : input.toString()).includes('/git/trees/')
          ? truncated(
              'https://api.github.com/repos/torvalds/linux/git/trees/067c5c24cef23d913b67eaaf71ae67e7169a6620?recursive=1',
              init,
            )
          : files(input, init),
    });
    const { tree, settled } = treeTab({ github: (_acting, request) => request(client) });
    tree.update(e2eInfo());
    const state = await settled((sent) => sent.changes !== null);
    expect(state.listing).toEqual({ kind: 'changed', why: { kind: 'truncated' } });
    expect(changes(state)).toEqual(E2E_CHANGES);
  });

  it('says why when GitHub can’t be read, and shows what the local copy has once it’s ready', async () => {
    const repo = await e2eClone();
    const { tree, settled, lines } = treeTab({
      clone: () => Promise.resolve(repo),
      github: () => Promise.reject(new Error('GitHub is down')),
    });
    tree.update(e2eInfo());
    const failed = await settled((state) => state.listing.kind === 'changed');
    // Why, as a kind, with what was said behind Details.
    expect(failed).toMatchObject({
      listing: {
        kind: 'changed',
        why: { kind: 'failed', cause: { kind: 'unknown' }, details: 'GitHub is down' },
      },
      changes: null,
      problem: {
        what: 'changes',
        why: { kind: 'github', cause: { kind: 'unknown' } },
        details: 'GitHub is down',
      },
    });
    expect(lines).toContain('reading the files from GitHub: GitHub is down');

    tree.update(e2eInfo(READY));
    const ready = await settled((state) => state.changesFrom === 'local');
    expect(ready).toMatchObject({ listing: { kind: 'whole' }, problem: null });
  });

  it('says the reader signed out, not that a token was refused, when the account is gone', async () => {
    const gone = new GithubError({
      kind: 'unauthorized',
      message: "Lo isn't signed in to rozed-bot",
      missing: 'rozed-bot',
    });
    const { tree, settled } = treeTab({ github: () => Promise.reject(gone) });
    tree.update(e2eInfo());
    const failed = await settled((state) => state.listing.kind === 'changed');
    const cause = { kind: 'signedOut', login: 'rozed-bot' };
    expect(failed).toMatchObject({
      listing: { kind: 'changed', why: { kind: 'failed', cause } },
      problem: { what: 'changes', why: { kind: 'github', cause } },
    });
    expect(JSON.stringify(failed)).not.toContain('token');
  });

  it('starts again at a new head on screen, and drops what the last one read', async () => {
    const repo = await e2eClone();
    const { tree, sent, settled } = treeTab({ clone: () => Promise.resolve(repo) });
    tree.update(e2eInfo(READY));
    await settled((state) => state.changes !== null);
    const first = { ...e2eInfo(READY), shown: APP_PULL.firstHead };
    tree.update({ ...first, local: { kind: 'fetching', progress: null, attempt: 1 } });
    expect(sent.at(-1)).toMatchObject({
      at: APP_PULL.firstHead,
      listing: { kind: 'loading' },
      changes: null,
    });
    expect(() => tree.folders(APP_PULL.head, [{ text: 'src' }])).toThrow(/another commit/);
  });

  it('marks what .gitattributes calls generated, and lockfiles unless it says otherwise', async () => {
    const server = new RepoServer();
    onTestFinished(() => server.remove());
    const remote = server.repo('o', 'r');
    remote
      .write('.gitattributes', 'gen/** linguist-generated\nCargo.lock -linguist-generated\n')
      .write('Cargo.lock', 'a\n')
      .commit('base');
    remote.publish('refs/heads/trunk');
    const base = remote.head();
    remote
      .write('gen/api.ts', 'export {};\n')
      .write('src/a.ts', 'a\n')
      .write('Cargo.lock', 'b\n')
      .write('yarn.lock', 'c\n');
    const head = remote.commit('head');
    remote.publish('refs/pull/1/head');
    const repo = await cloneOf(server.baseUrl, {
      owner: 'o',
      name: 'r',
      number: 1,
      head,
      baseBranch: 'trunk',
      base,
    });
    // The copy lacks `.gitattributes`, and GitHub is slow to give it.
    const { promise: answered, resolve: answer } = Promise.withResolvers<void>();
    const slow = withMethod(repo, 'attribute', async (rev, attribute, paths, options) => {
      if (options?.download) await answered;
      return repo.attribute(rev, attribute, paths, options);
    });
    const { tree, settled } = treeTab({ clone: () => Promise.resolve(slow) });
    tree.update({
      ...e2eInfo({
        kind: 'ready',
        head,
        base,
        mergeBase: base,
        offline: false,
        folder: '/cache/e2e.git',
      }),
      repository: { owner: 'o', name: 'r' },
      number: 1,
      shown: head,
    });
    // What changed shows meanwhile, with what the files' names say.
    const first = await settled((sent) => sent.changes !== null);
    expect(first.listing.kind).toBe('whole');
    expect(changes(first)).toEqual([
      'added gen/api.ts',
      'added src/a.ts',
      'added yarn.lock (lockfile)',
      'modified Cargo.lock (lockfile)',
    ]);
    answer();
    const state = await settled((sent) => changes(sent).join().includes('(attribute)'));
    expect(changes(state)).toEqual([
      'added gen/api.ts (attribute)',
      'added src/a.ts',
      'added yarn.lock (lockfile)',
      'modified Cargo.lock',
    ]);
  });

  it('sends a path that isn’t UTF-8 as its bytes, beside the text it shows as', async () => {
    const server = new RepoServer();
    onTestFinished(() => server.remove());
    const remote = server.repo('o', 'r');
    remote.write('README.md', 'base\n').commit('base');
    remote.publish('refs/heads/trunk');
    const base = remote.head();
    // "café.txt" in Latin-1.
    const cafe = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x2e, 0x74, 0x78, 0x74]);
    const head = remote.commitWithNames([[cafe, 'latin-1\n']], 'names');
    remote.publish('refs/pull/1/head');
    const repo = await cloneOf(server.baseUrl, {
      owner: 'o',
      name: 'r',
      number: 1,
      head,
      baseBranch: 'trunk',
      base,
    });
    const { tree, settled } = treeTab({ clone: () => Promise.resolve(repo) });
    tree.update({
      ...e2eInfo({
        kind: 'ready',
        head,
        base,
        mergeBase: base,
        offline: false,
        folder: '/cache/e2e.git',
      }),
      shown: head,
    });
    const state = await settled((sent) => sent.changes !== null);
    const path = { text: 'caf�.txt', hex: cafe.toString('hex') };
    expect(state.listing).toEqual({
      kind: 'whole',
      entries: [
        { path: { text: 'README.md' }, kind: 'file' },
        { path, kind: 'file' },
      ],
    });
    expect(state.changes).toEqual([{ path, change: 'added', previous: null, generated: null }]);
    expect((await tree.find('caf')).found).toEqual([{ path, changed: true, matched: [0, 1, 2] }]);
  });

  it('sends a large repository folder by folder', async () => {
    const repo = await e2eClone();
    const { tree, settled } = treeTab({ clone: () => Promise.resolve(repo) }, 3);
    tree.update(e2eInfo(READY));
    const state = await settled((sent) => sent.changes !== null);
    expect(listed(state)).toEqual([
      'folder assets',
      'folder data',
      'folder src',
      'file README.md',
      'file pnpm-lock.yaml',
    ]);
    expect(
      tree.folders(APP_PULL.head, [
        { text: 'src' },
        { text: 'src/text' },
        { text: 'nowhere' },
        { text: 'src' },
      ]),
    ).toEqual([
      {
        path: { text: 'src' },
        entries: [
          { path: { text: 'src/text' }, kind: 'folder' },
          { path: { text: 'src/format.ts' }, kind: 'file' },
          { path: { text: 'src/parser.ts' }, kind: 'file' },
        ],
      },
      {
        path: { text: 'src/text' },
        entries: [{ path: { text: 'src/text/wrap.ts' }, kind: 'file' }],
      },
    ]);
  });

  it('finds files by name, the changed ones first', async () => {
    const repo = await e2eClone();
    const { tree, settled } = treeTab({ clone: () => Promise.resolve(repo) });
    tree.update(e2eInfo(READY));
    await settled((sent) => sent.changes !== null);
    const found = await tree.find('e');
    expect(found.at).toBe(APP_PULL.head);
    // Five changed files hold an e, then README.md, which doesn't change.
    expect(found.found.map((file) => file.changed)).toEqual([true, true, true, true, true, false]);
    expect(found.found.at(-1)?.path.text).toBe('README.md');
    expect(found.total).toBe(6);
    expect((await tree.find('wrap')).found).toEqual([
      { path: { text: 'src/text/wrap.ts' }, changed: true, matched: [9, 10, 11, 12] },
    ]);
    // A deleted file is found too: it's in the diff.
    expect((await tree.find('legacy')).found.map((file) => file.path.text)).toEqual([
      'src/legacy.ts',
    ]);
  });

  it('asks GitHub what the local copy couldn’t say only once GitHub has given the head', async () => {
    const repo = await e2eClone();
    const github = githubFrom('rest_tree_e2e');
    const { tree, settled } = treeTab({
      clone: () => Promise.resolve(repo),
      github: github.github,
    });
    // No history in common with the base, so the copy can't say what changed.
    const unrelated = {
      ...e2eInfo({
        kind: 'ready',
        head: APP_PULL.head,
        base: APP_PULL.base,
        mergeBase: null,
        offline: false,
        folder: '/cache/e2e.git',
      }),
      provisional: true,
    };
    tree.update(unrelated);
    await settled((state) => state.from === 'local');
    expect(github.requests).toBe(0);
    tree.update({ ...unrelated, provisional: false });
    const state = await settled((sent) => sent.changes !== null);
    expect(state).toMatchObject({ from: 'local', changesFrom: 'github' });
    // Only the files: the copy listed the tree.
    expect(github.requests).toBe(1);
  });

  it('tries GitHub again, waiting longer each time, after it fails', async () => {
    const replay = githubFrom('rest_tree_e2e');
    let failures = 0;
    const waits: number[] = [];
    const { tree, settled } = treeTab(
      {
        github: (acting, request) =>
          failures++ < 2
            ? Promise.reject(new Error('GitHub is down'))
            : replay.github(acting, request),
      },
      undefined,
      (count) => {
        waits.push(count);
        return 5;
      },
    );
    tree.update(e2eInfo());
    const state = await settled((sent) => sent.changes !== null && sent.from === 'github');
    expect(changes(state)).toEqual(E2E_CHANGES);
    expect(state.problem).toBeNull();
    // Both reads failed once, as one failure in a row, then worked.
    expect(waits).toEqual([1]);
  });

  it('lists the files without what changed once neither the local copy nor GitHub can say it', async () => {
    const failing = saysNoChanges(await e2eClone());
    const { tree, settled } = treeTab({
      clone: () => Promise.resolve(failing),
      github: () => Promise.reject(new Error('GitHub is down')),
    });
    tree.update(e2eInfo(READY));
    const state = await settled((each) => each.listing.kind !== 'loading');
    expect(listed(state)).toEqual(E2E_FILES);
    expect(state).toMatchObject({ changes: null, problem: { what: 'changes' } });
  });

  it('has nothing to say of a failure once the local copy says what changed', async () => {
    const repo = await e2eClone();
    let failed = false;
    const flaky = withMethod(repo, 'changedEntries', (from, to) => {
      if (failed) return repo.changedEntries(from, to);
      failed = true;
      return Promise.reject(new Error('the clone is busy'));
    });
    const { tree, sent, settled } = treeTab(
      {
        clone: () => Promise.resolve(flaky),
        github: () => Promise.reject(new Error('GitHub is down')),
      },
      undefined,
      () => 5,
    );
    tree.update(e2eInfo(READY));
    const state = await settled((each) => each.changesFrom === 'local');
    expect(sent.some((each) => each.problem?.what === 'changes')).toBe(true);
    expect(state.problem).toBeNull();
  });

  it('says what changed with nothing to download where no file may be renamed', async () => {
    const repo = await e2eClone();
    const added = withMethod(repo, 'changedEntries', () =>
      Promise.resolve([rawEntry('A', 'new.ts')]),
    );
    const { tree, settled } = treeTab({
      clone: () =>
        Promise.resolve(
          withMethod(added, 'compareRevisions', () =>
            Promise.reject(new Error('this test downloads nothing')),
          ),
        ),
    });
    tree.update(e2eInfo(READY));
    const state = await settled((sent) => sent.changes !== null);
    expect(changes(state)).toEqual(['added new.ts']);
    expect(state).toMatchObject({ changesFrom: 'local', problem: null });
  });

  it('shows a renamed file as one gone and one come while GitHub is slow to give what’s in them', async () => {
    const repo = await e2eClone();
    const { promise: answered, resolve: answer } = Promise.withResolvers<void>();
    const slow = withMethod(repo, 'compareRevisions', async (old, now) => {
      await answered;
      return repo.compareRevisions(old, now);
    });
    const { tree, settled } = treeTab(
      { clone: () => Promise.resolve(slow) },
      undefined,
      undefined,
      5,
    );
    tree.update(e2eInfo(READY));
    const first = await settled((sent) => sent.changes !== null);
    expect(listed(first)).toEqual(E2E_FILES);
    expect(changes(first)).toEqual(
      expect.arrayContaining(['added src/parser.ts', 'deleted src/parse.ts']),
    );
    expect(first).toMatchObject({ changesFrom: null, problem: null });
    answer();
    const state = await settled((sent) => sent.changesFrom === 'local');
    expect(changes(state)).toEqual(E2E_CHANGES);
  });

  it('shows it so, with no problem to say, while GitHub can’t be reached', async () => {
    const lost = withMethod(await e2eClone(), 'compareRevisions', () =>
      Promise.reject(new Error('no network')),
    );
    const { tree, settled } = treeTab({
      clone: () => Promise.resolve(lost),
      github: () => Promise.reject(new Error('GitHub is down')),
    });
    tree.update(e2eInfo(READY));
    const state = await settled((each) => each.listing.kind !== 'loading');
    expect(changes(state)).toEqual(
      expect.arrayContaining(['added src/parser.ts', 'deleted src/parse.ts']),
    );
    expect(state).toMatchObject({ listing: { kind: 'whole' }, problem: null });
  });

  it('tries the local copy again after it fails', async () => {
    const repo = await e2eClone();
    let failed = false;
    const flaky = new Proxy(repo, {
      get(target, property) {
        if (property === 'tree' && !failed) {
          failed = true;
          return () => Promise.reject(new Error('the clone is busy'));
        }
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const { tree, settled, lines } = treeTab(
      { clone: () => Promise.resolve(flaky) },
      undefined,
      () => 5,
    );
    tree.update(e2eInfo(READY));
    const state = await settled((sent) => sent.listing.kind === 'whole' && sent.changes !== null);
    expect(state).toMatchObject({ from: 'local', problem: null });
    expect(lines).toContain(`listing the files at ${APP_PULL.head}: the clone is busy`);
  });

  it('leaves out an unchanged file whose path is too long to key a map by, and says how many', async () => {
    const server = new RepoServer();
    onTestFinished(() => server.remove());
    const remote = server.repo('o', 'r');
    // Folders a disk takes, in a path longer than the tree keys a map by, which goes straight into
    // the index.
    const long = Buffer.from(`${'abcdefgh/'.repeat(120)}deep.txt`);
    remote.write('README.md', 'base\n');
    const base = remote.commitWithNames([[long, 'deep\n']], 'base');
    remote.publish('refs/heads/trunk');
    // As it was: on Linux, `git add -A` takes a path that's only in the index for deleted.
    remote.write('short.txt', 'short\n');
    const head = remote.commitWithNames([[long, 'deep\n']], 'short');
    remote.publish('refs/pull/1/head');
    const repo = await cloneOf(server.baseUrl, {
      owner: 'o',
      name: 'r',
      number: 1,
      head,
      baseBranch: 'trunk',
      base,
    });
    expect((await repo.tree(parseOid(head))).map((entry) => entry.path.length)).toContain(
      long.length,
    );
    const { tree, settled } = treeTab({ clone: () => Promise.resolve(repo) });
    tree.update({
      ...e2eInfo({
        kind: 'ready',
        head,
        base,
        mergeBase: base,
        offline: false,
        folder: '/cache/e2e.git',
      }),
      shown: head,
    });
    const state = await settled((sent) => sent.changes !== null);
    expect(listed(state)).toEqual(['README.md', 'short.txt']);
    expect(changes(state)).toEqual(['added short.txt']);
    expect(state.omitted).toBe(1);
  });

  it('takes a list of only deleted files, which names no head, where GitHub is still at this one', async () => {
    const counts = { additions: 0, deletions: 1, changes: 1 };
    const files: PullFile[] = [{ filename: 'gone.ts', status: 'removed', ...counts }];
    for (const head of [APP_PULL.head, undefined, APP_PULL.firstHead]) {
      const { tree, sent } = treeTab({
        pullFiles: () =>
          Promise.resolve({ files, head, named: false, cutShort: undefined, etags: [] }),
      });
      tree.update(e2eInfo());
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(sent.at(-1)?.changes?.map(({ change, path }) => `${change} ${path.text}`)).toEqual(
        head === APP_PULL.firstHead ? undefined : ['deleted gone.ts'],
      );
    }
  });

  it('shows every changed file, however long its path, known by its digest, and finds it', async () => {
    const paths = [longPath(1_207), longPath(20_480)];
    const head = APP_PULL.head;
    // GitHub as it would answer for a pull request adding them.
    const answer = (url: string): unknown =>
      url.includes('/git/trees/')
        ? {
            sha: head,
            truncated: false,
            tree: [
              { path: 'README.md', type: 'blob', mode: '100644', sha: 'a'.repeat(40) },
              ...paths.map((path) => ({ path, type: 'blob', mode: '100644', sha: 'b'.repeat(40) })),
            ],
          }
        : paths.map((filename) => ({
            filename,
            status: 'added',
            additions: 1,
            deletions: 0,
            changes: 1,
            contents_url: `https://api.github.com/repos/o/r/contents/x?ref=${head}`,
          }));
    const client = new GithubClient({
      token: new Token('gho_FAKE'),
      fetch: (input) =>
        Promise.resolve(
          new Response(
            JSON.stringify(answer(input instanceof Request ? input.url : input.toString())),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        ),
    });
    const { tree, settled } = treeTab({ github: (_acting, request) => request(client) });
    tree.update(e2eInfo());
    const state = await settled((sent) => sent.changes !== null && sent.from === 'github');
    expect(
      state.changes?.map((change) => [change.path.text.length, change.path.digest?.length]),
    ).toEqual([
      [1_207, 64],
      [20_480, 64],
    ]);
    // Neither is in the listing, which keys maps by its paths, and neither counts as left out.
    expect(listed(state)).toEqual(['README.md']);
    expect(state.omitted).toBe(0);
    const start = performance.now();
    const found = await tree.find('evil');
    expect(performance.now() - start).toBeLessThan(1_000);
    expect(found.found.map((file) => file.path.text.length).toSorted((a, b) => a - b)).toEqual([
      1_207, 20_480,
    ]);
    expect(found.found.every((file) => file.changed)).toBe(true);
    // Where it matched is by the whole path's indices: the name at its end.
    expect(found.found.find((file) => file.path.text.length === 20_480)?.matched).toEqual([
      20_473, 20_474, 20_475, 20_476,
    ]);
  });
});

/** A JSON answer. */
const json = (body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  );

it('goes on marking what changed from where it did while another start is only offered', async () => {
  const repo = await e2eClone();
  const { tree, sent, settled } = treeTab({ clone: () => Promise.resolve(repo) });
  tree.update(e2eInfo(READY));
  const was = await settled((each) => each.changesFrom === 'local');
  tree.update(e2eInfo({ ...READY, newStart: APP_PULL.firstBase }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(sent.at(-1)).toBe(was);
});

describe('a stack’s layer’s tree', () => {
  /** rozed-dev/e2e's e2/b and e2/c heads: #4, e2/c, holds e2/b's head. */
  const B = 'fd3d9a4102c1371a42100297822828c8cd12255c';
  const C = '4b18a1a61f29869e0665318e518ed79a9957fcc8';
  /** A commit the repository doesn't have. */
  const GONE = '0000000000000000000000000000000000000001';

  /** #4's tab, shown at e2/c's head, compared with `compareFrom`. */
  const layerInfo = (compareFrom: string | undefined, local?: LocalState): PullTabInfo => ({
    ...e2eInfo(local),
    number: 4,
    shown: C,
    latest: C,
    compareFrom,
  });

  /**
   * GitHub answering comparisons from their cassette, #4's own files and e2/c's tree in place of
   * the real ones, and noting each address it's asked for.
   */
  function layerGithub(compareStatus?: number) {
    const replay = replayFetch('rest_comparison_e2e');
    const asked: string[] = [];
    const client = new GithubClient({
      fetch: (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        asked.push(url.pathname);
        if (url.pathname.includes('/compare/') && compareStatus !== undefined) {
          return Promise.resolve(
            new Response('{"message":"Server Error"}', { status: compareStatus }),
          );
        }
        if (url.pathname.includes('/compare/')) return replay(input, init);
        if (url.pathname.includes('/git/trees/')) {
          const file = { path: 'e2/c.txt', type: 'blob', mode: '100644', sha: 'c'.repeat(40) };
          return json({ sha: C, tree: [{ ...file, size: 2 }], truncated: false });
        }
        return json([
          {
            filename: 'e2/b.txt',
            status: 'added',
            additions: 1,
            deletions: 0,
            changes: 1,
            patch: '@@ -0,0 +1 @@\n+b',
            contents_url: `https://api.github.com/repos/rozed-dev/e2e/contents/e2%2Fb.txt?ref=${C}`,
          },
        ]);
      },
      urls: {
        api: 'https://api.github.com',
        web: 'https://github.com',
        uploads: 'https://uploads.github.com',
      },
      token: new Token('gho_FAKE'),
    });
    return {
      asked,
      github: <T>(_acting: unknown, request: (client: GithubClient) => Promise<T>) =>
        request(client),
    };
  }

  it('lists what GitHub’s comparison with the layer below changes', async () => {
    const { asked, github } = layerGithub();
    const { tree, settled } = treeTab({ github });
    tree.update(layerInfo(B));
    const state = await settled((sent) => sent.changes !== null && sent.from !== null);
    expect(state).toMatchObject({ at: C, changesFrom: 'github', partial: false, start: B });
    expect(changes(state)).toEqual(['added e2/c.txt']);
    expect(asked).toContain(`/repos/rozed-dev/e2e/compare/${B}...${C}`);
    expect(asked).not.toContain('/repos/rozed-dev/e2e/pulls/4/files');
  });

  it('lists the pull request’s own files when GitHub no longer has the commit', async () => {
    const { asked, github } = layerGithub();
    const { tree, settled } = treeTab({ github });
    tree.update(layerInfo(GONE));
    const state = await settled((sent) => sent.changes !== null);
    expect(changes(state)).toEqual(['added e2/b.txt']);
    expect(asked).toContain('/repos/rozed-dev/e2e/pulls/4/files');
  });

  it('lists the pull request’s own files, without asking again, whatever stopped GitHub comparing', async () => {
    const { asked, github } = layerGithub(500);
    const { tree, settled } = treeTab({ github });
    tree.update(layerInfo(B));
    const state = await settled((sent) => sent.changes !== null);
    expect(state).toMatchObject({ changesFrom: 'github', problem: null });
    expect(changes(state)).toEqual(['added e2/b.txt']);
    expect(asked.filter((path) => path.includes('/compare/'))).toHaveLength(1);
  });

  it('keeps the head’s files for another start, and reads what changed again', async () => {
    const { asked, github } = layerGithub();
    const { tree, sent, settled } = treeTab({ github });
    tree.update(layerInfo(undefined));
    const own = await settled((state) => state.changes !== null && state.from !== null);
    expect(changes(own)).toEqual(['added e2/b.txt']);
    expect(own.start).toBeNull();
    const trees = asked.filter((path) => path.includes('/git/trees/')).length;
    tree.update(layerInfo(B));
    // What the head holds stays while what changed is read again.
    expect(sent.at(-1)).toMatchObject({ from: 'github', changes: null, start: B });
    const compared = await settled((state) => state.changes !== null);
    expect(changes(compared)).toEqual(['added e2/c.txt']);
    expect(compared.start).toBe(B);
    expect(asked.filter((path) => path.includes('/git/trees/'))).toHaveLength(trees);
  });

  it('lists the layer’s own files from GitHub, from where it starts, when the local copy refuses the comparison', async () => {
    const renaming = withMethod(await e2eClone(), 'changedEntries', () =>
      Promise.resolve([rawEntry('A', 'e2/new.txt'), rawEntry('D', 'e2/old.txt')]),
    );
    const refusing = withMethod(renaming, 'compareRevisions', () =>
      Promise.resolve({ refused: 'tooLarge', limit: 200 * 2 ** 20 }),
    );
    const { github } = layerGithub();
    const { tree, settled } = treeTab({ clone: () => Promise.resolve(refusing), github });
    tree.update(
      layerInfo(B, {
        kind: 'ready',
        head: C,
        base: B,
        mergeBase: B,
        from: { commit: B, missing: false },
        offline: false,
        folder: '/cache/e2e.git',
      }),
    );
    const state = await settled((sent) => sent.changesFrom === 'github' && sent.changes !== null);
    expect(state).toMatchObject({ at: C, start: B, partial: false });
    // The diff says the changes are too large to read here: the tree says nothing of it.
    expect(state.problem?.what).not.toBe('changes');
    expect(changes(state)).toEqual(['added e2/c.txt']);
  });

  it('has no start while revisions are compared, which a layer’s own files are listed from', () => {
    const { github } = layerGithub();
    const { tree, sent } = treeTab({ github });
    tree.update(layerInfo(B));
    expect(sent.at(-1)).toMatchObject({ at: C, start: B });
    const side = { head: parseOid(C), base: parseOid(B) };
    const comparing: Comparing = {
      key: 'r3 r4',
      old: side,
      new: side,
      compared: () => Promise.reject(new Error('this test reads nothing from the local copy')),
    };
    tree.update(layerInfo(B), { kind: 'revisions', comparing });
    expect(sent.at(-1)).toMatchObject({ at: C, start: null });
  });

  it('waits for the local copy compared with the same commit', async () => {
    const { asked, github } = layerGithub();
    const { tree, sent } = treeTab({ github });
    // Ready at the head, but still settling where it meets B: nothing is read, from either.
    tree.update(
      layerInfo(B, {
        kind: 'ready',
        head: C,
        base: C,
        mergeBase: C,
        offline: false,
        folder: '/cache/e2e.git',
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(sent.at(-1)).toMatchObject({ at: C, changes: null });
    expect(asked).toEqual([]);
  });
});
