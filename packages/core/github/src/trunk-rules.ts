/**
 * The branch rulesets that name a repository's trunks: its long-lived branches, which finding
 * stacks never makes a layer. The repository's poller reads them with its open pull requests. A
 * failure never fails the open pull request list: the rulesets read before stay, the branches open
 * pull requests both target and come from are checked one by one instead ({@link checkTrunks}), and
 * {@link TrunkRuleList.unavailable} says why.
 */

import type { GithubClient } from './client.ts';
import { GithubError } from './errors.ts';
import {
  TrunkRulesDocument,
  type RepositoryRuleType,
  type TrunkRulesQuery,
} from './generated/graphql.ts';
import { isRecord } from './graphql.ts';
import { notFound } from './pager.ts';
import type { RepoRef } from './refs.ts';
import { branchPath } from './rules.ts';

/**
 * The rule types that gate merging into a branch: a ruleset holding one names the branches its
 * patterns match as trunks.
 */
export const GATING_RULES: readonly RepositoryRuleType[] = [
  'PULL_REQUEST',
  'MERGE_QUEUE',
  'REQUIRED_STATUS_CHECKS',
  'UPDATE',
  'REQUIRED_DEPLOYMENTS',
];

/** {@link GATING_RULES} as REST names them. */
const GATING_REST_RULES: readonly string[] = GATING_RULES.map((rule) => rule.toLowerCase());

/** The most branches checked one by one when the rulesets can't be read. */
export const MAX_BRANCHES_CHECKED = 10;

/**
 * An active branch ruleset's ref name condition (`conditions { refName { include exclude } }`): it
 * covers a branch when one of `include` matches it and none of `exclude` does. Patterns match a
 * branch's full ref name, such as `refs/heads/main`, or are `~DEFAULT_BRANCH` or `~ALL`.
 */
export interface RefNames {
  include: string[];
  exclude: string[];
  /** Whether the ruleset gates merging ({@link GATING_RULES}), which a pattern include needs to name trunks. */
  gatesMerging: boolean;
  /**
   * Whether it requires a merge queue (`MERGE_QUEUE`): the branches it covers merge only through
   * one. Nothing when GitHub left its rules, or one of them, out with an error, so it may.
   */
  queue: boolean | undefined;
}

/** The branch rulesets that name a repository's trunks. */
export interface TrunkRuleList {
  /**
   * The ref name conditions of the active rulesets, each saying whether it gates merging. Rulesets
   * being evaluated or disabled name no trunk.
   */
  rulesets: RefNames[];
  /**
   * Why the rulesets couldn't be read, the last time they were tried. `rulesets` then holds what
   * was read before, if anything, and an exact include for each branch checked one by one that a
   * gating rule covers.
   */
  unavailable: string | undefined;
  /**
   * Whether GitHub left a ruleset, or the list of them, out with an error. Which branches it covers
   * isn't known, so any may merge through a queue it requires ({@link RefNames.queue}); trunks are
   * named without it.
   */
  leftOut: boolean;
}

/** A repository without rulesets. */
export function noTrunkRules(): TrunkRuleList {
  return { rulesets: [], unavailable: undefined, leftOut: false };
}

/** The active rulesets in the query's answer, or nothing when it has no repository or rulesets. */
function fromData(data: TrunkRulesQuery): TrunkRuleList | undefined {
  const rulesets = data.repository?.rulesets;
  if (!rulesets) return undefined;
  // An error on a ruleset's part that can't be null, such as its enforcement, nulls the ruleset.
  const nodes = rulesets.nodes;
  return {
    rulesets: (nodes ?? []).flatMap((ruleset) => {
      if (ruleset?.enforcement !== 'ACTIVE') return [];
      const refName = ruleset.conditions.refName;
      if (!refName) return [];
      const rules = ruleset.rules?.nodes;
      const types = (rules ?? []).flatMap((rule) => (rule ? [rule.type] : []));
      // An error on the rules, or on one, nulls it: what's left can't say there's no queue.
      const leftOut = !rules || types.length < rules.length;
      return [
        {
          include: refName.include,
          exclude: refName.exclude,
          gatesMerging: types.some((type) => GATING_RULES.includes(type)),
          queue: types.includes('MERGE_QUEUE') || (leftOut ? undefined : false),
        },
      ];
    }),
    unavailable: undefined,
    leftOut: !nodes || nodes.includes(null),
  };
}

/** The types of the rules REST says apply to a branch. */
function ruleTypes(json: unknown): string[] {
  if (!Array.isArray(json)) {
    throw new GithubError({ kind: 'decode', message: "a branch's rules weren't a list" });
  }
  return json.flatMap((rule) =>
    isRecord(rule) && typeof rule['type'] === 'string' ? [rule['type']] : [],
  );
}

/**
 * The branch rulesets that name `repo`'s trunks. Any error but the network's, the rate limit's or
 * the token's gives what `known` holds, or nothing, with the reason in
 * {@link TrunkRuleList.unavailable}: {@link checkTrunks} then checks branches one by one.
 */
export async function readTrunkRules(
  client: GithubClient,
  repo: RepoRef,
  known: TrunkRuleList | undefined,
): Promise<TrunkRuleList> {
  let failure: GithubError;
  try {
    const { data } = await client.graphqlWithErrors(
      TrunkRulesDocument,
      { owner: repo.owner, name: repo.name },
      2,
    );
    const read = fromData(data);
    if (read) return read;
    failure = notFound(`rulesets of ${repo.toString()}`);
  } catch (error) {
    if (!(error instanceof GithubError) || error.stopsTheRead()) throw error;
    failure = error;
  }
  return {
    rulesets: structuredClone(known?.rulesets ?? []),
    unavailable: failure.message,
    leftOut: known?.leftOut ?? false,
  };
}

/**
 * `rules`, which couldn't be read, with an exact include for each of `branches`, at most
 * {@link MAX_BRANCHES_CHECKED}, that a gating rule covers: each is checked one by one through REST,
 * which anyone who can read the repository may ask. An error stops the checking where it is, so
 * `checked` says which of them were.
 */
export async function checkTrunks(
  client: GithubClient,
  repo: RepoRef,
  rules: TrunkRuleList,
  branches: readonly string[],
): Promise<{ readonly rules: TrunkRuleList; readonly checked: readonly string[] }> {
  const rulesets = [...rules.rulesets];
  const checked: string[] = [];
  for (const branch of branches.slice(0, MAX_BRANCHES_CHECKED)) {
    const include = `refs/heads/${branch}`;
    const named = rulesets.some(
      (ruleset) => ruleset.include.length === 1 && ruleset.include[0] === include,
    );
    if (named) {
      checked.push(branch);
      continue;
    }
    let applied: string[];
    try {
      applied = await client.get(
        `/repos/${repo.owner}/${repo.name}/rules/branches/${branchPath(branch)}`,
        ruleTypes,
      );
    } catch (error) {
      if (!(error instanceof GithubError) || error.stopsTheRead()) throw error;
      break;
    }
    checked.push(branch);
    if (applied.some((type) => GATING_REST_RULES.includes(type))) {
      const queue = applied.includes('merge_queue');
      rulesets.push({ include: [include], exclude: [], gatesMerging: true, queue });
    }
  }
  return { rules: { ...rules, rulesets }, checked };
}
