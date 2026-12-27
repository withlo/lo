// Submitting your review of a pull request: what the submit dialog shows, which main reads as the
// dialog opens; its summary, kept on this computer as comment boxes' drafts are; and submitting,
// which only the reader does, through the same one-at-a-time writes as comments. When GitHub's
// answer is lost, main reads your reviews to find out whether it was submitted, and looks again when
// the reader asks (`check`), and says how that stands on `submitted`, as it says of every review
// submitted. Nothing is ever sent again until Lo knows it wasn't submitted.

import { z } from 'zod';

import { defineContract, reply } from '../../ipc/contract.ts';
import { login as account } from '../accounts/contract.ts';
import { BODY_LIMIT, type PendingReviewRow } from '../comments/contract.ts';
import { tabId } from '../tab/contract.ts';

/** What submitting a review does, by GraphQL's names: `@lo/review`'s `ReviewEvent`. */
export const reviewEvent = z.enum(['COMMENT', 'APPROVE', 'REQUEST_CHANGES']);
export type ReviewEventRow = z.output<typeof reviewEvent>;

/**
 * Where submitting from a view stands, while it does: `sending`, while it waits its turn or for
 * GitHub's answer; `checking`, once GitHub's answer was lost, until a read of your reviews says
 * whether it was submitted; `notSubmitted`, when it found it wasn't; `unknown`, when it couldn't
 * tell, until a look the reader asks for (`check`) does.
 */
export const submitting = z.enum(['sending', 'checking', 'notSubmitted', 'unknown']);
export type Submitting = z.output<typeof submitting>;

/**
 * How submitting from a view stands, sent each time it changes, with the view's pull request's
 * number, and, once a review is submitted, what it was: its verdict, or `null` for a review found
 * among yours whose verdict Lo can't name.
 */
export const submission = z.strictObject({
  id: tabId,
  /** The pull request's repository, `owner/repo`, which tells it from another with its number. */
  repo: z.string().max(256),
  number: z
    .number()
    .int()
    .positive()
    .max(2 ** 31 - 1),
  state: submitting.nullable(),
  submitted: z.strictObject({ event: reviewEvent.nullable() }).nullable(),
});
export type Submission = z.output<typeof submission>;

/** Why a view acting as nobody can't submit, as the dialog and the header say it. */
export const SIGN_IN = 'Sign in to submit a review';

/** Why a run of a stack's layers can't take a review: each layer takes its own. */
export const IN_A_LAYER = 'Show a single layer to submit a review';

/** A comment of your pending review, as the dialog lists it. */
export interface PendingCommentRow {
  /** Its file's name, as the list shows it. */
  file: string;
  /** Where in the file: `line 41`, `line 30, removed`, or `null` for a comment on the file. */
  line: string | null;
  /** Whether it replies to a thread. */
  reply: boolean;
  /** Its first line of text. */
  opening: string;
}

/**
 * What the submit dialog shows for a view:
 *
 * - who it's from (`login`), and the pull request, by its repository's owner and name and its
 *   number;
 * - `own`: the reader opened it, so GitHub takes comments only;
 * - `on`: the revision on screen, the newer column's head; `head`: GitHub's newest head;
 * - `pending`: your pending review, and `comments`, those of its comments main has read;
 * - `summary`: the summary kept from before, if any, and whether it was kept before Lo started;
 * - `submitting`: how submitting stands; `pausedUntil`: until when GitHub asked Lo to hold off
 *   writing, if it has.
 */
export interface DialogView {
  login: string;
  owner: string;
  repo: string;
  number: number;
  own: boolean;
  on: string;
  head: string;
  pending: PendingReviewRow;
  comments: PendingCommentRow[];
  summary: { text: string; savedAt: number; restored: boolean } | null;
  submitting: Submitting | null;
  pausedUntil: number | null;
}

/**
 * Why a review wasn't submitted:
 *
 * - `otherRevision`: your pending review is on another revision, `reviewOn` (`null` once GitHub no
 *   longer has it), so it can only go as a comment from the one on screen;
 * - `nothingToSubmit`: a comment or a request for changes with no summary and no pending comment;
 * - `pendingUnknown`: Lo couldn't tell whether you have a pending review;
 * - `ownPullRequest`: you opened it, and GitHub takes only comments from its author;
 * - `paused`: GitHub asked Lo to hold off writing until `until`;
 * - `busy`: one is being sent, Lo is checking whether one whose answer was lost was submitted, or
 *   couldn't tell (`unknown`), which only a look that finds it wasn't submitted moves on from;
 * - `signIn`: the view acts as nobody; `run`: it shows a run of a stack's layers;
 * - `github`: anything else GitHub refused, or that went wrong, as GitHub or the error said it,
 *   for Details.
 */
export type SubmitRefusal =
  | { kind: 'otherRevision'; reviewOn: string | null }
  | { kind: 'nothingToSubmit' }
  | { kind: 'pendingUnknown' }
  | { kind: 'ownPullRequest' }
  | { kind: 'paused'; until: number }
  | { kind: 'busy'; why: 'sending' | 'checking' | 'unknown' }
  | { kind: 'signIn' }
  | { kind: 'run' }
  | { kind: 'github'; message: string };

/**
 * Whether main gave `refusal` at once, before it said on `submitted` that the review was on its
 * way: as nothing it can send (`signIn`, `run`), or while one is sent, looked for or can't be told
 * of (`busy`). Main answers any other submit only once it has said there that the review was on
 * its way (`sending`), then how it stands.
 */
export function refusedAtOnce(refusal: SubmitRefusal): boolean {
  switch (refusal.kind) {
    case 'signIn':
    case 'run':
    case 'busy':
      return true;
    case 'otherRevision':
    case 'nothingToSubmit':
    case 'pendingUnknown':
    case 'ownPullRequest':
    case 'paused':
    case 'github':
      return false;
    default:
      refusal satisfies never;
      throw new Error(`A refusal Lo doesn’t know: ${JSON.stringify(refusal)}.`);
  }
}

/**
 * What came of submitting: `submitted`, with its verdict; `refused`, the summary kept; or `lost`,
 * when GitHub's answer was lost, and Lo checks whether it was submitted, as `submitted` says.
 */
export type SubmitOutcome =
  | { kind: 'submitted'; event: ReviewEventRow }
  | { kind: 'refused'; refusal: SubmitRefusal }
  | { kind: 'lost' };

export const contract = defineContract('review', {
  requests: {
    /**
     * What the submit dialog shows for view `id`, read as it opens. Fails as `missing` for no such
     * view, and as `refused`, saying why, for one that acts as nobody, shows a run of a stack's
     * layers, or whose pull request Lo hasn't read yet.
     */
    dialog: { input: z.strictObject({ id: tabId }), reply: reply<DialogView>() },
    /**
     * Keeps `text` as the summary on view `id`'s pull request, for the account that wrote it, `as`,
     * which the view acts as, or did: blank text removes it. A view whose tab has closed keeps it
     * too, unless another view has written it since. Fails as `missing` for no such view, and as
     * `refused` for that, or for one that can't submit.
     */
    draft: {
      input: z.strictObject({ id: tabId, as: account, text: z.string().max(BODY_LIMIT) }),
      reply: reply<void>(),
    },
    /**
     * Whether a summary `as` wrote on view `id`'s pull request is kept, which it isn't in a view
     * that can't submit.
     */
    kept: { input: z.strictObject({ id: tabId, as: account }), reply: reply<boolean>() },
    /**
     * Submits your review of view `id`'s pull request, as its account, `as`: your pending review with
     * `event` and `body` as its summary, or a review with no comments. The summary is kept until
     * GitHub takes it. It goes once the last write to the pull request has its answer, and is never
     * sent again by itself: once GitHub's answer is lost, it's refused until Lo knows it wasn't
     * submitted. Refused as `account`, and nothing is sent, once the view acts as another account.
     */
    submit: {
      input: z.strictObject({
        id: tabId,
        as: account,
        event: reviewEvent,
        body: z.string().max(BODY_LIMIT),
      }),
      reply: reply<SubmitOutcome>(),
    },
    /**
     * Looks again whether the review sent from view `id`'s pull request, whose answer was lost, was
     * submitted, once Lo couldn't tell (`unknown`): submitting is `checking` until a read of your
     * reviews says, on `submitted`. Nothing is sent, and nothing happens while it stands otherwise.
     * Replies whether it looks, which it has said on `submitted` by then, though that can come
     * after the reply.
     */
    check: { input: z.strictObject({ id: tabId }), reply: reply<boolean>() },
  },
  topics: {
    /** How submitting from a view stands, and each review submitted, as it changes. */
    submitted: submission,
  },
});
