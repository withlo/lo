// One selection shows at a time, across every code view and comment box: the one in the editor the
// reader used last, which is what `⌘C` takes. An editor keeps its own selection as focus leaves it,
// so as focus comes to another, or the reader presses on text that's in none, as in a thread's card,
// the others' end. What only acts on a selection, as the find bar, the palette and a menu do, has no
// text to press on, and leaves it. So does a view that's out of sight, as another tab's is, which
// shows what was selected in it again as it comes back.
//
// The words in a card are the page's to select, but a press on them gives focus to the editor that
// draws the card, and that editor puts the page's selection at its own cursor each time it updates:
// as focus comes, and as its selection ends. So what's selected from a press there is put back,
// until the reader's next press or key, but for one that copies it.

import type { Extension } from '@codemirror/state';
import { EditorView, ViewPlugin } from '@codemirror/view';

import { isModifier } from '../commands/index.ts';
import { nextInHand } from './hand.ts';
import { endSelection } from './keys.ts';

/** An end of the page's selection. */
interface End {
  readonly node: Node;
  readonly offset: number;
}

/** Every editor there is, on screen or not. */
const editors = new Set<EditorView>();

/** What's selected from the last press between an editor's lines: from there, `to` where it's got. */
let held: { readonly from: End; to: End | undefined } | undefined;

/** Takes up the last press, once the page's caret is where it put it: see {@link pressed}. */
let taking: (() => void) | undefined;

/** The words selected that are in no editor's text, from end to end, and their number ({@link nextInHand}). */
let words: { readonly ends: readonly unknown[]; readonly number: number } | undefined;

/** Whether `node` is in an editor's text, and not in what's drawn between its lines, or in no editor. */
function inText(node: Node): boolean {
  const at = node instanceof Element ? node : node.parentElement;
  if (at?.matches('.cm-content')) return true;
  return at?.closest('.cm-line, .cm-content')?.matches('.cm-line') === true;
}

/** Whether focus is in a field, whose own the page's selection is, as the words in the find bar are. */
function inField(): boolean {
  const { activeElement } = document;
  return activeElement instanceof HTMLInputElement || activeElement instanceof HTMLTextAreaElement;
}

/** Ends what's selected in `element` that's in no editor's text. */
export function endWords(element: Element): void {
  const selection = document.getSelection();
  if (!selection?.anchorNode || inText(selection.anchorNode)) return;
  if (element.contains(selection.anchorNode)) selection.removeAllRanges();
}

/** Ends the selection in every editor on screen but `kept`. */
function endOthers(kept?: EditorView): void {
  for (const view of editors) {
    if (view !== kept && !view.dom.closest('[inert]')) endSelection(view);
  }
}

/** Follows what's selected from the last press, and puts it back if an editor has taken it since. */
function putBack(selection: Selection): void {
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
  if (!held || !focusNode) return;
  const { from } = held;
  if (!inText(focusNode)) {
    const only = focusNode === from.node && focusOffset === from.offset;
    held.to = only ? undefined : { node: focusNode, offset: focusOffset };
  }
  const { to } = held;
  if (!to || (anchorNode === from.node && anchorOffset === from.offset)) return;
  selection.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
}

/** The page's selection changed: with text selected that's no editor's own, the editors' end. */
function changed(): void {
  if (inField()) return;
  taking?.();
  const selection = document.getSelection();
  if (!selection) return;
  putBack(selection);
  if (selection.isCollapsed || !selection.anchorNode || inText(selection.anchorNode)) {
    words = undefined;
    return;
  }
  endOthers();
  putBack(selection);
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
  const ends = [anchorNode, anchorOffset, focusNode, focusOffset];
  if (words && ends.every((end, at) => end === words!.ends[at])) return;
  words = { ends, number: nextInHand() };
}

/** Words selected that are in no editor's text. */
export interface SelectedWords {
  /** The element they're all in. */
  readonly own: Element;
  /** Where they are on the page. */
  readonly area: DOMRect;
  /** The number they got as they were selected ({@link nextInHand}). */
  readonly number: number;
}

/** The words selected in `element` that are in no editor's text, as a thread's are. */
export function wordsIn(element: Element): SelectedWords | undefined {
  const selection = document.getSelection();
  if (!words || !selection || inField()) return undefined;
  // An editor that has just updated has taken it, and the page is yet to say so.
  putBack(selection);
  if (selection.isCollapsed) return undefined;
  const range = selection.getRangeAt(0);
  const { commonAncestorContainer: node } = range;
  const own = node instanceof Element ? node : node.parentElement;
  if (!own || !element.contains(own)) return undefined;
  return { own, area: range.getBoundingClientRect(), number: words.number };
}

/**
 * A press that puts the page's caret outside an editor's text, as in a card's, ends the editors'
 * selection, as a click in code does. Between an editor's lines, it starts selecting there. Any
 * press lets go of the last.
 */
function pressed({ target }: MouseEvent): void {
  held = undefined;
  taking = undefined;
  if (!(target instanceof Element) || inText(target)) return;
  const within = target.closest('.cm-content') !== null;
  const selection = document.getSelection()!;
  const { anchorNode: was, anchorOffset: wasAt } = selection;
  const take = (last = false): void => {
    const { anchorNode: node, anchorOffset: offset } = selection;
    if (!node || inText(node) || inField()) return;
    // Still where it was: the press put it nowhere, as one on a button does. One between the lines
    // may have put it there again, once the browser has had its turn.
    if (node === was && offset === wasAt && !(last && within)) return;
    taking = undefined;
    if (!within) {
      endOthers();
      return;
    }
    held = { from: { node, offset }, to: undefined };
    putBack(selection);
    endOthers();
    if (held.to) putBack(selection);
    else selection.collapse(node, offset);
  };
  taking = take;
  // As soon as the browser has put the caret there, or selected the word there, and before an editor
  // that updates in the same frame takes it: it may say so only later, or not at all.
  const now = (): void => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    if (taking !== take) return;
    take(true);
    taking = undefined;
  };
  const frame = requestAnimationFrame(now);
  const timer = setTimeout(now);
}

/** A key lets go of what's held, but `⌘` on its own and `⌘C`, which takes it. */
function keyed({ key, metaKey, ctrlKey }: KeyboardEvent): void {
  if (isModifier(key) || ((metaKey || ctrlKey) && key.toLowerCase() === 'c')) return;
  held = undefined;
}

/** Hears the page's selection, presses and keys, until the returned controller stops it. */
function listen(): AbortController {
  const listening = new AbortController();
  const options = { capture: true, signal: listening.signal };
  document.addEventListener('selectionchange', changed, options);
  document.addEventListener('mousedown', pressed, options);
  document.addEventListener('keydown', keyed, options);
  return listening;
}

let listening: AbortController | undefined;

/** What an editor whose text can be selected has, so that only one's selection shows. */
export function oneSelection(): Extension {
  return [
    ViewPlugin.define((view) => {
      if (editors.size === 0) listening = listen();
      editors.add(view);
      return {
        destroy() {
          editors.delete(view);
          if (editors.size === 0) listening?.abort();
        },
      };
    }),
    EditorView.domEventObservers({ focus: (_, view) => endOthers(view) }),
    // While text is selected, what's between the lines it's on isn't painted as selected (`code.css`).
    EditorView.editorAttributes.of(({ state }) =>
      state.selection.ranges.every(({ empty }) => empty) ? null : { class: 'lo-selects' },
    ),
  ];
}
