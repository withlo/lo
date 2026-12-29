// @vitest-environment jsdom
import { afterEach, expect, test } from 'vitest';

import { pageList, type Paging } from './reveal.ts';

/** A pane 200 px tall over rows `heights` tall, as jsdom lays nothing out itself, scrolled to `at`. */
function paneOf(heights: readonly number[], at = 0) {
  const pane = document.createElement('div');
  const most = heights.reduce((sum, height) => sum + height, 0) - 200;
  let scrolled = at;
  pane.style.overflowY = 'auto';
  Object.defineProperties(pane, {
    clientHeight: { value: 200 },
    scrollHeight: { value: most + 200 },
    scrollTop: {
      get: () => scrolled,
      set: (to: number) => {
        scrolled = Math.min(Math.max(to, 0), Math.max(most, 0));
      },
    },
  });
  let top = 0;
  const rows = heights.map((height, index) => {
    const row = document.createElement('div');
    const from = top;
    top += height;
    row.textContent = `${index}`;
    row.getBoundingClientRect = () => new DOMRect(0, from - scrolled, 300, height);
    pane.append(row);
    return row;
  });
  document.body.append(pane);
  /** Where the pane is after `to`, and the row the keyboard goes to. */
  return (to: Paging) => [pageList(rows, to)?.textContent, Math.round(scrolled)];
}

afterEach(() => {
  document.body.replaceChildren();
});

/** Ten rows of 60 px. */
const even = Array.from({ length: 10 }, () => 60);

test('to an end, the pane shows it and the keyboard goes to its row', () => {
  const go = paneOf(even, 120);
  expect(go('bottom')).toEqual(['9', 400]);
  expect(go('top')).toEqual(['0', 0]);
});

test('a page on or back keeps some of the last on screen, the keyboard on the first row whole at its top', () => {
  const go = paneOf(even);
  // 200 px less the 48 kept: row 3 starts at 180.
  expect(go('pageDown')).toEqual(['3', 152]);
  expect(go('pageDown')).toEqual(['6', 304]);
  expect(go('pageUp')).toEqual(['3', 152]);
  // At an end the keyboard's on its row, however little there was to scroll.
  expect(go('pageUp')).toEqual(['0', 0]);
  expect(go('pageUp')).toEqual(['0', 0]);
});

test('a row taller than the pane is read through a page at a time, the keyboard on it', () => {
  const go = paneOf([60, 700, 60, 60]);
  expect(go('pageDown')).toEqual(['1', 152]);
  expect(go('pageDown')).toEqual(['1', 304]);
});

test('with nothing to scroll, a page is the whole list', () => {
  const go = paneOf([60, 60]);
  expect(go('pageDown')).toEqual(['1', 0]);
  expect(go('pageUp')).toEqual(['0', 0]);
  expect(paneOf([])('bottom')).toEqual([undefined, 0]);
});
