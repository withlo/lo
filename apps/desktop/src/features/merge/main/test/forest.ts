// #138's repository as the stacks feature has it, for tests of where it sits.

import { findStacks, type PullRequest } from '@lo/stacks';

import type { Forest } from '../../../stacks/service.ts';
import { HEAD } from './facts.ts';

/** When the open pull requests were listed. */
export const LISTED_AT = 1_800_000_000_000;

/** An open pull request, from `headRef` into `baseRef`. */
export function opened(
  number: number,
  headRef: string,
  baseRef: string,
  more: Partial<PullRequest> = {},
): PullRequest {
  return {
    number,
    state: { kind: 'open' },
    baseRef,
    baseTip: undefined,
    headRef,
    headInBaseRepo: true,
    headOid: 'e'.repeat(40),
    commits: [],
    createdAt: number,
    nativeStack: undefined,
    ...more,
  };
}

/** The list a forest is found from: #138 alone on `base`, and anything `more` adds. */
export function forestOf(base: string, more: PullRequest[] = []): Forest {
  const pulls = [opened(138, 'merge/5/squash', base, { headOid: HEAD, createdAt: 1 }), ...more];
  const trunks = ['main', 'e4/queued'];
  return {
    stacks: { ...findStacks(pulls, trunks), gaps: [] },
    trunks,
    defaultBranch: 'main',
    listedAt: LISTED_AT,
    listEvery: 120_000,
    listing: true,
    whole: true,
    covers: () => true,
    commits: () => 'read',
    conversion: () => ({ kind: 'notOffered', reasons: [], words: [] }),
  };
}
