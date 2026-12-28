// @vitest-environment jsdom
// A review thread's card in the diff: its comments with their authors' avatars, when each was
// written and its text, as the caller draws it, and its one line while it's collapsed.

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, onTestFinished, test, vi } from 'vitest';

import { installBridge } from '../../../window/test/bridge.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import type { ThreadCommentRow, ThreadRow, ThreadsView } from '../contract.ts';
import { editing, replying } from './boxes.ts';
import { Card, ThreadCard } from './Card.tsx';
import { type Going, outbox, sentId, threadsWith } from './outbox.ts';
import { held } from './threads.ts';

vi.mock('../../../window/commands/registry.ts', () => ({
  registry: () => ({ keysOf: () => [], system: 'mac' }),
}));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  // Signed in as rozed-bot, who may reply.
  usePull: () => ({ acting: { kind: 'account', login: 'rozed-bot' } }),
}));

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

const NOW = Date.parse('2026-11-13T12:00:00Z');

function comment(overrides: Partial<ThreadCommentRow> = {}): ThreadCommentRow {
  return {
    id: 'C1',
    author: 'rozed-bot',
    authorType: 'User',
    body: 'Fixture C: Is doubling enough?',
    state: 'SUBMITTED',
    createdAt: '2026-11-13T11:55:00Z',
    url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r1',
    hidden: null,
    viewerCanUpdate: true,
    viewerCanDelete: true,
    review: null,
    ...overrides,
  };
}

function row(overrides: Partial<ThreadRow> = {}): ThreadRow {
  return {
    id: 'T1',
    path: 'src/backoff.ts',
    subject: 'LINE',
    side: 'RIGHT',
    startSide: null,
    line: 5,
    startLine: null,
    originalLine: 5,
    originalStartLine: null,
    outdated: false,
    resolved: false,
    currentOn: null,
    writtenOn: null,
    comments: [
      comment(),
      comment({ id: 'C2', author: 'mira', body: 'It is for three tries.', state: 'PENDING' }),
    ],
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
    ...overrides,
  };
}

/**
 * Draws a card of `thread`, each comment's text as `text: <its body>`, `excerpt` as the first
 * comment's opening, and `going` on its way.
 */
function drawn(
  thread: ThreadRow,
  open: boolean,
  onToggle: () => void = () => undefined,
  excerpt?: string,
  going?: readonly Going[],
) {
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  act(() =>
    root.render(
      <ThreadCard
        row={thread}
        open={open}
        onToggle={onToggle}
        author="rozed-bot"
        body={(each) => <p>text: {each.body}</p>}
        excerpt={excerpt}
        going={going}
        now={NOW}
      />,
    ),
  );
  onTestFinished(() => {
    act(() => root.unmount());
    element.remove();
  });
  return element;
}

test('an open thread shows each comment, by whom, when, and its text as the caller draws it', () => {
  const card = drawn(row(), true);
  expect(card.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe(
    'Unresolved thread by rozed-bot',
  );
  const text = card.textContent ?? '';
  expect(text).toContain('text: Fixture C: Is doubling enough?');
  expect(text).toContain('text: It is for three tries.');
  expect(text).toContain('5 min ago');
  // The pull request's author is marked; a comment in a pending review says so.
  expect(text).toContain('Author');
  expect(text).toContain('Pending');
  const avatar = card.querySelector('img');
  expect(avatar?.getAttribute('src')).toMatch(/^lo-image:\/\/avatar\/rozed-bot/);
});

test('a collapsed thread is one line, its first comment cut short, that opens it', () => {
  const toggled = vi.fn<() => void>();
  const opening = `Fixture C: ${'word '.repeat(20)}…`;
  const card = drawn(
    row({ resolved: true, comments: [comment({ body: '**Fixture C:** `word`' })] }),
    false,
    toggled,
    opening,
  );
  const line = card.querySelector<HTMLButtonElement>('button[aria-expanded="false"]');
  expect(line?.textContent).toContain('Resolved');
  expect(line?.textContent).toContain(opening);
  // What it shows of the comment is the opening it was given, never the comment's Markdown.
  expect(line?.textContent).not.toContain('**');
  expect(card.textContent).not.toContain('text:');
  act(() => line?.click());
  expect(toggled).toHaveBeenCalledOnce();
});

test('a collapsed thread whose opening isn’t read yet shows its author alone', () => {
  const card = drawn(row({ comments: [comment({ body: '**Fixture C**' })] }), false);
  const line = card.querySelector<HTMLButtonElement>('button[aria-expanded="false"]');
  expect(line?.textContent).toContain('rozed-bot');
  expect(line?.textContent).not.toContain('Fixture C');
});

test('a thread GitHub put on a later revision than it was written on says which', () => {
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  act(() =>
    root.render(
      <ThreadCard
        row={row()}
        open
        onToggle={() => undefined}
        author="rozed-bot"
        body={(each) => <p>{each.body}</p>}
        landed="On r5"
        now={NOW}
      />,
    ),
  );
  expect(element.textContent).toContain('On r5');
  act(() => root.unmount());
  element.remove();
  expect(drawn(row(), true).textContent).not.toContain('On r5');
});

/**
 * A resolved-or-not thread's card while a resolve asked of it stands as `stands`, its control at
 * work unless `atWork` says not.
 */
function resolving(stands: 'sending' | 'notDone', atWork = true): HTMLElement {
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  act(() =>
    root.render(
      <ThreadCard
        row={row()}
        asked={{ thread: 'T1', comment: null, change: 'resolve', stands }}
        atWork={atWork}
        open
        onToggle={() => undefined}
        author="rozed-bot"
        body={(each) => <p>{each.body}</p>}
        login="rozed-bot"
        actions={{ onReply: () => undefined, onResolve: () => undefined }}
        now={NOW}
      />,
    ),
  );
  onTestFinished(() => {
    act(() => root.unmount());
    element.remove();
  });
  return element;
}

test('a resolve asked for shows at once, with the control at work, and goes back if it didn’t go', () => {
  const sending = resolving('sending');
  expect(sending.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe(
    'Resolved thread by rozed-bot',
  );
  const busy = sending.querySelector('button[aria-busy="true"]');
  expect(busy?.textContent).toContain('Resolving…');
  // GitHub never took it: the thread is as it was, with its control to ask again.
  const back = resolving('notDone');
  expect(back.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe(
    'Unresolved thread by rozed-bot',
  );
  expect(back.querySelector('button[aria-busy="true"]')).toBeNull();
  // GitHub took it, and the threads don't show it yet: still resolved, its control its own again.
  const taken = resolving('sending', false);
  expect(taken.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe(
    'Resolved thread by rozed-bot',
  );
  expect(taken.querySelector('button[aria-busy="true"]')).toBeNull();
});

test('a card drawn as its row goes, and comes back, draws nothing meanwhile', () => {
  installBridge();
  const tab: PullTab = {
    id: 'view-card',
    kind: 'pull',
    owner: 'rozed-dev',
    repo: 'e2e',
    number: 94,
  };
  const shown = (rows: ThreadRow[]) => {
    const threads: ThreadsView = {
      id: tab.id,
      status: 'ready',
      threads: rows,
      missing: 0,
      compared: null,
      problem: null,
    };
    held.set(tab.id, { threads });
  };
  shown([row()]);
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  onTestFinished(() => {
    act(() => root.unmount());
    element.remove();
    held.set(tab.id, {});
  });
  act(() => root.render(<Card tab={tab} id="T1" open onToggle={() => undefined} />));
  expect(element.querySelector('[data-comment="C1"]')).not.toBeNull();
  // Its only comment deleted elsewhere: the thread goes from what main sent, while it's drawn.
  act(() => shown([]));
  expect(element.innerHTML).toBe('');
  act(() => shown([row()]));
  expect(element.querySelector('[data-comment="C1"]')).not.toBeNull();
});

test('in a popover, only the box it holds takes a reply’s row or a comment’s place, not one open elsewhere', () => {
  installBridge();
  const tab: PullTab = {
    id: 'view-popover',
    kind: 'pull',
    owner: 'rozed-dev',
    repo: 'e2e',
    number: 94,
  };
  const threads: ThreadsView = {
    id: tab.id,
    status: 'ready',
    threads: [row()],
    missing: 0,
    compared: null,
    problem: null,
  };
  held.set(tab.id, { threads });
  // A reply and an edit of C1 open in the view, as in a diff out of sight.
  replying.set(tab.id, new Set(['T1']));
  editing.set(tab.id, new Set(['C1']));
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  onTestFinished(() => {
    act(() => root.unmount());
    element.remove();
    held.set(tab.id, {});
    replying.set(tab.id, new Set());
    editing.set(tab.id, new Set());
  });
  const draw = (popover: boolean, box?: { edits?: string }) =>
    act(() =>
      root.render(
        <Card tab={tab} id="T1" open popover={popover} onToggle={() => undefined} box={box} />,
      ),
    );
  const offers = () =>
    [...element.querySelectorAll('button')].some((button) =>
      button.textContent.startsWith('Reply'),
    );
  const shows = () => element.querySelector('[data-comment="C1"]') !== null;
  draw(true);
  expect(offers()).toBe(true);
  expect(shows()).toBe(true);
  // Its own reply's box takes the row's place; its own edit's, the comment's.
  draw(true, {});
  expect(offers()).toBe(false);
  draw(true, { edits: 'C1' });
  expect(shows()).toBe(false);
  // In the flow, one open anywhere in the view takes them.
  draw(false);
  expect(offers()).toBe(false);
  expect(shows()).toBe(false);
});

test('a card says the lines it’s on in its head where it’s on more than one, as a popover always does', () => {
  installBridge();
  const tab: PullTab = {
    id: 'view-lines',
    kind: 'pull',
    owner: 'rozed-dev',
    repo: 'e2e',
    number: 94,
  };
  const shown = (thread: ThreadRow) =>
    held.set(tab.id, {
      threads: {
        id: tab.id,
        status: 'ready',
        threads: [thread],
        missing: 0,
        compared: null,
        problem: null,
      },
    });
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  onTestFinished(() => {
    act(() => root.unmount());
    element.remove();
    held.set(tab.id, {});
  });
  const head = (popover: boolean) => {
    act(() =>
      root.render(<Card tab={tab} id="T1" open popover={popover} onToggle={() => undefined} />),
    );
    return element.querySelector('[role="group"]')?.firstElementChild?.textContent ?? '';
  };
  shown(row());
  expect(head(false)).not.toContain('Line');
  expect(head(true)).toContain('Line 5');
  shown(row({ startLine: 3, startSide: 'RIGHT', originalStartLine: 3 }));
  expect(head(false)).toContain('Lines 3–5');
  expect(head(true)).toContain('Lines 3–5');
});

test('a comment on its way is the card it will be, which is that card still once GitHub has it', () => {
  installBridge();
  const tab: PullTab = {
    id: 'view-going',
    kind: 'pull',
    owner: 'rozed-dev',
    repo: 'e2e',
    number: 94,
  };
  const going: Going = {
    send: 's1',
    place: {
      kind: 'thread',
      path: 'src/backoff.ts',
      commit: 'a'.repeat(40),
      lines: { start: null, end: { side: 'RIGHT', number: 5 } },
    },
    text: 'Is doubling enough?',
    author: 'rozed-bot',
    on: null,
    pending: false,
    state: 'sending',
    at: Date.now(),
  };
  /** Main's threads are `rows`, with `sent` on its way. */
  const shown = (rows: ThreadRow[], ...sent: Going[]) => {
    const threads: ThreadsView = {
      id: tab.id,
      status: 'ready',
      threads: threadsWith(rows, sent),
      missing: 0,
      compared: null,
      problem: null,
    };
    outbox.set(tab.id, sent);
    held.set(tab.id, { threads });
  };
  shown([], going);
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  onTestFinished(() => {
    act(() => root.unmount());
    element.remove();
    shown([]);
  });
  const draw = (id: string) =>
    act(() => root.render(<Card tab={tab} id={id} open onToggle={() => undefined} />));
  const comments = () => [...element.querySelectorAll<HTMLElement>('[data-comment]')];
  draw(sentId('s1'));
  const [drew] = comments();
  expect(drew?.dataset['comment']).toBe(sentId('s1'));
  expect(drew?.textContent).toContain('Sending…');
  // Its answer lost, Lo looks for it.
  act(() => shown([], { ...going, state: 'checking' }));
  expect(drew?.textContent).toContain('Checking…');
  // GitHub took it: its time shows from its answer on, before main's threads have it.
  act(() => shown([], { ...going, state: 'sent' }));
  expect(drew?.textContent).toMatch(/just now/);
  // Then it's GitHub's, under its ID, before the code view draws the card under it and after.
  const own = comment({ id: 'C9', body: going.text, sent: 's1' });
  act(() => shown([row({ id: 'T9', comments: [own] })]));
  expect(comments()).toEqual([drew]);
  expect(drew?.dataset['comment']).toBe('C9');
  draw('T9');
  expect(comments()).toEqual([drew]);
});

test('a comment whose edit is on its way says so in its time’s place, and no other does', () => {
  const place = { kind: 'edit', thread: 'T1', comment: 'C1' } as const;
  const edit: Going = {
    send: 'box',
    place,
    text: 'Edited',
    author: 'rozed-bot',
    on: null,
    pending: false,
    state: 'sending',
    at: Date.now(),
  };
  const words = (state: Going['state']) => {
    const card = drawn(row(), true, undefined, undefined, [{ ...edit, state }]);
    return [...card.querySelectorAll('[data-gives="time"]')].map((time) => time.textContent);
  };
  expect(words('sending')).toEqual([expect.stringContaining('Saving…'), '5 min ago']);
  expect(words('checking')).toEqual(['Checking…', '5 min ago']);
  expect(words('sent')).toEqual(['5 min ago', '5 min ago']);
});

test('when a comment was written, in the largest whole unit only', () => {
  const card = drawn(row({ comments: [comment({ createdAt: '2026-11-04T09:00:00Z' })] }), true);
  expect(card.textContent).toContain('9 d ago');
});
