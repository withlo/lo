// A list scrolled past one of its rows, for the tests of keys on a row out of sight, as jsdom lays
// nothing out.

/**
 * Lays `row` out 100 px down what `pane` scrolls, and scrolls past it: 400 px of 900 show, from the
 * 300th. It moves as the pane scrolls, so one that shows it from its top is at 100.
 */
export function scrollPast(pane: HTMLElement, row: HTMLElement): void {
  pane.style.overflowY = 'auto';
  Object.defineProperty(pane, 'clientHeight', { value: 400 });
  Object.defineProperty(pane, 'scrollHeight', { value: 900 });
  pane.scrollTop = 300;
  pane.getBoundingClientRect = () => DOMRect.fromRect({ width: 300, height: 400 });
  row.getBoundingClientRect = () =>
    DOMRect.fromRect({ y: 100 - pane.scrollTop, width: 300, height: 60 });
  Reflect.set(row, 'getClientRects', () => [row.getBoundingClientRect()]);
}
