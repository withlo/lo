import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { memoryWatch } from './memory.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** A watch on a process capped at 200 KB, which uses `process.used`, and when it was past that. */
function watched() {
  const process: { used: number | undefined } = { used: 100 };
  const past: number[] = [];
  const measured: number[] = [];
  const start = Date.now();
  const watch = memoryWatch({
    cap: 200 * 1024,
    used: () => {
      measured.push(Date.now() - start);
      return process.used;
    },
    past: (kilobytes) => past.push(kilobytes),
  });
  return { process, past, measured, watch };
}

it('measures the process every second while it works, once more after, and seldom while it doesn’t', async () => {
  const { measured, watch } = watched();
  watch.started();
  await vi.advanceTimersByTimeAsync(5000);
  expect(measured).toEqual([]);
  watch.heard('busy');
  await vi.advanceTimersByTimeAsync(2500);
  // Done and at work again between two measures, it's measured as often, not sooner or later.
  watch.heard('idle');
  watch.heard('busy');
  watch.heard('idle');
  await vi.advanceTimersByTimeAsync(60_000);
  expect(measured).toEqual([6000, 7000, 8000, 38_000]);
});

it('stops a process that says it’s at work and nothing more, once it’s past its cap', async () => {
  const { process, past, watch } = watched();
  watch.started();
  watch.heard('busy');
  await vi.advanceTimersByTimeAsync(60_000);
  process.used = 200;
  await vi.advanceTimersByTimeAsync(1000);
  expect(past).toEqual([]);
  process.used = 201;
  await vi.advanceTimersByTimeAsync(1000);
  expect(past).toEqual([201]);
});

it('stops one that hung before it said a thing, and hears nothing else it says', async () => {
  const { process, past, measured, watch } = watched();
  process.used = 300;
  watch.started();
  watch.heard({ working: 'busy' });
  await vi.advanceTimersByTimeAsync(29_000);
  expect(measured).toEqual([]);
  await vi.advanceTimersByTimeAsync(1000);
  expect(past).toEqual([300]);
});

it('measures nothing once the process stopped, and the next as one that isn’t at work', async () => {
  const { measured, watch } = watched();
  watch.started();
  watch.heard('busy');
  await vi.advanceTimersByTimeAsync(1000);
  watch.stopped();
  watch.heard('busy');
  await vi.advanceTimersByTimeAsync(60_000);
  expect(measured).toEqual([1000]);
  expect(vi.getTimerCount()).toBe(0);
  watch.started();
  await vi.advanceTimersByTimeAsync(29_000);
  expect(measured).toHaveLength(1);
  watch.heard('busy');
  await vi.advanceTimersByTimeAsync(1000);
  expect(measured).toHaveLength(2);
});
