// Acting on a view's review threads, from their keys, menus and buttons: replying (a box right after
// the thread's card), resolving or unresolving, editing your comment (a box with GitHub's text),
// deleting it, after a dialog asks, and commenting on the thread's line. Each acts on the thread
// `]t` landed on, the only one the diff draws on the cursor's line or under the header, or the card
// that was pressed or right-clicked: never on one placed there that hasn't come on screen yet. A
// reply or an edit asked for on an overview's code block is written there beside lines, in its
// popover; otherwise in the diff on screen, as from a block between lines with the code beside.
// Asked for on a block while the diff isn't on screen and the block can't write it, it says to go to
// the diff first, and opens nothing.
// Each acts on a thread's row in a list too, the threads panel's or a line under a review in the
// timeline: on that thread, whichever the diff is on. What's written there is written in the diff,
// which shows the thread first, as `⏎` on the row does (`./fromrow.ts`); what isn't leaves the
// reader where they are.
// A change shows as done from the press, wherever its thread is drawn or counted (`./asked.ts`): its
// card is resolved, or its comment gone, and nothing waits for GitHub's answer. It's the reader's
// doing, so what it changes in the diff comes at once. One that was refused, didn't go, or may not
// have, puts the card back and says so on it, with why, and puts the dot on the thread's mark while
// it does. Where the card isn't on screen to say it, as beside lines once its popover has closed, a
// toast says it too, whose "Show thread" shows the card: one for all those alike, saying how many.
// So does one that ended with no window to hear it, as Lo quit: the next to open asks for those, a
// toast at a time.

import { sameLogin } from '@lo/github';
import { deleteFacts, newestYours, changeRefusal, type ThreadComment } from '@lo/review';
import type { ToastAction } from '@lo/ui';
import type { Send, ThreadView } from '@lo/ui/code';
import type { HeaderTarget, LineTarget, ThreadTarget } from '@lo/ui/commands';

import { Answers, type Asked } from '../../../window/answers.ts';
import {
  notices,
  notify,
  onceRoom,
  refuse,
  saidBy,
  withdraw,
} from '../../../window/commands/notices.tsx';
import { inputsSoFar } from '../../../window/inputs.ts';
import { diffOnScreen, onDiffState, showDiff, writingDiff } from '../../diff/window/shared.ts';
import { writingBlockAsked } from '../../overview/window/shared.ts';
import { headOnScreen, onRevisions, revisionsOf } from '../../revisions/window/shared.ts';
import {
  activeTab,
  namedIn,
  onActiveTab,
  showInstead,
  showTabOf,
  tabHolding,
  tabState,
  type PullTab,
} from '../../tab/window/shared.ts';
import {
  actKey,
  type ActOutcome,
  type ActRefusal,
  type ActRow,
  type ActsView,
  type DraftPlaceRow,
  refusedAtOnce,
  type ReviewView,
  SHOW_COMMENT,
  type ThreadRow,
  type UnsaidAct,
} from '../contract.ts';
import { type Act, acting, isBack, showsDone, underWay } from './asked.ts';
import {
  canWrite,
  claimBriefly,
  comment as commentOn,
  commentOnBlock,
  dropStartedEdit,
  hasBox,
  homeInBlock,
  IN_DIFF,
  knowPull,
  loginOf,
  noDiff,
  offline,
  openAt,
  openInBlock,
  placeBeside,
  takeBack,
  waitsForFile,
} from './boxes.ts';
import { writeFromRow } from './fromrow.ts';
import { whichComment } from './list.ts';
import { main } from './main.ts';
import { commentNamed, isGoing, isSaving, threadNamed } from './outbox.ts';
import { canEnter, comparisonFor, enterThread } from './panel.ts';
import { threadOf } from './placing.ts';
import { askedAgain, saysReview } from './posting.ts';
import { tell } from './Said.tsx';
import { held, layActs, refsIn, reviewSaid, rowsSaid, shownAt } from './threads.ts';
import { wrotePull } from './written.ts';
import { actReason, actText, AT_WORK, noReply, NOT_HERE, SIGN_IN, type Doing } from './writing.ts';

/** The changes whose note the reader closed, by view: each by {@link noteKey}. */
export const closedActs = tabState<ReadonlySet<string>>(() => new Set());

/**
 * What a change's note is closed by: the change and how it stands, so that it stays closed however
 * often main says the same again, and a change asked again that fails again says so.
 */
export function noteKey(row: ActRow): string {
  return `${actKey(row)}|${row.change}|${row.stands}`;
}

/** Whether what main last sent of view `view` shows what `act` asked for, as far as its threads say. */
function shows(view: string, act: ActRow): boolean {
  return (
    act.thread !== null &&
    showsDone(
      act,
      rowsSaid(view).find(({ id }) => id === act.thread),
    )
  );
}

/** What a screen reader hears as a change shows. */
const DID: Readonly<Record<ActRow['change'], string>> = {
  resolve: 'Resolved thread',
  unresolve: 'Unresolved thread',
  delete: 'Deleted comment',
};

/** What a screen reader hears as a comment deleted is on its card again, where Lo looks for it. */
const LOOKED_FOR = 'Delete not confirmed yet';

/**
 * View `view`'s change `key` stands as `act` from here on, or, with nothing, is done with or lifted:
 * its thread is drawn as that has it, as the reader's doing.
 */
function put(view: string, key: string, act: Act | undefined): void {
  const was = acting.get(view);
  const about = act ?? was.get(key);
  if (!about) return;
  claim(view, about);
  const now = new Map(was);
  if (act) now.set(key, act);
  else now.delete(key);
  layActs(view, now);
}

/** What `act` changes of its thread in view `view`'s diff next is the reader's doing. */
function claim(view: string, { thread, at }: Act): void {
  const diff = writingDiff(view);
  if (diff && thread !== null) claimBriefly(diff, thread, at);
}

/**
 * Shows `asked` as done in view `view` from now on, until main's answer, for which it gives what
 * tells the ask from others. `countedIn` is the pending review that counts a comment deleted.
 */
function begin(view: string, asked: Omit<ActRow, 'stands'>, countedIn?: ReviewView): Asked {
  const key = actKey(asked);
  const at = asked.thread === null ? undefined : shownAt(view, asked.thread);
  put(view, key, { ...asked, stands: 'sending', since: Date.now(), open: true, at, countedIn });
  askedAgain(view, asked.comment);
  // Its own note is still to come, whichever before it was closed.
  const closed = [...closedActs.get(view)];
  const others = closed.filter((each) => !each.startsWith(`${key}|`));
  if (others.length < closed.length) closedActs.set(view, new Set(others));
  tell(DID[asked.change]);
  return answersOf(view).ask(key);
}

/** What main sent of changes asked as an account a view doesn't act as yet, or no longer does. */
const early = new Map<string, ActsView>();

/**
 * View `view`'s repo is switched to another account: how the changes asked as the one before stand
 * goes, with what its cards said of them. Main says again how they stand as the view acts as that
 * account again.
 */
export function leaveActs(view: string): void {
  answers.delete(view);
  threw.set(view, new Map());
  closedActs.set(view, new Set());
  layActs(view, new Map());
}

/** View `view` was switched to another account: what main sent of its changes already comes. */
export function takeEarlyActs(view: string): void {
  const given = early.get(view);
  if (given) takeActs(given);
}

/** Whether view `view` acts as an account other than `as`, which something was asked as. */
export function actsAsAnother(view: string, as: string): boolean {
  const now = loginOf(view);
  return now !== undefined && !sameLogin(now, as);
}

/** Forgets the changes of every view but those in `kept`, as their tabs close. */
export function keepActsOf(kept: ReadonlySet<string>): void {
  for (const view of early.keys()) if (!kept.has(view)) early.delete(view);
  for (const view of answers.keys()) if (!kept.has(view)) answers.delete(view);
  for (const view of marked.keys()) if (!kept.has(view)) marked.delete(view);
}

/**
 * What main's acts say of each view's changes asked from here, by {@link actKey}, against main's
 * answers: main says a change is on its way, then that it isn't, before it answers, but what it
 * says can come after the answer.
 */
const answers = new Map<string, Answers>();

/** What main's acts say of view `view`'s changes asked from here. */
function answersOf(view: string): Answers {
  let own = answers.get(view);
  if (!own) {
    own = new Answers();
    answers.set(view, own);
  }
  return own;
}

/** Whether `row` says a change is on its way, as main's acts do of one until it answers. */
function onItsWay(row: ActRow | undefined): boolean {
  return row?.stands === 'waiting' || row?.stands === 'sending';
}

/** The refusals nothing changes by asking again. */
const FOR_GOOD: ReadonlySet<ActRefusal['kind']> = new Set([
  'theirs',
  'notAllowed',
  'cantResolve',
  'run',
]);

/**
 * Main answered the change `asked` of view `view`, asked as account `as`, as `outcome` says.
 * Refused, it's taken back: its thread is what GitHub has again, and its card says why. Done, it's
 * in main's threads, or stays as asked until they come, and one to a comment on the pull request
 * itself for good. Its answer lost, main looks for it, and its acts say what it finds. What those
 * said of a change on its way, still to come, changes nothing. Says whether the view has the change
 * to say it of: not once its tab closed, nor once the thread is gone.
 */
function answered(view: string, asked: Asked, outcome: ActOutcome, as: string): boolean {
  const { key } = asked;
  const atOnce = outcome.kind === 'refused' && refusedAtOnce(outcome.refusal);
  answersOf(view).answered(asked, outcome.kind !== 'lost' && !atOnce);
  const act = acting.get(view).get(key);
  if (!act) return false;
  switch (outcome.kind) {
    case 'refused': {
      const { refusal } = outcome;
      if (refusal.kind === 'gone') {
        put(view, key, undefined);
        return false;
      }
      const back: Act = { ...act, open: false, stands: 'notDone', refusal, as };
      put(view, key, back);
      sayBack(view, back, true);
      break;
    }
    case 'done':
      put(view, key, shows(view, act) ? undefined : { ...act, open: false, done: true });
      break;
    case 'lost':
      put(view, key, { ...act, open: false, stands: 'checking' });
      break;
    default:
      outcome satisfies never;
  }
  return true;
}

/**
 * `row`, a change asked as account `as`, as main says it stands now, where the window had it as
 * `before`, if at all.
 */
function actFrom(row: ActRow, before: Act | undefined, as: string | undefined): Act {
  // Another asked of the same thread is a change of its own.
  const same = underWay(before) && before.done !== true && underWay(row);
  return same && before.change === row.change
    ? { ...before, ...row }
    : { ...row, as, since: before?.stands === row.stands ? before.since : Date.now() };
}

/**
 * What's left of `before`, a change of view `view`'s that main says nothing more of. One asked from
 * here goes with main's answer. One refused stays, for its card to say so. One whose answer was lost
 * went, as main found, and stays as asked until the threads read again show it. Another is in main's
 * threads by now, or didn't go.
 */
function leftOf(view: string, before: Act): Act | undefined {
  if (before.open === true || before.done === true) return before;
  if (before.refusal !== undefined) return shows(view, before) ? undefined : before;
  if (before.stands !== 'checking' || shows(view, before)) return undefined;
  return { ...before, done: true, back: undefined };
}

/**
 * Takes how view's changes to its threads stand, as main sent it. A card that changes because of
 * it is the reader's doing: it's their write.
 */
export function takeActs(view: ActsView): void {
  const me = loginOf(view.id);
  if (view.login !== null && me !== undefined && !sameLogin(view.login, me)) {
    early.set(view.id, view);
    return;
  }
  early.delete(view.id);
  const was = acting.get(view.id);
  const said = new Map(view.acts.map((row) => [actKey(row), row]));
  // What main sent before its answer to a change asked here, coming after it, changes nothing of
  // the change, until what main sent with its answer comes.
  const older = answers.get(view.id)?.take((key) => onItsWay(said.get(key))) ?? new Set();
  const now = new Map<string, Act>();
  for (const [key, row] of said) {
    const before = was.get(key);
    // What it says of one asked here since is of the one before.
    if (older.has(key) || (before?.open === true && !underWay(row))) continue;
    now.set(key, actFrom(row, before, view.login ?? undefined));
  }
  for (const [key, before] of was) {
    if (now.has(key)) continue;
    const left = older.has(key) ? before : leftOf(view.id, before);
    if (left) now.set(key, left);
  }
  const moved = [...new Set([...was.keys(), ...now.keys()])].flatMap((key) => {
    const [before, after] = [was.get(key), now.get(key)];
    const about = after ?? before;
    const moves = before?.stands !== after?.stands || isBack(before) !== isBack(after);
    return about && moves ? [{ about, before, after }] : [];
  });
  for (const { about } of moved) claim(view.id, about);
  layActs(view.id, now);
  // Said as it comes: the card's note is drawn with its words on it. A change the reader saw go
  // that didn't, or may not have, with its card off screen, in a toast. One that had ended before
  // this view knew of it was said then, or a toast says it ({@link sayUnsaidActs}).
  for (const { before, after } of moved) {
    // Its card came back, or goes for good.
    if (isBack(after)) tell(LOOKED_FOR);
    else if (isBack(before) && (!after || after.done === true)) tell(DID.delete);
    if (!after) continue;
    if (underWay(after) && !underWay(before)) askedAgain(view.id, after.comment);
    if (underWay(before)) sayBack(view.id, after);
    else if (saysSo(view.id, after)) hear(noteOf(after, false, false));
  }
  // A closed note's change is closed while it stands as it did.
  const live = new Set([...now.values()].map(noteKey));
  const closed = closedActs.get(view.id);
  if ([...closed].some((each) => !live.has(each))) {
    closedActs.set(view.id, new Set([...closed].filter((each) => live.has(each))));
  }
}

/**
 * Closes the note of `row`, a change of view `view`'s that didn't go, or may not have. It's been
 * read, so no toast says it any more ({@link sayUnsaidActs}).
 */
export function closeAct(view: string, row: ActRow): void {
  closedActs.update(view, (was) => new Set([...was, noteKey(row)]));
  const [named, as] = [namedIn(view), loginOf(view)];
  if (!named || as === undefined) return;
  main()
    .saidActs({ acts: [{ pull: { kind: 'pull', ...named }, as, node: actKey(row) }] })
    .catch((error: unknown) => console.error("Lo couldn't note that a card was read:", error));
}

/** What a card says of a change asked of it that didn't go, or may not have. */
export interface ActNote {
  /** What wasn't done: "Couldn’t resolve the thread", "Delete not confirmed". */
  readonly title: string;
  /** Why, in one line. */
  readonly text: string;
  /**
   * What it offers: to `try` again a change known not to have gone, or only to `check` again
   * whether one went that nobody knows about. Nothing where asking again could do no good.
   */
  readonly again?: 'try' | 'check' | undefined;
}

/** A change as its card tells of it: with whose it is, where it was refused. */
type Told = ActRow & Pick<Act, 'as'>;

/**
 * What a thread's card says of the change asked of it, if anything: that it didn't go, or may not
 * have, until the reader dismisses the note. Nothing once the thread shows what was asked anyway.
 */
export function actNote(
  row: Told | undefined,
  thread: ThreadRow,
  isClosed: boolean,
): ActNote | undefined {
  if (!row) return undefined;
  return noteOf(row, showsDone(row, thread), isClosed);
}

/** What's on its way of view `view`'s thread or comment `key`, which refuses another, if anything. */
export function atWork(view: string, key: string): string | undefined {
  const act = acting.get(view).get(key);
  return underWay(act) && act.done !== true ? AT_WORK[act.change] : undefined;
}

/** Why a thread can't be resolved yet: the review its comments came in is on its way. */
const SUBMITTING = 'Submitting…';

/** What a note is titled once a change is known not to have gone, or a toast once `count` are. */
const NOT_DONE: Readonly<Record<ActRow['change'], (count?: number) => string>> = {
  resolve: (count = 1) => `Couldn’t resolve ${count === 1 ? 'the thread' : `${count} threads`}`,
  unresolve: (count = 1) => `Couldn’t unresolve ${count === 1 ? 'the thread' : `${count} threads`}`,
  delete: (count = 1) => `Couldn’t delete ${count === 1 ? 'the comment' : `${count} comments`}`,
};

/** What a card, or the box it was typed in, says when an edit of a comment couldn't start. */
export const COULDNT_EDIT = 'Couldn’t edit the comment';

/** What a change nobody knows went is, after what it was. */
const UNCONFIRMED = ' not confirmed';

/** What a note is titled while nobody knows whether a change went, or a toast whether `count` did. */
const NOT_CONFIRMED: Readonly<Record<ActRow['change'], (count?: number) => string>> = {
  resolve: (count = 1) => (count === 1 ? 'Resolve' : `${count} resolves`) + UNCONFIRMED,
  unresolve: (count = 1) => (count === 1 ? 'Unresolve' : `${count} unresolves`) + UNCONFIRMED,
  delete: (count = 1) => (count === 1 ? 'Delete' : `${count} deletes`) + UNCONFIRMED,
};

/** What `count` changes that stand as `row` does are titled, on its card or in a toast. */
function titleOf(row: ActRow, count?: number): string {
  return (row.stands === 'notDone' ? NOT_DONE : NOT_CONFIRMED)[row.change](count);
}

/**
 * Why `count` changes that stand as `row` does didn't go, or aren't known to have, on a card or in a
 * toast. Of one that may have gone and been taken back since, how its thread is now.
 */
function whyOf({ refusal, change, stands, as, earlier }: Told, count = 1): string {
  if (refusal) return actReason(refusal, change, as, count);
  if (stands === 'notShown' && change === 'unresolve') {
    return count === 1 ? 'The thread is resolved now.' : 'The threads are resolved now.';
  }
  if (stands === 'notShown') {
    return count === 1 ? 'The thread isn’t resolved now.' : 'The threads aren’t resolved now.';
  }
  return earlier === true ? 'GitHub hadn’t answered before Lo quit.' : 'GitHub didn’t respond.';
}

/**
 * What a card says of the change `row` asked of it, if anything: nothing while it's on its way, when
 * the card shows it as done, nor once it's done (`asked`), or the reader dismissed the note. One
 * GitHub doesn't show offers to try it again, unless it was refused for good; one Lo couldn't look
 * for, to look again whether it went, as a comment's does.
 */
export function noteOf(row: Told, asked: boolean, isClosed: boolean): ActNote | undefined {
  if (isClosed || asked || underWay(row)) return undefined;
  const { refusal, stands } = row;
  const again = stands === 'unknown' ? 'check' : 'try';
  const isForGood = refusal !== undefined && FOR_GOOD.has(refusal.kind);
  return { title: titleOf(row), text: whyOf(row), again: isForGood ? undefined : again };
}

/**
 * What the mark of view `view`'s thread `row` says of a change the reader asked of it that didn't
 * go, or may not have, while its card says so: the card's title for it, lower case, as a mark's
 * name says it after `·`, "resolve not confirmed". Nothing otherwise.
 */
export function failureOf(view: string, row: ThreadRow): string | undefined {
  const asked = acting.get(view).get(row.id);
  const title =
    threw.get(view).get(row.id)?.title ??
    (asked && actNote(asked, row, closedActs.get(view).has(noteKey(asked))))?.title;
  return title && title.charAt(0).toLowerCase() + title.slice(1);
}

/** What each view's marks said of failed changes as its threads were last marked, by thread. */
const marked = new Map<string, string>();

/** What view `view`'s marks say of failed changes now, as one line a thread, to tell a change by. */
function failuresIn(view: string): string {
  const rows = held.get(view).threads?.threads ?? [];
  const keys = new Set([...threw.get(view).keys(), ...acting.get(view).keys()]);
  return rows
    .flatMap((row) => {
      const failure = keys.has(row.id) ? failureOf(view, row) : undefined;
      return failure === undefined ? [] : [`${row.id} ${failure}`];
    })
    .join('\n');
}

/**
 * View `view`'s `threads`, each mark saying what failed of a change asked of its thread while its
 * card says so ({@link failureOf}): `threads` itself where none did.
 */
export function markFailures(view: string, threads: readonly ThreadView[]): readonly ThreadView[] {
  marked.set(view, failuresIn(view));
  const rows = held.get(view).threads?.threads;
  if (!rows || (threw.get(view).size === 0 && acting.get(view).size === 0)) return threads;
  return threads.map((thread) => {
    const row = rows.find((each) => each.id === thread.id);
    const failure = row && failureOf(view, row);
    return failure === undefined || !thread.mark
      ? thread
      : { ...thread, mark: { ...thread.mark, failed: failure } };
  });
}

/**
 * Calls `changed` with each view whose marks no longer say what failed as its cards do, as a change
 * fails, is asked again, or its note is dismissed, so its threads are marked again.
 */
export function followFailures(changed: (view: string) => void): void {
  const check = () => {
    for (const [view, was] of marked) {
      const now = failuresIn(view);
      if (now === was) continue;
      marked.set(view, now);
      changed(view);
    }
  };
  acting.subscribe(check);
  threw.subscribe(check);
  closedActs.subscribe(check);
}

/** The toast's button that shows a thread whose card wasn't on screen to say what failed. */
const SHOW_THREAD = 'Show thread';

/**
 * Whether what `selector` finds is on screen in view `view`, to say what came of a change: a
 * thread's card, wherever a code view draws it, under its line, in a popover pinned or previewed, or
 * in an overview's code block; or the note on a comment in the timeline.
 */
function shownIn(view: string, selector: string): boolean {
  if (activeTab()?.id !== view) return false;
  return [...document.querySelectorAll(selector)].some(seen);
}

/** The cards of thread `thread`, as the page has them. */
function cardsOf(thread: string): string {
  return `[data-thread-id="${CSS.escape(thread)}"]`;
}

/** Whether what `act` was asked of in view `view` is on screen, to say what came of it. */
function saysSo(view: string, { thread, comment }: ActRow): boolean {
  const note = `[data-lo-act-note="${CSS.escape(comment ?? '')}"]`;
  return shownIn(view, thread === null ? note : cardsOf(thread));
}

/**
 * Whether some of `element` is on screen: drawn and visible, not in a view kept unseen and inert,
 * as a middle view not shown is, and not scrolled out of anything that clips it.
 */
function seen(element: Element): boolean {
  if (
    typeof element.checkVisibility === 'function' &&
    !element.checkVisibility({ visibilityProperty: true })
  ) {
    return false;
  }
  if (element.closest('[inert]') !== null) return false;
  const drawn = element.getBoundingClientRect();
  if (drawn.width === 0 || drawn.height === 0) return false;
  if (drawn.bottom <= 0 || drawn.top >= window.innerHeight) return false;
  for (let box = element.parentElement; box; box = box.parentElement) {
    if (getComputedStyle(box).overflowY === 'visible') continue;
    const clip = box.getBoundingClientRect();
    if (drawn.bottom <= clip.top || drawn.top >= clip.bottom) return false;
  }
  return true;
}

/** The pull request a toast is of: its view, and what it's `named`, where Lo knows it. */
interface Of {
  readonly id: string;
  readonly named?: Pick<PullTab, 'owner' | 'repo' | 'number'> | undefined;
}

/**
 * `title` as a toast says it, naming its pull request where another tab, or layer, is on screen: by
 * its number there, with its repo where what's on screen is of another.
 */
function titledOf({ id, named }: Of, title: string): string {
  const tab = activeTab();
  if (!named || tab?.id === id) return title;
  const { owner, repo, number } = named;
  const here = tab?.kind === 'pull' && tab.owner === owner && tab.repo === repo;
  return here ? `${title} on #${number}` : `${title} on ${owner}/${repo}#${number}`;
}

/** A toast's button that shows view `view`'s thread `thread`, whose card offers what to do. */
function showing(view: string, thread: string): ToastAction {
  return { label: SHOW_THREAD, onClick: () => showActed(view, thread) };
}

/**
 * The comment on each view's pull request itself that a toast's button asked for, with what the reader
 * had done by then: its card, once it's drawn, takes the keyboard if they've done nothing since.
 */
export const wantedOnPull = tabState<
  { readonly comment: string; readonly inputs: number } | undefined
>(() => undefined);

/** {@link showing}, for comment `comment` on the pull request itself, in its timeline. */
function showingOnPull(view: string, comment: string): ToastAction {
  return {
    label: SHOW_COMMENT,
    onClick() {
      const inputs = inputsSoFar();
      showTabOf(view).then(
        () => {
          showInstead(view);
          wantedOnPull.set(view, { comment, inputs });
        },
        (error: unknown) => console.error("Lo couldn't show the tab:", error),
      );
    },
  };
}

/** What one toast says of changes alike, while it shows. */
interface Away {
  /** What they're alike in: {@link alikeIn}. */
  readonly alike: string;
  /** What each was asked of, by {@link actKey}, the first first. */
  readonly keys: readonly string[];
  readonly title: string;
  readonly text: string;
}

/** The toasts of changes, those gone since among them until the next. */
let aways: readonly Away[] = [];

/** What the changes one toast says are alike in: their pull request, what was asked, and what came. */
function alikeIn({ id }: Of, row: Told): string {
  const { thread, change, stands } = row;
  return [id, thread === null, change, stands, whyOf(row)].join('|');
}

/** The toast of those alike in `alike`, while it shows. */
function toastOf(alike: string): Away | undefined {
  const now = notices();
  aways = aways.filter((each) =>
    now.some(({ title, body }) => title === each.title && body === each.text),
  );
  return aways.find((each) => each.alike === alike);
}

/** Whether the toast of those alike in `alike`, if it shows, says `row` already. */
function saidAway(alike: string, row: ActRow): boolean {
  return toastOf(alike)?.keys.includes(actKey(row)) === true;
}

/** A toast of changes that didn't go, or may not have: {@link toastAway}. */
interface Toasted {
  /** The pull request they were asked on. */
  readonly of: Of;
  /** The changes, all alike. */
  readonly rows: readonly Told[];
  /** Its button, for the first of them, by {@link actKey}. */
  readonly action?: ((first: string) => ToastAction) | undefined;
  /** Whether one said in it before is over since. */
  readonly over?: ((key: string) => boolean) | undefined;
}

/**
 * Says why in a toast of changes that didn't go, or may not have, at danger tone, or warning where
 * nobody knows whether they went. Those alike are one toast, which says how many, with those it said
 * before that aren't over. Nothing is asked of GitHub from the toast.
 */
function toastAway({ of, rows, action, over }: Toasted): void {
  const [row] = rows;
  if (!row) return;
  const alike = alikeIn(of, row);
  const was = toastOf(alike);
  if (was) withdraw(was.title, was.text);
  const left = was?.keys.filter((key) => over?.(key) !== true) ?? [];
  const keys = [...new Set([...left, ...rows.map(actKey)])];
  const [first = actKey(row)] = keys;
  const title = titledOf(of, titleOf(row, keys.length));
  const text = whyOf(row, keys.length);
  aways = [...aways.filter((each) => each !== was), { alike, keys, title, text }];
  notify(title, text, {
    action: action?.(first),
    tone: row.stands === 'notDone' ? 'danger' : 'warning',
  });
}

/**
 * Says in a toast that `asked`, a change of tab `tab`'s asked as account `as`, was refused, where
 * nothing in the tab will: its thread is gone, its tab closed, or it acts as another account since.
 */
function refusedAway(
  tab: PullTab,
  { thread, comment, change }: Omit<ActRow, 'stands'>,
  refusal: ActRefusal,
  as: string,
): void {
  const row = { thread, comment, change, stands: 'notDone' as const, refusal, as };
  toastAway({ of: { id: tab.id, named: tab }, rows: [row] });
}

/** Has a screen reader say `note`, which a card shows from the start with its words on it. */
function hear(note: ActNote | undefined): void {
  if (note) tell(`${note.title}. ${note.text}`);
}

/**
 * How long a comment that comes back has to be drawn before Lo looks whether it's on screen, in
 * milliseconds.
 */
const DRAWN_AGAIN = 100;

/**
 * Says that `act`, a change of view `view`'s the reader saw go, didn't, or may not have, once what
 * it was asked of is drawn as it was: on its card, which a screen reader hears, or in a toast where
 * the card isn't on screen. Nothing where the thread shows what was asked anyway, nor where the review
 * that waited for it says it ({@link saysReview}), or a toast already ({@link sayUnsaidActs}), unless
 * it's `anew`, as one asked again and refused again.
 */
function sayBack(view: string, act: Act, anew = false): void {
  // Asked again since, or dismissed with its tab.
  const isOver = (key: string) => {
    const now = acting.get(view).get(key);
    return !now || now.change !== act.change || now.stands !== act.stands;
  };
  const say = () => {
    if (isOver(actKey(act)) || saysReview(view, act.comment)) return;
    const row = held.get(view).threads?.threads.find(({ id }) => id === act.thread);
    const note = act.thread === null ? noteOf(act, false, false) : row && actNote(act, row, false);
    if (!note) return;
    if (saysSo(view, act)) hear(note);
    else {
      const of = { id: view, named: namedIn(view) };
      if (!anew && saidAway(alikeIn(of, act), act)) return;
      const show = act.thread === null ? showingOnPull : showing;
      toastAway({ of, rows: [act], action: (first) => show(view, first), over: isOver });
    }
  };
  if (act.change === 'delete') setTimeout(say, DRAWN_AGAIN);
  else say();
}

/**
 * Says each change that didn't go, or may not have, and that ended with no window to hear it, in a
 * toast for those alike, once that sends no other away: as this one opens, and as main says there's
 * one. Its button shows the thread, or the pull request, opened again as whoever pressed it where it
 * isn't open: the card says the rest.
 */
export function sayUnsaidActs(): void {
  onceRoom(sayNext)
    .then((said) => {
      if (said) sayUnsaidActs();
    })
    .catch((error: unknown) => {
      console.error("Lo couldn't ask which changes to threads didn't go:", error);
    });
}

/** The pull request a change no window heard the end of was asked on, as its toast says it. */
function ofUnsaid({ pull, as, view }: UnsaidAct): Of {
  return { id: view ?? `${as} on ${pull.owner}/${pull.repo}#${pull.number}`, named: pull };
}

/**
 * Says the first of them, with those alike, and says whether there was one. Main keeps each until
 * it's said here.
 */
async function sayNext(): Promise<boolean> {
  const unsaid = (await main().unsaidActs()).map((each) => {
    const { as, act } = each;
    const row: Told = { ...act, as };
    return { ...each, row, alike: alikeIn(ofUnsaid(each), row) };
  });
  const [next] = unsaid;
  if (!next) return false;
  const all = unsaid.filter(({ alike }) => alike === next.alike);
  // One whose card says so already, or whose toast does, as in a tab open since it was asked.
  const left = all.filter(
    ({ view, act }) => !saidAway(next.alike, act) && (view === null || !saysSo(view, act)),
  );
  const [first] = left;
  if (first) {
    // Its thread may be what's gone.
    const there = first.act.thread !== null && first.act.refusal?.kind !== 'gone';
    toastAway({
      of: ofUnsaid(first),
      rows: left.map(({ row }) => row),
      action: (thread) => ({
        label: there ? SHOW_THREAD : `Open #${first.pull.number}`,
        onClick: () => showUnsaid(first, there ? thread : undefined),
      }),
    });
  }
  const acts = all.map(({ pull, as, act }) => ({ pull, as, node: actKey(act) }));
  await main().saidActs({ acts });
  return true;
}

/**
 * The button of a toast of `unsaid`: its pull request comes on screen, opened again as whoever
 * pressed it where no view shows it, and `thread` in it ({@link enterOnce}).
 */
function showUnsaid({ pull, as, view }: UnsaidAct, thread: string | undefined): void {
  if (view !== null && tabHolding(view) && thread !== undefined) {
    showActed(view, thread);
    return;
  }
  const inputs = inputsSoFar();
  main()
    .openAgain({ pull, as })
    .then((opened) => {
      if (thread !== undefined) enterOnce(opened, thread, inputs);
    })
    .catch((error: unknown) => {
      console.error("Lo couldn't open a pull request again:", error);
      notify(`Couldn’t open #${pull.number}`, '', { details: saidBy(error) });
    });
}

/**
 * A toast's "Show thread": the thread in its view's diff, which comes on screen first, its popover
 * pinned, focus on its line ({@link enterOnce}).
 */
export function showActed(view: string, thread: string): void {
  const inputs = inputsSoFar();
  showTabOf(view).then(
    () => enterOnce(view, thread, inputs),
    (error: unknown) => console.error("Lo couldn't show the tab:", error),
  );
}

/**
 * Shows thread `thread` of view `view` as the threads panel does, compared first where the diff on
 * screen doesn't have it: once its tab is on screen, with what says where the thread is, unless the
 * reader has done anything since `inputs`.
 */
function enterOnce(view: string, thread: string, inputs: number): void {
  const stops: (() => void)[] = [];
  let over = false;
  const look = (): void => {
    if (over) return;
    const moved = inputsSoFar() !== inputs;
    const tab = activeTab();
    const there = tab?.kind === 'pull' && tab.id === view ? tab : undefined;
    if (!moved && !(there && canEnter(view, thread))) {
      // Its diff says where the thread is, whichever view the tab opened on.
      if (there && !diffOnScreen(view)) showDiff(view);
      return;
    }
    over = true;
    for (const stop of stops) stop();
    if (there && !moved) enterThread(there, thread);
  };
  // Once what came is drawn.
  const soon = () => queueMicrotask(look);
  stops.push(onActiveTab(soon), held.subscribe(soon), onDiffState(view, soon), onRevisions(soon));
  look();
}

/** A key's target that names a thread, or may, as `]t` or the cursor's line does. */
export type ThreadKeyTarget = LineTarget | HeaderTarget | ThreadTarget;

/**
 * The thread `target` names in view `view`'s diff, as main last sent it: the thread a card, the
 * panel or `]t` named, or the only one the diff draws under the cursor's line, or under the
 * header. Why there's none to act on otherwise, as while the comment that starts it is on its way.
 */
export function threadFor(view: string, target: ThreadKeyTarget): ThreadRow | string {
  const row = drawnFor(view, target);
  return typeof row !== 'string' && isGoing(row.id) ? AT_WORK.comment : row;
}

/** The thread `target` names, as {@link threadFor} finds it, even one whose comment is on its way. */
function drawnFor(view: string, target: ThreadKeyTarget): ThreadRow | string {
  let id: string | undefined;
  if (target.kind === 'thread' || target.thread !== undefined) id = target.thread;
  else {
    const diff = writingDiff(view);
    if (!diff) return noDiff(view);
    const under = diff.threadsDrawn(
      target.kind === 'header'
        ? { file: target.file }
        : {
            file: target.at.file,
            side: target.at.side,
            line: 'line' in target.at ? target.at.line : target.at.to,
          },
    );
    if (under.length > 1) return `Go to one of the ${under.length} threads first`;
    id = under[0];
    if (id === undefined) {
      return target.kind === 'header' ? 'No thread on this file' : 'No thread on this line';
    }
  }
  const rows = held.get(view).threads?.threads ?? [];
  const row = id === undefined ? undefined : threadNamed(rows, id);
  return row ?? 'That thread was deleted elsewhere';
}

/** The tab's thread `target` names, as `find` finds it, or says why there's none. */
function found(
  tab: PullTab,
  target: ThreadKeyTarget,
  find: typeof threadFor = threadFor,
): ThreadRow | undefined {
  const can = canWrite(tab.id);
  if (can !== true) {
    refuse(can);
    return undefined;
  }
  const row = find(tab.id, target);
  if (typeof row === 'string') {
    refuse(row);
    return undefined;
  }
  return row;
}

/** Whether `target` is a thread's row in a list, which nothing can be written in. */
function isRow(target: ThreadKeyTarget): boolean {
  return target.kind === 'thread' && target.row === true;
}

/** `r`: a reply box in the thread, right after its card, which opens first if it's collapsed. */
export function reply(tab: PullTab, target: ThreadKeyTarget): void {
  const row = found(tab, target);
  if (!row) return;
  if (!row.viewerCanReply) {
    refuse(noReply(loginOf(tab.id)));
    return;
  }
  const place = { kind: 'reply', thread: row.id } as const;
  if (isRow(target)) {
    writeFromRow(tab, row.id, { place: () => place, how: 'review' });
    return;
  }
  const where = whereToWrite(tab.id, row.id);
  if (typeof where === 'string') {
    refuse(where);
    return;
  }
  knowPull(tab);
  where.open(place, '');
}

/**
 * `c` or `C` on a thread: a box for another comment on the line it's on, or its file, as the key
 * opens there. In an overview's code block's popover that's the block's line, and otherwise the
 * diff's.
 */
export function commentThere(tab: PullTab, target: ThreadTarget, how: Send): void {
  const row = found(tab, target, drawnFor);
  if (!row) return;
  const view = tab.id;
  if (isRow(target)) {
    // Until the diff shows the thread, it's on the head whose diff will.
    const on = comparisonFor(row, revisionsOf(view));
    const commit = 'head' in on ? on.head : headOnScreen(view);
    if (commit === undefined) refuse(noDiff(view));
    else writeFromRow(tab, row.id, { place: () => placeBeside(view, row, commit), how });
    return;
  }
  const block = blockAsked(view, row.id);
  const home = block && homeInBlock(view, block, row.id);
  if (block && home?.kind === 'block') {
    const { side, to } = home.block.at;
    const at = { file: block.block.file, side, line: to };
    void commentOnBlock(tab, { kind: 'line', at }, how);
    return;
  }
  const at = shownAt(view, row.id);
  if (at === undefined || !diffOnScreen(view)) {
    refuse(NOT_HERE);
    return;
  }
  const on: LineTarget | HeaderTarget =
    'line' in at ? { kind: 'line', at } : { kind: 'header', file: at.file, side: 'new' };
  void commentOn(tab, on, how);
}

/**
 * Where a reply's or an edit's box is written: `open` opens the box at `place` with `draft`, and
 * says whether it opened.
 */
interface Writer {
  open(place: DraftPlaceRow, draft: string): boolean;
}

/**
 * The code block of view `view`'s overview that something is asked of thread `thread` in, if it's
 * one. Asked for in the diff, as with the code beside, it's the diff's, whatever a block has pinned.
 */
function blockAsked(view: string, thread: string): ReturnType<typeof writingBlockAsked> {
  return writingBlockAsked(view, thread, writingDiff(view)?.hasFocus() ?? false);
}

/**
 * Where a reply's or an edit's box in thread `thread` of view `view` is written, or why nowhere:
 * asked for on an overview's code block that shows the thread, beside lines, in the block's
 * popover; otherwise, as where the block can't draw the box, in the diff on screen ({@link inDiff}).
 */
function whereToWrite(view: string, thread: string): Writer | string {
  const block = blockAsked(view, thread);
  const home = block && homeInBlock(view, block, thread);
  const diff = inDiff(view, thread, block !== undefined);
  if (!home) return diff;
  return {
    open(place, draft) {
      if (openInBlock(view, home, place, draft, block)) return true;
      // The block couldn't draw it, as on a line it holds out of sight, and nothing's open for it
      // there.
      if (typeof diff !== 'string') return diff.open(place, draft);
      refuse(diff);
      return false;
    },
  };
}

/**
 * The diff on screen, as where a reply's or an edit's box in thread `thread` of view `view` is
 * written, where it shows the thread. Or why not: asked for on an overview's code block,
 * `fromBlock`, with the diff not on screen, to go to the diff first; otherwise, that the diff
 * doesn't have the thread. A diff drawn but hidden is none: its boxes are out of reach.
 */
function inDiff(view: string, thread: string, fromBlock: boolean): Writer | string {
  const diff = diffOnScreen(view) ? writingDiff(view) : undefined;
  if (!diff) return fromBlock ? noDiff(view) : NOT_HERE;
  if (shownAt(view, thread) === undefined) return NOT_HERE;
  return {
    open(place, draft) {
      diff.openThread(thread, true);
      return openAt(view, diff, IN_DIFF, place, 'review', draft) !== undefined;
    },
  };
}

/**
 * The page on GitHub of the comment `target` names in its thread in view `view`, as the ring in a
 * popover or a comment's own menu does, or of the thread's first; or why there's none to open yet.
 */
export function pageOf(
  view: string,
  target: ThreadTarget,
): { readonly url: string } | { readonly why: string } {
  const row = drawnFor(view, target);
  if (typeof row === 'string') return { why: row };
  const named = target.comment === undefined ? undefined : commentNamed(row, target.comment);
  const url = (named ?? row.comments[0])?.url;
  // One on its way has no page until GitHub has it.
  return url ? { url } : { why: AT_WORK.comment };
}

/** Whether every comment of a thread waits in your pending review: nothing's on GitHub yet. */
function pendingOnly(row: ThreadRow): boolean {
  return row.comments.every((each) => each.state === 'PENDING');
}

/** Says why a change asked as account `as` wasn't made. */
function refused(refusal: ActRefusal, doing: Doing, as: string | undefined): void {
  refuse(actText(refusal, doing, as));
}

/**
 * A change asked of a thread, or of a comment on the pull request itself, that failed in Lo before
 * GitHub had it, as its card says it until it's asked again: what wasn't done, what came back, and
 * the one thing to do.
 */
export interface Threw {
  /** What wasn't done: "Couldn’t resolve the thread". */
  readonly title: string;
  /** What came back, as it came, behind Details. */
  readonly details: string;
  /** "Try again", which asks again; or "Check again", which only looks, where it may have gone. */
  readonly again: 'try' | 'check';
  /** What its button does. */
  readonly run: () => void;
}

/** Each view's changes whose write failed in Lo, by thread, or by comment on the pull request. */
export const threw = tabState<ReadonlyMap<string, Threw>>(() => new Map());

/**
 * Says on the card of view `view`'s thread or comment `key` that the change asked of it failed,
 * with `error`, what came back: its title, and `again`, the button that runs `run`. Said once, on
 * the card, which a screen reader hears as an alert.
 */
export function failed(
  view: string,
  key: string,
  title: string,
  error: unknown,
  run: () => void,
  again: Threw['again'] = 'try',
): void {
  console.error(`Lo couldn't change ${key}:`, error);
  const details = error instanceof Error ? error.message : String(error);
  threw.update(view, (was) => new Map(was).set(key, { title, details, again, run }));
  // A thread's card that isn't on screen can't say it.
  const inThread = held.get(view).threads?.threads.some((each) => each.id === key);
  if (inThread !== true || shownIn(view, cardsOf(key))) return;
  notify(titledOf({ id: view, named: namedIn(view) }, title), '', {
    action: showing(view, key),
    details,
    tone: again === 'check' ? 'warning' : 'danger',
  });
}

/**
 * Says in a toast that a change asked as the account a view acted as before failed, with `error`,
 * what came back: its card is another account's now, and offers nothing to do about it.
 */
export function failedBefore(title: string, error: unknown): void {
  console.error("Lo couldn't change what was asked as another account:", error);
  notify(title, '', { details: error instanceof Error ? error.message : String(error) });
}

/** Takes away what the card of view `view`'s thread or comment `key` says of a write that failed. */
export function unfailed(view: string, key: string): void {
  if (!threw.get(view).has(key)) return;
  threw.update(view, (was) => {
    const now = new Map(was);
    now.delete(key);
    return now;
  });
}

/** `x`: resolves the thread, or unresolves it once it's resolved, where GitHub lets you. */
export function resolve(tab: PullTab, target: ThreadKeyTarget): void {
  const row = found(tab, target);
  if (row) void resolveThread(tab, row);
}

/** Resolves thread `row` of tab `tab`, or unresolves it once it's resolved: `x` on it anywhere. */
export async function resolveThread(tab: PullTab, row: ThreadRow): Promise<void> {
  const view = tab.id;
  // One at a time.
  const busy = atWork(view, row.id);
  if (busy !== undefined) {
    refuse(busy);
    return;
  }
  const resolved = !row.resolved;
  const doing = resolved ? 'resolve' : 'unresolve';
  if (pendingOnly(row)) {
    refuse('Submit your review to resolve this thread');
    return;
  }
  // Its review is on its way.
  const read = rowsSaid(view).find(({ id }) => id === row.id);
  if (read && pendingOnly(read)) {
    refuse(SUBMITTING);
    return;
  }
  if (!(resolved ? row.viewerCanResolve : row.viewerCanUnresolve)) {
    refused({ kind: 'cantResolve', resolved }, doing, loginOf(view));
    return;
  }
  const away = offline(view);
  if (away !== undefined) {
    refuse(away);
    return;
  }
  const as = loginOf(view);
  if (as === undefined) {
    refuse(SIGN_IN);
    return;
  }
  unfailed(view, row.id);
  const asked = { thread: row.id, comment: null, change: doing } as const;
  const ask = begin(view, asked);
  let answeredYet = false;
  try {
    const outcome = await main().resolve({ id: view, as, thread: row.id, resolved });
    answeredYet = true;
    // An answer that comes once the view acts as another account is of none of its changes.
    const kept = !actsAsAnother(view, as) && answered(view, ask, outcome, as);
    if (!kept && outcome.kind === 'refused') refusedAway(tab, asked, outcome.refusal, as);
  } catch (error) {
    if (actsAsAnother(view, as)) {
      failedBefore(NOT_DONE[doing](), error);
      return;
    }
    if (!answeredYet) answersOf(view).answered(ask, false);
    put(view, row.id, undefined);
    failed(view, row.id, NOT_DONE[doing](), error, () => {
      const now = threadFor(view, { kind: 'thread', thread: row.id });
      if (typeof now === 'string') refuse(now);
      else if (now.resolved !== resolved) void resolveThread(tab, now);
    });
  }
}

/**
 * Your comment in `row` that `change` acts on: `comment` where its menu or the ring names it, or
 * your newest. Why there's none otherwise, in the words that refuse it, as for one on its way,
 * unless that waits for a file, which an edit takes back, or one Lo looks whether it deleted; nothing
 * while the view acts as nobody.
 */
function chosenIn(
  view: string,
  row: ThreadRow,
  change: 'edit' | 'delete',
  comment?: string,
): ThreadComment | string | undefined {
  const login = loginOf(view);
  if (login === undefined) return undefined;
  const thread = threadOf(row);
  let chosen;
  if (comment === undefined) {
    chosen = newestYours(thread, login, change);
  } else {
    const id = commentNamed(row, comment)?.id;
    const named = thread.comments.find((each) => each.id === id);
    if (!named) return actText({ kind: 'gone' }, change, login);
    chosen = changeRefusal(named, login, change) ?? named;
  }
  if (!('refusal' in chosen)) {
    if (change === 'edit' && waitsForFile(view, chosen.id)) return chosen;
    if (isGoing(chosen.id)) return AT_WORK.comment;
    const act = acting.get(view).get(row.id);
    if (isBack(act) && act?.comment === chosen.id) return AT_WORK.delete;
    return isSaving(view, chosen.id) ? AT_WORK.edit : chosen;
  }
  switch (chosen.refusal) {
    case 'noneOfYours':
      if (thread.comments.length > 1) return 'None of these comments are yours';
      return actText({ kind: 'theirs', author: thread.comments[0]?.author ?? null }, change, login);
    case 'theirs':
      return actText({ kind: 'theirs', author: chosen.author ?? null }, change, login);
    case 'notAllowed':
      return actText({ kind: 'notAllowed', reasons: [] }, change, login);
    default:
      chosen satisfies never;
      return actText({ kind: 'notAllowed', reasons: [] }, change, login);
  }
}

/** Your comment in `row` that `change` acts on, as `chosenIn` finds it, saying why there's none. */
function yours(
  view: string,
  row: ThreadRow,
  change: 'edit' | 'delete',
  comment?: string,
): ThreadComment | undefined {
  const chosen = chosenIn(view, row, change, comment);
  if (typeof chosen !== 'string') return chosen;
  refuse(chosen);
  return undefined;
}

/** Whether every thread of view `view` has been read whole: none of your comments is left out. */
function allRead(view: string): boolean {
  const { threads } = held.get(view);
  return threads?.status === 'ready' && threads.missing === 0;
}

/**
 * Why `change` can't be made to the comment `target` names, as a right-click on it or its `⋯` does,
 * or a line under a review in the timeline, or to your newest in a thread `target` names whole, for
 * its menu to dim Edit or Delete with: it isn't yours, none in the thread is, GitHub doesn't let
 * you, or it's gone. Nothing where it can, or while a comment of yours may be one Lo hasn't read.
 */
export function whyNotOn(
  view: string,
  target: ThreadKeyTarget,
  change: 'edit' | 'delete',
): string | undefined {
  if (target.kind !== 'thread') return undefined;
  if (target.comment === undefined && !allRead(view)) return undefined;
  const row = drawnFor(view, target);
  if (typeof row === 'string') return row;
  const chosen = chosenIn(view, row, change, target.comment);
  return typeof chosen === 'string' ? chosen : undefined;
}

/**
 * `i`: a box with your newest comment in the thread, or the one a card's Edit named, right after
 * its card, to edit it. What it starts from is GitHub's text as the card shows it, kept with the
 * draft, and the edit is saved over it only if GitHub still has it. One that waits for a file to
 * upload is back in its own box, which on its thread's row is only while the diff shows it.
 */
export async function edit(tab: PullTab, target: ThreadKeyTarget, comment?: string): Promise<void> {
  const view = tab.id;
  const row = found(tab, target, drawnFor);
  if (!row) return;
  const chosen = yours(view, row, 'edit', comment);
  if (!chosen) return;
  const back = isRow(target) && waitsForFile(view, chosen.id) ? inDiff(view, row.id, true) : '';
  if (typeof back === 'string' && back !== '') {
    refuse(back);
    return;
  }
  if (takeBack(view, chosen.id)) return;
  const as = loginOf(view);
  if (as === undefined) {
    refuse(SIGN_IN);
    return;
  }
  const place = { kind: 'edit' as const, thread: row.id, comment: chosen.id };
  const { body: text } = chosen;
  /** Has main start a draft of the edit, or tells the reader why it can't, and says that. */
  const start = async (): Promise<string | undefined> => {
    unfailed(view, row.id);
    try {
      const outcome = await main().editing({ id: view, as, place, base: text });
      if (outcome.kind !== 'refused') return undefined;
      refused(outcome.refusal, 'edit', as);
      return actText(outcome.refusal, 'edit', as);
    } catch (error) {
      if (actsAsAnother(view, as)) failedBefore(COULDNT_EDIT, error);
      else failed(view, row.id, COULDNT_EDIT, error, () => void edit(tab, target, chosen.id));
      return COULDNT_EDIT;
    }
  };
  if (isRow(target)) {
    writeFromRow(tab, row.id, { place: () => place, how: 'review', text, start });
    return;
  }
  const asked = whereToWrite(view, row.id);
  if (typeof asked === 'string') {
    refuse(asked);
    return;
  }
  // A draft of the edit kept from before stays, whatever comes; one main starts now goes if no box
  // opens for it.
  const started = !hasBox(view, place);
  const inputs = inputsSoFar();
  if ((await start()) !== undefined) return;
  // The reader moved on meanwhile, by a key, a click or the wheel, as to another tab, which may
  // have closed, or to another account, or where it's written went: nothing opens, what they typed
  // went where it went, and the draft main started goes, as an untouched edit's does as its box
  // closes.
  const moved = inputsSoFar() !== inputs || activeTab()?.id !== view || actsAsAnother(view, as);
  const where = moved ? undefined : whereToWrite(view, row.id);
  if (where !== undefined && typeof where !== 'string') {
    knowPull(tab);
    if (where.open(place, text)) return;
  }
  if (started) dropStartedEdit(view, place, as);
}

/** What the dialog that asks before a comment is deleted shows, while it's open. */
export interface DeleteAsking {
  readonly tab: PullTab;
  /** The account it's asked as. */
  readonly as: string;
  /** Its thread: none for a comment on the pull request itself. */
  readonly thread: string | null;
  readonly comment: string;
  /** Its text, as the card shows it. */
  readonly body: string;
  readonly pending: boolean;
  /** It's its thread's only comment: the thread is deleted with it. */
  readonly onlyComment: boolean;
  /** Which comment it is, asked for on its thread's row, which may show another's words. */
  readonly which?: string | undefined;
}

let asking: DeleteAsking | undefined;
const listeners = new Set<() => void>();

/** Opens the question to delete a comment, or closes it. */
export function setAsking(next: DeleteAsking | undefined): void {
  asking = next;
  for (const listener of listeners) listener();
}

/** The question open now, if one is. */
export function deleteAsking(): DeleteAsking | undefined {
  return asking;
}

export function subscribeAsking(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * `dd`: asks before deleting your newest comment in the thread, or the one a card's Delete named.
 * Nothing goes until the dialog's Delete is pressed.
 */
export function remove(tab: PullTab, target: ThreadKeyTarget, comment?: string): void {
  const row = found(tab, target);
  if (!row) return;
  // One at a time.
  const busy = atWork(tab.id, row.id);
  if (busy !== undefined) {
    refuse(busy);
    return;
  }
  const chosen = yours(tab.id, row, 'delete', comment);
  if (!chosen) return;
  // Nothing would go: it's refused now, not after the question.
  const away = offline(tab.id);
  if (away !== undefined) {
    refuse(away);
    return;
  }
  const as = loginOf(tab.id);
  if (as === undefined) return;
  const facts = deleteFacts(threadOf(row), chosen, undefined);
  setAsking({
    tab,
    as,
    thread: row.id,
    comment: chosen.id,
    body: chosen.body,
    pending: facts.pending,
    onlyComment: facts.onlyComment,
    which: isRow(target) ? whichComment(row, refsIn(tab.id)(row), chosen.id, as) : undefined,
  });
}

/** Closes a question asked in view `view`, whose repo is switched to another account. */
export function leaveAsking(view: string): void {
  if (asking?.tab.id === view) setAsking(undefined);
}

/** Closes the question with nothing deleted. */
export function cancelDelete(): void {
  setAsking(undefined);
}

/**
 * Deletes the comment `asked` is about, if GitHub still has it as the question showed it, once the
 * reader has said so and the question has closed. It's gone at once, and its thread with it when it
 * was the only one.
 */
export async function confirmDelete(asked: DeleteAsking): Promise<void> {
  const { tab, as, thread, comment, body, pending, onlyComment } = asked;
  // One at a time: a change asked of it since the question opened is still on its way.
  const busy = atWork(tab.id, thread ?? comment);
  if (busy !== undefined) {
    refuse(busy);
    return;
  }
  const away = offline(tab.id);
  if (away !== undefined) {
    refuse(away);
    return;
  }
  const key = thread ?? comment;
  unfailed(tab.id, key);
  const counted = pending ? reviewSaid(tab.id) : undefined;
  const deleting = { thread, comment, change: 'delete' } as const;
  const ask = begin(tab.id, deleting, counted);
  let answeredYet = false;
  try {
    const outcome = await main().remove({
      id: tab.id,
      as,
      thread,
      comment,
      asked: { body, pending, onlyComment },
    });
    answeredYet = true;
    const kept = !actsAsAnother(tab.id, as) && answered(tab.id, ask, outcome, as);
    if (!kept && outcome.kind === 'refused') refusedAway(tab, deleting, outcome.refusal, as);
    if (outcome.kind === 'done' && thread === null) {
      wrotePull(tab.id, { kind: 'deleted', comment });
    }
  } catch (error) {
    if (actsAsAnother(tab.id, as)) {
      failedBefore(NOT_DONE.delete(), error);
      return;
    }
    if (!answeredYet) answersOf(tab.id).answered(ask, false);
    put(tab.id, key, undefined);
    // Asked again, it asks first again.
    failed(tab.id, thread ?? comment, NOT_DONE.delete(), error, () => {
      if (thread !== null) remove(tab, { kind: 'thread', thread }, comment);
      else setAsking({ ...asked, tab, as: loginOf(tab.id) ?? as });
    });
  }
}

/**
 * Looks again whether the change `row` names went, as its note's "Check again" does: nothing is
 * sent again, and the card shows it as asked meanwhile.
 */
export function checkAgain(tab: PullTab, row: ActRow): void {
  const key = actKey(row);
  const as = loginOf(tab.id);
  unfailed(tab.id, key);
  main()
    .checkAct({ id: tab.id, node: key })
    .catch((error: unknown) => {
      const title = NOT_CONFIRMED[row.change]();
      if (as !== undefined && actsAsAnother(tab.id, as)) failedBefore(title, error);
      else failed(tab.id, key, title, error, () => checkAgain(tab, row), 'check');
    });
}

/**
 * Asks for the change `row` names again, as its note's "Try again" does: the note goes as it's asked
 * for, and stays where it can't be, as while offline.
 */
export function tryAgain(tab: PullTab, row: ActRow): void {
  if (row.thread === null) return;
  const thread = { kind: 'thread' as const, thread: row.thread };
  if (row.change === 'delete') {
    if (row.comment !== null) remove(tab, thread, row.comment);
    return;
  }
  const now = threadFor(tab.id, thread);
  if (typeof now === 'string') {
    refuse(now);
    return;
  }
  // Asked again as it was, unless the thread shows it done now.
  if (now.resolved === (row.change === 'resolve')) return;
  void resolveThread(tab, now);
}
