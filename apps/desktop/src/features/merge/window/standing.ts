// How a merge write Lo sent changes what the header and the merge panel say, from the press: a merge
// is "Merging…" until GitHub has answered, and a queue entry, and auto-merge on or off, are already
// what was asked for, with a ring while GitHub takes a while. With your approval first, all of them
// are "Approving…" until GitHub has taken it. One that didn't go, or whose end isn't
// known, stays said until the reader has seen why. Nothing here draws or reads a store.

import type { InQueue, JobView, MergeState, MergeView } from '../contract.ts';
import {
  APPROVING,
  headerLine,
  leftLayers,
  numbers,
  outcomeDetail,
  outcomeTitle,
  troubleLine,
  type HeaderLine,
} from './words.ts';

/** The last merge write Lo sent of a pull request, as its header has it. */
export interface Sent {
  readonly job: JobView;
  /** It's on its way, or GitHub answered and the merge status hasn't been read since. */
  readonly going: boolean;
  /** How it ended needs the reader, who hasn't seen it yet. */
  readonly needs: boolean;
}

/** Whether `job` merges by itself, rather than changing how its pull request stands. */
export function merges(job: Pick<JobView, 'kind'>): boolean {
  return job.kind === 'merge' || job.kind === 'override';
}

/** Whether `job` still waits for GitHub to take your approval, before anything else of it goes. */
export function approving(job: Pick<JobView, 'approval'>): boolean {
  return job.approval === 'now';
}

/** `state` once GitHub has done what `job`, on its way, asks: in the queue, or auto-merge on or off. */
export function asAsked(state: MergeState, job: JobView): MergeState {
  const offers = { merge: null, autoMerge: null, override: null, ship: null };
  // Nothing but the approval has gone.
  if (approving(job)) return { ...state, offers };
  switch (job.kind) {
    case 'merge':
    case 'override':
      return { ...state, offers };
    case 'enqueue':
      return {
        ...state,
        offers,
        verdict: 'queued',
        position: null,
        action: { kind: 'notPossible', reason: 'queued' },
        auto: { kind: 'notPossible', reason: 'queued' },
        override: { kind: 'notPossible', reason: 'queued' },
      };
    case 'autoMerge':
    case 'whenReady':
      return {
        ...state,
        offers,
        verdict: 'waiting',
        autoMerge: { method: job.method, by: job.login },
        auto: { kind: 'off' },
      };
    case 'autoMergeOff':
      return { ...state, offers, autoMerge: null, auto: { kind: 'on' } };
    default:
      job.kind satisfies never;
      return state;
  }
}

/** What the panel shows of `state`: as {@link asAsked} has it while a write is on its way. */
export function shownState(state: MergeState, sent: Sent | undefined): MergeState {
  return sent?.going ? asAsked(state, sent.job) : state;
}

/** The verdict of a merge write that needs the reader, which the header has room for. */
function needsVerdict(job: JobView): string {
  if (job.state.kind === 'refused' && job.together?.kind !== 'stack') {
    if (job.approval === 'failed') return 'Couldn’t approve';
    switch (job.kind) {
      case 'merge':
      case 'override':
        return 'Couldn’t merge';
      case 'enqueue':
        return 'Couldn’t add to merge queue';
      case 'autoMerge':
      case 'whenReady':
        return 'Couldn’t turn on auto-merge';
      case 'autoMergeOff':
        return 'Couldn’t turn off auto-merge';
      default:
        job.kind satisfies never;
        return 'Couldn’t merge';
    }
  }
  return outcomeTitle(job) ?? 'Merge not confirmed';
}

/** The header's line once the pull request merged, with what `sent` still moves, or left. */
function mergedLine(base: string | undefined, sent: Sent | undefined): HeaderLine {
  const line: HeaderLine = {
    kind: 'merged',
    verdict: 'Merged',
    detail: base === undefined ? undefined : `into ${base}`,
    opens: false,
  };
  const together = sent?.job.together;
  if (!sent || together?.kind !== 'chain') return line;
  if (together.phase === 'moving') {
    const layers = together.moves.filter(({ before }) => !before).map(({ move }) => move.pr);
    return { ...line, detail: `moving ${numbers(layers)} onto ${sent.job.base}`, busy: true };
  }
  if (!sent.needs || leftLayers(sent.job).length === 0) return line;
  return { ...line, detail: outcomeTitle(sent.job), opens: true };
}

/**
 * The header's line for a pull request whose merge status is `view`, with its place in a merge queue
 * as `queue` last read it, and the last merge write Lo sent of it. It's merged or closed as soon as
 * the pull request `ended` so, by its header or that write, before its merge status is read again.
 */
export function standingLine(
  view: MergeView | undefined,
  queue: InQueue | undefined,
  sent: Sent | undefined,
  ended: 'merged' | 'closed' | undefined,
): HeaderLine | undefined {
  const line = headerLine(view, queue);
  if (!line) return undefined;
  const state = view?.kind === 'known' ? view.state : undefined;
  if (ended === 'merged' || line.kind === 'merged') {
    return mergedLine(state?.base ?? sent?.job.base, sent);
  }
  if (ended === 'closed') {
    return { kind: 'closed', verdict: 'Closed', detail: undefined, opens: false };
  }
  if (sent?.going) {
    const { job } = sent;
    const { state: at } = job;
    const busy = at.kind === 'sending' || at.kind === 'pending';
    if (approving(job)) {
      return { kind: 'ready', verdict: APPROVING, detail: undefined, opens: true, busy };
    }
    if (merges(job)) {
      const detail =
        at.kind === 'pending' && at.trouble !== null ? troubleLine() : `into ${job.base}`;
      return { kind: 'ready', verdict: 'Merging…', detail, opens: true, busy };
    }
    if (!state) return line;
    const asked = headerLine({ kind: 'known', state: asAsked(state, job) }, queue);
    return { ...(asked ?? line), busy };
  }
  if (sent?.needs) {
    const { job } = sent;
    // What did go is said before why the rest didn't.
    const approved = job.state.kind === 'refused' && job.approval === 'done' ? 'Approved. ' : '';
    const why = `${approved}${outcomeDetail(job)}`.trimEnd();
    return {
      kind: job.state.kind === 'refused' ? 'blocked' : 'waiting',
      verdict: needsVerdict(job),
      detail: why === '' ? undefined : why,
      opens: true,
    };
  }
  return line;
}
