// @vitest-environment jsdom
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { IpcError } from '../../../ipc/contract.ts';
import { notice } from '../../../window/commands/notices.tsx';
import { installBridge } from '../../../window/test/bridge.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { Files, PullView } from '../../tab/window/shared.ts';
import { PATH_LIMIT } from '../../tree/contract.ts';
import type { ComparisonView } from '../contract.ts';
import {
  markedByKey,
  oneTooMany,
  passedOver,
  showsRevision,
  toggleViewed,
  viewedFailureOf,
  viewedMarkOf,
  viewedMarksOf,
} from './shared.ts';
import { showView } from './store.ts';
import { leaveMarks, takeFiles } from './viewed.ts';

/** A tab of its own for each test, so no write of one is still in another's marks. */
let TAB = 't0';
const HEAD = 'a'.repeat(40);
const OLDER = 'b'.repeat(40);
const NEWER = 'c'.repeat(40);

// What main last said of the tab's pull request and its files; the tab feature isn't loaded.
const said = vi.hoisted(() => ({
  pull: undefined as unknown,
  files: undefined as unknown,
  run: undefined as unknown,
}));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  pullOf: () => said.pull,
  changedFiles: () => said.files,
  runOf: () => said.run,
}));

const answers: Record<string, (input: unknown) => unknown> = {};
const bridge = installBridge(answers);

/** The tab's pull request at `HEAD`, live, as rozed-bot, with what `changes` changes. */
function pull(changes: Partial<PullView> = {}): PullView {
  return {
    id: TAB,
    loading: false,
    acting: { kind: 'account', login: 'rozed-bot' },
    header: null,
    connection: { kind: 'live' },
    problem: null,
    shown: HEAD,
    newer: null,
    ...changes,
  };
}

/** GitHub's list of the files, each with its mark. */
function files(marks: [string, Files['files'][number]['viewed']][]): Files {
  return { id: TAB, files: marks.map(([path, viewed]) => ({ path, viewed })), total: marks.length };
}

/** The revisions feature's view, comparing `from` with the head. */
function comparing(from: string | null, to = HEAD): ComparisonView {
  return {
    id: TAB,
    status: 'ready',
    revisions: [],
    base: null,
    markers: { review: null, lastSeen: null },
    shown: HEAD,
    comparison: { from, to },
    pending: null,
    offered: null,
    waitingFor: null,
    settled: true,
    replay: null,
    conflicted: 0,
    uncertain: false,
    problem: null,
  };
}

/** Main says the files again, as a poll that read them does. */
function listed(list: Files): void {
  said.files = list;
  takeFiles(TAB, list);
}

const mark = (path: string) => viewedMarkOf(viewedMarksOf(TAB), { text: path });
const file = (text: string) => ({ path: { text }, previous: null });

/** Lets the window hear main's answer. */
const answered = () => new Promise((resolve) => setTimeout(resolve, 0));

let tabs = 0;

beforeEach(() => {
  tabs += 1;
  TAB = `t${tabs}`;
  bridge.calls.length = 0;
  said.pull = pull();
  said.run = undefined;
  showView(comparing(null));
  answers['revisions.markViewed'] = () => ({ kind: 'done' });
  listed(
    files([
      ['src/a.ts', 'unviewed'],
      ['src/b.ts', 'viewed'],
    ]),
  );
});

describe('e on a file', () => {
  it('marks it viewed at once, and asks main to, at the head the diff shows', async () => {
    expect(toggleViewed(TAB, file('src/a.ts'))).toEqual({ kind: 'marking' });
    expect(mark('src/a.ts')).toBe('viewed');
    expect(viewedMarksOf(TAB).count).toEqual({ viewed: 2, total: 2 });
    await answered();
    expect(bridge.calls).toEqual([
      [
        'revisions.markViewed',
        { id: TAB, as: 'rozed-bot', path: 'src/a.ts', viewed: true, at: HEAD },
      ],
    ]);
    expect(mark('src/a.ts')).toBe('viewed');
  });

  it('clears a viewed file’s mark', async () => {
    expect(toggleViewed(TAB, file('src/b.ts'))).toEqual({ kind: 'clearing' });
    expect(mark('src/b.ts')).toBe('unviewed');
    await answered();
    expect(bridge.calls).toEqual([
      [
        'revisions.markViewed',
        { id: TAB, as: 'rozed-bot', path: 'src/b.ts', viewed: false, at: HEAD },
      ],
    ]);
  });

  it('a finished write shows the new mark until GitHub says otherwise', async () => {
    toggleViewed(TAB, file('src/a.ts'));
    await answered();
    // A list read before the write, said again, doesn't undo it.
    expect(mark('src/a.ts')).toBe('viewed');
    // GitHub's own list after it.
    listed(
      files([
        ['src/a.ts', 'viewed'],
        ['src/b.ts', 'viewed'],
      ]),
    );
    expect(mark('src/a.ts')).toBe('viewed');
    // Cleared elsewhere since: GitHub's say wins.
    listed(
      files([
        ['src/a.ts', 'unviewed'],
        ['src/b.ts', 'viewed'],
      ]),
    );
    expect(mark('src/a.ts')).toBe('unviewed');
  });

  it('a failed write shows GitHub’s mark again, and keeps why on the file, not in a toast', async () => {
    const failure = () => viewedFailureOf(viewedMarksOf(TAB), { text: 'src/a.ts' });
    answers['revisions.markViewed'] = () => ({
      kind: 'failed',
      reason: 'Offline.',
      details: 'getaddrinfo ENOTFOUND api.github.com',
    });
    toggleViewed(TAB, file('src/a.ts'));
    expect(mark('src/a.ts')).toBe('viewed');
    await answered();
    expect(mark('src/a.ts')).toBe('unviewed');
    expect(failure()).toEqual({
      title: 'Couldn’t mark a.ts viewed',
      reason: 'Offline.',
      details: 'getaddrinfo ENOTFOUND api.github.com',
    });
    expect(notice()).toBeUndefined();
    // The next mark takes its place.
    answers['revisions.markViewed'] = () => ({ kind: 'done' });
    toggleViewed(TAB, file('src/a.ts'));
    expect(failure()).toBeUndefined();
    await answered();
    expect(failure()).toBeUndefined();
  });

  it.for(['src/a.ts', 'src/b.ts'])(
    'a mark on %s whose answer was lost says so only until GitHub shows it went',
    async (path) => {
      const failure = () => viewedFailureOf(viewedMarksOf(TAB), { text: path });
      const reason = 'GitHub didn’t respond.';
      answers['revisions.markViewed'] = () => ({ kind: 'failed', reason, details: 'x' });
      toggleViewed(TAB, file(path));
      await answered();
      expect(failure()?.reason).toBe(reason);
      // Read again, GitHub has neither.
      listed(
        files([
          ['src/a.ts', 'unviewed'],
          ['src/b.ts', 'viewed'],
        ]),
      );
      expect(failure()?.reason).toBe(reason);
      // It has both by now.
      listed(
        files([
          ['src/a.ts', 'viewed'],
          ['src/b.ts', 'unviewed'],
        ]),
      );
      expect(failure()).toBeUndefined();
    },
  );

  it('a failure goes as the repo is switched to another account, and one that comes later shows nowhere', async () => {
    const failure = () => viewedFailureOf(viewedMarksOf(TAB), { text: 'src/a.ts' });
    answers['revisions.markViewed'] = () => ({ kind: 'failed', reason: null, details: 'x' });
    toggleViewed(TAB, file('src/a.ts'));
    await answered();
    expect(failure()).toBeDefined();
    leaveMarks(TAB);
    expect(failure()).toBeUndefined();
    toggleViewed(TAB, file('src/a.ts'));
    leaveMarks(TAB);
    await answered();
    expect(failure()).toBeUndefined();
    expect(mark('src/a.ts')).toBe('unviewed');
  });

  it('main’s refusals in a pause or after a push show GitHub’s mark again', async () => {
    const failure = () => viewedFailureOf(viewedMarksOf(TAB), { text: 'src/a.ts' });
    answers['revisions.markViewed'] = () => ({ kind: 'paused', until: Date.now() + 60_000 });
    toggleViewed(TAB, file('src/a.ts'));
    await answered();
    expect(mark('src/a.ts')).toBe('unviewed');
    expect(failure()?.reason).toMatch(/^GitHub’s rate limit resets at /);

    answers['revisions.markViewed'] = () => ({ kind: 'moved', latest: NEWER });
    toggleViewed(TAB, file('src/a.ts'));
    await answered();
    expect(mark('src/a.ts')).toBe('unviewed');
    expect(failure()?.reason).toBe('This revision is out of date.');
  });

  it('main failing to answer gives no reason line, and its words only behind Details', async () => {
    const failure = () => viewedFailureOf(viewedMarksOf(TAB), { text: 'src/a.ts' });
    answers['revisions.markViewed'] = () => {
      throw new IpcError('missing', 'The pull request’s tab closed.');
    };
    toggleViewed(TAB, file('src/a.ts'));
    await answered();
    expect(mark('src/a.ts')).toBe('unviewed');
    expect(failure()).toEqual({
      title: 'Couldn’t mark a.ts viewed',
      reason: undefined,
      details: 'The pull request’s tab closed.',
    });
  });
});

/** `e` on `path` refused, with nothing sent and no mark changed. */
async function refused(path: string): Promise<string> {
  const before = mark(path);
  const toggled = toggleViewed(TAB, file(path));
  await answered();
  expect(bridge.calls).toEqual([]);
  expect(mark(path)).toBe(before);
  if (toggled.kind !== 'refused') throw new Error(`not refused: ${toggled.kind}`);
  return toggled.why;
}

/** `e` marks `path`, the `last` or not, at `ms`. */
function pressed(path: string, ms: number, last = false): void {
  vi.spyOn(performance, 'now').mockReturnValue(ms);
  if (mark(path) !== 'viewed') toggleViewed(TAB, file(path));
  markedByKey(TAB, { text: path }, last);
}

/** Whether `e` on `path` at `ms` is one too many. */
function tooMany(path: string, ms: number): boolean {
  vi.spyOn(performance, 'now').mockReturnValue(ms);
  return oneTooMany(TAB, file(path));
}

describe('e once more after a run of them marked the last file', () => {
  it('is one too many for a second, on that file alone, while it shows as viewed', () => {
    onTestFinished(() => void vi.restoreAllMocks());
    pressed('src/b.ts', 5000);
    pressed('src/a.ts', 5900, true);
    expect(tooMany('src/a.ts', 6899)).toBe(true);
    expect(tooMany('src/b.ts', 6899)).toBe(false);
    expect(tooMany('src/a.ts', 6900)).toBe(false);
    // GitHub didn't take the mark, or it was cleared: `e` marks it again.
    toggleViewed(TAB, file('src/a.ts'));
    expect(tooMany('src/a.ts', 6000)).toBe(false);
  });

  it('is never one too many where the last mark wasn’t one of a run, as of a pull request’s only file', () => {
    onTestFinished(() => void vi.restoreAllMocks());
    pressed('src/a.ts', 5000, true);
    expect(tooMany('src/a.ts', 5100)).toBe(false);
    pressed('src/b.ts', 6000, true);
    expect(tooMany('src/b.ts', 6100)).toBe(false);
  });
});

describe('what e refuses before anything is sent', () => {
  it('marking while there’s a newer push, or a diff of an older revision, but not clearing', async () => {
    said.pull = pull({ newer: NEWER });
    expect(await refused('src/a.ts')).toBe('This revision is out of date');

    said.pull = pull();
    showView(comparing(null, OLDER));
    expect(await refused('src/a.ts')).toBe('Compare up to the latest revision first');

    said.pull = pull({ newer: NEWER });
    expect(toggleViewed(TAB, file('src/b.ts'))).toEqual({ kind: 'clearing' });
  });

  it('marking until a push the reader loaded is on screen, by its name, but not clearing', async () => {
    const heads = [OLDER, HEAD].map((head, at) => ({
      head,
      number: at + 4,
      pushedAt: { kind: 'unknown' as const },
      forced: false,
      pusher: null,
      rebased: false,
      available: true,
    }));
    const loaded = { ...comparing(null), comparison: null, revisions: heads };
    // The tab says it's on it before the revisions do.
    showView({ ...loaded, shown: OLDER });
    const gone = showsRevision(TAB, OLDER, null);
    expect(await refused('src/a.ts')).toBe('r5 isn’t on screen yet');
    showView(loaded);
    expect(await refused('src/a.ts')).toBe('r5 isn’t on screen yet');
    expect(toggleViewed(TAB, file('src/b.ts'))).toEqual({ kind: 'clearing' });
    gone();
    showsRevision(TAB, HEAD, null);
    expect(toggleViewed(TAB, file('src/a.ts'))).toEqual({ kind: 'marking' });
  });

  it('marking in two older revisions compared, with the newest loaded and nothing on its way', async () => {
    showView({ ...comparing(null, OLDER), revisions: [] });
    onTestFinished(showsRevision(TAB, OLDER, 'r1..r3'));
    expect(await refused('src/a.ts')).toBe('Compare up to the latest revision first');
  });

  it('either while GitHub has asked Lo to hold off, or can’t be reached', async () => {
    const until = Date.now() + 60_000;
    said.pull = pull({
      connection: { kind: 'rateLimited', login: 'rozed-bot', until, secondary: true },
    });
    expect(await refused('src/a.ts')).toMatch(/^GitHub’s rate limit resets at /);
    expect(await refused('src/b.ts')).toMatch(/^GitHub’s rate limit resets at /);

    said.pull = pull({
      connection: { kind: 'offline', retryAt: null, cause: { kind: 'offline' }, error: 'offline' },
    });
    expect(await refused('src/a.ts')).toBe('Offline');

    // Nor until it's read as the account its repo was switched to.
    said.pull = pull({ reading: true });
    expect(await refused('src/a.ts')).toMatch(/^Reading as /);
  });

  it('a run of a stack’s layers on screen as one diff, which has no marks to set or clear', async () => {
    said.run = { layers: [83, 84], start: OLDER, from: 84 };
    expect(await refused('src/a.ts')).toBe('Show a single layer first');
    expect(await refused('src/b.ts')).toBe('Show a single layer first');
  });

  it('a tab that acts as nobody, a file GitHub doesn’t list, and a path too long', async () => {
    said.pull = pull({ acting: { kind: 'anonymous' } });
    expect(await refused('src/a.ts')).toBe('Sign in to mark files viewed');

    said.pull = pull();
    expect(await refused('src/c.ts')).toBe('GitHub doesn’t list this file in this pull request');
    expect(await refused('x'.repeat(PATH_LIMIT + 1))).toBe('This file’s path is too long to mark');
  });

  it('moving on passes over files viewed, and files e can’t mark', () => {
    const marks = viewedMarksOf(TAB);
    expect(passedOver(marks, { text: 'src/a.ts' })).toBe(false);
    expect(passedOver(marks, { text: 'src/b.ts' })).toBe(true);
    // A rename GitHub lists by its old path has that path's mark.
    expect(passedOver(marks, { text: 'src/new.ts' }, { text: 'src/b.ts' })).toBe(true);
    const long = 'x'.repeat(PATH_LIMIT + 1);
    expect(passedOver(marks, { text: long, digest: 'ab'.repeat(32) })).toBe(true);
    expect(passedOver(marks, { text: 'caf\uFFFD.txt', hex: '636166e9' })).toBe(true);
  });

  it('keeps GitHub’s marks only for paths short enough to key a map by', () => {
    listed(
      files([
        ['src/a.ts', 'viewed'],
        ['x'.repeat(PATH_LIMIT + 1), 'viewed'],
      ]),
    );
    expect([...viewedMarksOf(TAB).byPath.keys()]).toEqual(['src/a.ts']);
  });
});
