// Which control's tooltip shows. The window has one listener for all of them, which works out from
// what the pointer is on, and from where a key moves focus, whose is next: a view can hold thousands
// of controls with a tooltip, so each only says it has one, and nothing is listened to, or drawn, for
// it until its own shows.

import { movedByKey } from './commands/focus.ts';

/** How long the pointer rests on a control before its tooltip comes, in milliseconds. */
export const TOOLTIP_DELAY = 500;

/** How long after a tooltip has gone the next one still comes at once, in milliseconds. */
const TOOLTIP_STILL = 400;

/** The tooltips on screen now, and when the last one went, by the page's clock. */
const showing = { count: 0, wentAt: -Infinity };

/** A tooltip shows, until the function returned is called. */
export function tipShows(): () => void {
  showing.count += 1;
  return () => {
    showing.count -= 1;
    showing.wentAt = performance.now();
  };
}

/**
 * How long the pointer rests on something before its tooltip comes: not at all while another shows or
 * just did, so a row of icon buttons can be read by running the pointer along it.
 */
export function tooltipDelay(): number {
  const since = performance.now() - showing.wentAt;
  return showing.count > 0 || (since >= 0 && since < TOOLTIP_STILL) ? 0 : TOOLTIP_DELAY;
}

/** A control's tooltip, as the pointer and the keys open and close it. */
export interface Tip {
  /** Whether it has anything to say. Without, the control around it shows its own. */
  readonly says: () => boolean;
  /** Shows it, or returns `false` where it has nothing to show just now, as a name that isn't cut. */
  readonly show: () => boolean;
  readonly hide: () => void;
}

const tips = new WeakMap<Element, Tip>();

/** The innermost control `target` is in that has a tooltip with something to say. */
function controlAt(target: EventTarget | null): Element | undefined {
  for (let at = target instanceof Element ? target : null; at; at = at.parentElement) {
    if (tips.get(at)?.says() === true) return at;
  }
  return undefined;
}

/** What a page's pointer and keys do to its tooltips. */
class Pointed {
  /** The control the pointer is on. */
  #over: Element | undefined;
  /** When it will have rested there. */
  #rested: ReturnType<typeof setTimeout> | undefined;
  /** The control whose tooltip shows. */
  #shown: Element | undefined;
  /** One that was pressed, or whose tooltip was sent away: it shows none until the pointer leaves it. */
  #quiet: Element | undefined;

  constructor(page: Document) {
    // As each goes down to its target, so nothing a control does with its own events is in the way.
    const on = <T extends keyof DocumentEventMap>(
      type: T,
      hear: (event: DocumentEventMap[T]) => void,
    ) => page.addEventListener(type, hear, { capture: true });
    on('mouseover', (event) => this.#enter(controlAt(event.target)));
    on('mousemove', (event) => {
      this.#enter(controlAt(event.target));
      this.#move(event);
    });
    on('mouseout', (event) => {
      // Out of the window. Onto something else in it, that says so itself.
      if (event.relatedTarget === null) this.#enter(undefined);
    });
    on('pointerdown', (event) => this.#press(event));
    // A key presses a button with no pointer.
    on('click', (event) => this.#press(event));
    on('focusin', (event) => {
      // Focus Lo puts on a control, as back on what opened a menu that closes, shows nothing.
      const control = movedByKey() ? controlAt(event.target) : undefined;
      if (control) this.#show(control);
    });
    on('focusout', (event) => {
      const { target, relatedTarget: to } = event;
      const control = controlAt(target);
      // Still there: the window lost focus, or it moved within the control.
      const stays = page.activeElement === target || (to instanceof Node && control?.contains(to));
      if (control && control === this.#shown && stays !== true) this.sendAway(control);
    });
  }

  /** The tooltip of `control` is sent away, as `Esc` does, and stays away until the pointer leaves it. */
  sendAway(control: Element): void {
    if (this.#over === control) this.#quiet = control;
    this.#stopWaiting();
    if (this.#shown === control) this.#hide();
  }

  /** The pointer is on `control`, or on nothing with a tooltip. */
  #enter(control: Element | undefined): void {
    const left = this.#over;
    if (control === left) return;
    this.#over = control;
    this.#quiet = undefined;
    this.#stopWaiting();
    const follows = tooltipDelay() === 0;
    if (left !== undefined && left === this.#shown) this.#hide();
    if (control && follows) this.#show(control);
  }

  /** The pointer moved: a control's tooltip comes once it has been still there for a while. */
  #move({ movementX, movementY }: MouseEvent): void {
    const control = this.#over;
    if (!control || control === this.#shown || control === this.#quiet) return;
    // A hand on a mouse is never quite still.
    if (this.#rested !== undefined && movementX ** 2 + movementY ** 2 < 2) return;
    this.#stopWaiting();
    this.#rested = setTimeout(() => {
      this.#rested = undefined;
      this.#show(control);
    }, TOOLTIP_DELAY);
  }

  #press({ target }: Event): void {
    const control = controlAt(target);
    if (this.#over === control) this.#quiet = control;
    this.#stopWaiting();
    this.#hide();
  }

  #show(control: Element): void {
    this.#stopWaiting();
    if (control === this.#shown || !control.isConnected) return;
    if (tips.get(control)?.show() !== true) return;
    this.#hide();
    this.#shown = control;
  }

  #hide(): void {
    if (this.#shown === undefined) return;
    tips.get(this.#shown)?.hide();
    this.#shown = undefined;
  }

  #stopWaiting(): void {
    clearTimeout(this.#rested);
    this.#rested = undefined;
  }
}

let pointed: Pointed | undefined;

/** Has `tip` be `control`'s tooltip, for as long as `control` is around. */
export function setTip(control: Element, tip: Tip): void {
  pointed ??= new Pointed(control.ownerDocument);
  tips.set(control, tip);
}

/** `control`'s tooltip was sent away, as by `Esc`: it stays away until the pointer leaves. */
export function sendTipAway(control: Element): void {
  pointed?.sendAway(control);
}
