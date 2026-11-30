// @vitest-environment jsdom
// What comes above what the left panel shows, taken by the panel's scroll: with the layout jsdom
// lacks, a panel 600 tall whose one box holds what came over what was there.

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { holdAbove, LEFT_SCROLL } from './heldAbove.ts';

const HELD = 'data-lo-held-above';

let resized: (() => void)[] = [];
let panel: HTMLElement;
let inner: HTMLElement;
let came: HTMLElement;
/** How tall what came would be. */
let height = 200;

beforeEach(() => {
  resized = [];
  height = 200;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized.push(callback);
      }
      observe() {}
      disconnect() {
        resized = [];
      }
    },
  );
  document.body.innerHTML = `<div ${LEFT_SCROLL}=""><div><section></section></div></div>`;
  panel = document.querySelector<HTMLElement>(`[${LEFT_SCROLL}]`)!;
  inner = panel.querySelector<HTMLElement>('div')!;
  came = panel.querySelector<HTMLElement>('section')!;
  Object.defineProperty(panel, 'clientHeight', { value: 600 });
  let scroll = 0;
  Object.defineProperty(panel, 'scrollTop', {
    get: () => scroll,
    set: (to: number) => {
      scroll = Math.max(0, to);
    },
  });
  came.getBoundingClientRect = () =>
    new DOMRect(0, 0, 300, Math.min(height, Number.parseFloat(came.style.maxHeight || '600')));
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

/** The reader scrolls the panel to `top`. */
function scrollTo(top: number): void {
  panel.scrollTop = top;
  panel.dispatchEvent(new Event('scroll'));
}

it('grows the panel by what came, and scrolls past it, at once', () => {
  holdAbove(came);
  expect(panel.hasAttribute(HELD)).toBe(true);
  expect(inner.style.height).toBe('calc(100% + 200px)');
  expect(panel.scrollTop).toBe(200);
});

it('takes a change of its height the same way, to half the panel at most', () => {
  holdAbove(came);
  height = 260;
  for (const each of resized) each();
  expect(panel.scrollTop).toBe(260);
  // The reader scrolled some of the way to it.
  scrollTo(100);
  height = 220;
  for (const each of resized) each();
  expect(panel.scrollTop).toBe(60);
  height = 900;
  for (const each of resized) each();
  expect(inner.style.height).toBe('calc(100% + 300px)');
});

it('ends once the reader scrolls to the top, as it came before anything was there', () => {
  holdAbove(came);
  scrollTo(40);
  expect(panel.hasAttribute(HELD)).toBe(true);
  scrollTo(0);
  expect(panel.hasAttribute(HELD)).toBe(false);
  expect(inner.style.height).toBe('');
  expect(came.style.maxHeight).toBe('');
  expect(resized).toEqual([]);
});

it('ends as something in it takes focus, and as it goes', () => {
  holdAbove(came);
  came.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  expect(panel.hasAttribute(HELD)).toBe(false);
  expect(panel.scrollTop).toBe(0);
  const end = holdAbove(came);
  expect(panel.scrollTop).toBe(200);
  end();
  expect(panel.hasAttribute(HELD)).toBe(false);
  expect(panel.scrollTop).toBe(0);
});

it('holds nothing outside the left panel', () => {
  document.body.append(came);
  holdAbove(came)();
  expect(came.style.maxHeight).toBe('');
});
