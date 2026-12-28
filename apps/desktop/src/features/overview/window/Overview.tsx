// The overview, the first of a pull request's tab's middle views. A tab that opens on it, as
// Settings says, draws the tab's own wait until it knows whether there's an overview, then stays,
// or hands the middle to the view it opens on without one, which takes the wait over at once,
// before the view has drawn anything of the overview. After that it shows the overview, or why
// there's none to show; one that comes later is offered, never switched to. A tab that opened on
// another view shows it as it is whenever the reader comes to it. A run of a stack's layers on
// screen as one diff has none, which it says. Once the tab is on it, every wait here is the
// overview's skeleton, laid out as the overview will be, which the overview takes the place of in
// one Swap. For a reader who picked it while the tab waited, until it's known whether there's one,
// the wait goes on as the tab's own did, saying what it fetches.
// While it's on screen the overview's keys act on it (`follow.ts`), and with code beside, the diff
// follows the block focus lands on to its code. A right-click on a section's heading is on the
// heading, whose menu folds sections, and one on a term, in the text or its row, is on the term.

import { Swap } from '@lo/ui';
import { NO_TARGET, setScopeSource } from '@lo/ui/commands';
import { generationOf } from '@lo/ui/markdown';
import {
  blockNumber,
  blockOf as blockAround,
  cardsOpen,
  closeCards,
  OverviewSkeleton,
  termAt,
} from '@lo/ui/overview';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { useMenuTarget } from '../../../window/commands/menus.tsx';
import {
  focusAgain,
  returnToMiddle,
  registry,
  setMiddle,
} from '../../../window/commands/registry.ts';
import { FindInPage } from '../../find/window/shared.ts';
import { afterHold } from '../../revisions/window/shared.ts';
import {
  beforeBeside,
  besideNow,
  focusNowhereFor,
  MiddlePlaceholder,
  openedOn,
  showInstead,
  useBeside,
  usePull,
  useTabState,
  type PullTab,
} from '../../tab/window/shared.ts';
import { onStep, stepsChanged } from './blocks.ts';
import { onSelected, selectedIn, selectionTarget } from './define.ts';
import { knownOf, type Known, type Standing } from './facts.ts';
import {
  blockElement,
  drawnIn,
  focusedBlock,
  followBlock,
  hereIn,
  holdBlock,
  IN_STACK,
  loadedNewer,
  placeIn,
  placesFor,
  setDrawn,
  stackTrees,
  takeReveal,
  targetOf,
  trees,
  type DrawnOverview,
} from './follow.ts';
import { useShownStanding, useStanding, useSubject } from './hooks.ts';
import { OVERVIEW_VIEW, WITHOUT_VIEW } from './labels.ts';
import { openingOf, openings, withoutIn } from './opening.ts';
import { folds, headTarget } from './sections.ts';
import { Shown } from './Shown.tsx';
import type { Showing } from './stack.ts';
import { CantShow, NoneInRun, NoOverview, ReadFailed } from './States.tsx';
import { termKeyTarget, termTarget } from './termMenu.ts';
import { blockPinned } from './threaded.ts';

/**
 * What the view waits as while tab `tab` opens, where it opened on the overview: the tab's own wait
 * (`tab`) until what it stays on is chosen, once, which wakes at the bound; the overview's skeleton
 * (`overview`) once there's known to be one, until it shows; and the tab's own as the view hands the
 * middle to the one it opens on without one, until it's gone from the screen, so that one takes the
 * wait over and nothing of the overview is seen on the way. Once chosen, that view is shown if it's
 * the choice and this one is on screen, as it is when the tab opens, unless the reader picked a view
 * while it waited: where they are wins, and the overview picked is shown as it is at once. A tab
 * that opened on another view, as Settings said, is on the overview at once, with no wait.
 */
export function useOpening(
  tab: string,
  known: Known,
  shown: boolean,
): 'tab' | 'overview' | undefined {
  const here = openedOn(tab) === OVERVIEW_VIEW;
  const opened = useTabState(openings, tab);
  const pull = usePull(tab);
  const [now, setNow] = useState(Date.now);
  const since = opened.since ?? (here ? now : 0);
  const decided = here && !opened.on ? openingOf(known, now - since, pull) : 'overview';
  const without = withoutIn(pull);
  // Chosen just now: the other view takes this one's place.
  const hands = decided === 'without' && shown && !opened.chose;

  // The overview leaves the screen while the tab waits only when the reader shows another view, and
  // is back only when they show it.
  useLayoutEffect(() => {
    const current = openings.get(tab);
    if (!here || current.on !== undefined) return;
    if (!shown && !current.chose) openings.set(tab, { ...current, chose: true });
    if (shown && current.chose && !current.picked) {
      openings.set(tab, { ...current, picked: true });
    }
  }, [tab, here, shown]);

  useLayoutEffect(() => {
    const current = openings.get(tab);
    if (current.on !== undefined) return;
    if (decided === 'waiting' || decided === 'coming') {
      const coming = decided === 'coming';
      if (current.since === undefined || current.coming !== coming) {
        openings.set(tab, { ...current, since: current.since ?? since, coming });
      }
      return;
    }
    const on = decided === 'without' ? without : decided;
    openings.set(tab, { ...current, since: current.since ?? since, on, handing: hands });
    // Where that view can't be shown, the overview stays, as it is.
    if (hands && !showInstead(tab, true, WITHOUT_VIEW[without])) {
      openings.update(tab, (was) => ({ ...was, handing: false }));
    }
  }, [tab, decided, since, hands, without]);

  // Gone from the screen, it's handed over.
  useLayoutEffect(() => {
    const current = openings.get(tab);
    if (current.handing && !shown) openings.set(tab, { ...current, handing: false });
  }, [tab, shown, opened.handing]);

  // The bound: past it, the tab goes on without, whatever is still to come.
  useEffect(() => {
    if (decided !== 'waiting') return undefined;
    return afterHold(since, () => setNow(Date.now()));
  }, [decided, since]);

  if ((opened.handing || hands) && shown) return 'tab';
  if (opened.chose) return undefined;
  return decided === 'waiting' ? 'tab' : decided === 'coming' ? 'overview' : undefined;
}

/** What the view shows, once the tab has opened, for what the overview is. */
function Body({
  tab,
  subject,
  standing,
  picked,
  scroller,
  onScreen,
  focused,
}: {
  tab: PullTab;
  /** Whose overview it is: the layer's own, or its stack's. */
  subject: Showing;
  standing: Standing;
  /** The reader picked the overview while the tab still found out whether it has one. */
  picked: boolean;
  scroller: (element: HTMLDivElement | null) => void;
  onScreen: boolean;
  /** The block that has focus, by its number. */
  focused: number | undefined;
}) {
  switch (standing.kind) {
    case 'reading':
    case 'checking':
      return (
        <MiddlePlaceholder
          tab={tab}
          status={`${standing.kind === 'reading' ? 'Fetching' : 'Checking'} ${subject === 'stack' ? 'stack overview' : 'overview'}…`}
          // Not known to come yet, one the reader picked meanwhile goes on as the tab's own wait.
          skeleton={
            picked &&
            subject === 'pull' &&
            standing.kind === 'reading' &&
            !standing.coming ? undefined : (
              <OverviewSkeleton />
            )
          }
        />
      );
    case 'none':
      return <NoOverview tab={tab} standing={standing} onScreen={onScreen} />;
    case 'failed':
      return <ReadFailed tab={tab} problem={standing.problem} subject={subject} />;
    case 'unchecked':
    case 'invalid':
    case 'tooLarge':
    case 'newer':
      return <CantShow tab={tab} standing={standing} onScreen={onScreen} subject={subject} />;
    case 'shown':
      return (
        <Shown
          tab={tab}
          subject={subject}
          standing={standing}
          scroller={scroller}
          onScreen={onScreen}
          focused={focused}
        />
      );
    default:
      standing satisfies never;
      return null;
  }
}

/**
 * Whether focus is in the view itself, or nowhere in particular for it, so the overview can take it
 * as it comes on screen.
 */
function focusIsFree(own: HTMLElement): boolean {
  return own.contains(document.activeElement) || focusNowhereFor(own);
}

/**
 * A pull request's tab's overview, in its middle; or, for a run of a stack's layers, that it has
 * none.
 */
export function OverviewView({ tab, shown }: { tab: PullTab; shown: boolean }) {
  return tab.run ? <InRun tab={tab} shown={shown} /> : <Overview tab={tab} shown={shown} />;
}

/** The view in a run of layers: no overview, and the way to the diff. */
function InRun({ tab, shown }: { tab: PullTab; shown: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  // While it's on screen, it's the middle view `Esc` gives focus back to, and it takes focus that's
  // free as it comes: not from the code beside it.
  useEffect(() => {
    if (!shown) return undefined;
    const take = () => root.current?.focus({ preventScroll: true });
    if (root.current && focusIsFree(root.current)) focusAgain(root.current, take);
    return setMiddle({
      focus: take,
      root: () => root.current,
      holds: (element) => element === root.current,
      here: () => undefined,
    });
  }, [shown]);
  return (
    <div ref={root} className="h-full outline-none" tabIndex={-1} data-lo-overview="run">
      <NoneInRun tab={tab} />
    </div>
  );
}

/** A pull request's tab's overview, in its middle. */
function Overview({ tab, shown }: { tab: PullTab; shown: boolean }) {
  // The stack's overview, in place of the layer's own while it's asked for; how the tab opens goes
  // by the layer's own.
  const subject = useSubject(tab.id);
  const ownStanding = useStanding(tab.id);
  const standing = useShownStanding(tab, subject);
  const known = knownOf(ownStanding);
  const waiting = useOpening(tab.id, known, shown);
  const picked = useTabState(openings, tab.id, (opened) => opened.picked && !opened.seen);
  const root = useRef<HTMLDivElement>(null);
  /** The overview's scrolling article, while one shows: what takes focus. */
  const article = useRef<HTMLDivElement | null>(null);
  const scroller = useCallback((element: HTMLDivElement | null) => {
    article.current = element;
    if (element) element.tabIndex = -1;
  }, []);
  const tree = standing.kind === 'shown' ? standing.parsed.tree : undefined;
  const generation = tree && generationOf(tree);
  // A walkthrough's step changing changes the code it points at.
  useSyncExternalStore(onStep, stepsChanged);

  // The block with focus, for its ring.
  const [focused, setFocused] = useState<number | undefined>(undefined);

  // The tab's places in the overview, for `⌃o` and `⌃i`.
  useEffect(() => placesFor(tab.id), [tab.id]);

  // Seen on screen as it shows, it's no longer offered.
  useEffect(() => {
    if (shown && known === 'shown' && !openings.get(tab.id).seen) {
      openings.update(tab.id, (current) => ({ ...current, seen: true }));
    }
  }, [tab.id, shown, known]);

  // While it's on screen, the middle view, which `Esc` gives focus back to, after closing a term's
  // card; and where the tab is in it, for history. While the tab still chooses what to open on, it's
  // the overview's place too, so a file opened from the tree has a way back.
  useEffect(() => {
    if (!shown) {
      // Hidden, it gives focus it had to the middle view now, as `Esc` gives it back, or to the
      // middle of the window while there's none. As it hands the tab to the timeline there's none,
      // since this runs before the view shown in its place takes the middle: focus is nowhere in
      // particular, for that view to take as it draws. Left on a hidden view, focus stays there
      // until the browser drops it, and that drops the keys typed meanwhile. Focus elsewhere, as in
      // the stack's tree, stays where it is.
      if (root.current?.contains(document.activeElement)) returnToMiddle();
      return undefined;
    }
    const take = () => (article.current ?? root.current)?.focus({ preventScroll: true });
    // A block history brought back has focus already.
    const own = root.current;
    const active = document.activeElement;
    const placed = active !== own && active !== article.current && own?.contains(active);
    if (own && !placed && focusIsFree(own)) focusAgain(own, take);
    return setMiddle({
      focus: take,
      root: () => root.current,
      holds: (element) => element === (article.current ?? root.current),
      // The block the reader is at, or with none, the overview itself: a file opened from here
      // still has a way back.
      here: () => {
        const now = drawnIn(tab.id);
        const at = now && hereIn(now);
        if (at) return at;
        return subject === 'stack'
          ? { view: 'overview', at: NO_TARGET, within: IN_STACK }
          : { view: 'overview', at: NO_TARGET };
      },
      // A term's card open closes on `Esc`, and then a code block's threads' popover pinned, with
      // focus in the overview.
      escape: (focus) => {
        if (cardsOpen()) return closeCards;
        const pinned = blockPinned(tab.id);
        if (!pinned || !focus || !root.current?.contains(focus)) return undefined;
        return () => void pinned.closePopover();
      },
    });
  }, [tab.id, shown, waiting, subject]);

  // While it's on screen and shows an overview, the keys act on it, and a block history asked
  // for meanwhile is shown.
  useLayoutEffect(() => {
    const element = root.current;
    if (!shown || waiting || !tree || generation === undefined || !element) return undefined;
    (subject === 'stack' ? stackTrees : trees).set(tab.id, generation);
    // The places in blocks this overview doesn't have are gone from the tab's history.
    registry().history.dropGone(tab.id);
    const drawn: DrawnOverview = {
      tab: tab.id,
      tree,
      generation,
      root: element,
      scroller: () => article.current,
      stack: subject === 'stack',
    };
    const stop = setDrawn(drawn);
    // A newer overview asked for replaced the blocks, and what had focus with them.
    const newer = loadedNewer(tab.id, generation);
    const active = document.activeElement;
    const lost = active === null || active === document.body || element.contains(active);
    if (!takeReveal(drawn) && newer && lost) {
      (article.current ?? element).focus({ preventScroll: true });
    }
    return stop;
  }, [tab.id, shown, waiting, tree, generation, subject]);

  // What a key acts on: a term with focus, in the text or its row, so the menu key opens the term's
  // menu, and the block it's in for a block's keys; a section's heading with focus on it, its
  // chevron or `⋯`, open or collapsed, so the menu key opens the heading's menu; else the block
  // with focus. With text selected, that text over it.
  useEffect(() => {
    const element = root.current;
    if (!element) return undefined;
    return setScopeSource(element, {
      target: () => {
        const drawn = drawnIn(tab.id);
        if (!drawn) return NO_TARGET;
        const atFocus = () => {
          const active = document.activeElement;
          const term = termKeyTarget(drawn, active);
          if (term) return term;
          const heading = active ? headTarget(drawn, active) : undefined;
          if (heading) return heading;
          const block = focusedBlock(drawn);
          return (block && targetOf(drawn, block)) ?? NO_TARGET;
        };
        const box = article.current?.querySelector('.lo-ov__article');
        const selected = box ? selectedIn(box) : undefined;
        return selected ? selectionTarget(selected, atFocus()) : atFocus();
      },
    });
  }, [tab.id, waiting]);

  // The block with focus, as focus moves. With code beside, focus landing on another block than the
  // one it was last in, by a key or a click, has the diff follow it to its code; focus coming back
  // to the same block, as from the code, leaves the diff where it is.
  const followed = useRef<number | undefined>(undefined);
  useEffect(() => {
    const element = root.current;
    if (!element) return undefined;
    const track = (event: FocusEvent) => {
      const drawn = drawnIn(tab.id);
      const block = drawn && focusedBlock(drawn);
      const number = block && blockNumber(block);
      setFocused(number);
      if (event.type !== 'focusin' || !drawn || !block || number === followed.current) return;
      followed.current = number;
      if (besideNow()) followBlock(drawn, block);
    };
    element.addEventListener('focusin', track);
    element.addEventListener('focusout', track);
    return () => {
      element.removeEventListener('focusin', track);
      element.removeEventListener('focusout', track);
    };
  }, [tab.id, waiting]);

  // A section folding with focus on its heading changes the block that has it, as the heading
  // becomes one or stops being one, with no focus moving.
  const folded = useTabState(folds, tab.id);
  useLayoutEffect(() => {
    const drawn = drawnIn(tab.id);
    const block = drawn && focusedBlock(drawn);
    setFocused(block && blockNumber(block));
  }, [tab.id, folded]);

  // The block the reader is at stays where it is on the page as the code beside comes and goes:
  // as the overview takes its new width, and as the blocks above it settle to it.
  const place = useRef<{ block: number; top: number } | undefined>(undefined);
  useEffect(() => {
    if (!shown) return undefined;
    return beforeBeside(() => {
      const drawn = drawnIn(tab.id);
      place.current = drawn && placeIn(drawn);
      // Only as the views take their new widths: kept no longer, where the window has no room.
      requestAnimationFrame(() => {
        place.current = undefined;
      });
    });
  }, [tab.id, shown]);
  const beside = useBeside(tab.id);
  useLayoutEffect(() => {
    const kept = place.current;
    place.current = undefined;
    const drawn = drawnIn(tab.id);
    const block = drawn && kept && blockElement(drawn, kept.block);
    return drawn && kept && block ? holdBlock(drawn, block, kept.top) : undefined;
  }, [tab.id, beside]);

  // A right-click on a block: the block's menu; on a section's heading, the heading's; on a term,
  // in the text or its row, the term's; on text selected, more of it than a term, that text's, then
  // whichever of those it's over.
  const menu = useMenuTarget((event) => {
    const drawn = drawnIn(tab.id);
    const box = article.current?.querySelector('.lo-ov__article');
    if (!drawn || !box || !(event.target instanceof Element)) return undefined;
    const { target } = event;
    const term = termAt(target);
    const within = term && box.contains(term.element) ? term : undefined;
    const clicked = () => {
      if (within) return termTarget(drawn, within);
      const heading = headTarget(drawn, target);
      if (heading) return heading;
      const block = blockAround(box, target);
      return block && targetOf(drawn, block);
    };
    const selected = onSelected(box, event, within?.element) ? selectedIn(box) : undefined;
    if (!selected || selected.kind === 'code') return clicked();
    return selectionTarget(selected, clicked());
  });

  if (waiting) {
    // It stands in for the middle of the window until the tab has a view to show: focus on it is
    // nowhere in particular, so keys typed as the tab opens go on in the view that draws and takes
    // focus from it, as they do on the middle itself, the timeline's as the tab hands it over.
    return (
      <div ref={root} className="h-full outline-none" tabIndex={-1} data-lo-middle>
        <MiddlePlaceholder
          tab={tab}
          skeleton={waiting === 'overview' ? <OverviewSkeleton /> : undefined}
        />
      </div>
    );
  }
  return (
    <>
      <div
        ref={root}
        className="h-full outline-none"
        tabIndex={-1}
        data-lo-scope="overview"
        data-lo-overview={standing.kind}
        {...menu}
      >
        {/* The layer's own overview and its stack's swap in place. */}
        <Swap id={subject} className="h-full">
          <Body
            tab={tab}
            subject={subject}
            standing={standing}
            picked={picked}
            scroller={scroller}
            onScreen={shown}
            focused={focused}
          />
        </Swap>
      </div>
      <FindInPage
        tab={tab.id}
        view={OVERVIEW_VIEW}
        shown={shown}
        of={generation === undefined ? undefined : `${subject} ${generation}`}
        root={() => article.current?.querySelector<HTMLElement>('.lo-ov__article') ?? null}
        scroller={() => article.current}
        focus={(on) => {
          const box = article.current?.querySelector('.lo-ov__article');
          const block = on && box && blockAround(box, on);
          // The block it's in, which the block keys go on from.
          if (block) block.focus({ preventScroll: true });
          else focusAgain(root.current, () => article.current?.focus({ preventScroll: true }));
        }}
      />
    </>
  );
}
