// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { PLACE_LIMIT, type Tab } from '../contract.ts';
import { makeTabState } from './kept.ts';
import { panels } from './panels.ts';
import { keepPlaces, SAVE_AFTER } from './places.ts';
import { showTabs, tabsStore } from './store.ts';

const keep = vi.fn<(id: string, part: string, place: string | null) => void>();

/** A row the reader is at, kept as its number; row 0 is the top, which is kept as nothing. */
const saved = {
  part: 'timeline',
  schema: z.number().int(),
  write: (row: string) => (row === '0' ? undefined : Number(row)),
  read: String,
} as const;

function pull(id: string, layers: number[] = []): Tab {
  return { id, kind: 'pull', owner: 'sharkdp', repo: 'fd', number: 2212, layers };
}

beforeEach(() => {
  vi.useFakeTimers();
  keepPlaces(keep);
});

afterEach(() => {
  showTabs({ tabs: [{ id: 'recent', kind: 'recent' }], active: 'recent' });
  vi.runAllTimers();
  vi.useRealTimers();
  keep.mockClear();
});

describe('where the reader is in a view', () => {
  it('starts as main kept it, each view by its own, and as at first where nothing kept reads', () => {
    const state = makeTabState(() => 'first', saved);
    showTabs({
      tabs: [pull('t1', [2212, 2213]), pull('t2'), pull('t3'), pull('t4')],
      active: 't1',
      places: {
        t1: { timeline: '7' },
        't1:2213': { timeline: '8' },
        t2: { timeline: '"no row"' },
        t3: { timeline: '{' },
        t4: { diff: '9' },
      },
    });
    expect(state.get('t1')).toBe('7');
    expect(state.get('t1:2213')).toBe('8');
    expect(['t2', 't3', 't4'].map((id) => state.get(id))).toEqual(['first', 'first', 'first']);
    vi.runAllTimers();
    expect(keep).not.toHaveBeenCalled();
  });

  it('is kept once it stops changing, as it is then, and forgotten where there’s nothing to keep', () => {
    const state = makeTabState(() => '0', saved);
    showTabs({ tabs: [pull('t1')], active: 't1', places: { t1: { timeline: '7' } } });
    for (const row of ['8', '9', '10']) state.set('t1', row);
    vi.advanceTimersByTime(SAVE_AFTER - 1);
    expect(keep).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(keep.mock.calls).toEqual([['t1', 'timeline', '10']]);
    // What's kept already isn't written again.
    state.set('t1', '10');
    vi.runAllTimers();
    expect(keep).toHaveBeenCalledTimes(1);
    state.set('t1', '0');
    vi.runAllTimers();
    expect(keep).toHaveBeenLastCalledWith('t1', 'timeline', null);
  });

  it('is kept as the window goes, without waiting', () => {
    const state = makeTabState(() => '0', saved);
    showTabs({ tabs: [pull('t1')], active: 't1' });
    state.set('t1', '3');
    window.dispatchEvent(new Event('pagehide'));
    expect(keep.mock.calls).toEqual([['t1', 'timeline', '3']]);
  });

  it('goes with its tab, and stays the window’s own in one that’s open, whatever main says it was', () => {
    const state = makeTabState(() => '0', saved);
    showTabs({ tabs: [pull('t1'), pull('t2')], active: 't1' });
    state.set('t1', '3');
    state.set('t2', '4');
    // Main says what it had before it heard of these.
    showTabs({ tabs: [pull('t1')], active: 't1', places: { t1: { timeline: '1' } } });
    expect(state.get('t1')).toBe('3');
    vi.runAllTimers();
    expect(keep.mock.calls).toEqual([['t1', 'timeline', '3']]);
    state.set('t2', '5');
    vi.runAllTimers();
    expect(keep).toHaveBeenCalledTimes(1);
  });

  it('stays as it was kept where it’s too long to keep', () => {
    const state = makeTabState(() => '', {
      part: 'sections',
      schema: z.string(),
      write: (text: string) => text,
      read: (text: string) => text,
    });
    showTabs({ tabs: [pull('t1')], active: 't1' });
    state.set('t1', 'a');
    vi.runAllTimers();
    state.set('t1', 'a'.repeat(PLACE_LIMIT));
    vi.runAllTimers();
    expect(keep.mock.calls).toEqual([['t1', 'sections', '"a"']]);
  });
});

describe('a tab’s middle views', () => {
  it('come back as they were kept, as if the tab had opened on the one with focus', () => {
    showTabs({
      tabs: [pull('t1'), pull('t2')],
      active: 't1',
      places: { t1: { views: '{"middle":"diff.view","reading":"timeline.view"}' } },
    });
    expect(panels.get('t1')).toEqual({
      middle: 'diff.view',
      opened: 'diff.view',
      reading: 'timeline.view',
    });
    expect(panels.get('t2')).toEqual({});
    panels.update('t2', (now) => ({
      ...now,
      middle: 'overview.view',
      code: 'diff.view',
      right: 'chat',
    }));
    vi.runAllTimers();
    expect(keep.mock.calls).toEqual([
      ['t2', 'views', '{"middle":"overview.view","code":"diff.view"}'],
    ]);
    expect(tabsStore.getState().active).toBe('t1');
  });
});
