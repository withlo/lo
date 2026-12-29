// @vitest-environment jsdom
import { LOADING_SLOW_MS } from '@lo/ui';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import { useSaysWait, WaitNote } from './WaitNote.tsx';
import type { Wait } from './waits.ts';

beforeEach(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function Said({ waits, goes }: { waits: Wait | undefined; goes: boolean }) {
  const says = useSaysWait(waits, goes);
  return (
    says && (
      <WaitNote
        tab="t1"
        waits={says}
        at="b"
        range="r1 → r3"
        drawn="a"
        onShow={() => undefined}
        onBack={() => undefined}
      />
    )
  );
}

/** The note over the diff, as what the next view waits for changes: what it says, and its button. */
function noted() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  const says = () => host.querySelector('[role="status"]')?.textContent;
  return {
    says,
    button: () => host.querySelector('button')?.textContent,
    waits(waits: Wait | undefined, goes = true) {
      act(() => root.render(<Said waits={waits} goes={goes} />));
      return says();
    },
  };
}

test('a file’s lines on their way are said once they’re slow, with a way to have the next view without them', () => {
  const note = noted();
  note.waits('lines');
  act(() => void vi.advanceTimersByTime(LOADING_SLOW_MS - 1));
  expect(note.says()).toBeUndefined();
  act(() => void vi.advanceTimersByTime(1));
  expect(note.says()).toBe('r1 → r3 waits for this file’s lines');
  expect(note.button()).toBe('Show r1 → r3');
});

test('what it waited for is said until the next view is there, though nothing holds that by then', () => {
  const note = noted();
  note.waits('comment');
  act(() => void vi.advanceTimersByTime(1_000));
  expect(note.says()).toBe('r1 → r3 waits for your comment');
  expect(note.waits(undefined)).toBe('r1 → r3 waits for your comment');
  expect(note.waits(undefined, false)).toBeUndefined();
});
