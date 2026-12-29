// @vitest-environment jsdom

import { afterEach, beforeEach, expect, test } from 'vitest';

import { testCommands, type Ran } from '../../test/commands.ts';
import { listen, takeKeys } from './listener.ts';
import { now } from './press.ts';
import { Registry } from './registry.ts';
import { takeTyping, typesText } from './typing.ts';

const PAUSE = 400;

let ran: Ran[];
let taken: string[];
let stops: (() => void)[];
/** When the last key was pressed, as its event says. */
let at: number;

/** Presses `key`, `after` ms after the last, and says whether it was taken. */
function press(key: string, after = 50, init: KeyboardEventInit = {}): boolean {
  at += after;
  const before = taken.length;
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  Object.defineProperty(event, 'timeStamp', { value: at });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return taken.length > before && event.defaultPrevented;
}

const take = ({ key }: KeyboardEvent) => void taken.push(key);

/** Takes typing from now on, of the keys `typed` says. */
function start(typed?: (event: KeyboardEvent) => boolean): void {
  at = now();
  stops.push(takeTyping(typed ? { pause: PAUSE, take, typed } : { pause: PAUSE, take }));
}

/** Whether `key` types text, pressed with what `init` says held. */
function types(key: string, init: KeyboardEventInit = {}): boolean {
  return typesText(new KeyboardEvent('keydown', { key, ...init }));
}

beforeEach(() => {
  document.body.innerHTML = '<div data-lo-scope="diff" id="diff" tabindex="0"></div><input>';
  document.getElementById('diff')!.focus();
  ran = [];
  taken = [];
  stops = [listen(window, new Registry({ system: 'mac', commands: testCommands(ran) }))];
});

afterEach(() => {
  for (const stop of stops) stop();
});

test('what types a character is text, a dead key and a space too, and no chord or named key', () => {
  expect(['e', 'E', '7', '.', ' ', 'é', '𝒳', 'Dead'].map((key) => types(key))).not.toContain(false);
  expect(
    ['Enter', 'Escape', 'Backspace', 'ArrowDown', 'F2'].map((key) => types(key)),
  ).not.toContain(true);
  for (const held of ['metaKey', 'ctrlKey', 'altKey'])
    expect(types('e', { [held]: true })).toBe(false);
});

test('typing is taken in order until a pause, however long it goes on', () => {
  start();
  for (const key of ['e', 'E', ' ', 'z', 'o']) {
    press('Shift');
    press(key, PAUSE - 51);
  }
  expect(taken).toEqual(['e', 'E', ' ', 'z', 'o']);
  expect(ran).toEqual([]);
  expect(press('q', PAUSE + 1)).toBe(false);
  // Over for good.
  expect(press('q')).toBe(false);
});

test('a key pressed while the page was busy goes on from the start, not from itself', () => {
  start();
  at -= 300;
  expect(press('e', 0)).toBe(true);
  expect(press('e', 600)).toBe(true);
});

test.each([
  ['a key that types nothing', () => press('Escape')],
  ['a chord', () => press('p', 50, { metaKey: true })],
  ['a press of the mouse', () => document.body.dispatchEvent(new MouseEvent('mousedown'))],
  ['a field that has focus', () => document.querySelector('input')!.focus()],
  ['its own function', () => stops.at(-1)!()],
])('%s ends it', (_, end) => {
  start();
  expect(press('q')).toBe(true);
  end();
  expect(press('q')).toBe(false);
  document.getElementById('diff')!.focus();
  expect(press('q')).toBe(false);
});

test('which keys are typing is the caller’s to say', () => {
  start((event) => typesText(event) || event.key === 'Enter');
  expect(press('q')).toBe(true);
  expect(press('Enter')).toBe(true);
  expect(press('Backspace')).toBe(false);
});

test('the key that ends it goes to whatever else takes keys', () => {
  const heard: string[] = [];
  stops.push(
    takeKeys(({ key }) => {
      heard.push(key);
      return false;
    }),
  );
  start();
  press('q');
  press('Escape');
  expect(heard).toEqual(['Escape']);
});
