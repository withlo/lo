// The last merge write Lo sent of a pull request, or a press it holds, as its header and its merge panel
// say it: whether it's still on its way, or how it ended needs the reader, who has seen it once the panel
// that says it closes; and whether a pull request's header is on screen to say so.

import { namedIn } from '../../tab/window/shared.ts';
import type { JobView, MergeState, MergeView } from '../contract.ts';
import { main } from './main.ts';
import type { Sent } from './standing.ts';
import { jobOf, merging, statuses } from './store.ts';
import { canCheck, leftLayers, outcomeTitle, takenBack } from './words.ts';

/**
 * The views' statuses as main said what each write it sent came to: main says so on `jobs` as GitHub
 * answers, and a view's status says so from a read after that, which can come later.
 */
const then = new WeakMap<JobView, ReadonlyMap<string, MergeView>>();

/** Notes the views' statuses as `job` came to an end, after `was`. */
export function noteEnd(job: JobView, was: JobView | undefined): void {
  const ended = was?.key === job.key ? was.state.kind !== job.state.kind : true;
  if (ended) then.set(job, statuses.getState().views);
  else {
    const views = was && then.get(was);
    if (views) then.set(job, views);
  }
}

/** Whether `state` says what `job` came to, as a queue entry or auto-merge on or off. */
function says(state: MergeState, job: JobView): boolean {
  switch (job.state.kind) {
    case 'enqueued':
      return state.verdict === 'queued';
    case 'autoMergeOn':
      return state.autoMerge !== null;
    case 'autoMergeOff':
      return state.autoMerge === null;
    case 'checking':
    case 'notSent':
    case 'sending':
    case 'pending':
    case 'merged':
    case 'refused':
    case 'unknown':
      return true;
    default:
      job.state satisfies never;
      return true;
  }
}

/**
 * Whether main said what `job` came to and view `id`'s status, unchanged since, doesn't say it yet:
 * what the status says next is from then or later, and says how it stands.
 */
function unread(id: string, job: JobView): boolean {
  const view = statuses.getState().views.get(id);
  return view?.kind === 'known' && view === then.get(job)?.get(id) && !says(view.state, job);
}

/** The last merge write Lo sent of view `tab`'s pull request, as it stands there, if there's one. */
export function sentOf(tab: {
  id: string;
  owner: string;
  repo: string;
  number: number;
}): Sent | undefined {
  const job = jobOf(tab);
  if (!job) return undefined;
  const { kind } = job.state;
  const fresh = !merging.getState().seen.has(job.key);
  return {
    job,
    held: kind === 'checking',
    going: kind === 'sending' || kind === 'pending' || unread(tab.id, job),
    // The auto-merge watch's banner says what came of its own.
    needs: outcomeTitle(job) !== undefined && job.watch !== true && fresh,
    back: takenBack(job) && fresh,
  };
}

/** The views whose header has their merge status on screen. */
const headers = new Set<string>();

/** Notes that view `id`'s header has its merge status on screen, until the function returned is called. */
export function headerDrawn(id: string): () => void {
  headers.add(id);
  return () => headers.delete(id);
}

/** Whether view `id`'s merge status is on screen, in its header, to say how its merge goes. */
export function headerSays(id: string): boolean {
  return headers.has(id);
}

/** Notes that the reader has seen how the merge named `key` ended, so nothing says it again. */
export function seen(key: string): void {
  merging.setState((state) => ({ seen: new Set([...state.seen, key]) }));
  void main()
    .dismiss({ key })
    .catch(() => undefined);
}

/**
 * The merge panel of view `id`, which said how the last merge of its pull request ended, closed: the
 * reader has seen it, but where there's something left to do about it, layers to move, or a merge no
 * read has settled yet, and one may.
 */
export function seenIn(id: string): void {
  const pull = namedIn(id);
  const sent = pull && sentOf({ ...pull, id });
  if (!sent?.needs) return;
  const { state } = sent.job;
  if (leftLayers(sent.job).length > 0) return;
  if (canCheck(state) && state.shows !== 'open') return;
  seen(sent.job.key);
}
