// The comment box written in ahead of the diff, asked for on a thread's row in a list
// (`./fromrow.ts`), until the diff shows where it goes: over the foot of the middle view, whichever
// is on screen, in the frame every comment box has, its head saying where it's going. It has focus
// from the press, so it's read out and typed in at once, but shows only once the wait has, so a
// diff that's there in a moment never shows it. A switch to another view closes it.

import { toastsOver, useSlow } from '@lo/ui';
import { createComposer } from '@lo/ui/code';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
} from 'react';

import { diffOnScreen } from '../../diff/window/shared.ts';
import { useMiddle, useTabState, type PullTab } from '../../tab/window/shared.ts';
import type { DraftPlaceRow } from '../contract.ts';
import { type Ahead, aheadBoxes, aheadEvents, drawnAhead, hintOf, outsideFrame } from './boxes.ts';
import { useNonce } from './page.ts';

/** What a box's editor is called, by what's written in it. */
const LABELS: Readonly<Record<DraftPlaceRow['kind'], string>> = {
  thread: 'Comment',
  reply: 'Reply',
  edit: 'Edit comment',
  conversation: 'Comment',
};

/** What takes focus as it's pressed, in the box, and what holds the box. */
const TAKES_FOCUS = 'button, a, input, [contenteditable], [tabindex], [data-lo-ahead]';

/** A press on the box's own ground leaves focus in it: what focus leaves, closes. */
function keepFocus(event: MouseEvent<HTMLElement>): void {
  const { target, currentTarget } = event;
  if (target instanceof Element && target.closest(TAKES_FOCUS) === currentTarget) {
    event.preventDefault();
  }
}

/** The box tab `tab` is written in ahead of its diff, while one is. */
export function BoxAhead({ tab }: { tab: PullTab }): ReactNode {
  const ahead = useTabState(aheadBoxes, tab.id);
  return ahead ? <Floating key={ahead.box.id} tab={tab} ahead={ahead} /> : null;
}

function Floating({ tab, ahead }: { tab: PullTab; ahead: Ahead }): ReactNode {
  const { box } = ahead;
  const host = useRef<HTMLDivElement>(null);
  const nonce = useNonce();
  const slow = useSlow(true);
  const says = useSyncExternalStore(box.subscribe, () => box.state.ahead);
  useLayoutEffect(() => {
    const parent = host.current;
    if (!parent || nonce === undefined) return undefined;
    const { place, text } = box.state;
    const hint = hintOf(place);
    const made = createComposer(
      parent,
      { draft: text, nonce, label: LABELS[place.kind], ...(hint === undefined ? {} : { hint }) },
      aheadEvents(ahead),
      outsideFrame(box),
    );
    drawnAhead(ahead, made);
    // At once, so no key typed meanwhile is the list's. Its frame hears focus from its next move on.
    made.focus();
    box.set({ focused: true });
    return () => {
      // Unless it closed, or went in the diff, which draws it now.
      if (box.composer !== made) return;
      box.composer = undefined;
      made.dismiss();
      ahead.left();
    };
  }, [ahead, box, nonce]);
  // Once it shows, a toast that would cover its buttons, as in a narrow window, goes over it.
  useLayoutEffect(() => (slow && host.current ? toastsOver(host.current) : undefined), [slow]);
  // The diff comes on screen as the box opens, if it wasn't there: gone again, the reader left it.
  useMiddle(tab.id);
  const there = diffOnScreen(tab.id);
  const came = useRef(false);
  useEffect(() => {
    if (there) came.current = true;
    else if (came.current) ahead.close();
  }, [ahead, there]);
  return (
    <div className="pointer-events-none absolute inset-0 flex items-end justify-center p-16">
      <div
        ref={host}
        role="group"
        aria-label={says}
        onMouseDown={keepFocus}
        className={`max-h-full w-thread-pop-w overflow-y-auto rounded-md shadow-pop ${slow ? 'pointer-events-auto' : 'opacity-0'}`}
        data-lo-ahead=""
      />
    </div>
  );
}
