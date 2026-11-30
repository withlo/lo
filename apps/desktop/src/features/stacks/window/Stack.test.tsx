// @vitest-environment jsdom
// How the stack's tree draws each row main sends: text from pull requests without what would turn
// its direction around, the layer on screen's overview and viewed count from its tab, and the
// others' from what main read.

import { describe, expect, it } from 'vitest';

import type { Row, StackView } from '../contract.ts';
import { layerOf, sectionOf, type OnScreen } from './Stack.tsx';

const ROW: Row = {
  number: 83,
  title: 'Stack B: rate limit GraphQL queries by cost',
  author: 'rozed-bot',
  authorType: 'User',
  head: 'stack/b',
  state: 'open',
  endedAt: null,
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

const NOW = Date.parse('2026-11-29T12:00:00Z');

const ON_SCREEN: OnScreen = {
  count: { viewed: 1, total: 3, partial: true },
  overview: 'stale',
};

describe('a row', () => {
  it("shows another layer's review, checks, queue, overview and viewed count as main read them", () => {
    expect(layerOf(ROW, ON_SCREEN, NOW)).toEqual({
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
    expect(layerOf({ ...ROW, overview: false }, ON_SCREEN, NOW).overview).toBe('none');
    // From a fork, or before the repository's overviews are read.
    expect(layerOf({ ...ROW, overview: null }, ON_SCREEN, NOW).overview).toBeUndefined();
    expect(layerOf({ ...ROW, viewed: null }, ON_SCREEN, NOW).viewed).toBeUndefined();
  });

  it("shows the layer on screen's overview and viewed count from its tab", () => {
    const current = { ...ROW, current: true, viewed: { source: 'tab' as const } };
    expect(layerOf(current, ON_SCREEN, NOW)).toMatchObject({
      overview: 'stale',
      // GitHub listed only some of the files, so there may be more.
      viewed: { viewed: 1, total: 3, partial: true },
    });
    const listed = { ...ON_SCREEN, count: { viewed: 1, total: 3, partial: false } };
    expect(layerOf(current, listed, NOW).viewed).toEqual({ viewed: 1, total: 3, partial: false });
    expect(layerOf(current, { ...ON_SCREEN, count: undefined }, NOW).viewed).toBeUndefined();
  });

  it("counts another layer's unresolved threads as read with the layers, the one on screen's live", () => {
    const read = { ...ROW, threads: { unresolved: 3, threads: 120, complete: false } };
    // Only the first 100 threads' states were read: "3+".
    expect(layerOf(read, ON_SCREEN, NOW).threads).toEqual({ unresolved: 3, partial: true });
    const all = { ...ROW, threads: { unresolved: 2, threads: 4, complete: true } };
    expect(layerOf(all, ON_SCREEN, NOW).threads).toEqual({ unresolved: 2, partial: false });
    expect(layerOf(ROW, ON_SCREEN, NOW).threads).toBeUndefined();
    // The layer on screen counts every thread it has, once they're read; until then, as read.
    const current = { ...read, current: true };
    expect(layerOf(current, { ...ON_SCREEN, threads: 5 }, NOW).threads).toEqual({ unresolved: 5 });
    expect(layerOf(current, ON_SCREEN, NOW).threads).toEqual({ unresolved: 3, partial: true });
    // Another layer's count never comes from the threads on screen.
    expect(layerOf(read, { ...ON_SCREEN, threads: 5 }, NOW).threads).toEqual({
      unresolved: 3,
      partial: true,
    });
  });

  it('says when a layer merged or closed, with neither count, on screen or not', () => {
    const merged: Row = {
      ...ROW,
      state: 'merged',
      endedAt: NOW - 40 * 60_000,
      review: null,
      checks: null,
      queue: null,
      viewed: { source: 'tab' },
      threads: { unresolved: 3, threads: 5, complete: true },
      current: true,
    };
    expect(layerOf(merged, { ...ON_SCREEN, threads: 5 }, NOW)).toMatchObject({
      state: 'merged',
      when: '40 min ago',
      overview: 'stale',
      viewed: undefined,
      threads: undefined,
    });
    // When isn't known yet, as for one that just left the open pull requests.
    expect(layerOf({ ...merged, endedAt: null }, ON_SCREEN, NOW).when).toBeUndefined();
  });

  it('draws the text of a pull request without what turns its direction around', () => {
    const drawn = layerOf(
      { ...ROW, title: 'Fix ‮gnp.exe‬', author: 'mira⁦-chen', on: 82 },
      ON_SCREEN,
      NOW,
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

const lone = (more: Partial<NonNullable<Extract<StackView, { kind: 'none' }>['lone']>>) =>
  ({
    kind: 'none',
    lone: { root: 'main', start: null, layers: null, row: ROW, notes: [], ...more },
  }) satisfies StackView;

describe('what the left panel shows of a stack', () => {
  const FAILED = { kind: 'mergedFailed', text: 'Couldn’t check merged pull requests' } as const;
  it('holds the place of one GitHub named, and of no other, while it’s read', () => {
    expect(sectionOf({ kind: 'unknown', layers: 3 }, false)).toEqual({
      kind: 'held',
      layers: 3,
      failed: undefined,
    });
    expect(sectionOf({ kind: 'unknown', layers: null }, true)).toBeUndefined();
    expect(sectionOf(undefined, true)).toBeUndefined();
    // Once it couldn't be read, the place says so.
    expect(sectionOf(lone({ layers: 3, row: null, notes: [FAILED] }), false)).toEqual({
      kind: 'held',
      layers: 3,
      failed: FAILED.text,
    });
  });

  it('is nothing of a pull request in no stack, unless its overview names one', () => {
    expect(sectionOf({ kind: 'none', lone: null }, false)).toBeUndefined();
    expect(sectionOf(lone({ notes: [{ kind: 'lost' }] }), false)).toBeUndefined();
    expect(sectionOf(lone({ notes: [{ kind: 'lost' }] }), true)).toEqual({
      kind: 'lone',
      rows: [ROW],
      root: 'main',
      notes: [{ kind: 'lost' }],
    });
    // Its search failed, and GitHub named no stack to hold a place for.
    expect(sectionOf(lone({ notes: [FAILED] }), false)).toBeUndefined();
    expect(sectionOf(lone({ notes: [FAILED] }), true)).toMatchObject({ kind: 'lone' });
  });
});
