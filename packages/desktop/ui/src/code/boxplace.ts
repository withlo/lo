// Where a box that scrolls code has it on the page, to put it back as the box itself moves or changes
// size, as when a banner over it comes or goes: what the reader is at never moves for that.

import type { EditorView } from '@codemirror/view';

/** What's asked of the box. */
interface Box extends Pick<Element, 'scrollTop' | 'scrollHeight' | 'clientHeight'> {
  getBoundingClientRect(): { readonly top: number };
}

export class BoxPlace {
  readonly #box: Box;
  /** Where the content's top was on the page when the reader last put it there. */
  #placed = 0;
  /** The scroll `#placed` counts, to take only what the scroll moved since. */
  #scrolled = 0;
  /** The box's height when its place was last kept, to tell a box that grew. */
  #height = 0;

  constructor(box: Box) {
    this.#box = box;
    this.take();
  }

  /** Where the content is now is its place. */
  take(): void {
    this.#placed = this.#top();
    this.#scrolled = this.#box.scrollTop;
    this.#height = this.#box.clientHeight;
  }

  /** Where the content's top is on the page now. */
  #top(): number {
    return this.#box.getBoundingClientRect().top - this.#box.scrollTop;
  }

  /**
   * The scroll moved, by the reader or the view: the content is meant to be as far from where it
   * was. Only the scroll counts, not where the box is: a box that moved in the same frame, before
   * it could be made up for, would otherwise be taken as where the content belongs.
   */
  readonly scrolled = (): void => {
    const now = this.#box.scrollTop;
    const end = this.#box.scrollHeight - this.#box.clientHeight;
    // Pulled back to the end as the box grew and left less to scroll: the browser's doing, which
    // the content's place doesn't follow, so the box's move puts it back if there's room. A pull
    // as the content shrank, as files above close, is where the content is now, as any scroll.
    const pulled =
      this.#box.clientHeight > this.#height + 0.5 && now < this.#scrolled && now >= end - 0.5;
    if (!pulled) this.#placed -= now - this.#scrolled;
    this.#scrolled = now;
  };

  /** How far down the page the content went as the box moved or changed size, or below 0, up it. */
  moved(): number {
    // A scroll whose event hasn't come yet is the reader's, or the view's, not the box's.
    this.scrolled();
    this.#height = this.#box.clientHeight;
    return this.#top() - this.#placed;
  }

  /**
   * The scroll made up for a move. It goes by whole pixels, or halves, which can leave the content a
   * fraction from where it's meant to be: that place stays, so the next move makes up for it rather
   * than adding to it. A scroll that couldn't go as far, at either end, leaves the content where it
   * is now.
   */
  madeUp(): void {
    this.#scrolled = this.#box.scrollTop;
    if (Math.abs(this.#top() - this.#placed) >= 1) this.#placed = this.#top();
  }
}

/**
 * Whether scrolling `box` down by `by` pixels would take the row of the cursor in `view`, on screen
 * now, up out of the box's top.
 */
export function hidesCursor(view: EditorView, box: HTMLElement, by: number): boolean {
  if (by <= 0) return false;
  const top = view.documentTop + view.lineBlockAt(view.state.selection.main.head).top;
  const screen = box.getBoundingClientRect();
  // One put at the top may start a part of a pixel above it, as the scroll rounds.
  return top > screen.top - 1 && top < screen.bottom && top - by < screen.top;
}
