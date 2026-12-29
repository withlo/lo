// What the reader has open in the diff on screen, in the one that comes in its place, so a push closes
// nothing they opened and opens nothing they closed: their files, the unchanged lines they opened out
// of what a file's diff collapses, the threads between lines, and a thread's popover they pinned.

import type { Opened } from '@lo/ui/code';

import type { LeftOpen } from './drawing.ts';
import type { Entry, Shown } from './loader.ts';
import { linesNow } from './same.ts';

/** A file of a diff: its older side says whether its unchanged lines are where they were. */
interface HasOld {
  readonly id: string;
  readonly versions: { readonly old: Pick<NonNullable<Entry['versions']['old']>, 'blob'> | null };
}

/** The files' lines, by their ids, for those that are in. */
type LinesOf = (id: string) => Pick<Shown, 'lines'> | undefined;

/** What `from` has open, as the files `entries`, in `loader`, have it. */
export function leftNext(
  from: { left(): LeftOpen; entryOf(id: string): HasOld | undefined; readonly shownAs: LinesOf },
  entries: readonly HasOld[],
  loader: { shown(id: string): ReturnType<LinesOf> },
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

/** `opened` of the lines `was`, in `now`: each run that's still there whole. */
function movedLines(
  { lines, whole }: Opened,
  was: readonly string[] | undefined,
  now: readonly string[] | undefined,
): Opened {
  const moved = lines.flatMap(({ first, last }) => {
    const from = was && now && linesNow(was, now, first, last);
    return from === undefined ? [] : [{ first: from, last: from + last - first }];
  });
  return { lines: moved, whole };
}
