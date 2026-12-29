/**
 * Answers what Lo asks about a pull request's timeline, and what goes beside its description, for a
 * cassette that recorded nothing of either, as an empty one's: Lo reads them as a pull request's tab
 * comes on screen, whatever it shows of it (`testing/README.md`, "A timeline nobody looks at").
 */

import { isObject, type Interaction, type Json, type RecordedResponse } from './cassette.ts';

/** When the made pull request was opened, and nothing has happened to it since. */
const AT = '2026-11-01T00:00:00Z';

/** What GitHub says of the pull request, by the operation that asks. */
const EMPTY = new Map<string, Json>([
  [
    'Timeline',
    {
      author: { __typename: 'User', login: 'rozed-bot' },
      body: '',
      createdAt: AT,
      lastEditedAt: null,
      timelineEvents: { updatedAt: AT },
      timelineItems: {
        filteredCount: 0,
        pageInfo: { hasPreviousPage: false, startCursor: null },
        edges: [],
      },
    },
  ],
  [
    'PullRequestSidebar',
    {
      isDraft: false,
      labels: { nodes: [] },
      reviewRequests: { nodes: [] },
      latestReviews: { nodes: [] },
      assignees: { nodes: [] },
    },
  ],
]);

/** The number of the pull request `variables` name. */
function numberIn(variables: Json | undefined): Json | undefined {
  return isObject(variables) ? variables['number'] : undefined;
}

/**
 * GitHub's answer to `operation` with `variables` for an empty timeline, unless it asks for something
 * else, or `recorded` has an answer to it about the same pull request: what that one's timeline holds
 * is known, so a request it doesn't match is one the cassette can't answer.
 */
export function emptyTimeline(
  operation: string,
  variables: Json,
  recorded: readonly Interaction[],
): RecordedResponse | undefined {
  const pullRequest = EMPTY.get(operation);
  if (pullRequest === undefined) return undefined;
  const known = recorded.some(
    ({ request }) =>
      request.operation === operation && numberIn(request.variables) === numberIn(variables),
  );
  if (known) return undefined;
  return {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: { data: { rateLimit: null, repository: { pullRequest } } },
  };
}
