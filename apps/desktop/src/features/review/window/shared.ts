// What submitting reviews shares with other features' window code: the review you submitted from a
// view, from the press, for its timeline to show before GitHub's is there; and whether you approved
// what's on screen, for what offers to.

import { useMemo } from 'react';

import { isUnnamed } from '../../comments/window/shared.ts';
import { useReadsVerdict, useYourVerdict } from '../../merge/window/shared.ts';
import { useHeadOnScreen } from '../../revisions/window/shared.ts';
import { useTabState } from '../../tab/window/shared.ts';
import type { ReviewEventRow, Submitting } from '../contract.ts';
import { verdictIn, verdictOn } from './model.ts';
import { goesOn, letGo, listReviewsWith, onTaken, type Sent, sents, submitting } from './store.ts';

/** A review you submitted from a view, on its way or taken by GitHub. */
export interface SentReview {
  readonly event: ReviewEventRow;
  /** The revision it's on, by its head. */
  readonly on: string;
  /** Its summary. */
  readonly text: string;
  /** How many comments went with it. */
  readonly comments: number;
  /** When it was pressed, by this computer's clock, which tells it from another. */
  readonly wentAt: number;
  /**
   * How it stands: on its way, GitHub's answer still to come (`sending`), looked for after its
   * answer was lost (`checking`), or taken (`sent`).
   */
  readonly state: 'sending' | 'checking' | 'sent';
  /** When GitHub took it, by this computer's clock. */
  readonly at: number | undefined;
  /** Its ID on GitHub, once GitHub's answer named it. */
  readonly id: string | undefined;
  /** The ID of your pending review that went with it, where GitHub had named that by then. */
  readonly pending: string | undefined;
  /** The reviews the timeline had at the press, by their IDs: nothing where it wasn't all read. */
  readonly listed: ReadonlySet<string> | undefined;
}

/**
 * The review last submitted from view `view`, from the press until its timeline shows it
 * ({@link settleReview}), or for five minutes once GitHub took it. None where it didn't go, or may
 * not have; where it wasn't pressed in this window; or where GitHub's timeline never lists it, as
 * for replies with no summary.
 */
export function useSentReview(view: string): SentReview | undefined {
  const sent = useTabState(sents, view);
  const state = useTabState(submitting, view);
  return useMemo(() => sentReview(sent, state), [sent, state]);
}

/** `sent`, the review last sent from a view, as {@link useSentReview} has it while submitting stands as `state`. */
export function sentReview(
  sent: Sent | undefined,
  state: Submitting | null,
): SentReview | undefined {
  if (!sent?.wrote || !goesOn(sent, state)) return undefined;
  const { event, on, stage, at, id, wrote } = sent;
  const stands = stage === 'done' ? 'sent' : stage === 'going' ? 'sending' : 'checking';
  const pending = sent.pending && isUnnamed(sent.pending) ? undefined : sent.pending;
  return { ...wrote, event, on, pending, state: stands, at, id };
}

/**
 * Whether you approved what's on screen in view `view`, or your approval of it is on its way: nothing
 * while Lo doesn't know.
 */
export function useApproved(view: string): boolean | undefined {
  const sent = verdictIn(useTabState(sents, view));
  const read = useYourVerdict(view);
  const reads = useReadsVerdict(view);
  const on = useHeadOnScreen(view)?.toLowerCase();
  if (sent?.stage === 'going' && sent.on === on) return sent.event === 'APPROVE';
  const verdict = on === undefined ? undefined : verdictOn(on, sent, read);
  return verdict === undefined && reads ? undefined : verdict === 'APPROVE';
}

/** View `view`'s timeline shows the review pressed at `wentAt`: it never comes back. */
export function settleReview(view: string, wentAt: number): void {
  letGo(view, wentAt);
}

/**
 * Tells `listener` of each review of yours GitHub takes from here, by its ID, until the returned
 * function.
 */
export function onReviewTaken(listener: (view: string, id: string) => void): () => void {
  return onTaken(listener);
}

/**
 * Has `read` say which reviews each view's timeline has, by their IDs, as one is pressed there:
 * nothing until the timeline is all read.
 */
export function readReviewsListed(read: (view: string) => ReadonlySet<string> | undefined): void {
  listReviewsWith(read);
}
