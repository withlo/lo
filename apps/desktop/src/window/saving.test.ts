// When typed text is saved: once typing stops, and never long after it was typed.

import { expect, test } from 'vitest';

import { SAVE_AFTER, SAVE_WITHIN, savesIn } from './saving.ts';

test('what’s typed waits until typing stops, but never past a second from the first of it', () => {
  expect(savesIn(0, 0)).toBe(SAVE_AFTER);
  expect(savesIn(0, SAVE_WITHIN - SAVE_AFTER)).toBe(SAVE_AFTER);
  expect(savesIn(0, SAVE_WITHIN - 50)).toBe(50);
  // A timer that ran late waits no longer.
  expect(savesIn(0, SAVE_WITHIN + 200)).toBe(0);
});
