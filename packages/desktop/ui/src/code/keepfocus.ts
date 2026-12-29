// Focus in what an editor draws between its lines, as a comment's box, a thread's card or a peek,
// stays there however the editor draws anew. CodeMirror takes a block out of the page to put others
// before it, and drops one whose lines leave the part it draws: scrolled far away, or pushed there
// for a moment by what a file above it brings. The browser gives focus to the page then, where the
// next letter typed is a command. A block put back gets its focus back at once. What's in one that's
// dropped waits on the page, out of sight, with its focus, until the editor draws it again: a letter
// typed there first has it drawn. As one editor takes another's place, the diff side by side or
// inline, what was in the last one's blocks goes on in the next one's in the same way.

import type { Extension } from '@codemirror/state';
import { EditorView, ViewPlugin } from '@codemirror/view';

import { isModifier } from '../commands/press.ts';
import { isEditable } from '../commands/scopes.ts';
import { PeekWidget } from './peek.ts';
import { HeaderWidget, ThreadWidget } from './widgets.ts';

/** The class of where what has focus waits while no block draws it. */
const AWAY = 'lo-away';

/** Whether `element`, of a block, is drawn in it, not on its way back into one. */
export function isDrawn(element: Element): boolean {
  return element.isConnected && element.closest(`.${AWAY}`) === null;
}

/**
 * What lost focus as a hidden editor drew anew: the one shown in its place, which draws next, has it
 * in a block of its own.
 */
let leaving: HTMLElement | undefined;

/** Whether focus is on the page, on nothing in particular. */
function nowhere({ activeElement, body }: Document): boolean {
  return activeElement === null || activeElement === body;
}

/** Gives `element` the focus it had: an editor's text with what was selected in it. */
function giveBack(element: HTMLElement): void {
  const editor = EditorView.findFromDOM(element);
  if (editor?.contentDOM === element) editor.focus();
  else element.focus({ preventScroll: true });
}

/** The text field the reader types in with `event`, if they do: `Esc` and a chord type nothing. */
function typedIn({ key, metaKey, ctrlKey, target }: KeyboardEvent): HTMLElement | undefined {
  if (metaKey || ctrlKey || key === 'Escape' || isModifier(key)) return undefined;
  return target instanceof HTMLElement && isEditable(target) ? target : undefined;
}

/** Whether `element`, which has focus or just had, is in an editor another has taken the place of. */
function isLeft(element: HTMLElement): boolean {
  return element === leaving || element.closest('.cm-editor[hidden]') !== null;
}

/** What `element` is in that `view` draws in a block between its lines, on screen or not. */
function holding(view: EditorView, element: Element): HTMLElement | undefined {
  for (const drawn of view.state.facet(EditorView.decorations)) {
    // Blocks are never a function's.
    if (typeof drawn === 'function') continue;
    for (const at = drawn.iter(); at.value; at.next()) {
      const widget: unknown = at.value.spec.widget;
      const holds =
        widget instanceof ThreadWidget ||
        widget instanceof HeaderWidget ||
        widget instanceof PeekWidget;
      const held = holds ? widget.holding(element) : undefined;
      if (held) return held;
    }
  }
  return undefined;
}

/**
 * Keeps focus in an editor's blocks as it draws anew. `show` brings what `element` is in on screen,
 * drawn: asked as the reader types in it out of sight.
 */
export function keepsFocus(show: (element: HTMLElement) => void = () => {}): Extension {
  return ViewPlugin.define((view) => {
    const page = view.dom.ownerDocument;
    /** Where what's out of sight waits. */
    const away = page.createElement('div');
    away.className = AWAY;
    /** What had focus as the editor began to draw anew. */
    let had: HTMLElement | undefined;
    /** Lets what waits go, unless focus is still in it. */
    const leave = () => {
      if (!away.contains(page.activeElement)) away.remove();
    };
    away.addEventListener(
      'keydown',
      (event) => {
        const field = typedIn(event);
        if (field) show(field);
      },
      true,
    );
    away.addEventListener('focusout', () => queueMicrotask(leave));
    return {
      update({ transactions }) {
        const active = nowhere(page) ? leaving : page.activeElement;
        had = undefined;
        if (!(active instanceof HTMLElement) || active === view.contentDOM) return;
        const waits = away.contains(active);
        if (waits || view.contentDOM.contains(active)) had = active;
        else if (!view.dom.hidden && isLeft(active) && holding(view, active)) had = active;
        // Its block is gone from the document, as its file closed: focus falls, for the view to have.
        if (waits && transactions.length > 0 && !holding(view, active)) {
          queueMicrotask(() => {
            if (away.contains(page.activeElement)) away.remove();
          });
        }
      },
      docViewUpdate() {
        const lost = had;
        had = undefined;
        if (!lost || (!nowhere(page) && page.activeElement !== lost)) return;
        if (view.dom.hidden) {
          leaving = lost;
          queueMicrotask(() => (leaving = undefined));
          return;
        }
        const drawn = view.contentDOM.contains(lost) || away.contains(lost);
        if (drawn && page.activeElement === lost) return;
        const held = drawn ? undefined : holding(view, lost);
        if (held) {
          // As wide as it was, so it wraps as it did.
          away.style.width = `${view.contentDOM.clientWidth}px`;
          away.replaceChildren(held);
          view.dom.append(away);
        }
        if (lost.isConnected) giveBack(lost);
      },
      destroy() {
        away.remove();
      },
    };
  });
}
