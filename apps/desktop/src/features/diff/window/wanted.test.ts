// @vitest-environment jsdom
// What a tab's diff waits to show: the last thing asked for, until the reader does anything else.

import { KEY_EVENT } from '@lo/ui/commands';
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';

import {
  drawnName,
  dropAsked,
  keepWanted,
  shown,
  wantedIn,
  wantPlace,
  wantThread,
} from './wanted.ts';

const PLACE = { kind: 'line', at: { file: 'd0', side: 'new', line: 8 } } as const;

afterEach(() => keepWanted(new Set()));

describe('what the diff waits to show', () => {
  it('is the last thing asked for', () => {
    wantThread('tab', 'T1');
    wantPlace('tab', PLACE, drawnName('h', null));
    expect(wantedIn('tab')).toEqual({
      kind: 'place',
      target: PLACE,
      left: 'h|',
      follows: false,
    });
    wantThread('tab', 'T2');
    expect(wantedIn('tab')).toEqual({ kind: 'thread', thread: 'T2', focus: false });
    expect(wantedIn('other')).toBeUndefined();
    // As a link from a view asks for it: with focus in the code.
    wantThread('tab', 'T3', true);
    expect(wantedIn('tab')).toEqual({ kind: 'thread', thread: 'T3', focus: true });
  });

  it('goes once it’s shown, the reader does anything else, or its tab closes', () => {
    wantThread('tab', 'T1');
    shown('tab');
    expect(wantedIn('tab')).toBeUndefined();
    for (const event of [new Event(KEY_EVENT), new MouseEvent('pointerdown')]) {
      wantThread('tab', 'T1');
      window.dispatchEvent(event);
      expect(wantedIn('tab')).toBeUndefined();
    }
    wantThread('tab', 'T1');
    wantThread('kept', 'T2');
    keepWanted(new Set(['kept']));
    expect(wantedIn('tab')).toBeUndefined();
    expect(wantedIn('kept')).toEqual({ kind: 'thread', thread: 'T2', focus: false });
  });

  it('outlasts what’s done where what’s asked is written, and the wheel, not being given up', () => {
    const box = document.createElement('textarea');
    document.body.append(box);
    onTestFinished(() => box.remove());
    const ours = (target: EventTarget | null) => target === box;
    const reply = { shown() {}, ours };
    wantThread('tab', 'T1', false, reply);
    box.dispatchEvent(new Event(KEY_EVENT, { bubbles: true }));
    box.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    window.dispatchEvent(new Event('wheel'));
    dropAsked('tab', { shown() {}, ours });
    expect(wantedIn('tab')).toMatchObject({ thread: 'T1', asked: reply });
    dropAsked('tab', reply);
    expect(wantedIn('tab')).toBeUndefined();
    wantThread('tab', 'T1', false, reply);
    document.body.dispatchEvent(new Event(KEY_EVENT, { bubbles: true }));
    expect(wantedIn('tab')).toBeUndefined();
  });

  it('names the diff it was asked for in front of by its head and comparison', () => {
    expect(drawnName('h', 'k')).not.toBe(drawnName('h', null));
    expect(drawnName(undefined, undefined)).toBe('|');
  });
});
