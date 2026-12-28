import { describe, expect, it } from 'vitest';

import { Crashes, SOON } from './crashes.ts';

const OPEN = ['a', 'b'];

describe('what comes back once the window has stopped', () => {
  it('is all of it the first time, and each time after a while', () => {
    const crashes = new Crashes();
    expect(crashes.stopped('a', 1_000)).toBe('whole');
    expect(crashes.stopped('a', 1_000 + SOON)).toBe('whole');
    expect(crashes.stopped('a', 1_000 + 2 * SOON)).toBe('whole');
    expect(crashes.of(OPEN)).toBeUndefined();
  });

  it('is a pull request without its pictures when it stops there again soon, then none of it', () => {
    const crashes = new Crashes();
    crashes.stopped('a', 0);
    expect(crashes.stopped('a', SOON - 1)).toBe('less');
    expect(crashes.of(OPEN)).toEqual({ a: 'media' });
    expect(crashes.stopped('a', SOON)).toBe('less');
    expect(crashes.of(OPEN)).toEqual({ a: 'all' });
    // A tab that has closed takes its own with it.
    expect(crashes.of(['b'])).toBeUndefined();
  });

  it('stays without them where it stops there again much later', () => {
    const crashes = new Crashes();
    crashes.stopped('a', 0);
    crashes.stopped('a', 1);
    expect(crashes.stopped('a', 1 + SOON)).toBe('whole');
    expect(crashes.of(OPEN)).toEqual({ a: 'media' });
  });

  it('is all of another pull request, or of a tab that isn’t one', () => {
    const crashes = new Crashes();
    crashes.stopped('a', 0);
    expect(crashes.stopped('b', 1)).toBe('whole');
    expect(crashes.stopped(undefined, 2)).toBe('whole');
    expect(crashes.of(OPEN)).toBeUndefined();
  });

  it('waits for the reader from the fourth time in a row, whatever it stopped on, and counts anew once they had it back', () => {
    const crashes = new Crashes();
    for (const at of [0, 1, 2]) expect(crashes.stopped(undefined, at)).toBe('whole');
    expect(crashes.stopped(undefined, 3)).toBe('ask');
    crashes.asked();
    expect(crashes.stopped(undefined, 4)).toBe('whole');
  });

  it('is all of a pull request once the reader asks, until it stops there again soon', () => {
    const crashes = new Crashes();
    for (const at of [0, 1, 2]) crashes.stopped('a', at);
    crashes.show('a', 2 * SOON);
    expect(crashes.of(OPEN)).toBeUndefined();
    expect(crashes.stopped('a', 2 * SOON + 1)).toBe('less');
    expect(crashes.of(OPEN)).toEqual({ a: 'media' });
  });
});
