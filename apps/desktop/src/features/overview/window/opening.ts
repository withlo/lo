// What a pull request's tab opens on when Settings says the overview: its overview, when it has one
// Lo can show, else its timeline, where the description is first, or signed out, where the timeline
// only asks to sign in, its diff. A pull request read before is known to have one or not from the
// first frame. For any other the tab opens on the overview's view, which draws the tab's own wait
// until GitHub says. Once there's known to be one, that view is the overview's: it waits as the
// overview's skeleton, however long the overview takes to read. Until then nothing on screen is the
// overview's: not its skeleton, and not its segment in the view switch, which isn't chosen
// ({@link choosing}). Handing the middle over, the view draws the same wait until it's gone from the
// screen, so the next view takes it over at once and the overview's own state, such as there being
// none, is never on screen on the way. Once chosen, it's never chosen again for the tab: an overview
// that comes later is offered, never switched to. A view the reader picks while the tab waits, the
// overview too, is where the tab stays. A tab that opened on another view, as Settings said, shows
// the overview as it is whenever the reader comes to it.

import { holdLimit } from '../../revisions/window/shared.ts';
import { runOf, tabState, type Choosing } from '../../tab/window/shared.ts';
import type { PullView } from '../../tab/contract.ts';
import type { Known } from './facts.ts';

/** What a tab opens on without an overview to show. */
export type Without = 'timeline' | 'diff';

/** What of a pull request's tab, as main last said, tells what it opens on. */
type Pull = Pick<PullView, 'acting' | 'header'> | undefined;

/**
 * What `pull`'s tab opens on without an overview: its timeline, or as nobody, where the timeline
 * only asks to sign in, its diff.
 */
export function withoutIn(pull: Pull): Without {
  return pull?.acting?.kind === 'anonymous' ? 'diff' : 'timeline';
}

/**
 * What a tab that opened on the overview stays on: `waiting` until it's known whether there's one,
 * `coming` once there is, until it's known to show, then the overview, or what it opens on without
 * one (`without`).
 */
export type Opening = 'waiting' | 'coming' | 'overview' | 'without';

/**
 * What a tab that opened on the overview stays on, the overview being `known`, `waited`
 * milliseconds after the tab first drew, main having said `pull` of its pull request. Not knowing
 * holds back a pull request whose header is there for {@link holdLimit} at most: before that,
 * there's nothing else to show. Nor does it go on without one before it's known who the tab acts
 * as, which says where to.
 */
export function openingOf(known: Known, waited: number, pull: Pull): Opening {
  if (!pull?.acting && (known === 'other' || known === 'unknown')) return 'waiting';
  switch (known) {
    case 'shown':
      return 'overview';
    case 'coming':
      return 'coming';
    case 'other':
      return 'without';
    case 'unknown':
      return pull?.header && waited >= holdLimit() ? 'without' : 'waiting';
    default:
      known satisfies never;
      return 'without';
  }
}

/**
 * How a tab that opened on the overview went on:
 *
 * - `since`: when its overview view first drew, which the bound counts from;
 * - `coming`: there's known to be an overview, still being read or checked: the view is its own;
 * - `on`: what it stayed on, once chosen: another view only for want of an overview to show, so one
 *   that comes later is offered;
 * - `seen`: the overview has been on screen since it showed, so it's no longer offered;
 * - `chose`: the reader picked a middle view while it waited, so it stays where they are;
 * - `picked`: the one they picked, then or after another, was the overview, so it's a place they've
 *   been, whether or not there's one to show;
 * - `handing`: it's handing its middle to another view, and the overview's view is still on screen.
 */
export interface Opened {
  readonly since: number | undefined;
  readonly coming: boolean;
  readonly on: 'overview' | Without | undefined;
  readonly seen: boolean;
  readonly chose: boolean;
  readonly picked: boolean;
  readonly handing: boolean;
}

export const openings = tabState<Opened>(() => ({
  since: undefined,
  coming: false,
  on: undefined,
  seen: false,
  chose: false,
  picked: false,
  handing: false,
}));

/** How a tab that opened on the overview hasn't chosen yet whether it stays there. */
export const choosing: Choosing = {
  now(tab) {
    const { on, coming, chose, handing } = openings.get(tab);
    // A run of layers has no overview to wait for.
    return !chose && ((on === undefined && !coming) || handing) && runOf(tab) === undefined;
  },
  subscribe: openings.subscribe,
  stay: (tab) => openings.update(tab, (was) => ({ ...was, chose: true, picked: true })),
};

/**
 * Where history's place at the overview itself, at no block, goes in a tab that opened as `opened`:
 * the overview; or the view the tab went to without one, where it has never shown its overview, as
 * when the place was left while the tab still chose, and the reader didn't pick it then. It goes to
 * the view the tab went to, not to one it never did.
 */
export function overviewPlace(opened: Opened): 'overview' | Without {
  const { on, seen, picked } = opened;
  return on === undefined || seen || picked ? 'overview' : on;
}

/**
 * Whether a tab that opened as `opened` offers its overview, now known as `known`: one that went to
 * another view for want of one, and hasn't shown it since.
 */
export function offered({ on, seen }: Opened, known: Known): boolean {
  return on !== undefined && on !== 'overview' && !seen && known === 'shown';
}
