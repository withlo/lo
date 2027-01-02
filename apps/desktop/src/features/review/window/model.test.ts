import { Line, type LineRef } from '@lo/review';
import { clock } from '@lo/ui';
import { expect, test } from 'vitest';

import type { PendingReviewRow, ThreadRow, Unsettled } from '../../comments/contract.ts';
import type { ReviewNow } from '../../comments/window/shared.ts';
import type { MergesItself } from '../../merge/window/shared.ts';
import type { ComparisonView } from '../../revisions/contract.ts';
import type { ReviewEventRow, SubmitRefusal } from '../contract.ts';
import {
  cameAfter,
  cancelled,
  nextVerdict,
  otherRevisionOf,
  pausedUntil,
  pendingComments,
  pendingDetail,
  pendingLines,
  showFor,
  standingOf,
  stepOf,
  stillSaid,
  subtitleOf,
  toastOf,
  verdictLine,
  verdictsOf,
  type StepInput,
  type Subject,
} from './model.ts';
import type { Sent } from './store.ts';

const R2 = '2'.repeat(40);
const R3 = '3'.repeat(40);

/** Revisions by their heads, as the comparison names them. */
const label = (head: string) => (head === R3 ? 'r3' : head === R2 ? 'r2' : head.slice(0, 7));

/** Your pending review, with `comments` on `commit`. */
function pendingOn(commit: string | null, comments = 1): PendingReviewRow {
  return { kind: 'pending', id: 'PRR_1', commit, comments };
}

function subject(overrides: Partial<Subject> = {}): Subject {
  return { repo: 'e2e', own: false, on: R3, pending: pendingOn(R3, 3), ...overrides };
}

/** A review sent from here with `event` on r3, on its way unless it says. */
function sent(event: ReviewEventRow, overrides: Partial<Sent> = {}): Sent {
  return { event, on: R3, pending: undefined, stage: 'going', ...overrides };
}

/** The dialog as it asks, with a summary typed, unless it says otherwise. */
function input(overrides: Partial<StepInput> = {}): StepInput {
  return {
    subject: subject(),
    event: 'COMMENT',
    text: 'Reads well.',
    kept: true,
    sent: undefined,
    state: null,
    checking: false,
    blocked: undefined,
    ...overrides,
  };
}

test('every verdict is offered, and on your own pull request Approve and Request changes say why they can’t be chosen', () => {
  const theirs = subject();
  expect(subtitleOf(theirs, 4821, label)).toBe('e2e #4821 · r3');
  expect(verdictsOf(theirs, label)).toEqual([
    { value: 'APPROVE', label: 'Approve', off: undefined },
    { value: 'COMMENT', label: 'Comment', off: undefined },
    { value: 'REQUEST_CHANGES', label: 'Request changes', off: undefined },
  ]);
  expect(verdictLine(theirs, 'APPROVE', label).says).toBe('Approves the changes at r3.');
  const mine = subject({ own: true, pending: { kind: 'none' } });
  const own = 'Authors can’t approve their own pull request';
  expect(verdictsOf(mine, label).map(({ off }) => off)).toEqual([
    own,
    undefined,
    'Authors can’t request changes on their own pull request',
  ]);
  expect(verdictLine(mine, 'APPROVE', label).says).toBe(`${own}.`);
});

test('requesting changes on one that merges all the same says so, and where to stop that', () => {
  const says = (event: ReviewEventRow, past?: MergesItself, of = subject()) =>
    verdictLine(of, event, label, past);
  expect(says('REQUEST_CHANGES')).toEqual({
    says: 'Asks for changes before it merges.',
    warns: false,
  });
  expect(says('REQUEST_CHANGES', 'autoMerge')).toEqual({
    says: 'Auto-merge is on, so it can still merge. Turn it off in the merge panel.',
    warns: true,
  });
  expect(says('REQUEST_CHANGES', 'autoMergeKept').says).toBe(
    'Auto-merge is on, so it can still merge.',
  );
  expect(says('REQUEST_CHANGES', 'queue')).toEqual({
    says: 'It’s in the merge queue, so it can still merge. Remove it in the merge panel.',
    warns: true,
  });
  expect(says('COMMENT', 'autoMerge').warns).toBe(false);
  // One that can't go merges nothing either way.
  const mine = subject({ own: true, pending: { kind: 'none' } });
  expect(says('REQUEST_CHANGES', 'queue', mine).says).toBe(
    'Authors can’t request changes on their own pull request.',
  );
});

/** The verdict after each, or with -1 before it. */
const round = (of: Subject | undefined, by: 1 | -1) =>
  (['APPROVE', 'COMMENT', 'REQUEST_CHANGES'] as const).map((each) => nextVerdict(of, each, by));

test('`⇥` goes round the verdicts that can be chosen, and never from Comment to Approve', () => {
  expect(round(subject(), 1)).toEqual(['COMMENT', 'REQUEST_CHANGES', 'APPROVE']);
  expect(round(undefined, -1)).toEqual(['REQUEST_CHANGES', 'APPROVE', 'COMMENT']);
  // Your own takes a comment alone.
  expect(round(subject({ own: true }), 1)).toEqual(['COMMENT', 'COMMENT', 'COMMENT']);
});

test('a pending review on another revision dims Approve and Request changes, with "Show r2" while GitHub has it', () => {
  const other = subject({ pending: pendingOn(R2) });
  expect(verdictsOf(other, label).map(({ off }) => off)).toEqual([
    'Your pending review is on r2',
    undefined,
    'Your pending review is on r2',
  ]);
  expect(showFor(other)).toBe(R2);
  const gone = subject({ pending: pendingOn(null) });
  expect(verdictsOf(gone, label)[0]?.off).toBe('Its revision is no longer on GitHub');
  expect(showFor(gone)).toBeUndefined();
  expect(showFor(subject())).toBeUndefined();
});

test('the main button is named for the verdict, and dimmed with why while what can’t go is known', () => {
  const labels = (['COMMENT', 'APPROVE', 'REQUEST_CHANGES'] as const).map(
    (event) => stepOf(input({ event }), label).label,
  );
  expect(labels).toEqual(['Comment', 'Approve', 'Request changes']);
  expect(stepOf(input(), label)).toMatchObject({ does: 'submit', busy: false, problem: undefined });
  const none = subject({ pending: { kind: 'none' } });
  const off = (overrides: Partial<StepInput>) => stepOf(input(overrides), label).off;
  expect(off({})).toBeUndefined();
  expect(off({ subject: undefined })).toBe('Reading pull request…');
  expect(off({ subject: none, text: '  ' })).toBe('Write a summary or a comment first');
  // An approval needs no summary.
  expect(off({ subject: none, text: '', event: 'APPROVE' })).toBeUndefined();
  expect(off({ blocked: 'Offline' })).toBe('Offline');
  // Whether there's a pending review is main's to read again as it's sent.
  expect(off({ subject: subject({ pending: { kind: 'unknown' } }) })).toBeUndefined();
});

test('an approval goes no more where yours stands, unless something’s new in it', () => {
  const at = 100_000;
  const none = subject({ pending: { kind: 'none' } });
  const approves = { subject: none, event: 'APPROVE', text: ' ' } as const;
  const off = (overrides: Partial<StepInput>) =>
    stepOf(input({ ...approves, ...overrides }), label).off;
  const read = verdictRead(R3, at);
  expect(off({ read })).toBe('You already approved this revision');
  const done = sent('APPROVE', { stage: 'done', at });
  // Not there yet, in a read that may be from before it.
  expect(off({ sent: done, read: verdictRead(null, at + 1_000) })).toBeDefined();
  // A comment since leaves it as it is.
  expect(off({ sent: { ...done, event: 'COMMENT' }, read })).toBeDefined();
  for (const goes of [
    { read, text: 'Still good.' },
    { read, subject: subject() },
    // Which may hold comments, or there may be a summary, for main to say.
    { read, subject: subject({ pending: { kind: 'loading' } }) },
    { read, kept: false },
    { read, event: 'REQUEST_CHANGES', text: 'Hold on.' },
    { read: verdictRead(R2, at) },
    { read: verdictRead(R3, at, 'REQUEST_CHANGES') },
    { sent: { ...done, event: 'REQUEST_CHANGES' }, read },
    { sent: { ...done, on: R2 } },
    // Dismissed since.
    { sent: done, read: verdictRead(null, at + 60_000) },
    {},
  ] satisfies Partial<StepInput>[]) {
    expect(off(goes)).toBeUndefined();
  }
});

test('until Lo knows of a summary it keeps, the button is at work and still takes a press', () => {
  const early = { subject: subject({ pending: { kind: 'none' } }), kept: false };
  const checks = { busy: true, takes: true, working: 'Checking…', off: undefined };
  expect(stepOf(input(early), label)).toMatchObject(checks);
  // Nor does it say there's nothing to send.
  expect(stepOf(input({ ...early, text: '' }), label)).toMatchObject(checks);
});

test('a review goes before your pending review is read, but Lo can’t say yet there’s nothing to send', () => {
  const early = { subject: subject({ pending: { kind: 'loading' } }) };
  expect(stepOf(input(early), label)).toMatchObject({ busy: false, off: undefined });
  expect(stepOf(input({ ...early, text: '', event: 'APPROVE' }), label).busy).toBe(false);
  expect(stepOf(input({ ...early, text: '' }), label)).toMatchObject({
    busy: true,
    takes: true,
    off: undefined,
  });
});

test('on its way, the button says so by its verdict, and a press does nothing more', () => {
  expect(stepOf(input({ sent: sent('APPROVE'), event: 'COMMENT' }), label)).toMatchObject({
    busy: true,
    working: 'Approving…',
    takes: false,
  });
  // As another view of the pull request sends one.
  expect(stepOf(input({ state: 'sending' }), label)).toMatchObject({
    busy: true,
    working: 'Commenting…',
  });
});

test('while it waits for a comment in it, the button is at work and a press does nothing', () => {
  const step = stepOf(input({ sent: sent('APPROVE'), state: 'waiting' }), label);
  expect(step).toMatchObject({ busy: true, takes: false, working: 'Checking…', off: undefined });
  expect(step.problem).toBeUndefined();
});

test.each([
  ['unsent', 1, '1 comment wasn’t sent.'],
  ['unsent', 2, '2 comments weren’t sent.'],
  ['unconfirmed', 1, '1 comment isn’t confirmed.'],
  ['unconfirmed', 2, '2 comments aren’t confirmed.'],
  ['checking', 1, '1 comment isn’t confirmed yet.'],
  ['unsaved', 1, '1 edit wasn’t saved.'],
  ['unsaved', 2, '2 edits weren’t saved.'],
  ['undeleted', 1, '1 comment you deleted is still in your pending review.'],
  ['undeleted', 2, '2 comments you deleted are still in your pending review.'],
  ['deleted', 1, 'You deleted a comment in it.'],
  ['changed', 2, 'You changed a comment in it.'],
] as const)('a review with comments that are %s, %i of them, says so', (why, count, reason) => {
  const comments = ['PRRC_1', 'PRRC_2'].slice(0, count);
  const refusal: SubmitRefusal = { kind: 'comments', why, comments };
  const failed = sent('APPROVE', { stage: 'failed', refusal });
  const { problem } = stepOf(input({ sent: failed }), label);
  // The reader settles any but what they did themselves, or Lo still looks for.
  const settles = !['deleted', 'changed', 'checking'].includes(why);
  expect(problem).toEqual({
    title: 'Couldn’t approve r3',
    reason,
    ...(settles && { missing: comments }),
  });
});

test('what went wrong shows until the next review goes, and the button still submits', () => {
  const failed = (refusal: Sent['refusal']) =>
    stepOf(input({ sent: sent('APPROVE', { stage: 'failed', refusal }) }), label);
  expect(failed({ kind: 'github', message: 'Can not approve your own PR' })).toMatchObject({
    label: 'Comment',
    does: 'submit',
    busy: false,
    problem: {
      title: 'Couldn’t approve r3',
      reason: 'GitHub returned an error.',
      details: 'Can not approve your own PR',
    },
  });
  expect(failed({ kind: 'pendingUnknown' }).problem?.reason).toBe('GitHub didn’t respond.');
  const review = { id: 'PRR_1', commit: R3, comments: 1 };
  expect(failed({ kind: 'pendingUnseen', review, unseen: 1 }).problem?.reason).toBe(
    'Your pending review has 1 comment you haven’t seen.',
  );
  expect(failed({ kind: 'pendingUnread', review }).problem).toEqual({
    title: 'Couldn’t approve r3',
    reason: 'Couldn’t read every comment in your pending review.',
    onGithub: true,
  });
  expect(failed({ kind: 'otherRevision', reviewOn: R2 }).problem?.reason).toBe(
    'Your pending review is on r2.',
  );
  expect(failed({ kind: 'summaryUnseen' }).problem?.reason).toBe(
    'You have a draft summary you haven’t seen.',
  );
  expect(failed({ kind: 'late' }).problem?.reason).toBe('It took too long to send.');
  const unconfirmed = { kind: 'comments', why: 'unconfirmed', comments: ['C_1'] } as const;
  expect(failed({ ...unconfirmed, comments: ['C_1'], deletes: 1 }).problem?.reason).toBe(
    '1 delete isn’t confirmed.',
  );
  // Its answer lost, and found not to have gone.
  expect(failed({ kind: 'unanswered' }).problem?.reason).toBe('GitHub didn’t respond.');
  expect(failed(undefined).problem?.reason).toBe('GitHub didn’t respond.');
  // One sent before Lo started, whose verdict it doesn't know.
  expect(stepOf(input({ state: 'notSubmitted' }), label).problem).toEqual({
    title: 'Couldn’t submit the review',
    reason: 'GitHub didn’t respond.',
  });
  const paused = { kind: 'paused' as const, until: 5_000 };
  expect(
    stepOf(input({ sent: sent('APPROVE', { stage: 'failed', refusal: paused }) }), label, 1_000)
      .problem?.reason,
  ).toBe(`GitHub’s rate limit resets at ${clock(5_000)}.`);
});

test('a lost answer is "not confirmed" at once, looked for with "Checking…", and named by what was sent', () => {
  const lost = sent('APPROVE', { stage: 'lost' });
  const problem = { title: 'Approval not confirmed', reason: 'GitHub didn’t respond.' };
  const check = { label: 'Check again', working: 'Checking…', does: 'check' };
  expect(stepOf(input({ state: 'checking', sent: lost }), label)).toMatchObject({
    ...check,
    busy: true,
    takes: false,
    problem,
  });
  expect(stepOf(input({ state: 'unknown', sent: lost }), label)).toMatchObject({
    ...check,
    busy: false,
    takes: true,
    problem,
  });
  // Asked for, the look keeps what it's about over it, at work until it says.
  expect(stepOf(input({ state: 'unknown', sent: lost, checking: true }), label)).toMatchObject({
    ...check,
    busy: true,
    problem,
  });
  expect(stepOf(input({ state: 'unknown' }), label).problem?.title).toBe('Review not confirmed');
});

test('the header says your review from the press, then as GitHub has it', () => {
  const at = 100_000;
  const read = (yours: ReviewEventRow | null, on = R3, readAt = at) => ({
    yours: yours === null || yours === 'COMMENT' ? null : { event: yours, on },
    readAt,
  });
  const says = (of: Partial<Parameters<typeof standingOf>[0]>) =>
    standingOf(
      { sent: undefined, state: null, on: R3, newer: false, read: undefined, ...of },
      label,
    );
  expect(says({})).toBeUndefined();
  expect(says({ read: read(null) })).toBeUndefined();
  expect(says({ read: read('APPROVE') })).toMatchObject({ text: 'You approved r3', going: false });
  // A verdict on another revision than the one on screen says nothing of this one.
  expect(says({ read: read('APPROVE', R2) })).toBeUndefined();
  expect(says({ sent: sent('REQUEST_CHANGES'), read: read('APPROVE') })).toMatchObject({
    kind: 'yours',
    event: 'REQUEST_CHANGES',
    text: 'You requested changes on r3',
    going: true,
  });
  // One that waits for a comment in it is nobody's yet.
  expect(says({ sent: sent('APPROVE'), state: 'waiting' })).toEqual({
    kind: 'waiting',
    event: 'APPROVE',
    going: true,
    text: 'Checking… then approves r3',
  });
  expect(says({ sent: sent('COMMENT'), state: 'waiting' })?.text).toBe(
    'Checking… then comments on r3',
  );
  expect(says({ sent: sent('REQUEST_CHANGES'), state: 'waiting' })?.text).toBe(
    'Checking… then requests changes on r3',
  );
  // GitHub took it, and the merge status read just before or just after doesn't show it yet.
  const done = sent('APPROVE', { stage: 'done', at });
  expect(says({ sent: done, read: read(null, R3, at + 1_000) })?.text).toBe('You approved r3');
  // Read a while later without it, it was dismissed since.
  expect(says({ sent: done, read: read(null, R3, at + 60_000) })).toBeUndefined();
  expect(says({ sent: sent('APPROVE', { stage: 'failed' }) })).toMatchObject({
    kind: 'failed',
    text: 'Couldn’t approve r3',
  });
  const lost = sent('APPROVE', { stage: 'lost' });
  expect(says({ sent: lost, state: 'checking' })).toMatchObject({
    kind: 'unknown',
    text: 'Approval not confirmed',
    going: true,
  });
  expect(says({ sent: lost, state: 'unknown' })).toMatchObject({ kind: 'unknown', going: false });
  expect(says({ state: 'notSubmitted' })).toMatchObject({
    text: 'Couldn’t submit the review',
    why: 'GitHub didn’t respond',
  });
});

test('a comment leaves your verdict on the revision on screen as the header has it', () => {
  const at = 100_000;
  const says = (read: ReturnType<typeof verdictRead>, change: Partial<Sent> = {}, state = null) => {
    const comment = sent('COMMENT', { stage: 'done', at, ...change });
    return standingOf({ sent: comment, state, on: R3, newer: true, read }, label);
  };
  const going = { stage: 'going', at: undefined } as const;
  const approved = verdictRead(R3, at - 1);
  expect(says(approved)).toMatchObject({ event: 'APPROVE', text: 'You approved r3', going: false });
  // It rings while GitHub takes a while over the comment.
  expect(says(approved, going)).toMatchObject({ text: 'You approved r3', going: true });
  expect(says(verdictRead(R3, at - 1, 'REQUEST_CHANGES'))?.text).toBe(
    'You requested changes on r3',
  );
  // One on an older revision, or that was dismissed, doesn't stand on this one.
  for (const read of [verdictRead(R2, at - 1), verdictRead(null, at - 1)]) {
    expect(says(read)?.text).toBe('You commented on r3');
    expect(says(read, going)).toMatchObject({ text: 'You commented on r3', going: true });
  }
  // Of an older one than the one on screen, it's said as it was.
  expect(says(verdictRead(R2, at - 1), { on: R2 })?.text).toBe('You commented on r2. r3 is new');
  // What went wrong with it is said all the same.
  expect(says(approved, { stage: 'failed', at: undefined })?.text).toBe('Couldn’t comment on r3');
});

/** What the header says of an approval of r3 that didn't go, for `refusal`. */
function failedFor(refusal: SubmitRefusal | undefined) {
  return standingOf(
    {
      sent: sent('APPROVE', { stage: 'failed', refusal }),
      state: null,
      on: R3,
      newer: false,
      read: undefined,
    },
    label,
  );
}

test('the header says why a review didn’t go, once it didn’t', () => {
  expect(failedFor({ kind: 'comments', why: 'deleted', comments: ['PRRC_1'] })).toEqual({
    kind: 'failed',
    event: 'APPROVE',
    going: false,
    text: 'Couldn’t approve r3',
    why: 'You deleted a comment in it',
  });
  expect(failedFor(undefined)?.why).toBe('GitHub didn’t respond');
});

test('under the comments it lists, the dialog says what the review waits for, and what’s left out', () => {
  const none = { unsent: 0, unconfirmed: 0, unsaved: 0, unsure: 0 };
  const lines = (checked: Unsettled[], left: Partial<ReviewNow['left']> = {}) =>
    pendingLines({
      threads: [],
      checked: new Map(checked.map((what, at) => [`C_${at}`, what])),
      left: { ...none, ...left },
    });
  expect(lines([])).toEqual([]);
  expect(lines(['comment'])).toEqual(['1 comment isn’t confirmed yet. The review waits for it.']);
  expect(lines(['delete'])).toEqual(['1 delete isn’t confirmed yet. The review waits for it.']);
  expect(lines(['delete', 'comment'])).toEqual([
    '1 comment and 1 delete aren’t confirmed yet. The review waits for them.',
  ]);
  expect(lines(['edit', 'comment', 'delete', 'comment'])).toEqual([
    '2 comments, 1 edit and 1 delete aren’t confirmed yet. The review waits for them.',
  ]);
  expect(lines([], { unsent: 1, unconfirmed: 2, unsaved: 1, unsure: 2 })).toEqual([
    '1 comment wasn’t sent, so it’s left out.',
    '2 comments aren’t confirmed, so they’re left out.',
    '1 edit wasn’t saved, so the old text goes.',
    '2 edits aren’t confirmed.',
  ]);
});

/** Your verdict as GitHub had it at `readAt`: `event` on revision `on`, or none with no revision. */
function verdictRead(
  on: string | null,
  readAt: number,
  event: 'APPROVE' | 'REQUEST_CHANGES' = 'APPROVE',
) {
  return { yours: on === null ? null : { event, on }, readAt };
}

test('the header goes on saying what you sent of an older revision, and that the one on screen is new', () => {
  const at = 100_000;
  const done = sent('APPROVE', { on: R2, stage: 'done', at });
  const says = (of: Partial<Parameters<typeof standingOf>[0]>) =>
    standingOf({ sent: done, state: null, on: R3, newer: true, read: undefined, ...of }, label);
  expect(says({})).toMatchObject({
    kind: 'yours',
    event: 'APPROVE',
    going: false,
    text: 'You approved r2. r3 is new',
  });
  // An older one on screen isn't new.
  expect(says({ newer: false })?.text).toBe('You approved r2');
  // As GitHub counts it, a while later too.
  expect(says({ read: verdictRead(R2, at + 60_000) })?.text).toBe('You approved r2. r3 is new');
  // Not once GitHub counts it no more, as where a push dismisses an approval.
  expect(says({ read: verdictRead(null, at + 1_000) })?.text).toBe('You approved r2. r3 is new');
  expect(says({ read: verdictRead(null, at + 60_000) })).toBeUndefined();
  // A verdict on the one on screen since says that alone.
  expect(says({ read: verdictRead(R3, at + 1_000, 'REQUEST_CHANGES') })?.text).toBe(
    'You requested changes on r3',
  );
});

test('a revision came after another by the order they were pushed in', () => {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only these are read.
  const view = { revisions: [{ head: R2 }, { head: R3 }] } as unknown as ComparisonView;
  expect(cameAfter(view, R3, R2)).toBe(true);
  expect(cameAfter(view, R2, R3)).toBe(false);
  // A commit that's no revision Lo knows.
  expect(cameAfter(view, R3, '4'.repeat(40))).toBe(false);
  expect(cameAfter(undefined, R3, R2)).toBe(false);
});

test('what didn’t go says nothing more, in the header or the dialog, once GitHub shows it as yours since', () => {
  const shows = (event: 'APPROVE' | 'REQUEST_CHANGES' | null, on = R3) => ({
    yours: event && { event, on },
    readAt: 100_000,
  });
  const failed = sent('APPROVE', { stage: 'failed', had: { event: 'APPROVE', on: R2 } });
  const given = shows('APPROVE');
  const now = stillSaid(failed, 'notSubmitted', given);
  expect(standingOf({ ...now, on: R3, newer: false, read: given }, label)).toMatchObject({
    kind: 'yours',
    text: 'You approved r3',
  });
  expect(stepOf(input(now), label).problem).toBeUndefined();
  for (const each of [undefined, shows(null), shows('APPROVE', R2), shows('REQUEST_CHANGES')]) {
    expect(stillSaid(failed, null, each)).toEqual({ sent: failed, state: null });
  }
  // One GitHub had already, as when another with a summary didn't go, still didn't.
  const twice = { ...failed, had: given.yours };
  expect(stillSaid(twice, null, given)).toEqual({ sent: twice, state: null });
});

/** A comment in a thread, by rozed-bot unless it says. */
function comment(
  body: string,
  state: 'PENDING' | 'SUBMITTED',
  author = 'rozed-bot',
): ThreadRow['comments'][number] {
  return {
    id: `C_${body}`,
    author,
    authorType: 'User',
    body,
    state,
    createdAt: '2026-11-13T10:00:00Z',
    url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r1',
    hidden: null,
    viewerCanUpdate: true,
    viewerCanDelete: true,
    review: null,
  };
}

/** A thread on the old side of `path`, at `line`, or on the file. */
function thread(path: string, line: number | null, comments: ThreadRow['comments']): ThreadRow {
  return {
    id: `T_${path}`,
    path,
    subject: line === null ? 'FILE' : 'LINE',
    side: 'LEFT',
    startSide: null,
    line,
    startLine: null,
    originalLine: line,
    originalStartLine: null,
    outdated: false,
    resolved: false,
    currentOn: null,
    writtenOn: null,
    comments,
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
  };
}

/** What a thread is on: two lines on r2, or the file. */
const on = ({ line }: ThreadRow): LineRef =>
  line === null
    ? { lines: null }
    : { lines: { start: Line.left(line - 2), end: Line.left(line) }, revision: 'r2' };

test('your pending comments are listed with where and their opening, and nobody else’s', () => {
  const threads = [
    thread('src/rate-limit.ts', 30, [
      comment('Why not a retry?', 'SUBMITTED', 'mira-chen'),
      comment('Thanks, linked is fine.', 'PENDING', 'Rozed-Bot'),
    ]),
    thread('config/limits.yaml', null, [
      comment('\n```suggestion\nlimit: 2000\n```\nOr 2,000?', 'PENDING'),
    ]),
  ];
  expect(pendingComments(threads, 'rozed-bot', on)).toMatchObject([
    {
      file: 'rate-limit.ts',
      line: 'line 30, removed · r2',
      reply: true,
      opening: 'Thanks, linked is fine.',
    },
    { file: 'limits.yaml', line: undefined, reply: false, opening: 'limit: 2000' },
  ]);
  expect(pendingComments(threads, 'mira-chen')).toEqual([]);
  expect(pendingComments(threads, undefined)).toEqual([]);
});

test('the result names the verdict and the pull request', () => {
  expect(toastOf('APPROVE', 4821)).toBe('Approved #4821');
  expect(toastOf('COMMENT', 4821)).toBe('Commented on #4821');
  expect(toastOf('REQUEST_CHANGES', 4821)).toBe('Requested changes on #4821');
  expect(toastOf(null, 4821)).toBe('Submitted review of #4821');
});

test('one taken back is named by what it was', () => {
  const all = (['APPROVE', 'COMMENT', 'REQUEST_CHANGES', undefined] as const).map(cancelled);
  const review = 'Cancelled your review';
  expect(all).toEqual(['Cancelled your approval', review, review, review]);
});

test('the banner shows while your pending review is on another revision than the one on screen', () => {
  const pending = { kind: 'pending' as const, id: 'PRR_1', commit: R2, comments: 1 };
  expect(otherRevisionOf(pending, R3, label)).toEqual({
    key: `PRR_1|${R2}|${R3}`,
    title: 'Your pending review is on r2',
    show: R2,
  });
  expect(otherRevisionOf(pending, R2.toUpperCase(), label)).toBeUndefined();
  expect(otherRevisionOf({ kind: 'none' }, R3, label)).toBeUndefined();
  expect(otherRevisionOf({ ...pending, commit: null }, R3, label)).toEqual({
    key: `PRR_1||${R3}`,
    title: 'Your pending review’s revision is no longer on GitHub',
    show: undefined,
  });
});

test('while GitHub asks Lo to hold off, nothing is submitted until the time it gave', () => {
  expect(pausedUntil(2_000, 1_000)).toBe(2_000);
  expect(pausedUntil(2_000, 2_000)).toBeUndefined();
  expect(pausedUntil(null, 1_000)).toBeUndefined();
});

test('the palette says how many comments your pending review holds, if any', () => {
  expect(pendingDetail(pendingOn(R3, 3))).toBe('3 pending');
  expect(pendingDetail(pendingOn(R3, 0))).toBeUndefined();
  expect(pendingDetail({ kind: 'none' })).toBeUndefined();
  expect(pendingDetail(undefined)).toBeUndefined();
});
