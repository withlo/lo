// @vitest-environment jsdom
// What the timeline on screen shows of what main sends: nothing moves while the reader looks until
// their next key, a key Lo takes included, click or scroll, but what their own write changed shows
// as it comes, for a minute at most; and what `i` and `dd` act on, refusing in Lo's words what Lo
// doesn't change.

import { defineCommands, handlers, KEY_EVENT, listen, Registry } from '@lo/ui/commands';
import { afterEach, describe, expect, onTestFinished, test, vi } from 'vitest';

import type { Item, Timeline, TimelineView } from '../contract.ts';
import { atOnce, CLAIM_FOR, holding, shows, stillToCome, type Claim } from './holding.ts';
import type { Row } from './rows.ts';
import { claim, setLooked, showHeldOnInput, shownTimelines, takeTimeline } from './store.ts';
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

/** Presses `key` with nothing focused, as the system would. */
function press(key: string): void {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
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
  setLooked(VIEW, false);
  VIEW = `h${Number(VIEW.slice(1)) + 1}`;
  vi.useRealTimers();
});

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

  test('the store holds what comes while the timeline is on screen until the reader’s input', () => {
    onTestFinished(showHeldOnInput(VIEW));
    const first = view([said('IC_1', 'One.')]);
    takeTimeline(first);
    setLooked(VIEW, true);
    const next = view([said('IC_1', 'One.'), said('IC_2', 'Two.', 'ravi-k')]);
    takeTimeline(next);
    expect(shownTimelines.get(VIEW)).toBe(first);
    document.body.dispatchEvent(new Event(KEY_EVENT, { bubbles: true }));
    expect(shownTimelines.get(VIEW)).toBe(next);
    // Off screen, it comes at once.
    setLooked(VIEW, false);
    const third = view([said('IC_1', 'One.')]);
    takeTimeline(third);
    expect(shownTimelines.get(VIEW)).toBe(third);
  });

  test('what came shows at a key Lo takes, such as `j`, and at a sequence’s once it ends, as `dd`’s', () => {
    const declarations = defineCommands('timeline', {
      down: { label: 'Next event in the timeline', group: 'Go', keys: ['j'] },
      remove: { label: 'Delete your comment…', group: 'Review', keys: ['d d'] },
    });
    const ran: string[] = [];
    const commands = handlers(declarations, {
      down: {
        run() {
          ran.push('j');
        },
      },
      remove: {
        run() {
          ran.push('dd');
        },
      },
    });
    onTestFinished(listen(window, new Registry({ system: 'mac', commands })));
    onTestFinished(showHeldOnInput(VIEW));
    takeTimeline(view([said('IC_1', 'One.')]));
    setLooked(VIEW, true);
    const next = view([said('IC_1', 'One.'), said('IC_2', 'Two.', 'ravi-k')]);
    takeTimeline(next);
    press('j');
    expect(ran).toEqual(['j']);
    expect(shownTimelines.get(VIEW)).toBe(next);
    const third = view([said('IC_1', 'One.'), said('IC_3', 'Three.', 'ravi-k')]);
    takeTimeline(third);
    // `d` waits for the rest of `dd`: nothing comes between its keys for it to act on.
    press('d');
    expect(shownTimelines.get(VIEW)).toBe(next);
    press('d');
    expect(ran).toEqual(['j', 'dd']);
    expect(shownTimelines.get(VIEW)).toBe(third);
  });

  test('the reader’s own post shows as it comes, and the claim goes once it has', () => {
    vi.useFakeTimers();
    takeTimeline(view([said('IC_1', 'One.')]));
    setLooked(VIEW, true);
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
    setLooked(VIEW, false);
    takeTimeline({ ...view([said('IC_5', 'Five.')]), status: 'loading' });
    setLooked(VIEW, true);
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
    const older: Row = { kind: 'older', key: 'older', count: 3, reading: false };
    expect(commentIn(older, false)).toBe('This event isn’t a comment');
  });
});
