// What the revisions feature shares with other features' window code: each pull request's tab's
// viewed marks, as they show, and `e`, which marks a changed file viewed or clears its mark. The
// tree and the diff draw the marks, and each moves on in its own way after `e`. Another feature
// marks a revision for the picker to show, as the overview marks the one it describes. And how long
// a pull request's tab holds back what it shows first, which the overview and the diff both keep.
// Each tab's revisions and what it compares, for another feature to read, and to compare another
// pair, as the threads panel does to show a thread, and the diff's history to go back; and to show one
// revision, as "Show r5" does wherever a newer push stops what the reader is at. The revision on
// screen is the one the diff there draws: while another loads, that's still the one before, for
// whoever asks.

import type { ToastAction } from '@lo/ui';

import { announce, withdraw } from '../../../window/commands/notices.tsx';
import { inputsInViews } from '../../../window/inputs.ts';
import { client } from '../../../window/ipc.ts';
import { contract as tabContract } from '../../tab/contract.ts';
import {
  asksForDiff,
  localCopyOf,
  pullOf,
  runOf,
  tabState,
  usePull,
  useTabState,
} from '../../tab/window/shared.ts';
import type { TreePath } from '../../tree/contract.ts';
import type { Compared, ComparisonView } from '../contract.ts';
import { compareFailed } from './failed.ts';
import { afterHold as heldAfter, holdLimit as heldFor } from './hold.ts';
import {
  changesLink,
  fileLink,
  type LinkedFile,
  linkOn,
  pageOf,
  type PullName,
  type Spot,
  wholeSpot,
} from './links.ts';
import { main } from './main.ts';
import { couldnt, problemWords } from './model.ts';
import {
  alike,
  catchUp,
  compares,
  comparing,
  drawn,
  drawsNext,
  marked,
  undrawn,
  views,
} from './store.ts';
import {
  countIn,
  failureIn,
  headOf,
  loadedPast,
  markable,
  markIn,
  markRefusal,
  type MarkFailure,
  notePress,
  shownMarks,
  toggle,
  tooMany,
  type Mark,
  type ShownMarks,
  type Toggled,
} from './viewed.ts';

export type { Mark, MarkFailure, ShownMarks, Toggled } from './viewed.ts';
export type { Compared, ComparisonView } from '../contract.ts';

/**
 * How long a pull request's tab holds back what it shows first, as it opens, in milliseconds:
 * `HOLD_LIMIT`, unless a build run from source was started with another, for its tests.
 */
export function holdLimit(): number {
  return heldFor();
}

/**
 * Runs `run` once the bound has passed since `since`, when a tab started waiting, and returns a
 * function that cancels it. The bound is read as the wait ends, for one a test asked for after it
 * began.
 */
export function afterHold(since: number, run: () => void): () => void {
  return heldAfter(since, run);
}

/** `tab`'s viewed marks as they show, re-rendering as they change. */
export function useViewedMarks(tab: string): ShownMarks {
  return useTabState(shownMarks, tab);
}

/** `tab`'s viewed marks as they show now. */
export function viewedMarksOf(tab: string): ShownMarks {
  return shownMarks.get(tab);
}

/**
 * The mark of the changed file at `path` in `marks`: GitHub's by that path, or by `previous`, for
 * a rename GitHub lists by its old path. None for a file GitHub has no mark for, or whose path is
 * too long to look up.
 */
export function viewedMarkOf(
  marks: ShownMarks,
  path: TreePath,
  previous?: TreePath | null,
): Mark | undefined {
  return markIn(marks, path, previous);
}

/**
 * Why the last viewed mark, or clear, on the changed file at `path` (or `previous`, for a rename
 * GitHub lists by its old path) didn't take, if it didn't: its header shows it until the next.
 */
export function viewedFailureOf(
  marks: ShownMarks,
  path: TreePath,
  previous?: TreePath | null,
): MarkFailure | undefined {
  return failureIn(marks, path, previous);
}

/**
 * How many of `files`, the changed files a diff shows, are viewed in `marks`, of how many there
 * are. `marks`' own count is of every file the pull request changes, which a stack's layer's diff,
 * compared with the layer below it, doesn't all show.
 */
export function viewedCountIn(
  marks: ShownMarks,
  files: readonly { readonly path: TreePath; readonly previous: TreePath | null }[],
): { readonly viewed: number; readonly total: number } {
  return countIn(marks, files);
}

/**
 * Whether moving on after `e` passes over the changed file at `path`, or `previous` for a rename
 * GitHub lists by its old path: it's viewed, or `e` can't mark it, as when its path isn't UTF-8 or
 * is longer than 1,024 bytes, so `e` never stops on one it would refuse.
 */
export function passedOver(marks: ShownMarks, path: TreePath, previous?: TreePath | null): boolean {
  return !markable(path) || markIn(marks, path, previous) === 'viewed';
}

/**
 * `e` on a changed file of `tab`'s: marks it viewed, or clears the mark of one that's viewed. The
 * new mark shows at once, and goes back to GitHub's, with a note, if GitHub doesn't take it. Says
 * which it started, or why it couldn't, so the caller moves on only once it has.
 */
export function toggleViewed(
  tab: string,
  file: { readonly path: TreePath; readonly previous: TreePath | null },
): Toggled {
  return toggle(tab, file);
}

/**
 * Notes that the key `e` marked the changed file at `path` of `tab`'s, not a click on its ball: the
 * `last` one, with none left to mark after it. For {@link oneTooMany}.
 */
export function markedByKey(tab: string, path: TreePath, last: boolean): void {
  notePress(tab, path, last);
}

/**
 * Whether the key `e` on the changed file `file` of `tab`'s is one press too many: within a second of
 * its marking that one, the last, where that mark came within a second of the one before. The
 * keyboard is on it still, and a press meant to go on would take its mark back, so it does nothing.
 */
export function oneTooMany(
  tab: string,
  file: { readonly path: TreePath; readonly previous: TreePath | null },
): boolean {
  return tooMany(tab, file);
}

/**
 * Why `e` can't mark or clear the changed file of `tab`'s at `path` now, if it can't: what its
 * dimmed viewed control says. It changes nothing.
 */
export function viewedRefusal(
  tab: string,
  file: { readonly path: TreePath; readonly previous: TreePath | null },
): string | undefined {
  return markRefusal(tab, file);
}

/**
 * Marks the commit `head` in tab `tab`'s revision picker as `kind`, or clears the mark for none:
 * `overview`, the commit the overview on screen describes. The picker marks the revision whose
 * head it is, and names any other commit by its short id.
 */
export function markRevision(tab: string, kind: 'overview', head: string | undefined): void {
  if (marked.get(tab)[kind] === head) return;
  marked.update(tab, (current) => ({ ...current, [kind]: head }));
}

/** What main last sent of tab `tab`'s revisions and what it compares, if anything yet. */
export function revisionsOf(tab: string): ComparisonView | undefined {
  return views.get(tab);
}

/** Calls `listener` when any tab's revisions may have changed. Returns a function that stops it. */
export function onRevisions(listener: () => void): () => void {
  return views.subscribe(listener);
}

/** Tab `tab`'s revisions and what it compares, re-rendering as they change. */
export function useRevisions(tab: string): ComparisonView | undefined {
  return useTabState(views, tab);
}

/** Asks main once for the revisions of tab `tab`, drawn before main said anything of them. */
export function catchUpRevisions(tab: string): void {
  if (views.get(tab) === undefined) catchUp(tab);
}

/** The list of changed files a view of a tab shows a file of, for a link into it. */
export interface LinkedIn {
  /** The head they're of. */
  readonly at: string;
  /** Whether they're the whole pull request's, and not what changed between two revisions. */
  readonly whole: boolean;
  /** Where the whole pull request's changes start, if the list says. */
  readonly start: string | null;
}

/**
 * What gives GitHub's link to `spot` in `file`, one of the changed files `list` that tab `tab` shows of
 * `pull`, or for no spot to the file: numbered as it is on screen, in the changes on GitHub of what's on
 * screen there, or where GitHub shows none of those, in the file at the commit it's of. None where
 * GitHub has no such line, or it isn't known which it is.
 */
export function linkTo(
  tab: string,
  pull: PullName,
  { at, whole, start }: LinkedIn,
  file: LinkedFile,
  spot: Spot = wholeSpot(file),
): (() => Promise<string>) | undefined {
  const compared = whole ? { from: null, to: at } : comparedHere(tab);
  if (compared?.to !== at) {
    // What's compared isn't known: only that the newer side is of `at`.
    if (spot.side === 'old') return undefined;
    return () => linkOn({ kind: 'file', commit: at }, pull, file, spot);
  }
  const view = views.get(tab);
  const local = localCopyOf(tab);
  const made = sameCompared(comparedIn(view), compared) ? view?.start : undefined;
  const meets = local?.kind === 'ready' && local.head === at ? local.mergeBase : null;
  const older = compared.from === null ? (start ?? made ?? meets) : made;
  const { newer, shown = null } = pullOf(tab) ?? {};
  const page = pageOf(
    {
      compared,
      older: older ?? undefined,
      newest: newer ?? shown ?? undefined,
      view,
      run: runOf(tab) !== undefined,
    },
    file,
    spot,
  );
  return page && (() => linkOn(page, pull, file, spot));
}

/**
 * GitHub's link to the file at `path` that `pull` leaves alone, at the head `at` on screen, and at `line`
 * if given: to its changes until that head's known.
 */
export function unchangedLink(
  pull: PullName,
  at: string | undefined,
  path: TreePath,
  line?: number,
): string {
  return at === undefined ? changesLink(pull) : fileLink(pull, at, path, line);
}

/** The label of the revision with head `head` in `view`, `r2`, if it's one of its revisions. */
export function revisionLabel(view: ComparisonView | undefined, head: string): string | undefined {
  const number = view?.revisions.find((revision) => revision.head === head)?.number;
  return number === undefined || number === null ? undefined : `r${number}`;
}

/** What `view` compares on screen: none before anything's shown. */
export function comparedIn(view: ComparisonView | undefined): Compared | undefined {
  return comparing(view);
}

/** Whether `a` and `b` compare the same two revisions. */
export function sameCompared(a: Compared | undefined, b: Compared | undefined): boolean {
  return alike(a, b);
}

/**
 * The name a place in a tab's history keeps `compared` by, in `view`: `whole` for the whole pull
 * request, at whichever head is shown, and otherwise its two ends, the base as `base`.
 */
export function comparisonName(view: ComparisonView, compared: Compared): string {
  if (compared.from === null && compared.to === view.shown) return 'whole';
  return `${compared.from ?? 'base'}..${compared.to}`;
}

/** What `name`, from {@link comparisonName}, compares in `view` now, if it names anything. */
export function comparisonNamed(view: ComparisonView, name: string): Compared | undefined {
  if (name === 'whole') return view.shown === null ? undefined : { from: null, to: view.shown };
  const [from, to, ...rest] = name.split('..');
  if (from === undefined || !to || rest.length > 0) return undefined;
  return { from: from === 'base' ? null : from, to };
}

/** What tab `tab` compares on screen, as its diff there draws it, or else as main says. */
export function comparedHere(tab: string): Compared | undefined {
  return drawn.get(tab)?.compared ?? comparedIn(views.get(tab));
}

/**
 * What tab `tab` compares on screen, as its diff there draws it, named as a place in its history
 * keeps it: none until known.
 */
export function comparisonHere(tab: string): string | undefined {
  const view = views.get(tab);
  // At the head it was drawn at, though main is on a newer one.
  if (drawn.get(tab)?.whole) return view && 'whole';
  const compared = comparedHere(tab);
  return view && compared && comparisonName(view, compared);
}

/**
 * What main has tab `tab` compare, named as {@link comparisonHere} names what's still on screen.
 */
export function comparisonNext(tab: string): string | undefined {
  const view = views.get(tab);
  const compared = comparedIn(view);
  return view && compared && comparisonName(view, compared);
}

/**
 * What tab `tab`'s comparison `key`, drawn up to `head`, compares, as main said when it was first
 * drawn.
 */
function comparedBy(tab: string, key: string, head: string): Compared | undefined {
  const kept = compares.get(tab);
  const known = kept.find((each) => each.key === key)?.compared;
  if (known) return known;
  const now = comparedIn(views.get(tab));
  if (now?.to !== head) return undefined;
  // The one on screen, and the next.
  compares.set(tab, [{ key, compared: now }, ...kept].slice(0, 2));
  return now;
}

/**
 * Tab `tab`'s diff on screen shows the revision with head `head`, in the comparison of revisions
 * with key `comparison`, or with none, against its base as the whole pull request, until the
 * function it returns is called.
 */
export function showsRevision(tab: string, head: string, comparison: string | null): () => void {
  const whole = comparison === null;
  const compared = whole ? { from: null, to: head } : comparedBy(tab, comparison, head);
  const shows = { head, compared, whole };
  drawn.set(tab, shows);
  return () => {
    if (drawn.get(tab) === shows) drawn.set(tab, undefined);
  };
}

/**
 * Tab `tab`'s diff on screen can't draw the revision with head `head`, and says `why` in its place,
 * until the function it returns is called.
 */
export function failsRevision(tab: string, head: string, why: string): () => void {
  const fails = { head, why };
  undrawn.set(tab, fails);
  return () => {
    if (undrawn.get(tab) === fails) undrawn.set(tab, undefined);
  };
}

/**
 * Whether tab `tab`'s diff on screen draws what main has it compare, as far as that's known: not
 * once main is on what takes its place.
 */
export function drawsCompared(tab: string): boolean {
  return drawsNext(tab);
}

/**
 * What each tab asked main to compare, until main has taken it: the window knows it's coming before
 * main says so.
 */
const asked = new Map<string, Compared>();

/**
 * What tab `tab` compares once what's asked for comes, when that's another comparison than the one
 * on screen: asked for here and not yet taken by main, or main's.
 */
export function comparisonComing(tab: string): Compared | undefined {
  const view = views.get(tab);
  const coming = asked.get(tab) ?? view?.pending ?? undefined;
  return coming && !sameCompared(coming, comparedIn(view)) ? coming : undefined;
}

/**
 * That tab `tab` couldn't compare `compared`, as the note over its diff says it: "Couldn’t compare
 * base → r1". Nothing while it may, as where it's asked for again.
 */
export function couldntCompare(tab: string, compared: Compared): string | undefined {
  const view = views.get(tab);
  if (!view || sameCompared(comparisonComing(tab), compared)) return undefined;
  const failed = view.problem?.kind === 'compare' && sameCompared(view.problem, compared);
  return failed ? couldnt(view, compared) : undefined;
}

/**
 * What a comparison asked for says as it's asked for: a note, taken back if it's called off, or
 * can't be made.
 */
export interface Said {
  readonly title: string;
  readonly body: string;
  /** Its one button, as "Back". */
  readonly action?: ToastAction | undefined;
}

/** The note each tab's last comparison asked for put up, and that comparison. */
const said = new Map<string, Said & { readonly compared: Compared }>();

/** Takes back the note tab `tab`'s last comparison put up, unless it's for `compared`, where given. */
function takeBack(tab: string, compared?: Compared): void {
  const note = said.get(tab);
  if (!note || sameCompared(note.compared, compared)) return;
  said.delete(tab);
  withdraw(note.title, note.body);
}

// Main says a comparison couldn't be made as it says what's compared now.
views.subscribe(() => {
  for (const [tab, { compared }] of said) {
    if (couldntCompare(tab, compared) !== undefined) takeBack(tab);
  }
});

/**
 * Has tab `tab` compare `compared`, as the reader asked: `now` when that's on screen and nothing
 * else is coming, `coming` when it's asked for, or why it can't be. One asked for after another
 * takes its place, so the last asked for is what shows: asked for what's on screen, what was coming
 * is called off, and the note it put up, `say`, is taken back, as it is where it can't be made
 * ({@link couldntCompare}). Main's refusal comes as a note that the comparison failed, with what main
 * said behind Details.
 */
export function compareTo(
  tab: string,
  compared: Compared,
  say?: Said,
): 'now' | 'coming' | { readonly why: string } {
  const view = views.get(tab);
  if (!view || view.status !== 'ready') {
    if (view?.problem) return { why: problemWords(view, view.problem).title };
    return { why: 'The revisions aren’t read yet' };
  }
  asksForDiff(tab);
  const coming = comparisonComing(tab);
  if (sameCompared(coming, compared)) return 'coming';
  const now = sameCompared(comparedIn(view), compared);
  if (now && coming === undefined) return 'now';
  takeBack(tab, compared);
  asked.set(tab, compared);
  if (say) {
    said.set(tab, { ...say, compared });
    announce(say.title, say.body, say.action);
  }
  const taken = () => {
    if (asked.get(tab) === compared) asked.delete(tab);
  };
  main()
    .compare({ id: tab, ...compared })
    .then(taken, (error: unknown) => {
      taken();
      if (!asked.has(tab)) takeBack(tab);
      // What waits for it hears that nothing's coming.
      if (views.get(tab)) views.update(tab, (was) => was);
      compareFailed(views.get(tab), compared, error);
    });
  return now ? 'now' : 'coming';
}

/**
 * Has tab `tab` compare again what `name`, from {@link comparisonHere}, names, as going back in its
 * history does: as {@link compareTo} says.
 */
export function compareAgain(
  tab: string,
  name: string,
): 'now' | 'coming' | { readonly why: string } {
  const view = views.get(tab);
  const compared = view && comparisonNamed(view, name);
  if (!compared) return { why: 'That comparison can’t be shown again' };
  return compareTo(tab, compared);
}

/** The head tab `tab`'s diff on screen draws: none while it's on another view. */
export function headDrawn(tab: string): string | undefined {
  return drawn.get(tab)?.head;
}

/**
 * Calls `listener` as any tab's diff on screen may draw another head. Returns a function that stops
 * it.
 */
export function onHeadDrawn(listener: () => void): () => void {
  return drawn.subscribe(listener);
}

/** {@link headDrawn}, re-rendering as it changes. */
export function useHeadDrawn(tab: string): string | undefined {
  return useTabState(drawn, tab, (shows) => shows?.head);
}

/**
 * The head on screen in tab `tab`: the one its diff there draws, or else, as main takes it, what it
 * compares up to, or the head it shows.
 */
export function headOnScreen(tab: string): string | undefined {
  return headOf(tab, pullOf(tab));
}

/** {@link headOnScreen}, re-rendering as it changes. */
export function useHeadOnScreen(tab: string): string | undefined {
  useHeadDrawn(tab);
  useRevisions(tab);
  return headOf(tab, usePull(tab));
}

/**
 * The head of the newer push that takes the place of the one tab `tab`'s diff on screen still
 * draws, once that's ready: none while the diff draws the newest the tab has loaded, or nothing
 * takes its place.
 */
export function headLoading(tab: string): string | undefined {
  return loadedPast(tab, pullOf(tab));
}

/** Whether revision `head` was pushed after the one tab `tab` shows, as one it doesn't know yet was. */
function pushedSince(tab: string, head: string): boolean {
  const heads = views.get(tab)?.revisions.map((each) => each.head) ?? [];
  const at = heads.indexOf(head);
  return at === -1 || at > heads.indexOf(pullOf(tab)?.shown ?? '');
}

/** The revision last asked for by name in each tab, and how much had been done in the views by then. */
const named = tabState<{ readonly head: string; readonly inputs: number } | undefined>(
  () => undefined,
);

/**
 * Has tab `tab`'s diff of revision `head`, which main shows, come on screen as soon as it's ready,
 * though a comment is being written in the one there, unless the reader does anything else in a view
 * first. What they do in the dialog they asked in, such as typing on in a review's summary, is no
 * other wish.
 */
export function showNow(tab: string, head: string): void {
  named.set(tab, { head, inputs: inputsInViews() });
}

/** Whether revision `head` of tab `tab` is to come on screen though it'd wait, as {@link showNow} says. */
export function showsNow(tab: string, head: string): boolean {
  const last = named.get(tab);
  return last?.head === head && last.inputs === inputsInViews();
}

/** Calls `listener` as {@link showsNow} may say otherwise. Returns a function that stops it. */
export function onShowNow(listener: () => void): () => void {
  return named.subscribe(listener);
}

/** Gives up the wait for each tab's revision asked for last, to be on screen. */
const awaited = new Map<string, () => void>();

/**
 * The head tab `tab`'s diff draws in place of `was`, once it does: none if it's off the screen first,
 * or another revision is asked for.
 */
function drawnAfter(tab: string, was: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const end = (head?: string) => {
      stop();
      if (awaited.get(tab) === end) awaited.delete(tab);
      resolve(head);
    };
    const stop = onHeadDrawn(() => {
      const now = headDrawn(tab);
      if (now !== was) end(now);
    });
    awaited.set(tab, end);
  });
}

/**
 * Shows revision `head` of tab `tab`'s pull request, as "Show r5" does: a newer push by loading it, as
 * the tab's own banner does, so it's the revision on screen for everything the reader does next, though
 * the tab hasn't heard of it yet. What was compared up to the one before goes on up to it; any other
 * comparison gives way to it, whole. With `from`, it's compared with that revision, to show what the
 * push changed. One pushed again since gives way to the newest. It comes as soon as it's ready, and
 * a comment being written in the diff on screen that it would wait for is kept as a draft, unless the
 * reader goes on with that, or anything else in a view, first. Says which it shows, once the diff on screen
 * draws it: none if that goes first. Where the diff says there that it can't draw it, it fails with
 * why.
 */
export async function showRevision(
  tab: string,
  head: string,
  from?: string,
): Promise<string | undefined> {
  awaited.get(tab)?.();
  asksForDiff(tab);
  const was = headDrawn(tab);
  const inputs = was === undefined ? undefined : inputsInViews();
  const shows = await loads(tab, head, from);
  if (was === shows) return shows;
  let now = headDrawn(tab);
  // With no diff on screen, there's none to wait for.
  if (was !== undefined && now === was) {
    const next = drawnAfter(tab, was);
    if (inputsInViews() === inputs) showNow(tab, shows);
    now = await next;
  }
  const fails = undrawn.get(tab);
  if (now === undefined && fails?.head === shows) throw new Error(fails.why);
  return was === undefined ? shows : now;
}

/** Has main show revision `head` in tab `tab`, as {@link showRevision} says. Says which it shows. */
async function loads(tab: string, head: string, from: string | undefined): Promise<string> {
  const pull = pullOf(tab);
  const asks = head.toLowerCase();
  const to = (comparisonComing(tab) ?? comparedIn(views.get(tab)))?.to;
  let shows = asks;
  if (pushedSince(tab, asks)) {
    const newest = pull?.newer ?? asks;
    // Main may have heard of yet another push by then.
    shows = (await client(tabContract).reload({ id: tab, head: newest })) ?? newest;
    const follows = to === undefined || to === pull?.shown || to === shows;
    if (from === undefined && follows) return shows;
  }
  await main().compare({ id: tab, from: from ?? null, to: shows });
  return shows;
}
