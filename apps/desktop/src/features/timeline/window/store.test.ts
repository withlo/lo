// @vitest-environment jsdom
// A timeline's first rows wait for the posts among them to be ready to draw, so none changes its size
// once it's drawn. One read before the reader comes to it waits for them, and nothing in it is new.
// And which reviews it has, as one is submitted.

import { beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { type FakeBridge, installBridge } from '../../../window/test/bridge.ts';
import type * as Comments from '../../comments/window/shared.ts';
import type { ReviewThreads } from '../../comments/window/shared.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import type { Item, TimelineView } from '../contract.ts';
import {
  claim,
  look,
  lookAgain,
  newsIn,
  places,
  readTimeline,
  reviewsListed,
  showTimeline,
  shownTimelines,
  sidebars,
  takeReviewThreads,
  takeSidebar,
  takeTimeline,
  unseen,
} from './store.ts';

/** Whether the tab still finds out what to open on. */
const tabs = vi.hoisted(() => ({ choosing: false }));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  stillChoosing: () => tabs.choosing,
}));

/** The posts asked to be made ready, and what says they are. */
const posts = vi.hoisted(() => ({ asked: [] as string[][], ready: (): void => undefined }));

vi.mock(
  '../../comments/window/shared.ts',
  async (original) =>
    ({
      ...(await original<typeof Comments>()),
      readyPosts: (_view, _pull, asked) => {
        posts.asked.push(asked.map(({ markdown }) => markdown));
        return new Promise((resolve) => {
          posts.ready = resolve;
        });
      },
    }) satisfies Partial<typeof Comments>,
);

let id = 't0';

/** The tab on screen. */
const tab = (): PullTab => ({ kind: 'pull', id, owner: 'rozed-dev', repo: 'e2e', number: 94 });

/** Main, which the window asks. */
let bridge: FakeBridge;

const at = '2026-11-06T12:00:00Z';

/** The timeline as main read it, whose description says `body`, with comments that say `said`. */
function read(body: string, said: readonly string[] = []): TimelineView {
  return {
    id,
    status: 'ready',
    timeline: {
      description: { author: { login: 'mona', type: 'User' }, body, createdAt: at },
      items: said.map((words) => ({
        cursor: `c${words}`,
        item: {
          kind: 'comment',
          comment: {
            id: words,
            author: { login: 'mona', type: 'User' },
            body: words,
            createdAt: at,
            lastEditedAt: undefined,
            url: `https://github.com/rozed-dev/e2e/pull/94#${words}`,
            hidden: undefined,
            viewerCanUpdate: false,
            viewerCanDelete: false,
          },
        },
      })),
      leftOut: 0,
      count: said.length,
      shownUpdatedAt: at,
      readInFullAt: at,
    },
    cause: null,
    details: null,
    retryAt: null,
    stalled: false,
  };
}

/** An approval of mona's, as review `name`. */
function review(name: string): { cursor: string; item: Item } {
  return {
    cursor: name,
    item: {
      kind: 'review',
      review: {
        id: name,
        author: { login: 'mona', type: 'User' },
        body: '',
        state: 'APPROVED',
        createdAt: at,
        submittedAt: at,
        lastEditedAt: undefined,
        url: `https://github.com/rozed-dev/e2e/pull/94#${name}`,
        hidden: false,
        commit: undefined,
        comments: 0,
      },
    },
  };
}

/** The same, with a review of mona's before the comments that say `said`. */
function withReview(said: readonly string[]): TimelineView {
  const all = read('Plain words.', said);
  return {
    ...all,
    timeline: { ...all.timeline!, items: [review('PRR_1'), ...all.timeline!.items] },
  };
}

/** That review's one thread, with replies of ivo's, by their ids. */
function replies(...ids: readonly string[]): ReviewThreads {
  const line = {
    thread: 'PRRT_1',
    comment: 'PRRC_1',
    path: 'src/a.ts',
    where: 'line 5',
    words: 'Why?',
    url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r1',
    own: 1,
    replies: ids.length,
    last: 'ivo',
    pending: 0,
    resolved: false,
    outdated: false,
  };
  return {
    status: 'ready',
    lines: new Map([['PRR_1', [line]]]),
    replies: new Map([['PRRT_1', ids.map((each) => ({ id: each, author: 'ivo', review: null }))]]),
  };
}

/** What main answers when it's asked for a timeline: nothing yet, unless a test says. */
let answer: () => unknown = () => new Promise(() => undefined);

// The feature's client keeps the bridge it was made with.
beforeAll(() => {
  bridge = installBridge({
    'timeline.show': () => answer(),
    'revisions.list': () => undefined,
  });
});

beforeEach(() => {
  id = `t${Number(id.slice(1)) + 1}`;
  posts.asked = [];
  tabs.choosing = false;
  answer = () => new Promise(() => undefined);
  bridge.calls.length = 0;
});

test('a timeline’s first rows come once its posts are ready to draw, as main last sent them, and what comes after at once', async () => {
  showTimeline(tab());
  takeTimeline(read('Plain words.'));
  const last = read('Edited words.');
  takeTimeline(last);
  await Promise.resolve();
  expect(shownTimelines.get(id)).toBeUndefined();
  posts.ready();
  await vi.waitFor(() => expect(shownTimelines.get(id)).toBe(last));
  const next = read('Edited again.');
  takeTimeline(next);
  expect(shownTimelines.get(id)).toBe(next);
  expect(posts.asked).toEqual([['Plain words.']]);
});

test('the posts made ready are those the timeline opens on, on both sides of where the reader was', () => {
  const said = Array.from({ length: 30 }, (_, index) => `${index}`);
  const view = read('Plain words.', said);
  places.set(id, { key: '20', offset: 300 });
  showTimeline(tab());
  takeTimeline(view);
  expect(posts.asked).toEqual([said.slice(12, 28)]);
});

test('a timeline read behind another view is there as the reader comes to it, as main last sent it, with nothing new', async () => {
  readTimeline(tab(), false);
  takeTimeline(read('Plain words.', ['First']));
  const last = read('Plain words.', ['First', 'Second']);
  takeTimeline(last);
  expect(posts.asked).toEqual([]);

  showTimeline(tab());
  expect(posts.asked).toEqual([['Plain words.', 'First', 'Second']]);
  posts.ready();
  await vi.waitFor(() => expect(shownTimelines.get(id)).toBe(last));
  expect(unseen.get(id).size).toBe(0);
  // Main hears that the reader waits on it now, and nothing else twice.
  expect(bridge.calls).toEqual([
    ['timeline.show', { id, waited: false, shown: false }],
    ['revisions.list', { id }],
    ['timeline.show', { id, waited: true, shown: true }],
  ]);
  takeTimeline(read('Plain words.', ['First', 'Second', 'Third']));
  expect(unseen.get(id).size).toBe(1);
});

test('what came while its tab was behind another is new as it comes back, until it’s been on screen', async () => {
  showTimeline(tab());
  takeTimeline(withReview(['First']));
  posts.ready();
  await vi.waitFor(() => expect(shownTimelines.get(id)).toBeDefined());
  const leave = look(id, { take() {}, still: () => false, seen: () => [] });
  takeReviewThreads(id, replies('One'));
  leave();
  // Drawn nowhere, it takes what's read.
  const now = withReview(['First', 'Second']);
  takeTimeline(now);
  expect(shownTimelines.get(id)).toBe(now);

  const onScreen = new Set<string>();
  const again = look(id, {
    take() {},
    still: () => false,
    seen: (keys) => [...keys].filter((key) => onScreen.has(key)),
  });
  takeReviewThreads(id, replies('One', 'Two'));
  lookAgain(id);
  expect(newsIn(id)?.says).toBe('2 new events');
  for (const key of unseen.get(id)) onScreen.add(key);
  lookAgain(id);
  expect(newsIn(id)?.says).toBe('1 new reply');
  again();
});

test('what puts the first answer right goes on screen at once, wherever the reader is, with nothing new', async () => {
  showTimeline(tab());
  takeTimeline(read('Plain words.', ['First']));
  posts.ready();
  await vi.waitFor(() => expect(shownTimelines.get(id)).toBeDefined());
  const leave = look(id, { take() {}, still: () => false, seen: () => [] });
  const right: TimelineView = { ...read('Plain words.', ['First', 'Second']), amends: true };
  takeTimeline(right);
  expect([shownTimelines.get(id), unseen.get(id).size]).toEqual([right, 0]);
  // What comes after waits for the reader, and is new.
  takeTimeline(read('Plain words.', ['First', 'Second', 'Third']));
  expect([shownTimelines.get(id), unseen.get(id).size]).toEqual([right, 1]);
  leave();
});

test('one read behind the diff has the review they submit there, and still waits for its posts', async () => {
  readTimeline(tab(), false);
  const all = read('Plain words.', ['First']);
  const timeline = { ...all.timeline!, items: [...all.timeline!.items, review('PRR_1')] };
  const view = { ...all, timeline };
  takeTimeline(view);
  expect([...reviewsListed(id)!]).toEqual(['PRR_1']);
  claim(id, { kind: 'reviewed', review: 'PRR_1' });
  expect(shownTimelines.get(id)).toBeUndefined();
  showTimeline(tab());
  expect(posts.asked).toEqual([['Plain words.', 'First']]);
  posts.ready();
  await vi.waitFor(() => expect(shownTimelines.get(id)).toBe(view));
});

test('one that failed before the reader came loads as they come, and says why again only once main does', async () => {
  const failed: TimelineView = { ...read(''), status: 'failed', timeline: null };
  readTimeline(tab(), true);
  takeTimeline(failed);
  showTimeline(tab());
  // Nothing of the failure is drawn as main is asked, which reads it again.
  expect(shownTimelines.get(id)).toBeUndefined();
  expect(bridge.calls.at(-1)).toEqual(['timeline.show', { id, waited: true, shown: true }]);
  const loading: TimelineView = { ...failed, status: 'loading' };
  takeTimeline(loading);
  expect(shownTimelines.get(id)).toBe(loading);
  takeTimeline(failed);
  expect(shownTimelines.get(id)).toBe(failed);
});

test('one that failed since GitHub can’t be reached says so once main has answered', async () => {
  const failed: TimelineView = { ...read(''), status: 'failed', timeline: null };
  readTimeline(tab(), false);
  takeTimeline(failed);
  answer = () => ({ timeline: failed, sidebar: { id, sidebar: null } });
  showTimeline(tab());
  await vi.waitFor(() => expect(shownTimelines.get(id)).toBe(failed));
});

test('one read while its tab finds out what to open on is made ready at once', () => {
  tabs.choosing = true;
  readTimeline(tab(), true);
  takeTimeline(read('Plain words.'));
  expect(posts.asked).toEqual([['Plain words.']]);
  // Main has nothing more to read as it's shown.
  bridge.calls.length = 0;
  showTimeline(tab());
  expect(bridge.calls).toEqual([]);
});

test('main hears that a timeline is on screen while nothing of it is in, and until then that it may be', () => {
  tabs.choosing = true;
  readTimeline(tab(), true);
  takeTimeline({ ...read(''), status: 'loading', timeline: null });
  showTimeline(tab());
  expect(bridge.calls).toEqual([
    ['timeline.show', { id, waited: true, shown: false }],
    ['revisions.list', { id }],
    ['timeline.show', { id, waited: true, shown: true }],
  ]);
});

test('where the reader is gets taken before what goes beside the description comes, which makes it taller', () => {
  const taken: unknown[] = [];
  const away = look(id, {
    take: () => taken.push(sidebars.get(id)),
    still: () => true,
    seen: () => [],
  });
  const sidebar = { isDraft: true, labels: [], requested: [], reviews: [], assignees: [] };
  takeSidebar({ id, sidebar });
  expect(taken).toEqual([undefined]);
  expect(sidebars.get(id)).toBe(sidebar);
  away();
});

test('the reviews a timeline has are known once it’s all read, those it holds for the reader too', () => {
  expect(reviewsListed(id)).toBeUndefined();
  const all = read('Plain words.', ['Looks right.']);
  const timeline = { ...all.timeline!, items: [review('PRR_1'), ...all.timeline!.items] };
  // Its newest page, while the older ones are read.
  takeTimeline({ ...all, status: 'loading', timeline });
  expect(reviewsListed(id)).toBeUndefined();
  takeTimeline({ ...all, timeline: { ...timeline, items: [review('PRR_0'), ...timeline.items] } });
  expect([...reviewsListed(id)!]).toEqual(['PRR_0', 'PRR_1']);
});
