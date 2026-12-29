// Where toasts go while a comment box is written in. Their corner, at the window's bottom right, is
// where a box and its buttons often are, so there they go over it and the lines it's on, or to its
// left where there's no room over them. They move as little as they can: once over a box, they come
// down only as it goes.

import { useLayoutEffect, useRef, type RefObject } from 'react';

import { SCOPE_ATTRIBUTE } from './commands/scopes.ts';
import { scrollPane } from './reveal.ts';

/** Where something is in the window, in pixels. */
type Box = Pick<DOMRect, 'top' | 'right' | 'bottom' | 'left'>;

/** How far toasts are from their corner, in pixels. */
interface Shift {
  readonly left: number;
  readonly up: number;
}

const IN_CORNER: Shift = { left: 0, up: 0 };

/** The room between toasts and the box they keep clear of, whose popover shows round it, in pixels. */
const CLEAR = 16;

/** The room between one toast and the next, and between them and the window's edge, in pixels. */
const GAP = 8;

/** How much further up toasts go for a box that grew under them, so not with each line typed. */
const LINES = 60;

function apart(a: Box, b: Box): boolean {
  return a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom;
}

/** What `pane` shows of `box`, if it shows any. */
function shownOf(box: Box, pane: Box): Box | undefined {
  const top = Math.max(box.top, pane.top);
  const bottom = Math.min(box.bottom, pane.bottom);
  return top < bottom ? { top, right: box.right, bottom, left: box.left } : undefined;
}

/**
 * Where toasts go that are at `corner` in their corner and are `was` from it now, to cover none of
 * `box`, a comment box in `pane`, what it scrolls in, nor of `lines`, those it's on: where they are,
 * or over both, or to the box's left where that would be over the pane too. With no room there
 * either, they're as far over the box as they can be in the pane, or, for a box as tall as that,
 * over the pane.
 */
export function clearOf(corner: Box, box: Box, pane: Box, was: Shift, lines?: Box): Shift {
  const seen = shownOf(box, pane);
  if (!seen) return was;
  const on = lines && shownOf(lines, pane);
  const covers = ({ left, up }: Shift): boolean => {
    const there = {
      top: corner.top - up,
      right: corner.right - left,
      bottom: corner.bottom - up,
      left: corner.left - left,
    };
    return !apart(there, seen) || (on !== undefined && !apart(there, on));
  };
  if (!covers(was)) return was;
  const inPane = corner.top - Math.max(pane.top, GAP);
  const over = corner.bottom - seen.top + CLEAR;
  const up = on ? Math.max(over, corner.bottom - on.top + CLEAR) : over;
  if (up <= inPane) return { left: 0, up: was.up > 0 ? Math.min(up + LINES, inPane) : up };
  const beside = { left: corner.right - seen.left + CLEAR, up: 0 };
  if (beside.left <= corner.left - GAP && !covers(beside)) return beside;
  return { left: 0, up: over <= inPane ? inPane : Math.min(over, corner.top - GAP) };
}

/** What the view a new comment's box is in draws in, for each open. */
const views = new WeakMap<Element, Element>();

/** Has toasts keep clear of the lines that `box`, a new comment's, is on too: those `view` picks. */
export function keepClearOfLines(box: Element, view: Element): void {
  views.set(box, view);
}

/** Where the lines `box` is on are, as far as they're drawn, for one that's a new comment's. */
function linesOf(box: Element): Box | undefined {
  const lines = [...(views.get(box)?.querySelectorAll('.lo-picked') ?? [])];
  if (lines.length === 0) return undefined;
  const drawn = lines.map((line) => line.getBoundingClientRect());
  return {
    top: Math.min(...drawn.map(({ top }) => top)),
    right: Math.max(...drawn.map(({ right }) => right)),
    bottom: Math.max(...drawn.map(({ bottom }) => bottom)),
    left: Math.min(...drawn.map(({ left }) => left)),
  };
}

/** The comment box focus is in. */
function boxWithFocus(): HTMLElement | undefined {
  return document.activeElement?.closest<HTMLElement>(`[${SCOPE_ATTRIBUTE}="box"]`) ?? undefined;
}

/** Whether `box` is seen: one can have focus before it shows. */
function isSeen(box: HTMLElement): boolean {
  return box.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true;
}

/** The window's toasts, each stack of them kept clear of the comment box that's written in. */
const stacks = new Set<Clear>();

/**
 * Has toasts look where they go again, as a comment box shows that had focus before it did: in the
 * frame it starts to fade in too.
 */
export function keepToastsClear(): void {
  for (const stack of stacks) stack.look(boxWithFocus());
}

/** Keeps `region`, a stack of toasts, clear of the comment box being written in: {@link clearOf}. */
class Clear {
  readonly #region: HTMLElement;
  #shift = IN_CORNER;
  /** The box they keep clear of, until it goes or they do, and what stops watching it. */
  #box: HTMLElement | undefined;
  #unwatch: (() => void) | undefined;

  constructor(region: HTMLElement) {
    this.#region = region;
    stacks.add(this);
    window.addEventListener('focusin', this.#again);
  }

  readonly #again = (): void => this.look();

  /**
   * Looks where they go now, clear of the box with focus once it's seen, or of `showing`, one that's
   * about to be. None moves while the pointer is on it or focus is in it.
   */
  look(showing?: HTMLElement): void {
    const region = this.#region;
    const toasts = [...region.querySelectorAll<HTMLElement>('[data-lo-toast]')];
    if (
      toasts.length > 0 &&
      (region.matches(':hover') || region.contains(document.activeElement))
    ) {
      return;
    }
    const { left: aside, up: over } = this.#shift;
    const gone = this.#box?.getClientRects().length === 0;
    if (gone || toasts.length === 0) this.#shift = IN_CORNER;
    const focused = boxWithFocus();
    const seen = showing ?? (focused && isSeen(focused) ? focused : undefined);
    const box = toasts.length > 0 ? (seen ?? (gone ? undefined : this.#box)) : undefined;
    if (box !== this.#box) this.#watch(box);
    if (box) {
      // As tall as they'll be once each has come, with the room between them.
      const tall = toasts.reduce((sum, toast) => sum + toast.offsetHeight + GAP, -GAP);
      const { left, right, bottom } = region.getBoundingClientRect();
      const corner = {
        top: bottom + over - tall,
        right: right + aside,
        bottom: bottom + over,
        left: left + aside,
      };
      const pane = scrollPane(box) ?? box.offsetParent ?? document.documentElement;
      this.#shift = clearOf(
        corner,
        box.getBoundingClientRect(),
        pane.getBoundingClientRect(),
        this.#shift,
        linesOf(box),
      );
    }
    const { left, up } = this.#shift;
    region.style.marginRight = left > 0 ? `${left}px` : '';
    region.style.marginBottom = up > 0 ? `${up}px` : '';
  }

  /** Looks again as `box`, or any of what it's in, moves or changes size. */
  #watch(box: HTMLElement | undefined): void {
    this.#unwatch?.();
    this.#box = box;
    if (!box) return;
    let frame = 0;
    const moved = () => {
      this.look();
      // And in the next frame, once what else heard of it has moved the box.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(this.#again);
    };
    const sizes = new ResizeObserver(moved);
    for (const each of [box, box.offsetParent, this.#region]) if (each) sizes.observe(each);
    window.addEventListener('resize', moved);
    document.addEventListener('scroll', moved, { capture: true, passive: true });
    this.#unwatch = () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      window.removeEventListener('resize', moved);
      document.removeEventListener('scroll', moved, { capture: true });
      this.#unwatch = undefined;
    };
  }

  stop(): void {
    this.#watch(undefined);
    window.removeEventListener('focusin', this.#again);
    stacks.delete(this);
  }
}

/**
 * Keeps `region`, a stack of toasts, clear of the comment box being written in. Returns what looks
 * where they go again, for as the pointer or focus leaves them.
 */
export function useClearOfBox(region: RefObject<HTMLElement | null>): () => void {
  const clear = useRef<Clear>(undefined);
  useLayoutEffect(() => {
    if (!region.current) return undefined;
    const made = new Clear(region.current);
    clear.current = made;
    return () => made.stop();
  }, [region]);
  // Before it's painted, so a toast is clear of the box from the first frame it's in.
  useLayoutEffect(() => clear.current?.look());
  return () => clear.current?.look();
}
