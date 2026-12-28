// The reader's refresh from the window: main reads the tab on screen again, by its view on screen,
// while its mark in the strip turns, for 400 ms at least; asking again meanwhile asks nothing more. A
// newer push it finds goes on screen only while the reader is where they were, with no box open.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Connection, PullView, Tab } from '../contract.ts';
import { MARKED_MS, refresh, refreshable, refreshingStore } from './refresh.ts';
import { onRefresh } from './refreshes.ts';
import { pullsStore, showTabs } from './store.ts';

const seen = vi.hoisted(() => ({
  refresh: vi.fn<(input: { id: string; front?: string[] }) => Promise<void>>(),
  reload: vi.fn<(input: { id: string }) => Promise<void>>(),
  shown: [] as string[],
  inputs: 0,
  writing: false,
}));

vi.mock('./main.ts', () => ({ main: () => ({ refresh: seen.refresh, reload: seen.reload }) }));
vi.mock('./shared.ts', () => ({ viewsShown: () => seen.shown }));
vi.mock('./newer.ts', () => ({ dismissedNewer: { set: () => undefined } }));
vi.mock('../../../window/inputs.ts', () => ({ inputsSoFar: () => seen.inputs }));
vi.mock('../../comments/window/shared.ts', () => ({ writingIn: () => seen.writing }));

const stack: Tab = {
  id: 'a',
  kind: 'pull',
  owner: 'rozed-dev',
  repo: 'e2e',
  number: 82,
  layer: 83,
  layers: [82, 83],
};

const queue: Tab = {
  id: 'q',
  kind: 'queue',
  owner: 'rozed-dev',
  repo: 'e2e',
  branch: 'main',
  login: 'rozed-bot',
};

/**
 * `tab` on screen, its view on screen standing with GitHub as `connection` says, with a `newer` push
 * than the one it shows, or a new start for its diff, if there's one.
 */
function onScreen(
  tab: Tab,
  connection: Connection = { kind: 'live' },
  newer: string | null = null,
  newStart?: string,
): void {
  showTabs({ tabs: [tab, { id: 'r', kind: 'recent' }], active: tab.id });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only these are read.
  const view = { id: 'a:83', connection, newer, newStart } as PullView;
  pullsStore.setState({ views: new Map([['a:83', view]]) });
}

/** Refreshes, its read ending once the function it returns is called. */
function reading() {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  seen.refresh.mockReturnValue(promise);
  const done = refresh();
  return async () => {
    resolve(undefined);
    await vi.advanceTimersByTimeAsync(MARKED_MS);
    await done;
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  seen.reload.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
  seen.shown = [];
  seen.inputs = 0;
  seen.writing = false;
  refreshingStore.setState({ ids: new Set() });
  vi.clearAllMocks();
});

describe('refreshing the tab on screen', () => {
  it('reads a pull request’s or a merge queue’s tab again, and nothing on Recent or Settings', () => {
    onScreen(stack);
    expect(refreshable()).toBe(true);
    onScreen(queue);
    expect(refreshable()).toBe(true);
    showTabs({ tabs: [{ id: 'r', kind: 'recent' }], active: 'r' });
    expect(refreshable()).toBe('');
    showTabs({ tabs: [{ id: 's', kind: 'settings' }], active: 's' });
    expect(refreshable()).toBe('');
  });

  it('says why a pull request’s tab can’t be read now', () => {
    onScreen(stack, { kind: 'signedOut', login: 'rozed-bot' });
    expect(refreshable()).toBe('Sign in again to refresh');
    onScreen(stack, { kind: 'rateLimited', login: 'rozed-bot', until: 0, secondary: false });
    expect(refreshable()).toBe('Rate limit reached');
  });

  it('asks main by the view on screen, and marks the tab until main has read it', async () => {
    onScreen(stack);
    // The timeline, with the code beside it.
    seen.shown = ['timeline.view', 'diff.whole'];
    const read = Promise.withResolvers<undefined>();
    seen.refresh.mockReturnValue(read.promise);
    const refreshing = refresh();
    expect(seen.refresh).toHaveBeenCalledExactlyOnceWith({
      id: 'a:83',
      front: ['timeline', 'diff'],
    });
    expect(refreshingStore.getState().ids).toEqual(new Set(['a']));
    // Asked again meanwhile, nothing more is asked, and nothing is said.
    await refresh();
    expect(seen.refresh).toHaveBeenCalledOnce();
    // An answer slower than that stops it as it comes in.
    vi.advanceTimersByTime(MARKED_MS + 100);
    expect(refreshingStore.getState().ids).toEqual(new Set(['a']));
    read.resolve(undefined);
    await refreshing;
    expect(refreshingStore.getState().ids).toEqual(new Set());
    expect(refreshable()).toBe(true);
  });

  it('marks the tab for 400 ms from the press at least, so an answer in at once still shows', async () => {
    expect(MARKED_MS).toBe(400);
    onScreen(stack);
    seen.refresh.mockResolvedValue(undefined);
    let done = false;
    void refresh().then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(MARKED_MS - 1);
    expect(refreshingStore.getState().ids).toEqual(new Set(['a']));
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
    expect(refreshingStore.getState().ids).toEqual(new Set());
    expect(seen.refresh).toHaveBeenCalledOnce();
  });

  it('leaves it to what’s open over the view, where that takes it', async () => {
    onScreen(stack);
    const asked: string[] = [];
    let takes = true;
    const stop = onRefresh((view) => {
      asked.push(view);
      return takes;
    });
    await refresh();
    expect(asked).toEqual(['a:83']);
    expect(seen.refresh).not.toHaveBeenCalled();
    expect(refreshingStore.getState().ids).toEqual(new Set());

    takes = false;
    await reading()();
    expect(seen.refresh).toHaveBeenCalledOnce();
    stop();
    await reading()();
    expect(asked).toHaveLength(2);
  });

  it('stops marking the tab when main couldn’t be asked', async () => {
    onScreen(queue);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    seen.refresh.mockRejectedValue(new Error('main is gone'));
    const refreshing = refresh();
    await vi.advanceTimersByTimeAsync(MARKED_MS);
    await refreshing;
    expect(seen.refresh).toHaveBeenCalledExactlyOnceWith({ id: 'q' });
    expect(refreshingStore.getState().ids).toEqual(new Set());
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  describe('with a newer push', () => {
    const HEAD = 'a'.repeat(40);

    it('shows one Lo knows of at the press, and one it hears of as soon as it does', async () => {
      onScreen(stack, { kind: 'live' }, HEAD);
      await reading()();
      expect(seen.reload).toHaveBeenCalledExactlyOnceWith({ id: 'a:83' });
      seen.reload.mockClear();

      onScreen(stack);
      const read = reading();
      expect(seen.reload).not.toHaveBeenCalled();
      onScreen(stack, { kind: 'live' }, HEAD);
      expect(seen.reload).toHaveBeenCalledExactlyOnceWith({ id: 'a:83' });
      await read();
      expect(seen.reload).toHaveBeenCalledOnce();
      // One that comes later comes by itself.
      onScreen(stack, { kind: 'live' }, 'b'.repeat(40));
      expect(seen.reload).toHaveBeenCalledOnce();
    });

    it('shows where the diff starts once the base branch changed, as it does a push', async () => {
      onScreen(stack);
      const read = reading();
      onScreen(stack, { kind: 'live' }, null, HEAD);
      expect(seen.reload).toHaveBeenCalledExactlyOnceWith({ id: 'a:83' });
      await read();
      expect(seen.reload).toHaveBeenCalledOnce();
    });

    it('asks main for the newest as the read ends, when the window has heard of none', async () => {
      onScreen(stack);
      await reading()();
      expect(seen.reload).toHaveBeenCalledExactlyOnceWith({ id: 'a:83' });
    });

    it('changes nothing on screen once the reader has done anything since, unless they ask again', async () => {
      onScreen(stack);
      const read = reading();
      seen.inputs += 1;
      onScreen(stack, { kind: 'live' }, HEAD);
      expect(seen.reload).not.toHaveBeenCalled();
      await refresh();
      onScreen(stack, { kind: 'live' }, HEAD);
      expect(seen.reload).toHaveBeenCalledOnce();
      await read();
    });

    it('changes nothing on screen while a comment box is open, or the tab isn’t on screen', async () => {
      onScreen(stack, { kind: 'live' }, HEAD);
      seen.writing = true;
      await reading()();
      expect(seen.reload).not.toHaveBeenCalled();

      seen.writing = false;
      onScreen(stack);
      const read = reading();
      showTabs({ tabs: [stack, { id: 'r', kind: 'recent' }], active: 'r' });
      await read();
      expect(seen.reload).not.toHaveBeenCalled();
    });
  });
});
