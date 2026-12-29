// The comments feature in the window: each view's review threads, as main sends them, placed under
// their lines in the view's diff and drawn there, and counted on each file's header and its row in
// the tree; the threads panel, in the tab's right panel, with its keys and the header toggle's
// count, and each stack layer's unresolved threads, for the layer on screen; posts' text, as other
// features draw it through `Post`, from the HTML main reads for the posts on screen; writing
// comments: the keys that open a comment box in the diff, the box's frame, its draft, which main
// keeps until it's sent, and the files attached to it; and acting on threads, in the diff and the
// panel: replying, resolving, and editing and deleting your comments, with the dialog that asks
// before a delete. The threads on an overview's code blocks are drawn under their lines too, and
// `c` there opens a box under them. The status bar says which drafts the diff took down open that
// no box has taken since. What it keeps of a view goes as the view's tab closes.

import { vimOn } from '@lo/ui/code';
import {
  handlers,
  type HeaderTarget,
  type LineTarget,
  type Target,
  type ThreadTarget,
} from '@lo/ui/commands';
import { createElement } from 'react';

import { refuse } from '../../../window/commands/notices.tsx';
import { pressAgain, registry } from '../../../window/commands/registry.ts';
import type { WindowFeature } from '../../../window/features.ts';
import { redrawBot } from '../../../window/images.ts';
import { defineView } from '../../../window/slots.tsx';
import {
  boxesChanged,
  onDiffLines,
  onDiffShown,
  setThreader,
  threadsChanged,
  writingDiff,
} from '../../diff/window/shared.ts';
import {
  blockLines,
  blockThreadsChanged,
  followOverviews,
  isCodeBlock,
  onOverviewChanged,
  overviews,
  setBlockThreads,
  writingBlockIn,
} from '../../overview/window/shared.ts';
import { revisionLabel, revisionsOf } from '../../revisions/window/shared.ts';
import { changeSetting, settingNow, settingRow } from '../../settings/window/shared.ts';
import { setLayerCounts } from '../../stacks/window/shared.ts';
import { viewIds } from '../../tab/contract.ts';
import {
  activeTab,
  copy,
  dialogs,
  floating,
  onActiveTab,
  onClosing,
  onFront,
  onSwitch,
  onViewsShown,
  right,
  showTabOf,
  status,
  toasts,
  type PullTab,
} from '../../tab/window/shared.ts';
import { fileCountsChanged, setFileCounts } from '../../tree/window/shared.ts';
import keys from '../keys.ts';
import { threads as threadsSetting, vim } from '../settings.ts';
import { DiscardedToast } from './Discarded.tsx';
import KeptRow from './KeptRow.tsx';
import {
  atWork,
  commentThere,
  edit,
  followFailures,
  keepActsOf,
  leaveActs,
  leaveAsking,
  markFailures,
  pageOf,
  remove,
  reply,
  resolve,
  sayUnsaidActs,
  takeActs,
  takeEarlyActs,
  threadFor,
  type ThreadKeyTarget,
  whyNotOn,
} from './acts.ts';
import { threadsOnBlock } from './blocks.ts';
import { BoxAhead } from './BoxAhead.tsx';
import {
  aheadBoxes,
  canWrite,
  catchUpDrafts,
  changingLines,
  comment,
  commentOnBlock,
  commentOnFile,
  crossBoxes,
  discarding,
  draftsIn,
  fileSought,
  filesWritten,
  focusAgainIn,
  frameWith,
  goOnInBox,
  keepBoxesOf,
  keepsDiff,
  keepOpenAcross,
  keptAway,
  knowPull,
  landEdits,
  leaveBoxes,
  leavingFrom,
  linesTaken,
  markDrafts,
  marksSoon,
  movingToFile,
  noDiff,
  noteFocusIn,
  noteSoon,
  offering,
  reopenAll,
  restore,
  restoreSoon,
  restoreBlock,
  saveAll,
  sayUnsaid,
  seekForNext,
  showKeptDrafts,
  takeDrafts,
  takeEarlyDrafts,
  takeJoined,
  takeOffer,
  undiscarding,
} from './boxes.ts';
import { DeleteDialog } from './DeleteDialog.tsx';
import { frameOf } from './Frame.tsx';
import { KeptStatus } from './KeptStatus.tsx';
import { StopStatus } from './StopStatus.tsx';
import { main, tabs } from './main.ts';
import {
  canShowAll,
  inPanel,
  lastStop,
  stoppedOn,
  movePage,
  moveRow,
  onThread,
  pullOnScreen,
  putKeyboard,
  renameRows,
  rowsListed,
  showAll,
  showTarget,
  stepFilter,
  stopsAt,
  strayed,
  threadsSpent,
  unresolvedOf,
} from './panel.ts';
import { Said, tell } from './Said.tsx';
import { ThreadsPanel, UnresolvedCount } from './ThreadsPanel.tsx';
import { followThreadsMode, threadsMode } from './mode.ts';
import { askNonce } from './page.ts';
import {
  canShowPopover,
  closePopover,
  moveRing,
  pinFirst,
  popoverPinned,
  ringed,
  showPopover,
} from './popover.ts';
import { renderPopover, renderThreads } from './render.ts';
import { followSizes } from './sizes.ts';
import { keepOnly } from './store.ts';
import { checkUploads, keepUploadsOf, takeProgress } from './uploads.ts';
import {
  catchUp,
  countsIn,
  drawThreadsWith,
  hearThreads,
  held,
  placedIn,
  placeIn,
  rowsSaid,
  sameCounts,
  shownAt,
  takeReview,
  threadOn,
  whenThreadsCome,
} from './threads.ts';
import { followVim, switchVim } from './vim.ts';
import { commentedOn, commentOnText } from './writing.ts';

/** The pull request's tab on screen, where a comment can be written, or why one can't. */
function writable(): PullTab | string {
  const tab = activeTab();
  if (tab?.kind !== 'pull') return 'Open a pull request first';
  const can = canWrite(tab.id);
  if (can !== true) return can;
  return tab;
}

/** The same, in the diff the keys act on. */
function inDiff(): PullTab | string {
  const tab = writable();
  if (typeof tab === 'string') return tab;
  if (writingDiff(tab.id)) return tab;
  return noDiff(tab.id, 'Go to the diff to comment');
}

function enabled(check: () => PullTab | string) {
  return (): true | string => {
    const tab = check();
    return typeof tab === 'string' ? tab : true;
  };
}

/**
 * Whether a thread can be resolved, or a comment of it deleted, on `target`: a comment can be
 * written, and no change to the thread is on its way, which is one at a time. Otherwise why not:
 * "Resolving…".
 */
function free(target: ThreadKeyTarget): true | string {
  const tab = writable();
  if (typeof tab === 'string') return tab;
  const row = threadFor(tab.id, target);
  return typeof row === 'string' ? true : (atWork(tab.id, row.id) ?? true);
}

/**
 * Whether `change` can be made on `target`, as `check` says, and to the comment it names, where a
 * right-click on one or its `⋯` named it, or to your newest in the thread it names: where that isn't
 * yours, or none there is, it's dimmed in the menu, with why.
 */
function onComment(change: 'edit' | 'delete', check: (target: ThreadKeyTarget) => true | string) {
  return (target: ThreadKeyTarget): true | string => {
    const can = check(target);
    if (can !== true) return can;
    const tab = activeTab();
    return (tab?.kind === 'pull' && whyNotOn(tab.id, target, change)) || true;
  };
}

/** Whether the thread on `target` shows as resolved. */
function onResolved(target: ThreadKeyTarget): boolean {
  const tab = activeTab();
  if (tab?.kind !== 'pull') return false;
  const row = threadFor(tab.id, target);
  return typeof row !== 'string' && row.resolved;
}

/** The pull request's tab on screen, where a comment can be written on `target`, a code block's. */
function onBlock(target: Target): PullTab | string {
  const tab = writable();
  if (typeof tab === 'string') return tab;
  const found = blockLines(tab.id, target);
  return typeof found === 'string' ? found : tab;
}

/** Says tab `view`'s threads changed, wherever they're drawn: its diff and its code blocks. */
function changed(view: string): void {
  threadsChanged(view);
  blockThreadsChanged(view);
}

/** What follows main's threads of tab `view` as they change. */
function threadsCame(view: string): void {
  renameRows(view, rowsSaid(view));
  changed(view);
  // A reply's or an edit's mark is on its thread's, which may have come only now, and so is its box.
  marksSoon(view);
  restoreSoon(view);
  // Once they're drawn: an edit they show GitHub has is done with.
  landEdits(view);
  // The next diff may have a box's thread now.
  boxesChanged(view);
}

/** On lines selected, what Comment's row in their right-click menu says: "Comment on lines 35–38". */
function commentOnNamed(target: CommentTarget): string | undefined {
  if (target.kind === 'thread') return undefined;
  const on = commentedOn(target);
  if (on.kind !== 'line' || !('from' in on.at) || on.at.from === on.at.to) return undefined;
  const tab = activeTab();
  const taken = tab?.kind === 'pull' ? linesTaken(tab.id, on.at.file) : undefined;
  return commentOnText(on.at, taken?.on(on.at));
}

/** What `c` and `C` comment on: lines, a file by its header, or the lines a thread is on. */
type CommentTarget = LineTarget | HeaderTarget | ThreadTarget;

/** Opens a box as `c` or `C` do. */
function writing(how: 'review' | 'now') {
  return (target: CommentTarget): void => {
    const tab = target.kind === 'thread' ? writable() : inDiff();
    if (typeof tab === 'string') return;
    if (target.kind === 'thread') commentThere(tab, target, how);
    else void comment(tab, commentedOn(target), how);
  };
}

/** Whether `c` or `C` can open a box on `target`: a thread off the diff on screen shows there first. */
function canComment(target: CommentTarget): true | string {
  return enabled(target.kind === 'thread' ? writable : inDiff)();
}

/**
 * Whether what view `view`'s threads are on is drawn without waiting for them: beside lines, where
 * one moves nothing as it comes, and between them once their first read has ended. Main is asked
 * for them once, if it's said nothing.
 */
function settled(view: string): boolean {
  const threads = held.get(view).threads;
  if (threads === undefined) catchUp(view);
  if (threadsMode() === 'beside') return true;
  return threads !== undefined && threads.status !== 'loading';
}

/** Acts on a thread as `r`, `x`, `i` or `dd` do. */
function actOn(run: (tab: PullTab, target: ThreadKeyTarget) => unknown) {
  return (target: ThreadKeyTarget): void => {
    const tab = writable();
    if (typeof tab === 'string') return;
    // Where the keyboard came to a row by itself, as to the first, it's the reader's from here on.
    if (target.kind === 'thread' && target.row) putKeyboard(tab.id, target.thread);
    void run(tab, target);
  };
}

/** Does `act` with the page on GitHub of the comment, or the thread, that `target` names. */
function onPage(act: (url: string) => Promise<void>) {
  return {
    run: async (target: ThreadTarget): Promise<void> => {
      const tab = pullOnScreen();
      const page = typeof tab === 'string' ? undefined : pageOf(tab.id, target);
      if (page && 'url' in page) await act(page.url);
    },
    enabled: (target: ThreadTarget): true | string => {
      const tab = pullOnScreen();
      if (typeof tab === 'string') return tab;
      const page = pageOf(tab.id, target);
      return 'url' in page || page.why;
    },
  };
}

export default {
  commands: handlers(keys, {
    comment: { run: writing('review'), enabled: canComment, named: commentOnNamed },
    commentNow: { run: writing('now'), enabled: canComment },
    suggest: {
      run: (target) => {
        const tab = inDiff();
        if (typeof tab !== 'string') void comment(tab, commentedOn(target), 'review', true);
      },
      enabled: enabled(inDiff),
    },
    commentOnBlock: {
      run: (target) => {
        const tab = onBlock(target);
        if (typeof tab !== 'string') void commentOnBlock(tab, target, 'review');
      },
      enabled: (target) => {
        const tab = onBlock(target);
        return typeof tab === 'string' ? tab : true;
      },
      labelled: (target) => (target.kind === 'line' && 'line' in target.at ? 'Comment' : undefined),
      // On a block's menu, only a code block's.
      listed: (target) => {
        const tab = activeTab();
        return target.kind !== 'block' || (tab?.kind === 'pull' && isCodeBlock(tab.id, target));
      },
    },
    commentOnFile: {
      run: (target) => {
        const tab = writable();
        if (typeof tab === 'string') return;
        if (target.kind === 'file') void commentOnFile(tab, target.file);
        else void comment(tab, target, 'review');
      },
      enabled: enabled(writable),
    },
    // `⏎` is Vim's but just after a line refused a comment.
    onFileInstead: {
      run: () => {
        const tab = activeTab();
        if (tab?.kind !== 'pull' || takeOffer(tab)) return;
        writingDiff(tab.id)?.vim(['<CR>']);
      },
    },
    openDraft: {
      run: (target) => {
        const tab = activeTab();
        if (tab?.kind !== 'pull') return;
        // On a code block's line, the block's own mark, by its code view's name for its file.
        const block = writingBlockIn(tab.id, target.at.file);
        (block ?? writingDiff(tab.id))?.openDraft(target.at);
      },
    },
    openThread: { run: showPopover, enabled: canShowPopover },
    closeThread: { run: closePopover, enabled: popoverPinned },
    nextComment: { run: moveRing(1) },
    previousComment: { run: moveRing(-1) },
    // With overviews off there are no overview notes, so they say what they do to threads alone.
    threadsBeside: {
      run: () => void changeSetting(threadsSetting, 'beside'),
      checked: () => settingNow(threadsSetting) === 'beside',
      described: () => (overviews.now() ? undefined : 'Threads open over the code.'),
    },
    threadsBetween: {
      run: () => void changeSetting(threadsSetting, 'between'),
      checked: () => settingNow(threadsSetting) === 'between',
      described: () => (overviews.now() ? undefined : 'Threads open under their lines.'),
    },
    reply: { run: actOn(reply), enabled: enabled(writable) },
    resolve: {
      // From the line beside lines, the thread's popover pins first, and the status bar says the next
      // press resolves it: where it can't pin, nothing changes a thread that isn't on screen.
      run: actOn((tab, target) => {
        const was = pinFirst(tab, target);
        if (was === 'shown') resolve(tab, target);
        if (was !== 'pinned') return;
        const act = onResolved(target) ? 'unresolve' : 'resolve';
        const again = pressAgain(registry(), 'comments.resolve', act);
        if (again !== undefined) refuse(again);
      }),
      enabled: free,
      // Named by what it would do to the thread it's on, as its card shows it: in the thread's own
      // menu without the object.
      named: (target) => (target.kind === 'thread' && onResolved(target) ? 'Unresolve' : undefined),
      labelled: (target) => (onResolved(target) ? 'Unresolve thread' : undefined),
    },
    edit: {
      run: actOn((tab, target) => edit(tab, target, ringed(target))),
      enabled: onComment('edit', enabled(writable)),
    },
    remove: {
      // From the line beside lines, the thread's popover pins under the dialog that asks; where it
      // can't, nothing asks to delete a comment that isn't on screen.
      run: actOn((tab, target) => {
        if (pinFirst(tab, target) !== 'hidden') remove(tab, target, ringed(target));
      }),
      enabled: onComment('delete', free),
    },
    openOnGithub: onPage((url) => tabs().openExternal({ url })),
    copyLink: onPage((url) => copy(url, 'link')),
    discard: discarding,
    undiscard: undiscarding,
    sendAnyway: offering('sendAgain'),
    checkAgain: offering('checkAgain'),
    moveToFile: movingToFile,
    lineAbove: changingLines('lineAbove'),
    dropFirst: changingLines('dropFirst'),
    lineBelow: changingLines('lineBelow'),
    dropLast: changingLines('dropLast'),
    showLatest: offering('showLatest', 'loadNewer'),
    vim: { run: switchVim, checked: vimOn },
    keptDrafts: {
      run: (target) => {
        if (target.kind !== 'tab') {
          const tab = activeTab();
          if (tab) showKeptDrafts(tab.id);
          return;
        }
        // From Settings, for a pull request whose tab may not be on screen: its tab first, so the
        // list opens over its status bar where it can be seen.
        const view = target.tab;
        showTabOf(view).then(
          () => showKeptDrafts(view),
          (error: unknown) => console.error("Lo couldn't show the tab:", error),
        );
      },
      enabled: (target) => {
        const view = target.kind === 'tab' ? target.tab : activeTab()?.id;
        return view !== undefined && keptAway.get(view).length > 0 ? true : 'No kept drafts';
      },
    },
    nextThread: { run: () => moveRow(1), enabled: rowsListed },
    previousThread: { run: () => moveRow(-1), enabled: rowsListed },
    top: { run: () => movePage('top'), enabled: rowsListed },
    bottom: { run: () => movePage('bottom'), enabled: rowsListed },
    pageDown: { run: () => movePage('pageDown'), enabled: rowsListed },
    pageUp: { run: () => movePage('pageUp'), enabled: rowsListed },
    // In the menu of a thread's row, not of its card, which is in the code already.
    showThread: { run: showTarget, enabled: onThread, listed: ({ row }) => row === true },
    filterThreads: { run: stepFilter, enabled: inPanel },
    clearFilter: { run: showAll, enabled: canShowAll },
  }),
  views: [
    // Settings › Keyboard, first.
    settingRow(vim, { order: 10, id: 'comments.vim' }),
    // Settings › Pull requests, after Diff layout.
    settingRow(threadsSetting, { order: 25 }),
    KeptRow,
    defineView(right, {
      id: 'comments.panel',
      order: 10,
      label: 'Threads',
      render: ({ tab }) => createElement(ThreadsPanel, { tab }),
      count: UnresolvedCount,
    }),
    defineView(floating, {
      id: 'comments.ahead',
      order: 10,
      render: ({ tab }) => createElement(BoxAhead, { tab }),
    }),
    // After the other features' dialogs: one opens at a time.
    defineView(dialogs, {
      id: 'comments.delete',
      order: 40,
      render: () => createElement(DeleteDialog),
    }),
    // Nothing to see: what the comments say to a screen reader as it happens. Beside the dialogs,
    // outside the toasts' own region: a region inside another is read by one of them at most.
    defineView(dialogs, {
      id: 'comments.said',
      order: 41,
      render: () => createElement(Said),
    }),
    // Under the updates' offer.
    defineView(toasts, {
      id: 'comments.discarded',
      order: 10,
      render: () => createElement(DiscardedToast),
    }),
    // After the diff's.
    defineView(status, {
      id: 'comments.status',
      order: 25,
      render: ({ tab }) => createElement(KeptStatus, { tab }),
    }),
    defineView(status, {
      id: 'comments.stop',
      order: 26,
      render: ({ tab }) => createElement(StopStatus, { tab }),
    }),
  ],
  start() {
    void askNonce();
    followSizes();
    followVim();
    followThreadsMode(() => {
      const open = keepOpenAcross();
      return () => queueMicrotask(open);
    });
    // An overview's code blocks are gone while overviews are off, and the comments on them.
    followOverviews((on) => registry().setOff(['comments.commentOnBlock'], !on));
    tabs().subscribe('tabs', ({ tabs: open }) => {
      const kept = new Set(viewIds(open));
      keepOnly(kept);
      keepBoxesOf(kept);
      keepActsOf(kept);
      keepUploadsOf(kept);
    });
    onClosing(leavingFrom);
    // What's an account's own goes as its tab's repo is switched to another, and comes back as it is
    // again: the boxes, with their drafts kept, and a question to delete one of its comments.
    onSwitch({
      left: (view) => ({
        drafts: draftsIn(view),
        pending: held.get(view).review?.review.kind === 'pending' ? 1 : 0,
      }),
      leave(view) {
        leaveAsking(view);
        leaveActs(view);
        leaveBoxes(view);
      },
      came(view) {
        takeEarlyActs(view);
        takeEarlyDrafts(view);
        void checkUploads(view);
      },
    });
    // A comment being written as its view is left has focus again as the view is back.
    onFront((left, came) => {
      if (left !== undefined) noteFocusIn(left);
      if (came !== undefined) focusAgainIn(came);
    });
    // The box being written in, for the page that takes this one's place after a crash.
    onViewsShown(noteSoon);
    onActiveTab(noteSoon);
    goOnInBox();
    main().subscribe('drafts', takeDrafts);
    main().subscribe('joined', takeJoined);
    main().subscribe('uploads', takeProgress);
    main().subscribe('bots', ({ login }) => redrawBot(login));
    // What the window before this one had wait for its files didn't go.
    sayUnsaid().catch((error: unknown) => {
      console.error("Lo couldn't ask which comments didn't go:", error);
    });
    frameWith(frameOf);
    onDiffShown((view) => {
      catchUpDrafts(view);
      // Beside lines, its marks show the drafts no box shows.
      markDrafts(view);
      // Before a box opens, main says whether the account can upload, so its box says so as it's
      // drawn, not after.
      void checkUploads(view);
      queueMicrotask(() => restore(view));
    });
    // A box whose lines weren't drawn yet opens as they are.
    onDiffLines(restoreSoon);
    // A draft written on a block opens under it while the overview has it, and otherwise where it
    // would with none: which, as the overview changes.
    onOverviewChanged(() => queueMicrotask(reopenAll));
    // What waits to be saved is saved as the window goes.
    window.addEventListener('pagehide', saveAll);
    whenThreadsCome(threadsCame);
    main().subscribe('threads', hearThreads);
    // A comment sent from here, and a change asked, are drawn with them from the press, until they
    // have GitHub's.
    drawThreadsWith(changed);
    main().subscribe('review', takeReview);
    main().subscribe('acts', takeActs);
    // What was asked of a thread and didn't go, or may not have, with no window there to hear it.
    main().subscribe('undone', sayUnsaidActs);
    sayUnsaidActs();
    // A thread's mark has the dot while its card says a change asked of it failed.
    followFailures(changed);
    setThreader({
      threadsIn(view, drawn) {
        // A view drawn before main said anything of it asks main once.
        if (held.get(view).threads === undefined) catchUp(view);
        const before = countsIn(view);
        const placed = placedIn(view, drawn);
        if (!sameCounts(before, placed.byKey)) fileCountsChanged(view);
        return { ...placed, threads: markFailures(view, placed.threads) };
      },
      pathOf: (view, thread) =>
        held.get(view).threads?.threads.find((row) => row.id === thread)?.path,
      has: (view, thread) => shownAt(view, thread) !== undefined,
      goesOn: (view, next, thread) => placeIn(view, next).threads.some(({ id }) => id === thread),
      on: threadOn,
      sought: fileSought,
      written: filesWritten,
      keeps: keepsDiff,
      seeks: seekForNext,
      crosses: crossBoxes,
      enters: (view) => aheadBoxes.get(view) !== undefined,
      render(tab, toggle) {
        knowPull(tab);
        const draw = renderThreads(tab, toggle);
        return (host, thread) => {
          // A reply's or an edit's box opens only once its thread is drawn, which can be a while
          // after it came.
          restoreSoon(tab.id);
          return draw(host, thread);
        };
      },
      mode: threadsMode,
      popover(tab) {
        knowPull(tab);
        return renderPopover(tab);
      },
      settled,
      // Only from the tab on screen, whose diff marked the line.
      arrived(view) {
        if (activeTab()?.id === view) tell('New thread');
      },
      commentLines: linesTaken,
      stopsAt,
      landed: stoppedOn,
      strayed,
      lastStop,
      spent: threadsSpent,
    });
    setBlockThreads({
      threadsOn(block) {
        const threads = held.get(block.tab).threads;
        if (threads === undefined) catchUp(block.tab);
        if (threads?.status === 'run') return [];
        const known = revisionsOf(block.tab);
        const label = (head: string) => revisionLabel(known, head);
        return markFailures(block.tab, threadsOnBlock(threads?.threads ?? [], block, label));
      },
      settled,
      render(tab, toggle) {
        knowPull(tab);
        return renderThreads(tab, toggle);
      },
      mode: threadsMode,
      popover(tab) {
        knowPull(tab);
        return renderPopover(tab);
      },
      drawn: restoreBlock,
    });
    setFileCounts({ countsIn });
    setLayerCounts({
      unresolvedIn: (view) => unresolvedOf(held.get(view).threads),
      subscribe: (listener) => held.subscribe(listener),
    });
  },
} satisfies WindowFeature;
