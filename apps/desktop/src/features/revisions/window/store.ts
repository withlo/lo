// Each pull request's tab's revisions in the window: what main last sent, what the tab's diff on
// screen shows of them, and the revision picker, while it's open: the row the keyboard is on and
// the two ends. Each is kept with its tab and goes when the tab closes.

import { tabState } from '../../tab/window/shared.ts';
import type { Compared, ComparisonView } from '../contract.ts';
import { main } from './main.ts';
import type { Ends, Marked } from './model.ts';

/** What main last sent of each tab's revisions. */
export const views = tabState<ComparisonView | undefined>(() => undefined);

/** What a pull request's tab's diff on screen shows, as it's drawn. */
export interface Drawn {
  /** The head its newer side is of. */
  readonly head: string;
  /** What it compares, where that's known: for the whole pull request, `head` with the base. */
  readonly compared: Compared | undefined;
  /** Whether it's of the whole pull request. */
  readonly whole: boolean;
}

/**
 * What each tab's diff shows, while it's on screen: what the reader sees, though main is on what
 * comes next, whose diff takes the place of the one drawn once it's ready.
 */
export const drawn = tabState<Drawn | undefined>(() => undefined);

/**
 * The head each tab's diff can't draw, and why, while it's on screen and says so in the diff's place.
 */
export const undrawn = tabState<{ readonly head: string; readonly why: string } | undefined>(
  () => undefined,
);

/**
 * What the comparisons of revisions each tab's diff last drew compare, by their keys, newest first:
 * as main said it when each was first drawn, since it may be on another as one is shown again.
 */
export const compares = tabState<readonly { readonly key: string; readonly compared: Compared }[]>(
  () => [],
);

/** What `view` compares: none before anything's shown. */
export function comparing(view: ComparisonView | undefined): Compared | undefined {
  if (!view) return undefined;
  if (view.comparison) return view.comparison;
  return view.shown === null ? undefined : { from: null, to: view.shown };
}

/** Whether `a` and `b` are the same two revisions compared. */
export function alike(a: Compared | undefined, b: Compared | undefined): boolean {
  return a !== undefined && b !== undefined && a.from === b.from && a.to === b.to;
}

/**
 * Whether tab `tab`'s diff on screen draws what main has it compare, as far as that's known: not
 * once main is on what takes its place.
 */
export function drawsNext(tab: string): boolean {
  const next = comparing(views.get(tab));
  return next === undefined || alike(drawn.get(tab)?.compared, next);
}

/** The revision picker of a tab: closed, or open with the row the keyboard is on and the ends. */
export type Picker =
  | { readonly open: false }
  | { readonly open: true; readonly focused: string | undefined; readonly ends: Ends };

export const pickers = tabState<Picker>(() => ({ open: false }));

/** What other features mark on each tab's revisions. */
export const marked = tabState<Marked>(() => ({}));

/** Takes what main sent. */
export function showView(view: ComparisonView): void {
  views.set(view.id, view);
}

const asked = new Set<string>();

/** Asks main for a tab's revisions, once, for a tab drawn before main said anything of it. */
export function catchUp(id: string): void {
  if (asked.has(id)) return;
  asked.add(id);
  main()
    .list({ id })
    .then((view) => {
      if (view && views.get(id) === undefined) views.set(id, view);
    })
    .catch((error: unknown) => console.error("Lo couldn't ask about a tab's revisions:", error))
    .finally(() => asked.delete(id));
}
