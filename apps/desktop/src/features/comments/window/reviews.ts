// The threads each review left comments in, as the timeline lists them under the review: a line for
// each, in the left panel's order of files, with where it is, what the review said there, and what
// came of it.

import { lineRefText } from '@lo/review';
import { useEffect, useMemo } from 'react';

import { catchUpRevisions, revisionLabel, useRevisions } from '../../revisions/window/shared.ts';
import { useTabState } from '../../tab/window/shared.ts';
import { useFileOrder, useFilesListed } from '../../tree/window/shared.ts';
import type { ThreadCommentRow, ThreadRow } from '../contract.ts';
import { acting, resolvedNow, unshown } from './acts.ts';
import { excerptOf, useExcerpts } from './excerpts.ts';
import { byFile } from './list.ts';
import { refOf, type RevisionLabel } from './marks.ts';
import { catchUp, listed } from './threads.ts';

/** A thread a review left a comment in, as its line in the timeline says it. */
export interface ReviewLine {
  /** The thread, by its ID. */
  readonly thread: string;
  readonly path: string;
  /** Where it is in its file: "line 41", "lines 60–72", "line 9 · r2", "file". */
  readonly where: string;
  /** The opening of what the review said there, as plain text: none until it's read. */
  readonly words: string;
  /** The page of what the review said there. */
  readonly url: string;
  /** How many of the thread's comments are the review's. */
  readonly own: number;
  /**
   * How many comments came once someone else answered what the review said there, and who wrote the
   * last of them.
   */
  readonly replies: number;
  readonly last: string | undefined;
  /** How many of its comments are yours, not yet sent. */
  readonly pending: number;
  readonly resolved: boolean;
  readonly outdated: boolean;
}

/** A comment that came after a thread's first. */
export interface Reply {
  readonly id: string;
  readonly author: string | null;
  /** The review it came with, by its ID. */
  readonly review: string | null;
}

/** The threads of a view's reviews, by each review's ID, and where the read of them is. */
export interface ReviewThreads {
  /** `partly` when GitHub left some comments out, so a review's lines can be fewer than it left. */
  readonly status: 'reading' | 'ready' | 'partly' | 'failed';
  readonly lines: ReadonlyMap<string, readonly ReviewLine[]>;
  /** Each thread's replies, by the thread's ID, in the order they came. */
  readonly replies: ReadonlyMap<string, readonly Reply[]>;
  /** Whether the lines are in the files' order: they go by path until the files are known. */
  readonly ordered: boolean;
  /** They put right the first ones GitHub gave, so no reply they add to those is new. */
  readonly amends?: boolean | undefined;
}

/** What a thread's lines are made from. */
interface LineOptions {
  /** The files, by path, in the order the left panel lists them. */
  readonly order: readonly string[];
  readonly label: RevisionLabel;
  /** A comment's opening as one line of plain text, from its Markdown. */
  readonly excerpt: (markdown: string) => string;
  /** Whether a thread shows as resolved. */
  readonly resolved: (row: ThreadRow) => boolean;
}

/** Each review's first comment in thread `row`, by the review's ID. */
function firstsIn(row: ThreadRow): Map<string, ThreadCommentRow> {
  const firsts = new Map<string, ThreadCommentRow>();
  for (const comment of row.comments) {
    if (comment.review !== null && !firsts.has(comment.review)) {
      firsts.set(comment.review, comment);
    }
  }
  return firsts;
}

/**
 * What came of `comment` in its thread `row`, from the first of what someone else wrote after it: its
 * author going on before that answers nobody.
 */
function answersTo(row: ThreadRow, comment: ThreadCommentRow): readonly ThreadCommentRow[] {
  const after = row.comments.slice(row.comments.indexOf(comment) + 1);
  const first = after.findIndex((each) => each.author !== comment.author);
  return first < 0 ? [] : after.slice(first);
}

/**
 * The line of each of `rows` under each review with a comment in it, by the review's ID, in the
 * files' order. A review that only replied in a thread has a line for it too, with its reply's
 * words.
 */
export function reviewLines(
  rows: readonly ThreadRow[],
  { order, label, excerpt, resolved }: LineOptions,
): Map<string, ReviewLine[]> {
  const lines = new Map<string, ReviewLine[]>();
  for (const row of byFile(rows, order).flatMap((file) => file.rows)) {
    for (const [review, comment] of firstsIn(row)) {
      const replies = answersTo(row, comment);
      const line: ReviewLine = {
        thread: row.id,
        path: row.path,
        where: lineRefText(refOf(row, label), true),
        words: excerpt(comment.body),
        url: comment.url,
        own: row.comments.filter((each) => each.review === review).length,
        replies: replies.length,
        // GitHub shows a deleted account as "ghost".
        last: replies.length === 0 ? undefined : (replies.at(-1)?.author ?? 'ghost'),
        pending: row.comments.filter((each) => each.state === 'PENDING').length,
        resolved: resolved(row),
        outdated: row.outdated,
      };
      const others = lines.get(review);
      if (others) others.push(line);
      else lines.set(review, [line]);
    }
  }
  return lines;
}

/** The replies in each of `rows`, by the thread's ID. */
function repliesIn(rows: readonly ThreadRow[]): Map<string, Reply[]> {
  return new Map(
    rows.map((row) => [
      row.id,
      row.comments.slice(1).map(({ id, author, review }) => ({ id, author, review })),
    ]),
  );
}

/** What's known of a view's threads before they're read: nothing. */
const NONE: Omit<ReviewThreads, 'status'> = {
  lines: new Map(),
  replies: new Map(),
  ordered: false,
};

/**
 * The threads view `view`'s reviews left comments in, again as they change. They're those the
 * threads panel would list, once their openings are read, so a line comes with its words.
 */
export function useReviewThreads(view: string): ReviewThreads {
  const threads = useTabState(listed, view);
  const order = useFileOrder(view);
  const ordered = useFilesListed(view);
  const revisions = useRevisions(view);
  // What a change the reader asked of a thread makes of it.
  const changes = useTabState(acting, view);
  const kept = useTabState(unshown, view);
  useEffect(() => {
    // Main said nothing of them yet, as for a view just opened on its timeline.
    if (listed.get(view) === undefined) catchUp(view);
    catchUpRevisions(view);
  }, [view]);
  // The openings of first comments are read as threads come: these are what reviews replied.
  const bodies = useMemo(
    () => (threads?.threads ?? []).flatMap((row) => [...firstsIn(row).values()].map((c) => c.body)),
    [threads],
  );
  const read = useExcerpts(bodies);
  return useMemo<ReviewThreads>(() => {
    if (threads === undefined || threads.status === 'loading')
      return { status: 'reading', ...NONE };
    if (threads.status === 'failed') return { status: 'failed', ...NONE };
    return {
      status: threads.missing > 0 ? 'partly' : 'ready',
      lines: reviewLines(threads.threads, {
        order,
        label: (head) => revisionLabel(revisions, head),
        excerpt: excerptOf,
        resolved: (row) => resolvedNow(view, row),
      }),
      replies: repliesIn(threads.threads),
      ordered,
      amends: threads.amends,
    };
    // `read`, `changes` and `kept` say when what they stand for is to be read again.
  }, [view, threads, order, ordered, revisions, read, changes, kept]);
}
