// What the reader wrote on a pull request itself that its timeline on screen doesn't show yet: a
// comment from the box at the timeline's end, which the timeline draws as its last row from the
// moment it's sent, and an edit of one of their comments there, whose card shows the new text. Each
// stays until the timeline shows GitHub's copy, which takes its place, so the text never leaves
// the screen and never goes back to what it was, and once it has, it never comes back. Each
// view's, in the window's memory, until its tab closes.

import { tabState } from '../../tab/window/shared.ts';
import type { DraftPlaceRow, Sending } from '../contract.ts';

/**
 * What the timeline on screen held as a comment on the pull request itself was sent, which tells
 * GitHub's copy of it from one of the reader's with the same text before: how many of theirs it
 * held with that text, and its newest item's cursor.
 */
export interface SentBefore {
  readonly had: number;
  readonly after: string | undefined;
}

/** A comment on a pull request itself, or an edit of one, sent from the window. */
export interface OnPull {
  /** What tells it from the others: its box's id. */
  readonly key: string;
  /** The comment an edit is of, by its node ID; nothing for a new comment. */
  readonly comment: string | undefined;
  /** The text sent. */
  readonly text: string;
  /**
   * How it stands: waiting for a file in it to upload (`uploading`), on its way, GitHub's answer
   * still to come (`sending`), looked for after its answer was lost (`checking`), or taken (`sent`).
   */
  readonly state: 'uploading' | 'sending' | 'checking' | 'sent';
  /** When it was sent, by this computer's clock. */
  readonly wentAt: number;
  /** When GitHub took it, by the window's clock. */
  readonly at: number | undefined;
  /** Which of its box's sends it is: each counts one more. */
  readonly send: number;
  /** When it was sent, by GitHub's clock, as main says once it knows: nothing until then. */
  readonly sentAt: number | undefined;
  /**
   * What the timeline on screen held as it was sent, for a comment sent while there was one:
   * nothing for one sent before the timeline was read, or found on its way as Lo started.
   */
  readonly before: SentBefore | undefined;
  /**
   * What GitHub may still have shown of the comment an edit is of as it was saved: what the timeline
   * on screen held, and the reader's edits of it before this one. None for a new comment.
   */
  readonly over: readonly string[];
  /** GitHub's copy of a comment, by its node ID, once GitHub's answer named it. */
  readonly copy: string | undefined;
  /** When GitHub answered an edit, by GitHub's clock, once it did. */
  readonly editedAt: number | undefined;
}

/** Each view's comments and edits on its pull request that its timeline doesn't show yet. */
export const onPull = tabState<readonly OnPull[]>(() => []);

/**
 * Which send of its box each of a view's entries the timeline showed, or let go, was, by its key:
 * what its box says after of that send, as that GitHub took it, brings nothing back.
 */
const settled = tabState<ReadonlyMap<string, number>>(() => new Map());

/** How long one GitHub took waits for the timeline to show it before it's let go. */
export const ON_PULL_KEPT = 5 * 60_000;

/** What a view's timeline on screen holds: nothing of either while it has none. */
export interface OnScreen {
  /** Of the reader's comments with the text `text`, as one is sent. */
  readonly before: (view: string, text: string) => SentBefore | undefined;
  /** The text of comment `comment`. */
  readonly text: (view: string, comment: string) => string | undefined;
}

/** What reads the timeline on screen as a comment is sent or edited, once the timeline says. */
let onScreen: OnScreen | undefined;

/** Has `read` say what each view's timeline on screen holds, or nothing. */
export function readOnScreenWith(read: OnScreen | undefined): void {
  onScreen = read;
}

/** What view `view`'s timeline on screen holds now of the reader's comments with text `text`. */
export function beforeOnPull(view: string, text: string): SentBefore | undefined {
  return onScreen?.before(view, text);
}

/**
 * What GitHub may still show of view `view`'s comment `comment` as an edit of it is saved: what the
 * timeline on screen holds, and the reader's edits of it that it doesn't show yet.
 */
export function textsOnPull(view: string, comment: string): string[] {
  const shown = onScreen?.text(view, comment);
  const edits = onPull.get(view).flatMap((each) => (each.comment === comment ? [each.text] : []));
  return shown === undefined ? edits : [shown, ...edits];
}

/** The comment an edit at `place` is of, when it's of a comment on the pull request itself. */
function editOf(place: DraftPlaceRow): string | undefined {
  return place.kind === 'edit' && place.thread === null ? place.comment : undefined;
}

/** Whether a box at `place` writes on the pull request itself: its own comment, or an edit there. */
export function writesOnPull(place: DraftPlaceRow): boolean {
  return place.kind === 'conversation' || editOf(place) !== undefined;
}

/** How a box's comment stands, as `onPull` keeps it, from what the box says of it. */
export interface BoxSend {
  readonly key: string;
  readonly view: string;
  readonly place: DraftPlaceRow;
  readonly text: string;
  /** Its text is held as it's sent, looked for or waits for its card. */
  readonly held: boolean;
  /** Held, it waits for a file in it to upload. */
  readonly uploading: boolean;
  /** GitHub took it. */
  readonly landing: boolean;
  readonly sending: Sending | null;
  /** Which of the box's sends it is. */
  readonly send: number;
  /** When it was sent, by this computer's clock. */
  readonly wentAt: number;
  /** When it was sent, by GitHub's clock, once main says. */
  readonly sentAt: number | undefined;
  /** What the timeline on screen held as it was sent, when it was sent here with one on screen. */
  readonly before: SentBefore | undefined;
  /** What GitHub may still have shown of the comment its edit is of as it was saved. */
  readonly over: readonly string[];
  /** GitHub's copy of its comment, by its node ID, as GitHub's answer named it. */
  readonly copy: string | undefined;
  /** When GitHub answered its edit, by GitHub's clock. */
  readonly editedAt: number | undefined;
}

/**
 * How a comment on its way stands: a file in it still uploads, GitHub's answer is still to come, or
 * that was lost, and it's looked for.
 */
export function standing({
  uploading,
  sending,
}: Pick<BoxSend, 'uploading' | 'sending'>): 'uploading' | 'sending' | 'checking' {
  if (uploading) return 'uploading';
  return sending === 'checking' ? 'checking' : 'sending';
}

/**
 * `before` once a box writing on the pull request itself says how its comment stands, at `now`: on
 * its way or looked for, it's there, with its text; taken, it stays until the timeline shows it;
 * neither, as when the send failed or its answer was lost, it goes, and the box has its text again.
 * One whose place left the pull request before GitHub took it, as a code block's comment's can
 * while its send waits for where its lines go, goes too.
 */
export function noted(before: readonly OnPull[], box: BoxSend, now: number): readonly OnPull[] {
  const at = before.findIndex((each) => each.key === box.key);
  const was = at === -1 ? undefined : before[at];
  if (!writesOnPull(box.place)) {
    return was === undefined || was.state === 'sent' ? before : before.filter((_, i) => i !== at);
  }
  if (was?.state === 'sent') {
    // Taken, it stays as it is, but for what GitHub's answer says of it, which may come after.
    const copy = was.copy ?? box.copy;
    const editedAt = was.editedAt ?? box.editedAt;
    if (copy === was.copy && editedAt === was.editedAt) return before;
    return before.map((each, i) => (i === at ? { ...was, copy, editedAt } : each));
  }
  const comment = editOf(box.place);
  const { key, text, landing, send, wentAt, sentAt, before: held, over, copy, editedAt } = box;
  const next: OnPull | undefined = box.held
    ? {
        key,
        comment,
        text,
        state: landing ? 'sent' : standing(box),
        at: landing ? now : undefined,
        send,
        wentAt,
        sentAt,
        before: held,
        over,
        copy,
        editedAt,
      }
    : undefined;
  if (next === undefined) return was === undefined ? before : before.filter((_, i) => i !== at);
  if (
    was !== undefined &&
    was.state === next.state &&
    was.text === next.text &&
    was.send === next.send &&
    was.wentAt === next.wentAt &&
    was.sentAt === next.sentAt &&
    was.copy === next.copy &&
    was.editedAt === next.editedAt
  ) {
    return before;
  }
  return at === -1 ? [...before, next] : before.map((each, i) => (i === at ? next : each));
}

/**
 * Notes how the comment of a box writing on view `view`'s pull request itself stands. One GitHub
 * took is let go once it has waited `ON_PULL_KEPT` for the timeline to show it. One the timeline
 * showed, or let go, is done: what its box says of it after, as that it was taken, adds nothing.
 */
export function noteOnPull(box: BoxSend): void {
  if (settled.get(box.view).get(box.key) === box.send) return;
  const before = onPull.get(box.view);
  const after = noted(before, box, Date.now());
  if (after === before) return;
  onPull.set(box.view, after);
  const sent = after.find((each) => each.key === box.key && each.state === 'sent');
  if (sent && !before.some((each) => each.key === box.key && each.state === 'sent')) {
    setTimeout(() => settleOnPull(box.view, new Set([box.key])), ON_PULL_KEPT);
  }
}

/**
 * The timeline on screen shows what `keys` sent on view `view`'s pull request, or let them go: they
 * never come back.
 */
export function settleOnPull(view: string, keys: ReadonlySet<string>): void {
  const going = onPull.get(view).filter((each) => keys.has(each.key));
  if (going.length === 0) return;
  settled.update(view, (done) => {
    const next = new Map(done);
    for (const each of going) next.set(each.key, each.send);
    return next;
  });
  onPull.update(view, (before) => before.filter((each) => !keys.has(each.key)));
}
