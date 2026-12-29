// What the reader has open in the diff on screen, in the one that comes in its place, so a push closes
// nothing they opened and opens nothing they closed: their files, the unchanged lines they opened out
// of what a file's diff collapses, the threads between lines, and a thread's popover they pinned.

import type { Opened } from '@lo/ui/code';

import { lineStill, nearby } from './carried.ts';
import type { Drawing, LeftOpen } from './drawing.ts';
import type { Entry, Loader } from './loader.ts';

/** What `from` has open, as the files `entries`, in `loader`, have it. */
export function leftNext(
  from: Pick<Drawing, 'left' | 'entryOf' | 'shownAs'>,
  entries: readonly Entry[],
  loader: Loader,
): LeftOpen {
  const { files, ...left } = from.left();
  const next = entries.flatMap(({ id, versions }) => {
    const was = files.get(id);
    if (!was) return [];
    // Those lines go by the older side, which a push alone leaves as it is.
    const same = from.entryOf(id)?.versions.old?.blob === versions.old?.blob;
    const opened = same
      ? was.opened
      : movedLines(was.opened, from.shownAs(id)?.lines.old, loader.shown(id)?.lines.old);
    return [[id, { ...was, opened }] as const];
  });
  return { ...left, files: new Map(next) };
}

/** `opened` of the lines `was`, in `now`: each run whose first and last lines are still there. */
function movedLines(
  { lines, whole }: Opened,
  was: readonly string[] | undefined,
  now: readonly string[] | undefined,
): Opened {
  const moved = lines.flatMap((run) => {
    const [first, last] = [run.first, run.last].map((line) => {
      const near = nearby(was, line);
      return near && now && lineStill(near, now);
    });
    return first !== undefined && last !== undefined && first <= last ? [{ first, last }] : [];
  });
  return { lines: moved, whole };
}
