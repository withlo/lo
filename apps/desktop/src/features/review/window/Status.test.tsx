// @vitest-environment jsdom
// The header's button for approving, in whose place it says how your review stands: where that didn't
// go, why, in its tooltip and to a screen reader.

import { holdRegistry } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest';

import { createRegistry } from '../../../window/commands/registry.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import feature from './index.ts';
import { ReviewButtons } from './Status.tsx';
import { sents } from './store.ts';

const HEAD = 'a'.repeat(40);
const TAB: PullTab = { id: 'v0', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 94 };

vi.mock('../../tab/window/shared.ts', async (original) => {
  const pull = {
    acting: { kind: 'account', login: 'rozed-bot' },
    connection: { kind: 'live' },
    header: { state: 'open', author: 'mira-chen' },
    shown: 'a'.repeat(40),
  };
  return {
    ...(await original<typeof TabShared>()),
    activeTab: () => ({ id: 'v0', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 94 }),
    pullOf: () => pull,
    usePull: () => pull,
    runOf: () => undefined,
    useRun: () => undefined,
  };
});

installBridge({ 'review.kept': () => null });

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  holdRegistry(createRegistry(feature.commands, 'mac'));
});

afterEach(() => {
  act(() => sents.set('v0', undefined));
});

test('a review that didn’t go says why without its dialog', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  act(() => root.render(<ReviewButtons tab={TAB} />));
  const approve = () => host.querySelector('button');
  const describedBy = () =>
    document.getElementById(approve()?.getAttribute('aria-describedby') ?? '')?.textContent;
  expect(approve()?.textContent).toContain('Approve…');
  expect(describedBy()).toBeUndefined();
  act(() =>
    sents.set('v0', {
      event: 'APPROVE',
      on: HEAD,
      pending: 'PRR_1',
      stage: 'failed',
      refusal: { kind: 'comments', why: 'deleted', comments: ['C_1'] },
    }),
  );
  expect(approve()?.textContent).toBe('Couldn’t approve aaaaaaa');
  expect(describedBy()).toBe('You deleted a comment in it');
  expect(host.querySelector('[role="status"]')?.textContent).toBe(
    'Couldn’t approve aaaaaaa. You deleted a comment in it.',
  );
});
