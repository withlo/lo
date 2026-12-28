// @vitest-environment jsdom
// Where the reader is in an overview: by the block at the top of the screen, and how far down it
// starts, to put back whatever's above it has become; and when it's kept.

import { act, createElement, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { BLOCK_ATTRIBUTE } from '@lo/ui/overview';

import { placeIn, places, putAt, useKeptPlace } from './place.ts';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

/** Gives `element` a fixed box on screen, from `top`, `height` tall. */
function at(element: Element, top: number, height: number): void {
  element.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: top, width: 100, height });
}

/**
 * An overview scrolled `scrollTop` down, the top of its screen 40 pixels down the page, whose blocks
 * are 100 tall and start at `tops`: the first is its title, which has no number.
 */
function overview(tops: number[], scrollTop = 200): HTMLElement {
  const scroller = document.createElement('div');
  at(scroller, 40, 300);
  scroller.scrollTop = scrollTop;
  const article = document.createElement('div');
  article.className = 'lo-ov__article';
  for (const [index, top] of tops.entries()) {
    const block = document.createElement('p');
    if (index > 0) block.setAttribute(BLOCK_ATTRIBUTE, String(index));
    at(block, top, 100);
    article.append(block);
  }
  scroller.append(article);
  document.body.append(scroller);
  return scroller;
}

/** Overview `of`, seen in tab `t1`: its first numbered block starts `top` down the page. */
function Overview({ of, top }: { of: string; top: number }) {
  const box = useRef<HTMLDivElement>(null);
  useKeptPlace('t1', of, box, true);
  const block = createElement('p', { [BLOCK_ATTRIBUTE]: '1', 'data-top': top });
  const article = createElement('div', { className: 'lo-ov__article' }, block);
  return createElement('div', { ref: box }, createElement('div', { className: 'lo-ov' }, article));
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

/** The second block of `scroller`, 100 pixels up: a picture, `tall`, and words under it. */
function drawPicture(scroller: HTMLElement, tall: number): void {
  const block = scroller.querySelector(`[${BLOCK_ATTRIBUTE}="1"]`)!;
  block.innerHTML = '<img><blockquote></blockquote>';
  at(block, -100, tall + 60);
  at(block.firstElementChild!, -100, tall);
  at(block.lastElementChild!, tall - 100, 60);
}

describe('where the reader is in an overview', () => {
  it('is the first of its blocks that ends on screen, or the last where they’re all above it', () => {
    expect(placeIn(overview([-160, -60, 40, 140]), 'one')).toEqual({ of: 'one', block: 2, top: 0 });
    expect(placeIn(overview([-120, -20, 80]), 'one')).toEqual({ of: 'one', block: 1, top: -60 });
    expect(placeIn(overview([-300, -200]), 'one')).toEqual({ of: 'one', block: 1, top: -240 });
  });

  it('is none at its very top, or with nothing numbered in it', () => {
    expect(placeIn(overview([40, 140], 0), 'one')).toBeUndefined();
    expect(placeIn(overview([-20]), 'one')).toBeUndefined();
  });

  it('is put back by its block, as far down as that is now', () => {
    const scroller = overview([-120, -20, 380]);
    putAt(scroller, { of: 'one', block: 2, top: -10 });
    expect(scroller.scrollTop).toBe(200 + 350);
    // A block that isn't there, as one in a section folded since, moves nothing.
    putAt(scroller, { of: 'one', block: 7, top: 0 });
    expect(scroller.scrollTop).toBe(550);
  });

  it('is put back by the part of its block at the top, as a picture above it is another height', () => {
    const scroller = overview([-200, -100, 300]);
    drawPicture(scroller, 120);
    const place = placeIn(scroller, 'one')!;
    drawPicture(scroller, 320);
    putAt(scroller, place);
    expect(scroller.scrollTop).toBe(200 + 200);
  });

  it('is kept in a newer one that comes in its place, as that is on screen', () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      return DOMRect.fromRect({ y: Number(this.getAttribute('data-top') ?? 0), height: 100 });
    });
    const host = document.createElement('div');
    const root = createRoot(host);
    act(() => root.render(createElement(Overview, { of: 'one', top: -30 })));
    host.querySelector('.lo-ov')!.scrollTop = 200;
    act(() => root.render(createElement(Overview, { of: 'two', top: -70 })));
    expect(places.get('t1')).toEqual({ of: 'two', block: 1, top: -70 });
    act(() => root.unmount());
    expect(places.get('t1')).toEqual({ of: 'two', block: 1, top: -70 });
  });
});
