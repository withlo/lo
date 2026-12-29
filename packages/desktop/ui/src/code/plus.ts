// The control a code view brings beside the line of code the pointer is over: it covers the gutter
// from the line's number to the threads' lane, where it draws a `+`, and Comment runs on that line
// for a click anywhere on it. It takes no room and moves nothing. It's over a line's text alone, so
// a header, a thread, a box or a note takes it away, as the pointer leaving the view, a scroll, the
// sides changing width and a key do, but not a modifier alone, as Shift held for a click on it.
// Beside a line whose lane already holds a mark, which takes clicks of its own, it's the number's
// alone, with no `+`. On a line that takes no comment it's dimmed, and its tooltip says why.
//
// What a click on it comments on, its tooltip and a drag from it (`pick.ts`) are the view's.

import { BlockType, type EditorView } from '@codemirror/view';

import { controlOf, KEY_EVENT, type Target } from '../commands/index.ts';
import { laneTaken } from './lanes.ts';
import type { Band } from './pick.ts';

/** The keys that are no keys alone, as Shift held for a click: they take nothing away. */
const MODIFIERS: ReadonlySet<string> = new Set([
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'CapsLock',
  'Fn',
]);

/** What the control asks of the view it's in. */
export interface PlusHost {
  /** The view's element, which it's drawn in, among its lines, and whose pointer it follows. */
  readonly root: HTMLElement;
  /** What a scroll of takes it away: the view itself, or the page around it. */
  readonly scrolls: EventTarget;
  /** The command a click on it runs, by id. */
  readonly command: string;
  /** The editors drawn now, beside whose lines it comes. */
  editors(): readonly EditorView[];
  /** What Comment runs on at document line `line` of `view`, or nothing where it shows none. */
  targetAt(view: EditorView, line: number): Target | undefined;
  /** How far into `view`'s gutter it starts. */
  inset(view: EditorView): number;
  /** Where the view shows its lines now, in the window. */
  band(): Band;
  /** Whether a drag from it holds it where it is, whatever the pointer is over. */
  held(): boolean;
}

/** Where the control is: document line `line` of `view`. */
export interface PlusRow {
  readonly view: EditorView;
  readonly line: number;
}

export class Plus {
  readonly dom = document.createElement('button');
  readonly #sign = document.createElement('span');
  readonly #host: PlusHost;
  #target: Target | undefined;
  #row: PlusRow | undefined;
  /** Where the pointer last moved, until the control is placed for it in the next frame. */
  #over: { target: EventTarget | null; y: number; pressed: boolean } | undefined;
  #frame = 0;
  /** The key the window last heard pressed, and the wait to see whether it was a modifier alone. */
  #lastKey = '';
  #keyWait: ReturnType<typeof setTimeout> | undefined;
  /** Whether the press last made in the view dragged from it: its click is none of the control's. */
  #dragged = false;
  readonly #gone = new AbortController();

  /** Draws it in `host`'s view, hidden; `press` hears a press on it, which may start a drag. */
  constructor(host: PlusHost, press: (event: PointerEvent) => void) {
    this.#host = host;
    const { dom } = this;
    dom.className = 'lo-gutteradd';
    dom.type = 'button';
    dom.tabIndex = -1;
    dom.hidden = true;
    dom.dataset.command = host.command;
    this.#sign.className = 'lo-gutteradd__plus';
    this.#sign.textContent = '+';
    dom.append(this.#sign);
    // A press on it leaves focus, and what's selected, where they are. A drag from it picks lines.
    dom.addEventListener('mousedown', (event) => event.preventDefault());
    dom.addEventListener('pointerdown', press);
    const { root, scrolls } = host;
    const { signal } = this.#gone;
    const quiet = { passive: true, signal } as const;
    // A new press is no drag's, whatever ended the last.
    const unpress = (): void => {
      this.#dragged = false;
    };
    root.addEventListener('pointerdown', unpress, { capture: true, signal });
    root.addEventListener('mousemove', this.#follow, quiet);
    root.addEventListener('mouseleave', this.hide, quiet);
    root.addEventListener('wheel', this.hide, { ...quiet, capture: true });
    scrolls.addEventListener('scroll', this.hide, { ...quiet, capture: true });
    // The key listener tells the view of a key before the view hears the key itself, so it looks
    // after.
    root.addEventListener(KEY_EVENT, this.#keyed, { ...quiet, capture: true });
    const heard = (event: KeyboardEvent): void => {
      this.#lastKey = event.key;
    };
    root.ownerDocument.defaultView?.addEventListener('keydown', heard, { capture: true, signal });
    root.append(dom);
  }

  /** What Comment runs on for a click on it, as it was last placed. */
  get target(): Target | undefined {
    return this.#target;
  }

  /** The line it was last placed beside. */
  get row(): PlusRow | undefined {
    return this.#row;
  }

  /** Whether it's dimmed: its line takes no comment. */
  get dimmed(): boolean {
    return this.dom.getAttribute('aria-disabled') === 'true';
  }

  /**
   * Whether a click on it is its own: not one that ends a drag from it, which commented as it was
   * let go, or was dropped.
   */
  takesClick(): boolean {
    const own = !this.#dragged;
    this.#dragged = false;
    return own;
  }

  /** Takes it away, unless a drag holds it, filled, on its first line, through the scroll it makes. */
  readonly hide = (): void => {
    // Nor does a move of the pointer still waiting for its frame bring it back.
    cancelAnimationFrame(this.#frame);
    this.#over = undefined;
    if (this.#host.held() || this.dom.hidden) return;
    this.dom.hidden = true;
    this.dom.removeAttribute('aria-disabled');
  };

  /** A drag from it starts: it's drawn pressed, and the click the drag ends in is none of its own. */
  drag(): void {
    this.#dragged = true;
    this.dom.classList.add('is-pressed');
  }

  /** Keeps it, through a drag, beside document line `line` of `view`, where the view shows that. */
  hold(view: EditorView, line: number): void {
    const whole = view.lineBlockAt(view.state.doc.line(line).from);
    const text = Array.isArray(whole.type)
      ? (whole.type.find((each) => each.type === BlockType.Text) ?? whole)
      : whole;
    // Out of sight, it's hidden, not taken away: it holds the pointer until the drag ends.
    this.dom.style.visibility = this.#lay(view, text) ? '' : 'hidden';
  }

  /** The drag from it ended, and the view holds it no more: it goes. */
  release(): void {
    this.dom.classList.remove('is-pressed');
    this.dom.style.visibility = '';
    this.hide();
  }

  destroy(): void {
    this.#gone.abort();
    cancelAnimationFrame(this.#frame);
    clearTimeout(this.#keyWait);
    this.dom.remove();
  }

  /** The pointer moved in the view: it's placed once a frame, however often that is. */
  readonly #follow = (event: MouseEvent): void => {
    // Placing it reads the layout.
    const waiting = this.#over !== undefined;
    this.#over = { target: event.target, y: event.clientY, pressed: event.buttons !== 0 };
    if (waiting) return;
    this.#frame = requestAnimationFrame(() => {
      const over = this.#over;
      this.#over = undefined;
      if (over) this.#place(over.target, over.y, over.pressed);
    });
  };

  /** Puts it beside the line of code at `y`, the pointer over `target`, or takes it away. */
  #place(target: EventTarget | null, y: number, pressed: boolean): void {
    // On the control itself, it's placed again: a mark may have come beside the line meanwhile.
    const own = target instanceof Node && this.dom.contains(target);
    if (this.#host.held() || (own && pressed)) return;
    const view =
      target instanceof Element && !pressed
        ? this.#host
            .editors()
            .find((each) => (own ? each === this.#row?.view : each.dom.contains(target)))
        : undefined;
    const height = view ? y - view.documentTop : 0;
    const whole = view?.elementAtHeight(height);
    // A line with a thread or a box under it is several blocks: the `+` is for its text alone.
    const block =
      whole && Array.isArray(whole.type)
        ? whole.type.find((each) => each.top <= height && height < each.bottom)
        : whole;
    if (!view || block?.type !== BlockType.Text) {
      this.hide();
      return;
    }
    const line = view.state.doc.lineAt(block.from).number;
    const at = this.#host.targetAt(view, line);
    const gutters = view.dom.querySelector('.cm-gutters');
    const lane = gutters?.querySelector('.lo-threadlane')?.getBoundingClientRect();
    const edge = gutters?.getBoundingClientRect().left;
    // On this line: one that takes no comment shows the `+` dimmed from the start.
    const shown = at && controlOf(this.#host.command, at);
    if (!shown || !lane || edge === undefined || !this.#lay(view, block)) {
      this.hide();
      return;
    }
    this.#target = at;
    this.#row = { view, line };
    const { dom } = this;
    dom.setAttribute('aria-label', shown.label);
    if (shown.off === undefined) dom.removeAttribute('aria-disabled');
    else dom.setAttribute('aria-disabled', 'true');
    // A mark already in the lane takes clicks of its own: the control stops short of it.
    const taken = laneTaken(view, block.from);
    const left = edge + this.#host.inset(view);
    this.#sign.hidden = taken;
    dom.style.left = `${left - this.#origin().left}px`;
    dom.style.width = `${(taken ? lane.left : lane.right) - left}px`;
    dom.hidden = false;
  }

  /**
   * Lays it down the rows of `text`, a line in `view`, as far as the view shows them, the `+` on the
   * first of those: whether it shows any.
   */
  #lay(view: EditorView, text: { readonly top: number; readonly bottom: number }): boolean {
    const band = this.#host.band();
    const top = Math.max(band.top, view.documentTop + text.top);
    const bottom = Math.min(band.bottom, view.documentTop + text.bottom);
    this.dom.style.top = `${top - this.#origin().top}px`;
    this.dom.style.height = `${Math.max(0, bottom - top)}px`;
    return top < bottom;
  }

  /**
   * Where in the window it's placed from: the corner of what its element holds, which goes with the
   * lines as they scroll.
   */
  #origin(): { left: number; top: number } {
    const { root } = this.#host;
    const { left, top } = root.getBoundingClientRect();
    return {
      left: left + root.clientLeft - root.scrollLeft,
      top: top + root.clientTop - root.scrollTop,
    };
  }

  /** The reader's key: it goes, unless that was a modifier alone, once the window has heard which. */
  readonly #keyed = (): void => {
    clearTimeout(this.#keyWait);
    this.#keyWait = setTimeout(() => {
      // Read once: a key the key listener takes for a command never reaches the window's listener,
      // so the modifier heard before it mustn't stand for it.
      const lone = MODIFIERS.has(this.#lastKey);
      this.#lastKey = '';
      if (!lone) this.hide();
    }, 0);
  };
}
