// @vitest-environment jsdom
// Where toasts go while a comment box is written in at the window's foot: over it, or beside it, as
// it grows, scrolls and goes, and never from under the pointer.

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

import { clearOf, keepToastsClear } from './clear.ts';
import { ToastStack } from './Toast.tsx';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

/** The box from `left` to `right` and from `top` to `bottom`, in pixels. */
function from(left: number, top: number, right: number, bottom: number): DOMRect {
  return new DOMRect(left, top, right - left, bottom - top);
}

describe('clearOf', () => {
  // A window of 1,440 by 900 whose pane starts under its header, and one toast in its corner.
  const corner = from(1044, 816, 1424, 862);
  const pane = from(300, 170, 1440, 872);
  const still = { left: 0, up: 0 };

  it.each([
    ['stay beside a box that ends short of them', from(420, 660, 1040, 860), still, still],
    ['stay under a box that ends over them', from(900, 500, 1420, 800), still, still],
    ['go over one they’d cover', from(910, 700, 1410, 850), still, { left: 0, up: 178 }],
    [
      'stay over it as it shrinks',
      from(910, 740, 1410, 850),
      { left: 0, up: 178 },
      { left: 0, up: 178 },
    ],
    [
      'go up by some lines as it grows under them',
      from(910, 680, 1410, 850),
      { left: 0, up: 178 },
      { left: 0, up: 258 },
    ],
    [
      'go to its left where the pane has no room over it',
      from(910, 200, 1410, 860),
      still,
      { left: 530, up: 0 },
    ],
    [
      'go over the pane where there’s no room on its left either',
      from(310, 100, 1430, 900),
      still,
      { left: 0, up: 708 },
    ],
    [
      'stay where a box scrolled out of its pane would be',
      from(910, 880, 1410, 1000),
      still,
      still,
    ],
  ])('they %s', (_, box, was, to) => {
    expect(clearOf(corner, box, pane, was)).toEqual(to);
  });
});

it('toasts are over the box with focus from their first frame, go up as it grows and down as it goes, but not in use', () => {
  let resized: (() => void) | undefined;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(heard: () => void) {
        resized = heard;
      }
      observe(): void {}
      disconnect(): void {}
    },
  );
  onTestFinished(() => void vi.unstubAllGlobals());
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(46);
  onTestFinished(() => void vi.restoreAllMocks());

  const page = document.createElement('div');
  document.body.append(page);
  const root = createRoot(page);
  onTestFinished(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
  });
  const draw = (...ids: string[]) =>
    act(() => {
      root.render(
        <ToastStack
          toasts={ids.map((id) => ({
            id,
            tone: 'success',
            title: id,
            action: { label: 'Back', onClick: () => {} },
          }))}
          onDismiss={() => {}}
        />,
      );
    });
  draw();
  const region = document.querySelector<HTMLElement>('.toast-floating')!;
  region.getBoundingClientRect = () => {
    const up = Number.parseFloat(region.style.marginBottom) || 0;
    return from(1044, 862 - up, 1424, 862 - up);
  };
  document.documentElement.getBoundingClientRect = () => from(0, 0, 1440, 900);
  const box = document.createElement('div');
  box.dataset['loScope'] = 'box';
  box.innerHTML = '<textarea></textarea>';
  document.body.append(box);
  /** The box is on screen from `top` to 850, or nowhere. */
  const is = (top: number | undefined) => {
    const rects = top === undefined ? [] : [from(910, top, 1410, 850)];
    Reflect.set(box, 'getClientRects', () => rects);
    box.getBoundingClientRect = () => rects[0] ?? new DOMRect();
  };

  // Nobody writes in it.
  is(700);
  draw('Showing r1');
  expect(region.style.marginBottom).toBe('');
  // With focus before it's seen, it's the page's to say when it shows.
  let seen = false;
  Reflect.set(box, 'checkVisibility', () => seen);
  act(() => box.querySelector('textarea')!.focus());
  expect(region.style.marginBottom).toBe('');
  keepToastsClear();
  expect(region.style.marginBottom).toBe('178px');
  seen = true;
  is(680);
  act(() => resized?.());
  expect(region.style.marginBottom).toBe('258px');
  // The pointer is on its button as the box goes: it's where it's about to be clicked.
  const over = vi.spyOn(region, 'matches').mockReturnValue(true);
  is(undefined);
  act(() => resized?.());
  expect(region.style.marginBottom).toBe('258px');
  over.mockReturnValue(false);
  const button = region.querySelector('button')!;
  const leaves = { bubbles: true, relatedTarget: document.body };
  act(() => void button.dispatchEvent(new PointerEvent('pointerout', leaves)));
  expect(region.style.marginBottom).toBe('');
});
