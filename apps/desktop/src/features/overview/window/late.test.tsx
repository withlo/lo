// The terms that didn't join as a pull request merged, as its overview shows them: at once
// before it's seen, then at the reader's next key, click or scroll.

// @vitest-environment jsdom

import { KEY_EVENT } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, onTestFinished, test } from 'vitest';

import type { WaitingTerm } from '../jobs.ts';
import { useLate } from './late.ts';

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

function waits(term: string): WaitingTerm {
  return {
    key: term,
    term,
    definition: '',
    blocks: [],
    aliases: [],
    written: 'human',
    by: { login: 'elle-kzn' },
    at: '2026-11-21T10:00:00Z',
  };
}

const lease = waits('lease');
const pail = waits('pail');

interface Given {
  of?: string;
  waiting: readonly WaitingTerm[];
  merged?: boolean;
  seen?: boolean;
}

function Shows({ of = 't1 80', waiting, merged = true, seen = true }: Given) {
  return useLate(of, waiting, merged, () => seen)
    .map(({ term }) => term)
    .join(' ');
}

/** What an overview shows, drawn with what it's given. */
function overview() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  return (given: Given) => {
    act(() => root.render(<Shows {...given} />));
    return () => host.textContent;
  };
}

test('shows those there as it’s first drawn, and those that come before it’s seen', () => {
  const draw = overview();
  expect(draw({ waiting: [lease] })()).toBe('lease');
  expect(draw({ waiting: [lease, pail], seen: false })()).toBe('lease pail');
  expect(draw({ waiting: [lease, pail] })()).toBe('lease pail');
});

test('keeps those that come once it’s seen for the reader’s next key, click or scroll', () => {
  for (const type of [KEY_EVENT, 'click', 'wheel']) {
    const draw = overview();
    draw({ waiting: [lease] });
    const shown = draw({ waiting: [lease, pail] });
    expect(shown()).toBe('lease');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(draw({ waiting: [lease, pail] })()).toBe('lease');
    // Drawn as it's heard, before what it does.
    act(() => {
      document.body.dispatchEvent(new Event(type, { bubbles: true }));
      expect(shown()).toBe('lease pail');
    });
    expect(draw({ waiting: [lease, pail] })()).toBe('lease pail');
  }
});

test('shows at once those that were there as it merged, what goes, and another pull request’s', () => {
  const draw = overview();
  draw({ waiting: [lease, pail], merged: false });
  expect(draw({ waiting: [lease, pail] })()).toBe('lease pail');
  expect(draw({ waiting: [pail] })()).toBe('pail');
  expect(draw({ waiting: [] })()).toBe('');
  expect(draw({ of: 't1 81', waiting: [lease] })()).toBe('lease');
  // An open one's come as they're added.
  expect(draw({ of: 't1 81', waiting: [lease, pail], merged: false })()).toBe('lease pail');
});
