// @vitest-environment jsdom
// Delete term as it's drawn: a held key presses nothing in it, the `⏎` that opened it from a menu too.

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

/** Presses ⏎ on `button`, a press or, held, a repeat of one, as Chromium does: a click unless stopped. */
function enter(button: HTMLButtonElement, repeat: boolean): void {
  act(() => {
    const init = { key: 'Enter', bubbles: true, cancelable: true, repeat };
    if (button.dispatchEvent(new KeyboardEvent('keydown', init))) button.click();
  });
}

test('deletes on a fresh ⏎, and never on one held from before it opened', () => {
  const button = render();
  enter(button, true);
  enter(button, true);
  expect(deletes).toBe(0);
  enter(button, false);
  expect(deletes).toBe(1);
});

test('lets a held key go on outside it, once it’s closed', async () => {
  render();
  await act(async () => forgetDelete());
  const event = new KeyboardEvent('keydown', {
    key: 'j',
    bubbles: true,
    cancelable: true,
    repeat: true,
  });
  const heard = vi.fn<() => void>();
  document.body.addEventListener('keydown', heard, { once: true });
  document.body.dispatchEvent(event);
  expect(heard).toHaveBeenCalledOnce();
});
