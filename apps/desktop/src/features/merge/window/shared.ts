// What the merge feature's window offers the others: the merge panel, open on auto-merge, for a pull
// request asked about elsewhere, as the merge queue's `a` does for one that left the queue; the pull
// request on screen in its merge queue, for the queue's `dd` in the panel, which closes it; and, as a
// pull request's merge status has them, the branch it merges into and whether that has a merge queue,
// the account's own verdict on it, whether how an approval went is the merge status's to say, and how an
// approve and merge on its way goes, for the submit dialog, which can stop what hasn't left of it.

import { flushSync } from 'react-dom';
import { useStore } from 'zustand';

import { remark } from '../../../window/commands/notices.tsx';
import { activeTab, namedIn, pullOf, withoutBidi, type PullTab } from '../../tab/window/shared.ts';
import type { MergeView, QueuePlace, YourVerdict } from '../contract.ts';
import { closePanel as closeView, openPanel, panelTrouble } from './actions.ts';
import { CHECKING } from './lit.ts';
import { queueOf, queues } from './queued.ts';
import { sentOf } from './sent.ts';
import { approving, shipSays, shownState, workingOf } from './standing.ts';
import { jobOf, merging, pullKey, statuses } from './store.ts';
import { cancel } from './takeback.ts';
import { cantAutoMerge, failedWhy } from './words.ts';

/** How long Lo waits for a view to say whether it can merge before giving up: 30 s. */
export const AUTO_MERGE_WAIT = 30_000;

/** How often Lo looks whether the view says so yet, in milliseconds. */
const LOOK_EVERY = 200;

/**
 * What asking to turn on auto-merge for pull request `number` does with its view's merge status
 * `view`: wait for the first read (`undefined`); open the panel, whose main button turns it on
 * (`panel`); or say why not, opening the panel when it has one (`said`), as when auto-merge is on
 * already.
 */
export function autoMergeAsked(
  view: MergeView | undefined,
  number: number,
):
  | { readonly kind: 'panel' }
  | { readonly kind: 'said'; readonly why: string; readonly panel: boolean }
  | undefined {
  switch (view?.kind) {
    case undefined:
    case 'loading':
      return undefined;
    case 'none':
      return { kind: 'said', why: view.why, panel: false };
    case 'failed':
      return { kind: 'said', why: failedWhy(view), panel: false };
    case 'known': {
      const { auto } = view.state;
      if (auto.kind === 'on') return { kind: 'panel' };
      const why =
        auto.kind === 'off'
          ? 'Auto-merge is already on'
          : (cantAutoMerge(view.state, number) ?? 'Blocked by GitHub');
      return { kind: 'said', why, panel: true };
    }
    default:
      view satisfies never;
      return undefined;
  }
}

/**
 * Asks to turn on auto-merge for pull request `number` in view `id`, once the view is on screen and
 * Lo has read whether it can merge: its merge panel opens, whose main button turns it on, and says
 * what it waits for. With auto-merge on already, or when it can't be turned on, the panel opens and
 * the reason is said. Lo gives up when it hasn't read whether it can merge in 30 s, and says it
 * couldn't. Returns a function that stops waiting.
 */
export function askAutoMerge(id: string, number: number): () => void {
  let done = false;
  const stop = () => {
    done = true;
    clearInterval(looking);
    clearTimeout(late);
  };
  const look = () => {
    if (done) return;
    const asked = autoMergeAsked(statuses.getState().views.get(id), number);
    if (asked === undefined) return;
    if (asked.kind === 'said' && !asked.panel) {
      stop();
      remark(withoutBidi(asked.why));
      return;
    }
    if (activeTab()?.id !== id) return;
    stop();
    openPanel(id, number);
    if (asked.kind === 'said') remark(withoutBidi(asked.why));
  };
  const looking = setInterval(look, LOOK_EVERY);
  // What went wrong shows in the panel it would have opened, never in a toast.
  const late = setTimeout(() => {
    if (done) return;
    stop();
    panelTrouble(id, number, {
      title: 'Couldn’t turn on auto-merge',
      reason: 'GitHub didn’t respond.',
      details: undefined,
    });
  }, AUTO_MERGE_WAIT);
  look();
  return stop;
}

/**
 * The branch view `view`'s pull request merges into, a GitHub stack's base for a layer of one, and
 * whether it has a merge queue. Nothing until its merge status is read.
 */
export function mergesInto(
  view: string,
): { readonly branch: string; readonly queue: boolean } | undefined {
  const now = statuses.getState().views.get(view);
  return now?.kind === 'known'
    ? { branch: now.state.base, queue: now.state.queue.required }
    : undefined;
}

/** A pull request in its merge queue, as its own tab has it. */
export interface QueuedPull {
  readonly tab: PullTab;
  readonly title: string;
  /** The branch whose queue it's in. */
  readonly branch: string;
  /** The account its tab acts as. */
  readonly login: string;
  /** Its place, or 0 while it isn't known. */
  readonly position: number;
}

/** The pull request on screen in its merge queue, or why there's none. */
export function queuedPull(): QueuedPull | string {
  const tab = activeTab();
  if (tab?.kind !== 'pull') return 'Open a pull request first';
  const pull = pullOf(tab.id);
  const view = statuses.getState().views.get(tab.id);
  if (pull?.acting?.kind !== 'account' || view?.kind !== 'known') return 'Checking…';
  const { state } = view;
  if (state.verdict !== 'queued') {
    // Being added to it, as the panel has it already.
    const adding = shownState(state, sentOf(tab)).verdict === 'queued';
    return adding ? 'Checking…' : `#${tab.number} isn’t in the merge queue`;
  }
  const place = queueOf(tab.id)?.place;
  return {
    tab,
    title: pull.header?.title ?? '',
    branch: state.base,
    login: pull.acting.login,
    position: (place?.kind === 'listed' ? place.position : state.position) ?? 0,
  };
}

/**
 * Closes view `view`'s merge panel at once, as another feature's dialog takes its place: focus is
 * back where it was before the panel as that dialog opens, which gives it back there.
 */
export function closePanel(view: string): void {
  flushSync(() => closeView(view));
}

/** Your verdict on a pull request, as GitHub counts it, and when Lo last read it. */
export interface VerdictRead {
  readonly yours: YourVerdict | null;
  readonly readAt: number;
}

/** Your verdict on view `view`'s pull request. */
export function useYourVerdict(view: string): VerdictRead | undefined {
  return verdictIn(useStore(statuses, ({ views }) => views.get(view)));
}

/** Your verdict on view `view`'s pull request now, as {@link useYourVerdict} has it. */
export function yourVerdict(view: string): VerdictRead | undefined {
  return verdictIn(statuses.getState().views.get(view));
}

/**
 * Whether Lo is still to hear your verdict on view `view`'s pull request from GitHub, or from what it
 * kept: with none, that isn't said yet.
 */
export function useReadsVerdict(view: string): boolean {
  const now = useStore(statuses, ({ views }) => views.get(view));
  return now === undefined || now.kind === 'loading';
}

/** What merges a pull request by itself: its merge queue, or auto-merge, if you may turn it off or not. */
export type MergesItself = 'queue' | 'autoMerge' | 'autoMergeKept';

/**
 * What still merges a pull request that stands as `now` once you request changes on it, if anything
 * does. Its queue does whatever the rules ask for, since GitHub looks at reviews only as it joins,
 * unless its `place` there says that it's leaving, or left.
 */
export function mergesPast(
  now: MergeView | undefined,
  place: QueuePlace | null | undefined,
): MergesItself | undefined {
  if (now?.kind !== 'known') return undefined;
  const { verdict, autoMerge, auto, pastChanges } = now.state;
  if (verdict === 'queued') return leaves(place) ? undefined : 'queue';
  if (verdict === 'merged' || verdict === 'closed' || !autoMerge || !pastChanges) return undefined;
  return auto.kind === 'off' ? 'autoMerge' : 'autoMergeKept';
}

/** Whether `place` says its pull request is leaving its merge queue, or left it. */
function leaves(place: QueuePlace | null | undefined): boolean {
  return place?.kind === 'listed' ? place.state === 'UNMERGEABLE' : place?.partial === false;
}

/** {@link mergesPast}, for view `view`'s pull request. */
export function useMergesPast(view: string): MergesItself | undefined {
  const now = useStore(statuses, ({ views }) => views.get(view));
  const place = useStore(queues, ({ views }) => views.get(view)?.place);
  return mergesPast(now, place);
}

function verdictIn(now: MergeView | undefined): VerdictRead | undefined {
  return now?.kind === 'known' ? { yours: now.state.yours, readAt: now.state.readAt } : undefined;
}

/**
 * Whether the merge status says how your approval of `head` on pull request `number` of `repo`,
 * owner/repo, goes: one a merge follows, until it's known to have gone, or not, and unless the reader
 * dismissed that it isn't. It says it with what comes of the merge, so nothing else says it again. Any
 * approval of the last merge write, without a `head`.
 */
export function saysApproval(repo: string, number: number, head: string | undefined): boolean {
  const [owner = '', name = ''] = repo.split('/');
  const { jobs, seen } = merging.getState();
  const job = jobs.get(pullKey(owner, name, number));
  if (!job || seen.has(job.key)) return false;
  if (job.approval !== 'now' && job.approval !== 'unknown') return false;
  return head === undefined || job.head === head;
}

/** An approve and merge the reader pressed, as the submit dialog says it. */
export interface Ship {
  /** What it's known by, from the press on. */
  readonly key: string;
  /** The revision it approves. */
  readonly head: string;
  /**
   * Where it has got to: `held`, until Lo has read what it takes; `approving`; `merging`, once
   * that's given and what follows it goes; `over`, once that ended or was cancelled; or `unapproved`,
   * over with no approval that Lo knows of.
   */
  readonly at: 'held' | 'approving' | 'merging' | 'over' | 'unapproved';
  /** Whether something of it hasn't left yet, which {@link stopShip} stops: main says. */
  readonly stoppable: boolean;
  /** What it does now, as a button says it, "Approving…", and whole: "Approved. Merging…". */
  readonly working: string;
  readonly says: string;
}

/** The last approve and merge of view `view`'s pull request, if that's the last of its merges. */
export function shipIn(view: string): Ship | undefined {
  const pull = namedIn(view);
  const job = pull && jobOf(pull);
  if (!job?.approval) return undefined;
  const { key, head, approval, state } = job;
  const goes = state.kind === 'sending' || state.kind === 'pending';
  let at: Ship['at'] = approval === 'done' ? 'over' : 'unapproved';
  if (state.kind === 'checking') at = 'held';
  else if (goes) at = approving(job) ? 'approving' : 'merging';
  const working = at === 'held' ? CHECKING : workingOf(job);
  return { key, head, at, stoppable: job.stoppable === true, working, says: shipSays(job) };
}

/** {@link shipIn}, read again as main says how it goes. */
export function useShip(view: string): Ship | undefined {
  useStore(merging);
  return shipIn(view);
}

/**
 * Takes back what hasn't left yet of the approve and merge on its way from view `view`, as the reader
 * cancels it in the submit dialog, and says what becomes of it.
 */
export function stopShip(view: string): void {
  const pull = namedIn(view);
  const job = pull && jobOf(pull);
  if (job?.stoppable) cancel({ ...job, approves: true });
}
