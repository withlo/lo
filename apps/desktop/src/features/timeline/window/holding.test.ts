// @vitest-environment jsdom
// What the timeline on screen shows of what main sends: what would move something there is held, and
// said, until the reader asks for it, but what their own write changed shows as it comes, for a
// minute at most; and what `i` and `dd` act on, refusing in Lo's words what Lo doesn't change.

import { afterEach, describe, expect, onTestFinished, test, vi } from 'vitest';

import type { ReviewThreads } from '../../comments/window/shared.ts';
import type { Item, Timeline, TimelineView } from '../contract.ts';
import { atOnce, CLAIM_FOR, holding, shows, stillToCome, type Claim } from './holding.ts';
import type { Row } from './rows.ts';
import {
  claim,
  focusedRows,
  fronts,
  look,
  lookAgain,
  newsIn,
  type OnScreen,
  showHeld,
  shownTimelines,
  takeReviewThreads,
  takeTimeline,
} from './store.ts';
import { changeTarget, commentIn, isYours } from './yours.ts';

const AT = '2026-11-13T12:00:00Z';

function said(id: string, body: string, login = 'rozed-bot'): Item {
  return {
    kind: 'comment',
    comment: {
      id,
      author: { login, type: 'User' },
      body,
      createdAt: AT,
      lastEditedAt: undefined,
      url: `https://github.com/rozed-dev/e2e/pull/94#${id}`,
      hidden: undefined,
      viewerCanUpdate: login === 'rozed-bot',
      viewerCanDelete: login === 'rozed-bot',
    },
  };
}

function timeline(items: Item[]): Timeline {
  return {
    description: { author: { login: 'mona', type: 'User' }, body: '', createdAt: AT },
    // A comment's cursor names it wherever it is, as GitHub's do.
    items: items.map((item, at) => ({
      cursor: item.kind === 'comment' ? `c-${item.comment.id}` : `c${at}`,
      item,
    })),
    leftOut: 0,
    count: items.length,
    shownUpdatedAt: AT,
    readInFullAt: AT,
  };
}

/** A timeline on screen where whatever comes would move something, and nothing has been seen. */
function place(changes: Partial<OnScreen> = {}): OnScreen {
  return { take() {}, still: () => false, seen: () => [], ...changes };
}

let VIEW = 'h0';

function view(items: Item[], id = VIEW): TimelineView {
  return {
    id,
    status: 'ready',
    timeline: timeline(items),
    cause: null,
    details: null,
    retryAt: null,
    stalled: false,
  };
}

/** The reader's post of `Ship it.`, made when the timeline held `had` comments with its text. */
function posted(had: number, until = 1_000): Claim {
  return { write: { kind: 'posted', text: 'Ship it.' }, until, had };
}

/** An approval of rozed-bot's, as review `id`. */
function review(id: string): Item {
  return {
    kind: 'review',
    review: {
      id,
      author: { login: 'rozed-bot', type: 'User' },
      body: '',
      state: 'APPROVED',
      createdAt: AT,
      submittedAt: AT,
      lastEditedAt: undefined,
      url: `https://github.com/rozed-dev/e2e/pull/94#${id}`,
      hidden: false,
      commit: 'a'.repeat(40),
      comments: 0,
    },
  };
}

/** A comment of rozed-bot's, as the timeline's rows have it. */
function row(changes: Partial<Extract<Row, { kind: 'comment' }>> = {}): Row {
  return {
    kind: 'comment',
    key: 'IC_1',
    id: 'IC_1',
    author: { login: 'rozed-bot', type: 'User' },
    at: AT,
    edited: undefined,
    body: 'Looks right.',
    url: 'https://github.com/rozed-dev/e2e/pull/94#issuecomment-1',
    byAuthor: false,
    hidden: undefined,
    canUpdate: true,
    canDelete: true,
    ...changes,
  };
}

afterEach(() => {
  VIEW = `h${Number(VIEW.slice(1)) + 1}`;
  vi.useRealTimers();
});

/** The threads of review `R1`: those `threads` names, the first with `replies`. */
function threadsWith(replies: number, ...threads: string[]): ReviewThreads {
  const line = {
    path: 'src/a.ts',
    where: 'line 5',
    words: 'Nit.',
    url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r1',
    replies: 0,
    last: undefined,
    own: 1,
    pending: 0,
    resolved: false,
    outdated: false,
  };
  const came = Array.from({ length: replies }, (_, at) => ({
    id: `C${at}`,
    author: 'mona',
    review: `C${at}-review`,
  }));
  return {
    status: 'ready',
    lines: new Map([['R1', threads.map((thread) => ({ ...line, thread }))]]),
    replies: new Map(threads.map((thread, at) => [thread, at === 0 ? came : []])),
    ordered: true,
  };
}

/** The review `R1`, which left `comments` comments in threads. */
function review(comments: number): Item {
  return {
    kind: 'review',
    review: {
      id: 'R1',
      author: { login: 'ravi-k', type: 'User' },
      body: '',
      state: 'COMMENTED',
      createdAt: AT,
      submittedAt: AT,
      url: 'https://github.com/rozed-dev/e2e/pull/94#pullrequestreview-1',
      hidden: false,
      comments,
    },
  };
}

describe('holding', () => {
  test('a post shows once the timeline holds one more comment with its text than it had', () => {
    const before = timeline([said('IC_1', 'Ship it.')]);
    expect(holding(before, 'Ship it.\r\n')).toBe(1);
    expect(shows(before, posted(1))).toBe(false);
    expect(shows(timeline([said('IC_1', 'Ship it.'), said('IC_2', 'Ship it.')]), posted(1))).toBe(
      true,
    );
  });

  test('a post of an account’s counts only its comments, never another’s with the same text', () => {
    const before = timeline([said('IC_1', 'Ship it.', 'mona')]);
    expect(holding(before, 'Ship it.', 'rozed-bot')).toBe(0);
    const mine: Claim = { ...posted(0), by: 'Rozed-Bot' };
    expect(shows(before, mine)).toBe(false);
    // After what was on screen as it went, too.
    const after = timeline([said('IC_1', 'Two.'), said('IC_2', 'Ship it.', 'mona')]);
    expect(shows(after, { ...mine, after: 'c-IC_1' })).toBe(false);
    expect(shows(timeline([said('IC_2', 'Ship it.')]), mine)).toBe(true);
  });

  test('a post made while the newest page is drawn shows once it comes after that page', () => {
    // The newest page holds no comment with its text, but the older items the rest brings do.
    const newest = timeline([said('IC_2', 'Two.')]);
    const claimed: Claim = { ...posted(holding(newest, 'Ship it.')), after: 'c-IC_2' };
    const whole = [said('IC_1', 'Ship it.'), said('IC_2', 'Two.')];
    expect(shows(timeline(whole), claimed)).toBe(false);
    expect(shows(timeline([...whole, said('IC_3', 'Ship it.')]), claimed)).toBe(true);
    // Without the item it came after, it counts the comments with its text.
    expect(shows(timeline([said('IC_1', 'Ship it.')]), claimed)).toBe(true);
  });

  test('a review the reader submitted shows once the timeline holds it, by its ID', () => {
    const reviewed: Claim = {
      write: { kind: 'reviewed', review: 'PRR_1' },
      until: 1_000,
      had: 0,
    };
    expect(shows(timeline([review('PRR_0')]), reviewed)).toBe(false);
    expect(shows(timeline([review('PRR_0'), review('PRR_1')]), reviewed)).toBe(true);
  });

  test('an edit shows with its text, and a delete once the comment is gone', () => {
    const edited: Claim = {
      write: { kind: 'edited', comment: 'IC_1', text: 'New.' },
      until: 1_000,
      had: 0,
    };
    expect(shows(timeline([said('IC_1', 'Old.')]), edited)).toBe(false);
    expect(shows(timeline([said('IC_1', 'New.')]), edited)).toBe(true);
    const deleted: Claim = { write: { kind: 'deleted', comment: 'IC_1' }, until: 1_000, had: 0 };
    expect(shows(timeline([said('IC_1', 'Old.')]), deleted)).toBe(false);
    expect(shows(timeline([]), deleted)).toBe(true);
  });

  test('what comes waits while the reader looks, but for the first rows, the rest of them and their own writes', () => {
    const shown = view([said('IC_1', 'One.')]);
    const next = view([said('IC_1', 'One.'), said('IC_2', 'Two.', 'ravi-k')]);
    expect(atOnce(next, shown, true, [], 0)).toBe(false);
    expect(atOnce(next, shown, false, [], 0)).toBe(true);
    expect(atOnce(next, undefined, true, [], 0)).toBe(true);
    expect(atOnce(next, shown, true, [posted(0, 1_000)], 500)).toBe(true);
    // A minute at most.
    expect(atOnce(next, shown, true, [posted(0, 1_000)], 1_000)).toBe(false);
    // The rest of a timeline whose newest page is drawn fills it in.
    expect(atOnce(next, { ...shown, status: 'loading' }, true, [], 0)).toBe(true);
    expect(stillToCome([posted(0, 1_000)], next.timeline, 500)).toHaveLength(1);
    expect(stillToCome([posted(0, 1_000)], timeline([said('IC_3', 'Ship it.')]), 500)).toEqual([]);
  });

  test('the store holds what would move what’s on screen, and says it, until the reader asks for it', () => {
    const first = view([said('IC_1', 'One.')]);
    takeTimeline(first);
    const take = vi.fn<() => void>();
    let seen = false;
    onTestFinished(look(VIEW, place({ take, seen: (keys) => (seen ? [...keys] : []) })));
    const next = view([said('IC_1', 'One.'), said('IC_2', 'Two.', 'ravi-k')]);
    takeTimeline(next);
    lookAgain(VIEW);
    expect(shownTimelines.get(VIEW)).toBe(first);
    expect(newsIn(VIEW)?.says).toBe('1 new comment');
    expect(take).not.toHaveBeenCalled();
    showHeld(VIEW);
    expect(shownTimelines.get(VIEW)).toBe(next);
    expect(take).toHaveBeenCalledTimes(1);
    // It's said until it's been on screen.
    lookAgain(VIEW);
    expect(newsIn(VIEW)?.says).toBe('1 new comment');
    seen = true;
    lookAgain(VIEW);
    expect(newsIn(VIEW)).toBeUndefined();
  });

  test('a reply to a review’s thread is said until its line has been on screen', () => {
    takeTimeline(view([review(1)]));
    let seen: string[] = [];
    onTestFinished(look(VIEW, place({ seen: () => seen })));
    takeReviewThreads(VIEW, threadsWith(1, 'T1'));
    expect(newsIn(VIEW)).toBeUndefined();
    takeReviewThreads(VIEW, threadsWith(2, 'T1'));
    expect(newsIn(VIEW)).toEqual({ says: '1 new reply', first: 'R1/T1' });
    seen = ['R1/T1'];
    lookAgain(VIEW);
    expect(newsIn(VIEW)).toBeUndefined();
  });

  test('the reader’s place is taken as lines under a review come or go, not as one changes', () => {
    takeTimeline(view([review(2)]));
    const take = vi.fn<() => void>();
    onTestFinished(look(VIEW, place({ take })));
    takeReviewThreads(VIEW, threadsWith(0, 'T1'));
    expect(take).toHaveBeenCalledTimes(1);
    takeReviewThreads(VIEW, threadsWith(1, 'T1'));
    expect(take).toHaveBeenCalledTimes(1);
    takeReviewThreads(VIEW, threadsWith(1, 'T1', 'T2'));
    expect(take).toHaveBeenCalledTimes(2);
  });

  test('which threads show under a review of many is chosen again as its timeline comes on screen, but for the one the keyboard is on', () => {
    fronts.set(VIEW, new Map([['R1', ['T1', 'T2', 'T3']]]));
    focusedRows.set(VIEW, 'R1/T2');
    onTestFinished(look(VIEW, place()));
    expect(fronts.get(VIEW)).toEqual(new Map([['R1', ['T2']]]));
  });

  test('the threads that show under a review of many stay until the files’ order is known, and are chosen again then', () => {
    const early = (...threads: string[]) => ({ ...threadsWith(0, ...threads), ordered: false });
    onTestFinished(look(VIEW, place()));
    takeReviewThreads(VIEW, early('T1', 'T2', 'T3'));
    const front = new Map([['R1', ['T1', 'T2', 'T3']]]);
    fronts.set(VIEW, front);
    focusedRows.set(VIEW, 'R1/T2');
    takeReviewThreads(VIEW, early('T1', 'T2', 'T3', 'T4'));
    expect(fronts.get(VIEW)).toBe(front);
    takeReviewThreads(VIEW, threadsWith(0, 'T4', 'T3', 'T2', 'T1'));
    expect(fronts.get(VIEW)).toEqual(new Map([['R1', ['T2']]]));
  });

  test('the store shows at once what moves nothing on screen, and what’s held once it would move nothing', () => {
    takeTimeline(view([said('IC_1', 'One.')]));
    let still = true;
    onTestFinished(look(VIEW, place({ still: () => still })));
    const next = view([said('IC_1', 'One.'), said('IC_2', 'Two.', 'ravi-k')]);
    takeTimeline(next);
    expect(shownTimelines.get(VIEW)).toBe(next);
    // Out of sight, so it's said.
    expect(newsIn(VIEW)?.says).toBe('1 new comment');
    still = false;
    const third = view([
      said('IC_1', 'One.'),
      said('IC_2', 'Two.', 'ravi-k'),
      said('IC_3', 'Three.', 'ravi-k'),
    ]);
    takeTimeline(third);
    expect(shownTimelines.get(VIEW)).toBe(next);
    expect(newsIn(VIEW)?.says).toBe('2 new comments');
    // The reader scrolled away from where it goes.
    still = true;
    lookAgain(VIEW);
    expect(shownTimelines.get(VIEW)).toBe(third);
  });

  test('what comes while the timeline isn’t on screen goes there, and what’s held as it leaves, still said', () => {
    // The rest of a timeline whose newest page is drawn isn't new.
    takeTimeline({ ...view([said('IC_2', 'Two.', 'ravi-k')]), status: 'loading' });
    takeTimeline(view([said('IC_1', 'One.'), said('IC_2', 'Two.', 'ravi-k')]));
    expect(newsIn(VIEW)).toBeUndefined();
    const stop = look(VIEW, place());
    const held = view([
      said('IC_1', 'One.'),
      said('IC_2', 'Two.', 'ravi-k'),
      said('IC_3', 'Three.', 'ravi-k'),
    ]);
    takeTimeline(held);
    expect(shownTimelines.get(VIEW)).not.toBe(held);
    stop();
    expect(shownTimelines.get(VIEW)).toBe(held);
    // IC_3 is deleted, and another comes.
    const away = view([
      said('IC_1', 'One.'),
      said('IC_2', 'Two.', 'ravi-k'),
      said('IC_4', 'Four.', 'ravi-k'),
    ]);
    takeTimeline(away);
    expect(shownTimelines.get(VIEW)).toBe(away);
    expect(newsIn(VIEW)?.says).toBe('1 new comment');
  });

  test('the reader’s own post shows as it comes, and the claim goes once it has', () => {
    vi.useFakeTimers();
    takeTimeline(view([said('IC_1', 'One.')]));
    const stop = look(VIEW, place());
    claim(VIEW, { kind: 'posted', text: 'Ship it.' });
    const items = [said('IC_1', 'One.'), said('IC_2', 'Two.', 'ravi-k')];
    const before = view(items);
    takeTimeline(before);
    expect(shownTimelines.get(VIEW)).toBe(before);
    const mine = view([...items, said('IC_3', 'Ship it.')]);
    takeTimeline(mine);
    expect(shownTimelines.get(VIEW)).toBe(mine);
    // It came: what follows waits again.
    const after = view([said('IC_4', 'Later.', 'ravi-k')]);
    takeTimeline(after);
    expect(shownTimelines.get(VIEW)).toBe(mine);
    // A post made while the newest page is drawn waits for itself, not an older comment with its
    // text the rest of the timeline brings.
    stop();
    takeTimeline({ ...view([said('IC_5', 'Five.')]), status: 'loading' });
    onTestFinished(look(VIEW, place()));
    claim(VIEW, { kind: 'posted', text: 'Ship it.' });
    const whole = view([said('IC_3', 'Ship it.'), said('IC_5', 'Five.')]);
    takeTimeline(whole);
    expect(shownTimelines.get(VIEW)).toBe(whole);
    const own = view([said('IC_3', 'Ship it.'), said('IC_5', 'Five.'), said('IC_6', 'Ship it.')]);
    takeTimeline(own);
    expect(shownTimelines.get(VIEW)).toBe(own);
    takeTimeline(view([said('IC_7', 'Later.', 'ravi-k')]));
    expect(shownTimelines.get(VIEW)).toBe(own);
    // And a claim that never comes lasts a minute.
    claim(VIEW, { kind: 'deleted', comment: 'IC_9' });
    vi.advanceTimersByTime(CLAIM_FOR);
    takeTimeline(view([]));
    expect(shownTimelines.get(VIEW)).not.toBe(own);
  });
});

describe('what i and dd act on', () => {
  test('your comment, which says it’s yours, logins ignoring case', () => {
    expect(changeTarget(row(), false, 'Rozed-Bot', 'edit')).toEqual({
      id: 'IC_1',
      author: 'rozed-bot',
      body: 'Looks right.',
      viewerCanUpdate: true,
      viewerCanDelete: true,
    });
    expect(isYours(row(), 'ROZED-BOT')).toBe(true);
    expect(isYours(row({ author: undefined }), 'rozed-bot')).toBe(false);
    expect(isYours(row(), undefined)).toBe(false);
  });

  test('anything else is refused in Lo’s words', () => {
    expect(
      changeTarget(
        row({ author: { login: 'ravi-k', type: 'User' } }),
        false,
        'rozed-bot',
        'delete',
      ),
    ).toBe('This comment isn’t yours');
    expect(changeTarget(row(), true, 'rozed-bot', 'edit')).toBe('Show this comment first');
    // An edit of it is on its way.
    const saving = row({ going: { since: 0, edit: true } });
    expect(changeTarget(saving, false, 'rozed-bot', 'delete')).toBe('Saving…');
    const older: Row = { kind: 'older', key: 'older', count: 3, reading: false };
    expect(commentIn(older, false)).toBe('This event isn’t a comment');
  });
});
