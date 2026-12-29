// How a press of a key follows the last one. `⌘⏎` sends what's in front, and opens what sends too,
// so a second press of it that comes at once, from a hand that meant one, would send what the first
// brought up, unseen. It counts as the first still held down: it runs no command, and sends nothing.
// Another key that opened it leaves the send key free, so `A ⌘⏎` goes as fast as it's typed.

import type { System } from './notation.ts';

/**
 * How long what a press does has to have been on screen, in milliseconds, for a press or a click
 * that follows the same one to count. A doubled one comes sooner: it would do what the first
 * brought up, unseen. A second one made on purpose, as on a panel that puts its main button under
 * the first click, comes later.
 */
export const SEEN = 350;

/** The keys that only change others, which are no press of their own. */
const MODIFIERS: ReadonlySet<string> = new Set([
  'Alt',
  'AltGraph',
  'CapsLock',
  'Control',
  'Fn',
  'Meta',
  'Shift',
]);

/** Whether `key`, as an event names it, only changes others, and is no press of its own. */
export function isModifier(key: string): boolean {
  return MODIFIERS.has(key);
}

/** The last key pressed, and when. */
let last: { readonly key: string; readonly at: number } | undefined;

/** What {@link sinceSame} said of each event. */
const said = new WeakMap<KeyboardEvent, number>();

/**
 * How long before `event`'s press the same key was last pressed, in milliseconds: `Infinity` once
 * another key was, or a click made ({@link pressedElsewhere}), since. A key held down goes on being
 * pressed. The same for an event however often it's asked of, so whoever hears a key may ask.
 */
export function sinceSame(event: KeyboardEvent): number {
  if (isModifier(event.key)) return Number.POSITIVE_INFINITY;
  const known = said.get(event);
  if (known !== undefined) return known;
  const { metaKey, ctrlKey, altKey, shiftKey, timeStamp: at } = event;
  const key = [event.key, metaKey, ctrlKey, altKey, shiftKey].join(' ');
  const after = last?.key === key ? at - last.at : Number.POSITIVE_INFINITY;
  last = { key, at };
  said.set(event, after);
  return after;
}

/** `copy` is `event`'s press, sent on to another element: no press of its own. */
export function pressedAs(copy: KeyboardEvent, event: KeyboardEvent): void {
  said.set(copy, sinceSame(event));
}

/** The reader pressed or clicked something: the next key is no second press of the last. */
export function pressedElsewhere(): void {
  last = undefined;
}

/** Now, on the clock events are stamped by. */
export function now(): number {
  return new Event('lo-now').timeStamp;
}

/**
 * When the press or click being answered now was made, on the clock events are stamped by, or
 * nothing while none is. React draws what a press changes before its event is over, so what's drawn
 * meanwhile is the reader's own doing, and a key typed after that press is for it, however late it's
 * drawn.
 */
export function answering(): number | undefined {
  const { event } = window;
  return event instanceof KeyboardEvent || event instanceof MouseEvent
    ? event.timeStamp
    : undefined;
}

/**
 * For what came up now by itself: says whether the press being answered, or one now, came before it
 * had been there for {@link SEEN}, and so was for what was there before.
 */
export function cameUp(): () => boolean {
  const came = now();
  return () => (answering() ?? now()) - came < SEEN;
}

/**
 * Whether `event` is the key that sends on `system`, `⌘⏎` on macOS and Ctrl+⏎ on Linux: never while
 * an input method composes, whose text isn't in the field until it's committed.
 */
export function isSendKey(event: KeyboardEvent, system: System): boolean {
  if (event.key !== 'Enter' || event.altKey || event.shiftKey) return false;
  if (event.isComposing || event.keyCode === 229) return false;
  return system === 'mac' ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}
