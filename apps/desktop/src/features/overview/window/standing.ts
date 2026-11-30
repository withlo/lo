// The overview a tab's Overview shows now, read once: what a command acts on, where the overview's
// own views follow it as it changes (`hooks.ts`).

import { layerOf } from '../../tab/contract.ts';
import { pullOf, type PullTab } from '../../tab/window/shared.ts';
import { waitingFor } from './definitions.ts';
import { standingOf, type Standing } from './facts.ts';
import { stackStandingOf, subjectNow, withLayersShown } from './stack.ts';
import { checked, states } from './store.ts';
import { terms } from './terms.ts';
import { withWaitingShown } from './waiting.ts';

/**
 * What the overview tab `tab`'s Overview shows is now, its own or its stack's, with the terms that
 * wait for the pull request on screen, or didn't join as it merged, in its Glossary section.
 */
export function standingNow(tab: PullTab): Standing {
  const standing =
    subjectNow(tab.id) === 'stack'
      ? withLayersShown(stackStandingOf(tab.id))
      : standingOf(states.get(tab.id), checked.get(tab.id));
  const state = pullOf(tab.id)?.header?.state;
  const waiting = waitingFor(terms.get(tab.id), { number: layerOf(tab), state });
  return withWaitingShown(standing, waiting);
}
