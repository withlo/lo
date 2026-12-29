// Submitting your review of a pull request: its summary, kept on this computer as comment boxes'
// drafts are, which the submit dialog takes as it opens; and submitting, which only the reader does,
// through the same one-at-a-time writes as comments. Once it's pressed it goes, even as its tab
// closes. When GitHub's answer is lost, main reads your reviews to find out whether it was
// submitted, and looks again when the reader asks (`check`), and says how that stands on
// `submitted`, as it says of every review submitted. Nothing is ever sent again until Lo knows it
// wasn't submitted. One that didn't go once the window that pressed it had closed, or its page had
// crashed, is kept until a window says it (`unsaid`).

import { z } from 'zod';

import { defineContract, reply } from '../../ipc/contract.ts';
import { login as account } from '../accounts/contract.ts';
import { BODY_LIMIT, type Unsettled } from '../comments/contract.ts';
import { oid, pullOpening, tabId, type PullOpening } from '../tab/contract.ts';

/** What submitting a review does, by GraphQL's names: `@lo/review`'s `ReviewEvent`. */
export const reviewEvent = z.enum(['COMMENT', 'APPROVE', 'REQUEST_CHANGES']);
export type ReviewEventRow = z.output<typeof reviewEvent>;

/**
 * Where submitting from a view stands, while it does: `waiting`, while Lo looks for a comment that
 * goes with it whose answer was lost, or an edit or a delete, before which nothing goes; `sending`,
 * while it waits its turn, until which it can be taken back (`takeBack`), or for GitHub's answer;
 * `checking`, once GitHub's answer was lost, until a read of your reviews says whether it was
 * submitted; `notSubmitted`, when it found it wasn't; `unknown`, when it couldn't tell, until a look
 * the reader asks for (`check`) does.
 */
export const submitting = z.enum(['waiting', 'sending', 'checking', 'notSubmitted', 'unknown']);
export type Submitting = z.output<typeof submitting>;

/** Your pending review as GitHub has it now, for the dialog that comes back to show. */
const heldReview = z.strictObject({
  id: z.string().min(1).max(256),
  commit: oid.nullable(),
  comments: z.number().int().nonnegative(),
});

/**
 * Why a review wasn't submitted:
 *
 * - `otherRevision`: your pending review is on another revision, `reviewOn` (`null` once GitHub no
 *   longer has it), so it can only go as a comment from the one on screen;
 * - `nothingToSubmit`: a comment or a request for changes with no summary and no pending comment;
 * - `pendingUnknown`: Lo couldn't tell whether you have a pending review, or what it holds;
 * - `pendingUnseen`: your pending review, as GitHub has it, `review`, holds `unseen` comments the
 *   dialog hadn't listed, as ones written on github.com;
 * - `pendingUnread`: `review` holds a comment GitHub leaves out of what it gives Lo, so Lo can't
 *   list all that would go: until it gives them all, only github.com can submit it;
 * - `summaryUnseen`: Lo keeps a summary the dialog hadn't got yet as it was pressed;
 * - `uploading`: a comment you pressed to go in it waits for a file in it to upload;
 * - `comments`: `comments` keep it from going as it was pressed, for `why` ({@link howComments}), by
 *   the IDs the dialog listed them by, `edits` of them for an edit, and `deletes` for their delete;
 * - `ownPullRequest`: you opened it, and GitHub takes only comments from its author;
 * - `approved`: it would approve again, saying nothing more, what GitHub just took your approval of;
 * - `paused`: GitHub asked Lo to hold off writing until `until`;
 * - `busy`: one is being sent, Lo is checking whether one whose answer was lost was submitted, or
 *   couldn't tell (`unknown`), which only a look that finds it wasn't submitted moves on from;
 * - `signIn`: the view acts as nobody; `run`: it shows a run of a stack's layers;
 * - `quit`: Lo quit before it could be sent, as one started again says;
 * - `late`: it hadn't left within 30 seconds of its press, so it never went;
 * - `unanswered`: GitHub's answer was lost, and a look for it since, once the window that pressed it
 *   had closed, didn't find it;
 * - `github`: anything else GitHub refused, or that went wrong, as GitHub or the error said it,
 *   for Details.
 */
export const submitRefusal = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('otherRevision'), reviewOn: z.string().nullable() }),
  z.strictObject({ kind: z.literal('nothingToSubmit') }),
  z.strictObject({ kind: z.literal('pendingUnknown') }),
  z.strictObject({
    kind: z.literal('pendingUnseen'),
    review: heldReview,
    unseen: z.number().int().positive(),
  }),
  z.strictObject({ kind: z.literal('pendingUnread'), review: heldReview }),
  z.strictObject({ kind: z.literal('summaryUnseen') }),
  z.strictObject({ kind: z.literal('uploading') }),
  z.strictObject({
    kind: z.literal('comments'),
    why: z.enum([
      'checking',
      'unsent',
      'unsaved',
      'undeleted',
      'unconfirmed',
      'deleted',
      'changed',
    ]),
    comments: z.array(z.string()).nonempty(),
    edits: z.number().int().positive().optional(),
    deletes: z.number().int().positive().optional(),
  }),
  z.strictObject({ kind: z.literal('ownPullRequest') }),
  z.strictObject({ kind: z.literal('approved') }),
  z.strictObject({ kind: z.literal('paused'), until: z.number() }),
  z.strictObject({
    kind: z.literal('busy'),
    why: z.enum(['sending', 'checking', 'unknown']),
  }),
  z.strictObject({ kind: z.literal('signIn') }),
  z.strictObject({ kind: z.literal('run') }),
  z.strictObject({ kind: z.literal('quit') }),
  z.strictObject({ kind: z.literal('late') }),
  z.strictObject({ kind: z.literal('unanswered') }),
  z.strictObject({ kind: z.literal('github'), message: z.string() }),
]);
export type SubmitRefusal = z.output<typeof submitRefusal>;

/** A review as it was pressed: its verdict, and the revision it's `on`. */
export const pressedReview = z.strictObject({ event: reviewEvent, on: oid });
export type PressedReviewRow = z.output<typeof pressedReview>;

/**
 * How submitting from a view stands, sent each time it changes, with the view's pull request's
 * number: while it does, the `review` that's of, if Lo knows, and for one that wasn't submitted,
 * why, where that wasn't its lost answer; whether it's `untold`, the page that pressed it gone, so a
 * window is asked to say it if it doesn't go or Lo can't tell (`unsaid`), and who hears it here
 * doesn't; and, once a review is submitted, what it was: its verdict, or `null` for a review found
 * among yours whose verdict Lo can't name, the revision it's `on`, and its node ID, if Lo knows.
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
  review: pressedReview.nullable(),
  refusal: submitRefusal.nullable(),
  untold: z.boolean(),
  submitted: z
    .strictObject({
      event: reviewEvent.nullable(),
      on: oid.nullable(),
      id: z.string().min(1).max(256).nullable(),
    })
    .nullable(),
});
export type Submission = z.output<typeof submission>;

/**
 * The comments of your pending review the reader was shown as going with a review: how many, and the
 * node IDs of those listed, fewer than were counted while the threads aren't all read. One counted
 * and not listed isn't seen.
 */
export const shownComments = z.strictObject({
  count: z.number().int().nonnegative(),
  ids: z.array(z.string().min(1).max(256)).max(10_000),
});
export type ShownComments = z.output<typeof shownComments>;

/** Why a view acting as nobody can't submit, as the dialog and the header say it. */
export const SIGN_IN = 'Sign in to submit a review';

/** Why a run of a stack's layers can't take a review: each layer takes its own. */
export const IN_A_LAYER = 'Show a single layer to submit a review';

/** Why your review can't go yet: a file in what goes with it is on its way in. */
export const UPLOADING = 'A file is still uploading';

/** How many of the comments GitHub hasn't answered for that's so of for an edit, or for their delete. */
interface Changes {
  readonly edits?: number | undefined;
  readonly deletes?: number | undefined;
}

/** How many of `unsettled`, what of each comment GitHub hasn't answered for, are of which change. */
export function changesIn(unsettled: Iterable<Unsettled | undefined>): Changes {
  const all = [...unsettled];
  const of = (what: Unsettled) => all.filter((each) => each === what).length || undefined;
  return { edits: of('edit'), deletes: of('delete') };
}

/** `count` comments, of which `edits` and `deletes` are said as those: "1 comment and 1 delete". */
function named(count: number, { edits = 0, deletes = 0 }: Changes): string {
  const each = [
    [count - edits - deletes, 'comment'],
    [edits, 'edit'],
    [deletes, 'delete'],
  ] as const;
  const all = each.flatMap(([some, noun]) =>
    some > 0 ? [`${some} ${noun}${some > 1 ? 's' : ''}`] : [],
  );
  return all.length > 2 ? `${all[0]}, ${all[1]} and ${all[2]}` : all.join(' and ');
}

/**
 * What keeps a review from going, of `count` comments: they weren't sent; edits of them weren't saved;
 * they're still there, though the reader deleted them (`undeleted`); whether they, or their `changes`,
 * went isn't known (`unconfirmed`), or isn't yet, while Lo looks (`checking`); or the reader `deleted`
 * or `changed` them as the review waited.
 */
export function howComments(
  why: Extract<SubmitRefusal, { kind: 'comments' }>['why'],
  count: number,
  changes: Changes = {},
): string {
  const one = count === 1;
  const comments = one ? '1 comment' : `${count} comments`;
  switch (why) {
    case 'unsent':
      return `${comments} ${one ? 'wasn’t' : 'weren’t'} sent`;
    case 'unsaved':
      return one ? '1 edit wasn’t saved' : `${count} edits weren’t saved`;
    case 'undeleted':
      return `${comments} you deleted ${one ? 'is' : 'are'} still in your pending review`;
    case 'unconfirmed':
      return `${named(count, changes)} ${one ? 'isn’t' : 'aren’t'} confirmed`;
    case 'checking':
      return `${named(count, changes)} ${one ? 'isn’t' : 'aren’t'} confirmed yet`;
    case 'deleted':
    case 'changed':
      return `You ${why} a comment in it`;
    default:
      why satisfies never;
      return '';
  }
}

/** Why another approval doesn't go, right after one of the same revision. */
export const APPROVED = 'You already approved this revision';

/** Why a review pressed too long ago didn't go. */
export const LATE = 'It took too long to send';

/**
 * How long after GitHub took a review what it says may still be from before it, in milliseconds: a read
 * sent sooner that doesn't show the review, or what it changed, says nothing of whether GitHub has it.
 */
export const CATCHES_UP = 30_000;

/**
 * How many times Lo looks for what was sent and never answered for, where it can't tell, before it says
 * so, and "Check again" looks once more.
 */
export const LOOKS = 3;

/** Why a review waits for another press: Lo keeps a summary the dialog hadn't got yet. */
export const SUMMARY_UNSEEN = 'You have a draft summary you haven’t seen';

/** Why a review waits for another press: your pending review holds `unseen` that weren't listed. */
export function holdsUnseen(unseen: number): string {
  const comments = unseen === 1 ? 'comment' : 'comments';
  return `Your pending review has ${unseen} ${comments} you haven’t seen`;
}

/** Why a review can't go from here: GitHub leaves out a comment that would go with it. */
export const CANT_READ = 'Couldn’t read every comment in your pending review';

/** What's said of an approval the reader took back before it left. */
export const CANCELLED_APPROVAL = 'Cancelled your approval';

/** What's said of what the reader cancelled once it had left. */
export const HAD_GONE = 'It had already gone.';

/** What's said of what the reader cancelled where Lo couldn't tell whether that was in time. */
export const MAY_GO = 'It may still go.';

/** What the button says that opens the pull request on github.com, where that review can go. */
export const SUBMIT_THERE = 'Submit it on GitHub';

/**
 * What main keeps for the submit dialog on a view: the account it's from (`login`); the `summary`
 * kept from before, if any, and whether it was kept before Lo started; how `submitting` stands, of
 * which `review`, its `refusal`, and whether it's `untold`, as {@link submission} says them; and until
 * when GitHub asked Lo to hold off writing, if it has. The rest, the window has already.
 */
export interface KeptReview {
  login: string;
  summary: { text: string; savedAt: number; restored: boolean } | null;
  submitting: Submitting | null;
  review: PressedReviewRow | null;
  refusal: SubmitRefusal | null;
  untold: boolean;
  pausedUntil: number | null;
}

/**
 * Whether main gave `refusal` at once, before it said on `submitted` that the review was on its
 * way: as nothing it can send (`signIn`, `run`, `summaryUnseen`, `uploading`), or while one is
 * sent, looked for or can't be told of (`busy`). Main answers any other submit only once it has said
 * there that the review was on its way (`sending`), then how it stands.
 */
export function refusedAtOnce(refusal: SubmitRefusal): boolean {
  switch (refusal.kind) {
    case 'signIn':
    case 'run':
    case 'busy':
    case 'summaryUnseen':
    case 'uploading':
      return true;
    case 'otherRevision':
    case 'nothingToSubmit':
    case 'pendingUnknown':
    case 'pendingUnseen':
    case 'pendingUnread':
    case 'ownPullRequest':
    case 'approved':
    case 'paused':
    case 'comments':
    case 'quit':
    case 'late':
    case 'unanswered':
    case 'github':
      return false;
    default:
      refusal satisfies never;
      throw new Error(`A refusal Lo doesn’t know: ${JSON.stringify(refusal)}.`);
  }
}

/**
 * A review that didn't go, as `refusal` says, or, with none, that Lo can't tell of, once the page that
 * pressed it had gone, or Lo had quit: whose it was (`as`), of which pull request, and what it was.
 */
export interface UnsaidReview {
  pull: PullOpening;
  as: string;
  review: PressedReviewRow;
  refusal: SubmitRefusal | null;
}

/**
 * What came of submitting: `submitted`, with its verdict, and its node ID, if GitHub said;
 * `refused`, the summary kept; `takenBack`, as the reader asked (`takeBack`); or `lost`, when GitHub's
 * answer was lost, and Lo checks whether it was submitted, as `submitted` says.
 */
export type SubmitOutcome =
  | { kind: 'submitted'; event: ReviewEventRow; id: string | null }
  | { kind: 'refused'; refusal: SubmitRefusal }
  | { kind: 'takenBack' }
  | { kind: 'lost' };

export const contract = defineContract('review', {
  requests: {
    /**
     * What main keeps for the submit dialog on view `id`: at once, from nothing on GitHub. As it
     * `opens`, your pending review is read ahead of the tab's other reads, if it hasn't been, and
     * the comments feature says it. Fails as `missing` for no such view, and as `refused`, saying
     * why, for one that acts as nobody or shows a run of a stack's layers.
     */
    dialog: {
      input: z.strictObject({ id: tabId, opens: z.boolean() }),
      reply: reply<KeptReview>(),
    },
    /**
     * The dialog on view `id` names `on`, the revision on screen: it stays on screen, though Lo had
     * it only from before and GitHub answers with a newer one, which is offered as any push is. So
     * what the reader is about to review never changes under them.
     */
    names: { input: z.strictObject({ id: tabId, on: oid }), reply: reply<void>() },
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
     * Submits your review of view `id`'s pull request at `on`, the revision on screen as it was
     * pressed, as its account, `as`: your pending review with `event` and `body` as its summary, or
     * a review with no comments. It goes though the view's tab closes before its turn comes. The
     * summary is kept until GitHub takes it. `shown` is what the dialog showed of your pending
     * review as it was pressed, which submitting publishes whole: with a comment in it that wasn't
     * shown, it's refused. So it is where one that was shown wasn't sent (`comments`), and it waits
     * while Lo looks for one; one deleted elsewhere since isn't missed. It's refused too where the
     * dialog hadn't got the summary main keeps (`known`), and there's one this view didn't write:
     * that one is never replaced unseen, and `body` is kept after it. It goes once the last write to
     * the pull request has its answer, unless that's 30 seconds or more after `at`, when it was
     * pressed, or after what it waited for, by this computer's clock: it's refused then (`late`).
     * It's never sent again by itself: once GitHub's answer is lost, it's refused until Lo knows it
     * wasn't submitted. Refused as `account`, and nothing is sent, once the view acts as another
     * account.
     */
    submit: {
      input: z.strictObject({
        id: tabId,
        as: account,
        on: oid,
        event: reviewEvent,
        body: z.string().max(BODY_LIMIT),
        shown: shownComments,
        known: z.boolean(),
        at: z.number(),
      }),
      reply: reply<SubmitOutcome>(),
    },
    /**
     * Takes back the review pressed on view `id`'s pull request, up to the moment it leaves: it never
     * goes, and its summary stays. Replies whether it was in time: where it wasn't, it has left, or is
     * over.
     */
    takeBack: { input: z.strictObject({ id: tabId }), reply: reply<boolean>() },
    /**
     * Looks again whether the review sent from view `id`'s pull request, whose answer was lost, was
     * submitted, once Lo couldn't tell (`unknown`): submitting is `checking` until a read of your
     * reviews says, on `submitted`. Nothing is sent, and nothing happens while it stands otherwise.
     * Replies whether it looks, which it has said on `submitted` by then, though that can come
     * after the reply.
     */
    check: { input: z.strictObject({ id: tabId }), reply: reply<boolean>() },
    /**
     * The next review that didn't go, or that Lo can't tell of, that no window has said yet, or `null`
     * with none left: a window asks as it opens, and as it hears of one (`refused`). It says each in a
     * toast, once, and asks for the next only when there's room for it. None is of the pull request on
     * screen, where the header says it.
     */
    unsaid: { input: z.undefined(), reply: reply<UnsaidReview | null>() },
    /**
     * Opens `pull` in a tab, or shows the tab it's in, as `as`, who reviewed it, as one of `unsaid`
     * names them, unless the repository's other tabs act as another account by now. Replies with
     * the view that shows it.
     */
    openAgain: {
      input: z.strictObject({ pull: pullOpening, as: account }),
      reply: reply<string>(),
    },
  },
  topics: {
    /** How submitting from a view stands, and each review submitted, as it changes. */
    submitted: submission,
    /** A review didn't go, or Lo can't tell, and the page that pressed it has gone: see `unsaid`. */
    refused: z.strictObject({}),
  },
});
