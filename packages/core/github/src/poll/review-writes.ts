/**
 * The writes that comment and review, run in an account's queue like any of the poller's writes.
 * GitHub's answer to one says what it left ({@link Now}), which goes into the reads the poller keeps
 * with the answer ({@link tookOf}), so nothing on screen waits for a read; each is read back all the
 * same, for what the answer doesn't say.
 *
 * None is ever sent again by Lo itself. A write that failed may still have been done, when its
 * answer was lost or GitHub's server failed ({@link GithubError.mayHavePosted}); the read-back below
 * still runs, so the UI can check what's there before it offers to send again.
 *
 * The open pull request's check (`PullRequestCheck`) sees most of what they change, so the reads
 * that watch it read again on their own: a new thread or comment moves the count of threads, a reply
 * or a deleted comment its thread's count of comments, resolving a thread its state, a change to
 * your pending review its count of comments, a comment on the pull request itself, or deleting one,
 * the timeline's count, and an edit the pull request's own time, which the timeline watches for its
 * newest page. The check doesn't see:
 *
 * - an edit of a comment in a review thread, which the threads don't watch the pull request's time
 *   for: every comment on the pull request would read them all again;
 * - an edit of an item past the timeline's newest page, which a read of the newest page misses;
 * - anything on a thread past the first {@link CHECKED_THREADS}, whose state and comments it doesn't
 *   read;
 * - a deleted comment's review, in the timeline, whose count of comments it shows;
 * - your pending review, when a reply sent to be posted at once joined it, when GitHub's refusal
 *   says it changed elsewhere (a second one refused, something it names gone, or a thread refused
 *   that may have started one), or when a thread landed on another head than the one planned;
 * - a comment whose answer was lost, which may be in the threads and your pending review, or in
 *   neither.
 *
 * For those the write reads the threads, your pending review or the timeline again itself, the
 * timeline in full.
 *
 * While GitHub has asked Lo to hold off writing (the poller's `writesHeldUntil`), none is sent: each
 * is refused (`paused`), as GitHub's own refusal of content sent too fast is, and its draft stays
 * until the person sends it again. Lo doesn't post by itself minutes after they asked.
 */

import type { GithubClient } from '../client.ts';
import { GithubError } from '../errors.ts';
import { CHECKED_THREADS } from '../queries.ts';
import type { PullRef } from '../refs.ts';
import {
  addConversationComment,
  deleteComment,
  editComment,
  offHead,
  resolveThread,
  reviewComment,
  sendReviewWrite,
  type CommentId,
  type Done,
  type Now,
  type ReviewWrite,
  type ReviewWriteRefusal,
  type Sent,
} from '../review-writes.ts';
import type { ReviewThreadList } from '../threads.ts';
import type { Changes, Reread, WriteOptions } from './poller.ts';
import { MERGE_FACTS, PENDING_REVIEW, REVIEW_THREADS, TIMELINE, type ReadKind } from './reads.ts';
import { tookOf, type Took } from './took.ts';

/** What these writes need of the poller. */
export interface ReviewWriter {
  writeChanging<T>(
    targets: readonly PullRef[],
    request: (client: GithubClient) => Promise<T>,
    options: WriteOptions<T>,
  ): Promise<T>;
  readOnce<T>(request: (client: GithubClient) => Promise<T>, signal?: AbortSignal): Promise<T>;
  cachedRead<T>(pull: PullRef, kind: ReadKind<T>): { value: T } | undefined;
}

/** Lo's refusal of a write while GitHub has asked it to hold off, until `until`. */
function paused(until: number): ReviewWriteRefusal {
  return { refusal: 'paused', until };
}

const THREADS: Reread = { name: REVIEW_THREADS.name, afresh: false };
const PENDING: Reread = { name: PENDING_REVIEW.name, afresh: false };
const TIMELINE_IN_FULL: Reread = { name: TIMELINE.name, afresh: true };

/**
 * What sending a comment in a review thread, or editing or deleting `comment`, changes: its thread,
 * your pending review, and the reviews and comments the timeline lists. A new one adds to them.
 */
function commentChanges(...comment: string[]): Changes {
  return [{ of: REVIEW_THREADS, items: comment }, { of: TIMELINE, items: comment }, PENDING_REVIEW];
}

type Result<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** What `answer` left, for the reads: nothing for a refusal. */
function left(answer: { readonly now?: Now | undefined } | ReviewWriteRefusal): Took[] {
  return 'refusal' in answer ? [] : tookOf(answer.now);
}

/** `answer` without what it left: nothing, or the refusal. */
function settled(answer: Done): undefined | ReviewWriteRefusal {
  return 'refusal' in answer ? answer : undefined;
}

/** What's told of a review write by {@link sendReview}, by name, since either would pass for the other. */
export interface SendHooks {
  /**
   * Called right before the write goes, in its turn in the account's queue: nothing's sent where
   * that throws.
   */
  readonly going?: (() => void) | undefined;
  /**
   * Hears what GitHub made, unless it's to be taken back, just before the reads hold it: so whoever
   * draws them can tell which of them this write made.
   */
  readonly made?: ((sent: Sent) => void) | undefined;
}

/** Whether GitHub said what the write named is gone. */
function gone(result: Result<unknown>): boolean {
  return (
    result.ok &&
    typeof result.value === 'object' &&
    result.value !== null &&
    'refusal' in result.value &&
    result.value.refusal === 'gone'
  );
}

/**
 * Whether the check reads `thread`'s state and count of comments: whether it's among the first
 * {@link CHECKED_THREADS} of `pull`'s threads, as last read. One Lo hasn't read isn't.
 */
function checksThread(writer: ReviewWriter, pull: PullRef, thread: string): boolean {
  const threads = writer.cachedRead(pull, REVIEW_THREADS)?.value;
  return threads?.nodes.slice(0, CHECKED_THREADS).some((node) => node.id === thread) ?? false;
}

/**
 * What Lo last read of `comment`, in a review thread of `pull`: whether the check counts its
 * thread's comments, and whether it's pending. Nothing when Lo hasn't read it.
 */
function heldComment(
  writer: ReviewWriter,
  pull: PullRef,
  comment: string,
): { checked: boolean; pending: boolean } | undefined {
  const threads: ReviewThreadList | undefined = writer.cachedRead(pull, REVIEW_THREADS)?.value;
  for (const [index, node] of (threads?.nodes ?? []).entries()) {
    const held = (node.comments.nodes ?? []).find((known) => known?.id === comment);
    if (held) return { checked: index < CHECKED_THREADS, pending: held.state === 'PENDING' };
  }
  return undefined;
}

/**
 * Sends `write`, which `@lo/review`'s pending review planned for `pull`. {@link Sent} names what
 * GitHub made, including a reply that joined a pending review instead of posting; a refusal,
 * including a thread GitHub answered with `null`, comes back as a value.
 *
 * GitHub puts a line thread added to your pending review on the pull request's head when it gets
 * it. When that isn't the head the comment was planned on, or GitHub doesn't say which it is
 * ({@link offHead}), Lo takes the thread back ({@link takeBack}) and refuses the write as
 * `headMoved`, so the draft stays for the head it was written on. One it can't take back comes
 * back flagged with where it landed ({@link Sent.landedOn}). The delete goes in the add's own turn
 * in the account's queue, so no write waiting there, such as your review's submit, can go before
 * it and publish the thread where it landed.
 *
 * It's never sent again by itself. When it fails in a way that may have posted it anyway
 * ({@link GithubError.mayHavePosted}), the UI compares the draft with your newest comments, as the
 * read-back brings them, before offering to send it again.
 *
 * `hooks` are told as it goes, and as GitHub has made it.
 */
export async function sendReview(
  writer: ReviewWriter,
  pull: PullRef,
  write: ReviewWrite,
  { going, made }: SendHooks = {},
): Promise<Sent | ReviewWriteRefusal> {
  // A reply posted at once moves only its thread's count of comments.
  const unchecked =
    write.kind === 'postReply' &&
    !checksThread(writer, pull, write.variables.pullRequestReviewThreadId);
  // A comment whose answer was lost may be there, in your pending review or not.
  const sendsComment = write.kind !== 'submitReview' && write.kind !== 'review';
  // A thread refused may have started a review, or been refused because the review is gone.
  const threads = write.kind === 'startReview' ? write.variables.threads : undefined;
  const namedReview =
    write.kind === 'addThread' || (Array.isArray(threads) ? threads.length > 0 : threads != null);
  // The delete that takes back a thread GitHub put on another head, once it's sent.
  let deleting: Promise<Done> | undefined;
  const sent = await writer.writeChanging(
    [pull],
    async (client) => {
      going?.();
      return sendReviewWrite(client, pull, write);
    },
    {
      // A review submitted also moves what the pull request needs to merge, and who has reviewed it.
      changes: sendsComment ? commentChanges() : 'all',
      whilePaused: paused,
      content: true,
      // One GitHub put on another head is about to be taken back.
      took(answer) {
        if ('refusal' in answer || offHead(write, answer)) return [];
        made?.(answer);
        return left(answer);
      },
      again: (result) => {
        const again = unchecked ? [THREADS] : [];
        let changedElsewhere: boolean;
        if (result.ok) {
          const answer = result.value;
          if ('refusal' in answer) {
            changedElsewhere =
              answer.refusal === 'pendingReviewExists' ||
              answer.refusal === 'gone' ||
              (answer.refusal === 'notInDiff' && namedReview);
          } else {
            changedElsewhere = answer.joinedPending !== undefined || offHead(write, answer);
          }
        } else {
          changedElsewhere =
            sendsComment && result.error instanceof GithubError && result.error.mayHavePosted();
        }
        return changedElsewhere ? [...again, PENDING, THREADS] : again;
      },
      followUp: (answer) => {
        const comment = 'refusal' in answer || !offHead(write, answer) ? undefined : answer.comment;
        if (comment === undefined) return undefined;
        return (client) => (deleting = deleteComment(client, { kind: 'thread', id: comment }));
      },
    },
  );
  if ('refusal' in sent || !offHead(write, sent)) return sent;
  return takeBack(writer, sent, deleting);
}

/**
 * Settles the taking back of the line thread `sent`, which GitHub put on another head than the one
 * planned, or on one it didn't name. `deleting` is the delete of its comment, which takes the
 * thread with it, sent the spacing after the add in the add's own turn, or nothing when it wasn't
 * sent: GitHub asked Lo to hold off by then, or there's no comment to delete. Once it's gone
 * ({@link wentWith}), the write is refused as `headMoved`; otherwise the thread comes back flagged
 * with the head it landed on.
 */
async function takeBack(
  writer: ReviewWriter,
  sent: Sent,
  deleting: Promise<Done> | undefined,
): Promise<Sent | ReviewWriteRefusal> {
  if (deleting && (await wentWith(writer, sent, deleting.then(settled)))) {
    return { refusal: 'headMoved', head: sent.commit };
  }
  // The reads don't hold what it left, as it was to be taken back: they're made again.
  return { ...sent, landedOn: { head: sent.commit }, now: undefined };
}

/**
 * Takes back the comment `sent` started a thread with on `pull`, and the thread with it, and says
 * whether it's gone ({@link wentWith}). Never sent again by itself.
 */
export async function takeBackOn(
  writer: ReviewWriter,
  pull: PullRef,
  sent: Sent,
): Promise<boolean> {
  const { comment } = sent;
  if (comment === undefined) return false;
  return wentWith(writer, sent, deleteCommentOn(writer, pull, { kind: 'thread', id: comment }));
}

/**
 * Whether the comment of `sent`'s thread is gone with `deleting`, its delete: GitHub says it deleted
 * it, or that it's gone. When its answer doesn't say so, or is lost, Lo reads whether the comment is
 * still there. It isn't gone when it is, when that can't be read, or when the delete wasn't sent or
 * was refused.
 */
async function wentWith(
  writer: ReviewWriter,
  { comment, thread, now }: Sent,
  deleting: Promise<undefined | ReviewWriteRefusal>,
): Promise<boolean> {
  try {
    const refused = await deleting;
    if (refused === undefined || refused.refusal === 'gone') return true;
    // Answered with nothing that says it was deleted: it may have been.
    if (refused.refusal !== 'unexplained') return false;
  } catch (error) {
    // Not done: never sent, or refused, as for the rate limit.
    if (!(error instanceof GithubError) || !error.mayHavePosted()) return false;
  }
  return confirmedGone(writer, comment, thread ?? now?.thread?.id);
}

/**
 * Whether the comment `comment`, in the thread `thread`, is gone, by a read: true only when GitHub
 * says it is. A comment that's gone answers "not found".
 */
async function confirmedGone(
  writer: ReviewWriter,
  comment: string | undefined,
  thread: string | undefined,
): Promise<boolean> {
  if (comment === undefined || thread === undefined) return false;
  try {
    const read = await writer.readOnce((client) => reviewComment(client, comment, thread));
    if (!read.comment) return true;
    const { __typename: typename } = read.comment;
    return typename !== 'PullRequestReviewComment';
  } catch (error) {
    return error instanceof GithubError && error.detail.kind === 'notFound';
  }
}

/** Resolves the review thread `thread` on `pull`, or with `resolved: false` unresolves it. Never sent again by itself. */
export async function resolveThreadOn(
  writer: ReviewWriter,
  pull: PullRef,
  thread: string,
  resolved: boolean,
): Promise<undefined | ReviewWriteRefusal> {
  const unchecked = !checksThread(writer, pull, thread);
  const answer = await writer.writeChanging(
    [pull],
    (client) => resolveThread(client, thread, resolved),
    {
      // A repository may ask for every thread to be resolved before a merge.
      changes: [{ of: REVIEW_THREADS, items: [thread] }, MERGE_FACTS],
      took: left,
      again: (result) => (unchecked || gone(result) ? [THREADS] : []),
      whilePaused: paused,
    },
  );
  return settled(answer);
}

/**
 * Replaces the text of `comment`, on `pull`, with `body`. The threads don't watch for edits, so an
 * edit in a thread reads them again; one on the pull request itself reads the timeline in full,
 * since the comment may be past its newest page. Never sent again by itself.
 */
export async function editCommentOn(
  writer: ReviewWriter,
  pull: PullRef,
  comment: CommentId,
  body: string,
): Promise<undefined | ReviewWriteRefusal> {
  const inThread = comment.kind === 'thread';
  const answer = await writer.writeChanging(
    [pull],
    (client) => editComment(client, comment, body),
    {
      changes: commentChanges(comment.id),
      took: left,
      // A pending comment that's gone may have gone with its review.
      again: (result) =>
        inThread ? (gone(result) ? [THREADS, PENDING] : [THREADS]) : [TIMELINE_IN_FULL],
      whilePaused: paused,
      content: true,
    },
  );
  return settled(answer);
}

/**
 * Deletes `comment`, on `pull`. A thread whose last comment goes is gone, and so is a posted review
 * without a summary, so a posted comment reads the timeline again in full: its review may be past
 * the newest page, and the check doesn't count it out. A pending comment doesn't. Never sent again
 * by itself.
 */
export async function deleteCommentOn(
  writer: ReviewWriter,
  pull: PullRef,
  comment: CommentId,
): Promise<undefined | ReviewWriteRefusal> {
  const again: Reread[] = [];
  if (comment.kind === 'thread') {
    const held = heldComment(writer, pull, comment.id);
    if (!held?.checked) again.push(THREADS);
    if (!held?.pending) again.push(TIMELINE_IN_FULL);
  } else {
    again.push(TIMELINE_IN_FULL);
  }
  const answer = await writer.writeChanging([pull], (client) => deleteComment(client, comment), {
    changes: commentChanges(comment.id),
    took: left,
    again: (result) =>
      comment.kind === 'thread' && gone(result) ? [...again, PENDING, THREADS] : again,
    whilePaused: paused,
  });
  return settled(answer);
}

/**
 * Comments `body` on `pull`, whose node ID is `pullRequestId`, in its conversation: the box at the
 * bottom of its timeline. Answers with the comment's node ID. Never sent again by itself.
 */
export async function addConversationCommentOn(
  writer: ReviewWriter,
  pull: PullRef,
  pullRequestId: string,
  body: string,
): Promise<string | ReviewWriteRefusal> {
  const answer = await writer.writeChanging(
    [pull],
    (client) => addConversationComment(client, pullRequestId, body),
    { changes: [{ of: TIMELINE, items: [] }], took: left, whilePaused: paused, content: true },
  );
  return 'refusal' in answer ? answer : answer.comment;
}
