import { diffText } from '@lo/diff';
import { describe, expect, it, vi } from 'vitest';

import { IpcError } from '../../../ipc/contract.ts';
import { fileKey, type TreePath } from '../../tree/contract.ts';
import type { FileVersions, Version, WholeText } from '../contract.ts';
import type * as Main from './main.ts';
import { nearby } from './carried.ts';
import {
  askedIn,
  changeAt,
  changedIn,
  nextReads,
  openedAt,
  type Opened,
  pathIn,
  type Read,
  readAgain,
  readOf,
  reads,
  readWhole,
  roughly,
  takeNext,
  versionOf,
  wholeFrom,
  type WholeWork,
  wholeWork,
} from './whole.ts';

/** What the background process was asked to compare. */
const jobs = vi.hoisted(() => ({ asked: [] as unknown[] }));

vi.mock('./main.ts', async (original) => ({
  ...(await original<typeof Main>()),
  diffJobs: () => ({
    files: (input: { files: { old: string; new: string }[] }) => {
      jobs.asked.push(input);
      return Promise.resolve(
        input.files.map((file) => ({ ok: true, diff: diffText(file.old, file.new), tokens: {} })),
      );
    },
  }),
}));

const HEAD = 'a'.repeat(40);
const PUSH = 'b'.repeat(40);

/** A changed file as main lists it. */
function changed(path: TreePath, change: FileVersions['change'], previous?: TreePath) {
  return {
    path,
    previous: previous ?? null,
    change,
    additions: 1,
    deletions: 1,
    old: null,
    new: null,
    start: 'shown',
    generated: null,
    large: null,
    submodule: null,
    reach: 0,
    conflicted: false,
    since: null,
  } satisfies FileVersions;
}

/** Work whose reads and highlighting the test answers, with what it was asked for and logged. */
function work() {
  const asked: { path: string; large: boolean }[] = [];
  const logged: unknown[] = [];
  const answers: ((text: WholeText | Error) => void)[] = [];
  const colors: ((tokens: Uint32Array | undefined) => void)[] = [];
  const compared: { was: readonly string[]; lines: readonly string[] }[] = [];
  const made: WholeWork = {
    whole: ({ path, large }) => {
      asked.push({ path: path.text, large });
      return new Promise((resolve, reject) => {
        answers.push((text) => (text instanceof Error ? reject(text) : resolve(text)));
      });
    },
    highlight: () => new Promise((resolve) => colors.push(resolve)),
    compare: (_path, was, lines) => {
      compared.push({ was, lines });
      const { changes } = diffText(was.join('\n'), lines.join('\n'));
      return new Promise((resolve) => colors.push((tokens) => resolve({ changes, tokens })));
    },
    log: (_message, error) => logged.push(error),
  };
  return { made, asked, logged, answers, colors, compared };
}

/** Lets what's waiting on resolved promises run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('a file read whole', () => {
  it('shows its lines, then their highlighting, and drops what an older read brings', async () => {
    const { made, asked, answers, colors } = work();
    const file = { key: 'src/a.ts', version: 'new' as const, path: { text: 'src/a.ts' } };
    readWhole('t1', file, HEAD, null, false, made);
    expect(reads.get('t1')).toMatchObject({
      key: 'src/a.ts',
      at: HEAD,
      content: { kind: 'reading' },
    });
    // Another file asked for before the first came: the first's text is dropped.
    readWhole('t1', { ...file, key: 'b.ts', path: { text: 'b.ts' } }, HEAD, null, false, made);
    answers[0]?.({ kind: 'text', text: 'old\n' });
    answers[1]?.({ kind: 'text', text: 'one\r\ntwo\n' });
    await settle();
    expect(asked).toEqual([
      { path: 'src/a.ts', large: false },
      { path: 'b.ts', large: false },
    ]);
    const shown = reads.get('t1');
    expect(shown).toMatchObject({ key: 'b.ts', content: { kind: 'text', tokens: undefined } });
    expect(shown?.content.kind === 'text' && shown.content.lines).toEqual(['one', 'two']);

    const tokens = new Uint32Array([0, 3, 1]);
    colors[0]?.(tokens);
    await settle();
    expect(reads.get('t1')?.content).toMatchObject({ kind: 'text', tokens });
  });

  it('says what main says in place of its lines, in main’s own words when it refuses', async () => {
    const { made, logged, answers } = work();
    const file = { key: 'big.json', version: 'new' as const, path: { text: 'big.json' } };
    for (const [answer, content] of [
      [
        { kind: 'large', size: 2_000_000 },
        { kind: 'large', size: 2_000_000 },
      ],
      [
        { kind: 'binary', size: 12 },
        { kind: 'binary', size: 12 },
      ],
      [{ kind: 'waiting' }, { kind: 'waiting' }],
      [
        new IpcError('invalid', 'There’s no file at that path in the head on screen.'),
        { kind: 'failed', why: 'There’s no file at that path in the head on screen.' },
      ],
      // Anything else has no reason Lo knows: the title says it alone.
      [new Error('the bridge fell over'), { kind: 'failed', why: '' }],
    ] as const) {
      readWhole('t2', file, HEAD, null, true, made);
      answers.at(-1)?.(answer);
      await settle();
      expect(reads.get('t2')).toMatchObject({ large: true, content });
    }
    expect(logged).toEqual([new Error('the bridge fell over')]);
  });

  it('reads a file again as it was read once that read failed, and only then', async () => {
    const { made, asked, answers } = work();
    const file = { key: 'a.ts', version: 'old' as const, path: { text: 'a.ts' } };
    readWhole('t3', file, HEAD, 'c'.repeat(40), true, made);
    answers.at(-1)?.(new IpcError('unavailable', ''));
    await settle();
    expect(reads.get('t3')?.content).toEqual({ kind: 'failed', why: '' });
    readAgain('t3', file.path, made);
    expect(reads.get('t3')).toMatchObject({
      key: 'a.ts',
      version: 'old',
      at: HEAD,
      from: 'c'.repeat(40),
      large: true,
      content: { kind: 'reading' },
    });
    expect(asked).toHaveLength(2);
    readAgain('t3', file.path, made);
    expect(asked).toHaveLength(2);
  });

  it('stays while it’s read at a newer push, whose lines, colors and changes come all at once', async () => {
    const { made, answers, colors, compared } = work();
    const file = { key: 'a.ts', version: 'new' as const, path: { text: 'a.ts' } };
    readWhole('t4', file, HEAD, null, false, made);
    answers.at(-1)?.({ kind: 'text', text: 'one\ntwo\n' });
    await settle();
    colors.at(-1)?.(Uint32Array.of(0, 3, 1));
    await settle();
    const shown = reads.get('t4');
    expect(shown).toMatchObject({ at: HEAD, content: { lines: ['one', 'two'] } });
    readWhole('t4', file, PUSH, null, false, made);
    answers.at(-1)?.({ kind: 'waiting' });
    await settle();
    // Waiting for the local copy to have it, it's read again once that has.
    expect(nextReads.get('t4')).toMatchObject({ at: PUSH, content: { kind: 'waiting' } });
    readWhole('t4', file, PUSH, null, false, made);
    answers.at(-1)?.({ kind: 'text', text: 'one\nand a half\ntwo\n' });
    await settle();
    expect(nextReads.get('t4')?.content).toEqual({ kind: 'reading' });
    expect(compared).toEqual([{ was: ['one', 'two'], lines: ['one', 'and a half', 'two'] }]);
    colors.at(-1)?.(Uint32Array.of(0, 3, 2));
    await settle();
    expect(reads.get('t4')).toBe(shown);
    takeNext('t4');
    expect(nextReads.get('t4')).toBeUndefined();
    expect(reads.get('t4')).toMatchObject({
      at: PUSH,
      content: {
        lines: ['one', 'and a half', 'two'],
        tokens: Uint32Array.of(0, 3, 2),
        changes: [{ old: { start: 2, end: 2 }, new: { start: 2, end: 3 } }],
      },
    });
  });

  it('is the same lines at a push that leaves it alone, whose colors still come, before it takes their place or after', async () => {
    const file = { key: 'a.ts', version: 'new' as const, path: { text: 'a.ts' } };
    for (const [tab, isLate] of [
      ['t5', true],
      ['t8', false],
    ] as const) {
      const { made, answers, colors, compared } = work();
      readWhole(tab, file, HEAD, null, false, made);
      answers.at(-1)?.({ kind: 'text', text: 'one\n' });
      await settle();
      const { content } = reads.get(tab)!;
      readWhole(tab, file, PUSH, null, false, made);
      answers.at(-1)?.({ kind: 'text', text: 'one\n' });
      await settle();
      expect(nextReads.get(tab)).toMatchObject({ at: PUSH });
      expect(nextReads.get(tab)?.content).toBe(content);
      expect(compared).toEqual([]);
      if (isLate) takeNext(tab);
      const tokens = Uint32Array.of(0, 3, 1);
      colors.at(-1)?.(tokens);
      await settle();
      if (!isLate) takeNext(tab);
      expect(reads.get(tab)).toMatchObject({ at: PUSH, content: { lines: ['one'], tokens } });
    }
  });

  it('drops what an older push brings, though it was being compared', async () => {
    const { made, answers, colors } = work();
    const file = { key: 'a.ts', version: 'new' as const, path: { text: 'a.ts' } };
    readWhole('t9', file, HEAD, null, false, made);
    answers.at(-1)?.({ kind: 'text', text: 'one\n' });
    await settle();
    readWhole('t9', file, PUSH, null, false, made);
    answers.at(-1)?.({ kind: 'text', text: 'one\ntwo\n' });
    await settle();
    const older = colors.at(-1);
    const newest = 'c'.repeat(40);
    readWhole('t9', file, newest, null, false, made);
    older?.(undefined);
    await settle();
    expect(nextReads.get('t9')).toMatchObject({ at: newest, content: { kind: 'reading' } });
  });

  it('doesn’t stay for another file, nor in place of a read that failed, nor a large one asked for', async () => {
    const { made, answers } = work();
    const file = { key: 'a.ts', version: 'new' as const, path: { text: 'a.ts' } };
    const reading = { kind: 'reading' };
    for (const [answer, large, next] of [
      [{ kind: 'binary', size: 12 }, false, reading],
      [{ kind: 'large', size: 2_000_000 }, false, reading],
      [{ kind: 'large', size: 2_000_000 }, true, undefined],
      [new IpcError('unavailable', ''), false, undefined],
    ] as const) {
      readWhole('t6', { ...file, key: 'b.ts' }, HEAD, null, false, made);
      readWhole('t6', file, HEAD, null, false, made);
      expect(reads.get('t6')).toMatchObject({ key: 'a.ts', content: reading });
      expect(nextReads.get('t6')).toBeUndefined();
      answers.at(-1)?.(answer);
      await settle();
      readWhole('t6', file, PUSH, null, large, made);
      expect(nextReads.get('t6')?.content).toEqual(next);
      expect(reads.get('t6')?.at).toBe(next ? HEAD : PUSH);
    }
  });

  it('says what a push changed though the background process can’t, as one change', async () => {
    const { made, answers, logged } = work();
    made.compare = () => Promise.reject(new Error('It stopped.'));
    const file = { key: 'a.ts', version: 'new' as const, path: { text: 'a.ts' } };
    readWhole('t7', file, HEAD, null, false, made);
    answers.at(-1)?.({ kind: 'text', text: '1\n2\n3\n4\n' });
    await settle();
    readWhole('t7', file, PUSH, null, false, made);
    answers.at(-1)?.({ kind: 'text', text: '1\nb\n4\n' });
    await settle();
    expect(logged).toEqual([new Error('It stopped.')]);
    expect(nextReads.get('t7')?.content).toMatchObject({
      lines: ['1', 'b', '4'],
      changes: [{ old: { start: 2, end: 4 }, new: { start: 2, end: 3 } }],
    });
    // One line twice over is counted at one end only.
    expect(roughly(['a', 'a'], ['a', 'a', 'a'])).toEqual([
      { old: { start: 3, end: 3 }, new: { start: 3, end: 4 } },
    ]);
  });

  it('is of one file, version, head and start', () => {
    const read = {
      key: 'a.ts',
      version: 'old',
      at: HEAD,
      from: null,
      large: false,
      content: { kind: 'reading' },
    } as const;
    expect(readOf(read, { key: 'a.ts', version: 'old' }, HEAD, null)).toBe(true);
    expect(readOf(read, { key: 'a.ts', version: 'new' }, HEAD, null)).toBe(false);
    expect(readOf(read, { key: 'a.ts', version: 'old' }, 'b'.repeat(40), null)).toBe(false);
    expect(readOf(undefined, { key: 'a.ts', version: 'old' }, HEAD, null)).toBe(false);
    // A stack's layer compared with the layer below has another base side.
    expect(readOf(read, { key: 'a.ts', version: 'old' }, HEAD, 'c'.repeat(40))).toBe(false);
  });
});

describe('where a file shown whole is read from', () => {
  const [layer, start] = ['c'.repeat(40), 'd'.repeat(40)];

  it('is where the diff’s changes start for the base’s version, once that’s known', () => {
    expect(wholeFrom({ compareFrom: null, start: null }, 'old')).toBe(null);
    expect(wholeFrom({ compareFrom: null, start }, 'old')).toBe(start);
    expect(wholeFrom({ compareFrom: layer, start }, 'old')).toBe(start);
    // The head's version is the same wherever the changes start.
    expect(wholeFrom({ compareFrom: null, start }, 'new')).toBe(null);
    expect(wholeFrom({ compareFrom: layer, start }, 'new')).toBe(layer);
    expect(wholeFrom(undefined, 'old')).toBe(null);
  });
});

/** A file the pull request leaves alone, as the tree has its path. */
const tree = () => ({ text: 'README.md' });

describe('the version of a file shown whole', () => {
  const renamed = changed({ text: 'src/parser.ts' }, 'renamed', { text: 'src/parse.ts' });
  const added = changed({ text: 'data/numbers.txt' }, 'added');
  const deleted = changed({ text: 'src/legacy.ts' }, 'deleted');
  // A path too long to key a map by is known by its digest, as the tree knows it.
  const long = changed({ text: `src/${'x'.repeat(2000)}.ts`, digest: 'f'.repeat(64) }, 'modified');
  const files = [renamed, added, deleted, long];

  it('is a changed file’s, by its key, and a file the pull request leaves alone is the tree’s', () => {
    expect(changedIn(files, 'src/parser.ts')).toBe(renamed);
    expect(changedIn(files, `\0#${'f'.repeat(64)}`)).toBe(long);
    expect(fileKey(long.path)).toBe(`\0#${'f'.repeat(64)}`);
    expect(changedIn(files, 'README.md')).toBeUndefined();
    expect(changedIn(null, 'src/parser.ts')).toBeUndefined();
  });

  it('is a changed file’s by its path at the head, however long, and never a path’s bytes', () => {
    expect(changeAt(files, 'src/parser.ts')).toBe(renamed);
    expect(changeAt(files, 'src/parse.ts')).toBeUndefined();
    expect(changeAt(files, long.path.text)).toBe(long);
    expect(changeAt(files, 'README.md')).toBeUndefined();
    expect(changeAt(undefined, 'src/parser.ts')).toBeUndefined();
    const bytes = changed({ text: 'caf\uFFFD.txt', hex: '636166e92e747874' }, 'modified');
    expect(changeAt([bytes], 'caf\uFFFD.txt')).toBeUndefined();
  });

  it('is one the file has: an added file’s head, a deleted file’s base', () => {
    expect(versionOf(added, 'old')).toBe('new');
    expect(versionOf(deleted, 'new')).toBe('old');
    expect(versionOf(renamed, 'old')).toBe('old');
    expect(versionOf(renamed, 'new')).toBe('new');
    expect(versionOf(undefined, 'old')).toBe('new');
  });

  it('is at the path it had: a renamed file’s old one in the base', () => {
    expect(pathIn(renamed, 'old', tree)).toEqual({ text: 'src/parse.ts' });
    expect(pathIn(renamed, 'new', tree)).toEqual({ text: 'src/parser.ts' });
    expect(pathIn(deleted, 'old', tree)).toEqual({ text: 'src/legacy.ts' });
    expect(pathIn(undefined, 'new', tree)).toEqual({ text: 'README.md' });
  });
});

/** `src/a.ts` as it's opened at its third line in another revision, which has `near` around it. */
const openedNear = (near: Opened['ask']['near']): Opened => ({
  key: 'k',
  id: 'f0',
  path: { text: 'src/a.ts' },
  version: 'new',
  marked: { from: 3, to: 4 },
  ask: {
    at: { kind: 'line', at: { file: 'f0', side: 'new', line: 3, column: 2 } },
    near,
    focus: true,
    count: 1,
  },
});

/** `src/a.ts` as it's read at commit `at`, with the diff starting `from`. */
function readAt(at: string, from: string, lines: string[]): Read {
  const content = { kind: 'text', lines, tokens: undefined } as const;
  return { key: 'src/a.ts', version: 'new', at, from, large: false, content };
}

describe('a file opened at a line of another revision', () => {
  const WAS = ['one', 'two', 'three', 'four'];

  it('has its cursor and its marks where that line is now', () => {
    const open = openedAt(openedNear(nearby(WAS, 3)), ['zero', ...WAS]);
    expect(open.ask.at).toEqual({
      kind: 'line',
      at: { file: 'f0', side: 'new', line: 4, column: 2 },
    });
    expect(open.marked).toEqual({ from: 4, to: 5 });
    // Once there, it's of the file as it's read.
    expect(openedAt(open, ['zero', 'and more', ...WAS])).toBe(open);
  });

  it('is as it was asked for, at the revision it’s of, or with nothing to find it by', () => {
    const same = openedNear(nearby(WAS, 3));
    expect(openedAt(same, WAS)).toBe(same);
    const unknown = openedNear(undefined);
    expect(openedAt(unknown, ['zero', ...WAS])).toBe(unknown);
  });

  it('is there in the one read of that revision, and by its code alone in one of another', () => {
    const asks = (near: Opened['ask']['near'], version: Version = 'new'): Opened => {
      const open = openedNear(near);
      return { ...open, version, ask: { ...open.ask, of: HEAD } };
    };
    const near = nearby(WAS, 3);
    const unknown = asks(undefined);
    expect(askedIn(unknown, readAt(HEAD, PUSH, WAS))).toBe('itself');
    expect(askedIn(unknown, readAt(PUSH, HEAD, WAS))).toBeUndefined();
    expect(askedIn(asks(near), readAt(PUSH, HEAD, ['zero', ...WAS]))).toBe('alike');
    expect(askedIn(asks(near), readAt(PUSH, HEAD, ['zero', 'three']))).toBeUndefined();
    // The base's is of where the diff starts.
    expect(askedIn(asks(undefined, 'old'), readAt(PUSH, HEAD, WAS))).toBe('itself');
    expect(askedIn(asks(undefined, 'old'), readAt(HEAD, PUSH, WAS))).toBeUndefined();
  });
});

describe('a file compared with a newer push’s', () => {
  it('has the changes of its spaces too, which it draws', async () => {
    const compared = await wholeWork('t1').compare('src/a.ts', ['a', 'b'], ['  a', 'b']);
    expect(compared.changes).toMatchObject([
      { old: { start: 1, end: 2 }, new: { start: 1, end: 2 } },
    ]);
    expect(jobs.asked).toMatchObject([{ whitespace: true, highlight: true }]);
  });
});
