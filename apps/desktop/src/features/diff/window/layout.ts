// The diff's layout as the window shows it: `gi` and the menu change it at once in the view on
// screen, then for every tab. Where a diff has room for two sides it's the setting; where they're
// tight, it's inline whatever that says, until the reader asks for side by side there, which the
// window's layout keeps.

import { shownAtOnce } from '../../settings/window/shared.ts';
import { keepTight, tightNow } from '../../tab/window/shared.ts';
import { layout } from '../settings.ts';
import type { Drawn } from './tabs.ts';

/**
 * The layout every tab's diff is drawn in: the one asked for here while it's saving, then the
 * setting's, so two quick `gi`s never come back as two more changes.
 */
export const shownLayout = shownAtOnce(layout);

/** What a layout is worked out from, and set on: a diff's view. */
type View = Pick<Drawn['view'], 'room' | 'setLayout'>;

/** How a diff is laid out in the `room` it has for two sides: inline with none. */
export function layoutIn(room: View['room']): 'split' | 'inline' {
  if (room === 'none') return 'inline';
  return room === 'tight' ? tightNow() : shownLayout.shownNow();
}

/** Lays out the diff `view` draws as `next` in the room it has, at once, then every tab's in such. */
export async function setLayout(view: View, next: 'split' | 'inline'): Promise<void> {
  if (view.room === 'tight') {
    view.setLayout(shownLayout.shownNow(), { tight: next });
    keepTight(next);
    return;
  }
  view.setLayout(next, { tight: tightNow() });
  await shownLayout.change(next);
}
