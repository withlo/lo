// @vitest-environment jsdom
// The stack overview's row in the stack's tree: kept from the layer shown before until it's known
// whether this one's stack has an overview, and never with layers shown as one diff.

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished } from 'vitest';

import { installBridge } from '../../../window/test/bridge.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import { useStackOverviewRow } from './shared.ts';
import { stackless, stackStates } from './stack.ts';

installBridge({});

/** Whether a tree of `tab` has the row, `kept` from the layer shown before. */
function Shows({ tab, kept }: { tab: PullTab; kept: boolean }) {
  return useStackOverviewRow(tab, kept) === undefined ? 'none' : 'row';
}

function drawn(tab: PullTab, kept: boolean): HTMLElement {
  const box = document.createElement('div');
  const root = createRoot(box);
  onTestFinished(() => {
    act(() => root.unmount());
  });
  act(() => root.render(<Shows tab={tab} kept={kept} />));
  return box;
}

const layer: PullTab = { kind: 'pull', id: 't1:83', owner: 'rozed-dev', repo: 'e2e', number: 83 };
const run: PullTab = {
  ...layer,
  id: 't1:82-83',
  run: { layers: [82, 83], start: 'a'.repeat(40), from: 83 },
};

it('stays as another layer is shown, until it’s known whether its stack has one', () => {
  expect(drawn(layer, false).textContent).toBe('none');
  const kept = drawn(layer, true);
  expect(kept.textContent).toBe('row');
  act(() => stackless.set(layer.id, true));
  expect(kept.textContent).toBe('none');
  expect(stackStates.get(layer.id)).toBeUndefined();
});

it('isn’t there for layers shown as one diff, which no stack overview is read for', () => {
  expect(drawn(run, true).textContent).toBe('none');
});
