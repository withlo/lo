/**
 * `catch-up`: what the repository's workflow does each time something lands on its default branch,
 * for every pull request there's something to do for. No event names them, so nothing is lost where
 * a run was skipped, failed, or never started: the next one looks as far back as it takes.
 *
 * First the terms that wait for a pull request. The definitions name each one people added terms to
 * wait for, so one that merged or closed is folded however long ago it did, and nothing of a fork's
 * is read before that.
 *
 * Then the pull requests GitHub says were updated since the last run that went through, less
 * {@link OVERLAP}, for an overview pushed after its merge. Each from a fork has its overview copied,
 * while it's open too, and each that merged has the changes its overview marks suggested. Where no
 * run went through yet, or GitHub doesn't say, it goes back {@link FIRST} days, the most any run
 * does. It takes {@link MOST} of them at most, those of the repository's own branches first, and
 * begins none after {@link BUDGET}.
 *
 * What goes wrong with one is said, and the others go on. GitHub failing, or the repository's own
 * definitions, fails the run at its end, so that the next one looks as far back again. What a fork
 * does never fails it.
 */

import { refOf } from './commit.ts';
import { fold, foldWaiting, suggestChanges, waitingIn, type FoldOptions } from './fold.ts';
import { GitError } from './git.ts';
import { GitHubError, type PullRequest } from './github.ts';
import { keep, pullOf, WorkflowError } from './keep.ts';

/** A minute, in milliseconds. */
const MINUTE = 60_000;

/** How long before the last run that went through this one looks from: an hour. */
export const OVERLAP = 60 * MINUTE;

/** The most days back any run looks, and how many one does with no run before it. */
export const FIRST = 90;

/** The most pull requests one run takes. */
export const MOST = 1_000;

/** How long one run has to begin with another pull request: 6 minutes of the job's 10. */
export const BUDGET = 6 * MINUTE;

/** What `catch-up` works with. */
export interface CatchUpOptions extends Omit<FoldOptions, 'pr'> {
  /** The one pull request to catch up, however old, as when it's run by hand for one. */
  pr?: number | undefined;
  /** The workflow's file and the branch it runs on, where Actions says, to find its last run by. */
  workflow: { file: string; branch: string } | undefined;
}

/** Catches up the pull request `options` name, or every one there's something to do for. */
export async function catchUp(options: CatchUpOptions): Promise<void> {
  const { pr } = options;
  if (pr === undefined) {
    await catchUpAll(options);
    return;
  }
  const one = { ...options, pr };
  const pull = await pullOf(one);
  await keep(one, pull);
  await fold(one, pull);
}

/** Catches up every pull request there's something to do for, as the module says. */
async function catchUpAll(options: CatchUpOptions): Promise<void> {
  const { base, github, log, workspace } = options;
  const now = options.now ?? (() => new Date());
  const began = now();
  let failed = 0;
  /** What `work` gives, or nothing when it goes wrong, which is said, and the run goes on. */
  const attempt = async <T>(what: string, work: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await work();
    } catch (error) {
      if (!isFailure(error)) throw error;
      failed += 1;
      log.error(`${what} couldn't be caught up. ${error.message}`);
      return undefined;
    }
  };

  // None when the repository has no definitions, or none Lo can read: nothing changes in them then.
  const waiting = await attempt('The definitions', () => waitingIn(options));
  for (const pr of waiting ?? []) {
    await attempt(`#${pr}`, async () => {
      const pull = await github.pull(base.name, pr);
      if (pull) await foldWaiting({ ...options, pr }, pull);
      else
        log.warning(`${base.name} has no pull request #${pr}, so the terms waiting for it stay.`);
    });
  }

  const since = await lookingFrom(options, began);
  const updated = await github.updated(base.name, since, MOST);
  log.info(`${count(updated.length)} updated since ${since.toISOString()}.`);
  // Those that ended before then were caught up by a run before this one.
  const recent = updated.filter(
    ({ closedAt }) => closedAt === undefined || new Date(closedAt) >= since,
  );
  const merged = recent.filter((pull) => !isForked(pull) && pull.state === 'merged');
  const refs = merged.map(({ number }) => refOf({ pr: number }));
  const overviews =
    refs.length > 0 ? await workspace.list(base.remote, refs) : new Map<string, string>();
  const own = merged.filter(({ number }) => overviews.has(refOf({ pr: number })));
  // Forks' last, so that none, however slow, takes the time of the repository's own.
  const all = [...own, ...recent.filter(isForked)];
  for (const [at, pull] of all.entries()) {
    if (now().getTime() - began.getTime() > BUDGET) {
      log.warning(
        `This run has taken ${BUDGET / MINUTE} minutes, so it leaves the other ${count(all.length - at)}. Run the workflow by hand with a pull request's number to catch that one up.`,
      );
      break;
    }
    await attempt(`#${pull.number}`, () => lookAt(options, pull, waiting !== undefined));
  }
  if (failed > 0) {
    throw new WorkflowError(
      'Not everything could be caught up, so this run fails, and the next one looks as far back.',
    );
  }
}

/**
 * Copies the overview of `pull` from its fork, if it's from one, and suggests the changes it marks,
 * if it merged and the repository has definitions, which `stored` says.
 */
async function lookAt(options: CatchUpOptions, pull: PullRequest, stored: boolean): Promise<void> {
  const one = { ...options, pr: pull.number };
  const forked = isForked(pull);
  if (forked) await keep(one, pull);
  if (!stored || pull.state !== 'merged') return;
  try {
    await suggestChanges(one, pull);
  } catch (error) {
    // For what the fork's overview holds: GitHub refused it, or the definitions have no room for it.
    if (!forked || !(error instanceof WorkflowError)) throw error;
    options.log.warning(error.message);
  }
}

/** Whether `pull` is from a fork, one that was deleted since included. */
function isForked({ base, head }: PullRequest): boolean {
  return head?.id !== base.id;
}

/** When to look from, for a run that began at `began`. */
async function lookingFrom(
  { workflow, base, github, log }: CatchUpOptions,
  began: Date,
): Promise<Date> {
  const first = new Date(began.getTime() - FIRST * 24 * 60 * MINUTE);
  if (!workflow) return first;
  let last: Date | undefined;
  try {
    last = await github.lastRun(base.name, workflow.file, workflow.branch);
  } catch (error) {
    if (!(error instanceof GitHubError)) throw error;
    log.warning(
      `GitHub didn't say when this workflow last ran, so it looks back ${FIRST} days. ${error.message}`,
    );
    return first;
  }
  if (last === undefined) {
    log.info(
      `This workflow hasn't gone through on ${workflow.branch} yet, so it looks back ${FIRST} days.`,
    );
    return first;
  }
  const since = new Date(last.getTime() - OVERLAP);
  return since > first ? since : first;
}

/** `many` pull requests, in words. */
function count(many: number): string {
  return many === 1 ? '1 pull request' : `${many.toLocaleString('en-US')} pull requests`;
}

/** Whether `error` is one of the workflow's own, GitHub's or git's, which says why in words. */
export function isFailure(error: unknown): error is WorkflowError | GitHubError | GitError {
  return (
    error instanceof WorkflowError || error instanceof GitHubError || error instanceof GitError
  );
}
