// The stack each view of a pull request's tab is in, as main last said, the layer the keyboard is
// on in its tree, and the layers being selected there: kept with the view, and gone when its tab
// closes. And where `]s` and `[s` go from a layer: main sends the rows in the core's walk, so the
// next row is the next layer.

import { tabState } from '../../tab/window/shared.ts';
import type { Row, StackState, StackView } from '../contract.ts';
import { main } from './main.ts';
import type { Choice } from './runs.ts';

/** Why a layer can't be acted on: it isn't in the stack any more. */
export const STACK_CHANGED = 'The stack has changed';

/** Each view's stack, as main last said: nothing until it has. */
export const stacks = tabState<StackView | undefined>(() => undefined);

/**
 * The layer the keyboard is on in each view's stack tree, by number, once it's been on one; or
 * {@link OVERVIEW_ROW}, the stack overview's row.
 */
export const focused = tabState<number | undefined>(() => undefined);

/** The keyboard on the stack overview's row, first in the tree, rather than on a layer. */
export const OVERVIEW_ROW = 0;

/** The stack overview's row, as a key's or a menu's target. */
export const OVERVIEW_TARGET = { kind: 'row', row: 'stack-overview' } as const;

/** The layers being selected in each view's stack tree, while some are. */
export const choosing = tabState<Choice | undefined>(() => undefined);

/**
 * What went wrong showing `layers` as one diff, and what the error said, under the stack's tree
 * until they're shown again.
 */
export const runTrouble = tabState<
  | { readonly title: string; readonly details: string; readonly layers: readonly number[] }
  | undefined
>(() => undefined);

/** Takes what main sent of a view's stack. */
export function takeStack({ id, stack }: StackState): void {
  if (JSON.stringify(stacks.get(id)) !== JSON.stringify(stack)) stacks.set(id, stack);
}

const asked = new Set<string>();

/** Asks main for a view's stack, once at a time, for a view drawn before main said anything of it. */
export function catchUp(id: string): void {
  if (asked.has(id)) return;
  asked.add(id);
  main()
    .state({ id })
    .then((state) => {
      // A topic that came meanwhile is newer.
      if (state && stacks.get(id) === undefined) takeStack(state);
    })
    .catch((error: unknown) => console.error("Lo couldn't ask about a tab's stack:", error))
    .finally(() => asked.delete(id));
}

/** The rows of `view`'s tree: a stack's, or the one a tree shows when no other can be found. */
export function rowsOf(view: StackView | undefined): readonly Row[] {
  if (view?.kind === 'stack') return view.rows;
  const row = view?.kind === 'none' ? view.lone?.row : undefined;
  return row ? [row] : [];
}

/**
 * The tree drawn last: a view of a pull request's tab, its layer, its stack, and whether it had the
 * stack overview's row, or the view before a run of layers did.
 */
interface LastTree {
  readonly id: string;
  readonly number: number;
  readonly view: Extract<StackView, { kind: 'stack' }>;
  readonly overview: boolean;
}

let last: LastTree | undefined;

/** The tree drawn last, if one was. */
export function lastTree(): LastTree | undefined {
  return last;
}

/** Keeps `tree`, as it's drawn, as the last. */
export function keepLastTree(tree: LastTree): void {
  last = tree;
}

/** Whether `a` and `b` are views of one pull request's tab, whose ids start with the tab's own. */
export function sameTab(a: string, b: string): boolean {
  return a !== b && a.split(':', 1)[0] === b.split(':', 1)[0];
}

/**
 * `view`, a layer's stack, as layer `number`'s view starts with it until main says its own: the same
 * rows, with that one on screen. Nothing when it isn't one of them.
 */
export function treeFrom(view: LastTree['view'], number: number): StackView | undefined {
  if (!view.rows.some((row) => row.number === number)) return undefined;
  const rows = view.rows.map((row) => ({ ...row, current: row.number === number }));
  // Where a diff starts is the layer's own.
  return { ...view, rows, notes: view.notes.filter((note) => note.kind !== 'start') };
}

/** The layers of `view`, by number, in the order the tree lists them and `]s` walks them. */
export function layersOf(view: StackView | undefined): readonly number[] {
  return rowsOf(view).map((row) => row.number);
}

/** A pull request's layer alone, where it's in a stack and no other layer shows. */
type Lone = NonNullable<Extract<StackView, { kind: 'none' }>['lone']>;

/** Whether `lone` may be in a stack all the same, as far as Lo could read. */
export function mayHaveMore({ notes }: Lone): boolean {
  return notes.some(({ kind }) => kind === 'busy');
}

/** Why the tree of `lone` shows no other layer, as `]s` and `v` say it. */
export function whyAlone({ notes }: Lone): string {
  for (const note of notes) {
    switch (note.kind) {
      case 'mergedFailed':
      case 'busy':
        return note.text;
      case 'limited':
        return 'The other layers weren’t found';
      case 'lost':
        return 'The other layers can’t be found';
      case 'github':
      case 'merged':
      case 'checking':
      case 'cycle':
      case 'start':
        break;
      default:
        note satisfies never;
        throw new Error(`A note of a kind Lo doesn’t know: ${JSON.stringify(note)}.`);
    }
  }
  return 'The other layers can’t be found';
}

/**
 * That the search for layers stopped short: after `searched` pull requests, or at another of its
 * limits.
 */
export function limitedText(searched: number | null): string {
  const looked =
    searched === null
      ? 'Only part of this stack was looked up.'
      : `Only ${searched.toLocaleString('en')} pull requests were searched.`;
  return `${looked} Layers may be missing.`;
}

/** Whether main was asked to read what GitHub keeps of each view's stack. */
const looked = tabState<boolean>(() => false);

/**
 * Asks main to read what GitHub keeps of view `id`'s stack, once while the view is open, or again
 * with `again`, as Try again does.
 */
export function look(id: string, again = false): void {
  if (!again && looked.get(id)) return;
  looked.set(id, true);
  main()
    .look({ id, again })
    .catch((error: unknown) => {
      looked.set(id, false);
      console.error("Lo couldn't read a tab's stack again:", error);
    });
}

/**
 * The layer the keyboard is on in `view`'s tree: `keyboard`, the one it was put on, while it's still
 * a layer, or else `onScreen`, the layer on screen, or the first.
 */
export function keyboardLayer(
  view: StackView | undefined,
  keyboard: number | undefined,
  onScreen: number,
): number | undefined {
  const layers = layersOf(view);
  if (keyboard !== undefined && layers.includes(keyboard)) return keyboard;
  return layers.includes(onScreen) ? onScreen : layers[0];
}

/**
 * The layer `by` steps from `number` in `view`, the stack it's in: the next one for `]s`, the one
 * before for `[s`. The walk doesn't go round: at either end, or without a stack, it says why not. One
 * whose overview names a stack (`named`) is in one, though its other layers can't be found, and one
 * whose stack couldn't be read, or not all of it, may be.
 */
export function stepFrom(
  view: StackView | undefined,
  number: number,
  by: 1 | -1,
  named = false,
): { layer: number } | { why: string } {
  switch (view?.kind) {
    case undefined:
    case 'unknown':
      return { why: 'Checking stack…' };
    case 'none': {
      const { lone } = view;
      const failed = lone?.notes.some((note) => note.kind === 'mergedFailed') === true;
      return {
        why:
          lone && (named || failed || mayHaveMore(lone))
            ? whyAlone(lone)
            : `#${number} isn’t in a stack`,
      };
    }
    case 'stack': {
      const layers = layersOf(view);
      const at = layers.indexOf(number);
      if (at < 0) return { why: STACK_CHANGED };
      const layer = layers[at + by];
      if (layer !== undefined) return { layer };
      return { why: `#${number} is the ${by > 0 ? 'top' : 'bottom'} layer` };
    }
    default:
      view satisfies never;
      throw new Error(`A stack of a kind Lo doesn’t know: ${JSON.stringify(view)}.`);
  }
}
