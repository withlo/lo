// @vitest-environment jsdom
// The timeline's view while it's read: `c` opens the box at its end with no row there yet, and the
// rows come above it with the box, what's typed in it and its focus as they were. While it's on
// screen: what would move something there is held, and a button says so until it's pressed. An event
// that stands for several, which `za` expands. A key on a row out of sight, which comes back first. And
// a review's threads, a line for each.

import type * as Code from '@lo/ui/code';
import type { ComposerEvents, ComposerInit } from '@lo/ui/code';
import { findScope, holdRegistry, menuSections, NO_TARGET, scopeTarget } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import type * as Notices from '../../../window/commands/notices.tsx';
import { createRegistry } from '../../../window/commands/registry.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import type { ThreadRow, ThreadsView } from '../../comments/contract.ts';
import type * as Comments from '../../comments/window/shared.ts';
import type * as Diff from '../../diff/window/shared.ts';
import type { SentReview } from '../../review/window/shared.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab, PullView } from '../../tab/window/shared.ts';
import type { Item, Timeline, TimelineView } from '../contract.ts';
import { READING } from './actions.ts';
import feature from './index.ts';
import {
  focusedRows,
  places,
  ringedRows,
  shownThreads,
  takeReviewThreads,
  takeRevisions,
  takeTimeline,
} from './store.ts';
import { TimelineMiddle } from './TimelineView.tsx';
import type * as Yours from './yours.ts';

const HEAD = 'a'.repeat(40);
let VIEW = 't0';

/** Shows a thread in the diff. */
const toThread = vi.hoisted(() => vi.fn<typeof Comments.goToThread>());

/** What's asked of a thread, but resolving it, which main is asked. */
const inThread = vi.hoisted(() => ({
  replyInThread: vi.fn<typeof Comments.replyInThread>(),
  editInThread: vi.fn<typeof Comments.editInThread>(),
  deleteInThread: vi.fn<typeof Comments.deleteInThread>(),
}));

/** What the comments feature says is on its way, where a test says it, and not the feature. */
const going = vi.hoisted(() => ({
  sent: undefined as readonly Comments.OnPull[] | undefined,
}));
/** Shows the reader's comment, as its note does where a toast asked for it. */
const noted = vi.hoisted(() => ({ show: () => {} }));
vi.mock('../../comments/window/shared.ts', async (original) => {
  const real = await original<typeof Comments>();
  return {
    ...real,
    // Its first rows wait for their posts to be ready to draw, which `store.test.ts` tests: here
    // they are.
    readyPosts: () => Promise.resolve(),
    goToThread: toThread,
    ...inThread,
    PullCommentNote({ show: asked }: Comments.PullNoteProps) {
      noted.show = asked;
      return null;
    },
    useSentOnPull(view: string) {
      const sent = real.useSentOnPull(view);
      return going.sent ?? sent;
    },
  };
});

/** Has the diff beside follow the keyboard to a thread. */
const followed = vi.hoisted(() => vi.fn<typeof Diff.goToThread>());
vi.mock('../../diff/window/shared.ts', async (original) => ({
  ...(await original<typeof Diff>()),
  goToThread: followed,
}));

/** The comments drawn, by their rows' keys, each time one is. */
const drawn = vi.hoisted(() => [] as string[]);
// Each comment's row asks this as it's drawn, for its Edit and Delete.
vi.mock('./yours.ts', async (original) => {
  const own = await original<typeof Yours>();
  return {
    ...own,
    commentIn(...asked: Parameters<typeof own.commentIn>) {
      drawn.push(asked[0].key);
      return own.commentIn(...asked);
    },
  };
});

/** What a key or a click was refused with. */
const refused = vi.hoisted(() => [] as string[]);
vi.mock('../../../window/commands/notices.tsx', async (original) => ({
  ...(await original<typeof Notices>()),
  refuse: (reason: string) => refused.push(reason),
}));

/** The editors drawn, each a text field. */
const editors = vi.hoisted(() => ({
  drawn: [] as HTMLTextAreaElement[],
  /** What each tells its box. */
  on: [] as ComposerEvents[],
}));
vi.mock('@lo/ui/code', async (original) => ({
  ...(await original<typeof Code>()),
  createComposer: (parent: HTMLElement, init: ComposerInit, on: ComposerEvents) => {
    const field = document.createElement('textarea');
    field.value = init.draft;
    field.addEventListener('input', () => on.change(field.value));
    parent.append(field);
    editors.drawn.push(field);
    editors.on.push(on);
    return {
      get text() {
        return field.value;
      },
      mode: 'insert',
      previewing: false,
      onScreen: true,
      focus: () => field.focus(),
      freeze() {},
      hold() {},
      close: () => field.remove(),
      dismiss: () => field.remove(),
    };
  },
}));

const said = vi.hoisted(() => ({
  pull: undefined as unknown,
  tab: undefined as unknown,
  /** The code is beside the timeline. */
  beside: false,
}));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => said.tab,
  besideNow: () => said.beside,
  namedIn: () => said.tab,
  pullOf: () => said.pull,
  usePull: () => said.pull,
  useLogin: () => 'rozed-bot',
  runOf: () => undefined,
}));

/** The review submitted from the view, if one was, and those the timeline said it shows. */
const reviews = vi.hoisted(() => ({
  sent: undefined as SentReview | undefined,
  settled: [] as number[],
}));
vi.mock('../../review/window/shared.ts', () => ({
  useSentReview: () => reviews.sent,
  settleReview: (_view: string, wentAt: number) => {
    reviews.settled.push(wentAt);
  },
  onReviewTaken: () => () => {},
  readReviewsListed: () => {},
}));

/**
 * The text GitHub has of the reader's comment, what it had each time a rendering of that was asked
 * for, and what answers their edit.
 */
const github = {
  text: '',
  asked: [] as string[],
  save: undefined as ((outcome: unknown) => void) | undefined,
};

/** What main was asked to open. */
const opened: unknown[] = [];

/** The view's threads, as main has them, if it does. */
let threads: ThreadsView | undefined;
/** What main answers once it has read them again. */
let rereading: Promise<void> | undefined;

const bridge = installBridge({
  'app.info': () => ({ nonce: 'n0' }),
  'comments.current': () => ({ threads, turn: 1, review: undefined }),
  'comments.currentDrafts': () => undefined,
  'comments.reread': () => rereading,
  'comments.resolve': () => ({ kind: 'done' }),
  'comments.draft': () => undefined,
  'comments.send': () => new Promise(() => {}),
  'comments.bodies': (posts) => {
    const { text, asked } = github;
    // A view an earlier test left may ask for its own yet.
    if (JSON.stringify(posts).includes('IC_9')) asked.push(text);
    return { description: null, posts: [{ id: 'IC_9', html: `<p>${text}</p>` }], gone: [] };
  },
  'comments.kept': () => ({ description: null, posts: [] }),
  'comments.editing': () => ({ kind: 'done' }),
  'comments.edit': () =>
    new Promise((resolve) => {
      github.save = resolve;
    }),
  'revisions.list': () => undefined,
  // GitHub hasn't answered.
  'timeline.show': () => new Promise(() => {}),
  'tab.openExternal': () => undefined,
  'tab.copy': () => undefined,
  'open.open': (asked) => {
    opened.push(asked);
    return { kind: 'browser' };
  },
});

function pull(): PullView {
  return {
    id: VIEW,
    loading: false,
    acting: { kind: 'account', login: 'rozed-bot' },
    header: null,
    connection: { kind: 'live' },
    problem: null,
    shown: HEAD,
    newer: null,
  };
}

function tab(): PullTab {
  return { kind: 'pull', id: VIEW, owner: 'rozed-dev', repo: 'e2e', number: 94 };
}

const AT = '2026-11-06T12:00:00Z';

/** A comment ravi-k wrote on the pull request. */
function comment(id: string, createdAt = AT): Item {
  return {
    kind: 'comment',
    comment: {
      id,
      author: { login: 'ravi-k', type: 'User' },
      body: 'Please wait.',
      createdAt,
      lastEditedAt: undefined,
      url: `https://github.com/rozed-dev/e2e/pull/94#${id}`,
      hidden: undefined,
      viewerCanUpdate: false,
      viewerCanDelete: false,
    },
  };
}

/** The timeline, read, with one comment, IC_9, the reader's, which says `body`. */
function readMine(body: string): TimelineView {
  const author = { login: 'rozed-bot', type: 'User' };
  const url = 'https://github.com/rozed-dev/e2e/pull/94#IC_9';
  const can = { viewerCanUpdate: true, viewerCanDelete: true };
  const times = { createdAt: AT, lastEditedAt: undefined };
  const mine = { id: 'IC_9', author, body, url, hidden: undefined, ...times, ...can };
  return readWith([{ cursor: 'IC_9', item: { kind: 'comment', comment: mine } }]);
}

/** A comment the reader sent, "Ship it.", which GitHub took at `at`, if it did. */
function shipIt(state: Comments.OnPull['state'], at?: number): Comments.OnPull {
  return {
    key: 'box-1',
    comment: undefined,
    text: 'Ship it.',
    state,
    wentAt: 0,
    at,
    send: 1,
    sentAt: undefined,
    before: undefined,
    over: [],
    copy: undefined,
    editedAt: undefined,
  };
}

/** An event of one line. */
const CLOSED: Item = {
  kind: 'closed',
  event: { actor: { login: 'mona', type: 'User' }, at: AT },
};

/** The timeline, read: its description, with no text, and `items` after it. */
function readWith(items: Timeline['items']): TimelineView {
  return {
    id: VIEW,
    status: 'ready',
    timeline: {
      description: { author: { login: 'mona', type: 'User' }, body: '', createdAt: AT },
      items,
      leftOut: 0,
      count: items.length,
      shownUpdatedAt: AT,
      readInFullAt: AT,
    },
    cause: null,
    details: null,
    retryAt: null,
    stalled: false,
  };
}

/** The timeline, read: its description, with no text, and the comments `ids` after it. */
function read(...ids: string[]): TimelineView {
  return readWith(ids.map((id) => ({ cursor: id, item: comment(id) })));
}

/** Lets what's under way settle: what's queued, and what React draws. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** The timeline's command `id`. */
function command(id: string) {
  const handler = feature.commands?.find((each) => each.id === id)?.handler;
  if (!handler) throw new Error(`There’s no command ${id}.`);
  return handler;
}

let unmount = (): void => {};
/** Shows the timeline drawn, or has another view over it. */
let show = (_shown: boolean): void => {};

/** The timeline, on screen as it's read. */
async function drawTimeline(): Promise<HTMLElement> {
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => {
    act(() => root.unmount());
    host.remove();
  };
  const own = tab();
  show = (shown) => {
    act(() => root.render(<TimelineMiddle tab={own} shown={shown} />));
  };
  show(true);
  await settle();
  return host;
}

/**
 * Lays the timeline out from its top, as jsdom doesn't: a pane 400 px tall, its rows 100 each, and
 * the box under them. Returns how many rows it was asked the boxes of.
 */
function layOut(): { rows: number } {
  const measured = { rows: 0 };
  /** The rows drawn, by where each is, found again as some come or go. */
  let rows = new Map<Element, number>();
  const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element,
  ) {
    const count = document.querySelector('[role="listbox"]')?.childElementCount ?? 0;
    if (rows.size !== count) {
      rows = new Map([...document.querySelectorAll('li[data-key]')].map((each, at) => [each, at]));
    }
    const row = rows.get(this);
    if (row !== undefined) {
      measured.rows += 1;
      return DOMRect.fromRect({ y: row * 100, width: 700, height: 100 });
    }
    return this.matches('[data-lo-timeline="box"]')
      ? DOMRect.fromRect({ y: rows.size * 100, width: 700, height: 100 })
      : DOMRect.fromRect({ width: 700, height: 400 });
  });
  onTestFinished(() => spy.mockRestore());
  return measured;
}

/** Another view on screen, which nothing has read. */
function nextView(): void {
  VIEW = `t${Number(VIEW.slice(1)) + 1}`;
  said.pull = pull();
  said.tab = tab();
}

/** The button that says what's new, if there's one. */
function newsButton(host: HTMLElement): HTMLButtonElement | undefined {
  return [...host.querySelectorAll('button')].find((each) => / new /.test(each.textContent));
}

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  // jsdom lays nothing out.
  Reflect.set(
    globalThis,
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  createRegistry([], 'mac');
});

beforeEach(() => {
  nextView();
  threads = undefined;
  rereading = undefined;
  refused.length = 0;
  bridge.calls.length = 0;
  toThread.mockClear();
  followed.mockClear();
  said.beside = false;
  editors.drawn.length = 0;
  editors.on.length = 0;
  going.sent = undefined;
  github.asked.length = 0;
});

afterEach(() => unmount());

test('`c` before the timeline is read opens its box at once, and its rows come above it with nothing typed lost', async () => {
  const host = await drawTimeline();
  const list = host.querySelector('[role="listbox"]');
  expect(document.activeElement).toBe(list);
  expect(editors.drawn).toEqual([]);
  // A key for its events says why it does nothing.
  expect(command('timeline.down').enabled?.(NO_TARGET)).toBe(READING);
  expect(command('timeline.comment').enabled?.(NO_TARGET)).toBe(true);
  await act(async () => {
    await command('timeline.comment').run(NO_TARGET);
  });
  expect(editors.drawn).toHaveLength(1);
  const field = editors.drawn[0]!;
  expect(document.activeElement).toBe(field);
  field.value = 'Ship it';
  field.dispatchEvent(new Event('input'));
  act(() => takeTimeline(read()));
  await settle();
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(1);
  // The same box, not one like it.
  expect(editors.drawn).toHaveLength(1);
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe('Ship it');
});

test('it opens where the reader last was in it once its rows are there, and keeps where they rest', async () => {
  layOut();
  const rows = read('IC_1', 'IC_2', 'IC_3', 'IC_4');
  const host = await drawTimeline();
  act(() => takeTimeline(rows));
  await settle();
  const pane = host.querySelector('[data-lo-scope="timeline"]')!;
  const keys = [...host.querySelectorAll<HTMLElement>('li[data-key]')].map(
    (row) => row.dataset['key'] ?? '',
  );
  expect(pane.scrollTop).toBe(0);
  expect(places.get(VIEW)).toBeUndefined();
  pane.dispatchEvent(new Event('scrollend'));
  expect(places.get(VIEW)).toEqual({ key: keys[0], offset: 0 });
  unmount();

  nextView();
  const last = { key: keys[2]!, offset: 20 };
  places.set(VIEW, last);
  const back = await drawTimeline();
  expect(places.get(VIEW)).toEqual(last);
  act(() => takeTimeline({ ...rows, id: VIEW }));
  await settle();
  // The third row, 200 px down, goes 20 px under the top.
  expect(back.querySelector('[data-lo-scope="timeline"]')!.scrollTop).toBe(180);
});

test('going back to the row the keyboard is on leaves the timeline where it was, and to another shows that', async () => {
  const registry = createRegistry(feature.commands, 'mac');
  onTestFinished(holdRegistry(registry));
  registry.history.tab(VIEW);
  const host = await drawTimeline();
  act(() => takeTimeline(read('IC_1', 'IC_2', 'IC_3')));
  await settle();
  layOut();
  const pane = host.querySelector<HTMLElement>('[data-lo-scope="timeline"]')!;
  pane.style.overflowY = 'auto';
  Object.defineProperty(pane, 'clientHeight', { value: 400 });
  Object.defineProperty(pane, 'scrollHeight', { value: 1200 });
  // Its post is taller than the pane, and read down to its middle.
  const row = host.querySelector('[data-key="IC_2"]')!;
  row.getBoundingClientRect = () => DOMRect.fromRect({ y: -300, width: 700, height: 900 });
  pane.scrollTop = 400;
  const back = async (key: string) => {
    registry.history.record({ view: 'timeline', at: { kind: 'row', row: key } });
    act(() => {
      registry.history.back({ view: 'diff', at: { kind: 'none' } });
    });
    await settle();
    await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    return [focusedRows.get(VIEW), pane.scrollTop];
  };
  act(() => focusedRows.set(VIEW, 'IC_2'));
  expect(await back('IC_2')).toEqual(['IC_2', 400]);
  act(() => focusedRows.set(VIEW, 'IC_3'));
  expect(await back('IC_2')).toEqual(['IC_2', 100]);
});

test('a comment a toast shows has the keyboard, on screen, and stays there as the post the reader was in is drawn', async () => {
  layOut();
  const rows = read('IC_1', 'IC_2');
  const mine = readMine('Mine.').timeline!.items;
  // In the third paragraph of a post, which is drawn after its row.
  const inside = [{ picture: false, nth: 2, of: 3, share: 0, down: 0 }];
  places.set(VIEW, { key: 'IC_1', offset: -20, inside });
  const host = await drawTimeline();
  act(() =>
    takeTimeline({
      ...rows,
      timeline: { ...rows.timeline!, items: [...rows.timeline!.items, ...mine] },
    }),
  );
  await settle();
  const pane = host.querySelector<HTMLElement>('[data-lo-scope="timeline"]')!;
  pane.style.overflowY = 'auto';
  Object.defineProperty(pane, 'clientHeight', { value: 100 });
  Object.defineProperty(pane, 'scrollHeight', { value: 500 });
  pane.scrollTop = 0;
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  act(() => noted.show());
  await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  expect([focusedRows.get(VIEW), ringedRows.get(VIEW)]).toEqual(['IC_9', true]);
  expect(document.activeElement).toBe(host.querySelector('[role="listbox"]'));
  const { scrollTop } = pane;
  expect(scrollTop).toBeGreaterThan(0);
  const post = host.querySelector('[data-key="IC_1"] [data-lo-post]')!;
  post.innerHTML = '<p>1</p><p>2</p><p>3</p>';
  // Where it would go for that, which is somewhere else.
  post.lastElementChild!.getBoundingClientRect = () =>
    DOMRect.fromRect({ y: 250, width: 700, height: 20 });
  await settle();
  expect(pane.scrollTop).toBe(scrollTop);
});

test('what splits its pushes, coming once it’s drawn, moves nothing the reader looks at', async () => {
  layOut();
  const commits = ['a', 'b', 'c'].map((letter) => ({
    cursor: letter,
    item: {
      kind: 'commit' as const,
      commit: { oid: letter.repeat(40), headline: `Commit ${letter}`, committedAt: AT },
    },
  }));
  const host = await drawTimeline();
  act(() => takeTimeline(readWith([...commits, { cursor: 'IC_1', item: comment('IC_1') }])));
  await settle();
  const pane = host.querySelector('[data-lo-scope="timeline"]')!;
  const rows = () => host.querySelectorAll('li[data-key]').length;
  // Its description, one push and a comment, with the box under them in sight: they're at the end.
  expect([rows(), pane.scrollTop]).toEqual([3, 0]);
  const revisions = commits.map(({ item: { commit } }, at) => ({
    head: commit.oid,
    number: at + 1,
    pushedAt: { kind: 'unknown' as const },
    forced: false,
    pusher: null,
    rebased: false,
    available: true,
  }));
  act(() => takeRevisions({ id: VIEW, settled: false, revisions }));
  expect(rows()).toBe(3);
  act(() => takeRevisions({ id: VIEW, settled: true, revisions }));
  // Three pushes: the box, 200 px further down, is where it was on screen.
  expect([rows(), pane.scrollTop]).toEqual([5, 200]);
  // Read again, as after a push, they split as they did until they're settled again.
  act(() => takeRevisions({ id: VIEW, settled: false, revisions: [] }));
  expect([rows(), pane.scrollTop]).toEqual([5, 200]);
});

test('it opens on an event the reader was on, though that’s one with others by then, and the keyboard is on it', async () => {
  layOut();
  const event = { actor: { login: 'ravi-k', type: 'User' }, at: AT };
  const pushed = ['c0', 'c1'].map((cursor) => ({
    cursor,
    item: { kind: 'forcePushed' as const, event, branch: 'head' as const },
  }));
  places.set(VIEW, { key: 'c1', offset: 20 });
  focusedRows.set(VIEW, 'c1');
  const host = await drawTimeline();
  act(() => takeTimeline(readWith([{ cursor: 'IC_1', item: comment('IC_1') }, ...pushed])));
  await settle();
  // The two are the third row, 200 px down, by the first's key.
  expect(host.querySelectorAll('li[data-key]')).toHaveLength(3);
  expect(host.querySelector('[data-lo-scope="timeline"]')!.scrollTop).toBe(180);
  expect(focusedRows.get(VIEW)).toBe('c0');
});

test('it opens at the review whose thread the reader was last on, until its threads are read', async () => {
  layOut();
  focusedRows.set(VIEW, 'R2/T2');
  places.set(VIEW, { key: 'R2/T2', offset: 20 });
  const host = await drawTimeline();
  act(() => takeTimeline(readWith([review(3), review(3, 'R2')])));
  await settle();
  const pane = host.querySelector('[data-lo-scope="timeline"]')!;
  const keys = [...host.querySelectorAll<HTMLElement>('li[data-key]')].map(
    (row) => row.dataset['key'],
  );
  expect(host.querySelector('[aria-selected="true"]')?.getAttribute('data-key')).toBe('R2');
  expect(pane.scrollTop).toBe(keys.indexOf('R2') * 100 - 20);
  // The line has the keyboard once it's there.
  expect(focusedRows.get(VIEW)).toBe('R2/T2');
});

test('a timeline that can’t be read leaves the box it was asked for with, under why', async () => {
  const host = await drawTimeline();
  await act(async () => {
    await command('timeline.comment').run(NO_TARGET);
  });
  act(() =>
    takeTimeline({ ...read(), status: 'failed', timeline: null, cause: { kind: 'timeout' } }),
  );
  await settle();
  expect(host.textContent).toContain('Can’t show the timeline');
  expect(editors.drawn).toHaveLength(1);
  expect(document.activeElement).toBe(editors.drawn[0]);
});

test('force-pushes one after another are one event, which `za` expands and collapses', async () => {
  const host = await drawTimeline();
  const [a, b, c] = ['a', 'b', 'c'].map((letter) => letter.repeat(40));
  const event = { actor: { login: 'ravi-k', type: 'User' }, at: AT };
  act(() =>
    takeTimeline(
      readWith([
        { cursor: 'c0', item: { kind: 'forcePushed', event, branch: 'head', before: a, after: b } },
        { cursor: 'c1', item: { kind: 'forcePushed', event, branch: 'head', before: b, after: c } },
      ]),
    ),
  );
  await settle();
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(2);
  const row = host.querySelector('[data-key="c0"]')!;
  expect(row.textContent).toContain('ravi-k force-pushed 2 times aaaaaaa→ccccccc');
  const expand = command('timeline.expand');
  const target = { kind: 'row', row: 'c0' } as const;
  expect(expand.enabled?.({ kind: 'row', row: 'description' })).toBe(
    'Nothing to expand on this event',
  );
  expect(expand.labelled?.(target)).toBe('Expand event');
  await act(async () => {
    await expand.run(target);
  });
  expect([...row.querySelectorAll('ol li')].map((each) => each.textContent)).toEqual([
    expect.stringContaining('aaaaaaa→bbbbbbb'),
    expect.stringContaining('bbbbbbb→ccccccc'),
  ]);
  expect(expand.labelled?.(target)).toBe('Collapse event');
  await act(async () => {
    await expand.run(target);
  });
  expect(expand.labelled?.(target)).toBe('Expand event');
});

test('a mention and a commit are links, which main opens', async () => {
  const host = await drawTimeline();
  const event = { actor: { login: 'renovate', type: 'Bot' }, at: AT };
  const url = 'https://github.com/rozed-dev/other/pull/7';
  const source = { kind: 'pullRequest', repository: 'rozed-dev/other', number: 7 } as const;
  act(() =>
    takeTimeline(
      readWith([
        {
          cursor: 'c0',
          item: {
            kind: 'crossReference',
            event,
            source: { ...source, title: 'Cache misses', url },
            willClose: false,
          },
        },
        { cursor: 'c1', item: { kind: 'merged', event, commit: HEAD, into: 'main' } },
      ]),
    ),
  );
  await settle();
  const links = [...host.querySelectorAll<HTMLElement>('[role="option"] [role="link"]')];
  expect(links.map((each) => each.textContent)).toEqual([
    'rozed-dev/other#7 Cache misses',
    HEAD.slice(0, 7),
  ]);
  expect(host.querySelector('[data-key="c1"]')?.textContent).toContain('renovate Bot merged');
  for (const link of links) act(() => link.click());
  expect(opened).toEqual([
    { text: url },
    { text: `https://github.com/rozed-dev/e2e/commit/${HEAD}` },
  ]);
});

test('a force-push that joins the last event is new, and `j` there shows it', async () => {
  onTestFinished(holdRegistry(createRegistry(feature.commands, 'mac')));
  layOut();
  const event = { actor: { login: 'ravi-k', type: 'User' }, at: AT };
  const pushed = ['c0', 'c1'].map((cursor) => ({
    cursor,
    item: { kind: 'forcePushed' as const, event, branch: 'head' as const },
  }));
  const host = await drawTimeline();
  act(() => takeTimeline(readWith(pushed.slice(0, 1))));
  await settle();
  act(() => takeTimeline(readWith(pushed)));
  await settle();
  expect(newsButton(host)?.textContent).toContain('1 new event');
  const down = async () => {
    await act(async () => {
      await command('timeline.down').run(NO_TARGET);
    });
    await settle();
  };
  await down();
  expect(host.textContent).not.toContain('force-pushed 2 times');
  await down();
  expect(host.textContent).toContain('force-pushed 2 times');
  expect(newsButton(host)).toBeUndefined();
});

test('a comment that comes while the reader types is said, and a press shows it with focus and what’s typed left in the box', async () => {
  onTestFinished(holdRegistry(createRegistry(feature.commands, 'mac')));
  layOut();
  const host = await drawTimeline();
  act(() => takeTimeline(read('IC_1')));
  await settle();
  expect(newsButton(host)).toBeUndefined();
  await act(async () => {
    await command('timeline.comment').run(NO_TARGET);
  });
  const field = editors.drawn[0]!;
  field.value = 'Ship it';
  field.dispatchEvent(new Event('input'));

  act(() => takeTimeline(read('IC_1', 'IC_2')));
  await settle();
  // It would have moved the box, so it's held, and said.
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(2);
  const button = newsButton(host)!;
  expect(button.textContent).toBe('1 new comment');
  expect(host.querySelector('ol ~ div [role="status"]')?.textContent).toBe('1 new comment');

  act(() => button.click());
  await settle();
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(3);
  expect(newsButton(host)).toBeUndefined();
  expect(editors.drawn).toEqual([field]);
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe('Ship it');
});

test('a comment sent from the box is the last row from the press, where `Esc` then goes, and the box is there for the next', async () => {
  onTestFinished(holdRegistry(createRegistry(feature.commands, 'mac')));
  const host = await drawTimeline();
  await act(async () => {
    await command('timeline.comment').run(NO_TARGET);
  });
  act(() => takeTimeline(read('IC_1')));
  await settle();
  const field = editors.drawn[0]!;
  field.value = 'Ship it.';
  field.dispatchEvent(new Event('input'));
  act(() => editors.on[0]!.submit('main'));

  const last = host.querySelector('ol > li:last-child')!;
  expect(last.textContent).toContain('rozed-bot (you) commented');
  expect(last.textContent).toContain('Ship it.');
  expect(field.isConnected).toBe(false);
  expect(editors.drawn).toHaveLength(2);
  expect(document.activeElement).toBe(editors.drawn[1]);
  act(() => editors.on[1]!.close(false));
  const list = host.querySelector('[role="listbox"]')!;
  expect(document.activeElement).toBe(list);
  expect(list.getAttribute('aria-activedescendant')).toBe(last.id);
});

test('GitHub’s copy of a comment sent from the box is drawn into its card, which stays from then on', async () => {
  github.text = 'Ship it.';
  going.sent = [{ ...shipIt('sent', Date.parse(AT)), copy: 'IC_9' }];
  const host = await drawTimeline();
  act(() => takeTimeline(read('IC_1')));
  await settle();
  const last = () => host.querySelector<HTMLElement>('ol > li:last-child')!;
  const words = () => last().querySelector('[data-lo-post]')!;
  const [card, text] = [last(), words()];
  expect(card.dataset['key']).toBe('sent:box-1');
  expect(text.textContent).toBe('Ship it.');

  const mine = readMine('Ship it.').timeline!.items;
  act(() => takeTimeline(readWith([{ cursor: 'IC_1', item: comment('IC_1') }, ...mine])));
  await settle();
  expect(card.dataset['key']).toBe('IC_9');
  expect(last()).toBe(card);
  expect(words()).toBe(text);
  // The timeline shows it, so what was sent is let go.
  going.sent = [];
  show(true);
  await settle();
  expect(last()).toBe(card);
  expect(words()).toBe(text);
  // The next one sent has a card of its own.
  going.sent = [{ ...shipIt('sending'), key: 'box-2', text: 'And thanks.' }];
  show(true);
  await settle();
  expect(last()).not.toBe(card);
  expect(card.isConnected).toBe(true);
  expect(words().textContent).toBe('And thanks.');
});

/** The reader approved from here, with `change`, and what GitHub's copy of that is. */
function approving(change: Partial<SentReview>): TimelineView {
  const wentAt = Date.now();
  const approval: SentReview = {
    event: 'APPROVE',
    on: HEAD,
    text: 'Ship it.',
    comments: 0,
    wentAt,
    state: 'sending',
    at: undefined,
    id: undefined,
    pending: undefined,
    listed: new Set(),
    ...change,
  };
  reviews.sent = approval;
  onTestFinished(() => {
    reviews.sent = undefined;
  });
  const at = new Date(wentAt + 500).toISOString();
  const copy: Item = {
    kind: 'review',
    review: {
      id: 'PRR_1',
      author: { login: 'rozed-bot', type: 'User' },
      body: approval.text,
      state: 'APPROVED',
      createdAt: at,
      submittedAt: at,
      lastEditedAt: undefined,
      url: 'https://github.com/rozed-dev/e2e/pull/94#pullrequestreview-1',
      hidden: false,
      commit: HEAD,
      comments: approval.comments,
    },
  };
  return readWith([
    { cursor: 'IC_1', item: comment('IC_1') },
    { cursor: 'answered:PRR_1', item: copy },
  ]);
}

/** The events drawn, and the one the keyboard is on. */
function events(host: HTMLElement) {
  const rows = [...host.querySelectorAll<HTMLElement>('[role="option"]')];
  return { rows, on: rows.find((row) => row.getAttribute('aria-selected') === 'true') };
}

/** `j`, `times` times. */
async function goDown(times: number): Promise<void> {
  for (let row = 0; row < times; row += 1) {
    await act(async () => {
      await command('timeline.down').run(NO_TARGET);
    });
  }
}

test('a review submitted is the last row from the press, and GitHub’s copy takes its place, with the keyboard', async () => {
  onTestFinished(holdRegistry(createRegistry(feature.commands, 'mac')));
  const taken = approving({});
  const host = await drawTimeline();
  act(() => takeTimeline(read('IC_1')));
  await settle();
  const last = () => host.querySelector<HTMLElement>('ol > li:last-child')!;
  expect(last().textContent).toContain('rozed-bot approved these changes');
  expect(last().textContent).toContain('Submitting…');
  expect(last().textContent).toContain('Ship it.');
  const { wentAt } = reviews.sent!;
  expect(reviews.settled).not.toContain(wentAt);
  await goDown(2);
  expect(events(host).on).toBe(last());
  const words = () => last().querySelector('[data-lo-post]')!;
  const [card, text] = [last(), words()];

  act(() => takeTimeline(taken));
  await settle();
  expect(events(host).rows).toHaveLength(3);
  expect(last().dataset['key']).toBe('PRR_1');
  // Drawn into the same card, so a video playing in it plays on.
  expect(last()).toBe(card);
  expect(words()).toBe(text);
  expect(events(host).on).toBe(last());
  expect(last().textContent).not.toContain('Submitting…');
  expect(reviews.settled).toContain(wentAt);
});

test('a review submitted has its comments’ threads under it from the press, and GitHub’s copy moves none, nor the keyboard on one', async () => {
  onTestFinished(holdRegistry(createRegistry(feature.commands, 'mac')));
  threads = held('ready', [thread('T1', 41, 'PRR_1'), thread('T2', 60, 'PRR_1')]);
  said.beside = true;
  const taken = approving({ pending: 'PRR_1', comments: 2 });
  const host = await drawTimeline();
  act(() => takeTimeline(read('IC_1')));
  await settle();
  const before = events(host).rows;
  expect(before.slice(3).map((row) => row.textContent)).toEqual([
    'retry.ts · line 41',
    'retry.ts · line 60',
  ]);
  await goDown(4);
  expect(events(host).on).toBe(before[4]);
  expect(followed.mock.lastCall?.[1]).toBe('T2');
  followed.mockClear();

  act(() => takeTimeline(taken));
  await settle();
  const { rows } = events(host);
  expect(rows).toHaveLength(5);
  expect(rows.every((row, at) => row === before[at])).toBe(true);
  expect(before[2]!.textContent).not.toContain('Submitting…');
  expect(events(host).on).toBe(before[4]);
  expect(followed).not.toHaveBeenCalled();
});

test('an edited comment says its new words from the press, and no rendering of them is asked for until GitHub has them', async () => {
  onTestFinished(holdRegistry(createRegistry(feature.commands, 'mac')));
  github.text = 'Old words.';
  const host = await drawTimeline();
  act(() => takeTimeline(readMine('Old words.')));
  await settle();
  const card = () => host.querySelector('[data-key="IC_9"]')?.textContent;
  expect(card()).toContain('Old words.');
  await act(() => vi.waitFor(() => expect(github.asked).toEqual(['Old words.'])));
  await act(async () => {
    await command('timeline.editComment').run({ kind: 'row', row: 'IC_9' });
  });
  const field = editors.drawn.at(-1)!;
  field.value = 'New words.';
  field.dispatchEvent(new Event('input'));
  act(() => editors.on.at(-1)!.submit('main'));
  await act(() => vi.waitFor(() => expect(github.save).toBeDefined()));
  expect(card()).toContain('New words.');
  github.text = 'New words.';
  github.save?.({ kind: 'done', editedAt: Date.parse(AT) });
  // As long as asking for its rendering takes: what Lo kept of it first, then GitHub's.
  for (let turn = 0; turn < 3; turn += 1) await settle();
  // GitHub took it, and the timeline hasn't been read since.
  expect(card()).toContain('New words.');
  expect(card()).not.toContain('Old words.');
  expect(github.asked).toEqual(['Old words.']);
});

test('`i` on a comment whose file came in just now, so it went, says it’s being sent', async () => {
  onTestFinished(holdRegistry(createRegistry(feature.commands, 'mac')));
  going.sent = [shipIt('uploading')];
  await drawTimeline();
  act(() => takeTimeline(read('IC_1')));
  await settle();
  const target = { kind: 'row', row: 'sent:box-1' } as const;
  // Its row still says it waits, and its box has nothing left to take back.
  expect(command('timeline.editComment').enabled?.(target)).toBe(true);
  await act(async () => {
    await command('timeline.editComment').run(target);
  });
  expect(refused).toEqual(['Sending…']);
});

/** Whether `value`, written out as JSON, is a row, which is how two of them are compared. */
const isRow = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && 'kind' in value && 'key' in value;

test('a scroll while something is held measures as few rows however long the timeline, once a frame, and compares none', async () => {
  onTestFinished(holdRegistry(createRegistry(feature.commands, 'mac')));
  const measured = layOut();
  const written = vi.spyOn(JSON, 'stringify');
  onTestFinished(() => written.mockRestore());
  /** How many rows ten scrolls in a frame measure, with a comment held over `count` more rows. */
  const scrolled = async (count: number): Promise<number> => {
    const host = await drawTimeline();
    const first = read('IC_1');
    const { timeline } = first;
    if (!timeline) throw new Error('No timeline.');
    const lines = Array.from({ length: count }, (_, at) => ({ cursor: `L_${at}`, item: CLOSED }));
    /** The timeline with `more` between its comment and the rest, a line each. */
    const withFirst = (...more: Item[]): TimelineView => {
      const came = more.map((item, at) => ({ cursor: `N_${at}`, item }));
      return { ...first, timeline: { ...timeline, items: [...timeline.items, ...came, ...lines] } };
    };
    act(() => takeTimeline(withFirst()));
    await settle();
    // It comes under a row that's on screen.
    act(() => takeTimeline(withFirst(comment('IC_2'))));
    await settle();
    expect(newsButton(host)?.textContent).toContain('1 new comment');

    written.mockClear();
    measured.rows = 0;
    const pane = host.querySelector('[data-lo-scope="timeline"]')!;
    for (let times = 0; times < 10; times++) pane.dispatchEvent(new Event('scroll'));
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    // Rows alone: a box typed in before this writes out its text once typing has paused.
    expect(written.mock.calls.filter(([value]) => isRow(value))).toEqual([]);
    const { rows } = measured;
    unmount();
    nextView();
    return rows;
  };
  const few = await scrolled(50);
  expect(few).toBeGreaterThan(0);
  expect(few).toBeLessThanOrEqual(3);
  expect(await scrolled(100)).toBe(few);
});

test('the event it opens on is marked, and ringed once a key moves the keyboard, until focus leaves the list', async () => {
  layOut();
  const host = await drawTimeline();
  act(() => takeTimeline(read('IC_1', 'IC_2')));
  await settle();
  const list = host.querySelector<HTMLElement>('[role="listbox"]')!;
  const on = () => list.querySelector('[aria-selected="true"]')!;
  const ringed = () => on().className.includes('shadow-ring-inset');
  act(() => list.focus());
  expect(on().classList.contains('tl-current')).toBe(true);
  expect(ringed()).toBe(false);
  await act(async () => {
    await command('timeline.down').run(NO_TARGET);
  });
  expect(ringed()).toBe(true);
  act(() => list.blur());
  expect(ringed()).toBe(false);
  act(() => list.focus());
  expect(ringed()).toBe(false);
});

test('`G` and `gg` go to its ends, the keyboard with them, ringed', async () => {
  layOut();
  const host = await drawTimeline();
  act(() => takeTimeline(read('IC_1', 'IC_2')));
  await settle();
  const list = host.querySelector<HTMLElement>('[role="listbox"]')!;
  const on = () => list.querySelector<HTMLElement>('[aria-selected="true"]')!;
  for (const [id, key] of [
    ['timeline.bottom', 'IC_2'],
    ['timeline.top', 'description'],
    ['timeline.pageDown', 'IC_2'],
    ['timeline.pageUp', 'description'],
  ] as const) {
    await act(async () => {
      await command(id).run(NO_TARGET);
    });
    expect([id, on().dataset['key']]).toEqual([id, key]);
    expect(on().className).toContain('shadow-ring-inset');
  }
  expect(document.activeElement).toBe(list);
});

test('its key shows what’s held, from the list, where the button shows the key', async () => {
  onTestFinished(holdRegistry(createRegistry(feature.commands, 'mac')));
  layOut();
  const host = await drawTimeline();
  act(() => takeTimeline(read('IC_1')));
  await settle();
  expect(command('timeline.nextNew').enabled?.(NO_TARGET)).toBe('No new events');
  act(() => takeTimeline(read('IC_1', 'IC_2')));
  await settle();
  expect(newsButton(host)?.querySelector('kbd')).not.toBeNull();
  expect(command('timeline.nextNew').enabled?.(NO_TARGET)).toBe(true);
  // `j` goes on from the last row to it, too, and until then never shows it.
  await act(async () => {
    await command('timeline.down').run(NO_TARGET);
  });
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(2);
  await act(async () => {
    await command('timeline.down').run(NO_TARGET);
  });
  await settle();
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(3);
  expect(host.querySelector('[aria-selected="true"]')?.getAttribute('data-key')).toBe('IC_2');
  expect(newsButton(host)).toBeUndefined();
});

/** The review `id`, which left `comments` comments in threads and has no text of its own. */
function review(comments: number, id = 'R1'): Timeline['items'][number] {
  return {
    cursor: `c${id}`,
    item: {
      kind: 'review',
      review: {
        id,
        author: { login: 'mira-chen', type: 'User' },
        body: '',
        state: 'COMMENTED',
        createdAt: AT,
        submittedAt: AT,
        url: 'https://github.com/rozed-dev/e2e/pull/94#pullrequestreview-1',
        hidden: false,
        comments,
      },
    },
  };
}

/** A thread review `by` started, whose comment has no words to wait for. */
function thread(id: string, line: number, by = 'R1'): ThreadRow {
  return {
    id,
    path: 'src/net/retry.ts',
    subject: 'LINE',
    side: 'RIGHT',
    startSide: null,
    line,
    startLine: null,
    originalLine: line,
    originalStartLine: null,
    outdated: false,
    resolved: false,
    currentOn: HEAD,
    writtenOn: HEAD,
    comments: [
      {
        id: `C${id}`,
        author: 'mira-chen',
        authorType: 'User',
        body: '',
        state: 'SUBMITTED',
        createdAt: AT,
        url: `https://github.com/rozed-dev/e2e/pull/94#discussion_${id}`,
        hidden: null,
        viewerCanUpdate: false,
        viewerCanDelete: false,
        review: by,
      },
    ],
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
  };
}

function held(status: ThreadsView['status'], rows: ThreadRow[] = []): ThreadsView {
  return { id: VIEW, status, threads: rows, missing: 0, compared: null, problem: null };
}

/** What was opened in the browser. */
function went() {
  return bridge.calls.filter(([channel]) => channel === 'tab.openExternal');
}

test('a key on a row scrolled out of sight brings it back, whole, and the next press acts on it', async () => {
  const registry = createRegistry(feature.commands, 'mac');
  onTestFinished(holdRegistry(registry));
  const host = await drawTimeline();
  act(() => takeTimeline(read('c0', 'c1', 'c2', 'c3')));
  await settle();
  layOut();
  const pane = host.querySelector<HTMLElement>('[data-lo-scope="timeline"]')!;
  pane.style.overflowY = 'auto';
  Object.defineProperty(pane, 'clientHeight', { value: 400 });
  Object.defineProperty(pane, 'scrollHeight', { value: 600 });
  const press = () =>
    registry.run('timeline.openOnGithub', scopeTarget(findScope(pane)), undefined, true);
  const row = host.querySelector('[data-key="c3"]')!;
  const draw = (y: number) => {
    row.getBoundingClientRect = () => DOMRect.fromRect({ y, width: 700, height: 100 });
    Reflect.set(row, 'getClientRects', () => [row.getBoundingClientRect()]);
  };
  act(() => focusedRows.set(VIEW, 'c3'));
  // Under the pane's foot, but for less than half a line.
  draw(395);
  press();
  await settle();
  expect(pane.scrollTop).toBe(95);
  expect(went()).toEqual([]);
  draw(300);
  press();
  await settle();
  expect(went()).toEqual([
    ['tab.openExternal', { url: 'https://github.com/rozed-dev/e2e/pull/94#c3' }],
  ]);
});

test('a review’s threads are lines under it, which `x` resolves', async () => {
  threads = held('ready', [thread('T2', 60), thread('T1', 41)]);
  const host = await drawTimeline();
  act(() => takeTimeline(readWith([review(2)])));
  await settle();
  const lines = () => [...host.querySelectorAll<HTMLElement>('[role="option"]')].slice(2);
  expect(lines().map((each) => each.textContent)).toEqual([
    'retry.ts · line 41',
    'retry.ts · line 60',
  ]);
  const resolve = command('timeline.resolveThread');
  expect(resolve.enabled?.({ kind: 'row', row: 'R1' })).toBe('This event isn’t a thread');
  const target = { kind: 'row', row: lines()[0]!.dataset['key']! } as const;
  expect(resolve.enabled?.(target)).toBe(true);
  await act(async () => {
    await resolve.run(target);
  });
  expect(bridge.calls).toContainEqual([
    'comments.resolve',
    { id: VIEW, as: 'rozed-bot', thread: 'T1', resolved: true },
  ]);
  // `gx` opens the comment there, not the review, and `yl` copies its link.
  await act(async () => {
    await command('timeline.openOnGithub').run(target);
    await command('timeline.copyLink').run(target);
  });
  const url = 'https://github.com/rozed-dev/e2e/pull/94#discussion_T1';
  expect(went()).toEqual([['tab.openExternal', { url }]]);
  expect(bridge.calls).toContainEqual(['tab.copy', { text: url }]);
});

/** Runs command `id` on row `on`, as its key does there. */
function pressOn(on: HTMLElement, id: string): Promise<void> {
  return act(async () => {
    await command(id).run({ kind: 'row', row: on.dataset['key']! });
  });
}

test('a thread’s line takes `r`, and `i` and `dd` where its comment is yours', async () => {
  const mine = thread('T1', 41);
  Object.assign(mine.comments[0]!, {
    author: 'rozed-bot',
    viewerCanUpdate: true,
    viewerCanDelete: true,
  });
  threads = held('ready', [mine, thread('T2', 60)]);
  const host = await drawTimeline();
  act(() => takeTimeline(readWith([review(2)])));
  await settle();
  const [card, own, theirs] = [...host.querySelectorAll<HTMLElement>('[role="option"]')].slice(1);
  await pressOn(theirs!, 'timeline.reply');
  expect(inThread.replyInThread.mock.lastCall?.[1]).toBe('T2');
  await pressOn(own!, 'timeline.editComment');
  expect(inThread.editInThread.mock.lastCall?.slice(1)).toEqual(['T1', 'CT1']);
  await pressOn(own!, 'timeline.deleteComment');
  expect(inThread.deleteInThread.mock.lastCall?.slice(1)).toEqual(['T1', 'CT1']);
  expect(why('timeline.reply', card!)).toBe('This event isn’t a thread');
  expect(why('timeline.editComment', theirs!)).toMatch(/\byours\b/);
  expect(why('timeline.deleteComment', theirs!)).toMatch(/\byours\b/);
  // The description isn't deleted, there or here.
  const [description] = host.querySelectorAll<HTMLElement>('[role="option"]');
  expect(why('timeline.deleteComment', description!)).toBe('Descriptions can’t be deleted');
  expect(why('timeline.editComment', description!)).toBe('Edit the description on GitHub');
});

test('a thread’s line has the menu its row in the threads panel has', async () => {
  const mine = thread('T1', 41);
  Object.assign(mine.comments[0]!, {
    author: 'rozed-bot',
    viewerCanUpdate: true,
    viewerCanDelete: true,
  });
  threads = held('ready', [mine, { ...thread('T2', 60), resolved: true }]);
  const host = await drawTimeline();
  act(() => takeTimeline(readWith([review(2)])));
  await settle();
  const registry = createRegistry(feature.commands, 'mac');
  const menuOf = (row: HTMLElement) =>
    menuSections(registry, { kind: 'row', row: row.dataset['key']! }).map((section) =>
      section.map(({ label }) => label),
    );
  const [open, resolved] = [...host.querySelectorAll<HTMLElement>('[role="option"]')].slice(2);
  expect(menuOf(open!)).toEqual([
    ['Show in diff', 'Reply', 'Resolve', 'Edit comment', 'Delete comment…'],
    ['Copy link', 'Open on GitHub'],
  ]);
  expect(menuOf(resolved!)[0]?.[2]).toBe('Unresolve');
  // With no thread by it, as in the palette, it says what.
  const target = { kind: 'row', row: resolved!.dataset['key']! } as const;
  expect(registry.labelled('timeline.resolveThread', target)).toBe('Unresolve thread');
});

test('a drag over a thread’s line selects its words, and a click shows the thread in the diff', async () => {
  threads = held('ready', [thread('T1', 41), thread('T2', 60)]);
  const host = await drawTimeline();
  act(() => takeTimeline(readWith([review(2)])));
  await settle();
  const [first, second] = [...host.querySelectorAll<HTMLElement>('[role="option"]')].slice(2);
  const selected = document.getSelection()!;
  onTestFinished(() => selected.removeAllRanges());
  selected.selectAllChildren(first!);
  act(() => first!.click());
  expect(focusedRows.get(VIEW)).toBe(first!.dataset['key']);
  expect(toThread).not.toHaveBeenCalled();
  // What's selected in another row says nothing of this one.
  act(() => second!.click());
  expect(toThread.mock.lastCall?.[1]).toBe('T2');
});

/** What `⏎` on the row `element` draws asks of the diff: the thread, and whether the keyboard stays. */
async function pressEnter(element: HTMLElement) {
  await act(async () => {
    await command('timeline.showInDiff').run({ kind: 'row', row: element.dataset['key']! });
  });
  return toThread.mock.lastCall?.slice(1);
}

test('`⏎` shows a thread and leaves the keyboard on the timeline beside the code, and gives it up where the diff takes its place', async () => {
  threads = held('ready', [thread('T1', 41), thread('T2', 60)]);
  const host = await drawTimeline();
  act(() => takeTimeline(readWith([review(2)])));
  await settle();
  const [card, first] = [...host.querySelectorAll<HTMLElement>('[role="option"]')].slice(1);
  expect(await pressEnter(first!)).toEqual(['T1', false]);
  said.beside = true;
  expect(await pressEnter(first!)).toEqual(['T1', true]);
  // A review shows at its first thread, from the timeline still.
  expect(await pressEnter(card!)).toEqual(['T1', true]);
});

test('a review whose threads can’t be read says so once, with a way to read them again', async () => {
  threads = held('failed');
  const host = await drawTimeline();
  act(() => takeTimeline(readWith([review(3)])));
  await settle();
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(2);
  expect(host.textContent).toContain('Can’t show its 3 comments');
  const again = [...host.querySelectorAll('button')].find(
    (each) => each.textContent === 'Try again',
  )!;
  again.focus();
  await act(async () => {
    again.click();
    await Promise.resolve();
  });
  expect(bridge.calls).toContainEqual(['comments.reread', { id: VIEW }]);
  // The button goes as they're read, so focus is in the list already.
  expect(document.activeElement).toBe(host.querySelector('[role="listbox"]'));
});

/** Whether command `id` can run on the row `element` draws, or why not. */
function why(id: string, element: HTMLElement) {
  return command(id).enabled?.({ kind: 'row', row: element.dataset['key']! });
}

test('while a review’s threads are read, a key or a click on it, or on their lines, says so', async () => {
  const host = await drawTimeline();
  act(() => takeTimeline(readWith([review(8)])));
  await settle();
  const rows = [...host.querySelectorAll<HTMLElement>('[role="option"]')].slice(1);
  expect(rows).toHaveLength(8);
  const [card, first, fold] = [rows[0]!, rows[1]!, rows.at(-1)!];
  const reading = 'Reading comments…';
  expect([card, first, fold].map((row) => why('timeline.showInDiff', row))).toEqual([
    reading,
    reading,
    reading,
  ]);
  expect(why('timeline.resolveThread', first)).toBe(reading);
  expect(why('timeline.expand', fold)).toBe(reading);
  act(() => first.click());
  act(() => fold.click());
  expect(refused).toEqual([reading, reading]);
  expect(toThread).not.toHaveBeenCalled();
});

test('`⏎` on the line that stands for the rest of a review’s threads shows them, as a click does', async () => {
  threads = held(
    'ready',
    Array.from({ length: 8 }, (_, at) => thread(`T${at}`, at + 1)),
  );
  const host = await drawTimeline();
  act(() => takeTimeline(readWith([review(8)])));
  await settle();
  const rows = () => host.querySelectorAll<HTMLElement>('[role="option"]');
  expect(rows()).toHaveLength(9);
  const row = rows()[8]!.dataset['key']!;
  const enter = command('timeline.showInDiff');
  expect(enter.enabled?.({ kind: 'row', row })).toBe(true);
  // Its menu has no Show in diff.
  expect(enter.listed?.({ kind: 'row', row })).toBe(false);
  expect(enter.labelled?.({ kind: 'row', row })).toBe('Expand review');
  act(() => focusedRows.set(VIEW, row));
  const RING = '[class*="timeline:shadow-ring-inset"]';
  const ringed = () => [...rows()].map((each) => each.querySelector(RING) !== null);
  expect(ringed()).not.toContain(true);
  await act(async () => {
    await enter.run({ kind: 'row', row });
  });
  expect(rows()).toHaveLength(11);
  // The key leaves its ring on the line, still where the keyboard is.
  expect(ringed().indexOf(true)).toBe(8);
});

test('comments GitHub left out are read again from their line by `⏎`, which says so meanwhile', async () => {
  threads = { ...held('ready', [thread('T1', 41)]), missing: 2 };
  const answer = Promise.withResolvers<void>();
  rereading = answer.promise;
  const host = await drawTimeline();
  act(() => takeTimeline(readWith([review(3)])));
  await settle();
  const line = [...host.querySelectorAll<HTMLElement>('[role="option"]')].at(-1)!;
  expect(line.textContent).toBe('Can’t show 2 more commentsTry again');
  const enter = command('timeline.showInDiff');
  const target = { kind: 'row', row: line.dataset['key']! } as const;
  expect(enter.labelled?.(target)).toBe('Try again');
  await act(async () => {
    await enter.run(target);
  });
  expect(bridge.calls).toContainEqual(['comments.reread', { id: VIEW }]);
  expect(line.textContent).toBe('Can’t show 2 more commentsTrying…');
  expect(enter.enabled?.(target)).toBe('Reading comments…');
  answer.resolve();
  await settle();
  expect(line.textContent).toBe('Can’t show 2 more commentsTry again');
});

test('opening on the review the reader was last on leaves the diff beside where it is', async () => {
  threads = held('ready', [thread('T1', 41)]);
  said.beside = true;
  focusedRows.set(VIEW, 'R1');
  const host = await drawTimeline();
  act(() => takeTimeline(readWith([review(1)])));
  await settle();
  const on = host.querySelector('[aria-selected="true"]');
  expect(on?.getAttribute('data-key')).toBe('R1');
  expect(followed).not.toHaveBeenCalled();
  // It goes where the reader does.
  await act(async () => {
    await command('timeline.down').run(NO_TARGET);
  });
  expect(followed.mock.lastCall?.[1]).toBe('T1');
});

test('as time goes on, and as it comes back on screen, only the rows whose words for when they were change are drawn again', async () => {
  const now = Date.parse(AT) + 3 * 24 * 60 * 60_000;
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now });
  onTestFinished(() => void vi.useRealTimers());
  const host = await drawTimeline();
  const minutesAgo = new Date(now - 5 * 60_000).toISOString();
  act(() =>
    takeTimeline(
      readWith([
        { cursor: 'c1', item: comment('IC_1') },
        { cursor: 'c2', item: comment('IC_2', minutesAgo) },
      ]),
    ),
  );
  await settle();
  const words = () => host.querySelector('[data-key="IC_2"]')?.textContent;
  expect(words()).toContain('5 min ago');
  drawn.length = 0;
  act(() => void vi.advanceTimersByTime(60_000));
  expect(words()).toContain('6 min ago');
  expect(drawn).toEqual(['IC_2']);
  show(false);
  act(() => void vi.advanceTimersByTime(1000));
  show(true);
  await settle();
  expect(drawn).toEqual(['IC_2']);
});

test('a comment GitHub takes long after it was sent says when GitHub took it, and counts from there', async () => {
  vi.useFakeTimers({
    toFake: ['Date', 'setInterval', 'clearInterval'],
    now: Date.parse(AT) + 60_000,
  });
  onTestFinished(() => void vi.useRealTimers());
  going.sent = [shipIt('sending')];
  const host = await drawTimeline();
  act(() => takeTimeline(read('IC_1')));
  await settle();
  act(() => void vi.advanceTimersByTime(3 * 60_000));
  going.sent = [shipIt('sent', Date.now())];
  show(true);
  const words = () => host.querySelector('[data-key="sent:box-1"]')?.textContent;
  expect(words()).toContain('just now');
  act(() => void vi.advanceTimersByTime(2 * 60_000));
  expect(words()).toContain('2 min ago');
});

test('a review’s threads are in the file tree’s order from the first they’re drawn, with the pull request’s files not known', async () => {
  threads = held(
    'ready',
    ['b.ts', 'README.md', 'src/net/retry.ts', 'src/a.ts'].map((path) => ({
      ...thread(path, 41),
      path,
    })),
  );
  const host = await drawTimeline();
  const orders = new Set<string>();
  const watch = new MutationObserver(() => {
    const keys = [...host.querySelectorAll('li[data-key^="R1/"]')].map((row) =>
      row.getAttribute('data-key'),
    );
    if (keys.length > 0) orders.add(keys.join(' '));
  });
  watch.observe(host, { childList: true, subtree: true });
  onTestFinished(() => watch.disconnect());
  act(() => takeTimeline(readWith([review(4)])));
  await settle();
  expect([...orders]).toEqual(['R1/src/net/retry.ts R1/src/a.ts R1/README.md R1/b.ts']);
});

test('a thread that goes leaves the keyboard to the next line, and the diff beside stays', async () => {
  threads = held('ready', [thread('T1', 41), thread('T2', 50), thread('T3', 60)]);
  said.beside = true;
  const host = await drawTimeline();
  act(() => takeTimeline(readWith([review(3)])));
  await settle();
  act(() => focusedRows.set(VIEW, 'R1/T2'));
  expect(followed.mock.lastCall?.[1]).toBe('T2');
  followed.mockClear();
  const all = shownThreads.get(VIEW);
  const left = all.lines.get('R1')!.filter((line) => line.thread !== 'T2');
  act(() => takeReviewThreads(VIEW, { ...all, lines: new Map([['R1', left]]) }));
  const on = host.querySelector('[aria-selected="true"]');
  expect(on?.getAttribute('data-key')).toBe('R1/T3');
  expect(followed).not.toHaveBeenCalled();
});

test('comments read after all take the keyboard from the line that said they couldn’t be, and the diff beside stays', async () => {
  threads = { ...held('ready', [thread('T1', 41)]), missing: 2 };
  said.beside = true;
  const host = await drawTimeline();
  act(() => takeTimeline(readWith([review(3), { cursor: 'c1', item: comment('IC_1') }])));
  await settle();
  act(() => focusedRows.set(VIEW, 'R1/unread'));
  const partly = shownThreads.get(VIEW);
  const [line] = partly.lines.get('R1')!;
  const lines = ['T1', 'T2', 'T3'].map((id) => ({ ...line!, thread: id }));
  act(() =>
    takeReviewThreads(VIEW, { ...partly, status: 'ready', lines: new Map([['R1', lines]]) }),
  );
  const on = host.querySelector('[aria-selected="true"]');
  expect(on?.getAttribute('data-key')).toBe('R1/T2');
  expect(followed).not.toHaveBeenCalled();
  // It goes where the reader does.
  await act(async () => {
    await command('timeline.down').run(NO_TARGET);
  });
  expect(followed.mock.lastCall?.[1]).toBe('T3');
});
