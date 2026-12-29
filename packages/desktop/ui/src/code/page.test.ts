// @vitest-environment jsdom
// Finding text in a view drawn on the page: what counts as one run of its text, what's collapsed, and
// how its code blocks and its own text are searched as one.

import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { OPEN_EVENT } from '../reveal.ts';
import { matchMarks } from './find.ts';
import { pageFinder, type PageFind } from './page.ts';

/** A fold that's closed. */
const CLOSED = 'details:not([open])';

/** Where everything on the page is, in a pane 800 px tall, unless one of the next two says. */
const BELOW = new DOMRect(0, 100, 400, 20);
/** Where an element is. */
const boxes = new Map<Element, DOMRect>();
/** Where an element's text is, by how far into it. */
const texts = new Map<Element, (offset: number) => DOMRect>();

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
  // jsdom lays nothing out: only `hidden` and a closed fold hide what's in them.
  Element.prototype.checkVisibility = function (this: Element) {
    if (this.closest('[hidden]')) return false;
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
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
    value(this: Range) {
      return texts.get(this.startContainer.parentElement!)?.(this.startOffset) ?? BELOW;
    },
  });
});

let page: HTMLElement;
let find: PageFind;

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this === page ? new DOMRect(0, 0, 400, 800) : (boxes.get(this) ?? BELOW);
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
  boxes.clear();
  texts.clear();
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
  const found = find.finder.found!;
  return [found.count, found.more];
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

test('a code block’s Copy and its lines’ numbers aren’t its text, and lines drawn apart are apart', () => {
  page.innerHTML =
    '<pre><span class="select-none">12\n13</span><code>copy()</code></pre>' +
    '<span class="select-none"><button>Copy</button></span>' +
    '<pre><code><del class="block">ab</del><ins class="block">cd</ins></code></pre>';
  expect(count('copy')).toEqual([1, 0]);
  expect(count('12')).toEqual([0, 0]);
  expect(count('bc')).toEqual([0, 0]);
  expect(count('cd')).toEqual([1, 0]);
});

test('what’s typed, and what only a screen reader has, isn’t the page’s text', () => {
  page.innerHTML =
    '<p>retry</p><textarea>retry</textarea><span class="sr-only">retry</span>' +
    '<div data-lo-scope="box">retry</div>';
  expect(count('retry')).toEqual([1, 0]);
});

test('what a row gave up for want of room isn’t the page’s text until it’s back', async () => {
  page.innerHTML =
    '<p data-gave-up="last replies">2<span data-gives="replies" data-heard> replies</span>' +
    '<span data-gives="tags" data-heard>No replies</span></p>';
  expect(count('replies')).toEqual([1, 0]);
  page.querySelector('p')!.dataset['gaveUp'] = 'last';
  await vi.waitFor(() => expect(find.finder.found?.count).toBe(2));
});

test('a closed fold’s text is counted apart, and opens as it’s shown', () => {
  page.innerHTML =
    '<p>retry</p><details><summary>Logs</summary><p>retry</p>' +
    '<details><summary>More</summary><p>retry</p></details></details>';
  expect(count('retry')).toEqual([1, 2]);
  find.finder.showMore();
  expect(find.finder.found).toMatchObject({ count: 3, at: 1, more: 0 });
  expect(page.querySelectorAll('details:not([open])')).toHaveLength(0);
});

test('a tab that isn’t shown is searched as the rest is, and going to a match in it shows it', () => {
  page.innerHTML =
    '<div role="tabpanel"><p>retry</p></div><div role="tabpanel" hidden><p>retry</p></div>' +
    '<div hidden>retry</div>';
  const panel = page.querySelectorAll<HTMLElement>('[role="tabpanel"]')[1]!;
  panel.addEventListener(OPEN_EVENT, () => (panel.hidden = false));
  expect(count('retry')).toEqual([2, 0]);
  expect(panel.hidden).toBe(true);
  find.finder.step(1);
  expect([find.finder.found?.at, panel.hidden]).toEqual([2, false]);
});

test('typing on past a match at the end of a block finds nothing, and what’s typed next is found', () => {
  page.innerHTML = '<p>again</p><p>retry</p>';
  expect(count('retry')).toEqual([1, 0]);
  expect(count('retrying')).toEqual([0, 0]);
  expect(count('again')).toEqual([1, 0]);
});

test('with no match, the scroll, a tab and a box a match moved are back as they were', () => {
  page.innerHTML =
    '<p>Before</p><div><div role="tabpanel"><p>One</p></div>' +
    '<div role="tabpanel" hidden><div style="overflow-y: auto"><p>retry</p></div></div></div>';
  const panels = [...page.querySelectorAll<HTMLElement>('[role="tabpanel"]')];
  for (const panel of panels) {
    panel.addEventListener(OPEN_EVENT, () => {
      for (const each of panels) each.hidden = each !== panel;
    });
  }
  const box = page.querySelector<HTMLElement>('[style]')!;
  Object.defineProperty(box, 'scrollHeight', { value: 2_000 });
  // Each is as far up as the page is scrolled, and the match a long way down its box, under the
  // foot of the screen.
  const down = (top: number) => top - page.scrollTop;
  page.querySelector('p')!.getBoundingClientRect = () => new DOMRect(0, down(50), 400, 20);
  box.getBoundingClientRect = () => new DOMRect(0, down(2_000), 400, 280);
  texts.set(
    box.querySelector('p')!,
    () => new DOMRect(0, down(2_000) + 1_400 - box.scrollTop, 40, 20),
  );
  page.scrollTop = 40;
  expect(count('retry')).toEqual([1, 0]);
  expect([panels[1]!.hidden, box.scrollTop > 0, page.scrollTop > 40]).toEqual([false, true, true]);
  expect(count('retrying')).toEqual([0, 0]);
  expect([panels[0]!.hidden, box.scrollTop, page.scrollTop]).toEqual([false, 0, 40]);
  expect(find.on()).toBeUndefined();
});

test('with a block drawn above the match since, it’s still back where it was', async () => {
  page.innerHTML = '<p>Before</p><div></div><p>retry</p>';
  const [before, after] = page.querySelectorAll('p');
  const down = (top: number) => () => new DOMRect(0, top - page.scrollTop, 400, 20);
  before!.getBoundingClientRect = down(50);
  after!.getBoundingClientRect = down(2_000);
  texts.set(after!, down(2_000));
  page.scrollTop = 40;
  for (const nothing of ['retrying', '']) {
    expect(count('retry')).toEqual([1, 0]);
    expect(page.scrollTop).toBeGreaterThan(40);
    page.querySelector('div')!.insertAdjacentHTML('beforeend', '<p>Drawn since</p>');
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    find.finder.find(nothing);
    expect(page.scrollTop).toBe(40);
  }
});

test('it says what the page has that isn’t searched, by what says so itself', () => {
  page.innerHTML =
    '<section data-lo-unsearched="section">Retries</section><p data-lo-unsearched="older">312 more</p>' +
    '<section data-lo-unsearched="section">Logs</section>';
  expect(count('retry')).toEqual([0, 0]);
  expect(find.finder.found?.missed).toEqual([
    { what: 'older', count: 1 },
    { what: 'section', count: 2 },
  ]);
});

test('halfway down a long block, it goes on from the first line on screen', () => {
  page.innerHTML = `<pre>${'retry\n'.repeat(40)}</pre>`;
  const block = page.querySelector('pre')!;
  // Each line is 20 px tall, and the first 20 are above the screen.
  boxes.set(block, new DOMRect(0, -400, 400, 800));
  texts.set(block, (at) => new DOMRect(0, Math.floor(at / 6) * 20 - 400, 40, 20));
  expect(count('retry')).toEqual([40, 0]);
  expect(find.finder.found?.at).toBe(21);
});

test('a match a box around it cuts off scrolls that box too', () => {
  page.innerHTML = '<div style="overflow-y: auto"><p>retry</p><p>retry</p></div>';
  const box = page.querySelector<HTMLElement>('div')!;
  Object.defineProperty(box, 'scrollHeight', { value: 2_000 });
  boxes.set(box, new DOMRect(0, 100, 400, 280));
  texts.set(box.querySelectorAll('p')[1]!, () => new DOMRect(0, 500, 40, 20));
  count('retry');
  expect(box.scrollTop).toBe(0);
  find.finder.step(1);
  // In the middle of it.
  expect([find.finder.found?.at, box.scrollTop]).toEqual([2, 270]);
});

test('every match is counted, and the browser given no more to paint than those near the reader', () => {
  page.innerHTML = `<p>${'retry '.repeat(1_500)}</p>`;
  expect(count('retry')).toEqual([1_500, 0]);
  expect(highlighted('lo-match')).toHaveLength(1_499);
  page.innerHTML = `<p>${'again '.repeat(5_000)}</p>`;
  find.finder.end();
  expect(count('again')).toEqual([5_000, 0]);
  expect(highlighted('lo-match').length).toBeLessThan(2_000);
  expect(highlighted('lo-match-current')).toEqual(['again']);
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
  expect(find.finder.found?.at).toBe(2);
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
  await vi.waitFor(() => expect(find.finder.found?.count).toBe(2));
  // The reader is where they were.
  expect(find.finder.found?.at).toBe(1);
  page.insertAdjacentHTML('beforeend', '<details><summary>Logs</summary>retry</details>');
  await vi.waitFor(() => expect(find.finder.found?.more).toBe(1));
  page.querySelector('details')!.open = true;
  await vi.waitFor(() => expect(find.finder.found).toMatchObject({ count: 3, more: 0 }));
  find.finder.end();
  expect(find.finder.found).toBeUndefined();
});
