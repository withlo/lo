// Writing comments in a view's diff, worked out: where a comment on the cursor's line, the lines
// `v` selected or a file goes, as GitHub takes it and as main keeps its draft; where one on an
// overview's code block goes; where a draft's box goes in the diff as drawn, a reply's or an
// edit's in its thread, or whether it's one the timeline draws, as the pull request's own box and
// an edit of your comment on it are; and what a box's frame says of where it is and how sending it
// stands, and why a change to a thread, or to a comment, wasn't made.

import { CommentableLines, Line, type LineRef, lineRefText, Lines, type Screen } from '@lo/review';
import { clock } from '@lo/ui';
import type { HeaderTarget, LineTarget } from '@lo/ui/commands';
import type { OnFile, Place, Span } from '@lo/ui/code';

import type { DrawnDiff, ThreadedFile } from '../../diff/window/shared.ts';
import type { CommentOnHead, FileWhy } from '../../overview/window/shared.ts';
import {
  type ActRefusal,
  type Commentable,
  type CommentLinesRow,
  type ConversationPlaceRow,
  type DraftPlaceRow,
  type HunkRow,
  QUIT,
  type SendRefusal,
  type Sending,
  type ThreadPlaceRow,
  type ThreadRow,
} from '../contract.ts';

/**
 * The path GitHub names file `file` by in a comment: the head's, or the base's for a file the pull
 * request deletes.
 */
export function githubPath(file: ThreadedFile): string | undefined {
  return file.path ?? file.old ?? undefined;
}

/** A hunk of a file's patch, as `CommentableLines` reads it. */
type Hunk = Parameters<typeof CommentableLines.inDiff>[1][number];
type HunkLine = Hunk['lines'][number];

const kinds: Readonly<Record<string, HunkLine['kind']>> = {
  ' ': 'unchanged',
  '-': 'deleted',
  '+': 'added',
};

/** A file's hunks as `@lo/review` reads them, from the rows main sent. */
export function hunksOf(rows: readonly HunkRow[]): Hunk[] {
  return rows.map((row) => {
    const lines = row.kinds.split('').map((kind): HunkLine => ({ kind: kinds[kind]!, text: '' }));
    const old = lines.filter((line) => line.kind !== 'added').length;
    const added = lines.filter((line) => line.kind !== 'deleted').length;
    return {
      old: { start: row.old, end: row.old + old },
      new: { start: row.new, end: row.new + added },
      lines,
    };
  });
}

/**
 * Which comments a file shown on `screen` takes, as main read its patch: none where main couldn't
 * read it, which leaves a comment on the file only.
 */
export function commentableOn(
  screen: Screen,
  commentable: Commentable,
): CommentableLines | undefined {
  switch (commentable.kind) {
    case 'diff':
      return CommentableLines.inDiff(screen, hunksOf(commentable.hunks));
    case 'notInDiff':
      return CommentableLines.notInDiff();
    case 'unknown':
      return undefined;
    default:
      commentable satisfies never;
      return undefined;
  }
}

/** A side of a diff as GitHub names it. */
function githubSide(side: 'old' | 'new'): 'LEFT' | 'RIGHT' {
  return side === 'new' ? 'RIGHT' : 'LEFT';
}

/**
 * The lines a comment on `at`, the cursor's line or the lines `v` selected, goes on, as GitHub
 * takes it: nothing where it takes none, as outside the pull request's diff. An unchanged line
 * picked in the older column goes on the newer, as `CommentableLines` says.
 */
export function linesAt(
  commentable: CommentableLines | undefined,
  at: Place | Span,
): Lines | undefined {
  if (!commentable) return undefined;
  const side = githubSide(at.side);
  if ('line' in at) return commentable.line(Line.of(side, at.line));
  const range = commentable.range(Line.of(side, at.from), Line.of(side, at.to));
  return range.kind === 'lines' ? range.lines : undefined;
}

/** Whether a comment goes on `lines` themselves, as GitHub takes it. */
export function takesLines(commentable: CommentableLines, lines: CommentLinesRow): boolean {
  const start = lines.start ?? lines.end;
  const range = commentable.range(
    Line.of(start.side, start.number),
    Line.of(lines.end.side, lines.end.number),
  );
  return range.kind === 'lines' && linesKey(linesRow(range.lines)) === linesKey(lines);
}

function lineRow(line: Line): CommentLinesRow['end'] {
  return { side: line.side, number: line.number };
}

function linesRow(lines: Lines): CommentLinesRow {
  return { start: lines.start ? lineRow(lines.start) : null, end: lineRow(lines.end) };
}

/** Lines as a key: the same for the same lines, however their object was made. */
function linesKey({ start, end }: CommentLinesRow): string {
  return `${lineKey(start)} ${lineKey(end)}`;
}

/**
 * The place main keeps the draft of a comment by: on `lines` of `file`, or on the file without
 * them, at `head`, the head the diff's newer column shows.
 */
export function placeOf(head: string, path: string, lines: Lines | undefined): ThreadPlaceRow {
  return {
    kind: 'thread',
    commit: head.toLowerCase(),
    path,
    lines: lines ? linesRow(lines) : null,
  };
}

/** A line of a draft's place, for its key. */
function lineKey(each: CommentLinesRow['end'] | null): string {
  return each ? `${each.side}${each.number}` : '';
}

/** The place of the comment box on the pull request itself: one a pull request. */
export const ON_PULL: ConversationPlaceRow = { kind: 'conversation' };

/**
 * Whether a draft's box, unless it opens under a code block it was written on, is drawn in the
 * timeline, not the diff: the pull request's own box, and an edit of your comment on the pull
 * request itself, which is in no thread.
 */
export function inTimeline(place: DraftPlaceRow): boolean {
  return place.kind === 'conversation' || (place.kind === 'edit' && place.thread === null);
}

/** A key for a draft's place: the same for the same place, however its object was made. */
export function placeKey(place: DraftPlaceRow): string {
  switch (place.kind) {
    case 'thread': {
      const { commit, path, lines } = place;
      return JSON.stringify([
        place.kind,
        commit.toLowerCase(),
        path,
        lines && lineKey(lines.start),
        lines && lineKey(lines.end),
        place.nth,
      ]);
    }
    case 'reply':
      return JSON.stringify([place.kind, place.thread, place.nth]);
    case 'conversation':
      return JSON.stringify([place.kind, place.nth]);
    case 'edit':
      return JSON.stringify([place.kind, place.thread, place.comment]);
    default:
      throw new Error(`a draft’s place Lo doesn’t know: ${JSON.stringify(place satisfies never)}`);
  }
}

/**
 * Where a draft's box goes in a diff as drawn: under the last of its lines, or under its file's
 * header, or, for a reply or an edit, in its thread, when the diff places it (`placed`). Nowhere
 * when the diff shows another head than the one it was written at, or not its file, or, for one on
 * the older side, another commit than the base there, as between revisions; nor for a box the
 * timeline draws.
 */
export function boxAt(
  drawn: DrawnDiff,
  screen: Screen,
  place: DraftPlaceRow,
  placed: (thread: string) => boolean = () => false,
): { at: Place | Span | OnFile | { thread: string } } | undefined {
  // The pull request's own box isn't in the diff, nor an edit of a comment on it.
  if (place.kind === 'conversation') return undefined;
  if (place.kind !== 'thread') {
    const { thread } = place;
    return thread !== null && placed(thread) ? { at: { thread } } : undefined;
  }
  if (place.commit.toLowerCase() !== drawn.at.toLowerCase()) return undefined;
  const file = drawn.files.find((each) => githubPath(each) === place.path);
  if (!file) return undefined;
  if (!place.lines) return { at: { file: file.id } };
  const { start, end } = place.lines;
  const left = start?.side === 'LEFT' || end.side === 'LEFT';
  if (left && (file.since || screen.left.kind !== 'base')) return undefined;
  const side = end.side === 'RIGHT' ? 'new' : 'old';
  if (start && start.side === end.side) {
    return { at: { file: file.id, side, from: start.number, to: end.number } };
  }
  return { at: { file: file.id, side, line: end.number } };
}

/**
 * What a box's comment is on, as its head says: its line reference, or "Pull request", "Reply",
 * "Edit".
 */
export function whereText(place: DraftPlaceRow): string {
  if (place.kind === 'conversation') return 'Pull request';
  if (place.kind === 'reply') return 'Reply';
  if (place.kind === 'edit') return 'Edit';
  return lineRefText({ lines: place.lines });
}

/** The file's name in `path`, without its folders. */
export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** The lines thread `row` is on, as a line reference has them: `null` for one on a file. */
export function threadLines(row: ThreadRow): LineRef['lines'] {
  const end = row.line ?? row.originalLine;
  if (row.subject === 'FILE') return null;
  if (end === null) return undefined;
  const start = row.line === null ? row.originalStartLine : row.startLine;
  const side = row.side === 'LEFT' ? 'LEFT' : 'RIGHT';
  const startSide = row.startSide === 'LEFT' ? 'LEFT' : side;
  return {
    start: start === null ? null : { side: startSide, number: start },
    end: { side, number: end },
  };
}

/** Where thread `row` is, "retry.ts · line 41", with `revision` where that's to be said: "· r1". */
export function threadWhere(row: ThreadRow, revision?: string): string {
  const lines = threadLines(row);
  const name = baseName(row.path);
  return lines === undefined ? name : `${name} · ${lineRefText({ lines, revision }, true)}`;
}

/**
 * What the commands that comment act on, from `target`: the lines selected that a right-click was
 * inside, where it gives them, else what it's on.
 */
export function commentedOn(target: LineTarget | HeaderTarget): LineTarget | HeaderTarget {
  return target.kind === 'line' && target.selected ? { kind: 'line', at: target.selected } : target;
}

/**
 * What Comment's row in the right-click menu of lines selected says: "Comment on lines 35–38", in
 * `where`, the words a box on them would say, or where GitHub takes no comment on them, or main
 * hasn't said, the lines as they're selected.
 */
export function commentOnText(span: Span, where: string | undefined): string {
  const side = githubSide(span.side);
  const lines =
    where ??
    lineRefText({ lines: { start: Line.of(side, span.from), end: Line.of(side, span.to) } });
  return `Comment on ${lines.charAt(0).toLowerCase()}${lines.slice(1)}`;
}

/** What a box's note offers to do about what it says. */
export type Offer = 'showLatest' | 'loadNewer' | 'onFile' | 'sendAgain' | 'checkAgain' | 'discard';

/**
 * The words on an offer's button. Sending again is "Try again" in the box's menu, under a title
 * that says what wasn't sent; the note has no button for it, since the foot's own send it.
 */
export const offerLabels: Readonly<Record<Offer, string>> = {
  showLatest: 'Show latest',
  loadNewer: 'Show latest',
  onFile: 'Comment on file',
  sendAgain: 'Try again',
  checkAgain: 'Check again',
  discard: 'Discard draft',
};

/** A note in a box's frame, before it's drawn. */
export interface BoxNote {
  readonly key: string;
  /** `danger` once a send failed; `warning` while nobody knows whether it went, or it's refused. */
  readonly tone: 'info' | 'warning' | 'danger';
  readonly icon?: 'clock' | 'blocked' | undefined;
  /** What wasn't done, for a send that failed: `text` is then why. */
  readonly title?: string | undefined;
  readonly text: string;
  readonly offers?: readonly Offer[] | undefined;
  /** It offers "Attach files…", as the box's foot does: a file's, which didn't attach. */
  readonly attach?: boolean | undefined;
  /** What came back, as it came, behind Details: GitHub's own words, a read's error. */
  readonly details?: string | undefined;
}

/** A refusal's note: under a title, it says a send failed, in the tone a `Problem` has. */
function note(text: string, offers?: readonly Offer[], title?: string): BoxNote {
  return title === undefined
    ? { key: 'refusal', tone: 'warning', icon: 'blocked', text, offers }
    : { key: 'refusal', tone: 'danger', title, text, offers };
}

/** What a box's note is titled once its text, a comment or an edit, wasn't sent. */
const COULDNT: Readonly<Record<'comment' | 'edit', string>> = {
  comment: 'Couldn’t send the comment',
  edit: 'Couldn’t save the comment',
};

/**
 * What says a comment, or an edit, wasn't sent: "Couldn’t send the comment". Of `count` of them, an
 * edit counted as a comment: "Couldn’t send 2 comments".
 */
export function couldnt(doing: 'comment' | 'edit', count = 1): string {
  return count === 1 ? COULDNT[doing] : `Couldn’t send ${count} comments`;
}

/** What a box's note is titled while nobody knows whether GitHub took its text. */
const NOT_CONFIRMED: Readonly<Record<'comment' | 'edit', string>> = {
  comment: 'Comment not confirmed',
  edit: 'Edit not confirmed',
};

/** Why a send failed, or isn't confirmed, when GitHub's answer never came. */
const NO_ANSWER = 'GitHub didn’t respond.';

/** Why nothing was sent, when Lo couldn't read whether a pending review would take the comment. */
const NO_PENDING_READ = 'Couldn’t check for a pending review.';

/** Why an edit whose draft lost the text it started from can't be saved: it can only be discarded. */
const NO_BASE = 'The comment’s earlier text is missing.';

/**
 * Why a box's buttons don't send while nobody knows whether its text is on GitHub already: sending
 * it then could post it twice, so "Check again" comes first.
 */
export const CHECK_FIRST = 'Check again first';

/**
 * Why a box's text, or a change to a thread, wasn't sent; or, as Lo finds while it's written, why it
 * can't be: `unchanged`, the revision doesn't change its file, so GitHub takes no comment there; or
 * `lines`, the lines it was to go on, chosen just before it was sent, can't be its, and `why`.
 */
export type Refusal =
  | SendRefusal
  | ActRefusal
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'elsewhere' }
  | { readonly kind: 'notAttached' }
  | { readonly kind: 'lines'; readonly why: string };

/** What was being done: a comment written, an edit saved, or a change to a thread. */
export type Doing = 'comment' | 'edit' | 'resolve' | 'unresolve' | 'delete';

/** What refuses another change while one is on its way, saying what that is. */
export const AT_WORK: Readonly<Record<Doing, string>> = {
  comment: 'Sending…',
  edit: 'Saving…',
  resolve: 'Resolving…',
  unresolve: 'Unresolving…',
  delete: 'Deleting…',
};

/**
 * Why GitHub doesn't let `login` change a comment, by its reasons (`CommentCannotUpdateReason`), as
 * a refusal says it.
 */
const CANNOT: Readonly<Record<string, (login: string) => string>> = {
  ARCHIVED: () => 'This repo is archived',
  LOCKED: () => 'This pull request is locked',
  INSUFFICIENT_ACCESS: (login) => `${login} doesn’t have permission`,
  VERIFIED_EMAIL_REQUIRED: (login) => `${login}’s email address isn’t verified`,
  LOGIN_REQUIRED: (login) => `${login} is signed out`,
  MAINTENANCE: () => 'GitHub is under maintenance',
};

/** Who a refusal names where it doesn't know the account: the one the view writes as. */
const ACCOUNT = 'This account';

/**
 * Why a change to a thread, or to one of your comments, wasn't made, as a refusal says it: a line
 * with no full stop, the fact or what to do first. `login` is the account the view writes as. The
 * refusals of a comment written are its box's (`refusalNote`).
 */
export function actText(refusal: ActRefusal, doing: Doing, login = ACCOUNT): string {
  switch (refusal.kind) {
    case 'theirs':
      return 'This comment isn’t yours';
    case 'notAllowed': {
      const why = refusal.reasons.map((reason) => CANNOT[reason]).find((each) => each);
      if (why) return why(login);
      return `${login} can’t ${doing === 'delete' ? 'delete' : 'edit'} this comment`;
    }
    case 'cantResolve':
      return `${login} can’t ${refusal.resolved ? 'resolve' : 'unresolve'} this thread`;
    case 'changed':
      return 'This comment was edited elsewhere';
    case 'posted':
      return 'It was posted with your review';
    case 'replied':
      return 'It has a reply now';
    case 'alone':
      return 'The rest of its thread was deleted';
    case 'gone':
      return doing === 'resolve' || doing === 'unresolve'
        ? 'That thread was deleted elsewhere'
        : 'That comment was deleted elsewhere';
    case 'busy':
      return AT_WORK[doing];
    case 'noBase':
      return NO_BASE.slice(0, -1);
    case 'quit':
      return QUIT;
    case 'paused':
      // Said later than it was refused, as after a restart, it may have been reset since.
      return refusal.until > Date.now()
        ? `GitHub’s rate limit resets at ${clock(refusal.until)}`
        : 'GitHub’s rate limit was reached';
    case 'signIn':
      return SIGN_IN;
    case 'run':
      return IN_A_LAYER;
    case 'github':
      return refusal.message;
    default:
      refusal satisfies never;
      return 'GitHub returned an error';
  }
}

/**
 * The same, as the line under what wasn't done, on a card or in a toast that says it of `count`: a
 * sentence, with its full stop.
 */
export function actReason(refusal: ActRefusal, doing: Doing, login?: string, count = 1): string {
  if (refusal.kind === 'busy') return 'Another change to it is on its way.';
  if (refusal.kind === 'quit' && count > 1) return 'They weren’t sent before Lo quit.';
  const why = actText(refusal, doing, login);
  return /[.…!?]$/u.test(why) ? why : `${why}.`;
}

/**
 * What a box says of why its text, a comment or an edit, wasn't sent, and what it offers to do:
 * `newStart`, whether the diff can start where its base branch has it start now, where a draft goes
 * to its line.
 */
export function refusalNote(
  refusal: Refusal,
  doing: 'comment' | 'edit' = 'comment',
  login?: string,
  newStart = false,
): BoxNote {
  switch (refusal.kind) {
    case 'notLatest':
      return note('This revision is out of date.', ['showLatest'], COULDNT[doing]);
    case 'headMoved':
      return note('This revision is out of date.', ['loadNewer'], COULDNT[doing]);
    case 'baseChanged':
      return note(
        refusal.gone
          ? 'The base branch changed, and this line is gone.'
          : 'The base branch changed, so this may be another line.',
        [newStart && !refusal.gone ? 'loadNewer' : 'onFile'],
        COULDNT[doing],
      );
    case 'notInDiff':
      return note(`${NOT_IN_DIFF}.`, ['onFile']);
    case 'unchanged':
      return note(`${UNCHANGED_FILE}.`);
    // The head says where it goes now, and why.
    case 'elsewhere':
      return note('Where it goes has changed.', undefined, COULDNT[doing]);
    // Which file, and why, its own note says.
    case 'notAttached':
      return note('A file didn’t attach.', undefined, COULDNT[doing]);
    case 'lines':
      return note(`${refusal.why}.`, undefined, COULDNT[doing]);
    case 'paused':
      return note(
        `GitHub’s rate limit resets at ${clock(refusal.until)}.`,
        undefined,
        COULDNT[doing],
      );
    // Nothing was sent, so sending it again is safe.
    case 'pendingUnknown':
      return note(NO_PENDING_READ, ['sendAgain'], COULDNT[doing]);
    // Sent before, and nobody knows whether it posted: only a look says whether it can go again.
    case 'unconfirmed':
      return unconfirmed(doing);
    case 'signIn':
      return note(SIGN_IN);
    case 'run':
      return note(IN_A_LAYER);
    case 'github':
      return note(refusal.message, undefined, COULDNT[doing]);
    // An edit's: it's kept, and once it's discarded, an edit starts from GitHub's text.
    case 'changed':
      return note('It was edited elsewhere.', ['discard'], COULDNT.edit);
    case 'gone':
      return note('It was deleted elsewhere.', ['discard'], COULDNT.edit);
    case 'noBase':
      return note(NO_BASE, ['discard'], COULDNT.edit);
    case 'theirs':
    case 'notAllowed':
    case 'cantResolve':
    case 'posted':
    case 'replied':
    case 'alone':
    case 'busy':
    case 'quit':
      return note(actText(refusal, doing, login));
    default:
      refusal satisfies never;
      return note('GitHub returned an error.', undefined, COULDNT[doing]);
  }
}

/**
 * What a box says while nobody knows whether GitHub took its text: it offers to look. Of `count` of
 * them, an edit counted as a comment: "2 comments not confirmed".
 */
export function unconfirmed(doing: 'comment' | 'edit', count = 1): BoxNote {
  return {
    key: 'sending',
    tone: 'warning',
    title: count === 1 ? NOT_CONFIRMED[doing] : `${count} comments not confirmed`,
    text: NO_ANSWER,
    offers: ['checkAgain'],
  };
}

/**
 * What a box says of how sending its text stands, once it's the open box again: an edit's, `edit`.
 * While the text is on its way, or Lo is looking whether it went, the box is the comment's card,
 * which says so itself. Known not to have gone, it offers to send it again; not known, only to look
 * again, since sending it then could post it twice.
 */
export function sendingNote(sending: Sending | null, edit = false): BoxNote | undefined {
  const doing = edit ? 'edit' : 'comment';
  switch (sending) {
    case null:
    case 'waiting':
    case 'sending':
    case 'checking':
      return undefined;
    case 'notPosted':
      return {
        key: 'sending',
        tone: 'danger',
        title: COULDNT[doing],
        text: NO_ANSWER,
        offers: ['sendAgain'],
      };
    case 'unknown':
      return unconfirmed(doing);
    case 'changed':
      return note('It was edited elsewhere.', ['discard'], COULDNT.edit);
    case 'gone':
      return note('It was deleted elsewhere.', ['discard'], COULDNT.edit);
    default:
      sending satisfies never;
      return undefined;
  }
}

/**
 * What a box's notes say, in order: a refusal, then how sending stands. `newStart` is as
 * {@link refusalNote} takes it.
 */
export function notesOf(
  state: {
    readonly place?: DraftPlaceRow | undefined;
    readonly refusal: Refusal | undefined;
    readonly sending: Sending | null;
  },
  newStart = false,
): BoxNote[] {
  const { place, refusal, sending } = state;
  const edit = place?.kind === 'edit';
  const notes = [
    refusal && refusalNote(refusal, edit ? 'edit' : 'comment', undefined, newStart),
    sendingNote(sending, edit),
  ].filter((each) => each !== undefined);
  // One note for one thing: a refusal that says what the standing does is said once.
  return notes.filter((each, at) => notes.findIndex((other) => other.key === each.key) === at);
}

/**
 * What a sent comment's card says while GitHub hasn't answered for it: an edit's, `edit`; `after` a
 * review that waits, as it goes once that has.
 */
export function sentLabel(
  { sending, uploading }: { readonly sending: Sending | null; readonly uploading: boolean },
  edit: boolean,
  after = false,
): string {
  if (uploading) return 'Uploading…';
  if (sending === 'checking') return 'Checking…';
  if (after) return 'After your review';
  return edit ? 'Saving…' : 'Sending…';
}

/** What a box's notes offer to do now, in their order. */
export function offersOf(...given: Parameters<typeof notesOf>): Offer[] {
  return notesOf(...given).flatMap((each) => each.offers ?? []);
}

/** Why a thread takes no reply from `login`, the account the view writes as. */
export function noReply(login = ACCOUNT): string {
  return `${login} can’t reply to this thread`;
}

/** Why a line refuses a comment, after `c` on it: `⏎` comments on the file instead. */
export const NOT_IN_DIFF = 'Those lines aren’t in the diff';

/** Why GitHub takes no comment on a file in the revision on screen. */
export const UNCHANGED_FILE = 'This revision doesn’t change this file';

/** Why a line refuses a comment where Lo couldn't read its file's patch. */
export const NO_LINES = 'Couldn’t check which lines take comments';

/** Why a thread the diff on screen doesn't have can't be written in there. */
export const NOT_HERE = 'This thread isn’t in this diff';

/** Why nothing is sent from a box whose thread the diff has yet to show. */
export const NOT_THERE_YET = 'The thread isn’t on screen yet';

/** Why a view acting as nobody can't write. */
export const SIGN_IN = 'Sign in to comment';

/** Why a run of a stack's layers can't take a comment. */
export const IN_A_LAYER = 'Show a single layer to comment';

/** Why a box with no text can't send. */
export const BLANK = 'Write a comment first';

/** Why a box with no text has no draft to discard. */
export const NOTHING_TO_DISCARD = 'Nothing to discard';

/** Why "Undo discard" does nothing once the draft discarded is back, or its time is up. */
export const NOTHING_TO_UNDO = 'Nothing to undo';

/** What the toast says of a draft just discarded, and what its button brings it back with. */
export const DISCARDED = 'Discarded draft';
export const UNDO = 'Undo';

/** What the note says as a tab closes with drafts of pull request `number` in it: "Saved draft on #41". */
export function savedOn(number: number, drafts: number): string {
  return `Saved ${drafts === 1 ? 'draft' : `${drafts} drafts`} on #${number}`;
}

/** What it says instead where main couldn't save one: "Couldn’t save the draft on #41". */
export function couldntSaveOn(number: number): string {
  return `Couldn’t save the draft on #${number}`;
}

/** Why a comment sent as its tab closed didn't go. */
export const CLOSED_FIRST = 'Its tab closed first.';

/** Why one that waited for its file as its window went didn't go. */
export const STILL_UPLOADING = 'A file was still uploading.';

/** What a note's button opens a draft's closed tab again with, and the draft in it. */
export const OPEN_DRAFT = 'Open draft';

/** Why a suggestion can't go on the older side. */
export const NEW_SIDE_ONLY = 'New side only';

/**
 * How a new comment's lines change while its box is open, as its lines button's menu and its keys
 * name them: a line added above its first or below its last, or its first or last taken off.
 */
export type LinesChange = 'lineAbove' | 'dropFirst' | 'lineBelow' | 'dropLast';

/** Why a comment's lines can't take a line above, or below. */
export const NO_LINE_ABOVE = 'No line above takes a comment';
export const NO_LINE_BELOW = 'No line below takes a comment';

/** Why a comment's lines can't lose their first or last. */
export const ONE_LINE = 'The comment is on one line';

/** Why a comment's lines stayed as they were, where the diff doesn't draw the new ones, or went. */
export const UNMOVED = 'Couldn’t change the comment’s lines';

/** Why a comment can't go on lines another draft is on: "A draft is already on lines 35–38". */
export function draftOn(lines: Lines): string {
  return `A draft is already on ${lineRefText({ lines }, true)}`;
}

/**
 * Why a box on a code block went back from lines `lines` it was moved to: Lo couldn't work out
 * where a comment on them goes at `now`, the head in view, as that failed, or as another head came
 * into view first. "Couldn’t follow lines 5–6 to r2"
 */
export function notFollowed(lines: Lines, now: string | undefined): string {
  const words = lineRefText({ lines }, true);
  return now === undefined ? `Couldn’t follow ${words}` : `Couldn’t follow ${words} to ${now}`;
}

/**
 * Why a comment can't go on `place`, which another draft is on: its lines, as {@link draftOn} says,
 * or its file, or the pull request.
 */
export function draftOnPlace(place: DraftPlaceRow): string {
  if (place.kind === 'thread' && place.lines !== null) {
    return `A draft is already on ${lineRefText({ lines: place.lines }, true)}`;
  }
  return place.kind === 'thread'
    ? 'A draft is already on this file'
    : 'A draft is already on this pull request';
}

/** Lines of a code block a comment is written on, on one side, as its draft's home has them. */
export interface BlockSpan {
  readonly side: 'old' | 'new';
  readonly from: number;
  readonly to: number;
}

/** Code block lines `at`, as their words name them: "Lines 3–5", "Line 8, removed". */
export function linesOfBlock({ side, from, to }: BlockSpan): Lines {
  const github = githubSide(side);
  return Lines.range(Line.of(github, from), Line.of(github, to));
}

/**
 * The lines of a code block a comment on `at` goes on once they change `how`, within `shown`, the
 * lines the block shows on their side, in order, or why they can't: as in the diff, a line added
 * is the next one that way, and a line taken off leaves the next as the end, never past the other.
 * Rows of the other side between them aren't in them.
 */
export function changedOnBlock(
  shown: readonly number[],
  at: BlockSpan,
  how: LinesChange,
): BlockSpan | string {
  const { side, from, to } = at;
  const above = (line: number) => shown.findLast((each) => each < line);
  const below = (line: number) => shown.find((each) => each > line);
  switch (how) {
    case 'lineAbove': {
      const line = above(from);
      return line === undefined ? NO_LINE_ABOVE : { side, from: line, to };
    }
    case 'lineBelow': {
      const line = below(to);
      return line === undefined ? NO_LINE_BELOW : { side, from, to: line };
    }
    case 'dropFirst':
      return from === to ? ONE_LINE : { side, from: Math.min(below(from) ?? to, to), to };
    case 'dropLast':
      return from === to ? ONE_LINE : { side, from, to: Math.max(above(to) ?? from, from) };
    default:
      throw new Error(`a change of lines Lo doesn’t know: ${String(how satisfies never)}`);
  }
}

/**
 * The lines a comment on `lines` goes on once they change `how`, as GitHub takes them, or why they
 * can't: the end that moves goes to the next line that way that takes a comment, over the lines
 * between hunks if they're between, as {@link CommentableLines.moveEnd} says. A line taken off
 * never takes the end past the other: at most the range is one line.
 */
export function changedLines(
  takes: CommentableLines | undefined,
  lines: Lines,
  how: LinesChange,
): Lines | string {
  switch (how) {
    case 'lineAbove':
      return takes?.moveEnd(lines, 'first', -1) ?? NO_LINE_ABOVE;
    case 'lineBelow':
      return takes?.moveEnd(lines, 'last', 1) ?? NO_LINE_BELOW;
    case 'dropFirst':
      if (lines.start === undefined) return ONE_LINE;
      return takes?.moveEnd(lines, 'first', 1) ?? ONE_LINE;
    case 'dropLast':
      if (lines.start === undefined) return ONE_LINE;
      return takes?.moveEnd(lines, 'last', -1) ?? ONE_LINE;
    default:
      throw new Error(`a change of lines Lo doesn’t know: ${String(how satisfies never)}`);
  }
}

/**
 * Why a comment on a code block's lines goes on their file: GitHub takes line comments only on
 * lines in its diff (`notInDiff`); Lo couldn't read which lines it takes (`noLines`); the lines
 * `changed` since the overview's commit; they're on the `older` side, which Lo doesn't map past
 * that commit; Lo can't tell where they are at the head (`unknown`); or the pull request deletes
 * the file (`deleted`), which GitHub still takes a comment on.
 */
export type OnFileWhy = 'notInDiff' | 'noLines' | FileWhy | 'deleted';

/**
 * Why a comment on a code block's lines goes on the pull request itself: the pull request leaves
 * their file alone (`untouched`), or the file is gone at the head, and GitHub takes no comment on it
 * (`gone`).
 */
export type OnPullWhy = 'untouched' | 'gone';

/** Why a comment on a code block's lines goes elsewhere than those lines, as main keeps it. */
export type BlockWhy = OnFileWhy | OnPullWhy;

/** Why a comment goes where `goes` says, if that's not the block's lines. */
export function whyOf(goes: BlockComment): BlockWhy | null {
  return goes.kind === 'lines' ? null : goes.why;
}

/**
 * What a comment on a code block's lines goes on: the lines at the head on screen they are, a
 * comment on their file, or one on the pull request itself, each saying why.
 */
export type BlockComment =
  | { readonly kind: 'lines'; readonly lines: Lines }
  | { readonly kind: 'file'; readonly why: OnFileWhy }
  | { readonly kind: 'pull'; readonly why: OnPullWhy };

/**
 * Where a comment on a code block's lines goes, as GitHub takes it, from where they are at the head
 * on screen (`onHead`) and what GitHub takes on their file there (`takes`, none where main couldn't
 * read it): on those lines, where they're there unchanged and GitHub takes a comment on them;
 * otherwise on the file, where the pull request changes or deletes it, or where Lo can't tell;
 * otherwise on the pull request itself, as for a file it leaves alone, or one gone.
 */
export function blockComment(
  onHead: CommentOnHead,
  takes: CommentableLines | undefined,
): BlockComment {
  if (onHead.kind === 'gone') {
    return takes?.takesFileComment()
      ? { kind: 'file', why: 'deleted' }
      : { kind: 'pull', why: 'gone' };
  }
  if (takes && !takes.takesFileComment()) return { kind: 'pull', why: 'untouched' };
  if (onHead.kind === 'file') return { kind: 'file', why: onHead.why };
  const { side, from, to } = onHead;
  const at: Place | Span =
    from === to ? { file: '', side, line: to } : { file: '', side, from, to };
  const lines = linesAt(takes, at);
  if (lines) return { kind: 'lines', lines };
  return { kind: 'file', why: takes ? 'notInDiff' : 'noLines' };
}

/**
 * What the reader calls the revisions a comment on a code block is between: the one the overview
 * describes (`written`) and the head on screen (`now`), as `r1` and `r2`.
 */
export interface BlockRevisions {
  readonly written: string;
  readonly now: string;
}

/**
 * What a box's head says where its place doesn't say it all: what the comment is on, and, under
 * it, why that's not what was picked.
 */
export interface BoxWhere {
  readonly head: string;
  readonly why?: string | undefined;
}

/** What a box on a code block's lines says of a comment on their file, as GitHub refused them. */
export const ON_FILE_NOT_IN_DIFF: BoxWhere = {
  head: 'File',
  why: 'Those lines aren’t in the diff.',
};

/**
 * What a box on a code block's lines says of where its comment, at `place`, goes, when that's not
 * those lines at the overview's commit: their file or the pull request, and `why`; or, with no
 * `why`, the lines at a newer head, "Line 3 · r5". Nothing when its place says it all.
 */
export function blockWhere(
  why: BlockWhy | null,
  place: DraftPlaceRow,
  names: BlockRevisions,
): BoxWhere | undefined {
  if (why === null) {
    const onLines = place.kind === 'thread' && place.lines !== null;
    return !onLines || names.written === names.now
      ? undefined
      : { head: lineRefText({ lines: place.lines, revision: names.now }) };
  }
  return whyWords(why, names);
}

/** What a box on a code block's lines says of a comment on their file or the pull request, and why. */
function whyWords(why: BlockWhy, names: BlockRevisions): BoxWhere {
  switch (why) {
    case 'untouched':
      return { head: 'Pull request', why: 'This pull request doesn’t change this file.' };
    case 'gone':
      return { head: 'Pull request', why: `This file is deleted in ${names.now}.` };
    case 'notInDiff':
      return ON_FILE_NOT_IN_DIFF;
    case 'noLines':
      return { head: 'File', why: 'Couldn’t check which lines take comments.' };
    case 'changed':
      return { head: 'File', why: `These lines changed since ${names.written}.` };
    // Where the lines are at the head isn't known: whether they changed since isn't either.
    case 'unknown':
      return { head: 'File', why: `Couldn’t follow these lines to ${names.now}.` };
    case 'older':
      return { head: 'File', why: `Removed lines can’t be followed to ${names.now}.` };
    case 'deleted':
      return { head: 'File', why: 'This pull request deletes this file.' };
    default:
      why satisfies never;
      throw new Error(`Lo doesn’t know why a comment goes elsewhere: ${String(why)}`);
  }
}

/**
 * What's said once a comment written on a code block is sent, where it won't show under the block:
 * on the pull request, `pull` ("#264"), on the file, or on lines of a newer head than `written`,
 * the overview's commit, in one line. `pending` when it went into your pending review. Nothing when
 * it shows under the block.
 */
export function sentFromBlock(
  place: DraftPlaceRow,
  written: string,
  pending: boolean,
  names: BlockRevisions & { readonly pull: string },
): { readonly title: string; readonly body: string } | undefined {
  if (place.kind === 'conversation') return { title: `Sent comment on ${names.pull}`, body: '' };
  if (place.kind !== 'thread') return undefined;
  if (!place.lines) {
    const name = place.path.slice(place.path.lastIndexOf('/') + 1);
    return {
      title: pending ? `Added comment on ${name} to review` : `Sent comment on ${name}`,
      body: '',
    };
  }
  if (place.commit.toLowerCase() === written.toLowerCase()) return undefined;
  return {
    title: pending ? `Added comment at ${names.now} to review` : `Sent comment at ${names.now}`,
    body: '',
  };
}
