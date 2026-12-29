import { describe, expect, test } from 'vitest';

import { copiedWithout } from './copied.ts';

describe('copiedWithout', () => {
  test.each([
    [{ lines: 20, files: 0 }, 'Copied without 20 lines that aren’t loaded'],
    [{ lines: 1, files: 0 }, 'Copied without 1 line that isn’t loaded'],
    [{ lines: 0, files: 1 }, 'Copied without 1 file that isn’t loaded'],
    [{ lines: 1, files: 1 }, 'Copied without 1 line and 1 file that aren’t loaded'],
    [{ lines: 1200, files: 2 }, 'Copied without 1,200 lines and 2 files that aren’t loaded'],
  ])('%o', (without, said) => {
    expect(copiedWithout(without)).toBe(said);
  });
});
