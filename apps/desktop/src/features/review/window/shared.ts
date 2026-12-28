// What submitting reviews shares with other features' window code: the review you submitted from a
// view, from the press, for its timeline to show before GitHub's is there.

import { useMemo } from 'react';

import { useTabState } from '../../tab/window/shared.ts';
import type { ReviewEventRow } from '../contract.ts';
import { goesOn, letGo, onTaken, sents, submitting } from './store.ts';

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
  /** The ID your pending review was counted under as it went with it. */
  readonly pending: string | undefined;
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
  return useMemo(() => {
    if (!sent?.wrote || !goesOn(sent, state)) return undefined;
    const { event, on, pending, stage, at, id, wrote } = sent;
    const stands = stage === 'done' ? 'sent' : stage === 'going' ? 'sending' : 'checking';
    return { ...wrote, event, on, pending, state: stands, at, id };
  }, [sent, state]);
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
