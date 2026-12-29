// The timeline feature in the window: each pull request's tab's timeline, the third of its middle
// views, read as the tab comes on screen, its keys, and its rows' menu: `c` comments on the pull
// request in the box at its end, `i` and `dd` edit and delete your comments there, and in the
// threads under its reviews, where `r` replies and `x` resolves.

import { handlers, type RowTarget } from '@lo/ui/commands';
import { createElement } from 'react';

import { refuse } from '../../../window/commands/notices.tsx';
import type { WindowFeature } from '../../../window/features.ts';
import { defineView } from '../../../window/slots.tsx';
import {
  deleteInThread,
  deletePullComment,
  editInThread,
  editPullComment,
  focusCommentBox,
  onCommentWritten,
  readTimelineOnScreen,
  replyInThread,
  takeBack,
  whyNotChangeIn,
} from '../../comments/window/shared.ts';
import { onReviewTaken, readReviewsListed } from '../../review/window/shared.ts';
import {
  copy,
  middle,
  namedIn,
  onViewsShown,
  showingMiddle,
  stillChoosing,
  type PullTab,
} from '../../tab/window/shared.ts';
import keys from '../keys.ts';
import {
  compare,
  comparedBy,
  enterName,
  enterRow,
  hasCode,
  linkOf,
  move,
  movePage,
  nextLink,
  nextNew,
  onLine,
  onRow,
  onScreen,
  openOnGithub,
  READING,
  revealHidden,
  resolveLine,
  resolvedAt,
  ringOpened,
  stillHidden,
  stopWithFocus,
  threadIn,
  toggleName,
  toggleRow,
  whyNoLink,
  whyNotEnter,
  whyNotExpand,
} from './actions.ts';
import { pullComment } from './holding.ts';
import { main, revisions } from './main.ts';
import type { Row } from './rows.ts';
import { beforeOf } from './sent.ts';
import {
  claim,
  newsIn,
  readTimeline,
  reviewsListed,
  shownTimelines,
  takeRevisions,
  takeSidebar,
  takeTimeline,
} from './store.ts';
import { TIMELINE_VIEW, TimelineMiddle } from './TimelineView.tsx';
import { changeTarget, loginOf } from './yours.ts';

/** Whether there's a timeline on screen, its rows read or not, or why not. */
function timelineShown(): true | string {
  const timeline = onScreen();
  return typeof timeline === 'string' ? timeline : true;
}

/** Whether there's a timeline on screen with rows for a key to act on, or why not. */
function timelineNow(): true | string {
  const timeline = onScreen();
  if (typeof timeline === 'string') return timeline;
  return timeline.rows.length === 0 ? READING : true;
}

/** Whether something has come to the timeline on screen that the reader hasn't seen, or why not. */
function newsNow(): true | string {
  const timeline = onScreen();
  if (typeof timeline === 'string') return timeline;
  return newsIn(timeline.tab.id) ? true : 'No new events';
}

/** `i` or `dd` on `row` of tab `tab`'s timeline: your comment it is, or why it can't be changed. */
function yourCommentIn(tab: PullTab, row: Row, change: 'edit' | 'delete') {
  return changeTarget(row, stillHidden(tab.id, row), loginOf(tab.id), change);
}

/** Whether `row` is a comment of yours, or has an edit, that goes once a file in it has uploaded. */
function awaitsFile(row: Row): boolean {
  return (row.kind === 'sent' || row.kind === 'comment') && row.going?.uploading === true;
}

/**
 * Why `change` can't be made to `row` of tab `tab`'s timeline, your comment there or, on a line under
 * a review, the one its words are of: nothing when it can.
 */
function whyNot(tab: PullTab, row: Row, change: 'edit' | 'delete'): string | undefined {
  if (row.kind === 'thread') {
    const line = threadIn(row);
    if (typeof line === 'string') return line;
    return whyNotChangeIn(tab.id, line.thread, line.comment, change);
  }
  const comment = yourCommentIn(tab, row, change);
  return typeof comment === 'string' ? comment : undefined;
}

/** Show in diff, on a review with comments, or a thread of its. */
const inDiff = onRow((row) => (hasCode(row) ? undefined : 'No comments from this event'), enterRow);

/** `⏎` on a row, which is Show in diff on those. */
const entered = onRow(whyNotEnter, (row, timeline) => {
  enterRow(row, timeline);
  ringOpened(row, timeline);
});

/**
 * Show in diff, and `⏎` on the timeline: on a link or button in a row that has focus, the key is
 * the link's or button's own, as it is anywhere.
 */
const shownInDiff = {
  run: async (target: RowTarget) => {
    const stop = stopWithFocus();
    if (stop) stop.click();
    else await entered.run(target);
  },
  enabled: (target: RowTarget) => stopWithFocus() !== undefined || entered.enabled(target),
  listed: inDiff.listed,
  labelled: enterName,
};

export default {
  commands: handlers(keys, {
    show: showingMiddle(TIMELINE_VIEW),
    down: { run: () => move(1), enabled: timelineNow },
    up: { run: () => move(-1), enabled: timelineNow },
    top: { run: () => movePage('top'), enabled: timelineNow },
    bottom: { run: () => movePage('bottom'), enabled: timelineNow },
    pageDown: { run: () => movePage('pageDown'), enabled: timelineNow },
    pageUp: { run: () => movePage('pageUp'), enabled: timelineNow },
    nextNew: { run: nextNew, enabled: newsNow },
    nextLink: { run: () => nextLink(1), enabled: timelineNow },
    previousLink: { run: () => nextLink(-1), enabled: timelineNow },
    comment: {
      run: () => {
        const timeline = onScreen();
        if (typeof timeline !== 'string') focusCommentBox(timeline.tab);
      },
      enabled: timelineShown,
    },
    editComment: onRow(
      (row, { tab }) => (awaitsFile(row) ? undefined : whyNot(tab, row, 'edit')),
      async (row, { tab }) => {
        if (row.kind === 'thread') {
          if (row.line) await editInThread(tab, row.line.thread, row.line.comment);
          return;
        }
        // Nothing of it has gone yet: it's back in its box.
        if (takeBack(tab.id, row.kind === 'comment' ? row.id : row.key)) return;
        const comment = yourCommentIn(tab, row, 'edit');
        // It went as its file came in, just now: it says so, as a thread's comment does.
        if (typeof comment === 'string') refuse(comment);
        else await editPullComment(tab, comment);
      },
    ),
    deleteComment: onRow(
      (row, { tab }) => whyNot(tab, row, 'delete'),
      (row, { tab }) => {
        if (row.kind === 'thread') {
          if (row.line) deleteInThread(tab, row.line.thread, row.line.comment);
          return;
        }
        const comment = yourCommentIn(tab, row, 'delete');
        if (typeof comment !== 'string') deletePullComment(tab, comment);
      },
    ),
    showComment: onRow(
      (row, { tab }) =>
        stillHidden(tab.id, row) ? undefined : 'This event isn’t a hidden comment',
      (row, timeline) => revealHidden(timeline, row.key),
    ),
    showInDiff: shownInDiff,
    reply: onLine(
      () => undefined,
      ({ thread }, tab) => replyInThread(tab, thread),
    ),
    resolveThread: {
      ...resolveLine,
      // While it can't be asked for, as while it's at work, its menu says why.
      listed: (target: RowTarget) => resolvedAt(target) !== undefined,
      named: (target: RowTarget) => (resolvedAt(target) ? 'Unresolve' : undefined),
      labelled: (target: RowTarget) => (resolvedAt(target) ? 'Unresolve thread' : undefined),
    },
    expand: {
      ...onRow(whyNotExpand, (row, timeline) => {
        toggleRow(timeline, row);
        ringOpened(row, timeline);
      }),
      named: toggleName,
      labelled: toggleName,
    },
    compare: onRow(
      (row) => (comparedBy(row) ? undefined : 'Nothing to compare on this event'),
      (row, { tab }) => {
        const pair = comparedBy(row);
        if (pair) compare(tab.id, pair.from, pair.to);
      },
    ),
    openOnGithub: onRow(
      () => undefined,
      (row, { tab }) => openOnGithub(tab, row),
    ),
    copyLink: onRow(whyNoLink, (row, { tab }) => copy(linkOf(tab, row), 'link')),
  }),
  views: [
    // The third middle view, after the overview (10), the diff (20) and the whole file (25).
    defineView(middle, {
      id: TIMELINE_VIEW,
      order: 30,
      label: 'Timeline',
      command: 'timeline.show',
      kind: 'reading',
      render: ({ tab, shown }) => createElement(TimelineMiddle, { tab, shown }),
    }),
  ],
  start() {
    main().subscribe('timeline', takeTimeline);
    // Whatever a tab opens on, its timeline is read as it comes on screen. The reader waits on it
    // where it's shown, or may be about to be, in place of an overview there isn't.
    onViewsShown((id, views) => {
      const pull = namedIn(id);
      if (!pull) return;
      const waited = views.includes(TIMELINE_VIEW) || stillChoosing(id);
      readTimeline({ kind: 'pull', id, ...pull }, waited);
    });
    // What the reader's own write changed shows at once, as it comes.
    onCommentWritten(claim);
    onReviewTaken((view, review) => claim(view, { kind: 'reviewed', review }));
    // What the timeline on screen holds as a comment is sent from its box, or edited there, tells
    // what GitHub shows of that from what it did before.
    readTimelineOnScreen({
      before(view, text) {
        const shown = shownTimelines.get(view)?.timeline;
        const login = loginOf(view);
        return shown && login !== undefined ? beforeOf(shown, text, login) : undefined;
      },
      text(view, comment) {
        const shown = shownTimelines.get(view)?.timeline;
        return shown ? pullComment(shown, comment)?.body : undefined;
      },
    });
    // A review the reader submits is told from those by what the timeline had before it.
    readReviewsListed(reviewsListed);
    main().subscribe('sidebar', takeSidebar);
    revisions().subscribe('comparison', takeRevisions);
  },
} satisfies WindowFeature;
