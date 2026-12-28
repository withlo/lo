// What the reader wrote on the pull request itself that the timeline on screen doesn't show yet:
// a comment sent from the box at its end is its last row until the timeline shows GitHub's copy,
// which takes its place, and an edit shows its new text in its comment's card until it's shown.

import { afterEach, describe, expect, test, vi } from 'vitest';

import type { OnPull } from '../../comments/window/shared.ts';
import type { SentReview } from '../../review/window/shared.ts';
import type { Item, Timeline } from '../contract.ts';
import type { Row } from './rows.ts';
import { beforeOf, CLOCK_SLACK, reviewKey, sentKey, sentRows } from './sent.ts';

const AT = '2026-11-13T12:00:00Z';
/** When the comments on their way were sent, by GitHub's clock: a minute after `AT`. */
const SENT = Date.parse(AT) + 60_000;
const ME = { login: 'rozed-bot', type: 'User' };
const MONA = { login: 'mona', type: 'User' };
/** How a write's card says it's on its way. */
const GOING = { since: SENT, uploading: false, checking: false, edit: false, after: false };

function said(
  id: string,
  body: string,
  changes: { author?: typeof ME; createdAt?: string; lastEditedAt?: string } = {},
): Item {
  return {
    kind: 'comment',
    comment: {
      id,
      author: changes.author ?? ME,
      body,
      createdAt: changes.createdAt ?? AT,
      lastEditedAt: changes.lastEditedAt,
      url: `https://github.com/rozed-dev/e2e/pull/94#${id}`,
      hidden: undefined,
      viewerCanUpdate: true,
      viewerCanDelete: true,
    },
  };
}

/** A moment `ms` after the comments on their way were sent, as GitHub says the time. */
function since(ms: number): string {
  return new Date(SENT + ms).toISOString();
}

function timeline(items: Item[]): Timeline {
  return {
    description: { author: MONA, body: '', createdAt: AT },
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

/** The timeline's rows of `items`' comments, as `rowsOf` keys them. */
function rows(items: Item[]): Row[] {
  return items.flatMap((item) =>
    item.kind === 'comment'
      ? [
          {
            kind: 'comment',
            key: item.comment.id,
            id: item.comment.id,
            author: item.comment.author,
            at: item.comment.createdAt,
            edited: undefined,
            body: item.comment.body,
            url: item.comment.url,
            byAuthor: false,
            hidden: undefined,
            canUpdate: true,
            canDelete: true,
          } satisfies Row,
        ]
      : [],
  );
}

function sent(changes: Partial<OnPull> = {}): OnPull {
  return {
    key: 'box-1',
    comment: undefined,
    text: 'Ship it.',
    state: 'sending',
    at: undefined,
    send: 1,
    wentAt: SENT,
    sentAt: SENT,
    before: undefined,
    over: [],
    copy: undefined,
    editedAt: undefined,
    ...changes,
  };
}

/** What the timeline on screen shows of `items`, with `entry`, sent as it held them. */
function drawn(items: Item[], entry: OnPull) {
  return sentRows([entry], timeline(items), rows(items), ME, false);
}

afterEach(() => {
  vi.useRealTimers();
});

/** Runs `check` with this computer's clock an hour behind GitHub's, then an hour ahead of it. */
function eitherClock(check: () => void): void {
  for (const off of [-3_600_000, 3_600_000]) {
    vi.useFakeTimers({ now: SENT + off });
    check();
  }
}

describe('sentRows', () => {
  test('what’s sent as a review waits goes after it, and what was sent before doesn’t', () => {
    const edit = sent({ key: 'box-2', comment: 'IC_1', text: 'Looks right to me.' });
    const items = [said('IC_1', 'Looks right.')];
    const after = (since: number | undefined) => {
      const writes = [sent(), edit];
      const { rows: added, edits } = sentRows(
        writes,
        timeline(items),
        rows(items),
        ME,
        false,
        undefined,
        since,
      );
      return [added[0]?.kind === 'sent' && added[0].going?.after, edits.get('IC_1')?.going?.after];
    };
    expect(after(SENT - 1)).toEqual([true, true]);
    expect(after(SENT)).toEqual([false, false]);
    expect(after(undefined)).toEqual([false, false]);
  });

  test('a comment on its way is the last row, drawn from its text, with how it stands', () => {
    const items = [said('IC_1', 'Looks right.')];
    const shown = timeline(items);
    const before = beforeOf(shown, 'Ship it.', ME.login);
    const made = sentRows([sent({ before })], shown, rows(items), ME, true);
    expect(made.rows).toEqual([
      {
        kind: 'sent',
        key: sentKey(sent()),
        author: ME,
        body: 'Ship it.',
        byAuthor: true,
        going: GOING,
        at: undefined,
      },
    ]);
    expect(made.shown.size).toBe(0);
    // Its answer lost, it says it's looked for.
    const lost = drawn(items, sent({ before, state: 'checking' }));
    expect(lost.rows[0]).toMatchObject({ going: { checking: true } });
    // Taken, it has its time, and says nothing more.
    const taken = drawn(items, sent({ before, state: 'sent', at: Date.parse(AT) }));
    expect(taken.rows[0]).toMatchObject({ going: undefined, at: '2026-11-13T12:00:00.000Z' });
  });

  test('GitHub’s copy takes its row’s place, and the keyboard on it goes to that copy', () => {
    // The timeline held a comment with the same text before: only a second one is GitHub's copy.
    const was = [said('IC_1', 'Ship it.')];
    const before = beforeOf(timeline(was), 'Ship it.', ME.login);
    const taken = sent({ before, state: 'sent', at: Date.parse(AT) });
    expect(drawn(was, taken).rows.map((row) => row.kind)).toEqual(['sent']);
    const now = [...was, said('IC_2', 'Ship it.\r\n')];
    const landed = drawn(now, taken);
    expect(landed.rows).toEqual([]);
    expect([...landed.shown]).toEqual(['box-1']);
    expect(landed.landed.get(sentKey(taken))).toBe('IC_2');
  });

  test('GitHub’s copy, as its answer named it, takes its row’s place, from an overview’s block the first time too', () => {
    // Sent from an overview's block before the timeline was read, the account's first write since
    // Lo started: nothing from before it was sent, nor when by GitHub's clock.
    const answered = sent({ state: 'sent', at: SENT, sentAt: undefined, copy: 'IC_7' });
    const mineSince = said('IC_6', 'Ship it.', { createdAt: since(1000) });
    expect(drawn([mineSince], answered).rows.map((row) => row.kind)).toEqual(['sent']);
    // Its copy is the comment GitHub named, whatever its text as GitHub keeps it.
    const copy = said('IC_7', 'Ship it.\n', { createdAt: since(2000) });
    const landed = drawn([mineSince, copy], answered);
    expect(landed.rows).toEqual([]);
    expect([...landed.shown]).toEqual(['box-1']);
    expect(landed.landed.get(sentKey(answered))).toBe('IC_7');
  });

  test('with nothing from before, its answer still to come or lost, GitHub’s copy is one of theirs made since, by GitHub’s clock', () => {
    // Sent before the timeline was read, or found on its way as Lo started: an older comment of
    // theirs with its text isn't its copy, one made since is, there already or not, whatever this
    // computer's clock says.
    for (const state of ['sending', 'checking'] as const) {
      eitherClock(() => {
        const older = said('IC_1', 'Ship it.', { createdAt: since(-CLOCK_SLACK - 1000) });
        const going = sent({ state });
        expect(drawn([older], going).rows.map((row) => row.kind)).toEqual(['sent']);
        const copy = said('IC_2', 'Ship it.', { createdAt: since(-1000) });
        const landed = drawn([older, copy], going);
        expect(landed.rows).toEqual([]);
        expect([...landed.shown]).toEqual(['box-1']);
        expect(landed.landed.get(sentKey(going))).toBe('IC_2');
        // Until main says when it went, nothing is taken for its copy.
        const unknown = drawn([older, copy], sent({ state, sentAt: undefined }));
        expect(unknown.rows.map((row) => row.kind)).toEqual(['sent']);
      });
    }
  });

  test('someone else’s comment with the same text never takes its place', () => {
    const theirs = said('IC_9', 'Ship it.', { author: MONA, createdAt: since(1000) });
    // With what the timeline held before, and, its answer lost, by GitHub's clock.
    const before = beforeOf(timeline([]), 'Ship it.', ME.login);
    expect(drawn([theirs], sent({ before })).rows.map((row) => row.kind)).toEqual(['sent']);
    const lost = sent({ state: 'checking' });
    expect(drawn([theirs], lost).rows.map((row) => row.kind)).toEqual(['sent']);
    // GitHub's copy, before theirs, takes the keyboard, not theirs after it.
    const copy = said('IC_2', 'Ship it.', { createdAt: since(500) });
    expect(drawn([copy, theirs], sent({ before })).landed.get(sentKey(sent()))).toBe('IC_2');
  });

  test('an edit shows its new text in its comment’s card until the timeline has it', () => {
    const items = [said('IC_1', 'Looks right.')];
    const saving = sent({ comment: 'IC_1', text: 'Looks right to me.' });
    const made = drawn(items, saving);
    expect(made.rows).toEqual([]);
    expect(made.edits.get('IC_1')).toEqual({
      text: 'Looks right to me.',
      going: { ...GOING, edit: true },
    });
    // Taken, it keeps the new text, saying nothing more, until the timeline shows the edit.
    const taken = { ...saving, state: 'sent' as const, at: Date.parse(AT) };
    expect(drawn(items, taken).edits.get('IC_1')).toEqual({
      text: 'Looks right to me.',
      going: undefined,
    });
    const shown = drawn([said('IC_1', 'Looks right to me.')], taken);
    expect(shown.edits.size).toBe(0);
    expect([...shown.shown]).toEqual(['box-1']);
  });

  test('an edit made elsewhere after GitHub answered it shows, by its answer’s time, the first since Lo started too', () => {
    eitherClock(() => {
      // GitHub answered a second after it was sent; main didn't know its clock when it was sent.
      const answered = sent({
        comment: 'IC_1',
        text: 'Mine.',
        state: 'sent',
        at: SENT,
        sentAt: undefined,
        editedAt: SENT + 1000,
      });
      const before = [said('IC_1', 'Older.', { lastEditedAt: since(-CLOCK_SLACK) })];
      expect(drawn(before, answered).edits.get('IC_1')).toMatchObject({ text: 'Mine.' });
      const after = [said('IC_1', 'Theirs, since.', { lastEditedAt: since(3000) })];
      const shown = drawn(after, answered);
      expect(shown.edits.size).toBe(0);
      expect([...shown.shown]).toEqual(['box-1']);
    });
  });

  test('an edit whose answer was lost, made elsewhere after, shows: GitHub’s copy is newer by GitHub’s clock, whatever its text', () => {
    eitherClock(() => {
      const taken = sent({ comment: 'IC_1', text: 'Mine.', state: 'sent', at: SENT });
      // Edited before it was sent: the card keeps its text.
      const before = [said('IC_1', 'Older.', { lastEditedAt: since(-CLOCK_SLACK - 1000) })];
      expect(drawn(before, taken).edits.get('IC_1')).toMatchObject({ text: 'Mine.' });
      const after = [said('IC_1', 'Theirs, since.', { lastEditedAt: since(2000) })];
      const shown = drawn(after, taken);
      expect(shown.edits.size).toBe(0);
      expect([...shown.shown]).toEqual(['box-1']);
      // Until main says when it went, its text stays.
      const unknown = drawn(after, { ...taken, sentAt: undefined });
      expect(unknown.edits.get('IC_1')).toMatchObject({ text: 'Mine.' });
    });
  });

  test('a second edit made seconds after the first shows through it, and through what was before either', () => {
    const over = ['Looks right.', 'First.'];
    const first = sent({ key: 'one', comment: 'IC_1', text: 'First.', state: 'sent', at: SENT });
    const second = sent({
      key: 'two',
      comment: 'IC_1',
      text: 'Second.',
      over,
      wentAt: SENT + 1000,
    });
    const taken = { ...second, state: 'sent' as const, editedAt: SENT + 1000 };
    // GitHub's copy says it was edited just before the second was: that's the first.
    const items = [said('IC_1', 'First.', { lastEditedAt: since(0) })];
    const shows = (entries: OnPull[], now = items) =>
      sentRows(entries, timeline(now), rows(now), ME, false);
    expect(shows([first, second]).edits.get('IC_1')).toMatchObject({ text: 'Second.' });
    expect([...shows([first, second]).shown]).toEqual(['one']);
    expect(shows([taken]).edits.get('IC_1')).toMatchObject({ text: 'Second.' });
    // Once GitHub took the second, the first never comes back, whatever's read late.
    const late = shows([first, taken], [said('IC_1', 'Looks right.')]);
    expect(late.edits.get('IC_1')).toMatchObject({ text: 'Second.' });
    expect([...late.shown]).toEqual(['one']);
  });

  test('with no account to have sent it, a comment or a review draws no row', () => {
    const items = [said('IC_1', 'Looks right.')];
    const both = { review: approved(), revision: 2 };
    const made = sentRows([sent()], timeline(items), rows(items), undefined, false, both);
    expect(made.rows).toEqual([]);
  });
});

const HEAD = 'a'.repeat(40);

/** An approval of rozed-bot's on its way, that took the pending review `PRR_1`. */
function approved(changes: Partial<SentReview> = {}): SentReview {
  return {
    event: 'APPROVE',
    on: HEAD,
    text: 'Ship it.',
    comments: 2,
    wentAt: SENT,
    state: 'sending',
    at: undefined,
    id: undefined,
    pending: 'PRR_1',
    listed: new Set(),
    ...changes,
  };
}

/** GitHub's `approved`, as review `id`, submitted at `submittedAt`. */
function reviewed(
  id: string,
  submittedAt = since(1000),
  changes: Partial<Extract<Item, { kind: 'review' }>['review']> = {},
): Item {
  return {
    kind: 'review',
    review: {
      id,
      author: ME,
      body: 'Ship it.',
      state: 'APPROVED',
      createdAt: submittedAt,
      submittedAt,
      lastEditedAt: undefined,
      url: `https://github.com/rozed-dev/e2e/pull/94#${id}`,
      hidden: false,
      commit: HEAD,
      comments: 2,
      ...changes,
    },
  };
}

/** What the timeline on screen shows of `items`, with `review` submitted, and the comments `sends`. */
function submitted(items: Item[], review: SentReview, sends: readonly OnPull[] = []) {
  return sentRows(sends, timeline(items), rows(items), ME, false, { review, revision: 2 });
}

describe('a review the reader submitted', () => {
  test('is the last row from the press, as GitHub’s will be, with how it stands', () => {
    const items = [said('IC_1', 'Looks right.')];
    const review = approved();
    const going = { since: SENT, checking: false, review: true };
    const row = {
      kind: 'review',
      key: reviewKey(review),
      id: 'PRR_1',
      author: ME,
      at: new Date(SENT).toISOString(),
      edited: undefined,
      body: 'Ship it.',
      url: '',
      verdict: 'approved',
      dismissed: false,
      revision: 2,
      hidden: false,
      comments: 2,
      sent: { going },
    };
    expect(submitted(items, review).rows).toEqual([row]);
    const lost = submitted(items, approved({ state: 'checking' }));
    expect(lost.rows).toEqual([{ ...row, sent: { going: { ...going, checking: true } } }]);
    const at = SENT + 900;
    const taken = submitted(items, approved({ state: 'sent', at, id: 'PRR_1' }));
    const now = { ...row, at: new Date(at).toISOString(), sent: { going: undefined } };
    expect(taken.rows).toEqual([now]);
  });

  test('goes by its pending review’s ID, as GitHub’s copy will, or by a name of Lo’s where it had none', () => {
    expect(reviewKey(approved())).toBe('PRR_1');
    expect(reviewKey(approved({ state: 'sent', at: SENT, id: 'PRR_1' }))).toBe('PRR_1');
    const alone = approved({ pending: undefined, comments: 0 });
    const named = reviewKey(alone);
    expect(named).toMatch(/^sent:/);
    expect(reviewKey({ ...alone, state: 'sent', at: SENT, id: 'PRR_2' })).toBe(named);
    // GitHub made another, since the pending one was submitted there meanwhile.
    expect(reviewKey(approved({ id: 'PRR_2' }))).toBe(named);
  });

  test('comes among the comments sent, in the order they went', () => {
    const before = sent({ key: 'box-1', wentAt: SENT - 1000 });
    const after = sent({ key: 'box-2', wentAt: SENT + 1000 });
    const review = approved();
    const keys = submitted([], review, [before, after]).rows.map((row) => row.key);
    expect(keys).toEqual([sentKey(before), reviewKey(review), sentKey(after)]);
  });

  test('gives its place to GitHub’s: the one its answer named, or the pending review it took', () => {
    const review = approved();
    // Its pending review isn't listed until it's submitted.
    const pending = reviewed('PRR_1', since(0), { state: 'PENDING', submittedAt: undefined });
    expect(submitted([pending], review).rows).toHaveLength(1);
    const made = submitted([reviewed('PRR_1', since(1000), { body: 'Edited since.' })], review);
    expect(made.rows).toEqual([]);
    expect([...made.shown]).toEqual([reviewKey(review)]);
    expect([...made.landed]).toEqual([[reviewKey(review), 'PRR_1']]);
    // An earlier one just like it isn't it.
    expect(submitted([reviewed('PRR_0')], review).rows).toHaveLength(1);
    const named = approved({ state: 'sent', at: SENT, id: 'PRR_2' });
    expect(submitted([reviewed('PRR_1')], named).rows).toHaveLength(1);
    expect([...submitted([reviewed('PRR_2')], named).landed.values()]).toEqual(['PRR_2']);
  });

  test('with no pending review, is one like it that wasn’t there at the press, whatever the clocks say', () => {
    const listed = new Set(['PRR_3']);
    const review = approved({ pending: undefined, comments: 0, listed });
    const others = [
      reviewed('PRR_3', since(1000)),
      reviewed('PRR_4', since(1000), { state: 'COMMENTED' }),
      reviewed('PRR_5', since(1000), { commit: 'b'.repeat(40) }),
      reviewed('PRR_6', since(1000), { body: 'Not yet.' }),
      reviewed('PRR_7', since(1000), { author: MONA }),
    ];
    expect(submitted(others, review).rows).toHaveLength(1);
    const items = [...others, reviewed('PRR_8', since(-60_000))];
    expect([...submitted(items, review).landed.values()]).toEqual(['PRR_8']);
    // What was there isn't known: its own ID tells, once GitHub's answer names it.
    const unread = { ...review, listed: undefined };
    expect(submitted(items, unread).rows).toHaveLength(1);
    const taken = { ...unread, state: 'sent', at: SENT, id: 'PRR_8' } as const;
    expect([...submitted(items, taken).landed.values()]).toEqual(['PRR_8']);
  });
});
