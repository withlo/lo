// The threads each review left comments in, as the timeline lists them under the review: a line for
// each, with where it is, what the review said there, and what came of it. They go in the order the
// left panel would list their files in, told by the files' names alone: the threads are read before
// the pull request's files are, and no line moves as those come or a push changes them.

import { lineRefText } from '@lo/review';
import { useEffect, useMemo } from 'react';

import { catchUpRevisions } from '../../revisions/window/shared.ts';
import { useTabState } from '../../tab/window/shared.ts';
import { orderByName, useOrderMode } from '../../tree/window/shared.ts';
import type { ThreadCommentRow, ThreadRow } from '../contract.ts';
import { excerptOf, useExcerpts } from './excerpts.ts';
import { byFile } from './list.ts';
import { lastMade } from './last.ts';
import type { RefOf } from './marks.ts';
import { catchUp, listed, useRefsIn } from './threads.ts';

/** A thread a review left a comment in, as its line in the timeline says it. */
export interface ReviewLine {
  /** The thread, by its ID. */
  readonly thread: string;
  /** What the review said there first, the comment its words are of, by its ID. */
  readonly comment: string;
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
  /** They put right the first ones GitHub gave, so no reply they add to those is new. */
  readonly amends?: boolean | undefined;
}

/** What a thread's lines are made from. */
interface LineOptions {
  /** The files a review's threads are in, by path, in the order they go. */
  readonly order: (paths: readonly string[]) => readonly string[];
  /** What each thread is on, as its line says it. */
  readonly on: RefOf;
  /** A comment's opening as one line of plain text, from its Markdown. */
  readonly excerpt: (markdown: string) => string;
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
 * order `order` gives its own files. A review that only replied in a thread has a line for it too,
 * with its reply's words.
 */
export function reviewLines(
  rows: readonly ThreadRow[],
  { order, on, excerpt }: LineOptions,
): Map<string, ReviewLine[]> {
  /** What each review said first in each of its threads. */
  const said = new Map<string, Map<ThreadRow, ThreadCommentRow>>();
  for (const row of rows) {
    for (const [review, comment] of firstsIn(row)) {
      const own = said.get(review);
      if (own) own.set(row, comment);
      else said.set(review, new Map([[row, comment]]));
    }
  }
  const lineOf = (review: string, row: ThreadRow, comment: ThreadCommentRow): ReviewLine => {
    const replies = answersTo(row, comment);
    return {
      thread: row.id,
      comment: comment.id,
      path: row.path,
      where: lineRefText(on(row), true),
      words: excerpt(comment.body),
      url: comment.url,
      own: row.comments.filter((each) => each.review === review).length,
      replies: replies.length,
      // GitHub shows a deleted account as "ghost".
      last: replies.length === 0 ? undefined : (replies.at(-1)?.author ?? 'ghost'),
      pending: row.comments.filter((each) => each.state === 'PENDING').length,
      resolved: row.resolved,
      outdated: row.outdated,
    };
  };
  const lines = new Map<string, ReviewLine[]>();
  for (const [review, own] of said) {
    const files = byFile([...own.keys()], order, on);
    lines.set(
      review,
      files.flatMap((file) => file.rows.map((row) => lineOf(review, row, own.get(row)!))),
    );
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
};

/** What each view's timeline last listed: it asks each time it comes on screen. */
const listedLast = lastMade<ReviewThreads>();

/**
 * The threads view `view`'s reviews left comments in, again as they change. They're those the
 * threads panel would list, once their openings are read, so a line comes with its words.
 */
export function useReviewThreads(view: string): ReviewThreads {
  const threads = useTabState(listed, view);
  const mode = useOrderMode();
  const on = useRefsIn(view);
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
  // `read` says when the openings are to be read again.
  return listedLast(view, [threads, mode, on, read], () => {
    if (threads === undefined || threads.status === 'loading')
      return { status: 'reading', ...NONE };
    if (threads.status === 'failed') return { status: 'failed', ...NONE };
    return {
      status: threads.missing > 0 ? 'partly' : 'ready',
      lines: reviewLines(threads.threads, {
        order: (paths) => orderByName(paths, mode),
        on,
        excerpt: excerptOf,
      }),
      replies: repliesIn(threads.threads),
      amends: threads.amends,
    };
  });
}
