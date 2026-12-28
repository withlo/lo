// What a tab's overview is, as the window knows it: read from what main said of it and what the
// window's check found. The view, the view switch's mark, the status bar and the prompts all draw
// from this, so they never disagree. Plain functions, each tested alone.

import type { Finding, Header, ParsedArtifact, Sizes } from '@lo/artifact';

import type { ComparisonView } from '../../revisions/contract.ts';
import type { PullView } from '../../tab/contract.ts';
import type { OverviewCommit, OverviewState, Problem } from '../contract.ts';
import type { CheckedOverview } from './checking.ts';
import type { PromptKind } from './prompts.ts';

/** An overview checked, which Lo shows. */
export type Checked = Extract<CheckedOverview, { kind: 'checked' }>;

/**
 * A tab's overview, as far as the window knows:
 *
 * - `reading`: main hasn't said what the ref holds yet, and kept nothing from before; or it holds
 *   one, which main is reading (`coming`);
 * - `none`: the ref holds no overview: nothing, or something other than a commit (`notCommit`);
 * - `failed`: main couldn't read the ref, and has nothing to show; `there` when it holds an overview,
 *   as an earlier read found;
 * - `checking`: main read the overview, and the window hasn't checked it yet;
 * - `unchecked`: the window couldn't check it, why, and what main said of it, behind Details;
 * - `invalid`, `tooLarge`, `newer`: it can't be shown, as its check found;
 * - `shown`: it shows, as its check left it.
 */
export type Standing =
  | { kind: 'reading'; coming: boolean }
  | { kind: 'none'; notCommit: boolean }
  | { kind: 'failed'; problem: Problem; there: boolean }
  | { kind: 'checking'; commit: OverviewCommit }
  | { kind: 'unchecked'; commit: OverviewCommit; why: string; details?: string | undefined }
  | { kind: 'invalid'; commit: OverviewCommit; findings: readonly Finding[] }
  | {
      kind: 'tooLarge';
      commit: OverviewCommit;
      what: 'text' | 'entries' | 'bytes';
      sizes: Sizes;
    }
  | { kind: 'newer'; commit: OverviewCommit; format: number }
  | {
      kind: 'shown';
      commit: OverviewCommit;
      header: Header;
      parsed: ParsedArtifact;
      result: Checked;
    };

/**
 * What the overview on screen is a copy of, for its byline: the fork's own overview (`fork`), the
 * copy the pull request's repository keeps of the fork's (`kept`), or what Lo kept of it once
 * GitHub has none (`saved`). None for the pull request's own, as GitHub has it.
 */
export type Copy = 'fork' | 'kept' | 'saved';

export function copyOf(state: OverviewState | undefined): Copy | undefined {
  const commit = state?.overview;
  if (!commit) return undefined;
  if (state.found === 'none' || state.found === 'notCommit') return 'saved';
  switch (commit.source) {
    case 'base':
      return undefined;
    case 'fork':
    case 'kept':
      return commit.source;
    default:
      // From main: an overview read from somewhere Lo doesn't know is no copy it can name.
      commit.source satisfies never;
      return undefined;
  }
}

/** What a tab's overview is, from what main last said of it and what the window's check found. */
export function standingOf(
  state: OverviewState | undefined,
  result: CheckedOverview | undefined,
): Standing {
  const commit = state?.overview ?? undefined;
  if (!state || !commit) {
    // What the last read that went through found stands while a later one fails.
    if (state?.found === 'none') return { kind: 'none', notCommit: false };
    if (state?.found === 'notCommit') return { kind: 'none', notCommit: true };
    if (state?.problem) {
      return { kind: 'failed', problem: state.problem, there: state.found === 'commit' };
    }
    return { kind: 'reading', coming: state?.found === 'commit' };
  }
  // A result for another commit is the last one's, and says nothing of this one yet.
  if (result?.commit.id !== commit.id || result.commit.source !== commit.source) {
    return { kind: 'checking', commit };
  }
  if (result.kind === 'failed') {
    return { kind: 'unchecked', commit, why: result.why, details: result.details };
  }
  const { outcome, findings } = result.checked;
  switch (outcome.kind) {
    case 'invalid':
      return { kind: 'invalid', commit, findings };
    case 'tooLarge':
      return { kind: 'tooLarge', commit, what: outcome.what, sizes: outcome.sizes };
    case 'newer':
      return { kind: 'newer', commit, format: outcome.format };
    case 'shown':
      // A shown overview was parsed: its text is what was checked. Without it, Lo can't say why.
      if (!result.parsed) return { kind: 'unchecked', commit, why: '' };
      return { kind: 'shown', commit, header: outcome.header, parsed: result.parsed, result };
    default:
      // From the background process: say so, rather than show what Lo doesn't know.
      outcome satisfies never;
      return { kind: 'unchecked', commit, why: '' };
  }
}

/**
 * What the tab can tell from `standing` about opening on the overview: nothing yet (`unknown`),
 * that there's one, still being read or checked (`coming`), that it shows (`shown`), or that it
 * doesn't (`other`): there's none, it can't be shown, or it couldn't be read. A check that failed
 * says nothing yet: it's tried again when main next speaks, as when main can hand over the
 * overview's files only once it knows the tab's account.
 */
export type Known = 'unknown' | 'coming' | 'shown' | 'other';

export function knownOf(standing: Standing): Known {
  switch (standing.kind) {
    case 'reading':
      return standing.coming ? 'coming' : 'unknown';
    case 'checking':
      return 'coming';
    case 'unchecked':
      return 'unknown';
    case 'shown':
      return 'shown';
    case 'none':
    case 'failed':
    case 'invalid':
    case 'tooLarge':
    case 'newer':
      return 'other';
    default:
      standing satisfies never;
      throw new Error(`An overview’s standing Lo doesn’t know: ${JSON.stringify(standing)}.`);
  }
}

/**
 * The view switch's mark for the overview: there's none (`none`), it's there and describes the
 * newest push (`current`), it's out of date (`stale`), it can't be shown (`error`), or Lo couldn't
 * read whether there's one (`unread`). None while Lo is still finding out.
 */
export type MarkKind = 'none' | 'current' | 'stale' | 'error' | 'unread';

/** The pull request's newest head, as its tab knows it: a newer push, else the head on screen. */
export function newestHead(pull: PullView | undefined): string | undefined {
  return pull?.newer ?? pull?.shown ?? undefined;
}

export function markOf(standing: Standing, newest: string | undefined): MarkKind | undefined {
  switch (standing.kind) {
    case 'reading':
    case 'checking':
      return undefined;
    case 'none':
      return 'none';
    case 'failed':
      return standing.there ? 'error' : 'unread';
    case 'unchecked':
    case 'invalid':
    case 'tooLarge':
    case 'newer':
      return 'error';
    case 'shown':
      return newest !== undefined && standing.header.commit !== newest ? 'stale' : 'current';
    default:
      standing satisfies never;
      throw new Error(`An overview’s standing Lo doesn’t know: ${JSON.stringify(standing)}.`);
  }
}

/** What Lo says when it couldn't read whether there's an overview. */
export const COULDNT_CHECK = 'Couldn’t check for an overview';

/**
 * What the view switch's mark says, to a screen reader and on hover, `ready` for an overview that
 * came after the tab went to another view for want of it.
 */
export function markWords(mark: MarkKind, ready = false): string {
  switch (mark) {
    case 'none':
      return 'No overview yet';
    case 'current':
      return ready ? 'Overview ready' : 'Overview';
    case 'stale':
      return ready ? 'Overview ready · out of date' : 'Overview · out of date';
    case 'error':
      return 'Overview · can’t show';
    case 'unread':
      return COULDNT_CHECK;
    default:
      mark satisfies never;
      throw new Error(`A mark Lo doesn’t know: ${String(mark)}.`);
  }
}

/** The prompt each standing offers: to write, update, fix or shrink the overview, or none. */
export function promptKindOf(standing: Standing): PromptKind | undefined {
  switch (standing.kind) {
    case 'none':
      return 'write';
    case 'shown':
      return 'update';
    case 'invalid':
      return 'fix';
    case 'tooLarge':
      return 'shrink';
    case 'reading':
    case 'checking':
    case 'failed':
    case 'unchecked':
    case 'newer':
      return undefined;
    default:
      standing satisfies never;
      throw new Error(`An overview’s standing Lo doesn’t know: ${JSON.stringify(standing)}.`);
  }
}

/** A revision, by its head, with its number when Lo numbered it: `r3` is number 3. */
export interface Revision {
  readonly head: string;
  readonly number: number | undefined;
}

/** The revision whose head is `head`, if the tab's revisions have one. */
export function revisionAt(
  revisions: ComparisonView | undefined,
  head: string | undefined,
): Revision | undefined {
  if (head === undefined) return undefined;
  const found = revisions?.revisions.find((each) => each.head === head);
  return found && { head, number: found.number ?? undefined };
}
