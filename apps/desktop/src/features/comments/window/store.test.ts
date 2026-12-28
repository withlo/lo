// The trees of comments being written: made as typing pauses, one at a time, the last of what's
// typed, and never twice at once, so what's sent has its tree at the press.

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { Rendered, WrittenInput } from '../jobs.ts';
import { treeOf, TreeAhead, writtenDrawn } from './store.ts';

const asked = vi.hoisted(() => ({
  /** Each tree asked for: its text, and its answer, given by the test. */
  trees: [] as { markdown: string; answer: () => void; fail: () => void }[],
}));

vi.mock('./main.ts', () => ({
  commentsJobs: () => ({
    written: ({ markdown }: WrittenInput) =>
      new Promise<Rendered>((resolve, reject) => {
        asked.trees.push({
          markdown,
          answer: () => resolve(treeSaying(markdown)),
          fail: () => reject(new Error('The process stopped.')),
        });
      }),
  }),
}));

const PULL = { owner: 'rozed-dev', repo: 'e2e', number: 94 };

/** How long typing pauses before its tree is made. */
const PAUSE = 100;

function treeSaying(value: string): Rendered {
  return {
    tree: {
      blocks: [{ kind: 'paragraph', children: [{ kind: 'text', value }] }],
      notes: [],
      diagnostics: [],
    },
  };
}

/** What's been asked for, in order. */
const texts = () => asked.trees.map(({ markdown }) => markdown);

beforeEach(() => {
  vi.useFakeTimers();
  asked.trees = [];
});

afterEach(() => {
  vi.useRealTimers();
});

test('a tree asked for as it’s made is that one, and one asked for after is made anew', async () => {
  const both = Promise.all([treeOf('Ship it.', PULL), treeOf('Ship it.', PULL)]);
  expect(texts()).toEqual(['Ship it.']);
  asked.trees[0]!.answer();
  await expect(both).resolves.toEqual([treeSaying('Ship it.'), treeSaying('Ship it.')]);
  const after = treeOf('Ship it.', PULL);
  expect(texts()).toEqual(['Ship it.', 'Ship it.']);
  asked.trees[1]!.answer();
  await after;
});

test('as typing pauses, the last of what’s typed has its tree made, one at a time', async () => {
  const ahead = new TreeAhead();
  // Of nothing, as the box opens.
  ahead.opened('', PULL);
  ahead.typed('Ship', PULL);
  await vi.advanceTimersByTimeAsync(PAUSE - 1);
  ahead.typed('Ship it.', PULL);
  await vi.advanceTimersByTimeAsync(PAUSE);
  expect(texts()).toEqual(['']);
  asked.trees[0]!.answer();
  await vi.advanceTimersByTimeAsync(0);
  expect(texts()).toEqual(['', 'Ship it.']);
  asked.trees[1]!.answer();
  await vi.advanceTimersByTimeAsync(PAUSE);
  expect(texts()).toEqual(['', 'Ship it.']);

  // It's the sent comment's, and no other text's.
  ahead.take('v1', 'Ship it, then.');
  expect(writtenDrawn('v1', 'Ship it, then.')).toBeUndefined();
  ahead.take('v1', 'Ship it.');
  expect(writtenDrawn('v1', 'Ship it.')?.rendered).toEqual(treeSaying('Ship it.'));
});

test('one that couldn’t be made leaves the next to be', async () => {
  const ahead = new TreeAhead();
  ahead.opened('Ship', PULL);
  asked.trees[0]!.fail();
  await vi.advanceTimersByTimeAsync(0);
  ahead.take('v2', 'Ship');
  expect(writtenDrawn('v2', 'Ship')).toBeUndefined();
  ahead.typed('Ship it.', PULL);
  await vi.advanceTimersByTimeAsync(PAUSE);
  asked.trees[1]!.answer();
  await vi.advanceTimersByTimeAsync(0);
  ahead.take('v2', 'Ship it.');
  expect(writtenDrawn('v2', 'Ship it.')).toBeDefined();
});
