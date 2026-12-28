// Each view's timeline in the window: what main last sent of it and what of that is on screen,
// what goes beside its description, the tab's revisions, the row the keyboard is on, the hidden
// comments the reader chose to show, the rows they expanded and the threads that show under a review
// of many. Each is kept with its tab and goes when the tab closes. What main sends while the
// timeline is on screen waits for the reader's next key, click or scroll, unless it's what their own
// write changed (`holding.ts`). Its first rows wait a moment for the posts among them, so none
// changes its size once it's drawn.

import { KEY_EVENT } from '@lo/ui/commands';

import { type PostRef, type PullWrite, readyPosts } from '../../comments/window/shared.ts';
import type { ComparisonView } from '../../revisions/contract.ts';
import { type PullTab, tabState } from '../../tab/window/shared.ts';
import type { Sidebar, SidebarView, Timeline, TimelineView } from '../contract.ts';
import { atOnce, CLAIM_FOR, type Claim, holding, stillToCome } from './holding.ts';
import { main, revisions } from './main.ts';
import type { Front } from './reviews.ts';
import { loginOf } from './yours.ts';

/** What main last sent of each view's timeline. */
export const timelines = tabState<TimelineView | undefined>(() => undefined);
/** What of it is on screen: what main last sent, or, while the reader looks, what came before. */
export const shownTimelines = tabState<TimelineView | undefined>(() => undefined);
/** The reader's own writes whose change each view's timeline shows at once, as it comes. */
const claims = tabState<readonly Claim[]>(() => []);
/** The views whose timeline is on screen. */
const looked = new Set<string>();
export const sidebars = tabState<Sidebar | undefined>(() => undefined);
export const comparisons = tabState<ComparisonView | undefined>(() => undefined);
/** The row the keyboard is on, by its key: the first row until the reader moves. */
export const focusedRows = tabState<string | undefined>(() => undefined);
/** The hidden comments and reviews the reader chose to show, by their keys. */
export const shownHidden = tabState<ReadonlySet<string>>(() => new Set());
/** The rows that stand for several events the reader expanded, by their keys. */
export const expandedRows = tabState<ReadonlySet<string>>(() => new Set());
/** Which threads show under each review of many before the rest, as `withThreads` keeps them. */
export const fronts = tabState<Front>(() => new Map());

/** What takes each view's reading place as its timeline changes on screen. */
const placeTakers = new Map<string, () => void>();

/**
 * Says `take` takes where the reader is in view `view`'s timeline, just before what main sent goes
 * on screen, until the returned function.
 */
export function beforeShowing(view: string, take: () => void): () => void {
  placeTakers.set(view, take);
  return () => {
    if (placeTakers.get(view) === take) placeTakers.delete(view);
  };
}

/** Puts what main last sent of view `id`'s timeline on screen. */
function show(id: string): void {
  const view = timelines.get(id);
  if (view === undefined || view === shownTimelines.get(id)) return;
  placeTakers.get(id)?.();
  shownTimelines.set(id, view);
  const waiting = claims.get(id);
  if (waiting.length > 0) claims.set(id, stillToCome(waiting, view.timeline, Date.now()));
}

export function takeTimeline(view: TimelineView): void {
  timelines.set(view.id, view);
  const go = atOnce(
    view,
    shownTimelines.get(view.id),
    looked.has(view.id),
    claims.get(view.id),
    Date.now(),
  );
  if (!go) return;
  const pull = asked.get(view.id);
  if (!pull || !view.timeline || shownTimelines.get(view.id)?.timeline) show(view.id);
  else if (!readying.has(view.id)) {
    readying.add(view.id);
    void readyPosts(view.id, pull, firstPosts(view.timeline)).then(() => {
      readying.delete(view.id);
      show(view.id);
    });
  }
}

/** The views whose first rows wait for their posts. */
const readying = new Set<string>();

/** How many posts are made ready before a timeline's first rows: more than fill a tall window. */
const FIRST_POSTS = 8;

/** The first posts of `timeline` with a text to draw, its description first. */
function firstPosts({ description, items }: Timeline): { post: PostRef; markdown: string }[] {
  const posts: { post: PostRef; markdown: string }[] = [
    { post: { kind: 'description' }, markdown: description.body },
  ];
  for (const { item } of items) {
    if (posts.length > FIRST_POSTS) break;
    const said =
      item.kind === 'comment' ? item.comment : item.kind === 'review' ? item.review : undefined;
    if (said) posts.push({ post: { kind: 'post', id: said.id }, markdown: said.body });
  }
  return posts.filter(({ markdown }) => markdown.trim() !== '');
}

/**
 * The reader's input that shows what came while they looked: a key, as the key listener tells the
 * focused element of it once it's their input (`KEY_EVENT`), those Lo's commands take among them
 * and a sequence's only as it ends; a click; or a scroll.
 */
const INPUT = [KEY_EVENT, 'pointerdown', 'wheel', 'touchstart'] as const;

/**
 * Has view `id`'s timeline show what's come since at the reader's next key, click or scroll, until
 * the returned function stops it.
 */
export function showHeldOnInput(id: string): () => void {
  const input = () => show(id);
  for (const type of INPUT) document.addEventListener(type, input, true);
  return () => {
    for (const type of INPUT) document.removeEventListener(type, input, true);
  };
}

/**
 * Says whether view `id`'s timeline is on screen. What comes while it isn't goes on screen at once,
 * and so does what came while it was, as it goes.
 */
export function setLooked(id: string, on: boolean): void {
  if (on) looked.add(id);
  else {
    looked.delete(id);
    show(id);
  }
}

/**
 * GitHub took the reader's `write` to view `view`'s pull request: what it changes in the timeline
 * goes on screen as it comes, and with it what came before, for a minute at most.
 */
export function claim(view: string, write: PullWrite): void {
  const shown = shownTimelines.get(view)?.timeline;
  const by = loginOf(view);
  const had = write.kind === 'posted' ? holding(shown, write.text, by) : 0;
  const after = shown?.items.at(-1)?.cursor;
  claims.update(view, (waiting) => [
    ...waiting,
    { write, until: Date.now() + CLAIM_FOR, had, after, by },
  ]);
  // It may be here already, held.
  show(view);
}

export function takeSidebar(view: SidebarView): void {
  sidebars.set(view.id, view.sidebar ?? undefined);
}

export function takeRevisions(view: ComparisonView): void {
  comparisons.set(view.id, view);
}

/** The pull request of each view whose timeline main was asked for. */
const asked = new Map<string, PullTab>();

/**
 * The timeline of `tab` is shown: main reads it, the first time, and answers with what it has,
 * which fills in what it hasn't sent yet; the tab's revisions likewise.
 */
export function showTimeline(tab: PullTab): void {
  const { id } = tab;
  if (asked.has(id)) return;
  asked.set(id, tab);
  main()
    .show({ id })
    .then(({ timeline, sidebar }) => {
      if (timelines.get(id) === undefined) takeTimeline(timeline);
      if (sidebars.get(id) === undefined && sidebar.sidebar !== null) takeSidebar(sidebar);
    })
    .catch((error: unknown) => {
      asked.delete(id);
      console.error("Lo couldn't ask for the timeline:", error);
    });
  revisions()
    .list({ id })
    .then((view) => {
      if (view && comparisons.get(id) === undefined) takeRevisions(view);
    })
    .catch((error: unknown) => console.error("Lo couldn't ask about a tab's revisions:", error));
}
