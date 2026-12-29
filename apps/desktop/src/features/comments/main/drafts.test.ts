import { PullRef } from '@lo/github';
import { expect, test } from 'vitest';

import { openDatabase } from '../../../main/database.ts';
import { migrate } from '../../../main/migrations.ts';
import type { DraftPlaceRow, OldSide, ThreadPlaceRow } from '../contract.ts';
import { DraftStore, placeJson, SUMMARY } from './drafts.ts';

// The feature's migrations, named by their paths in the app, as main finds them.
const migrations = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('../migrations/*.sql', {
      eager: true,
      query: '?raw',
      import: 'default',
    }),
  ).map(([path, sql]) => [path.replace(/^\.\.\//, '/src/features/comments/'), sql]),
);

function database() {
  const opened = openDatabase(':memory:');
  migrate(opened, migrations);
  return opened;
}

const PULL = new PullRef('rozed-dev', 'e2e', 94);
const R1 = '1'.repeat(40);
const R2 = '2'.repeat(40);

function on(commit: string, path: string, line?: number): ThreadPlaceRow {
  const lines =
    line === undefined ? null : { start: null, end: { side: 'RIGHT' as const, number: line } };
  return { kind: 'thread', commit, path, lines };
}

test('a draft is saved as typed, comes back restored, and blank text removes it', () => {
  const db = database();
  const store = new DraftStore(db, () => 500);
  expect(store.save('Rozed-Bot', PULL, on(R1, 'a.ts', 4), 'Typed')).toBe(true);
  expect(store.save('rozed-bot', PULL, on(R1, 'a.ts', 4), 'Typed')).toBe(false);
  expect(store.of('rozed-bot', PULL)).toEqual([
    {
      place: on(R1, 'a.ts', 4),
      text: 'Typed',
      savedAt: 500,
      restored: false,
      sent: null,
      sentAt: null,
      base: null,
      home: null,
      old: null,
      waits: null,
      pressed: null,
    },
  ]);
  const again = new DraftStore(db);
  expect(again.of('ROZED-BOT', new PullRef('Rozed-Dev', 'E2E', 94))).toMatchObject([
    { text: 'Typed', restored: true },
  ]);
  expect(again.save('rozed-bot', PULL, on(R1, 'a.ts', 4), '  ')).toBe(true);
  expect(new DraftStore(db).of('rozed-bot', PULL)).toEqual([]);
});

test('a draft keeps the code block it was written from through a restart, until it’s moved', () => {
  const db = database();
  const store = new DraftStore(db, () => 500);
  const home = {
    commit: R1,
    path: 'a.ts',
    block: { start: 2, end: 8 },
    at: { side: 'new' as const, from: 4, to: 4 },
    why: 'untouched' as const,
    head: R1,
  };
  const onPull: DraftPlaceRow = { kind: 'conversation' };
  expect(store.save('rozed-bot', PULL, onPull, 'From a block', home)).toBe(true);
  // The same text with the same home changes nothing; no home given keeps it.
  expect(store.save('rozed-bot', PULL, onPull, 'From a block', home)).toBe(false);
  expect(store.save('rozed-bot', PULL, onPull, 'From a block, still')).toBe(true);
  expect(new DraftStore(db).of('rozed-bot', PULL)).toMatchObject([
    { place: onPull, text: 'From a block, still', home, restored: true },
  ]);
  // Moved to the diff, it has none; a home Lo can't read is none too.
  expect(store.save('rozed-bot', PULL, onPull, 'From a block, still', null)).toBe(true);
  expect(new DraftStore(db).of('rozed-bot', PULL)).toMatchObject([{ home: null }]);
  db.prepare('UPDATE comments_drafts SET home = ?').run('{"commit":"nope"}');
  expect(new DraftStore(db).of('rozed-bot', PULL)).toMatchObject([{ home: null }]);
});

test('a draft pressed to go that waits for a file says so once, through a restart, until it’s saved without, and which go in the review', () => {
  const db = database();
  const store = new DraftStore(db);
  const [waits, sent, alone] = [on(R1, 'a.ts', 4), on(R1, 'b.ts', 4), on(R1, 'c.ts', 4)];
  store.save('rozed-bot', PULL, alone, 'Typed');
  for (const place of [waits, sent]) {
    store.save('rozed-bot', PULL, place, 'With a file');
    expect(
      store.save('rozed-bot', PULL, place, 'With a file', null, null, { waits: 'review' }),
    ).toBe(true);
  }
  expect(store.reviewWaits('rozed-bot', PULL)).toBe(true);
  expect(store.reviewWaits('elle-kzn', PULL)).toBe(false);
  // Sent, as its file came in.
  expect(store.save('rozed-bot', PULL, sent, 'With a file')).toBe(true);
  expect(store.save('rozed-bot', PULL, waits, 'With a file', null, null, { waits: 'alone' })).toBe(
    true,
  );
  expect(store.reviewWaits('rozed-bot', PULL)).toBe(false);
  const again = new DraftStore(db);
  expect(again.takeWaiting()).toEqual([{ account: 'rozed-bot', pull: PULL, place: waits }]);
  expect(again.takeWaiting()).toEqual([]);
  expect(new DraftStore(db).takeWaiting()).toEqual([]);
  // It didn't go, from then on.
  const kept = { text: 'With a file', pressed: 'alone' };
  expect(again.get('rozed-bot', PULL, waits)).toMatchObject(kept);
  expect(new DraftStore(db).get('rozed-bot', PULL, waits)).toMatchObject(kept);
});

test('a draft pressed to go says what it was to go in until GitHub has it, whatever’s typed in it since', () => {
  const db = database();
  const store = new DraftStore(db);
  const place = on(R1, 'a.ts', 4);
  const kept = () => {
    const now = store.get('rozed-bot', PULL, place)?.pressed;
    expect(new DraftStore(db).get('rozed-bot', PULL, place)?.pressed).toBe(now);
    return now;
  };
  store.save('rozed-bot', PULL, place, 'Sent', undefined, null, { pressed: 'review' });
  store.markSent('rozed-bot', PULL, place, 'Sent');
  expect(kept()).toBe('review');
  // Its answer was lost, and words were added to it before it was found.
  store.save('rozed-bot', PULL, place, 'Sent, and more');
  expect(kept()).toBe('review');
  store.took('rozed-bot', PULL, place, 'Sent');
  expect(store.get('rozed-bot', PULL, place)).toMatchObject({ text: 'Sent, and more' });
  expect(kept()).toBeNull();
  // Typed before its window heard that, too.
  store.save('rozed-bot', PULL, place, 'Sent, and yet more');
  expect(kept()).toBeNull();
  // Refused, it's still that, until the reader takes it back.
  store.save('rozed-bot', PULL, place, 'Sent, and more', undefined, null, { pressed: 'alone' });
  store.markSent('rozed-bot', PULL, place, 'Sent, and more');
  store.markSent('rozed-bot', PULL, place, null);
  expect(kept()).toBe('alone');
  expect(store.save('rozed-bot', PULL, place, 'Sent, and more')).toBe(false);
  expect(kept()).toBe('alone');
  const back = { pressed: null };
  expect(store.save('rozed-bot', PULL, place, 'Sent, and more', undefined, null, back)).toBe(true);
  expect(kept()).toBeNull();
});

test('a place of a kind Lo doesn’t know is kept in the database and never opened', () => {
  const db = database();
  db.prepare(
    `INSERT INTO comments_drafts (account, owner, repo, number, place, body, sent, saved_at)
     VALUES ('rozed-bot', 'rozed-dev', 'e2e', 94, ?, 'Later', NULL, 1)`,
  ).run(JSON.stringify({ kind: 'review', id: 'x' }));
  const store = new DraftStore(db);
  expect(store.of('rozed-bot', PULL)).toEqual([]);
  store.forget('someone');
  expect(db.prepare('SELECT count(*) AS n FROM comments_drafts').get()?.n).toBe(1);
});

test('the sent mark, with when it was sent, keeps a draft through blank text and a restart until it’s settled', () => {
  const db = database();
  const store = new DraftStore(db, () => 500);
  const place = on(R1, 'a.ts', 4);
  store.save('rozed-bot', PULL, place, 'Sent');
  store.markSent('rozed-bot', PULL, place, 'Sent', 9_000);
  expect(store.save('rozed-bot', PULL, place, '')).toBe(true);
  expect(store.get('rozed-bot', PULL, place)).toMatchObject({
    text: '',
    savedAt: 500,
    sent: 'Sent',
    sentAt: 9_000,
  });
  expect(new DraftStore(db).get('rozed-bot', PULL, place)).toMatchObject({
    sent: 'Sent',
    sentAt: 9_000,
  });
  store.markSent('rozed-bot', PULL, place, null);
  expect(store.get('rozed-bot', PULL, place)).toMatchObject({ sent: null, sentAt: null });
  expect(store.take('rozed-bot', PULL, place)).toMatchObject({ sent: null });
});

test('drafts on an older revision move to the newer one where their file is the same', () => {
  const store = new DraftStore(database());
  store.save('rozed-bot', PULL, on(R1, 'same.ts', 3), 'Moves');
  store.save('rozed-bot', PULL, on(R1, 'changed.ts', 3), 'Stays');
  store.save('rozed-bot', PULL, on(R1, 'same.ts'), 'On the file');
  const moved = store.moveToLatest('rozed-bot', PULL, R2, 't1', (place) =>
    place.path === 'same.ts' ? { ...place, commit: R2 } : undefined,
  );
  expect(moved).toEqual([
    { from: on(R1, 'same.ts'), to: on(R2, 'same.ts') },
    { from: on(R1, 'same.ts', 3), to: on(R2, 'same.ts', 3) },
  ]);
  expect(store.of('rozed-bot', PULL).map(({ place, text }) => [placeJson(place), text])).toEqual(
    [
      [placeJson(on(R1, 'changed.ts', 3)), 'Stays'],
      [placeJson(on(R2, 'same.ts', 3)), 'Moves'],
      [placeJson(on(R2, 'same.ts')), 'On the file'],
    ].toSorted(([a], [b]) => (a! < b! ? -1 : 1)),
  );
});

test('a draft keeps what its old side was last said to be numbered in, through a restart', () => {
  const db = database();
  const store = new DraftStore(db);
  const place: ThreadPlaceRow = {
    kind: 'thread',
    commit: R1,
    path: 'a.ts',
    lines: { start: null, end: { side: 'LEFT', number: 4 } },
  };
  const [then, now] = [
    { at: 'c'.repeat(40), base: null },
    { at: 'd'.repeat(40), base: 'e'.repeat(40) },
  ];
  store.save('rozed-bot', PULL, place, 'Why', null, now);
  store.save('rozed-bot', PULL, place, 'Why?', null, then);
  const kept = () => new DraftStore(db).get('rozed-bot', PULL, place)?.old;
  expect(kept()).toEqual(then);
  // One that can't say leaves it as it was.
  store.save('rozed-bot', PULL, place, 'Why?', null, { at: null, base: null, unsure: true });
  store.save('rozed-bot', PULL, place, 'Why?');
  expect(kept()).toEqual(then);
  store.renumber('rozed-bot', PULL, [{ from: place, to: place }], now, 't1');
  expect(kept()).toEqual(now);
  expect(store.get('rozed-bot', PULL, place)?.text).toBe('Why?');
  store.markSent('rozed-bot', PULL, place, 'T_1');
  expect(store.renumber('rozed-bot', PULL, [{ from: place, to: place }], then, 't1')).toEqual([]);
  expect(kept()).toEqual(now);
  // One this version can't read is none.
  db.prepare('UPDATE comments_drafts SET old_side = ?').run('{"at":4}');
  expect(kept()).toBeNull();
});

/** A comment on old line `number` of `a.ts`. */
function onOld(number: number): ThreadPlaceRow {
  const end = { side: 'LEFT', number } as const;
  return { kind: 'thread', commit: R1, path: 'a.ts', lines: { start: null, end } };
}

/** The old side of a diff that starts at the commit all of `digit`. */
function startAt(digit: string): OldSide {
  return { at: digit.repeat(40), base: null };
}

test('a draft whose lines got other numbers is found by those it was written with', () => {
  const store = new DraftStore(database());
  const [one, two, three] = [startAt('c'), startAt('d'), startAt('e')];
  const goes = (was: number, to: number, now = two) =>
    store.renumber('rozed-bot', PULL, [{ from: onOld(was), to: onOld(to) }], now, 't1');
  const where = (line: number, old = one) => store.whereNow('rozed-bot', PULL, onOld(line), old);
  store.save('rozed-bot', PULL, onOld(4), 'Why?', null, one);
  expect(where(4)).toEqual(onOld(4));
  goes(4, 6);
  expect(where(4)).toEqual(onOld(6));
  // Line 4 as it's numbered now is another line, with no draft yet.
  expect(where(4, two)).toEqual(onOld(4));
  // Followed however often it went, and back again.
  goes(6, 9, three);
  expect(where(4)).toEqual(onOld(9));
  expect(where(6, two)).toEqual(onOld(9));
  goes(9, 4, one);
  expect(where(6, two)).toEqual(onOld(4));
  expect(where(4)).toEqual(onOld(4));
  store.take('rozed-bot', PULL, onOld(4));
  expect(where(6, two)).toEqual(onOld(6));
});

test('comments at one place, each written while the last was sent, are drafts of their own', () => {
  const db = database();
  const store = new DraftStore(db);
  const place = on(R1, 'same.ts', 3);
  const next: DraftPlaceRow = { ...place, nth: 1 };
  store.save('rozed-bot', PULL, place, 'First');
  store.save('rozed-bot', PULL, next, 'Second');
  store.markSent('rozed-bot', PULL, place, 'First');
  expect(new DraftStore(db).get('rozed-bot', PULL, next)).toMatchObject({
    place: next,
    text: 'Second',
    sent: null,
  });
  // Each moves on its own: the one sent stays until it's settled.
  const moving = () =>
    store.moveToLatest('rozed-bot', PULL, R2, 't1', (from) => ({ ...from, commit: R2 }));
  const at = (commit: string) =>
    store
      .of('rozed-bot', PULL)
      .filter((kept) => kept.place.kind === 'thread' && kept.place.commit === commit)
      .map(({ text }) => text);
  expect(moving()).toHaveLength(1);
  expect([at(R1), at(R2)]).toEqual([['First'], ['Second']]);
  store.markSent('rozed-bot', PULL, place, null);
  expect(moving()).toHaveLength(1);
  expect(at(R2).toSorted()).toEqual(['First', 'Second']);
});

test('drafts go with a repository GitHub names anew, each once, but those on their way', () => {
  const db = database();
  const store = new DraftStore(db);
  const renamed = new PullRef('new-org', 'e2e', 94);
  const [same, other, going] = [on(R1, 'a.ts', 1), on(R1, 'a.ts', 2), on(R1, 'a.ts', 3)];
  store.save('rozed-bot', PULL, same, 'Saved by both names');
  store.save('rozed-bot', renamed, same, 'Saved by both names');
  store.save('rozed-bot', PULL, other, 'Old');
  store.save('rozed-bot', renamed, other, 'New');
  store.save('rozed-bot', PULL, going, 'On its way');
  store.save('mikescorn', PULL, SUMMARY, 'Another account’s');
  // Only the one that went after another is elsewhere than it was.
  expect(store.renamed(PULL, renamed, 't1', (_account, { text }) => text === 'On its way')).toEqual(
    [{ account: 'rozed-bot', from: other, to: { ...other, nth: 1 } }],
  );
  for (const each of [store, new DraftStore(db)]) {
    expect(each.of('rozed-bot', PULL).map(({ text }) => text)).toEqual(['On its way']);
    expect(each.of('rozed-bot', renamed).map(({ place, text }) => [place, text])).toEqual([
      [same, 'Saved by both names'],
      [{ ...other, nth: 1 }, 'Old'],
      [other, 'New'],
    ]);
    expect(each.get('mikescorn', renamed, SUMMARY)?.text).toBe('Another account’s');
    expect(each.get('mikescorn', PULL, SUMMARY)).toBeUndefined();
  }
});

test('a draft GitHub has goes, but text typed since stays, as never sent', () => {
  const db = database();
  const store = new DraftStore(db, () => 500);
  const [same, typed, cleared] = [on(R1, 'a.ts', 1), on(R1, 'a.ts', 2), on(R1, 'a.ts', 3)];
  for (const place of [same, typed, cleared]) {
    store.save('rozed-bot', PULL, place, 'Sent.');
    store.markSent('rozed-bot', PULL, place, 'Sent.');
  }
  store.save('rozed-bot', PULL, typed, 'Typed since.');
  store.save('rozed-bot', PULL, cleared, '');
  for (const place of [same, typed, cleared]) store.took('rozed-bot', PULL, place, 'Sent.');

  const left = [{ place: typed, text: 'Typed since.', sent: null, sentAt: null }];
  for (const each of [store, new DraftStore(db)]) {
    expect(each.of('rozed-bot', PULL)).toMatchObject(left);
    expect(each.of('rozed-bot', PULL)).toHaveLength(1);
  }
});

/** What the database throws on a full disk. */
function full(): never {
  throw new Error('database or disk is full');
}

test('a draft GitHub has goes until Lo quits though that can’t be saved, and is found marked sent then', () => {
  const db = database();
  const store = new DraftStore(db, () => 500);
  store.save('rozed-bot', PULL, SUMMARY, 'Sent.');
  store.markSent('rozed-bot', PULL, SUMMARY, 'Sent.');

  // Nor is it let go of where what's saved with it can't be.
  expect(() => store.took('rozed-bot', PULL, SUMMARY, 'Sent.', full)).toThrow(/full/);

  expect(store.get('rozed-bot', PULL, SUMMARY)).toBeUndefined();
  expect(new DraftStore(db).markedSummaries()).toMatchObject([{ kept: { sent: 'Sent.' } }]);
});

test('an edit’s draft keeps the text it started from through blank text and a restart', () => {
  const db = database();
  const store = new DraftStore(db, () => 500);
  const place: DraftPlaceRow = { kind: 'edit', thread: 'PRRT_1', comment: 'PRRC_1' };
  expect(store.startEdit('rozed-bot', PULL, place, 'GitHub’s text')).toBe(true);
  expect(store.get('rozed-bot', PULL, place)).toMatchObject({
    text: 'GitHub’s text',
    base: 'GitHub’s text',
  });
  store.save('rozed-bot', PULL, place, 'Typed');
  // Started again, it's the draft there that stays.
  expect(store.startEdit('rozed-bot', PULL, place, 'Newer')).toBe(false);
  store.save('rozed-bot', PULL, place, '');
  expect(new DraftStore(db).get('rozed-bot', PULL, place)).toMatchObject({
    text: '',
    base: 'GitHub’s text',
    restored: true,
  });
  store.take('rozed-bot', PULL, place);
  expect(new DraftStore(db).of('rozed-bot', PULL)).toEqual([]);
});

/** An edit of comment `comment`. */
const edit = (comment: string): DraftPlaceRow => ({ kind: 'edit', thread: 'PRRT_1', comment });

test('a draft still as its box started goes as Lo starts, with nobody’s words in it, but one pressed to go', () => {
  const db = database();
  const store = new DraftStore(db, () => 500);
  store.startEdit('rozed-bot', PULL, edit('untouched'), 'GitHub’s\r\ntext');
  store.save('rozed-bot', PULL, edit('untouched'), 'GitHub’s\ntext');
  store.startEdit('rozed-bot', PULL, edit('typed'), 'GitHub’s text');
  store.save('rozed-bot', PULL, edit('typed'), 'GitHub’s text, longer');
  store.startEdit('rozed-bot', PULL, edit('sent'), 'GitHub’s text');
  store.markSent('rozed-bot', PULL, edit('sent'), 'GitHub’s text');
  // An edit keeps what it started from as it's pressed.
  for (const how of ['pressed', 'waits'] as const) {
    store.startEdit('rozed-bot', PULL, edit(how), 'GitHub’s text');
    store.save('rozed-bot', PULL, edit(how), 'GitHub’s text', undefined, null, { [how]: 'alone' });
  }
  const suggest = (line: number, text: string, base?: string) =>
    store.save('rozed-bot', PULL, on(R1, 'a.ts', line), text, null, null, { base });
  suggest(1, 'A block', 'A block');
  suggest(2, 'Why? A block', 'A block');
  // Pressed to go, and not gone: it says no more what it started from.
  suggest(3, 'A block', 'A block');
  suggest(3, 'A block');
  const left = new DraftStore(db).of('rozed-bot', PULL).map(({ place, text }) => [place, text]);
  expect(left).toEqual([
    [edit('pressed'), 'GitHub’s text'],
    [edit('sent'), 'GitHub’s text'],
    [edit('typed'), 'GitHub’s text, longer'],
    [edit('waits'), 'GitHub’s text'],
    [on(R1, 'a.ts', 2), 'Why? A block'],
    [on(R1, 'a.ts', 3), 'A block'],
  ]);
  // Those that went are gone from the database too.
  expect(db.prepare('SELECT count(*) AS n FROM comments_drafts').get()).toMatchObject({ n: 6 });
});

test('blank text takes a suggestion’s draft, whatever it started from', () => {
  const db = database();
  const store = new DraftStore(db);
  const place = on(R1, 'a.ts', 4);
  store.save('rozed-bot', PULL, place, 'A block', null, null, { base: 'A block' });
  expect(store.get('rozed-bot', PULL, place)).toMatchObject({ base: 'A block' });
  expect(store.save('rozed-bot', PULL, place, '')).toBe(true);
  expect(store.of('rozed-bot', PULL)).toEqual([]);
});

test('an edit discarded and brought back keeps what it started from', () => {
  const store = new DraftStore(database());
  const place: DraftPlaceRow = { kind: 'edit', thread: 'PRRT_1', comment: 'PRRC_1' };
  store.startEdit('rozed-bot', PULL, place, 'GitHub’s text');
  store.take('rozed-bot', PULL, place);
  store.save('rozed-bot', PULL, place, 'Mine', undefined, null, { base: 'GitHub’s text' });
  expect(store.get('rozed-bot', PULL, place)).toMatchObject({
    text: 'Mine',
    base: 'GitHub’s text',
  });
});

test('a reply’s draft is kept by its thread, and stays where it is as a newer push is shown', () => {
  const store = new DraftStore(database());
  const place: DraftPlaceRow = { kind: 'reply', thread: 'PRRT_1' };
  store.save('rozed-bot', PULL, place, 'A reply');
  expect(store.startEdit('rozed-bot', PULL, place, 'Not an edit')).toBe(false);
  expect(store.moveToLatest('rozed-bot', PULL, R2, 't1', () => undefined)).toEqual([]);
  expect(store.of('rozed-bot', PULL)).toMatchObject([{ place, text: 'A reply', base: null }]);
});

test('the summary is kept beside the threads’ drafts, its mark of a review sent too, a blank one’s included', () => {
  const db = database();
  const store = new DraftStore(db, () => 700);
  store.save('rozed-bot', PULL, on(R1, 'a.ts', 4), 'A line');
  expect(store.save('rozed-bot', PULL, SUMMARY, 'Looks good')).toBe(true);
  // The boxes' drafts are only the boxes'.
  expect(store.of('rozed-bot', PULL).map(({ text }) => text)).toEqual(['A line']);
  expect(store.get('rozed-bot', PULL, SUMMARY)).toMatchObject({ text: 'Looks good', sent: null });
  // A review sent with no summary keeps a blank one, marked, so the mark outlasts a restart.
  store.take('rozed-bot', PULL, SUMMARY);
  store.markSent('rozed-bot', PULL, SUMMARY, 'Ignored', 800);
  expect(store.get('rozed-bot', PULL, SUMMARY)).toBeUndefined();
  store.markSent('rozed-bot', PULL, SUMMARY, '', 800, true);
  const again = new DraftStore(db);
  expect(again.markedSummaries()).toMatchObject([
    { account: 'rozed-bot', kept: { place: SUMMARY, text: '', sent: '', sentAt: 800 } },
  ]);
  expect(again.marked()).toEqual([]);
  expect(again.of('rozed-bot', PULL).map(({ text }) => text)).toEqual(['A line']);
});
