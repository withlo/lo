// @vitest-environment jsdom
// Recent as drawn: its keys act on the row chosen, once it's in sight, and a right-click on a row
// chooses it and lists what they do, opening it in Lo or on GitHub.

import { findScope, menuSections, scopeTarget } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, beforeEach, expect, it, onTestFinished } from 'vitest';

import { closeMenu, currentMenu } from '../../../window/commands/menus.tsx';
import { createRegistry, registry } from '../../../window/commands/registry.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import { scrollPast } from '../../../window/test/scrolled.ts';
import type { RecentPull } from '../contract.ts';
import open from './index.ts';
import { RecentTab } from './Recent.tsx';
import { recentStore } from './rows.ts';

const row = (number: number): RecentPull => ({
  owner: 'rozed-dev',
  repo: 'e2e',
  number,
  title: `Change ${number}`,
  state: 'open',
  author: 'jun-park',
  viewed: null,
  login: 'rozed-bot',
  openedAt: Date.now(),
});

const bridge = installBridge({
  'open.refreshRecent': () => undefined,
  'open.open': () => ({ kind: 'tab', id: 't1' }),
  'tab.openExternal': () => undefined,
});

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  createRegistry(open.commands, 'mac');
});

beforeEach(() => {
  bridge.calls.length = 0;
  recentStore.setState({ rows: [row(80), row(81)], query: '', chosen: undefined });
});

/** Draws Recent, and gives its list. */
async function drawn(): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => {
      closeMenu();
      root.unmount();
    });
    host.remove();
  });
  await act(async () => {
    root.render(<RecentTab />);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const list = host.querySelector<HTMLElement>('[role="listbox"]');
  if (!list) throw new Error('Recent has no list.');
  return list;
}

/** What the window asked main on `channel`, each time. */
const asked = (channel: string) =>
  bridge.calls.filter(([each]) => each === channel).map(([, input]) => input);

/** Runs `id` as its key in `list` would. */
const run = (id: string, list: HTMLElement) =>
  act(() => void registry().run(id, scopeTarget(findScope(list)), undefined, true));

it('opens the row the keys are on, in Lo or on GitHub', async () => {
  const list = await drawn();
  expect(list.querySelectorAll('[role="option"]')).toHaveLength(2);
  run('open.nextRecent', list);
  run('open.openOnGithub', list);
  expect(asked('tab.openExternal')).toEqual([{ url: 'https://github.com/rozed-dev/e2e/pull/81' }]);
  run('open.openRecent', list);
  expect(asked('open.open')).toEqual([
    {
      text: 'https://github.com/rozed-dev/e2e/pull/81',
      chose: { login: 'rozed-bot' },
      heading: { title: 'Change 81', state: 'open' },
    },
  ]);
});

it('brings the row the keys are on in sight as they go to it, and before one acts on it', async () => {
  const list = await drawn();
  const pane = list.closest('main')!;
  scrollPast(pane, list.querySelectorAll<HTMLElement>('[role="option"]')[1]!);
  run('open.nextRecent', list);
  expect(pane.scrollTop).toBe(100);
  pane.scrollTop = 300;
  run('open.openOnGithub', list);
  expect(pane.scrollTop).toBe(100);
  expect(asked('tab.openExternal')).toEqual([]);
  run('open.openOnGithub', list);
  expect(asked('tab.openExternal')).toHaveLength(1);
});

it('lists the same for the row right-clicked, which the keys go to', async () => {
  const list = await drawn();
  const second = list.querySelectorAll('[role="option"]')[1];
  act(() => {
    second?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  });
  expect(recentStore.getState().chosen).toBe('rozed-dev/e2e#81');
  const target = currentMenu()?.target;
  expect(target).toEqual({ kind: 'row', row: 'rozed-dev/e2e#81' });
  const menu = target ? menuSections(registry(), target).flat() : [];
  expect(menu.map((item) => item.label)).toEqual(['Open pull request', 'Open on GitHub']);
  // Another list's row has neither.
  expect(menuSections(registry(), { kind: 'row', row: 'queued-81' })).toEqual([]);
});
