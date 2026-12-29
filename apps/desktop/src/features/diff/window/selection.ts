// What's selected in the diff on screen, in the one that comes in its place: a push's has it selected
// too where all its lines are there as they were, so `⌘C` right after takes what was picked. Where
// they aren't, the push waits until nothing's selected (`waits.ts`).

import { type Selected, selectedIn } from '@lo/ui/code';

import { lineNow, nearbyShown } from './carried.ts';
import type { Entry, Loader } from './loader.ts';
import type { Drawn } from './tabs.ts';

/** A view with something selected in it, maybe, and the files it shows. */
export type SelectsIn = Pick<Drawn, 'view' | 'order' | 'shownAs'>;

/**
 * What's selected in `from`, as the files `entries`, in `loader`, have it: `none` with nothing
 * selected, `coming` while some of its files' lines are on their way, and `gone` where not all its
 * lines are there as they were.
 */
export function selectedNext(
  { view, order, shownAs }: SelectsIn,
  entries: readonly Entry[],
  loader: Loader,
): Selected | 'none' | 'coming' | 'gone' {
  const selected = view.selected();
  if (!selected) return 'none';
  if (selected.across.some(({ file }) => loader.awaits(file))) return 'coming';
  const was = { order, file: (id: string) => shownAs?.(id) };
  const now = { order: entries.map(({ id }) => id), file: (id: string) => loader.shown(id) };
  const there = selectedIn(selected, was, now, (file, side, line) => {
    const near = nearbyShown(was.file(file), side, line);
    return near && lineNow(near, now.file(file)?.lines[side] ?? []);
  });
  return there ?? 'gone';
}
