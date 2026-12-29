// @vitest-environment jsdom
// Closing a tab from the window: at once, as main has it, but where a view of it has something on
// its way to main, which goes first, as where the reader is in it does; and closing several.

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Tab } from '../contract.ts';
import { closeMerged, closeOthers, closeTab, mergedTabs, onClosing } from './closing.ts';
import { keepPlaces, keepSoon } from './places.ts';
import { showTabs } from './store.ts';

const seen = vi.hoisted(() => ({
  close: vi.fn<(input: { ids?: string[] }) => Promise<void>>(() => Promise.resolve()),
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

/** The tab `p<number>`, of a pull request that is `state`. */
function pull(number: number, state: 'open' | 'merged'): Tab {
  return { id: `p${number}`, kind: 'pull', owner: 'sharkdp', repo: 'fd', number, state };
}

afterEach(() => vi.clearAllMocks());

it('closes the tab on screen as main has it, or the one named', async () => {
  showTabs({ tabs: [stack, recent], active: 'a' });
  void closeTab();
  void closeTab();
  void closeTab('r');
  // Asked at once, so two quick presses close two tabs.
  expect(seen.close.mock.calls).toEqual([[{}], [{}], [{ ids: ['r'] }]]);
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
  expect(seen.close.mock.calls).toEqual([[{}], [{ ids: ['a'] }]]);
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
  expect(seen.close.mock.calls).toEqual([[{ ids: ['a'] }], [{}]]);
  stop();
});

it('closes a tab whose comment couldn’t be handed over', async () => {
  showTabs({ tabs: [stack], active: 'a' });
  const stop = onClosing((view) => (view === 'a:83' ? Promise.reject(new Error('no')) : undefined));
  await closeTab();
  expect(seen.close.mock.calls).toEqual([[{ ids: ['a'] }]]);
  stop();
});

describe('closing several', () => {
  const mergedStack: Tab = {
    ...stack,
    state: 'merged',
    stack: { layers: [82, 83], root: 'stack/root' },
  };
  const tabs = [pull(1, 'merged'), pull(2, 'open'), mergedStack, pull(3, 'merged')];

  it('closes the others in one go, from the last to the first, so each opens again where it was', async () => {
    showTabs({ tabs, active: 'p2' });
    await closeOthers();
    expect(seen.close.mock.calls).toEqual([[{ ids: ['p3', 'a', 'p1'] }]]);
  });

  it('closes the one on screen last, where the others are another tab’s, so it’s back first', async () => {
    showTabs({ tabs, active: 'p3' });
    await closeOthers('p2');
    expect(seen.close.mock.calls).toEqual([[{ ids: ['a', 'p1', 'p3'] }]]);
  });

  it('waits for what any of them has on its way, and for one closing already, but closes that once', async () => {
    showTabs({ tabs, active: 'p2' });
    const done: (() => void)[] = [];
    const stop = onClosing((view) =>
      view === 'p1' || view === 'a:83'
        ? new Promise<void>((resolve) => done.push(resolve))
        : undefined,
    );
    const presses = [closeTab('p1'), closeOthers(), closeOthers()];
    expect(done).toHaveLength(2);
    expect(seen.close).not.toHaveBeenCalled();
    for (const each of done) each();
    await Promise.all(presses);
    expect(seen.close.mock.calls).toEqual([[{ ids: ['p1'] }], [{ ids: ['p3', 'a'] }]]);
    stop();
  });

  it('closes the merged ones, but not a stack’s, whose other layers may be open', async () => {
    showTabs({ tabs, active: 'p2' });
    expect(mergedTabs().map(({ id }) => id)).toEqual(['p1', 'p3']);
    await closeMerged();
    expect(seen.close.mock.calls).toEqual([[{ ids: ['p3', 'p1'] }]]);
  });
});
