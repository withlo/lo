// @vitest-environment jsdom
// The question before your comment is deleted: its first line, whether it leaves your pending
// review, and whether its thread goes with it. And when it goes: once focus is back where it was.

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, onTestFinished, test, vi } from 'vitest';

import type { DeleteAsking } from './acts.ts';
import { DeleteDialog, firstLine } from './DeleteDialog.tsx';

vi.mock('../../../window/commands/registry.ts', () => ({
  registry: () => ({ keysOf: () => [], system: 'mac' }),
  focusMiddle: () => asked.middle.focus(),
}));

const asked = vi.hoisted(() => ({
  now: undefined as DeleteAsking | undefined,
  heard: undefined as (() => void) | undefined,
  /** The comments deleted, each with what had focus then. */
  deleted: [] as { comment: string; focus: Element | null }[],
  /** The view in the middle of the window. */
  middle: document.createElement('button'),
}));
vi.mock('./acts.ts', () => ({
  deleteAsking: () => asked.now,
  subscribeAsking(listener: () => void) {
    asked.heard = listener;
    return () => {};
  },
  cancelDelete() {
    asked.now = undefined;
    asked.heard?.();
  },
  confirmDelete({ comment }: DeleteAsking) {
    asked.deleted.push({ comment, focus: document.activeElement });
    return Promise.resolve();
  },
}));

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

/** Draws the question about a comment that says `body`. */
function render(body: string, changes: Partial<DeleteAsking> = {}): HTMLElement {
  asked.now = {
    tab: { kind: 'pull', id: 'v0', owner: 'rozed-dev', repo: 'e2e', number: 94 },
    as: 'rozed-bot',
    thread: 'T1',
    comment: 'C1',
    body,
    pending: false,
    onlyComment: false,
    ...changes,
  };
  const host = document.createElement('div');
  host.id = 'root';
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  act(() => root.render(<DeleteDialog />));
  return document.querySelector<HTMLElement>('[data-testid="delete-comment"]')!;
}

test('shows the comment’s first line, not the rest of it', () => {
  const dialog = render(
    '\nFixture C: Start a little higher?\n\n```suggestion\nconst FIRST = 500;\n```',
  );
  expect(dialog.textContent).toContain('Delete comment?');
  expect(dialog.textContent).toContain('Fixture C: Start a little higher?');
  expect(dialog.textContent).not.toContain('suggestion');
  expect(dialog.textContent).not.toContain('FIRST');
});

test('shows its own words, not those it quotes, unless there’s nothing else', () => {
  const own = render('> Why not start higher?\n\nFixture C: It doubles.');
  expect(own.textContent).toContain('Fixture C: It doubles.');
  expect(own.textContent).not.toContain('Why not start higher?');
  expect(firstLine('> Why not start higher?')).toBe('> Why not start higher?');
});

test('says a pending comment leaves your review, and a thread’s only comment takes it too', () => {
  const dialog = render('Mine.', { pending: true, onlyComment: true });
  expect(dialog.textContent).toContain('It leaves your pending review.');
  expect(dialog.textContent).toContain('The thread is deleted with it.');
});

test('says which comment goes, asked for on its thread’s row', () => {
  const which = 'It’s your reply in mira-chen’s thread on backoff.ts, line 2.';
  expect(render('Mine.', { which }).textContent).toContain(which);
});

/** The question, once it has focus, and what presses its Delete, by `⌘⏎` or with a click. */
async function opened(how: 'key' | 'click'): Promise<() => Promise<void>> {
  asked.deleted = [];
  const dialog = render('Mine.');
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve));
  });
  expect(dialog.contains(document.activeElement)).toBe(true);
  const button = [...dialog.querySelectorAll('button')].find((each) =>
    each.textContent.startsWith('Delete comment'),
  )!;
  const enter = { key: 'Enter', metaKey: true, bubbles: true };
  return () =>
    act(async () => {
      if (how === 'click') button.click();
      else {
        // The key that asked comes first: `⌘⏎` again at once is a doubled press, and doesn't count.
        for (const init of [{ key: 'd', bubbles: true }, enter]) {
          dialog.dispatchEvent(new KeyboardEvent('keydown', init));
        }
      }
      await Promise.resolve();
    });
}

for (const how of ['key', 'click'] as const) {
  test(`deletes the comment once focus is back on its card, which hands it on: a ${how}`, async () => {
    const card = document.createElement('button');
    document.body.append(card);
    onTestFinished(() => card.remove());
    card.focus();
    const press = await opened(how);
    await press();
    expect(asked.deleted).toEqual([{ comment: 'C1', focus: card }]);
    expect(document.activeElement).toBe(card);
  });

  test(`with focus on nothing before, it goes to the middle of the window: a ${how}`, async () => {
    document.body.append(asked.middle);
    onTestFinished(() => asked.middle.remove());
    expect(document.activeElement).toBe(document.body);
    const press = await opened(how);
    await press();
    expect(asked.deleted).toHaveLength(1);
    expect(document.activeElement).toBe(asked.middle);
  });
}

test('cuts a long first line short', () => {
  expect(render('x'.repeat(200)).textContent).toContain(`${'x'.repeat(119)}…`);
});
