// @vitest-environment jsdom
// Where the reader is in a timeline, kept as what main sent goes on screen: the box at its end only
// while they write in it or the list is at its end, else the keyboard's row on screen, else the
// first row on screen, else the box; the part of a post it's left at; whether what comes would move
// anything there; and which rows they've seen.

import { afterEach, describe, expect, it, onTestFinished } from 'vitest';

import { changesOf } from './news.ts';
import {
  endsAbove,
  keepPlace,
  movesNothing,
  openAt,
  placeLeft,
  readingPlace,
  seenIn,
} from './place.ts';
import type { Row } from './rows.ts';

/** Gives `element` a fixed box on screen, from `top`, `height` tall. */
function at(element: Element, top: number, height: number): void {
  element.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: top, width: 100, height });
}

/**
 * A timeline 300 pixels tall on screen, scrolled to `scrollTop` of `scrollHeight`, holding rows
 * `keys` at the tops `tops`, 100 tall each, and the box at its end at `box`.
 */
function timeline(tops: Record<string, number>, box: number, scrollTop = 0, scrollHeight = 2000) {
  const root = document.createElement('div');
  at(root, 0, 300);
  Object.defineProperty(root, 'clientHeight', { value: 300 });
  Object.defineProperty(root, 'scrollHeight', { value: scrollHeight });
  root.scrollTop = scrollTop;
  const list = document.createElement('ol');
  for (const [key, top] of Object.entries(tops)) {
    const row = document.createElement('li');
    row.dataset['key'] = key;
    at(row, top, 100);
    list.append(row);
  }
  const end = document.createElement('div');
  end.dataset['loTimeline'] = 'box';
  const editor = document.createElement('textarea');
  end.append(editor);
  at(end, box, 120);
  root.append(list, end);
  document.body.append(root);
  return { root, editor };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('readingPlace', () => {
  it('keeps the keyboard’s row on screen, not the box beside it, while the list isn’t at its end', () => {
    const { root } = timeline({ a: -150, b: -50, c: 50, d: 150 }, 250);
    expect(readingPlace(root, 'c')).toEqual({ key: 'c', offset: 50 });
    // The keyboard's row is off screen: the first row on screen.
    expect(readingPlace(root, 'a')).toEqual({ key: 'b', offset: -50 });
    expect(readingPlace(root, undefined)).toEqual({ key: 'b', offset: -50 });
  });

  it('keeps the box while the list is at its end, or while focus is in it', () => {
    const atEnd = timeline({ c: 50, d: 150 }, 250, 1700, 2000);
    expect(readingPlace(atEnd.root, 'c')).toEqual({ key: 'box', offset: 250 });
    document.body.replaceChildren();
    const writing = timeline({ c: 50, d: 150 }, 250);
    writing.editor.focus();
    expect(readingPlace(writing.root, 'c')).toEqual({ key: 'box', offset: 250 });
  });

  it('keeps the box when it’s all that’s on screen', () => {
    const { root } = timeline({ a: -250, b: -150 }, -50, 700);
    expect(readingPlace(root, 'b')).toEqual({ key: 'box', offset: -50 });
  });

  it('puts back what it kept where it was, as what came above it moved it down', () => {
    const { root } = timeline({ b: -50, c: 50 }, 250, 400);
    const kept = readingPlace(root, 'c');
    const row = root.querySelector('li[data-key="c"]');
    if (!kept || !row) throw new Error('No place.');
    // A comment came above it: it's 80 pixels further down.
    at(row, 130, 100);
    keepPlace(root, kept, []);
    expect(root.scrollTop).toBe(480);
  });
});

/** Row `a`'s post in `root`, `height` tall from `top`: a picture, `tall`, and a line under it. */
function posts(root: HTMLElement, top: number, tall: number, line = '<p></p>'): void {
  const row = root.querySelector('li[data-key="a"]')!;
  row.innerHTML = `<div data-lo-post="a"><img>${line}</div>`;
  at(row, top, tall + 100);
  at(row.firstElementChild!, top, tall + 100);
  at(row.querySelector('img')!, top, tall);
  at(row.querySelector('p:last-child')!, top + tall, 100);
}

describe('placeLeft', () => {
  it('is at the words at the top of the screen, whatever the pictures above them are then', () => {
    const { root } = timeline({ a: 0, b: 80 }, 180, 1000);
    posts(root, -420, 404);
    const left = placeLeft(root, 'b');
    if (!left) throw new Error('No place.');
    // Drawn again, scrolled to its top, the picture is as tall as it is.
    root.scrollTop = 0;
    posts(root, 0, 190);
    keepPlace(root, left, []);
    expect(root.scrollTop).toBe(190 + 16);
  });

  it('is as far down the post as it was once that was edited', () => {
    const { root } = timeline({ a: 0, b: 80 }, 180, 1000);
    posts(root, -420, 404);
    const left = placeLeft(root, 'b');
    if (!left) throw new Error('No place.');
    root.scrollTop = 0;
    posts(root, 0, 404, '<p></p><p></p>');
    keepPlace(root, left, []);
    expect(root.scrollTop).toBe(420);
  });

  it.each([
    ['is put back once its post is drawn, which can be after its row is', false, 190 + 16],
    ['isn’t once the reader has done something meanwhile', true, 500],
  ])('%s', async (_, acts, top) => {
    const { root } = timeline({ a: 0, b: 80 }, 180, 1000);
    posts(root, -420, 404);
    const left = placeLeft(root, 'b');
    if (!left) throw new Error('No place.');
    root.scrollTop = 500;
    const post = root.querySelector('[data-lo-post]')!;
    post.replaceChildren();
    at(post, -500, 90);
    const opening = openAt(root, left, []);
    onTestFinished(() => opening.stop());
    expect(opening.coming()).toBe(true);
    // As far down as the post goes for now.
    expect(root.scrollTop).toBe(500 - 500 + 90 - 40);
    if (acts) window.dispatchEvent(new Event('wheel'));
    root.scrollTop = 500;
    posts(root, -500, 190);
    await Promise.resolve();
    expect(opening.coming()).toBe(false);
    expect(root.scrollTop).toBe(top);
  });

  it('is at the next row once the post at the top has gone by', () => {
    const { root } = timeline({ a: -90, b: 10 }, 700);
    const row = root.querySelector('li[data-key="a"]')!;
    row.innerHTML = '<div data-lo-post="a"></div>';
    at(row.firstElementChild!, -90, 80);
    expect(placeLeft(root, undefined)).toEqual({ key: 'b', offset: 10 });
  });
});

/** A comment, as the timeline's rows have it, keyed `key`. */
function comment(key: string, login = 'ravi-k', body = 'Looks right.'): Row {
  return {
    kind: 'comment',
    key,
    id: key,
    author: { login, type: 'User' },
    at: '2026-11-13T12:00:00Z',
    edited: undefined,
    body,
    url: `https://github.com/rozed-dev/e2e/pull/94#${key}`,
    byAuthor: false,
    hidden: undefined,
    canUpdate: false,
    canDelete: false,
  };
}

function checks(state: 'passed' | 'running'): Row {
  return { kind: 'checks', key: 'checks', state, oid: 'a'.repeat(40), revision: 1 };
}

/** Whether `next` moves nothing with `drawn` on screen, from `top` down. */
function still(top: number, drawn: readonly Row[], next: readonly Row[]): boolean {
  const tops = Object.fromEntries(drawn.map((row, index) => [row.key, top + index * 100]));
  const { root } = timeline(tops, top + drawn.length * 100);
  return movesNothing(root, changesOf(drawn, next, 'rozed-bot'));
}

describe('movesNothing', () => {
  const [a, b, c, d] = [comment('a'), comment('b'), comment('c'), comment('d')];
  const [late, mine] = [comment('late'), comment('mine', 'Rozed-Bot')];

  it('is so for what comes under the screen, or above it', () => {
    // The rows end on the screen's foot, the box under it.
    expect(still(0, [a, b, c], [a, b, c, late])).toBe(true);
    expect(still(0, [a, b, c, d], [a, b, c, d, late])).toBe(true);
    // `a` ends at the screen's top.
    expect(still(-100, [a, b, c, d], [a, late, b, c, d])).toBe(true);
  });

  it('isn’t for what comes where the reader looks, as above the box at the end', () => {
    expect(still(0, [a, b], [a, b, late])).toBe(false);
    expect(still(-50, [a, b, c, d], [a, late, b, c, d])).toBe(false);
  });

  it('takes the threads under a review for part of it', () => {
    // The review's card ends on screen, and its last thread's line at the screen's foot.
    const { root } = timeline({ r1: 0, 'r1/t1': 100, 'r1/t2': 200 }, 300);
    expect(movesNothing(root, changesOf([comment('r1')], [comment('r1'), late], 'rozed-bot'))).toBe(
      true,
    );
  });

  it('is so for an edit or a deletion off screen, and isn’t for one on it', () => {
    const edited = comment('a', 'ravi-k', 'Looks wrong.');
    expect(still(-100, [a, b, c, d], [edited, b, c, d])).toBe(true);
    expect(still(-100, [a, b, c, d], [b, c, d])).toBe(true);
    expect(still(-50, [a, b, c, d], [edited, b, c, d])).toBe(false);
    expect(still(-50, [a, b, c, d], [b, c, d])).toBe(false);
  });

  it('is so for what the reader did, and for a state checks take in their line', () => {
    expect(still(0, [a, b], [a, b, mine])).toBe(true);
    expect(still(0, [a, mine], [a])).toBe(true);
    expect(still(0, [a, checks('running')], [a, checks('passed')])).toBe(true);
  });
});

describe('what’s on screen', () => {
  it('counts a row as seen once enough of it to read who it’s from is there', () => {
    const { root } = timeline({ a: -70, b: 30, c: 130, d: 255 }, 355);
    expect(seenIn(root, new Set(['a', 'b', 'd']))).toEqual(['b', 'd']);
    const { root: further } = timeline({ d: 265 }, 365);
    expect(seenIn(further, new Set(['d']))).toEqual([]);
  });

  it('says the rows’ end is above once there’s no room over the box for the button there', () => {
    expect(endsAbove(timeline({ a: -40 }, 60).root)).toBe(false);
    expect(endsAbove(timeline({ a: -70 }, 30).root)).toBe(true);
    expect(endsAbove(timeline({}, 0).root)).toBe(false);
  });
});
