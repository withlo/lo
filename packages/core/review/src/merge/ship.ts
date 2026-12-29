/**
 * Approve and ship, `⌘⇧⏎` (`docs/design.md`, "Approve and merge" and "Acting on what you saw"): what
 * it approves, and what follows once you have ({@link approveAndShip}), which the merge panel names
 * and one press confirms. What follows is worked out as GitHub should have the pull request by then,
 * and GitHub decides: the merge never asks it to bypass a rule, so it refuses one that isn't met
 * after all. Before the merge goes, GitHub has to show your approval ({@link countsYourApproval}).
 * And the auto-merge that follows an approval is watched for a push ({@link afterPush}).
 */

import {
  incomplete,
  pickedMethod,
  pushNeedsNewApproval,
  type Incomplete,
  type MergeSnapshot,
  type Review,
} from '../merge.ts';
import { outsideCase } from '../enums.ts';
import type { ReviewRefusal } from '../pending.ts';
import { blockers, isWait, type Blocker } from './blockers.ts';
import type { MergeMethod, ReviewDecision, ReviewState } from './github.ts';
import {
  changesRequestedBy,
  latestReviews,
  missingApprovals,
  nothingMissing,
  sameLogin,
} from './reviews.ts';

/** Your pending review is recorded on another revision than the one on screen. */
export type OtherRevision = Extract<ReviewRefusal, { refusal: 'otherRevision' }>;

/** What approve and ship does: nothing, and why, or its plan. */
export type ApproveAndShip =
  /**
   * Nothing: the snapshot isn't complete (`incomplete`), so a field may read as GitHub's answer
   * when it isn't. Read again first, unless reading again can't help.
   */
  | { readonly kind: 'incomplete'; readonly incomplete: Incomplete }
  /**
   * Nothing: someone pushed since the revision on screen. Lo shows the new revision, with the
   * changes since the one you saw.
   */
  | { readonly kind: 'headMoved'; readonly onScreen: string; readonly head: string }
  /**
   * Nothing: GitHub's head or the head on screen is missing, so nothing would make GitHub check
   * that the approval and the merge act on what you saw.
   */
  | { readonly kind: 'headUnknown' }
  /** Nothing: it's merged. */
  | { readonly kind: 'merged' }
  /** Nothing: it's closed. */
  | { readonly kind: 'closed' }
  /**
   * Nothing: it's a draft. Its author hasn't said it's ready, so there's nothing to ship. Approving
   * a draft is left to `⌘⏎`.
   */
  | { readonly kind: 'draft' }
  /** Nothing: GitHub doesn't let you approve it, and it isn't yours. */
  | { readonly kind: 'cannotApprove' }
  /**
   * Nothing: your pending review is recorded on another revision than the one on screen. GitHub
   * takes no other review from you while it's pending, and submitting it as an approval would
   * approve code that isn't on screen. Submit it as a comment, or switch to its revision, first.
   */
  | { readonly kind: 'pendingReviewElsewhere'; readonly refusal: OtherRevision }
  /** Approve unless that's skipped, and then what follows. */
  | { readonly kind: 'plan'; readonly plan: Plan };

/** What approve and ship approves, and what follows. */
export interface Plan {
  /**
   * The head on screen, which is GitHub's head too. Approving approves it. Merging, joining the
   * queue or turning on auto-merge expects it, so GitHub refuses if someone pushes in between.
   */
  readonly head: string;
  /** The first step. */
  readonly approval: Approval;
  /** What follows, once you've approved. */
  readonly follows: Ship;
  /** The snapshot as GitHub should have it once you've approved, which `follows` is worked out from. */
  readonly approved: MergeSnapshot;
}

/** Whether approve and ship approves. */
export type Approval =
  /** Approve the head on screen. */
  | { readonly kind: 'approve' }
  /**
   * Approve the head on screen again: your latest review of it was dismissed, such as by a
   * maintainer, so the merge panel says so.
   */
  | { readonly kind: 'reapproveDismissed' }
  /**
   * Approve the head on screen by submitting your pending review, which is recorded on it and
   * holds `comments` comments: GitHub takes no other review from you while it's pending. The merge
   * panel says the comments go with the approval.
   */
  | { readonly kind: 'submitPending'; readonly comments: number }
  /** Skip it: it's your pull request, which GitHub doesn't let you approve. */
  | { readonly kind: 'ownPullRequest' }
  /** Skip it: your latest review already approves the head on screen. */
  | { readonly kind: 'alreadyApproved' };

/** Whether `approval` submits an approval. */
export function approves(approval: Approval): boolean {
  switch (approval.kind) {
    case 'approve':
    case 'reapproveDismissed':
    case 'submitPending':
      return true;
    case 'ownPullRequest':
    case 'alreadyApproved':
      return false;
    default:
      return outsideCase(approval, false);
  }
}

/** What approve and ship does once you've approved. */
export type Ship =
  /**
   * Merge it with this method: only when nothing Lo sees blocks it, and GitHub reports it can merge
   * (`CLEAN`, `HAS_HOOKS` or `UNSTABLE`), or blocked it only for the approval you give.
   */
  | { readonly kind: 'merge'; readonly method: MergeMethod }
  /**
   * Add it to the base branch's merge queue, on the same terms as `merge`, or when GitHub reports
   * only that the head is behind the base (`BEHIND`), which the queue handles.
   */
  | { readonly kind: 'enqueue' }
  /**
   * Turn on auto-merge with this method, so GitHub merges it once what it's waiting on clears:
   * `waitingOn`, every blocker left, each one waiting clears. A `BLOCKED` can also hide a rule Lo
   * can't see, which auto-merge waits for too.
   *
   * If GitHub refuses because the pull request can merge already ("clean status" or "unstable
   * status"), it merges with that method instead: what it waited for has cleared. Never on any other
   * refusal.
   */
  | {
      readonly kind: 'autoMerge';
      readonly method: MergeMethod;
      readonly waitingOn: readonly Blocker[];
    }
  /**
   * Turn on auto-merge on a branch with a merge queue (GitHub's "Merge when ready"), so GitHub adds
   * it to the queue once `waitingOn` clears. It needs permission to add to the queue, as `enqueue`
   * does, and the repository's auto-merge setting too: GitHub refuses it without, "Auto merge is
   * not allowed for this repository". Refusals are handled as for `autoMerge`.
   */
  | { readonly kind: 'enqueueWhenReady'; readonly waitingOn: readonly Blocker[] }
  /**
   * Nothing: auto-merge is on already, so GitHub merges it, or adds it to the queue, once
   * `waitingOn` clears, or straight away when it's empty.
   */
  | { readonly kind: 'autoMergeAlreadyOn'; readonly waitingOn: readonly Blocker[] }
  /** Nothing: it's in the merge queue already. */
  | { readonly kind: 'alreadyQueued' }
  /** Stop, and show why. */
  | { readonly kind: 'stop'; readonly stop: Stop };

/** Why approve and ship stops. */
export type Stop =
  /**
   * Something waiting won't fix blocks it. These are every blocker, those waiting won't fix first,
   * as `blockers` orders them. With `autoMerge`, auto-merge is on, so GitHub merges it if they all
   * clear while it stays on.
   */
  | { readonly kind: 'blocked'; readonly blockers: readonly Blocker[]; readonly autoMerge: boolean }
  /**
   * Only things waiting will fix block it, but you can't turn on auto-merge: the repository doesn't
   * allow it, or you lack write access, or on a branch with a merge queue, you can't add to it or
   * the repository doesn't allow auto-merge. These are the blockers.
   */
  | { readonly kind: 'noAutoMerge'; readonly blockers: readonly Blocker[] }
  /** GitHub lets it merge, but you can't merge into the base branch. */
  | { readonly kind: 'noPermission' }
  /** The repository allows no merge method. */
  | { readonly kind: 'noMethod' };

function stopped(stop: Stop): Ship {
  return { kind: 'stop', stop };
}

/**
 * What approve and ship does from `snapshot`.
 *
 * - It does nothing with a snapshot that isn't complete, as {@link afterPush} doesn't: a part GitHub
 *   left out could read as its answer, such as auto-merge reading as off.
 * - It does nothing to a merged or closed pull request, or to a draft. It does nothing when
 *   GitHub's head or the head on screen is missing, or GitHub's head isn't the head on screen, so
 *   it never approves what you didn't see. Heads are full commit SHAs, compared ignoring case.
 * - It approves the head on screen. It skips that on your own pull request, and when your latest
 *   review approves that head already. An approval of an older revision is given again, so GitHub
 *   records that you approved what you saw, and so is one of that head that was dismissed, which
 *   the plan says. When GitHub doesn't let you approve someone else's pull request, it does
 *   nothing.
 * - With a pending review, which GitHub allows one of and while which it takes no other review
 *   from you, it approves by submitting that review when it's recorded on the head on screen, and
 *   does nothing when it's recorded on another revision, or on a commit GitHub no longer has.
 * - What follows your approval: nothing when it's in the queue already, or auto-merge is on. It stops,
 *   with the blockers, when something waiting won't fix blocks the merge. It merges with the
 *   preferred method, or joins the queue on a branch that requires one, when nothing would then block
 *   it. Otherwise only things waiting will fix block it, and it turns on auto-merge, or merge when
 *   ready on a queue branch.
 */
export function approveAndShip(snapshot: MergeSnapshot): ApproveAndShip {
  const missing = incomplete(snapshot);
  if (missing !== undefined) return { kind: 'incomplete', incomplete: missing };
  if (snapshot.state === 'MERGED') return { kind: 'merged' };
  if (snapshot.state === 'CLOSED') return { kind: 'closed' };
  if (snapshot.draft || snapshot.mergeState === 'DRAFT') return { kind: 'draft' };
  const { head, headOnScreen, viewer } = snapshot;
  if (head === '' || headOnScreen === '') return { kind: 'headUnknown' };
  if (!sameCommit(head, headOnScreen)) return { kind: 'headMoved', onScreen: headOnScreen, head };

  const yours = latestReviews(snapshot).find((review) => sameLogin(review.author, viewer.login));
  const yoursOnScreen = (state: ReviewState): boolean =>
    yours !== undefined &&
    yours.state === state &&
    yours.commit !== undefined &&
    sameCommit(yours.commit, headOnScreen);
  const pending = snapshot.pendingReview;
  let approval: Approval;
  if (viewer.didAuthor) {
    approval = { kind: 'ownPullRequest' };
  } else if (yoursOnScreen('APPROVED')) {
    approval = { kind: 'alreadyApproved' };
  } else if (!viewer.canApprove) {
    return { kind: 'cannotApprove' };
  } else if (pending !== undefined) {
    const onScreen = pending.commit !== undefined && sameCommit(pending.commit, headOnScreen);
    if (!onScreen) {
      return {
        kind: 'pendingReviewElsewhere',
        refusal: { refusal: 'otherRevision', reviewOn: pending.commit },
      };
    }
    approval = { kind: 'submitPending', comments: pending.comments };
  } else if (yoursOnScreen('DISMISSED')) {
    approval = { kind: 'reapproveDismissed' };
  } else {
    approval = { kind: 'approve' };
  }

  const approved = approves(approval) ? withYourApproval(snapshot) : snapshot;
  const plan = { head: headOnScreen, approval, follows: ship(approved), approved };
  return { kind: 'plan', plan };
}

/** Whether `review` is `login`'s, of `on`, and says `state`. */
function isReviewOf(
  review: Review,
  login: string,
  state: ReviewState,
  on: string | undefined,
): boolean {
  return (
    sameLogin(review.author, login) &&
    review.state === state &&
    review.commit !== undefined &&
    on !== undefined &&
    sameCommit(review.commit, on)
  );
}

/** Whether the snapshot shows your approval of `head`: your latest review approves it. */
export function showsYourApproval(snapshot: MergeSnapshot, head: string): boolean {
  const { login } = snapshot.viewer;
  return latestReviews(snapshot).some((review) => isReviewOf(review, login, 'APPROVED', head));
}

/**
 * Whether GitHub, as `snapshot` has it, counts your approval of `head`, given a moment ago: it shows
 * it, and either says the pull request can merge or is held up by something else Lo sees. While it
 * still blocks it for what your approval should settle, or for nothing Lo can explain, what it says
 * may be from before the approval landed: read again.
 */
export function countsYourApproval(snapshot: MergeSnapshot, head: string): boolean {
  if (!showsYourApproval(snapshot, head)) return false;
  if (githubLetsItMerge(snapshot)) return true;
  return blockers(snapshot).some((blocker) => !mayPredateYourApproval(blocker));
}

/**
 * Whether GitHub may list `blocker` only because it hasn't counted your approval yet: it's about
 * reviews, with no one named who requested changes, or nothing Lo sees explains it.
 */
function mayPredateYourApproval(blocker: Blocker): boolean {
  switch (blocker.kind) {
    case 'approvals':
    case 'unexplained':
    case 'checkingMergeability':
      return true;
    case 'changesRequested':
      return blocker.by.length === 0;
    case 'merged':
    case 'closed':
    case 'draft':
    case 'conflicts':
    case 'outOfDate':
    case 'check':
    case 'notReported':
    case 'conversations':
    case 'rule':
      return false;
    default:
      return outsideCase(blocker, false);
  }
}

/**
 * Auto-merge that Lo turned on for a head you approved, or that it may have turned on (its answer
 * was lost, or never came), as Lo keeps it to watch for a push ({@link afterPush}).
 */
export interface ShippedAutoMerge {
  /**
   * The head you approved, which auto-merge was turned on to expect, or a later head your latest
   * review approves (`youApproved`).
   */
  readonly head: string;
  /** Who turned it on: the account that approved, with GitHub's spelling once it answered. */
  readonly enabledBy: string;
  /** The method it was turned on with: as GitHub named it once it answered, or as Lo sent it. */
  readonly method: MergeMethod;
}

/**
 * What to do about a pull request on which Lo turned on auto-merge for a head you approved
 * ({@link ShippedAutoMerge}), from a snapshot read since.
 */
export type AfterPush =
  /**
   * Turn auto-merge off, and tell the user: `head` was pushed after they approved `approved`, and
   * it would merge with their approval.
   */
  | { readonly kind: 'turnOffAutoMerge'; readonly approved: string; readonly head: string }
  /**
   * `head` was pushed after `approved`, but GitHub left out part of what says whether it would
   * merge with the approval, so Lo can't tell. Tell the user, and read again: never `ended`, which
   * would leave on an auto-merge that should go.
   */
  | { readonly kind: 'cantTell'; readonly approved: string; readonly head: string }
  /** Nothing can be decided yet: GitHub left part of the snapshot out. Read again. */
  | { readonly kind: 'incomplete'; readonly incomplete: Incomplete }
  /** Nothing to do yet: keep watching. */
  | { readonly kind: 'watch' }
  /**
   * `head` was pushed since the head watched, and your latest review approves it: you looked at
   * the push and left auto-merge on, so it may merge `head`. Keep watching from `head`, for a push
   * after that approval.
   */
  | { readonly kind: 'youApproved'; readonly head: string }
  /** Nothing more to watch, and why. */
  | { readonly kind: 'ended'; readonly ended: Ended };

/** Why Lo stops watching auto-merge it turned on. */
export type Ended =
  | { readonly kind: 'merged' }
  | { readonly kind: 'closed' }
  /**
   * Auto-merge is off: someone turned it off, GitHub did (as when someone without write access
   * pushes), or it never came on. Auto-merge turned on again after a read that saw it off isn't
   * Lo's.
   */
  | { readonly kind: 'autoMergeOff' }
  /** Someone else, `login`, turned auto-merge on since: it isn't Lo's. */
  | { readonly kind: 'turnedOnBy'; readonly login: string }
  /**
   * Auto-merge's method isn't the one Lo turned it on with: someone turned it off and on again
   * since, with this method, as GitHub has no way to change it in place. It isn't Lo's.
   */
  | { readonly kind: 'otherMethod'; readonly method: MergeMethod }
  /**
   * `head` was pushed, and the base branch's rules want a new approval after a push
   * (`pushNeedsNewApproval`), so it won't merge with yours.
   */
  | { readonly kind: 'newApprovalNeeded'; readonly head: string };

function ended(why: Ended): AfterPush {
  return { kind: 'ended', ended: why };
}

/**
 * What to do when Lo reads a pull request on which it turned on auto-merge for a head you approved,
 * as `shipped` says.
 *
 * GitHub keeps auto-merge on when someone with write access pushes. Unless the base branch's rules
 * want a new approval after a push (`pushNeedsNewApproval`), the new head then merges with the
 * approvals already given, yours included. So when GitHub's head isn't the one you approved and
 * auto-merge is still on, Lo turns it off and says so.
 *
 * It watches only the auto-merge Lo turned on: watching ends once the pull request is merged or
 * closed, once auto-merge reads as off, once someone else has turned it on, and once it has another
 * method than the one Lo turned it on with. A push your latest review approves isn't turned off:
 * watching goes on from it (`youApproved`). What it can't see is an auto-merge turned off and on
 * again, as the same account and with the same method, between two of Lo's reads: the snapshot
 * doesn't say when auto-merge was turned on (GitHub's `enabledAt`), so that one still reads as
 * Lo's. It decides on the state, the head, auto-merge, your latest review and the rules, so checks
 * cut short don't stop it; a part GitHub left out does (`incomplete`, `cantTell`): it could read as
 * auto-merge off when it's on.
 */
export function afterPush(snapshot: MergeSnapshot, shipped: ShippedAutoMerge): AfterPush {
  const { head } = snapshot;
  const pushed = head !== '' && !sameCommit(head, shipped.head);
  const missing = incomplete(snapshot);
  // The checks don't decide it, so checks cut short alone don't stop it.
  const decides = !(missing === 'checksCutShort' && !snapshot.leftOut);
  if (missing !== undefined && decides) {
    if (pushed) return { kind: 'cantTell', approved: shipped.head, head };
    return { kind: 'incomplete', incomplete: missing };
  }
  if (snapshot.state === 'MERGED') return ended({ kind: 'merged' });
  if (snapshot.state === 'CLOSED') return ended({ kind: 'closed' });
  const { autoMerge } = snapshot;
  if (autoMerge === undefined) return ended({ kind: 'autoMergeOff' });
  if (autoMerge.enabledBy !== undefined && !sameLogin(autoMerge.enabledBy, shipped.enabledBy)) {
    return ended({ kind: 'turnedOnBy', login: autoMerge.enabledBy });
  }
  if (autoMerge.method !== shipped.method) {
    return ended({ kind: 'otherMethod', method: autoMerge.method });
  }
  if (!pushed) return { kind: 'watch' };
  if (pushNeedsNewApproval(snapshot.rules)) return ended({ kind: 'newApprovalNeeded', head });
  if (showsYourApproval(snapshot, head)) return { kind: 'youApproved', head };
  return { kind: 'turnOffAutoMerge', approved: shipped.head, head };
}

/** Whether two full commit SHAs name the same commit. Git writes them in lowercase, but nothing here depends on it. */
function sameCommit(a: string, b: string): boolean {
  return sameLogin(a, b);
}

/** What to do once approved, from the snapshot as GitHub should have it then. */
function ship(snapshot: MergeSnapshot): Ship {
  if (snapshot.queue.inQueue) return { kind: 'alreadyQueued' };
  const found = blockers(snapshot);
  const autoMerge = snapshot.autoMerge !== undefined;
  if (found.some((blocker) => !isWait(blocker))) {
    return stopped({ kind: 'blocked', blockers: found, autoMerge });
  }
  if (autoMerge) return { kind: 'autoMergeAlreadyOn', waitingOn: found };
  const { viewer, queue } = snapshot;
  const method = pickedMethod(snapshot);
  if (found.length === 0 && githubLetsItMerge(snapshot)) {
    if (!viewer.canMerge) return stopped({ kind: 'noPermission' });
    if (queue.required) return { kind: 'enqueue' };
    return method === undefined ? stopped({ kind: 'noMethod' }) : { kind: 'merge', method };
  }
  if (queue.required && viewer.canMerge && viewer.canEnableAutoMerge) {
    return { kind: 'enqueueWhenReady', waitingOn: found };
  }
  if (!queue.required && viewer.canEnableAutoMerge) {
    return method === undefined
      ? stopped({ kind: 'noMethod' })
      : { kind: 'autoMerge', method, waitingOn: found };
  }
  return stopped({ kind: 'noAutoMerge', blockers: found });
}

/**
 * Whether GitHub reports the pull request can merge: the merge states `gh pr merge` also merges
 * on. In each, the base branch's rules are met, so merging never relies on an admin's bypass. On a
 * branch that requires a merge queue, `BEHIND` lets it join the queue too: GitHub reports it only
 * when nothing else blocks, and the queue tests each pull request on the latest base.
 */
function githubLetsItMerge(snapshot: MergeSnapshot): boolean {
  switch (snapshot.mergeState) {
    case 'CLEAN':
    case 'HAS_HOOKS':
    case 'UNSTABLE':
      return true;
    case 'BEHIND':
      return snapshot.queue.required;
    case 'BLOCKED':
    case 'DIRTY':
    case 'DRAFT':
    case 'UNKNOWN':
      return false;
    default:
      return outsideCase(snapshot.mergeState, false);
  }
}

/**
 * The snapshot once GitHub took your approval of its head, which it may be from before of: as it is
 * where it shows the approval, and nothing in the way that may be from before it, and else as GitHub
 * should have it by then.
 */
export function onceYouApproved(snapshot: MergeSnapshot): MergeSnapshot {
  const { head, viewer, reviews } = snapshot;
  if (showsYourApproval(snapshot, head) && !blockers(snapshot).some(mayPredateYourApproval)) {
    return snapshot;
  }
  // Shown and not counted yet, it would read as an approval that a rule doesn't take.
  const before = reviews.filter((review) => !isReviewOf(review, viewer.login, 'APPROVED', head));
  return withYourApproval({ ...snapshot, reviews: before });
}

/**
 * The snapshot once you requested changes on the revision `on`, which it may be from before of: as it
 * is where it shows that, and else as GitHub should have it by then. The request takes the place of
 * your latest review. Where it counts, changes are requested, and that blocks the merge where the
 * rules require a review: elsewhere GitHub merges it all the same.
 */
export function onceYouRequestedChanges(
  snapshot: MergeSnapshot,
  on: string | undefined,
): MergeSnapshot {
  const { viewer, rules, reviewDecision, mergeState } = snapshot;
  const { approvalCounts: counts, login } = viewer;
  const state = 'CHANGES_REQUESTED';
  const shown = latestReviews(snapshot).some((review) => isReviewOf(review, login, state, on));
  if (shown && (!counts || reviewDecision === state)) return snapshot;
  const asked = withYourReview(snapshot, state, on);
  if (!counts) return asked;
  const blocks = rules.requiredApprovals > 0 || rules.codeOwnerReview;
  return {
    ...asked,
    reviewDecision: state,
    mergeState: blocks && githubLetsItMerge(snapshot) ? 'BLOCKED' : mergeState,
  };
}

/** `snapshot` with your review of `on` in place of your latest, and the request for it dropped. */
function withYourReview(
  snapshot: MergeSnapshot,
  state: ReviewState,
  on: string | undefined,
): MergeSnapshot {
  const { approvalCounts: counts, login, teams } = snapshot.viewer;
  const review: Review = {
    author: login,
    state,
    commit: on,
    counts,
    onBehalfOf: counts ? teams : [],
  };
  return {
    ...snapshot,
    reviews: [...snapshot.reviews.filter(({ author }) => !sameLogin(author, login)), review],
    reviewRequests: snapshot.reviewRequests.filter(
      ({ reviewer }) => !(reviewer.kind === 'user' && sameLogin(reviewer.login, login)),
    ),
  };
}

/**
 * The snapshot as Lo expects GitHub to report it after you approve its head.
 *
 * - Your approval replaces your latest review, and GitHub drops the request for your review.
 * - It covers the code-owner requests for you and for your teams, when it counts.
 * - GitHub's review decision stands unless your approval is provably what changes it. Approved
 *   stays approved, and no decision stays none. Changes requested stays, unless you were the only
 *   one Lo sees requesting them. Then, as from review required, it's review required while
 *   approvals are missing, or while GitHub required a review Lo couldn't attribute, which Lo
 *   assumes your approval doesn't give; else approved.
 * - A `BLOCKED` merge state that the snapshot explained becomes `CLEAN`, so what still blocks the
 *   merge comes from the other fields. One it didn't explain stays.
 */
function withYourApproval(snapshot: MergeSnapshot): MergeSnapshot {
  const { viewer } = snapshot;
  const yours = (login: string) => sameLogin(login, viewer.login);
  const approved = withYourReview(snapshot, 'APPROVED', snapshot.head);

  const requesters = changesRequestedBy(snapshot);
  const onlyYouRequested = requesters.length > 0 && requesters.every(yours);
  const unattributed =
    snapshot.reviewDecision === 'REVIEW_REQUIRED' && nothingMissing(missingApprovals(snapshot));
  const required = (): ReviewDecision =>
    unattributed || !nothingMissing(missingApprovals(approved)) ? 'REVIEW_REQUIRED' : 'APPROVED';
  let reviewDecision: ReviewDecision | undefined;
  switch (snapshot.reviewDecision) {
    case undefined:
    case 'APPROVED':
      reviewDecision = snapshot.reviewDecision;
      break;
    case 'CHANGES_REQUESTED':
      reviewDecision = onlyYouRequested ? required() : 'CHANGES_REQUESTED';
      break;
    case 'REVIEW_REQUIRED':
      reviewDecision = required();
      break;
    default:
      reviewDecision = outsideCase(snapshot.reviewDecision, 'REVIEW_REQUIRED');
  }

  const unexplained = blockers(snapshot).some((blocker) => blocker.kind === 'unexplained');
  const mergeState =
    snapshot.mergeState === 'BLOCKED' && !unexplained ? 'CLEAN' : snapshot.mergeState;
  return { ...approved, reviewDecision, mergeState };
}
