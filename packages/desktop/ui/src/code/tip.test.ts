// @vitest-environment jsdom
// The tips of the controls a code view draws: they come once the pointer rests on one, and come back
// once it rests again after a scroll or a move of the rows took them away.

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { KEY_EVENT } from '../commands/index.ts';
import { TIP_DELAY, tips } from './tip.ts';

let root: HTMLElement;
let ball: HTMLElement;
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  root = document.createElement('div');
  root.className = 'lo-app';
  ball = document.createElement('span');
  ball.dataset.tip = 'Mark viewed';
  root.append(ball, document.createElement('p'));
  document.body.append(root);
  stop = tips(root, (control) => ({ label: control.dataset.tip ?? '', keys: ['e'] }));
});

afterEach(() => {
  stop();
  root.remove();
  vi.useRealTimers();
});

/** The tip on screen, by its words, or nothing. */
const shown = (): string | undefined => document.querySelector('.lo-tip')?.textContent ?? undefined;

function move(target: Element, type = 'mousemove', at = { clientX: 4, clientY: 4 }): void {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, ...at }));
}

test('a tip comes once the pointer has rested on its control, and goes as it leaves', () => {
  move(ball, 'mouseover');
  vi.advanceTimersByTime(TIP_DELAY - 1);
  expect(shown()).toBeUndefined();
  vi.advanceTimersByTime(1);
  expect(shown()).toBe('Mark viewede');
  ball.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: root }));
  expect(shown()).toBeUndefined();
});

test('a key’s symbols are icons in its cap, which still reads as the key', () => {
  stop();
  stop = tips(root, (control) => ({ label: control.dataset.tip ?? '', keys: ['⌥⏎', 'Esc'] }));
  move(ball, 'mouseover');
  vi.advanceTimersByTime(TIP_DELAY);
  const caps = [...document.querySelectorAll('.lo-tip kbd')];
  expect(caps.map((cap) => cap.querySelectorAll('svg.lo-i--xs').length)).toEqual([2, 0]);
  expect(shown()).toBe('Mark viewed⌥⏎Esc');
});

test('a scroll that cancels the wait, with the pointer still on the control, shows it once it’s over', () => {
  move(ball, 'mouseover');
  vi.advanceTimersByTime(TIP_DELAY / 2);
  root.dispatchEvent(new Event('scroll'));
  vi.advanceTimersByTime(TIP_DELAY);
  // jsdom lays nothing out, so nothing is under the pointer once the scroll ends: a move arms it.
  expect(shown()).toBeUndefined();
  move(ball);
  vi.advanceTimersByTime(TIP_DELAY);
  expect(shown()).toBe('Mark viewede');
});

test('the control under the pointer once a scroll ends shows its tip, with no move', () => {
  const at = vi.fn<(x: number, y: number) => Element | null>(() => ball);
  document.elementFromPoint = at;
  try {
    move(root.querySelector('p')!, 'mouseover', { clientX: 10, clientY: 20 });
    root.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(TIP_DELAY);
    expect(at).toHaveBeenLastCalledWith(10, 20);
    expect(shown()).toBe('Mark viewede');
    // A scroll takes it away again, and the wait starts over.
    root.dispatchEvent(new Event('scroll'));
    expect(shown()).toBeUndefined();
  } finally {
    Reflect.deleteProperty(document, 'elementFromPoint');
  }
});

test('a pointer that moves off the controls or leaves the view once a scroll starts shows no tip', () => {
  document.elementFromPoint = () => ball;
  try {
    const empty = root.querySelector('p')!;
    move(empty, 'mouseover');
    root.dispatchEvent(new Event('scroll'));
    move(empty, 'mousemove', { clientX: 30, clientY: 40 });
    vi.advanceTimersByTime(TIP_DELAY);
    expect(shown()).toBeUndefined();
    root.dispatchEvent(new Event('scroll'));
    empty.dispatchEvent(
      new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }),
    );
    vi.advanceTimersByTime(TIP_DELAY);
    expect(shown()).toBeUndefined();
  } finally {
    Reflect.deleteProperty(document, 'elementFromPoint');
  }
});

for (const [what, quiet] of [
  // Focus is outside the code, as in the threads panel.
  ['a key', () => document.body.dispatchEvent(new Event(KEY_EVENT, { bubbles: true }))],
  ['a press', () => move(ball, 'mousedown')],
] as const) {
  test(`${what} takes a tip away, and it stays away until the pointer leaves`, () => {
    document.elementFromPoint = () => ball;
    try {
      move(ball, 'mouseover');
      vi.advanceTimersByTime(TIP_DELAY);
      quiet();
      expect(shown()).toBeUndefined();
      // Neither a twitch of the pointer nor a scroll brings it back.
      move(ball);
      root.dispatchEvent(new Event('scroll'));
      vi.advanceTimersByTime(TIP_DELAY);
      expect(shown()).toBeUndefined();
      ball.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: root }));
      move(ball, 'mouseover', { clientX: 9, clientY: 4 });
      vi.advanceTimersByTime(TIP_DELAY);
      expect(shown()).toBe('Mark viewede');
      // Out of the view and back to the very same place, too.
      quiet();
      ball.dispatchEvent(
        new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }),
      );
      move(ball, 'mouseover');
      vi.advanceTimersByTime(TIP_DELAY);
      expect(shown()).toBe('Mark viewede');
    } finally {
      Reflect.deleteProperty(document, 'elementFromPoint');
    }
  });

  test(`what ${what} brings under a pointer that’s still shows no tip until it moves or its wheel turns`, () => {
    const next = document.createElement('span');
    next.dataset.tip = 'Show thread';
    root.append(next);
    document.elementFromPoint = () => next;
    try {
      move(ball, 'mouseover');
      quiet();
      // The rows moved, by a scroll or not: the browser says the pointer is on another control.
      root.dispatchEvent(new Event('scroll'));
      move(next, 'mouseover');
      move(next, 'mousemove', { clientX: 4, clientY: 5 });
      vi.advanceTimersByTime(TIP_DELAY);
      expect(shown()).toBeUndefined();
      move(next, 'mousemove', { clientX: 4, clientY: 6 });
      vi.advanceTimersByTime(TIP_DELAY);
      expect(shown()).toBe('Show threade');
      move(root.querySelector('p')!, 'mousemove', { clientX: 4, clientY: 20 });
      quiet();
      root.dispatchEvent(new Event('wheel'));
      root.dispatchEvent(new Event('scroll'));
      vi.advanceTimersByTime(TIP_DELAY);
      expect(shown()).toBe('Show threade');
    } finally {
      Reflect.deleteProperty(document, 'elementFromPoint');
    }
  });
}

/** A box `width` wide and `height` tall, `top` from the window's top. */
function rect(top: number, height: number, width: number): DOMRect {
  return DOMRect.fromRect({ x: 100, y: top, width, height });
}

/**
 * Where the tip on `ball` shows from the window's top, asked for on `side`, clear of what `clear`
 * finds, and takes it away.
 */
function tipTop(side: 'top' | undefined, clear?: string): string | undefined {
  stop();
  stop = tips(root, () => ({ label: 'First line', side, clear }));
  move(ball, 'mouseover');
  vi.advanceTimersByTime(TIP_DELAY);
  const at = document.querySelector<HTMLElement>('.lo-tip')?.style.top;
  ball.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: root }));
  return at;
}

test('a tip asked for over its control shows over it where it fits, else under it, as one with no side shows under it', () => {
  let control = rect(300, 20, 20);
  const measured = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('lo-tip') ? rect(0, 24, 80) : control;
    });
  try {
    expect(window.innerHeight).toBeGreaterThan(400);
    // 6 px from the control, either way.
    expect(tipTop('top')).toBe('270px');
    expect(tipTop(undefined)).toBe('326px');
    // With no room over it, under it.
    control = rect(10, 20, 20);
    expect(tipTop('top')).toBe('36px');
  } finally {
    measured.mockRestore();
  }
});

test('a tip kept clear of a box shows on its other side where its own would cover it, and stays on its own where both would', () => {
  const control = rect(300, 20, 20);
  let box = rect(250, 40, 200);
  const measured = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('lo-tip')) return rect(0, 24, 80);
      return this.classList.contains('box') ? box : control;
    });
  const drawn = document.createElement('div');
  drawn.className = 'box';
  document.body.append(drawn);
  try {
    // The box over the control: under it.
    expect(tipTop('top', '.box')).toBe('326px');
    // Under it: over it, as asked, and one asked for under it goes over it.
    box = rect(330, 100, 200);
    expect(tipTop('top', '.box')).toBe('270px');
    expect(tipTop(undefined, '.box')).toBe('270px');
    // On both sides: where it was asked for.
    box = rect(200, 200, 200);
    expect(tipTop('top', '.box')).toBe('270px');
    // Nothing it keeps clear of drawn: as asked.
    drawn.remove();
    expect(tipTop(undefined, '.box')).toBe('326px');
  } finally {
    drawn.remove();
    measured.mockRestore();
  }
});
