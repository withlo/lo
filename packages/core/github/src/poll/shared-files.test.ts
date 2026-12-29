import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { RequestGate } from '../client.ts';
import type { FilesPage, PullFiles, ReadFiles } from '../files.ts';
import { PullRef } from '../refs.ts';
import { RequestQueue } from './queue.ts';
import {
  FilesUnwanted,
  FIRST_PAGE_KEPT_FOR,
  PULL_FILES_KEPT_FOR,
  SharedPullFiles,
} from './shared-files.ts';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const PULL = new PullRef('octo', 'repo', 1);
const LIMITS: ReadFiles = { maxPages: 3, keepRequests: 0 };

/** A made-up read of the files: `pages` requests of 100 ms each, through the gate, logged. */
function pagesRead(pages: number, log: string[]) {
  return async (_pull: PullRef, _limits: ReadFiles, gate: RequestGate): Promise<PullFiles> => {
    for (let page = 1; page <= pages; page++) {
      const release = await gate(false);
      try {
        log.push(`files ${page}`);
        await new Promise((resolve) => setTimeout(resolve, 100));
      } finally {
        release();
      }
    }
    return { files: [], head: undefined, cutShort: undefined };
  };
}

test('a pull requests files are read once for everyone who asks, and kept a while', async () => {
  const log: string[] = [];
  const shared = new SharedPullFiles(pagesRead(2, log));
  const wanted = { wanted: () => true };
  const both = Promise.all([
    shared.read(PULL, 'abc', LIMITS, wanted),
    shared.read(PULL, 'abc', LIMITS, wanted),
  ]);
  await vi.advanceTimersByTimeAsync(300);
  const [diff, tree] = await both;
  expect(tree).toBe(diff);
  expect(await shared.read(PULL, 'abc', LIMITS, wanted)).toBe(diff);
  // Another head is read afresh, and so is this one once it's been kept long enough.
  void shared.read(PULL, 'def', LIMITS, wanted);
  await vi.advanceTimersByTimeAsync(PULL_FILES_KEPT_FOR);
  void shared.read(PULL, 'abc', LIMITS, wanted);
  await vi.advanceTimersByTimeAsync(300);
  expect(log).toEqual(['files 1', 'files 2', 'files 1', 'files 2', 'files 1', 'files 2']);
});

test('a pull requests files read nothing more once nobody wants them, and the next ask reads again', async () => {
  const log: string[] = [];
  const shared = new SharedPullFiles(pagesRead(3, log));
  let wanted = true;
  const first = shared.read(PULL, 'abc', LIMITS, { wanted: () => wanted }).catch((error) => error);
  await vi.advanceTimersByTimeAsync(50);
  // The tab closed, or another head is on screen, as the first page is read.
  wanted = false;
  await vi.advanceTimersByTimeAsync(500);
  expect(await first).toBeInstanceOf(FilesUnwanted);
  expect(log).toEqual(['files 1']);
  const again = shared.read(PULL, 'abc', LIMITS, { wanted: () => true });
  await vi.advanceTimersByTimeAsync(500);
  await again;
  expect(log).toEqual(['files 1', 'files 1', 'files 2', 'files 3']);
});

test('a pull requests files go ahead of background reads while someone who wants them waits on them', async () => {
  const log: string[] = [];
  const queue = new RequestQueue(0);
  const shared = new SharedPullFiles(pagesRead(2, log), queue);
  const background = async (name: string) => {
    const done = await queue.gate('background')(false);
    log.push(name);
    await new Promise((resolve) => setTimeout(resolve, 300));
    done();
  };
  for (const name of ['a', 'b', 'c']) void background(name);
  let onScreen = false;
  void shared.read(PULL, 'abc', LIMITS, {
    wanted: () => true,
    priority: () => (onScreen ? 'foreground' : 'background'),
  });
  await vi.advanceTimersByTimeAsync(200);
  expect(log).toEqual(['a']);
  // Its tab comes on screen, which the next request to come or go finds.
  onScreen = true;
  await vi.advanceTimersByTimeAsync(1000);
  expect(log.toSorted()).toEqual(['a', 'b', 'c', 'files 1', 'files 2']);
  // Both pages go while the second is read, and neither waits for the third.
  expect(log.at(-1)).toBe('c');
});

test('a pull requests files go at once when someone who waits on them asks too', async () => {
  const log: string[] = [];
  const queue = new RequestQueue(0);
  const shared = new SharedPullFiles(pagesRead(1, log), queue);
  void queue.gate('background')(false);
  void shared.read(PULL, 'abc', LIMITS, { wanted: () => true });
  await vi.advanceTimersByTimeAsync(0);
  expect(log).toEqual([]);
  void shared.read(PULL, 'abc', LIMITS, { wanted: () => true, priority: 'foreground' });
  await vi.advanceTimersByTimeAsync(0);
  expect(log).toEqual(['files 1']);
});

test('a first page nobody can use is let go of, and the files are read as ever', async () => {
  const log: string[] = [];
  const page = { files: [], next: undefined, last: undefined };
  const reads = (first: () => Promise<FilesPage>) => {
    const given: unknown[] = [];
    const shared = new SharedPullFiles(
      async (_pull, _limits, _gate, _head, beginning) => {
        given.push(await beginning);
        return { files: [], head: undefined, cutShort: undefined };
      },
      undefined,
      async (_pull, _limits, gate) => {
        (await gate(false))();
        log.push('first page');
        return first();
      },
    );
    return { shared, given };
  };
  const wanted = { wanted: () => true };
  // GitHub couldn't be reached, or it doesn't say which head it's at.
  for (const first of [() => Promise.reject(new Error('offline')), () => Promise.resolve(page)]) {
    const { shared, given } = reads(first);
    shared.begin(PULL, LIMITS, wanted);
    await shared.read(PULL, 'abc', LIMITS, wanted);
    expect(given).toEqual([undefined]);
  }
  expect(log.splice(0)).toEqual(['first page', 'first page']);
  // The tab closed before its turn: it never goes.
  const { shared } = reads(() => Promise.resolve(page));
  shared.begin(PULL, LIMITS, { wanted: () => false });
  await vi.advanceTimersByTimeAsync(0);
  expect(log).toEqual([]);
  // One of the head asked for is used, but only so long after it came: its base may have moved.
  const file = { filename: 'a', status: 'added' as const, additions: 1, deletions: 0, changes: 1 };
  const found = { ...page, files: [{ ...file, contents_url: 'https://a.test/a?ref=abc' }] };
  for (const [after, given] of [
    [FIRST_PAGE_KEPT_FOR - 1, found],
    [FIRST_PAGE_KEPT_FOR, undefined],
  ] as const) {
    const late = reads(() => Promise.resolve(found));
    late.shared.begin(PULL, LIMITS, wanted);
    await vi.advanceTimersByTimeAsync(after);
    await late.shared.read(PULL, 'abc', LIMITS, wanted);
    expect(late.given).toEqual([given]);
  }
});
