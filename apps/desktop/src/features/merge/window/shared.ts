// What the merge feature's window offers the others: the merge panel, open on auto-merge, for a pull
// request asked about elsewhere, as the merge queue's `a` does for one that left the queue; and, as a
// pull request's merge status has them, the branch it merges into and whether that has a merge queue,
// the account's own verdict on it, and whether how an approval went is the merge status's to say.

import { useStore } from 'zustand';

import { refuse } from '../../../window/commands/notices.tsx';
import { activeTab, withoutBidi } from '../../tab/window/shared.ts';
import type { MergeView, YourVerdict } from '../contract.ts';
import { openPanel, panelTrouble } from './actions.ts';
import { merging, pullKey, statuses } from './store.ts';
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
      refuse(withoutBidi(asked.why));
      return;
    }
    if (activeTab()?.id !== id) return;
    stop();
    openPanel(id, number);
    if (asked.kind === 'said') refuse(withoutBidi(asked.why));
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
