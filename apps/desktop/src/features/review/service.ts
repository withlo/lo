// What the review feature offers the others in main: approving the revision on screen, as approve
// and ship does before it merges. It goes as `⌘⏎`'s submissions do, in its turn among the writes to
// the pull request, comments included, and an answer that's lost is settled by reading your
// reviews, never by sending it again.

import type { Cached, MergeFacts, PullRef } from '@lo/github';

import { defineService } from '../../main/services.ts';
import type { YourVerdict } from '../merge/contract.ts';
import type { ReviewEventRow, ShownComments } from './contract.ts';

/** How an approval was pressed, for {@link Submissions.approve}. */
export interface Approving {
  /** When, by this computer's clock. */
  readonly at: number;
  /** The comments of your pending review that were shown to go with it. */
  readonly shown: ShownComments;
  /** Called right before it goes: where it throws, nothing's sent, with its message as why. */
  readonly going: () => void;
  /** Taken back through it before it goes, it never does. */
  readonly signal: AbortSignal;
}

/** What came of approving. */
export type Approved =
  /** GitHub took the approval, or a read of your reviews since found it. */
  | { readonly kind: 'approved' }
  /**
   * It wasn't approved: Lo didn't send it, GitHub refused it, or a read of your reviews found it
   * wasn't submitted. `why` says so, in a sentence. `onGithub` where it can be on github.com, and
   * not from here: your pending review holds a comment Lo can't read.
   */
  | { readonly kind: 'refused'; readonly why: string; readonly onGithub?: true }
  /**
   * GitHub's answer was lost, and Lo can't tell whether it took the approval, or was stopped before
   * it could: `why`, in a sentence. Nothing more is sent until Lo knows, as {@link Submissions.settled}
   * hears.
   */
  | { readonly kind: 'unknown'; readonly why: string };

/**
 * What would go with an approval from a view as its summary: none; the summary kept for the
 * submit dialog; or one that holds a file that may still be on its way in, which doesn't go.
 */
export type SummaryKept = 'none' | 'text' | 'uploading';

/** Approving, for the features that act once you've approved. */
export interface Submissions {
  /** What would go with an approval from view `id` as its summary. */
  summary(id: string): SummaryKept;
  /**
   * Why an approval from view `id` can't go yet, in a sentence, where a file that goes with it may
   * still be on its way in: into the summary, or into a comment that goes in your pending review.
   */
  uploading(id: string): string | undefined;
  /**
   * Calls `heard` as that, the {@link Submissions.verdict}, what's {@link Submissions.onItsWay} or
   * whether it's {@link Submissions.unsure} changes for `login` on `pull`, until the returned function is
   * called.
   */
  onChange(heard: (pull: PullRef, login: string) => void): () => void;
  /**
   * The verdict of `login`'s on `pull` that `read`, what its merge needs as Lo last read it, may be from
   * before of, if there's one: it doesn't show it, nor any verdict of yours since. An approval of its
   * head counts once GitHub took it; a request for changes from its press, and while Lo can't tell
   * whether GitHub took it, through a push too. A comment since takes none back. One GitHub took before
   * Lo last quit counts from its start.
   */
  verdict(login: string, pull: PullRef, read: Cached<MergeFacts>): YourVerdict | undefined;
  /**
   * Whether `login` has pressed a request for changes on `pull` at `since` or after, by this computer's
   * clock, that's on its way or in, as far as Lo knows, with no approval since.
   */
  requested(login: string, pull: PullRef, since: number): boolean;
  /**
   * Whether `login`'s request for changes on `pull` stands, where all that's read of it, at `readAt`, is
   * whether anyone's does (`shown`), as of a stack's layers: from its press, until a read late enough
   * shows none.
   */
  stands(login: string, pull: PullRef, shown: boolean, readAt: number): boolean;
  /** The verdict of the review `login` pressed for `pull` that isn't in yet: none goes beside it. */
  onItsWay(login: string, pull: PullRef): ReviewEventRow | undefined;
  /** Whether Lo can't tell yet whether GitHub took the last review `login` sent to `pull`. */
  unsure(login: string, pull: PullRef): boolean;
  /**
   * Approves `head`, the revision on screen in view `id` as it's pressed, as the view's account: your
   * pending review, submitted as the approval, when it's recorded on `head`, else an approval with
   * the summary kept for the submit dialog. It goes in its turn among the writes to the pull request,
   * though the view closes before then, and only while `head` is GitHub's head as Lo last read it, and
   * your pending review holds only comments the reader was `shown`, or wrote here since. Resolves once
   * Lo knows how it went: when GitHub's answer is lost, once a read of your reviews says, or that Lo
   * can't tell. Whoever asks says what comes of it, as nothing else does, and keeps that it never went
   * for a Lo started again. One of that head GitHub took before is that approval, and one with nothing
   * new isn't sent.
   */
  approve(id: string, head: string, press: Approving): Promise<Approved>;
  /** How the review `login` sent to `pull`, whose answer was lost, settles as an approval, once it does. */
  settled(login: string, pull: PullRef): Promise<Approved>;
  /**
   * Looks again whether GitHub took the review `login` sent to `pull`, once Lo couldn't tell, as
   * {@link Submissions.settled} then hears: a read. Says whether it looks.
   */
  look(login: string, pull: PullRef): boolean;
}

export const submissions = defineService<Submissions>('review.submissions');
