// @vitest-environment jsdom
// A timeline's first rows wait for the posts among them that Lo can draw already, so none changes its
// size once it's drawn, and never for long.

import { beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import { installBridge } from '../../../window/test/bridge.ts';
import type * as CommentsMain from '../../comments/window/main.ts';
import { READY_WITHIN } from '../../comments/window/store.ts';
import type { TimelineView } from '../contract.ts';
import { showTimeline, shownTimelines, takeTimeline } from './store.ts';

/** Has main say what it kept of posts, which is nothing, once a test calls it. */
const kept = vi.hoisted(() => ({ tell: (): void => undefined }));

vi.mock('../../comments/window/main.ts', async (original) => ({
  ...(await original<typeof CommentsMain>()),
  main: () => ({
    bodies: () => new Promise(() => undefined),
    kept: () =>
      new Promise((resolve) => {
        kept.tell = () => resolve({ description: null, posts: [] });
      }),
  }),
  commentsJobs: () => ({
    render: () => Promise.resolve({ tree: { blocks: [], notes: [], diagnostics: [] } }),
  }),
}));

let id = 't0';

/** The timeline as main read it: a description that Lo can draw from its Markdown. */
function read(body = 'Plain words.'): TimelineView {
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
  installBridge({
    'timeline.show': () => new Promise(() => undefined),
    'revisions.list': () => undefined,
  });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  showTimeline({ kind: 'pull', id, owner: 'rozed-dev', repo: 'e2e', number: 94 });
});

test('a timeline’s first rows come once its posts are ready to draw, and what comes after at once', async () => {
  const first = read();
  takeTimeline(first);
  await vi.advanceTimersByTimeAsync(READY_WITHIN / 2);
  expect(shownTimelines.get(id)).toBeUndefined();
  kept.tell();
  await vi.advanceTimersByTimeAsync(0);
  expect(shownTimelines.get(id)).toBe(first);
  const next = read('Edited words.');
  takeTimeline(next);
  expect(shownTimelines.get(id)).toBe(next);
});

test('its first rows come within a tenth of a second though main never says what it kept, as main last sent them', async () => {
  takeTimeline(read());
  await vi.advanceTimersByTimeAsync(READY_WITHIN - 1);
  const last = read('Edited words.');
  takeTimeline(last);
  expect(shownTimelines.get(id)).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1);
  expect(shownTimelines.get(id)).toBe(last);
});
