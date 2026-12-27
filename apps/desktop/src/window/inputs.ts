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

let inputs = 0;
let counting = false;

/**
 * How many keys, clicks, wheel turns and app menu commands the reader has made, since Lo first
 * needed to know.
 */
export function inputsSoFar(): number {
  if (!counting) {
    counting = true;
    const count = () => {
      inputs += 1;
    };
    for (const type of INPUT) window.addEventListener(type, count, true);
  }
  return inputs;
}
