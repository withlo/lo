// What's selected in the diff on screen, in the one that comes in its place: a push's has it selected
// too where all its lines are there as they were, so `⌘C` right after takes what was picked. Where
// they aren't, the push waits until nothing's selected (`waits.ts`).

import { type DiffView, type Selected, selectedIn } from '@lo/ui/code';

import { lineNow, nearbyShown } from './carried.ts';
import type { Entry, Shown } from './loader.ts';

/** What a file's lines are known by. */
type Lines = Pick<Shown, 'lines' | 'diff' | 'gaps'>;

/** A view with something selected in it, maybe, and the files it shows. */
export interface SelectsIn {
  readonly view: Pick<DiffView, 'selected'>;
  readonly order: readonly string[];
  shownAs?(id: string): Lines | undefined;
}

/** The files of a diff, as their lines come in. */
interface ComesIn {
  shown(id: string): Lines | undefined;
  awaits(id: string): boolean;
}

/** What's selected, as another diff has it. */
type Next = Selected | 'none' | 'coming' | 'gone';

/** What {@link selectedNext} said last of what's selected in each view, and all that was made of. */
const said = new WeakMap<
  SelectsIn['view'],
  { readonly of: readonly unknown[]; readonly next: Next }
>();

/**
 * What's selected in `from`, as the files `entries`, in `loader`, have it: `none` with nothing
 * selected, `coming` while some of its files' lines are on their way, and `gone` where not all its
 * lines are there as they were. It's asked after each key while the next diff waits, so its lines are
 * looked at again only once they're others, in either diff.
 */
export function selectedNext(
  from: SelectsIn,
  entries: readonly Pick<Entry, 'id'>[],
  loader: ComesIn,
): Next {
  const selected = from.view.selected();
  if (!selected) return 'none';
  const files = [...new Set(selected.across.map(({ file }) => file))];
  const of = [
    selected,
    from.order,
    entries,
    ...files.flatMap((file) => [
      from.shownAs?.(file),
      loader.shown(file) ?? (loader.awaits(file) ? 'coming' : 'gone'),
    ]),
  ];
  const last = said.get(from.view);
  if (last?.of.length === of.length && last.of.every((each, at) => each === of[at]))
    return last.next;
  const next = of.includes('coming') ? 'coming' : thereIn(selected, from, entries, loader);
  said.set(from.view, { of, next });
  return next;
}

/** `selected` in `from`, as `entries` have it, whose lines are all in: `gone` where they don't. */
function thereIn(
  selected: Selected,
  from: SelectsIn,
  entries: readonly Pick<Entry, 'id'>[],
  loader: ComesIn,
): Selected | 'gone' {
  const was = { order: from.order, file: (id: string) => from.shownAs?.(id) };
  const now = { order: entries.map(({ id }) => id), file: (id: string) => loader.shown(id) };
  const there = selectedIn(selected, was, now, (file, side, line) => {
    const near = nearbyShown(was.file(file), side, line);
    return near && lineNow(near, now.file(file)?.lines[side] ?? []);
  });
  return there ?? 'gone';
}
