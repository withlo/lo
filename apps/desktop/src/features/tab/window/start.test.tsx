// @vitest-environment jsdom
// A diff whose start GitHub moved is taken once the reader is in the middle of nothing: at once
// before it's drawn, and else once they've done nothing for a while, with no box, dialog or
// selection of theirs open.

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import { QUIET, useTakesStart } from './start.ts';

const { takeStart, drawn, typing } = vi.hoisted(() => ({
  takeStart: vi.fn<(asked: { id: string }) => Promise<void>>(() => Promise.resolve()),
  drawn: { now: true },
  typing: { now: false },
}));
vi.mock('./main.ts', () => ({ main: () => ({ takeStart }) }));
vi.mock('../../diff/window/shared.ts', () => ({ diffDrawn: () => drawn.now }));
vi.mock('../../comments/window/shared.ts', () => ({ typingIn: () => typing.now }));

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

beforeEach(() => {
  vi.useFakeTimers();
  takeStart.mockClear();
  drawn.now = true;
  typing.now = false;
});

function Tab({ moved }: { moved: boolean }) {
  useTakesStart('t1', moved);
  return null;
}

/** Draws tab `t1`, whose diff has moved or not as the function returned is told. */
function tab() {
  const root = createRoot(document.createElement('div'));
  onTestFinished(() => {
    act(() => root.unmount());
    vi.useRealTimers();
  });
  return (moved: boolean) => act(() => root.render(<Tab moved={moved} />));
}

test('it’s taken once the reader has done nothing for a while, and only as it has moved', () => {
  const moves = tab();
  moves(false);
  vi.advanceTimersByTime(5 * QUIET);
  moves(true);
  // Reading on, a key at a time.
  for (let key = 0; key < 4; key++) {
    vi.advanceTimersByTime(QUIET / 2);
    window.dispatchEvent(new Event('wheel'));
  }
  expect(takeStart).not.toHaveBeenCalled();
  vi.advanceTimersByTime(2 * QUIET);
  expect(takeStart).toHaveBeenCalledWith({ id: 't1' });
  moves(false);
  takeStart.mockClear();
  vi.advanceTimersByTime(5 * QUIET);
  expect(takeStart).not.toHaveBeenCalled();
});

test('one that isn’t drawn yet starts there at once', () => {
  drawn.now = false;
  tab()(true);
  expect(takeStart).toHaveBeenCalledOnce();
});

test.each<[string, (on: HTMLElement) => void, (on: HTMLElement) => void]>([
  ['type in a comment box', () => (typing.now = true), () => (typing.now = false)],
  ['type in a field', (on) => on.focus(), (on) => on.blur()],
  ['have a dialog open', (on) => (on.role = 'dialog'), (on) => (on.role = null)],
  ['have a menu open', (on) => (on.role = 'menu'), (on) => (on.role = null)],
  [
    'select',
    () => document.getSelection()?.selectAllChildren(document.body),
    () => document.getSelection()?.removeAllRanges(),
  ],
])('never while they %s, and after', (_what, begin, end) => {
  const field = document.body.appendChild(document.createElement('textarea'));
  onTestFinished(() => field.remove());
  const moves = tab();
  for (const isDrawn of [true, false]) {
    drawn.now = isDrawn;
    begin(field);
    moves(true);
    vi.advanceTimersByTime(60 * QUIET);
    expect(takeStart).not.toHaveBeenCalled();
    end(field);
    vi.advanceTimersByTime(2 * QUIET);
    expect(takeStart).toHaveBeenCalled();
    moves(false);
    takeStart.mockClear();
  }
});
