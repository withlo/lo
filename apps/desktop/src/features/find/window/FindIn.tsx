// The find bar over a middle view: drawn while it's open there, on what's searched for, with the
// view's matches in it.

import { FindBar, type Found, type ViewFinder } from '@lo/ui';
import { pageFinder, type PageFind, type PageHost } from '@lo/ui/code';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { closeOnEscape } from '../../../window/commands/registry.ts';
import { useTabState } from '../../tab/window/shared.ts';
import { bars, closeBar, inBar, middleOf, offer, typeText } from './bar.ts';

/** The commands of the bar's buttons. */
const COMMANDS = {
  next: 'find.next',
  previous: 'find.previous',
  more: 'find.more',
  close: 'find.close',
};

export interface FindInProps {
  /** The tab, or the view of a pull request's tab, it's in. */
  tab: string;
  /** The middle view it's over, by id. */
  view: string;
  /** Whether that's on screen. */
  shown: boolean;
  /** What finds text in it: nothing while it has nothing to search, as while it loads. */
  finder: ViewFinder | undefined;
  /** Gives the view focus back as the bar closes on a match, where the search took the reader. */
  focus: () => void;
  /** It goes under the header pinned over the view's top. */
  underHeader?: boolean | undefined;
}

/** The keys that change others, and do nothing by themselves. */
const MODIFIERS: ReadonlySet<string> = new Set(['Alt', 'Control', 'Meta', 'Shift']);

/** What `finder` has found, re-rendering as it changes. */
function useFound(finder: ViewFinder | undefined): Found | undefined {
  const subscribe = useCallback(
    (listener: () => void) => finder?.subscribe(listener) ?? (() => {}),
    [finder],
  );
  return useSyncExternalStore(subscribe, () => finder?.found);
}

export function FindIn({ tab, view, shown, finder, focus, underHeader }: FindInProps) {
  const bar = useTabState(bars, tab);
  const open = shown && bar.over === view;
  const found = useFound(finder);
  const field = useRef<HTMLInputElement>(null);
  const takeFocus = useRef(focus);
  takeFocus.current = focus;
  /** What had focus before the bar did, such as a comment box. */
  const before = useRef<EventTarget | null>(null);

  useEffect(() => {
    if (!shown || !finder) return undefined;
    const giveBack = () => {
      const had = finder.went ? null : before.current;
      if (had instanceof HTMLElement) had.focus({ preventScroll: true });
      // One that's gone, or hidden, takes none.
      if (document.activeElement !== had) takeFocus.current();
    };
    return offer(tab, view, { finder, focus: giveBack });
  }, [tab, view, shown, finder]);

  // Its matches are marked again as the view comes back on screen, or another takes its place, as a
  // diff drawn anew does: the reader stays where they are.
  useEffect(() => {
    if (!open || !finder) return undefined;
    finder.find(bars.get(tab).text, { stay: true });
    return () => finder.end();
  }, [tab, open, finder]);

  // A match it still waits for, of a file on its way, is one the reader goes to unless they do
  // something else meanwhile.
  useEffect(() => {
    if (!open || !finder) return undefined;
    const listening = new AbortController();
    const elsewhere = (event: Event) => {
      if (inBar(event.target)) return;
      if (event instanceof KeyboardEvent && MODIFIERS.has(event.key)) return;
      finder.stay();
    };
    for (const type of ['wheel', 'pointerdown', 'keydown']) {
      const { signal } = listening;
      document.addEventListener(type, elsewhere, { capture: true, passive: true, signal });
    }
    return () => listening.abort();
  }, [open, finder]);

  useEffect(() => {
    if (!open) return undefined;
    const came = ({ target, relatedTarget }: FocusEvent) => {
      if (inBar(target) && !inBar(relatedTarget)) before.current = relatedTarget;
    };
    document.addEventListener('focusin', came);
    return () => {
      document.removeEventListener('focusin', came);
      before.current = null;
    };
  }, [open]);

  // Its field takes focus each time the reader asks for it, and not as the tab comes back with it
  // open.
  const answered = useRef(bar.asked);
  useEffect(() => {
    if (!open || answered.current === bar.asked) return;
    answered.current = bar.asked;
    field.current?.focus({ preventScroll: true });
    field.current?.select();
  }, [open, bar.asked]);

  // From the view, `Esc` closes it once the view has nothing of its own open.
  useEffect(() => {
    if (!open) return undefined;
    return closeOnEscape((focused) =>
      middleOf(focused) === view ? () => closeBar(tab) : undefined,
    );
  }, [tab, view, open]);

  return (
    <FindBar
      open={open}
      text={bar.text}
      onText={(text) => typeText(tab, finder, text)}
      found={found}
      within={finder?.within}
      commands={COMMANDS}
      fieldRef={field}
      underHeader={underHeader}
    />
  );
}

export interface FindInPageProps extends Omit<FindInProps, 'finder' | 'focus'>, PageHost {
  /** What the view shows, by a key that changes with it: nothing while there's nothing to search. */
  of: string | undefined;
  /** Gives the view focus back, at `on`, the element with the match the reader is at, if they are. */
  focus: (on: Element | undefined) => void;
}

/** The find bar over a view drawn as text on the page, in `root`, which `scroller` scrolls. */
export function FindInPage({ of, root, scroller, focus, ...bar }: FindInPageProps) {
  const { shown } = bar;
  const [found, setFound] = useState<PageFind>();
  const host = useRef<PageHost>({ root, scroller });
  host.current = { root, scroller };
  useEffect(() => {
    if (!shown || of === undefined) return undefined;
    const made = pageFinder({
      root: () => host.current.root(),
      scroller: () => host.current.scroller(),
    });
    setFound(made);
    return () => {
      setFound(undefined);
      made.destroy();
    };
  }, [shown, of]);
  return <FindIn {...bar} finder={found?.finder} focus={() => focus(found?.on())} />;
}
