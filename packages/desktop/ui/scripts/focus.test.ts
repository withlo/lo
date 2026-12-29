import { describe, expect, it } from 'vitest';

import { buildCss } from './stylesheet.ts';

interface Rule {
  readonly selector: string;
  readonly body: string;
}

/** The style rules in `css`, whatever layer holds them, each with the selector and what it sets. */
function rulesOf(css: string): Rule[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector = '', body = '']) => ({
    selector: selector.trim().replace(/\s+/g, ' '),
    body: body.trim().replace(/\s+/g, ' '),
  }));
}

describe("Lo's focus style", () => {
  it('draws the design system’s ring for keyboard focus, and Chromium’s own for nothing', async () => {
    const rules = rulesOf(await buildCss([]));
    const bare = (selector: string) => rules.filter((rule) => rule.selector === selector);
    // Any element: the ring, and none of Chromium's outline.
    expect(bare(':focus').map((rule) => rule.body)).toEqual(['outline: none;']);
    expect(bare(':focus-visible').map((rule) => rule.body)).toEqual([
      'outline: none; box-shadow: var(--lo-ring);',
    ]);
    // Rows, options and tabs take the ring inside their edge.
    const inset = rules.find((rule) => rule.selector.includes('option'));
    expect(inset?.selector).toMatch(/:focus-visible$/);
    expect(inset?.body).toBe('box-shadow: var(--lo-ring-inset);');
  });

  it('draws none on what shows its focus inside: a list or tree by its row, a code view by its cursor, a pane by its block', async () => {
    const rules = rulesOf(await buildCss([]));
    const none = rules.find((rule) => rule.selector.includes('aria-activedescendant'));
    expect(none?.selector).toContain('.cm-content');
    // One with no rows yet has none to show it on, and rings nothing.
    for (const list of ['listbox', 'tree', 'grid'])
      expect(none?.selector).toContain(`[role='${list}']`);
    // The panes: the middle view, the overview and the overview's scrolling article.
    for (const pane of ['data-lo-middle', 'data-lo-overview', '.lo-ov']) {
      expect(none?.selector).toContain(pane);
    }
    expect(none?.body).toBe('box-shadow: none;');
  });

  it('shows a row’s ring only while its list has keyboard focus, not after a click on it', async () => {
    const css = await buildCss([
      'group-focus-visible/tree:shadow-ring-inset',
      'group-focus-visible/list:shadow-ring-inset',
    ]);
    const rules = rulesOf(css);
    for (const list of ['tree', 'list']) {
      const rule = rules.find((each) => each.selector.includes(`group-focus-visible\\/${list}`));
      // The row's rule applies inside a list that is `:focus-visible`, and nowhere else.
      expect(rule?.selector).toContain(`.group\\/${list}):focus-visible`);
      expect(rule?.body).toContain('--tw-shadow: var(--lo-ring-inset);');
    }
  });

  it('draws no ring for focus a click gives', async () => {
    const rules = rulesOf(await buildCss([]));
    // `:focus` alone is every focus, a click's included; only `:focus-visible` is the keyboard's.
    const drawn = rules.filter(
      (rule) => /:focus(?![-\w])/.test(rule.selector) && /shadow|outline: (?!none)/.test(rule.body),
    );
    expect(drawn).toEqual([]);
  });
});
