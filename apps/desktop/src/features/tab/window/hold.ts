// A switch of a pull request's tab's middle view, from one view to another: what's drawn stays
// until what replaces it is ready and laid out. The view the switch leaves stays on screen, taking
// no input, and the one it shows is drawn unseen over it, taking focus and keys as it draws, so a
// key typed mid-switch lands in it. Once that one has laid out, it takes the other's place in one
// frame: no frame shows the middle empty, nor two views' text over each other.
//
// A view has laid out once it shows no `Loading`, a frame after it's drawn. One that hasn't by the
// time a wait shows its loading state (`LOADING_DELAY_MS`) is shown then, with its own wait or its
// error: a switch never holds longer. A view that only comes, as the code beside a view does, or
// only goes, does so at once, and so does a switch from views that only wait, drawing the tab's
// placeholder: there's nothing drawn to keep, and the view coming takes their wait over, as the
// timeline does when a tab that waited on its overview finds there's none.

import { LOADING_DELAY_MS, loadingIn } from '@lo/ui';
import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

/** How a middle view is drawn. */
export type Drawn =
  /** On screen. */
  | 'seen'
  /** Wanted on screen, drawn unseen over what it replaces while it lays out. */
  | 'coming'
  /** Left by a switch, on screen under what replaces it until that has laid out, taking no input. */
  | 'under'
  /** Drawn and hidden, as a view shown before stays. */
  | 'hidden';

export interface HoldOptions {
  /** Whether a switch holds: not while the views aren't drawn, as when the pull request can't be shown. */
  readonly holds: boolean;
  /** Where view `id` is drawn, to see whether it has laid out. */
  readonly element: (id: string) => Element | null;
  /** Whether view `id` draws only the tab's placeholder, a wait the view coming takes over. */
  readonly waiting: (id: string) => boolean;
}

function same(one: readonly string[], other: readonly string[]): boolean {
  return one.length === other.length && one.every((id, at) => other[at] === id);
}

/**
 * How each of a tab's middle views is drawn, with `want` the views to show, left to right, as the
 * tab has them: a switch from one to another holds the one it leaves on screen until the other has
 * laid out, which then takes its place.
 */
export function useHold(want: readonly string[], options: HoldOptions): (id: string) => Drawn {
  /** The views on screen, as the reader sees them, left to right. */
  const [seen, setSeen] = useState(want);
  const coming = want.filter((id) => !seen.includes(id));
  const leaving = seen.filter((id) => !want.includes(id));
  const switching =
    options.holds &&
    coming.length > 0 &&
    leaving.length > 0 &&
    !leaving.every((id) => options.waiting(id));
  // A view that only comes or goes, or a switch from views that only wait.
  if (!switching && !same(seen, want)) setSeen(want);

  const latest = useRef({ want, coming, options });
  latest.current = { want, coming, options };
  /** When the switch under way began, holding since. */
  const since = useRef<number | undefined>(undefined);

  const comingKey = switching ? coming.join('\n') : '';
  useLayoutEffect(() => {
    if (!switching) {
      since.current = undefined;
      return undefined;
    }
    since.current ??= Date.now();
    const until = since.current + LOADING_DELAY_MS;
    const reveal = () => flushSync(() => setSeen(latest.current.want));
    const laidOut = () =>
      latest.current.coming.every((id) => {
        const element = latest.current.options.element(id);
        return element !== null && !loadingIn(element);
      });
    // Looked at each frame, before it's drawn: a view drawn since has been laid out by then.
    let frame = requestAnimationFrame(function look() {
      if (laidOut() || Date.now() >= until) reveal();
      else frame = requestAnimationFrame(look);
    });
    // A window that's hidden draws no frames, and the switch doesn't wait for one.
    const bound = setTimeout(reveal, Math.max(0, until - Date.now()));
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(bound);
    };
  }, [switching, comingKey]);

  return (id) => {
    if (want.includes(id)) return switching && !seen.includes(id) ? 'coming' : 'seen';
    return switching && leaving.includes(id) ? 'under' : 'hidden';
  };
}
