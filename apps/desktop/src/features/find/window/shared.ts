// What finding text shares with the views it's found in: the find bar each draws over itself, for a
// view that finds its own text, as a code view does, or for one drawn as text on the page; whether a
// view is searched, for one that draws only what's near the screen; and what a code view's own keys
// that search do.

import type { FindKey } from '@lo/ui/code';
import { createElement, type ReactNode } from 'react';

import { useMiddle, useTabState } from '../../tab/window/shared.ts';
import { bars, pressed } from './bar.ts';
import {
  FindIn as Over,
  type FindInProps,
  FindInPage as OverPage,
  type FindInPageProps,
} from './FindIn.tsx';

export type { FindInPageProps, FindInProps } from './FindIn.tsx';

/**
 * The find bar over a middle view, for the view to draw over itself, in the positioned box around it
 * and outside its own element, whether or not it's open. While the view is on screen with something
 * to search, `⌘F` opens it there.
 */
export function FindIn(props: FindInProps): ReactNode {
  return createElement(Over, props);
}

/** The same over a view drawn as text on the page, whose text is found there. */
export function FindInPage(props: FindInPageProps): ReactNode {
  return createElement(OverPage, props);
}

/** Whether the find bar is open over middle view `view` of tab `tab`, and the view on screen. */
export function useSearching(tab: string, view: string): boolean {
  const { onScreen } = useMiddle(tab);
  const over = useTabState(bars, tab, (bar) => bar.over === view);
  return over && onScreen.includes(view);
}

/** Does what a key that searches, pressed in a code view with Vim keys off, asks for. */
export function findKey(key: FindKey): void {
  pressed(key);
}
