// How a merge write Lo sent changes what the header and the merge panel say, from the press: a merge
// is "Merging…" until GitHub has answered, and a queue entry, and auto-merge on or off, are already
// what was asked for, with a ring while GitHub takes a while. One of those that waits in line for another
// write is "Adding to merge queue…", or "Turning on auto-merge…", until it leaves. With your approval
// first, all of them are "Approving…" until GitHub has taken it. One that's held until Lo has read what it
// takes is "Checking…". One that didn't go, or whose end isn't known, stays said until the reader has seen
// why. Nothing here draws or reads a store.

import type { InQueue, JobView, MergeState, MergeView, Offers } from '../contract.ts';
import {
  APPROVING,
  approvalFailed,
  headerLine,
  leftLayers,
  notSentTitle,
  numbers,
  outcomeTitle,
  troubleLine,
  type HeaderLine,
} from './words.ts';

/** The last merge write Lo sent of a pull request, as its header has it. */
export interface Sent {
  readonly job: JobView;
  /** It's held until Lo has read what it takes: nothing has been sent, and it can be taken back. */
  readonly held: boolean;
  /** It's on its way, or GitHub answered and the merge status hasn't been read since. */
  readonly going: boolean;
  /** How it ended needs the reader, who hasn't seen it yet. */
  readonly needs: boolean;
  /** The reader has just taken it back. */
  readonly back: boolean;
}

/** What the panel offers while a write is on its way: Lo reads the pull request again once it lands. */
const LATER: Offers = {
  merge: { kind: 'reading', what: null },
  autoMerge: { kind: 'reading', what: null },
  override: { kind: 'reading', what: null },
  ship: { kind: 'reading', what: null },
};

/** Whether `job` merges by itself, rather than changing how its pull request stands. */
export function merges(job: Pick<JobView, 'kind'>): boolean {
  return job.kind === 'merge' || job.kind === 'override';
}

/** Whether `job` still waits for GitHub to take your approval, before anything else of it goes. */
export function approving(job: Pick<JobView, 'approval'>): boolean {
  return job.approval === 'now';
}

/**
 * Whether `job`, on its way, is said as what it does, and not as what it asks for: a merge, until
 * GitHub says it merged; anything your approval goes before, until that's taken; and a queue entry, or
 * auto-merge turned on, that waits in line for another write, until it has left.
 */
export function isDoing(job: Pick<JobView, 'kind' | 'approval' | 'delayed'>): boolean {
  return merges(job) || approving(job) || job.delayed === true;
}

/** `state` once GitHub has done what `job`, on its way, asks: in the queue, or auto-merge on or off. */
export function asAsked(state: MergeState, job: JobView): MergeState {
  if (isDoing(job)) return { ...state, offers: LATER };
  switch (job.kind) {
    case 'merge':
    case 'override':
      return state;
    case 'enqueue':
      return {
        ...state,
        offers: LATER,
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
        offers: LATER,
        verdict: 'waiting',
        autoMerge: { method: job.method, by: job.login },
        auto: { kind: 'off' },
      };
    case 'autoMergeOff':
      return { ...state, offers: LATER, autoMerge: null, auto: { kind: 'on' } };
    default:
      job.kind satisfies never;
      return state;
  }
}

/** What the panel shows of `state`: as {@link asAsked} has it while a write is on its way. */
export function shownState(state: MergeState, sent: Sent | undefined): MergeState {
  return sent?.going ? asAsked(state, sent.job) : state;
}

/** The verdict of a merge write that needs the reader, for the header and the merge panel's title. */
export function needsVerdict(job: JobView): string {
  if (job.state.kind === 'notSent') {
    if (job.approval === 'waits') return 'Not approved';
    if (merges(job)) return 'Not merged';
    return job.kind === 'enqueue' ? 'Not added to merge queue' : notSentTitle(job);
  }
  if (job.state.kind === 'refused' && job.together?.kind !== 'stack') {
    if (approvalFailed(job)) return 'Couldn’t approve';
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

/** What the header says after "Checking…" for the press `job`, held: what it does next. */
function heldDetail({ kind, base, approval, already }: JobView): string {
  // The merge queue or auto-merge has it already.
  if (approval && already) return 'then approves';
  const then = approval ? 'then approves and' : 'then';
  switch (kind) {
    case 'merge':
    case 'override':
      return `${then} merges into ${base}`;
    case 'enqueue':
      return `${then} joins the merge queue for ${base}`;
    case 'autoMerge':
    case 'whenReady':
      return `${then} turns on auto-merge`;
    case 'autoMergeOff':
      return `${then} turns off auto-merge`;
    default:
      kind satisfies never;
      return `${then} merges into ${base}`;
  }
}

/**
 * What a merge Lo sent is doing while it's at work, in a word: its button's, and why what it
 * holds is dimmed.
 */
export function workingOf(job: JobView): string {
  if (approving(job)) return APPROVING;
  switch (job.kind) {
    case 'merge':
    case 'override':
      return 'Merging…';
    case 'enqueue':
      return 'Adding…';
    case 'autoMerge':
    case 'whenReady':
      return 'Turning on…';
    case 'autoMergeOff':
      return 'Turning off…';
    default:
      job.kind satisfies never;
      return 'Merging…';
  }
}

/** What `job`, an approve and merge on its way, does now, whole: "Approved. Merging…". */
export function shipSays(job: JobView): string {
  if (job.state.kind === 'checking') return `Checking… ${heldDetail(job)}`;
  if (approving(job)) return APPROVING;
  if (job.kind === 'enqueue') return 'Approved. Adding to the merge queue…';
  const auto = job.kind === 'autoMerge' || job.kind === 'whenReady';
  return auto ? 'Approved. Turning on auto-merge…' : `Approved. ${workingOf(job)}`;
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
    const detail = `moving ${numbers(layers)} onto ${sent.job.base}`;
    return { ...line, detail, opens: true, busy: true };
  }
  if (!sent.needs || leftLayers(sent.job).length === 0) return line;
  return { ...line, detail: outcomeTitle(sent.job), opens: true };
}

/**
 * The header's line for a pull request whose merge status is `view`, with its place in a merge queue
 * as `queue` last read it, and the last merge write Lo sent of it. It's merged or closed as soon as
 * the pull request `ended` so, by its header or that write, before its merge status is read again.
 * Where that write needs the reader, `why` is the reason the panel gives.
 */
export function standingLine(
  view: MergeView | undefined,
  queue: InQueue | undefined,
  sent: Sent | undefined,
  ended: 'merged' | 'closed' | undefined,
  why: string,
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
  if (sent?.held) {
    const detail = heldDetail(sent.job);
    return { kind: 'waiting', verdict: 'Checking…', detail, opens: true, busy: true };
  }
  if (sent?.back) {
    const verdict = needsVerdict(sent.job);
    const detail = sent.job.approval === 'done' ? 'Approved.' : undefined;
    return { kind: 'waiting', verdict, detail, opens: true };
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
    if (isDoing(job)) {
      const verdict = job.kind === 'enqueue' ? 'Adding to merge queue…' : 'Turning on auto-merge…';
      return { kind: 'ready', verdict, detail: undefined, opens: true, busy };
    }
    if (!state) return line;
    const asked = headerLine({ kind: 'known', state: asAsked(state, job) }, queue);
    return { ...(asked ?? line), busy };
  }
  if (sent?.needs) {
    const { job } = sent;
    // What did go is said before why the rest didn't.
    const short = job.state.kind === 'refused' || job.state.kind === 'notSent';
    const approved = short && job.approval === 'done' ? 'Approved. ' : '';
    const detail = `${approved}${why}`.trimEnd();
    return {
      kind: job.state.kind === 'refused' ? 'blocked' : 'waiting',
      verdict: needsVerdict(job),
      detail: detail === '' ? undefined : detail,
      opens: true,
    };
  }
  return line;
}
