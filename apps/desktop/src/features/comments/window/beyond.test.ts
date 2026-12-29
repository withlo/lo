// @vitest-environment jsdom
// `]t` past the threads the diff on screen shows: on to those the panel lists that it doesn't, as
// outdated ones, each in the diff the panel shows it in, back again with `[t`, and what it says of
// those it can't get to; and what becomes of a thread asked for that the diff has yet to show.

import { beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import type * as Notices from '../../../window/commands/notices.tsx';
import type * as DiffShared from '../../diff/window/shared.ts';
import type { Compared, ComparisonView, RevisionRow } from '../../revisions/contract.ts';
import type * as RevisionsShared from '../../revisions/window/shared.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { ThreadCommentRow, ThreadRow, ThreadsView } from '../contract.ts';
import { sentId } from './outbox.ts';
import {
  enterThread,
  filters,
  goToUnresolved,
  lastStop,
  neverShows,
  renameRows,
  showThread,
  stoppedOn,
  stopsAt,
  strayed,
  threadsSpent,
  wayTo,
} from './panel.ts';
import type * as Threads from './threads.ts';
import { held, listed } from './threads.ts';

const FIRST = 'f'.repeat(40);
const SECOND = 'e'.repeat(40);
const HEAD = 'h'.repeat(40);
const VIEW = 'view-beyond';

/** The diff on screen: its head, the threads it shows, what's coming, and what was asked of it. */
const screen = vi.hoisted(() => ({
  at: '',
  /** The revision it's compared with, or none for the whole diff, and the files it lists. */
  from: null as string | null,
  files: [] as string[],
  shows: [] as string[],
  coming: undefined as Compared | undefined,
  /** The comparison its files are of, by its key, and why they couldn't be read. */
  comparison: null as string | null,
  failure: undefined as string | undefined,
  /** How each file changed, and what one viewed before shows from. */
  change: 'modified',
  since: null as string | null,
  /** Whether that diff is on screen, rather than behind another view. */
  drawn: true,
  /** Why revisions can't be compared yet, and how the local copy is. */
  waitingFor: null as ComparisonView['waitingFor'],
  local: undefined as string | undefined,
  compared: [] as unknown[],
  asked: [] as string[],
  said: [] as string[],
}));

vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => ({ kind: 'pull', id: VIEW, owner: 'rozed-dev', repo: 'e2e', number: 94 }),
  localCopyOf: () => screen.local && { kind: screen.local },
}));
vi.mock('../../diff/window/shared.ts', async (original) => ({
  ...(await original<typeof DiffShared>()),
  diffStateOf: () => ({
    at: screen.at,
    comparison: screen.comparison,
    compareFrom: null,
    start: null,
    files: screen.files.map((text) => ({
      path: { text },
      previous: null,
      change: screen.change,
      since: screen.since,
    })),
  }),
  diffFailure: () => screen.failure,
  diffOnScreen: () => screen.drawn,
  showThread: (_view: string, id: string, when: string, _asked: unknown, stays?: boolean) => {
    screen.asked.push(`${id} ${when}${stays ? ', focus stays' : ''}`);
    return true;
  },
  goToThread: (_view: string, id: string) => {
    screen.asked.push(`${id} entered`);
    return true;
  },
}));
vi.mock('../../revisions/window/shared.ts', async (original) => ({
  ...(await original<typeof RevisionsShared>()),
  revisionsOf: (): ComparisonView => revisions(),
  comparisonComing: () => screen.coming,
  compareTo: (_view: string, compared: Compared) => {
    screen.compared.push(compared);
    screen.coming = compared.to === screen.at ? undefined : compared;
    return 'coming';
  },
}));
vi.mock('../../../window/commands/registry.ts', () => ({
  registry: () => ({ keysOf: () => [], system: 'mac' }),
}));
vi.mock('../../../window/commands/notices.tsx', async (original) => ({
  ...(await original<typeof Notices>()),
  refuse: (title: string) => screen.said.push(title),
}));
vi.mock('./threads.ts', async (original) => ({
  ...(await original<typeof Threads>()),
  shownAt: (_view: string, id: string) =>
    screen.shows.includes(id) ? { file: 'd0', side: 'new', line: 1 } : undefined,
}));

function revision(head: string, number: number): RevisionRow {
  return {
    head,
    number,
    pushedAt: { kind: 'unknown' },
    forced: false,
    pusher: 'rozed-bot',
    rebased: false,
    available: true,
  };
}

function revisions(): ComparisonView {
  return {
    id: VIEW,
    status: 'ready',
    revisions: [revision(FIRST, 1), revision(SECOND, 2), revision(HEAD, 3)],
    base: { branch: 'main', commit: null },
    markers: { review: null, lastSeen: null },
    shown: screen.at,
    comparison: screen.from === null ? null : { from: screen.from, to: screen.at },
    pending: null,
    offered: null,
    waitingFor: screen.waitingFor,
    settled: true,
    replay: null,
    conflicted: 0,
    uncertain: false,
    problem: null,
  };
}

/** An unresolved thread on line `line`, on the newest revision, or written on `outdated`. */
function row(id: string, line: number, outdated?: string | null): ThreadRow {
  const old = outdated !== undefined;
  return {
    id,
    path: 'src/a.ts',
    subject: 'LINE',
    side: 'RIGHT',
    startSide: null,
    line: old ? null : line,
    startLine: null,
    originalLine: line,
    originalStartLine: null,
    outdated: old,
    resolved: false,
    currentOn: old ? outdated : HEAD,
    writtenOn: old ? outdated : HEAD,
    comments: [],
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: true,
  };
}

function list(...rows: ThreadRow[]): void {
  const threads: ThreadsView = {
    id: VIEW,
    status: 'ready',
    threads: rows,
    missing: 0,
    compared: null,
    problem: null,
  };
  held.set(VIEW, { threads });
  listed.set(VIEW, threads);
}

/** The diff at `head` is drawn, showing `ids`, and then `]t`'s cursor is on `on`, if it's on one. */
function drawn(head: string, ids: string[], on: string | undefined): void {
  Object.assign(screen, { at: head, shows: ids, coming: undefined });
  stoppedOn(VIEW, undefined);
  if (on !== undefined) stoppedOn(VIEW, on);
}

/** The reader moves down from the thread the cursor is on, as `j` does, to read what's by it. */
function read(): void {
  stoppedOn(VIEW, undefined);
}

beforeEach(() => {
  Object.assign(screen, { from: null, files: ['src/a.ts'], compared: [], asked: [], said: [] });
  Object.assign(screen, { comparison: null, failure: undefined, change: 'modified', since: null });
  Object.assign(screen, { waitingFor: null, local: undefined, drawn: true });
  strayed(VIEW, 'jump');
  drawn(HEAD, ['one', 'two'], 'two');
});

test('`]t` goes on to outdated threads in the panel’s order, and `[t` back to the diff it left', () => {
  list(row('one', 4), row('old1', 5, FIRST), row('old2', 7, FIRST), row('two', 9));
  threadsSpent(VIEW, false, 0);
  expect(screen.said).toEqual(['No more unresolved threads above']);
  threadsSpent(VIEW, true, 0);
  expect(screen.compared).toEqual([{ from: null, to: FIRST }]);
  expect(screen.asked).toEqual(['old1 drawn']);
  drawn(FIRST, ['old1', 'old2'], 'old1');
  // The older revision's diff shows it, and the next comes from the list, not from that diff.
  expect(stopsAt(VIEW, 'old2')).toBe(false);
  threadsSpent(VIEW, true, 0);
  expect(screen.asked.at(-1)).toBe('old2 now');
  stoppedOn(VIEW, 'old2');
  threadsSpent(VIEW, true, 0);
  expect(screen.said.at(-1)).toBe('No more unresolved threads below');
  threadsSpent(VIEW, false, 0);
  expect(screen.asked.at(-1)).toBe('old1 now');
  stoppedOn(VIEW, 'old1');
  threadsSpent(VIEW, false, 0);
  expect(screen.asked.at(-1)).toBe('two drawn');
  expect(screen.compared.at(-1)).toEqual({ from: null, to: HEAD });
  drawn(HEAD, ['one', 'two'], 'two');
  expect(stopsAt(VIEW, 'one')).toBe(true);
});

test('each outdated thread comes once, however the reader moves about to read each, and then there are no more', () => {
  // The first is on its file, not on a line of it.
  const onFile = { ...row('file', 0, SECOND), subject: 'FILE' as const, originalLine: null };
  list(row('one', 4), row('two', 9), onFile, row('old1', 5, FIRST), row('old2', 7, SECOND));
  const second = ['one', 'file', 'old2'];
  threadsSpent(VIEW, true, 0);
  expect(screen.asked).toEqual(['file drawn']);
  expect(screen.compared).toEqual([{ from: null, to: SECOND }]);
  drawn(SECOND, second, 'file');
  read();
  // Its diff shows one of those it has been to, too, and one it goes to later.
  expect([stopsAt(VIEW, 'one'), stopsAt(VIEW, 'old2')]).toEqual([false, false]);
  threadsSpent(VIEW, true, 0);
  expect(screen.asked.at(-1)).toBe('old1 drawn');
  expect(screen.compared.at(-1)).toEqual({ from: null, to: FIRST });
  drawn(FIRST, ['one', 'old1'], 'old1');
  read();
  threadsSpent(VIEW, true, 0);
  expect(screen.asked.at(-1)).toBe('old2 drawn');
  drawn(SECOND, second, 'old2');
  read();
  expect(screen.said).toEqual([]);
  threadsSpent(VIEW, true, 0);
  expect(screen.said).toEqual(['No more unresolved threads below']);
  // And back, the same.
  threadsSpent(VIEW, false, 0);
  expect(screen.asked.at(-1)).toBe('old1 drawn');
  drawn(FIRST, ['one', 'old1'], 'old1');
  read();
  threadsSpent(VIEW, false, 0);
  expect(screen.asked.at(-1)).toBe('file drawn');
  drawn(SECOND, second, 'file');
  read();
  threadsSpent(VIEW, false, 0);
  expect(screen.asked.at(-1)).toBe('two drawn');
  expect(screen.compared.at(-1)).toEqual({ from: null, to: HEAD });
});

test('pressed again while a thread’s revision loads, it goes on from that thread, either way', () => {
  list(row('one', 4), row('two', 9), row('old1', 5, FIRST), row('old2', 7, SECOND));
  threadsSpent(VIEW, true, 0);
  // Not to those of the diff still on screen, which it has been to.
  expect(stopsAt(VIEW, 'one')).toBe(false);
  read();
  threadsSpent(VIEW, true, 0);
  expect(screen.asked).toEqual(['old1 drawn', 'old2 drawn']);
  threadsSpent(VIEW, true, 0);
  expect(screen.said).toEqual(['No more unresolved threads below']);
  threadsSpent(VIEW, false, 0);
  expect(screen.asked.at(-1)).toBe('old1 drawn');
  // Back from the first, to the thread it left, whose diff is on screen: what's coming is called off.
  threadsSpent(VIEW, false, 0);
  expect(screen.asked.at(-1)).toBe('two both');
  expect(screen.compared).toEqual([
    { from: null, to: FIRST },
    { from: null, to: SECOND },
    { from: null, to: FIRST },
    { from: null, to: HEAD },
  ]);
  expect(stopsAt(VIEW, 'one')).toBe(true);
});

test('one whose revision can’t be compared after all is passed, not asked for again', () => {
  list(row('one', 4), row('two', 9), row('old1', 5, FIRST), row('old2', 7, SECOND));
  threadsSpent(VIEW, true, 0);
  screen.coming = undefined;
  threadsSpent(VIEW, true, 0);
  expect(screen.asked).toEqual(['old1 drawn', 'old2 drawn']);
});

test('once the reader goes elsewhere, `]t` goes by the diff on screen again', () => {
  list(row('one', 4), row('two', 9), row('old1', 5, FIRST));
  threadsSpent(VIEW, true, 0);
  drawn(FIRST, ['one', 'old1'], 'old1');
  read();
  expect(stopsAt(VIEW, 'one')).toBe(false);
  // By a jump, as the diff says.
  strayed(VIEW, 'jump');
  expect(stopsAt(VIEW, 'one')).toBe(true);
  // To another comparison, and then back to that one.
  drawn(HEAD, ['one', 'two'], 'two');
  threadsSpent(VIEW, true, 0);
  drawn(FIRST, ['one', 'old1'], 'old1');
  drawn(SECOND, ['one'], undefined);
  expect(stopsAt(VIEW, 'one')).toBe(true);
  drawn(FIRST, ['one', 'old1'], undefined);
  expect(stopsAt(VIEW, 'one')).toBe(true);
});

test('a diff drawn anew is told where `]t` is, while it compares the same and the reader hasn’t gone elsewhere', () => {
  list(row('one', 4), row('two', 9));
  read();
  expect(lastStop(VIEW)).toBe('two');
  drawn(HEAD, ['one', 'two'], undefined);
  expect(lastStop(VIEW)).toBe('two');
  drawn(FIRST, ['one'], undefined);
  expect(lastStop(VIEW)).toBeUndefined();
  for (const by of ['moved', 'jump'] as const) {
    drawn(HEAD, ['one', 'two'], 'one');
    strayed(VIEW, by);
    expect(lastStop(VIEW)).toBeUndefined();
  }
});

test('`]t` goes on from a comment that was on its way by the ID GitHub gave its thread', () => {
  stoppedOn(VIEW, sentId('s1'));
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only this is read.
  const comment = { sent: 's1' } as ThreadCommentRow;
  const made = { ...row('made', 4), comments: [comment] };
  renameRows(VIEW, [row('two', 9), made]);
  expect(lastStop(VIEW)).toBe('made');
});

test('a click, or a line key into another file, beside an outdated thread doesn’t lose the place in the panel’s list', () => {
  list(row('one', 4), row('two', 9), row('old1', 5, FIRST), row('old2', 7, SECOND));
  threadsSpent(VIEW, true, 0);
  drawn(FIRST, ['one', 'old1'], 'old1');
  read();
  strayed(VIEW, 'moved');
  expect(stopsAt(VIEW, 'one')).toBe(false);
  threadsSpent(VIEW, true, 0);
  expect(screen.asked).toEqual(['old1 drawn', 'old2 drawn']);
  drawn(SECOND, ['old2'], 'old2');
  strayed(VIEW, 'moved');
  threadsSpent(VIEW, true, 0);
  expect(screen.said).toEqual(['No more unresolved threads below']);
  threadsSpent(VIEW, false, 0);
  expect(screen.asked.at(-1)).toBe('old1 drawn');
});

test('one the reader moved away from before its revision was drawn is the next, either way, and only once', () => {
  list(row('one', 4), row('old1', 5, FIRST), row('old2', 7, SECOND), row('two', 9));
  threadsSpent(VIEW, true, 0);
  // A scroll, or `j`, while it loads: its diff comes, and nothing goes to it.
  read();
  drawn(FIRST, ['one', 'old1'], undefined);
  expect(stopsAt(VIEW, 'one')).toBe(false);
  threadsSpent(VIEW, true, 0);
  expect(screen.asked).toEqual(['old1 drawn', 'old1 now']);
  stoppedOn(VIEW, 'old1');
  threadsSpent(VIEW, true, 0);
  expect(screen.asked.at(-1)).toBe('old2 drawn');
  drawn(SECOND, ['old2'], 'old2');
  threadsSpent(VIEW, false, 0);
  expect(screen.asked.at(-1)).toBe('old1 drawn');
  read();
  drawn(FIRST, ['one', 'old1'], undefined);
  threadsSpent(VIEW, false, 0);
  expect(screen.asked.at(-1)).toBe('old1 now');
  // Asked for where it is, it isn't asked for again, though the diff couldn't show it.
  threadsSpent(VIEW, false, 0);
  expect(screen.asked.at(-1)).toBe('two drawn');
});

test('one whose file the comparison on screen leaves out shows in the whole diff', () => {
  list({ ...row('file', 0), subject: 'FILE' as const, line: null, originalLine: null });
  Object.assign(screen, { from: SECOND, files: ['src/b.ts'] });
  drawn(HEAD, [], undefined);
  threadsSpent(VIEW, true, 0);
  expect(screen.asked).toEqual(['file drawn']);
  expect(screen.compared).toEqual([{ from: null, to: HEAD }]);
  // The whole diff leaves it out too, as where a later commit took the file's changes back.
  strayed(VIEW, 'jump');
  screen.from = null;
  drawn(HEAD, [], undefined);
  threadsSpent(VIEW, true, 0);
  expect(screen.said).toEqual(['1 more unresolved thread in the panel']);
  expect(screen.asked).toEqual(['file drawn']);
});

test('says how many threads the panel lists that it can’t get to, rather than that there are none', () => {
  // One on a commit GitHub no longer has.
  list(row('one', 4), row('two', 9), row('gone', 5, null));
  threadsSpent(VIEW, true, 0);
  expect(screen.said).toEqual(['1 more unresolved thread in the panel']);
  // And two in files the diff can't draw.
  threadsSpent(VIEW, true, 2);
  expect(screen.said.at(-1)).toBe('3 more unresolved threads in the panel');
  expect(screen.compared).toEqual([]);
});

test('the next unresolved thread is one whatever the panel lists, round to the first after the last', () => {
  const tab = { kind: 'pull', id: VIEW, owner: 'rozed-dev', repo: 'e2e', number: 94 } as const;
  list(row('one', 4), { ...row('done', 6), resolved: true }, row('two', 9));
  filters.set(VIEW, { filter: 'all' });
  onTestFinished(() => filters.set(VIEW, { filter: 'unresolved' }));
  const stops = () => ['one', 'done', 'two'].filter((id) => stopsAt(VIEW, id));
  drawn(HEAD, ['one', 'done', 'two'], undefined);
  expect(stops()).toEqual(['one', 'done', 'two']);
  goToUnresolved(tab, () => {
    expect(stops()).toEqual(['one', 'two']);
    stoppedOn(VIEW, 'two');
    return false;
  });
  // Once it's there, `]t` goes by the panel again.
  expect(stops()).toEqual(['one', 'done', 'two']);
  goToUnresolved(tab, () => {
    threadsSpent(VIEW, true, 0);
    return false;
  });
  expect(screen.asked).toEqual(['one now']);
  threadsSpent(VIEW, true, 0);
  expect(screen.said).toEqual(['No more threads below']);
  // From a view with no diff on screen, the first.
  screen.drawn = false;
  goToUnresolved(tab, () => expect.unreachable());
  expect(screen.asked.at(-1)).toBe('one entered');
});

test('the next `]t` goes by the panel’s list again where that one was refused, or the reader left the header it waited at', () => {
  const tab = { kind: 'pull', id: VIEW, owner: 'rozed-dev', repo: 'e2e', number: 94 } as const;
  list(row('one', 4), { ...row('done', 6), resolved: true });
  filters.set(VIEW, { filter: 'all' });
  onTestFinished(() => filters.set(VIEW, { filter: 'unresolved' }));
  drawn(HEAD, ['one', 'done'], undefined);
  goToUnresolved(tab, () => false);
  expect(stopsAt(VIEW, 'done')).toBe(true);
  // At the header of a file whose lines are on their way, and of the next one like it.
  const waits = (): boolean => {
    strayed(VIEW, 'short');
    return true;
  };
  goToUnresolved(tab, waits);
  expect(stopsAt(VIEW, 'done')).toBe(false);
  strayed(VIEW, 'short');
  expect(stopsAt(VIEW, 'done')).toBe(false);
  // `j` there.
  strayed(VIEW, 'moved');
  expect(stopsAt(VIEW, 'done')).toBe(true);
  goToUnresolved(tab, waits);
  stoppedOn(VIEW, 'one');
  expect(stopsAt(VIEW, 'done')).toBe(true);
});

test('a thread asked for shows here, in the comparison that has it, or not at all, with why', () => {
  const tab = { kind: 'pull', id: VIEW, owner: 'rozed-dev', repo: 'e2e', number: 94 } as const;
  list(row('one', 4), row('old1', 5, FIRST), row('lost', 6, null));
  expect(showThread(tab, 'one')).toBe('here');
  expect(showThread(tab, 'lost')).toBe('why');
  expect(showThread(tab, 'deleted')).toBe('why');
  expect(screen.said).toEqual([
    'This thread’s commit is no longer on GitHub',
    'That thread was deleted elsewhere',
  ]);
  expect(showThread(tab, 'old1')).toBe('compare');
  // On its way.
  expect(neverShows(VIEW, 'old1', true)).toBeUndefined();
  // It failed, or was never asked for.
  screen.coming = undefined;
  expect(neverShows(VIEW, 'old1', false)).toMatchObject({ kind: 'compare', label: 'r1' });
});

test('a thread shown from another view has focus go to the code, unless it stays in a list beside it', () => {
  const tab = { kind: 'pull', id: VIEW, owner: 'rozed-dev', repo: 'e2e', number: 94 } as const;
  list(row('one', 4), row('old1', 5, FIRST));
  screen.shows = ['one'];
  enterThread(tab, 'one');
  enterThread(tab, 'one', true);
  enterThread(tab, 'old1', true);
  expect(screen.asked).toEqual(['one entered', 'one now, focus stays', 'old1 drawn, focus stays']);
});

test('a thread asked for never shows once its diff is drawn without it, it’s deleted, or the diff fails', () => {
  list(row('old1', 5, FIRST));
  drawn(FIRST, [], undefined);
  expect(neverShows(VIEW, 'old1', true)).toBeUndefined();
  screen.files = ['src/b.ts'];
  // The revisions say what's compared before the diff has it, and main which threads it shows.
  expect(neverShows(VIEW, 'old1', false)).toBeUndefined();
  screen.comparison = `base..${FIRST}`;
  expect(neverShows(VIEW, 'old1', true)).toBeUndefined();
  screen.comparison = null;
  const notHere = { kind: 'why', why: 'This thread’s lines aren’t in this diff' };
  expect(neverShows(VIEW, 'old1', true)).toEqual(notHere);
  screen.failure = 'Couldn’t read the changed files';
  expect(neverShows(VIEW, 'old1', false)).toEqual({ kind: 'why', why: screen.failure });
  const gone = { kind: 'why', why: 'That thread was deleted elsewhere' };
  expect(neverShows(VIEW, 'deleted', false)).toEqual(gone);
});

test('where a thread is written in is said before it shows there, or why it can’t be, by the diff’s own places', () => {
  const removed = { ...row('removed', 7), side: 'LEFT' as const };
  list(row('one', 4), row('old1', 5, FIRST), row('lost', 6, null), removed);
  expect(wayTo(VIEW, 'one')).toEqual({ where: 'a.ts · line 4' });
  expect(wayTo(VIEW, 'old1')).toEqual({ where: 'a.ts · line 5 · r1' });
  expect(wayTo(VIEW, 'lost')).toEqual({ why: 'This thread’s commit is no longer on GitHub' });
  // On a line it removed: in the whole diff, or a file it deletes, and not in what's new since the
  // reader last viewed the file, whose older side is no commit's.
  expect(wayTo(VIEW, 'removed')).toEqual({ where: 'a.ts · line 7, removed' });
  screen.change = 'deleted';
  expect(wayTo(VIEW, 'removed')).toEqual({ where: 'a.ts · line 7, removed' });
  Object.assign(screen, { change: 'modified', since: FIRST });
  expect(wayTo(VIEW, 'removed')).toEqual({ why: 'This thread’s lines aren’t in this diff' });
  expect(wayTo(VIEW, 'one')).toEqual({ where: 'a.ts · line 4' });
  // By the lines the diff it goes to has it on, which a push since moved.
  list({ ...row('moved', 2), writtenOn: SECOND, startLine: 4, line: 6, originalStartLine: 1 });
  screen.at = SECOND;
  expect(wayTo(VIEW, 'moved')).toEqual({ where: 'a.ts · lines 1–2' });
});

test.each<[ComparisonView['waitingFor'], string | undefined, string]>([
  ['git', undefined, 'Git wasn’t found'],
  ['local', 'cloning', 'Fetching local copy…'],
  ['local', 'failed', 'Can’t fetch the local copy'],
])('what waits for the local copy (%s, %s) can’t be written in yet', (waitingFor, local, why) => {
  list(row('one', 4), row('old1', 5, FIRST));
  Object.assign(screen, { waitingFor, local });
  expect(wayTo(VIEW, 'old1')).toEqual({ why });
  // One on screen needs none.
  expect(wayTo(VIEW, 'one')).toEqual({ where: 'a.ts · line 4' });
});
