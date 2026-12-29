// The keys of a thread's popover, beside lines: `⏎` on a line with a mark pins its popover and
// moves focus into it, `Esc` closes it, and `j` and `k` move the ring between its comments, which
// `i` and `dd` act on. From the line, `x` and `dd` pin the popover first, so a key never changes a
// thread that isn't on screen. In an overview's code block, its own popover: the keys go to the
// block with focus in its code or its popover, and otherwise to the diff.

import { ringComment } from '@lo/ui';
import type { Target } from '@lo/ui/commands';

import { diffOnScreen, writingDiff } from '../../diff/window/shared.ts';
import { blockWithFocus } from '../../overview/window/shared.ts';
import { activeTab, type PullTab } from '../../tab/window/shared.ts';
import { threadFor, type ThreadKeyTarget } from './acts.ts';
import { takeOffer } from './boxes.ts';
import { threadsMode } from './mode.ts';
import { enterThread } from './panel.ts';

/** The diff of the pull request on screen, while it's drawn. */
function diffDrawn(): ReturnType<typeof writingDiff> {
  const tab = activeTab();
  if (tab?.kind !== 'pull') return undefined;
  return writingDiff(tab.id);
}

/** The code block of the pull request on screen with focus in its code or its popover, if one has. */
function blockHere(): ReturnType<typeof blockWithFocus> {
  const tab = activeTab();
  return tab?.kind === 'pull' ? blockWithFocus(tab.id) : undefined;
}

/**
 * `⏎` on a thread: its popover pinned, focus in it on its first comment, and a draft of yours in
 * it, in a box that's closed, opened again there, focus in its box. Just after a line refused a
 * comment, a comment on its file instead, as `⏎` is on a line with no mark. On a code block's line,
 * the block's own popover. A file shown whole draws no threads: the diff shows it.
 */
export function showPopover(target: Target): void {
  const block = blockHere();
  if (block) {
    if (target.kind === 'thread' && block.pinThread(target.thread, true)) {
      block.openDraft({ thread: target.thread });
    }
    return;
  }
  const tab = activeTab();
  if (tab?.kind !== 'pull' || takeOffer(tab) || target.kind !== 'thread') return;
  if (!diffOnScreen(tab.id)) {
    enterThread(tab, target.thread);
    return;
  }
  const diff = diffDrawn();
  if (diff?.pinThread(target.thread, true)) diff.openDraft({ thread: target.thread });
}

/** Whether a thread can show: a code block has focus, or there's a diff to show it in. */
export function canShowPopover(): true | string {
  const tab = activeTab();
  if (tab?.kind !== 'pull') return '';
  return blockHere() || diffDrawn() || !diffOnScreen(tab.id) ? true : '';
}

/** `Esc` in a thread's popover: words of it selected end, and with none it closes, focus going to its line. */
export function closePopover(): void {
  (blockHere() ?? diffDrawn())?.closePopover();
}

/** Whether a thread's popover is pinned, or a new comment's, which `Esc` closes. */
export function popoverPinned(): true | string {
  return (blockHere() ?? diffDrawn())?.popoverPinned() ? true : '';
}

/** `j` or `k` in a thread's popover: the ring goes to the next comment, or the one before. */
export function moveRing(by: 1 | -1): () => void {
  return () => void ringComment(by);
}

/**
 * Beside lines, what a key from the line does first to the thread it's on, as a key never changes
 * a thread that isn't on screen: its popover pinned already, nothing (`shown`), as a key brings one
 * scrolled away back before it comes to this; else it pins (`pinned`), or, where it can't, the key
 * does nothing more (`hidden`). Between lines, from a thread's popover, or on a thread there's none
 * of, which the key says, it's `shown`.
 */
export function pinFirst(tab: PullTab, target: ThreadKeyTarget): 'shown' | 'pinned' | 'hidden' {
  if (target.kind === 'thread' || threadsMode() !== 'beside') return 'shown';
  const row = threadFor(tab.id, target);
  if (typeof row === 'string') return 'shown';
  const diff = writingDiff(tab.id);
  if (!diff) return 'hidden';
  if (diff.pinned().includes(row.id)) return 'shown';
  return diff.pinThread(row.id) ? 'pinned' : 'hidden';
}

/** The comment a key in a thread's popover acts on: the one the ring is on, if it's on one. */
export function ringed(target: ThreadKeyTarget): string | undefined {
  return target.kind === 'thread' ? target.comment : undefined;
}
