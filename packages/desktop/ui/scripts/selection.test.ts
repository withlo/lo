import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

const { color }: { color: { tokens: { name: string; value: Record<string, string> | string }[] } } =
  JSON.parse(
    readFileSync(createRequire(import.meta.url).resolve('@lo/design/tokens.json'), 'utf8'),
  );

/** The grounds the diff draws behind its code, over the editor's selection. */
const GROUNDS = [
  'lo-diff-add-bg',
  'lo-diff-add-word',
  'lo-diff-del-bg',
  'lo-diff-del-word',
  'lo-diff-moved-bg',
  'lo-diff-moved-edit',
];

describe('A selection in the diff', () => {
  it.each(GROUNDS)('shows through %s in each theme', (name) => {
    const { value } = color.tokens.find((token) => token.name === name)!;
    for (const each of Object.values(value)) {
      // Red, green and blue, then how much of the ground hides what's under it.
      expect(each).toMatch(/^#[\da-f]{8}$/);
      expect(parseInt(each.slice(7), 16) / 255).toBeLessThan(0.4);
    }
  });
});
