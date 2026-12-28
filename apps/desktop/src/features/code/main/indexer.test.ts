// The syntax index across views: a tree shown by two views is built once, the new side before the
// old, each view says how far it has got, and a view back online builds what it left for want of
// the network. Clearing the cache reads it all again, a tree that failed is built again, by itself
// once its wait ends or at once when asked, and a tree with more files than git lists is left
// partial.

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { IndexState } from '../contract.ts';
import { CodeIndex, languagesOf, type ViewInput } from './indexer.ts';
import { commitOf, fakeBackground, fakeRepo, memoryStore, type FakeRepo } from './test/fake.ts';

const PARSE = 'export function parse(input: string) { return input }\n';
const FORMAT =
  "import { parse } from './parse.ts'\nexport function format() { return parse('') }\n";

/** When each tree is built, as the index's clock says. */
const BUILT_AT = 1_700_000_000_000;

function setUp() {
  const background = fakeBackground();
  const published: { view: string; state: IndexState }[] = [];
  const index = new CodeIndex({
    store: memoryStore(),
    read: (files) => background.symbols(files),
    publish: (view, state) => published.push({ view, state }),
    log: () => undefined,
    now: () => BUILT_AT,
  });
  onTestFinished(() => index.stop());
  return { background, published, index };
}

function ready(repo: FakeRepo, offline = false): ViewInput & { readonly kind: 'ready' } {
  return {
    kind: 'ready',
    clone: () => Promise.resolve(repo),
    new: commitOf('head'),
    old: commitOf('base'),
    offline,
  };
}

const commits = {
  base: { 'src/parse.ts': PARSE },
  head: { 'src/parse.ts': PARSE, 'src/format.ts': FORMAT },
};

describe('the syntax index', () => {
  it('builds each tree once for every view that shows it, and says how far each view has got', async () => {
    const repo = fakeRepo({ commits });
    const { background, published, index } = setUp();
    index.follow('t1', { kind: 'waiting' });
    index.follow('t1', ready(repo));
    index.follow('t1:2', ready(repo));
    await vi.waitFor(() => {
      expect(index.state('t1')).toMatchObject({ kind: 'ready', partial: null });
      expect(index.state('t1:2')).toMatchObject({ kind: 'ready', partial: null });
    });
    expect(background.read.toSorted()).toEqual([FORMAT, PARSE].toSorted());
    const states = published.filter(({ view }) => view === 't1').map(({ state }) => state);
    expect(states[0]).toEqual({ kind: 'waiting' });
    expect(states).toContainEqual({ kind: 'building', done: 0, total: 2 });
    // What it covers: the head's files read in each language, by path, and when it was built.
    expect(states.at(-1)).toEqual({
      kind: 'ready',
      partial: null,
      languages: [{ name: 'TypeScript', files: 2 }],
      at: BUILT_AT,
    });
    // Both sides' trees, known by ID, for the answers.
    expect(index.sides('t1', commitOf('head'))?.new.tree).toBeDefined();
    expect(index.sides('t1', commitOf('base'))?.old?.tree).toBeDefined();
  });

  it('says what’s left for want of the network, and builds it once the view is back online', async () => {
    const repo = fakeRepo({ commits, lacking: ['src/format.ts'], offline: true });
    const { background, index } = setUp();
    index.follow('t1', ready(repo, true));
    await vi.waitFor(() =>
      expect(index.state('t1')).toMatchObject({
        kind: 'ready',
        partial: { indexed: 1, total: 2, why: ['offline'] },
      }),
    );
    // Online again, as the clone fetches once more.
    Reflect.set(repo, 'offline', false);
    index.follow('t1', ready(repo, false));
    await vi.waitFor(() =>
      expect(index.state('t1')).toMatchObject({ kind: 'ready', partial: null }),
    );
    expect(background.read.toSorted()).toEqual([FORMAT, PARSE].toSorted());
  });

  it('lets go of a closed view, and reads it all again once the cache is cleared', async () => {
    const repo = fakeRepo({ commits });
    const { background, index } = setUp();
    index.follow('t1', ready(repo));
    await vi.waitFor(() =>
      expect(index.state('t1')).toMatchObject({ kind: 'ready', partial: null }),
    );
    const clearing = index.clear();
    // Building from the start, with nothing read yet, while the store is let go of.
    expect(index.state('t1')).toMatchObject({ kind: 'building', done: 0 });
    await clearing;
    await vi.waitFor(() => expect(background.read).toHaveLength(4));
    await vi.waitFor(() =>
      expect(index.state('t1')).toMatchObject({ kind: 'ready', partial: null }),
    );
    index.follow('t1', undefined);
    expect(index.state('t1')).toBe(undefined);
    expect(index.sides('t1', commitOf('head'))).toBe(undefined);
  });

  it('answers about what a view showed before too, and about nothing it never showed', async () => {
    const repo = fakeRepo({ commits });
    const { index } = setUp();
    const shows = (head: string): ViewInput => ({ ...ready(repo), new: commitOf(head) });
    const asked = (commit: string) => index.sides('t1', commitOf(commit))?.new.commit;
    index.follow('t1', { kind: 'waiting' });
    index.follow('t1', shows('head'));
    // Pushed to, and the local copy has yet to fetch it.
    index.follow('t1', { kind: 'waiting' });
    expect(asked('head')).toBe(commitOf('head'));
    expect(asked('base')).toBe(commitOf('head'));
    expect(asked('push')).toBeUndefined();
    index.follow('t1', shows('push'));
    expect(asked('head')).toBe(commitOf('head'));
    // The start of both is taken for that of what's shown now, as is a commit it doesn't know.
    expect(asked('base')).toBe(commitOf('push'));
    expect(asked('another')).toBe(commitOf('push'));
    for (let at = 0; at < 10; at++) index.follow('t1', shows(`push ${at}`));
    expect(asked('push')).toBe(commitOf('push'));
    expect(asked('head')).toBe(commitOf('push 9'));
    index.follow('t1', undefined);
    expect(asked('push')).toBeUndefined();
  });

  it('has clearing the cache fail when what it read can’t be let go of, and reads it again', async () => {
    const background = fakeBackground();
    const store = {
      ...memoryStore(),
      clear: () => Promise.reject(new Error('The disk is full.')),
    };
    const index = new CodeIndex({
      store,
      read: (files) => background.symbols(files),
      publish: () => undefined,
      log: () => undefined,
    });
    onTestFinished(() => index.stop());
    const clears: (() => void | Promise<void>)[] = [];
    const stop = index.clearedWith({
      onClear(clear) {
        clears.push(clear);
        return () => clears.splice(clears.indexOf(clear), 1);
      },
    });
    index.follow('t1', ready(fakeRepo({ commits })));
    await vi.waitFor(() => expect(index.state('t1')).toMatchObject({ kind: 'ready' }));
    await expect(clears[0]?.()).rejects.toThrow('The disk is full.');
    await vi.waitFor(() => expect(index.state('t1')).toMatchObject({ kind: 'ready' }));
    stop();
    expect(clears).toEqual([]);
  });

  it('says when it builds a tree that failed again, and builds it at once when asked', async () => {
    const repo = fakeRepo({ commits });
    const { index } = setUp();
    let opened = 0;
    const before = Date.now();
    // The first tree finds no local copy; the next, and any after, find it.
    index.follow('t1', {
      kind: 'ready',
      clone: () => (opened++ === 0 ? undefined : Promise.resolve(repo)),
      new: commitOf('head'),
      old: commitOf('base'),
      offline: false,
    });
    await vi.waitFor(() => expect(index.state('t1')).toMatchObject({ kind: 'failed' }));
    const failed = index.state('t1');
    expect(failed).toMatchObject({ message: 'The pull request’s local copy isn’t open.' });
    const retryAt = failed?.kind === 'failed' ? failed.retryAt : null;
    expect(retryAt).toBeGreaterThanOrEqual(before + 5_000);
    // "Try now": built again before the wait ends.
    index.retryNow('t1');
    await vi.waitFor(() =>
      expect(index.state('t1')).toMatchObject({ kind: 'ready', partial: null }),
    );
  });

  it('leaves a tree with more files than git lists partial, and reads the other side', async () => {
    const repo = fakeRepo({ commits, unlisted: ['head'] });
    const { background, index } = setUp();
    index.follow('t1', ready(repo));
    await vi.waitFor(() =>
      expect(index.state('t1')).toMatchObject({
        kind: 'ready',
        partial: { indexed: 1, total: 1, why: ['listing'] },
      }),
    );
    expect(background.read).toEqual([PARSE]);
  });
});

describe('what a code index covers', () => {
  it('counts the files read in each language by its name, most first, then by name', () => {
    expect(
      languagesOf(
        new Map([
          ['typescript', 2],
          ['tsx', 1],
          ['python', 1],
          ['csharp', 1],
        ]),
      ),
    ).toEqual([
      { name: 'TypeScript', files: 2 },
      { name: 'C#', files: 1 },
      { name: 'Python', files: 1 },
      { name: 'TSX', files: 1 },
    ]);
    expect(languagesOf(new Map())).toEqual([]);
  });
});
