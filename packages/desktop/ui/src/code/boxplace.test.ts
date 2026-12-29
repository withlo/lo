import { expect, test } from 'vitest';

import { BoxPlace } from './boxplace.ts';

/** A box at `top` on the page, `clientHeight` tall, over 1,000 pixels of content. */
function boxAt(top: number, clientHeight: number, scrollTop: number) {
  const box = { top, clientHeight, scrollTop, scrollHeight: 1_000 };
  const element = Object.assign(box, { getBoundingClientRect: () => ({ top: box.top }) });
  // Only what a place reads of an element.
  return { box, place: new BoxPlace(element as unknown as HTMLElement) };
}

test('says how far a box took its content, whatever the reader scrolled before', () => {
  const { box, place } = boxAt(100, 400, 200);
  Object.assign(box, { top: 134, clientHeight: 366, scrollTop: 250 });
  expect(place.moved()).toBe(34);
  box.scrollTop += 34;
  place.madeUp();
  expect(place.moved()).toBe(0);
});

test('a box that grows at the end of its scroll, where the browser pulls that back, moves nothing', () => {
  const { box, place } = boxAt(134, 366, 634);
  Object.assign(box, { top: 100, clientHeight: 400, scrollTop: 600 });
  place.scrolled();
  expect(place.moved()).toBe(0);
});

test('what a scroll by whole pixels leaves of a move is made up for with the next', () => {
  const { box, place } = boxAt(100, 400, 200);
  box.top = 100.4;
  expect(place.moved()).toBeCloseTo(0.4);
  place.madeUp();
  box.top = 101;
  expect(place.moved()).toBeCloseTo(1);
});
