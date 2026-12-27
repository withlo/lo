// @vitest-environment jsdom
// Delete term as it's drawn.

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, onTestFinished, test, vi } from 'vitest';

import { createRegistry } from '../../../window/commands/registry.ts';
import { DeleteTermDialog } from './DeleteTerm.tsx';
import { deleteStore, deleteWith, forgetDelete } from './remove.ts';

vi.mock('./follow.ts', () => ({ drawnIn: () => undefined }));

/** How many deletes main was asked for. */
let deletes = 0;

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  createRegistry([], 'mac');
});

/** Draws the dialog, open on bucket: its "Delete term". */
function render(): HTMLButtonElement {
  deletes = 0;
  const host = document.createElement('div');
  host.id = 'root';
  document.body.append(host);
  const root = createRoot(host);
  const undo = deleteWith({
    remove: () => {
      deletes += 1;
      return Promise.resolve({ kind: 'saved' });
    },
    check: () => Promise.resolve({ kind: 'saved' }),
    draft: () => Promise.reject(new Error('Nothing to read.')),
  });
  onTestFinished(() => {
    act(() => forgetDelete());
    undo();
    act(() => root.unmount());
    host.remove();
  });
  act(() => root.render(<DeleteTermDialog />));
  act(() =>
    deleteStore.setState({
      open: {
        session: 1,
        tab: 'g1',
        repository: { owner: 'rozed-dev', name: 'e2e' },
        login: 'ravi-k',
        key: 'bucket',
        term: 'bucket',
        waits: null,
        suggests: false,
        base: { definition: 'The tokens a tenant has.', aliases: [] },
        conflict: undefined,
        step: { kind: 'ask' },
      },
    }),
  );
  const main = [
    ...document.querySelectorAll<HTMLButtonElement>('[data-testid="delete-term"] button'),
  ];
  return main.find((each) => each.textContent?.startsWith('Delete term'))!;
}

test('deletes on `⌘⏎`, with a button that says it destroys something', () => {
  const button = render();
  expect(button.className).toContain('bg-danger-bg');
  act(() => {
    button.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }),
    );
  });
  expect(deletes).toBe(1);
});
