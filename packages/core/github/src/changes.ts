/**
 * What changed among a repository's pull requests since Lo last asked, as GitHub's list of them,
 * newest change first, and its list of the repository's GitHub stacks say. Both are asked for with
 * the ETag of the answer before, so while nothing changes, they cost nothing.
 *
 * A push, a new base branch, a merge, a close and a reopening each bring a pull request to the top of
 * the list within a second or two. Joining a GitHub stack or leaving one doesn't, so the stacks are
 * asked for too. A push straight to a branch no pull request comes from shows in neither.
 */

import type { GithubClient } from './client.ts';
import { GithubError } from './errors.ts';
import { Fields } from './json.ts';
import { openLayers, readStacks, stackNumbers, type GithubStack } from './merge-writes.ts';
import type { RepoRef } from './refs.ts';

/** How many of the pull requests changed last Lo asks for. */
const LISTED = 50;
/** How many of the newest GitHub stacks Lo asks for. */
const STACKS_LISTED = 100;
/**
 * How long GitHub's servers may take to all say the same of a change, in milliseconds. One listed
 * sooner may be missing from what Lo read of it then, so the next ask gives it again, and one may be
 * listed only after others that changed later.
 */
const LATE = 60_000;

/** A pull request as the list of those that changed last has it. */
export interface ChangedPull {
  /** Its node ID. */
  readonly id: string;
  readonly number: number;
  readonly title: string;
  readonly draft: boolean;
  readonly state: 'open' | 'merged' | 'closed';
  /** Its head's commit. */
  readonly head: string;
  /** Its own branch, or the fork's. */
  readonly branch: string;
  readonly fromFork: boolean;
  /** The branch it merges into. */
  readonly base: string;
  /** The commit it merged as, once it's merged. */
  readonly mergedAs: string | undefined;
}

/** A GitHub stack as far as its layers' places in it go. */
interface StackListed {
  readonly base: string;
  /** Its layers, merged ones too, bottom to top, and those that are open. */
  readonly layers: readonly number[];
  readonly open: readonly number[];
}

/** What the lists said, for the next ask to compare with. */
export interface ChangesMark {
  readonly pulls: {
    /** Nothing while one changed too lately to count on ({@link LATE}). */
    readonly etag: string | undefined;
    /** What was listed of each pull request, by number, but for those that changed too lately. */
    readonly listed: ReadonlyMap<number, string>;
    /** When the newest of them changed, in milliseconds since the Unix epoch. */
    readonly newest: number;
  };
  /** Nothing where the repository has no Stacks API. */
  readonly stacks:
    | {
        readonly etag: string | undefined;
        /** Each stack, by its number. */
        readonly listed: ReadonlyMap<number, StackListed>;
      }
    | undefined;
}

/** What changed since a {@link ChangesMark}, and the mark to compare with next. */
export interface RepoChanges {
  readonly mark: ChangesMark;
  /**
   * The pull requests that changed, newest change first, by more than a comment, or that weren't
   * listed before, or only just: or nothing when more did than Lo asks for, so any may have.
   */
  readonly pulls: readonly ChangedPull[] | undefined;
  /** The numbers of those that joined a GitHub stack or left one, or whose stack's layers changed. */
  readonly stacked: readonly number[];
}

/**
 * What changed among `repo`'s pull requests since `since`, as of `now`, in milliseconds since the
 * Unix epoch: nothing yet without `since`, as the first time.
 */
export async function repoChanges(
  client: GithubClient,
  repo: RepoRef,
  since: ChangesMark | undefined,
  now: number,
): Promise<RepoChanges> {
  const [pulls, stacks] = await Promise.all([
    changedPulls(client, repo, since?.pulls, now),
    since && !since.stacks ? undefined : changedStacks(client, repo, since?.stacks),
  ]);
  return {
    mark: { pulls: pulls.mark, stacks: stacks?.mark },
    pulls: pulls.changed,
    stacked: stacks?.changed ?? [],
  };
}

async function changedPulls(
  client: GithubClient,
  { owner, name }: RepoRef,
  since: ChangesMark['pulls'] | undefined,
  now: number,
): Promise<{ mark: ChangesMark['pulls']; changed: ChangedPull[] | undefined }> {
  const answer = await client.getConditional(
    `/repos/${owner}/${name}/pulls?state=all&sort=updated&direction=desc&per_page=${LISTED}`,
    since?.etag,
    readChangedPulls,
  );
  if (answer.notModified) {
    if (since) return { mark: since, changed: [] };
    const message = `GitHub said ${owner}/${name}'s pull requests hadn't changed, but Lo never read them`;
    throw new GithubError({ kind: 'inconsistent', message });
  }
  const pulls = answer.value;
  const settled = pulls.filter(({ at }) => at < now - LATE);
  const mark: ChangesMark['pulls'] = {
    etag: settled.length === pulls.length ? answer.etag : undefined,
    listed: new Map(settled.map(({ pull }) => [pull.number, JSON.stringify(pull)])),
    newest: Math.max(0, ...pulls.map(({ at }) => at)),
  };
  if (!since) return { mark, changed: [] };
  const from = since.newest - LATE;
  // The list has to go back to what was listed before: past its end, any may have changed.
  if (pulls.length === LISTED && pulls.every(({ at }) => at >= from)) {
    return { mark, changed: undefined };
  }
  const changed = pulls.flatMap(({ pull, at }) =>
    at >= from && since.listed.get(pull.number) !== JSON.stringify(pull) ? [pull] : [],
  );
  return { mark, changed };
}

/** The pull requests GitHub listed, each with when it last changed, in milliseconds since the Unix epoch. */
function readChangedPulls(json: unknown): { pull: ChangedPull; at: number }[] {
  if (!Array.isArray(json)) {
    const message = "the repository's pull requests aren't a list";
    throw new GithubError({ kind: 'decode', message });
  }
  return json.map((each: unknown, index) => {
    const fields = new Fields(each, `pulls[${index}]`);
    const [head, base] = [fields.fields('head'), fields.fields('base')];
    const merged = fields.maybeText('merged_at') !== undefined;
    const pull: ChangedPull = {
      id: fields.text('node_id'),
      number: fields.integer('number'),
      title: fields.text('title'),
      draft: fields.flag('draft'),
      state: merged ? 'merged' : fields.text('state') === 'open' ? 'open' : 'closed',
      head: head.text('sha'),
      branch: head.text('ref'),
      // A fork that's gone leaves none.
      fromFork: head.maybeFields('repo')?.integer('id') !== base.fields('repo').integer('id'),
      base: base.text('ref'),
      // GitHub fills it for an open one too, with its test merge.
      mergedAs: merged ? fields.maybeText('merge_commit_sha') : undefined,
    };
    return { pull, at: Date.parse(fields.text('updated_at')) };
  });
}

/** The changes to the newest GitHub stacks: nothing where the repository has no Stacks API. */
async function changedStacks(
  client: GithubClient,
  { owner, name }: RepoRef,
  since: ChangesMark['stacks'],
): Promise<{ mark: NonNullable<ChangesMark['stacks']>; changed: number[] } | undefined> {
  const path = `/repos/${owner}/${name}/stacks?per_page=${STACKS_LISTED}`;
  let answer;
  try {
    answer = await client.getConditional(path, since?.etag, readStacks);
  } catch (error) {
    if (error instanceof GithubError && error.detail.kind === 'notFound') return undefined;
    throw error;
  }
  if (answer.notModified)
    return { mark: since ?? { etag: undefined, listed: new Map() }, changed: [] };
  const listed = new Map(answer.value.map((stack) => [stack.number, listedAs(stack)]));
  const mark = { etag: answer.etag, listed };
  if (!since) return { mark, changed: [] };
  // One that newer ones pushed off the end of the list didn't go away.
  const oldest = listed.size === STACKS_LISTED ? Math.min(...listed.keys()) : 0;
  const changed = [...new Set([...since.listed.keys(), ...listed.keys()])].flatMap((number) => {
    const [before, after] = [since.listed.get(number), listed.get(number)];
    if (number < oldest || JSON.stringify(before) === JSON.stringify(after)) return [];
    return [...(before?.open ?? []), ...(after?.open ?? [])];
  });
  return { mark, changed: [...new Set(changed)] };
}

function listedAs(stack: GithubStack): StackListed {
  const open = stack.open ? stackNumbers({ ...stack, pull_requests: openLayers(stack) }) : [];
  return { base: stack.base.ref, layers: stackNumbers(stack), open };
}
