// @vitest-environment jsdom
// A timeline's first rows wait for the posts among them to be ready to draw, so none changes its size
// once it's drawn. And which reviews it has, as one is submitted.

import { beforeEach, expect, test, vi } from 'vitest';

import { installBridge } from '../../../window/test/bridge.ts';
import type * as Comments from '../../comments/window/shared.ts';
import type { Item, TimelineView } from '../contract.ts';
import { places, reviewsListed, showTimeline, shownTimelines, takeTimeline } from './store.ts';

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

beforeEach(() => {
  id = `t${Number(id.slice(1)) + 1}`;
  posts.asked = [];
  installBridge({
    'timeline.show': () => new Promise(() => undefined),
    'revisions.list': () => undefined,
  });
  showTimeline({ kind: 'pull', id, owner: 'rozed-dev', repo: 'e2e', number: 94 });
});

test('a timeline’s first rows come once its posts are ready to draw, as main last sent them, and what comes after at once', async () => {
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
  takeTimeline(view);
  expect(posts.asked).toEqual([said.slice(12, 28)]);
});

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
