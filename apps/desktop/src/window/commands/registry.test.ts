// @vitest-environment jsdom
import type { Entry, View } from '@lo/ui/commands';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  canEscape,
  closeOnEscape,
  escapeToMiddle,
  focusAgain,
  focusMiddle,
  focusMiddleIn,
  here,
  inCodeOf,
  keysToFront,
  returnToMiddle,
  setMiddle,
  type Middle,
} from './registry.ts';

const taken: (() => void)[] = [];

afterEach(() => {
  for (const takeBack of taken.splice(0)) takeBack();
  document.body.replaceChildren();
});

/**
 * A middle view that records where focus was asked for, and is at `entry`: its focus goes to
 * `home`, if given.
 */
function view(
  entry?: Entry,
  home?: Element,
): Middle & { focus: ReturnType<typeof vi.fn<() => void>> } {
  return { focus: vi.fn<() => void>(), holds: (element) => element === home, here: () => entry };
}

describe('the middle view', () => {
  it('is the newest, and the one it covered is the middle again when it goes', () => {
    const under = view();
    const over = view();
    taken.push(setMiddle(under));
    const takeBack = setMiddle(over);
    focusMiddle();
    expect(over.focus).toHaveBeenCalledOnce();
    expect(under.focus).not.toHaveBeenCalled();
    takeBack();
    focusMiddle();
    expect(under.focus).toHaveBeenCalledOnce();
  });

  it('stays the same when the view under it goes first', () => {
    const under = view();
    const over = view();
    const takeUnder = setMiddle(under);
    taken.push(setMiddle(over));
    takeUnder();
    focusMiddle();
    expect(over.focus).toHaveBeenCalledOnce();
    expect(under.focus).not.toHaveBeenCalled();
  });

  it('says where the tab is in the newest', () => {
    const entry: Entry = { view: 'diff', at: { kind: 'none' } };
    taken.push(setMiddle(view()));
    expect(here()).toBeUndefined();
    taken.push(setMiddle(view(entry)));
    expect(here()).toBe(entry);
  });

  it('takes Esc first, closing what it has open, and else has focus back', () => {
    let open = 1;
    const close = vi.fn<() => void>(() => {
      open -= 1;
    });
    const closing = { ...view(), escape: () => (open > 0 ? close : undefined) };
    taken.push(setMiddle(closing));
    escapeToMiddle();
    expect(close).toHaveBeenCalledOnce();
    expect(closing.focus).not.toHaveBeenCalled();
    escapeToMiddle();
    expect(close).toHaveBeenCalledOnce();
    expect(closing.focus).toHaveBeenCalledOnce();
    // A view with nothing of its own to close just has focus back.
    const plain = view();
    taken.push(setMiddle(plain));
    escapeToMiddle();
    expect(plain.focus).toHaveBeenCalledOnce();
  });

  it('closes what’s over it at Esc, once it has nothing of its own open', () => {
    const list = document.createElement('div');
    document.body.append(list);
    let open = true;
    const own = vi.fn<() => void>(() => {
      open = false;
    });
    const over = vi.fn<() => void>();
    const under = { ...view(undefined, list), escape: () => (open ? own : undefined) };
    taken.push(setMiddle(under));
    const stop = closeOnEscape((focused) => (focused === document.body ? over : undefined));
    escapeToMiddle();
    expect([own, over].map((each) => each.mock.calls.length)).toEqual([1, 0]);
    escapeToMiddle();
    expect([own, over].map((each) => each.mock.calls.length)).toEqual([1, 1]);
    expect(under.focus).not.toHaveBeenCalled();
    // Not with focus in another view, whose Esc is its own.
    expect(canEscape(list)).toBe(false);
    stop();
    escapeToMiddle();
    expect(over).toHaveBeenCalledOnce();
    expect(under.focus).toHaveBeenCalledOnce();
  });

  it('says Esc has nowhere to go with focus already where the view puts it, and nothing open', () => {
    const list = document.createElement('div');
    const field = document.createElement('input');
    document.body.append(list, field);
    let open = false;
    const close = vi.fn<() => void>();
    const recent = { ...view(undefined, list), escape: () => (open ? close : undefined) };
    taken.push(setMiddle(recent));
    expect(canEscape(list)).toBe(false);
    // From elsewhere, it gives focus back; and with something open, it closes it, asking nothing.
    expect(canEscape(field)).toBe(true);
    expect(canEscape(document.body)).toBe(true);
    expect(canEscape(null)).toBe(true);
    open = true;
    expect(canEscape(list)).toBe(true);
    expect(close).not.toHaveBeenCalled();
  });

  it('knows a code view’s text by its scope, and a field or a control in it as neither', () => {
    const scope = document.createElement('div');
    scope.setAttribute('data-lo-scope', 'diff');
    const text = document.createElement('div');
    text.setAttribute('contenteditable', 'true');
    const card = document.createElement('div');
    card.setAttribute('contenteditable', 'false');
    const button = document.createElement('button');
    card.append(button);
    const field = document.createElement('input');
    text.append(card);
    scope.append(text, field);
    document.body.append(scope);
    expect(inCodeOf(text, 'diff')).toBe(true);
    expect(inCodeOf(text, 'file')).toBe(false);
    expect(inCodeOf(button, 'diff')).toBe(false);
    expect(inCodeOf(field, 'diff')).toBe(false);
  });

  it('is the window’s middle element while there is no view', () => {
    const element = document.createElement('main');
    element.tabIndex = -1;
    element.setAttribute('data-lo-middle', '');
    document.body.append(element);
    const takeBack = setMiddle(view());
    takeBack();
    // Taking a view back twice changes nothing.
    takeBack();
    expect(canEscape(document.body)).toBe(true);
    focusMiddle();
    expect(document.activeElement).toBe(element);
    expect(here()).toBeUndefined();
    expect(canEscape(element)).toBe(false);
  });
});

/** A view drawn in its own box, which focus can be in. */
function drawn(name: View): { middle: Middle; box: HTMLElement; focus: () => void } {
  const box = document.createElement('div');
  box.tabIndex = -1;
  box.dataset['name'] = name;
  document.body.append(box);
  const focus = () => box.focus();
  return {
    box,
    focus,
    middle: {
      focus,
      root: () => box,
      holds: (element) => element === box,
      here: () => ({ view: name, at: { kind: 'none' } }),
    },
  };
}

describe('two middle views side by side', () => {
  it('is the one focus is in, or was in last, for Esc and history', () => {
    const reading = drawn('overview');
    const code = drawn('diff');
    taken.push(setMiddle(reading.middle), setMiddle(code.middle));
    // Focus in neither yet: the newest.
    expect(here()?.view).toBe('diff');
    reading.focus();
    expect(here()?.view).toBe('overview');
    // Focus in a panel: the view that had it last.
    const panel = document.createElement('button');
    document.body.append(panel);
    panel.focus();
    expect(here()?.view).toBe('overview');
    focusMiddle();
    expect(document.activeElement).toBe(reading.box);
    // A click in the other view gives it focus.
    expect(focusMiddleIn(code.box)).toBe(true);
    expect(document.activeElement).toBe(code.box);
    expect(here()?.view).toBe('diff');
  });
});

/** A view on screen with a box in it, on screen too unless scrolled to `top`, and a panel. */
function writing(top = 0) {
  const reading = drawn('overview');
  const box = document.createElement('div');
  box.setAttribute('data-lo-scope', 'box');
  box.tabIndex = -1;
  reading.box.append(box);
  reading.box.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
  box.getBoundingClientRect = () => new DOMRect(0, top, 100, 100);
  const panel = document.createElement('button');
  document.body.append(panel);
  taken.push(setMiddle(reading.middle));
  return { ...reading, writing: box, panel };
}

/** Draws a popup with a list in it, `inert` as it leaves. */
function popup(inert: boolean): HTMLElement {
  const element = document.createElement('div');
  element.setAttribute('data-lo-over', '');
  element.toggleAttribute('inert', inert);
  const list = document.createElement('div');
  list.setAttribute('data-lo-scope', 'dialog');
  list.tabIndex = -1;
  element.append(list);
  document.body.append(element);
  return list;
}

/** Presses the pointer on `on` and lets go, there or over `off`, once `takes`, if anything, took focus. */
function press(on: Element, takes?: HTMLElement, off = on): void {
  on.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  takes?.focus();
  off.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
}

/** `writing`'s view beside the code, in the window's middle, which a press on nothing focuses. */
function besideCode() {
  const at = writing();
  const code = drawn('diff');
  taken.push(setMiddle(code.middle));
  const around = document.createElement('main');
  around.tabIndex = -1;
  around.append(at.box, code.box, at.panel);
  document.body.append(around);
  return { ...at, code, around };
}

describe('focus that comes back to a view', () => {
  it('is where it was in it, as a panel closes, and then the view’s own on Esc', () => {
    const at = writing();
    at.writing.focus();
    at.panel.focus();
    returnToMiddle();
    expect(document.activeElement).toBe(at.writing);
    at.panel.focus();
    escapeToMiddle();
    expect(document.activeElement).toBe(at.writing);
    escapeToMiddle();
    expect(document.activeElement).toBe(at.box);
  });

  it('is where the view puts it once what had it is gone, or was clicked away from', () => {
    const at = writing();
    at.writing.focus();
    at.panel.focus();
    at.writing.remove();
    returnToMiddle();
    expect(document.activeElement).toBe(at.box);
    at.box.append(at.writing);
    at.writing.focus();
    // A click on nothing in the view takes focus from the box, as the browser does.
    at.writing.blur();
    press(at.box);
    const own = vi.fn<() => void>();
    focusAgain(at.box, own);
    expect(own).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(document.body);
  });

  it('is the view pressed on nothing in, for a key pressed next, and no box of either view', () => {
    const at = besideCode();
    at.writing.focus();
    press(at.code.box, at.around);
    expect(here()?.view).toBe('diff');
    keysToFront();
    expect(document.activeElement).toBe(at.code.box);
    // The box has it again as the reader goes back to its view.
    expect(focusMiddleIn(at.box)).toBe(true);
    expect(document.activeElement).toBe(at.writing);
    press(at.box, at.around);
    keysToFront();
    expect(document.activeElement).toBe(at.box);
    // Selecting words, let go outside the view.
    at.writing.focus();
    press(at.box, at.around, at.panel);
    keysToFront();
    expect(document.activeElement).toBe(at.box);
    // A press that takes no focus leaves it where it is.
    at.writing.focus();
    press(at.code.box);
    keysToFront();
    expect(document.activeElement).toBe(at.writing);
  });

  it('is the box again after a press on its edge, or on its words, for a key pressed next', () => {
    const at = besideCode();
    const heading = at.writing.appendChild(document.createElement('span'));
    const text = at.writing.appendChild(document.createElement('div'));
    text.tabIndex = -1;
    text.getBoundingClientRect = () => new DOMRect(0, 0, 100, 20);
    for (const on of [at.writing, heading]) {
      text.focus();
      press(on, at.around);
      keysToFront();
      expect(document.activeElement).toBe(text);
    }
    // Though the reader was in the view beside it since.
    at.code.focus();
    press(heading, at.around);
    keysToFront();
    expect(document.activeElement).toBe(text);
  });

  it('is there for a key pressed on the window around it, but not in a box scrolled out of sight', () => {
    const near = writing();
    near.writing.focus();
    near.panel.focus();
    keysToFront();
    expect(document.activeElement).toBe(near.writing);
    const far = writing(200);
    far.writing.focus();
    far.panel.focus();
    keysToFront();
    expect(document.activeElement).toBe(far.box);
  });

  it('goes to a popup that’s open and lost it, for any key, and Esc goes nowhere else', () => {
    const at = writing();
    at.writing.focus();
    at.panel.focus();
    keysToFront(true);
    expect(document.activeElement).toBe(at.panel);
    const open = popup(false);
    // The newest is leaving, and takes nothing.
    popup(true);
    keysToFront();
    expect(document.activeElement).toBe(open);
    at.panel.focus();
    keysToFront(true);
    expect(document.activeElement).toBe(open);
  });
});
