// What's made from a view's threads and asked for again and again, as what the threads panel lists by
// each command that says whether it can run: made once, and the same one until something it's made
// from changes.

import { tabState } from '../../tab/window/shared.ts';

/** Gives what `make` makes from `from` for view `view`: what it last made there while that's the same. */
type Last<Made> = (view: string, from: readonly unknown[], make: () => Made) => Made;

/** Keeps the last one made for each view, until its tab closes. */
export function lastMade<Made>(): Last<Made> {
  const kept = tabState<{ from: readonly unknown[]; made: Made } | undefined>(() => undefined);
  return (view, from, make) => {
    const last = kept.get(view);
    if (last && from.every((each, at) => each === last.from[at])) return last.made;
    const made = make();
    kept.set(view, { from, made });
    return made;
  };
}
