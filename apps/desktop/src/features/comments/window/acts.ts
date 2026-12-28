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

import { sameLogin } from '@lo/github';
import { deleteFacts, newestYours, changeRefusal, type ThreadComment } from '@lo/review';
import type { Send, ThreadView } from '@lo/ui/code';
import type { HeaderTarget, LineTarget, ThreadTarget } from '@lo/ui/commands';

import { Answers, type Asked } from '../../../window/answers.ts';
import { notices, notify, refuse, withdraw } from '../../../window/commands/notices.tsx';
import { inputsSoFar } from '../../../window/inputs.ts';
import { diffOnScreen, goToThread, writingDiff } from '../../diff/window/shared.ts';
import { writingBlockAsked } from '../../overview/window/shared.ts';
import { revisionsOf } from '../../revisions/window/shared.ts';
import { activeTab, namedIn, showTabOf, tabState, type PullTab } from '../../tab/window/shared.ts';
import {
  type ActOutcome,
  type ActRefusal,
  type ActRow,
  type ActsView,
  type DraftPlaceRow,
  refusedAtOnce,
  type ReviewView,
  type ThreadRow,
} from '../contract.ts';
import { type Act, acting, showsDone, underWay } from './asked.ts';
import {
  type Box,
  canWrite,
  claimBriefly,
  comment as commentOn,
  commentOnBlock,
  dropStartedEdit,
  hasBox,
  homeInBlock,
  IN_DIFF,
  keepWords,
  knowPull,
  loginOf,
  noDiff,
  offline,
  openAt,
  openInBlock,
  openOnHeader,
  placeBeside,
  takeBack,
  waitsForFile,
} from './boxes.ts';
import { writeFromRow } from './fromrow.ts';
import { whichComment } from './list.ts';
import { main } from './main.ts';
import { commentNamed, isGoing, isSaving, threadNamed } from './outbox.ts';
import { comparisonFor, showThread } from './panel.ts';
import { threadOf } from './placing.ts';
import { tell } from './Said.tsx';
import { held, layActs, reviewSaid, rowsSaid, shownAt } from './threads.ts';
import { wrotePull } from './written.ts';
import { actReason, actText, AT_WORK, noReply, NOT_HERE, SIGN_IN, type Doing } from './writing.ts';

/** The changes whose note the reader closed, by view: each by {@link noteKey}. */
export const closedActs = tabState<ReadonlySet<string>>(() => new Set());

/** What a change is kept by: its thread, or the comment on the pull request itself it's to. */
export function actKey(row: Pick<ActRow, 'thread' | 'comment'>): string {
  return row.thread ?? row.comment ?? '';
}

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
      const why = actReason(refusal, act.change, as);
      const again = !FOR_GOOD.has(refusal.kind);
      const back: Act = { ...act, open: false, stands: 'notDone', refused: { why, again } };
      put(view, key, back);
      sayBack(view, back);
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

/** `row`, a change as main says it stands now, where the window had it as `before`, if at all. */
function actFrom(row: ActRow, before: Act | undefined): Act {
  // Another asked of the same thread is a change of its own.
  const same = underWay(before) && before.done !== true && underWay(row);
  return same && before.change === row.change
    ? { ...before, ...row }
    : { ...row, since: before?.stands === row.stands ? before.since : Date.now() };
}

/**
 * What's left of `before`, a change of view `view`'s that main says nothing more of. One asked from
 * here goes with main's answer. One refused stays, for its card to say so. One whose answer was lost
 * went, as main found, and stays as asked until the threads read again show it. Another is in main's
 * threads by now, or didn't go.
 */
function leftOf(view: string, before: Act): Act | undefined {
  if (before.open === true || before.done === true) return before;
  if (before.refused !== undefined) return shows(view, before) ? undefined : before;
  if (before.stands !== 'checking' || shows(view, before)) return undefined;
  return { ...before, done: true };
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
    now.set(key, actFrom(row, before));
  }
  for (const [key, before] of was) {
    if (now.has(key)) continue;
    const left = older.has(key) ? before : leftOf(view.id, before);
    if (left) now.set(key, left);
  }
  const moved = [...new Set([...was.keys(), ...now.keys()])].flatMap((key) => {
    const [before, after] = [was.get(key), now.get(key)];
    const about = after ?? before;
    return about && before?.stands !== after?.stands ? [{ about, before, after }] : [];
  });
  for (const { about } of moved) claim(view.id, about);
  layActs(view.id, now);
  // Said as it comes: the card's note is drawn with its words on it. A change the reader saw go
  // that didn't, or may not have, with its card off screen, in a toast.
  for (const { before, after } of moved) {
    if (!after) continue;
    if (underWay(before)) sayBack(view.id, after);
    else hear(noteOf(after, false, false));
  }
  // A closed note's change is closed while it stands as it did.
  const live = new Set([...now.values()].map(noteKey));
  const closed = closedActs.get(view.id);
  if ([...closed].some((each) => !live.has(each))) {
    closedActs.set(view.id, new Set([...closed].filter((each) => live.has(each))));
  }
}

/** Closes the note of `row`, a change of view `view`'s that didn't go, or may not have. */
export function closeAct(view: string, row: ActRow): void {
  closedActs.update(view, (was) => new Set([...was, noteKey(row)]));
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

/** A change as its card tells of it: with why, where it was refused. */
type Told = ActRow & Pick<Act, 'refused'>;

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

/** What a card says when an edit of one of its comments couldn't start. */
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
 * What a card says of the change `row` asked of it, if anything: nothing while it's on its way, when
 * the card shows it as done, nor once it's done (`asked`), or the reader dismissed the note. One
 * known not to have gone offers to try it again, unless it was refused for good; one nobody knows
 * about, to look again whether it went, as a comment's does.
 */
export function noteOf(row: Told, asked: boolean, isClosed: boolean): ActNote | undefined {
  if (isClosed || asked || underWay(row)) return undefined;
  const title = titleOf(row);
  if (row.refused) {
    const { why, again } = row.refused;
    return { title, text: why, again: again ? 'try' : undefined };
  }
  return {
    title,
    text: 'GitHub didn’t respond.',
    again: row.stands === 'notDone' ? 'try' : 'check',
  };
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
function showing(view: string, thread: string) {
  return { label: SHOW_THREAD, onClick: () => showActed(view, thread) };
}

/** What one toast says of changes alike, while it shows. */
interface Away {
  /** What they're alike in: their view, what was asked, and what came of it. */
  readonly alike: string;
  /** What each was asked of, by {@link actKey}, the first first. */
  readonly keys: readonly string[];
  readonly title: string;
  readonly text: string;
}

/** The toasts of changes, those gone since among them until the next. */
let aways: readonly Away[] = [];

/**
 * Says `text` in a toast of `row`, a change that didn't go, or may not have, asked on the pull
 * request `of`, at danger tone, or warning where nobody knows whether it went. Those alike are one
 * toast, which says how many, leaving out those `over` since. Its "Show thread" shows the first's
 * card, where there's one to `show`: nothing is asked of GitHub from the toast.
 */
function toastAway(
  of: Of,
  row: ActRow,
  text: string,
  show: boolean,
  over: (key: string) => boolean = () => false,
): void {
  const now = notices();
  aways = aways.filter((each) =>
    now.some(({ title, body }) => title === each.title && body === each.text),
  );
  const alike = [of.id, show, row.thread === null, row.change, row.stands, text].join('|');
  const was = aways.find((each) => each.alike === alike);
  if (was) withdraw(was.title, was.text);
  const left = was?.keys.filter((key) => !over(key)) ?? [];
  const keys = [...new Set([...left, actKey(row)])];
  const [first = actKey(row)] = keys;
  const title = titledOf(of, titleOf(row, keys.length));
  aways = [...aways.filter((each) => each !== was), { alike, keys, title, text }];
  notify(title, text, {
    action: show ? showing(of.id, first) : undefined,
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
  const row = { thread, comment, change, stands: 'notDone' as const };
  toastAway({ id: tab.id, named: tab }, row, actReason(refusal, change, as), false);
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
 * the card isn't on screen. Nothing where the thread shows what was asked anyway.
 */
function sayBack(view: string, act: Act): void {
  // Asked again since, or dismissed with its tab.
  const isOver = (key: string) => {
    const now = acting.get(view).get(key);
    return !now || now.change !== act.change || now.stands !== act.stands;
  };
  const say = () => {
    if (isOver(actKey(act))) return;
    const row = held.get(view).threads?.threads.find(({ id }) => id === act.thread);
    const note = act.thread === null ? noteOf(act, false, false) : row && actNote(act, row, false);
    if (!note) return;
    if (saysSo(view, act)) hear(note);
    else {
      const of = { id: view, named: namedIn(view) };
      toastAway(of, act, note.text, act.thread !== null, isOver);
    }
  };
  if (act.change === 'delete') setTimeout(say, DRAWN_AGAIN);
  else say();
}

/**
 * A toast's "Show thread": the thread in its view's diff, which comes on screen first, its popover
 * pinned, focus on its line; compared first where the diff on screen doesn't have it, as the threads
 * panel shows one.
 */
function showActed(view: string, thread: string): void {
  showTabOf(view).then(
    () => {
      const tab = activeTab();
      if (tab?.kind !== 'pull' || tab.id !== view) return;
      if (!goToThread(view, thread)) showThread(tab, thread);
    },
    (error: unknown) => console.error("Lo couldn't show the tab:", error),
  );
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

/** Opens the box at `place` where `where` says, or says why it can't. */
function openIn(tab: PullTab, where: Writer | string, place: DraftPlaceRow): Box | undefined {
  if (typeof where === 'string') {
    refuse(where);
    return undefined;
  }
  knowPull(tab);
  return where.open(place, '');
}

/** `r`: a reply box in the thread, right after its card, which opens first if it's collapsed. */
export function reply(tab: PullTab, target: ThreadKeyTarget): void {
  const row = found(tab, target);
  if (!row) return;
  if (!row.viewerCanReply) {
    refuse(noReply(loginOf(tab.id)));
    return;
  }
  const view = tab.id;
  const place = { kind: 'reply', thread: row.id } as const;
  if (!isRow(target)) {
    openIn(tab, whereToWrite(view, row.id), place);
    return;
  }
  writeFromRow(tab, row.id, {
    name: 'Reply',
    open: () => openIn(tab, inDiff(view, row.id, false), place),
    keep: (words) => keepWords(view, place, words),
  });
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
    writeFromRow(tab, row.id, {
      name: 'Comment',
      open: () => commentBeside(tab, row.id, how),
      keep(words) {
        const on = comparisonFor(row, revisionsOf(view));
        const commit = 'head' in on ? on.head : (row.writtenOn ?? row.currentOn);
        // On no commit GitHub has, there's no line to comment on: they're a reply.
        if (commit === null) keepWords(view, { kind: 'reply', thread: row.id }, words);
        else keepWords(view, placeBeside(row, commit), words, { how });
      },
    });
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
  void commentBeside(tab, row.id, how);
}

/** Opens a box for another comment on what thread `thread` is on in `tab`'s diff on screen. */
async function commentBeside(tab: PullTab, thread: string, how: Send): Promise<Box | undefined> {
  const at = diffOnScreen(tab.id) ? shownAt(tab.id, thread) : undefined;
  if (at === undefined) {
    refuse(NOT_HERE);
    return undefined;
  }
  if ('line' in at) return commentOn(tab, { kind: 'line', at }, how);
  return commentOn(tab, { kind: 'header', file: at.file, side: 'new' }, how);
}

/**
 * Where a reply's or an edit's box is written: `open` opens the box at `place` with `draft`, and
 * hands it back if it opened.
 */
interface Writer {
  open(place: DraftPlaceRow, draft: string): Box | undefined;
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
      const box = openInBlock(view, home, place, draft, block);
      if (box) return box;
      // The block couldn't draw it, as on a line it holds out of sight, and nothing's open for it
      // there.
      if (typeof diff !== 'string') return diff.open(place, draft);
      refuse(diff);
      return undefined;
    },
  };
}

/**
 * The diff on screen, as where a reply's or an edit's box in thread `thread` of view `view` is
 * written, where it shows the thread. Or why not: asked for on an overview's code block,
 * `fromBlock`, with the diff not on screen, to go to the diff first; otherwise, that the diff
 * doesn't have the thread. A diff drawn but hidden is none: its boxes are out of reach. Where the
 * diff has the thread and draws none of its file's lines, its box goes under the file's header.
 */
function inDiff(view: string, thread: string, fromBlock: boolean): Writer | string {
  const diff = diffOnScreen(view) ? writingDiff(view) : undefined;
  if (!diff) return fromBlock ? noDiff(view) : NOT_HERE;
  if (shownAt(view, thread) === undefined) return NOT_HERE;
  return {
    open(place, draft) {
      diff.openThread(thread, true);
      return openAt(view, diff, IN_DIFF, place, 'review', draft) ?? openOnHeader(view, place);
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
 * unless that waits for a file, which an edit takes back; nothing while the view acts as nobody.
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
    return isSaving(view, chosen.id) ? AT_WORK.edit : chosen;
  }
  switch (chosen.refusal) {
    case 'noneOfYours':
      return 'None of these comments are yours';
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

/**
 * Why `change` can't be made to the comment `target` names, as a right-click on it or its `⋯` does,
 * or a line under a review in the timeline, for its menu to dim Edit or Delete with: it isn't yours,
 * GitHub doesn't let you, or it's gone. Nothing where it can, or where `target` names no comment,
 * whose key acts on your newest.
 */
export function whyNotOn(
  view: string,
  target: ThreadKeyTarget,
  change: 'edit' | 'delete',
): string | undefined {
  if (target.kind !== 'thread' || target.comment === undefined) return undefined;
  const row = drawnFor(view, target);
  if (typeof row === 'string') return row;
  const chosen = chosenIn(view, row, change, target.comment);
  return typeof chosen === 'string' ? chosen : undefined;
}

/**
 * `i`: a box with your newest comment in the thread, or the one a card's Edit named, right after
 * its card, to edit it. What it starts from is GitHub's text as the card shows it, kept with the
 * draft, and the edit is saved over it only if GitHub still has it. One that waits for a file to
 * upload is back in its own box.
 */
export async function edit(tab: PullTab, target: ThreadKeyTarget, comment?: string): Promise<void> {
  const asked = editable(tab, target, comment);
  if (!asked) return;
  if (!isRow(target)) {
    const inputs = inputsSoFar();
    await openEdit(tab, target, asked, () => inputsSoFar() === inputs);
    return;
  }
  writeFromRow(tab, asked.row.id, {
    name: 'Edit comment',
    async open(still) {
      // As it stands once the diff shows it, which can be a while.
      const now = editable(tab, target, asked.chosen.id);
      return now && openEdit(tab, target, now, still);
    },
    keep: (words) => void keepEdit(tab, target, asked, words),
  });
}

/** A comment of yours to edit, and the thread it's in. */
interface Editable {
  readonly row: ThreadRow;
  readonly chosen: ThreadComment;
}

/** What {@link edit} edits now, saying why there's nothing. */
function editable(
  tab: PullTab,
  target: ThreadKeyTarget,
  comment: string | undefined,
): Editable | undefined {
  const row = found(tab, target, drawnFor);
  const chosen = row && yours(tab.id, row, 'edit', comment);
  return chosen && { row, chosen };
}

/** The place of the edit {@link edit} asks for. */
function editPlace({ row, chosen }: Editable) {
  return { kind: 'edit' as const, thread: row.id, comment: chosen.id };
}

/** Has main start a draft of the edit `asked` as account `as`, or says why it can't. Says whether. */
async function startEdit(
  tab: PullTab,
  target: ThreadKeyTarget,
  asked: Editable,
  as: string,
): Promise<boolean> {
  const { row, chosen } = asked;
  const view = tab.id;
  unfailed(view, row.id);
  try {
    const outcome = await main().editing({
      id: view,
      as,
      place: editPlace(asked),
      base: chosen.body,
    });
    if (outcome.kind !== 'refused') return true;
    refused(outcome.refusal, 'edit', as);
  } catch (error) {
    if (actsAsAnother(view, as)) failedBefore(COULDNT_EDIT, error);
    else failed(view, row.id, COULDNT_EDIT, error, () => void edit(tab, target, chosen.id));
  }
  return false;
}

/**
 * Opens the box {@link edit} asks for, in the thread as it's drawn, if it's `still` asked for once
 * main has started its draft. Hands it back if it opened.
 */
async function openEdit(
  tab: PullTab,
  target: ThreadKeyTarget,
  asked: Editable,
  still: () => boolean,
): Promise<Box | undefined> {
  const { row, chosen } = asked;
  const view = tab.id;
  if (takeBack(view, chosen.id)) return undefined;
  const whereNow = () => (isRow(target) ? inDiff(view, row.id, false) : whereToWrite(view, row.id));
  const written = whereNow();
  if (typeof written === 'string') {
    refuse(written);
    return undefined;
  }
  const as = loginOf(view);
  if (as === undefined) {
    refuse(SIGN_IN);
    return undefined;
  }
  const place = editPlace(asked);
  // A draft of the edit kept from before stays, whatever comes; one main starts now goes if no box
  // opens for it.
  const started = !hasBox(view, place);
  if (!(await startEdit(tab, target, asked, as))) return undefined;
  // The reader moved on meanwhile, by a key, a click or the wheel, as to another tab, which may
  // have closed, or to another account, or where it's written went: nothing opens, what they typed
  // went where it went, and the draft main started goes, as an untouched edit's does as its box
  // closes.
  const moved = !still() || activeTab()?.id !== view || actsAsAnother(view, as);
  const where = moved ? undefined : whereNow();
  if (where !== undefined && typeof where !== 'string') {
    knowPull(tab);
    const box = where.open(place, chosen.body);
    if (box) return box;
  }
  if (started) dropStartedEdit(view, place, as);
  return undefined;
}

/** Keeps `words`, typed for the edit `asked` whose box never opened, in a draft of it. */
async function keepEdit(
  tab: PullTab,
  target: ThreadKeyTarget,
  asked: Editable,
  words: string,
): Promise<void> {
  const as = loginOf(tab.id);
  if (as === undefined || !(await startEdit(tab, target, asked, as))) return;
  keepWords(tab.id, editPlace(asked), words, { text: asked.chosen.body });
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
    which: isRow(target) ? whichComment(row, chosen.id, as) : undefined,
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
