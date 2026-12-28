// @vitest-environment jsdom
// `gq` from a pull request's tab: the queue it shows, and why it shows none.

import { beforeEach, expect, it, vi } from 'vitest';

import { installBridge, type FakeBridge } from '../../../window/test/bridge.ts';
import type * as MergeShared from '../../merge/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import { canShowQueue, showQueueTab } from './actions.ts';

const TAB: PullTab = {
  id: 't1',
  kind: 'pull',
  owner: 'rozed-dev',
  repo: 'e2e',
  number: 138,
  title: 't',
  state: 'open',
};

/** Who the tab on screen acts as, and the branch its merge status says it merges into. */
const on = vi.hoisted(() => ({
  acting: { kind: 'account', login: 'rozed-bot' } as { kind: string; login?: string },
  into: undefined as { branch: string; queue: boolean } | undefined,
}));

vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => TAB,
  pullOf: () => ({ acting: on.acting, header: { base: { branch: 'layer-1' } } }),
}));
vi.mock('../../merge/window/shared.ts', async (original) => ({
  ...(await original<typeof MergeShared>()),
  mergesInto: () => on.into,
}));

let bridge: FakeBridge;

beforeEach(() => {
  on.acting = { kind: 'account', login: 'rozed-bot' };
  on.into = undefined;
  bridge = installBridge({ 'queue.show': () => 'q' });
});

it('shows the queue of the branch the pull request merges into, its own base until that’s read', async () => {
  expect(canShowQueue()).toBe(true);
  await showQueueTab();
  // As a layer of a GitHub stack merges into the stack's base.
  on.into = { branch: 'main', queue: true };
  expect(canShowQueue()).toBe(true);
  await showQueueTab();
  expect(bridge.calls).toEqual([
    ['queue.show', { id: 't1', branch: 'layer-1' }],
    ['queue.show', { id: 't1', branch: 'main' }],
  ]);
});

it('says that a branch has no queue, and shows none', async () => {
  on.into = { branch: 'main', queue: false };
  expect(canShowQueue()).toBe('`main` has no merge queue');
  await showQueueTab();
  on.acting = { kind: 'anonymous' };
  expect(canShowQueue()).toBe('Sign in to open the merge queue');
  expect(bridge.calls).toEqual([]);
});
