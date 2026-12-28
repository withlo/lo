// @vitest-environment jsdom
// Recent as drawn: a page whose rows say what each pull request is, whose keys act on the row chosen,
// once it's in sight, as the status bar's hints do, and where a right-click on a row chooses it and
// lists what they do, opening it in Lo or on GitHub.

import { findScope, holdRegistry, menuSections, scopeTarget } from '@lo/ui/commands';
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
  holdRegistry(createRegistry(open.commands, 'mac'));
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

it('says a pull request’s title over its number, where it is and who wrote it, then when it was opened', async () => {
  const [first] = (await drawn()).querySelectorAll('[role="option"]');
  const [icon, words, end] = first?.children ?? [];
  expect(icon?.outerHTML).toContain('Open');
  expect([...(words?.children ?? [])].map((line) => line.textContent)).toEqual([
    'Change 80',
    '#80rozed-dev/e2e·jun-park',
  ]);
  expect(end?.textContent).toMatch(/\d/);
});

it('has a hint in its status bar for each of the list’s keys, which runs it', async () => {
  const list = await drawn();
  const hints = [...document.querySelectorAll<HTMLElement>('footer button')];
  expect(hints.map((hint) => hint.firstChild?.textContent)).toEqual([
    'Next',
    'Previous',
    'Open',
    'Open on GitHub',
    'Filter…',
  ]);
  expect(hints.filter((hint) => hint.hasAttribute('aria-disabled'))).toEqual([]);
  act(() => hints[0]?.click());
  expect(list.querySelector('[aria-selected="true"]')?.textContent).toContain('Change 81');
  act(() => hints[4]?.click());
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Filter pull requests');
});

it('leaves `⏎` in its filter to an input method finishing a word', async () => {
  await drawn();
  const field = document.querySelector('input[type="search"]');
  const enter = (isComposing: boolean) =>
    act(() => {
      const event = { key: 'Enter', bubbles: true, cancelable: true, isComposing };
      field?.dispatchEvent(new KeyboardEvent('keydown', event));
    });
  enter(true);
  expect(asked('open.open')).toEqual([]);
  enter(false);
  expect(asked('open.open')).toHaveLength(1);
});

it('gives its list the keys as anything around it is clicked', async () => {
  const list = await drawn();
  const page = list.closest<HTMLElement>('[tabindex="-1"]');
  act(() => {
    list.blur();
    page?.focus();
  });
  expect(document.activeElement).toBe(list);
});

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
  const pane = list.closest<HTMLElement>('[data-lo-page-body]')!;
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
