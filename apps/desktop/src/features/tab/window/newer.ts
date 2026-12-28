// The newer push than the revision on screen: which of them each tab's reader put away, and whether
// what's said of one waits for its name. GitHub says there's a push before Lo has read who made it,
// so a banner that came at once would say one thing and then another.

import { useEffect, useRef } from 'react';

import { type Pushed, pushedIn } from './banners.ts';
import { tabState, useTabState } from './shared.ts';

/** What each tab's reader dismissed, of `newestOf`, so its banner stays away until another. */
export const dismissedNewer = tabState<string | null>(() => null);

/**
 * How long a newer push waits to be named, by its number and who pushed it, before the tab says
 * there's one all the same, in milliseconds.
 */
export const NAME_WAIT = 3_000;

/** The newer push each tab has waited for the name of, as long as it does. */
const unnamed = tabState<string | null>(() => null);

/**
 * Whether tab `tab` says there's something newer, `newer`, yet: once `revisions` name it and who
 * pushed it, or once it has waited {@link NAME_WAIT} for that; at once when nothing it waits for is
 * `coming`, or after another it already said, so what's said changes in place.
 */
export function useSaysNewer(
  tab: string,
  newer: string | null,
  revisions: readonly Pushed[] | undefined,
  coming: boolean,
): boolean {
  const waited = useTabState(unnamed, tab);
  const pushed = newer === null ? undefined : pushedIn(newer, revisions);
  const named = pushed !== undefined && pushed.number !== null && pushed.pusher !== null;
  const says = useRef(false);
  const waits = newer !== null && coming && !named && waited !== newer && !says.current;
  says.current = newer !== null && !waits;
  useEffect(() => {
    if (!waits) return undefined;
    const timer = setTimeout(() => unnamed.set(tab, newer), NAME_WAIT);
    return () => clearTimeout(timer);
  }, [waits, tab, newer]);
  return says.current;
}
