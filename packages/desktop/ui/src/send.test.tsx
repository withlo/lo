// @vitest-environment jsdom
// The key that sends, as a dialog has it: which presses count, and what each is for.

import { act, type ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { cleanUp, click, press, render, rerender } from '../test/dom.ts';
import { pressedElsewhere, sinceSame } from './commands/press.ts';
import { Dialog, type DialogAction, type DialogState } from './Dialog.tsx';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

const run = vi.fn<() => void>();
const leave = vi.fn<(open: boolean, by: 'leave' | 'outside') => void>();

beforeEach(() => {
  run.mockClear();
  leave.mockClear();
  pressedElsewhere();
});

afterEach(() => {
  cleanUp();
  document.body.replaceChildren();
});

const merge = (
  action: Partial<DialogAction> = {},
  state: DialogState = 'ask',
  children?: ReactNode,
  open = true,
) => (
  <Dialog
    open={open}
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
/** `⌘⏎` in the dialog, or in `target`, on its own: never the last one doubled. */
const send = (target: Element = popup(), init: KeyboardEventInit = {}) => {
  pressedElsewhere();
  return press(target, 'Enter', { metaKey: true, ...init });
};
/** The pointer's `detail`th click in a row, on the main button. */
const clicked = (detail: number) =>
  act(() => {
    main().dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
  });
const settle = () => act(async () => {});
const later = () => new Promise((resolve) => setTimeout(resolve, 2));
/** `⌘⏎` pressed now, and not heard yet. */
const sending = () => new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true });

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
  expect(leave).toHaveBeenCalledWith(false, 'leave');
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

it('takes a click on a button that comes up under it only once that’s been there a moment, and a double click never', async () => {
  const clock = vi.spyOn(Event.prototype, 'timeStamp', 'get').mockReturnValue(1_000);
  const opener = document.createElement('button');
  document.body.append(opener);
  render(
    <Dialog
      open
      onOpenChange={leave}
      over={opener}
      title="Ready to merge"
      action={{ label: 'Merge #264', onRun: run }}
    />,
  );
  await settle();
  /** A click `ms` after the button came, the pointer's `detail`th in a row. */
  const clickedAt = (ms: number, detail: number) => {
    clock.mockReturnValue(1_000 + ms);
    clicked(detail);
  };
  // What opened it, clicked twice, however the system counts the clicks.
  clickedAt(120, 2);
  clickedAt(200, 1);
  clickedAt(400, 2);
  expect(run).not.toHaveBeenCalled();
  // A second click made on purpose.
  clickedAt(900, 1);
  expect(run).toHaveBeenCalledTimes(1);
  clock.mockRestore();
});

it('takes a key typed as soon as it’s there, and a click where nothing was clicked before', async () => {
  const clock = vi.spyOn(Event.prototype, 'timeStamp', 'get').mockReturnValue(1_000);
  render(merge());
  await settle();
  clock.mockReturnValue(1_010);
  send();
  expect(run).toHaveBeenCalledTimes(1);
  clicked(1);
  expect(run).toHaveBeenCalledTimes(2);
  // The second of a double click on what opened it still isn't its own.
  clicked(2);
  expect(run).toHaveBeenCalledTimes(2);
  clock.mockRestore();
});

it('takes a key where it opened by itself only once it’s been there a moment', async () => {
  const clock = vi.spyOn(Event.prototype, 'timeStamp', 'get').mockReturnValue(1_000);
  render(
    <Dialog
      open
      onOpenChange={leave}
      unasked
      title="Couldn’t merge #264"
      action={{ label: 'Merge #264', onRun: run }}
    />,
  );
  await settle();
  for (const ms of [10, 340]) {
    clock.mockReturnValue(1_000 + ms);
    send();
  }
  expect(run).not.toHaveBeenCalled();
  clock.mockReturnValue(1_360);
  send();
  expect(run).toHaveBeenCalledTimes(1);
  clock.mockRestore();
});

it('leaves every press to an action that keeps them, for what was on screen as each was made', async () => {
  const ran = vi.fn<(which: string) => void>();
  const refused = vi.fn<() => void>();
  const keeps = (which: string, action: Partial<DialogAction> = {}) =>
    merge({ keeps: true, onRun: () => ran(which), onRefused: refused, asks: undefined, ...action });
  const host = render(keeps('checked', { busy: true }));
  await settle();
  send();
  expect(ran.mock.calls).toEqual([['checked']]);
  // It says what it did with it: nothing waits here.
  expect(says()).toBe('Checking…');
  // Pressed as it was checked, and heard once something else came in its place.
  const event = sending();
  await later();
  rerender(host, keeps('read', { label: 'Merge 2 layers' }));
  pressedElsewhere();
  act(() => {
    popup().dispatchEvent(event);
  });
  expect(ran.mock.calls).toEqual([['checked'], ['checked']]);
  send();
  expect(ran.mock.calls.at(-1)).toEqual(['read']);
  rerender(host, keeps('read', { disabled: 'Offline' }));
  send();
  expect(ran).toHaveBeenCalledTimes(3);
  expect(refused).toHaveBeenCalledTimes(1);
});

it('hears a press as what was on screen as it was made, however often that has changed since, the button the same', async () => {
  const ran = vi.fn<(which: string) => void>();
  const sends = (which: string) => merge({ keeps: true, onRun: () => ran(which), asks: which });
  const host = render(sends('none'));
  await settle();
  const event = sending();
  await later();
  for (const which of ['1 comment', '2 comments']) rerender(host, sends(which));
  pressedElsewhere();
  act(() => {
    popup().dispatchEvent(event);
  });
  send();
  expect(ran.mock.calls).toEqual([['none'], ['2 comments']]);
});

it('takes a press made while the dialog was closed for nothing it showed before', async () => {
  const host = render(merge({ keeps: true }));
  await settle();
  rerender(host, merge({ keeps: true }, 'ask', undefined, false));
  await settle();
  await later();
  const event = sending();
  await later();
  rerender(host, merge({ keeps: true }));
  await settle();
  pressedElsewhere();
  act(() => {
    popup().dispatchEvent(event);
  });
  expect(run).not.toHaveBeenCalled();
  send();
  expect(run).toHaveBeenCalledTimes(1);
});

it('says `Close` beside an action that only looks, and which way it was left', async () => {
  const host = render(merge());
  await settle();
  const leaves = () => popup().querySelector<HTMLElement>('[data-lo-leave]')!;
  expect(leaves().textContent).toBe('CancelEsc');
  rerender(host, merge({ label: 'Check again', looks: true }));
  expect(leaves().textContent).toBe('CloseEsc');
  press(popup(), 'Escape');
  click(leaves());
  expect(leave.mock.calls).toEqual([
    [false, 'leave'],
    [false, 'leave'],
  ]);
  leave.mockClear();
  act(() => {
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      document.body.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
    }
  });
  expect(leave.mock.calls).toEqual([[false, 'outside']]);
});

it('takes `⌘⏎` after itself only once the button has been there a moment, as it is now', async () => {
  const clock = vi.spyOn(Event.prototype, 'timeStamp', 'get').mockReturnValue(1_000);
  pressedElsewhere();
  const opener = document.createElement('button');
  document.body.append(opener);
  /** `key` pressed `ms` after the first, in what's in front. */
  const at = (ms: number, key = 'Enter', init: KeyboardEventInit = { metaKey: true }) => {
    clock.mockReturnValue(1_000 + ms);
    press(document.body.querySelector('[role="dialog"]') ?? opener, key, init);
  };
  const host = render(<div />);
  document.addEventListener('keydown', sinceSame, { capture: true, once: true });
  // It opens the dialog, and comes again at once.
  at(0);
  rerender(host, merge());
  await settle();
  at(120);
  at(300);
  expect(run).not.toHaveBeenCalled();
  // Tapped on, it's counted from the button, not from the last tap.
  at(600);
  expect(run).toHaveBeenCalledTimes(1);
  // After another key, it goes as fast as it's typed.
  at(1_100, 'Tab', {});
  at(1_120, 'Meta', { metaKey: true });
  at(1_140);
  expect(run).toHaveBeenCalledTimes(2);
  // Pressed again long after, it still sends nothing that has only just come up.
  clock.mockReturnValue(4_000);
  rerender(host, merge({ label: 'Merge 2 layers' }));
  await settle();
  at(3_100);
  expect(run).toHaveBeenCalledTimes(2);
  at(3_500);
  expect(run).toHaveBeenCalledTimes(3);
  // Nor what the same button does now.
  clock.mockReturnValue(5_000);
  rerender(host, merge({ label: 'Merge 2 layers', asks: 'r6 into main' }));
  await settle();
  at(4_100);
  expect(run).toHaveBeenCalledTimes(3);
  clock.mockRestore();
});

it('steps to the next choice with `⇥` from anywhere in it, and back with `⇧⇥`', async () => {
  const step = vi.fn<(by: 1 | -1) => void>();
  render(
    <Dialog open onOpenChange={leave} title="Review" onStep={step}>
      <input aria-label="Summary" />
    </Dialog>,
  );
  await settle();
  const field = popup().querySelector('input')!;
  expect(press(field, 'Tab').defaultPrevented).toBe(true);
  press(field, 'Tab', { shiftKey: true });
  press(field, 'Tab', { ctrlKey: true });
  expect(step.mock.calls).toEqual([[1], [-1]]);
});

it('hangs from the control it’s over, its buttons in its head over it, and the view behind it live', async () => {
  const opener = document.createElement('button');
  document.body.append(opener);
  opener.getBoundingClientRect = () => new DOMRect(700, 40, 100, 28);
  Object.defineProperty(document.documentElement, 'clientWidth', { value: 1_000 });
  const review = (description?: string) => (
    <Dialog
      open
      onOpenChange={leave}
      over={opener}
      title="Review"
      description={description}
      action={{ label: 'Approve', onRun: run }}
    >
      <p>Summary</p>
    </Dialog>
  );
  const host = render(review());
  await settle();
  const place = popup().parentElement!;
  // The main button's top and end are the control's: 12 px of room round it.
  expect([place.style.paddingTop, place.style.paddingRight]).toEqual(['28px', '188px']);
  const first = popup().firstElementChild!;
  expect(first.contains(main())).toBe(true);
  // Its line is over the button, which stays where it is: 24 px of its own.
  rerender(host, review('#264 at r5'));
  expect(place.style.paddingTop).toBe('4px');
  const head = first.textContent ?? '';
  expect(head.indexOf('#264 at r5')).toBeLessThan(head.indexOf('Review'));
  expect(popup().getAttribute('aria-describedby')).toBeTruthy();
  expect(document.querySelector('.move-scrim')).toBeNull();
  expect(popup().getAttribute('aria-modal')).toBeNull();
  Reflect.deleteProperty(document.documentElement, 'clientWidth');
});

/** The room after the dialog, which says where it ends. */
function end(): string {
  return popup().parentElement!.style.paddingRight;
}

it('puts its main button where a control wider than it was clicked, and never past that control’s end', async () => {
  const opener = document.createElement('button');
  document.body.append(opener);
  opener.getBoundingClientRect = () => new DOMRect(300, 40, 500, 28);
  Object.defineProperty(document.documentElement, 'clientWidth', { value: 1_000 });
  const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(120);
  const hung = (at?: number) => (
    <Dialog
      open
      onOpenChange={leave}
      over={opener}
      at={at}
      title="Ready to merge"
      action={{ label: 'Merge #264', onRun: run }}
    />
  );
  const host = render(hung(400));
  await settle();
  // It ends at 460, half its width past the click, with 12 px of room round it.
  expect(end()).toBe('528px');
  rerender(host, hung(790));
  expect(end()).toBe('188px');
  rerender(host, hung());
  expect(end()).toBe('188px');
  width.mockRestore();
  Reflect.deleteProperty(document.documentElement, 'clientWidth');
});

/** What a screen reader hears of `button`. */
function spoken(button: HTMLElement): string {
  const all = button.cloneNode(true);
  if (!(all instanceof HTMLElement)) return '';
  for (const hidden of all.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return all.textContent;
}

it('hung from the header, leaves by the word it’s given, with room for the longer one', async () => {
  const hung = (leaves: 'Cancel' | 'Close' | undefined, busy = true) => (
    <Dialog
      open
      onOpenChange={leave}
      over={document.body}
      title="Submit review"
      leaves={leaves}
      action={{ label: 'Approve', onRun: run, busy }}
    />
  );
  const host = render(hung(undefined));
  await settle();
  const leaves = () => popup().querySelector<HTMLElement>('[data-lo-leave]')!;
  expect(spoken(leaves())).toBe('Cancel');
  rerender(host, hung('Close'));
  expect(spoken(leaves())).toBe('Close');
  // Cancel's room is kept, so nothing beside it moves.
  expect(leaves().textContent).toBe('CloseCancelEsc');
  rerender(host, hung('Cancel'));
  expect(leaves().textContent).toBe('CancelEsc');
  click(leaves());
  expect(leave.mock.calls).toEqual([[false, 'leave']]);
});

it('has its keys in the scope it’s given, and with nothing to send only Close', async () => {
  render(
    <Dialog
      open
      onOpenChange={leave}
      over={document.body}
      scope="merge"
      title="Auto-merge is on"
    />,
  );
  await settle();
  expect(popup().getAttribute('data-lo-scope')).toBe('merge');
  expect(popup().querySelectorAll('button')).toHaveLength(1);
  expect(spoken(main())).toBe('Close');
  send();
  expect(leave).not.toHaveBeenCalled();
  click(main());
  expect(leave.mock.calls).toEqual([[false, 'leave']]);
});

it('takes a press heard late for what was on screen as it was made', async () => {
  const host = render(merge({ busy: true, asks: 'r5 into main' }));
  await settle();
  /** `⌘⏎` pressed now, and heard once `then` is drawn. */
  const late = async (then: ReactNode) => {
    const event = sending();
    await later();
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

it('takes a press made after the one that opens or changes it, however late that’s drawn', async () => {
  const host = render(<div />);
  /** `⌘⏎` pressed `when` against the click that draws `then`, and heard once that's drawn. */
  const pressed = async (when: 'before' | 'after', then: ReactNode, clicks = true) => {
    const before = sending();
    await later();
    const opens = new MouseEvent('click', { bubbles: true });
    await later();
    const after = sending();
    await later();
    const draw = () => rerender(host, then);
    if (clicks) {
      document.body.addEventListener('click', draw, { once: true });
      document.body.dispatchEvent(opens);
    } else draw();
    pressedElsewhere();
    act(() => {
      popup().dispatchEvent(when === 'before' ? before : after);
    });
  };
  await pressed('before', merge());
  expect(run).not.toHaveBeenCalled();
  rerender(host, <div />);
  await pressed('after', merge());
  expect(run).toHaveBeenCalledTimes(1);
  await pressed('after', merge({ asks: 'r5 into main, as a squash' }));
  expect(run).toHaveBeenCalledTimes(2);
  // Nobody asked for this change, nor opened this one.
  await pressed('after', merge({ asks: 'r6 into main, as a squash' }), false);
  rerender(host, <div />);
  await pressed('after', merge(), false);
  expect(run).toHaveBeenCalledTimes(2);
});
