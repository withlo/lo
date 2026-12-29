// @vitest-environment jsdom
import { KEY_EVENT, listen } from '@lo/ui/commands';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import { createRegistry } from './commands/registry.ts';
import { handsFull, handsMove, onHands, SCROLLED, WRITTEN } from './hands.ts';

beforeEach(() => {
  vi.useFakeTimers();
  handsFull();
});

afterEach(() => {
  window.dispatchEvent(new Event('blur'));
  vi.useRealTimers();
});

function say(type: string, of: Record<string, unknown> = {}): void {
  document.body.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), of));
}

/** Presses `j`, as a key held down goes on doing where `repeat` is set. */
function press(repeat: boolean): void {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true, repeat }));
}

test('a press is under way until the click it ends in, or until it’s let go where the page doesn’t hear', () => {
  const heard = vi.fn<() => void>();
  const stop = onHands(heard);
  say('pointerdown');
  expect(handsFull()).toBe(true);
  say('pointermove', { buttons: 1 });
  say('pointerup');
  // The click comes now, on what was pressed.
  expect(handsFull()).toBe(true);
  vi.advanceTimersByTime(0);
  expect(handsFull()).toBe(false);
  expect(heard).toHaveBeenCalledTimes(2);
  for (const end of [
    () => say('pointercancel'),
    () => say('pointermove', { buttons: 0 }),
    // The system's menu has the release of the press it opened by.
    () => {
      say('contextmenu');
      vi.advanceTimersByTime(0);
    },
    () => window.dispatchEvent(new Event('blur')),
  ]) {
    say('pointerdown');
    end();
    expect(handsFull()).toBe(false);
  }
  stop();
  say('pointerdown');
  expect(heard).toHaveBeenCalledTimes(10);
  // The mouse goes down with it, and what it lands on takes focus from elsewhere: neither ends it.
  say('mousedown');
  say('blur');
  expect(handsFull()).toBe(true);
});

test('a press that starts before the click of the last has come is under way still', () => {
  say('pointerdown');
  say('pointerup');
  say('pointerdown');
  vi.advanceTimersByTime(0);
  expect(handsFull()).toBe(true);
  say('pointerup');
  vi.advanceTimersByTime(0);
  expect(handsFull()).toBe(false);
});

test('a word goes with the field it was half written in, as focus leaves that, and a press doesn’t', () => {
  const field = document.createElement('textarea');
  document.body.append(field);
  onTestFinished(() => field.remove());
  field.focus();
  field.dispatchEvent(new Event('compositionstart', { bubbles: true }));
  expect(handsFull()).toBe(true);
  // Off the page, it says no more of the word. It's over once focus is where it goes, not before.
  field.blur();
  expect(handsFull()).toBe(true);
  vi.advanceTimersByTime(WRITTEN);
  expect(handsFull()).toBe(false);
});

test('an input method’s word is half written until it’s in, and so is one that starts as it ends', () => {
  say('compositionstart');
  say('compositionend');
  vi.advanceTimersByTime(WRITTEN - 1);
  say('compositionstart');
  vi.advanceTimersByTime(WRITTEN);
  expect(handsFull()).toBe(true);
  say('compositionend');
  vi.advanceTimersByTime(WRITTEN - 1);
  expect(handsFull()).toBe(true);
  vi.advanceTimersByTime(1);
  expect(handsFull()).toBe(false);
});

test('what’s on screen moves while the wheel turns, and while a key is held, which a command’s is told by too', () => {
  say('wheel');
  vi.advanceTimersByTime(SCROLLED - 1);
  say('wheel');
  vi.advanceTimersByTime(SCROLLED - 1);
  expect(handsMove()).toBe(true);
  vi.advanceTimersByTime(1);
  expect(handsMove()).toBe(false);

  const stop = listen(window, createRegistry([], 'mac'));
  press(false);
  expect(handsMove()).toBe(false);
  press(true);
  expect(handsMove()).toBe(true);
  vi.advanceTimersByTime(SCROLLED);
  expect(handsMove()).toBe(true);
  say('keyup');
  expect(handsMove()).toBe(false);
  // One told of by itself, as the app menu's, isn't held.
  say(KEY_EVENT);
  expect(handsMove()).toBe(false);
  stop();
});
