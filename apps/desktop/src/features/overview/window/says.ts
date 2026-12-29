// What the overview's view says: who wrote it and when, and whose copy it is; why it can't be shown
// (its findings by line, its sizes by kind, the format it's in) and why it couldn't be fetched,
// with when it's fetched again; what it suggests and what waits for its merge; why the repo's
// definitions can't be used, why its workflow added none of what waited, and why a term's row can't
// offer what they hold. Plain functions of what main and the check found, so each wording is tested
// alone.

import {
  FORMAT,
  LIMITS,
  STORE_LIMITS,
  type Finding,
  type SizeKind,
  type Sizes,
} from '@lo/artifact';
import { ago, bytes, clock, plainName } from '@lo/ui';

import { explain } from '../../../window/explain.ts';
import type { PullState } from '../../tab/contract.ts';
import type { Byline, OverviewCommit, Problem, RepoWorkflow } from '../contract.ts';
import type { Copy } from './facts.ts';
import type { StoreFailure } from './terms.ts';

/**
 * Who wrote an overview: their login, when GitHub matched the commit to an account; else the name
 * the commit gives its author, which anyone can write, so it's never drawn as Lo's own words; or
 * nobody Lo can name.
 */
export type Author =
  { kind: 'login'; login: string } | { kind: 'name'; name: string } | { kind: 'unknown' };

export function authorOf(byline: Byline): Author {
  if (byline.login !== null) return { kind: 'login', login: byline.login };
  const name = plainName(byline.name);
  return name === '' ? { kind: 'unknown' } : { kind: 'name', name };
}

/** Lines of a file, after its name and `·`: "line 3", "lines 3–9". */
export function linesOf({ start, end }: { start: number; end: number }): string {
  return start === end ? `line ${start}` : `lines ${start}–${end}`;
}

/** A commit's short ID, as the byline and the reports write it. */
export function shortId(id: string): string {
  return id.slice(0, 7);
}

/** `count` and a noun, made plural past one: "1 problem", "2 problems". */
function counted(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
}

/**
 * Where a finding is, as Details lists it: its line, and the file when it isn't `artifact.md`
 * itself, or the file alone: "Line 12", "notes.md · line 3".
 */
export function findingPlace(finding: Finding): string {
  const own = finding.file === 'artifact.md';
  if (finding.line !== undefined) {
    return own ? `Line ${finding.line}` : `${finding.file} · line ${finding.line}`;
  }
  return own ? 'artifact.md' : finding.file;
}

/** Why an overview its check refused can't be shown: "It has 2 problems." */
export function invalidSummary(findings: readonly Finding[]): string {
  const errors = findings.filter((each) => each.severity === 'error').length;
  return `It has ${counted(Math.max(errors, 1), 'problem')}.`;
}

/**
 * The commit an overview is at, who wrote it and when, as Details starts: "a91c4e2 · ravi-k ·
 * 2 d ago", or the commit alone until main has read who wrote it.
 */
export function writtenText(commit: OverviewCommit, now: number): string {
  const { byline } = commit;
  const id = shortId(commit.id);
  if (byline === null) return id;
  const author = authorOf(byline);
  const who =
    author.kind === 'login'
      ? author.login
      : author.kind === 'name'
        ? `“${author.name}”`
        : undefined;
  return [id, who, ago(byline.at, now)].filter((part) => part !== undefined).join(' · ');
}

/** A kind of file, as the "too large" report names it. */
export function kindName(kind: SizeKind): string {
  switch (kind) {
    case 'artifact':
      return 'artifact.md';
    case 'svg':
      return 'SVG figures';
    case 'png':
      return 'PNG figures';
    case 'jpg':
    case 'jpeg':
      return 'JPEG figures';
    case 'gif':
      return 'GIF figures';
    case 'webp':
      return 'WebP figures';
    case 'other':
      return 'Other files';
    default:
      kind satisfies never;
      return 'Other files';
  }
}

/** Why the overview is too large, against the limit for what it's past. */
export function tooLargeWords(what: 'text' | 'entries' | 'bytes', sizes: Sizes): string {
  switch (what) {
    case 'text':
      return `Its text is over the ${bytes(LIMITS.size)} limit.`;
    case 'entries':
      return `It has more than ${counted(LIMITS.entries, 'file and folder', 'files and folders')}.`;
    case 'bytes':
      return `It’s ${bytes(sizes.bytes, 'up')}, over the ${bytes(LIMITS.commit)} limit.`;
    default:
      what satisfies never;
      return 'It’s over the size limit.';
  }
}

/** The sizes of each kind of file, largest first, as the "too large" report lists them. */
export function sizeRows(sizes: Sizes): { kind: string; size: string }[] {
  return sizes.kinds.map((each) => ({
    kind: kindName(each.kind),
    size: `${counted(each.files, 'file')} · ${bytes(each.bytes)}`,
  }));
}

/** Why an overview in a newer format can't be shown. */
export const NEWER_REASON = 'It needs a newer version of Lo.';

/**
 * The formats behind Details, for an overview in a newer one: "Format 2. This version reads
 * format 1."
 */
export function newerDetails(format: number): string {
  return `Format ${format.toLocaleString('en-US')}. This version reads ${
    FORMAT === 1 ? 'format 1' : `formats 1 to ${FORMAT}`
  }.`;
}

/**
 * Why the overview couldn't be fetched, as an error's reason says it: its cause, such as "GitHub
 * didn’t respond.", or nothing where it isn't known, and when it's fetched again, `retryAt`, which
 * the reason counts down after it ("Retrying in 8 s.") unless the cause says when itself. GitHub's
 * own words go behind Details.
 */
export function problemReason(problem: Problem): { cause: string; retryAt?: number | undefined } {
  const { retryAt } = problem;
  switch (problem.kind) {
    case 'signedOut':
      return { cause: `${problem.login} is signed out.` };
    case 'rateLimited':
      return problem.secondary
        ? { cause: 'GitHub’s rate limit was reached.', retryAt }
        : { cause: `GitHub’s rate limit resets at ${clock(retryAt)}.` };
    case 'blocked':
      return {
        cause:
          problem.why === 'sso'
            ? `${problem.org} requires single sign-on.`
            : `${problem.org} hasn’t approved Lo.`,
        retryAt,
      };
    case 'offline':
      return { cause: explain(problem.cause) ?? '', retryAt };
    case 'failed':
      return { cause: 'GitHub returned an error.', retryAt };
    default:
      problem satisfies never;
      return { cause: '', retryAt };
  }
}

/** What an overview's byline says, after `·`, of the copy it shows. */
export function copyLabel(copy: Copy): string {
  switch (copy) {
    case 'fork':
      return 'from fork';
    case 'kept':
      return 'copy from fork';
    case 'saved':
      return 'saved copy';
    default:
      copy satisfies never;
      throw new Error(`A copy Lo doesn’t know: ${JSON.stringify(copy)}.`);
  }
}

/** What the line at an overview's top counts: see `Definitions`. */
export interface LineCounts {
  readonly suggests: number;
  readonly waits: number;
  readonly late: number;
  readonly joined: number;
}

/**
 * The line at the top of an overview: what it suggests, and what waits for its pull request, in
 * state `state`, to merge: "Suggests 3 definitions · 1 term joins at merge"; once it's merged, as
 * done: "Suggested 3 definitions · 2 terms joined at merge", with what may have, until Lo knows
 * whether it did, and what didn't. None with none of them, and on one closed without merging, which
 * suggests nothing and for which nothing waits.
 */
export function definitionsLine(counts: LineCounts, state: PullState): string | undefined {
  const { suggests, waits, late, joined } = counts;
  const facts: string[] = [];
  switch (state) {
    case 'open':
    case 'draft':
      if (suggests > 0) facts.push(`Suggests ${counted(suggests, 'definition')}`);
      if (waits > 0) {
        facts.push(`${counted(waits, 'term')} ${waits === 1 ? 'joins' : 'join'} at merge`);
      }
      break;
    case 'merged':
      if (suggests > 0) facts.push(`Suggested ${counted(suggests, 'definition')}`);
      if (joined > 0) facts.push(`${counted(joined, 'term')} joined at merge`);
      if (waits > 0) facts.push(`${counted(waits, 'term')} may have joined at merge`);
      if (late > 0) {
        facts.push(`${counted(late, 'term')} ${late === 1 ? 'hasn’t' : 'haven’t'} joined yet`);
      }
      break;
    case 'closed':
      break;
    default:
      state satisfies never;
  }
  return facts.length === 0 ? undefined : facts.join(' · ');
}

/** The title of the Glossary section's note, when the repo's definitions can't be used. */
export const STORE_TITLE = 'Can’t read the repo’s glossary';

/** What the note says last: each definition shown is the overview's own. */
export const OWN_DEFINITIONS = 'These definitions are this overview’s own.';

/** What it says after that on an open pull request, whose terms that wait can't be read either. */
export const WAITING_HIDDEN = 'Terms that join at merge aren’t shown.';

/**
 * Why what a term offers from the repo's glossary can't be had for it: they're still being read, or
 * the repo has none.
 */
export const OFFLINE = 'Offline';
export const GLOSSARY_READING = 'Reading glossary…';
export const NO_GLOSSARY = 'This repo has no glossary';

/** Why `⏎` on a term's row's term opens nothing: the row doesn't expand, as in the Ignored group. */
export const NOTHING_ON_TERM = 'Nothing to open on a term';

/** What a term that waits for pull request `number` says of it. */
export function joinsGlossary(number: number): string {
  return `Joins the glossary when #${number} merges`;
}

/**
 * What a term that waited for pull request `number` says of it, once that has merged, until Lo knows
 * whether it joined.
 */
export function mayHaveJoined(number: number): string {
  return `May have joined the glossary when #${number} merged`;
}

/** Why nothing can be done to a term that may have joined. */
export const JOINED_UNKNOWN = 'Not known yet whether it joined the glossary';

/** What a term that still waits for pull request `number` says of it, once it's known it does. */
export function didntJoin(number: number): string {
  return `Didn’t join the glossary when #${number} merged`;
}

/** What's wrong with a repo's overview workflow, and what the command under it does about it. */
export interface WorkflowWords {
  readonly title: string;
  readonly reason: string;
}

const NO_WORKFLOW: WorkflowWords = {
  title: 'No overview workflow',
  reason: 'Terms join at merge only with it. Run this in your clone, then merge what it adds.',
};
const OLD_WORKFLOW: WorkflowWords = {
  title: 'Overview workflow out of date',
  reason: 'Run this in your clone, then merge what it changes.',
};

/** The order of versions, each three numbers: `0.1.9` before `0.1.10`. */
const VERSIONS = new Intl.Collator('en', { numeric: true });

/**
 * Why a merged pull request's terms didn't join, where the repo's `workflow` says: it has none, or
 * one that runs a checker older than `carried`, the version Lo carries. Nothing where it doesn't.
 */
export function workflowWords(workflow: RepoWorkflow, carried: string): WorkflowWords | undefined {
  switch (workflow.kind) {
    case 'none':
      return NO_WORKFLOW;
    case 'installed':
      return VERSIONS.compare(workflow.version, carried) < 0 ? OLD_WORKFLOW : undefined;
    case 'unknown':
      return undefined;
    default:
      workflow satisfies never;
      return undefined;
  }
}

/** The note on a new term's name, `name`, that the glossary has. */
export function alreadyIn(name: string): string {
  return `“${name}” is already in the glossary.`;
}

/**
 * Why the repo's definitions can't be used, for any cause but GitHub's, which `problemReason`
 * words: the cause, with a file's name in backticks, which the note draws as code, or nothing
 * where it isn't known; what's behind Details, the parser's own words; and whether trying again
 * could help, which it can't for a store that's past its limits or can't be read, until it changes.
 */
export function storeReason(why: Exclude<StoreFailure, { kind: 'problem' }>): {
  cause: string;
  details?: string | undefined;
  again: boolean;
} {
  switch (why.kind) {
    case 'tooMany':
      return {
        cause: `It’s over ${STORE_LIMITS.terms.toLocaleString('en-US')} terms.`,
        again: false,
      };
    case 'tooLarge':
      return { cause: `It’s larger than ${bytes(STORE_LIMITS.size)}.`, again: false };
    case 'invalid': {
      const { at, code, message } = why.problem;
      const details = at === undefined ? message : `${at}: ${message}`;
      // One in a format a newer Lo writes says so, as an overview does.
      const cause = code === 'format-newer' ? NEWER_REASON : '`terms.json` can’t be read.';
      return { cause, details, again: false };
    }
    case 'notStore':
      return { cause: '`terms.json` can’t be read.', again: false };
    case 'failed':
      // Reading it on this computer: too long, out of memory, or a cause Lo can't tell.
      switch (why.code) {
        case 'timeout':
          return { cause: 'It took too long.', again: true };
        case 'memory':
          return { cause: 'It ran out of memory.', again: false };
        default:
          return { cause: '', again: true };
      }
    default:
      why satisfies never;
      throw new Error(`A failure Lo doesn’t know: ${JSON.stringify(why)}.`);
  }
}
