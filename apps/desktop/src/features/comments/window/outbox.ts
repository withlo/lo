// The comments the reader sent on a view's review threads that what main last sent doesn't hold yet: a
// new thread's first, or a reply. From the press each is the comment it is, wherever threads are
// drawn or counted, laid over main's threads and pending review. GitHub's own takes its place once
// main's say which send made it, so nothing goes by its text, and the two never show together. One
// that didn't go is lifted, and its box is open again. In the window's memory only, until the view's
// tab closes.

import { tabState } from '../../tab/window/shared.ts';
import type {
  DraftPlaceRow,
  ReviewView,
  ThreadCommentRow,
  ThreadPlaceRow,
  ThreadRow,
} from '../contract.ts';

/** Where a comment in a thread is sent: on lines or a file, which starts one, or in one. */
export type SentPlace = ThreadPlaceRow | Extract<DraftPlaceRow, { kind: 'reply' }>;

/** A comment on its way to a view's threads, or taken, that they don't hold yet. */
export interface Going {
  /** Which send it is, as main names the comment GitHub makes of it. */
  readonly send: string;
  readonly place: SentPlace;
  readonly text: string;
  /** Who it's from: the account that sent it. */
  readonly author: string;
  /** The revision it was written on, by its head, where that's known. */
  readonly on: string | null;
  /** Whether it goes in the reader's pending review. */
  readonly pending: boolean;
  /**
   * How it stands: on its way, GitHub's answer still to come (`sending`), looked for after its
   * answer was lost (`checking`), or taken (`sent`).
   */
  readonly state: 'sending' | 'checking' | 'sent';
  /** When it was sent, by this computer's clock. */
  readonly at: number;
  /** Main's threads hold GitHub's own, which shows from then on, whatever becomes of it. */
  readonly shown?: boolean;
  /** The pending review main last sent counts it, or never will. */
  readonly counted?: boolean;
}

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
 * after its others, and each thread one starts after the rest, as GitHub orders them. `rows`
 * themselves where they hold them all.
 */
export function threadsWith(rows: ThreadRow[], going: readonly Going[]): ThreadRow[] {
  const held = going.some(({ shown }) => shown !== true) ? sendsIn(rows) : undefined;
  const left = going.filter(({ shown, send }) => shown !== true && held?.has(send) === false);
  if (left.length === 0) return rows;
  const replies = Map.groupBy(left, ({ place }) =>
    place.kind === 'reply' ? place.thread : undefined,
  );
  return [
    ...rows.map((row) => {
      const own = replies.get(row.id);
      return own ? { ...row, comments: [...row.comments, ...own.map(commentOf)] } : row;
    }),
    ...left.flatMap((each) => (each.place.kind === 'thread' ? threadFrom(each, each.place) : [])),
  ];
}

/**
 * `view`, the reader's pending review as main last sent it, with the comments of `going` that go in
 * it and that it doesn't count: one where there was none, once they start it. `view` itself where it
 * counts them all, or while nothing is known of it.
 */
export function reviewWith(view: ReviewView, going: readonly Going[]): ReviewView {
  const { review } = view;
  const taken = new Set(view.sent);
  const left = going.filter(
    ({ pending, counted, send }) => pending && counted !== true && !taken.has(send),
  );
  const [first] = left;
  if (!first) return view;
  switch (review.kind) {
    case 'loading':
    case 'unknown':
      return view;
    case 'none':
      return {
        ...view,
        review: {
          kind: 'pending',
          id: sentId(first.send),
          commit: first.on,
          comments: left.length,
        },
      };
    case 'pending':
      return { ...view, review: { ...review, comments: review.comments + left.length } };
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

/** Notes `sent` on its way from view `view`, or how one noted before stands, and where it goes now. */
export function note(view: string, sent: Omit<Going, 'shown' | 'counted'>): void {
  const was = outbox.get(view);
  const old = was.find(({ send }) => send === sent.send);
  if (!old) keep(view, [...was, sent]);
  else if (JSON.stringify({ ...old, ...sent }) !== JSON.stringify(old)) {
    mark(view, (each) => each === old, sent);
  }
  if (sent.state === 'sent' && old?.state !== 'sent') {
    setTimeout(() => forget(view, sent.send), SENT_KEPT);
  }
}

/** Forgets the comment of send `send` from view `view`: it didn't go, or was waited for enough. */
export function forget(view: string, send: string): void {
  keep(
    view,
    outbox.get(view).filter((each) => each.send !== send),
  );
}

/** Main's threads for view `view` are `rows` now: they show GitHub's own of the comments they hold. */
export function holdThreads(view: string, rows: readonly ThreadRow[]): void {
  if (outbox.get(view).length === 0) return;
  const held = sendsIn(rows);
  mark(view, ({ send, shown }) => shown !== true && held.has(send), { shown: true });
}

/** Main's pending review for view `view` was read after the sends `taken`: it counts theirs. */
export function holdReview(view: string, taken: readonly string[] = []): void {
  mark(view, ({ send, counted }) => counted !== true && taken.includes(send), { counted: true });
}
