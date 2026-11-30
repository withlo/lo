// @vitest-environment jsdom
// What comes above what the left panel shows, taken by the panel's scroll: with the layout jsdom
// lacks, a panel 600 tall whose one box holds what came over what was there.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { holdAbove, holdRows, LEFT_SCROLL } from './heldAbove.ts';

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

it('ends once a press in it is a click, so what was pressed stays under the pointer', async () => {
  const at: number[] = [];
  came.addEventListener('click', () => at.push(panel.scrollTop));
  holdAbove(came);
  came.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
  came.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  came.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  expect(panel.scrollTop).toBe(200);
  for (const type of ['pointerup', 'mouseup', 'click']) {
    came.dispatchEvent(new MouseEvent(type, { bubbles: true }));
  }
  expect(at).toEqual([200]);
  await vi.waitFor(() => expect(panel.hasAttribute(HELD)).toBe(false));
  expect(panel.scrollTop).toBe(0);
});

it('goes on after a press that gives nothing there focus', async () => {
  holdAbove(came);
  came.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
  came.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(panel.hasAttribute(HELD)).toBe(true);
  // A key there ends it, as focus given by one does.
  came.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }));
  expect(panel.hasAttribute(HELD)).toBe(false);
});

it('says when it’s over', () => {
  const ended = vi.fn<() => void>();
  holdAbove(came, ended);
  scrollTo(40);
  expect(ended).not.toHaveBeenCalled();
  scrollTo(0);
  expect(ended).toHaveBeenCalledOnce();
});

it('holds nothing outside the left panel', () => {
  document.body.append(came);
  holdAbove(came)();
  expect(came.style.maxHeight).toBe('');
});

describe('rows that come at the top of what’s there', () => {
  let ended: ReturnType<typeof vi.fn<() => void>>;
  let rows: HTMLElement;

  /** Puts `came`'s rows in a scroller of their own. */
  function draw(): void {
    rows = document.createElement('div');
    came.replaceChildren(rows);
  }

  /** Holds them as `by` came at the top. */
  function grown(by: number) {
    const held = holdRows(came, 200, () => rows, ended);
    held.grew(by);
    return held;
  }

  /** The reader scrolls the rows to `top`. */
  function rowsTo(top: number): void {
    rows.scrollTop = top;
    rows.dispatchEvent(new Event('scroll'));
  }

  beforeEach(() => {
    ended = vi.fn<() => void>();
    draw();
  });

  it('come in their scroller, which the panel doesn’t grow or scroll for', () => {
    grown(28);
    expect(rows.scrollTop).toBe(28);
    expect(came.style.maxHeight).toBe('min(200px, 50%)');
    expect(panel.scrollTop).toBe(0);
    expect(inner.style.height).toBe('');
  });

  it('come on from where the rows are, more than once', () => {
    rows.scrollTop = 10;
    const held = grown(28);
    expect(rows.scrollTop).toBe(38);
    held.grew(20);
    expect(rows.scrollTop).toBe(58);
  });

  it('stay out of sight in a scroller that takes the first one’s place, until it’s settled', () => {
    const held = grown(28);
    draw();
    held.keep(false);
    expect(rows.scrollTop).toBe(28);
    // It brings the layer on screen into view as it's drawn.
    rows.scrollTop = 0;
    held.keep(true);
    expect(rows.scrollTop).toBe(28);
    // What scrolls it later is left alone.
    rows.scrollTop = 15;
    held.keep(false);
    held.keep(true);
    expect(rows.scrollTop).toBe(15);
    rowsTo(0);
    expect(ended).toHaveBeenCalledOnce();
  });

  it('take their room once the reader scrolls to them, or goes there', () => {
    grown(28);
    rowsTo(5);
    expect(ended).not.toHaveBeenCalled();
    rowsTo(0);
    expect(ended).toHaveBeenCalledOnce();
    expect(came.style.maxHeight).toBe('');
    grown(28);
    came.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(ended).toHaveBeenCalledTimes(2);
    expect(came.style.maxHeight).toBe('');
    grown(28).end();
    expect(ended).toHaveBeenCalledTimes(3);
    expect(came.style.maxHeight).toBe('');
  });
});
