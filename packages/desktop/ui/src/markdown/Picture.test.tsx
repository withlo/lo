// @vitest-environment jsdom
import type { Image, Tree } from '@lo/markdown';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

import { cleanUp, render } from '../../test/dom.ts';
import { FakeIntersectionObserver, place } from '../../test/figures.ts';
import { Markdown } from './index.ts';
import type { ImageSize } from './Picture.tsx';

const URL = 'https://github.com/user-attachments/assets/08c730b3-f0b0-4c7d-93a2-95f8d167d0d9';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
});

afterAll(() => vi.unstubAllGlobals());

afterEach(cleanUp);

/**
 * An image in a text that says `given` of it, which is `known` to be so big, or whose addresses each
 * are.
 */
function drawn(given: Partial<Image> = {}, known?: ImageSize | Record<string, ImageSize>) {
  const sizes = known === undefined || 'width' in known ? undefined : known;
  const tree: Tree = {
    blocks: [
      { kind: 'paragraph', children: [{ kind: 'image', url: URL, alt: 'a screenshot', ...given }] },
    ],
    notes: [],
    diagnostics: [],
  };
  const page = render(
    <Markdown
      tree={tree}
      images={(url) => `lo-image://post/tab/${encodeURIComponent(url)}`}
      sizes={{ of: (url) => (sizes ? sizes[url] : (known as ImageSize | undefined)) }}
    />,
  );
  const image = () => page.querySelector('img');
  /** How wide it's drawn, and the shape of its box, where it holds one. */
  const box = () => {
    const own = image()!;
    const { loWidth, loHeight } = own.dataset;
    const shape = loWidth === undefined ? undefined : `${loWidth} by ${loHeight}`;
    return [own.getAttribute('width'), shape ?? own.getAttribute('height')];
  };
  return {
    page,
    image,
    box,
    /** The image came, and is `width` by `height`. */
    loads: (width: number, height: number) => {
      const own = image()!;
      Object.defineProperties(own, {
        naturalWidth: { configurable: true, value: width },
        naturalHeight: { configurable: true, value: height },
      });
      act(() => void own.dispatchEvent(new Event('load')));
    },
    /** It couldn't be loaded, in a box `width` by `height` as it was drawn. */
    fails: (width: number, height: number) => {
      const own = image()!;
      own.getBoundingClientRect = () => new DOMRect(0, 0, width, height);
      act(() => void own.dispatchEvent(new Event('error')));
    },
    /** What's in its place is on the screen, or not. */
    onScreen: (is: boolean) => act(() => place(page.querySelector('img, .picture-left')!, is)),
  };
}

describe('Picture', () => {
  it('has the box it’s known to fill from the start, scaled to the width or height its text gives', () => {
    const last = { width: 400, height: 300 };
    expect(drawn({}, last).box()).toEqual(['400', '400 by 300']);
    expect(drawn({ width: '100' }, last).box()).toEqual(['100', '100 by 75']);
    expect(drawn({ height: '30' }, last).box()).toEqual(['40', '40 by 30']);
    // A share of the text's width, at its shape.
    expect(drawn({ width: '50%' }, last).box()).toEqual(['50%', '400 by 300']);
    // Both sides are the text's own.
    expect(drawn({ width: '10', height: '10' }, last).box()).toEqual(['10', '10']);
    expect(drawn().box()).toEqual([null, null]);
  });

  it('draws an image smaller than its box no larger than it is, unless its text says how large', () => {
    const last = { width: 853, height: 480 };
    expect(drawn({}, last).image()?.classList).toContain('object-scale-down');
    expect(drawn({ width: '100' }, last).image()?.classList).toContain('object-contain');
    expect(drawn({ height: '100' }, last).image()?.classList).toContain('object-contain');
  });

  it('keeps its box while it’s on screen, whatever size it turns out, and takes its own once it’s off', () => {
    const { box, loads, onScreen } = drawn({ width: '200' }, { width: 853, height: 480 });
    expect(box()).toEqual(['200', '200 by 112.54']);
    onScreen(true);
    loads(1_000, 2_000);
    onScreen(true);
    expect(box()).toEqual(['200', '200 by 112.54']);
    onScreen(false);
    expect(box()).toEqual(['200', '200 by 400']);
    onScreen(true);
    expect(box()).toEqual(['200', '200 by 400']);
  });

  it('has the box of the address it’s drawn from, not of another its text gives with it', () => {
    const dark = 'https://camo.githubusercontent.com/dark';
    const light = 'https://camo.githubusercontent.com/light';
    const sizes = {
      [URL]: { width: 400, height: 300 },
      [dark]: { width: 1, height: 1 },
      [light]: { width: 2, height: 2 },
    };
    const theme = { isDark: false };
    vi.stubGlobal('matchMedia', () => ({ matches: theme.isDark }));
    onTestFinished(() => vi.stubGlobal('matchMedia', undefined));
    expect(drawn({ dark, light }, sizes).box()).toEqual(['2', '2 by 2']);
    expect(drawn({ dark }, sizes).box()).toEqual(['400', '400 by 300']);
    theme.isDark = true;
    expect(drawn({ dark, light }, sizes).box()).toEqual(['1', '1 by 1']);
    expect(drawn({ light }, sizes).box()).toEqual(['400', '400 by 300']);
    // One the size of which isn't known takes its place as it comes, whatever is known of the rest.
    expect(drawn({ dark }, { [URL]: sizes[URL]! }).box()).toEqual([null, null]);
  });

  it('leaves its words in its box as it fails on screen, and in their own room once it’s off', () => {
    const { page, image, fails, onScreen } = drawn({}, { width: 400, height: 300 });
    onScreen(true);
    fails(400, 300);
    const left = page.querySelector('.picture-left');
    expect(image()).toBeNull();
    expect(left?.textContent).toBe('a screenshot');
    expect([left?.getAttribute('data-lo-width'), left?.getAttribute('data-lo-height')]).toEqual([
      '400',
      '300',
    ]);
    onScreen(true);
    expect(page.querySelector('.picture-left')).toBe(left);
    onScreen(false);
    expect(page.querySelector('.picture-left')).toBeNull();
    expect(page.querySelector('a')?.textContent).toBe('a screenshot');
    // Once the network is back, it's tried again in the box it had.
    act(() => void window.dispatchEvent(new Event('online')));
    expect(image()?.dataset.loHeight).toBe('300');
  });

  it('leaves its words alone for one no taller than a line, as a badge is', () => {
    const { page, fails } = drawn();
    fails(90, 20);
    expect(page.querySelector('.picture-left')).toBeNull();
    expect(page.querySelector('a')?.textContent).toBe('a screenshot');
  });
});
