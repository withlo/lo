// @vitest-environment jsdom
// `]t` past the threads the diff on screen shows: on to those the panel lists that it doesn't, as
// outdated ones, each in the diff the panel shows it in, back again with `[t`, and what it says of
// those it can't get to.

import { beforeEach, expect, test, vi } from 'vitest';

import type * as Notices from '../../../window/commands/notices.tsx';
import type * as DiffShared from '../../diff/window/shared.ts';
import type { Compared, ComparisonView, RevisionRow } from '../../revisions/contract.ts';
import type * as RevisionsShared from '../../revisions/window/shared.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { ThreadRow, ThreadsView } from '../contract.ts';
import { stoppedOn, stopsAt, threadsSpent } from './panel.ts';
import type * as Threads from './threads.ts';
import { held, listed } from './threads.ts';

const FIRST = 'f'.repeat(40);
const HEAD = 'h'.repeat(40);
const VIEW = 'view-beyond';

/** The diff on screen: its head, the threads it shows, and what was asked of it. */
const screen = vi.hoisted(() => ({
  at: '',
  shows: [] as string[],
  compared: [] as unknown[],
  asked: [] as string[],
  said: [] as string[],
}));

vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => ({ kind: 'pull', id: VIEW, owner: 'rozed-dev', repo: 'e2e', number: 94 }),
}));
vi.mock('../../diff/window/shared.ts', async (original) => ({
  ...(await original<typeof DiffShared>()),
  diffStateOf: () => ({ at: screen.at, comparison: null, compareFrom: null, start: null }),
  showThread: (_view: string, id: string, when: string) => {
    screen.asked.push(`${id} ${when}`);
    return true;
  },
}));
vi.mock('../../revisions/window/shared.ts', async (original) => ({
  ...(await original<typeof RevisionsShared>()),
  revisionsOf: (): ComparisonView => revisions(),
  comparisonComing: () => undefined,
  compareTo: (_view: string, compared: Compared) => {
    screen.compared.push(compared);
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
    revisions: [revision(FIRST, 1), revision(HEAD, 2)],
    base: { branch: 'main', commit: null },
    markers: { review: null, lastSeen: null },
    shown: HEAD,
    comparison: null,
    pending: null,
    offered: null,
    waitingFor: null,
    settled: true,
    nothingNewSince: null,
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

/** The diff at `head` is on screen, showing `ids`, with `]t`'s cursor on `on`. */
function drawn(head: string, ids: string[], on: string | undefined): void {
  Object.assign(screen, { at: head, shows: ids });
  stoppedOn(VIEW, on);
}

beforeEach(() => {
  Object.assign(screen, { compared: [], asked: [], said: [] });
  drawn(HEAD, ['one', 'two'], 'two');
});

test('`]t` goes on to outdated threads in the panel’s order, and `[t` back to the diff it left', () => {
  list(row('one', 4), row('old1', 5, FIRST), row('old2', 7, FIRST), row('two', 9));
  threadsSpent(VIEW, false, 0);
  expect(screen.said).toEqual(['No more unresolved threads above']);
  threadsSpent(VIEW, true, 0);
  expect(screen.compared).toEqual([{ from: null, to: FIRST }]);
  expect(screen.asked).toEqual(['old1 drawn']);
  // Until it's there, the diff on screen's own threads are its stops still.
  expect(stopsAt(VIEW, 'one')).toBe(true);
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

test('once the reader moves off the outdated thread, `]t` goes by the diff on screen again', () => {
  list(row('one', 4), row('two', 9), row('old1', 5, FIRST));
  threadsSpent(VIEW, true, 0);
  drawn(FIRST, ['old1'], 'old1');
  expect(stopsAt(VIEW, 'one')).toBe(false);
  stoppedOn(VIEW, undefined);
  expect(stopsAt(VIEW, 'one')).toBe(true);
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
