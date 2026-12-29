// Why a command can't act on what a key, a menu or the palette has for it, as its reader is told: to
// go to what it acts on first, "Go to a thread first".

import { listOf, type Command } from './declare.ts';
import type { TargetKind } from './targets.ts';

/** What each kind of target is to the reader, for those a command can lack. */
const NAMED: ReadonlyMap<TargetKind, string> = new Map([
  ['line', 'a line'],
  ['header', 'a file'],
  ['file', 'a file'],
  ['thread', 'a thread'],
  ['draft', 'a draft'],
  ['note', 'an overview note'],
  ['layer', 'a layer'],
  ['block', 'a block'],
  ['term', 'a term'],
  ['box', 'a comment box'],
  ['lines', 'a comment box'],
  ['link', 'a link'],
]);

/** What a row is in each list of them, by its scope. */
const ROWS: ReadonlyMap<string, string> = new Map([
  ['timeline', 'a timeline event'],
  ['queue', 'a queued pull request'],
]);

/**
 * Why `command` can't act on a target that's of none of the kinds it takes: what to go to first,
 * which is what it acts on at a line, or the first it takes. A jump in a code view needs the view.
 */
export function whatItNeeds(command: Command): string {
  const { acts, targets = [], vim, when } = command;
  const [scope = ''] = listOf(when?.scope);
  const on = acts === 'file' || acts === 'thread' ? acts : targets[0];
  const what =
    vim === 'motion' && scope === 'diff'
      ? 'the diff'
      : on === 'row'
        ? ROWS.get(scope)
        : on && NAMED.get(on);
  return what === undefined ? 'Nothing here for that' : `Go to ${what} first`;
}
