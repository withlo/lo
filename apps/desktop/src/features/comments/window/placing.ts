// Where a view's review threads go in its diff as drawn: under a line of either column, under a
// file's header, or nowhere in the diff, as `@lo/review`'s `place` says for what each column shows.
// A file's threads are looked up by the path each column shows it at. GitHub names a renamed file
// by its new path on both sides, so a thread under one of its old lines is found by that path too.
// Unresolved threads start open and resolved ones collapsed. What each file's threads on screen
// hold is counted for its header and its row in the tree.

import { type LineRef, type Lines, place, Screen, Thread, type ThreadComment } from '@lo/review';
import type { ThreadView } from '@lo/ui/code';

import type {
  DiffThreads,
  DrawnDiff,
  ThreadCounts,
  ThreadedFile,
} from '../../diff/window/shared.ts';
import type { FileThreads } from '../../tree/window/shared.ts';
import type { Compared, ThreadRow } from '../contract.ts';
import { markOf, refOn, type RevisionLabel } from './marks.ts';
import { drawnBefore } from './outbox.ts';

/**
 * A view's threads placed in its diff, with what each is on there and what each file's hold, by its
 * name and by its key.
 */
export interface Placed extends DiffThreads {
  /** What each thread is on, by its ID, its lines as the diff numbers them. */
  readonly refs: ReadonlyMap<string, LineRef>;
  /** What each file's threads hold, by the tree's key for the file. */
  readonly byKey: ReadonlyMap<string, FileThreads>;
}

/** A thread as `@lo/review` reads it, from what main sent. */
export function threadOf(row: ThreadRow): Thread {
  return {
    id: row.id,
    path: row.path,
    subject: row.subject,
    side: row.side,
    startSide: row.startSide ?? undefined,
    line: row.line ?? undefined,
    startLine: row.startLine ?? undefined,
    originalLine: row.originalLine ?? undefined,
    originalStartLine: row.originalStartLine ?? undefined,
    outdated: row.outdated,
    resolved: row.resolved,
    currentOn: row.currentOn ?? undefined,
    writtenOn: row.writtenOn ?? undefined,
    comments: row.comments.map((comment): ThreadComment => ({
      id: comment.id,
      author: comment.author ?? undefined,
      body: comment.body,
      state: comment.state,
      createdAt: comment.createdAt,
      url: comment.url,
      hidden: comment.hidden ?? undefined,
      viewerCanUpdate: comment.viewerCanUpdate,
      viewerCanDelete: comment.viewerCanDelete,
      review: comment.review ?? undefined,
    })),
    viewerCanReply: row.viewerCanReply,
    viewerCanResolve: row.viewerCanResolve,
    viewerCanUnresolve: row.viewerCanUnresolve,
  };
}

/**
 * What the columns of a diff as drawn show: the head on screen on the right, and on the left the
 * pull request's base, or the older of two revisions compared, as main said it compares them; a
 * revision compared from the base is its whole diff. Where the left column's lines are no commit's
 * a thread is written on, no thread shows there: two revisions replayed onto one base, a stack's
 * layer compared with the layer below it, and a comparison main hasn't said yet.
 */
export function screenOf(drawn: DrawnDiff, compared: Compared | null): Screen {
  const { at, comparison, compareFrom } = drawn;
  if (comparison === null) {
    return compareFrom === null ? Screen.full(at) : Screen.replayed(compareFrom, at);
  }
  if (compared?.key !== comparison) return Screen.replayed(comparison, at);
  if (compared.from === null) return Screen.full(at);
  return compared.replayed ? Screen.replayed(compared.from, at) : Screen.between(compared.from, at);
}

/**
 * What a code view tells thread `row` by: its ID, and the one it was drawn under until GitHub gave
 * it its own, so it stays the thread it was as GitHub's takes the place of the one sent.
 */
function namesOf(row: ThreadRow): Pick<ThreadView, 'id' | 'was'> {
  const was = drawnBefore(row);
  return was === undefined || was === row.id ? { id: row.id } : { id: row.id, was };
}

/** A number that changes whenever `text` does: its FNV-1a hash. */
export function versionOf(text: string): number {
  let hash = 0x811c9dc5;
  for (let at = 0; at < text.length; at++) {
    hash ^= text.charCodeAt(at);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Thread `row` as a code view draws it at `at`: on `lines` as placed, or on its file where they're
 * `null`, which its mark and its card say as `ref`, open while it's unresolved.
 */
export function drawnAt(
  row: ThreadRow,
  at: ThreadView['at'],
  lines: Lines | null,
  ref: LineRef,
): ThreadView {
  const mark = markOf(row, lines, ref);
  return {
    ...namesOf(row),
    at,
    open: Thread.startsOpen(threadOf(row)),
    // Its card says its lines too, which another diff may number otherwise.
    version: versionOf(JSON.stringify([row, mark.words])),
    mark,
  };
}

/** No revision named: a thread's lines are named without one. */
const UNNAMED: RevisionLabel = () => undefined;

/**
 * `rows`, the view's threads, placed in its diff as `drawn` shows it, the left column as
 * {@link screenOf} says, each with its mark, which names a revision as `label` does. A file that
 * shows from a revision of its own has none in its left column.
 */
export function placeThreads(
  rows: readonly ThreadRow[],
  drawn: DrawnDiff,
  compared: Compared | null,
  label: RevisionLabel = UNNAMED,
): Placed {
  const screen = screenOf(drawn, compared);
  const sinceScreen = Screen.replayed(drawn.at, drawn.at);
  const right = new Map<string, ThreadedFile>();
  const left = new Map<string, ThreadedFile>();
  for (const file of drawn.files) {
    if (file.path !== null && !right.has(file.path)) right.set(file.path, file);
    if (file.old !== null && !left.has(file.old)) left.set(file.old, file);
  }
  const threads: ThreadView[] = [];
  const refs = new Map<string, LineRef>();
  const counts = new Map<string, ThreadCounts>();
  const byKey = new Map<string, FileThreads>();
  const count = (file: ThreadedFile, thread: Thread) => {
    const was = counts.get(file.id) ?? { threads: 0, unresolved: 0, comments: 0 };
    const now = {
      threads: was.threads + 1,
      unresolved: was.unresolved + (thread.resolved ? 0 : 1),
      comments: was.comments + thread.comments.length,
    };
    counts.set(file.id, now);
    byKey.set(file.key, { total: now.threads, unresolved: now.unresolved });
  };
  for (const row of rows) {
    const thread = threadOf(row);
    const files = [right.get(thread.path), left.get(thread.path)].filter(
      (file, index, all): file is ThreadedFile => file !== undefined && all.indexOf(file) === index,
    );
    for (const file of files) {
      const shows = file.since ? sinceScreen : screen;
      const placement = place(thread, shows);
      const draw = (at: ThreadView['at'], lines: Lines | null) => {
        const ref = refOn(row, lines, shows, label);
        refs.set(row.id, ref);
        threads.push(drawnAt(row, at, lines, ref));
        count(file, thread);
      };
      if (placement.kind === 'file') {
        draw({ file: file.id }, null);
        break;
      }
      if (placement.kind !== 'lines') break;
      const { end } = placement.lines;
      // The column it's in shows this file at another path: the next file tries it. GitHub names
      // a renamed file by its new path for a thread under one of its old lines too.
      const shown =
        end.side === 'RIGHT'
          ? file.path === thread.path
          : file.old === thread.path || file.path === thread.path;
      if (!shown) continue;
      const side = end.side === 'RIGHT' ? 'new' : 'old';
      draw({ file: file.id, side, line: end.number }, placement.lines);
      break;
    }
  }
  return { threads, refs, counts, byKey };
}
