// @vitest-environment jsdom
// What keeps an overview where it is on the page as its box moves: until the reader first scrolls
// or jumps, the document's top stays at the box's top, banners and all; after, a banner over it
// coming or going leaves every line where it was, by the scroll, or at the very top by room above
// the article; what's above the block being read changing size leaves it where it is, by the
// scroll, and so does what comes to be held, at once; a scroll the reader asks for moves it. And what keeps a block from moving what's on
// screen as its contents change size: it takes their height unseen, off screen, past the screen's
// bottom edge, above its top with the scroll taking the change, and with nothing under it; wholly
// on screen with more under it, contents grown taller are cut off until the reader asks to see
// them whole, its width changes, taking their height moves nothing, or something in them is shown
// in the part cut off, which also keeps contents that grow past it as it's shown from being cut;
// what the reader changes in them, by a key or the pointer, it takes, uncut and leaving no room;
// and contents made of rows are cut between two of them.

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { FakeIntersectionObserver, FakeResizeObserver, resize } from '../../test/figures.ts';
import { KEY_EVENT } from '../commands/index.ts';
import { askToShow } from '../reveal.ts';
import { holdHeight, holdPlace, holdUnder } from './hold.ts';

/**
 * A scroller as a browser lays it out: its box's top on the page and its height, and as much to
 * scroll as `content` is tall, which the room above adds to.
 */
function scrollerOf(content: number) {
  const element = document.createElement('div');
  const box = { top: 100, height: 400 };
  let scrollTop = 0;
  const room = () => Number.parseFloat(element.style.paddingTop || '0');
  const end = () => Math.max(0, content + room() - box.height);
  Object.defineProperties(element, {
    scrollTop: {
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = Math.round(Math.min(end(), Math.max(0, value)));
      },
    },
    clientHeight: { get: () => box.height },
    scrollHeight: { get: () => content + room() },
    getBoundingClientRect: {
      value: () => new DOMRect(0, box.top, 600, box.height),
    },
  });
  return {
    element,
    /** Where the content's first line is on the page. */
    first: () => box.top + room() - scrollTop,
    /**
     * A banner `height` pixels tall comes over the box, or goes when negative. Unless `told`, the
     * resize observers hear of it only at the next {@link resize}, as a browser tells them once it
     * has run the frame's animation callbacks.
     */
    banner(height: number, told = true) {
      box.top += height;
      box.height -= height;
      scrollTop = Math.min(scrollTop, end());
      if (told) resize(element);
    },
    /** The reader scrolls to `to`. */
    scroll(to: number) {
      element.scrollTop = to;
      element.dispatchEvent(new Event('scroll'));
    },
  };
}

/** The window's animation frames, run when a test says: `run` runs the next one's callbacks. */
function framesOf() {
  let waiting: FrameRequestCallback[] = [];
  const spy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    waiting.push(callback);
    return waiting.length;
  });
  onTestFinished(() => spy.mockRestore());
  return {
    run() {
      const now = waiting;
      waiting = [];
      for (const callback of now) callback(performance.now());
    },
  };
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('an overview’s place on the page', () => {
  it('is its top until the reader first scrolls or jumps, banners and all', () => {
    const view = scrollerOf(3000);
    holdPlace(view.element);
    // A banner over the box moves the document down with it, its top still in sight.
    view.banner(60);
    expect(view.element.scrollTop).toBe(0);
    expect(view.first()).toBe(160);
    // The banner going leaves the document where it is, by room above it, which the next banner
    // takes back.
    view.banner(-60);
    expect(view.element.scrollTop).toBe(0);
    expect(view.element.style.paddingTop).toBe('60px');
    expect(view.first()).toBe(160);
    view.banner(40);
    expect(view.element.style.paddingTop).toBe('20px');
    expect(view.first()).toBe(160);
    view.banner(40);
    expect(view.element.scrollTop).toBe(0);
    expect(view.element.style.paddingTop).toBe('');
    expect(view.first()).toBe(180);
  });

  it('starts where it’s first seen: a banner that goes before that frame leaves no room above', () => {
    const frames = framesOf();
    const view = scrollerOf(3000);
    holdPlace(view.element);
    // The banner goes after the hold starts, before the frame the document is first seen in, which
    // tells of the box's new size only after its animation callbacks.
    view.banner(-60, false);
    frames.run();
    resize(view.element);
    expect(view.element.style.paddingTop).toBe('');
    expect(view.first()).toBe(40);
    // From there, a banner going leaves the document where it was seen.
    view.banner(30);
    view.banner(-30);
    expect(view.element.style.paddingTop).toBe('30px');
    expect(view.first()).toBe(70);
  });

  it('keeps the top in view as what comes in at the top grows, until the reader scrolls', () => {
    const page = articleOf([300, 100, 400]);
    holdPlace(page.scroller);
    // A banner comes in over the first block: the scroll stays at the top.
    page.change(1, 160);
    page.grow(360);
    expect(page.scroller.scrollTop).toBe(0);
    // A jump, as `]b` or a link makes, starts holding the place from where it lands.
    page.scroll(400);
    const landed = page.top(2);
    page.change(1, 100);
    expect(page.top(2)).toBe(landed);
    expect(page.scroller.scrollTop).toBe(340);
  });

  it('is what’s under something that comes to be held, even before the reader scrolls, with room at the end of a short one', () => {
    const page = articleOf([0, 40, 900]);
    holdPlace(page.scroller);
    expect(page.top(2)).toBe(40);
    holdUnder(page.comesIn(1, 46));
    expect(page.top(2)).toBe(40);
    expect(page.scroller.scrollTop).toBe(46);
    // Told of the new height after, it moves no more.
    resize(page.scroller.firstElementChild!);
    expect(page.scroller.scrollTop).toBe(46);

    const short = articleOf([0, 40, 100]);
    holdPlace(short.scroller);
    holdUnder(short.comesIn(1, 46));
    expect(short.top(2)).toBe(40);
    expect(short.scroller.scrollTop).toBe(46);
    // It’s the reader’s to scroll up to, and the room goes.
    short.scroll(0);
    expect(short.top(2)).toBe(86);
    expect(short.scroller.style.paddingBottom).toBe('');
  });

  it('stays as a banner comes and goes, by the scroll', () => {
    const view = scrollerOf(3000);
    holdPlace(view.element);
    view.scroll(800);
    const before = view.first();
    view.banner(60);
    expect(view.first()).toBe(before);
    view.banner(-60);
    expect(view.first()).toBe(before);
    expect(view.element.style.paddingTop).toBe('');
  });

  it('keeps the first block that starts on screen where it is as what’s above it changes size', () => {
    const page = articleOf([300, 100, 400]);
    holdPlace(page.scroller);
    page.scroll(320);
    expect(page.top(2)).toBe(80);
    // The block it straddles the screen's top with, and the one above, change size.
    page.change(1, 160);
    expect(page.top(2)).toBe(80);
    page.change(1, 40);
    expect(page.top(2)).toBe(80);
    // Under it, nothing moves it.
    page.change(2, 600);
    expect(page.top(2)).toBe(80);
    expect(page.scroller.scrollTop).toBe(260);
  });

  it('keeps a glossary’s first row that starts on screen where it is as one under it expands', () => {
    const page = articleOf([200, 300, 600]);
    // Three rows of the second block, a glossary whose top is off screen, with the notes after it.
    const rows = glossaryRows(page, 1, [100, 100, 100]);
    holdPlace(page.scroller);
    page.scroll(250);
    expect(rows.top(1)).toBe(50);
    rows.expand(1, 180);
    expect(rows.top(1)).toBe(50);
    expect(page.scroller.scrollTop).toBe(250);
    // The one it goes on from above the screen's top keeps those under it where they are.
    rows.expand(0, 140);
    expect(rows.top(1)).toBe(50);
    expect(page.scroller.scrollTop).toBe(290);
  });

  it('keeps the block being read where it is as what’s above it gets shorter near the end, the scroll never pulled back to it', () => {
    const page = articleOf([300, 100, 400]);
    holdPlace(page.scroller);
    page.scroll(380);
    expect(page.top(2)).toBe(20);
    // The browser pulls the scroll back to the closer end: that isn't the reader's.
    page.change(1, 40);
    expect(page.pulls()).toBe(1);
    expect(page.top(2)).toBe(20);
    expect(page.scroller.scrollTop).toBe(320);
  });

  it.each([
    ['the wheel', () => new WheelEvent('wheel')],
    ['a key, as the key listener tells of it', () => new Event(KEY_EVENT)],
  ])(
    'takes a scroll the browser makes as what changes size as the reader’s once it follows their input: %s',
    (_, input) => {
      const page = articleOf([300, 100, 400]);
      holdPlace(page.scroller);
      page.scroll(380);
      window.dispatchEvent(input());
      page.change(1, 40);
      expect(page.scroller.scrollTop).toBe(340);
    },
  );

  it('stays at the very top, by room above the article, which a banner coming takes away', () => {
    const view = scrollerOf(3000);
    holdPlace(view.element);
    view.banner(60);
    view.scroll(20);
    const before = view.first();
    view.banner(-60);
    expect(view.first()).toBe(before);
    expect(view.element.style.paddingTop).toBe('40px');
    view.banner(60);
    expect(view.first()).toBe(before);
    expect(view.element.style.paddingTop).toBe('');
  });

  it('moves as the reader scrolls, and stays where they left it', () => {
    const view = scrollerOf(3000);
    holdPlace(view.element);
    view.scroll(300);
    view.scroll(500);
    const before = view.first();
    view.banner(60);
    expect(view.first()).toBe(before);
  });

  it('is let go once stopped, room above and all', () => {
    const view = scrollerOf(3000);
    const stop = holdPlace(view.element);
    view.scroll(60);
    view.banner(60);
    view.scroll(0);
    view.banner(-60);
    expect(view.element.style.paddingTop).toBe('60px');
    stop();
    expect(view.element.style.paddingTop).toBe('');
    const before = view.first();
    view.banner(60);
    expect(view.first()).toBe(before + 60);
  });
});

/**
 * A block in a scroller 400 pixels tall, whose content is `end` pixels tall: its top on the page,
 * its width and its contents' height, which a test changes, and the box's own height, as the block
 * holds it.
 */
function blockOf(contents: number, place: { top?: number; end?: number } = {}) {
  const scroller = document.createElement('div');
  const box = document.createElement('div');
  const inner = document.createElement('div');
  box.append(inner);
  scroller.append(box);
  const at = { top: place.top ?? 100, width: 600, contents };
  const scrolled: number[] = [];
  const height = () => Number.parseFloat(box.style.height || `${at.contents}`);
  Object.defineProperties(scroller, {
    clientHeight: { get: () => 400 },
    scrollHeight: { get: () => place.end ?? 2000 },
    scrollTop: {
      get: () => 0,
      set: (to: number) => {
        scrolled.push(to);
      },
    },
    getBoundingClientRect: { value: () => new DOMRect(0, 0, 600, 400) },
  });
  Object.defineProperty(box, 'getBoundingClientRect', {
    value: () => new DOMRect(0, at.top, at.width, height()),
  });
  Object.defineProperty(inner, 'getBoundingClientRect', {
    value: () => new DOMRect(0, at.top, at.width, at.contents),
  });
  const cuts: boolean[] = [];
  const held = holdHeight(box, inner, scroller, (cut) => cuts.push(cut));
  onTestFinished(() => held.stop());
  return {
    box,
    inner,
    held,
    cuts,
    height,
    scrolled,
    /** The contents grow or shrink to `to`. */
    grow(to: number) {
      at.contents = to;
      resize(inner);
    },
    /** The block goes to `top` on the page. */
    scroll(top: number) {
      at.top = top;
      const seen = top < 400 && top + height() > 0;
      for (const observer of FakeIntersectionObserver.all.slice()) {
        if (observer.targets.includes(box)) observer.tell(box, seen);
      }
    },
    /** The window makes the block `width` wide. */
    widen(width: number) {
      at.width = width;
      resize(box);
    },
  };
}

/**
 * An overview's article in a scroller 400 pixels tall, its blocks `heights` tall, one under the
 * other: the first a block whose height is held, around its contents, which a test changes.
 */
function articleOf(heights: number[]) {
  const scroller = document.createElement('div');
  const article = document.createElement('article');
  const blocks = heights.map(() => document.createElement('div'));
  const held = blocks[0]!;
  const inner = document.createElement('div');
  held.append(inner);
  article.append(...blocks);
  scroller.append(article);
  document.body.append(scroller);
  onTestFinished(() => scroller.remove());
  let contents = heights[0] ?? 0;
  let scrollTop = 0;
  /** What came into blocks, and how tall each is. */
  const came = new Map<number, { child: HTMLElement; height: number }>();
  const cameIn = (index: number) => {
    const one = came.get(index);
    return one && one.child.style.display !== 'none' ? one.height : 0;
  };
  const heightOf = (index: number) =>
    index === 0
      ? Number.parseFloat(held.style.height || `${contents}`)
      : (heights[index] ?? 0) + cameIn(index);
  /** How tall the content is, with the room at its end. */
  const total = () =>
    heights.reduce((sum, _, index) => sum + heightOf(index), 0) +
    Number.parseFloat(scroller.style.paddingBottom || '0');
  /** How many times the scroll was pulled back to the end. */
  let pulls = 0;
  /** The scroll, pulled back to the end when the content got shorter, as a browser pulls it. */
  // The scroll goes by whole pixels, as a browser's does on a screen of one pixel to the point.
  const scrolled = () => {
    const end = Math.max(0, total() - 400);
    if (scrollTop > end) {
      pulls += 1;
      scrollTop = end;
    }
    return scrollTop;
  };
  const top = (index: number) => {
    let at = -scrolled();
    for (let before = 0; before < index; before++) at += heightOf(before);
    return at;
  };
  Object.defineProperties(scroller, {
    clientHeight: { get: () => 400 },
    scrollHeight: { get: () => Math.max(400, total()) },
    scrollTop: {
      get: scrolled,
      set: (to: number) => {
        scrollTop = Math.round(Math.min(Math.max(0, total() - 400), Math.max(0, to)));
      },
    },
    getBoundingClientRect: { value: () => new DOMRect(0, 0, 600, 400) },
  });
  blocks.forEach((block, index) => {
    Object.defineProperty(block, 'getBoundingClientRect', {
      value: () => new DOMRect(0, top(index), 600, heightOf(index)),
    });
  });
  Object.defineProperty(inner, 'getBoundingClientRect', {
    value: () => new DOMRect(0, top(0), 600, contents),
  });
  return {
    scroller,
    held,
    inner,
    top,
    block: (index: number) => blocks[index]!,
    pulls: () => pulls,
    /** The reader scrolls to `to`. */
    scroll(to: number) {
      scroller.scrollTop = to;
      scroller.dispatchEvent(new Event('scroll'));
    },
    /** The held block's contents grow or shrink to `to`. */
    grow(to: number) {
      contents = to;
      resize(inner);
    },
    /** Something `height` tall comes into block `index`, not the held one, which is given. */
    comesIn(index: number, height: number): Element {
      const block = blocks[index]!;
      const child = document.createElement('div');
      block.append(child);
      came.set(index, { child, height });
      return block;
    },
    /** Block `index`, not the held one, becomes `to` tall, as text does as its face loads. */
    change(index: number, to: number) {
      heights[index] = to;
      resize(article);
    },
  };
}

/** Rows of a glossary, `heights` tall, in block `index` of `page`, as tall as they are together. */
function glossaryRows(page: ReturnType<typeof articleOf>, index: number, heights: number[]) {
  const glossary = document.createElement('div');
  glossary.className = 'lo-glossary';
  const top = (row: number) =>
    page.top(index) + heights.slice(0, row).reduce((sum, height) => sum + height, 0);
  heights.forEach((_, row) => {
    const element = document.createElement('div');
    element.setAttribute('data-lo-term-row', '');
    Object.defineProperty(element, 'getBoundingClientRect', {
      value: () => new DOMRect(0, top(row), 600, heights[row]),
    });
    glossary.append(element);
  });
  page.block(index).append(glossary);
  return {
    top,
    /** Row `row` becomes `to` tall, and the glossary with it. */
    expand(row: number, to: number) {
      heights[row] = to;
      page.change(
        index,
        heights.reduce((sum, height) => sum + height, 0),
      );
    },
  };
}

describe('a block’s height', () => {
  it('stays as its contents grow wholly on screen with more under it, cut off, until it’s off screen', () => {
    const block = blockOf(100);
    expect(block.height()).toBe(100);
    block.grow(300);
    expect(block.height()).toBe(100);
    expect(block.cuts).toEqual([true]);
    block.scroll(-500);
    expect(block.height()).toBe(300);
    expect(block.cuts).toEqual([true, false]);
  });

  it('leaves room under contents that shrink wholly on screen, uncut, until it’s off screen', () => {
    const block = blockOf(300);
    block.grow(100);
    expect(block.height()).toBe(300);
    expect(block.cuts).toEqual([]);
    block.scroll(900);
    expect(block.height()).toBe(100);
  });

  it('takes its contents’ height at once while it can’t be seen, as before the overview is shown', () => {
    const block = blockOf(100);
    let seen = false;
    Object.defineProperty(block.box, 'checkVisibility', { value: () => seen });
    block.grow(150);
    expect(block.height()).toBe(150);
    seen = true;
    block.grow(250);
    expect(block.height()).toBe(150);
    expect(block.cuts).toEqual([true]);
  });

  it('takes its contents’ height off screen at once', () => {
    const block = blockOf(100, { top: 900 });
    block.grow(300);
    expect(block.height()).toBe(300);
    expect(block.cuts).toEqual([]);
  });

  it('grows on past the screen’s bottom edge, which moves only what’s under it', () => {
    const block = blockOf(100, { top: 320 });
    block.grow(300);
    expect(block.height()).toBe(300);
    // It shrinks while it stays past the edge, but not so that what's under it comes on screen.
    block.grow(200);
    expect(block.height()).toBe(200);
    block.grow(40);
    expect(block.height()).toBe(200);
    expect(block.cuts).toEqual([]);
  });

  it('is cut where growing would take it past the edge from above it', () => {
    const block = blockOf(100, { top: 250 });
    block.grow(300);
    expect(block.height()).toBe(100);
    expect(block.cuts).toEqual([true]);
  });

  it('grows above the screen’s top, the scroll taking the change so what’s under it stays', () => {
    const page = articleOf([300, 100, 400]);
    holdPlace(page.scroller);
    // The reader scrolls the block's top off screen: the paragraph under it is what they read.
    page.scroll(250);
    expect(page.top(1)).toBe(50);
    const cuts: boolean[] = [];
    const held = holdHeight(page.held, page.inner, page.scroller, (cut) => cuts.push(cut));
    onTestFinished(() => held.stop());
    page.grow(380);
    expect(page.top(1)).toBe(50);
    expect(page.scroller.scrollTop).toBe(330);
    expect(cuts).toEqual([]);
  });

  it('keeps the block being read within half a pixel of its place as what’s above it changes by fractions, the scroll going by whole pixels', () => {
    const page = articleOf([300, 100, 400, 400]);
    holdPlace(page.scroller);
    page.scroll(350);
    expect(page.top(2)).toBe(50);
    for (const to of [124.6, 149.2, 173.8, 149.2, 124.6]) {
      page.change(1, to);
      expect(Math.abs(page.top(2) - 50)).toBeLessThanOrEqual(0.5);
    }
  });

  it('gets shorter above the screen at the end with room there first, which goes once it’s off screen', () => {
    const page = articleOf([300, 100, 400]);
    holdPlace(page.scroller);
    page.scroll(400);
    expect(page.top(2)).toBe(0);
    const held = holdHeight(page.held, page.inner, page.scroller, () => {});
    onTestFinished(() => held.stop());
    page.grow(100);
    expect(page.top(2)).toBe(0);
    expect(page.scroller.scrollTop).toBe(200);
    expect(page.pulls()).toBe(0);
    // A pixel at most stays, in case the page's end is a fraction from where it's read to be.
    expect(Number.parseFloat(page.scroller.style.paddingBottom || '0')).toBeLessThanOrEqual(1);
    page.scroll(150);
    expect(page.scroller.style.paddingBottom).toBe('');
  });

  it('grows when nothing is under it on screen', () => {
    const block = blockOf(100, { end: 200 });
    block.grow(300);
    expect(block.height()).toBe(300);
    expect(block.cuts).toEqual([]);
  });

  it('shows its contents whole when the reader asks, or the window changes its width', () => {
    const block = blockOf(100, { top: 50 });
    block.grow(200);
    block.held.release();
    expect(block.height()).toBe(200);
    expect(block.cuts).toEqual([true, false]);
    block.grow(300);
    // Its own height changing isn't its width.
    resize(block.box);
    expect(block.height()).toBe(200);
    block.widen(500);
    expect(block.height()).toBe(300);
  });

  it('shows its contents whole at once as something in them is shown in the part cut off', () => {
    // Its foot is at 150 on the page, where its contents are cut off.
    const block = blockOf(100, { top: 50 });
    block.grow(300);
    expect(block.cuts).toEqual([true]);
    // The cursor on a line in view, or something no longer drawn: it stays cut.
    askToShow(block.inner, () => ({ top: 120, bottom: 140 }));
    askToShow(block.inner, () => undefined);
    expect(block.height()).toBe(100);
    // A line that goes on past its foot, as one the cursor came to or a thread opens on: whole
    // before anything opens there.
    askToShow(block.inner, () => ({ top: 140, bottom: 160 }));
    expect(block.height()).toBe(300);
    expect(block.cuts).toEqual([true, false]);
    // Nothing else changed: grown on screen again, it's cut again.
    block.grow(400);
    expect(block.height()).toBe(300);
    expect(block.cuts).toEqual([true, false, true]);
  });

  it('takes contents that grow past what was shown in them in the last two frames, uncut', () => {
    const frames = framesOf();
    const block = blockOf(100, { top: 50 });
    // A box opens on a line as the block's code comes, and the contents grow past its foot with it.
    askToShow(block.inner, () => ({ top: 130, bottom: 220 }));
    frames.run();
    block.grow(300);
    expect(block.height()).toBe(300);
    expect(block.cuts).toEqual([]);
    // Grown past it, with nothing shown there, it's cut as before.
    block.grow(400);
    expect(block.height()).toBe(300);
    expect(block.cuts).toEqual([true]);
  });

  it.each([
    ['a key', () => new KeyboardEvent('keydown', { key: 'c' })],
    ['the pointer', () => new Event('pointerdown')],
  ])('takes what the reader changes in it, uncut and leaving no room: %s', (_, input) => {
    const frames = framesOf();
    const block = blockOf(100, { top: 50 });
    // Shown well inside its foot, at 150, with nobody's input: what it pushes down is cut off.
    askToShow(block.inner, () => ({ top: 90, bottom: 130 }));
    frames.run();
    block.grow(200);
    expect(block.height()).toBe(100);
    expect(block.cuts).toEqual([true]);
    block.held.release();
    expect(block.cuts).toEqual([true, false]);
    // A box the reader opens on a line makes room for itself, as in the diff.
    window.dispatchEvent(input());
    askToShow(block.inner, () => ({ top: 90, bottom: 130 }));
    frames.run();
    block.grow(300);
    expect(block.height()).toBe(300);
    // Typed in, with focus in it, it grows; closed, it leaves no room.
    const field = document.createElement('input');
    block.inner.append(field);
    document.body.append(block.box);
    onTestFinished(() => block.box.remove());
    field.focus();
    frames.run();
    frames.run();
    window.dispatchEvent(input());
    block.grow(340);
    expect(block.height()).toBe(340);
    window.dispatchEvent(input());
    block.grow(200);
    expect(block.height()).toBe(200);
    expect(block.cuts).toEqual([true, false]);
  });

  it('holds what changes after the reader’s input elsewhere, with nothing of theirs in it', () => {
    const block = blockOf(100, { top: 50 });
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }));
    block.grow(200);
    expect(block.height()).toBe(100);
    expect(block.cuts).toEqual([true]);
  });

  it('cuts contents made of rows at the edge between two, never through one', () => {
    const block = blockOf(100, { top: 50 });
    // Rows 40 tall from the block's top, at 50: its foot, at 150, falls in the third.
    const rows = document.createElement('div');
    rows.setAttribute('data-lo-rows', '');
    const tops = [50, 90, 130, 170];
    for (const [index] of tops.entries()) {
      const row = document.createElement('div');
      Object.defineProperty(row, 'getBoundingClientRect', {
        value: () => new DOMRect(0, tops[index], 600, 40),
      });
      rows.append(row);
    }
    block.inner.append(rows);
    block.grow(200);
    expect(block.cuts).toEqual([true]);
    // Once its row of its own is drawn, what's shown ends at the third row's top.
    block.held.edge();
    expect(block.box.style.maxHeight).toBe('80px');
    // Grown again, still cut, it's read again: a foot between two rows cuts none.
    tops.splice(0, tops.length, 50, 110, 150, 190);
    block.grow(240);
    expect(block.box.style.maxHeight).toBe('');
    tops.splice(0, tops.length, 50, 90, 130, 170);
    block.grow(260);
    expect(block.box.style.maxHeight).toBe('80px');
    // Shown whole, nothing's cut.
    block.held.release();
    expect(block.cuts).toEqual([true, false]);
    expect(block.box.style.maxHeight).toBe('');
  });

  it('cuts a row whose line wraps between two of its lines of text', () => {
    const block = blockOf(100, { top: 50 });
    const rows = document.createElement('div');
    rows.setAttribute('data-lo-rows', '');
    const wrapped = document.createElement('div');
    Object.defineProperty(wrapped, 'getBoundingClientRect', {
      value: () => new DOMRect(0, 50, 600, 120),
    });
    rows.append(wrapped);
    block.inner.append(rows);
    // Its text's lines, 30 tall, as the page lays them out: the foot, at 150, cuts the fourth.
    const lines = [50, 80, 110, 140].map((top) => new DOMRect(0, top, 600, 30));
    const range = document.createRange();
    Object.defineProperty(range, 'getClientRects', {
      value: () => (range.startContainer === wrapped ? lines : []),
    });
    const made = vi.spyOn(document, 'createRange').mockReturnValue(range);
    onTestFinished(() => made.mockRestore());
    block.grow(200);
    block.held.edge();
    expect(block.box.style.maxHeight).toBe('90px');
    // A foot between two of its lines cuts none.
    lines.splice(0, lines.length, new DOMRect(0, 50, 600, 100), new DOMRect(0, 150, 600, 20));
    block.held.edge();
    expect(block.box.style.maxHeight).toBe('');
  });

  it('forgets what was shown in it two frames on', () => {
    const frames = framesOf();
    const block = blockOf(100, { top: 50 });
    askToShow(block.inner, () => ({ top: 130, bottom: 220 }));
    frames.run();
    frames.run();
    block.grow(300);
    expect(block.height()).toBe(100);
    expect(block.cuts).toEqual([true]);
  });

  it('is let go once stopped', () => {
    const block = blockOf(100);
    block.held.stop();
    expect(block.box.style.height).toBe('');
    // What's shown in it no longer reaches it.
    askToShow(block.inner, () => ({ top: 150, bottom: 300 }));
    expect(block.cuts).toEqual([]);
    expect(block.box.style.height).toBe('');
    const watching = [...FakeResizeObserver.all, ...FakeIntersectionObserver.all].filter(
      (observer) => observer.targets.some((target) => block.box.contains(target)),
    );
    expect(watching).toEqual([]);
  });
});
