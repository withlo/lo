// What the submit dialog, the header, the status bar's item and the banner say, worked out from what
// main sent: the verdicts and their lines, the comments that go with a review, why it can't go
// before it's sent, the dialog's main button and what went wrong, and how your review stands. Pure
// functions, so they're tested without a window.

import { sameLogin } from '@lo/github';
import {
  type LineRef,
  lineRefText,
  REVIEW_EVENTS,
  YourReview,
  type ReviewRefusal,
} from '@lo/review';
import { ago, clock } from '@lo/ui';

import { QUIT, type PendingReviewRow, type ThreadRow } from '../../comments/contract.ts';
import type { RefOf, ReviewNow } from '../../comments/window/shared.ts';
import type { MergesItself, VerdictRead } from '../../merge/window/shared.ts';
import type { ComparisonView } from '../../revisions/contract.ts';
import {
  APPROVED,
  CANCELLED_APPROVAL,
  CANT_READ,
  CATCHES_UP,
  holdsUnseen,
  changesIn,
  howComments,
  IN_A_LAYER,
  LATE,
  SIGN_IN,
  SUMMARY_UNSEEN,
  UPLOADING,
  type ReviewEventRow,
  type SubmitRefusal,
  type Submitting,
} from '../contract.ts';
import { missingIn, type Sent } from './store.ts';

/** Why nothing goes while the pull request hasn't been read. */
export const READING = 'Reading pull request…';

/** What failed, once Lo knows the review didn't go, where it doesn't know which it was. */
const COULDNT = 'Couldn’t submit the review';

/** Why a review isn't confirmed, or didn't go, when GitHub's answer never came. */
export const NO_ANSWER = 'GitHub didn’t respond.';

/** Why a review GitHub refused didn't go: what GitHub said is behind Details. */
export const GITHUB_FAILED = 'GitHub returned an error.';

/** A revision's label, `r3`, or its head cut short for a commit that's no revision Lo knows. */
export function revisionLabel(view: ComparisonView | undefined, head: string): string {
  const number = view?.revisions.find((each) => each.head === head.toLowerCase())?.number;
  return number === undefined || number === null ? head.slice(0, 7) : `r${number}`;
}

/** Whether revision `head` came after revision `than`, as far as Lo knows. */
export function cameAfter(view: ComparisonView | undefined, head: string, than: string): boolean {
  const at = (each: string) =>
    view?.revisions.findIndex((revision) => revision.head === each.toLowerCase()) ?? -1;
  return at(than) !== -1 && at(head) > at(than);
}

/** The head the newer column shows, as main last said: the revision on screen. */
export function headOnScreen(view: ComparisonView | undefined): string | undefined {
  return view?.comparison?.to ?? view?.shown ?? undefined;
}

/** `count` and a noun, made plural past one: "1 pending comment", "3 pending comments". */
export function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** What a review from a view is of, as the window has it now. */
export interface Subject {
  /** The pull request's repository's name. */
  readonly repo: string;
  /** The reader opened it, so GitHub takes comments only. */
  readonly own: boolean;
  /** The revision on screen, the newer column's head. */
  readonly on: string;
  /** Your pending review, which goes with it. */
  readonly pending: PendingReviewRow;
}

/** The dialog's line under its title: the pull request, and the revision it reviews. */
export function subtitleOf(
  subject: Subject,
  number: number,
  label: (head: string) => string,
): string {
  return `${subject.repo} #${number} · ${label(subject.on)}`;
}

/** Whether a pull request by `author` is `login`'s own: not while Lo doesn't know its author. */
export function ownPull(author: string | null | undefined, login: string | undefined): boolean {
  return author != null && login !== undefined && sameLogin(author, login);
}

/** A comment of your pending review, as the dialog lists it. */
export interface PendingComment {
  /** Its node ID. */
  readonly id: string;
  /** Its file's name. */
  readonly file: string;
  /**
   * Where in the file: `line 41`, `line 30, removed`, `line 9 · r1`, or nothing for a comment on the
   * file.
   */
  readonly line: string | undefined;
  /** Whether it replies to a thread. */
  readonly reply: boolean;
  /** Its first line of text. */
  readonly opening: string;
}

/** A comment's first line that has text, as a line of plain words: Markdown's marks left as typed. */
export function openingOf(body: string): string {
  const line = body
    .split(/\r?\n/)
    .map((each) => each.trim())
    .find((each) => each !== '' && !each.startsWith('```'));
  return (line ?? '').slice(0, 200);
}

/** The last line of `ref`, a thread's, as the dialog's list says it after the file's name. */
function lineOf({ lines, revision }: LineRef): string | undefined {
  return lines ? lineRefText({ lines: { end: lines.end }, revision }, true) : undefined;
}

/**
 * The comments of `login`'s pending review among `threads`, in the threads' order, each on the line
 * its thread is on as `on` has it, where that's to be said.
 */
export function pendingComments(
  threads: readonly ThreadRow[],
  login: string | undefined,
  on?: RefOf,
): PendingComment[] {
  if (login === undefined) return [];
  return threads.flatMap((thread) =>
    thread.comments.flatMap((comment, index) =>
      comment.state === 'PENDING' && comment.author !== null && sameLogin(comment.author, login)
        ? [
            {
              id: comment.id,
              file: thread.path.slice(thread.path.lastIndexOf('/') + 1),
              line: on && lineOf(on(thread)),
              reply: index > 0,
              opening: openingOf(comment.body),
            },
          ]
        : [],
    ),
  );
}

/** What the row of a comment the review waits for ends in. */
export const CHECKED = 'Checking…';

/** That `count` comments aren't in the review, for `why`, or nothing where none is. */
function leftOutFor(why: 'unsent' | 'unconfirmed', count: number): readonly string[] {
  if (count === 0) return [];
  return [`${howComments(why, count)}, so ${count === 1 ? 'it’s' : 'they’re'} left out.`];
}

/**
 * What the dialog says under the comments it lists: that a review waits for those `checked`, or their
 * edits, or the deletes of others; what's `left` out of it; and which edits aren't.
 */
export function pendingLines({ checked, left }: ReviewNow): readonly string[] {
  const { unsent, unconfirmed, unsaved, unsure } = left;
  const waits = `The review waits for ${checked.size === 1 ? 'it' : 'them'}.`;
  const looks = howComments('checking', checked.size, changesIn(checked.values()));
  return [
    ...(checked.size === 0 ? [] : [`${looks}. ${waits}`]),
    ...leftOutFor('unsent', unsent),
    ...leftOutFor('unconfirmed', unconfirmed),
    ...(unsaved === 0 ? [] : [`${howComments('unsaved', unsaved)}, so the old text goes.`]),
    ...(unsure === 0 ? [] : [`${howComments('unconfirmed', unsure, { edits: unsure })}.`]),
  ];
}

/** The line over the summary's foot for a summary kept from before: "Draft from 12 min ago". */
export function draftLine(savedAt: number, now: number): string {
  return `Draft from ${ago(savedAt, now)}`;
}

/** The comments your pending review holds, as the dialog counts them. */
export function pendingCount(pending: PendingReviewRow): number {
  return pending.kind === 'pending' ? pending.comments : 0;
}

/** What the palette says after "Submit review…" of your pending review: "3 pending", or nothing. */
export function pendingDetail(pending: PendingReviewRow | undefined): string | undefined {
  const count = pending ? pendingCount(pending) : 0;
  return count > 0 ? `${count} pending` : undefined;
}

/** A verdict's name, as its choice says it. */
export const verdictNames: Readonly<Record<ReviewEventRow, string>> = {
  COMMENT: 'Comment',
  APPROVE: 'Approve',
  REQUEST_CHANGES: 'Request changes',
};

/**
 * Why verdict `event` can't be chosen for `subject`, whatever the summary says: Approve and Request
 * changes on your own pull request, which GitHub takes only comments on from its author, or while
 * your pending review is on another revision than the one on screen.
 */
export function verdictRefusal(
  subject: Subject,
  event: ReviewEventRow,
  label: (head: string) => string,
): string | undefined {
  // Any summary, so a blank one says nothing here: that's the main button's to say.
  const refusal = plannedRefusal(subject, event, 'summary');
  if (refusal?.kind !== 'ownPullRequest' && refusal?.kind !== 'otherRevision') return undefined;
  // Each verdict says what it is its author can't do.
  if (refusal.kind === 'ownPullRequest' && event === 'REQUEST_CHANGES') return OWN_CHANGES;
  return reasonOf(refusal, label);
}

/** Why your own pull request can't be approved. */
export const OWN = 'Authors can’t approve their own pull request';

/** Why Request changes is dimmed on your own pull request. */
const OWN_CHANGES = 'Authors can’t request changes on their own pull request';

/**
 * The verdicts the dialog offers, in `@lo/review`'s order, each dimmed with why where it can't be
 * chosen for `subject`.
 */
export function verdictsOf(
  subject: Subject | undefined,
  label: (head: string) => string,
): { value: ReviewEventRow; label: string; off: string | undefined }[] {
  return REVIEW_EVENTS.map((event) => ({
    value: event,
    label: verdictNames[event],
    off: subject && verdictRefusal(subject, event, label),
  }));
}

/** What the line under the verdicts says, and whether that's a warning. */
interface VerdictLine {
  readonly says: string;
  readonly warns: boolean;
}

/** What requesting changes doesn't stop, by what merges it all the same, and where to stop that. */
const STILL_MERGES: Record<MergesItself, string> = {
  autoMerge: 'Auto-merge is on, so it can still merge. Turn it off in the merge panel.',
  autoMergeKept: 'Auto-merge is on, so it can still merge.',
  queue: 'It’s in the merge queue, so it can still merge. Remove it in the merge panel.',
};

/**
 * The line under the verdicts: what the one chosen, `event`, does, or why it can't be chosen; or, for
 * Request changes, what merges it all the same, `past`, if anything does.
 */
export function verdictLine(
  subject: Subject | undefined,
  event: ReviewEventRow,
  label: (head: string) => string,
  past?: MergesItself,
): VerdictLine {
  const off = subject && verdictRefusal(subject, event, label);
  if (off !== undefined) return { says: `${off}.`, warns: false };
  switch (event) {
    case 'COMMENT':
      return { says: 'Feedback without a verdict.', warns: false };
    case 'APPROVE': {
      const at = subject ? ` at ${label(subject.on)}` : '';
      return { says: `Approves the changes${at}.`, warns: false };
    }
    case 'REQUEST_CHANGES':
      if (past) return { says: STILL_MERGES[past], warns: true };
      return { says: 'Asks for changes before it merges.', warns: false };
    default:
      event satisfies never;
      return { says: '', warns: false };
  }
}

/**
 * The verdict after `event`, or with -1 the one before, among those that can be chosen for
 * `subject`, round and round: `event` itself where there's no other.
 */
export function nextVerdict(
  subject: Subject | undefined,
  event: ReviewEventRow,
  by: 1 | -1,
): ReviewEventRow {
  const count = REVIEW_EVENTS.length;
  for (let step = 1; step < count; step += 1) {
    const at = REVIEW_EVENTS[(REVIEW_EVENTS.indexOf(event) + by * step + count * step) % count];
    if (at && (!subject || verdictRefusal(subject, at, (head) => head) === undefined)) return at;
  }
  return event;
}

/**
 * The revision your pending review is on, when it's one GitHub still has other than the one on
 * screen and showing it is what lets Approve and Request changes go: for "Show r3" under them.
 */
export function showFor(subject: Subject): string | undefined {
  const { own, on, pending } = subject;
  if (own || pending.kind !== 'pending' || pending.commit === null) return undefined;
  return pending.commit.toLowerCase() === on.toLowerCase() ? undefined : pending.commit;
}

/** Your review as the dialog plans it, from your pending review as main last read it. */
function reviewOf(subject: Subject): YourReview {
  const { pending } = subject;
  switch (pending.kind) {
    case 'unknown':
    case 'loading':
      return YourReview.unknown('');
    case 'none':
      return new YourReview('');
    case 'pending':
      return new YourReview('', {
        id: pending.id,
        commit: pending.commit ?? undefined,
        comments: pending.comments,
      });
    default:
      pending satisfies never;
      return YourReview.unknown('');
  }
}

/**
 * Why `event` with the summary `body` can't go, as `@lo/review` plans it, before anything's sent:
 * nothing when it can.
 */
export function plannedRefusal(
  subject: Subject,
  event: ReviewEventRow,
  body: string,
): SubmitRefusal | undefined {
  const { own, on } = subject;
  const planned = reviewOf(subject).submit(event, body, own, on, on);
  if (!('refusal' in planned)) return undefined;
  return refusalFrom(planned);
}

function refusalFrom(refusal: ReviewRefusal): SubmitRefusal {
  switch (refusal.refusal) {
    case 'otherRevision':
      return { kind: 'otherRevision', reviewOn: refusal.reviewOn ?? null };
    case 'nothingToSubmit':
      return { kind: 'nothingToSubmit' };
    case 'pendingUnknown':
      return { kind: 'pendingUnknown' };
    case 'ownPullRequest':
      return { kind: 'ownPullRequest' };
    case 'blank':
      return { kind: 'github', message: 'The review is blank.' };
    case 'notLatest':
      return { kind: 'github', message: 'The revision isn’t the latest.' };
    default:
      refusal satisfies never;
      return { kind: 'github', message: 'The review can’t be planned.' };
  }
}

/**
 * Why `refusal` keeps the review from going, as the dimmed control it's on says it, in a few words:
 * nothing for one that's a failure (`whyOf`) or that how submitting stands says already.
 */
export function reasonOf(
  refusal: SubmitRefusal,
  label: (head: string) => string,
  now = Date.now(),
): string | undefined {
  switch (refusal.kind) {
    case 'otherRevision':
      return refusal.reviewOn === null
        ? 'Its revision is no longer on GitHub'
        : `Your pending review is on ${label(refusal.reviewOn)}`;
    case 'nothingToSubmit':
      return 'Write a summary or a comment first';
    case 'ownPullRequest':
      return OWN;
    case 'approved':
      return APPROVED;
    case 'paused':
      return refusal.until > now ? pausedReason(refusal.until) : undefined;
    case 'signIn':
      return SIGN_IN;
    case 'run':
      return IN_A_LAYER;
    case 'pendingUnseen':
      return holdsUnseen(refusal.unseen);
    case 'pendingUnread':
      return CANT_READ;
    case 'summaryUnseen':
      return SUMMARY_UNSEEN;
    case 'uploading':
      return UPLOADING;
    case 'comments':
      return howComments(refusal.why, refusal.comments.length, refusal);
    case 'quit':
      return QUIT;
    case 'late':
      return LATE;
    case 'unanswered':
    case 'pendingUnknown':
    case 'busy':
    case 'github':
      return undefined;
    default:
      refusal satisfies never;
      return undefined;
  }
}

/** Why nothing goes while GitHub asked Lo to hold off writing, until `until`. */
export function pausedReason(until: number): string {
  return `GitHub’s rate limit resets at ${clock(until)}`;
}

/** Why a review didn't go, or may not have. */
export interface Why {
  readonly reason?: string | undefined;
  /** What GitHub, or the error, said, behind Details. */
  readonly details?: string | undefined;
  /** It can go on github.com, and not from here. */
  readonly onGithub?: true;
  /** The comments it didn't go for ({@link missingIn}), to show the first of. */
  readonly missing?: readonly string[] | undefined;
}

/** Why a review that was sent didn't go, for `refusal`: a sentence. */
export function whyOf(
  refusal: SubmitRefusal,
  label: (head: string) => string,
  now = Date.now(),
): Why {
  if (refusal.kind === 'pendingUnknown' || refusal.kind === 'unanswered') {
    return { reason: NO_ANSWER };
  }
  if (refusal.kind === 'github') return { reason: GITHUB_FAILED, details: refusal.message };
  const reason = reasonOf(refusal, label, now);
  const why = { reason: reason && `${reason}.` };
  if (refusal.kind === 'pendingUnread') return { ...why, onGithub: true };
  const missing = missingIn(refusal);
  return missing ? { ...why, missing } : why;
}

/** What went wrong with the review last sent, as the line in the dialog says it. */
export interface Problem extends Why {
  readonly title: string;
}

/** What a review of `pull` that didn't go is titled away from it: "Couldn’t approve #94". */
export function couldntSubmit(event: ReviewEventRow | undefined, pull: string): string {
  return event === undefined ? `Couldn’t submit the review of ${pull}` : `${DIDNT[event]} ${pull}`;
}

/** What's said of a review the reader took back before it left. */
export function cancelled(event: ReviewEventRow | undefined): string {
  return event === 'APPROVE' ? CANCELLED_APPROVAL : 'Cancelled your review';
}

/** What a review of `pull` that had left by the time it was cancelled is titled. */
export function couldntCancel(event: ReviewEventRow | undefined, pull: string): string {
  return `Couldn’t cancel the ${event === 'APPROVE' ? 'approval' : 'review'} of ${pull}`;
}

/** What a review of `pull` that may be on GitHub is titled away from it. */
export function notConfirmedOn(event: ReviewEventRow | undefined, pull: string): string {
  return `${event === 'APPROVE' ? 'Approval' : 'Review'} of ${pull} not confirmed`;
}

/** What a review that may be on GitHub is titled, by the verdict it was sent with. */
export function notConfirmed(event: ReviewEventRow | undefined): string {
  return event === 'APPROVE' ? 'Approval not confirmed' : 'Review not confirmed';
}

/** What the dialog's main button says of each verdict as it goes. */
const WORKING: Readonly<Record<ReviewEventRow, string>> = {
  COMMENT: 'Commenting…',
  APPROVE: 'Approving…',
  REQUEST_CHANGES: 'Requesting…',
};

/**
 * What the dialog's main button does now, and what went wrong before: it submits the review, named
 * for its verdict, or, for one whose answer was lost, looks again whether it was submitted.
 */
export interface Step {
  readonly label: string;
  /** What it says while it's at work. */
  readonly working: string;
  readonly busy: boolean;
  readonly does: 'submit' | 'check';
  /**
   * Whether a press does something. While Lo reads what goes with a review it does, though the button
   * is at work: the review goes, and main says what stops it. While one is on its way, or looked for,
   * it does nothing.
   */
  readonly takes: boolean;
  /** Why it can't be pressed now, which dims it. */
  readonly off: string | undefined;
  readonly problem: Problem | undefined;
}

/** What the dialog is worked out from: what it holds, and how submitting stands. */
export interface StepInput {
  /** What it reviews, once the pull request is read. */
  readonly subject: Subject | undefined;
  /** The verdict chosen. */
  readonly event: ReviewEventRow;
  readonly text: string;
  /** Whether main has said what summary it keeps, which is in `text` by then. */
  readonly kept: boolean;
  /** The review last sent from here, if any. */
  readonly sent: Sent | undefined;
  /** How submitting stands, as main last said. */
  readonly state: Submitting | null;
  /** The reader asked to look again for the review sent. */
  readonly checking: boolean;
  /** Why nothing can be sent now: offline, signed out, a pause, a file uploading. */
  readonly blocked: string | undefined;
  /** Your verdict, as GitHub has it. */
  readonly read?: VerdictRead | undefined;
}

const CHECK = 'Check again';
const CHECKING = 'Checking…';

/** The dialog's main button while an approve and merge goes: it says what that does, `working`. */
export function shipStep(working: string): Step {
  return {
    label: verdictNames.APPROVE,
    working,
    busy: true,
    does: 'submit',
    takes: false,
    off: undefined,
    problem: undefined,
  };
}

/** What the dialog's main button does, and what went wrong. `label` names a revision by its head. */
export function stepOf(input: StepInput, label: (head: string) => string, now = Date.now()): Step {
  const { subject, event, sent, state } = input;
  const submits: Step = {
    label: verdictNames[event],
    working: CHECKING,
    busy: false,
    does: 'submit',
    takes: true,
    off: undefined,
    problem: undefined,
  };
  // Its answer lost, Lo looks for it, by itself or as the reader asked. Only a read is at work.
  const looking = state === 'checking' || (input.checking && state === 'unknown');
  if (looking || state === 'unknown') {
    const title = notConfirmed(sent?.event);
    return {
      ...submits,
      label: CHECK,
      does: 'check',
      takes: !looking,
      busy: looking,
      problem: { title, reason: NO_ANSWER },
    };
  }
  // Its text is held as it is.
  if (isGoing(sent, state)) {
    const working = state === 'waiting' ? CHECKING : WORKING[sent?.event ?? event];
    return { ...submits, busy: true, takes: false, working };
  }
  const problem = lastProblem(sent, state, label, now);
  if (subject === undefined) return { ...submits, off: READING, problem };
  // What `@lo/review` plans says why before anything's sent. A pending review that isn't read, or
  // couldn't be, holds nothing here: main reads it as it's sent.
  const planned = plannedRefusal(subject, event, input.text) ?? approvedAlready(input, subject);
  // Until Lo knows of a summary it keeps, it can't say what goes, nor, till it has read your pending
  // review, that there's nothing to.
  const bare = event !== 'APPROVE' && input.text.trim() === '';
  const unknown = !input.kept || (bare && subject.pending.kind === 'loading');
  const why = unknown && planned?.kind === 'nothingToSubmit' ? undefined : planned;
  const off = input.blocked ?? (why && reasonOf(why, label, now));
  const busy = off === undefined && unknown;
  return { ...submits, busy, off, problem };
}

/** Why an approval doesn't go again: nothing's new in it, and your last one of `subject` stands. */
function approvedAlready(
  { event, text, kept, sent, read }: StepInput,
  { on, pending }: Subject,
): SubmitRefusal | undefined {
  const bare = kept && text.trim() === '' && pending.kind === 'none';
  if (event !== 'APPROVE' || !bare) return undefined;
  return verdictOn(on, verdictIn(sent), read) === 'APPROVE' ? { kind: 'approved' } : undefined;
}

/** What went wrong with the review last `sent`, if it didn't go: it says so until the next goes. */
function lastProblem(
  sent: Sent | undefined,
  state: Submitting | null,
  label: (head: string) => string,
  now: number,
): Problem | undefined {
  if (sent?.stage !== 'failed') {
    return state === 'notSubmitted' ? { title: COULDNT, reason: NO_ANSWER } : undefined;
  }
  const title = couldntOn(sent, label);
  const { refusal } = sent;
  // GitHub's answer was lost, and Lo found it wasn't submitted.
  if (!refusal) return { title, reason: NO_ANSWER };
  return { title, ...whyOf(refusal, label, now) };
}

/** What a review that didn't go is titled on its pull request: "Couldn’t approve r5". */
function couldntOn({ event, on }: Sent, label: (head: string) => string): string {
  return `${DIDNT[event]} ${label(on)}`;
}

/** How your review stands, as the header says it, in place of what approves. */
export interface Standing {
  /**
   * `yours`: GitHub has it, or, while it's `going`, will as far as Lo knows; `waiting`: it goes once
   * Lo has found a comment in it; `failed`: it didn't go; `unknown`: it may have, and, while it's
   * `going`, Lo looks.
   */
  readonly kind: 'yours' | 'waiting' | 'failed' | 'unknown';
  readonly event: ReviewEventRow | undefined;
  readonly going: boolean;
  readonly text: string;
  /** Why one that `failed` didn't go, with no full stop, where Lo knows. */
  readonly why?: string | undefined;
}

/** What each verdict did, as the header says it: "You approved r5". */
const DID: Readonly<Record<ReviewEventRow, string>> = {
  COMMENT: 'You commented on',
  APPROVE: 'You approved',
  REQUEST_CHANGES: 'You requested changes on',
};

/** What each verdict does once what it waits for is known: "Checking… then approves r5". */
const THEN: Readonly<Record<ReviewEventRow, string>> = {
  COMMENT: 'then comments on',
  APPROVE: 'then approves',
  REQUEST_CHANGES: 'then requests changes on',
};

/** What each verdict didn't do. */
const DIDNT: Readonly<Record<ReviewEventRow, string>> = {
  COMMENT: 'Couldn’t comment on',
  APPROVE: 'Couldn’t approve',
  REQUEST_CHANGES: 'Couldn’t request changes on',
};

/** How long the header says a comment without a verdict went, in milliseconds. */
export const SAYS_COMMENTED = 4_000;

/**
 * The review last `sent`, and how submitting stands, `state`, while they still say something: one
 * that didn't go, as far as Lo knew, says nothing more once GitHub shows its verdict as yours,
 * which it didn't at the press, as when it's given on github.com instead.
 */
export function stillSaid<S extends Submitting | null>(
  sent: Sent | undefined,
  state: S,
  read: VerdictRead | undefined,
): { readonly sent: Sent | undefined; readonly state: S | null } {
  if (sent?.stage !== 'failed') return { sent, state };
  const { event, on, had } = sent;
  const says = (yours: Sent['had']) => yours?.event === event && yours.on === on;
  return says(read?.yours) && !says(had) ? { sent: undefined, state: null } : { sent, state };
}

/** The review last `sent`, where it gives a verdict: a comment since leaves yours as it is. */
export function verdictIn(sent: Sent | undefined): Sent | undefined {
  return sent?.event === 'COMMENT' ? undefined : sent;
}

/**
 * Your verdict on `on`, the revision on screen, where the review last `sent` only commented: the header
 * goes on saying that verdict, as GitHub counts it, `read`, and a toast says the comment.
 */
export function verdictPast(
  on: string | undefined,
  sent: Sent | undefined,
  read: VerdictRead | undefined,
): ReviewEventRow | undefined {
  if (sent?.event !== 'COMMENT' || on === undefined) return undefined;
  return verdictOn(on, undefined, read);
}

/** Whether what GitHub says, `read`, is sure to be from after it took the review last `sent`. */
function isSettled(sent: Sent | undefined, read: VerdictRead | undefined): boolean {
  return read !== undefined && read.readAt > (sent?.at ?? 0) + CATCHES_UP;
}

/**
 * Your verdict on revision `on`, as far as the window knows: that of the review last `sent` from here,
 * once GitHub took it, until what it says, `read`, is sure to be from after it, and then that.
 */
export function verdictOn(
  on: string,
  sent: Sent | undefined,
  read: VerdictRead | undefined,
): ReviewEventRow | undefined {
  if (sent?.stage === 'done' && sent.on === on && !isSettled(sent, read)) return sent.event;
  return read?.yours?.on === on ? read.yours.event : undefined;
}

/**
 * How your review of the revision on screen, `on`, stands: as the review last `sent` from here does,
 * at once, and then as GitHub says in the merge status, `read`; but a comment leaves a verdict of
 * yours on it as it is. Where that review is of another revision, it goes on saying so while GitHub
 * counts it, and, where the one on screen came after it (`newer`), that this one is new. Nothing where
 * you haven't given a verdict on either.
 */
export function standingOf(
  {
    sent,
    state,
    on,
    newer,
    read,
  }: {
    readonly sent: Sent | undefined;
    readonly state: Submitting | null;
    readonly on: string | undefined;
    readonly newer: boolean;
    readonly read: VerdictRead | undefined;
  },
  label: (head: string) => string,
  now = Date.now(),
): Standing | undefined {
  if (state === 'checking' || state === 'unknown') {
    const text = notConfirmed(sent?.event);
    return { kind: 'unknown', event: sent?.event, going: state === 'checking', text };
  }
  const problem = lastProblem(sent, state, label, now);
  if (problem) {
    const event = sent?.stage === 'failed' ? sent.event : undefined;
    const why = problem.reason?.replace(/\.$/u, '');
    return { kind: 'failed', event, going: false, text: problem.title, why };
  }
  const did = (event: ReviewEventRow, head: string, going: boolean): Standing => ({
    kind: 'yours',
    event,
    going,
    text: `${DID[event]} ${label(head)}`,
  });
  if (sent?.stage === 'going' && state === 'waiting') {
    const text = `${CHECKING} ${THEN[sent.event]} ${label(sent.on)}`;
    return { kind: 'waiting', event: sent.event, going: true, text };
  }
  const past = verdictPast(on, sent, read);
  if (on !== undefined && past !== undefined) return did(past, on, sent?.stage === 'going');
  if (sent?.stage === 'going') return did(sent.event, sent.on, true);
  if (on === undefined) return undefined;
  const verdict = verdictOn(on, sent, read);
  if (verdict !== undefined) return did(verdict, on, false);
  if (sent?.stage !== 'done' || sent.on === on) return undefined;
  const yours = read?.yours;
  if (isSettled(sent, read) && (yours?.event !== sent.event || yours.on !== sent.on)) {
    return undefined;
  }
  const said = did(sent.event, sent.on, false);
  return newer ? { ...said, text: `${said.text}. ${label(on)} is new` } : said;
}

/** `until`, when GitHub asked Lo to hold off writing until, if that's still to come. */
export function pausedUntil(until: number | null | undefined, now: number): number | undefined {
  return until != null && until > now ? until : undefined;
}

/** Whether a review can't be sent now, as submitting stands: one goes, or may be on GitHub. */
export function held(state: Submitting | null): boolean {
  return state !== null && state !== 'notSubmitted';
}

/**
 * Whether the review last sent, `sent`, is on its way, or waiting to be, while submitting stands as
 * `state`: the dialog's Cancel takes it back.
 */
export function isGoing(sent: Sent | undefined, state: Submitting | null): boolean {
  if (state === 'checking' || state === 'unknown') return false;
  return sent?.stage === 'going' || state === 'sending' || state === 'waiting';
}

/** What a review submitted did, as its toast says it, where its header isn't on screen: "Approved #4821". */
export function toastOf(event: ReviewEventRow | null, number: number): string {
  switch (event) {
    case 'APPROVE':
      return `Approved #${number}`;
    case 'COMMENT':
      return `Commented on #${number}`;
    case 'REQUEST_CHANGES':
      return `Requested changes on #${number}`;
    case null:
      return `Submitted review of #${number}`;
    default:
      event satisfies never;
      return `Submitted review of #${number}`;
  }
}

/**
 * The banner's words when your pending review sits on another revision than the one on screen,
 * `on`, and the revision "Show r3" shows, when GitHub still has it: none when it doesn't, or when
 * there's no pending review.
 */
export function otherRevisionOf(
  pending: PendingReviewRow | undefined,
  on: string | undefined,
  label: (head: string) => string,
): { key: string; title: string; show: string | undefined } | undefined {
  if (pending?.kind !== 'pending' || on === undefined) return undefined;
  const { commit } = pending;
  if (commit !== null && commit.toLowerCase() === on.toLowerCase()) return undefined;
  const key = `${pending.id}|${commit ?? ''}|${on.toLowerCase()}`;
  if (commit === null) {
    return { key, title: 'Your pending review’s revision is no longer on GitHub', show: undefined };
  }
  return { key, title: `Your pending review is on ${label(commit)}`, show: commit };
}
