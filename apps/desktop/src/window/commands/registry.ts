// The window's registry, and the middle view keys come back to, which has focus where it was in it.
// Features' handlers reach both through here, since the registry is built from their commands.

import {
  findScope,
  isKeySource,
  keyLabels,
  noKey,
  noSequence,
  Registry,
  SCOPE_ATTRIBUTE,
  textKind,
  type Command,
  type Entry,
  type System,
} from '@lo/ui/commands';
import { useSyncExternalStore } from 'react';

import { asksField, onlyBroughtBack, refuse } from './notices.tsx';

/** The view in the middle of the window, as keys see it. */
export interface Middle {
  /** Takes focus, as `Esc` gives it back. */
  focus(): void;
  /**
   * Whether focus on `element` is where `focus` puts it, so `Esc` there has nowhere to give it
   * back to.
   */
  holds(element: Element): boolean;
  /** Where the tab is in it, for history: the place a jump leaves. */
  here(): Entry | undefined;
  /**
   * What `Esc` closes first, with focus on `focused`: something of its own it has open, such as a
   * note in the diff while focus is in it, as what closes it. With nothing, `Esc` gives focus back
   * to it. Asking closes nothing, so the palette can ask whether `Esc` would do anything.
   */
  escape?(focused: Element | null): (() => void) | undefined;
  /**
   * The view's own element, for a view one of two on screen side by side, as a pull request's
   * reading view and its code are: of those, the one focus is in, or was in last, is the middle.
   * What had focus in it last has it again as focus comes back to the view ({@link focusAgain}).
   */
  root?(): Element | null;
}

let current: Registry | undefined;
/** The views that are the middle of the window, the newest on top: a cover over a tab's own. */
const middles: Middle[] = [];

/**
 * What focus was last on in a view side by side with another, or that view, clicked on nothing in
 * since, to tell which had it last.
 */
let lastIn: Element | undefined;

/** What focus was last on in each view with an element of its own, by that element. */
const lastOn = new WeakMap<Element, Element>();

/** The element of the view with one that `target` is in, if it's in one on screen. */
function rootAround(target: EventTarget | null): Element | undefined {
  if (!(target instanceof Element)) return undefined;
  for (const view of middles) {
    const root = view.root?.();
    if (root?.contains(target)) return root;
  }
  return undefined;
}

/** Notes where focus goes, while it goes into a view with an element of its own. */
function noteFocus(event: FocusEvent): void {
  const root = rootAround(event.target);
  if (!root || !(event.target instanceof Element)) return;
  lastIn = event.target;
  lastOn.set(root, event.target);
}

/** What the pointer was pressed on last, by its first button. */
let pressed: EventTarget | null = null;

function notePress(event: MouseEvent): void {
  pressed = event.button === 0 ? event.target : null;
}

/**
 * A press on nothing in a view, which took focus from what had it there or in the view beside it,
 * leaves that behind, wherever the pointer lets go: keys pressed next are the view's own, and not
 * typed into a box clicked away from. A press in the box itself, as on its edge or its heading,
 * leaves the keys to it.
 */
function leaveFocus(): void {
  const root = rootAround(pressed);
  if (!root) return;
  // Nothing has it now, or what's around the view, as the window's middle takes it.
  const { activeElement } = document;
  if (activeElement !== null && (activeElement === root || !activeElement.contains(root))) return;
  const { name, element } = findScope(lastOn.get(root));
  const inBox = name === 'box' && pressed instanceof Node && element?.contains(pressed);
  if (!inBox) lastOn.delete(root);
  lastIn = root;
}

/**
 * The middle view now: the newest one still there, or, where it's one of the views side by side
 * at the top, the one of them focus is in, or was in last.
 */
function middle(): Middle | undefined {
  const top = middles.at(-1);
  if (!top?.root) return top;
  const beside: Middle[] = [];
  for (let at = middles.length - 1; at >= 0 && middles[at]!.root; at--) beside.push(middles[at]!);
  const focused = document.activeElement;
  const holding = (element: Element | null | undefined) =>
    element ? beside.find((view) => view.root?.()?.contains(element)) : undefined;
  return holding(focused) ?? holding(lastIn) ?? top;
}

/** Gives `element` focus, through its code view where it's one's text. Says whether it took it. */
function give(element: Element): boolean {
  if (!element.isConnected || element.closest('[inert]')) return false;
  const { source } = findScope(element);
  if (textKind(element) === 'editable' && isKeySource(source) && source.focus) source.focus();
  else if (element instanceof HTMLElement) element.focus({ preventScroll: true });
  else return false;
  // A box takes it in its preview, or on what it sent, while that's what it shows.
  return findScope(document.activeElement).element === findScope(element).element;
}

/**
 * Gives focus to a view as it comes back to it, `root` its element: to what had it there last, a
 * comment being written before anything, or, with that gone, where `focus` puts it.
 */
export function focusAgain(root: Element | null | undefined, focus: () => void): void {
  const last = root ? lastOn.get(root) : undefined;
  if (last === undefined || !root?.contains(last) || !give(last)) focus();
}

/**
 * Gives focus to the middle view drawn in `element`, one of the views side by side: as `\` goes to
 * the other view. Says whether there's one there.
 */
export function focusMiddleIn(element: Element): boolean {
  const view = middles.findLast((each) => {
    const root = each.root?.();
    return root !== null && root !== undefined && element.contains(root);
  });
  if (view) focusAgain(view.root?.(), () => view.focus());
  return view !== undefined;
}

/** Builds the window's registry from every feature's commands. */
export function createRegistry(commands: readonly Command[], system: System): Registry {
  const created: Registry = new Registry({
    system,
    commands,
    here: () => middle()?.here(),
    // A command asked for that can't run says why, whoever asked: a key, a menu or the palette.
    // The reason alone, never under the command's name.
    // A command with no reason to give, as one only a note offers, does nothing, and says nothing.
    onRefused: (reason) => {
      if (reason !== '') refuse(reason);
    },
    onNoSequence: (strokes, scope, within, onThread) =>
      refuse(noSequence(created, strokes, scope, within, onThread)),
    onNoKey: (stroke, scope, within, onThread) => {
      const why = noKey(created, stroke, scope, within, onThread);
      if (why !== undefined) refuse(why);
    },
    onAsked: ({ opensField }) => asksField(opensField !== undefined),
    onBroughtBack: ({ id, opensField }) => {
      if (opensField === undefined) return;
      const again = pressAgain(created, id, opensField === true ? undefined : opensField);
      if (again !== undefined) onlyBroughtBack(again);
    },
  });
  current = created;
  return current;
}

/**
 * What says that command `id`'s key, which only showed what it's on, does the rest at the next press:
 * "Press `c` again to comment", with what that is as `to` has it. Nothing where it has no key.
 */
export function pressAgain(from: Registry, id: string, to?: string): string | undefined {
  const [keys] = from.keysOf(id);
  if (keys === undefined) return undefined;
  const key = keyLabels(keys, from.system).join('');
  return `Press \`${key}\` again${to === undefined ? '' : ` to ${to}`}`;
}

/** The window's registry. */
export function registry(): Registry {
  if (!current) throw new Error('The window’s registry isn’t built yet.');
  return current;
}

let version = 0;

/** Re-renders when the registry's keys change, as the keymap file does. */
export function useKeys(): number {
  return useSyncExternalStore(
    (listener) =>
      registry().subscribe(() => {
        version++;
        listener();
      }),
    () => version,
  );
}

/** Whether the window notes where focus goes, which it does once a view with an element is drawn. */
let listening = false;

/**
 * Makes `view` the middle view. Returns a function that takes it back, for when the view goes: the
 * one it covered, if it's still there, is the middle again.
 */
export function setMiddle(view: Middle): () => void {
  if (view.root && !listening) {
    listening = true;
    document.addEventListener('focusin', noteFocus, true);
    document.addEventListener('mousedown', notePress, true);
    document.addEventListener('mouseup', leaveFocus, true);
  }
  middles.push(view);
  return () => {
    const at = middles.lastIndexOf(view);
    if (at >= 0) middles.splice(at, 1);
  };
}

/** What closes something over the middle view for `Esc` with focus on `focused`, if it's open. */
type CloseOver = (focused: Element | null) => (() => void) | undefined;

const over = new Set<CloseOver>();

/**
 * Has `Esc` in a middle view close what's over it, as the find bar is, once the view has nothing of
 * its own to. `close` closes nothing as it's asked, as {@link Middle.escape} doesn't. Returns a
 * function that stops it.
 */
export function closeOnEscape(close: CloseOver): () => void {
  over.add(close);
  return () => {
    over.delete(close);
  };
}

/** What `Esc` with focus on `focused` closes: something the middle view has open, or over it. */
function closes(focused: Element | null): (() => void) | undefined {
  const own = middle()?.escape?.(focused);
  if (own) return own;
  for (const close of over) {
    const found = close(focused);
    if (found) return found;
  }
  return undefined;
}

/**
 * `Esc`: the middle view closes something of its own it has open, or what's over it, if there is
 * something; otherwise focus goes back to it.
 */
export function escapeToMiddle(): void {
  if (escapeInMiddle()) return;
  const view = middle();
  // From elsewhere, back to where it was in the view; from somewhere in it, to the view itself.
  if (view?.root?.()?.contains(document.activeElement)) view.focus();
  else returnToMiddle();
}

/**
 * `Esc` in the middle view, for a command that does something of its own with `Esc` there once
 * nothing nearer takes it: the middle view closes something of its own it has open, or what's over
 * it, if there is something, and says whether it did.
 */
export function escapeInMiddle(): boolean {
  const close = closes(document.activeElement);
  close?.();
  return close !== undefined;
}

/**
 * Whether `Esc` with focus on `focused` would do anything: close something the middle view has
 * open, or that's over it, or give focus back to it. With focus already where the view puts it, and
 * nothing open, it has nowhere to go.
 */
export function canEscape(focused: Element | null): boolean {
  const view = middle();
  if (!view) return !(focused?.hasAttribute('data-lo-middle') ?? false);
  if (closes(focused) !== undefined) return true;
  return focused === null || !view.holds(focused);
}

/**
 * Whether `element` is the text of a code view whose scope is called `scope`: where the view's
 * `focus` puts focus, and its keys go.
 */
export function inCodeOf(element: Element, scope: string): boolean {
  return findScope(element).name === scope && textKind(element) === 'editable';
}

/** Gives focus to the middle view itself, or to the middle of the window while there's none. */
export function focusMiddle(): void {
  const view = middle();
  if (view) {
    view.focus();
    return;
  }
  const element = document.querySelector('[data-lo-middle]');
  if (element instanceof HTMLElement) element.focus();
}

/**
 * Gives focus back to the middle view, where it was in it, as what had it since closes, such as a
 * panel.
 */
export function returnToMiddle(): void {
  focusAgain(middle()?.root?.(), focusMiddle);
}

/** What `@lo/ui` marks a dialog, a menu or a popover with that takes the keys while it's open. */
const OVER = 'data-lo-over';

/** The dialog, menu or popover that takes the keys now: the last opened, and none on its way out. */
function overNow(): HTMLElement | undefined {
  const open = [...document.querySelectorAll<HTMLElement>(`[${OVER}]`)];
  return open.findLast((each) => each.closest('[inert]') === null);
}

/** Whether a dialog, a menu or a popover that takes the keys is open. */
export function isOver(): boolean {
  return overNow() !== undefined;
}

/**
 * Calls `listener` as {@link isOver} may say otherwise, and as much else changes on the page: for no
 * longer than something waits for it. Returns a function that stops it.
 */
export function onOver(listener: () => void): () => void {
  const changes = new MutationObserver(listener);
  const attributeFilter = ['inert', OVER];
  changes.observe(document.body, { subtree: true, childList: true, attributeFilter });
  return () => changes.disconnect();
}

/**
 * Gives focus back to a dialog, a menu or a popover that's open and lost it, so no key acts on
 * what's under it, and `Esc` closes it. Says whether one is open.
 */
function toPopup(): boolean {
  const top = overNow();
  // Its keys may be those of a list in it.
  const scope = `[${SCOPE_ATTRIBUTE}]`;
  const keys = top?.matches(scope) ? top : top?.querySelector<HTMLElement>(scope);
  (keys ?? top)?.focus({ preventScroll: true });
  return top !== undefined;
}

/**
 * Gives focus to what's in front for a key pressed in no view, on one of the window's own controls
 * or on nothing: a dialog, a menu or a popover that's open, or the middle view, where focus was in
 * it, while that's on screen, or the view itself; or, asked for a `popup` alone, only to one.
 */
export function keysToFront(popup = false): void {
  if (toPopup() || popup) return;
  const view = middle();
  if (!view) return;
  const root = view.root?.();
  const last = root && lastOn.get(root);
  if (last && !shows(root, last)) lastOn.delete(root);
  returnToMiddle();
}

/** Whether any of `element`, in the view drawn in `root`, is on screen: not scrolled out of it. */
function shows(root: Element, element: Element): boolean {
  const pane = root.getBoundingClientRect();
  const { top, bottom } = element.getBoundingClientRect();
  return bottom > pane.top && top < pane.bottom;
}

/** Where the tab is in the middle view, if it has a place. */
export function here(): Entry | undefined {
  return middle()?.here();
}

/** The system the window runs on, from `navigator.platform`. */
export function systemOf(platform: string): System {
  return platform.startsWith('Mac') ? 'mac' : 'linux';
}
