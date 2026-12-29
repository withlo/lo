// The poller's reads of posts' HTML on a fake clock, replaying what rozed-bot read of
// rozed-dev/e2e#23 (`rendered_bodies_e2e_23`).

import { cassette, type Interaction } from '@lo/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { POSTS_23 } from './scenarios/posts.ts';
import { Polling, READS, hold, outcome, useFakeClock } from './support/polling.ts';
import { PullRef } from '../src/refs.ts';

beforeEach(useFakeClock);

afterEach(() => {
  vi.useRealTimers();
});

const E2E_23 = new PullRef('rozed-dev', 'e2e', 23);
const IDS = [POSTS_23.comment, POSTS_23.reply, POSTS_23.review, POSTS_23.deleted];

/** rozed-dev/e2e#23's posts, one gone. */
function bodies(): Interaction[] {
  const { interactions } = cassette('rendered_bodies_e2e_23');
  return interactions.slice(0, 1).map(({ interaction }) => interaction);
}

test('posts html is read again each time', async () => {
  const t = await Polling.start('bodies', bodies(), { delay: 1000 });
  const first = await t.finish(t.poller.renderedBodies(E2E_23, IDS));
  expect([...first.bodies.keys()]).toEqual(IDS.slice(0, 3));
  expect(first.gone).toEqual([POSTS_23.deleted]);
  const again = await t.finish(t.poller.renderedBodies(E2E_23, IDS));
  expect(again.bodies).toEqual(first.bodies);
  expect(t.requests().map(([, what]) => what)).toEqual(['RenderedBodies', 'RenderedBodies']);
});

test('a read of posts given up while it waits for its turn is never sent', async () => {
  const t = await Polling.start('bodies_given_up', bodies(), { delay: 1000 });
  const release = await hold(t.poller, READS);
  const giving = new AbortController();
  const read = outcome(t.poller.renderedBodies(E2E_23, IDS, { signal: giving.signal }));
  await t.run();
  const reason = new Error('closed');
  giving.abort(reason);
  expect(await read).toEqual({ ok: false, error: reason });
  release();
  await t.runUntil(5);
  expect(t.requests()).toEqual([]);
});
