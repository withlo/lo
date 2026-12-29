// How much the reader has done, to tell whether they've moved on from something that takes a while:
// what comes by itself, or late, acts where they were only while they've done nothing since.

import { KEY_EVENT } from '@lo/ui/commands';

/**
 * What the reader does: a key, a click, the wheel, a command chosen in the app menu. The key
 * listener tells the focused element of a key once it's the reader's input (`KEY_EVENT`), a
 * sequence's only as it ends, and those Lo's commands take go no further; a click in the app menu
 * makes no event in the page, and the command it chose is told of the same way. Each comes before
 * the command it runs, so a command that counts from its start doesn't count its own key.
 */
const INPUT = [KEY_EVENT, 'pointerdown', 'wheel'] as const;

/** What's open over the views, whose inputs are about what it asks: a dialog, a menu or a popover. */
const OVER = '[data-lo-over]';

let inputs = 0;
/** Those of them made in the views, under anything open over them. */
let inViews = 0;
let counting = false;

function countOn(): void {
  if (counting) return;
  counting = true;
  const count = ({ target }: Event) => {
    inputs += 1;
    if (!(target instanceof Element && target.closest(OVER))) inViews += 1;
  };
  for (const type of INPUT) window.addEventListener(type, count, true);
}

/**
 * How many keys, clicks, wheel turns and app menu commands the reader has made, since Lo first
 * needed to know.
 */
export function inputsSoFar(): number {
  countOn();
  return inputs;
}

/**
 * How many of them the reader has made in the views, and not in a dialog, a menu or a popover open
 * over them: what they've asked of a view there goes on while they go on in that.
 */
export function inputsInViews(): number {
  countOn();
  return inViews;
}
