// The comments the reader sent on a view's review threads that what main last sent doesn't hold yet, a
// new thread's first or a reply, and their edits it doesn't show yet. From the press each is the
// comment it is, wherever threads are drawn or counted, laid over main's threads and pending review.
// GitHub's own takes its place once main's say which send made it, so nothing goes by its text, and
// the two never show together. An edit is its comment's new text until main's threads have it, or
// newer. One that didn't go is lifted, and its box is open again. In the window's memory only, until
// the view's tab closes.

import { tabState } from '../../tab/window/shared.ts';
import type {
  DraftPlaceRow,
  ReviewView,
  ThreadCommentRow,
  ThreadPlaceRow,
  ThreadRow,
  ThreadsView,
} from '../contract.ts';

/**
 * Where a comment in a thread is sent, on lines or a file, which starts one, or in one; or which of
 * a thread's comments an edit is of.
 */
export type SentPlace = ThreadPlaceRow | Extract<DraftPlaceRow, { kind: 'reply' | 'edit' }>;

/** A comment on its way to a view's threads, or taken, that they don't hold yet, or an edit of one. */
export interface Going {
  /** Which send it is, as main names the comment GitHub makes of it, or, an edit's, its box. */
  readonly send: string;
  readonly place: SentPlace;
  readonly text: string;
  /**
   * What GitHub may still have shown of the comment an edit is of as it was saved: what it last
   * said, and the reader's edits of it before this one. None where that isn't known.
   */
  readonly over?: readonly string[];
  /** Who it's from: the account that sent it. */
  readonly author: string;
  /** The revision it was written on, by its head, where that's known. */
  readonly on: string | null;
  /** Whether it goes in the reader's pending review. */
  readonly pending: boolean;
  /**
   * How it stands: waiting for a file in it to upload (`uploading`), on its way, GitHub's answer
   * still to come (`sending`), looked for after its answer was lost (`checking`), or taken (`sent`).
   */
  readonly state: 'uploading' | 'sending' | 'checking' | 'sent';
  /** When it was sent, by this computer's clock. */
  readonly at: number;
  /** Main's threads hold GitHub's own, or the edit, which shows from then on, whatever becomes of it. */
  readonly shown?: boolean;
  /** The pending review main last sent counts it, or never will. */
  readonly counted?: boolean;
  /** The pending review main had sent as it went, which can't count it: none before it goes. */
  readonly before?: ReviewView | undefined;
}

/** A comment as its box sends it, and what it says of how it stands. */
export type Outgoing = Omit<Going, 'shown' | 'counted' | 'before'>;

/** Each view's comments on their way, or taken, that main's threads don't hold yet. */
export const outbox = tabState<readonly Going[]>(() => []);

/** How long one GitHub took waits for main's threads to hold it before it's let go. */
export const SENT_KEPT = 5 * 60_000;

/** What starts the ID a comment is drawn under until GitHub's is known: none of GitHub's has a `:`. */
const SENT = 'sent:';

/** The ID the comment of send `send`, and the thread it starts, are drawn under until GitHub's. */
export function sentId(send: string): string {
  return `${SENT}${send}`;
}

/** Whether `id`, a thread's, a comment's or a pending review's, is one GitHub hasn't given yet. */
export function isGoing(id: string): boolean {
  return id.startsWith(SENT);
}

/** The ID thread `row` was drawn under before GitHub's was known, where it was drawn before. */
export function drawnBefore({ comments: [first] }: ThreadRow): string | undefined {
  return first?.sent === undefined ? undefined : sentId(first.sent);
}

/**
 * Thread `id` among `rows`, by the ID it was drawn under before GitHub's was known too, as a menu
 * opened on it then names it.
 */
export function threadNamed(rows: readonly ThreadRow[], id: string): ThreadRow | undefined {
  const row = rows.find((each) => each.id === id);
  return row ?? (isGoing(id) ? rows.find((each) => drawnBefore(each) === id) : undefined);
}

/** Comment `id` of thread `row`, by the ID it was drawn under before GitHub's was known too. */
export function commentNamed(row: ThreadRow, id: string): ThreadCommentRow | undefined {
  return row.comments.find(
    (each) => each.id === id || (each.sent !== undefined && sentId(each.sent) === id),
  );
}

/** The comments of `rows` in the reader's pending review: GitHub shows nobody else's. */
function pendingIn(rows: readonly ThreadRow[]): ThreadCommentRow[] {
  return rows.flatMap(({ comments }) => comments.filter(({ state }) => state === 'PENDING'));
}

/** The sends that made comments among `rows`. */
export function sendsIn(rows: readonly ThreadRow[]): ReadonlySet<string> {
  return new Set(rows.flatMap(({ comments }) => comments.flatMap(({ sent }) => sent ?? [])));
}

/** `sent` as a comment of its thread. */
function commentOf({ send, text, author, at, pending }: Going): ThreadCommentRow {
  return {
    id: sentId(send),
    author,
    authorType: 'User',
    body: text,
    state: pending ? 'PENDING' : 'SUBMITTED',
    createdAt: new Date(at).toISOString(),
    url: '',
    hidden: null,
    viewerCanUpdate: true,
    viewerCanDelete: true,
    review: null,
    sent: send,
  };
}

/** `sent`, on the lines or the file at `place`, as the thread it starts. */
function threadFrom(sent: Going, { path, lines, commit }: ThreadPlaceRow): ThreadRow {
  const line = lines?.end.number ?? null;
  const startLine = lines?.start?.number ?? null;
  return {
    id: sentId(sent.send),
    path,
    subject: lines ? 'LINE' : 'FILE',
    side: lines?.end.side ?? 'RIGHT',
    startSide: lines?.start?.side ?? null,
    line,
    startLine,
    originalLine: line,
    originalStartLine: startLine,
    outdated: false,
    resolved: false,
    currentOn: commit,
    writtenOn: commit,
    comments: [commentOf(sent)],
    viewerCanReply: true,
    viewerCanResolve: !sent.pending,
    viewerCanUnresolve: false,
  };
}

/**
 * `rows`, main's threads, with the comments of `going` they don't hold: each reply in its thread,
 * after its others, and each thread one starts after the rest, as GitHub orders them. And with the
 * text of each edit of `going` they don't show, in its comment. `rows` themselves where they have
 * them all.
 */
export function threadsWith(rows: ThreadRow[], going: readonly Going[]): ThreadRow[] {
  const waiting = going.filter(({ shown }) => shown !== true);
  if (waiting.length === 0) return rows;
  const held = sendsIn(rows);
  const sent = waiting.filter(({ place, send }) => place.kind !== 'edit' && !held.has(send));
  const texts = new Map(
    waiting.flatMap(({ place, text }) =>
      place.kind === 'edit' ? [[place.comment, text] as const] : [],
    ),
  );
  if (sent.length === 0 && texts.size === 0) return rows;
  const replies = Map.groupBy(sent, ({ place }) =>
    place.kind === 'reply' ? place.thread : undefined,
  );
  return [
    ...rows.map((row) => {
      const own = replies.get(row.id) ?? [];
      const edited = row.comments.some(({ id }) => texts.has(id));
      if (own.length === 0 && !edited) return row;
      const comments = edited ? row.comments.map((each) => withText(each, texts)) : row.comments;
      return { ...row, comments: [...comments, ...own.map(commentOf)] };
    }),
    ...sent.flatMap((each) => (each.place.kind === 'thread' ? threadFrom(each, each.place) : [])),
  ];
}

/** `comment`, with its text of `texts`, by its ID, if there's one. */
function withText(comment: ThreadCommentRow, texts: ReadonlyMap<string, string>): ThreadCommentRow {
  const body = texts.get(comment.id);
  return body === undefined ? comment : { ...comment, body };
}

/** Whether an edit of view `view`'s comment `comment` is on its way: GitHub hasn't answered for it. */
export function isSaving(view: string, comment: string): boolean {
  return savingOf(outbox.get(view), comment) !== undefined;
}

/** The edit of comment `comment` that's on its way, among `going`. */
export function savingOf(going: readonly Going[], comment: string): Going | undefined {
  return going.find((each) => isEditOf(each, comment) && each.state !== 'sent');
}

/** Whether `each` is an edit of comment `comment`. */
function isEditOf({ place }: Going, comment: string): boolean {
  return place.kind === 'edit' && place.comment === comment;
}

/**
 * Whether comment `comment` shows an edit of `going` that main's threads don't have yet: GitHub may
 * still have another text of it.
 */
export function isAhead(going: readonly Going[], comment: string): boolean {
  return going.some((each) => isEditOf(each, comment) && each.shown !== true);
}

/** The texts of view `view`'s edits of comment `comment` that main's threads don't have yet. */
export function editsOver(view: string, comment: string): string[] {
  return outbox.get(view).flatMap((each) => (isEditOf(each, comment) ? [each.text] : []));
}

/**
 * Whether `view`, the reader's pending review as main last sent it, has the comment of send `send`
 * counted, or never will: main says it was read once GitHub had it. Where it finds no review, while
 * main's `threads` have the comment pending, one of the two was read before the other, and the
 * comment is still pending as far as Lo knows.
 */
function counts(
  { review, sent = [] }: ReviewView,
  send: string,
  threads: ThreadsView | undefined,
): boolean {
  if (!sent.includes(send)) return false;
  return (
    review.kind !== 'none' || !pendingIn(threads?.threads ?? []).some((each) => each.sent === send)
  );
}

/**
 * How many comments the reader's pending review has with those of `going`, by main's `threads`:
 * each is in them once, or is still to come. Nothing where they aren't all read.
 */
function listed(threads: ThreadsView | undefined, going: readonly Going[]): number | undefined {
  if (threads?.status !== 'ready' || threads.missing > 0) return undefined;
  const held = sendsIn(threads.threads);
  const left = going.filter(
    ({ pending, shown, send }) => pending && shown !== true && !held.has(send),
  );
  return pendingIn(threads.threads).length + left.length;
}

/**
 * `view`, the reader's pending review as main last sent it, with the comments of `going` that go in
 * it and that it doesn't count: one where there was none, once they start it. One main has sent
 * since a comment went may count it with nothing yet to say so. Main's `threads` tell, where
 * they're all read: the review has theirs, and those of `going` they don't hold. `view` itself
 * where it says as much, or while nothing is known of it.
 */
export function reviewWith(
  view: ReviewView,
  going: readonly Going[],
  threads?: ThreadsView,
): ReviewView {
  const { review } = view;
  const left = going.filter(
    ({ pending, counted, send }) => pending && counted !== true && !counts(view, send, threads),
  );
  const [first] = left;
  switch (review.kind) {
    case 'loading':
    case 'unknown':
      return view;
    case 'none':
      if (!first) return view;
      return {
        ...view,
        review: {
          kind: 'pending',
          id: sentId(first.send),
          commit: first.on,
          comments: left.length,
        },
      };
    case 'pending': {
      const more = left.filter(
        ({ before, state }) => state === 'uploading' || before === view,
      ).length;
      const inThreads = listed(threads, going) ?? review.comments + left.length;
      const comments = Math.max(review.comments + more, inThreads);
      return comments === review.comments ? view : { ...view, review: { ...review, comments } };
    }
    default:
      review satisfies never;
      return view;
  }
}

/**
 * Whether the pending review main sent as `view` is the one shown under `id` until GitHub named it:
 * a comment it counts started it.
 */
export function isReviewNamed({ review, sent = [] }: ReviewView, id: string): boolean {
  return review.kind === 'pending' && sent.some((send) => sentId(send) === id);
}

/** Whether there's nothing left to wait for of `each`: main's threads and pending review have it. */
function isDone({ state, shown, pending, counted }: Going): boolean {
  return state === 'sent' && shown === true && (!pending || counted === true);
}

/** Has view `view`'s comments on their way be `next`, but those done with. */
function keep(view: string, next: readonly Going[]): void {
  const was = outbox.get(view);
  const left = next.filter((each) => !isDone(each));
  if (left.length === was.length && left.every((each, at) => each === was[at])) return;
  outbox.set(view, left);
}

/** Has `change` made to each of view `view`'s comments on their way that `which` picks. */
function mark(view: string, which: (each: Going) => boolean, change: Partial<Going>): void {
  keep(
    view,
    outbox.get(view).map((each) => (which(each) ? { ...each, ...change } : each)),
  );
}

/**
 * Notes `sent` on its way from view `view`, with the pending review main had sent by then, `before`,
 * or how one noted already stands, and where it goes now. An edit GitHub took takes the place of
 * those of its comment before it.
 */
export function note(view: string, sent: Outgoing, before?: ReviewView): void {
  const was = outbox.get(view);
  const old = was.find(({ send }) => send === sent.send);
  // One looked for when it's first heard of went before now.
  const goes = sent.state === 'sending' && (!old || old.state === 'uploading');
  const next = goes ? { ...sent, before } : sent;
  if (!old) keep(view, [...was, next]);
  else if (JSON.stringify({ ...old, ...next }) !== JSON.stringify(old)) {
    mark(view, (each) => each === old, next);
  }
  const { place, state, send: last } = sent;
  if (place.kind !== 'edit' || state !== 'sent') return;
  keep(
    view,
    outbox.get(view).filter((each) => each.send === last || !isEditOf(each, place.comment)),
  );
}

/** Whether one of `going` that goes in the reader's pending review waits for a file to upload. */
export function reviewWaits(going: readonly Going[]): boolean {
  return going.some(({ state, pending }) => state === 'uploading' && pending);
}

/** Forgets the comment of send `send` from view `view`: it didn't go, or was waited for enough. */
export function forget(view: string, send: string): void {
  keep(
    view,
    outbox.get(view).filter((each) => each.send !== send),
  );
}

/**
 * Main's threads for view `view` are `rows` now: they show GitHub's own of the comments they hold,
 * and the edits they have.
 */
export function holdThreads(view: string, rows: readonly ThreadRow[]): void {
  if (outbox.get(view).length === 0) return;
  const held = sendsIn(rows);
  mark(
    view,
    (each) =>
      each.shown !== true &&
      (each.place.kind === 'edit'
        ? showsEdit(rows, each.place.comment, each)
        : held.has(each.send)),
    { shown: true },
  );
}

/** The text of comment `comment` in `rows`, where they hold it. */
export function textIn(rows: readonly ThreadRow[], comment: string): string | undefined {
  for (const { comments } of rows) {
    const found = comments.find(({ id }) => id === comment);
    if (found) return found.body;
  }
  return undefined;
}

/** A comment's text to compare, as GitHub gives it back: its line ends as one, with nothing around it. */
export function asKept(text: string): string {
  return text.replaceAll('\r\n', '\n').trim();
}

/**
 * Whether `rows` show edit `edit` of comment `comment`: its text, unless GitHub had that before and
 * hasn't taken the edit yet; or, once it took it, a text GitHub didn't have before, which is newer,
 * or no comment, as it was deleted since.
 */
function showsEdit(
  rows: readonly ThreadRow[],
  comment: string,
  { text, over = [], state }: Going,
): boolean {
  const taken = state === 'sent';
  const body = textIn(rows, comment);
  if (body === undefined) return taken;
  const had = hasText(over, body);
  if (asKept(body) === asKept(text)) return taken || !had;
  return taken && over.length > 0 && !had;
}

/** Whether `text`, as GitHub keeps it, is one of `texts`. */
export function hasText(texts: readonly string[], text: string): boolean {
  return texts.some((each) => asKept(each) === asKept(text));
}

/** Main's pending review for view `view` is `review` now, and its threads `threads`: it counts some. */
export function holdReview(
  view: string,
  review: ReviewView | undefined,
  threads: ThreadsView | undefined,
): void {
  if (!review) return;
  mark(view, ({ send, counted }) => counted !== true && counts(review, send, threads), {
    counted: true,
  });
}
