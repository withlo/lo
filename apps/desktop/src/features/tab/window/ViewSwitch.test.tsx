// @vitest-environment jsdom
import { commandsOf } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, describe, expect, it, onTestFinished } from 'vitest';

import { createRegistry } from '../../../window/commands/registry.ts';
import { defineView, Slots, useViews } from '../../../window/slots.tsx';
import diffKeys from '../../diff/keys.ts';
import keys from '../keys.ts';
import { middleIds, panels } from './panels.ts';
import { middle, setViewsShown, type PullTab } from './shared.ts';
import { showTabs } from './store.ts';
import { ViewSwitch } from './ViewSwitch.tsx';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  createRegistry([...commandsOf(keys), ...commandsOf(diffKeys)], 'mac');
});

const fd: PullTab = { id: 'fd', kind: 'pull', owner: 'sharkdp', repo: 'fd', number: 2212 };

const views = [
  defineView(middle, { id: 'overview.view', order: 0, label: 'Overview', render: () => null }),
  defineView(middle, {
    id: 'diff.view',
    order: 1,
    label: 'Diff',
    command: 'diff.show',
    render: () => null,
  }),
];

/** The switch of the tab, which opened on the overview and is still choosing whether to stay. */
function Switch() {
  const on = 'overview.view';
  return <ViewSwitch tab={fd} views={useViews(middle)} shown={on} onScreen={[on]} choosing={on} />;
}

describe('the view switch of a tab still choosing whether to stay on the view it opened on', () => {
  it('has that view’s segment, not chosen, a click on it has the tab stay there, and each says its key', () => {
    let stayed = 0;
    const { ids, choosing } = middleIds;
    Object.assign(middleIds, {
      ids: ['overview.view', 'diff.view'],
      choosing: [
        { now: () => true, subscribe: () => () => {}, stay: () => (stayed += 1) },
        undefined,
      ],
    });
    act(() => showTabs({ tabs: [fd], active: 'fd' }));
    panels.set('fd', { middle: 'overview.view', opened: 'overview.view' });
    setViewsShown('fd', ['overview.view']);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    onTestFinished(() => {
      act(() => root.unmount());
      container.remove();
      Object.assign(middleIds, { ids, choosing });
    });
    act(() =>
      root.render(
        <Slots views={views}>
          <Switch />
        </Slots>,
      ),
    );
    const tabs = [...container.querySelectorAll<HTMLElement>('[role="tab"]')];
    expect(tabs.map((each) => each.textContent)).toEqual(['Overview', 'Diff']);
    expect(tabs.map((each) => each.getAttribute('aria-selected'))).toEqual(['false', 'false']);
    expect(tabs.map((each) => each.getAttribute('aria-description'))).toEqual([
      null,
      'Keys g then 2',
    ]);
    act(() => tabs[0]?.click());
    expect(stayed).toBe(1);
    // It stays on the one it's on: the diff is as it was.
    expect(panels.get('fd').middle).toBe('overview.view');
  });
});
