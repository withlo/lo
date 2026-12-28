/**
 * What the workflow has left to do: the pull requests its runs found and haven't got to, or weren't
 * done with, and when to look for more from. It's `left.json`, the one file of the commit at
 * `refs/lo/left` in the base repository, which only the workflow writes, one commit a run, each on
 * the one before. So a run that ends with some left loses none, and the next goes on where it
 * stopped rather than over what's done.
 *
 * Whoever can push to the repository could change it, and all it says is where to look: each pull
 * request it names is asked for again, and checked as any other.
 */

import type { FileAnswer } from '@lo/artifact';

import { gitCode } from './code.ts';
import { GitError } from './git.ts';
import { isRecord, messageOf, timeOf } from './github.ts';
import { WorkflowError, type WorkflowOptions } from './keep.ts';

/** Where the base repository has what's left. */
export const LEFT_REF = 'refs/lo/left';

/**
 * The commit's one file, and the most of it that's read: some tens of thousands of pull requests.
 */
const LEFT_FILE = 'left.json';
const LEFT_LIMIT = 8 * 1024 * 1024;

/** A pull request there's something to do for. */
export interface LeftPull {
  pr: number;
  /** When it was updated, as the run that found it had it: the oldest goes first. */
  at: string;
  /**
   * The id of the fork it's from: 0 once that's deleted, and none for the repository's own branch.
   */
  fork?: number | undefined;
  /** Whether it had merged. */
  merged: boolean;
  /** The runs that have looked at it and weren't done with it, if any have. */
  tried?: Tried | undefined;
}

/** How many runs have looked at a pull request, and when the first of them did. */
export interface Tried {
  times: number;
  first: string;
}

/** What's left, and when to look for more from. */
export interface Left {
  since: Date;
  pulls: readonly LeftPull[];
}

/** What reading and writing it take of a run's options. */
type Options = Pick<WorkflowOptions, 'base' | 'log' | 'workspace'>;

/**
 * What the base repository says is left, and the commit that does, for {@link writeLeft}. It says
 * nothing when no run has yet, or when it can't be read, which is said.
 */
export async function readLeft({
  base,
  log,
  workspace,
}: Options): Promise<{ tip: string | undefined; left: Left | undefined }> {
  let tip: string | undefined;
  let why: string;
  try {
    // Its last commit alone: there's one for each run there was.
    tip = await workspace.fetchIfThere(base.remote, LEFT_REF, 'left', { depth: 1 });
    if (tip === undefined) return { tip, left: undefined };
    const code = gitCode(workspace.git, [LEFT_FILE]);
    try {
      const file = await code.read(tip, LEFT_FILE, LEFT_LIMIT, AbortSignal.timeout(30_000));
      const left = parseLeft(file);
      if (left) return { tip, left };
    } finally {
      code.close();
    }
    why = `Its ${LEFT_FILE} isn't one the workflow writes.`;
  } catch (error) {
    if (!(error instanceof GitError)) throw error;
    why = messageOf(error);
  }
  log.warning(`${LEFT_REF} can't be read, so nothing says what earlier runs left. ${why}`);
  return { tip, left: undefined };
}

/**
 * Writes what's `left` to the base repository, after the commit `tip` that {@link readLeft} read.
 */
export async function writeLeft(
  { base, log, workspace }: Options,
  tip: string | undefined,
  { since, pulls }: Left,
  now: Date,
): Promise<void> {
  const text = `${JSON.stringify({ format: 1, since: since.toISOString(), left: pulls }, null, 2)}\n`;
  const file = { name: LEFT_FILE, text };
  const subject = 'What the workflow has left to do';
  const commit = await workspace.commit(file, { parent: tip, subject, date: now });
  const pushed = await workspace.push(base.remote, commit, LEFT_REF);
  switch (pushed.kind) {
    case 'pushed':
      return;
    case 'moved':
      // As by a run by hand from another branch, or where it's no commit. Nothing's lost: both runs
      // went on from what it said before, and what isn't there is found again.
      log.warning(`${LEFT_REF} stays as it was, without what this run did: ${pushed.said}`);
      return;
    case 'refused':
      throw new WorkflowError(
        `${base.name} refused ${LEFT_REF}, so the next run looks as far back as this one: ${pushed.said}`,
      );
    default:
      pushed satisfies never;
      throw new WorkflowError(`Pushing to ${LEFT_REF} gave ${JSON.stringify(pushed)}.`);
  }
}

/** What `file` says is left, when it's one {@link writeLeft} writes. */
function parseLeft(file: FileAnswer): Left | undefined {
  if (file.kind !== 'file' || file.bytes.length !== file.size) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(file.bytes).toString('utf8'));
  } catch {
    return undefined;
  }
  if (!isRecord(json) || json['format'] !== 1 || !Array.isArray(json['left'])) return undefined;
  const since = timeOf(json['since']);
  if (since === undefined) return undefined;
  const pulls: LeftPull[] = [];
  for (const each of json['left']) {
    const pull = isRecord(each) ? pullIn(each) : undefined;
    if (!pull) return undefined;
    pulls.push(pull);
  }
  return { since: new Date(since), pulls };
}

/** The pull request `given` says is left, or undefined when it says none. */
function pullIn(given: Record<string, unknown>): LeftPull | undefined {
  const { pr, fork, merged } = given;
  const at = timeOf(given['at']);
  if (!isCount(pr) || pr === 0 || at === undefined || typeof merged !== 'boolean') return undefined;
  if (!(fork === undefined || isCount(fork))) return undefined;
  const tried = triedIn(given['tried']);
  if (!tried && given['tried'] !== undefined) return undefined;
  return { pr, at, ...(fork !== undefined && { fork }), merged, ...(tried && { tried }) };
}

function triedIn(given: unknown): Tried | undefined {
  if (!isRecord(given)) return undefined;
  const { times } = given;
  const first = timeOf(given['first']);
  return isCount(times) && first !== undefined ? { times, first } : undefined;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * `pulls` in the order a run does them, the oldest first. First those of the repository's own
 * branches no run has tried, which no fork can add to. Then, turn about, one of a fork's that none
 * has, and one that some have, so that neither those that fail each time nor new ones keep the
 * others waiting.
 *
 * Of the forks', the one that has waited longest goes first: whatever a fork adds or updates comes
 * after it, so in the end every one is done. Then those that merged go before the rest, each fork's
 * first before any fork's second. Of those tried before, the repository's own go first, then each
 * fork's in turn too, so that no fork's, however many or slow, keep another's from a second try.
 */
export function inOrder(pulls: readonly LeftPull[]): LeftPull[] {
  const oldest = pulls.toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const fresh = oldest.filter(({ tried }) => !tried);
  const failed = oldest.filter(({ tried }) => tried);
  const [longest, ...others] = fresh.filter(({ fork }) => fork !== undefined);
  const theirs = [
    ...(longest ? [longest] : []),
    ...inTurn(others.filter(({ merged }) => merged)),
    ...inTurn(others.filter(({ merged }) => !merged)),
  ];
  const again = [
    ...failed.filter(({ fork }) => fork === undefined),
    ...inTurn(failed.filter(({ fork }) => fork !== undefined)),
  ];
  const order = fresh.filter(({ fork }) => fork === undefined);
  for (let at = 0; at < Math.max(theirs.length, again.length); at++) {
    order.push(...theirs.slice(at, at + 1), ...again.slice(at, at + 1));
  }
  return order;
}

/** `pulls`, each fork's first before any fork's second, in the order they're in otherwise. */
function inTurn(pulls: readonly LeftPull[]): LeftPull[] {
  const had = new Map<number | undefined, number>();
  const turns = pulls.map((pull) => {
    const turn = had.get(pull.fork) ?? 0;
    had.set(pull.fork, turn + 1);
    return { pull, turn };
  });
  return turns.toSorted((a, b) => a.turn - b.turn).map(({ pull }) => pull);
}
