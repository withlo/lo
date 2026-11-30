// The glossaries' tabs in main: each one's repository's definitions read as its account, in a turn
// ahead of the background's, as it's shown and as they fall due while it's on screen; nothing read
// for one in the background, or while overviews are off; and a tab closed, forgotten.

import type { GithubClient, ReadPriority, ReadPriorityNow } from '@lo/github';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Acting, GlossaryTab, Tab, Tabs } from '../../tab/contract.ts';
import type { StoreState } from '../contract.ts';
import { GLOSSARY_TICK, GlossaryTabs } from './glossaries.ts';
import { KeptStores, STORE_EVERY, Stores } from './terms.ts';
import { database, FakeGithub, overview } from './test/support.ts';

const TERMS = 'refs/lo/terms';

const GLOSSARY: GlossaryTab = {
  id: 'g1',
  kind: 'glossary',
  owner: 'rozed-dev',
  repo: 'e2e',
  login: 'rozed-bot',
};

const PULL: Tab = { id: 'p1', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 80 };

/** The glossaries' tabs over `github`, with each read's account and priority, and what's sent. */
function harness() {
  const github = new FakeGithub();
  github.push(
    'rozed-dev/e2e',
    TERMS,
    overview('store', {
      'terms.json': JSON.stringify({
        format: 1,
        terms: {
          bucket: {
            term: 'bucket',
            definition: 'A store of tokens.',
            written: 'agent',
            by: { login: 'rozed-bot' },
            from: '#80',
            at: '2026-11-27T10:30:00Z',
          },
        },
      }),
    }),
  );
  const reads: { as: Acting; priority: ReadPriority | undefined }[] = [];
  const stores = new Stores({
    github: async <T>(
      as: Acting,
      request: (client: GithubClient) => Promise<T>,
      priority?: ReadPriorityNow,
    ): Promise<T> => {
      reads.push({ as, priority: typeof priority === 'function' ? priority() : priority });
      return request(github.client);
    },
    kept: new KeptStores(database()),
    waits: () => Promise.resolve([]),
    log: () => undefined,
  });
  const sent: StoreState[] = [];
  let tick: (() => void) | undefined;
  const glossaries = new GlossaryTabs({
    stores: () => stores,
    publish: (state) => sent.push(state),
    every: (each, ms) => {
      expect(ms).toBe(GLOSSARY_TICK);
      tick = each;
      return () => {
        tick = undefined;
      };
    },
  });
  return {
    glossaries,
    github,
    reads,
    sent,
    tick: () => tick?.(),
    ticking: () => tick !== undefined,
  };
}

/** The tabs, `active` on screen. */
function tabsOf(active: string, ...tabs: Tab[]): Tabs {
  return { tabs, active };
}

async function settle(): Promise<void> {
  for (let round = 0; round < 5; round++) await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(new Date('2026-11-27T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('a glossary’s tab', () => {
  it('reads its repository’s definitions as its account, ahead of the background, as it’s shown', async () => {
    const { glossaries, reads, sent } = harness();
    glossaries.follow(tabsOf('g1', PULL, GLOSSARY), true, true);
    await settle();
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every(({ as }) => as.kind === 'account' && as.login === 'rozed-bot')).toBe(true);
    expect(reads.every(({ priority }) => priority === 'foreground')).toBe(true);
    expect(sent.at(-1)).toMatchObject({
      id: 'g1',
      repository: { owner: 'rozed-dev', name: 'e2e' },
      found: { kind: 'file' },
    });
    expect(glossaries.tab('g1')).toEqual(GLOSSARY);
    expect(glossaries.store('g1')).toBeDefined();
  });

  it('reads them again as they fall due while it’s on screen, and not while it isn’t', async () => {
    const { glossaries, reads, tick, ticking } = harness();
    glossaries.follow(tabsOf('g1', PULL, GLOSSARY), true, true);
    await settle();
    const first = reads.length;
    tick();
    await settle();
    // Not due yet.
    expect(reads).toHaveLength(first);
    await vi.advanceTimersByTimeAsync(STORE_EVERY);
    tick();
    await settle();
    expect(reads.length).toBeGreaterThan(first);
    // Another tab on screen, or Lo in the background: nothing ticks.
    glossaries.follow(tabsOf('p1', PULL, GLOSSARY), true, true);
    expect(ticking()).toBe(false);
    glossaries.follow(tabsOf('g1', PULL, GLOSSARY), true, false);
    expect(ticking()).toBe(false);
  });

  it('reads them at once as the account it’s switched to, while it’s on screen', async () => {
    const { glossaries, reads } = harness();
    glossaries.follow(tabsOf('g1', PULL, GLOSSARY), true, true);
    await settle();
    reads.length = 0;
    glossaries.follow(tabsOf('g1', PULL, { ...GLOSSARY, login: 'elle-kzn' }), true, true);
    await settle();
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every(({ as }) => as.kind === 'account' && as.login === 'elle-kzn')).toBe(true);
    expect(glossaries.tab('g1')?.login).toBe('elle-kzn');
  });

  it('lists nothing kept to an account GitHub refused, switched back to, and reads them at once', async () => {
    const { glossaries, github, reads, sent } = harness();
    const ref = 'rozed-dev/e2e/git/matching-refs/lo/terms';
    const switchTo = (login: string) =>
      glossaries.follow(tabsOf('g1', PULL, { ...GLOSSARY, login }), true, true);
    switchTo('rozed-bot');
    await settle();
    expect(sent.at(-1)).toMatchObject({ found: { kind: 'file' }, readable: true });
    github.answer.set(ref, () => Response.json({ message: 'Not Found' }, { status: 404 }));
    switchTo('elle-kzn');
    expect(sent.at(-1)).toMatchObject({ readable: false, problem: null });
    await settle();
    expect(sent.at(-1)).toMatchObject({ readable: false, problem: { kind: 'failed' } });
    github.answer.clear();
    switchTo('rozed-bot');
    await settle();
    expect(sent.at(-1)).toMatchObject({ readable: true, problem: null });

    reads.length = 0;
    sent.length = 0;
    github.answer.set(ref, () => Response.json({ message: 'Not Found' }, { status: 404 }));
    switchTo('elle-kzn');
    expect(reads).toEqual([{ as: { kind: 'account', login: 'elle-kzn' }, priority: 'foreground' }]);
    await settle();
    expect(sent.map(({ readable }) => readable)).toEqual([false, false]);
    expect(sent.at(-1)).toMatchObject({ problem: { kind: 'failed' } });
  });

  it('reads nothing in the background, follows none while overviews are off, and forgets one closed', async () => {
    const { glossaries, reads } = harness();
    glossaries.follow(tabsOf('p1', PULL, GLOSSARY), true, true);
    await settle();
    expect(reads).toEqual([]);
    expect(glossaries.store('g1')).toBeDefined();
    glossaries.follow(tabsOf('g1', PULL, GLOSSARY), false, true);
    await settle();
    expect(reads).toEqual([]);
    expect(glossaries.store('g1')).toBeUndefined();
    glossaries.follow(tabsOf('g1', PULL, GLOSSARY), true, true);
    glossaries.follow(tabsOf('p1', PULL), true, true);
    expect(glossaries.tab('g1')).toBeUndefined();
  });
});
