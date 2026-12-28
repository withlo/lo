/** Answers made up about `o/r`, whose default branch is `main`, for what GitHub can't be made to show on demand. */

import {
  BRANCHES_A_REQUEST,
  MERGED_PER_BRANCH,
  noTrunkRules,
  RepoRef,
  type NeighboursAsk,
  type StackSeed,
} from '@lo/github';
import {
  isObject,
  Replay,
  replayFetch,
  WHOLE_LIST,
  type Interaction,
  type Json,
  type ReplayFetch,
} from '@lo/testing';

export type JsonObject = { [key: string]: Json };

export function object(value: Json | undefined): JsonObject {
  if (!isObject(value)) throw new Error(`expected an object, got ${JSON.stringify(value)}`);
  return value;
}

/** How many branches a request looks up. */
export const BRANCHES_LOOKED_UP = BRANCHES_A_REQUEST;

export const REPO = new RepoRef('o', 'r');

/**
 * What a read of the open pull requests around `seeds` is asked, but for `more`: the first is on
 * screen, nothing was read before, and it may take all the points an hour gives one.
 */
export function askAround(
  seeds: readonly StackSeed[],
  more: Partial<NeighboursAsk> = {},
): NeighboursAsk {
  return {
    seeds,
    front: seeds[0]?.number,
    known: undefined,
    carry: true,
    kept: undefined,
    afresh: false,
    room: () => 500,
    pay: () => () => {},
    seen: false,
    rules: noTrunkRules(),
    readRules: false,
    now: Date.now(),
    ...more,
  };
}

/** A GraphQL answer to `operation` asked with `variables`. */
export function answer(operation: string, variables: Json, data: Json): Interaction {
  return {
    request: { method: 'POST', url: 'https://api.github.com/graphql', operation, variables },
    response: { status: 200, headers: {}, body: { data } },
  };
}

export function replay(answers: Interaction[]): ReplayFetch {
  return replayFetch(new Replay('made_up', answers));
}

/** `json` as text: empty for anything but text or a number. */
export function text(json: Json | undefined): string {
  return typeof json === 'string' || typeof json === 'number' ? String(json) : '';
}

/** A commit's SHA, made from a name. */
export function oid(name: string): string {
  return name.padStart(40, '0');
}

function commits(names: readonly string[]): Json {
  return { nodes: names.map((name) => ({ commit: { oid: oid(name) } })) };
}

/**
 * An open pull request `head` → `base` holding the commits `names`, oldest first. Its base branch's
 * tip is `base`'s, and neither branch is protected.
 */
export function openPr(
  number: number,
  base: string,
  head: string,
  names: readonly string[],
): JsonObject {
  return {
    id: `PR_${number}`,
    number,
    title: 't',
    isDraft: false,
    createdAt: `2026-11-06T08:${String(number).padStart(2, '0')}:00Z`,
    updatedAt: '2026-11-06T09:00:00Z',
    author: null,
    baseRefName: base,
    baseRef: { target: { __typename: 'Commit', oid: oid(base) }, refUpdateRule: null },
    headRefName: head,
    headRefOid: oid(names.at(-1) ?? ''),
    headRef: { refUpdateRule: null },
    isCrossRepository: false,
    commits: commits(names),
    stackEntry: null,
  };
}

/** `pr`, its base or head branch (`end`, `baseRef` or `headRef`) protected by the rule `pattern`. */
export function protectedBy(
  pr: JsonObject,
  end: 'baseRef' | 'headRef',
  pattern: string,
): JsonObject {
  const copy = structuredClone(pr);
  object(copy[end])['refUpdateRule'] = { pattern };
  return copy;
}

/**
 * A merged pull request `head` → `base` holding the commits `names`, merged by `merge`: `squash`, a
 * commit with only the base for a parent, or `merge`, a merge commit of the base and head.
 */
export function mergedPr(
  number: number,
  base: string,
  head: string,
  names: readonly string[],
  merge: 'squash' | 'merge',
): JsonObject {
  const headOid = oid(names.at(-1) ?? '');
  const parents =
    merge === 'squash' ? [{ oid: oid(base) }] : [{ oid: oid(base) }, { oid: headOid }];
  return {
    number,
    createdAt: `2026-11-06T07:${String(number).padStart(2, '0')}:00Z`,
    baseRefName: base,
    baseRef: { target: { __typename: 'Commit', oid: oid(base) }, refUpdateRule: null },
    headRefName: head,
    headRefOid: headOid,
    isCrossRepository: false,
    commits: commits(names),
    mergeCommit: { oid: oid(`${merge}${number}`), parents: { nodes: parents } },
    stackEntry: null,
  };
}

/** Every open pull request, `open`, with the merged ones `merged`, and those closed, `closed`. */
export function openPage(open: Json[], merged: Json[] = [], closed: Json[] = []): Interaction {
  return answer(
    WHOLE_LIST,
    { owner: 'o', name: 'r', first: 100, after: null, merged: 20 },
    {
      rateLimit: null,
      repository: {
        defaultBranchRef: { name: 'main' },
        pullRequests: {
          totalCount: open.length,
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: open,
        },
        mergedPullRequests: { nodes: merged },
        closedPullRequests: { nodes: closed },
      },
    },
  );
}

/** The merged pull requests found looking up `branches`, at most ten: `found` from each in turn. */
export function lookedUp(branches: readonly string[], found: Json[][]): Interaction {
  const variables: JsonObject = { owner: 'o', name: 'r', first: MERGED_PER_BRANCH };
  const repository: JsonObject = {};
  for (let index = 0; index < BRANCHES_A_REQUEST; index++) {
    variables[`b${index}`] = branches[index] ?? branches[0] ?? '';
    // GitHub answers about the first again too.
    repository[`b${index}`] = { nodes: found[index < branches.length ? index : 0] ?? [] };
  }
  return answer('MergedPullRequests', variables, { rateLimit: null, repository });
}
