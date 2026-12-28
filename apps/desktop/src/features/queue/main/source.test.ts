// Where a merge queue's tab reads from: the account's poller, whose word of the repository's rulesets
// the tab follows from the start; and whether they're to come, which takes a pull request's tab of
// the repository that acts as the account.

import { noTrunkRules, RepoRef, type PollEvent, type TrunkRuleList } from '@lo/github';
import { describe, expect, it } from 'vitest';

import type { QueueTab, Tab } from '../../tab/contract.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import { sourceFor } from './source.ts';

const TAB: QueueTab = {
  id: 'q',
  kind: 'queue',
  owner: 'rozed-dev',
  repo: 'e2e',
  branch: 'main',
  login: 'rozed-bot',
};
const E2E = new RepoRef('rozed-dev', 'e2e');
const RULES = noTrunkRules();

/** A source, with the account's poller, what it has of the repository, and the tabs open. */
function made() {
  const listeners = new Set<(event: PollEvent) => void>();
  const has: { rules: TrunkRuleList | undefined } = { rules: undefined };
  const poller = {
    readOnce: () => Promise.reject(new Error('Nothing is read here.')),
    trunkRules: (repo: RepoRef) =>
      repo.equals(E2E) && has.rules ? { value: has.rules, fetchedAt: 0 } : undefined,
    onEvent(listener: (event: PollEvent) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const tabs: Tab[] = [];
  const pulls = new Map<string, Pick<PullTabInfo, 'repository' | 'acting'>>();
  const source = sourceFor(
    {
      access: { poller: () => Promise.resolve(poller) },
      tabs: {
        list: () => ({ tabs, active: 'q' }),
        pull: (id) => pulls.get(id),
      },
    },
    TAB,
  );
  const say = (event: PollEvent) => {
    for (const listener of listeners) listener(event);
  };
  return { source, has, tabs, pulls, say, listeners };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('a merge queue’s tab’s source', () => {
  it('has what the poller has before anything is read, and says as it changes', async () => {
    const { source, has, say, listeners } = made();
    has.rules = RULES;
    let changes = 0;
    const stop = source.follow(() => (changes += 1));
    expect(source.repository().rules).toBeUndefined();
    await settle();
    expect(source.repository().rules).toBe(RULES);
    expect(changes).toBe(1);
    say({ kind: 'trunkRules', repo: E2E });
    expect(changes).toBe(2);
    say({ kind: 'trunkRules', repo: new RepoRef('rozed-dev', 'other') });
    expect(changes).toBe(2);
    // The account was removed.
    source.forget();
    expect(source.repository().rules).toBeUndefined();
    expect(listeners.size).toBe(0);
    stop();
  });

  it('stops hearing the poller as its tab closes', async () => {
    const { source, listeners } = made();
    const stop = source.follow(() => {});
    await settle();
    expect(listeners.size).toBe(1);
    stop();
    expect(listeners.size).toBe(0);
  });

  it('says they’re to come while a pull request’s tab of the repository acts as the account, or may', () => {
    const { source, tabs, pulls } = made();
    const coming = () => source.repository().coming;
    expect(coming()).toBe(false);
    tabs.push({ id: 'p', kind: 'pull', owner: 'Rozed-Dev', repo: 'E2E', number: 1 });
    expect(coming()).toBe(true);
    const repository = { owner: 'rozed-dev', name: 'e2e' };
    const as = (acting: PullTabInfo['acting'], name = 'e2e') => {
      pulls.set('p', { repository: { ...repository, name }, acting });
      return coming();
    };
    expect(as(undefined)).toBe(true);
    expect(as({ kind: 'account', login: 'Rozed-Bot' })).toBe(true);
    expect(as({ kind: 'account', login: 'elle-kzn' })).toBe(false);
    expect(as({ kind: 'anonymous' })).toBe(false);
    expect(as({ kind: 'account', login: 'rozed-bot' }, 'other')).toBe(false);
  });
});
