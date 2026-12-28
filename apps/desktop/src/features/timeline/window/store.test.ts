// @vitest-environment jsdom
// A timeline's first rows wait for the posts among them to be ready to draw, so none changes its size
// once it's drawn.

import { beforeEach, expect, test, vi } from 'vitest';

import { installBridge } from '../../../window/test/bridge.ts';
import type * as Comments from '../../comments/window/shared.ts';
import type { TimelineView } from '../contract.ts';
import { showTimeline, shownTimelines, takeTimeline } from './store.ts';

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

/** The timeline as main read it, whose description says `body`. */
function read(body: string): TimelineView {
  const at = '2026-11-06T12:00:00Z';
  return {
    id,
    status: 'ready',
    timeline: {
      description: { author: { login: 'mona', type: 'User' }, body, createdAt: at },
      items: [],
      leftOut: 0,
      count: 0,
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
