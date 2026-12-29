// What the stack's keys and clicks do: `]s` and `[s` show the next and previous layer, `-` in the
// file tree goes up to the stack's tree, and `+` back down, and there the keyboard moves from layer
// to layer, shows one, opens one on GitHub, or converts the chain through one to a GitHub stack. A
// layer shows in its tab, which keeps a view of each layer shown, so each keeps its place; showing
// one isn't a jump.
//
// And several layers as one diff: `v` starts selecting them, `j` and `k` move the selection's end
// along its branch, and `⏎` asks main for a view of them, which opens on its diff. `Esc`, or the
// bar over it, goes back to the layer they were selected from, and `]s` and `[s` go on from that
// layer.

import { bringBack, STACK_OVERVIEW_KEY } from '@lo/ui';
import type { BringBack, Target } from '@lo/ui/commands';

import { IpcError } from '../../../ipc/contract.ts';
import { refuse } from '../../../window/commands/notices.tsx';
import { askedFrom } from '../../../window/commands/overlays.tsx';
import {
  canEscape,
  escapeInMiddle,
  escapeToMiddle,
  focusMiddle,
  registry,
} from '../../../window/commands/registry.ts';
import { client } from '../../../window/ipc.ts';
import { showDiff, showPlace } from '../../diff/window/shared.ts';
import {
  hasStackOverview,
  showOwnOverview,
  showStackOverview,
} from '../../overview/window/shared.ts';
import { headingIn, contract as tabContract } from '../../tab/contract.ts';
import {
  activeTab,
  onActiveTab,
  pullOf,
  runViewOf,
  sendsOff,
  withoutBidi,
  type PullTab,
} from '../../tab/window/shared.ts';
import { goToTree } from '../../tree/window/shared.ts';
import { writersTop, type Row } from '../contract.ts';
import { makeStack } from './actions.ts';
import {
  choosing,
  focused,
  keyboardLayer,
  layersOf,
  OVERVIEW_ROW,
  OVERVIEW_TARGET,
  rowsOf,
  runTrouble,
  STACK_CHANGED,
  stacks,
  stepFrom,
  whyAlone,
} from './layers.ts';
import { main } from './main.ts';
import { chainIn, heldUpTo, layersName, stepChoice, type Choice } from './runs.ts';

const tabs = () => client(tabContract);

/** Where the stack's tree is on the DOM: the tab on screen's, the only one drawn. */
const TREE = '[data-lo-scope="stack"]';

/** The pull request's tab on screen, as its view on screen, or why a key for it can't run. */
export function pullOnScreen(): PullTab | string {
  const tab = activeTab();
  return tab?.kind === 'pull' ? tab : 'Open a pull request first';
}

/** The stack's tree on screen, if it's drawn. */
function treeOnScreen(): HTMLElement | undefined {
  const tree = document.querySelector(TREE);
  return tree instanceof HTMLElement ? tree : undefined;
}

/**
 * Whether the stack's tree takes focus back once the next view is drawn: it had it as the layer it
 * showed went, so the keyboard stays in the stack while it walks it.
 */
let refocus = false;

/** Whether the stack's tree should take focus as it's drawn, which it does once. */
export function takeRefocus(): boolean {
  const now = refocus;
  refocus = false;
  return now;
}

/**
 * Shows layer `number` in pull request's tab `tab`, named by its view on screen: its view of that
 * layer, made the first time, which shows the title and state the layer's row in the tree has until
 * GitHub says them. Focus in the stack's tree stays there, on the layer shown.
 */
export function showLayer(tab: PullTab, number: number): Promise<string | undefined> {
  // A run on screen is left for any of its layers, its top one too. The layer's view shows its
  // own overview, not the stack's.
  if (number === tab.number && !tab.run) {
    showOwnOverview(tab.id);
    return Promise.resolve(tab.id);
  }
  const tree = treeOnScreen();
  refocus = tree !== undefined && tree.contains(document.activeElement);
  const row = rowsOf(stacks.get(tab.id)).find((each) => each.number === number);
  const heading = row && headingIn(row);
  return tabs()
    .layer({ id: tab.id, number, ...(heading === undefined ? {} : { heading }) })
    .then((id) => {
      if (id !== undefined) showOwnOverview(id);
      return id;
    })
    .catch((error: unknown) => {
      refocus = false;
      console.error("Lo couldn't show the layer:", error);
      return undefined;
    });
}

/**
 * The layer `]s` or `[s` last asked main to show, from the tab on screen then, until another tab is
 * on screen or main can't show it: a step typed meanwhile, before main's answer reaches the window,
 * goes on from it, rather than asking for the same layer again.
 */
let asking: { readonly tab: string; readonly layer: number } | undefined;

/**
 * Where `]s` (`by` 1) or `[s` (-1) goes from the layer on screen, or from a run's, the layer it was
 * chosen from, or from the layer still being asked for, `count` layers on but no further than the
 * last or the first, or why it can't go one.
 */
function stepOnScreen(by: 1 | -1, count = 1): { tab: PullTab; layer: number } | string {
  const tab = pullOnScreen();
  if (typeof tab === 'string') return tab;
  const view = stacks.get(tab.id);
  if (view?.kind !== 'stack' && pullOf(tab.id)?.acting?.kind === 'anonymous') {
    return 'Sign in to see the stack';
  }
  const from = asking?.tab === tab.id ? asking.layer : (tab.run?.from ?? tab.number);
  const step = stepFrom(view, from, by, hasStackOverview(tab.id));
  if ('why' in step) return step.why;
  let { layer } = step;
  for (let left = count - 1; left > 0; left--) {
    const further = stepFrom(view, layer, by);
    if ('why' in further) break;
    layer = further.layer;
  }
  return { tab, layer };
}

/**
 * `]s` and `[s`: show the next or previous layer, or with a count that many on, unless it's the last
 * or the first.
 */
export function walking(by: 1 | -1) {
  return {
    run: (_target?: unknown, count = 1) => {
      const step = stepOnScreen(by, count);
      if (typeof step === 'string') return;
      const ask = { tab: step.tab.id, layer: step.layer };
      asking = ask;
      const done = () => {
        stop();
        if (asking === ask) asking = undefined;
      };
      const stop = onActiveTab((now) => {
        if (now?.id !== ask.tab) done();
      });
      void showLayer(step.tab, step.layer).then((shown) => {
        if (shown === undefined || shown === ask.tab) done();
      });
    },
    enabled: () => {
      const step = stepOnScreen(by);
      return typeof step === 'string' ? step : true;
    },
  };
}

/** The layer the keyboard is on in `tab`'s stack tree: the one it was put on, or the one on screen. */
export function focusedLayer(tab: PullTab): number | undefined {
  return keyboardLayer(stacks.get(tab.id), focused.get(tab.id), tab.number);
}

/** Whether the keyboard is on the stack overview's row in `tab`'s stack tree, which it has. */
export function onOverviewRow(tab: PullTab): boolean {
  return focused.get(tab.id) === OVERVIEW_ROW && hasStackOverview(tab.id);
}

/** What brings row `key` of the stack's tree back, where it's scrolled out of sight, as a target has it. */
function awayAt(key: string): { away?: { line: BringBack } } {
  const row = treeOnScreen()?.querySelector(`[data-key="${CSS.escape(key)}"]`);
  const line = row ? bringBack(row) : undefined;
  return line ? { away: { line } } : {};
}

/** What a key in the stack's tree acts on: the stack overview's row, or the layer the keyboard is on. */
export function stackTarget(tab: PullTab): Target {
  if (onOverviewRow(tab)) return { ...OVERVIEW_TARGET, ...awayAt(STACK_OVERVIEW_KEY) };
  const layer = focusedLayer(tab);
  if (layer === undefined) return { kind: 'none' };
  return { kind: 'layer', layer, ...awayAt(String(layer)) };
}

/** The file tree on screen, if it's drawn. */
function filesOnScreen(): boolean {
  return document.querySelector('[data-lo-scope="tree"]') !== null;
}

/**
 * `+` in the stack's tree: goes down to the file tree, at the file on screen, as `-` goes up. With
 * the left panel hidden, it shows the panel first, and goes there once it's drawn.
 */
export const goDown = {
  run(): void {
    const tab = pullOnScreen();
    if (typeof tab === 'string') return;
    if (filesOnScreen() || treeOnScreen()) {
      goToTree(tab.id);
      return;
    }
    registry().run('tab.leftPanel', { kind: 'none' });
    // Two frames: the panel is drawn on the first, and its tree on the next.
    requestAnimationFrame(() => requestAnimationFrame(() => goToTree(tab.id)));
  },
  enabled(): true | string {
    const tab = pullOnScreen();
    return typeof tab === 'string' ? tab : true;
  },
};

/**
 * `-` in the file tree: goes up to the stack's tree, at the layer on screen, when the view on screen
 * has one; otherwise it's `-` as in the code, back to the file on screen in the file tree, and it
 * says why there's no stack.
 */
export function goUp(): void {
  const tab = pullOnScreen();
  if (typeof tab === 'string') return;
  const tree = treeOnScreen();
  if (!tree) {
    goToTree(tab.id);
    const none = stacks.get(tab.id)?.kind === 'stack' ? undefined : stepOnScreen(1);
    if (typeof none === 'string') refuse(none);
    return;
  }
  focused.set(tab.id, tab.number);
  tree.focus();
}

/**
 * `j` and `k` in the stack's tree: moves the keyboard a layer, stopping at the ends. While a run is
 * being chosen, they move its end along its branch, and the keyboard with it.
 */
export function moveFocus(by: 1 | -1): void {
  const tab = pullOnScreen();
  if (typeof tab === 'string') return;
  const view = stacks.get(tab.id);
  const choice = choosing.get(tab.id);
  if (choice && view?.kind === 'stack') {
    const next = stepChoice(view.rows, choice, by);
    choosing.set(tab.id, next);
    focused.set(tab.id, next.end);
    return;
  }
  // The stack overview's row is first, above the bottom layer, while the stack has one.
  const rows = hasStackOverview(tab.id) ? [OVERVIEW_ROW, ...layersOf(view)] : layersOf(view);
  const from = onOverviewRow(tab) ? OVERVIEW_ROW : focusedLayer(tab);
  const at = from === undefined ? -1 : rows.indexOf(from);
  const next = rows[Math.min(Math.max(at + by, 0), rows.length - 1)];
  if (next !== undefined) focused.set(tab.id, next);
}

/** Whether `target` is a layer of the stack on screen, or why a command can't act on it. */
export function onLayer(target: Target): true | string {
  const tab = pullOnScreen();
  if (typeof tab === 'string') return tab;
  if (target.kind !== 'layer') return 'Go to the stack first';
  return layersOf(stacks.get(tab.id)).includes(target.layer) ? true : STACK_CHANGED;
}

/**
 * Whether `⏎` in the stack's tree can show `target`: a layer of the stack on screen, or the stack
 * overview's row while there's one; or why not.
 */
export function showable(target: Target): true | string {
  if (target.kind !== 'row') return onLayer(target);
  const tab = pullOnScreen();
  if (typeof tab === 'string') return tab;
  return target.row === OVERVIEW_TARGET.row && hasStackOverview(tab.id)
    ? true
    : 'No stack overview yet';
}

/** What `⏎` is called on `target`: "Show stack overview" on its row. */
export function showName(target: Target): string | undefined {
  return target.kind === 'row' ? 'Show stack overview' : undefined;
}

/**
 * `⏎` in the stack's tree, a click, or Show on a layer's menu: shows the layer, or on the stack
 * overview's row, the stack overview. While layers are selected, `⏎` on a layer shows them instead.
 */
export function showTarget(target: Target): void {
  const tab = pullOnScreen();
  if (typeof tab === 'string') return;
  if (target.kind === 'row' && target.row === OVERVIEW_TARGET.row) {
    choosing.set(tab.id, undefined);
    focused.set(tab.id, OVERVIEW_ROW);
    showStackOverview(tab);
    return;
  }
  if (target.kind !== 'layer') return;
  const choice = choosing.get(tab.id);
  if (choice) {
    choosing.set(tab.id, undefined);
    showChoice(tab, choice);
    return;
  }
  focused.set(tab.id, target.layer);
  void showLayer(tab, target.layer);
}

/**
 * Says why `layers` don't show as one diff: main's reason, which may name a branch, as why nothing
 * happened; or, for anything else, that they couldn't be shown, under the tree.
 */
function failed(error: unknown, tab: PullTab, layers: readonly number[]): void {
  // Main said why it showed nothing: a refusal, said once.
  if (error instanceof IpcError) {
    refuse(withoutBidi(error.message));
    return;
  }
  // Something went wrong on the way: a problem under the tree, with what the error said.
  const view = stacks.get(tab.id);
  const rows = view?.kind === 'stack' ? view.rows : [];
  runTrouble.set(tab.id, {
    title: `Couldn’t show ${layersName(rows, layers).toLowerCase()}`,
    details: error instanceof Error ? error.message : String(error),
    layers,
  });
}

/** Shows the layers `choice` selected: as one diff, or, while it's one layer, that layer. */
function showChoice(tab: PullTab, choice: Choice): void {
  const view = stacks.get(tab.id);
  const layers = view?.kind === 'stack' ? chainIn(view.rows, choice.anchor, choice.end) : undefined;
  if (!layers || layers.length < 2) {
    focused.set(tab.id, choice.anchor);
    void showLayer(tab, choice.anchor);
    return;
  }
  openRun(tab, layers);
}

/**
 * Asks main for a view of `layers` as one diff, bottom first, in `tab`, which opens on its diff, or
 * says why there's none.
 */
export function openRun(tab: PullTab, layers: readonly number[]): void {
  const [bottom] = layers;
  const top = layers.at(-1);
  if (bottom === undefined || top === undefined) return;
  // The view opens on its diff: it has no overview, and the diff is what it's for.
  const view = runViewOf(tab.id, layers);
  if (view !== undefined) showDiff(view);
  runTrouble.set(tab.id, undefined);
  main()
    .run({ id: tab.id, bottom, top })
    .catch((error: unknown) => failed(error, tab, layers));
}

/**
 * The layers of `rows`, a stack, a stack overview's code shows as one diff, bottom first: up to
 * `top`, the layer whose head the overview describes, when it's one of them still in the stack;
 * else up the branch the overview's writer goes up, through the lowest-numbered layer wherever more
 * than one sits on another, to the top. It starts at the lowest layer the top still holds.
 */
export function branchFor(rows: readonly Row[], top: number | undefined): readonly number[] {
  const described = rows.find((row) => row.number === top);
  const at = described && described.path.length > 0 ? described : writersTop(rows);
  return at ? heldUpTo(at) : [];
}

/**
 * Shows the whole stack `tab` is in as one diff, as selecting its layers from the bottom to the
 * top does, at `path`, its lines `lines` marked: where a stack overview's code goes, the overview
 * describing `commit`. It goes up to the layer whose head that is, else up the branch the overview's
 * writer goes up (`branchFor`). One that's a layer alone shows that layer.
 */
export function showStackAt(
  tab: PullTab,
  path: string,
  lines: { readonly start: number; readonly end: number } | undefined,
  commit: string,
): void {
  const rows = rowsOf(stacks.get(tab.id));
  const place = (id: string | undefined) => {
    if (id === undefined) return;
    showPlace(id, path, lines?.start, lines && { from: lines.start, to: lines.end });
  };
  main()
    .layerAt({ id: tab.id, commit })
    .catch((error: unknown) => {
      console.error("Lo couldn't find the layer a stack overview describes:", error);
      return null;
    })
    .then((top) => {
      const layers = branchFor(rows, top ?? undefined);
      const [bottom] = layers;
      const last = layers.at(-1);
      if (bottom === undefined || last === undefined) {
        refuse(STACK_CHANGED);
        return;
      }
      if (layers.length === 1) {
        void showLayer(tab, bottom).then(place);
        return;
      }
      const shown = runViewOf(tab.id, layers);
      if (shown !== undefined) showDiff(shown);
      runTrouble.set(tab.id, undefined);
      main()
        .run({ id: tab.id, bottom, top: last })
        .then(place, (error: unknown) => failed(error, tab, layers));
    })
    .catch((error: unknown) => console.error("Lo couldn't show the stack as one diff:", error));
}

/**
 * Try again under the stack's tree: shows the layers that couldn't be shown as one diff again. The
 * tree takes focus first, as the button goes with what went wrong.
 */
export function runAgain(tab: PullTab): void {
  const trouble = runTrouble.get(tab.id);
  if (!trouble) return;
  treeOnScreen()?.focus();
  openRun(tab, trouble.layers);
}

/** The row of layer `number` in the stack of `tab`, if it has one. */
function rowOf(tab: PullTab, number: number) {
  const view = stacks.get(tab.id);
  return view?.kind === 'stack' ? view.rows.find((row) => row.number === number) : undefined;
}

/** Why the tree of `tab` has no layers to select: it shows one alone, or the stack changed. */
function whyNot(tab: PullTab): string {
  const view = stacks.get(tab.id);
  return view?.kind === 'none' && view.lone ? whyAlone(view.lone) : STACK_CHANGED;
}

/** Whether selecting layers can start at `target`, a layer of the stack on screen, or why not. */
export function choosable(target: Target): true | string {
  const on = onLayer(target);
  if (on !== true || target.kind !== 'layer') return on;
  const tab = pullOnScreen();
  if (typeof tab === 'string') return tab;
  return (rowOf(tab, target.layer)?.path.length ?? 0) > 0 ? true : whyNot(tab);
}

/**
 * `v` on a layer, or Select layers on its menu: starts selecting layers there, in the stack's tree,
 * which has the keys.
 */
export function choose(target: Target): void {
  const tab = pullOnScreen();
  if (typeof tab === 'string' || target.kind !== 'layer') return;
  choosing.set(tab.id, { anchor: target.layer, end: target.layer });
  focused.set(tab.id, target.layer);
  treeOnScreen()?.focus();
}

/** `Esc` in the stack's tree: stops selecting layers, or else goes back to the middle view. */
export function cancel(): void {
  const tab = pullOnScreen();
  if (typeof tab !== 'string' && choosing.get(tab.id) !== undefined) {
    choosing.set(tab.id, undefined);
    return;
  }
  escapeToMiddle();
}

/** Stops selecting layers in view `id`'s stack tree, as leaving the tree does. */
export function stopChoosing(id: string): void {
  if (choosing.get(id) !== undefined) choosing.set(id, undefined);
}

/** The layers up to `target`, in the tab on screen, that one diff shows, or why there are none. */
function stackUpTo(target: Target): { tab: PullTab; layers: readonly number[] } | string {
  const tab = pullOnScreen();
  if (typeof tab === 'string') return tab;
  if (target.kind !== 'layer') return 'Go to the stack first';
  const row = rowOf(tab, target.layer);
  if (!row || row.path.length === 0) return whyNot(tab);
  if (row.path.length < 2) return `#${target.layer} is the bottom layer`;
  const layers = heldUpTo(row);
  if (layers.length < 2) return `One diff can’t show #${target.layer} with the layers below it`;
  return { tab, layers };
}

/** What Show layers to here reads on `target`'s menu: "Show layers 1–3". */
export function upToNamed(target: Target): string | undefined {
  const found = stackUpTo(target);
  if (typeof found === 'string') return undefined;
  return `Show ${layersName(rowsOf(stacks.get(found.tab.id)), found.layers).toLowerCase()}`;
}

/** Show layers to here, on a layer's menu. */
export function upTo(target: Target): void {
  const found = stackUpTo(target);
  if (typeof found === 'string') return;
  stopChoosing(found.tab.id);
  openRun(found.tab, found.layers);
}

/** Whether the layers up to `target` can show as one diff, or why not. */
export function upToReady(target: Target): true | string {
  const found = stackUpTo(target);
  return typeof found === 'string' ? found : true;
}

/**
 * Goes back from the layers shown as one diff to the layer they were selected from, as the bar's
 * button does.
 */
export function leaveRun(): void {
  const tab = pullOnScreen();
  if (typeof tab === 'string' || !tab.run) return;
  tabs()
    .layer({ id: tab.id, number: tab.run.from })
    .catch((error: unknown) => console.error("Lo couldn't go back to the layer:", error));
}

/**
 * `Esc` in the diff: what the diff has open closes first; then, with layers shown as one diff, back
 * to the layer they were selected from, and anywhere else, focus to the middle view, as `Esc` gives
 * it anywhere.
 */
export function back(): void {
  if (escapeInMiddle()) return;
  const tab = pullOnScreen();
  if (typeof tab !== 'string' && tab.run) leaveRun();
  else focusMiddle();
}

/**
 * Whether `Esc` in the diff does anything: with layers shown as one diff, it always does; anywhere
 * else, what `Esc` does anywhere, with nothing to say where it'd do nothing, so the palette leaves
 * it out there.
 */
export function backable(): true | '' {
  const tab = pullOnScreen();
  if (typeof tab !== 'string' && tab.run) return true;
  return canEscape(askedFrom()) || '';
}

/** `gx` on a layer: opens its pull request on github.com. */
export async function openOnGithub(target: Target): Promise<void> {
  const tab = pullOnScreen();
  if (typeof tab === 'string' || target.kind !== 'layer') return;
  await tabs().openExternal({
    url: `https://github.com/${tab.owner}/${tab.repo}/pull/${target.layer}`,
  });
}

/**
 * `gS`: converts the chain through the layer on screen to a GitHub stack, or, on a layer of the
 * stack's tree, the chain through that layer, which shows first, so the dialog is over the layer
 * it's for.
 */
export async function convertTarget(target: Target): Promise<void> {
  const tab = pullOnScreen();
  if (typeof tab === 'string') return;
  const layer = target.kind === 'layer' ? target.layer : tab.number;
  if (layer === tab.number) {
    makeStack(tab.id, layer);
    return;
  }
  focused.set(tab.id, layer);
  const view = await showLayer(tab, layer);
  if (view !== undefined) makeStack(view, layer);
}

/**
 * Whether `gS` can act on `target` now, or why not: it needs a pull request on screen, read as the
 * account its repo was switched to, if it was.
 */
export function convertible(target: Target): true | string {
  const tab = pullOnScreen();
  if (typeof tab === 'string') return tab;
  const on = target.kind === 'layer' ? onLayer(target) : true;
  return on === true ? (sendsOff(pullOf(tab.id)) ?? true) : on;
}
