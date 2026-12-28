// Each view's timeline in the window: what main last sent of it, what of that is on screen, and what
// of it the reader hasn't seen; what goes beside its description, the tab's revisions, the row the
// keyboard is on and where the reader last was, both kept across restarts too, the hidden comments
// the reader chose to show, the rows they expanded and the threads that show under a review of many.
// Each is kept with its tab and goes when the tab closes. What main sends while the timeline is on
// screen is held where it would move what's there, unless it's what the reader did (`holding.ts`,
// `place.ts`), and what they haven't seen is said (`news.ts`), until they ask for it. Its first rows
// wait a moment for the posts among them, so none changes its size once it's drawn.

import { z } from 'zod';

import { type PostRef, readyPosts, type ReviewThreads } from '../../comments/window/shared.ts';
import { revision, type ComparisonView, type RevisionRow } from '../../revisions/contract.ts';
import { namedIn, type PullTab, pullOf, stillChoosing, tabState } from '../../tab/window/shared.ts';
import type { Sidebar, SidebarView, Timeline, TimelineView } from '../contract.ts';
import { atOnce, CLAIM_FOR, type Claim, holding, stillToCome, type Write } from './holding.ts';
import { main, revisions } from './main.ts';
import {
  type Changes,
  changesOf,
  type News,
  newsOf,
  ownIn,
  type Replies,
  repliesCame,
} from './news.ts';
import type { ReadingPlace } from './place.ts';
import type { Front } from './reviews.ts';
import { keysIn, type Row, rowFor, type RowsContext, rowsOf } from './rows.ts';
import { loginOf } from './yours.ts';

/** What main last sent of each view's timeline. */
export const timelines = tabState<TimelineView | undefined>(() => undefined);
/** What of it is on screen: what main last sent, or, while that's held, what came before. */
export const shownTimelines = tabState<TimelineView | undefined>(() => undefined);
/**
 * The events that have come to each view's timeline since it was read and haven't been on screen,
 * by their rows' keys: none that the reader did.
 */
export const unseen = tabState<ReadonlySet<string>>(() => new Set());
/** The replies that have come to the threads under each view's reviews and haven't been on screen. */
export const unseenReplies = tabState<Replies>(() => new Map());
/** The threads under each view's reviews, as its timeline draws them: taken while it's on screen. */
export const shownThreads = tabState<ReviewThreads>(() => ({
  status: 'reading',
  lines: new Map(),
  replies: new Map(),
  ordered: false,
}));
/** Whether each view's threads are being read again, as the reader asked. */
export const readingAgain = tabState<boolean>(() => false);
/** The reader's own writes whose change each view's timeline shows at once, as it comes. */
const claims = tabState<readonly Claim[]>(() => []);
/** What goes beside each view's description. */
export const sidebars = tabState<Sidebar | undefined>(() => undefined);
/**
 * The revisions each view's pushes are split by, as they were last settled. The ones main hasn't
 * settled yet, as while the local copy's commits are read, take no one's place: they may still come
 * and go, and each would split a push, or join two.
 */
export const revisionsIn = tabState<readonly RevisionRow[], RevisionRow[]>(() => NO_REVISIONS, {
  part: 'revisions',
  schema: z.array(revision),
  write: (settled) => [...settled],
  read: (kept) => kept,
});
/** The row the keyboard is on, by its key: the first row until the reader moves. */
export const focusedRows = tabState<string | undefined, string>(() => undefined, {
  part: 'timelineRow',
  schema: z.string(),
  write: (key) => key,
  read: (key) => key,
});
/**
 * Whether a key moved the keyboard to that row since focus came to the list: only then is it ringed,
 * and not where the timeline opens.
 */
export const ringedRows = tabState<boolean>(() => false);
/** Where the reader last was in each view's timeline, to open it there again. */
export const places = tabState<ReadingPlace | undefined, ReadingPlace>(() => undefined, {
  part: 'timeline',
  schema: z.object({ key: z.string(), offset: z.number() }),
  write: (place) => place,
  read: (place) => place,
});
/** The hidden comments and reviews the reader chose to show, by their keys. */
export const shownHidden = tabState<ReadonlySet<string>>(() => new Set());
/** The rows that stand for several events the reader expanded, by their keys. */
export const expandedRows = tabState<ReadonlySet<string>>(() => new Set());
/** Which threads show under each review of many before the rest, as `withThreads` keeps them. */
export const fronts = tabState<Front>(() => new Map());

/** The reviews view `id`'s timeline has, as main last sent it, by their IDs, once it's all read. */
export function reviewsListed(id: string): ReadonlySet<string> | undefined {
  const view = timelines.get(id);
  if (view?.status !== 'ready' || !view.timeline) return undefined;
  return new Set(
    view.timeline.items.flatMap(({ item }) => (item.kind === 'review' ? [item.review.id] : [])),
  );
}

/** A timeline on screen, as what comes to it asks of it. */
export interface OnScreen {
  /** Takes where the reader is in it, just before what main sent goes on screen. */
  take(): void;
  /** Whether nothing on screen moves by itself as `changes` come to its rows. */
  still(changes: Changes): boolean;
  /** Which of the rows `keys` are on screen. */
  seen(keys: ReadonlySet<string>): readonly string[];
}

/** Each view's timeline that's on screen. */
const looked = new Map<string, OnScreen>();

/** No revisions a timeline's pushes are split by, as before they've settled the first time. */
const NO_REVISIONS: readonly RevisionRow[] = [];

/** The rows of a timeline that isn't read yet. */
export const NO_ROWS: readonly Row[] = [];

/** The rows each timeline was last drawn as, and what they were made from beside it. */
const drawnAs = new WeakMap<
  Timeline,
  { readonly repository: string; readonly context: RowsContext; readonly rows: readonly Row[] }
>();

/** The rows `view` is drawn as, the same ones until something they're made from changes. */
export function rowsIn(view: TimelineView): readonly Row[] {
  const { id, timeline } = view;
  if (!timeline) return NO_ROWS;
  const named = namedIn(id);
  const repository = named ? `${named.owner}/${named.repo}` : '';
  const context: RowsContext = {
    sidebar: sidebars.get(id),
    revisions: revisionsIn.get(id),
    author: pullOf(id)?.header?.author ?? undefined,
    // A timeline that's still loading is its newest page, while the older events are read.
    reading: view.status === 'loading',
  };
  const last = drawnAs.get(timeline);
  if (
    last?.repository === repository &&
    last.context.sidebar === context.sidebar &&
    last.context.revisions === context.revisions &&
    last.context.author === context.author &&
    last.context.reading === context.reading
  ) {
    return last.rows;
  }
  const rows = rowsOf(timeline, repository, context);
  drawnAs.set(timeline, { repository, context, rows });
  return rows;
}

/** A timeline's rows, with what they change of those drawn, and what's news of that. */
interface Held {
  readonly drawn: readonly Row[];
  readonly login: string | undefined;
  readonly changes: Changes;
  /** What's news, with the events and replies that hadn't been on screen as it was worked out. */
  news?: {
    readonly unseen: ReadonlySet<string>;
    readonly replies: Replies;
    readonly said: News | undefined;
  };
}

/** What each timeline's rows changed of those drawn, as last worked out: once for each two. */
const heldAs = new WeakMap<readonly Row[], Held>();

/** What `next`, what main last sent of a timeline, changes of `drawn`, what's on screen of it. */
function heldIn(drawn: TimelineView, next: TimelineView): Held {
  const [before, rows] = [rowsIn(drawn), rowsIn(next)];
  const login = loginOf(next.id);
  const last = heldAs.get(rows);
  if (last?.drawn === before && last.login === login) return last;
  const held = { drawn: before, login, changes: changesOf(before, rows, login) };
  heldAs.set(rows, held);
  return held;
}

/** Puts what main last sent of view `id`'s timeline on screen. */
export function showHeld(id: string): void {
  const view = timelines.get(id);
  if (view === undefined || view === shownTimelines.get(id)) return;
  looked.get(id)?.take();
  shownTimelines.set(id, view);
  const waiting = claims.get(id);
  if (waiting.length > 0) claims.set(id, stillToCome(waiting, view.timeline, Date.now()));
}

/** Shows what main last sent of view `id`'s timeline if that moves nothing on screen. */
function showIfStill(id: string): void {
  const [drawn, next, place] = [shownTimelines.get(id), timelines.get(id), looked.get(id)];
  if (!drawn || !next || drawn === next) return;
  if (place?.still(heldIn(drawn, next).changes)) showHeld(id);
}

/** What came to a timeline as `view` took the place of `before`, which the reader has yet to see. */
function noteNew(before: TimelineView | undefined, view: TimelineView): void {
  // What the first read brings, a page at a time or put right, isn't new.
  if (before?.status !== 'ready' || !before.timeline || !view.timeline || view.amends) return;
  const had = new Set(rowsIn(before).flatMap(keysIn));
  const rows = rowsIn(view);
  const own = ownIn(rows, loginOf(view.id));
  // One that joins others in a row makes that row new again.
  const came = rows.flatMap((row) =>
    own.has(row.key) || keysIn(row).every((key) => had.has(key)) ? [] : [row.key],
  );
  if (came.length > 0) unseen.update(view.id, (keys) => new Set([...keys, ...came]));
}

export function takeTimeline(view: TimelineView): void {
  const { id } = view;
  const before = timelines.get(id);
  timelines.set(id, view);
  const ask = asked.get(id);
  // Until the reader comes to it, nothing in it is newer than the rest, and nothing of it is put on
  // screen, unless its tab may be about to show it.
  if (!ask || ask.shown) noteNew(before, view);
  else if (!shownTimelines.get(id) && !(view.timeline && stillChoosing(id))) return;
  const go = atOnce(view, shownTimelines.get(id), looked.has(id), claims.get(id), Date.now());
  if (!go) showIfStill(id);
  else if (!ask || !view.timeline || shownTimelines.get(id)?.timeline) showHeld(id);
  else makeReady(view, ask.tab);
}

/** The views whose first rows wait for their posts. */
const readying = new Set<string>();

/** Puts the first rows of `tab`'s timeline, `view`, on screen once the posts among them can draw. */
function makeReady(view: TimelineView, tab: PullTab): void {
  const { id } = tab;
  if (readying.has(id)) return;
  readying.add(id);
  void readyPosts(id, tab, firstPosts(view)).then(() => {
    readying.delete(id);
    showHeld(id);
  });
}

/** How many posts are made ready before a timeline's first rows: more than fill a tall window. */
const FIRST_POSTS = 8;

/**
 * The posts with a text to draw that `view` opens on: its first, or, where the reader was further
 * down it before, those on both sides of that row, as it can be anywhere on screen.
 */
function firstPosts(view: TimelineView): { post: PostRef; markdown: string }[] {
  const rows = rowsIn(view);
  const key = places.get(view.id)?.key;
  const last = rowFor(rows, key) ?? rows[0];
  const at = key === 'box' ? rows.length : rows.findIndex((row) => row === last);
  return [
    ...postsIn(rows.slice(0, at)).slice(-FIRST_POSTS),
    ...postsIn(rows.slice(at)).slice(0, FIRST_POSTS),
  ];
}

/** The posts among `rows` with a text to draw. */
function postsIn(rows: readonly Row[]): { post: PostRef; markdown: string }[] {
  return rows.flatMap((row) => {
    if (row.kind !== 'description' && row.kind !== 'comment' && row.kind !== 'review') return [];
    if (row.body.trim() === '') return [];
    const post: PostRef =
      row.kind === 'description' ? { kind: 'description' } : { kind: 'post', id: row.id };
    return [{ post, markdown: row.body }];
  });
}

/**
 * View `id`'s timeline is on screen, `place`, until the returned function. What comes while it isn't
 * goes on screen at once, and so does what's held, as it goes. The threads that show under a review of
 * many are chosen again as it comes, but for the one the keyboard is on, which stays.
 */
export function look(id: string, place: OnScreen): () => void {
  looked.set(id, place);
  chooseFronts(id);
  return () => {
    if (looked.get(id) !== place) return;
    looked.delete(id);
    showHeld(id);
  };
}

/**
 * Has the threads that show under each of view `id`'s reviews of many chosen again, but for the one
 * the keyboard is on, which stays.
 */
function chooseFronts(id: string): void {
  const [front, on] = [fronts.get(id), focusedRows.get(id)];
  if (front.size === 0) return;
  const kept = [...front].map(([review, threads]): [string, string[]] => [
    review,
    threads.filter((thread) => on?.endsWith(`/${thread}`)),
  ]);
  fronts.set(id, new Map(kept));
}

/** Whether `threads` were read, in whole or in part. */
function areRead({ status }: ReviewThreads): boolean {
  return status === 'ready' || status === 'partly';
}

/** Which lines `threads` make under each review, to compare: not what they say. */
function linesOf({ status, lines }: ReviewThreads): string {
  const own = [...lines].map(([id, each]) => [
    id,
    ...each.flatMap((line) => [line.thread, line.own]),
  ]);
  return JSON.stringify([status, own]);
}

/**
 * Puts `threads`, those under the reviews of view `id`'s timeline, on screen, where what the reader
 * looks at stays as lines come or go. Those that show under a review of many are chosen again once
 * the files' order is known. The replies that came to them since they were last taken are new.
 */
export function takeReviewThreads(id: string, threads: ReviewThreads): void {
  const before = shownThreads.get(id);
  if (before === threads) return;
  const inOrder = threads.ordered && !before.ordered;
  if (inOrder || linesOf(before) !== linesOf(threads)) looked.get(id)?.take();
  if (inOrder) chooseFronts(id);
  shownThreads.set(id, threads);
  const [view, waiting] = [timelines.get(id), unseenReplies.get(id)];
  if (!areRead(before) || !areRead(threads) || !view) return;
  const came = repliesCame(rowsIn(view), before, threads, waiting, loginOf(id));
  if (came.size + waiting.size === 0) return;
  unseenReplies.set(id, came);
  lookAgain(id);
}

/**
 * What's on screen of view `id`'s timeline changed, as the reader scrolled it or its rows came: the
 * new events and replies there have been seen, and what's held shows if it moves nothing there now.
 */
export function lookAgain(id: string): void {
  showIfStill(id);
  const [keys, replies] = [unseen.get(id), unseenReplies.get(id)];
  if (keys.size + replies.size === 0) return;
  const seen = new Set(looked.get(id)?.seen(new Set([...keys, ...replies.keys()])));
  if ([...keys].some((key) => seen.has(key))) {
    unseen.set(id, new Set([...keys].filter((key) => !seen.has(key))));
  }
  if ([...replies.keys()].some((key) => seen.has(key))) {
    unseenReplies.set(id, new Map([...replies].filter(([key]) => !seen.has(key))));
  }
}

/** What has come to view `id`'s timeline that the reader hasn't seen, if anything has. */
export function newsIn(id: string): News | undefined {
  const [drawn, next] = [shownTimelines.get(id), timelines.get(id)];
  if (!drawn?.timeline || !next?.timeline) return undefined;
  const held = heldIn(drawn, next);
  const [keys, replies] = [unseen.get(id), unseenReplies.get(id)];
  if (held.news?.unseen !== keys || held.news.replies !== replies) {
    const news = newsOf(rowsIn(next), held.changes, keys, replies);
    held.news = { unseen: keys, replies, said: news };
  }
  return held.news.said;
}

/**
 * GitHub took the reader's `write` to view `view`'s pull request: what it changes in the timeline
 * goes on screen as it comes, and with it what came before, for a minute at most.
 */
export function claim(view: string, write: Write): void {
  const shown = shownTimelines.get(view)?.timeline;
  const by = loginOf(view);
  const had = write.kind === 'posted' ? holding(shown, write.text, by) : 0;
  const after = shown?.items.at(-1)?.cursor;
  claims.update(view, (waiting) => [
    ...waiting,
    { write, until: Date.now() + CLAIM_FOR, had, after, by },
  ]);
  // It may be here already, held. One that isn't on screen yet goes there once its posts are ready.
  if (shown) showHeld(view);
}

/** Takes what goes beside view `view.id`'s description, where what the reader looks at stays. */
export function takeSidebar({ id, sidebar }: SidebarView): void {
  looked.get(id)?.take();
  sidebars.set(id, sidebar ?? undefined);
}

/**
 * Takes a view's revisions once they're settled, which split its pushes: what the reader looks at
 * stays where it is as rows above it become more.
 */
export function takeRevisions({
  id,
  settled,
  revisions: sent,
}: Pick<ComparisonView, 'id' | 'settled' | 'revisions'>): void {
  heard.set(id, true);
  if (!settled) return;
  // What their commits say isn't shown here.
  const now = sent.map((row) => {
    const { subject: _, ...kept } = row;
    return kept;
  });
  if (JSON.stringify(now) === JSON.stringify(revisionsIn.get(id))) return;
  looked.get(id)?.take();
  revisionsIn.set(id, now);
}

/** The views whose revisions main has sent. */
const heard = tabState<boolean>(() => false);

/** What main was asked of a view's timeline. */
interface Ask {
  readonly tab: PullTab;
  /** The reader waits on it, or may be about to. */
  readonly waited: boolean;
  /** It has been on screen. */
  readonly shown: boolean;
}

/** The views whose timeline main was asked for. */
const asked = tabState<Ask | undefined>(() => undefined);

/**
 * The timeline of `tab` is shown: what was read ahead of it goes on screen, and the rest as it comes.
 * One that failed meanwhile is read again, and shows as main has it then. While there's nothing of it
 * yet, main hears that it's on screen, and reads what its description is drawn from beside it.
 */
export function showTimeline(tab: PullTab): void {
  const { id } = tab;
  const before = asked.get(id);
  if (before?.shown) return;
  const ask: Ask = { tab, waited: true, shown: true };
  asked.set(id, ask);
  const view = timelines.get(id);
  const failed = view?.status === 'failed';
  if (!before?.waited || !view?.timeline) askMain(ask, before === undefined);
  if (!view || failed) return;
  if (view.timeline && !shownTimelines.get(id)?.timeline) makeReady(view, tab);
  else showHeld(id);
}

/**
 * Has main read the timeline of `tab` before anyone comes to it, the first time; behind what's on
 * screen, unless the reader may be about to come to it (`waited`).
 */
export function readTimeline(tab: PullTab, waited: boolean): void {
  const { id } = tab;
  const before = asked.get(id);
  if (before && (before.waited || !waited)) return;
  const ask: Ask = { tab, waited, shown: false };
  asked.set(id, ask);
  askMain(ask, before === undefined);
}

/**
 * Asks main for a tab's timeline, which it reads the first time, and answers with what it has, which
 * fills in what it hasn't sent yet; the tab's revisions likewise, the `first` time.
 */
function askMain({ tab: { id }, waited, shown }: Ask, first: boolean): void {
  main()
    .show({ id, waited, shown })
    .then(({ timeline, sidebar }) => {
      const has = timelines.get(id);
      if (has === undefined) takeTimeline(timeline);
      // It isn't read again, as while GitHub can't be reached: why stays, and shows.
      else if (has.status === 'failed' && asked.get(id)?.shown) showHeld(id);
      if (sidebars.get(id) === undefined && sidebar.sidebar !== null) takeSidebar(sidebar);
    })
    .catch((error: unknown) => {
      asked.set(id, undefined);
      console.error("Lo couldn't ask for the timeline:", error);
    });
  if (!first) return;
  revisions()
    .list({ id })
    .then((view) => {
      if (view && !heard.get(id)) takeRevisions(view);
    })
    .catch((error: unknown) => console.error("Lo couldn't ask about a tab's revisions:", error));
}
