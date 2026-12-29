// @vitest-environment jsdom

import { listen, Registry } from '@lo/ui/commands';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import {
  COMES_BACK,
  goOnWriting,
  noteWriting,
  PAUSE,
  type TypedMeanwhile,
  writingBefore,
  type Written,
} from './writing.ts';

const where = z.strictObject({ line: z.number() });

/** When the last key was pressed, as its event says. */
let at: number;
let stop: () => void;

/** Presses `key`, `after` ms after the last. Says whether it was taken, so no command ran. */
function press(key: string, init: KeyboardEventInit = {}, after = 50): boolean {
  at += after;
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  Object.defineProperty(event, 'timeStamp', { value: at });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return event.defaultPrevented;
}

/** What's typed while the next page has the field at line 4 on its way back. */
function comesBack(): TypedMeanwhile {
  noteWriting('comment', { line: 4 });
  goOnWriting();
  at = new Event('now').timeStamp;
  const before = writingBefore('comment', where);
  expect(before?.at).toEqual({ line: 4 });
  return before!.typed;
}

/** A field that holds `text`, whose editor is the page's input. */
function field(text: string): Written {
  let now = text;
  return {
    get text() {
      return now;
    },
    replace: (from, to, put) => void (now = now.slice(0, from) + put + now.slice(to)),
    focus: () => document.querySelector('input')!.focus(),
  };
}

beforeEach(() => {
  sessionStorage.clear();
  goOnWriting();
  document.body.innerHTML = '<div data-lo-scope="diff" id="diff" tabindex="0"></div><input>';
  document.getElementById('diff')!.focus();
  stop = listen(window, new Registry({ system: 'mac', commands: [] }));
});

afterEach(() => {
  window.dispatchEvent(new MouseEvent('mousedown'));
  stop();
  vi.useRealTimers();
});

describe('the field the reader was writing in as the window’s page went', () => {
  it('has what’s typed until it’s open again, and then what’s typed in it', () => {
    const typed = comesBack();
    for (const key of ['t', 'w', 'o', ' ', 'i', 's']) expect(press(key)).toBe(true);
    press('Shift');
    press('Backspace');
    press('Enter');
    press('Escape');
    // What would send the comment does nothing, and other chords do what they do.
    expect(press('Enter', { metaKey: true })).toBe(true);
    expect(press('k', { metaKey: true })).toBe(false);
    const box = field('Retry ');
    typed.goesIn(box);
    expect(box.text).toBe('Retry two i\n');
    expect(document.activeElement).toBe(document.querySelector('input'));
    expect(press('x')).toBe(false);
    // Out of it, letters are commands.
    document.getElementById('diff')!.focus();
    expect(press('x')).toBe(false);
  });

  it('is let go as the mouse is pressed, or another field takes focus', async () => {
    const typed = comesBack();
    expect(press('e')).toBe(true);
    window.dispatchEvent(new MouseEvent('mousedown'));
    expect(press('e')).toBe(false);
    const box = field('Retry');
    typed.goesIn(box);
    expect(box.text).toBe('Retry');

    const again = comesBack();
    document.querySelector('input')!.focus();
    // The field may be the one that took it, said to be there right after.
    expect(again.on).toBe(true);
    await Promise.resolve();
    document.getElementById('diff')!.focus();
    expect(again.on).toBe(false);
    expect(press('e')).toBe(false);
  });

  it('leaves letters doing nothing until they stop for a second, where it can’t come back', () => {
    const typed = comesBack();
    press('e');
    typed.lost();
    expect(press('x')).toBe(true);
    expect(press('x', {}, PAUSE - 1)).toBe(true);
    expect(press('x', {}, PAUSE + 1)).toBe(false);
  });

  it('counts as gone once it has taken too long', () => {
    vi.useFakeTimers();
    const typed = comesBack();
    vi.advanceTimersByTime(COMES_BACK);
    expect(typed.on).toBe(false);
    expect(press('x', {}, COMES_BACK + PAUSE + 1)).toBe(false);
  });

  it('is the dialog’s while one is open over the tab, and the tab’s own after', () => {
    noteWriting('summary', { line: 1 }, true);
    expect(comesBackAs()).toEqual(['summary']);
    // It stays noted while it's on its way back, for another crash.
    noteWriting('summary', undefined);
    expect(comesBackAs()).toEqual(['summary']);
    window.dispatchEvent(new MouseEvent('mousedown'));
    noteWriting('summary', undefined);
    expect(comesBackAs()).toEqual(['comment']);
  });

  it('is none as Lo starts, or once it has closed', () => {
    noteWriting('comment', { line: 4 });
    noteWriting('comment', undefined);
    goOnWriting();
    expect(writingBefore('comment', where)).toBeUndefined();
    expect(press('e')).toBe(false);
  });
});

/** Which kinds of field the next page has on their way back, with one noted in the tab. */
function comesBackAs(): string[] {
  noteWriting('comment', { line: 4 });
  goOnWriting();
  return ['comment', 'summary'].filter((each) => writingBefore(each, where));
}
