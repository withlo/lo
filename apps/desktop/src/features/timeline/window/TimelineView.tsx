// A pull request's timeline, the third of its tab's middle views: the description card, then
// everything that happened to the pull request, oldest first, as GitHub lists it, and at its end
// the box that comments on the pull request itself. Main reads it the first time it's shown, and
// keeps it current; a long one draws its newest page while the older events are read. `c` before
// it's read opens the box under the first of its skeleton's rows, and the rows come above it. What
// comes while it's on screen and would move something there is held, and a button says what's new
// until the reader has seen it, which shows it; the row they're reading stays where it is as it
// comes. The keyboard moves between its rows (`j`, `k`), the list being one focusable element with
// the row the keyboard is on as its active descendant. Posts draw through the comments' `Post`, from
// GitHub's rendering of them; your own comments have Edit and Delete, and an edit's box is drawn in
// the comment's card. With code beside, the diff follows the review the keyboard is on to its first
// comment.

import {
  Countdown,
  EmptyState,
  keepEnd,
  Label,
  Problem,
  swapIn,
  Timeline,
  TimelineChecks,
  TimelineComment,
  TimelineDescription,
  TimelineEvent,
  TimelineForcePush,
  TimelineLink,
  TimelineMoreThreads,
  TimelineName,
  TimelineNews,
  TimelineOlder,
  TimelinePush,
  TimelineEnd,
  TimelineReview,
  TimelineSkeleton,
  TimelineThread,
  TimelineUnread,
  isSelected,
  useReadyPicture,
  type AvatarSize,
  type ProblemAction,
  type TimelineCommit,
  type TimelineHidden,
  type TimelineLinks,
  type TimelineThreadWords,
} from '@lo/ui';
import { keyLabels, NO_TARGET, setScopeSource, type Entry } from '@lo/ui/commands';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';

import { useMenuTarget } from '../../../window/commands/menus.tsx';
import { focusAgain, registry, setMiddle, useKeys } from '../../../window/commands/registry.ts';
import { explain, REMEDY_LABELS, remedyOf } from '../../../window/explain.ts';
import { avatarImage, loginImage } from '../../../window/images.ts';
import { signInAgain, signInAsk, useSignedIn } from '../../accounts/window/shared.ts';
import {
  Post,
  type PostPull,
  type PullComment,
  PullCommentBox,
  PullCommentEdit,
  PullCommentNote,
  type ReviewLine,
  settleSent,
  useBoxAhead,
  useDeletedOnPull,
  useEditsOnPull,
  useReviewThreads,
  useReviewWaits,
  useSentOnPull,
} from '../../comments/window/shared.ts';
import { FindInPage } from '../../find/window/shared.ts';
import { followLink } from '../../open/window/shared.ts';
import {
  besideNow,
  focusNowhereFor,
  MiddlePlaceholder,
  showMiddle,
  tabState,
  useLogin,
  usePull,
  useRunLayers,
  useTabState,
  viewsShown,
  withoutBidi,
  type PullTab,
} from '../../tab/window/shared.ts';
import { settleReview, useSentReview } from '../../review/window/shared.ts';
import type { TimelineView } from '../contract.ts';
import {
  canExpand,
  compare,
  focusRow,
  hasCode,
  inStop,
  isExpanded,
  isUnread,
  keptRow,
  keyTarget,
  pressRow,
  READING,
  readThreadsAgain,
  revealHidden,
  rowTarget,
  setDrawn,
  showRow,
  showRowInDiff,
  stillHidden,
  type DrawnTimeline,
} from './actions.ts';
import { main, tabs } from './main.ts';
import type { News } from './news.ts';
import {
  endsAbove,
  keepPlace,
  movesNothing,
  openAt,
  placeLeft,
  readingPlace,
  type ReadingPlace,
  seenIn,
} from './place.ts';
import { reviewOf, withThreads } from './reviews.ts';
import {
  commitPage,
  GHOST,
  isBot,
  keepSame,
  numberOf,
  rowFor,
  rowNamed,
  type ForcePush,
  type Part,
  type Person,
  type Row,
} from './rows.ts';
import { reviewKey, sentRows } from './sent.ts';
import {
  expandedRows,
  focusedRows,
  fronts,
  look,
  lookAgain,
  newsIn,
  NO_ROWS,
  places,
  readingAgain,
  revisionsIn,
  ringedRows,
  rowsIn,
  shownHidden,
  shownThreads,
  shownTimelines,
  showTimeline,
  sidebars,
  takeReviewThreads,
  timelines,
  unseen,
  unseenReplies,
} from './store.ts';
import { when } from './words.ts';
import { commentIn, isYours } from './yours.ts';

/**
 * Whether focus is in the view itself, or nowhere in particular for it, so the timeline can take it
 * as it comes on screen.
 */
function focusIsFree(own: HTMLElement | null): boolean {
  return (own !== null && own.contains(document.activeElement)) || focusNowhereFor(own);
}

/** The id of the timeline among the tab's middle views. */
export const TIMELINE_VIEW = 'timeline.view';

/**
 * While `shown`, makes `own` the middle view `Esc` gives focus back to, on `home`, and gives it
 * focus, with `here` saying where the tab is in it, for history.
 */
function useMiddle(
  shown: boolean,
  own: () => HTMLElement | null,
  home: () => HTMLElement | null,
  here: () => Entry | undefined = () => undefined,
): void {
  useEffect(() => {
    if (!shown) return undefined;
    const focus = () => home()?.focus({ preventScroll: true });
    if (focusIsFree(own())) focusAgain(own(), focus);
    return setMiddle({ focus, root: own, holds: (element) => element === home(), here });
    // `own`, `home` and `here` only read refs.
  }, [shown]);
}

/** The time, again each minute while the view is on screen, for "3 d ago". */
function useNow(shown: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!shown) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [shown]);
  return now;
}

/** When what `row` says happened did, each time it says: none, for a row that says no time. */
function timesOf(row: Row): readonly string[] {
  if (row.kind === 'forcePush') return [row.at, ...row.pushes.map(({ at }) => at)];
  return 'at' in row && row.at !== undefined ? [row.at] : [];
}

/**
 * Gives the time each row is drawn as of: `now`, or the time it was last drawn as of while its words
 * for when it was are the same. So as time goes on, and each time the timeline comes back on screen,
 * the rows whose words change are drawn again, and no others.
 */
function useAsOf(now: number): (row: Row) => number {
  const drawn = useRef(new Map<string, number>());
  return (row) => {
    const was = drawn.current.get(row.key);
    if (was !== undefined && timesOf(row).every((at) => when(at, was) === when(at, now))) {
      return was;
    }
    drawn.current.set(row.key, now);
    return now;
  };
}

/** A pull request's tab's timeline, or why it has none. */
export function TimelineMiddle({ tab, shown }: { tab: PullTab; shown: boolean }) {
  if (tab.run) {
    return (
      <Note shown={shown}>
        <NoneInRun tab={tab} />
      </Note>
    );
  }
  return (
    <>
      <TimelineOf tab={tab} shown={shown} />
      {shown && <ThreadsRead tab={tab.id} />}
    </>
  );
}

/**
 * Follows the threads under the reviews of tab `tab`'s timeline, for as long as it's drawn: only while
 * the timeline is on screen, so what's done in the diff meanwhile draws nothing here. It comes after
 * the timeline, whose place is known by the time it takes them.
 */
function ThreadsRead({ tab }: { tab: string }) {
  const threads = useReviewThreads(tab);
  // Before it's painted, so a timeline that comes back is never drawn as its threads were.
  useLayoutEffect(() => takeReviewThreads(tab, threads), [tab, threads]);
  return null;
}

/** What the middle shows in place of the timeline, which `Esc` gives focus to. */
function Note({ shown, children }: { shown: boolean; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useMiddle(
    shown,
    () => root.current,
    () => root.current,
  );
  return (
    <div ref={root} tabIndex={-1} className="h-full outline-none" data-lo-timeline="note">
      {children}
    </div>
  );
}

/** A run of a stack's layers on screen as one diff has no timeline: each layer has its own. */
function NoneInRun({ tab }: { tab: PullTab }) {
  useKeys();
  const layers = useRunLayers(tab.id);
  return (
    <EmptyState
      icon="layers"
      title={`No timeline for ${layers}`}
      line="Each layer has its own."
      actions={[{ command: 'stacks.back', label: 'Show single layer' }]}
    />
  );
}

/**
 * A timeline that couldn't be read, with nothing read before: why, by its cause, with what GitHub or
 * the system said behind Details, and when main tries again, counted down, where it knows. What it
 * offers follows the cause: a sign-in, for an account signed out or one that can't see it; nothing,
 * while the rate limit holds, whose reset time the reason says; else Try now, or Try again where
 * main doesn't say when, which reads it at once, busy until main's read has answered. While the
 * account's poller reads nothing, the tab's banner says the wait and has the way to try again, so
 * this has neither.
 */
function Failed({ tab, view }: { tab: PullTab; view: TimelineView | undefined }) {
  const [trying, setTrying] = useState(false);
  const cause = view?.cause ? explain(view.cause) : undefined;
  const remedy = view?.cause ? remedyOf(view.cause) : 'tryAgain';
  const retryAt = remedy === 'tryAgain' ? (view?.retryAt ?? undefined) : undefined;
  const stalled = view?.stalled ?? false;
  const action: ProblemAction | undefined =
    stalled || remedy === 'none'
      ? undefined
      : remedy === 'tryAgain'
        ? {
            label: retryAt === undefined ? REMEDY_LABELS.tryAgain : 'Try now',
            busy: trying,
            working: 'Trying…',
            onClick: () => {
              setTrying(true);
              main()
                .retry({ id: tab.id })
                .catch((error: unknown) =>
                  console.error("Lo couldn't read the timeline again:", error),
                )
                .finally(() => setTrying(false));
            },
          }
        : {
            label: REMEDY_LABELS[remedy],
            onClick: () =>
              remedy === 'signInAgain'
                ? signInAgain()
                : registry().run('accounts.addAccount', NO_TARGET),
          };
  return (
    <Problem
      layout="view"
      title="Can’t show the timeline"
      reason={
        retryAt === undefined ? (
          cause
        ) : (
          <>
            {cause}
            {cause !== undefined && ' '}Retrying <Countdown at={retryAt} />.
          </>
        )
      }
      action={action}
      details={view?.details ? withoutBidi(view.details) : undefined}
    />
  );
}

/**
 * A timeline read as no one, which shows only to an account. It asks to sign in while no account
 * is signed in, and to add one while one is, and its button does that, named as it is now.
 */
function SignIn() {
  useKeys();
  const ask = signInAsk('see comments', useSignedIn());
  return <EmptyState icon="user-round" title={ask.title} actions={[ask.command]} />;
}

function TimelineOf({ tab, shown }: { tab: PullTab; shown: boolean }) {
  useEffect(() => {
    if (shown) showTimeline(tab);
  }, [tab, shown]);
  const view = useTabState(shownTimelines, tab.id);
  // What its rows are made from beside it (`rowsIn`).
  useTabState(sidebars, tab.id);
  useTabState(revisionsIn, tab.id);
  const author = usePull(tab.id)?.header?.author ?? undefined;
  const timeline = view?.timeline ?? undefined;
  const status = view?.status;
  const made = view?.timeline ? rowsIn(view) : undefined;
  const { rows, landed } = useSent(tab.id, timeline, made ?? NO_ROWS, author);
  const threads = useTabState(shownThreads, tab.id);
  const expanded = useTabState(expandedRows, tab.id);
  const front = useTabState(fronts, tab.id);
  const drawn = useRef(NO_ROWS);
  const lined = useMemo(() => {
    drawn.current = keepSame(drawn.current, withThreads(rows, threads, front, expanded));
    return drawn.current;
  }, [rows, threads, front, expanded]);
  // The box at its end was asked for before the timeline was read.
  const ahead = useBoxAhead(tab.id);
  switch (status) {
    case 'signIn':
      return (
        <Note shown={shown}>
          <SignIn />
        </Note>
      );
    case 'run':
      return (
        <Note shown={shown}>
          <NoneInRun tab={tab} />
        </Note>
      );
    case 'failed':
      if (!ahead) {
        return (
          <Note shown={shown}>
            <Failed tab={tab} view={view} />
          </Note>
        );
      }
      break;
    case 'loading':
    case 'ready':
    case undefined:
      break;
    default:
      status satisfies never;
  }
  const lead =
    status === 'failed' ? (
      <Failed tab={tab} view={view} />
    ) : ahead ? (
      <div aria-hidden="true">
        <TimelineSkeleton short />
      </div>
    ) : (
      <MiddlePlaceholder tab={tab} status={READING} skeleton={<TimelineSkeleton />} />
    );
  return (
    <Rows tab={tab} shown={shown} rows={lined} lead={made ? undefined : lead} landed={landed} />
  );
}

/** The rows of tab `tab`'s timeline, with what the reader's writes on the pull request change. */
interface WithSent {
  readonly rows: readonly Row[];
  /** The row of GitHub's copy that took each sent one's place, by the sent row's key. */
  readonly landed: ReadonlyMap<string, string>;
}

const NONE_LANDED: WithSent['landed'] = new Map();

/**
 * `made`, tab `tab`'s rows from the timeline on screen, `timeline`, with the reader's comments sent
 * from the box at its end, and the review they submitted, that it doesn't show yet as its last rows,
 * and their comments there with the text of edits it doesn't show yet: each until it shows GitHub's
 * copy, which takes its place with nothing moving. Those they deleted are gone, unless Lo has looked
 * for one and still found it. `author` opened the pull request.
 */
function useSent(
  tab: string,
  timeline: TimelineView['timeline'] | undefined,
  made: readonly Row[],
  author: string | undefined,
): WithSent {
  const sent = useSentOnPull(tab);
  const review = useSentReview(tab);
  const revision = useTabState(revisionsIn, tab, (now) => review && numberOf(now, review.on));
  const waits = useReviewWaits(tab);
  const login = useLogin(tab);
  const added = useMemo(() => {
    if (sent.length === 0 && !review) return undefined;
    const me = login === undefined ? undefined : { login, type: 'User' };
    const byAuthor = login !== undefined && login.toLowerCase() === author?.toLowerCase();
    const submitted = review && { review, revision };
    return sentRows(sent, timeline, made, me, byAuthor, submitted, waits);
  }, [sent, review, revision, timeline, made, login, author, waits]);
  // The ones it shows are let go.
  useLayoutEffect(() => {
    if (!added) return;
    settleSent(tab, added.shown);
    if (review && added.shown.has(reviewKey(review))) settleReview(tab, review.wentAt);
  }, [tab, added, review]);
  const deleted = useDeletedOnPull(tab);
  return useMemo(() => {
    const left =
      deleted.size === 0
        ? made
        : made.flatMap((row) => {
            if (row.kind !== 'comment' || !deleted.has(row.id)) return [row];
            const going = deleted.get(row.id);
            return going ? [{ ...row, going }] : [];
          });
    if (!added) return { rows: left, landed: NONE_LANDED };
    const { edits } = added;
    const rows =
      edits.size === 0
        ? left
        : left.map((row) => {
            const edited = row.kind === 'comment' ? edits.get(row.id) : undefined;
            if (edited === undefined) return row;
            const going = (row.kind === 'comment' && row.going) || edited.going;
            return { ...row, body: edited.text, going, ahead: true };
          });
    return { rows: [...rows, ...added.rows], landed: added.landed };
  }, [made, added, deleted]);
}

/** Where the button that says what's new is, and what it shows. */
interface NewsSpot {
  /** The end of the events is out of sight above the pane, as under a box taller than it. */
  readonly above: boolean;
  /** The box at the end has focus, where the button's key is typed. */
  readonly writing: boolean;
}

/** Each tab's, at first with the end of the events in sight or under the pane, and focus in the list. */
const spots = tabState<NewsSpot>(() => ({ above: false, writing: false }));

/**
 * What's new in tab `tab`'s timeline that the reader hasn't seen, while it's `shown`, and where the
 * button that says it is: for what draws that alone, so a long timeline's rows aren't drawn again
 * each time something is held or seen.
 */
function useNews(tab: string, shown: boolean): NewsSpot & { readonly news: News | undefined } {
  // What's said changes with what main sent, what's drawn of it and what's been seen.
  useTabState(timelines, tab);
  useTabState(shownTimelines, tab);
  useTabState(unseen, tab);
  useTabState(unseenReplies, tab);
  const spot = useTabState(spots, tab);
  return { news: shown ? newsIn(tab) : undefined, ...spot };
}

/** The button that says what's new in tab `tab`'s timeline, where `find` finds that it goes. */
function NewsButton({ tab, shown, find }: { tab: string; shown: boolean; find: () => void }) {
  const { news, above, writing } = useNews(tab, shown);
  const says = news?.says;
  useLayoutEffect(find, [find, says]);
  return <TimelineNews command={NEXT_NEW} says={says} above={above} chip={!writing} />;
}

/** The box at the end of tab `tab`'s timeline, by its `marker`, where what's new may be said too. */
function BoxAtEnd({
  tab,
  shown,
  marker,
  leave,
}: {
  tab: PullTab;
  shown: boolean;
  marker: { readonly login: string; readonly image: string | undefined };
  leave: () => void;
}) {
  const { news, above } = useNews(tab.id, shown);
  return (
    <TimelineEnd
      marker={marker}
      news={news && above ? { command: NEXT_NEW, says: news.says } : undefined}
    >
      <PullCommentBox tab={tab} leave={leave} keys={keysOf('timeline.comment')} />
    </TimelineEnd>
  );
}

/**
 * While `shown`, what main sends of tab `tab`'s timeline is held where it would move what's on
 * screen in `root`; and as it goes on screen, what the reader looks at stays where it is, `rows`
 * being what's drawn. `end` holds the box at its end. Returns what finds where the button that says
 * what's new goes.
 */
function useHolding(
  tab: string,
  shown: boolean,
  root: RefObject<HTMLDivElement | null>,
  rows: readonly Row[],
  end: RefObject<HTMLDivElement | null>,
): () => void {
  const place = useRef<ReadingPlace | undefined>(undefined);
  const findSpot = useCallback(() => {
    if (!root.current || newsIn(tab) === undefined) return;
    const above = endsAbove(root.current);
    const writing = end.current?.contains(document.activeElement) ?? false;
    const was = spots.get(tab);
    if (was.above !== above || was.writing !== writing) spots.set(tab, { above, writing });
  }, [tab, root, end]);
  // Before it's painted, so what's on screen as it comes back is never said to be new.
  useLayoutEffect(() => {
    const own = root.current;
    if (!shown || !own) return undefined;
    const stop = look(tab, {
      take: () => {
        place.current = readingPlace(own, focusedRows.get(tab));
      },
      still: (changes) => movesNothing(own, changes),
      seen: (keys) => seenIn(own, keys),
    });
    const moved = () => {
      lookAgain(tab);
      findSpot();
    };
    moved();
    /** The frame that looks again after a scroll, however many there are in it. */
    let frame: number | undefined;
    const scrolled = () => {
      frame ??= requestAnimationFrame(() => {
        frame = undefined;
        moved();
      });
    };
    own.addEventListener('scroll', scrolled, { passive: true });
    for (const type of FOCUS) own.addEventListener(type, findSpot);
    const sized = new ResizeObserver(moved);
    sized.observe(own);
    return () => {
      own.removeEventListener('scroll', scrolled);
      if (frame !== undefined) cancelAnimationFrame(frame);
      for (const type of FOCUS) own.removeEventListener(type, findSpot);
      sized.disconnect();
      stop();
    };
  }, [tab, shown, root, findSpot]);
  // Each time it's drawn, as a place taken for rows that turn out the same is no place later.
  useLayoutEffect(() => {
    const kept = place.current;
    place.current = undefined;
    if (kept && root.current) keepPlace(root.current, kept, rows);
  });
  useLayoutEffect(() => {
    if (shown) lookAgain(tab);
  }, [tab, shown, rows]);
  useLayoutEffect(findSpot, [findSpot, rows]);
  return findSpot;
}

/** What says focus came into the timeline, or left it. */
const FOCUS = ['focusin', 'focusout'] as const;

/**
 * As tab `tab`'s rows become `rows`, the keyboard stays on its row, or on the one that stands for it
 * with others since, or, once that's gone, as after your `dd` or a delete that came while you
 * looked, moves to its neighbour, with nothing scrolled: never back to the first row. A comment just
 * sent from the box at the end takes the keyboard as it comes, while focus is in the timeline,
 * `root`, as in that box: `Esc` there goes to it. GitHub's copy of it, which takes its row's place
 * (`landed`), takes the keyboard from it. `put` holds the row it was put on as its own went, which
 * the reader didn't go to.
 */
function useKeptRow(
  tab: string,
  rows: readonly Row[],
  landed: ReadonlyMap<string, string>,
  root: RefObject<HTMLElement | null>,
  put: RefObject<string | undefined>,
): void {
  const before = useRef(rows);
  useLayoutEffect(() => {
    const was = before.current;
    before.current = rows;
    const key = focusedRows.get(tab);
    const sent = rows.find(
      (row) => row.kind === 'sent' && !was.some((each) => each.key === row.key),
    );
    if (sent && root.current?.contains(document.activeElement) === true) {
      focusedRows.set(tab, sent.key);
      return;
    }
    if (key === undefined || rows.some((row) => row.key === key)) return;
    const there = landed.get(key) ?? rowNamed(rows, key)?.key;
    // Not drawn before either, as the row it was on before a restart while its rows are read.
    if (there === undefined && !was.some((row) => row.key === key)) return;
    const kept = there ?? keptRow(was, rows, key);
    if (there === undefined) put.current = kept;
    focusedRows.set(tab, kept);
  }, [tab, rows, landed, root, put]);
}

/**
 * Opens tab `tab`'s timeline, scrolled in `root`, where the reader last was in it, once its `rows` are
 * `there`, unless they're writing in the box at its end already (`ahead`); and keeps where they are
 * from then on: as they stop scrolling, and as it goes from the screen. Returns what has it wait no
 * more for the post they were in to be drawn, to go there, as something else is shown.
 */
function useLastPlace(
  tab: string,
  root: RefObject<HTMLDivElement | null>,
  rows: readonly Row[],
  there: boolean,
  ahead: boolean,
): () => void {
  const waits = useRef<{ stop(): void } | undefined>(undefined);
  useLayoutEffect(() => {
    const own = root.current;
    if (!there || !own) return undefined;
    const last = places.get(tab);
    // On a thread's line that isn't read yet, at its review.
    const at = last && { ...last, key: rowFor(rows, last.key)?.key ?? last.key };
    const opening = at && !ahead ? openAt(own, at, rows) : undefined;
    waits.current = opening;
    const keep = () => {
      // Until the post they were in is drawn, they're where they left it still.
      if (!opening?.coming()) places.set(tab, placeLeft(own, focusedRows.get(tab)));
    };
    own.addEventListener('scrollend', keep);
    return () => {
      own.removeEventListener('scrollend', keep);
      opening?.stop();
      keep();
    };
    // Only as they come: `rows` are those, and `ahead` says how the box was then.
  }, [tab, root, there]);
  return useCallback(() => waits.current?.stop(), []);
}

/**
 * The key each row of GitHub's copies is drawn under, by its own: that of the sent row whose place it
 * took (`landed`), for as long as the timeline is drawn. So it's drawn into the same card, and a
 * video playing in it plays on. `rows` are what's drawn.
 */
function useDrawnAs(
  rows: readonly Row[],
  landed: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
  const taken = useRef(new Map<string, string>());
  return useMemo(() => {
    for (const [sent, copy] of landed) taken.current.set(sent, copy);
    // Never one that's drawn itself, as where what took its place turns out to be another.
    for (const { key } of rows) taken.current.delete(key);
    return new Map([...taken.current].map(([sent, copy]) => [copy, sent]));
  }, [rows, landed]);
}

/** The command that shows what's new and goes to it. */
const NEXT_NEW = 'timeline.nextNew';

/** The first keys command `id` has now, as this system shows them, if it has any. */
function keysOf(id: string): string[] | undefined {
  const [first] = registry().keysOf(id);
  return first && keyLabels(first, registry().system);
}

/**
 * As a timeline's rows take the place of what waited for them, they come in one Swap, with the box
 * at its end, in `end`, unless it was there before them, `ahead`. The list and the box stay as they
 * are, with their focus.
 */
function useRowsCome(
  waiting: boolean,
  ahead: boolean,
  list: RefObject<HTMLElement | null>,
  end: RefObject<HTMLElement | null>,
): void {
  const waited = useRef(waiting);
  useLayoutEffect(() => {
    const came = waited.current && !waiting;
    waited.current = waiting;
    if (!came) return undefined;
    const stops = [list.current, ahead ? null : end.current].map((each) => each && swapIn(each));
    return () => {
      for (const stop of stops) stop?.();
    };
    // Only as they come: `ahead` says how the box was then.
  }, [waiting]);
}

/**
 * The timeline's rows, in a list the keyboard moves through, and the box at its end. While they're
 * read, `lead` stands in their place, with the comments sent meanwhile under it, and the box only
 * once it's been asked for.
 */
function Rows({
  tab,
  shown,
  rows,
  lead,
  landed,
}: {
  tab: PullTab;
  shown: boolean;
  rows: readonly Row[];
  /** What stands in the rows' place while they're read, or couldn't be. */
  lead: ReactNode;
  /** The row of GitHub's copy that took each sent one's place, by the sent row's key. */
  landed: ReadonlyMap<string, string>;
}) {
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const waiting = lead !== undefined;
  const ahead = useBoxAhead(tab.id);
  const kept = useTabState(focusedRows, tab.id);
  const ringed = useTabState(ringedRows, tab.id);
  // The keyboard on a comment just sent is on GitHub's copy of it, which took its place.
  const on = kept === undefined ? undefined : (landed.get(kept) ?? kept);
  const focused = (rowFor(rows, on) ?? rows[0])?.key;
  const asOf = useAsOf(useNow(shown));
  useTabState(shownHidden, tab.id);
  useTabState(expandedRows, tab.id);
  const trying = useTabState(readingAgain, tab.id);
  const login = useLogin(tab.id);
  const ends = !waiting || ahead;
  // The marker by the box at its end, which a comment it sends is drawn with from its first frame.
  const marker = login === undefined || !ends ? undefined : loginImage(login, 'xl');
  useReadyPicture(marker);
  const edits = useEditsOnPull(tab.id);
  // What its end loses on screen, as the box there shrinks, sends or closes, stays as room there,
  // which goes as the reader scrolls it off screen, and so does what was under the box as rows come
  // above it: not for a skeleton alone, which its rows may be shorter than.
  useLayoutEffect(() => (root.current && ends ? keepEnd(root.current) : undefined), [ends]);
  // Before what's on screen is looked at, for what the reader has seen of what's new.
  const stayPut = useLastPlace(tab.id, root, rows, !waiting, ahead);
  const findSpot = useHolding(tab.id, shown, root, rows, end);
  const put = useRef<string | undefined>(undefined);
  useKeptRow(tab.id, rows, landed, root, put);
  const drawnAs = useDrawnAs(rows, landed);
  useRowsCome(waiting, ahead, list, end);
  const { owner, repo, number } = tab;
  const pull = useMemo<PostPull>(() => ({ owner, repo, number }), [owner, repo, number]);
  const links = useMemo<TimelineLinks>(
    () => ({ commit: (oid) => commitPage(`${owner}/${repo}`, oid), follow: followLink }),
    [owner, repo],
  );
  const drawn = useMemo(() => ({ tab, rows, list: () => list.current }), [tab, rows]);
  const latest = useRef<DrawnTimeline>(drawn);
  latest.current = drawn;
  // The timeline is a place in the tab's history, at the row the keyboard is on, so a file opened
  // from it, or code a review showed, has a way back to it.
  useEffect(
    () =>
      registry().history.register(tab.id, 'timeline', (at) => {
        const timeline = latest.current;
        const there = viewsShown(tab.id).includes(TIMELINE_VIEW);
        const row = at.kind === 'row' ? rowFor(timeline.rows, at.row) : undefined;
        // With the keyboard on it still, the timeline is as the tab left it, scrolled where it was.
        if (row && row.key !== focusedRows.get(tab.id)) focusRow(timeline, row.key);
        showMiddle(tab.id, TIMELINE_VIEW);
        // On screen already, beside the code, it takes focus back itself.
        if (there) timeline.list()?.focus({ preventScroll: true });
        return true;
      }),
    [tab.id],
  );
  useMiddle(
    shown,
    () => root.current,
    () => list.current,
    () => ({ view: 'timeline', at: rowTarget(latest.current) }),
  );
  // With code beside, the keyboard landing on a review or a thread under it, by a key or a click,
  // has the diff follow it: focus stays on the timeline, and history records nothing. Not where it's
  // put as its row goes, nor on the row it was on as the timeline opens, since neither is anything
  // the reader asked to see.
  const followed = useRef(on);
  useEffect(() => {
    const row = rows.find((each) => each.key === on);
    const was = followed.current;
    if (!row || on === was) return;
    followed.current = on;
    const isPut = on === put.current;
    if (isPut) put.current = undefined;
    // GitHub's copy of the row it was on is the same event.
    const isCopy = was !== undefined && landed.get(was) === on;
    if (!shown || isPut || isCopy || !besideNow()) return;
    if (!root.current?.contains(document.activeElement)) return;
    if (hasCode(row)) showRowInDiff(tab, row, 'follow');
  }, [tab, shown, on, rows, landed]);
  // While it's on screen, the keys act on it, on the row the keyboard is on.
  useLayoutEffect(() => (shown ? setDrawn(drawn) : undefined), [shown, drawn]);
  useEffect(() => {
    const own = root.current;
    return own ? setScopeSource(own, { target: () => keyTarget(drawn) }) : undefined;
  }, [drawn]);
  const leave = useCallback(() => list.current?.focus({ preventScroll: true }), []);
  // The same for as long as it's drawn, so a row is drawn again only as it changes.
  const acts = useMemo<RowActs>(
    () => ({
      press: (row, event) => {
        const timeline = latest.current;
        // The keyboard moves to what was clicked, which stays where it is on screen.
        focusedRows.set(timeline.tab.id, row.key);
        ringedRows.set(timeline.tab.id, false);
        // A link or button clicked in the row keeps focus, for what it does.
        if (inStop(event.target)) return;
        // Asked before focus moves, which could take the selection with it.
        const dragged = isSelected(event.currentTarget);
        timeline.list()?.focus({ preventScroll: true });
        // A line under a review does what it's for wherever it's pressed, but for a drag over its
        // words, which selects them.
        if (!dragged) pressRow(row, timeline);
      },
      reveal: (row) => revealHidden(latest.current, row.key),
      showInDiff: (row) => showRowInDiff(latest.current.tab, row, 'go'),
      readAgain: () => readThreadsAgain(latest.current),
      show(row) {
        stayPut();
        showRow(latest.current, row.key);
      },
      leave,
    }),
    [leave, stayPut],
  );
  // A right-click on a row: the row's menu, the keyboard moving to it, and nothing scrolling.
  const lastEvent = rows.findLastIndex((row) => !isUnder(row));
  const menu = useMenuTarget((event) => {
    const element = event.target instanceof Element ? event.target.closest('li[data-key]') : null;
    const key = element instanceof HTMLElement ? element.dataset['key'] : undefined;
    if (key === undefined || !rows.some((row) => row.key === key)) return undefined;
    focusedRows.set(tab.id, key);
    ringedRows.set(tab.id, false);
    list.current?.focus({ preventScroll: true });
    return { kind: 'row', row: key };
  });
  return (
    <>
      <div
        ref={root}
        // A skeleton is cut off at the pane's foot: a wait never scrolls.
        className={`relative h-full gutter-stable ${waiting && !ahead ? 'overflow-y-hidden' : 'overflow-y-auto'}`}
        data-lo-scope="timeline"
        {...menu}
      >
        <Timeline
          listRef={list}
          tabIndex={0}
          focused={focused}
          ringed={ringed}
          onBlur={(event) => {
            // Not as the window loses focus: the list keeps its own.
            const { target, currentTarget } = event;
            if (target !== currentTarget || document.activeElement === currentTarget) return;
            ringedRows.set(tab.id, false);
          }}
          links={links}
          aria-label="Timeline"
          aria-busy={waiting || undefined}
          lead={lead}
          news={!waiting && <NewsButton tab={tab.id} shown={shown} find={findSpot} />}
          end={
            login !== undefined &&
            ends && (
              <div ref={end}>
                <BoxAtEnd tab={tab} shown={shown} marker={{ login, image: marker }} leave={leave} />
              </div>
            )
          }
        >
          {rows.map((row, index) => (
            <RowOf
              key={drawnAs.get(row.key) ?? row.key}
              tab={tab}
              pull={pull}
              row={row}
              drawnAs={drawnAs.get(row.key) ?? row.key}
              last={isUnder(row) && !isUnder(rows[index + 1])}
              rail={index < lastEvent}
              now={asOf(row)}
              login={login}
              hidden={stillHidden(tab.id, row)}
              open={isExpanded(tab.id, row)}
              trying={trying && isUnread(row)}
              editing={row.kind === 'comment' && edits.has(row.id)}
              acts={acts}
            />
          ))}
        </Timeline>
      </div>
      <FindInPage
        tab={tab.id}
        view={TIMELINE_VIEW}
        shown={shown}
        of={waiting ? undefined : 'rows'}
        root={() => list.current}
        scroller={() => root.current}
        focus={(match) => {
          // The keyboard's on the row it's in.
          const row = match?.closest<HTMLElement>('li[data-key]')?.dataset['key'];
          if (row !== undefined) {
            focusedRows.set(tab.id, row);
            ringedRows.set(tab.id, true);
          }
          list.current?.focus({ preventScroll: true });
        }}
      />
    </>
  );
}

/** Whether `row` is a line under a review's card. */
function isUnder(row: Row | undefined): boolean {
  return row?.kind === 'thread' || row?.kind === 'moreThreads' || row?.kind === 'unread';
}

/** A label's color as `Label` takes it: none, for one GitHub gave that Lo doesn't take. */
function labelOf(label: { name: string; color: string | undefined }) {
  return { name: withoutBidi(label.name), color: label.color ?? '' };
}

/** A one-line event's sentence. */
function Sentence({ parts }: { parts: readonly Part[] }) {
  return (
    <span>
      {parts.map((part, at) => {
        switch (part.kind) {
          case 'text':
            return <span key={at}>{part.text}</span>;
          case 'name':
            return (
              <TimelineName key={at} bot={part.bot}>
                {withoutBidi(part.name)}
              </TimelineName>
            );
          case 'label':
            return (
              // With room between two lines of them, where a row that adds many wraps.
              <span key={at} className="inline-flex max-w-full py-2 align-middle">
                <Label color={part.color ?? ''}>{withoutBidi(part.name)}</Label>
              </span>
            );
          case 'code':
            return (
              <span key={at} className="text-fg code-small">
                {withoutBidi(part.text)}
              </span>
            );
          case 'link':
            return (
              <TimelineLink key={at} address={part.url}>
                <span className="code-small">{withoutBidi(part.code)}</span>
                {part.title !== undefined && (
                  <span className="text-fg"> {withoutBidi(part.title)}</span>
                )}
              </TimelineLink>
            );
          case 'quote':
            return (
              <span key={at} className="text-fg">
                {withoutBidi(part.text)}
              </span>
            );
          default:
            part satisfies never;
            return null;
        }
      })}
    </span>
  );
}

/** Who wrote a post, as its card says them, with their avatar drawn at `size`. */
function authorOf(author: Person = GHOST, size: AvatarSize = 'xl') {
  return {
    author: withoutBidi(author.login),
    bot: isBot(author),
    image: avatarImage(author, size),
  };
}

/** Who did something, as a push's line says them. */
function actorOf(actor: Person) {
  return { actor: withoutBidi(actor.login), bot: isBot(actor) };
}

/** When a post was written, and last edited, as its card says it. */
function writtenAt({ at, edited }: { at: string; edited: string | undefined }, now: number) {
  return { when: when(at, now), at, edited };
}

/** A revision's number as a tag shows it. */
function revisionOf(number: number | undefined): string | undefined {
  return number === undefined ? undefined : `r${number}`;
}

/** A thread under a review, as its line says it. */
function wordsOf(line: ReviewLine | undefined): TimelineThreadWords | undefined {
  if (!line) return undefined;
  const { path, words, last } = line;
  return {
    ...line,
    path: withoutBidi(path),
    words: withoutBidi(words),
    last: last === undefined ? undefined : withoutBidi(last),
  };
}

/** The commits a push brought, as its row lists them. */
function commitsOf(commits: Extract<Row, { kind: 'push' }>['commits']): TimelineCommit[] {
  return commits.map(({ oid, headline }) => ({ oid, headline: withoutBidi(headline) }));
}

/** What a force-push in tab `tab` did, and when, as its row says it. */
function forcedOf(
  tab: string,
  { at, before, after, revision, compare: pair }: ForcePush,
  now: number,
) {
  return {
    when: when(at, now),
    at,
    before,
    after,
    revision: revisionOf(revision),
    compare: pair && {
      from: `r${pair.from.number}`,
      to: `r${pair.to.number}`,
      onCompare: () => compare(tab, pair.from, pair.to),
    },
  };
}

/**
 * A comment of yours on the pull request: its edit's box and its note. Its Edit and Delete are in
 * its row's menu, from its `⋯` or a right-click.
 */
function yourComment(
  tab: PullTab,
  comment: PullComment,
  editing: boolean,
  { leave, show }: { leave: () => void; show: () => void },
): {
  mine: true;
  editing: ReactNode;
  note: ReactNode;
} {
  return {
    mine: true,
    editing: editing ? (
      <div data-lo-timeline="edit">
        <PullCommentEdit tab={tab} comment={comment.id} leave={leave} />
      </div>
    ) : undefined,
    note: <PullCommentNote tab={tab} comment={comment} show={show} />,
  };
}

/** What a press on a row, or on a button of it, does. */
interface RowActs {
  /** A click anywhere on `row`. */
  readonly press: (row: Row, event: MouseEvent<HTMLElement>) => void;
  /** Shows the hidden comment `row` is, focus going back to the list as its button goes. */
  readonly reveal: (row: Row) => void;
  /** "Show in diff", on a review whose threads have no lines yet. */
  readonly showInDiff: (row: Row) => void;
  /** "Try again", where comments couldn't be read. */
  readonly readAgain: () => void;
  /** Shows `row`, the keyboard on it, as a toast about it asks. */
  readonly show: (row: Row) => void;
  /** Gives focus back to the list, as an edit's box does as it goes. */
  readonly leave: () => void;
}

/** One row of the timeline, drawn again only as something it's given changes. */
const RowOf = memo(function RowOf({
  tab: pullTab,
  pull,
  row,
  drawnAs,
  last,
  rail,
  now,
  login,
  hidden: isHidden,
  open,
  trying,
  editing,
  acts,
}: {
  tab: PullTab;
  pull: PostPull;
  row: Row;
  /** The key it's drawn under: its own, or that of the sent row whose place it took. */
  drawnAs: string;
  /** It's the last line under a review's card. */
  last: boolean;
  /** An event comes after it, which the rail runs on to. */
  rail: boolean;
  /** The time it's drawn as of, for how long ago it says it was. */
  now: number;
  /** Who the tab acts as: their comments have Edit and Delete. */
  login: string | undefined;
  /** It's a hidden comment or review the reader hasn't shown. */
  hidden: boolean;
  /** It stands for several events, which show. */
  open: boolean;
  /** Comments of it that couldn't be read are being read again. */
  trying: boolean;
  /** It's your comment, and its edit's box is open. */
  editing: boolean;
  acts: RowActs;
}) {
  const tab = pullTab.id;
  const attributes = {
    item: row.key,
    'data-key': row.key,
    onClick: (event: MouseEvent<HTMLElement>) => acts.press(row, event),
  };
  const hidden: TimelineHidden | undefined = isHidden
    ? {
        reason: row.kind === 'comment' ? row.hidden : undefined,
        onShow: () => acts.reveal(row),
      }
    : undefined;
  switch (row.kind) {
    case 'description':
      return (
        <TimelineDescription
          {...attributes}
          {...authorOf(row.author)}
          {...writtenAt(row, now)}
          draft={row.draft}
          body={
            row.body.trim() === '' ? undefined : (
              <Post view={tab} post={{ kind: 'description' }} markdown={row.body} pull={pull} />
            )
          }
          labels={row.labels.map(labelOf)}
          reviewers={row.reviewers.map(({ person, state }) => ({
            login: withoutBidi(person.login),
            image: avatarImage(person, 'sm'),
            state,
          }))}
          menu
        />
      );
    case 'older':
      return (
        <TimelineOlder
          {...attributes}
          count={row.count}
          reading={row.reading}
          menu
          onSee={() => {
            void tabs()
              .openExternal({
                url: `https://github.com/${pull.owner}/${pull.repo}/pull/${pull.number}`,
              })
              .catch((error: unknown) => console.error("Lo couldn't open GitHub:", error));
          }}
        />
      );
    // One sent from here is drawn as GitHub's copy is, which takes its place in the same card.
    case 'comment':
    case 'sent': {
      const isSent = row.kind === 'sent';
      const comment = commentIn(row, false);
      const yours =
        isYours(row, login) && typeof comment !== 'string'
          ? yourComment(pullTab, comment, editing, {
              leave: acts.leave,
              show: () => acts.show(row),
            })
          : undefined;
      return (
        <TimelineComment
          {...attributes}
          data-sent={isSent ? '' : undefined}
          {...authorOf(row.author)}
          {...(isSent
            ? { when: when(row.at ?? new Date(now).toISOString(), now), at: row.at ?? '' }
            : writtenAt(row, now))}
          byAuthor={row.byAuthor}
          hidden={hidden}
          mine={isSent || yours?.mine}
          editing={yours?.editing}
          going={row.going}
          menu
          body={
            <>
              {yours?.note}
              <Post
                view={tab}
                post={{ kind: 'post', id: isSent ? row.key : row.id }}
                was={drawnAs}
                markdown={row.body}
                ahead={isSent || row.ahead}
                pull={pull}
              />
            </>
          }
        />
      );
    }
    case 'review': {
      const hasLines = row.threads === 'under' || row.threads === 'reading';
      return (
        <TimelineReview
          {...attributes}
          {...authorOf(row.author, 'sm')}
          {...writtenAt(row, now)}
          going={row.sent?.going}
          verdict={row.verdict}
          dismissed={row.dismissed}
          revision={revisionOf(row.revision)}
          hidden={hidden}
          body={
            row.body.trim() === '' ? undefined : (
              <Post
                view={tab}
                post={{ kind: 'post', id: row.id }}
                was={drawnAs}
                markdown={row.body}
                ahead={row.sent !== undefined}
                pull={pull}
              />
            )
          }
          under={hasLines}
          railEnds={hasLines && !rail}
          comments={
            row.threads === undefined && row.comments > 0
              ? { count: row.comments, onShowInDiff: () => acts.showInDiff(row) }
              : undefined
          }
          unread={
            row.threads === 'unread'
              ? { count: row.comments, trying, onRetry: acts.readAgain }
              : undefined
          }
          menu
        />
      );
    }
    case 'thread':
      return (
        <TimelineThread
          {...attributes}
          thread={wordsOf(row.line)}
          review={reviewOf(row.key)}
          last={last}
          rail={rail}
          menu
        />
      );
    case 'moreThreads':
      return (
        <TimelineMoreThreads
          {...attributes}
          count={row.count}
          unresolved={row.unresolved}
          open={row.open}
          command={{ command: 'timeline.expand', target: { kind: 'row', row: row.key } }}
          last={last}
          rail={rail}
          menu
        />
      );
    case 'unread':
      return (
        <TimelineUnread
          {...attributes}
          count={row.count}
          trying={trying}
          onRetry={acts.readAgain}
          last={last}
          rail={rail}
          menu
        />
      );
    case 'push':
      return (
        <TimelinePush
          {...attributes}
          {...actorOf(row.actor)}
          when={when(row.at, now)}
          at={row.at}
          revision={revisionOf(row.revision)}
          commits={commitsOf(row.commits)}
          menu
        />
      );
    case 'checks':
      return (
        <TimelineChecks
          {...attributes}
          state={row.state}
          revision={revisionOf(row.revision)}
          menu
        />
      );
    case 'forcePush':
      return (
        <TimelineForcePush
          {...attributes}
          {...actorOf(row.actor)}
          branch={row.branch}
          {...forcedOf(tab, row, now)}
          commits={commitsOf(row.commits)}
          each={
            canExpand(row)
              ? {
                  pushes: row.pushes.map((push) => forcedOf(tab, push, now)),
                  command: { command: 'timeline.expand', target: { kind: 'row', row: row.key } },
                  open,
                }
              : undefined
          }
          menu
        />
      );
    case 'event':
      return (
        <TimelineEvent
          {...attributes}
          glyph={row.glyph}
          tone={row.tone}
          when={when(row.at, now)}
          at={row.at}
          menu
        >
          <Sentence parts={row.parts} />
        </TimelineEvent>
      );
    default:
      row satisfies never;
      return null;
  }
});
