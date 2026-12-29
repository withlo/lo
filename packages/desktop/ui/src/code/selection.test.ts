// @vitest-environment jsdom

import { EditorView } from '@codemirror/view';
import { afterEach, expect, test } from 'vitest';

import { blinkingSelection, stillSelection } from './selection.ts';

let view: EditorView | undefined;

afterEach(() => {
  view?.destroy();
  view = undefined;
});

/** The selectors of every rule the editors have put on the page. */
const selectors = (): string[] =>
  [...document.querySelectorAll('style')].flatMap((style) =>
    [...style.textContent.matchAll(/([^{}]+)\{/g)].flatMap(([, list = '']) =>
      list.split(',').map((each) => each.trim()),
    ),
  );

test.each([
  ['read', stillSelection, '0ms'],
  ['typed in', blinkingSelection, '1200ms'],
])(
  'an editor that’s %s draws its own selection and cursor, with the browser’s hidden',
  (_, selection, blinks) => {
    view = new EditorView({ parent: document.body, doc: 'one\ntwo', extensions: selection });
    expect(view.dom.querySelector('.cm-selectionLayer')).not.toBeNull();
    const cursor = view.dom.querySelector<HTMLElement>('.cm-cursorLayer');
    expect(cursor?.style.animationDuration).toBe(blinks);
    expect(selectors().filter((each) => each.endsWith('.cm-line ::selection'))).toHaveLength(1);
  },
);

// Else focus coming or going anywhere has the browser work out the style of everything in it again.
test('no rule asks about whatever is in an element with focus', () => {
  view = new EditorView({ parent: document.body, extensions: [stillSelection, blinkingSelection] });
  expect(selectors().filter((each) => /:focus\S*\s+(\*|:)/.test(each))).toEqual([]);
});
