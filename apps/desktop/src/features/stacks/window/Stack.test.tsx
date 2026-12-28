// @vitest-environment jsdom
// How the stack's tree draws each row main sends: text from pull requests without what would turn
// its direction around, the layer on screen's overview and viewed count from its tab, and the
// others' from what main read. And what the section does as it changes: where focus goes as what
// failed is read, the files beside it, held where they are as something comes at its top, and the
// row of what's on screen, brought into sight as the reader goes to it.

import { STACK_ROWS } from '@lo/ui';
import { holdRegistry } from '@lo/ui/commands';
import { act, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

import { createRegistry } from '../../../window/commands/registry.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import type * as OverviewShared from '../../overview/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import type { Row, StackView } from '../contract.ts';
import { keepLastTree, lastTree, stacks } from './layers.ts';
import { grewAtTop, layerOf, sectionOf, Stack, topOf, type OnScreen } from './Stack.tsx';

// The views whose stack has an overview, and whether each shows it, standing in for the overview
// feature.
const overviews = vi.hoisted(() => {
  const ids = new Map<string, boolean>();
  const listeners = new Set<() => void>();
  const set = (id: string, shown: boolean) => {
    ids.set(id, shown);
    for (const listener of listeners) listener();
  };
  return {
    ids,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    add: (id: string) => set(id, false),
    show: (id: string) => set(id, true),
  };
});
vi.mock('../../overview/window/shared.ts', async (original) => ({
  ...(await original<typeof OverviewShared>()),
  useStackOverviewRow: (tab: PullTab) => {
    const shown = useSyncExternalStore(overviews.subscribe, () => overviews.ids.get(tab.id));
    return shown === undefined ? undefined : { shown };
  },
}));

const ROW: Row = {
  number: 83,
  title: 'Stack B: rate limit GraphQL queries by cost',
  author: 'rozed-bot',
  authorType: 'User',
  head: 'stack/b',
  state: 'open',
  endedAt: null,
  current: false,
  branch: false,
  on: null,
  path: [82, 83],
  from: 82,
  review: 'changesRequested',
  checks: 'failing',
  queue: 2,
  needsRebase: false,
  overview: true,
  viewed: { source: 'layers', viewed: 41, files: 214, complete: false },
  threads: null,
};

const NOW = Date.parse('2026-11-29T12:00:00Z');

const ON_SCREEN: OnScreen = {
  count: { viewed: 1, total: 3, partial: true },
  overview: 'stale',
};

describe('a row', () => {
  it("shows another layer's review, checks, queue, overview and viewed count as main read them", () => {
    expect(layerOf(ROW, ON_SCREEN, NOW)).toEqual({
      key: '83',
      number: 83,
      title: 'Stack B: rate limit GraphQL queries by cost',
      state: 'open',
      author: { login: 'rozed-bot', image: 'lo-image://avatar/rozed-bot?s=40' },
      review: 'changes',
      checks: 'failing',
      queue: 2,
      needsRebase: false,
      overview: 'current',
      // GitHub's marks were read for the first 100 files only: "41+/214".
      viewed: { viewed: 41, total: 214, partial: true },
      branch: false,
      sitsOn: undefined,
    });
    expect(layerOf({ ...ROW, overview: false }, ON_SCREEN, NOW).overview).toBe('none');
    // From a fork, or before the repository's overviews are read.
    expect(layerOf({ ...ROW, overview: null }, ON_SCREEN, NOW).overview).toBeUndefined();
    expect(layerOf({ ...ROW, viewed: null }, ON_SCREEN, NOW).viewed).toBeUndefined();
  });

  it("shows the layer on screen's overview and viewed count from its tab", () => {
    const current = { ...ROW, current: true, viewed: { source: 'tab' as const } };
    expect(layerOf(current, ON_SCREEN, NOW)).toMatchObject({
      overview: 'stale',
      // GitHub listed only some of the files, so there may be more.
      viewed: { viewed: 1, total: 3, partial: true },
    });
    const listed = { ...ON_SCREEN, count: { viewed: 1, total: 3, partial: false } };
    expect(layerOf(current, listed, NOW).viewed).toEqual({ viewed: 1, total: 3, partial: false });
    expect(layerOf(current, { ...ON_SCREEN, count: undefined }, NOW).viewed).toBeUndefined();
  });

  it("counts another layer's unresolved threads as read with the layers, the one on screen's live", () => {
    const read = { ...ROW, threads: { unresolved: 3, threads: 120, complete: false } };
    // Only the first 100 threads' states were read: "3+".
    expect(layerOf(read, ON_SCREEN, NOW).threads).toEqual({ unresolved: 3, partial: true });
    const all = { ...ROW, threads: { unresolved: 2, threads: 4, complete: true } };
    expect(layerOf(all, ON_SCREEN, NOW).threads).toEqual({ unresolved: 2, partial: false });
    expect(layerOf(ROW, ON_SCREEN, NOW).threads).toBeUndefined();
    // The layer on screen counts every thread it has, once they're read; until then, as read.
    const current = { ...read, current: true };
    expect(layerOf(current, { ...ON_SCREEN, threads: 5 }, NOW).threads).toEqual({ unresolved: 5 });
    expect(layerOf(current, ON_SCREEN, NOW).threads).toEqual({ unresolved: 3, partial: true });
    // Another layer's count never comes from the threads on screen.
    expect(layerOf(read, { ...ON_SCREEN, threads: 5 }, NOW).threads).toEqual({
      unresolved: 3,
      partial: true,
    });
  });

  it('says when a layer merged or closed, with neither count, on screen or not', () => {
    const merged: Row = {
      ...ROW,
      state: 'merged',
      endedAt: NOW - 40 * 60_000,
      review: null,
      checks: null,
      queue: null,
      viewed: { source: 'tab' },
      threads: { unresolved: 3, threads: 5, complete: true },
      current: true,
    };
    expect(layerOf(merged, { ...ON_SCREEN, threads: 5 }, NOW)).toMatchObject({
      state: 'merged',
      when: '40 min ago',
      overview: 'stale',
      viewed: undefined,
      threads: undefined,
    });
    // When isn't known yet, as for one that just left the open pull requests.
    expect(layerOf({ ...merged, endedAt: null }, ON_SCREEN, NOW).when).toBeUndefined();
  });

  it('draws the text of a pull request without what turns its direction around', () => {
    const drawn = layerOf(
      { ...ROW, title: 'Fix ‮gnp.exe‬', author: 'mira⁦-chen', on: 82 },
      ON_SCREEN,
      NOW,
    );
    expect(drawn).toMatchObject({
      title: 'Fix gnp.exe',
      author: { login: 'mira-chen', image: undefined },
      sitsOn: 82,
    });
  });

  it('has the picture of who opened it, a bot’s by its app, and no one for a deleted account', () => {
    expect(layerOf(ROW, ON_SCREEN, NOW).author).toEqual({
      login: 'rozed-bot',
      image: 'lo-image://avatar/rozed-bot?s=40',
    });
    const bot = { ...ROW, author: 'renovate', authorType: 'Bot' };
    expect(layerOf(bot, ON_SCREEN, NOW).author?.image).toBe('lo-image://bot/renovate?s=40');
    const gone = { ...ROW, author: null, authorType: null };
    expect(layerOf(gone, ON_SCREEN, NOW).author).toBeUndefined();
  });
});

const lone = (more: Partial<NonNullable<Extract<StackView, { kind: 'none' }>['lone']>>) =>
  ({
    kind: 'none',
    lone: { root: 'main', start: null, layers: null, row: ROW, notes: [], ...more },
  }) satisfies StackView;

describe('what the left panel shows of a stack', () => {
  const FAILED = { kind: 'mergedFailed', text: 'Couldn’t check merged pull requests' } as const;
  it('holds the place of one GitHub named, and of no other, while it’s read', () => {
    expect(sectionOf({ kind: 'unknown', layers: 3 }, false)).toEqual({
      kind: 'held',
      layers: 3,
      failed: undefined,
    });
    expect(sectionOf({ kind: 'unknown', layers: null }, true)).toBeUndefined();
    expect(sectionOf(undefined, true)).toBeUndefined();
    // Once it couldn't be read, the place says so.
    expect(sectionOf(lone({ layers: 3, row: null, notes: [FAILED] }), false)).toEqual({
      kind: 'held',
      layers: 3,
      failed: FAILED.text,
    });
  });

  it('is the one layer where Lo couldn’t read all that’s around it, and says so', () => {
    const notes = [{ kind: 'busy' as const, text: 'Some may not be shown' }];
    expect(sectionOf(lone({ notes }), false)).toMatchObject({ kind: 'lone', rows: [ROW], notes });
  });

  it('is nothing of a pull request in no stack, unless its overview names one', () => {
    expect(sectionOf({ kind: 'none', lone: null }, false)).toBeUndefined();
    expect(sectionOf(lone({ notes: [{ kind: 'lost', merged: true }] }), false)).toBeUndefined();
    expect(sectionOf(lone({ notes: [{ kind: 'lost', merged: true }] }), true)).toEqual({
      kind: 'lone',
      rows: [ROW],
      root: 'main',
      notes: [{ kind: 'lost', merged: true }],
    });
    // Its search failed, and GitHub named no stack to hold a place for.
    expect(sectionOf(lone({ notes: [FAILED] }), false)).toBeUndefined();
    expect(sectionOf(lone({ notes: [FAILED] }), true)).toMatchObject({ kind: 'lone' });
  });
});

/** #82 and #83, or with `below`, a layer that landed under them. */
function treeOf(below: readonly number[] = []): Extract<StackView, { kind: 'stack' }> {
  const rows = [...below, 82, 83].map((number) => ({
    ...ROW,
    number,
    state: below.includes(number) ? ('merged' as const) : ('open' as const),
    endedAt: below.includes(number) ? NOW : null,
  }));
  return {
    kind: 'stack',
    root: 'main',
    start: null,
    githubStack: false,
    rows,
    notes: [],
    offered: true,
    callout: null,
  };
}

/** #80, which merged, and #83. */
function landedTree(): Extract<StackView, { kind: 'stack' }> {
  const one = treeOf([80]);
  return { ...one, rows: one.rows.filter((each) => each.number !== 82) };
}

/** Whether `panel` holds what came above its files out of sight. */
function isHeld(panel: HTMLElement): boolean {
  return panel.hasAttribute('data-lo-held-above');
}

const failed: StackView = lone({
  layers: 2,
  row: null,
  notes: [{ kind: 'mergedFailed', text: 'Couldn’t check merged pull requests' }],
});

let tabs = 0;

/**
 * The stack of a tab of its own, or of its view `id`, as `view`, over files in a left panel that lays
 * rows 20 tall: of a view that shows `run` as one diff, if given.
 */
function opened(
  view: StackView | undefined,
  id = `stack${(tabs += 1)}`,
  run?: PullTab['run'],
): { tab: PullTab; panel: HTMLElement } {
  const tab: PullTab = { kind: 'pull', id, owner: 'rozed-dev', repo: 'e2e', number: 83, run };
  stacks.set(id, view);
  const panel = document.createElement('div');
  panel.setAttribute('data-lo-left-scroll', '');
  const inner = document.createElement('div');
  panel.append(inner);
  document.body.append(panel);
  const root = createRoot(inner);
  onTestFinished(() => {
    act(() => root.unmount());
    panel.remove();
  });
  Object.defineProperty(panel, 'clientHeight', { value: 600 });
  act(() =>
    root.render(
      <>
        <Stack tab={tab} />
        <Files />
      </>,
    ),
  );
  return { tab, panel };
}

/** The files beside the stack, with one drawn. */
function Files() {
  return (
    <div data-lo-scope="tree">
      <div role="treeitem" tabIndex={-1} />
    </div>
  );
}

/** How tall what `element` draws is: its rows. */
function heightOf(element: Element): number {
  const rows = `[role="treeitem"], .stack-layer, [${STACK_ROWS}] > button`;
  return element.querySelectorAll(rows).length * 20;
}

/** How tall the section in `panel` may be, and how far its rows are scrolled. */
function placed(panel: HTMLElement): unknown[] {
  const box = panel.querySelector<HTMLElement>('[data-lo-stack]');
  const rows = panel.querySelector<HTMLElement>(`[${STACK_ROWS}]`);
  return [box?.style.maxHeight, rows?.scrollTop];
}

describe('the section', () => {
  /** Where the stack's rows are on the page. */
  let rowsAt = 0;

  afterEach(() => {
    rowsAt = 0;
  });

  beforeAll(() => {
    installBridge({ 'stacks.look': () => undefined, 'stacks.state': () => undefined });
    holdRegistry(createRegistry([], 'mac'));
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const row = this.matches('[role="tree"] [role="treeitem"]');
      return new DOMRect(0, row ? rowsAt : 0, 300, row ? 20 : heightOf(this));
    });
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
      return heightOf(this);
    });
  });

  it('gives the tree focus as what failed is read, or keeps it until there’s a tree', async () => {
    const { tab, panel } = opened(failed);
    const again = () =>
      [...panel.querySelectorAll('button')].find((each) => each.textContent === 'Try again');
    again()?.focus();
    expect(document.activeElement?.textContent).toBe('Try again');
    act(() => stacks.set(tab.id, treeOf()));
    await Promise.resolve();
    expect(document.activeElement).toBe(panel.querySelector('[role="tree"]'));
    const other = opened(failed);
    [...other.panel.querySelectorAll('button')]
      .find((each) => each.textContent === 'Try again')
      ?.focus();
    act(() => stacks.set(other.tab.id, { kind: 'unknown', layers: 2 }));
    await Promise.resolve();
    expect(other.panel.contains(document.activeElement)).toBe(true);
    act(() => stacks.set(other.tab.id, treeOf()));
    expect(document.activeElement).toBe(other.panel.querySelector('[role="tree"]'));
  });

  it('keeps its height, and its rows their place, as rows come at its top', () => {
    const { tab, panel } = opened(treeOf());
    expect(placed(panel)).toEqual(['', 0]);
    act(() => overviews.add(tab.id));
    expect(placed(panel)).toEqual(['min(40px, 50%)', 20]);
    // More come later.
    act(() => stacks.set(tab.id, treeOf([80, 81])));
    expect(placed(panel)).toEqual(['min(40px, 50%)', 60]);
    expect(panel.scrollTop).toBe(0);
    const landed = opened(treeOf());
    act(() => stacks.set(landed.tab.id, treeOf([80, 81])));
    expect(placed(landed.panel)).toEqual(['min(40px, 50%)', 40]);
    // Going to them, as by a key in the tree, ends it.
    act(() => {
      landed.panel
        .querySelector('[role="tree"]')
        ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }));
    });
    expect(placed(landed.panel)[0]).toBe('');
    // They stay out of sight as the tree takes the place of what held it.
    const waits = opened({ kind: 'unknown', layers: 2 });
    act(() => overviews.add(waits.tab.id));
    expect(placed(waits.panel)).toEqual(['min(40px, 50%)', 20]);
    act(() => stacks.set(waits.tab.id, treeOf()));
    expect(placed(waits.panel)).toEqual(['min(40px, 50%)', 20]);
    // One found late that the reader has gone to since.
    const late = opened({ kind: 'none', lone: null });
    const one = treeOf([80]);
    act(() => stacks.set(late.tab.id, { ...one, rows: one.rows.slice(0, 2) }));
    expect(late.panel.scrollTop).toBe(40);
    act(() => {
      late.panel
        .querySelector('[role="tree"]')
        ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }));
    });
    expect(late.panel.scrollTop).toBe(0);
    act(() => overviews.add(late.tab.id));
    expect(placed(late.panel)).toEqual(['min(40px, 50%)', 20]);
    // A layer pushed on top comes under the rows there were.
    const above = opened(treeOf());
    const grown = treeOf();
    const top = { ...ROW, number: 90 };
    act(() => stacks.set(above.tab.id, { ...grown, rows: [...grown.rows, top] }));
    expect(placed(above.panel)).toEqual(['', 0]);
  });

  it('keeps what was read of every layer while they show as one diff', () => {
    const counted = { source: 'layers' as const, viewed: 2, files: 5, complete: true };
    const rows = treeOf([80]).rows.map((row) => ({ ...row, viewed: counted }));
    const view = { ...treeOf(), rows: rows.map((row) => ({ ...row, current: row.number === 83 })) };
    const { panel } = opened(view, undefined, {
      layers: [80, 82, 83],
      start: 'a'.repeat(40),
      from: 83,
    });
    const top = panel.querySelector('[data-key="83"]');
    expect(top?.querySelector('[data-overview]')?.getAttribute('data-overview')).toBe('current');
    expect(top?.textContent).toContain('2 / 5');
  });

  it('keeps that the stack has an overview through a run of its layers, for the layer after it', () => {
    const { tab } = opened(treeOf());
    act(() => overviews.add(tab.id));
    const run = { layers: [82, 83], start: 'a'.repeat(40), from: 83 };
    opened(treeOf(), `${tab.id}:run`, run);
    expect(lastTree()).toMatchObject({ id: `${tab.id}:run`, overview: true });
    // The run's own tree comes after the one it starts with.
    act(() => stacks.set(`${tab.id}:run`, treeOf([80])));
    expect(lastTree()).toMatchObject({ id: `${tab.id}:run`, overview: true });
    // Of another tab, it's not known.
    opened(treeOf(), undefined, run);
    expect(lastTree()?.overview).toBe(false);
  });

  /** A stack that came late, held above the files, its rows at `top`, with its overview if `has`. */
  function cameLate(top: number, has = true): { tab: PullTab; panel: HTMLElement } {
    const { tab, panel } = opened({ kind: 'none', lone: null });
    if (has) act(() => overviews.add(tab.id));
    act(() => stacks.set(tab.id, landedTree()));
    expect(isHeld(panel)).toBe(true);
    rowsAt = top;
    return { tab, panel };
  }

  it('comes into sight as the reader opens the stack overview, unless its row is', () => {
    const { tab, panel } = cameLate(-60);
    expect(panel.scrollTop).toBeGreaterThan(0);
    act(() => overviews.show(tab.id));
    expect(isHeld(panel)).toBe(false);
    expect(panel.scrollTop).toBe(0);
    const seen = cameLate(0);
    act(() => overviews.show(seen.tab.id));
    expect(isHeld(seen.panel)).toBe(true);
    // Leaving it for the layer's own moves nothing.
    rowsAt = -60;
    act(() => overviews.add(seen.tab.id));
    expect(isHeld(seen.panel)).toBe(true);
  });

  it('stays out of sight as the overview’s row only comes, with the overview on screen', () => {
    const { tab, panel } = cameLate(-60, false);
    act(() => overviews.show(tab.id));
    expect(panel.querySelector('[aria-current="true"]')?.textContent).toBe('Stack overview');
    expect(isHeld(panel)).toBe(true);
  });

  it('comes into sight as the reader steps to a layer of it', async () => {
    const id = `stack${(tabs += 1)}`;
    keepLastTree({ id, number: 80, view: landedTree(), overview: false });
    // The next layer's view, its files drawn first.
    rowsAt = -20;
    const { panel } = opened(undefined, `${id}:83`);
    expect(isHeld(panel)).toBe(true);
    await vi.waitFor(() => expect(isHeld(panel)).toBe(false));
    expect(panel.scrollTop).toBe(0);
  });

  it('says merged pull requests are being checked in its head, and other notes under its rows', () => {
    const { tab, panel } = opened(treeOf());
    const height = () => panel.querySelector('section')?.childElementCount;
    const before = height();
    const text = 'Checking merged pull requests…';
    act(() => stacks.set(tab.id, { ...treeOf(), notes: [{ kind: 'merged', text }] }));
    expect(panel.querySelector('[role="status"]')?.textContent).toBe(text);
    expect(panel.querySelector('[role="note"]')).toBeNull();
    expect(height()).toBe(before);
    act(() => stacks.set(tab.id, { ...treeOf(), notes: [{ kind: 'limited', searched: 300 }] }));
    expect(panel.querySelector('[role="status"]')).toBeNull();
    expect(panel.querySelectorAll('[role="note"]')).toHaveLength(1);
  });

  it('says a stack is read again only once that has taken a second', () => {
    vi.useFakeTimers();
    try {
      const { tab, panel } = opened(treeOf());
      const text = 'Checking stack…';
      const said = () => panel.querySelector('[role="status"]')?.textContent;
      const again = { ...treeOf(), notes: [{ kind: 'checking' as const, text }] };
      act(() => stacks.set(tab.id, again));
      act(() => void vi.advanceTimersByTime(999));
      expect(said()).toBeUndefined();
      expect(panel.querySelector('[role="note"]')).toBeNull();
      act(() => void vi.advanceTimersByTime(1));
      expect(said()).toBe(text);
      act(() => stacks.set(tab.id, treeOf()));
      expect(said()).toBeUndefined();
      // The next time, it's a second again.
      act(() => stacks.set(tab.id, again));
      expect(said()).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('knows what came above what it showed first', () => {
    const { rows } = treeOf();
    const before = topOf(false, rows);
    expect(grewAtTop(before, false, rows)).toBe(false);
    expect(grewAtTop(before, true, rows)).toBe(true);
    expect(grewAtTop(topOf(true, rows), true, rows)).toBe(false);
    expect(grewAtTop(before, false, [{ ...ROW, number: 80 }, ...rows])).toBe(true);
    // The rows that replace their skeletons, and a stack with none of the layers it had.
    expect(grewAtTop(topOf(false, []), false, rows)).toBe(false);
    expect(grewAtTop(topOf(false, [{ ...ROW, number: 70 }]), false, rows)).toBe(false);
  });
});
