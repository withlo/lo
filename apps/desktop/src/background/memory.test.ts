import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { Execute } from './host.ts';
import { capped } from './memory.ts';
import { defaultLimits } from './runners.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('looks at the memory every second while a job runs, once more after, and not while none does', async () => {
  const looked: number[] = [];
  const past: number[] = [];
  const memory = { used: 100 };
  const job = Promise.withResolvers<void>();
  const execute: Execute = () => job.promise.then(() => ({ ok: true, value: undefined }));
  const run = capped(execute, {
    cap: 200,
    used: () => {
      looked.push(memory.used);
      return memory.used;
    },
    past: (bytes) => past.push(bytes),
  });
  expect(vi.getTimerCount()).toBe(0);

  const both = [1, 2].map(() => run('a', undefined, defaultLimits));
  memory.used = 200;
  await vi.advanceTimersByTimeAsync(2000);
  expect([looked, past]).toEqual([[200, 200], []]);
  memory.used = 201;
  await vi.advanceTimersByTimeAsync(1000);
  expect(past).toEqual([201]);

  job.resolve();
  await Promise.all(both);
  await vi.advanceTimersByTimeAsync(60_000);
  // Both jobs left as much behind.
  expect(past).toEqual([201, 201]);
  expect(looked).toHaveLength(4);
  expect(vi.getTimerCount()).toBe(0);

  void run('a', undefined, defaultLimits);
  expect(vi.getTimerCount()).toBe(1);
});

it('looks after a job that failed too', async () => {
  const past = vi.fn<(bytes: number) => void>();
  const run = capped(() => Promise.reject(new Error('no worker')), {
    cap: 1,
    used: () => 2,
    past,
  });
  await expect(run('a', undefined, defaultLimits)).rejects.toThrow('no worker');
  await vi.advanceTimersByTimeAsync(10_000);
  expect(past).toHaveBeenCalledTimes(1);
});
