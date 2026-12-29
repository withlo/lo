// @vitest-environment jsdom
// The kept drafts of a pull request in its status bar, drawn: how many there are, and their list,
// whose rows open them.

import { holdRegistry } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import { createRegistry } from '../../../window/commands/registry.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import type * as Boxes from './boxes.ts';
import { closeKeptDrafts, keptAway, showKeptDrafts } from './boxes.ts';
import feature from './index.ts';
import { KeptStatus } from './KeptStatus.tsx';

const opened = vi.hoisted(() => [] as string[]);
vi.mock('./boxes.ts', async (original) => ({
  ...(await original<typeof Boxes>()),
  openKeptDraft: (_view: string, id: string) => opened.push(id),
}));

const TAB: PullTab = { id: 'a', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 94 };
const KEPT = [
  { box: 'one', where: 'retry.ts · line 41 · r2' },
  { box: 'two', where: 'Reply · client.ts · line 7' },
];

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

beforeEach(() => {
  opened.length = 0;
  holdRegistry(createRegistry(feature.commands ?? [], 'mac'));
});

/** Draws the status item, with `kept` its drafts. */
function draw(kept = KEPT): HTMLElement {
  const host = document.createElement('div');
  host.className = 'lo-app';
  document.body.append(host);
  const root = createRoot(host);
  keptAway.set(TAB.id, kept);
  act(() => root.render(<KeptStatus tab={TAB} />));
  onTestFinished(() => {
    act(() => {
      closeKeptDrafts(TAB.id);
      root.unmount();
    });
    host.remove();
  });
  return host;
}

const item = () => document.querySelector<HTMLElement>('button[aria-haspopup="menu"]');
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];

/** Runs `what`, and lets what it starts settle: a menu highlights its first row a frame on. */
async function settled(what: () => void): Promise<void> {
  await act(async () => {
    what();
    await new Promise((settle) => requestAnimationFrame(() => setTimeout(settle, 0)));
  });
}

test('the item counts the kept drafts, and is gone with the last', () => {
  draw();
  expect(item()?.textContent).toBe('2 kept drafts');
  act(() => keptAway.set(TAB.id, KEPT.slice(1)));
  expect(item()?.textContent).toBe('1 kept draft');
  act(() => keptAway.set(TAB.id, []));
  expect(item()).toBeNull();
});

test('a click on it lists where each is, and a row opens its draft', async () => {
  draw();
  await settled(() => item()?.click());
  expect(rows().map((each) => each.textContent)).toEqual(KEPT.map(({ where }) => where));
  await settled(() => rows()[1]?.click());
  expect(opened).toEqual(['two']);
});

test('opened by its command, `⏎` opens the first', async () => {
  draw();
  await settled(() => showKeptDrafts(TAB.id));
  expect(rows()[0]?.hasAttribute('data-highlighted')).toBe(true);
  await settled(() =>
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    ),
  );
  expect(opened).toEqual(['one']);
});
