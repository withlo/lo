// Where the reader is in each view of a pull request's tab, kept by main so a tab comes back there
// after a restart, or as its window loads again. What main kept comes with the tabs, before anything
// is drawn, and state made with `Saved` (`kept.ts`) starts from it in a view the window hasn't shown.
// What changes is handed to main once it has stayed for a moment, and as the window goes.

import { PLACE_LIMIT, viewIds, type PlacePart, type Tab, type ViewPlace } from '../contract.ts';

/** How long a change waits for the next, so a scroll is one write, in milliseconds. */
export const SAVE_AFTER = 300;

/** Hands main part `part` of the place in view `id`, or with nothing, has main forget it. */
type Keep = (id: string, part: PlacePart, place: string | null) => void;

/** The views of the open tabs, by id. */
let open: ReadonlySet<string> = new Set();
/** What main has of each open view's place, as the tabs brought it or as it was handed over since. */
const known = new Map<string, ViewPlace>();
/** What has yet to be handed over: each part of a view's place, made as it goes. */
const waiting = new Map<string, Map<PlacePart, () => unknown>>();
let timer: ReturnType<typeof setTimeout> | undefined;
let keep: Keep | undefined;

/**
 * Takes the tabs main sent, with what it kept of their views' `places`: a view the window has open
 * goes on from what's in the window. A closed one's goes.
 */
export function takePlaces(
  tabs: readonly Tab[],
  places: Readonly<Record<string, ViewPlace>>,
): void {
  const now = new Set(viewIds(tabs));
  for (const id of open) {
    if (now.has(id)) continue;
    known.delete(id);
    waiting.delete(id);
  }
  for (const id of now) {
    const place = places[id];
    if (!open.has(id) && place) known.set(id, place);
  }
  open = now;
}

/** Part `part` of where the reader was in view `id`, as it was kept: nothing where none was. */
export function placeWas(id: string, part: PlacePart): unknown {
  const kept = known.get(id)?.[part];
  if (kept === undefined) return undefined;
  try {
    return JSON.parse(kept);
  } catch {
    return undefined;
  }
}

/**
 * Has main keep what `make` gives, as JSON, as part `part` of where the reader is in view `id`, soon:
 * nothing forgets it. A view that isn't open, as one whose tab just closed, keeps nothing.
 */
export function keepSoon(id: string, part: PlacePart, make: () => unknown): void {
  if (!keep || !open.has(id)) return;
  const parts = waiting.get(id) ?? new Map<PlacePart, () => unknown>();
  waiting.set(id, parts.set(part, make));
  timer ??= setTimeout(savePlaces, SAVE_AFTER);
}

/** Hands main every change that waits, now. */
export function savePlaces(): void {
  clearTimeout(timer);
  timer = undefined;
  const changes = [...waiting];
  waiting.clear();
  for (const [id, parts] of changes) {
    for (const [part, make] of parts) {
      const place = make();
      const text = place === undefined ? undefined : JSON.stringify(place);
      const { [part]: was, ...others }: ViewPlace = known.get(id) ?? {};
      // One too long to keep leaves what was kept, which is where the reader was a moment before.
      if (text === was || (text !== undefined && text.length > PLACE_LIMIT)) continue;
      const now: ViewPlace = others;
      if (text !== undefined) now[part] = text;
      known.set(id, now);
      keep?.(id, part, text ?? null);
    }
  }
}

/** Hands main each view's place through `to` from now on, those that wait as the window goes. */
export function keepPlaces(to: Keep): void {
  keep = to;
  window.addEventListener('pagehide', savePlaces);
}
