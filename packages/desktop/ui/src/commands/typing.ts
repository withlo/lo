// Words typed with no field to take them, as after a key for a comment box that can't open: letters
// are commands anywhere else, so each would run one.

import { takeKeys } from './listener.ts';
import { isModifier, now } from './press.ts';
import { isEditable } from './scopes.ts';

/** One character, whatever it's made of. */
const CHARACTER = /^.$/u;

/** Whether `event` types a character by itself, or starts one, as a dead key does. */
export function typesText({ key, metaKey, ctrlKey, altKey }: KeyboardEvent): boolean {
  if (metaKey || ctrlKey || altKey) return false;
  return key === 'Dead' || CHARACTER.test(key);
}

/** How {@link takeTyping} tells what's typed, and what it does with it. */
export interface Typing {
  /** How long after one key, or the start, the next still goes on with it, in ms. */
  readonly pause: number;
  /** Which keys are typing: those {@link typesText} says are, without it. */
  readonly typed?: (event: KeyboardEvent) => boolean;
  /** Is handed each key taken, in order. */
  readonly take?: (event: KeyboardEvent) => void;
}

/**
 * Takes the keys the reader types from now on, ahead of the registry, so none runs a command. It ends
 * with the first that comes after a `pause`, that isn't typing, or that has a field to go to, and with
 * a press of the mouse or the function this returns: that key, and those after it, do as always. A
 * key that only changes others, as Shift for a capital, is neither.
 */
export function takeTyping({ pause, typed = typesText, take }: Typing): () => void {
  let last = now();
  const stopKeys = takeKeys((event) => {
    if (isModifier(event.key)) return false;
    const late = event.timeStamp - last > pause;
    if (late || !typed(event) || isEditable(document.activeElement)) {
      stop();
      return false;
    }
    // One pressed while the page was busy may be older than the start.
    last = Math.max(last, event.timeStamp);
    take?.(event);
    return true;
  });
  const stop = (): void => {
    stopKeys();
    window.removeEventListener('mousedown', stop, true);
  };
  window.addEventListener('mousedown', stop, true);
  return stop;
}
