// The terms that didn't join the repo's definitions as their pull request merged, as its overview
// shows them. The definitions are read after the overview is drawn, so these come by themselves: their
// rows, and the line at its top that counts them, would move what's on screen. Once it's seen, they
// wait for the reader's next key, click or scroll.

import { KEY_EVENT } from '@lo/ui/commands';
import { useLayoutEffect, useState } from 'react';
import { flushSync } from 'react-dom';

import type { WaitingTerm } from '../jobs.ts';

/**
 * What the reader does, as it's done: a click, not the press before it, which would leave its click
 * on whatever moved under the pointer.
 */
const INPUT = [KEY_EVENT, 'click', 'wheel', 'touchmove'] as const;

/**
 * `waiting`, the terms that wait for a pull request, `of` a tab, as its overview shows them: at once,
 * but on one that `merged`, where some that weren't shown come while it's seen, as `isSeen` says.
 * Those wait for the reader, and what was shown stays until then.
 */
export function useLate(
  of: string,
  waiting: readonly WaitingTerm[],
  merged: boolean,
  isSeen: () => boolean,
): readonly WaitingTerm[] {
  const [shown, setShown] = useState({ of, waiting });
  const come =
    merged &&
    shown.of === of &&
    waiting.some((each) => !shown.waiting.some(({ key }) => key === each.key));
  const held = come && isSeen();
  if (!held && (shown.of !== of || shown.waiting !== waiting)) setShown({ of, waiting });
  useLayoutEffect(() => {
    if (!held) return undefined;
    // Drawn before what the input does, as a key that goes to one of their rows.
    const show = () => flushSync(() => setShown({ of, waiting }));
    for (const type of INPUT) document.addEventListener(type, show, true);
    return () => {
      for (const type of INPUT) document.removeEventListener(type, show, true);
    };
  }, [held, of, waiting]);
  return held ? shown.waiting : waiting;
}
