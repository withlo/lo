// @vitest-environment jsdom
// The bar over the diff, narrowed: it gives up its key chips, then Compare revisions, then the
// note's facts after the first, last first, each whole and still heard, so what it compares,
// "r1 → r2", is never cut. jsdom lays nothing out, so the bar's width is worked out from what it
// still draws. It's there for what the next view waits for too, which goes last: what it compares
// goes before that.

import { holdRegistry } from '@lo/ui/commands';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, onTestFinished, vi } from 'vitest';

import { createRegistry } from '../../../window/commands/registry.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import feature from './index.ts';
import type * as Model from './model.ts';
import { Note } from './Note.tsx';
import type * as Store from './store.ts';

const NOTE = 'r1 → r2 · across a rebase · the author’s changes only';
const seen = vi.hoisted(() => ({
  note: undefined as string | undefined,
  /** What's being compared. */
  pending: null as object | null,
}));

vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  usePull: () => ({ acting: { kind: 'user', login: 'rozed-bot' } }),
  useTabState: () => ({ pending: seen.pending }),
}));
vi.mock('./store.ts', async (original) => ({
  ...(await original<typeof Store>()),
  catchUp: () => undefined,
}));
vi.mock('./model.ts', async (original) => ({
  ...(await original<typeof Model>()),
  noteOf: ({ pending }: { pending: object | null }) =>
    seen.note && { tone: 'plain', text: pending ? `${seen.note} · comparing r1 → r3…` : seen.note },
}));

const TAB = { id: 't1', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 94 } as const;

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  holdRegistry(createRegistry(feature.commands, 'mac'));
});

/** The bars drawn in this test, each taken down after it. */
const roots: ReturnType<typeof createRoot>[] = [];

afterEach(() => {
  act(() => {
    for (const root of roots.splice(0)) root.unmount();
  });
  document.body.replaceChildren();
});

beforeEach(() => {
  seen.note = NOTE;
  seen.pending = null;
});

/** Draws the bar, which says what the next view `waits` for: what's drawn. */
function draws(waits?: ReactNode): HTMLElement {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(<Note tab={TAB} waits={waits} />));
  return host;
}

/** The bar, as wide as `room`: what it gave up. */
function barAt(room: number, waits?: ReactNode): HTMLElement {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute('data-gave-up') || this.classList.contains('give-up') ? room : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute('data-gave-up') || this.classList.contains('give-up')
        ? drawn(this)
        : 0;
    },
  });
  onTestFinished(() => {
    delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
    delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth;
  });
  return draws(waits).querySelector<HTMLElement>('.give-up')!;
}

/**
 * How wide the bar draws what it hasn't given up: what it compares, 80 px; each fact after it,
 * 100; Compare revisions, 140, and its key chips, 40; and what the next view waits for, 200.
 */
function drawn(bar: HTMLElement): number {
  const gave = (bar.getAttribute('data-gave-up') ?? '').split(' ');
  const shown = (element: Element): boolean =>
    !gave.includes(element.getAttribute('data-gives') ?? 'nothing');
  const [compares, ...facts] = bar.querySelector('[role="note"] [data-fit]')?.children ?? [];
  const hint = bar.querySelector('[data-gives="hint"]');
  const chips = hint?.querySelector('kbd') && !gave.includes('keys') ? 40 : 0;
  const says =
    (compares && shown(compares) ? 80 : 0) +
    100 * facts.filter(shown).length +
    (bar.querySelector('[role="status"]') ? 200 : 0);
  return says + (hint && shown(hint) ? 140 + chips : 0);
}

it('gives up its key chips, then Compare revisions, then the facts after the first, last first, and never what it compares', () => {
  // Whole, it takes 80 + 200 + 180.
  expect(barAt(460).getAttribute('data-gave-up') ?? '').toBe('');
  expect(barAt(459).getAttribute('data-gave-up')).toBe('keys');
  expect(barAt(419).getAttribute('data-gave-up')).toBe('keys hint');
  expect(barAt(279).getAttribute('data-gave-up')).toBe('keys hint drop1');
  const bar = barAt(179);
  expect(bar.getAttribute('data-gave-up')).toBe('keys hint drop1 drop2');
  // The last fact went first, and each given up is still there to be heard.
  const fact = (step: string) => bar.querySelector(`[data-gives="${step}"]`);
  expect(fact('drop1')?.textContent).toBe(' · the author’s changes only');
  expect(fact('drop2')?.textContent).toBe(' · across a rebase');
  expect([fact('drop1'), fact('drop2')].map((each) => each?.hasAttribute('data-heard'))).toEqual([
    true,
    true,
  ]);
  // What it compares is given up by no step, and cut by none: it's drawn whole however narrow.
  const note = bar.querySelector('[role="note"] [data-fit]');
  expect(note?.firstElementChild?.textContent).toBe('r1 → r2');
  expect(note?.firstElementChild?.hasAttribute('data-gives')).toBe(false);
  expect(barAt(60).getAttribute('data-gave-up')).toBe('keys hint drop1 drop2');
});

it('says what the next view waits for, though it has nothing else to say, and never gives that up', () => {
  const waits = <span role="status">r2 waits for your comment</span>;
  expect(barAt(280, waits).getAttribute('data-gave-up')).toBe('keys hint drop1 drop2');
  const bar = barAt(279, waits);
  expect(bar.getAttribute('data-gave-up')).toBe('keys hint drop1 drop2 drop3');
  expect(bar.querySelector('[data-gives="drop3"]')?.textContent).toBe('r1 → r2');
  expect(bar.querySelector('[role="status"]')?.closest('[data-gives]')).toBeNull();
  seen.note = undefined;
  expect(draws(waits).textContent).toBe('r2 waits for your comment');
  expect(draws().childElementCount).toBe(0);
});

it('says what’s being compared until that’s there, though it waits', () => {
  seen.pending = {};
  expect(draws().textContent).toContain('comparing r1 → r3…');
  const waits = <span role="status">r1 → r3 waits for your comment</span>;
  expect(draws(waits).querySelector('[role="note"]')?.textContent).toBe(NOTE);
});
