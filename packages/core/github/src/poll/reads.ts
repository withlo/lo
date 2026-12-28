/**
 * Reads about a pull request that the poller keeps current and in its cache
 * ({@link Poller.readCached}), and the kinds of them Lo keeps.
 */

import { MERGE_FACTS_WATCHED, mergeFactsComplete, type MergeFacts } from '../merge.ts';
import type { PendingReviewRead } from '../pending.ts';
import { PUSH_HISTORY_WATCHED, pushHistoryIsComplete, type PushHistory } from '../push-history.ts';
import { unresolvedThreads, type PullRequestCheck } from '../queries.ts';
import type { PullRequestSidebar } from '../sidebar.ts';
import { STACK_LAYERS_WATCHED, stackLayersComplete, type StackLayerList } from '../stack-layers.ts';
import { threadsAround, type ReviewThread, type ReviewThreadList } from '../threads.ts';
import { timelineAround, type PullRequestTimeline } from '../timeline.ts';

/**
 * Something about a pull request that the poller reads, keeps under `name`, and reads again while
 * the pull request is open when the fields it watches in the pull request's cheap check change,
 * and on the 5-minute refresh. Its values are plain JSON, so the cache can keep them.
 */
export interface ReadKind<T> {
  /** Its name, which no other read the poller keeps has. */
  readonly name: string;
  /**
   * The fields of the open pull request's check (`PullRequestCheck`) whose change means it's out
   * of date, as JSON pointers into the check, which names fields as GraphQL does:
   * `/headRefOid`, `/submittedReviews/totalCount`.
   */
  readonly watched: readonly string[];
  /**
   * Whether every part of `value` was read. One that isn't, because a part failed for a reason
   * that may pass, is kept and shown, and read again after a wait, as a read that failed is,
   * whatever its watched fields say. Every value is whole without it.
   */
  readonly complete?: ((value: T) => boolean) | undefined;
  /**
   * Whether `value`, as GitHub had it at `fetchedAt`, in milliseconds since the Unix epoch, is one
   * that rarely changes any more, so the 5-minute refresh leaves it: only a field it watches, or
   * asking for it again, has it read again. No value is without it.
   */
  readonly settled?: ((value: T, fetchedAt: number) => boolean) | undefined;
  /**
   * What a run sent before a write ended read, `value`, with what the write changed as `known` has
   * it, since the run may have read that as it was before: the nodes whose IDs are `written`.
   * Without it, nothing of such a run is kept.
   */
  readonly around?: ((value: T, known: T, written: ReadonlySet<string>) => T) | undefined;
  /**
   * Has the first read of it go beside the pull request's first check, rather than wait for that, and
   * be held to it once both are in ({@link changedBefore}): whether `value` says the same as `check`.
   *
   * It must compare each field the kind watches that GitHub can change without dating it, so that
   * one of these tells of every change between the two answers: the same field in both, a date in
   * the check, or nothing that's in the value. What the check has no field for, it never tells of,
   * whichever of the two goes first: that shows on the 5-minute refresh, as after any read.
   */
  readonly agrees?: ((value: T, check: PullRequestCheck) => boolean) | undefined;
  /**
   * Has it read again as soon as GitHub gives a newer date for the pull request's last change, beside
   * the check that says what changed, and held to that as a first read is, as {@link agrees} says. It
   * watches that date, `/updatedAt`.
   */
  readonly early?: boolean | undefined;
  /**
   * Whether `value` is from before `check`, which it was read for, as one of GitHub's servers that's
   * behind gives. It would take away what was read early, so what's there stays, and it's read once
   * more a little later. Whatever that one says is taken.
   */
  readonly predates?: ((value: T, check: PullRequestCheck) => boolean) | undefined;
}

/** A kind of read, whatever it reads: what names it. */
export type AnyReadKind = Omit<ReadKind<never>, 'around'>;

/**
 * The values of the fields `watched` names in `check`. A field the check doesn't have reads apart
 * from a null one, so a misspelt field can't match a stamp made when it was there.
 */
export function stamp(check: unknown, watched: readonly string[]): string {
  return watched
    .map((pointer) => {
      const found = at(check, pointer);
      return found.present ? canonical(found.value) : '<absent>';
    })
    .join('\n');
}

/**
 * When the pull request last changed, in milliseconds since the Unix epoch, as `stamped` has it, a
 * {@link stamp} of the fields `watched`: nothing when it has no such date.
 */
export function stampDate(
  stamped: string | undefined,
  watched: readonly string[],
): number | undefined {
  const said = stamped?.split('\n')[watched.indexOf('/updatedAt')];
  const date = said === undefined ? NaN : Date.parse(said.replaceAll('"', ''));
  return Number.isNaN(date) ? undefined : date;
}

/**
 * How long before a read was sent the last change GitHub dates must be, in milliseconds, for the
 * read to have it. GitHub's dates are cut to the second, so one in the read's own second may be of
 * after it, and not every one of its servers has a change at once.
 */
export const CHANGE_LANDS_WITHIN = 5000;

/**
 * Whether GitHub dates the last change to the pull request, as `check` has it, to before `sentAt`, by
 * GitHub's own clock in milliseconds since the Unix epoch, and by enough that a read sent then has
 * it. An item of the timeline is dated as it's added, but for a commit, which keeps its own date.
 * That, and most else, moves the pull request's own date, which can come a few seconds after the
 * change shows.
 */
export function changedBefore(check: PullRequestCheck, sentAt: number): boolean {
  const { updatedAt, timelineEvents } = check;
  const changed = Math.max(Date.parse(updatedAt), Date.parse(timelineEvents.updatedAt));
  return changed + CHANGE_LANDS_WITHIN <= sentAt;
}

/** The value `pointer`, a JSON pointer, names in `json`. */
function at(json: unknown, pointer: string): { present: boolean; value?: unknown } {
  if (pointer === '') return { present: true, value: json };
  let value = json;
  for (const part of pointer.slice(1).split('/')) {
    const key = part.replaceAll('~1', '/').replaceAll('~0', '~');
    if (Array.isArray(value)) {
      if (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length) return { present: false };
      value = value[Number(key)];
    } else if (typeof value === 'object' && value !== null && Object.hasOwn(value, key)) {
      value = Reflect.get(value, key);
    } else {
      return { present: false };
    }
  }
  return { present: true, value };
}

/** `value` as JSON with every object's keys sorted, so the order GitHub sends them in doesn't matter. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_, field: unknown) => {
    if (typeof field !== 'object' || field === null || Array.isArray(field)) return field;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(field).toSorted()) sorted[key] = Reflect.get(field, key);
    return sorted;
  });
}

/**
 * Whether two JSON values are the same: a field left out and one that's `undefined` are, as they
 * are once written to JSON.
 */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => sameJson(item, b[index]))
    );
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (!sameJson(Reflect.get(a, key), Reflect.get(b, key))) return false;
  }
  return true;
}

/**
 * Where a read the poller keeps stood when it was asked to read everything again
 * ({@link Poller.readAfresh}): what a run that started later reads is past it
 * ({@link Poller.readSince}). It names the read it was taken from, so it's never compared with
 * another's runs: another poller's, or one the poller made again after letting go of it.
 */
export interface ReadMark {
  readonly read: number;
  readonly generation: number;
}

/** Where a read the poller keeps stands against a {@link ReadMark}. */
export type SinceMark<T> =
  /** No run that started after the mark has finished yet. */
  | { kind: 'waiting' }
  /** One has, without all of the value, so the read runs again after a wait. */
  | { kind: 'partial' }
  /** One has finished with all of it: what the read holds now. */
  | { kind: 'read'; read: T }
  /**
   * The mark isn't this read's: it's another poller's, or from a read the poller has let go of
   * since. Take a new one.
   */
  | { kind: 'stale' };

/**
 * A pull request's push history. A push changes the head, a retarget the base, a merge or close
 * the state, and a submitted review the count of submitted reviews.
 */
export const PUSH_HISTORY: ReadKind<PushHistory> = {
  name: 'PushHistory',
  watched: PUSH_HISTORY_WATCHED,
  complete: pushHistoryIsComplete,
};

/** How many of `threads`' comments are pending: yours, since nobody sees another's. */
function pendingIn(threads: readonly ReviewThread[]): number {
  const comments = threads.flatMap((thread) => thread.comments.nodes ?? []);
  return comments.filter((comment) => comment?.state === 'PENDING').length;
}

/**
 * A pull request's review threads. A push moves threads and makes some outdated. A new or deleted
 * thread anywhere moves the count, a reply or a deleted comment the comment count of its thread,
 * and resolving one its state: the check holds both for the first 100 threads. Your pending review
 * holds your pending threads and replies, which are posted when you submit it, from Lo or anywhere
 * else. Edits show on the 5-minute refresh, and so do replies to threads past the first 100. A
 * comment on the pull request itself, a review without comments, or a label changes none of them.
 *
 * Of what the check watches for them, the threads say how many there are, which are resolved, how many
 * comments each has, and how many of them are pending. A review submitted is an item of the timeline
 * too, which GitHub dates. A push, which moves threads and makes some outdated, isn't in them,
 * and shows only in the pull request's own date.
 */
export const REVIEW_THREADS: ReadKind<ReviewThreadList> = {
  name: 'ReviewThreads',
  watched: ['/headRefOid', '/reviewThreads', '/viewerPendingReview'],
  complete: (threads) => threads.missing === 0,
  around: threadsAround,
  agrees: (
    { nodes },
    { reviewThreads: { totalCount, nodes: said }, viewerPendingReview: pending },
  ) =>
    nodes.length === totalCount &&
    pendingIn(nodes) === (pending?.nodes?.[0]?.comments.totalCount ?? 0) &&
    (said ?? []).every((thread, index) => {
      const read = nodes[index];
      return (
        thread?.isResolved === read?.isResolved &&
        thread?.comments.totalCount === read?.comments.totalCount
      );
    }),
};

/**
 * Your pending review. Only you change it, and the check holds its comment count, or nothing when
 * you have none, so starting, adding to, submitting or deleting it from anywhere moves it. The
 * check's is only a trigger: it asks for any pending review it can see, while this asks for yours
 * by login. One GitHub's answer left unknown is read again after a wait.
 */
export const PENDING_REVIEW: ReadKind<PendingReviewRead> = {
  name: 'PendingReview',
  watched: ['/viewerPendingReview'],
  complete: (read) => read.kind !== 'unknown',
};

/**
 * A pull request's timeline. The check counts the items the timeline shows and holds when the
 * newest was made, so an item added or deleted changes them, and a mention or a subscription
 * doesn't. An edit changes neither, but it moves the pull request's own `updatedAt`, which a new
 * title and other changes move too: reading the newest page again then is cheap, and it shows an
 * edit there at the next poll. An edit of an older item by someone else shows at the next full
 * read, within the hour; Lo's own edits read it in full themselves. With them, the latest commit's
 * checks, and when the description was last edited.
 *
 * The timeline says all of these itself but how many items it shows: when the newest was made, when
 * the description was edited, and the checks of the head's commit, which has to be among its items.
 * An item deleted moves the pull request's own date, as an edit does. So what's new is read as soon
 * as that date moves, without the check.
 */
export const TIMELINE: ReadKind<PullRequestTimeline> = {
  name: 'Timeline',
  watched: ['/timelineEvents', '/statusCheckRollup', '/lastEditedAt', '/updatedAt'],
  around: timelineAround,
  early: true,
  predates: ({ shownUpdatedAt }, { timelineEvents }) => shownUpdatedAt < timelineEvents.updatedAt,
  agrees: ({ description, items, shownUpdatedAt }, check) =>
    shownUpdatedAt === check.timelineEvents.updatedAt &&
    description.lastEditedAt === (check.lastEditedAt ?? undefined) &&
    items.some(
      ({ item }) =>
        item.kind === 'commit' &&
        item.commit.oid === check.headRefOid &&
        item.commit.checks === check.statusCheckRollup?.state,
    ),
};

/**
 * A pull request's labels, reviewers, assignees and draft state, beside its description. Each
 * change to them is an item of the timeline the check counts and dates: a label added or removed,
 * a review requested or its request removed, an assignee, a draft marked or made ready, and a review
 * dismissed, which changes the reviewer's latest review without moving the count of submitted
 * reviews, since that counts dismissed ones too. The pull request's own `updatedAt` and the count of
 * submitted reviews catch what the timeline's may not. So GitHub dates every change to them.
 */
export const PULL_REQUEST_SIDEBAR: ReadKind<PullRequestSidebar> = {
  name: 'PullRequestSidebar',
  watched: ['/updatedAt', '/timelineEvents', '/submittedReviews/totalCount'],
  agrees: ({ isDraft }, check) => isDraft === check.isDraft,
};

/**
 * What decides whether a pull request can merge. It says itself nearly all the check watches for it.
 * What's left is dated, as a review submitted, one requested and auto-merge turned on are; or isn't in
 * it, as how far its queue entry has come; or is the base's commit. The check's only moves with the
 * head or the base branch's name, which are compared, and is from before the base branch's tip, which
 * is what this has, on most pull requests.
 */
export const MERGE_FACTS: ReadKind<MergeFacts> = {
  name: 'MergeFacts',
  watched: MERGE_FACTS_WATCHED,
  complete: mergeFactsComplete,
  agrees: ({ pullRequest: pull }, check) =>
    pull.state === check.state &&
    pull.draft === check.isDraft &&
    pull.head === check.headRefOid &&
    pull.base === check.baseRefName &&
    pull.reviewDecision === (check.reviewDecision ?? undefined) &&
    pull.mergeState === check.mergeStateStatus &&
    pull.queuePosition === check.mergeQueueEntry?.position &&
    pull.unresolvedThreads === unresolvedThreads(check) &&
    pull.pendingReview?.comments.totalCount ===
      check.viewerPendingReview?.nodes?.[0]?.comments.totalCount &&
    sameJson(pull.checkCounts, check.checkCounts ?? undefined),
};

/** The state of the layers a stack's tree shows. */
export const STACK_LAYERS: ReadKind<StackLayerList> = {
  name: 'StackLayers',
  watched: STACK_LAYERS_WATCHED,
  complete: stackLayersComplete,
};
