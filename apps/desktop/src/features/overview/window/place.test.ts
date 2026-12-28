// @vitest-environment jsdom
// Where the reader is in an overview: by the block at the top of the screen, and how far down it
// starts, to put back whatever's above it has become.

import { afterEach, describe, expect, it } from 'vitest';

import { BLOCK_ATTRIBUTE } from '@lo/ui/overview';

import { placeIn, putAt } from './place.ts';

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

afterEach(() => {
  document.body.replaceChildren();
});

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
});
