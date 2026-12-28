// What the reader wrote on the pull request itself that the timeline on screen doesn't show yet,
// as its rows draw it: a comment sent from the box at its end, or a review they submitted, is its
// last row, drawn as its card will be, from the moment it's sent until the timeline shows GitHub's
// copy, which takes its place; an edit of one of their comments shows its new text in that comment's
// card until the timeline has it, or newer. Plain functions, tested alone.

import type { CommentGoing } from '@lo/ui';

import type { OnPull, SentBefore } from '../../comments/window/shared.ts';
import type { SentReview } from '../../review/window/shared.ts';
import type { Timeline } from '../contract.ts';
import { holding, madeSince, pullComment, shows } from './holding.ts';
import type { Person, Row } from './rows.ts';

/**
 * How much earlier than it was sent, by GitHub's clock, GitHub may say a comment was made or
 * edited: its times, and the `Date` its clock is read from, are to the second, and the answer took
 * a while.
 */
export const CLOCK_SLACK = 5_000;

/** What `timeline` holds of account `login`'s comments with the text `text`, as one is sent. */
export function beforeOf(timeline: Timeline, text: string, login: string): SentBefore {
  return { had: holding(timeline, text, login), after: timeline.items.at(-1)?.cursor };
}

/** The key of the row a comment on its way draws as. */
export function sentKey(sent: OnPull): string {
  return `sent:${sent.key}`;
}

/**
 * Whether `timeline` shows `login`'s comment `sent`: GitHub's copy, as GitHub's answer named it;
 * before that, one more of theirs with its text than the timeline on screen held as it was sent;
 * or, with nothing from then, one of theirs with its text made since it was sent, by GitHub's clock,
 * once main says when that was.
 */
function showsComment(timeline: Timeline, sent: OnPull, login: string): boolean {
  const { copy, before, sentAt } = sent;
  if (copy !== undefined) return pullComment(timeline, copy) !== undefined;
  if (before === undefined) {
    if (sentAt === undefined) return false;
    return madeSince(timeline, sent.text, login, sentAt, CLOCK_SLACK);
  }
  return shows(timeline, {
    write: { kind: 'posted', text: sent.text },
    until: Number.POSITIVE_INFINITY,
    had: before.had,
    after: before.after,
    by: login,
  });
}

/**
 * Whether `timeline` shows the edit `sent`, which GitHub took: its comment has its text, or is gone,
 * or has a text it didn't have before from when GitHub answered the edit or after, as edited
 * elsewhere since, by GitHub's clock (or, its answer lost, from after it was sent).
 */
function showsEdit(timeline: Timeline, sent: OnPull): boolean {
  const { comment, over } = sent;
  if (comment === undefined) return true;
  const shown = pullComment(timeline, comment);
  if (shown === undefined) return true;
  const edited = { kind: 'edited', comment, text: sent.text } as const;
  if (shows(timeline, { write: edited, until: Number.POSITIVE_INFINITY, had: 0 })) return true;
  if (over.some((text) => plain(text) === plain(shown.body))) return false;
  const since = sent.editedAt ?? sent.sentAt;
  if (since === undefined || shown.lastEditedAt === undefined) return false;
  return Date.parse(shown.lastEditedAt) >= since - CLOCK_SLACK;
}

/** What a review submitted with each verdict is called: by GitHub, and as its card says it. */
const VERDICTS = {
  APPROVE: { state: 'APPROVED', verdict: 'approved' },
  REQUEST_CHANGES: { state: 'CHANGES_REQUESTED', verdict: 'changes' },
  COMMENT: { state: 'COMMENTED', verdict: 'commented' },
} as const;

/**
 * The key of the row a review on its way draws as: the ID of the pending review it took, which
 * GitHub's copy goes by too, so that takes its place with the lines under it as they were.
 */
export function reviewKey({ id, pending, wentAt }: Omit<SentReview, 'text'>): string {
  const isIts = pending !== undefined && (id === undefined || id === pending);
  return isIts ? pending : `sent:review:${wentAt}`;
}

/**
 * GitHub's copy of `login`'s review `sent` in `timeline`, by its ID: the one GitHub's answer named;
 * before that, the pending review it went with, submitted. With no pending review GitHub had named,
 * it's one of theirs with its verdict, revision and summary that the timeline didn't have at the
 * press: none where what it had isn't known, as an earlier one can be just like it.
 */
function copyOf(timeline: Timeline, sent: SentReview, login: string): string | undefined {
  const { id, pending, event, on, text, listed } = sent;
  const known = id ?? pending;
  const by = login.toLowerCase();
  for (const { item } of timeline.items) {
    if (item.kind !== 'review') continue;
    const { review } = item;
    if (review.submittedAt === undefined || review.state === 'PENDING') continue;
    const isIt =
      known === undefined
        ? listed?.has(review.id) === false &&
          review.author?.login.toLowerCase() === by &&
          review.state === VERDICTS[event].state &&
          review.commit?.toLowerCase() === on &&
          plain(review.body) === plain(text)
        : review.id === known;
    if (isIt) return review.id;
  }
  return undefined;
}

/** A review the reader submitted, and the number of the revision it's on, if that's known. */
export interface Submitted {
  readonly review: SentReview;
  readonly revision: number | undefined;
}

/** `review` of `author`'s as a row, drawn as GitHub's copy will be. */
function reviewRow({ review, revision }: Submitted, author: Person): Row {
  const { event, id, pending, text, comments, state, wentAt, at } = review;
  const key = reviewKey(review);
  const going = { since: wentAt, checking: state === 'checking', review: true };
  return {
    kind: 'review',
    key,
    id: id ?? pending ?? key,
    author,
    at: new Date(at ?? wentAt).toISOString(),
    edited: undefined,
    body: text,
    url: '',
    verdict: VERDICTS[event].verdict,
    dismissed: false,
    revision,
    hidden: false,
    comments,
    sent: { going: state === 'sent' ? undefined : going },
  };
}

/** What the reader's writes on the pull request itself add to the timeline's rows. */
export interface SentRows {
  /** The rows of what's on its way, or taken, that the timeline doesn't show yet, in turn. */
  readonly rows: readonly Row[];
  /** The new text, and how it stands, of each comment whose edit it doesn't show. */
  readonly edits: ReadonlyMap<
    string,
    { readonly text: string; readonly going: CommentGoing | undefined }
  >;
  /** What the timeline shows now, or never will, by the writes' keys. */
  readonly shown: ReadonlySet<string>;
  /**
   * The row of GitHub's copy that took the place of each shown, by the key of the row that stood
   * for it, for the keyboard on it to go to.
   */
  readonly landed: ReadonlyMap<string, string>;
}

/**
 * The reader's writes `sent` as the timeline `timeline` on screen, drawn as `rows`, adds to them:
 * each comment it doesn't show as a row of `author`'s, the account that wrote them, `byAuthor`
 * when they opened the pull request, each edit it doesn't show as the comment's new text, and the
 * review they `submitted`. What was sent after one that waits `since` its press goes after it.
 */
export function sentRows(
  sent: readonly OnPull[],
  timeline: Timeline | null | undefined,
  rows: readonly Row[],
  author: Person | undefined,
  byAuthor: boolean,
  submitted?: Submitted,
  since?: number,
): SentRows {
  const extra: { readonly wentAt: number; readonly row: Row }[] = [];
  const edits = new Map<string, { text: string; going: CommentGoing | undefined }>();
  const shown = new Set<string>();
  const landed = new Map<string, string>();
  for (const [at, each] of sent.entries()) {
    if (each.comment !== undefined) {
      // A later edit of it that GitHub took took its place.
      const past = sent.some(
        ({ comment, state }, i) => i > at && comment === each.comment && state === 'sent',
      );
      const taken = timeline && each.state === 'sent' && showsEdit(timeline, each);
      if (past || taken) shown.add(each.key);
      else edits.set(each.comment, { text: each.text, going: goingOf(each, since) });
      continue;
    }
    // Who sent it is the tab's account: with none, nothing could have been sent.
    if (author === undefined) continue;
    if (timeline && showsComment(timeline, each, author.login)) {
      shown.add(each.key);
      const copy =
        each.copy === undefined
          ? newest(rows, each.text, author.login)
          : rows.find((row) => row.kind === 'comment' && row.id === each.copy)?.key;
      if (copy !== undefined) landed.set(sentKey(each), copy);
      continue;
    }
    const row: Row = {
      kind: 'sent',
      key: sentKey(each),
      author,
      body: each.text,
      byAuthor,
      going: goingOf(each, since),
      at: each.at === undefined ? undefined : new Date(each.at).toISOString(),
    };
    extra.push({ wentAt: each.wentAt, row });
  }
  if (submitted && author) {
    const { review } = submitted;
    const { wentAt } = review;
    const copy = timeline ? copyOf(timeline, review, author.login) : undefined;
    if (copy === undefined) {
      const after = extra.findIndex((each) => each.wentAt > wentAt);
      const row = reviewRow(submitted, author);
      extra.splice(after === -1 ? extra.length : after, 0, { wentAt, row });
    } else {
      shown.add(reviewKey(review));
      landed.set(reviewKey(review), copy);
    }
  }
  return { rows: extra.map(({ row }) => row), edits, shown, landed };
}

/**
 * How a write stands on its way, in its card's time's place, after a review that waits `since` its
 * press: nothing once GitHub took it.
 */
function goingOf(
  { state, wentAt, comment }: OnPull,
  since: number | undefined,
): CommentGoing | undefined {
  if (state === 'sent') return undefined;
  return {
    since: wentAt,
    uploading: state === 'uploading',
    checking: state === 'checking',
    edit: comment !== undefined,
    after: since !== undefined && wentAt > since,
  };
}

/** A comment's text to compare, as GitHub gives it back: Unix line ends, trimmed. */
function plain(text: string): string {
  return text.replaceAll(/\r\n?/g, '\n').trim();
}

/** The key of the newest comment row of `rows` of account `login`'s whose text is `text`. */
function newest(rows: readonly Row[], text: string, login: string): string | undefined {
  const wanted = plain(text);
  const by = login.toLowerCase();
  return rows.findLast(
    (row) =>
      row.kind === 'comment' &&
      row.author?.login.toLowerCase() === by &&
      plain(row.body) === wanted,
  )?.key;
}
