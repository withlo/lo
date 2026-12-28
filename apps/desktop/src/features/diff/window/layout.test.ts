// How `gi` and the menu lay out the diff on screen, by the room it has for two sides: with enough,
// it's the setting, every tab's; where they're tight, it's kept beside the setting, which stays. The
// setting changed to inline forgets what was kept.

import type { DiffView } from '@lo/ui/code';
import { beforeEach, expect, it, vi } from 'vitest';

import { followLayout, setLayout } from './layout.ts';

type Layout = 'split' | 'inline';

/** The setting, and the layout kept for a diff where two sides are tight. */
const kept = vi.hoisted((): { setting: 'split' | 'inline'; tight: 'split' | 'inline' } => ({
  setting: 'split',
  tight: 'inline',
}));

/** What hears the setting's value as it's known, and as it changes. */
const heard = vi.hoisted((): { by: ((next: 'split' | 'inline') => void) | undefined } => ({
  by: undefined,
}));

vi.mock('../../settings/window/shared.ts', () => ({
  shownAtOnce: () => ({
    shownNow: () => kept.setting,
    change: (next: Layout) => {
      kept.setting = next;
      return Promise.resolve();
    },
  }),
  watchSetting: (_: unknown, listener: (next: Layout) => void) => {
    heard.by = listener;
  },
}));
vi.mock('../../tab/window/shared.ts', () => ({
  tightNow: () => kept.tight,
  keepTight: (next: Layout) => {
    kept.tight = next;
  },
}));

beforeEach(() => {
  kept.setting = 'split';
  kept.tight = 'inline';
});

/** A diff's view with `room` for two sides, and each layout it was given. */
function viewIn(room: DiffView['room']) {
  const given: (readonly [Layout, Layout | undefined])[] = [];
  return {
    room,
    given,
    setLayout: (layout: Layout, options?: { readonly tight?: Layout | undefined }): void => {
      given.push([layout, options?.tight]);
    },
  };
}

it('asked for where two sides are tight, changes what’s kept for there, and leaves the setting', async () => {
  const view = viewIn('tight');
  await setLayout(view, 'split');
  expect(kept).toEqual({ setting: 'split', tight: 'split' });
  await setLayout(view, 'inline');
  expect(kept).toEqual({ setting: 'split', tight: 'inline' });
  expect(view.given).toEqual([
    ['split', 'split'],
    ['split', 'inline'],
  ]);
});

it('asked for with room for two sides, changes the setting alone', async () => {
  const view = viewIn('full');
  await setLayout(view, 'inline');
  expect(kept).toEqual({ setting: 'inline', tight: 'inline' });
  expect(view.given).toEqual([['inline', 'inline']]);
});

it('forgets the layout kept for where two sides are tight as the setting changes to inline', () => {
  followLayout();
  kept.tight = 'split';
  // The file's own value, as Lo starts.
  heard.by?.('inline');
  expect(kept.tight).toBe('split');
  heard.by?.('split');
  expect(kept.tight).toBe('split');
  heard.by?.('inline');
  expect(kept.tight).toBe('inline');
});
