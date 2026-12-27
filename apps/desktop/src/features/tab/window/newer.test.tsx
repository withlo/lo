// @vitest-environment jsdom
// A newer push is said once Lo knows who pushed it and which revision it is, or once it has waited
// long enough for that; one that comes after another is said in its place.

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, onTestFinished, test, vi } from 'vitest';

import type { Pushed } from './banners.ts';
import { NAME_WAIT, useSaysNewer } from './newer.ts';

const FIRST = 'a'.repeat(40);
const SECOND = 'b'.repeat(40);

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

/** Draws a component asking about tab `tab`: `says` is what it heard last. */
function asking(tab: string) {
  vi.useFakeTimers();
  let last = false;
  function Asking(props: { newer: string | null; revisions?: Pushed[]; coming: boolean }) {
    last = useSaysNewer(tab, props.newer, props.revisions, props.coming);
    return null;
  }
  const root = createRoot(document.createElement('div'));
  onTestFinished(() => {
    act(() => root.unmount());
    vi.useRealTimers();
  });
  return {
    draw: (newer: string | null, revisions?: Pushed[], coming = true) => {
      act(() => root.render(<Asking newer={newer} revisions={revisions ?? []} coming={coming} />));
    },
    says: () => last,
  };
}

const named = (head: string, number: number): Pushed => ({ head, number, pusher: 'ravi-k' });

test('a push is said once it’s named', () => {
  const { draw, says } = asking('named');
  draw(null);
  expect(says()).toBe(false);
  draw(FIRST);
  expect(says()).toBe(false);
  draw(FIRST, [{ ...named(FIRST, 2), pusher: null }]);
  expect(says()).toBe(false);
  draw(FIRST, [named(FIRST, 2)]);
  expect(says()).toBe(true);
  // Another after it takes its place at once, rather than the banner going and coming back.
  draw(SECOND, [named(FIRST, 2)]);
  expect(says()).toBe(true);
  draw(null);
  expect(says()).toBe(false);
});

test('a push that isn’t named in time is said all the same, and one that never will be, at once', () => {
  const late = asking('late');
  late.draw(FIRST);
  act(() => {
    vi.advanceTimersByTime(NAME_WAIT - 1);
  });
  expect(late.says()).toBe(false);
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(late.says()).toBe(true);
  const never = asking('never');
  never.draw(FIRST, undefined, false);
  expect(never.says()).toBe(true);
});
