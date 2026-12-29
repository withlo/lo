/**
 * Answers how many check runs of a commit have finished, for a cassette that recorded nothing of it:
 * as many as the check the replay gave last counts, so none has finished since. Lo asks beside each
 * glance at a pull request while some are going (`testing/README.md`, "Check runs that go on").
 */

import { isObject, type Json, type RecordedResponse } from './cassette.ts';

/** The states of a check run that hasn't finished. */
const GOING: ReadonlySet<Json | undefined> = new Set([
  'QUEUED',
  'IN_PROGRESS',
  'PENDING',
  'WAITING',
]);

/** Where GitHub counts the check runs of a commit that have finished. */
const FINISHED = /^\/repos\/[^/]+\/[^/]+\/commits\/([0-9a-f]{40})\/check-runs$/;

/** The value at `path` in `json`, if there's one. */
function within(json: Json | undefined, ...path: string[]): Json | undefined {
  return path.reduce<Json | undefined>(
    (value, key) => (isObject(value) ? value[key] : undefined),
    json,
  );
}

export class FinishedRuns {
  /** How many had by the last check of a pull request, by its head. */
  readonly #counted = new Map<Json, number>();

  /** Notes how many `body`, an answer to `PullRequestCheck`, counts. */
  checked(body: Json | undefined): void {
    const pull = within(body, 'data', 'repository', 'pullRequest');
    const head = within(pull, 'headRefOid');
    const counts = within(pull, 'checkCounts', 'contexts', 'checkRunCountsByState');
    if (head === undefined || !Array.isArray(counts)) return;
    const finished = counts.filter((each) => !GOING.has(within(each, 'state')));
    this.#counted.set(
      head,
      finished.reduce<number>((sum, each) => sum + Number(within(each, 'count')), 0),
    );
  }

  /** GitHub's answer to a `GET` of `url` with the ETag `ifNoneMatch`, where it asks for that. */
  answer(url: URL, ifNoneMatch: string | null): RecordedResponse | undefined {
    const [, commit] = FINISHED.exec(url.pathname) ?? [];
    const finished = commit === undefined ? undefined : this.#counted.get(commit);
    if (finished === undefined || url.searchParams.get('status') !== 'completed') return undefined;
    const etag = `"finished-${finished}"`;
    if (ifNoneMatch === etag) return { status: 304, headers: { etag } };
    return {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8', etag },
      body: { total_count: finished, check_runs: [] },
    };
  }
}
