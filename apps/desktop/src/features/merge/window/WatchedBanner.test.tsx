// @vitest-environment jsdom
// The banner of the auto-merge watch's word, as its pull request merges: it stays, in the past, and
// shows the push rather than turn off what's over.

import { holdRegistry } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it, onTestFinished, vi } from 'vitest';

import { createRegistry } from '../../../window/commands/registry.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import type { Watched } from '../contract.ts';
import feature from './index.ts';
import { heardWatched } from './watched.ts';
import { WatchedBanner, watchedSwitch } from './WatchedBanner.tsx';
import { watchedWords } from './watchedWords.ts';

/** The state of the tab's pull request, as its header has it, and what hears it change. */
const pull = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    state: 'open',
    listeners,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
});
vi.mock('../../tab/window/shared.ts', async (original) => {
  const { useSyncExternalStore } = await import('react');
  const shared = await original<typeof TabShared>();
  const tab: PullTab = { id: 't138', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 138 };
  return {
    ...shared,
    activeTab: () => tab,
    pullOf: () => ({ header: { state: pull.state } }),
    usePull: () => useSyncExternalStore(pull.subscribe, () => pull.state),
    onPullView: (_tab: string, listener: () => void) => pull.subscribe(listener),
  };
});

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  // The keys its buttons show.
  holdRegistry(createRegistry([...feature.commands], 'mac'));
});

it('stays once its pull request merged, in the past, with nothing left to turn off', () => {
  const tab: PullTab = { id: 't138', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 138 };
  const watched: Watched = {
    key: '00000000-0000-4000-8000-000000000001',
    owner: 'rozed-dev',
    repo: 'e2e',
    number: 138,
    login: 'rozed-bot',
    kind: 'cantTell',
    approved: 'a'.repeat(40),
    head: 'b'.repeat(40),
    why: null,
    cause: null,
  };
  const words = (ended: 'merged' | undefined) =>
    watchedWords(watched, ended, undefined, () => undefined);
  heardWatched(watched);
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(<WatchedBanner tab={tab} />));
  onTestFinished(() => act(() => root.unmount()));
  const said = vi.fn<() => void>();
  onTestFinished(watchedSwitch.subscribe(tab, said));
  /** What its one button does, as it starts. */
  const action = () => container.querySelector('[data-lo-banner="action"]')?.textContent ?? '';
  expect(container.textContent).toContain(words(undefined).title);
  expect(action()).toMatch(/^Turn off/);

  act(() => {
    pull.state = 'merged';
    for (const listener of pull.listeners) listener();
  });
  expect(said).toHaveBeenCalledTimes(1);
  expect(watchedSwitch.said(tab)?.title).toBe(words('merged').title);
  expect(container.textContent).toContain(words('merged').title);
  expect(action()).toMatch(/^Show/);
});
