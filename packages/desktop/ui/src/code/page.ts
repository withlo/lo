// Finding text in a view that's drawn as text on the page, such as a timeline or an overview, with
// code blocks among it. What's on the page is searched, as the browser's own find does: a run of
// text across links, code and emphasis is one, a block's edge ends it, and a code block's lines are
// searched whole, drawn yet or not. Text in a closed `<details>` counts as collapsed. Its matches
// are highlighted without touching the page (the CSS Custom Highlight API), so what drew it never
// sees them.

import { EditorView } from '@codemirror/view';

import {
  FIND_LIMIT,
  FIND_ROOM,
  Finder,
  fold,
  type Matches,
  startsIn,
  type ViewFinder,
} from '../find.ts';
import { SCOPE_ATTRIBUTE } from '../commands/index.ts';
import { askToShow, type Span } from '../reveal.ts';
import { askToShowLine } from './editor.ts';
import { highlightMatches } from './find.ts';
import { LAND_AT } from './landing.ts';

/** A run of the page's text, folded: its text nodes, and where each starts in it; or a code block. */
type Part =
  | { readonly text: string; readonly nodes: readonly { node: Text; at: number }[] }
  | { readonly text: string; readonly code: EditorView };

/** A match, by the part it's in and where it starts and ends there. */
interface PageMatch {
  readonly part: Part;
  /** Which part that is, down the page. */
  readonly index: number;
  readonly start: number;
  readonly end: number;
}

type PagePlace = Pick<PageMatch, 'index' | 'start'>;

/** The names the page's stylesheet highlights matches by. */
const MATCHES = 'lo-match';
const CURRENT = 'lo-match-current';

/** Elements that are in the run of the text around them. Any other ends it. */
const INLINE = new Set(
  'A ABBR B BDI BDO BUTTON CITE CODE DEL DFN EM I IMG INS KBD LABEL MARK Q S SAMP SMALL SPAN STRONG SUB SUP TIME U VAR WBR'.split(
    ' ',
  ),
);

const SKIPPED = new Set('INPUT TEXTAREA SELECT SCRIPT STYLE VIDEO AUDIO IFRAME'.split(' '));

/**
 * Whether `element` has none of the text that's read on the page: it plays, or is typed in, as a
 * comment box is, or only a screen reader has it.
 */
function isSkipped(element: HTMLElement): boolean {
  return (
    SKIPPED.has(element.tagName) ||
    element.getAttribute(SCOPE_ATTRIBUTE) === 'box' ||
    element.classList.contains('sr-only')
  );
}

/** What a view drawn on the page says of itself to be searched. */
export interface PageHost {
  /** The element that holds what's searched. */
  readonly root: () => HTMLElement | null;
  /** The box that scrolls it. */
  readonly scroller: () => HTMLElement | null;
}

/** What finds text in a view drawn on the page. */
export interface PageFind {
  readonly finder: ViewFinder;
  /** The element with the match the reader is at, if they're at one. */
  on(): Element | undefined;
  /** Ends a search under way, and stops following what the page draws. */
  destroy(): void;
}

/** Whether the reader can see what's in `element`, were it on screen. */
function drawn(element: Element | null): boolean {
  return element?.checkVisibility({ visibilityProperty: true }) ?? false;
}

/** The runs of text and the code blocks in `root`, down the page. */
function partsOf(root: HTMLElement): Part[] {
  const parts: Part[] = [];
  let text = '';
  let nodes: { node: Text; at: number }[] = [];
  const end = (): void => {
    // A line that wraps in the page's source is one on it.
    if (text.trim() !== '') parts.push({ text: fold(text.replaceAll(/\s/g, ' ')), nodes });
    text = '';
    nodes = [];
  };
  const walk = (element: Element): void => {
    for (const child of element.childNodes) {
      if (child instanceof Text) {
        nodes.push({ node: child, at: text.length });
        text += child.data;
      } else if (child instanceof HTMLElement && !isSkipped(child)) {
        const code = child.classList.contains('cm-editor') ? EditorView.findFromDOM(child) : null;
        const inline = code === null && INLINE.has(child.tagName);
        if (!inline) end();
        if (code) parts.push({ text: fold(code.state.doc.toString()), code });
        else walk(child);
        if (!inline) end();
      }
    }
  };
  walk(root);
  end();
  return parts;
}

/** Where `offset` in a run of text is, in its text nodes. */
function pointIn(nodes: readonly { node: Text; at: number }[], offset: number): [Text, number] {
  const { node, at } = nodes.findLast((each) => each.at <= offset) ?? nodes[0]!;
  return [node, offset - at];
}

/** The text `found` covers, as a range of the page. */
function rangeOf(
  { start, end }: PageMatch,
  nodes: readonly { node: Text; at: number }[],
): StaticRange {
  const [startContainer, startOffset] = pointIn(nodes, start);
  // A match that ends where a text node does ends in it, not at the start of the next.
  const [endContainer, last] = pointIn(nodes, end - 1);
  return new StaticRange({ startContainer, startOffset, endContainer, endOffset: last + 1 });
}

/** The element `found` starts in. */
function elementOf({ part, start }: PageMatch): Element | null {
  return 'code' in part ? part.code.dom : pointIn(part.nodes, start)[0].parentElement;
}

/** Makes what finds text in the view `host` says. */
export function pageFinder(host: PageHost): PageFind {
  /** What the page has, until it draws something else. */
  let parts: readonly Part[] | undefined;
  /** The match the reader was last taken to. */
  let on: PageMatch | undefined;
  /** The code blocks highlighted, to clear those with no match since. */
  let lit: ReadonlySet<EditorView> = new Set();
  /** Whether it has any of the page's text highlighted, which is one view's at a time. */
  let marked = false;
  let watching: MutationObserver | undefined;
  let queued = 0;

  const read = (): readonly Part[] => {
    const root = host.root();
    if (!root) return [];
    if (watching === undefined) {
      watching = new MutationObserver((records) => {
        if (queued !== 0 || !records.some(({ target }) => !inEditor(target))) return;
        queued = requestAnimationFrame(() => {
          queued = 0;
          parts = undefined;
          finder.changed();
        });
      });
      // A fold opened or closed by the reader changes what counts as collapsed.
      const what = { childList: true, characterData: true, attributeFilter: ['open'] };
      watching.observe(root, { ...what, subtree: true });
    }
    parts ??= partsOf(root);
    return parts;
  };
  const stop = (): void => {
    watching?.disconnect();
    watching = undefined;
    cancelAnimationFrame(queued);
    queued = 0;
    parts = undefined;
  };

  /** Where `found` is drawn: its text, or its line in a code block. */
  const spanOf = (found: PageMatch): Span => {
    const { part, start } = found;
    if ('nodes' in part) {
      const { startContainer, startOffset, endContainer, endOffset } = rangeOf(found, part.nodes);
      const range = document.createRange();
      range.setStart(startContainer, startOffset);
      range.setEnd(endContainer, endOffset);
      return range.getBoundingClientRect();
    }
    const line = part.code.coordsAtPos(start);
    if (line) return line;
    const block = part.code.lineBlockAt(start);
    const top = part.code.documentTop + block.top;
    return { top, bottom: top + block.height };
  };
  /** Whether `found` can be read where it is on screen, clear of the find bar. */
  const readable = (found: PageMatch): boolean => {
    const box = host.scroller();
    if (!box) return true;
    const { top, bottom } = spanOf(found);
    const screen = box.getBoundingClientRect().top;
    return top >= screen + FIND_ROOM && bottom <= screen + box.clientHeight;
  };

  const finder = new Finder<PageMatch, PagePlace>({
    here() {
      const all = read();
      const place = on && placeOf(on, all);
      if (place && readable({ ...on!, ...place, part: all[place.index]! })) return place;
      // Scrolled away from it, or it's gone: the top of the screen.
      const top = host.scroller()?.getBoundingClientRect().top ?? 0;
      const first = all.findIndex((part) => {
        const element = 'code' in part ? part.code.dom : part.nodes[0]!.node.parentElement;
        return (element?.getBoundingClientRect().bottom ?? 0) > top;
      });
      return { index: first === -1 ? all.length : first, start: -1 };
    },
    compare: (found, place) => found.index - place.index || found.start - place.start,
    matches(text): Matches<PageMatch> {
      const shown: PageMatch[] = [];
      let more = 0;
      for (const found of matchesIn(read(), text)) {
        const element = elementOf(found);
        if (!drawn(element)) {
          if (element?.closest(CLOSED)) more++;
          continue;
        }
        if (shown.length === FIND_LIMIT) return { shown, over: true, more };
        shown.push(found);
      }
      return { shown, over: false, more };
    },
    draw(text, shown, current) {
      const codes = new Set<EditorView>();
      const ranges: StaticRange[] = [];
      for (const found of shown) {
        if ('code' in found.part) codes.add(found.part.code);
        else if (found !== current) ranges.push(rangeOf(found, found.part.nodes));
      }
      for (const code of codes) {
        const at = current && 'code' in current.part && current.part.code === code;
        highlightMatches(code, text, at ? current.start : null);
      }
      for (const code of lit) if (!codes.has(code)) highlightMatches(code, '', null);
      lit = codes;
      on = current;
      if (text === '') stop();
      if (text === '' && !marked) return;
      marked = text !== '';
      const one = current && 'nodes' in current.part ? [rangeOf(current, current.part.nodes)] : [];
      CSS.highlights.set(MATCHES, new Highlight(...ranges));
      CSS.highlights.set(CURRENT, new Highlight(...one));
    },
    go(found) {
      const { part, start } = found;
      // A block that cuts off what's too tall for it shows the match whole first.
      if ('code' in part) askToShowLine(part.code, part.code.state.doc.lineAt(start).number);
      else askToShow(elementOf(found)!, () => spanOf(found));
      const box = host.scroller();
      if (!box || readable(found)) return;
      const down = Math.max(FIND_ROOM, box.clientHeight * LAND_AT);
      if ('code' in part) {
        // Its lines are as tall as the editor guesses until it draws them there.
        part.code.dispatch({
          effects: EditorView.scrollIntoView(start, { y: 'start', yMargin: down }),
        });
      } else box.scrollTop += spanOf(found).top - box.getBoundingClientRect().top - down;
    },
    open(text) {
      const closed = new Set<HTMLDetailsElement>();
      for (const found of matchesIn(read(), text)) {
        let around = elementOf(found)?.closest<HTMLDetailsElement>(CLOSED);
        for (; around; around = around.parentElement?.closest<HTMLDetailsElement>(CLOSED)) {
          closed.add(around);
        }
      }
      for (const details of closed) details.open = true;
    },
  });
  return {
    finder,
    on: () => (on && elementOf(on)) ?? undefined,
    destroy() {
      finder.end();
      stop();
    },
  };
}

/** A fold that's closed, which hides all in it but its title. */
const CLOSED = 'details:not([open])';

/** Whether `node` is in a code editor, whose own drawing changes none of the page's text. */
function inEditor(node: Node): boolean {
  const element = node instanceof Element ? node : node.parentElement;
  return element?.closest('.cm-editor') != null;
}

/** Each match of `text`, folded, in `parts`, down the page. */
function* matchesIn(parts: readonly Part[], text: string): Generator<PageMatch> {
  for (const [index, part] of parts.entries()) {
    for (const start of startsIn(part.text, text)) {
      yield { part, index, start, end: start + text.length };
    }
  }
}

/** Where the match `found` was is among `parts` now, if what it was in is still there. */
function placeOf({ part, start }: PageMatch, parts: readonly Part[]): PagePlace | undefined {
  if ('code' in part) {
    const index = parts.findIndex((each) => 'code' in each && each.code === part.code);
    return index === -1 ? undefined : { index, start };
  }
  const [node, offset] = pointIn(part.nodes, start);
  for (const [index, each] of parts.entries()) {
    const at = 'nodes' in each ? each.nodes.find((one) => one.node === node)?.at : undefined;
    if (at !== undefined) return { index, start: at + offset };
  }
  return undefined;
}
