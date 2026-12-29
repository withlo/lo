// @vitest-environment jsdom
// A review submitted from its dialog, and what the window shows of its comments, with the comments
// feature as it is: they're posted, and nothing counts them as pending, from the press; they're
// pending again where it didn't go, or nobody knows; and a comment sent since is never one of them.

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { installBridge } from '../window/test/bridge.ts';
import type { ThreadRow } from './comments/contract.ts';
import { sentId } from './comments/window/outbox.ts';
import { saysReview } from './comments/window/posting.ts';
import { onPendingReview, reviewNow } from './comments/window/shared.ts';
import {
  held,
  layComment,
  liftComment,
  takeReview,
  takeThreads,
} from './comments/window/threads.ts';
import type { KeptReview, Submission, SubmitOutcome } from './review/contract.ts';
import { heard, openDialog, stepNow, submit, summaryBox, typed } from './review/window/actions.ts';
import { kepts, pendings, reviewStore, takeReview as counts } from './review/window/store.ts';
import type * as TabShared from './tab/window/shared.ts';
import type { PullTab } from './tab/window/shared.ts';

const HEAD = 'a'.repeat(40);

/** The one tab open, on screen: of another pull request each test, as the window keeps what it knows. */
const open = vi.hoisted(() => ({
  tab: { kind: 'pull', id: 'v1', owner: 'rozed-dev', repo: 'e2e', number: 1 } as PullTab,
}));
vi.mock('./tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  pullOf: () => ({
    acting: { kind: 'account', login: 'rozed-bot' },
    connection: { kind: 'live' },
    header: { state: 'open', author: 'mira-chen' },
    shown: 'a'.repeat(40),
  }),
  runOf: () => undefined,
  tabHolding: (id: string) => (open.tab.id === id ? open.tab : undefined),
  namedIn: () => open.tab,
  activeTab: () => open.tab,
}));

const NOTHING: KeptReview = {
  login: 'rozed-bot',
  summary: null,
  submitting: null,
  review: null,
  refusal: null,
  untold: false,
  pausedUntil: null,
};

/** What main answers the review pressed with, once a test says. */
let answer = Promise.withResolvers<SubmitOutcome>();
installBridge({ 'review.dialog': () => NOTHING, 'review.submit': () => answer.promise });
// As the review feature does once it starts.
onPendingReview(counts);

beforeEach(() => {
  vi.useFakeTimers();
  const number = open.tab.number + 1;
  open.tab = { ...open.tab, id: `v${number}`, number };
  answer = Promise.withResolvers();
});

afterEach(() => {
  reviewStore.setState({ dialog: undefined });
  vi.useRealTimers();
});

/** A thread of one comment of the reader's, in review `review`: pending, or posted with it. */
function commented(id: string, review: string, sent?: string, posted = false): ThreadRow {
  return {
    id,
    path: 'src/a.ts',
    subject: 'LINE',
    side: 'RIGHT',
    startSide: null,
    line: 5,
    startLine: null,
    originalLine: 5,
    originalStartLine: null,
    outdated: false,
    resolved: false,
    currentOn: HEAD,
    writtenOn: HEAD,
    comments: [
      {
        id: `C_${id}`,
        author: 'rozed-bot',
        authorType: 'User',
        body: '',
        state: posted ? 'SUBMITTED' : 'PENDING',
        createdAt: '2026-11-13T11:55:00Z',
        url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r1',
        hidden: null,
        viewerCanUpdate: true,
        viewerCanDelete: true,
        review,
        sent,
      },
    ],
    viewerCanReply: true,
    viewerCanResolve: posted,
    viewerCanUnresolve: false,
  };
}

/** Main's threads are `threads`. */
function mainHas(...threads: ThreadRow[]): void {
  const { id } = open.tab;
  takeThreads({ id, status: 'ready', threads, missing: 0, compared: null, problem: null });
}

/** Main's pending review is `id`, with `comments` of them, read once GitHub had the sends `sent`. */
function mainCounts(id: string, comments: number, ...sent: string[]): void {
  const review = { kind: 'pending', id, commit: HEAD, comments } as const;
  takeReview({ id: open.tab.id, review, sent });
}

/** The reader adds a comment to their review: it's on its way as send `send`, or looked for. */
function adds(send: string, state: 'sending' | 'checking' = 'sending'): void {
  const end = { side: 'RIGHT', number: 9 } as const;
  layComment(open.tab.id, {
    send,
    place: { kind: 'thread', path: 'src/a.ts', commit: HEAD, lines: { start: null, end } },
    text: '',
    author: 'rozed-bot',
    on: HEAD,
    pending: true,
    state,
    at: Date.now(),
  });
}

/** The reader submits what the dialog shows. */
function press(): void {
  const { id } = open.tab;
  summaryBox(id).took('');
  kepts.set(id, NOTHING);
  openDialog(open.tab, 'COMMENT');
  typed('Reads well.');
  submit();
}

/** Main answers the press with `outcome`. */
async function answers(outcome: SubmitOutcome): Promise<void> {
  answer.resolve(outcome);
  await vi.advanceTimersByTimeAsync(0);
}

/** Main says submitting stands as `state`, or that review `submitted` went. */
function says(state: Submission['state'], submitted?: string): void {
  const { id, number } = open.tab;
  const pull = { id, repo: 'rozed-dev/e2e', number };
  const went = submitted ? ({ event: 'COMMENT', on: HEAD, id: submitted } as const) : null;
  heard({ ...pull, state, review: null, refusal: null, untold: false, submitted: went });
}

/** The threads whose comment reads as pending, and how many the status bar and the dialog count. */
function pending(): { threads: string[]; counted: number } {
  const rows = held.get(open.tab.id).threads?.threads ?? [];
  const review = pendings.get(open.tab.id);
  return {
    threads: rows.filter((row) => row.comments[0]?.state === 'PENDING').map((row) => row.id),
    counted: review?.kind === 'pending' ? review.comments : 0,
  };
}

const NONE = { threads: [], counted: 0 };

test('its comments are posted from the press until main’s are, and counted no more', async () => {
  mainHas(commented('T1', 'PRR_1'), commented('T2', 'PRR_1'));
  mainCounts('PRR_1', 2);
  expect(pending()).toEqual({ threads: ['T1', 'T2'], counted: 2 });
  press();
  expect(pending()).toEqual(NONE);
  await answers({ kind: 'submitted', event: 'COMMENT', id: 'PRR_1' });
  expect(pending()).toEqual(NONE);
  mainHas(commented('T1', 'PRR_1', undefined, true), commented('T2', 'PRR_1', undefined, true));
  takeReview({ id: open.tab.id, review: { kind: 'none' } });
  expect(pending()).toEqual(NONE);
});

test('refused, they’re pending again, with a comment sent since, which alone was meanwhile', async () => {
  mainHas(commented('T1', 'PRR_1'));
  mainCounts('PRR_1', 1);
  press();
  adds('two');
  expect(pending()).toEqual({ threads: [sentId('two')], counted: 1 });
  await answers({ kind: 'refused', refusal: { kind: 'github', message: 'Unprocessable.' } });
  expect(pending()).toEqual({ threads: ['T1', sentId('two')], counted: 2 });
});

test('while it waits for one of them, they’re pending with those sent since, and it takes only its own', async () => {
  mainHas(commented('T1', 'PRR_1'));
  mainCounts('PRR_1', 1);
  press();
  says('sending');
  says('waiting');
  expect(pending()).toEqual({ threads: ['T1'], counted: 1 });
  adds('two');
  expect(pending()).toEqual({ threads: ['T1', sentId('two')], counted: 2 });
  says('sending');
  expect(pending()).toEqual({ threads: [sentId('two')], counted: 1 });
  says('waiting');
  await answers({
    kind: 'refused',
    refusal: { kind: 'comments', why: 'unsent', comments: ['T1'] },
  });
  expect(pending()).toEqual({ threads: ['T1', sentId('two')], counted: 2 });
});

test('pressed while Lo looks for one of them, it waits from the press, and they’re pending meanwhile', async () => {
  const { id } = open.tab;
  mainHas(commented('T1', 'PRR_1'));
  mainCounts('PRR_1', 1);
  adds('two', 'checking');
  expect([...reviewNow(id).checked]).toEqual([[sentId('two'), 'comment']]);
  press();
  const both = { threads: ['T1', sentId('two')], counted: 2 };
  expect(pending()).toEqual(both);
  says('waiting');
  expect(pending()).toEqual(both);
  // Found, it goes with them all.
  adds('two');
  says('sending');
  expect(pending()).toEqual(NONE);
  says(null, 'PRR_1');
  await answers({ kind: 'submitted', event: 'COMMENT', id: 'PRR_1' });
  expect(pending()).toEqual(NONE);
});

test('that didn’t go for one that wasn’t sent, it’s back in its dialog, which lists that no more', async () => {
  mainHas(commented('T1', 'PRR_1'));
  mainCounts('PRR_1', 1);
  adds('two', 'checking');
  press();
  says('waiting');
  liftComment(open.tab.id, 'two');
  says(null);
  const unsent = [sentId('two')];
  await answers({
    kind: 'refused',
    refusal: { kind: 'comments', why: 'unsent', comments: unsent },
  });
  expect(pending()).toEqual({ threads: ['T1'], counted: 1 });
  // It says so of that one, and of no other.
  expect(['two', 'three'].map((each) => saysReview(open.tab.id, sentId(each)))).toEqual([
    true,
    false,
  ]);
  expect(reviewStore.getState().dialog).toMatchObject({ event: 'COMMENT', back: true });
  expect(stepNow()?.sends?.shown).toEqual({ count: 1, ids: ['C_T1'] });
});

test('looked for again once nobody knew whether it went, it has the comments it had, and none sent since', async () => {
  mainHas(commented('T1', 'PRR_1'));
  mainCounts('PRR_1', 1);
  press();
  says('sending');
  says('checking');
  await answers({ kind: 'lost' });
  expect(pending()).toEqual(NONE);
  says('unknown');
  expect(pending()).toEqual({ threads: ['T1'], counted: 1 });
  // It did go, so this starts the next, which main hasn't read as the look starts.
  adds('two');
  says('checking');
  expect(pending()).toEqual({ threads: [sentId('two')], counted: 1 });
  mainHas(commented('T1', 'PRR_1', undefined, true), commented('T2', 'PRR_2', 'two'));
  says(null, 'PRR_1');
  expect(pending()).toEqual({ threads: ['T2'], counted: 1 });
  mainCounts('PRR_2', 1, 'two');
  expect(pending()).toEqual({ threads: ['T2'], counted: 1 });
});

test('pressed while its first comment is on its way, its answer lost, the next review is never taken for it', async () => {
  mainHas();
  takeReview({ id: open.tab.id, review: { kind: 'none' } });
  adds('one');
  expect(pending()).toEqual({ threads: [sentId('one')], counted: 1 });
  press();
  expect(pending()).toEqual(NONE);
  mainHas(commented('T1', 'PRR_1', 'one'));
  mainCounts('PRR_1', 1, 'one');
  expect(pending()).toEqual(NONE);
  says('sending');
  says('checking');
  await answers({ kind: 'lost' });
  adds('two');
  mainHas(commented('T1', 'PRR_1', 'one', true), commented('T2', 'PRR_2', 'two'));
  // Not found, then looked for once more, as "Check again" does.
  says('unknown');
  says('checking');
  mainCounts('PRR_2', 1, 'one', 'two');
  expect(pending()).toEqual({ threads: ['T2'], counted: 1 });
  expect(pendings.get(open.tab.id)).toMatchObject({ id: 'PRR_2' });
  says(null, 'PRR_1');
  expect(pending()).toEqual({ threads: ['T2'], counted: 1 });
});

test('pressed with two comments on their way, the first refused, the other’s review counts none', async () => {
  mainHas();
  takeReview({ id: open.tab.id, review: { kind: 'none' } });
  adds('one');
  adds('two');
  press();
  liftComment(open.tab.id, 'one');
  // GitHub has the other, which started the review, before the review itself is answered.
  mainHas(commented('T2', 'PRR_1', 'two'));
  mainCounts('PRR_1', 1, 'two');
  expect(pending()).toEqual(NONE);
  await answers({ kind: 'submitted', event: 'COMMENT', id: 'PRR_1' });
  expect(pending()).toEqual(NONE);
});
