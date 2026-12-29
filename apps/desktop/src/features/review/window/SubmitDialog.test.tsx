// @vitest-environment jsdom
// The submit dialog: Comment, Approve and Request changes on someone else's pull request, and on
// your own, Approve and Request changes dimmed with why; its main button named for the verdict,
// which `⇥` changes from anywhere in it, and `⌘⏎` presses; and what a press that can't go says.

import { act, type Ref } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest';

import { createRegistry } from '../../../window/commands/registry.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import type { ThreadRow } from '../../comments/contract.ts';
import type * as CommentsShared from '../../comments/window/shared.ts';
import type { ReviewNow } from '../../comments/window/shared.ts';
import type * as MergeShared from '../../merge/window/shared.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { ReviewEventRow, SubmitRefusal } from '../contract.ts';
import { summaryBox } from './actions.ts';
import feature from './index.ts';
import { pendings, reviewStore, sents, submitting } from './store.ts';
import { SubmitDialog } from './SubmitDialog.tsx';

const HEAD = 'a'.repeat(40);

const author = vi.hoisted(() => ({ now: 'mira-chen' }));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  pullOf: () => ({
    acting: { kind: 'account', login: 'rozed-bot' },
    connection: { kind: 'live' },
    header: { state: 'open', author: author.now },
    shown: 'a'.repeat(40),
  }),
  runOf: () => undefined,
  tabHolding: () => ({ id: 'v0', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 94 }),
}));

const NONE_LEFT = vi.hoisted(() => ({ unsent: 0, unconfirmed: 0, unsaved: 0, unsure: 0 }));

/** What goes with a review now, and the comments that can be shown, to send again, and those that were. */
const written = vi.hoisted(() => ({
  now: { threads: [], checked: new Map(), left: NONE_LEFT } as ReviewNow,
  unsent: [] as string[],
  shown: [] as string[],
}));
vi.mock('../../comments/window/shared.ts', async (original) => ({
  ...(await original<typeof CommentsShared>()),
  reviewNow: () => written.now,
  useReviewNow: () => written.now,
  showing: (_view: string, ids: readonly string[]) => {
    const id = ids.find((each) => written.unsent.includes(each));
    return id === undefined ? undefined : () => written.shown.push(id);
  },
}));

/** What merges the pull request though changes are requested, if anything. */
const merges = vi.hoisted(() => ({ past: undefined as MergeShared.MergesItself | undefined }));
vi.mock('../../merge/window/shared.ts', async (original) => ({
  ...(await original<typeof MergeShared>()),
  useMergesPast: () => merges.past,
}));

// The summary's editor is the comment box's, tested with it.
vi.mock('./Summary.tsx', () => ({
  Summary: ({ editor }: { editor: Ref<HTMLTextAreaElement> }) => (
    <textarea ref={editor} aria-label="Summary" />
  ),
}));

const bridge = installBridge({
  'review.submit': () => new Promise(() => undefined),
  'review.names': () => undefined,
  'review.takeBack': () => true,
  'tab.openExternal': () => undefined,
});

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  createRegistry(feature.commands, 'mac');
});

afterEach(() => {
  written.now = { threads: [], checked: new Map(), left: NONE_LEFT };
  written.unsent = [];
  written.shown = [];
  merges.past = undefined;
  act(() => {
    reviewStore.setState({ dialog: undefined });
    sents.set('v0', undefined);
    submitting.set('v0', null);
  });
});

/**
 * Draws the dialog on `event`, on a pull request `by` someone, with `comments` pending, as the key
 * `opener` opens it, or `back` or `again` by itself.
 */
function render(
  event: ReviewEventRow,
  by = 'mira-chen',
  comments = 2,
  opener = OPEN,
  back = false,
  again = false,
): void {
  author.now = by;
  const host = document.createElement('div');
  host.id = 'root';
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  act(() => {
    summaryBox('v0').took('');
    pendings.set(
      'v0',
      comments === 0 ? { kind: 'none' } : { kind: 'pending', id: 'PRR_1', commit: HEAD, comments },
    );
    reviewStore.setState({
      dialog: {
        view: 'v0',
        number: 94,
        over: null,
        round: 1,
        as: 'rozed-bot',
        on: undefined,
        event,
        text: '',
        tried: false,
        back,
        again,
      },
    });
    root.render(<SubmitDialog />);
  });
  press(...opener);
}

/** `A`, which opens it. */
const OPEN: [string, KeyboardEventInit?] = ['A', { shiftKey: true }];

const dialog = () => document.querySelector<HTMLElement>('[data-testid="submit-review"]');
const verdicts = () => [...(dialog()?.querySelectorAll('[role="radio"]') ?? [])];
/** The dialog's buttons, by what a screen reader hears of them: not what's hidden, as their keys. */
const buttons = () =>
  [...(dialog()?.querySelectorAll('button:not([role])') ?? [])].map((button) => {
    const heard = button.cloneNode(true);
    if (!(heard instanceof HTMLElement)) return '';
    for (const hidden of heard.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
    return heard.textContent.trim();
  });
const press = (key: string, more: KeyboardEventInit = {}) =>
  act(() => {
    dialog()?.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }),
    );
  });

const status = () => dialog()?.querySelector('[role="status"]')?.textContent;
const summary = () => dialog()?.querySelector('textarea');

test('someone else’s pull request offers every verdict, and `⇥` goes round them, naming the button', () => {
  render('COMMENT');
  expect(verdicts().map((each) => each.textContent)).toEqual([
    'Approve',
    'Comment',
    'Request changes',
  ]);
  expect(dialog()?.textContent).toContain('e2e #94 · aaaaaaa');
  expect(dialog()?.textContent).toContain('2 pending comments');
  expect(buttons()).toEqual(['Cancel', 'Comment']);
  press('Tab');
  expect(buttons()).toEqual(['Cancel', 'Request changes']);
  press('Tab');
  expect(buttons()).toEqual(['Cancel', 'Approve']);
  expect(dialog()?.textContent).toContain('Approves the changes at aaaaaaa.');
  press('Tab');
  press('Tab', { shiftKey: true });
  expect(buttons()).toEqual(['Cancel', 'Approve']);
  press('Enter', { metaKey: true });
  expect(reviewStore.getState().dialog).toBeUndefined();
  expect(sents.get('v0')).toMatchObject({ event: 'APPROVE', on: HEAD, stage: 'going' });
});

test('Request changes warns of auto-merge that would merge it all the same, and still takes one press', () => {
  merges.past = 'autoMerge';
  render('COMMENT');
  const warns = '[role="status"].text-warning';
  expect(dialog()?.querySelector(warns)).toBeNull();
  press('Tab');
  expect(dialog()?.querySelector(warns)?.textContent).toContain('Auto-merge is on');
  press('Enter', { metaKey: true });
  expect(sents.get('v0')).toMatchObject({ event: 'REQUEST_CHANGES', stage: 'going' });
});

test('a press made while it’s checked goes at once, so nothing that closes the dialog loses it', () => {
  bridge.calls.length = 0;
  render('COMMENT', 'mira-chen', 0);
  act(() => pendings.set('v0', { kind: 'loading' }));
  expect(buttons()).toEqual(['Cancel', 'Checking…']);
  press('Enter', { metaKey: true });
  expect(reviewStore.getState().dialog).toBeUndefined();
  expect(bridge.calls.at(-1)).toMatchObject(['review.submit', { event: 'COMMENT', on: HEAD }]);
});

test('the revision it names stays on screen, so what’s reviewed never changes under the reader', () => {
  bridge.calls.length = 0;
  render('APPROVE');
  expect(bridge.calls).toEqual([['review.names', { id: 'v0', on: HEAD }]]);
  expect(reviewStore.getState().dialog?.on).toBe(HEAD);
});

test('`⌘⏎` that opened it, pressed again at once, submits nothing', () => {
  // Held a moment more, so the dialog, drawn by then, hears of it.
  render('COMMENT', 'mira-chen', 2, ['Enter', { metaKey: true, repeat: true }]);
  press('Enter', { metaKey: true });
  expect(reviewStore.getState().dialog).toBeDefined();
  expect(sents.get('v0')).toBeUndefined();
});

test('on your own pull request, Approve and Request changes are dimmed with why', () => {
  render('COMMENT', 'Rozed-Bot');
  expect(verdicts().map((each) => each.getAttribute('aria-description'))).toEqual([
    'Authors can’t approve their own pull request',
    null,
    'Authors can’t request changes on their own pull request',
  ]);
});

test('one Lo can’t read every comment of can be submitted on GitHub from beside why, or tried again', () => {
  render('APPROVE');
  const review = { id: 'PRR_1', commit: HEAD, comments: 2 };
  act(() =>
    sents.set('v0', {
      event: 'APPROVE',
      on: HEAD,
      pending: 'PRR_1',
      stage: 'failed',
      refusal: { kind: 'pendingUnread', review },
    }),
  );
  expect(buttons()).toEqual(['Submit it on GitHub', 'Close', 'Approve']);
  act(() => summary()?.focus());
  press('Tab', { shiftKey: true });
  expect(document.activeElement?.textContent).toBe('Submit it on GitHub');
  bridge.calls.length = 0;
  act(() => dialog()?.querySelector<HTMLButtonElement>('[role="alert"] ~ div button')?.click());
  expect(bridge.calls).toEqual([
    ['tab.openExternal', { url: 'https://github.com/rozed-dev/e2e/pull/94' }],
  ]);
});

test.each([
  [
    'Cancel',
    () => act(() => dialog()?.querySelector<HTMLButtonElement>('[data-lo-leave]')?.click()),
  ],
  ['`Esc`', () => press('Escape')],
])('while it waits for a comment, %s takes it back, and a click outside doesn’t', (_, leaves) => {
  render('APPROVE');
  bridge.calls.length = 0;
  act(() => {
    sents.set('v0', { event: 'APPROVE', on: HEAD, pending: 'PRR_1', stage: 'going' });
    submitting.set('v0', 'waiting');
  });
  expect(buttons()).toEqual(['Cancel', 'Checking…']);
  press('Enter', { metaKey: true });
  expect(bridge.calls).toEqual([]);
  leaves();
  expect(reviewStore.getState().dialog).toBeUndefined();
  expect(bridge.calls).toEqual([['review.takeBack', { id: 'v0' }]]);
});

test('Cancel takes it back for as long as it says Cancel, and once its answer is lost, it says Close', () => {
  render('APPROVE');
  bridge.calls.length = 0;
  act(() => {
    sents.set('v0', { event: 'APPROVE', on: HEAD, pending: 'PRR_1', stage: 'lost' });
    submitting.set('v0', 'checking');
  });
  expect(buttons()[0]).toBe('Close');
  act(() => {
    sents.set('v0', { event: 'APPROVE', on: HEAD, pending: 'PRR_1', stage: 'going' });
    submitting.set('v0', 'sending');
  });
  expect(buttons()).toEqual(['Cancel', 'Approving…']);
  press('Escape');
  expect(bridge.calls).toEqual([['review.takeBack', { id: 'v0' }]]);
});

/** A thread on line `line` of one pending comment of the reader's, `id`. */
function pendingThread(id: string, line: number): ThreadRow {
  const comment = { id, author: 'rozed-bot', body: `Says ${id}.`, state: 'PENDING' };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the dialog lists only these.
  return { path: 'src/a.ts', side: 'RIGHT', line, comments: [comment] } as unknown as ThreadRow;
}

/** What the dialog says goes with it, a row of the list or a line under it each. */
const pendingSays = () =>
  [...(dialog()?.querySelectorAll('section :is(li, [role="status"] p)') ?? [])].map(
    ({ textContent }) => textContent,
  );

test('it says which comment the review waits for, and what’s left out, and still submits', () => {
  written.now = {
    threads: [pendingThread('C_1', 5), pendingThread('C_2', 9)],
    checked: new Map([['C_2', 'comment']]),
    left: { ...NONE_LEFT, unsent: 1, unsaved: 1 },
  };
  render('APPROVE');
  expect(pendingSays()).toEqual([
    'a.ts · line 5Says C_1.',
    'a.ts · line 9Says C_2.Checking…',
    '1 comment isn’t confirmed yet. The review waits for it.',
    '1 comment wasn’t sent, so it’s left out.',
    '1 edit wasn’t saved, so the old text goes.',
  ]);
  press('Enter', { metaKey: true });
  expect(reviewStore.getState().dialog).toBeUndefined();
  expect(submitting.get('v0')).toBe('waiting');
});

test('it says what’s left out where nothing goes with it, too', () => {
  written.now = { ...written.now, left: { ...NONE_LEFT, unconfirmed: 2 } };
  render('APPROVE', 'mira-chen', 0);
  expect(pendingSays()).toEqual(['2 comments aren’t confirmed, so they’re left out.']);
  expect(dialog()?.textContent).not.toContain('pending comment');
});

/** Draws the dialog of an approval that didn't go for comment `C_1`, `back` by itself or not. */
async function renderFailed(back: boolean): Promise<void> {
  written.unsent = ['C_1'];
  const refusal: SubmitRefusal = { kind: 'comments', why: 'unsent', comments: ['C_1'] };
  sents.set('v0', { event: 'APPROVE', on: HEAD, pending: 'PRR_1', stage: 'failed', refusal });
  render('APPROVE', 'mira-chen', 1, OPEN, back);
  // Focus goes in once it's drawn.
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

const showsComment = () =>
  [...(dialog()?.querySelectorAll('button') ?? [])].find(
    ({ textContent }) => textContent === 'Show comment',
  );

test('back for a comment that wasn’t sent, it starts on what shows that, and `⌘⏎` submits from there once it’s been there a moment', async () => {
  const clock = vi.spyOn(Event.prototype, 'timeStamp', 'get').mockReturnValue(1_000);
  onTestFinished(() => clock.mockRestore());
  await renderFailed(true);
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe(
    'Couldn’t approve aaaaaaa 1 comment wasn’t sent.',
  );
  expect(showsComment()).toBeDefined();
  expect(document.activeElement).toBe(showsComment());
  // Pressed as it comes, whatever was pressed before, it was meant for what was there.
  clock.mockReturnValue(1_020);
  press('Enter', { metaKey: true });
  expect(sents.get('v0')).toMatchObject({ stage: 'failed' });
  clock.mockReturnValue(1_400);
  press('Tab');
  press('Enter', { metaKey: true });
  expect(sents.get('v0')).toMatchObject({ stage: 'going' });
});

test('back after a crash, it’s in its summary, and `⌘⏎` submits only once it’s been there a moment, pressed anew', async () => {
  const clock = vi.spyOn(Event.prototype, 'timeStamp', 'get').mockReturnValue(1_000);
  onTestFinished(() => clock.mockRestore());
  render('APPROVE', 'mira-chen', 0, OPEN, false, true);
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(document.activeElement).toBe(summary());
  for (const ms of [10, 340]) {
    clock.mockReturnValue(1_000 + ms);
    press('Enter', { metaKey: true });
  }
  clock.mockReturnValue(1_360);
  // Held down from before, it's still that press.
  press('Enter', { metaKey: true, repeat: true });
  expect(sents.get('v0')).toBeUndefined();
  press('Enter', { metaKey: true });
  expect(sents.get('v0')).toMatchObject({ stage: 'going' });
});

test('opened by the reader, it offers the same, and starts where it always does', async () => {
  await renderFailed(false);
  expect(document.activeElement).toBe(summary());
  // Between it and the summary, `⇥` and `⇧⇥` move focus, and change the verdict anywhere else.
  press('Tab', { shiftKey: true });
  expect(document.activeElement).toBe(showsComment());
  press('Tab');
  expect(document.activeElement).toBe(summary());
  expect(buttons()).toContain('Approve');
  press('Tab');
  expect(document.activeElement).toBe(summary());
  expect(buttons()).toContain('Comment');
  act(() => showsComment()?.click());
  expect(reviewStore.getState().dialog).toBeUndefined();
  expect(written.shown).toEqual(['C_1']);
});

test('a press that can’t go says why in the dialog', () => {
  render('COMMENT', 'mira-chen', 0);
  expect(status()).toBe('Feedback without a verdict.');
  press('Enter', { metaKey: true });
  expect(status()).toBe('Write a summary or a comment first.');
  expect(reviewStore.getState().dialog).toBeDefined();
});
