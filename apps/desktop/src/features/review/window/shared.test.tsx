// @vitest-environment jsdom
// Whether you approved what's on screen, as whatever offers to approve goes by.

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, onTestFinished, test, vi } from 'vitest';

import type * as MergeShared from '../../merge/window/shared.ts';
import type * as RevisionsShared from '../../revisions/window/shared.ts';
import { useApproved } from './shared.ts';
import { sents, type Sent } from './store.ts';

const HEAD = 'a'.repeat(40);
const OLDER = 'b'.repeat(40);

/** What the merge status has of your verdict, once it has been read. */
const merge = vi.hoisted(() => ({ read: undefined as MergeShared.VerdictRead | undefined }));
vi.mock('../../merge/window/shared.ts', async (original) => ({
  ...(await original<typeof MergeShared>()),
  useYourVerdict: () => merge.read,
  useReadsVerdict: () => merge.read === undefined,
}));
vi.mock('../../revisions/window/shared.ts', async (original) => ({
  ...(await original<typeof RevisionsShared>()),
  useHeadOnScreen: () => 'a'.repeat(40),
}));

/** What the merge status has once GitHub says your verdict is `event`, on revision `on`. */
function yours(event: 'APPROVE' | 'REQUEST_CHANGES', on = HEAD): MergeShared.VerdictRead {
  return { yours: { event, on }, readAt: 0 };
}

function Says() {
  return String(useApproved('v0'));
}

test('you approved what’s on screen from the press on, and nothing says you didn’t until Lo knows', () => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    sents.set('v0', undefined);
  });
  const says = (sent: Partial<Sent> | undefined, read: MergeShared.VerdictRead | undefined) => {
    merge.read = read;
    sents.set(
      'v0',
      sent && { event: 'APPROVE', on: HEAD, pending: undefined, stage: 'going', ...sent },
    );
    act(() => root.render(<Says key={Math.random()} />));
    return host.textContent;
  };
  const none = { yours: null, readAt: 0 };
  expect([says(undefined, undefined), says(undefined, none)]).toEqual(['undefined', 'false']);
  expect(says(undefined, yours('APPROVE'))).toBe('true');
  expect(says(undefined, yours('APPROVE', OLDER))).toBe('false');
  expect([says({}, undefined), says({}, none), says({ on: OLDER }, none)]).toEqual([
    'true',
    'true',
    'false',
  ]);
  expect(says({ event: 'REQUEST_CHANGES' }, yours('APPROVE'))).toBe('false');
  expect(says({ stage: 'done', at: 1 }, none)).toBe('true');
  // A comment since, on its way or there, leaves your verdict as it is.
  for (const stage of ['going', 'done'] as const) {
    const comment = { event: 'COMMENT', stage, at: 1 } as const;
    expect([says(comment, yours('APPROVE')), says(comment, none)]).toEqual(['true', 'false']);
  }
  expect(says({ stage: 'failed' }, none)).toBe('false');
});
