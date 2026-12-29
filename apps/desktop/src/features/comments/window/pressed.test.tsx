// @vitest-environment jsdom
// Changes asked from what's drawn, each by its key or its button: `x` in the threads panel's list,
// which acts on the thread the keyboard was put on however often it's pressed; a command from what
// opens over the list, which acts on the thread it opened on; `x` on a thread's line, which only opens
// the thread at first; and "Try again" on a card whose change was refused, which asks for it once, and
// keeps saying so where it can't.

import { listen, menuSections, NO_TARGET, type Target } from '@lo/ui/commands';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  onTestFinished,
  test,
  vi,
} from 'vitest';

import { closeMenu, openMenu } from '../../../window/commands/menus.tsx';
import { notice } from '../../../window/commands/notices.tsx';
import { closeOverlay, openPalette, overlay } from '../../../window/commands/overlays.tsx';
import { createRegistry, registry } from '../../../window/commands/registry.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import type { ActOutcome, ThreadRow } from '../contract.ts';
import { cancelDelete, deleteAsking, leaveActs } from './acts.ts';
import { Card } from './Card.tsx';
import feature from './index.ts';
import { focusedRows, leftRows } from './panel.ts';
import type * as Popover from './popover.ts';
import { takeThreads } from './threads.ts';
import { ThreadsPanel } from './ThreadsPanel.tsx';

const TAB: PullTab = {
  id: 'view-pressed',
  kind: 'pull',
  owner: 'rozed-dev',
  repo: 'e2e',
  number: 94,
};

/** Whether GitHub answers, as the view's connection has it. */
let connection: 'live' | 'offline' = 'live';
/** What main answers a resolve with. */
let outcome: ActOutcome = { kind: 'done' };

const bridge = installBridge({ 'comments.resolve': () => outcome });

vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => TAB,
  pullOf: () => ({ acting: { kind: 'account', login: 'rozed-bot' } }),
  usePull: () => ({ acting: { kind: 'account', login: 'rozed-bot' } }),
  runOf: () => undefined,
  sendsOff: () => (connection === 'live' ? undefined : 'Offline'),
}));

/** What `x` on a thread's line finds of the thread's popover, where a test says. */
let pins: ReturnType<typeof Popover.pinFirst> | undefined;

vi.mock('./popover.ts', async (original) => {
  const real = await original<typeof Popover>();
  const pinFirst: typeof real.pinFirst = (...at) => pins ?? real.pinFirst(...at);
  return { ...real, pinFirst };
});

let stopKeys: () => void = () => {};

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  stopKeys = listen(window, createRegistry(feature.commands, 'mac'));
});

afterAll(() => stopKeys());

beforeEach(() => {
  connection = 'live';
  outcome = { kind: 'done' };
  bridge.calls.length = 0;
});

afterEach(() => {
  leaveActs(TAB.id);
  focusedRows.set(TAB.id, undefined);
  leftRows.set(TAB.id, undefined);
});

/** Thread `id`, of one comment of the reader's, resolved or not. */
function row(id: string, resolved = false): ThreadRow {
  return {
    id,
    path: 'src/retry.ts',
    subject: 'LINE',
    side: 'RIGHT',
    startSide: null,
    line: 4,
    startLine: null,
    originalLine: 4,
    originalStartLine: null,
    outdated: false,
    resolved,
    currentOn: null,
    writtenOn: null,
    comments: [
      {
        id: `C${id}`,
        author: 'rozed-bot',
        authorType: 'User',
        body: '',
        state: 'SUBMITTED',
        createdAt: '2026-11-13T11:55:00Z',
        url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r1',
        hidden: null,
        viewerCanUpdate: true,
        viewerCanDelete: true,
        review: null,
      },
    ],
    viewerCanReply: true,
    viewerCanResolve: !resolved,
    viewerCanUnresolve: resolved,
  };
}

/** Thread `id`, of someone else's comments `ids` alone. */
function theirs(id: string, ...ids: string[]): ThreadRow {
  const thread = row(id);
  const comments = ids.map((each) => ({ ...thread.comments[0]!, id: each, author: 'camchenry' }));
  return { ...thread, comments };
}

/** Why Edit comment and Delete comment are dimmed in the menu of `thread`'s row, if they are. */
function dimmed(thread: string): (string | undefined)[] {
  return menuSections(registry(), { kind: 'thread', thread, row: true })
    .flat()
    .filter(({ id }) => id === 'comments.edit' || id === 'comments.remove')
    .map(({ disabled }) => disabled);
}

/** Main's threads are `threads`. */
function mainHas(...threads: ThreadRow[]): void {
  act(() => {
    takeThreads({
      id: TAB.id,
      status: 'ready',
      threads,
      missing: 0,
      compared: null,
      problem: null,
    });
  });
}

/** Draws `node` on the page until the test ends. */
function render(node: ReactNode): HTMLElement {
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  onTestFinished(() => {
    act(() => root.unmount());
    element.remove();
  });
  act(() => root.render(node));
  return element;
}

/** Draws the panel, with focus in its list. */
function panel(): HTMLElement {
  const list = render(<ThreadsPanel tab={TAB} />).querySelector<HTMLElement>(
    '[data-lo-scope="threads"]',
  )!;
  act(() => list.focus());
  return list;
}

/** The threads `list` lists, the one the keyboard is on in brackets. */
function listed(list: HTMLElement): string {
  const on = list.getAttribute('aria-activedescendant');
  return [...list.querySelectorAll<HTMLElement>('[role="option"]')]
    .map(({ id, dataset: { key = '' } }) => (id === on ? `[${key}]` : key))
    .join(' ');
}

/** Does `press`, and lets main answer what it asks. */
function pressed(press: () => void): Promise<void> {
  return act(async () => {
    press();
    await new Promise((resolve) => setTimeout(resolve));
  });
}

/** Presses letter `key` where focus is. */
function pressKey(key: string): Promise<void> {
  const init = { key, code: `Key${key.toUpperCase()}`, bubbles: true, cancelable: true };
  return pressed(() => {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', init));
  });
}

/** Presses `x` where focus is. */
function pressX(): Promise<void> {
  return pressKey('x');
}

/** What main was asked to resolve, or not to: the thread, after `un` where it's to unresolve it. */
function asked(): string[] {
  return bridge.calls.flatMap(([channel, input]) => {
    if (channel !== 'comments.resolve') return [];
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the contract's own.
    const { thread, resolved } = input as { thread: string; resolved: boolean };
    return [resolved ? thread : `un ${thread}`];
  });
}

test('`x` twice in the panel resolves a thread and takes it back, though its filter lists it no more', async () => {
  mainHas(row('T1'), row('T2'));
  const list = panel();
  expect(listed(list)).toBe('[T1] T2');
  await pressX();
  expect(listed(list)).toBe('[T1] T2');
  mainHas(row('T1', true), row('T2'));
  expect(listed(list)).toBe('[T1] T2');
  await pressX();
  expect(asked()).toEqual(['T1', 'un T1']);
});

/** Presses `x` on the line thread `thread` is on. */
function pressXOn(thread: string) {
  const at = { file: 'd0', side: 'new', line: 4 } as const;
  return pressed(() =>
    registry().run('comments.resolve', { kind: 'line', at, thread }, undefined, true),
  );
}

test('`x` on a thread’s line opens the thread, and says the next press resolves it, or unresolves it', async () => {
  mainHas(row('T1'), row('T2', true));
  onTestFinished(() => {
    pins = undefined;
  });
  pins = 'pinned';
  await pressXOn('T1');
  expect(notice()?.title).toBe('Press `x` again to resolve');
  await pressXOn('T2');
  expect(notice()?.title).toBe('Press `x` again to unresolve');
  expect(asked()).toEqual([]);
  // Open, it's resolved.
  pins = 'shown';
  await pressXOn('T1');
  expect(asked()).toEqual(['T1']);
});

test('the last thread resolved goes as focus leaves the list, and not as the window loses it', async () => {
  mainHas(row('T1'));
  const list = panel();
  await pressX();
  mainHas(row('T1', true));
  expect(listed(list)).toBe('[T1]');
  // The window goes behind another: the list has focus still.
  act(() => {
    list.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  expect(listed(list)).toBe('[T1]');
  const diff = document.createElement('button');
  document.body.append(diff);
  onTestFinished(() => diff.remove());
  act(() => diff.focus());
  expect(listed(list)).toBe('');
  expect(list.textContent).toContain('1 thread resolved');
});

test('the thread stays under what opens over the list, whose command acts on it though it’s gone since', async () => {
  mainHas(row('T1'), row('T2'));
  const list = panel();
  await pressX();
  mainHas(row('T1', true), row('T2'));
  const over = document.createElement('button');
  document.body.append(over);
  onTestFinished(() => over.remove());
  /** Opens something over the list, which takes focus, then has `close` close it, giving it back. */
  const opens = (open: () => void, close: () => void) => {
    act(() => {
      open();
      over.focus();
    });
    expect(listed(list)).toBe('[T1] T2');
    act(() => {
      close();
      list.focus();
    });
    expect(listed(list)).toBe('[T1] T2');
  };
  let target: Target = NO_TARGET;
  opens(() => {
    openPalette();
    target = overlay()?.target ?? NO_TARGET;
  }, closeOverlay);
  opens(() => expect(openMenu(target, { x: 0, y: 0 })).toBe(true), closeMenu);
  opens(() => {
    registry().run('comments.remove', target);
    expect(deleteAsking()?.which).toBe('It started the thread on retry.ts, line 4.');
  }, cancelDelete);
  act(() => over.focus());
  expect(listed(list)).toBe('[T2]');
  await pressed(() => registry().run('comments.resolve', target, undefined, true));
  expect(asked()).toEqual(['T1', 'un T1']);
});

test('Edit and Delete are dimmed on a thread with no comment of yours, as `i` and `dd` say', async () => {
  mainHas(theirs('T1', 'C1'), theirs('T2', 'C2', 'C3'), row('T3'));
  const list = panel();
  expect(dimmed('T1')).toEqual(['This comment isn’t yours', 'This comment isn’t yours']);
  const none = 'None of these comments are yours';
  expect(dimmed('T2')).toEqual([none, none]);
  expect(dimmed('T3')).toEqual([undefined, undefined]);
  await pressKey('d');
  await pressKey('d');
  expect(notice()?.title).toBe('This comment isn’t yours');
  await pressKey('j');
  expect(listed(list)).toBe('T1 [T2] T3');
  await pressKey('i');
  expect(notice()?.title).toBe(none);
  expect(deleteAsking()).toBeUndefined();
});

test('"Try again" on a card asks for the change once, and stays where it can’t be asked', async () => {
  mainHas(row('T1'));
  const card = render(<Card tab={TAB} id="T1" open onToggle={() => undefined} />);
  outcome = { kind: 'refused', refusal: { kind: 'github', message: 'GitHub refused it.' } };
  const button = (name: string) =>
    [...card.querySelectorAll('button')].find((each) => each.textContent.startsWith(name));
  await pressed(() => button('Resolve')?.click());
  expect(card.textContent).toContain('GitHub refused it.');
  connection = 'offline';
  await pressed(() => button('Try again')?.click());
  expect(asked()).toEqual(['T1']);
  expect(card.textContent).toContain('GitHub refused it.');
  connection = 'live';
  outcome = { kind: 'done' };
  await pressed(() => button('Try again')?.click());
  expect(asked()).toEqual(['T1', 'T1']);
  expect(card.textContent).not.toContain('GitHub refused it.');
  expect(button('Try again')).toBeUndefined();
});
