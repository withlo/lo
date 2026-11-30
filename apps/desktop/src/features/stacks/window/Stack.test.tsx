// @vitest-environment jsdom
// How the stack's tree draws each row main sends: text from pull requests without what would turn
// its direction around, the layer on screen's overview and viewed count from its tab, and the
// others' from what main read.

import { describe, expect, it } from 'vitest';

import type { Row } from '../contract.ts';
import { layerOf, type OnScreen } from './Stack.tsx';

const ROW: Row = {
  number: 83,
  title: 'Stack B: rate limit GraphQL queries by cost',
  author: 'rozed-bot',
  authorType: 'User',
  head: 'stack/b',
  state: 'open',
  current: false,
  branch: false,
  on: null,
  path: [82, 83],
  review: 'changesRequested',
  checks: 'failing',
  queue: 2,
  needsRebase: false,
  overview: true,
  viewed: { source: 'layers', viewed: 41, files: 214, complete: false },
  threads: null,
};

const ON_SCREEN: OnScreen = {
  count: { viewed: 1, total: 3, partial: true },
  overview: 'stale',
};

describe('a row', () => {
  it("shows another layer's review, checks, queue, overview and viewed count as main read them", () => {
    expect(layerOf(ROW, ON_SCREEN)).toEqual({
      key: '83',
      number: 83,
      title: 'Stack B: rate limit GraphQL queries by cost',
      state: 'open',
      author: { login: 'rozed-bot', image: 'lo-image://avatar/rozed-bot?s=40' },
      review: 'changes',
      checks: 'failing',
      queue: 2,
      needsRebase: false,
      overview: 'current',
      // GitHub's marks were read for the first 100 files only: "41+/214".
      viewed: { viewed: 41, total: 214, partial: true },
      branch: false,
      sitsOn: undefined,
    });
    expect(layerOf({ ...ROW, overview: false }, ON_SCREEN).overview).toBe('none');
    // From a fork, or before the repository's overviews are read.
    expect(layerOf({ ...ROW, overview: null }, ON_SCREEN).overview).toBeUndefined();
    expect(layerOf({ ...ROW, viewed: null }, ON_SCREEN).viewed).toBeUndefined();
  });

  it("shows the layer on screen's overview and viewed count from its tab", () => {
    const current = { ...ROW, current: true, viewed: { source: 'tab' as const } };
    expect(layerOf(current, ON_SCREEN)).toMatchObject({
      overview: 'stale',
      // GitHub listed only some of the files, so there may be more.
      viewed: { viewed: 1, total: 3, partial: true },
    });
    const listed = { ...ON_SCREEN, count: { viewed: 1, total: 3, partial: false } };
    expect(layerOf(current, listed).viewed).toEqual({ viewed: 1, total: 3, partial: false });
    expect(layerOf(current, { ...ON_SCREEN, count: undefined }).viewed).toBeUndefined();
  });

  it("counts another layer's unresolved threads as read with the layers, the one on screen's live", () => {
    const read = { ...ROW, threads: { unresolved: 3, threads: 120, complete: false } };
    // Only the first 100 threads' states were read: "3+".
    expect(layerOf(read, ON_SCREEN).threads).toEqual({ unresolved: 3, partial: true });
    const all = { ...ROW, threads: { unresolved: 2, threads: 4, complete: true } };
    expect(layerOf(all, ON_SCREEN).threads).toEqual({ unresolved: 2, partial: false });
    expect(layerOf(ROW, ON_SCREEN).threads).toBeUndefined();
    // The layer on screen counts every thread it has, once they're read; until then, as read.
    const current = { ...read, current: true };
    expect(layerOf(current, { ...ON_SCREEN, threads: 5 }).threads).toEqual({ unresolved: 5 });
    expect(layerOf(current, ON_SCREEN).threads).toEqual({ unresolved: 3, partial: true });
    // Another layer's count never comes from the threads on screen.
    expect(layerOf(read, { ...ON_SCREEN, threads: 5 }).threads).toEqual({
      unresolved: 3,
      partial: true,
    });
  });

  it('draws the text of a pull request without what turns its direction around', () => {
    const drawn = layerOf(
      { ...ROW, title: 'Fix ‮gnp.exe‬', author: 'mira⁦-chen', on: 82 },
      ON_SCREEN,
    );
    expect(drawn).toMatchObject({
      title: 'Fix gnp.exe',
      author: { login: 'mira-chen', image: undefined },
      sitsOn: 82,
    });
  });

  it('has the picture of who opened it, a bot’s by its app, and no one for a deleted account', () => {
    expect(layerOf(ROW, ON_SCREEN).author).toEqual({
      login: 'rozed-bot',
      image: 'lo-image://avatar/rozed-bot?s=40',
    });
    const bot = { ...ROW, author: 'renovate', authorType: 'Bot' };
    expect(layerOf(bot, ON_SCREEN).author?.image).toBe('lo-image://bot/renovate?s=40');
    const gone = { ...ROW, author: null, authorType: null };
    expect(layerOf(gone, ON_SCREEN).author).toBeUndefined();
  });
});
