// `e` in the diff: marks the file the diff shows viewed, or clears its mark, through the revisions
// feature. Marking closes the file and goes on to the next one that isn't viewed, in the order the
// diff shows them, round the end; clearing opens it again. With a count, `3e` marks three files
// and clears none. With none left, the cursor stays on the last one marked, and one press too many of
// a run of them does nothing, so they never take the last mark back; a click on its viewed ball does.
// A failed write takes back the mark alone, never where the cursor went or what's on screen, and its
// file's header says what failed. Where `e` can't mark a file, its viewed control is dimmed, and says
// why. `]e` goes where `e` would and marks nothing, and `[e` the other way.

import type { HeaderTarget, LineTarget } from '@lo/ui/code';

import type { FileVersions } from '../contract.ts';
import {
  markedByKey,
  oneTooMany,
  passedOver,
  toggleViewed,
  viewedMarkOf,
  viewedMarksOf,
  viewedRefusal,
} from '../../revisions/window/shared.ts';
import type { Drawn } from './tabs.ts';

/**
 * The file after `id` in `order` that `done` doesn't pass over, going round to the start: where
 * `e` goes after marking `id`, past files that are viewed, or that it can't mark. Nothing when
 * every other file is one of those.
 */
export function nextUnviewed(
  order: readonly string[],
  id: string,
  done: (id: string) => boolean,
): string | undefined {
  const from = order.indexOf(id);
  if (from < 0) return undefined;
  for (let step = 1; step < order.length; step++) {
    const next = order[(from + step) % order.length];
    if (next !== undefined && !done(next)) return next;
  }
  return undefined;
}

/** The file `target` is in, by id. */
function fileOf(target: LineTarget | HeaderTarget): string {
  return target.kind === 'header' ? target.file : target.at.file;
}

/**
 * Whether `e` can mark or clear the file at `target` in the diff drawn as `drawn`, or why not: the
 * reason its dimmed viewed control, and its menu row, say.
 */
export function viewedEnabled(drawn: Drawn, target: LineTarget | HeaderTarget): true | string {
  const id = fileOf(target);
  const entry = drawn.loader.snapshot().ready?.entries.find((each) => each.id === id);
  if (!entry) return 'Reading changed files…';
  const { path, previous } = entry.versions;
  return viewedRefusal(drawn.tab, { path, previous }) ?? true;
}

/**
 * The next file that isn't viewed after the one at `target` in the diff drawn as `drawn`, or the one
 * before it with `back`, round the end, past those `e` can't mark: none where every other is viewed.
 */
function unviewedFrom(
  drawn: Drawn,
  target: LineTarget | HeaderTarget,
  back: boolean,
): string | undefined {
  const entries = new Map(
    (drawn.loader.snapshot().ready?.entries ?? []).map((entry) => [entry.id, entry.versions]),
  );
  const marks = viewedMarksOf(drawn.tab);
  return nextUnviewed(back ? drawn.order.toReversed() : drawn.order, fileOf(target), (other) => {
    const versions = entries.get(other);
    return versions === undefined || passedOver(marks, versions.path, versions.previous);
  });
}

/** Whether `]e`, or `[e` with `back`, has a file to go to from `target`, or why not. */
export function unviewedLeft(
  drawn: Drawn,
  target: LineTarget | HeaderTarget,
  back: boolean,
): true | string {
  if (!drawn.loader.snapshot().ready) return 'Reading changed files…';
  return unviewedFrom(drawn, target, back) !== undefined || 'No other unviewed files';
}

/** `]e`, or `[e` with `back`: the header of the file it goes to at the top of the screen. */
export function goToUnviewed(drawn: Drawn, target: LineTarget | HeaderTarget, back: boolean): void {
  const next = unviewedFrom(drawn, target, back);
  if (next === undefined) return;
  drawn.toTop(next);
  drawn.view.focus();
}

/** Whether the file at `target` in the diff drawn as `drawn` shows as viewed, so `e` unmarks it. */
export function viewedAt(drawn: Drawn, target: LineTarget | HeaderTarget): boolean {
  const id = fileOf(target);
  const entry = drawn.loader.snapshot().ready?.entries.find((each) => each.id === id);
  if (!entry) return false;
  const { path, previous } = entry.versions;
  return viewedMarkOf(viewedMarksOf(drawn.tab), path, previous) === 'viewed';
}

/**
 * `e` on `target` in the diff drawn as `drawn`, or a click on its file's viewed ball, not `asKey`:
 * marks the file viewed or clears its mark; or with a count, `3e` or `1e`, only marks.
 */
export function markViewed(
  drawn: Drawn,
  target: LineTarget | HeaderTarget,
  count?: number,
  asKey = false,
): void {
  const id = fileOf(target);
  const entries = new Map(
    (drawn.loader.snapshot().ready?.entries ?? []).map((entry) => [entry.id, entry]),
  );
  const entry = entries.get(id);
  // Its control is dimmed meanwhile (`viewedEnabled`).
  if (!entry) return;
  if (count !== undefined) {
    markMany(drawn, entries, id, count);
    return;
  }
  const { path, previous } = entry.versions;
  if (asKey && oneTooMany(drawn.tab, { path, previous })) return;
  const toggled = toggleViewed(drawn.tab, { path, previous });
  switch (toggled.kind) {
    case 'refused':
      return;
    case 'clearing':
      drawn.viewedHere(id, false, undefined);
      return;
    case 'marking': {
      // Read after the toggle, so the file just marked counts as viewed.
      const marks = viewedMarksOf(drawn.tab);
      const next = nextUnviewed(drawn.order, id, (other) => {
        const versions = entries.get(other)?.versions;
        return versions === undefined || passedOver(marks, versions.path, versions.previous);
      });
      if (asKey) markedByKey(drawn.tab, path, next === undefined);
      drawn.viewedHere(id, true, next);
      return;
    }
    default:
      toggled satisfies never;
      throw new Error(`A toggle Lo doesn’t know: ${JSON.stringify(toggled)}.`);
  }
}

/**
 * What `3e` on `id` marks: `count` files, `id` first unless `done` passes over it, then the next it
 * doesn't, in `order`, round the end; and the one after them, where it goes.
 */
export function marksFrom(
  order: readonly string[],
  id: string,
  count: number,
  done: (id: string) => boolean,
): { marks: string[]; next: string | undefined } {
  const marks: string[] = [];
  const passed = (other: string): boolean => done(other) || marks.includes(other);
  let at = passed(id) ? nextUnviewed(order, id, passed) : id;
  while (at !== undefined && marks.length < count) {
    marks.push(at);
    at = nextUnviewed(order, at, passed);
  }
  return { marks, next: at };
}

/** `3e`: marks the files {@link marksFrom} says, and goes on past them. It clears no mark. */
function markMany(
  drawn: Drawn,
  entries: ReadonlyMap<string, { readonly versions: FileVersions }>,
  id: string,
  count: number,
): void {
  const marks = viewedMarksOf(drawn.tab);
  const { marks: marking, next } = marksFrom(drawn.order, id, count, (other) => {
    const versions = entries.get(other)?.versions;
    return versions === undefined || passedOver(marks, versions.path, versions.previous);
  });
  for (const [index, each] of marking.entries()) {
    const versions = entries.get(each)?.versions;
    if (!versions) return;
    const toggled = toggleViewed(drawn.tab, { path: versions.path, previous: versions.previous });
    if (toggled.kind !== 'marking') return;
    drawn.viewedHere(each, true, marking[index + 1] ?? next);
  }
}
