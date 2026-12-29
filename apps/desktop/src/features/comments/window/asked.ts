// The changes the reader asked of a view's review threads, or of their comments on the pull request
// itself: a resolve, an unresolve or a delete. From the press each shows as done, laid over main's
// threads wherever they're drawn or counted, until those show it. One that didn't go is lifted, and
// they show what's on GitHub. So does a comment whose delete Lo still looks for once it has looked
// and not found it gone, but a review goes without it. In the window's memory only, until the view's
// tab closes. Plain functions, tested alone.

import type { ThreadView } from '@lo/ui/code';

import { tabState } from '../../tab/window/shared.ts';
import type { ActRow, ReviewView, ThreadRow } from '../contract.ts';

/** A change asked of a thread, or of a comment on the pull request itself, and how it stands. */
export interface Act extends ActRow {
  /** When it was asked, by this computer's clock. */
  readonly since: number;
  /** Asked from this window, and main has yet to answer, which alone ends it. */
  readonly open?: boolean | undefined;
  /** GitHub took it, and what main last sent doesn't show it yet. */
  readonly done?: boolean | undefined;
  /** Where its thread was in the diff as it was asked, for its card to come back to. */
  readonly at?: ThreadView['at'] | undefined;
  /** The pending review main had sent as it was asked, which counts the comment a delete is of. */
  readonly countedIn?: ReviewView | undefined;
  /** Who it was asked as, whom its card may name in why it was refused. */
  readonly as?: string | undefined;
}

/**
 * Each view's changes, by thread, or by comment for a comment on the pull request itself: those on
 * their way, looked for or taken, which show as done, and those that didn't go, or may not have,
 * which their cards say.
 */
export const acting = tabState<ReadonlyMap<string, Act>>(() => new Map());

/** How a change stands while it shows as done. */
type UnderWay = Extract<ActRow['stands'], 'waiting' | 'sending' | 'checking'>;

const UNDER_WAY: ReadonlySet<ActRow['stands']> = new Set<UnderWay>([
  'waiting',
  'sending',
  'checking',
]);

/** Whether a change asked for shows as done: it's on its way, Lo is looking for it, or it went. */
export function underWay<Asked extends ActRow>(
  act: Asked | undefined,
): act is Asked & { readonly stands: UnderWay } {
  return act !== undefined && UNDER_WAY.has(act.stands);
}

/** Whether the comment `act` deletes is on its card again, while Lo looks whether GitHub did. */
export function isBack(act: Pick<Act, 'back' | 'stands' | 'done'> | undefined): boolean {
  return act?.back === true && act.stands === 'checking' && act.done !== true;
}

/** Whether `thread` shows what `act` asked of it: so does one that's gone. */
export function showsDone(act: ActRow, thread: ThreadRow | undefined): boolean {
  if (thread === undefined) return true;
  return act.change === 'delete'
    ? !thread.comments.some((each) => each.id === act.comment)
    : thread.resolved === (act.change === 'resolve');
}

/** `row` with `act`, a change of it under way, done: nothing once its only comment is deleted. */
function changed(row: ThreadRow, act: Act): ThreadRow[] {
  if (act.change === 'delete') {
    const comments = row.comments.filter(({ id }) => id !== act.comment);
    return comments.length === 0 ? [] : [{ ...row, comments }];
  }
  // Whoever can do either can take it back.
  const resolved = act.change === 'resolve';
  return [{ ...row, resolved, viewerCanResolve: !resolved, viewerCanUnresolve: resolved }];
}

/**
 * `rows` with each change of `acts` under way that they don't show done: `rows` themselves with none.
 * A comment that's back on its card ({@link isBack}) is there, but as what goes with a review has it,
 * `goes`.
 */
export function changedWith(
  rows: ThreadRow[],
  acts: ReadonlyMap<string, Act>,
  goes = false,
): ThreadRow[] {
  const undone = (row: ThreadRow): Act | undefined => {
    const act = acts.get(row.id);
    return underWay(act) && !showsDone(act, row) && (goes || !isBack(act)) ? act : undefined;
  };
  if (acts.size === 0 || !rows.some(undone)) return rows;
  return rows.flatMap((row) => {
    const act = undone(row);
    return act ? changed(row, act) : [row];
  });
}

/**
 * `view`, the reader's pending review as main last sent it, without the comments of it that `acts`
 * delete, where it still counts them: as `rows`, main's threads, hold them, or as it's the one main
 * had sent when they were deleted.
 */
export function reviewWithout(
  view: ReviewView,
  counted: ReviewView,
  acts: ReadonlyMap<string, Act>,
  rows: readonly ThreadRow[],
): ReviewView {
  const { review } = counted;
  if (review.kind !== 'pending') return counted;
  const deleted = [...acts.values()].filter((act) => {
    if (act.change !== 'delete' || !underWay(act)) return false;
    const held = rows.find(({ id }) => id === act.thread)?.comments;
    return (
      act.countedIn === view ||
      held?.some(({ id, state }) => id === act.comment && state === 'PENDING') === true
    );
  });
  if (deleted.length === 0) return counted;
  const comments = review.comments - deleted.length;
  // Its last comment deleted, a review goes with it.
  return { ...counted, review: comments > 0 ? { ...review, comments } : { kind: 'none' } };
}
