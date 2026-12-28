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

import { createRegistry } from '../../../window/commands/registry.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import type * as Comments from '../../comments/window/shared.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab, PullView } from '../../tab/window/shared.ts';
import type { Item, Timeline, TimelineView } from '../contract.ts';
import { READING } from './actions.ts';
import feature from './index.ts';
import { focusedRows, places, takeTimeline } from './store.ts';
import { TimelineMiddle } from './TimelineView.tsx';

const HEAD = 'a'.repeat(40);
let VIEW = 't0';

// Its first rows wait for their posts to be ready to draw, which `store.test.ts` tests: here they are.
vi.mock('../../comments/window/shared.ts', async (original) => ({
  ...(await original<typeof Comments>()),
  readyPosts: () => Promise.resolve(),
}));

/** The editors drawn, each a text field. */
const editors = vi.hoisted(() => ({ drawn: [] as HTMLTextAreaElement[] }));
vi.mock('@lo/ui/code', () => ({
  plainKeys: {},
  createComposer: (parent: HTMLElement, init: ComposerInit, on: ComposerEvents) => {
    const field = document.createElement('textarea');
    field.value = init.draft;
    field.addEventListener('input', () => on.change(field.value));
    parent.append(field);
    editors.drawn.push(field);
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

/** What main was asked to open. */
const opened: unknown[] = [];

installBridge({
  'app.info': () => ({ nonce: 'n0' }),
  'comments.current': () => ({ threads: undefined, review: undefined, drafts: undefined }),
  'comments.draft': () => undefined,
  'comments.body': () => new Promise(() => {}),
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
