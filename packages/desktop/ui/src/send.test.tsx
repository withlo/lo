// @vitest-environment jsdom
// The key that sends, as a dialog has it: which presses count, and what each is for.

import { act, type ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { cleanUp, click, press, render, rerender } from '../test/dom.ts';
import { Dialog, type DialogAction, type DialogState } from './Dialog.tsx';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

const run = vi.fn<() => void>();
const leave = vi.fn<(open: boolean) => void>();

beforeEach(() => {
  run.mockClear();
  leave.mockClear();
});

afterEach(() => {
  cleanUp();
  document.body.replaceChildren();
});

const merge = (
  action: Partial<DialogAction> = {},
  state: DialogState = 'ask',
  children?: ReactNode,
) => (
  <Dialog
    open
    onOpenChange={leave}
    title="Merge #264?"
    state={state}
    action={{
      label: 'Merge #264',
      working: 'Checking…',
      pressed: 'Merging…',
      onRun: run,
      ...action,
    }}
  >
    {children}
  </Dialog>
);

const popup = () => document.body.querySelector<HTMLElement>('[role="dialog"]')!;
/** The main button: the last in its foot. */
const main = () => [...popup().querySelectorAll('button')].at(-1)!;
/** What it says, and whether it's at work. */
const says = () => {
  const [rest, work] = main().querySelectorAll('span > span');
  return main().getAttribute('aria-busy') === 'true' ? work?.textContent : rest?.textContent;
};
/** `⌘⏎` in the dialog, or in `target`. */
const send = (target: Element = popup(), init: KeyboardEventInit = {}) =>
  press(target, 'Enter', { metaKey: true, ...init });
const settle = () => act(async () => {});

it('presses the main button from anywhere in the dialog, and shows its key there', async () => {
  render(merge({}, 'ask', <input aria-label="Title" />));
  await settle();
  expect(main().querySelector('kbd')?.textContent).toBe('⌘⏎');
  const heard = send(popup().querySelector('input')!);
  expect(run).toHaveBeenCalledTimes(1);
  // What has focus never hears it.
  expect(heard.defaultPrevented).toBe(true);
  send();
  expect(run).toHaveBeenCalledTimes(2);
  // The page has the key where nothing in it has focus, but not what's over the dialog.
  send(document.body);
  expect(run).toHaveBeenCalledTimes(3);
  const over = document.createElement('div');
  document.body.append(over);
  send(over);
  expect(run).toHaveBeenCalledTimes(3);
});

it('takes no other `⏎` for it, nor a key held down', async () => {
  render(merge());
  await settle();
  press(popup(), 'Enter');
  send(popup(), { repeat: true });
  send(popup(), { shiftKey: true });
  send(popup(), { ctrlKey: true });
  send(popup(), { isComposing: true });
  expect(run).not.toHaveBeenCalled();
  // Held on the button, the press that would come again is dropped.
  expect(press(main(), 'Enter', { repeat: true }).defaultPrevented).toBe(true);
  expect(press(main(), ' ', { repeat: true }).defaultPrevented).toBe(true);
  // On a button the reader went to, it's that button's own.
  expect(press(main(), 'Enter').defaultPrevented).toBe(false);
});

it('does what the button does: nothing while it works, why it can’t yet, and Done', async () => {
  const refused = vi.fn<() => void>();
  const host = render(merge({ disabled: 'Type 264 first', onRefused: refused }));
  await settle();
  send();
  expect(refused).toHaveBeenCalledTimes(1);
  rerender(host, merge({}, 'working'));
  send();
  rerender(host, merge({ again: null }, 'failed'));
  send();
  expect(run).not.toHaveBeenCalled();
  rerender(host, merge({}, 'done'));
  send();
  expect(leave).toHaveBeenCalledWith(false);
});

it('keeps a press made while it’s checked, and sends once the check ends with nothing changed', async () => {
  const host = render(merge({ busy: true, asks: 'r5 into main' }));
  await settle();
  expect(says()).toBe('Checking…');
  send();
  send();
  expect(run).not.toHaveBeenCalled();
  // It answers at the press.
  expect(says()).toBe('Merging…');
  rerender(host, merge({ asks: 'r5 into main' }));
  await settle();
  expect(run).toHaveBeenCalledTimes(1);
  rerender(host, merge({ asks: 'r5 into main' }));
  await settle();
  expect(run).toHaveBeenCalledTimes(1);
});

it('drops a press made while it’s checked once what it was for has changed', async () => {
  const host = render(merge({ busy: true, asks: 'r5 into main' }));
  await settle();
  const changes: ReactNode[] = [
    merge({ asks: 'r6 into main' }),
    // Read, more goes with it than it said.
    merge(),
    merge({ asks: 'r5 into main', label: 'Merge 2 layers' }),
    merge({ asks: 'r5 into main' }, 'failed'),
    merge({}, 'working'),
  ];
  for (const change of changes) {
    click(main());
    expect(says()).toBe('Merging…');
    rerender(host, change);
    await settle();
    // Nor does it wait for the next check.
    rerender(host, merge({ busy: true, asks: 'r5 into main' }));
    await settle();
    expect(says()).toBe('Checking…');
    rerender(host, merge({ asks: 'r5 into main' }));
    await settle();
    expect(run).not.toHaveBeenCalled();
    rerender(host, merge({ busy: true, asks: 'r5 into main' }));
  }
});

it('takes a press heard late for what was on screen as it was made', async () => {
  const host = render(merge({ busy: true, asks: 'r5 into main' }));
  await settle();
  /** `⌘⏎` pressed now, and heard once `then` is drawn. */
  const late = async (then: ReactNode) => {
    const event = new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true });
    await new Promise((resolve) => setTimeout(resolve, 2));
    rerender(host, then);
    act(() => {
      popup().dispatchEvent(event);
    });
  };
  // The check ended meanwhile, with nothing changed.
  await late(merge({ asks: 'r5 into main' }));
  expect(run).toHaveBeenCalledTimes(1);
  // It failed meanwhile: "Try again" wasn't there to press.
  await late(merge({}, 'failed'));
  // Nor was the plan that came after the one it was for.
  await late(merge({ asks: 'r6 into main' }));
  expect(run).toHaveBeenCalledTimes(1);
});
