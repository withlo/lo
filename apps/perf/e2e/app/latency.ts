// How long the made GitHub takes to answer: the same for every request, or as GitHub itself took.

import type { Latency } from '@lo/testing/github';

/**
 * How long GitHub took over each of Lo's requests for kubernetes#125488, at the median of three, in
 * milliseconds, from a fast connection on 2026-12-27, or for fifty of its threads, asked for beside
 * the others, the median of fifteen on 2026-12-28; and, where it differs, over those for a pull
 * request of a small repository, withlo/lo#400. Any request it doesn't name took 250.
 */
const TOOK: Readonly<Record<string, { readonly large: number; readonly small: number }>> = {
  PullRequestCheck: { large: 1870, small: 630 },
  PullRequest: { large: 450, small: 330 },
  PullRequestSidebar: { large: 550, small: 225 },
  ReviewThreads: { large: 2225, small: 220 },
  ReviewThreadCursors: { large: 370, small: 220 },
  Timeline: { large: 1020, small: 530 },
  PullRequestRevisions: { large: 1060, small: 460 },
  StackNeighbours: { large: 505, small: 463 },
  CommitHolders: { large: 778, small: 466 },
  MergeSnapshot: { large: 770, small: 540 },
  repository: { large: 415, small: 325 },
  files: { large: 300, small: 370 },
  tree: { large: 850, small: 290 },
  pulls: { large: 772, small: 404 },
};
const OTHERWISE = 250;

/** What a request is timed as: its GraphQL operation, or a kind of REST read. */
function kindOf(path: string): string {
  if (/^\/repos\/[^/]+\/[^/]+$/.test(path)) return 'repository';
  if (/\/files(?:\?|$)/.test(path)) return 'files';
  if (/\/git\/trees\//.test(path)) return 'tree';
  return /\/pulls\?/.test(path) ? 'pulls' : '';
}

/** Answers as GitHub took, where `large` is the owner of the large pull request's repository. */
export function asGitHub(large: string): Latency {
  return ({ path, operation, variables }) => {
    const took = TOOK[operation ?? kindOf(path)];
    if (!took) return OTHERWISE;
    const owner: unknown = Reflect.get(Object(variables), 'owner');
    return owner === large || path.startsWith(`/repos/${large}/`) ? took.large : took.small;
  };
}

/** What one round trip to GitHub takes, for the budgets: `--latency`'s number, or an ordinary read. */
export const tripOf = (latency: string): number =>
  latency === 'github' ? OTHERWISE : Number(latency);
