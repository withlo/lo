// What the comments share with other features' window code: a post's text, as threads and the
// timeline draw it, from GitHub's rendering of it once main has read that; a comment box's preview
// and attached files, for a box outside the diff, such as the submit dialog's summary; and writing
// on a pull request itself, for its timeline: the box at the timeline's end, editing and deleting
// your comments there, and what your own writes there changed, which the timeline shows at once;
// the threads its reviews left comments in, as the timeline lists them, and what's asked of one
// there: showing it in the diff, replying, resolving, and editing or deleting your comment in it;
// choosing Vim keys and how threads show in code, for the welcome; and the comment on a file a
// refused line offers, for a key that would take its `⏎`.

import type { CommentGoing } from '@lo/ui';
import { createElement, type ReactNode, useMemo } from 'react';

import { choiceOf } from '../../settings/window/shared.ts';
import { type PullTab, useTabState } from '../../tab/window/shared.ts';
import { threads } from '../settings.ts';
import {
  Dropzone as DropzoneOf,
  UploadRows as UploadRowsOf,
  useUploads as uploadsOf,
} from './Attached.tsx';
import type { BoxUploads } from './Attached.tsx';
import { acting, isBack, underWay } from './asked.ts';
import {
  aheadBoxes,
  aheadOfRows,
  boxFocused,
  boxOpen,
  leavingFrom as leaving,
  missed,
  showDraft,
  takeBack as takeBackBox,
  takeOffer,
  unsentAmong,
} from './boxes.ts';
import { boxKeys as keysOf, type BoxKey } from './boxkeys.ts';
import {
  editOnPull,
  focusPullBox,
  type PullComment,
  pullChangeRefusal,
  removeOnPull,
} from './conversation.ts';
import type { PostRef } from './bodies.ts';
import {
  atWork,
  edit,
  remove,
  reply,
  resolveThread as resolveIt,
  showActed,
  type ThreadKeyTarget,
  whyNotOn,
} from './acts.ts';
import { main } from './main.ts';
import type { RefOf } from './marks.ts';
import {
  enterThread,
  goToUnresolved as goToNextUnresolved,
  threadIn,
  unresolvedOf,
} from './panel.ts';
import { type ReviewThreads, useReviewThreads as reviewThreadsOf } from './reviews.ts';
import { Post as PostText, type PostProps, type PostPull } from './Post.tsx';
import { Preview as PreviewText, type PreviewProps } from './Preview.tsx';
import {
  PullBox,
  type PullBoxProps,
  PullEdit,
  type PullEditProps,
  PullNote,
  type PullNoteProps,
  useEditingOnPull,
} from './TimelineBox.tsx';
import {
  attachFiles as attach,
  draggingOver as dragging,
  endUploads as end,
  isUploading as filesComing,
  leaveUploads as leave,
  takeUploads as take,
  pickFiles as pick,
  takeAddresses as addresses,
  uploadsIn as placeholdersIn,
  type Attachable,
} from './uploads.ts';
import { chooseVimKeys as chooseVim } from './vim.ts';
import { onPull, type OnPull, type OnScreen, readOnScreenWith, settleOnPull } from './onpull.ts';
import type { ReviewView, ThreadRow } from '../contract.ts';
import { isGoing, outbox, reviewWaits } from './outbox.ts';
import { readyPosts as ready } from './store.ts';
import { posting, type Submitted, waitsSince } from './posting.ts';
import { goesNow, type ReviewNow } from './reviewing.ts';
import { held, layPosting, onReview, pendingOf, threadOfReview, useRefsIn } from './threads.ts';
import { onPullWrite, type PullWrite } from './written.ts';

export type { PostRef } from './bodies.ts';
export type { BoxKey } from './boxkeys.ts';
export type { PullComment } from './conversation.ts';
export type { RefOf } from './marks.ts';
export type { PostProps, PostPull } from './Post.tsx';
export type { PreviewProps } from './Preview.tsx';
export type { Attachable, Saved } from './uploads.ts';
export type { BoxUploads } from './Attached.tsx';
export type { PullBoxProps, PullEditProps, PullNoteProps } from './TimelineBox.tsx';
export type { PullWrite } from './written.ts';
export type { ReviewNow } from './reviewing.ts';
export type { Reply, ReviewLine, ReviewThreads } from './reviews.ts';
export type { OnPull, SentBefore } from './onpull.ts';

/**
 * The review thread review `review`'s first comment is in, by the review's ID, or the one it was
 * counted under until GitHub gave it its own, in pull request's tab `tab`, among the threads main has
 * sent. None while the threads aren't read, or when none of their comments came with it.
 */
export function firstThreadOf(tab: string, review: string): string | undefined {
  return threadOfReview(held.get(tab).threads?.threads ?? [], review);
}

/**
 * The threads each of view `view`'s reviews left comments in, as lines the timeline lists under the
 * review, again as they change.
 */
export function useReviewThreads(view: string): ReviewThreads {
  return reviewThreadsOf(view);
}

/**
 * Reads view `view`'s threads again, once the last read of them failed or left some comments out.
 * It settles once they're read, or can't be.
 */
export function rereadThreads(view: string): Promise<void> {
  return main().reread({ id: view });
}

/**
 * Shows thread `thread` of tab `tab` in the diff, as following a link to code does: a jump, with
 * focus in the code, in the diff of the revision it's on where the one on screen doesn't show it.
 * From a list beside the code, focus `stays` there, as it does in the threads panel.
 */
export function goToThread(tab: PullTab, thread: string, stays?: boolean): void {
  enterThread(tab, thread, stays);
}

/**
 * How many of view `view`'s threads aren't resolved, yours not yet sent among them: none known until
 * they're read.
 */
export function unresolvedIn(view: string): number | undefined {
  return unresolvedOf(held.get(view).threads);
}

/**
 * Goes to the next unresolved thread of tab `tab`'s, whatever the threads panel lists: as `next` has
 * `]t` do from the diff on screen, saying whether it may be waiting at a file's header for its lines,
 * or from another view, to the first.
 */
export function goToUnresolved(tab: PullTab, next: () => boolean): void {
  goToNextUnresolved(tab, next);
}

/**
 * Resolves thread `thread` of tab `tab`, or unresolves it, as `resolved` says and as `x` on it does
 * anywhere: nothing when it's that already, as when someone else just did it. Says why in a notice
 * when it can't.
 */
export async function resolveThread(
  tab: PullTab,
  thread: string,
  resolved: boolean,
): Promise<void> {
  const row = threadIn(held.get(tab.id).threads, thread);
  if (typeof row === 'string' || row.resolved === resolved) return;
  await resolveIt(tab, row);
}

/** Thread `thread`'s row in the timeline, as an act takes it, with the `comment` its words are of. */
function rowOf(thread: string, comment?: string): ThreadKeyTarget {
  return { kind: 'thread', thread, row: true, comment };
}

/**
 * Opens a reply box in thread `thread` of tab `tab`, as `r` on it does anywhere, in the diff, which
 * shows the thread first. Says why in a notice when it can't.
 */
export function replyInThread(tab: PullTab, thread: string): void {
  reply(tab, rowOf(thread));
}

/**
 * Opens a box that edits your comment `comment` in thread `thread` of tab `tab`, as `i` does, in the
 * diff, which shows the thread first.
 */
export function editInThread(tab: PullTab, thread: string, comment: string): Promise<void> {
  return edit(tab, rowOf(thread), comment);
}

/** Asks before deleting your comment `comment` in thread `thread`, and deletes it, as `dd` does. */
export function deleteInThread(tab: PullTab, thread: string, comment: string): void {
  remove(tab, rowOf(thread), comment);
}

/**
 * Why `change` can't be made now to comment `comment` in thread `thread` of view `view`: it isn't
 * yours, it's gone, or, for a delete, what was asked of the thread is still at work. Nothing when it
 * can.
 */
export function whyNotChangeIn(
  view: string,
  thread: string,
  comment: string,
  change: 'edit' | 'delete',
): string | undefined {
  const busy = change === 'delete' ? whyNotNow(view, thread) : undefined;
  return busy ?? whyNotOn(view, rowOf(thread, comment), change);
}

/**
 * Why nothing can be asked of thread `thread` of view `view` now: it's gone, or what was asked of it
 * is still at work, which it says: "Resolving…". Nothing when something can.
 */
export function whyNotNow(view: string, thread: string): string | undefined {
  const row = threadIn(held.get(view).threads, thread);
  return typeof row === 'string' ? row : atWork(view, thread);
}

/**
 * View `view`'s review threads as main last sent them, with the comments sent from here that main's
 * don't hold yet, again as they change: none before.
 */
export function useThreads(view: string): readonly ThreadRow[] {
  return useTabState(held, view, (now) => now.threads?.threads) ?? NO_THREADS;
}

/** View `view`'s threads now, as {@link useThreads} has them. */
export function threadsOf(view: string): readonly ThreadRow[] {
  return held.get(view).threads?.threads ?? NO_THREADS;
}

const NO_THREADS: readonly ThreadRow[] = [];

/**
 * What each of view `view`'s threads is on, as the threads panel says it: its lines as the diff on
 * screen numbers them, and otherwise as GitHub does. Again as that changes.
 */
export function useThreadRefs(view: string): RefOf {
  return useRefsIn(view);
}

/**
 * The node IDs of `login`'s pending comments in view `view`'s threads: what goes with a review
 * submitted from what's on screen ({@link reviewNow}).
 */
export function pendingIn(view: string, login: string): string[] {
  return pendingOf(reviewNow(view).threads, login);
}

/** What goes with a review submitted from view `view` now. */
export function reviewNow(view: string): ReviewNow {
  return goesNow(threadsOf(view), acting.get(view), outbox.get(view), missed.get(view));
}

/** {@link reviewNow}, again as it changes. */
export function useReviewNow(view: string): ReviewNow {
  const rows = useThreads(view);
  const acts = useTabState(acting, view);
  const going = useTabState(outbox, view);
  const left = useTabState(missed, view);
  return useMemo(() => goesNow(rows, acts, going, left), [rows, acts, going, left]);
}

/**
 * What shows the first of view `view`'s comments `ids`, by the IDs a review showed them by, that the
 * review didn't go for: its box, open again with its text, or its card, as where its delete didn't
 * go. Nothing where there's none left, as once each was sent again, or discarded.
 */
export function showing(view: string, ids: readonly string[]): (() => void) | undefined {
  const box = unsentAmong(view, ids);
  if (box) return () => showDraft(box);
  const row = threadsOf(view).find(({ comments }) => comments.some(({ id }) => ids.includes(id)));
  return row && (() => showActed(view, row.id));
}

/**
 * Tells `listener` of your pending review on each view as it changes, until the returned function:
 * as main last read it, with the comments you sent into it from here counted from the press.
 */
export function onPendingReview(listener: (review: ReviewView) => void): () => void {
  return onReview(listener);
}

/**
 * Your pending review on view `view`, which you submitted, stands as `sent`: the comments it had at
 * the press are posted from then on, and it's counted no more, unless nobody knows whether it went.
 * With nothing, it didn't: its comments are pending again, as they are on GitHub.
 */
export function submitPending(view: string, sent: Submitted | undefined): void {
  layPosting(view, sent);
}

/** Whether `id` is what a pending review is counted under until GitHub names it. */
export function isUnnamed(id: string): boolean {
  return isGoing(id);
}

/**
 * What handing main a comment just sent from view `view` waits for, or nothing, as it mostly is: a
 * review sent after it waits for it too, so it goes with the comment, not ahead of it.
 */
export function leavingFrom(view: string): Promise<unknown> | undefined {
  return leaving(view);
}

/**
 * Whether the reader has a comment box open in view `view`, in its diff or under a code block, which
 * another revision on screen would shut, or written in ahead of the diff, which would then have no
 * place to go. The box at the timeline's end doesn't count.
 */
export function writingIn(view: string): boolean {
  return boxOpen(view) || aheadBoxes.get(view) !== undefined;
}

/** Whether focus is in a comment box of view `view`, its text or a button of it. */
export function typingIn(view: string): boolean {
  return boxFocused(view);
}

/**
 * A post's text, drawn as GitHub draws it, from its HTML, which the post asks main for as it comes
 * on screen or near it, as the view's account, and from its Markdown until then. A post whose
 * Markdown holds an HTML tag shows three skeleton lines until then instead, unless the window sent
 * or saved its text, or no HTML is coming. Main keeps the HTML it reads, for the next time. Links
 * open through main.
 */
export function Post(props: PostProps): ReactNode {
  return createElement(PostText, props);
}

/**
 * Makes ready the `posts` view `view` opens on, on pull request `pull`, so each draws in its first
 * frame as it will stay: those main kept GitHub's rendering of, and those that need none. It settles
 * within a tenth of a second, whatever isn't ready.
 */
export function readyPosts(
  view: string,
  pull: PostPull,
  posts: readonly { readonly post: PostRef; readonly markdown: string }[],
): Promise<void> {
  return ready(view, pull, posts);
}

/**
 * A comment box's text as GitHub would render it, for its preview: made in the background, with
 * the pull request's repository as what references refer to, and as plain text until it's made.
 */
export function Preview(props: PreviewProps): ReactNode {
  return createElement(PreviewText, props);
}

/**
 * One of a comment box's own keys, as this system shows it, read from the declaration of the keys
 * its editor handles itself: for a frame that shows them.
 */
export function boxKeys(name: BoxKey): string[] {
  return keysOf(name);
}

/**
 * Attaches `files`, dropped on comment box `box` or pasted into it: each a placeholder at its
 * cursor at once, which becomes the Markdown that shows it once main has uploaded it.
 */
export function attachFiles(box: Attachable, files: readonly File[]): void {
  attach(box, files);
}

/** "Attach" (`⌘⇧A`) in comment box `box`: picks files with the system's picker, and attaches them. */
export function pickFiles(box: Attachable): void {
  pick(box);
}

/** Files are dragged over comment box `box`: how many, or 0 once they're dropped or leave. */
export function draggingOver(box: Attachable, count: number): void {
  dragging(box, count);
}

/** Whether a file is still on its way into comment box `box`, which what it's in waits for. */
export function isUploading(box: Attachable): boolean {
  return filesComing(box);
}

/** Whether `text` holds a file's placeholder, which goes as the file is in, or didn't attach. */
export function uploadsIn(text: string): boolean {
  return placeholdersIn(text);
}

/**
 * Gives up every file still on its way into comment box `box`, and forgets them all, as what it's
 * in is sent or discarded.
 */
export function endUploads(box: Attachable): void {
  end(box);
}

/**
 * Comment box `box` goes, its draft kept, as its tab closes: its files still on their way in go on
 * into the draft, or the box it opens in next ({@link takeUploads}).
 */
export function leaveUploads(box: Attachable): void {
  leave(box);
}

/** Comment box `box` opened with a draft another left: that one's files are this one's now. */
export function takeUploads(box: Attachable): void {
  take(box);
}

/**
 * While `box`'s view takes no uploads, an image's `https` address pasted or dropped into it goes in
 * as an image. Listens on `frame`, the box's element; returns what stops it.
 */
export function takeAddresses(frame: HTMLElement, box: Attachable): () => void {
  return addresses(frame, box);
}

/**
 * What comment box `box`'s frame shows of its files, while its text is `text`: notes, "Attach" with
 * `keys`, and why it isn't sent yet for them.
 */
export function useUploads(box: Attachable, keys: readonly string[], text: string): BoxUploads {
  return uploadsOf(box, keys, text);
}

/** Each file attached to comment box `box`, uploading or uploaded, with "Cancel" or "Insert". */
export function UploadRows(props: { box: Attachable }): ReactNode {
  return createElement(UploadRowsOf, props);
}

/** How many files would be attached, while they're dragged over comment box `box`. */
export function Dropzone(props: { box: Attachable }): ReactNode {
  return createElement(DropzoneOf, props);
}

/**
 * The box at the end of a pull request's timeline, which comments on the pull request itself as
 * the tab's account: its draft kept as every comment box's is, and posted at once with `⌘⏎`, as it
 * joins no review.
 */
export function PullCommentBox(props: PullBoxProps): ReactNode {
  return createElement(PullBox, props);
}

/** The box that edits your comment on the pull request, in its card, while it's open. */
export function PullCommentEdit(props: PullEditProps): ReactNode {
  return createElement(PullEdit, props);
}

/** What your comment's card says while its delete's answer was lost, if anything. */
export function PullCommentNote(props: PullNoteProps): ReactNode {
  return createElement(PullNote, props);
}

/** The comments on a view's pull request whose edit boxes are open, by their node IDs. */
export function useEditsOnPull(view: string): ReadonlySet<string> {
  return useEditingOnPull(view);
}

/**
 * Why the tab's account can't edit or delete `comment`, in Lo's words: nothing when it's theirs and
 * GitHub lets them.
 */
export function whyNotChange(
  comment: PullComment,
  login: string | undefined,
  change: 'edit' | 'delete',
): string | undefined {
  return pullChangeRefusal(comment, login, change);
}

/**
 * Takes back your comment `id`, as view `view`'s timeline draws it, or your edit of it, that waits
 * for a file to upload: nothing of it has gone, and its box is open again. Says whether there was one.
 */
export function takeBack(view: string, id: string): boolean {
  return takeBackBox(view, id);
}

/** Whether a comment sent into view `view`'s pending review waits for a file in it to upload. */
export function reviewUploading(view: string): boolean {
  return reviewWaits(outbox.get(view));
}

/** {@link reviewUploading}, again as it changes. */
export function useReviewUploading(view: string): boolean {
  return useTabState(outbox, view, reviewWaits);
}

/** Opens a box with your comment's text, in its card, to edit it, as `i` does. */
export function editPullComment(tab: PullTab, comment: PullComment): Promise<void> {
  return editOnPull(tab, comment);
}

/** Asks before deleting your comment, and deletes it once you say so, as `dd` does. */
export function deletePullComment(tab: PullTab, comment: PullComment): void {
  removeOnPull(tab, comment);
}

/**
 * `⏎` just after a line refused a comment, as the toast offers it, for a feature whose own `⏎` on
 * the line would take the key first: a comment on the file instead. Says whether there was one.
 */
export function takeFileOffer(tab: PullTab): boolean {
  return takeOffer(tab);
}

/**
 * Puts focus in the box at the end of the tab's timeline, as `c` there does: before its rows are
 * read too, where {@link useBoxAhead} then says to draw it without them.
 */
export function focusCommentBox(tab: PullTab): void {
  focusPullBox(tab);
}

/** Whether view `view`'s timeline draws the box at its end before it has read its rows. */
export function useBoxAhead(view: string): boolean {
  return useTabState(aheadOfRows, view);
}

/**
 * The comments the reader sent from the box at the end of view `view`'s timeline, and the edits of
 * their comments there, that the timeline on screen doesn't show yet: from the moment each is sent
 * until it says it does ({@link settleSent}), or one GitHub took has waited five minutes.
 */
export function useSentOnPull(view: string): readonly OnPull[] {
  return useTabState(onPull, view);
}

/**
 * When the review submitted from view `view` was, by this computer's clock, while it waits for a
 * comment in it: what's sent since goes after it.
 */
export function useReviewWaits(view: string): number | undefined {
  return useTabState(posting, view, waitsSince);
}

const NONE_DELETED: ReadonlyMap<string, undefined> = new Map();

/**
 * The reader's comments on view `view`'s pull request itself that they deleted, by their node IDs,
 * from the press: gone from its timeline, unless GitHub refuses one, or it isn't known that it went.
 * One that a look found still there while Lo looks for its delete isn't gone: how that stands is what
 * its card says.
 */
export function useDeletedOnPull(view: string): ReadonlyMap<string, CommentGoing | undefined> {
  const acts = useTabState(acting, view);
  return useMemo(() => {
    const deleted = [...acts.values()].flatMap((act): [string, CommentGoing | undefined][] => {
      if (act.thread !== null || act.comment === null || !underWay(act)) return [];
      return [[act.comment, isBack(act) ? { since: act.since, checking: true } : undefined]];
    });
    return deleted.length === 0 ? NONE_DELETED : new Map(deleted);
  }, [acts]);
}

/** View `view`'s timeline on screen shows what `keys` sent, or lets them go. */
export function settleSent(view: string, keys: ReadonlySet<string>): void {
  settleOnPull(view, keys);
}

/**
 * Has `read` say what each view's timeline on screen holds as the reader sends a comment from the box
 * at its end, or edits one there, which tells what GitHub shows of that from what it did before.
 */
export function readTimelineOnScreen(read: OnScreen): void {
  readOnScreenWith(read);
}

/**
 * Tells `listener` of each of the reader's writes to a pull request itself that GitHub takes, until
 * the returned function.
 */
export function onCommentWritten(listener: (view: string, write: PullWrite) => void): () => void {
  return onPullWrite(listener);
}

/**
 * Turns Vim keys on or off, as `on` says, as "Vim keys" in the command palette switches them. The
 * last of several choices made in a row is the one that stays. Resolves `false` when it couldn't,
 * which it has said.
 */
export function chooseVimKeys(on: boolean): Promise<boolean> {
  return chooseVim(on);
}

/**
 * How review threads show in code, beside lines or between them, as a screen besides Settings
 * offers it: the welcome offers it as cards, each with a line on what its picture can't show.
 */
export const threadsChoice = choiceOf(threads, {
  beside: 'A mark beside the code. Point at it or click it to read the thread.',
  between: 'The whole thread under its line, as on GitHub.',
});
