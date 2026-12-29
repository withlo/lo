// What the comments feature offers the others in main: posts' HTML, as GitHub renders it, read on
// demand for a view of a pull request's tab; each view's threads and your pending review, as read,
// and a turn among the writes to its pull request, for submitting a review; and the submit
// dialog's summary, kept as a draft like any comment box's.

import type {
  PendingReviewRead,
  PullRef,
  RenderedBodies,
  ReviewWrite,
  ReviewWriteRefusal,
  Sent,
} from '@lo/github';

import { defineService } from '../../main/services.ts';
import type { ReviewView, ThreadsView, Unsettled } from './contract.ts';

/** The posts whose HTML is asked for, each with the Markdown its reader has of it. */
export interface AskedPosts {
  /** By node ID. */
  readonly posts: readonly { readonly id: string; readonly markdown: string }[];
  /** The pull request's description, when its HTML is asked for too. */
  readonly description: string | undefined;
}

/** What Lo kept of the posts asked for. */
export type KeptBodies = Pick<RenderedBodies, 'description' | 'bodies'>;

/** The HTML GitHub renders for posts, for the posts someone is waiting on. */
export interface BodiesService {
  /**
   * The HTML of the posts `asked` for on view `id`'s pull request that an earlier read as the
   * view's account kept, while each still says what it did then, and of the description, what
   * {@link ahead} read. Nothing is asked of GitHub.
   */
  kept(id: string, asked: AskedPosts): Promise<KeptBodies>;
  /**
   * The HTML of the posts `asked` for on view `id`'s pull request, read as the view's account, 100
   * posts a request, each at the front of the account's queue, and kept for the next time. Throws
   * an `IpcError`: `missing` for no such view, `refused` for one that acts as nobody, has no
   * account yet, or shows a run of a stack's layers, and `failed` when GitHub couldn't be read.
   */
  read(id: string, asked: AskedPosts): Promise<RenderedBodies>;
  /**
   * Reads the HTML of view `id`'s description while the timeline that has its Markdown is on its
   * way, unless some was kept, for the first {@link kept} of it to give. It says nothing where it
   * can't: the read the window asks for does.
   */
  ahead(id: string): Promise<void>;
}

export const bodies = defineService<BodiesService>('comments.bodies');

/**
 * A write's turn on a pull request: its account, the pull request, and your pending review as read
 * after the last write's answer.
 */
export interface WriteTurn {
  readonly login: string;
  readonly pull: PullRef;
  /** Your pending review, or nothing when it couldn't be read. */
  readonly review: PendingReviewRead | undefined;
  /**
   * The comments Lo has added to your pending review since it started, by node ID: the ID each was
   * shown by until GitHub named it.
   */
  readonly made: ReadonlyMap<string, string>;
  /**
   * Sends `write` through the account's poller (`sendReview`), so the next write plans from your
   * pending review as read after its answer. `going` is called right before it goes, and nothing's
   * sent where that throws.
   */
  send(write: ReviewWrite, going?: () => void): Promise<Sent | ReviewWriteRefusal>;
}

/** How what a review pressed goes with stands, of what GitHub hadn't answered for by then. */
export interface GoesWith {
  /** How many comments, edits and deletes it still hasn't. */
  readonly left: number;
  /** The comments of those whose answer was lost, which are looked for on GitHub. */
  readonly checking: readonly string[];
  /** What keeps it from going as it was pressed: the comments that's so of, by the IDs it shows. */
  readonly not: Readonly<Record<NotWith, readonly string[]>>;
  /** What each of those comments has that isn't answered for, by its ID, but for one that's itself. */
  readonly changes: ReadonlyMap<string, Unsettled>;
}

/**
 * Why a review can't go as it was pressed: a comment it shows wasn't sent, or an edit of one wasn't
 * saved (`unsaved`), or nobody can say it went (`unconfirmed`); the delete of another didn't go
 * (`undeleted`); or, since it was pressed, you `deleted` one it shows, or `changed` it.
 */
export type NotWith = 'unsent' | 'unsaved' | 'undeleted' | 'unconfirmed' | 'deleted' | 'changed';

/** Each view's threads and your pending review, and the writes to its pull request. */
export interface ReviewsService {
  /** View `id`'s threads and your pending review as main last read them: nothing for one it doesn't follow. */
  current(id: string): { threads: ThreadsView | undefined; review: ReviewView | undefined };
  /**
   * Runs `write` as the next write to view `id`'s pull request, as its account, once the last one
   * has its answer, and `until` has settled, which it fails with: one write to a pull request goes
   * at a time, comments and reviews alike. Throws an `IpcError`: `missing` for no such view,
   * `refused` for one that acts as nobody or shows a run of a stack's layers.
   */
  inTurn<T>(
    id: string,
    write: (turn: WriteTurn) => Promise<T>,
    until?: Promise<unknown>,
  ): Promise<T>;
  /**
   * Follows what a review of `pull` that `login` presses now goes with, of what GitHub hasn't answered
   * for yet: the pending comments it shows by `ids` that are on their way, the edits of any, and the
   * deletes of others. `heard` hears each time that changes, or `login` deletes or edits one it shows,
   * until `stop`, and `now` is how it stands.
   */
  goesWith(
    login: string,
    pull: PullRef,
    ids: readonly string[],
    heard: (now: GoesWith) => void,
  ): { readonly now: GoesWith; readonly stop: () => void };
  /**
   * Whether a comment `login` pressed to go in their pending review of `pull` waits for a file in it
   * to upload: that review, on screen with it, isn't submitted without it.
   */
  uploading(login: string, pull: PullRef): boolean;
}

export const reviews = defineService<ReviewsService>('comments.reviews');

/** The submit dialog's summary, as main keeps it. */
export interface SummaryDraft {
  readonly text: string;
  /** When it was last saved, in milliseconds since the Unix epoch. */
  readonly savedAt: number;
  /** Whether it was saved before Lo started. */
  readonly restored: boolean;
  /**
   * The summary sent, from when Lo submits the review until GitHub answers, or, when the answer was
   * lost, until Lo knows whether it was submitted: it may be on GitHub.
   */
  readonly sent: string | null;
  /** When it was sent, while it's marked sent. */
  readonly sentAt: number | null;
}

/**
 * The submit dialog's summary on each pull request, for each account, kept on this computer as
 * comment boxes' drafts are, with the mark of a review sent.
 */
export interface DraftsService {
  /** `login`'s summary on `pull`, if there is one. */
  summary(login: string, pull: PullRef): SummaryDraft | undefined;
  /** Keeps `text` as the summary: blank text removes it, unless it's marked sent. */
  saveSummary(login: string, pull: PullRef, text: string): void;
  /**
   * View `view` is to save the summary, or submit it: says whether it may. One that has closed may
   * only while no other view has since.
   */
  writesSummary(login: string, pull: PullRef, view: string): boolean;
  /**
   * Marks the summary sent, `sent` the text sent, at `at`, even a blank one, so the mark outlasts
   * a restart; `null` settles it.
   */
  markSummarySent(login: string, pull: PullRef, sent: string | null, at: number): void;
  /**
   * GitHub has the review sent with the summary `sent`: the summary goes, but text typed since
   * stays. That holds until Lo quits though it can't be saved, which it throws: a Lo started again
   * finds it marked sent. `also` is saved with it, both or neither.
   */
  tookSummary(login: string, pull: PullRef, sent: string, also: () => void): void;
  /** Every summary marked sent, by its account and pull request, as after a restart. */
  markedSummaries(): { login: string; pull: PullRef; summary: SummaryDraft }[];
}

export const drafts = defineService<DraftsService>('comments.drafts');
