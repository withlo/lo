// The diff, the middle of a pull request's tab: every changed file in one scroll, in the left
// panel's order, drawn by `@lo/ui/code`'s view once the files of its first screen have their lines:
// those the reader comes to (`comesTo`). The rest draw their headers, and take their lines as they
// come. The order is worked out from the diff's own files, as the panel works it out, so the view
// is drawn in it from the start, and kept until the reader orders the files another way: what the
// files say of themselves changing doesn't reorder them under the reader. A new order, or other
// files, is a new view, which puts the cursor's line back where it was on the page, or else what
// was at the top of the screen; a newer push's, on the lines they're on in it (`carried.ts`).
// What's drawn stays while the next view's first files load, or while main waits for what they
// need, with the note over it and the tree held with it, and the status bar says what it's at: it
// goes on from what the loader kept of it, taking every key, click and scroll as it did, and a tab
// that comes back on screen meanwhile draws it again. The next is drawn in a layer of its own over
// it, unseen until its editors have laid it out, and then takes its place in one Swap, in the frame
// the note and the tree change in: no frame shows the box empty. It takes over all at once as it's
// drawn: where the reader is by then, the comment boxes open, as they are, and focus, so a key or a
// press acts once, on one of the two, and an open box loses no letter. What the reader is at holds it
// back, as a comment being written on lines it doesn't have (`waits.ts`), and the note says so
// (`WaitNote.tsx`). A view is drawn before the frame it's first seen in, so a tab coming back on
// screen shows its code at once. What arrives after it's drawn goes into the view in place
// (`drawing.ts`). The tree follows the file on screen, and asks the diff to show the files it picks.
// Under it, once every file it shows is viewed, a line says so, with what's next (`AllViewed.tsx`).

import {
  EmptyState,
  Glyphs,
  keepToastsClear,
  Problem,
  motionReduced,
  swapIn,
  useSlow,
  whenSettled,
} from '@lo/ui';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { Slot } from '../../../window/slots.tsx';
import { FindIn } from '../../find/window/shared.ts';
import {
  comparedIn,
  failsRevision,
  revisionLabel,
  useRevisions,
  useViewedMarks,
} from '../../revisions/window/shared.ts';
import { useSetting } from '../../settings/window/shared.ts';
import {
  MiddlePlaceholder,
  onRefresh,
  tabState,
  useBeside,
  usePull,
  useSides,
  useTight,
  type PullTab,
} from '../../tab/window/shared.ts';
import { holdTree, orderIn, type OrderMode, useOrderMode } from '../../tree/window/shared.ts';
import type { DiffProblem } from '../contract.ts';
import { AllViewed } from './AllViewed.tsx';
import { whitespace as whitespaceSetting } from '../settings.ts';
import { carried, onTopOf } from './carried.ts';
import { comparisonOf, goesOnFrom } from './compares.ts';
import { diffOf, draw, type DrawOptions, type Drawing, type Place } from './drawing.ts';
import { drawsView, inOrder, keepsBox, keptOrder, type KeptOrder, viewKey } from './files.ts';
import type { FileIds } from './ids.ts';
import { type DiffPlace, places } from './kept.ts';
import { shownLayout } from './layout.ts';
import { leftNext } from './left.ts';
import { type Entry, type Loader, problemSays, type Ready, type Snapshot } from './loader.ts';
import { main } from './main.ts';
import { usePage } from './page.ts';
import { placesFor } from './places.ts';
import { selectedNext } from './selection.ts';
import { notes } from './shared.ts';
import { loaderOf, useSnapshot } from './tabs.ts';
import { useSaysWaiting, useThreadsSettled } from './settled.ts';
import { onBoxes, threader } from './threads.ts';
import { useSaysWait, WaitNote } from './WaitNote.tsx';
import { comesTo, fileAt, fileOf, LASTING, useWait } from './waits.ts';
import { DIFF_VIEW } from './whole.ts';

/** The orders each tab's diffs are drawn in, newest first: the next one's, and that on screen. */
const orders = tabState<readonly KeptOrder[]>(() => []);

/** Files ready to draw, as a view of them draws them. */
interface Listed {
  readonly ready: Ready;
  /** In the order they're drawn in. */
  readonly entries: readonly Entry[];
  /** What makes a view of them a new one. */
  readonly key: string;
  /** What they compare, as {@link DiffPlace.compares} has it. */
  readonly compares: string;
}

/**
 * The files `ready` of tab `tab` as they're drawn, in the panel's order in `mode`, worked out from
 * the files themselves as the panel works it out from its own, which it has a while after. That
 * stays until the reader orders the files another way.
 */
function listedIn(tab: string, ready: Ready, mode: OrderMode, ids: FileIds): Listed {
  const compares = comparisonOf(ready);
  const kept = orders.get(tab);
  const was = kept.find((each) => each.at === compares);
  const now = keptOrder(was, compares, ready.entries, mode, (changes) => orderIn(changes, mode));
  if (now !== was) {
    orders.set(tab, [now, ...kept.filter((each) => each.at !== compares)].slice(0, 2));
  }
  const entries = inOrder(ready.entries, now.order, (key) => ids.find(key));
  const { at, comparison, compareFrom, first } = ready;
  const files = `${at}|${comparison ?? ''}|${compareFrom ?? ''}|${first ?? ''}`;
  return { ready, entries, key: viewKey(files, entries), compares };
}

/**
 * A pull request's tab's diff. While another middle view is on screen it stays drawn, hidden, so
 * coming back to it moves nothing.
 */
export function Diff({ tab, shown }: { tab: PullTab; shown: boolean }) {
  const loader = loaderOf(tab.id);
  const snapshot = useSnapshot(loader);
  const { ready } = snapshot;
  const settled = useThreadsSettled(tab.id, ready !== undefined);
  const saysWaiting = useSaysWaiting(tab.id, settled);
  const mode = useOrderMode();
  // Code beside a reading view is inline, whatever Settings says: it's half the width. The layout
  // `gi` asks for shows at once, so what main says back as it saves it changes nothing.
  const beside = useBeside(tab.id);
  const chosen = shownLayout.useShown();
  const layout = beside ? 'inline' : chosen;
  const asked = useTight();
  const tight = beside ? 'inline' : asked;
  const besideWas = useRef(beside);
  const whitespace = useSetting(whitespaceSetting);
  const marks = useViewedMarks(tab.id);
  const page = usePage();
  const nonceValue = page?.nonce;
  const packaged = page?.packaged ?? true;
  const box = useRef<HTMLDivElement>(null);
  /** The view on screen. */
  const view = useRef<Kept>(undefined);
  /** The next view, drawn unseen over it until its editors have laid it out. */
  const coming = useRef<{ made: Kept; frame: number }>(undefined);
  /** Views the one on screen fades in over, until it has. */
  const going = useRef(new Set<Kept>());
  // First, as whether whitespace shows is what loading waits for.
  useEffect(
    () => loader.comesTo((listed, drawn) => comesTo(tab.id, listed, drawn)),
    [loader, tab.id],
  );
  useEffect(() => loader.setWhitespace(whitespace === 'show'), [loader, whitespace]);
  // The tab's places in the diff and the whole-file view, for `⌃o` and `⌃i`.
  useEffect(() => placesFor(tab.id), [tab.id]);

  const next = useMemo(
    () => ready && listedIn(tab.id, ready, mode, loader.ids),
    [ready, mode, tab.id, loader],
  );
  // What was drawn before the loader started on what's next, in the order it was drawn in, until
  // that's drawn: a tab that comes back on screen meanwhile draws it again, held.
  const { held } = snapshot;
  const again = useMemo(
    () => held && listedIn(tab.id, held, mode, loader.ids),
    [held, mode, tab.id, loader],
  );
  // What a new view is drawn with, read as it's drawn: a change of layout alone needs no new view.
  const latest = useRef({ next, again, layout, tight, packaged, shown, marks });
  latest.current = { next, again, layout, tight, packaged, shown, marks };

  // Where the view is as the tab goes off screen, read while it's still on the page.
  useLayoutEffect(
    () => () => {
      keepPlace(tab.id, coming.current?.made ?? view.current);
    },
    [tab.id],
  );

  const drawable = drawsView({
    key: next?.key,
    entries: next?.entries,
    nonce: nonceValue,
    settled,
  });
  const want = drawable ? next?.key : undefined;
  const pull = usePull(tab.id);
  const revisionsOf = useRevisions(tab.id);
  const said = waitingSays(snapshot, pull, revisionsOf);
  /** What comes next, by its key: a view, or that there's none to draw, and why. */
  const comes = want ?? (said && said.kind !== 'waiting' ? `none|${said.text}` : undefined);
  /** What the view on screen shows, held or not, by its key. */
  const [drawnKey, setDrawnKey] = useState<string>();
  const { waits, show } = useWait(
    tab.id,
    loader,
    again && comes !== undefined
      ? { key: comes, files: want === undefined ? undefined : next }
      : undefined,
    shown,
  );
  // What that waits to know is asked for here, as the boxes open change: drawing asks nothing.
  useEffect(() => {
    if (!again || !next) return undefined;
    const seek = () => threader()?.seeks?.(tab.id, diffOf(next.ready, next.entries, loader));
    seek();
    return onBoxes(tab.id, seek);
  }, [again, next, loader, tab.id]);
  // While the next isn't ready, or waits, the view on screen goes on, held.
  const goes = waits === undefined ? want : undefined;
  const holds = goes === undefined && again !== undefined && nonceValue !== undefined;
  const shows = holds ? again.key : goes;
  const stale = holds || (drawnKey !== undefined && drawnKey !== want);
  // The box stays while a view is drawn in it, held or not, until there's nothing to draw and the
  // loader has said why: a wait for what's next, such as the local copy, leaves the view held, and
  // so does what the next waits for.
  const showsBox =
    waits !== undefined ||
    keepsBox({ drawable, held: stale, said: said?.text, waiting: snapshot.state?.waiting });
  // Drawn before the frame it's first seen in. Until there's a view to draw, the one drawn stays,
  // held, on what the loader kept of it as it started on the next. A tab that comes back on screen
  // meanwhile draws the one it had again. The next is drawn over it, unseen, and takes over at once
  // where the reader is, the comment boxes open in it, and focus; once its editors have measured
  // it, in the next frame, it fades in over it in one Swap, and the note and the tree change with
  // it. Where a comment box written in ahead of it goes in it then, it's just there, as that is.
  useLayoutEffect(() => {
    const parent = box.current;
    /** The view the reader is in. */
    const now = coming.current?.made ?? view.current;
    const copy = loader.held();
    if (now && copy) hold(now, copy);
    const drawing = latest.current;
    const listed = holds ? drawing.again : drawing.next;
    const source = holds ? copy : loader;
    if (!parent || nonceValue === undefined || shows === undefined || !listed || !source) return;
    // One held has what's drawn now, but not the files the loader may have of the same since.
    if (now?.key === shows && now.nonce === nonceValue && (holds || !now.held)) return;
    const written = threader()?.written?.(tab.id) ?? [];
    // As the reader has it now, before the view on screen lets go of focus.
    const selected = now && selectedNext(now, listed.entries, source);
    const left = now && leftNext(now, listed.entries, source);
    if (now) {
      keepPlace(tab.id, now);
      threader()?.crosses?.(tab.id, diffOf(listed.ready, listed.entries, source));
      // First, so what's drawn next takes the focus that was in it.
      now.layer.inert = true;
    }
    const { compares, entries, key } = listed;
    // A newer push of what the last view compared, or its base moved: where the reader was, at the
    // lines as it has them. Where the cursor's file is gone, it's that file at its new path, if they
    // had it on screen, or the one at the top of the screen, or the next one left where both are.
    // Another comparison: the cursor's file at the top, if this one has it, unless a comment is
    // being written there.
    const { place, compares: last }: Partial<DiffPlace> = places.get(tab.id) ?? {};
    const another = last !== undefined && last !== compares;
    const follows = last === undefined || goesOnFrom(last, compares);
    const has = (file: string | undefined) => entries.some(({ id }) => id === file);
    const file = fileOf(place?.cursor);
    const top = place && fileOf(place.viewport.at);
    const gone = place !== undefined && follows && !has(file);
    const inFile = place?.cursorAt !== undefined && place.written === undefined;
    const renamed = gone && inFile ? newPathOf(now, file, entries) : undefined;
    const was = gone && has(top) ? onTopOf(place) : place;
    const goesOn =
      another &&
      renamed === undefined &&
      (follows ? has(file) || has(top) : written.some((path) => fileAt(path, entries) === file));
    const lines = (from: Pick<Loader, 'shown'>) => (id: string, side: 'old' | 'new') =>
      from.shown(id)?.lines[side];
    const before =
      goesOn && was
        ? carried(was, lines(source), now && lines({ shown: (id) => now.linesOf(id) }))
        : was;
    const made = drawIn(parent, {
      tab,
      loader: source,
      entries,
      at: listed.ready.at,
      comparison: listed.ready.comparison,
      compareFrom: listed.ready.compareFrom,
      compares,
      key,
      layout: drawing.layout,
      tight: drawing.tight,
      nonce: nonceValue,
      packaged: drawing.packaged,
      shown: drawing.shown,
      before: another && !goesOn ? undefined : before,
      onTop:
        another && !goesOn
          ? follows
            ? (renamed ?? fileLeft(now, top, entries))
            : file
          : undefined,
      marks: drawing.marks,
      held: holds,
      selected: follows && typeof selected === 'object' ? selected : undefined,
      left: follows ? left : undefined,
    });
    if (now) stop(now);
    // Another came before the last was seen, which goes with nothing drawn of it.
    dropComing(coming);
    const under = view.current;
    if (!under) {
      // The first is just there.
      view.current = made;
      setDrawnKey(key);
      return;
    }
    // Over the view on screen, unseen, until the editors have measured it in the next frame; then
    // in its place, with the note and the tree, before that frame is drawn.
    made.layer.classList.add(UNSEEN);
    const frame = requestAnimationFrame(() => {
      coming.current = undefined;
      view.current = made;
      flushSync(() => setDrawnKey(key));
      made.layer.classList.remove(UNSEEN);
      const cuts = motionReduced() || threader()?.enters?.(tab.id) === true;
      takePlace(made, under, going.current, cuts);
      // A comment box in it has had focus since it was drawn, and shows only now.
      keepToastsClear();
    });
    coming.current = { made, frame };
    // A new view only for new files, or a new order of them; one held, as the tab comes back, or as
    // another push loads after one that couldn't be read.
  }, [shows, holds, again, nonceValue, showsBox]);

  // `⌘R` again, as the note's button, shows the next view though it waits.
  const slow = useSlow(waits !== undefined);
  const refreshes =
    shown && waits !== undefined && LASTING.has(waits) && (waits !== 'lines' || slow);
  useEffect(() => {
    if (!refreshes) return undefined;
    return onRefresh((id) => {
      if (id !== tab.id) return false;
      show();
      return true;
    });
  }, [tab.id, refreshes, show]);

  const holding = stale && showsBox;
  // What can't be drawn isn't ready: a comment holds what says so all the same.
  const saysWait = useSaysWait(
    want !== undefined || waits === 'comment' ? waits : undefined,
    holding && goes !== undefined,
  );
  // The files the line under the diff counts: every one it shows, once they're all known.
  const files = useMemo(
    () => (ready && !ready.partial ? ready.entries.map(({ versions }) => versions) : undefined),
    [ready],
  );
  // What can't be drawn is said in the diff's place, and to whoever asked for its revision.
  const failed = said?.kind === 'failed' && !showsBox && shown ? said.text : undefined;
  const failedAt = snapshot.state?.at;
  useLayoutEffect(
    () => (failed !== undefined && failedAt ? failsRevision(tab.id, failedAt, failed) : undefined),
    [tab.id, failed, failedAt],
  );
  useLayoutEffect(() => {
    if (showsBox) return;
    keepPlace(tab.id, coming.current?.made ?? view.current);
    takeAllDown(view, coming, going.current);
    setDrawnKey(undefined);
  }, [showsBox, tab.id]);
  // The tree holds the rows it drew while the diff holds its view, and changes with it.
  useLayoutEffect(() => {
    holdTree(tab.id, holding);
  }, [holding, tab.id]);
  // Taken down with the tab.
  useLayoutEffect(
    () => () => {
      takeAllDown(view, coming, going.current);
    },
    [],
  );

  // The layout changes in the frame the code goes beside a reading view or comes back, and focus
  // stays where it was, in the code or out of it; a layout chosen in Settings takes focus to the
  // line the cursor's on.
  useLayoutEffect(() => {
    const moved = besideWas.current !== beside;
    besideWas.current = beside;
    const focus = !moved || box.current?.contains(document.activeElement) === true;
    view.current?.view.setLayout(layout, { focus, tight });
  }, [layout, tight, beside]);

  // The sides share the width as the window's layout keeps it for every side-by-side diff, changed
  // here, in another tab, or by Reset layout: in the frame it changes in.
  const sides = useSides();
  useLayoutEffect(() => {
    view.current?.view.setSides(sides);
    coming.current?.made.view.setSides(sides);
  }, [sides]);

  useEffect(() => {
    (coming.current?.made ?? view.current)?.setShown(shown);
  }, [shown]);

  // While it's on screen, main reads its files first.
  useEffect(() => {
    main()
      .shown({ id: tab.id, shown })
      .catch((error: unknown) => console.error("Lo couldn't say the diff was shown:", error));
  }, [tab.id, shown]);

  // Its place on the page is held from the first frame it's seen in, as it's shown.
  useLayoutEffect(() => {
    if (shown) view.current?.view.seen();
  }, [shown]);

  // Viewed marks change the headers' balls, and close the files marked viewed elsewhere, or that
  // GitHub said were viewed after the view was drawn, where the reader isn't looking.
  useEffect(() => {
    (coming.current?.made ?? view.current)?.setMarks(marks);
  }, [marks]);

  // The local copy's files, taken in place of GitHub's, say more of each, and may start out
  // otherwise. One held isn't of these.
  useEffect(() => {
    const now = coming.current?.made ?? view.current;
    if (ready && now && !now.held) now.update(ready.entries);
  }, [ready]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Slot
        slot={notes}
        props={{
          tab,
          held: holding,
          waits: saysWait && (
            <WaitNote
              tab={tab.id}
              waits={saysWait}
              at={snapshot.state?.at ?? undefined}
              range={rangeOf(snapshot.state?.comparison ?? null, revisionsOf)}
              drawn={again?.ready.at}
              onShow={show}
              onBack={(what) => view.current?.view.backTo(what)}
            />
          ),
        }}
      />
      {showsBox ? (
        // Each view is drawn in a layer of its own, the next over the last until it's in its place.
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={box}
            className="relative min-h-0 flex-1"
            data-lo-diff={tab.id}
            data-lo-held={stale || undefined}
            aria-busy={stale || undefined}
          />
          <FindIn
            tab={tab.id}
            view={DIFF_VIEW}
            shown={shown}
            finder={drawnKey === undefined ? undefined : view.current?.view.finder}
            focus={() => view.current?.view.focus()}
            underHeader
          />
        </div>
      ) : (
        <Waiting tab={tab} said={said} threads={saysWaiting} />
      )}
      {showsBox && (
        <AllViewed
          tab={tab}
          files={files}
          range={ready && rangeOf(ready.comparison, revisionsOf)}
          held={holding}
        />
      )}
    </div>
  );
}

/** A view drawn, in its layer of the box. */
interface Kept extends Drawing {
  readonly layer: HTMLElement;
  /** What it compares, as {@link DiffPlace.compares} has it. */
  readonly compares: string;
  /** What it shows, by its key. */
  readonly key: string;
  readonly nonce: string;
  /** Whether it goes on on what the loader kept of its files, which has started on the next. */
  held: boolean;
  /** Whether it has stopped, as the next took its place. */
  stopped: boolean;
}

/** A view's layer: the whole box, over the page, so the one under it shows nowhere through it. */
const LAYER = 'absolute inset-0 bg-bg';

/**
 * A layer drawn but not yet seen, over the view on screen: it takes a press already, as it does a
 * key, since the one under it takes none.
 */
const UNSEEN = 'opacity-0';

/** The file of `entries` that's file `id` of `from` at a new path, or at the one it was renamed from. */
function newPathOf(
  from: Drawing | undefined,
  id: string | undefined,
  entries: readonly Entry[],
): string | undefined {
  const versions = id === undefined ? undefined : from?.entryOf(id)?.versions;
  if (!versions) return undefined;
  const { change, path, previous } = versions;
  return (
    fileAt(path.text, entries) ??
    (change === 'renamed' ? fileAt(previous?.text, entries) : undefined)
  );
}

/**
 * The file of `entries` for who was reading file `id` of `from`, which they don't have: the same file
 * at its new path, or the next they do have after it, or else the last before.
 */
function fileLeft(
  from: Drawing | undefined,
  id: string | undefined,
  entries: readonly Entry[],
): string | undefined {
  if (!from || id === undefined) return undefined;
  const has = (each: string) => entries.some((entry) => entry.id === each);
  const at = from.order.indexOf(id);
  return (
    newPathOf(from, id, entries) ??
    from.order.slice(at + 1).find(has) ??
    from.order.slice(0, at).findLast(has)
  );
}

/**
 * Draws a view in a new layer of `parent`, over whatever's there, and keeps where the reader rests in
 * it.
 */
function drawIn(
  parent: HTMLElement,
  {
    compares,
    key,
    ...options
  }: Omit<DrawOptions, 'parent' | 'rested'> & { compares: string; key: string },
): Kept {
  const layer = document.createElement('div');
  layer.className = LAYER;
  parent.append(layer);
  const rested = (place: Place) => places.set(options.tab.id, { place, compares });
  const { nonce, held = false } = options;
  const drawing = draw({ ...options, parent: layer, rested });
  return Object.assign(drawing, { layer, compares, key, nonce, held, stopped: false });
}

/**
 * Keeps where the reader is in tab `tab`'s view `made`, if there's one, for the next to come back
 * to.
 */
function keepPlace(tab: string, made: Kept | undefined): void {
  if (made && !made.stopped) places.set(tab, { place: made.place(), compares: made.compares });
}

/** Has `made` go on on `copy`, what the loader kept of its files as it started on the next. */
function hold(made: Kept, copy: Loader): void {
  if (made.held) return;
  made.held = true;
  made.hold(copy);
}

/**
 * Brings `made` in over `under`, the view it takes the place of, which takes no more input: in a
 * Swap, after which `under` goes, or at once where it `cuts`. `going` holds the views a Swap still
 * runs over, which go at once as another starts.
 */
function takePlace(made: Kept, under: Kept, going: Set<Kept>, cuts: boolean): void {
  for (const each of going) takeDown(each);
  going.clear();
  under.layer.setAttribute('aria-hidden', 'true');
  // What it draws over its code, as a popover, is under the next too.
  under.layer.classList.add('isolate');
  if (cuts) {
    takeDown(under);
    return;
  }
  going.add(under);
  swapIn(made.layer);
  whenSettled(made.layer, () => {
    if (going.delete(under)) takeDown(under);
  });
}

/** Stops a view hearing anything, as the next takes its place or it goes. */
function stop(made: Kept): void {
  if (!made.stopped) made.stop();
  made.stopped = true;
}

/** Takes a view off the page, stopping it first unless it has stopped already. */
function takeDown(made: Kept): void {
  stop(made);
  made.view.destroy();
  made.layer.remove();
}

/** Takes down the view `coming`, unseen yet, if there is one. */
function dropComing(coming: { current: { made: Kept; frame: number } | undefined }): void {
  const next = coming.current;
  if (!next) return;
  coming.current = undefined;
  cancelAnimationFrame(next.frame);
  takeDown(next.made);
}

/** Takes down every view in the box: the one on screen, the one coming and those going. */
function takeAllDown(
  view: { current: Kept | undefined },
  coming: { current: { made: Kept; frame: number } | undefined },
  going: Set<Kept>,
): void {
  dropComing(coming);
  for (const each of going) takeDown(each);
  going.clear();
  const last = view.current;
  view.current = undefined;
  if (last) takeDown(last);
}

/**
 * Why the middle has no diff to draw, and what it says of it: what the diff waits for, that no file
 * changed, or what couldn't be read. `text` is its words.
 */
type Said =
  | { readonly kind: 'waiting'; readonly text: string }
  | { readonly kind: 'none'; readonly text: string }
  | { readonly kind: 'failed'; readonly text: string; readonly problem: DiffProblem };

/**
 * What a diff of `comparison` compares, where that's two of the pull request's `revisions` and not the
 * whole of it: "r1 → r3".
 */
function rangeOf(
  comparison: string | null,
  revisions: ReturnType<typeof useRevisions>,
): string | undefined {
  const ends = comparison === null ? undefined : comparedIn(revisions);
  const from = ends && (ends.from === null ? 'base' : revisionLabel(revisions, ends.from));
  const to = ends && revisionLabel(revisions, ends.to);
  return from && to ? `${from} → ${to}` : undefined;
}

/**
 * What the middle says in place of the diff, when there's something to say: why there's nothing to
 * draw. Nothing while the diff is on its way, or while the tab hasn't opened, since the tab says
 * why it can't in place of its view.
 */
function waitingSays(
  snapshot: Snapshot,
  pull: ReturnType<typeof usePull>,
  revisions: ReturnType<typeof useRevisions>,
): Said | undefined {
  const { state } = snapshot;
  if (!pull?.shown) return undefined;
  if (state?.waiting) return { kind: 'waiting', text: state.waiting };
  if (state?.files?.length === 0) {
    const range = rangeOf(state.comparison, revisions);
    return { kind: 'none', text: range ? `No files changed in ${range}` : 'No files changed' };
  }
  if (state?.problem && state.files === null) {
    return { kind: 'failed', text: problemSays(state.problem), problem: state.problem };
  }
  return undefined;
}

/**
 * Why the diff couldn't be read, as a failed view says it: the words of a read that failed, or,
 * for changes over the limit, that the diff can't show, and why.
 */
function DiffFailed({ said }: { said: Extract<Said, { kind: 'failed' }> }) {
  const large = said.problem.kind === 'tooLarge';
  return (
    <Problem
      layout="view"
      title={large ? 'Can’t show the diff' : said.text}
      reason={large ? said.text : undefined}
    />
  );
}

/**
 * What the middle shows until the diff is drawn. While the tab opens and its files are read, it's
 * the tab's own wait, which this view carries on from whichever drew it before: one mark from the
 * tab opening until the diff is there, over what's read now, or what the diff waits for, as the
 * local copy. A diff with nothing to draw says why, `said`: no files changed, or what couldn't be
 * read. `threads` says the view has waited a while for its threads.
 */
function Waiting({
  tab,
  said,
  threads,
}: {
  tab: PullTab;
  said: Said | undefined;
  threads: boolean;
}) {
  const pull = usePull(tab.id);
  if (said?.kind === 'none') {
    // A range of revisions reads with its arrow drawn as an icon: `r1 → r3`.
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <EmptyState icon="file-diff" title={<Glyphs text={said.text} size={14} />} />
      </div>
    );
  }
  if (said?.kind === 'failed') {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <DiffFailed said={said} />
      </div>
    );
  }
  let status: string | undefined;
  if (said?.kind === 'waiting') status = said.text;
  else if (pull?.shown) status = threads ? 'Reading review threads…' : 'Reading changed files…';
  return (
    <div className="min-h-0 flex-1">
      <MiddlePlaceholder tab={tab} status={status} />
    </div>
  );
}
