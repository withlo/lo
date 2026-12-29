// What a thread is on, as a line reference: as GitHub has it, or as the diff it's drawn in numbers
// its lines. And what its mark in a code view's lane says of it: whether it's resolved, holds
// comments not yet sent, or is out of date, where its range starts, and its lines in words, for the
// mark's name.

import { type Line, type LineRef, lineRefText, type Lines, onLines, type Screen } from '@lo/review';
import type { ThreadMark } from '@lo/ui/code';

import type { CommentLinesRow, ThreadRow } from '../contract.ts';

/** A revision's label, `r2`, by its head, if it's one of the view's revisions. */
export type RevisionLabel = (head: string) => string | undefined;

/** What a thread is on, as whatever names it to the reader says it. */
export type RefOf = (row: ThreadRow) => LineRef;

/** Thread `row`'s lines `from` to `to`, each with its side, as a line reference holds them. */
function span(row: ThreadRow, from: number | null, to: number): CommentLinesRow {
  return {
    start: from === null ? null : { side: row.startSide ?? row.side, number: from },
    end: { side: row.side, number: to },
  };
}

/**
 * What a thread is on, as GitHub has it: its file; its lines and their side on the revision it's
 * on; or for an outdated one, its lines on the revision it was written on, as `label` names that
 * revision, with no lines where GitHub no longer gives them. Beside a diff that shows the revision
 * with head `beside`, one on another revision's lines names that too.
 */
export function refOf(row: ThreadRow, label: RevisionLabel, beside?: string): LineRef {
  if (row.subject === 'FILE') return { lines: null };
  if (!row.outdated && row.line !== null) {
    const { currentOn } = row;
    const elsewhere = beside !== undefined && currentOn !== null && currentOn !== beside;
    return {
      lines: span(row, row.startLine, row.line),
      revision: elsewhere ? label(currentOn) : undefined,
    };
  }
  const line = row.originalLine ?? row.line;
  return {
    lines: line === null ? undefined : span(row, row.originalStartLine, line),
    revision: row.writtenOn === null ? undefined : label(row.writtenOn),
  };
}

/** A line of a revision's own, by its number in the older column of two revisions compared. */
function ownLine({ number }: Line): Line {
  return { side: 'RIGHT', number };
}

/**
 * What thread `row` is on where a diff shows it: `lines` of the columns `screen` says, as they're
 * numbered there, or its file where they're `null`. On the older of two revisions compared, the
 * lines are that revision's own, not removed ones, and it's named, as `label` does; so is the
 * revision an outdated thread was written on.
 */
export function refOn(
  row: ThreadRow,
  lines: Lines | null,
  { left }: Screen,
  label: RevisionLabel,
): LineRef {
  if (lines === null) return { lines };
  const { start, end } = lines;
  if (left.kind === 'revision' && end.side === 'LEFT') {
    return {
      lines: { start: start && ownLine(start), end: ownLine(end) },
      revision: label(left.head),
    };
  }
  const written = row.outdated ? row.writtenOn : null;
  return { lines, revision: written === null ? undefined : label(written) };
}

/**
 * The mark of thread `row`, placed on `lines` as drawn, or on its file where they're `null`: its
 * state, where its range starts where that isn't the line it's under, and what it's on in words,
 * `ref`, as {@link refOn} says it.
 */
export function markOf(row: ThreadRow, lines: Lines | null, ref: LineRef): ThreadMark {
  const pending = row.comments.filter((comment) => comment.state === 'PENDING').length;
  const start = onLines({ lines }) ? lines?.start : undefined;
  const last = ref.lines ? { lines: { end: ref.lines.end }, revision: ref.revision } : ref;
  return {
    resolved: row.resolved,
    pending: pending === 0 ? undefined : pending === row.comments.length ? 'all' : 'some',
    outdated: row.outdated,
    from: start ? { side: start.side === 'RIGHT' ? 'new' : 'old', line: start.number } : undefined,
    words: { lines: lineRefText(ref, true), line: lineRefText(last, true) },
  };
}
