// Where a pull request's tab's diff starts, once GitHub has it start elsewhere than Lo saved that it
// does, as after its base branch changed. The diff is drawn again for that, so it waits until the
// reader is in the middle of nothing: main goes on from where Lo saved until the window says so.
// Nothing here draws.

import { isEditable } from '@lo/ui/commands';
import { useEffect } from 'react';

import { inputsSoFar } from '../../../window/inputs.ts';
import { typingIn } from '../../comments/window/shared.ts';
import { diffDrawn } from '../../diff/window/shared.ts';
import { main } from './main.ts';

/** How long the reader has done nothing before a diff they may be reading is drawn again. */
export const QUIET = 1_000;

/** What opens over a tab and takes its keys until it's closed: a menu, or a dialog. */
const OVER = '[role="menu"], [role="dialog"], [role="alertdialog"]';

/** Whether `element` is on screen, as far as the page can tell. */
function onScreen(element: Element): boolean {
  return element.checkVisibility?.({ visibilityProperty: true }) ?? true;
}

/**
 * Whether the reader is in the middle of something that view `view`'s diff drawn again would take
 * from them: typing, in a dialog or a menu, selecting, or holding the mouse button.
 */
function busy(view: string): boolean {
  return (
    typingIn(view) ||
    isEditable(document.activeElement) ||
    [...document.querySelectorAll(OVER)].some(onScreen) ||
    document.getSelection()?.isCollapsed === false ||
    document.querySelector(':active') !== null
  );
}

/**
 * While view `view`'s diff has `moved`, starts it where GitHub has it start once the reader isn't in
 * the middle of something: at once before it's drawn, and after, once they've done nothing for
 * {@link QUIET} milliseconds.
 */
export function useTakesStart(view: string, moved: boolean): void {
  useEffect(() => {
    if (!moved) return undefined;
    let before = inputsSoFar();
    const take = () => {
      if (busy(view)) return;
      main()
        .takeStart({ id: view })
        .catch((error: unknown) => console.error("Lo couldn't start the diff anew:", error));
    };
    if (!diffDrawn(view)) take();
    const timer = setInterval(() => {
      const now = inputsSoFar();
      if (now === before) take();
      before = now;
    }, QUIET);
    return () => clearInterval(timer);
  }, [view, moved]);
}
