// @vitest-environment jsdom
// Closing a tab from the window: at once, as main has it, but where a view of it has something on
// its way to main, which goes first, as where the reader is in it does.

import { afterEach, expect, it, vi } from 'vitest';

import type { Tab } from '../contract.ts';
import { closeTab, onClosing } from './closing.ts';
import { keepPlaces, keepSoon } from './places.ts';
import { showTabs } from './store.ts';

const seen = vi.hoisted(() => ({
  close: vi.fn<(input: { id?: string }) => Promise<void>>(() => Promise.resolve()),
}));

vi.mock('./main.ts', () => ({ main: () => ({ close: seen.close }) }));

const stack: Tab = {
  id: 'a',
  kind: 'pull',
  owner: 'rozed-dev',
  repo: 'e2e',
  number: 82,
  layer: 83,
  layers: [82, 83],
};
const recent: Tab = { id: 'r', kind: 'recent' };

afterEach(() => vi.clearAllMocks());

it('closes the tab on screen as main has it, or the one named', async () => {
  showTabs({ tabs: [stack, recent], active: 'a' });
  void closeTab();
  void closeTab();
  void closeTab('r');
  // Asked at once, so two quick presses close two tabs.
  expect(seen.close.mock.calls).toEqual([[{}], [{}], [{ id: 'r' }]]);
  await closeTab();
});

it('hands main where the reader is in it first, for the tab to be opened again there', async () => {
  showTabs({ tabs: [stack], active: 'a' });
  const calls: string[] = [];
  keepPlaces((id, part, place) => calls.push(`${part} of ${id}: ${place ?? 'none'}`));
  seen.close.mockImplementationOnce(() => {
    calls.push('close');
    return Promise.resolve();
  });
  keepSoon('a:83', 'diff', () => 12);
  await closeTab();
  expect(calls).toEqual(['diff of a:83: 12', 'close']);
});

it('waits for what any view of the tab has on its way, then closes that tab', async () => {
  showTabs({ tabs: [stack, recent], active: 'a' });
  let done!: () => void;
  const stop = onClosing((view) =>
    view === 'a:83' ? new Promise<void>((resolve) => (done = resolve)) : undefined,
  );
  const closing = closeTab();
  // Another tab comes on screen meanwhile, and closes at once.
  showTabs({ tabs: [stack, recent], active: 'r' });
  await closeTab();
  expect(seen.close.mock.calls).toEqual([[{}]]);
  done();
  await closing;
  expect(seen.close.mock.calls).toEqual([[{}], [{ id: 'a' }]]);
  stop();
});

it('closes the next tab too, pressed again while the first one waits', async () => {
  showTabs({ tabs: [stack, recent], active: 'a' });
  let done!: () => void;
  const stop = onClosing((view) =>
    view === 'a:83' ? new Promise<void>((resolve) => (done = resolve)) : undefined,
  );
  const presses = [closeTab(), closeTab(), closeTab('a')];
  await Promise.resolve();
  expect(seen.close).not.toHaveBeenCalled();
  done();
  await Promise.all(presses);
  // The one that waited, then whichever main shows by then.
  expect(seen.close.mock.calls).toEqual([[{ id: 'a' }], [{}]]);
  stop();
});

it('closes a tab whose comment couldn’t be handed over', async () => {
  showTabs({ tabs: [stack], active: 'a' });
  const stop = onClosing((view) => (view === 'a:83' ? Promise.reject(new Error('no')) : undefined));
  await closeTab();
  expect(seen.close.mock.calls).toEqual([[{ id: 'a' }]]);
  stop();
});
