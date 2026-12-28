// @vitest-environment jsdom
// The field that filters a page: the key that goes to it shows at its end while it would do
// something there.

import { act } from 'react';
import { afterEach, beforeAll, expect, it } from 'vitest';

import { cleanUp, render, rerender } from '../test/dom.ts';
import { SearchField } from './SearchField.tsx';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(cleanUp);

const field = (value: string) => (
  <SearchField aria-label="Filter terms" keys={['/']} value={value} onChange={() => undefined} />
);

it('has the key that goes to it at its end until it has focus or holds anything', () => {
  const host = render(field(''));
  const key = () => host.querySelector('kbd');
  expect(key()?.textContent).toBe('/');
  rerender(host, field('lease'));
  expect(key()).toBeNull();
  rerender(host, field(''));
  act(() => host.querySelector('input')?.focus());
  expect(key()).toBeNull();
});
