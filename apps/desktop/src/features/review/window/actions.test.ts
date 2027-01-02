// @vitest-environment jsdom
// Submitting from the dialog, as its main button and `⌘⏎` do: it closes at the press, and the
// header says how the review stands from there, or a toast does away from it, its tab closed too.
// Nothing goes while GitHub asks Lo to hold off, and once Lo can't tell whether a review whose answer
// was lost was submitted, "Check again" only looks. What main says of a review on its way can come
// after its answer, and changes nothing then. The dialog opens with what the window has, and the
// summary main keeps takes its place, or goes before what was typed by then.

import { listen, Registry } from '@lo/ui/commands';
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';

import { NOTICE_TIME, notices } from '../../../window/commands/notices.tsx';
import { inputsSoFar } from '../../../window/inputs.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import { goOnWriting } from '../../../window/writing.ts';
import type { PendingReviewRow } from '../../comments/contract.ts';
import type * as CommentsShared from '../../comments/window/shared.ts';
import type * as MergeShared from '../../merge/window/shared.ts';
import type { Ship } from '../../merge/window/shared.ts';
import { showsRevision } from '../../revisions/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type {
  KeptReview,
  ReviewEventRow,
  Submission,
  SubmitOutcome,
  SubmitRefusal,
} from '../contract.ts';
import {
  approvable,
  checkAgain,
  closeDialog,
  followDialog,
  handingFrom,
  heard,
  isHeld,
  leave,
  leaveAccount,
  leaveDialog,
  leaveSummary,
  leaveWindow,
  leftScreen,
  named,
  openAgain,
  openDialog,
  readKept,
  runPrimary,
  sayUnsaid,
  shipIsOver,
  showsShip,
  showRevision,
  showsMissing,
  stepNow,
  stepVerdict,
  subjectOf,
  submit,
  submitThere,
  summariesIn,
  summaryBox,
  typed,
  writeIn,
} from './actions.ts';
import { readReviewsListed, sentReview, settleReview } from './shared.ts';
import { kepts, pendings, reviewStore, sents, submitting } from './store.ts';

const HEAD = 'a'.repeat(40);
const OLDER = 'b'.repeat(40);
const TAB: PullTab = { id: 'v0', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 94 };

/** The tabs open, and the one on screen. */
const tabs = vi.hoisted(() => ({ open: [] as { id: string }[], active: undefined as unknown }));
const view = vi.hoisted(() => ({ now: {} as Record<string, unknown> }));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  pullOf: () => ({
    acting: { kind: 'account', login: 'rozed-bot' },
    connection: { kind: 'live' },
    header: { state: 'open', author: 'mira-chen' },
    shown: 'a'.repeat(40),
    ...view.now,
  }),
  runOf: () => undefined,
  tabHolding: (id: string) => tabs.open.find((tab) => tab.id === id),
  namedIn: (id: string) => tabs.open.find((tab) => tab.id === id),
  activeTab: () => tabs.active,
}));

const written = vi.hoisted(() => ({
  ended: [] as unknown[],
  /** The boxes whose files went on as their tab closed, and those that took files. */
  moved: [] as unknown[],
  leaving: undefined as Promise<unknown> | undefined,
  /** A comment sent waits for a file in it to upload. */
  uploading: false,
  threads: [] as unknown[],
  /** The comments Lo looks for, which a review pressed waits for. */
  checked: new Map<string, string>(),
  /** The comments that can be shown, to send again, and those that were. */
  unsent: [] as string[],
  shown: [] as string[],
  /** A box has focus. */
  typing: false,
  /** What the threads and their count were told of the pending review submitted, in turn. */
  posted: [] as ({ readonly stands: string } | undefined)[],
}));
vi.mock('../../comments/window/shared.ts', async (original) => ({
  ...(await original<typeof CommentsShared>()),
  reviewNow: () => ({
    threads: written.threads,
    checked: written.checked,
    left: { unsent: 0, unconfirmed: 0, unsaved: 0, unsure: 0 },
  }),
  showing: (_view: string, ids: readonly string[]) => {
    const id = ids.find((each) => written.unsent.includes(each));
    return id === undefined ? undefined : () => written.shown.push(id);
  },
  typingIn: () => written.typing,
  endUploads: (box: unknown) => written.ended.push(box),
  leaveUploads: (box: unknown) => written.moved.push({ left: box }),
  takeUploads: (box: unknown) => written.moved.push({ taken: box }),
  leavingFrom: () => written.leaving,
  reviewUploading: () => written.uploading,
  submitPending: (_view: string, now: { stands: string } | undefined) => written.posted.push(now),
}));

/** The approvals a merge follows that the merge status says: what of, by repository, number and head. */
const merges = vi.hoisted(() => ({
  says: [] as unknown[],
  /** The approve and merge on its way from each view, and the views it was stopped on. */
  ships: new Map<string, Ship>(),
  stopped: [] as string[],
  /** Your verdict, as the merge status has it. */
  read: undefined as MergeShared.VerdictRead | undefined,
}));
vi.mock('../../merge/window/shared.ts', async (original) => ({
  ...(await original<typeof MergeShared>()),
  shipIn: (id: string) => merges.ships.get(id),
  yourVerdict: () => merges.read,
  stopShip: (id: string) => merges.stopped.push(id),
  saysApproval: (repo: string, number: number, head: string | undefined) =>
    merges.says.includes(`${repo}#${number} at ${head ?? 'any'}`),
}));

const answers: Record<string, (input: unknown) => unknown> = {};
const bridge = installBridge(answers);

const NOTHING: KeptReview = {
  login: 'rozed-bot',
  summary: null,
  submitting: null,
  review: null,
  refusal: null,
  untold: false,
  pausedUntil: null,
};

/** Main keeps `summary` for the dialog on view `v0`. */
function keeps(summary: string, more: Partial<KeptReview> = {}): KeptReview {
  return { ...NOTHING, summary: { text: summary, savedAt: 0, restored: true }, ...more };
}

/** The dialog open on view `v0` with `text` typed, all it goes with known. */
function open(event: ReviewEventRow, text = 'Ship it.', kept: KeptReview = NOTHING): void {
  answers['review.dialog'] = () => kept;
  const box = summaryBox('v0');
  if (!box.known) box.took(kept.summary?.text ?? '');
  kepts.set('v0', kept);
  openDialog(TAB, event);
  if (text !== '') typed(text);
}

/** The toasts showing, by their words. */
const toasts = () => notices().map((note) => note.title);

const sent = () =>
  bridge.calls.filter(([channel]) => channel === 'review.submit').map(([, input]) => input);

/** What main was asked to keep as the summary, in turn. */
const drafts = () =>
  bridge.calls.filter(([channel]) => channel === 'review.draft').map(([, input]) => input);

/** The reviews main was asked to take back. */
const takesBack = () => bridge.calls.filter(([channel]) => channel === 'review.takeBack');

/** The pages opened in the browser. */
const opened = () => bridge.calls.filter(([channel]) => channel === 'tab.openExternal');

/** Lets main's answers to what was asked come. */
const answered = () => vi.advanceTimersByTimeAsync(0);

/** What main says of submitting from view `v0`: `state`, with nothing submitted. */
function standing(state: Submission['state']): Submission {
  const pull = { id: 'v0', repo: 'rozed-dev/e2e', number: 94 };
  return { ...pull, state, review: null, refusal: null, untold: false, submitted: null };
}

/** What main says as it answers a review submitted with `event`: on its way, then done. */
function said(event: ReviewEventRow): void {
  heard(standing('sending'));
  heard({ ...standing(null), submitted: { event, on: HEAD, id: 'PRR_1' } });
}

/** Lets main refuse the review pressed, and say it had been on its way, and is no more. */
async function mainRefuses(): Promise<void> {
  await answered();
  heard(standing('sending'));
  heard(standing(null));
}

const dialog = () => reviewStore.getState().dialog;

beforeEach(() => {
  vi.useFakeTimers();
  bridge.calls.length = 0;
  written.ended.length = 0;
  written.moved.length = 0;
  written.leaving = undefined;
  written.threads = [];
  written.checked = new Map();
  written.unsent = [];
  written.shown = [];
  written.typing = false;
  written.posted = [];
  tabs.open = [TAB];
  tabs.active = TAB;
  merges.says = [];
  merges.ships.clear();
  merges.stopped = [];
  merges.read = undefined;
  view.now = {};
  answers['review.submit'] = (input) => ({
    kind: 'submitted',
    event: Reflect.get(Object(input), 'event') as unknown,
    id: 'PRR_1',
  });
  answers['review.check'] = () => true;
  answers['review.dialog'] = () => NOTHING;
  pendings.set('v0', { kind: 'none' });
});

afterEach(async () => {
  await answered();
  // What was asked is over: a refusal held, or a review, says nothing of the next test's.
  reviewStore.setState({ dialog: undefined });
  leaveSummary('v0');
  submitting.set('v0', null);
  sents.set('v0', undefined);
  kepts.set('v0', undefined);
  vi.advanceTimersByTime(60_000);
  vi.useRealTimers();
});

test('at the press the dialog closes, the review goes once at the revision on screen, and the header says it', async () => {
  open('APPROVE');
  const pressedAt = Date.now();
  submit();
  expect(dialog()).toBeUndefined();
  expect(sents.get('v0')).toMatchObject({ event: 'APPROVE', on: HEAD, stage: 'going' });
  submit();
  await answered();
  expect(sent()).toEqual([
    {
      id: 'v0',
      as: 'rozed-bot',
      on: HEAD,
      event: 'APPROVE',
      body: 'Ship it.',
      shown: { count: 0, ids: [] },
      known: true,
      at: pressedAt,
    },
  ]);
  expect(sents.get('v0')?.stage).toBe('done');
  // The summary's files go with it, and its text.
  expect(written.ended).toEqual([summaryBox('v0')]);
  expect(summaryBox('v0').state.text).toBe('');
  said('APPROVE');
  // Its header is on screen, and says it.
  expect(toasts()).not.toContain('Approved #94');
});

describe('a push that comes on screen behind the dialog', () => {
  const PUSHED = 'b'.repeat(40);
  beforeEach(() => {
    answers['review.names'] = () => undefined;
  });

  test('is never what’s approved: the review is of the revision the dialog opened on', async () => {
    open('APPROVE');
    view.now = { shown: PUSHED };
    expect(subjectOf('v0')?.on).toBe(HEAD);
    submit();
    await answered();
    expect(sent()).toMatchObject([{ event: 'APPROVE', on: HEAD }]);
    expect(sents.get('v0')?.on).toBe(HEAD);
    said('APPROVE');
  });

  test('nor is it what’s approved while it loads, though the tab is on it: the diff draws the one before', async () => {
    onTestFinished(showsRevision('v0', HEAD, null));
    view.now = { shown: PUSHED };
    open('APPROVE');
    expect(subjectOf('v0')?.on).toBe(HEAD);
    submit();
    await answered();
    expect(sent()).toMatchObject([{ event: 'APPROVE', on: HEAD }]);
    said('APPROVE');
  });

  test('nor once the dialog, opened before Lo knew a revision, has named one', async () => {
    view.now = { shown: null };
    open('APPROVE');
    expect(subjectOf('v0')).toBeUndefined();
    view.now = {};
    named('v0', subjectOf('v0')?.on ?? '');
    view.now = { shown: PUSHED };
    expect(subjectOf('v0')?.on).toBe(HEAD);
    expect(bridge.calls).toContainEqual(['review.names', { id: 'v0', on: HEAD }]);
    closeDialog();
    // Closed, the next one opens on what's on screen.
    open('APPROVE');
    expect(subjectOf('v0')?.on).toBe(PUSHED);
  });

  test('is, once the reader has the dialog show it', async () => {
    let shows: (() => void) | undefined;
    answers['tab.reload'] = () => new Promise<void>((resolve) => (shows = resolve));
    open('APPROVE');
    showRevision('v0', PUSHED);
    await answered();
    expect(subjectOf('v0')?.on).toBe(HEAD);
    shows?.();
    await answered();
    expect(subjectOf('v0')?.on).toBe(PUSHED);
  });

  test('isn’t until the diff draws it, though main has it, and never where the diff goes first', async () => {
    answers['tab.reload'] = () => PUSHED;
    answers['revisions.compare'] = () => undefined;
    const before = showsRevision('v0', HEAD, null);
    open('APPROVE');
    view.now = { shown: PUSHED };
    showRevision('v0', PUSHED);
    await answered();
    expect(subjectOf('v0')?.on).toBe(HEAD);
    before();
    await answered();
    expect(subjectOf('v0')?.on).toBe(HEAD);
    const again = showsRevision('v0', HEAD, null);
    showRevision('v0', PUSHED);
    await answered();
    const next = showsRevision('v0', PUSHED, null);
    again();
    onTestFinished(next);
    await answered();
    expect(subjectOf('v0')?.on).toBe(PUSHED);
  });

  test('isn’t in a dialog opened since another asked for it', async () => {
    const shows: ((head: string) => void)[] = [];
    const fails: ((error: Error) => void)[] = [];
    answers['tab.reload'] = () =>
      new Promise<string>((resolve, reject) => {
        shows.push(resolve);
        fails.push(reject);
      });
    for (const answer of [
      () => shows.at(-1)?.(PUSHED),
      () => fails.at(-1)?.(new Error('GitHub hasn’t given it yet.')),
    ]) {
      open('APPROVE');
      showRevision('v0', PUSHED);
      closeDialog();
      open('APPROVE');
      answer();
      await answered();
      expect(dialog()).toMatchObject({ on: HEAD });
      expect(dialog()?.unshown).toBeUndefined();
    }
  });

  test('is the one main shows, where there’s been another push since the reader asked', async () => {
    const newest = 'c'.repeat(40);
    answers['tab.reload'] = () => newest;
    open('APPROVE');
    showRevision('v0', PUSHED);
    await answered();
    expect(subjectOf('v0')?.on).toBe(newest);
    submit();
    await answered();
    expect(sent()).toMatchObject([{ event: 'APPROVE', on: newest }]);
    said('APPROVE');
  });

  test('isn’t where it can’t be loaded: the dialog says why, and approves the one before', async () => {
    answers['tab.reload'] = () => Promise.reject(new Error('GitHub hasn’t given it yet.'));
    open('APPROVE');
    showRevision('v0', PUSHED);
    await answered();
    expect(dialog()?.unshown).toEqual({ head: PUSHED, details: 'GitHub hasn’t given it yet.' });
    expect(subjectOf('v0')?.on).toBe(HEAD);
    submit();
    await answered();
    expect(sent()).toMatchObject([{ event: 'APPROVE', on: HEAD }]);
    said('APPROVE');
  });
});

test('pressed before your pending review is read, the review goes, and says none of it was shown', async () => {
  pendings.set('v0', { kind: 'loading' });
  open('APPROVE');
  submit();
  expect(dialog()).toBeUndefined();
  await answered();
  expect(sent()).toMatchObject([{ event: 'APPROVE', shown: { count: 0, ids: [] } }]);
  said('APPROVE');
});

describe('a pending comment the dialog hadn’t shown', () => {
  /** Your pending review as the window has it, with the one comment its threads have. */
  const one: PendingReviewRow = { kind: 'pending', id: 'PRR_1', commit: HEAD, comments: 1 };
  const comment = { id: 'PRRC_1', state: 'PENDING', author: 'rozed-bot', body: 'Why not a retry?' };
  const four = { id: 'PRR_1', commit: HEAD, comments: 4 };

  beforeEach(() => {
    pendings.set('v0', one);
    written.threads = [
      {
        id: 'PRRT_1',
        path: 'src/a.ts',
        subject: 'LINE',
        line: 3,
        side: 'RIGHT',
        comments: [comment],
      },
    ];
    answers['review.submit'] = () => ({
      kind: 'refused',
      refusal: { kind: 'pendingUnseen', review: four, unseen: 3 },
    });
  });

  test('stops the review, and the dialog comes back with the summary and the new count, to press again', async () => {
    open('APPROVE');
    submit();
    expect(dialog()).toBeUndefined();
    // A push comes on screen meanwhile: the review that comes back is still of what it was.
    view.now = { shown: 'b'.repeat(40) };
    await answered();
    expect(sent()).toMatchObject([{ shown: { count: 1, ids: ['PRRC_1'] } }]);
    expect(dialog()).toMatchObject({ event: 'APPROVE', on: HEAD, text: 'Ship it.' });
    expect(subjectOf('v0')?.pending).toEqual({ kind: 'pending', ...four });
    expect(stepNow()?.problem).toEqual({
      title: `Couldn’t approve ${HEAD.slice(0, 7)}`,
      reason: 'Your pending review has 3 comments you haven’t seen.',
    });
    heard(standing('sending'));
    heard(standing(null));
    answers['review.submit'] = () => ({ kind: 'submitted', event: 'APPROVE', id: 'PRR_1' });
    submit();
    await answered();
    // The three its threads don't have yet are counted, and not said to be listed.
    expect(sent().at(-1)).toMatchObject({ shown: { count: 4, ids: ['PRRC_1'] } });
    said('APPROVE');
  });

  test('leaves a reader who went on to something else where they are, and says it in the header', async () => {
    inputsSoFar();
    open('APPROVE');
    submit();
    window.dispatchEvent(new Event('pointerdown'));
    await answered();
    expect(dialog()).toBeUndefined();
    expect(sents.get('v0')).toMatchObject({ stage: 'failed' });
    heard(standing('sending'));
    heard(standing(null));
  });
});

test('a review Lo can’t read every comment of comes back to say so, with GitHub the way on, there and in a toast', async () => {
  const four = { id: 'PRR_1', commit: HEAD, comments: 4 };
  answers['review.submit'] = () => ({
    kind: 'refused',
    refusal: { kind: 'pendingUnread', review: four },
  });
  answers['tab.openExternal'] = () => undefined;
  const there = ['tab.openExternal', { url: 'https://github.com/rozed-dev/e2e/pull/94' }];
  open('APPROVE');
  submit();
  await answered();
  heard(standing('sending'));
  heard(standing(null));
  expect(dialog()).toMatchObject({ event: 'APPROVE', on: HEAD, text: 'Ship it.' });
  expect(subjectOf('v0')?.pending).toEqual({ kind: 'pending', ...four });
  expect(stepNow()).toMatchObject({ does: 'submit', off: undefined, problem: { onGithub: true } });
  submitThere();
  expect(opened()).toEqual([there]);
  submit();
  tabs.active = { id: 'v7', kind: 'recent' };
  await answered();
  const note = notices().at(-1);
  expect([note?.title, note?.action?.label]).toEqual([
    'Couldn’t approve #94',
    'Submit it on GitHub',
  ]);
  note?.action?.onClick();
  expect(opened()).toEqual([there, there]);
  heard(standing('sending'));
  heard(standing(null));
});

describe('a review pressed before Lo has read what goes with it', () => {
  test('goes, and with nothing to send, the dialog comes back with why', async () => {
    pendings.set('v0', { kind: 'loading' });
    answers['review.submit'] = () => ({
      kind: 'refused',
      refusal: { kind: 'nothingToSubmit' },
    });
    open('COMMENT', '');
    expect(stepNow()).toMatchObject({ busy: true, takes: true });
    runPrimary();
    expect(dialog()).toBeUndefined();
    pendings.set('v0', { kind: 'none' });
    await answered();
    expect(sent()).toMatchObject([{ event: 'COMMENT', body: '', shown: { count: 0, ids: [] } }]);
    expect(dialog()).toMatchObject({ event: 'COMMENT', on: HEAD });
    expect(stepNow()?.problem?.reason).toBe('Write a summary or a comment first.');
    heard(standing('sending'));
    heard(standing(null));
  });

  test('says it hadn’t got the summary main keeps, which comes back with what was typed after it', async () => {
    let keptOne: ((kept: KeptReview) => void) | undefined;
    answers['review.draft'] = () => undefined;
    answers['review.dialog'] = () => new Promise<KeptReview>((resolve) => (keptOne = resolve));
    answers['review.submit'] = () => {
      keptOne?.(keeps('Kept from before.'));
      return { kind: 'refused', refusal: { kind: 'summaryUnseen' } };
    };
    openDialog(TAB, 'APPROVE');
    typed('Ship it.');
    runPrimary();
    expect(dialog()).toBeUndefined();
    await answered();
    expect(sent()).toMatchObject([{ body: 'Ship it.', known: false }]);
    expect(dialog()).toMatchObject({ event: 'APPROVE', text: 'Kept from before.\n\nShip it.' });
    expect(stepNow()?.problem?.reason).toBe('You have a draft summary you haven’t seen.');
  });

  test('takes both once, where main keeps what was typed after its own by the time it says', async () => {
    answers['review.dialog'] = () => keeps('Kept from before.\n\nShip it.');
    openDialog(TAB, 'APPROVE');
    typed('Ship it.');
    await answered();
    expect(dialog()?.text).toBe('Kept from before.\n\nShip it.');
  });
});

describe('approving a revision you already approved', () => {
  const WHY = 'You already approved this revision';
  /** What the header would say of it: that you approved it. */
  const stands = { event: 'APPROVE', on: HEAD, stage: 'done' };

  test('sends nothing, and the dialog stays to say why, until a summary is written', async () => {
    merges.read = { yours: { event: 'APPROVE', on: HEAD }, readAt: 0 };
    open('APPROVE', '');
    runPrimary();
    expect([stepNow()?.off, dialog()?.tried]).toEqual([WHY, true]);
    expect([sent(), sents.get('v0'), toasts()]).toEqual([[], undefined, []]);
    typed('Still good.');
    runPrimary();
    await answered();
    expect(sent()).toMatchObject([{ event: 'APPROVE', body: 'Still good.' }]);
    said('APPROVE');
  });

  test('that only main knows of comes back to say why, and the header says you approved it', async () => {
    answers['review.submit'] = () => ({ kind: 'refused', refusal: { kind: 'approved' } });
    pendings.set('v0', { kind: 'loading' });
    open('APPROVE', '');
    submit();
    expect(dialog()).toBeUndefined();
    // A push comes on screen meanwhile.
    view.now = { shown: OLDER };
    await mainRefuses();
    expect(subjectOf('v0')?.on).toBe(HEAD);
    expect(sents.get('v0')).toMatchObject(stands);
    expect([dialog()?.event, dialog()?.tried, stepNow()?.off]).toEqual(['APPROVE', true, WHY]);
    expect(stepNow()?.problem).toBeUndefined();
    expect(toasts()).toEqual([]);
  });

  test('is never said as a failure to a reader who has gone on to something else', async () => {
    const other: PullTab = { ...TAB, id: 'v1', number: 95 };
    const goes: [() => void, string][] = [
      [() => window.dispatchEvent(new Event('pointerdown')), WHY],
      [() => (written.typing = true), WHY],
      [() => (tabs.active = other), 'You already approved #94'],
    ];
    for (const [onward, says] of goes) {
      answers['review.submit'] = () => ({ kind: 'refused', refusal: { kind: 'approved' } });
      open('APPROVE', '');
      submit();
      onward();
      await mainRefuses();
      expect(sents.get('v0')).toMatchObject(stands);
      expect([dialog(), toasts().at(-1)]).toEqual([undefined, says]);
      sents.set('v0', undefined);
      vi.advanceTimersByTime(NOTICE_TIME * 2);
    }
  });
});

describe('a press heard once the dialog shows more than it did', () => {
  test('does nothing where the button has come to do something else', () => {
    open('APPROVE');
    const asked = stepNow();
    submitting.set('v0', 'unknown');
    runPrimary(asked);
    expect(bridge.calls.map(([channel]) => channel)).not.toContain('review.check');
    expect(dialog()).toBeDefined();
  });

  test('sends what was typed, and says it hadn’t got the summary that came since', async () => {
    answers['review.draft'] = () => undefined;
    answers['review.dialog'] = () => keeps('Kept from before.');
    openDialog(TAB, 'APPROVE');
    const asked = stepNow();
    // Typed after it was drawn, and before the press.
    typed('Ship it.');
    await answered();
    expect(dialog()?.text).toBe('Kept from before.\n\nShip it.');
    runPrimary(asked);
    await answered();
    expect(sent()).toMatchObject([{ event: 'APPROVE', body: 'Ship it.', known: false }]);
    said('APPROVE');
  });

  test('counts the pending comments it showed, not those that came since', async () => {
    open('APPROVE');
    const asked = stepNow();
    pendings.set('v0', { kind: 'pending', id: 'PRR_1', commit: HEAD, comments: 3 });
    runPrimary(asked);
    await answered();
    expect(sent()).toMatchObject([{ shown: { count: 0, ids: [] } }]);
    said('APPROVE');
  });

  test('takes the pending review by the name GitHub gave it since, which nothing counts then', async () => {
    const review = { kind: 'pending' as const, commit: HEAD, comments: 1 };
    pendings.set('v0', { ...review, id: 'sent:s1' });
    open('APPROVE');
    const asked = stepNow();
    pendings.set('v0', { ...review, id: 'PRR_1' });
    runPrimary(asked);
    expect(sents.get('v0')).toMatchObject({ stage: 'going', pending: 'PRR_1' });
    expect(written.posted).toEqual([{ id: 'PRR_1', stands: 'going' }]);
    await answered();
    said('APPROVE');
  });

  test('says why where the button has dimmed since', async () => {
    pendings.set('v0', { kind: 'loading' });
    open('COMMENT', '');
    const asked = stepNow();
    pendings.set('v0', { kind: 'none' });
    runPrimary(asked);
    await answered();
    expect(sent()).toEqual([]);
    expect(dialog()?.tried).toBe(true);
    expect(stepNow()?.off).toBe('Write a summary or a comment first');
  });
});

describe('a review pressed in a window that has closed', () => {
  const review = { event: 'APPROVE' as const, on: HEAD };
  const refusal = { kind: 'late' as const };

  test('is on its way in the header, then says how it went', () => {
    heard({ ...standing('sending'), review });
    expect(sents.get('v0')).toMatchObject({ ...review, stage: 'going' });
    heard({ ...standing('notSubmitted'), review, refusal });
    // It stays as main lets go of it, which it does as something's typed after it.
    heard(standing(null));
    expect(sents.get('v0')).toMatchObject({ ...review, stage: 'failed', refusal });
    heard({ ...standing('sending'), review });
    // One refused that another tab says is over here.
    heard(standing(null));
    expect(sents.get('v0')).toBeUndefined();
    heard({ ...standing('sending'), review });
    heard({ ...standing(null), submitted: { ...review, id: 'PRR_1' } });
    expect(sents.get('v0')).toMatchObject({ ...review, stage: 'done' });
  });

  test('is said in a toast where it didn’t go, which opens its pull request, as whoever it was from', async () => {
    const pull = { kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 7 };
    const left = [{ pull, as: 'elle-kzn', review, refusal }];
    answers['review.unsaid'] = () => left.shift() ?? null;
    answers['review.openAgain'] = () => 'v7';
    sayUnsaid();
    await answered();
    const [note] = notices();
    expect(note).toMatchObject({
      title: 'Couldn’t approve rozed-dev/e2e#7',
      body: 'It took too long to send.',
      action: { label: 'Open review' },
    });
    note?.action?.onClick();
    await answered();
    expect(bridge.calls).toContainEqual(['review.openAgain', { pull, as: 'elle-kzn' }]);
    // One Lo can't read every comment of goes from GitHub.
    const unread = { kind: 'pendingUnread', review: { id: 'PRR_1', commit: HEAD, comments: 4 } };
    const only = [{ pull, as: 'elle-kzn', review, refusal: unread }];
    answers['review.unsaid'] = () => only.shift() ?? null;
    answers['tab.openExternal'] = () => undefined;
    sayUnsaid();
    await answered();
    const there = notices().at(-1)?.action;
    expect(there?.label).toBe('Submit it on GitHub');
    there?.onClick();
    const url = 'https://github.com/rozed-dev/e2e/pull/7';
    expect(bridge.calls).toContainEqual(['tab.openExternal', { url }]);
  });

  test('is said not to be confirmed where Lo can’t tell whether it went', async () => {
    const pull = { kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 7 };
    const left = [{ pull, as: 'elle-kzn', review, refusal: null }];
    answers['review.unsaid'] = () => left.shift() ?? null;
    sayUnsaid();
    await answered();
    expect(notices()).toMatchObject([
      {
        title: 'Approval of rozed-dev/e2e#7 not confirmed',
        body: 'GitHub didn’t respond.',
        tone: 'warning',
        action: { label: 'Open review' },
      },
    ]);
  });

  test('is said once not to be confirmed, though its tab is open behind another, or closes while Lo looks', async () => {
    const pull = { kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 94 };
    const left = [{ pull, as: 'rozed-bot', review, refusal: null }];
    answers['review.unsaid'] = () => left.shift() ?? null;
    tabs.active = { id: 'v7', kind: 'recent' };
    heard({ ...standing('checking'), review, untold: true });
    heard({ ...standing('unknown'), review, untold: true });
    // Main tells the window to ask as it says so.
    sayUnsaid();
    await answered();
    expect(toasts()).toEqual(['Approval of rozed-dev/e2e#94 not confirmed']);
    heard({ ...standing('checking'), review, untold: true });
    leaveSummary('v0');
    expect(toasts()).toHaveLength(1);
  });

  test('has a toast of its own, beside two others at most, and the next waits until one goes', async () => {
    const left = ['e2e', 'docs', 'site', 'tools'].map((repo) => {
      const pull = { kind: 'pull', owner: 'rozed-dev', repo, number: 7 };
      return { pull, as: 'elle-kzn', review, refusal };
    });
    answers['review.unsaid'] = () => left.shift() ?? null;
    sayUnsaid();
    // Main says another didn't go meanwhile.
    sayUnsaid();
    await answered();
    expect(toasts()).toEqual([
      'Couldn’t approve rozed-dev/e2e#7',
      'Couldn’t approve rozed-dev/docs#7',
      'Couldn’t approve rozed-dev/site#7',
    ]);
    expect(left).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2 * NOTICE_TIME);
    expect(toasts()).toEqual(['Couldn’t approve rozed-dev/tools#7']);
  });
});

test('away from its header, a toast says what the review did', async () => {
  open('COMMENT');
  submit();
  tabs.active = { id: 'v7', kind: 'recent' };
  await answered();
  expect(toasts()).toContain('Commented on #94');
  said('COMMENT');
});

test('a toast says a comment where the header goes on saying your verdict on that revision', async () => {
  for (const [yours, says] of [
    [{ event: 'APPROVE', on: HEAD }, ['Commented on #94']],
    [{ event: 'REQUEST_CHANGES', on: HEAD }, ['Commented on #94']],
    // The header says it where no verdict of yours stands on that one.
    [{ event: 'APPROVE', on: OLDER }, []],
    [null, []],
  ] as const) {
    merges.read = { yours, readAt: Date.now() };
    sents.set('v0', undefined);
    open('COMMENT');
    submit();
    await answered();
    // What main says after its answer says nothing twice.
    said('COMMENT');
    expect(toasts()).toEqual(says);
    vi.advanceTimersByTime(NOTICE_TIME);
  }
  // A verdict, which the header says, has none.
  open('REQUEST_CHANGES');
  submit();
  await answered();
  said('REQUEST_CHANGES');
  expect(toasts()).toEqual([]);
});

test('its tab closed since, the review still goes, and a toast says how it went', async () => {
  open('REQUEST_CHANGES');
  submit();
  tabs.open = [];
  tabs.active = undefined;
  await answered();
  expect(sent()).toHaveLength(1);
  expect(toasts()).toContain('Requested changes on #94');
  // Refused, its toast opens it again.
  tabs.open = [TAB];
  tabs.active = TAB;
  answers['review.submit'] = () => ({
    kind: 'refused',
    refusal: { kind: 'github', message: 'Archived.' },
  });
  said('REQUEST_CHANGES');
  open('APPROVE');
  submit();
  tabs.open = [];
  tabs.active = undefined;
  await answered();
  expect(notices().at(-1)).toMatchObject({
    title: 'Couldn’t approve #94',
    body: 'GitHub returned an error.',
    details: 'Archived.',
    action: { label: 'Open review' },
  });
  heard(standing('sending'));
  heard(standing(null));
});

test('a review found or submitted elsewhere says so in the header, and in a toast away from it', () => {
  heard({ ...standing(null), submitted: { event: 'APPROVE', on: HEAD, id: 'PRR_7' } });
  expect(sents.get('v0')).toMatchObject({ event: 'APPROVE', on: HEAD, stage: 'done' });
  expect(toasts()).not.toContain('Approved #94');
  // Another repository's pull request with its number isn't this one.
  tabs.active = { ...TAB, id: 'v2', repo: 'other' };
  heard({ ...standing(null), submitted: { event: 'APPROVE', on: 'b'.repeat(40), id: 'PRR_8' } });
  expect(toasts()).toContain('Approved #94');
});

test('an approval the merge status says has no toast of its own, and any other review has', () => {
  tabs.active = undefined;
  const submitted = { event: 'APPROVE', on: HEAD, id: 'PRR_7' } as const;
  const approved = { ...standing(null), submitted };
  merges.says = [`rozed-dev/e2e#94 at ${HEAD}`];
  heard(approved);
  heard({ ...approved, submitted: { ...submitted, on: 'b'.repeat(40) } });
  expect(toasts()).toEqual(['Approved #94']);
  // Once what followed it ended, a later review of that revision is said, whatever came of it.
  merges.says = [];
  heard({ ...approved, submitted: { ...submitted, event: 'REQUEST_CHANGES' } });
  expect(toasts()).toContain('Requested changes on #94');
});

test('an approval a merge follows takes the place of a review that didn’t go, in the header', async () => {
  const late = { kind: 'late' as const };
  answers['review.submit'] = () => ({ kind: 'refused', refusal: late });
  open('APPROVE');
  submit();
  await answered();
  heard(standing('sending'));
  heard(standing(null));
  expect(sents.get('v0')).toMatchObject({ stage: 'failed', refusal: late });
  const review = { event: 'APPROVE' as const, on: HEAD };
  heard({ ...standing('sending'), review });
  expect(sents.get('v0')).toEqual({ ...review, stage: 'going', followed: true });
  // Refused, the merge status says so, and why.
  heard(standing(null));
  expect(sents.get('v0')).toBeUndefined();
  expect(toasts()).toEqual([]);
});

test('a review sent right after a comment waits for it, and its tab’s closing for the review', async () => {
  const first = Promise.withResolvers<void>();
  written.leaving = first.promise;
  open('APPROVE');
  submit();
  await answered();
  expect(sent()).toEqual([]);
  const handed = handingFrom('v0');
  expect(handed).toBeDefined();
  first.resolve();
  await handed;
  expect(sent()).toHaveLength(1);
  expect(handingFrom('v0')).toBeUndefined();
  await answered();
  said('APPROVE');
});

test('as the window goes, a review that waits for a comment goes at once', async () => {
  written.leaving = new Promise(() => undefined);
  open('APPROVE');
  submit();
  await answered();
  expect(sent()).toEqual([]);
  leaveWindow();
  expect(sent()).toHaveLength(1);
  leaveWindow();
  expect(sent()).toHaveLength(1);
  await answered();
  said('APPROVE');
});

test('one that didn’t go before Lo quit is said in the header, and in the dialog with its text', async () => {
  const left = {
    review: { event: 'APPROVE' as const, on: HEAD },
    refusal: { kind: 'quit' as const },
  };
  answers['review.dialog'] = () => keeps('Ship it.', { submitting: 'notSubmitted', ...left });
  readKept('v0');
  await answered();
  expect(sents.get('v0')).toEqual({
    ...left.review,
    pending: undefined,
    stage: 'failed',
    refusal: left.refusal,
    followed: true,
  });
  openDialog(TAB, 'APPROVE');
  await answered();
  expect(dialog()?.text).toBe('Ship it.');
  expect(stepNow()).toMatchObject({
    label: 'Approve',
    problem: {
      title: `Couldn’t approve ${HEAD.slice(0, 7)}`,
      reason: 'It wasn’t sent before Lo quit.',
    },
  });
  // One Lo looks for is named too.
  sents.set('v0', undefined);
  heard({ ...standing('checking'), review: left.review });
  expect(sents.get('v0')).toMatchObject({ event: 'APPROVE', stage: 'lost' });
  heard(standing(null));
});

test('nothing is submitted until the tab is read as the account its repo was switched to', () => {
  open('APPROVE');
  view.now = { reading: true };
  expect(stepNow()?.off).toBe('Reading as rozed-bot…');
  submit();
  expect(sent()).toEqual([]);
  view.now = {};
  expect(stepNow()?.off).toBeUndefined();
});

test('while a comment sent waits for its file, nothing goes, and once it’s in the review does', async () => {
  written.uploading = true;
  onTestFinished(() => {
    written.uploading = false;
  });
  open('COMMENT');
  submit();
  expect(sent()).toEqual([]);
  expect(stepNow()?.off).toBe('A file is still uploading');
  written.uploading = false;
  submit();
  await answered();
  expect(sent()).toHaveLength(1);
  said('COMMENT');
});

test('while GitHub asks Lo to hold off nothing goes, and once it’s over the review does', async () => {
  vi.setSystemTime(1_000);
  open('APPROVE', 'Ship it.', { ...NOTHING, pausedUntil: 5_000 });
  submit();
  expect(sent()).toEqual([]);
  vi.setSystemTime(5_000);
  submit();
  await answered();
  expect(sent()).toHaveLength(1);
  said('APPROVE');
});

/** Your pending review on view `v0`, as main says it. */
const PENDING: PendingReviewRow = { kind: 'pending', id: 'PRR_1', commit: HEAD, comments: 2 };

test('the pending review’s comments go with the review from the press, and are back if it doesn’t go', async () => {
  pendings.set('v0', PENDING);
  answers['review.submit'] = () => ({
    kind: 'refused',
    refusal: { kind: 'github', message: 'Unprocessable.' },
  });
  open('COMMENT');
  expect(subjectOf('v0')?.pending).toEqual(PENDING);
  submit();
  expect(written.posted).toEqual([{ id: 'PRR_1', stands: 'going' }]);
  await answered();
  expect(written.posted.at(-1)).toBeUndefined();
  heard(standing('sending'));
  heard(standing(null));

  answers['review.submit'] = () => ({ kind: 'submitted', event: 'COMMENT', id: 'PRR_1' });
  open('COMMENT');
  written.posted = [];
  submit();
  await answered();
  said('COMMENT');
  expect(written.posted.at(-1)).toEqual({ id: 'PRR_1', stands: 'taken', made: 'PRR_1' });
  expect(written.posted).not.toContain(undefined);
});

/** How the pending review submitted has stood, as the threads and their count were told, in turn. */
const stood = () => [...new Set(written.posted.map((now) => now?.stands))];

test('its answer lost, the pending review stays gone while Lo looks, and once it’s found, and is back once it isn’t', async () => {
  pendings.set('v0', PENDING);
  answers['review.submit'] = () => ({ kind: 'lost' });
  open('COMMENT');
  submit();
  heard(standing('sending'));
  heard(standing('checking'));
  await answered();
  heard({ ...standing(null), submitted: { event: 'COMMENT', on: HEAD, id: 'PRR_1' } });
  expect(stood()).toEqual(['going', 'checking', 'taken']);

  open('COMMENT');
  written.posted = [];
  submit();
  heard(standing('sending'));
  heard(standing('checking'));
  await answered();
  // Nobody knows whether it went, until Lo looks again.
  heard(standing('unknown'));
  heard(standing('checking'));
  expect(stood()).toEqual(['going', 'checking', 'unknown']);
  expect(written.posted.at(-1)).toEqual({ id: 'PRR_1', stands: 'checking' });
  heard(standing('notSubmitted'));
  expect(written.posted.at(-1)).toBeUndefined();
});

/** What the dialog's main button says at work, or nothing where it isn't on an approve and merge. */
function works() {
  const step = stepNow();
  return step?.ship && [step.working, step.busy, step.takes, step.sends];
}

describe('an approve and merge on its way', () => {
  const PRESSED = 'b'.repeat(40);

  /** It stands on view `v0` as `at` says, whether or not it's `stoppable`, as `key`. */
  function ships(at: Ship['at'], stoppable = true, key = 'S1'): void {
    const working = at === 'approving' ? 'Approving…' : 'Merging…';
    merges.ships.set('v0', { key, head: PRESSED, at, stoppable, working, says: working });
  }

  test('is what the dialog opens on, as it was pressed, and nothing in that changes or goes', () => {
    for (const at of ['held', 'approving', 'merging'] as const) {
      ships(at);
      openDialog(TAB, 'COMMENT');
      expect(dialog()).toMatchObject({ event: 'APPROVE', on: PRESSED, ship: 'S1' });
      const working = at === 'approving' ? 'Approving…' : 'Merging…';
      expect(works()).toEqual([working, true, false, undefined]);
      stepVerdict(1);
      expect(dialog()?.event).toBe('APPROVE');
      submit();
      runPrimary();
      expect(sent()).toEqual([]);
      closeDialog();
    }
  });

  test('stops as the dialog is left with its button while it can be, and never as it’s left another way', () => {
    ships('approving');
    openDialog(TAB, 'APPROVE');
    closeDialog();
    expect(merges.stopped).toEqual([]);
    openDialog(TAB, 'APPROVE');
    leave();
    expect(merges.stopped).toEqual(['v0']);
    // Its approval on its way still, there's nothing left to stop: the button says Close.
    sents.set('v0', { event: 'APPROVE', on: PRESSED, pending: undefined, stage: 'going' });
    submitting.set('v0', 'sending');
    ships('approving', false);
    openDialog(TAB, 'APPROVE');
    leave();
    expect(dialog()).toBeUndefined();
    expect([merges.stopped, takesBack(), toasts()]).toEqual([['v0'], [], []]);
  });

  test('has the dialog opened on it stay past GitHub’s answer to the approval, until all of it is over', async () => {
    sents.set('v0', { event: 'APPROVE', on: PRESSED, pending: undefined, stage: 'going' });
    submitting.set('v0', 'sending');
    ships('approving');
    open('APPROVE', '');
    heard({ ...standing(null), submitted: { event: 'APPROVE', on: PRESSED, id: 'PRR_1' } });
    expect(works()).toBeDefined();
    ships('merging', false);
    expect([shipIsOver(), works()]).toEqual([false, expect.anything()]);
    // Another pressed since is another's.
    ships('merging', false, 'S2');
    expect(works()).toBeUndefined();
    ships('over', false, 'S2');
    expect(shipIsOver()).toBe(false);
    ships('over', false);
    expect(shipIsOver()).toBe(true);
    closeDialog();
    expect(shipIsOver()).toBe(false);
    await answered();
  });

  test('whose approval didn’t go, leaves the dialog on it a review to change and press again', () => {
    ships('approving');
    open('COMMENT');
    expect([dialog()?.event, isHeld(dialog()!)]).toEqual(['APPROVE', true]);
    ships('unapproved', false);
    expect([shipIsOver(), works(), isHeld(dialog()!)]).toEqual([false, undefined, false]);
    expect(stepNow()).toMatchObject({ label: 'Approve', busy: false, takes: true });
    stepVerdict(1);
    expect(dialog()?.event).not.toBe('APPROVE');
  });

  test('refused beside a review on its way, leaves that one the dialog’s, whose Cancel takes it back', async () => {
    sents.set('v0', { event: 'APPROVE', on: HEAD, pending: undefined, stage: 'going' });
    submitting.set('v0', 'sending');
    ships('unapproved', false);
    answers['review.takeBack'] = () => true;
    openDialog(TAB, 'APPROVE');
    expect([works(), isHeld(dialog()!)]).toEqual([undefined, true]);
    leave();
    await answered();
    expect([merges.stopped, takesBack().length]).toEqual([[], 1]);
  });

  test('is only what the dialog says once it opened on it: opened as the merge has left, it’s for another review', () => {
    ships('merging', false);
    open('COMMENT');
    expect(works()).toBeUndefined();
    expect(stepNow()).toMatchObject({ label: 'Comment', busy: false, takes: true });
    leave();
    expect(merges.stopped).toEqual([]);
    // One it could hear of only once it was open it stays on, until that's over.
    openDialog(TAB, 'COMMENT');
    ships('merging');
    expect(works()).toBeDefined();
    showsShip('v0', 'S1');
    ships('merging', false);
    expect([works() === undefined, dialog()?.event]).toEqual([false, 'COMMENT']);
    ships('over', false);
    expect(shipIsOver()).toBe(true);
    closeDialog();
    // One that ended unapproved is said by the review.
    ships('unapproved', false);
    openDialog(TAB, 'APPROVE');
    expect(works()).toBeUndefined();
  });
});

describe('a review that waits for a comment in it', () => {
  let answer = Promise.withResolvers<SubmitOutcome>();

  /** Approves, and main says the review waits. */
  function waits(): void {
    answer = Promise.withResolvers();
    answers['review.submit'] = () => answer.promise;
    answers['review.takeBack'] = () => true;
    pendings.set('v0', PENDING);
    open('APPROVE');
    submit();
    heard(standing('sending'));
    heard(standing('waiting'));
  }

  /** The dialog is left with Cancel, and main has the review taken back. */
  async function leaves(): Promise<void> {
    openDialog(TAB, 'APPROVE');
    leave();
    heard(standing(null));
    answer.resolve({ kind: 'takenBack' });
    await answered();
  }

  test('has its comments pending meanwhile, and nothing drawn as submitted, and goes once main says', async () => {
    waits();
    expect(sents.get('v0')).toMatchObject({ event: 'APPROVE', stage: 'going' });
    expect(sentReview(sents.get('v0'), 'waiting')).toBeUndefined();
    heard(standing('sending'));
    expect(sentReview(sents.get('v0'), 'sending')).toMatchObject({ state: 'sending' });
    answer.resolve({ kind: 'submitted', event: 'APPROVE', id: 'PRR_1' });
    await answered();
    heard({ ...standing(null), submitted: { event: 'APPROVE', on: HEAD, id: 'PRR_1' } });
    expect(stood()).toEqual(['going', 'waiting', 'taken']);
    expect(sents.get('v0')).toMatchObject({ stage: 'done' });
    expect(takesBack()).toEqual([]);
  });

  test('opened again, its dialog is as it was pressed, and only leaving it takes the review back', async () => {
    waits();
    view.now = { shown: 'b'.repeat(40) };
    openDialog(TAB, 'COMMENT');
    expect(dialog()).toMatchObject({ event: 'APPROVE', on: HEAD, text: 'Ship it.' });
    expect(stepNow()).toMatchObject({ busy: true, takes: false });
    // A click outside, or another tab, leaves it be.
    closeDialog();
    expect(submitting.get('v0')).toBe('waiting');
    openDialog(TAB, 'APPROVE');
    leave();
    expect(dialog()).toBeUndefined();
    expect(takesBack()).toEqual([['review.takeBack', { id: 'v0' }]]);
    // The header says it waits until main has it taken back.
    expect([sents.get('v0')?.stage, submitting.get('v0')]).toEqual(['going', 'waiting']);
    expect(toasts()).toEqual([]);
    heard(standing(null));
    answer.resolve({ kind: 'takenBack' });
    await answered();
    expect([sents.get('v0'), submitting.get('v0')]).toEqual([undefined, null]);
    expect(written.posted.at(-1)).toBeUndefined();
    expect(toasts()).toEqual(['Cancelled your approval']);
    // Its summary stays, for the next.
    openDialog(TAB, 'APPROVE');
    expect(dialog()?.text).toBe('Ship it.');
    leave();
    expect(takesBack()).toHaveLength(1);
  });

  test('says so from the press, before main does, and to a dialog opened again at once', async () => {
    written.checked = new Map([['C_1', 'comment']]);
    const review = Promise.withResolvers<SubmitOutcome>();
    answers['review.submit'] = () => review.promise;
    pendings.set('v0', PENDING);
    open('APPROVE');
    expect(stepNow()).toMatchObject({ takes: true, busy: false, off: undefined });
    submit();
    expect(submitting.get('v0')).toBe('waiting');
    expect(stood()).not.toContain('going');
    openDialog(TAB, 'COMMENT');
    expect(stepNow()).toMatchObject({ label: 'Approve', busy: true, takes: false });
    leave();
    expect(takesBack()).toHaveLength(1);
    // Main says it waits only then, and that it's over.
    heard(standing('waiting'));
    heard(standing(null));
    review.resolve({ kind: 'takenBack' });
    await answered();
    expect([sents.get('v0'), submitting.get('v0')]).toEqual([undefined, null]);
  });

  test('taken back before main has it, as a comment sent just before goes first, never goes, and what was typed is saved', async () => {
    written.checked = new Map([['C_1', 'comment']]);
    const before = Promise.withResolvers<undefined>();
    written.leaving = before.promise;
    pendings.set('v0', PENDING);
    open('APPROVE', 'Ship it, once green.');
    submit();
    expect(drafts()).toEqual([]);
    openDialog(TAB, 'APPROVE');
    leave();
    expect(drafts()).toEqual([{ id: 'v0', as: 'rozed-bot', text: 'Ship it, once green.' }]);
    expect([sents.get('v0'), submitting.get('v0')]).toEqual([undefined, null]);
    expect(toasts()).toEqual(['Cancelled your approval']);
    before.resolve(undefined);
    await answered();
    expect([sent(), takesBack()]).toEqual([[], []]);
    // The next goes to main, which then takes that back.
    written.leaving = undefined;
    waits();
    await leaves();
    expect(takesBack()).toHaveLength(1);
  });

  test.each<[string, () => Promise<SubmitOutcome>]>([
    ['once asking main failed', () => Promise.reject(new Error('Main is gone.'))],
    [
      'once main refused it at once',
      () => Promise.resolve({ kind: 'refused', refusal: { kind: 'uploading' } }),
    ],
  ])('waits no more, as far as the window says, %s', async (_, submits) => {
    written.checked = new Map([['C_1', 'comment']]);
    answers['review.submit'] = submits;
    pendings.set('v0', PENDING);
    open('APPROVE');
    submit();
    await answered();
    expect(submitting.get('v0')).toBeNull();
    expect(sents.get('v0')).toMatchObject({ stage: 'failed' });
  });

  test('is taken back once the comment is found too, for as long as its dialog says it’s on its way', async () => {
    waits();
    openDialog(TAB, 'APPROVE');
    heard(standing('sending'));
    expect(stepNow()).toMatchObject({ busy: true, problem: undefined });
    await leaves();
    expect(takesBack()).toHaveLength(1);
    expect([sents.get('v0'), submitting.get('v0')]).toEqual([undefined, null]);
    expect(toasts()).toEqual(['Cancelled your approval']);
  });

  test('can’t be taken back once its answer is lost, before that comes here too', async () => {
    waits();
    openDialog(TAB, 'APPROVE');
    heard(standing('checking'));
    leave();
    expect(takesBack()).toEqual([]);
    answer.resolve({ kind: 'lost' });
    await answered();
    expect(sents.get('v0')).toMatchObject({ stage: 'lost' });
    expect(toasts()).toEqual([]);
  });

  test('that had left as it’s taken back goes on in the header, and a toast says so', async () => {
    waits();
    answers['review.takeBack'] = () => false;
    openDialog(TAB, 'APPROVE');
    leave();
    // Main had it on its way by then.
    const review = { event: 'APPROVE', on: HEAD } as const;
    heard({ ...standing('sending'), review });
    await answered();
    expect(notices()[0]).toMatchObject({
      title: 'Couldn’t cancel the approval of #94',
      body: 'It had already gone.',
    });
    expect([sents.get('v0')?.stage, submitting.get('v0')]).toEqual(['going', 'sending']);
    heard({ ...standing(null), submitted: { ...review, id: 'PRR_1' } });
    answer.resolve({ kind: 'submitted', event: 'APPROVE', id: 'PRR_1' });
    await answered();
    expect(sents.get('v0')).toMatchObject({ event: 'APPROVE', stage: 'done' });
    expect(summaryBox('v0').state.text).toBe('');
  });

  test('taken back with no answer from main says that it may still go, and why', async () => {
    waits();
    answers['review.takeBack'] = () => {
      throw new Error('Main is gone.');
    };
    openDialog(TAB, 'APPROVE');
    leave();
    await answered();
    expect(notices()[0]).toMatchObject({
      title: 'Couldn’t cancel the approval of #94',
      body: 'It may still go.',
      details: 'Main is gone.',
    });
    expect(sents.get('v0')?.stage).toBe('going');
    heard(standing(null));
    answer.resolve({ kind: 'takenBack' });
    await answered();
  });

  test('that didn’t go as it’s taken back says why, and nothing of having gone', async () => {
    waits();
    openDialog(TAB, 'APPROVE');
    const taken = Promise.withResolvers<boolean>();
    answers['review.takeBack'] = () => taken.promise;
    window.dispatchEvent(new Event('pointerdown'));
    leave();
    heard(standing(null));
    answer.resolve({ kind: 'refused', refusal: { kind: 'late' } });
    await answered();
    taken.resolve(false);
    await answered();
    expect(sents.get('v0')).toMatchObject({ stage: 'failed', refusal: { kind: 'late' } });
    expect(toasts()).toEqual([]);
  });

  test('isn’t hidden by the answer to the one before it, coming late', async () => {
    const first = Promise.withResolvers<SubmitOutcome>();
    answers['review.submit'] = () => first.promise;
    open('COMMENT', 'First.');
    submit();
    heard(standing('sending'));
    heard({ ...standing(null), submitted: { event: 'COMMENT', on: HEAD, id: 'PRR_0' } });
    waits();
    first.resolve({ kind: 'submitted', event: 'COMMENT', id: 'PRR_0' });
    await answered();
    expect(sents.get('v0')).toMatchObject({ event: 'APPROVE', stage: 'going' });
    expect(submitting.get('v0')).toBe('waiting');
    await leaves();
    expect(takesBack()).toHaveLength(1);
  });

  test('pressed in another window after one pressed here waits in this one’s header, whenever that one is answered', async () => {
    const first = Promise.withResolvers<SubmitOutcome>();
    answers['review.submit'] = () => first.promise;
    open('COMMENT', 'First.');
    submit();
    heard(standing('sending'));
    heard({ ...standing(null), submitted: { event: 'COMMENT', on: HEAD, id: 'PRR_0' } });
    heard({ ...standing('waiting'), review: { event: 'APPROVE', on: HEAD } });
    first.resolve({ kind: 'submitted', event: 'COMMENT', id: 'PRR_0' });
    await answered();
    expect(sents.get('v0')).toMatchObject({ event: 'APPROVE', stage: 'going' });
    expect(submitting.get('v0')).toBe('waiting');
    heard(standing(null));
  });

  const UNSENT: SubmitRefusal = { kind: 'comments', why: 'unsent', comments: ['PRRC_1'] };
  const toast = ['Couldn’t approve #94'];
  test.each([
    ['comes back in its dialog where the comment wasn’t sent', 'unsent', 'APPROVE', []],
    ['and where its edit wasn’t saved', 'unsaved', 'APPROVE', []],
    ['and where the reader had deleted it', 'undeleted', 'APPROVE', []],
    ['and where nobody can tell', 'unconfirmed', 'APPROVE', []],
    ['says it in a toast to a reader who has gone on', 'unsent', undefined, toast, 'clicks'],
    ['and to one who types in a box', 'unsent', undefined, toast, 'types'],
    ['and to one on another tab', 'unsent', undefined, toast, 'leaves'],
    ['stays closed where the reader deleted the comment', 'deleted', undefined, []],
    ['stays closed where they changed it', 'changed', undefined, []],
  ] as const)('%s', async (_, why, event, says, does?: 'clicks' | 'types' | 'leaves') => {
    const refusal: SubmitRefusal = { kind: 'comments', why, comments: ['PRRC_1'] };
    written.unsent = ['PRRC_1'];
    inputsSoFar();
    waits();
    if (does === 'clicks') window.dispatchEvent(new Event('pointerdown'));
    written.typing = does === 'types';
    if (does === 'leaves') tabs.active = { ...TAB, id: 'v1', number: 95 };
    heard(standing(null));
    // Nor is it said to have gone meanwhile.
    expect(submitting.get('v0')).toBe('waiting');
    answer.resolve({ kind: 'refused', refusal });
    await answered();
    expect(submitting.get('v0')).toBeNull();
    expect(sents.get('v0')).toMatchObject({ stage: 'failed', refusal });
    expect(dialog()?.event).toBe(event);
    expect(dialog()?.back).toBe(event && true);
    expect(stepNow()?.takes).toBe(event && true);
    expect(toasts()).toEqual(says);
    // The toast's button shows the comment, and lets the toast go.
    notices()[0]?.action?.onClick();
    expect(written.shown).toEqual(says.length > 0 ? ['PRRC_1'] : []);
    expect(toasts()).toEqual([]);
  });

  test('says so in the dialog alone, where the reader has opened that again', async () => {
    written.unsent = ['PRRC_1'];
    waits();
    window.dispatchEvent(new Event('pointerdown'));
    openDialog(TAB, 'COMMENT');
    heard(standing(null));
    answer.resolve({ kind: 'refused', refusal: UNSENT });
    await answered();
    expect(stepNow()).toMatchObject({ takes: true, problem: { missing: ['PRRC_1'] } });
    expect(toasts()).toEqual([]);
  });

  test('its toast opens the review again once the comment was sent, or discarded', async () => {
    waits();
    window.dispatchEvent(new Event('pointerdown'));
    heard(standing(null));
    answer.resolve({ kind: 'refused', refusal: UNSENT });
    await answered();
    expect(notices()[0]?.action?.label).toBe('Show comment');
    notices()[0]?.action?.onClick();
    await vi.advanceTimersByTimeAsync(20);
    expect(toasts()).toEqual([]);
    expect(dialog()).toMatchObject({ view: 'v0', event: 'APPROVE' });
  });

  test('that came back shows the comment in its dialog’s place, while there’s one left to show', () => {
    written.unsent = ['PRRC_2'];
    open('APPROVE');
    expect(showsMissing('v0', ['PRRC_1'])).toBeUndefined();
    showsMissing('v0', ['PRRC_1', 'PRRC_2'])?.();
    expect(dialog()).toBeUndefined();
    expect(written.shown).toEqual(['PRRC_2']);
  });

  test('says nothing more once its account is removed', async () => {
    waits();
    heard(standing(null));
    answer.resolve({ kind: 'takenBack' });
    await answered();
    expect(sents.get('v0')).toBeUndefined();
    expect(toasts()).toEqual([]);
  });

  test('pressed in another window waits in this one’s header too, and is over as main says', () => {
    const review = { event: 'REQUEST_CHANGES', on: HEAD } as const;
    heard({ ...standing('waiting'), review });
    expect(sents.get('v0')).toMatchObject({ ...review, stage: 'going', followed: true });
    openDialog(TAB, 'APPROVE');
    expect(dialog()?.event).toBe('REQUEST_CHANGES');
    closeDialog();
    heard(standing(null));
    expect(sents.get('v0')).toBeUndefined();
  });
});

/** A thread of your pending review, its comment there a reply where `reply`. */
function waiting(reply: boolean): unknown {
  const mine = { id: 'C_1', author: 'rozed-bot', body: 'Why two?', state: 'PENDING' };
  const theirs = { ...mine, id: 'C_0', author: 'mira-chen', state: 'SUBMITTED' };
  return { subject: 'FILE', path: 'src/a.ts', comments: reply ? [theirs, mine] : [mine] };
}

test('the timeline has what was submitted from the press, until it shows it, or five minutes after GitHub took it', async () => {
  pendings.set('v0', PENDING);
  open('APPROVE', 'Ship it.');
  const at = Date.now();
  submit();
  const wrote = { text: 'Ship it.', comments: 2, wentAt: at };
  expect(sents.get('v0')).toMatchObject({ stage: 'going', wrote });
  await answered();
  expect(sents.get('v0')).toMatchObject({ stage: 'done', id: 'PRR_1', wrote });
  settleReview('v0', at - 1);
  expect(sents.get('v0')?.wrote).toEqual(wrote);
  vi.advanceTimersByTime(5 * 60_000);
  // The header goes on saying it.
  expect(sents.get('v0')).toMatchObject({ stage: 'done', wrote: undefined });
  said('APPROVE');
});

test('the timeline has the ID of the pending review submitted, where GitHub had named that', async () => {
  for (const [id, pending] of [
    ['PRR_1', 'PRR_1'],
    ['sent:3', undefined],
  ]) {
    pendings.set('v0', { ...PENDING, id: id! });
    open('APPROVE', 'Ship it.');
    submit();
    const review = sentReview(sents.get('v0'), null);
    expect(review).toMatchObject({ text: 'Ship it.', comments: 2, state: 'sending' });
    expect(review?.pending).toBe(pending);
    await answered();
    said('APPROVE');
  }
  expect(sentReview(sents.get('v0'), null)).toMatchObject({ state: 'sent', id: 'PRR_1' });
});

test('the timeline has the reviews it had at the press, to tell GitHub’s copy of this one by', async () => {
  let had = new Set(['PRR_0']);
  readReviewsListed(() => had);
  onTestFinished(() => readReviewsListed(() => undefined));
  open('APPROVE');
  submit();
  had = new Set(['PRR_0', 'PRR_1']);
  await answered();
  expect(sentReview(sents.get('v0'), null)?.listed).toEqual(new Set(['PRR_0']));
  said('APPROVE');
});

test('a review GitHub’s timeline never lists, only replies with no summary, isn’t drawn there', async () => {
  pendings.set('v0', PENDING);
  written.threads = [waiting(true)];
  open('COMMENT', '');
  submit();
  expect(sents.get('v0')).toMatchObject({ stage: 'going', wrote: undefined });
  await answered();
  said('COMMENT');
  // One that starts a thread is.
  written.threads = [waiting(true), waiting(false)];
  pendings.set('v0', PENDING);
  open('COMMENT', '');
  submit();
  expect(sents.get('v0')?.wrote).toMatchObject({ text: '', comments: 2 });
  await answered();
  said('COMMENT');
});

test('a review submitted elsewhere says nothing of what was pressed here', async () => {
  answers['review.submit'] = () => ({
    kind: 'refused',
    refusal: { kind: 'github', message: 'Unprocessable.' },
  });
  open('APPROVE', 'Ship it.');
  submit();
  await answered();
  heard(standing('sending'));
  heard(standing(null));
  heard({ ...standing(null), submitted: { event: 'COMMENT', on: HEAD, id: 'PRR_7' } });
  expect(sents.get('v0')).toMatchObject({ event: 'COMMENT', stage: 'done', wrote: undefined });
});

test('the dialog opens with the summary main keeps, untouched, or before what was typed by then', async () => {
  answers['review.dialog'] = () => keeps('From before.');
  openDialog(TAB, 'COMMENT');
  // Until Lo knows of one, a press waits.
  expect(stepNow()).toMatchObject({ busy: true });
  await answered();
  expect(dialog()).toMatchObject({ text: 'From before.' });
  expect(stepNow()?.busy).toBe(false);
  closeDialog();
  expect(drafts()).toEqual([]);
  leaveSummary('v0');
  openDialog(TAB, 'COMMENT');
  typed('Typed already.');
  await answered();
  expect(dialog()?.text).toBe('From before.\n\nTyped already.');
  // Both are saved.
  await vi.advanceTimersByTimeAsync(300);
  expect(drafts()).toEqual([{ id: 'v0', as: 'rozed-bot', text: 'From before.\n\nTyped already.' }]);
  // Known, what main says as it opens again takes nothing from what's typed since.
  closeDialog();
  openDialog(TAB, 'COMMENT');
  typed('Typed anew.');
  await answered();
  expect(dialog()?.text).toBe('Typed anew.');
});

test('`⇥` chooses the next verdict, but not once the review is on its way', () => {
  open('COMMENT');
  stepVerdict(1);
  expect(dialog()?.event).toBe('REQUEST_CHANGES');
  stepVerdict(-1);
  expect(dialog()?.event).toBe('COMMENT');
  submitting.set('v0', 'sending');
  stepVerdict(1);
  expect(dialog()?.event).toBe('COMMENT');
});

test('as the repo is switched to another account, the dialog closes, its summary kept as the account’s that wrote it', async () => {
  // Main keeps what it's sent, though the dialog hasn't opened on it since Lo started.
  let kept: unknown = 'Kept from before.';
  answers['review.kept'] = () => kept !== '';
  answers['review.draft'] = (input) => {
    kept = Reflect.get(Object(input), 'text');
  };
  expect(await summariesIn('v0', 'rozed-bot')).toBe(1);
  expect(bridge.calls.at(-1)).toEqual(['review.kept', { id: 'v0', as: 'rozed-bot' }]);
  open('APPROVE', 'Ship it soon.');
  typed('');
  expect(await summariesIn('v0', 'rozed-bot')).toBe(0);
  bridge.calls.length = 0;
  typed('Ship it now.');
  leaveDialog('another');
  expect(dialog()).toBeDefined();
  sents.set('v0', { event: 'APPROVE', on: HEAD, pending: undefined, stage: 'done' });
  leaveAccount('v0');
  expect(dialog()).toBeUndefined();
  // What the account sent isn't the next one's.
  expect(sents.get('v0')).toBeUndefined();
  expect(drafts()).toEqual([{ id: 'v0', as: 'rozed-bot', text: 'Ship it now.' }]);
});

test('as the repo is switched, a review whose answer was lost is said once, for all its tabs', async () => {
  answers['review.submit'] = () => ({ kind: 'lost' });
  tabs.open = [TAB, { ...TAB, id: 'v2' }];
  summaryBox('v2');
  open('APPROVE');
  submit();
  await answered();
  heard(standing('sending'));
  heard(standing('checking'));
  expect(toasts()).toEqual([]);
  leaveAccount('v0');
  leaveAccount('v2');
  expect(notices()).toMatchObject([
    { title: 'Approval of #94 not confirmed', body: 'GitHub didn’t respond.' },
  ]);
  // The dialog there is the next account's.
  expect(notices()[0]?.action).toBeUndefined();
  expect(sents.get('v0')).toBeUndefined();
  heard(standing(null));
  leaveSummary('v2');
});

test('the tabs of a pull request have one summary, so a file attached in one goes into it as another has written it since', async () => {
  const placed = '![Uploading shot.png…](lo-upload:9f86d081884c7d65)';
  const other: PullTab = { ...TAB, id: 'v2' };
  tabs.open = [TAB, other];
  open('COMMENT', placed);
  const attached = summaryBox('v0');
  closeDialog();
  openDialog(other, 'COMMENT');
  await answered();
  expect(dialog()?.text).toBe(placed);
  typed(`Rewritten. ${placed}`);
  closeDialog();
  void attached.rewrite(attached.state.text.replace(placed, 'The file.'));
  const last = { as: 'rozed-bot', text: 'Rewritten. The file.' };
  expect(drafts().at(-1)).toEqual({ id: 'v2', ...last });
  // The last tab it was written in closed, it goes on in the other.
  leaveSummary('v2');
  expect(written.moved).toEqual([]);
  void attached.rewrite(attached.state.text);
  expect(drafts().at(-1)).toEqual({ id: 'v0', ...last });
});

test('a file on its way into a closed tab’s summary goes into the one its pull request’s next tab opens', async () => {
  const placed = '![Uploading shot.png…](lo-upload:9f86d081884c7d65)';
  open('COMMENT', placed);
  const box = summaryBox('v0');
  tabs.open = [];
  leaveSummary('v0');
  expect(dialog()).toBeUndefined();
  expect(written.moved).toEqual([{ left: box }]);
  // No dialog shows it: what its file changes is saved at once.
  answers['review.draft'] = () => undefined;
  expect(await box.rewrite('![shot](https://example.com/a.png)')).toBe('saved');
  // Read as the next tab is drawn, it may change before the dialog opens on it.
  const next: PullTab = { ...TAB, id: 'v2' };
  tabs.open = [next];
  answers['review.dialog'] = () => keeps(placed);
  readKept('v2');
  await answered();
  expect(summaryBox('v2').known).toBe(false);
  openDialog(next, 'COMMENT');
  await answered();
  expect(summaryBox('v2').state.text).toBe(placed);
  expect(written.moved.at(-1)).toEqual({ taken: summaryBox('v2') });
  leaveSummary('v2');
});

test('another tab on screen closes the dialog, its summary kept', () => {
  open('APPROVE');
  leftScreen({ id: 'v0' });
  expect(dialog()).toBeDefined();
  leftScreen({ id: 'v1' });
  expect(dialog()).toBeUndefined();
  expect(summaryBox('v0').state.text).toBe('Ship it.');
});

test('once Lo can’t tell whether it went, nothing is sent again, and "Check again" only looks', async () => {
  open('COMMENT');
  heard(standing('unknown'));
  expect(stepNow()).toMatchObject({
    label: 'Check again',
    does: 'check',
    problem: { title: 'Review not confirmed' },
  });
  submit();
  expect(sent()).toEqual([]);
  runPrimary();
  expect(bridge.calls.filter(([channel]) => channel === 'review.check')).toEqual([
    ['review.check', { id: 'v0' }],
  ]);
  const looks = { label: 'Check again', busy: true, working: 'Checking…' };
  await answered();
  expect(stepNow()).toMatchObject(looks);
  heard(standing('checking'));
  expect(stepNow()).toMatchObject(looks);
  // Not found: now it can go again.
  heard(standing('notSubmitted'));
  expect(stepNow()).toMatchObject({ label: 'Comment', does: 'submit', busy: false });
  expect(sent()).toEqual([]);
  // A look main doesn't make leaves the button its own.
  heard(standing('unknown'));
  answers['review.check'] = () => false;
  checkAgain();
  await answered();
  expect(stepNow()).toMatchObject({ label: 'Check again', busy: false });
});

test('a lost answer heard away from its header is said in a toast as its tab closes, unless another tab has it', async () => {
  answers['review.submit'] = () => ({ kind: 'lost' });
  /** Approves, loses the answer with another tab on screen, and closes a second tab of it. */
  const lose = async () => {
    tabs.open = [TAB, { ...TAB, id: 'v2' }];
    tabs.active = TAB;
    open('APPROVE');
    submit();
    tabs.active = { id: 'v7', kind: 'recent' };
    await answered();
    heard(standing('sending'));
    heard(standing('checking'));
    summaryBox('v2');
    leaveSummary('v2');
    tabs.open = [TAB];
  };
  await lose();
  expect(toasts()).toEqual([]);
  tabs.open = [];
  leaveSummary('v0');
  expect(notices().at(-1)).toMatchObject({
    title: 'Approval of #94 not confirmed',
    body: 'GitHub didn’t respond.',
    action: { label: 'Open review' },
  });
  // Found by the time its tab closes, it has nothing more to say.
  vi.advanceTimersByTime(60_000);
  submitting.set('v0', null);
  await lose();
  heard({ ...standing(null), submitted: { event: 'APPROVE', on: HEAD, id: 'PRR_1' } });
  tabs.open = [];
  leaveSummary('v0');
  expect(toasts()).toEqual(['Approved #94']);
});

test('whether it can be approved goes by GitHub, never by the state its tab was opened with', () => {
  const tab: PullTab = { ...TAB, title: 'Limit each query', state: 'merged' };
  tabs.active = tab;
  view.now = { header: null };
  expect(approvable()).toBe(tab);
  view.now = { header: { state: 'merged', author: 'mira-chen' } };
  tabs.active = { ...tab, state: 'open' };
  expect(approvable()).toBe('Already merged');
});

test('a lost answer that turns out not to have gone is said where the reader is', async () => {
  answers['review.submit'] = () => ({ kind: 'lost' });
  open('APPROVE');
  submit();
  await answered();
  expect(sents.get('v0')?.stage).toBe('lost');
  expect(submitting.get('v0')).toBe('checking');
  heard(standing('sending'));
  expect(submitting.get('v0')).toBe('checking');
  heard(standing('checking'));
  tabs.active = undefined;
  heard(standing('notSubmitted'));
  expect(sents.get('v0')).toMatchObject({ event: 'APPROVE', stage: 'failed' });
  expect(notices().at(-1)).toMatchObject({
    title: 'Couldn’t approve #94',
    body: 'GitHub didn’t respond.',
  });
});

test('a refusal that comes before what main said of the review on its way stays, and that changes nothing', async () => {
  answers['review.submit'] = () => ({
    kind: 'refused',
    refusal: { kind: 'github', message: 'Unprocessable.' },
  });
  open('COMMENT');
  submit();
  await answered();
  openDialog(TAB, 'COMMENT');
  const refused = {
    label: 'Comment',
    busy: false,
    problem: { title: 'Couldn’t comment on aaaaaaa', details: 'Unprocessable.' },
  };
  await answered();
  expect(stepNow()).toMatchObject(refused);
  heard(standing('sending'));
  expect(stepNow()).toMatchObject(refused);
  heard(standing('waiting'));
  expect(stepNow()).toMatchObject(refused);
  heard(standing(null));
  expect(stepNow()).toMatchObject(refused);
  // It says so until the next review goes, whatever's typed: nothing under it moves.
  typed('Another go.');
  expect(stepNow()).toMatchObject(refused);
  // From here, what main says is newer: as another view's review on its way.
  heard(standing('sending'));
  expect(stepNow()?.busy).toBe(true);
});

test('a refusal main gives at once, having said nothing, holds nothing', async () => {
  answers['review.submit'] = () => ({
    kind: 'refused',
    refusal: { kind: 'busy', why: 'sending' },
  });
  open('COMMENT');
  submit();
  await answered();
  heard(standing('sending'));
  expect(submitting.get('v0')).toBe('sending');
});

test('the dialog open as the window crashed opens again as it was, what’s typed meanwhile after its summary', async () => {
  const stops = [
    listen(window, new Registry({ system: 'mac', commands: [] })),
    followDialog(),
    () => sessionStorage.clear(),
  ];
  onTestFinished(() => {
    for (const stop of stops) stop();
  });
  answers['review.dialog'] = () => keeps('Ship');
  openDialog(TAB, 'APPROVE', { on: OLDER });
  // The next page: nothing of the last one's, but what it noted.
  goOnWriting();
  reviewStore.setState({ dialog: undefined });
  stops.push(followDialog());
  for (const key of ' it') {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  }
  openAgain({ ...TAB, id: 'v1' });
  expect(dialog()).toBeUndefined();
  // It waits for the summary main keeps.
  readKept('v0');
  openAgain(TAB);
  expect(dialog()).toBeUndefined();
  await answered();
  expect(dialog()).toMatchObject({ event: 'APPROVE', on: OLDER, text: 'Ship', again: true });
  const box = {
    text: dialog()!.text,
    replace: (_from: number, _to: number, text: string) => void (box.text = text),
    focus: vi.fn<() => void>(),
  };
  writeIn('v0', box);
  expect(box.text).toBe('Ship it');
  expect(box.focus).toHaveBeenCalled();
  // Closed, there's none for the page after.
  closeDialog();
  expect(sessionStorage.getItem('lo.writing')).toBe('{}');
});
