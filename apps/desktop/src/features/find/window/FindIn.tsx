// The find bar over a middle view: drawn while it's open there, on what's searched for, with the
// view's matches in it.

import { FindBar, type Found, type ViewFinder } from '@lo/ui';
import { pageFinder, type PageFind, type PageHost } from '@lo/ui/code';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { closeOnEscape } from '../../../window/commands/registry.ts';
import { useTabState } from '../../tab/window/shared.ts';
import { bars, closeBar, middleOf, offer, typeText } from './bar.ts';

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
  /** Gives the view focus back as the bar closes, where the search took the reader. */
  focus: () => void;
  /** It goes under the header pinned over the view's top. */
  underHeader?: boolean | undefined;
}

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

  useEffect(() => {
    if (!shown || !finder) return undefined;
    return offer(tab, view, { finder, focus: () => takeFocus.current() });
  }, [tab, view, shown, finder]);

  // Its matches are marked again as the view comes back on screen, or another takes its place, as a
  // diff drawn anew does: the reader stays where they are.
  useEffect(() => {
    if (!open || !finder) return undefined;
    finder.find(bars.get(tab).text, { stay: true });
    return () => finder.end();
  }, [tab, open, finder]);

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
