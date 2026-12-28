// How the tab strip draws a pull request's tab. Nothing here touches the DOM.

import type { Tab as StripTab } from '@lo/ui';

import { withoutBidi } from '../../../ipc/cause.ts';
import {
  layerOf,
  runViewId,
  shownLayerOf,
  viewId,
  type Header,
  type PullState,
  type PullView,
  type Tab,
} from '../contract.ts';

/**
 * The id of the view whose pull request the strip names for `tab`: a run's own view, whose pull
 * request is its top layer's, else the layer on screen's.
 */
export function stripViewId(tab: Tab): string {
  if (tab.kind !== 'pull') return tab.id;
  return tab.run ? runViewId(tab, tab.run.layers) : viewId(tab, layerOf(tab));
}

/**
 * The title and state `tab`, a pull request's, shows, of what's known of them: those the tab holds,
 * which main keeps as GitHub last gave them, or until it has, as the list it was opened from did.
 * Its view's `header` may be only what Lo saved longer ago until then, and would take their place for
 * a moment. It says them for a tab that holds none, and for a run of layers, which shows its top
 * layer's, and not those the tab holds, of the layer the run was chosen from.
 */
export function headingOf(
  tab: Extract<Tab, { kind: 'pull' }>,
  header: Header | null | undefined,
): { title: string | undefined; state: PullState | undefined } {
  const held = tab.run ? undefined : tab;
  return { title: held?.title ?? header?.title, state: held?.state ?? header?.state };
}

/**
 * How the strip draws `tab`, given what main said of each view, by id: a pull request's by the
 * pull request its view shows, a run's top layer's as the header names it, with its view still
 * opening until its title arrives, unless main has said it can't be shown or isn't opening it yet. A
 * stack's tab says how many layers it has. A pull request's, a merge queue's or a glossary's tab is
 * `refreshing` while it's read again, as the reader asked.
 */
export function stripTab(
  tab: Tab,
  views: ReadonlyMap<string, PullView>,
  refreshing = false,
): StripTab {
  const turning = refreshing ? { refreshing: true } : {};
  switch (tab.kind) {
    case 'pull': {
      const { id, repo, stack } = tab;
      const view = views.get(stripViewId(tab));
      const { title, state } = headingOf(tab, view?.header);
      return {
        kind: 'pull',
        id,
        repo,
        number: shownLayerOf(tab),
        title: title === undefined ? undefined : withoutBidi(title),
        state,
        stack: stack?.layers.length,
        loading: view === undefined || (view.loading && view.problem === null),
        ...turning,
      };
    }
    case 'recent':
    case 'settings':
      return { kind: tab.kind, id: tab.id };
    case 'queue':
      return { kind: 'queue', id: tab.id, repo: tab.repo, branch: tab.branch, ...turning };
    case 'glossary':
      return { kind: 'glossary', id: tab.id, repo: tab.repo, ...turning };
    default:
      tab satisfies never;
      throw new Error(`A tab of an unknown kind: ${JSON.stringify(tab)}.`);
  }
}
