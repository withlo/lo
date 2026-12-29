/**
 * `catch-up`: what the repository's workflow does each time something lands on its default branch,
 * for every pull request there's something to do for. No event names them, so nothing is lost where
 * a run was skipped, failed, or never started: the next one finds what it would have.
 *
 * First the terms that wait for a pull request. The definitions name each one people added terms to
 * wait for, so one that merged or closed is folded however long ago it did, and nothing of a fork's
 * is read before that.
 *
 * Then the pull requests the runs before it left (`left.ts`), and those GitHub says were updated
 * since the last run began, less {@link OVERLAP}, for an overview pushed after its merge. Where no
 * run says when that was, it's those of the last {@link FIRST} days. Each from a fork has its
 * overview copied, while it's open too, and each that merged has the changes its overview marks
 * suggested.
 *
 * It begins with none after {@link BUDGET}, and what goes wrong with one is said, and holds back no
 * other. What's left either way is written down for the next run, and each goes on from the ones
 * that have waited longest, so every one is done in the end, whatever any fork does
 * ({@link inOrder}). What goes wrong fails the run at its end, but not again for a pull request that
 * was left for it. A fork that can't be read never does: GitHub may refuse them all for a while, so
 * it's tried again, and given up only after {@link TRIES} tries and {@link TRIED_FOR}.
 */

import { keptRefOf, refOf } from './commit.ts';
import {
  ChangeError,
  fold,
  foldWaiting,
  suggestChanges,
  waitingIn,
  type FoldOptions,
} from './fold.ts';
import { GitError } from './git.ts';
import { GitHubError, messageOf, RateLimitError, type PullRequest } from './github.ts';
import { keep, pullOf, WorkflowError } from './keep.ts';
import { inOrder, readLeft, writeLeft, type Left, type LeftPull, type Tried } from './left.ts';

/** A minute and a day, in milliseconds. */
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** How long before the last run began this one looks from: an hour. */
export const OVERLAP = 60 * MINUTE;

/** How many days back a run looks where nothing says when the last one began. */
export const FIRST = 90;

/** How long one run has to begin with another pull request, once it knows which there are. */
export const BUDGET = 6 * MINUTE;

/** How many runs try a fork that can't be read, at least, and for how long, before it's given up. */
const TRIES = 3;
const TRIED_FOR = DAY;

/** What `catch-up` works with. */
export interface CatchUpOptions extends Omit<FoldOptions, 'pr' | 'refs'> {
  /** The one pull request to catch up, however old, as when it's run by hand for one. */
  pr?: number | undefined;
}

/** Catches up the pull request `options` name, or every one there's something to do for. */
export async function catchUp(options: CatchUpOptions): Promise<void> {
  const { pr, base, github } = options;
  if (pr === undefined) {
    await catchUpAll(options);
    return;
  }
  const pull = await pullOf({ ...options, pr });
  const one = { ...options, pr, refs: await github.refs(base.name) };
  await keep(one, pull);
  await fold(one, pull);
}

/** Catches up every pull request there's something to do for, as the module says. */
async function catchUpAll(options: CatchUpOptions): Promise<void> {
  const { base, github, log } = options;
  const now = options.now ?? (() => new Date());
  const began = now().getTime();
  let failed = 0;
  /** What `work` gives, or nothing when it goes wrong, which is said, and the run goes on. */
  const attempt = async <T>(what: string, work: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await work();
    } catch (error) {
      failed += 1;
      log.error(`${what} couldn't be caught up. ${whyOf(error)}`);
      return undefined;
    }
  };

  const waiting = await attempt<number[] | 'none'>(
    'The definitions',
    async () => (await waitingIn(options)) ?? 'none',
  );
  const stored = waiting && waiting !== 'none';
  for (const pr of Array.isArray(waiting) ? waiting : []) {
    await attempt(`#${pr}`, async () => {
      const pull = await github.pull(base.name, pr);
      if (pull) await foldWaiting({ ...options, pr }, pull);
      else
        log.warning(`${base.name} has no pull request #${pr}, so the terms waiting for it stay.`);
    });
  }

  const { tip, left } = await readLeft(options);
  const since = left?.since ?? new Date(began - FIRST * DAY);
  const listed = await github.updated(base.name, since);
  log.info(
    `${count(listed.length)} updated since ${since.toISOString()}. Earlier runs left ${count(left?.pulls.length ?? 0)}.`,
  );
  const refs = await github.refs(base.name);
  const work = workIn(listed, since, left, refs);
  // What the last run may have done already goes after everything else.
  const order = [false, true].flatMap((repeat) =>
    inOrder([...work.values()].flatMap((each) => (each.repeat === repeat ? [each.left] : []))),
  );
  const looking = now().getTime();
  let stopped: string | undefined;
  let done = 0;
  for (const each of order) {
    if (now().getTime() - looking > BUDGET) {
      stopped = `This run has taken ${BUDGET / MINUTE} minutes.`;
      break;
    }
    const { pr } = each;
    const one = work.get(pr)!;
    const { times, first } = each.tried ?? { times: 0, first: now().toISOString() };
    const tried = { times: times + 1, first };
    const isLast = tried.times >= TRIES && now().getTime() - Date.parse(first) >= TRIED_FOR;
    const last = isLast ? tried : undefined;
    try {
      if (await lookAt({ ...options, pr, refs }, one, { stored, last })) work.delete(pr);
      else one.left = { ...each, tried };
    } catch (error) {
      if (error instanceof RateLimitError) {
        stopped = error.message;
        break;
      }
      one.left = { ...each, tried };
      const said = `#${pr} couldn't be caught up. ${whyOf(error)}`;
      if (each.tried) log.warning(said);
      else {
        failed += 1;
        log.error(said);
      }
    }
    done += 1;
  }
  const pulls = [...work.values()].map((each) => each.left);
  await writeLeft(options, tip, { since: new Date(began - OVERLAP), pulls }, now());
  if (stopped !== undefined) {
    log.warning(
      `${stopped} It leaves ${count(order.length - done)} to the next run, which goes on from there. Run the workflow by hand to go on now.`,
    );
  }
  if (failed > 0) {
    throw new WorkflowError(
      'Not everything could be caught up, so this run fails. The next one tries again.',
    );
  }
}

/** A pull request there's something to do for. */
interface Work {
  left: LeftPull;
  /** As GitHub listed it, or undefined for one only an earlier run found. */
  pull?: PullRequest | undefined;
  /**
   * Whether a run before suggested from it: it ended before this one looks from, its overview here.
   */
  suggested: boolean;
  /**
   * Whether it was updated in the hour before the last run began, so that run may have done it. It
   * didn't leave it, so nothing says it was tried.
   */
  repeat: boolean;
}

/**
 * The pull requests there's something to do for, by number: those earlier runs left, and of those
 * GitHub `listed` as updated `since` then, each from a fork, and each of the repository's own that
 * merged with an overview, which `refs` says, unless it's done.
 */
function workIn(
  listed: readonly PullRequest[],
  since: Date,
  left: Left | undefined,
  refs: ReadonlySet<string>,
): Map<number, Work> {
  const work = new Map<number, Work>();
  for (const each of left?.pulls ?? []) {
    work.set(each.pr, { left: each, suggested: false, repeat: false });
  }
  // An update before the last run began was there for it to see.
  const seen = left ? since.getTime() + OVERLAP : 0;
  for (const pull of listed) {
    const { number: pr, head, state, closedAt, updatedAt } = pull;
    const known = work.get(pr)?.left;
    const here = refs.has(refOf({ pr })) || refs.has(keptRefOf({ pr }));
    const ended = closedAt !== undefined && new Date(closedAt) < since;
    const suggested = !known && here && ended;
    const merged = state === 'merged';
    if (!isForked(pull) && (!merged || !here || suggested)) {
      work.delete(pr);
      continue;
    }
    const found = {
      pr,
      // As it was first found, so updating it on and on moves it neither back nor ahead.
      at: known?.at ?? updatedAt,
      ...(isForked(pull) && { fork: head?.id ?? 0 }),
      merged,
      ...(known?.tried && { tried: known.tried }),
    };
    const repeat = !known && Date.parse(updatedAt) < seen;
    work.set(pr, { left: found, pull, suggested, repeat });
  }
  return work;
}

/**
 * Copies the overview of the pull request `options` name from its fork, if it's from one, and
 * suggests the changes it marks, if it merged and the repository has definitions, which `stored`
 * says, or that Lo can't read them. Returns whether that's all there is to do for it. A fork that
 * can't be read is given up on its `last` try, which says how many there were.
 */
async function lookAt(
  options: FoldOptions,
  { pull: listed, suggested }: Work,
  { stored, last }: { stored: boolean | undefined; last: Tried | undefined },
): Promise<boolean> {
  const { pr, base, github, log } = options;
  const pull = listed ?? (await github.pull(base.name, pr));
  if (!pull) {
    log.info(`${base.name} has no pull request #${pr} any more.`);
    return true;
  }
  const forked = isForked(pull);
  const merged = pull.state === 'merged';
  const read = forked ? await keep(options, pull) : 'read';
  if (read === 'late' && !merged) {
    // Merging it updates it too.
    log.info(`#${pr}'s fork is tried again once #${pr} is updated.`);
  } else if (read !== 'read') {
    if (!last) {
      log.info(`The next run tries #${pr}'s fork again.`);
      return false;
    }
    log.warning(
      `#${pr} has been tried ${last.times} times since ${last.first}, so its fork isn't tried again until #${pr} is updated.`,
    );
  }
  if (!merged || suggested) return true;
  if (!stored) return stored !== undefined;
  try {
    await suggestChanges(options, pull);
  } catch (error) {
    // For what the fork's overview holds, which no other run would change.
    if (!forked || !(error instanceof ChangeError)) throw error;
    log.warning(error.message);
  }
  return true;
}

/** Whether `pull` is from a fork, one that was deleted since included. */
function isForked({ base, head }: PullRequest): boolean {
  return head?.id !== base.id;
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

/** What went wrong, from what was thrown: whole where it's in the workflow's own words. */
function whyOf(error: unknown): string {
  return isFailure(error) ? error.message : messageOf(error);
}
