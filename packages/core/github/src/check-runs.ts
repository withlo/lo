/**
 * How many of a commit's check runs have finished: as the open pull request's check counts them,
 * and as GitHub's REST API does, which says for free that none has since it last said.
 */

import type { GithubClient } from './client.ts';
import type { CheckRunState } from './generated/graphql.ts';
import { Fields } from './json.ts';
import { GLANCE_WAIT } from './pulls.ts';
import type { RepoRef } from './refs.ts';

/** The states of a check run that hasn't finished. */
const GOING: ReadonlySet<CheckRunState> = new Set(['QUEUED', 'IN_PROGRESS', 'PENDING', 'WAITING']);

/** How many of the check runs `counts` counts, by their states, have finished, and how many haven't. */
export function runsIn(
  counts: readonly { readonly state: CheckRunState; readonly count: number }[] | null | undefined,
): { readonly finished: number; readonly going: number } {
  let [finished, going] = [0, 0];
  for (const { state, count } of counts ?? []) {
    if (GOING.has(state)) going += count;
    else finished += count;
  }
  return { finished, going };
}

/** What GitHub last said of a commit's finished check runs, to ask whether another has. */
export interface RunsSeen {
  readonly commit: string;
  /** How many had. It can be one more than the check counts, for good. */
  readonly finished: number;
  /** The answer's ETag, which moves as one finishes. */
  readonly etag: string;
  /** Where GitHub sent Lo on to for it, if it did, as once its repository was renamed. */
  readonly at?: string | undefined;
}

/**
 * Asks how many check runs of `commit` in `repo` have finished, since the answer `last` about the
 * same commit, if there was one: free while no more have. The answer holds one of them at most. It
 * says nothing where it has no ETag, as asking again wouldn't be free.
 */
export async function askRuns(
  client: GithubClient,
  repo: RepoRef,
  commit: string,
  last: RunsSeen | undefined,
): Promise<RunsSeen | undefined> {
  const { owner, name } = repo;
  const path = `/repos/${owner}/${name}/commits/${commit}/check-runs?status=completed&per_page=1`;
  const response = await client.send('GET', last?.at ?? path, {
    condition: last && { ifNoneMatch: last.etag },
    timeoutMs: GLANCE_WAIT,
  });
  if (last && response.status === 304) return last;
  const { etag, movedTo } = response;
  if (etag === undefined) return undefined;
  const finished = response.json((json) => new Fields(json, 'check runs').integer('total_count'));
  return { commit, finished, etag, at: movedTo ?? last?.at };
}
