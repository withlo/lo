import { diffText, type FileDiff } from '@lo/diff';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { DiffState, FileText, FileVersions, Source, Start } from '../contract.ts';
import { type FileJob, type FileResult, JOB_LINES, patchReach } from '../jobs.ts';
import { IpcError } from '../../../ipc/contract.ts';
import { COLORS_LATE, Loader, problemSays, type LoaderWork, type Sink } from './loader.ts';

const HEAD = 'a'.repeat(40);
const NEXT = 'b'.repeat(40);
const LATER = 'e'.repeat(40);

function versions(path: string, start: Start = 'shown', size = 10): FileVersions {
  return {
    path: { text: path },
    previous: null,
    change: 'modified',
    additions: 1,
    deletions: 1,
    old: { blob: 'c'.repeat(40), size },
    new: { blob: 'd'.repeat(40), size },
    start,
    generated: null,
    large: start === 'large' ? 'large' : null,
    submodule: null,
    reach: 0,
    conflicted: false,
    since: null,
  };
}

/** `file`, showing from revision `label`, where it was viewed. */
function viewedAt(file: FileVersions, label: string): FileVersions {
  return { ...file, since: { label, why: 'viewed' } };
}

function state(
  files: FileVersions[] | null,
  from: Source | null = 'local',
  at = HEAD,
  comparison: string | null = null,
  since: string | null = null,
  compareFrom: string | null = null,
): DiffState {
  return {
    id: 't1',
    at,
    comparison,
    compareFrom,
    since,
    waiting: null,
    from,
    files,
    start: null,
    partial: false,
    uncompared: false,
    problem: null,
  };
}

/** Work answered at once: each file's texts are its path's, before and after. */
function work(order: readonly string[] = []) {
  const asked: {
    texts: number[][];
    jobs: { files: FileJob[]; whitespace: boolean; highlight: boolean; budget: number }[];
  } = {
    texts: [],
    jobs: [],
  };
  let listed: readonly FileVersions[] = [];
  const failing = new Set<string>();
  const done: LoaderWork = {
    texts({ files }) {
      asked.texts.push(files);
      return Promise.resolve(
        files.map((place): FileText => {
          const path = listed[place]?.path.text ?? '?';
          if (failing.has(path)) return { kind: 'missing', why: 'gone' };
          return { kind: 'texts', old: `${path}\nold\n`, new: `${path}\nnew\n` };
        }),
      );
    },
    files(input) {
      asked.jobs.push(input);
      return Promise.resolve(
        input.files.map((file): FileResult => {
          if (file.kind === 'patch') throw new Error('no patches here');
          const old = file.old ?? '';
          const added = file.new ?? '';
          const base = input.whitespace ? old : added;
          return {
            ok: true,
            diff: diffText(base, added),
            tokens: {},
            changes: { deleted: [{ start: 2, text: 'old' }], added: [{ start: 2, text: 'new' }] },
          };
        }),
      );
    },
    moves: ({ files }) =>
      Promise.resolve(
        files.length < 2
          ? []
          : [
              {
                from: { file: 0, path: '', first: 2, last: 2 },
                to: { file: 1, path: '', first: 2, last: 2 },
                edits: [],
                words: { old: [], new: [] },
              },
            ],
      ),
    highlight: ({ files }) =>
      Promise.resolve(files.map(() => ({ new: Uint32Array.from([0, 1, 1]) }))),
    order: () => order,
    writing: () => false,
    log: () => undefined,
  };
  return {
    done,
    asked,
    list: (files: readonly FileVersions[]) => {
      listed = files;
    },
    failing,
  };
}

/** The whole numbers from `first` to `last`. */
function range(first: number, last: number): number[] {
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

/** `count` things in runs of `size`, the last one shorter: the runs' lengths. */
function chunks(count: number, size: number): number[] {
  return Array.from({ length: Math.ceil(count / size) }, (_, index) =>
    Math.min(size, count - index * size),
  );
}

/** What `loader`'s view hears, in order, the file `near` at the top of its screen. */
function sink(loader: Loader, near = 'd0') {
  const heard: string[] = [];
  const made: Sink = {
    near: () => near,
    lines: (id) => heard.push(`lines ${id} ${loader.shown(id)?.from ?? 'none'}`),
    diff: (id: string, _diff: FileDiff) => heard.push(`diff ${id}`),
    failed: (id: string) => heard.push(`failed ${id}`),
    moves: (moves) => heard.push(`moves ${moves.length}`),
    // Highlighting comes as it does: the tests here don't count it.
    tokens: () => undefined,
  };
  return { made, heard };
}

/** A loader of 14 files, which has the first screen's 12, and the last two once they're let `come`. */
function firstsIn(): { loader: Loader; come: () => void } {
  const files = Array.from({ length: 14 }, (_, index) => versions(`f${index}.ts`));
  const { done, list } = work();
  list(files);
  const rest = Promise.withResolvers<void>();
  const loader = new Loader({
    ...done,
    async files(input, signal) {
      if (input.highlight) await rest.promise;
      return done.files(input, signal);
    },
  });
  loader.setWhitespace(true);
  loader.take(state(files));
  return { loader, come: () => rest.resolve() };
}

/**
 * A loader whose view, `heard`, stays on 14 files and a large one at HEAD as `next` comes, the
 * last two of the 14 still on their way. Each read of texts is noted by its head and how many
 * files it's of, and `come` lets those of HEAD after its first screen in.
 */
async function heldAt(next: DiffState) {
  const files = [
    ...Array.from({ length: 14 }, (_, index) => versions(`f${index}.ts`)),
    versions('huge.ts', 'large'),
  ];
  const { done, list } = work();
  list(files);
  const reads: string[] = [];
  let come: (() => void) | undefined;
  const loader = new Loader({
    ...done,
    async texts(input) {
      reads.push(`${input.at === HEAD ? 'was' : 'next'} ${input.files.length}`);
      if (input.at === HEAD && reads.length > 1) {
        await new Promise<void>((resolve) => {
          come = resolve;
        });
      }
      return done.texts(input);
    },
  });
  loader.setWhitespace(true);
  loader.take(state(files));
  await settle(loader);
  const letGo = loader.attach(sink(loader).made);
  loader.take(next);
  letGo();
  const copy = loader.held();
  if (!copy) throw new Error('nothing was drawn');
  const { made, heard } = sink(copy);
  copy.attach(made);
  return { files, loader, copy, heard, reads, come: () => come?.() };
}

/** What of `heard`, as {@link sink} notes it, is of a file's lines. */
function linesIn(heard: readonly string[]): string[] {
  return heard.filter((line) => line.startsWith('lines'));
}

async function settle(loader: Loader): Promise<void> {
  for (let round = 0; round < 20; round++) await new Promise((resolve) => setTimeout(resolve, 0));
  void loader;
}

describe('a tab’s diff in the window', () => {
  it('loads the files that show their lines in the left panel’s order, and is ready once they’re in', async () => {
    const files = [
      versions('a.ts'),
      versions('b.ts'),
      versions('big.txt', 'large'),
      versions('c.png', 'binary'),
    ];
    const { done, asked, list } = work(['b.ts', 'big.txt', 'a.ts', 'c.png']);
    list(files);
    const loader = new Loader(done);
    loader.take(state(files));
    // Nothing loads until the view says whether whitespace shows.
    await settle(loader);
    expect(asked.texts).toEqual([]);

    loader.setWhitespace(true);
    await settle(loader);

    expect(asked.texts).toEqual([[1, 0]]);
    const { ready, progress } = loader.snapshot();
    expect(progress).toEqual({ done: 2, of: 2 });
    expect(ready?.entries.map((entry) => entry.id)).toEqual(['d0', 'd1', 'd2', 'd3']);
    expect(loader.shown('d0')?.lines.new).toEqual(['a.ts', 'new']);
    expect(loader.shown('d2')).toBe(undefined);
    expect(loader.moves()).toEqual([
      expect.objectContaining({ from: expect.objectContaining({ file: 'd0' }) }),
    ]);
  });

  it('tries each file of a batch that failed whole on its own, so one can’t sink the rest', async () => {
    const files = [versions('a.ts'), versions('huge.ts'), versions('c.ts')];
    const { done, list } = work();
    list(files);
    const sizes: number[] = [];
    const loader = new Loader({
      ...done,
      files: (input) => {
        sizes.push(input.files.length);
        // A batch with the huge file runs out of memory, as the job would.
        return input.files.some((file) => file.path === 'huge.ts')
          ? Promise.reject(new Error('huge.ts ran out of memory'))
          : done.files(input, new AbortController().signal);
      },
    });
    loader.setWhitespace(true);
    loader.take(state(files));
    await settle(loader);

    expect(sizes).toEqual([3, 1, 1, 1]);
    expect(loader.shown('d0')).toBeDefined();
    expect(loader.shown('d2')).toBeDefined();
    // What was said, with no reason: its cause isn't known.
    expect(loader.failure('d1')).toEqual({ details: 'huge.ts ran out of memory' });
    expect(loader.snapshot().ready).toBeDefined();
  });

  it('finds no moves in generated files', async () => {
    const lock = { ...versions('pnpm-lock.yaml'), generated: 'lockfile' as const };
    const files = [versions('a.ts'), lock];
    const { done, list } = work();
    list(files);
    let asked: unknown;
    const loader = new Loader({
      ...done,
      moves: (input) => {
        asked = input;
        return done.moves(input, new AbortController().signal);
      },
    });
    loader.setWhitespace(true);
    loader.take(state(files));
    await settle(loader);

    expect(asked).toEqual({
      files: [
        expect.objectContaining({ added: [{ start: 2, text: 'new' }] }),
        { deleted: [], added: [] },
      ],
    });
  });

  it('cancels the jobs under way when the tab closes, and when a new head starts again', async () => {
    const files = [versions('a.ts')];
    const { done, list } = work();
    list(files);
    const signals: AbortSignal[] = [];
    const loader = new Loader({
      ...done,
      files: (_input, signal) => {
        signals.push(signal);
        // Never answers: it's still running.
        return new Promise(() => undefined);
      },
    });
    loader.setWhitespace(true);
    loader.take(state(files));
    await settle(loader);
    loader.take(state(files, 'local', NEXT));
    await settle(loader);
    expect(signals.map((signal) => signal.aborted)).toEqual([true, false]);

    loader.stop();
    expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);
  });

  it('is ready once the files of the first screen are in, colors those next, and loads the rest with theirs', async () => {
    const files = Array.from({ length: 60 }, (_, index) => versions(`f${index}.ts`));
    const { done, asked, list } = work();
    list(files);
    const rest = Promise.withResolvers<void>();
    const highlighted: number[] = [];
    const loader = new Loader({
      ...done,
      async files(input, signal) {
        if (input.highlight) await rest.promise;
        return done.files(input, signal);
      },
      highlight: (input, signal) => {
        highlighted.push(input.files.length);
        return done.highlight(input, signal);
      },
    });
    loader.setWhitespace(true);
    loader.take(state(files));
    await settle(loader);

    expect(asked.texts).toEqual([range(0, 11), range(12, 59)]);
    const { ready, progress } = loader.snapshot();
    expect(ready?.entries).toHaveLength(60);
    expect(progress).toEqual({ done: 12, of: 60 });
    // The moves between them came with them.
    expect(loader.moves()).toHaveLength(1);
    expect(highlighted).toEqual([12]);
    expect(loader.shown('d11')?.tokens.new).toEqual(Uint32Array.from([0, 1, 1]));

    const { made, heard } = sink(loader);
    loader.attach(made);
    rest.resolve();
    await settle(loader);
    expect(loader.snapshot().progress).toEqual({ done: 60, of: 60 });
    expect(heard.filter((each) => each.startsWith('lines'))).toEqual(
      range(12, 59).map((place) => `lines d${place} local`),
    );
    expect(heard).toContain('moves 1');
  });

  it('loads from where the reader comes to outward, and then from where they are, those below first, with one they asked for', async () => {
    const files = Array.from({ length: 100 }, (_, index) => versions(`f${index}.ts`));
    const { done, asked, list } = work();
    list(files);
    const loader = new Loader(done);
    // The file at the top of the screen, and the cursor's, far above it, as this list has them, and
    // once it's drawn, one they asked for.
    loader.comesTo((entries, drawn) =>
      (drawn ? ['f90.ts'] : ['f30.ts', 'f5.ts']).flatMap(
        (key) => entries.find((entry) => entry.key === key)?.id ?? [],
      ),
    );
    loader.setWhitespace(true);
    loader.subscribe(() => {
      if (loader.snapshot().ready) loader.attach(sink(loader, 'd70').made);
    });
    loader.take(state(files));
    await settle(loader);

    // Twice as far below the first as above it.
    expect(asked.texts[0]?.toSorted((a, b) => a - b)).toEqual([5, ...range(27, 37)]);
    expect(asked.texts[1]?.slice(0, 6)).toEqual([70, 90, 71, 69, 72, 73]);
    expect(asked.texts.flat().toSorted((a, b) => a - b)).toEqual(range(0, 99));
  });

  it('goes on from the local copy as its files replace GitHub’s, with those that have no lines yet first', async () => {
    const files = Array.from({ length: 16 }, (_, index) => versions(`f${index}.ts`));
    const { done, asked, list } = work();
    list(files);
    const loader: Loader = new Loader({
      ...done,
      // GitHub's never come past the first screen's.
      files: (input, signal) =>
        input.highlight && loader.snapshot().ready?.from === 'github'
          ? new Promise(() => undefined)
          : done.files(input, signal),
    });
    loader.setWhitespace(true);
    loader.take(state(files, 'github'));
    await settle(loader);
    expect(loader.snapshot()).toMatchObject({ ready: { from: 'github' }, progress: { done: 12 } });
    const { made, heard } = sink(loader);
    loader.attach(made);
    asked.texts.length = 0;

    loader.take(state(files, 'local'));
    await settle(loader);
    // The one the reader is at, then the others.
    expect(asked.texts).toEqual([[0, ...range(12, 15), ...range(1, 11)]]);
    expect(heard.filter((each) => each.startsWith('lines'))).toHaveLength(16);
    expect(loader.snapshot().progress).toEqual({ done: 16, of: 16 });
  });

  it('loads what the list before hadn’t got to, as well as what changed, from a new list of the same files', async () => {
    const files = Array.from({ length: 16 }, (_, index) => versions(`f${index}.ts`));
    const { done, asked, list } = work();
    list(files);
    let answers = false;
    const loader = new Loader({
      ...done,
      files: (input, signal) =>
        input.highlight && !answers ? new Promise(() => undefined) : done.files(input, signal),
    });
    loader.setWhitespace(true);
    loader.take(state(files));
    await settle(loader);
    asked.texts.length = 0;
    answers = true;

    // f3.ts shows from where it was viewed now.
    const next = files.map((each, place) => (place === 3 ? viewedAt(each, 'r1') : each));
    list(next);
    loader.take(state(next, 'local', HEAD, null, 'since:1'));
    await settle(loader);
    expect(asked.texts).toEqual([[...range(12, 15), 3]]);
  });

  it('loads what a list between had begun on, though the one after it has it the same', async () => {
    const files = [versions('a.ts'), versions('x.ts'), versions('y.ts')];
    const { done, asked, list } = work();
    list(files);
    let answers = true;
    const loader = new Loader({
      ...done,
      files: (input, signal) =>
        answers ? done.files(input, signal) : new Promise(() => undefined),
    });
    loader.setWhitespace(true);
    loader.take(state(files));
    await settle(loader);
    const { made, heard } = sink(loader);
    loader.attach(made);

    // x.ts shows from where it was viewed now, and y.ts does before the lines of x.ts are in.
    const second = [files[0]!, viewedAt(files[1]!, 'r1'), files[2]!];
    answers = false;
    list(second);
    loader.take(state(second, 'local', HEAD, null, 'since:1'));
    await settle(loader);
    const third = [files[0]!, viewedAt(files[1]!, 'r1'), viewedAt(files[2]!, 'r2')];
    answers = true;
    asked.texts.length = 0;
    list(third);
    loader.take(state(third, 'local', HEAD, null, 'since:2'));
    await settle(loader);

    expect(asked.texts).toEqual([[1, 2]]);
    expect(heard.filter((each) => each.startsWith('lines'))).toEqual([
      'lines d1 local',
      'lines d2 local',
    ]);
    // The lines say which files they're of, and so what their headers may say.
    expect(['d0', 'd1', 'd2'].map((id) => loader.shown(id)?.versions.since?.label)).toEqual([
      undefined,
      'r1',
      'r2',
    ]);
    expect(loader.snapshot().progress).toEqual({ done: 3, of: 3 });
  });

  it('tells the view that hears it now, though the one before it goes only then', async () => {
    const { loader, come } = firstsIn();
    await settle(loader);
    const [first, second] = [sink(loader), sink(loader)];
    const detach = loader.attach(first.made);
    const detachSecond = loader.attach(second.made);
    detach();
    come();
    await settle(loader);
    expect(first.heard).toEqual([]);
    expect(second.heard).toContain('lines d12 local');
    expect(second.heard).toContain('lines d13 local');

    second.heard.length = 0;
    detachSecond();
    loader.setWhitespace(false);
    await settle(loader);
    expect(second.heard).toEqual([]);
  });

  it('may find more moved code until its last files are in', async () => {
    const { loader, come } = firstsIn();
    await settle(loader);
    expect(loader.snapshot().ready).toBeDefined();
    expect(loader.findsMoves()).toBe(true);
    come();
    await settle(loader);
    expect(loader.findsMoves()).toBe(false);
  });

  it('gives the same id to a path in every list of the tab, and none to one it hasn’t seen', () => {
    const { done } = work();
    const loader = new Loader(done);
    expect(loader.ids.of('x.ts')).toBe('d0');
    expect(loader.ids.of('y.ts')).toBe('d1');
    expect(loader.ids.of('x.ts')).toBe('d0');
    expect(loader.ids.keyOf('d1')).toBe('y.ts');
    expect(loader.ids.find('z.ts')).toBe(undefined);
  });

  it('keeps out GitHub’s files past a million lines between them, counting in the panel’s order', async () => {
    // Main lists z.ts first; the panel lists a.ts and b.ts first. Each draws 400,000 lines.
    const files = ['z.ts', 'a.ts', 'b.ts'].map((path) => ({
      ...versions(path),
      reach: 400_000,
    }));
    const { done, asked, list } = work(['a.ts', 'b.ts', 'z.ts']);
    list(files);
    const loader = new Loader({
      ...done,
      texts: ({ files: places }) => {
        asked.texts.push(places);
        return Promise.resolve(
          places.map(() => ({ kind: 'texts' as const, old: 'x\n', new: 'y\n' })),
        );
      },
    });
    loader.setWhitespace(true);
    loader.take(state(files, 'github'));
    await settle(loader);

    const starts = loader
      .snapshot()
      .ready?.entries.map((entry) => [entry.versions.path.text, entry.versions.start]);
    expect(starts).toEqual([
      ['z.ts', 'large'],
      ['a.ts', 'shown'],
      ['b.ts', 'shown'],
    ]);
    expect(asked.texts.flat().toSorted((a, b) => a - b)).toEqual([1, 2]);
  });

  it('splits a batch whose patches reach far between them over several jobs', async () => {
    // Files whose hunks end near line 99,000, each drawn with its placeholders.
    const files = Array.from({ length: 6 }, (_, index) => versions(`f${index}.ts`));
    const near = '@@ -98990,10 +98990,10 @@\n-a\n+b\n c';
    const { done, asked, list } = work();
    list(files);
    const loader = new Loader({
      ...done,
      texts: ({ files: places }) =>
        Promise.resolve(places.map(() => ({ kind: 'patch' as const, patch: near }))),
      files: (input) => {
        asked.jobs.push(input);
        return Promise.resolve(
          input.files.map(() => ({
            ok: true as const,
            lines: { old: ['a'], new: ['b'] },
            diff: diffText('a\n', 'b\n'),
            tokens: {},
            changes: { deleted: [], added: [] },
          })),
        );
      },
    });
    loader.setWhitespace(true);
    loader.take(state(files, 'github'));
    await settle(loader);

    expect(loader.snapshot().ready?.from).toBe('github');
    const reach = patchReach(near);
    expect(asked.jobs.map((job) => job.files.length)).toEqual(
      chunks(6, Math.floor(JOB_LINES / reach)),
    );
    for (const job of asked.jobs) expect(job.files.length * reach).toBeLessThanOrEqual(JOB_LINES);
  });

  it('takes the local copy’s files in place of GitHub’s when they’re the same, a file at a time', async () => {
    const files = [versions('a.ts'), versions('b.ts')];
    const { done, list } = work();
    list(files);
    const loader = new Loader({
      ...done,
      texts: ({ from, files: places }) =>
        from === 'github'
          ? Promise.resolve(places.map(() => ({ kind: 'texts' as const, old: 'x\n', new: 'y\n' })))
          : done.texts({
              at: HEAD,
              comparison: null,
              compareFrom: null,
              start: null,
              since: null,
              from,
              files: places,
            }),
    });
    loader.setWhitespace(true);
    loader.take(state(files, 'github'));
    await settle(loader);
    const github = loader.snapshot().ready;
    expect(github?.from).toBe('github');
    const { made, heard } = sink(loader);
    loader.attach(made);

    loader.take(state(files, 'local'));
    await settle(loader);

    expect(loader.snapshot().ready?.from).toBe('local');
    expect(loader.snapshot().ready?.entries.map((entry) => entry.id)).toEqual(
      github?.entries.map((entry) => entry.id),
    );
    expect(heard).toEqual(['lines d0 local', 'lines d1 local', 'moves 1']);
  });

  it('says what GitHub said of the files drawn: that it couldn’t compare them, only until the local copy’s replace them', async () => {
    const files = [versions('a.ts'), versions('b.ts')];
    const { done, list } = work();
    list(files);
    const loader = new Loader(done);
    loader.setWhitespace(true);
    // Main keeps saying GitHub couldn't compare it, and that it listed only some files, after the
    // local copy's files replace GitHub's.
    const said = (from: Source) => ({
      ...state(files, from, HEAD, null, null, 'c'.repeat(40)),
      uncompared: true,
      partial: from === 'github',
    });
    loader.take(said('github'));
    expect(loader.snapshot().ready).toBeUndefined();
    await settle(loader);
    expect(loader.snapshot().ready).toMatchObject({
      from: 'github',
      uncompared: true,
      partial: true,
    });

    loader.take(said('local'));
    await settle(loader);
    expect(loader.snapshot().state?.uncompared).toBe(true);
    expect(loader.snapshot().ready).toMatchObject({
      from: 'local',
      uncompared: false,
      partial: false,
    });
  });

  it('takes files that come to show from where they left off in place, loading only those again', async () => {
    const files = [versions('a.ts'), versions('b.ts'), versions('c.ts')];
    const { done, list, asked } = work();
    list(files);
    const loader = new Loader(done);
    loader.setWhitespace(true);
    loader.take(state(files, 'local'));
    await settle(loader);
    const drawn = loader.snapshot().ready;
    const { made, heard } = sink(loader);
    loader.attach(made);
    asked.texts.length = 0;

    // b.ts now shows since r1: its old side is another blob, and it says where it shows from.
    const since = [
      versions('a.ts'),
      {
        ...versions('b.ts'),
        old: { blob: 'e'.repeat(40), size: 10 },
        since: { label: 'r1', why: 'viewed' as const },
      },
      versions('c.ts'),
    ];
    list(since);
    loader.take(state(since, 'local', HEAD, null, 'since:1'));
    await settle(loader);

    expect(asked.texts).toEqual([[1]]);
    expect(heard).toEqual(['lines d1 local', 'moves 1']);
    // The same files, drawn in place.
    const ready = loader.snapshot().ready;
    expect(ready?.entries.map((entry) => entry.id)).toEqual(
      drawn?.entries.map((entry) => entry.id),
    );
    expect(ready?.entries[1]?.versions.since).toEqual({ label: 'r1', why: 'viewed' });
  });

  it('takes the local copy’s files in place even where they start out otherwise, loading the lines the view shows', async () => {
    const github = [versions('a.ts'), versions('gen.ts'), versions('big.txt', 'large')];
    const local = [
      versions('a.ts'),
      { ...versions('gen.ts', 'collapsed'), generated: 'attribute' as const },
      // Large by its size, which GitHub's list doesn't say.
      versions('big.txt', 'large'),
    ];
    const { done, list } = work();
    const loader = new Loader(done);
    loader.setWhitespace(true);
    list(github);
    loader.take(state(github, 'github'));
    await settle(loader);
    const drawn = loader.snapshot().ready;
    const { made, heard } = sink(loader);
    loader.attach(made);

    list(local);
    loader.take(state(local, 'local'));
    await settle(loader);

    // The same view, which hears of each file it shows the lines of.
    expect(loader.snapshot().ready?.from).toBe('local');
    expect(loader.snapshot().ready?.entries.map((entry) => entry.id)).toEqual(
      drawn?.entries.map((entry) => entry.id),
    );
    expect(heard.filter((line) => line.startsWith('lines'))).toEqual([
      'lines d0 local',
      'lines d1 local',
    ]);
  });

  it('keeps GitHub’s files drawn until the first of the local copy’s other files are in', async () => {
    const githubFiles = [versions('a.ts'), versions('b.ts')];
    const localFiles = [versions('a.ts'), versions('b.ts'), versions('c.ts')];
    const { done, list } = work();
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const loader = new Loader({
      ...done,
      async texts(input) {
        if (input.from === 'local') await held;
        return done.texts(input);
      },
    });
    loader.setWhitespace(true);
    list(githubFiles);
    loader.take(state(githubFiles, 'github'));
    await settle(loader);
    const { made, heard } = sink(loader);
    loader.attach(made);

    list(localFiles);
    loader.take(state(localFiles, 'local'));
    await settle(loader);
    expect(loader.snapshot().ready?.from).toBe('github');

    release?.();
    await settle(loader);
    expect(loader.snapshot().ready?.from).toBe('local');
    expect(loader.snapshot().ready?.entries).toHaveLength(3);
    // The view drawn from GitHub's files hears none of it: a new one is drawn.
    expect(heard.filter((line) => line.startsWith('lines'))).toEqual([]);
  });

  it('starts again at a new head', async () => {
    const files = [versions('a.ts')];
    const { done, list } = work();
    list(files);
    const loader = new Loader(done);
    loader.setWhitespace(true);
    loader.take(state(files));
    await settle(loader);
    loader.take(state(null, null, NEXT));

    expect(loader.snapshot().ready).toBe(undefined);
    expect(loader.shown('d0')).toBe(undefined);
  });

  it('keeps what was ready at the last head for its view to stay, and once that’s gone lets it go', async () => {
    const files = [versions('a.ts')];
    const { done, list } = work();
    list(files);
    const loader = new Loader(done);
    loader.setWhitespace(true);
    loader.take(state(files));
    await settle(loader);
    const drawn = loader.snapshot().ready;
    const lines = loader.shown('d0');
    const was = loader.snapshot().state;
    expect(lines).toBeDefined();

    // A newer push: nothing's ready yet, and what was stays, for the view drawn of it.
    list([...files, versions('b.ts')]);
    loader.take(state(null, null, NEXT));
    expect(loader.snapshot()).toMatchObject({ ready: undefined, held: drawn });
    // A copy of it to go on with, or draw again, which has its lines worked out.
    const copy = loader.held();
    expect(copy?.snapshot()).toMatchObject({ ready: drawn, state: was });
    expect(copy?.shown('d0')).toBe(lines);
    expect(copy?.ids).toBe(loader.ids);

    // Once the next is ready, with no view of it on screen, it goes.
    loader.take(state([...files, versions('b.ts')], 'local', NEXT));
    await settle(loader);
    expect(loader.snapshot().ready?.at).toBe(NEXT);
    expect(loader.snapshot().held).toBeUndefined();
    expect(loader.held()).toBeUndefined();
  });

  it('keeps what a view on screen shows until the next is drawn, whatever comes after that', async () => {
    const files = [versions('a.ts')];
    const { done, list } = work();
    list(files);
    const loader = new Loader(done);
    loader.setWhitespace(true);
    loader.take(state(files));
    await settle(loader);
    const drawn = loader.snapshot().ready;
    const letGo = loader.attach(sink(loader).made);

    loader.take(state(files, 'local', NEXT));
    const copy = loader.held();
    letGo();
    const { made, heard } = sink(loader);
    copy?.attach(made);
    await settle(loader);
    // Ready, and waiting: the view on screen is still of what was, and hears nothing of this.
    expect(loader.snapshot()).toMatchObject({ ready: { at: NEXT }, held: drawn });
    expect(loader.held()).toBe(copy);
    expect(heard).toEqual([]);

    // Another push meanwhile takes the place of the one that waited, not of what's on screen.
    loader.take(state(files, 'local', LATER));
    await settle(loader);
    expect(loader.snapshot()).toMatchObject({ ready: { at: LATER }, held: drawn });

    loader.attach(sink(loader).made);
    expect(loader.snapshot().held).toBeUndefined();
    expect(loader.held()).toBeUndefined();
  });

  it('waits for the colors of the next one’s first files with a view on screen, and not for long', async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const files = [versions('a.ts')];
    const { done, list } = work();
    list(files);
    let colors = Promise.withResolvers<void>();
    const loader = new Loader({
      ...done,
      async highlight(input, signal) {
        await colors.promise;
        return done.highlight(input, signal);
      },
    });
    loader.setWhitespace(true);
    loader.take(state(files));
    await vi.advanceTimersByTimeAsync(0);
    // With nothing on screen, it's there without them.
    expect(loader.snapshot().ready?.at).toBe(HEAD);
    expect(loader.shown('d0')?.tokens.new).toBeUndefined();
    colors.resolve();
    loader.attach(sink(loader).made);

    colors = Promise.withResolvers();
    loader.take(state(files, 'local', NEXT));
    await vi.advanceTimersByTimeAsync(COLORS_LATE - 1);
    expect(loader.snapshot().ready).toBeUndefined();
    colors.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(loader.snapshot().ready?.at).toBe(NEXT);
    expect(loader.shown('d0')?.tokens.new).toBeDefined();
    loader.attach(sink(loader).made);

    colors = Promise.withResolvers();
    loader.take(state(files, 'local', LATER));
    await vi.advanceTimersByTimeAsync(COLORS_LATE);
    expect(loader.snapshot().ready?.at).toBe(LATER);
    expect(loader.shown('d0')?.tokens.new).toBeUndefined();
    colors.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(loader.shown('d0')?.tokens.new).toBeDefined();
  });

  describe('while its view stays on what was', () => {
    it('loads the large file its reader asks for', async () => {
      const { loader, copy, heard, come } = await heldAt(state([versions('f0.ts')], 'local', NEXT));
      await settle(loader);
      come();
      await settle(loader);
      heard.length = 0;

      copy.load('d14');
      expect(copy.awaits('d14')).toBe(true);
      await settle(loader);
      come();
      await settle(loader);
      expect(linesIn(heard)).toEqual(['lines d14 local']);
      expect(copy.awaits('d14')).toBe(false);
      // The next has files of its own.
      expect(loader.awaits('d14')).toBe(false);
    });

    it('goes on with the files on their way once the next has its first', async () => {
      const next = Array.from({ length: 13 }, (_, index) => versions(`f${index}.ts`));
      const { loader, copy, heard, reads, come } = await heldAt(state(next, 'local', NEXT));
      await settle(loader);
      expect(reads).toEqual(['was 12', 'was 2', 'next 12', 'was 2', 'next 1']);
      expect([loader, copy].map((each) => each.awaits('d13'))).toEqual([false, true]);

      come();
      await settle(loader);
      expect(linesIn(heard)).toEqual(['lines d12 local', 'lines d13 local']);
      expect(copy.awaits('d13')).toBe(false);
    });

    it('goes on at once while the next has no files listed, and stops for its first', async () => {
      const { files, loader, copy, heard, reads, come } = await heldAt(state(null, null, NEXT));
      await settle(loader);
      expect(reads).toEqual(['was 12', 'was 2', 'was 2']);
      // One the reader asks for goes on after the next's first too.
      copy.load('d14');
      loader.take(state(files.slice(0, 1), 'local', NEXT));
      await settle(loader);
      expect(reads.slice(3)).toEqual(['was 1', 'next 1', 'was 3']);
      expect(heard).toEqual([]);

      come();
      await settle(loader);
      expect(linesIn(heard)).toEqual(['lines d12 local', 'lines d13 local', 'lines d14 local']);
    });

    it('has the next load the large file asked for before its files are listed', async () => {
      const { files, loader, copy } = await heldAt(state(null, null, NEXT));
      copy.load('d14');
      loader.take(state(files, 'local', NEXT));
      expect(loader.awaits('d14')).toBe(true);
    });

    it('stops once the next is drawn', async () => {
      const { loader, heard, reads, come } = await heldAt(
        state([versions('f0.ts')], 'local', NEXT),
      );
      await settle(loader);
      expect(reads.at(-1)).toBe('was 2');
      loader.attach(sink(loader).made);
      come();
      await settle(loader);
      expect(heard).toEqual([]);
    });
  });

  it('says which files’ lines are on their way', async () => {
    const { done, list } = work();
    const files = [versions('a.ts'), versions('b.ts', 'large'), versions('c.ts')];
    list(files);
    let release: (() => void) | undefined;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const loader = new Loader({
      ...done,
      async texts(input) {
        await wait;
        return done.texts(input);
      },
    });
    loader.setWhitespace(true);
    loader.take(state(files));
    expect(['d0', 'd1', 'd2', 'd9'].map((id) => loader.awaits(id))).toEqual([
      true,
      false,
      true,
      false,
    ]);
    release?.();
    await settle(loader);
    expect(loader.awaits('d0')).toBe(false);
  });

  it('starts again, never in place, when a stack’s layer is compared with another commit', async () => {
    const files = [versions('a.ts')];
    const { done, list, asked } = work();
    list(files);
    const loader = new Loader(done);
    loader.setWhitespace(true);
    loader.take(state(files));
    await settle(loader);
    const { made, heard } = sink(loader);
    loader.attach(made);
    asked.texts.length = 0;

    // The same file at the same head, from where it meets the layer below.
    const from = 'e'.repeat(40);
    loader.take(state(files, 'local', HEAD, null, null, from));
    expect(loader.snapshot().ready).toBe(undefined);
    await settle(loader);

    expect(asked.texts).toEqual([[0]]);
    expect(loader.snapshot().ready?.compareFrom).toBe(from);
    // No file's lines went into the view drawn before.
    expect(heard.filter((line) => line.startsWith('lines'))).toEqual([]);
  });

  it('starts again, never in place, when a head’s changes start elsewhere than they did', async () => {
    const [first, second] = ['e'.repeat(40), 'f'.repeat(40)];
    const files = [versions('a.ts'), versions('z.ts')];
    const { done, list } = work();
    list(files);
    const asked: { start: string | null; files: number[] }[] = [];
    const loader = new Loader({
      ...done,
      texts: (input) => {
        asked.push({ start: input.start, files: input.files });
        return done.texts(input);
      },
    });
    loader.setWhitespace(true);
    // GitHub's files, which don't say where they start, and then the local copy's in their place.
    loader.take(state(files, 'github'));
    await settle(loader);
    loader.take({ ...state(files), start: first });
    await settle(loader);
    const drawn = loader.snapshot().ready;
    // They say where they start, and are what was drawn first all the same.
    expect(drawn).toMatchObject({ from: 'local', start: first, first: null });
    const { made, heard } = sink(loader);
    loader.attach(made);

    // Main works the files out again from another start, and nothing of the last list is asked for.
    loader.take(state(null, null));
    expect(loader.snapshot()).toMatchObject({ ready: undefined, held: drawn });
    loader.load('d0');
    // The same file has another place in the next list.
    const next = [versions('a.ts'), versions('b.ts'), versions('z.ts')];
    list(next);
    loader.take({ ...state(next), start: second });
    expect(loader.snapshot()).toMatchObject({ ready: undefined, held: drawn });
    await settle(loader);

    expect(asked).toEqual([
      { start: null, files: [0, 1] },
      { start: first, files: [0, 1] },
      { start: second, files: [0, 1, 2] },
    ]);
    expect(loader.snapshot()).toMatchObject({
      ready: { start: second, first: second },
      held: drawn,
    });
    expect(loader.shown(loader.ids.of('z.ts'))?.lines.new).toEqual(['z.ts', 'new']);
    // No file's lines went into the view drawn before.
    expect(heard.filter((line) => line.startsWith('lines'))).toEqual([]);
  });

  it('starts again when it’s told of the next start’s files alone', async () => {
    const files = [versions('a.ts')];
    const { done, list } = work();
    list(files);
    const loader = new Loader(done);
    loader.setWhitespace(true);
    loader.take({ ...state(files), start: 'e'.repeat(40) });
    await settle(loader);
    const drawn = loader.snapshot().ready;

    loader.take({ ...state(files), start: 'f'.repeat(40) });
    expect(loader.snapshot()).toMatchObject({ ready: undefined, held: drawn });
    await settle(loader);
    expect(loader.snapshot().ready?.start).toBe('f'.repeat(40));
  });

  it('loads a large file when it’s asked for, and says when it can’t', async () => {
    const files = [versions('big.txt', 'large'), versions('gone.txt', 'large')];
    const { done, list, failing } = work();
    list(files);
    failing.add('gone.txt');
    const loader = new Loader(done);
    loader.setWhitespace(true);
    loader.take(state(files));
    await settle(loader);
    const { made, heard } = sink(loader);
    loader.attach(made);

    loader.load('d0');
    loader.load('d1');
    await settle(loader);

    expect(heard).toContain('lines d0 local');
    expect(heard).toContain('failed d1');
    // Main's own words for why, as it said them.
    expect(loader.failure('d1')).toEqual({ reason: undefined, details: 'gone' });
  });

  it('loads the large files the reader loaded in the next push too, and no others', async () => {
    const files = [versions('a.ts'), versions('big.txt', 'large'), versions('huge.txt', 'large')];
    const { done, list, asked } = work();
    list(files);
    const loader = new Loader(done);
    loader.setWhitespace(true);
    loader.take(state(files));
    await settle(loader);
    loader.load('d1');
    await settle(loader);
    asked.texts.length = 0;
    loader.take(state(files, 'local', NEXT));
    expect(loader.awaits('d1')).toBe(true);
    expect(loader.awaits('d2')).toBe(false);
    await settle(loader);
    expect(asked.texts.flat().toSorted((a, b) => a - b)).toEqual([0, 1]);
    expect(loader.shown('d1')).toBeDefined();
    // It has as long as when they loaded it, there and as whitespace is hidden.
    const given = asked.jobs.at(-1)!.budget;
    loader.setWhitespace(false);
    await settle(loader);
    expect(asked.jobs.slice(1).map(({ budget }) => budget)).toEqual([given, given, given]);
    expect(given).toBeGreaterThan(asked.jobs[0]!.budget);
  });

  it('loads a large file asked for, though a new list of the same files comes first', async () => {
    const files = [versions('a.ts'), versions('big.txt', 'large')];
    const { done, list } = work();
    list(files);
    let answers = true;
    const loader = new Loader({
      ...done,
      files: (input, signal) =>
        answers ? done.files(input, signal) : new Promise(() => undefined),
    });
    loader.setWhitespace(true);
    loader.take(state(files, 'github'));
    await settle(loader);
    const { made, heard } = sink(loader);
    loader.attach(made);

    answers = false;
    loader.load('d1');
    await settle(loader);
    expect(heard).toEqual([]);
    answers = true;
    loader.take(state(files, 'local'));
    await settle(loader);
    expect(heard).toContain('lines d1 local');
  });

  it('says main’s refusal of a read as the reason, in its own words', async () => {
    const files = [versions('big.txt', 'large')];
    const { done, list } = work();
    list(files);
    const refusing = new Loader({
      ...done,
      texts: () =>
        Promise.reject(new IpcError('tooLarge', 'That’s more text than Lo reads at once.')),
    });
    refusing.setWhitespace(true);
    refusing.take(state(files));
    await settle(refusing);
    refusing.attach(sink(refusing).made);

    refusing.load('d0');
    await settle(refusing);

    expect(refusing.failure('d0')).toEqual({ reason: 'That’s more text than Lo reads at once.' });
  });

  it('diffs the local copy’s files again when whitespace is hidden, keeping their lines', async () => {
    const files = [versions('a.ts')];
    const { done, asked, list } = work();
    list(files);
    const loader = new Loader(done);
    loader.setWhitespace(true);
    loader.take(state(files));
    await settle(loader);
    const { made, heard } = sink(loader);
    loader.attach(made);
    const before = loader.shown('d0');

    loader.setWhitespace(false);
    await settle(loader);

    expect(asked.jobs.at(-1)).toMatchObject({ whitespace: false, highlight: false });
    expect(heard).toEqual(['diff d0', 'moves 0']);
    expect(loader.shown('d0')?.lines).toBe(before?.lines);
    expect(loader.snapshot().whitespace).toBe(false);
  });

  it('diffs a file again that was being diffed as whitespace was hidden', async () => {
    const files = [versions('a.ts')];
    const { done, asked, list } = work();
    list(files);
    const slow = Promise.withResolvers<void>();
    const loader = new Loader({
      ...done,
      async files(input, signal) {
        const result = await done.files(input, signal);
        if (input.whitespace) await slow.promise;
        return result;
      },
    });
    loader.setWhitespace(true);
    loader.take(state(files));
    await settle(loader);
    loader.setWhitespace(false);
    slow.resolve();
    await settle(loader);

    expect(asked.jobs.map(({ whitespace }) => whitespace)).toEqual([true, false]);
    expect(loader.shown('d0')?.whitespace).toBe(false);
    expect(loader.snapshot().ready).toBeDefined();
  });
});

describe('what couldn’t be read, in words', () => {
  it('says a size over the local copy’s limit as the guide writes sizes', () => {
    const limit = 64 * 1024 * 1024;
    expect(problemSays({ kind: 'tooLarge', limit, fellBack: false })).toBe(
      'The changes are over the 64 MB limit.',
    );
    expect(problemSays({ kind: 'tooLarge', limit, fellBack: true })).toBe(
      'Changes over 64 MB · showing GitHub’s diff',
    );
    expect(problemSays({ kind: 'compare' })).toBe('Couldn’t compare the revisions');
  });
});
