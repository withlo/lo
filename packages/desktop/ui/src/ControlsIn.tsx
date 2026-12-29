import { type ReactNode, useLayoutEffect, useRef } from 'react';

import { askControls, InView } from './useControl.ts';

/**
 * The commands' controls in a view that stays drawn while another is over it: hidden, they ask
 * nothing, so they're neither drawn again nor dimmed for the view on screen as this one goes; and as
 * it's `shown` again, they ask whether their commands can run, before it's painted.
 */
export function ControlsIn({ shown, children }: { shown: boolean; children: ReactNode }) {
  const inView = useRef(shown);
  // After the view's own layout effects, which say it's the one the keys act on.
  useLayoutEffect(() => {
    inView.current = shown;
    if (shown) askControls();
  }, [shown]);
  return <InView value={inView}>{children}</InView>;
}
