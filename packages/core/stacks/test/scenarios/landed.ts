/**
 * What GitHub keeps of stacks that landed, recorded as `rozed-bot` from rozed-dev/e2e: GitHub stacks
 * merged whole (#287 and #288), in part (#324 to #327, whose two lowest layers were merged at once),
 * and closed unmerged (#74 and #75); a chain merged from its bottom, each layer then moved to the
 * base branch by hand (#330 to #332); one whose lower layers closed as their branches went (#320 to
 * #323); and pull requests in no stack (#329 and #19). Nothing here writes to GitHub.
 */

import { GithubClient, RepoRef, Token } from '@lo/github';
import type { Scenario } from '@lo/testing';

import { readStackRecord } from '../../src/landed.ts';
import { NO_TRUNKS } from '../../src/trunks.ts';

const E2E = new RepoRef('rozed-dev', 'e2e');

function reading(name: string, description: string, numbers: readonly number[]): Scenario {
  return {
    name,
    description,
    repo: 'rozed-dev/e2e',
    async run(fetch, token) {
      const client = new GithubClient({ fetch, token: new Token(token) });
      for (const number of numbers) await readStackRecord(client, E2E, number, NO_TRUNKS);
      return undefined;
    },
  };
}

/** The recordings `node testing/scripts/record.ts` makes from this module. */
export const scenarios: Scenario[] = [
  reading(
    'landed_github_stacks',
    "rozed-dev/e2e's GitHub stacks merged whole (#288), in part (#326) and closed (#75), read as rozed-bot",
    [288, 326, 75],
  ),
  reading(
    'landed_chains',
    "rozed-dev/e2e's chains merged whole (#331) and in part (#320), and pull requests in no stack (#329, #19), read as rozed-bot",
    [331, 320, 329, 19],
  ),
];
