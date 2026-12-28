// @vitest-environment jsdom
// The timeline's view while it's read: `c` opens the box at its end with no row there yet, and the
// rows come above it with the box, what's typed in it and its focus as they were. While it's on
// screen: what would move something there is held, and a button says so until it's pressed. And an
// event that stands for several, which `za` expands.

import type { ComposerEvents, ComposerInit } from '@lo/ui/code';
import { holdRegistry, NO_TARGET } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import { notice } from '../../../window/commands/notices.tsx';
import { createRegistry } from '../../../window/commands/registry.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import type * as CommentsShared from '../../comments/window/shared.ts';
import type { SentReview } from '../../review/window/shared.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab, PullView } from '../../tab/window/shared.ts';
import type { Item, Timeline, TimelineView } from '../contract.ts';
import { READING } from './actions.ts';
import feature from './index.ts';
import { focusedRows, places, takeTimeline } from './store.ts';
import { TimelineMiddle } from './TimelineView.tsx';

const HEAD = 'a'.repeat(40);
let VIEW = 't0';

/** The editors drawn, each a text field. */
const editors = vi.hoisted(() => ({
  drawn: [] as HTMLTextAreaElement[],
  /** What each tells its box. */
  on: [] as ComposerEvents[],
}));
vi.mock('@lo/ui/code', () => ({
  plainKeys: {},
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

const said = vi.hoisted(() => ({ pull: undefined as unknown, tab: undefined as unknown }));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => said.tab,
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
}));

/** What the comments feature says is on its way, where a test says it, and not the feature. */
const going = vi.hoisted(() => ({
  sent: undefined as readonly CommentsShared.OnPull[] | undefined,
}));
vi.mock('../../comments/window/shared.ts', async (original) => {
  const real = await original<typeof CommentsShared>();
  return {
    ...real,
    // Its first rows wait for their posts to be ready to draw, which `store.test.ts` tests: here
    // they are.
    readyPosts: () => Promise.resolve(),
    useSentOnPull(view: string) {
      const sent = real.useSentOnPull(view);
      return going.sent ?? sent;
    },
  };
});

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

installBridge({
  'app.info': () => ({ nonce: 'n0' }),
  'comments.current': () => ({ threads: undefined, review: undefined, drafts: undefined }),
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
function comment(id: string): Item {
  return {
    kind: 'comment',
    comment: {
      id,
      author: { login: 'ravi-k', type: 'User' },
      body: 'Please wait.',
      createdAt: AT,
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

/** The timeline, on screen as it's read. */
async function drawTimeline(): Promise<HTMLElement> {
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => {
    act(() => root.unmount());
    host.remove();
  };
  act(() => root.render(<TimelineMiddle tab={tab()} shown />));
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

test('a review submitted is the last row from the press, and GitHub’s copy takes its place, with the keyboard', async () => {
  onTestFinished(holdRegistry(createRegistry(feature.commands, 'mac')));
  const wentAt = Date.now();
  reviews.sent = {
    event: 'APPROVE',
    on: HEAD,
    text: 'Ship it.',
    comments: 2,
    wentAt,
    state: 'sending',
    at: undefined,
    id: undefined,
    pending: 'PRR_1',
  };
  onTestFinished(() => {
    reviews.sent = undefined;
  });
  const host = await drawTimeline();
  act(() => takeTimeline(read('IC_1')));
  await settle();
  const last = () => host.querySelector<HTMLElement>('ol > li:last-child')!;
  expect(last().textContent).toContain('rozed-bot approved these changes');
  expect(last().textContent).toContain('Submitting…');
  expect(last().textContent).toContain('Ship it.');
  expect(last().textContent).toContain('2 comments');
  expect(reviews.settled).toEqual([]);
  for (let row = 0; row < 2; row++) {
    await act(async () => {
      await command('timeline.down').run(NO_TARGET);
    });
  }
  expect(last().getAttribute('aria-selected')).toBe('true');

  const { timeline, ...view } = read('IC_1');
  const at = new Date(wentAt + 500).toISOString();
  const review: Item = {
    kind: 'review',
    review: {
      id: 'PRR_1',
      author: { login: 'rozed-bot', type: 'User' },
      body: 'Ship it.',
      state: 'APPROVED',
      createdAt: at,
      submittedAt: at,
      lastEditedAt: undefined,
      url: 'https://github.com/rozed-dev/e2e/pull/94#pullrequestreview-1',
      hidden: false,
      commit: HEAD,
      comments: 2,
    },
  };
  const items = [...timeline!.items, { cursor: 'answered:PRR_1', item: review }];
  act(() => takeTimeline({ ...view, timeline: { ...timeline!, items } }));
  await settle();
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(3);
  expect(last().dataset['key']).toBe('PRR_1');
  expect(last().getAttribute('aria-selected')).toBe('true');
  expect(last().textContent).not.toContain('Submitting…');
  expect(reviews.settled).toContain(wentAt);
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
  going.sent = [
    {
      key: 'box-1',
      comment: undefined,
      text: 'Ship it.',
      state: 'uploading',
      wentAt: 0,
      at: undefined,
      send: 1,
      sentAt: undefined,
      before: undefined,
      over: [],
      copy: undefined,
      editedAt: undefined,
    },
  ];
  await drawTimeline();
  act(() => takeTimeline(read('IC_1')));
  await settle();
  const target = { kind: 'row', row: 'sent:box-1' } as const;
  // Its row still says it waits, and its box has nothing left to take back.
  expect(command('timeline.editComment').enabled?.(target)).toBe(true);
  await act(async () => {
    await command('timeline.editComment').run(target);
  });
  expect(notice()?.title).toBe('Sending…');
});

test('a scroll while something is held measures as few rows however long the timeline, once a frame, and compares none', async () => {
  onTestFinished(holdRegistry(createRegistry(feature.commands, 'mac')));
  const measured = layOut();
  const compared = vi.spyOn(JSON, 'stringify');
  onTestFinished(() => compared.mockRestore());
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

    compared.mockClear();
    measured.rows = 0;
    const pane = host.querySelector('[data-lo-scope="timeline"]')!;
    for (let times = 0; times < 10; times++) pane.dispatchEvent(new Event('scroll'));
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(compared).not.toHaveBeenCalled();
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
