// Numbers for what the reader takes in hand in a diff: a selection, a popover pinned, a peek opened.
// Each gets the next, whichever diff it's in, so what's in hand is told from anything before it, the
// very same taken up again included.

let last = 0;

/** The number of what's taken in hand now. */
export function nextInHand(): number {
  last += 1;
  return last;
}
