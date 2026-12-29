// @vitest-environment jsdom
// Where the top of the screen is inside a post, by the part of it nearest above, and where that is
// once the post is drawn again with its pictures at other heights.

import { expect, it } from 'vitest';

import { insideAt, insideTop } from './inside.ts';

/** A post of `html` whose parts named by `id` are at `boxes`: each its top on screen and its height. */
function post(html: string, boxes: Readonly<Record<string, readonly [number, number]>>): Element {
  const element = document.createElement('div');
  element.innerHTML = html;
  for (const part of element.querySelectorAll('*')) {
    const [top, height] = boxes[part.id] ?? [0, 0];
    part.getBoundingClientRect = () => DOMRect.fromRect({ y: top, width: 100, height });
  }
  return element;
}

/** Two paragraphs with a picture between them, and another in the second, before its last words. */
const HTML = '<p id="a"></p><img id="one"><p id="b"><img id="two"></p><ul><li id="c"></li></ul>';

it.each([
  ['in a paragraph', { a: [-30, 80] }, { a: [500, 80] }, 530],
  [
    'in the item after a picture that’s shorter now',
    { a: [-900, 40], one: [-800, 404], c: [-60, 90] },
    { a: [-900, 40], one: [-800, 190], c: [-274, 90] },
    -214,
  ],
  [
    'in a picture, by its share',
    { a: [-140, 40], one: [-100, 400] },
    { a: [-140, 40], one: [-100, 200] },
    -50,
  ],
  [
    'under a picture in its own paragraph',
    { b: [-500, 600], two: [-480, 404] },
    { b: [-500, 386], two: [-480, 190] },
    -214,
  ],
] as const)('is %s', (_, boxes, then, top) => {
  const inside = insideAt(post(HTML, boxes), 0);
  expect(inside).toBeDefined();
  expect(insideTop(post(HTML, then), inside!)).toBeCloseTo(top);
});

it('is nowhere above its first part, nor once its parts aren’t those it had', () => {
  expect(insideAt(post(HTML, { a: [12, 40] }), 0)).toBeUndefined();
  const inside = insideAt(post(HTML, { a: [-30, 80] }), 0);
  expect(insideTop(post(`<p></p>${HTML}`, { a: [-30, 80] }), inside!)).toBeUndefined();
});

it('is by the words above, as another picture couldn’t be loaded this time', () => {
  const failed = HTML.replace('<img id="one">', '<span></span>');
  const inWords = insideAt(post(HTML, { a: [-30, 80] }), 0);
  expect(insideTop(post(failed, { a: [50, 80] }), inWords!)).toBe(80);
  const inPicture = insideAt(post(HTML, { b: [-120, 420], two: [-100, 400] }), 0);
  expect(insideTop(post(failed, { b: [50, 420], two: [70, 400] }), inPicture!)).toBe(170);
});
