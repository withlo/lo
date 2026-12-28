// What the auto-merge watch says of a push after your approval, in words: its banner's one line, and
// what its button does. Nothing here draws.

import { explain } from '../../../window/explain.ts';
import type { RevisionRow } from '../../revisions/contract.ts';
import type { Watched } from '../contract.ts';

/** A revision's label, "r3", for its head, or nothing when Lo has no revision for it. */
export type Label = (head: string) => string | undefined;

/** Who pushed `head`, as the revisions have it: "mira-chen pushed r3". */
function pushedWords(
  revisions: readonly RevisionRow[] | undefined,
  head: string,
  label: Label,
): string {
  const who = revisions?.find((each) => each.head === head.toLowerCase())?.pusher ?? 'Someone';
  return `${who} pushed ${label(head) ?? head.slice(0, 7)}`;
}

/**
 * The banner the auto-merge watch shows on the pull request's tab, or the toast without one: one
 * line, and its one button, which acts.
 */
export interface WatchedWords {
  readonly tone: 'danger' | 'warn';
  readonly title: string;
  /** The reason, for a failure. */
  readonly detail: string | undefined;
  /** "Show r5", "Turn off auto-merge", or the merge panel, which says how it stands. */
  readonly action: 'show' | 'turnOff' | 'panel';
}

/**
 * What the auto-merge watch says of `watched`, a push after your approval: in the past, with nothing
 * left to turn off, once its pull request is over, as `ended` says.
 */
export function watchedWords(
  watched: Watched,
  ended: 'merged' | 'closed' | undefined,
  revisions: readonly RevisionRow[] | undefined,
  label: Label,
): WatchedWords {
  const pushed = pushedWords(revisions, watched.head, label);
  const is = ended === undefined ? 'is' : 'was';
  switch (watched.kind) {
    case 'turnedOff':
      return {
        tone: 'warn',
        title: `${pushed} after your approval · Auto-merge ${is} off`,
        detail: undefined,
        action: 'show',
      };
    case 'notTurnedOff':
      return {
        tone: 'danger',
        title: `Couldn’t turn off auto-merge${ended === undefined ? '' : ` before it ${ended}`}`,
        detail: `${pushed} after your approval.`,
        action: ended === undefined ? 'turnOff' : 'show',
      };
    case 'cantTell':
      return {
        tone: 'warn',
        title: `${pushed} after your approval · Auto-merge ${is} on`,
        detail: undefined,
        action: ended === undefined ? 'turnOff' : 'show',
      };
    case 'cantWatch':
      return {
        tone: 'warn',
        title: 'Can’t watch auto-merge',
        detail: watched.cause === null ? undefined : explain(watched.cause),
        action: 'panel',
      };
    default:
      watched.kind satisfies never;
      return { tone: 'warn', title: pushed, detail: undefined, action: 'show' };
  }
}
