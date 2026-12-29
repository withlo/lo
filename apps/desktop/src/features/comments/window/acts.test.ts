// @vitest-environment jsdom
// What a change to a thread that was refused, didn't go, or may not have, shows where its card isn't
// on screen, as beside lines once its popover has closed: the dot on its thread's mark, its name
// saying what failed, while the card says it; and one toast for all those alike, whose "Show thread"
// shows the card and asks nothing of GitHub again. Wherever its card is on screen, in a popover or
// the flow, the card says it alone. One that ended with no window to hear it, the next to open says.

import type { ThreadView } from '@lo/ui/code';
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';

import type * as Notices from '../../../window/commands/notices.tsx';
import type * as TabShared from '../../tab/window/shared.ts';
import type * as Threads from './threads.ts';
import {
  actKey,
  type ActOutcome,
  type ActRow,
  type ReviewView,
  type ThreadCommentRow,
  type ThreadRow,
  type UnsaidAct,
} from '../contract.ts';
import type { Writing } from './fromrow.ts';
import {
  actNote,
  cancelDelete,
  closeAct,
  commentThere,
  confirmDelete,
  deleteAsking,
  edit,
  followFailures,
  leaveActs,
  markFailures,
  pageOf,
  remove,
  reply,
  resolveThread,
  sayUnsaidActs,
  takeActs,
  takeEarlyActs,
  threadFor,
  threw,
  type ThreadKeyTarget,
  whyNotOn,
  wantedOnPull,
} from './acts.ts';
import { acting, underWay } from './asked.ts';
import { sentId } from './outbox.ts';
import { held, layPosting, takeReview, takeThreads } from './threads.ts';

const said = vi.hoisted(() => ({
  toasts: [] as { title: string; body: string; more: Parameters<typeof Notices.notify>[2] }[],
  told: [] as string[],
  shown: [] as string[],
  /** Whether what says where a thread is has come. */
  placeable: true,
  /** What main answers as an edit is started. */
  editing: { kind: 'done' } as ActOutcome,
  /** What's asked for on threads' rows, by the thread. */
  fromRow: [] as { id: string; writing: Writing }[],
  resolves: 0,
  screen: 'v0' as string | undefined,
  resolve: (() => Promise.resolve({ kind: 'done' })) as () => Promise<unknown>,
  remove: (() => Promise.resolve({ kind: 'done' })) as () => Promise<unknown>,
  /**
   * The boxes opened: where, with a diff to draw them in or none yet, in the diff or on a block,
   * and what's in them.
   */
  opened: [] as { place: unknown; diff: boolean; home: unknown; draft: unknown }[],
  /** Where a new comment was asked for, and how it's sent. */
  commented: [] as [unknown, string][],
  /** Whether the diff is drawn, whether it's on screen, and whether it shows T1. */
  drawn: true,
  diffShown: false,
  placed: false,
  /** Whether a key or control on a thread is a code block's. */
  inBlock: false,
  /** Whether focus is in the diff, and the block's is only its popover pinned. */
  diffFocused: false,
  /** Whether that block shows the thread, beside lines, where a box is written on it. */
  writesInBlock: false,
  /** Whether the block draws a box it's asked to. */
  blockDraws: true,
  /** How many keys, clicks and wheel turns the reader has made. */
  inputs: 0,
  /** What was refused, and said so. */
  refused: [] as string[],
  /** Whether a draft of the edit was kept from before. */
  hadDraft: false,
  /** The edits whose drafts `i` started went, as no box opened for them, and the accounts'. */
  dropped: [] as unknown[],
  droppedAs: [] as string[],
  /** Who the view acts as. */
  login: 'rozed-bot',
  /** What's on screen's repo. */
  repo: 'e2e',
  /** The changes no window has said the end of, as main gives them until one says it has. */
  unsaid: [] as UnsaidAct[],
  /** What was asked to open again, which opens as view `v9`. */
  again: [] as unknown[],
  /** Who hears that another tab comes on screen, or what its diff is. */
  fronts: new Set<() => void>(),
}));

vi.mock('../../../window/commands/notices.tsx', async (original) => ({
  ...(await original<typeof Notices>()),
  notify: (title: string, body: string, more: Parameters<typeof Notices.notify>[2]) =>
    said.toasts.push({ title, body, more }),
  notices: () => said.toasts,
  withdraw(title: string, body: string) {
    said.toasts = said.toasts.filter((each) => each.title !== title || each.body !== body);
  },
  refuse: (title: string) => said.refused.push(title),
}));
vi.mock('./threads.ts', async (original) => ({
  ...(await original<typeof Threads>()),
  shownAt: () => (said.placed ? { file: 'a', side: 'new', line: 2 } : undefined),
}));
vi.mock('./Said.tsx', () => ({ tell: (text: string) => said.told.push(text) }));
vi.mock('./panel.ts', () => ({
  canEnter: () => said.placeable,
  enterThread: (tab: { id: string }, id: string) => said.shown.push(`${tab.id} ${id}`),
  comparisonFor: ({ writtenOn }: ThreadRow) =>
    writtenOn === null ? { why: 'Gone' } : { head: writtenOn, label: 'r1' },
}));
vi.mock('./fromrow.ts', () => ({
  writeFromRow: (_tab: unknown, id: string, writing: Writing) => said.fromRow.push({ id, writing }),
}));
vi.mock('./main.ts', () => ({
  main: () => ({
    resolve: () => {
      said.resolves += 1;
      return said.resolve();
    },
    remove: () => said.remove(),
    editing: () => Promise.resolve(said.editing),
    unsaidActs: () => Promise.resolve([...said.unsaid]),
    saidActs({ acts }: { acts: { pull: { number: number }; node: string }[] }) {
      const isSaid = ({ pull, act }: UnsaidAct) =>
        acts.some(({ node, pull: { number } }) => number === pull.number && node === actKey(act));
      said.unsaid = said.unsaid.filter((each) => !isSaid(each));
      return Promise.resolve();
    },
    openAgain(asked: unknown) {
      said.again.push(asked);
      return Promise.resolve('v9');
    },
  }),
  commentsJobs: () => ({ excerpts: ({ bodies }: { bodies: string[] }) => Promise.resolve(bodies) }),
}));
vi.mock('../../../window/inputs.ts', () => ({ inputsSoFar: () => said.inputs }));
vi.mock('./boxes.ts', () => ({
  canWrite: () => true,
  claimBriefly: () => {},
  comment: (_tab: unknown, target: unknown, how: string) => said.commented.push([target, how]),
  commentOnBlock: (_tab: unknown, target: unknown, how: string) =>
    said.commented.push([target, `${how} on block`]),
  IN_DIFF: { kind: 'diff' },
  placeBeside: (_view: string, { path, line }: ThreadRow, commit: string) => ({
    path,
    line,
    commit,
  }),
  dropStartedEdit: (_view: string, place: unknown, as: string) => {
    said.dropped.push(place);
    said.droppedAs.push(as);
  },
  hasBox: () => said.hadDraft,
  homeInBlock: () =>
    said.writesInBlock
      ? { kind: 'block', block: { at: { side: 'old', from: 7, to: 7 } } }
      : undefined,
  knowPull: () => {},
  loginOf: () => said.login,
  noDiff: () => 'Go to the diff first',
  offline: () => undefined,
  openAt: (
    _view: string,
    diff: unknown,
    home: { kind: string },
    place: unknown,
    _how: unknown,
    draft = '',
  ) => said.opened.push({ place, diff: diff !== undefined, home: home.kind, draft }),
  openInBlock: (_view: string, home: { kind: string }, place: unknown, draft: string) => {
    if (said.blockDraws) said.opened.push({ place, diff: false, home: home.kind, draft });
    return said.blockDraws;
  },
  takeBack: () => false,
  waitsForFile: () => false,
}));
vi.mock('../../diff/window/shared.ts', () => ({
  boxesChanged: () => {},
  writingDiff: () =>
    said.drawn
      ? { claimThread: () => () => {}, openThread: () => true, hasFocus: () => said.diffFocused }
      : undefined,
  diffOnScreen: () => said.diffShown,
  codeOnScreen: () => said.diffShown,
  showDiff: () => true,
  onDiffState(_view: string, listener: () => void) {
    said.fronts.add(listener);
    return () => said.fronts.delete(listener);
  },
}));
vi.mock('../../overview/window/shared.ts', () => ({
  writingBlockAsked: (_tab: string, _thread: string, elsewhere: boolean) =>
    said.inBlock && !(elsewhere && said.diffFocused) ? { block: { file: 'x0' } } : undefined,
}));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () =>
    said.screen === undefined
      ? undefined
      : { kind: 'pull', id: said.screen, owner: 'rozed-dev', repo: said.repo, number: 94 },
  namedIn: () => ({ owner: 'rozed-dev', repo: 'e2e', number: 94 }),
  showTabOf: () => Promise.resolve(),
  showInstead(id: string) {
    said.shown.push(`${id} timeline`);
    return true;
  },
  tabHolding: (id: string) => (id === 'v0' ? { kind: 'pull' } : undefined),
  onActiveTab(listener: () => void) {
    said.fronts.add(listener);
    return () => said.fronts.delete(listener);
  },
}));

const VIEW = 'v0';
const TAB = { kind: 'pull', id: VIEW, owner: 'rozed-dev', repo: 'e2e', number: 94 } as const;

function comment(overrides: Partial<ThreadCommentRow> = {}): ThreadCommentRow {
  return {
    id: 'C1',
    author: 'rozed-bot',
    authorType: 'User',
    body: 'Fixture C: Is doubling enough?',
    state: 'SUBMITTED',
    createdAt: '2026-11-13T11:55:00Z',
    url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r1',
    hidden: null,
    viewerCanUpdate: true,
    viewerCanDelete: true,
    review: null,
    ...overrides,
  };
}

function row(overrides: Partial<ThreadRow> = {}): ThreadRow {
  return {
    id: 'T1',
    path: 'src/backoff.ts',
    subject: 'LINE',
    side: 'RIGHT',
    startSide: null,
    line: 2,
    startLine: null,
    originalLine: 2,
    originalStartLine: null,
    outdated: false,
    resolved: false,
    currentOn: null,
    writtenOn: null,
    comments: [comment()],
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
    ...overrides,
  };
}

/** Thread `id` as the diff places it, under new line 2 of file `a`, marked unresolved. */
function placed(id = 'T1'): ThreadView {
  return {
    id,
    at: { file: 'a', side: 'new', line: 2 },
    open: true,
    version: 1,
    mark: { resolved: false, words: { lines: 'line 2', line: 'line 2' } },
  };
}

/** Resolving thread T1 as main says it stands. */
function resolving(stands: ActRow['stands']): ActRow {
  return { thread: 'T1', comment: null, change: 'resolve', stands };
}

/** What T1's mark says failed, as the diff would mark it now. */
function failedOn(): string | undefined {
  return markFailures(VIEW, [placed()])[0]?.mark?.failed;
}

/** The view's threads are `rows`. */
function mainHas(...rows: ThreadRow[]): void {
  takeThreads({
    id: VIEW,
    status: 'ready',
    threads: rows,
    missing: 0,
    compared: null,
    problem: null,
  });
}

beforeEach(() => {
  mainHas(row());
  threw.set(VIEW, new Map());
  Object.assign(said, {
    toasts: [],
    told: [],
    shown: [],
    placeable: true,
    editing: { kind: 'done' },
    fromRow: [],
    commented: [],
    resolves: 0,
    screen: VIEW,
    resolve: () => Promise.resolve({ kind: 'done' }),
    remove: () => Promise.resolve({ kind: 'done' }),
    opened: [],
    drawn: true,
    diffShown: false,
    placed: false,
    inBlock: false,
    diffFocused: false,
    writesInBlock: false,
    blockDraws: true,
    inputs: 0,
    refused: [],
    hadDraft: false,
    dropped: [],
    droppedAs: [],
    login: 'rozed-bot',
    repo: 'e2e',
    unsaid: [],
    again: [],
  });
  said.fronts.clear();
  leaveActs(VIEW);
});

afterEach(() => {
  acting.set(VIEW, new Map());
  threw.set(VIEW, new Map());
  document.body.replaceChildren();
});

/**
 * T1's card, as a code view draws it, at `top` on the page, 120 px tall: in a box 400 px tall
 * that clips what's scrolled out of it, where `clipped`.
 */
function card(top = 100, clipped = false): HTMLElement {
  const drawn = document.createElement('div');
  drawn.dataset.threadId = 'T1';
  drawn.getBoundingClientRect = () => new DOMRect(0, top, 400, 120);
  if (!clipped) {
    document.body.append(drawn);
    return drawn;
  }
  const box = document.createElement('div');
  box.style.overflowY = 'auto';
  box.getBoundingClientRect = () => new DOMRect(0, 0, 400, 400);
  box.append(drawn);
  document.body.append(box);
  return drawn;
}

describe('a resolve that didn’t go', () => {
  test('with its popover closed, one toast says so at danger tone, and its mark has the dot', () => {
    takeActs({ id: VIEW, login: 'rozed-bot', acts: [resolving('sending')] });
    takeActs({ id: VIEW, login: 'rozed-bot', acts: [resolving('notDone')] });
    expect(said.toasts).toEqual([
      {
        title: 'Couldn’t resolve the thread',
        body: 'GitHub didn’t respond.',
        more: expect.objectContaining({ tone: 'danger' }),
      },
    ]);
    expect(said.toasts[0]!.more?.action?.label).toBe('Show thread');
    // The toast says it to a screen reader: nothing else does.
    expect(said.told).toEqual([]);
    expect(failedOn()).toBe('couldn’t resolve the thread');
    // Said once, however often main says the same again.
    takeActs({ id: VIEW, login: 'rozed-bot', acts: [resolving('notDone')] });
    expect(said.toasts).toHaveLength(1);
  });

  test('one not confirmed is a warning, and its "Show thread" shows the thread, asking nothing again', async () => {
    takeActs({ id: VIEW, login: 'rozed-bot', acts: [resolving('sending')] });
    takeActs({ id: VIEW, login: 'rozed-bot', acts: [resolving('checking')] });
    takeActs({ id: VIEW, login: 'rozed-bot', acts: [resolving('unknown')] });
    expect(said.toasts).toHaveLength(1);
    const [toast] = said.toasts;
    expect(toast).toMatchObject({ title: 'Resolve not confirmed', more: { tone: 'warning' } });
    toast!.more?.action?.onClick();
    await Promise.resolve();
    await Promise.resolve();
    expect(said.shown).toEqual([`${VIEW} T1`]);
    expect(said.resolves).toBe(0);
    expect(failedOn()).toBe('resolve not confirmed');
  });

  test('with its popover open, the card says it, and a screen reader hears it: no toast', () => {
    card();
    takeActs({ id: VIEW, login: 'rozed-bot', acts: [resolving('sending')] });
    takeActs({ id: VIEW, login: 'rozed-bot', acts: [resolving('notDone')] });
    expect(said.toasts).toEqual([]);
    expect(said.told).toEqual(['Couldn’t resolve the thread. GitHub didn’t respond.']);
    // The mark has the dot all the same, while the card says it.
    expect(failedOn()).toBe('couldn’t resolve the thread');
  });

  test('in a tab not on screen, a toast says it', () => {
    card();
    said.screen = 'v1';
    takeActs({ id: VIEW, login: 'rozed-bot', acts: [resolving('sending')] });
    takeActs({ id: VIEW, login: 'rozed-bot', acts: [resolving('notDone')] });
    expect(said.toasts.map(({ title }) => title)).toEqual(['Couldn’t resolve the thread on #94']);
  });

  test('its card on screen in the flow, between lines or in a code block, says it: no toast', () => {
    card(300, true);
    takeActs({ id: VIEW, login: 'rozed-bot', acts: [resolving('sending')] });
    takeActs({ id: VIEW, login: 'rozed-bot', acts: [resolving('notDone')] });
    expect(said.toasts).toEqual([]);
  });

  test('its card in a view kept unseen and inert, as a middle view not shown, a toast says it', () => {
    const view = document.createElement('div');
    view.className = 'invisible';
    view.setAttribute('inert', '');
    view.append(card());
    document.body.append(view);
    takeActs({ id: VIEW, login: 'rozed-bot', acts: [resolving('sending')] });
    takeActs({ id: VIEW, login: 'rozed-bot', acts: [resolving('notDone')] });
    expect(said.toasts).toHaveLength(1);
  });

  test('its card scrolled out of what holds it, or hidden, a toast says it', () => {
    card(500, true);
    const hidden = card();
    hidden.hidden = true;
    hidden.checkVisibility = () => false;
    takeActs({ id: VIEW, login: 'rozed-bot', acts: [resolving('sending')] });
    takeActs({ id: VIEW, login: 'rozed-bot', acts: [resolving('notDone')] });
    expect(said.toasts).toHaveLength(1);
  });

  test('one Lo didn’t see go, as main says how they stand as the window starts, has no toast', () => {
    takeActs({ id: VIEW, login: 'rozed-bot', acts: [resolving('notDone')] });
    expect(said.toasts).toEqual([]);
    expect(failedOn()).toBe('couldn’t resolve the thread');
  });

  test('its note dismissed, the dot goes, and the diff is told to mark it again', () => {
    const changed: string[] = [];
    followFailures((view) => changed.push(view));
    expect(failedOn()).toBeUndefined();
    takeActs({ id: VIEW, login: 'rozed-bot', acts: [resolving('sending')] });
    takeActs({ id: VIEW, login: 'rozed-bot', acts: [resolving('notDone')] });
    expect(changed).toEqual([VIEW]);
    expect(failedOn()).toBe('couldn’t resolve the thread');
    closeAct(VIEW, resolving('notDone'));
    expect(changed).toEqual([VIEW, VIEW]);
    expect(failedOn()).toBeUndefined();
    // Nothing failed, nothing changes: the marks are left as they are.
    expect(markFailures(VIEW, [placed()])[0]).toEqual(placed());
  });
});

describe('a resolve whose write failed in Lo', () => {
  test('with its popover closed, a toast says so with what came back, and the mark has the dot', async () => {
    said.resolve = () => Promise.reject(new Error('The window lost main.'));
    await resolveThread(TAB, row());
    expect(said.toasts).toEqual([
      {
        title: 'Couldn’t resolve the thread',
        body: '',
        more: expect.objectContaining({ tone: 'danger', details: 'The window lost main.' }),
      },
    ]);
    expect(failedOn()).toBe('couldn’t resolve the thread');
    // Showing the thread asks nothing of GitHub again.
    said.toasts[0]!.more?.action?.onClick();
    await Promise.resolve();
    await Promise.resolve();
    expect(said.shown).toEqual([`${VIEW} T1`]);
    expect(said.resolves).toBe(1);
  });

  test('with its popover open, only the card says it', async () => {
    card();
    said.resolve = () => Promise.reject(new Error('The window lost main.'));
    await resolveThread(TAB, row());
    expect(said.toasts).toEqual([]);
    expect(failedOn()).toBe('couldn’t resolve the thread');
  });
});

/** T1's reply's box, as opened in the diff or on a block, with a diff to draw it in or none. */
function replyIn(home: string, diff = false) {
  return { place: { kind: 'reply', thread: 'T1' }, diff, home, draft: '' };
}

/** T1's C1's edit's box, as opened in the diff or on a block, with GitHub's text in it. */
function editIn(home: string, diff = false) {
  const place = { kind: 'edit', thread: 'T1', comment: 'C1' };
  return { place, diff, home, draft: 'Fixture C: Is doubling enough?' };
}

describe('a reply or an edit asked for on a code block', () => {
  const thread = { kind: 'thread', thread: 'T1' } as const;

  test('beside lines, is written on the block, in its popover, the diff on screen or not', async () => {
    said.inBlock = true;
    said.writesInBlock = true;
    reply(TAB, thread);
    await edit(TAB, thread);
    said.diffShown = true;
    said.placed = true;
    reply(TAB, thread);
    expect(said.opened).toEqual([replyIn('block'), editIn('block'), replyIn('block')]);
    expect(said.refused).toEqual([]);
    expect(said.shown).toEqual([]);
  });

  test('with the code beside, asked for in the diff on a thread a block has pinned, writes in the diff', async () => {
    // The block's popover is pinned on T1, and focus is in the diff.
    said.inBlock = true;
    said.writesInBlock = true;
    said.diffFocused = true;
    said.diffShown = true;
    said.placed = true;
    reply(TAB, thread);
    await edit(TAB, thread);
    expect(said.opened).toEqual([replyIn('diff', true), editIn('diff', true)]);
  });

  test('where the block can’t draw it, with the diff off screen, says to go to the diff first, and opens nothing', async () => {
    said.inBlock = true;
    said.writesInBlock = true;
    said.blockDraws = false;
    said.placed = true;
    reply(TAB, thread);
    await edit(TAB, thread);
    expect(said.refused).toEqual(['Go to the diff first', 'Go to the diff first']);
    expect(said.opened).toEqual([]);
  });

  test('where the block can’t draw it, with the diff on screen, writes in the diff', async () => {
    said.inBlock = true;
    said.writesInBlock = true;
    said.blockDraws = false;
    said.diffShown = true;
    said.placed = true;
    reply(TAB, thread);
    await edit(TAB, thread);
    expect(said.opened).toEqual([replyIn('diff', true), editIn('diff', true)]);
    expect(said.refused).toEqual([]);
  });

  test('between lines, with the diff never drawn, says to go to the diff first, and opens nothing', async () => {
    said.inBlock = true;
    said.drawn = false;
    reply(TAB, thread);
    await edit(TAB, thread);
    expect(said.refused).toEqual(['Go to the diff first', 'Go to the diff first']);
    expect(said.opened).toEqual([]);
    expect(said.shown).toEqual([]);
  });

  test('between lines, with the diff drawn but hidden, says the same, and opens nothing in it', async () => {
    said.inBlock = true;
    said.placed = true;
    reply(TAB, thread);
    await edit(TAB, thread);
    expect(said.refused).toEqual(['Go to the diff first', 'Go to the diff first']);
    expect(said.opened).toEqual([]);
    expect(said.shown).toEqual([]);
  });

  test('between lines, with the diff on screen, as with the code beside, writes in the diff', async () => {
    said.inBlock = true;
    said.diffShown = true;
    said.placed = true;
    reply(TAB, thread);
    await edit(TAB, thread);
    expect(said.opened).toEqual([replyIn('diff', true), editIn('diff', true)]);
    expect(said.refused).toEqual([]);
  });

  test('from anywhere else, with the diff off screen, the diff hasn’t the thread', async () => {
    said.placed = true;
    reply(TAB, thread);
    await edit(TAB, thread);
    expect(said.refused).toEqual([
      'This thread isn’t in this diff',
      'This thread isn’t in this diff',
    ]);
    expect(said.opened).toEqual([]);
  });

  test('an edit the reader moved on from while it was asked for opens nothing', async () => {
    said.inBlock = true;
    said.writesInBlock = true;
    // Focus gone from its block.
    let asked = edit(TAB, thread);
    said.inBlock = false;
    await asked;
    // Between lines, written in the diff, which went off screen.
    said.inBlock = true;
    said.writesInBlock = false;
    said.diffShown = true;
    said.placed = true;
    asked = edit(TAB, thread);
    said.diffShown = false;
    await asked;
    said.writesInBlock = true;
    // A key typed meanwhile.
    asked = edit(TAB, thread);
    said.inputs += 1;
    await asked;
    // Another tab on screen, as when its own has closed.
    asked = edit(TAB, thread);
    said.screen = 'v1';
    await asked;
    expect(said.opened).toEqual([]);
    expect(said.refused).toEqual([]);
    // Each draft main started for it goes, as an untouched edit's does.
    const place = { kind: 'edit', thread: 'T1', comment: 'C1' };
    expect(said.dropped).toEqual([place, place, place, place]);
    // One kept from before stays.
    said.hadDraft = true;
    asked = edit(TAB, thread);
    await asked;
    expect(said.dropped).toHaveLength(4);
    // Nothing done meanwhile, it opens.
    said.hadDraft = false;
    said.screen = VIEW;
    await edit(TAB, thread);
    expect(said.opened).toEqual([editIn('block')]);
    expect(said.dropped).toHaveLength(4);
  });

  test('an edit the block can’t draw, with the diff off screen, lets the draft it started go', async () => {
    said.inBlock = true;
    said.writesInBlock = true;
    said.blockDraws = false;
    await edit(TAB, thread);
    expect(said.refused).toEqual(['Go to the diff first']);
    expect(said.dropped).toEqual([{ kind: 'edit', thread: 'T1', comment: 'C1' }]);
  });
});

describe('an act on a thread’s row, in the threads panel or the timeline', () => {
  const inList = { kind: 'thread', thread: 'T1', row: true } as const;

  test('writes in the diff, whatever a block has pinned', async () => {
    mainHas(row({ writtenOn: 'c1' }));
    said.inBlock = true;
    said.writesInBlock = true;
    reply(TAB, inList);
    await edit(TAB, inList);
    commentThere(TAB, inList, 'now');
    expect(said.opened).toEqual([]);
    expect(said.fromRow.map(({ id, writing }) => [id, writing.place(), writing.how])).toEqual([
      ['T1', { kind: 'reply', thread: 'T1' }, 'review'],
      ['T1', { kind: 'edit', thread: 'T1', comment: 'C1' }, 'review'],
      // On the revision whose diff will show the thread, until it does.
      ['T1', { path: 'src/backoff.ts', line: 2, commit: 'c1' }, 'now'],
    ]);
    // An edit is from the comment as it is, once main has started its draft.
    const { text, start } = said.fromRow[1]!.writing;
    expect(text).toBe('Fixture C: Is doubling enough?');
    expect(await start?.()).toBeUndefined();
    said.editing = { kind: 'refused', refusal: { kind: 'gone' } };
    expect(await start?.()).toBe('That comment was deleted elsewhere');
    expect(said.refused).toHaveLength(1);
  });

  test('that can’t be made says why and goes nowhere', async () => {
    mainHas(row({ viewerCanReply: false, comments: [comment({ author: 'mira-chen' })] }));
    reply(TAB, inList);
    await edit(TAB, inList);
    remove(TAB, inList);
    expect(said.refused).toHaveLength(3);
    // On a commit GitHub no longer has, with none on screen.
    commentThere(TAB, inList, 'review');
    expect(said.refused.at(-1)).toBe('Go to the diff first');
    expect(said.fromRow).toEqual([]);
  });

  test('asks about a delete where the reader is, of that thread, saying which comment goes', () => {
    const theirs = comment({ id: 'C2', author: 'mira-chen', viewerCanDelete: false });
    mainHas(row(), row({ id: 'T2', comments: [theirs, comment({ id: 'C3' })] }));
    // The diff has its cursor on the first, whose card is on screen.
    said.diffShown = true;
    said.diffFocused = true;
    said.placed = true;
    remove(TAB, { ...inList, thread: 'T2' });
    expect(deleteAsking()).toMatchObject({
      thread: 'T2',
      comment: 'C3',
      which: 'It’s your reply in mira-chen’s thread on backoff.ts, line 2.',
    });
    expect(said.fromRow).toEqual([]);
    // Its card shows which it is.
    remove(TAB, { kind: 'thread', thread: 'T2' });
    expect(deleteAsking()?.which).toBeUndefined();
    cancelDelete();
  });
});

test('another comment on a thread’s line goes where the thread is asked from', () => {
  const thread = { kind: 'thread', thread: 'T1' } as const;
  said.diffShown = true;
  said.placed = true;
  commentThere(TAB, thread, 'review');
  // From its popover on a code block, that block's line.
  said.inBlock = true;
  said.writesInBlock = true;
  commentThere(TAB, thread, 'review');
  expect(said.commented).toEqual([
    [{ kind: 'line', at: { file: 'a', side: 'new', line: 2 } }, 'review'],
    [{ kind: 'line', at: { file: 'x0', side: 'old', line: 7 } }, 'review on block'],
  ]);
  said.inBlock = false;
  said.placed = false;
  commentThere(TAB, thread, 'review');
  expect(said.refused).toEqual(['This thread isn’t in this diff']);
});

/** T1's page, with its comment `id` named, if one is. */
function page(id?: string) {
  return pageOf(VIEW, { kind: 'thread', thread: 'T1', comment: id });
}

test('a thread’s page is its first comment’s, or the one named, once GitHub has it', () => {
  const second = comment({
    id: 'C2',
    url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r2',
  });
  const going = comment({ id: sentId('s1'), sent: 's1', url: '' });
  mainHas(row({ comments: [comment(), second, going] }));
  expect(page()).toEqual({ url: comment().url });
  expect(page('C2')).toEqual({ url: second.url });
  expect(page(sentId('s1'))).toEqual({ why: 'Sending…' });
});

describe('a comment’s own menu', () => {
  test('dims Edit and Delete on a comment that isn’t yours, or is gone, with why, and not on yours', () => {
    const theirs = comment({ id: 'C2', author: 'mira-chen', viewerCanUpdate: false });
    mainHas(row({ comments: [comment(), theirs] }));
    expect(whyNotOn(VIEW, onT1('C1'), 'edit')).toBeUndefined();
    expect(whyNotOn(VIEW, onT1('C1'), 'delete')).toBeUndefined();
    expect(whyNotOn(VIEW, onT1('C2'), 'edit')).toMatch(/\byours\b/);
    expect(whyNotOn(VIEW, onT1('C2'), 'delete')).toMatch(/\byours\b/);
    expect(whyNotOn(VIEW, onT1('C9'), 'delete')).toMatch(/\bdeleted\b/);
    // Naming no comment, its key acts on your newest.
    expect(whyNotOn(VIEW, onT1(), 'edit')).toBeUndefined();
  });

  test('dims them on a thread with none of yours, unless one of yours may not have been read', () => {
    const [second, third] = ['C2', 'C3'].map((id) => comment({ id, author: 'mira-chen' }));
    mainHas(row({ comments: [second!] }));
    expect(whyNotOn(VIEW, onT1(), 'edit')).toBe('This comment isn’t yours');
    const thread = row({ comments: [second!, third!] });
    mainHas(thread);
    expect(whyNotOn(VIEW, onT1(), 'edit')).toBe('None of these comments are yours');
    expect(whyNotOn(VIEW, onT1(), 'delete')).toBe('None of these comments are yours');
    const view = { id: VIEW, threads: [thread], compared: null, problem: null };
    takeThreads({ ...view, status: 'ready', missing: 1 });
    expect(whyNotOn(VIEW, onT1(), 'edit')).toBeUndefined();
    takeThreads({ ...view, status: 'loading', missing: 0 });
    expect(whyNotOn(VIEW, onT1(), 'edit')).toBeUndefined();
  });

  test('says one on its way is being sent, and acts on it by the ID it had once GitHub has it', () => {
    const mine = comment({ id: sentId('s1'), sent: 's1' });
    const started = row({
      id: sentId('s2'),
      comments: [comment({ id: sentId('s2'), sent: 's2' })],
    });
    mainHas(row({ comments: [comment(), mine] }), started);
    expect(whyNotOn(VIEW, onT1(sentId('s1')), 'edit')).toBe('Sending…');
    expect(whyNotOn(VIEW, onT1(sentId('s1')), 'delete')).toBe('Sending…');
    expect(whyNotOn(VIEW, onT1('C1'), 'edit')).toBeUndefined();
    // Nor can anything be asked of the thread one starts.
    expect(threadFor(VIEW, { kind: 'thread', thread: sentId('s2') })).toBe('Sending…');
    const made = row({ id: 'T2', comments: [comment({ id: 'C2', sent: 's2' })] });
    mainHas(row({ comments: [comment(), { ...mine, id: 'C3' }] }), made);
    expect(whyNotOn(VIEW, onT1(sentId('s1')), 'delete')).toBeUndefined();
    expect(threadFor(VIEW, { kind: 'thread', thread: sentId('s2') })).toBe(made);
  });
});

/** Thread `T1` as a menu's target, from one of its comments' own, or from the thread's. */
function onT1(id?: string): ThreadKeyTarget {
  return id === undefined
    ? { kind: 'thread', thread: 'T1' }
    : { kind: 'thread', thread: 'T1', comment: id };
}

/** Main's answer to a request, given when the test says. */
function answerLater(): { asked: () => Promise<unknown>; answer: (outcome: unknown) => void } {
  let answer: ((outcome: unknown) => void) | undefined;
  return {
    asked: () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
    answer: (outcome) => answer?.(outcome),
  };
}

/** GitHub's refusal of a change once it was on its way, as main answers it. */
const REFUSED = { kind: 'refused', refusal: { kind: 'github', message: 'GitHub refused it.' } };

/** What the toasts showing say. */
function toasts(): string[] {
  return said.toasts.map(({ title, body }) => (body === '' ? title : `${title}: ${body}`));
}

/** Has timers run as the test says, until it ends: a comment that comes back is drawn first. */
function clocked(): () => void {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  return () => vi.runAllTimers();
}

/** Deleting your comment IC_1 on the pull request itself, as main says it stands. */
function deleting(stands: ActRow['stands']): ActRow {
  return { thread: null, comment: 'IC_1', change: 'delete', stands };
}

/** Deletes your comment `id` in thread `thread`, as the question's Delete does. */
function deleteIn(thread: string | null, id: string, pending = false): Promise<void> {
  return confirmDelete({
    tab: TAB,
    as: 'rozed-bot',
    thread,
    comment: id,
    body: 'Ship it.',
    pending,
    onlyComment: thread !== null,
  });
}

/** Deletes your comment IC_1 on the pull request itself. */
function deleteOnPull(): Promise<void> {
  return deleteIn(null, 'IC_1');
}

/** T1 as the window draws it, if it does. */
function shownT1(): ThreadRow | undefined {
  return held.get(VIEW).threads?.threads.find(({ id }) => id === 'T1');
}

/** What main says of changes to the view's threads: `acts`. */
function mainSays(...acts: ActRow[]): void {
  takeActs({ id: VIEW, login: said.login, acts });
}

/** T1 as GitHub has it once it's resolved. */
const RESOLVED = row({ resolved: true, viewerCanResolve: false, viewerCanUnresolve: true });

describe('a change shows as done from the press', () => {
  test('a resolve, until main’s threads have it, said once', async () => {
    const main = answerLater();
    said.resolve = main.asked;
    const going = resolveThread(TAB, row());
    expect(shownT1()).toEqual(RESOLVED);
    expect(said.told).toEqual(['Resolved thread']);
    mainSays(resolving('sending'));
    expect(shownT1()).toEqual(RESOLVED);
    mainHas(RESOLVED);
    mainSays();
    main.answer({ kind: 'done' });
    await going;
    expect(shownT1()).toEqual(RESOLVED);
    expect(acting.get(VIEW).size).toBe(0);
    expect(said.told).toEqual(['Resolved thread']);
  });

  test('while it’s on its way, another to the same thread is refused, saying so, and asks nothing', async () => {
    const main = answerLater();
    said.resolve = main.asked;
    const going = resolveThread(TAB, row());
    await resolveThread(TAB, shownT1()!);
    remove(TAB, { kind: 'thread', thread: 'T1' });
    expect(said.refused).toEqual(['Resolving…', 'Resolving…']);
    expect(said.resolves).toBe(1);
    // Done, it's the reader's to change again at once, though the threads aren't read yet.
    main.answer({ kind: 'done' });
    await going;
    expect(shownT1()).toEqual(RESOLVED);
    said.resolve = main.asked;
    const back = resolveThread(TAB, shownT1()!);
    expect(shownT1()).toEqual(row());
    main.answer({ kind: 'done' });
    await back;
    expect(shownT1()).toEqual(row());
    expect(said.refused).toHaveLength(2);
  });

  test('a resolve in a thread your review is on its way with waits for it, saying so', async () => {
    const mine = comment({ state: 'PENDING', review: 'PRR_1' });
    mainHas(row({ comments: [mine], viewerCanResolve: false }));
    await resolveThread(TAB, shownT1()!);
    layPosting(VIEW, { id: 'PRR_1', stands: 'going' });
    onTestFinished(() => layPosting(VIEW, undefined));
    await resolveThread(TAB, shownT1()!);
    expect(said.refused).toEqual(['Submit your review to resolve this thread', 'Submitting…']);
    expect(said.resolves).toBe(0);
  });

  test('taken before main’s threads have it, it shows until they’re read again, whatever they say then', async () => {
    await resolveThread(TAB, row());
    mainSays(resolving('sending'));
    mainSays();
    expect(shownT1()).toEqual(RESOLVED);
    // Unresolved on github.com since.
    mainHas(row());
    expect(shownT1()).toEqual(row());
    expect(acting.get(VIEW).size).toBe(0);
  });

  test('taken before main’s threads have it, a read that finds nothing changed ends it too', async () => {
    const same = row();
    mainHas(same);
    await resolveThread(TAB, same);
    expect(shownT1()).toEqual(RESOLVED);
    mainHas(same);
    expect(shownT1()).toEqual(same);
    expect(acting.get(VIEW).size).toBe(0);
  });

  test('a delete of a pending comment takes it out of the review that counted it as it was asked', async () => {
    const review: ReviewView = {
      id: VIEW,
      review: { kind: 'pending', id: 'R1', commit: null, comments: 2 },
    };
    mainHas(row({ comments: [comment({ state: 'PENDING' })] }));
    takeReview(review);
    await deleteIn('T1', 'C1', true);
    // Main counts it until the review is read again, though its threads may no longer have it.
    expect(acting.get(VIEW).get('T1')?.countedIn).toBe(review);
    expect(held.get(VIEW).review?.review).toMatchObject({ kind: 'pending', comments: 1 });
    takeReview({ id: VIEW, review: { kind: 'none' } });
  });

  test('a delete of a thread’s only comment takes the thread, which comes back where GitHub refuses it', async () => {
    const drawn = clocked();
    const main = answerLater();
    said.remove = main.asked;
    const going = deleteIn('T1', 'C1');
    expect(shownT1()).toBeUndefined();
    expect(said.told).toEqual(['Deleted comment']);
    main.answer(REFUSED);
    await going;
    expect(shownT1()).toEqual(row());
    // Said once it's drawn again, and seen not to be on screen.
    expect(toasts()).toEqual([]);
    drawn();
    expect(toasts()).toEqual(['Couldn’t delete the comment: GitHub refused it.']);
    expect(failedOn()).toBe('couldn’t delete the comment');
  });

  test('its answer lost, it shows while Lo looks, and as main finds it', async () => {
    said.resolve = () => Promise.resolve({ kind: 'lost' });
    await resolveThread(TAB, row());
    mainSays(resolving('checking'));
    expect(shownT1()).toEqual(RESOLVED);
    mainSays(resolving('notDone'));
    expect(shownT1()).toEqual(row());
    expect(failedOn()).toBe('couldn’t resolve the thread');
    // Found, it shows until the threads are read again.
    await resolveThread(TAB, row());
    mainSays(resolving('checking'));
    mainSays();
    expect(shownT1()).toEqual(RESOLVED);
    expect(said.told).toEqual(['Resolved thread', 'Resolved thread']);
  });
});

describe('a delete Lo looks for', () => {
  /** Main says of the delete of T1's comment that it's looked for. */
  const looked = { thread: 'T1', comment: 'C1', change: 'delete', stands: 'checking' } as const;

  beforeEach(async () => {
    said.remove = () => Promise.resolve({ kind: 'lost' });
    await deleteIn('T1', 'C1');
    mainSays(looked);
    said.told = [];
  });

  test('has its comment back once a look found it, says so, and lets nothing else be asked of it', () => {
    expect(shownT1()).toBeUndefined();
    mainSays({ ...looked, back: true });
    expect(shownT1()).toEqual(row());
    expect(said.told).toEqual(['Delete not confirmed yet']);
    for (const change of ['edit', 'delete'] as const) {
      expect(whyNotOn(VIEW, onT1('C1'), change)).toBe('Deleting…');
    }
    // Said once, however often main says it.
    mainSays({ ...looked, back: true });
    expect(said.told).toHaveLength(1);
  });

  test('that went after all takes the comment again, and says so', () => {
    mainSays({ ...looked, back: true });
    mainSays();
    expect(shownT1()).toBeUndefined();
    expect(said.told).toEqual(['Delete not confirmed yet', 'Deleted comment']);
    mainHas();
    expect(acting.get(VIEW).size).toBe(0);
  });

  test.each([
    ['says so in a toast, with its card off screen', undefined, 1],
    ['says nothing where the review that waited for it does', 'C1', 0],
    ['says so where that didn’t go for another', 'C2', 1],
  ])('that didn’t go %s', (_, without, says) => {
    if (without !== undefined) layPosting(VIEW, { id: 'R1', stands: 'left', without: [without] });
    onTestFinished(() => layPosting(VIEW, undefined));
    const drawn = clocked();
    mainSays({ ...looked, back: true });
    mainSays({ ...looked, stands: 'notDone' });
    drawn();
    expect(shownT1()).toEqual(row());
    expect(toasts()).toHaveLength(says);
    // Its card says it whichever.
    expect(failedOn()).toBe('couldn’t delete the comment');
  });
});

/** Main says how the delete of T1's comment stands. */
function deleteStands(stands: ActRow['stands']): void {
  mainSays({ thread: 'T1', comment: 'C1', change: 'delete', stands });
}

describe('a delete that a review didn’t go for, said by the review', () => {
  beforeEach(async () => {
    said.remove = () => Promise.resolve({ kind: 'lost' });
    await deleteIn('T1', 'C1');
    deleteStands('checking');
    layPosting(VIEW, { id: 'R1', stands: 'left', without: ['C1'] });
    return () => layPosting(VIEW, undefined);
  });

  test('says it itself once it’s asked again, and refused again, with its card off screen', async () => {
    const drawn = clocked();
    deleteStands('notDone');
    drawn();
    expect(toasts()).toEqual([]);
    said.remove = () => Promise.resolve(REFUSED);
    await deleteIn('T1', 'C1');
    drawn();
    expect(toasts()).toEqual(['Couldn’t delete the comment: GitHub refused it.']);
  });

  test('says it itself once Lo looks again', () => {
    const drawn = clocked();
    deleteStands('unknown');
    drawn();
    expect(toasts()).toEqual([]);
    deleteStands('checking');
    deleteStands('unknown');
    drawn();
    expect(toasts()).toHaveLength(1);
  });
});

describe('what main’s acts said of a change before its answer, coming after it', () => {
  test('a resolve refused before they said it was on its way shows nothing of it', async () => {
    const main = answerLater();
    said.resolve = main.asked;
    const going = resolveThread(TAB, row());
    main.answer(REFUSED);
    await going;
    expect(toasts()).toHaveLength(1);
    mainSays(resolving('waiting'));
    mainSays(resolving('sending'));
    expect(shownT1()).toEqual(row());
    mainSays();
    expect(shownT1()).toEqual(row());
    expect(failedOn()).toBe('couldn’t resolve the thread');
    expect(toasts()).toHaveLength(1);
    // What main says after its answer is taken as ever.
    mainSays(resolving('sending'));
    expect(shownT1()).toEqual(RESOLVED);
  });

  test('a resolve refused while they said it was on its way goes back at once', async () => {
    const main = answerLater();
    said.resolve = main.asked;
    const going = resolveThread(TAB, row());
    mainSays(resolving('sending'));
    main.answer(REFUSED);
    await going;
    expect(shownT1()).toEqual(row());
    mainSays();
    expect(shownT1()).toEqual(row());
  });

  test('a resolve refused once they said it no longer was goes back at once, as ever', async () => {
    const main = answerLater();
    said.resolve = main.asked;
    const going = resolveThread(TAB, row());
    mainSays(resolving('sending'));
    mainSays();
    // Main alone says how it went, in its answer.
    expect(shownT1()).toEqual(RESOLVED);
    main.answer(REFUSED);
    await going;
    expect(shownT1()).toEqual(row());
    // Asked again, what main says of it is taken.
    said.resolve = () => new Promise(() => {});
    void resolveThread(TAB, row());
    mainSays(resolving('sending'));
    expect(acting.get(VIEW).get('T1')?.stands).toBe('sending');
  });

  test('a resolve main refused at once leaves what they say of the thread be', async () => {
    // Another change to it is on its way, from another tab of the pull request.
    said.resolve = () => Promise.resolve({ kind: 'refused', refusal: { kind: 'busy' } });
    await resolveThread(TAB, row());
    expect(shownT1()).toEqual(row());
    mainSays(resolving('sending'));
    expect(shownT1()).toEqual(RESOLVED);
  });

  test('a delete on the pull request shows until it’s refused, in either order', async () => {
    const drawn = clocked();
    const main = answerLater();
    said.remove = main.asked;
    let going = deleteOnPull();
    mainSays(deleting('sending'));
    mainSays();
    expect(underWay(acting.get(VIEW).get('IC_1'))).toBe(true);
    main.answer(REFUSED);
    await going;
    expect(underWay(acting.get(VIEW).get('IC_1'))).toBe(false);
    drawn();
    // The timeline isn't on screen, with the comment's note.
    expect(said.toasts).toMatchObject([
      {
        title: 'Couldn’t delete the comment',
        body: 'GitHub refused it.',
        more: { action: { label: 'Show comment' } },
      },
    ]);
    said.inputs = 3;
    said.toasts[0]!.more?.action?.onClick();
    await Promise.resolve();
    expect(said.shown).toEqual([`${VIEW} timeline`]);
    expect(wantedOnPull.get(VIEW)).toEqual({ comment: 'IC_1', inputs: 3 });
    said.toasts = [];
    going = deleteOnPull();
    main.answer(REFUSED);
    await going;
    mainSays(deleting('sending'));
    mainSays();
    expect(underWay(acting.get(VIEW).get('IC_1'))).toBe(false);
    drawn();
    expect(toasts()).toHaveLength(1);
  });

  test('a delete on the pull request GitHub took is said once, and stays done, in either order', async () => {
    const main = answerLater();
    said.remove = main.asked;
    let going = deleteOnPull();
    mainSays(deleting('sending'));
    mainSays();
    main.answer({ kind: 'done' });
    await going;
    expect(underWay(acting.get(VIEW).get('IC_1'))).toBe(true);
    leaveActs(VIEW);
    going = deleteOnPull();
    main.answer({ kind: 'done' });
    await going;
    mainSays(deleting('sending'));
    mainSays();
    expect(underWay(acting.get(VIEW).get('IC_1'))).toBe(true);
    expect(said.told).toEqual(['Deleted comment', 'Deleted comment']);
  });
});

describe('a change GitHub refused', () => {
  beforeEach(() => {
    said.resolve = () => Promise.resolve(REFUSED);
  });

  test('says so on its card, with why, until it’s asked again or the thread shows it', async () => {
    card();
    await resolveThread(TAB, row());
    expect(toasts()).toEqual([]);
    expect(said.told).toEqual([
      'Resolved thread',
      'Couldn’t resolve the thread. GitHub refused it.',
    ]);
    const note = { title: 'Couldn’t resolve the thread', text: 'GitHub refused it.', again: 'try' };
    expect(actNote(acting.get(VIEW).get('T1'), row(), false)).toEqual(note);
    // Main says nothing of it any more, and the threads are read again.
    mainSays();
    mainHas(row());
    expect(failedOn()).toBe('couldn’t resolve the thread');
    // Dismissed, then asked and refused again, it says so again.
    closeAct(VIEW, acting.get(VIEW).get('T1')!);
    expect(failedOn()).toBeUndefined();
    await resolveThread(TAB, row());
    expect(failedOn()).toBe('couldn’t resolve the thread');
    // Resolved elsewhere since.
    mainHas(RESOLVED);
    expect(failedOn()).toBeUndefined();
  });

  test('with its card off screen, says so in a toast, one for all those refused for one reason', async () => {
    const rows = ['T1', 'T2', 'T3'].map((id) => row({ id }));
    mainHas(...rows);
    await resolveThread(TAB, rows[0]!);
    expect(toasts()).toEqual(['Couldn’t resolve the thread: GitHub refused it.']);
    await resolveThread(TAB, rows[1]!);
    await resolveThread(TAB, rows[2]!);
    expect(toasts()).toEqual(['Couldn’t resolve 3 threads: GitHub refused it.']);
    said.toasts[0]!.more?.action?.onClick();
    await Promise.resolve();
    await Promise.resolve();
    expect(said.shown).toEqual([`${VIEW} T1`]);
    // For another reason, or of another kind, it's another; and once it has gone, the count is over.
    said.resolve = () => Promise.resolve({ kind: 'refused', refusal: { kind: 'signIn' } });
    await resolveThread(TAB, rows[0]!);
    expect(toasts()).toHaveLength(2);
    said.toasts = [];
    said.resolve = () => Promise.resolve(REFUSED);
    await resolveThread(TAB, rows[1]!);
    expect(toasts()).toEqual(['Couldn’t resolve the thread: GitHub refused it.']);
  });

  test('the toast leaves out one asked again that went since, and shows one that didn’t', async () => {
    const rows = [row(), row({ id: 'T2' }), row({ id: 'T3' })];
    mainHas(...rows);
    await resolveThread(TAB, rows[0]!);
    await resolveThread(TAB, rows[1]!);
    said.resolve = () => Promise.resolve({ kind: 'done' });
    await resolveThread(TAB, rows[0]!);
    said.resolve = () => Promise.resolve(REFUSED);
    await resolveThread(TAB, rows[2]!);
    expect(toasts()).toEqual(['Couldn’t resolve 2 threads: GitHub refused it.']);
    said.toasts[0]!.more?.action?.onClick();
    await Promise.resolve();
    await Promise.resolve();
    expect(said.shown).toEqual([`${VIEW} T2`]);
  });

  test('from another tab, or once its own has closed, names the pull request', async () => {
    said.screen = 'v1';
    const rows = [row(), row({ id: 'T2' })];
    mainHas(...rows);
    await resolveThread(TAB, rows[0]!);
    await resolveThread(TAB, rows[1]!);
    expect(toasts()).toEqual(['Couldn’t resolve 2 threads on #94: GitHub refused it.']);
    said.toasts = [];
    // One of another repo's may have the same number.
    said.repo = 'playground';
    await resolveThread(TAB, rows[0]!);
    expect(toasts()).toEqual([
      'Couldn’t resolve the thread on rozed-dev/e2e#94: GitHub refused it.',
    ]);
    said.repo = 'e2e';
    said.toasts = [];
    const main = answerLater();
    said.resolve = main.asked;
    const going = resolveThread(TAB, rows[0]!);
    // Its tab closes, and what Lo knew of its changes goes with it.
    acting.set(VIEW, new Map());
    main.answer(REFUSED);
    await going;
    expect(said.toasts).toMatchObject([
      {
        title: 'Couldn’t resolve the thread on #94',
        body: 'GitHub refused it.',
        more: { action: undefined, tone: 'danger' },
      },
    ]);
  });

  test('of a thread deleted elsewhere, says so in a toast alone, as its card goes too', async () => {
    card();
    said.resolve = () => Promise.resolve({ kind: 'refused', refusal: { kind: 'gone' } });
    await resolveThread(TAB, row());
    expect(said.toasts).toMatchObject([
      { title: 'Couldn’t resolve the thread', more: { action: undefined } },
    ]);
    expect(failedOn()).toBeUndefined();
    expect(acting.get(VIEW).size).toBe(0);
  });

  test('that no other try would change offers none', async () => {
    const refusal = { kind: 'cantResolve', resolved: true };
    said.resolve = () => Promise.resolve({ kind: 'refused', refusal });
    await resolveThread(TAB, row());
    expect(actNote(acting.get(VIEW).get('T1'), row(), false)?.again).toBeUndefined();
  });
});

/** `act`, a change no window heard the end of, on `number` of `repo`, with the `view` that shows it. */
function left(
  act: Partial<ActRow>,
  { view = null, repo = 'playground', number = 7 }: Partial<Left> = {},
): UnsaidAct {
  return {
    pull: { kind: 'pull', owner: 'rozed-dev', repo, number },
    as: 'rozed-bot',
    view,
    act: { thread: 'T1', comment: null, change: 'resolve', stands: 'notDone', ...act },
  };
}

/** Where a change no window heard the end of was asked. */
interface Left {
  view: string | null;
  repo: string;
  number: number;
}

/** Has the window ask for what's `unsaid`, and say it. */
async function saysLeft(...unsaid: UnsaidAct[]): Promise<void> {
  said.unsaid = unsaid;
  sayUnsaidActs();
  await new Promise((resolve) => setTimeout(resolve));
}

describe('changes that ended with no window to hear them', () => {
  const quit = { refusal: { kind: 'quit' } } as const;

  test('are each said once, those alike in one toast, with why and which pull request', async () => {
    await saysLeft(
      left(quit),
      left({ ...quit, thread: 'T2' }),
      left({ ...quit, thread: 'T3' }, { number: 8 }),
      left({ thread: null, comment: 'IC_1', change: 'delete', stands: 'unknown' }),
    );
    expect(toasts()).toEqual([
      'Couldn’t resolve 2 threads on rozed-dev/playground#7: They weren’t sent before Lo quit.',
      'Couldn’t resolve the thread on rozed-dev/playground#8: It wasn’t sent before Lo quit.',
      'Delete not confirmed on rozed-dev/playground#7: GitHub didn’t respond.',
    ]);
    expect(said.toasts.map(({ more }) => [more?.tone, more?.action?.label])).toEqual([
      ['danger', 'Show thread'],
      ['danger', 'Show thread'],
      ['warning', 'Open #7'],
    ]);
    said.toasts = [];
    await saysLeft();
    expect(toasts()).toEqual([]);
  });

  test('Lo looked for say how the thread is now, with a way to ask again; those it couldn’t, to look again', async () => {
    const earlier = { earlier: true } as const;
    const taken = { ...earlier, stands: 'notShown' } as const;
    await saysLeft(
      left(taken),
      left({ ...taken, thread: 'T2' }),
      left({ ...taken, thread: 'T3', change: 'unresolve' }),
      left({ ...earlier, comment: 'C1', change: 'delete' }, { number: 8 }),
      left({ ...earlier, stands: 'unknown' }, { number: 9 }),
    );
    expect(toasts()).toEqual([
      '2 resolves not confirmed on rozed-dev/playground#7: The threads aren’t resolved now.',
      'Unresolve not confirmed on rozed-dev/playground#7: The thread is resolved now.',
      'Couldn’t delete the comment on rozed-dev/playground#8: GitHub hadn’t answered before Lo quit.',
      'Resolve not confirmed on rozed-dev/playground#9: GitHub hadn’t answered before Lo quit.',
    ]);
    const note = (act: Partial<ActRow>) => actNote(left(act).act, row(), false);
    expect(note(taken)).toEqual({
      title: 'Resolve not confirmed',
      text: 'The thread isn’t resolved now.',
      again: 'try',
    });
    expect(note({ ...earlier, stands: 'unknown' })?.again).toBe('check');
  });

  test('are said in no toast once their note on the card is closed', async () => {
    const [here, there] = [left(quit, { view: VIEW, repo: 'e2e', number: 94 }), left(quit)];
    said.unsaid = [here, there];
    mainSays({ ...resolving('notDone'), ...quit });
    closeAct(VIEW, here.act);
    await saysLeft(...said.unsaid);
    expect(toasts()).toEqual([
      'Couldn’t resolve the thread on rozed-dev/playground#7: It wasn’t sent before Lo quit.',
    ]);
  });

  test('refused until a time that’s past say the limit was reached, and name no time', async () => {
    const [past, later] = [Date.now() - 1, Date.now() + 60_000];
    await saysLeft(
      left({ refusal: { kind: 'paused', until: past } }),
      left({ refusal: { kind: 'paused', until: later } }, { number: 8 }),
    );
    expect(said.toasts[0]?.body).toBe('GitHub’s rate limit was reached.');
    expect(said.toasts[1]?.body).toMatch(/^GitHub’s rate limit resets at /);
  });

  test('show their thread once what says where it is has come, unless the reader has moved on', async () => {
    for (const moves of [false, true]) {
      await saysLeft(left(quit));
      said.toasts[0]!.more?.action?.onClick();
      await new Promise((resolve) => setTimeout(resolve));
      expect(said.again).toEqual([
        {
          pull: { kind: 'pull', owner: 'rozed-dev', repo: 'playground', number: 7 },
          as: 'rozed-bot',
        },
      ]);
      expect(said.shown).toEqual([]);
      said.placeable = false;
      said.screen = 'v9';
      for (const front of said.fronts) front();
      await Promise.resolve();
      expect(said.shown).toEqual([]);
      if (moves) said.inputs += 1;
      said.placeable = true;
      for (const front of said.fronts) front();
      await Promise.resolve();
      expect(said.shown).toEqual(moves ? [] : ['v9 T1']);
      expect(said.fronts.size).toBe(0);
      Object.assign(said, { toasts: [], again: [], shown: [], screen: VIEW });
    }
  });

  test('on a pull request that’s open, are said on the card, and in a toast only where nothing says it yet', async () => {
    const here = { view: VIEW, repo: 'e2e', number: 94 };
    mainSays({ ...resolving('notDone'), ...quit });
    expect(actNote(acting.get(VIEW).get('T1'), row(), false)).toEqual({
      title: 'Couldn’t resolve the thread',
      text: 'It wasn’t sent before Lo quit.',
      again: 'try',
    });
    await saysLeft(left(quit, here));
    expect(toasts()).toEqual(['Couldn’t resolve the thread: It wasn’t sent before Lo quit.']);
    said.toasts[0]!.more?.action?.onClick();
    await Promise.resolve();
    await Promise.resolve();
    expect([said.shown, said.again]).toEqual([[`${VIEW} T1`], []]);
    // Its toast shows still, or its card is on screen.
    await saysLeft(left(quit, here));
    expect(toasts()).toEqual(['Couldn’t resolve the thread: It wasn’t sent before Lo quit.']);
    said.toasts = [];
    card();
    await saysLeft(left(quit, here));
    expect(toasts()).toEqual([]);
  });
});

/** The view's repo is switched to `login`, as main says it. */
function switched(login = 'elle-kzn'): void {
  leaveActs(VIEW);
  said.login = login;
  takeEarlyActs(VIEW);
}

describe('a switch of the repo’s account', () => {
  const thread = { kind: 'thread', thread: 'T1' } as const;

  test('says of no change that it went, whichever comes first, and keeps how it stands for that account', () => {
    for (const late of [false, true]) {
      takeActs({ id: VIEW, login: 'rozed-bot', acts: [deleting('sending')] });
      takeActs({ id: VIEW, login: 'rozed-bot', acts: [deleting('checking')] });
      said.told = [];
      if (!late) takeActs({ id: VIEW, login: 'elle-kzn', acts: [] });
      expect(acting.get(VIEW).get('IC_1')?.stands).toBe('checking');
      switched();
      if (late) takeActs({ id: VIEW, login: 'elle-kzn', acts: [] });
      expect(acting.get(VIEW).size).toBe(0);
      // What main said as the other, later than the switch, isn't the new account's.
      takeActs({ id: VIEW, login: 'rozed-bot', acts: [deleting('unknown')] });
      expect(acting.get(VIEW).size).toBe(0);
      expect(said.told).toEqual([]);
      switched('rozed-bot');
      expect(acting.get(VIEW).get('IC_1')?.stands).toBe('unknown');
    }
  });

  test('takes the new account’s changes main said before the switch', () => {
    takeActs({ id: VIEW, login: 'elle-kzn', acts: [resolving('checking')] });
    expect(acting.get(VIEW).size).toBe(0);
    switched();
    expect(acting.get(VIEW).get('T1')?.stands).toBe('checking');
  });

  test('leaves nothing of the other’s changes on the cards', () => {
    mainSays(resolving('sending'));
    expect(shownT1()).toEqual(RESOLVED);
    threw.set(VIEW, new Map([['T1', { title: 'x', details: 'y', again: 'try', run: () => {} }]]));
    switched();
    expect([acting.get(VIEW).size, threw.get(VIEW).size]).toEqual([0, 0]);
    expect(shownT1()).toEqual(row());
    expect(failedOn()).toBeUndefined();
    // The new account's change to the same thread is its own.
    mainSays(resolving('sending'));
    expect(shownT1()).toEqual(RESOLVED);
  });

  test('says in a toast what failed of one asked before it, and touches none of the new account’s', async () => {
    const error = Promise.withResolvers<unknown>();
    said.resolve = () => error.promise;
    const resolvingIt = resolveThread(TAB, row());
    switched();
    takeActs({ id: VIEW, login: 'elle-kzn', acts: [resolving('checking')] });
    error.reject(new Error('The window lost main.'));
    await resolvingIt;
    expect(said.toasts).toEqual([
      {
        title: 'Couldn’t resolve the thread',
        body: '',
        more: { details: 'The window lost main.' },
      },
    ]);
    expect(threw.get(VIEW).size).toBe(0);
    expect(acting.get(VIEW).get('T1')?.stands).toBe('checking');

    switched('rozed-bot');
    const refused = answerLater();
    said.remove = refused.asked;
    const deletingIt = deleteOnPull();
    switched();
    takeActs({ id: VIEW, login: 'elle-kzn', acts: [deleting('checking')] });
    refused.answer({ kind: 'refused', refusal: { kind: 'notAllowed', reasons: [] } });
    await deletingIt;
    expect(said.toasts.at(-1)?.body).toContain('rozed-bot');
    expect(acting.get(VIEW).get('IC_1')?.stands).toBe('checking');
  });

  test('opens no box for an edit asked before it, whose draft goes as that account’s', async () => {
    said.diffShown = true;
    said.placed = true;
    const asked = edit(TAB, thread);
    switched();
    await asked;
    expect(said.opened).toEqual([]);
    expect(said.droppedAs).toEqual(['rozed-bot']);
  });
});
