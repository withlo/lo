/**
 * The open pull requests around some of rozed-dev/e2e's, read as Lo reads them to find their stacks,
 * recorded as `rozed-bot`: a layer in the middle of a chain that branches (#4, over #3 and #2, under
 * #6 and beside #5); one of a GitHub stack (#7, under #8); one whose lower layer was squashed into
 * the branch it's now on (#403); that layer (#402); one in no stack (#19); and one closed unmerged
 * (#1). Nothing here writes to GitHub.
 */

import { GithubClient, PullRef, readPullSummary, RepoRef, stackSeed, Token } from '@lo/github';
import type { Scenario } from '@lo/testing';

import { readNeighbours } from '../../src/neighbours.ts';
import { askAround } from '../made.ts';

/** The pull requests looked around, each by itself. */
const AROUND = [4, 7, 403, 402, 19, 1];

const E2E = new RepoRef('rozed-dev', 'e2e');

/**
 * Answers one request at a time, so which is sent next doesn't turn on how long GitHub took over
 * each; and what changed in the repository, which says nothing before a second read, with nothing.
 */
export function inTurn(fetch: typeof globalThis.fetch): typeof globalThis.fetch {
  let turn: Promise<void> = Promise.resolve();
  return (input, init) => {
    const { method, url } = new Request(input, init);
    const lists = method === 'GET' && /\/(?:pulls|stacks)$/.test(new URL(url).pathname);
    if (lists) return Promise.resolve(Response.json([]));
    const answer = turn.then(() => fetch(input, init));
    turn = answer.then(
      async (response) => {
        await response.clone().arrayBuffer();
        await new Promise((resolve) => setTimeout(resolve, 5));
      },
      () => {},
    );
    return answer;
  };
}

/** Reads the open pull requests around pull request `number`, as Lo does once it has it. */
export async function readAround(client: GithubClient, number: number) {
  const summary = await client.get(PullRef.of(E2E, number).restPath(), readPullSummary);
  const { list } = await readNeighbours(client, E2E, askAround([stackSeed(summary)]));
  return list;
}

/** The recordings `node testing/scripts/record.ts` makes from this module. */
export const scenarios: Scenario[] = [
  {
    name: 'neighbours',
    description:
      "the open pull requests around rozed-dev/e2e's #4, #7, #403, #402, #19 and #1, each read by itself, as rozed-bot",
    repo: 'rozed-dev/e2e',
    async run(fetch, token) {
      const client = new GithubClient({ fetch: inTurn(fetch), token: new Token(token) });
      for (const number of AROUND) await readAround(client, number);
      return undefined;
    },
  },
];
