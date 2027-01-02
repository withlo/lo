// @vitest-environment jsdom
// The header's button for approving, in whose place it says how your review stands: where that didn't
// go, why, in its tooltip and to a screen reader.

import { holdRegistry } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest';

import { createRegistry } from '../../../window/commands/registry.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import type * as MergeShared from '../../merge/window/shared.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import feature from './index.ts';
import { SAYS_COMMENTED } from './model.ts';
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

/** What the merge status has of your verdict, once it has been read. */
const merge = vi.hoisted(() => ({
  read: { yours: null, readAt: 0 } as MergeShared.VerdictRead | undefined,
}));
vi.mock('../../merge/window/shared.ts', async (original) => ({
  ...(await original<typeof MergeShared>()),
  useYourVerdict: () => merge.read,
  useReadsVerdict: () => merge.read === undefined,
}));

installBridge({ 'review.kept': () => null });

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  holdRegistry(createRegistry(feature.commands, 'mac'));
});

afterEach(() => {
  act(() => sents.set('v0', undefined));
});

/** Draws the header's buttons, and again as `draw` is called. */
function drawn() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  const draw = () => act(() => root.render(<ReviewButtons tab={{ ...TAB }} />));
  draw();
  return { host, draw, approve: () => host.querySelector('button') };
}

test('until Lo knows whether you approved, there’s only the room of "Approve…"', () => {
  merge.read = undefined;
  const { host, draw, approve } = drawn();
  const isShown = () => approve()?.closest('.invisible') === null;
  expect([approve()?.textContent, isShown()]).toEqual([expect.stringContaining('Approve…'), false]);
  // "Submit review…" is there from the first.
  expect(host.querySelectorAll('button')[1]?.closest('.invisible')).toBeNull();
  const button = approve();
  merge.read = { yours: { event: 'APPROVE', on: HEAD }, readAt: 0 };
  draw();
  expect([approve()?.textContent, isShown()]).toEqual(['You approved aaaaaaa', true]);
  merge.read = { yours: null, readAt: 0 };
  draw();
  expect([approve()?.textContent, isShown()]).toEqual([expect.stringContaining('Approve…'), true]);
  expect(approve()).toBe(button);
  // What you sent from here is known from the press.
  merge.read = undefined;
  act(() => sents.set('v0', { event: 'APPROVE', on: HEAD, pending: undefined, stage: 'going' }));
  expect([approve()?.textContent, isShown()]).toEqual(['You approved aaaaaaa', true]);
  merge.read = { yours: null, readAt: 0 };
});

/** `ms` go by, with fake timers. */
function passes(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

test.each([
  ['your approval', { event: 'APPROVE', on: HEAD }, 'You approved aaaaaaa'],
  ['your request', { event: 'REQUEST_CHANGES', on: HEAD }, 'You requested changes on aaaaaaa'],
] as const)('a comment leaves %s on that revision said, from the press on', (_, yours, stands) => {
  onTestFinished(() => {
    merge.read = { yours: null, readAt: 0 };
  });
  merge.read = { yours, readAt: Date.now() };
  const { approve } = drawn();
  const comment = { event: 'COMMENT', on: HEAD, pending: undefined } as const;
  for (const sent of [
    { ...comment, stage: 'going' },
    { ...comment, stage: 'done', at: Date.now() },
  ] as const) {
    act(() => sents.set('v0', sent));
    expect(approve()?.textContent).toBe(stands);
  }
});

test.each([
  ['"Approve…"', null, 'Approve…'],
  ['"Approve…" on a newer revision', { event: 'APPROVE', on: 'b'.repeat(40) }, 'Approve…'],
] as const)('a comment says so for a moment, and then there’s %s again', (_, yours, stands) => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
    merge.read = { yours: null, readAt: 0 };
  });
  merge.read = { yours, readAt: Date.now() };
  const { approve } = drawn();
  expect(approve()?.textContent).toContain(stands);
  const comment = { event: 'COMMENT', on: HEAD, pending: undefined } as const;
  for (const away of [60_000, 5_000]) {
    // The header has been there for a while.
    passes(away);
    act(() => sents.set('v0', { ...comment, stage: 'going' }));
    expect(approve()?.textContent).toBe('You commented on aaaaaaa');
    act(() => sents.set('v0', { ...comment, stage: 'done', at: Date.now() }));
    passes(SAYS_COMMENTED - 1);
    expect(approve()?.textContent).toBe('You commented on aaaaaaa');
    passes(1);
    expect(approve()?.textContent).toContain(stands);
  }
});

test('a review that didn’t go says why without its dialog', () => {
  const { host, approve } = drawn();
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
