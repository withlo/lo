// @vitest-environment jsdom
// Finding text in a view drawn on the page: what counts as one run of its text, what's collapsed, and
// how its code blocks and its own text are searched as one.

import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { matchMarks } from './find.ts';
import { pageFinder, type PageFind } from './page.ts';

/** A fold that's closed. */
const CLOSED = 'details:not([open])';

/** Where everything on the page is, in a pane 800 px tall. */
const BELOW = new DOMRect(0, 100, 400, 20);

/** The page's highlights by name, each the text its ranges cover: jsdom has none. */
const highlights = new Map<string, Iterable<AbstractRange>>();

function highlighted(name: string): string[] {
  return [...(highlights.get(name) ?? [])].map((range) => {
    const text = document.createRange();
    text.setStart(range.startContainer, range.startOffset);
    text.setEnd(range.endContainer, range.endOffset);
    return text.toString();
  });
}

beforeAll(() => {
  // jsdom lays nothing out: only a closed fold hides what's in it.
  Element.prototype.checkVisibility = function (this: Element) {
    const title = this.closest('summary')?.parentElement;
    for (
      let fold = this.closest(CLOSED);
      fold;
      fold = fold.parentElement?.closest(CLOSED) ?? null
    ) {
      if (fold !== title) return false;
    }
    return true;
  };
  Object.defineProperty(Range.prototype, 'getClientRects', {
    value: () => Object.assign([], { item: () => null }),
  });
  // Everything's on screen, under the find bar.
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { value: () => BELOW });
});

let page: HTMLElement;
let find: PageFind;

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this === page ? new DOMRect(0, 0, 400, 800) : BELOW;
  });
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(800);
  vi.stubGlobal('CSS', { highlights });
  vi.stubGlobal(
    'Highlight',
    class extends Set<AbstractRange> {
      constructor(...ranges: AbstractRange[]) {
        super(ranges);
      }
    },
  );
  highlights.clear();
  page = document.createElement('div');
  document.body.append(page);
  find = pageFinder({ root: () => page, scroller: () => page });
});

afterEach(() => {
  find.destroy();
  page.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function count(text: string): [shown: number, more: number] {
  find.finder.find(text);
  return [find.finder.found.count, find.finder.found.more];
}

test('text runs across links and code, and ends at a block’s edge', () => {
  page.innerHTML =
    '<p>It <a href="#">backs</a> <code>off</code>\n twice.</p><p>Backs</p><p>off <i>once</i></p>';
  expect(count('backs off')).toEqual([1, 0]);
  expect(highlighted('lo-match-current')).toEqual(['backs off']);
  // The page's own text is as it was.
  expect(page.querySelector('code')?.outerHTML).toBe('<code>off</code>');
  expect(count('off')).toEqual([2, 0]);
  expect(highlighted('lo-match-current')).toEqual(['off']);
  expect(highlighted('lo-match')).toEqual(['off']);
});

test('what’s typed, and what only a screen reader has, isn’t the page’s text', () => {
  page.innerHTML =
    '<p>retry</p><textarea>retry</textarea><span class="sr-only">retry</span>' +
    '<div data-lo-scope="box">retry</div>';
  expect(count('retry')).toEqual([1, 0]);
});

test('a closed fold’s text is counted apart, and opens as it’s shown', () => {
  page.innerHTML =
    '<p>retry</p><details><summary>Logs</summary><p>retry</p>' +
    '<details><summary>More</summary><p>retry</p></details></details>';
  expect(count('retry')).toEqual([1, 2]);
  find.finder.showMore();
  expect(find.finder.found).toEqual({ count: 3, over: false, at: 1, more: 0 });
  expect(page.querySelectorAll('details:not([open])')).toHaveLength(0);
});

test('a code block’s lines are found among the text around it, and marked in the block', () => {
  page.innerHTML = '<p>retry before</p><div></div><p>retry after</p>';
  const code = new EditorView({
    parent: page.querySelector('div')!,
    state: EditorState.create({ doc: 'const a = 1;\nretry(a);', extensions: matchMarks }),
  });
  expect(count('retry')).toEqual([3, 0]);
  expect(find.on()).toBe(page.querySelector('p'));
  find.finder.step(1);
  expect(find.finder.found.at).toBe(2);
  expect(find.on()).toBe(code.dom);
  expect(code.dom.querySelector('.lo-match.is-current')?.textContent).toBe('retry');
  expect(highlighted('lo-match')).toEqual(['retry', 'retry']);
  find.finder.end();
  expect(code.dom.querySelector('.lo-match')).toBeNull();
  expect(highlighted('lo-match')).toEqual([]);
  code.destroy();
});

test('a search under way follows what the page draws, and one that ended doesn’t', async () => {
  page.innerHTML = '<p>retry</p>';
  expect(count('retry')).toEqual([1, 0]);
  page.insertAdjacentHTML('beforeend', '<p>retry</p>');
  await vi.waitFor(() => expect(find.finder.found.count).toBe(2));
  // The reader is where they were.
  expect(find.finder.found.at).toBe(1);
  page.insertAdjacentHTML('beforeend', '<details><summary>Logs</summary>retry</details>');
  await vi.waitFor(() => expect(find.finder.found.more).toBe(1));
  page.querySelector('details')!.open = true;
  await vi.waitFor(() => expect([find.finder.found.count, find.finder.found.more]).toEqual([3, 0]));
  find.finder.end();
  expect(find.finder.found.count).toBe(0);
});
