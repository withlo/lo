/**
 * `keep`: the base repository's copy of the overview of a pull request from a fork, so it outlives
 * the fork. The fork's `refs/lo/pr/<n>`, and the stack overview its header names, are fetched as
 * data, checked, and pushed as they are, the same commits, to `refs/lo/kept/pr/<n>` and
 * `refs/lo/kept/stack/<id>` in the base repository. A copy only moves forward: a fork's ref that
 * moved to a commit that doesn't descend from the copy leaves the copy as it is, and says so.
 *
 * Everything fetched from a fork is untrusted. The overview Lo would show is checked as Lo checks
 * one, and every commit under it, which the copy holds too, must hold only what an overview's
 * commit may, one parent at most, and at most {@link HISTORY} of them, so a fork can't put anything
 * else in the base repository. A stack overview is copied only for the stack's own fork: its id
 * must be the number of a pull request from the same fork, as a stack of a fork's branches is
 * numbered, so one fork can't move another's copy.
 *
 * Each pull request's fork is fetched into a repository of its own, removed after, and all that's
 * done for it together has {@link FORK_LIMIT}: past it, git is stopped, and that's said.
 */

import type { OnRef } from '@lo/artifact';

import type { Log } from './actions.ts';
import { keptRefOf, refOf, type Owner } from './commit.ts';
import { GitError, Stopped } from './git.ts';
import { messageOf, type GitHub, type PullRequest, type Repository } from './github.ts';
import { judgeOverview, judgeShape, type Judged } from './judge.ts';
import type { Remote, Workspace } from './remote.ts';

/** The most commits a copy takes in one move: far more than an overview's history holds. */
export const HISTORY = 1_000;

/** How long all that's done for one pull request's fork may take together, in milliseconds. */
export const FORK_LIMIT = 60_000;

/** `keep` couldn't do its work, and why, in words. */
export class WorkflowError extends Error {
  override name = 'WorkflowError';
}

/** A fork's repository couldn't be read, and why, in words. */
class Unread extends Error {
  override name = 'Unread';
}

/**
 * How reading a pull request's fork went: `read`, whatever it held, or with none to read; `unread`,
 * for one that couldn't be, which may be GitHub's doing for a while; or `late`, for one that took
 * more than its time.
 */
export type ForkRead = 'read' | 'unread' | 'late';

/** What `keep` and `fold` work with, for one pull request. */
export interface WorkflowOptions {
  /** The pull request. */
  pr: number;
  /** The base repository, the one the workflow runs in: its name, `owner/repo`, and its remote. */
  base: { name: string; remote: Remote };
  /** The remote for the repository named `name`, `owner/repo`, a fork. */
  fork: (name: string) => Remote;
  /**
   * How long one pull request's fork has, in milliseconds: {@link FORK_LIMIT} unless it's given.
   */
  forkLimit?: number;
  /** The refs the base repository has under `refs/lo/`: listed once, and the copies made since. */
  refs: Set<string>;
  github: GitHub;
  log: Log;
  /** What's fetched from the base repository goes here. */
  workspace: Workspace;
}

/** The pull request `options` name, as GitHub has it. Throws when it has none. */
export async function pullOf({
  pr,
  base,
  github,
}: Pick<WorkflowOptions, 'pr' | 'base' | 'github'>): Promise<PullRequest> {
  const pull = await github.pull(base.name, pr);
  if (!pull) throw new WorkflowError(`${base.name} has no pull request #${pr}.`);
  return pull;
}

/**
 * Copies the overview of `pull`, the pull request `options` name, and its stack's, from its fork,
 * and returns how reading that went. A fork that couldn't be read, or took too long, is a warning:
 * only the base repository or GitHub's API failing throws.
 */
export async function keep(options: WorkflowOptions, pull: PullRequest): Promise<ForkRead> {
  const { pr, log, forkLimit = FORK_LIMIT } = options;
  if (!pull.head) {
    log.info(`#${pr}'s fork was deleted, so there's no overview of it to copy.`);
    return 'read';
  }
  if (pull.head.id === pull.base.id) {
    log.info(`#${pr} isn't from a fork, so there's no overview to copy.`);
    return 'read';
  }
  const fork = { ...pull.head, remote: options.fork(pull.head.name) };
  log.info(`#${pr} is from ${fork.name}.`);
  let workspace: Workspace | undefined;
  try {
    workspace = await options.workspace.another(AbortSignal.timeout(forkLimit));
    await copies({ ...options, workspace }, fork);
    return 'read';
  } catch (error) {
    if (error instanceof Unread) {
      log.warning(error.message);
      return 'unread';
    }
    if (!(error instanceof Stopped)) throw error;
    log.warning(
      `${fork.name} took more than ${forkLimit / 1000} s, so what's left of #${pr}'s overview isn't copied.`,
    );
    return 'late';
  } finally {
    workspace?.close();
  }
}

/** A fork: the repository, and where to fetch it from. */
interface Fork extends Repository {
  remote: Remote;
}

/**
 * Copies the overview of the pull request `options` name, which is from `fork`, and its stack's.
 */
async function copies(options: WorkflowOptions, fork: Fork): Promise<void> {
  const { pr, base, log, github } = options;
  const judged = await copy(options, fork, { pr });
  const stack = judged?.ok ? judged.header.stack : undefined;
  if (stack === undefined) return;
  if (stack !== pr) {
    // A fork's stack is numbered by its bottom layer, a pull request from the same fork.
    const bottom = await github.pull(base.name, stack);
    if (bottom?.head?.id !== fork.id) {
      log.warning(
        `#${pr}'s overview names stack ${stack}, and #${stack} isn't a pull request from ${fork.name}, so its stack overview isn't copied.`,
      );
      return;
    }
  }
  await copy(options, fork, { stack });
}

/** A fork's overview of a pull request, or of a stack, as it was read and checked. */
interface Read {
  tip: string;
  judged: Judged;
  /** Whether the copy moves forward to `tip`: every commit it adds may be copied. */
  forward: boolean;
}

/**
 * Reads the fork's overview of `owner`, at `from`, and checks it, and what it adds to `kept`, the
 * copy at `to`, if there's one. Says why it isn't copied when it can't be, or needn't. Nothing when
 * the fork has none.
 */
async function theirsOf(
  { log, workspace }: WorkflowOptions,
  fork: Fork,
  owner: Owner,
  { from, to, kept }: { from: string; to: string; kept: string | undefined },
): Promise<Read | undefined> {
  const on: OnRef = owner.stack === undefined ? { pr: owner.pr } : { stack: owner.stack };
  const tip = await workspace.fetchIfThere(fork.remote, from, 'fork');
  if (tip === undefined) {
    log.info(`${fork.name} has no ${from}, so there's nothing to copy.`);
    return undefined;
  }
  const judged = await judgeOverview(workspace.git, tip, on);
  const theirs = `${fork.name}'s ${from}, at ${tip},`;
  const stays = { tip, judged, forward: false };
  if (!judged.ok) {
    log.warning(`${theirs} isn't an overview Lo shows, so it isn't copied. ${judged.why}`);
    return stays;
  }
  if (kept === tip) {
    log.info(`${to} has ${fork.name}'s ${from} already, at ${tip}.`);
    return stays;
  }
  if (kept !== undefined && !(await workspace.descends(tip, kept))) {
    log.warning(
      `${theirs} doesn't descend from the copy at ${to}, ${kept}, so the copy stays as it is.`,
    );
    return stays;
  }
  const walked = await workspace.walk(tip, kept, HISTORY);
  if (!walked) {
    log.warning(
      `${theirs} adds more than ${HISTORY.toLocaleString('en-US')} commits to the copy, so it isn't copied.`,
    );
    return stays;
  }
  for (const { id, parents } of walked) {
    if (parents.length > 1) {
      log.warning(`${theirs} has a merge under it, ${id}, so it isn't copied.`);
      return stays;
    }
    if (id === tip) continue;
    const shaped = await judgeShape(workspace.git, id);
    if (!shaped.ok) {
      log.warning(
        `${theirs} has a commit under it, ${id}, that isn't an overview's, so it isn't copied. ${shaped.why}`,
      );
      return stays;
    }
  }
  return { tip, judged, forward: true };
}

/**
 * Copies the fork's overview of `owner` to the base repository's copy of it, when it's one Lo
 * shows, and the copy moves forward to it. Returns how the fork's overview was judged, if it has
 * one. Throws {@link Unread} when the fork can't be read.
 */
async function copy(
  options: WorkflowOptions,
  fork: Fork,
  owner: Owner,
): Promise<Judged | undefined> {
  const { base, log, refs, workspace } = options;
  const from = refOf(owner);
  const to = keptRefOf(owner);
  // The copy first, so the fork sends only what's new to it.
  const kept = refs.has(to) ? await workspace.fetchIfThere(base.remote, to, 'copy') : undefined;
  let read: Read | undefined;
  try {
    read = await theirsOf(options, fork, owner, { from, to, kept });
  } catch (error) {
    // One that's private, that sends what git refuses, or that GitHub won't let be read for now: what
    // git says doesn't tell which.
    if (error instanceof Stopped) throw error;
    throw new Unread(
      `${fork.name} couldn't be read, so its ${from} isn't copied. ${messageOf(error)}`,
    );
  }
  if (!read?.forward) return read?.judged;
  const { tip, judged } = read;
  const pushed = await workspace.push(base.remote, tip, to);
  switch (pushed.kind) {
    case 'pushed':
      refs.add(to);
      log.info(
        kept === undefined
          ? `Copied ${fork.name}'s ${from}, ${tip}, to ${to}.`
          : `Moved the copy at ${to} from ${kept} to ${fork.name}'s ${from}, ${tip}.`,
      );
      return judged;
    case 'moved':
      throw new GitError(`${to} moved as it was copied to, so it stays as it is: ${pushed.said}`);
    case 'refused':
      // For what the overview holds, such as something GitHub takes for a secret.
      log.warning(`${base.name} refused the copy to ${to}, so it isn't made: ${pushed.said}`);
      return judged;
    default:
      pushed satisfies never;
      throw new WorkflowError(`Pushing to ${to} gave ${JSON.stringify(pushed)}.`);
  }
}
