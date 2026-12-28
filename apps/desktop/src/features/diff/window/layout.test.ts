// How `gi` and the menu lay out the diff on screen, by the room it has for two sides: with enough,
// it's the setting, every tab's; where they're tight, it's kept beside the setting, which stays.

import type { DiffView } from '@lo/ui/code';
import { beforeEach, expect, it, vi } from 'vitest';

import { layoutIn, setLayout } from './layout.ts';

type Layout = 'split' | 'inline';

/** The setting, and the layout kept for a diff where two sides are tight. */
const kept = vi.hoisted((): { setting: 'split' | 'inline'; tight: 'split' | 'inline' } => ({
  setting: 'split',
  tight: 'inline',
}));

vi.mock('../../settings/window/shared.ts', () => ({
  shownAtOnce: () => ({
    shownNow: () => kept.setting,
    change: (next: Layout) => {
      kept.setting = next;
      return Promise.resolve();
    },
  }),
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

it('is the setting with room for two sides, inline where they’re tight, and always with room for none', () => {
  expect([layoutIn('full'), layoutIn('tight'), layoutIn('none')]).toEqual([
    'split',
    'inline',
    'inline',
  ]);
  kept.tight = 'split';
  expect([layoutIn('tight'), layoutIn('none')]).toEqual(['split', 'inline']);
});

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
