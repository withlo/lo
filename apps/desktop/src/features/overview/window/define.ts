// Define…, on text selected in an overview: what's selected, read from the page where a key or a
// right-click asks; whether a term can be made of it, or why not; and Add to glossary, opened on it,
// or Edit term, where it's a term already.

import { plainText } from '@lo/markdown';
import type { Selected, SelectionTarget, Target } from '@lo/ui/commands';

import { activeTab, type PullTab } from '../../tab/window/shared.ts';
import { addRefusal, asName, openAdd } from './edit.ts';
import { standingNow } from './standing.ts';

/** A paragraph of prose, which a selection is within: the innermost around a text. */
const PARAGRAPH = 'p, li, td, th, dt, dd, summary, figcaption, h1, h2, h3, h4, h5, h6';

/** What's no prose, whose text is no name: code, and a figure. */
const CODE = 'pre, .lo-codeblock, .lo-figure__frame, .cm-editor';

/** What's in a paragraph and no word of it: a footnote's number, and a button. */
const NO_WORDS = 'sup, button, [aria-hidden="true"]';

/** The part of `node` that `range` holds. */
function partIn(range: Range, node: Text): string {
  const from = node === range.startContainer ? range.startOffset : 0;
  const to = node === range.endContainer ? range.endOffset : node.data.length;
  return node.data.slice(from, to);
}

/** The first text in `range` that isn't blank, or the last, if it holds any. */
function textAt(range: Range, which: 'first' | 'last'): Text | undefined {
  const root = range.commonAncestorContainer;
  const walker = root.ownerDocument?.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  if (!walker) return undefined;
  const isFirst = which === 'first';
  const edge = isFirst ? range.startContainer : range.endContainer;
  // The node the edge is before: none past the last of its container's, or in a text.
  const at = edge.childNodes[isFirst ? range.startOffset : range.endOffset];
  walker.currentNode = at ?? edge;
  if (at === undefined) {
    for (let last = edge.lastChild; last; last = last.lastChild) walker.currentNode = last;
  }
  const step = () => (isFirst ? walker.nextNode() : walker.previousNode());
  // What the edge is before starts the range, but ends no other.
  const holds = isText(edge) || (at === undefined ? !isFirst : isFirst);
  let node = holds && isText(walker.currentNode) ? walker.currentNode : step();
  for (; node && range.intersectsNode(node); node = step()) {
    if (isText(node) && partIn(range, node).trim() !== '') return node;
  }
  return undefined;
}

function isText(node: Node): node is Text {
  return node.nodeType === Node.TEXT_NODE;
}

/**
 * The words of `paragraph` that `range` holds, as they read, its footnotes' numbers left out, and
 * each line break in it a space.
 */
function wordsIn(range: Range, paragraph: Element): string {
  const walker = paragraph.ownerDocument.createTreeWalker(
    paragraph,
    NodeFilter.SHOW_TEXT + NodeFilter.SHOW_ELEMENT,
  );
  let words = '';
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    if (!isText(node)) {
      if (node.nodeName === 'BR') words += ' ';
      continue;
    }
    const part = partIn(range, node);
    // Where all that's selected is in it, as a heading's name in its button is, it's words.
    const set = node.parentElement?.closest(NO_WORDS);
    if (set && paragraph.contains(set) && !set.contains(range.commonAncestorContainer)) continue;
    words += part;
  }
  return asName(words);
}

/**
 * What's selected in `article`, an overview's, if anything is: its words, where they're in one
 * paragraph of its prose, whatever else of the page the selection runs over without holding any of
 * its text, as one made of a whole paragraph with three clicks ends at the start of the next.
 */
export function selectedIn(article: Element): Selected | undefined {
  const selection = article.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return undefined;
  const range = selection.getRangeAt(0);
  const first = textAt(range, 'first');
  const last = textAt(range, 'last');
  if (!first || !last) return undefined;
  if (!article.contains(first) || !article.contains(last)) {
    return range.intersectsNode(article) ? { kind: 'apart' } : undefined;
  }
  const code = [first, last].map((node) => node.parentElement?.closest(CODE) ?? undefined);
  if (code[0] && code[1]) return { kind: 'code' };
  const [from, to] = [first, last].map((node) => node.parentElement?.closest(PARAGRAPH));
  if (code[0] || code[1] || !from || from !== to || !article.contains(from)) {
    return { kind: 'apart' };
  }
  const text = wordsIn(range, from);
  return text === '' ? undefined : { kind: 'text', text };
}

/** Whether the point of `event` is on what's selected in `article`, more of it than `within` holds. */
export function onSelected(
  article: Element,
  event: Pick<MouseEvent, 'clientX' | 'clientY'>,
  within: Element | undefined,
): boolean {
  const selection = article.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;
  const range = selection.getRangeAt(0);
  // A right-click on macOS selects the word it's on: on a term, that's no more than the term.
  if (within?.contains(range.commonAncestorContainer)) return false;
  return [...range.getClientRects()].some(
    ({ left, right, top, bottom }) =>
      event.clientX >= left &&
      event.clientX <= right &&
      event.clientY >= top &&
      event.clientY <= bottom,
  );
}

/** `selected` as a key's or a menu's target, over `on`, what a key there acts on. */
export function selectionTarget(selected: Selected, on: Target | undefined): SelectionTarget {
  return on?.kind === 'block' || on?.kind === 'term'
    ? { kind: 'selection', selected, on }
    : { kind: 'selection', selected };
}

/** The words `target` holds selected, or why a term can't be made of it. */
function wordsOf(target: SelectionTarget | undefined): { words: string } | string {
  const selected = target?.selected;
  switch (selected?.kind) {
    case undefined:
      return 'Select the text to define';
    case 'apart':
      return 'Select within one paragraph';
    case 'code':
      return 'Not for code';
    case 'text':
      return { words: selected.text };
    default:
      selected satisfies never;
      return '';
  }
}

/** The overview's tab on screen, a pull request's. */
function overviewTab(): PullTab | undefined {
  const tab = activeTab();
  return tab?.kind === 'pull' ? tab : undefined;
}

/** Whether Define… can open on what `target` holds selected, if anything, or why not. */
export function defineReady(target: SelectionTarget | undefined): true | string {
  const tab = overviewTab();
  if (!tab) return '';
  const found = wordsOf(target);
  return typeof found === 'string' ? found : addRefusal(tab, found.words);
}

/**
 * Opens Add to glossary on what `target` holds selected, or Edit term, where it's a term already. A
 * word the overview has in lower case elsewhere is named so, as only a name of its own has capitals.
 */
export function defineSelected(target: SelectionTarget | undefined): void {
  const tab = overviewTab();
  const found = wordsOf(target);
  if (tab && typeof found !== 'string') openAdd(tab, named(tab, found.words));
}

/** `words`, in lower case where the overview tab `tab` shows has them so anywhere. */
function named(tab: PullTab, words: string): string {
  const lower = words.toLowerCase();
  const standing = standingNow(tab);
  if (lower === words || standing.kind !== 'shown') return words;
  return holdsWords(plainText(standing.parsed.tree), lower) ? lower : words;
}

/** Whether `text` holds `words`, as they're written, as whole words. */
export function holdsWords(text: string, words: string): boolean {
  const escaped = words.replace(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`);
  return new RegExp(String.raw`(?<![\p{L}\p{N}\p{M}_])${escaped}(?![\p{L}\p{N}\p{M}_])`, 'u').test(
    text,
  );
}
