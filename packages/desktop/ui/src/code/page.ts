// Finding text in a view that's drawn as text on the page, such as a timeline or an overview, with
// code blocks among it. What's on the page is searched, as the browser's own find does: a run of
// text across links, code and emphasis is one, a block's edge ends it, and a code block's lines are
// searched whole, drawn yet or not. Text in a closed `<details>` counts as collapsed, and that in a
// tab that isn't shown counts as the rest does: going to it shows its tab. What the view leaves out
// of the page says so itself, by an attribute. Matches are highlighted without touching the page (the
// CSS Custom Highlight API), so what drew it never sees them.

import { EditorView } from '@codemirror/view';

import {
  barRoom,
  Finder,
  type FindPlace,
  inOne,
  type Marks,
  type Missed,
  type Part,
  type Sought,
  UNSEARCHED,
  UNSEARCHED_ATTRIBUTE,
  type ViewFinder,
} from '../find.ts';
import { SCOPE_ATTRIBUTE } from '../commands/index.ts';
import { askToOpen, askToShow } from '../reveal.ts';
import { askToShowLine } from './editor.ts';
import { highlightMatches } from './find.ts';
import { LAND_AT } from './landing.ts';

/** A text node of the page, and where it starts in its run. */
interface Node {
  readonly node: Text;
  readonly at: number;
}

/** What's around a part of the page. */
interface Around {
  readonly collapsed: Part['collapsed'];
  /** The panels of tabs that aren't shown it's in, the outermost first. */
  readonly panels: readonly HTMLElement[];
  /** What's around the closed fold it's in, which its title isn't in. */
  readonly outside?: Around | undefined;
}

/** A run of the page's text: its text nodes, and where each starts in it; or a code block. */
type PagePart = Part &
  Around &
  ({ readonly nodes: readonly Node[] } | { readonly code: EditorView });

/** A place in a part of the page, which stays one as the parts around it come and go. */
interface PagePlace {
  readonly part: PagePart;
  readonly at: number;
}

/** A match in a part of the page, up to `to`. */
interface PageMatch extends PagePlace {
  readonly to: number;
}

/** The names the page's stylesheet highlights matches by. */
const MATCHES = 'lo-match';
const CURRENT = 'lo-match-current';

/**
 * How many matches of the page's text are highlighted at most, those nearest the reader, since the
 * browser goes through each of them as it paints. The rest are as they come near.
 */
const MARKED = 2000;

/** Elements that are in the run of the text around them ({@link isInline}). Any other ends it. */
const INLINE = new Set(
  'A ABBR B BDI BDO BUTTON CITE CODE DEL DFN EM I IMG INS KBD LABEL MARK Q S SAMP SMALL SPAN STRONG SUB SUP TIME U VAR WBR'.split(
    ' ',
  ),
);

const SKIPPED = new Set('INPUT TEXTAREA SELECT SCRIPT STYLE VIDEO AUDIO IFRAME'.split(' '));

const SHOWS: Around = { collapsed: [], panels: [] };
const COLLAPSED: Part['collapsed'] = [{ from: 0, to: Infinity }];

/** Whether a row has given `element` up for want of room, though a screen reader hears it still. */
function isGivenUp(element: HTMLElement): boolean {
  const { heard, gives } = element.dataset;
  return heard !== undefined && element.closest(`[data-gave-up~='${gives}']`) !== null;
}

/**
 * Whether `element` has none of the text that's read on the page: it plays, or is typed in, as a
 * comment box is, or only a screen reader has it, or a drag over it selects none of it, as a code
 * block's Copy and the numbers of its lines.
 */
function isSkipped(element: HTMLElement): boolean {
  const { classList } = element;
  return (
    SKIPPED.has(element.tagName) ||
    element.getAttribute(SCOPE_ATTRIBUTE) === 'box' ||
    classList.contains('sr-only') ||
    isGivenUp(element) ||
    classList.contains('select-none')
  );
}

/** Whether `element` is in the run of the text around it, not lines of its own, as a diff's are. */
function isInline({ tagName, classList }: HTMLElement): boolean {
  return INLINE.has(tagName) && !classList.contains('block') && !classList.contains('contents');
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

/** What's around the text in `element`, in what's `around` it: nothing where it isn't read. */
function aroundIn(element: HTMLElement, around: Around): Around | undefined {
  if (element instanceof HTMLDetailsElement && !element.open) {
    return { collapsed: COLLAPSED, panels: around.panels, outside: around };
  }
  if (element.tagName === 'SUMMARY' && isClosed(element.parentElement)) return around.outside;
  if (element.hidden && element.getAttribute('role') === 'tabpanel') {
    return { ...around, panels: [...around.panels, element] };
  }
  // Nothing in what's closed is drawn, whether or not it will be once that's open.
  if (around.outside !== undefined || around.panels.length > 0) return around;
  return element.checkVisibility({ visibilityProperty: true }) ? around : undefined;
}

function isClosed(element: Element | null): boolean {
  return element instanceof HTMLDetailsElement && !element.open;
}

/** The runs of text and the code blocks in `root`, down the page. */
function partsOf(root: HTMLElement): PagePart[] {
  const parts: PagePart[] = [];
  let around = SHOWS;
  let text = '';
  let nodes: Node[] = [];
  const end = (): void => {
    // A line that wraps in the page's source is one on it.
    if (text.trim() !== '') {
      parts.push({ ...around, ...inOne(text.replaceAll(/\s/g, ' ')), nodes });
    }
    text = '';
    nodes = [];
  };
  const walk = (element: Element): void => {
    for (const child of element.childNodes) {
      if (child instanceof Text) {
        nodes.push({ node: child, at: text.length });
        text += child.data;
      } else if (child instanceof HTMLElement && !isSkipped(child)) {
        const within = aroundIn(child, around);
        if (within === undefined) continue;
        const code = child.classList.contains('cm-editor') ? EditorView.findFromDOM(child) : null;
        if (code === null && isInline(child)) {
          walk(child);
          continue;
        }
        end();
        const was = around;
        around = within;
        if (code) parts.push({ ...around, ...inOne(code.state.doc.toString()), code });
        else walk(child);
        end();
        around = was;
      }
    }
  };
  walk(root);
  end();
  return parts;
}

/** Where `offset` in a run of text is, in its text nodes. */
function pointIn(nodes: readonly Node[], offset: number): [Text, number] {
  const { node, at } = nodes.findLast((each) => each.at <= offset) ?? nodes[0]!;
  return [node, offset - at];
}

/** The characters of a run of text from `start` to `end`, as a range of the page. */
function rangeOf(nodes: readonly Node[], start: number, end: number): StaticRange {
  const [startContainer, startOffset] = pointIn(nodes, start);
  // A match that ends where a text node does ends in it, not at the start of the next.
  const [endContainer, last] = pointIn(nodes, end - 1);
  return new StaticRange({ startContainer, startOffset, endContainer, endOffset: last + 1 });
}

/** Where the characters of a run of text from `start` to `end` are on screen. */
function rectOf(nodes: readonly Node[], start: number, end: number): DOMRect {
  const { startContainer, startOffset, endContainer, endOffset } = rangeOf(nodes, start, end);
  const range = document.createRange();
  range.setStart(startContainer, startOffset);
  range.setEnd(endContainer, endOffset);
  return range.getBoundingClientRect();
}

/** The element what's at `at` in `part` is in. */
function elementOf({ part, at }: PagePlace): Element | null {
  return 'code' in part ? part.code.dom : pointIn(part.nodes, at)[0].parentElement;
}

/** Where the block of the page `part` is in is on screen. */
function boxOf(part: PagePart): DOMRect | undefined {
  const element = 'code' in part ? part.code.dom : part.nodes[0]!.node.parentElement;
  return element?.getBoundingClientRect();
}

/** The boxes around `element` that scroll it inside `outer`, the nearest first. */
function boxesAround(element: Element | null, outer: Element): Element[] {
  const boxes: Element[] = [];
  for (let box = element?.parentElement; box && box !== outer; box = box.parentElement) {
    if (box.scrollHeight <= box.clientHeight && box.scrollWidth <= box.clientWidth) continue;
    const { overflowX, overflowY } = getComputedStyle(box);
    if ([overflowX, overflowY].some((each) => each === 'auto' || each === 'scroll'))
      boxes.push(box);
  }
  return boxes;
}

/**
 * The first place in `part`, whose top is above `edge` on the page, that's on a line below it, or
 * just before that place.
 */
function placeUnder(part: PagePart, edge: number): number {
  if ('code' in part) {
    return part.code.lineBlockAtHeight(edge - part.code.documentTop).from - 1;
  }
  let low = 0;
  let high = part.text(0).length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    // Space that's folded into the space before it is nowhere.
    let at = middle;
    let rect = rectOf(part.nodes, at, at + 1);
    while (rect.height === 0 && at + 1 < high) {
      at += 1;
      rect = rectOf(part.nodes, at, at + 1);
    }
    if (rect.height > 0 && rect.bottom <= edge) low = at + 1;
    else high = middle;
  }
  return low - 1;
}

/** Up to {@link MARKED} matches, half of them from `from` on at most, of those in `count` parts. */
function nearest(from: FindPlace, count: number, starts: Marks['starts']): FindPlace[] {
  const near: FindPlace[] = [];
  for (let part = from.part; part < count && near.length < MARKED / 2; part++) {
    for (const at of starts(part)) {
      if (near.length === MARKED / 2) break;
      if (part > from.part || at >= from.at) near.push({ part, at });
    }
  }
  for (let part = Math.min(from.part, count - 1); part >= 0 && near.length < MARKED; part--) {
    for (const at of starts(part).toReversed()) {
      if (near.length === MARKED) break;
      if (part < from.part || at < from.at) near.push({ part, at });
    }
  }
  return near;
}

/** Makes what finds text in the view `host` says. */
export function pageFinder(host: PageHost): PageFind {
  /** What the page has, until it draws something else. */
  let parts: readonly PagePart[] | undefined;
  /** What's searched for. */
  let sought: Sought | undefined;
  /** The match the reader was last taken to. */
  let on: PageMatch | undefined;
  /** What puts back each box and set of tabs a match moved since the search began, in that order. */
  const moved = new Map<Element, () => void>();
  /** The code blocks highlighted, to clear those with no match since. */
  let lit: ReadonlySet<EditorView> = new Set();
  /** Whether it has any of the page's text highlighted, which is one view's at a time. */
  let marked = false;
  /** Highlights those near the reader again as they scroll, while there are more than are marked. */
  let follow: (() => void) | undefined;
  let watching: MutationObserver | undefined;
  let queued = 0;

  const read = (): readonly PagePart[] => {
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
      // A fold opened or closed by the reader changes what counts as collapsed, a row that has more
      // room or less what it draws, and so on.
      const what = {
        childList: true,
        characterData: true,
        attributeFilter: ['open', 'hidden', 'data-gave-up', UNSEARCHED_ATTRIBUTE],
      };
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
    follow?.();
    follow = undefined;
  };

  /** The match of what's searched for at `at` in `part`. */
  const matchAt = (part: PagePart, at: number): PageMatch => {
    return { part, at, to: sought?.end(part.text(0), at) ?? at + 1 };
  };
  /** Where `match` is on screen: its text, or its line in a code block. */
  const rectAt = ({ part, at, to }: PageMatch) => {
    if ('nodes' in part) return rectOf(part.nodes, at, to);
    const line = part.code.coordsAtPos(at);
    if (line) return line;
    const { top, height } = part.code.lineBlockAt(at);
    const { left, right } = part.code.dom.getBoundingClientRect();
    const from = part.code.documentTop + top;
    return { top: from, bottom: from + height, left, right };
  };
  /** Whether the match `place` can be read where it is on screen, clear of the find bar. */
  const readable = (place: PageMatch): boolean => {
    const screen = host.scroller();
    if (!screen) return true;
    const { top, bottom } = rectAt(place);
    const edge = screen.getBoundingClientRect().top;
    if (top < edge + barRoom(screen.clientWidth) || bottom > edge + screen.clientHeight)
      return false;
    return boxesAround(elementOf(place), screen).every((box) => {
      const frame = box.getBoundingClientRect();
      return top >= frame.top - 1 && bottom <= frame.bottom + 1;
    });
  };

  /** The first line on screen. */
  const topPlace = (all: readonly PagePart[]): FindPlace => {
    const top = host.scroller()?.getBoundingClientRect().top ?? 0;
    const index = all.findIndex(
      (part) => part.panels.length === 0 && (boxOf(part)?.bottom ?? 0) > top,
    );
    const first = all[index];
    if (first === undefined) return { part: Math.max(0, all.length - 1), at: Infinity };
    return { part: index, at: (boxOf(first)?.top ?? top) < top ? placeUnder(first, top) : -1 };
  };

  /** Highlights the matches in the page's text, those near `from` where there are too many. */
  const mark = (marks: Marks, from: FindPlace | undefined): void => {
    const all = read();
    const starts = (part: number) => (all[part] && 'nodes' in all[part] ? marks.starts(part) : []);
    const count = all.reduce((sum, _part, index) => sum + starts(index).length, 0);
    const near =
      count > MARKED
        ? nearest(from ?? topPlace(all), all.length, starts)
        : all.flatMap((_part, part) => starts(part).map((at) => ({ part, at })));
    const { current } = marks;
    const ranges: StaticRange[] = [];
    const one: StaticRange[] = [];
    for (const { part: index, at } of near) {
      const part = all[index]!;
      if (!('nodes' in part)) continue;
      const range = rangeOf(part.nodes, at, marks.sought.end(part.text(0), at));
      if (current?.part === index && current.at === at) one.push(range);
      else ranges.push(range);
    }
    CSS.highlights.set(MATCHES, new Highlight(...ranges));
    CSS.highlights.set(CURRENT, new Highlight(...one));
    marked = true;
    follow?.();
    follow = count > MARKED ? onScroll(host.scroller(), () => mark(marks, undefined)) : undefined;
  };

  const finder = new Finder({
    parts: () => read().length,
    part: (index) => read()[index],
    missed: () => missedIn(host.root()),
    here() {
      const all = read();
      const place = on && placeOf(on, all);
      if (place) {
        const part = all[place.part]!;
        // As long as it was found, whatever is typed since.
        const to = place.at + on!.to - on!.at;
        const whole = 'code' in part || to <= part.text(0).length;
        if (whole && readable({ part, at: place.at, to })) return place;
      }
      // Scrolled away from it, or it's gone: the top of the screen.
      return topPlace(all);
    },
    follow({ part: index, at }) {
      const part = read()[index];
      return () => part && placeOf({ part, at }, read());
    },
    keep() {
      const was = on;
      const screen = host.scroller();
      const all = read();
      const first = all[topPlace(all).part];
      const under = () => {
        const box = first && boxOf(first);
        return screen && box && box.height > 0
          ? box.top - screen.getBoundingClientRect().top
          : undefined;
      };
      const kept = { under: under(), scrolled: screen?.scrollTop ?? 0 };
      moved.clear();
      return () => {
        on = was;
        // The last first: a box scrolls only in a tab that shows.
        for (const back of [...moved.values()].toReversed()) back();
        moved.clear();
        if (!screen) return;
        // What was at the top is there again, though what's above it changed height meanwhile.
        const now = under();
        if (now === undefined || kept.under === undefined) screen.scrollTop = kept.scrolled;
        else screen.scrollTop += now - kept.under;
      };
    },
    draw(marks) {
      sought = marks?.sought;
      const codes = new Set<EditorView>();
      const all = marks ? read() : [];
      const current = marks?.current;
      for (const [index, part] of all.entries()) {
        if (!('code' in part) || marks?.starts(index).length === 0) continue;
        codes.add(part.code);
        highlightMatches(part.code, sought, current?.part === index ? current.at : undefined);
      }
      for (const code of lit) if (!codes.has(code)) highlightMatches(code, undefined);
      lit = codes;
      if (marks) {
        if (current) on = matchAt(all[current.part]!, current.at);
        mark(marks, current);
        return;
      }
      on = undefined;
      stop();
      if (!marked) return;
      marked = false;
      CSS.highlights.set(MATCHES, new Highlight());
      CSS.highlights.set(CURRENT, new Highlight());
    },
    go({ part: index, at }) {
      const part = read()[index]!;
      const place = matchAt(part, at);
      for (const panel of part.panels) {
        const tabs = panel.parentElement!;
        const shown = tabs.querySelector(':scope > [role="tabpanel"]:not([hidden])');
        if (shown && !moved.has(tabs)) moved.set(tabs, () => askToOpen(shown));
        askToOpen(panel);
      }
      // A block that cuts off what's too tall for it shows the match whole first.
      if ('code' in part) askToShowLine(part.code, part.code.state.doc.lineAt(at).number);
      else askToShow(elementOf(place)!, () => rectAt(place));
      const screen = host.scroller();
      if (!screen) return;
      const seen = readable(place);
      for (const box of boxesAround(elementOf(place), screen)) {
        const frame = box.getBoundingClientRect();
        const { top, bottom, left, right } = rectAt(place);
        if (!moved.has(box)) {
          const { scrollTop, scrollLeft } = box;
          moved.set(box, () => {
            box.scrollTop = scrollTop;
            box.scrollLeft = scrollLeft;
          });
        }
        if (top < frame.top || bottom > frame.bottom) {
          box.scrollTop += (top + bottom - frame.top - frame.bottom) / 2;
        }
        if (left < frame.left || right > frame.right) {
          box.scrollLeft += (left + right - frame.left - frame.right) / 2;
        }
      }
      if (seen) return;
      const room = barRoom(screen.clientWidth);
      if (!readable(place)) {
        const down = Math.max(room, screen.clientHeight * LAND_AT);
        screen.scrollTop += rectAt(place).top - screen.getBoundingClientRect().top - down;
      }
      // Its lines are as tall as the editor guesses until it draws them there.
      if ('code' in part) {
        part.code.dispatch({
          effects: EditorView.scrollIntoView(at, { y: 'nearest', yMargin: room }),
        });
      }
    },
    open(starts) {
      const all = read();
      for (const [index, [at]] of starts) {
        const element = at === undefined ? null : elementOf({ part: all[index]!, at });
        for (let box = closedAround(element); box; box = closedAround(box)) box.open = true;
      }
      parts = undefined;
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

/** Calls `scrolled` in the frame after `box` scrolls. Returns a function that stops. */
function onScroll(box: HTMLElement | null, scrolled: () => void): () => void {
  let frame = 0;
  const listener = () => {
    frame ||= requestAnimationFrame(scrolled);
  };
  box?.addEventListener('scroll', listener, { passive: true });
  return () => {
    box?.removeEventListener('scroll', listener);
    cancelAnimationFrame(frame);
  };
}

/** The nearest fold around `element` that's closed, and hides it: not the one it's the title of. */
function closedAround(element: Element | null): HTMLDetailsElement | null {
  return element?.parentElement?.closest<HTMLDetailsElement>('details:not([open])') ?? null;
}

/** What `root` has that isn't searched, by what it says itself. */
function missedIn(root: HTMLElement | null): Missed {
  const said = [...(root?.querySelectorAll(`[${UNSEARCHED_ATTRIBUTE}]`) ?? [])].map((each) =>
    each.getAttribute(UNSEARCHED_ATTRIBUTE),
  );
  return UNSEARCHED.flatMap((what) => {
    const count = said.filter((each) => each === what).length;
    return count === 0 ? [] : [{ what, count }];
  });
}

/** Whether `node` is in a code editor, whose own drawing changes none of the page's text. */
function inEditor(node: globalThis.Node): boolean {
  const element = node instanceof Element ? node : node.parentElement;
  return element?.closest('.cm-editor') != null;
}

/** Where `place` was is among `parts` now, if what it was in is still there. */
function placeOf({ part, at }: PagePlace, parts: readonly PagePart[]): FindPlace | undefined {
  if ('code' in part) {
    const index = parts.findIndex((each) => 'code' in each && each.code === part.code);
    return index === -1 ? undefined : { part: index, at };
  }
  const [node, offset] = pointIn(part.nodes, at);
  for (const [index, each] of parts.entries()) {
    const start = 'nodes' in each ? each.nodes.find((one) => one.node === node)?.at : undefined;
    if (start !== undefined) return { part: index, at: start + offset };
  }
  return undefined;
}
