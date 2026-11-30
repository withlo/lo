// @vitest-environment jsdom
// Switching a repository's account from the window: main makes the switch, and the window says what
// stays with the account it had, in one toast for all its tabs, or why it came to nothing.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { notices } from '../../../window/commands/notices.tsx';
import type { PullView, Switched, Tab, TabAccounts } from '../contract.ts';
import {
  accountsOf,
  menus,
  openAccounts,
  refusals,
  repoKey,
  switchesStore,
  switchTo,
  takeAccounts,
} from './accounts.ts';
import type { LeftBehind } from './accountWords.ts';
import { showPull, showTabs } from './store.ts';
import { onSwitch } from './switched.ts';

const asked = vi.hoisted(() => ({
  switches: [] as { id: string; login: string }[],
  answer: undefined as ((came: Switched) => void) | undefined,
  fail: undefined as ((error: Error) => void) | undefined,
  accounts: undefined as TabAccounts | undefined,
}));

vi.mock('./main.ts', () => ({
  main: () => ({
    switchAccount: (input: { id: string; login: string }) => {
      asked.switches.push(input);
      return new Promise<Switched>((resolve, reject) => {
        asked.answer = resolve;
        asked.fail = reject;
      });
    },
    accountsFor: ({ id }: { id: string }) =>
      Promise.resolve(asked.accounts && { ...asked.accounts, id }),
  }),
}));

const REPO = { owner: 'rozed-dev', repo: 'e2e' };
const pull = (id: string, number: number, repo = REPO): Tab => ({
  id,
  kind: 'pull',
  ...repo,
  number,
});

/** Has main say view `id` acts as `login`. */
function acts(id: string, login: string): void {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only who it acts as is read.
  showPull({ id, acting: { kind: 'account', login } } as PullView);
}

/** The toasts that say so, with their action. */
const said = () => notices().map(({ title, action }) => [title, action?.label]);

const left = new Map<string, LeftBehind>();
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  stop = onSwitch({ left: (view) => left.get(view) ?? { drafts: 0, pending: 0 } });
  showTabs({
    tabs: [pull('a', 80), pull('b', 81), pull('c', 9, { owner: 'o', repo: 'r' })],
    active: 'a',
  });
  for (const id of ['a', 'b', 'c']) acts(id, 'rozed-bot');
});

afterEach(() => {
  stop();
  left.clear();
  vi.runAllTimers();
  vi.useRealTimers();
  asked.switches.length = 0;
  for (const id of ['a', 'b']) refusals.set(id, undefined);
  showTabs({ tabs: [{ id: 'r', kind: 'recent' }], active: 'r' });
});

describe('switching', () => {
  it('asks main once, and is at work in each of the repo’s tabs until they act as the account', async () => {
    const done = switchTo('a', REPO, 'elle-kzn');
    void switchTo('b', REPO, 'mira-chen');
    expect(asked.switches).toEqual([{ id: 'a', login: 'elle-kzn' }]);
    expect(switchesStore.getState().has(repoKey({ owner: 'Rozed-Dev', repo: 'E2E' }))).toBe(true);
    // Main's answer comes before what it pushes.
    asked.answer?.({ kind: 'switched', login: 'elle-kzn' });
    await vi.advanceTimersByTimeAsync(10);
    expect(switchesStore.getState().size).toBe(1);
    acts('a', 'elle-kzn');
    acts('b', 'elle-kzn');
    await done;
    expect(switchesStore.getState().size).toBe(0);
    expect(said()).toEqual([]);
  });

  it('waits for what main pushes a second at most', async () => {
    const done = switchTo('a', REPO, 'elle-kzn');
    asked.answer?.({ kind: 'switched', login: 'elle-kzn' });
    await vi.advanceTimersByTimeAsync(1_000);
    await done;
    expect(switchesStore.getState().size).toBe(0);
  });

  it('says once what stays with the account it had, over all its tabs, with the way back', async () => {
    left.set('a', { drafts: 2, pending: 1 });
    left.set('b', { drafts: 1, pending: 0 });
    const done = switchTo('a', REPO, 'elle-kzn');
    acts('a', 'elle-kzn');
    acts('b', 'elle-kzn');
    asked.answer?.({ kind: 'switched', login: 'elle-kzn' });
    await done;
    expect(said()).toEqual([['3 drafts and a pending review stay with rozed-bot', 'Switch back']]);
    // From a tab of the repo that's still open.
    showTabs({ tabs: [pull('b', 81)], active: 'b' });
    notices()[0]?.action?.onClick();
    expect(asked.switches.at(-1)).toEqual({ id: 'b', login: 'rozed-bot' });
    asked.answer?.({ kind: 'switched', login: 'rozed-bot' });
    acts('b', 'rozed-bot');
    await vi.advanceTimersByTimeAsync(10);
  });

  it('says why it came to nothing under the button, until it’s asked again', async () => {
    const done = switchTo('a', REPO, 'elle-kzn');
    asked.answer?.({ kind: 'sending', login: 'rozed-bot' });
    await done;
    expect(refusals.get('a')?.reason).toBe('Something is still sending as rozed-bot.');
    expect(switchesStore.getState().size).toBe(0);
    const again = switchTo('a', REPO, 'elle-kzn');
    expect(refusals.get('a')).toBeUndefined();
    asked.fail?.(new Error('The tab closed.'));
    await again;
    expect(refusals.get('a')).toMatchObject({
      title: 'Couldn’t switch to elle-kzn',
      reason: undefined,
      details: 'The tab closed.',
    });
    expect(said()).toEqual([]);
  });

  it('says nothing of a tab that came to act as another account by itself', async () => {
    left.set('a', { drafts: 2, pending: 0 });
    acts('a', 'elle-kzn');
    await vi.advanceTimersByTimeAsync(10);
    expect(said()).toEqual([]);
  });
});

/** What main says of tab `a`'s accounts, with `login` among them. */
function accounts(order: number, login: string): TabAccounts {
  return {
    id: 'a',
    ...REPO,
    using: 'rozed-bot',
    order,
    accounts: [{ login, standing: { kind: 'can' } }],
  };
}

describe('the menu', () => {
  it('keeps the newest of what main says, whichever comes last', () => {
    takeAccounts(accounts(2, 'newer'));
    takeAccounts(accounts(1, 'older'));
    expect(accountsOf.get('a')?.accounts[0]?.login).toBe('newer');
    takeAccounts(accounts(3, 'newest'));
    expect(accountsOf.get('a')?.accounts[0]?.login).toBe('newest');
  });

  it('opens with the rows main says, where it was asked for last, and not from a button that’s gone', async () => {
    asked.accounts = accounts(4, 'elle-kzn');
    const [first, second] = [document.createElement('button'), document.createElement('button')];
    document.body.append(first, second);
    const one = openAccounts('a', first, true);
    const two = openAccounts('b', second, false);
    await Promise.all([one, two]);
    expect(menus.get('a')).toBeUndefined();
    expect(menus.get('b')).toMatchObject({ opener: second, keyed: false });
    menus.set('b', undefined);
    const gone = openAccounts('a', first, true);
    first.remove();
    await gone;
    expect(menus.get('a')).toBeUndefined();
    second.remove();
  });
});
