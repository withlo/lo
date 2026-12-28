// The merge queue a queued pull request's own tab asks to take it out of: read as that's asked, as
// the account the tab acts as, and again only once what it read is too old to act on; and not at all
// once the tab closed, or while it acts as no account.

import { type QueueView, RepoRef } from '@lo/github';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { Acting } from '../../tab/contract.ts';
import { ACT_WITHIN } from './acts.ts';
import { PullQueues } from './pulls.ts';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
});

afterEach(() => {
  vi.useRealTimers();
});

/** `branch`'s queue holding #260 alone. */
function viewOf(branch: string): QueueView {
  return {
    branch,
    viewerPermission: 'WRITE',
    queue: {
      url: `https://github.com/rozed-dev/e2e/queue/${branch}`,
      nextEstimate: undefined,
      settings: undefined,
      entries: [
        {
          id: 'entry-260',
          position: 1,
          state: 'AWAITING_CHECKS',
          enqueuedAt: '2026-11-19T12:00:00Z',
          estimate: undefined,
          jump: false,
          solo: false,
          enqueuer: 'rozed-bot',
          base: undefined,
          tested: undefined,
          checks: [],
          pullRequest: {
            id: 'PR_260',
            number: 260,
            title: 'Rate limit by cost',
            url: 'https://github.com/rozed-dev/e2e/pull/260',
            head: 'a'.repeat(40),
            author: 'rozed-bot',
            authorType: 'User',
            viewerDidAuthor: true,
          },
        },
      ],
      total: 1,
    },
    leftOut: [],
  };
}

/** Pull request tab `t1`, acting as rozed-bot, and GitHub, noting each read. */
function harness() {
  const tab: { open: boolean; acting: Acting | undefined } = {
    open: true,
    acting: { kind: 'account', login: 'rozed-bot' },
  };
  const reads: string[] = [];
  const github: { failing: Error | undefined } = { failing: undefined };
  const queues = new PullQueues({
    pull: (id) =>
      tab.open && id === 't1'
        ? { repository: { owner: 'rozed-dev', name: 'e2e' }, acting: tab.acting }
        : undefined,
    view(on, branch) {
      reads.push(`${new RepoRef(on.owner, on.repo).toString()} ${branch} as ${on.login}`);
      return github.failing ? Promise.reject(github.failing) : Promise.resolve(viewOf(branch));
    },
  });
  return { queues, tab, reads, github };
}

it('has no queue of a tab until it’s asked about one, nor once it closed', () => {
  const { queues, tab } = harness();
  expect(queues.found('t1')).toBeUndefined();
  queues.ask('t1', 'e4/queued');
  expect(queues.found('t1')?.tab).toEqual({
    id: 't1',
    owner: 'rozed-dev',
    repo: 'e2e',
    login: 'rozed-bot',
  });
  expect(queues.found('t1')?.watch.branch).toBe('e4/queued');
  tab.open = false;
  expect(queues.found('t1')).toBeUndefined();
  expect(queues.forget('t1')).toBe(true);
  expect(queues.forget('t1')).toBe(false);
});

it('has none while the tab acts as no account', () => {
  const { queues, tab } = harness();
  tab.acting = { kind: 'anonymous' };
  queues.ask('t1', 'e4/queued');
  tab.acting = { kind: 'account', login: 'rozed-bot' };
  expect(queues.found('t1')).toBeUndefined();
});

it('reads the queue once for what’s asked soon after, and again once that’s too old', async () => {
  const { queues, reads } = harness();
  queues.ask('t1', 'e4/queued');
  const fresh = (since?: number) => queues.found('t1')?.watch.fresh(ACT_WITHIN, since);
  expect(await fresh()).toMatchObject({ branch: 'e4/queued' });
  queues.ask('t1', 'e4/queued');
  await vi.advanceTimersByTimeAsync(10_000);
  await fresh();
  expect(reads).toEqual(['rozed-dev/e2e e4/queued as rozed-bot']);
  // Read before the change it follows ended.
  await fresh(1_005_000);
  expect(reads).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(ACT_WITHIN + 1);
  await fresh();
  expect(reads).toHaveLength(3);
});

it('reads anew as the account the tab was switched to, or of another branch’s queue', async () => {
  const { queues, tab, reads } = harness();
  const fresh = () => queues.found('t1')?.watch.fresh(ACT_WITHIN);
  queues.ask('t1', 'e4/queued');
  await fresh();
  tab.acting = { kind: 'account', login: 'tess-okafor' };
  queues.ask('t1', 'e4/queued');
  await fresh();
  queues.ask('t1', 'main');
  await fresh();
  expect(reads).toEqual([
    'rozed-dev/e2e e4/queued as rozed-bot',
    'rozed-dev/e2e e4/queued as tess-okafor',
    'rozed-dev/e2e main as tess-okafor',
  ]);
});

it('says why a read failed, and looks again each time it’s asked what a lost change did', async () => {
  const { queues, reads, github } = harness();
  expect(await queues.look('t1')).toEqual({ read: undefined, failed: undefined });
  queues.ask('t1', 'e4/queued');
  github.failing = new Error('GitHub couldn’t be reached.');
  expect(await queues.found('t1')?.watch.fresh(ACT_WITHIN)).toBe('GitHub couldn’t be reached.');
  expect(await queues.look('t1')).toEqual({
    read: undefined,
    failed: 'GitHub couldn’t be reached.',
  });
  github.failing = undefined;
  const looked = await queues.look('t1');
  expect(looked.failed).toBeUndefined();
  expect(looked.read).toMatchObject({ kind: 'queue', entries: [{ number: 260, position: 1 }] });
  await vi.advanceTimersByTimeAsync(5_000);
  await queues.look('t1');
  expect(reads).toHaveLength(4);
});
