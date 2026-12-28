// The comments the reader sent that main's threads and pending review don't hold yet: drawn as the
// comments they are, counted once, and gone as GitHub's own are there.

import { beforeEach, describe, expect, it } from 'vitest';

import type {
  ReviewView,
  ThreadCommentRow,
  ThreadPlaceRow,
  ThreadRow,
  ThreadsView,
} from '../contract.ts';
import {
  commentNamed,
  drawnBefore,
  forget,
  type Going,
  holdReview,
  holdThreads,
  isAhead,
  isGoing,
  isReviewNamed,
  isSaving,
  note,
  outbox,
  reviewWaits,
  reviewWith,
  sentId,
  threadNamed,
  threadsWith,
} from './outbox.ts';

const HEAD = 'h'.repeat(40);

/** New lines 4 to 6 of `src/a.ts`. */
const LINES: ThreadPlaceRow = {
  kind: 'thread',
  path: 'src/a.ts',
  commit: HEAD,
  lines: { start: { side: 'RIGHT', number: 4 }, end: { side: 'RIGHT', number: 6 } },
};

/** A comment sent as send `send`, on its way, on {@link LINES} unless `over` says. */
function going(send: string, over: Partial<Going> = {}): Going {
  return {
    send,
    place: LINES,
    text: 'Mine',
    author: 'mira-chen',
    on: HEAD,
    pending: false,
    state: 'sending',
    at: Date.parse('2026-11-13T12:00:00Z'),
    ...over,
  };
}

/** Send `send`, a reply in thread `to`. */
function reply(send: string, to: string, over: Partial<Going> = {}): Going {
  return going(send, { place: { kind: 'reply', thread: to }, ...over });
}

/** An edit to `text` of comment `comment`, which said "Mine", from box `box`. */
function edit(box: string, comment: string, text: string, over: Partial<Going> = {}): Going {
  return going(box, {
    place: { kind: 'edit', thread: 'T1', comment },
    text,
    over: ['Mine'],
    ...over,
  });
}

/** Thread `id` as main sends it, its comments as `[id, the send that made it]`. */
function thread(id: string, ...comments: [string, string?][]): ThreadRow {
  return {
    id,
    path: 'src/a.ts',
    subject: 'LINE',
    side: 'RIGHT',
    startSide: null,
    line: 6,
    startLine: null,
    originalLine: 6,
    originalStartLine: null,
    outdated: false,
    resolved: false,
    currentOn: HEAD,
    writtenOn: HEAD,
    comments: comments.map(([own, sent]): ThreadCommentRow => ({
      id: own,
      author: 'mira-chen',
      authorType: 'User',
      body: 'Mine',
      state: 'SUBMITTED',
      createdAt: '2026-11-13T12:00:01Z',
      url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r1',
      hidden: null,
      viewerCanUpdate: true,
      viewerCanDelete: true,
      review: null,
      sent,
    })),
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
  };
}

/** {@link thread}, its comments in the reader's pending review. */
function pendingThread(id: string, ...comments: [string, string?][]): ThreadRow {
  const row = thread(id, ...comments);
  return { ...row, comments: row.comments.map((each) => ({ ...each, state: 'PENDING' })) };
}

/** The threads as main sends them, `missing` of them left out. */
function read(rows: ThreadRow[], missing = 0): ThreadsView {
  return { id: 'view', status: 'ready', threads: rows, missing, compared: null, problem: null };
}

/** The reader's pending review as main sends it, of `comments`, those the sends `sent` made too. */
function pending(comments: number, sent: string[] = []): ReviewView {
  return { id: 'view', review: { kind: 'pending', id: 'R1', commit: HEAD, comments }, sent };
}

/** Thread T1, its one comment, C1, saying `body`. */
function saying(body: string): ThreadRow[] {
  const row = thread('T1', ['C1']);
  return [{ ...row, comments: [{ ...row.comments[0]!, body }] }];
}

/** The IDs of each thread's comments in `rows`, by thread. */
function ids(rows: readonly ThreadRow[]): [string, string[]][] {
  return rows.map(({ id, comments }) => [id, comments.map((each) => each.id)]);
}

describe('threads with what’s on its way', () => {
  it('have a reply after its thread’s others, and each new thread after the rest', () => {
    const rows = [thread('T1', ['C1']), thread('T2', ['C2'])];
    const sent = [going('new'), reply('first', 'T1'), reply('second', 'T1')];
    expect(ids(threadsWith(rows, sent))).toEqual([
      ['T1', ['C1', sentId('first'), sentId('second')]],
      ['T2', ['C2']],
      [sentId('new'), [sentId('new')]],
    ]);
  });

  it('have a new thread on the lines it was written on, which can be replied to', () => {
    expect(threadsWith([], [going('new')])).toMatchObject([
      {
        path: 'src/a.ts',
        subject: 'LINE',
        side: 'RIGHT',
        startSide: 'RIGHT',
        line: 6,
        startLine: 4,
        originalLine: 6,
        originalStartLine: 4,
        outdated: false,
        currentOn: HEAD,
        writtenOn: HEAD,
        viewerCanReply: true,
        viewerCanResolve: true,
        comments: [{ author: 'mira-chen', body: 'Mine', state: 'SUBMITTED' }],
      },
    ]);
    const onFile = going('file', { place: { ...LINES, lines: null }, pending: true });
    expect(threadsWith([], [onFile])).toMatchObject([
      { subject: 'FILE', line: null, viewerCanResolve: false, comments: [{ state: 'PENDING' }] },
    ]);
  });

  it('are main’s own once those hold the comment, by which send made it and never by its text', () => {
    const rows = [thread('T1', ['C1', 'new'])];
    expect(threadsWith(rows, [going('new')])).toBe(rows);
    // The same words sent again are another comment.
    expect(ids(threadsWith(rows, [going('new'), going('again')]))).toEqual([
      ['T1', ['C1']],
      [sentId('again'), [sentId('again')]],
    ]);
  });

  it('never bring back one they held, as once it’s deleted', () => {
    const rows: ThreadRow[] = [];
    expect(threadsWith(rows, [going('new', { shown: true })])).toBe(rows);
  });

  it('leave out a reply in a thread that’s gone', () => {
    expect(threadsWith([], [reply('late', 'T1')])).toEqual([]);
  });

  it('have an edit’s text in its comment, and nothing else of them changed', () => {
    const rows = [thread('T1', ['C1'], ['C2']), thread('T2', ['C3'])];
    const [edited, other] = threadsWith(rows, [edit('box', 'C2', 'Edited')]);
    expect(edited?.comments).toEqual([
      rows[0]!.comments[0],
      { ...rows[0]!.comments[1]!, body: 'Edited' },
    ]);
    expect(other).toBe(rows[1]);
    expect(threadsWith(rows, [edit('box', 'C2', 'Edited', { shown: true })])).toBe(rows);
  });
});

describe('a pending review with what’s on its way', () => {
  const none: ReviewView = { id: 'view', review: { kind: 'none' } };

  it('counts each comment that goes in it, until main’s counts it', () => {
    const sent = [going('one', { pending: true }), going('alone')];
    expect(reviewWith(pending(2), sent).review).toMatchObject({ id: 'R1', comments: 3 });
    const counted = pending(3, ['one']);
    expect(reviewWith(counted, sent)).toBe(counted);
    const after = pending(2);
    expect(reviewWith(after, [going('one', { pending: true, counted: true })])).toBe(after);
  });

  it('counts one just once where GitHub counts it before main says so, by the threads', () => {
    const was = pending(2);
    const sent = [going('one', { pending: true, before: was })];
    const two = pendingThread('T1', ['C1'], ['C2']);
    // What main had sent as it went can't count it.
    expect(reviewWith(was, sent, read([])).review).toMatchObject({ comments: 3 });
    // GitHub counts it, and the threads don't hold it yet.
    const counted = pending(3);
    expect(reviewWith(counted, sent, read([two]))).toBe(counted);
    // They do, and main's read of the review is from before.
    const both = read([two, pendingThread('T2', ['C3', 'one'])]);
    expect(reviewWith(pending(2), sent, both).review).toMatchObject({ comments: 3 });
    expect(reviewWith(counted, sent, both)).toBe(counted);
    // With threads left out, nothing tells.
    expect(reviewWith(counted, sent, read([two], 1)).review).toMatchObject({ comments: 4 });
  });

  it('counts one that waits for its file in each review main sends, as none can have it', () => {
    const sent = [going('one', { pending: true, state: 'uploading' })];
    expect(reviewWaits(sent)).toBe(true);
    expect(reviewWaits([going('one', { state: 'uploading' })])).toBe(false);
    const missing = read([pendingThread('T1', ['C1'])], 1);
    expect(reviewWith(pending(2), sent, missing).review).toMatchObject({ comments: 3 });
    const behind = read([pendingThread('T1', ['C1'])]);
    expect(reviewWith(pending(2), sent, behind).review).toMatchObject({ comments: 3 });
  });

  it('is there while the threads hold a comment of it pending that main found no review of', () => {
    const found: ReviewView = { ...none, sent: ['one'] };
    const sent = [going('one', { pending: true, shown: true })];
    const held = read([pendingThread('T1', ['C1', 'one'])]);
    expect(reviewWith(found, sent, held).review).toMatchObject({ kind: 'pending', comments: 1 });
    // Submitted since, or deleted.
    expect(reviewWith(found, sent, read([thread('T1', ['C1', 'one'])]))).toBe(found);
    expect(reviewWith(found, sent, read([]))).toBe(found);
  });

  it('is one as the first comment in it is sent, where there was none', () => {
    const sent = [going('one', { pending: true }), going('two', { pending: true })];
    expect(reviewWith(none, sent).review).toEqual({
      kind: 'pending',
      id: sentId('one'),
      commit: HEAD,
      comments: 2,
    });
    expect(reviewWith(none, [going('alone')])).toBe(none);
  });

  it('isn’t made up while Lo doesn’t know whether there’s one', () => {
    const loading: ReviewView = { id: 'view', review: { kind: 'loading' } };
    expect(reviewWith(loading, [going('one', { pending: true })])).toBe(loading);
  });

  it('is the one GitHub names once a comment it counts started it', () => {
    expect(isReviewNamed(pending(2, ['two', 'one']), sentId('one'))).toBe(true);
    expect(isReviewNamed(pending(2, ['two']), sentId('one'))).toBe(false);
    expect(isReviewNamed(none, sentId('one'))).toBe(false);
  });
});

describe('a comment GitHub has named', () => {
  const named = thread('T1', ['C1', 'new'], ['C2'], ['C3', 'reply']);

  it('is found by the ID it was drawn under before, as its thread is', () => {
    const rows = [thread('T0', ['C0']), named];
    expect(threadNamed(rows, 'T1')).toBe(named);
    expect(threadNamed(rows, sentId('new'))).toBe(named);
    // A reply starts no thread.
    expect(threadNamed(rows, sentId('reply'))).toBeUndefined();
    expect(threadNamed(rows, 'T9')).toBeUndefined();
    expect(commentNamed(named, sentId('reply'))?.id).toBe('C3');
    expect(commentNamed(named, 'C2')?.id).toBe('C2');
    expect(drawnBefore(named)).toBe(sentId('new'));
    expect(drawnBefore(thread('T0', ['C0']))).toBeUndefined();
    expect([isGoing(sentId('new')), isGoing('C1')]).toEqual([true, false]);
  });
});

describe('what’s kept of a comment on its way', () => {
  let count = 0;
  let view = '';

  beforeEach(() => {
    count += 1;
    view = `outbox-${count}`;
  });

  /** The sends the view keeps, with what each waits for still. */
  function kept(): string[] {
    return outbox
      .get(view)
      .map(({ send, state, shown, counted }) =>
        [send, state, shown && 'shown', counted && 'counted'].filter(Boolean).join(' '),
      );
  }

  it('is all of it until GitHub took it and main’s threads and review have it, in any order', () => {
    note(view, going('one', { pending: true }));
    // Main's threads have it before its answer is heard here.
    holdThreads(view, [thread('T1', ['C1', 'one'])]);
    expect(kept()).toEqual(['one sending shown']);
    note(view, going('one', { pending: true, state: 'sent' }));
    expect(kept()).toEqual(['one sent shown']);
    holdReview(view, pending(1, ['one']), undefined);
    expect(kept()).toEqual([]);

    note(view, going('two', { pending: true }));
    holdReview(view, pending(2, ['one', 'two']), undefined);
    note(view, going('two', { pending: true, state: 'sent' }));
    expect(kept()).toEqual(['two sent counted']);
    holdThreads(view, [thread('T1', ['C1', 'one'], ['C2', 'two'])]);
    expect(kept()).toEqual([]);
  });

  it('is an edit until main’s threads have its text, or, once GitHub took it, newer', () => {
    note(view, edit('box', 'C1', 'Edited\r\nhere'));
    expect(isSaving(view, 'C1')).toBe(true);
    expect(isSaving(view, 'C2')).toBe(false);
    // Another's, which GitHub goes on to refuse it for, takes no text from the reader meanwhile.
    holdThreads(view, saying('Edited elsewhere'));
    expect(kept()).toEqual(['box sending']);
    note(view, edit('box', 'C1', 'Edited\r\nhere', { state: 'sent' }));
    expect(isSaving(view, 'C1')).toBe(false);
    holdThreads(view, saying('Mine'));
    expect(kept()).toEqual(['box sent']);
    holdThreads(view, saying('Edited\nhere'));
    expect(kept()).toEqual([]);
    for (const newer of [saying('Edited since'), []]) {
      note(view, edit('next', 'C1', 'Edited', { state: 'sent' }));
      holdThreads(view, newer);
      expect(kept()).toEqual([]);
    }
  });

  it('is an edit GitHub hasn’t shown yet until its threads do, taken or not', () => {
    const ahead = () => isAhead(outbox.get(view), 'C1');
    expect(ahead()).toBe(false);
    note(view, edit('box', 'C1', 'Edited', { state: 'uploading' }));
    expect(ahead()).toBe(true);
    note(view, edit('box', 'C1', 'Edited', { state: 'sent' }));
    expect(ahead()).toBe(true);
    expect(isAhead(outbox.get(view), 'C2')).toBe(false);
    holdThreads(view, saying('Edited'));
    expect(ahead()).toBe(false);
  });

  it('is a second edit through what GitHub had before either, whichever it shows meanwhile', () => {
    note(view, edit('one', 'C1', 'First', { state: 'sent' }));
    const second = { over: ['Mine', 'First'] };
    note(view, edit('two', 'C1', 'Second', second));
    expect(threadsWith(saying('Mine'), outbox.get(view))).toEqual(saying('Second'));
    // Taken, it's the only one: neither the text before the first nor the first is newer than it.
    note(view, edit('two', 'C1', 'Second', { ...second, state: 'sent' }));
    expect(kept()).toEqual(['two sent']);
    for (const older of ['Mine', 'First']) {
      holdThreads(view, saying(older));
      expect(threadsWith(saying(older), outbox.get(view))).toEqual(saying('Second'));
    }
    holdThreads(view, saying('Second'));
    expect(kept()).toEqual([]);
  });

  it('is an edit back to what it said through GitHub’s copy of that until GitHub took it', () => {
    note(view, edit('one', 'C1', 'First', { state: 'sent' }));
    const back = { over: ['Mine', 'First'] };
    note(view, edit('two', 'C1', 'Mine', back));
    // Read before the first was saved: it says nothing of this one.
    holdThreads(view, saying('Mine'));
    expect(kept()).toEqual(['one sent', 'two sending']);
    note(view, edit('two', 'C1', 'Mine', { ...back, state: 'sent' }));
    holdThreads(view, saying('Mine'));
    // And the first doesn't come back.
    expect(kept()).toEqual([]);
  });

  it('is done where it posted at once, the review it was to join submitted meanwhile', () => {
    note(view, going('one', { pending: true, state: 'sent' }));
    const posted = [thread('T1', ['C1', 'one'])];
    holdThreads(view, posted);
    expect(kept()).toEqual(['one sent shown']);
    holdReview(view, { id: view, review: { kind: 'none' }, sent: ['one'] }, read(posted));
    expect(kept()).toEqual([]);
  });

  it('is where it goes now, and says nothing changed when told the same', () => {
    note(view, going('one'));
    const was = outbox.get(view);
    note(view, going('one'));
    expect(outbox.get(view)).toBe(was);
    note(view, going('one', { place: { ...LINES, path: 'src/b.ts' }, state: 'checking' }));
    expect(outbox.get(view)).toMatchObject([
      { send: 'one', place: { path: 'src/b.ts' }, state: 'checking' },
    ]);
  });

  it('is nothing once it didn’t go', () => {
    note(view, going('one'));
    note(view, going('two', { state: 'sent' }));
    forget(view, 'one');
    expect(kept()).toEqual(['two sent']);
  });
});
