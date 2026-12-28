// @vitest-environment jsdom
// A pull request's tab while it's still choosing whether to stay on the middle view it opened on:
// what its header and the app menu say of that view. And one the window stopped on each time it was
// drawn, which draws none of what stopped it.

import { commandsOf, NO_TARGET } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

import { onMenuStale } from '../../../window/commands/bar.ts';
import { createRegistry } from '../../../window/commands/registry.ts';
import { defineView, Slots } from '../../../window/slots.tsx';
import { FIRST_LAYOUT } from '../contract.ts';
import keys from '../keys.ts';
import { panels } from './panels.ts';
import { PullRequestTab } from './PullRequestTab.tsx';
import { left, middle, over, right, showingMiddle, type PullTab } from './shared.ts';
import { showTabs } from './store.ts';

vi.mock('./main.ts', () => ({
  main: () => ({
    layout: () => Promise.resolve(FIRST_LAYOUT),
    keepLayout: () => Promise.resolve(),
  }),
}));

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  createRegistry(commandsOf(keys), 'mac');
});

const fd: PullTab = { id: 'fd', kind: 'pull', owner: 'sharkdp', repo: 'fd', number: 2212 };

/** Whether the tab is still choosing whether to stay on the view it opened on. */
let choosing = true;
const listeners = new Set<() => void>();

const views = [
  defineView(middle, {
    id: 'overview.view',
    order: 0,
    label: 'Overview',
    kind: 'reading',
    choosing: {
      now: () => choosing,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      stay: () => {},
    },
    render: () => null,
  }),
  defineView(middle, {
    id: 'diff.view',
    order: 1,
    label: 'Diff',
    kind: 'code',
    render: () => null,
  }),
];

/** Whether the app menu checks the overview's command. */
const checked = () => showingMiddle('overview.view').checked?.(NO_TARGET);

describe('a tab still choosing whether to stay on the view it opened on', () => {
  it('has no view chosen, in its header or the app menu, until it has, and tells the menu then', () => {
    act(() => showTabs({ tabs: [fd], active: 'fd' }));
    panels.set('fd', { middle: 'overview.view', opened: 'overview.view' });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    onTestFinished(() => {
      act(() => root.unmount());
      container.remove();
    });
    act(() =>
      root.render(
        <Slots views={views}>
          <PullRequestTab tab={fd} />
        </Slots>,
      ),
    );
    const chosen = () =>
      [...container.querySelectorAll('[aria-label="View"] [role="tab"][aria-selected="true"]')].map(
        (tab) => tab.textContent,
      );
    expect(container.querySelectorAll('[aria-label="View"] [role="tab"]')).toHaveLength(2);
    expect(chosen()).toEqual([]);
    expect(checked()).toBe(false);

    let told = 0;
    onTestFinished(onMenuStale(() => (told += 1)));
    act(() => {
      choosing = false;
      for (const listener of listeners) listener();
    });
    expect(chosen()).toEqual(['Overview']);
    expect(checked()).toBe(true);
    expect(told).toBe(1);
  });
});

describe('a pull request the window stopped on each time it was drawn', () => {
  it('draws nothing a feature puts in it, only why, until the reader asks for it', () => {
    let drawn = 0;
    const part = () => {
      drawn += 1;
      return null;
    };
    const parts = [
      defineView(middle, { id: 'timeline.view', order: 0, label: 'Timeline', render: part }),
      defineView(left, { id: 'tree.files', order: 0, render: part }),
      defineView(right, { id: 'comments.threads', order: 0, label: 'Threads', render: part }),
      defineView(over, { id: 'diff.bar', order: 0, render: part }),
    ];
    act(() => showTabs({ tabs: [fd], active: 'fd', without: { fd: 'all' } }));
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    onTestFinished(() => {
      act(() => root.unmount());
      container.remove();
    });
    act(() =>
      root.render(
        <Slots views={parts}>
          <PullRequestTab tab={fd} />
        </Slots>,
      ),
    );
    expect(drawn).toBe(0);
    expect(container.querySelector('[data-lo-failed]')?.textContent).toContain('Can’t open #2212');
    act(() => showTabs({ tabs: [fd], active: 'fd' }));
    expect(drawn).toBeGreaterThan(0);
    expect(container.querySelector('[data-lo-failed]')).toBeNull();
  });
});
