import tokens from '@lo/design/tokens.json' with { type: 'json' };
import { describe, expect, it } from 'vitest';

/** The grounds the diff draws behind its code, over the editor's selection. */
const GROUNDS = [
  'lo-diff-add-bg',
  'lo-diff-add-word',
  'lo-diff-del-bg',
  'lo-diff-del-word',
  'lo-diff-moved-bg',
  'lo-diff-moved-edit',
];

/** The colors code takes. */
const CODE = tokens.color.tokens
  .map((token) => token.name)
  .filter((name) => name === 'lo-code-fg' || name.startsWith('lo-syn-'));

type Theme = 'dark' | 'light';

/** The color `name` in `theme`: red, green and blue, and how much of what's under it it hides. */
function colorOf(name: string, theme: Theme): { rgb: readonly number[]; hides: number } {
  const { value } = tokens.color.tokens.find((token) => token.name === name)!;
  const hex = new Map(Object.entries(value)).get(theme)!;
  const parts = [...hex.matchAll(/[\da-f]{2}/g)].map((part) => parseInt(part[0], 16));
  return { rgb: parts.slice(0, 3), hides: (parts[3] ?? 255) / 255 };
}

/** What `names`, drawn over the code's ground one after another, come to in `theme`. */
function groundOf(names: readonly string[], theme: Theme): readonly number[] {
  return names.reduce((under, name) => {
    const { rgb, hides } = colorOf(name, theme);
    return under.map((part, at) => part * (1 - hides) + (rgb[at] ?? 0) * hides);
  }, colorOf('lo-code-bg', theme).rgb);
}

/** How light a color is, as WCAG measures it. */
function luminance(rgb: readonly number[]): number {
  const [red = 0, green = 0, blue = 0] = rgb
    .map((part) => part / 255)
    .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** The contrast between two colors, as WCAG measures it: 4.5 is what text needs. */
function contrast(one: readonly number[], other: readonly number[]): number {
  const [low = 0, high = 0] = [luminance(one), luminance(other)].toSorted((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

describe('A selection in the diff', () => {
  it.each(GROUNDS)('shows through %s in each theme', (name) => {
    const { value } = tokens.color.tokens.find((token) => token.name === name)!;
    for (const each of Object.values(value)) {
      // Red, green and blue, then how much of the ground hides what's under it.
      expect(each).toMatch(/^#[\da-f]{8}$/);
      expect(parseInt(each.slice(7), 16) / 255).toBeLessThan(0.4);
    }
  });

  it.each(['dark', 'light'] as const)('leaves every code color readable in %s', (theme) => {
    const faint: string[] = [];
    for (const line of [[], ['lo-diff-add-bg'], ['lo-diff-del-bg'], ['lo-diff-moved-bg']]) {
      // The editor's is under a line's own ground, and that of a comment's lines over it.
      for (const drawn of [
        ['lo-code-selection', ...line],
        [...line, 'lo-code-line-selected'],
      ]) {
        const ground = groundOf(drawn, theme);
        for (const color of CODE) {
          if (contrast(colorOf(color, theme).rgb, ground) >= 4.5) continue;
          faint.push(`${color} on ${drawn.join(', ')}`);
        }
      }
    }
    expect(CODE.length).toBeGreaterThan(10);
    expect(faint).toEqual([]);
  });
});
